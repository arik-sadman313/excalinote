import React from "react";
import {
  Minus,
  Spline,
  Circle,
  Triangle,
  Square,
  Pentagon,
  Ruler,
  Compass,
  MoveHorizontal,
  Scissors,
  LineChart,
  Magnet,
  Lock,
  Unlock,
} from "lucide-react";
import type { CompassState, PrimaryToolId, RulerState } from "../core/toolTypes";
import { cmToPx, pxToCm } from "../core/coordTransform";

interface GeometryToolbarProps {
  open: boolean;
  activeTool: PrimaryToolId;
  onSelectTool: (tool: PrimaryToolId) => void;
  polygonSides: number;
  onChangePolygonSides: (sides: number) => void;
  ruler: RulerState;
  onToggleRuler: () => void;
  onChangeRuler: (patch: Partial<RulerState>) => void;
  compass: CompassState;
  onToggleCompass: () => void;
  onChangeCompass: (patch: Partial<CompassState>) => void;
  onDrawFullCompassCircle: () => void;
  pxPerCm: number;
  magneticSnap: boolean;
  onToggleMagneticSnap: () => void;
  onOpenGraphModal: () => void;
}

export const GeometryToolbar: React.FC<GeometryToolbarProps> = ({
  open,
  activeTool,
  onSelectTool,
  polygonSides,
  onChangePolygonSides,
  ruler,
  onToggleRuler,
  onChangeRuler,
  compass,
  onToggleCompass,
  onChangeCompass,
  onDrawFullCompassCircle,
  pxPerCm,
  magneticSnap,
  onToggleMagneticSnap,
  onOpenGraphModal,
}) => {
  if (!open) return null;

  const rulerLenCm = Number(pxToCm(ruler.lengthPx, pxPerCm).toFixed(2));
  const compassRadiusCm = Number(pxToCm(compass.radiusPx, pxPerCm).toFixed(2));

  return (
    <div className="en-toolbar-geometry" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-toolbar-scroll">
        <div className="en-tool-group">
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "line" ? "is-active" : ""}`}
            onClick={() => onSelectTool("line")}
            title="Straight Line (Snaps & follows ruler edge)"
          >
            <Minus size={16} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "node-edit" ? "is-active" : ""}`}
            onClick={() => onSelectTool("node-edit")}
            title="Node / Vertex Edit (drag vertex or box-select shared nodes)"
          >
            <Spline size={16} strokeWidth={1.9} />
          </button>
        </div>

        <div className="en-toolbar-sep" />

        {/* Geometric Primitives */}
        <div className="en-tool-group">
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "circle" ? "is-active" : ""}`}
            onClick={() => onSelectTool("circle")}
            title="Circle / Ellipse"
          >
            <Circle size={15} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "triangle" ? "is-active" : ""}`}
            onClick={() => onSelectTool("triangle")}
            title="Triangle"
          >
            <Triangle size={15} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "rectangle" ? "is-active" : ""}`}
            onClick={() => onSelectTool("rectangle")}
            title="Rectangle / Square"
          >
            <Square size={15} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "polygon" ? "is-active" : ""}`}
            onClick={() => onSelectTool("polygon")}
            title="Regular Polygon"
          >
            <Pentagon size={15} strokeWidth={1.9} />
          </button>
          {activeTool === "polygon" && (
            <label className="en-cad-inline" title="Polygon sides">
              <span>Sides</span>
              <input
                type="number"
                min={3}
                max={16}
                value={polygonSides}
                onChange={(e) =>
                  onChangePolygonSides(Math.max(3, Math.min(16, Number(e.target.value) || 5)))
                }
              />
            </label>
          )}
        </div>

        <div className="en-toolbar-sep" />

        {/* Drafting Instruments */}
        <div className="en-tool-group">
          <button
            type="button"
            className={`en-icon-btn ${ruler.active ? "is-active" : ""}`}
            onClick={onToggleRuler}
            title="Virtual Ruler"
          >
            <Ruler size={16} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${compass.active ? "is-active" : ""}`}
            onClick={onToggleCompass}
            title="Virtual Drafting Compass"
          >
            <Compass size={16} strokeWidth={1.9} />
          </button>
        </div>

        <div className="en-toolbar-sep" />

        {/* Dimensions & Trim */}
        <div className="en-tool-group">
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "dim-length" ? "is-active" : ""}`}
            onClick={() => onSelectTool("dim-length")}
            title="Length Dimension (click 2 points or segment)"
          >
            <MoveHorizontal size={15} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className={`en-icon-btn en-cad-text-btn ${
              activeTool === "dim-angle" ? "is-active" : ""
            }`}
            onClick={() => onSelectTool("dim-angle")}
            title="Angle Dimension (Vertex, Ray 1, Ray 2, Place Arc)"
          >
            ∠
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "trim" ? "is-active" : ""}`}
            onClick={() => onSelectTool("trim")}
            title="CAD Trim (click overhanging line/arc segment)"
          >
            <Scissors size={15} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className="en-icon-btn"
            onClick={onOpenGraphModal}
            title="Graph Plotter"
          >
            <LineChart size={15} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${magneticSnap ? "is-active" : ""}`}
            onClick={onToggleMagneticSnap}
            title={
              magneticSnap
                ? "Magnetic Snap: ON (endpoints, midpoints, intersections, quadrants)"
                : "Magnetic Snap: OFF"
            }
          >
            <Magnet size={15} strokeWidth={1.9} />
          </button>
        </div>

        {/* Contextual Ruler Controls */}
        {ruler.active && (
          <>
            <div className="en-toolbar-sep" />
            <div className="en-tool-group en-cad-context">
              <span className="en-cad-tag">Ruler</span>
              <label className="en-cad-inline">
                <span>Ang°</span>
                <input
                  type="number"
                  step={1}
                  value={Number(ruler.angleDeg.toFixed(1))}
                  onChange={(e) =>
                    onChangeRuler({ angleDeg: parseFloat(e.target.value) || 0 })
                  }
                />
              </label>
              <button
                className={`en-icon-btn en-xs ${ruler.angleLocked ? "is-active" : ""}`}
                onClick={() => onChangeRuler({ angleLocked: !ruler.angleLocked })}
                title="Lock Ruler Angle"
              >
                {ruler.angleLocked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>

              <label className="en-cad-inline">
                <span>Len</span>
                <input
                  type="number"
                  min={0.5}
                  max={50}
                  step={0.5}
                  value={rulerLenCm}
                  onChange={(e) => {
                    const cm = Math.max(0.5, parseFloat(e.target.value) || 1);
                    onChangeRuler({ lengthPx: cmToPx(cm, pxPerCm) });
                  }}
                />
                <span>cm</span>
              </label>
              <button
                className={`en-icon-btn en-xs ${ruler.lengthLocked ? "is-active" : ""}`}
                onClick={() => onChangeRuler({ lengthLocked: !ruler.lengthLocked })}
                title="Lock Ruler Length"
              >
                {ruler.lengthLocked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
            </div>
          </>
        )}

        {/* Contextual Compass Controls */}
        {compass.active && (
          <>
            <div className="en-toolbar-sep" />
            <div className="en-tool-group en-cad-context">
              <span className="en-cad-tag">Compass</span>
              <label className="en-cad-inline">
                <span>r</span>
                <input
                  type="number"
                  min={0.3}
                  max={40}
                  step={0.5}
                  value={compassRadiusCm}
                  onChange={(e) => {
                    const cm = Math.max(0.3, parseFloat(e.target.value) || 1);
                    onChangeCompass({ radiusPx: cmToPx(cm, pxPerCm) });
                  }}
                />
                <span>cm</span>
              </label>
              <button
                className={`en-icon-btn en-xs ${compass.radiusLocked ? "is-active" : ""}`}
                onClick={() => onChangeCompass({ radiusLocked: !compass.radiusLocked })}
                title="Lock Compass Radius"
              >
                {compass.radiusLocked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <button
                className="en-btn en-btn-ghost en-btn-xs"
                onClick={onDrawFullCompassCircle}
                title="Sweep full circle at current pivot & radius"
              >
                Circle
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
