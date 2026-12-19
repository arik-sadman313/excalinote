import type { App } from "obsidian";
import { INLINED_FONTS } from "virtual:excalinote-fonts";
import { PDF_WORKER_CODE } from "virtual:excalinote-pdf-worker";

export const WITH_RESOLVERS_POLYFILL_SRC = `if(typeof Promise.withResolvers!=="function"){Promise.withResolvers=function(){let r,j;const p=new Promise(function(res,rej){r=res;j=rej});return{promise:p,resolve:r,reject:j};};}\n`;

/**
 * Normalize an Obsidian adapter `getResourcePath(...)` URL by stripping any query/hash
 * cache-buster, removing the trailing marker filename, and guaranteeing a trailing `/`.
 */
export function normalizeExcalidrawAssetBaseUrl(
  resourceUrl: string,
  markerFilename = "pdf.worker.min.mjs"
): string {
  const withoutQueryOrHash = resourceUrl.split("?")[0].split("#")[0];
  const escaped = markerFilename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = withoutQueryOrHash.replace(new RegExp(`${escaped}$`), "");
  return stripped.endsWith("/") ? stripped : `${stripped}/`;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export class LocalAssetLoader {
  private blobUrls: Set<string> = new Set();
  private styleEl: HTMLStyleElement | null = null;
  private fontsLoaded = false;
  private pdfWorkerBlobUrl: string | null = null;

  constructor(_app: App, _pluginDir: string) {}

  /**
   * Set `window.EXCALIDRAW_ASSET_PATH` to a local root path. All required Excalidraw
   * canvas fonts are inlined directly as data URIs inside `main.js` and unsupported
   * fallback fonts resolve to `"local:"`, ensuring zero disk/network fetches.
   */
  configureExcalidrawAssetPath(): void {
    if (typeof window === "undefined") return;
    (window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = "/";
  }

  /**
   * Decode inlined Assistant, KaTeX, and Serif (`Liberation Sans`) `.woff2` fonts from
   * memory into Blob URLs and register them via `<style id="excalinote-local-fonts">`.
   */
  async ensureFontsLoaded(): Promise<void> {
    if (this.fontsLoaded || typeof document === "undefined") return;
    this.fontsLoaded = true;

    const rules: string[] = [];
    for (const entry of INLINED_FONTS) {
      if (!entry.b64) continue;
      try {
        const bytes = base64ToUint8Array(entry.b64);
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "font/woff2" });
        const url = URL.createObjectURL(blob);
        this.blobUrls.add(url);
        rules.push(
          `@font-face{font-family:"${entry.family}";font-style:${entry.style};font-weight:${entry.weight};font-display:swap;src:url("${url}") format("woff2");}`
        );
      } catch {
        // Ignore malformed individual font payload cleanly
      }
    }

    if (rules.length > 0) {
      const existing = document.getElementById("excalinote-local-fonts");
      if (existing) existing.remove();
      const style = document.createElement("style");
      style.id = "excalinote-local-fonts";
      style.textContent = rules.join("\n");
      document.head.appendChild(style);
      this.styleEl = style;
    }

    try {
      await document.fonts.ready;
    } catch {
      // Ignore if document.fonts is unavailable
    }
  }

  /**
   * Lazily create a local Blob URL from the inlined `pdfjs-dist` worker source with an
   * inline `Promise.withResolvers` polyfill prepended for older iPadOS / Android WebViews.
   */
  async getPdfWorkerBlobUrl(): Promise<string | null> {
    if (this.pdfWorkerBlobUrl) return this.pdfWorkerBlobUrl;
    if (!PDF_WORKER_CODE) return null;
    try {
      const blob = new Blob([WITH_RESOLVERS_POLYFILL_SRC, PDF_WORKER_CODE], {
        type: "application/javascript",
      });
      const url = URL.createObjectURL(blob);
      this.blobUrls.add(url);
      this.pdfWorkerBlobUrl = url;
      return url;
    } catch {
      return null;
    }
  }

  trackBlobUrl(url: string): string {
    this.blobUrls.add(url);
    return url;
  }

  revokeBlobUrl(url: string): void {
    if (this.blobUrls.has(url)) {
      URL.revokeObjectURL(url);
      this.blobUrls.delete(url);
    }
  }

  dispose(): void {
    for (const url of this.blobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked URLs
      }
    }
    this.blobUrls.clear();
    this.pdfWorkerBlobUrl = null;
    if (this.styleEl) {
      this.styleEl.remove();
      this.styleEl = null;
    }
    this.fontsLoaded = false;
  }
}
