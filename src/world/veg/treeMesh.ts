/**
 * Skeleton → GPU geometry, at three levels of detail.
 *
 * Bark: parallel-transported tubes per branch with metre-scaled bark UVs
 * (integer wraps around the circumference so the texture seams close),
 * a flared, buttressed trunk base, and a closing tip on every branch.
 * Leaves: one quad per leaf-spray card, UV'd into its atlas cell (randomly
 * mirrored), with normals bent toward the crown ellipsoid so the crown
 * shades as one soft volume while the spray texture supplies leaf detail.
 *
 * Per-vertex data the foliage shaders read:
 *   aWind (u8×4): main-bend weight, branch-sway weight, phase, flutter
 *   aLeaf (u8×4): LOD rank, health rank, spatially coherent tone, sky exposure (AO)
 *   aCenter (f32×3, leaves): card centre for LOD morph / defoliation
 *
 * LOD1 keeps ~1/3 of the cards (scaled up to preserve coverage) and only
 * the larger limbs; LOD2 keeps ~1/11 with the trunk and leaders. LOD0's
 * shader morphs smoothly into LOD1 over a distance band (dropped cards
 * shrink away while kept cards grow), and LOD1 into LOD2, so the mesh
 * swap itself is invisible.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import type { Branch, LeafCard, Skeleton } from './grow';
import { cellUV } from './leafAtlas';
import { SPECIES } from './species';

/** Fraction of cards kept at each LOD. */
export const LOD_KEEP = [1, 0.34, 0.1, 0.034] as const;

/** Bark texture tile (m): width around the trunk, height along it. */
export const BARK_TILE: [number, number] = [0.55, 1.1];

const q8 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 255 : Math.round(x * 255));

