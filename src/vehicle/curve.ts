/**
 * 1-D profile curves for vehicle design: monotone cubic Hermite
 * (Fritsch–Carlson) through anchors, so side-view and plan-view lines stay
 * smooth without the overshoot wiggles of plain Catmull-Rom. An anchor can
 * be flagged as a sharp corner (tangent break), e.g. where a windshield
 * meets the roof or a bumper face meets the hood.
 */

/** [x, y] anchor, or [x, y, 1] for a sharp corner at that anchor. */
export type CAnchor = readonly [number, number] | readonly [number, number, number];

export class Curve {
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  /** Tangent leaving each anchor to the left / right. */
  private readonly mL: Float64Array;
  private readonly mR: Float64Array;

  constructor(anchors: readonly CAnchor[]) {
    const pts = [...anchors].sort((a, b) => a[0] - b[0]);
    const n = pts.length;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.mL = new Float64Array(n);
    this.mR = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.xs[i] = pts[i][0];
      this.ys[i] = pts[i][1];
    }
    if (n < 2) return;
    const d: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = this.xs[i + 1] - this.xs[i];
      d.push(dx > 1e-9 ? (this.ys[i + 1] - this.ys[i]) / dx : 0);
    }
    for (let i = 0; i < n; i++) {
      const sharp = pts[i].length > 2 && pts[i][2] === 1;
      if (i === 0) {
        this.mL[i] = this.mR[i] = d[0];
      } else if (i === n - 1) {
        this.mL[i] = this.mR[i] = d[n - 2];
      } else if (sharp) {
        this.mL[i] = d[i - 1];
        this.mR[i] = d[i];
      } else if (d[i - 1] * d[i] <= 0) {
        this.mL[i] = this.mR[i] = 0;
      } else {
        // weighted harmonic mean (Fritsch–Butland) keeps it monotone
        const h0 = this.xs[i] - this.xs[i - 1];
        const h1 = this.xs[i + 1] - this.xs[i];
        const w1 = 2 * h1 + h0;
        const w2 = h1 + 2 * h0;
        const m = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
        this.mL[i] = this.mR[i] = m;
      }
    }
  }

  at(x: number): number {
    const xs = this.xs;
    const n = xs.length;
    if (n === 0) return 0;
    if (n === 1 || x <= xs[0]) return this.ys[0];
    if (x >= xs[n - 1]) return this.ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid;
      else hi = mid;
    }
    const h = xs[hi] - xs[lo];
    if (h < 1e-12) return this.ys[lo];
    const t = (x - xs[lo]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * this.ys[lo] + h10 * h * this.mR[lo] + h01 * this.ys[hi] + h11 * h * this.mL[hi];
  }

  /** Numerical slope dy/dx. */
  slope(x: number, eps = 1e-3): number {
    return (this.at(x + eps) - this.at(x - eps)) / (2 * eps);
  }

  /** New curve with x and y scaled and offset (design re-proportioning). */
  map(sx: number, sy: number, oy = 0): Curve {
    const a: CAnchor[] = [];
    for (let i = 0; i < this.xs.length; i++) a.push([this.xs[i] * sx, this.ys[i] * sy + oy]);
    const c = new Curve(a);
    // keep the original tangents (scaled), so sharp corners survive
    for (let i = 0; i < this.xs.length; i++) {
      c.mL[i] = this.mL[i] * (sy / sx);
      c.mR[i] = this.mR[i] * (sy / sx);
    }
    return c;
  }
}

/** Curve from anchors. */
export const curve = (a: readonly CAnchor[]): Curve => new Curve(a);
/** Constant curve. */
export const flat = (v: number): Curve => new Curve([[-1000, v], [1000, v]]);

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
