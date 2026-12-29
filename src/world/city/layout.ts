/**
 * District layout: decides what lines every block face and fills block
 * interiors, then builds it all with the city builder.
 *
 * The map's 300 m superblocks are dressed like downtown Toronto: Queen St W
 * as a continuous Victorian main street on both sides, Dundas St W through
 * Chinatown west of University and institutional/hospital blocks east of it,
 * Fashion District warehouses on Spadina south of Dundas, offices and
 * limestone institutions on University Ave, condo towers rising behind the
 * low street walls, and Harbord-Village-style residential streets south of
 * Queen. Every street face is built to the property line (curb + 3.4 m) with
 * a corner building that owns the corner and shows a finished flank to the
 * cross street.
 */

import * as THREE from 'three';
import { mulberry32, nearestOnPolyline, polylineAt } from '../../core/math';
import type { CollisionWorld } from '../../physics/collision';
import { SIDEWALK_W, type RoadNetwork } from '../network';
import { CityBuilder, Frame, Surf } from './builder';
import { cityMaterial, cityUniforms } from './cityMaterial';
import { buildFrontage, type District } from './mainstreet';
import { signAtlas, SIGN_COUNT, CHINA_SIGN0 } from './signs';
import { buildWarehouse, warehouseHeight, type WarehouseOpts } from './warehouse';
import { buildHouse, houseSize, pickHouseVariant } from './house';
import { buildTower, type TowerOpts } from './condo';

export type FaceKind = 'queen' | 'china' | 'bathurst' | 'warehouse' | 'inst' | 'office' | 'suburban' | 'houses' | 'none';
export type InteriorKind = 'towers' | 'midrise' | 'warehouses' | 'yards' | 'none';

interface BlockPlan {
  N: FaceKind;
  S: FaceKind;
  W: FaceKind;
  E: FaceKind;
  interior: InteriorKind;
}

/** Columns x: −700 −600 (Bathurst) −300 (Spadina) 0 (University) 300 (McCaul) 600 700; rows z: −380 (Frontage) −150 (Dundas) 100 (Queen) 350 (Palmerston) 550. */
export const COL_EDGES = [-700, -600, -300, 0, 300, 600, 700];
export const ROW_EDGES = [-380, -150, 100, 350, 550];

export const PLAN: Record<string, BlockPlan> = {
  // row 0: Frontage Rd → Dundas
  '0,0': { N: 'suburban', S: 'bathurst', W: 'houses', E: 'bathurst', interior: 'yards' },
  '1,0': { N: 'suburban', S: 'china', W: 'bathurst', E: 'china', interior: 'warehouses' },
  '2,0': { N: 'suburban', S: 'china', W: 'china', E: 'inst', interior: 'midrise' },
  '3,0': { N: 'suburban', S: 'inst', W: 'inst', E: 'bathurst', interior: 'towers' },
  '4,0': { N: 'suburban', S: 'queen', W: 'bathurst', E: 'bathurst', interior: 'warehouses' },
  '5,0': { N: 'suburban', S: 'houses', W: 'none', E: 'houses', interior: 'yards' },
  // row 1: Dundas → Queen (the core)
  '0,1': { N: 'bathurst', S: 'queen', W: 'none', E: 'bathurst', interior: 'yards' },
  '1,1': { N: 'china', S: 'queen', W: 'bathurst', E: 'china', interior: 'towers' },
  '2,1': { N: 'china', S: 'queen', W: 'warehouse', E: 'office', interior: 'towers' },
  '3,1': { N: 'inst', S: 'queen', W: 'office', E: 'warehouse', interior: 'towers' },
  '4,1': { N: 'queen', S: 'queen', W: 'warehouse', E: 'bathurst', interior: 'midrise' },
  // row 2: Queen → Palmerston
  '0,2': { N: 'queen', S: 'houses', W: 'none', E: 'bathurst', interior: 'yards' },
  '1,2': { N: 'queen', S: 'houses', W: 'houses', E: 'houses', interior: 'yards' },
  '2,2': { N: 'queen', S: 'houses', W: 'houses', E: 'office', interior: 'yards' },
  '3,2': { N: 'queen', S: 'houses', W: 'office', E: 'houses', interior: 'yards' },
  '4,2': { N: 'queen', S: 'houses', W: 'houses', E: 'none', interior: 'yards' },
  // row 3: Palmerston → the lake streets
  '0,3': { N: 'houses', S: 'houses', W: 'none', E: 'houses', interior: 'yards' },
  '1,3': { N: 'houses', S: 'houses', W: 'houses', E: 'houses', interior: 'yards' },
  '4,3': { N: 'houses', S: 'houses', W: 'houses', E: 'none', interior: 'yards' },
};

