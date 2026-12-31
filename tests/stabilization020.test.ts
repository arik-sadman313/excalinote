import { describe, expect, it, vi } from "vitest";
// @ts-ignore - Vitest runs in Node while tsconfig omits @types/node to keep plugin source browser-only
import fs from "node:fs";
// @ts-ignore - Vitest runs in Node while tsconfig omits @types/node to keep plugin source browser-only
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { act } from "react";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { DEFAULT_PEN_PRESETS, DEFAULT_SETTINGS } from "../src/settings";
import { isInteractiveUiTarget } from "../src/core/inputUtils";
import { attachInputRouter } from "../src/input/inputRouter";
import { attachShortcuts } from "../src/input/shortcuts";
import { applyVectorEraserAtPoint, doesCircleHitElement } from "../src/tools/vectorEraser";
import { rotateElementsAroundCommonCenter } from "../src/components/SelectionBar";
import { ExcaliNoteView } from "../src/views/ExcaliNoteView";
import ExcaliNotePlugin from "../src/main";
import { ExportPopover } from "../src/components/ExportPopover";
import { createDefaultDocument, pruneOrphanedBinaryFiles } from "../src/core/fileFormat";
import { SceneStore } from "../src/core/sceneStore";
import { CadToolsModule } from "../src/modules/cad/CadToolsModule";
import { useCadController } from "../src/modules/cad/useCadController";
import { PrimaryToolbar } from "../src/components/PrimaryToolbar";
import { createViewportStore } from "../src/hooks/useViewportStore";

