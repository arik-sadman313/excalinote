import { normalizePath, TFile, type App } from "obsidian";
import type { BinaryFileData, BinaryFiles, DataURL } from "@excalidraw/excalidraw/types";
import type { FileId } from "@excalidraw/excalidraw/element/types";
import type { ExcaliNoteFileRef } from "./fileFormat";

interface CacheEntry {
  key: string;
  data: BinaryFileData;
  approxBytes: number;
}

const MAX_CACHE_ENTRIES = 64;
const MAX_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB bounded LRU for mobile safety

function fnv1aHex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function uint8ToDataURL(bytes: Uint8Array, mimeType: string): DataURL {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return `data:${mimeType};base64,${btoa(binary)}` as DataURL;
}

function dataURLToUint8(dataURL: string): Uint8Array {
  const commaIdx = dataURL.indexOf(",");
  if (commaIdx < 0) return new Uint8Array(0);
  const b64 = dataURL.slice(commaIdx + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  pdf: "application/pdf",
};

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "application/pdf": "pdf",
};

export class VaultAssetManager {
  private app: App;
  private attachmentsOverride: string;
  private cache: Map<string, CacheEntry> = new Map();
  private totalBytes = 0;
  private fileIdToVaultPath: Map<string, string> = new Map();

  constructor(app: App, attachmentsOverride = "") {
    this.app = app;
    this.attachmentsOverride = attachmentsOverride;
  }

  setAttachmentsFolder(folder: string): void {
    this.attachmentsOverride = folder.trim();
  }

  getVaultPathForFileId(fileId: string): string | undefined {
    return this.fileIdToVaultPath.get(fileId);
  }

  registerFileVaultPath(fileId: string, vaultPath: string): void {
    this.fileIdToVaultPath.set(fileId, normalizePath(vaultPath));
  }

