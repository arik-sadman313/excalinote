import React from "react";
import { Check, Monitor, X } from "lucide-react";
import {
  EXCALINOTE_THEMES,
  type ExcaliNoteThemeId,
} from "../core/themes";

interface ThemePopoverProps {
  currentTheme: ExcaliNoteThemeId;
  onSelectTheme: (theme: ExcaliNoteThemeId) => void;
  onClose: () => void;
}

export const ThemePopover: React.FC<ThemePopoverProps> = ({
  currentTheme,
  onSelectTheme,
  onClose,
}) => {
  const presets = Object.values(EXCALINOTE_THEMES);

  return (
    <div className="en-popover en-theme-popover" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-popover-header">
        <span>Appearance Theme</span>
        <button
          type="button"
          className="en-icon-btn en-popover-close"
          onClick={onClose}
          aria-label="Close"
        >
          <X size={15} />
        </button>
      </div>
      <div className="en-theme-list">
        <button
          className={`en-theme-item ${currentTheme === "follow-obsidian" ? "is-active" : ""}`}
          onClick={() => {
            onSelectTheme("follow-obsidian");
            onClose();
          }}
        >
          <span className="en-theme-swatch en-theme-swatch-auto">
            <Monitor size={12} />
          </span>
          <span className="en-theme-label">Follow Obsidian</span>
          {currentTheme === "follow-obsidian" && <Check size={14} />}
        </button>

        {presets.map((t) => (
          <button
            key={t.id}
            className={`en-theme-item ${currentTheme === t.id ? "is-active" : ""}`}
            onClick={() => {
              onSelectTheme(t.id);
              onClose();
            }}
          >
            <span
              className="en-theme-swatch"
              style={{ backgroundColor: t.swatch, borderColor: t.accent }}
            />
            <span className="en-theme-label">{t.label}</span>
            {currentTheme === t.id && <Check size={14} />}
          </button>
        ))}
      </div>
    </div>
  );
};
