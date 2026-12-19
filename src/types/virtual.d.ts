declare module "virtual:excalinote-pdf-worker" {
  export const PDF_WORKER_CODE: string;
}

declare module "virtual:excalinote-fonts" {
  export interface InlinedFontEntry {
    family: string;
    style: string;
    weight: string;
    b64: string;
  }
  export const INLINED_FONTS: InlinedFontEntry[];
}
