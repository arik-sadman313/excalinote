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

export class SceneStore {
  private api: ExcalidrawImperativeAPI | null = null;
  private dirty = false;
  private saveTimer: number | null = null;
  private onSaveCallback: (snapshot: SceneSnapshot) => Promise<void>;
  private onStatusChange: (status: SaveStatus) => void;
  private debounceMs: number;
  private isSaving = false;
  private pendingAfterSave = false;
  private disposed = false;

  constructor(
    onSave: (snapshot: SceneSnapshot) => Promise<void>,
    onStatusChange: (status: SaveStatus) => void,
    debounceMs = 1200
  ) {
    this.onSaveCallback = onSave;
    this.onStatusChange = onStatusChange;
    this.debounceMs = debounceMs;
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
      this.dirty = false;
      await this.onSaveCallback({ elements, appState, files });
      if (!this.disposed) {
        this.onStatusChange(this.dirty ? "dirty" : "saved");
      }
    } catch {
      this.dirty = true;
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
