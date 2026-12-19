import React from "react";
import { X } from "lucide-react";

interface EraserPopoverProps {
  mode: "by-size" | "whole-stroke";
  radius: number;
  onChangeMode: (mode: "by-size" | "whole-stroke") => void;
  onChangeRadius: (radius: number) => void;
  onClose: () => void;
}

export const EraserPopover: React.FC<EraserPopoverProps> = ({
  mode,
  radius,
  onChangeMode,
  onChangeRadius,
  onClose,
}) => {
  return (
    <div
      className="en-popover en-eraser-popover"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="en-popover-header">
        <span>Eraser Settings</span>
        <button
          type="button"
          className="en-icon-btn en-popover-close"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={15} />
        </button>
      </div>

      <div className="en-field">
        <div className="en-field-label">Mode</div>
        <div className="en-segmented">
          <button
            type="button"
            className={`en-seg-btn ${mode === "by-size" ? "is-active" : ""}`}
            onClick={() => onChangeMode("by-size")}
          >
            By Size
          </button>
          <button
            type="button"
            className={`en-seg-btn ${mode === "whole-stroke" ? "is-active" : ""}`}
            onClick={() => onChangeMode("whole-stroke")}
          >
            Whole Stroke
          </button>
        </div>
      </div>

      <div className="en-field">
        <div className="en-field-row">
          <span className="en-field-label">Size (Radius)</span>
          <span className="en-field-val">{radius} px</span>
        </div>
        <input
          type="range"
          min={6}
          max={64}
          step={2}
          value={radius}
          onChange={(e) => onChangeRadius(parseInt(e.target.value, 10))}
        />
      </div>
    </div>
  );
};
