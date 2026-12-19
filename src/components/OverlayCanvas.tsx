import React, { useEffect, useMemo, useRef } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneToViewport, type ViewportTransformState } from "../core/coordTransform";
import type { OverlayStateSnapshot } from "../core/toolTypes";
import { useOptionalViewportValue, type ViewportStore } from "../hooks/useViewportStore";

interface OverlayCanvasProps {
  viewport?: ViewportTransformState;
  viewportStore?: ViewportStore;
  elements: readonly ExcalidrawElement[];
  overlayStateRef: React.MutableRefObject<OverlayStateSnapshot>;
  registerInvalidate?: (fn: () => void) => void;
  pxPerCm: number;
  mode?: "infinite" | "page";
  showInfiniteGrid?: boolean;
  isDarkTheme?: boolean;
  onUnlockElement: (elementId: string) => void;
  width: number;
  height: number;
}

function pointInPolygon(px: number, py: number, poly: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function selectElementsInLasso(
  elements: readonly ExcalidrawElement[],
  lassoScenePts: Array<{ x: number; y: number }>
): string[] {
  if (lassoScenePts.length < 3) return [];
  let lMinX = Infinity;
  let lMinY = Infinity;
  let lMaxX = -Infinity;
  let lMaxY = -Infinity;
  for (const p of lassoScenePts) {
    if (p.x < lMinX) lMinX = p.x;
    if (p.y < lMinY) lMinY = p.y;
    if (p.x > lMaxX) lMaxX = p.x;
    if (p.y > lMaxY) lMaxY = p.y;
  }

  const hitIds: string[] = [];
  for (const el of elements) {
    if (el.isDeleted) continue;
    const kind = (el.customData as { kind?: string } | undefined)?.kind;
    if (kind === "page-frame") continue;

    if (
      el.x + el.width < lMinX ||
      el.x > lMaxX ||
      el.y + el.height < lMinY ||
      el.y > lMaxY
    ) {
      continue;
    }

    const samplePts: Array<{ x: number; y: number }> = [
      { x: el.x + el.width / 2, y: el.y + el.height / 2 },
      { x: el.x, y: el.y },
      { x: el.x + el.width, y: el.y },
      { x: el.x + el.width, y: el.y + el.height },
      { x: el.x, y: el.y + el.height },
    ];
    if ("points" in el && Array.isArray(el.points)) {
      const step = Math.max(1, Math.floor(el.points.length / 8));
      for (let i = 0; i < el.points.length; i += step) {
        samplePts.push({ x: el.x + el.points[i][0], y: el.y + el.points[i][1] });
      }
    }

    if (samplePts.some((pt) => pointInPolygon(pt.x, pt.y, lassoScenePts))) {
      hitIds.push(el.id);
    }
  }
  return hitIds;
}

const DEFAULT_FALLBACK_VIEWPORT: ViewportTransformState = {
  scrollX: 0,
  scrollY: 0,
  zoom: 1,
};

const LockedBadgesOverlay: React.FC<{
  lockedElements: readonly ExcalidrawElement[];
  viewportStore?: ViewportStore;
  fallbackViewport: ViewportTransformState;
  onUnlockElement: (elementId: string) => void;
}> = ({ lockedElements, viewportStore, fallbackViewport, onUnlockElement }) => {
  const viewport = useOptionalViewportValue(viewportStore, fallbackViewport);
  return (
    <>
      {lockedElements.map((el) => {
        const vp = sceneToViewport({ x: el.x + el.width, y: el.y }, viewport);
        return (
          <button
            key={el.id}
            className="en-lock-badge"
            style={{ left: `${vp.x - 10}px`, top: `${vp.y - 12}px` }}
            onClick={(e) => {
              e.stopPropagation();
              onUnlockElement(el.id);
            }}
            title="Locked element — click to unlock"
          >
            🔒
          </button>
        );
      })}
    </>
  );
};

export const OverlayCanvas: React.FC<OverlayCanvasProps> = ({
  viewport: viewportProp,
  viewportStore,
  elements,
  overlayStateRef,
  registerInvalidate,
  pxPerCm,
  mode = "infinite",
  showInfiniteGrid = true,
  isDarkTheme = true,
  onUnlockElement,
  width,
  height,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackViewport = viewportProp ?? DEFAULT_FALLBACK_VIEWPORT;
  const fallbackViewportRef = useRef(fallbackViewport);
  fallbackViewportRef.current = fallbackViewport;

  useEffect(() => {
    let rafId = 0;
    let cancelled = false;

    const schedule = () => {
      if (cancelled || rafId !== 0) return;
      rafId = window.requestAnimationFrame(draw);
    };

    const draw = () => {
      rafId = 0;
      if (cancelled) return;
      const canvas = canvasRef.current;
      let keepAnimating = false;
      const viewport = viewportStore
        ? viewportStore.getSnapshot()
        : fallbackViewportRef.current;

      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.max(1, Math.floor(width * dpr));
        const targetH = Math.max(1, Math.floor(height * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, height);

          const snap = overlayStateRef.current;
          snap.dirty = false;
          const now = performance.now();

          // 0. Subtle spatial dot grid in Infinite Mode synced to pan/zoom
          if (mode === "infinite" && showInfiniteGrid) {
            const zoom = Math.max(0.1, viewport.zoom || 1);
            let sceneStep = 28;
            while (sceneStep * zoom < 16) sceneStep *= 2;
            while (sceneStep * zoom > 56) sceneStep /= 2;

            const startSceneX = -viewport.scrollX;
            const endSceneX = width / zoom - viewport.scrollX;
            const startSceneY = -viewport.scrollY;
            const endSceneY = height / zoom - viewport.scrollY;

            const firstX = Math.floor(startSceneX / sceneStep) * sceneStep;
            const firstY = Math.floor(startSceneY / sceneStep) * sceneStep;

            ctx.save();
            ctx.fillStyle = isDarkTheme
              ? "rgba(255, 255, 255, 0.065)"
              : "rgba(15, 23, 42, 0.09)";
            for (let sx = firstX; sx <= endSceneX; sx += sceneStep) {
              const vx = (sx + viewport.scrollX) * zoom;
              for (let sy = firstY; sy <= endSceneY; sy += sceneStep) {
                const vy = (sy + viewport.scrollY) * zoom;
                ctx.fillRect(Math.round(vx), Math.round(vy), 1.5, 1.5);
              }
            }
            ctx.restore();
          }

          // 1. Locked elements dashed amber outline
          for (const el of elements) {
            if (el.isDeleted || !el.locked) continue;
            const kind = (el.customData as { kind?: string } | undefined)?.kind;
            if (kind === "page-frame") continue;
            const tl = sceneToViewport({ x: el.x, y: el.y }, viewport);
            const w = el.width * viewport.zoom;
            const h = el.height * viewport.zoom;
            ctx.save();
            ctx.strokeStyle = "rgba(245, 158, 11, 0.72)";
            ctx.lineWidth = 1.25;
            ctx.setLineDash([5, 4]);
            ctx.strokeRect(tl.x - 2, tl.y - 2, w + 4, h + 4);
            ctx.restore();
          }

          // 2. Lasso freehand loop
          if (snap.lassoPoints.length >= 2) {
            ctx.save();
            ctx.beginPath();
            const first = sceneToViewport(snap.lassoPoints[0], viewport);
            ctx.moveTo(first.x, first.y);
            for (let i = 1; i < snap.lassoPoints.length; i++) {
              const pt = sceneToViewport(snap.lassoPoints[i], viewport);
              ctx.lineTo(pt.x, pt.y);
            }
            ctx.closePath();
            ctx.fillStyle = "rgba(59, 130, 246, 0.14)";
            ctx.strokeStyle = "#3b82f6";
            ctx.lineWidth = 1.8;
            ctx.setLineDash([6, 4]);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          // 3. Laser Pointer glowing red trail (auto-fades in 750ms; stops rAF once empty)
          snap.laserTrail = snap.laserTrail.filter((p) => now - p.t < 750);
          if (snap.laserTrail.length >= 1) {
            keepAnimating = true;
            ctx.save();
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            for (let i = 1; i < snap.laserTrail.length; i++) {
              const p0 = sceneToViewport(snap.laserTrail[i - 1], viewport);
              const p1 = sceneToViewport(snap.laserTrail[i], viewport);
              const age = (now - snap.laserTrail[i].t) / 750;
              const alpha = Math.max(0, 1 - age);
              ctx.beginPath();
              ctx.moveTo(p0.x, p0.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.strokeStyle = `rgba(239, 68, 68, ${alpha * 0.85})`;
              ctx.lineWidth = Math.max(1.5, 6 * alpha);
              ctx.shadowColor = "rgba(239, 68, 68, 0.9)";
              ctx.shadowBlur = 10;
              ctx.stroke();
            }
            const head = sceneToViewport(
              snap.laserTrail[snap.laserTrail.length - 1],
              viewport
            );
            ctx.beginPath();
            ctx.arc(head.x, head.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = "#ffffff";
            ctx.shadowColor = "#ef4444";
            ctx.shadowBlur = 16;
            ctx.fill();
            ctx.restore();
          }

          // 4. Eraser preview ring
          if (snap.eraserScreenPos) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(
              snap.eraserScreenPos.x,
              snap.eraserScreenPos.y,
              snap.eraserRadiusPx * viewport.zoom,
              0,
              Math.PI * 2
            );
            ctx.strokeStyle = "rgba(244, 63, 94, 0.9)";
            ctx.fillStyle = "rgba(244, 63, 94, 0.1)";
            ctx.lineWidth = 1.5;
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          // 5. Virtual Ruler (Phase 4)
          if (snap.ruler.active) {
            const rad = (snap.ruler.angleDeg * Math.PI) / 180;
            const p1 = sceneToViewport({ x: snap.ruler.x, y: snap.ruler.y }, viewport);
            const p2Scene = {
              x: snap.ruler.x + Math.cos(rad) * snap.ruler.lengthPx,
              y: snap.ruler.y + Math.sin(rad) * snap.ruler.lengthPx,
            };
            const p2 = sceneToViewport(p2Scene, viewport);
            const lenScreen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
            const rulerDepth = 44;

            ctx.save();
            ctx.translate(p1.x, p1.y);
            ctx.rotate(rad);

            ctx.fillStyle = "rgba(30, 41, 59, 0.82)";
            ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(0, 0, lenScreen, rulerDepth, 6);
            ctx.fill();
            ctx.stroke();

            const totalCm = snap.ruler.lengthPx / pxPerCm;
            const pxPerCmScreen = pxPerCm * viewport.zoom;
            ctx.strokeStyle = "rgba(226, 232, 240, 0.78)";
            ctx.fillStyle = "#e2e8f0";
            ctx.font = "10px sans-serif";
            ctx.textAlign = "center";
            for (let mm = 0; mm <= Math.floor(totalCm * 10); mm++) {
              const xTick = (mm / 10) * pxPerCmScreen;
              if (xTick > lenScreen - 4) break;
              const isCm = mm % 10 === 0;
              const isHalf = mm % 5 === 0;
              const tickLen = isCm ? 13 : isHalf ? 9 : 5;
              ctx.beginPath();
              ctx.moveTo(xTick, 0);
              ctx.lineTo(xTick, tickLen);
              ctx.stroke();
              if (isCm && pxPerCmScreen >= 18) {
                ctx.fillText(String(mm / 10), xTick, 24);
              }
            }

            ctx.beginPath();
            ctx.arc(lenScreen - 12, rulerDepth / 2, 7, 0, Math.PI * 2);
            ctx.fillStyle = "#38bdf8";
            ctx.fill();

            const lockParts = [
              `${snap.ruler.angleDeg.toFixed(1)}°`,
              `${totalCm.toFixed(1)} cm`,
            ];
            if (snap.ruler.angleLocked) lockParts.push("Ang Locked");
            if (snap.ruler.lengthLocked) lockParts.push("Len Locked");
            const badgeText = lockParts.join(" • ");
            ctx.font = "600 11px sans-serif";
            const tw = ctx.measureText(badgeText).width + 14;
            ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
            ctx.beginPath();
            ctx.roundRect(Math.max(8, lenScreen / 2 - tw / 2), -26, tw, 20, 6);
            ctx.fill();
            ctx.fillStyle = "#f8fafc";
            ctx.textAlign = "center";
            ctx.fillText(badgeText, Math.max(8 + tw / 2, lenScreen / 2), -12);

            ctx.restore();
          }

          // 6. Virtual Drafting Compass (Phase 4)
          if (snap.compass.active) {
            const centerVp = sceneToViewport(
              { x: snap.compass.cx, y: snap.compass.cy },
              viewport
            );
            const rScreen = snap.compass.radiusPx * viewport.zoom;
            const nibX = centerVp.x + Math.cos(snap.compass.sweepAngleRad) * rScreen;
            const nibY = centerVp.y + Math.sin(snap.compass.sweepAngleRad) * rScreen;

            ctx.save();
            ctx.beginPath();
            ctx.arc(centerVp.x, centerVp.y, rScreen, 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(56, 189, 248, 0.38)";
            ctx.lineWidth = 1.25;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (snap.compass.isSweeping) {
              ctx.beginPath();
              ctx.arc(
                centerVp.x,
                centerVp.y,
                rScreen,
                snap.compass.startSweepRad,
                snap.compass.sweepAngleRad,
                false
              );
              ctx.strokeStyle = "#38bdf8";
              ctx.lineWidth = 2.4;
              ctx.stroke();
            }

            const midX = (centerVp.x + nibX) / 2;
            const midY = (centerVp.y + nibY) / 2 - 42;
            ctx.beginPath();
            ctx.moveTo(centerVp.x, centerVp.y);
            ctx.lineTo(midX, midY);
            ctx.lineTo(nibX, nibY);
            ctx.strokeStyle = "#cbd5e1";
            ctx.lineWidth = 2.5;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(centerVp.x, centerVp.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = "#f59e0b";
            ctx.fill();
            ctx.strokeStyle = "#0f172a";
            ctx.lineWidth = 1.5;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(nibX, nibY, 7, 0, Math.PI * 2);
            ctx.fillStyle = "#38bdf8";
            ctx.fill();
            ctx.strokeStyle = "#0f172a";
            ctx.stroke();

            const rCm = (snap.compass.radiusPx / pxPerCm).toFixed(2);
            const rLabel = `r = ${rCm} cm${snap.compass.radiusLocked ? " (Locked)" : ""}`;
            ctx.font = "600 11px sans-serif";
            const bw = ctx.measureText(rLabel).width + 12;
            ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
            ctx.beginPath();
            ctx.roundRect(nibX + 10, nibY - 22, bw, 20, 6);
            ctx.fill();
            ctx.fillStyle = "#f8fafc";
            ctx.fillText(rLabel, nibX + 16, nibY - 8);

            ctx.restore();
          }

          // 7. Trim highlight preview
          if (snap.trimPreviewPoints && snap.trimPreviewPoints.length >= 2) {
            ctx.save();
            ctx.beginPath();
            const first = sceneToViewport(snap.trimPreviewPoints[0], viewport);
            ctx.moveTo(first.x, first.y);
            for (let i = 1; i < snap.trimPreviewPoints.length; i++) {
              const p = sceneToViewport(snap.trimPreviewPoints[i], viewport);
              ctx.lineTo(p.x, p.y);
            }
            ctx.strokeStyle = "#f43f5e";
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.restore();
          }

          // 8. Node / Vertex Edit handles
          if (snap.activeNodeHandles.length > 0) {
            ctx.save();
            for (const h of snap.activeNodeHandles) {
              const vp = sceneToViewport({ x: h.x, y: h.y }, viewport);
              ctx.beginPath();
              ctx.arc(vp.x, vp.y, h.selected ? 6.5 : 5, 0, Math.PI * 2);
              ctx.fillStyle = h.selected ? "#f59e0b" : "#38bdf8";
              ctx.fill();
              ctx.strokeStyle = "#0f172a";
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            ctx.restore();
          }

          if (snap.nodeMarqueeBox) {
            const b1 = sceneToViewport(
              { x: snap.nodeMarqueeBox.x1, y: snap.nodeMarqueeBox.y1 },
              viewport
            );
            const b2 = sceneToViewport(
              { x: snap.nodeMarqueeBox.x2, y: snap.nodeMarqueeBox.y2 },
              viewport
            );
            ctx.save();
            ctx.strokeStyle = "#f59e0b";
            ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.fillRect(b1.x, b1.y, b2.x - b1.x, b2.y - b1.y);
            ctx.strokeRect(b1.x, b1.y, b2.x - b1.x, b2.y - b1.y);
            ctx.restore();
          }

          // 9. Snap Glyph
          if (snap.snapIndicator) {
            const sp = sceneToViewport(snap.snapIndicator, viewport);
            ctx.save();
            ctx.strokeStyle = "#22c55e";
            ctx.fillStyle = "rgba(34, 197, 94, 0.25)";
            ctx.lineWidth = 2;
            const s = 6;
            if (snap.snapIndicator.kind === "endpoint" || snap.snapIndicator.kind === "quadrant") {
              ctx.fillRect(sp.x - s, sp.y - s, s * 2, s * 2);
              ctx.strokeRect(sp.x - s, sp.y - s, s * 2, s * 2);
            } else if (snap.snapIndicator.kind === "midpoint") {
              ctx.beginPath();
              ctx.moveTo(sp.x, sp.y - s - 1);
              ctx.lineTo(sp.x + s + 1, sp.y);
              ctx.lineTo(sp.x, sp.y + s + 1);
              ctx.lineTo(sp.x - s - 1, sp.y);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            } else if (snap.snapIndicator.kind === "intersection") {
              ctx.beginPath();
              ctx.moveTo(sp.x - s, sp.y - s);
              ctx.lineTo(sp.x + s, sp.y + s);
              ctx.moveTo(sp.x + s, sp.y - s);
              ctx.lineTo(sp.x - s, sp.y + s);
              ctx.stroke();
            } else {
              ctx.beginPath();
              ctx.arc(sp.x, sp.y, s, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

      if (keepAnimating) {
        schedule();
      }
    };

    registerInvalidate?.(schedule);
    const unsubViewport = viewportStore ? viewportStore.subscribe(schedule) : () => {};
    schedule();

    return () => {
      cancelled = true;
      unsubViewport();
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      registerInvalidate?.(() => {});
    };
  }, [
    elements,
    height,
    isDarkTheme,
    mode,
    overlayStateRef,
    pxPerCm,
    registerInvalidate,
    showInfiniteGrid,
    viewportProp,
    viewportStore,
    width,
  ]);

  const lockedElements = useMemo(
    () =>
      elements.filter((el) => {
        if (el.isDeleted || !el.locked) return false;
        const kind = (el.customData as { kind?: string } | undefined)?.kind;
        return kind !== "page-frame";
      }),
    [elements]
  );

  return (
    <div className="en-overlay-layer">
      <canvas ref={canvasRef} className="en-overlay-canvas" />
      {lockedElements.length > 0 && (
        <LockedBadgesOverlay
          lockedElements={lockedElements}
          viewportStore={viewportStore}
          fallbackViewport={fallbackViewport}
          onUnlockElement={onUnlockElement}
        />
      )}
    </div>
  );
};
