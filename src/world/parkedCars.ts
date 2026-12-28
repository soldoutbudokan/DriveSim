/**
 * Cars parked along the curbs and in the lots. Same bodies as the traffic
 * (passenger.ts), drawn instanced: every design has two detailed levels
 * plus a ~400-triangle silhouette for the far end of the street, with paint
 * colour, finish and licence plate varying per instance. Instances are
 * re-bucketed into levels only after the viewer has moved a few metres.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, polylineAt } from '../core/math';
import type { CollisionWorld } from '../physics/collision';
import type { EdgeRT, RoadNetwork } from './network';
import { LANE_W, PARK_W } from './network';
import { PARKING_BAYS, PXO, STREETCAR_STOPS } from './map';
import { canvas } from './materials';
import { passengerGeos } from '../vehicle/passenger';
import { wheelGeometry } from '../vehicle/wheels';
import { cellUV, detailMaterial, glassMaterial, lampMaterial, carPaint, ontarioPlate, ontarioSerial } from '../vehicle/carMaterials';
import { gapTexture } from '../vehicle/panelGaps';
import { lampAtlas } from '../vehicle/lampArt';
import { CROSSOVER, HATCH, MINIVAN, PICKUP, SEDAN, SUV, type Design } from '../vehicle/designs';

const KINDS: Array<[Design, number]> = [
  [CROSSOVER, 26],
  [SUV, 22],
  [SEDAN, 24],
  [HATCH, 14],
  [MINIVAN, 7],
  [PICKUP, 7],
];

/** [colour, metallic flake 0..1, weight] — the GTA fleet is ~80 % achromatic. */
const PAINTS: Array<[number, number, number]> = [
  [0xeceeef, 0, 20],
  [0xe6e4dc, 0.2, 5],
  [0x141518, 0, 14],
  [0x1b1d21, 0.5, 8],
  [0x4a4d52, 0.5, 13],
  [0x858a8c, 0, 6],
  [0xb6b9bd, 0.5, 12],
  [0x1e3354, 0.5, 5],
  [0x2f5d8c, 0.5, 4],
  [0x8e1420, 0.4, 5],
  [0x2f3e35, 0.5, 2],
  [0x6b5a48, 0.5, 2],
];

const NEAR = 34;
const MID = 85;
const FAR = 620;
const PLATES = 16;

export interface ParkedSpot {
  x: number;
  y?: number;
  z: number;
  heading: number;
}

interface Car {
  m: THREE.Matrix4;
  x: number;
  z: number;
  color: THREE.Color;
  flake: number;
  plate: number;
}

function pickW<T>(rng: () => number, list: T[], w: (t: T) => number): T {
  let r = rng() * list.reduce((a, t) => a + w(t), 0);
  for (const t of list) if ((r -= w(t)) <= 0) return t;
  return list[list.length - 1];
}

/* ---------------- silhouette level ---------------- */

