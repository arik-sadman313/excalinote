import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";

export interface InputRouterCallbacks {
  getApi: () => ExcalidrawImperativeAPI | null;
  isStylusOnly: () => boolean;
  touchPansInStylusOnly?: () => boolean;
  allowTwoFingerInStylusOnly: () => boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBarrelToggleEraser: () => void;
  onCancelAccidentalTouchDot?: (firstTouchStartMs: number) => void;
  onWheelAdjust?: (e: WheelEvent) => boolean;
}

interface ActiveTouch {
  id: number;
  startX: number;
  startY: number;
  prevX: number;
  prevY: number;
  x: number;
  y: number;
  startTime: number;
}

const INTERACTIVE_UI_SELECTOR =
  ".en-popover, .en-toolbar-dock, .en-modal-backdrop, .en-file-drawer, .en-zoom-wrap, .en-page-strip, .en-scrollbar, .en-selection-bar, .en-lock-badge";

export function isInteractiveUiTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  return Boolean((target as Element).closest(INTERACTIVE_UI_SELECTOR));
}

export function attachInputRouter(
  stageEl: HTMLElement,
  callbacks: InputRouterCallbacks
): () => void {
  const activeTouches = new Map<number, ActiveTouch>();
  let maxConcurrentTouches = 0;
  let tapMovedTooMuch = false;
  let firstTouchStartTime = 0;
  let gestureActive = false;
  let gestureZoomed = false;
  let singleFingerPanActive = false;
  let lastCenter: { x: number; y: number } | null = null;
  let lastDist: number | null = null;
  let lastBarrelToggleAt = 0;

  const isMultiTouchGesture = () => activeTouches.size >= 2;
  const shouldTouchPanInStylusOnly = () =>
    callbacks.touchPansInStylusOnly ? callbacks.touchPansInStylusOnly() : true;

  const resetAllTouches = () => {
    activeTouches.clear();
    maxConcurrentTouches = 0;
    tapMovedTooMuch = false;
    firstTouchStartTime = 0;
    gestureActive = false;
    gestureZoomed = false;
    singleFingerPanActive = false;
    lastCenter = null;
    lastDist = null;
  };

  const onPointerDownCapture = (e: PointerEvent) => {
    if (isInteractiveUiTarget(e.target)) return;

    if (e.pointerType === "pen") {
      // Apple Pencil / S-Pen eraser end (button 5 / buttons 32) or barrel secondary button
      if (e.button === 5 || (e.buttons & 32) !== 0 || e.button === 2) {
        const now = performance.now();
        if (now - lastBarrelToggleAt > 220) {
          lastBarrelToggleAt = now;
          callbacks.onBarrelToggleEraser();
        }
      }
      return;
    }

    if (e.pointerType === "touch") {
      const now = performance.now();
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
      maxConcurrentTouches = Math.max(maxConcurrentTouches, activeTouches.size);
      if (activeTouches.size === 1) {
        tapMovedTooMuch = false;
        gestureZoomed = false;
        firstTouchStartTime = now;
      }

      if (callbacks.isStylusOnly()) {
        if (activeTouches.size === 1) {
          // Reject single-finger ink; optionally enable crisp 1-finger touch pan/scroll
          singleFingerPanActive = shouldTouchPanInStylusOnly();
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (!callbacks.allowTwoFingerInStylusOnly()) {
          singleFingerPanActive = false;
          e.stopPropagation();
          e.preventDefault();
          return;
        }
      } else if (activeTouches.size === 2 && now - firstTouchStartTime < 160) {
        // Cancel accidental brief touch dot if a 2nd finger lands quickly for pinch/pan
        callbacks.onCancelAccidentalTouchDot?.(firstTouchStartTime);
      }

      if (activeTouches.size >= 2) {
        singleFingerPanActive = false;
        const pts = Array.from(activeTouches.values());
        lastCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        lastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        gestureActive = true;
        // Prevent Excalidraw from treating additional finger as ink
        e.stopPropagation();
        e.preventDefault();
      }
    }
  };

  const onPointerMoveCapture = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    const entry = activeTouches.get(e.pointerId);
    if (!entry) return;

    const dx = e.clientX - entry.prevX;
    const dy = e.clientY - entry.prevY;
    entry.prevX = entry.x;
    entry.prevY = entry.y;
    entry.x = e.clientX;
    entry.y = e.clientY;
    if (Math.hypot(entry.x - entry.startX, entry.y - entry.startY) > 14) {
      tapMovedTooMuch = true;
    }

    if (callbacks.isStylusOnly() && activeTouches.size === 1) {
      if (singleFingerPanActive && (Math.abs(dx) > 0 || Math.abs(dy) > 0)) {
        const api = callbacks.getApi();
        if (api) {
          const st = api.getAppState();
          const zoom = Math.max(0.1, st.zoom.value || 1);
          api.updateScene({
            appState: {
              scrollX: st.scrollX + dx / zoom,
              scrollY: st.scrollY + dy / zoom,
            },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      }
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    if (isMultiTouchGesture() && activeTouches.size >= 2) {
      const allow = !callbacks.isStylusOnly() || callbacks.allowTwoFingerInStylusOnly();
      if (!allow) return;

      const pts = Array.from(activeTouches.values());
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);

      const api = callbacks.getApi();
      if (api && lastCenter && lastDist && lastDist > 10 && dist > 10) {
        const rect = stageEl.getBoundingClientRect();
        const st = api.getAppState();
        const oldZoom = st.zoom.value;
        const scaleFactor = dist / lastDist;
        if (Math.abs(scaleFactor - 1) > 0.015) {
          gestureZoomed = true;
        }
        const nextZoom = Math.max(0.1, Math.min(8, oldZoom * scaleFactor));

        const vx = cx - rect.left;
        const vy = cy - rect.top;
        const prevVx = lastCenter.x - rect.left;
        const prevVy = lastCenter.y - rect.top;

        // Scene coordinate under previous center stays under new center
        const sceneX = prevVx / oldZoom - st.scrollX;
        const sceneY = prevVy / oldZoom - st.scrollY;
        const nextScrollX = vx / nextZoom - sceneX;
        const nextScrollY = vy / nextZoom - sceneY;

        api.updateScene({
          appState: {
            zoom: { value: nextZoom as AppState["zoom"]["value"] },
            scrollX: nextScrollX,
            scrollY: nextScrollY,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }

      lastCenter = { x: cx, y: cy };
      lastDist = dist;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  const onPointerUpOrCancelCapture = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    const entry = activeTouches.get(e.pointerId);
    const now = performance.now();
    activeTouches.delete(e.pointerId);

    if (activeTouches.size < 2) {
      gestureActive = false;
      lastCenter = null;
      lastDist = null;
    }

    if (activeTouches.size === 0) {
      singleFingerPanActive = false;
      const tapStart = firstTouchStartTime || entry?.startTime || now;
      if (
        entry &&
        !tapMovedTooMuch &&
        !gestureZoomed &&
        now - tapStart < 260
      ) {
        if (maxConcurrentTouches === 2) {
          callbacks.onUndo();
        } else if (maxConcurrentTouches === 3) {
          callbacks.onRedo();
        }
      }
      maxConcurrentTouches = 0;
      tapMovedTooMuch = false;
      gestureZoomed = false;
      firstTouchStartTime = 0;
    }
  };

  const onTouchMovePreventOverscroll = (e: TouchEvent) => {
    // Only prevent iOS/Android bounce when touching the drawing canvas itself
    if (isInteractiveUiTarget(e.target)) return;
    if (e.touches.length >= 1) {
      e.preventDefault();
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (isInteractiveUiTarget(e.target)) return;
    if (callbacks.onWheelAdjust?.(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      resetAllTouches();
    }
  };

  stageEl.addEventListener("pointerdown", onPointerDownCapture, true);
  stageEl.addEventListener("pointermove", onPointerMoveCapture, true);
  stageEl.addEventListener("pointerup", onPointerUpOrCancelCapture, true);
  stageEl.addEventListener("pointercancel", onPointerUpOrCancelCapture, true);
  stageEl.addEventListener("lostpointercapture", onPointerUpOrCancelCapture, true);
  stageEl.addEventListener("touchmove", onTouchMovePreventOverscroll, { passive: false });
  stageEl.addEventListener("wheel", onWheel, { passive: false, capture: true });
  window.addEventListener("blur", resetAllTouches);
  document.addEventListener("visibilitychange", onVisibilityChange);

  void gestureActive;

  return () => {
    stageEl.removeEventListener("pointerdown", onPointerDownCapture, true);
    stageEl.removeEventListener("pointermove", onPointerMoveCapture, true);
    stageEl.removeEventListener("pointerup", onPointerUpOrCancelCapture, true);
    stageEl.removeEventListener("pointercancel", onPointerUpOrCancelCapture, true);
    stageEl.removeEventListener("lostpointercapture", onPointerUpOrCancelCapture, true);
    stageEl.removeEventListener("touchmove", onTouchMovePreventOverscroll);
    stageEl.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("blur", resetAllTouches);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    activeTouches.clear();
  };
}
