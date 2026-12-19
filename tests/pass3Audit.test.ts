import { describe, expect, it } from "vitest";
import {
  Excalidraw,
  convertToExcalidrawElements,
  exportToSvg,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
} from "@excalidraw/excalidraw/element/types";
import { PDFDocument } from "pdf-lib";
import {
  isApplePlatform,
  SceneHistoryStack,
  triggerExcaliNoteUndoRedo,
} from "../src/core/historyFallback";
import { renderLatexToPureVectorSvg } from "../src/tools/latexTool";
import { buildStraightLineElement } from "../src/tools/geometryPrimitives";
import {
  computeCenterRotatedPdfOrigin,
  exportSceneToPdfBytes,
} from "../src/export/pdfExporter";

describe("Pass 3 Audits: MathJax Vector SVG, Async History Race, PDF Rotation & Excalidraw Core", () => {
  it("renders all target LaTeX formulas as pure <path> vector SVGs without <foreignObject> or @font-face", () => {
    const formulas = [
      "\\sin \\theta = \\frac{x}{r}",
      "\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}",
      "\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}",
      "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
    ];

    for (const tex of formulas) {
      const res = renderLatexToPureVectorSvg(tex, "#38bdf8", 26);
      expect(res.mimeType).toBe("image/svg+xml");
      expect(res.width).toBeGreaterThan(20);
      expect(res.height).toBeGreaterThan(16);
      expect(res.svg).toContain("<svg");
      expect(res.svg).toContain("<path");
      expect(res.svg).toContain("#38bdf8");
      expect(res.svg).not.toContain("currentColor");
      expect(res.svg).not.toContain("<foreignObject");
      expect(res.svg).not.toContain("@font-face");
    }
  });

  it("avoids double-undo when Excalidraw handles Ctrl/Cmd+Z asynchronously and detects iPadOS metaKey", async () => {
    const origPlatform = navigator.platform;
    const origUA = navigator.userAgent;

    Object.defineProperty(navigator, "platform", {
      value: "MacIntel",
      configurable: true,
    });
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)",
      configurable: true,
    });
    expect(isApplePlatform()).toBe(true);

    const root = document.createElement("div");
    const exContainer = document.createElement("div");
    exContainer.className = "excalidraw excalidraw-container";
    root.appendChild(exContainer);
    document.body.appendChild(root);

    const line1 = buildStraightLineElement({ x: 0, y: 0 }, { x: 80, y: 0 }, "#fff", 2);
    const line2 = buildStraightLineElement({ x: 0, y: 40 }, { x: 80, y: 40 }, "#fff", 2);
    let currentElements: readonly ExcalidrawElement[] = [line1, line2];
    const stack = new SceneHistoryStack([line1]);
    stack.record(currentElements);

    let receivedMetaKey = false;
    let fallbackApplied = false;
    exContainer.addEventListener("keydown", (ev) => {
      receivedMetaKey = ev.metaKey && !ev.ctrlKey;
      // Simulate Excalidraw updating scene asynchronously via React batching
      setTimeout(() => {
        currentElements = [line1];
      }, 4);
    });

    const res = await triggerExcaliNoteUndoRedo({
      direction: "undo",
      rootEl: root,
      getElements: () => currentElements,
      applyElements: (els) => {
        fallbackApplied = true;
        currentElements = els;
      },
      historyStack: stack,
      settleWaitMs: 30,
    });

    expect(receivedMetaKey).toBe(true);
    expect(res.executed).toBe(true);
    expect(res.handledBy).toBe("native");
    expect(fallbackApplied).toBe(false);
    expect(currentElements).toHaveLength(1);

    root.remove();
    Object.defineProperty(navigator, "platform", { value: origPlatform, configurable: true });
    Object.defineProperty(navigator, "userAgent", { value: origUA, configurable: true });
  });

  it("computes center-pivot PDF rotation and exports rotated elements & SVGs safely without embedPng errors", async () => {
    const rot = computeCenterRotatedPdfOrigin(200, 300, 80, 40, Math.PI / 2);
    // Rotating 90 deg CW in Excalidraw = -90 deg CCW in PDF: bottom-left shifts to (cx - h/2, cy + w/2)
    expect(rot.x).toBeCloseTo(180, 4);
    expect(rot.y).toBeCloseTo(340, 4);
    expect(rot.pdfAngleRad).toBeCloseTo(-Math.PI / 2, 6);

    const latex = renderLatexToPureVectorSvg("\\sin \\theta = \\frac{x}{r}", "#ffffff", 26);

    const [rotRect, rotText, highlighter, latexImg] = convertToExcalidrawElements([
      {
        type: "rectangle",
        x: 100,
        y: 100,
        width: 120,
        height: 60,
        angle: (Math.PI / 4) as ExcalidrawElement["angle"],
        strokeColor: "#38bdf8",
      },
      {
        type: "text",
        x: 120,
        y: 220,
        text: "Rotated Label",
        fontSize: 20,
        angle: (Math.PI / 6) as ExcalidrawElement["angle"],
      },
      {
        type: "freedraw",
        x: 50,
        y: 350,
        points: [
          [0, 0],
          [80, 0],
          [80, 40],
        ],
        pressures: [0.5, 0.5, 0.5],
        opacity: 40,
        strokeWidth: 8,
        strokeColor: "#facc15",
      } as Partial<ExcalidrawFreeDrawElement> as never,
      {
        type: "image",
        x: 200,
        y: 300,
        width: latex.width,
        height: latex.height,
        fileId: "mj_svg" as never,
      },
    ]);

    const pdfBytes = await exportSceneToPdfBytes({
      elements: [rotRect, rotText, highlighter, latexImg],
      files: {
        mj_svg: {
          id: "mj_svg" as never,
          mimeType: "image/svg+xml",
          dataURL: latex.dataURL,
          created: 1,
        },
      },
      pageConfig: {
        mode: "infinite",
        pageSize: "a4-portrait",
        pageWidthPx: 794,
        pageHeightPx: 1123,
        paperTheme: "dark",
        pageCount: 1,
      },
      backgroundColor: "#0b1120",
      assetManager: { readVaultBinary: async () => null } as never,
    });

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(1);
    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-")).toBe(true);
  });

  it("mounts Excalidraw core utilities & exports SVG without needing mermaid", async () => {
    expect(Excalidraw).toBeDefined();
    const els = convertToExcalidrawElements([
      { type: "rectangle", x: 10, y: 10, width: 100, height: 60 },
    ]);
    expect(els).toHaveLength(1);
    const svg = await exportToSvg({
      elements: els,
      appState: { viewBackgroundColor: "#ffffff" },
      files: null,
    });
    expect(svg.tagName.toLowerCase()).toBe("svg");
  });
});
