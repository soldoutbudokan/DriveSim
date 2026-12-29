/**
 * Procedural texture sets for the road surfaces (asphalt aggregate, cast
 * concrete, cast-iron tactile plates, manhole covers, catch-basin grates,
 * utility vault plates) plus a shared multi-channel noise texture used by
 * the road shaders. Everything is generated once into typed arrays and
 * uploaded as mipmapped, anisotropically filtered DataTextures (flipY off,
 * so texel row j is +v / world +z — the normal maps below use that
 * convention: tangent-space x = +u, y = +v).
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { noiseField } from '../materials';

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/** RGBA8 data texture, tiled, mipmapped, anisotropic. */
export function dataTexture(data: Uint8Array, w: number, h: number, srgb: boolean, repeat = true): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  // three clamps this to the device maximum; grazing chase-cam views need it
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

/** Height field (wrapping) → tangent-space normal map bytes (x = +u, y = +v). */
export function normalBytes(height: Float32Array, w: number, h: number, strength: number, out?: Uint8Array): Uint8Array {
  const d = out ?? new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const yp = ((y + 1) % h) * w;
    const yr = y * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const du = (height[yr + xp] - height[yr + xm]) * strength;
      const dv = (height[yp + x] - height[ym + x]) * strength;
      const l = Math.hypot(du, dv, 1);
      const i = (yr + x) * 4;
      d[i] = ((-du / l) * 0.5 + 0.5) * 255;
      d[i + 1] = ((-dv / l) * 0.5 + 0.5) * 255;
      d[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  return d;
}

const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Canvas helper for vector-drawn pieces (letters on covers, etc.). */
function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

const cache = new Map<string, unknown>();
function cached<T>(key: string, build: () => T): T {
  if (cache.has(key)) return cache.get(key) as T;
  const v = build();
  cache.set(key, v);
  return v;
}

export interface SurfaceTextures {
  /** sRGB albedo. */
  map: THREE.DataTexture;
  /** Tangent-space normal (x = +u, y = +v). */
  normal: THREE.DataTexture;
  /** R = roughness, G = cavity/AO, B = metalness, A = height. */
  data: THREE.DataTexture;
  /** World metres covered by one tile. */
  tile: number;
}

/* ------------------------------------------------------------------ */
/* shared noise                                                        */
/* ------------------------------------------------------------------ */

/**
 * 256² tileable value-noise texture used by every road shader:
 * R = 4-cell fbm (macro), G = 9-cell fbm, B = 23-cell fbm, A = 64-cell grain.
 * Sampled at several world scales to break tiling and drive wear masks.
 */
export function roadNoiseTexture(): THREE.DataTexture {
  return cached('roadNoise', () => {
    const n = 256;
    const a = noiseField(n, n, 101, 4, 5, 0.55);
    const b = noiseField(n, n, 202, 9, 4, 0.5);
    const c = noiseField(n, n, 303, 23, 3, 0.5);
    const g = noiseField(n, n, 404, 64, 2, 0.5);
    const d = new Uint8Array(n * n * 4);
    // stretch each channel to the full 0..1 range so thresholds behave
    const stretch = (f: Float32Array): void => {
      let lo = 1;
      let hi = 0;
      for (const v of f) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      for (let i = 0; i < f.length; i++) f[i] = (f[i] - lo) / (hi - lo);
    };
    stretch(a);
    stretch(b);
    stretch(c);
    stretch(g);
    for (let i = 0; i < n * n; i++) {
      d[i * 4] = a[i] * 255;
      d[i * 4 + 1] = b[i] * 255;
      d[i * 4 + 2] = c[i] * 255;
      d[i * 4 + 3] = g[i] * 255;
    }
    return dataTexture(d, n, n, false);
  });
}

/* ------------------------------------------------------------------ */
/* asphalt                                                             */
/* ------------------------------------------------------------------ */

/**
 * Aged dense-graded asphalt, 1024² over 3 m (~3 mm/texel): oxidised grey
 * binder/fines with embedded aggregate — mostly grey limestone/granite with
 * a few warm and dark stones — whose worn tops are exposed and polished.
 * Mean albedo lands near #5C5C5A; contrast stays soft so it never reads as
 * a 'salt' speckle at distance.
 */
export function asphaltTextures(): SurfaceTextures {
  return cached('asphalt', () => {
    const n = 1024;
    const tile = 3.0;
    const mmPerPx = (tile * 1000) / n;
    const rng = mulberry32(9127);
    const fines = noiseField(n, n, 77, 128, 2, 0.6);
    const blot = noiseField(n, n, 78, 12, 3, 0.5);
    const col = new Float32Array(n * n * 3);
    const height = new Float32Array(n * n);
    const rough = new Float32Array(n * n);
    const stone = new Float32Array(n * n); // stone coverage (for cavity)
    for (let i = 0; i < n * n; i++) {
      // binder + fine sand: warm-neutral grey, slight blotching
      const f = fines[i];
      const v = 60 + (f - 0.5) * 26 + (blot[i] - 0.5) * 10;
      col[i * 3] = v;
      col[i * 3 + 1] = v - 0.5;
      col[i * 3 + 2] = v - 2;
      height[i] = 0.18 + f * 0.12;
      rough[i] = 0.9 + f * 0.08;
    }
    // stone palette (sRGB): grey limestone, granite, warm sandstone, dark trap rock
    const palette: Array<[number, number, number, number]> = [
      [128, 127, 122, 0.34],
      [108, 107, 103, 0.24],
      [146, 142, 134, 0.12],
      [124, 114, 102, 0.1],
      [134, 118, 110, 0.06],
      [76, 76, 75, 0.14],
    ];
    const pickColour = (): [number, number, number] => {
      let r = rng();
      for (const p of palette) {
        if ((r -= p[3]) <= 0) return [p[0], p[1], p[2]];
      }
      return [palette[0][0], palette[0][1], palette[0][2]];
    };
    const drawStone = (cx: number, cy: number, rPx: number): void => {
      const [sr, sg, sb] = pickColour();
      const jit = 0.82 + rng() * 0.3;
      const aspect = 0.55 + rng() * 0.45;
      const rot = rng() * Math.PI;
      const cr = Math.cos(rot);
      const sn = Math.sin(rot);
      // angular jitter → angular crushed-stone outline
      const lobes = [rng(), rng(), rng(), rng(), rng()];
      const flat = 0.35 + rng() * 0.4; // how much of the top is worn flat
      const rx = rPx;
      const ry = rPx * aspect;
      const R = Math.ceil(rPx * 1.25) + 1;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const lx = (dx * cr + dy * sn) / rx;
          const ly = (-dx * sn + dy * cr) / ry;
          const ang = Math.atan2(ly, lx);
          let edge = 1;
          for (let k = 0; k < 5; k++) edge += (lobes[k] - 0.5) * 0.16 * Math.cos(ang * (k + 2) + lobes[(k + 1) % 5] * 6.28);
          const dd = Math.hypot(lx, ly) / edge;
          if (dd >= 1) continue;
          const x = (((Math.round(cx) + dx) % n) + n) % n;
          const y = (((Math.round(cy) + dy) % n) + n) % n;
          const i = y * n + x;
          // dome with a worn flat top
          const hh = 0.45 + 0.55 * Math.min(1, (1 - dd * dd) / (1 - flat * flat + 1e-3));
          if (hh <= height[i]) continue;
          // stone edges sink into the binder: blend colour toward binder near the rim
          const rim = Math.min(1, (1 - dd) * 4);
          const shade = jit * (0.86 + 0.14 * (1 - dd));
          const k = rim * 0.85;
          col[i * 3] = col[i * 3] * (1 - k) + sr * shade * k;
          col[i * 3 + 1] = col[i * 3 + 1] * (1 - k) + sg * shade * k;
          col[i * 3 + 2] = col[i * 3 + 2] * (1 - k) + sb * shade * k;
          height[i] = hh;
          rough[i] = 0.78 - (1 - dd) * 0.14;
          stone[i] = Math.max(stone[i], rim);
        }
      }
    };
    // size distribution in mm (coarse → fine so small stones fill gaps)
    const bands: Array<[number, number, number]> = [
      [9, 14, 900],
      [5.5, 9, 3600],
      [3, 5.5, 9000],
      [1.6, 3, 16000],
    ];
    for (const [lo, hi, count] of bands) {
      for (let k = 0; k < count; k++) {
        const rMm = (lo + rng() * (hi - lo)) / 2;
        drawStone(rng() * n, rng() * n, rMm / mmPerPx);
      }
    }
    // plucked-out voids and pores
    for (let k = 0; k < 2600; k++) {
      const cx = Math.floor(rng() * n);
      const cy = Math.floor(rng() * n);
      const r = 0.6 + rng() * 1.6;
      const R = Math.ceil(r);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const dd = Math.hypot(dx, dy) / r;
          if (dd >= 1) continue;
          const i = ((cy + dy + n) % n) * n + ((cx + dx + n) % n);
          if (stone[i] > 0.6) continue;
          const k2 = (1 - dd) * 0.6;
          col[i * 3] *= 1 - k2;
          col[i * 3 + 1] *= 1 - k2;
          col[i * 3 + 2] *= 1 - k2;
          height[i] -= 0.12 * (1 - dd);
        }
      }
    }
    // normalise mean to the target aged-asphalt grey (#5C5C5A ≈ 92,92,90)
    let mean = 0;
    for (let i = 0; i < n * n; i++) mean += col[i * 3 + 1];
    mean /= n * n;
    const gain = 92 / mean;
    const map = new Uint8Array(n * n * 4);
    const data = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      map[i * 4] = clampByte(col[i * 3] * gain);
      map[i * 4 + 1] = clampByte(col[i * 3 + 1] * gain);
      map[i * 4 + 2] = clampByte(col[i * 3 + 2] * gain);
      map[i * 4 + 3] = 255;
      data[i * 4] = clampByte(rough[i] * 255);
      data[i * 4 + 1] = clampByte((0.55 + height[i] * 0.45) * 255);
      data[i * 4 + 2] = clampByte(stone[i] * 255);
      data[i * 4 + 3] = clampByte(height[i] * 255);
    }
    return {
      map: dataTexture(map, n, n, true),
      normal: dataTexture(normalBytes(height, n, n, 2.2), n, n, false),
      data: dataTexture(data, n, n, false),
      tile,
    };
  });
}

