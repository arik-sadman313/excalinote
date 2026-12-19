import {
  create,
  parseDependencies,
  compileDependencies,
  addDependencies,
  subtractDependencies,
  multiplyDependencies,
  divideDependencies,
  powDependencies,
  unaryMinusDependencies,
  unaryPlusDependencies,
  modDependencies,
  sinDependencies,
  cosDependencies,
  tanDependencies,
  asinDependencies,
  acosDependencies,
  atanDependencies,
  atan2Dependencies,
  sinhDependencies,
  coshDependencies,
  tanhDependencies,
  asinhDependencies,
  acoshDependencies,
  atanhDependencies,
  secDependencies,
  cscDependencies,
  cotDependencies,
  sqrtDependencies,
  cbrtDependencies,
  absDependencies,
  logDependencies,
  log10Dependencies,
  log2Dependencies,
  expDependencies,
  floorDependencies,
  ceilDependencies,
  roundDependencies,
  minDependencies,
  maxDependencies,
  signDependencies,
  piDependencies,
  eDependencies,
  tauDependencies,
  phiDependencies,
  type MathNode,
} from "mathjs/number";
import type { DataURL } from "@excalidraw/excalidraw/types";
import type { GraphCustomData, GraphStyle } from "../core/customData";

const safeMath = create(
  {
    parseDependencies,
    compileDependencies,
    addDependencies,
    subtractDependencies,
    multiplyDependencies,
    divideDependencies,
    powDependencies,
    unaryMinusDependencies,
    unaryPlusDependencies,
    modDependencies,
    sinDependencies,
    cosDependencies,
    tanDependencies,
    asinDependencies,
    acosDependencies,
    atanDependencies,
    atan2Dependencies,
    sinhDependencies,
    coshDependencies,
    tanhDependencies,
    asinhDependencies,
    acoshDependencies,
    atanhDependencies,
    secDependencies,
    cscDependencies,
    cotDependencies,
    sqrtDependencies,
    cbrtDependencies,
    absDependencies,
    logDependencies,
    log10Dependencies,
    log2Dependencies,
    expDependencies,
    floorDependencies,
    ceilDependencies,
    roundDependencies,
    minDependencies,
    maxDependencies,
    signDependencies,
    piDependencies,
    eDependencies,
    tauDependencies,
    phiDependencies,
  },
  {}
);

// Disable dangerous dynamic helpers on the math instance
const FORBIDDEN_SYMBOLS = new Set([
  "import",
  "createUnit",
  "eval",
  "evaluate",
  "parse",
  "compile",
  "simplify",
  "derivative",
  "resolve",
  "constructor",
  "__proto__",
  "prototype",
  "window",
  "global",
  "globalThis",
  "process",
  "require",
  "Function",
]);

const ALLOWED_FUNCTIONS_AND_CONSTS = new Set([
  "x",
  "y",
  "t",
  "pi",
  "e",
  "tau",
  "phi",
  "i",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "sinh",
  "cosh",
  "tanh",
  "asinh",
  "acosh",
  "atanh",
  "sec",
  "csc",
  "cot",
  "sqrt",
  "cbrt",
  "abs",
  "log",
  "log10",
  "log2",
  "ln",
  "exp",
  "floor",
  "ceil",
  "round",
  "min",
  "max",
  "pow",
  "sign",
  "mod",
]);

export type CompiledEquation =
  | {
      kind: "explicit-y";
      raw: string;
      evalY: (x: number) => number;
    }
  | {
      kind: "implicit";
      raw: string;
      evalResidual: (x: number, y: number) => number;
    }
  | {
      kind: "parametric";
      raw: string;
      evalX: (t: number) => number;
      evalY: (t: number) => number;
    };

