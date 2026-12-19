import { describe, expect, it } from "vitest";
// @ts-ignore - Vitest runs in Node while tsconfig omits @types/node to keep plugin source browser-only
import fs from "node:fs";
// @ts-ignore - Vitest runs in Node while tsconfig omits @types/node to keep plugin source browser-only
import path from "node:path";
import { LocalAssetLoader } from "../src/core/assetLoader";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }) as Array<{
    name: string;
    isDirectory: () => boolean;
  }>) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("BRAT 3-File Standalone Packaging", () => {
  it("loads inlined fonts and PDF worker Blob URL without touching disk assets/", async () => {
    const throwingApp = {
      vault: {
        adapter: {
          exists: async () => {
            throw new Error("assets/ folder does not exist on BRAT installs");
          },
          readBinary: async () => {
            throw new Error("readBinary must not be called for assets/");
          },
          getResourcePath: () => {
            throw new Error("getResourcePath must not be called for assets/");
          },
        },
      },
    } as never;

    const loader = new LocalAssetLoader(throwingApp, ".obsidian/plugins/excalinote");
    loader.configureExcalidrawAssetPath();
    expect(
      (window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH
    ).toBe("/");

    await loader.ensureFontsLoaded();
    const styleEl = document.getElementById("excalinote-local-fonts");
    expect(styleEl).not.toBeNull();
    expect(styleEl!.textContent).toContain("@font-face");
    expect(styleEl!.textContent).toContain("blob:");

    const workerUrl = await loader.getPdfWorkerBlobUrl();
    expect(workerUrl).toBeTruthy();
    expect(workerUrl!.startsWith("blob:")).toBe(true);

    loader.dispose();
    expect(document.getElementById("excalinote-local-fonts")).toBeNull();
  });

  it("contains zero assets/ disk-read calls across src/", () => {
    const files = collectSourceFiles(path.resolve("src"));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8") as string;
      expect(content).not.toMatch(/(readBinary|exists|getResourcePath)\([^)]*assets\//);
      expect(content).not.toMatch(/\/assets\/(fonts|katex-fonts|pdf\.worker)/);
    }
  });
});
