/**
 * Highway 401 corridor dressing (visual only, no collision):
 *
 *  - Ontario Tall Wall on the median side of each carriageway: cast-in-place
 *    concrete, New Jersey safety-shape profile (75 mm lip, 55° lower face to
 *    330 mm, 84° upper face), 1.05 m above the pavement, ~0.76 m base and
 *    ~0.25 m top, control joints every 6 m, grime and tyre scuffs low down.
 *  - 13 m galvanised light poles standing on the Tall Wall every ~55 m with a
 *    davit arm over the lanes and a flat LED / leftover HPS luminaire (night:
 *    glowing lens + an additive light pool on the road, mixed 4000 K white
 *    and sodium amber like the real corridor).
 *  - Precast noise walls behind the right shoulder: 3.8–5 m panels slotted
 *    between steel H-posts at 4.8 m centres, vertically fluted, warm beige or
 *    neutral grey per run, dark drip streaks from the top, a grime band at
 *    the bottom, stepped tops. They break where ramps leave or join.
 *
 *  - A Hydro One transmission corridor in the wide strip between the two
 *    carriageways (and on along the decorative corridor beyond the loops):
 *    47 m double-circuit lattice towers every 300 m with sagging conductors.
 *
 * In this map the two directions run 160 m apart (EB z≈-460, WB z≈-620), so
 * each carriageway gets its own Tall Wall on its median side and the poles
 * carry a single arm (the real 401's twin davits light both directions of a
 * shared median). The overhead sign gantries stay where props.ts puts them.
 *
 * Draw calls: noise panels, H-posts, Tall Wall, poles, lenses, pools,
 * lattice towers, conductors (8).
 */

import * as THREE from 'three';
import { nearestOnPolyline, polylineAt } from '../core/math';
import { HWY } from './far/geo';
import type { EdgeRT, RoadNetwork } from './network';

export interface HighwayDressingHandle {
  setNight(f: number): void;
}

/** Mainline extent: the Tall Wall and noise walls stop short of the loop ramps. */
const MAIN_X = 828;
/** Noise wall: lateral distance from the paved edge (behind guardrail + gravel). */
const NOISE_OFF = 4.4;
/** Tall Wall: traffic-face toe distance from the paved edge (gravel left shoulder). */
const TALL_OFF = 0.55;
const PANEL = 4.8;
const POLE_STEP = 55;
const POLE_H = 13;
const ARM = 3.4;

interface Frame {
  x: number;
  z: number;
  y: number;
  /** Unit left normal of the travel direction (x, z). */
  nx: number;
  nz: number;
  /** Unit forward direction. */
  dx: number;
  dz: number;
  s: number;
}

function frameAt(e: EdgeRT, s: number): Frame {
  const p = polylineAt(e.center, s);
  return { x: p.point.x, z: p.point.z, y: e.elev(s), nx: p.dir.z, nz: -p.dir.x, dx: p.dir.x, dz: p.dir.z, s };
}

/** Mainline carriageways: highway edges with 3+ lanes (the 2-lane loops are ramps). */
function mainlineEdges(net: RoadNetwork): EdgeRT[] {
  return [...net.edges.values()].filter((e) => e.def.kind === 'highway' && e.def.lanesF >= 3);
}

/**
 * Splits [0, len] of an edge into runs where a wall at lateral offset `off`
 * is clear of ramps / loops and inside the mainline extent.
 */
function clearRuns(net: RoadNetwork, e: EdgeRT, off: number, step: number, minLen: number): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  let last = 0;
  for (let s = 0; s <= e.len; s += step) {
    const f = frameAt(e, s);
    const px = f.x + f.nx * off;
    const pz = f.z + f.nz * off;
    let ok = Math.abs(px) <= MAIN_X;
    if (ok) {
      for (const o of net.edgesNear(px, pz)) {
        if (o === e) continue;
        const k = o.def.kind;
        const isRamp = k === 'ramp' || (k === 'highway' && o.def.lanesF < 3);
        if (!isRamp) continue;
        const n = nearestOnPolyline(o.center, { x: px, z: pz });
        if (n.dist < Math.max(o.halfL, o.halfR) + 9) {
          ok = false;
          break;
        }
      }
    }
    if (ok && start < 0) start = s;
    if (!ok && start >= 0) {
      if (last - start >= minLen) runs.push([start, last]);
      start = -1;
    }
    last = s;
  }
  if (start >= 0 && last - start >= minLen) runs.push([start, last]);
  return runs;
}

