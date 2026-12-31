import React, { useState } from "react";
import {
  RotateCcw,
  RotateCw,
  Copy,
  Lock,
  Unlock,
  Trash2,
  SlidersHorizontal,
} from "lucide-react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneToViewport, type ViewportTransformState } from "../core/coordTransform";
import { useOptionalViewportValue, type ViewportStore } from "../hooks/useViewportStore";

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

function rotatedCorners(el: ExcalidrawElement): Array<[number, number]> {
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const ang = el.angle ?? 0;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const raw: Array<[number, number]> = [
    [el.x, el.y],
    [el.x + el.width, el.y],
    [el.x + el.width, el.y + el.height],
    [el.x, el.y + el.height],
  ];
  if (!ang) return raw;
  return raw.map(([px, py]) => {
    const dx = px - cx;
    const dy = py - cy;
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
  });
}

export function computeElementsSceneBounds(
  selectedElements: readonly ExcalidrawElement[]
): { x: number; y: number; width: number; height: number } | null {
  if (selectedElements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of selectedElements) {
    for (const [cx, cy] of rotatedCorners(el)) {
      if (cx < minX) minX = cx;
      if (cy < minY) minY = cy;
      if (cx > maxX) maxX = cx;
      if (cy > maxY) maxY = cy;
    }
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Rotate selected unlocked elements around their shared bounding-box center
 * so multi-selection formations orbit together cleanly.
 */
export function rotateElementsAroundCommonCenter(
  allElements: readonly ExcalidrawElement[],
  selectedIds: ReadonlySet<string>,
  deltaDeg: number
): ExcalidrawElement[] {
  const activeSelected = allElements.filter(
    (el) => !el.isDeleted && !el.locked && selectedIds.has(el.id)
  );
  if (activeSelected.length === 0) {
    return [...allElements];
  }
  const bounds = computeElementsSceneBounds(activeSelected);
  if (!bounds) return [...allElements];

  const commonCx = bounds.x + bounds.width / 2;
  const commonCy = bounds.y + bounds.height / 2;
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return allElements.map((el) => {
    if (el.isDeleted || el.locked || !selectedIds.has(el.id)) {
      return el;
    }
    const ecx = el.x + el.width / 2;
    const ecy = el.y + el.height / 2;
    const dx = ecx - commonCx;
    const dy = ecy - commonCy;
    const nextEcx = commonCx + dx * cos - dy * sin;
    const nextEcy = commonCy + dx * sin + dy * cos;
    return {
      ...el,
      x: nextEcx - el.width / 2,
      y: nextEcy - el.height / 2,
      angle: ((el.angle ?? 0) + rad) as ExcalidrawElement["angle"],
      version: (el.version ?? 1) + 1,
      versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
      updated: Date.now(),
    };
  });
}

interface SelectionBarProps {
  selectedElements: readonly ExcalidrawElement[];
  boundsViewport?: { x: number; y: number; width: number; height: number } | null;
  boundsScene?: { x: number; y: number; width: number; height: number } | null;
  viewportStore?: ViewportStore;
  containerWidth: number;
  containerHeight: number;
  onChangeColor: (color: string) => void;
  onChangeStrokeWidth: (width: number) => void;
  onRotateBy: (deg: number) => void;
  onDuplicate: () => void;
  onToggleLock: () => void;
  onDelete: () => void;
  onToggleInspector?: () => void;
}

const DEFAULT_VP: ViewportTransformState = { scrollX: 0, scrollY: 0, zoom: 1 };

export const SelectionBar: React.FC<SelectionBarProps> = ({
  selectedElements,
  boundsViewport: boundsViewportProp = null,
  boundsScene = null,
  viewportStore,
  containerWidth,
  containerHeight,
  onChangeColor,
  onChangeStrokeWidth,
  onRotateBy,
  onDuplicate,
  onToggleLock,
  onDelete,
  onToggleInspector,
}) => {
  const [colorOpen, setColorOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);
  const liveVp = useOptionalViewportValue(viewportStore, DEFAULT_VP);

  if (selectedElements.length === 0) return null;

  let boundsViewport = boundsViewportProp;
  if (!boundsViewport && boundsScene && viewportStore) {
    const tl = sceneToViewport({ x: boundsScene.x, y: boundsScene.y }, liveVp);
    boundsViewport = {
      x: tl.x,
      y: tl.y,
      width: boundsScene.width * liveVp.zoom,
      height: boundsScene.height * liveVp.zoom,
    };
  }
  if (!boundsViewport) return null;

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
      {onToggleInspector && (
        <button
          type="button"
          className="en-sel-btn"
          onClick={onToggleInspector}
          title="Excalidraw Properties (Fill, Dash, Layers, Group, Align)"
        >
          <SlidersHorizontal size={14} strokeWidth={1.9} />
        </button>
      )}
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
