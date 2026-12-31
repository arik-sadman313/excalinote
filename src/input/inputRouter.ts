import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isInteractiveUiTarget } from "../core/inputUtils";

export interface InputRouterCallbacks {
  getApi: () => ExcalidrawImperativeAPI | null;
  isStylusOnly: () => boolean;
  touchPansInStylusOnly?: () => boolean;
  allowTwoFingerInStylusOnly?: () => boolean;
  barrelButtonToggle?: () => boolean;
  twoFingerTapUndo?: () => boolean;
  threeFingerTapRedo?: () => boolean;
  hasBlockingPopover?: () => boolean;
  onDismissPopover?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onBarrelToggleEraser: () => void;
}

interface TouchPoint {
  id: number;
  startX: number;
  startY: number;
  prevX: number;
  prevY: number;
  x: number;
  y: number;
  startTime: number;
}

interface TapGroupState {
  active: boolean;
  cancelled: boolean;
  maxTouches: number;
  startTime: number;
  maxDisplacement: number;
  startedWithBlockingPopover: boolean;
}

const TAP_MAX_DURATION_MS = 240;
const TAP_MAX_DISPLACEMENT_PX = 12;
const PAN_START_THRESHOLD_PX = 2;

/**
 * Attach a thin, conflict-free pointer observer to the Excalidraw canvas stage.
 * - Never handles 2-finger pinch-zoom or wheel scrolling (delegated natively to Excalidraw).
 * - Dismisses open floating popovers on outside canvas tap without dropping stray dots.
 * - Implements 1-finger touch pan in Stylus Only mode without breaking 2-finger transitions.
 * - Observes passive 2-finger Undo / 3-finger Redo quick taps without stopping propagation.
 */