/* ------------------------------------------------------------------ */
/* procedural textures (DataTexture: no DOM needed, cached)            */
/* ------------------------------------------------------------------ */

function hashN(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const h = (a: number, b: number): number => hashN(((a % period) + period) % period + (((b % period) + period) % period) * 1013);
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * sx;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * sx;
  return a + (b - a) * sy;
}

function dataTex(w: number, h: number, data: Uint8Array, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

let noiseTexCache: { map: THREE.DataTexture; normal: THREE.DataTexture } | null = null;

/**
 * Noise-wall panel (u: one panel width, v: 5 m measured DOWN from the top):
 * luminance detail of the fluting, sparse dark drip streaks from the top
 * edge and fine concrete mottling; the colour comes from vertex colours.
 */
function noisePanelTextures(): { map: THREE.DataTexture; normal: THREE.DataTexture } {
  if (noiseTexCache) return noiseTexCache;
  const W = 256;
  const H = 256;
  const ribs = 18; // ~27 cm flutes on a 4.8 m panel
  const col = new Uint8Array(W * H * 4);
  const nrm = new Uint8Array(W * H * 4);
  // drip streaks: per column a random length, mostly short, a few long
  const drip = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const r = hashN(x * 7 + 3);
    const cluster = valueNoise(x / 9, 0.5, W / 9);
    drip[x] = r < 0.55 ? 0 : (0.05 + Math.pow(hashN(x * 13 + 1), 2.2) * 0.75) * (0.4 + cluster);
  }
  for (let y = 0; y < H; y++) {
    const v = y / H; // 0 = wall top
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const ph = (u * ribs) % 1;
      // flute profile: flat rib face with a narrow V groove; the groove holds dirt
      const gd = Math.abs(ph - 0.5);
      const groove = Math.max(0, 1 - gd * 8);
      const mott = valueNoise(x / 6, y / 6, W / 6) * 0.5 + valueNoise(x / 23, y / 23, 1e6) * 0.5;
      // streak darkening: strong at the top, fading with length; blur over neighbour columns
      const dl = Math.max(drip[x], drip[(x + 1) % W] * 0.6, drip[(x + W - 1) % W] * 0.6);
      const streak = dl > 0 && v < dl ? (1 - v / dl) * 0.32 : 0;
      const topStain = Math.max(0, 1 - v / 0.05) * 0.18; // cap-line weathering
      let l = 0.92 + (mott - 0.5) * 0.12 - groove * 0.09 - streak - topStain;
      l = Math.min(1, Math.max(0.35, l));
      const i = (y * W + x) * 4;
      col[i] = col[i + 1] = col[i + 2] = Math.round(l * 255);
      col[i + 3] = 255;
      // normal: only the groove's two chamfered faces are inclined
      const slope = gd < 0.125 ? Math.sign(ph - 0.5) * 0.7 * Math.min(1, (0.125 - gd) * 40) : 0;
      const nx = -slope;
      const nz = 1;
      const len = Math.hypot(nx, nz);
      nrm[i] = Math.round((nx / len * 0.5 + 0.5) * 255);
      nrm[i + 1] = 128;
      nrm[i + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      nrm[i + 3] = 255;
    }
  }
  noiseTexCache = { map: dataTex(W, H, col, true), normal: dataTex(W, H, nrm, false) };
  return noiseTexCache;
}

let tallTexCache: THREE.DataTexture | null = null;

/**
 * Tall Wall concrete (u: one 6 m control-joint bay, v: profile arc length in
 * metres, 0 = toe on the traffic side): mottled cast-in-place concrete, a
 * dark control joint at u = 0, tyre scuffs and road grime on the lower 0.3 m.
 */
