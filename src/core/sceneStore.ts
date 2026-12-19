import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

export interface SceneSnapshot {
  elements: readonly ExcalidrawElement[];
  appState: AppState;
  files: BinaryFiles;
}

/**
 * Deterministic fingerprint covering live (non-deleted) scene content
 * (`elements` versions + `files` keys). Filtering out `isDeleted` ensures
 * `api.getSceneElements()` in `flush()` and Excalidraw's `onChange(elements)`
 * always produce identical fingerprints, preventing stuck "Unsaved" states.
 */
export function computeSceneContentFingerprint(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles | Record<string, unknown>
): string {
  const elPart = elements
    .filter((e) => !e.isDeleted)
    .map((e) => `${e.id}:${e.version ?? 0}:${e.versionNonce ?? 0}`)
    .join("|");
  const filePart = Object.keys(files || {})
    .sort()
    .join(",");
  return `${elPart}#${filePart}`;
}

export class SceneStore {
  private api: ExcalidrawImperativeAPI | null = null;
  private dirty = false;
  private saveTimer: number | null = null;
  private onSaveCallback: (snapshot: SceneSnapshot) => Promise<void>;
  private onStatusChange: (status: SaveStatus) => void;
  private onSaveError?: (error: unknown) => void;
  private debounceMs: number;
  private isSaving = false;
  private pendingAfterSave = false;
  private disposed = false;
  private cleanFingerprint: string | null = null;

  constructor(
    onSave: (snapshot: SceneSnapshot) => Promise<void>,
    onStatusChange: (status: SaveStatus) => void,
    debounceMs = 800,
    onSaveError?: (error: unknown) => void
  ) {
    this.onSaveCallback = onSave;
    this.onStatusChange = onStatusChange;
    this.debounceMs = debounceMs;
    this.onSaveError = onSaveError;
  }

  attachAPI(api: ExcalidrawImperativeAPI): void {
    this.api = api;
  }

  getAPI(): ExcalidrawImperativeAPI | null {
    return this.api;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  hasCleanBaseline(): boolean {
    return this.cleanFingerprint !== null;
  }

  markCleanBaseline(
    elements: readonly ExcalidrawElement[],
    files: BinaryFiles | Record<string, unknown> = {}
  ): void {
    if (this.disposed) return;
    this.cleanFingerprint = computeSceneContentFingerprint(elements, files);
    this.dirty = false;
    this.onStatusChange("saved");
  }

  /**
   * Called from Excalidraw's `onChange`. Ignores initial hydration ticks and
   * pure viewport/selection ticks; only marks dirty when scene content changes.
   */
  handleSceneContentChange(
    elements: readonly ExcalidrawElement[],
    files: BinaryFiles | Record<string, unknown> = {}
  ): boolean {
    if (this.disposed) return false;
    const fp = computeSceneContentFingerprint(elements, files);
    if (this.cleanFingerprint === null) {
      this.cleanFingerprint = fp;
      this.onStatusChange("saved");
      return false;
    }
    if (fp === this.cleanFingerprint && !this.dirty) {
      return false;
    }
    if (fp === this.cleanFingerprint && this.dirty) {
      // Metadata/settings might still need flush; don't disturb existing timer unnecessarily
      return false;
    }
    this.markDirty();
    return true;
  }

  markDirty(): void {
    if (this.disposed) return;
    this.dirty = true;
    this.onStatusChange("dirty");
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, this.debounceMs);
  }

  async flush(force = false): Promise<void> {
    if (this.disposed) return;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.api) return;
    if (!this.dirty && !force) return;

    if (this.isSaving) {
      this.pendingAfterSave = true;
      return;
    }

    this.isSaving = true;
    this.onStatusChange("saving");

    try {
      const elements = this.api.getSceneElements();
      const appState = this.api.getAppState();
      const files = this.api.getFiles();
      const savedFp = computeSceneContentFingerprint(elements, files);
      this.dirty = false;
      await this.onSaveCallback({ elements, appState, files });
      this.cleanFingerprint = savedFp;
      if (!this.disposed) {
        this.onStatusChange(this.dirty ? "dirty" : "saved");
      }
    } catch (err) {
      this.dirty = true;
      console.error("[ExcaliNote] Save failed:", err);
      this.onSaveError?.(err);
      if (!this.disposed) {
        this.onStatusChange("error");
      }
    } finally {
      this.isSaving = false;
      if (this.pendingAfterSave && !this.disposed) {
        this.pendingAfterSave = false;
        void this.flush();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.api = null;
  }
}
