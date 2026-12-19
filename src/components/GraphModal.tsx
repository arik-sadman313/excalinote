import React, { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import type { GraphCustomData, GraphStyle } from "../core/customData";
import {
  drawGraphOnCanvas,
  parsePointTable,
  validateGraphEquations,
} from "../tools/graphTool";

const GRAPH_COLORS = [
  "#38bdf8",
  "#3b82f6",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
];

interface GraphModalProps {
  initialData: GraphCustomData | null;
  defaultStyle?: GraphStyle;
  onConfirm: (data: GraphCustomData) => void;
  onCancel: () => void;
}

const DEFAULT_DOMAIN = { xMin: -10, xMax: 10, yMin: -7, yMax: 7 };

export const GraphModal: React.FC<GraphModalProps> = ({
  initialData,
  defaultStyle = "dark",
  onConfirm,
  onCancel,
}) => {
  const [equationsText, setEquationsText] = useState(
    initialData?.equations.join("\n") || "y = x^2 - 3\nx = y^2 - sin(x)"
  );
  const [pointsText, setPointsText] = useState(
    initialData?.points.map(([x, y]) => `${x}, ${y}`).join("\n") || ""
  );
  const [connectPoints, setConnectPoints] = useState(initialData?.connectPoints ?? true);
  const [thickness, setThickness] = useState(initialData?.thickness ?? 2);
  const [color, setColor] = useState(initialData?.color ?? "#38bdf8");
  const [style, setStyle] = useState<GraphStyle>(initialData?.style ?? defaultStyle);
  const [showGrid, setShowGrid] = useState(initialData?.showGrid ?? true);
  const [domain, setDomain] = useState(initialData?.domain ?? DEFAULT_DOMAIN);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<"pan" | "scale-x" | "scale-y" | null>(null);
  const dragLastRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const equationLines = useMemo(
    () => equationsText.split(/\r?\n/),
    [equationsText]
  );

  const validation = useMemo(
    () => validateGraphEquations(equationLines),
    [equationLines]
  );

  const parsedPoints = useMemo(() => parsePointTable(pointsText), [pointsText]);

  const currentConfig: GraphCustomData = useMemo(
    () => ({
      kind: "graph",
      equations: equationLines.map((l) => l.trim()).filter(Boolean),
      points: parsedPoints,
      connectPoints,
      thickness,
      color,
      style,
      showGrid,
      domain,
    }),
    [color, connectPoints, domain, equationLines, parsedPoints, showGrid, style, thickness]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 360;
    const h = 255;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawGraphOnCanvas(ctx, w, h, currentConfig, validation.compiled);
  }, [currentConfig, validation.compiled]);

  const handlePreviewWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const cx = (domain.xMin + domain.xMax) / 2;
    const cy = (domain.yMin + domain.yMax) / 2;
    const halfW = ((domain.xMax - domain.xMin) / 2) * factor;
    const halfH = ((domain.yMax - domain.yMin) / 2) * factor;
    setDomain({
      xMin: cx - halfW,
      xMax: cx + halfW,
      yMin: cy - halfH,
      yMax: cy + halfH,
    });
  };

  const handlePreviewPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;

    // Detect drag near Y-axis or X-axis for independent axis aspect scaling
    const zeroX = ((0 - domain.xMin) / (domain.xMax - domain.xMin)) * rect.width;
    const zeroY =
      rect.height - ((0 - domain.yMin) / (domain.yMax - domain.yMin)) * rect.height;

    if (Math.abs(ly - zeroY) < 16 && e.shiftKey) {
      dragModeRef.current = "scale-x";
    } else if (Math.abs(lx - zeroX) < 16 && e.shiftKey) {
      dragModeRef.current = "scale-y";
    } else if (ly > rect.height - 24) {
      dragModeRef.current = "scale-x";
    } else if (lx < 28) {
      dragModeRef.current = "scale-y";
    } else {
      dragModeRef.current = "pan";
    }

    dragLastRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePreviewPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragModeRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dxPx = e.clientX - dragLastRef.current.x;
    const dyPx = e.clientY - dragLastRef.current.y;
    dragLastRef.current = { x: e.clientX, y: e.clientY };

    const spanX = domain.xMax - domain.xMin;
    const spanY = domain.yMax - domain.yMin;

    if (dragModeRef.current === "pan") {
      const dxScene = (dxPx / rect.width) * spanX;
      const dyScene = (dyPx / rect.height) * spanY;
      setDomain({
        xMin: domain.xMin - dxScene,
        xMax: domain.xMax - dxScene,
        yMin: domain.yMin + dyScene,
        yMax: domain.yMax + dyScene,
      });
    } else if (dragModeRef.current === "scale-x") {
      const factor = Math.exp(-dxPx * 0.008);
      const cx = (domain.xMin + domain.xMax) / 2;
      const halfW = (spanX / 2) * factor;
      setDomain({ ...domain, xMin: cx - halfW, xMax: cx + halfW });
    } else if (dragModeRef.current === "scale-y") {
      const factor = Math.exp(dyPx * 0.008);
      const cy = (domain.yMin + domain.yMax) / 2;
      const halfH = (spanY / 2) * factor;
      setDomain({ ...domain, yMin: cy - halfH, yMax: cy + halfH });
    }
  };

  const handlePreviewPointerUp = () => {
    dragModeRef.current = null;
  };

  return (
    <div
      className="en-modal-backdrop"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="en-modal en-graph-modal">
        <div className="en-modal-header">
          <span>Graph Plotter</span>
          <button
            type="button"
            className="en-icon-btn en-popover-close"
            onClick={onCancel}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className="en-graph-body">
          <div className="en-graph-left">
            <div className="en-field">
              <div className="en-field-label">
                Functions / Equations (one per line: explicit, implicit, parametric)
              </div>
              <textarea
                className="en-text-input en-mono-input"
                rows={4}
                placeholder={"y = x^2 - 3\nx = y^2 - sin(x)\n(2*cos(t), 2*sin(t))"}
                value={equationsText}
                onChange={(e) => setEquationsText(e.target.value)}
              />
              {validation.errors.length > 0 && (
                <div className="en-inline-error">
                  {validation.errors.map((err) => (
                    <div key={err.line}>
                      Line {err.line}: {err.message}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="en-field">
              <div className="en-field-row">
                <span className="en-field-label">Point Table (x, y per line)</span>
                <label className="en-check-inline">
                  <input
                    type="checkbox"
                    checked={connectPoints}
                    onChange={(e) => setConnectPoints(e.target.checked)}
                  />
                  <span>Connect points</span>
                </label>
              </div>
              <textarea
                className="en-text-input en-mono-input"
                rows={3}
                placeholder={"-2, 4\n0, 0\n2, 4"}
                value={pointsText}
                onChange={(e) => setPointsText(e.target.value)}
              />
            </div>

            <div className="en-field">
              <div className="en-field-row">
                <span className="en-field-label">Curve Thickness</span>
                <span className="en-field-val">{thickness.toFixed(1)} px</span>
              </div>
              <input
                type="range"
                min={1}
                max={6}
                step={0.5}
                value={thickness}
                onChange={(e) => setThickness(parseFloat(e.target.value))}
              />
            </div>

            <div className="en-field en-graph-row">
              <div>
                <div className="en-field-label">Color</div>
                <div className="en-swatch-inline">
                  {GRAPH_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`en-swatch ${
                        color.toLowerCase() === c.toLowerCase() ? "is-active" : ""
                      }`}
                      style={{ backgroundColor: c }}
                      onClick={() => setColor(c)}
                      aria-label={`Color ${c}`}
                    />
                  ))}
                  <label
                    className="en-color-picker"
                    style={{ backgroundColor: color }}
                    title="Custom color"
                  >
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      aria-label="Pick custom graph color"
                    />
                  </label>
                </div>
              </div>

              <div>
                <div className="en-field-label">Card Style</div>
                <div className="en-segmented">
                  {(["dark", "light", "transparent"] as GraphStyle[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`en-seg-btn ${style === s ? "is-active" : ""}`}
                      onClick={() => setStyle(s)}
                    >
                      {s === "dark" ? "Dark Card" : s === "light" ? "Light Card" : "Transparent"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="en-check-inline">
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
              />
              <span>Show Grid & Axis Numbers</span>
            </label>
          </div>

          <div className="en-graph-right">
            <div className="en-graph-preview-head">
              <span>Live Preview</span>
              <button
                type="button"
                className="en-btn en-btn-ghost en-btn-xs"
                onClick={() => setDomain(DEFAULT_DOMAIN)}
              >
                <RotateCcw size={12} /> Reset View
              </button>
            </div>
            <canvas
              ref={canvasRef}
              className="en-graph-preview-canvas"
              onWheel={handlePreviewWheel}
              onPointerDown={handlePreviewPointerDown}
              onPointerMove={handlePreviewPointerMove}
              onPointerUp={handlePreviewPointerUp}
            />
            <div className="en-graph-hint">
              Drag to pan • Scroll to zoom • Drag bottom/left edge to scale X or Y axis
            </div>
          </div>
        </div>

        <div className="en-modal-footer">
          <button type="button" className="en-btn en-btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="en-btn en-btn-primary"
            disabled={validation.errors.length > 0}
            onClick={() => onConfirm(currentConfig)}
          >
            {initialData ? "Update Graph" : "Insert Graph"}
          </button>
        </div>
      </div>
    </div>
  );
};
