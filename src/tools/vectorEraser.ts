import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/excalidraw/element/types";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export interface ScenePoint {
  x: number;
  y: number;
}

function rotatePoint(p: ScenePoint, center: ScenePoint, angle: number): ScenePoint {
  if (!angle) return p;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return {
    x: center.x + dx * c - dy * s,
    y: center.y + dx * s + dy * c,
  };
}

function unrotatePoint(p: ScenePoint, center: ScenePoint, angle: number): ScenePoint {
  return rotatePoint(p, center, -angle);
}

/**
 * Compute parameter intervals [t0, t1] in [0, 1] along segment A->B that lie
 * OUTSIDE the circle (cx, cy, r).
 */
export function subtractCircleFromSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number
): Array<[number, number]> {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;

  const a = dx * dx + dy * dy;
  if (a < 1e-9) {
    const inside = fx * fx + fy * fy <= r * r;
    return inside ? [] : [[0, 1]];
  }

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;

  if (disc <= 0) {
    // Line does not cross circle cleanly; check midpoint
    const midX = (ax + bx) / 2 - cx;
    const midY = (ay + by) / 2 - cy;
    return midX * midX + midY * midY <= r * r ? [] : [[0, 1]];
  }

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  const t2 = (-b + sqrtDisc) / (2 * a);
  const enter = Math.min(t1, t2);
  const exit = Math.max(t1, t2);

  if (exit <= 0 || enter >= 1) {
    return [[0, 1]];
  }

  const kept: Array<[number, number]> = [];
  if (enter > 1e-4) {
    kept.push([0, Math.min(1, enter)]);
  }
  if (exit < 1 - 1e-4) {
    kept.push([Math.max(0, exit), 1]);
  }
  return kept;
}

