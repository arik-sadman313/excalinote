import {
  Notice,
  TextFileView,
  TFile,
  WorkspaceLeaf,
  type ViewStateResult,
} from "obsidian";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type ExcaliNotePlugin from "../main";
import {
  createDefaultDocument,
  parseExcaliNote,
  pruneOrphanedBinaryFiles,
  serializeExcaliNote,
  type ExcaliNoteDocument,
  type ExcaliNoteFileRef,
} from "../core/fileFormat";
import type { SceneSnapshot } from "../core/sceneStore";
import { VIEW_TYPE_EXCALINOTE } from "../core/viewRouting";
import { ExcaliNoteShell } from "../components/ExcaliNoteShell";

export { VIEW_TYPE_EXCALINOTE };

interface ErrorBoundaryProps {
  filePath?: string;
  onOpenAsMarkdown?: () => void;
  onRetry?: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
}

class ExcaliNoteErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null, componentStack: "" };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({
      error,
      componentStack: info.componentStack ?? "",
    });
  }

  render(): React.ReactNode {
    const { error, componentStack } = this.state;
    if (!error) {
      return this.props.children;
    }

    const stackSnippet = [error.stack, componentStack]
      .filter(Boolean)
      .join("\n")
      .split("\n")
      .slice(0, 14)
      .join("\n");

    return React.createElement(
      "div",
      { className: "excalinote-root en-recovery-screen" },
      React.createElement(
        "div",
        { className: "en-recovery-card" },
        React.createElement("h2", null, "ExcaliNote Render Error"),
        React.createElement(
          "p",
          null,
          this.props.filePath
            ? `Failed to render ${this.props.filePath}. Your note file has NOT been modified.`
            : "ExcaliNote hit a rendering error. Your note file has NOT been modified."
        ),
        React.createElement(
          "pre",
          { className: "en-recovery-error" },
          `${error.message || String(error)}${stackSnippet ? `\n\n${stackSnippet}` : ""}`
        ),
        React.createElement(
          "div",
          { className: "en-recovery-actions" },
          this.props.onOpenAsMarkdown &&
            React.createElement(
              "button",
              {
                className: "en-btn en-btn-primary",
                onClick: this.props.onOpenAsMarkdown,
              },
              "Open as Markdown"
            ),
          this.props.onRetry &&
            React.createElement(
              "button",
              {
                className: "en-btn en-btn-ghost",
                onClick: this.props.onRetry,
              },
              "Retry"
            )
        )
      )
    );
  }
}

export interface LiveDocumentSnapshot {
  snapshot: SceneSnapshot;
  docMeta: ExcaliNoteDocument["metadata"];
  pageConfig: ExcaliNoteDocument["pageConfig"];
}

export class ExcaliNoteView extends TextFileView {
  plugin: ExcaliNotePlugin;
  private reactRoot: Root | null = null;
  private currentDoc: ExcaliNoteDocument | null = null;
  private flushHandler: (() => Promise<void>) | null = null;
  private liveSnapshotGetter: (() => LiveDocumentSnapshot | null) | null = null;
  private cleanupListeners: Array<() => void> = [];
  private isLoaded = false;
  private loadedFilePath: string | null = null;
  private loadingPromise: Promise<void> | null = null;
  private loadingPath: string | null = null;
  private loadGeneration = 0;

  constructor(leaf: WorkspaceLeaf, plugin: ExcaliNotePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_EXCALINOTE;
  }

  canAcceptExtension(extension: string): boolean {
    return extension === "md";
  }

  getDisplayText(): string {
    const metaTitle = this.currentDoc?.metadata.title?.trim();
    if (metaTitle) {
      return metaTitle;
    }
    const cleanBase = this.file?.basename.replace(/\.excalinote$/i, "").trim();
    return cleanBase || "ExcaliNote";
  }

  getIcon(): string {
    return "pen-tool";
  }

  getState(): Record<string, unknown> {
    const base = super.getState() ?? {};
    if (this.file) {
      return { ...base, file: this.file.path };
    }
    return base;
  }

