import React from "react";
import { X, FileDown, Image as ImageIcon, FileCode, Grid, Magnet, SlidersHorizontal, BookOpen, Frame, Trash2 } from "lucide-react";

interface ExportPopoverProps {
  gridEnabled: boolean;
  objectsSnapEnabled: boolean;
  inspectorOpen: boolean;
  onExportPdf: () => void;
  onExportPng: () => void;
  onExportSvg: () => void;
  onToggleGrid: () => void;
  onToggleObjectsSnap: () => void;
  onToggleInspector: () => void;
  onToggleLibrary: () => void;
  onSelectFrameTool: () => void;
  onClearCanvas: () => void;
  onClose: () => void;
}

export const ExportPopover: React.FC<ExportPopoverProps> = ({
  gridEnabled,
  objectsSnapEnabled,
  inspectorOpen,
  onExportPdf,
  onExportPng,
  onExportSvg,
  onToggleGrid,
  onToggleObjectsSnap,
  onToggleInspector,
  onToggleLibrary,
  onSelectFrameTool,
  onClearCanvas,
  onClose,
}) => {
  return (
    <div
      className="en-popover en-export-popover"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="en-popover-header">
        <span>Export &amp; Excalidraw</span>
        <button
          type="button"
          className="en-icon-btn en-popover-close"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={15} />
        </button>
      </div>

      <div className="en-export-list">
        <button
          type="button"
          className="en-menu-item en-menu-row"
          onClick={() => {
            onClose();
            onExportPdf();
          }}
        >
          <FileDown size={15} />
          <span>Export PDF</span>
        </button>
        <button
          type="button"
          className="en-menu-item en-menu-row"
          onClick={() => {
            onClose();
            onExportPng();
          }}
        >
          <ImageIcon size={15} />
          <span>Export PNG Image</span>
        </button>
        <button
          type="button"
          className="en-menu-item en-menu-row"
          onClick={() => {
            onClose();
            onExportSvg();
          }}
        >
          <FileCode size={15} />
          <span>Export Vector SVG</span>
        </button>

        <div className="en-menu-sep" />

        <button
          type="button"
          className={`en-menu-item en-menu-row ${inspectorOpen ? "is-active" : ""}`}
          onClick={() => {
            onToggleInspector();
          }}
        >
          <SlidersHorizontal size={15} />
          <span>Properties Panel {inspectorOpen ? "• ON" : ""}</span>
        </button>
        <button
          type="button"
          className="en-menu-item en-menu-row"
          onClick={() => {
            onClose();
            onToggleLibrary();
          }}
        >
          <BookOpen size={15} />
          <span>Excalidraw Library</span>
        </button>
        <button
          type="button"
          className="en-menu-item en-menu-row"
          onClick={() => {
            onClose();
            onSelectFrameTool();
          }}
        >
          <Frame size={15} />
          <span>Frame Tool (F)</span>
        </button>
        <button
          type="button"
          className={`en-menu-item en-menu-row ${gridEnabled ? "is-active" : ""}`}
          onClick={onToggleGrid}
        >
          <Grid size={15} />
          <span>Excalidraw Grid {gridEnabled ? "• ON" : ""}</span>
        </button>
        <button
          type="button"
          className={`en-menu-item en-menu-row ${objectsSnapEnabled ? "is-active" : ""}`}
          onClick={onToggleObjectsSnap}
        >
          <Magnet size={15} />
          <span>Snap to Objects {objectsSnapEnabled ? "• ON" : ""}</span>
        </button>

        <div className="en-menu-sep" />

        <button
          type="button"
          className="en-menu-item en-menu-row en-danger-text"
          onClick={() => {
            onClose();
            onClearCanvas();
          }}
        >
          <Trash2 size={15} />
          <span>Clear Canvas</span>
        </button>
      </div>
    </div>
  );
};
