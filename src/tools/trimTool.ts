import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/excalidraw/element/types";
import { parseCustomData } from "../core/customData";
import {
  circleCircleIntersections,
  segmentCircleIntersections,
  segmentSegmentIntersection,
} from "./snapEngine";
import { distancePointToSegment } from "./vectorEraser";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export interface TrimCandidate {
  targetElementId: string;
  previewPoints: Array<{ x: number; y: number }>;
  applyTrim: () => ExcalidrawElement[];
}

interface Seg2D {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

function extractElementSegments(el: ExcalidrawElement): Seg2D[] {
  if (el.type === "line" || el.type === "arrow") {
    const pts = (el as ExcalidrawLinearElement).points;
    const segs: Seg2D[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      segs.push({
        ax: el.x + pts[i][0],
        ay: el.y + pts[i][1],
        bx: el.x + pts[i + 1][0],
        by: el.y + pts[i + 1][1],
      });
    }
    return segs;
  }
  if (el.type === "rectangle") {
    const x0 = el.x;
    const y0 = el.y;
    const x1 = el.x + el.width;
    const y1 = el.y + el.height;
    return [
      { ax: x0, ay: y0, bx: x1, by: y0 },
      { ax: x1, ay: y0, bx: x1, by: y1 },
      { ax: x1, ay: y1, bx: x0, by: y1 },
      { ax: x0, ay: y1, bx: x0, by: y0 },
    ];
  }
  return [];
}

function buildLinearPiece(
  template: ExcalidrawLinearElement,
  worldPts: Array<{ x: number; y: number }>,
  keepId: boolean
): ExcalidrawElement {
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
  const [created] = convertToExcalidrawElements([
    {
      type: "line",
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      points: localPts,
      strokeColor: template.strokeColor,
      strokeWidth: template.strokeWidth,
      strokeStyle: template.strokeStyle,
      opacity: template.opacity,
      roughness: 0,
      roundness: null,
      customData: template.customData ?? { kind: "geometry", primitive: "line" },
    },
  ]);
  if (keepId) {
    return { ...created, id: template.id };
  }
  return created;
}

function normalizeAngleDiff(a: number, start: number, sweep: number): number {
  const dir = sweep >= 0 ? 1 : -1;
  let diff = (a - start) * dir;
  while (diff < 0) diff += Math.PI * 2;
  while (diff >= Math.PI * 2) diff -= Math.PI * 2;
  return diff / Math.max(1e-6, Math.abs(sweep));
}

/**
 * Find the overhanging segment or arc interval under (px, py) between nearest
 * CAD intersections, returning both a preview polyline and a pure `applyTrim()` function.
 */
export function findTrimCandidateAtPoint(
  elements: readonly ExcalidrawElement[],
  px: number,
  py: number,
  hitRadius = 14
): TrimCandidate | null {
  const trimmables = elements.filter((el) => {
    if (el.isDeleted || el.locked) return false;
    if (el.type !== "line" && el.type !== "arrow") return false;
    const custom = parseCustomData(el.customData);
    if (
      custom?.kind === "dimension-length" ||
      custom?.kind === "dimension-angle" ||
      custom?.kind === "fill-region" ||
      custom?.kind === "page-frame"
    ) {
      return false;
    }
    return true;
  }) as ExcalidrawLinearElement[];

  let bestEl: ExcalidrawLinearElement | null = null;
  let bestDist = hitRadius;
  let bestSegIdx = 0;

  for (const el of trimmables) {
    const pts = el.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = distancePointToSegment(
        px,
        py,
        el.x + pts[i][0],
        el.y + pts[i][1],
        el.x + pts[i + 1][0],
        el.y + pts[i + 1][1]
      );
      if (d < bestDist) {
        bestDist = d;
        bestEl = el;
        bestSegIdx = i;
      }
    }
  }

  if (!bestEl) return null;

  const custom = parseCustomData(bestEl.customData);
  const isArcOrCircle =
    custom?.kind === "geometry" &&
    (custom.primitive === "arc" || custom.primitive === "circle") &&
    custom.center &&
    typeof custom.radius === "number";

