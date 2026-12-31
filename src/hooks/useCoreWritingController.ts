import { useEffect, useRef } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { parseCustomData } from "../core/customData";
import { isInteractiveUiTarget } from "../core/inputUtils";
import type { OverlayStateSnapshot, PrimaryToolId } from "../core/toolTypes";
import { recomputeDimensionsForScene } from "../tools/dimensionTools";
import { fillClosedRegionAtPoint } from "../tools/regionFill";
import { applyVectorEraserAtPoint } from "../tools/vectorEraser";

export const CORE_CUSTOM_TOOLS: ReadonlySet<PrimaryToolId> = new Set([
  "eraser",
  "lasso",
  "laser",
  "fill",
  "text",
  "latex",
]);

export interface CoreWritingControllerState {
  activeTool: PrimaryToolId;
  stylusOnly: boolean;
  eraserMode: "by-size" | "whole-stroke";
  eraserRadius: number;
  fillColor: string;
  fillOpacity: number;
  pxPerCm: number;
  cadBetaEnabled: boolean;
}

export interface CoreWritingControllerDeps {
  stageRef: React.RefObject<HTMLDivElement>;
  apiRef: React.MutableRefObject<ExcalidrawImperativeAPI | null>;
  overlayStateRef: React.MutableRefObject<OverlayStateSnapshot>;
  invalidateOverlay: () => void;
  state: CoreWritingControllerState;
  hasBlockingPopover: () => boolean;
  onSelectTool: (tool: PrimaryToolId) => void;
  onOpenTextEditorAt: (sceneX: number, sceneY: number, clientX: number, clientY: number) => void;
  onOpenLatexAt: (sceneX: number, sceneY: number, clientX: number, clientY: number) => void;
  onShowToast: (message: string, durationMs?: number) => void;
}

