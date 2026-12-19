import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { LATEX_SNIPPETS, renderLatexHtml } from "../tools/latexTool";
import { clampPopoverPosition } from "../core/popoverState";

const LATEX_COLORS = [
  "#e2e8f0",
  "#0f172a",
  "#38bdf8",
  "#22c55e",
  "#facc15",
  "#f97316",
  "#f43f5e",
  "#a855f7",
];

interface LatexPopoverProps {
  initialTex: string;
  initialColor: string;
  initialFontSize: number;
  screenX: number;
  screenY: number;
  containerWidth?: number;
  containerHeight?: number;
  onConfirm: (payload: { tex: string; color: string; fontSize: number }) => void;
  onCancel: () => void;
}

export const LatexPopover: React.FC<LatexPopoverProps> = ({
  initialTex,
  initialColor,
  initialFontSize,
  screenX,
  screenY,
  containerWidth,
  containerHeight,
  onConfirm,
  onCancel,
}) => {
  const [tex, setTex] = useState(initialTex);
  const [color, setColor] = useState(initialColor || "#e2e8f0");
  const [fontSize, setFontSize] = useState(initialFontSize || 26);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const preview = useMemo(() => renderLatexHtml(tex), [tex]);

  // Live autocomplete suggestion based on trailing \command
  const matchingSnippets = useMemo(() => {
    const el = textareaRef.current;
    const cursor = el?.selectionStart ?? tex.length;
    const before = tex.slice(0, cursor);
    const m = before.match(/(\\[a-zA-Z]*)$/);
    if (!m) return LATEX_SNIPPETS.slice(0, 10);
    const prefix = m[1].toLowerCase();
    const filtered = LATEX_SNIPPETS.filter((s) =>
      s.trigger.toLowerCase().startsWith(prefix)
    );
    return filtered.length > 0 ? filtered : LATEX_SNIPPETS.slice(0, 10);
  }, [tex]);

  const insertSnippet = (snippet: string, replaceCommandPrefix = false) => {
    const el = textareaRef.current;
    if (!el) {
      setTex((t) => t + snippet);
      return;
    }
    const start = el.selectionStart ?? tex.length;
    const end = el.selectionEnd ?? tex.length;
    let replaceFrom = start;
    if (replaceCommandPrefix) {
      const before = tex.slice(0, start);
      const m = before.match(/(\\[a-zA-Z]*)$/);
      if (m) {
        replaceFrom = start - m[1].length;
      }
    }
    const next = tex.slice(0, replaceFrom) + snippet + tex.slice(end);
    setTex(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = replaceFrom + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSubmit = () => {
    if (!tex.trim()) {
      onCancel();
      return;
    }
    onConfirm({ tex: tex.trim(), color, fontSize });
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
  const pos = clampPopoverPosition(screenX, screenY, 370, 360, boundsW, boundsH, 54, 16);

  return (
    <div
      className="en-popover en-latex-popover"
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
        <span>LaTeX Equation</span>
        <div className="en-latex-header-controls">
          <label className="en-inline-num">
            <span>Size</span>
            <input
              type="number"
              min={12}
              max={96}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value) || 26)}
            />
          </label>
          <button
            type="button"
            className="en-icon-btn en-popover-close"
            onClick={onCancel}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="en-swatch-inline en-latex-colors">
        {LATEX_COLORS.map((c) => (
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
            aria-label="Pick custom LaTeX color"
          />
        </label>
      </div>

      <div className="en-latex-chips">
        {matchingSnippets.map((s) => (
          <button
            key={s.trigger}
            type="button"
            className="en-chip-btn"
            onClick={() => insertSnippet(s.insert, true)}
            title={s.insert}
          >
            {s.label}
          </button>
        ))}
      </div>

      <textarea
        ref={textareaRef}
        className="en-text-input en-latex-input"
        rows={3}
        placeholder="e.g. \frac{-b \pm \sqrt{b^2-4ac}}{2a}"
        value={tex}
        onChange={(e) => setTex(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            const first = matchingSnippets[0];
            const cursor = e.currentTarget.selectionStart ?? tex.length;
            if (first && /\\[a-zA-Z]+$/.test(tex.slice(0, cursor))) {
              e.preventDefault();
              insertSnippet(first.insert, true);
            }
          } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            handleSubmit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />

      <div className="en-latex-preview" style={{ color }}>
        {tex.trim() ? (
          <div dangerouslySetInnerHTML={{ __html: preview.html }} />
        ) : (
          <span className="en-latex-placeholder">Live KaTeX preview</span>
        )}
      </div>

      {preview.error && <div className="en-inline-error">{preview.error}</div>}

      <div className="en-popover-actions">
        <button type="button" className="en-btn en-btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="en-btn en-btn-primary" onClick={handleSubmit}>
          <Check size={14} /> Insert
        </button>
      </div>
    </div>
  );
};
