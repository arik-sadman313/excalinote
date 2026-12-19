import React from "react";
import {
  FolderOpen,
  Undo2,
  Redo2,
  MousePointer2,
  Lasso,
  Highlighter,
  Sparkles,
  Eraser,
  PaintBucket,
  Type,
  Sigma,
  Image as ImageIcon,
  LineChart,
  Compass,
  Palette,
  Gauge,
  PenTool,
  FileDown,
} from "lucide-react";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import type { PrimaryToolId } from "../core/toolTypes";
import { PAGE_DIMENSIONS_PX, type PenPreset } from "../settings";

interface PrimaryToolbarProps {
  activeTool: PrimaryToolId;
  onSelectTool: (tool: PrimaryToolId, isAlreadyActive: boolean) => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  pageConfig: ExcaliNotePageConfig;
  onOpenPageSettings: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  penPresets: PenPreset[];
  activePenIndex: number;
  onSelectPenPreset: (index: number) => void;
  geometryOpen: boolean;
  onToggleGeometry: () => void;
  onOpenGraphModal: () => void;
  onInsertImage: () => void;
  onToggleThemePopover: () => void;
  pressureEnabled: boolean;
  onTogglePressure: () => void;
  stylusOnly: boolean;
  onToggleStylusOnly: () => void;
  onExportPdf: () => void;
  saveStatusLabel: string;
}

