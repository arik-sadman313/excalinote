import esbuild from "esbuild";
import fs from "fs";
import path from "path";

const prod = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

/**
 * Scope third-party CSS cleanly under `.excalinote-root` so zero global rules leak
 * into Obsidian's workspace, settings, tabs, or sidebars.
 * Also strips @font-face rules whose relative urls won't resolve from Obsidian's inline <style>
 * (all required fonts are inlined into main.js and loaded via local Blob URLs in src/core/assetLoader.ts).
 */
function scopeCssUnderRoot(cssText, rootSelector = ".excalinote-root") {
  // Strip @charset and @font-face blocks
  let cleaned = cssText
    .replace(/@charset\s+[^;]+;/gi, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "");

  return transformCssBlocks(cleaned, rootSelector);
}

function splitSelectors(selectorStr) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = null;
  for (let i = 0; i < selectorStr.length; i++) {
    const ch = selectorStr[i];
    if (quote) {
      current += ch;
      if (ch === quote && selectorStr[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function scopeSingleSelector(sel, rootSelector) {
  if (!sel) return sel;
  if (sel.startsWith(rootSelector)) return sel;
  // Keyframe steps
  if (/^(from|to|\d+(?:\.\d+)?%)$/i.test(sel)) return sel;

  // Rewrite :root or html/body prefixes
  if (sel === ":root" || sel === "html" || sel === "body") {
    return rootSelector;
  }
  if (/^:root(?=[.[:\s>+~])/.test(sel)) {
    // e.g. :root[dir=ltr] .excalidraw ... -> [dir=ltr] .excalinote-root .excalidraw ... or .excalinote-root...
    const rest = sel.slice(":root".length);
    if (rest.startsWith("[dir=")) {
      const m = rest.match(/^(\[dir=[^\]]+\])\s*(.*)$/);
      if (m) {
        return m[2] ? `${m[1]} ${rootSelector} ${m[2]}` : `${m[1]} ${rootSelector}`;
      }
    }
    return `${rootSelector}${rest}`;
  }
  if (/^(?:html|body)(?=[.[:\s>+~])/.test(sel)) {
    const rest = sel.replace(/^(?:html|body)/, "");
    if (rest.startsWith(".excalidraw-cursor-resize")) {
      return `${rootSelector}${rest}`;
    }
    return `${rootSelector} ${rest.trim()}`;
  }
  if (sel.startsWith("*")) {
    return `${rootSelector} ${sel}`;
  }
  if (/^\[dir=/.test(sel)) {
    const m = sel.match(/^(\[dir=[^\]]+\])\s*(.*)$/);
    if (m && m[2]) {
      return `${m[1]} ${rootSelector} ${m[2]}`;
    }
    return `${sel} ${rootSelector}`;
  }
  return `${rootSelector} ${sel}`;
}

function transformCssBlocks(css, rootSelector) {
  let out = "";
  let i = 0;
  const len = css.length;

  while (i < len) {
    // Skip comments
    if (css[i] === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) break;
      out += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    const braceOpen = css.indexOf("{", i);
    if (braceOpen === -1) {
      out += css.slice(i);
      break;
    }

    const prelude = css.slice(i, braceOpen).trim();
    // Find matching closing brace
    let depth = 1;
    let j = braceOpen + 1;
    let quote = null;
    while (j < len && depth > 0) {
      const ch = css[j];
      if (quote) {
        if (ch === quote && css[j - 1] !== "\\") quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === "/" && css[j + 1] === "*") {
          const cEnd = css.indexOf("*/", j + 2);
          j = cEnd === -1 ? len : cEnd + 1;
        } else if (ch === "{") depth++;
        else if (ch === "}") depth--;
      }
      j++;
    }
    const body = css.slice(braceOpen + 1, j - 1);

    if (prelude.startsWith("@")) {
      const lower = prelude.toLowerCase();
      if (lower.startsWith("@keyframes") || lower.startsWith("@-webkit-keyframes")) {
        out += `${prelude}{${body}}`;
      } else if (lower.startsWith("@media") || lower.startsWith("@supports") || lower.startsWith("@layer")) {
        out += `${prelude}{${transformCssBlocks(body, rootSelector)}}`;
      } else {
        out += `${prelude}{${body}}`;
      }
    } else if (prelude) {
      const scoped = splitSelectors(prelude)
        .map((s) => scopeSingleSelector(s, rootSelector))
        .join(",");
      out += `${scoped}{${body}}`;
    }
    i = j;
  }

  return out;
}

function buildStyles() {
  const excalidrawCssPath = path.resolve("node_modules/@excalidraw/excalidraw/dist/prod/index.css");
  const katexCssPath = path.resolve("node_modules/katex/dist/katex.min.css");
  const customCssPath = path.resolve("src/styles/styles.css");

  const excalidrawCss = fs.existsSync(excalidrawCssPath)
    ? scopeCssUnderRoot(fs.readFileSync(excalidrawCssPath, "utf8"))
    : "";
  const katexCss = fs.existsSync(katexCssPath)
    ? scopeCssUnderRoot(fs.readFileSync(katexCssPath, "utf8"))
    : "";
  const customCss = fs.existsSync(customCssPath)
    ? fs.readFileSync(customCssPath, "utf8")
    : "";

  const combined = [
    "/* ExcaliNote Scoped Bundle Styles */",
    "/* 1. Excalidraw Core (scoped under .excalinote-root) */",
    excalidrawCss,
    "/* 2. KaTeX Offline Styles (scoped under .excalinote-root) */",
    katexCss,
    "/* 3. ExcaliNote UI & Themes */",
    customCss,
  ].join("\n\n");

  fs.writeFileSync(path.resolve("styles.css"), combined, "utf8");
}

/**
 * Plugin that prevents Node-builtin imports from leaking into browser CJS bundle
 */
const noNodeBuiltinsPlugin = {
  name: "no-node-builtins",
  setup(build) {
    const builtins = ["fs", "path", "os", "crypto", "child_process", "http", "https", "url", "zlib", "stream", "module", "worker_threads"];
    const filter = new RegExp(`^(node:)?(${builtins.join("|")})$`);
    build.onResolve({ filter }, (args) => ({
      path: args.path,
      namespace: "empty-node-builtin",
    }));
    build.onLoad({ filter: /.*/, namespace: "empty-node-builtin" }, () => ({
      contents: "export default {};",
      loader: "js",
    }));
  },
};

/**
 * Stub Excalidraw's optional Mermaid/Cytoscape diagram-to-Excalidraw dependencies
 * (ExcaliNote hides Excalidraw's Mermaid dialog and never invokes Mermaid conversion).
 */
const stubMermaidPlugin = {
  name: "stub-unused-mermaid",
  setup(build) {
    const filter = /^(@excalidraw\/mermaid-to-excalidraw|mermaid|@mermaid-js\/.*|cytoscape|cytoscape-fcose)$/;
    build.onResolve({ filter }, (args) => ({
      path: args.path,
      namespace: "excalinote-mermaid-stub",
    }));
    build.onLoad({ filter: /.*/, namespace: "excalinote-mermaid-stub" }, () => ({
      contents: `
        export async function parseMermaidToExcalidraw() {
          throw new Error("Mermaid disabled in ExcaliNote");
        }
        export const mermaidAPI = {};
        export default {
          parseMermaidToExcalidraw,
          initialize: () => {},
          render: async () => ({ svg: "" }),
          parse: async () => false,
        };
      `,
      loader: "js",
    }));
  },
};

/**
 * Inline Excalidraw's core canvas fonts (Cascadia, Excalifont, Nunito, Virgil, and
 * KaTeX_Main-Regular as LiberationSans-Regular Serif) as base64 data URIs directly
 * inside Excalidraw's font table, and replace unused fallback fonts + esm.sh CDN URL
 * with "local:" so ExcaliNote requires zero external assets/ folder or CDN requests.
 */
const EXCALIDRAW_INLINED_PREFIXES = ["Cascadia/", "Excalifont/", "Nunito/", "Virgil/"];

const inlineExcalidrawFontsPlugin = {
  name: "inline-excalidraw-fonts",
  setup(build) {
    build.onLoad({ filter: /chunk-K2UTITRG\.js$/ }, (args) => {
      let contents = fs.readFileSync(args.path, "utf8");
      const excalidrawFontsDir = path.resolve("node_modules/@excalidraw/excalidraw/dist/prod/fonts");
      const katexMainRegularPath = path.resolve("node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2");

      contents = contents.replace(/"\.\/fonts\/([^"]+\.woff2)"/g, (_match, relPath) => {
        if (relPath === "Liberation/LiberationSans-Regular.woff2" && fs.existsSync(katexMainRegularPath)) {
          const b64 = fs.readFileSync(katexMainRegularPath).toString("base64");
          return JSON.stringify(`data:font/woff2;base64,${b64}`);
        }
        if (EXCALIDRAW_INLINED_PREFIXES.some((prefix) => relPath.startsWith(prefix))) {
          const fullPath = path.join(excalidrawFontsDir, relPath);
          if (fs.existsSync(fullPath)) {
            const b64 = fs.readFileSync(fullPath).toString("base64");
            return JSON.stringify(`data:font/woff2;base64,${b64}`);
          }
        }
        return '"local:"';
      });

      contents = contents.replace(
        /`https:\/\/esm\.sh\/[\s\S]*?\/dist\/prod\/`/g,
        '"local:"'
      );

      return { contents, loader: "js" };
    });
  },
};

/**
 * Virtual modules exposing inlined Assistant/KaTeX/Serif fonts and pdfjs-dist worker
 * source inside main.js so zero external assets/ files exist on disk at runtime.
 */
const inlineVirtualAssetsPlugin = {
  name: "inline-virtual-assets",
  setup(build) {
    build.onResolve({ filter: /^virtual:excalinote-pdf-worker$/ }, (args) => ({
      path: args.path,
      namespace: "excalinote-virtual-pdf-worker",
    }));

    build.onLoad({ filter: /.*/, namespace: "excalinote-virtual-pdf-worker" }, () => {
      const workerPath = path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs");
      const code = fs.existsSync(workerPath) ? fs.readFileSync(workerPath, "utf8") : "";
      return {
        contents: `export const PDF_WORKER_CODE = ${JSON.stringify(code)};`,
        loader: "js",
      };
    });

    build.onResolve({ filter: /^virtual:excalinote-fonts$/ }, (args) => ({
      path: args.path,
      namespace: "excalinote-virtual-fonts",
    }));

    build.onLoad({ filter: /.*/, namespace: "excalinote-virtual-fonts" }, () => {
      const entries = [];
      const assistantDir = path.resolve("node_modules/@excalidraw/excalidraw/dist/prod/fonts/Assistant");
      const assistantSpecs = [
        ["Assistant-Regular.woff2", "400"],
        ["Assistant-Medium.woff2", "500"],
        ["Assistant-SemiBold.woff2", "600"],
        ["Assistant-Bold.woff2", "700"],
      ];
      for (const [file, weight] of assistantSpecs) {
        const fullPath = path.join(assistantDir, file);
        if (fs.existsSync(fullPath)) {
          entries.push({
            family: "Assistant",
            style: "normal",
            weight,
            b64: fs.readFileSync(fullPath).toString("base64"),
          });
        }
      }

      const katexFontsDir = path.resolve("node_modules/katex/dist/fonts");
      const serifAliases = [
        ["KaTeX_Main-Regular.woff2", "normal", "400"],
        ["KaTeX_Main-Bold.woff2", "normal", "700"],
        ["KaTeX_Main-Italic.woff2", "italic", "400"],
      ];
      for (const [file, style, weight] of serifAliases) {
        const fullPath = path.join(katexFontsDir, file);
        if (fs.existsSync(fullPath)) {
          entries.push({
            family: "Liberation Sans",
            style,
            weight,
            b64: fs.readFileSync(fullPath).toString("base64"),
          });
        }
      }

      if (fs.existsSync(katexFontsDir)) {
        for (const file of fs.readdirSync(katexFontsDir).sort()) {
          if (!file.endsWith(".woff2")) continue;
          const base = file.replace(/\.woff2$/, "");
          const [familyPart, variantPart = "Regular"] = base.split("-");
          const weight = variantPart.includes("Bold") ? "700" : "400";
          const style = variantPart.includes("Italic") ? "italic" : "normal";
          entries.push({
            family: familyPart,
            style,
            weight,
            b64: fs.readFileSync(path.join(katexFontsDir, file)).toString("base64"),
          });
        }
      }

      return {
        contents: `export const INLINED_FONTS = ${JSON.stringify(entries)};`,
        loader: "js",
      };
    });
  },
};

async function run() {
  buildStyles();

  const ctx = await esbuild.context({
    entryPoints: ["src/main.ts"],
    bundle: true,
    platform: "browser",
    format: "cjs",
    splitting: false,
    outfile: "main.js",
    sourcemap: prod ? false : "inline",
    minify: prod,
    treeShaking: true,
    target: ["es2020", "safari15", "chrome100"],
    external: [
      "obsidian",
      "electron",
      "@codemirror/autocomplete",
      "@codemirror/collab",
      "@codemirror/commands",
      "@codemirror/language",
      "@codemirror/lint",
      "@codemirror/search",
      "@codemirror/state",
      "@codemirror/view",
      "@lezer/common",
      "@lezer/highlight",
      "@lezer/lr",
    ],
    define: {
      "process.env.NODE_ENV": prod ? '"production"' : '"development"',
      global: "globalThis",
    },
    plugins: [
      noNodeBuiltinsPlugin,
      stubMermaidPlugin,
      inlineExcalidrawFontsPlugin,
      inlineVirtualAssetsPlugin,
    ],
    logLevel: "info",
  });

  if (watch) {
    await ctx.watch();
    console.log("Watching ExcaliNote...");
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
