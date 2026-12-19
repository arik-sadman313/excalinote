import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, DataURL, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { LocalAssetLoader } from "../core/assetLoader";
import type { VaultAssetManager } from "../core/assetManager";
import { parseCustomData, type PageFrameCustomData } from "../core/customData";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import type { PaperTheme } from "../settings";

export const PAGE_GAP_PX = 48;

export function getPageBounds(
  pageIndex: number,
  pageWidthPx: number,
  pageHeightPx: number
): { x: number; y: number; width: number; height: number } {
  return {
    x: 0,
    y: pageIndex * (pageHeightPx + PAGE_GAP_PX),
    width: pageWidthPx,
    height: pageHeightPx,
  };
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

export function getPaperColors(
  paperTheme: PaperTheme,
  isDarkTheme = false
): {
  bg: string;
  border: string;
  line: string;
  margin: string;
} {
  switch (paperTheme) {
    case "amoled":
      return {
        bg: "#000000",
        border: "#262626",
        line: "rgba(255,255,255,0.12)",
        margin: "rgba(244,63,94,0.35)",
      };
    case "light":
      return {
        bg: "#ffffff",
        border: "#cbd5e1",
        line: "rgba(59,130,246,0.14)",
        margin: "rgba(244,63,94,0.45)",
      };
    case "ruled":
      return isDarkTheme
        ? {
            bg: "#111827",
            border: "#334155",
            line: "rgba(148,163,184,0.16)",
            margin: "rgba(244,63,94,0.38)",
          }
        : {
            bg: "#f8fafc",
            border: "#cbd5e1",
            line: "rgba(59,130,246,0.22)",
            margin: "rgba(244,63,94,0.45)",
          };
    case "dot":
      return isDarkTheme
        ? {
            bg: "#111827",
            border: "#334155",
            line: "rgba(148,163,184,0.28)",
            margin: "rgba(244,63,94,0.38)",
          }
        : {
            bg: "#f8fafc",
            border: "#cbd5e1",
            line: "rgba(100,116,139,0.4)",
            margin: "rgba(244,63,94,0.45)",
          };
    case "grid":
      return isDarkTheme
        ? {
            bg: "#111827",
            border: "#334155",
            line: "rgba(148,163,184,0.16)",
            margin: "rgba(244,63,94,0.38)",
          }
        : {
            bg: "#f8fafc",
            border: "#cbd5e1",
            line: "rgba(59,130,246,0.18)",
            margin: "rgba(244,63,94,0.45)",
          };
    case "cornell":
      return isDarkTheme
        ? {
            bg: "#141923",
            border: "#334155",
            line: "rgba(148,163,184,0.16)",
            margin: "rgba(244,63,94,0.4)",
          }
        : {
            bg: "#fefce8",
            border: "#cbd5e1",
            line: "rgba(59,130,246,0.2)",
            margin: "rgba(239,68,68,0.5)",
          };
    case "dark":
    default:
      return {
        bg: "#111827",
        border: "#334155",
        line: "rgba(148,163,184,0.14)",
        margin: "rgba(244,63,94,0.35)",
      };
  }
}

export function buildPaperSvgDataUrl(
  paperTheme: PaperTheme,
  w: number,
  h: number,
  isDarkTheme = false
): DataURL {
  const pal = getPaperColors(paperTheme, isDarkTheme);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect x="0" y="0" width="${w}" height="${h}" fill="${pal.bg}" stroke="${pal.border}" stroke-width="2"/>`,
  ];

  const step = 32;

  if (paperTheme === "ruled") {
    parts.push(
      `<line x1="84" y1="0" x2="84" y2="${h}" stroke="${pal.margin}" stroke-width="1.4"/>`
    );
    for (let y = 88; y < h - 24; y += step) {
      parts.push(
        `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${pal.line}" stroke-width="1"/>`
      );
    }
  } else if (paperTheme === "grid") {
    for (let x = step; x < w; x += step) {
      parts.push(
        `<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="${pal.line}" stroke-width="1"/>`
      );
    }
    for (let y = step; y < h; y += step) {
      parts.push(
        `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${pal.line}" stroke-width="1"/>`
      );
    }
  } else if (paperTheme === "dot") {
    parts.push(
      `<defs><pattern id="dotpat" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="${
        step / 2
      }" cy="${step / 2}" r="1.4" fill="${pal.line}"/></pattern></defs>`,
      `<rect x="0" y="0" width="${w}" height="${h}" fill="url(#dotpat)"/>`
    );
  } else if (paperTheme === "cornell") {
    const cueX = Math.round(w * 0.28);
    const summaryY = Math.round(h * 0.82);
    const headerY = 76;
    parts.push(
      `<line x1="0" y1="${headerY}" x2="${w}" y2="${headerY}" stroke="${pal.margin}" stroke-width="1.5"/>`,
      `<line x1="${cueX}" y1="${headerY}" x2="${cueX}" y2="${summaryY}" stroke="${pal.margin}" stroke-width="1.5"/>`,
      `<line x1="0" y1="${summaryY}" x2="${w}" y2="${summaryY}" stroke="${pal.margin}" stroke-width="1.5"/>`
    );
    for (let y = headerY + step; y < summaryY; y += step) {
      parts.push(
        `<line x1="${cueX}" y1="${y}" x2="${w}" y2="${y}" stroke="${pal.line}" stroke-width="1"/>`
      );
    }
  }

  parts.push(`</svg>`);
  return `data:image/svg+xml;base64,${utf8ToBase64(parts.join(""))}` as DataURL;
}

