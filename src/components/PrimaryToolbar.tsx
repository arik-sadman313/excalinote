import React from "react";
import {
  FolderOpen,
  Undo2,
  Redo2,
  MousePointer2,
  Lasso,
  Hand,
  Highlighter,
  Sparkles,
  Eraser,
  PaintBucket,
  Type,
  Sigma,
  Image as ImageIcon,
  LineChart,
  DraftingCompass,
  Square,
  Diamond,
  Circle,
  ArrowUpRight,
  SlidersHorizontal,
  BookOpen,
  Palette,
  Gauge,
  PenTool,
  FileDown,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import type { SaveStatus } from "../core/sceneStore";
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
  cadBetaEnabled?: boolean;
  geometryOpen: boolean;
  onToggleGeometry: () => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  libraryOpen?: boolean;
  onToggleLibrary?: () => void;
  onOpenGraphModal: () => void;
  onInsertImage: () => void;
  onToggleThemePopover: () => void;
  themeSwatchColor?: string;
  pressureEnabled: boolean;
  onTogglePressure: () => void;
  stylusOnly: boolean;
  onToggleStylusOnly: () => void;
  onExportPdf: () => void;
  onOpenExportMenu?: () => void;
  exportMenuOpen?: boolean;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  saveStatus?: SaveStatus;
  saveStatusLabel?: string;
}

const ICON_SIZE = 15;
const ICON_STROKE = 1.9;