function normalizeLn(expr: string): string {
  // Map ln(...) to log(...) cleanly
  return expr.replace(/\bln\s*\(/g, "log(");
}

function validateAst(node: MathNode): void {
  node.traverse((n) => {
    const type = n.type;
    if (
      type === "AssignmentNode" ||
      type === "FunctionAssignmentNode" ||
      type === "AccessorNode" ||
      type === "ObjectNode" ||
      type === "IndexNode"
    ) {
      throw new Error(`Unsupported or unsafe syntax (${type})`);
    }
    if (type === "SymbolNode") {
      const name = (n as unknown as { name: string }).name;
      if (FORBIDDEN_SYMBOLS.has(name) || !ALLOWED_FUNCTIONS_AND_CONSTS.has(name)) {
        throw new Error(`Unknown or disallowed symbol: "${name}"`);
      }
    }
  });
}

function compileSafeExpression(expr: string): (scope: Record<string, number>) => number {
  const normalized = normalizeLn(expr.trim());
  if (!normalized) {
    throw new Error("Empty expression");
  }
  const ast = safeMath.parse(normalized);
  validateAst(ast);
  const compiled = ast.compile();
  return (scope: Record<string, number>) => {
    const val = compiled.evaluate({
      ...scope,
      pi: Math.PI,
      e: Math.E,
      tau: Math.PI * 2,
      phi: (1 + Math.sqrt(5)) / 2,
    });
    if (typeof val !== "number" || !Number.isFinite(val)) return NaN;
    return val;
  };
}

export function compileEquationLine(line: string): CompiledEquation {
  const raw = line.trim();
  if (!raw) throw new Error("Empty line");

  // Parametric: "(exprX, exprY)" or "x(t)=...; y(t)=..."
  if (raw.startsWith("(") && raw.endsWith(")")) {
    const inner = raw.slice(1, -1);
    const commaIdx = findTopLevelComma(inner);
    if (commaIdx > 0) {
      const xExpr = inner.slice(0, commaIdx);
      const yExpr = inner.slice(commaIdx + 1);
      const fnX = compileSafeExpression(xExpr);
      const fnY = compileSafeExpression(yExpr);
      return {
        kind: "parametric",
        raw,
        evalX: (t) => fnX({ t }),
        evalY: (t) => fnY({ t }),
      };
    }
  }

  if (raw.includes(";")) {
    const parts = raw.split(";").map((s) => s.trim());
    if (parts.length === 2) {
      const mX = parts[0].match(/^x(?:\(t\))?\s*=\s*(.+)$/i);
      const mY = parts[1].match(/^y(?:\(t\))?\s*=\s*(.+)$/i);
      if (mX && mY) {
        const fnX = compileSafeExpression(mX[1]);
        const fnY = compileSafeExpression(mY[1]);
        return {
          kind: "parametric",
          raw,
          evalX: (t) => fnX({ t }),
          evalY: (t) => fnY({ t }),
        };
      }
    }
  }

  // Equation with "="
  const eqIdx = raw.indexOf("=");
  if (eqIdx >= 0) {
    if (raw.indexOf("=", eqIdx + 1) >= 0) {
      throw new Error("Only one '=' sign allowed per equation");
    }
    const lhs = raw.slice(0, eqIdx).trim();
    const rhs = raw.slice(eqIdx + 1).trim();
    if (!lhs || !rhs) throw new Error("Both sides of '=' must be non-empty");

    // Check explicit y = f(x) (rhs must not reference y)
    if (lhs === "y" && !/\by\b/.test(rhs)) {
      const fn = compileSafeExpression(rhs);
      return {
        kind: "explicit-y",
        raw,
        evalY: (x) => fn({ x }),
      };
    }
    if (rhs === "y" && !/\by\b/.test(lhs)) {
      const fn = compileSafeExpression(lhs);
      return {
        kind: "explicit-y",
        raw,
        evalY: (x) => fn({ x }),
      };
    }

    // General implicit equation: lhs - rhs = 0
    const fnLhs = compileSafeExpression(lhs);
    const fnRhs = compileSafeExpression(rhs);
    return {
      kind: "implicit",
      raw,
      evalResidual: (x, y) => fnLhs({ x, y }) - fnRhs({ x, y }),
    };
  }

  // Bare expression: if it contains 'y', treat as implicit expr = 0; else explicit y = expr(x)
  if (/\by\b/.test(raw)) {
    const fn = compileSafeExpression(raw);
    return {
      kind: "implicit",
      raw,
      evalResidual: (x, y) => fn({ x, y }),
    };
  }

  const fn = compileSafeExpression(raw);
  return {
    kind: "explicit-y",
    raw,
    evalY: (x) => fn({ x }),
  };
}

function findTopLevelComma(str: string): number {
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === "," && depth === 0) return i;
  }
  return -1;
}

