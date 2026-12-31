import type { ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { CanvasMode, PageSizePreset, PaperTheme } from "../settings";
import type { ExcaliNoteThemeId } from "./themes";
import { parseCustomData } from "./customData";

export const EXCALINOTE_EXTENSION = "excalinote.md";
export const EXCALINOTE_SCHEMA_VERSION = 1;

export interface ExcaliNoteFileRef {
  id: string;
  mimeType: string;
  created: number;
  vaultPath?: string;
  dataURL?: string;
}

export interface ExcaliNotePageConfig {
  mode: CanvasMode;
  pageSize: PageSizePreset;
  pageWidthPx: number;
  pageHeightPx: number;
  paperTheme: PaperTheme;
  showInfiniteGrid?: boolean;
  templateAssetPath?: string;
  pageCount: number;
}

export interface ExcaliNoteMetadata {
  excalinote: true;
  schemaVersion: number;
  title: string;
  mode: CanvasMode;
  pageSize: PageSizePreset;
  pageWidthPx: number;
  pageHeightPx: number;
  paperTheme: PaperTheme;
  theme: ExcaliNoteThemeId;
  pxPerCm: number;
  updated: string;
  tags: string[];
}

export interface ExcaliNoteAppStateSubset {
  viewBackgroundColor?: string;
  scrollX?: number;
  scrollY?: number;
  zoom?: { value: number };
  gridSize?: number;
  gridModeEnabled?: boolean;
  theme?: "light" | "dark";
}

export interface ExcaliNoteDocument {
  metadata: ExcaliNoteMetadata;
  pageConfig: ExcaliNotePageConfig;
  elements: ExcalidrawElement[];
  appState: ExcaliNoteAppStateSubset;
  files: Record<string, ExcaliNoteFileRef>;
}

export type ParseResult =
  | { ok: true; doc: ExcaliNoteDocument }
  | { ok: false; error: string; rawContent: string };

export function createDefaultDocument(
  title: string,
  overrides?: Partial<ExcaliNoteMetadata>
): ExcaliNoteDocument {
  const mode = overrides?.mode ?? "infinite";
  const pageSize = overrides?.pageSize ?? "a4-portrait";
  const pageWidthPx = overrides?.pageWidthPx ?? 794;
  const pageHeightPx = overrides?.pageHeightPx ?? 1123;
  const paperTheme = overrides?.paperTheme ?? "dark";
  const theme = overrides?.theme ?? "follow-obsidian";
  const pxPerCm = overrides?.pxPerCm ?? 37.795;

  return {
    metadata: {
      excalinote: true,
      schemaVersion: EXCALINOTE_SCHEMA_VERSION,
      title,
      mode,
      pageSize,
      pageWidthPx,
      pageHeightPx,
      paperTheme,
      theme,
      pxPerCm,
      updated: new Date().toISOString(),
      tags: overrides?.tags ?? ["excalinote"],
    },
    pageConfig: {
      mode,
      pageSize,
      pageWidthPx,
      pageHeightPx,
      paperTheme,
      showInfiniteGrid: true,
      pageCount: 1,
    },
    elements: [],
    appState: {},
    files: {},
  };
}

/**
 * Build searchable plain-text `## Note Index` section from scene elements.
 */
export function buildNoteIndex(
  title: string,
  elements: readonly ExcalidrawElement[],
  pageConfig?: ExcaliNotePageConfig
): string {
  const textLines: string[] = [];
  const latexLines: string[] = [];
  const graphLines: string[] = [];

  for (const el of elements) {
    if (el.isDeleted) continue;

    if (el.type === "text") {
      const txt = (el as ExcalidrawTextElement).text?.trim();
      if (txt) {
        textLines.push(`- ${txt.replace(/\n+/g, " / ")}`);
      }
    }

    const custom = parseCustomData(el.customData);
    if (custom?.kind === "latex") {
      latexLines.push(`- \`${custom.tex.replace(/\n+/g, " ")}\``);
    } else if (custom?.kind === "graph") {
      const eqSummary = custom.equations.filter(Boolean).join("; ");
      const ptsSummary =
        custom.points.length > 0 ? ` (${custom.points.length} points)` : "";
      if (eqSummary || ptsSummary) {
        graphLines.push(`- ${eqSummary || "Point plot"}${ptsSummary}`);
      }
    }
  }

  const lines: string[] = ["## Note Index", ""];
  lines.push(`Title: ${title}`);
  if (pageConfig && pageConfig.mode === "page") {
    lines.push(
      `Layout: Page Mode (${pageConfig.pageSize}, ${pageConfig.pageCount} page${
        pageConfig.pageCount === 1 ? "" : "s"
      })`
    );
  }
  lines.push("");

  if (textLines.length > 0) {
    lines.push("### Text", ...textLines, "");
  }
  if (latexLines.length > 0) {
    lines.push("### Equations", ...latexLines, "");
  }
  if (graphLines.length > 0) {
    lines.push("### Graphs", ...graphLines, "");
  }
  if (textLines.length === 0 && latexLines.length === 0 && graphLines.length === 0) {
    lines.push("_Handwritten / geometric note (no indexed text elements yet)._", "");
  }

  return lines.join("\n");
}

function escapeYamlString(val: string): string {
  if (/[:#[\]{}&*!|>'"%@`\n]/.test(val) || val.trim() !== val || val === "") {
    return JSON.stringify(val);
  }
  return val;
}

export function serializeExcaliNote(doc: ExcaliNoteDocument): string {
  const meta: ExcaliNoteMetadata = {
    ...doc.metadata,
    excalinote: true,
    schemaVersion: EXCALINOTE_SCHEMA_VERSION,
    updated: new Date().toISOString(),
  };

  const frontmatterLines = [
    "---",
    `excalinote: true`,
    `schemaVersion: ${meta.schemaVersion}`,
    `title: ${escapeYamlString(meta.title)}`,
    `mode: ${meta.mode}`,
    `pageSize: ${meta.pageSize}`,
    `pageWidthPx: ${Math.round(meta.pageWidthPx)}`,
    `pageHeightPx: ${Math.round(meta.pageHeightPx)}`,
    `paperTheme: ${meta.paperTheme}`,
    `theme: ${meta.theme}`,
    `pxPerCm: ${Number(meta.pxPerCm.toFixed(3))}`,
    `updated: ${escapeYamlString(meta.updated)}`,
    `tags: [${meta.tags.map((t) => escapeYamlString(t)).join(", ")}]`,
    "---",
  ];

  // Clean file references: never inline multi-MB base64 blobs when vaultPath exists,
  // and omit transient regenerable dataURLs for latex/graph if marked.
  const cleanFiles: Record<string, ExcaliNoteFileRef> = {};
  for (const [id, file] of Object.entries(doc.files)) {
    if (!file) continue;
    if (file.vaultPath) {
      cleanFiles[id] = {
        id: file.id,
        mimeType: file.mimeType,
        created: file.created,
        vaultPath: file.vaultPath,
      };
    } else {
      cleanFiles[id] = {
        id: file.id,
        mimeType: file.mimeType,
        created: file.created,
        dataURL: file.dataURL,
      };
    }
  }

  // Persist active elements only (in-memory isDeleted tombstones stay intact for Undo/Redo)
  const persistableElements = doc.elements.filter((el) => !el.isDeleted);

  const payload = {
    schemaVersion: EXCALINOTE_SCHEMA_VERSION,
    pageConfig: doc.pageConfig,
    elements: persistableElements,
    appState: doc.appState,
    files: cleanFiles,
  };

  const noteIndex = buildNoteIndex(meta.title, persistableElements, doc.pageConfig);

  return [
    frontmatterLines.join("\n"),
    "",
    noteIndex.trimEnd(),
    "",
    "%% ExcaliNote Scene Data — do not edit manually %%",
    "```excalinote-json",
    JSON.stringify(payload),
    "```",
    "",
  ].join("\n");
}

function parseYamlValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((item) => {
      const s = item.trim();
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        try {
          return JSON.parse(s);
        } catch {
          return s.slice(1, -1);
        }
      }
      return s;
    });
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseFrontmatter(raw: string): Record<string, unknown> {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const result: Record<string, unknown> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1);
    result[key] = parseYamlValue(val);
  }
  return result;
}

