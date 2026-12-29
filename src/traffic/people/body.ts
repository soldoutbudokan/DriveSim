/**
 * Person geometry: body, clothing, hair, headwear, bags and props for one
 * PersonLook, built in the bind pose (rig.ts) as superellipse lofts with
 * smooth skin weights across every joint.
 *
 * Layers, inside → out: pelvis/legs in the pants fabric, the torso garment
 * (puffer channels, trench skirt flaring over the legs, hoodie hood lump…),
 * sleeves over the arms, hands, neck, a sculpted head (brow, sockets, nose,
 * lips, chin, ears) with a face-tile UV unwrap, then hair/hat shells that
 * follow the skull and hang as a curtain below it, shoes with separate
 * soles, scarf, bag straps and the hand prop.
 *
 * Geometry is shared by everyone with the same shape key; per-person colour
 * comes from the `region` id baked into each vertex (see look.ts Region).
 */

import * as THREE from 'three';
import { B, bodyDims, type BodyDims } from './rig';
import { Region, type PersonLook, type Outer } from './look';
import { MeshBuilder, loft, grid, hring, paint, tube, ellipsoid, pathRings, smoothPath, X, Z, type BoneW, type Ring, type Paint } from './mesh';
import { faceUV } from './material';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sm = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
const gss = (x: number, c: number, w: number): number => Math.exp(-(((x - c) / w) ** 2));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Collect weights, drop tiny ones, keep the four largest. */
function W(pairs: Array<[number, number]>): BoneW {
  const m = new Map<number, number>();
  for (const [b, w] of pairs) if (w > 1e-4) m.set(b, (m.get(b) ?? 0) + w);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
}
const one = (b: number): BoneW => [[b, 1]];

/** Catmull-Rom interpolation of a column in a table of rows sorted by column 0. */
function tableAt(t: readonly (readonly number[])[], x: number, col: number): number {
  if (x <= t[0][0]) return t[0][col];
  const n = t.length;
  if (x >= t[n - 1][0]) return t[n - 1][col];
  let i = 0;
  while (i < n - 2 && t[i + 1][0] < x) i++;
  const x0 = t[i][0];
  const x1 = t[i + 1][0];
  const u = (x - x0) / (x1 - x0);
  const p1 = t[i][col];
  const p2 = t[i + 1][col];
  const p0 = i > 0 ? t[i - 1][col] : p1 - (p2 - p1);
  const p3 = i + 2 < n ? t[i + 2][col] : p2 + (p2 - p1);
  // uniform Catmull-Rom on values (rows are roughly evenly spaced)
  const u2 = u * u;
  const u3 = u2 * u;
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
}

/* ------------------------------------------------------------------ */
/* Anthropometric profiles (metres for a 1.75 m adult-equivalent)      */
/* ------------------------------------------------------------------ */

/** Superellipse exponent of torso rings: squarer at the seat so both thighs fit. */
const pelvisN = (yf: number): number => 2.15 + 0.5 * (1 - sm((yf - 0.47) / 0.09));
/** Torso: yFrac, half width, front depth, back depth, centre z. */
const TORSO_M = [
  [0.462, 0.1, 0.06, 0.07, 0],
  [0.475, 0.135, 0.078, 0.09, 0],
  [0.495, 0.158, 0.087, 0.103, 0],
  [0.52, 0.168, 0.091, 0.108, 0],
  [0.555, 0.163, 0.094, 0.1, 0],
  [0.59, 0.153, 0.099, 0.089, 0],
  [0.62, 0.149, 0.103, 0.087, 0],
  [0.66, 0.153, 0.109, 0.091, 0],
  [0.7, 0.164, 0.116, 0.099, -0.003],
  [0.735, 0.171, 0.119, 0.105, -0.005],
  [0.765, 0.176, 0.113, 0.107, -0.008],
  [0.785, 0.18, 0.099, 0.102, -0.012],
  [0.8, 0.168, 0.086, 0.092, -0.016],
  [0.815, 0.139, 0.072, 0.08, -0.02],
  [0.83, 0.1, 0.058, 0.066, -0.022],
  [0.845, 0.064, 0.05, 0.055, -0.022],
] as const;
const TORSO_F = [
  [0.462, 0.105, 0.058, 0.075, 0],
  [0.475, 0.142, 0.075, 0.095, 0],
  [0.495, 0.166, 0.083, 0.11, 0],
  [0.52, 0.176, 0.086, 0.116, 0],
  [0.555, 0.166, 0.087, 0.102, 0],
  [0.59, 0.146, 0.088, 0.086, 0],
  [0.62, 0.129, 0.088, 0.079, 0],
  [0.66, 0.134, 0.096, 0.083, 0],
  [0.695, 0.143, 0.12, 0.088, -0.003],
  [0.72, 0.147, 0.125, 0.091, -0.004],
  [0.75, 0.151, 0.108, 0.094, -0.007],
  [0.78, 0.16, 0.092, 0.092, -0.011],
  [0.798, 0.15, 0.08, 0.084, -0.015],
  [0.813, 0.125, 0.066, 0.072, -0.019],
  [0.829, 0.089, 0.053, 0.058, -0.021],
  [0.845, 0.057, 0.046, 0.05, -0.021],
] as const;
/** Leg (per side): yFrac, half width, front, back. */
const LEG = [
  [0.06, 0.028, 0.028, 0.03],
  [0.09, 0.031, 0.03, 0.032],
  [0.13, 0.037, 0.035, 0.04],
  [0.18, 0.047, 0.043, 0.056],
  [0.22, 0.049, 0.047, 0.061],
  [0.26, 0.047, 0.049, 0.054],
  [0.285, 0.049, 0.051, 0.05],
  [0.305, 0.052, 0.055, 0.052],
  [0.34, 0.059, 0.06, 0.06],
  [0.4, 0.069, 0.071, 0.074],
  [0.46, 0.077, 0.079, 0.084],
  [0.5, 0.082, 0.084, 0.09],
  [0.545, 0.084, 0.085, 0.09],
] as const;
/** Arm, distance below the shoulder joint (m), side radius, front/back radius. */
const ARM = [
  [-0.03, 0.022, 0.019],
  [-0.022, 0.037, 0.033],
  [-0.011, 0.047, 0.047],
  [0.004, 0.053, 0.055],
  [0.03, 0.056, 0.057],
  [0.06, 0.053, 0.054],
  [0.12, 0.046, 0.048],
  [0.2, 0.043, 0.045],
  [0.27, 0.038, 0.04],
  [0.308, 0.037, 0.039],
  [0.34, 0.039, 0.04],
  [0.4, 0.036, 0.036],
  [0.47, 0.03, 0.03],
  [0.535, 0.022, 0.027],
  [0.562, 0.021, 0.026],
] as const;
/** Head: yy (0 chin .. 1 crown), half width, front, back (× headW/headD), centre z (× headD). */
const HEAD = [
  [0.0, 0.32, 0.52, 0.16, 0.1],
  [0.05, 0.47, 0.68, 0.24, 0.09],
  [0.1, 0.6, 0.78, 0.32, 0.08],
  [0.16, 0.71, 0.86, 0.41, 0.065],
  [0.22, 0.79, 0.89, 0.49, 0.05],
  [0.3, 0.87, 0.92, 0.61, 0.035],
  [0.38, 0.93, 0.94, 0.76, 0.02],
  [0.46, 0.975, 0.93, 0.88, 0.01],
  [0.54, 0.995, 0.95, 0.96, 0.0],
  [0.62, 1.0, 0.97, 1.0, -0.005],
  [0.7, 0.985, 0.94, 1.0, -0.01],
  [0.78, 0.94, 0.86, 0.96, -0.015],
  [0.86, 0.84, 0.72, 0.85, -0.02],
  [0.92, 0.68, 0.55, 0.68, -0.02],
  [0.965, 0.46, 0.36, 0.45, -0.02],
  [1.0, 0.0, 0.0, 0.0, -0.02],
] as const;

/* ------------------------------------------------------------------ */
/* Garments                                                            */
/* ------------------------------------------------------------------ */

type Collar = 'stand' | 'hood' | 'lapel' | 'zip' | 'crew';
interface Garment {
  /** yFrac of the bottom edge. */
  hem: number;
  /** Base shell thickness, metres. */
  t: number;
  /** Quilting channel pitch (0 = none). */
  quilt: number;
  /** Extra half-width at the hem for coats that flare over the legs. */
  flare: number;
  collar: Collar;
  rough: number;
  sleeveT: number;
  /** Belt at this yFrac (trench). */
  belt?: number;
  /** Ribbed cuff / waistband. */
  band?: boolean;
  region: number;
}
const G = (g: Partial<Garment> & { hem: number; t: number; collar: Collar; rough: number }): Garment => ({
  quilt: 0,
  flare: 0,
  sleeveT: g.t * 0.8,
  region: Region.outer,
  ...g,
});
const OUTER: Record<Exclude<Outer, 'none'>, Garment> = {
  puffer: G({ hem: 0.462, t: 0.029, quilt: 0.075, flare: 0.012, collar: 'stand', rough: 0.62, sleeveT: 0.02, band: true }),
  pufferLong: G({ hem: 0.265, t: 0.026, quilt: 0.085, flare: 0.032, collar: 'hood', rough: 0.62, sleeveT: 0.019 }),
  trench: G({ hem: 0.3, t: 0.013, flare: 0.075, collar: 'lapel', rough: 0.78, sleeveT: 0.011, belt: 0.612 }),
  overcoat: G({ hem: 0.325, t: 0.017, flare: 0.05, collar: 'lapel', rough: 0.93, sleeveT: 0.014 }),
  leather: G({ hem: 0.515, t: 0.014, collar: 'zip', rough: 0.6, sleeveT: 0.011, band: true }),
  shell: G({ hem: 0.47, t: 0.019, flare: 0.008, collar: 'hood', rough: 0.72, sleeveT: 0.016 }),
  hoodie: G({ hem: 0.49, t: 0.012, collar: 'hood', rough: 0.97, sleeveT: 0.01, band: true }),
  denim: G({ hem: 0.525, t: 0.012, collar: 'zip', rough: 0.9, sleeveT: 0.01, band: true }),
  fleece: G({ hem: 0.5, t: 0.013, collar: 'stand', rough: 0.98, sleeveT: 0.011, band: true }),
};

/* ------------------------------------------------------------------ */
/* Shape                                                               */
/* ------------------------------------------------------------------ */

export interface ShapeLod {
  geo: THREE.BufferGeometry;
  region: Uint8Array;
  shade: Float32Array;
}