/* ------------------------------------------------------------------ */
/* concrete                                                            */
/* ------------------------------------------------------------------ */

/**
 * Cast-in-place concrete, 1024² over 2 m: cement paste with fine sand,
 * sparse small aggregate, bug holes and mottling. The normal map carries a
 * light broom finish whose grooves run along texture +v (lay +v across the
 * walking direction). `broom = false` gives a smooth float finish (track
 * slab, curbs).
 */
export function concreteTextures(broom: boolean): SurfaceTextures {
  return cached(`concrete-${broom}`, () => {
    const n = 1024;
    const tile = 2.0;
    const rng = mulberry32(broom ? 5151 : 6161);
    const sand = noiseField(n, n, 31, 256, 2, 0.6);
    const mottle = noiseField(n, n, 32, 6, 4, 0.55);
    const mid = noiseField(n, n, 33, 40, 3, 0.5);
    const col = new Float32Array(n * n);
    const height = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      col[i] = 0.93 + (sand[i] - 0.5) * 0.1 + (mottle[i] - 0.5) * 0.12 + (mid[i] - 0.5) * 0.05;
      height[i] = 0.5 + (sand[i] - 0.5) * 0.25 + (mid[i] - 0.5) * 0.12;
    }
    if (broom) {
      // broom grooves: thin streaks varying along u, running along v with a slow wobble
      const streak = new Float32Array(n);
      for (let x = 0; x < n; x++) streak[x] = 0;
      for (let k = 0; k < 900; k++) {
        const x0 = Math.floor(rng() * n);
        const amp = 0.25 + rng() * 0.6;
        const w = 1 + Math.floor(rng() * 2);
        for (let dx = 0; dx < w; dx++) streak[(x0 + dx) % n] -= amp / w;
      }
      const wob = noiseField(n, n, 34, 8, 2, 0.5);
      const fade = noiseField(n, n, 35, 16, 3, 0.5);
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const i = y * n + x;
          const xs = Math.floor(x + (wob[i] - 0.5) * 14 + n) % n;
          height[i] += streak[xs] * 0.11 * (0.5 + fade[i]);
        }
      }
    }
    // sparse exposed aggregate + bug holes
    for (let k = 0; k < 2200; k++) {
      const cx = Math.floor(rng() * n);
      const cy = Math.floor(rng() * n);
      const r = 0.8 + rng() * 2.2;
      const dark = rng() < 0.5;
      const tone = dark ? 0.8 + rng() * 0.1 : 1.03 + rng() * 0.08;
      const R = Math.ceil(r);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const dd = Math.hypot(dx, dy) / r;
          if (dd >= 1) continue;
          const i = ((cy + dy + n) % n) * n + ((cx + dx + n) % n);
          col[i] = col[i] * 0.4 + col[i] * tone * 0.6;
          height[i] += (1 - dd) * 0.08;
        }
      }
    }
    for (let k = 0; k < 1400; k++) {
      const cx = Math.floor(rng() * n);
      const cy = Math.floor(rng() * n);
      const r = 0.5 + rng() * 1.3;
      const R = Math.ceil(r);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const dd = Math.hypot(dx, dy) / r;
          if (dd >= 1) continue;
          const i = ((cy + dy + n) % n) * n + ((cx + dx + n) % n);
          col[i] *= 0.62 + dd * 0.38;
          height[i] -= (1 - dd) * 0.25;
        }
      }
    }
    const map = new Uint8Array(n * n * 4);
    const data = new Uint8Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      // neutral-warm light grey; tinted per use by the material colour
      const v = col[i];
      map[i * 4] = clampByte(v * 196);
      map[i * 4 + 1] = clampByte(v * 192);
      map[i * 4 + 2] = clampByte(v * 184);
      map[i * 4 + 3] = 255;
      data[i * 4] = clampByte((0.86 + (sand[i] - 0.5) * 0.1) * 255);
      data[i * 4 + 1] = clampByte((0.7 + height[i] * 0.3) * 255);
      data[i * 4 + 2] = 0;
      data[i * 4 + 3] = clampByte(height[i] * 255);
    }
    return {
      map: dataTexture(map, n, n, true),
      normal: dataTexture(normalBytes(height, n, n, broom ? 3.0 : 2.0), n, n, false),
      data: dataTexture(data, n, n, false),
      tile,
    };
  });
}

