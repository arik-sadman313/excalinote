import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
} from "@excalidraw/excalidraw/element/types";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

export function buildStraightLineElement(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  strokeColor: string,
  strokeWidth: number
): ExcalidrawElement {
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const [created] = convertToExcalidrawElements([
    {
      type: "line",
      x: minX,
      y: minY,
      width: Math.max(1, Math.abs(p2.x - p1.x)),
      height: Math.max(1, Math.abs(p2.y - p1.y)),
      points: [
        [p1.x - minX, p1.y - minY] as LocalPoint,
        [p2.x - minX, p2.y - minY] as LocalPoint,
      ],
      strokeColor,
      strokeWidth,
      roughness: 0,
      roundness: null,
      customData: { kind: "geometry", primitive: "line" },
    },
  ]);
  return created;
}

export function buildPrimitiveElement(
  kind: "circle" | "triangle" | "rectangle" | "polygon",
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  strokeColor: string,
  strokeWidth: number,
  polygonSides = 5
): ExcalidrawElement {
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const w = Math.max(8, Math.abs(p2.x - p1.x));
  const h = Math.max(8, Math.abs(p2.y - p1.y));

  if (kind === "rectangle") {
    const [created] = convertToExcalidrawElements([
      {
        type: "rectangle",
        x: minX,
        y: minY,
        width: w,
        height: h,
        strokeColor,
        strokeWidth,
        roughness: 0,
        roundness: null,
        customData: { kind: "geometry", primitive: "rect" },
      },
    ]);
    return created;
  }

  if (kind === "circle") {
    const [created] = convertToExcalidrawElements([
      {
        type: "ellipse",
        x: minX,
        y: minY,
        width: w,
        height: h,
        strokeColor,
        strokeWidth,
        roughness: 0,
        customData: { kind: "geometry", primitive: "circle" },
      },
    ]);
    return created;
  }

  if (kind === "triangle") {
    const localPts: LocalPoint[] = [
      [w / 2, 0] as LocalPoint,
      [w, h] as LocalPoint,
      [0, h] as LocalPoint,
      [w / 2, 0] as LocalPoint,
    ];
    const [created] = convertToExcalidrawElements([
      {
        type: "line",
        x: minX,
        y: minY,
        width: w,
        height: h,
        points: localPts,
        strokeColor,
        strokeWidth,
        roughness: 0,
        roundness: null,
        customData: { kind: "geometry", primitive: "triangle" },
      },
    ]);
    return created;
  }

  // Regular polygon inscribed inside bounding box
  const sides = Math.max(3, Math.min(16, polygonSides));
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const localPts: LocalPoint[] = [];
  for (let i = 0; i <= sides; i++) {
    const ang = -Math.PI / 2 + (i % sides) * ((Math.PI * 2) / sides);
    localPts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry] as LocalPoint);
  }
  const [created] = convertToExcalidrawElements([
    {
      type: "line",
      x: minX,
      y: minY,
      width: w,
      height: h,
      points: localPts,
      strokeColor,
      strokeWidth,
      roughness: 0,
      roundness: null,
      customData: { kind: "geometry", primitive: "polygon" },
    },
  ]);
  return created;
}
