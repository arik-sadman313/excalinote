import type { ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import type { PenTipStyle } from "../settings";

export interface ExcalidrawPenStyleMapping {
  roughness: number;
  strokeWidthMultiplier: number;
  simulatePressure: boolean;
}

/**
 * Map ExcaliNote pen tip styles onto Excalidraw's native freedraw style attributes
 * so strokes render crisply with zero post-lift scene coordinate rewrites.
 */
export function mapTipStyleToExcalidraw(
  tipStyle: PenTipStyle,
  pressureSensitivity: boolean
): ExcalidrawPenStyleMapping {
  switch (tipStyle) {
    case "fineliner":
      return {
        roughness: 0,
        strokeWidthMultiplier: 1,
        simulatePressure: false,
      };
    case "fountain":
      return {
        roughness: 0,
        strokeWidthMultiplier: 1.12,
        simulatePressure: pressureSensitivity,
      };
    case "brush":
      return {
        roughness: 1,
        strokeWidthMultiplier: 1.08,
        simulatePressure: pressureSensitivity,
      };
    case "ballpoint":
    default:
      return {
        roughness: 0,
        strokeWidthMultiplier: 1,
        simulatePressure: pressureSensitivity,
      };
  }
}

/**
 * Non-shifting stroke post-processor retained for shape-snap compatibility.
 * Deliberately preserves `el.x`, `el.y`, and endpoint geometry so strokes never jump on pen lift.
 */
export function processFreeDrawStroke(
  el: ExcalidrawFreeDrawElement,
  options: {
    pressureSensitivity: boolean;
    strokeSmoothing: boolean;
    smoothingStrength: number;
    tipStyle: PenTipStyle;
  }
): { element: ExcalidrawFreeDrawElement; changed: boolean } {
  const { pressureSensitivity } = options;
  if (!pressureSensitivity && el.pressures.length > 0 && el.simulatePressure) {
    return {
      element: {
        ...el,
        simulatePressure: false,
        pressures: el.pressures.map(() => 0.5),
      },
      changed: true,
    };
  }
  return { element: el, changed: false };
}

export type RecognizedRoughShape =
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number }
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number }
  | { kind: "triangle"; pts: Array<[number, number]> };

/**
 * Lightweight heuristic shape recognition for hold-still shape snapping.
 */
export function recognizeRoughShape(
  points: ReadonlyArray<readonly [number, number]>,
  originX: number,
  originY: number
): RecognizedRoughShape | null {
  if (points.length < 6) return null;
  const world = points.map(([px, py]) => [originX + px, originY + py] as [number, number]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let totalLen = 0;

  for (let i = 0; i < world.length; i++) {
    const [x, y] = world[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (i > 0) {
      totalLen += Math.hypot(x - world[i - 1][0], y - world[i - 1][1]);
    }
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 18) return null;

  const first = world[0];
  const last = world[world.length - 1];
  const endDist = Math.hypot(last[0] - first[0], last[1] - first[1]);

  if (endDist > diag * 0.72 && endDist / Math.max(totalLen, 1) > 0.88) {
    return { kind: "line", x1: first[0], y1: first[1], x2: last[0], y2: last[1] };
  }

  if (endDist < Math.max(28, diag * 0.28)) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const radii = world.map(([x, y]) => Math.hypot(x - cx, y - cy));
    const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
    const radVar =
      radii.reduce((acc, r) => acc + Math.abs(r - meanR), 0) /
      (radii.length * Math.max(meanR, 1));
    const aspect = Math.min(w, h) / Math.max(w, h, 1);

    if (radVar < 0.14 && aspect > 0.72) {
      return { kind: "circle", cx, cy, r: meanR };
    }

    const corners: Array<[number, number]> = [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
    ];
    let rectErr = 0;
    for (const [x, y] of world) {
      const dLeft = Math.abs(x - minX);
      const dRight = Math.abs(x - maxX);
      const dTop = Math.abs(y - minY);
      const dBottom = Math.abs(y - maxY);
      rectErr += Math.min(dLeft, dRight, dTop, dBottom);
    }
    if (rectErr / (world.length * Math.max(diag, 1)) < 0.08 && aspect > 0.2) {
      return { kind: "rect", x: minX, y: minY, width: w, height: h };
    }

    const triBase = corners;
    void triBase;
    return null;
  }

  return null;
}
