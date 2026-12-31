import { describe, expect, it } from "vitest";
import type { ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import {
  applyVectorEraserAtPoint,
  splitFreeDrawByCircle,
} from "../src/tools/vectorEraser";

function makeFreeDraw(
  pts: Array<[number, number]>,
  pressures: number[],
  locked = false
): ExcalidrawFreeDrawElement {
  return {
    id: "stroke_1",
    type: "freedraw",
    x: 0,
    y: 0,
    width: 200,
    height: 20,
    angle: 0 as ExcalidrawFreeDrawElement["angle"],
    strokeColor: "#ffffff",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roundness: null,
    roughness: 0,
    opacity: 100,
    seed: 1,
    version: 1,
    versionNonce: 1,
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: 1,
    link: null,
    locked,
    points: pts as unknown as ExcalidrawFreeDrawElement["points"],
    pressures,
    simulatePressure: false,
    lastCommittedPoint: null,
  };
}

describe("vectorEraser", () => {
  it("splits a pressure-sensitive freedraw stroke cleanly into two sub-strokes preserving pressures", () => {
    const stroke = makeFreeDraw(
      [
        [0, 0],
        [50, 0],
        [100, 0],
        [150, 0],
        [200, 0],
      ],
      [0.2, 0.4, 0.9, 0.6, 0.3]
    );

    // Erase circle of radius 25 centered at (100, 0)
    const res = splitFreeDrawByCircle(stroke, 100, 0, 25);
    expect(res.changed).toBe(true);
    expect(res.replacements).toHaveLength(2);

    const [left, right] = res.replacements;
    expect(left.id).not.toBe("stroke_1");
    expect(right.id).not.toBe("stroke_1");
    expect(left.id).not.toBe(right.id);

    // Left piece ends at x=75 (t=0.5 between (50,0) p=0.4 and (100,0) p=0.9 -> p=0.65)
    const leftEndX = left.x + left.points[left.points.length - 1][0];
    expect(leftEndX).toBeCloseTo(75, 2);
    expect(left.pressures[0]).toBeCloseTo(0.2, 2);
    expect(left.pressures[left.pressures.length - 1]).toBeCloseTo(0.65, 2);
    expect(left.points.length).toBe(left.pressures.length);

    // Right piece starts at x=125 (t=0.5 between (100,0) p=0.9 and (150,0) p=0.6 -> p=0.75)
    const rightStartX = right.x + right.points[0][0];
    expect(rightStartX).toBeCloseTo(125, 2);
    expect(right.pressures[0]).toBeCloseTo(0.75, 2);
    expect(right.pressures[right.pressures.length - 1]).toBeCloseTo(0.3, 2);
    expect(right.points.length).toBe(right.pressures.length);
  });

  it("ignores locked strokes in both By Size and Whole Stroke modes", () => {
    const locked = makeFreeDraw(
      [
        [0, 0],
        [100, 0],
      ],
      [0.5, 0.5],
      true
    );
    const r1 = applyVectorEraserAtPoint([locked], 50, 0, 20, "by-size");
    expect(r1.changed).toBe(false);
    expect(r1.elements).toHaveLength(1);

    const r2 = applyVectorEraserAtPoint([locked], 50, 0, 20, "whole-stroke");
    expect(r2.changed).toBe(false);
    expect(r2.elements).toHaveLength(1);
  });

  it("removes the whole stroke in Whole Stroke mode", () => {
    const stroke = makeFreeDraw(
      [
        [0, 0],
        [100, 0],
        [200, 0],
      ],
      [0.4, 0.7, 0.4]
    );
    const res = applyVectorEraserAtPoint([stroke], 100, 0, 15, "whole-stroke");
    expect(res.changed).toBe(true);
    expect(res.elements).toHaveLength(1);
    expect(res.elements[0].id).toBe(stroke.id);
    expect(res.elements[0].isDeleted).toBe(true);
  });

  it("handles 3,000 freedraw strokes fast via O(1) AABB pre-rejection", () => {
    const strokes: ExcalidrawFreeDrawElement[] = [];
    const pts: Array<[number, number]> = Array.from({ length: 60 }, (_, k) => [k * 1.5, (k % 5) * 2]);
    const pressures = Array.from({ length: 60 }, () => 0.5);
    for (let i = 0; i < 3000; i++) {
      const base = makeFreeDraw(pts, pressures);
      strokes.push({
        ...base,
        id: `s_${i}`,
        x: (i % 30) * 120,
        y: Math.floor(i / 30) * 40,
        width: 90,
        height: 10,
      });
    }
    const t0 = performance.now();
    const res = applyVectorEraserAtPoint(strokes, 45, 5, 18, "by-size");
    const elapsedMs = performance.now() - t0;
    expect(res.changed).toBe(true);
    expect(elapsedMs).toBeLessThan(200);
  });
});
