import { describe, expect, it, vi } from "vitest";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import { PDFDocument } from "pdf-lib";
import {
  readExcalidrawHistoryFlags,
  triggerExcalidrawUndoRedo,
} from "../src/core/excalidrawHistory";
import {
  LocalAssetLoader,
  normalizeExcalidrawAssetBaseUrl,
} from "../src/core/assetLoader";
import { renderLatexToImageDataUrl } from "../src/tools/latexTool";
import { renderGraphToSvgDataUrl } from "../src/tools/graphTool";
import { TEXT_FONT_OPTIONS } from "../src/components/TextEditorPopover";
import { buildStraightLineElement } from "../src/tools/geometryPrimitives";
import { buildCompassArcElement } from "../src/tools/compassController";
import {
  buildAngleDimensionElements,
  buildLengthDimensionElements,
  recomputeDimensionsForScene,
} from "../src/tools/dimensionTools";
import { createPageFrameElement } from "../src/tools/pageManager";
import { exportSceneToPdfBytes } from "../src/export/pdfExporter";

describe("Pass 2 Hardening & Cross-Device Audits", () => {
  it("performs deterministic Undo & Redo at 390px mobile viewport via mounted .App-bottom-bar buttons and keydown fallback", () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    const root = document.createElement("div");
    root.className = "excalinote-root";
    const exContainer = document.createElement("div");
    exContainer.className = "excalidraw excalidraw-container";
    const bottomBar = document.createElement("div");
    bottomBar.className = "App-bottom-bar";
    const undoBtn = document.createElement("button");
    undoBtn.setAttribute("data-testid", "button-undo");
    const redoBtn = document.createElement("button");
    redoBtn.setAttribute("data-testid", "button-redo");
    redoBtn.disabled = true;

    const onUndoClick = vi.fn(() => {
      redoBtn.disabled = false;
    });
    const onRedoClick = vi.fn();
    undoBtn.addEventListener("click", onUndoClick);
    redoBtn.addEventListener("click", onRedoClick);
    bottomBar.append(undoBtn, redoBtn);
    exContainer.appendChild(bottomBar);
    root.appendChild(exContainer);
    document.body.appendChild(root);

    // Works with .App-bottom-bar mounted even without desktop .undo-redo-buttons
    expect(root.querySelector(".undo-button-container")).toBeNull();
    expect(readExcalidrawHistoryFlags(root)).toEqual({ canUndo: true, canRedo: false });

    expect(triggerExcalidrawUndoRedo("undo", root)).toBe(true);
    expect(onUndoClick).toHaveBeenCalledTimes(1);
    expect(readExcalidrawHistoryFlags(root)).toEqual({ canUndo: true, canRedo: true });

    expect(triggerExcalidrawUndoRedo("redo", root)).toBe(true);
    expect(onRedoClick).toHaveBeenCalledTimes(1);

    // When buttons are absent, falls back to dispatching Ctrl/Cmd+Z on .excalidraw-container
    bottomBar.remove();
    const seenKeys: KeyboardEvent[] = [];
    exContainer.addEventListener("keydown", (ev) => seenKeys.push(ev));
    expect(triggerExcalidrawUndoRedo("undo", root)).toBe(true);
    expect(seenKeys).toHaveLength(1);
    expect(seenKeys[0].code).toBe("KeyZ");

    root.remove();
  });

  it("strips query/hash cache-busters and normalizes EXCALIDRAW_ASSET_PATH", () => {
    expect(
      normalizeExcalidrawAssetBaseUrl(
        "app://local/vault/.obsidian/plugins/excalinote/assets/pdf.worker.min.mjs?1700001234"
      )
    ).toBe("app://local/vault/.obsidian/plugins/excalinote/assets/");

    expect(
      normalizeExcalidrawAssetBaseUrl(
        "capacitor://localhost/_capacitor_file_/data/assets/pdf.worker.min.mjs?v=9#hash"
      )
    ).toBe("capacitor://localhost/_capacitor_file_/data/assets/");
  });

  it("renders LaTeX equations without any <foreignObject> element", async () => {
    const mockApp = {
      vault: {
        adapter: {
          exists: async () => false,
          readBinary: async () => new ArrayBuffer(0),
          getResourcePath: (p: string) => p,
        },
      },
    } as never;
    const loader = new LocalAssetLoader(mockApp, ".obsidian/plugins/excalinote");

    const expressions = [
      "\\sin \\theta = \\frac{x}{r}",
      "\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}",
      "\\phi = \\rho",
      "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
    ];

    for (const tex of expressions) {
      const res = await renderLatexToImageDataUrl(tex, "#ffffff", 26, loader);
      expect(res.width).toBeGreaterThan(20);
      expect(res.height).toBeGreaterThan(20);
      expect(
        res.dataURL.startsWith("data:image/png;base64,") ||
          res.dataURL.startsWith("data:image/svg+xml;base64,")
      ).toBe(true);

      if (res.dataURL.startsWith("data:image/svg+xml;base64,")) {
        const decoded = atob(res.dataURL.split(",")[1]);
        expect(decoded).not.toContain("<foreignObject");
      }
    }
    loader.dispose();
  });

  it("provides 4 visibly distinct font mappings with genuine Serif styling", () => {
    expect(TEXT_FONT_OPTIONS).toHaveLength(4);
    const ids = new Set(TEXT_FONT_OPTIONS.map((o) => o.fontFamily));
    expect(ids.size).toBe(4);
    const serifOpt = TEXT_FONT_OPTIONS.find((o) => o.id === "serif");
    expect(serifOpt).toBeDefined();
    expect(serifOpt!.cssFamily.toLowerCase()).toContain("serif");
    expect(serifOpt!.cssFamily.toLowerCase()).not.toContain("liberation sans");
  });

  it("exports multi-page PDF with all element types cleanly via pdf-lib", async () => {
    const lineEl = buildStraightLineElement({ x: 40, y: 40 }, { x: 240, y: 40 }, "#38bdf8", 2);
    const arcEl = buildCompassArcElement({
      cx: 140,
      cy: 160,
      radiusPx: 60,
      startAngleRad: 0,
      endAngleRad: Math.PI,
      strokeColor: "#22c55e",
      strokeWidth: 2,
    });
    const [rectEl, ellipseEl, diamondEl, freedrawEl, fillPolyEl, txtSans, txtSerif, txtMono, txtHand] =
      convertToExcalidrawElements([
        { type: "rectangle", x: 50, y: 260, width: 100, height: 60, strokeColor: "#f59e0b" },
        { type: "ellipse", x: 200, y: 260, width: 80, height: 80, strokeColor: "#ec4899" },
        { type: "diamond", x: 320, y: 260, width: 70, height: 70, strokeColor: "#a855f7" },
        {
          type: "freedraw",
          x: 60,
          y: 380,
          points: [
            [0, 0],
            [40, 15],
            [80, -10],
          ],
          pressures: [0.3, 0.85, 0.5],
          strokeColor: "#e2e8f0",
          strokeWidth: 3,
        } as Partial<ExcalidrawFreeDrawElement> as never,
        {
          type: "line",
          x: 200,
          y: 380,
          points: [
            [0, 0],
            [60, 0],
            [30, 50],
            [0, 0],
          ],
          strokeColor: "transparent",
          backgroundColor: "#38bdf8",
          fillStyle: "solid",
          opacity: 50,
          customData: { kind: "fill-region", opacity: 50 },
        },
        {
          type: "text",
          x: 50,
          y: 480,
          text: "Sans",
          fontSize: 18,
          fontFamily: TEXT_FONT_OPTIONS[0].fontFamily,
        },
        {
          type: "text",
          x: 150,
          y: 480,
          text: "Serif",
          fontSize: 18,
          fontFamily: TEXT_FONT_OPTIONS[1].fontFamily,
        },
        {
          type: "text",
          x: 250,
          y: 480,
          text: "Mono",
          fontSize: 18,
          fontFamily: TEXT_FONT_OPTIONS[2].fontFamily,
        },
        {
          type: "text",
          x: 350,
          y: 480,
          text: "Hand",
          fontSize: 18,
          fontFamily: TEXT_FONT_OPTIONS[3].fontFamily,
        },
      ]);

    const lenDim = buildLengthDimensionElements({
      p1Ref: { type: "element-point", elementId: lineEl.id, pointIndex: 0 },
      p2Ref: { type: "element-point", elementId: lineEl.id, pointIndex: 1 },
      offset: 20,
      pxPerCm: 40,
      elements: [lineEl],
      strokeColor: "#22c55e",
    });

    const graphSvg = renderGraphToSvgDataUrl({
      kind: "graph",
      equations: ["y = sin(x)"],
      points: [],
      connectPoints: false,
      thickness: 2,
      color: "#38bdf8",
      style: "dark",
      showGrid: true,
      domain: { xMin: -5, xMax: 5, yMin: -3, yMax: 3 },
    });

    const [graphImg] = convertToExcalidrawElements([
      {
        type: "image",
        x: 40,
        y: 540,
        width: 240,
        height: 170,
        fileId: "graph_test" as never,
      },
    ]);

    const pageFrame0 = createPageFrameElement(0, 794, 1123, "ruled", "paper_0" as never);
    const pageFrame1 = createPageFrameElement(1, 794, 1123, "cornell", "paper_1" as never);

    const bytes = await exportSceneToPdfBytes({
      elements: [
        pageFrame0,
        pageFrame1,
        lineEl,
        arcEl,
        rectEl,
        ellipseEl,
        diamondEl,
        freedrawEl,
        fillPolyEl,
        txtSans,
        txtSerif,
        txtMono,
        txtHand,
        ...lenDim,
        graphImg,
      ],
      files: {
        graph_test: {
          id: "graph_test" as never,
          mimeType: "image/svg+xml",
          dataURL: graphSvg.dataURL,
          created: 1,
        },
      },
      pageConfig: {
        mode: "page",
        pageSize: "a4-portrait",
        pageWidthPx: 794,
        pageHeightPx: 1123,
        paperTheme: "ruled",
        pageCount: 2,
      },
      backgroundColor: "#0b1120",
      assetManager: { readVaultBinary: async () => null } as never,
    });

    expect(bytes.length).toBeGreaterThan(1000);
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    expect(header).toBe("%PDF-");

    const parsedPdf = await PDFDocument.load(bytes);
    expect(parsedPdf.getPageCount()).toBe(2);
  });

  it("drops orphaned length & angle dimensions safely when referenced geometry is deleted", () => {
    const line1 = buildStraightLineElement({ x: 0, y: 0 }, { x: 160, y: 0 }, "#fff", 2);
    const line2 = buildStraightLineElement({ x: 0, y: 0 }, { x: 0, y: 120 }, "#fff", 2);

    const lenDim = buildLengthDimensionElements({
      p1Ref: { type: "element-point", elementId: line1.id, pointIndex: 0 },
      p2Ref: { type: "element-point", elementId: line1.id, pointIndex: 1 },
      offset: 20,
      pxPerCm: 40,
      elements: [line1],
      strokeColor: "#38bdf8",
    });
    const angDim = buildAngleDimensionElements({
      vertexRef: { type: "element-point", elementId: line1.id, pointIndex: 0 },
      ray1Ref: { type: "element-point", elementId: line1.id, pointIndex: 1 },
      ray2Ref: { type: "element-point", elementId: line2.id, pointIndex: 1 },
      radius: 30,
      elements: [line1, line2],
      strokeColor: "#facc15",
    });

    expect(lenDim.length).toBeGreaterThan(0);
    expect(angDim.length).toBeGreaterThan(0);

    // Delete line1 and recompute: orphaned dimensions must be dropped cleanly without NaN
    const afterDelete = recomputeDimensionsForScene([line2, ...lenDim, ...angDim], 40);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe(line2.id);
  });
});