/* ------------------------------------------------------------------ */
/* cast iron pieces                                                    */
/* ------------------------------------------------------------------ */

export interface IronTextures {
  map: THREE.DataTexture;
  normal: THREE.DataTexture;
  /** G = roughness, B = metalness (three.js roughnessMap / metalnessMap layout). */
  data: THREE.DataTexture;
}

/** Build map/normal/data from per-texel fields. */
function ironSet(n: number, w: number, height: Float32Array, rgb: Float32Array, rough: Float32Array, metal: Float32Array, strength: number, repeat: boolean): IronTextures {
  const map = new Uint8Array(n * w * 4);
  const data = new Uint8Array(n * w * 4);
  for (let i = 0; i < n * w; i++) {
    // Weathered iron is mostly oxide, dirt and dust — a dielectric — so the
    // patina keeps its colour as albedo; only the traffic-polished raised
    // pattern is bare metal, whose colour is its (bright, grey) F0. Using the
    // dark patina colour as F0 renders the covers as black holes.
    const m = Math.max(0, Math.min(1, (metal[i] - 0.45) / 0.4));
    const pm = m * m * (3 - 2 * m) * 0.9;
    const hole = rgb[i * 3] < 24 ? 1 : 0; // open slots / pick holes stay dark
    const lift = hole ? 1 : 1.3;
    map[i * 4] = clampByte(rgb[i * 3] * lift * (1 - pm) + 168 * pm);
    map[i * 4 + 1] = clampByte(rgb[i * 3 + 1] * lift * (1 - pm) + 166 * pm);
    map[i * 4 + 2] = clampByte(rgb[i * 3 + 2] * lift * (1 - pm) + 161 * pm);
    map[i * 4 + 3] = 255;
    // three.js reads roughness from G and metalness from B
    data[i * 4] = 255;
    data[i * 4 + 1] = clampByte(rough[i] * 255);
    data[i * 4 + 2] = clampByte(pm * 255);
    data[i * 4 + 3] = 255;
  }
  return {
    map: dataTexture(map, w, n, true, repeat),
    normal: dataTexture(normalBytes(height, w, n, strength), w, n, false, repeat),
    data: dataTexture(data, w, n, false, repeat),
  };
}

