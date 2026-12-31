import { describe, expect, it } from "vitest";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import {
  buildNoteIndex,
  createDefaultDocument,
  parseExcalidrawMd,
  parseExcaliNote,
  serializeExcaliNote,
} from "../src/core/fileFormat";

describe("fileFormat (.excalinote.md & .excalidraw.md import)", () => {
  it("round-trips frontmatter, elements, appState, pageConfig, and Note Index", () => {
    const doc = createDefaultDocument("Geometry Lecture 1", {
      mode: "page",
      pageSize: "a4-portrait",
      paperTheme: "cornell",
      theme: "midnight-dark",
      pxPerCm: 40,
      tags: ["math", "lecture"],
    });
    doc.pageConfig.pageCount = 3;

    const [txtEl] = convertToExcalidrawElements([
      {
        type: "text",
        x: 50,
        y: 60,
        text: "Triangle ABC [[Pythagoras]] #geometry",
        fontSize: 20,
      },
    ]);
    const [latexEl] = convertToExcalidrawElements([
      {
        type: "image",
        x: 100,
        y: 120,
        width: 120,
        height: 40,
        fileId: "latex_1" as never,
        customData: {
          kind: "latex",
          tex: "\\sin \\theta = \\frac{x}{r}",
          color: "#ffffff",
          fontSize: 26,
        },
      },
    ]);
    const [graphEl] = convertToExcalidrawElements([
      {
        type: "image",
        x: 100,
        y: 200,
        width: 300,
        height: 200,
        fileId: "graph_1" as never,
        customData: {
          kind: "graph",
          equations: ["x = y^2 - sin(x)"],
          points: [[0, 0]],
          connectPoints: true,
          thickness: 2,
          color: "#38bdf8",
          style: "dark",
          showGrid: true,
          domain: { xMin: -10, xMax: 10, yMin: -7, yMax: 7 },
        },
      },
    ]);

    doc.elements = [txtEl, latexEl, graphEl];
    doc.files = {
      att_pdf: {
        id: "att_pdf",
        mimeType: "application/pdf",
        created: 1700000000,
        vaultPath: "Attachments/slides.pdf",
        dataURL: "data:application/pdf;base64,SHOULD_BE_STRIPPED",
      },
    };

    const md = serializeExcaliNote(doc);
    expect(md).toContain("excalinote: true");
    expect(md).toContain("## Note Index");
    expect(md).toContain("Triangle ABC [[Pythagoras]] #geometry");
    expect(md).toContain("\\sin \\theta = \\frac{x}{r}");
    expect(md).toContain("x = y^2 - sin(x)");
    // Ensure multi-MB inline base64 is stripped when vaultPath is present
    expect(md).not.toContain("SHOULD_BE_STRIPPED");
    expect(md).toContain("Attachments/slides.pdf");

    const parsed = parseExcaliNote(md);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.metadata.title).toBe("Geometry Lecture 1");
    expect(parsed.doc.metadata.mode).toBe("page");
    expect(parsed.doc.pageConfig.pageCount).toBe(3);
    expect(parsed.doc.metadata.pxPerCm).toBe(40);
    expect(parsed.doc.elements).toHaveLength(3);
    expect(parsed.doc.files.att_pdf.vaultPath).toBe("Attachments/slides.pdf");
  });

  it("returns ok:false without throwing on corrupt JSON payload", () => {
    const corrupt = `---\nexcalinote: true\n---\n\n\`\`\`excalinote-json\n{ bad json !!!\n\`\`\`\n`;
    const res = parseExcaliNote(corrupt);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain("Invalid JSON");
    expect(res.rawContent).toBe(corrupt);
  });

  it("imports existing plain-json .excalidraw.md safely", () => {
    const excalidrawMd = [
      "---",
      "excalidraw-plugin: parsed",
      "---",
      "## Text Elements",
      "Hello World",
      "## Drawing",
      "```json",
      JSON.stringify({
        type: "excalidraw",
        version: 2,
        elements: [
          {
            id: "rect_1",
            type: "rectangle",
            x: 10,
            y: 20,
            width: 100,
            height: 80,
          },
        ],
        appState: { viewBackgroundColor: "#ffffff" },
        files: {},
      }),
      "```",
    ].join("\n");

    const imported = parseExcalidrawMd(excalidrawMd, "Legacy Drawing");
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.doc.metadata.title).toBe("Legacy Drawing");
    expect(imported.doc.elements).toHaveLength(1);
    expect(imported.doc.elements[0].id).toBe("rect_1");
  });

  it("builds searchable Note Index even for empty handwritten notes", () => {
    const idx = buildNoteIndex("Sketch", []);
    expect(idx).toContain("Title: Sketch");
    expect(idx).toContain("Handwritten / geometric note");
  });

  it("strips isDeleted tombstones and compacts excalinote-json without pretty-print bloat", () => {
    const doc = createDefaultDocument("Compact Check");
    const [activeRect, deletedRect] = convertToExcalidrawElements([
      { type: "rectangle", x: 10, y: 10, width: 50, height: 50 },
      { type: "rectangle", x: 80, y: 80, width: 60, height: 60 },
    ]);
    doc.elements = [activeRect, { ...deletedRect, isDeleted: true }];
    const md = serializeExcaliNote(doc);
    const jsonMatch = md.match(/```excalinote-json\n([\s\S]*?)\n```/);
    expect(jsonMatch).not.toBeNull();
    // Single-line compact JSON (no 2-space pretty-print indentation)
    expect(jsonMatch![1]).not.toContain("\n");
    const parsed = parseExcaliNote(md);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.elements).toHaveLength(1);
    expect(parsed.doc.elements[0].id).toBe(activeRect.id);
  });
});
