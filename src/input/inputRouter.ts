import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";

export interface InputRouterCallbacks {
  getApi: () => ExcalidrawImperativeAPI | null;
  isStylusOnly: () => boolean;
  allowTwoFingerInStylusOnly: () => boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBarrelToggleEraser: () => void;
  onWheelAdjust?: (e: WheelEvent) => boolean;
}

interface ActiveTouch {
  id: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  startTime: number;
}

export function attachInputRouter(
  stageEl: HTMLElement,
  callbacks: InputRouterCallbacks
): () => void {
  const activeTouches = new Map<number, ActiveTouch>();
  let maxConcurrentTouches = 0;
  let tapMovedTooMuch = false;
  let gestureActive = false;
  let lastCenter: { x: number; y: number } | null = null;
  let lastDist: number | null = null;
  let lastBarrelToggleAt = 0;

  const isMultiTouchGesture = () => activeTouches.size >= 2;

  const onPointerDownCapture = (e: PointerEvent) => {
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
      activeTouches.set(e.pointerId, {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        startTime: performance.now(),
      });
      maxConcurrentTouches = Math.max(maxConcurrentTouches, activeTouches.size);
      if (activeTouches.size === 1) {
        tapMovedTooMuch = false;
      }

      if (callbacks.isStylusOnly()) {
        // Reject single-finger touch ink/editing in capture phase before Excalidraw sees it
        if (activeTouches.size === 1 || !callbacks.allowTwoFingerInStylusOnly()) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
      }

      if (activeTouches.size === 2) {
        const pts = Array.from(activeTouches.values());
        lastCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        lastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        gestureActive = true;
        // Prevent Excalidraw from treating 2nd finger as ink
        e.stopPropagation();
      }
    }
  };

  const onPointerMoveCapture = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    const entry = activeTouches.get(e.pointerId);
    if (entry) {
      entry.x = e.clientX;
      entry.y = e.clientY;
      if (Math.hypot(entry.x - entry.startX, entry.y - entry.startY) > 14) {
        tapMovedTooMuch = true;
      }
    }

    if (callbacks.isStylusOnly() && activeTouches.size < 2) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }

    if (isMultiTouchGesture() && activeTouches.size === 2) {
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
      if (entry && !tapMovedTooMuch && now - entry.startTime < 280) {
        if (maxConcurrentTouches === 2) {
          callbacks.onUndo();
        } else if (maxConcurrentTouches === 3) {
          callbacks.onRedo();
        }
      }
      maxConcurrentTouches = 0;
      tapMovedTooMuch = false;
    }
  };

  const onTouchMovePreventOverscroll = (e: TouchEvent) => {
    // Prevent iOS/Android Safari rubber-band bounce on active drawing canvas
    if (e.touches.length >= 1) {
      e.preventDefault();
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (callbacks.onWheelAdjust?.(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  stageEl.addEventListener("pointerdown", onPointerDownCapture, true);
  stageEl.addEventListener("pointermove", onPointerMoveCapture, true);
  stageEl.addEventListener("pointerup", onPointerUpOrCancelCapture, true);
  stageEl.addEventListener("pointercancel", onPointerUpOrCancelCapture, true);
  stageEl.addEventListener("touchmove", onTouchMovePreventOverscroll, { passive: false });
  stageEl.addEventListener("wheel", onWheel, { passive: false, capture: true });

  void gestureActive;

  return () => {
    stageEl.removeEventListener("pointerdown", onPointerDownCapture, true);
    stageEl.removeEventListener("pointermove", onPointerMoveCapture, true);
    stageEl.removeEventListener("pointerup", onPointerUpOrCancelCapture, true);
    stageEl.removeEventListener("pointercancel", onPointerUpOrCancelCapture, true);
    stageEl.removeEventListener("touchmove", onTouchMovePreventOverscroll);
    stageEl.removeEventListener("wheel", onWheel, true);
    activeTouches.clear();
  };
}