  private refreshLeafHeader(): void {
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    try {
      await super.setState(state, result);
    } catch (err) {
      this.renderDiagnosticErrorUI(err, this.data ?? "");
      return;
    }

    const filePath =
      state && typeof state === "object" && "file" in state
        ? (state as { file?: unknown }).file
        : undefined;

    if (this.loadingPromise) {
      await this.loadingPromise.catch(() => {});
    }

    if (
      typeof filePath === "string" &&
      filePath &&
      (!this.isLoaded || this.loadedFilePath !== filePath)
    ) {
      const target = this.app.vault.getAbstractFileByPath(filePath);
      if (target instanceof TFile) {
        try {
          this.file = target;
          const fresh = await this.app.vault.read(target);
          this.data = fresh;
          await this.requestLoadFromRaw(fresh, target.path);
          this.refreshLeafHeader();
        } catch (err) {
          this.renderDiagnosticErrorUI(err, this.data ?? "");
        }
      } else {
        this.app.workspace.onLayoutReady(() => {
          if (this.isLoaded && this.loadedFilePath === filePath) return;
          const delayedTarget = this.app.vault.getAbstractFileByPath(filePath);
          if (delayedTarget instanceof TFile) {
            this.file = delayedTarget;
            void this.app.vault.read(delayedTarget).then(async (fresh) => {
              this.data = fresh;
              await this.requestLoadFromRaw(fresh, delayedTarget.path);
              this.refreshLeafHeader();
            });
          } else {
            this.renderMissingFileUI(filePath);
          }
        });
      }
    } else if (!this.isLoaded && !this.file && !filePath) {
      this.app.workspace.onLayoutReady(() => {
        if (!this.isLoaded && !this.file) {
          this.renderMissingFileUI(null);
        }
      });
    }
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("excalinote-view-content");
    this.contentEl.style.padding = "0";
    this.contentEl.style.overflow = "hidden";
    try {
      await this.plugin.assetLoader.ensureFontsLoaded();
    } catch (err) {
      console.error("[ExcaliNote] Font preload warning:", err);
    }
    this.registerLifecycleFlush();
  }

  async onClose(): Promise<void> {
    this.containerEl?.removeClass("en-focus-leaf");
    this.contentEl.removeClass("excalinote-view-content");
    this.contentEl.style.padding = "";
    this.contentEl.style.overflow = "";
    this.loadGeneration += 1;
    if (this.flushHandler) {
      try {
        await this.flushHandler();
      } catch {
        // Ignore flush error on close
      }
      this.flushHandler = null;
    }
    this.liveSnapshotGetter = null;
    for (const unsub of this.cleanupListeners) {
      unsub();
    }
    this.cleanupListeners = [];
    this.unmountReact();
    this.currentDoc = null;
    this.isLoaded = false;
    this.loadedFilePath = null;
    this.loadingPromise = null;
    this.loadingPath = null;
  }

