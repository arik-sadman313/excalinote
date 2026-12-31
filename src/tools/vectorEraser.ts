import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
} from "@excalidraw/excalidraw/element/types";

export interface ScenePoint {
  x: number;
  y: number;
  pressure: number;
}

interface ElementBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface CachedBBoxEntry {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  versionNonce: number;
  bbox: ElementBBox;
}

const elementBBoxCache = new WeakMap<ExcalidrawElement, CachedBBoxEntry>();

/**
 * Compute and cache world-space AABB for fast O(1) spatial pre-rejection across
 * heavy multi-thousand stroke scenes. Supports unrotated & rotated elements cleanly.
 */
function getElementWorldBBox(el: ExcalidrawElement): ElementBBox {
  const angle = el.angle ?? 0;
  const cached = elementBBoxCache.get(el);
  if (
    cached &&
    cached.x === el.x &&
    cached.y === el.y &&
    cached.width === el.width &&
    cached.height === el.height &&
    cached.angle === angle &&
    cached.versionNonce === el.versionNonce
  ) {
    return cached.bbox;
  }

  let lMinX = Math.min(el.x, el.x + (el.width || 0));
  let lMaxX = Math.max(el.x, el.x + (el.width || 0));
  let lMinY = Math.min(el.y, el.y + (el.height || 0));
  let lMaxY = Math.max(el.y, el.y + (el.height || 0));

  const pts = (el as { points?: ReadonlyArray<readonly [number, number]> }).points;
  if (pts && pts.length > 0) {
    let pMinX = Infinity;
    let pMinY = Infinity;
    let pMaxX = -Infinity;
    let pMaxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const px = el.x + pts[i][0];
      const py = el.y + pts[i][1];
      if (px < pMinX) pMinX = px;
      if (py < pMinY) pMinY = py;
      if (px > pMaxX) pMaxX = px;
      if (py > pMaxY) pMaxY = py;
    }
    if (pMinX < lMinX) lMinX = pMinX;
    if (pMinY < lMinY) lMinY = pMinY;
    if (pMaxX > lMaxX) lMaxX = pMaxX;
    if (pMaxY > lMaxY) lMaxY = pMaxY;
  }

  let bbox: ElementBBox;
  if (angle === 0) {
    bbox = { minX: lMinX, minY: lMinY, maxX: lMaxX, maxY: lMaxY };
  } else {
    const cx = el.x + (el.width || 0) / 2;
    const cy = el.y + (el.height || 0) / 2;
    const corners: Array<[number, number]> = [
      [lMinX, lMinY],
      [lMaxX, lMinY],
      [lMaxX, lMaxY],
      [lMinX, lMaxY],
    ];
    let wMinX = Infinity;
    let wMinY = Infinity;
    let wMaxX = -Infinity;
    let wMaxY = -Infinity;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const [px, py] of corners) {
      const dx = px - cx;
      const dy = py - cy;
      const rx = cx + dx * cos - dy * sin;
      const ry = cy + dx * sin + dy * cos;
      if (rx < wMinX) wMinX = rx;
      if (ry < wMinY) wMinY = ry;
      if (rx > wMaxX) wMaxX = rx;
      if (ry > wMaxY) wMaxY = ry;
    }
    bbox = { minX: wMinX, minY: wMinY, maxX: wMaxX, maxY: wMaxY };
  }

  elementBBoxCache.set(el, {
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
    angle,
    versionNonce: el.versionNonce,
    bbox,
  });
  return bbox;
}

function isCircleOutsideElementBBox(
  el: ExcalidrawElement,
  cx: number,
  cy: number,
  padRadius: number
): boolean {
  const b = getElementWorldBBox(el);
  return (
    cx + padRadius < b.minX ||
    cx - padRadius > b.maxX ||
    cy + padRadius < b.minY ||
    cy - padRadius > b.maxY
  );
}