  const otherElements = elements.filter((e) => !e.isDeleted && e.id !== bestEl!.id);

  // Case 1: Trimming an Arc or Circle
  if (isArcOrCircle && custom.center && custom.radius) {
    const cx = custom.center.x;
    const cy = custom.center.y;
    const r = custom.radius;
    const startAng = custom.startAngle ?? 0;
    const endAng = custom.endAngle ?? Math.PI * 2;
    const sweep = endAng - startAng;
    const isFullCircle = Math.abs(Math.abs(sweep) - Math.PI * 2) < 0.05;

    const cutParams: number[] = [];
    for (const other of otherElements) {
      const oCustom = parseCustomData(other.customData);
      if (
        oCustom?.kind === "geometry" &&
        (oCustom.primitive === "arc" || oCustom.primitive === "circle") &&
        oCustom.center &&
        oCustom.radius
      ) {
        const hits = circleCircleIntersections(
          cx,
          cy,
          r,
          oCustom.center.x,
          oCustom.center.y,
          oCustom.radius
        );
        for (const h of hits) {
          const ang = Math.atan2(h.y - cy, h.x - cx);
          const u = normalizeAngleDiff(ang, startAng, sweep);
          if (u > 0.005 && u < 0.995) cutParams.push(u);
        }
      } else {
        for (const s of extractElementSegments(other)) {
          const hits = segmentCircleIntersections(s.ax, s.ay, s.bx, s.by, cx, cy, r);
          for (const h of hits) {
            const ang = Math.atan2(h.y - cy, h.x - cx);
            const u = normalizeAngleDiff(ang, startAng, sweep);
            if (u > 0.005 && u < 0.995) cutParams.push(u);
          }
        }
      }
    }

    const sorted = Array.from(new Set([0, ...cutParams, 1])).sort((a, b) => a - b);
    const pointerAng = Math.atan2(py - cy, px - cx);
    const uPtr = normalizeAngleDiff(pointerAng, startAng, sweep);

    if (sorted.length <= 2) {
      // No intersections: trimming removes the whole arc
      const previewPoints = bestEl.points.map((p) => ({
        x: bestEl!.x + p[0],
        y: bestEl!.y + p[1],
      }));
      return {
        targetElementId: bestEl.id,
        previewPoints,
        applyTrim: () => elements.filter((e) => e.id !== bestEl!.id),
      };
    }

    let segU0 = 0;
    let segU1 = 1;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (uPtr >= sorted[i] - 0.02 && uPtr <= sorted[i + 1] + 0.02) {
        segU0 = sorted[i];
        segU1 = sorted[i + 1];
        break;
      }
    }

    const sampleArc = (uStart: number, uEnd: number) => {
      const pts: Array<{ x: number; y: number }> = [];
      const steps = Math.max(8, Math.ceil((uEnd - uStart) * 48));
      for (let i = 0; i <= steps; i++) {
        const a = startAng + sweep * (uStart + ((uEnd - uStart) * i) / steps);
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
      return pts;
    };

    const previewPoints = sampleArc(segU0, segU1);
    return {
      targetElementId: bestEl.id,
      previewPoints,
      applyTrim: () => {
        const replacements: ExcalidrawElement[] = [];
        if (isFullCircle) {
          // Removing [segU0, segU1] leaves single arc from segU1 -> segU0 + 1
          const remStart = startAng + sweep * segU1;
          const remEnd = startAng + sweep * (segU0 + 1);
          const pts = sampleArc(segU1, segU0 + 1);
          const piece = buildLinearPiece(bestEl!, pts, true);
          replacements.push({
            ...piece,
            customData: {
              kind: "geometry",
              primitive: "arc",
              center: { x: cx, y: cy },
              radius: r,
              startAngle: remStart,
              endAngle: remEnd,
            },
          });
        } else {
          if (segU0 > 0.01) {
            const pA = sampleArc(0, segU0);
            const elA = buildLinearPiece(bestEl!, pA, true);
            replacements.push({
              ...elA,
              customData: {
                kind: "geometry",
                primitive: "arc",
                center: { x: cx, y: cy },
                radius: r,
                startAngle: startAng,
                endAngle: startAng + sweep * segU0,
              },
            });
          }
          if (segU1 < 0.99) {
            const pB = sampleArc(segU1, 1);
            const elB = buildLinearPiece(bestEl!, pB, replacements.length === 0);
            replacements.push({
              ...elB,
              customData: {
                kind: "geometry",
                primitive: "arc",
                center: { x: cx, y: cy },
                radius: r,
                startAngle: startAng + sweep * segU1,
                endAngle: endAng,
              },
            });
          }
        }
        return elements.flatMap((e) => (e.id === bestEl!.id ? replacements : [e]));
      },
    };
  }