/**
 * Cast-iron truncated-dome tactile plate (Toronto: unpainted iron, never
 * yellow plastic). 512² = one 0.6 × 0.6 m module, 10 × 10 domes at 60 mm,
 * 24 mm base / 12 mm top; dark brown-grey patina with rust and dome tops
 * polished by foot traffic.
 */
export function tactileTextures(): IronTextures {
  return cached('tactile', () => {
    const n = 512;
    const rng = mulberry32(4411);
    const rustN = noiseField(n, n, 41, 6, 4, 0.55);
    const grain = noiseField(n, n, 42, 96, 2, 0.5);
    const height = new Float32Array(n * n);
    const rgb = new Float32Array(n * n * 3);
    const rough = new Float32Array(n * n);
    const metal = new Float32Array(n * n);
    const px = n / 0.6; // texels per metre
    const pitch = 0.06 * px;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        // dome field
        const gx = ((x + 0.5) % pitch) - pitch / 2;
        const gy = ((y + 0.5) % pitch) - pitch / 2;
        const r = Math.hypot(gx, gy) / px; // metres from dome centre
        let h = 0;
        if (r < 0.006) h = 1;
        else if (r < 0.012) h = 1 - ((r - 0.006) / 0.006) * 0.85;
        else if (r < 0.0135) h = 0.15 * (1 - (r - 0.012) / 0.0015);
        // module border groove
        const bx = Math.min(x, n - 1 - x);
        const by = Math.min(y, n - 1 - y);
        const border = Math.min(bx, by);
        if (border < 3) h = -0.4;
        else if (border < 9) h = Math.max(h, 0.05);
        h += (grain[i] - 0.5) * 0.12;
        height[i] = h;
        // patina: dark brown-grey, rust blooms in the recesses
        const rust = Math.max(0, Math.min(1, (rustN[i] - 0.42) * 2.4)) * (h < 0.5 ? 1 : 0.35);
        const base = 0.85 + (grain[i] - 0.5) * 0.25;
        let cr = 62 * base;
        let cg = 56 * base;
        let cb = 50 * base;
        cr = cr * (1 - rust) + 132 * rust * base;
        cg = cg * (1 - rust) + 72 * rust * base;
        cb = cb * (1 - rust) + 42 * rust * base;
        // worn dome tops: polished bare iron
        const polish = h > 0.85 ? 1 : 0;
        cr = cr * (1 - polish * 0.6) + 112 * polish * 0.6;
        cg = cg * (1 - polish * 0.6) + 108 * polish * 0.6;
        cb = cb * (1 - polish * 0.6) + 102 * polish * 0.6;
        if (border < 3) {
          cr *= 0.45;
          cg *= 0.45;
          cb *= 0.45;
        }
        rgb[i * 3] = cr;
        rgb[i * 3 + 1] = cg;
        rgb[i * 3 + 2] = cb;
        rough[i] = polish ? 0.42 : 0.78 + rust * 0.15;
        metal[i] = polish ? 0.75 : 0.25 * (1 - rust);
      }
    }
    void rng;
    return ironSet(n, n, height, rgb, rough, metal, 4.5, true);
  });
}