  async onLoadFile(file: TFile): Promise<void> {
    try {
      await super.onLoadFile(file);
      this.refreshLeafHeader();
    } catch (err) {
      this.renderDiagnosticErrorUI(err, this.data ?? "");
    }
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
    const live = this.liveSnapshotGetter?.();
    if (live) {
      const { snapshot, docMeta, pageConfig } = live;
      const prunedFiles = pruneOrphanedBinaryFiles(snapshot.elements, snapshot.files);
      const fileRefs: Record<string, ExcaliNoteFileRef> = {};
      for (const [id, binary] of Object.entries(prunedFiles)) {
        if (!binary) continue;
        const existingRef = this.currentDoc?.files[id];
        if (existingRef?.vaultPath) {
          fileRefs[id] = existingRef;
        } else {
          fileRefs[id] = {
            id,
            mimeType: binary.mimeType,
            dataURL: binary.dataURL,
            created: binary.created,
          };
        }
      }
      const liveDoc: ExcaliNoteDocument = {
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
          gridModeEnabled: snapshot.appState.gridModeEnabled,
          theme: snapshot.appState.theme,
        },
        files: fileRefs,
      };
      this.currentDoc = liveDoc;
      return serializeExcaliNote(liveDoc);
    }
    if (this.currentDoc) {
      return serializeExcaliNote(this.currentDoc);
    }
    return this.data ?? "";
  }

  clear(): void {
    this.loadGeneration += 1;
    this.unmountReact();
    this.contentEl.empty();
    this.currentDoc = null;
    this.liveSnapshotGetter = null;
    this.isLoaded = false;
    this.loadedFilePath = null;
    this.loadingPromise = null;
    this.loadingPath = null;
  }

  setViewData(data: string, clear: boolean): void {
    this.data = data;
    const targetPath = this.file?.path ?? null;
    if (clear || !this.isLoaded || this.loadedFilePath !== targetPath) {
      void this.requestLoadFromRaw(data, targetPath).catch((err) => {
        this.renderDiagnosticErrorUI(err, data);
      });
    }
  }

  private requestLoadFromRaw(
    rawData: string,
    targetPath: string | null
  ): Promise<void> {
    if (
      this.loadingPromise &&
      this.loadingPath === targetPath &&
      this.data === rawData
    ) {
      return this.loadingPromise;
    }

    const gen = ++this.loadGeneration;
    this.loadingPath = targetPath;
    const prev = this.loadingPromise?.catch(() => {}) ?? Promise.resolve();
    const next = prev.then(async () => {
      if (gen !== this.loadGeneration) return;
      await this.renderFromRawData(rawData, targetPath, gen);
    }).finally(() => {
      if (gen === this.loadGeneration) {
        this.loadingPromise = null;
        this.loadingPath = null;
      }
    });
    this.loadingPromise = next;
    return next;
  }

  private async renderFromRawData(
    rawData: string,
    targetPath: string | null = this.file?.path ?? null,
    expectedGen: number = this.loadGeneration
  ): Promise<void> {
    const fallbackTitle =
      this.file?.basename.replace(/\.excalinote$/i, "") ?? "Untitled Note";

    const parsed = parseExcaliNote(rawData, fallbackTitle);
    if (!parsed.ok) {
      this.renderRecoveryUI(parsed.error, parsed.rawContent);
      return;
    }

    const doc = parsed.doc;
    if (!rawData.trim()) {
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
    this.refreshLeafHeader();

    try {
      const binaryFiles = await this.plugin.assetManager.hydrateBinaryFiles(doc.files);
      if (expectedGen !== this.loadGeneration) return;

      this.isLoaded = true;
      this.loadedFilePath = targetPath;

      this.unmountReact();
      this.contentEl.empty();
      this.contentEl.addClass("excalinote-view-content");
      this.contentEl.style.padding = "0";
      this.contentEl.style.overflow = "hidden";
      const mountEl = this.contentEl.createDiv({ cls: "excalinote-view-host" });
      this.reactRoot = createRoot(mountEl);

      const openAsMarkdown = this.file
        ? () => {
            if (this.file) {
              void this.plugin.openFileAsMarkdown(this.file, this.leaf);
            }
          }
        : undefined;

      const retryLoad = this.file
        ? () => {
            if (this.file) {
              void this.app.vault.read(this.file).then((fresh) => {
                void this.renderFromRawData(fresh);
              });
            }
          }
        : undefined;

      this.reactRoot.render(
        React.createElement(
          ExcaliNoteErrorBoundary,
          {
            filePath: this.file?.path,
            onOpenAsMarkdown: openAsMarkdown,
            onRetry: retryLoad,
            children: null,
          },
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
              void this.plugin.openFileInExcaliNote(targetFile, this.leaf);
            },
            onCreateNewNote: (folderPath?: string) => {
              void this.plugin.createNewNote(folderPath);
            },
            onImportExcalidraw: (targetFile: TFile) => {
              void this.plugin.importExcalidrawFile(targetFile, this.leaf);
            },
            onRegisterFlush: (fn) => {
              this.flushHandler = fn;
            },
            onRegisterLiveSnapshot: (getter) => {
              this.liveSnapshotGetter = getter;
            },
            onToggleFocusChrome: (active: boolean) => {
              if (active) {
                this.containerEl?.addClass("en-focus-leaf");
              } else {
                this.containerEl?.removeClass("en-focus-leaf");
              }
            },
          })
        )
      );
    } catch (err) {
      this.renderDiagnosticErrorUI(err, rawData);
    }
  }

  private async persistSnapshot(
    snapshot: SceneSnapshot,
    docMeta: ExcaliNoteDocument["metadata"],
    pageConfig: ExcaliNoteDocument["pageConfig"]
  ): Promise<void> {
    if (!this.file) return;
    const sourcePath = this.file.path;

    const prunedFiles = pruneOrphanedBinaryFiles(snapshot.elements, snapshot.files);
    const fileRefs: Record<string, ExcaliNoteFileRef> = {};
    for (const [id, binary] of Object.entries(prunedFiles)) {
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
        gridModeEnabled: snapshot.appState.gridModeEnabled,
        theme: snapshot.appState.theme,
      },
      files: fileRefs,
    };

    this.currentDoc = updatedDoc;
    const serialized = serializeExcaliNote(updatedDoc);
    this.data = serialized;
    await this.app.vault.modify(this.file, serialized);
  }

  private renderMissingFileUI(missingPath: string | null): void {
    this.unmountReact();
    this.contentEl.empty();
    this.isLoaded = false;

    const root = this.contentEl.createDiv({ cls: "excalinote-root en-recovery-screen" });
    const card = root.createDiv({ cls: "en-recovery-card" });
    card.createEl("h2", { text: "ExcaliNote" });
    card.createEl("p", {
      text: missingPath
        ? `The note "${missingPath}" could not be found (it may have been moved or deleted).`
        : "No ExcaliNote file is currently loaded in this tab.",
    });

    const btnRow = card.createDiv({ cls: "en-recovery-actions" });
    const newBtn = btnRow.createEl("button", {
      cls: "en-btn en-btn-primary",
      text: "Create New Note",
    });
    newBtn.addEventListener("click", () => {
      void this.plugin.createNewNote();
    });

    const closeBtn = btnRow.createEl("button", {
      cls: "en-btn en-btn-ghost",
      text: "Close Tab",
    });
    closeBtn.addEventListener("click", () => {
      this.leaf.detach();
    });
  }

  private renderDiagnosticErrorUI(err: unknown, rawContent: string): void {
    this.unmountReact();
    this.contentEl.empty();
    this.isLoaded = false;

    const message = err instanceof Error ? err.message : String(err);
    const stackSnippet =
      err instanceof Error && err.stack
        ? err.stack.split("\n").slice(0, 12).join("\n")
        : "";

    const root = this.contentEl.createDiv({ cls: "excalinote-root en-recovery-screen" });
    const card = root.createDiv({ cls: "en-recovery-card" });
    card.createEl("h2", { text: "ExcaliNote Mount Error" });
    card.createEl("p", {
      text: this.file
        ? `ExcaliNote could not mount ${this.file.path}. Your file has NOT been modified.`
        : "ExcaliNote could not mount this view. Your file has NOT been modified.",
    });
    card.createEl("pre", {
      cls: "en-recovery-error",
      text: stackSnippet ? `${message}\n\n${stackSnippet}` : message,
    });

    const btnRow = card.createDiv({ cls: "en-recovery-actions" });
    if (this.file) {
      const target = this.file;
      const mdBtn = btnRow.createEl("button", {
        cls: "en-btn en-btn-primary",
        text: "Open as Markdown",
      });
      mdBtn.addEventListener("click", () => {
        void this.plugin.openFileAsMarkdown(target, this.leaf);
      });

      const retryBtn = btnRow.createEl("button", {
        cls: "en-btn en-btn-ghost",
        text: "Retry Load",
      });
      retryBtn.addEventListener("click", async () => {
        const fresh = await this.app.vault.read(target);
        void this.renderFromRawData(fresh);
      });
    }

    if (rawContent) {
      const rawBox = card.createEl("textarea", { cls: "en-recovery-raw" });
      rawBox.readOnly = true;
      rawBox.value = rawContent;
    }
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
    if (this.file) {
      const target = this.file;
      const mdBtn = btnRow.createEl("button", {
        cls: "en-btn en-btn-primary",
        text: "Open as Markdown",
      });
      mdBtn.addEventListener("click", () => {
        void this.plugin.openFileAsMarkdown(target, this.leaf);
      });
    }

    const retryBtn = btnRow.createEl("button", {
      cls: "en-btn en-btn-ghost",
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
