import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { normalizeHexColor } from "../core/popoverState";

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
  const [hexDraft, setHexDraft] = useState(color);

  useEffect(() => {
    setHexDraft(color);
  }, [color]);

  const commitHexDraft = () => {
    const valid = normalizeHexColor(hexDraft);
    if (valid) {
      onChangeColor(valid);
      setHexDraft(valid);
    } else {
      setHexDraft(color);
    }
  };

  return (
    <div
      className="en-popover en-fill-popover"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="en-popover-header">
        <span>Region Fill</span>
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
        <div className="en-field-label">Fill Color</div>
        <div className="en-swatch-grid">
          {FILL_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`en-swatch ${
                color.toLowerCase() === c.toLowerCase() ? "is-active" : ""
              }`}
              style={{ backgroundColor: c }}
              onClick={() => onChangeColor(c)}
              aria-label={`Fill color ${c}`}
            />
          ))}
          <label
            className="en-color-picker"
            style={{ backgroundColor: color }}
            title="Custom hex color"
          >
            <input
              type="color"
              value={color}
              onChange={(e) => onChangeColor(e.target.value)}
              aria-label="Pick custom fill color"
            />
          </label>
          <input
            type="text"
            className="en-hex-input"
            maxLength={7}
            value={hexDraft}
            placeholder="#RRGGBB"
            aria-label="Hex fill color"
            onChange={(e) => {
              const v = e.target.value;
              setHexDraft(v);
              const normalized = normalizeHexColor(v);
              if (normalized && v.trim().length >= 6) {
                onChangeColor(normalized);
              }
            }}
            onBlur={commitHexDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitHexDraft();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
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
