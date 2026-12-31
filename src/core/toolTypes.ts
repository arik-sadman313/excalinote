import type { ExcaliNoteThemeId } from "./themes";

export type PrimaryToolId =
  | "select"
  | "lasso"
  | "pen"
  | "highlighter"
  | "laser"
  | "eraser"
  | "fill"
  | "text"
  | "latex"
  | "image"
  | "ex-rectangle"
  | "diamond"
  | "ellipse"
  | "arrow"
  | "frame"
  | "line"
  | "node-edit"
  | "circle"
  | "triangle"
  | "rectangle"
  | "polygon"
  | "dim-length"
  | "dim-angle"
  | "trim"
  | "hand";

export interface ActiveToast {
  id: number;
  message: string;
}

export interface SnapIndicator {
  kind: "endpoint" | "midpoint" | "intersection" | "quadrant" | "grid" | "ruler";
  x: number;
  y: number;
  label?: string;
}

export interface RulerState {
  active: boolean;
  x: number; // scene coordinates of origin end
  y: number;
  angleDeg: number;
  lengthPx: number;
  angleLocked: boolean;
  lengthLocked: boolean;
}

export interface CompassState {
  active: boolean;
  cx: number; // pivot scene coords
  cy: number;
  radiusPx: number;
  radiusLocked: boolean;
  sweepAngleRad: number;
  isSweeping: boolean;
  startSweepRad: number;
}

export interface OverlayStateSnapshot {
  dirty?: boolean;
  eraserScreenPos: { x: number; y: number } | null;
  eraserRadiusPx: number;
  laserTrail: Array<{ x: number; y: number; t: number }>;
  lassoPoints: Array<{ x: number; y: number }>;
  snapIndicator: SnapIndicator | null;
  ruler: RulerState;
  compass: CompassState;
  rulerDrawLengthCm: number | null;
  angleDimStage: string | null;
  trimPreviewPoints: Array<{ x: number; y: number }> | null;
  activeNodeHandles: Array<{
    elementId: string;
    pointIndex: number;
    x: number;
    y: number;
    selected: boolean;
  }>;
  nodeMarqueeBox: { x1: number; y1: number; x2: number; y2: number } | null;
  regionFillActive: boolean;
}

export interface ThemePopoverProps {
  currentTheme: ExcaliNoteThemeId;
  onSelectTheme: (theme: ExcaliNoteThemeId) => void;
  onClose: () => void;
}
