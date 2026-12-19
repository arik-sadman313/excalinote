import { describe, expect, it, vi } from "vitest";
// @ts-ignore - Vitest runs in Node
import fs from "node:fs";
// @ts-ignore - Vitest runs in Node
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { PenPopover } from "../src/components/PenPopover";
import { LatexPopover } from "../src/components/LatexPopover";
import { FillPopover } from "../src/components/FillPopover";
import { TextEditorPopover } from "../src/components/TextEditorPopover";
import { clampPopoverPosition, normalizeHexColor } from "../src/core/popoverState";
import {
  computeCanvasContentBounds,
  computeScrollbarMetrics,
  scrollbarThumbDeltaToScroll,
  scrollbarTrackClickToScroll,
} from "../src/core/scrollbars";
import { SceneStore, type SaveStatus } from "../src/core/sceneStore";
import { attachInputRouter } from "../src/input/inputRouter";
import { getPaperColors } from "../src/tools/pageManager";
import { ExcaliNoteView, VIEW_TYPE_EXCALINOTE } from "../src/views/ExcaliNoteView";
import { DEFAULT_PEN_PRESETS } from "../src/settings";

function makePointerEvent(
  type: string,
  opts: {
    pointerId: number;
    pointerType: "pen" | "touch" | "mouse";
    clientX: number;
    clientY: number;
  }
): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as Record<
    string,
    unknown
  >;
  ev.pointerId = opts.pointerId;
  ev.pointerType = opts.pointerType;
  ev.clientX = opts.clientX;
  ev.clientY = opts.clientY;
  ev.button = 0;
  ev.buttons = 1;
  return ev as unknown as Event;
}

