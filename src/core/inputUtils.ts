/**
 * Shared DOM & platform guards for ExcaliNote input handling.
 */

export const INTERACTIVE_UI_SELECTOR = [
  ".en-toolbar",
  ".en-toolbar-dock",
  ".en-toolbar-primary",
  ".en-toolbar-geometry",
  ".en-geometry-bar",
  ".en-geometry-toolbar",
  ".en-popover",
  ".en-modal",
  ".en-drawer",
  ".en-file-drawer",
  ".en-zoom-bar",
  ".en-zoom-wrap",
  ".en-zoom-pill",
  ".en-page-strip",
  ".en-selection-bar",
  ".en-scrollbar",
  ".en-lock-badge",
  ".en-toast-pill",
  "button",
  "input",
  "textarea",
  "select",
  "label",
].join(", ");

/**
 * Resolve an EventTarget to its nearest Element (handles Text nodes).
 */
export function resolveTargetElement(target: EventTarget | null): Element | null {
  if (!target) return null;
  if (typeof Element !== "undefined" && target instanceof Element) {
    return target;
  }
  if (typeof Node !== "undefined" && target instanceof Node) {
    return target.parentElement;
  }
  return null;
}

/**
 * True when the target belongs to plugin UI or native form controls rather than the canvas stage.
 */
export function isInteractiveUiTarget(target: EventTarget | null): boolean {
  const el = resolveTargetElement(target);
  if (!el || typeof el.closest !== "function") return false;
  return el.closest(INTERACTIVE_UI_SELECTOR) !== null;
}

/**
 * True when the target is an editable form element or contenteditable region.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = resolveTargetElement(target);
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (typeof HTMLElement !== "undefined" && el instanceof HTMLElement && el.isContentEditable) {
    return true;
  }
  return typeof el.closest === "function" && el.closest('[contenteditable="true"]') !== null;
}

/**
 * Detect macOS / iPadOS / iOS so Cmd (metaKey) matches Excalidraw's isDarwin checks.
 */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  return /Mac|iPhone|iPad|iPod/i.test(platform) || /Mac|iPhone|iPad|iPod/i.test(ua);
}