const RANK: Record<FaceKind, number> = { queen: 6, china: 6, inst: 5, office: 5, warehouse: 4, bathurst: 3, suburban: 2, houses: 1, none: 0 };

export interface HouseSpot {
  x: number;
  z: number;
  heading: number;
  variant: number;
  setback: number;
}

export interface CityDeps {
  /** Paved half-width of the street nearest a point. */
  streetHalf(x: number, z: number): number;
  /** Houses outside the block grid (the far side of the edge streets). */
  outskirts?: HouseSpot[];
}

export interface CityResult {
  group: THREE.Group;
  houses: HouseSpot[];
  /** Footprints (OBBs) of everything built, for culling trees and props. */
  footprints: Array<{ x: number; z: number; heading: number; halfW: number; halfL: number }>;
  /** Free spots in block interiors and yards for trees. */
  yardTrees: Array<{ x: number; z: number }>;
  /** Cars parked in the strip-plaza lots. */
  lotCars: Array<{ x: number; z: number; heading: number }>;
  /** Where lit shopfronts spill onto the sidewalk at night. */
  shopGlow: Array<{ x: number; z: number; power: number }>;
  tris: number;
}

type Side = 'N' | 'S' | 'W' | 'E';

interface Run {
  kind: FaceKind;
  frame: Frame;
  len: number;
  depth: number;
  leftStreet: boolean;
  rightStreet: boolean;
}

function faceDepth(k: FaceKind, rng: () => number): number {
  switch (k) {
    case 'queen':
    case 'china':
    case 'bathurst':
      return 19 + rng() * 4;
    case 'warehouse':
      return 26 + rng() * 6;
    case 'inst':
      return 30;
    case 'office':
      return 36;
    case 'suburban':
      return 44;
    case 'houses':
      return 34;
    default:
      return 0;
  }
}

