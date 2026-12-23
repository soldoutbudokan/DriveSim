/**
 * Street lighting hardware shared by the furniture and signal builders:
 * the grey aluminium cobra head (high-pressure-sodium drop lens, or the flat
 * 3000 K LED retrofit), tapered davit arms, the residential acorn post-top
 * lantern on a fluted black pole, and night light pools — additive
 * elliptical decals laid flat on the road and, past the curb line, on the
 * sidewalk, so a pool never floats above one surface or sinks under the other.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { normalizeAttrs } from '../batch';
import { makeCanvas, colorTex } from './canvasKit';
import { Parts, lathe } from './shapes';

export type LampKind = 'hps' | 'led';

/** Light colours for the night pools (sRGB hex). */
export const POOL_COLOR: Record<LampKind | 'mh', number> = { hps: 0xffa24e, led: 0xffdcb0, mh: 0xe9ecdc };

/** Taper a TubeGeometry's radius from r0 (start) to r1 (end). */
export function taperTube(curve: THREE.Curve<THREE.Vector3>, segs: number, r0: number, r1: number, radial = 8): THREE.BufferGeometry {
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, c);
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Cobra head in local space: slip-fitter at the origin, body running along
 * +Z (away from the pole), lens facing down. `kind` picks the classic HPS
 * drop-lens head or the flatter LED retrofit.
 */
export function cobraHead(p: Parts, kind: LampKind): void {
  if (kind === 'hps') {
    // upper shell: tapered half-ellipsoid, wider at the front
    const shell = new THREE.SphereGeometry(0.5, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const pos = shell.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const taper = 0.62 + 0.38 * (z + 0.5);
      pos.setXYZ(i, x * 0.34 * taper, y * 0.15, z * 0.76);
    }
    shell.computeVertexNormals();
    p.add('cobra', shell, 0, 0.0, 0.44);
    // ring frame under the shell
    const frame = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, true);
    const fp = frame.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i);
      const y = fp.getY(i);
      const z = fp.getZ(i);
      const taper = 0.62 + 0.38 * (z + 0.5);
      fp.setXYZ(i, x * 0.34 * taper, y * 0.035 - 0.017, z * 0.76);
    }
    frame.computeVertexNormals();
    p.add('cobra', frame, 0, 0, 0.44);
    // sagging prismatic drop lens (lit at night)
    const lens = new THREE.SphereGeometry(0.5, 18, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    const lp = lens.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < lp.count; i++) {
      const x = lp.getX(i);
      const y = lp.getY(i);
      const z = lp.getZ(i);
      const taper = 0.6 + 0.38 * (z + 0.5);
      lp.setXYZ(i, x * 0.3 * taper, y * 0.09, z * 0.62);
    }
    lens.computeVertexNormals();
    p.add('lampHPS', lens, 0, -0.03, 0.5);
    // slip fitter / neck onto the arm
    p.add('cobra', new THREE.CylinderGeometry(0.05, 0.06, 0.2, 10), 0, 0.01, 0.06, 0, Math.PI / 2);
    // photocell on top
    p.add('cobra', new THREE.CylinderGeometry(0.035, 0.035, 0.05, 10), 0, 0.085, 0.3);
  } else {
    // LED retrofit: flat, angular die-cast body with a flat lens panel
    const body = new THREE.BoxGeometry(1, 1, 1);
    const pos = body.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const taper = 0.7 + 0.3 * (z + 0.5);
      pos.setXYZ(i, x * 0.3 * taper, y * 0.08 + (y > 0 ? 0.015 * (0.5 - Math.abs(z)) : 0), z * 0.66);
    }
    body.computeVertexNormals();
    p.add('cobraLED', body, 0, 0.0, 0.42);
    p.add('lampLED', new THREE.BoxGeometry(0.22, 0.012, 0.42), 0, -0.046, 0.48);
    p.add('cobraLED', new THREE.CylinderGeometry(0.05, 0.055, 0.16, 10), 0, 0, 0.06, 0, Math.PI / 2);
    p.add('cobraLED', new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10), 0, 0.065, 0.24);
  }
}

/**
 * Tapered davit arm from a pole top: starts on the pole axis at (0, y0, 0),
 * rises and sweeps out along +Z to the slip-fitter at (0, y0 + rise, reach).
 */
export function davitArm(p: Parts, key: string, y0: number, reach: number, rise = 0.55, r0 = 0.065, r1 = 0.035): THREE.Vector3 {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, y0 - 0.5, 0),
    new THREE.Vector3(0, y0, 0.04),
    new THREE.Vector3(0, y0 + rise * 0.75, reach * 0.35),
    new THREE.Vector3(0, y0 + rise, reach),
  ], false, 'centripetal');
  p.add(key, taperTube(curve, 14, r0, r1, 8));
  return new THREE.Vector3(0, y0 + rise, reach);
}

/** Residential acorn lantern on a fluted black pole (local origin at the base). */
export function acornLantern(p: Parts, H = 4.3): number {
  // cast base, fluted shaft (12-sided prism reads as flutes), collar
  p.add('acornPole', lathe([[0.2, 0], [0.2, 0.08], [0.15, 0.14], [0.13, 0.5], [0.1, 0.58], [0.09, 0.62]], 16));
  const shaft = new THREE.CylinderGeometry(0.055, 0.08, H - 0.9, 12, 1, true).toNonIndexed();
  shaft.computeVertexNormals();
  p.add('acornPole', shaft, 0, 0.62 + (H - 0.9) / 2, 0);
  p.add('acornPole', lathe([[0.06, 0], [0.12, 0.08], [0.14, 0.16], [0.1, 0.22], [0.1, 0.28]], 16), 0, H - 0.28, 0);
  // acorn globe (lit, metal-halide white)
  // prismatic acrylic globe; most residential acorns still run sodium lamps (warm glow)
  p.add('lampAcorn', lathe([[0.08, 0], [0.16, 0.06], [0.215, 0.2], [0.22, 0.32], [0.18, 0.47], [0.11, 0.58], [0.04, 0.64]], 18), 0, H, 0);
  // crown + finial
  p.add('acornPole', lathe([[0.07, 0], [0.09, 0.03], [0.06, 0.08], [0.02, 0.2], [0.005, 0.24]], 12), 0, H + 0.6, 0);
  return H + 0.3;
}

