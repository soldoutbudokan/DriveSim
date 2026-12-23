/**
 * Toronto street-name signs as geometry. A corner blade assembly is three
 * stacked double-sided aluminium plates — white City-logo header, City-blue
 * name blade, small white address tab — flag-mounted on a cap bracket that
 * is banded to an existing pole; two assemblies per corner at right angles,
 * one above the other, each parallel to the street it names. The oversized
 * signal-pole sign is a single large blade hung from a bracket at the top of
 * the far-side signal pole, facing the approach and naming the cross street.
 * Also: block numbers by position (Toronto addresses rise west of Yonge on
 * E–W streets and north from the lake on N–S streets) and the Chinatown
 * bilingual names on Spadina Ave and Dundas St W.
 */

import * as THREE from 'three';
import { signAtlas, plate, type AtlasRect } from './atlas';
import { drawAddressTab, drawBladeHeader, drawStreetBlade } from './bladeFaces';
import { Parts } from './shapes';

export interface BladeSpec {
  name: string;
  /** Second line (Traditional Chinese in Chinatown). */
  secondary?: string;
  /** Block number for the address tab ('400'). */
  number?: string;
  /** Former municipality on the tab. */
  muni?: string;
  topper?: 'city' | 'chinatown';
}

/** Blade texel density: 0.1 m capitals get ~38 px — crisp at reading distance. */
const PX_PER_M = 384;

function bladeRect(spec: BladeSpec, w: number, h: number, oversized: boolean): AtlasRect {
  const key = `blade|${spec.name}|${spec.secondary ?? ''}|${oversized}|${w.toFixed(2)}`;
  return signAtlas().get(key, w * PX_PER_M * (oversized ? 0.6 : 1), h * PX_PER_M * (oversized ? 0.6 : 1), (g, ww, hh) => drawStreetBlade(g, spec.name, ww, hh, { secondary: spec.secondary, oversized }), '#236192');
}

/** Blade length scaled to the name (m). */
export function bladeLength(name: string, oversized = false): number {
  const n = name.length;
  return oversized ? Math.min(2.5, Math.max(1.5, 0.5 + n * 0.12)) : Math.min(1.25, Math.max(0.75, 0.38 + n * 0.072));
}

/**
 * One corner blade assembly in local space: plates in the XY plane
 * (double-sided, readable from ±Z), extending along +X from the bracket at
 * x = 0; origin at the bottom of the address tab. Returns the assembly height.
 */
export function bladeAssembly(p: Parts, spec: BladeSpec): number {
  const L = bladeLength(spec.name);
  const bh = spec.secondary ? 0.32 : 0.22;
  const hh = 0.1;
  const th = 0.075;
  const gap = 0.012;
  const x0 = 0.12; // bracket clearance from the pole
  const bladeR = bladeRect(spec, L, bh, false);
  const tw = 0.3;
  let y = 0;
  if (spec.number) {
    const tabR = signAtlas().get(`tab|${spec.number}|${spec.muni ?? 'Toronto'}`, tw * PX_PER_M, th * PX_PER_M, (g, w, h) => drawAddressTab(g, w, h, spec.number!, spec.muni ?? 'Toronto'), '#f4f6f7');
    const tp = plate(tw, th, tabR, tabR, { r: 0.012, t: 0.004 });
    p.add('signFace', tp.face, x0 + L - tw / 2 - 0.02, th / 2, 0);
    p.add('signBack', tp.rim, x0 + L - tw / 2 - 0.02, th / 2, 0);
    y = th + gap;
  }
  const bp = plate(L, bh, bladeR, bladeR, { r: 0.025, t: 0.005 });
  p.add('signFace', bp.face, x0 + L / 2, y + bh / 2, 0);
  p.add('signBack', bp.rim, x0 + L / 2, y + bh / 2, 0);
  y += bh + gap;
  const topper = spec.topper ?? 'city';
  const headR = signAtlas().get(`header|${topper}|${L.toFixed(2)}`, L * PX_PER_M, hh * PX_PER_M, (g, w, h) => drawBladeHeader(g, w, h, topper), '#f4f6f7');
  const hp = plate(L, hh, headR, headR, { r: 0.02, t: 0.004 });
  p.add('signFace', hp.face, x0 + L / 2, y + hh / 2, 0);
  p.add('signBack', hp.rim, x0 + L / 2, y + hh / 2, 0);
  y += hh;
  // extruded top cap bracket running the full length + clamp plate at the pole
  p.add('alu', new THREE.BoxGeometry(L + 0.1, 0.03, 0.025), x0 + L / 2 - 0.04, y + 0.015, 0);
  p.add('alu', new THREE.BoxGeometry(0.05, y + 0.06, 0.03), x0 - 0.06, y / 2, 0);
  p.add('alu', new THREE.BoxGeometry(0.11, 0.05, 0.04), 0.02, y * 0.75, 0);
  p.add('alu', new THREE.BoxGeometry(0.11, 0.05, 0.04), 0.02, y * 0.25, 0);
  return y + 0.03;
}

