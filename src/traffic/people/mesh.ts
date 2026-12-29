/**
 * Procedural mesh toolkit for people and bicycles: a vertex accumulator
 * with skin weights, a "paint" (colour region + shade + PBR) per vertex,
 * and a superellipse loft — rings of points swept along a path — which is
 * how every limb, garment, shoe, hair shell and bike tube is built. Lofts
 * compute smooth normals from their own grid (wrapping around the ring), so
 * there are no seams where the ring closes.
 */

import * as THREE from 'three';
import { Region } from './look';

/** Up to four (boneIndex, weight) pairs; normalised on write. */
export type BoneW = ReadonlyArray<readonly [number, number]>;

/** Per-vertex surface description. Colour is resolved later per person from `region`. */
export interface Paint {
  /** Colour region id (see `Region` in look.ts). */
  region: number;
  /** Multiplier on the region colour (baked AO, seams, sole stripes). */
  shade: number;
  rough: number;
  metal: number;
  /** Surface detail: 0 none, 0.5 woven cloth, 1 hair strands. Derived from the region when absent. */
  kind?: number;
  /** 0 at the loose ends of hair … 1 in the body of it (strand tips are cut out). */
  tip?: number;
}

export const paint = (region: number, rough = 0.85, shade = 1, metal = 0): Paint => ({ region, shade, rough, metal });

export class MeshBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly region: number[] = [];
  readonly shade: number[] = [];
  readonly pbr: number[] = [];
  readonly si: number[] = [];
  readonly sw: number[] = [];
  readonly index: number[] = [];
  /** UV used by every vertex that is not explicitly mapped (a white texel of the atlas). */
  static readonly WHITE_UV: readonly [number, number] = [0.995, 0.5];

  get count(): number {
    return this.pos.length / 3;
  }

  vertex(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, pt: Paint, w: BoneW): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.region.push(pt.region);
    this.shade.push(pt.shade);
    this.pbr.push(pt.rough, pt.metal, pt.kind ?? (pt.region === Region.hair || pt.region === Region.beard ? (pt.rough > 0.9 ? 0.5 : 1) : pt.region !== Region.skin && pt.rough > 0.7 ? 0.5 : 0), pt.tip ?? 1);
    let total = 0;
    for (let i = 0; i < w.length && i < 4; i++) total += w[i][1];
    for (let i = 0; i < 4; i++) {
      const e = w[i];
      this.si.push(e ? e[0] : 0);
      this.sw.push(e && total > 0 ? e[1] / total : i === 0 && !e ? 1 : 0);
    }
    return this.count - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }

  /** Static (non-skinned) geometry: position, normal, uv, pbr. */
  toStaticGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('pbr', new THREE.BufferAttribute(new Uint8Array(this.pbr.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255))), 4, true));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    return g;
  }

  /** Skinned geometry: static attributes + skinIndex/skinWeight. */
  toSkinnedGeometry(): THREE.BufferGeometry {
    const g = this.toStaticGeometry();
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    return g;
  }
}

/* ------------------------------------------------------------------ */
/* Loft                                                                */
/* ------------------------------------------------------------------ */

export interface Ring {
  /** Ring centre. */
  c: THREE.Vector3;
  /** Unit "side" axis (theta = +90°). */
  u: THREE.Vector3;
  /** Unit "front" axis (theta = 0). */
  v: THREE.Vector3;
  /** Half extent along +u / -u. */
  rx: number;
  /** Half extent along +v (front). */
  rf: number;
  /** Half extent along -v (back); defaults to rf. */
  rb?: number;
  /** Half extent along -u when the ring is asymmetric; defaults to rx. */
  rxn?: number;
  /** Superellipse exponent: 2 = ellipse, larger = boxier. */
  n?: number;
  /** Extra radial offset in metres as a function of theta (facial features, quilting…). */
  bump?: (theta: number) => number;
}