export function buildCity(collision: CollisionWorld, deps: CityDeps, seed = 77): CityResult {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'city';
  cityUniforms.uSignAtlas.value = signAtlas();
  const b = new CityBuilder();
  const houses: HouseSpot[] = [];
  const footprints: CityResult['footprints'] = [];
  const yardTrees: CityResult['yardTrees'] = [];
  const lotCars: CityResult['lotCars'] = [];
  const shopGlow: CityResult['shopGlow'] = [];
  const addFoot = (f: Frame, s0: number, w: number, depth: number): void => {
    const cx = f.x(s0 + w / 2, -depth / 2);
    const cz = f.z(s0 + w / 2, -depth / 2);
    const o = { x: cx, z: cz, heading: f.heading, halfW: w / 2, halfL: depth / 2 };
    footprints.push(o);
    collision.addOBB({ ...o, tag: 'building' });
  };

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 6; c++) {
      const plan = PLAN[`${c},${r}`];
      if (!plan) continue;
      const X0 = COL_EDGES[c];
      const X1 = COL_EDGES[c + 1];
      const Z0 = ROW_EDGES[r];
      const Z1 = ROW_EDGES[r + 1];
      // property lines
      const pN = Z0 + deps.streetHalf((X0 + X1) / 2, Z0 + 2) + SIDEWALK_W;
      const pS = Z1 - deps.streetHalf((X0 + X1) / 2, Z1 - 2) - SIDEWALK_W;
      const pW = X0 + deps.streetHalf(X0 + 2, (Z0 + Z1) / 2) + SIDEWALK_W;
      const pE = X1 - deps.streetHalf(X1 - 2, (Z0 + Z1) / 2) - SIDEWALK_W;
      // corner clearance around big junctions (the roundabout)
      const clearNE = c === 4 && r === 1 ? 14 : c === 4 && r === 0 ? 14 : 0;
      const depth: Record<Side, number> = { N: faceDepth(plan.N, rng), S: faceDepth(plan.S, rng), W: faceDepth(plan.W, rng), E: faceDepth(plan.E, rng) };
      const owns = (a: Side, bSide: Side): boolean => RANK[plan[a]] > RANK[plan[bSide]] || (RANK[plan[a]] === RANK[plan[bSide]] && (a === 'N' || a === 'S'));
      // run extents (in world units along each side)
      const runs: Run[] = [];
      // N: faces -z, s runs -x from the east end
      {
        const eOwn = owns('N', 'E');
        const wOwn = owns('N', 'W');
        const xa = pW + (wOwn ? 0 : depth.W);
        const xb = pE - (eOwn ? 0 : depth.E) - (r === 1 && c === 4 ? clearNE : 0);
        runs.push({ kind: plan.N, frame: new Frame(xb, pN, 0, -1), len: xb - xa, depth: depth.N, leftStreet: eOwn && plan.E !== 'none', rightStreet: wOwn && plan.W !== 'none' });
      }
      // S: faces +z, s runs +x from the west end
      {
        const wOwn = owns('S', 'W');
        const eOwn = owns('S', 'E');
        const xa = pW + (wOwn ? 0 : depth.W);
        const xb = pE - (eOwn ? 0 : depth.E) - (r === 0 && c === 4 ? clearNE : 0);
        runs.push({ kind: plan.S, frame: new Frame(xa, pS, 0, 1), len: xb - xa, depth: depth.S, leftStreet: wOwn && plan.W !== 'none', rightStreet: eOwn && plan.E !== 'none' });
      }
      // W: faces -x, s runs +z from the north end
      {
        const nOwn = owns('N', 'W');
        const sOwn = owns('S', 'W');
        const za = pN + (nOwn ? depth.N : 0);
        const zb = pS - (sOwn ? depth.S : 0);
        runs.push({ kind: plan.W, frame: new Frame(pW, za, -1, 0), len: zb - za, depth: depth.W, leftStreet: !nOwn && plan.N !== 'none', rightStreet: !sOwn && plan.S !== 'none' });
      }
      // E: faces +x, s runs -z from the south end
      {
        const nOwn = owns('N', 'E');
        const sOwn = owns('S', 'E');
        const za = pN + (nOwn ? depth.N : 0) + (c === 4 && r === 1 ? clearNE : 0);
        const zb = pS - (sOwn ? depth.S : 0) - (c === 4 && r === 0 ? clearNE : 0);
        runs.push({ kind: plan.E, frame: new Frame(pE, zb, 1, 0), len: zb - za, depth: depth.E, leftStreet: !sOwn && plan.S !== 'none', rightStreet: !nOwn && plan.N !== 'none' });
      }
      for (const run of runs) {
        if (run.len < 6 || run.kind === 'none') continue;
        if (run.kind === 'queen' || run.kind === 'china' || run.kind === 'bathurst' || run.kind === 'suburban') {
          const out = run.kind === 'suburban' ? -22.6 : 1.2;
          for (let s = 3; s < run.len - 2; s += 6) shopGlow.push({ x: run.frame.x(s, out), z: run.frame.z(s, out), power: 0.4 + 0.75 * (((s * 7919 + Math.floor(run.frame.ox) * 31 + Math.floor(run.frame.oz) * 17) % 97) / 97) });
        }
        buildRun(b, run, rng, houses, addFoot, lotCars);
      }
      // interior
      const ix0 = pW + depth.W + 6;
      const ix1 = pE - depth.E - 6;
      const iz0 = pN + depth.N + 6;
      const iz1 = pS - depth.S - 6;
      buildInterior(b, plan.interior, ix0, ix1, iz0, iz1, rng, addFoot, yardTrees, c, r);
    }
  }
  houses.push(...(deps.outskirts ?? []));
  for (const h of houses) {
    buildHouse(b, h, collision);
    const sz = houseSize(h.variant);
    footprints.push({ x: h.x, z: h.z, heading: h.heading, halfW: sz.width / 2, halfL: sz.depth / 2 + 1.6 });
  }
  const mat = cityMaterial();
  b.build(mat, group);
  console.info(`DriveSim city: ${Math.round(b.tris / 1000)}k tris, ${group.children.length} meshes, ${houses.length} houses`);
  return { group, houses, footprints, yardTrees, lotCars, shopGlow, tris: b.tris };
}