function tallWallTexture(): THREE.DataTexture {
  if (tallTexCache) return tallTexCache;
  const W = 512;
  const H = 128; // v spans 0..2.6 m of profile (both faces + top)
  const col = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const vm = (y / H) * 2.6;
    // distance up the traffic face (front face ~0..1.12 m arc); back face mirrored
    const up = vm < 1.3 ? vm : Math.max(0, 2.6 - vm);
    for (let x = 0; x < W; x++) {
      const mott = valueNoise(x / 5, y / 3, W / 5) * 0.55 + valueNoise(x / 31, y / 9, W / 31) * 0.45;
      let l = 0.95 + (mott - 0.5) * 0.14;
      // road grime + salt spray, strongest at the toe
      l -= Math.max(0, 1 - up / 0.34) * 0.26;
      // tyre scuffs: long thin dark smears on the lip / lower slope (front face only)
      if (vm < 0.36) {
        const sc = valueNoise(x / 40, vm * 18, W / 40);
        if (sc > 0.7) l -= (sc - 0.7) * 1.1;
      }
      // control joint (sawn, dark) at u = 0 plus a faint form-panel line mid-bay
      const ju = Math.min(x, W - x);
      if (ju < 2) l -= 0.32;
      else if (ju < 4) l -= 0.1;
      if (Math.abs(x - W / 2) < 1) l -= 0.05;
      l = Math.min(1, Math.max(0.3, l));
      const i = (y * W + x) * 4;
      col[i] = col[i + 1] = col[i + 2] = Math.round(l * 255);
      col[i + 3] = 255;
    }
  }
  tallTexCache = dataTex(W, H, col, true);
  return tallTexCache;
}

let poolTexCache: THREE.DataTexture | null = null;

