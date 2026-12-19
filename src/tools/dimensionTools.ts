import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
  ExcalidrawTextElement,
} from "@excalidraw/excalidraw/element/types";
import {
  parseCustomData,
  type DimensionAngleCustomData,
  type DimensionLengthCustomData,
  type PointRef,
} from "../core/customData";
import { pxToCm } from "../core/coordTransform";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export function resolvePointRef(
  ref: PointRef,
  elements: readonly ExcalidrawElement[]
): { x: number; y: number } | null {
  if (ref.type === "fixed") {
    return Number.isFinite(ref.x) && Number.isFinite(ref.y)
      ? { x: ref.x, y: ref.y }
      : null;
  }
  const el = elements.find((e) => e.id === ref.elementId && !e.isDeleted);
  if (!el) return null;

  if (el.type === "line" || el.type === "arrow") {
    const pts = (el as ExcalidrawLinearElement).points;
    if (!pts || pts.length === 0) return null;
    const pt = pts[Math.max(0, Math.min(pts.length - 1, ref.pointIndex))];
    if (pt) return { x: el.x + pt[0], y: el.y + pt[1] };
    return null;
  } else if (el.type === "rectangle") {
    const corners = [
      { x: el.x, y: el.y },
      { x: el.x + el.width, y: el.y },
      { x: el.x + el.width, y: el.y + el.height },
      { x: el.x, y: el.y + el.height },
    ];
    return corners[ref.pointIndex % 4];
  }
  return { x: el.x, y: el.y };
}

/**
 * Find the closest vertex PointRef if near an element vertex, otherwise a fixed PointRef.
 */
export function makePointRefAtScenePos(
  pt: { x: number; y: number },
  elements: readonly ExcalidrawElement[],
  threshold = 12
): PointRef {
  let best: PointRef = { type: "fixed", x: pt.x, y: pt.y };
  let bestDist = threshold;

  for (const el of elements) {
    if (el.isDeleted) continue;
    const custom = parseCustomData(el.customData);
    if (
      custom?.kind === "page-frame" ||
      custom?.kind === "dimension-length" ||
      custom?.kind === "dimension-angle"
    ) {
      continue;
    }

    if (el.type === "line" || el.type === "arrow") {
      const pts = (el as ExcalidrawLinearElement).points;
      for (let i = 0; i < pts.length; i++) {
        const wx = el.x + pts[i][0];
        const wy = el.y + pts[i][1];
        const d = Math.hypot(wx - pt.x, wy - pt.y);
        if (d < bestDist) {
          bestDist = d;
          best = { type: "element-point", elementId: el.id, pointIndex: i };
        }
      }
    } else if (el.type === "rectangle") {
      const corners = [
        { x: el.x, y: el.y },
        { x: el.x + el.width, y: el.y },
        { x: el.x + el.width, y: el.y + el.height },
        { x: el.x, y: el.y + el.height },
      ];
      for (let i = 0; i < 4; i++) {
        const d = Math.hypot(corners[i].x - pt.x, corners[i].y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          best = { type: "element-point", elementId: el.id, pointIndex: i };
        }
      }
    }
  }
  return best;
}

function makeLineEl(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeColor: string,
  strokeWidth: number,
  customData: DimensionLengthCustomData | DimensionAngleCustomData,
  opts?: { startArrow?: "arrow" | null; endArrow?: "arrow" | null; dashed?: boolean }
): ExcalidrawElement {
  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  const [created] = convertToExcalidrawElements([
    {
      type: opts?.startArrow || opts?.endArrow ? "arrow" : "line",
      x: minX,
      y: minY,
      width: Math.max(1, Math.abs(x2 - x1)),
      height: Math.max(1, Math.abs(y2 - y1)),
      points: [
        [x1 - minX, y1 - minY] as LocalPoint,
        [x2 - minX, y2 - minY] as LocalPoint,
      ],
      strokeColor,
      strokeWidth,
      strokeStyle: opts?.dashed ? "dashed" : "solid",
      roughness: 0,
      roundness: null,
      startArrowhead: opts?.startArrow ?? null,
      endArrowhead: opts?.endArrow ?? null,
      customData,
    },
  ]);
  return created;
}

