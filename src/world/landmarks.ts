/**
 * Everything south and south-east of the play area that makes it read as
 * downtown Toronto: Lake Ontario (custom water shader), the waterfront strip
 * with the elevated Gardiner and Lake Shore Blvd, the Toronto Islands, the
 * CN Tower, Rogers Centre, and the Financial District / South Core /
 * CityPlace skyline. All of it is far from the player, so it is built as a
 * handful of merged / instanced meshes sharing a few materials (one facade
 * material for every building), none of which cast shadows.
 */

import * as THREE from 'three';
import { kitify } from './batch';
import { mulberry32 } from '../core/math';
import { buildCnTower } from './far/cntower';
import { BoxInstances, FacadeMeshBuilder, FacadeStyle, facadeMaterial, setFacadeNight } from './far/facade';
import { BELT, CITYPLACE, CN_TOWER, DOWNTOWN, GARDINER_HALF, PLAY, ROGERS, WATERFRONT_Z0, gardinerZ, inRect, shoreZ } from './far/geo';
import { buildIslands } from './far/islands';
import { buildRogersCentre } from './far/rogers';
import { addTower, buildSkyline, fillBlocks } from './far/towers';
import { buildLake } from './far/water';
import { buildWaterfront, lakeShoreZ } from './far/waterfront';
import { buildBackdrop } from './backdrop';
import { buildHighwayDressing } from './highway';
import type { RoadNetwork } from './network';

export interface LandmarksHandle {
  setNight(f: number): void;
  /** 0 = clear, 1 = overcast (dulls the lake). */
  setOvercast(f: number): void;
  update(dt: number, camPos: THREE.Vector3): void;
}

/** True where a downtown tower must not stand (roads, stadium, tower base, lake, play area). */
export function downtownBlocked(x: number, z: number, r: number): boolean {
  if (inRect(PLAY, x, z, r + 20)) return true;
  if (z > shoreZ(x) - 40 - r) return true;
  if (Math.abs(z - gardinerZ(x)) < GARDINER_HALF + r) return true;
  if (Math.abs(z - lakeShoreZ(x)) < 16 + r) return true;
  if (Math.hypot(x - ROGERS.x, z - ROGERS.z) < ROGERS.r + 30 + r) return true;
  if (Math.hypot(x - CN_TOWER.x, z - CN_TOWER.z) < 70 + r) return true;
  // only inside the downtown / CityPlace zones (or far-flung named clusters outside both)
  return false;
}

const BELT_SLAB = [0xd9dbd9, 0xb7bcbf, 0x8f4535, 0x6e6c68, 0xcbb483, 0x3c4247];
const BELT_GLASS = [0x4f7f82, 0x5f8f8f, 0x687479, 0x3f4a50, 0x56777f];

/**
 * The condo belt south of King West, between the play area and the Gardiner
 * (Liberty Village / Fort York / Exhibition): 8–16 storey mid-rise slabs over
 * retail podiums and a scattering of 25–45 storey point towers. It closes the
 * view at the south end of every north–south street, the way the condo wall
 * along the Gardiner does in the real city; Fort York stays open.
 */
function fillLakeshoreBelt(boxes: BoxInstances, rng: () => number): void {
  const pick = (a: number[]): number => a[Math.floor(rng() * a.length) % a.length];
  for (let x = BELT.x0; x < BELT.x1; ) {
    const w = 30 + rng() * 16;
    const cx = x + w / 2;
    x += w + 6 + rng() * 10;
    if (cx > BELT.fortX0 - 10 && cx < BELT.fortX1 + 10) continue;
    const z0 = WATERFRONT_Z0 + 10;
    const z1 = gardinerZ(cx) - GARDINER_HALF - 6;
    if (z1 - z0 < 24) continue;
    const r = rng();
    if (r < 0.1) continue; // parking lot / park / rail spur
    const zc = (z0 + z1) / 2;
    const d = z1 - z0;
    if (r < 0.36) {
      addTower(boxes, rng, cx, zc, Math.min(w - 6, 24 + rng() * 6), 20 + rng() * 6, 78 + rng() * 62, { kind: 'condo', podiumH: 9 + Math.floor(rng() * 3) * 4.2, lit: 0.22 + rng() * 0.16 });
      continue;
    }
    const floors = 8 + Math.floor(rng() * 9);
    const condo = rng() < 0.65;
    boxes.add({
      x: cx,
      z: zc,
      w: w - 2,
      d: d - 2 - rng() * 6,
      h: 4.5 + floors * (condo ? 3.0 : 3.6),
      style: condo ? FacadeStyle.Condo : FacadeStyle.Punched,
      floorH: condo ? 3.0 : 3.6,
      bayW: condo ? 3.0 : 2.8,
      wall: pick(BELT_SLAB),
      glass: pick(BELT_GLASS),
      lit: 0.2 + rng() * 0.16,
      seed: rng() * 100,
    });
  }
}

