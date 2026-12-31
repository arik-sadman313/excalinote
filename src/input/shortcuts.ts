import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { isEditableTarget, isInteractiveUiTarget } from "../core/inputUtils";
import type { PrimaryToolId } from "../core/toolTypes";

export interface ShortcutHandlers {
  getApi: () => ExcalidrawImperativeAPI | null;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
  onEscape: () => void;
  onSelectTool?: (tool: PrimaryToolId) => void;
  onSelectPenPreset?: (index: number) => void;
  onAdjustPenWidth: (delta: number) => void;
  onCyclePenPreset: (dir: 1 | -1) => void;
  onTempHandStart: () => void;
  onTempHandEnd: () => void;
  hasOpenOverlay?: () => boolean;
}

const SINGLE_KEY_TOOL_MAP: Record<string, PrimaryToolId> = {
  v: "select",
  h: "hand",
  p: "pen",
  r: "ex-rectangle",
  d: "diamond",
  o: "ellipse",
  a: "arrow",
  f: "frame",
  l: "lasso",
  e: "eraser",
  t: "text",
};

const PEN_NUMBER_KEYS: Record<string, number> = {
  "1": 0,
  "2": 1,
  "3": 2,
};

// Keys that Excalidraw uses internally for tool switching when container has focus;
// route known ExcaliNote + Excalidraw diagramming keys through React so toolbar highlights stay synced.
const EXCALIDRAW_TOOL_KEYS = new Set([
  "v",
  "h",
  "p",
  "r",
  "d",
  "o",
  "a",
  "l",
  "e",
  "t",
  "f",
  "k",
  "1",
  "2",
  "3",
]);

/**
 * Attach keyboard + modifier shortcuts scoped safely around Excalidraw's canvas stage.
 * - Never steals focus away from `.excalidraw-container` so native Ctrl/Cmd+C/X/V & arrows work.
 * - Never intercepts wheel scrolling or Ctrl/Cmd+wheel zoom (Excalidraw handles both natively).
 * - Cleans up Alt/Ctrl drags and temporary Space-hand cleanly on pointercancel and window blur.
 */
export function attachShortcuts(
  _rootEl: HTMLElement,
  stageEl: HTMLElement,
  handlers: ShortcutHandlers
): () => void {
  let spaceHeld = false;
  let altDragging = false;
  let ctrlDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragBaseX = 0;
  let dragBaseY = 0;
  let prevX = 0;
  let prevY = 0;

  const resetAllModifiers = () => {
    altDragging = false;
    ctrlDragging = false;
    if (spaceHeld) {
      spaceHeld = false;
      handlers.onTempHandEnd();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) {
      return;
    }

    if (e.key === "Escape") {
      handlers.onEscape();
      return;
    }

    if (handlers.hasOpenOverlay?.()) {
      return;
    }

    if (e.key === " " && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (!spaceHeld) {
        spaceHeld = true;
        handlers.onTempHandStart();
      }
      return;
    }

    if ((e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const api = handlers.getApi();
      const selectedIds = api?.getAppState().selectedElementIds ?? {};
      if (Object.values(selectedIds).some(Boolean)) {
        e.preventDefault();
        e.stopPropagation();
        handlers.onDeleteSelected();
      }
      return;
    }

    // Intercept bare single-key tool shortcuts before Excalidraw switches tools behind React.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
      const lower = e.key.toLowerCase();
      if (EXCALIDRAW_TOOL_KEYS.has(lower)) {
        e.preventDefault();
        e.stopPropagation();
        const presetIdx = PEN_NUMBER_KEYS[lower];
        if (presetIdx !== undefined && handlers.onSelectPenPreset) {
          handlers.onSelectPenPreset(presetIdx);
          return;
        }
        const mapped = SINGLE_KEY_TOOL_MAP[lower];
        if (mapped) {
          handlers.onSelectTool?.(mapped);
        }
      }
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === " " && spaceHeld) {
      spaceHeld = false;
      handlers.onTempHandEnd();
    }
  };

  const onPointerDownCapture = (e: PointerEvent) => {
    if (isInteractiveUiTarget(e.target)) return;

    if (e.altKey && e.button === 0 && !e.ctrlKey && !e.metaKey) {
      altDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.button === 0 && !e.altKey) {
      const rect = stageEl.getBoundingClientRect();
      ctrlDragging = true;
      dragStartX = e.clientX - rect.left;
      dragStartY = e.clientY - rect.top;
      dragBaseX = dragStartX;
      dragBaseY = dragStartY;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (altDragging) {
      const api = handlers.getApi();
      if (api) {
        const st = api.getAppState();
        const zoom = st.zoom?.value || 1;
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        api.updateScene({
          appState: {
            scrollX: st.scrollX + dx / zoom,
            scrollY: st.scrollY + dy / zoom,
            shouldCacheIgnoreZoom: true,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      return;
    }

    if (ctrlDragging) {
      const rect = stageEl.getBoundingClientRect();
      dragBaseX = e.clientX - rect.left;
      dragBaseY = e.clientY - rect.top;
    }
  };

  const finishDrag = () => {
    if (altDragging) {
      altDragging = false;
      const api = handlers.getApi();
      if (api?.getAppState().shouldCacheIgnoreZoom) {
        api.updateScene({
          appState: { shouldCacheIgnoreZoom: false },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
    }

    if (ctrlDragging) {
      ctrlDragging = false;
      const api = handlers.getApi();
      if (api) {
        const st = api.getAppState();
        const zoom = st.zoom?.value || 1;
        const x1 = (Math.min(dragStartX, dragBaseX) / zoom) - st.scrollX;
        const y1 = (Math.min(dragStartY, dragBaseY) / zoom) - st.scrollY;
        const x2 = (Math.max(dragStartX, dragBaseX) / zoom) - st.scrollX;
        const y2 = (Math.max(dragStartY, dragBaseY) / zoom) - st.scrollY;
        if (Math.abs(x2 - x1) > 4 || Math.abs(y2 - y1) > 4) {
          const selectedElementIds: Record<string, true> = {};
          for (const el of api.getSceneElements()) {
            if (
              el.x + el.width >= x1 &&
              el.x <= x2 &&
              el.y + el.height >= y1 &&
              el.y <= y2
            ) {
              selectedElementIds[el.id] = true;
            }
          }
          api.updateScene({
            appState: { selectedElementIds },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      }
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (isInteractiveUiTarget(e.target)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      handlers.onAdjustPenWidth(e.deltaY < 0 ? 0.4 : -0.4);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      handlers.onCyclePenPreset(e.deltaY < 0 ? -1 : 1);
    }
  };

  // Capture on window/stage without calling rootEl.focus() so Excalidraw keeps focus.
  stageEl.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("keyup", onKeyUp);
  stageEl.addEventListener("pointerdown", onPointerDownCapture, { capture: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", resetAllModifiers);
  stageEl.addEventListener("wheel", onWheel, { passive: false, capture: true });
  window.addEventListener("blur", resetAllModifiers);

  return () => {
    stageEl.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("keyup", onKeyUp);
    stageEl.removeEventListener("pointerdown", onPointerDownCapture, { capture: true });
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", finishDrag);
    window.removeEventListener("pointercancel", resetAllModifiers);
    stageEl.removeEventListener("wheel", onWheel, { capture: true });
    window.removeEventListener("blur", resetAllModifiers);
    resetAllModifiers();
  };
}
