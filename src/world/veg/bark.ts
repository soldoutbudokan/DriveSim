/**
 * Procedural bark texture sets (albedo + normal + roughness), tileable,
 * one per bark type. Each tile covers BARK_TILE (0.55 × 1.1 m) so trunks of
 * any size show bark features at their real scale:
 *   interlace — Norway / Freeman maple: fine, regular interlacing ridges
 *   furrow    — linden, ginkgo, red oak: vertical furrows between flat ridges
 *   plates    — honey locust: long flat plates split by dark fissures
 *   shaggy    — old silver maple: long strips peeling at the edges
 *   scaly     — blue spruce: small thin scales
 * Albedo is a near-neutral pattern (mean ~0.75) tinted by the species'
 * bark colour on the material.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { dataTex, noiseField, normalFromHeight, tex } from '../materials';
import type { BarkKind } from './species';

export interface BarkSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  rough: THREE.Texture;
}

const W = 512;
const H = 1024;

/** Tileable cellular noise: distance to the nearest and second-nearest feature points. */
function cells(nx: number, ny: number, seed: number, jitter = 0.9): (x: number, y: number) => [number, number, number] {
  const rng = mulberry32(seed);
  const fx = new Float32Array(nx * ny);
  const fy = new Float32Array(nx * ny);
  const id = new Float32Array(nx * ny);
  for (let i = 0; i < nx * ny; i++) {
    fx[i] = 0.5 + (rng() - 0.5) * jitter;
    fy[i] = 0.5 + (rng() - 0.5) * jitter;
    id[i] = rng();
  }
  return (x: number, y: number): [number, number, number] => {
    // x, y in cell units
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    let d1 = 9;
    let d2 = 9;
    let best = 0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const gx = cx + ox;
        const gy = cy + oy;
        const wx = ((gx % nx) + nx) % nx;
        const wy = ((gy % ny) + ny) % ny;
        const k = wy * nx + wx;
        const dx = gx + fx[k] - x;
        const dy = gy + fy[k] - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          best = id[k];
        } else if (d < d2) d2 = d;
      }
    }
    return [d1, d2, best];
  };
}