export function attachInputRouter(
  stageEl: HTMLElement,
  callbacks: InputRouterCallbacks
): () => void {
  const activeTouches = new Map<number, TouchPoint>();
  let tapGroup: TapGroupState = {
    active: false,
    cancelled: false,
    maxTouches: 0,
    startTime: 0,
    maxDisplacement: 0,
    startedWithBlockingPopover: false,
  };

  let panPointerId: number | null = null;
  let isOneFingerPanning = false;
  let panAnchor: {
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    startScrollX: number;
    startScrollY: number;
    zoom: number;
  } | null = null;

  let isPinching = false;
  let suppressTouchUntilAllUp = false;
  let pinchBase: {
    startDist: number;
    curDist: number;
    startZoom: number;
    startClientX: number;
    startClientY: number;
    anchorSceneX: number;
    anchorSceneY: number;
    curClientX: number;
    curClientY: number;
    rectLeft: number;
    rectTop: number;
    activated: boolean;
  } | null = null;

  let rafId: number | null = null;
  let rafPending = false;
  let hasQueuedTransform = false;
  let lastBarrelDownTime = 0;
  const handledStageMoves = new WeakSet<Event>();

  const clearShouldCacheIgnoreZoom = () => {
    const api = callbacks.getApi();
    if (!api) return;
    const st = api.getAppState();
    if (st.shouldCacheIgnoreZoom) {
      api.updateScene({
        appState: { shouldCacheIgnoreZoom: false },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  };

  const applyPinchTransform = (ignoreZoomCache: boolean) => {
    if (!pinchBase || !pinchBase.activated) return;
    const api = callbacks.getApi();
    if (!api) return;
    const ratio = pinchBase.curDist / Math.max(8, pinchBase.startDist);
    const nextZoom = Math.max(0.1, Math.min(5, pinchBase.startZoom * ratio));
    const localCurX = pinchBase.curClientX - pinchBase.rectLeft;
    const localCurY = pinchBase.curClientY - pinchBase.rectTop;
    const nextScrollX = localCurX / nextZoom - pinchBase.anchorSceneX;
    const nextScrollY = localCurY / nextZoom - pinchBase.anchorSceneY;
    api.updateScene({
      appState: {
        zoom: { value: nextZoom as never },
        scrollX: nextScrollX,
        scrollY: nextScrollY,
        selectionElement: null,
        shouldCacheIgnoreZoom: ignoreZoomCache,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  };

  const applyPanTransform = (ignoreZoomCache: boolean) => {
    if (!panAnchor || !isOneFingerPanning) return;
    const api = callbacks.getApi();
    if (!api) return;
    const zoom = panAnchor.zoom || 1;
    const nextScrollX =
      panAnchor.startScrollX + (panAnchor.curX - panAnchor.startX) / zoom;
    const nextScrollY =
      panAnchor.startScrollY + (panAnchor.curY - panAnchor.startY) / zoom;
    api.updateScene({
      appState: {
        scrollX: nextScrollX,
        scrollY: nextScrollY,
        selectionElement: null,
        shouldCacheIgnoreZoom: ignoreZoomCache,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  };

  const flushGestureTransform = () => {
    hasQueuedTransform = false;
    if (isPinching && pinchBase) {
      applyPinchTransform(true);
    } else if (isOneFingerPanning && panAnchor) {
      applyPanTransform(true);
    }
  };

  const cancelScheduledFrame = () => {
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    rafPending = false;
    hasQueuedTransform = false;
  };

  const scheduleTransformFlush = () => {
    if (!rafPending) {
      flushGestureTransform();
      if (typeof requestAnimationFrame === "function") {
        rafPending = true;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          rafPending = false;
          if (hasQueuedTransform) {
            flushGestureTransform();
          }
        });
      }
    } else {
      hasQueuedTransform = true;
    }
  };

  const stopOneFingerPan = () => {
    const wasPanning = isOneFingerPanning;
    if (wasPanning && hasQueuedTransform) {
      flushGestureTransform();
    }
    panPointerId = null;
    isOneFingerPanning = false;
    panAnchor = null;
    if (!wasPanning) return;
    clearShouldCacheIgnoreZoom();
  };

  const resetPinch = () => {
    const wasPinching = isPinching;
    if (wasPinching && hasQueuedTransform) {
      flushGestureTransform();
    }
    isPinching = false;
    pinchBase = null;
    if (wasPinching) {
      clearShouldCacheIgnoreZoom();
    }
  };

  const resetAll = () => {
    cancelScheduledFrame();
    activeTouches.clear();
    tapGroup.active = false;
    tapGroup.cancelled = false;
    suppressTouchUntilAllUp = false;
    stopOneFingerPan();
    resetPinch();
  };

  const initPinchFromActiveTouches = () => {
    const pts = Array.from(activeTouches.values());
    if (pts.length !== 2) return;
    const [p1, p2] = pts;
    const dist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    const cx = (p1.x + p2.x) / 2;
    const cy = (p1.y + p2.y) / 2;
    const api = callbacks.getApi();
    const st = api?.getAppState();
    const rect = stageEl.getBoundingClientRect();
    const startZoom = st?.zoom?.value || 1;
    const startScrollX = st?.scrollX ?? 0;
    const startScrollY = st?.scrollY ?? 0;
    const localStartX = cx - rect.left;
    const localStartY = cy - rect.top;

    pinchBase = {
      startDist: dist,
      curDist: dist,
      startZoom,
      startClientX: cx,
      startClientY: cy,
      anchorSceneX: localStartX / startZoom - startScrollX,
      anchorSceneY: localStartY / startZoom - startScrollY,
      curClientX: cx,
      curClientY: cy,
      rectLeft: rect.left,
      rectTop: rect.top,
      activated: false,
    };
    isPinching = true;
    suppressTouchUntilAllUp = true;
  };

  const onPointerDownCapture = (e: PointerEvent) => {
    if (isInteractiveUiTarget(e.target)) {
      return;
    }

    // Outside canvas tap dismisses floating popovers without letting Excalidraw drop a dot.
    // Docked FileDrawer returns hasBlockingPopover() === false so desktop workflows stay unblocked.
    if (callbacks.hasBlockingPopover?.()) {
      callbacks.onDismissPopover?.();
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // Apple Pencil / S-Pen barrel or eraser-end toggle
    if (e.pointerType === "pen") {
      const barrelEnabled = callbacks.barrelButtonToggle?.() ?? true;
      if (barrelEnabled && ((e.buttons & 32) !== 0 || e.button === 5)) {
        const now = Date.now();
        if (now - lastBarrelDownTime > 120) {
          lastBarrelDownTime = now;
          callbacks.onBarrelToggleEraser();
        }
      }
      return;
    }

    if (e.pointerType !== "touch") {
      return;
    }

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    activeTouches.set(e.pointerId, {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      prevX: e.clientX,
      prevY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      startTime: now,
    });

    if (activeTouches.size === 1) {
      tapGroup = {
        active: true,
        cancelled: false,
        maxTouches: 1,
        startTime: now,
        maxDisplacement: 0,
        startedWithBlockingPopover: Boolean(callbacks.hasBlockingPopover?.()),
      };
      isPinching = false;
      pinchBase = null;

      // Candidate for 1-finger touch pan in Stylus Only mode.
      // Intentionally do NOT call stopPropagation() so Excalidraw sees finger 1
      // if a 2nd finger lands right after.
      const touchPans = callbacks.touchPansInStylusOnly?.() ?? true;
      if (callbacks.isStylusOnly() && touchPans && !suppressTouchUntilAllUp) {
        panPointerId = e.pointerId;
        isOneFingerPanning = false;
        panAnchor = null;
      }
    } else if (activeTouches.size === 2) {
      if (activeTouches.size > tapGroup.maxTouches) {
        tapGroup.maxTouches = activeTouches.size;
      }
      cancelScheduledFrame();
      stopOneFingerPan();
      initPinchFromActiveTouches();
    } else {
      if (activeTouches.size > tapGroup.maxTouches) {
        tapGroup.maxTouches = activeTouches.size;
      }
      suppressTouchUntilAllUp = true;
      cancelScheduledFrame();
      stopOneFingerPan();
      resetPinch();
    }
  };

  const processTouchMove = (e: PointerEvent, fromStageCapture: boolean) => {
    if (e.pointerType !== "touch") return;
    if (handledStageMoves.has(e)) return;
    if (fromStageCapture) {
      handledStageMoves.add(e);
    }

    const pt = activeTouches.get(e.pointerId);
    if (!pt) return;

    pt.prevX = pt.x;
    pt.prevY = pt.y;
    pt.x = e.clientX;
    pt.y = e.clientY;

    const totalDisp = Math.hypot(pt.x - pt.startX, pt.y - pt.startY);
    if (totalDisp > tapGroup.maxDisplacement) {
      tapGroup.maxDisplacement = totalDisp;
    }

    // Two-finger pinch-zoom + focal pan locked to initial anchor + VSync rAF coalescing.
    if (isPinching && activeTouches.size === 2 && pinchBase) {
      if (fromStageCapture) {
        e.preventDefault();
        e.stopPropagation();
      }
      const pts = Array.from(activeTouches.values());
      const [p1, p2] = pts;
      const curDist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const cx = (p1.x + p2.x) / 2;
      const cy = (p1.y + p2.y) / 2;

      pinchBase.curDist = curDist;
      pinchBase.curClientX = cx;
      pinchBase.curClientY = cy;

      if (!pinchBase.activated) {
        if (
          Math.abs(curDist - pinchBase.startDist) >= 1.5 ||
          Math.hypot(cx - pinchBase.startClientX, cy - pinchBase.startClientY) >= 1.5
        ) {
          pinchBase.activated = true;
        }
      }

      if (pinchBase.activated) {
        scheduleTransformFlush();
      }
      return;
    }

    if (activeTouches.size >= 2 || suppressTouchUntilAllUp) {
      if (fromStageCapture) {
        e.preventDefault();
        e.stopPropagation();
      }
      stopOneFingerPan();
      return;
    }

    // Strictly single-finger pan in Stylus Only mode using initial anchor (zero stale getAppState race).
    const touchPans = callbacks.touchPansInStylusOnly?.() ?? true;
    if (
      activeTouches.size === 1 &&
      panPointerId === e.pointerId &&
      callbacks.isStylusOnly() &&
      touchPans &&
      !callbacks.hasBlockingPopover?.()
    ) {
      if (!isOneFingerPanning && totalDisp >= PAN_START_THRESHOLD_PX) {
        isOneFingerPanning = true;
        const st = callbacks.getApi()?.getAppState();
        panAnchor = {
          startX: pt.startX,
          startY: pt.startY,
          curX: pt.x,
          curY: pt.y,
          startScrollX: st?.scrollX ?? 0,
          startScrollY: st?.scrollY ?? 0,
          zoom: st?.zoom?.value || 1,
        };
      }
      if (isOneFingerPanning && panAnchor) {
        panAnchor.curX = pt.x;
        panAnchor.curY = pt.y;
        scheduleTransformFlush();
      }
    }
  };

  const onStagePointerMoveCapture = (e: PointerEvent) => processTouchMove(e, true);
  const onWindowPointerMove = (e: PointerEvent) => processTouchMove(e, false);

  const finishTouchPointer = (e: PointerEvent, isCancel: boolean) => {
    if (e.pointerType !== "touch") return;

    if (panPointerId === e.pointerId) {
      stopOneFingerPan();
    }

    if (isCancel) {
      tapGroup.cancelled = true;
    }

    activeTouches.delete(e.pointerId);

    if (activeTouches.size < 2 && isPinching) {
      resetPinch();
    }

    if (activeTouches.size === 0) {
      suppressTouchUntilAllUp = false;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const duration = now - tapGroup.startTime;
      const undoEnabled = callbacks.twoFingerTapUndo?.() ?? true;
      const redoEnabled = callbacks.threeFingerTapRedo?.() ?? true;

      if (
        tapGroup.active &&
        !tapGroup.cancelled &&
        !tapGroup.startedWithBlockingPopover &&
        !callbacks.hasBlockingPopover?.() &&
        duration <= TAP_MAX_DURATION_MS &&
        tapGroup.maxDisplacement <= TAP_MAX_DISPLACEMENT_PX
      ) {
        if (tapGroup.maxTouches === 2 && undoEnabled) {
          callbacks.onUndo();
        } else if (tapGroup.maxTouches === 3 && redoEnabled) {
          callbacks.onRedo();
        }
      }

      tapGroup.active = false;
      tapGroup.cancelled = false;
      tapGroup.maxTouches = 0;
    }
  };

  const onDocumentGesture = (e: Event) => {
    if (activeTouches.size > 0 || isPinching || suppressTouchUntilAllUp) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPointerUp = (e: PointerEvent) => finishTouchPointer(e, false);
  const onPointerCancel = (e: PointerEvent) => finishTouchPointer(e, true);
  const onLostPointerCapture = (e: PointerEvent) => {
    // Capture release fires alongside normal pointerup and finger transitions;
    // never cancel an active multi-finger tap group unless the stage target detached.
    if (
      e.pointerType === "touch" &&
      activeTouches.has(e.pointerId) &&
      e.target instanceof Node &&
      !e.target.isConnected
    ) {
      finishTouchPointer(e, false);
    }
  };
  const onTouchCancel = () => resetAll();
  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      resetAll();
    }
  };

  stageEl.addEventListener("pointerdown", onPointerDownCapture, { capture: true });
  stageEl.addEventListener("pointermove", onStagePointerMoveCapture, {
    capture: true,
    passive: false,
  });
  window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
  window.addEventListener("pointerup", onPointerUp, { passive: true });
  window.addEventListener("pointercancel", onPointerCancel, { passive: true });
  stageEl.addEventListener("lostpointercapture", onLostPointerCapture, { capture: true });
  window.addEventListener("touchcancel", onTouchCancel, { passive: true });
  document.addEventListener("gesturestart", onDocumentGesture, {
    capture: true,
    passive: false,
  });
  document.addEventListener("gesturechange", onDocumentGesture, {
    capture: true,
    passive: false,
  });
  document.addEventListener("gestureend", onDocumentGesture, {
    capture: true,
    passive: false,
  });
  window.addEventListener("blur", resetAll);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    stageEl.removeEventListener("pointerdown", onPointerDownCapture, { capture: true });
    stageEl.removeEventListener("pointermove", onStagePointerMoveCapture, {
      capture: true,
    });
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    stageEl.removeEventListener("lostpointercapture", onLostPointerCapture, {
      capture: true,
    });
    window.removeEventListener("touchcancel", onTouchCancel);
    document.removeEventListener("gesturestart", onDocumentGesture, { capture: true });
    document.removeEventListener("gesturechange", onDocumentGesture, { capture: true });
    document.removeEventListener("gestureend", onDocumentGesture, { capture: true });
    window.removeEventListener("blur", resetAll);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    resetAll();
  };
}