export function buildLengthDimensionElements(params: {
  p1Ref: PointRef;
  p2Ref: PointRef;
  offset: number;
  pxPerCm: number;
  elements: readonly ExcalidrawElement[];
  strokeColor: string;
  groupTag?: string;
}): ExcalidrawElement[] {
  const p1 = resolvePointRef(params.p1Ref, params.elements);
  const p2 = resolvePointRef(params.p2Ref, params.elements);
  if (!p1 || !p2) return [];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const lenPx = Math.hypot(dx, dy);
  if (!Number.isFinite(lenPx) || lenPx < 1) return [];

  const ux = dx / lenPx;
  const uy = dy / lenPx;
  const nx = -uy;
  const ny = ux;
  const off = params.offset;

  const d1 = { x: p1.x + nx * off, y: p1.y + ny * off };
  const d2 = { x: p2.x + nx * off, y: p2.y + ny * off };
  const groupTag =
    params.groupTag ?? `dimlen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const customData: DimensionLengthCustomData = {
    kind: "dimension-length",
    p1Ref: params.p1Ref,
    p2Ref: params.p2Ref,
    offset: off,
    unit: "cm",
    groupTag,
  };

  const ext1 = makeLineEl(p1.x, p1.y, d1.x, d1.y, params.strokeColor, 1, customData, {
    dashed: true,
  });
  const ext2 = makeLineEl(p2.x, p2.y, d2.x, d2.y, params.strokeColor, 1, customData, {
    dashed: true,
  });
  const dimLine = makeLineEl(d1.x, d1.y, d2.x, d2.y, params.strokeColor, 1.5, customData, {
    startArrow: "arrow",
    endArrow: "arrow",
  });

  const cmVal = pxToCm(lenPx, params.pxPerCm);
  const labelText = `${cmVal.toFixed(2)} cm`;
  const midX = (d1.x + d2.x) / 2 + nx * (off >= 0 ? 12 : -18);
  const midY = (d1.y + d2.y) / 2 + ny * (off >= 0 ? 12 : -18);

  const [label] = convertToExcalidrawElements([
    {
      type: "text",
      x: midX - labelText.length * 4,
      y: midY - 9,
      text: labelText,
      fontSize: 15,
      strokeColor: params.strokeColor,
      customData,
    },
  ]);

  return [ext1, ext2, dimLine, label];
}

export function buildAngleDimensionElements(params: {
  vertexRef: PointRef;
  ray1Ref: PointRef;
  ray2Ref: PointRef;
  radius: number;
  elements: readonly ExcalidrawElement[];
  strokeColor: string;
  groupTag?: string;
}): ExcalidrawElement[] {
  const v = resolvePointRef(params.vertexRef, params.elements);
  const r1 = resolvePointRef(params.ray1Ref, params.elements);
  const r2 = resolvePointRef(params.ray2Ref, params.elements);
  if (!v || !r1 || !r2) return [];
  if (
    Math.hypot(r1.x - v.x, r1.y - v.y) < 1e-3 ||
    Math.hypot(r2.x - v.x, r2.y - v.y) < 1e-3
  ) {
    return [];
  }

  const a1 = Math.atan2(r1.y - v.y, r1.x - v.x);
  const a2 = Math.atan2(r2.y - v.y, r2.x - v.x);

  // Choose shortest interior angular sweep
  let sweep = a2 - a1;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;

  const deg = (Math.abs(sweep) * 180) / Math.PI;
  const radius = Math.max(20, params.radius);
  const groupTag =
    params.groupTag ?? `dimang_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const customData: DimensionAngleCustomData = {
    kind: "dimension-angle",
    vertexRef: params.vertexRef,
    ray1Ref: params.ray1Ref,
    ray2Ref: params.ray2Ref,
    radius,
    groupTag,
  };

  const steps = 24;
  const worldPts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const ang = a1 + (sweep * i) / steps;
    worldPts.push({
      x: v.x + Math.cos(ang) * radius,
      y: v.y + Math.sin(ang) * radius,
    });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of worldPts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const localPts: LocalPoint[] = worldPts.map(
    (p) => [p.x - minX, p.y - minY] as LocalPoint
  );

  const [arcEl] = convertToExcalidrawElements([
    {
      type: "line",
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      points: localPts,
      strokeColor: params.strokeColor,
      strokeWidth: 1.5,
      roughness: 0,
      roundness: null,
      customData,
    },
  ]);

  const midAng = a1 + sweep / 2;
  const labelText = `${deg.toFixed(1)}°`;
  const lx = v.x + Math.cos(midAng) * (radius + 18) - labelText.length * 4;
  const ly = v.y + Math.sin(midAng) * (radius + 18) - 9;

  const [label] = convertToExcalidrawElements([
    {
      type: "text",
      x: lx,
      y: ly,
      text: labelText,
      fontSize: 15,
      strokeColor: params.strokeColor,
      customData,
    },
  ]);

  return [arcEl, label];
}

/**
 * Recompute all dynamic length & angle dimensions when geometry vertices move.
 */
export function recomputeDimensionsForScene(
  elements: readonly ExcalidrawElement[],
  pxPerCm: number
): ExcalidrawElement[] {
  const nonDimElements: ExcalidrawElement[] = [];
  const lengthGroups = new Map<
    string,
    { data: DimensionLengthCustomData; strokeColor: string }
  >();
  const angleGroups = new Map<
    string,
    { data: DimensionAngleCustomData; strokeColor: string }
  >();

  for (const el of elements) {
    if (el.isDeleted) continue;
    const custom = parseCustomData(el.customData);
    if (custom?.kind === "dimension-length") {
      const tag = custom.groupTag ?? el.id;
      if (!lengthGroups.has(tag)) {
        lengthGroups.set(tag, {
          data: custom,
          strokeColor: (el as ExcalidrawTextElement).strokeColor || "#38bdf8",
        });
      }
    } else if (custom?.kind === "dimension-angle") {
      const tag = custom.groupTag ?? el.id;
      if (!angleGroups.has(tag)) {
        angleGroups.set(tag, {
          data: custom,
          strokeColor: (el as ExcalidrawTextElement).strokeColor || "#38bdf8",
        });
      }
    } else {
      nonDimElements.push(el);
    }
  }

  if (lengthGroups.size === 0 && angleGroups.size === 0) {
    return [...elements];
  }

  const rebuilt: ExcalidrawElement[] = [...nonDimElements];

  for (const [tag, entry] of lengthGroups.entries()) {
    rebuilt.push(
      ...buildLengthDimensionElements({
        p1Ref: entry.data.p1Ref,
        p2Ref: entry.data.p2Ref,
        offset: entry.data.offset,
        pxPerCm,
        elements: nonDimElements,
        strokeColor: entry.strokeColor,
        groupTag: tag,
      })
    );
  }

  for (const [tag, entry] of angleGroups.entries()) {
    rebuilt.push(
      ...buildAngleDimensionElements({
        vertexRef: entry.data.vertexRef,
        ray1Ref: entry.data.ray1Ref,
        ray2Ref: entry.data.ray2Ref,
        radius: entry.data.radius,
        elements: nonDimElements,
        strokeColor: entry.strokeColor,
        groupTag: tag,
      })
    );
  }

  return rebuilt;
}
