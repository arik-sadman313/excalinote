import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  BinaryFileData,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { TFile } from "obsidian";
import type { LocalAssetLoader } from "../core/assetLoader";
import type { VaultAssetManager } from "../core/assetManager";
import { parseCustomData } from "../core/customData";
import type { ExcaliNoteDocument, ExcaliNotePageConfig } from "../core/fileFormat";
import { exportSceneToPdfBytes } from "../export/pdfExporter";
import {
  LazyPdfDeckManager,
  PAGE_GAP_PX,
  createPageFrameElement,
  findPageIndexAtPoint,
  getPageBounds,
  syncPaperFrames,
} from "../tools/pageManager";
import type { ViewportStore } from "./useViewportStore";

export function computeFitPageTransform(
  pageIndex: number,
  pageConfig: ExcaliNotePageConfig,
  stageWidth: number,
  stageHeight: number,
  focusSceneY?: number
): { zoom: number; scrollX: number; scrollY: number } {
  const clamped = Math.max(0, Math.min(pageConfig.pageCount - 1, pageIndex));
  const bounds = getPageBounds(clamped, pageConfig.pageWidthPx, pageConfig.pageHeightPx);
  const padX = Math.min(20, Math.max(8, stageWidth * 0.02));
  const padTop = 12;
  const padBottom = 52;
  const availW = Math.max(160, stageWidth - padX * 2);
  const availH = Math.max(160, stageHeight - padTop - padBottom);
  const fitWidthZoom = availW / pageConfig.pageWidthPx;
  const fitHeightZoom = availH / pageConfig.pageHeightPx;

  // For portrait pages on wide/landscape tablets & desktops, fit full page width so the page
  // fills the screen legibly instead of shrinking down into a tiny ~44% miniature strip.
  // For landscape pages / slides, fit both dimensions so the whole slide is visible.
  const isLandscapePage = pageConfig.pageWidthPx > pageConfig.pageHeightPx;
  const rawZoom = isLandscapePage
    ? Math.min(fitWidthZoom, fitHeightZoom)
    : fitWidthZoom;
  const fitZoom = Math.max(0.2, Math.min(1.6, rawZoom));

  const scrollX = (stageWidth / fitZoom - pageConfig.pageWidthPx) / 2;
  const renderedHeight = pageConfig.pageHeightPx * fitZoom;

  let scrollY: number;
  if (renderedHeight <= availH) {
    const centerViewportY = padTop + availH / 2;
    scrollY = centerViewportY / fitZoom - (bounds.y + pageConfig.pageHeightPx / 2);
  } else {
    const topAlignedScrollY = -bounds.y + padTop / fitZoom;
    const bottomAlignedScrollY =
      (stageHeight - padBottom) / fitZoom - (bounds.y + pageConfig.pageHeightPx);
    if (typeof focusSceneY === "number" && Number.isFinite(focusSceneY)) {
      const targetScrollY = (stageHeight * 0.45) / fitZoom - focusSceneY;
      scrollY = Math.max(
        bottomAlignedScrollY,
        Math.min(topAlignedScrollY, targetScrollY)
      );
    } else {
      scrollY = topAlignedScrollY;
    }
  }
  return { zoom: fitZoom, scrollX, scrollY };
}

export interface UsePageDeckOptions {
  apiRef: React.MutableRefObject<ExcalidrawImperativeAPI | null>;
  stageRef?: React.RefObject<HTMLDivElement>;
  assetLoader: LocalAssetLoader;
  assetManager: VaultAssetManager;
  notePath?: string;
  pageConfig: ExcaliNotePageConfig;
  setPageConfig: React.Dispatch<React.SetStateAction<ExcaliNotePageConfig>>;
  pageConfigRef: React.MutableRefObject<ExcaliNotePageConfig>;
  docMetaRef: React.MutableRefObject<ExcaliNoteDocument["metadata"]>;
  setDocMeta: React.Dispatch<React.SetStateAction<ExcaliNoteDocument["metadata"]>>;
  isDarkTheme: boolean;
  viewportStore: ViewportStore;
  showToast: (msg: string, durationMs?: number) => void;
}

