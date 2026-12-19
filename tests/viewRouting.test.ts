import { describe, expect, it, vi } from "vitest";
import type { App, Menu, TFile, WorkspaceLeaf } from "obsidian";
import {
  isExcaliNoteFile,
  openFileInExcaliNote,
  populateExcaliNoteFileMenu,
  redirectLeafIfExcaliNote,
  VIEW_TYPE_EXCALINOTE,
} from "../src/core/viewRouting";

function makeFakeFile(path: string, extension = "md"): TFile {
  const parts = path.split("/");
  const name = parts[parts.length - 1] ?? path;
  const dotIdx = name.lastIndexOf(".");
  const basename = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  return {
    path,
    name,
    basename,
    extension,
    stat: { ctime: 0, mtime: 0, size: 10 },
    parent: null,
    vault: null as never,
  } as unknown as TFile;
}

function makeFakeApp(frontmatterByPath: Record<string, Record<string, unknown>> = {}): App {
  return {
    metadataCache: {
      getFileCache: (file: TFile) =>
        frontmatterByPath[file.path]
          ? { frontmatter: frontmatterByPath[file.path] }
          : null,
    },
    workspace: {
      activeLeaf: null,
      getMostRecentLeaf: () => null,
      getLeaf: vi.fn(),
    },
  } as unknown as App;
}

