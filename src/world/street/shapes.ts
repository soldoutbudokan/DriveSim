/**
 * Geometry helpers for street hardware: a `Parts` collector that builds an
 * object in local space (+Z = the object's front, +Y up) and commits it to a
 * GeoBatch under a world transform; lathe and tapered-pole primitives with
 * sensible UVs; tubes along polylines (arms, bike frames, guy wires);
 * flat-shaded prisms for octagonal poles; and rounded boxes.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { GeoBatch } from '../batch';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

/** Object assembled in local coordinates, then placed in the world in one go. */
export class Parts {
  readonly list: Array<[string, THREE.BufferGeometry]> = [];

  /** Add `geo` (cloned) under material `key` with a local transform. */
  add(key: string, geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const g = geo.clone();
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    this.list.push([key, g]);
    return this;
  }

  /** Add with an explicit local matrix. */
  addM(key: string, geo: THREE.BufferGeometry, m: THREE.Matrix4): this {
    const g = geo.clone();
    g.applyMatrix4(m);
    this.list.push([key, g]);
    return this;
  }

  /** Append another Parts set under a local transform. */
  addParts(p: Parts, x = 0, y = 0, z = 0, ry = 0): this {
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(1, 1, 1));
    for (const [k, g] of p.list) {
      const gg = g.clone();
      gg.applyMatrix4(_m);
      this.list.push([k, gg]);
    }
    return this;
  }

  /** Place in the world: local +Z → heading (forward = (sin h, cos h)). */
  commit(batch: GeoBatch, x: number, y: number, z: number, heading: number): void {
    const M = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, heading, 0)), new THREE.Vector3(1, 1, 1));
    for (const [k, g] of this.list) batch.addM(k, g, M);
  }

  /** Place in the world, routing each material key to its own batch (e.g. lenses without shadows). */
  commitTo(route: (key: string) => GeoBatch, x: number, y: number, z: number, heading: number): void {
    const M = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, heading, 0)), new THREE.Vector3(1, 1, 1));
    for (const [k, g] of this.list) route(k).addM(k, g, M);
  }

  /** Total triangle count (for budgets / debugging). */
  triangles(): number {
    let n = 0;
    for (const [, g] of this.list) n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    return n;
  }
}

/** Matrix that maps local +Y to `dir`, positioned at `at` (for tubes / cylinders between points). */
export function alongY(at: THREE.Vector3, dir: THREE.Vector3): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return new THREE.Matrix4().compose(at, q, new THREE.Vector3(1, 1, 1));
}

/** Cylinder between two points. */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1 = r0, seg = 8): { geo: THREE.BufferGeometry; m: THREE.Matrix4 } {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  return { geo, m: alongY(mid, d) };
}

/** Add a rod between two local points to `p`. */
export function addRod(p: Parts, key: string, a: THREE.Vector3, b: THREE.Vector3, r0: number, r1 = r0, seg = 8): void {
  const { geo, m } = rod(a, b, r0, r1, seg);
  p.addM(key, geo, m);
}

/** Tube through points (polyline smoothed by a centripetal Catmull-Rom). */
export function tube(points: THREE.Vector3[], r: number, radial = 6, perSeg = 6, smooth = true): THREE.BufferGeometry {
  const curve: THREE.Curve<THREE.Vector3> = smooth && points.length > 2
    ? new THREE.CatmullRomCurve3(points, false, 'centripetal')
    : new THREE.CurvePath<THREE.Vector3>();
  if (!(curve instanceof THREE.CatmullRomCurve3)) {
    const cp = curve as THREE.CurvePath<THREE.Vector3>;
    for (let i = 1; i < points.length; i++) cp.add(new THREE.LineCurve3(points[i - 1], points[i]));
  }
  return new THREE.TubeGeometry(curve, Math.max(1, (points.length - 1) * perSeg), r, radial, false);
}

/** Lathe from (radius, height) pairs, bottom to top; u around, v along the profile. */
export function lathe(profile: Array<[number, number]>, seg = 16): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), seg);
}

/** Tapered round pole from y=0 to y=h (open-ended, u around / v up 0..1). */
export function pole(r0: number, r1: number, h: number, seg = 12): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 4, true);
  g.translate(0, h / 2, 0);
  return g;
}

/** Faceted (flat-shaded) prism pole, e.g. 8-sided tapered galvanized signal pole. */
export function prismPole(r0: number, r1: number, h: number, sides = 8): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, h, sides, 1, false).toNonIndexed();
  g.translate(0, h / 2, 0);
  g.computeVertexNormals();
  return g;
}

export function rbox(w: number, h: number, d: number, r: number, seg = 2): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
}

export function box(w: number, h: number, d: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d);
}

/** Torus in the XY plane (ring axis = Z). */
export function ring(R: number, r: number, radial = 6, tubular = 24, arc = Math.PI * 2): THREE.BufferGeometry {
  return new THREE.TorusGeometry(R, r, radial, tubular, arc);
}

/** Sagging cable as line-segment points (catenary-ish parabola), for LineSegments. */
export function sagPoints(a: THREE.Vector3, b: THREE.Vector3, sag: number, segs = 10): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  let prev = a.clone();
  for (let k = 1; k <= segs; k++) {
    const t = k / segs;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    p.y -= sag * 4 * t * (1 - t);
    out.push(prev, p);
    prev = p;
  }
  return out;
}

/** Extruded 2D outline (XY) to depth d along +Z, centred on z=0. */
export function extrude(pts: Array<[number, number]>, d: number, bevel = 0): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -d / 2);
  return g;
}
