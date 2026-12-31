import React, { useCallback, useEffect, useRef } from "react";
import { CaptureUpdateAction, Excalidraw } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  LibraryItems,
  Zoom,
} from "@excalidraw/excalidraw/types";
import { parseCustomData } from "../core/customData";
import { isInteractiveUiTarget } from "../core/inputUtils";
import type { PrimaryToolId } from "../core/toolTypes";
import type { ViewportStore } from "../hooks/useViewportStore";

// Hoisted module constant so Excalidraw's React.memo equality check never sees a fresh object.
export const EXCALIDRAW_UI_OPTIONS = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: true,
    export: false,
    loadScene: false,
    saveAsImage: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
  tools: {
    image: true,
  },
} as const;

const EXCALIDRAW_CUSTOM_MANAGED_TOOLS: ReadonlySet<PrimaryToolId> = new Set([
  "lasso",
  "laser",
  "fill",
  "text",
  "latex",
  "line",
  "circle",
  "triangle",
  "rectangle",
  "polygon",
  "node-edit",
  "trim",
  "dim-length",
  "dim-angle",
]);

export interface ExcalidrawStageProps {
  stageRef: React.RefObject<HTMLDivElement>;
  initialData: ExcalidrawInitialDataState;
  excalidrawTheme: "light" | "dark";
  stylusOnly: boolean;
  activeTool: PrimaryToolId;
  viewportStore: ViewportStore;
  onApiReady: (api: ExcalidrawImperativeAPI) => void;
  onSceneChange: (
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles
  ) => void;
  onPointerDownCapture?: (
    activeTool: AppState["activeTool"],
    pointerDownState: unknown
  ) => void;
  onEditableElementDoubleTap: (
    el: ExcalidrawElement,
    clientX: number,
    clientY: number
  ) => void;
  onEmptyPageDoubleTap?: (clientX: number, clientY: number) => boolean | void;
  isBlockingPopover?: () => boolean;
  onExternalToolSync?: (tool: PrimaryToolId) => void;
  onLibraryChange?: (items: LibraryItems) => void;
  children?: React.ReactNode;
}

function pointHitsRotatedElement(
  el: ExcalidrawElement,
  sx: number,
  sy: number,
  pad = 8
): boolean {
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const angle = el.angle ?? 0;
  let lx = sx;
  let ly = sy;
  if (angle !== 0) {
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const dx = sx - cx;
    const dy = sy - cy;
    lx = cx + dx * cos - dy * sin;
    ly = cy + dx * sin + dy * cos;
  }
  return (
    lx >= el.x - pad &&
    lx <= el.x + el.width + pad &&
    ly >= el.y - pad &&
    ly <= el.y + el.height + pad
  );
}

function isExcaliNoteEditable(el: ExcalidrawElement): boolean {
  if (el.isDeleted || el.locked) return false;
  const custom = parseCustomData(el.customData);
  if (custom?.kind === "latex" || custom?.kind === "graph") {
    return true;
  }
  if (custom?.kind === "dimension-length" || custom?.kind === "dimension-angle") {
    return false;
  }
  if (el.type === "text" && custom?.kind !== "page-frame" && !el.containerId) {
    return true;
  }
  return false;
}

function findTopEditableAtClient(
  stageEl: HTMLElement,
  api: ExcalidrawImperativeAPI,
  clientX: number,
  clientY: number
): ExcalidrawElement | null {
  const rect = stageEl.getBoundingClientRect();
  const st = api.getAppState();
  const zoom = st.zoom?.value || 1;
  const sx = (clientX - rect.left) / zoom - st.scrollX;
  const sy = (clientY - rect.top) / zoom - st.scrollY;
  const els = api.getSceneElements();
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    if (isExcaliNoteEditable(el) && pointHitsRotatedElement(el, sx, sy, 8)) {
      return el;
    }
  }
  return null;
}

function isRecentStationaryTapDot(
  el: ExcalidrawElement,
  sx: number,
  sy: number,
  now: number,
  maxAgeMs = 600
): boolean {
  if (el.isDeleted || el.type !== "freedraw") return false;
  if (el.points.length > 3 || el.width > 8 || el.height > 8) return false;
  if (now - (el.updated ?? 0) > maxAgeMs) return false;
  return Math.hypot(el.x + el.width / 2 - sx, el.y + el.height / 2 - sy) <= 24;
}

