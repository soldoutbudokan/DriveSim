/**
 * Procedural road geometry from the network — the entry point the world
 * calls. The work lives in src/world/road/:
 *
 *  - layout.ts    junction layout (curb returns, mouths, crosswalks, ramps,
 *                 the roundabout ring) shared with the physics ground query
 *  - pavement.ts  asphalt / track-slab strips per lane, junction surfaces,
 *                 highway gravel, utility cuts, manholes, catch basins
 *  - walks.ts     curbs, sidewalks (paver band / grass boulevard + cast
 *                 concrete), corner sidewalks, curb ramps, tactile plates
 *  - markings.ts  Ontario / Toronto pavement markings
 *  - surfaces.ts  the patched PBR materials and weather uniforms
 *  - texgen.ts    procedural texture sets (asphalt, concrete, cast iron)
 *
 * Geometry is merged per material into 400 m cells so the district culls.
 */

import * as THREE from 'three';
import { type RoadNetwork } from './network';
import { BuildCtx } from './road/context';
import { type LayerOpts } from './road/mesh';
import { buildMarkings } from './road/markings';
import { buildPavement } from './road/pavement';
import { createRoadMaterials, LAYER_ATTRS, type RoadLayer } from './road/surfaces';
import { buildWalks } from './road/walks';

export interface RoadGroup extends THREE.Group {
  /** Rain: darker, glossier pavement with puddles in ruts and gutters (0..1). */
  setWetness?: (f: number) => void;
  /** Snow / salt: crust off the wheel paths, slush in the gutters, snow on walks (0..1). */
  setSnow?: (f: number) => void;
}

/** Shadow / draw-order settings per layer (paint is transparent and sorted after). */
const LAYER_OPTS: Partial<Record<RoadLayer, LayerOpts>> = {
  curb: { castShadow: true },
  paintWhite: { renderOrder: 1 },
  paintYellow: { renderOrder: 1 },
  paintGreen: { renderOrder: 1 },
  seal: { renderOrder: 1 },
};

export function buildRoadGeometry(net: RoadNetwork): RoadGroup {
  const group = new THREE.Group() as RoadGroup;
  group.name = 'roads';
  const ctx = new BuildCtx(net);
  for (const [key, specs] of Object.entries(LAYER_ATTRS)) ctx.mb.layer(key, specs);

  buildPavement(ctx);
  buildWalks(ctx);
  buildMarkings(ctx);

  const mats = createRoadMaterials();
  const opts = new Map<string, LayerOpts>(Object.entries(LAYER_OPTS) as Array<[string, LayerOpts]>);
  ctx.mb.build(group, mats.materials, opts);

  group.setWetness = (f: number): void => mats.setWetness(f);
  group.setSnow = (f: number): void => mats.setSnow(f);
  return group;
}
