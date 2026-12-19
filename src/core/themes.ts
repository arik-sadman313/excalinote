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
  excalidrawTheme: "light" | "dark";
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
    excalidrawTheme: "dark",
    canvasBg: "#0b1120",
    uiBg: "rgba(15, 23, 42, 0.94)",
    uiSurface: "#1e293b",
    uiBorder: "rgba(148, 163, 184, 0.2)",
    uiText: "#f1f5f9",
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
    excalidrawTheme: "dark",
    canvasBg: "#000000",
    uiBg: "rgba(10, 10, 12, 0.95)",
    uiSurface: "#16161a",
    uiBorder: "rgba(255, 255, 255, 0.16)",
    uiText: "#f8fafc",
    uiMuted: "#9ca3af",
    accent: "#60a5fa",
    accentText: "#000000",
    paperCardBg: "#050507",
    paperLineColor: "rgba(255, 255, 255, 0.14)",
  },
  "nordic-slate": {
    id: "nordic-slate",
    label: "Nordic Slate",
    swatch: "#1e242c",
    excalidrawTheme: "dark",
    canvasBg: "#1b2028",
    uiBg: "rgba(30, 36, 44, 0.94)",
    uiSurface: "#2a323d",
    uiBorder: "rgba(203, 213, 225, 0.18)",
    uiText: "#e2e8f0",
    uiMuted: "#94a3b8",
    accent: "#38bdf8",
    accentText: "#0f172a",
    paperCardBg: "#222832",
    paperLineColor: "rgba(203, 213, 225, 0.16)",
  },
  "warm-charcoal": {
    id: "warm-charcoal",
    label: "Warm Charcoal",
    swatch: "#1f1d1a",
    excalidrawTheme: "dark",
    canvasBg: "#1b1917",
    uiBg: "rgba(34, 31, 28, 0.94)",
    uiSurface: "#2d2925",
    uiBorder: "rgba(214, 211, 209, 0.18)",
    uiText: "#f5f5f4",
    uiMuted: "#a8a29e",
    accent: "#f59e0b",
    accentText: "#1c1917",
    paperCardBg: "#23201d",
    paperLineColor: "rgba(214, 211, 209, 0.16)",
  },
  "clean-light": {
    id: "clean-light",
    label: "Clean Light",
    swatch: "#f8fafc",
    excalidrawTheme: "light",
    canvasBg: "#f8fafc",
    uiBg: "rgba(255, 255, 255, 0.95)",
    uiSurface: "#f1f5f9",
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
  if (typeof document === "undefined") return true;
  return document.body.classList.contains("theme-dark");
}

export function resolveTheme(themeId: ExcaliNoteThemeId): ThemeDescriptor {
  if (themeId === "follow-obsidian") {
    return isObsidianDarkMode()
      ? EXCALINOTE_THEMES["midnight-dark"]
      : EXCALINOTE_THEMES["clean-light"];
  }
  return EXCALINOTE_THEMES[themeId] ?? EXCALINOTE_THEMES["midnight-dark"];
}