export interface LoftOpts {
  /** Segments around each ring. */
  seg: number;
  paint: Paint | ((ring: number, theta: number, p: THREE.Vector3) => Paint);
  weights: BoneW | ((ring: number, theta: number, p: THREE.Vector3) => BoneW);
  /** Close the first / last ring with a pole vertex pushed out along the loft axis by this distance (metres; 0 = flat cap). */
  capStart?: number;
  capEnd?: number;
  /** Explicit UV per vertex (default: atlas white texel). */
  uv?: (ring: number, theta: number) => readonly [number, number];
  /** Theta of the duplicated seam column (default PI = back). */
  seam?: number;
  /** Build inward-facing (lining) surface instead of outward. */
  inward?: boolean;
  /** Restrict theta to [from, to] (open strip, no wrap). */
  arc?: readonly [number, number];
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Superellipse point on a ring at angle theta (0 = front, +PI/2 = +u side). */
export function ringPoint(r: Ring, theta: number, out: THREE.Vector3): THREE.Vector3 {
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const e = 2 / (r.n ?? 2);
  const xs = s >= 0 ? r.rx : r.rxn ?? r.rx;
  const zs = c >= 0 ? r.rf : r.rb ?? r.rf;
  let x = Math.sign(s) * Math.pow(Math.abs(s), e) * xs;
  let z = Math.sign(c) * Math.pow(Math.abs(c), e) * zs;
  if (r.bump) {
    const b = r.bump(theta);
    if (b !== 0) {
      const l = Math.hypot(x, z) || 1;
      x += (x / l) * b;
      z += (z / l) * b;
    }
  }
  return out.copy(r.c).addScaledVector(r.u, x).addScaledVector(r.v, z);
}

/** Options for a generic grid surface. */
export interface GridOpts {
  paint: Paint | ((row: number, col: number, p: THREE.Vector3) => Paint);
  weights: BoneW | ((row: number, col: number, p: THREE.Vector3) => BoneW);
  /** Columns wrap around (the last column duplicates the first for UVs). */
  closed: boolean;
  /** A point inside the surface for each row (orientation + degenerate-normal fallback). */
  inside: (row: number) => THREE.Vector3;
  uv?: (row: number, col: number) => readonly [number, number];
  inward?: boolean;
}

/**
 * Triangulate a rows × cols grid of points with smooth finite-difference
 * normals (wrapping across the seam for closed grids). Orientation is chosen
 * so normals point away from `inside` (or toward it for linings).
 */
export function grid(mb: MeshBuilder, P: THREE.Vector3[][], o: GridOpts): number {
  const R = P.length;
  const C = P[0].length;
  const seg = C - 1;
  const at = (i: number, j: number): THREE.Vector3 => P[i][j];
  const mid = Math.floor(R / 2);
  const i0 = Math.max(0, mid - 1);
  const i1 = Math.min(R - 1, mid + 1);
  const jm = Math.max(1, Math.floor(seg / 4));
  _a.subVectors(at(mid, Math.min(seg, jm + 1)), at(mid, jm - 1));
  _b.subVectors(at(i1, jm), at(i0, jm));
  _n.crossVectors(_a, _b);
  const outward = _n.dot(_b.subVectors(at(mid, jm), o.inside(mid))) >= 0;
  const flip = outward === !!o.inward;
  const base = mb.count;
  const wFn = typeof o.weights === 'function' ? o.weights : null;
  const pFn = typeof o.paint === 'function' ? o.paint : null;
  const n = new THREE.Vector3();
  for (let i = 0; i < R; i++) {
    for (let j = 0; j < C; j++) {
      const p = at(i, j);
      let jPrev = j - 1;
      let jNext = j + 1;
      if (!o.closed) {
        jPrev = Math.max(0, jPrev);
        jNext = Math.min(seg, jNext);
      } else {
        if (jPrev < 0) jPrev = seg - 1;
        if (jNext > seg) jNext = 1;
      }
      _a.subVectors(at(i, jNext), at(i, jPrev));
      const iPrev = Math.max(0, i - 1);
      const iNext = Math.min(R - 1, i + 1);
      _b.subVectors(at(iNext, j), at(iPrev, j));
      n.crossVectors(_a, _b);
      if (flip) n.negate();
      if (n.lengthSq() < 1e-14) {
        n.subVectors(p, o.inside(i));
        if (o.inward) n.negate();
      }
      n.normalize();
      const uv = o.uv ? o.uv(i, j) : MeshBuilder.WHITE_UV;
      mb.vertex(p, n, uv[0], uv[1], pFn ? pFn(i, j, p) : (o.paint as Paint), wFn ? wFn(i, j, p) : (o.weights as BoneW));
    }
  }
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = base + i * C + j;
      const b = a + 1;
      const c = a + C;
      const d = c + 1;
      if (!flip) {
        mb.tri(a, b, d);
        mb.tri(a, d, c);
      } else {
        mb.tri(a, d, b);
        mb.tri(a, c, d);
      }
    }
  }
  return base;
}