function poolTexture(): THREE.DataTexture {
  if (poolTexCache) return poolTexCache;
  const N = 64;
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const r = Math.hypot((x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5) * 2;
      // cobra-head throw: bright core, long soft skirt
      const a = Math.max(0, 1 - r) ** 2.2;
      const i = (y * N + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = Math.round(a * 255);
      d[i + 3] = 255;
    }
  poolTexCache = dataTex(N, N, d, false);
  poolTexCache.wrapS = poolTexCache.wrapT = THREE.ClampToEdgeWrapping;
  return poolTexCache;
}

/* ------------------------------------------------------------------ */
/* geometry builders                                                   */
/* ------------------------------------------------------------------ */

class Geo {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: THREE.Color, k = 1): number {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(c.r * k, c.g * k, c.b * k);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number): void {
    // a-b bottom edge, d-c top edge, counter-clockwise seen from the normal side
    this.idx.push(a, b, c, a, c, d);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Noise wall along one run. `side` = +1 builds on the edge's left, -1 on its
 * right; the panel face toward the road gets the fluted texture, the back
 * the same (both sides are seen: highway and the houses behind).
 */
function noiseWallRun(
  g: Geo,
  posts: THREE.Matrix4[],
  e: EdgeRT,
  s0: number,
  s1: number,
  side: 1 | -1,
  rng: () => number,
  tint: THREE.Color,
): void {
  const half = side > 0 ? e.halfL : e.halfR;
  const off = side * (half + NOISE_OFF);
  const T = 0.09; // half panel thickness
  const n = Math.max(1, Math.round((s1 - s0) / PANEL));
  const step = (s1 - s0) / n;
  let h = 4.2 + Math.floor(rng() * 3) * 0.4;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    // stepped top: hold a height for several panels, then step 0.4 m
    if (i > 0 && i % 7 === 0) h = Math.min(5.0, Math.max(3.8, h + (rng() < 0.5 ? -0.4 : 0.4)));
    const a = frameAt(e, s0 + i * step);
    const b = frameAt(e, s0 + (i + 1) * step);
    const ax = a.x + a.nx * off;
    const az = a.z + a.nz * off;
    const bx = b.x + b.nx * off;
    const bz = b.z + b.nz * off;
    // outward (toward the road) normal of the face
    const fx = -a.nx * side;
    const fz = -a.nz * side;
    const u0 = Math.floor(rng() * 8) / 8; // shift the drip pattern per panel
    const shade = 0.93 + rng() * 0.12; // panel-to-panel casting variation
    const ya = a.y;
    const yb = b.y;
    const rows = [-0.3, 0.55, h]; // foot buried below the verge
    const grime = [0.62, 0.9, 1];
    for (const face of [1, -1]) {
      const ox = fx * T * face;
      const oz = fz * T * face;
      const base = g.pos.length / 3;
      for (let r = 0; r < 3; r++) {
        const y = rows[r];
        const v = (h - y) / 5;
        const k = shade * grime[r];
        // the back face (houses side) is a touch dirtier and unstreaked by traffic spray
        const kk = face > 0 ? k : k * 0.96;
        g.vert(ax + ox, ya + y, az + oz, fx * face, 0, fz * face, face > 0 ? u0 : u0 + 1, v, tint, kk);
        g.vert(bx + ox, yb + y, bz + oz, fx * face, 0, fz * face, face > 0 ? u0 + 1 : u0, v, tint, kk);
      }
      for (let r = 0; r < 2; r++) {
        const i0 = base + r * 2;
        // winding is made consistent with the normals afterwards (fixWindingToNormals)
        g.quad(i0, i0 + 1, i0 + 3, i0 + 2);
      }
    }
    // cap
    const c0 = g.vert(ax + fx * T, ya + h, az + fz * T, 0, 1, 0, 0, 0.02, tint, shade * 0.8);
    const c1 = g.vert(bx + fx * T, yb + h, bz + fz * T, 0, 1, 0, 1, 0.02, tint, shade * 0.8);
    const c2 = g.vert(bx - fx * T, yb + h, bz - fz * T, 0, 1, 0, 1, 0.02, tint, shade * 0.8);
    const c3 = g.vert(ax - fx * T, ya + h, az - fz * T, 0, 1, 0, 0, 0.02, tint, shade * 0.8);
    g.quad(c0, c1, c2, c3);
    // H-post at the panel's start (and one closing the run)
    const addPost = (x: number, y: number, z: number, hh: number): void => {
      pv.set(x, y + hh / 2, z);
      q.setFromAxisAngle(up, Math.atan2(a.dx, a.dz));
      sc.set(0.3, hh, 0.3);
      m.compose(pv, q, sc);
      posts.push(m.clone());
    };
    addPost(ax, ya, az, h + 0.12);
    if (i === n - 1) addPost(bx, yb, bz, h + 0.12);
  }
}

/** Tall Wall half-profile (lateral from the wall centreline, height), traffic side first. */
function tallProfile(): Array<[number, number]> {
  const half = 0.38;
  const lip = 0.075;
  const knee = 0.33;
  const H = 1.07;
  const x1 = half - (knee - lip) / Math.tan((55 * Math.PI) / 180);
  const x2 = x1 - (H - knee) / Math.tan((84 * Math.PI) / 180);
  // traffic face toe → lip → knee → top, then the mirrored back face down
  // the toes go 0.1 m below the shoulder so no gap shows against the verge
  return [
    [-half, -0.1],
    [-half, lip],
    [-x1, knee],
    [-x2, H],
    [x2, H],
    [x1, knee],
    [half, lip],
    [half, -0.1],
  ];
}

function tallWallRun(g: Geo, e: EdgeRT, s0: number, s1: number, side: 1 | -1, tint: THREE.Color): void {
  const half = side > 0 ? e.halfL : e.halfR;
  const prof = tallProfile();
  const centre = side * (half + TALL_OFF + 0.38);
  // arc-length v along the profile
  const vs: number[] = [0];
  for (let i = 1; i < prof.length; i++) vs.push(vs[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
  // the edges are straight here: sample every 24 m (and at the run ends)
  const n = Math.max(1, Math.ceil((s1 - s0) / 24));
  // lateral axis pointing AWAY from the traffic: the traffic face is at -half
  for (let seg = 0; seg < prof.length - 1; seg++) {
    const [p0x, p0y] = prof[seg];
    const [p1x, p1y] = prof[seg + 1];
    // 2D outward normal of this profile segment (lateral, up)
    let ln = p1y - p0y;
    let lu = -(p1x - p0x);
    const L = Math.hypot(ln, lu);
    ln /= L;
    lu /= L;
    // make the normal point outward (away from the profile centre x=0, y~0.5)
    const mx = (p0x + p1x) / 2;
    const my = (p0y + p1y) / 2;
    if (ln * mx + lu * (my - 0.45) < 0) {
      ln = -ln;
      lu = -lu;
    }
    const base = g.pos.length / 3;
    for (let i = 0; i <= n; i++) {
      const f = frameAt(e, s0 + ((s1 - s0) * i) / n);
      // lateral unit vector away from the traffic (side * left normal)
      const ax = f.nx * side;
      const az = f.nz * side;
      const u = f.s / 6;
      for (const [px, py, v] of [
        [p0x, p0y, vs[seg]],
        [p1x, p1y, vs[seg + 1]],
      ] as Array<[number, number, number]>) {
        const wx = f.x + ax * (centre * side + px);
        const wz = f.z + az * (centre * side + px);
        g.vert(wx, f.y + py, wz, ax * ln, lu, az * ln, u, v / 2.6, tint);
      }
    }
    for (let i = 0; i < n; i++) {
      const a = base + i * 2;
      g.quad(a, a + 2, a + 3, a + 1);
    }
  }
  // end caps
  for (const sEnd of [s0, s1]) {
    const f = frameAt(e, sEnd);
    const ax = f.nx * side;
    const az = f.nz * side;
    const dir = sEnd === s0 ? -1 : 1;
    const ids = prof.map(([px, py]) => g.vert(f.x + ax * (centre * side + px), f.y + py, f.z + az * (centre * side + px), f.dx * dir, 0, f.dz * dir, 0.5, 0.3, tint, 0.92));
    for (let i = 1; i < ids.length - 1; i++) g.idx.push(ids[0], ids[i], ids[i + 1]);
  }
}

/** Ensures every triangle faces along its stored vertex normal (fixes winding for any side/direction). */
function fixWindingToNormals(g: THREE.BufferGeometry): void {
  const idx = g.getIndex()!;
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const vn = new THREE.Vector3();
  const arr = idx.array as Uint16Array | Uint32Array;
  for (let i = 0; i < arr.length; i += 3) {
    a.fromBufferAttribute(p, arr[i]);
    b.fromBufferAttribute(p, arr[i + 1]);
    c.fromBufferAttribute(p, arr[i + 2]);
    fn.subVectors(b, a).cross(c.sub(a));
    vn.fromBufferAttribute(n, arr[i]);
    if (fn.dot(vn) < 0) {
      const t = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = t;
    }
  }
  idx.needsUpdate = true;
}

/** Galvanised pole + davit arm + luminaire housing, local frame: arm along +z, base at y = 0. */
function poleGeometry(): { steel: THREE.BufferGeometry; lens: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.CylinderGeometry(0.2, 0.22, 0.35, 10);
  base.translate(0, 0.175, 0);
  parts.push(base);
  const shaft = new THREE.CylinderGeometry(0.075, 0.15, POLE_H, 10, 1);
  shaft.translate(0, POLE_H / 2, 0);
  parts.push(shaft);
  // davit: rises from the pole top in a tight bend and runs out level
  const curve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, POLE_H - 0.6, 0),
    new THREE.Vector3(0, POLE_H + 0.5, 0.05),
    new THREE.Vector3(0, POLE_H + 0.55, ARM * 0.45),
    new THREE.Vector3(0, POLE_H + 0.45, ARM),
  );
  parts.push(new THREE.TubeGeometry(curve, 10, 0.055, 6, false));
  // flat LED head (slightly tilted up toward the lanes)
  const head = new THREE.BoxGeometry(0.36, 0.12, 0.78);
  head.translate(0, POLE_H + 0.42, ARM + 0.3);
  parts.push(head);
  const steel = mergeSimple(parts);
  const lens = new THREE.BoxGeometry(0.3, 0.03, 0.62);
  lens.translate(0, POLE_H + 0.35, ARM + 0.32);
  return { steel, lens };
}

/** Merges non-indexed/indexed geometries keeping only position + normal. */
function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    const pa = g.getAttribute('position');
    const na = g.getAttribute('normal');
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nrm.push(na.getX(i), na.getY(i), na.getZ(i));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return out;
}

