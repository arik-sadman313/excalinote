import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { PenPreset, PenTipStyle } from "../settings";
import { normalizeHexColor } from "../core/popoverState";

const QUICK_COLORS = [
  "#e2e8f0",
  "#0f172a",
  "#38bdf8",
  "#3b82f6",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
  "#ec4899",
];

const TIP_STYLES: Array<{ id: PenTipStyle; label: string }> = [
  { id: "ballpoint", label: "Ballpoint" },
  { id: "fineliner", label: "Fineliner" },
  { id: "fountain", label: "Fountain" },
  { id: "brush", label: "Brush" },
];

interface PenPopoverProps {
  preset: PenPreset;
  presetIndex: number;
  onChange: (updated: PenPreset) => void;
  onClose: () => void;
}

export const PenPopover: React.FC<PenPopoverProps> = ({
  preset,
  presetIndex,
  onChange,
  onClose,
}) => {
  const [hexDraft, setHexDraft] = useState(preset.color);

  useEffect(() => {
    setHexDraft(preset.color);
  }, [preset.color]);

  const commitHexDraft = () => {
    const valid = normalizeHexColor(hexDraft);
    if (valid) {
      onChange({ ...preset, color: valid });
      setHexDraft(valid);
    } else {
      setHexDraft(preset.color);
    }
  };

  return (
    <div
      className="en-popover en-pen-popover"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="en-popover-header">
        <span>Pen {presetIndex + 1} Settings</span>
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
        <div className="en-field-label">Color</div>
        <div className="en-swatch-grid">
          {QUICK_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`en-swatch ${
                preset.color.toLowerCase() === c.toLowerCase() ? "is-active" : ""
              }`}
              style={{ backgroundColor: c }}
              onClick={() => onChange({ ...preset, color: c })}
              title={c}
              aria-label={`Color ${c}`}
            />
          ))}
          <label
            className="en-color-picker"
            style={{ backgroundColor: preset.color }}
            title="Custom color picker"
          >
            <input
              type="color"
              value={preset.color}
              onChange={(e) => onChange({ ...preset, color: e.target.value })}
              aria-label="Pick custom color"
            />
          </label>
          <input
            type="text"
            className="en-hex-input"
            maxLength={7}
            value={hexDraft}
            placeholder="#RRGGBB"
            aria-label="Hex color"
            onChange={(e) => {
              const v = e.target.value;
              setHexDraft(v);
              const normalized = normalizeHexColor(v);
              if (normalized && v.trim().length >= 6) {
                onChange({ ...preset, color: normalized });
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
          <span className="en-field-label">Thickness</span>
          <span className="en-field-val">{preset.width.toFixed(1)} px</span>
        </div>
        <input
          type="range"
          min={0.5}
          max={18}
          step={0.5}
          value={preset.width}
          onChange={(e) => onChange({ ...preset, width: parseFloat(e.target.value) })}
        />
      </div>

      <div className="en-field">
        <div className="en-field-row">
          <span className="en-field-label">Opacity</span>
          <span className="en-field-val">{preset.opacity}%</span>
        </div>
        <input
          type="range"
          min={15}
          max={100}
          step={5}
          value={preset.opacity}
          onChange={(e) => onChange({ ...preset, opacity: parseInt(e.target.value, 10) })}
        />
      </div>

      <div className="en-field">
        <div className="en-field-label">Tip Style</div>
        <div className="en-segmented">
          {TIP_STYLES.map((tip) => (
            <button
              key={tip.id}
              type="button"
              className={`en-seg-btn ${preset.tipStyle === tip.id ? "is-active" : ""}`}
              onClick={() => onChange({ ...preset, tipStyle: tip.id })}
            >
              {tip.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