describe("0.1.3 Fixes: Popovers, Touch Panning, Scrollbars, Autosave & Tab Titles", () => {
  it("validates popover hex normalization, viewport clamping, and clean circular swatches/pickers", () => {
    expect(normalizeHexColor("#38bdf8")).toBe("#38bdf8");
    expect(normalizeHexColor("#f0a")).toBe("#ff00aa");
    expect(normalizeHexColor("22c55e")).toBe("#22c55e");
    expect(normalizeHexColor("not-a-color")).toBeNull();

    const clamped = clampPopoverPosition(999, 999, 370, 360, 768, 700);
    expect(clamped.left).toBeLessThanOrEqual(768 - 370 - 12);
    expect(clamped.top).toBeLessThanOrEqual(700 - 360 - 16);

    const penHtml = renderToStaticMarkup(
      React.createElement(PenPopover, {
        preset: DEFAULT_PEN_PRESETS[0],
        presetIndex: 0,
        onChange: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const latexHtml = renderToStaticMarkup(
      React.createElement(LatexPopover, {
        initialTex: "",
        initialColor: "#e2e8f0",
        initialFontSize: 26,
        screenX: 200,
        screenY: 200,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      })
    );
    const fillHtml = renderToStaticMarkup(
      React.createElement(FillPopover, {
        color: "#38bdf8",
        opacity: 45,
        onChangeColor: vi.fn(),
        onChangeOpacity: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const textHtml = renderToStaticMarkup(
      React.createElement(TextEditorPopover, {
        initialText: "",
        initialFontSize: 22,
        initialFontFamily: 1 as never,
        initialColor: "#e2e8f0",
        screenX: 100,
        screenY: 120,
        onCommit: vi.fn(),
        onCancel: vi.fn(),
      })
    );

    for (const html of [penHtml, latexHtml, fillHtml, textHtml]) {
      const box = document.createElement("div");
      box.innerHTML = html;
      expect(box.querySelectorAll("button.en-swatch").length).toBeGreaterThanOrEqual(8);
      expect(box.querySelector(".en-color-picker input[type='color']")).not.toBeNull();
      expect(box.querySelector("input.en-mini-color")).toBeNull();
      expect(box.querySelector("button.en-popover-close svg")).not.toBeNull();
    }
  });

  it("ensures CSS uses flex-start toolbar scrolling, fixed 24px swatches, and styled sliders", () => {
    const css = fs.readFileSync(path.resolve("src/styles/styles.css"), "utf8");
    const scrollBlock = css.slice(
      css.indexOf(".excalinote-root .en-toolbar-scroll {"),
      css.indexOf(".excalinote-root .en-toolbar-scroll::-webkit-scrollbar")
    );
    expect(scrollBlock).toContain("justify-content: flex-start");
    expect(scrollBlock).not.toContain("justify-content: center");
    expect(css).toContain("width: 24px !important;");
    expect(css).toContain("height: 24px !important;");
    expect(css).toContain("flex: 0 0 24px !important;");
    expect(css).toContain("::-webkit-slider-thumb");
    expect(css).toContain("::-moz-range-thumb");
  });

  it("pans smoothly on 1-finger touch in Stylus Only mode and cancels accidental touch dots on quick pinch", () => {
    const host = document.createElement("div");
    const child = document.createElement("div");
    host.appendChild(child);
    host.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }) as DOMRect;
    document.body.appendChild(host);

    let scrollX = 100;
    let scrollY = 200;
    const zoom = 2;
    const updateScene = vi.fn(({ appState }: { appState: Record<string, number> }) => {
      if (typeof appState.scrollX === "number") scrollX = appState.scrollX;
      if (typeof appState.scrollY === "number") scrollY = appState.scrollY;
    });
    const fakeApi = {
      getAppState: () => ({ scrollX, scrollY, zoom: { value: zoom } }),
      updateScene,
    } as unknown as ExcalidrawImperativeAPI;

    let childSawTouch = false;
    let childSawPen = false;
    child.addEventListener("pointerdown", (ev) => {
      if ((ev as unknown as { pointerType: string }).pointerType === "touch") {
        childSawTouch = true;
      } else if ((ev as unknown as { pointerType: string }).pointerType === "pen") {
        childSawPen = true;
      }
    });

    const onUndo = vi.fn();
    const onRedo = vi.fn();
    let stylusOnly = true;
    const detach = attachInputRouter(host, {
      getApi: () => fakeApi,
      isStylusOnly: () => stylusOnly,
      touchPansInStylusOnly: () => true,
      allowTwoFingerInStylusOnly: () => true,
      onUndo,
      onRedo,
      onBarrelToggleEraser: vi.fn(),
    });

    // In Stylus Only mode: 1-finger touch pans scrollX/scrollY cleanly without breaking multi-touch observation
    child.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 1,
        pointerType: "touch",
        clientX: 300,
        clientY: 400,
      })
    );
    window.dispatchEvent(
      makePointerEvent("pointermove", {
        pointerId: 1,
        pointerType: "touch",
        clientX: 340,
        clientY: 360,
      })
    );
    window.dispatchEvent(
      makePointerEvent("pointerup", {
        pointerId: 1,
        pointerType: "touch",
        clientX: 340,
        clientY: 360,
      })
    );

    expect(childSawTouch).toBe(true); // Finger 1 still reaches Excalidraw so 2-finger pinch works seamlessly
    expect(updateScene).toHaveBeenCalled();
    expect(scrollX).toBeCloseTo(120, 4); // +40 / zoom 2
    expect(scrollY).toBeCloseTo(180, 4); // -40 / zoom 2

    // Apple Pencil still reaches Excalidraw child directly
    child.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 2,
        pointerType: "pen",
        clientX: 200,
        clientY: 200,
      })
    );
    expect(childSawPen).toBe(true);

    // Passive 2-finger quick tap triggers onUndo without blocking Excalidraw multi-touch
    stylusOnly = false;
    child.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 10,
        pointerType: "touch",
        clientX: 100,
        clientY: 100,
      })
    );
    child.dispatchEvent(
      makePointerEvent("pointerdown", {
        pointerId: 11,
        pointerType: "touch",
        clientX: 220,
        clientY: 140,
      })
    );
    window.dispatchEvent(
      makePointerEvent("pointerup", { pointerId: 10, pointerType: "touch", clientX: 100, clientY: 100 })
    );
    window.dispatchEvent(
      makePointerEvent("pointerup", { pointerId: 11, pointerType: "touch", clientX: 220, clientY: 140 })
    );
    expect(onUndo).toHaveBeenCalledTimes(1);

    detach();
    host.remove();
  });

  it("never exposes 'excalinote-view' in ExcaliNoteView.getDisplayText()", () => {
    const fakeLeaf = { app: {} } as never;
    const view = new ExcaliNoteView(fakeLeaf, {} as never);
    expect(view.getViewType()).toBe(VIEW_TYPE_EXCALINOTE);
    expect(view.getDisplayText()).toBe("ExcaliNote");
    expect(view.getDisplayText()).not.toBe(VIEW_TYPE_EXCALINOTE);

    view.file = {
      basename: "Lecture-04.excalinote",
      path: "Physics/Lecture-04.excalinote.md",
      name: "Lecture-04.excalinote.md",
    } as never;
    expect(view.getDisplayText()).toBe("Lecture-04");
  });

  it("computes Page Mode & Infinite Mode scrollbar metrics cleanly", () => {
    const bounds = computeCanvasContentBounds([], {
      mode: "page",
      pageSize: "a4-portrait",
      pageWidthPx: 794,
      pageHeightPx: 1123,
      paperTheme: "dark",
      pageCount: 3,
    });
    expect(bounds.minX).toBe(0);
    expect(bounds.minY).toBe(0);
    expect(bounds.maxY).toBe(3 * (1123 + 48) - 48);

    const metrics = computeScrollbarMetrics({
      viewportWidth: 800,
      viewportHeight: 600,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      contentBounds: bounds,
    });
    expect(metrics.vertical.visible).toBe(true);
    expect(metrics.vertical.thumbSizePx).toBeGreaterThanOrEqual(28);
    expect(metrics.vertical.thumbSizePx).toBeLessThan(metrics.vertical.trackSizePx);

    const nextScroll = scrollbarThumbDeltaToScroll(metrics.vertical, 80, 0);
    expect(nextScroll).toBeLessThan(0);

    const jumpedBottom = scrollbarTrackClickToScroll(
      metrics.vertical,
      metrics.vertical.trackSizePx
    );
    expect(jumpedBottom).toBeCloseTo(metrics.vertical.minScroll, 3);
  });

  it("clears Unsaved -> Saved cleanly after flush even with isDeleted elements present", async () => {
    vi.useFakeTimers();
    const statuses: SaveStatus[] = [];
    const liveEl = { id: "s1", version: 2, versionNonce: 10, isDeleted: false } as ExcalidrawElement;
    const deletedEl = { id: "s0", version: 1, versionNonce: 9, isDeleted: true } as ExcalidrawElement;

    const fakeApi = {
      getSceneElements: () => [liveEl],
      getAppState: () => ({ viewBackgroundColor: "#0b1120", scrollX: 0, scrollY: 0, zoom: { value: 1 } }),
      getFiles: () => ({}),
    } as unknown as ExcalidrawImperativeAPI;

    const store = new SceneStore(
      async () => {},
      (s) => statuses.push(s),
      500
    );
    store.attachAPI(fakeApi);
    store.markCleanBaseline([], {});

    store.handleSceneContentChange([liveEl, deletedEl], {});
    expect(store.isDirty()).toBe(true);

    await vi.advanceTimersByTimeAsync(600);
    expect(store.isDirty()).toBe(false);
    expect(statuses[statuses.length - 1]).toBe("saved");

    // Subsequent onChange still containing deletedEl + liveEl must NOT re-trigger Unsaved!
    expect(store.handleSceneContentChange([liveEl, deletedEl], {})).toBe(false);
    expect(store.isDirty()).toBe(false);
    expect(statuses[statuses.length - 1]).toBe("saved");

    store.dispose();
    vi.useRealTimers();
  });

  it("adapts ruled/dot/grid paper backgrounds to dark themes so no jarring white block appears", () => {
    const darkGrid = getPaperColors("grid", true);
    expect(darkGrid.bg).toBe("#111827");
    const lightGrid = getPaperColors("grid", false);
    expect(lightGrid.bg).toBe("#f8fafc");
  });
});
