import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToBlob,
  exportToSvg,
} from "@excalidraw/excalidraw";
import { Eraser, Minimize2, Pen, PenTool, Undo2 } from "lucide-react";
import type {
  ExcalidrawElement,
  FontFamilyValues,
} from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  DataURL,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  LibraryItems,
} from "@excalidraw/excalidraw/types";
import type { App as ObsidianApp, TFile } from "obsidian";
import type { LocalAssetLoader } from "../core/assetLoader";
import type { VaultAssetManager } from "../core/assetManager";
import { parseCustomData, type GraphCustomData } from "../core/customData";
import {
  observeExcalidrawHistory,
  readExcalidrawHistoryFlags,
  triggerExcalidrawUndoRedo,
} from "../core/excalidrawHistory";
import type { ExcaliNoteDocument } from "../core/fileFormat";
import type { OpenPopoverKind } from "../core/popoverState";
import type { SceneSnapshot } from "../core/sceneStore";
import { getExcalidrawCanvasConfig, resolveTheme, type ExcaliNoteThemeId } from "../core/themes";
import type {
  CompassState,
  OverlayStateSnapshot,
  PrimaryToolId,
  RulerState,
} from "../core/toolTypes";
import { viewportToScene } from "../core/coordTransform";
import { useCoreWritingController } from "../hooks/useCoreWritingController";
import { useNotePersistence } from "../hooks/useNotePersistence";
import { usePageDeck } from "../hooks/usePageDeck";
import { useViewportStore } from "../hooks/useViewportStore";
import { attachInputRouter } from "../input/inputRouter";
import { attachShortcuts } from "../input/shortcuts";
import { CadToolsModule } from "../modules/cad/CadToolsModule";
import { CAD_TOOLS, useCadController } from "../modules/cad/useCadController";
import type { ExcaliNoteSettings, PenPreset } from "../settings";
import { buildCompassArcElement } from "../tools/compassController";
import { recomputeDimensionsForScene } from "../tools/dimensionTools";
import { renderGraphToSvgDataUrl } from "../tools/graphTool";
import { renderLatexToImageDataUrl } from "../tools/latexTool";
import {
  constrainElementsToPages,
  findPageIndexAtPoint,
  syncPaperFrames,
} from "../tools/pageManager";
import { isInteractiveUiTarget } from "../core/inputUtils";
import { mapTipStyleToExcalidraw } from "../tools/strokeStabilizer";
import type { LiveDocumentSnapshot } from "../views/ExcaliNoteView";
import { CanvasScrollbars } from "./CanvasScrollbars";
import { EraserPopover } from "./EraserPopover";
import { ExcalidrawStage } from "./ExcalidrawStage";
import { ExportPopover } from "./ExportPopover";
import { FileDrawer } from "./FileDrawer";
import { FillPopover } from "./FillPopover";
import { GraphModal } from "./GraphModal";
import { LatexPopover } from "./LatexPopover";
import { NotePageSettingsModal } from "./NotePageSettingsModal";
import { OverlayCanvas } from "./OverlayCanvas";
import { PageStrip } from "./PageStrip";
import { PenPopover } from "./PenPopover";
import { PrimaryToolbar } from "./PrimaryToolbar";
import {
  computeElementsSceneBounds,
  rotateElementsAroundCommonCenter,
  SelectionBar,
} from "./SelectionBar";
import { TextEditorPopover } from "./TextEditorPopover";
import { ThemePopover } from "./ThemePopover";
import { ZoomControl } from "./ZoomControl";

export interface ExcaliNoteShellProps {
  obsidianApp: ObsidianApp;
  file: TFile | null;
  initialDoc: ExcaliNoteDocument;
  initialBinaryFiles: BinaryFiles;
  settings: ExcaliNoteSettings;
  assetLoader: LocalAssetLoader;
  assetManager: VaultAssetManager;
  onUpdateSettings: (patch: Partial<ExcaliNoteSettings>) => Promise<void>;
  onSaveDocument: (
    snapshot: SceneSnapshot,
    docMeta: ExcaliNoteDocument["metadata"],
    pageConfig: ExcaliNoteDocument["pageConfig"]
  ) => Promise<void>;
  onOpenNoteFile: (file: TFile) => void;
  onCreateNewNote: (folderPath?: string) => void;
  onImportExcalidraw: (file: TFile) => void;
  onRegisterFlush: (flushFn: () => Promise<void>) => void;
  onRegisterLiveSnapshot?: (getter: (() => LiveDocumentSnapshot | null) | null) => void;
  onToggleFocusChrome?: (active: boolean) => void;
}

function createInitialOverlayState(): OverlayStateSnapshot {
  return {
    eraserScreenPos: null,
    eraserRadiusPx: 20,
    laserTrail: [],
    lassoPoints: [],
    snapIndicator: null,
    ruler: {
      active: false,
      x: 120,
      y: 180,
      angleDeg: 0,
      lengthPx: 300,
      angleLocked: false,
      lengthLocked: false,
    },
    compass: {
      active: false,
      cx: 320,
      cy: 260,
      radiusPx: 140,
      radiusLocked: false,
      sweepAngleRad: 0,
      isSweeping: false,
      startSweepRad: 0,
    },
    rulerDrawLengthCm: null,
    angleDimStage: null,
    trimPreviewPoints: null,
    activeNodeHandles: [],
    nodeMarqueeBox: null,
    regionFillActive: false,
  };
}

const LIBRARY_STORAGE_KEY = "excalinote-library-v1";

function loadSavedLibraryItems(): LibraryItems {
  try {
    const raw =
      typeof window !== "undefined"
        ? window.localStorage?.getItem(LIBRARY_STORAGE_KEY)
        : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LibraryItems) : [];
  } catch {
    return [];
  }
}

function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function computeElementsRevisionKey(elements: readonly ExcalidrawElement[]): string {
  let hash = elements.length;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    hash = (hash * 31 + (el.version ?? 0) + (el.isDeleted ? 97 : 0)) | 0;
  }
  return `${elements.length}:${hash}`;
}

