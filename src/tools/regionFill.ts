import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/excalidraw/element/types";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

interface FillResult {
  ok: true;
  element: ExcalidrawElement;
  insertBeforeIndex: number;
}

interface FillError {
  ok: false;
  reason: string;
}

function douglasPeucker(
  pts: Array<{ x: number; y: number }>,
  epsilon: number
): Array<{ x: number; y: number }> {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let index = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    let dist: number;
    if (lenSq < 1e-9) {
      dist = Math.hypot(p.x - first.x, p.y - first.y);
    } else {
      const t = ((p.x - first.x) * dx + (p.y - first.y) * dy) / lenSq;
      const projX = first.x + t * dx;
      const projY = first.y + t * dy;
      dist = Math.hypot(p.x - projX, p.y - projY);
    }
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeucker(pts.slice(0, index + 1), epsilon);
    const right = douglasPeucker(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function traceMooreContour(
  filled: Uint8Array,
  width: number,
  height: number
): Array<{ x: number; y: number }> {
  // Find top-left filled pixel
  let startX = -1;
  let startY = -1;
  for (let y = 1; y < height - 1 && startY === -1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (filled[y * width + x] === 1) {
        startX = x;
        startY = y;
        break;
      }
    }
  }
  if (startX === -1) return [];

  // 8-connected Moore neighborhood clockwise starting from West
  const dirs = [
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
  ];

  const boundary: Array<{ x: number; y: number }> = [];
  let cx = startX;
  let cy = startY;
  let backtrackDir = 0;
  const maxSteps = width * height * 2;

  for (let step = 0; step < maxSteps; step++) {
    boundary.push({ x: cx, y: cy });
    let found = false;
    for (let k = 0; k < 8; k++) {
      const dir = (backtrackDir + k) % 8;
      const nx = cx + dirs[dir][0];
      const ny = cy + dirs[dir][1];
      if (nx >= 0 && nx < width && ny >= 0 && ny < height && filled[ny * width + nx] === 1) {
        cx = nx;
        cy = ny;
        backtrackDir = (dir + 5) % 8;
        found = true;
        break;
      }
    }
    if (!found) break;
    if (cx === startX && cy === startY && boundary.length > 2) {
      break;
    }
  }
  return boundary;
}

/**
 * Detect a closed region bounded by strokes/shapes at (seedX, seedY) in scene space
 * and create a crisp closed vector Excalidraw polygon element layered behind the bounding strokes.
 */
export function fillClosedRegionAtPoint(
  elements: readonly ExcalidrawElement[],
  seedX: number,
  seedY: number,
  fillColor: string,
  fillOpacity: number
): FillResult | FillError {
  if (typeof document === "undefined") {
    return { ok: false, reason: "Canvas unavailable" };
  }

  // Filter potential boundary elements (skip fill-regions, page frames, deleted)
  const candidates: Array<{ el: ExcalidrawElement; idx: number }> = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.isDeleted) continue;
    const kind = (el.customData as { kind?: string } | undefined)?.kind;
    if (kind === "fill-region" || kind === "page-frame") continue;
    if (
      el.type !== "freedraw" &&
      el.type !== "line" &&
      el.type !== "arrow" &&
      el.type !== "rectangle" &&
      el.type !== "ellipse" &&
      el.type !== "diamond"
    ) {
      continue;
    }
    candidates.push({ el, idx: i });
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.width);
    maxY = Math.max(maxY, el.y + el.height);
  }

  if (candidates.length === 0) {
    return { ok: false, reason: "No closed shapes or strokes found" };
  }

  const pad = 24;
  minX = Math.min(minX - pad, seedX - pad);
  minY = Math.min(minY - pad, seedY - pad);
  maxX = Math.max(maxX + pad, seedX + pad);
  maxY = Math.max(maxY + pad, seedY + pad);

  const sceneW = Math.max(40, maxX - minX);
  const sceneH = Math.max(40, maxY - minY);
  const maxDim = 720;
  const scale = Math.min(1.5, maxDim / Math.max(sceneW, sceneH));
  const bmpW = Math.max(32, Math.ceil(sceneW * scale));
  const bmpH = Math.max(32, Math.ceil(sceneH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = bmpW;
  canvas.height = bmpH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { ok: false, reason: "2D context unavailable" };

  ctx.clearRect(0, 0, bmpW, bmpH);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const { el } of candidates) {
    const sw = Math.max(2.5 / scale, el.strokeWidth || 2);
    ctx.lineWidth = sw;
    if (el.type === "freedraw" || el.type === "line" || el.type === "arrow") {
      const pts = (el as ExcalidrawFreeDrawElement | ExcalidrawLinearElement).points;
      if (pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(el.x + pts[0][0], el.y + pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(el.x + pts[i][0], el.y + pts[i][1]);
      }
      ctx.stroke();
    } else if (el.type === "rectangle") {
      ctx.strokeRect(el.x, el.y, el.width, el.height);
    } else if (el.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(
        el.x + el.width / 2,
        el.y + el.height / 2,
        Math.max(1, el.width / 2),
        Math.max(1, el.height / 2),
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    } else if (el.type === "diamond") {
      const cx = el.x + el.width / 2;
      const cy = el.y + el.height / 2;
      ctx.beginPath();
      ctx.moveTo(cx, el.y);
      ctx.lineTo(el.x + el.width, cy);
      ctx.lineTo(cx, el.y + el.height);
      ctx.lineTo(el.x, cy);
      ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, bmpW, bmpH);
  const data = imgData.data;

  // Release canvas immediately for mobile memory hygiene
  canvas.width = 0;
  canvas.height = 0;

  const sx = Math.round((seedX - minX) * scale);
  const sy = Math.round((seedY - minY) * scale);
  if (sx <= 0 || sx >= bmpW - 1 || sy <= 0 || sy >= bmpH - 1) {
    return { ok: false, reason: "Click inside a closed shape" };
  }

  const isBarrier = (idx: number): boolean => data[idx * 4 + 3] > 32;
  if (isBarrier(sy * bmpW + sx)) {
    return { ok: false, reason: "Clicked directly on a stroke" };
  }

  const filled = new Uint8Array(bmpW * bmpH);
  const stack = new Int32Array(bmpW * bmpH);
  let sp = 0;
  stack[sp++] = sy * bmpW + sx;
  filled[sy * bmpW + sx] = 1;
  let count = 0;
  let hitBorder = false;

  while (sp > 0) {
    const pos = stack[--sp];
    const px = pos % bmpW;
    const py = (pos - px) / bmpW;
    count++;

    if (px === 0 || px === bmpW - 1 || py === 0 || py === bmpH - 1) {
      hitBorder = true;
      break;
    }

    const neighbors = [pos - 1, pos + 1, pos - bmpW, pos + bmpW];
    for (const n of neighbors) {
      if (filled[n] === 0 && !isBarrier(n)) {
        filled[n] = 1;
        stack[sp++] = n;
      }
    }
  }

  if (hitBorder || count < 12) {
    return { ok: false, reason: "Region is not closed" };
  }

  const rawBoundary = traceMooreContour(filled, bmpW, bmpH);
  if (rawBoundary.length < 3) {
    return { ok: false, reason: "Could not trace region boundary" };
  }

  const sceneBoundary = rawBoundary.map((p) => ({
    x: minX + p.x / scale,
    y: minY + p.y / scale,
  }));

  const simplified = douglasPeucker(sceneBoundary, Math.max(1.2, 1.5 / scale));
  if (simplified.length < 3) {
    return { ok: false, reason: "Region too small to vectorize" };
  }

  let bMinX = Infinity;
  let bMinY = Infinity;
  let bMaxX = -Infinity;
  let bMaxY = -Infinity;
  for (const p of simplified) {
    if (p.x < bMinX) bMinX = p.x;
    if (p.y < bMinY) bMinY = p.y;
    if (p.x > bMaxX) bMaxX = p.x;
    if (p.y > bMaxY) bMaxY = p.y;
  }

  const localPts: LocalPoint[] = simplified.map(
    (p) => [p.x - bMinX, p.y - bMinY] as LocalPoint
  );
  // Close loop back to start point
  localPts.push([localPts[0][0], localPts[0][1]] as LocalPoint);

  const created = convertToExcalidrawElements([
    {
      type: "line",
      x: bMinX,
      y: bMinY,
      width: Math.max(1, bMaxX - bMinX),
      height: Math.max(1, bMaxY - bMinY),
      points: localPts,
      strokeColor: "transparent",
      backgroundColor: fillColor,
      fillStyle: "solid",
      strokeWidth: 0,
      roughness: 0,
      opacity: fillOpacity,
      roundness: null,
      customData: {
        kind: "fill-region",
        opacity: fillOpacity,
      },
    },
  ]);

  // Insert behind the earliest bounding stroke (after any page-frame elements)
  let insertBeforeIndex = candidates[0]?.idx ?? 0;
  for (let i = 0; i < elements.length; i++) {
    const kind = (elements[i].customData as { kind?: string } | undefined)?.kind;
    if (kind === "page-frame") {
      insertBeforeIndex = Math.max(insertBeforeIndex, i + 1);
    }
  }

  return {
    ok: true,
    element: created[0],
    insertBeforeIndex,
  };
}
