import type {
  ExcalidrawElement,
  ExcalidrawLinearElement,
} from "@excalidraw/excalidraw/element/types";
import { parseCustomData } from "../core/customData";
import type { RulerState, SnapIndicator } from "../core/toolTypes";

export interface Point2D {
  x: number;
  y: number;
}

export interface SnapSegment {
  elementId: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface SnapCircle {
  elementId: string;
  cx: number;
  cy: number;
  r: number;
}

interface SnapCandidate {
  kind: SnapIndicator["kind"];
  x: number;
  y: number;
}

export function segmentSegmentIntersection(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): Point2D | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-8) return null;

  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;

  if (t >= -1e-4 && t <= 1 + 1e-4 && u >= -1e-4 && u <= 1 + 1e-4) {
    return {
      x: ax + t * rX,
      y: ay + t * rY,
    };
  }
  return null;
}

export function segmentCircleIntersections(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number
): Point2D[] {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-9) return [];

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return [];

  const sq = Math.sqrt(disc);
  const out: Point2D[] = [];
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  if (t1 >= -1e-4 && t1 <= 1 + 1e-4) {
    out.push({ x: ax + t1 * dx, y: ay + t1 * dy });
  }
  if (disc > 1e-6 && t2 >= -1e-4 && t2 <= 1 + 1e-4) {
    out.push({ x: ax + t2 * dx, y: ay + t2 * dy });
  }
  return out;
}

export function circleCircleIntersections(
  x0: number,
  y0: number,
  r0: number,
  x1: number,
  y1: number,
  r1: number
): Point2D[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6 || d > r0 + r1 + 1e-4 || d < Math.abs(r0 - r1) - 1e-4) {
    return [];
  }
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const hSq = Math.max(0, r0 * r0 - a * a);
  const h = Math.sqrt(hSq);
  const xm = x0 + (a * dx) / d;
  const ym = y0 + (a * dy) / d;
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  if (h < 1e-4) {
    return [{ x: xm, y: ym }];
  }
  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

export class SpatialSnapIndex {
  private cellSize = 80;
  private buckets = new Map<string, SnapCandidate[]>();
  private segments: SnapSegment[] = [];
  private circles: SnapCircle[] = [];

