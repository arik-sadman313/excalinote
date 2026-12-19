import { Notice, TextFileView, TFile, WorkspaceLeaf } from "obsidian";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type ExcaliNotePlugin from "../main";
import {
  createDefaultDocument,
  parseExcaliNote,
  serializeExcaliNote,
  type ExcaliNoteDocument,
  type ExcaliNoteFileRef,
} from "../core/fileFormat";
import type { SceneSnapshot } from "../core/sceneStore";
import { ExcaliNoteShell } from "../components/ExcaliNoteShell";

export const VIEW_TYPE_EXCALINOTE = "excalinote-view";

export class ExcaliNoteView extends TextFileView {
  plugin: ExcaliNotePlugin;
  private reactRoot: Root | null = null;
  private currentDoc: ExcaliNoteDocument | null = null;
  private flushHandler: (() => Promise<void>) | null = null;
  private cleanupListeners: Array<() => void> = [];
  private isLoaded = false;

  constructor(leaf: WorkspaceLeaf, plugin: ExcaliNotePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_EXCALINOTE;
  }

  getDisplayText(): string {
    if (this.currentDoc?.metadata.title) {
      return this.currentDoc.metadata.title;
    }
    return this.file?.basename.replace(/\.excalinote$/i, "") ?? "ExcaliNote";
  }

  getIcon(): string {
    return "pen-tool";
  }

  async onOpen(): Promise<void> {
    await this.plugin.assetLoader.ensureFontsLoaded();
    this.registerLifecycleFlush();
  }

  async onClose(): Promise<void> {
    if (this.flushHandler) {
      try {
        await this.flushHandler();
      } catch {
        // Ignore flush error on close
      }
      this.flushHandler = null;
    }
    for (const unsub of this.cleanupListeners) {
      unsub();
    }
    this.cleanupListeners = [];
    this.unmountReact();
    this.currentDoc = null;
    this.isLoaded = false;
  }

  async onUnloadFile(file: TFile): Promise<void> {
    if (this.flushHandler) {
      try {
        await this.flushHandler();
      } catch {
        // Ignore
      }
    }
    await super.onUnloadFile(file);
  }

