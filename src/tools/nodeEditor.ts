import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/excalidraw/element/types";
import { parseCustomData } from "../core/customData";
import { recomputeDimensionsForScene } from "./dimensionTools";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export interface NodeHandle {
  elementId: string;
  pointIndex: number;
  x: number;
  y: number;
  selected: boolean;
}

export function extractEditableNodes(
  elements: readonly ExcalidrawElement[],
  selectedKeys: Set<string>
): NodeHandle[] {
  const handles: NodeHandle[] = [];

  for (const el of elements) {
    if (el.isDeleted || el.locked) continue;
    const custom = parseCustomData(el.customData);
    if (
      custom?.kind === "page-frame" ||
      custom?.kind === "fill-region" ||
      custom?.kind === "dimension-length" ||
      custom?.kind === "dimension-angle"
    ) {
      continue;
    }
    if (
      custom?.kind === "geometry" &&
      (custom.primitive === "arc" || custom.primitive === "circle")
    ) {
      continue;
    }

    if (el.type === "line" || el.type === "arrow") {
      const pts = (el as ExcalidrawLinearElement).points;
      for (let i = 0; i < pts.length; i++) {
        const key = `${el.id}:${i}`;
        handles.push({
          elementId: el.id,
          pointIndex: i,
          x: el.x + pts[i][0],
          y: el.y + pts[i][1],
          selected: selectedKeys.has(key),
        });
      }
    }
  }

  return handles;
}

export function nodeHandleKey(elementId: string, pointIndex: number): string {
  return `${elementId}:${pointIndex}`;
}

export function findHandlesInBox(
  handles: readonly NodeHandle[],
  x1: number,
  y1: number,
  x2: number,
  y2: number
): NodeHandle[] {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  return handles.filter(
    (h) => h.x >= minX && h.x <= maxX && h.y >= minY && h.y <= maxY
  );
}

/**
 * Move one or more selected vertex handles by (dx, dy) in scene space,
 * re-normalizing element bounding boxes and recomputing attached CAD dimensions.
 */
export function moveSelectedNodes(
  elements: readonly ExcalidrawElement[],
  selectedHandles: ReadonlyArray<{ elementId: string; pointIndex: number }>,
  dx: number,
  dy: number,
  pxPerCm: number
): ExcalidrawElement[] {
  if (selectedHandles.length === 0) return [...elements];

  const byElement = new Map<string, Set<number>>();
  for (const h of selectedHandles) {
    let set = byElement.get(h.elementId);
    if (!set) {
      set = new Set<number>();
      byElement.set(h.elementId, set);
    }
    set.add(h.pointIndex);
  }

  const moved = elements.map((el) => {
    const idxSet = byElement.get(el.id);
    if (!idxSet || (el.type !== "line" && el.type !== "arrow")) return el;

    const lin = el as ExcalidrawLinearElement;
    const worldPts = lin.points.map((pt, i) => ({
      x: el.x + pt[0] + (idxSet.has(i) ? dx : 0),
      y: el.y + pt[1] + (idxSet.has(i) ? dy : 0),
    }));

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

    return {
      ...lin,
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      points: localPts,
      lastCommittedPoint: localPts[localPts.length - 1] ?? null,
      version: lin.version + 1,
      versionNonce: Math.floor(Math.random() * 2147483647),
      updated: Date.now(),
    };
  });

  return recomputeDimensionsForScene(moved, pxPerCm);
}
