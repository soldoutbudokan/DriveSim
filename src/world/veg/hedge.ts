/**
 * Front-yard hedges and shrubs.
 *
 * Toronto front yards: sheared eastern white cedar hedges (dark green
 * #2E4A2A, 1–2 m), yews and boxwood by the porch, the odd burning bush
 * already red in October. Each piece is a lumpy sheared volume — a rounded
 * box (hedge) or a squashed ball (shrub) with world-noise displacement so
 * no two are alike — wearing a tileable cedar-spray foliage texture with a
 * blade normal map, darker toward the inside and the leggy base (vertex
 * colour), plus alpha-tested sprig cards poking out of the top and upper
 * sides so the silhouette is fuzzy instead of a foam block. Everything is
 * merged per material into 400 m cells (GeoBatch).
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas, dataTex, normalFromHeight, tex } from '../materials';

export interface HedgeSpot {
  x: number;
  z: number;
  heading: number;
  length: number;
  /** Height (m); default 0.9–1.7 picked per hedge. */
  height?: number;
  /** Depth (m); default 0.6–0.9. */
  depth?: number;
}

export interface BushSpot {
  x: number;
  z: number;
  /** Radius (m). */
  s: number;
  /** Ground height (m), default 0. */
  y?: number;
}

/* ------------------------------------------------------------------ */
/* textures                                                            */
/* ------------------------------------------------------------------ */

type RGB = [number, number, number];
const hexc = (h: number): RGB => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: RGB, a = 1): string => `rgba(${Math.max(0, Math.min(255, c[0])) | 0},${Math.max(0, Math.min(255, c[1])) | 0},${Math.max(0, Math.min(255, c[2])) | 0},${a})`;

/**
 * One flat cedar spray: a slightly curved axis with alternate branchlets,
 * each a chain of overlapping scale-leaf ovals that shrink toward the tip.
 */
function drawSpray(g: CanvasRenderingContext2D, h: CanvasRenderingContext2D | null, x: number, y: number, ang: number, len: number, col: RGB, rng: () => number): void {
  const steps = 7;
  const bend = (rng() - 0.5) * 0.5;
  let px = x;
  let py = y;
  let a = ang;
  const seg = len / steps;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    a += bend / steps;
    const nx = px + Math.cos(a) * seg;
    const ny = py + Math.sin(a) * seg;
    const w = (1 - t * 0.7) * len * 0.07 + 0.6;
    // branchlets alternate left / right, shorter toward the tip
    const side = i % 2 === 0 ? 1 : -1;
    const bl = len * 0.36 * (1 - t * 0.75);
    const ba = a + side * (0.75 + rng() * 0.25);
    const k = 0.85 + rng() * 0.3 + t * 0.18;
    const c = mix3(col, [col[0] * 1.35 + 10, col[1] * 1.3 + 12, col[2] * 1.1], t * 0.6);
    for (let j = 0; j < 4; j++) {
      const u = j / 4;
      const bx = px + Math.cos(ba) * bl * u;
      const by = py + Math.sin(ba) * bl * u;
      const r = w * (1 - u * 0.6);
      g.fillStyle = css([c[0] * k, c[1] * k, c[2] * k]);
      g.beginPath();
      g.ellipse(bx, by, r * 1.5, r, ba, 0, Math.PI * 2);
      g.fill();
      if (h) {
        h.fillStyle = 'rgba(255,255,255,0.2)';
        h.beginPath();
        h.ellipse(bx, by, r * 1.5, r, ba, 0, Math.PI * 2);
        h.fill();
      }
    }
    g.fillStyle = css([c[0] * k * 0.95, c[1] * k * 0.95, c[2] * k * 0.95]);
    g.beginPath();
    g.ellipse((px + nx) / 2, (py + ny) / 2, seg * 0.62, w, a, 0, Math.PI * 2);
    g.fill();
    if (h) {
      h.fillStyle = 'rgba(255,255,255,0.28)';
      h.beginPath();
      h.ellipse((px + nx) / 2, (py + ny) / 2, seg * 0.62, w, a, 0, Math.PI * 2);
      h.fill();
    }
    px = nx;
    py = ny;
  }
}

