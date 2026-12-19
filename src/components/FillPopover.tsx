import React from "react";

const FILL_COLORS = [
  "#38bdf8",
  "#3b82f6",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
  "#e2e8f0",
];

interface FillPopoverProps {
  color: string;
  opacity: number;
  onChangeColor: (color: string) => void;
  onChangeOpacity: (opacity: number) => void;
  onClose: () => void;
}

export const FillPopover: React.FC<FillPopoverProps> = ({
  color,
  opacity,
  onChangeColor,
  onChangeOpacity,
  onClose,
}) => {
  return (
    <div className="en-popover en-fill-popover" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-popover-header">
        <span>Region Fill</span>
        <button className="en-icon-btn en-xs" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <div className="en-field">
        <div className="en-field-label">Fill Color</div>
        <div className="en-swatch-grid">
          {FILL_COLORS.map((c) => (
            <button
              key={c}
              className={`en-color-dot ${
                color.toLowerCase() === c.toLowerCase() ? "is-active" : ""
              }`}
              style={{ backgroundColor: c }}
              onClick={() => onChangeColor(c)}
            />
          ))}
          <label className="en-color-picker-wrap">
            <input
              type="color"
              value={color}
              onChange={(e) => onChangeColor(e.target.value)}
            />
            <span>Hex</span>
          </label>
        </div>
      </div>

      <div className="en-field">
        <div className="en-field-row">
          <span className="en-field-label">Opacity</span>
          <span className="en-field-val">{opacity}%</span>
        </div>
        <input
          type="range"
          min={10}
          max={100}
          step={5}
          value={opacity}
          onChange={(e) => onChangeOpacity(parseInt(e.target.value, 10))}
        />
      </div>
    </div>
  );
};