export function createPageFrameElement(
  pageIndex: number,
  pageWidthPx: number,
  pageHeightPx: number,
  paperTheme: PaperTheme,
  fileId: BinaryFileData["id"],
  templateAssetPath?: string,
  templatePage?: number
): ExcalidrawElement {
  const bounds = getPageBounds(pageIndex, pageWidthPx, pageHeightPx);
  const customData: PageFrameCustomData = {
    kind: "page-frame",
    pageIndex,
    templateAssetPath,
    templatePage,
    paperTheme,
  };
  const [created] = convertToExcalidrawElements([
    {
      type: "image",
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      fileId,
      status: "saved",
      locked: true,
      customData,
    },
  ]);
  return { ...created, locked: true };
}

/**
 * Rebuild or synchronize page-frame background elements for Page Mode.
 */
export function syncPaperFrames(
  elements: readonly ExcalidrawElement[],
  pageConfig: ExcaliNotePageConfig,
  api: ExcalidrawImperativeAPI,
  isDarkTheme = false
): ExcalidrawElement[] {
  const contentEls = elements.filter((el) => {
    const c = parseCustomData(el.customData);
    return c?.kind !== "page-frame";
  });

  if (pageConfig.mode !== "page") {
    return contentEls;
  }

  const existingFrames = new Map<number, ExcalidrawElement>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    const c = parseCustomData(el.customData);
    if (c?.kind === "page-frame") {
      existingFrames.set(c.pageIndex, el);
    }
  }

  const paperFileId = `paper_${pageConfig.paperTheme}_${isDarkTheme ? "dark" : "light"}_${pageConfig.pageWidthPx}x${pageConfig.pageHeightPx}` as BinaryFileData["id"];
  api.addFiles([
    {
      id: paperFileId,
      mimeType: "image/svg+xml",
      dataURL: buildPaperSvgDataUrl(
        pageConfig.paperTheme,
        pageConfig.pageWidthPx,
        pageConfig.pageHeightPx,
        isDarkTheme
      ),
      created: Date.now(),
    },
  ]);

  const frames: ExcalidrawElement[] = [];
  for (let i = 0; i < pageConfig.pageCount; i++) {
    const existing = existingFrames.get(i);
    const existingCustom = existing ? parseCustomData(existing.customData) : null;
    if (
      existing &&
      existingCustom?.kind === "page-frame" &&
      existingCustom.templateAssetPath
    ) {
      const bounds = getPageBounds(i, pageConfig.pageWidthPx, pageConfig.pageHeightPx);
      frames.push({
        ...existing,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        locked: true,
        customData: {
          ...existingCustom,
          pageIndex: i,
        },
      });
    } else {
      frames.push(
        createPageFrameElement(
          i,
          pageConfig.pageWidthPx,
          pageConfig.pageHeightPx,
          pageConfig.paperTheme,
          paperFileId,
          pageConfig.templateAssetPath,
          pageConfig.templateAssetPath ? 1 : undefined
        )
      );
    }
  }

  return [...frames, ...contentEls];
}