function makePointerEvent(
  type: string,
  props: {
    pointerId: number;
    pointerType: string;
    clientX: number;
    clientY: number;
    button?: number;
    buttons?: number;
  }
): PointerEvent {
  const EvCtor = typeof PointerEvent !== "undefined" ? PointerEvent : Event;
  const ev = new EvCtor(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(ev, {
    pointerId: { value: props.pointerId },
    pointerType: { value: props.pointerType },
    clientX: { value: props.clientX },
    clientY: { value: props.clientY },
    button: { value: props.button ?? 0 },
    buttons: { value: props.buttons ?? 1 },
  });
  return ev;
}

describe("0.2.0 Architecture Stabilization Verification", () => {
  it("isInteractiveUiTarget blocks canvas interception across all UI surfaces including scrollbars, SelectionBar, lock badge, toolbar, popovers, modals", () => {
    const selectors = [
      ["div", "en-scrollbar"],
      ["div", "en-selection-bar"],
      ["button", "en-lock-badge"],
      ["div", "en-toolbar"],
      ["div", "en-toolbar-primary"],
      ["div", "en-toolbar-geometry"],
      ["div", "en-toolbar-dock"],
      ["div", "en-popover"],
      ["div", "en-modal"],
      ["div", "en-drawer"],
      ["aside", "en-file-drawer"],
      ["div", "en-zoom-bar"],
      ["div", "en-zoom-wrap"],
      ["div", "en-zoom-pill"],
      ["div", "en-page-strip"],
      ["button", ""],
      ["input", ""],
      ["textarea", ""],
      ["select", ""],
      ["label", ""],
    ] as const;

    for (const [tag, cls] of selectors) {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      const text = document.createTextNode("inner");
      el.appendChild(text);
      expect(isInteractiveUiTarget(el), `Failed on ${tag}.${cls}`).toBe(true);
      expect(isInteractiveUiTarget(text), `Failed on text inside ${tag}.${cls}`).toBe(true);
    }

    const stage = document.createElement("canvas");
    stage.className = "excalidraw__canvas";
    expect(isInteractiveUiTarget(stage)).toBe(false);
    expect(isInteractiveUiTarget(null)).toBe(false);
  });

  it("supports single-popover dismissal without blocking docked desktop FileDrawer or dropping stray canvas dots", () => {
    const host = document.createElement("div");
    const canvas = document.createElement("canvas");
    host.appendChild(canvas);
    document.body.appendChild(host);

    let blocking = true;
    const onDismiss = vi.fn(() => {
      blocking = false;
    });
    let canvasSawDown = false;
    canvas.addEventListener("pointerdown", () => {
      canvasSawDown = true;
    });

    const detach = attachInputRouter(host, {
      getApi: () => null,
      isStylusOnly: () => false,
      hasBlockingPopover: () => blocking,
      onDismissPopover: onDismiss,
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onBarrelToggleEraser: vi.fn(),
    });

    // When floating popover is open, tapping canvas dismisses it & stops dot creation
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 1,
        pointerType: "pen",
        clientX: 120,
        clientY: 160,
      })
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(canvasSawDown).toBe(false);

    // When docked FileDrawer is open (hasBlockingPopover === false), canvas strokes flow normally
    blocking = false;
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 2,
        pointerType: "pen",
        clientX: 120,
        clientY: 160,
      })
    );
    expect(canvasSawDown).toBe(true);

    detach();
    host.remove();
  });

  it("enables Stylus Only 1-finger touch pan without blocking 2-finger pinch gestures and never steals focus on stage", () => {
    const host = document.createElement("div");
    const canvas = document.createElement("canvas");
    host.appendChild(canvas);
    document.body.appendChild(host);

    let scrollX = 0;
    let scrollY = 0;
    let cacheIgnore = false;
    const updateScene = vi.fn((u: { appState?: Record<string, unknown> }) => {
      if (typeof u.appState?.scrollX === "number") scrollX = u.appState.scrollX;
      if (typeof u.appState?.scrollY === "number") scrollY = u.appState.scrollY;
      if (typeof u.appState?.shouldCacheIgnoreZoom === "boolean") {
        cacheIgnore = u.appState.shouldCacheIgnoreZoom;
      }
    });

    const fakeApi = {
      getAppState: () => ({
        scrollX,
        scrollY,
        zoom: { value: 1 },
        shouldCacheIgnoreZoom: cacheIgnore,
        selectedElementIds: {},
      }),
      getSceneElements: () => [],
      updateScene,
    } as never;

    const detachRouter = attachInputRouter(host, {
      getApi: () => fakeApi,
      isStylusOnly: () => true,
      touchPansInStylusOnly: () => true,
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onBarrelToggleEraser: vi.fn(),
    });

    const detachShortcuts = attachShortcuts(host, canvas, {
      getApi: () => fakeApi,
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onDeleteSelected: vi.fn(),
      onEscape: vi.fn(),
      onAdjustPenWidth: vi.fn(),
      onCyclePenPreset: vi.fn(),
      onTempHandStart: vi.fn(),
      onTempHandEnd: vi.fn(),
    });

    // Finger 1 pans canvas smoothly
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 50, clientY: 50 })
    );
    window.dispatchEvent(
      makePointerEvent("pointermove", { pointerId: 1, pointerType: "touch", clientX: 70, clientY: 90 })
    );
    expect(scrollX).toBeCloseTo(20, 4);
    expect(scrollY).toBeCloseTo(40, 4);
    expect(cacheIgnore).toBe(true);

    // Finger 2 arrives -> ends 1-finger pan cleanly and yields multi-touch to Excalidraw
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 150, clientY: 150 })
    );
    expect(cacheIgnore).toBe(false);

    detachRouter();
    detachShortcuts();
    host.remove();
  });

  it("emits isDeleted tombstones on whole-stroke erase and skips hollow rotated shape empty interiors", () => {
    const [hollowRect] = convertToExcalidrawElements([
      {
        type: "rectangle",
        x: 100,
        y: 100,
        width: 120,
        height: 80,
        backgroundColor: "transparent",
        angle: Math.PI / 4,
      },
    ]);

    // Empty center of hollow rectangle must NOT trigger hit
    expect(doesCircleHitElement(hollowRect, 160, 140, 8)).toBe(false);

    // Unrotated top-left AABB corner (far from rotated perimeter) must NOT trigger hit
    expect(doesCircleHitElement(hollowRect, 100, 100, 5)).toBe(false);

    // Top rotated edge midpoint (160, 140 + (0, -40) rotated by +45deg = (160 + 28.28, 140 - 28.28)) hits cleanly
    const hitRes = applyVectorEraserAtPoint([hollowRect], 188, 112, 10, "whole-stroke");
    expect(hitRes.changed).toBe(true);
    expect(hitRes.elements).toHaveLength(1);
    expect(hitRes.elements[0].id).toBe(hollowRect.id);
    expect(hitRes.elements[0].isDeleted).toBe(true);
  });

  it("rotates multi-element selections around their common bounding center", () => {
    const [leftBox, rightBox] = convertToExcalidrawElements([
      { type: "rectangle", x: 0, y: 80, width: 40, height: 40 },
      { type: "rectangle", x: 160, y: 80, width: 40, height: 40 },
    ]);
    // Centers at (20, 100) and (180, 100) => common center at (100, 100)
    const rotated = rotateElementsAroundCommonCenter(
      [leftBox, rightBox],
      new Set([leftBox.id, rightBox.id]),
      90
    );
    const leftNextCx = rotated[0].x + rotated[0].width / 2;
    const leftNextCy = rotated[0].y + rotated[0].height / 2;
    const rightNextCx = rotated[1].x + rotated[1].width / 2;
    const rightNextCy = rotated[1].y + rotated[1].height / 2;

    // (20, 100) rotated +90deg around (100, 100) -> (100, 20); (180, 100) -> (100, 180)
    expect(leftNextCx).toBeCloseTo(100, 4);
    expect(leftNextCy).toBeCloseTo(20, 4);
    expect(rightNextCx).toBeCloseTo(100, 4);
    expect(rightNextCy).toBeCloseTo(180, 4);
    expect(rotated[0].angle).toBeCloseTo(Math.PI / 2, 5);
  });

  it("returns live dirty scene data from ExcaliNoteView.getViewData(), prunes orphaned math files, keeps clean Page Mode baseline, and hides excalinote-view title", () => {
    const fakeLeaf = { app: {} } as never;
    const view = new ExcaliNoteView(fakeLeaf, {} as never);
    expect(view.getDisplayText()).toBe("ExcaliNote");
    expect(view.getDisplayText()).not.toBe("excalinote-view");

    const baseDoc = createDefaultDocument("Geometry Test");
    const [liveEl] = convertToExcalidrawElements([
      { type: "rectangle", x: 10, y: 20, width: 100, height: 50 },
    ]);

    // Register live snapshot getter via internal hook contract
    (
      view as unknown as {
        liveSnapshotGetter: (() => {
          snapshot: {
            elements: readonly ExcalidrawElement[];
            appState: Record<string, unknown>;
            files: Record<string, never>;
          };
          docMeta: typeof baseDoc.metadata;
          pageConfig: typeof baseDoc.pageConfig;
        }) | null;
      }
    ).liveSnapshotGetter = () => ({
      snapshot: {
        elements: [liveEl],
        appState: {
          viewBackgroundColor: "#0b1120",
          scrollX: 12,
          scrollY: 34,
          zoom: { value: 1 },
          gridSize: null,
          theme: "light",
        },
        files: {},
      },
      docMeta: baseDoc.metadata,
      pageConfig: baseDoc.pageConfig,
    });

    const serialized = view.getViewData();
    expect(serialized).toContain(liveEl.id);

    const pruned = pruneOrphanedBinaryFiles(
      [
        { isDeleted: false, fileId: "latex_live" },
        { isDeleted: true, fileId: "latex_stale" },
      ],
      {
        latex_live: { id: "latex_live" },
        latex_stale: { id: "latex_stale" },
        graph_stale: { id: "graph_stale" },
        "att-keep": { id: "att-keep" },
      }
    );
    expect(Object.keys(pruned).sort()).toEqual(["att-keep", "latex_live"]);

    const statuses: string[] = [];
    const store = new SceneStore(
      async () => {},
      (st) => statuses.push(st),
      800
    );
    store.markCleanBaseline([liveEl], {});
    expect(store.handleSceneContentChange([liveEl], {})).toBe(false);
    expect(statuses[statuses.length - 1]).toBe("saved");
    store.dispose();
  });

  it("defaults cadBetaEnabled to true, gates CadToolsModule & PrimaryToolbar when disabled, and keeps ViewportStore zero-re-render safe", () => {
    expect(DEFAULT_SETTINGS.cadBetaEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.settingsSchemaVersion).toBe(2);
    expect(DEFAULT_SETTINGS.strokeSmoothing).toBe(false);

    const cadOffHtml = renderToStaticMarkup(
      React.createElement(CadToolsModule, {
        cadBetaEnabled: false,
        open: true,
        activeTool: "pen",
        onSelectTool: vi.fn(),
        polygonSides: 5,
        onChangePolygonSides: vi.fn(),
        ruler: {
          active: false,
          x: 0,
          y: 0,
          angleDeg: 0,
          lengthPx: 300,
          angleLocked: false,
          lengthLocked: false,
        },
        onToggleRuler: vi.fn(),
        onChangeRuler: vi.fn(),
        compass: {
          active: false,
          cx: 0,
          cy: 0,
          radiusPx: 100,
          radiusLocked: false,
          sweepAngleRad: 0,
          isSweeping: false,
          startSweepRad: 0,
        },
        onToggleCompass: vi.fn(),
        onChangeCompass: vi.fn(),
        onDrawFullCompassCircle: vi.fn(),
        pxPerCm: 37.8,
        magneticSnap: true,
        onToggleMagneticSnap: vi.fn(),
        onOpenGraphModal: vi.fn(),
      })
    );
    expect(cadOffHtml).toBe("");

    const primaryDefaultHtml = renderToStaticMarkup(
      React.createElement(PrimaryToolbar, {
        activeTool: "pen",
        onSelectTool: vi.fn(),
        drawerOpen: false,
        onToggleDrawer: vi.fn(),
        pageConfig: {
          mode: "infinite",
          pageSize: "a4-portrait",
          pageWidthPx: 794,
          pageHeightPx: 1123,
          paperTheme: "dark",
          pageCount: 1,
        },
        onOpenPageSettings: vi.fn(),
        canUndo: false,
        canRedo: false,
        onUndo: vi.fn(),
        onRedo: vi.fn(),
        penPresets: DEFAULT_PEN_PRESETS,
        activePenIndex: 0,
        onSelectPenPreset: vi.fn(),
        geometryOpen: false,
        onToggleGeometry: vi.fn(),
        onOpenGraphModal: vi.fn(),
        onInsertImage: vi.fn(),
        onToggleThemePopover: vi.fn(),
        themeSwatchColor: "#0b1120",
        pressureEnabled: true,
        onTogglePressure: vi.fn(),
        stylusOnly: false,
        onToggleStylusOnly: vi.fn(),
        onExportPdf: vi.fn(),
      })
    );
    expect(primaryDefaultHtml).toContain("en-cad-toggle-btn");
    expect(primaryDefaultHtml).toContain('aria-label="Hand / Pan Tool"');

    const primaryDisabledHtml = renderToStaticMarkup(
      React.createElement(PrimaryToolbar, {
        activeTool: "pen",
        onSelectTool: vi.fn(),
        drawerOpen: false,
        onToggleDrawer: vi.fn(),
        pageConfig: {
          mode: "infinite",
          pageSize: "a4-portrait",
          pageWidthPx: 794,
          pageHeightPx: 1123,
          paperTheme: "dark",
          pageCount: 1,
        },
        onOpenPageSettings: vi.fn(),
        canUndo: false,
        canRedo: false,
        onUndo: vi.fn(),
        onRedo: vi.fn(),
        penPresets: DEFAULT_PEN_PRESETS,
        activePenIndex: 0,
        onSelectPenPreset: vi.fn(),
        cadBetaEnabled: false,
        geometryOpen: false,
        onToggleGeometry: vi.fn(),
        onOpenGraphModal: vi.fn(),
        onInsertImage: vi.fn(),
        onToggleThemePopover: vi.fn(),
        themeSwatchColor: "#0b1120",
        pressureEnabled: true,
        onTogglePressure: vi.fn(),
        stylusOnly: false,
        onToggleStylusOnly: vi.fn(),
        onExportPdf: vi.fn(),
      })
    );
    expect(primaryDisabledHtml).not.toContain("en-cad-toggle-btn");

    const vpStore = createViewportStore({ scrollX: 0, scrollY: 0, zoom: 1 });
    let updates = 0;
    const unsub = vpStore.subscribe(() => {
      updates += 1;
    });
    vpStore.setViewport(100, -50, 1.5);
    expect(updates).toBe(1);
    expect(vpStore.getSnapshot()).toEqual({ scrollX: 100, scrollY: -50, zoom: 1.5 });
    vpStore.setViewport(100, -50, 1.5);
    expect(updates).toBe(1);
    unsub();
  });

  it("reads updated compassState & rulerState from latestRef inside useCadController without stale pointerup closures", async () => {
    const host = document.createElement("div");
    host.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 } as DOMRect);
    document.body.appendChild(host);

    const committed: ExcalidrawElement[][] = [];
    const onShowToast = vi.fn();
    const fakeApi = {
      getAppState: () => ({ scrollX: 0, scrollY: 0, zoom: { value: 1 }, gridSize: null }),
      getSceneElements: () => [],
      getSceneElementsIncludingDeleted: () => [],
      updateScene: vi.fn((payload: { elements?: ExcalidrawElement[] }) => {
        if (payload.elements) committed.push(payload.elements);
      }),
    } as never;

    const overlayStateRef = {
      current: {
        eraserScreenPos: null,
        eraserRadiusPx: 20,
        laserTrail: [],
        lassoPoints: [],
        snapIndicator: null,
        ruler: {
          active: false,
          x: 0,
          y: 0,
          angleDeg: 0,
          lengthPx: 300,
          angleLocked: false,
          lengthLocked: false,
        },
        compass: {
          active: true,
          cx: 200,
          cy: 200,
          radiusPx: 100,
          radiusLocked: true,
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
      },
    };

    const Harness: React.FC = () => {
      const stageRef = React.useRef<HTMLDivElement | null>(host);
      const apiRef = React.useRef(fakeApi);
      const [ruler, setRuler] = React.useState(overlayStateRef.current.ruler);
      const [compass, setCompass] = React.useState(overlayStateRef.current.compass);
      useCadController({
        cadBetaEnabled: true,
        stageRef,
        apiRef,
        overlayStateRef,
        invalidateOverlay: () => {},
        activeTool: "pen",
        stylusOnly: false,
        magneticSnap: false,
        pxPerCm: 37.8,
        polygonSides: 5,
        penPresets: DEFAULT_PEN_PRESETS,
        activePenIndex: 0,
        rulerState: ruler,
        setRulerState: setRuler,
        compassState: compass,
        setCompassState: setCompass,
        hasBlockingPopover: () => false,
        onShowToast,
      });
      return null;
    };

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    // Hit compass nib at (200 + 100, 200)
    await act(async () => {
      host.dispatchEvent(
        makePointerEvent("pointerdown", { pointerId: 1, pointerType: "pen", clientX: 300, clientY: 200 })
      );
      window.dispatchEvent(
        makePointerEvent("pointermove", { pointerId: 1, pointerType: "pen", clientX: 200, clientY: 300 })
      );
      window.dispatchEvent(
        makePointerEvent("pointerup", { pointerId: 1, pointerType: "pen", clientX: 200, clientY: 300 })
      );
    });

    expect(onShowToast).not.toHaveBeenCalled();
    expect(committed.length).toBeGreaterThan(0);
    const createdArc = committed[committed.length - 1][0];
    expect((createdArc.customData as { primitive?: string })?.primitive).toBe("arc");

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("synchronizes Excalidraw penMode with stylusOnly when Excalidraw flips penMode true on pen contact", async () => {
    const { ExcalidrawStage } = await import("../src/components/ExcalidrawStage");
    const stageSrc = fs.readFileSync(
      path.join(path.resolve("."), "src/components/ExcalidrawStage.tsx"),
      "utf8"
    );
    expect(ExcalidrawStage).toBeDefined();
    expect(stageSrc).toContain("if (appState.penMode !== desiredPenMode)");
    expect(stageSrc).toContain("penMode: stylusOnlyRef.current");
    expect(stageSrc).toContain("captureUpdate: CaptureUpdateAction.NEVER");
    expect(stageSrc).toContain("EXCALIDRAW_UI_OPTIONS");
    expect(stageSrc).toContain("onScrollChange={handleScrollChange}");
  });

  it("enforces architectural & CSS invariants (no root capture handlers, no SceneHistoryStack, flex-start toolbar, offscreen App-bottom-bar, 24px circular swatches)", () => {
    const repoRoot = path.resolve(".");
    const shellSrc = fs.readFileSync(
      path.join(repoRoot, "src/components/ExcaliNoteShell.tsx"),
      "utf8"
    );
    expect(shellSrc).not.toContain("onPointerDownCapture");
    expect(shellSrc).not.toContain("onPointerMoveCapture");
    expect(shellSrc).not.toContain("SceneHistoryStack");
    expect(shellSrc).not.toContain("historyFallback");

    const cadSrc = fs.readFileSync(
      path.join(repoRoot, "src/modules/cad/useCadController.ts"),
      "utf8"
    );
    // Ruler snapping must never spam showToast inside pointermove
    const moveIdx = cadSrc.indexOf("const onPointerMove");
    const upIdx = cadSrc.indexOf("const onPointerUp");
    expect(moveIdx).toBeGreaterThan(-1);
    expect(cadSrc.slice(moveIdx, upIdx)).not.toContain("onShowToast(");

    const css = fs.readFileSync(path.join(repoRoot, "src/styles/styles.css"), "utf8");
    expect(css).toContain(".excalinote-root .excalidraw .App-bottom-bar");
    expect(css).not.toMatch(/\.App-bottom-bar[\s\S]{0,160}display:\s*none\s*!important/);
    expect(css).toContain("justify-content: flex-start");
    expect(css).toContain("width: 24px !important");
    expect(css).not.toContain("bottom: calc(12px + env(safe-area-inset-bottom, 0px)) !important");

    // 0.2.1 regression guards: stage wrappers must fill 100% height & Excalidraw starts directly in freedraw
    expect(css).toMatch(/\.excalinote-root\s+\.en-stage\s*\{[\s\S]*height:\s*100%/);
    expect(css).toMatch(/\.excalinote-root\s+\.en-excalidraw-wrap\s*\{[\s\S]*height:\s*100%/);
    expect(shellSrc).toContain('type: "freedraw"');
    expect(shellSrc).toContain("needsInitSyncRef.current && !appState.isLoading");

    // 0.2.2 regression guards: inspector gated cleanly, dark Excalidraw vars present, library not display-none'd
    expect(css).toContain(".excalinote-root.en-show-inspector .excalidraw .Island.App-menu__left");
    expect(css).toContain(".excalinote-root.en-dark .excalidraw");
    expect(css).toContain("--theme-filter: none !important");
    expect(css).not.toMatch(/\.layer-ui__library[\s\S]{0,80}display:\s*none\s*!important/);
  });

  it("0.2.2 migrates legacy cadBetaEnabled:false up to true once and routes r/d/o/a/f shape shortcuts & ExportPopover", async () => {
    const saveDataMock = vi.fn(async () => {});
    const v1FakePlugin = {
      settings: { ...DEFAULT_SETTINGS },
      loadData: vi.fn(async () => ({ cadBetaEnabled: false })),
      saveData: saveDataMock,
      saveSettings: ExcaliNotePlugin.prototype.saveSettings,
    };
    await ExcaliNotePlugin.prototype.loadSettings.call(v1FakePlugin);
    expect(v1FakePlugin.settings.cadBetaEnabled).toBe(true);
    expect(v1FakePlugin.settings.settingsSchemaVersion).toBe(2);
    expect(saveDataMock).toHaveBeenCalledTimes(1);

    // Explicit opt-out on schema v2+ must be respected
    const saveDataMock2 = vi.fn(async () => {});
    const v2FakePlugin = {
      settings: { ...DEFAULT_SETTINGS },
      loadData: vi.fn(async () => ({ cadBetaEnabled: false, settingsSchemaVersion: 2 })),
      saveData: saveDataMock2,
      saveSettings: ExcaliNotePlugin.prototype.saveSettings,
    };
    await ExcaliNotePlugin.prototype.loadSettings.call(v2FakePlugin);
    expect(v2FakePlugin.settings.cadBetaEnabled).toBe(false);
    expect(saveDataMock2).not.toHaveBeenCalled();

    // Shortcuts: r, d, o, a, f map to Excalidraw shapes + frame
    const rootEl = document.createElement("div");
    const stageEl = document.createElement("div");
    rootEl.appendChild(stageEl);
    document.body.appendChild(rootEl);

    const selectedTools: string[] = [];
    const cleanup = attachShortcuts(rootEl, stageEl, {
      getApi: () => null,
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onDeleteSelected: vi.fn(),
      onEscape: vi.fn(),
      onSelectPenPreset: vi.fn(),
      onSelectTool: (t) => selectedTools.push(t),
      onAdjustPenWidth: vi.fn(),
      onCyclePenPreset: vi.fn(),
      onTempHandStart: vi.fn(),
      onTempHandEnd: vi.fn(),
    });

    for (const key of ["r", "d", "o", "a", "f"]) {
      stageEl.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
    cleanup();
    rootEl.remove();

    expect(selectedTools).toEqual(["ex-rectangle", "diamond", "ellipse", "arrow", "frame"]);

    const onExportPng = vi.fn();
    const onToggleGrid = vi.fn();
    const onClearCanvas = vi.fn();
    const popHost = document.createElement("div");
    document.body.appendChild(popHost);
    const popRoot = createRoot(popHost);
    await act(async () => {
      popRoot.render(
        React.createElement(ExportPopover, {
          gridEnabled: false,
          objectsSnapEnabled: false,
          inspectorOpen: false,
          onExportPdf: vi.fn(),
          onExportPng,
          onExportSvg: vi.fn(),
          onToggleGrid,
          onToggleObjectsSnap: vi.fn(),
          onToggleInspector: vi.fn(),
          onToggleLibrary: vi.fn(),
          onSelectFrameTool: vi.fn(),
          onClearCanvas,
          onClose: vi.fn(),
        })
      );
    });
    const btns = Array.from(popHost.querySelectorAll("button.en-menu-row"));
    btns.find((b) => b.textContent?.includes("Export PNG Image"))?.dispatchEvent(
      new MouseEvent("click", { bubbles: true })
    );
    btns.find((b) => b.textContent?.includes("Excalidraw Grid"))?.dispatchEvent(
      new MouseEvent("click", { bubbles: true })
    );
    btns.find((b) => b.textContent?.includes("Clear Canvas"))?.dispatchEvent(
      new MouseEvent("click", { bubbles: true })
    );
    expect(onExportPng).toHaveBeenCalledTimes(1);
    expect(onToggleGrid).toHaveBeenCalledTimes(1);
    expect(onClearCanvas).toHaveBeenCalledTimes(1);
    await act(async () => popRoot.unmount());
    popHost.remove();
  });

  it("fires 2-finger tap Undo and 3-finger tap Redo even when lostpointercapture emits between finger lifts", () => {
    const host = document.createElement("div");
    const canvas = document.createElement("canvas");
    host.appendChild(canvas);
    document.body.appendChild(host);

    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const fakeApi = {
      getAppState: () => ({ scrollX: 0, scrollY: 0, zoom: { value: 1 }, selectedElementIds: {} }),
      getSceneElements: () => [],
      updateScene: vi.fn(),
    } as never;

    const detach = attachInputRouter(host, {
      getApi: () => fakeApi,
      isStylusOnly: () => false,
      onUndo,
      onRedo,
      onBarrelToggleEraser: vi.fn(),
    });

    // Simulate realistic Chromium/WebKit 2-finger tap: pointerup(1) -> lostpointercapture(1) -> pointerup(2) -> lostpointercapture(2)
    canvas.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 80, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 140, clientY: 120 }));
    window.dispatchEvent(makePointerEvent("pointerup", { pointerId: 1, pointerType: "touch", clientX: 80, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("lostpointercapture", { pointerId: 1, pointerType: "touch", clientX: 80, clientY: 120 }));
    window.dispatchEvent(makePointerEvent("pointerup", { pointerId: 2, pointerType: "touch", clientX: 140, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("lostpointercapture", { pointerId: 2, pointerType: "touch", clientX: 140, clientY: 120 }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(0);

    // 3-finger tap Redo with lostpointercapture interleaved before pointerup
    canvas.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 3, pointerType: "touch", clientX: 60, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 4, pointerType: "touch", clientX: 120, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("pointerdown", { pointerId: 5, pointerType: "touch", clientX: 180, clientY: 120 }));
    canvas.dispatchEvent(makePointerEvent("lostpointercapture", { pointerId: 3, pointerType: "touch", clientX: 60, clientY: 120 }));
    window.dispatchEvent(makePointerEvent("pointerup", { pointerId: 3, pointerType: "touch", clientX: 60, clientY: 120 }));
    window.dispatchEvent(makePointerEvent("pointerup", { pointerId: 4, pointerType: "touch", clientX: 120, clientY: 120 }));
    window.dispatchEvent(makePointerEvent("pointerup", { pointerId: 5, pointerType: "touch", clientX: 180, clientY: 120 }));
    expect(onRedo).toHaveBeenCalledTimes(1);

    detach();
    host.remove();
  });
});