function generateId(): string {
  return `en_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

/**
 * Split a freedraw stroke geometrically against an eraser circle in scene space.
 * Preserves per-point pressures via linear interpolation at exact cut intersections.
 */
export function splitFreeDrawByCircle(
  el: ExcalidrawFreeDrawElement,
  cx: number,
  cy: number,
  radius: number
): { changed: boolean; replacements: ExcalidrawFreeDrawElement[] } {
  if (el.locked || el.isDeleted || el.points.length === 0) {
    return { changed: false, replacements: [el] };
  }

  // Quick AABB rejection
  const pad = radius + el.strokeWidth + 4;
  if (
    cx < el.x - pad ||
    cx > el.x + el.width + pad ||
    cy < el.y - pad ||
    cy > el.y + el.height + pad
  ) {
    return { changed: false, replacements: [el] };
  }

  const center = { x: el.x + el.width / 2, y: el.y + el.height / 2 };
  const worldPts: Array<{ x: number; y: number; p: number }> = el.points.map((pt, i) => {
    const raw = { x: el.x + pt[0], y: el.y + pt[1] };
    const world = rotatePoint(raw, center, el.angle);
    const pressure =
      el.pressures && i < el.pressures.length ? el.pressures[i] : 0.5;
    return { x: world.x, y: world.y, p: pressure };
  });

  if (worldPts.length === 1) {
    const d = Math.hypot(worldPts[0].x - cx, worldPts[0].y - cy);
    if (d <= radius) return { changed: true, replacements: [] };
    return { changed: false, replacements: [el] };
  }

  // Collect surviving polyline pieces
  const pieces: Array<Array<{ x: number; y: number; p: number }>> = [];
  let currentPiece: Array<{ x: number; y: number; p: number }> = [];
  let anyRemoved = false;

  const pushPoint = (pt: { x: number; y: number; p: number }) => {
    const last = currentPiece[currentPiece.length - 1];
    if (!last || Math.hypot(last.x - pt.x, last.y - pt.y) > 0.05) {
      currentPiece.push(pt);
    }
  };

  for (let i = 0; i < worldPts.length - 1; i++) {
    const A = worldPts[i];
    const B = worldPts[i + 1];
    const kept = subtractCircleFromSegment(A.x, A.y, B.x, B.y, cx, cy, radius);

    if (kept.length === 0) {
      anyRemoved = true;
      if (currentPiece.length > 0) {
        pieces.push(currentPiece);
        currentPiece = [];
      }
      continue;
    }

    if (kept.length === 1 && kept[0][0] === 0 && kept[0][1] === 1) {
      pushPoint(A);
      pushPoint(B);
      continue;
    }

    anyRemoved = true;
    for (let k = 0; k < kept.length; k++) {
      const [t0, t1] = kept[k];
      if (t0 > 0 && currentPiece.length > 0) {
        pieces.push(currentPiece);
        currentPiece = [];
      }
      const p0 = {
        x: A.x + (B.x - A.x) * t0,
        y: A.y + (B.y - A.y) * t0,
        p: A.p + (B.p - A.p) * t0,
      };
      const p1 = {
        x: A.x + (B.x - A.x) * t1,
        y: A.y + (B.y - A.y) * t1,
        p: A.p + (B.p - A.p) * t1,
      };
      pushPoint(p0);
      pushPoint(p1);
      if (t1 < 1) {
        pieces.push(currentPiece);
        currentPiece = [];
      }
    }
  }

  if (currentPiece.length > 0) {
    pieces.push(currentPiece);
  }

  if (!anyRemoved) {
    return { changed: false, replacements: [el] };
  }

  // Filter degenerate single-point fragments unless the stroke only had 2 points
  const validPieces = pieces.filter((piece) => piece.length >= 2);

  const replacements: ExcalidrawFreeDrawElement[] = validPieces.map((piece, idx) => {
    // Unrotate back into element-aligned frame if needed, or bake angle=0 cleanly
    const pts = el.angle
      ? piece.map((pt) => ({ ...unrotatePoint(pt, center, el.angle), p: pt.p }))
      : piece;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of piece) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }

    // Bake world coordinates directly with angle: 0 so split sub-strokes align identically
    const localPoints: LocalPoint[] = piece.map(
      (pt) => [pt.x - minX, pt.y - minY] as LocalPoint
    );
    const pressures = piece.map((pt) => pt.p);
    void pts;

    return {
      ...el,
      id: idx === 0 ? el.id : generateId(),
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      angle: 0 as ExcalidrawFreeDrawElement["angle"],
      points: localPoints,
      pressures,
      lastCommittedPoint: localPoints[localPoints.length - 1] ?? null,
      seed: idx === 0 ? el.seed : Math.floor(Math.random() * 2147483647),
      version: el.version + 1,
      versionNonce: Math.floor(Math.random() * 2147483647),
      updated: Date.now(),
    };
  });

  return { changed: true, replacements };
}

export function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function doesCircleHitElement(
  el: ExcalidrawElement,
  cx: number,
  cy: number,
  radius: number
): boolean {
  if (el.locked || el.isDeleted) return false;
  const pad = radius + (el.strokeWidth || 1) / 2 + 2;
  if (
    cx < el.x - pad ||
    cx > el.x + el.width + pad ||
    cy < el.y - pad ||
    cy > el.y + el.height + pad
  ) {
    return false;
  }

  if (el.type === "freedraw" || el.type === "line" || el.type === "arrow") {
    const pts = (el as ExcalidrawFreeDrawElement | ExcalidrawLinearElement).points;
    if (pts.length === 0) return false;
    const center = { x: el.x + el.width / 2, y: el.y + el.height / 2 };
    const world = pts.map((p) =>
      rotatePoint({ x: el.x + p[0], y: el.y + p[1] }, center, el.angle)
    );
    if (world.length === 1) {
      return Math.hypot(world[0].x - cx, world[0].y - cy) <= pad;
    }
    for (let i = 0; i < world.length - 1; i++) {
      if (
        distancePointToSegment(
          cx,
          cy,
          world[i].x,
          world[i].y,
          world[i + 1].x,
          world[i + 1].y
        ) <= pad
      ) {
        return true;
      }
    }
    return false;
  }

  // Generic bounding hit for rect/ellipse/text/image
  return true;
}

/**
 * Apply one eraser step across scene elements in either "by-size" or "whole-stroke" mode.
 */
export function applyVectorEraserAtPoint(
  elements: readonly ExcalidrawElement[],
  cx: number,
  cy: number,
  radius: number,
  mode: "by-size" | "whole-stroke"
): { changed: boolean; elements: ExcalidrawElement[] } {
  let changed = false;
  const nextElements: ExcalidrawElement[] = [];

  for (const el of elements) {
    if (el.isDeleted || el.locked) {
      nextElements.push(el);
      continue;
    }

    if (mode === "by-size" && el.type === "freedraw") {
      const res = splitFreeDrawByCircle(el, cx, cy, radius);
      if (res.changed) {
        changed = true;
        nextElements.push(...res.replacements);
      } else {
        nextElements.push(el);
      }
      continue;
    }

    if (doesCircleHitElement(el, cx, cy, radius)) {
      changed = true;
      // In whole-stroke (or non-freedraw hit in by-size), remove the element
      continue;
    }

    nextElements.push(el);
  }

  return { changed, elements: nextElements };
}