const cache = new Map<BarkKind, BarkSet>();
let noises: Float32Array[] | null = null;
const sstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function barkSet(kind: BarkKind): BarkSet {
  const hit = cache.get(kind);
  if (hit) return hit;
  noises ??= [noiseField(W, H, 51, 8, 4, 0.55), noiseField(W, H, 53, 24, 4, 0.55), noiseField(W, H, 57, 3, 3, 0.5)];
  const [n1, n2, n3] = noises;
  // the same noise read with v squeezed or stretched gives grain along the trunk
  const grain = (x: number, y: number, k: number): number => n2[((Math.floor(y / k) + 331) % H) * W + ((x * 3 + 77) % W)];
  const height = new Float32Array(W * H);
  const alb = new Float32Array(W * H * 3);
  const rough = new Float32Array(W * H);
  const set = (i: number, h: number, l: number, tint: [number, number, number], r: number): void => {
    height[i] = h;
    alb[i * 3] = l * tint[0];
    alb[i * 3 + 1] = l * tint[1];
    alb[i * 3 + 2] = l * tint[2];
    rough[i] = r;
  };
  let cellF: ((x: number, y: number) => [number, number, number]) | null = null;
  if (kind === 'plates') cellF = cells(7, 3, 61, 0.95);
  if (kind === 'shaggy') cellF = cells(8, 2, 63, 0.95);
  if (kind === 'scaly') cellF = cells(14, 22, 67, 0.9);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const u = x / W;
      const v = y / H;
      const a = n1[i];
      const b = n2[i];
      const c = n3[i];
      // lichen / grime blotches shared by all kinds
      const blotch = Math.max(0, c - 0.58) * 2.2;
      const lichen: [number, number, number] = [1 - blotch * 0.12, 1 + blotch * 0.04, 1 - blotch * 0.2];
      const g = grain(x, y, 8);
      if (kind === 'interlace') {
        // interlacing ridges: slanted sets that wander, merge and break
        const w = (a - 0.5) * 1.5 + (b - 0.5) * 0.35;
        const w2 = (n1[((y + 400) % H) * W + ((x + 190) % W)] - 0.5) * 1.5 + (b - 0.5) * 0.35;
        const r1 = Math.abs(Math.sin((u * 7 + v * 2 + w) * Math.PI));
        const r2 = Math.abs(Math.sin((u * 7 - v * 2 + w2) * Math.PI));
        const m = Math.min(r1 + 0.18 * r2, r2 + 0.18 * r1);
        const ridge = sstep(0.05, 0.62, m);
        const h = ridge * 0.68 + g * 0.2 + b * 0.12;
        set(i, h, 0.46 + ridge * 0.32 + (g - 0.5) * 0.28 + (b - 0.5) * 0.14, lichen, 0.84 + (1 - ridge) * 0.13);
      } else if (kind === 'furrow') {
        // flat-topped vertical ridges, the furrows between them forking and closing
        const w = (a - 0.5) * 2.4 + (b - 0.5) * 0.35;
        const f = Math.abs(Math.sin((u * 7 + w) * Math.PI));
        const close = sstep(0.35, 0.7, n1[((y * 2 + 97) % H) * W + ((x + 60) % W)]) * 0.45;
        const flat = Math.max(close, sstep(0.04, 0.5, f));
        const crack = sstep(0.62, 0.72, n1[((y * 3 + 211) % H) * W + (Math.floor(x / 2 + 40) % W)]) * 0.12;
        const h = flat * 0.75 + g * 0.17 + b * 0.08 - crack;
        set(i, h, 0.4 + flat * 0.36 + (g - 0.5) * 0.3 + (b - 0.5) * 0.12 - crack, lichen, 0.82 + (1 - flat) * 0.16);
      } else if (kind === 'plates' && cellF) {
        // long narrow plates, ragged at the edges, thin layers lifting at the ends
        const [d1, d2, id] = cellF(u * 7 + (a - 0.5) * 0.9 + (b - 0.5) * 0.35, v * 3 + (a - 0.5) * 0.5);
        const wide = 0.03 + 0.1 * n1[((y + 123) % H) * W + ((x + 77) % W)];
        const plate = sstep(0.01, wide * 2, d2 - d1);
        // stepped layers inside a plate
        const step = Math.floor((d1 * 1.6 + (b - 0.5) * 0.5 + (a - 0.5) * 0.5) * 5) / 5;
        const h = plate * (0.72 + id * 0.12 - step * 0.22) + g * 0.12 + b * 0.05;
        set(i, h, 0.36 + plate * (0.32 + id * 0.14 - step * 0.1) + (g - 0.5) * 0.24 + (b - 0.5) * 0.1, lichen, 0.8 + (1 - plate) * 0.17);
      } else if (kind === 'shaggy' && cellF) {
        // long strips lifting along their edges over darker under-bark
        const [d1, d2, id] = cellF(u * 8 + (a - 0.5) * 1.2 + (b - 0.5) * 0.25, v * 2 + (c - 0.5) * 0.8);
        const e = d2 - d1;
        const strip = sstep(0.02, 0.2, e);
        const curl = Math.exp(-Math.pow((e - 0.2) / 0.09, 2)) * 0.22;
        const layer = Math.floor((d1 + (a - 0.5) * 0.6 + id) * 4) / 4;
        const h = strip * 0.6 + curl + g * 0.16 + layer * 0.08;
        set(i, h, 0.44 + strip * 0.26 + curl * 0.3 + (id - 0.5) * 0.1 + (g - 0.5) * 0.24, lichen, 0.8 + (1 - strip) * 0.16);
      } else if (cellF) {
        // scaly: small rounded flakes
        const [d1, d2, id] = cellF(u * 14 + (a - 0.5) * 0.9 + (b - 0.5) * 0.7, v * 22 + (b - 0.5) * 0.9);
        const edge = Math.min(1, (d2 - d1) * 2.6);
        const sc = Math.pow(edge, 0.6);
        const h = sc * 0.8 + (1 - d1) * 0.2;
        set(i, h, 0.38 + sc * 0.48 + (id - 0.5) * 0.14, lichen, 0.8 + (1 - sc) * 0.15);
      }
    }
  }
  // pack
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  let mean = 0;
  for (let i = 0; i < W * H; i++) mean += alb[i * 3 + 1];
  mean /= W * H;
  const k = 0.78 / Math.max(0.1, mean);
  for (let i = 0; i < W * H; i++) {
    img.data[i * 4] = Math.min(255, alb[i * 3] * k * 255);
    img.data[i * 4 + 1] = Math.min(255, alb[i * 3 + 1] * k * 255);
    img.data[i * 4 + 2] = Math.min(255, alb[i * 3 + 2] * k * 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const rc = document.createElement('canvas');
  rc.width = W;
  rc.height = H;
  const rg = rc.getContext('2d')!;
  const rimg = rg.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const r = Math.min(255, rough[i] * 255);
    rimg.data[i * 4] = 255;
    rimg.data[i * 4 + 1] = r;
    rimg.data[i * 4 + 2] = 0;
    rimg.data[i * 4 + 3] = 255;
  }
  rg.putImageData(rimg, 0, 0);
  const out: BarkSet = {
    map: tex(c),
    normal: dataTex(normalFromHeight(height, W, H, kind === 'interlace' ? 2.2 : 3.2)),
    rough: dataTex(rc),
  };
  cache.set(kind, out);
  return out;
}
