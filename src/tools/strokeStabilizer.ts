import type { ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

/**
 * Apply toggleable lightweight smoothing (weighted moving average preserving endpoints
 * and pressure array length) and optional constant-pressure normalization.
 */
export function processFreeDrawStroke(
  el: ExcalidrawFreeDrawElement,
  options: {
    pressureEnabled: boolean;
    smoothingEnabled: boolean;
    smoothingStrength: number;
  }
): ExcalidrawFreeDrawElement {
  const pts = el.points;
  if (pts.length <= 2 && options.pressureEnabled) {
    return el;
  }

  let nextPoints: LocalPoint[] = pts.map((p) => [p[0], p[1]] as LocalPoint);

  if (options.smoothingEnabled && pts.length >= 4) {
    const alpha = Math.max(0.05, Math.min(0.85, options.smoothingStrength));
    const passes = alpha > 0.5 ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      const smoothed: LocalPoint[] = [nextPoints[0]];
      for (let i = 1; i < nextPoints.length - 1; i++) {
        const prev = nextPoints[i - 1];
        const curr = nextPoints[i];
        const next = nextPoints[i + 1];
        const avgX = (prev[0] + curr[0] * 2 + next[0]) / 4;
        const avgY = (prev[1] + curr[1] * 2 + next[1]) / 4;
        smoothed.push([
          curr[0] + (avgX - curr[0]) * alpha,
          curr[1] + (avgY - curr[1]) * alpha,
        ] as LocalPoint);
      }
      smoothed.push(nextPoints[nextPoints.length - 1]);
      nextPoints = smoothed;
    }
  }

  // Re-normalize local origin so bounding box stays exact
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of nextPoints) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }

  const shiftedPoints = nextPoints.map(
    ([px, py]) => [px - minX, py - minY] as LocalPoint
  );

  const nextPressures = options.pressureEnabled
    ? [...el.pressures]
    : shiftedPoints.map(() => 0.5);

  return {
    ...el,
    x: el.x + minX,
    y: el.y + minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    points: shiftedPoints,
    pressures: nextPressures,
    simulatePressure: options.pressureEnabled ? el.simulatePressure : false,
    version: el.version + 1,
    versionNonce: Math.floor(Math.random() * 2147483647),
    updated: Date.now(),
  };
}

/**
 * Rough-to-clean shape recognition for optional hold-still shape snap.
 * Detects straight line, circle/ellipse, or axis-aligned rectangle.
 */
export function recognizeRoughShape(
  pts: readonly LocalPoint[],
  originX: number,
  originY: number
):
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number }
  | { kind: "ellipse"; x: number; y: number; width: number; height: number }
  | { kind: "rectangle"; x: number; y: number; width: number; height: number }
  | null {
  if (pts.length < 6) return null;

  const world = pts.map((p) => ({ x: originX + p[0], y: originY + p[1] }));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < world.length; i++) {
    const p = world[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - world[i - 1].x, p.y - world[i - 1].y);
    }
  }

  const w = maxX - minX;
  const h = maxY - minY;
  if (pathLen < 20) return null;

  const first = world[0];
  const last = world[world.length - 1];
  const endDist = Math.hypot(last.x - first.x, last.y - first.y);

  // Straight line test: path length close to endpoint distance
  if (endDist > 20 && pathLen / endDist < 1.12) {
    return { kind: "line", x1: first.x, y1: first.y, x2: last.x, y2: last.y };
  }

  // Closed shape test
  const diag = Math.hypot(w, h);
  if (diag < 25 || endDist > diag * 0.35) return null;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(4, w / 2);
  const ry = Math.max(4, h / 2);

  let ellipseErr = 0;
  let rectErr = 0;
  for (const p of world) {
    const nx = (p.x - cx) / rx;
    const ny = (p.y - cy) / ry;
    ellipseErr += Math.abs(Math.hypot(nx, ny) - 1);

    const dx = Math.min(Math.abs(p.x - minX), Math.abs(p.x - maxX));
    const dy = Math.min(Math.abs(p.y - minY), Math.abs(p.y - maxY));
    rectErr += Math.min(dx, dy) / Math.max(rx, ry);
  }
  ellipseErr /= world.length;
  rectErr /= world.length;

  if (ellipseErr < 0.22 && ellipseErr <= rectErr) {
    return { kind: "ellipse", x: minX, y: minY, width: w, height: h };
  }
  if (rectErr < 0.22) {
    return { kind: "rectangle", x: minX, y: minY, width: w, height: h };
  }
  return null;
}