export function buildLandmarks(group: THREE.Group, rng: () => number): LandmarksHandle {
  const root = new THREE.Group();
  root.name = 'landmarks';
  group.add(root);

  const lake = buildLake(root);
  const waterfront = buildWaterfront(root, rng);
  const islands = buildIslands(root, rng);
  const cn = buildCnTower(root, CN_TOWER.x, CN_TOWER.z);

  const facades = new FacadeMeshBuilder();
  const boxes = new BoxInstances();
  const rogers = buildRogersCentre(root, facades, ROGERS.x, ROGERS.z, ROGERS.r);
  const inCore = (x: number, z: number): boolean => inRect(DOWNTOWN, x, z) || inRect(CITYPLACE, x, z);
  const sky = buildSkyline(facades, boxes, Math.floor(rng() * 1e6), (x, z, r) => downtownBlocked(x, z, r) || !inCore(x, z));
  // everything between the towers: 5-20 storey office / warehouse / condo blocks
  const blocked = (x: number, z: number, r: number): boolean => downtownBlocked(x, z, r) || !inCore(x, z);
  fillBlocks(boxes, rng, DOWNTOWN, blocked, sky.placed, { hMin: 14, hMax: 62, tallP: 0.08 });
  fillBlocks(boxes, rng, CITYPLACE, blocked, sky.placed, { hMin: 10, hMax: 30, tallP: 0.02 });
  fillLakeshoreBelt(boxes, mulberry32(4161));
  facades.build(root, 'downtownLandmarks');
  boxes.build(root, 1500, 'downtownTowers');
  // the facade material is shared with the backdrop; make sure it exists once
  facadeMaterial();

  return {
    setNight(f: number): void {
      lake.setNight(f);
      waterfront.setNight(f);
      islands.setNight(f);
      cn.setNight(f);
      (rogers.userData.setNight as (f: number) => void)(f);
      setFacadeNight(f);
    },
    setOvercast(f: number): void {
      lake.setOvercast(f);
    },
    update(): void {
      // animation runs from onBeforeRender hooks (water, beacons); nothing per-tick yet
    },
  };
}

/** Deterministic default build for previews. */
export function buildLandmarksDefault(group: THREE.Group): LandmarksHandle {
  return buildLandmarks(group, mulberry32(416));
}

/* ------------------------------------------------------------------ */
/* one-call integration for the game world                             */
/* ------------------------------------------------------------------ */

export interface FarCityHandle {
  /** Add this to the world group once. */
  group: THREE.Group;
  /** Night factor 0..1 (lit windows, tower LEDs, lake reflections, highway lights). */
  setNight(f: number): void;
  /** 0 = clear, 1 = overcast / rain: the lake goes from slate blue to steel grey. */
  setOvercast(f: number): void;
  update(dt: number, camPos: THREE.Vector3): void;
}

/**
 * Builds everything outside the playable district in one call: Lake Ontario,
 * the waterfront, Islands, CN Tower, Rogers Centre, the downtown skyline, the
 * surrounding city fabric out to the far plane and the Highway 401 dressing.
 * Deterministic (fixed seeds), no collision, nothing casts shadows except the
 * 401 walls and poles.
 */
export function buildFarCity(net: RoadNetwork, express: RoadNetwork): FarCityHandle {
  const group = new THREE.Group();
  group.name = 'farCity';
  const landmarks = buildLandmarks(group, mulberry32(416));
  const backdrop = buildBackdrop(group, mulberry32(417), PLAY);
  const highway = buildHighwayDressing(net, express, group, mulberry32(418));
  kitify(group, 'far');
  return {
    group,
    setNight(f: number): void {
      landmarks.setNight(f);
      backdrop.setNight(f);
      highway.setNight(f);
    },
    setOvercast(f: number): void {
      landmarks.setOvercast(f);
    },
    update(dt: number, camPos: THREE.Vector3): void {
      landmarks.update(dt, camPos);
    },
  };
}