  private registerLifecycleFlush(): void {
    const onBlur = () => {
      void this.flushHandler?.();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        void this.flushHandler?.();
      }
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("pagehide", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    this.cleanupListeners.push(() => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pagehide", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    });
  }

  private unmountReact(): void {
    if (this.reactRoot) {
      this.reactRoot.unmount();
      this.reactRoot = null;
    }
  }

  getViewData(): string {
    if (this.currentDoc) {
      return serializeExcaliNote(this.currentDoc);
    }
    return this.data ?? "";
  }

  clear(): void {
    this.unmountReact();
    this.contentEl.empty();
    this.currentDoc = null;
    this.isLoaded = false;
  }

  setViewData(data: string, clear: boolean): void {
    this.data = data;
    if (clear || !this.isLoaded) {
      void this.renderFromRawData(data);
    }
  }

  private async renderFromRawData(rawData: string): Promise<void> {
    const fallbackTitle =
      this.file?.basename.replace(/\.excalinote$/i, "") ?? "Untitled Note";

    const parsed = parseExcaliNote(rawData, fallbackTitle);
    if (!parsed.ok) {
      this.renderRecoveryUI(parsed.error, parsed.rawContent);
      return;
    }

    const doc = parsed.doc;
    if (!rawData.trim()) {
      // Apply user defaults to brand-new blank file
      const defaults = createDefaultDocument(fallbackTitle, {
        mode: this.plugin.settings.defaultMode,
        pageSize: this.plugin.settings.defaultPageSize,
        paperTheme: this.plugin.settings.defaultPaperTheme,
        theme: this.plugin.settings.theme,
        pxPerCm: this.plugin.settings.pxPerCm,
      });
      doc.metadata = defaults.metadata;
      doc.pageConfig = defaults.pageConfig;
    }

    this.currentDoc = doc;
    this.isLoaded = true;

    const binaryFiles = await this.plugin.assetManager.hydrateBinaryFiles(doc.files);

    this.unmountReact();
    this.contentEl.empty();
    const mountEl = this.contentEl.createDiv({ cls: "excalinote-view-host" });
    this.reactRoot = createRoot(mountEl);

    this.reactRoot.render(
      React.createElement(ExcaliNoteShell, {
        obsidianApp: this.app,
        file: this.file,
        initialDoc: doc,
        initialBinaryFiles: binaryFiles,
        settings: this.plugin.settings,
        assetLoader: this.plugin.assetLoader,
        assetManager: this.plugin.assetManager,
        onUpdateSettings: async (patch) => {
          Object.assign(this.plugin.settings, patch);
          await this.plugin.saveSettings();
        },
        onSaveDocument: async (
          snapshot: SceneSnapshot,
          docMeta: ExcaliNoteDocument["metadata"],
          pageConfig: ExcaliNoteDocument["pageConfig"]
        ) => {
          await this.persistSnapshot(snapshot, docMeta, pageConfig);
        },
        onOpenNoteFile: (targetFile: TFile) => {
          void this.leaf.openFile(targetFile);
        },
        onCreateNewNote: (folderPath?: string) => {
          void this.plugin.createNewNote(folderPath);
        },
        onImportExcalidraw: (targetFile: TFile) => {
          void this.plugin.importExcalidrawFile(targetFile);
        },
        onRegisterFlush: (fn) => {
          this.flushHandler = fn;
        },
      })
    );
  }

  private async persistSnapshot(
    snapshot: SceneSnapshot,
    docMeta: ExcaliNoteDocument["metadata"],
    pageConfig: ExcaliNoteDocument["pageConfig"]
  ): Promise<void> {
    if (!this.file) return;
    const sourcePath = this.file.path;

    const fileRefs: Record<string, ExcaliNoteFileRef> = {};
    for (const [id, binary] of Object.entries(snapshot.files)) {
      if (!binary) continue;
      fileRefs[id] = await this.plugin.assetManager.persistFileDataIfNeeded(
        binary,
        sourcePath
      );
    }

    const updatedDoc: ExcaliNoteDocument = {
      metadata: {
        ...docMeta,
        mode: pageConfig.mode,
        pageSize: pageConfig.pageSize,
        pageWidthPx: pageConfig.pageWidthPx,
        pageHeightPx: pageConfig.pageHeightPx,
        paperTheme: pageConfig.paperTheme,
      },
      pageConfig,
      elements: [...snapshot.elements],
      appState: {
        viewBackgroundColor: snapshot.appState.viewBackgroundColor,
        scrollX: snapshot.appState.scrollX,
        scrollY: snapshot.appState.scrollY,
        zoom: { value: snapshot.appState.zoom.value },
        gridSize: snapshot.appState.gridSize,
        theme: snapshot.appState.theme,
      },
      files: fileRefs,
    };

    this.currentDoc = updatedDoc;
    const serialized = serializeExcaliNote(updatedDoc);
    this.data = serialized;
    await this.app.vault.modify(this.file, serialized);
  }

  private renderRecoveryUI(errorMessage: string, rawContent: string): void {
    this.unmountReact();
    this.contentEl.empty();
    this.isLoaded = false;

    const root = this.contentEl.createDiv({ cls: "excalinote-root en-recovery-screen" });
    const card = root.createDiv({ cls: "en-recovery-card" });
    card.createEl("h2", { text: "ExcaliNote Recovery Mode" });
    card.createEl("p", {
      text: "This file could not be parsed cleanly. ExcaliNote has NOT modified or overwritten your file.",
    });
    card.createEl("pre", { cls: "en-recovery-error", text: errorMessage });

    const btnRow = card.createDiv({ cls: "en-recovery-actions" });
    const retryBtn = btnRow.createEl("button", {
      cls: "en-btn en-btn-primary",
      text: "Retry Load",
    });
    retryBtn.addEventListener("click", async () => {
      if (this.file) {
        const fresh = await this.app.vault.read(this.file);
        void this.renderFromRawData(fresh);
      }
    });

    const copyBtn = btnRow.createEl("button", {
      cls: "en-btn en-btn-ghost",
      text: "Copy Raw Content",
    });
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(rawContent);
        new Notice("Raw file content copied to clipboard.");
      } catch {
        new Notice("Could not copy to clipboard.");
      }
    });

    const rawBox = card.createEl("textarea", { cls: "en-recovery-raw" });
    rawBox.readOnly = true;
    rawBox.value = rawContent;
  }
}
