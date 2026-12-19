import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Excalidraw,
  CaptureUpdateAction,
  convertToExcalidrawElements,
  FONT_FAMILY,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawTextElement,
  FontFamilyValues,
} from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  DataURL,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { App as ObsidianApp, TFile } from "obsidian";
import type { ExcaliNoteDocument } from "../core/fileFormat";
import type { ExcaliNoteSettings, PenPreset } from "../settings";
import { resolveTheme, type ExcaliNoteThemeId } from "../core/themes";
import type {
  CompassState,
  OverlayStateSnapshot,
  PrimaryToolId,
  RulerState,
} from "../core/toolTypes";
import { SceneStore, type SaveStatus, type SceneSnapshot } from "../core/sceneStore";
import {
  SceneHistoryStack,
  triggerExcaliNoteUndoRedo,
} from "../core/historyFallback";
import { LocalAssetLoader } from "../core/assetLoader";
import { VaultAssetManager } from "../core/assetManager";
import { parseCustomData, type GraphCustomData, type PointRef } from "../core/customData";
import {
  viewportToScene,
  sceneToViewport,
  type ViewportTransformState,
} from "../core/coordTransform";
import { processFreeDrawStroke, recognizeRoughShape } from "../tools/strokeStabilizer";
import { applyVectorEraserAtPoint } from "../tools/vectorEraser";
import { fillClosedRegionAtPoint } from "../tools/regionFill";
import { renderLatexToImageDataUrl } from "../tools/latexTool";
import { renderGraphToSvgDataUrl } from "../tools/graphTool";
import { SpatialSnapIndex } from "../tools/snapEngine";
import {
  dragRulerTipHandle,
  hitTestRuler,
  snapStrokePointToRulerEdge,
} from "../tools/rulerController";
import {
  buildCompassArcElement,
  hitTestCompass,
} from "../tools/compassController";
import {
  buildAngleDimensionElements,
  buildLengthDimensionElements,
  makePointRefAtScenePos,
  recomputeDimensionsForScene,
} from "../tools/dimensionTools";
import {
  extractEditableNodes,
  findHandlesInBox,
  moveSelectedNodes,
  nodeHandleKey,
} from "../tools/nodeEditor";
import { findTrimCandidateAtPoint } from "../tools/trimTool";
import {
  buildPrimitiveElement,
  buildStraightLineElement,
} from "../tools/geometryPrimitives";
import {
  createPageFrameElement,
  getPageBounds,
  isElementOnPage,
  LazyPdfDeckManager,
  PAGE_GAP_PX,
  syncPaperFrames,
} from "../tools/pageManager";
import { exportSceneToPdfBytes } from "../export/pdfExporter";
import { attachInputRouter } from "../input/inputRouter";
import { attachExcaliNoteShortcuts } from "../input/shortcuts";
import { PrimaryToolbar } from "./PrimaryToolbar";
import { GeometryToolbar } from "./GeometryToolbar";
import { PenPopover } from "./PenPopover";
import { ThemePopover } from "./ThemePopover";
import { EraserPopover } from "./EraserPopover";
import { FillPopover } from "./FillPopover";
import { ZoomControl } from "./ZoomControl";
import { TextEditorPopover } from "./TextEditorPopover";
import { LatexPopover } from "./LatexPopover";
import { GraphModal } from "./GraphModal";
import { NotePageSettingsModal } from "./NotePageSettingsModal";
import { PageStrip } from "./PageStrip";
import { SelectionBar } from "./SelectionBar";
import { FileDrawer } from "./FileDrawer";
import { OverlayCanvas, selectElementsInLasso } from "./OverlayCanvas";
import { CanvasScrollbars } from "./CanvasScrollbars";
import type { OpenPopoverKind } from "../core/popoverState";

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
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const [docMeta, setDocMeta] = useState(initialDoc.metadata);
  const [pageConfig, setPageConfig] = useState(initialDoc.pageConfig);
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [themeId, setThemeId] = useState<ExcaliNoteThemeId>(
    initialDoc.metadata.theme || settings.theme
  );
  const [activeTool, setActiveTool] = useState<PrimaryToolId>("pen");
  const activeToolRef = useRef<PrimaryToolId>("pen");
  activeToolRef.current = activeTool;
  const prevNonEraserToolRef = useRef<PrimaryToolId>("pen");

  const [activePenIndex, setActivePenIndex] = useState<number>(settings.activePenIndex);
  const [penPresets, setPenPresets] = useState<PenPreset[]>(settings.penPresets);
  const [openPopover, setOpenPopover] = useState<OpenPopoverKind>("none");
  const openPopoverRef = useRef<OpenPopoverKind>("none");
  openPopoverRef.current = openPopover;
  const [penPopoverIndex, setPenPopoverIndex] = useState<number>(settings.activePenIndex);

  const [eraserMode, setEraserMode] = useState<"by-size" | "whole-stroke">(
    settings.eraserMode
  );
  const [eraserRadius, setEraserRadius] = useState<number>(settings.eraserRadius);
  const [fillColor, setFillColor] = useState<string>(settings.fillColor);
  const [fillOpacity, setFillOpacity] = useState<number>(settings.fillOpacity);

  const [geometryOpen, setGeometryOpen] = useState(false);
  const [polygonSides, setPolygonSides] = useState(5);
  const [magneticSnap, setMagneticSnap] = useState(settings.magneticSnap);
  const [rulerState, setRulerState] = useState<RulerState>(
    () => createInitialOverlayState().ruler
  );
  const [compassState, setCompassState] = useState<CompassState>(
    () => createInitialOverlayState().compass
  );

  const [pressureEnabled, setPressureEnabled] = useState(settings.pressureSensitivity);
  const [stylusOnly, setStylusOnly] = useState(settings.stylusOnly);

  const [viewport, setViewport] = useState<ViewportTransformState>({
    scrollX: initialDoc.appState?.scrollX ?? 0,
    scrollY: initialDoc.appState?.scrollY ?? 0,
    zoom: initialDoc.appState?.zoom?.value ?? 1,
  });
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 600,
  });
  const [sceneElements, setSceneElements] = useState<readonly ExcalidrawElement[]>(
    initialDoc.elements
  );
  const [selectedIds, setSelectedIds] = useState<Record<string, true>>({});
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const overlayStateRef = useRef<OverlayStateSnapshot>(createInitialOverlayState());
  overlayStateRef.current.eraserRadiusPx = eraserRadius;
  overlayStateRef.current.ruler = rulerState;
  overlayStateRef.current.compass = compassState;
  const invalidateOverlayRef = useRef<() => void>(() => {});
  const historyStackRef = useRef<SceneHistoryStack>(
    new SceneHistoryStack(initialDoc.elements)
  );

  const snapIndexRef = useRef<SpatialSnapIndex>(new SpatialSnapIndex());
  useEffect(() => {
    snapIndexRef.current.rebuild(sceneElements);
  }, [sceneElements]);

  // CAD tool interaction refs
  const rulerDragRef = useRef<{
    mode: "body" | "tip-handle";
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const compassDragRef = useRef<{
    mode: "pivot" | "nib-radius" | "nib-sweep";
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const rulerStrokeSnapRef = useRef<{
    active: boolean;
    startPt: { x: number; y: number };
    previewId: string;
    beforeEls: readonly ExcalidrawElement[];
  } | null>(null);
  const shapeDrawRef = useRef<{
    tool: "line" | "circle" | "triangle" | "rectangle" | "polygon";
    startPt: { x: number; y: number };
    previewId: string;
    beforeEls: readonly ExcalidrawElement[];
  } | null>(null);
  const nodeEditDragRef = useRef<{
    mode: "move" | "marquee";
    startPt: { x: number; y: number };
    lastPt: { x: number; y: number };
    beforeEls: readonly ExcalidrawElement[];
  } | null>(null);
  const selectedNodeKeysRef = useRef<Set<string>>(new Set());
  const lengthDimStartRef = useRef<{ ref: PointRef; pt: { x: number; y: number } } | null>(
    null
  );
  const angleDimRefsRef = useRef<{
    vertex?: PointRef;
    ray1?: PointRef;
    ray2?: PointRef;
  }>({});

  // Refs for vector-eraser single-undo transaction & active pointer tracking
  const eraserStrokeActiveRef = useRef(false);
  const eraserBeforeSnapshotRef = useRef<readonly ExcalidrawElement[] | null>(null);
  const eraserWorkingElementsRef = useRef<ExcalidrawElement[] | null>(null);
  const eraserChangedRef = useRef(false);
  const lassoActiveRef = useRef(false);
  const laserActiveRef = useRef(false);
  const knownFreeDrawIdsRef = useRef<Set<string>>(
    new Set(initialDoc.elements.filter((e) => e.type === "freedraw").map((e) => e.id))
  );
  const skipPostProcessRef = useRef(false);
  const tempHandPrevToolRef = useRef<PrimaryToolId | null>(null);
  const touchStrokeBeforeRef = useRef<{
    els: readonly ExcalidrawElement[];
    atMs: number;
  } | null>(null);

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

  const resolvedTheme = useMemo(() => resolveTheme(themeId), [themeId]);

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

  // Measure canvas stage for crisp OverlayCanvas & SelectionBar bounds
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setStageSize({
          width: Math.max(100, entry.contentRect.width),
          height: Math.max(100, entry.contentRect.height),
        });
      }
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);

  const docMetaRef = useRef(docMeta);
  docMetaRef.current = docMeta;
  const pageConfigRef = useRef(pageConfig);
  pageConfigRef.current = pageConfig;

  const sceneStore = useMemo(
    () =>
      new SceneStore(
        async (snapshot) => {
          await onSaveDocument(snapshot, docMetaRef.current, pageConfigRef.current);
        },
        (status) => {
          setSaveStatus(status);
        },
        800,
        (err) => {
          showToast(
            `Save failed: ${err instanceof Error ? err.message : String(err)}`,
            3500
          );
        }
      ),
    [onSaveDocument, showToast]
  );

  const pdfDeckManager = useMemo(
    () => new LazyPdfDeckManager(assetLoader, assetManager),
    [assetLoader, assetManager]
  );

  useEffect(() => {
    onRegisterFlush(() => sceneStore.flush());
    return () => {
      sceneStore.dispose();
      void pdfDeckManager.dispose();
    };
  }, [onRegisterFlush, pdfDeckManager, sceneStore]);

  // Track visible page index & hydrate nearby PDF pages lazily (page-1 .. page+1)
  useEffect(() => {
    if (pageConfig.mode !== "page") return;
    const centerSceneY = (stageSize.height / 2) / (viewport.zoom || 1) - viewport.scrollY;
    const stride = pageConfig.pageHeightPx + PAGE_GAP_PX;
    const idx = Math.max(
      0,
      Math.min(pageConfig.pageCount - 1, Math.floor(centerSceneY / Math.max(100, stride)))
    );
    if (idx !== currentPage) {
      setCurrentPage(idx);
    }
    const api = apiRef.current;
    if (api) {
      void pdfDeckManager.ensureVisibleWindowHydrated(idx, sceneElements, api);
    }
  }, [
    currentPage,
    pageConfig.mode,
    pageConfig.pageCount,
    pageConfig.pageHeightPx,
    pdfDeckManager,
    sceneElements,
    stageSize.height,
    viewport.scrollY,
    viewport.zoom,
  ]);

  const syncUndoRedoButtons = useCallback(() => {
    setCanUndo(historyStackRef.current.canUndo());
    setCanRedo(historyStackRef.current.canRedo());
  }, []);

  const applyPenPresetToExcalidraw = useCallback((preset: PenPreset) => {
    const api = apiRef.current;
    if (!api) return;
    const currentItemRoughness =
      preset.tipStyle === "fountain" || preset.tipStyle === "brush" ? 1 : 0;

    api.setActiveTool({ type: "freedraw" });
    api.updateScene({
      appState: {
        currentItemStrokeColor: preset.color,
        currentItemStrokeWidth: Math.max(0.5, preset.width / 2),
        currentItemOpacity: preset.opacity,
        currentItemRoughness,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const handleApiReady = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;
      sceneStore.attachAPI(api);
      const preset = penPresets[activePenIndex] ?? penPresets[0];
      if (preset) {
        applyPenPresetToExcalidraw(preset);
      }
      let addedInitialFrames = false;
      if (pageConfigRef.current.mode === "page") {
        const hasFrames = api
          .getSceneElements()
          .some((e) => parseCustomData(e.customData)?.kind === "page-frame");
        if (!hasFrames) {
          const synced = syncPaperFrames(
            api.getSceneElements(),
            pageConfigRef.current,
            api,
            resolvedTheme.isDark
          );
          api.updateScene({
            elements: synced,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          addedInitialFrames = true;
        }
      }
      if (!addedInitialFrames) {
        sceneStore.markCleanBaseline(api.getSceneElements(), api.getFiles());
      } else {
        sceneStore.markDirty();
      }
      syncUndoRedoButtons();
    },
    [activePenIndex, applyPenPresetToExcalidraw, penPresets, sceneStore, syncUndoRedoButtons]
  );

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.updateScene({
      appState: {
        theme: resolvedTheme.excalidrawTheme,
        viewBackgroundColor: resolvedTheme.canvasBg,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, [resolvedTheme]);

  // Apply stroke stabilizer / pressure normalization when a new freedraw stroke commits
  const handleSceneChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files?: BinaryFiles) => {
      setSceneElements(elements);
      setSelectedIds(appState.selectedElementIds);
      setViewport((prev) => {
        if (
          Math.abs(prev.scrollX - appState.scrollX) < 0.01 &&
          Math.abs(prev.scrollY - appState.scrollY) < 0.01 &&
          Math.abs(prev.zoom - appState.zoom.value) < 0.0005
        ) {
          return prev;
        }
        return {
          scrollX: appState.scrollX,
          scrollY: appState.scrollY,
          zoom: appState.zoom.value,
        };
      });

      // Check newly finalized freedraw strokes (when not currently drawing newElement)
      if (!appState.newElement && !skipPostProcessRef.current) {
        const api = apiRef.current;
        let mutated = false;
        const nextEls = elements.map((el) => {
          if (el.type === "freedraw" && !el.isDeleted && !knownFreeDrawIdsRef.current.has(el.id)) {
            knownFreeDrawIdsRef.current.add(el.id);

            // Optional rough-to-clean shape snap if enabled
            if (settings.holdStillShapeSnap && el.points.length >= 6) {
              const shape = recognizeRoughShape(el.points, el.x, el.y);
              if (shape) {
                mutated = true;
                if (shape.kind === "line") {
                  const [lineEl] = convertToExcalidrawElements([
                    {
                      type: "line",
                      x: shape.x1,
                      y: shape.y1,
                      points: [
                        [0, 0],
                        [shape.x2 - shape.x1, shape.y2 - shape.y1],
                      ],
                      strokeColor: el.strokeColor,
                      strokeWidth: el.strokeWidth,
                      opacity: el.opacity,
                      roughness: 0,
                      customData: { kind: "geometry", primitive: "line" },
                    },
                  ]);
                  return lineEl;
                }
                const [shapeEl] = convertToExcalidrawElements([
                  {
                    type: shape.kind,
                    x: shape.x,
                    y: shape.y,
                    width: shape.width,
                    height: shape.height,
                    strokeColor: el.strokeColor,
                    strokeWidth: el.strokeWidth,
                    opacity: el.opacity,
                    roughness: 0,
                    customData: {
                      kind: "geometry",
                      primitive: shape.kind === "ellipse" ? "circle" : "rect",
                    },
                  },
                ]);
                return shapeEl;
              }
            }

            if (!pressureEnabled || settings.strokeSmoothing) {
              const processed = processFreeDrawStroke(el as ExcalidrawFreeDrawElement, {
                pressureEnabled,
                smoothingEnabled: settings.strokeSmoothing,
                smoothingStrength: settings.smoothingStrength,
              });
              if (processed !== el) {
                mutated = true;
                return processed;
              }
            }
          }
          return el;
        });

        if (mutated && api) {
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: nextEls,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
        }
      }

      if (!appState.newElement && !appState.resizingElement && !skipPostProcessRef.current) {
        historyStackRef.current.record(elements);
      }

      syncUndoRedoButtons();
      sceneStore.handleSceneContentChange(
        elements,
        files ?? apiRef.current?.getFiles() ?? {}
      );
    },
    [
      pressureEnabled,
      sceneStore,
      settings.holdStillShapeSnap,
      settings.smoothingStrength,
      settings.strokeSmoothing,
      syncUndoRedoButtons,
    ]
  );

  const activatePopover = useCallback((next: OpenPopoverKind) => {
    setOpenPopover(next);
    if (next !== "latex") {
      setLatexEditorState(null);
    }
    if (next !== "text") {
      setTextEditorState(null);
    }
  }, []);

  const closeAllPopovers = useCallback(() => {
    activatePopover("none");
  }, [activatePopover]);

  const handleSelectTool = useCallback(
    (tool: PrimaryToolId, isAlreadyActive: boolean) => {
      closeAllPopovers();
      if (tool !== "eraser") {
        prevNonEraserToolRef.current = tool;
      }
      setActiveTool(tool);
      overlayStateRef.current.eraserScreenPos = null;
      overlayStateRef.current.lassoPoints = [];

      const api = apiRef.current;
      if (!api) return;

      switch (tool) {
        case "select":
          api.setActiveTool({ type: "selection" });
          break;
        case "lasso":
          api.setActiveTool({ type: "selection" });
          showToast("Draw loop around elements to select");
          break;
        case "hand":
          api.setActiveTool({ type: "hand" });
          break;
        case "pen": {
          const preset = penPresets[activePenIndex] ?? penPresets[0];
          if (preset) applyPenPresetToExcalidraw(preset);
          if (isAlreadyActive) {
            setPenPopoverIndex(activePenIndex);
            activatePopover("pen");
          }
          break;
        }
        case "highlighter":
          api.setActiveTool({ type: "freedraw" });
          api.updateScene({
            appState: {
              currentItemStrokeColor: settings.highlighterColor,
              currentItemStrokeWidth: settings.highlighterWidth / 2,
              currentItemOpacity: settings.highlighterOpacity,
              currentItemRoughness: 0,
            },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          break;
        case "laser":
          api.setActiveTool({ type: "selection" });
          showToast("Laser Pointer (no ink saved)");
          break;
        case "eraser":
          // Custom vector eraser handles pointer events on stage; keep Excalidraw idle
          api.setActiveTool({ type: "selection" });
          if (isAlreadyActive) {
            activatePopover("eraser");
          }
          break;
        case "fill":
          api.setActiveTool({ type: "selection" });
          if (isAlreadyActive) {
            activatePopover("fill");
          } else {
            showToast("Tap inside a closed shape to fill");
          }
          break;
        case "text":
          api.setActiveTool({ type: "selection" });
          showToast("Click canvas to place text");
          break;
        case "latex":
          api.setActiveTool({ type: "selection" });
          showToast("Click canvas to place LaTeX equation");
          break;
        case "line":
          api.setActiveTool({ type: "selection" });
          showToast("Drag to draw snapped straight line");
          break;
        case "circle":
        case "triangle":
        case "rectangle":
        case "polygon":
          api.setActiveTool({ type: "selection" });
          showToast(`Drag to draw ${tool}`);
          break;
        case "node-edit":
          api.setActiveTool({ type: "selection" });
          overlayStateRef.current.activeNodeHandles = extractEditableNodes(
            api.getSceneElements(),
            selectedNodeKeysRef.current
          );
          showToast("Drag vertex or box-select shared nodes");
          break;
        case "dim-length":
          api.setActiveTool({ type: "selection" });
          lengthDimStartRef.current = null;
          showToast("Length: Click start vertex or segment");
          break;
        case "dim-angle":
          api.setActiveTool({ type: "selection" });
          angleDimRefsRef.current = {};
          showToast("Angle: Click Vertex, Ray 1, Ray 2, then Click to place arc", 3500);
          break;
        case "trim":
          api.setActiveTool({ type: "selection" });
          showToast("Hover overhanging segment & click to trim");
          break;
        default:
          showToast(`Selected: ${tool}`);
          break;
      }
      if (tool !== "node-edit") {
        overlayStateRef.current.activeNodeHandles = [];
        selectedNodeKeysRef.current.clear();
      }
      if (tool !== "trim") {
        overlayStateRef.current.trimPreviewPoints = null;
      }
    },
    [
      activePenIndex,
      applyPenPresetToExcalidraw,
      closeAllPopovers,
      penPresets,
      settings.highlighterColor,
      settings.highlighterOpacity,
      settings.highlighterWidth,
      showToast,
    ]
  );

  const handleSelectPenPreset = useCallback(
    (idx: number) => {
      closeAllPopovers();
      const alreadyActive = activeTool === "pen" && activePenIndex === idx;
      setActiveTool("pen");
      prevNonEraserToolRef.current = "pen";
      setActivePenIndex(idx);
      const preset = penPresets[idx];
      if (preset) {
        applyPenPresetToExcalidraw(preset);
        showToast(`${preset.label} • ${preset.width.toFixed(1)} px`);
      }
      if (alreadyActive) {
        setPenPopoverIndex(idx);
        activatePopover("pen");
      } else {
        activatePopover("none");
      }
      void onUpdateSettings({ activePenIndex: idx });
    },
    [
      activePenIndex,
      activeTool,
      applyPenPresetToExcalidraw,
      closeAllPopovers,
      onUpdateSettings,
      penPresets,
      showToast,
    ]
  );

  const handleUpdatePenPreset = useCallback(
    (idx: number, updated: PenPreset) => {
      const next = penPresets.map((p, i) => (i === idx ? updated : p));
      setPenPresets(next);
      if (idx === activePenIndex && activeTool === "pen") {
        applyPenPresetToExcalidraw(updated);
      }
      void onUpdateSettings({ penPresets: next });
    },
    [activePenIndex, activeTool, applyPenPresetToExcalidraw, onUpdateSettings, penPresets]
  );

  const handleUndo = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    void triggerExcaliNoteUndoRedo({
      direction: "undo",
      rootEl: rootRef.current,
      getElements: () => api.getSceneElementsIncludingDeleted(),
      applyElements: (els) => {
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: els,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        skipPostProcessRef.current = false;
      },
      historyStack: historyStackRef.current,
    }).then((res) => {
      if (res.executed) {
        syncUndoRedoButtons();
        sceneStore.markDirty();
      }
    });
  }, [sceneStore, syncUndoRedoButtons]);

  const handleRedo = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    void triggerExcaliNoteUndoRedo({
      direction: "redo",
      rootEl: rootRef.current,
      getElements: () => api.getSceneElementsIncludingDeleted(),
      applyElements: (els) => {
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: els,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        skipPostProcessRef.current = false;
      },
      historyStack: historyStackRef.current,
    }).then((res) => {
      if (res.executed) {
        syncUndoRedoButtons();
        sceneStore.markDirty();
      }
    });
  }, [sceneStore, syncUndoRedoButtons]);

  // Delete selected unlocked elements and clean up orphaned CAD dimensions
  const handleDeleteSelected = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const sel = api.getAppState().selectedElementIds;
    const ids = new Set(Object.keys(sel).filter((id) => sel[id]));
    if (ids.size === 0) return;
    const remaining = recomputeDimensionsForScene(
      api.getSceneElements().filter((el) => !(ids.has(el.id) && !el.locked)),
      settings.pxPerCm
    );
    api.updateScene({
      elements: remaining,
      appState: { selectedElementIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    sceneStore.markDirty();
  }, [sceneStore, settings.pxPerCm]);

  // Attach inputRouter (palm rejection, 2-finger pinch/pan, 2/3-finger tap undo/redo, barrel toggle)
  // and desktop shortcuts (Alt+drag/wheel size, Ctrl+drag cycle pen, Space pan, Z zoom)
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const stylusOnlyRef = useRef(stylusOnly);
  stylusOnlyRef.current = stylusOnly;
  const activePenIndexRef = useRef(activePenIndex);
  activePenIndexRef.current = activePenIndex;
  const penPresetsRef = useRef(penPresets);
  penPresetsRef.current = penPresets;

  useEffect(() => {
    const rootEl = rootRef.current;
    const stageEl = stageRef.current;
    if (!rootEl || !stageEl) return;

    const cleanupShortcuts = attachExcaliNoteShortcuts(rootEl, stageEl, {
      getApi: () => apiRef.current,
      onUndo: handleUndo,
      onRedo: handleRedo,
      onDeleteSelected: handleDeleteSelected,
      onEscape: () => {
        closeAllPopovers();
        setTextEditorState(null);
        setLatexEditorState(null);
        setGraphModalState(null);
        setPageSettingsOpen(false);
        lengthDimStartRef.current = null;
        angleDimRefsRef.current = {};
        overlayStateRef.current.trimPreviewPoints = null;
      },
      onAdjustPenWidth: (delta) => {
        const idx = activePenIndexRef.current;
        const list = penPresetsRef.current;
        const cur = list[idx];
        if (!cur) return;
        const nextWidth = Math.max(0.5, Math.min(18, Math.round((cur.width + delta) * 2) / 2));
        if (nextWidth === cur.width) return;
        const updated = { ...cur, width: nextWidth };
        const nextList = list.map((p, i) => (i === idx ? updated : p));
        setPenPresets(nextList);
        if (activeToolRef.current === "pen") {
          applyPenPresetToExcalidraw(updated);
        }
        showToast(`${updated.label} • ${nextWidth.toFixed(1)} px`, 1000);
        void onUpdateSettings({ penPresets: nextList });
      },
      onCyclePenPreset: (dir) => {
        const list = penPresetsRef.current;
        const len = list.length;
        if (len === 0) return;
        const nextIdx = (activePenIndexRef.current + dir + len) % len;
        setActiveTool("pen");
        setActivePenIndex(nextIdx);
        applyPenPresetToExcalidraw(list[nextIdx]);
        showToast(`${list[nextIdx].label} • ${list[nextIdx].width.toFixed(1)} px`, 1200);
        void onUpdateSettings({ activePenIndex: nextIdx });
      },
      onTempHandStart: () => {
        if (tempHandPrevToolRef.current === null) {
          tempHandPrevToolRef.current = activeToolRef.current;
          setActiveTool("hand");
          apiRef.current?.setActiveTool({ type: "hand" });
        }
      },
      onTempHandEnd: () => {
        const prev = tempHandPrevToolRef.current;
        if (prev !== null) {
          tempHandPrevToolRef.current = null;
          handleSelectTool(prev, false);
        }
      },
    });

    const cleanupInput = attachInputRouter(stageEl, {
      getApi: () => apiRef.current,
      isStylusOnly: () => stylusOnlyRef.current,
      touchPansInStylusOnly: () => settingsRef.current.touchPansInStylusOnly,
      allowTwoFingerInStylusOnly: () => settingsRef.current.allowTwoFingerPanInStylusOnly,
      onUndo: handleUndo,
      onRedo: handleRedo,
      onBarrelToggleEraser: () => {
        if (activeToolRef.current === "eraser") {
          handleSelectTool(prevNonEraserToolRef.current, false);
          showToast("Switched back to Pen");
        } else {
          handleSelectTool("eraser", false);
          showToast("Barrel toggle: Eraser");
        }
      },
      onCancelAccidentalTouchDot: (firstTouchAt) => {
        const api = apiRef.current;
        const snap = touchStrokeBeforeRef.current;
        if (api && snap && performance.now() - firstTouchAt < 300) {
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: snap.els,
            appState: { newElement: null },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
        }
        touchStrokeBeforeRef.current = null;
      },
      onWheelAdjust: (e) => {
        const fn = (stageEl as unknown as { __enWheelShortcut?: (ev: WheelEvent) => boolean })
          .__enWheelShortcut;
        return fn ? fn(e) : false;
      },
    });

    return () => {
      cleanupInput();
      cleanupShortcuts();
    };
  }, [
    applyPenPresetToExcalidraw,
    closeAllPopovers,
    handleDeleteSelected,
    handleRedo,
    handleSelectTool,
    handleUndo,
    onUpdateSettings,
    showToast,
  ]);

  const handleZoomBy = useCallback((factor: number) => {
    const api = apiRef.current;
    if (!api) return;
    const st = api.getAppState();
    const curZoom = st.zoom.value;
    const nextZoom = Math.max(0.1, Math.min(8, curZoom * factor));
    const cx = (st.width || 800) / 2;
    const cy = (st.height || 600) / 2;
    const sceneX = cx / curZoom - st.scrollX;
    const sceneY = cy / curZoom - st.scrollY;
    api.updateScene({
      appState: {
        zoom: { value: nextZoom as AppState["zoom"]["value"] },
        scrollX: cx / nextZoom - sceneX,
        scrollY: cy / nextZoom - sceneY,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const handleSetZoomExact = useCallback((targetZoom: number) => {
    const api = apiRef.current;
    if (!api) return;
    const st = api.getAppState();
    const curZoom = st.zoom.value;
    const cx = (st.width || 800) / 2;
    const cy = (st.height || 600) / 2;
    const sceneX = cx / curZoom - st.scrollX;
    const sceneY = cy / curZoom - st.scrollY;
    api.updateScene({
      appState: {
        zoom: { value: targetZoom as AppState["zoom"]["value"] },
        scrollX: cx / targetZoom - sceneX,
        scrollY: cy / targetZoom - sceneY,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

  const handleFitToContent = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const els = api.getSceneElements();
    if (els.length > 0) {
      api.scrollToContent(els, { fitToContent: true, animate: true });
    }
  }, []);

  const handleJumpToPage = useCallback(
    (pageIndex: number) => {
      const api = apiRef.current;
      if (!api) return;
      const clamped = Math.max(0, Math.min(pageConfig.pageCount - 1, pageIndex));
      setCurrentPage(clamped);
      const bounds = getPageBounds(clamped, pageConfig.pageWidthPx, pageConfig.pageHeightPx);
      const st = api.getAppState();
      const availW = Math.max(200, (st.width || stageSize.width) - 48);
      const availH = Math.max(200, (st.height || stageSize.height) - 80);
      const fitZoom = Math.max(
        0.2,
        Math.min(1.5, Math.min(availW / bounds.width, availH / bounds.height))
      );
      const scrollX = (st.width || stageSize.width) / (2 * fitZoom) - (bounds.x + bounds.width / 2);
      const scrollY = 20 / fitZoom - bounds.y;
      api.updateScene({
        appState: {
          zoom: { value: fitZoom as AppState["zoom"]["value"] },
          scrollX,
          scrollY,
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [pageConfig.pageCount, pageConfig.pageHeightPx, pageConfig.pageWidthPx, stageSize.height, stageSize.width]
  );

  const handleAddPage = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    const newIndex = pageConfig.pageCount;
    const nextConfig = { ...pageConfig, pageCount: newIndex + 1 };
    setPageConfig(nextConfig);

    let nextElements = syncPaperFrames(
      api.getSceneElements(),
      nextConfig,
      api,
      resolvedTheme.isDark
    );

    // If a single-page PDF or image template is configured, attach it to the new page frame
    if (nextConfig.templateAssetPath) {
      const isPdf = nextConfig.templateAssetPath.toLowerCase().endsWith(".pdf");
      const fileId = `tpl_${Date.now().toString(36)}_${newIndex}` as BinaryFileData["id"];
      if (isPdf) {
        const rendered = await pdfDeckManager.renderPdfPageToDataUrl(
          nextConfig.templateAssetPath,
          1,
          nextConfig.pageWidthPx
        );
        if (rendered) {
          api.addFiles([
            {
              id: fileId,
              mimeType: "image/jpeg",
              dataURL: rendered.dataURL,
              created: Date.now(),
            },
          ]);
        }
      } else {
        const bytes = await assetManager.readVaultBinary(nextConfig.templateAssetPath);
        if (bytes) {
          const saved = await assetManager.storeAttachmentBytes(
            bytes,
            "image/png",
            file?.path ?? `${docMeta.title}.excalinote.md`,
            "tpl"
          );
          api.addFiles([
            {
              id: fileId,
              mimeType: "image/png",
              dataURL: saved.dataURL,
              created: Date.now(),
            },
          ]);
        }
      }
      const frame = createPageFrameElement(
        newIndex,
        nextConfig.pageWidthPx,
        nextConfig.pageHeightPx,
        nextConfig.paperTheme,
        fileId,
        nextConfig.templateAssetPath,
        1
      );
      nextElements = [
        ...nextElements.filter((el) => {
          const c = parseCustomData(el.customData);
          return !(c?.kind === "page-frame" && c.pageIndex === newIndex);
        }),
        frame,
      ];
    }

    api.updateScene({
      elements: nextElements,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    sceneStore.markDirty();
    setTimeout(() => handleJumpToPage(newIndex), 20);
  }, [
    assetManager,
    docMeta.title,
    file?.path,
    handleJumpToPage,
    pageConfig,
    pdfDeckManager,
    sceneStore,
  ]);

  const handleDuplicatePage = useCallback(
    (pageIndex: number) => {
      const api = apiRef.current;
      if (!api) return;
      const els = api.getSceneElements();
      const dy = pageConfig.pageHeightPx + PAGE_GAP_PX;
      const insertY = (pageIndex + 1) * dy;

      const clones: ExcalidrawElement[] = [];
      const shifted: ExcalidrawElement[] = [];

      for (const el of els) {
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === pageIndex) {
            shifted.push(el);
            clones.push({
              ...el,
              id: `pf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              y: el.y + dy,
              customData: { ...c, pageIndex: pageIndex + 1 },
            });
          } else if (c.pageIndex > pageIndex) {
            shifted.push({
              ...el,
              y: el.y + dy,
              customData: { ...c, pageIndex: c.pageIndex + 1 },
            });
          } else {
            shifted.push(el);
          }
          continue;
        }

        if (isElementOnPage(el, pageIndex, pageConfig.pageWidthPx, pageConfig.pageHeightPx)) {
          shifted.push(el);
          clones.push({
            ...el,
            id: `dup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            y: el.y + dy,
            version: 1,
            versionNonce: Math.floor(Math.random() * 2147483647),
            updated: Date.now(),
          });
        } else if (el.y >= insertY - 10) {
          shifted.push({ ...el, y: el.y + dy });
        } else {
          shifted.push(el);
        }
      }

      setPageConfig((pc) => ({ ...pc, pageCount: pc.pageCount + 1 }));
      api.updateScene({
        elements: [...shifted, ...clones],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      sceneStore.markDirty();
      setTimeout(() => handleJumpToPage(pageIndex + 1), 20);
    },
    [handleJumpToPage, pageConfig.pageHeightPx, pageConfig.pageWidthPx, sceneStore]
  );

  const handleDeletePage = useCallback(
    (pageIndex: number) => {
      const api = apiRef.current;
      if (!api || pageConfig.pageCount <= 1) return;
      const dy = pageConfig.pageHeightPx + PAGE_GAP_PX;
      const pageBounds = getPageBounds(
        pageIndex,
        pageConfig.pageWidthPx,
        pageConfig.pageHeightPx
      );

      const remaining: ExcalidrawElement[] = [];
      for (const el of api.getSceneElements()) {
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === pageIndex) continue;
          if (c.pageIndex > pageIndex) {
            remaining.push({
              ...el,
              y: el.y - dy,
              customData: { ...c, pageIndex: c.pageIndex - 1 },
            });
          } else {
            remaining.push(el);
          }
          continue;
        }
        if (isElementOnPage(el, pageIndex, pageConfig.pageWidthPx, pageConfig.pageHeightPx)) {
          continue;
        }
        if (el.y > pageBounds.y + pageBounds.height) {
          remaining.push({ ...el, y: el.y - dy });
        } else {
          remaining.push(el);
        }
      }

      const nextCount = pageConfig.pageCount - 1;
      setPageConfig((pc) => ({ ...pc, pageCount: nextCount }));
      api.updateScene({
        elements: remaining,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      sceneStore.markDirty();
      setTimeout(() => handleJumpToPage(Math.min(pageIndex, nextCount - 1)), 20);
    },
    [
      handleJumpToPage,
      pageConfig.pageCount,
      pageConfig.pageHeightPx,
      pageConfig.pageWidthPx,
      sceneStore,
    ]
  );

  const handleMovePage = useCallback(
    (fromIdx: number, toIdx: number) => {
      const api = apiRef.current;
      if (!api || toIdx < 0 || toIdx >= pageConfig.pageCount || fromIdx === toIdx) return;
      const dy = pageConfig.pageHeightPx + PAGE_GAP_PX;
      const delta = (toIdx - fromIdx) * dy;

      const updated = api.getSceneElements().map((el) => {
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === fromIdx) {
            return { ...el, y: toIdx * dy, customData: { ...c, pageIndex: toIdx } };
          }
          if (c.pageIndex === toIdx) {
            return { ...el, y: fromIdx * dy, customData: { ...c, pageIndex: fromIdx } };
          }
          return el;
        }
        if (isElementOnPage(el, fromIdx, pageConfig.pageWidthPx, pageConfig.pageHeightPx)) {
          return { ...el, y: el.y + delta };
        }
        if (isElementOnPage(el, toIdx, pageConfig.pageWidthPx, pageConfig.pageHeightPx)) {
          return { ...el, y: el.y - delta };
        }
        return el;
      });

      api.updateScene({
        elements: updated,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      sceneStore.markDirty();
      setTimeout(() => handleJumpToPage(toIdx), 20);
    },
    [
      handleJumpToPage,
      pageConfig.pageCount,
      pageConfig.pageHeightPx,
      pageConfig.pageWidthPx,
      sceneStore,
    ]
  );

  const handleChooseTemplateFile = useCallback(
    async (picked: File): Promise<string | null> => {
      try {
        const buf = new Uint8Array(await picked.arrayBuffer());
        const mime =
          picked.name.toLowerCase().endsWith(".pdf")
            ? "application/pdf"
            : picked.type || "image/png";
        const saved = await assetManager.storeAttachmentBytes(
          buf,
          mime,
          file?.path ?? `${docMeta.title}.excalinote.md`,
          picked.name.replace(/\.[^.]+$/, "")
        );
        return saved.vaultPath;
      } catch (err) {
        showToast(`Template error: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    },
    [assetManager, docMeta.title, file?.path, showToast]
  );

  const handleApplyPageSettings = useCallback(
    async (payload: { title: string; pageConfig: ExcaliNoteShellProps["initialDoc"]["pageConfig"] }) => {
      const api = apiRef.current;
      setDocMeta((m) => ({ ...m, title: payload.title }));
      setPageConfig(payload.pageConfig);
      setPageSettingsOpen(false);

      if (api) {
        let nextEls = syncPaperFrames(
          api.getSceneElements(),
          payload.pageConfig,
          api,
          resolvedTheme.isDark
        );
        if (payload.pageConfig.mode === "page" && payload.pageConfig.templateAssetPath) {
          const tplPath = payload.pageConfig.templateAssetPath;
          const isPdf = tplPath.toLowerCase().endsWith(".pdf");
          const fileId = `tpl_${Date.now().toString(36)}` as BinaryFileData["id"];
          if (isPdf) {
            const rendered = await pdfDeckManager.renderPdfPageToDataUrl(
              tplPath,
              1,
              payload.pageConfig.pageWidthPx
            );
            if (rendered) {
              api.addFiles([
                {
                  id: fileId,
                  mimeType: "image/jpeg",
                  dataURL: rendered.dataURL,
                  created: Date.now(),
                },
              ]);
            }
          } else {
            const bytes = await assetManager.readVaultBinary(tplPath);
            if (bytes) {
              const saved = await assetManager.storeAttachmentBytes(
                bytes,
                "image/png",
                file?.path ?? `${payload.title}.excalinote.md`,
                "tpl"
              );
              api.addFiles([
                {
                  id: fileId,
                  mimeType: "image/png",
                  dataURL: saved.dataURL,
                  created: Date.now(),
                },
              ]);
            }
          }
          nextEls = nextEls.map((el) => {
            const c = parseCustomData(el.customData);
            if (c?.kind !== "page-frame") return el;
            return {
              ...el,
              fileId,
              customData: { ...c, templateAssetPath: tplPath, templatePage: 1 },
            };
          });
        }
        api.updateScene({
          elements: nextEls,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }
      sceneStore.markDirty();
      showToast("Note & page settings updated");
    },
    [assetManager, file?.path, pdfDeckManager, sceneStore, showToast]
  );

  const handleOpenPdfPicked = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = e.target.files?.[0];
      e.target.value = "";
      const api = apiRef.current;
      if (!picked || !api) return;
      showToast("Importing PDF deck...", 3000);
      try {
        const buf = new Uint8Array(await picked.arrayBuffer());
        const saved = await assetManager.storeAttachmentBytes(
          buf,
          "application/pdf",
          file?.path ?? `${docMeta.title}.excalinote.md`,
          picked.name.replace(/\.pdf$/i, "")
        );
        const doc = await pdfDeckManager.openPdfFromVault(saved.vaultPath);
        if (!doc) {
          showToast("Failed to load PDF");
          return;
        }
        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        const pageWidthPx = Math.round(Math.max(400, vp.width * 1.333));
        const pageHeightPx = Math.round(Math.max(400, vp.height * 1.333));

        const nextConfig: ExcaliNoteShellProps["initialDoc"]["pageConfig"] = {
          mode: "page",
          pageSize: "custom",
          pageWidthPx,
          pageHeightPx,
          paperTheme: "light",
          templateAssetPath: saved.vaultPath,
          pageCount: doc.numPages,
        };
        setPageConfig(nextConfig);

        const contentEls = api.getSceneElements().filter((el) => {
          const c = parseCustomData(el.customData);
          return c?.kind !== "page-frame";
        });

        const frames: ExcalidrawElement[] = [];
        for (let i = 0; i < doc.numPages; i++) {
          const fileId = `pdf_${saved.fileId}_p${i + 1}` as BinaryFileData["id"];
          frames.push(
            createPageFrameElement(
              i,
              pageWidthPx,
              pageHeightPx,
              "light",
              fileId,
              saved.vaultPath,
              i + 1
            )
          );
        }

        const allEls = [...frames, ...contentEls];
        api.updateScene({
          elements: allEls,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        await pdfDeckManager.ensureVisibleWindowHydrated(0, allEls, api);
        sceneStore.markDirty();
        activatePopover("none");
        setTimeout(() => handleJumpToPage(0), 40);
        showToast(`Imported ${doc.numPages}-page PDF`);
      } catch (err) {
        showToast(`PDF import failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activatePopover, assetManager, docMeta.title, file?.path, handleJumpToPage, pdfDeckManager, sceneStore, showToast]
  );

  const handleExportPdf = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    showToast("Exporting PDF...", 3000);
    try {
      const pdfBytes = await exportSceneToPdfBytes({
        elements: api.getSceneElements(),
        files: api.getFiles(),
        pageConfig,
        backgroundColor: resolvedTheme.canvasBg,
        assetManager,
      });

      const baseDir = file?.parent?.path ?? "";
      const stem = (docMeta.title || "ExcaliNote").replace(/[\\/:*?"<>|]/g, "-");
      const outPath = baseDir ? `${baseDir}/${stem}.pdf` : `${stem}.pdf`;
      const ab = pdfBytes.buffer.slice(
        pdfBytes.byteOffset,
        pdfBytes.byteOffset + pdfBytes.byteLength
      ) as ArrayBuffer;

      const existing = obsidianApp.vault.getAbstractFileByPath(outPath);
      if (existing) {
        await obsidianApp.vault.adapter.writeBinary(outPath, ab);
      } else {
        await obsidianApp.vault.createBinary(outPath, ab);
      }

      // Also trigger clean Blob download on browsers/desktop when supported
      try {
        const blob = new Blob([ab], { type: "application/pdf" });
        const url = assetLoader.trackBlobUrl(URL.createObjectURL(blob));
        const a = document.createElement("a");
        a.href = url;
        a.download = `${stem}.pdf`;
        a.click();
        window.setTimeout(() => assetLoader.revokeBlobUrl(url), 5000);
      } catch {
        // Vault export already succeeded
      }

      showToast(`PDF exported! (${outPath})`);
    } catch (err) {
      showToast(`PDF export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [
    assetLoader,
    assetManager,
    docMeta.title,
    file?.parent?.path,
    obsidianApp.vault,
    pageConfig,
    resolvedTheme.canvasBg,
    showToast,
  ]);

  const handleSelectTheme = useCallback(
    (nextTheme: ExcaliNoteThemeId) => {
      setThemeId(nextTheme);
      setDocMeta((m) => ({ ...m, theme: nextTheme }));
      sceneStore.markDirty();
      void onUpdateSettings({ theme: nextTheme });
    },
    [onUpdateSettings, sceneStore]
  );

  // Keep node handles synced when node-edit tool is active
  useEffect(() => {
    if (activeTool === "node-edit") {
      overlayStateRef.current.activeNodeHandles = extractEditableNodes(
        sceneElements,
        selectedNodeKeysRef.current
      );
    }
  }, [activeTool, sceneElements]);

  const querySnap = useCallback(
    (pt: { x: number; y: number }) => {
      const thresh = 14 / Math.max(0.25, viewport.zoom);
      const res = snapIndexRef.current.query(pt, {
        enabled: magneticSnap,
        thresholdScene: thresh,
        ruler: rulerState,
      });
      overlayStateRef.current.snapIndicator = res.snap;
      return res;
    },
    [magneticSnap, rulerState, viewport.zoom]
  );

  // Stage pointer handlers for custom tools (Lasso, Laser, Vector Eraser, Fill, Text, LaTeX, Ruler/Compass & CAD)
  const getScenePointFromPointer = useCallback((clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const api = apiRef.current;
    if (!stage || !api) return null;
    const rect = stage.getBoundingClientRect();
    const st = api.getAppState();
    const vx = clientX - rect.left;
    const vy = clientY - rect.top;
    const scene = viewportToScene(
      { x: vx, y: vy },
      { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
    );
    return { vx, vy, scene };
  }, []);

  const handleStagePointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (openPopoverRef.current !== "none") {
        activatePopover("none");
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (stylusOnly && e.pointerType === "touch") return;

      const pt = getScenePointFromPointer(e.clientX, e.clientY);
      const api = apiRef.current;
      if (!pt || !api) return;

      if (
        !stylusOnly &&
        e.pointerType === "touch" &&
        e.isPrimary &&
        (activeTool === "pen" || activeTool === "highlighter")
      ) {
        touchStrokeBeforeRef.current = {
          els: [...api.getSceneElements()],
          atMs: performance.now(),
        };
      } else {
        touchStrokeBeforeRef.current = null;
      }

      // 1. Virtual Ruler hit-test (takes priority when active)
      if (rulerState.active) {
        const rHit = hitTestRuler(rulerState, pt.scene, viewport.zoom);
        if (rHit !== "none") {
          e.preventDefault();
          e.stopPropagation();
          rulerDragRef.current = {
            mode: rHit,
            offsetX: pt.scene.x - rulerState.x,
            offsetY: pt.scene.y - rulerState.y,
          };
          return;
        }
      }

      // 2. Virtual Compass hit-test (takes priority when active)
      if (compassState.active) {
        const cHit = hitTestCompass(compassState, pt.scene, viewport.zoom);
        if (cHit === "pivot") {
          e.preventDefault();
          e.stopPropagation();
          compassDragRef.current = {
            mode: "pivot",
            offsetX: pt.scene.x - compassState.cx,
            offsetY: pt.scene.y - compassState.cy,
          };
          return;
        }
        if (cHit === "nib") {
          e.preventDefault();
          e.stopPropagation();
          if (compassState.radiusLocked) {
            const ang = Math.atan2(
              pt.scene.y - compassState.cy,
              pt.scene.x - compassState.cx
            );
            setCompassState((c) => ({
              ...c,
              isSweeping: true,
              startSweepRad: ang,
              sweepAngleRad: ang,
            }));
            compassDragRef.current = {
              mode: "nib-sweep",
              offsetX: 0,
              offsetY: 0,
            };
          } else {
            compassDragRef.current = {
              mode: "nib-radius",
              offsetX: 0,
              offsetY: 0,
            };
          }
          return;
        }
      }

      // 3. Pen / Highlighter snapping along Ruler edge when near ruler
      if ((activeTool === "pen" || activeTool === "highlighter") && rulerState.active) {
        const edgeHit = snapStrokePointToRulerEdge(
          rulerState,
          pt.scene,
          settings.pxPerCm,
          16 / Math.max(0.25, viewport.zoom)
        );
        if (edgeHit.snapped) {
          e.preventDefault();
          e.stopPropagation();
          const startPt = { x: edgeHit.x, y: edgeHit.y };
          const strokeColor =
            activeTool === "highlighter"
              ? settings.highlighterColor
              : (penPresets[activePenIndex]?.color ?? "#e2e8f0");
          const strokeWidth =
            activeTool === "highlighter"
              ? settings.highlighterWidth / 2
              : Math.max(0.5, (penPresets[activePenIndex]?.width ?? 2) / 2);
          const preview = buildStraightLineElement(startPt, startPt, strokeColor, strokeWidth);
          const beforeEls = [...api.getSceneElements()];
          rulerStrokeSnapRef.current = {
            active: true,
            startPt,
            previewId: preview.id,
            beforeEls,
          };
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: [...beforeEls, preview],
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
          return;
        }
      }

      const tool = activeTool;
      const isCustomTool =
        tool === "lasso" ||
        tool === "laser" ||
        tool === "eraser" ||
        tool === "fill" ||
        tool === "text" ||
        tool === "latex" ||
        tool === "line" ||
        tool === "circle" ||
        tool === "triangle" ||
        tool === "rectangle" ||
        tool === "polygon" ||
        tool === "node-edit" ||
        tool === "dim-length" ||
        tool === "dim-angle" ||
        tool === "trim";

      if (!isCustomTool) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      // CAD Straight Line & Primitives
      if (
        tool === "line" ||
        tool === "circle" ||
        tool === "triangle" ||
        tool === "rectangle" ||
        tool === "polygon"
      ) {
        let startPt = querySnap(pt.scene).point;
        if (tool === "line" && rulerState.active) {
          const rSnap = snapStrokePointToRulerEdge(
            rulerState,
            pt.scene,
            settings.pxPerCm,
            18 / Math.max(0.25, viewport.zoom)
          );
          if (rSnap.snapped) startPt = { x: rSnap.x, y: rSnap.y };
        }
        const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";
        const strokeWidth = Math.max(1, (penPresets[activePenIndex]?.width ?? 2) / 2);
        const preview =
          tool === "line"
            ? buildStraightLineElement(startPt, startPt, strokeColor, strokeWidth)
            : buildPrimitiveElement(
                tool,
                startPt,
                startPt,
                strokeColor,
                strokeWidth,
                polygonSides
              );
        const beforeEls = [...api.getSceneElements()];
        shapeDrawRef.current = {
          tool,
          startPt,
          previewId: preview.id,
          beforeEls,
        };
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: [...beforeEls, preview],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        skipPostProcessRef.current = false;
        return;
      }

      // CAD Node / Vertex Edit
      if (tool === "node-edit") {
        const handles = extractEditableNodes(
          api.getSceneElements(),
          selectedNodeKeysRef.current
        );
        const hitThresh = 12 / Math.max(0.25, viewport.zoom);
        const hit = handles.find(
          (h) => Math.hypot(h.x - pt.scene.x, h.y - pt.scene.y) <= hitThresh
        );
        if (hit) {
          const key = nodeHandleKey(hit.elementId, hit.pointIndex);
          if (!selectedNodeKeysRef.current.has(key)) {
            if (!e.shiftKey) selectedNodeKeysRef.current.clear();
            // Also auto-grab co-located shared vertices at exact same position
            for (const other of handles) {
              if (Math.hypot(other.x - hit.x, other.y - hit.y) <= 3) {
                selectedNodeKeysRef.current.add(
                  nodeHandleKey(other.elementId, other.pointIndex)
                );
              }
            }
          }
          overlayStateRef.current.activeNodeHandles = extractEditableNodes(
            api.getSceneElements(),
            selectedNodeKeysRef.current
          );
          nodeEditDragRef.current = {
            mode: "move",
            startPt: pt.scene,
            lastPt: pt.scene,
            beforeEls: [...api.getSceneElements()],
          };
        } else {
          if (!e.shiftKey) selectedNodeKeysRef.current.clear();
          overlayStateRef.current.nodeMarqueeBox = {
            x1: pt.scene.x,
            y1: pt.scene.y,
            x2: pt.scene.x,
            y2: pt.scene.y,
          };
          nodeEditDragRef.current = {
            mode: "marquee",
            startPt: pt.scene,
            lastPt: pt.scene,
            beforeEls: [...api.getSceneElements()],
          };
        }
        return;
      }

      // CAD Trim
      if (tool === "trim") {
        const cand = findTrimCandidateAtPoint(
          api.getSceneElements(),
          pt.scene.x,
          pt.scene.y,
          14 / Math.max(0.25, viewport.zoom)
        );
        if (cand) {
          const nextEls = recomputeDimensionsForScene(
            cand.applyTrim(),
            settings.pxPerCm
          );
          overlayStateRef.current.trimPreviewPoints = null;
          invalidateOverlayRef.current();
          api.updateScene({
            elements: nextEls,
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          sceneStore.markDirty();
        } else {
          showToast("No trimmable segment under cursor");
        }
        return;
      }

      // CAD Length Dimension
      if (tool === "dim-length") {
        const snapped = querySnap(pt.scene).point;
        const els = api.getSceneElements();
        const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";

        if (!lengthDimStartRef.current) {
          // Check if user clicked directly on a 2-point line segment to dimension it in 1 click
          const ref = makePointRefAtScenePos(snapped, els, 12);
          if (ref.type === "fixed") {
            for (const el of els) {
              if (el.isDeleted || el.type !== "line") continue;
              const pts = el.points;
              if (pts.length === 2) {
                const ax = el.x + pts[0][0];
                const ay = el.y + pts[0][1];
                const bx = el.x + pts[1][0];
                const by = el.y + pts[1][1];
                const midDist = Math.hypot(
                  (ax + bx) / 2 - pt.scene.x,
                  (ay + by) / 2 - pt.scene.y
                );
                if (midDist < 18 / Math.max(0.25, viewport.zoom)) {
                  const dimEls = buildLengthDimensionElements({
                    p1Ref: { type: "element-point", elementId: el.id, pointIndex: 0 },
                    p2Ref: { type: "element-point", elementId: el.id, pointIndex: 1 },
                    offset: 26,
                    pxPerCm: settings.pxPerCm,
                    elements: els,
                    strokeColor,
                  });
                  api.updateScene({
                    elements: [...els, ...dimEls],
                    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
                  });
                  sceneStore.markDirty();
                  return;
                }
              }
            }
          }
          lengthDimStartRef.current = { ref, pt: snapped };
          showToast("Length: Click second point");
        } else {
          const p1Ref = lengthDimStartRef.current.ref;
          const p2Ref = makePointRefAtScenePos(snapped, els, 12);
          lengthDimStartRef.current = null;
          const dimEls = buildLengthDimensionElements({
            p1Ref,
            p2Ref,
            offset: 26,
            pxPerCm: settings.pxPerCm,
            elements: els,
            strokeColor,
          });
          if (dimEls.length > 0) {
            api.updateScene({
              elements: [...els, ...dimEls],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
            sceneStore.markDirty();
          }
        }
        return;
      }

      // CAD Angle Dimension
      if (tool === "dim-angle") {
        const snapped = querySnap(pt.scene).point;
        const els = api.getSceneElements();
        const refs = angleDimRefsRef.current;

        if (!refs.vertex) {
          refs.vertex = makePointRefAtScenePos(snapped, els, 14);
          showToast("Angle: Click Ray 1");
        } else if (!refs.ray1) {
          refs.ray1 = makePointRefAtScenePos(snapped, els, 14);
          showToast("Angle: Click Ray 2");
        } else if (!refs.ray2) {
          refs.ray2 = makePointRefAtScenePos(snapped, els, 14);
          showToast("Angle: Click to place arc");
        } else {
          const vertexPos =
            refs.vertex.type === "fixed"
              ? refs.vertex
              : (() => {
                  const e2 = els.find(
                    (it) => it.id === (refs.vertex as { elementId: string }).elementId
                  );
                  if (e2 && "points" in e2) {
                    const p = e2.points[(refs.vertex as { pointIndex: number }).pointIndex];
                    if (p) return { x: e2.x + p[0], y: e2.y + p[1] };
                  }
                  return snapped;
                })();
          const radius = Math.max(
            24,
            Math.hypot(snapped.x - vertexPos.x, snapped.y - vertexPos.y)
          );
          const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";
          const dimEls = buildAngleDimensionElements({
            vertexRef: refs.vertex,
            ray1Ref: refs.ray1,
            ray2Ref: refs.ray2,
            radius,
            elements: els,
            strokeColor,
          });
          angleDimRefsRef.current = {};
          api.updateScene({
            elements: [...els, ...dimEls],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          sceneStore.markDirty();
          showToast("Angle: Click Vertex, Ray 1, Ray 2, then Click to place arc", 2500);
        }
        return;
      }

      if (tool === "latex") {
        setLatexEditorState({
          editingElementId: null,
          sceneX: pt.scene.x,
          sceneY: pt.scene.y,
          screenX: e.clientX,
          screenY: e.clientY,
          initialTex: "",
          initialColor: resolvedTheme.uiText,
          initialFontSize: 26,
        });
        activatePopover("latex");
        return;
      }

      if (tool === "text") {
        setTextEditorState({
          editingElementId: null,
          sceneX: pt.scene.x,
          sceneY: pt.scene.y,
          screenX: e.clientX,
          screenY: e.clientY,
          initialText: "",
          initialFontSize: 22,
          initialFontFamily: FONT_FAMILY.Nunito as FontFamilyValues,
          initialColor: resolvedTheme.uiText,
        });
        activatePopover("text");
        return;
      }

      if (tool === "fill") {
        const res = fillClosedRegionAtPoint(
          api.getSceneElements(),
          pt.scene.x,
          pt.scene.y,
          fillColor,
          fillOpacity
        );
        if (!res.ok) {
          showToast(res.reason);
          return;
        }
        const cur: ExcalidrawElement[] = [...api.getSceneElements()];
        cur.splice(res.insertBeforeIndex, 0, res.element);
        api.updateScene({
          elements: cur,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        sceneStore.markDirty();
        return;
      }

      if (tool === "laser") {
        laserActiveRef.current = true;
        overlayStateRef.current.laserTrail.push({
          x: pt.scene.x,
          y: pt.scene.y,
          t: performance.now(),
        });
        return;
      }

      if (tool === "lasso") {
        lassoActiveRef.current = true;
        overlayStateRef.current.lassoPoints = [{ x: pt.scene.x, y: pt.scene.y }];
        return;
      }

      if (tool === "eraser") {
        eraserStrokeActiveRef.current = true;
        eraserChangedRef.current = false;
        eraserBeforeSnapshotRef.current = [...api.getSceneElements()];
        eraserWorkingElementsRef.current = [...api.getSceneElements()];
        overlayStateRef.current.eraserScreenPos = { x: pt.vx, y: pt.vy };

        const step = applyVectorEraserAtPoint(
          eraserWorkingElementsRef.current,
          pt.scene.x,
          pt.scene.y,
          eraserRadius,
          eraserMode
        );
        if (step.changed) {
          eraserChangedRef.current = true;
          eraserWorkingElementsRef.current = step.elements;
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: step.elements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
        }
      }
    },
    [
      activeTool,
      closeAllPopovers,
      eraserMode,
      eraserRadius,
      fillColor,
      fillOpacity,
      getScenePointFromPointer,
      resolvedTheme.uiText,
      sceneStore,
      showToast,
      stylusOnly,
    ]
  );

  const handleStagePointerMoveCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const pt = getScenePointFromPointer(e.clientX, e.clientY);
      if (!pt) return;

      // 1. Virtual Ruler drag
      if (rulerDragRef.current) {
        e.stopPropagation();
        const drag = rulerDragRef.current;
        if (drag.mode === "body") {
          setRulerState((r) => ({
            ...r,
            x: pt.scene.x - drag.offsetX,
            y: pt.scene.y - drag.offsetY,
          }));
        } else {
          setRulerState((r) => dragRulerTipHandle(r, pt.scene, viewport.zoom));
        }
        return;
      }

      // 2. Virtual Compass drag
      if (compassDragRef.current) {
        e.stopPropagation();
        const drag = compassDragRef.current;
        if (drag.mode === "pivot") {
          const snapped = querySnap({
            x: pt.scene.x - drag.offsetX,
            y: pt.scene.y - drag.offsetY,
          }).point;
          setCompassState((c) => ({ ...c, cx: snapped.x, cy: snapped.y }));
        } else if (drag.mode === "nib-radius") {
          const snapped = querySnap(pt.scene).point;
          const dx = snapped.x - compassState.cx;
          const dy = snapped.y - compassState.cy;
          const r = Math.max(12, Math.hypot(dx, dy));
          const ang = Math.atan2(dy, dx);
          setCompassState((c) => ({ ...c, radiusPx: r, sweepAngleRad: ang }));
        } else if (drag.mode === "nib-sweep") {
          const ang = Math.atan2(
            pt.scene.y - compassState.cy,
            pt.scene.x - compassState.cx
          );
          setCompassState((c) => ({ ...c, sweepAngleRad: ang }));
        }
        return;
      }

      // 3. Ruler-edge Pen snap preview
      if (rulerStrokeSnapRef.current) {
        e.stopPropagation();
        const api = apiRef.current;
        if (!api) return;
        const snapEdge = snapStrokePointToRulerEdge(
          rulerState,
          pt.scene,
          settings.pxPerCm,
          120
        );
        const endPt = { x: snapEdge.x, y: snapEdge.y };
        const drawnCm =
          Math.hypot(
            endPt.x - rulerStrokeSnapRef.current.startPt.x,
            endPt.y - rulerStrokeSnapRef.current.startPt.y
          ) / settings.pxPerCm;
        showToast(`Ruler Line: ${drawnCm.toFixed(2)} cm`, 600);
        const strokeColor =
          activeTool === "highlighter"
            ? settings.highlighterColor
            : (penPresets[activePenIndex]?.color ?? "#e2e8f0");
        const strokeWidth =
          activeTool === "highlighter"
            ? settings.highlighterWidth / 2
            : Math.max(0.5, (penPresets[activePenIndex]?.width ?? 2) / 2);
        const nextLine = buildStraightLineElement(
          rulerStrokeSnapRef.current.startPt,
          endPt,
          strokeColor,
          strokeWidth
        );
        rulerStrokeSnapRef.current.previewId = nextLine.id;
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: [...rulerStrokeSnapRef.current.beforeEls, nextLine],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        skipPostProcessRef.current = false;
        return;
      }

      // 4. Straight Line & Geometric Primitives live preview
      if (shapeDrawRef.current) {
        e.stopPropagation();
        const api = apiRef.current;
        if (!api) return;
        let endPt = querySnap(pt.scene).point;
        if (shapeDrawRef.current.tool === "line" && rulerState.active) {
          const rSnap = snapStrokePointToRulerEdge(
            rulerState,
            pt.scene,
            settings.pxPerCm,
            18 / Math.max(0.25, viewport.zoom)
          );
          if (rSnap.snapped) endPt = { x: rSnap.x, y: rSnap.y };
        }
        if (e.shiftKey && shapeDrawRef.current.tool !== "line") {
          const dx = endPt.x - shapeDrawRef.current.startPt.x;
          const dy = endPt.y - shapeDrawRef.current.startPt.y;
          const s = Math.max(Math.abs(dx), Math.abs(dy));
          endPt = {
            x: shapeDrawRef.current.startPt.x + (dx >= 0 ? s : -s),
            y: shapeDrawRef.current.startPt.y + (dy >= 0 ? s : -s),
          };
        }
        const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";
        const strokeWidth = Math.max(1, (penPresets[activePenIndex]?.width ?? 2) / 2);
        const preview =
          shapeDrawRef.current.tool === "line"
            ? buildStraightLineElement(
                shapeDrawRef.current.startPt,
                endPt,
                strokeColor,
                strokeWidth
              )
            : buildPrimitiveElement(
                shapeDrawRef.current.tool,
                shapeDrawRef.current.startPt,
                endPt,
                strokeColor,
                strokeWidth,
                polygonSides
              );
        shapeDrawRef.current.previewId = preview.id;
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: [...shapeDrawRef.current.beforeEls, preview],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        skipPostProcessRef.current = false;
        return;
      }

      // 5. Node / Vertex Edit drag or marquee
      if (nodeEditDragRef.current) {
        e.stopPropagation();
        const api = apiRef.current;
        if (!api) return;
        const drag = nodeEditDragRef.current;
        if (drag.mode === "move") {
          const snapped = querySnap(pt.scene).point;
          const dx = snapped.x - drag.lastPt.x;
          const dy = snapped.y - drag.lastPt.y;
          drag.lastPt = snapped;
          const handles = Array.from(selectedNodeKeysRef.current).map((k) => {
            const [elementId, idxStr] = k.split(":");
            return { elementId, pointIndex: Number(idxStr) };
          });
          const nextEls = moveSelectedNodes(
            api.getSceneElements(),
            handles,
            dx,
            dy,
            settings.pxPerCm
          );
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: nextEls,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
        } else {
          overlayStateRef.current.nodeMarqueeBox = {
            x1: drag.startPt.x,
            y1: drag.startPt.y,
            x2: pt.scene.x,
            y2: pt.scene.y,
          };
        }
        return;
      }

      // 6. Trim hover preview & snap hover feedback
      if (activeTool === "trim") {
        const api = apiRef.current;
        if (api) {
          const cand = findTrimCandidateAtPoint(
            api.getSceneElements(),
            pt.scene.x,
            pt.scene.y,
            14 / Math.max(0.25, viewport.zoom)
          );
          overlayStateRef.current.trimPreviewPoints = cand ? cand.previewPoints : null;
        }
      } else if (
        activeTool === "line" ||
        activeTool === "dim-length" ||
        activeTool === "dim-angle" ||
        activeTool === "circle" ||
        activeTool === "triangle" ||
        activeTool === "rectangle" ||
        activeTool === "polygon"
      ) {
        querySnap(pt.scene);
      } else {
        overlayStateRef.current.snapIndicator = null;
      }

      if (activeTool === "eraser") {
        overlayStateRef.current.eraserScreenPos = { x: pt.vx, y: pt.vy };
      }

      invalidateOverlayRef.current();

      if (laserActiveRef.current && activeTool === "laser") {
        e.stopPropagation();
        overlayStateRef.current.laserTrail.push({
          x: pt.scene.x,
          y: pt.scene.y,
          t: performance.now(),
        });
        return;
      }

      if (lassoActiveRef.current && activeTool === "lasso") {
        e.stopPropagation();
        overlayStateRef.current.lassoPoints.push({ x: pt.scene.x, y: pt.scene.y });
        return;
      }

      if (eraserStrokeActiveRef.current && activeTool === "eraser") {
        e.stopPropagation();
        const api = apiRef.current;
        if (!api || !eraserWorkingElementsRef.current) return;
        const step = applyVectorEraserAtPoint(
          eraserWorkingElementsRef.current,
          pt.scene.x,
          pt.scene.y,
          eraserRadius,
          eraserMode
        );
        if (step.changed) {
          eraserChangedRef.current = true;
          eraserWorkingElementsRef.current = step.elements;
          for (const el of step.elements) {
            if (el.type === "freedraw") knownFreeDrawIdsRef.current.add(el.id);
          }
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: step.elements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          skipPostProcessRef.current = false;
        }
      }
    },
    [activeTool, eraserMode, eraserRadius, getScenePointFromPointer]
  );

  const handleStagePointerUpCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const api = apiRef.current;
      invalidateOverlayRef.current();

      if (rulerDragRef.current) {
        rulerDragRef.current = null;
        e.stopPropagation();
        return;
      }

      if (compassDragRef.current) {
        const mode = compassDragRef.current.mode;
        compassDragRef.current = null;
        e.stopPropagation();
        if (mode === "nib-sweep" && api) {
          const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";
          const strokeWidth = Math.max(1, (penPresets[activePenIndex]?.width ?? 2) / 2);
          const arcEl = buildCompassArcElement({
            cx: compassState.cx,
            cy: compassState.cy,
            radiusPx: compassState.radiusPx,
            startAngleRad: compassState.startSweepRad,
            endAngleRad: compassState.sweepAngleRad,
            strokeColor,
            strokeWidth,
          });
          setCompassState((c) => ({ ...c, isSweeping: false }));
          api.updateScene({
            elements: [...api.getSceneElements(), arcEl],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          sceneStore.markDirty();
        }
        return;
      }

      if (rulerStrokeSnapRef.current && api) {
        const snapState = rulerStrokeSnapRef.current;
        rulerStrokeSnapRef.current = null;
        e.stopPropagation();
        const curEls = [...api.getSceneElements()];
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: snapState.beforeEls,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        api.updateScene({
          elements: curEls,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        skipPostProcessRef.current = false;
        sceneStore.markDirty();
        return;
      }

      if (shapeDrawRef.current && api) {
        const draw = shapeDrawRef.current;
        shapeDrawRef.current = null;
        e.stopPropagation();
        const curEls = [...api.getSceneElements()];
        skipPostProcessRef.current = true;
        api.updateScene({
          elements: draw.beforeEls,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        api.updateScene({
          elements: curEls,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        skipPostProcessRef.current = false;
        sceneStore.markDirty();
        return;
      }

      if (nodeEditDragRef.current && api) {
        const drag = nodeEditDragRef.current;
        nodeEditDragRef.current = null;
        e.stopPropagation();
        if (drag.mode === "move") {
          const finalEls = [...api.getSceneElements()];
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: drag.beforeEls,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          api.updateScene({
            elements: finalEls,
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          skipPostProcessRef.current = false;
          sceneStore.markDirty();
        } else if (overlayStateRef.current.nodeMarqueeBox) {
          const box = overlayStateRef.current.nodeMarqueeBox;
          overlayStateRef.current.nodeMarqueeBox = null;
          const handles = extractEditableNodes(
            api.getSceneElements(),
            selectedNodeKeysRef.current
          );
          const hits = findHandlesInBox(handles, box.x1, box.y1, box.x2, box.y2);
          for (const h of hits) {
            selectedNodeKeysRef.current.add(nodeHandleKey(h.elementId, h.pointIndex));
          }
          overlayStateRef.current.activeNodeHandles = extractEditableNodes(
            api.getSceneElements(),
            selectedNodeKeysRef.current
          );
          if (hits.length > 0) {
            showToast(`Selected ${hits.length} vertex node${hits.length === 1 ? "" : "s"}`);
          }
        }
        return;
      }

      if (laserActiveRef.current) {
        laserActiveRef.current = false;
        e.stopPropagation();
      }

      if (lassoActiveRef.current) {
        lassoActiveRef.current = false;
        e.stopPropagation();
        const pts = overlayStateRef.current.lassoPoints;
        overlayStateRef.current.lassoPoints = [];
        if (api && pts.length >= 3) {
          const hitIds = selectElementsInLasso(api.getSceneElements(), pts);
          if (hitIds.length > 0) {
            const selMap: Record<string, true> = {};
            for (const id of hitIds) selMap[id] = true;
            setActiveTool("select");
            api.setActiveTool({ type: "selection" });
            api.updateScene({
              appState: { selectedElementIds: selMap },
              captureUpdate: CaptureUpdateAction.NEVER,
            });
            showToast(`Selected ${hitIds.length} item${hitIds.length === 1 ? "" : "s"}`);
          }
        }
      }

      if (eraserStrokeActiveRef.current) {
        eraserStrokeActiveRef.current = false;
        e.stopPropagation();
        if (api && eraserChangedRef.current && eraserBeforeSnapshotRef.current && eraserWorkingElementsRef.current) {
          const finalElements = eraserWorkingElementsRef.current;
          // Restore pre-stroke snapshot silently, then apply final result with IMMEDIATELY so entire eraser stroke is 1 Undo step!
          skipPostProcessRef.current = true;
          api.updateScene({
            elements: eraserBeforeSnapshotRef.current,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          api.updateScene({
            elements: finalElements,
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          skipPostProcessRef.current = false;
          sceneStore.markDirty();
        }
        eraserBeforeSnapshotRef.current = null;
        eraserWorkingElementsRef.current = null;
        eraserChangedRef.current = false;
      }
    },
    [sceneStore, showToast]
  );

  const handleStagePointerCancelCapture = useCallback(() => {
    const api = apiRef.current;
    rulerDragRef.current = null;
    if (compassDragRef.current) {
      compassDragRef.current = null;
      setCompassState((c) => ({ ...c, isSweeping: false }));
    }
    if (rulerStrokeSnapRef.current && api) {
      const prev = rulerStrokeSnapRef.current.beforeEls;
      rulerStrokeSnapRef.current = null;
      skipPostProcessRef.current = true;
      api.updateScene({ elements: prev, captureUpdate: CaptureUpdateAction.NEVER });
      skipPostProcessRef.current = false;
    }
    if (shapeDrawRef.current && api) {
      const prev = shapeDrawRef.current.beforeEls;
      shapeDrawRef.current = null;
      skipPostProcessRef.current = true;
      api.updateScene({ elements: prev, captureUpdate: CaptureUpdateAction.NEVER });
      skipPostProcessRef.current = false;
    }
    if (nodeEditDragRef.current && api) {
      const prev = nodeEditDragRef.current.beforeEls;
      nodeEditDragRef.current = null;
      skipPostProcessRef.current = true;
      api.updateScene({ elements: prev, captureUpdate: CaptureUpdateAction.NEVER });
      skipPostProcessRef.current = false;
    }
    if (eraserStrokeActiveRef.current && api && eraserBeforeSnapshotRef.current) {
      const prev = eraserBeforeSnapshotRef.current;
      skipPostProcessRef.current = true;
      api.updateScene({ elements: prev, captureUpdate: CaptureUpdateAction.NEVER });
      skipPostProcessRef.current = false;
    }
    eraserStrokeActiveRef.current = false;
    eraserBeforeSnapshotRef.current = null;
    eraserWorkingElementsRef.current = null;
    eraserChangedRef.current = false;
    lassoActiveRef.current = false;
    laserActiveRef.current = false;
    overlayStateRef.current.lassoPoints = [];
    overlayStateRef.current.nodeMarqueeBox = null;
    overlayStateRef.current.eraserScreenPos = null;
    overlayStateRef.current.snapIndicator = null;
    overlayStateRef.current.trimPreviewPoints = null;
    invalidateOverlayRef.current();
  }, []);

  const handleStageDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const api = apiRef.current;
    if (!api) return;
    const st = api.getAppState();
    const ids = Object.keys(st.selectedElementIds);
    if (ids.length !== 1) return;
    const el = api.getSceneElements().find((item) => item.id === ids[0]);
    if (!el || el.isDeleted) return;

    if (el.type === "text") {
      const txt = el as ExcalidrawTextElement;
      const rect = e.currentTarget.getBoundingClientRect();
      const vp = sceneToViewport(
        { x: txt.x, y: txt.y },
        { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
      );
      e.preventDefault();
      e.stopPropagation();
      setTextEditorState({
        editingElementId: txt.id,
        sceneX: txt.x,
        sceneY: txt.y,
        screenX: rect.left + vp.x,
        screenY: rect.top + vp.y,
        initialText: txt.text,
        initialFontSize: txt.fontSize,
        initialFontFamily: txt.fontFamily,
        initialColor: txt.strokeColor,
      });
      activatePopover("text");
      return;
    }

    const custom = parseCustomData(el.customData);
    if (custom?.kind === "latex") {
      const rect = e.currentTarget.getBoundingClientRect();
      const vp = sceneToViewport(
        { x: el.x, y: el.y },
        { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
      );
      e.preventDefault();
      e.stopPropagation();
      setLatexEditorState({
        editingElementId: el.id,
        sceneX: el.x,
        sceneY: el.y,
        screenX: rect.left + vp.x,
        screenY: rect.top + vp.y,
        initialTex: custom.tex,
        initialColor: custom.color,
        initialFontSize: custom.fontSize,
      });
      activatePopover("latex");
      return;
    }

    if (custom?.kind === "graph") {
      e.preventDefault();
      e.stopPropagation();
      setGraphModalState({
        editingElementId: el.id,
        initialData: custom,
      });
    }
  }, []);

  const handleCommitText = useCallback(
    (payload: {
      text: string;
      fontSize: number;
      fontFamily: FontFamilyValues;
      color: string;
    }) => {
      const api = apiRef.current;
      if (!api || !textEditorState) return;
      const existing = api.getSceneElements();

      if (textEditorState.editingElementId) {
        const updated = existing.map((el) => {
          if (el.id !== textEditorState.editingElementId) return el;
          const lines = payload.text.split("\n");
          const maxChars = Math.max(...lines.map((l) => l.length), 1);
          return {
            ...el,
            text: payload.text,
            originalText: payload.text,
            fontSize: payload.fontSize,
            fontFamily: payload.fontFamily,
            strokeColor: payload.color,
            width: Math.max(24, maxChars * payload.fontSize * 0.6),
            height: Math.max(payload.fontSize * 1.25, lines.length * payload.fontSize * 1.25),
            version: el.version + 1,
            versionNonce: Math.floor(Math.random() * 2147483647),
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

        const existing = api.getSceneElements();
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
              version: el.version + 1,
              versionNonce: Math.floor(Math.random() * 2147483647),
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

      const existing = api.getSceneElements();
      if (graphModalState.editingElementId) {
        const updated = existing.map((el) => {
          if (el.id !== graphModalState.editingElementId) return el;
          return {
            ...el,
            fileId,
            customData: data,
            version: el.version + 1,
            versionNonce: Math.floor(Math.random() * 2147483647),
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

  // SelectionBar actions
  const selectedElements = useMemo(() => {
    const ids = new Set(Object.keys(selectedIds).filter((id) => selectedIds[id]));
    if (ids.size === 0) return [];
    return sceneElements.filter((e) => !e.isDeleted && ids.has(e.id));
  }, [sceneElements, selectedIds]);

  const selectionBoundsViewport = useMemo(() => {
    if (selectedElements.length === 0) return null;
    const [minX, minY, maxX, maxY] = getCommonBounds(
      selectedElements as Parameters<typeof getCommonBounds>[0]
    );
    const tl = sceneToViewport({ x: minX, y: minY }, viewport);
    const br = sceneToViewport({ x: maxX, y: maxY }, viewport);
    return {
      x: tl.x,
      y: tl.y,
      width: Math.max(10, br.x - tl.x),
      height: Math.max(10, br.y - tl.y),
    };
  }, [selectedElements, viewport]);

  const updateSelectedElements = useCallback(
    (updater: (el: ExcalidrawElement) => ExcalidrawElement) => {
      const api = apiRef.current;
      if (!api) return;
      const selSet = new Set(selectedElements.map((e) => e.id));
      const next = api.getSceneElements().map((el) => {
        if (!selSet.has(el.id)) return el;
        return {
          ...updater(el),
          version: el.version + 1,
          versionNonce: Math.floor(Math.random() * 2147483647),
          updated: Date.now(),
        };
      });
      api.updateScene({
        elements: next,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      sceneStore.markDirty();
    },
    [sceneStore, selectedElements]
  );

  const handleDuplicateSelected = useCallback(() => {
    const api = apiRef.current;
    if (!api || selectedElements.length === 0) return;
    const clones: ExcalidrawElement[] = selectedElements.map((el) => {
      const id = `dup_${Math.random().toString(36).slice(2, 10)}`;
      if (el.type === "freedraw") knownFreeDrawIdsRef.current.add(id);
      return {
        ...el,
        id,
        x: el.x + 24,
        y: el.y + 24,
        locked: false,
        version: 1,
        versionNonce: Math.floor(Math.random() * 2147483647),
        updated: Date.now(),
      };
    });
    const newSel: Record<string, true> = {};
    for (const c of clones) newSel[c.id] = true;
    api.updateScene({
      elements: [...api.getSceneElements(), ...clones],
      appState: { selectedElementIds: newSel },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    sceneStore.markDirty();
  }, [sceneStore, selectedElements]);

  const handleUnlockElement = useCallback(
    (elementId: string) => {
      const api = apiRef.current;
      if (!api) return;
      const next = api
        .getSceneElements()
        .map((el) => (el.id === elementId ? { ...el, locked: false } : el));
      api.updateScene({
        elements: next,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      sceneStore.markDirty();
      showToast("Element unlocked");
    },
    [sceneStore, showToast]
  );

  // Image insertion
  const handleTriggerInsertImage = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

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
          file?.path ?? `${docMeta.title}.excalinote.md`,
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
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
        const width = Math.round(naturalW * scale);
        const height = Math.round(naturalH * scale);

        const api = apiRef.current;
        const st = api.getAppState();
        const centerScene = viewportToScene(
          { x: (st.width || 800) / 2, y: (st.height || 600) / 2 },
          { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
        );

        const fileData: BinaryFileData = {
          id: saved.fileId,
          mimeType: mime as BinaryFileData["mimeType"],
          dataURL: saved.dataURL as DataURL,
          created: Date.now(),
        };
        api.addFiles([fileData]);

        const imgEls = convertToExcalidrawElements([
          {
            type: "image",
            x: centerScene.x - width / 2,
            y: centerScene.y - height / 2,
            width,
            height,
            fileId: saved.fileId,
            status: "saved",
          },
        ]);

        api.updateScene({
          elements: [...api.getSceneElements(), ...imgEls],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        setActiveTool("select");
        api.setActiveTool({ type: "selection" });
        sceneStore.markDirty();
        showToast("Image inserted");
      } catch (err) {
        showToast(`Image failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [assetManager, docMeta.title, file?.path, sceneStore, showToast]
  );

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
      } ${isBottomDock ? "en-dock-bottom" : "en-dock-top"}`}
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
        onChange={(e) => void handleOpenPdfPicked(e)}
      />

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
          geometryOpen={geometryOpen}
          onToggleGeometry={() => setGeometryOpen((v) => !v)}
          onOpenGraphModal={() => {
            closeAllPopovers();
            setGraphModalState({ editingElementId: null, initialData: null });
          }}
          onInsertImage={handleTriggerInsertImage}
          onToggleThemePopover={() =>
            activatePopover(openPopover === "theme" ? "none" : "theme")
          }
          pressureEnabled={pressureEnabled}
          onTogglePressure={() => {
            const next = !pressureEnabled;
            setPressureEnabled(next);
            void onUpdateSettings({ pressureSensitivity: next });
            showToast(
              next
                ? "Pressure sensitivity enabled"
                : "Constant stroke width (pressure off)"
            );
          }}
          stylusOnly={stylusOnly}
          onToggleStylusOnly={() => {
            const next = !stylusOnly;
            setStylusOnly(next);
            void onUpdateSettings({ stylusOnly: next });
            showToast(
              next
                ? settings.touchPansInStylusOnly
                  ? "Stylus Only enabled (1-finger touch pans)"
                  : "Stylus Only mode enabled (touch ignored)"
                : "Touch & Stylus input enabled"
            );
          }}
          onExportPdf={() => void handleExportPdf()}
          themeSwatchColor={resolvedTheme.swatch}
        />

        {openPopover === "pen" && penPresets[penPopoverIndex] && (
          <PenPopover
            preset={penPresets[penPopoverIndex]}
            presetIndex={penPopoverIndex}
            onChange={(updated) => handleUpdatePenPreset(penPopoverIndex, updated)}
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

        <GeometryToolbar
          open={geometryOpen}
          activeTool={activeTool}
          onSelectTool={(t) => handleSelectTool(t, activeTool === t)}
          polygonSides={polygonSides}
          onChangePolygonSides={setPolygonSides}
          ruler={rulerState}
          onToggleRuler={() => {
            setRulerState((r) => {
              const next = !r.active;
              if (next && apiRef.current) {
                const st = apiRef.current.getAppState();
                const center = viewportToScene(
                  { x: (st.width || 800) / 2, y: (st.height || 600) / 2 },
                  { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
                );
                return {
                  ...r,
                  active: true,
                  x: center.x - r.lengthPx / 2,
                  y: center.y,
                };
              }
              return { ...r, active: next };
            });
          }}
          onChangeRuler={(patch) => setRulerState((r) => ({ ...r, ...patch }))}
          compass={compassState}
          onToggleCompass={() => {
            setCompassState((c) => {
              const next = !c.active;
              if (next && apiRef.current) {
                const st = apiRef.current.getAppState();
                const center = viewportToScene(
                  { x: (st.width || 800) / 2, y: (st.height || 600) / 2 },
                  { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
                );
                return { ...c, active: true, cx: center.x, cy: center.y };
              }
              return { ...c, active: next };
            });
          }}
          onChangeCompass={(patch) => setCompassState((c) => ({ ...c, ...patch }))}
          onDrawFullCompassCircle={() => {
            const api = apiRef.current;
            if (!api) return;
            const strokeColor = penPresets[activePenIndex]?.color ?? "#38bdf8";
            const strokeWidth = Math.max(1, (penPresets[activePenIndex]?.width ?? 2) / 2);
            const circleEl = buildCompassArcElement({
              cx: compassState.cx,
              cy: compassState.cy,
              radiusPx: compassState.radiusPx,
              startAngleRad: 0,
              endAngleRad: Math.PI * 2,
              strokeColor,
              strokeWidth,
            });
            api.updateScene({
              elements: [...api.getSceneElements(), circleEl],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
            sceneStore.markDirty();
            showToast("Compass circle drawn");
          }}
          pxPerCm={settings.pxPerCm}
          magneticSnap={magneticSnap}
          onToggleMagneticSnap={() => {
            const next = !magneticSnap;
            setMagneticSnap(next);
            void onUpdateSettings({ magneticSnap: next });
            showToast(next ? "Magnetic Snap enabled" : "Magnetic Snap disabled");
          }}
          onOpenGraphModal={() =>
            setGraphModalState({ editingElementId: null, initialData: null })
          }
        />
      </div>

      <div className="en-workspace-body">
        <FileDrawer
          app={obsidianApp}
          open={openPopover === "file-drawer"}
          currentFilePath={file?.path ?? null}
          pinnedFolder={settings.pinnedFolder}
          onPinFolder={(folderPath) => {
            void onUpdateSettings({ pinnedFolder: folderPath });
            showToast(folderPath ? `Pinned: ${folderPath}` : "Folder unpinned");
          }}
          onCreateNewNote={(folderPath) => {
            activatePopover("none");
            onCreateNewNote(folderPath);
          }}
          onOpenNote={(targetFile) => {
            activatePopover("none");
            onOpenNoteFile(targetFile);
          }}
          onImportExcalidraw={(targetFile) => {
            activatePopover("none");
            onImportExcalidraw(targetFile);
          }}
          onOpenPdf={() => pdfInputRef.current?.click()}
          onClose={() => activatePopover("none")}
        />

        <div
          ref={stageRef}
          className="excalinote-canvas-stage"
          onPointerDownCapture={handleStagePointerDownCapture}
          onPointerMoveCapture={handleStagePointerMoveCapture}
          onPointerUpCapture={handleStagePointerUpCapture}
          onPointerCancelCapture={handleStagePointerCancelCapture}
          onLostPointerCapture={handleStagePointerCancelCapture}
          onPointerLeave={() => {
            overlayStateRef.current.eraserScreenPos = null;
            invalidateOverlayRef.current();
          }}
          onDoubleClick={handleStageDoubleClick}
        >
          <Excalidraw
            excalidrawAPI={handleApiReady}
            initialData={{
              elements: initialDoc.elements,
              appState: {
                ...initialDoc.appState,
                theme: resolvedTheme.excalidrawTheme,
                viewBackgroundColor: resolvedTheme.canvasBg,
              } as Partial<AppState>,
              files: initialBinaryFiles,
            }}
            onChange={handleSceneChange}
            theme={resolvedTheme.excalidrawTheme}
            handleKeyboardGlobally={false}
            detectScroll={false}
            renderTopRightUI={() => null}
            UIOptions={{
              canvasActions: {
                changeViewBackgroundColor: false,
                clearCanvas: false,
                export: false,
                loadScene: false,
                saveToActiveFile: false,
                toggleTheme: false,
                saveAsImage: false,
              },
              tools: {
                image: true,
              },
            }}
          />

          <OverlayCanvas
            viewport={viewport}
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
            viewport={viewport}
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
            boundsViewport={selectionBoundsViewport}
            containerWidth={stageSize.width}
            containerHeight={stageSize.height}
            onChangeColor={(c) =>
              updateSelectedElements((el) => ({ ...el, strokeColor: c }))
            }
            onChangeStrokeWidth={(w) =>
              updateSelectedElements((el) => ({ ...el, strokeWidth: w }))
            }
            onRotateBy={(deg) => {
              const rad = (deg * Math.PI) / 180;
              updateSelectedElements((el) => ({
                ...el,
                angle: ((el.angle || 0) + rad) as ExcalidrawElement["angle"],
              }));
            }}
            onDuplicate={handleDuplicateSelected}
            onToggleLock={() => {
              const allLocked = selectedElements.every((e) => e.locked);
              updateSelectedElements((el) => ({ ...el, locked: !allLocked }));
            }}
            onDelete={handleDeleteSelected}
          />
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
          onChooseTemplateFile={handleChooseTemplateFile}
          onSave={(p) => void handleApplyPageSettings(p)}
          onClose={() => setPageSettingsOpen(false)}
        />
      )}

      <PageStrip
        visible={pageConfig.mode === "page"}
        currentPage={currentPage}
        pageCount={pageConfig.pageCount}
        onJumpToPage={handleJumpToPage}
        onAddPage={() => void handleAddPage()}
        onDuplicatePage={handleDuplicatePage}
        onDeletePage={handleDeletePage}
        onMovePage={handleMovePage}
      />

      <ZoomControl
        zoom={viewport.zoom}
        onZoomIn={() => handleZoomBy(1.2)}
        onZoomOut={() => handleZoomBy(1 / 1.2)}
        onResetZoom={() => handleSetZoomExact(1)}
        onSetZoom={handleSetZoomExact}
        onFitToContent={handleFitToContent}
        onFitToPage={() => handleJumpToPage(currentPage)}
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
