import { describe, expect, it } from "vitest";
import { cmToPx, pxToCm } from "../src/core/coordTransform";
import { buildCompassArcElement } from "../src/tools/compassController";
import {
  buildAngleDimensionElements,
  buildLengthDimensionElements,
} from "../src/tools/dimensionTools";
import { buildStraightLineElement } from "../src/tools/geometryPrimitives";
import { moveSelectedNodes } from "../src/tools/nodeEditor";
import {
  circleCircleIntersections,
  SpatialSnapIndex,
} from "../src/tools/snapEngine";
import { findTrimCandidateAtPoint } from "../src/tools/trimTool";

describe("geometry, snapping, compass, trim & dynamic dimensions", () => {
  const pxPerCm = 40;

  it("constructs a 5 cm / 7 cm / 8 cm triangle via compass circle intersections & updates dimensions on vertex move", () => {
    // Base AB = 8 cm (320 px) from (0,0) to (320,0)
    const r8 = cmToPx(8, pxPerCm);
    const r5 = cmToPx(5, pxPerCm);
    const r7 = cmToPx(7, pxPerCm);

    const baseLine = buildStraightLineElement({ x: 0, y: 0 }, { x: r8, y: 0 }, "#fff", 2);
    const arcA = buildCompassArcElement({
      cx: 0,
      cy: 0,
      radiusPx: r5,
      startAngleRad: -Math.PI,
      endAngleRad: 0,
      strokeColor: "#38bdf8",
      strokeWidth: 1,
    });
    const arcB = buildCompassArcElement({
      cx: r8,
      cy: 0,
      radiusPx: r7,
      startAngleRad: -Math.PI,
      endAngleRad: 0,
      strokeColor: "#38bdf8",
      strokeWidth: 1,
    });

    // Snap index finds the exact intersection C of arcA (r=5cm) and arcB (r=7cm)
    const snap = new SpatialSnapIndex();
    snap.rebuild([baseLine, arcA, arcB]);

    const hits = circleCircleIntersections(0, 0, r5, r8, 0, r7);
    const apex = hits.find((h) => h.y < 0)!;
    expect(apex).toBeDefined();

    const queried = snap.query(
      { x: apex.x + 2, y: apex.y - 2 },
      { enabled: true, thresholdScene: 12 }
    );
    expect(queried.snap?.kind).toBe("intersection");
    expect(queried.point.x).toBeCloseTo(apex.x, 2);
    expect(queried.point.y).toBeCloseTo(apex.y, 2);

    // Side AC (5 cm) & BC (7 cm)
    const sideAC = buildStraightLineElement({ x: 0, y: 0 }, queried.point, "#fff", 2);
    const sideBC = buildStraightLineElement({ x: r8, y: 0 }, queried.point, "#fff", 2);

    expect(pxToCm(Math.hypot(queried.point.x, queried.point.y), pxPerCm)).toBeCloseTo(5, 2);
    expect(
      pxToCm(Math.hypot(queried.point.x - r8, queried.point.y), pxPerCm)
    ).toBeCloseTo(7, 2);

    // Attach dynamic Length & Angle dimensions
    const lenDimAC = buildLengthDimensionElements({
      p1Ref: { type: "element-point", elementId: sideAC.id, pointIndex: 0 },
      p2Ref: { type: "element-point", elementId: sideAC.id, pointIndex: 1 },
      offset: 20,
      pxPerCm,
      elements: [sideAC],
      strokeColor: "#22c55e",
    });
    const lenLabelBefore = lenDimAC.find((e) => e.type === "text") as { text: string };
    expect(lenLabelBefore.text).toBe("5.00 cm");

    const angDimA = buildAngleDimensionElements({
      vertexRef: { type: "element-point", elementId: baseLine.id, pointIndex: 0 },
      ray1Ref: { type: "element-point", elementId: baseLine.id, pointIndex: 1 },
      ray2Ref: { type: "element-point", elementId: sideAC.id, pointIndex: 1 },
      radius: 30,
      elements: [baseLine, sideAC],
      strokeColor: "#facc15",
    });
    const angLabelBefore = angDimA.find((e) => e.type === "text") as { text: string };
    // Law of cosines: cos(A) = (64 + 25 - 49)/(2*8*5) = 40/80 = 0.5 -> A = 60.0°!
    expect(angLabelBefore.text).toBe("60.0°");

    // Move shared vertex B (baseLine:1) right by +40 px (+1 cm -> AB becomes 9 cm)
    // and move vertex C (sideAC:1) up to test dynamic recompute
    const scene = [baseLine, sideAC, sideBC, ...lenDimAC, ...angDimA];
    const updated = moveSelectedNodes(
      scene,
      [{ elementId: sideAC.id, pointIndex: 1 }],
      0,
      -40,
      pxPerCm
    );
    const updatedLenLabel = updated.find(
      (e) =>
        e.type === "text" &&
        (e.customData as { kind?: string })?.kind === "dimension-length"
    ) as { text: string };
    expect(updatedLenLabel.text).not.toBe("5.00 cm");
  });

  it("trims an overhanging line segment cleanly at intersection", () => {
    const line1 = buildStraightLineElement({ x: 0, y: 50 }, { x: 200, y: 50 }, "#fff", 2);
    const cutter = buildStraightLineElement({ x: 100, y: 0 }, { x: 100, y: 100 }, "#fff", 2);

    // Click overhanging right portion of line1 at (160, 50)
    const cand = findTrimCandidateAtPoint([line1, cutter], 160, 50, 14);
    expect(cand).not.toBeNull();
    if (!cand) return;

    const after = cand.applyTrim();
    const trimmedLine1 = after.find((e) => e.id === line1.id)! as typeof line1 & {
      points: Array<[number, number]>;
    };
    expect(trimmedLine1).toBeDefined();
    // Should now end at x = 100 (width = 100)
    expect(trimmedLine1.width).toBeCloseTo(100, 1);
  });
});
