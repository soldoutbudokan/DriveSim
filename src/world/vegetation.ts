/**
 * Vegetation: Toronto street trees, front-yard hedges and shrubs, and the
 * lawn ground.
 *
 * Trees are procedurally grown per species (see veg/species.ts — honey
 * locust, Norway and 'Crimson King' maple, silver maple, little-leaf
 * linden, Freeman maple, ginkgo, red oak, blue spruce): branch skeletons
 * with flared, bark-mapped trunks carrying leaf-spray cards drawn from a
 * botanical leaf atlas, crown self-occlusion, translucency, wind, and a
 * three-level LOD with seamless morphing. Species, size, health and
 * early-October colour are picked per placement context following the
 * City's street-tree inventory, so a block never reads as clones.
 */

import * as THREE from 'three';
import { mulberry32, nearestOnPolyline } from '../core/math';
import type { CollisionWorld } from '../physics/collision';
import type { EdgeKind, RoadNetwork } from './network';
import { canvas, tex } from './materials';
import { lawnMaterial, type GroundMode } from './veg/lawn';
import { TreeField } from './veg/field';
import { matureHeight, pickAutumn, pickHeight, pickSpecies, SIZE_CLASSES, sizeClassFor, SPECIES, type SpeciesId, type TreeContext } from './veg/species';

export type { SpeciesId, TreeContext } from './veg/species';
export { setVegetationWind } from './veg/foliage';
export { TreeField } from './veg/field';
export { lawnMaterial, LAWN_TILE, type GroundMode, type LawnOpts } from './veg/lawn';

/**
 * Legacy kinds: 'maple' = any broadleaf street tree, species picked from the
 * context mix; 'oak' = red oak; 'spruce' = Colorado blue spruce. Or name a
 * species directly.
 */
export type TreeKind = 'maple' | 'oak' | 'spruce' | SpeciesId;

export interface TreeSpot {
  x: number;
  z: number;
  kind?: TreeKind;
  /** Legacy size multiplier on the species' mature height for its context. */
  scale?: number;
  /** Placement context: drives species mix, size and health. Default 'residential'. */
  context?: TreeContext;
  /** Explicit height in metres (overrides scale). */
  height?: number;
  /** 0..1 foliage health multiplier (1 = full crown). */
  health?: number;
  /** 0..1 share of leaves already turned (default: species/season pick). */
  autumn?: number;
  /** Ground height (m). */
  y?: number;
}

const BROADLEAF_EXCLUDE: SpeciesId[] = ['blueSpruce'];

function speciesFor(s: TreeSpot, ctx: TreeContext, rng: () => number): SpeciesId {
  const k = s.kind;
  if (k === 'oak') return 'redOak';
  if (k === 'spruce') return 'blueSpruce';
  if (k && k !== 'maple') return k;
  for (let i = 0; i < 8; i++) {
    const id = pickSpecies(ctx, rng);
    if (!BROADLEAF_EXCLUDE.includes(id)) return id;
  }
  return 'norwayMaple';
}

/**
 * Plant trees. Returns the TreeField (an Object3D already added to `group`)
 * whose LODs update automatically per camera.
 */
