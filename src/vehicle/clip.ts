/**
 * Triangle clipping in a 2-D projection of a 3-D mesh. Used to cut crisp
 * openings into a car body (wheel arches, grille / intake openings, lamp
 * pockets, plate recesses) independently of the body tessellation: every
 * triangle carries its 3-D attributes, the cut runs exactly along the
 * outline, and new vertices interpolate position / normal / uv linearly
 * along the (flat) triangle, so the result is watertight with the rest.
 */

/** A vertex: 2-D projected coords + interleaved attributes (pos3, nrm3, uv2, uv2). */
export interface CVert {
  u: number;
  v: number;
  a: Float64Array;
}

export type Poly2 = Array<[number, number]>;

export const ATTR = 10; // px py pz nx ny nz u0 v0 u1 v1

function lerpV(p: CVert, q: CVert, t: number): CVert {
  const a = new Float64Array(ATTR);
  for (let i = 0; i < ATTR; i++) a[i] = p.a[i] + (q.a[i] - p.a[i]) * t;
  return { u: p.u + (q.u - p.u) * t, v: p.v + (q.v - p.v) * t, a };
}

/** Signed area ×2 (positive = CCW). */
export function area2(poly: Poly2): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    s += x0 * y1 - x1 * y0;
  }
  return s;
}

export function ccw(poly: Poly2): Poly2 {
  return area2(poly) < 0 ? [...poly].reverse() : poly;
}

/** Keep the part of `pts` on the left of the directed edge a→b (or the right if `keepRight`). */
function clipHalf(pts: CVert[], ax: number, ay: number, bx: number, by: number, keepRight: boolean): CVert[] {
  const out: CVert[] = [];
  const ex = bx - ax;
  const ey = by - ay;
  const side = (p: CVert): number => {
    const s = ex * (p.v - ay) - ey * (p.u - ax);
    return keepRight ? -s : s;
  };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      out.push(lerpV(p, q, t));
    }
  }
  return out;
}

function polyArea(pts: CVert[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    s += p.u * q.v - q.u * p.v;
  }
  return Math.abs(s) / 2;
}

function bboxOverlap(tri: CVert[], bb: [number, number, number, number]): boolean {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of tri) {
    u0 = Math.min(u0, p.u);
    u1 = Math.max(u1, p.u);
    v0 = Math.min(v0, p.v);
    v1 = Math.max(v1, p.v);
  }
  return !(u1 < bb[0] || u0 > bb[2] || v1 < bb[1] || v0 > bb[3]);
}

export function bbox(poly: Poly2): [number, number, number, number] {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [u, v] of poly) {
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  return [u0, v0, u1, v1];
}

/** Convex polygon (CCW) clip: returns [inside pieces, outside pieces] (each a convex vertex loop). */
export function splitByConvex(tri: CVert[], poly: Poly2): { inside: CVert[][]; outside: CVert[][] } {
  const inside: CVert[][] = [];
  const outside: CVert[][] = [];
  let rest = tri;
  for (let i = 0; i < poly.length && rest.length >= 3; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const out = clipHalf(rest, ax, ay, bx, by, true);
    if (out.length >= 3 && polyArea(out) > 1e-12) outside.push(out);
    rest = clipHalf(rest, ax, ay, bx, by, false);
  }
  if (rest.length >= 3 && polyArea(rest) > 1e-12) inside.push(rest);
  return { inside, outside };
}

/**
 * Split a triangle by a region given as a union of disjoint convex CCW
 * pieces (e.g. a triangulated concave outline).
 */
export function splitByRegion(tri: CVert[], pieces: Poly2[], bb: [number, number, number, number]): { inside: CVert[][]; outside: CVert[][] } {
  if (!bboxOverlap(tri, bb)) return { inside: [], outside: [tri] };
  const inside: CVert[][] = [];
  let outside: CVert[][] = [tri];
  for (const piece of pieces) {
    const next: CVert[][] = [];
    for (const part of outside) {
      const r = splitByConvex(part, piece);
      inside.push(...r.inside);
      next.push(...r.outside);
    }
    outside = next;
    if (!outside.length) break;
  }
  return { inside, outside };
}

/** Fan-triangulate convex loops into triangles. */
export function fan(loops: CVert[][]): CVert[][] {
  const out: CVert[][] = [];
  for (const l of loops) for (let i = 1; i < l.length - 1; i++) out.push([l[0], l[i], l[i + 1]]);
  return out;
}

/** Point-in-polygon (even-odd). */
export function inPoly(poly: Poly2, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Rounded-rectangle / rounded-polygon outline helper: rounds every corner of `poly` with radius r (n segments). */
export function roundPoly(poly: Poly2, r: number | number[], n = 4): Poly2 {
  const out: Poly2 = [];
  const N = poly.length;
  for (let i = 0; i < N; i++) {
    const p0 = poly[(i - 1 + N) % N];
    const p1 = poly[i];
    const p2 = poly[(i + 1) % N];
    const rr = Array.isArray(r) ? r[i] : r;
    const d0 = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]);
    const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k = Math.min(rr, d0 * 0.45, d2 * 0.45);
    if (k <= 1e-6) {
      out.push(p1);
      continue;
    }
    const a: [number, number] = [p1[0] + ((p0[0] - p1[0]) / d0) * k, p1[1] + ((p0[1] - p1[1]) / d0) * k];
    const b: [number, number] = [p1[0] + ((p2[0] - p1[0]) / d2) * k, p1[1] + ((p2[1] - p1[1]) / d2) * k];
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const w = 1 - t;
      out.push([w * w * a[0] + 2 * w * t * p1[0] + t * t * b[0], w * w * a[1] + 2 * w * t * p1[1] + t * t * b[1]]);
    }
  }
  return out;
}