/* ------------------------------------------------------------------ */
/* Hydro One transmission corridor                                     */
/* ------------------------------------------------------------------ */

const TOWER_STEP = 300;
const TOWER_X = 4050;

/** Box member from a to b (square section t). */
function member(out: THREE.BufferGeometry[], a: THREE.Vector3, b: THREE.Vector3, t: number): void {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const g = new THREE.BoxGeometry(t, len, t);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.applyQuaternion(q);
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  out.push(g);
}

/** Arm tip positions (local: arms along ±z), for stringing the conductors. */
const ARMS: Array<{ y: number; reach: number }> = [
  { y: 31.5, reach: 6.6 },
  { y: 37.0, reach: 7.6 },
  { y: 42.5, reach: 6.6 },
];
const INSULATOR = 2.9;
const PEAK_Y = 47.5;

/**
 * 230 kV double-circuit lattice tower (Ontario style): square tapering body
 * with X-bracing, three cross-arms per side, insulator strings, earth-wire
 * peaks. Local frame: line runs along x, arms along ±z, base at y = 0.
 */
function latticeTower(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const levels = [0, 6.5, 13, 19.5, 26, 30, 34.5, 39.5, 44.5];
  const half = (y: number): number => (y >= 26 ? 1.25 : 4.6 - (3.35 * y) / 26);
  const corner = (y: number, cx: number, cz: number): THREE.Vector3 => new THREE.Vector3(cx * half(y), y, cz * half(y));
  const C: Array<[number, number]> = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ];
  for (let l = 0; l < levels.length - 1; l++) {
    const y0 = levels[l];
    const y1 = levels[l + 1];
    for (let c = 0; c < 4; c++) {
      const [ax, az] = C[c];
      const [bx, bz] = C[(c + 1) % 4];
      // leg
      member(parts, corner(y0, ax, az), corner(y1, ax, az), l < 3 ? 0.34 : 0.26);
      // face X-bracing + horizontal strut
      member(parts, corner(y0, ax, az), corner(y1, bx, bz), 0.13);
      member(parts, corner(y0, bx, bz), corner(y1, ax, az), 0.13);
      member(parts, corner(y1, ax, az), corner(y1, bx, bz), 0.15);
    }
  }
  // cross-arms: top chord + two bottom chords to the tip, per side
  for (const { y, reach } of ARMS) {
    for (const sz of [1, -1]) {
      const tip = new THREE.Vector3(0, y, sz * (1.25 + reach));
      for (const cx of [1, -1]) {
        member(parts, new THREE.Vector3(cx * 1.25, y, sz * 1.25), tip, 0.16);
        member(parts, new THREE.Vector3(cx * 1.25, y - 2.4, sz * 1.25), tip, 0.13);
      }
      // insulator string (suspension) hanging under the tip
      const ins = new THREE.CylinderGeometry(0.16, 0.16, INSULATOR, 6);
      ins.translate(tip.x, y - INSULATOR / 2, tip.z);
      parts.push(ins);
    }
  }
  // earth-wire peaks
  for (const sz of [1, -1]) {
    const top = new THREE.Vector3(0, PEAK_Y, sz * 3.2);
    for (const cx of [1, -1]) member(parts, new THREE.Vector3(cx * 1.25, 44.5, sz * 1.25), top, 0.13);
  }
  return mergeSimple(parts);
}

