import React, { useRef, useState } from "react";
import { Infinity as InfinityIcon, FileText, Upload, X } from "lucide-react";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import {
  PAGE_DIMENSIONS_PX,
  type CanvasMode,
  type PageSizePreset,
  type PaperTheme,
} from "../settings";

const PAPER_THEMES: Array<{ id: PaperTheme; label: string }> = [
  { id: "dark", label: "Dark Paper" },
  { id: "amoled", label: "AMOLED Blank" },
  { id: "light", label: "Light Paper" },
  { id: "ruled", label: "Ruled / Lined" },
  { id: "dot", label: "Dot Grid" },
  { id: "grid", label: "Square Grid" },
  { id: "cornell", label: "Cornell Notes" },
];

interface NotePageSettingsModalProps {
  title: string;
  pageConfig: ExcaliNotePageConfig;
  onChooseTemplateFile: (file: File) => Promise<string | null>;
  onSave: (payload: {
    title: string;
    pageConfig: ExcaliNotePageConfig;
  }) => void;
  onClose: () => void;
}

export const NotePageSettingsModal: React.FC<NotePageSettingsModalProps> = ({
  title: initialTitle,
  pageConfig: initialConfig,
  onChooseTemplateFile,
  onSave,
  onClose,
}) => {
  const [title, setTitle] = useState(initialTitle);
  const [mode, setMode] = useState<CanvasMode>(initialConfig.mode);
  const [pageSize, setPageSize] = useState<PageSizePreset>(initialConfig.pageSize);
  const [widthPx, setWidthPx] = useState(initialConfig.pageWidthPx);
  const [heightPx, setHeightPx] = useState(initialConfig.pageHeightPx);
  const [paperTheme, setPaperTheme] = useState<PaperTheme>(initialConfig.paperTheme);
  const [showInfiniteGrid, setShowInfiniteGrid] = useState<boolean>(
    initialConfig.showInfiniteGrid !== false
  );
  const [templateAssetPath, setTemplateAssetPath] = useState<string | undefined>(
    initialConfig.templateAssetPath
  );
  const [busy, setBusy] = useState(false);

  const tplInputRef = useRef<HTMLInputElement | null>(null);

  const handleSizeChange = (preset: PageSizePreset) => {
    setPageSize(preset);
    if (preset !== "custom") {
      const dims = PAGE_DIMENSIONS_PX[preset];
      setWidthPx(dims.width);
      setHeightPx(dims.height);
    }
  };

  const handleTemplatePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy(true);
    try {
      const path = await onChooseTemplateFile(f);
      if (path) {
        setTemplateAssetPath(path);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="en-modal-backdrop"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="en-modal en-page-settings-modal">
        <input
          ref={tplInputRef}
          type="file"
          accept=".pdf,image/*"
          style={{ display: "none" }}
          onChange={(e) => void handleTemplatePicked(e)}
        />

        <div className="en-modal-header">
          <span>Note & Page Settings</span>
          <button type="button" className="en-icon-btn en-xs" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="en-modal-body">
          <div className="en-field">
            <div className="en-field-label">Note Title</div>
            <input
              type="text"
              className="en-text-input en-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="en-field">
            <div className="en-field-label">Canvas Mode</div>
            <div className="en-mode-cards">
              <button
                type="button"
                className={`en-mode-card ${mode === "infinite" ? "is-active" : ""}`}
                onClick={() => setMode("infinite")}
              >
                <InfinityIcon size={18} />
                <div>
                  <div className="en-mode-card-title">Infinite Mode</div>
                  <div className="en-mode-card-sub">Boundless whiteboard canvas</div>
                </div>
              </button>
              <button
                type="button"
                className={`en-mode-card ${mode === "page" ? "is-active" : ""}`}
                onClick={() => setMode("page")}
              >
                <FileText size={18} />
                <div>
                  <div className="en-mode-card-title">Page Mode</div>
                  <div className="en-mode-card-sub">Fixed sheets, rulings & PDF decks</div>
                </div>
              </button>
            </div>
          </div>

          {mode === "infinite" && (
            <div className="en-field">
              <label className="en-check-inline">
                <input
                  type="checkbox"
                  checked={showInfiniteGrid}
                  onChange={(e) => setShowInfiniteGrid(e.target.checked)}
                />
                <span>Subtle background dot grid</span>
              </label>
            </div>
          )}

          {mode === "page" && (
            <>
              <div className="en-field">
                <div className="en-field-label">Page Size</div>
                <div className="en-chip-wrap">
                  {(
                    [
                      "a4-portrait",
                      "a4-landscape",
                      "letter",
                      "slide-16-9",
                      "custom",
                    ] as PageSizePreset[]
                  ).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={`en-chip-btn ${pageSize === sz ? "is-active" : ""}`}
                      onClick={() => handleSizeChange(sz)}
                    >
                      {sz === "custom" ? "Custom Size (px)" : PAGE_DIMENSIONS_PX[sz].label}
                    </button>
                  ))}
                </div>
                {pageSize === "custom" && (
                  <div className="en-custom-size-row">
                    <label className="en-inline-num">
                      <span>Width</span>
                      <input
                        type="number"
                        min={200}
                        max={4000}
                        value={widthPx}
                        onChange={(e) => setWidthPx(Number(e.target.value) || 794)}
                      />
                      <span>px</span>
                    </label>
                    <span>×</span>
                    <label className="en-inline-num">
                      <span>Height</span>
                      <input
                        type="number"
                        min={200}
                        max={4000}
                        value={heightPx}
                        onChange={(e) => setHeightPx(Number(e.target.value) || 1123)}
                      />
                      <span>px</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="en-field">
                <div className="en-field-label">Paper Theme (when no template)</div>
                <div className="en-chip-wrap">
                  {PAPER_THEMES.map((pt) => (
                    <button
                      key={pt.id}
                      type="button"
                      className={`en-chip-btn ${paperTheme === pt.id ? "is-active" : ""}`}
                      onClick={() => setPaperTheme(pt.id)}
                    >
                      {pt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="en-field">
                <div className="en-field-label">
                  Single-Page PDF / Image Template (Optional — repeats on + Add Page)
                </div>
                <div className="en-template-row">
                  <button
                    type="button"
                    className="en-btn en-btn-ghost"
                    disabled={busy}
                    onClick={() => tplInputRef.current?.click()}
                  >
                    <Upload size={13} /> Choose PDF / Image
                  </button>
                  {templateAssetPath && (
                    <button
                      type="button"
                      className="en-btn en-btn-ghost"
                      onClick={() => setTemplateAssetPath(undefined)}
                    >
                      Clear
                    </button>
                  )}
                </div>
                {templateAssetPath && (
                  <div className="en-template-path">Template: {templateAssetPath}</div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="en-modal-footer">
          <button type="button" className="en-btn en-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="en-btn en-btn-primary"
            onClick={() =>
              onSave({
                title: title.trim() || "Untitled Note",
                pageConfig: {
                  ...initialConfig,
                  mode,
                  pageSize,
                  pageWidthPx: Math.max(200, widthPx),
                  pageHeightPx: Math.max(200, heightPx),
                  paperTheme,
                  showInfiniteGrid,
                  templateAssetPath,
                  pageCount: Math.max(1, initialConfig.pageCount),
                },
              })
            }
          >
            Apply Settings
          </button>
        </div>
      </div>
    </div>
  );
};
