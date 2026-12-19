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
  let lastBarrelDownTime = 0;

  const stopOneFingerPan = () => {
    const wasPanning = isOneFingerPanning;
    panPointerId = null;
    isOneFingerPanning = false;
    if (!wasPanning) return;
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

  const resetAll = () => {
    activeTouches.clear();
    tapGroup.active = false;
    tapGroup.cancelled = false;
    stopOneFingerPan();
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

      // Candidate for 1-finger touch pan in Stylus Only mode.
      // Intentionally do NOT call stopPropagation() so Excalidraw sees finger 1
      // if a 2nd finger lands right after for native pinch-zoom.
      const touchPans = callbacks.touchPansInStylusOnly?.() ?? true;
      if (callbacks.isStylusOnly() && touchPans) {
        panPointerId = e.pointerId;
        isOneFingerPanning = false;
      }
    } else {
      // Multi-touch started: hand off completely to Excalidraw native pinch-zoom/pan.
      if (activeTouches.size > tapGroup.maxTouches) {
        tapGroup.maxTouches = activeTouches.size;
      }
      stopOneFingerPan();
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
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

    // Strictly single-finger pan in Stylus Only mode. Never hijack >= 2 fingers.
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
    } else if (activeTouches.size >= 2) {
      stopOneFingerPan();
    }
  };

  const finishTouchPointer = (e: PointerEvent, isCancel: boolean) => {
    if (e.pointerType !== "touch") return;

    if (panPointerId === e.pointerId) {
      stopOneFingerPan();
    }

    if (isCancel) {
      tapGroup.cancelled = true;
    }

    activeTouches.delete(e.pointerId);

    if (activeTouches.size === 0) {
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

  const onPointerUp = (e: PointerEvent) => finishTouchPointer(e, false);
  const onPointerCancel = (e: PointerEvent) => finishTouchPointer(e, true);
  const onLostPointerCapture = (e: PointerEvent) => finishTouchPointer(e, true);
  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      resetAll();
    }
  };

  stageEl.addEventListener("pointerdown", onPointerDownCapture, { capture: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerup", onPointerUp, { passive: true });
  window.addEventListener("pointercancel", onPointerCancel, { passive: true });
  stageEl.addEventListener("lostpointercapture", onLostPointerCapture);
  window.addEventListener("blur", resetAll);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    stageEl.removeEventListener("pointerdown", onPointerDownCapture, { capture: true });
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    stageEl.removeEventListener("lostpointercapture", onLostPointerCapture);
    window.removeEventListener("blur", resetAll);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    resetAll();
  };
}