export function parseExcaliNote(raw: string, fallbackTitle = "Untitled Note"): ParseResult {
  if (!raw || raw.trim() === "") {
    return { ok: true, doc: createDefaultDocument(fallbackTitle) };
  }

  const fm = parseFrontmatter(raw);
  const jsonMatch = raw.match(/```excalinote-json\s*\r?\n([\s\S]*?)\r?\n```/);

  if (!jsonMatch) {
    // Check if file looks like an empty template or corrupted file
    if (raw.includes("excalinote-json") || raw.trim().startsWith("{")) {
      return {
        ok: false,
        error: "Malformed or unclosed excalinote-json scene block.",
        rawContent: raw,
      };
    }
    // New frontmatter-only file without json block yet
    if (fm.excalinote === true) {
      return {
        ok: true,
        doc: createDefaultDocument(
          typeof fm.title === "string" ? fm.title : fallbackTitle,
          {
            mode: fm.mode === "page" ? "page" : "infinite",
            pageSize:
              typeof fm.pageSize === "string"
                ? (fm.pageSize as PageSizePreset)
                : "a4-portrait",
            pageWidthPx: typeof fm.pageWidthPx === "number" ? fm.pageWidthPx : 794,
            pageHeightPx: typeof fm.pageHeightPx === "number" ? fm.pageHeightPx : 1123,
            paperTheme:
              typeof fm.paperTheme === "string" ? (fm.paperTheme as PaperTheme) : "dark",
            theme:
              typeof fm.theme === "string"
                ? (fm.theme as ExcaliNoteThemeId)
                : "follow-obsidian",
            pxPerCm: typeof fm.pxPerCm === "number" ? fm.pxPerCm : 37.795,
            tags: Array.isArray(fm.tags)
              ? fm.tags.filter((t): t is string => typeof t === "string")
              : ["excalinote"],
          }
        ),
      };
    }
    return {
      ok: false,
      error: "File does not contain an excalinote-json scene payload.",
      rawContent: raw,
    };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonMatch[1]) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON in excalinote-json block: ${
        err instanceof Error ? err.message : String(err)
      }`,
      rawContent: raw,
    };
  }

  if (!parsed || !Array.isArray(parsed.elements)) {
    return {
      ok: false,
      error: "Scene JSON is missing required 'elements' array.",
      rawContent: raw,
    };
  }

  const pc = (parsed.pageConfig as Partial<ExcaliNotePageConfig>) ?? {};
  const mode: CanvasMode =
    pc.mode === "page" || fm.mode === "page" ? "page" : "infinite";
  const pageSize: PageSizePreset =
    (pc.pageSize as PageSizePreset) ||
    (typeof fm.pageSize === "string" ? (fm.pageSize as PageSizePreset) : "a4-portrait");
  const pageWidthPx =
    typeof pc.pageWidthPx === "number"
      ? pc.pageWidthPx
      : typeof fm.pageWidthPx === "number"
      ? fm.pageWidthPx
      : 794;
  const pageHeightPx =
    typeof pc.pageHeightPx === "number"
      ? pc.pageHeightPx
      : typeof fm.pageHeightPx === "number"
      ? fm.pageHeightPx
      : 1123;
  const paperTheme: PaperTheme =
    (pc.paperTheme as PaperTheme) ||
    (typeof fm.paperTheme === "string" ? (fm.paperTheme as PaperTheme) : "dark");

  const title =
    typeof fm.title === "string" && fm.title.trim() ? fm.title : fallbackTitle;

  return {
    ok: true,
    doc: {
      metadata: {
        excalinote: true,
        schemaVersion:
          typeof fm.schemaVersion === "number"
            ? fm.schemaVersion
            : EXCALINOTE_SCHEMA_VERSION,
        title,
        mode,
        pageSize,
        pageWidthPx,
        pageHeightPx,
        paperTheme,
        theme:
          typeof fm.theme === "string"
            ? (fm.theme as ExcaliNoteThemeId)
            : "follow-obsidian",
        pxPerCm: typeof fm.pxPerCm === "number" ? fm.pxPerCm : 37.795,
        updated: typeof fm.updated === "string" ? fm.updated : new Date().toISOString(),
        tags: Array.isArray(fm.tags)
          ? fm.tags.filter((t): t is string => typeof t === "string")
          : ["excalinote"],
      },
      pageConfig: {
        mode,
        pageSize,
        pageWidthPx,
        pageHeightPx,
        paperTheme,
        showInfiniteGrid: pc.showInfiniteGrid !== false,
        templateAssetPath:
          typeof pc.templateAssetPath === "string" ? pc.templateAssetPath : undefined,
        pageCount: typeof pc.pageCount === "number" && pc.pageCount >= 1 ? pc.pageCount : 1,
      },
      elements: parsed.elements as ExcalidrawElement[],
      appState: (parsed.appState as ExcaliNoteAppStateSubset) ?? {},
      files: (parsed.files as Record<string, ExcaliNoteFileRef>) ?? {},
    },
  };
}

/**
 * Minimal self-contained LZ-String decompressFromBase64 for importing
 * `compressed-json` blocks from existing obsidian-excalidraw-plugin `.excalidraw.md` files.
 */
const LZ_KEY_STR =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

export function decompressLzBase64(input: string): string | null {
  const clean = input.replace(/\s+/g, "");
  if (!clean) return "";
  const length = clean.length;
  const resetValue = 32;
  const getNextValue = (index: number): number => {
    const ch = clean.charAt(index);
    const val = LZ_KEY_STR.indexOf(ch);
    return val >= 0 ? val : 0;
  };

  const dictionary: string[] = [];
  let enlargeIn = 4;
  let dictSize = 4;
  let numBits = 3;
  let entry = "";
  const result: string[] = [];
  let w: string;
  let bits: number;
  let resb: number;
  let maxpower: number;
  let power: number;
  let c: string | number;

  const data = { val: getNextValue(0), position: resetValue, index: 1 };

  for (let i = 0; i < 3; i += 1) {
    dictionary[i] = String(i);
  }

  bits = 0;
  maxpower = Math.pow(2, 2);
  power = 1;
  while (power !== maxpower) {
    resb = data.val & data.position;
    data.position >>= 1;
    if (data.position === 0) {
      data.position = resetValue;
      data.val = getNextValue(data.index++);
    }
    bits |= (resb > 0 ? 1 : 0) * power;
    power <<= 1;
  }

  const next = bits;
  switch (next) {
    case 0:
      bits = 0;
      maxpower = Math.pow(2, 8);
      power = 1;
      while (power !== maxpower) {
        resb = data.val & data.position;
        data.position >>= 1;
        if (data.position === 0) {
          data.position = resetValue;
          data.val = getNextValue(data.index++);
        }
        bits |= (resb > 0 ? 1 : 0) * power;
        power <<= 1;
      }
      c = String.fromCharCode(bits);
      break;
    case 1:
      bits = 0;
      maxpower = Math.pow(2, 16);
      power = 1;
      while (power !== maxpower) {
        resb = data.val & data.position;
        data.position >>= 1;
        if (data.position === 0) {
          data.position = resetValue;
          data.val = getNextValue(data.index++);
        }
        bits |= (resb > 0 ? 1 : 0) * power;
        power <<= 1;
      }
      c = String.fromCharCode(bits);
      break;
    case 2:
      return "";
    default:
      return null;
  }
  dictionary[3] = c;
  w = c;
  result.push(c);

  while (true) {
    if (data.index > length) return "";

    bits = 0;
    maxpower = Math.pow(2, numBits);
    power = 1;
    while (power !== maxpower) {
      resb = data.val & data.position;
      data.position >>= 1;
      if (data.position === 0) {
        data.position = resetValue;
        data.val = getNextValue(data.index++);
      }
      bits |= (resb > 0 ? 1 : 0) * power;
      power <<= 1;
    }

    switch ((c = bits)) {
      case 0:
        bits = 0;
        maxpower = Math.pow(2, 8);
        power = 1;
        while (power !== maxpower) {
          resb = data.val & data.position;
          data.position >>= 1;
          if (data.position === 0) {
            data.position = resetValue;
            data.val = getNextValue(data.index++);
          }
          bits |= (resb > 0 ? 1 : 0) * power;
          power <<= 1;
        }
        dictionary[dictSize++] = String.fromCharCode(bits);
        c = dictSize - 1;
        enlargeIn--;
        break;
      case 1:
        bits = 0;
        maxpower = Math.pow(2, 16);
        power = 1;
        while (power !== maxpower) {
          resb = data.val & data.position;
          data.position >>= 1;
          if (data.position === 0) {
            data.position = resetValue;
            data.val = getNextValue(data.index++);
          }
          bits |= (resb > 0 ? 1 : 0) * power;
          power <<= 1;
        }
        dictionary[dictSize++] = String.fromCharCode(bits);
        c = dictSize - 1;
        enlargeIn--;
        break;
      case 2:
        return result.join("");
    }

    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits);
      numBits++;
    }

    if (dictionary[c]) {
      entry = dictionary[c];
    } else if (c === dictSize) {
      entry = w + w.charAt(0);
    } else {
      return null;
    }
    result.push(entry);

    dictionary[dictSize++] = w + entry.charAt(0);
    enlargeIn--;

    w = entry;
    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits);
      numBits++;
    }
  }
}

/**
 * Import an existing `.excalidraw.md` or raw `.excalidraw` JSON file into an ExcaliNoteDocument.
 */
export function parseExcalidrawMd(raw: string, title = "Imported Note"): ParseResult {
  let jsonText: string | null = null;

  const compressedMatch = raw.match(/```compressed-json\s*\r?\n([\s\S]*?)\r?\n```/);
  if (compressedMatch) {
    jsonText = decompressLzBase64(compressedMatch[1]);
    if (!jsonText) {
      return {
        ok: false,
        error: "Failed to decompress compressed-json block in .excalidraw.md.",
        rawContent: raw,
      };
    }
  } else {
    const plainJsonMatch = raw.match(/```json\s*\r?\n([\s\S]*?)\r?\n```/);
    if (plainJsonMatch) {
      jsonText = plainJsonMatch[1];
    } else if (raw.trim().startsWith("{")) {
      jsonText = raw;
    }
  }

  if (!jsonText) {
    return {
      ok: false,
      error: "No Excalidraw json or compressed-json block found in file.",
      rawContent: raw,
    };
  }

  try {
    const data = JSON.parse(jsonText) as Record<string, unknown>;
    if (!Array.isArray(data.elements)) {
      return {
        ok: false,
        error: "Imported Excalidraw JSON is missing an 'elements' array.",
        rawContent: raw,
      };
    }
    const rawAppState = (data.appState as Record<string, unknown>) ?? {};
    const rawFiles = (data.files as BinaryFiles) ?? {};
    const files: Record<string, ExcaliNoteFileRef> = {};
    for (const [id, file] of Object.entries(rawFiles)) {
      const f = file as BinaryFileData;
      if (f && f.dataURL) {
        files[id] = {
          id: f.id,
          mimeType: f.mimeType,
          created: f.created ?? Date.now(),
          dataURL: f.dataURL,
        };
      }
    }

    const doc = createDefaultDocument(title);
    doc.elements = data.elements as ExcalidrawElement[];
    doc.appState = {
      viewBackgroundColor:
        typeof rawAppState.viewBackgroundColor === "string"
          ? rawAppState.viewBackgroundColor
          : undefined,
      gridSize:
        typeof rawAppState.gridSize === "number" ? rawAppState.gridSize : undefined,
      theme:
        rawAppState.theme === "light" || rawAppState.theme === "dark"
          ? rawAppState.theme
          : undefined,
    };
    doc.files = files;

    return { ok: true, doc };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to parse Excalidraw JSON: ${
        err instanceof Error ? err.message : String(err)
      }`,
      rawContent: raw,
    };
  }
}

/**
 * Prune orphaned `latex_` and `graph_` binary file entries (and unreferenced deleted image files)
 * that are no longer referenced by any non-deleted scene element.
 */
export function pruneOrphanedBinaryFiles<T>(
  elements: ReadonlyArray<{ isDeleted?: boolean; fileId?: string | null }>,
  files: Record<string, T>
): Record<string, T> {
  const activeFileIds = new Set<string>();
  for (const el of elements) {
    if (!el.isDeleted && el.fileId) {
      activeFileIds.add(el.fileId);
    }
  }
  const pruned: Record<string, T> = {};
  for (const [id, entry] of Object.entries(files)) {
    if (!entry) continue;
    if ((id.startsWith("latex_") || id.startsWith("graph_")) && !activeFileIds.has(id)) {
      continue;
    }
    pruned[id] = entry;
  }
  return pruned;
}

