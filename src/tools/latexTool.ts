import katex from "katex";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import type { DataURL } from "@excalidraw/excalidraw/types";
import type { LocalAssetLoader } from "../core/assetLoader";

export interface LatexSnippet {
  label: string;
  insert: string;
  trigger: string;
}

export const LATEX_SNIPPETS: LatexSnippet[] = [
  { label: "a/b", insert: "\\frac{a}{b}", trigger: "\\frac" },
  { label: "√x", insert: "\\sqrt{x}", trigger: "\\sqrt" },
  { label: "∫", insert: "\\int_{a}^{b} ", trigger: "\\int" },
  { label: "∑", insert: "\\sum_{i=1}^{n} ", trigger: "\\sum" },
  { label: "lim", insert: "\\lim_{x \\to \\infty} ", trigger: "\\lim" },
  { label: "θ", insert: "\\theta", trigger: "\\theta" },
  { label: "φ", insert: "\\phi", trigger: "\\phi" },
  { label: "ρ", insert: "\\rho", trigger: "\\rho" },
  { label: "π", insert: "\\pi", trigger: "\\pi" },
  { label: "α", insert: "\\alpha", trigger: "\\alpha" },
  { label: "β", insert: "\\beta", trigger: "\\beta" },
  { label: "±", insert: "\\pm", trigger: "\\pm" },
  { label: "≤", insert: "\\leq", trigger: "\\leq" },
  { label: "≥", insert: "\\geq", trigger: "\\geq" },
  { label: "≠", insert: "\\neq", trigger: "\\neq" },
  {
    label: "[matrix]",
    insert: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
    trigger: "\\matrix",
  },
];

let mathJaxDoc: ReturnType<typeof mathjax.document> | null = null;
let mathJaxAdaptor: ReturnType<typeof liteAdaptor> | null = null;

function getMathJaxRenderer() {
  if (!mathJaxDoc || !mathJaxAdaptor) {
    mathJaxAdaptor = liteAdaptor();
    RegisterHTMLHandler(mathJaxAdaptor);
    mathJaxDoc = mathjax.document("", {
      InputJax: new TeX({ packages: AllPackages }),
      OutputJax: new SVG({ fontCache: "none" }),
    });
  }
  return { doc: mathJaxDoc, adaptor: mathJaxAdaptor };
}

export function renderLatexHtml(tex: string): { html: string; error: string | null } {
  if (!tex.trim()) {
    return { html: "", error: null };
  }
  try {
    const html = katex.renderToString(tex, {
      throwOnError: true,
      displayMode: true,
      output: "html",
      strict: false,
    });
    return { html, error: null };
  } catch (err) {
    const fallback = katex.renderToString(tex, {
      throwOnError: false,
      displayMode: true,
      output: "html",
      strict: false,
    });
    return {
      html: fallback,
      error: err instanceof Error ? err.message : String(err),
    };
  }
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

function escapeAttr(val: string): string {
  return val.replace(/["<>]/g, "");
}

/**
 * Render LaTeX into a pure vector `<path>` SVG (`image/svg+xml`) via MathJax TeX->SVG
 * with `fontCache: "none"` (zero `<foreignObject>`, zero embedded `@font-face` fonts,
 * infinitely crisp at any zoom across iPadOS WebKit, Android WebView, and Desktop).
 */
export function renderLatexToPureVectorSvg(
  tex: string,
  color: string,
  fontSize: number
): { svg: string; dataURL: DataURL; mimeType: "image/svg+xml"; width: number; height: number } {
  const { doc, adaptor } = getMathJaxRenderer();
  const container = doc.convert(tex, { display: true });
  const rawHtml = adaptor.innerHTML(container);
  const svgMatch = rawHtml.match(/<svg[\s\S]*<\/svg>/i);
  let svg = svgMatch ? svgMatch[0] : rawHtml;

  // Derive exact pixel width & height from MathJax's viewBox (1000 units ≈ 1em)
  const vbMatch = svg.match(/viewBox="([^"]+)"/i);
  let width = 80;
  let height = 36;
  if (vbMatch) {
    const parts = vbMatch[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const vbW = Math.max(100, parts[2]);
      const vbH = Math.max(100, parts[3]);
      const pxPerUnit = (fontSize * 1.12) / 1000;
      width = Math.max(24, Math.ceil(vbW * pxPerUnit) + 8);
      height = Math.max(20, Math.ceil(vbH * pxPerUnit) + 8);
    }
  }

  const safeColor = escapeAttr(color || "#e2e8f0");
  svg = svg
    .replace(/\bwidth="[^"]*"/i, `width="${width}"`)
    .replace(/\bheight="[^"]*"/i, `height="${height}"`)
    .replace(/\bstyle="[^"]*"/i, "")
    .replace(/currentColor/g, safeColor);

  const dataURL = `data:image/svg+xml;base64,${utf8ToBase64(svg)}` as DataURL;
  return {
    svg,
    dataURL,
    mimeType: "image/svg+xml",
    width,
    height,
  };
}

export async function renderLatexToImageDataUrl(
  tex: string,
  color: string,
  fontSize: number,
  _assetLoader?: LocalAssetLoader
): Promise<{
  dataURL: DataURL;
  mimeType: "image/svg+xml";
  width: number;
  height: number;
}> {
  const res = renderLatexToPureVectorSvg(tex, color, fontSize);
  return {
    dataURL: res.dataURL,
    mimeType: res.mimeType,
    width: res.width,
    height: res.height,
  };
}
