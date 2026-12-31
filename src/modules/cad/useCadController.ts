import { useCallback, useEffect, useRef } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { PointRef } from "../../core/customData";
import { isInteractiveUiTarget } from "../../core/inputUtils";
import type {
  CompassState,
  OverlayStateSnapshot,
  PrimaryToolId,
  RulerState,
} from "../../core/toolTypes";
import type { PenPreset } from "../../settings";
import { buildCompassArcElement, hitTestCompass } from "../../tools/compassController";
import {
  buildAngleDimensionElements,
  buildLengthDimensionElements,
  makePointRefAtScenePos,
  recomputeDimensionsForScene,
} from "../../tools/dimensionTools";
import {
  buildPrimitiveElement,
  buildStraightLineElement,
} from "../../tools/geometryPrimitives";
import {
  extractEditableNodes,
  findHandlesInBox,
  moveSelectedNodes,
  nodeHandleKey,
} from "../../tools/nodeEditor";
import {
  dragRulerTipHandle,
  hitTestRuler,
  snapStrokePointToRulerEdge,
} from "../../tools/rulerController";
import { SpatialSnapIndex } from "../../tools/snapEngine";
import { findTrimCandidateAtPoint } from "../../tools/trimTool";

export const CAD_TOOLS: ReadonlySet<PrimaryToolId> = new Set([
  "line",
  "circle",
  "triangle",
  "rectangle",
  "polygon",
  "node-edit",
  "trim",
  "dim-length",
  "dim-angle",
]);

export function isCadTool(tool: PrimaryToolId): boolean {
  return CAD_TOOLS.has(tool);
}

export interface CadControllerOptions {
  cadBetaEnabled: boolean;
  stageRef: React.RefObject<HTMLDivElement>;
  apiRef: React.MutableRefObject<ExcalidrawImperativeAPI | null>;
  overlayStateRef: React.MutableRefObject<OverlayStateSnapshot>;
  invalidateOverlay: () => void;
  activeTool: PrimaryToolId;
  stylusOnly: boolean;
  magneticSnap: boolean;
  pxPerCm: number;
  polygonSides: number;
  penPresets: PenPreset[];
  activePenIndex: number;
  rulerState: RulerState;
  setRulerState: React.Dispatch<React.SetStateAction<RulerState>>;
  compassState: CompassState;
  setCompassState: React.Dispatch<React.SetStateAction<CompassState>>;
  hasBlockingPopover: () => boolean;
  onShowToast: (msg: string, durationMs?: number) => void;
}

/**
 * Isolated CAD drafting & geometry controller (Beta-gated via `cadBetaEnabled`).
 * - Reads all mutable CAD state (`rulerState`, `compassState`, `penPresets`, etc.) from `latestRef`
 *   so `pointerup` / `pointermove` never hit stale closures.
 * - Zero per-`pointermove` toast spam during ruler snapping.
 * - Atomic `NEVER(before)` -> `IMMEDIATELY(after)` scene commits so Excalidraw undo/redo stays clean.
 */