function buildHydroCorridor(root: THREE.Group, zLine: number, avoid: (x: number) => boolean): void {
  const xs: number[] = [];
  for (let x = -TOWER_X; x <= TOWER_X + 1; x += TOWER_STEP) if (!avoid(x)) xs.push(x);
  const geo = latticeTower();
  const mat = new THREE.MeshStandardMaterial({ color: 0x9fa3a3, roughness: 0.55, metalness: 0.7 });
  const inst = new THREE.InstancedMesh(geo, mat, xs.length);
  const m = new THREE.Matrix4();
  xs.forEach((x, i) => {
    m.makeTranslation(x, -0.1, zLine);
    inst.setMatrixAt(i, m);
  });
  inst.computeBoundingSphere();
  inst.name = 'hydroTowers';
  root.add(inst);

  // conductors: 3 phases per circuit side + 2 earth wires, catenary-ish sag
  const pts: number[] = [];
  const attach: Array<[number, number]> = [];
  for (const { y, reach } of ARMS) for (const sz of [1, -1]) attach.push([y - INSULATOR, sz * (1.25 + reach)]);
  for (const sz of [1, -1]) attach.push([PEAK_Y, sz * 3.2]);
  const SEG = 14;
  for (let i = 0; i + 1 < xs.length; i++) {
    const xa = xs[i];
    const xb = xs[i + 1];
    const span = xb - xa;
    for (const [y, z] of attach) {
      const sag = (y > 45 ? 0.022 : 0.03) * span;
      for (let k = 0; k < SEG; k++) {
        const t0 = k / SEG;
        const t1 = (k + 1) / SEG;
        pts.push(xa + span * t0, y - sag * 4 * t0 * (1 - t0), zLine + z, xa + span * t1, y - sag * 4 * t1 * (1 - t1), zLine + z);
      }
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  lg.computeBoundingSphere();
  const wires = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x3b3d3f, fog: true }));
  wires.name = 'hydroConductors';
  root.add(wires);
}

