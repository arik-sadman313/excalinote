export type OpenPopoverKind =
  | "none"
  | "pen"
  | "eraser"
  | "fill"
  | "latex"
  | "theme"
  | "text"
  | "zoom-menu"
  | "file-drawer"
  | "export";

export function clampPopoverPosition(
  rawX: number,
  rawY: number,
  popoverWidth: number,
  popoverHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  topMargin = 54,
  bottomMargin = 16
): { left: number; top: number; maxHeight: number } {
  const safeVw = Math.max(300, viewportWidth);
  const safeVh = Math.max(240, viewportHeight);
  const availH = Math.max(160, safeVh - topMargin - bottomMargin);
  const effectiveH = Math.min(popoverHeight, availH);
  const effectiveW = Math.min(popoverWidth, safeVw - 24);

  const left = Math.max(12, Math.min(rawX, safeVw - effectiveW - 12));
  const top = Math.max(topMargin, Math.min(rawY, safeVh - effectiveH - bottomMargin));

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight: Math.round(availH),
  };
}

export function normalizeHexColor(raw: string): string | null {
  const clean = raw.trim();
  const full = /^#([0-9a-f]{6})$/i.exec(clean);
  if (full) return `#${full[1].toLowerCase()}`;
  const short = /^#([0-9a-f]{3})$/i.exec(clean);
  if (short) {
    const [r, g, b] = short[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const bare = /^([0-9a-f]{6})$/i.exec(clean);
  if (bare) return `#${bare[1].toLowerCase()}`;
  return null;
}