export interface PersonShape {
  dims: BodyDims;
  /** Reference standing height the geometry was built at. */
  refHeight: number;
  lods: ShapeLod[];
  /** Relaxed arm abduction (rad) that clears the torso garment. */
  armOut: number;
  /** Torso garment thickness, metres. */
  bulk: number;
  /** Knee-length coat (legs drive the hem). */
  longCoat: boolean;
}

/** Canonical body values for a shape (the cache key quantises these). */
export function canonicalBody(l: PersonLook): { fem: number; child: number; girth: number; height: number } {
  const child = Math.round(l.child * 4) / 4;
  const fem = l.fem >= 0.5 ? 1 : 0;
  const girth = Math.round(l.girth * 10) / 10;
  const height = child > 0 ? 1.45 - child * 0.32 : fem ? 1.64 : 1.77;
  return { fem, child, girth, height };
}

export function buildShape(look: PersonLook): PersonShape {
  const c = canonicalBody(look);
  const dims = bodyDims({ height: c.height, fem: c.fem, child: c.child, girth: c.girth });
  const out: ShapeLod[] = [];
  let meta = { armOut: 0.08, bulk: 0, longCoat: false };
  for (const det of [1, 0.5, 0.25]) {
    const b = new BodyBuilder(dims, look, det);
    b.build();
    meta = { armOut: b.armOut, bulk: b.bulk, longCoat: b.longCoat };
    const geo = b.mb.toSkinnedGeometry();
    out.push({ geo, region: new Uint8Array(b.mb.region), shade: new Float32Array(b.mb.shade) });
  }
  return { dims, refHeight: c.height, lods: out, ...meta };
}

class BodyBuilder {
  readonly mb = new MeshBuilder();
  readonly d: BodyDims;
  readonly L: PersonLook;
  /** Detail multiplier for segment counts. */
  readonly det: number;
  readonly Ha: number;
  readonly s: number;
  readonly g: Garment | null;
  armOut = 0.08;
  bulk = 0;
  longCoat = false;

  constructor(d: BodyDims, L: PersonLook, det: number) {
    this.d = d;
    this.L = L;
    this.det = det;
    this.s = d.s;
    this.Ha = d.s * 1.75;
    this.g = L.outer === 'none' ? null : OUTER[L.outer];
    if (this.g) {
      this.bulk = this.g.t;
      this.longCoat = this.g.hem < 0.4;
    }
  }

  private seg(n: number): number {
    return Math.max(6, Math.round((n * this.det) / 2) * 2);
  }

  /** Torso body surface at a height fraction. */
  torso(yf: number): { w: number; f: number; b: number; z: number } {
    const fem = this.d.p.fem;
    const col = (i: number): number => lerp(tableAt(TORSO_M, yf, i), tableAt(TORSO_F, yf, i), fem);
    const gi = this.d.p.girth - 1;
    const belly = gss(yf, 0.62, 0.075);
    const s = this.s * (1 + 0.04 * this.d.p.child);
    return {
      w: col(1) * s * (1 + gi * (0.45 + 0.55 * belly)),
      f: col(2) * s * (1 + gi * (0.3 + 1.7 * belly)),
      b: col(3) * s * (1 + gi * 0.45),
      z: col(4) * s,
    };
  }

  /** Torso skin weights by position. */
  torsoW(p: THREE.Vector3): BoneW {
    const yf = p.y / this.Ha;
    const wPel = 1 - sm((yf - 0.555) / 0.075);
    const wChe = sm((yf - 0.665) / 0.07);
    const wSpi = Math.max(0, 1 - wPel - wChe);
    let pairs: Array<[number, number]> = [
      [B.pelvis, wPel],
      [B.spine, wSpi],
      [B.chest, wChe],
    ];
    const wNeck = sm((yf - 0.82) / 0.03) * 0.8;
    if (wNeck > 0) {
      pairs = pairs.map(([b, w]) => [b, w * (1 - wNeck)]);
      pairs.push([B.neck, wNeck]);
    }
    if (yf > 0.72) {
      const ax = Math.abs(p.x) / this.s;
      const a = sm((ax - 0.105) / 0.075) * sm((yf - 0.73) / 0.05) * 0.5;
      if (a > 0) {
        pairs = pairs.map(([b, w]) => [b, w * (1 - a)]);
        pairs.push([p.x > 0 ? B.upperArmL : B.upperArmR, a]);
      }
    }
    if (yf < 0.5) {
      const k = sm((0.5 - yf) / 0.2) * 0.78;
      const sx = Math.max(-1, Math.min(1, p.x / (0.085 * this.s)));
      pairs = pairs.map(([b, w]) => [b, w * (1 - k)]);
      pairs.push([B.thighL, k * (0.5 + 0.5 * sx)], [B.thighR, k * (0.5 - 0.5 * sx)]);
    }
    return W(pairs);
  }

  build(): void {
    this.pelvisAndLegs();
    this.shoes();
    this.torsoGarment();
    this.arms();
    this.hands();
    this.neck();
    this.head();
    this.hair();
    this.hat();
    this.scarf();
    this.bag();
    this.prop();
  }

  /* ---------------- lower body ---------------- */

  private pantsT(): number {
    switch (this.L.bottom) {
      case 'leggings':
        return 0.0025;
      case 'slim':
        return 0.004;
      case 'jeans':
        return 0.006;
      case 'skirt':
        return 0.0015;
      default:
        return 0.009;
    }
  }

  private pelvisAndLegs(): void {
    const { mb, d, L, Ha, s } = this;
    const t = this.pantsT();
    const legRegion = L.bottom === 'skirt' ? Region.dark : Region.bottom;
    const rough = L.bottom === 'leggings' ? 0.55 : L.bottom === 'skirt' ? 0.6 : 0.92;
    // pelvis shell (pants seat), crotch → waist
    const ys = [0.462, 0.475, 0.495, 0.52, 0.555, 0.585];
    const rings = ys.map((yf) => {
      const b = this.torso(yf);
      return hring(0, yf * Ha, b.z, b.w + t, b.f + t, b.b + t, pelvisN(yf));
    });
    loft(mb, rings, { seg: this.seg(24), paint: paint(legRegion, rough), weights: (_i, _t, p) => this.torsoW(p), capStart: -0.012 * s });
    // legs
    const kneeYf = d.joints[B.shinL].y / Ha;
    // thighs hidden under a long coat are slimmer so they never poke through it
    const coatHem = this.longCoat && this.g ? this.g.hem : L.bottom === 'skirt' ? 0.36 : 2;
    for (const side of [1, -1]) {
      const thigh = side > 0 ? B.thighL : B.thighR;
      const shin = side > 0 ? B.shinL : B.shinR;
      const x = d.joints[thigh].x;
      const hemYf = L.shoe === 'boot' && (L.bottom === 'slim' || L.bottom === 'leggings') ? 0.085 : 0.052;
      const legYs: number[] = [];
      for (let yf = 0.525; yf > hemYf; yf -= this.det >= 1 ? 0.03 : 0.06) legYs.push(yf);
      legYs.push(hemYf);
      const straight = L.bottom === 'chinos' || L.bottom === 'trousers' || L.bottom === 'jeans' || L.bottom === 'wide';
      const ankleOpen = L.bottom === 'wide' ? 0.085 : L.bottom === 'trousers' ? 0.056 : L.bottom === 'chinos' ? 0.052 : L.bottom === 'jeans' ? 0.05 : L.bottom === 'joggers' ? 0.036 : 0.03;
      const legRings: Ring[] = legYs.map((yf) => {
        const gi = d.p.girth - 1;
        const th = 1 + gi * 0.55 * sm((yf - 0.3) / 0.2) + 0.05 * d.p.fem * sm((yf - 0.33) / 0.1);
        // above the crotch the thigh tucks inside the pelvis shell
        const tuck = (1 - 0.3 * sm((yf - 0.465) / 0.05)) * (1 - 0.36 * sm((yf - coatHem) / 0.07));
        let w = tableAt(LEG, yf, 1) * s * th * tuck + t;
        let f = tableAt(LEG, yf, 2) * s * th * tuck + t;
        let b = tableAt(LEG, yf, 3) * s * th * tuck + t;
        if (straight && yf < kneeYf + 0.02) {
          // fabric falls straight from the knee to the hem instead of hugging the calf
          const k = sm((kneeYf + 0.02 - yf) / 0.12);
          const kr = tableAt(LEG, kneeYf, 1) * s + t;
          const target = lerp(kr, ankleOpen * s, (kneeYf - yf) / (kneeYf - hemYf));
          w = lerp(w, Math.max(w, target), k);
          f = lerp(f, Math.max(f, target), k);
          b = lerp(b, Math.max(b, target), k);
        }
        if (L.bottom === 'joggers' && yf < 0.09) {
          w = Math.min(w, 0.034 * s);
          f = Math.min(f, 0.034 * s);
          b = Math.min(b, 0.036 * s);
        }
        return hring(x, yf * Ha, 0.004 * s, w, f, b, 2.1);
      });
      loft(mb, legRings, {
        seg: this.seg(16),
        paint: (_i, th, p) => {
          // subtle knee / seat creases and darker inseam
          const yf = p.y / Ha;
          const inner = Math.cos(th - (side > 0 ? -Math.PI / 2 : Math.PI / 2));
          const shade = 1 - 0.08 * Math.max(0, inner) - 0.05 * gss(yf, kneeYf + 0.01, 0.02) * Math.max(0, Math.cos(th));
          return paint(legRegion, rough, shade);
        },
        weights: (_i, _t, p) => {
          const yf = p.y / Ha;
          const wShin = sm((kneeYf + 0.024 - yf) / 0.048);
          const wPel = sm((yf - 0.49) / 0.055) * 0.55;
          return W([
            [shin, wShin],
            [thigh, (1 - wShin) * (1 - wPel)],
            [B.pelvis, (1 - wShin) * wPel],
          ]);
        },
        capEnd: 0,
      });
    }
    if (L.bottom === 'skirt') {
      const hemYf = 0.36;
      const yss = [0.6, 0.57, 0.53, 0.49, 0.45, 0.41, hemYf];
      const sr = yss.map((yf) => {
        const b = this.torso(Math.max(yf, 0.5));
        const k = sm((0.53 - yf) / (0.53 - hemYf));
        return hring(0, yf * Ha, b.z, b.w + 0.008 + k * 0.045 * s, b.f + 0.008 + k * 0.03 * s, b.b + 0.008 + k * 0.03 * s, 2.2);
      });
      const opts = { seg: this.seg(24), paint: paint(Region.bottom, 0.9), weights: (_i: number, _t: number, p: THREE.Vector3) => this.torsoW(p) };
      loft(mb, sr, opts);
      loft(mb, sr.slice(-3).map((r) => ({ ...r, rx: r.rx - 0.004, rf: r.rf - 0.004, rb: (r.rb ?? r.rf) - 0.004 })), { ...opts, paint: paint(Region.bottom, 0.9, 0.55), inward: true });
    }
  }

