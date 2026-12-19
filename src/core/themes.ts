export type ExcaliNoteThemeId =
  | "follow-obsidian"
  | "midnight-dark"
  | "obsidian-amoled"
  | "nordic-slate"
  | "warm-charcoal"
  | "clean-light";

export interface ThemeDescriptor {
  id: Exclude<ExcaliNoteThemeId, "follow-obsidian">;
  label: string;
  swatch: string;
  isDark: boolean;
  /**
   * Always kept as `"light"` for Excalidraw's internal canvas engine so Excalidraw
   * NEVER activates `.theme--dark` (`filter: invert(93%) hue-rotate(180deg)`) or
   * inline dark-mode filters on dark backgrounds, ink colors, SVGs, or PDFs.
   * Dark UI chrome is styled explicitly via `.excalinote-root.en-dark` CSS vars.
   */
  excalidrawTheme: "light";
  canvasBg: string;
  uiBg: string;
  uiSurface: string;
  uiBorder: string;
  uiText: string;
  uiMuted: string;
  accent: string;
  accentText: string;
  paperCardBg: string;
  paperLineColor: string;
}

export const EXCALINOTE_THEMES: Record<
  Exclude<ExcaliNoteThemeId, "follow-obsidian">,
  ThemeDescriptor
> = {
  "midnight-dark": {
    id: "midnight-dark",
    label: "Midnight Dark",
    swatch: "#0b1120",
    isDark: true,
    excalidrawTheme: "light",
    canvasBg: "#0b1120",
    uiBg: "rgba(15, 23, 42, 0.96)",
    uiSurface: "#1e293b",
    uiBorder: "rgba(148, 163, 184, 0.22)",
    uiText: "#e2e8f0",
    uiMuted: "#94a3b8",
    accent: "#3b82f6",
    accentText: "#ffffff",
    paperCardBg: "#111827",
    paperLineColor: "rgba(148, 163, 184, 0.18)",
  },
  "obsidian-amoled": {
    id: "obsidian-amoled",
    label: "Obsidian AMOLED",
    swatch: "#000000",
    isDark: true,
    excalidrawTheme: "light",
    canvasBg: "#000000",
    uiBg: "rgba(10, 10, 12, 0.96)",
    uiSurface: "#18181d",
    uiBorder: "rgba(255, 255, 255, 0.16)",
    uiText: "#f1f5f9",
    uiMuted: "#9ca3af",
    accent: "#60a5fa",
    accentText: "#000000",
    paperCardBg: "#050507",
    paperLineColor: "rgba(255, 255, 255, 0.14)",
  },
  "nordic-slate": {
    id: "nordic-slate",
    label: "Nordic Slate",
    swatch: "#141b24",
    isDark: true,
    excalidrawTheme: "light",
    canvasBg: "#141b24",
    uiBg: "rgba(20, 27, 36, 0.96)",
    uiSurface: "#24303f",
    uiBorder: "rgba(203, 213, 225, 0.18)",
    uiText: "#e2e8f0",
    uiMuted: "#94a3b8",
    accent: "#38bdf8",
    accentText: "#0f172a",
    paperCardBg: "#1b2430",
    paperLineColor: "rgba(203, 213, 225, 0.16)",
  },
  "warm-charcoal": {
    id: "warm-charcoal",
    label: "Warm Charcoal",
    swatch: "#1c1917",
    isDark: true,
    excalidrawTheme: "light",
    canvasBg: "#1c1917",
    uiBg: "rgba(32, 29, 26, 0.96)",
    uiSurface: "#2d2824",
    uiBorder: "rgba(214, 211, 209, 0.18)",
    uiText: "#f5f5f4",
    uiMuted: "#a8a29e",
    accent: "#f59e0b",
    accentText: "#1c1917",
    paperCardBg: "#25211e",
    paperLineColor: "rgba(214, 211, 209, 0.16)",
  },
  "clean-light": {
    id: "clean-light",
    label: "Clean Light",
    swatch: "#f8fafc",
    isDark: false,
    excalidrawTheme: "light",
    canvasBg: "#f8fafc",
    uiBg: "rgba(255, 255, 255, 0.96)",
    uiSurface: "#eef2f6",
    uiBorder: "rgba(15, 23, 42, 0.14)",
    uiText: "#0f172a",
    uiMuted: "#64748b",
    accent: "#2563eb",
    accentText: "#ffffff",
    paperCardBg: "#ffffff",
    paperLineColor: "rgba(59, 130, 246, 0.2)",
  },
};

export function isObsidianDarkMode(): boolean {
  if (typeof document === "undefined" || !document.body) return true;
  if (document.body.classList.contains("theme-light")) return false;
  return document.body.classList.contains("theme-dark") || true;
}

function parseRgbCssToHex(color: string): { hex: string; luma: number } | null {
  const clean = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) {
    const r = parseInt(clean.slice(1, 3), 16);
    const g = parseInt(clean.slice(3, 5), 16);
    const b = parseInt(clean.slice(5, 7), 16);
    return { hex: clean.toLowerCase(), luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
  }
  const m = clean.match(
    /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i
  );
  if (!m) return null;
  const alpha = m[4] !== undefined ? Number(m[4]) : 1;
  if (!Number.isFinite(alpha) || alpha < 0.85) return null;
  const r = Math.max(0, Math.min(255, Number(m[1])));
  const g = Math.max(0, Math.min(255, Number(m[2])));
  const b = Math.max(0, Math.min(255, Number(m[3])));
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return {
    hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
    luma: 0.2126 * r + 0.7152 * g + 0.0722 * b,
  };
}

function readObsidianBodyBgHex(expectDark: boolean): string | null {
  if (typeof window === "undefined" || typeof document === "undefined" || !document.body) {
    return null;
  }
  try {
    const computed = window.getComputedStyle(document.body);
    const raw =
      computed.getPropertyValue("--background-primary") || computed.backgroundColor || "";
    const parsed = parseRgbCssToHex(raw);
    if (!parsed) return null;
    if (expectDark && parsed.luma < 90) return parsed.hex;
    if (!expectDark && parsed.luma > 165) return parsed.hex;
    return null;
  } catch {
    return null;
  }
}

export function resolveTheme(themeId: ExcaliNoteThemeId): ThemeDescriptor {
  if (themeId === "follow-obsidian") {
    const dark = isObsidianDarkMode();
    const base = dark
      ? EXCALINOTE_THEMES["midnight-dark"]
      : EXCALINOTE_THEMES["clean-light"];
    const bodyBg = readObsidianBodyBgHex(dark);
    return bodyBg ? { ...base, canvasBg: bodyBg } : base;
  }
  return EXCALINOTE_THEMES[themeId] ?? EXCALINOTE_THEMES["midnight-dark"];
}

export function getExcalidrawCanvasConfig(themeId: ExcaliNoteThemeId): {
  excalidrawTheme: "light";
  viewBackgroundColor: string;
  isDark: boolean;
  themeFilter: "none";
} {
  const desc = resolveTheme(themeId);
  return {
    excalidrawTheme: desc.excalidrawTheme,
    viewBackgroundColor: desc.canvasBg,
    isDark: desc.isDark,
    themeFilter: "none",
  };
}
