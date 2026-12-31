import {
  FileView,
  MarkdownView,
  Menu,
  Notice,
  Plugin,
  TFile,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";

// Guard older iPadOS / Android WebViews lacking ES2024 Promise.withResolvers (used by pdfjs-dist 6.x)
if (typeof (Promise as unknown as { withResolvers?: unknown }).withResolvers !== "function") {
  (Promise as unknown as {
    withResolvers: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  }).withResolvers = function <T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

import {
  DEFAULT_SETTINGS,
  ExcaliNoteSettingTab,
  type ExcaliNoteSettings,
} from "./settings";
import { LocalAssetLoader } from "./core/assetLoader";
import { VaultAssetManager } from "./core/assetManager";
import {
  createDefaultDocument,
  EXCALINOTE_EXTENSION,
  parseExcalidrawMd,
  serializeExcaliNote,
} from "./core/fileFormat";
import {
  isExcalidrawPath,
  isExcaliNoteFile as checkExcaliNoteFile,
  openFileAsMarkdown as switchLeafToMarkdown,
  openFileInExcaliNote as switchLeafToExcaliNote,
  populateExcaliNoteFileMenu,
  redirectLeafIfExcaliNote as scheduleLeafRedirect,
  VIEW_TYPE_EXCALINOTE,
} from "./core/viewRouting";
import { ExcaliNoteView } from "./views/ExcaliNoteView";

export default class ExcaliNotePlugin extends Plugin {
  settings: ExcaliNoteSettings = { ...DEFAULT_SETTINGS };
  assetLoader!: LocalAssetLoader;
  assetManager!: VaultAssetManager;
  readonly markdownOverridePaths = new Set<string>();
  private readonly switchingLeaves = new WeakSet<WorkspaceLeaf>();

  async onload(): Promise<void> {
    const pluginDir =
      this.manifest.dir ??
      normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}`);

    // Construct lightweight managers synchronously (no async font I/O yet)
    this.assetLoader = new LocalAssetLoader(this.app, pluginDir);
    this.assetManager = new VaultAssetManager(
      this.app,
      this.settings.attachmentsFolder
    );

    // Register view, commands, ribbon, settings tab, and routing events immediately
    // so non-critical async font/asset setup can never block ExcaliNote registration.
    this.registerView(
      VIEW_TYPE_EXCALINOTE,
      (leaf) => new ExcaliNoteView(leaf, this)
    );

    this.addRibbonIcon("pen-tool", "Create new ExcaliNote", () => {
      void this.createNewNote();
    });

    this.addCommand({
      id: "create-new-excalinote",
      name: "Create new note",
      callback: () => {
        void this.createNewNote();
      },
    });

    this.addCommand({
      id: "open-in-excalinote",
      name: "Open in ExcaliNote",
      checkCallback: (checking) => {
        const activeFile = this.getActiveCandidateFile();
        const supported =
          Boolean(activeFile) &&
          (this.isExcaliNoteFile(activeFile) || isExcalidrawPath(activeFile!.path));
        if (checking) return supported;
        if (!activeFile || !supported) {
          new Notice("Open an .excalinote.md or .excalidraw.md file first.");
          return false;
        }
        if (this.isExcaliNoteFile(activeFile)) {
          const targetLeaf = this.getLeafForFile(activeFile);
          void this.openFileInExcaliNote(activeFile, targetLeaf);
        } else {
          void this.importExcalidrawFile(activeFile);
        }
        return true;
      },
    });

    this.addCommand({
      id: "open-current-note-as-markdown",
      name: "Open current note as Markdown",
      checkCallback: (checking) => {
        const activeFile = this.getActiveCandidateFile();
        const supported = Boolean(activeFile && this.isExcaliNoteFile(activeFile));
        if (checking) return supported;
        if (!activeFile || !supported) {
          new Notice("Open an .excalinote.md file first.");
          return false;
        }
        const targetLeaf = this.getLeafForFile(activeFile);
        void this.openFileAsMarkdown(activeFile, targetLeaf);
        return true;
      },
    });

    this.addCommand({
      id: "open-excalidraw-in-excalinote",
      name: "Import .excalidraw.md copy into ExcaliNote",
      checkCallback: (checking) => {
        const activeFile = this.getActiveCandidateFile();
        const isExcalidraw = Boolean(activeFile && isExcalidrawPath(activeFile.path));
        if (checking) return isExcalidraw;
        if (!activeFile || !isExcalidraw) {
          new Notice("Open an .excalidraw.md file first.");
          return false;
        }
        void this.importExcalidrawFile(activeFile);
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file, source, leaf) => {
        populateExcaliNoteFileMenu(menu, file, source, leaf, {
          app: this.app,
          onOpenInExcaliNote: (targetFile, targetLeaf) => {
            void this.openFileInExcaliNote(targetFile, targetLeaf);
          },
          onOpenAsMarkdown: (targetFile, targetLeaf) => {
            void this.openFileAsMarkdown(targetFile, targetLeaf);
          },
          onImportExcalidraw: (targetFile, targetLeaf) => {
            void this.importExcalidrawFile(targetFile, targetLeaf);
          },
          onCreateNewNote: (folderPath) => {
            void this.createNewNote(folderPath);
          },
        });
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (openedFile) => {
        if (openedFile && this.isExcaliNoteFile(openedFile)) {
          this.app.workspace.iterateAllLeaves((leaf) => {
            if (
              leaf.view instanceof MarkdownView &&
              leaf.view.file?.path === openedFile.path
            ) {
              this.redirectLeafIfExcaliNote(leaf);
            }
          });
        } else {
          this.redirectLeafIfExcaliNote(this.app.workspace.getMostRecentLeaf());
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.redirectLeafIfExcaliNote(leaf);
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.app.workspace.iterateAllLeaves((leaf) => {
          this.redirectLeafIfExcaliNote(leaf);
        });
      })
    );

    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (!this.isExcaliNoteFile(file)) return;
        this.app.workspace.iterateAllLeaves((leaf) => {
          if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) {
            this.redirectLeafIfExcaliNote(leaf);
          }
        });
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.markdownOverridePaths.delete(oldPath) && file instanceof TFile) {
          this.markdownOverridePaths.add(file.path);
        }
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.markdownOverridePaths.delete(file.path);
      })
    );

    this.app.workspace.onLayoutReady(() => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        this.redirectLeafIfExcaliNote(leaf);
      });
    });

    this.addSettingTab(new ExcaliNoteSettingTab(this.app, this));

    // Load user settings & configure local asset path safely
    try {
      await this.loadSettings();
      this.assetManager.setAttachmentsFolder(this.settings.attachmentsFolder);
    } catch (err) {
      console.error("[ExcaliNote] Failed to load settings:", err);
    }

    try {
      this.assetLoader.configureExcalidrawAssetPath();
    } catch (err) {
      console.error("[ExcaliNote] Non-fatal asset loader configuration error:", err);
    }
  }

  onunload(): void {
    this.markdownOverridePaths.clear();
    this.assetLoader?.dispose();
    this.assetManager?.clearCache();
  }

  isExcaliNoteFile(file: TFile | null): boolean {
    return checkExcaliNoteFile(this.app, file);
  }

  async openFileInExcaliNote(
    file: TFile,
    leaf?: WorkspaceLeaf
  ): Promise<WorkspaceLeaf> {
    return switchLeafToExcaliNote(
      this.app,
      file,
      leaf,
      this.markdownOverridePaths
    );
  }

  async openFileAsMarkdown(
    file: TFile,
    leaf?: WorkspaceLeaf
  ): Promise<WorkspaceLeaf> {
    return switchLeafToMarkdown(
      this.app,
      file,
      leaf,
      this.markdownOverridePaths
    );
  }

  redirectLeafIfExcaliNote(leaf: WorkspaceLeaf | null): boolean {
    return scheduleLeafRedirect(leaf, {
      app: this.app,
      markdownOverridePaths: this.markdownOverridePaths,
      switchingLeaves: this.switchingLeaves,
      isMarkdownView: (view) => view instanceof MarkdownView,
    });
  }

  private getActiveCandidateFile(): TFile | null {
    return (
      this.app.workspace.getActiveFile() ??
      this.app.workspace.getActiveViewOfType(FileView)?.file ??
      null
    );
  }

  private getLeafForFile(file: TFile): WorkspaceLeaf | undefined {
    const activeExcali = this.app.workspace.getActiveViewOfType(ExcaliNoteView);
    if (activeExcali?.file?.path === file.path) {
      return activeExcali.leaf;
    }
    const activeFileView = this.app.workspace.getActiveViewOfType(FileView);
    if (activeFileView?.file?.path === file.path) {
      return activeFileView.leaf;
    }
    return this.app.workspace.getMostRecentLeaf() ?? undefined;
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<ExcaliNoteSettings> | null;
    const needsSchemaUpgrade = !loaded || (loaded.settingsSchemaVersion ?? 1) < 2;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
      cadBetaEnabled: needsSchemaUpgrade
        ? true
        : (loaded?.cadBetaEnabled ?? DEFAULT_SETTINGS.cadBetaEnabled),
      settingsSchemaVersion: 2,
      penPresets:
        Array.isArray(loaded?.penPresets) && loaded.penPresets.length >= 3
          ? loaded.penPresets
          : DEFAULT_SETTINGS.penPresets,
    };
    if (needsSchemaUpgrade && loaded) {
      await this.saveSettings();
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.assetManager?.setAttachmentsFolder(this.settings.attachmentsFolder);
  }

  private async ensureFolder(folderPath: string): Promise<void> {
    const clean = normalizePath(folderPath);
    if (!clean || clean === "/") return;
    const parts = clean.split("/");
    let cur = "";
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p;
      if (!(await this.app.vault.adapter.exists(cur))) {
        await this.app.vault.createFolder(cur).catch(() => {});
      }
    }
  }

  async createNewNote(targetFolder?: string): Promise<TFile> {
    const folder = normalizePath(
      targetFolder ?? (this.settings.pinnedFolder || this.settings.defaultFolder || "")
    );
    if (folder) {
      await this.ensureFolder(folder);
    }

    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
    let idx = 0;
    let filePath = "";
    let title = "";
    do {
      const suffix = idx === 0 ? "" : `-${idx}`;
      title = `Note-${stamp}${suffix}`;
      filePath = normalizePath(
        folder
          ? `${folder}/${title}.${EXCALINOTE_EXTENSION}`
          : `${title}.${EXCALINOTE_EXTENSION}`
      );
      idx++;
    } while (await this.app.vault.adapter.exists(filePath));

    const doc = createDefaultDocument(title, {
      mode: this.settings.defaultMode,
      pageSize: this.settings.defaultPageSize,
      paperTheme: this.settings.defaultPaperTheme,
      theme: this.settings.theme,
      pxPerCm: this.settings.pxPerCm,
    });
    const content = serializeExcaliNote(doc);
    const created = await this.app.vault.create(filePath, content);
    await this.openFileInExcaliNote(created);
    return created;
  }

  async importExcalidrawFile(
    sourceFile: TFile,
    targetLeaf?: WorkspaceLeaf
  ): Promise<void> {
    const raw = await this.app.vault.read(sourceFile);
    const baseTitle = sourceFile.basename.replace(/\.excalidraw$/i, "");
    const parsed = parseExcalidrawMd(raw, baseTitle);
    if (!parsed.ok) {
      new Notice(`ExcaliNote import failed: ${parsed.error}`);
      return;
    }

    const dir = sourceFile.parent?.path ?? "";
    let copyIdx = 0;
    let targetPath = "";
    do {
      const suffix = copyIdx === 0 ? "" : ` (${copyIdx})`;
      const name = `${baseTitle}${suffix}.${EXCALINOTE_EXTENSION}`;
      targetPath = normalizePath(dir ? `${dir}/${name}` : name);
      copyIdx++;
    } while (await this.app.vault.adapter.exists(targetPath));

    const serialized = serializeExcaliNote(parsed.doc);
    const newFile = await this.app.vault.create(targetPath, serialized);
    await this.openFileInExcaliNote(newFile, targetLeaf);
    new Notice(`Imported safe copy: ${newFile.name}`);
  }
}
