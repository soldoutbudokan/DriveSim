/**
 * Triangle soup: per-group lists of triangles with full vertex attributes
 * (position, normal, uv0, uv1). Vehicle bodies are built as the +x half in
 * soup form, cut (arches, openings) with the clip helpers, then mirrored
 * and packed into BufferGeometries. Also a small ray probe for placing
 * parts exactly on the body surface.
 */

import * as THREE from 'three';
import { ATTR, type CVert, type Poly2, bbox, fan, splitByRegion } from './clip';

export type Tri = [Float64Array, Float64Array, Float64Array];

export class Soup {
  readonly groups = new Map<string, Tri[]>();

  list(g: string): Tri[] {
    let l = this.groups.get(g);
    if (!l) {
      l = [];
      this.groups.set(g, l);
    }
    return l;
  }

  add(g: string, a: Float64Array, b: Float64Array, c: Float64Array): void {
    this.list(g).push([a, b, c]);
  }

  /** Add a triangle from plain positions with a flat normal and constant uv. */
  addFlat(g: string, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, uv: [number, number] = [0, 0]): void {
    const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
    if (n.lengthSq() < 1e-16) return;
    n.normalize();
    const mk = (p: THREE.Vector3): Float64Array => vtx(p.x, p.y, p.z, n.x, n.y, n.z, uv[0], uv[1], 0, 0);
    this.add(g, mk(p0), mk(p1), mk(p2));
  }

  /**
   * Cut every triangle of `groups` by a 2-D region (union of convex CCW
   * pieces) in the projection `proj` (return null to leave a triangle
   * untouched). Inside parts are dropped or moved to group `into`.
   */
  cut(groups: string[], proj: (a: Float64Array) => [number, number] | null, pieces: Poly2[], into: string | null = null, filter?: (t: Tri) => boolean): void {
    const all: Poly2 = [];
    for (const p of pieces) all.push(...p);
    const bb = bbox(all);
    for (const g of groups) {
      const src = this.groups.get(g);
      if (!src) continue;
      const keep: Tri[] = [];
      for (const t of src) {
        if (filter && !filter(t)) {
          keep.push(t);
          continue;
        }
        const pr = t.map(proj);
        if (pr.some((p) => p === null)) {
          keep.push(t);
          continue;
        }
        const verts: CVert[] = t.map((a, i) => ({ u: pr[i]![0], v: pr[i]![1], a }));
        // projected-degenerate triangles: classify by centroid only
        const ar = (verts[1].u - verts[0].u) * (verts[2].v - verts[0].v) - (verts[2].u - verts[0].u) * (verts[1].v - verts[0].v);
        if (Math.abs(ar) < 1e-10) {
          const cu = (verts[0].u + verts[1].u + verts[2].u) / 3;
          const cv = (verts[0].v + verts[1].v + verts[2].v) / 3;
          const inside = pieces.some((pc) => convexContains(pc, cu, cv));
          if (!inside) keep.push(t);
          else if (into) this.list(into).push(t);
          continue;
        }
        // keep winding: CVert loops come out in input order
        const r = splitByRegion(ar > 0 ? verts : [verts[0], verts[2], verts[1]], pieces, bb);
        const flip = ar <= 0;
        for (const tri of fan(r.outside)) keep.push(toTri(tri, flip));
        if (into) for (const tri of fan(r.inside)) this.list(into).push(toTri(tri, flip));
      }
      this.groups.set(g, keep);
    }
  }

  /** Move triangles matching `pred` from group `from` to group `to`. */
  move(from: string, to: string, pred: (t: Tri) => boolean): void {
    const src = this.groups.get(from);
    if (!src) return;
    const keep: Tri[] = [];
    const dst = this.list(to);
    for (const t of src) (pred(t) ? dst : keep).push(t);
    this.groups.set(from, keep);
  }

  count(): number {
    let n = 0;
    for (const l of this.groups.values()) n += l.length;
    return n;
  }
}

function convexContains(poly: Poly2, x: number, y: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) return false;
  }
  return true;
}

function toTri(t: CVert[], flip: boolean): Tri {
  return flip ? [t[0].a, t[2].a, t[1].a] : [t[0].a, t[1].a, t[2].a];
}

export function vtx(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u0: number, v0: number, u1: number, v1: number): Float64Array {
  const a = new Float64Array(ATTR);
  a[0] = px;
  a[1] = py;
  a[2] = pz;
  a[3] = nx;
  a[4] = ny;
  a[5] = nz;
  a[6] = u0;
  a[7] = v0;
  a[8] = u1;
  a[9] = v1;
  return a;
}