/**
 * Lazy PDF.js document controller with strictly bounded offscreen canvas cache
 * (renders only visible page ±1 neighbor, capped bitmap dimensions for mobile WebViews).
 */
export class LazyPdfDeckManager {
  private assetLoader: LocalAssetLoader;
  private assetManager: VaultAssetManager;
  private pdfModule: typeof import("pdfjs-dist/legacy/build/pdf.mjs") | null = null;
  private openDocs = new Map<
    string,
    {
      doc: import("pdfjs-dist").PDFDocumentProxy;
      task: import("pdfjs-dist").PDFDocumentLoadingTask;
    }
  >();
  private renderedPageFileIds = new Map<string, { fileId: BinaryFileData["id"]; pageIndex: number }>();

  constructor(assetLoader: LocalAssetLoader, assetManager: VaultAssetManager) {
    this.assetLoader = assetLoader;
    this.assetManager = assetManager;
  }

  private async getPdfJs() {
    if (this.pdfModule) return this.pdfModule;
    const mod = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const workerUrl = await this.assetLoader.getPdfWorkerBlobUrl();
    if (workerUrl) {
      mod.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    this.pdfModule = mod;
    return mod;
  }

  async openPdfFromVault(
    vaultPath: string
  ): Promise<import("pdfjs-dist").PDFDocumentProxy | null> {
    const existing = this.openDocs.get(vaultPath);
    if (existing) return existing.doc;

    const bytes = await this.assetManager.readVaultBinary(vaultPath);
    if (!bytes) return null;

    const pdfjs = await this.getPdfJs();
    const copy = bytes.slice();
    try {
      const task = pdfjs.getDocument({ data: copy });
      const doc = await task.promise;
      this.openDocs.set(vaultPath, { doc, task });
      return doc;
    } catch (workerErr) {
      // Real pdfjs-dist 6.5.438 main-thread fallback: populate globalThis.pdfjsWorker
      // so PDFWorker.#mainThreadWorkerMessageHandler runs on LoopbackPort without WebWorker
      const workerUrl = await this.assetLoader.getPdfWorkerBlobUrl();
      if (workerUrl) {
        try {
          const workerMod = await import(/* @vite-ignore */ workerUrl);
          (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = workerMod;
        } catch (cspErr) {
          throw new Error(
            `PDF worker blocked by WebView CSP (${
              cspErr instanceof Error ? cspErr.message : String(cspErr)
            })`
          );
        }
      }
      try {
        const task = pdfjs.getDocument({ data: bytes.slice() });
        const doc = await task.promise;
        this.openDocs.set(vaultPath, { doc, task });
        return doc;
      } catch (fallbackErr) {
        throw new Error(
          `PDF initialization failed (${
            fallbackErr instanceof Error ? fallbackErr.message : String(workerErr)
          })`
        );
      }
    }
  }

  async renderPdfPageToDataUrl(
    vaultPath: string,
    pageNumber1Based: number,
    targetWidthPx: number
  ): Promise<{ dataURL: DataURL; width: number; height: number } | null> {
    const doc = await this.openPdfFromVault(vaultPath);
    if (!doc) return null;
    const clampedPage = Math.max(1, Math.min(doc.numPages, pageNumber1Based));
    const page = await doc.getPage(clampedPage);

    const baseViewport = page.getViewport({ scale: 1 });
    const isMobileLike =
      typeof navigator !== "undefined" &&
      (/iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
        (navigator.maxTouchPoints > 1 && window.innerWidth < 1400));

    // Cap decoded bitmap dimensions on mobile WebViews (~1440px max) to prevent OOM
    const maxDim = isMobileLike ? 1440 : 2048;
    const desiredScale = (targetWidthPx * (isMobileLike ? 1.5 : 2)) / baseViewport.width;
    const cappedScale = Math.min(
      desiredScale,
      maxDim / Math.max(baseViewport.width, baseViewport.height)
    );
    const vp = page.getViewport({ scale: Math.max(0.5, cappedScale) });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return null;
    }

    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    const dataURL = canvas.toDataURL("image/jpeg", 0.9) as DataURL;

    // Immediate bitmap eviction to keep mobile WebView memory bounded
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();

    return {
      dataURL,
      width: Math.round(baseViewport.width),
      height: Math.round(baseViewport.height),
    };
  }

  /**
   * Ensure only `[centerPage - 1 .. centerPage + 1]` PDF pages are hydrated into Excalidraw.
   */
  async ensureVisibleWindowHydrated(
    centerPageIndex: number,
    elements: readonly ExcalidrawElement[],
    api: ExcalidrawImperativeAPI
  ): Promise<void> {
    const minP = Math.max(0, centerPageIndex - 1);
    const maxP = centerPageIndex + 1;

    // Evict far off-screen PDF page images from Excalidraw's in-memory file map for mobile RAM safety
    const currentFiles = api.getFiles();
    for (const [fId, info] of this.renderedPageFileIds.entries()) {
      if (Math.abs(info.pageIndex - centerPageIndex) > 2 && currentFiles[fId]) {
        delete currentFiles[fId];
        this.renderedPageFileIds.delete(fId);
      }
    }

    const filesToAdd: BinaryFileData[] = [];
    for (const el of elements) {
      if (el.isDeleted || el.type !== "image" || !el.fileId) continue;
      const custom = parseCustomData(el.customData);
      if (
        custom?.kind !== "page-frame" ||
        !custom.templateAssetPath ||
        !custom.templateAssetPath.toLowerCase().endsWith(".pdf")
      ) {
        continue;
      }
      if (custom.pageIndex < minP || custom.pageIndex > maxP) continue;

      const existingFiles = api.getFiles();
      if (existingFiles[el.fileId]?.dataURL) continue;

      const rendered = await this.renderPdfPageToDataUrl(
        custom.templateAssetPath,
        custom.templatePage ?? 1,
        el.width
      );
      if (rendered) {
        this.renderedPageFileIds.set(el.fileId, {
          fileId: el.fileId,
          pageIndex: custom.pageIndex,
        });
        filesToAdd.push({
          id: el.fileId,
          mimeType: "image/jpeg",
          dataURL: rendered.dataURL,
          created: Date.now(),
        });
      }
    }

    if (filesToAdd.length > 0) {
      api.addFiles(filesToAdd);
      api.refresh();
    }
  }

  async dispose(): Promise<void> {
    for (const { doc, task } of this.openDocs.values()) {
      try {
        await doc.cleanup();
        await task.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.openDocs.clear();
    this.renderedPageFileIds.clear();
  }
}

export function isElementOnPage(
  el: ExcalidrawElement,
  pageIndex: number,
  pageWidthPx: number,
  pageHeightPx: number
): boolean {
  const b = getPageBounds(pageIndex, pageWidthPx, pageHeightPx);
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  return cy >= b.y - 10 && cy <= b.y + b.height + 10 && cx >= -200 && cx <= b.width + 200;
}
