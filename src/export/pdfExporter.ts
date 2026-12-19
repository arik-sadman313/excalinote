import { getCommonBounds } from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawFreeDrawElement,
  ExcalidrawImageElement,
  ExcalidrawLinearElement,
  ExcalidrawTextElement,
} from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import type { VaultAssetManager } from "../core/assetManager";
import { parseCustomData } from "../core/customData";
import type { ExcaliNotePageConfig } from "../core/fileFormat";
import type { PaperTheme } from "../settings";
import { getPageBounds, getPaperColors, isElementOnPage } from "../tools/pageManager";

const PX_TO_PT = 72 / 96; // 0.75 pt per CSS px

function parseHexToRgb(hex: string): { r: number; g: number; b: number } | null {
  if (!hex || hex === "transparent") return null;
  const clean = hex.trim();
  const m6 = clean.match(/^#([0-9a-f]{6})$/i);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return {
      r: ((n >> 16) & 255) / 255,
      g: ((n >> 8) & 255) / 255,
      b: (n & 255) / 255,
    };
  }
  const m3 = clean.match(/^#([0-9a-f]{3})$/i);
  if (m3) {
    return {
      r: parseInt(m3[1][0] + m3[1][0], 16) / 255,
      g: parseInt(m3[1][1] + m3[1][1], 16) / 255,
      b: parseInt(m3[1][2] + m3[1][2], 16) / 255,
    };
  }
  return { r: 0.9, g: 0.92, b: 0.96 };
}

function rotateScenePt(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angle: number
): { x: number; y: number } {
  if (!angle) return { x: px, y: py };
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * c - dy * s,
    y: cy + dx * s + dy * c,
  };
}

/**
 * Compute PDF bottom-left (blX, blY) so that rotating around (blX, blY) by `-angle`
 * keeps the element centered at (cxPdf, cyPdf).
 */
export function computeCenterRotatedPdfOrigin(
  cxPdf: number,
  cyPdf: number,
  wPt: number,
  hPt: number,
  excalidrawAngleRad: number
): { x: number; y: number; pdfAngleRad: number } {
  const pdfAngle = -excalidrawAngleRad;
  const c = Math.cos(pdfAngle);
  const s = Math.sin(pdfAngle);
  const hx = wPt / 2;
  const hy = hPt / 2;
  return {
    x: cxPdf - (hx * c - hy * s),
    y: cyPdf - (hx * s + hy * c),
    pdfAngleRad: pdfAngle,
  };
}

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function decodeBase64DataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const m = dataUrl.match(/^data:([^;,]+);base64,(.+)$/i);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: m[1].toLowerCase(), bytes };
  } catch {
    return null;
  }
}

async function dataUrlToSafeRasterBytes(
  dataUrl: string
): Promise<{ kind: "png" | "jpeg"; bytes: Uint8Array } | null> {
  const decoded = decodeBase64DataUrl(dataUrl);
  if (decoded) {
    if (decoded.mime === "image/png" && isPngBytes(decoded.bytes)) {
      return { kind: "png", bytes: decoded.bytes };
    }
    if (
      (decoded.mime === "image/jpeg" || decoded.mime === "image/jpg") &&
      isJpegBytes(decoded.bytes)
    ) {
      return { kind: "jpeg", bytes: decoded.bytes };
    }
  }

  // Only rasterize non-PNG/JPEG (e.g. SVG / WebP) in a real browser DOM with Image + 2D Canvas
  if (typeof document === "undefined" || typeof Image === "undefined") {
    return null;
  }

  const img = new Image();
  img.src = dataUrl;
  const loaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    setTimeout(() => resolve(false), 1200);
  });
  if (!loaded || img.naturalWidth === 0 || img.naturalHeight === 0) return null;

  const scale = dataUrl.startsWith("data:image/svg+xml") ? 2.5 : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(2400, Math.max(1, Math.round(img.naturalWidth * scale)));
  canvas.height = Math.min(2400, Math.max(1, Math.round(img.naturalHeight * scale)));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    return null;
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const pngUrl = canvas.toDataURL("image/png");
  canvas.width = 0;
  canvas.height = 0;

  const pngDecoded = decodeBase64DataUrl(pngUrl);
  if (pngDecoded && isPngBytes(pngDecoded.bytes)) {
    return { kind: "png", bytes: pngDecoded.bytes };
  }
  return null;
}