interface FoliageTex {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  sprig: THREE.CanvasTexture;
}
let foliage: FoliageTex | null = null;

/** Cedar foliage surface (1 m tile, 512²) + a 2×2 atlas of sprig cards with alpha. */
function foliageTextures(): FoliageTex {
  if (foliage) return foliage;
  const N = 512;
  const rng = mulberry32(2718);
  const [c, g] = canvas(N, N);
  const [hc, hg] = canvas(N, N);
  g.fillStyle = '#15210f';
  g.fillRect(0, 0, N, N);
  hg.fillStyle = '#000';
  hg.fillRect(0, 0, N, N);
  hg.globalCompositeOperation = 'lighter';
  const dark = hexc(0x22381c);
  const mid = hexc(0x2f4a28);
  const bronze = hexc(0x4a4a26);
  for (let i = 0; i < 1500; i++) {
    const x = rng() * N;
    const y = rng() * N;
    const len = 26 + rng() * 44;
    const r = rng();
    const col = r < 0.06 ? bronze : mix3(dark, mid, rng());
    const ang = rng() * Math.PI * 2;
    for (const ox of [0, -N, N]) {
      for (const oy of [0, -N, N]) {
        const X = x + ox;
        const Y = y + oy;
        if (X < -len || X > N + len || Y < -len || Y > N + len) continue;
        drawSpray(g, hg, X, Y, ang, len, col, mulberry32(i * 7 + 1));
      }
    }
  }
  const hd = hg.getImageData(0, 0, N, N).data;
  const height = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) height[i] = Math.min(1, hd[i * 4] / 255);
  const map = tex(c, { aniso: 8 });
  const normal = dataTex(normalFromHeight(height, N, N, 2.4), { aniso: 8 });

  // sprig cards: 2×2 cells, each a few sprays radiating from the bottom edge
  const S = 256;
  const [sc, sg] = canvas(S, S);
  sg.clearRect(0, 0, S, S);
  for (let cell = 0; cell < 4; cell++) {
    const cx = (cell % 2) * 128;
    const cy = Math.floor(cell / 2) * 128;
    sg.save();
    sg.beginPath();
    sg.rect(cx, cy, 128, 128);
    sg.clip();
    const n = 3 + cell;
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (rng() - 0.5) * 1.3;
      drawSpray(sg, null, cx + 64 + (rng() - 0.5) * 30, cy + 124, ang, 70 + rng() * 40, mix3(dark, mid, rng()), mulberry32(cell * 31 + i));
    }
    sg.restore();
  }
  const sprig = tex(sc, { repeat: false, aniso: 4 });
  sprig.premultiplyAlpha = false;
  foliage = { map, normal, sprig };
  return foliage;
}

/* ------------------------------------------------------------------ */
/* geometry                                                            */
/* ------------------------------------------------------------------ */

/** Cheap smooth 3D value noise, −1..1. */
function noise3(x: number, y: number, z: number, seed: number): number {
  const h = (i: number, j: number, k: number): number => {
    let n = (i * 374761393 + j * 668265263 + k * 1274126177 + seed * 1442695041) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const s = (t: number): number => t * t * (3 - 2 * t);
  const fx = s(x - xi);
  const fy = s(y - yi);
  const fz = s(z - zi);
  const l = (a: number, b: number, t: number): number => a + (b - a) * t;
  const v = l(
    l(l(h(xi, yi, zi), h(xi + 1, yi, zi), fx), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), fx), fy),
    l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), fx), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), fx), fy),
    fz,
  );
  return v * 2 - 1;
}

type Shrub = 'cedar' | 'yew' | 'boxwood' | 'burningBush';
/** Vertex-colour multipliers on the cedar texture per shrub kind. */
const TINT: Record<Shrub, RGB> = {
  cedar: [1, 1, 1],
  yew: [0.78, 0.86, 0.8],
  boxwood: [1.4, 1.38, 1.05],
  burningBush: [1.5, 1.15, 0.8],
};