function makeSubstrokeId(): string {
  return `stroke_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneAsDeleted(el: ExcalidrawElement): ExcalidrawElement {
  return {
    ...el,
    isDeleted: true,
    version: (el.version ?? 1) + 1,
    versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
    updated: Date.now(),
  };
}

function lerpPoint(a: ScenePoint, b: ScenePoint, t: number): ScenePoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
  };
}

/**
 * Subtract circle (cx, cy, r) from segment A->B.
 * Returns 0, 1, or 2 remaining subsegments in exact parameter order.
 */
export function subtractCircleFromSegment(
  a: ScenePoint,
  b: ScenePoint,
  cx: number,
  cy: number,
  r: number
): Array<[ScenePoint, ScenePoint]> {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - cx;
  const fy = a.y - cy;

  const A = dx * dx + dy * dy;
  if (A < 1e-8) {
    const inside = fx * fx + fy * fy <= r * r;
    return inside ? [] : [[a, b]];
  }

  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;

  if (disc <= 0) {
    return [[a, b]];
  }

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-B - sqrtDisc) / (2 * A);
  const t2 = (-B + sqrtDisc) / (2 * A);

  if (t2 <= 0 || t1 >= 1) {
    return [[a, b]];
  }

  if (t1 <= 0 && t2 >= 1) {
    return [];
  }

  const out: Array<[ScenePoint, ScenePoint]> = [];
  if (t1 > 0.0001) {
    out.push([a, lerpPoint(a, b, Math.min(1, t1))]);
  }
  if (t2 < 0.9999) {
    out.push([lerpPoint(a, b, Math.max(0, t2)), b]);
  }
  return out;
}

function buildFreeDrawFromScenePoints(
  template: ExcalidrawFreeDrawElement,
  pts: ScenePoint[]
): ExcalidrawFreeDrawElement {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const relPoints: Array<[number, number]> = pts.map((p) => [p.x - minX, p.y - minY]);
  const pressures = pts.map((p) => Math.max(0.05, Math.min(1, p.pressure)));

  return {
    ...template,
    id: makeSubstrokeId(),
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    points: relPoints,
    pressures,
    seed: Math.floor(Math.random() * 2147483647),
    version: 1,
    versionNonce: Math.floor(Math.random() * 2147483647),
    updated: Date.now(),
  };
}

/**
 * Split an ExcalidrawFreeDrawElement by an eraser circle in scene coordinates,
 * preserving per-vertex pressure values cleanly.
 */
export function splitFreeDrawByCircle(
  el: ExcalidrawFreeDrawElement,
  cx: number,
  cy: number,
  radius: number
): { changed: boolean; replacements: ExcalidrawFreeDrawElement[] } {
  if (el.locked || el.isDeleted) {
    return { changed: false, replacements: [el] };
  }

  const customData = el.customData as { kind?: string } | undefined;
  if (customData?.kind === "page-frame") {
    return { changed: false, replacements: [el] };
  }

  const effectiveRadius = radius;
  const rawPts = el.points;
  if (rawPts.length === 0) {
    return { changed: false, replacements: [el] };
  }

  if (isCircleOutsideElementBBox(el, cx, cy, effectiveRadius + 2)) {
    return { changed: false, replacements: [el] };
  }

  const angle = el.angle ?? 0;
  const centerX = el.x + el.width / 2;
  const centerY = el.y + el.height / 2;
  const localC = angle !== 0 ? rotatePoint(cx, cy, centerX, centerY, -angle) : { x: cx, y: cy };

  if (rawPts.length === 1) {
    const px = el.x + rawPts[0][0];
    const py = el.y + rawPts[0][1];
    if (Math.hypot(px - localC.x, py - localC.y) <= effectiveRadius) {
      return { changed: true, replacements: [] };
    }
    return { changed: false, replacements: [el] };
  }

  const scenePts: ScenePoint[] = rawPts.map((pt, idx) => ({
    x: el.x + pt[0],
    y: el.y + pt[1],
    pressure: el.pressures?.[idx] ?? 0.5,
  }));

  const spans: ScenePoint[][] = [];
  let currentSpan: ScenePoint[] = [];
  let touched = false;

  const pushSegment = (s: ScenePoint, e: ScenePoint) => {
    if (currentSpan.length === 0) {
      currentSpan.push(s, e);
    } else {
      const tail = currentSpan[currentSpan.length - 1];
      if (Math.hypot(tail.x - s.x, tail.y - s.y) < 0.75) {
        currentSpan.push(e);
      } else {
        spans.push(currentSpan);
        currentSpan = [s, e];
      }
    }
  };

  for (let i = 0; i < scenePts.length - 1; i++) {
    const a = scenePts[i];
    const b = scenePts[i + 1];
    const rem = subtractCircleFromSegment(a, b, localC.x, localC.y, effectiveRadius);
    if (
      rem.length !== 1 ||
      Math.hypot(rem[0][0].x - a.x, rem[0][0].y - a.y) > 0.05 ||
      Math.hypot(rem[0][1].x - b.x, rem[0][1].y - b.y) > 0.05
    ) {
      touched = true;
    }

    if (rem.length === 0) {
      if (currentSpan.length > 0) {
        spans.push(currentSpan);
        currentSpan = [];
      }
    } else if (rem.length === 1) {
      pushSegment(rem[0][0], rem[0][1]);
    } else {
      pushSegment(rem[0][0], rem[0][1]);
      if (currentSpan.length > 0) {
        spans.push(currentSpan);
        currentSpan = [];
      }
      currentSpan.push(rem[1][0], rem[1][1]);
    }
  }

  if (currentSpan.length > 0) {
    spans.push(currentSpan);
  }

  if (!touched) {
    return { changed: false, replacements: [el] };
  }

  const validSpans = spans.filter((sp) => {
    if (sp.length < 2) return false;
    let len = 0;
    for (let i = 0; i < sp.length - 1; i++) {
      len += Math.hypot(sp[i + 1].x - sp[i].x, sp[i + 1].y - sp[i].y);
    }
    return len >= 0.8;
  });

  if (validSpans.length === 0) {
    return { changed: true, replacements: [] };
  }

  const replacements = validSpans.map((sp) => buildFreeDrawFromScenePoints(el, sp));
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
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-8) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function rotatePoint(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angle: number
): { x: number; y: number } {
  if (!angle) return { x: px, y: py };
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

function pointInPolygon(px: number, py: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isFilledElement(el: ExcalidrawElement): boolean {
  return Boolean(
    el.backgroundColor &&
      el.backgroundColor !== "transparent" &&
      (el.opacity ?? 100) > 0
  );
}

/**
 * Hit-test non-freedraw or whole-stroke elements against a circle at (cx, cy).
 * Evaluates in the element's unrotated local frame and tests edge/perimeter distance
 * for hollow shapes so rotated corners and empty interiors are never falsely hit.
 */
export function doesCircleHitElement(
  el: ExcalidrawElement,
  cx: number,
  cy: number,
  radius: number
): boolean {
  if (el.locked || el.isDeleted) return false;
  const cd = el.customData as { kind?: string } | undefined;
  if (cd?.kind === "page-frame") return false;

  const strokePad = Math.max(1.5, (el.strokeWidth ?? 1) * 0.5);
  const hitRadius = radius + strokePad;

  if (isCircleOutsideElementBBox(el, cx, cy, hitRadius + 1)) {
    return false;
  }

  const boxCx = el.x + el.width / 2;
  const boxCy = el.y + el.height / 2;
  const local = rotatePoint(cx, cy, boxCx, boxCy, -(el.angle ?? 0));

  if (el.type === "line" || el.type === "arrow" || el.type === "freedraw") {
    const pts = (el as { points?: ReadonlyArray<readonly [number, number]> }).points ?? [];
    if (pts.length === 0) return false;
    if (pts.length === 1) {
      return Math.hypot(el.x + pts[0][0] - local.x, el.y + pts[0][1] - local.y) <= hitRadius;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const d = distancePointToSegment(
        local.x,
        local.y,
        el.x + pts[i][0],
        el.y + pts[i][1],
        el.x + pts[i + 1][0],
        el.y + pts[i + 1][1]
      );
      if (d <= hitRadius) return true;
    }
    if (isFilledElement(el) && pts.length >= 3) {
      const worldPts = pts.map((p) => [el.x + p[0], el.y + p[1]] as [number, number]);
      if (pointInPolygon(local.x, local.y, worldPts)) return true;
    }
    return false;
  }

  const left = Math.min(el.x, el.x + el.width);
  const right = Math.max(el.x, el.x + el.width);
  const top = Math.min(el.y, el.y + el.height);
  const bottom = Math.max(el.y, el.y + el.height);
  const w = right - left;
  const h = bottom - top;

  if (el.type === "rectangle") {
    if (isFilledElement(el)) {
      return (
        local.x >= left - hitRadius &&
        local.x <= right + hitRadius &&
        local.y >= top - hitRadius &&
        local.y <= bottom + hitRadius
      );
    }
    const edges: Array<[number, number, number, number]> = [
      [left, top, right, top],
      [right, top, right, bottom],
      [right, bottom, left, bottom],
      [left, bottom, left, top],
    ];
    return edges.some(
      ([ax, ay, bx, by]) => distancePointToSegment(local.x, local.y, ax, ay, bx, by) <= hitRadius
    );
  }

  if (el.type === "diamond") {
    const midX = (left + right) / 2;
    const midY = (top + bottom) / 2;
    const verts: Array<[number, number]> = [
      [midX, top],
      [right, midY],
      [midX, bottom],
      [left, midY],
    ];
    for (let i = 0; i < verts.length; i++) {
      const [ax, ay] = verts[i];
      const [bx, by] = verts[(i + 1) % verts.length];
      if (distancePointToSegment(local.x, local.y, ax, ay, bx, by) <= hitRadius) {
        return true;
      }
    }
    if (isFilledElement(el)) {
      const rx = Math.max(1, w / 2);
      const ry = Math.max(1, h / 2);
      if (Math.abs(local.x - midX) / rx + Math.abs(local.y - midY) / ry <= 1) {
        return true;
      }
    }
    return false;
  }

  if (el.type === "ellipse") {
    const midX = (left + right) / 2;
    const midY = (top + bottom) / 2;
    const rx = Math.max(1, w / 2);
    const ry = Math.max(1, h / 2);
    const dx = local.x - midX;
    const dy = local.y - midY;
    const norm = Math.hypot(dx / rx, dy / ry);
    if (isFilledElement(el) && norm <= 1) {
      return true;
    }
    // Check perimeter approximation using 24-segment polygon + radial projection
    const segs = 24;
    for (let i = 0; i < segs; i++) {
      const t1 = (i / segs) * Math.PI * 2;
      const t2 = ((i + 1) / segs) * Math.PI * 2;
      const d = distancePointToSegment(
        local.x,
        local.y,
        midX + Math.cos(t1) * rx,
        midY + Math.sin(t1) * ry,
        midX + Math.cos(t2) * rx,
        midY + Math.sin(t2) * ry
      );
      if (d <= hitRadius) return true;
    }
    return false;
  }

  // Text / image / frame: rotated AABB check
  return (
    local.x >= left - radius &&
    local.x <= right + radius &&
    local.y >= top - radius &&
    local.y <= bottom + radius
  );
}

/**
 * Apply vector eraser across scene elements at (cx, cy).
 * Erased / split elements emit `isDeleted: true` tombstones instead of splicing,
 * keeping Excalidraw's native Undo/Redo history consistent.
 */
export function applyVectorEraserAtPoint(
  elements: ReadonlyArray<ExcalidrawElement>,
  cx: number,
  cy: number,
  radius: number,
  mode: "by-size" | "whole-stroke"
): { changed: boolean; elements: ExcalidrawElement[] } {
  let changed = false;
  const result: ExcalidrawElement[] = [];

  for (const el of elements) {
    if (el.isDeleted) {
      result.push(el);
      continue;
    }
    if (el.locked) {
      result.push(el);
      continue;
    }
    const cd = el.customData as { kind?: string } | undefined;
    if (cd?.kind === "page-frame") {
      result.push(el);
      continue;
    }

    if (mode === "by-size" && el.type === "freedraw") {
      const split = splitFreeDrawByCircle(el as ExcalidrawFreeDrawElement, cx, cy, radius);
      if (split.changed) {
        changed = true;
        result.push(cloneAsDeleted(el));
        for (const r of split.replacements) {
          result.push(r);
        }
      } else {
        result.push(el);
      }
      continue;
    }

    if (doesCircleHitElement(el, cx, cy, radius)) {
      changed = true;
      result.push(cloneAsDeleted(el));
      continue;
    }

    result.push(el);
  }

  return { changed, elements: result };
}