/**
 * Oversized signal-pole street-name sign in local space: single-faced blade
 * facing +Z, hung from a horizontal bracket at y = 0 that leaves the pole
 * (at x = 0) along +X; the sign hangs below the bracket. Returns its width.
 */
export function oversizedSign(p: Parts, spec: BladeSpec, poleR: number, side: 1 | -1 = 1): number {
  const L = bladeLength(spec.name, true);
  const h = spec.secondary ? 0.6 : 0.45;
  const r = bladeRect(spec, L, h, true);
  const x0 = poleR + 0.35;
  const pl = plate(L, h, r, null, { r: 0.035, t: 0.006 });
  p.add('signFace', pl.face, side * (x0 + L / 2), -0.06 - h / 2, 0.02);
  p.add('signBack', pl.rim, side * (x0 + L / 2), -0.06 - h / 2, 0.02);
  // bracket arm + two hanger clamps + pole clamp
  p.add('alu', new THREE.CylinderGeometry(0.03, 0.035, x0 + L + 0.05, 8), (side * (x0 + L)) / 2, 0, -0.01, 0, 0, Math.PI / 2);
  for (const f of [0.18, 0.82]) p.add('alu', new THREE.BoxGeometry(0.04, 0.1, 0.03), side * (x0 + L * f), -0.04, 0.0);
  p.add('alu', new THREE.BoxGeometry(0.12, 0.16, 0.12), side * poleR * 0.6, 0, 0);
  return L;
}

/* ------------------------------------------------------------------ */
/* addresses + bilingual names                                         */
/* ------------------------------------------------------------------ */

/** Hundred-block address number at a position on a street ('400'). */
export function blockNumber(axis: 'EW' | 'NS', x: number, z: number): string {
  let n: number;
  if (axis === 'EW') {
    // Queen/Dundas W: ~200 at University (x 0), ~400 at Spadina (-300), ~700 at Bathurst (-600)
    n = x <= 0 ? 200 - x * 0.667 + Math.max(0, -x - 300) * 0.333 : 200 - x * 0.6;
  } else {
    // N–S streets number north from the lake: ~200 at Queen (z 100), ~300 at Dundas (-150)
    n = 240 + (100 - z) * 0.4;
  }
  const h = Math.floor(Math.max(0, n) / 100) * 100;
  return h <= 0 ? '1' : String(h);
}

/** Traditional Chinese line for Chinatown blades, if this sign falls inside Chinatown. */
export function chinatownName(name: string, x: number, z: number): string | undefined {
  if (/^Spadina Ave/.test(name) && z > -560 && z < 140 && Math.abs(x + 300) < 40) return '士巴丹拿道';
  if (/^Dundas St W/.test(name) && x < -120 && x > -660) return '登打士街';
  return undefined;
}

/** Full blade spec for a street at a position. */
export function bladeSpecFor(name: string, axis: 'EW' | 'NS', x: number, z: number): BladeSpec {
  const secondary = chinatownName(name, x, z);
  return { name, secondary, number: blockNumber(axis, x, z), muni: 'Toronto', topper: secondary ? 'chinatown' : 'city' };
}