/* ------------------------------------------------------------------ */

function buildRun(b: CityBuilder, run: Run, rng: () => number, houses: HouseSpot[], addFoot: (f: Frame, s0: number, w: number, d: number) => void, lotCars: CityResult['lotCars']): void {
  const f = run.frame;
  switch (run.kind) {
    case 'queen':
    case 'china':
    case 'bathurst': {
      const district: District = run.kind === 'china' ? 'chinatown' : run.kind;
      buildFrontage(b, f, run.len, { district, leftStreet: run.leftStreet, rightStreet: run.rightStreet, depth: run.depth, rng, laneEvery: run.len > 90 ? 75 : 0 });
      addFoot(f, 0, run.len, run.depth);
      break;
    }
    case 'warehouse':
    case 'inst': {
      let s = 0;
      let prevH = 0;
      const inst = run.kind === 'inst';
      while (s < run.len - 8) {
        let w = inst ? 34 + rng() * 26 : 20 + rng() * 22;
        if (run.len - (s + w) < 12) w = run.len - s;
        const o = warehouseSpec(rng, w, run.depth, inst);
        o.leftH = s === 0 ? 0 : prevH;
        o.leftStreet = s === 0 && run.leftStreet;
        o.rightStreet = s + w >= run.len - 0.01 && run.rightStreet;
        const nextH = warehouseHeight(o);
        o.rightH = 0;
        buildWarehouse(b, f.at(s), o);
        addFoot(f, s, w, run.depth);
        prevH = nextH;
        s += w;
      }
      break;
    }
    case 'office': {
      let s = 0;
      while (s < run.len - 20) {
        let w = 40 + rng() * 20;
        if (run.len - (s + w) < 22) w = run.len - s;
        const o = towerSpec(rng, w, run.depth, true);
        o.leftExposed = s === 0;
        o.rightExposed = true;
        buildTower(b, f.at(s), o);
        addFoot(f, s, w, run.depth);
        s += w + 2;
      }
      break;
    }
    case 'suburban': {
      // a one-storey strip plaza set back behind its parking lot
      const setback = 24;
      const bd = 18;
      const W0 = 6;
      const fr = f.at(0, -setback);
      const o: WarehouseOpts = {
        w: run.len - W0 * 2,
        depth: bd,
        storeys: 1,
        gfH: 5.2,
        upH: 3.5,
        bay: 7.5,
        wallSurf: Surf.Stucco,
        wall: pickArr(rng, [0xcfc6b5, 0xb9b2a5, 0xd8d0c0, 0xa89f90]),
        baseSurf: Surf.Brick,
        base: pickArr(rng, [0x9a6a55, 0x8a5a48, 0xb59a7a]),
        baseStoreys: 1,
        archTop: false,
        lights: 2,
        frame: 0x2b2e31,
        frameMetal: true,
        retail: true,
        sign: Math.floor(rng() * CHINA_SIGN0),
        leftH: 0,
        rightH: 0,
        leftStreet: true,
        rightStreet: true,
        seed: Math.floor(rng() * 256),
        coping: 0x9a9890,
      };
      if (o.w > 20) {
        buildWarehouse(b, fr.at(W0), o);
        addFoot(fr, W0, o.w, bd);
        // parking lot surface with stall lines
        b.setCell(f.x(run.len / 2, -setback / 2), f.z(run.len / 2, -setback / 2));
        const pl = new Frame(f.ox, f.oz, f.nx, f.nz, 0.02);
        b.m(Surf.Roof, 0x4a4a48);
        b.quad(pl.p(0, 0, -0.5), pl.p(run.len, 0, -0.5), pl.p(run.len, 0, -setback + 0.5), pl.p(0, 0, -setback + 0.5), [0, 0], [run.len, 0], [run.len, setback], [0, setback]);
        b.m(Surf.Paint, 0xd8d6cf);
        const carRng = mulberry32(Math.floor(fr.ox * 7 + fr.oz * 13) >>> 0);
        for (let x = 4; x < run.len - 4; x += 2.75) {
          b.quad(pl.p(x, 0.005, -setback + 6.4), pl.p(x + 0.1, 0.005, -setback + 6.4), pl.p(x + 0.1, 0.005, -setback + 1.2), pl.p(x, 0.005, -setback + 1.2), [0, 0], [0.1, 0], [0.1, 5.2], [0, 5.2]);
          if (x + 2.8 < run.len - 4 && carRng() < 0.55) lotCars.push({ x: f.x(x + 1.42, -setback + 3.9), z: f.z(x + 1.42, -setback + 3.9), heading: carRng() < 0.8 ? f.heading + Math.PI : f.heading });
        }
      }
      break;
    }
    case 'houses': {
      let s = 1.0;
      let prev = -1;
      while (s < run.len - 4) {
        const v = pickHouseVariant(rng, prev);
        const sz = houseSize(v);
        if (s + sz.width > run.len - 0.5) break;
        const setback = 4.0 + rng() * 2.0;
        const cx = f.x(s + sz.width / 2, -(setback + sz.depth / 2));
        const cz = f.z(s + sz.width / 2, -(setback + sz.depth / 2));
        houses.push({ x: cx, z: cz, heading: f.heading, variant: v, setback });
        prev = v;
        s += sz.width + 0.9 + rng() * 1.2;
      }
      break;
    }
    default:
      break;
  }
}