  private bucketKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  private addCandidate(c: SnapCandidate): void {
    const bx = Math.floor(c.x / this.cellSize);
    const by = Math.floor(c.y / this.cellSize);
    const key = this.bucketKey(bx, by);
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }
    list.push(c);
  }

  rebuild(elements: readonly ExcalidrawElement[]): void {
    this.buckets.clear();
    this.segments = [];
    this.circles = [];

    for (const el of elements) {
      if (el.isDeleted) continue;
      const custom = parseCustomData(el.customData);
      if (
        custom?.kind === "page-frame" ||
        custom?.kind === "fill-region" ||
        custom?.kind === "dimension-length" ||
        custom?.kind === "dimension-angle"
      ) {
        continue;
      }

      if (el.type === "line" || el.type === "arrow") {
        const lin = el as ExcalidrawLinearElement;
        const pts = lin.points;
        const isArcOrCircle =
          custom?.kind === "geometry" &&
          (custom.primitive === "arc" || custom.primitive === "circle") &&
          custom.center &&
          typeof custom.radius === "number";

        if (isArcOrCircle && custom.center && custom.radius) {
          const cx = custom.center.x;
          const cy = custom.center.y;
          const r = custom.radius;
          this.circles.push({ elementId: el.id, cx, cy, r });

          // Center & arc quadrants
          this.addCandidate({ kind: "midpoint", x: cx, y: cy });
          this.addCandidate({ kind: "quadrant", x: cx + r, y: cy });
          this.addCandidate({ kind: "quadrant", x: cx - r, y: cy });
          this.addCandidate({ kind: "quadrant", x: cx, y: cy + r });
          this.addCandidate({ kind: "quadrant", x: cx, y: cy - r });

          if (pts.length >= 2) {
            this.addCandidate({
              kind: "endpoint",
              x: el.x + pts[0][0],
              y: el.y + pts[0][1],
            });
            this.addCandidate({
              kind: "endpoint",
              x: el.x + pts[pts.length - 1][0],
              y: el.y + pts[pts.length - 1][1],
            });
          }
          continue;
        }

        for (let i = 0; i < pts.length; i++) {
          const wx = el.x + pts[i][0];
          const wy = el.y + pts[i][1];
          this.addCandidate({ kind: "endpoint", x: wx, y: wy });
          if (i < pts.length - 1) {
            const nx = el.x + pts[i + 1][0];
            const ny = el.y + pts[i + 1][1];
            this.segments.push({ elementId: el.id, ax: wx, ay: wy, bx: nx, by: ny });
            this.addCandidate({
              kind: "midpoint",
              x: (wx + nx) / 2,
              y: (wy + ny) / 2,
            });
          }
        }
      } else if (el.type === "rectangle") {
        const x0 = el.x;
        const y0 = el.y;
        const x1 = el.x + el.width;
        const y1 = el.y + el.height;
        const corners: Point2D[] = [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ];
        for (let i = 0; i < 4; i++) {
          const a = corners[i];
          const b = corners[(i + 1) % 4];
          this.addCandidate({ kind: "endpoint", x: a.x, y: a.y });
          this.addCandidate({
            kind: "midpoint",
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
          });
          this.segments.push({
            elementId: el.id,
            ax: a.x,
            ay: a.y,
            bx: b.x,
            by: b.y,
          });
        }
      } else if (el.type === "ellipse") {
        const cx = el.x + el.width / 2;
        const cy = el.y + el.height / 2;
        const rx = el.width / 2;
        const ry = el.height / 2;
        this.addCandidate({ kind: "midpoint", x: cx, y: cy });
        this.addCandidate({ kind: "quadrant", x: cx + rx, y: cy });
        this.addCandidate({ kind: "quadrant", x: cx - rx, y: cy });
        this.addCandidate({ kind: "quadrant", x: cx, y: cy + ry });
        this.addCandidate({ kind: "quadrant", x: cx, y: cy - ry });
        if (Math.abs(rx - ry) < 2) {
          this.circles.push({ elementId: el.id, cx, cy, r: (rx + ry) / 2 });
        }
      }
    }

    // Compute intersections (segments vs segments, segments vs circles, circles vs circles)
    for (let i = 0; i < this.segments.length; i++) {
      const s1 = this.segments[i];
      for (let j = i + 1; j < this.segments.length; j++) {
        const s2 = this.segments[j];
        if (s1.elementId === s2.elementId) continue;
        const hit = segmentSegmentIntersection(
          s1.ax,
          s1.ay,
          s1.bx,
          s1.by,
          s2.ax,
          s2.ay,
          s2.bx,
          s2.by
        );
        if (hit) {
          this.addCandidate({ kind: "intersection", x: hit.x, y: hit.y });
        }
      }

      for (const c of this.circles) {
        if (c.elementId === s1.elementId) continue;
        const hits = segmentCircleIntersections(
          s1.ax,
          s1.ay,
          s1.bx,
          s1.by,
          c.cx,
          c.cy,
          c.r
        );
        for (const h of hits) {
          this.addCandidate({ kind: "intersection", x: h.x, y: h.y });
        }
      }
    }

    for (let i = 0; i < this.circles.length; i++) {
      for (let j = i + 1; j < this.circles.length; j++) {
        const c1 = this.circles[i];
        const c2 = this.circles[j];
        const hits = circleCircleIntersections(c1.cx, c1.cy, c1.r, c2.cx, c2.cy, c2.r);
        for (const h of hits) {
          this.addCandidate({ kind: "intersection", x: h.x, y: h.y });
        }
      }
    }
  }

  query(
    pt: Point2D,
    opts: {
      enabled: boolean;
      thresholdScene: number;
      ruler?: RulerState;
      gridSize?: number;
    }
  ): { point: Point2D; snap: SnapIndicator | null } {
    if (!opts.enabled) {
      return { point: pt, snap: null };
    }

    const bx = Math.floor(pt.x / this.cellSize);
    const by = Math.floor(pt.y / this.cellSize);

    // Priority: intersection > endpoint > quadrant > midpoint
    const priority: Record<SnapIndicator["kind"], number> = {
      intersection: 4,
      endpoint: 3,
      quadrant: 2,
      midpoint: 1,
      ruler: 0,
      grid: 0,
    };

    let best: SnapCandidate | null = null;
    let bestScore = Infinity;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const list = this.buckets.get(this.bucketKey(bx + ox, by + oy));
        if (!list) continue;
        for (const cand of list) {
          const d = Math.hypot(cand.x - pt.x, cand.y - pt.y);
          if (d <= opts.thresholdScene) {
            const weighted = d - priority[cand.kind] * 1.25;
            if (weighted < bestScore) {
              bestScore = weighted;
              best = cand;
            }
          }
        }
      }
    }

    if (best) {
      return {
        point: { x: best.x, y: best.y },
        snap: { kind: best.kind, x: best.x, y: best.y },
      };
    }

    // Ruler edge snap
    if (opts.ruler?.active) {
      const rad = (opts.ruler.angleDeg * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const dx = pt.x - opts.ruler.x;
      const dy = pt.y - opts.ruler.y;
      const along = dx * ux + dy * uy;
      const perp = -dx * uy + dy * ux;
      if (
        along >= -8 &&
        along <= opts.ruler.lengthPx + 8 &&
        Math.abs(perp) <= opts.thresholdScene * 1.2
      ) {
        const sx = opts.ruler.x + Math.max(0, Math.min(opts.ruler.lengthPx, along)) * ux;
        const sy = opts.ruler.y + Math.max(0, Math.min(opts.ruler.lengthPx, along)) * uy;
        return {
          point: { x: sx, y: sy },
          snap: { kind: "ruler", x: sx, y: sy },
        };
      }
    }

    // Optional grid snap
    if (opts.gridSize && opts.gridSize > 4) {
      const gx = Math.round(pt.x / opts.gridSize) * opts.gridSize;
      const gy = Math.round(pt.y / opts.gridSize) * opts.gridSize;
      if (Math.hypot(gx - pt.x, gy - pt.y) <= opts.thresholdScene * 0.55) {
        return {
          point: { x: gx, y: gy },
          snap: { kind: "grid", x: gx, y: gy },
        };
      }
    }

    return { point: pt, snap: null };
  }
}