/** Growable typed vertex/index buffers (tree variants build ~30k vertices). */
class Builder {
  private cap = 0;
  private n = 0;
  private ni = 0;
  pos = new Float32Array(0);
  nrm = new Float32Array(0);
  uv = new Float32Array(0);
  wind = new Uint8Array(0);
  leaf = new Uint8Array(0);
  center = new Float32Array(0);
  private idxBuf = new Uint32Array(1024);
  get count(): number {
    return this.n;
  }
  private grow(): void {
    const cap = Math.max(1024, this.cap * 2);
    const g = <T extends Float32Array | Uint8Array>(a: T, k: number, make: (n: number) => T): T => {
      const b = make(cap * k);
      b.set(a);
      return b;
    };
    this.pos = g(this.pos, 3, (n) => new Float32Array(n));
    this.nrm = g(this.nrm, 3, (n) => new Float32Array(n));
    this.uv = g(this.uv, 2, (n) => new Float32Array(n));
    this.wind = g(this.wind, 4, (n) => new Uint8Array(n));
    this.leaf = g(this.leaf, 4, (n) => new Uint8Array(n));
    this.center = g(this.center, 3, (n) => new Float32Array(n));
    this.cap = cap;
  }
  vert(p: THREE.Vector3, nm: THREE.Vector3, u: number, v: number, wind: readonly number[], leaf: readonly number[], c?: THREE.Vector3): number {
    if (this.n >= this.cap) this.grow();
    const i = this.n;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.nrm[i * 3] = nm.x;
    this.nrm[i * 3 + 1] = nm.y;
    this.nrm[i * 3 + 2] = nm.z;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    for (let k = 0; k < 4; k++) {
      this.wind[i * 4 + k] = q8(wind[k]);
      this.leaf[i * 4 + k] = q8(leaf[k]);
    }
    if (c) {
      this.center[i * 3] = c.x;
      this.center[i * 3 + 1] = c.y;
      this.center[i * 3 + 2] = c.z;
    }
    this.n++;
    return i;
  }
  /** Append triangle indices. */
  tri(a: number, b: number, c: number): void {
    if (this.ni + 3 > this.idxBuf.length) {
      const nb = new Uint32Array(this.idxBuf.length * 2);
      nb.set(this.idxBuf);
      this.idxBuf = nb;
    }
    this.idxBuf[this.ni++] = a;
    this.idxBuf[this.ni++] = b;
    this.idxBuf[this.ni++] = c;
  }
  build(withCenter: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n = this.n;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    g.setAttribute('aWind', new THREE.BufferAttribute(this.wind.slice(0, n * 4), 4, true));
    g.setAttribute('aLeaf', new THREE.BufferAttribute(this.leaf.slice(0, n * 4), 4, true));
    if (withCenter) g.setAttribute('aCenter', new THREE.BufferAttribute(this.center.slice(0, n * 3), 3));
    const idx = this.idxBuf.subarray(0, this.ni);
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? idx.slice() : Uint16Array.from(idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

interface TubeOpts {
  radial: number;
  /** Use every n-th skeleton point. */
  stride: number;
  /** Root flare / buttress strength (trunk only). */
  flare: number;
  roots: number;
  rootPhase: number;
}

const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();

function tube(out: Builder, b: Branch, ao: number[], H: number, o: TubeOpts): void {
  const ids: number[] = [];
  for (let i = 0; i < b.pts.length; i += o.stride) ids.push(i);
  if (ids[ids.length - 1] !== b.pts.length - 1) ids.push(b.pts.length - 1);
  if (ids.length < 2) return;
  const barkLeaf = [1, 0, 0, 1];
  const R = o.radial;
  const uRep = Math.max(1, Math.round((2 * Math.PI * b.radii[0]) / BARK_TILE[0]));
  // initial frame
  const T = b.pts[ids[1]].clone().sub(b.pts[ids[0]]).normalize();
  const N = Math.abs(T.y) < 0.95 ? new THREE.Vector3(0, 1, 0).cross(T).normalize() : new THREE.Vector3(1, 0, 0).cross(T).normalize();
  let prevT = T.clone();
  let vAcc = 0;
  let first = -1;
  const ringStart: number[] = [];
  for (let k = 0; k < ids.length; k++) {
    const i = ids[k];
    const p = b.pts[i];
    const next = b.pts[ids[Math.min(ids.length - 1, k + 1)]];
    const prev = b.pts[ids[Math.max(0, k - 1)]];
    _t.copy(next).sub(prev).normalize();
    if (k > 0) {
      _q.setFromUnitVectors(prevT, _t);
      N.applyQuaternion(_q).normalize();
      vAcc += p.distanceTo(b.pts[ids[k - 1]]);
    }
    prevT.copy(_t);
    _b.copy(_t).cross(N).normalize();
    const r = b.radii[i];
    const mainW = Math.min(1, Math.max(0, p.y / H)) ** 2;
    const wind: [number, number, number, number] = [mainW, b.bw[i] ?? 0, b.phase % 1, 0];
    const a = ao[i] ?? 1;
    // bark aLeaf: [AO, young-twig factor, 0, AO]
    barkLeaf[0] = barkLeaf[3] = a;
    barkLeaf[1] = Math.min(1, Math.max(0, 1 - r / 0.025));
    ringStart.push(out.count);
    for (let j = 0; j <= R; j++) {
      const ang = (j / R) * Math.PI * 2;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      let rr = r;
      if (o.flare > 0 && p.y < 1.6) {
        const y = Math.max(0, p.y);
        const lobe = Math.pow(Math.max(0, Math.cos(o.roots * ang * 0.5 + o.rootPhase) ** 2), 3);
        rr *= 1 + o.flare * Math.exp(-y / 0.32) + o.flare * 0.9 * lobe * Math.exp(-y / 0.22);
      }
      _n.copy(N).multiplyScalar(c).addScaledVector(_b, s);
      _p.copy(p).addScaledVector(_n, rr);
      out.vert(_p, _n, (j / R) * uRep, vAcc / BARK_TILE[1], wind, barkLeaf);
    }
    if (first < 0) first = ringStart[0];
  }
  for (let k = 0; k < ringStart.length - 1; k++) {
    const r0 = ringStart[k];
    const r1 = ringStart[k + 1];
    for (let j = 0; j < R; j++) {
      out.tri(r0 + j, r1 + j, r0 + j + 1);
      out.tri(r0 + j + 1, r1 + j, r1 + j + 1);
    }
  }
  // close the tip
  const last = b.pts[b.pts.length - 1];
  const dir = last.clone().sub(b.pts[Math.max(0, b.pts.length - 2)]).normalize();
  const tip = last.clone().addScaledVector(dir, b.radii[b.pts.length - 1] * 2);
  const lastI = b.pts.length - 1;
  const apex = out.vert(tip, dir, 0.5 * uRep, (vAcc + 0.05) / BARK_TILE[1], [Math.min(1, Math.max(0, tip.y / H)) ** 2, b.bw[lastI] ?? 0, b.phase % 1, 0], [ao[lastI] ?? 1, 0, 0, ao[lastI] ?? 1]);
  const rl = ringStart[ringStart.length - 1];
  for (let j = 0; j < R; j++) out.tri(rl + j, apex, rl + j + 1);
}

function radialFor(lod: number, b: Branch): number {
  const r = b.radii[0];
  if (lod === 0) return b.level === 0 ? 18 : r > 0.12 ? 8 : r > 0.05 ? 6 : r > 0.025 ? 4 : 3;
  if (lod === 1) return b.level === 0 ? 10 : r > 0.1 ? 6 : r > 0.04 ? 4 : 3;
  return b.level === 0 ? 6 : 4;
}

function includeBranch(lod: number, b: Branch, twigs: boolean): boolean {
  if (lod === 0) return !b.twig || twigs;
  if (lod === 1) return !b.twig && b.radii[0] > 0.022;
  return b.level <= 1 && b.radii[0] > 0.05;
}

function strideFor(lod: number, b: Branch): number {
  if (lod === 0) return 1;
  if (lod === 1) return b.level === 0 ? 2 : 2;
  return Math.max(2, Math.floor(b.pts.length / 3));
}

export interface TreeLODGeometry {
  bark: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
  tris: number;
}

export interface TreeGeometry {
  lods: TreeLODGeometry[];
  height: number;
  /** Horizontal crown radius (m). */
  crownRadius: number;
  /** Trunk radius at breast height (collision). */
  trunkRadius: number;
}

function leafGeometry(sk: Skeleton, lod: number, seed: number): THREE.BufferGeometry {
  const out = new Builder();
  const def = SPECIES[sk.species];
  const keep = LOD_KEEP[lod];
  const grow = 1 / Math.sqrt(keep);
  const rng = mulberry32(seed * 31 + lod);
  const cc = sk.crownCenter;
  const cr = sk.crownRadii;
  const bend = def.form === 'conifer' ? 0.5 : 0.68;
  const c = new THREE.Vector3();
  const right = new THREE.Vector3();
  const nS = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const corner = new THREE.Vector3();
  // wind attribute: [main bend, branch sway, phase, flutter (tips flutter, bases barely)]
  const windLo = [0, 0, 0, 0.15];
  const windHi = [0, 0, 0, 1];
  const H = sk.height;
  // outer cards first: they fill the depth buffer early so the crown interior
  // is depth-rejected before shading (alpha-tested foliage overdraw)
  const order = (sk.cards as LeafCard[])
    .filter((cd) => cd.lodRank < keep)
    .map((cd) => ({ cd, r: ((cd.base.x - cc.x) / cr.x) ** 2 + ((cd.base.y - cc.y) / cr.y) ** 2 + ((cd.base.z - cc.z) / cr.z) ** 2 }))
    .sort((a, b) => b.r - a.r);
  for (const { cd: card } of order) {
    const size = card.size * grow;
    c.copy(card.base).addScaledVector(card.up, card.size * 0.5);
    if (lod >= 2) c.lerp(cc, lod === 2 ? 0.1 : 0.2);
    nS.set((c.x - cc.x) / (cr.x * cr.x), (c.y - cc.y) / (cr.y * cr.y), (c.z - cc.z) / (cr.z * cr.z)).normalize();
    nB.copy(card.normal).multiplyScalar(1 - bend).addScaledVector(nS, bend).normalize();
    right.copy(card.up).cross(card.normal).normalize();
    const [u0, v0, u1, v1] = cellUV(card.cell);
    const flip = rng() < 0.5;
    const ua = flip ? u1 : u0;
    const ub = flip ? u0 : u1;
    const mainW = Math.min(1, Math.max(0, c.y / H)) ** 2;
    const leaf: [number, number, number, number] = [card.lodRank / keep, card.healthRank, card.tone, card.ao];
    const base = out.count;
    windLo[0] = windHi[0] = mainW;
    windLo[1] = windHi[1] = card.bw;
    windLo[2] = windHi[2] = card.phase % 1;
    for (let k = 0; k < 4; k++) {
      const sx = k === 0 || k === 3 ? -0.5 : 0.5;
      const sy = k < 2 ? -0.5 : 0.5;
      corner.copy(c).addScaledVector(right, sx * size).addScaledVector(card.up, sy * size);
      out.vert(corner, nB, sx < 0 ? ua : ub, sy < 0 ? v0 : v1, sy > 0 ? windHi : windLo, leaf, c);
    }
    out.tri(base, base + 1, base + 2);
    out.tri(base, base + 2, base + 3);
  }
  return out.build(true);
}

/** Build all LOD geometries for one skeleton. */
export function buildTreeGeometry(sk: Skeleton, seed: number): TreeGeometry {
  const def = SPECIES[sk.species];
  const lods: TreeLODGeometry[] = [];
  const rr = mulberry32(seed + 5);
  const roots = 4 + Math.floor(rr() * 3);
  const rootPhase = rr() * 6.28;
  for (let lod = 0; lod < LOD_KEEP.length; lod++) {
    const woodLod = Math.min(lod, 2);
    const bark = new Builder();
    sk.branches.forEach((b, bi) => {
      if (!includeBranch(woodLod, b, def.showTwigs)) return;
      if (lod === 3 && b.level > 1) return;
      tube(bark, b, sk.branchAO[bi], sk.height, {
        radial: radialFor(woodLod, b),
        stride: strideFor(woodLod, b),
        flare: b.level === 0 && lod < 2 ? def.flare : 0,
        roots,
        rootPhase,
      });
    });
    const barkGeo = bark.build(false);
    const leaves = leafGeometry(sk, lod, seed);
    const tris = (barkGeo.index!.count + leaves.index!.count) / 3;
    lods.push({ bark: barkGeo, leaves, tris });
  }
  const trunk = sk.branches[0];
  const iBh = Math.max(0, trunk.pts.findIndex((p) => p.y > 1.3));
  return {
    lods,
    height: sk.height,
    crownRadius: Math.max(sk.crownRadii.x, sk.crownRadii.z),
    trunkRadius: trunk.radii[iBh] ?? 0.15,
  };
}