const P = new THREE.Vector3();
const Q = new THREE.Vector3();
const D = new THREE.Vector3();

interface Sculpt {
  /** Surface point and outward direction for a raw box/sphere vertex. */
  shape(p: THREE.Vector3, out: THREE.Vector3, dir: THREE.Vector3): void;
  height: number;
  seed: number;
  amp: number;
  tint: RGB;
}

/** Displace, colour and box-project UVs for a template geometry (returns it unindexed). */
function sculpt(geo: THREE.BufferGeometry, s: Sculpt, wx: number, wz: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const colr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    P.fromBufferAttribute(pos, i);
    s.shape(P, Q, D);
    // world-anchored lumps: two octaves along the outward direction
    const fx = (Q.x + wx) * 2.6;
    const fy = Q.y * 2.6;
    const fz = (Q.z + wz) * 2.6;
    const lump = noise3(fx, fy, fz, s.seed) * 0.7 + noise3(fx * 2.3, fy * 2.3, fz * 2.3, s.seed + 1) * 0.3;
    const top = Q.y > s.height - 0.02 && D.y > 0.9;
    const disp = D.y < -0.9 ? 0 : lump * s.amp * (top ? 0.6 : 1);
    Q.addScaledVector(D, disp);
    pos.setXYZ(i, Q.x, Q.y, Q.z);
    // darker toward the leggy base and in the hollows, brighter on top
    const h01 = Math.max(0, Math.min(1, Q.y / s.height));
    const ao = (0.42 + 0.58 * Math.pow(h01, 0.7)) * (0.86 + 0.14 * (lump * 0.5 + 0.5)) * (D.y > 0.5 ? 1.08 : 1);
    const patch = 0.92 + 0.16 * (noise3(fx * 0.4, fy * 0.4, fz * 0.4, s.seed + 7) * 0.5 + 0.5);
    colr.set([s.tint[0] * ao * patch, s.tint[1] * ao * patch, s.tint[2] * ao * patch], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  // box projection in metres, one axis per triangle: choosing it per vertex
  // smears the texture into flat green wherever a triangle spans two axes
  const out = geo.index ? geo.toNonIndexed() : geo;
  const op = out.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(op.count * 2);
  const ox = wx % 8;
  const oz = wz % 8;
  for (let i = 0; i < op.count; i += 3) {
    P.fromBufferAttribute(op, i);
    Q.fromBufferAttribute(op, i + 1).sub(P);
    D.fromBufferAttribute(op, i + 2).sub(P).cross(Q);
    const ax = Math.abs(D.x);
    const ay = Math.abs(D.y);
    const az = Math.abs(D.z);
    for (let k = i; k < i + 3; k++) {
      const x = op.getX(k) + ox;
      const y = op.getY(k);
      const z = op.getZ(k) + oz;
      if (ay > ax && ay > az) uv.set([x, z], k * 2);
      else if (az > ax) uv.set([x, y], k * 2);
      else uv.set([z, y], k * 2);
    }
  }
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** Sprig cards poking out of the sculpted surface (top and upper sides). */
function sprigs(geo: THREE.BufferGeometry, count: number, rng: () => number, minY: number): THREE.BufferGeometry | null {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const col = geo.getAttribute('color') as THREE.BufferAttribute;
  const verts: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  const nrms: number[] = [];
  const N = new THREE.Vector3();
  const T = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  let k = 0;
  for (let tries = 0; tries < count * 6 && k < count; tries++) {
    const i = Math.floor(rng() * pos.count);
    C.fromBufferAttribute(pos, i);
    if (C.y < minY) continue;
    N.fromBufferAttribute(nrm, i);
    if (N.y < -0.2) continue;
    // card plane contains the normal; spin it about the normal
    T.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(N).normalize();
    if (T.lengthSq() < 0.5) continue;
    B.copy(N).multiplyScalar(0.8).addScaledVector(T.clone().cross(N), 0.35).normalize();
    const w = 0.2 + rng() * 0.16;
    const hgt = w * (0.9 + rng() * 0.3);
    const base = C.clone().addScaledVector(N, -hgt * 0.35);
    const cell = Math.floor(rng() * 4);
    const u0 = (cell % 2) * 0.5;
    const v0 = Math.floor(cell / 2) * 0.5;
    const flip = rng() < 0.5;
    const ci = [col.getX(i), col.getY(i), col.getZ(i)];
    const corners: Array<[number, number]> = [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 1],
      [-0.5, 1],
    ];
    for (const [a, b] of corners) {
      verts.push(base.x + T.x * a * w + B.x * b * hgt, base.y + T.y * a * w + B.y * b * hgt, base.z + T.z * a * w + B.z * b * hgt);
      // canvas y is down: v0 cell top; sprays grow up from the cell's bottom edge
      const uu = u0 + (flip ? 0.5 - (a + 0.5) * 0.5 : (a + 0.5) * 0.5);
      uvs.push(uu, 1 - (v0 + 0.5 - b * 0.5));
      // tips catch more light than the hedge surface they spring from
      const lift = 1.05 + b * 0.25;
      cols.push(ci[0] * lift, ci[1] * lift, ci[2] * lift);
      // light the card like the surface it springs from, tipped up a little
      nrms.push(N.x, N.y + 0.15, N.z);
    }
    const o = k * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    k++;
  }
  if (!k) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrms, 3));
  return g;
}