export function useCadController(options: CadControllerOptions) {
  const snapIndexRef = useRef<SpatialSnapIndex>(new SpatialSnapIndex());
  const selectedNodeKeysRef = useRef<Set<string>>(new Set());
  const lengthDimStartRef = useRef<{
    ref: PointRef;
    pt: { x: number; y: number };
  } | null>(null);
  const angleDimRefsRef = useRef<{
    vertex?: { ref: PointRef; pt: { x: number; y: number } };
    ray1?: { ref: PointRef; pt: { x: number; y: number } };
  }>({});

  const latestRef = useRef(options);
  latestRef.current = options;

  const rebuildSnapAndNodes = useCallback(
    (elements: readonly ExcalidrawElement[], toolOverride?: PrimaryToolId) => {
      const cur = latestRef.current;
      if (!cur.cadBetaEnabled) return;
      snapIndexRef.current.rebuild(elements);
      const effectiveTool = toolOverride ?? cur.activeTool;
      if (effectiveTool === "node-edit") {
        cur.overlayStateRef.current.activeNodeHandles = extractEditableNodes(
          elements,
          selectedNodeKeysRef.current
        );
      } else {
        cur.overlayStateRef.current.activeNodeHandles = [];
      }
      cur.invalidateOverlay();
    },
    []
  );

  // Sync Beta gate disable: clear CAD overlays immediately when toggled off
  useEffect(() => {
    const cur = latestRef.current;
    if (!options.cadBetaEnabled) {
      cur.overlayStateRef.current.ruler.active = false;
      cur.overlayStateRef.current.compass.active = false;
      cur.overlayStateRef.current.activeNodeHandles = [];
      cur.overlayStateRef.current.nodeMarqueeBox = null;
      cur.overlayStateRef.current.trimPreviewPoints = null;
      cur.overlayStateRef.current.rulerDrawLengthCm = null;
      cur.overlayStateRef.current.angleDimStage = null;
      cur.overlayStateRef.current.snapIndicator = null;
      selectedNodeKeysRef.current.clear();
      lengthDimStartRef.current = null;
      angleDimRefsRef.current = {};
      cur.invalidateOverlay();
    } else {
      const api = cur.apiRef.current;
      if (api) {
        rebuildSnapAndNodes(api.getSceneElements(), options.activeTool);
      }
    }
  }, [options.cadBetaEnabled, options.activeTool, rebuildSnapAndNodes]);

  useEffect(() => {
    const stageEl = options.stageRef.current;
    if (!stageEl || !options.cadBetaEnabled) {
      return;
    }

    let activePointerId: number | null = null;
    let rulerDrag: {
      mode: "body" | "tip-handle";
      startSceneX: number;
      startSceneY: number;
      origX: number;
      origY: number;
    } | null = null;
    let compassDrag: {
      mode: "pivot" | "nib";
      startSceneX: number;
      startSceneY: number;
      origCx: number;
      origCy: number;
      startAngle: number;
    } | null = null;
    let rulerStrokeSnap: {
      startPt: { x: number; y: number };
      endPt: { x: number; y: number };
      previewId: string;
      beforeSnapshot: ExcalidrawElement[];
    } | null = null;
    let shapeDraw: {
      kind: "line" | "circle" | "triangle" | "rectangle" | "polygon";
      startPt: { x: number; y: number };
      previewId: string;
      beforeSnapshot: ExcalidrawElement[];
    } | null = null;
    let nodeEditDrag: {
      mode: "drag" | "marquee";
      startSceneX: number;
      startSceneY: number;
      beforeSnapshot: ExcalidrawElement[];
      changed: boolean;
    } | null = null;

    const getScenePt = (clientX: number, clientY: number) => {
      const api = latestRef.current.apiRef.current;
      if (!api) return null;
      const rect = stageEl.getBoundingClientRect();
      const st = api.getAppState();
      const zoom = st.zoom?.value || 1;
      return {
        x: (clientX - rect.left) / zoom - st.scrollX,
        y: (clientY - rect.top) / zoom - st.scrollY,
        zoom,
      };
    };

    const querySnap = (pt: { x: number; y: number }, zoom: number) => {
      const cur = latestRef.current;
      const api = cur.apiRef.current;
      const st = api?.getAppState();
      return snapIndexRef.current.query(pt, {
        enabled: cur.magneticSnap,
        thresholdScene: 14 / Math.max(0.25, zoom),
        ruler: cur.rulerState,
        gridSize: st?.gridModeEnabled ? (st.gridSize ?? undefined) : undefined,
      });
    };

    const resetTransientState = (commit: boolean) => {
      const cur = latestRef.current;
      const api = cur.apiRef.current;

      if (rulerStrokeSnap && api) {
        api.updateScene({
          elements: rulerStrokeSnap.beforeSnapshot,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        if (commit) {
          const distPx = Math.hypot(
            rulerStrokeSnap.endPt.x - rulerStrokeSnap.startPt.x,
            rulerStrokeSnap.endPt.y - rulerStrokeSnap.startPt.y
          );
          if (distPx >= 3) {
            const preset =
              cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
            const finalEl = buildStraightLineElement(
              rulerStrokeSnap.startPt,
              rulerStrokeSnap.endPt,
              preset.color,
              preset.width
            );
            api.updateScene({
              elements: [...rulerStrokeSnap.beforeSnapshot, finalEl],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }
        }
        cur.overlayStateRef.current.rulerDrawLengthCm = null;
        rulerStrokeSnap = null;
      }

      if (compassDrag) {
        const comp = { ...cur.overlayStateRef.current.compass };
        if (compassDrag.mode === "nib" && commit) {
          const sweep = comp.sweepAngleRad - comp.startSweepRad;
          if (api && Math.abs(sweep) > 0.05) {
            const preset =
              cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
            const arcEl = buildCompassArcElement({
              cx: comp.cx,
              cy: comp.cy,
              radiusPx: comp.radiusPx,
              startAngleRad: comp.startSweepRad,
              endAngleRad: comp.sweepAngleRad,
              strokeColor: preset.color,
              strokeWidth: preset.width,
            });
            api.updateScene({
              elements: [...api.getSceneElementsIncludingDeleted(), arcEl],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }
        }
        const ended: CompassState = { ...comp, isSweeping: false };
        cur.overlayStateRef.current.compass = ended;
        cur.setCompassState(ended);
        compassDrag = null;
      }

      if (shapeDraw && api) {
        if (!commit) {
          api.updateScene({
            elements: shapeDraw.beforeSnapshot,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        } else {
          const currentActive = api
            .getSceneElementsIncludingDeleted()
            .filter((el) => el.id === shapeDraw!.previewId && !el.isDeleted);
          if (currentActive.length > 0) {
            const previewEl = currentActive[0];
            const finalEls = [
              ...shapeDraw.beforeSnapshot,
              {
                ...previewEl,
                id: `${shapeDraw.kind}_${Date.now().toString(36)}_${Math.random()
                  .toString(36)
                  .slice(2, 6)}`,
              },
            ];
            api.updateScene({
              elements: shapeDraw.beforeSnapshot,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
            api.updateScene({
              elements: recomputeDimensionsForScene(finalEls, cur.pxPerCm),
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          } else {
            api.updateScene({
              elements: shapeDraw.beforeSnapshot,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          }
        }
        shapeDraw = null;
      }

      if (nodeEditDrag && api) {
        if (nodeEditDrag.mode === "drag" && nodeEditDrag.changed) {
          if (commit) {
            const finalEls = api.getSceneElementsIncludingDeleted();
            api.updateScene({
              elements: nodeEditDrag.beforeSnapshot,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
            api.updateScene({
              elements: finalEls,
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          } else {
            api.updateScene({
              elements: nodeEditDrag.beforeSnapshot,
              captureUpdate: CaptureUpdateAction.NEVER,
            });
          }
        } else if (nodeEditDrag.mode === "marquee") {
          const box = cur.overlayStateRef.current.nodeMarqueeBox;
          if (commit && box) {
            const allNodes = extractEditableNodes(
              api.getSceneElements(),
              selectedNodeKeysRef.current
            );
            const inside = findHandlesInBox(
              allNodes,
              box.x1,
              box.y1,
              box.x2,
              box.y2
            );
            const nextKeys = new Set<string>();
            for (const h of inside) {
              nextKeys.add(nodeHandleKey(h.elementId, h.pointIndex));
            }
            selectedNodeKeysRef.current = nextKeys;
            cur.overlayStateRef.current.activeNodeHandles = extractEditableNodes(
              api.getSceneElements(),
              nextKeys
            );
          }
          cur.overlayStateRef.current.nodeMarqueeBox = null;
        }
        nodeEditDrag = null;
      }

      rulerDrag = null;
      activePointerId = null;
      cur.overlayStateRef.current.snapIndicator = null;
      cur.invalidateOverlay();
    };

    const activeTouchIds = new Set<number>();

    const onPointerDownCapture = (e: PointerEvent) => {
      if (isInteractiveUiTarget(e.target)) return;
      const cur = latestRef.current;
      if (cur.hasBlockingPopover()) return;
      if (e.pointerType === "touch") {
        activeTouchIds.add(e.pointerId);
        if (activeTouchIds.size >= 2) {
          resetTransientState(false);
          return;
        }
      }
      if (cur.stylusOnly && e.pointerType === "touch") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (activePointerId !== null) return;

      const api = cur.apiRef.current;
      const scenePt = getScenePt(e.clientX, e.clientY);
      if (!api || !scenePt) return;

      // 1. Virtual Ruler handle hit test
      if (cur.overlayStateRef.current.ruler.active) {
        const hit = hitTestRuler(
          cur.overlayStateRef.current.ruler,
          scenePt,
          scenePt.zoom
        );
        if (hit !== "none") {
          e.preventDefault();
          e.stopPropagation();
          activePointerId = e.pointerId;
          rulerDrag = {
            mode: hit,
            startSceneX: scenePt.x,
            startSceneY: scenePt.y,
            origX: cur.overlayStateRef.current.ruler.x,
            origY: cur.overlayStateRef.current.ruler.y,
          };
          return;
        }
      }

      // 2. Virtual Compass handle hit test
      if (cur.overlayStateRef.current.compass.active) {
        const cHit = hitTestCompass(
          cur.overlayStateRef.current.compass,
          scenePt,
          scenePt.zoom
        );
        if (cHit !== "none") {
          e.preventDefault();
          e.stopPropagation();
          activePointerId = e.pointerId;
          const comp = cur.overlayStateRef.current.compass;
          compassDrag = {
            mode: cHit,
            startSceneX: scenePt.x,
            startSceneY: scenePt.y,
            origCx: comp.cx,
            origCy: comp.cy,
            startAngle: Math.atan2(scenePt.y - comp.cy, scenePt.x - comp.cx),
          };
          if (cHit === "nib") {
            const nextComp: CompassState = {
              ...comp,
              isSweeping: true,
              startSweepRad: comp.sweepAngleRad,
            };
            cur.overlayStateRef.current.compass = nextComp;
            cur.setCompassState(nextComp);
            cur.invalidateOverlay();
          }
          return;
        }
      }

      const tool = cur.activeTool;

      // 3. Magnetic Ruler-edge snap when pen is active & near ruler edge
      if (tool === "pen" && cur.overlayStateRef.current.ruler.active) {
        const edgeSnap = snapStrokePointToRulerEdge(
          cur.overlayStateRef.current.ruler,
          scenePt,
          cur.pxPerCm,
          18 / Math.max(0.25, scenePt.zoom)
        );
        if (edgeSnap.snapped) {
          e.preventDefault();
          e.stopPropagation();
          activePointerId = e.pointerId;
          const snappedPt = { x: edgeSnap.x, y: edgeSnap.y };
          rulerStrokeSnap = {
            startPt: snappedPt,
            endPt: snappedPt,
            previewId: `ruler_line_${Date.now().toString(36)}`,
            beforeSnapshot: api
              .getSceneElementsIncludingDeleted()
              .map((el) => ({ ...el })),
          };
          cur.overlayStateRef.current.snapIndicator = {
            kind: "ruler",
            x: snappedPt.x,
            y: snappedPt.y,
          };
          cur.invalidateOverlay();
          return;
        }
      }

      if (!CAD_TOOLS.has(tool)) {
        return;
      }

      // 4. Explicit CAD tools
      if (
        tool === "line" ||
        tool === "circle" ||
        tool === "triangle" ||
        tool === "rectangle" ||
        tool === "polygon"
      ) {
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        const { point, snap } = querySnap(scenePt, scenePt.zoom);
        cur.overlayStateRef.current.snapIndicator = snap;
        shapeDraw = {
          kind: tool,
          startPt: point,
          previewId: `cad_preview_${Date.now().toString(36)}`,
          beforeSnapshot: api
            .getSceneElementsIncludingDeleted()
            .map((el) => ({ ...el })),
        };
        cur.invalidateOverlay();
        return;
      }

      if (tool === "node-edit") {
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        const allNodes = extractEditableNodes(
          api.getSceneElements(),
          selectedNodeKeysRef.current
        );
        cur.overlayStateRef.current.activeNodeHandles = allNodes;
        const hitR = 14 / Math.max(0.25, scenePt.zoom);
        let hitNode: (typeof allNodes)[number] | null = null;
        for (const h of allNodes) {
          if (Math.hypot(h.x - scenePt.x, h.y - scenePt.y) <= hitR) {
            hitNode = h;
            break;
          }
        }
        const beforeSnapshot = api
          .getSceneElementsIncludingDeleted()
          .map((el) => ({ ...el }));

        if (hitNode) {
          const clickedKey = nodeHandleKey(hitNode.elementId, hitNode.pointIndex);
          if (!selectedNodeKeysRef.current.has(clickedKey)) {
            const coLocated = allNodes.filter(
              (h) => Math.hypot(h.x - hitNode!.x, h.y - hitNode!.y) < 3
            );
            const nextKeys = new Set<string>();
            for (const c of coLocated) {
              nextKeys.add(nodeHandleKey(c.elementId, c.pointIndex));
            }
            selectedNodeKeysRef.current = nextKeys;
            cur.overlayStateRef.current.activeNodeHandles = extractEditableNodes(
              api.getSceneElements(),
              nextKeys
            );
          }
          nodeEditDrag = {
            mode: "drag",
            startSceneX: hitNode.x,
            startSceneY: hitNode.y,
            beforeSnapshot,
            changed: false,
          };
        } else {
          selectedNodeKeysRef.current.clear();
          cur.overlayStateRef.current.nodeMarqueeBox = {
            x1: scenePt.x,
            y1: scenePt.y,
            x2: scenePt.x,
            y2: scenePt.y,
          };
          nodeEditDrag = {
            mode: "marquee",
            startSceneX: scenePt.x,
            startSceneY: scenePt.y,
            beforeSnapshot,
            changed: false,
          };
        }
        cur.invalidateOverlay();
        return;
      }

      if (tool === "trim") {
        e.preventDefault();
        e.stopPropagation();
        const candidate = findTrimCandidateAtPoint(
          api.getSceneElements(),
          scenePt.x,
          scenePt.y,
          14 / Math.max(0.25, scenePt.zoom)
        );
        if (candidate) {
          const updated = recomputeDimensionsForScene(
            candidate.applyTrim(),
            cur.pxPerCm
          );
          api.updateScene({
            elements: updated,
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
          cur.overlayStateRef.current.trimPreviewPoints = null;
          rebuildSnapAndNodes(updated);
          cur.onShowToast("Segment trimmed", 1100);
        }
        return;
      }

      if (tool === "dim-length") {
        e.preventDefault();
        e.stopPropagation();
        const { point } = querySnap(scenePt, scenePt.zoom);
        const pRef = makePointRefAtScenePos(
          point,
          api.getSceneElements(),
          14 / Math.max(0.25, scenePt.zoom)
        );
        if (!lengthDimStartRef.current) {
          lengthDimStartRef.current = { ref: pRef, pt: point };
          cur.onShowToast("Tap second point for Length dimension", 1800);
        } else {
          const p1 = lengthDimStartRef.current;
          lengthDimStartRef.current = null;
          const preset =
            cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
          const dimEls = buildLengthDimensionElements({
            p1Ref: p1.ref,
            p2Ref: pRef,
            offset: 28,
            pxPerCm: cur.pxPerCm,
            elements: api.getSceneElements(),
            strokeColor: preset.color,
          });
          if (dimEls.length > 0) {
            api.updateScene({
              elements: [...api.getSceneElementsIncludingDeleted(), ...dimEls],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }
        }
        return;
      }

      if (tool === "dim-angle") {
        e.preventDefault();
        e.stopPropagation();
        const { point } = querySnap(scenePt, scenePt.zoom);
        const pRef = makePointRefAtScenePos(
          point,
          api.getSceneElements(),
          14 / Math.max(0.25, scenePt.zoom)
        );
        if (!angleDimRefsRef.current.vertex) {
          angleDimRefsRef.current.vertex = { ref: pRef, pt: point };
          cur.overlayStateRef.current.angleDimStage = "Pick ray 1 point";
          cur.onShowToast("Vertex picked — tap Ray 1 point", 1800);
        } else if (!angleDimRefsRef.current.ray1) {
          angleDimRefsRef.current.ray1 = { ref: pRef, pt: point };
          cur.overlayStateRef.current.angleDimStage = "Pick ray 2 point";
          cur.onShowToast("Ray 1 picked — tap Ray 2 point", 1800);
        } else {
          const v = angleDimRefsRef.current.vertex;
          const r1 = angleDimRefsRef.current.ray1;
          angleDimRefsRef.current = {};
          cur.overlayStateRef.current.angleDimStage = null;
          const preset =
            cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
          const dimEls = buildAngleDimensionElements({
            vertexRef: v.ref,
            ray1Ref: r1.ref,
            ray2Ref: pRef,
            radius: 36,
            elements: api.getSceneElements(),
            strokeColor: preset.color,
          });
          if (dimEls.length > 0) {
            api.updateScene({
              elements: [...api.getSceneElementsIncludingDeleted(), ...dimEls],
              captureUpdate: CaptureUpdateAction.IMMEDIATELY,
            });
          }
        }
        cur.invalidateOverlay();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const cur = latestRef.current;
      if (cur.stylusOnly && e.pointerType === "touch") return;
      const api = cur.apiRef.current;
      const scenePt = getScenePt(e.clientX, e.clientY);
      if (!api || !scenePt) return;

      if (rulerDrag && activePointerId === e.pointerId) {
        const dx = scenePt.x - rulerDrag.startSceneX;
        const dy = scenePt.y - rulerDrag.startSceneY;
        const currentRuler = cur.overlayStateRef.current.ruler;
        const updatedRuler =
          rulerDrag.mode === "body"
            ? { ...currentRuler, x: rulerDrag.origX + dx, y: rulerDrag.origY + dy }
            : dragRulerTipHandle(currentRuler, scenePt, scenePt.zoom);
        cur.overlayStateRef.current.ruler = updatedRuler;
        cur.setRulerState(updatedRuler);
        cur.invalidateOverlay();
        return;
      }

      if (compassDrag && activePointerId === e.pointerId) {
        const comp = cur.overlayStateRef.current.compass;
        if (compassDrag.mode === "pivot") {
          const rawPivot = {
            x: compassDrag.origCx + (scenePt.x - compassDrag.startSceneX),
            y: compassDrag.origCy + (scenePt.y - compassDrag.startSceneY),
          };
          const { point, snap } = querySnap(rawPivot, scenePt.zoom);
          cur.overlayStateRef.current.snapIndicator = snap;
          const nextComp: CompassState = { ...comp, cx: point.x, cy: point.y };
          cur.overlayStateRef.current.compass = nextComp;
          cur.setCompassState(nextComp);
        } else {
          const ang = Math.atan2(scenePt.y - comp.cy, scenePt.x - comp.cx);
          const dist = Math.hypot(scenePt.x - comp.cx, scenePt.y - comp.cy);
          const nextComp: CompassState = {
            ...comp,
            sweepAngleRad: ang,
            radiusPx: comp.radiusLocked
              ? comp.radiusPx
              : Math.max(16, dist),
          };
          cur.overlayStateRef.current.compass = nextComp;
          cur.setCompassState(nextComp);
        }
        cur.invalidateOverlay();
        return;
      }

      if (rulerStrokeSnap && activePointerId === e.pointerId) {
        const edgeSnap = snapStrokePointToRulerEdge(
          cur.overlayStateRef.current.ruler,
          scenePt,
          cur.pxPerCm,
          1000
        );
        const endPt = { x: edgeSnap.x, y: edgeSnap.y };
        rulerStrokeSnap.endPt = endPt;
        const preset = cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
        const previewEl = {
          ...buildStraightLineElement(
            rulerStrokeSnap.startPt,
            endPt,
            preset.color,
            preset.width
          ),
          id: rulerStrokeSnap.previewId,
        };
        api.updateScene({
          elements: [...rulerStrokeSnap.beforeSnapshot, previewEl],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        const distPx = Math.hypot(
          endPt.x - rulerStrokeSnap.startPt.x,
          endPt.y - rulerStrokeSnap.startPt.y
        );
        cur.overlayStateRef.current.rulerDrawLengthCm = distPx / cur.pxPerCm;
        cur.overlayStateRef.current.snapIndicator = {
          kind: "ruler",
          x: endPt.x,
          y: endPt.y,
        };
        cur.invalidateOverlay();
        return;
      }

      if (shapeDraw && activePointerId === e.pointerId) {
        const { point, snap } = querySnap(scenePt, scenePt.zoom);
        cur.overlayStateRef.current.snapIndicator = snap;
        const preset = cur.penPresets[cur.activePenIndex] ?? cur.penPresets[0];
        const built =
          shapeDraw.kind === "line"
            ? buildStraightLineElement(
                shapeDraw.startPt,
                point,
                preset.color,
                preset.width
              )
            : buildPrimitiveElement(
                shapeDraw.kind,
                shapeDraw.startPt,
                point,
                preset.color,
                preset.width,
                cur.polygonSides
              );
        const previewEl = { ...built, id: shapeDraw.previewId };
        api.updateScene({
          elements: [...shapeDraw.beforeSnapshot, previewEl],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        cur.invalidateOverlay();
        return;
      }

      if (nodeEditDrag && activePointerId === e.pointerId) {
        if (nodeEditDrag.mode === "drag") {
          const { point, snap } = querySnap(scenePt, scenePt.zoom);
          cur.overlayStateRef.current.snapIndicator = snap;
          const dx = point.x - nodeEditDrag.startSceneX;
          const dy = point.y - nodeEditDrag.startSceneY;
          const handlesList = Array.from(selectedNodeKeysRef.current).map((k) => {
            const [elementId, idxStr] = k.split(":");
            return { elementId, pointIndex: Number(idxStr) };
          });
          const moved = moveSelectedNodes(
            nodeEditDrag.beforeSnapshot,
            handlesList,
            dx,
            dy,
            cur.pxPerCm
          );
          nodeEditDrag.changed = true;
          api.updateScene({
            elements: moved,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          cur.overlayStateRef.current.activeNodeHandles = extractEditableNodes(
            moved,
            selectedNodeKeysRef.current
          );
        } else {
          cur.overlayStateRef.current.nodeMarqueeBox = {
            x1: nodeEditDrag.startSceneX,
            y1: nodeEditDrag.startSceneY,
            x2: scenePt.x,
            y2: scenePt.y,
          };
        }
        cur.invalidateOverlay();
        return;
      }

      if (cur.activeTool === "trim" && activePointerId === null) {
        const cand = findTrimCandidateAtPoint(
          api.getSceneElements(),
          scenePt.x,
          scenePt.y,
          14 / Math.max(0.25, scenePt.zoom)
        );
        cur.overlayStateRef.current.trimPreviewPoints = cand
          ? cand.previewPoints
          : null;
        cur.invalidateOverlay();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") activeTouchIds.delete(e.pointerId);
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      resetTransientState(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerType === "touch") activeTouchIds.delete(e.pointerId);
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      resetTransientState(false);
    };

    const onWindowBlur = () => {
      activeTouchIds.clear();
      resetTransientState(false);
    };

    stageEl.addEventListener("pointerdown", onPointerDownCapture, { capture: true });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onWindowBlur);

    return () => {
      stageEl.removeEventListener("pointerdown", onPointerDownCapture, {
        capture: true,
      });
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onWindowBlur);
      resetTransientState(false);
    };
  }, [options.cadBetaEnabled, options.stageRef]);

  return {
    rebuildSnapAndNodes,
  };
}