export async function exportSceneToPdfBytes(params: {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  pageConfig: ExcaliNotePageConfig;
  backgroundColor: string;
  assetManager: VaultAssetManager;
}): Promise<Uint8Array> {
  const { elements, files, pageConfig, backgroundColor, assetManager } = params;
  const pdfLib = await import("pdf-lib");
  const { PDFDocument, rgb, StandardFonts, LineCapStyle, LineJoinStyle, radians } = pdfLib;

  const pdfDoc = await PDFDocument.create();
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const courier = await pdfDoc.embedFont(StandardFonts.Courier);
  const times = await pdfDoc.embedFont(StandardFonts.TimesRoman);

  const sourcePdfCache = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();

  const toPdfColor = (hex: string) => {
    const c = parseHexToRgb(hex);
    return c ? rgb(c.r, c.g, c.b) : undefined;
  };

  const drawPaperVectorBackground = (
    pdfPage: import("pdf-lib").PDFPage,
    paperTheme: PaperTheme,
    wPx: number,
    hPx: number
  ) => {
    const bgHex = backgroundColor || "#ffffff";
    const bgLum = (() => {
      const c = parseHexToRgb(bgHex);
      return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 1;
    })();
    const pal = getPaperColors(paperTheme, bgLum < 0.4);
    const bgCol = toPdfColor(pal.bg) ?? rgb(1, 1, 1);
    const wPt = wPx * PX_TO_PT;
    const hPt = hPx * PX_TO_PT;
    pdfPage.drawRectangle({ x: 0, y: 0, width: wPt, height: hPt, color: bgCol });

    const lineCol =
      bgLum < 0.4 || paperTheme === "dark" || paperTheme === "amoled"
        ? rgb(0.45, 0.52, 0.62)
        : rgb(0.55, 0.72, 0.92);
    const marginCol = rgb(0.92, 0.35, 0.42);
    const step = 32;

    if (paperTheme === "ruled") {
      pdfPage.drawLine({
        start: { x: 84 * PX_TO_PT, y: 0 },
        end: { x: 84 * PX_TO_PT, y: hPt },
        thickness: 0.9,
        color: marginCol,
        opacity: 0.45,
      });
      for (let y = 88; y < hPx - 24; y += step) {
        pdfPage.drawLine({
          start: { x: 0, y: hPt - y * PX_TO_PT },
          end: { x: wPt, y: hPt - y * PX_TO_PT },
          thickness: 0.6,
          color: lineCol,
          opacity: 0.3,
        });
      }
    } else if (paperTheme === "grid") {
      for (let x = step; x < wPx; x += step) {
        pdfPage.drawLine({
          start: { x: x * PX_TO_PT, y: 0 },
          end: { x: x * PX_TO_PT, y: hPt },
          thickness: 0.5,
          color: lineCol,
          opacity: 0.28,
        });
      }
      for (let y = step; y < hPx; y += step) {
        pdfPage.drawLine({
          start: { x: 0, y: hPt - y * PX_TO_PT },
          end: { x: wPt, y: hPt - y * PX_TO_PT },
          thickness: 0.5,
          color: lineCol,
          opacity: 0.28,
        });
      }
    } else if (paperTheme === "dot") {
      for (let x = step / 2; x < wPx; x += step) {
        for (let y = step / 2; y < hPx; y += step) {
          pdfPage.drawCircle({
            x: x * PX_TO_PT,
            y: hPt - y * PX_TO_PT,
            size: 1.0,
            color: rgb(0.5, 0.58, 0.68),
            opacity: 0.5,
          });
        }
      }
    } else if (paperTheme === "cornell") {
      const cueX = Math.round(wPx * 0.28) * PX_TO_PT;
      const summaryY = hPt - Math.round(hPx * 0.82) * PX_TO_PT;
      const headerY = hPt - 76 * PX_TO_PT;
      pdfPage.drawLine({
        start: { x: 0, y: headerY },
        end: { x: wPt, y: headerY },
        thickness: 1,
        color: marginCol,
        opacity: 0.5,
      });
      pdfPage.drawLine({
        start: { x: cueX, y: summaryY },
        end: { x: cueX, y: headerY },
        thickness: 1,
        color: marginCol,
        opacity: 0.5,
      });
      pdfPage.drawLine({
        start: { x: 0, y: summaryY },
        end: { x: wPt, y: summaryY },
        thickness: 1,
        color: marginCol,
        opacity: 0.5,
      });
    }
  };

  const drawArrowheadPdf = (
    pdfPage: import("pdf-lib").PDFPage,
    tipX: number,
    tipY: number,
    fromX: number,
    fromY: number,
    headLen: number,
    thickness: number,
    color: ReturnType<typeof rgb>,
    opacity: number
  ) => {
    const ang = Math.atan2(tipY - fromY, tipX - fromX);
    const spread = 0.45;
    pdfPage.drawLine({
      start: { x: tipX, y: tipY },
      end: {
        x: tipX - Math.cos(ang - spread) * headLen,
        y: tipY - Math.sin(ang - spread) * headLen,
      },
      thickness,
      color,
      opacity,
      lineCap: LineCapStyle.Round,
    });
    pdfPage.drawLine({
      start: { x: tipX, y: tipY },
      end: {
        x: tipX - Math.cos(ang + spread) * headLen,
        y: tipY - Math.sin(ang + spread) * headLen,
      },
      thickness,
      color,
      opacity,
      lineCap: LineCapStyle.Round,
    });
  };

  const drawElementOnPdfPage = async (
    pdfPage: import("pdf-lib").PDFPage,
    el: ExcalidrawElement,
    originX: number,
    originY: number,
    pageHeightPx: number,
    scale = 1
  ) => {
    const s = PX_TO_PT * scale;
    const hPt = pageHeightPx * PX_TO_PT * scale;
    const toX = (sx: number) => (sx - originX) * s;
    const toY = (sy: number) => hPt - (sy - originY) * s;
    const opacity = (el.opacity ?? 100) / 100;
    const strokeCol = toPdfColor(el.strokeColor);
    const fillCol = toPdfColor(el.backgroundColor);
    const thickness = Math.max(0.5, (el.strokeWidth || 1) * s);
    const center = { x: el.x + el.width / 2, y: el.y + el.height / 2 };

    if (el.type === "freedraw" || el.type === "line" || el.type === "arrow") {
      const linOrFree = el as ExcalidrawFreeDrawElement | ExcalidrawLinearElement;
      const pts = linOrFree.points;
      if (pts.length < 2) return;

      const worldPts = pts.map((p) =>
        rotateScenePt(el.x + p[0], el.y + p[1], center.x, center.y, el.angle || 0)
      );

      const custom = parseCustomData(el.customData);
      if (custom?.kind === "fill-region" && fillCol) {
        const d =
          worldPts
            .map((p, i) => {
              const px = toX(p.x);
              const py = (p.y - originY) * s;
              return `${i === 0 ? "M" : "L"} ${px.toFixed(2)} ${py.toFixed(2)}`;
            })
            .join(" ") + " Z";
        pdfPage.drawSvgPath(d, {
          x: 0,
          y: hPt,
          color: fillCol,
          opacity,
          borderWidth: 0,
        });
        return;
      }

      if (strokeCol) {
        const pressures =
          el.type === "freedraw" ? (el as ExcalidrawFreeDrawElement).pressures : null;
        const hasVariedPressures =
          pressures &&
          pressures.length === worldPts.length &&
          opacity >= 0.98 &&
          pressures.some((p) => Math.abs(p - pressures[0]) > 0.05);

        // Unified translucent SVG path prevents double-darkening at bends for highlighters/polylines
        if (!hasVariedPressures && el.strokeStyle === "solid") {
          const d = worldPts
            .map(
              (p, i) =>
                `${i === 0 ? "M" : "L"} ${toX(p.x).toFixed(2)} ${(
                  (p.y - originY) *
                  s
                ).toFixed(2)}`
            )
            .join(" ");
          pdfPage.drawSvgPath(d, {
            x: 0,
            y: hPt,
            borderColor: strokeCol,
            borderWidth: thickness,
            borderOpacity: opacity,
            borderLineCap: LineCapStyle.Round,
          });
        } else {
          const dashArray =
            el.strokeStyle === "dashed"
              ? [6 * s, 4 * s]
              : el.strokeStyle === "dotted"
              ? [2 * s, 3 * s]
              : undefined;

          for (let i = 0; i < worldPts.length - 1; i++) {
            const ax = toX(worldPts[i].x);
            const ay = toY(worldPts[i].y);
            const bx = toX(worldPts[i + 1].x);
            const by = toY(worldPts[i + 1].y);

            let segWidth = thickness;
            if (hasVariedPressures && pressures) {
              const avgP = (pressures[i] + pressures[i + 1]) / 2;
              segWidth = Math.max(0.4, thickness * (0.4 + 1.15 * avgP));
            }

            pdfPage.drawLine({
              start: { x: ax, y: ay },
              end: { x: bx, y: by },
              thickness: segWidth,
              color: strokeCol,
              opacity,
              lineCap: LineCapStyle.Round,
              dashArray,
            });
          }
        }

        if (el.type === "arrow" && worldPts.length >= 2) {
          const lin = el as ExcalidrawLinearElement;
          const headLen = Math.max(6, thickness * 4);
          if (lin.endArrowhead) {
            const pPrev = worldPts[worldPts.length - 2];
            const pTip = worldPts[worldPts.length - 1];
            drawArrowheadPdf(
              pdfPage,
              toX(pTip.x),
              toY(pTip.y),
              toX(pPrev.x),
              toY(pPrev.y),
              headLen,
              thickness,
              strokeCol,
              opacity
            );
          }
          if (lin.startArrowhead) {
            const pNext = worldPts[1];
            const pTip = worldPts[0];
            drawArrowheadPdf(
              pdfPage,
              toX(pTip.x),
              toY(pTip.y),
              toX(pNext.x),
              toY(pNext.y),
              headLen,
              thickness,
              strokeCol,
              opacity
            );
          }
        }
      }
      void LineJoinStyle;
      return;
    }

    if (el.type === "rectangle") {
      const wPt = el.width * s;
      const hRectPt = el.height * s;
      const rot = computeCenterRotatedPdfOrigin(
        toX(center.x),
        toY(center.y),
        wPt,
        hRectPt,
        el.angle || 0
      );
      pdfPage.drawRectangle({
        x: rot.x,
        y: rot.y,
        width: wPt,
        height: hRectPt,
        borderColor: strokeCol,
        borderWidth: strokeCol ? thickness : 0,
        color: fillCol,
        opacity,
        rotate: el.angle ? radians(rot.pdfAngleRad) : undefined,
      });
      return;
    }

    if (el.type === "diamond") {
      const pts = [
        rotateScenePt(el.x + el.width / 2, el.y, center.x, center.y, el.angle || 0),
        rotateScenePt(el.x + el.width, el.y + el.height / 2, center.x, center.y, el.angle || 0),
        rotateScenePt(el.x + el.width / 2, el.y + el.height, center.x, center.y, el.angle || 0),
        rotateScenePt(el.x, el.y + el.height / 2, center.x, center.y, el.angle || 0),
      ];
      const d =
        pts
          .map(
            (p, i) =>
              `${i === 0 ? "M" : "L"} ${toX(p.x).toFixed(2)} ${(
                (p.y - originY) *
                s
              ).toFixed(2)}`
          )
          .join(" ") + " Z";
      pdfPage.drawSvgPath(d, {
        x: 0,
        y: hPt,
        color: fillCol,
        opacity,
        borderColor: strokeCol,
        borderWidth: strokeCol ? thickness : 0,
        borderOpacity: opacity,
      });
      return;
    }

    if (el.type === "ellipse") {
      if (!el.angle) {
        pdfPage.drawEllipse({
          x: toX(center.x),
          y: toY(center.y),
          xScale: (el.width / 2) * s,
          yScale: (el.height / 2) * s,
          borderColor: strokeCol,
          borderWidth: strokeCol ? thickness : 0,
          color: fillCol,
          opacity,
        });
      } else {
        const steps = 36;
        const rx = el.width / 2;
        const ry = el.height / 2;
        const dParts: string[] = [];
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          const p = rotateScenePt(
            center.x + Math.cos(a) * rx,
            center.y + Math.sin(a) * ry,
            center.x,
            center.y,
            el.angle
          );
          dParts.push(
            `${i === 0 ? "M" : "L"} ${toX(p.x).toFixed(2)} ${(
              (p.y - originY) *
              s
            ).toFixed(2)}`
          );
        }
        pdfPage.drawSvgPath(dParts.join(" ") + " Z", {
          x: 0,
          y: hPt,
          color: fillCol,
          opacity,
          borderColor: strokeCol,
          borderWidth: strokeCol ? thickness : 0,
          borderOpacity: opacity,
        });
      }
      return;
    }

    if (el.type === "text") {
      const txt = el as ExcalidrawTextElement;
      const font =
        txt.fontFamily === 3
          ? courier
          : txt.fontFamily === 9
          ? times
          : txt.fontFamily === 5
          ? helveticaOblique
          : helvetica;
      const fontSizePt = Math.max(6, txt.fontSize * s);
      const lines = txt.text.split("\n");
      const col = strokeCol ?? rgb(0.9, 0.9, 0.95);
      const rot = computeCenterRotatedPdfOrigin(
        toX(center.x),
        toY(center.y),
        el.width * s,
        el.height * s,
        txt.angle || 0
      );
      const lineStepPt = txt.fontSize * 1.25 * s;
      const c = Math.cos(rot.pdfAngleRad);
      const sn = Math.sin(rot.pdfAngleRad);

      lines.forEach((line, i) => {
        if (!line) return;
        const localY = el.height * s - txt.fontSize * s * 0.9 - i * lineStepPt;
        const x = rot.x - localY * sn;
        const y = rot.y + localY * c;
        pdfPage.drawText(line, {
          x,
          y,
          size: fontSizePt,
          font,
          color: col,
          opacity,
          rotate: txt.angle ? radians(rot.pdfAngleRad) : undefined,
        });
      });
      return;
    }

    if (el.type === "image") {
      const imgEl = el as ExcalidrawImageElement;
      const fileData = imgEl.fileId ? files[imgEl.fileId] : null;
      if (!fileData?.dataURL) return;
      try {
        const wPt = el.width * s;
        const hImgPt = el.height * s;
        const rot = computeCenterRotatedPdfOrigin(
          toX(center.x),
          toY(center.y),
          wPt,
          hImgPt,
          el.angle || 0
        );
        const safeImg = await dataUrlToSafeRasterBytes(fileData.dataURL);
        if (!safeImg) return;

        const embedded =
          safeImg.kind === "jpeg"
            ? await pdfDoc.embedJpg(safeImg.bytes)
            : await pdfDoc.embedPng(safeImg.bytes);

        pdfPage.drawImage(embedded, {
          x: rot.x,
          y: rot.y,
          width: wPt,
          height: hImgPt,
          opacity,
          rotate: el.angle ? radians(rot.pdfAngleRad) : undefined,
        });
      } catch {
        // Skip unembeddable image gracefully
      }
    }
  };

  if (pageConfig.mode === "page") {
    const frames = new Map<number, ExcalidrawElement>();
    for (const el of elements) {
      if (el.isDeleted) continue;
      const c = parseCustomData(el.customData);
      if (c?.kind === "page-frame") {
        frames.set(c.pageIndex, el);
      }
    }

    for (let i = 0; i < pageConfig.pageCount; i++) {
      const bounds = getPageBounds(i, pageConfig.pageWidthPx, pageConfig.pageHeightPx);
      const frame = frames.get(i);
      const frameData = frame ? parseCustomData(frame.customData) : null;

      let pdfPage: import("pdf-lib").PDFPage | null = null;
      let pageScaleX = 1;
      let pageScaleY = 1;

      if (
        frameData?.kind === "page-frame" &&
        frameData.templateAssetPath &&
        frameData.templateAssetPath.toLowerCase().endsWith(".pdf")
      ) {
        let srcDoc = sourcePdfCache.get(frameData.templateAssetPath);
        if (!srcDoc) {
          const bytes = await assetManager.readVaultBinary(frameData.templateAssetPath);
          if (bytes) {
            srcDoc = await PDFDocument.load(bytes);
            sourcePdfCache.set(frameData.templateAssetPath, srcDoc);
          }
        }
        if (srcDoc) {
          const srcIdx = Math.max(
            0,
            Math.min(srcDoc.getPageCount() - 1, (frameData.templatePage ?? 1) - 1)
          );
          const [copied] = await pdfDoc.copyPages(srcDoc, [srcIdx]);
          pdfPage = pdfDoc.addPage(copied);
          const sz = pdfPage.getSize();
          pageScaleX = sz.width / (pageConfig.pageWidthPx * PX_TO_PT);
          pageScaleY = sz.height / (pageConfig.pageHeightPx * PX_TO_PT);
        }
      }

      if (!pdfPage) {
        pdfPage = pdfDoc.addPage([
          pageConfig.pageWidthPx * PX_TO_PT,
          pageConfig.pageHeightPx * PX_TO_PT,
        ]);
        const themeToDraw =
          (frameData?.kind === "page-frame"
            ? (frameData.paperTheme as PaperTheme)
            : pageConfig.paperTheme) || "dark";
        drawPaperVectorBackground(
          pdfPage,
          themeToDraw,
          pageConfig.pageWidthPx,
          pageConfig.pageHeightPx
        );
      }

      const scale = Math.min(pageScaleX, pageScaleY);
      const pageContent = elements.filter((el) => {
        if (el.isDeleted) return false;
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") return false;
        return isElementOnPage(el, i, pageConfig.pageWidthPx, pageConfig.pageHeightPx);
      });

      for (const el of pageContent) {
        await drawElementOnPdfPage(
          pdfPage,
          el,
          bounds.x,
          bounds.y,
          pageConfig.pageHeightPx,
          scale
        );
      }
    }
  } else {
    const activeEls = elements.filter((e) => !e.isDeleted);
    let minX = 0;
    let minY = 0;
    let widthPx = 794;
    let heightPx = 1123;

    if (activeEls.length > 0) {
      let [bx1, by1, bx2, by2] = getCommonBounds(
        activeEls as Parameters<typeof getCommonBounds>[0]
      );
      if (
        !Number.isFinite(bx1) ||
        !Number.isFinite(by1) ||
        !Number.isFinite(bx2) ||
        !Number.isFinite(by2)
      ) {
        bx1 = Infinity;
        by1 = Infinity;
        bx2 = -Infinity;
        by2 = -Infinity;
        for (const el of activeEls) {
          if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) continue;
          const w = Number.isFinite(el.width) ? el.width : 0;
          const h = Number.isFinite(el.height) ? el.height : 0;
          bx1 = Math.min(bx1, el.x);
          by1 = Math.min(by1, el.y);
          bx2 = Math.max(bx2, el.x + w);
          by2 = Math.max(by2, el.y + h);
        }
      }
      if (Number.isFinite(bx1) && Number.isFinite(by1) && Number.isFinite(bx2) && Number.isFinite(by2)) {
        const pad = 40;
        minX = bx1 - pad;
        minY = by1 - pad;
        widthPx = Math.max(200, bx2 - bx1 + pad * 2);
        heightPx = Math.max(200, by2 - by1 + pad * 2);
      }
    }

    const pdfPage = pdfDoc.addPage([widthPx * PX_TO_PT, heightPx * PX_TO_PT]);
    const bgCol = toPdfColor(backgroundColor) ?? rgb(0.05, 0.07, 0.13);
    pdfPage.drawRectangle({
      x: 0,
      y: 0,
      width: widthPx * PX_TO_PT,
      height: heightPx * PX_TO_PT,
      color: bgCol,
    });

    for (const el of activeEls) {
      await drawElementOnPdfPage(pdfPage, el, minX, minY, heightPx, 1);
    }
  }

  return await pdfDoc.save();
}