export const ExcaliNoteShell: React.FC<ExcaliNoteShellProps> = ({
  obsidianApp,
  file,
  initialDoc,
  initialBinaryFiles,
  settings,
  assetLoader,
  assetManager,
  onUpdateSettings,
  onSaveDocument,
  onOpenNoteFile,
  onCreateNewNote,
  onImportExcalidraw,
  onRegisterFlush,
  onRegisterLiveSnapshot,
  onToggleFocusChrome,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const invalidateOverlayRef = useRef<() => void>(() => {});
  const overlayStateRef = useRef<OverlayStateSnapshot>(createInitialOverlayState());
  const isHydratingRef = useRef(true);
  const needsInitSyncRef = useRef(true);
  const prevElementsRef = useRef<readonly ExcalidrawElement[] | null>(null);
  const wasInteractingElementsRef = useRef(false);
  const prevElementsKeyRef = useRef("");
  const prevSelectedKeyRef = useRef("");
  const tempHandPrevToolRef = useRef<PrimaryToolId | null>(null);

  const [themeId, setThemeId] = useState<ExcaliNoteThemeId>(
    initialDoc.metadata.theme ?? settings.theme
  );
  const [activeTool, setActiveTool] = useState<PrimaryToolId>("pen");
  const activeToolRef = useRef<PrimaryToolId>("pen");
  activeToolRef.current = activeTool;
  const prevNonEraserToolRef = useRef<PrimaryToolId>("pen");

  const [openPopover, setOpenPopover] = useState<OpenPopoverKind>("none");
  const openPopoverRef = useRef<OpenPopoverKind>("none");
  openPopoverRef.current = openPopover;

  const [geometryOpen, setGeometryOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [gridEnabled, setGridEnabled] = useState(() =>
    Boolean(initialDoc.appState?.gridModeEnabled)
  );
  const [objectsSnapEnabled, setObjectsSnapEnabled] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 900, height: 650 });
  const [rootSize, setRootSize] = useState({ width: 1080, height: 800 });

  const [penPresets, setPenPresets] = useState<PenPreset[]>(settings.penPresets);
  const [activePenIndex, setActivePenIndex] = useState<number>(
    Math.min(settings.activePenIndex, Math.max(0, settings.penPresets.length - 1))
  );
  const [eraserMode, setEraserMode] = useState(settings.eraserMode);
  const [eraserRadius, setEraserRadius] = useState(settings.eraserRadius);
  const [fillColor, setFillColor] = useState(settings.fillColor);
  const [fillOpacity, setFillOpacity] = useState(settings.fillOpacity);
  const [stylusOnly, setStylusOnly] = useState(settings.stylusOnly);
  const [pressureEnabled, setPressureEnabled] = useState(settings.pressureSensitivity);
  const [magneticSnap, setMagneticSnap] = useState(settings.magneticSnap);
  const [polygonSides, setPolygonSides] = useState(5);
  const [rulerState, setRulerState] = useState<RulerState>(
    () => overlayStateRef.current.ruler
  );
  const [compassState, setCompassState] = useState<CompassState>(
    () => overlayStateRef.current.compass
  );

  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [sceneElements, setSceneElements] = useState<readonly ExcalidrawElement[]>(
    initialDoc.elements
  );
  const [selectedIdsKey, setSelectedIdsKey] = useState("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [textEditorState, setTextEditorState] = useState<{
    editingElementId: string | null;
    sceneX: number;
    sceneY: number;
    screenX: number;
    screenY: number;
    initialText: string;
    initialFontSize: number;
    initialFontFamily: FontFamilyValues;
    initialColor: string;
  } | null>(null);

  const [latexEditorState, setLatexEditorState] = useState<{
    editingElementId: string | null;
    sceneX: number;
    sceneY: number;
    screenX: number;
    screenY: number;
    initialTex: string;
    initialColor: string;
    initialFontSize: number;
  } | null>(null);

  const [graphModalState, setGraphModalState] = useState<{
    editingElementId: string | null;
    initialData: GraphCustomData | null;
  } | null>(null);

  const cadBetaEnabled = Boolean(settings.cadBetaEnabled);
  const resolvedTheme = useMemo(() => resolveTheme(themeId), [themeId]);
  const canvasConfig = useMemo(() => getExcalidrawCanvasConfig(themeId), [themeId]);

  const showToast = useCallback((msg: string, durationMs = 2000) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const viewportStore = useViewportStore({
    scrollX: initialDoc.appState?.scrollX ?? 0,
    scrollY: initialDoc.appState?.scrollY ?? 0,
    zoom: initialDoc.appState?.zoom?.value ?? 1,
  });

  const persistence = useNotePersistence({
    initialDoc,
    apiRef,
    onSaveDocument,
    onRegisterFlush,
    onRegisterLiveSnapshot,
    onShowErrorToast: (msg) => showToast(msg, 3500),
  });

  const {
    docMeta,
    setDocMeta,
    docMetaRef,
    pageConfig,
    pageConfigRef,
    saveStatus,
    sceneStore,
    markCleanBaseline,
  } = persistence;

  const pageDeck = usePageDeck({
    apiRef,
    stageRef,
    assetLoader,
    assetManager,
    notePath: file?.path,
    pageConfig,
    setPageConfig: persistence.setPageConfig,
    pageConfigRef,
    docMetaRef,
    setDocMeta,
    isDarkTheme: resolvedTheme.isDark,
    viewportStore,
    showToast,
  });

  const cadController = useCadController({
    cadBetaEnabled,
    stageRef,
    apiRef,
    overlayStateRef,
    invalidateOverlay: () => invalidateOverlayRef.current(),
    activeTool,
    stylusOnly,
    magneticSnap,
    pxPerCm: settings.pxPerCm,
    polygonSides,
    penPresets,
    activePenIndex,
    rulerState,
    setRulerState,
    compassState,
    setCompassState,
    hasBlockingPopover: () => hasBlockingPopover(),
    onShowToast: showToast,
  });

  const activatePopover = useCallback((next: OpenPopoverKind) => {
    setOpenPopover(next);
    if (next !== "text") setTextEditorState(null);
    if (next !== "latex") setLatexEditorState(null);
  }, []);

  const isDesktopLayout = useCallback(() => {
    const w = rootRef.current?.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 1024);
    return w > 720;
  }, []);

  const hasBlockingPopover = useCallback(() => {
    const cur = openPopoverRef.current;
    if (cur === "none") return false;
    // Docked desktop FileDrawer must NOT block canvas drawing/clicking
    if (cur === "file-drawer" && isDesktopLayout()) return false;
    return true;
  }, [isDesktopLayout]);

  const dismissFloatingPopover = useCallback(() => {
    const cur = openPopoverRef.current;
    if (cur === "none") return;
    if (cur === "file-drawer" && isDesktopLayout()) return;
    activatePopover("none");
  }, [activatePopover, isDesktopLayout]);

  const closeAllPopovers = useCallback(() => {
    activatePopover("none");
  }, [activatePopover]);

  // Measure root & canvas stage + track iPadOS/mobile visualViewport & Desktop status-bar clearance
  useEffect(() => {
    const updateVisualViewport = () => {
      const rootEl = rootRef.current;
      if (!rootEl) return;
      const vv = window.visualViewport;
      const vvH = vv ? vv.height : window.innerHeight;
      const vvTop = vv ? vv.offsetTop : 0;
      const vvBottom = vvTop + vvH;
      rootEl.style.setProperty("--en-vv-height", `${Math.round(vvH)}px`);
      rootEl.style.setProperty("--en-vv-top", `${Math.round(vvTop)}px`);

      const rect = rootEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const visibleH = Math.max(
          160,
          Math.round(Math.min(rect.bottom, vvBottom) - Math.max(0, rect.top))
        );
        rootEl.style.setProperty("--en-root-vv-height", `${visibleH}px`);
        setRootSize((prev) =>
          prev.width === Math.round(rect.width) && prev.height === visibleH
            ? prev
            : { width: Math.round(rect.width), height: visibleH }
        );
      } else {
        rootEl.style.setProperty("--en-root-vv-height", `${Math.round(vvH)}px`);
      }

      let statusClearance = 0;
      const statusBar = document.querySelector<HTMLElement>(".status-bar");
      if (statusBar && rect.width > 0 && rect.height > 0) {
        const sr = statusBar.getBoundingClientRect();
        const overlaps =
          sr.width > 0 &&
          sr.height > 0 &&
          sr.left < rect.right + 4 &&
          sr.right > rect.right - 260 &&
          sr.top < rect.bottom &&
          sr.bottom > rect.bottom - 72;
        if (overlaps) {
          statusClearance = Math.ceil(Math.max(0, rect.bottom - sr.top) + 6);
        }
      }
      rootEl.style.setProperty("--en-statusbar-clearance", `${statusClearance}px`);
    };
    updateVisualViewport();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateVisualViewport);
    vv?.addEventListener("scroll", updateVisualViewport);
    window.addEventListener("resize", updateVisualViewport);

    const observers: ResizeObserver[] = [];
    if (typeof ResizeObserver !== "undefined") {
      if (stageRef.current) {
        const ro = new ResizeObserver((entries) => {
          const r = entries[0]?.contentRect;
          if (r && r.width > 0 && r.height > 0) {
            setStageSize({ width: Math.round(r.width), height: Math.round(r.height) });
          }
          updateVisualViewport();
        });
        ro.observe(stageRef.current);
        observers.push(ro);
      }
      if (rootRef.current) {
        const ro = new ResizeObserver(() => {
          updateVisualViewport();
        });
        ro.observe(rootRef.current);
        observers.push(ro);
      }
    }

    const layoutRef = obsidianApp?.workspace?.on?.("layout-change", updateVisualViewport);

    return () => {
      vv?.removeEventListener("resize", updateVisualViewport);
      vv?.removeEventListener("scroll", updateVisualViewport);
      window.removeEventListener("resize", updateVisualViewport);
      for (const ro of observers) ro.disconnect();
      if (layoutRef) obsidianApp?.workspace?.offref?.(layoutRef);
    };
  }, [obsidianApp]);

  const toRootCoords = useCallback((clientX: number, clientY: number) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  const applyPenPresetToExcalidraw = useCallback(
    (preset: PenPreset, apiOverride?: ExcalidrawImperativeAPI | null) => {
      const api = apiOverride ?? apiRef.current;
      if (!api) return;
      const mapped = mapTipStyleToExcalidraw(preset.tipStyle, pressureEnabled);
      api.setActiveTool({ type: "freedraw" });
      api.updateScene({
        appState: {
          currentItemStrokeColor: preset.color,
          currentItemStrokeWidth: Math.max(
            0.5,
            preset.width * mapped.strokeWidthMultiplier
          ),
          currentItemOpacity: preset.opacity,
          currentItemRoughness: mapped.roughness,
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [pressureEnabled]
  );

  const handleSelectTool = useCallback(
    (tool: PrimaryToolId, isAlreadyActive = false) => {
      const api = apiRef.current;
      if (tool !== "eraser") {
        prevNonEraserToolRef.current = tool;
      }

      if (tool === "eraser" && isAlreadyActive) {
        activatePopover(openPopoverRef.current === "eraser" ? "none" : "eraser");
        return;
      }
      if (tool === "fill" && isAlreadyActive) {
        activatePopover(openPopoverRef.current === "fill" ? "none" : "fill");
        return;
      }

      setActiveTool(tool);
      if (!isAlreadyActive && openPopoverRef.current !== "file-drawer") {
        activatePopover("none");
      }

      if (!api) return;

      if (tool === "select") {
        api.setActiveTool({ type: "selection" });
      } else if (tool === "hand") {
        api.setActiveTool({ type: "hand" });
      } else if (tool === "pen") {
        applyPenPresetToExcalidraw(penPresets[activePenIndex] ?? penPresets[0]);
      } else if (tool === "highlighter") {
        api.setActiveTool({ type: "freedraw" });
        api.updateScene({
          appState: {
            currentItemStrokeColor: settings.highlighterColor,
            currentItemStrokeWidth: settings.highlighterWidth,
            currentItemOpacity: settings.highlighterOpacity,
            currentItemRoughness: 0,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      } else if (tool === "ex-rectangle") {
        api.setActiveTool({ type: "rectangle" });
      } else if (tool === "diamond") {
        api.setActiveTool({ type: "diamond" });
      } else if (tool === "ellipse") {
        api.setActiveTool({ type: "ellipse" });
      } else if (tool === "arrow") {
        api.setActiveTool({ type: "arrow" });
      } else if (tool === "frame") {
        api.setActiveTool({ type: "frame" });
      } else {
        api.setActiveTool({ type: "selection" });
      }

      if (cadBetaEnabled && CAD_TOOLS.has(tool)) {
        cadController.rebuildSnapAndNodes(api.getSceneElements(), tool);
      } else {
        overlayStateRef.current.activeNodeHandles = [];
        invalidateOverlayRef.current();
      }
    },
    [
      activatePopover,
      activePenIndex,
      applyPenPresetToExcalidraw,
      cadBetaEnabled,
      cadController,
      penPresets,
      settings.highlighterColor,
      settings.highlighterOpacity,
      settings.highlighterWidth,
    ]
  );

  const handleSelectPenPreset = useCallback(
    (index: number) => {
      const wasActivePen = activeToolRef.current === "pen" && activePenIndex === index;
      setActivePenIndex(index);
      setActiveTool("pen");
      prevNonEraserToolRef.current = "pen";
      const preset = penPresets[index] ?? penPresets[0];
      applyPenPresetToExcalidraw(preset);
      void onUpdateSettings({ activePenIndex: index });
      if (wasActivePen) {
        activatePopover(openPopoverRef.current === "pen" ? "none" : "pen");
      } else if (openPopoverRef.current !== "file-drawer") {
        activatePopover("none");
      }
    },
    [activatePopover, activePenIndex, applyPenPresetToExcalidraw, onUpdateSettings, penPresets]
  );

  const handleUpdatePenPreset = useCallback(
    (updated: PenPreset) => {
      const next = penPresets.map((p, idx) => (idx === activePenIndex ? updated : p));
      setPenPresets(next);
      if (activeToolRef.current === "pen") {
        applyPenPresetToExcalidraw(updated);
      }
      void onUpdateSettings({ penPresets: next });
    },
    [activePenIndex, applyPenPresetToExcalidraw, onUpdateSettings, penPresets]
  );

  const handleUndo = useCallback(() => {
    triggerExcalidrawUndoRedo("undo", rootRef.current);
  }, []);

  const handleRedo = useCallback(() => {
    triggerExcalidrawUndoRedo("redo", rootRef.current);
  }, []);

  const handleDeleteSelected = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const selected = api.getAppState().selectedElementIds;
    const ids = new Set(Object.keys(selected).filter((id) => selected[id]));
    if (ids.size === 0) return;

    const nextEls = api.getSceneElementsIncludingDeleted().map((el) => {
      if (!ids.has(el.id) || el.locked) return el;
      const custom = parseCustomData(el.customData);
      if (custom?.kind === "page-frame") return el;
      return {
        ...el,
        isDeleted: true,
        version: (el.version ?? 1) + 1,
        versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
        updated: Date.now(),
      };
    });
    const finalEls = cadBetaEnabled
      ? recomputeDimensionsForScene(nextEls, settings.pxPerCm)
      : nextEls;
    api.updateScene({
      elements: finalEls,
      appState: { selectedElementIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, [cadBetaEnabled, settings.pxPerCm]);

  const handleApiReady = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;
      sceneStore.attachAPI(api);
      isHydratingRef.current = true;
      needsInitSyncRef.current = true;

      const flags = readExcalidrawHistoryFlags(rootRef.current);
      setCanUndo(flags.canUndo);
      setCanRedo(flags.canRedo);
    },
    [sceneStore]
  );

  const handleSceneChange = useCallback(
    (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles
    ) => {
      // Excalidraw's constructor calls excalidrawAPI(api) BEFORE initializeScene() finishes in componentDidMount.
      // Finish post-mount sync (pen preset, page frames, clean baseline) once isLoading transitions to false.
      if (needsInitSyncRef.current && !appState.isLoading) {
        needsInitSyncRef.current = false;
        const api = apiRef.current;
        if (api) {
          const preset = penPresets[activePenIndex] ?? penPresets[0];
          applyPenPresetToExcalidraw(preset, api);

          let baselineElements: readonly ExcalidrawElement[] = elements;
          if (pageConfigRef.current.mode === "page") {
            const synced = syncPaperFrames(
              api.getSceneElementsIncludingDeleted(),
              pageConfigRef.current,
              api,
              resolvedTheme.isDark
            );
            baselineElements = synced;
            api.updateScene({
              elements: synced,
              appState: {
                viewBackgroundColor: canvasConfig.viewBackgroundColor,
                theme: canvasConfig.excalidrawTheme,
              },
              captureUpdate: CaptureUpdateAction.NEVER,
            });
            setSceneElements([...synced]);
            void pageDeck.pdfDeckManager
              .ensureVisibleWindowHydrated(0, synced, api)
              .catch(() => {});
          }

          if (cadBetaEnabled) {
            cadController.rebuildSnapAndNodes(baselineElements);
          }

          if (pageConfigRef.current.mode === "page") {
            sceneStore.markCleanBaseline(baselineElements, api.getFiles());
          } else {
            markCleanBaseline();
          }
        }
        isHydratingRef.current = false;
        const flags = readExcalidrawHistoryFlags(rootRef.current);
        setCanUndo(flags.canUndo);
        setCanRedo(flags.canRedo);
        return;
      }

      const isInteractingWithElements = Boolean(
        appState.newElement ||
          appState.resizingElement ||
          appState.selectedElementsAreBeingDragged ||
          appState.isRotating ||
          appState.editingTextElement
      );
      const justFinishedInteraction =
        wasInteractingElementsRef.current && !isInteractingWithElements;
      wasInteractingElementsRef.current = isInteractingWithElements;

      const skipHeavyWorkForZoom =
        Boolean(appState.shouldCacheIgnoreZoom) &&
        elements === prevElementsRef.current &&
        !justFinishedInteraction;

      if (
        !skipHeavyWorkForZoom &&
        !isHydratingRef.current &&
        pageConfigRef.current.mode === "page" &&
        !isInteractingWithElements
      ) {
        const constrained = constrainElementsToPages(elements, pageConfigRef.current);
        if (constrained.changed) {
          apiRef.current?.updateScene({
            elements: constrained.elements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          return;
        }
      }

      prevElementsRef.current = elements;

      let elementsMutated = false;
      if (!skipHeavyWorkForZoom) {
        const nextKey = computeElementsRevisionKey(elements);
        if (nextKey !== prevElementsKeyRef.current) {
          prevElementsKeyRef.current = nextKey;
          elementsMutated = true;
          setSceneElements([...elements]);
          if (cadBetaEnabled) {
            cadController.rebuildSnapAndNodes(elements);
          }
          invalidateOverlayRef.current();
        }
      }

      const selIds = Object.keys(appState.selectedElementIds || {})
        .filter((id) => appState.selectedElementIds[id])
        .sort()
        .join(",");
      if (selIds !== prevSelectedKeyRef.current) {
        prevSelectedKeyRef.current = selIds;
        setSelectedIdsKey(selIds);
      }

      if (isHydratingRef.current) {
        return;
      }

      if (elementsMutated) {
        const flags = readExcalidrawHistoryFlags(rootRef.current);
        setCanUndo(flags.canUndo);
        setCanRedo(flags.canRedo);
        sceneStore.handleSceneContentChange(elements, files);
      }

      const nextGrid = Boolean(appState.gridModeEnabled);
      setGridEnabled((prev) => (prev === nextGrid ? prev : nextGrid));
      const nextSnap = Boolean(appState.objectsSnapModeEnabled);
      setObjectsSnapEnabled((prev) => (prev === nextSnap ? prev : nextSnap));
      const nextLibOpen = appState.openSidebar?.name === "default";
      setLibraryOpen((prev) => (prev === nextLibOpen ? prev : nextLibOpen));
    },
    [
      activePenIndex,
      applyPenPresetToExcalidraw,
      cadBetaEnabled,
      cadController,
      canvasConfig.excalidrawTheme,
      canvasConfig.viewBackgroundColor,
      pageConfigRef,
      pageDeck.pdfDeckManager,
      penPresets,
      resolvedTheme.isDark,
      sceneStore,
    ]
  );

  const handleEditableElementDoubleTap = useCallback(
    (el: ExcalidrawElement, clientX: number, clientY: number) => {
      const pos = toRootCoords(clientX, clientY);
      const custom = parseCustomData(el.customData);
      if (custom?.kind === "latex") {
        setLatexEditorState({
          editingElementId: el.id,
          sceneX: el.x,
          sceneY: el.y,
          screenX: pos.x,
          screenY: pos.y,
          initialTex: custom.tex,
          initialColor: custom.color,
          initialFontSize: custom.fontSize,
        });
        activatePopover("latex");
        return;
      }
      if (custom?.kind === "graph") {
        closeAllPopovers();
        setGraphModalState({ editingElementId: el.id, initialData: custom });
        return;
      }
      if (el.type === "text") {
        const textEl = el as ExcalidrawElement & {
          text: string;
          fontSize: number;
          fontFamily: FontFamilyValues;
        };
        setTextEditorState({
          editingElementId: el.id,
          sceneX: el.x,
          sceneY: el.y,
          screenX: pos.x,
          screenY: pos.y,
          initialText: textEl.text,
          initialFontSize: textEl.fontSize,
          initialFontFamily: textEl.fontFamily,
          initialColor: textEl.strokeColor,
        });
        activatePopover("text");
      }
    },
    [activatePopover, closeAllPopovers, toRootCoords]
  );

  useCoreWritingController({
    stageRef,
    apiRef,
    overlayStateRef,
    invalidateOverlay: () => invalidateOverlayRef.current(),
    state: {
      activeTool,
      stylusOnly,
      eraserMode,
      eraserRadius,
      fillColor,
      fillOpacity,
      pxPerCm: settings.pxPerCm,
      cadBetaEnabled,
    },
    hasBlockingPopover,
    onSelectTool: (tool) => handleSelectTool(tool),
    onOpenTextEditorAt: (sceneX, sceneY, clientX, clientY) => {
      const pos = toRootCoords(clientX, clientY);
      const preset = penPresets[activePenIndex] ?? penPresets[0];
      setTextEditorState({
        editingElementId: null,
        sceneX,
        sceneY,
        screenX: pos.x,
        screenY: pos.y,
        initialText: "",
        initialFontSize: 20,
        initialFontFamily: 1 as FontFamilyValues,
        initialColor: preset.color,
      });
      activatePopover("text");
    },
    onOpenLatexAt: (sceneX, sceneY, clientX, clientY) => {
      const pos = toRootCoords(clientX, clientY);
      const preset = penPresets[activePenIndex] ?? penPresets[0];
      setLatexEditorState({
        editingElementId: null,
        sceneX,
        sceneY,
        screenX: pos.x,
        screenY: pos.y,
        initialTex: "",
        initialColor: preset.color,
        initialFontSize: 24,
      });
      activatePopover("latex");
    },
    onShowToast: showToast,
  });

  // Attach thin inputRouter, shortcuts, and Excalidraw History observer
  const handleSelectToolRef = useRef(handleSelectTool);
  handleSelectToolRef.current = handleSelectTool;
  const handleSelectPenPresetRef = useRef(handleSelectPenPreset);
  handleSelectPenPresetRef.current = handleSelectPenPreset;
  const handleUpdatePenPresetRef = useRef(handleUpdatePenPreset);
  handleUpdatePenPresetRef.current = handleUpdatePenPreset;
  const handleDeleteSelectedRef = useRef(handleDeleteSelected);
  handleDeleteSelectedRef.current = handleDeleteSelected;
  const dismissFloatingPopoverRef = useRef(dismissFloatingPopover);
  dismissFloatingPopoverRef.current = dismissFloatingPopover;

  useEffect(() => {
    const rootEl = rootRef.current;
    const stageEl = stageRef.current;
    if (!rootEl || !stageEl) return;

    let lastPageMarginToastAt = 0;
    const PAGE_MODE_DRAWING_TOOLS = new Set<PrimaryToolId>([
      "pen",
      "highlighter",
      "fill",
      "text",
      "latex",
      "ex-rectangle",
      "diamond",
      "ellipse",
      "arrow",
      "frame",
      "line",
      "circle",
      "triangle",
      "rectangle",
      "polygon",
    ]);

    const onStagePageBoundsGuard = (e: PointerEvent) => {
      if (pageConfigRef.current.mode !== "page") return;
      if (isInteractiveUiTarget(e.target)) return;
      if (hasBlockingPopover()) return;
      // Never block touch (preserves 1-finger pan and 2-finger pinch-zoom everywhere)
      if (e.pointerType !== "pen" && e.pointerType !== "mouse") return;
      if (e.button !== 0 || (e.buttons & 32) !== 0) return;
      if (!PAGE_MODE_DRAWING_TOOLS.has(activeToolRef.current)) return;

      const api = apiRef.current;
      if (!api) return;
      const rect = stageEl.getBoundingClientRect();
      const st = api.getAppState();
      const zoom = st.zoom?.value || 1;
      const sceneX = (e.clientX - rect.left) / zoom - st.scrollX;
      const sceneY = (e.clientY - rect.top) / zoom - st.scrollY;
      if (findPageIndexAtPoint(sceneX, sceneY, pageConfigRef.current, 2) === -1) {
        e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - lastPageMarginToastAt > 2500) {
          lastPageMarginToastAt = now;
          showToast("Page Mode: write inside the page", 1400);
        }
      }
    };
    stageEl.addEventListener("pointerdown", onStagePageBoundsGuard, { capture: true });

    const cleanupHistory = observeExcalidrawHistory(rootEl, (flags) => {
      setCanUndo(flags.canUndo);
      setCanRedo(flags.canRedo);
    });

    const cleanupInput = attachInputRouter(stageEl, {
      getApi: () => apiRef.current,
      isStylusOnly: () => stylusOnly,
      touchPansInStylusOnly: () => settings.touchPansInStylusOnly,
      allowTwoFingerInStylusOnly: () => settings.allowTwoFingerPanInStylusOnly,
      hasBlockingPopover,
      onDismissPopover: () => dismissFloatingPopoverRef.current(),
      onUndo: () => triggerExcalidrawUndoRedo("undo", rootEl),
      onRedo: () => triggerExcalidrawUndoRedo("redo", rootEl),
      onBarrelToggleEraser: () => {
        if (activeToolRef.current === "eraser") {
          handleSelectToolRef.current(prevNonEraserToolRef.current || "pen");
        } else {
          handleSelectToolRef.current("eraser");
        }
      },
    });

    const cleanupShortcuts = attachShortcuts(rootEl, stageEl, {
      getApi: () => apiRef.current,
      onUndo: () => triggerExcalidrawUndoRedo("undo", rootEl),
      onRedo: () => triggerExcalidrawUndoRedo("redo", rootEl),
      onDeleteSelected: () => handleDeleteSelectedRef.current(),
      onEscape: () => {
        if (graphModalState) {
          setGraphModalState(null);
          return;
        }
        if (pageSettingsOpen) {
          setPageSettingsOpen(false);
          return;
        }
        dismissFloatingPopoverRef.current();
      },
      onSelectTool: (tool) => handleSelectToolRef.current(tool),
      onSelectPenPreset: (idx) => handleSelectPenPresetRef.current(idx),
      onAdjustPenWidth: (delta) => {
        const cur = penPresets[activePenIndex] ?? penPresets[0];
        const nextW = Math.max(0.5, Math.min(20, Number((cur.width + delta).toFixed(1))));
        handleUpdatePenPresetRef.current({ ...cur, width: nextW });
      },
      onCyclePenPreset: (dir) => {
        const nextIdx = (activePenIndex + dir + penPresets.length) % penPresets.length;
        handleSelectPenPresetRef.current(nextIdx);
      },
      onTempHandStart: () => {
        if (tempHandPrevToolRef.current === null && activeToolRef.current !== "hand") {
          tempHandPrevToolRef.current = activeToolRef.current;
          setActiveTool("hand");
          apiRef.current?.setActiveTool({ type: "hand" });
        }
      },
      onTempHandEnd: () => {
        const prev = tempHandPrevToolRef.current;
        tempHandPrevToolRef.current = null;
        if (prev) {
          handleSelectToolRef.current(prev);
        }
      },
      hasOpenOverlay: () =>
        hasBlockingPopover() || Boolean(graphModalState) || pageSettingsOpen,
    });

    return () => {
      stageEl.removeEventListener("pointerdown", onStagePageBoundsGuard, {
        capture: true,
      });
      cleanupHistory();
      cleanupInput();
      cleanupShortcuts();
    };
  }, [
    activePenIndex,
    graphModalState,
    hasBlockingPopover,
    pageSettingsOpen,
    penPresets,
    settings.allowTwoFingerPanInStylusOnly,
    settings.touchPansInStylusOnly,
    stylusOnly,
  ]);

  const handleSelectTheme = useCallback(
    (nextTheme: ExcaliNoteThemeId) => {
      setThemeId(nextTheme);
      setDocMeta((m) => ({ ...m, theme: nextTheme }));
      void onUpdateSettings({ theme: nextTheme });
      const resolved = resolveTheme(nextTheme);
      const cfg = getExcalidrawCanvasConfig(nextTheme);
      const api = apiRef.current;
      if (api) {
        const synced =
          pageConfigRef.current.mode === "page"
            ? syncPaperFrames(
                api.getSceneElementsIncludingDeleted(),
                pageConfigRef.current,
                api,
                resolved.isDark
              )
            : api.getSceneElementsIncludingDeleted();
        api.updateScene({
          elements: synced,
          appState: {
            viewBackgroundColor: cfg.viewBackgroundColor,
            theme: cfg.excalidrawTheme,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      activatePopover("none");
    },
    [activatePopover, onUpdateSettings, pageConfigRef, setDocMeta]
  );

  const handleCommitText = useCallback(
    (payload: {
      text: string;
      fontSize: number;
      fontFamily: FontFamilyValues;
      color: string;
    }) => {
      const api = apiRef.current;
      if (!api || !textEditorState) return;
      const existing = api.getSceneElementsIncludingDeleted();
      if (textEditorState.editingElementId) {
        const updated = existing.map((el) => {
          if (el.id !== textEditorState.editingElementId) return el;
          const [measured] = convertToExcalidrawElements([
            {
              type: "text",
              x: el.x,
              y: el.y,
              text: payload.text,
              fontSize: payload.fontSize,
              fontFamily: payload.fontFamily,
              strokeColor: payload.color,
            },
          ]);
          return {
            ...el,
            text: payload.text,
            originalText: payload.text,
            fontSize: payload.fontSize,
            fontFamily: payload.fontFamily,
            strokeColor: payload.color,
            width: measured.width,
            height: measured.height,
            version: (el.version ?? 1) + 1,
            versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
            updated: Date.now(),
          };
        });
        api.updateScene({
          elements: updated,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      } else {
        const created = convertToExcalidrawElements([
          {
            type: "text",
            x: textEditorState.sceneX,
            y: textEditorState.sceneY,
            text: payload.text,
            fontSize: payload.fontSize,
            fontFamily: payload.fontFamily,
            strokeColor: payload.color,
          },
        ]);
        api.updateScene({
          elements: [...existing, ...created],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }
      activatePopover("none");
      setActiveTool("select");
      api.setActiveTool({ type: "selection" });
      sceneStore.markDirty();
    },
    [activatePopover, sceneStore, textEditorState]
  );

  const handleCommitLatex = useCallback(
    async (payload: { tex: string; color: string; fontSize: number }) => {
      const api = apiRef.current;
      if (!api || !latexEditorState) return;
      try {
        const rendered = await renderLatexToImageDataUrl(
          payload.tex,
          payload.color,
          payload.fontSize,
          assetLoader
        );
        const fileId = `latex_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 7)}` as BinaryFileData["id"];
        api.addFiles([
          {
            id: fileId,
            mimeType: rendered.mimeType,
            dataURL: rendered.dataURL,
            created: Date.now(),
          },
        ]);

        const existing = api.getSceneElementsIncludingDeleted();
        if (latexEditorState.editingElementId) {
          const updated = existing.map((el) => {
            if (el.id !== latexEditorState.editingElementId) return el;
            return {
              ...el,
              fileId,
              width: rendered.width,
              height: rendered.height,
              customData: {
                kind: "latex",
                tex: payload.tex,
                color: payload.color,
                fontSize: payload.fontSize,
              },
              version: (el.version ?? 1) + 1,
              versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
              updated: Date.now(),
            };
          });
          api.updateScene({
            elements: updated,
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        } else {
          const created = convertToExcalidrawElements([
            {
              type: "image",
              x: latexEditorState.sceneX,
              y: latexEditorState.sceneY,
              width: rendered.width,
              height: rendered.height,
              fileId,
              status: "saved",
              customData: {
                kind: "latex",
                tex: payload.tex,
                color: payload.color,
                fontSize: payload.fontSize,
              },
            },
          ]);
          api.updateScene({
            elements: [...existing, ...created],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        }
        activatePopover("none");
        setActiveTool("select");
        api.setActiveTool({ type: "selection" });
        sceneStore.markDirty();
      } catch (err) {
        showToast(`LaTeX error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activatePopover, assetLoader, latexEditorState, sceneStore, showToast]
  );

  const handleCommitGraph = useCallback(
    (data: GraphCustomData) => {
      const api = apiRef.current;
      if (!api || !graphModalState) return;
      const rendered = renderGraphToSvgDataUrl(data, 480, 340);
      const fileId = `graph_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 7)}` as BinaryFileData["id"];
      api.addFiles([
        {
          id: fileId,
          mimeType: "image/svg+xml",
          dataURL: rendered.dataURL,
          created: Date.now(),
        },
      ]);

      const existing = api.getSceneElementsIncludingDeleted();
      if (graphModalState.editingElementId) {
        const updated = existing.map((el) => {
          if (el.id !== graphModalState.editingElementId) return el;
          return {
            ...el,
            fileId,
            customData: data,
            version: (el.version ?? 1) + 1,
            versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
            updated: Date.now(),
          };
        });
        api.updateScene({
          elements: updated,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      } else {
        const st = api.getAppState();
        const center = viewportToScene(
          { x: (st.width || 800) / 2, y: (st.height || 600) / 2 },
          { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
        );
        const created = convertToExcalidrawElements([
          {
            type: "image",
            x: center.x - rendered.width / 2,
            y: center.y - rendered.height / 2,
            width: rendered.width,
            height: rendered.height,
            fileId,
            status: "saved",
            customData: data,
          },
        ]);
        api.updateScene({
          elements: [...existing, ...created],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }
      setGraphModalState(null);
      setActiveTool("select");
      api.setActiveTool({ type: "selection" });
      sceneStore.markDirty();
    },
    [graphModalState, sceneStore]
  );

  const handleImageFilePicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = e.target.files?.[0];
      e.target.value = "";
      if (!picked || !apiRef.current) return;
      try {
        const buf = new Uint8Array(await picked.arrayBuffer());
        const mime = picked.type || "image/png";
        const saved = await assetManager.storeAttachmentBytes(
          buf,
          mime,
          file?.path ?? `${docMetaRef.current.title}.excalinote.md`,
          picked.name.replace(/\.[^.]+$/, "")
        );
        const img = new Image();
        img.src = saved.dataURL;
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
        const naturalW = img.naturalWidth || 320;
        const naturalH = img.naturalHeight || 240;
        const scale = Math.min(1, 480 / Math.max(naturalW, naturalH));
        const width = Math.round(naturalW * scale);
        const height = Math.round(naturalH * scale);

        const api = apiRef.current;
        const st = api.getAppState();
        const center = viewportToScene(
          { x: (st.width || 800) / 2, y: (st.height || 600) / 2 },
          { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
        );
        api.addFiles([
          {
            id: saved.fileId,
            mimeType: mime as BinaryFileData["mimeType"],
            dataURL: saved.dataURL as DataURL,
            created: Date.now(),
          },
        ]);
        const created = convertToExcalidrawElements([
          {
            type: "image",
            x: center.x - width / 2,
            y: center.y - height / 2,
            width,
            height,
            fileId: saved.fileId,
            status: "saved",
          },
        ]);
        api.updateScene({
          elements: [...api.getSceneElementsIncludingDeleted(), ...created],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      } catch (err) {
        showToast(`Image failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [assetManager, docMetaRef, file, showToast]
  );

  // Selected elements & common scene bounds (recomputed ONLY on selection or element change, never on pan/zoom)
  const selectedIdSet = useMemo(
    () => new Set(selectedIdsKey ? selectedIdsKey.split(",") : []),
    [selectedIdsKey]
  );

  const selectedElements = useMemo(() => {
    if (selectedIdSet.size === 0) return [];
    return sceneElements.filter((el) => !el.isDeleted && selectedIdSet.has(el.id));
  }, [sceneElements, selectedIdSet]);

  const selectionBoundsScene = useMemo(
    () => computeElementsSceneBounds(selectedElements),
    [selectedElements]
  );

  const updateSelectedElements = useCallback(
    (updater: (el: ExcalidrawElement) => ExcalidrawElement) => {
      const api = apiRef.current;
      if (!api || selectedIdSet.size === 0) return;
      const next = api.getSceneElementsIncludingDeleted().map((el) => {
        if (!selectedIdSet.has(el.id) || el.isDeleted) return el;
        const mod = updater(el);
        return {
          ...mod,
          version: (el.version ?? 1) + 1,
          versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
          updated: Date.now(),
        };
      });
      const finalEls = cadBetaEnabled
        ? recomputeDimensionsForScene(next, settings.pxPerCm)
        : next;
      api.updateScene({
        elements: finalEls,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [cadBetaEnabled, selectedIdSet, settings.pxPerCm]
  );

  const handleRotateSelected = useCallback(
    (deg: number) => {
      const api = apiRef.current;
      if (!api || selectedIdSet.size === 0) return;
      const rotated = rotateElementsAroundCommonCenter(
        api.getSceneElementsIncludingDeleted(),
        selectedIdSet,
        deg
      );
      const finalEls = cadBetaEnabled
        ? recomputeDimensionsForScene(rotated, settings.pxPerCm)
        : rotated;
      api.updateScene({
        elements: finalEls,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [cadBetaEnabled, selectedIdSet, settings.pxPerCm]
  );

  const handleDuplicateSelected = useCallback(() => {
    const api = apiRef.current;
    if (!api || selectedElements.length === 0) return;
    const newIds: Record<string, true> = {};
    const clones = selectedElements.map((el) => {
      const id = `dup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      newIds[id] = true;
      return {
        ...el,
        id,
        x: el.x + 24,
        y: el.y + 24,
        locked: false,
        seed: Math.floor(Math.random() * 2147483647),
        version: 1,
        versionNonce: Math.floor(Math.random() * 2147483647),
        updated: Date.now(),
      };
    });
    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...clones],
      appState: { selectedElementIds: newIds },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, [selectedElements]);

  const handleUnlockElement = useCallback((elementId: string) => {
    const api = apiRef.current;
    if (!api) return;
    const next = api.getSceneElementsIncludingDeleted().map((el) =>
      el.id === elementId ? { ...el, locked: false, updated: Date.now() } : el
    );
    api.updateScene({
      elements: next,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  // Zoom controls
  const handleSetZoomExact = useCallback((targetZoom: number) => {
    const api = apiRef.current;
    if (!api) return;
    const st = api.getAppState();
    const clamped = Math.max(0.1, Math.min(5, targetZoom));
    const cx = (st.width || 800) / 2;
    const cy = (st.height || 600) / 2;
    const sceneX = cx / st.zoom.value - st.scrollX;
    const sceneY = cy / st.zoom.value - st.scrollY;
    api.updateScene({
      appState: {
        zoom: { value: clamped as AppState["zoom"]["value"] },
        scrollX: cx / clamped - sceneX,
        scrollY: cy / clamped - sceneY,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const handleZoomBy = useCallback(
    (factor: number) => {
      const zoom = apiRef.current?.getAppState().zoom.value ?? viewportStore.getSnapshot().zoom;
      handleSetZoomExact(zoom * factor);
    },
    [handleSetZoomExact, viewportStore]
  );

  const handleFitToContent = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const els = api.getSceneElements().filter((el) => !el.isDeleted);
    if (els.length > 0) {
      api.scrollToContent(els, { fitToViewport: true, viewportZoomFactor: 0.9 });
    }
  }, []);

  const handleToggleInspector = useCallback(() => {
    setInspectorOpen((prev) => {
      const next = !prev;
      showToast(
        next
          ? "Properties panel ON (select an object or active shape/pen)"
          : "Properties panel OFF",
        1600
      );
      return next;
    });
  }, [showToast]);

  const handleToggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      if (next) {
        activatePopover("none");
        setGeometryOpen(false);
      }
      onToggleFocusChrome?.(next);
      return next;
    });
  }, [activatePopover, onToggleFocusChrome]);

  useEffect(() => {
    return () => {
      onToggleFocusChrome?.(false);
    };
  }, [onToggleFocusChrome]);

  const handleToggleLibrary = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    void api.toggleSidebar({ name: "default", tab: "library" });
    activatePopover("none");
  }, [activatePopover]);

  const handleLibraryChange = useCallback((items: LibraryItems) => {
    try {
      window.localStorage?.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota / private mode issues
    }
  }, []);

  const handleToggleGrid = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const st = api.getAppState();
    const nextEnabled = !gridEnabled;
    setGridEnabled(nextEnabled);
    api.updateScene({
      appState: {
        gridModeEnabled: nextEnabled,
        gridSize: (st.gridSize || 20) as AppState["gridSize"],
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    showToast(`Excalidraw grid: ${nextEnabled ? "ON" : "OFF"}`, 1400);
  }, [gridEnabled, showToast]);

  const handleToggleObjectsSnap = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const nextEnabled = !objectsSnapEnabled;
    setObjectsSnapEnabled(nextEnabled);
    api.updateScene({
      appState: {
        objectsSnapModeEnabled: nextEnabled,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    showToast(`Snap to objects: ${nextEnabled ? "ON" : "OFF"}`, 1400);
  }, [objectsSnapEnabled, showToast]);

  const handleClearCanvas = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const now = Date.now();
    const existing = api.getSceneElementsIncludingDeleted();
    let changed = false;
    const next = existing.map((el) => {
      if (el.isDeleted || el.locked) return el;
      const custom = parseCustomData(el.customData);
      if (custom?.kind === "page-frame") return el;
      changed = true;
      return {
        ...el,
        isDeleted: true,
        version: (el.version ?? 1) + 1,
        versionNonce: ((el.versionNonce ?? 1) + 1) | 0,
        updated: now,
      };
    });
    if (!changed) {
      showToast("Canvas already empty", 1400);
      return;
    }
    api.updateScene({
      elements: next,
      appState: { selectedElementIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    sceneStore.markDirty();
    showToast("Canvas cleared (Undo to restore)", 1800);
  }, [sceneStore, showToast]);

  const handleExportPng = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      showToast("Exporting PNG...", 1800);
      const st = api.getAppState();
      const blob = await exportToBlob({
        elements: api.getSceneElements(),
        appState: {
          ...st,
          exportBackground: true,
          viewBackgroundColor: st.viewBackgroundColor,
          exportWithDarkMode: false,
        },
        files: api.getFiles(),
        mimeType: "image/png",
        exportPadding: 24,
      });
      const baseName =
        (docMetaRef.current.title || "ExcaliNote").replace(/[^\w\- ]+/g, "_") + ".png";
      downloadBlobFile(blob, baseName);
      showToast(`Exported ${baseName}`, 2000);
    } catch (err) {
      showToast(
        `PNG export failed: ${err instanceof Error ? err.message : String(err)}`,
        3000
      );
    }
  }, [docMetaRef, showToast]);

  const handleExportSvg = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      showToast("Exporting SVG...", 1800);
      const st = api.getAppState();
      const svgEl = await exportToSvg({
        elements: api.getSceneElements(),
        appState: {
          ...st,
          exportBackground: true,
          viewBackgroundColor: st.viewBackgroundColor,
          exportWithDarkMode: false,
        },
        files: api.getFiles(),
        exportPadding: 24,
      });
      const xml = new XMLSerializer().serializeToString(svgEl);
      const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
      const baseName =
        (docMetaRef.current.title || "ExcaliNote").replace(/[^\w\- ]+/g, "_") + ".svg";
      downloadBlobFile(blob, baseName);
      showToast(`Exported ${baseName}`, 2000);
    } catch (err) {
      showToast(
        `SVG export failed: ${err instanceof Error ? err.message : String(err)}`,
        3000
      );
    }
  }, [docMetaRef, showToast]);

  const initialElements = useMemo(() => initialDoc.elements, []); // eslint-disable-line react-hooks/exhaustive-deps
  const initialExcalidrawData = useMemo<ExcalidrawInitialDataState>(() => {
    const preset = penPresets[activePenIndex] ?? penPresets[0];
    const mapped = mapTipStyleToExcalidraw(
      preset?.tipStyle ?? "fineliner",
      pressureEnabled
    );
    return {
      elements: initialElements,
      files: initialBinaryFiles,
      libraryItems: loadSavedLibraryItems(),
      appState: {
        viewBackgroundColor: canvasConfig.viewBackgroundColor,
        theme: canvasConfig.excalidrawTheme,
        activeTool: {
          type: "freedraw",
          customType: null,
          locked: false,
          lastActiveTool: null,
        },
        currentItemStrokeColor: preset?.color ?? "#e2e8f0",
        currentItemStrokeWidth: Math.max(
          0.5,
          (preset?.width ?? 1.8) * mapped.strokeWidthMultiplier
        ),
        currentItemOpacity: preset?.opacity ?? 100,
        currentItemRoughness: mapped.roughness,
        penMode: stylusOnly,
        gridModeEnabled: Boolean(initialDoc.appState?.gridModeEnabled),
        gridSize: (initialDoc.appState?.gridSize ?? undefined) as AppState["gridSize"],
        scrollX: initialDoc.appState?.scrollX ?? 0,
        scrollY: initialDoc.appState?.scrollY ?? 0,
        zoom: {
          value: (initialDoc.appState?.zoom?.value ?? 1) as AppState["zoom"]["value"],
        },
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveStatusLabel =
    saveStatus === "saving"
      ? "Saving..."
      : saveStatus === "error"
      ? "Save error"
      : saveStatus === "dirty"
      ? "Unsaved"
      : "Saved";

  const cssVars = {
    "--en-canvas-bg": resolvedTheme.canvasBg,
    "--en-ui-bg": resolvedTheme.uiBg,
    "--en-ui-surface": resolvedTheme.uiSurface,
    "--en-ui-border": resolvedTheme.uiBorder,
    "--en-ui-text": resolvedTheme.uiText,
    "--en-ui-muted": resolvedTheme.uiMuted,
    "--en-accent": resolvedTheme.accent,
    "--en-accent-text": resolvedTheme.accentText,
  } as React.CSSProperties;

  const isBottomDock = settings.toolbarDock === "bottom";

  return (
    <div
      ref={rootRef}
      className={`excalinote-root ${
        resolvedTheme.isDark ? "en-dark" : "en-light"
      } ${isBottomDock ? "en-dock-bottom" : "en-dock-top"}${
        inspectorOpen ? " en-show-inspector" : ""
      }${focusMode ? " en-focus-mode" : ""}`}
      style={cssVars}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleImageFilePicked}
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        style={{ display: "none" }}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) void pageDeck.handleOpenPdfPicked(picked);
        }}
      />

      {!focusMode && (
        <div className="en-toolbar-dock">
        <PrimaryToolbar
          activeTool={activeTool}
          onSelectTool={handleSelectTool}
          drawerOpen={openPopover === "file-drawer"}
          onToggleDrawer={() =>
            activatePopover(openPopover === "file-drawer" ? "none" : "file-drawer")
          }
          pageConfig={pageConfig}
          onOpenPageSettings={() => {
            closeAllPopovers();
            setPageSettingsOpen(true);
          }}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          penPresets={penPresets}
          activePenIndex={activePenIndex}
          onSelectPenPreset={handleSelectPenPreset}
          cadBetaEnabled={cadBetaEnabled}
          geometryOpen={cadBetaEnabled && geometryOpen}
          onToggleGeometry={() => setGeometryOpen((o) => !o)}
          inspectorOpen={inspectorOpen}
          onToggleInspector={handleToggleInspector}
          libraryOpen={libraryOpen}
          onToggleLibrary={handleToggleLibrary}
          onOpenGraphModal={() => {
            closeAllPopovers();
            setGraphModalState({ editingElementId: null, initialData: null });
          }}
          onInsertImage={() => fileInputRef.current?.click()}
          onToggleThemePopover={() =>
            activatePopover(openPopover === "theme" ? "none" : "theme")
          }
          themeSwatchColor={resolvedTheme.canvasBg}
          pressureEnabled={pressureEnabled}
          onTogglePressure={() => {
            const next = !pressureEnabled;
            setPressureEnabled(next);
            void onUpdateSettings({ pressureSensitivity: next });
            showToast(`Pressure sensitivity: ${next ? "ON" : "OFF"}`, 1400);
          }}
          stylusOnly={stylusOnly}
          onToggleStylusOnly={() => {
            const next = !stylusOnly;
            setStylusOnly(next);
            void onUpdateSettings({ stylusOnly: next });
            showToast(`Stylus Only: ${next ? "ON" : "OFF"}`, 1400);
          }}
          onExportPdf={() => void pageDeck.handleExportPdf()}
          onOpenExportMenu={() =>
            activatePopover(openPopover === "export" ? "none" : "export")
          }
          exportMenuOpen={openPopover === "export"}
          focusMode={focusMode}
          onToggleFocusMode={handleToggleFocusMode}
        />

        <CadToolsModule
          cadBetaEnabled={cadBetaEnabled}
          open={geometryOpen}
          activeTool={activeTool}
          onSelectTool={(t) => handleSelectTool(t)}
          polygonSides={polygonSides}
          onChangePolygonSides={setPolygonSides}
          ruler={rulerState}
          onToggleRuler={() => {
            const next = { ...rulerState, active: !rulerState.active };
            setRulerState(next);
            overlayStateRef.current.ruler = next;
            invalidateOverlayRef.current();
          }}
          onChangeRuler={(patch) => {
            const next = { ...rulerState, ...patch };
            setRulerState(next);
            overlayStateRef.current.ruler = next;
            invalidateOverlayRef.current();
          }}
          compass={compassState}
          onToggleCompass={() => {
            const next = { ...compassState, active: !compassState.active };
            setCompassState(next);
            overlayStateRef.current.compass = next;
            invalidateOverlayRef.current();
          }}
          onChangeCompass={(patch) => {
            const next = { ...compassState, ...patch };
            setCompassState(next);
            overlayStateRef.current.compass = next;
            invalidateOverlayRef.current();
          }}
          onDrawFullCompassCircle={() => {
            const api = apiRef.current;
            if (!api) return;
            const comp = overlayStateRef.current.compass;
            const preset = penPresets[activePenIndex] ?? penPresets[0];
            const el = buildCompassArcElement({
              cx: comp.cx,
              cy: comp.cy,
              radiusPx: comp.radiusPx,
              startAngleRad: 0,
              endAngleRad: Math.PI * 2,
              strokeColor: preset.color,
              strokeWidth: preset.width,
            });
            api.updateScene({
              elements: [...api.getSceneElementsIncludingDeleted(), el],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }}
          pxPerCm={settings.pxPerCm}
          magneticSnap={magneticSnap}
          onToggleMagneticSnap={() => {
            const next = !magneticSnap;
            setMagneticSnap(next);
            void onUpdateSettings({ magneticSnap: next });
          }}
          onOpenGraphModal={() => {
            closeAllPopovers();
            setGraphModalState({ editingElementId: null, initialData: null });
          }}
        />

        {openPopover === "export" && (
          <ExportPopover
            gridEnabled={gridEnabled}
            objectsSnapEnabled={objectsSnapEnabled}
            inspectorOpen={inspectorOpen}
            onExportPdf={() => void pageDeck.handleExportPdf()}
            onExportPng={() => void handleExportPng()}
            onExportSvg={() => void handleExportSvg()}
            onToggleGrid={handleToggleGrid}
            onToggleObjectsSnap={handleToggleObjectsSnap}
            onToggleInspector={handleToggleInspector}
            onToggleLibrary={handleToggleLibrary}
            onSelectFrameTool={() => handleSelectTool("frame")}
            onClearCanvas={handleClearCanvas}
            onClose={() => activatePopover("none")}
          />
        )}

        {openPopover === "pen" && (
          <PenPopover
            preset={penPresets[activePenIndex] ?? penPresets[0]}
            presetIndex={activePenIndex}
            onChange={handleUpdatePenPreset}
            onClose={() => activatePopover("none")}
          />
        )}

        {openPopover === "eraser" && (
          <EraserPopover
            mode={eraserMode}
            radius={eraserRadius}
            onChangeMode={(m) => {
              setEraserMode(m);
              void onUpdateSettings({ eraserMode: m });
            }}
            onChangeRadius={(r) => {
              setEraserRadius(r);
              void onUpdateSettings({ eraserRadius: r });
            }}
            onClose={() => activatePopover("none")}
          />
        )}

        {openPopover === "fill" && (
          <FillPopover
            color={fillColor}
            opacity={fillOpacity}
            onChangeColor={(c) => {
              setFillColor(c);
              void onUpdateSettings({ fillColor: c });
            }}
            onChangeOpacity={(o) => {
              setFillOpacity(o);
              void onUpdateSettings({ fillOpacity: o });
            }}
            onClose={() => activatePopover("none")}
          />
        )}

        {openPopover === "theme" && (
          <ThemePopover
            currentTheme={themeId}
            onSelectTheme={handleSelectTheme}
            onClose={() => activatePopover("none")}
          />
        )}
      </div>
      )}

      {focusMode && (
        <div className="en-focus-pill" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "pen" ? "is-active" : ""}`}
            onClick={() => handleSelectTool("pen")}
            title="Pen Tool"
            aria-label="Pen Tool"
          >
            <Pen size={14} strokeWidth={2} />
          </button>
          <button
            type="button"
            className={`en-icon-btn ${activeTool === "eraser" ? "is-active" : ""}`}
            onClick={() => handleSelectTool("eraser")}
            title="Eraser"
            aria-label="Eraser"
          >
            <Eraser size={14} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="en-icon-btn"
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo"
            aria-label="Undo"
          >
            <Undo2 size={14} strokeWidth={2} />
          </button>
          <button
            type="button"
            className={`en-icon-btn ${stylusOnly ? "is-active" : ""}`}
            onClick={() => {
              const next = !stylusOnly;
              setStylusOnly(next);
              void onUpdateSettings({ stylusOnly: next });
            }}
            title={stylusOnly ? "Stylus Only: ON" : "Stylus Only: OFF"}
            aria-label="Stylus Only Mode"
          >
            <PenTool size={14} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="en-icon-btn is-active"
            onClick={handleToggleFocusMode}
            title="Restore Toolbar & Header"
            aria-label="Restore Toolbar"
          >
            <Minimize2 size={14} strokeWidth={2} />
          </button>
        </div>
      )}

      <div className="en-workspace-body">
        <FileDrawer
          app={obsidianApp}
          open={openPopover === "file-drawer"}
          currentFilePath={file?.path ?? null}
          pinnedFolder={settings.pinnedFolder}
          onPinFolder={(folder) => void onUpdateSettings({ pinnedFolder: folder })}
          onCreateNewNote={(folderPath) => {
            if (!isDesktopLayout()) activatePopover("none");
            onCreateNewNote(folderPath);
          }}
          onOpenNote={(targetFile) => {
            if (!isDesktopLayout()) activatePopover("none");
            onOpenNoteFile(targetFile);
          }}
          onImportExcalidraw={(targetFile) => {
            if (!isDesktopLayout()) activatePopover("none");
            onImportExcalidraw(targetFile);
          }}
          onOpenPdf={() => pdfInputRef.current?.click()}
          onClose={() => activatePopover("none")}
        />

        <div className="excalinote-canvas-stage">
          <ExcalidrawStage
            stageRef={stageRef}
            initialData={initialExcalidrawData}
            excalidrawTheme={canvasConfig.excalidrawTheme}
            stylusOnly={stylusOnly}
            activeTool={activeTool}
            viewportStore={viewportStore}
            onApiReady={handleApiReady}
            onSceneChange={handleSceneChange}
            onEditableElementDoubleTap={handleEditableElementDoubleTap}
            onEmptyPageDoubleTap={pageDeck.handleFitPageAtClientPoint}
            isBlockingPopover={hasBlockingPopover}
            onExternalToolSync={(t) => setActiveTool(t)}
            onLibraryChange={handleLibraryChange}
          >
            <OverlayCanvas
              viewportStore={viewportStore}
              elements={sceneElements}
              overlayStateRef={overlayStateRef}
              registerInvalidate={(fn) => {
                invalidateOverlayRef.current = fn;
              }}
              pxPerCm={settings.pxPerCm}
              mode={pageConfig.mode}
              showInfiniteGrid={pageConfig.showInfiniteGrid !== false}
              isDarkTheme={resolvedTheme.isDark}
              onUnlockElement={handleUnlockElement}
              width={stageSize.width}
              height={stageSize.height}
            />

            <CanvasScrollbars
              elements={sceneElements}
              pageConfig={pageConfig}
              viewportStore={viewportStore}
              stageWidth={stageSize.width}
              stageHeight={stageSize.height}
              onScrollTo={(nextX, nextY) => {
                const api = apiRef.current;
                if (!api) return;
                api.updateScene({
                  appState: { scrollX: nextX, scrollY: nextY },
                  captureUpdate: CaptureUpdateAction.NEVER,
                });
              }}
            />

            <SelectionBar
              selectedElements={selectedElements}
              boundsScene={selectionBoundsScene}
              viewportStore={viewportStore}
              containerWidth={stageSize.width}
              containerHeight={stageSize.height}
              onChangeColor={(c) =>
                updateSelectedElements((el) => ({ ...el, strokeColor: c }))
              }
              onChangeStrokeWidth={(w) =>
                updateSelectedElements((el) => ({ ...el, strokeWidth: w }))
              }
              onRotateBy={handleRotateSelected}
              onDuplicate={handleDuplicateSelected}
              onToggleLock={() => {
                const allLocked = selectedElements.every((e) => e.locked);
                updateSelectedElements((el) => ({ ...el, locked: !allLocked }));
              }}
              onToggleInspector={handleToggleInspector}
              onDelete={handleDeleteSelected}
            />
          </ExcalidrawStage>
        </div>
      </div>

      {openPopover === "text" && textEditorState && (
        <TextEditorPopover
          initialText={textEditorState.initialText}
          initialFontSize={textEditorState.initialFontSize}
          initialFontFamily={textEditorState.initialFontFamily}
          initialColor={textEditorState.initialColor}
          screenX={textEditorState.screenX}
          screenY={textEditorState.screenY}
          containerWidth={rootSize.width}
          containerHeight={rootSize.height}
          onCommit={handleCommitText}
          onCancel={() => activatePopover("none")}
        />
      )}

      {openPopover === "latex" && latexEditorState && (
        <LatexPopover
          initialTex={latexEditorState.initialTex}
          initialColor={latexEditorState.initialColor}
          initialFontSize={latexEditorState.initialFontSize}
          screenX={latexEditorState.screenX}
          screenY={latexEditorState.screenY}
          containerWidth={rootSize.width}
          containerHeight={rootSize.height}
          onConfirm={(p) => void handleCommitLatex(p)}
          onCancel={() => activatePopover("none")}
        />
      )}

      {graphModalState && (
        <GraphModal
          initialData={graphModalState.initialData}
          defaultStyle={resolvedTheme.isDark ? "dark" : "light"}
          onConfirm={handleCommitGraph}
          onCancel={() => setGraphModalState(null)}
        />
      )}

      {pageSettingsOpen && (
        <NotePageSettingsModal
          title={docMeta.title}
          pageConfig={pageConfig}
          onChooseTemplateFile={pageDeck.handleChooseTemplateFile}
          onSave={(p) => void pageDeck.handleApplyPageSettings(p)}
          onClose={() => setPageSettingsOpen(false)}
        />
      )}

      <PageStrip
        visible={pageConfig.mode === "page"}
        currentPage={pageDeck.currentPageIndex}
        pageCount={pageConfig.pageCount}
        onJumpToPage={pageDeck.handleJumpToPage}
        onAddPage={() => void pageDeck.handleAddPage()}
        onDuplicatePage={pageDeck.handleDuplicatePage}
        onDeletePage={pageDeck.handleDeletePage}
        onMovePage={pageDeck.handleMovePage}
      />

      <ZoomControl
        viewportStore={viewportStore}
        onZoomIn={() => handleZoomBy(1.2)}
        onZoomOut={() => handleZoomBy(1 / 1.2)}
        onResetZoom={() => handleSetZoomExact(1)}
        onSetZoom={handleSetZoomExact}
        onFitToContent={handleFitToContent}
        onFitToPage={() => pageDeck.handleFitPageToScreen(pageDeck.currentPageIndex)}
        isPageMode={pageConfig.mode === "page"}
        menuOpen={openPopover === "zoom-menu"}
        onToggleMenu={(nextOpen) => activatePopover(nextOpen ? "zoom-menu" : "none")}
        saveStatus={saveStatus}
        saveStatusLabel={saveStatusLabel}
      />

      {toastMsg && <div className="en-toast-pill">{toastMsg}</div>}
    </div>
  );
};
