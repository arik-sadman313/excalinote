import type { RulerState } from "../core/toolTypes";
import { pxToCm } from "../core/coordTransform";

export type RulerHitPart = "none" | "body" | "tip-handle";

/**
 * Hit-test pointer (in scene coordinates) against the virtual ruler geometry.
 */
export function hitTestRuler(
  ruler: RulerState,
  scenePt: { x: number; y: number },
  zoom: number
): RulerHitPart {
  if (!ruler.active) return "none";

  const rad = (ruler.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;

  const dx = scenePt.x - ruler.x;
  const dy = scenePt.y - ruler.y;
  const along = dx * ux + dy * uy;
  const perp = dx * nx + dy * ny;

  const rulerDepthScene = 44 / Math.max(0.25, zoom);

  // Tip rotate/resize handle
  const tipCenterAlong = ruler.lengthPx - 12 / Math.max(0.25, zoom);
  const tipCenterPerp = rulerDepthScene / 2;
  if (
    Math.hypot(along - tipCenterAlong, perp - tipCenterPerp) <=
    16 / Math.max(0.25, zoom)
  ) {
    return "tip-handle";
  }

  if (along >= 0 && along <= ruler.lengthPx && perp >= 0 && perp <= rulerDepthScene) {
    return "body";
  }

  return "none";
}

/**
 * Update ruler angle and length when dragging tip handle, honoring locks.
 */
export function dragRulerTipHandle(
  ruler: RulerState,
  scenePt: { x: number; y: number },
  zoom: number
): RulerState {
  if (ruler.angleLocked && ruler.lengthLocked) {
    return ruler;
  }

  const dx = scenePt.x - ruler.x;
  const dy = scenePt.y - ruler.y;
  const dist = Math.hypot(dx, dy);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const minLen = 60 / Math.max(0.25, zoom);

  return {
    ...ruler,
    angleDeg: ruler.angleLocked ? ruler.angleDeg : Number(angle.toFixed(1)),
    lengthPx: ruler.lengthLocked ? ruler.lengthPx : Math.max(minLen, dist),
  };
}

/**
 * Project a scene point onto the ruler's top straight edge if close enough.
 */
export function snapStrokePointToRulerEdge(
  ruler: RulerState,
  scenePt: { x: number; y: number },
  pxPerCm: number,
  thresholdScene = 18
): { snapped: boolean; x: number; y: number; distFromOriginCm: number } {
  if (!ruler.active) {
    return { snapped: false, x: scenePt.x, y: scenePt.y, distFromOriginCm: 0 };
  }

  const rad = (ruler.angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const dx = scenePt.x - ruler.x;
  const dy = scenePt.y - ruler.y;
  const along = dx * ux + dy * uy;
  const perp = -dx * uy + dy * ux;

  if (along >= -10 && along <= ruler.lengthPx + 10 && Math.abs(perp) <= thresholdScene) {
    const clampedAlong = Math.max(0, Math.min(ruler.lengthPx, along));
    return {
      snapped: true,
      x: ruler.x + clampedAlong * ux,
      y: ruler.y + clampedAlong * uy,
      distFromOriginCm: pxToCm(clampedAlong, pxPerCm),
    };
  }

  return { snapped: false, x: scenePt.x, y: scenePt.y, distFromOriginCm: 0 };
}
