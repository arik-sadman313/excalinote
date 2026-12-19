if (typeof globalThis.FontFace === "undefined") {
  class MockFontFace {
    family: string;
    source: string | ArrayBuffer;
    descriptors: Record<string, unknown>;
    status = "loaded";
    loaded: Promise<MockFontFace>;
    constructor(
      family: string,
      source: string | ArrayBuffer,
      descriptors: Record<string, unknown> = {}
    ) {
      this.family = family;
      this.source = source;
      this.descriptors = descriptors;
      this.loaded = Promise.resolve(this);
    }
    load() {
      return Promise.resolve(this);
    }
  }
  (globalThis as unknown as { FontFace: typeof MockFontFace }).FontFace = MockFontFace;
}

if (typeof document !== "undefined" && !("fonts" in document)) {
  Object.defineProperty(document, "fonts", {
    value: {
      add: () => {},
      has: () => false,
      ready: Promise.resolve(),
    },
    configurable: true,
  });
}

if (typeof HTMLCanvasElement !== "undefined") {
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (
    this: HTMLCanvasElement,
    type: string,
    ...args: unknown[]
  ) {
    try {
      const res = origGetContext?.apply(this, [type, ...args] as never);
      if (res) return res;
    } catch {
      // jsdom throws or returns null without node-canvas
    }
    if (type === "2d") {
      return {
        canvas: this,
        filter: "",
        font: "16px sans-serif",
        fillStyle: "#000000",
        strokeStyle: "#000000",
        lineWidth: 1,
        textBaseline: "alphabetic",
        setTransform: () => {},
        clearRect: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        arc: () => {},
        closePath: () => {},
        stroke: () => {},
        fill: () => {},
        save: () => {},
        restore: () => {},
        translate: () => {},
        scale: () => {},
        rotate: () => {},
        drawImage: () => {},
        fillText: () => {},
        measureText: (txt: string) => ({ width: (txt?.length || 1) * 8 }),
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
        }),
      } as unknown as CanvasRenderingContext2D;
    }
    return null;
  } as typeof HTMLCanvasElement.prototype.getContext;

  const origToDataUrl = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (
    this: HTMLCanvasElement,
    type?: string,
    quality?: number
  ) {
    try {
      const out = origToDataUrl?.call(this, type, quality);
      if (out && out.startsWith("data:image/")) return out;
    } catch {
      // Fallback for jsdom
    }
    return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  };
}
