import { describe, expect, it, vi } from "vitest";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
} from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { attachInputRouter } from "../src/input/inputRouter";
import {
  constrainElementsToPages,
  findPageIndexAtPoint,
  getPageBounds,
} from "../src/tools/pageManager";
import { computeFitPageTransform } from "../src/hooks/usePageDeck";
import type { ExcaliNotePageConfig } from "../src/core/fileFormat";

function makePointerEvent(
  type: string,
  props: {
    pointerId: number;
    pointerType: "touch" | "pen" | "mouse";
    clientX: number;
    clientY: number;
  }
): PointerEvent {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as Record<
    string,
    unknown
  >;
  ev.pointerId = props.pointerId;
  ev.pointerType = props.pointerType;
  ev.clientX = props.clientX;
  ev.clientY = props.clientY;
  ev.button = 0;
  ev.buttons = 1;
  return ev as unknown as PointerEvent;
}

const A4_PAGE_CONFIG: ExcaliNotePageConfig = {
  mode: "page",
  pageSize: "a4-portrait",
  pageWidthPx: 794,
  pageHeightPx: 1123,
  paperTheme: "dark",
  showInfiniteGrid: false,
  pageCount: 2,
};

describe("0.2.3 Pinch-Zoom, Page Bounds Constraint & Double-Tap Fit-to-Page", () => {
  it("performs focal 2-finger pinch-zoom in inputRouter even when penMode/Stylus Only is true, blocks canvas pointermove conflicts, and suppresses Safari gesture events during touch pinch", () => {
    const stage = document.createElement("div");
    const canvas = document.createElement("canvas");
    stage.appendChild(canvas);
    stage.getBoundingClientRect = () =>
      ({ left: 0, top: 44, width: 1080, height: 766, right: 1080, bottom: 810 }) as DOMRect;
    document.body.appendChild(stage);

    let scrollX = 100;
    let scrollY = 50;
    let zoom = 1;
    let cacheIgnore = false;
    let canvasSawMove = false;
    canvas.addEventListener("pointermove", () => {
      canvasSawMove = true;
    });

    const fakeApi = {
      getAppState: () => ({
        scrollX,
        scrollY,
        zoom: { value: zoom },
        penMode: true,
        shouldCacheIgnoreZoom: cacheIgnore,
      }),
      updateScene: vi.fn((payload: { appState?: Record<string, unknown> }) => {
        const s = payload.appState ?? {};
        if (typeof s.scrollX === "number") scrollX = s.scrollX;
        if (typeof s.scrollY === "number") scrollY = s.scrollY;
        if (s.zoom && typeof (s.zoom as { value?: number }).value === "number") {
          zoom = (s.zoom as { value: number }).value;
        }
        if (typeof s.shouldCacheIgnoreZoom === "boolean") {
          cacheIgnore = s.shouldCacheIgnoreZoom;
        }
      }),
    } as unknown as ExcalidrawImperativeAPI;

    const detach = attachInputRouter(stage, {
      getApi: () => fakeApi,
      isStylusOnly: () => true,
      touchPansInStylusOnly: () => true,
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onBarrelToggleEraser: vi.fn(),
    });

    // Two fingers touch down at (300, 344) and (500, 344): center = (400, 344), localCenter = (400, 300), dist = 200
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", clientX: 300, clientY: 344 })
    );
    canvas.dispatchEvent(
      makePointerEvent("pointerdown", { pointerId: 2, pointerType: "touch", clientX: 500, clientY: 344 })
    );

    const anchorSceneXBefore = 400 / zoom - scrollX;
    const anchorSceneYBefore = 300 / zoom - scrollY;

    // Move fingers outward to dist = 400 around same center -> 2x zoom!
    canvas.dispatchEvent(
      makePointerEvent("pointermove", { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 344 })
    );
    canvas.dispatchEvent(
      makePointerEvent("pointermove", { pointerId: 2, pointerType: "touch", clientX: 600, clientY: 344 })
    );

    expect(canvasSawMove).toBe(false); // Excalidraw's broken penMode=true pinch move was blocked cleanly
    expect(zoom).toBeCloseTo(2.0, 2);
    expect(cacheIgnore).toBe(true);
    // Focal point under pinch center stayed locked to exact scene coordinate!
    expect(400 / zoom - scrollX).toBeCloseTo(anchorSceneXBefore, 2);
    expect(300 / zoom - scrollY).toBeCloseTo(anchorSceneYBefore, 2);

    // Safari gesturechange while touches active must be suppressed so it can't overwrite zoom
    let gestureReachedDoc = false;
    const docBubbleListener = () => {
      gestureReachedDoc = true;
    };
    document.addEventListener("gesturechange", docBubbleListener, false);
    canvas.dispatchEvent(new Event("gesturechange", { bubbles: true, cancelable: true }));
    expect(gestureReachedDoc).toBe(false);
    document.removeEventListener("gesturechange", docBubbleListener, false);

    // Finger 1 lifts, leaving Finger 2 momentarily -> Finger 2 move must stay suppressed (no stray dot!)
    window.dispatchEvent(
      makePointerEvent("pointerup", { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 344 })
    );
    canvas.dispatchEvent(
      makePointerEvent("pointermove", { pointerId: 2, pointerType: "touch", clientX: 620, clientY: 360 })
    );
    expect(canvasSawMove).toBe(false);

    // All fingers lift -> shouldCacheIgnoreZoom cleared cleanly
    window.dispatchEvent(
      makePointerEvent("pointerup", { pointerId: 2, pointerType: "touch", clientX: 620, clientY: 360 })
    );
    expect(cacheIgnore).toBe(false);

    detach();
    stage.remove();
  });

  it("keeps Page Mode writing inside page bounds, tombstones stray outside strokes, and preserves idempotency + Undo ID", () => {
    // 1. Stroke completely outside all pages -> tombstoned
    const outsideStroke = {
      id: "stroke_out",
      type: "freedraw",
      x: 900,
      y: 200,
      width: 60,
      height: 30,
      points: [
        [0, 0],
        [60, 30],
      ],
      pressures: [0.5, 0.7],
      strokeWidth: 2,
      isDeleted: false,
      locked: false,
      version: 1,
      versionNonce: 1,
      updated: 1,
    } as unknown as ExcalidrawFreeDrawElement;

    // 2. Stroke starting inside Page 0 and extending across the right edge past x=794
    const crossingStroke = {
      id: "stroke_cross",
      type: "freedraw",
      x: 700,
      y: 120,
      width: 160,
      height: 40,
      points: [
        [0, 0],
        [80, 20],
        [160, 40],
      ],
      pressures: [0.4, 0.6, 0.8],
      strokeWidth: 2,
      isDeleted: false,
      locked: false,
      version: 1,
      versionNonce: 2,
      updated: 1,
    } as unknown as ExcalidrawFreeDrawElement;

    // 3. Rectangle overflowing bottom of Page 0 + Text dragged past right edge
    const [rect, textEl] = convertToExcalidrawElements([
      { type: "rectangle", x: 600, y: 1050, width: 140, height: 150 },
      { type: "text", x: 760, y: 200, text: "Notes" },
    ]);

    const res = constrainElementsToPages(
      [outsideStroke, crossingStroke, rect, textEl],
      A4_PAGE_CONFIG
    );
    expect(res.changed).toBe(true);

    const outAfter = res.elements.find((e) => e.id === "stroke_out")!;
    expect(outAfter.isDeleted).toBe(true);

    const crossAfter = res.elements.find((e) => e.id === "stroke_cross") as ExcalidrawFreeDrawElement;
    expect(crossAfter.id).toBe("stroke_cross"); // keeps ID so 1-tap Excalidraw Undo deletes it cleanly
    expect(crossAfter.isDeleted).toBe(false);
    expect(crossAfter.x + crossAfter.width).toBeLessThanOrEqual(A4_PAGE_CONFIG.pageWidthPx);
    for (const [dx, dy] of crossAfter.points) {
      expect(crossAfter.x + dx).toBeGreaterThanOrEqual(0);
      expect(crossAfter.x + dx).toBeLessThanOrEqual(A4_PAGE_CONFIG.pageWidthPx);
      expect(crossAfter.y + dy).toBeGreaterThanOrEqual(0);
      expect(crossAfter.y + dy).toBeLessThanOrEqual(A4_PAGE_CONFIG.pageHeightPx);
    }
    expect(crossAfter.pressures?.length).toBe(crossAfter.points.length);

    const rectAfter = res.elements.find((e) => e.id === rect.id)!;
    expect(rectAfter.y + rectAfter.height).toBeLessThanOrEqual(A4_PAGE_CONFIG.pageHeightPx);

    const textAfter = res.elements.find((e) => e.id === textEl.id)!;
    expect(textAfter.x + textAfter.width).toBeLessThanOrEqual(A4_PAGE_CONFIG.pageWidthPx);

    // Running constrainElementsToPages again must be idempotent (no infinite loop in onChange!)
    const res2 = constrainElementsToPages(res.elements, A4_PAGE_CONFIG);
    expect(res2.changed).toBe(false);
  });

  it("computes accurate Page Mode Fit-to-Screen transform and locates pages by point", () => {
    const p1Bounds = getPageBounds(1, A4_PAGE_CONFIG.pageWidthPx, A4_PAGE_CONFIG.pageHeightPx);
    expect(findPageIndexAtPoint(400, 300, A4_PAGE_CONFIG)).toBe(0);
    expect(findPageIndexAtPoint(400, p1Bounds.y + 100, A4_PAGE_CONFIG)).toBe(1);
    expect(findPageIndexAtPoint(900, 300, A4_PAGE_CONFIG)).toBe(-1);

    const fit = computeFitPageTransform(1, A4_PAGE_CONFIG, 1080, 760);
    // Page renders cleanly inside [1080 x (760 - 16 - 56)]
    expect(A4_PAGE_CONFIG.pageHeightPx * fit.zoom).toBeCloseTo(760 - 16 - 56, 1);
    // Page horizontally centered
    const renderedLeft = (0 + fit.scrollX) * fit.zoom;
    const renderedRight = (A4_PAGE_CONFIG.pageWidthPx + fit.scrollX) * fit.zoom;
    expect(renderedLeft + renderedRight).toBeCloseTo(1080, 1);
    // Page top sits cleanly below padTop=16
    expect((p1Bounds.y + fit.scrollY) * fit.zoom).toBeCloseTo(16, 1);
  });
});