function hedgeGeometry(h: HedgeSpot, rng: () => number, kind: Shrub): { core: THREE.BufferGeometry; fringe: THREE.BufferGeometry | null } {
  const L = Math.max(0.6, h.length);
  const H = h.height ?? 0.9 + rng() * 0.8;
  const Dp = h.depth ?? Math.min(H * 0.8, 0.6 + rng() * 0.3);
  const r = Math.min(0.22, Dp * 0.35);
  const box = new THREE.BoxGeometry(L, H, Dp, Math.max(2, Math.round(L / 0.35)), Math.max(3, Math.round(H / 0.22)), 3);
  box.translate(0, H / 2, 0);
  const hx = L / 2;
  const hz = Dp / 2;
  const s: Sculpt = {
    height: H,
    seed: Math.floor(rng() * 1e6),
    amp: 0.05,
    tint: TINT[kind],
    shape(p, out, dir) {
      // sheared hedge: a little narrower at the top, leggy and inset at the base
      const taper = 1 - 0.1 * (p.y / H) - (p.y < 0.18 ? 0.12 * (1 - p.y / 0.18) : 0);
      const px = p.x;
      const pz = p.z * taper;
      out.set(Math.max(-hx + r, Math.min(hx - r, px)), Math.min(H - r, p.y), Math.max(-hz * taper + r, Math.min(hz * taper - r, pz)));
      dir.set(px - out.x, p.y - out.y, pz - out.z);
      const d = dir.length();
      if (d < 1e-5) dir.set(0, -1, 0);
      else dir.multiplyScalar(1 / d);
      if (d > 1e-5) out.addScaledVector(dir, r);
      else out.set(px, p.y, pz);
    },
  };
  const core = sculpt(box, s, h.x, h.z);
  const area = L * Dp + L * H * 0.8;
  const fringe = sprigs(core, Math.round(area * 6), rng, H * 0.82);
  return { core, fringe };
}

function bushGeometry(b: BushSpot, rng: () => number, kind: Shrub): { core: THREE.BufferGeometry; fringe: THREE.BufferGeometry | null } {
  const R = b.s;
  const H = R * (1.3 + rng() * 0.35);
  // polyhedra come unindexed: weld so the sculpted ball shades smoothly
  const raw = new THREE.IcosahedronGeometry(1, R > 0.9 ? 4 : 3);
  raw.deleteAttribute('normal');
  raw.deleteAttribute('uv');
  const ball = mergeVertices(raw);
  const s: Sculpt = {
    height: H,
    seed: Math.floor(rng() * 1e6),
    amp: 0.2 * R + 0.04,
    tint: TINT[kind],
    shape(p, out, dir) {
      dir.copy(p).normalize();
      // a mound of foliage: full right down to the ground, never a ball balanced on it
      const hr = Math.hypot(p.x, p.z);
      const full = p.y < 0.1 ? (0.98 - 0.12 * Math.min(1, Math.max(0, -p.y))) / Math.max(0.3, hr) : 1;
      const w = R * (p.y < 0.1 ? Math.min(full, 3.2) : 1);
      out.set(p.x * w, Math.max(-0.05, (p.y * 0.62 + 0.38) * H), p.z * w);
      if (p.y < -0.6) dir.set(0, -1, 0);
    },
  };
  const core = sculpt(ball, s, b.x, b.z);
  const fringe = sprigs(core, Math.round(R * R * 130 + 14), rng, H * 0.08);
  return { core, fringe };
}