function pointHitsAnyContentElement(
  stageEl: HTMLElement,
  api: ExcalidrawImperativeAPI,
  clientX: number,
  clientY: number,
  ignoreRecentTapDot = false
): boolean {
  const rect = stageEl.getBoundingClientRect();
  const st = api.getAppState();
  const zoom = st.zoom?.value || 1;
  const sx = (clientX - rect.left) / zoom - st.scrollX;
  const sy = (clientY - rect.top) / zoom - st.scrollY;
  const now = Date.now();
  const els = api.getSceneElements();
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    if (el.isDeleted) continue;
    const custom = parseCustomData(el.customData);
    if (custom?.kind === "page-frame") continue;
    if (ignoreRecentTapDot && isRecentStationaryTapDot(el, sx, sy, now, 650)) {
      continue;
    }
    if (
      (el.type === "rectangle" || el.type === "diamond" || el.type === "ellipse") &&
      el.backgroundColor === "transparent"
    ) {
      // Unfilled shape: treat only its perimeter (+/-10px) as non-empty so inner empty area fits on double-tap
      if (!pointHitsRotatedElement(el, sx, sy, 10)) continue;
      if (pointHitsRotatedElement(el, sx, sy, -12)) continue;
      return true;
    }
    if (pointHitsRotatedElement(el, sx, sy, 8)) {
      return true;
    }
  }
  return false;
}