/* ------------------------------------------------------------------ */
/* light pools                                                         */
/* ------------------------------------------------------------------ */

export interface Pool {
  x: number;
  z: number;
  /** Street direction (unit) the ellipse elongates along. */
  dx: number;
  dz: number;
  /** Half-length along the street and half-width across it. */
  ra: number;
  rb: number;
  yRoad: number;
  /** Optional curb line: a point on it, the unit normal pointing onto the walk, and the walk height. */
  curb?: { px: number; pz: number; nx: number; nz: number; yWalk: number };
  /**
   * Optional corner: the walk is where ALL these half-planes hold (a point
   * on each curb line + unit normal toward the walk), e.g. the two curbs of
   * an intersection corner. Takes precedence over `curb`.
   */
  corner?: { curbs: Array<{ px: number; pz: number; nx: number; nz: number }>; yWalk: number };
  color: number;
  strength?: number;
}

let poolTex: THREE.CanvasTexture | null = null;
function poolTexture(): THREE.CanvasTexture {
  if (poolTex) return poolTex;
  const [c, g] = makeCanvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.78)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.32)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  poolTex = colorTex(c, false, 4);
  return poolTex;
}

let poolMat: THREE.MeshBasicMaterial | null = null;
/** Shared additive pool material; opacity is the night factor (driven by streetNight). */
export function poolMaterial(): THREE.MeshBasicMaterial {
  if (poolMat) return poolMat;
  poolMat = new THREE.MeshBasicMaterial({
    map: poolTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  poolMat.name = 'lightPools';
  return poolMat;
}

interface PV {
  x: number;
  z: number;
  u: number;
  v: number;
}

/** The pool's full rectangle as a world-space polygon with texture coordinates. */
function poolRect(p: Pool): PV[] {
  const bx = -p.dz;
  const bz = p.dx;
  const c = (a: number, b: number): PV => ({ x: p.x + p.dx * a + bx * b, z: p.z + p.dz * a + bz * b, u: a / (2 * p.ra) + 0.5, v: b / (2 * p.rb) + 0.5 });
  return [c(-p.ra, -p.rb), c(p.ra, -p.rb), c(p.ra, p.rb), c(-p.ra, p.rb)];
}

/** Clip a convex polygon to the half-plane sign·(n·(q - c)) >= 0 (Sutherland–Hodgman). */
function clipHalf(poly: PV[], c: { px: number; pz: number; nx: number; nz: number }, sign: 1 | -1): PV[] {
  const d = (q: PV): number => sign * ((q.x - c.px) * c.nx + (q.z - c.pz) * c.nz);
  const out: PV[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = d(a);
    const db = d(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t });
    }
  }
  return out;
}

/** Fan-triangulate a convex polygon at height y, wound to face up. */
function polyGeo(poly: PV[], y: number, col: THREE.Color): THREE.BufferGeometry | null {
  if (poly.length < 3) return null;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.z - b.x * a.z;
  }
  if (Math.abs(area) < 1e-4) return null;
  // counter-clockwise seen from above (+Y) means negative area in x/z
  const pts = area > 0 ? poly.slice().reverse() : poly;
  const pos: number[] = [];
  const uv: number[] = [];
  for (let i = 1; i + 1 < pts.length; i++) {
    for (const q of [pts[0], pts[i], pts[i + 1]]) {
      pos.push(q.x, y, q.z);
      uv.push(q.u, q.v);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const n = pos.length / 3;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cols.set([col.r, col.g, col.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** Road height lift: above every road marking layer (~0.035 m). */
const ROAD_LIFT = 0.024;
/** Sidewalk lift: above the slab and its joints. */
const WALK_LIFT = 0.008;

/** One merged additive mesh for a list of pools (null if empty). */
export function buildPoolMesh(pools: Pool[]): THREE.Mesh | null {
  if (!pools.length) return null;
  const geos: THREE.BufferGeometry[] = [];
  const col = new THREE.Color();
  const push = (g: THREE.BufferGeometry | null): void => {
    if (g) geos.push(g);
  };
  for (const p of pools) {
    col.setHex(p.color).multiplyScalar(p.strength ?? 1);
    const rect = poolRect(p);
    const curbs = p.corner?.curbs ?? (p.curb ? [p.curb] : []);
    const yWalk = p.corner?.yWalk ?? p.curb?.yWalk ?? p.yRoad;
    if (!curbs.length) {
      push(polyGeo(rect, p.yRoad + ROAD_LIFT, col));
      continue;
    }
    // walk = inside every curb half-plane; road = the rest, as disjoint pieces
    let inside = rect;
    for (const c of curbs) {
      push(polyGeo(clipHalf(inside, c, -1), p.yRoad + ROAD_LIFT, col));
      inside = clipHalf(inside, c, 1);
      if (inside.length < 3) break;
    }
    push(polyGeo(inside, yWalk + WALK_LIFT, col));
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos.map((g) => {
    const n = normalizeAttrs(g.clone());
    n.setAttribute('color', g.getAttribute('color'));
    return n;
  }), false);
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, poolMaterial());
  mesh.name = 'lightPools';
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return mesh;
}