export function validateGraphEquations(lines: string[]): {
  compiled: CompiledEquation[];
  errors: Array<{ line: number; message: string }>;
} {
  const compiled: CompiledEquation[] = [];
  const errors: Array<{ line: number; message: string }> = [];
  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    try {
      compiled.push(compileEquationLine(trimmed));
    } catch (err) {
      errors.push({
        line: idx + 1,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
  return { compiled, errors };
}

export function parsePointTable(raw: string): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (const line of raw.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const parts = clean.split(/[\s,;]+/).filter(Boolean);
    if (parts.length >= 2) {
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pts.push([x, y]);
      }
    }
  }
  return pts;
}

export interface Segment2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Sample an implicit equation `f(x, y) = 0` via Marching Squares over domain.
 */
export function sampleImplicitSegments(
  evalResidual: (x: number, y: number) => number,
  domain: GraphCustomData["domain"],
  gridSteps = 100
): Segment2D[] {
  const { xMin, xMax, yMin, yMax } = domain;
  const cols = gridSteps;
  const rows = gridSteps;
  const dx = (xMax - xMin) / cols;
  const dy = (yMax - yMin) / rows;

  const grid = new Float64Array((rows + 1) * (cols + 1));
  for (let r = 0; r <= rows; r++) {
    const y = yMin + r * dy;
    for (let c = 0; c <= cols; c++) {
      const x = xMin + c * dx;
      grid[r * (cols + 1) + c] = evalResidual(x, y);
    }
  }

  const interp = (
    x1: number,
    y1: number,
    v1: number,
    x2: number,
    y2: number,
    v2: number
  ): { x: number; y: number } => {
    const denom = v1 - v2;
    if (Math.abs(denom) < 1e-12) return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const t = Math.max(0, Math.min(1, v1 / denom));
    return {
      x: x1 + t * (x2 - x1),
      y: y1 + t * (y2 - y1),
    };
  };

  const segments: Segment2D[] = [];

  for (let r = 0; r < rows; r++) {
    const y0 = yMin + r * dy;
    const y1 = y0 + dy;
    for (let c = 0; c < cols; c++) {
      const x0 = xMin + c * dx;
      const x1 = x0 + dx;

      const vBL = grid[r * (cols + 1) + c];
      const vBR = grid[r * (cols + 1) + c + 1];
      const vTR = grid[(r + 1) * (cols + 1) + c + 1];
      const vTL = grid[(r + 1) * (cols + 1) + c];

      if (
        !Number.isFinite(vBL) ||
        !Number.isFinite(vBR) ||
        !Number.isFinite(vTR) ||
        !Number.isFinite(vTL)
      ) {
        continue;
      }

      // Guard against branch-cut discontinuities (e.g. tan(x))
      const maxJump = Math.max(
        Math.abs(vBR - vBL),
        Math.abs(vTR - vBR),
        Math.abs(vTL - vTR),
        Math.abs(vBL - vTL)
      );
      if (maxJump > (xMax - xMin + (yMax - yMin)) * 50) continue;

      let mask = 0;
      if (vBL > 0) mask |= 1;
      if (vBR > 0) mask |= 2;
      if (vTR > 0) mask |= 4;
      if (vTL > 0) mask |= 8;
      if (mask === 0 || mask === 15) continue;

      const eBottom = () => interp(x0, y0, vBL, x1, y0, vBR);
      const eRight = () => interp(x1, y0, vBR, x1, y1, vTR);
      const eTop = () => interp(x0, y1, vTL, x1, y1, vTR);
      const eLeft = () => interp(x0, y0, vBL, x0, y1, vTL);

      const addSeg = (p: { x: number; y: number }, q: { x: number; y: number }) => {
        segments.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
      };

      switch (mask) {
        case 1:
        case 14:
          addSeg(eLeft(), eBottom());
          break;
        case 2:
        case 13:
          addSeg(eBottom(), eRight());
          break;
        case 3:
        case 12:
          addSeg(eLeft(), eRight());
          break;
        case 4:
        case 11:
          addSeg(eRight(), eTop());
          break;
        case 5:
          addSeg(eLeft(), eTop());
          addSeg(eBottom(), eRight());
          break;
        case 6:
        case 9:
          addSeg(eBottom(), eTop());
          break;
        case 7:
        case 8:
          addSeg(eLeft(), eTop());
          break;
        case 10:
          addSeg(eLeft(), eBottom());
          addSeg(eRight(), eTop());
          break;
      }
    }
  }

  return segments;
}

function niceTickStep(span: number): number {
  const rough = span / 8;
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, rough))));
  const norm = rough / pow10;
  if (norm < 1.5) return pow10;
  if (norm < 3.5) return 2 * pow10;
  if (norm < 7.5) return 5 * pow10;
  return 10 * pow10;
}

