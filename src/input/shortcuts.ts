import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";

export interface ShortcutHandlers {
  getApi: () => ExcalidrawImperativeAPI | null;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
  onEscape: () => void;
  onAdjustPenWidth: (delta: number) => void;
  onCyclePenPreset: (dir: 1 | -1) => void;
  onTempHandStart: () => void;
  onTempHandEnd: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

export function attachExcaliNoteShortcuts(
  rootEl: HTMLElement,
  stageEl: HTMLElement,
  handlers: ShortcutHandlers
): () => void {
  let spaceHeld = false;
  let zHeld = false;
  let altDragging = false;
  let ctrlDragging = false;
  let zDragging = false;
  let dragLastX = 0;
  let dragLastY = 0;
  let ctrlDragAccum = 0;

  // Allow rootEl to receive keyboard events when focused
  if (!rootEl.hasAttribute("tabindex")) {
    rootEl.tabIndex = -1;
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) return;
    if (!rootEl.contains(document.activeElement) && document.activeElement !== rootEl) {
      return;
    }

    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        handlers.onRedo();
      } else {
        handlers.onUndo();
      }
      return;
    }

    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      e.stopPropagation();
      handlers.onRedo();
      return;
    }

    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      handlers.onDeleteSelected();
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      handlers.onEscape();
      return;
    }

    if (e.code === "Space" && !e.repeat) {
      e.preventDefault();
      spaceHeld = true;
      handlers.onTempHandStart();
      return;
    }

    if (e.key.toLowerCase() === "z" && !mod && !e.altKey && !e.repeat) {
      zHeld = true;
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "Space" && spaceHeld) {
      spaceHeld = false;
      handlers.onTempHandEnd();
    }
    if (e.key.toLowerCase() === "z") {
      zHeld = false;
      zDragging = false;
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    // Ensure rootEl gets keyboard focus on canvas interaction
    if (!isEditableTarget(e.target)) {
      rootEl.focus({ preventScroll: true });
    }

    if (e.altKey && e.button === 0) {
      altDragging = true;
      dragLastY = e.clientY;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.button === 0 && !e.shiftKey) {
      ctrlDragging = true;
      dragLastX = e.clientX;
      ctrlDragAccum = 0;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (zHeld && e.button === 0) {
      zDragging = true;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (altDragging) {
      const dy = dragLastY - e.clientY;
      dragLastY = e.clientY;
      if (Math.abs(dy) >= 2) {
        handlers.onAdjustPenWidth(dy * 0.08);
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (ctrlDragging) {
      const dx = e.clientX - dragLastX;
      dragLastX = e.clientX;
      ctrlDragAccum += dx;
      if (Math.abs(ctrlDragAccum) >= 36) {
        handlers.onCyclePenPreset(ctrlDragAccum > 0 ? 1 : -1);
        ctrlDragAccum = 0;
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (zDragging) {
      const dy = dragLastY - e.clientY;
      dragLastY = e.clientY;
      const api = handlers.getApi();
      if (api && Math.abs(dy) > 0) {
        const rect = stageEl.getBoundingClientRect();
        const st = api.getAppState();
        const oldZoom = st.zoom.value;
        const factor = Math.exp(dy * 0.008);
        const nextZoom = Math.max(0.1, Math.min(8, oldZoom * factor));
        const vx = dragLastX - rect.left;
        const vy = e.clientY - rect.top;
        const sceneX = vx / oldZoom - st.scrollX;
        const sceneY = vy / oldZoom - st.scrollY;
        api.updateScene({
          appState: {
            zoom: { value: nextZoom as AppState["zoom"]["value"] },
            scrollX: vx / nextZoom - sceneX,
            scrollY: vy / nextZoom - sceneY,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPointerUp = () => {
    altDragging = false;
    ctrlDragging = false;
    zDragging = false;
  };

  const handleWheelShortcut = (e: WheelEvent): boolean => {
    if (e.altKey) {
      const dir = e.deltaY < 0 ? 0.5 : -0.5;
      handlers.onAdjustPenWidth(dir);
      return true;
    }
    if (e.ctrlKey || e.metaKey) {
      // Allow Z+wheel or Ctrl+drag; wait: Ctrl+wheel is standard browser/Excalidraw pinch-zoom!
      // Only cycle presets on Ctrl+Shift+wheel or horizontal Ctrl+wheel if Z is not held
      if (e.shiftKey) {
        handlers.onCyclePenPreset(e.deltaY > 0 ? 1 : -1);
        return true;
      }
      return false;
    }
    if (zHeld) {
      const api = handlers.getApi();
      if (!api) return false;
      const rect = stageEl.getBoundingClientRect();
      const st = api.getAppState();
      const oldZoom = st.zoom.value;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.1, Math.min(8, oldZoom * factor));
      const vx = e.clientX - rect.left;
      const vy = e.clientY - rect.top;
      const sceneX = vx / oldZoom - st.scrollX;
      const sceneY = vy / oldZoom - st.scrollY;
      api.updateScene({
        appState: {
          zoom: { value: nextZoom as AppState["zoom"]["value"] },
          scrollX: vx / nextZoom - sceneX,
          scrollY: vy / nextZoom - sceneY,
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      return true;
    }
    return false;
  };

  rootEl.addEventListener("keydown", onKeyDown);
  rootEl.addEventListener("keyup", onKeyUp);
  stageEl.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);

  // Store wheel handler on stageEl symbol or return combined cleanup
  (stageEl as unknown as { __enWheelShortcut?: (e: WheelEvent) => boolean }).__enWheelShortcut =
    handleWheelShortcut;

  return () => {
    rootEl.removeEventListener("keydown", onKeyDown);
    rootEl.removeEventListener("keyup", onKeyUp);
    stageEl.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    delete (stageEl as unknown as { __enWheelShortcut?: (e: WheelEvent) => boolean })
      .__enWheelShortcut;
  };
}