/** Rows of houses along the far side of the streets that bound the district. */
export function outskirtHouses(net: RoadNetwork, seed = 611): { houses: HouseSpot[]; trees: Array<{ x: number; z: number }> } {
  const rng = mulberry32(seed);
  const houses: HouseSpot[] = [];
  const trees: Array<{ x: number; z: number }> = [];
  const free = (x: number, z: number, r: number): boolean => {
    for (const h of houses) if (Math.hypot(h.x - x, h.z - z) < r + 6.4) return false;
    for (const e of net.edgesNear(x, z)) {
      const n = nearestOnPolyline(e.center, { x, z });
      if (n.dist < Math.max(e.halfL, e.halfR) + SIDEWALK_W + r) return false;
    }
    return true;
  };
  // [edge, +1 left / -1 right of its direction]
  const rows: Array<[string, 1 | -1]> = [['shaw1', -1], ['shaw2', -1], ['shaw3', -1], ['shawE1', 1], ['shawE2', 1], ['shawE3', 1], ['eucl1', -1]];
  for (const [id, side] of rows) {
    const e = net.edge(id);
    let prev = -1;
    let s = 6;
    while (s < e.len - 10) {
      const v = pickHouseVariant(rng, prev);
      const sz = houseSize(v);
      const p = polylineAt(e.center, s + sz.width / 2);
      const half = side > 0 ? e.halfL : e.halfR;
      const setback = 4.4 + rng() * 2;
      const off = half + SIDEWALK_W + setback + sz.depth / 2;
      const nx = p.dir.z * side;
      const nz = -p.dir.x * side;
      const x = p.point.x + nx * off;
      const z = p.point.z + nz * off;
      if (free(x, z, sz.depth / 2)) {
        houses.push({ x, z, heading: Math.atan2(-nx, -nz), variant: v, setback });
        prev = v;
      }
      if (rng() < 0.7) trees.push({ x: p.point.x + nx * (off + 12 + rng() * 8), z: p.point.z + nz * (off + 12 + rng() * 8) });
      s += sz.width + 1 + rng() * 1.4;
    }
  }
  // the houses that close the view at the end of the Bathurst cul-de-sac
  const end = net.node('BS').def;
  for (const a of [-0.95, -0.32, 0.32, 0.95]) {
    const d = 27;
    houses.push({ x: end.x + Math.sin(a) * d, z: end.z + Math.cos(a) * d, heading: a + Math.PI, variant: 4 + Math.floor(rng() * 3), setback: 5 });
    trees.push({ x: end.x + Math.sin(a) * (d + 16), z: end.z + Math.cos(a) * (d + 16) });
  }
  return { houses, trees };
}