/** Low-poly loft of the design's own hard lines; one draw, vertex colours, paint marked white. */
function silhouette(d: Design): THREE.BufferGeometry {
  const s = d.shell;
  const pos: number[] = [];
  const col: number[] = [];
  const paintMask: number[] = [];
  const BODY = [1, 1, 1, 1];
  const GLASS = [0.012, 0.016, 0.02, 0];
  const BLACK = [0.012, 0.012, 0.013, 0];
  const tri = (a: number[], b: number[], c: number[], k: number[]): void => {
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      col.push(k[0], k[1], k[2]);
      paintMask.push(k[3]);
    }
  };
  const quad = (a: number[], b: number[], c: number[], e: number[], k: number[]): void => {
    tri(a, b, c, k);
    tri(a, c, e, k);
  };
  const zs = new Set<number>([s.L / 2 - 0.01, s.L / 2 - 0.12, s.L / 2 - 0.4, -s.L / 2 + 0.01, -s.L / 2 + 0.12, -s.L / 2 + 0.35, ...s.windshield, ...s.backlight, ...s.dlo]);
  for (let z = -s.L / 2 + 0.7; z < s.L / 2 - 0.6; z += 0.55) zs.add(z);
  const st = [...zs].sort((a, b) => a - b).filter((z, i, a) => i === 0 || z - a[i - 1] > 0.03);
  const ring = (z: number): number[][] => {
    const end = Math.max(0, Math.abs(z) - (s.L / 2 - 0.45)) / 0.45;
    const hw = s.hw.at(z) - 0.2 * end * end;
    const top = s.top.at(z);
    const belt = Math.min(s.belt.at(z), top - 0.004);
    const rail = Math.min(Math.max(s.rail.at(z), belt + 0.002), top - 0.002);
    const cab = rail > belt + 0.03;
    const sill = Math.min(s.sill.at(z), belt - 0.05);
    return [
      [hw - 0.05, sill, z],
      [hw, Math.min(Math.max(s.bulge.at(z), sill + 0.02), belt - 0.01), z],
      [hw - s.beltIn.at(z), belt, z],
      [hw - (cab ? s.railIn.at(z) : s.beltIn.at(z) + 0.02), rail, z],
      [Math.max(0.05, hw - s.edgeIn.at(z)), Math.max(rail, top - s.edgeDrop.at(z)), z],
      [0, top, z],
    ];
  };
  const inR = (z: number, r: [number, number]): boolean => z > Math.min(...r) + 0.01 && z < Math.max(...r) - 0.01;
  const flip = (p: number[]): number[] => [-p[0], p[1], p[2]];
  for (let i = 0; i + 1 < st.length; i++) {
    const A = ring(st[i]);
    const B = ring(st[i + 1]);
    const zm = (st[i] + st[i + 1]) / 2;
    for (let j = 0; j < 5; j++) {
      let k = BODY;
      if (j === 0 && s.cladding) k = BLACK;
      if (j === 2 && inR(zm, s.dlo)) k = GLASS;
      if (j >= 3 && (inR(zm, s.windshield) || inR(zm, s.backlight))) k = GLASS;
      quad(A[j], A[j + 1], B[j + 1], B[j], k);
      quad(flip(B[j]), flip(B[j + 1]), flip(A[j + 1]), flip(A[j]), k);
    }
  }
  // end caps with lamps
  for (const e of [1, -1]) {
    const z = e * (s.L / 2 - 0.005);
    const R = ring(z * 0.998);
    const w = R[1][0];
    const y0 = R[0][1];
    const y1 = R[5][1];
    const q = (x0: number, yy0: number, x1: number, yy1: number, dz: number, k: number[]): void => {
      const a = [x0, yy0, z + e * dz];
      const b = [x1, yy0, z + e * dz];
      const c = [x1, yy1, z + e * dz];
      const f = [x0, yy1, z + e * dz];
      if (e > 0) quad(a, b, c, f, k);
      else quad(b, a, f, c, k);
    };
    q(-w, y0, w, y1, 0, BODY);
    q(-w * 0.6, y0, w * 0.6, y0 + (y1 - y0) * 0.45, 0.006, BLACK);
    q(-0.16, y0 + 0.2, 0.16, y0 + 0.3, 0.012, [0.7, 0.7, 0.68, 0]);
    const lampK = e > 0 ? [0.55, 0.57, 0.6, 0] : [0.3, 0.012, 0.012, 0];
    for (const sx of [1, -1]) {
      const xa = sx * w * 0.62;
      const xb = sx * w * 0.98;
      q(Math.min(xa, xb), y1 - 0.13, Math.max(xa, xb), y1 - 0.02, 0.008, lampK);
    }
  }
  // wheels: dark discs with a pale rim, standing just proud of the body side
  const { R: wr, rim } = d.dress.wheel;
  for (const az of d.dress.axles)
    for (const sx of [1, -1]) {
      const x = sx * (s.hw.at(az) + 0.004);
      const disc = (r: number, xx: number, k: number[]): void => {
        for (let n = 0; n < 12; n++) {
          const a0 = (n / 12) * Math.PI * 2;
          const a1 = ((n + 1) / 12) * Math.PI * 2;
          const p0 = [xx, wr + Math.sin(a0) * r, az + Math.cos(a0) * r];
          const p1 = [xx, wr + Math.sin(a1) * r, az + Math.cos(a1) * r];
          if (sx > 0) tri([xx, wr, az], p1, p0, k);
          else tri([xx, wr, az], p0, p1, k);
        }
      };
      disc(wr + 0.03, x, BLACK);
      disc(rim * 0.92, x + sx * 0.004, [0.24, 0.245, 0.25, 0]);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBase', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPaint', new THREE.Float32BufferAttribute(paintMask, 1));
  g.computeVertexNormals();
  return g;
}

function silhouetteMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22, metalness: 0.1, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aBase;\nattribute float aPaint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\n  vColor.rgb = mix( aBase, instanceColor.rgb, aPaint );\n#endif');
  };
  m.customProgramCacheKey = () => 'parked-silhouette';
  return m;
}

/* ---------------- materials with per-instance variation ---------------- */

function parkedPaint(d: Design): THREE.MeshPhysicalMaterial {
  const m = carPaint(0xffffff, 'metallic', gapTexture(d)).clone();
  m.metalness = 1;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aVar;\nvarying float vFlake;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlake = aVar.x;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFlake;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFlake;');
  };
  m.customProgramCacheKey = () => 'parked-paint';
  return m;
}