function pointInPolygon(
  px: number,
  py: number,
  poly: ReadonlyArray<{ x: number; y: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Owns pointer interactions ONLY when a core non-Excalidraw writing tool
 * (`eraser | lasso | laser | fill | text | latex`) is active.
 * Attaches ZERO listeners during native `pen`, `highlighter`, `select`, or `hand`
 * tools so Excalidraw handles strokes, selection, and gestures unimpeded.
 */
export function useCoreWritingController(deps: CoreWritingControllerDeps): void {
  const isCustomCoreActive = CORE_CUSTOM_TOOLS.has(deps.state.activeTool);

  const latestRef = useRef({ deps });
  latestRef.current = { deps };

  useEffect(() => {
    const stageEl = deps.stageRef.current;
    if (!stageEl || !isCustomCoreActive) {
      return;
    }

    let activePointerId: number | null = null;
    const activeTouchIds = new Set<number>();
    let eraserBeforeSnapshot: readonly ExcalidrawElement[] | null = null;
    let eraserWorkingElements: ExcalidrawElement[] | null = null;
    let eraserChanged = false;
    let eraserRafId: number | null = null;
    let lassoActive = false;
    let laserActive = false;

    const cancelEraserRaf = () => {
      if (eraserRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(eraserRafId);
      }
      eraserRafId = null;
    };

    const scheduleEraserPreviewFlush = () => {
      if (eraserRafId !== null) return;
      if (typeof requestAnimationFrame !== "function") {
        const api = latestRef.current.deps.apiRef.current;
        if (api && eraserWorkingElements) {
          api.updateScene({
            elements: eraserWorkingElements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
        return;
      }
      eraserRafId = requestAnimationFrame(() => {
        eraserRafId = null;
        const api = latestRef.current.deps.apiRef.current;
        if (api && eraserWorkingElements && activePointerId !== null) {
          api.updateScene({
            elements: eraserWorkingElements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      });
    };

    const getCoords = (clientX: number, clientY: number) => {
      const api = latestRef.current.deps.apiRef.current;
      if (!api) return null;
      const rect = stageEl.getBoundingClientRect();
      const st = api.getAppState();
      const zoom = st.zoom?.value || 1;
      const screenX = clientX - rect.left;
      const screenY = clientY - rect.top;
      return {
        zoom,
        screenX,
        screenY,
        sceneX: screenX / zoom - st.scrollX,
        sceneY: screenY / zoom - st.scrollY,
      };
    };

    const cleanupActiveOperation = (commit: boolean) => {
      cancelEraserRaf();
      const { apiRef, overlayStateRef, invalidateOverlay, onSelectTool, state } =
        latestRef.current.deps;
      const api = apiRef.current;

      if (activePointerId !== null && api && eraserBeforeSnapshot && eraserWorkingElements) {
        if (commit && eraserChanged) {
          let finalEls: readonly ExcalidrawElement[] = eraserWorkingElements;
          if (state.cadBetaEnabled) {
            finalEls = recomputeDimensionsForScene(finalEls, state.pxPerCm);
          }
          // Restore baseline via NEVER, then commit ONE atomic diff via IMMEDIATELY
          api.updateScene({
            elements: eraserBeforeSnapshot as ExcalidrawElement[],
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          api.updateScene({
            elements: finalEls as ExcalidrawElement[],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        } else if (!commit && eraserChanged) {
          api.updateScene({
            elements: eraserBeforeSnapshot as ExcalidrawElement[],
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
      }

      if (lassoActive && commit && api) {
        const poly = overlayStateRef.current.lassoPoints;
        if (poly.length >= 3) {
          const selectedElementIds: Record<string, true> = {};
          for (const el of api.getSceneElements()) {
            if (el.isDeleted || el.locked) continue;
            const custom = parseCustomData(el.customData);
            if (custom?.kind === "page-frame") continue;
            const cx = el.x + el.width / 2;
            const cy = el.y + el.height / 2;
            if (pointInPolygon(cx, cy, poly)) {
              selectedElementIds[el.id] = true;
            }
          }
          api.updateScene({
            appState: { selectedElementIds },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          if (Object.keys(selectedElementIds).length > 0) {
            onSelectTool("select");
          }
        }
      }

      overlayStateRef.current.lassoPoints = [];
      if (!commit) {
        overlayStateRef.current.eraserScreenPos = null;
      }
      activePointerId = null;
      eraserBeforeSnapshot = null;
      eraserWorkingElements = null;
      eraserChanged = false;
      lassoActive = false;
      laserActive = false;
      invalidateOverlay();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      const cur = latestRef.current.deps;
      if (cur.hasBlockingPopover()) return;
      if (e.pointerType === "touch") {
        activeTouchIds.add(e.pointerId);
        if (activeTouchIds.size >= 2) {
          // Multi-touch started (pinch/zoom): cancel any partial 1-finger touch op cleanly
          cleanupActiveOperation(false);
          return;
        }
      }
      if (cur.state.stylusOnly && e.pointerType === "touch") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (activePointerId !== null) return;

      const tool = cur.state.activeTool;
      const api = cur.apiRef.current;
      const coords = getCoords(e.clientX, e.clientY);
      if (!api || !coords) return;

      if (tool === "text") {
        e.preventDefault();
        e.stopPropagation();
        cur.onOpenTextEditorAt(coords.sceneX, coords.sceneY, e.clientX, e.clientY);
        return;
      }

      if (tool === "latex") {
        e.preventDefault();
        e.stopPropagation();
        cur.onOpenLatexAt(coords.sceneX, coords.sceneY, e.clientX, e.clientY);
        return;
      }

      if (tool === "fill") {
        e.preventDefault();
        e.stopPropagation();
        const res = fillClosedRegionAtPoint(
          api.getSceneElements(),
          coords.sceneX,
          coords.sceneY,
          cur.state.fillColor,
          cur.state.fillOpacity
        );
        if (res.ok) {
          api.updateScene({
            elements: [...api.getSceneElementsIncludingDeleted(), res.element],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        } else {
          cur.onShowToast(res.reason || "No closed region detected", 1800);
        }
        return;
      }

      if (tool === "eraser") {
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        const before = api.getSceneElementsIncludingDeleted().map((el) => ({ ...el }));
        eraserBeforeSnapshot = before;
        const step = applyVectorEraserAtPoint(
          before,
          coords.sceneX,
          coords.sceneY,
          cur.state.eraserRadius,
          cur.state.eraserMode
        );
        eraserWorkingElements = step.elements;
        eraserChanged = step.changed;
        if (step.changed) {
          api.updateScene({
            elements: step.elements,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        }
        cur.overlayStateRef.current.eraserScreenPos = {
          x: coords.screenX,
          y: coords.screenY,
        };
        cur.overlayStateRef.current.eraserRadiusPx = cur.state.eraserRadius;
        cur.invalidateOverlay();
        return;
      }

      if (tool === "lasso") {
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        lassoActive = true;
        cur.overlayStateRef.current.lassoPoints = [
          { x: coords.sceneX, y: coords.sceneY },
        ];
        cur.invalidateOverlay();
        return;
      }

      if (tool === "laser") {
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        laserActive = true;
        cur.overlayStateRef.current.laserTrail.push({
          x: coords.sceneX,
          y: coords.sceneY,
          t: Date.now(),
        });
        cur.invalidateOverlay();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const cur = latestRef.current.deps;
      if (cur.state.stylusOnly && e.pointerType === "touch") return;
      const tool = cur.state.activeTool;
      const api = cur.apiRef.current;
      const coords = getCoords(e.clientX, e.clientY);
      if (!api || !coords) return;

      if (tool === "eraser") {
        cur.overlayStateRef.current.eraserScreenPos = {
          x: coords.screenX,
          y: coords.screenY,
        };
        cur.overlayStateRef.current.eraserRadiusPx = cur.state.eraserRadius;
        cur.invalidateOverlay();

        if (activePointerId === e.pointerId && eraserWorkingElements) {
          const step = applyVectorEraserAtPoint(
            eraserWorkingElements,
            coords.sceneX,
            coords.sceneY,
            cur.state.eraserRadius,
            cur.state.eraserMode
          );
          if (step.changed) {
            eraserWorkingElements = step.elements;
            eraserChanged = true;
            scheduleEraserPreviewFlush();
          }
        }
        return;
      }

      if (tool === "lasso" && lassoActive && activePointerId === e.pointerId) {
        const poly = cur.overlayStateRef.current.lassoPoints;
        const last = poly[poly.length - 1];
        if (!last || Math.hypot(coords.sceneX - last.x, coords.sceneY - last.y) >= 4) {
          poly.push({ x: coords.sceneX, y: coords.sceneY });
          cur.invalidateOverlay();
        }
        return;
      }

      if (tool === "laser" && laserActive && activePointerId === e.pointerId) {
        cur.overlayStateRef.current.laserTrail.push({
          x: coords.sceneX,
          y: coords.sceneY,
          t: Date.now(),
        });
        cur.invalidateOverlay();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") activeTouchIds.delete(e.pointerId);
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      cleanupActiveOperation(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType === "touch") activeTouchIds.delete(e.pointerId);
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      cleanupActiveOperation(false);
    };

    const onPointerLeave = () => {
      const { overlayStateRef, invalidateOverlay } = latestRef.current.deps;
      if (overlayStateRef.current.eraserScreenPos) {
        overlayStateRef.current.eraserScreenPos = null;
        invalidateOverlay();
      }
    };

    const onWindowBlur = () => {
      activeTouchIds.clear();
      cleanupActiveOperation(false);
    };

    stageEl.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    stageEl.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("blur", onWindowBlur);

    return () => {
      stageEl.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      stageEl.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onWindowBlur);
      cleanupActiveOperation(false);
    };
  }, [deps.stageRef, isCustomCoreActive]);
}