  // Case 2: Trimming a straight line segment (or sub-segment of a polyline)
  const pts = bestEl.points;
  const ax = bestEl.x + pts[bestSegIdx][0];
  const ay = bestEl.y + pts[bestSegIdx][1];
  const bx = bestEl.x + pts[bestSegIdx + 1][0];
  const by = bestEl.y + pts[bestSegIdx + 1][1];
  const segDx = bx - ax;
  const segDy = by - ay;
  const segLenSq = segDx * segDx + segDy * segDy;
  if (segLenSq < 1e-6) return null;

  const tList: number[] = [0, 1];
  for (const other of otherElements) {
    const oCustom = parseCustomData(other.customData);
    if (
      oCustom?.kind === "geometry" &&
      (oCustom.primitive === "arc" || oCustom.primitive === "circle") &&
      oCustom.center &&
      oCustom.radius
    ) {
      const hits = segmentCircleIntersections(
        ax,
        ay,
        bx,
        by,
        oCustom.center.x,
        oCustom.center.y,
        oCustom.radius
      );
      for (const h of hits) {
        const t = ((h.x - ax) * segDx + (h.y - ay) * segDy) / segLenSq;
        if (t > 0.005 && t < 0.995) tList.push(t);
      }
    } else {
      for (const s of extractElementSegments(other)) {
        const hit = segmentSegmentIntersection(ax, ay, bx, by, s.ax, s.ay, s.bx, s.by);
        if (hit) {
          const t = ((hit.x - ax) * segDx + (hit.y - ay) * segDy) / segLenSq;
          if (t > 0.005 && t < 0.995) tList.push(t);
        }
      }
    }
  }

  const sortedT = Array.from(new Set(tList)).sort((a, b) => a - b);
  const tPtr = Math.max(
    0,
    Math.min(1, ((px - ax) * segDx + (py - ay) * segDy) / segLenSq)
  );

  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < sortedT.length - 1; i++) {
    if (tPtr >= sortedT[i] - 0.01 && tPtr <= sortedT[i + 1] + 0.01) {
      t0 = sortedT[i];
      t1 = sortedT[i + 1];
      break;
    }
  }

  const cutA = { x: ax + t0 * segDx, y: ay + t0 * segDy };
  const cutB = { x: ax + t1 * segDx, y: ay + t1 * segDy };

  return {
    targetElementId: bestEl.id,
    previewPoints: [cutA, cutB],
    applyTrim: () => {
      const worldPts = pts.map((p) => ({ x: bestEl!.x + p[0], y: bestEl!.y + p[1] }));
      const pieces: Array<Array<{ x: number; y: number }>> = [];

      // Left portion (vertices 0..bestSegIdx + optional cutA)
      const leftPts = worldPts.slice(0, bestSegIdx + 1);
      if (t0 > 0.005) leftPts.push(cutA);
      if (leftPts.length >= 2) pieces.push(leftPts);

      // Right portion (optional cutB + vertices bestSegIdx+1..end)
      const rightPts: Array<{ x: number; y: number }> = [];
      if (t1 < 0.995) rightPts.push(cutB);
      rightPts.push(...worldPts.slice(bestSegIdx + 1));
      if (rightPts.length >= 2) pieces.push(rightPts);

      const replacements = pieces.map((piece, idx) =>
        buildLinearPiece(bestEl!, piece, idx === 0)
      );
      return elements.flatMap((e) => (e.id === bestEl!.id ? replacements : [e]));
    },
  };
}
