import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { FONT_FAMILY } from "@excalidraw/excalidraw";
import type { FontFamilyValues } from "@excalidraw/excalidraw/element/types";
import { clampPopoverPosition } from "../core/popoverState";

export interface TextFontOption {
  id: "sans" | "serif" | "mono" | "handwriting";
  label: string;
  fontFamily: FontFamilyValues;
  cssFamily: string;
}

export const TEXT_FONT_OPTIONS: TextFontOption[] = [
  {
    id: "sans",
    label: "Sans-serif",
    fontFamily: FONT_FAMILY.Nunito as FontFamilyValues,
    cssFamily: '"Nunito", sans-serif',
  },
  {
    id: "serif",
    label: "Serif",
    fontFamily: FONT_FAMILY["Liberation Sans"] as FontFamilyValues,
    cssFamily: '"KaTeX_Main", Georgia, "Liberation Serif", "Times New Roman", serif',
  },
  {
    id: "mono",
    label: "Monospace",
    fontFamily: FONT_FAMILY.Cascadia as FontFamilyValues,
    cssFamily: '"Cascadia", monospace',
  },
  {
    id: "handwriting",
    label: "Handwriting",
    fontFamily: FONT_FAMILY.Excalifont as FontFamilyValues,
    cssFamily: '"Excalifont", cursive',
  },
];

const TEXT_COLORS = [
  "#e2e8f0",
  "#0f172a",
  "#38bdf8",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
];

interface TextEditorPopoverProps {
  initialText: string;
  initialFontSize: number;
  initialFontFamily: FontFamilyValues;
  initialColor: string;
  screenX: number;
  screenY: number;
  containerWidth?: number;
  containerHeight?: number;
  onCommit: (payload: {
    text: string;
    fontSize: number;
    fontFamily: FontFamilyValues;
    color: string;
  }) => void;
  onCancel: () => void;
}

export const TextEditorPopover: React.FC<TextEditorPopoverProps> = ({
  initialText,
  initialFontSize,
  initialFontFamily,
  initialColor,
  screenX,
  screenY,
  containerWidth,
  containerHeight,
  onCommit,
  onCancel,
}) => {
  const [text, setText] = useState(initialText);
  const [fontSize, setFontSize] = useState(initialFontSize || 22);
  const [fontFamily, setFontFamily] = useState<FontFamilyValues>(
    initialFontFamily || (FONT_FAMILY.Nunito as FontFamilyValues)
  );
  const [color, setColor] = useState(initialColor || "#e2e8f0");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
    textareaRef.current?.select();
  }, []);

  const currentCssFamily =
    TEXT_FONT_OPTIONS.find((f) => f.fontFamily === fontFamily)?.cssFamily ??
    '"Nunito", sans-serif';

  const handleSubmit = () => {
    const trimmed = text.trimEnd();
    if (!trimmed) {
      onCancel();
      return;
    }
    onCommit({
      text: trimmed,
      fontSize: Math.max(8, Math.min(160, fontSize || 22)),
      fontFamily,
      color,
    });
  };

  const vw =
    typeof window !== "undefined"
      ? window.visualViewport?.width ?? window.innerWidth
      : 1024;
  const vh =
    typeof window !== "undefined"
      ? window.visualViewport?.height ?? window.innerHeight
      : 768;
  const boundsW = containerWidth ? Math.min(containerWidth, vw) : vw;
  const boundsH = containerHeight ? Math.min(containerHeight, vh) : vh;
  const pos = clampPopoverPosition(screenX, screenY, 320, 270, boundsW, boundsH, 54, 16);

  return (
    <div
      className="en-popover en-text-editor-popover"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        maxHeight: `${pos.maxHeight}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
          return;
        }
        e.stopPropagation();
      }}
    >
      <div className="en-popover-header">
        <span>Text Note</span>
        <button
          type="button"
          className="en-icon-btn en-popover-close"
          onClick={onCancel}
          aria-label="Close"
        >
          <X size={15} />
        </button>
      </div>
      <div className="en-text-editor-bar">
        <div className="en-segmented en-text-fonts">
          {TEXT_FONT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`en-seg-btn ${fontFamily === opt.fontFamily ? "is-active" : ""}`}
              onClick={() => setFontFamily(opt.fontFamily)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="en-text-editor-controls">
        <label className="en-inline-num">
          <span>Size</span>
          <input
            type="number"
            min={8}
            max={160}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value) || 22)}
          />
          <span>px</span>
        </label>

        <div className="en-swatch-inline">
          {TEXT_COLORS.map((c) => (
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
              aria-label="Pick custom text color"
            />
          </label>
        </div>
      </div>

      <textarea
        ref={textareaRef}
        className="en-text-input"
        rows={3}
        placeholder="Type text note..."
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{
          fontFamily: currentCssFamily,
          fontSize: `${Math.min(28, Math.max(13, fontSize * 0.75))}px`,
          color,
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            handleSubmit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />

      <div className="en-popover-actions">
        <button type="button" className="en-btn en-btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="en-btn en-btn-primary" onClick={handleSubmit}>
          Done
        </button>
      </div>
    </div>
  );
};
