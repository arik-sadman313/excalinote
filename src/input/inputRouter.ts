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
  let isPinching = false;
  let suppressTouchUntilAllUp = false;
  let prevPinchCenter: { x: number; y: number } | null = null;
  let prevPinchDist = 0;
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

  const stopOneFingerPan = () => {
    const wasPanning = isOneFingerPanning;
    panPointerId = null;
    isOneFingerPanning = false;
    if (!wasPanning) return;
    clearShouldCacheIgnoreZoom();
  };

  const resetPinch = () => {
    const wasPinching = isPinching;
    isPinching = false;
    prevPinchCenter = null;
    prevPinchDist = 0;
    if (wasPinching) {
      clearShouldCacheIgnoreZoom();
    }
  };

  const resetAll = () => {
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
    prevPinchDist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    prevPinchCenter = {
      x: (p1.x + p2.x) / 2,
      y: (p1.y + p2.y) / 2,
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
      prevPinchCenter = null;
      prevPinchDist = 0;

      // Candidate for 1-finger touch pan in Stylus Only mode.
      // Intentionally do NOT call stopPropagation() so Excalidraw sees finger 1
      // if a 2nd finger lands right after.
      const touchPans = callbacks.touchPansInStylusOnly?.() ?? true;
      if (callbacks.isStylusOnly() && touchPans && !suppressTouchUntilAllUp) {
        panPointerId = e.pointerId;
        isOneFingerPanning = false;
      }
    } else if (activeTouches.size === 2) {
      if (activeTouches.size > tapGroup.maxTouches) {
        tapGroup.maxTouches = activeTouches.size;
      }
      stopOneFingerPan();
      initPinchFromActiveTouches();
    } else {
      if (activeTouches.size > tapGroup.maxTouches) {
        tapGroup.maxTouches = activeTouches.size;
      }
      suppressTouchUntilAllUp = true;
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

    // Two-finger pinch-zoom + focal pan (works across ALL tools including Pen & Stylus Only!)
    // Excalidraw 0.18.1 skips zoom (`scaleFactor = 1`) in freedraw+penMode, so we handle it cleanly here.
    if (isPinching && activeTouches.size === 2) {
      if (fromStageCapture) {
        e.preventDefault();
        e.stopPropagation();
      }
      const pts = Array.from(activeTouches.values());
      const [p1, p2] = pts;
      const curDist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const curCenter = {
        x: (p1.x + p2.x) / 2,
        y: (p1.y + p2.y) / 2,
      };
      if (!prevPinchCenter || prevPinchDist <= 0) {
        prevPinchDist = curDist;
        prevPinchCenter = curCenter;
        return;
      }
      const distDelta = Math.abs(curDist - prevPinchDist);
      const centerDelta = Math.hypot(
        curCenter.x - prevPinchCenter.x,
        curCenter.y - prevPinchCenter.y
      );
      if (distDelta < 1.5 && centerDelta < 1.5) {
        return;
      }

      const api = callbacks.getApi();
      if (api) {
        const st = api.getAppState();
        const curZoom = st.zoom?.value || 1;
        const ratio = curDist / Math.max(8, prevPinchDist);
        const nextZoom = Math.max(0.1, Math.min(5, curZoom * ratio));
        const rect = stageEl.getBoundingClientRect();
        const localPrevX = prevPinchCenter.x - rect.left;
        const localPrevY = prevPinchCenter.y - rect.top;
        const localCurX = curCenter.x - rect.left;
        const localCurY = curCenter.y - rect.top;
        const sceneAnchorX = localPrevX / curZoom - st.scrollX;
        const sceneAnchorY = localPrevY / curZoom - st.scrollY;
        const nextScrollX = localCurX / nextZoom - sceneAnchorX;
        const nextScrollY = localCurY / nextZoom - sceneAnchorY;
        api.updateScene({
          appState: {
            zoom: { value: nextZoom as never },
            scrollX: nextScrollX,
            scrollY: nextScrollY,
            selectionElement: null,
            shouldCacheIgnoreZoom: true,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      prevPinchDist = curDist;
      prevPinchCenter = curCenter;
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

    // Strictly single-finger pan in Stylus Only mode.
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
      }
      if (isOneFingerPanning) {
        const dx = pt.x - pt.prevX;
        const dy = pt.y - pt.prevY;
        const api = callbacks.getApi();
        if (api && (dx !== 0 || dy !== 0)) {
          const st = api.getAppState();
          const zoom = st.zoom?.value || 1;
          api.updateScene({
            appState: {
              scrollX: st.scrollX + dx / zoom,
              scrollY: st.scrollY + dy / zoom,
              selectionElement: null,
              shouldCacheIgnoreZoom: true,
            },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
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
  const onLostPointerCapture = (e: PointerEvent) => finishTouchPointer(e, true);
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