export function buildTrees(spots: TreeSpot[], group: THREE.Group, collision: CollisionWorld, rng: () => number): TreeField {
  const t0 = performance.now();
  const field = new TreeField();
  for (const s of spots) {
    const ctx = s.context ?? 'residential';
    const id = speciesFor(s, ctx, rng);
    const def = SPECIES[id];
    let h: number;
    if (s.height !== undefined) h = s.height;
    else if (s.scale !== undefined) h = matureHeight(id, ctx) * s.scale * (0.88 + rng() * 0.24);
    else h = pickHeight(id, ctx, rng);
    h = Math.max(3, h);
    const sc = sizeClassFor(h);
    const variant = Math.floor(rng() * 3);
    const pick = pickAutumn(def, rng);
    const autumn = s.autumn ?? pick;
    // downtown pit trees are often thin; honey locusts are already dropping
    let density = def.density * (s.health ?? 1);
    if (ctx === 'downtown') density *= rng() < 0.15 ? 0.5 + rng() * 0.2 : 0.78 + rng() * 0.22;
    else density *= rng() < 0.08 ? 0.6 + rng() * 0.2 : 0.88 + rng() * 0.12;
    if (id === 'honeyLocust') density *= 1 - autumn * 0.35;
    const lean = (ctx === 'downtown' ? 0.05 : 0.025) * rng();
    const scale = h / SIZE_CLASSES[sc];
    field.addTree(id, sc, variant, {
      x: s.x,
      y: s.y ?? 0,
      z: s.z,
      rotY: rng() * Math.PI * 2,
      scale,
      lean,
      leanDir: rng() * Math.PI * 2,
      tint: rng() * 2 - 1,
      autumn,
      density: Math.max(0.2, Math.min(1, density)),
      seed: rng(),
    });
    if (Math.abs(s.z) < 700) {
      const r = (0.012 + def.dbhPerM * 0.5) * h * 0.9;
      collision.addCircle({ x: s.x, z: s.z, r: Math.max(0.12, Math.min(0.6, r)), tag: 'tree' });
    }
  }
  field.finish();
  group.add(field);
  if (import.meta.env.DEV) {
    console.info(`[vegetation] ${spots.length} trees, ${field.stats().variants} variants, ${(performance.now() - t0).toFixed(0)} ms`);
    void field.ready.then(() => console.info(`[vegetation] all variants ready after ${(performance.now() - t0).toFixed(0)} ms`));
  }
  return field;
}

/**
 * Street trees for the trunk positions the streetscape dressing returns
 * (tree pits in the main-street furnishing zone, grass boulevards on
 * residential streets): tags each with its context from the nearest edge
 * kind — 'city' edges get downtown pit trees (honey locust / linden /
 * ginkgo mix, small, uneven, some thin or saplings), residential edges get
 * the big boulevard maples. Species, size and health are then picked by
 * buildTrees.
 */
export function streetTreeSpots(net: RoadNetwork, pits: ReadonlyArray<{ x: number; z: number; y?: number }>): TreeSpot[] {
  const out: TreeSpot[] = [];
  for (const p of pits) {
    let best: EdgeKind | null = null;
    let bestD = Infinity;
    for (const e of net.edgesNear(p.x, p.z)) {
      const n = nearestOnPolyline(e.center, p);
      if (n.dist < bestD) {
        bestD = n.dist;
        best = e.def.kind;
      }
    }
    out.push({ x: p.x, z: p.z, y: p.y, context: best === 'city' ? 'downtown' : 'residential' });
  }
  return out;
}

/**
 * Cheap trees for distant backdrops (hundreds to thousands): far-LOD
 * geometry only, no shadows, no collision.
 */
export function buildFarTrees(spots: TreeSpot[], group: THREE.Group, seed = 99): TreeField {
  const rng = mulberry32(seed);
  const field = new TreeField({ minLod: 2, castShadow: false });
  for (const s of spots) {
    const ctx = s.context ?? 'park';
    const id = speciesFor(s, ctx, rng);
    const def = SPECIES[id];
    const h = s.height ?? (s.scale !== undefined ? matureHeight(id, ctx) * s.scale : pickHeight(id, ctx, rng));
    const sc = sizeClassFor(Math.max(3, h));
    field.addTree(id, sc, Math.floor(rng() * 3), {
      x: s.x,
      y: s.y ?? 0,
      z: s.z,
      rotY: rng() * Math.PI * 2,
      scale: h / SIZE_CLASSES[sc],
      lean: 0.02 * rng(),
      leanDir: rng() * 6.28,
      tint: rng() * 2 - 1,
      autumn: pickAutumn(def, rng),
      density: def.density * (0.85 + rng() * 0.15),
      seed: rng(),
    });
  }
  field.finish();
  group.add(field);
  return field;
}