/**
 * Pack triangle lists into a BufferGeometry (position, normal, uv, uv1).
 * `mirror` adds the x-mirrored copy (winding flipped) for symmetric bodies.
 */
export function toGeometry(tris: Tri[], mirror: boolean): THREE.BufferGeometry {
  const n = tris.length * (mirror ? 2 : 1) * 3;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const uv1 = new Float32Array(n * 2);
  let k = 0;
  const put = (a: Float64Array, sx: number): void => {
    pos[k * 3] = a[0] * sx;
    pos[k * 3 + 1] = a[1];
    pos[k * 3 + 2] = a[2];
    nrm[k * 3] = a[3] * sx;
    nrm[k * 3 + 1] = a[4];
    nrm[k * 3 + 2] = a[5];
    uv[k * 2] = a[6];
    uv[k * 2 + 1] = a[7];
    uv1[k * 2] = a[8];
    uv1[k * 2 + 1] = a[9];
    k++;
  };
  for (const t of tris) {
    put(t[0], 1);
    put(t[1], 1);
    put(t[2], 1);
  }
  if (mirror) {
    for (const t of tris) {
      put(t[0], -1);
      put(t[2], -1);
      put(t[1], -1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ */
/* surface probe                                                       */
/* ------------------------------------------------------------------ */

export interface Hit {
  p: THREE.Vector3;
  n: THREE.Vector3;
  t: number;
}

/**
 * Ray probe against a set of +x-half triangles, bucketed by y (for
 * horizontal rays) and by z (for rays in the y/x plane), so a few thousand
 * probes over a 20k-triangle body stay cheap. Queries with x < 0 use the
 * mirror symmetry.
 */
export class Probe {
  private readonly tris: Tri[];
  private readonly byY = new Map<number, number[]>();
  private readonly byZ = new Map<number, number[]>();
  private static readonly CELL = 0.02;

  constructor(tris: Tri[]) {
    this.tris = tris;
    const C = Probe.CELL;
    tris.forEach((t, i) => {
      const ys = [t[0][1], t[1][1], t[2][1]];
      const zs = [t[0][2], t[1][2], t[2][2]];
      for (let b = Math.floor(Math.min(...ys) / C); b <= Math.floor(Math.max(...ys) / C); b++) {
        let l = this.byY.get(b);
        if (!l) this.byY.set(b, (l = []));
        l.push(i);
      }
      for (let b = Math.floor(Math.min(...zs) / C); b <= Math.floor(Math.max(...zs) / C); b++) {
        let l = this.byZ.get(b);
        if (!l) this.byZ.set(b, (l = []));
        l.push(i);
      }
    });
  }

  /** Cast a ray; picks the y bucket when the ray is horizontal, else the z bucket (ray must stay in one). */
  cast(o: THREE.Vector3, d: THREE.Vector3, maxT = 10): Hit | null {
    const mx = o.x < 0 ? -1 : 1;
    const ox = o.x * mx;
    const dx = d.x * mx;
    const C = Probe.CELL;
    let cand: number[] | undefined;
    if (Math.abs(d.y) < 1e-6) cand = this.byY.get(Math.floor(o.y / C));
    else if (Math.abs(d.z) < 1e-6) cand = this.byZ.get(Math.floor(o.z / C));
    else cand = [...this.tris.keys()];
    if (!cand) return null;
    let best: Hit | null = null;
    for (const i of cand) {
      const t = this.tris[i];
      const r = rayTri(ox, o.y, o.z, dx, d.y, d.z, t);
      if (r && r[0] > 1e-5 && r[0] < maxT && (!best || r[0] < best.t)) {
        const [tt, u, v] = r;
        const w = 1 - u - v;
        const n = new THREE.Vector3(
          (t[0][3] * w + t[1][3] * u + t[2][3] * v) * mx,
          t[0][4] * w + t[1][4] * u + t[2][4] * v,
          t[0][5] * w + t[1][5] * u + t[2][5] * v,
        ).normalize();
        best = { p: new THREE.Vector3(o.x + d.x * tt, o.y + d.y * tt, o.z + d.z * tt), n, t: tt };
      }
    }
    return best;
  }
}

function rayTri(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t: Tri): [number, number, number] | null {
  const a = t[0];
  const b = t[1];
  const c = t[2];
  const e1x = b[0] - a[0];
  const e1y = b[1] - a[1];
  const e1z = b[2] - a[2];
  const e2x = c[0] - a[0];
  const e2y = c[1] - a[1];
  const e2z = c[2] - a[2];
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const sx = ox - a[0];
  const sy = oy - a[1];
  const sz = oz - a[2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -1e-6 || u > 1 + 1e-6) return null;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-6 || u + v > 1 + 1e-6) return null;
  const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return [tt, u, v];
}
