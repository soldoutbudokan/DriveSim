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
import { mulberry32 } from '../core/math';
import { buildCnTower } from './far/cntower';
import { BoxInstances, FacadeMeshBuilder, facadeMaterial, setFacadeNight } from './far/facade';
import { CITYPLACE, CN_TOWER, DOWNTOWN, GARDINER_HALF, PLAY, ROGERS, gardinerZ, inRect, shoreZ } from './far/geo';
import { buildIslands } from './far/islands';
import { buildRogersCentre } from './far/rogers';
import { buildSkyline, fillBlocks } from './far/towers';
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
export function buildFarCity(net: RoadNetwork): FarCityHandle {
  const group = new THREE.Group();
  group.name = 'farCity';
  const landmarks = buildLandmarks(group, mulberry32(416));
  const backdrop = buildBackdrop(group, mulberry32(417), PLAY);
  const highway = buildHighwayDressing(net, group, mulberry32(418));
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
