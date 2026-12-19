import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcaliNotePageConfig } from "./fileFormat";
import { PAGE_GAP_PX } from "../tools/pageManager";

export interface ContentBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ScrollbarAxisMetrics {
  visible: boolean;
  trackSizePx: number;
  thumbSizePx: number;
  thumbOffsetPx: number;
  minScroll: number;
  maxScroll: number;
  spanScene: number;
}

export interface ScrollbarMetrics {
  vertical: ScrollbarAxisMetrics;
  horizontal: ScrollbarAxisMetrics;
}

export function computeCanvasContentBounds(
  elements: readonly ExcalidrawElement[],
  pageConfig: ExcaliNotePageConfig
): ContentBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (pageConfig.mode === "page") {
    const stackH =
      Math.max(1, pageConfig.pageCount) * (pageConfig.pageHeightPx + PAGE_GAP_PX) -
      PAGE_GAP_PX;
    minX = 0;
    minY = 0;
    maxX = pageConfig.pageWidthPx;
    maxY = Math.max(pageConfig.pageHeightPx, stackH);
  }

  for (const el of elements) {
    if (el.isDeleted) continue;
    const x2 = el.x + (el.width || 0);
    const y2 = el.y + (el.height || 0);
    if (el.x < minX) minX = el.x;
    if (el.y < minY) minY = el.y;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: -600, minY: -600, maxX: 600, maxY: 600 };
  }

  return { minX, minY, maxX, maxY };
}

function computeAxis(
  viewportPx: number,
  scroll: number,
  zoom: number,
  boundMin: number,
  boundMax: number,
  trackMarginPx: number
): ScrollbarAxisMetrics {
  const safeZoom = Math.max(0.1, zoom || 1);
  const viewScene = viewportPx / safeZoom;
  const padScene = Math.max(160, viewScene * 0.45);
  const curViewStart = -scroll;
  const curViewEnd = curViewStart + viewScene;

  const totalMin = Math.min(boundMin - padScene, curViewStart);
  const totalMax = Math.max(boundMax + padScene, curViewEnd);
  const spanScene = Math.max(viewScene, totalMax - totalMin);

  // Remember Excalidraw scroll is negated scene coordinate at viewport top-left
  // maxScroll corresponds to showing totalMin; minScroll corresponds to totalMax - viewScene
  const maxScroll = -totalMin;
  const minScroll = -(totalMax - viewScene);

  const trackSizePx = Math.max(40, viewportPx - trackMarginPx);
  const scrollableRange = maxScroll - minScroll;
  const visible = scrollableRange > 24 && spanScene > viewScene * 1.04;

  const rawThumb = (viewScene / spanScene) * trackSizePx;
  const thumbSizePx = Math.max(28, Math.min(trackSizePx - 8, rawThumb));
  const travelPx = Math.max(1, trackSizePx - thumbSizePx);

  const progress =
    scrollableRange > 0
      ? Math.max(0, Math.min(1, (maxScroll - scroll) / scrollableRange))
      : 0;
  const thumbOffsetPx = progress * travelPx;

  return {
    visible,
    trackSizePx,
    thumbSizePx,
    thumbOffsetPx,
    minScroll,
    maxScroll,
    spanScene,
  };
}

export function computeScrollbarMetrics(params: {
  viewportWidth: number;
  viewportHeight: number;
  scrollX: number;
  scrollY: number;
  zoom: number;
  contentBounds: ContentBounds;
}): ScrollbarMetrics {
  const { viewportWidth, viewportHeight, scrollX, scrollY, zoom, contentBounds } = params;
  return {
    vertical: computeAxis(
      viewportHeight,
      scrollY,
      zoom,
      contentBounds.minY,
      contentBounds.maxY,
      28
    ),
    horizontal: computeAxis(
      viewportWidth,
      scrollX,
      zoom,
      contentBounds.minX,
      contentBounds.maxX,
      160
    ),
  };
}

export function scrollbarThumbDeltaToScroll(
  axis: ScrollbarAxisMetrics,
  deltaPx: number,
  currentScroll: number
): number {
  const travelPx = Math.max(1, axis.trackSizePx - axis.thumbSizePx);
  const range = axis.maxScroll - axis.minScroll;
  if (range <= 0) return currentScroll;
  const scrollDelta = -(deltaPx / travelPx) * range;
  return Math.max(axis.minScroll, Math.min(axis.maxScroll, currentScroll + scrollDelta));
}

export function scrollbarTrackClickToScroll(
  axis: ScrollbarAxisMetrics,
  localPosPx: number
): number {
  const travelPx = Math.max(1, axis.trackSizePx - axis.thumbSizePx);
  const clamped = Math.max(
    0,
    Math.min(travelPx, localPosPx - axis.thumbSizePx / 2)
  );
  const ratio = clamped / travelPx;
  return axis.maxScroll - ratio * (axis.maxScroll - axis.minScroll);
}
