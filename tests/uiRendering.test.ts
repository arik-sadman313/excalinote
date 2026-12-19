import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { PrimaryToolbar } from "../src/components/PrimaryToolbar";
import { ZoomControl } from "../src/components/ZoomControl";
import { GeometryToolbar } from "../src/components/GeometryToolbar";
import { getExcalidrawCanvasConfig, resolveTheme } from "../src/core/themes";
import { SceneStore, type SaveStatus } from "../src/core/sceneStore";
import { DEFAULT_PEN_PRESETS } from "../src/settings";

function parseMarkupToContainer(html: string): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "excalinote-root en-dark";
  wrap.innerHTML = html;
  return wrap;
}

describe("0.1.2 UI Rendering, Theme Fidelity & Clean Hydration", () => {
  it("renders non-empty SVG geometry inside every PrimaryToolbar, GeometryToolbar, and ZoomControl icon button", () => {
    const primaryHtml = renderToStaticMarkup(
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
          showInfiniteGrid: true,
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
        cadBetaEnabled: true,
        geometryOpen: true,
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
        saveStatus: "saved",
        saveStatusLabel: "Saved",
      })
    );

    const primaryRoot = parseMarkupToContainer(primaryHtml);
    const primaryIconButtons = Array.from(
      primaryRoot.querySelectorAll("button.en-icon-btn")
    );
    expect(primaryIconButtons.length).toBe(19);
    expect(
      primaryRoot.querySelector('button[aria-label="Hand / Pan Tool"]')
    ).not.toBeNull();

    for (const btn of primaryIconButtons) {
      const svg = btn.querySelector("svg");
      expect(svg, `Missing SVG in ${btn.getAttribute("aria-label")}`).not.toBeNull();
      expect(svg!.getAttribute("viewBox")).toBe("0 0 24 24");
      const geom = svg!.querySelectorAll("path,circle,line,rect,polyline,polygon");
      expect(geom.length).toBeGreaterThan(0);
    }

    const zoomHtml = renderToStaticMarkup(
      React.createElement(ZoomControl, {
        zoom: 1,
        onZoomIn: vi.fn(),
        onZoomOut: vi.fn(),
        onResetZoom: vi.fn(),
        onSetZoom: vi.fn(),
        onFitToContent: vi.fn(),
        isPageMode: false,
      })
    );
    const zoomRoot = parseMarkupToContainer(zoomHtml);
    const zoomBtns = Array.from(zoomRoot.querySelectorAll("button.en-zoom-btn"));
    expect(zoomBtns).toHaveLength(3);
    for (const btn of zoomBtns) {
      const svg = btn.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg!.querySelectorAll("path,circle,line,rect,polyline").length).toBeGreaterThan(0);
    }
    expect(zoomRoot.querySelector("button.en-zoom-pct")?.textContent).toBe("100%");

    const geomHtml = renderToStaticMarkup(
      React.createElement(GeometryToolbar, {
        open: true,
        activeTool: "line",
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
          radiusPx: 150,
          radiusLocked: false,
          sweepAngleRad: 0,
          isSweeping: false,
          startSweepRad: 0,
        },
        onToggleCompass: vi.fn(),
        onChangeCompass: vi.fn(),
        onDrawFullCompassCircle: vi.fn(),
        pxPerCm: 37.795,
        magneticSnap: true,
        onToggleMagneticSnap: vi.fn(),
        onOpenGraphModal: vi.fn(),
      })
    );
    const geomRoot = parseMarkupToContainer(geomHtml);
    const geomBtns = Array.from(geomRoot.querySelectorAll("button.en-icon-btn"));
    expect(geomBtns.length).toBe(13);
    for (const btn of geomBtns) {
      if (btn.classList.contains("en-cad-text-btn")) {
        expect(btn.textContent?.trim()).toBe("∠");
      } else {
        const svg = btn.querySelector("svg");
        expect(svg).not.toBeNull();
        expect(
          svg!.querySelectorAll("path,circle,line,rect,polyline,polygon").length
        ).toBeGreaterThan(0);
      }
    }
  });

  it("keeps dark theme canvas backgrounds un-inverted without Excalidraw CSS invert filter", () => {
    const midnight = resolveTheme("midnight-dark");
    const amoled = resolveTheme("obsidian-amoled");
    const slate = resolveTheme("nordic-slate");
    const warm = resolveTheme("warm-charcoal");
    const light = resolveTheme("clean-light");

    expect(midnight.canvasBg).toBe("#0b1120");
    expect(amoled.canvasBg).toBe("#000000");
    expect(slate.canvasBg).toBe("#141b24");
    expect(warm.canvasBg).toBe("#1c1917");
    expect(light.canvasBg).toBe("#f8fafc");

    for (const id of [
      "midnight-dark",
      "obsidian-amoled",
      "nordic-slate",
      "warm-charcoal",
    ] as const) {
      const cfg = getExcalidrawCanvasConfig(id);
      expect(cfg.isDark).toBe(true);
      expect(cfg.excalidrawTheme).toBe("light");
      expect(cfg.themeFilter).toBe("none");
    }
  });

  it("keeps newly hydrated note at 'saved' status on initial onChange and viewport ticks", () => {
    const statuses: SaveStatus[] = [];
    const store = new SceneStore(
      async () => {},
      (s) => statuses.push(s),
      1200
    );

    const initialEls: ExcalidrawElement[] = [];
    store.markCleanBaseline(initialEls, {});
    expect(store.isDirty()).toBe(false);
    expect(statuses[statuses.length - 1]).toBe("saved");

    // Simulate Excalidraw initial mount / theme / scroll / selection onChange ticks
    expect(store.handleSceneContentChange(initialEls, {})).toBe(false);
    expect(store.isDirty()).toBe(false);
    expect(statuses[statuses.length - 1]).toBe("saved");

    // Actual element edit flips dirty -> true
    const drawn = [{ id: "el-1", version: 1, versionNonce: 42, isDeleted: false } as ExcalidrawElement];
    expect(store.handleSceneContentChange(drawn, {})).toBe(true);
    expect(store.isDirty()).toBe(true);
    expect(statuses[statuses.length - 1]).toBe("dirty");

    store.dispose();
  });
});
