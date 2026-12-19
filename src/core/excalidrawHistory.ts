import { isApplePlatform } from "./inputUtils";

export { isApplePlatform };

export interface ExcalidrawHistoryFlags {
  canUndo: boolean;
  canRedo: boolean;
}

function findButton(
  rootEl: HTMLElement | null,
  testId: "button-undo" | "button-redo"
): HTMLButtonElement | null {
  if (!rootEl) return null;
  const matches = rootEl.querySelectorAll<HTMLButtonElement>(
    `[data-testid="${testId}"]`
  );
  if (matches.length === 0) return null;
  for (let i = 0; i < matches.length; i++) {
    const btn = matches[i];
    if (!btn.disabled) return btn;
  }
  return matches[0];
}

/**
 * Read undo/redo availability directly from Excalidraw's mounted history buttons.
 * Because `.undo-redo-buttons` and `.App-bottom-bar` stay mounted (visually tucked
 * offscreen), Excalidraw updates their `disabled` attribute directly from
 * `history.onHistoryChangedEmitter` on both desktop and mobile viewports.
 */
export function readExcalidrawHistoryFlags(
  rootEl: HTMLElement | null
): ExcalidrawHistoryFlags {
  const undoBtn = findButton(rootEl, "button-undo");
  const redoBtn = findButton(rootEl, "button-redo");
  return {
    canUndo: Boolean(undoBtn && !undoBtn.disabled),
    canRedo: Boolean(redoBtn && !redoBtn.disabled),
  };
}

/**
 * Dispatch an Undo or Redo command through Excalidraw's single authoritative history stack.
 * Prefers Excalidraw's ActionManager button (`.undo-redo-buttons` / `.App-bottom-bar`),
 * falling back to dispatching Ctrl/Cmd+Z / Shift+Z on `.excalidraw-container`.
 */
export function triggerExcalidrawUndoRedo(
  direction: "undo" | "redo",
  rootEl: HTMLElement | null
): boolean {
  if (!rootEl) return false;
  const testId = direction === "undo" ? "button-undo" : "button-redo";
  const btn = findButton(rootEl, testId);
  if (btn) {
    if (btn.disabled) {
      return false;
    }
    btn.click();
    return true;
  }

  const target =
    rootEl.querySelector<HTMLElement>(".excalidraw-container") ??
    rootEl.querySelector<HTMLElement>(".excalidraw") ??
    rootEl;
  const isApple = isApplePlatform();
  const isRedo = direction === "redo";
  const ev = new KeyboardEvent("keydown", {
    key: isRedo && !isApple ? "Z" : "z",
    code: "KeyZ",
    ctrlKey: !isApple,
    metaKey: isApple,
    shiftKey: isRedo,
    bubbles: true,
    cancelable: true,
  });
  return target.dispatchEvent(ev);
}

/**
 * Observe Excalidraw's mounted undo/redo buttons so React toolbar disabled states
 * stay synchronized with native history stack changes.
 */
export function observeExcalidrawHistory(
  rootEl: HTMLElement | null,
  onFlagsChange: (flags: ExcalidrawHistoryFlags) => void
): () => void {
  if (!rootEl || typeof MutationObserver === "undefined") {
    return () => {};
  }

  let lastUndo = false;
  let lastRedo = false;
  const emit = () => {
    const next = readExcalidrawHistoryFlags(rootEl);
    if (next.canUndo !== lastUndo || next.canRedo !== lastRedo) {
      lastUndo = next.canUndo;
      lastRedo = next.canRedo;
      onFlagsChange(next);
    }
  };

  emit();

  const observer = new MutationObserver(() => {
    emit();
  });
  observer.observe(rootEl, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });

  return () => observer.disconnect();
}