describe("ExcaliNote View Routing & Menu Hooks", () => {
  it("matches .excalinote.md and frontmatter.excalinote === true, rejects normal .md files", () => {
    const app = makeFakeApp({
      "Notes/CanvasNote.md": { excalinote: true },
      "Notes/Regular.md": { tags: ["journal"] },
    });

    expect(
      isExcaliNoteFile(app, makeFakeFile("ExcaliNotes/Note-2026-12-19.excalinote.md"))
    ).toBe(true);
    expect(isExcaliNoteFile(app, makeFakeFile("Notes/UPPER.EXCALINOTE.MD"))).toBe(true);
    expect(isExcaliNoteFile(app, makeFakeFile("Notes/CanvasNote.md"))).toBe(true);
    expect(isExcaliNoteFile(app, makeFakeFile("Notes/Regular.md"))).toBe(false);
    expect(isExcaliNoteFile(app, null)).toBe(false);
  });

  it("redirects markdown leaves holding ExcaliNote files, skips normal .md, avoids loops, and honors overrides", async () => {
    const excaliFile = makeFakeFile("ExcaliNotes/Sketch.excalinote.md");
    const regularFile = makeFakeFile("Notes/Daily.md");
    const frontmatterFile = makeFakeFile("Notes/FMNote.md");

    const markdownOverridePaths = new Set<string>();
    const switchingLeaves = new WeakSet<object>();

    const setViewState = vi.fn(async () => {});
    const mkLeaf = (viewType: string, file: TFile | null) =>
      ({
        getViewState: () => ({ type: viewType, state: { file: file?.path } }),
        view: file ? { isMd: viewType === "markdown", file } : {},
        setViewState,
      }) as unknown as WorkspaceLeaf;

    const app = makeFakeApp({
      [frontmatterFile.path]: { excalinote: true },
    });

    const mdExcaliLeaf = mkLeaf("markdown", excaliFile);
    (app.workspace as unknown as { activeLeaf: WorkspaceLeaf }).activeLeaf = mdExcaliLeaf;

    // Redirects markdown leaf holding .excalinote.md
    const queued = redirectLeafIfExcaliNote(mdExcaliLeaf, {
      app,
      markdownOverridePaths,
      switchingLeaves,
      isMarkdownView: (v) => Boolean((v as { isMd?: boolean })?.isMd),
      schedule: (fn) => fn(),
    });
    expect(queued).toBe(true);
    await Promise.resolve();
    expect(setViewState).toHaveBeenCalledTimes(1);
    expect(setViewState).toHaveBeenCalledWith({
      type: VIEW_TYPE_EXCALINOTE,
      active: true,
      state: { file: excaliFile.path },
    });

    // Skips normal .md files
    setViewState.mockClear();
    const normalLeaf = mkLeaf("markdown", regularFile);
    expect(
      redirectLeafIfExcaliNote(normalLeaf, {
        app,
        markdownOverridePaths,
        switchingLeaves,
        isMarkdownView: (v) => Boolean((v as { isMd?: boolean })?.isMd),
        schedule: (fn) => fn(),
      })
    ).toBe(false);
    expect(setViewState).not.toHaveBeenCalled();

    // Does not loop on an already-open ExcaliNoteView leaf
    const existingExcaliLeaf = mkLeaf(VIEW_TYPE_EXCALINOTE, excaliFile);
    expect(
      redirectLeafIfExcaliNote(existingExcaliLeaf, {
        app,
        markdownOverridePaths,
        switchingLeaves,
        isMarkdownView: (v) => Boolean((v as { isMd?: boolean })?.isMd),
        schedule: (fn) => fn(),
      })
    ).toBe(false);
    expect(setViewState).not.toHaveBeenCalled();

    // Respects markdownOverridePaths when user explicitly opened as Markdown
    markdownOverridePaths.add(frontmatterFile.path);
    const overriddenLeaf = mkLeaf("markdown", frontmatterFile);
    expect(
      redirectLeafIfExcaliNote(overriddenLeaf, {
        app,
        markdownOverridePaths,
        switchingLeaves,
        isMarkdownView: (v) => Boolean((v as { isMd?: boolean })?.isMd),
        schedule: (fn) => fn(),
      })
    ).toBe(false);
    expect(setViewState).not.toHaveBeenCalled();
  });

  it("registers Open in ExcaliNote on more-options file-menu for .excalinote.md with extension === 'md'", () => {
    const app = makeFakeApp();
    const file = makeFakeFile("ExcaliNotes/Note-2026-12-19-12-09-1.excalinote.md", "md");
    expect(file.extension).toBe("md");

    const items: Array<{ title?: string; icon?: string; onClick?: () => void }> = [];
    const fakeMenu = {
      addItem: (cb: (item: unknown) => void) => {
        const entry: { title?: string; icon?: string; onClick?: () => void } = {};
        const builder = {
          setTitle(t: string) {
            entry.title = t;
            return builder;
          },
          setIcon(i: string) {
            entry.icon = i;
            return builder;
          },
          onClick(fn: () => void) {
            entry.onClick = fn;
            return builder;
          },
        };
        cb(builder);
        items.push(entry);
      },
    } as unknown as Menu;

    const mdLeaf = {
      getViewState: () => ({ type: "markdown" }),
    } as unknown as WorkspaceLeaf;

    const onOpenInExcaliNote = vi.fn();
    populateExcaliNoteFileMenu(fakeMenu, file, "more-options", mdLeaf, {
      app,
      onOpenInExcaliNote,
      onOpenAsMarkdown: vi.fn(),
      onImportExcalidraw: vi.fn(),
      onCreateNewNote: vi.fn(),
    });

    expect(items.some((i) => i.title === "Open in ExcaliNote")).toBe(true);
    items.find((i) => i.title === "Open in ExcaliNote")?.onClick?.();
    expect(onOpenInExcaliNote).toHaveBeenCalledWith(file, mdLeaf);
  });

  it("opens newly created notes directly in VIEW_TYPE_EXCALINOTE via setViewState and clears Markdown override", async () => {
    const setViewState = vi.fn(async () => {});
    const targetLeaf = { setViewState } as unknown as WorkspaceLeaf;
    const app = {
      workspace: {
        getLeaf: vi.fn(() => targetLeaf),
      },
    } as unknown as App;
    const createdFile = makeFakeFile("ExcaliNotes/NewNote.excalinote.md", "md");
    const overrides = new Set<string>([createdFile.path]);

    const usedLeaf = await openFileInExcaliNote(app, createdFile, undefined, overrides);
    expect(usedLeaf).toBe(targetLeaf);
    expect(overrides.has(createdFile.path)).toBe(false);
    expect(setViewState).toHaveBeenCalledWith({
      type: VIEW_TYPE_EXCALINOTE,
      active: true,
      state: { file: createdFile.path },
    });
  });
});