const PAGE_SHORT_LABELS: Record<string, string> = {
  "a4-portrait": "A4",
  "a4-landscape": "A4 L",
  letter: "Letter",
  "slide-16-9": "16:9",
};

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
  cadBetaEnabled = true,
  geometryOpen,
  onToggleGeometry,
  inspectorOpen = false,
  onToggleInspector,
  libraryOpen = false,
  onToggleLibrary,
  onOpenGraphModal,
  onInsertImage,
  onToggleThemePopover,
  themeSwatchColor,
  pressureEnabled,
  onTogglePressure,
  stylusOnly,
  onToggleStylusOnly,
  onExportPdf,
  onOpenExportMenu,
  exportMenuOpen = false,
  focusMode = false,
  onToggleFocusMode,
}) => {
  const fullModeLabel =
    pageConfig.mode === "infinite"
      ? "Infinite"
      : pageConfig.templateAssetPath
      ? "Template"
      : pageConfig.pageSize === "custom"
      ? `${pageConfig.pageWidthPx}×${pageConfig.pageHeightPx}`
      : PAGE_DIMENSIONS_PX[pageConfig.pageSize].label;

  const modeLabel =
    pageConfig.mode === "infinite"
      ? "Inf"
      : pageConfig.templateAssetPath
      ? "Tpl"
      : pageConfig.pageSize === "custom"
      ? `${pageConfig.pageWidthPx}×${pageConfig.pageHeightPx}`
      : PAGE_SHORT_LABELS[pageConfig.pageSize] ?? "Page";

  return (
    <div className="en-toolbar-primary" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-toolbar-scroll">
        {/* Left group */}
        <div className="en-tool-group">
          <button
            type="button"
            className={`en-icon-btn ${drawerOpen ? "is-active" : ""}`}
            onClick={onToggleDrawer}
            title="Toggle Notes Explorer"
            aria-label="Toggle Notes Explorer"
          >
            <FolderOpen size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className="en-mode-pill"
            onClick={onOpenPageSettings}
            title={`Note & Page Settings (${fullModeLabel})`}
          >
            <span className="en-mode-dot" />
            <span>{modeLabel}</span>
          </button>

          <button
            type="button"
            className="en-icon-btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl/Cmd+Z or 2-finger tap)"
            aria-label="Undo"
          >
            <Undo2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>
          <button
            type="button"
            className="en-icon-btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl/Cmd+Shift+Z or 3-finger tap)"
            aria-label="Redo"
          >
            <Redo2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>
        </div>

        <div className="en-toolbar-sep" />

        {/* Core tool group */}
        <div className="en-tool-group en-tool-group-core">
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "select" ? "is-active" : ""}`}
            onClick={() => onSelectTool("select", activeTool === "select")}
            title="Select & Marquee"
            aria-label="Select"
          >
            <MousePointer2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "lasso" ? "is-active" : ""}`}
            onClick={() => onSelectTool("lasso", activeTool === "lasso")}
            title="Lasso Freehand Select"
            aria-label="Lasso"
          >
            <Lasso size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "hand" ? "is-active" : ""}`}
            onClick={() => onSelectTool("hand", activeTool === "hand")}
            title="Hand / Pan Tool (scroll & drag canvas)"
            aria-label="Hand / Pan Tool"
          >
            <Hand size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          {/* Quick Pen Presets */}
          <div className="en-pen-pills">
            {penPresets.map((preset, idx) => {
              const isSelected = activeTool === "pen" && activePenIndex === idx;
              const dotSize = Math.min(13, Math.max(6, preset.width * 2));
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`en-pen-pill ${isSelected ? "is-active" : ""}`}
                  onClick={() => onSelectPenPreset(idx)}
                  title={`${preset.label} (${preset.width.toFixed(1)} px) — click again to customize`}
                >
                  <span
                    className="en-pen-swatch"
                    style={{
                      backgroundColor: preset.color,
                      width: `${dotSize}px`,
                      height: `${dotSize}px`,
                    }}
                  />
                  <span className="en-pen-width">{preset.width.toFixed(1)}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "highlighter" ? "is-active" : ""}`}
            onClick={() => onSelectTool("highlighter", activeTool === "highlighter")}
            title="Highlighter"
            aria-label="Highlighter"
          >
            <Highlighter size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "laser" ? "is-active" : ""}`}
            onClick={() => onSelectTool("laser", activeTool === "laser")}
            title="Laser Pointer"
            aria-label="Laser Pointer"
          >
            <Sparkles size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "eraser" ? "is-active" : ""}`}
            onClick={() => onSelectTool("eraser", activeTool === "eraser")}
            title="Eraser (tap active icon for By Size / Whole Stroke)"
            aria-label="Eraser"
          >
            <Eraser size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "fill" ? "is-active" : ""}`}
            onClick={() => onSelectTool("fill", activeTool === "fill")}
            title="Paint Bucket / Region Fill (tap active icon for color & opacity)"
            aria-label="Fill"
          >
            <PaintBucket size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "text" ? "is-active" : ""}`}
            onClick={() => onSelectTool("text", activeTool === "text")}
            title="Text Tool"
            aria-label="Text"
          >
            <Type size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "latex" ? "is-active" : ""}`}
            onClick={() => onSelectTool("latex", activeTool === "latex")}
            title="LaTeX Equation (Offline Vector SVG)"
            aria-label="LaTeX Equation"
          >
            <Sigma size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "ex-rectangle" ? "is-active" : ""}`}
            onClick={() => onSelectTool("ex-rectangle", activeTool === "ex-rectangle")}
            title="Rectangle (R)"
            aria-label="Rectangle"
          >
            <Square size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "diamond" ? "is-active" : ""}`}
            onClick={() => onSelectTool("diamond", activeTool === "diamond")}
            title="Diamond (D)"
            aria-label="Diamond"
          >
            <Diamond size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "ellipse" ? "is-active" : ""}`}
            onClick={() => onSelectTool("ellipse", activeTool === "ellipse")}
            title="Ellipse / Circle (O)"
            aria-label="Ellipse"
          >
            <Circle size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${activeTool === "arrow" ? "is-active" : ""}`}
            onClick={() => onSelectTool("arrow", activeTool === "arrow")}
            title="Arrow Connector (A)"
            aria-label="Arrow"
          >
            <ArrowUpRight size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className="en-icon-btn"
            onClick={onInsertImage}
            title="Insert Image"
            aria-label="Insert Image"
          >
            <ImageIcon size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className="en-icon-btn"
            onClick={onOpenGraphModal}
            title="Graph Plotter"
            aria-label="Graph Plotter"
          >
            <LineChart size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          {cadBetaEnabled && (
            <button
              type="button"
              className={`en-icon-btn en-cad-toggle-btn ${geometryOpen ? "is-active" : ""}`}
              onClick={onToggleGeometry}
              title="Geometry & CAD Drafting Bar (Ruler, Compass, Snap Shapes, Trim, Dimensions)"
              aria-label="Geometry Toolbar"
            >
              <DraftingCompass size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            </button>
          )}
        </div>

        <div className="en-toolbar-sep" />

        {/* Right utility group */}
        <div className="en-tool-group en-tool-group-right">
          {onToggleInspector && (
            <button
              type="button"
              className={`en-icon-btn ${inspectorOpen ? "is-active" : ""}`}
              onClick={onToggleInspector}
              title="Excalidraw Properties Panel (Fill, Dashed/Dotted, Roughness, Layers, Align, Group)"
              aria-label="Properties Panel"
            >
              <SlidersHorizontal size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            </button>
          )}

          {onToggleLibrary && (
            <button
              type="button"
              className={`en-icon-btn ${libraryOpen ? "is-active" : ""}`}
              onClick={onToggleLibrary}
              title="Excalidraw Library"
              aria-label="Excalidraw Library"
            >
              <BookOpen size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            </button>
          )}

          <button
            type="button"
            className="en-icon-btn en-theme-btn"
            onClick={onToggleThemePopover}
            title="Appearance Theme"
            aria-label="Appearance Theme"
          >
            <Palette size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            {themeSwatchColor && (
              <span
                className="en-theme-dot-badge"
                style={{ backgroundColor: themeSwatchColor }}
              />
            )}
          </button>

          <button
            type="button"
            className={`en-icon-btn ${pressureEnabled ? "is-active" : ""}`}
            onClick={onTogglePressure}
            title={
              pressureEnabled
                ? "Pressure Sensitivity: ON"
                : "Pressure Sensitivity: OFF (constant width)"
            }
            aria-label="Pressure Sensitivity"
          >
            <Gauge size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn ${stylusOnly ? "is-active" : ""}`}
            onClick={onToggleStylusOnly}
            title={
              stylusOnly
                ? "Stylus Only Mode: ON (touch palm-rejected)"
                : "Stylus Only Mode: OFF"
            }
            aria-label="Stylus Only Mode"
          >
            <PenTool size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          <button
            type="button"
            className={`en-icon-btn en-export-btn ${exportMenuOpen ? "is-active" : ""}`}
            onClick={onOpenExportMenu ?? onExportPdf}
            title="Export PDF / PNG / SVG & Excalidraw Actions"
            aria-label="Export & Actions"
          >
            <FileDown size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>

          {onToggleFocusMode && (
            <button
              type="button"
              className={`en-icon-btn ${focusMode ? "is-active" : ""}`}
              onClick={onToggleFocusMode}
              title={
                focusMode
                  ? "Show Full Toolbar & Header"
                  : "Maximize Writing Space (Collapse Chrome)"
              }
              aria-label="Maximize Writing Space"
            >
              {focusMode ? (
                <Minimize2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />
              ) : (
                <Maximize2 size={ICON_SIZE} strokeWidth={ICON_STROKE} />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