export const PrimaryToolbar: React.FC<PrimaryToolbarProps> = ({
  activeTool,
  onSelectTool,
  drawerOpen,
  onToggleDrawer,
  pageConfig,
  onOpenPageSettings,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  penPresets,
  activePenIndex,
  onSelectPenPreset,
  geometryOpen,
  onToggleGeometry,
  onOpenGraphModal,
  onInsertImage,
  onToggleThemePopover,
  pressureEnabled,
  onTogglePressure,
  stylusOnly,
  onToggleStylusOnly,
  onExportPdf,
  saveStatusLabel,
}) => {
  const modeLabel =
    pageConfig.mode === "infinite"
      ? "Infinite"
      : pageConfig.templateAssetPath
      ? `Page • Template`
      : pageConfig.pageSize === "custom"
      ? `Page • ${pageConfig.pageWidthPx}×${pageConfig.pageHeightPx}`
      : `Page • ${PAGE_DIMENSIONS_PX[pageConfig.pageSize].label}`;

  return (
    <div className="en-toolbar-primary" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-toolbar-scroll">
        {/* Left group */}
        <div className="en-tool-group">
          <button
            className={`en-icon-btn ${drawerOpen ? "is-active" : ""}`}
            onClick={onToggleDrawer}
            title="Toggle Notes Explorer"
            aria-label="Toggle Notes Explorer"
          >
            <FolderOpen size={16} />
          </button>

          <button
            className="en-mode-pill"
            onClick={onOpenPageSettings}
            title="Note & Page Settings"
          >
            <span className="en-mode-dot" />
            <span>{modeLabel}</span>
          </button>

          <button
            className="en-icon-btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl/Cmd+Z or 2-finger tap)"
            aria-label="Undo"
          >
            <Undo2 size={16} />
          </button>
          <button
            className="en-icon-btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl/Cmd+Shift+Z or 3-finger tap)"
            aria-label="Redo"
          >
            <Redo2 size={16} />
          </button>
        </div>

        <div className="en-toolbar-sep" />

        {/* Core tool group */}
        <div className="en-tool-group">
          <button
            className={`en-icon-btn ${activeTool === "select" ? "is-active" : ""}`}
            onClick={() => onSelectTool("select", activeTool === "select")}
            title="Select & Marquee"
            aria-label="Select"
          >
            <MousePointer2 size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "lasso" ? "is-active" : ""}`}
            onClick={() => onSelectTool("lasso", activeTool === "lasso")}
            title="Lasso Freehand Select"
            aria-label="Lasso"
          >
            <Lasso size={16} />
          </button>

          {/* Quick Pen Presets */}
          <div className="en-pen-pills">
            {penPresets.map((preset, idx) => {
              const isSelected = activeTool === "pen" && activePenIndex === idx;
              return (
                <button
                  key={preset.id}
                  className={`en-pen-pill ${isSelected ? "is-active" : ""}`}
                  onClick={() => onSelectPenPreset(idx)}
                  title={`${preset.label} (${preset.width.toFixed(1)} px) — click again to edit`}
                >
                  <span
                    className="en-pen-swatch"
                    style={{
                      backgroundColor: preset.color,
                      width: `${Math.min(14, Math.max(6, preset.width * 2))}px`,
                      height: `${Math.min(14, Math.max(6, preset.width * 2))}px`,
                    }}
                  />
                  <span className="en-pen-width">{preset.width.toFixed(1)}</span>
                </button>
              );
            })}
          </div>

          <button
            className={`en-icon-btn ${activeTool === "highlighter" ? "is-active" : ""}`}
            onClick={() => onSelectTool("highlighter", activeTool === "highlighter")}
            title="Highlighter"
            aria-label="Highlighter"
          >
            <Highlighter size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "laser" ? "is-active" : ""}`}
            onClick={() => onSelectTool("laser", activeTool === "laser")}
            title="Laser Pointer"
            aria-label="Laser Pointer"
          >
            <Sparkles size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "eraser" ? "is-active" : ""}`}
            onClick={() => onSelectTool("eraser", activeTool === "eraser")}
            title="Eraser (click again for By Size / Whole Stroke)"
            aria-label="Eraser"
          >
            <Eraser size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "fill" ? "is-active" : ""}`}
            onClick={() => onSelectTool("fill", activeTool === "fill")}
            title="Paint Bucket / Region Fill"
            aria-label="Fill"
          >
            <PaintBucket size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "text" ? "is-active" : ""}`}
            onClick={() => onSelectTool("text", activeTool === "text")}
            title="Text Tool"
            aria-label="Text"
          >
            <Type size={16} />
          </button>

          <button
            className={`en-icon-btn ${activeTool === "latex" ? "is-active" : ""}`}
            onClick={() => onSelectTool("latex", activeTool === "latex")}
            title="LaTeX Equation (Offline KaTeX)"
            aria-label="LaTeX Equation"
          >
            <Sigma size={16} />
          </button>

          <button
            className="en-icon-btn"
            onClick={onInsertImage}
            title="Insert Image"
            aria-label="Insert Image"
          >
            <ImageIcon size={16} />
          </button>

          <button
            className="en-icon-btn"
            onClick={onOpenGraphModal}
            title="Graph Plotter"
            aria-label="Graph Plotter"
          >
            <LineChart size={16} />
          </button>

          <button
            className={`en-icon-btn ${geometryOpen ? "is-active" : ""}`}
            onClick={onToggleGeometry}
            title="Toggle Precision Geometry & CAD Toolbar"
            aria-label="Geometry Toolbar"
          >
            <Compass size={16} />
          </button>
        </div>

        <div className="en-toolbar-sep" />

        {/* Right utility group */}
        <div className="en-tool-group en-tool-group-right">
          {saveStatusLabel && (
            <span className="en-save-badge" title="Save status">
              {saveStatusLabel}
            </span>
          )}

          <button
            className="en-icon-btn"
            onClick={onToggleThemePopover}
            title="Appearance Theme"
            aria-label="Appearance Theme"
          >
            <Palette size={16} />
          </button>

          <button
            className={`en-icon-btn ${pressureEnabled ? "is-active" : ""}`}
            onClick={onTogglePressure}
            title={
              pressureEnabled
                ? "Pressure Sensitivity: ON"
                : "Pressure Sensitivity: OFF (constant width)"
            }
            aria-label="Pressure Sensitivity"
          >
            <Gauge size={16} />
          </button>

          <button
            className={`en-icon-btn ${stylusOnly ? "is-active" : ""}`}
            onClick={onToggleStylusOnly}
            title={
              stylusOnly
                ? "Stylus Only Mode: ON (touch palm-rejected)"
                : "Stylus Only Mode: OFF"
            }
            aria-label="Stylus Only Mode"
          >
            <PenTool size={16} />
          </button>

          <button
            className="en-icon-btn en-export-btn"
            onClick={onExportPdf}
            title="Export PDF"
            aria-label="Export PDF"
          >
            <FileDown size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};