/** Sweep rings into a skinned surface. Returns the first vertex index. */
export function loft(mb: MeshBuilder, rings: Ring[], o: LoftOpts): number {
  const seg = o.seg;
  const open = !!o.arc;
  const t0 = o.arc ? o.arc[0] : (o.seam ?? Math.PI) - Math.PI * 2;
  const span = o.arc ? o.arc[1] - o.arc[0] : Math.PI * 2;
  const R = rings.length;
  const theta = (j: number): number => t0 + (span * j) / seg;
  const P: THREE.Vector3[][] = [];
  for (let i = 0; i < R; i++) {
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= seg; j++) row.push(ringPoint(rings[i], theta(j), new THREE.Vector3()));
    P.push(row);
  }
  const pFn = typeof o.paint === 'function' ? o.paint : null;
  const wFn = typeof o.weights === 'function' ? o.weights : null;
  const uvFn = o.uv;
  const base = grid(mb, P, {
    closed: !open,
    inward: o.inward,
    inside: (i) => rings[i].c,
    paint: pFn ? (i, j, p) => pFn(i, theta(j), p) : (o.paint as Paint),
    weights: wFn ? (i, j, p) => wFn(i, theta(j), p) : (o.weights as BoneW),
    uv: uvFn ? (i, j) => uvFn(i, theta(j)) : undefined,
  });
  // orientation as decided by grid(): recompute the same way for the caps
  const cols = seg + 1;
  const probeA = base + Math.floor(R / 2) * cols + Math.max(1, Math.floor(seg / 4));
  const nx = mb.nor[probeA * 3];
  const ny = mb.nor[probeA * 3 + 1];
  const nz = mb.nor[probeA * 3 + 2];
  const pm = P[Math.floor(R / 2)][Math.max(1, Math.floor(seg / 4))];
  const cm = rings[Math.floor(R / 2)].c;
  const pointsOut = nx * (pm.x - cm.x) + ny * (pm.y - cm.y) + nz * (pm.z - cm.z) >= 0;
  // flip == true when triangles were emitted reversed relative to cross(dTheta, dRing)
  _a.subVectors(P[Math.floor(R / 2)][Math.min(seg, Math.floor(seg / 4) + 1)], P[Math.floor(R / 2)][Math.max(0, Math.floor(seg / 4) - 1)]);
  _b.subVectors(P[Math.min(R - 1, Math.floor(R / 2) + 1)][Math.floor(seg / 4)], P[Math.max(0, Math.floor(R / 2) - 1)][Math.floor(seg / 4)]);
  _n.crossVectors(_a, _b);
  const crossOut = _n.dot(_b.subVectors(pm, cm)) >= 0;
  const flip = crossOut !== pointsOut;
  const cap = (ri: number, push: number, isStart: boolean): void => {
    const r = rings[ri];
    const other = rings[isStart ? Math.min(1, R - 1) : Math.max(0, R - 2)];
    const axis = new THREE.Vector3().subVectors(r.c, other.c);
    if (axis.lengthSq() < 1e-12) axis.crossVectors(r.u, r.v);
    axis.normalize();
    const pole = r.c.clone().addScaledVector(axis, push);
    const uv = uvFn ? uvFn(ri, 0) : MeshBuilder.WHITE_UV;
    const pIdx = mb.vertex(
      pole,
      o.inward ? axis.clone().negate() : axis,
      uv[0],
      uv[1],
      pFn ? pFn(ri, 0, pole) : (o.paint as Paint),
      wFn ? wFn(ri, 0, pole) : (o.weights as BoneW),
    );
    const rowBase = base + ri * cols;
    for (let j = 0; j < seg; j++) {
      const a = rowBase + j;
      const b = rowBase + j + 1;
      if (isStart === flip) mb.tri(pIdx, a, b);
      else mb.tri(pIdx, b, a);
    }
  };
  if (o.capStart !== undefined && !open) cap(0, o.capStart, true);
  if (o.capEnd !== undefined && !open) cap(R - 1, o.capEnd, false);
  return base;
}

