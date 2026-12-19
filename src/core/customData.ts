export type GeometryPrimitiveKind =
  | "line"
  | "arc"
  | "circle"
  | "polygon"
  | "rect"
  | "triangle";

export type PointRef =
  | { type: "element-point"; elementId: string; pointIndex: number }
  | { type: "fixed"; x: number; y: number };

export type LatexCustomData = {
  kind: "latex";
  tex: string;
  color: string;
  fontSize: number;
};

export type GraphStyle = "dark" | "light" | "transparent";

export type GraphCustomData = {
  kind: "graph";
  equations: string[];
  points: Array<[number, number]>;
  connectPoints: boolean;
  thickness: number;
  color: string;
  style: GraphStyle;
  showGrid: boolean;
  domain: {
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
  };
};

export type GeometryCustomData = {
  kind: "geometry";
  primitive: GeometryPrimitiveKind;
  locked?: boolean;
  /** Optional circle/arc metadata in scene coordinates for exact snapping & trimming */
  center?: { x: number; y: number };
  radius?: number;
  startAngle?: number;
  endAngle?: number;
};

export type DimensionLengthCustomData = {
  kind: "dimension-length";
  p1Ref: PointRef;
  p2Ref: PointRef;
  offset: number;
  unit: "cm";
  groupTag?: string;
};

export type DimensionAngleCustomData = {
  kind: "dimension-angle";
  vertexRef: PointRef;
  ray1Ref: PointRef;
  ray2Ref: PointRef;
  radius: number;
  groupTag?: string;
};

export type FillRegionCustomData = {
  kind: "fill-region";
  opacity: number;
};

export type PageFrameCustomData = {
  kind: "page-frame";
  pageIndex: number;
  templateAssetPath?: string;
  templatePage?: number;
  paperTheme: string;
};

export type ExcaliNoteCustomData =
  | LatexCustomData
  | GraphCustomData
  | GeometryCustomData
  | DimensionLengthCustomData
  | DimensionAngleCustomData
  | FillRegionCustomData
  | PageFrameCustomData;

export function parseCustomData(raw: unknown): ExcaliNoteCustomData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  switch (obj.kind) {
    case "latex":
      if (typeof obj.tex === "string") {
        return {
          kind: "latex",
          tex: obj.tex,
          color: typeof obj.color === "string" ? obj.color : "#ffffff",
          fontSize: typeof obj.fontSize === "number" ? obj.fontSize : 26,
        };
      }
      return null;
    case "graph":
      if (Array.isArray(obj.equations)) {
        const d = (obj.domain as Record<string, unknown>) ?? {};
        return {
          kind: "graph",
          equations: obj.equations.filter((e): e is string => typeof e === "string"),
          points: Array.isArray(obj.points)
            ? obj.points.filter(
                (p): p is [number, number] =>
                  Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number"
              )
            : [],
          connectPoints: Boolean(obj.connectPoints),
          thickness: typeof obj.thickness === "number" ? obj.thickness : 2,
          color: typeof obj.color === "string" ? obj.color : "#38bdf8",
          style: obj.style === "light" || obj.style === "transparent" ? obj.style : "dark",
          showGrid: obj.showGrid !== false,
          domain: {
            xMin: typeof d.xMin === "number" ? d.xMin : -10,
            xMax: typeof d.xMax === "number" ? d.xMax : 10,
            yMin: typeof d.yMin === "number" ? d.yMin : -7,
            yMax: typeof d.yMax === "number" ? d.yMax : 7,
          },
        };
      }
      return null;
    case "geometry":
      if (
        obj.primitive === "line" ||
        obj.primitive === "arc" ||
        obj.primitive === "circle" ||
        obj.primitive === "polygon" ||
        obj.primitive === "rect" ||
        obj.primitive === "triangle"
      ) {
        return obj as GeometryCustomData;
      }
      return null;
    case "dimension-length":
      if (obj.p1Ref && obj.p2Ref && typeof obj.offset === "number") {
        return obj as DimensionLengthCustomData;
      }
      return null;
    case "dimension-angle":
      if (obj.vertexRef && obj.ray1Ref && obj.ray2Ref && typeof obj.radius === "number") {
        return obj as DimensionAngleCustomData;
      }
      return null;
    case "fill-region":
      return {
        kind: "fill-region",
        opacity: typeof obj.opacity === "number" ? obj.opacity : 60,
      };
    case "page-frame":
      if (typeof obj.pageIndex === "number") {
        return obj as PageFrameCustomData;
      }
      return null;
    default:
      return null;
  }
}