/* ------------------------------------------------------------------ */
/* materials + build                                                   */
/* ------------------------------------------------------------------ */

let mats: { core: THREE.MeshStandardMaterial; fringe: THREE.MeshStandardMaterial } | null = null;
function hedgeMaterials(): { core: THREE.MeshStandardMaterial; fringe: THREE.MeshStandardMaterial } {
  if (mats) return mats;
  const t = foliageTextures();
  // dense foliage sees little open sky: damp the env reflection
  const core = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normal, vertexColors: true, roughness: 0.85, metalness: 0, envMapIntensity: 0.6 });
  core.normalScale.set(1.3, 1.3);
  const fringe = new THREE.MeshStandardMaterial({
    map: t.sprig,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    envMapIntensity: 0.6,
    alphaTest: 0.45,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  mats = { core, fringe };
  return mats;
}

/** Shrub kind for a bush from its position (stable) — mostly yew / boxwood, a few burning bushes. */
function bushKind(r: number): Shrub {
  if (r < 0.35) return 'yew';
  if (r < 0.7) return 'boxwood';
  if (r < 0.92) return 'cedar';
  return 'burningBush';
}

/** Merges transformed pieces per 400 m cell, keeping vertex colours (GeoBatch keeps only position / normal / uv). */
class CellBatch {
  private cells = new Map<string, THREE.BufferGeometry[]>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private one = new THREE.Vector3(1, 1, 1);

  add(g: THREE.BufferGeometry, x: number, z: number, ry: number): void {
    const gg = g.index ? g.toNonIndexed() : g;
    gg.applyMatrix4(this.m.compose(P.set(x, 0, z), this.q.setFromAxisAngle(this.up, ry), this.one));
    const key = `${Math.floor(x / 400)},${Math.floor(z / 400)}`;
    let arr = this.cells.get(key);
    if (!arr) this.cells.set(key, (arr = []));
    arr.push(gg);
  }

  build(mat: THREE.Material, group: THREE.Group, cast: boolean): void {
    for (const arr of this.cells.values()) {
      const g = mergeGeometries(arr, false);
      if (!g) continue;
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.cells.clear();
  }
}

export function buildHedgeMeshes(hedges: readonly HedgeSpot[], bushes: readonly BushSpot[], group: THREE.Group): void {
  const coreB = new CellBatch();
  const fringeB = new CellBatch();
  for (const h of hedges) {
    const rng = mulberry32(Math.floor(h.x * 73.1 + h.z * 19.7) ^ 0x5bd1);
    const { core, fringe } = hedgeGeometry(h, rng, rng() < 0.85 ? 'cedar' : 'yew');
    coreB.add(core, h.x, h.z, h.heading);
    if (fringe) fringeB.add(fringe, h.x, h.z, h.heading);
  }
  for (const b of bushes) {
    const rng = mulberry32(Math.floor(b.x * 51.3 + b.z * 37.9) ^ 0x2c1b);
    const { core, fringe } = bushGeometry(b, rng, bushKind(rng()));
    const ry = rng() * Math.PI * 2;
    if (b.y) {
      core.translate(0, b.y, 0);
      fringe?.translate(0, b.y, 0);
    }
    coreB.add(core, b.x, b.z, ry);
    if (fringe) fringeB.add(fringe, b.x, b.z, ry);
  }
  const m = hedgeMaterials();
  coreB.build(m.core, group, true);
  fringeB.build(m.fringe, group, false);
}
