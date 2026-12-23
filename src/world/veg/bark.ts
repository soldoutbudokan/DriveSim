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

const W = 256;
const H = 512;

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

export function barkSet(kind: BarkKind): BarkSet {
  const hit = cache.get(kind);
  if (hit) return hit;
  const n1 = noiseField(W, H, 51, 8, 4, 0.55);
  const n2 = noiseField(W, H, 53, 24, 3, 0.5);
  const n3 = noiseField(W, H, 57, 3, 3, 0.5);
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
  if (kind === 'plates') cellF = cells(5, 4, 61, 0.8);
  if (kind === 'shaggy') cellF = cells(9, 3, 63, 0.85);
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
      if (kind === 'interlace') {
        // interlacing diamonds: two crossing sets of slanted ridges warped by noise
        const w = (a - 0.5) * 0.9;
        const r1 = Math.abs(Math.sin((u * 9 + v * 2.2 + w) * Math.PI));
        const r2 = Math.abs(Math.sin((u * 9 - v * 2.2 + w * 0.8) * Math.PI));
        const ridge = Math.pow(Math.min(r1, r2), 0.6);
        const h = ridge * 0.75 + b * 0.25;
        set(i, h, 0.55 + h * 0.4 + (b - 0.5) * 0.1, lichen, 0.82 + (1 - h) * 0.15);
      } else if (kind === 'furrow') {
        // long vertical ridges with wandering, branching furrows
        const w = (a - 0.5) * 1.6 + (b - 0.5) * 0.3;
        const f = Math.abs(Math.sin((u * 7 + w) * Math.PI));
        const flat = Math.min(1, Math.pow(f, 0.35) * 1.15);
        const h = flat * 0.8 + b * 0.2;
        set(i, h, 0.42 + flat * 0.5 + (b - 0.5) * 0.12, lichen, 0.8 + (1 - flat) * 0.18);
      } else if (kind === 'plates' && cellF) {
        // plates elongated 4:1 vertically, dark deep fissures
        const [d1, d2, id] = cellF(u * 5 + (a - 0.5) * 0.4, v * 4);
        const edge = Math.min(1, (d2 - d1) * 3.2);
        const plate = Math.pow(edge, 0.5);
        const h = plate * (0.82 + id * 0.18) + (b - 0.5) * 0.12;
        set(i, h, 0.3 + plate * (0.55 + id * 0.15) + (b - 0.5) * 0.1, lichen, 0.78 + (1 - plate) * 0.2);
      } else if (kind === 'shaggy' && cellF) {
        // long strips, edges curling up (lighter, raised) over darker under-bark
        const [d1, d2, id] = cellF(u * 9 + (a - 0.5) * 0.6, v * 3);
        const edge = Math.min(1, (d2 - d1) * 2.4);
        const strip = Math.pow(edge, 0.7);
        const curl = Math.exp(-Math.pow((edge - 0.18) / 0.1, 2)) * 0.5;
        const h = strip * 0.7 + curl + b * 0.15;
        set(i, h, 0.42 + strip * 0.42 + curl * 0.3 + (id - 0.5) * 0.12 + (b - 0.5) * 0.08, lichen, 0.75 + (1 - strip) * 0.2);
      } else if (cellF) {
        // scaly: small rounded flakes
        const [d1, d2, id] = cellF(u * 14 + (a - 0.5) * 0.5, v * 22);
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