  private shoes(): void {
    const { mb, d, L } = this;
    const s = d.s;
    const ah = d.ankleH;
    const back = d.heelBack + 0.008 * s;
    const fwd = d.toeFwd + 0.012 * s;
    const len = back + fwd;
    const boot = L.shoe === 'boot' || L.shoe === 'chelsea';
    const dress = L.shoe === 'dress';
    const soleH = L.shoe === 'sneaker' ? 0.028 : L.shoe === 'runner' ? 0.032 : boot ? 0.03 : 0.018;
    // profile along the foot: t (0 heel → 1 toe), half width, top height above the ground
    const prof: Array<[number, number, number]> = [
      [0.0, 0.11, ah + 0.004],
      [0.06, 0.145, ah + 0.01],
      [0.16, 0.16, ah + 0.006],
      [0.3, 0.165, ah - 0.006],
      [0.46, 0.175, ah - 0.016],
      [0.62, 0.19, ah - 0.03],
      [0.75, 0.19, ah - 0.04],
      [0.86, 0.172, ah - 0.047],
      [0.94, 0.135, ah - 0.052],
      [1.0, 0.07, ah - 0.056],
    ];
    const shaft = L.shoe === 'boot' ? 0.11 * s : L.shoe === 'chelsea' ? 0.085 * s : 0;
    for (const side of [1, -1]) {
      const foot = side > 0 ? B.footL : B.footR;
      const x0 = d.joints[foot].x + side * 0.006 * s;
      const toeOut = 0; // the animation turns the foot out
      const place = (zz: number, xx: number, yy: number): THREE.Vector3 =>
        new THREE.Vector3(x0 + xx * Math.cos(toeOut) + zz * Math.sin(toeOut), yy, zz * Math.cos(toeOut) - xx * Math.sin(toeOut));
      const upper: Ring[] = [];
      const sole: Ring[] = [];
      const steps = this.det >= 1 ? prof : prof.filter((_, i) => i % 2 === 0 || i === prof.length - 1);
      for (const [t, hw, top0] of steps) {
        const z = -back + t * len;
        const spring = 0.014 * s * sm((t - 0.8) / 0.2); // toe spring
        const top = Math.max(soleH + 0.026 * s, (boot ? Math.max(top0, t < 0.4 ? ah + shaft * (1 - sm((t - 0.25) / 0.15)) : top0) : top0) * (dress ? 0.94 : 1)) + spring;
        const w = hw * len * (dress ? 0.9 : 1);
        const c = place(z, 0, (top + soleH * 0.6 + spring) / 2);
        const half = (top - soleH * 0.6 - spring) / 2;
        upper.push({ c, u: X.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), toeOut), v: new THREE.Vector3(0, 1, 0), rx: w, rf: half, rb: half, n: 2.6 });
        sole.push({
          c: place(z, 0, soleH / 2 + spring),
          u: X.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), toeOut),
          v: new THREE.Vector3(0, 1, 0),
          rx: w + 0.004 * s,
          rf: soleH / 2,
          n: 5,
        });
      }
      const shoeRough = L.shoe === 'dress' ? 0.38 : L.shoe === 'chelsea' || L.shoe === 'boot' ? 0.55 : 0.75;
      loft(mb, upper, {
        seg: this.seg(14),
        paint: (_i, th) => {
          // chelsea: darker elastic side gusset; sneakers: faint toe-cap seam
          const side2 = Math.abs(Math.sin(th));
          const gusset = L.shoe === 'chelsea' && side2 > 0.85 ? 0.62 : 1;
          return paint(Region.shoe, shoeRough, gusset);
        },
        weights: one(foot),
        capStart: -0.004,
        capEnd: 0.004,
      });
      loft(mb, sole, { seg: this.seg(12), paint: paint(Region.sole, 0.8), weights: one(foot), capStart: -0.004, capEnd: 0.004 });
    }
  }

  /* ---------------- torso garment ---------------- */

  private torsoGarment(): void {
    const { mb, L, Ha, s } = this;
    const g = this.g;
    // inner layer defaults when there is no outer garment
    const innerG: Garment =
      L.inner === 'hoodie'
        ? G({ hem: 0.49, t: 0.012, collar: 'hood', rough: 0.97, region: Region.inner, band: true })
        : L.inner === 'shirt'
          ? G({ hem: 0.5, t: 0.006, collar: 'zip', rough: 0.85, region: Region.inner })
          : L.inner === 'turtleneck'
            ? G({ hem: 0.51, t: 0.008, collar: 'stand', rough: 0.96, region: Region.inner })
            : G({ hem: 0.51, t: 0.007, collar: 'crew', rough: 0.95, region: Region.inner, band: L.inner === 'sweater' });
    const gar = g ?? innerG;
    const top = 0.845;
    // ring heights: profile rows + quilting subdivisions
    const ys = new Set<number>();
    const base = [0.255, 0.3, 0.35, 0.4, 0.44, 0.462, 0.475, 0.495, 0.52, 0.555, 0.59, 0.62, 0.66, 0.7, 0.735, 0.765, 0.785, 0.8, 0.814, 0.828, top];
    for (const y of base) if (y >= gar.hem - 1e-6) ys.add(y);
    ys.add(gar.hem);
    if (gar.belt) for (const y of [gar.belt - 0.012, gar.belt, gar.belt + 0.012]) ys.add(y);
    if (gar.band) for (const y of [gar.hem + 0.012, gar.hem + 0.025]) ys.add(y);
    const q = gar.quilt / Ha;
    if (q > 0) {
      const sub = this.det >= 1 ? 6 : 3;
      for (let y = gar.hem; y < 0.79; y += q / sub) ys.add(Math.round(y * 1e4) / 1e4);
    }
    const yl = [...ys].sort((a, b) => a - b);
    const quiltK = (yf: number): number => {
      if (q <= 0 || yf > 0.795) return 1;
      const ph = Math.abs(Math.sin((Math.PI * (yf - gar.hem)) / q));
      return 0.74 + 0.26 * Math.sqrt(ph);
    };
    const hemW = this.torso(0.495);
    const rings: Ring[] = yl.map((yf) => {
      let b = this.torso(Math.max(yf, 0.462));
      if (yf < 0.495) {
        // coat skirt below the seat: hangs from the hips, flaring over both legs
        const k = clamp01((0.495 - yf) / (0.495 - Math.min(gar.hem, 0.494)));
        const fl = gar.flare * s * sm(k) + 0.01 * s;
        // (with some ease in front: the skirt hangs clear of a stepping thigh)
        b = { w: hemW.w + fl, f: hemW.f + fl * 0.75 + 0.012 * s * sm(k * 2), b: hemW.b + fl * 0.6, z: 0 };
      }
      const topTaper = 1 - 0.55 * sm((yf - 0.806) / 0.036);
      // over the pants waist the shell sits on the pants layer, never coincident with it
      const under = (this.pantsT() + 0.004 * s) * (1 - sm((yf - 0.585) / 0.05));
      let t = gar.t * quiltK(yf) * topTaper + under;
      if (gar.band && yf < gar.hem + 0.02) t *= 0.75; // ribbed hem hugs the hips
      if (gar.belt && Math.abs(yf - gar.belt) < 0.006) t += 0.004;
      if (gar.belt && Math.abs(yf - gar.belt) < 0.02) t -= 0.006 * (1 - Math.abs(yf - gar.belt) / 0.02); // cinched
      const pocket = L.outer === 'hoodie' || (!g && L.inner === 'hoodie') ? 0.008 * gss(yf, 0.55, 0.035) : 0;
      return hring(0, yf * Ha, b.z, b.w + t, b.f + t + pocket, b.b + t, pelvisN(yf));
    });
    const lapel = gar.collar === 'lapel';
    const hemShade = 0.82;
    loft(mb, rings, {
      seg: this.seg(26),
      paint: (_i, th, p) => {
        const yf = p.y / Ha;
        let shade = 1;
        let region = gar.region;
        if (q > 0 && yf < 0.795) {
          const ph = Math.abs(Math.sin((Math.PI * (yf - gar.hem)) / q));
          shade = 0.74 + 0.26 * Math.sqrt(ph);
        }
        if (gar.belt && Math.abs(yf - gar.belt) < 0.011) {
          region = Region.outerTrim;
          shade = 0.85;
        }
        if (gar.band && yf < gar.hem + 0.03) shade *= 0.9;
        if (yf < gar.hem + 0.006) shade *= hemShade;
        // coats: V neckline showing the layer underneath
        if (lapel) {
          const open = 0.42 * sm((yf - 0.67) / 0.13);
          if (Math.abs(th) < open) region = L.scarf ? Region.scarf : Region.inner;
          else if (Math.abs(th) < open + 0.16 && yf > 0.66) shade *= 0.86;
        }
        // front placket / zip line
        if (gar !== innerG && !lapel && Math.abs(th) < 0.04) shade *= 0.8;
        // armpit occlusion
        shade *= 1 - 0.18 * gss(yf, 0.75, 0.04) * gss(Math.abs(Math.sin(th)), 1, 0.12);
        return paint(region, gar.rough, shade);
      },
      weights: (_i, _t, p) => this.torsoW(p),
      capEnd: 0.012 * s,
    });
    // lining at open hems (seen from below / when the coat swings)
    const hemRings = rings.slice(0, 3).map((r) => ({ ...r, rx: r.rx - 0.004, rf: r.rf - 0.004, rb: (r.rb ?? r.rf) - 0.004 }));
    loft(mb, hemRings, { seg: this.seg(26), paint: paint(Region.lining, 0.9, 0.7), weights: (_i, _t, p) => this.torsoW(p), inward: true });

    // shoulder-height clearance for the arms
    const elbow = this.torso(0.632);
    const wrist = this.torso(0.49);
    const armR0 = 0.038 * s + gar.sleeveT;
    const upperLen = this.d.upperArmLen + this.d.forearmLen;
    const needElbow = elbow.w + gar.t + armR0 + 0.006;
    const needWrist = (this.longCoat ? hemW.w + gar.t + gar.flare * s * 0.3 : wrist.w + this.pantsT()) + 0.03 * s + gar.sleeveT + 0.008;
    const ae = Math.asin(Math.max(0, Math.min(0.6, (needElbow - this.d.shoulderHalf) / this.d.upperArmLen)));
    const aw = Math.asin(Math.max(0, Math.min(0.6, (needWrist - this.d.shoulderHalf) / upperLen)));
    // a sleeve sinking into a soft jacket is invisible (same fabric), a hand
    // inside a coat is not: arms only clear the body as far as they must
    this.armOut = Math.max(0.05, 0.6 * ae, this.longCoat ? aw : 0.75 * aw);

    this.collar(gar, innerG);
  }

  private neckR(): { rx: number; rf: number } {
    const s = this.s;
    const fem = this.d.p.fem;
    const gi = this.d.p.girth - 1;
    return { rx: (0.057 - 0.008 * fem) * s * (1 + gi * 0.5), rf: (0.055 - 0.008 * fem) * s * (1 + gi * 0.6) };
  }

  private collar(gar: Garment, innerG: Garment): void {
    const { mb, L, Ha, s } = this;
    const nr = this.neckR();
    const nz = -0.02 * Ha;
    const seg = this.seg(20);
    const wts = (_i: number, _t: number, p: THREE.Vector3): BoneW => {
      const yf = p.y / Ha;
      const wn = sm((yf - 0.83) / 0.04) * 0.6;
      return W([
        [B.chest, 1 - wn],
        [B.neck, wn],
      ]);
    };
    const ringAt = (yf: number, grow: number, zOff = 0): Ring => hring(0, yf * Ha, nz + zOff, nr.rx + grow, nr.rf + grow, nr.rf + grow, 2);
    const tube2 = (rings: Ring[], region: number, rough: number, arc?: readonly [number, number]): void => {
      loft(mb, rings, { seg, paint: paint(region, rough), weights: wts, arc });
      loft(mb, rings.map((r) => ({ ...r, rx: r.rx - 0.004, rf: r.rf - 0.004, rb: (r.rb ?? r.rf) - 0.004 })), {
        seg,
        paint: paint(region, rough, 0.6),
        weights: wts,
        inward: true,
        arc,
      });
    };
    const t = gar.t;
    switch (gar.collar) {
      case 'stand': {
        const tall = gar.quilt > 0 ? 0.05 : 0.038;
        tube2([ringAt(0.826, t * 0.9 + 0.01 * s), ringAt(0.842 + tall * 0.3, t * 0.7 + 0.012 * s), ringAt(0.842 + tall * 0.65, t * 0.6 + 0.013 * s, 0.003 * s)], gar.region, gar.rough);
        break;
      }
      case 'hood': {
        // hood gathered behind the neck + a crew collar
        const bk = this.torso(0.8);
        const c = new THREE.Vector3(0, 0.818 * Ha, bk.z - bk.b - t - 0.022 * s);
        ellipsoid(mb, c, 0.12 * s, 0.062 * s, 0.05 * s, this.seg(16), this.det >= 1 ? 8 : 5, paint(gar.region, gar.rough, 0.92), one(B.chest), 2.4);
        tube2([ringAt(0.83, t * 0.8 + 0.006 * s), ringAt(0.852, t * 0.5 + 0.008 * s)], gar.region, gar.rough);
        break;
      }
      case 'lapel': {
        // rolled coat collar standing at the back, open at the front
        tube2([ringAt(0.822, t + 0.012 * s), ringAt(0.842, t + 0.02 * s, -0.004 * s), ringAt(0.86, t + 0.03 * s, -0.008 * s)], Region.outer, gar.rough, [0.55, Math.PI * 2 - 0.55]);
        const inner = L.inner === 'turtleneck' ? 'stand' : 'crew';
        if (!L.scarf) tube2([ringAt(0.822, 0.006 * s), ringAt(inner === 'stand' ? 0.864 : 0.846, 0.005 * s)], Region.inner, 0.95);
        break;
      }
      case 'zip': {
        tube2([ringAt(0.824, t * 0.8 + 0.008 * s), ringAt(0.852, t + 0.016 * s, -0.004 * s)], gar === innerG ? Region.inner : Region.outerTrim, gar.rough, [0.25, Math.PI * 2 - 0.25]);
        if (gar !== innerG) tube2([ringAt(0.822, 0.005 * s), ringAt(0.846, 0.004 * s)], Region.inner, 0.95);
        break;
      }
      case 'crew':
      default:
        tube2([ringAt(0.834, gar.t * 0.5 + 0.009 * s, 0.004 * s), ringAt(0.85, gar.t * 0.3 + 0.008 * s, 0.007 * s)], gar.region, gar.rough);
        break;
    }
    // hoodie worn under a jacket: the hood drapes over the jacket's back
    if (L.inner === 'hoodie' && this.g && gar.collar !== 'hood') {
      const bk = this.torso(0.8);
      const c = new THREE.Vector3(0, 0.815 * Ha, bk.z - bk.b - this.g.t - 0.02 * s);
      ellipsoid(mb, c, 0.115 * s, 0.06 * s, 0.045 * s, this.seg(16), this.det >= 1 ? 8 : 5, paint(Region.inner, 0.97, 0.95), one(B.chest), 2.4);
    }
  }

  /* ---------------- arms + hands ---------------- */

  private arms(): void {
    const { mb, d, L, s } = this;
    const gar = this.g;
    const sleeveRegion = gar ? gar.region : Region.inner;
    const sleeveT = gar ? gar.sleeveT : L.inner === 'hoodie' ? 0.01 : 0.006;
    const quilt = gar && gar.quilt > 0 ? gar.quilt * 0.9 : 0;
    const rough = gar ? gar.rough : 0.95;
    const fem = d.p.fem;
    const gi = d.p.girth - 1;
    const scale = s * (1 - 0.1 * fem) * (1 + gi * 0.55);
    const uLen = d.upperArmLen;
    const total = d.upperArmLen + d.forearmLen;
    for (const side of [1, -1]) {
      const ua = side > 0 ? B.upperArmL : B.upperArmR;
      const fa = side > 0 ? B.forearmL : B.forearmR;
      const j = d.joints[ua];
      const dists = new Set<number>();
      for (const r of ARM) dists.add((r[0] * total) / 0.562);
      if (quilt > 0) {
        const sub = this.det >= 1 ? 4 : 2;
        for (let x = 0.02; x < total - 0.03; x += quilt / sub) dists.add(Math.round(x * 1e4) / 1e4);
      }
      const qk = (x: number): number => (quilt > 0 && x > 0.01 ? 0.76 + 0.24 * Math.sqrt(Math.abs(Math.sin((Math.PI * x) / quilt))) : 1);
      // the sleeve leaves the body sideways from inside the shoulder and rolls
      // over the deltoid into the hanging arm (a quarter turn), so there is no cap
      const arcR = 0.062 * s;
      const drop = 0.036 * s;
      const x0 = -0.03 * s;
      const x1 = arcR + drop;
      for (const k of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]) dists.add(x0 + (x1 - x0) * k);
      const dl2 = [...dists].filter((x) => x >= x0 - 1e-6).sort((a, b) => a - b);
      const rings: Ring[] = dl2.map((x) => {
        const a = (Math.max(x, 0.03 * s) * 0.562) / total;
        const rx = tableAt(ARM, a, 1) * scale;
        const rf = tableAt(ARM, a, 2) * scale;
        const cuffEnd = x > total - 0.035 ? 0.6 + 0.4 * sm((total - x) / 0.03) : 1;
        const st = sleeveT * qk(x) * (x > total - 0.02 ? 0.8 : 1);
        const phi = x < x1 ? (Math.PI / 2) * (1 - (x - x0) / (x1 - x0)) : 0;
        const cx = j.x + side * (0.002 - arcR * (1 - Math.cos(phi)));
        const cy = x < x1 ? j.y - x1 + arcR * Math.sin(phi) : j.y - x;
        const ring = hring(cx, cy, j.z + 0.004 * s, rx + st * cuffEnd, rf + st * cuffEnd, rf + st * cuffEnd, 2);
        if (phi > 0) ring.u = new THREE.Vector3(Math.cos(phi), side * Math.sin(phi), 0);
        return ring;
      });
      loft(mb, rings, {
        seg: this.seg(14),
        paint: (_i, _t, p) => {
          const x = j.y - p.y;
          const shade = (quilt > 0 && x > 0.01 ? 0.76 + 0.24 * Math.sqrt(Math.abs(Math.sin((Math.PI * x) / quilt))) : 1) * (x > total - 0.03 && gar?.band ? 0.88 : 1);
          return paint(sleeveRegion, rough, shade);
        },
        weights: (_i, _t, p) => {
          const x = (j.y - p.y) / s;
          const wChest = x < 0.13 ? 0.85 * sm((Math.abs(j.x) / s - 0.012 - Math.abs(p.x) / s) / 0.07) * (1 - sm((x - 0.05) / 0.08)) : 0;
          const wFore = sm((x - (uLen / s - 0.028)) / 0.056);
          return W([
            [B.chest, wChest],
            [ua, (1 - wChest) * (1 - wFore)],
            [fa, (1 - wChest) * wFore],
          ]);
        },
        capStart: 0.004 * s,
        capEnd: 0,
      });
    }
  }

  private hands(): void {
    const { mb, d, L, s } = this;
    const hr = L.gloves ? 0.62 : 0.58;
    const sz = s * (1 - 0.08 * d.p.fem) * (1 - 0.1 * d.p.child);
    for (const side of [1, -1]) {
      const hand = side > 0 ? B.handL : B.handR;
      const wj = d.joints[hand];
      const hl = d.handLen * (1 - 0.05 * d.p.fem);
      // relaxed curl: fingers bend toward the palm (palm faces the thigh, −side·x)
      const ctrl = [
        new THREE.Vector3(wj.x, wj.y + 0.02 * sz, wj.z),
        new THREE.Vector3(wj.x - side * 0.004 * sz, wj.y - hl * 0.3, wj.z + 0.004 * sz),
        new THREE.Vector3(wj.x - side * 0.008 * sz, wj.y - hl * 0.58, wj.z + 0.012 * sz),
        new THREE.Vector3(wj.x - side * 0.024 * sz, wj.y - hl * 0.82, wj.z + 0.016 * sz),
        new THREE.Vector3(wj.x - side * 0.045 * sz, wj.y - hl * 0.95, wj.z + 0.014 * sz),
      ];
      const pts = smoothPath(ctrl, this.det >= 1 ? 2 : 1);
      const prof = (t: number): { rx: number; rf: number } => {
        // rx: thickness (palm normal), rf: width across the knuckles
        const th = t < 0.15 ? lerp(0.021, 0.017, t / 0.15) : t < 0.6 ? lerp(0.017, 0.015, (t - 0.15) / 0.45) : lerp(0.015, 0.011, (t - 0.6) / 0.4);
        const w = t < 0.12 ? lerp(0.026, 0.038, t / 0.12) : t < 0.55 ? lerp(0.038, 0.041, (t - 0.12) / 0.43) : lerp(0.04, 0.03, (t - 0.55) / 0.45);
        return { rx: th * sz, rf: w * sz };
      };
      const rings = pathRings(pts, new THREE.Vector3(0, 0, 1), (t) => prof(t));
      loft(mb, rings, { seg: this.seg(10), paint: paint(Region.hand, hr), weights: one(hand), capStart: 0, capEnd: 0.008 * sz });
      // thumb along the front edge of the palm
      const tb = [
        new THREE.Vector3(wj.x - side * 0.006 * sz, wj.y - hl * 0.12, wj.z + 0.026 * sz),
        new THREE.Vector3(wj.x - side * 0.012 * sz, wj.y - hl * 0.38, wj.z + 0.04 * sz),
        new THREE.Vector3(wj.x - side * 0.022 * sz, wj.y - hl * 0.55, wj.z + 0.036 * sz),
      ];
      tube(mb, smoothPath(tb, 2), (t) => (0.012 - 0.003 * t) * sz, this.seg(8), paint(Region.hand, hr), one(hand), true, X);
    }
  }

  /* ---------------- neck + head ---------------- */

  private neck(): void {
    const { mb, d, Ha, s } = this;
    const nr = this.neckR();
    const ys = [0.795 * Ha, 0.82 * Ha, (0.82 * Ha + d.chinY) / 2, d.chinY + 0.02 * s, d.chinY + 0.3 * d.headH];
    const rings = ys.map((y, i) => hring(0, y, -0.02 * Ha + i * 0.004 * s, nr.rx * (i === 4 ? 0.9 : 1), nr.rf * (i === 4 ? 0.85 : 1), nr.rf * 1.05, 2));
    loft(mb, rings, {
      seg: this.seg(14),
      paint: (_i, th, p) => paint(Region.skin, 0.58, p.y < d.chinY + 0.01 * s && Math.cos(th) > 0.3 ? 0.86 : 1),
      weights: (_i, _t, p) => {
        const wHead = sm((p.y - d.chinY) / (0.25 * d.headH));
        const wChest = sm((0.83 * Ha - p.y) / (0.04 * Ha));
        return W([
          [B.head, wHead],
          [B.chest, wChest * (1 - wHead)],
          [B.neck, (1 - wHead) * (1 - wChest)],
        ]);
      },
    });
  }

  /** Head surface point (bind pose). `feat` adds facial features; ears are always on. */
  headPt(yy: number, th: number, feat: boolean, out = new THREE.Vector3()): THREE.Vector3 {
    const d = this.d;
    const y = Math.max(-0.2, Math.min(1, yy));
    const w = tableAt(HEAD, y, 1) * d.headW;
    const f = tableAt(HEAD, y, 2) * d.headD;
    const b = tableAt(HEAD, y, 3) * d.headD;
    const zc = tableAt(HEAD, y, 4) * d.headD;
    const s = Math.sin(th);
    const c = Math.cos(th);
    const e = 2 / 2.3;
    let x = Math.sign(s) * Math.pow(Math.abs(s), e) * w;
    let z = Math.sign(c) * Math.pow(Math.abs(c), e) * (c >= 0 ? f : b);
    const bump = this.faceBump(y, th, feat) * d.headD;
    if (bump !== 0) {
      const l = Math.hypot(x, z) || 1;
      x += (x / l) * bump;
      z += (z / l) * bump;
    }
    return out.set(x, d.chinY + y * d.headH, -0.006 * this.Ha + zc + z);
  }

  private faceBump(yy: number, th: number, feat: boolean): number {
    const at = Math.abs(th);
    let b = 0.15 * gss(at, 1.72, 0.12) * sm((yy - 0.34) / 0.05) * sm((0.6 - yy) / 0.06); // ears
    if (!feat) return b;
    const fem = this.d.p.fem;
    const ch = this.d.p.child;
    const nose = yy > 0.56 ? 0 : yy > 0.34 ? (0.13 * (0.56 - yy)) / 0.22 : yy > 0.285 ? (0.13 * (yy - 0.285)) / 0.055 : 0;
    const nw = 0.1 + 0.09 * (1 - clamp01((yy - 0.3) / 0.25));
    b += nose * gss(th, 0, nw) * (1 - 0.15 * fem) * (1 - 0.35 * ch);
    b -= 0.045 * gss(yy, 0.5, 0.05) * gss(at, 0.42, 0.17);
    b += (0.03 - 0.012 * fem) * gss(yy, 0.6, 0.04) * gss(at, 0.35, 0.35);
    b += 0.025 * gss(yy, 0.42, 0.06) * gss(at, 0.85, 0.25);
    b += 0.034 * gss(yy, 0.205, 0.035) * gss(th, 0, 0.28);
    b -= 0.012 * gss(yy, 0.15, 0.02) * gss(th, 0, 0.3);
    b += (0.03 + 0.012 * (1 - fem)) * gss(yy, 0.07, 0.04) * gss(th, 0, 0.35);
    b += 0.02 * (1 - fem) * gss(yy, 0.14, 0.05) * gss(at, 1.35, 0.2); // jaw angle
    return b;
  }

  /** Column angles, denser at the face. */
  private thetas(seg: number): number[] {
    const out: number[] = [];
    for (let j = 0; j <= seg; j++) {
      const t = -1 + (2 * j) / seg;
      out.push(Math.PI * t * (0.35 + 0.65 * t * t));
    }
    return out;
  }

  /** Hairline: lower edge of the hair (yy) per column for the current style. */
  private hairEdge(th: number, style: string): number {
    const at = Math.abs(th);
    const tables: Record<string, number[]> = {
      // |θ| = 0, 0.5, 0.9, 1.2, 1.5, 1.9, 2.4, π
      short: [0.765, 0.745, 0.67, 0.585, 0.56, 0.5, 0.36, 0.27],
      buzz: [0.78, 0.76, 0.69, 0.6, 0.57, 0.5, 0.38, 0.3],
      curly: [0.75, 0.73, 0.6, 0.4, 0.3, 0.22, 0.16, 0.12],
      afro: [0.75, 0.73, 0.6, 0.4, 0.3, 0.24, 0.18, 0.15],
      medium: [0.735, 0.71, 0.58, 0.12, -0.08, -0.12, -0.14, -0.16],
      long: [0.745, 0.725, 0.62, 0.15, -0.22, -0.3, -1.0, -1.25],
      tied: [0.765, 0.745, 0.66, 0.56, 0.5, 0.42, 0.34, 0.32],
      hijab: [0.71, 0.705, 0.63, -0.15, -0.55, -0.8, -0.8, -0.8],
      toque: [0.665, 0.66, 0.6, 0.5, 0.45, 0.43, 0.4, 0.38],
      cap: [0.705, 0.7, 0.68, 0.655, 0.635, 0.615, 0.6, 0.6],
      helmet: [0.72, 0.71, 0.67, 0.62, 0.58, 0.56, 0.53, 0.5],
    };
    const tb = tables[style] ?? tables.short;
    const xs = [0, 0.5, 0.9, 1.2, 1.5, 1.9, 2.4, Math.PI];
    let i = 0;
    while (i < xs.length - 2 && xs[i + 1] < at) i++;
    const u = sm((at - xs[i]) / (xs[i + 1] - xs[i]));
    return lerp(tb[i], tb[i + 1], u);
  }

  private head(): void {
    const { mb, d, L } = this;
    const seg = this.seg(34);
    const ths = this.thetas(seg);
    const rows: number[] = this.det >= 1
      ? [0, 0.035, 0.07, 0.11, 0.15, 0.185, 0.215, 0.245, 0.28, 0.31, 0.34, 0.38, 0.42, 0.46, 0.5, 0.54, 0.58, 0.62, 0.67, 0.73, 0.79, 0.85, 0.9, 0.94, 0.97]
      : [0, 0.07, 0.15, 0.215, 0.28, 0.34, 0.42, 0.5, 0.58, 0.67, 0.79, 0.9, 0.97];
    const style = L.hair === 'ponytail' || L.hair === 'bun' ? 'tied' : L.hair;
    const hasScalpHair = L.hair !== 'bald';
    const P: THREE.Vector3[][] = [];
    // chin pole
    const chinPole = this.headPt(0, 0, true).add(new THREE.Vector3(0, -0.006 * d.s, -0.012 * d.s));
    P.push(ths.map(() => chinPole.clone()));
    for (const yy of rows) P.push(ths.map((th) => this.headPt(yy, th, true)));
    const crown = this.headPt(1, 0, false);
    P.push(ths.map(() => crown.clone()));
    const yyOf = (i: number): number => (i === 0 ? -0.01 : i > rows.length ? 1 : rows[i - 1]);
    const center = new THREE.Vector3(0, d.chinY + 0.5 * d.headH, -0.006 * this.Ha);
    const beardZone = (yy: number, th: number): number => {
      const at = Math.abs(th);
      if (yy > 0.34 || at > 1.62) return 0;
      const mouth = yy > 0.17 && yy < 0.235 && at < 0.3 ? 0.4 : 1;
      return mouth * sm((0.34 - yy) / 0.06) * sm((1.62 - at) / 0.2) * (yy > 0.28 && at < 0.55 ? sm((yy - 0.28) / -0.02 + 1) : 1);
    };
    grid(mb, P, {
      closed: true,
      inside: () => center,
      uv: (i, j) => faceUV(L.face, ths[j], yyOf(i)),
      paint: (i, j) => {
        const yy = yyOf(i);
        const th = ths[j];
        if (hasScalpHair && yy > this.hairEdge(th, style) + (style === 'tied' || style === 'buzz' || L.hat !== 'none' ? -0.01 : 0.055)) return paint(Region.hair, 0.6, 0.9);
        const bz = L.beard !== 'none' ? beardZone(yy, th) : 0;
        if (L.beard === 'full' && bz > 0.5) return paint(Region.beard, 0.75, 0.92);
        const shade = 1 - (L.beard === 'stubble' ? 0.14 * bz : 0) - 0.12 * gss(yy, 0.02, 0.06) * gss(Math.cos(th), 1, 0.6);
        return paint(Region.skin, 0.55, shade);
      },
      weights: (i) => {
        const yy = yyOf(i);
        const wn = yy < 0.12 ? 0.25 * sm((0.12 - yy) / 0.12) : 0;
        return W([
          [B.head, 1 - wn],
          [B.neck, wn],
        ]);
      },
    });
    if (L.beard === 'full') {
      // a little volume over the jaw
      const brows = this.det >= 1 ? [0.0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36] : [0, 0.08, 0.16, 0.24, 0.32];
      const bseg = this.seg(16);
      const BP: THREE.Vector3[][] = [];
      const bt: number[] = [];
      for (let j = 0; j <= bseg * 2; j++) bt.push(-1.7 + (3.4 * j) / (bseg * 2));
      for (const yy of brows) {
        BP.push(
          bt.map((th) => {
            const p = this.headPt(yy, th, true);
            const n = new THREE.Vector3(p.x, 0, p.z - center.z).normalize();
            const lips = yy > 0.16 && yy < 0.24 && Math.abs(th) < 0.36 ? 0 : 1;
            const k = Math.min(beardZone(yy, th), 1) * (yy < 0.03 ? 0.6 : 1) * lips;
            // outside the zone the shell dips below the skin, giving a soft beard line
            return p.addScaledVector(n, 0.0075 * d.s * k - 0.0025).add(new THREE.Vector3(0, yy < 0.02 ? -0.006 * d.s : 0, 0));
          }),
        );
      }
      grid(mb, BP, { closed: false, inside: () => center, paint: paint(Region.beard, 0.8, 0.85), weights: one(B.head) });
    }
  }

  /** Outward-ish normal of the bare head surface (finite differences). */
  private headN(yy: number, th: number): THREE.Vector3 {
    const e = 0.01;
    const a = this.headPt(yy, th + e, false).sub(this.headPt(yy, th - e, false));
    const b = this.headPt(Math.min(0.995, yy + e), th, false).sub(this.headPt(Math.max(-0.2, yy - e), th, false));
    const n = new THREE.Vector3().crossVectors(a, b).normalize();
    const p = this.headPt(yy, th, false);
    const c = new THREE.Vector3(0, p.y, -0.006 * this.Ha);
    if (n.dot(p.clone().sub(c)) < 0) n.negate();
    return n;
  }

  /**
   * Shell over the skull from a per-column lower edge up to the crown;
   * below `hang` it falls as a vertical curtain (hair, hijab) pushed out
   * over the shoulders and upper back.
   */
  private shell(
    style: string,
    thick: (yy: number, th: number) => number,
    pt: Paint | ((yy: number, th: number) => Paint),
    opts: { seg: number; rows: number; hang?: number; drape?: number; lining?: boolean; bone?: number; strands?: 1 | 2 },
  ): void {
    const { mb, d } = this;
    const ths = this.thetas(opts.seg);
    const hang = opts.hang ?? 0.45;
    const edges = ths.map((th) => this.hairEdge(th, style));
    const P: THREE.Vector3[][] = [];
    const yys: number[][] = [];
    const center = new THREE.Vector3(0, d.chinY + 0.5 * d.headH, -0.006 * this.Ha);
    const R = opts.rows;
    const tmp = new THREE.Vector3();
    const build = (inset: number): THREE.Vector3[][] => {
      const G2: THREE.Vector3[][] = [];
      for (let i = 0; i <= R; i++) {
        const row: THREE.Vector3[] = [];
        const yrow: number[] = [];
        for (let j = 0; j < ths.length; j++) {
          const th = ths[j];
          const k = i / R;
          const yy = lerp(edges[j], 1, Math.pow(k, 0.85));
          yrow.push(yy);
          const yq = Math.max(yy, hang);
          const base = this.headPt(Math.min(yq, 0.999), th, false, tmp).clone();
          const n = this.headN(Math.min(yq, 0.995), th);
          const t = thick(yy, th) - inset;
          const p = base.addScaledVector(n, t);
          if (yy < hang) {
            // curtain: straight down from the widest point, then out over the back/shoulders
            p.y = d.chinY + yy * d.headH;
            const drop = hang - yy;
            const out = (opts.drape ?? 0.02) * d.s * sm(drop / 0.5) + (this.bulk + 0.01 * d.s) * sm((0.1 - yy) / 0.4);
            const hn = new THREE.Vector3(n.x, 0, n.z).normalize();
            p.addScaledVector(hn, out);
          }
          row.push(p);
        }
        G2.push(row);
        if (inset === 0) yys.push(yrow);
      }
      return G2;
    };
    const outer = build(0);
    P.push(...outer);
    const pFn = typeof pt === 'function' ? pt : null;
    const wFn = (i: number, j: number): BoneW => {
      const yy = yys[i][j];
      const wc = sm((0.15 - yy) / 0.7);
      return W([
        [opts.bone ?? B.head, 1 - wc],
        [B.chest, wc],
      ]);
    };
    grid(mb, P, {
      closed: true,
      inside: () => center,
      paint: (i, j) => {
        const p0 = pFn ? pFn(yys[i][j], ths[j]) : (pt as Paint);
        return opts.strands ? { ...p0, tip: Math.min(1, (i / R) * (opts.strands === 2 && edges[j] < hang ? 3.2 : 8)) } : p0;
      },
      weights: wFn,
    });
    if (opts.lining) {
      const inner = build(0.0045 * d.s);
      // only the hanging part needs an inside face
      const rows2 = inner.filter((_, i) => yys[i].some((yy) => yy < hang + 0.15));
      if (rows2.length >= 2) {
        grid(mb, rows2, {
          closed: true,
          inside: () => center,
          inward: true,
          paint: (i, j) => {
            const p0 = pFn ? pFn(yys[i][j], ths[j]) : (pt as Paint);
            return { ...p0, shade: p0.shade * (opts.strands ? 0.32 : 0.55), tip: opts.strands ? Math.min(1, (i / R) * 3.2) : 1 };
          },
          weights: wFn,
        });
      }
    }
  }

  private hair(): void {
    const { mb, d, L } = this;
    const s = d.s;
    const st = L.hair;
    if (st === 'bald' || st === 'buzz') return;
    const seg = this.seg(30);
    const rows = this.det >= 1 ? 9 : 5;
    const hp = (yy: number): Paint => paint(Region.hair, 0.55, 0.78 + 0.22 * clamp01(yy));
    // under a hat only the hair below the hat shows
    const hat = L.hat;
    const coverTop = hat === 'toque' || hat === 'pom' || hat === 'helmet' || hat === 'cap';
    switch (st) {
      case 'short': {
        if (coverTop) return; // painted scalp + hat
        this.shell('short', (yy, th) => (0.006 + 0.013 * sm((yy - 0.62) / 0.3) + 0.006 * gss(th, 0, 0.6) * sm((yy - 0.72) / 0.1)) * s, (yy) => hp(yy), { seg, rows, strands: 1 });
        break;
      }
      case 'curly':
        this.shell(coverTop ? 'tied' : 'curly', (yy, th) => (0.016 + 0.014 * sm((yy - 0.55) / 0.3)) * s * (1 + 0.22 * Math.sin(th * 9) * Math.sin(yy * 23)) * (0.4 + 0.6 * sm((yy - this.hairEdge(th, 'curly')) / 0.16)), (yy) => ({ ...hp(yy * 0.9), rough: 0.8 }), { seg, rows: rows + 1, strands: 1 });
        break;
      case 'afro':
        if (coverTop) {
          this.shell('curly', () => 0.02 * s, (yy) => hp(yy), { seg, rows, strands: 1 });
          break;
        }
        this.shell('afro', (yy, th) => (0.03 + 0.032 * sm((yy - 0.4) / 0.4)) * s * (1 + 0.08 * Math.sin(th * 11) * Math.sin(yy * 19)) * (0.35 + 0.65 * sm((yy - this.hairEdge(th, 'afro')) / 0.25)) * (1 - 0.25 * gss(th, 0, 0.5) * sm((0.75 - yy) / 0.1)), (yy) => ({ ...hp(yy * 0.85), rough: 0.8 }), { seg, rows: rows + 1, strands: 1 });
        break;
      case 'medium':
        this.shell('medium', (yy) => (coverTop ? 0.005 : 0.01 + 0.012 * sm((yy - 0.6) / 0.3)) * s, (yy) => hp(yy), { seg, rows: rows + 2, hang: 0.42, drape: -0.012, lining: true, strands: 2 });
        break;
      case 'long':
        this.shell('long', (yy, th) => ((coverTop ? 0.005 : 0.008 + 0.012 * sm((yy - 0.6) / 0.3)) + 0.006 * Math.sin(th * 7 + yy * 4) * sm((0.6 - yy) / 0.6)) * s * (1 - 0.35 * sm((-0.7 - yy) / 0.5)), (yy) => hp(yy), { seg, rows: rows + 5, hang: 0.48, drape: 0.006, lining: true, strands: 2 });
        break;
      case 'ponytail':
      case 'bun': {
        if (!coverTop || st === 'ponytail') this.shell('tied', (yy) => (0.005 + 0.006 * sm((yy - 0.6) / 0.3)) * s, (yy) => hp(yy), { seg, rows });
        const back = this.headPt(0.62, Math.PI, false);
        if (st === 'bun' && !coverTop) {
          const c = this.headPt(0.86, Math.PI, false).add(new THREE.Vector3(0, 0.025 * s, -0.03 * s));
          ellipsoid(mb, c, 0.04 * s, 0.034 * s, 0.036 * s, this.seg(12), this.det >= 1 ? 7 : 5, hp(1), one(B.head));
        } else if (st === 'ponytail') {
          const start = coverTop ? this.headPt(0.5, Math.PI, false) : back;
          const ctrl = [
            start.clone().add(new THREE.Vector3(0, 0, 0.01 * s)),
            start.clone().add(new THREE.Vector3(0, -0.02 * s, -0.035 * s)),
            start.clone().add(new THREE.Vector3(0, -0.1 * s, -0.05 * s)),
            start.clone().add(new THREE.Vector3(0, -0.2 * s, -0.045 * s)),
            start.clone().add(new THREE.Vector3(0, -0.27 * s, -0.035 * s)),
          ];
          const pts = smoothPath(ctrl, this.det >= 1 ? 3 : 2);
          const wts = (_i: number, _t: number, p: THREE.Vector3): BoneW => {
            const k = sm((start.y - p.y) / (0.22 * s));
            return W([
              [B.head, 1 - k],
              [B.neck, k * 0.5],
              [B.chest, k * 0.5],
            ]);
          };
          const rs = pathRings(pts, new THREE.Vector3(0, 0, -1), (t) => {
            const r = (t < 0.15 ? lerp(0.018, 0.026, t / 0.15) : lerp(0.026, 0.006, (t - 0.15) / 0.85)) * s;
            return { rx: r * 1.15, rf: r };
          });
          loft(mb, rs, { seg: this.seg(10), paint: hp(0.8), weights: wts, capStart: 0, capEnd: 0.004 * s });
        }
        break;
      }
      case 'hijab': {
        this.shell('hijab', (yy, th) => (0.012 + 0.006 * sm((0.6 - yy) / 0.4)) * s * (1 + 0.04 * gss(Math.abs(th), 2.6, 0.5)), paint(Region.hair, 0.92), {
          seg,
          rows: rows + 4,
          hang: 0.5,
          drape: 0.03,
          lining: true,
        });
        // wrap under the chin and over the shoulders
        const nr = this.neckR();
        const ys = [d.chinY - 0.004 * s, d.chinY - 0.05 * s, 0.825 * this.Ha, 0.8 * this.Ha];
        const rings = ys.map((y, i) => hring(0, y, -0.018 * this.Ha + (i === 0 ? 0.012 * s : 0), nr.rx + (0.018 + 0.05 * i * i * 0.4) * s, nr.rf + (0.022 + 0.025 * i) * s, nr.rf + (0.03 + 0.035 * i) * s, 2.1));
        loft(mb, rings, { seg: this.seg(22), paint: paint(Region.hair, 0.92, 0.94), weights: (_i, _t, p) => (p.y > 0.83 * this.Ha ? W([[B.neck, 0.6], [B.head, 0.4]]) : one(B.chest)) });
        break;
      }
    }
  }

  private hat(): void {
    const { mb, d, L } = this;
    const s = d.s;
    const seg = this.seg(28);
    const rows = this.det >= 1 ? 8 : 5;
    const hairBulk = L.hair === 'afro' || L.hair === 'curly' ? 0.02 * s : L.hair === 'long' || L.hair === 'medium' || L.hair === 'short' ? 0.008 * s : 0.004 * s;
    switch (L.hat) {
      case 'toque':
      case 'pom': {
        const edge = (th: number): number => this.hairEdge(th, 'toque');
        this.shell(
          'toque',
          (yy, th) => {
            const cuff = yy < edge(th) + 0.11 ? 0.007 * s : 0;
            const slouch = 0.022 * s * sm((yy - 0.82) / 0.18) * (0.5 + 0.5 * -Math.cos(th));
            return hairBulk + 0.011 * s + cuff + slouch;
          },
          (yy, th) => paint(Region.hat, 0.97, yy < edge(th) + 0.11 ? 0.86 : 1 - 0.04 * Math.abs(Math.sin(th * 14))),
          { seg, rows: rows + 1 },
        );
        if (L.hat === 'pom') {
          const top = this.headPt(1, 0, false).add(new THREE.Vector3(0, hairBulk + 0.04 * s, -0.012 * s));
          ellipsoid(mb, top, 0.04 * s, 0.036 * s, 0.04 * s, this.seg(12), this.det >= 1 ? 7 : 5, paint(Region.hat, 1, 0.95), one(B.head));
        }
        break;
      }
      case 'cap': {
        this.shell('cap', (yy) => hairBulk + (0.007 + 0.006 * sm((yy - 0.75) / 0.25)) * s, (yy) => paint(Region.hat, 0.85, yy > 0.97 ? 0.8 : 1), { seg, rows });
        // brim: curved plate forward of the front edge, slightly downturned
        const bseg = this.seg(12);
        const top: THREE.Vector3[][] = [];
        const bot: THREE.Vector3[][] = [];
        const span = 1.15;
        const R = 4;
        for (let i = 0; i <= R; i++) {
          const k = i / R;
          const rowT: THREE.Vector3[] = [];
          const rowB: THREE.Vector3[] = [];
          for (let j = 0; j <= bseg; j++) {
            const th = -span + (2 * span * j) / bseg;
            const yy = this.hairEdge(th, 'cap');
            const p = this.headPt(yy, th, false);
            const n = this.headN(yy, th);
            const reach = 0.075 * s * Math.cos((th / span) * 1.25) * k;
            const hn = new THREE.Vector3(n.x, 0, n.z).normalize();
            const q = p.clone().addScaledVector(hn, hairBulk + 0.008 * s + reach);
            q.y += -0.012 * s * k * k - 0.002;
            rowT.push(q.clone().add(new THREE.Vector3(0, 0.003 * s, 0)));
            rowB.push(q.clone().add(new THREE.Vector3(0, -0.003 * s, 0)));
          }
          top.push(rowT);
          bot.push(rowB);
        }
        const center = new THREE.Vector3(0, d.chinY - 0.5 * d.headH, -0.006 * this.Ha); // below: makes the top face up
        grid(mb, top, { closed: false, inside: () => center, paint: paint(Region.hat, 0.85), weights: one(B.head) });
        const above = new THREE.Vector3(0, d.chinY + 3 * d.headH, 0);
        grid(mb, bot, { closed: false, inside: () => above, paint: paint(Region.hat, 0.85, 0.55), weights: one(B.head) });
        break;
      }
      case 'helmet': {
        this.shell(
          'helmet',
          (yy, th) => hairBulk + (0.022 + 0.012 * sm((yy - 0.6) / 0.3) + 0.016 * gss(Math.abs(th), Math.PI, 0.6) * sm((0.8 - yy) / 0.25)) * s,
          (yy, th) => paint(Region.hat, 0.45, Math.abs(Math.sin(th * 4)) < 0.25 && yy > 0.72 && yy < 0.97 ? 0.45 : 1),
          { seg, rows },
        );
        break;
      }
      default:
        break;
    }
  }

  /* ---------------- accessories ---------------- */

  private scarf(): void {
    if (!this.L.scarf) return;
    const { mb, Ha, s } = this;
    const nr = this.neckR();
    const t = this.bulk;
    const nz = -0.02 * Ha;
    const rings = [0.816, 0.83, 0.846, 0.862].map((yf, i) =>
      hring(0, yf * Ha, nz + 0.006 * s, nr.rx + t * 0.7 + (0.03 - 0.004 * i) * s, nr.rf + t * 0.7 + (0.034 - 0.004 * i) * s, nr.rf + t * 0.7 + 0.028 * s, 2, (th) => 0.004 * s * Math.sin(th * 7 + i)),
    );
    loft(mb, rings, { seg: this.seg(22), paint: paint(Region.scarf, 0.98), weights: W([[B.chest, 0.7], [B.neck, 0.3]]), capStart: 0, capEnd: 0 });
    // two tails down the chest
    for (const side of [1, -1]) {
      const pts: THREE.Vector3[] = [];
      const end = side > 0 ? 0.655 : 0.7;
      for (const yf of [0.812, 0.785, 0.75, (0.75 + end) / 2, end]) {
        const b = this.torso(yf);
        const drift = (0.812 - yf) * (side > 0 ? 0.12 : 0.3);
        pts.push(new THREE.Vector3(side * (0.03 + drift) * s, yf * Ha, b.z + b.f + t + (side > 0 ? 0.01 : 0.017) * s));
      }
      const rs = pathRings(smoothPath(pts, 2), new THREE.Vector3(0, 0, 1), (k) => ({ rx: (0.03 + 0.006 * k) * s, rf: 0.007 * s, n: 2.6 }));
      loft(mb, rs, { seg: this.seg(12), paint: paint(Region.scarf, 0.98, side > 0 ? 0.95 : 0.88), weights: one(B.chest), capStart: 0, capEnd: 0 });
    }
  }

  private bag(): void {
    const { mb, L, Ha, s } = this;
    if (L.bag === 'none') return;
    const t = this.bulk;
    const boxRings = (c: THREE.Vector3, hw: number, hh: number, hd: number, n = 4, rows = 6, crisp = false): Ring[] => {
      const rs: Ring[] = [];
      if (crisp) {
        // rigid insulated box: flat faces, ~1.5 cm edge radius
        const e = 0.015;
        const prof: Array<[number, number]> = [
          [0, 1 - e / Math.min(hw, hd)],
          [e * 0.3, 1 - (0.3 * e) / Math.min(hw, hd)],
          [e, 1],
          [hh, 1],
          [2 * hh - e, 1],
          [2 * hh - e * 0.3, 1 - (0.3 * e) / Math.min(hw, hd)],
          [2 * hh, 1 - e / Math.min(hw, hd)],
        ];
        for (const [dy, k] of prof) rs.push(hring(c.x, c.y - hh + dy, c.z, hw - (1 - k) * hw * 0.5, hd - (1 - k) * hd * 0.5, hd - (1 - k) * hd * 0.5, n));
        return rs;
      }
      for (let i = 0; i <= rows; i++) {
        const k = i / rows;
        const y = c.y - hh + k * 2 * hh;
        const round = 1 - 0.45 * (1 - Math.sin(Math.PI * Math.min(1, Math.max(0.0001, k)))) ** 3;
        rs.push(hring(c.x, y, c.z, hw * round, hd * round, hd * round, n));
      }
      return rs;
    };
    const strap = (pts: THREE.Vector3[], region: number, bone: number | ((p: THREE.Vector3) => BoneW), wdt = 0.022): void => {
      const rs = pathRings(smoothPath(pts, 3), new THREE.Vector3(0, 0, 1), () => ({ rx: wdt * s, rf: 0.0035 * s, n: 4 }));
      loft(mb, rs, { seg: 6, paint: paint(region, 0.7), weights: typeof bone === 'number' ? one(bone) : (_i, _t, p) => bone(p), capStart: 0, capEnd: 0 });
    };
    if (L.bag === 'backpack' || L.bag === 'delivery') {
      const del = L.bag === 'delivery';
      const hw = del ? 0.205 : 0.148 * s;
      const hh = del ? 0.215 : 0.21 * s;
      const hd = del ? 0.17 : 0.07 * s;
      const b = this.torso(0.72);
      const backZ = b.z - b.b - t;
      const cy = del ? 0.72 * Ha : 0.69 * Ha;
      const c = new THREE.Vector3(0, cy, backZ - hd - 0.008);
      const rings = boxRings(c, hw, hh, hd, del ? 9 : 3.5, this.det >= 1 ? 7 : 4, del);
      loft(mb, rings, {
        seg: this.seg(del ? 16 : 18),
        paint: (_i, th, p) => {
          if (del) {
            // zip seam just under the lid
            const lid = Math.abs(p.y - (c.y + hh * 0.8)) < hh * 0.03;
            return paint(Region.bag, 0.55, lid ? 0.7 : Math.cos(th) > 0.9 ? 0.85 : 1);
          }
          return paint(Region.bag, 0.75, p.y < c.y - hh * 0.8 ? 0.8 : 1);
        },
        weights: one(B.chest),
        capStart: del ? 0 : 0.004,
        capEnd: del ? 0 : 0.02 * s,
      });
      if (del) {
        // brand panels: a crisp plate on the back face and one on each side
        const pnt = paint(Region.bagTrim, 0.5);
        const plate = (pc: THREE.Vector3, px: number, py: number, pz: number): void => {
          const rs = [-1, 1].map((k) => hring(pc.x, pc.y + k * py, pc.z, px, pz, pz, 10));
          loft(mb, rs, { seg: 16, paint: pnt, weights: one(B.chest), capStart: 0, capEnd: 0 });
        };
        plate(new THREE.Vector3(0, cy + hh * 0.12, c.z - hd - 0.002), hw * 0.8, hh * 0.3, 0.004);
        for (const side of [1, -1]) plate(new THREE.Vector3(side * (hw + 0.002), cy + hh * 0.12, c.z), 0.004, hh * 0.28, hd * 0.72);
      }
      if (!del) {
        // front pocket
        const pc = new THREE.Vector3(0, cy - hh * 0.38, c.z - hd - 0.018 * s);
        loft(mb, boxRings(pc, hw * 0.72, hh * 0.38, 0.022 * s, 3, 4), { seg: this.seg(14), paint: paint(Region.bag, 0.75, 0.9), weights: one(B.chest), capStart: 0.002, capEnd: 0.004 });
      }
      // shoulder straps
      for (const side of [1, -1]) {
        const top = this.torso(0.81);
        const fr = this.torso(0.74);
        const sd = this.torso(0.67);
        const pts = [
          new THREE.Vector3(side * 0.07 * s, cy + hh * 0.85, c.z + hd * 0.9),
          new THREE.Vector3(side * 0.095 * s, 0.82 * Ha + t + 0.006, top.z - top.b * 0.2),
          new THREE.Vector3(side * 0.11 * s, 0.8 * Ha + t * 0.5, top.z + top.f * 0.75 + t),
          new THREE.Vector3(side * 0.115 * s, 0.745 * Ha, fr.z + fr.f + t + 0.004),
          new THREE.Vector3(side * 0.12 * s, 0.68 * Ha, sd.z + sd.f * 0.75 + t),
          new THREE.Vector3(side * (sd.w + t - 0.01 * s), 0.64 * Ha, sd.z),
          new THREE.Vector3(side * hw * 0.8, cy - hh * 0.85, c.z + hd * 0.8),
        ];
        strap(pts, Region.bagTrim, B.chest, del ? 0.026 : 0.022);
      }
    } else if (L.bag === 'tote') {
      const side = 1;
      const hw = 0.035 * s;
      const hh = 0.19 * s;
      const hd = 0.17 * s;
      const bk = this.torso(0.5);
      const c = new THREE.Vector3(side * (bk.w + t + hw + 0.012), 0.47 * Ha, -0.085 * s);
      const rings = boxRings(c, hw, hh, hd, 5, this.det >= 1 ? 5 : 3);
      loft(mb, rings, { seg: this.seg(14), paint: paint(Region.bag, 0.95), weights: one(B.bag), capStart: 0, capEnd: 0 });
      const top = this.torso(0.81);
      for (const zs of [1, -1]) {
        strap(
          [
            new THREE.Vector3(c.x - 0.005, c.y + hh, c.z + zs * hd * 0.5),
            new THREE.Vector3(side * (bk.w * 0.9 + t), 0.68 * Ha, -0.06 * s + zs * 0.05 * s),
            new THREE.Vector3(side * 0.13 * s, 0.81 * Ha + t + 0.004, top.z + zs * 0.03 * s),
            new THREE.Vector3(side * 0.1 * s, 0.825 * Ha + t + 0.004, top.z + zs * 0.012 * s),
          ],
          Region.bag,
          (p) => (p.y > 0.75 * Ha ? one(B.chest) : W([[B.bag, sm((0.75 * Ha - p.y) / (0.08 * Ha))], [B.chest, 1 - sm((0.75 * Ha - p.y) / (0.08 * Ha))]])),
          0.014,
        );
      }
    } else if (L.bag === 'crossbody') {
      const pts: THREE.Vector3[] = [];
      const top = this.torso(0.812);
      pts.push(new THREE.Vector3(-0.1 * s, 0.815 * Ha + t + 0.006, top.z - top.b * 0.3));
      pts.push(new THREE.Vector3(-0.11 * s, 0.8 * Ha + t, top.z + top.f * 0.8 + t));
      for (const [yf, xf] of [
        [0.74, -0.06],
        [0.68, 0.01],
        [0.62, 0.07],
        [0.565, 0.12],
      ] as const) {
        const b = this.torso(yf);
        pts.push(new THREE.Vector3(xf * s, yf * Ha, b.z + b.f * Math.cos(xf / 0.2) + t + 0.004));
      }
      strap(pts, Region.bagTrim, (p) => this.torsoW(p), 0.014);
      const b = this.torso(0.54);
      const c = new THREE.Vector3(0.13 * s, 0.535 * Ha, b.z + b.f * 0.6 + t + 0.028 * s);
      loft(mb, boxRings(c, 0.1 * s, 0.075 * s, 0.025 * s, 4, 4), { seg: this.seg(12), paint: paint(Region.bag, 0.6), weights: one(B.pelvis), capStart: 0, capEnd: 0.002 });
    }
  }

  private prop(): void {
    const { mb, d, L, s } = this;
    if (L.prop === 'none') return;
    const hj = d.joints[B.handR];
    const hl = d.handLen;
    if (L.prop === 'phone') {
      // in the palm, screen facing the palm side (+x for the right hand)
      const c = new THREE.Vector3(hj.x + 0.018 * s, hj.y - hl * 0.5, hj.z + 0.012 * s);
      const rings: Ring[] = [];
      for (const dy of [-0.075, -0.07, 0.07, 0.075]) {
        const k = Math.abs(dy) > 0.072 ? 0.8 : 1;
        rings.push({ c: c.clone().add(new THREE.Vector3(0, dy, 0)), u: Z, v: X, rx: 0.036 * k, rf: 0.0045, n: 8 });
      }
      loft(mb, rings, { seg: 12, paint: paint(Region.propA, 0.25, 1, 0.3), weights: one(B.propR), capStart: 0, capEnd: 0 });
    } else if (L.prop === 'coffee') {
      // cup in the curled fingers; its axis is the grip axis (hand-space +z),
      // which the pose turns upright with the thumb on top
      const c = new THREE.Vector3(hj.x + 0.032 * s, hj.y - hl * 0.66, hj.z + 0.004 * s);
      const H = 0.14;
      const cupRing = (k: number, r: number): Ring => ({ c: new THREE.Vector3(c.x, c.y, c.z - H / 2 + k * H), u: X, v: new THREE.Vector3(0, 1, 0), rx: r, rf: r });
      loft(mb, [cupRing(0, 0.03), cupRing(0.02, 0.031), cupRing(0.86, 0.041), cupRing(0.9, 0.042)], {
        seg: 12,
        paint: (_i, _t, p) => paint(Region.propA, 0.6, p.z - c.z > -0.035 && p.z - c.z < -0.005 ? 0.82 : 1),
        weights: one(B.propR),
        capStart: 0,
      });
      loft(mb, [cupRing(0.88, 0.043), cupRing(0.95, 0.041), cupRing(1.0, 0.035)], { seg: 12, paint: paint(Region.propB, 0.5), weights: one(B.propR), capEnd: 0.004 });
    } else if (L.prop === 'umbrella') {
      // bind pose: hand hangs down, the grip axis runs front/back, so the
      // shaft points +z here and the pose turns it upright
      const g0 = new THREE.Vector3(hj.x + 0.012 * s, hj.y - hl * 0.6, hj.z);
      const tip = g0.clone().add(new THREE.Vector3(0, 0, 0.78));
      tube(mb, [g0.clone().add(new THREE.Vector3(0, 0, -0.1)), tip], 0.0075, 6, paint(Region.propB, 0.3, 1, 0.9), one(B.propR), true, new THREE.Vector3(0, 1, 0));
      // J handle
      const hp = smoothPath([g0.clone().add(new THREE.Vector3(0, 0, -0.09)), g0.clone().add(new THREE.Vector3(0, 0, -0.16)), g0.clone().add(new THREE.Vector3(0, -0.04, -0.19)), g0.clone().add(new THREE.Vector3(0, -0.07, -0.15))], 3);
      tube(mb, hp, 0.012, 8, paint(Region.dark, 0.5), one(B.propR), true, new THREE.Vector3(0, 1, 0));
      // canopy: 8 panels with scalloped edge, dome toward +z (up after posing)
      const R = 0.52;
      const segC = 32;
      const rowsC = 6;
      const top: THREE.Vector3[][] = [];
      const bot: THREE.Vector3[][] = [];
      for (let i = 0; i <= rowsC; i++) {
        const k = i / rowsC;
        const rt: THREE.Vector3[] = [];
        const rb: THREE.Vector3[] = [];
        for (let j = 0; j <= segC; j++) {
          const a = (j / segC) * Math.PI * 2;
          const rib = Math.abs(Math.cos(a * 4));
          const r = R * k * (0.93 + 0.07 * Math.pow(rib, 0.5) * k);
          const h = 0.2 * (1 - k * k) - 0.02 * (1 - rib) * k;
          const p = tip.clone().add(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, -0.2 + h));
          rt.push(p);
          rb.push(p.clone().add(new THREE.Vector3(0, 0, -0.004)));
        }
        top.push(rt);
        bot.push(rb);
      }
      const inside = tip.clone().add(new THREE.Vector3(0, 0, -0.6));
      grid(mb, top, { closed: true, inside: () => inside, paint: paint(Region.propA, 0.5), weights: one(B.propR) });
      grid(mb, bot, { closed: true, inside: () => inside, inward: true, paint: paint(Region.propA, 0.6, 0.6), weights: one(B.propR) });
    }
  }
}