/* ------------------------------------------------------------------ */
/* Ring helpers                                                        */
/* ------------------------------------------------------------------ */

export const X = new THREE.Vector3(1, 0, 0);
export const Y = new THREE.Vector3(0, 1, 0);
export const Z = new THREE.Vector3(0, 0, 1);

/** Horizontal ring (axis = y), front = +z, side = +x. */
export function hring(x: number, y: number, z: number, rx: number, rf: number, rb = rf, n = 2, bump?: (t: number) => number): Ring {
  return { c: new THREE.Vector3(x, y, z), u: X, v: Z, rx, rf, rb, n, bump };
}

/**
 * Rings perpendicular to a polyline path (parallel-transport frames). `up`
 * seeds the "front" axis of the first ring. Radii come from `radius(t, i)`
 * with t = 0..1 arc-length parameter.
 */
export function pathRings(
  pts: THREE.Vector3[],
  up: THREE.Vector3,
  radius: (t: number, i: number) => { rx: number; rf: number; rb?: number; n?: number },
): Ring[] {
  const lens = [0];
  for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = lens[lens.length - 1] || 1;
  const rings: Ring[] = [];
  let v = up.clone();
  for (let i = 0; i < pts.length; i++) {
    const tan = new THREE.Vector3();
    if (i === 0) tan.subVectors(pts[1], pts[0]);
    else if (i === pts.length - 1) tan.subVectors(pts[i], pts[i - 1]);
    else tan.subVectors(pts[i + 1], pts[i - 1]);
    tan.normalize();
    // project the running front axis onto the plane normal to the tangent
    v = v.clone().addScaledVector(tan, -v.dot(tan));
    if (v.lengthSq() < 1e-8) v = Math.abs(tan.y) < 0.9 ? Y.clone() : X.clone();
    v.normalize();
    const u = new THREE.Vector3().crossVectors(v, tan).normalize();
    const r = radius(lens[i] / total, i);
    rings.push({ c: pts[i].clone(), u, v: v.clone(), rx: r.rx, rf: r.rf, rb: r.rb, n: r.n });
  }
  return rings;
}

/** Simple round tube along a polyline. */
export function tube(
  mb: MeshBuilder,
  pts: THREE.Vector3[],
  r: number | ((t: number) => number),
  seg: number,
  pt: Paint,
  w: BoneW,
  caps = true,
  up: THREE.Vector3 = Y,
): void {
  const rings = pathRings(pts, Math.abs(new THREE.Vector3().subVectors(pts[1], pts[0]).normalize().dot(up)) > 0.95 ? Z : up, (t) => {
    const rr = typeof r === 'number' ? r : r(t);
    return { rx: rr, rf: rr };
  });
  loft(mb, rings, { seg, paint: pt, weights: w, capStart: caps ? 0 : undefined, capEnd: caps ? 0 : undefined });
}

/** Ellipsoid built as a loft of horizontal rings (`rings` latitude bands). */
export function ellipsoid(
  mb: MeshBuilder,
  c: THREE.Vector3,
  rx: number,
  ry: number,
  rz: number,
  seg: number,
  bands: number,
  pt: Paint,
  w: BoneW,
  n = 2,
): void {
  const rs: Ring[] = [];
  for (let i = 1; i < bands; i++) {
    const phi = Math.PI * (1 - i / bands); // from bottom to top
    const y = Math.cos(phi) * ry;
    const s = Math.sin(phi);
    rs.push({ c: new THREE.Vector3(c.x, c.y + y, c.z), u: X, v: Z, rx: rx * s, rf: rz * s, n });
  }
  const gap = ry * (1 - Math.cos(Math.PI / bands));
  loft(mb, rs, { seg, paint: pt, weights: w, capStart: gap, capEnd: gap });
}

/** Catmull-Rom resample of a few control points into a smooth polyline. */
export function smoothPath(ctrl: THREE.Vector3[], perSeg = 4): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  return curve.getPoints(Math.max(2, (ctrl.length - 1) * perSeg));
}
