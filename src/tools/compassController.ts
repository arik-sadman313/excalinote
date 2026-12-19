import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import type { CompassState } from "../core/toolTypes";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export type CompassHitPart = "none" | "pivot" | "nib";

export function hitTestCompass(
  compass: CompassState,
  scenePt: { x: number; y: number },
  zoom: number
): CompassHitPart {
  if (!compass.active) return "none";
  const hitR = 16 / Math.max(0.25, zoom);

  if (Math.hypot(scenePt.x - compass.cx, scenePt.y - compass.cy) <= hitR) {
    return "pivot";
  }

  const nibX = compass.cx + Math.cos(compass.sweepAngleRad) * compass.radiusPx;
  const nibY = compass.cy + Math.sin(compass.sweepAngleRad) * compass.radiusPx;
  if (Math.hypot(scenePt.x - nibX, scenePt.y - nibY) <= hitR) {
    return "nib";
  }

  return "none";
}

/**
 * Sample a circular arc (or full circle) into an Excalidraw linear geometry element
 * with `customData.kind = "geometry"` so it supports snapping, trimming, and dimensioning.
 */
export function buildCompassArcElement(params: {
  cx: number;
  cy: number;
  radiusPx: number;
  startAngleRad: number;
  endAngleRad: number;
  strokeColor: string;
  strokeWidth: number;
}): ExcalidrawElement {
  const { cx, cy, radiusPx, startAngleRad, endAngleRad, strokeColor, strokeWidth } = params;

  let sweep = endAngleRad - startAngleRad;
  // Normalize sweep into (-2π, 2π]
  while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
  while (sweep < -Math.PI * 2) sweep += Math.PI * 2;

  const isFullCircle = Math.abs(Math.abs(sweep) - Math.PI * 2) < 0.08 || Math.abs(sweep) < 0.05;
  const finalSweep = isFullCircle ? Math.PI * 2 : sweep;
  const steps = Math.max(16, Math.min(96, Math.ceil((Math.abs(finalSweep) * radiusPx) / 8)));

  const worldPts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const a = startAngleRad + (finalSweep * i) / steps;
    worldPts.push({
      x: cx + Math.cos(a) * radiusPx,
      y: cy + Math.sin(a) * radiusPx,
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

  const [created] = convertToExcalidrawElements([
    {
      type: "line",
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      points: localPts,
      strokeColor,
      strokeWidth,
      roughness: 0,
      roundness: null,
      customData: {
        kind: "geometry",
        primitive: isFullCircle ? "circle" : "arc",
        center: { x: cx, y: cy },
        radius: radiusPx,
        startAngle: startAngleRad,
        endAngle: startAngleRad + finalSweep,
      },
    },
  ]);

  return created;
}