function formatTick(val: number): string {
  if (Math.abs(val) < 1e-9) return "0";
  if (Math.abs(val) >= 1000 || Math.abs(val) < 0.01) {
    return val.toExponential(1);
  }
  return Number(val.toFixed(3)).toString();
}

function getPaletteForStyle(style: GraphStyle) {
  if (style === "light") {
    return {
      bg: "#ffffff",
      border: "#cbd5e1",
      grid: "rgba(15, 23, 42, 0.1)",
      axis: "#475569",
      label: "#334155",
    };
  }
  if (style === "transparent") {
    return {
      bg: "transparent",
      border: "rgba(148, 163, 184, 0.35)",
      grid: "rgba(148, 163, 184, 0.22)",
      axis: "#94a3b8",
      label: "#cbd5e1",
    };
  }
  return {
    bg: "#0f172a",
    border: "#334155",
    grid: "rgba(148, 163, 184, 0.15)",
    axis: "#94a3b8",
    label: "#cbd5e1",
  };
}

export function drawGraphOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  config: GraphCustomData,
  compiled: CompiledEquation[]
): void {
  const { domain, showGrid, thickness, color, style, points, connectPoints } = config;
  const pal = getPaletteForStyle(style);

  ctx.clearRect(0, 0, width, height);
  if (pal.bg !== "transparent") {
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Subtle checkerboard hint in modal preview for transparent mode
    ctx.fillStyle = "rgba(15, 23, 42, 0.35)";
    ctx.fillRect(0, 0, width, height);
  }

  const toPxX = (x: number) =>
    ((x - domain.xMin) / (domain.xMax - domain.xMin)) * width;
  const toPxY = (y: number) =>
    height - ((y - domain.yMin) / (domain.yMax - domain.yMin)) * height;

  if (showGrid) {
    const stepX = niceTickStep(domain.xMax - domain.xMin);
    const stepY = niceTickStep(domain.yMax - domain.yMin);

    ctx.lineWidth = 1;
    ctx.strokeStyle = pal.grid;
    const startX = Math.ceil(domain.xMin / stepX) * stepX;
    for (let gx = startX; gx <= domain.xMax; gx += stepX) {
      const px = toPxX(gx);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }
    const startY = Math.ceil(domain.yMin / stepY) * stepY;
    for (let gy = startY; gy <= domain.yMax; gy += stepY) {
      const py = toPxY(gy);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
    }

    // Axes
    const axisY = Math.max(12, Math.min(height - 14, toPxY(0)));
    const axisX = Math.max(24, Math.min(width - 14, toPxX(0)));

    ctx.strokeStyle = pal.axis;
    ctx.lineWidth = 1.4;
    if (domain.yMin <= 0 && domain.yMax >= 0) {
      ctx.beginPath();
      ctx.moveTo(0, toPxY(0));
      ctx.lineTo(width, toPxY(0));
      ctx.stroke();
    }
    if (domain.xMin <= 0 && domain.xMax >= 0) {
      ctx.beginPath();
      ctx.moveTo(toPxX(0), 0);
      ctx.lineTo(toPxX(0), height);
      ctx.stroke();
    }

    // Axis numbers
    ctx.fillStyle = pal.label;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";
    for (let gx = startX; gx <= domain.xMax; gx += stepX) {
      if (Math.abs(gx) < 1e-9) continue;
      const px = toPxX(gx);
      ctx.fillText(formatTick(gx), px, axisY + 11);
    }
    ctx.textAlign = "right";
    for (let gy = startY; gy <= domain.yMax; gy += stepY) {
      if (Math.abs(gy) < 1e-9) continue;
      const py = toPxY(gy);
      ctx.fillText(formatTick(gy), axisX - 4, py + 3);
    }
  }

  // Curves
  const curveColors = [color, "#f43f5e", "#22c55e", "#facc15", "#a855f7"];

  compiled.forEach((eq, eqIdx) => {
    const stroke = eqIdx === 0 ? color : curveColors[eqIdx % curveColors.length];
    ctx.strokeStyle = stroke;
    ctx.lineWidth = thickness;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (eq.kind === "explicit-y") {
      const steps = Math.max(240, Math.round(width));
      const dx = (domain.xMax - domain.xMin) / steps;
      const ySpan = domain.yMax - domain.yMin;
      let penDown = false;
      let prevY = 0;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const x = domain.xMin + i * dx;
        const y = eq.evalY(x);
        if (!Number.isFinite(y)) {
          penDown = false;
          continue;
        }
        if (penDown && Math.abs(y - prevY) > ySpan * 0.85) {
          penDown = false;
        }
        const px = toPxX(x);
        const py = toPxY(y);
        if (!penDown) {
          ctx.moveTo(px, py);
          penDown = true;
        } else {
          ctx.lineTo(px, py);
        }
        prevY = y;
      }
      ctx.stroke();
    } else if (eq.kind === "parametric") {
      const steps = 360;
      const tMin = 0;
      const tMax = Math.PI * 2;
      let penDown = false;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = tMin + (i / steps) * (tMax - tMin);
        const x = eq.evalX(t);
        const y = eq.evalY(t);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          penDown = false;
          continue;
        }
        const px = toPxX(x);
        const py = toPxY(y);
        if (!penDown) {
          ctx.moveTo(px, py);
          penDown = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    } else {
      const segs = sampleImplicitSegments(eq.evalResidual, domain, 110);
      ctx.beginPath();
      for (const s of segs) {
        ctx.moveTo(toPxX(s.x1), toPxY(s.y1));
        ctx.lineTo(toPxX(s.x2), toPxY(s.y2));
      }
      ctx.stroke();
    }
  });

  // Point table
  if (points.length > 0) {
    if (connectPoints && points.length >= 2) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, thickness * 0.85);
      ctx.moveTo(toPxX(points[0][0]), toPxY(points[0][1]));
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(toPxX(points[i][0]), toPxY(points[i][1]));
      }
      ctx.stroke();
    }
    ctx.fillStyle = color;
    for (const [pxVal, pyVal] of points) {
      ctx.beginPath();
      ctx.arc(toPxX(pxVal), toPxY(pyVal), Math.max(3, thickness + 1.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

/**
 * Render GraphCard to a crisp vector SVG DataURL for Excalidraw insertion & PDF export.
 */
export function renderGraphToSvgDataUrl(
  config: GraphCustomData,
  width = 480,
  height = 340
): { dataURL: DataURL; width: number; height: number } {
  const { compiled } = validateGraphEquations(config.equations);
  const { domain, showGrid, thickness, color, style, points, connectPoints } = config;
  const pal = getPaletteForStyle(style);

  const toPxX = (x: number) =>
    ((x - domain.xMin) / (domain.xMax - domain.xMin)) * width;
  const toPxY = (y: number) =>
    height - ((y - domain.yMin) / (domain.yMax - domain.yMin)) * height;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
  );
  parts.push(
    `<defs><clipPath id="gclip"><rect x="0" y="0" width="${width}" height="${height}" rx="10" ry="10"/></clipPath></defs>`
  );

  if (pal.bg !== "transparent") {
    parts.push(
      `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" ry="10" fill="${pal.bg}" stroke="${pal.border}" stroke-width="1"/>`
    );
  }

  parts.push(`<g clip-path="url(#gclip)">`);

  if (showGrid) {
    const stepX = niceTickStep(domain.xMax - domain.xMin);
    const stepY = niceTickStep(domain.yMax - domain.yMin);
    const startX = Math.ceil(domain.xMin / stepX) * stepX;
    const startY = Math.ceil(domain.yMin / stepY) * stepY;

    for (let gx = startX; gx <= domain.xMax; gx += stepX) {
      const px = toPxX(gx).toFixed(2);
      parts.push(
        `<line x1="${px}" y1="0" x2="${px}" y2="${height}" stroke="${pal.grid}" stroke-width="1"/>`
      );
    }
    for (let gy = startY; gy <= domain.yMax; gy += stepY) {
      const py = toPxY(gy).toFixed(2);
      parts.push(
        `<line x1="0" y1="${py}" x2="${width}" y2="${py}" stroke="${pal.grid}" stroke-width="1"/>`
      );
    }

    if (domain.yMin <= 0 && domain.yMax >= 0) {
      const py0 = toPxY(0).toFixed(2);
      parts.push(
        `<line x1="0" y1="${py0}" x2="${width}" y2="${py0}" stroke="${pal.axis}" stroke-width="1.4"/>`
      );
    }
    if (domain.xMin <= 0 && domain.xMax >= 0) {
      const px0 = toPxX(0).toFixed(2);
      parts.push(
        `<line x1="${px0}" y1="0" x2="${px0}" y2="${height}" stroke="${pal.axis}" stroke-width="1.4"/>`
      );
    }

    const axisY = Math.max(12, Math.min(height - 14, toPxY(0)));
    const axisX = Math.max(24, Math.min(width - 14, toPxX(0)));
    for (let gx = startX; gx <= domain.xMax; gx += stepX) {
      if (Math.abs(gx) < 1e-9) continue;
      parts.push(
        `<text x="${toPxX(gx).toFixed(1)}" y="${(axisY + 11).toFixed(
          1
        )}" fill="${pal.label}" font-size="10" font-family="sans-serif" text-anchor="middle">${formatTick(
          gx
        )}</text>`
      );
    }
    for (let gy = startY; gy <= domain.yMax; gy += stepY) {
      if (Math.abs(gy) < 1e-9) continue;
      parts.push(
        `<text x="${(axisX - 4).toFixed(1)}" y="${(toPxY(gy) + 3).toFixed(
          1
        )}" fill="${pal.label}" font-size="10" font-family="sans-serif" text-anchor="end">${formatTick(
          gy
        )}</text>`
      );
    }
  }

  const curveColors = [color, "#f43f5e", "#22c55e", "#facc15", "#a855f7"];

  compiled.forEach((eq, eqIdx) => {
    const stroke = eqIdx === 0 ? color : curveColors[eqIdx % curveColors.length];
    if (eq.kind === "explicit-y") {
      const steps = 360;
      const dx = (domain.xMax - domain.xMin) / steps;
      const ySpan = domain.yMax - domain.yMin;
      const dParts: string[] = [];
      let penDown = false;
      let prevY = 0;
      for (let i = 0; i <= steps; i++) {
        const x = domain.xMin + i * dx;
        const y = eq.evalY(x);
        if (!Number.isFinite(y)) {
          penDown = false;
          continue;
        }
        if (penDown && Math.abs(y - prevY) > ySpan * 0.85) {
          penDown = false;
        }
        const px = toPxX(x).toFixed(2);
        const py = toPxY(y).toFixed(2);
        dParts.push(`${penDown ? "L" : "M"}${px} ${py}`);
        penDown = true;
        prevY = y;
      }
      if (dParts.length > 0) {
        parts.push(
          `<path d="${dParts.join(" ")}" fill="none" stroke="${stroke}" stroke-width="${thickness}" stroke-linecap="round" stroke-linejoin="round"/>`
        );
      }
    } else if (eq.kind === "parametric") {
      const steps = 360;
      const dParts: string[] = [];
      let penDown = false;
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * Math.PI * 2;
        const x = eq.evalX(t);
        const y = eq.evalY(t);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          penDown = false;
          continue;
        }
        dParts.push(
          `${penDown ? "L" : "M"}${toPxX(x).toFixed(2)} ${toPxY(y).toFixed(2)}`
        );
        penDown = true;
      }
      if (dParts.length > 0) {
        parts.push(
          `<path d="${dParts.join(" ")}" fill="none" stroke="${stroke}" stroke-width="${thickness}" stroke-linecap="round"/>`
        );
      }
    } else {
      const segs = sampleImplicitSegments(eq.evalResidual, domain, 140);
      if (segs.length > 0) {
        const dParts = segs.map(
          (s) =>
            `M${toPxX(s.x1).toFixed(2)} ${toPxY(s.y1).toFixed(2)}L${toPxX(s.x2).toFixed(
              2
            )} ${toPxY(s.y2).toFixed(2)}`
        );
        parts.push(
          `<path d="${dParts.join("")}" fill="none" stroke="${stroke}" stroke-width="${thickness}" stroke-linecap="round"/>`
        );
      }
    }
  });

  if (points.length > 0) {
    if (connectPoints && points.length >= 2) {
      const d = points
        .map(
          ([x, y], i) =>
            `${i === 0 ? "M" : "L"}${toPxX(x).toFixed(2)} ${toPxY(y).toFixed(2)}`
        )
        .join(" ");
      parts.push(
        `<path d="${d}" fill="none" stroke="${color}" stroke-width="${Math.max(
          1.5,
          thickness * 0.85
        )}"/>`
      );
    }
    for (const [x, y] of points) {
      parts.push(
        `<circle cx="${toPxX(x).toFixed(2)}" cy="${toPxY(y).toFixed(2)}" r="${Math.max(
          3,
          thickness + 1.5
        )}" fill="${color}"/>`
      );
    }
  }

  parts.push(`</g></svg>`);
  const dataURL = `data:image/svg+xml;base64,${utf8ToBase64(parts.join(""))}` as DataURL;
  return { dataURL, width, height };
}
