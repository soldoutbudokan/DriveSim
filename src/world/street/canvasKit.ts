/**
 * Small canvas toolkit for the streetscape textures: canvas/texture
 * constructors, a seeded tileable value-noise field, height → normal-map
 * conversion and a few 2D drawing helpers (rounded rectangles, text that
 * fits a box). Kept local to the street modules so they do not depend on
 * the shared surface-material toolkit.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';

export function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Colour texture (sRGB) from a canvas. */
export function colorTex(c: HTMLCanvasElement, repeat = false, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Data texture (normal / roughness): linear, never sRGB. */
export function dataTex(c: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * Tileable fractal value noise (0..1) on a w×h grid. `cx`/`cy` are lattice
 * cells across each axis for the first octave (anisotropic fields give
 * streaks: cy ≫ cx stretches features horizontally).
 */
export function noise2(w: number, h: number, seed: number, cx: number, cy: number, octaves = 4, gain = 0.5): Float32Array {
  const out = new Float32Array(w * h);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const fx = Math.max(1, Math.round(cx * 2 ** o));
    const fy = Math.max(1, Math.round(cy * 2 ** o));
    const rng = mulberry32(seed * 7919 + o * 104729);
    const lat = new Float32Array(fx * fy);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    for (let y = 0; y < h; y++) {
      const py = (y / h) * fy;
      const y0 = Math.floor(py);
      const ty = smooth(py - y0);
      const ya = y0 % fy;
      const yb = (y0 + 1) % fy;
      for (let x = 0; x < w; x++) {
        const px = (x / w) * fx;
        const x0 = Math.floor(px);
        const tx = smooth(px - x0);
        const xa = x0 % fx;
        const xb = (x0 + 1) % fx;
        const a = lat[ya * fx + xa];
        const b = lat[ya * fx + xb];
        const c = lat[yb * fx + xa];
        const d = lat[yb * fx + xb];
        out[y * w + x] += amp * ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty);
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Tangent-space normal map canvas from a height field (wraps at the edges). */
export function normalCanvas(height: Float32Array, w: number, h: number, strength: number): HTMLCanvasElement {
  const [c, g] = makeCanvas(w, h);
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = height[y * w + ((x - 1 + w) % w)];
      const r = height[y * w + ((x + 1) % w)];
      const u = height[((y - 1 + h) % h) * w + x];
      const d = height[((y + 1) % h) * w + x];
      let nx = (l - r) * strength;
      let ny = (d - u) * strength;
      let nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const i = (y * w + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Fill a canvas from a per-pixel colour function (r,g,b 0..255). */
export function paintPixels(g: CanvasRenderingContext2D, w: number, h: number, fn: (x: number, y: number, i: number) => [number, number, number]): void {
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const [r, gg, b] = fn(x, y, i);
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = gg;
      img.data[i * 4 + 2] = b;
      img.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/** Draw text centred on (cx, cy), shrinking the font until it fits maxW. */
export function fitText(g: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, size: number, weight: string, family: string): number {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (g.measureText(text).width > maxW && s > 6) {
    s -= 1;
    g.font = `${weight} ${s}px ${family}`;
  }
  g.fillText(text, cx, cy);
  return s;
}

/** Humanist sans stack standing in for Clearview Hwy on street-name blades. */
export const CLEARVIEW = '"Clearview Hwy", "ClearviewHwy", "Segoe UI", Carlito, Calibri, "Frutiger", "Myriad Pro", "Noto Sans", "DejaVu Sans", sans-serif';
/** Highway Gothic-like stack for Ontario regulatory sign legends. */
export const HWY_GOTHIC = '"Highway Gothic", "Roadgeek 2005", "DIN Alternate", "Arial Narrow", "Liberation Sans Narrow", "Liberation Sans", Arial, sans-serif';
/** Neutral grotesque for decals, ads and brand marks. */
export const SANS = 'Inter, "Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif';