/**
 * Round cast-iron sanitary/storm manhole cover with frame: 512² over
 * 0.84 m (0.66 m lid + frame). Raised concentric ring + radial rib pattern
 * with a lettered band; raised parts traffic-polished, recesses gritty.
 * Texels outside the frame are neutral (the decal is a disc).
 */
export function manholeTextures(): IronTextures {
  return cached('manhole', () => {
    const n = 512;
    const span = 0.84;
    const px = n / span;
    const grain = noiseField(n, n, 51, 80, 2, 0.5);
    const rustN = noiseField(n, n, 52, 7, 4, 0.55);
    // lettering via canvas, then sampled as a raise mask
    const [c, g] = canvas2d(n, n);
    g.fillStyle = '#000';
    g.fillRect(0, 0, n, n);
    g.fillStyle = '#fff';
    g.font = `bold ${Math.round(0.05 * px)}px Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const drawArc = (text: string, radius: number, centreAngle: number, flip: boolean): void => {
      const chars = text.split('');
      const step = (0.045 * px) / radius;
      const a0 = centreAngle - (step * (chars.length - 1)) / 2;
      chars.forEach((ch, k) => {
        const a = a0 + k * step * (flip ? -1 : 1);
        g.save();
        g.translate(n / 2 + Math.cos(a) * radius, n / 2 + Math.sin(a) * radius);
        g.rotate(a + (flip ? -Math.PI / 2 : Math.PI / 2));
        g.fillText(ch, 0, 0);
        g.restore();
      });
    };
    drawArc('CITY OF TORONTO', 0.245 * px, -Math.PI / 2, false);
    drawArc('SEWER', 0.245 * px, Math.PI / 2, true);
    const letters = g.getImageData(0, 0, n, n).data;
    const height = new Float32Array(n * n);
    const rgb = new Float32Array(n * n * 3);
    const rough = new Float32Array(n * n);
    const metal = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const dx = (x + 0.5 - n / 2) / px;
        const dy = (y + 0.5 - n / 2) / px;
        const r = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx);
        let h = 0.3;
        let raised = 0;
        if (r > 0.42) {
          h = 0.2; // outside the frame (masked by geometry)
        } else if (r > 0.345) {
          h = 0.7 + (grain[i] - 0.5) * 0.1; // frame flange
          raised = 0.5;
        } else if (r > 0.33) {
          h = -0.6; // gap between lid and frame
        } else {
          // lid: rings + radial ribs + letter band
          const ring = Math.abs(((r * 1000) % 40) - 20) < 6 ? 1 : 0;
          const ribs = Math.abs(Math.sin(a * 12)) > 0.93 ? 1 : 0;
          const band = r > 0.22 && r < 0.27;
          const letter = letters[i * 4] > 110 ? 1 : 0;
          if (band) raised = letter;
          else if (r < 0.205) raised = Math.max(ring, ribs * (r > 0.06 ? 1 : 0));
          else raised = r > 0.3 ? 1 : 0;
          if (r < 0.03) raised = 1;
          h = 0.35 + raised * 0.45 + (grain[i] - 0.5) * 0.1;
        }
        height[i] = h;
        const rust = Math.max(0, Math.min(1, (rustN[i] - 0.45) * 2.2)) * (1 - raised);
        const base = 0.85 + (grain[i] - 0.5) * 0.3;
        let cr = 50 * base;
        let cg = 46 * base;
        let cb = 42 * base;
        cr = cr * (1 - rust) + 104 * rust;
        cg = cg * (1 - rust) + 64 * rust;
        cb = cb * (1 - rust) + 42 * rust;
        const pol = raised > 0.9 ? 1 : raised * 0.6;
        cr = cr * (1 - pol * 0.55) + 118 * pol * 0.55;
        cg = cg * (1 - pol * 0.55) + 114 * pol * 0.55;
        cb = cb * (1 - pol * 0.55) + 108 * pol * 0.55;
        if (h < -0.3) {
          cr = 20;
          cg = 19;
          cb = 18;
        }
        rgb[i * 3] = cr;
        rgb[i * 3 + 1] = cg;
        rgb[i * 3 + 2] = cb;
        rough[i] = 0.45 + (1 - pol) * 0.4;
        metal[i] = 0.2 + pol * 0.6;
      }
    }
    return ironSet(n, n, height, rgb, rough, metal, 5, false);
  });
}

/**
 * Rectangular catch-basin grate in its frame, 512 × 384 over 0.68 × 0.51 m:
 * cast-iron bars with near-black openings (slots run across the gutter
 * flow so bike wheels can't drop in), grit caught along the bars.
 */
export function grateTextures(): IronTextures {
  return cached('grate', () => {
    const w = 512;
    const n = 384;
    const pxu = w / 0.68;
    const grain = noiseField(w, n, 61, 64, 2, 0.5);
    const rustN = noiseField(w, n, 62, 6, 4, 0.55);
    const height = new Float32Array(w * n);
    const rgb = new Float32Array(w * n * 3);
    const rough = new Float32Array(w * n);
    const metal = new Float32Array(w * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u = (x + 0.5) / pxu; // metres along the curb
        const v = (y + 0.5) / pxu; // metres across
        const eu = Math.min(u, 0.68 - u);
        const ev = Math.min(v, 0.51 - v);
        let h: number;
        let open = 0;
        let pol = 0;
        if (eu < 0.035 || ev < 0.035) {
          h = 0.75; // frame
          pol = 0.4;
        } else if (eu < 0.045 || ev < 0.045) {
          h = -0.3; // seat gap
          open = 0.6;
        } else {
          // bars along v (across the gutter) every 45 mm, 20 mm wide, with two cross ribs
          const bu = ((u - 0.045) % 0.045) - 0.0225;
          const barU = Math.abs(bu) < 0.011;
          const rib = Math.abs(v - 0.17) < 0.012 || Math.abs(v - 0.34) < 0.012;
          if (barU || rib) {
            h = 0.85;
            pol = barU ? 0.8 : 0.5;
          } else {
            h = -1;
            open = 1;
          }
        }
        h += (grain[i] - 0.5) * 0.08;
        height[i] = h;
        const rust = Math.max(0, Math.min(1, (rustN[i] - 0.4) * 2)) * (1 - pol);
        const base = 0.85 + (grain[i] - 0.5) * 0.3;
        let cr = 54 * base;
        let cg = 49 * base;
        let cb = 44 * base;
        cr = cr * (1 - rust) + 110 * rust;
        cg = cg * (1 - rust) + 70 * rust;
        cb = cb * (1 - rust) + 44 * rust;
        cr = cr * (1 - pol * 0.5) + 120 * pol * 0.5;
        cg = cg * (1 - pol * 0.5) + 116 * pol * 0.5;
        cb = cb * (1 - pol * 0.5) + 110 * pol * 0.5;
        if (open > 0) {
          // dark opening, a little leaf litter / grit in it
          const grit = grain[i] > 0.62 ? 1 : 0;
          cr = cr * (1 - open) + (grit ? 46 : 10) * open;
          cg = cg * (1 - open) + (grit ? 38 : 10) * open;
          cb = cb * (1 - open) + (grit ? 30 : 9) * open;
        }
        rgb[i * 3] = cr;
        rgb[i * 3 + 1] = cg;
        rgb[i * 3 + 2] = cb;
        rough[i] = open > 0 ? 0.95 : 0.45 + (1 - pol) * 0.4;
        metal[i] = open > 0 ? 0 : 0.2 + pol * 0.55;
      }
    }
    return ironSet(n, w, height, rgb, rough, metal, 5, false);
  });
}

/**
 * Toronto Hydro / Bell vault plate (diamond-tread steel in a frame),
 * 512 × 384 over 1.2 × 0.9 m.
 */
export function vaultTextures(): IronTextures {
  return cached('vault', () => {
    const w = 512;
    const n = 384;
    const pxu = w / 1.2;
    const grain = noiseField(w, n, 71, 64, 2, 0.5);
    const rustN = noiseField(w, n, 72, 5, 4, 0.55);
    const height = new Float32Array(w * n);
    const rgb = new Float32Array(w * n * 3);
    const rough = new Float32Array(w * n);
    const metal = new Float32Array(w * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const u = (x + 0.5) / pxu;
        const v = (y + 0.5) / pxu;
        const e = Math.min(u, 1.2 - u, v, 0.9 - v);
        let h = 0.3;
        let pol = 0;
        if (e < 0.03) {
          h = 0.6;
          pol = 0.3;
        } else if (e < 0.04) {
          h = -0.4;
        } else if (Math.abs(u - 0.6) < 0.006) {
          h = -0.4; // split between the two leaves
        } else {
          // diamond tread: alternating oriented lozenges
          const cu = Math.floor(u / 0.03);
          const cv = Math.floor(v / 0.03);
          const fu = (u / 0.03) % 1 - 0.5;
          const fv = (v / 0.03) % 1 - 0.5;
          const flip = (cu + cv) % 2 === 0;
          const a = flip ? fu + fv : fu - fv;
          const b = flip ? fu - fv : fu + fv;
          if (Math.abs(a) < 0.4 && Math.abs(b) < 0.09) {
            h = 0.8;
            pol = 0.8;
          }
        }
        h += (grain[i] - 0.5) * 0.06;
        height[i] = h;
        const rust = Math.max(0, Math.min(1, (rustN[i] - 0.45) * 2)) * (1 - pol);
        const base = 0.85 + (grain[i] - 0.5) * 0.3;
        let cr = 70 * base;
        let cg = 68 * base;
        let cb = 64 * base;
        cr = cr * (1 - rust) + 112 * rust;
        cg = cg * (1 - rust) + 76 * rust;
        cb = cb * (1 - rust) + 52 * rust;
        cr = cr * (1 - pol * 0.5) + 128 * pol * 0.5;
        cg = cg * (1 - pol * 0.5) + 126 * pol * 0.5;
        cb = cb * (1 - pol * 0.5) + 122 * pol * 0.5;
        if (h < -0.3) {
          cr = 24;
          cg = 23;
          cb = 22;
        }
        rgb[i * 3] = cr;
        rgb[i * 3 + 1] = cg;
        rgb[i * 3 + 2] = cb;
        rough[i] = 0.5 + (1 - pol) * 0.35;
        metal[i] = 0.3 + pol * 0.5;
      }
    }
    return ironSet(n, w, height, rgb, rough, metal, 4, false);
  });
}