function plateMaterial(rng: () => number): THREE.MeshStandardMaterial {
  const [c, g] = canvas(256, 128 * PLATES);
  for (let i = 0; i < PLATES; i++) g.drawImage(ontarioPlate(ontarioSerial(rng)).image as CanvasImageSource, 0, i * 128, 256, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.42 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aVar;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.y = ( vMapUv.y + aVar.y ) / ${PLATES.toFixed(1)};`);
  };
  m.customProgramCacheKey = () => 'parked-plate';
  return m;
}

/* ---------------- the system ---------------- */

interface Level {
  meshes: THREE.InstancedMesh[];
  vary: THREE.InstancedBufferAttribute;
  color: THREE.InstancedBufferAttribute;
  matrix: THREE.InstancedBufferAttribute;
  n: number;
}

export class ParkedCars {
  readonly group = new THREE.Group();
  count = 0;
  private fleets: Array<{ cars: Car[]; levels: Level[] }> = [];
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(spots: ParkedSpot[], collision: CollisionWorld, seed = 4242) {
    const rng = mulberry32(seed);
    this.group.name = 'parked-cars';
    this.count = spots.length;
    const byKind = new Map<Design, Car[]>(KINDS.map(([d]) => [d, []]));
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    for (const s of spots) {
      const [d] = pickW(rng, KINDS, (k) => k[1]);
      const p = pickW(rng, PAINTS, (k) => k[2]);
      const heading = s.heading + (rng() - 0.5) * 0.035;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(s.x, s.y ?? 0, s.z), q.setFromAxisAngle(up, heading), one);
      byKind.get(d)!.push({ m, x: s.x, z: s.z, color: new THREE.Color(p[0]), flake: p[1], plate: Math.floor(rng() * PLATES) });
      collision.addOBB({ x: s.x, z: s.z, heading, halfW: d.shell.W / 2, halfL: d.shell.L / 2, tag: 'parkedCar' });
    }
    const plate = plateMaterial(rng);
    const far = silhouetteMaterial();
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, alphaMap: footprintTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (const [d, cars] of byKind) {
      if (!cars.length) continue;
      const paint = parkedPaint(d);
      const atlas = lampAtlas(d.name, d.dress.headlamp, d.dress.taillamp);
      const lamp = lampMaterial(atlas.map, atlas.mask).mat;
      const foot = flat.clone().scale(d.shell.W + 0.7, 1, d.shell.L + 0.7).translate(0, 0.014, 0);
      const near = this.detailed(d, 'lod0');
      const mid = this.detailed(d, 'lod1');
      const build = (g: ReturnType<ParkedCars['detailed']>, withPlate: boolean): Array<[THREE.BufferGeometry, THREE.Material, boolean]> => [
        [g.paint, paint, true],
        [g.detail, detailMaterial(), true],
        [g.lamp, lamp, false],
        ...(withPlate ? ([[g.plate, plate, false]] as Array<[THREE.BufferGeometry, THREE.Material, boolean]>) : []),
        [g.glass, glassMaterial(), false],
        [foot, shadowMat, false],
      ];
      const levels = [
        this.level(cars.length, build(near, true), far),
        this.level(cars.length, build(mid, true), far),
        this.level(cars.length, [[silhouette(d), far, true], [foot, shadowMat, false]], far),
      ];
      this.fleets.push({ cars, levels });
    }
  }

  private detailed(d: Design, res: 'lod0' | 'lod1'): { paint: THREE.BufferGeometry; glass: THREE.BufferGeometry; detail: THREE.BufferGeometry; lamp: THREE.BufferGeometry; plate: THREE.BufferGeometry } {
    const g = passengerGeos(d, res);
    const parts = [strip(g.detail)];
    const w = strip(wheelGeometry(d.dress.wheel, res, 'silver').wheel);
    for (const z of d.dress.axles)
      for (const s of [1, -1]) {
        const c = w.clone();
        c.applyMatrix4(new THREE.Matrix4().makeRotationY(s > 0 ? 0 : Math.PI).setPosition(s * d.dress.track, d.dress.wheel.R, z));
        parts.push(c);
      }
    if (g.steering) {
      const c = strip(g.steering.geo);
      c.applyMatrix4(new THREE.Matrix4().makeRotationX(g.steering.tilt).setPosition(g.steering.pos));
      parts.push(c);
    }
    // the wheel wells need a floor so daylight does not show under the body
    const floor = new THREE.BoxGeometry(d.shell.W * 0.72, 0.05, d.shell.L * 0.86).toNonIndexed().translate(0, d.dress.wheel.R * 0.85, 0);
    const [u, v] = cellUV('under');
    const uv = floor.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
    parts.push(floor);
    return { paint: g.paint, glass: g.glass, lamp: g.lamp, plate: g.plate, detail: mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))! };
  }

  private level(cap: number, parts: Array<[THREE.BufferGeometry, THREE.Material, boolean]>, far: THREE.Material): Level {
    const vary = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
    const color = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    const matrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
    for (const a of [vary, color, matrix]) a.setUsage(THREE.DynamicDrawUsage);
    const meshes = parts.map(([geo, mat, cast]) => {
      const g = new THREE.BufferGeometry();
      g.index = geo.index;
      for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
      g.setAttribute('aVar', vary);
      const m = new THREE.InstancedMesh(g, mat, cap);
      m.instanceMatrix = matrix;
      if (mat.name.startsWith('paint') || mat === far) m.instanceColor = color;
      m.castShadow = cast;
      m.receiveShadow = !mat.transparent;
      m.frustumCulled = false;
      if (mat === glassMaterial()) m.renderOrder = 2;
      if (mat instanceof THREE.MeshBasicMaterial) m.renderOrder = 1;
      this.group.add(m);
      return m;
    });
    return { meshes, vary, color, matrix, n: 0 };
  }

  update(x: number, z: number): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) < 3) return;
    this.lastX = x;
    this.lastZ = z;
    for (const f of this.fleets) {
      for (const l of f.levels) l.n = 0;
      for (const c of f.cars) {
        const d = Math.hypot(c.x - x, c.z - z);
        if (d > FAR) continue;
        const l = f.levels[d < NEAR ? 0 : d < MID ? 1 : 2];
        const i = l.n++;
        c.m.toArray(l.matrix.array as Float32Array, i * 16);
        c.color.toArray(l.color.array as Float32Array, i * 3);
        l.vary.setXY(i, c.flake, c.plate);
      }
      for (const l of f.levels) {
        l.matrix.needsUpdate = l.color.needsUpdate = l.vary.needsUpdate = true;
        for (const m of l.meshes) {
          m.count = l.n;
          m.visible = l.n > 0;
        }
      }
    }
  }
}

function strip(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const c = new THREE.BufferGeometry();
  const src = g.index ? g.toNonIndexed() : g;
  for (const k of ['position', 'normal', 'uv']) c.setAttribute(k, src.getAttribute(k).clone());
  return c;
}

/** Soft contact darkening under the car (green = coverage). */
function footprintTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(64, 128);
  const img = g.createImageData(64, 128);
  for (let j = 0; j < 128; j++)
    for (let i = 0; i < 64; i++) {
      const x = Math.abs((i + 0.5) / 32 - 1);
      const z = Math.abs((j + 0.5) / 64 - 1);
      const f = (v: number, e: number): number => Math.min(1, Math.max(0, (1 - v) / e));
      const a = f(x, 0.3) * f(z, 0.16);
      const k = (j * 64 + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = a * a * (3 - 2 * a) * 255;
      img.data[k + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

/* ---------------- where they park ---------------- */

/** Curb-lane spots on every street with a parking lane, clear of corners, crossings and stops. */
export function curbSpots(net: RoadNetwork, seed = 99): ParkedSpot[] {
  const rng = mulberry32(seed);
  const out: ParkedSpot[] = [];
  for (const e of net.edges.values()) {
    for (const [has, side, lanes] of [
      [e.def.parkingF, -1, e.def.lanesF],
      [e.def.parkingB, 1, e.def.lanesB],
    ] as Array<[boolean | undefined, number, number]>) {
      if (!has || e.def.id === PARKING_BAYS.edgeId) continue;
      const lat = side * (lanes * (LANE_W[e.def.kind] ?? 3.5) + (e.def.bike ? 1.7 : 0) + PARK_W / 2 + 0.08);
      const busy = e.def.kind === 'city' ? 0.8 : 0.72;
      let run = rng() < busy;
      for (let s = 27; s < e.len - 27; s += 6.5) {
        if (rng() < 0.3) run = rng() < busy;
        if (!run || blocked(e, s, side)) continue;
        const p = polylineAt(e.center, s + 3.25 + (rng() - 0.5) * 0.7);
        const l = lat + (rng() - 0.5) * 0.16;
        const h = Math.atan2(p.dir.x, p.dir.z) + (side > 0 ? Math.PI : 0);
        out.push({ x: p.point.x + p.dir.z * l, z: p.point.z - p.dir.x * l, y: e.elev(s + 3.25), heading: h });
      }
    }
  }
  return out;
}

function blocked(e: EdgeRT, s: number, side: number): boolean {
  if (e.def.id === PXO.edgeId && Math.abs(s + 3 - PXO.s) < 16) return true;
  for (const st of STREETCAR_STOPS) {
    if (st.edgeId !== e.def.id) continue;
    const at = side < 0 ? st.s : e.len - st.s;
    if (Math.abs(s + 3 - at) < 21) return true;
  }
  return false;
}
