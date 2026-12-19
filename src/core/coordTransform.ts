export interface ViewportTransformState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  offsetLeft?: number;
  offsetTop?: number;
}

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Convert Excalidraw scene coordinates to CSS pixel coordinates relative to the Excalidraw container.
 */
export function sceneToViewport(
  point: Point2D,
  state: ViewportTransformState
): Point2D {
  return {
    x: (point.x + state.scrollX) * state.zoom,
    y: (point.y + state.scrollY) * state.zoom,
  };
}

/**
 * Convert CSS pixel coordinates relative to the Excalidraw container into Excalidraw scene coordinates.
 */
export function viewportToScene(
  point: Point2D,
  state: ViewportTransformState
): Point2D {
  const z = state.zoom || 1;
  return {
    x: point.x / z - state.scrollX,
    y: point.y / z - state.scrollY,
  };
}

/**
 * Convert client (window) pointer coordinates to container-local viewport coordinates.
 */
export function clientToViewport(
  clientX: number,
  clientY: number,
  containerRect: DOMRect
): Point2D {
  return {
    x: clientX - containerRect.left,
    y: clientY - containerRect.top,
  };
}

/**
 * Convert client (window) pointer coordinates directly to scene coordinates.
 */
export function clientToScene(
  clientX: number,
  clientY: number,
  containerRect: DOMRect,
  state: ViewportTransformState
): Point2D {
  return viewportToScene(clientToViewport(clientX, clientY, containerRect), state);
}

/**
 * Convert scene pixels to centimeters using calibrated pxPerCm.
 */
export function pxToCm(px: number, pxPerCm: number): number {
  const safeScale = pxPerCm > 1 ? pxPerCm : 37.7952755906;
  return px / safeScale;
}

/**
 * Convert centimeters to scene pixels using calibrated pxPerCm.
 */
export function cmToPx(cm: number, pxPerCm: number): number {
  const safeScale = pxPerCm > 1 ? pxPerCm : 37.7952755906;
  return cm * safeScale;
}

export function getEffectiveDpr(maxMobileDpr = 2): number {
  if (typeof window === "undefined") return 1;
  const raw = window.devicePixelRatio || 1;
  const isMobileLike =
    typeof navigator !== "undefined" &&
    (/iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 1 && window.innerWidth < 1400));
  return isMobileLike ? Math.min(raw, maxMobileDpr) : Math.min(raw, 3);
}
