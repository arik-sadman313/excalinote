import {
  Menu,
  Notice,
  Plugin,
  TFile,
  TFolder,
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
import { ExcaliNoteView, VIEW_TYPE_EXCALINOTE } from "./views/ExcaliNoteView";

export default class ExcaliNotePlugin extends Plugin {
  settings: ExcaliNoteSettings = { ...DEFAULT_SETTINGS };
  assetLoader!: LocalAssetLoader;
  assetManager!: VaultAssetManager;

  async onload(): Promise<void> {
    await this.loadSettings();

    const pluginDir =
      this.manifest.dir ??
      normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}`);

    this.assetLoader = new LocalAssetLoader(this.app, pluginDir);
    this.assetLoader.configureExcalidrawAssetPath();

    this.assetManager = new VaultAssetManager(
      this.app,
      this.settings.attachmentsFolder
    );

    this.registerView(
      VIEW_TYPE_EXCALINOTE,
      (leaf) => new ExcaliNoteView(leaf, this)
    );

    this.registerExtensions([EXCALINOTE_EXTENSION], VIEW_TYPE_EXCALINOTE);

    this.addRibbonIcon("pen-tool", "Create New ExcaliNote", () => {
      void this.createNewNote();
    });

    this.addCommand({
      id: "create-new-excalinote",
      name: "Create new ExcaliNote",
      callback: () => {
        void this.createNewNote();
      },
    });

    this.addCommand({
      id: "open-excalidraw-in-excalinote",
      name: "Import / Open .excalidraw.md in ExcaliNote",
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        if (!active) return false;
        const isExcalidraw =
          active.path.endsWith(".excalidraw.md") ||
          active.path.endsWith(".excalidraw");
        if (!isExcalidraw) return false;
        if (!checking) {
          void this.importExcalidrawFile(active);
        }
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file) => {
        if (
          file instanceof TFile &&
          (file.path.endsWith(".excalidraw.md") || file.path.endsWith(".excalidraw"))
        ) {
          menu.addItem((item) => {
            item
              .setTitle("Open in ExcaliNote")
              .setIcon("pen-tool")
              .onClick(() => {
                void this.importExcalidrawFile(file);
              });
          });
        }
        if (file instanceof TFolder) {
          menu.addItem((item) => {
            item
              .setTitle("New ExcaliNote here")
              .setIcon("pen-tool")
              .onClick(() => {
                void this.createNewNote(file.path);
              });
          });
        }
      })
    );

    this.addSettingTab(new ExcaliNoteSettingTab(this.app, this));
  }

  onunload(): void {
    this.assetLoader?.dispose();
    this.assetManager?.clearCache();
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<ExcaliNoteSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
      penPresets:
        Array.isArray(loaded?.penPresets) && loaded.penPresets.length >= 3
          ? loaded.penPresets
          : DEFAULT_SETTINGS.penPresets,
    };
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
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(created);
    return created;
  }

  async importExcalidrawFile(sourceFile: TFile): Promise<void> {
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
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(newFile);
    new Notice(`Imported safe copy: ${newFile.name}`);
  }
}
