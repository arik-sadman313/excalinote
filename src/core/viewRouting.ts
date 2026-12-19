import type { App, Menu, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";

export const VIEW_TYPE_EXCALINOTE = "excalinote-view";

export function isExcaliNotePath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".excalinote.md");
}

export function isExcalidrawPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return lower.endsWith(".excalidraw.md") || lower.endsWith(".excalidraw");
}

export function isExcaliNoteFile(
  app: Pick<App, "metadataCache">,
  file: Pick<TFile, "path"> | null | undefined
): boolean {
  if (!file) return false;
  if (isExcaliNotePath(file.path)) return true;
  const cache = app.metadataCache.getFileCache(file as TFile);
  return cache?.frontmatter?.excalinote === true;
}

export async function openFileInExcaliNote(
  app: App,
  file: TFile,
  leaf?: WorkspaceLeaf,
  markdownOverridePaths?: Set<string>
): Promise<WorkspaceLeaf> {
  markdownOverridePaths?.delete(file.path);
  const targetLeaf = leaf ?? app.workspace.getLeaf(false);
  await targetLeaf.setViewState({
    type: VIEW_TYPE_EXCALINOTE,
    active: true,
    state: { file: file.path },
  });
  return targetLeaf;
}

export async function openFileAsMarkdown(
  app: App,
  file: TFile,
  leaf?: WorkspaceLeaf,
  markdownOverridePaths?: Set<string>
): Promise<WorkspaceLeaf> {
  markdownOverridePaths?.add(file.path);
  const targetLeaf = leaf ?? app.workspace.getLeaf(false);
  await targetLeaf.setViewState({
    type: "markdown",
    active: true,
    state: { file: file.path },
  });
  return targetLeaf;
}

export interface RedirectLeafOptions {
  app: App;
  markdownOverridePaths: Set<string>;
  switchingLeaves: WeakSet<object>;
  isMarkdownView: (view: unknown) => boolean;
  schedule?: (fn: () => void) => void;
}

/**
 * Automatically switches a `MarkdownView` leaf showing an ExcaliNote file to
 * `VIEW_TYPE_EXCALINOTE`, unless the user explicitly requested "Open as Markdown".
 * Deferred via `setTimeout(..., 0)` by default so iPadOS completes tab transitions cleanly.
 */
export function redirectLeafIfExcaliNote(
  leaf: WorkspaceLeaf | null | undefined,
  opts: RedirectLeafOptions
): boolean {
  if (!leaf) return false;
  if (opts.switchingLeaves.has(leaf)) return false;

  const viewState = leaf.getViewState?.();
  if (!viewState || viewState.type !== "markdown") return false;

  const view = leaf.view as { file?: TFile | null } | undefined;
  if (!opts.isMarkdownView(view) || !view?.file) return false;

  const file = view.file;
  if (!isExcaliNoteFile(opts.app, file)) return false;
  if (opts.markdownOverridePaths.has(file.path)) return false;

  opts.switchingLeaves.add(leaf);
  const schedule = opts.schedule ?? ((fn: () => void) => setTimeout(fn, 0));

  schedule(() => {
    void (async () => {
      try {
        const currentState = leaf.getViewState?.();
        const currentView = leaf.view as { file?: TFile | null } | undefined;
        if (
          !currentState ||
          currentState.type !== "markdown" ||
          !opts.isMarkdownView(currentView) ||
          !currentView?.file ||
          currentView.file.path !== file.path ||
          opts.markdownOverridePaths.has(file.path)
        ) {
          return;
        }
        const activeLeaf =
          (opts.app.workspace as unknown as { activeLeaf?: WorkspaceLeaf | null })
            .activeLeaf ?? opts.app.workspace.getMostRecentLeaf?.();
        await leaf.setViewState({
          type: VIEW_TYPE_EXCALINOTE,
          active: leaf === activeLeaf,
          state: { file: file.path },
        });
      } finally {
        opts.switchingLeaves.delete(leaf);
      }
    })();
  });

  return true;
}

function isFileLike(entry: TAbstractFile): entry is TFile {
  return "extension" in entry && !("children" in entry);
}

function isFolderLike(entry: TAbstractFile): entry is TFolder {
  return "children" in entry;
}

export interface FileMenuCallbacks {
  app: App;
  onOpenInExcaliNote: (file: TFile, leaf?: WorkspaceLeaf) => void;
  onOpenAsMarkdown: (file: TFile, leaf?: WorkspaceLeaf) => void;
  onImportExcalidraw: (file: TFile, leaf?: WorkspaceLeaf) => void;
  onCreateNewNote: (folderPath: string) => void;
}

/**
 * Populate file/folder menus including `"more-options"` (the top-right `...` note menu).
 */
export function populateExcaliNoteFileMenu(
  menu: Menu,
  entry: TAbstractFile,
  _source: string,
  leaf: WorkspaceLeaf | undefined,
  callbacks: FileMenuCallbacks
): void {
  if (isFileLike(entry)) {
    if (isExcaliNoteFile(callbacks.app, entry)) {
      const inExcaliNote = leaf?.getViewState?.()?.type === VIEW_TYPE_EXCALINOTE;
      if (inExcaliNote) {
        menu.addItem((item) => {
          item
            .setTitle("Open as Markdown")
            .setIcon("file-text")
            .onClick(() => callbacks.onOpenAsMarkdown(entry, leaf));
        });
      } else {
        menu.addItem((item) => {
          item
            .setTitle("Open in ExcaliNote")
            .setIcon("pen-tool")
            .onClick(() => callbacks.onOpenInExcaliNote(entry, leaf));
        });
      }
      return;
    }

    if (isExcalidrawPath(entry.path)) {
      menu.addItem((item) => {
        item
          .setTitle("Open in ExcaliNote")
          .setIcon("pen-tool")
          .onClick(() => callbacks.onImportExcalidraw(entry, leaf));
      });
    }
    return;
  }

  if (isFolderLike(entry)) {
    menu.addItem((item) => {
      item
        .setTitle("New ExcaliNote here")
        .setIcon("pen-tool")
        .onClick(() => callbacks.onCreateNewNote(entry.path));
    });
  }
}
