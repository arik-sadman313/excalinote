import React, { useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { ViewportTransformState } from "../core/coordTransform";
import type { SaveStatus } from "../core/sceneStore";
import { useOptionalViewportValue, type ViewportStore } from "../hooks/useViewportStore";

interface ZoomControlProps {
  zoom?: number;
  viewportStore?: ViewportStore;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onSetZoom: (zoom: number) => void;
  onFitToContent: () => void;
  onFitToPage?: () => void;
  isPageMode: boolean;
  menuOpen?: boolean;
  onToggleMenu?: (open: boolean) => void;
  saveStatus?: SaveStatus;
  saveStatusLabel?: string;
}

const DEFAULT_VP: ViewportTransformState = { scrollX: 0, scrollY: 0, zoom: 1 };

export const ZoomControl: React.FC<ZoomControlProps> = ({
  zoom: zoomProp = 1,
  viewportStore,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onSetZoom,
  onFitToContent,
  onFitToPage,
  isPageMode,
  menuOpen: controlledMenuOpen,
  onToggleMenu,
  saveStatus = "saved",
  saveStatusLabel = "Saved",
}) => {
  const liveViewport = useOptionalViewportValue(viewportStore, {
    ...DEFAULT_VP,
    zoom: zoomProp,
  });
  const zoom = viewportStore ? liveViewport.zoom : zoomProp;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const menuOpen =
    controlledMenuOpen !== undefined ? controlledMenuOpen : uncontrolledOpen;
  const setMenuOpen = (next: boolean) => {
    if (onToggleMenu) {
      onToggleMenu(next);
    } else {
      setUncontrolledOpen(next);
    }
  };
  const pct = Math.round(zoom * 100);

  return (
    <div className="en-zoom-wrap" onPointerDown={(e) => e.stopPropagation()}>
      {menuOpen && (
        <div className="en-popover en-zoom-menu">
          {isPageMode && onFitToPage && (
            <button
              type="button"
              className="en-menu-item"
              onClick={() => {
                onFitToPage();
                setMenuOpen(false);
              }}
            >
              Fit to Page
            </button>
          )}
          <button
            type="button"
            className="en-menu-item"
            onClick={() => {
              onFitToContent();
              setMenuOpen(false);
            }}
          >
            Fit to Content
          </button>
          <div className="en-menu-sep" />
          {[0.5, 0.75, 1, 1.5, 2].map((z) => (
            <button
              key={z}
              type="button"
              className="en-menu-item"
              onClick={() => {
                onSetZoom(z);
                setMenuOpen(false);
              }}
            >
              {Math.round(z * 100)}%
            </button>
          ))}
        </div>
      )}
      <div className="en-bottom-right-controls">
        {saveStatusLabel && (
          <span
            className={`en-save-badge is-${saveStatus}`}
            title={`Note status: ${saveStatusLabel}`}
          >
            <span className="en-save-dot" />
            <span>{saveStatusLabel}</span>
          </span>
        )}
        <div className="en-zoom-pill">
          <button
            type="button"
            className="en-zoom-btn"
            onClick={onZoomOut}
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <Minus size={14} strokeWidth={2.1} />
          </button>
          <span className="en-zoom-sep" />
          <button
            type="button"
            className="en-zoom-pct"
            onClick={() => setMenuOpen(!menuOpen)}
            title="Zoom Presets & Fit"
          >
            {pct}%
          </button>
          <span className="en-zoom-sep" />
          <button
            type="button"
            className="en-zoom-btn"
            onClick={onZoomIn}
            title="Zoom In"
            aria-label="Zoom In"
          >
            <Plus size={14} strokeWidth={2.1} />
          </button>
          <span className="en-zoom-sep" />
          <button
            type="button"
            className="en-zoom-btn"
            onClick={onResetZoom}
            title="Reset Zoom (100%)"
            aria-label="Reset Zoom"
          >
            <RotateCcw size={13} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
};
