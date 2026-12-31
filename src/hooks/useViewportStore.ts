import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { ViewportTransformState } from "../core/coordTransform";

export interface ViewportStore {
  getSnapshot: () => ViewportTransformState;
  setViewport: (scrollX: number, scrollY: number, zoom: number) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * External ref-backed store for Excalidraw viewport transforms (scrollX, scrollY, zoom).
 * Lets `OverlayCanvas`, `CanvasScrollbars`, and `ZoomControl` react to pan/zoom at 60/120fps
 * without forcing `ExcaliNoteShell` or `<Excalidraw />` to re-render.
 */
export function createViewportStore(
  initial: ViewportTransformState = { scrollX: 0, scrollY: 0, zoom: 1 }
): ViewportStore {
  let snapshot: ViewportTransformState = {
    scrollX: Number.isFinite(initial.scrollX) ? initial.scrollX : 0,
    scrollY: Number.isFinite(initial.scrollY) ? initial.scrollY : 0,
    zoom: Number.isFinite(initial.zoom) && initial.zoom > 0 ? initial.zoom : 1,
  };
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => snapshot,
    setViewport: (scrollX: number, scrollY: number, zoom: number) => {
      const nextZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : snapshot.zoom;
      const nextX = Number.isFinite(scrollX) ? scrollX : snapshot.scrollX;
      const nextY = Number.isFinite(scrollY) ? scrollY : snapshot.scrollY;
      if (
        Math.abs(nextX - snapshot.scrollX) < 1e-4 &&
        Math.abs(nextY - snapshot.scrollY) < 1e-4 &&
        Math.abs(nextZoom - snapshot.zoom) < 1e-5
      ) {
        return;
      }
      snapshot = { scrollX: nextX, scrollY: nextY, zoom: nextZoom };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useViewportStore(
  initial: ViewportTransformState = { scrollX: 0, scrollY: 0, zoom: 1 }
): ViewportStore {
  return useMemo(
    () => createViewportStore(initial),
    // Intentionally create once per mounted shell instance; hydrated notes remount shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
}

export function useViewportValue(store: ViewportStore): ViewportTransformState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

const NOOP_SUBSCRIBE = () => () => {};

/**
 * Unconditional hook supporting optional `ViewportStore` so existing standalone
 * component tests with fixed props remain backward compatible.
 */
export function useOptionalViewportValue(
  store: ViewportStore | undefined,
  fallback: ViewportTransformState
): ViewportTransformState {
  const fallbackRef = useRef(fallback);
  if (
    fallbackRef.current.scrollX !== fallback.scrollX ||
    fallbackRef.current.scrollY !== fallback.scrollY ||
    fallbackRef.current.zoom !== fallback.zoom
  ) {
    fallbackRef.current = fallback;
  }
  const getFallback = useCallback(() => fallbackRef.current, []);
  const getSnap = store ? store.getSnapshot : getFallback;
  return useSyncExternalStore(store ? store.subscribe : NOOP_SUBSCRIBE, getSnap, getSnap);
}

