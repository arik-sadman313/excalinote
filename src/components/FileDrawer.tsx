import React, { useMemo, useState } from "react";
import {
  FilePlus,
  FileUp,
  Folder,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  Search,
  X,
  FileText,
} from "lucide-react";
import { TFile, TFolder, type App } from "obsidian";
import { EXCALINOTE_EXTENSION } from "../core/fileFormat";
import { isExcalidrawPath, isExcaliNoteFile } from "../core/viewRouting";

interface FileDrawerProps {
  app: App;
  open: boolean;
  currentFilePath: string | null;
  pinnedFolder: string;
  onPinFolder: (folderPath: string) => void;
  onCreateNewNote: (folderPath?: string) => void;
  onOpenNote: (file: TFile) => void;
  onImportExcalidraw: (file: TFile) => void;
  onOpenPdf: () => void;
  onClose: () => void;
}

export const FileDrawer: React.FC<FileDrawerProps> = ({
  app,
  open,
  currentFilePath,
  pinnedFolder,
  onPinFolder,
  onCreateNewNote,
  onOpenNote,
  onImportExcalidraw,
  onOpenPdf,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string>(pinnedFolder);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const { folders, notes, importables } = useMemo(() => {
    void refreshTick;
    const allFiles = app.vault.getFiles();
    const q = query.trim().toLowerCase();

    const folderSet = new Set<string>([""]);
    const walk = (f: TFolder) => {
      if (f.path && f.path !== "/") folderSet.add(f.path);
      for (const ch of f.children) {
        if (ch instanceof TFolder) walk(ch);
      }
    };
    walk(app.vault.getRoot());

    const excalinotes = allFiles
      .filter((f) => isExcaliNoteFile(app, f))
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .filter((f) => !selectedFolder || f.path.startsWith(`${selectedFolder}/`))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const excalidraws = allFiles
      .filter((f) => isExcalidrawPath(f.path))
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .slice(0, 20);

    return {
      folders: Array.from(folderSet).sort(),
      notes: excalinotes,
      importables: excalidraws,
    };
  }, [app.vault, query, selectedFolder, refreshTick]);

  if (!open) return null;

  const handleRenameSubmit = async (file: TFile) => {
    const clean = renameValue.trim().replace(/[\\/:*?"<>|]/g, "-");
    setRenamingPath(null);
    if (!clean) return;
    const dir = file.parent?.path ?? "";
    const nextName = clean.endsWith(`.${EXCALINOTE_EXTENSION}`)
      ? clean
      : `${clean}.${EXCALINOTE_EXTENSION}`;
    const nextPath = dir ? `${dir}/${nextName}` : nextName;
    if (nextPath !== file.path) {
      await app.fileManager.renameFile(file, nextPath);
      setRefreshTick((t) => t + 1);
    }
  };

  const handleDelete = async (file: TFile) => {
    await app.vault.trash(file, true);
    setRefreshTick((t) => t + 1);
  };

  const isPinned = Boolean(pinnedFolder && pinnedFolder === selectedFolder);

  return (
    <aside className="en-file-drawer" onPointerDown={(e) => e.stopPropagation()}>
      <div className="en-drawer-header">
        <span className="en-drawer-title">Notes Explorer</span>
        <button className="en-icon-btn en-xs" onClick={onClose} aria-label="Close Explorer">
          <X size={14} />
        </button>
      </div>

      <div className="en-drawer-actions">
        <button
          className="en-btn en-btn-primary en-drawer-btn"
          onClick={() => onCreateNewNote(selectedFolder || undefined)}
        >
          <FilePlus size={14} />
          <span>New Note</span>
        </button>
        <button className="en-btn en-btn-ghost en-drawer-btn" onClick={onOpenPdf}>
          <FileUp size={14} />
          <span>Open PDF</span>
        </button>
      </div>

      <div className="en-drawer-search">
        <Search size={13} />
        <input
          type="text"
          placeholder="Filter notes..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="en-drawer-folder-row">
        <Folder size={13} />
        <select
          value={selectedFolder}
          onChange={(e) => setSelectedFolder(e.target.value)}
        >
          {folders.map((f) => (
            <option key={f || "__root__"} value={f}>
              {f || "/ (All Vault)"}
            </option>
          ))}
        </select>
        <button
          className={`en-icon-btn en-xs ${isPinned ? "is-active" : ""}`}
          onClick={() => onPinFolder(isPinned ? "" : selectedFolder)}
          title={isPinned ? "Unpin folder" : "Pin selected folder"}
        >
          {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
      </div>

      <div className="en-drawer-list">
        {notes.length === 0 && (
          <div className="en-drawer-empty">No ExcaliNote files in this folder.</div>
        )}
        {notes.map((f) => {
          const active = f.path === currentFilePath;
          const displayName = f.basename.replace(/\.excalinote$/i, "");
          return (
            <div key={f.path} className={`en-drawer-item ${active ? "is-active" : ""}`}>
              {renamingPath === f.path ? (
                <input
                  className="en-drawer-rename-input"
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => void handleRenameSubmit(f)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleRenameSubmit(f);
                    if (e.key === "Escape") setRenamingPath(null);
                  }}
                />
              ) : (
                <>
                  <button
                    className="en-drawer-item-btn"
                    onClick={() => onOpenNote(f)}
                    title={f.path}
                  >
                    <FileText size={13} />
                    <span className="en-drawer-item-name">{displayName}</span>
                  </button>
                  <button
                    className="en-icon-btn en-xs"
                    onClick={() => {
                      setRenamingPath(f.path);
                      setRenameValue(displayName);
                    }}
                    title="Rename"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    className="en-icon-btn en-xs"
                    onClick={() => void handleDelete(f)}
                    title="Move to Trash"
                  >
                    <Trash2 size={11} />
                  </button>
                </>
              )}
            </div>
          );
        })}

        {importables.length > 0 && (
          <>
            <div className="en-drawer-section-label">Import .excalidraw.md</div>
            {importables.map((f) => (
              <div key={f.path} className="en-drawer-item">
                <button
                  className="en-drawer-item-btn"
                  onClick={() => onImportExcalidraw(f)}
                  title={`Import ${f.path} as .excalinote.md`}
                >
                  <FileText size={13} />
                  <span className="en-drawer-item-name">{f.name}</span>
                  <span className="en-import-chip">Import</span>
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
};