function pickArr<T>(rng: () => number, a: T[]): T {
  return a[Math.floor(rng() * a.length)];
}

function warehouseSpec(rng: () => number, w: number, depth: number, inst: boolean): WarehouseOpts {
  if (inst) {
    const stone = rng() < 0.6;
    return {
      w,
      depth,
      storeys: 7 + Math.floor(rng() * 6),
      gfH: 5.0,
      upH: 3.7,
      bay: 3.6 + rng() * 0.8,
      wallSurf: stone ? Surf.Stone : Surf.Precast,
      wall: stone ? pickArr(rng, [0xd6cfbf, 0xcfc6b4, 0xd9d2c2, 0xc8bfae]) : pickArr(rng, [0xbdb8ad, 0xa9a59c, 0xc4bfb4]),
      wallP1: stone ? 30 : 24,
      baseSurf: Surf.Stone,
      base: pickArr(rng, [0x9c968a, 0x8f8a80, 0xb3ab9c]),
      baseStoreys: 2,
      archTop: false,
      lights: 2,
      frame: pickArr(rng, [0x2b2e31, 0x5b5f63, 0x8d9195]),
      frameMetal: true,
      retail: false,
      sign: -1,
      leftH: 0,
      rightH: 0,
      leftStreet: false,
      rightStreet: false,
      seed: Math.floor(rng() * 256),
      coping: 0xb8b2a5,
    };
  }
  const painted = rng() < 0.15;
  return {
    w,
    depth,
    storeys: 4 + Math.floor(rng() * 4),
    gfH: 4.6,
    upH: 3.9 + rng() * 0.5,
    bay: 4.6 + rng() * 1.2,
    wallSurf: painted ? Surf.BrickPainted : Surf.Brick,
    wall: painted ? pickArr(rng, [0xdedbd3, 0x3a3b3d]) : pickArr(rng, [0x7f3a2b, 0x6b3a2c, 0xc9b07c, 0x8a4434, 0x76402f, 0xb59a6a]),
    baseSurf: rng() < 0.6 ? Surf.Stone : Surf.Brick,
    base: pickArr(rng, [0xb49a7c, 0x9c8a74, 0xc2b39a, 0x7a5040]),
    baseStoreys: rng() < 0.5 ? 1 : 2,
    archTop: rng() < 0.45,
    lights: 3,
    frame: pickArr(rng, [0x232425, 0x2f3a33, 0x4a2a22, 0xe2e0d8]),
    frameMetal: rng() < 0.5,
    retail: rng() < 0.6,
    sign: -1,
    leftH: 0,
    rightH: 0,
    leftStreet: false,
    rightStreet: false,
    seed: Math.floor(rng() * 256),
    coping: 0xb8ae9c,
  };
}

const GLASS = [0x5f8f8f, 0x4f7f82, 0x7da3b6, 0x687479, 0x3f4a50, 0x8fa3a5, 0x6a8f99];

