import { describe, expect, it } from "vitest";
import {
  sampleImplicitSegments,
  validateGraphEquations,
} from "../src/tools/graphTool";

describe("graphTool safe math parser & implicit curve sampler", () => {
  it("parses explicit, implicit, and parametric equations accurately", () => {
    const res = validateGraphEquations([
      "y = x^2 - 3",
      "x = y^2 - sin(x)",
      "(2*cos(t), 2*sin(t))",
    ]);
    expect(res.errors).toHaveLength(0);
    expect(res.compiled).toHaveLength(3);
    expect(res.compiled[0].kind).toBe("explicit-y");
    expect(res.compiled[1].kind).toBe("implicit");
    expect(res.compiled[2].kind).toBe("parametric");

    if (res.compiled[0].kind === "explicit-y") {
      expect(res.compiled[0].evalY(2)).toBeCloseTo(1, 6);
    }

    if (res.compiled[1].kind === "implicit") {
      const segs = sampleImplicitSegments(
        res.compiled[1].evalResidual,
        { xMin: -10, xMax: 10, yMin: -7, yMax: 7 },
        60
      );
      expect(segs.length).toBeGreaterThan(20);
    }
  });

  it("rejects unsafe code injection & forbidden JS symbols", () => {
    const unsafeInputs = [
      "window.alert(1)",
      "process.exit(1)",
      "constructor.constructor('return 1')()",
      "import('fs')",
      "eval('1+1')",
      "__proto__",
      "x = a = 5",
    ];

    for (const expr of unsafeInputs) {
      const res = validateGraphEquations([expr]);
      expect(res.errors.length).toBeGreaterThan(0);
      expect(res.compiled).toHaveLength(0);
    }
  });
});