/* ------------------------------------------------------------------ */
/* entry point                                                         */
/* ------------------------------------------------------------------ */

export function buildHighwayDressing(net: RoadNetwork, express: RoadNetwork, group: THREE.Group, rng: () => number): HighwayDressingHandle {
  const root = new THREE.Group();
  root.name = 'hwy401Dressing';
  group.add(root);

  const noise = new Geo();
  const tall = new Geo();
  const posts: THREE.Matrix4[] = [];
  const poles: THREE.Matrix4[] = [];
  const lampCol: THREE.Color[] = [];
  const pools: THREE.Matrix4[] = [];

  const beige = new THREE.Color(0xb8aa92);
  const grey = new THREE.Color(0x9e9c96);
  const tallTint = new THREE.Color(0xb9b6ae); // between new #C9C6BE and weathered #A7A49C
  const led = new THREE.Color(0xffe6cc);
  const hps = new THREE.Color(0xffb060);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const poolScale = new THREE.Vector3(26, 26, 1);

  for (const e of [...mainlineEdges(net), ...mainlineEdges(express).filter((x) => !x.def.via?.length)]) {
    // noise wall behind the right shoulder, broken around ramps
    if (net.edges.get(e.def.id) === e)
      for (const [s0, s1] of clearRuns(net, e, -(e.halfR + NOISE_OFF), 4, 40)) {
      noiseWallRun(noise, posts, e, s0, s1, -1, rng, rng() < 0.6 ? beige : grey);
    }
    // Tall Wall on the median (left) side
    for (const [s0, s1] of clearRuns(net, e, e.halfL + TALL_OFF, 4, 20)) {
      tallWallRun(tall, e, s0, s1, 1, tallTint);
      // poles on the wall wherever it crosses a multiple of POLE_STEP in world x,
      // so the joins between mainline edges don't bunch them
      const off = e.halfL + TALL_OFF + 0.38;
      let prevK = NaN;
      for (let s = s0 + 6; s <= s1 - 6; s += 1) {
        const f = frameAt(e, s);
        const wx = f.x + f.nx * off;
        const k = Math.floor(wx / POLE_STEP);
        const cross = !Number.isNaN(prevK) && k !== prevK;
        prevK = k;
        if (!cross) continue;
        const wz = f.z + f.nz * off;
        // arm along -left normal (out over the lanes)
        q.setFromAxisAngle(up, Math.atan2(-f.nx, -f.nz));
        v.set(wx, f.y + 1.07, wz);
        m.compose(v, q, one);
        poles.push(m.clone());
        lampCol.push(rng() < 0.7 ? led : hps);
        // light pool on the road, centred a little beyond the head
        const hx = wx - f.nx * (ARM + 1.8);
        const hz = wz - f.nz * (ARM + 1.8);
        v.set(hx, f.y + 0.045, hz);
        m.compose(v, flat, poolScale);
        pools.push(m.clone());
      }
    }
  }

  const { map, normal } = noisePanelTextures();
  const noiseGeo = noise.build();
  fixWindingToNormals(noiseGeo);
  const noiseMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  });
  const noiseMesh = new THREE.Mesh(noiseGeo, noiseMat);
  noiseMesh.name = 'hwyNoiseWalls';
  noiseMesh.castShadow = true;
  noiseMesh.receiveShadow = true;
  root.add(noiseMesh);

  if (posts.length) {
    const postGeo = new THREE.BoxGeometry(1, 1, 1);
    // weathered galvanised H-posts (dull, a little rust-brown)
    const postMat = new THREE.MeshStandardMaterial({ color: 0x7a746c, roughness: 0.75, metalness: 0.3 });
    const pm = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    posts.forEach((mm, i) => pm.setMatrixAt(i, mm));
    pm.computeBoundingSphere();
    pm.name = 'hwyNoisePosts';
    pm.castShadow = true;
    pm.receiveShadow = true;
    root.add(pm);
  }

  const tallGeo = tall.build();
  fixWindingToNormals(tallGeo);
  const tallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tallWallTexture(), vertexColors: true, roughness: 0.88, metalness: 0 });
  const tallMesh = new THREE.Mesh(tallGeo, tallMat);
  tallMesh.name = 'hwyTallWall';
  tallMesh.castShadow = true;
  tallMesh.receiveShadow = true;
  root.add(tallMesh);

  const { steel, lens } = poleGeometry();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xa3a6a6, roughness: 0.5, metalness: 0.75 });
  const poleMesh = new THREE.InstancedMesh(steel, steelMat, Math.max(1, poles.length));
  // luminaire lens: emissive-only glow (dim diffuser grey by day)
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true });
  const lensMesh = new THREE.InstancedMesh(lens, lensMat, Math.max(1, poles.length));
  poles.forEach((mm, i) => {
    poleMesh.setMatrixAt(i, mm);
    lensMesh.setMatrixAt(i, mm);
    lensMesh.setColorAt(i, lampCol[i]);
  });
  poleMesh.count = lensMesh.count = poles.length;
  poleMesh.computeBoundingSphere();
  lensMesh.computeBoundingSphere();
  poleMesh.name = 'hwyLightPoles';
  poleMesh.castShadow = true;
  lensMesh.name = 'hwyLightLenses';
  root.add(poleMesh, lensMesh);

  const poolMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: poolTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
  const poolMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), poolMat, Math.max(1, pools.length));
  pools.forEach((mm, i) => {
    poolMesh.setMatrixAt(i, mm);
    poolMesh.setColorAt(i, lampCol[i]);
  });
  poolMesh.count = pools.length;
  poolMesh.computeBoundingSphere();
  poolMesh.name = 'hwyLightPools';
  poolMesh.renderOrder = 2;
  poolMesh.visible = false;
  root.add(poolMesh);

  // transmission line down the middle of the corridor; no tower on a ramp or loop
  buildHydroCorridor(root, (HWY.zEB + HWY.zWB) / 2, (x) => Math.abs(Math.abs(x) - (HWY.loopX + HWY.loopOuter) / 2) < 90);

  const setNight = (f: number): void => {
    // by day a grey diffuser in shade; at night an HDR glow the bloom picks up
    lensMat.color.setScalar(0.18 + f * 7);
    poolMat.opacity = f * 0.55;
    poolMesh.visible = f > 0.02;
  };
  setNight(0);
  return { setNight };
}