/* ------------------------------------------------------------------ */
/* hedges + bushes                                                     */
/* ------------------------------------------------------------------ */

let hedgeTex: THREE.CanvasTexture | null = null;
function hedgeTexture(): THREE.CanvasTexture {
  if (hedgeTex) return hedgeTex;
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#243f1c';
  g.fillRect(0, 0, 256, 256);
  const rng = mulberry32(77);
  for (let i = 0; i < 1400; i++) {
    const k = rng();
    g.fillStyle = `rgb(${40 + k * 50},${80 + k * 70},${28 + k * 22})`;
    g.save();
    g.translate(rng() * 256, rng() * 256);
    g.rotate(rng() * Math.PI);
    g.beginPath();
    g.ellipse(0, 0, 5 + rng() * 5, 3 + rng() * 3, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  hedgeTex = tex(c);
  return hedgeTex;
}

export interface HedgeSpot {
  x: number;
  z: number;
  heading: number;
  length: number;
}

export function buildHedges(hedges: HedgeSpot[], bushes: Array<{ x: number; z: number; s: number }>, group: THREE.Group): void {
  const mat = new THREE.MeshStandardMaterial({ map: hedgeTexture(), roughness: 0.95 });
  mat.map!.repeat.set(1, 1);
  if (hedges.length) {
    const geo = new THREE.BoxGeometry(1, 1, 1, 1, 1, 1);
    const inst = new THREE.InstancedMesh(geo, mat, hedges.length);
    const m4 = new THREE.Matrix4();
    hedges.forEach((h, i) => {
      m4.makeRotationY(h.heading).scale(new THREE.Vector3(h.length, 0.9, 0.7)).setPosition(h.x, 0.45, h.z);
      inst.setMatrixAt(i, m4);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  }
  if (bushes.length) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const inst = new THREE.InstancedMesh(geo, mat, bushes.length);
    const m4 = new THREE.Matrix4();
    bushes.forEach((b, i) => {
      m4.makeScale(b.s, b.s * 0.75, b.s).setPosition(b.x, b.s * 0.55, b.z);
      inst.setMatrixAt(i, m4);
    });
    inst.castShadow = true;
    group.add(inst);
  }
}

/* ------------------------------------------------------------------ */
/* ground                                                              */
/* ------------------------------------------------------------------ */

export interface GroundOpts {
  /** 'lawn' (default): park / yard grass. 'urban': dirt, gravel and sparse weedy grass. */
  mode?: GroundMode;
  /** 0..1 share of worn / bare patches. */
  wear?: number;
}

/**
 * The district's ground plane (2.6 × 2.3 km lawn under everything) plus the
 * far rolling hills. Returns the ground material (its color / normalScale /
 * roughness / map.repeat stay drivable, e.g. by the snow hook). For other
 * lawn surfaces (parks, boulevards, yards) use lawnMaterial() on geometry
 * with UVs in metres.
 */
export function buildGround(group: THREE.Group, opts: GroundOpts = {}): THREE.MeshStandardMaterial {
  const mat = lawnMaterial({ mode: opts.mode, wear: opts.wear });
  const W = 2600;
  const D = 2300;
  const geo = new THREE.PlaneGeometry(W, D, 1, 1);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W, uv.getY(i) * D);
  const plane = new THREE.Mesh(geo, mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, -0.05, -60);
  plane.receiveShadow = true;
  group.add(plane);
  // far backdrop: rolling hills beyond the district
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x5f7a4c, roughness: 1 });
  const rng = mulberry32(5);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const r = 1450 + rng() * 250;
    if (Math.sin(a) > 0.35) continue; // leave the lake side open
    const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), hillMat);
    const sx = 260 + rng() * 260;
    hill.scale.set(sx, 40 + rng() * 70, 200 + rng() * 120);
    hill.position.set(Math.cos(a) * r, -10, -60 + Math.sin(a) * r);
    hill.rotation.y = rng() * Math.PI;
    group.add(hill);
  }
  return mat;
}
