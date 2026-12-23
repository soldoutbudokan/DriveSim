/**
 * Pole bodies shared by the signal and furniture builders, all in local
 * space with the origin at the sidewalk surface:
 *  - spun-concrete Toronto Hydro / streetlight pole (round, tapered, light
 *    warm grey with aggregate, often postered), direct-buried with an
 *    asphalt-patched collar;
 *  - hot-dip galvanized tapered octagonal signal pole on a concrete footing
 *    with a square anchor plate and four nuts, rust bloom at the base;
 *  - black-painted round pole with a fluted cast base cover (streetscape
 *    districts);
 *  - weathered wooden hydro pole.
 * Texture v is remapped to metres over each texture's design height, so
 * the base grime, posters and pole tags stay at their real heights.
 */

import * as THREE from 'three';
import { Parts, lathe } from './shapes';

export type PoleKind = 'galv' | 'conc' | 'black';

export interface PoleSpec {
  kind: PoleKind;
  /** Height above the sidewalk (m). */
  H: number;
  /** Radius at the base and the top. */
  r0: number;
  r1: number;
}

/** Remap a cylinder's v so v = y / designH (geometry origin at the pole base). */
export function metreV(g: THREE.BufferGeometry, designH: number, y0 = 0): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setY(i, (pos.getY(i) + y0) / designH);
  return g;
}

export function poleSpec(kind: PoleKind, H: number): PoleSpec {
  if (kind === 'conc') return { kind, H, r0: 0.165, r1: 0.095 };
  if (kind === 'black') return { kind, H, r0: 0.13, r1: 0.085 };
  return { kind, H, r0: 0.145, r1: 0.08 };
}

export function radiusAt(s: PoleSpec, y: number): number {
  const t = Math.max(0, Math.min(1, y / s.H));
  const r = s.r0 + (s.r1 - s.r0) * t;
  // octagon: the face is at r·cos(22.5°)
  return s.kind === 'galv' ? r * 0.924 : r;
}

/** Material key for the pole shaft (posters on some concrete, aged zinc on some galv). */
export function poleKey(kind: PoleKind, variant: number): string {
  if (kind === 'conc') return variant < 0.55 ? 'concP' : 'conc';
  if (kind === 'galv') return variant < 0.4 ? 'zincAged' : 'zinc';
  return 'blackPaint';
}

/** Build the pole shaft + base into `p`. `variant` in [0,1) picks weathering. */
export function buildPole(p: Parts, s: PoleSpec, variant: number): void {
  const key = poleKey(s.kind, variant);
  if (s.kind === 'conc') {
    const g = new THREE.CylinderGeometry(s.r1, s.r0 + 0.01, s.H + 0.3, 16, 6, false);
    g.translate(0, (s.H + 0.3) / 2 - 0.3, 0);
    p.add(key, metreV(g, 10));
    // asphalt-patched collar where the pole was set
    p.add('concBase', new THREE.CylinderGeometry(s.r0 + 0.14, s.r0 + 0.17, 0.03, 16), 0, 0.012, 0);
    // hand-hole cover plate
    p.add('anchor', new THREE.BoxGeometry(0.09, 0.2, 0.02), 0, 0.75, s.r0 - 0.002);
  } else if (s.kind === 'galv') {
    const g = new THREE.CylinderGeometry(s.r1, s.r0, s.H, 8, 6, false).toNonIndexed();
    g.translate(0, s.H / 2, 0);
    g.computeVertexNormals();
    p.add(key, metreV(g, 7.6));
    // concrete footing just proud of the walk, square anchor plate, four nuts
    p.add('concBase', new THREE.CylinderGeometry(0.3, 0.32, 0.08, 16), 0, 0.03, 0);
    p.add('anchor', new THREE.BoxGeometry(0.4, 0.03, 0.4), 0, 0.085, 0, Math.PI / 8);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 8 + Math.PI / 4 + (k * Math.PI) / 2;
      const nx = Math.sin(a) * 0.19;
      const nz = Math.cos(a) * 0.19;
      p.add('anchor', new THREE.CylinderGeometry(0.022, 0.022, 0.05, 6), nx, 0.12, nz);
      p.add('anchor', new THREE.CylinderGeometry(0.011, 0.011, 0.04, 6), nx, 0.16, nz);
    }
    // top cap
    p.add(key, new THREE.CylinderGeometry(s.r1 * 0.6, s.r1, 0.04, 8), 0, s.H + 0.02, 0);
  } else {
    const g = new THREE.CylinderGeometry(s.r1, s.r0, s.H, 16, 4, true);
    g.translate(0, s.H / 2, 0);
    p.add(key, g);
    // fluted cast base cover + ring collar
    const flute = new THREE.CylinderGeometry(0.2, 0.24, 0.9, 16, 1, false).toNonIndexed();
    flute.computeVertexNormals();
    flute.translate(0, 0.45, 0);
    p.add(key, flute);
    p.add(key, lathe([[0.25, 0], [0.27, 0.04], [0.25, 0.1], [0.2, 0.12]], 20));
    p.add(key, lathe([[0.2, 0], [0.21, 0.03], [0.15, 0.1], [s.r0 + 0.005, 0.16]], 20), 0, 0.9, 0);
    p.add(key, new THREE.CylinderGeometry(s.r1 * 0.7, s.r1, 0.05, 16), 0, s.H + 0.025, 0);
  }
}

/** Weathered wooden hydro pole shaft (round, slightly irregular), origin at the ground. */
export function woodShaft(p: Parts, H: number, key = 'hydroWood', r0 = 0.17, r1 = 0.12): void {
  const g = new THREE.CylinderGeometry(r1, r0, H, 12, 8, false);
  // slight bow + ovality so it does not read as a CAD cylinder
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) + H / 2;
    const t = y / H;
    pos.setX(i, pos.getX(i) * 1.04 + Math.sin(t * Math.PI) * 0.04);
    pos.setZ(i, pos.getZ(i) * 0.97);
  }
  g.computeVertexNormals();
  g.translate(0, H / 2, 0);
  p.add(key, metreV(g, 13));
  // weathered top: slanted cut / cap
  p.add('crossarm', new THREE.CylinderGeometry(r1 * 0.95, r1, 0.06, 12), 0, H + 0.03, 0);
}
