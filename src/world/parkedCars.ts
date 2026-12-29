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
import { SHADOW_LAYER } from '../render/sunShadows';
import { bakedCar, bakedCarMaterial } from '../vehicle/bakedCar';
import { passengerGeos } from '../vehicle/passenger';
import { wheelGeometry } from '../vehicle/wheels';
import { cellUV, detailMaterial, glassMaterial, lampMaterial, carPaint, roadFilm, ontarioPlate, ontarioSerial } from '../vehicle/carMaterials';
import { gapTexture } from '../vehicle/panelGaps';
import { lampAtlas } from '../vehicle/lampArt';
import { silhouette, silhouetteMaterial } from '../vehicle/silhouette';
import { CROSSOVER, HATCH, MINIVAN, PICKUP, SEDAN, SUV, type Design } from '../vehicle/designs';

const KINDS: Array<[Design, number]> = [
  [CROSSOVER, 21],
  [SUV, 16],
  [SEDAN, 26],
  [HATCH, 18],
  [MINIVAN, 9],
  [PICKUP, 10],
];

/** [colour, metallic flake 0..1, weight] — the GTA fleet is ~80 % achromatic. */
const PAINTS: Array<[number, number, number]> = [
  [0xdfe1e2, 0, 14],
  [0xe6e4dc, 0.2, 5],
  [0x141518, 0, 14],
  [0x1b1d21, 0.5, 8],
  [0x4a4d52, 0.5, 13],
  [0x858a8c, 0, 6],
  [0xb6b9bd, 0.5, 12],
  [0x1e3354, 0.5, 8],
  [0x2f5d8c, 0.5, 4],
  [0x7c1822, 0.4, 7],
  [0x2f3e35, 0.5, 2],
  [0x6b5a48, 0.5, 2],
];

const NEAR = 24;
const MID = 80;
const FAR = 620;
const PLATES = 16;
/** Stand-in for casters that only the shadow maps draw (see SHADOW_LAYER). */
const SHADOW_ONLY = new THREE.MeshBasicMaterial();

const FOOT = new THREE.Matrix4();

export interface ParkedSpot {
  x: number;
  y?: number;
  z: number;
  heading: number;
}

export interface Car {
  /** Body length, m. */
  len: number;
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

/* ---------------- materials with per-instance variation ---------------- */

function parkedPaint(d: Design): THREE.MeshPhysicalMaterial {
  const m = carPaint(0xffffff, 'metallic', gapTexture(d)).clone();
  m.metalness = 1;
  m.onBeforeCompile = (sh) => {
    roadFilm(sh, true);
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
  /** Every car in the order of the spots given. */
  readonly all: Car[] = [];
  private fleets: Array<{ cars: Car[]; levels: Level[]; foot: THREE.Matrix4 }> = [];
  private readonly feet: THREE.InstancedMesh;
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(spots: ParkedSpot[], collision: CollisionWorld | null, seed = 4242) {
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
      const car: Car = { len: d.shell.L, m, x: s.x, z: s.z, color: new THREE.Color(p[0]), flake: p[1], plate: Math.floor(rng() * PLATES) };
      byKind.get(d)!.push(car);
      this.all.push(car);
      collision?.addOBB({ x: s.x, z: s.z, heading, halfW: d.shell.W / 2, halfL: d.shell.L / 2, tag: 'parkedCar' });
    }
    const plate = plateMaterial(rng);
    const far = silhouetteMaterial();
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, alphaMap: footprintTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    // contact shadows for every car in one draw: unit footprints scaled per design
    this.feet = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.014, 0), shadowMat, spots.length);
    this.feet.frustumCulled = false;
    this.feet.renderOrder = 1;
    this.feet.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.feet);
    for (const [d, cars] of byKind) {
      if (!cars.length) continue;
      const paint = parkedPaint(d);
      const atlas = lampAtlas(d.name, d.dress.headlamp, d.dress.taillamp);
      const lamp = lampMaterial(atlas.map, atlas.mask).mat;
      const near = this.detailed(d, 'lod0');
      const build = (g: ReturnType<ParkedCars['detailed']>, withPlate: boolean): Array<[THREE.BufferGeometry, THREE.Material, boolean]> => [
        [g.paint, paint, false],
        [g.detail, detailMaterial(), false],
        // the ~400-triangle silhouette casts the shadow for the detailed body
        [silhouette(d), SHADOW_ONLY, true],
        [g.lamp, lamp, false],
        ...(withPlate ? ([[g.plate, plate, false]] as Array<[THREE.BufferGeometry, THREE.Material, boolean]>) : []),
        [g.glass, glassMaterial(), false],
      ];
      const levels = [
        this.level(cars.length, build(near, true), far),
        this.level(cars.length, [[bakedCar(d), bakedCarMaterial(), false], [silhouette(d), SHADOW_ONLY, true]], far),
        this.level(cars.length, [[silhouette(d), far, true]], far),
      ];
      this.fleets.push({ cars, levels, foot: new THREE.Matrix4().makeScale(d.shell.W + 0.7, 1, d.shell.L + 0.7) });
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
      if (mat.name.startsWith('paint') || mat.name === 'baked-car' || mat === far) m.instanceColor = color;
      if (mat === SHADOW_ONLY) m.layers.set(SHADOW_LAYER);
      m.castShadow = cast;
      m.receiveShadow = !mat.transparent && mat.colorWrite;
      m.frustumCulled = false;
      if (mat === glassMaterial()) m.renderOrder = 2;
      if (mat instanceof THREE.MeshBasicMaterial && mat.colorWrite) m.renderOrder = 1;
      this.group.add(m);
      return m;
    });
    return { meshes, vary, color, matrix, n: 0 };
  }

  update(x: number, z: number, moving = false): void {
    if (!moving && Math.hypot(x - this.lastX, z - this.lastZ) < 3) return;
    this.lastX = x;
    this.lastZ = z;
    let feet = 0;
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
        if (d < 260) FOOT.multiplyMatrices(c.m, f.foot).toArray(this.feet.instanceMatrix.array as Float32Array, feet++ * 16);
      }
      for (const l of f.levels) {
        l.matrix.needsUpdate = l.color.needsUpdate = l.vary.needsUpdate = true;
        for (const m of l.meshes) {
          m.count = l.n;
          m.visible = l.n > 0;
        }
      }
    }
    this.feet.count = feet;
    this.feet.instanceMatrix.needsUpdate = true;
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