export function usePageDeck({
  apiRef,
  stageRef,
  assetLoader,
  assetManager,
  notePath,
  pageConfig,
  setPageConfig,
  pageConfigRef,
  docMetaRef,
  setDocMeta,
  isDarkTheme,
  viewportStore,
  showToast,
}: UsePageDeckOptions) {
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const currentPageIndexRef = useRef(0);
  currentPageIndexRef.current = currentPageIndex;

  const isDarkThemeRef = useRef(isDarkTheme);
  isDarkThemeRef.current = isDarkTheme;

  const pdfDeckManager = useMemo(
    () => new LazyPdfDeckManager(assetLoader, assetManager),
    [assetLoader, assetManager]
  );

  useEffect(() => {
    return () => {
      void pdfDeckManager.dispose();
    };
  }, [pdfDeckManager]);

  // Track visible page index silently via viewportStore without forcing ExcaliNoteShell pan/zoom re-renders
  useEffect(() => {
    const updateActivePage = () => {
      const cfg = pageConfigRef.current;
      if (cfg.mode !== "page") return;
      const vp = viewportStore.getSnapshot();
      const stride = cfg.pageHeightPx + PAGE_GAP_PX;
      const centerSceneY =
        (typeof window !== "undefined" ? window.innerHeight * 0.4 : 300) /
          Math.max(0.1, vp.zoom) -
        vp.scrollY;
      const nextIdx = Math.max(
        0,
        Math.min(cfg.pageCount - 1, Math.floor(Math.max(0, centerSceneY) / stride))
      );
      if (nextIdx !== currentPageIndexRef.current) {
        currentPageIndexRef.current = nextIdx;
        setCurrentPageIndex(nextIdx);
      }
      const api = apiRef.current;
      if (api) {
        void pdfDeckManager
          .ensureVisibleWindowHydrated(nextIdx, api.getSceneElements(), api)
          .catch((err) => {
            showToast(err instanceof Error ? err.message : "Failed to render PDF page", 3500);
          });
      }
    };

    const unsub = viewportStore.subscribe(updateActivePage);
    return unsub;
  }, [apiRef, pageConfigRef, pdfDeckManager, showToast, viewportStore]);

  const handleJumpToPage = useCallback(
    (index: number) => {
      const api = apiRef.current;
      const cfg = pageConfigRef.current;
      if (!api || cfg.mode !== "page") return;
      const clamped = Math.max(0, Math.min(cfg.pageCount - 1, index));
      const bounds = getPageBounds(clamped, cfg.pageWidthPx, cfg.pageHeightPx);
      const vp = api.getAppState();
      const zoom = vp.zoom.value || 1;
      const stageWidth =
        stageRef?.current?.clientWidth ||
        vp.width ||
        (typeof window !== "undefined" ? window.innerWidth : cfg.pageWidthPx + 80);
      const scrollX = (stageWidth / zoom - cfg.pageWidthPx) / 2;
      const scrollY = -bounds.y + 32 / zoom;
      api.updateScene({
        appState: { scrollX, scrollY },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      setCurrentPageIndex(clamped);
      void pdfDeckManager
        .ensureVisibleWindowHydrated(clamped, api.getSceneElements(), api)
        .catch(() => {});
    },
    [apiRef, pageConfigRef, pdfDeckManager, stageRef]
  );

  const handleFitPageToScreen = useCallback(
    (index = currentPageIndexRef.current, focusSceneY?: number) => {
      const api = apiRef.current;
      const cfg = pageConfigRef.current;
      if (!api || cfg.mode !== "page") return false;
      const clamped = Math.max(0, Math.min(cfg.pageCount - 1, index));
      const st = api.getAppState();
      const stageRect = stageRef?.current?.getBoundingClientRect();
      const stageW =
        (stageRect && stageRect.width > 0 ? stageRect.width : 0) ||
        stageRef?.current?.clientWidth ||
        st.width ||
        (typeof window !== "undefined" ? window.innerWidth : 900);
      const stageH =
        (stageRect && stageRect.height > 0 ? stageRect.height : 0) ||
        stageRef?.current?.clientHeight ||
        st.height ||
        (typeof window !== "undefined" ? window.innerHeight : 700);
      const fit = computeFitPageTransform(clamped, cfg, stageW, stageH, focusSceneY);
      api.updateScene({
        appState: {
          zoom: { value: fit.zoom as never },
          scrollX: fit.scrollX,
          scrollY: fit.scrollY,
          selectedElementIds: {},
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      setCurrentPageIndex(clamped);
      void pdfDeckManager
        .ensureVisibleWindowHydrated(clamped, api.getSceneElements(), api)
        .catch(() => {});
      return true;
    },
    [apiRef, pageConfigRef, pdfDeckManager, stageRef]
  );

  const handleFitPageAtClientPoint = useCallback(
    (clientX: number, clientY: number): boolean => {
      const api = apiRef.current;
      const cfg = pageConfigRef.current;
      if (!api || cfg.mode !== "page") return false;
      const rect = stageRef?.current?.getBoundingClientRect();
      const st = api.getAppState();
      const zoom = st.zoom?.value || 1;
      const localX = rect ? clientX - rect.left : clientX - (st.offsetLeft || 0);
      const localY = rect ? clientY - rect.top : clientY - (st.offsetTop || 0);
      const sceneX = localX / zoom - st.scrollX;
      const sceneY = localY / zoom - st.scrollY;
      const pageIdx = findPageIndexAtPoint(sceneX, sceneY, cfg, 6);
      if (pageIdx < 0) return false;
      return handleFitPageToScreen(pageIdx, sceneY);
    },
    [apiRef, handleFitPageToScreen, pageConfigRef, stageRef]
  );

  const handleAddPage = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    const cur = pageConfigRef.current;
    const newIndex = cur.pageCount;
    const nextCfg: ExcaliNotePageConfig = {
      ...cur,
      mode: "page",
      pageCount: cur.pageCount + 1,
    };

    let updatedEls = syncPaperFrames(
      api.getSceneElementsIncludingDeleted(),
      nextCfg,
      api,
      isDarkThemeRef.current
    );

    if (cur.templateAssetPath) {
      const bounds = getPageBounds(newIndex, cur.pageWidthPx, cur.pageHeightPx);
      if (cur.templateAssetPath.toLowerCase().endsWith(".pdf")) {
        const rendered = await pdfDeckManager.renderPdfPageToDataUrl(
          cur.templateAssetPath,
          1,
          cur.pageWidthPx
        );
        if (rendered) {
          const fId = `tmpl_${Date.now().toString(36)}_${newIndex}` as BinaryFileData["id"];
          api.addFiles([
            {
              id: fId,
              mimeType: "image/jpeg",
              dataURL: rendered.dataURL,
              created: Date.now(),
            },
          ]);
          const frame = createPageFrameElement(
            newIndex,
            bounds.width,
            bounds.height,
            cur.paperTheme,
            fId,
            cur.templateAssetPath,
            1
          );
          updatedEls = updatedEls.map((el) => {
            const c = parseCustomData(el.customData);
            return c?.kind === "page-frame" && c.pageIndex === newIndex ? frame : el;
          });
        }
      } else {
        const fId = `img_tmpl_${cur.templateAssetPath.replace(/[^a-zA-Z0-9]/g, "_")}` as BinaryFileData["id"];
        const hydrated = await assetManager.hydrateBinaryFiles({
          [fId]: {
            id: fId,
            mimeType: "",
            created: Date.now(),
            vaultPath: cur.templateAssetPath,
          },
        });
        const loaded = hydrated[fId];
        if (loaded) {
          api.addFiles([loaded]);
          const frame = createPageFrameElement(
            newIndex,
            bounds.width,
            bounds.height,
            cur.paperTheme,
            loaded.id,
            cur.templateAssetPath
          );
          updatedEls = updatedEls.map((el) => {
            const c = parseCustomData(el.customData);
            return c?.kind === "page-frame" && c.pageIndex === newIndex ? frame : el;
          });
        }
      }
    }

    setPageConfig(nextCfg);
    api.updateScene({
      elements: updatedEls,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    handleJumpToPage(newIndex);
  }, [
    apiRef,
    assetManager,
    handleJumpToPage,
    pageConfigRef,
    pdfDeckManager,
    setPageConfig,
  ]);

  const handleDuplicatePage = useCallback(
    (pageIndex: number) => {
      const api = apiRef.current;
      if (!api) return;
      const cur = pageConfigRef.current;
      const stride = cur.pageHeightPx + PAGE_GAP_PX;
      const els = api.getSceneElementsIncludingDeleted();
      const b = getPageBounds(pageIndex, cur.pageWidthPx, cur.pageHeightPx);

      const shifted: ExcalidrawElement[] = [];
      const clones: ExcalidrawElement[] = [];

      for (const el of els) {
        if (el.isDeleted) continue;
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === pageIndex) {
            const nextB = getPageBounds(pageIndex + 1, cur.pageWidthPx, cur.pageHeightPx);
            clones.push({
              ...el,
              id: `frame_dup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              y: nextB.y,
              customData: { ...c, pageIndex: pageIndex + 1 },
            });
            shifted.push(el);
          } else if (c.pageIndex > pageIndex) {
            shifted.push({
              ...el,
              y: el.y + stride,
              customData: { ...c, pageIndex: c.pageIndex + 1 },
            });
          } else {
            shifted.push(el);
          }
          continue;
        }

        const elCy = el.y + el.height / 2;
        if (elCy >= b.y && elCy <= b.y + b.height) {
          shifted.push(el);
          clones.push({
            ...el,
            id: `dup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            y: el.y + stride,
            seed: Math.floor(Math.random() * 2147483647),
            versionNonce: Math.floor(Math.random() * 2147483647),
          });
        } else if (elCy > b.y + b.height) {
          shifted.push({ ...el, y: el.y + stride });
        } else {
          shifted.push(el);
        }
      }

      const nextCfg: ExcaliNotePageConfig = { ...cur, pageCount: cur.pageCount + 1 };
      setPageConfig(nextCfg);
      api.updateScene({
        elements: [...shifted, ...clones],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      handleJumpToPage(pageIndex + 1);
    },
    [apiRef, handleJumpToPage, pageConfigRef, setPageConfig]
  );

  const handleDeletePage = useCallback(
    (pageIndex: number) => {
      const api = apiRef.current;
      if (!api) return;
      const cur = pageConfigRef.current;
      if (cur.pageCount <= 1) {
        showToast("At least one page is required", 1600);
        return;
      }
      const stride = cur.pageHeightPx + PAGE_GAP_PX;
      const b = getPageBounds(pageIndex, cur.pageWidthPx, cur.pageHeightPx);
      const nextEls: ExcalidrawElement[] = [];

      for (const el of api.getSceneElementsIncludingDeleted()) {
        if (el.isDeleted) continue;
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === pageIndex) continue;
          if (c.pageIndex > pageIndex) {
            nextEls.push({
              ...el,
              y: el.y - stride,
              customData: { ...c, pageIndex: c.pageIndex - 1 },
            });
          } else {
            nextEls.push(el);
          }
          continue;
        }
        const elCy = el.y + el.height / 2;
        if (elCy >= b.y && elCy <= b.y + b.height) continue;
        if (elCy > b.y + b.height) {
          nextEls.push({ ...el, y: el.y - stride });
        } else {
          nextEls.push(el);
        }
      }

      const nextCfg: ExcaliNotePageConfig = { ...cur, pageCount: cur.pageCount - 1 };
      setPageConfig(nextCfg);
      api.updateScene({
        elements: nextEls,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      handleJumpToPage(Math.min(pageIndex, nextCfg.pageCount - 1));
    },
    [apiRef, handleJumpToPage, pageConfigRef, setPageConfig, showToast]
  );

  const handleMovePage = useCallback(
    (fromIndex: number, toIndex: number) => {
      const api = apiRef.current;
      if (!api || fromIndex === toIndex) return;
      const cur = pageConfigRef.current;
      if (toIndex < 0 || toIndex >= cur.pageCount) return;

      const stride = cur.pageHeightPx + PAGE_GAP_PX;
      const fromB = getPageBounds(fromIndex, cur.pageWidthPx, cur.pageHeightPx);
      const toB = getPageBounds(toIndex, cur.pageWidthPx, cur.pageHeightPx);

      const nextEls = api.getSceneElementsIncludingDeleted().map((el) => {
        if (el.isDeleted) return el;
        const c = parseCustomData(el.customData);
        if (c?.kind === "page-frame") {
          if (c.pageIndex === fromIndex) {
            return {
              ...el,
              y: toIndex * stride,
              customData: { ...c, pageIndex: toIndex },
            };
          }
          if (c.pageIndex === toIndex) {
            return {
              ...el,
              y: fromIndex * stride,
              customData: { ...c, pageIndex: fromIndex },
            };
          }
          return el;
        }
        const cy = el.y + el.height / 2;
        if (cy >= fromB.y && cy <= fromB.y + fromB.height) {
          return { ...el, y: el.y + (toIndex - fromIndex) * stride };
        }
        if (cy >= toB.y && cy <= toB.y + toB.height) {
          return { ...el, y: el.y + (fromIndex - toIndex) * stride };
        }
        return el;
      });

      api.updateScene({
        elements: nextEls,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      handleJumpToPage(toIndex);
    },
    [apiRef, handleJumpToPage, pageConfigRef]
  );

  const handleChooseTemplateFile = useCallback(
    async (file: File): Promise<string | null> => {
      const buf = new Uint8Array(await file.arrayBuffer());
      const saved = await assetManager.storeAttachmentBytes(
        buf,
        file.type || "application/octet-stream",
        notePath ?? "template.excalinote.md",
        file.name.replace(/\.[^.]+$/, "")
      );
      showToast(`Template attached: ${file.name}`, 1800);
      return saved.vaultPath;
    },
    [assetManager, notePath, showToast]
  );

  const handleApplyPageSettings = useCallback(
    async (next: {
      title: string;
      pageConfig: ExcaliNotePageConfig;
    }) => {
      setDocMeta((m) => ({
        ...m,
        title: next.title || m.title,
      }));
      const nextCfg: ExcaliNotePageConfig = {
        ...pageConfigRef.current,
        ...next.pageConfig,
        pageCount:
          next.pageConfig.mode === "page"
            ? Math.max(1, next.pageConfig.pageCount || pageConfigRef.current.pageCount)
            : 1,
      };
      setPageConfig(nextCfg);

      const api = apiRef.current;
      if (api) {
        const synced = syncPaperFrames(
          api.getSceneElementsIncludingDeleted(),
          nextCfg,
          api,
          isDarkThemeRef.current
        );
        api.updateScene({
          elements: synced,
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        if (nextCfg.mode === "page") {
          handleJumpToPage(0);
        }
      }
      showToast("Page settings updated", 1500);
    },
    [apiRef, handleJumpToPage, pageConfigRef, setDocMeta, setPageConfig, showToast]
  );

  const handleOpenPdfPicked = useCallback(
    async (file: File) => {
      const api = apiRef.current;
      if (!api) return;
      try {
        showToast(`Importing PDF: ${file.name}...`, 2200);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const saved = await assetManager.storeAttachmentBytes(
          bytes,
          "application/pdf",
          notePath ?? `${docMetaRef.current.title}.excalinote.md`,
          file.name.replace(/\.pdf$/i, "")
        );
        const vaultPath = saved.vaultPath;
        const doc = await pdfDeckManager.openPdfFromVault(vaultPath);
        if (!doc) {
          showToast("Failed to load PDF", 2500);
          return;
        }
        const numPages = doc.numPages;
        const firstRendered = await pdfDeckManager.renderPdfPageToDataUrl(
          vaultPath,
          1,
          820
        );
        const w = firstRendered?.width || 794;
        const h = firstRendered?.height || 1123;

        const pdfPaperTheme = isDarkThemeRef.current ? "dark" : "light";
        const nextCfg: ExcaliNotePageConfig = {
          mode: "page",
          pageSize: "custom",
          pageWidthPx: w,
          pageHeightPx: h,
          paperTheme: pdfPaperTheme,
          pageCount: numPages,
          templateAssetPath: vaultPath,
        };
        setPageConfig(nextCfg);
        setDocMeta((m) => ({ ...m, title: file.name.replace(/\.pdf$/i, "") }));

        const nonFrame = api.getSceneElementsIncludingDeleted().filter((el) => {
          const c = parseCustomData(el.customData);
          return c?.kind !== "page-frame";
        });
        const frames: ExcalidrawElement[] = [];
        for (let i = 0; i < numPages; i++) {
          const fId = `pdfpage_${Date.now().toString(36)}_${i}` as BinaryFileData["id"];
          frames.push(
            createPageFrameElement(i, w, h, pdfPaperTheme, fId, vaultPath, i + 1)
          );
        }

        api.updateScene({
          elements: [...frames, ...nonFrame],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });

        await pdfDeckManager.ensureVisibleWindowHydrated(
          0,
          api.getSceneElements(),
          api
        );
        handleJumpToPage(0);
        showToast(`Loaded PDF deck (${numPages} pages)`, 2200);
      } catch (err) {
        showToast(
          `PDF import error: ${err instanceof Error ? err.message : String(err)}`,
          4000
        );
      }
    },
    [
      apiRef,
      assetManager,
      handleJumpToPage,
      notePath,
      pdfDeckManager,
      setDocMeta,
      setPageConfig,
      showToast,
    ]
  );

  const handleExportPdf = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      showToast("Generating PDF...", 2200);
      const st = api.getAppState();
      const bytes = await exportSceneToPdfBytes({
        elements: api.getSceneElements(),
        files: api.getFiles(),
        pageConfig: pageConfigRef.current,
        backgroundColor: st.viewBackgroundColor,
        assetManager,
      });
      const baseName =
        (docMetaRef.current.title || "ExcaliNote").replace(/[^\w\- ]+/g, "_") +
        ".pdf";
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = baseName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Exported ${baseName}`, 2200);
    } catch (err) {
      showToast(
        `PDF export failed: ${err instanceof Error ? err.message : String(err)}`,
        3200
      );
    }
  }, [apiRef, assetManager, docMetaRef, pageConfigRef, showToast]);

  return {
    pageConfig,
    currentPageIndex,
    pdfDeckManager,
    handleJumpToPage,
    handleFitPageToScreen,
    handleFitPageAtClientPoint,
    handleAddPage,
    handleDuplicatePage,
    handleDeletePage,
    handleMovePage,
    handleChooseTemplateFile,
    handleApplyPageSettings,
    handleOpenPdfPicked,
    handleExportPdf,
  };
}
