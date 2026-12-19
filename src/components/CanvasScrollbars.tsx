import React, { useMemo, useRef, useState } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import type { ViewportTransformState } from "../core/coordTransform";
import {
  computeCanvasContentBounds,
  computeScrollbarMetrics,
  scrollbarThumbDeltaToScroll,
  scrollbarTrackClickToScroll,
} from "../core/scrollbars";
import { useOptionalViewportValue, type ViewportStore } from "../hooks/useViewportStore";

interface CanvasScrollbarsProps {
  elements: readonly ExcalidrawElement[];
  pageConfig: ExcaliNotePageConfig;
  viewport?: ViewportTransformState;
  viewportStore?: ViewportStore;
  stageWidth: number;
  stageHeight: number;
  onScrollTo: (nextScrollX: number, nextScrollY: number) => void;
}

const DEFAULT_VP: ViewportTransformState = { scrollX: 0, scrollY: 0, zoom: 1 };

export const CanvasScrollbars: React.FC<CanvasScrollbarsProps> = ({
  elements,
  pageConfig,
  viewport: viewportProp,
  viewportStore,
  stageWidth,
  stageHeight,
  onScrollTo,
}) => {
  const viewport = useOptionalViewportValue(viewportStore, viewportProp ?? DEFAULT_VP);
  const [draggingAxis, setDraggingAxis] = useState<"v" | "h" | null>(null);
  const dragRef = useRef<{
    axis: "v" | "h";
    lastClientPos: number;
    curScrollX: number;
    curScrollY: number;
  } | null>(null);

  const bounds = useMemo(
    () => computeCanvasContentBounds(elements, pageConfig),
    [elements, pageConfig]
  );

  const metrics = useMemo(
    () =>
      computeScrollbarMetrics({
        viewportWidth: stageWidth,
        viewportHeight: stageHeight,
        scrollX: viewport.scrollX,
        scrollY: viewport.scrollY,
        zoom: viewport.zoom,
        contentBounds: bounds,
      }),
    [bounds, stageHeight, stageWidth, viewport.scrollX, viewport.scrollY, viewport.zoom]
  );

  const handleThumbPointerDown = (
    axis: "v" | "h",
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingAxis(axis);
    dragRef.current = {
      axis,
      lastClientPos: axis === "v" ? e.clientY : e.clientX,
      curScrollX: viewport.scrollX,
      curScrollY: viewport.scrollY,
    };
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    const curPos = drag.axis === "v" ? e.clientY : e.clientX;
    const delta = curPos - drag.lastClientPos;
    drag.lastClientPos = curPos;

    if (drag.axis === "v") {
      const nextY = scrollbarThumbDeltaToScroll(
        metrics.vertical,
        delta,
        drag.curScrollY
      );
      drag.curScrollY = nextY;
      onScrollTo(drag.curScrollX, nextY);
    } else {
      const nextX = scrollbarThumbDeltaToScroll(
        metrics.horizontal,
        delta,
        drag.curScrollX
      );
      drag.curScrollX = nextX;
      onScrollTo(nextX, drag.curScrollY);
    }
  };

  const handleThumbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    dragRef.current = null;
    setDraggingAxis(null);
  };

  const handleTrackPointerDown = (
    axis: "v" | "h",
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    if (axis === "v") {
      const nextY = scrollbarTrackClickToScroll(metrics.vertical, e.clientY - rect.top);
      onScrollTo(viewport.scrollX, nextY);
    } else {
      const nextX = scrollbarTrackClickToScroll(
        metrics.horizontal,
        e.clientX - rect.left
      );
      onScrollTo(nextX, viewport.scrollY);
    }
  };

  return (
    <>
      {metrics.vertical.visible && (
        <div
          className={`en-scrollbar en-scrollbar-v ${
            draggingAxis === "v" ? "is-dragging" : ""
          }`}
          style={{ height: `${metrics.vertical.trackSizePx}px` }}
          onPointerDown={(e) => handleTrackPointerDown("v", e)}
          aria-label="Vertical canvas scrollbar"
        >
          <div
            className="en-scrollbar-thumb"
            style={{
              height: `${metrics.vertical.thumbSizePx}px`,
              transform: `translateY(${metrics.vertical.thumbOffsetPx}px)`,
            }}
            onPointerDown={(e) => handleThumbPointerDown("v", e)}
            onPointerMove={handleThumbPointerMove}
            onPointerUp={handleThumbPointerUp}
            onPointerCancel={handleThumbPointerUp}
          />
        </div>
      )}

      {metrics.horizontal.visible && (
        <div
          className={`en-scrollbar en-scrollbar-h ${
            draggingAxis === "h" ? "is-dragging" : ""
          }`}
          style={{ width: `${metrics.horizontal.trackSizePx}px` }}
          onPointerDown={(e) => handleTrackPointerDown("h", e)}
          aria-label="Horizontal canvas scrollbar"
        >
          <div
            className="en-scrollbar-thumb"
            style={{
              width: `${metrics.horizontal.thumbSizePx}px`,
              transform: `translateX(${metrics.horizontal.thumbOffsetPx}px)`,
            }}
            onPointerDown={(e) => handleThumbPointerDown("h", e)}
            onPointerMove={handleThumbPointerMove}
            onPointerUp={handleThumbPointerUp}
            onPointerCancel={handleThumbPointerUp}
          />
        </div>
      )}
    </>
  );
};