  private async ensureFolderExists(folderPath: string): Promise<void> {
    const clean = normalizePath(folderPath);
    if (!clean || clean === "/") return;
    const parts = clean.split("/");
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!(await this.app.vault.adapter.exists(cur))) {
        await this.app.vault.createFolder(cur).catch(() => {});
      }
    }
  }

  private async resolveAttachmentPath(
    filename: string,
    sourceNotePath: string
  ): Promise<string> {
    if (this.attachmentsOverride) {
      await this.ensureFolderExists(this.attachmentsOverride);
      return normalizePath(`${this.attachmentsOverride}/${filename}`);
    }
    const available = await this.app.fileManager.getAvailablePathForAttachment(
      filename,
      sourceNotePath
    );
    const dir = available.includes("/")
      ? available.slice(0, available.lastIndexOf("/"))
      : "";
    if (dir) {
      await this.ensureFolderExists(dir);
    }
    return normalizePath(available);
  }

  /**
   * Store binary bytes in the vault attachments folder, deduplicated by content hash.
   */
  async storeAttachmentBytes(
    bytes: Uint8Array,
    mimeType: string,
    sourceNotePath: string,
    preferredStem = "asset"
  ): Promise<{ vaultPath: string; fileId: FileId; dataURL: DataURL }> {
    const hash = `${fnv1aHex(bytes)}-${bytes.length.toString(36)}`;
    const ext = MIME_TO_EXT[mimeType] ?? "bin";
    const safeStem = preferredStem.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "asset";
    const fileName = `excalinote-${safeStem}-${hash}.${ext}`;

    // Check if an attachment with this hash already exists in target folder
    let targetPath: string;
    if (this.attachmentsOverride) {
      await this.ensureFolderExists(this.attachmentsOverride);
      targetPath = normalizePath(`${this.attachmentsOverride}/${fileName}`);
    } else {
      const sample = await this.app.fileManager.getAvailablePathForAttachment(
        fileName,
        sourceNotePath
      );
      const dir = sample.includes("/") ? sample.slice(0, sample.lastIndexOf("/")) : "";
      if (dir) await this.ensureFolderExists(dir);
      targetPath = normalizePath(dir ? `${dir}/${fileName}` : fileName);
    }

    if (!(await this.app.vault.adapter.exists(targetPath))) {
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      await this.app.vault.createBinary(targetPath, ab);
    }

    const fileId = `att-${hash}` as FileId;
    this.fileIdToVaultPath.set(fileId, targetPath);

    const dataURL = uint8ToDataURL(bytes, mimeType);
    this.putInCache(fileId, {
      id: fileId,
      mimeType: mimeType as BinaryFileData["mimeType"],
      dataURL,
      created: Date.now(),
    });

    return { vaultPath: targetPath, fileId, dataURL };
  }

  /**
   * Persist an inline dataURL image into vault attachments if larger than threshold,
   * keeping `.excalinote.md` free of multi-MB base64 blobs.
   */
  async persistFileDataIfNeeded(
    fileData: BinaryFileData,
    sourceNotePath: string
  ): Promise<ExcaliNoteFileRef> {
    const existingPath = this.fileIdToVaultPath.get(fileData.id);
    if (existingPath && (await this.app.vault.adapter.exists(existingPath))) {
      return {
        id: fileData.id,
        mimeType: fileData.mimeType,
        created: fileData.created,
        vaultPath: existingPath,
      };
    }

    // Keep small inline SVGs (e.g. KaTeX / Graph cards under 64KB) or persist binary rasters
    const isRaster = fileData.mimeType !== "image/svg+xml";
    if (!isRaster && fileData.dataURL.length < 64 * 1024) {
      return {
        id: fileData.id,
        mimeType: fileData.mimeType,
        created: fileData.created,
        dataURL: fileData.dataURL,
      };
    }

    const bytes = dataURLToUint8(fileData.dataURL);
    if (bytes.length === 0) {
      return {
        id: fileData.id,
        mimeType: fileData.mimeType,
        created: fileData.created,
        dataURL: fileData.dataURL,
      };
    }

    const saved = await this.storeAttachmentBytes(
      bytes,
      fileData.mimeType,
      sourceNotePath,
      "img"
    );
    this.fileIdToVaultPath.set(fileData.id, saved.vaultPath);

    return {
      id: fileData.id,
      mimeType: fileData.mimeType,
      created: fileData.created,
      vaultPath: saved.vaultPath,
    };
  }

  /**
   * Load BinaryFiles from vault attachment paths into bounded LRU cache.
   */
  async hydrateBinaryFiles(refs: Record<string, ExcaliNoteFileRef>): Promise<BinaryFiles> {
    const result: BinaryFiles = {};
    for (const [id, ref] of Object.entries(refs)) {
      if (!ref) continue;
      if (ref.vaultPath) {
        this.fileIdToVaultPath.set(id, ref.vaultPath);
        const cached = this.getFromCache(id);
        if (cached) {
          result[id] = cached;
          continue;
        }
        try {
          const file = this.app.vault.getAbstractFileByPath(ref.vaultPath);
          let buf: ArrayBuffer | null = null;
          if (file instanceof TFile) {
            buf = await this.app.vault.readBinary(file);
          } else if (await this.app.vault.adapter.exists(ref.vaultPath)) {
            buf = await this.app.vault.adapter.readBinary(ref.vaultPath);
          }
          if (buf) {
            const ext = ref.vaultPath.split(".").pop()?.toLowerCase() ?? "";
            const mime = ref.mimeType || EXT_TO_MIME[ext] || "image/png";
            const dataURL = uint8ToDataURL(new Uint8Array(buf), mime);
            const data: BinaryFileData = {
              id: id as FileId,
              mimeType: mime as BinaryFileData["mimeType"],
              dataURL,
              created: ref.created ?? Date.now(),
            };
            this.putInCache(id, data);
            result[id] = data;
            continue;
          }
        } catch {
          // Fall back to inline dataURL if present
        }
      }
      if (ref.dataURL) {
        const data: BinaryFileData = {
          id: id as FileId,
          mimeType: ref.mimeType as BinaryFileData["mimeType"],
          dataURL: ref.dataURL as DataURL,
          created: ref.created ?? Date.now(),
        };
        this.putInCache(id, data);
        result[id] = data;
      }
    }
    return result;
  }

  async readVaultBinary(vaultPath: string): Promise<Uint8Array | null> {
    const clean = normalizePath(vaultPath);
    const file = this.app.vault.getAbstractFileByPath(clean);
    if (file instanceof TFile) {
      return new Uint8Array(await this.app.vault.readBinary(file));
    }
    if (await this.app.vault.adapter.exists(clean)) {
      return new Uint8Array(await this.app.vault.adapter.readBinary(clean));
    }
    return null;
  }

  private getFromCache(key: string): BinaryFileData | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.data;
  }

  private putInCache(key: string, data: BinaryFileData): void {
    const existing = this.cache.get(key);
    if (existing) {
      this.totalBytes -= existing.approxBytes;
      this.cache.delete(key);
    }
    const approxBytes = data.dataURL.length;
    this.cache.set(key, { key, data, approxBytes });
    this.totalBytes += approxBytes;

    while (
      (this.cache.size > MAX_CACHE_ENTRIES || this.totalBytes > MAX_CACHE_BYTES) &&
      this.cache.size > 1
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey);
      if (oldest) this.totalBytes -= oldest.approxBytes;
      this.cache.delete(oldestKey);
    }
  }

  clearCache(): void {
    this.cache.clear();
    this.totalBytes = 0;
  }
}
