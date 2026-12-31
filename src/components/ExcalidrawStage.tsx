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

    const onApiReadyRef = useRef(onApiReady);
    onApiReadyRef.current = onApiReady;
    const onSceneChangeRef = useRef(onSceneChange);
    onSceneChangeRef.current = onSceneChange;
    const onEditableDoubleTapRef = useRef(onEditableElementDoubleTap);
    onEditableDoubleTapRef.current = onEditableElementDoubleTap;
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

        // Sync back if Excalidraw internally flipped away from an active native tool
        const exTool = appState.activeTool?.type;
        if (api && exTool) {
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

    // Targeted double-click / double-tap interception ONLY for ExcaliNote editable elements
    // (text, latex, graph), preventing Excalidraw's native Image Crop & wysiwyg collisions.
    useEffect(() => {
      const stageEl = stageRef.current;
      if (!stageEl) return;

      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      let lastTapId: string | null = null;

      const handleDblClickCapture = (e: MouseEvent) => {
        if (isInteractiveUiTarget(e.target)) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;
        if (tool !== "select" && tool !== "text" && tool !== "latex") {
          return;
        }
        const hit = findTopEditableAtClient(stageEl, api, e.clientX, e.clientY);
        if (!hit) return;
        e.preventDefault();
        e.stopPropagation();
        onEditableDoubleTapRef.current(hit, e.clientX, e.clientY);
      };

      const handleTouchStartCapture = (e: TouchEvent) => {
        if (e.touches.length !== 1) {
          lastTapTime = 0;
          lastTapId = null;
          return;
        }
        if (isInteractiveUiTarget(e.target)) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;
        if (tool !== "select" && tool !== "text" && tool !== "latex") {
          return;
        }
        const touch = e.touches[0];
        const hit = findTopEditableAtClient(
          stageEl,
          api,
          touch.clientX,
          touch.clientY
        );
        if (!hit) {
          lastTapTime = 0;
          lastTapId = null;
          return;
        }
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
      };

      const handlePointerDownTapCapture = (e: PointerEvent) => {
        if (e.pointerType !== "pen") return;
        if (isInteractiveUiTarget(e.target)) return;
        const api = apiRef.current;
        if (!api) return;
        const tool = activeToolRef.current;
        if (tool !== "select" && tool !== "text" && tool !== "latex") {
          return;
        }
        const hit = findTopEditableAtClient(stageEl, api, e.clientX, e.clientY);
        if (!hit) {
          lastTapTime = 0;
          lastTapId = null;
          return;
        }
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
      };

      stageEl.addEventListener("dblclick", handleDblClickCapture, { capture: true });
      stageEl.addEventListener("pointerdown", handlePointerDownTapCapture, {
        capture: true,
      });
      stageEl.addEventListener("touchstart", handleTouchStartCapture, {
        capture: true,
        passive: false,
      });

      return () => {
        stageEl.removeEventListener("dblclick", handleDblClickCapture, {
          capture: true,
        });
        stageEl.removeEventListener("pointerdown", handlePointerDownTapCapture, {
          capture: true,
        });
        stageEl.removeEventListener("touchstart", handleTouchStartCapture, {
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