export const ExcalidrawStage: React.FC<ExcalidrawStageProps> = React.memo(
  ({
    stageRef,
    initialData,
    excalidrawTheme,
    stylusOnly,
    activeTool,
    viewportStore,
    onApiReady,
    onSceneChange,
    onEditableElementDoubleTap,
    onEmptyPageDoubleTap,
    isBlockingPopover,
    onExternalToolSync,
    onLibraryChange,
    children,
  }) => {
    const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
    const stylusOnlyRef = useRef(stylusOnly);
    stylusOnlyRef.current = stylusOnly;
    const activeToolRef = useRef(activeTool);
    activeToolRef.current = activeTool;
    const syncingPenModeRef = useRef(false);
    const prevExToolRef = useRef<string | null>(null);

    const onApiReadyRef = useRef(onApiReady);
    onApiReadyRef.current = onApiReady;
    const onSceneChangeRef = useRef(onSceneChange);
    onSceneChangeRef.current = onSceneChange;
    const onEditableDoubleTapRef = useRef(onEditableElementDoubleTap);
    onEditableDoubleTapRef.current = onEditableElementDoubleTap;
    const onEmptyPageDoubleTapRef = useRef(onEmptyPageDoubleTap);
    onEmptyPageDoubleTapRef.current = onEmptyPageDoubleTap;
    const isBlockingPopoverRef = useRef(isBlockingPopover);
    isBlockingPopoverRef.current = isBlockingPopover;
    const onExternalToolSyncRef = useRef(onExternalToolSync);
    onExternalToolSyncRef.current = onExternalToolSync;
    const onLibraryChangeRef = useRef(onLibraryChange);
    onLibraryChangeRef.current = onLibraryChange;

    const handleLibraryChange = useCallback((items: LibraryItems) => {
      onLibraryChangeRef.current?.(items);
    }, []);

    const renderTopRightUI = useCallback(() => null, []);

    const handleExcalidrawAPI = useCallback(
      (api: ExcalidrawImperativeAPI) => {
        apiRef.current = api;
        const st = api.getAppState();
        viewportStore.setViewport(st.scrollX, st.scrollY, st.zoom.value);
        if (st.penMode !== stylusOnlyRef.current) {
          syncingPenModeRef.current = true;
          api.updateScene({
            appState: { penMode: stylusOnlyRef.current },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          syncingPenModeRef.current = false;
        }
        onApiReadyRef.current(api);
      },
      [viewportStore]
    );

    const handleChange = useCallback(
      (
        elements: readonly ExcalidrawElement[],
        appState: AppState,
        files: BinaryFiles
      ) => {
        viewportStore.setViewport(
          appState.scrollX,
          appState.scrollY,
          appState.zoom.value
        );

        const api = apiRef.current;
        if (api && !syncingPenModeRef.current) {
          const desiredPenMode = stylusOnlyRef.current;
          if (appState.penMode !== desiredPenMode) {
            // Excalidraw auto-enables penMode on first stylus event (`index.js:27434`).
            // Keep Excalidraw's penMode synchronized with ExcaliNote's Stylus Only toggle.
            syncingPenModeRef.current = true;
            queueMicrotask(() => {
              const liveApi = apiRef.current;
              if (liveApi && liveApi.getAppState().penMode !== stylusOnlyRef.current) {
                liveApi.updateScene({
                  appState: { penMode: stylusOnlyRef.current },
                  captureUpdate: CaptureUpdateAction.NEVER,
                });
              }
              syncingPenModeRef.current = false;
            });
          }
        }

        // Sync back ONLY when Excalidraw's activeTool type actually changes
        const exTool = appState.activeTool?.type ?? null;
        if (api && exTool && exTool !== prevExToolRef.current && !appState.shouldCacheIgnoreZoom) {
          prevExToolRef.current = exTool;
          queueMicrotask(() => {
            const current = activeToolRef.current;
            if (
              EXCALIDRAW_CUSTOM_MANAGED_TOOLS.has(current) ||
              current === "eraser"
            ) {
              return;
            }
            if (exTool === "hand" && current !== "hand") {
              onExternalToolSyncRef.current?.("hand");
            } else if (
              exTool === "selection" &&
              (current === "ex-rectangle" ||
                current === "diamond" ||
                current === "ellipse" ||
                current === "arrow" ||
                current === "frame")
            ) {
              onExternalToolSyncRef.current?.("select");
            } else if (exTool === "rectangle" && current !== "ex-rectangle") {
              onExternalToolSyncRef.current?.("ex-rectangle");
            } else if (exTool === "diamond" && current !== "diamond") {
              onExternalToolSyncRef.current?.("diamond");
            } else if (exTool === "ellipse" && current !== "ellipse") {
              onExternalToolSyncRef.current?.("ellipse");
            } else if (exTool === "arrow" && current !== "arrow") {
              onExternalToolSyncRef.current?.("arrow");
            } else if (exTool === "frame" && current !== "frame") {
              onExternalToolSyncRef.current?.("frame");
            } else if (
              exTool === "freedraw" &&
              current !== "pen" &&
              current !== "highlighter"
            ) {
              onExternalToolSyncRef.current?.("pen");
            }
          });
        }

        onSceneChangeRef.current(elements, appState, files);
      },
      [viewportStore]
    );

    const handleScrollChange = useCallback(
      (scrollX: number, scrollY: number, zoom: Zoom) => {
        viewportStore.setViewport(scrollX, scrollY, zoom.value);
      },
      [viewportStore]
    );

    // Sync Stylus Only changes immediately into Excalidraw's native penMode
    useEffect(() => {
      const api = apiRef.current;
      if (!api) return;
      if (api.getAppState().penMode !== stylusOnly) {
        syncingPenModeRef.current = true;
        api.updateScene({
          appState: { penMode: stylusOnly },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        syncingPenModeRef.current = false;
      }
    }, [stylusOnly]);

    // Targeted double-click / double-tap interception:
    // 1. Editable elements (text, latex, graph) open their ExcaliNote editors.
    // 2. Empty space inside a Page Mode page fits that page to the viewport cleanly.
    useEffect(() => {
      const stageEl = stageRef.current;
      if (!stageEl) return;

      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      let lastTapId: string | null = null;

      let activeTouchStart: {
        id: number;
        x: number;
        y: number;
        time: number;
        cancelled: boolean;
      } | null = null;
      let lastEmptyTouchTap: { time: number; x: number; y: number } | null = null;
      let lastEmptyPenTap: { time: number; x: number; y: number } | null = null;
      let dotCleanupTimer: number | null = null;

      const isEmptyFitToolAllowed = (tool: PrimaryToolId, isTouch: boolean): boolean => {
        if (tool === "select" || tool === "hand") return true;
        if (isTouch) {
          return tool === "pen" || tool === "highlighter" || tool === "eraser";
        }
        return false;
      };

      const removeRecentStationaryTouchDot = (
        api: ExcalidrawImperativeAPI,
        clientX: number,
        clientY: number
      ) => {
        const rect = stageEl.getBoundingClientRect();
        const st = api.getAppState();
        const zoom = st.zoom?.value || 1;
        const sx = (clientX - rect.left) / zoom - st.scrollX;
        const sy = (clientY - rect.top) / zoom - st.scrollY;
        const now = Date.now();
        let removed = false;
        const cleaned = api.getSceneElementsIncludingDeleted().map((el) => {
          if (isRecentStationaryTapDot(el, sx, sy, now, 700)) {
            removed = true;
            return {
              ...el,
              isDeleted: true,
              version: (el.version ?? 1) + 1,
              updated: now,
            };
          }
          return el;
        });
        if (removed) {
          api.updateScene({
            elements: cleaned,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      };

      const handleDblClickCapture = (e: MouseEvent) => {
        if (isInteractiveUiTarget(e.target)) return;
        if (isBlockingPopoverRef.current?.()) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;
        if (tool === "select" || tool === "text" || tool === "latex") {
          const hit = findTopEditableAtClient(stageEl, api, e.clientX, e.clientY);
          if (hit) {
            e.preventDefault();
            e.stopPropagation();
            onEditableDoubleTapRef.current(hit, e.clientX, e.clientY);
            return;
          }
        }
        if (
          (tool === "select" ||
            tool === "hand" ||
            tool === "pen" ||
            tool === "highlighter" ||
            tool === "eraser") &&
          !pointHitsAnyContentElement(stageEl, api, e.clientX, e.clientY, true)
        ) {
          if (onEmptyPageDoubleTapRef.current?.(e.clientX, e.clientY)) {
            removeRecentStationaryTouchDot(api, e.clientX, e.clientY);
            queueMicrotask(() => removeRecentStationaryTouchDot(api, e.clientX, e.clientY));
            e.preventDefault();
            e.stopPropagation();
          }
        }
      };

      const handleTouchStartCapture = (e: TouchEvent) => {
        if (e.touches.length !== 1) {
          lastTapTime = 0;
          lastTapId = null;
          if (activeTouchStart) activeTouchStart.cancelled = true;
          lastEmptyTouchTap = null;
          return;
        }
        if (isInteractiveUiTarget(e.target)) return;
        if (isBlockingPopoverRef.current?.()) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;
        const touch = e.touches[0];

        if (tool === "select" || tool === "text" || tool === "latex") {
          const hit = findTopEditableAtClient(
            stageEl,
            api,
            touch.clientX,
            touch.clientY
          );
          if (hit) {
            activeTouchStart = null;
            lastEmptyTouchTap = null;
            const now = Date.now();
            if (
              lastTapId === hit.id &&
              now - lastTapTime <= 340 &&
              Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) <= 28
            ) {
              e.preventDefault();
              e.stopPropagation();
              lastTapTime = 0;
              lastTapId = null;
              onEditableDoubleTapRef.current(hit, touch.clientX, touch.clientY);
              return;
            }
            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
            lastTapId = hit.id;
            return;
          }
        }

        lastTapTime = 0;
        lastTapId = null;

        if (isEmptyFitToolAllowed(tool, true)) {
          activeTouchStart = {
            id: touch.identifier,
            x: touch.clientX,
            y: touch.clientY,
            time: Date.now(),
            cancelled: false,
          };
        } else {
          activeTouchStart = null;
          lastEmptyTouchTap = null;
        }
      };

      const handleTouchMoveCancel = (e: TouchEvent) => {
        if (!activeTouchStart || activeTouchStart.cancelled) return;
        if (e.touches.length !== 1) {
          activeTouchStart.cancelled = true;
          return;
        }
        const t = e.touches[0];
        if (Math.hypot(t.clientX - activeTouchStart.x, t.clientY - activeTouchStart.y) > 18) {
          activeTouchStart.cancelled = true;
        }
      };

      const handleTouchEndCapture = (e: TouchEvent) => {
        const start = activeTouchStart;
        activeTouchStart = null;
        if (!start || start.cancelled || e.changedTouches.length !== 1) {
          return;
        }
        const t = e.changedTouches[0];
        const now = Date.now();
        if (
          now - start.time > 230 ||
          Math.hypot(t.clientX - start.x, t.clientY - start.y) > 18
        ) {
          lastEmptyTouchTap = null;
          return;
        }
        const api = apiRef.current;
        if (!api || isInteractiveUiTarget(e.target) || isBlockingPopoverRef.current?.()) {
          return;
        }
        if (pointHitsAnyContentElement(stageEl, api, t.clientX, t.clientY, Boolean(lastEmptyTouchTap))) {
          lastEmptyTouchTap = null;
          return;
        }
        if (
          lastEmptyTouchTap &&
          now - lastEmptyTouchTap.time <= 350 &&
          Math.hypot(t.clientX - lastEmptyTouchTap.x, t.clientY - lastEmptyTouchTap.y) <= 28
        ) {
          lastEmptyTouchTap = null;
          if (!stylusOnlyRef.current) {
            const clientX = t.clientX;
            const clientY = t.clientY;
            removeRecentStationaryTouchDot(api, clientX, clientY);
            queueMicrotask(() => removeRecentStationaryTouchDot(api, clientX, clientY));
            if (dotCleanupTimer !== null) window.clearTimeout(dotCleanupTimer);
            dotCleanupTimer = window.setTimeout(() => {
              dotCleanupTimer = null;
              const liveApi = apiRef.current;
              if (liveApi) removeRecentStationaryTouchDot(liveApi, clientX, clientY);
            }, 50);
          }
          if (onEmptyPageDoubleTapRef.current?.(t.clientX, t.clientY)) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        lastEmptyTouchTap = { time: now, x: t.clientX, y: t.clientY };
      };

      const handlePointerDownTapCapture = (e: PointerEvent) => {
        if (e.pointerType !== "pen") return;
        if (isInteractiveUiTarget(e.target)) return;
        if (isBlockingPopoverRef.current?.()) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;

        if (tool === "select" || tool === "text" || tool === "latex") {
          const hit = findTopEditableAtClient(stageEl, api, e.clientX, e.clientY);
          if (hit) {
            lastEmptyPenTap = null;
            const now = Date.now();
            if (
              lastTapId === hit.id &&
              now - lastTapTime <= 340 &&
              Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) <= 24
            ) {
              e.preventDefault();
              e.stopPropagation();
              lastTapTime = 0;
              lastTapId = null;
              onEditableDoubleTapRef.current(hit, e.clientX, e.clientY);
              return;
            }
            lastTapTime = now;
            lastTapX = e.clientX;
            lastTapY = e.clientY;
            lastTapId = hit.id;
            return;
          }
        }

        lastTapTime = 0;
        lastTapId = null;

        if (
          isEmptyFitToolAllowed(tool, false) &&
          !pointHitsAnyContentElement(stageEl, api, e.clientX, e.clientY)
        ) {
          const now = Date.now();
          if (
            lastEmptyPenTap &&
            now - lastEmptyPenTap.time <= 340 &&
            Math.hypot(e.clientX - lastEmptyPenTap.x, e.clientY - lastEmptyPenTap.y) <= 24
          ) {
            lastEmptyPenTap = null;
            if (onEmptyPageDoubleTapRef.current?.(e.clientX, e.clientY)) {
              e.preventDefault();
              e.stopPropagation();
            }
            return;
          }
          lastEmptyPenTap = { time: now, x: e.clientX, y: e.clientY };
        } else {
          lastEmptyPenTap = null;
        }
      };

      stageEl.addEventListener("dblclick", handleDblClickCapture, { capture: true });
      stageEl.addEventListener("pointerdown", handlePointerDownTapCapture, {
        capture: true,
      });
      stageEl.addEventListener("touchstart", handleTouchStartCapture, {
        capture: true,
        passive: false,
      });
      stageEl.addEventListener("touchmove", handleTouchMoveCancel, {
        capture: true,
        passive: true,
      });
      stageEl.addEventListener("touchend", handleTouchEndCapture, {
        capture: true,
        passive: false,
      });

      return () => {
        if (dotCleanupTimer !== null) {
          window.clearTimeout(dotCleanupTimer);
          dotCleanupTimer = null;
        }
        stageEl.removeEventListener("dblclick", handleDblClickCapture, {
          capture: true,
        });
        stageEl.removeEventListener("pointerdown", handlePointerDownTapCapture, {
          capture: true,
        });
        stageEl.removeEventListener("touchstart", handleTouchStartCapture, {
          capture: true,
        });
        stageEl.removeEventListener("touchmove", handleTouchMoveCancel, {
          capture: true,
        });
        stageEl.removeEventListener("touchend", handleTouchEndCapture, {
          capture: true,
        });
      };
    }, [stageRef]);

    return (
      <div className="en-stage" ref={stageRef}>
        <div className="en-excalidraw-wrap">
          <Excalidraw
            excalidrawAPI={handleExcalidrawAPI}
            initialData={initialData}
            theme={excalidrawTheme}
            onChange={handleChange}
            onScrollChange={handleScrollChange}
            onLibraryChange={handleLibraryChange}
            renderTopRightUI={renderTopRightUI}
            UIOptions={EXCALIDRAW_UI_OPTIONS}
            detectScroll={false}
            handleKeyboardGlobally={false}
          />
        </div>
        {children}
      </div>
    );
  }
);
ExcalidrawStage.displayName = "ExcalidrawStage";
