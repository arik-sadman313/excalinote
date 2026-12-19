import { getSceneVersion } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/**
 * Deterministic bounded scene-element undo/redo stack used as a fallback
 * when Excalidraw's desktop toolbar DOM (.undo-button-container) is absent
 * or synthetic key events are ignored on narrow mobile WebViews.
 */
export class SceneHistoryStack {
  private undoStack: Array<readonly ExcalidrawElement[]> = [];
  private redoStack: Array<readonly ExcalidrawElement[]> = [];
  private currentSnapshot: readonly ExcalidrawElement[];
  private maxEntries: number;
  private inFlight = false;

  constructor(initialElements: readonly ExcalidrawElement[], maxEntries = 50) {
    this.currentSnapshot = initialElements.map((e) => ({ ...e }));
    this.maxEntries = maxEntries;
  }

  private static signature(els: readonly ExcalidrawElement[]): string {
    return `${getSceneVersion(els)}:${els
      .map((e) => `${e.id}:${e.version}:${e.versionNonce}:${e.isDeleted ? 1 : 0}`)
      .join("|")}`;
  }

  isBusy(): boolean {
    return this.inFlight;
  }

  setBusy(busy: boolean): void {
    this.inFlight = busy;
  }

  record(nextElements: readonly ExcalidrawElement[]): boolean {
    const nextSig = SceneHistoryStack.signature(nextElements);
    const curSig = SceneHistoryStack.signature(this.currentSnapshot);
    if (nextSig === curSig) return false;

    this.undoStack.push(this.currentSnapshot);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.currentSnapshot = nextElements.map((e) => ({ ...e }));
    this.redoStack = [];
    return true;
  }

  syncExternal(elements: readonly ExcalidrawElement[]): void {
    this.currentSnapshot = elements.map((e) => ({ ...e }));
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): readonly ExcalidrawElement[] | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(this.currentSnapshot);
    this.currentSnapshot = prev;
    return prev.map((e) => ({ ...e }));
  }

  redo(): readonly ExcalidrawElement[] | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(this.currentSnapshot);
    this.currentSnapshot = next;
    return next.map((e) => ({ ...e }));
  }
}

export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || "") ||
    /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent || "")
  );
}

function waitOneFrameOrTick(delayMs = 20): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = setTimeout(done, delayMs);
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        clearTimeout(timer);
        setTimeout(done, 0);
      });
    }
  });
}

/**
 * Dispatch Undo or Redo reliably without depending on `.undo-button-container` DOM.
 * Waits one frame/microtask for React-batched Excalidraw `onChange` updates before
 * invoking `SceneHistoryStack` fallback, preventing double-undo races and guarding
 * against re-entrant rapid tap spam.
 */
export async function triggerExcaliNoteUndoRedo(params: {
  direction: "undo" | "redo";
  rootEl: HTMLElement | null;
  getElements: () => readonly ExcalidrawElement[];
  applyElements: (els: readonly ExcalidrawElement[]) => void;
  historyStack: SceneHistoryStack;
  settleWaitMs?: number;
}): Promise<{ executed: boolean; handledBy: "native" | "fallback" | "none" }> {
  const {
    direction,
    rootEl,
    getElements,
    applyElements,
    historyStack,
    settleWaitMs = 20,
  } = params;

  if (historyStack.isBusy()) {
    return { executed: false, handledBy: "none" };
  }
  historyStack.setBusy(true);

  try {
    const beforeEls = getElements();
    const beforeSig = `${getSceneVersion(beforeEls)}:${beforeEls
      .map((e) => `${e.id}:${e.version}:${e.versionNonce}`)
      .join("|")}`;

    // 1. Dispatch focused Ctrl/Cmd+Z keyboard event directly to Excalidraw container
    const exContainer =
      (rootEl?.querySelector(".excalidraw-container") as HTMLElement | null) ??
      (rootEl?.querySelector(".excalidraw") as HTMLElement | null);

    if (exContainer) {
      const apple = isApplePlatform();
      exContainer.focus({ preventScroll: true });
      exContainer.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          code: "KeyZ",
          ctrlKey: !apple,
          metaKey: apple,
          shiftKey: direction === "redo",
          bubbles: true,
          cancelable: true,
        })
      );
    }

    // 2. Yield microtask + rAF/tick so React-batched Excalidraw onChange can flush
    await Promise.resolve();
    await waitOneFrameOrTick(settleWaitMs);

    const afterNative = getElements();
    const afterSig = `${getSceneVersion(afterNative)}:${afterNative
      .map((e) => `${e.id}:${e.version}:${e.versionNonce}`)
      .join("|")}`;

    if (afterSig !== beforeSig) {
      historyStack.syncExternal(afterNative);
      return { executed: true, handledBy: "native" };
    }

    // 3. Deterministic fallback when native handler ignored synthetic event
    const restored = direction === "undo" ? historyStack.undo() : historyStack.redo();
    if (restored) {
      applyElements(restored);
      return { executed: true, handledBy: "fallback" };
    }

    return { executed: false, handledBy: "none" };
  } finally {
    historyStack.setBusy(false);
  }
}