function towerSpec(rng: () => number, pw: number, pd: number, office: boolean): TowerOpts {
  const tw = Math.min(pw - 6, office ? 30 + rng() * 10 : 22 + rng() * 6);
  const td = Math.min(pd - 6, office ? 28 + rng() * 6 : 22 + rng() * 6);
  const floors = office ? 18 + Math.floor(rng() * 22) : 28 + Math.floor(rng() * 28);
  return {
    pw,
    pd,
    podiumStoreys: office ? 2 + Math.floor(rng() * 2) : 3 + Math.floor(rng() * 3),
    podiumSkin: office ? (rng() < 0.6 ? 1 : 2) : Math.floor(rng() * 3),
    podiumTint: pickArr(rng, office ? [0xb9b4aa, 0x9c988f, 0x6c6e70, 0xc8c2b6] : [0x8a4a3a, 0x6f4a3c, 0xb7b2a8, 0x3b3e42, 0xa49c8f]),
    tw,
    td,
    ts: (pw - tw) * (0.3 + rng() * 0.4),
    tt: -(office ? 4 : 5 + rng() * 2),
    floors,
    floorH: office ? 3.9 : 2.95 + rng() * 0.15,
    module: office ? 1.5 : 1.3 + rng() * 0.3,
    glassTint: pickArr(rng, GLASS),
    office,
    balconies: office ? 0 : rng() < 0.65 ? (rng() < 0.5 ? 1 : 2) : 0,
    slabTint: pickArr(rng, [0xe6e8e7, 0xb7bcbf, 0x3c4247, 0xd8d8d4]),
    stepTop: rng() < 0.35,
    leftExposed: true,
    rightExposed: true,
    seed: Math.floor(rng() * 256),
    sign: office ? -1 : Math.floor(rng() * CHINA_SIGN0),
  };
}

function buildInterior(
  b: CityBuilder,
  kind: InteriorKind,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  rng: () => number,
  addFoot: (f: Frame, s0: number, w: number, d: number) => void,
  yardTrees: CityResult['yardTrees'],
  c: number,
  r: number,
): void {
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 20 || d < 20) return;
  if (kind === 'towers' || kind === 'midrise') {
    // a loose grid of podium towers (≥ 25 m apart) with plazas between
    const nx = Math.max(1, Math.floor(w / 62));
    const nz = Math.max(1, Math.floor(d / 62));
    const cw = w / nx;
    const cd = d / nz;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        if (rng() < 0.18) {
          for (let k = 0; k < 4; k++) yardTrees.push({ x: x0 + (i + rng()) * cw, z: z0 + (j + rng()) * cd });
          continue;
        }
        const pw = Math.min(cw - 10, 30 + rng() * 14);
        const pd = Math.min(cd - 10, 28 + rng() * 12);
        const cx = x0 + (i + 0.5) * cw + (rng() - 0.5) * (cw - pw - 10);
        const cz = z0 + (j + 0.5) * cd + (rng() - 0.5) * (cd - pd - 10);
        // face the nearer of the block's long streets
        const south = rng() < 0.5;
        const f = south ? new Frame(cx - pw / 2, cz + pd / 2, 0, 1) : new Frame(cx + pw / 2, cz - pd / 2, 0, -1);
        if (kind === 'towers' || rng() < 0.4) {
          const o = towerSpec(rng, pw, pd, false);
          if (kind === 'midrise') o.floors = 10 + Math.floor(rng() * 10);
          // the tallest towers cluster toward University Ave
          if (c >= 2 && c <= 3 && r <= 1) o.floors += 10;
          buildTower(b, f, o);
        } else {
          const o = warehouseSpec(rng, pw, pd, rng() < 0.5);
          o.storeys += 3;
          o.leftStreet = true;
          o.rightStreet = true;
          buildWarehouse(b, f, o);
        }
        addFoot(f, 0, pw, pd);
      }
    }
  } else if (kind === 'warehouses') {
    let x = x0;
    while (x < x1 - 20) {
      const ww = Math.min(x1 - x, 24 + rng() * 20);
      let z = z0;
      while (z < z1 - 18) {
        const dd = Math.min(z1 - z, 22 + rng() * 18);
        if (rng() < 0.8) {
          const f = new Frame(x, z + dd, 0, 1);
          const o = warehouseSpec(rng, ww, dd, false);
          o.leftStreet = true;
          o.rightStreet = true;
          o.retail = false;
          buildWarehouse(b, f, o);
          addFoot(f, 0, ww, dd);
        } else {
          for (let k = 0; k < 3; k++) yardTrees.push({ x: x + rng() * ww, z: z + rng() * dd });
        }
        z += dd + 6;
      }
      x += ww + 6;
    }
  } else if (kind === 'yards') {
    const n = Math.floor((w * d) / 260);
    for (let i = 0; i < n; i++) yardTrees.push({ x: x0 + rng() * w, z: z0 + rng() * d });
  }
}

export { SIGN_COUNT };
