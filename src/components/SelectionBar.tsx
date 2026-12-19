import React, { useState } from "react";
import {
  RotateCcw,
  RotateCw,
  Copy,
  Lock,
  Unlock,
  Trash2,
} from "lucide-react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

const SEL_COLORS = [
  "#e2e8f0",
  "#0f172a",
  "#38bdf8",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
];

interface SelectionBarProps {
  selectedElements: readonly ExcalidrawElement[];
  boundsViewport: { x: number; y: number; width: number; height: number } | null;
  containerWidth: number;
  containerHeight: number;
  onChangeColor: (color: string) => void;
  onChangeStrokeWidth: (width: number) => void;
  onRotateBy: (deg: number) => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onDelete: () => void;
}

export const SelectionBar: React.FC<SelectionBarProps> = ({
  selectedElements,
  boundsViewport,
  containerWidth,
  containerHeight,
  onChangeColor,
  onChangeStrokeWidth,
  onRotateBy,
  onDuplicate,
  onToggleLock,
  onDelete,
}) => {
  const [colorOpen, setColorOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);

  if (selectedElements.length === 0 || !boundsViewport) return null;

  const allLocked = selectedElements.every((e) => e.locked);
  const first = selectedElements[0];
  const curColor = first.strokeColor || "#e2e8f0";
  const curWidth = first.strokeWidth || 2;

  const barWidth = 310;
  const rawLeft = boundsViewport.x + boundsViewport.width / 2 - barWidth / 2;
  const left = Math.max(8, Math.min(rawLeft, Math.max(8, containerWidth - barWidth - 8)));

  let top = boundsViewport.y - 46;
  if (top < 8) {
    top = Math.min(containerHeight - 52, boundsViewport.y + boundsViewport.height + 10);
  }

  return (
    <div
      className="en-selection-bar"
      style={{ left: `${left}px`, top: `${top}px` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="en-sel-count">{selectedElements.length} sel</span>

      <div className="en-sel-anchor">
        <button
          className="en-sel-btn"
          onClick={() => {
            setSizeOpen(false);
            setColorOpen((v) => !v);
          }}
          title="Color"
        >
          <span className="en-sel-swatch" style={{ backgroundColor: curColor }} />
        </button>
        {colorOpen && (
          <div className="en-popover en-sel-subpopover">
            <div className="en-swatch-grid">
              {SEL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="en-swatch"
                  style={{ backgroundColor: c }}
                  onClick={() => {
                    onChangeColor(c);
                    setColorOpen(false);
                  }}
                  aria-label={`Color ${c}`}
                />
              ))}
              <label
                className="en-color-picker"
                style={{ backgroundColor: curColor === "transparent" ? "#ffffff" : curColor }}
                title="Custom color"
              >
                <input
                  type="color"
                  value={curColor === "transparent" ? "#ffffff" : curColor}
                  onChange={(e) => onChangeColor(e.target.value)}
                  aria-label="Pick custom selection color"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="en-sel-anchor">
        <button
          className="en-sel-btn en-sel-size-btn"
          onClick={() => {
            setColorOpen(false);
            setSizeOpen((v) => !v);
          }}
          title="Stroke Size"
        >
          {curWidth}px
        </button>
        {sizeOpen && (
          <div className="en-popover en-sel-subpopover">
            <div className="en-field-row">
              <span className="en-field-label">Thickness</span>
              <span className="en-field-val">{curWidth} px</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={16}
              step={0.5}
              value={curWidth}
              onChange={(e) => onChangeStrokeWidth(parseFloat(e.target.value))}
            />
          </div>
        )}
      </div>

      <button
        type="button"
        className="en-sel-btn"
        onClick={() => onRotateBy(-90)}
        title="Rotate 90° CCW"
      >
        <RotateCcw size={14} strokeWidth={1.9} />
      </button>
      <button
        type="button"
        className="en-sel-btn"
        onClick={() => onRotateBy(90)}
        title="Rotate 90° CW"
      >
        <RotateCw size={14} strokeWidth={1.9} />
      </button>
      <button type="button" className="en-sel-btn" onClick={onDuplicate} title="Duplicate">
        <Copy size={14} strokeWidth={1.9} />
      </button>
      <button
        type="button"
        className={`en-sel-btn ${allLocked ? "is-active" : ""}`}
        onClick={onToggleLock}
        title={allLocked ? "Unlock" : "Lock"}
      >
        {allLocked ? <Lock size={14} strokeWidth={1.9} /> : <Unlock size={14} strokeWidth={1.9} />}
      </button>
      <button
        type="button"
        className="en-sel-btn en-sel-danger"
        onClick={onDelete}
        title="Delete"
      >
        <Trash2 size={14} strokeWidth={1.9} />
      </button>
    </div>
  );
};
