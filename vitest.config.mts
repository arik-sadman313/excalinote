import { defineConfig } from "vitest/config";

const virtualAssetsTestPlugin = {
  name: "excalinote-virtual-assets-test",
  resolveId(id: string) {
    if (id === "virtual:excalinote-pdf-worker" || id === "virtual:excalinote-fonts") {
      return `\0${id}`;
    }
    return undefined;
  },
  load(id: string) {
    if (id === "\0virtual:excalinote-pdf-worker") {
      return `export const PDF_WORKER_CODE = "self.onmessage=function(){};";`;
    }
    if (id === "\0virtual:excalinote-fonts") {
      return `export const INLINED_FONTS = [
        { family: "KaTeX_Main", style: "normal", weight: "400", b64: "d09GMgAB" },
        { family: "Liberation Sans", style: "normal", weight: "400", b64: "d09GMgAB" }
      ];`;
    }
    return undefined;
  },
};

export default defineConfig({
  plugins: [virtualAssetsTestPlugin],
  test: {
    environment: "jsdom",
    setupFiles: ["tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    server: {
      deps: {
        inline: ["@excalidraw/excalidraw"],
      },
    },
  },
});
