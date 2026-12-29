/**
 * Cyclists: ride fixed loops in bike lanes (Palmerston, University) and —
 * Toronto classic — the Queen St curb lane, where cars must follow patiently.
 * They reuse the TrafficCar control logic so they stop at reds and stops.
 * Visuals: a fitted rider on a commuter hybrid, a Bike Share Toronto bike or
 * a food-delivery e-bike (see people/bike.ts); stopped riders put both feet
 * down.
 */

import * as THREE from 'three';
import type { CityWorld } from '../world/world';
import type { Lane } from '../world/network';
import { TrafficCar } from './agent';
import type { TrafficContext } from './manager';
import type { RoadUser } from './types';
import { mulberry32 } from '../core/math';
import { buildCycle, type CycleRig } from './people/cycle';
import type { BikeKind } from './people/bike';

const ROUTES: string[][] = [
  ['pm2:Fbike', 'pm3:Fbike', 'pm4:Fbike', 'pm5:Fbike', 'pm5:Bbike', 'pm4:Bbike', 'pm3:Bbike', 'pm2:Bbike'],
  ['uni3:Fbike', 'uni4:Fbike', 'uni4:Bbike', 'uni3:Bbike'],
  ['qn2:F1', 'qn3:F1', 'qn4:F1', 'qn5:F1', 'qn5:B1', 'qn4:B1', 'qn3:B1', 'qn2:B1'],
  ['shaw1:F0', 'shaw2:F0', 'shaw3:F0', 'shaw3:B0', 'shaw2:B0', 'shaw1:B0'],
];

/** Bike type per route: commuters on the bike lanes, Bike Share on University, delivery in the Queen curb lane. */
const ROUTE_KIND: BikeKind[] = ['hybrid', 'bikeshare', 'ebike', 'hybrid'];

class Cyclist extends TrafficCar {
  visual: THREE.Group;
  private rig: CycleRig;

  constructor(lanes: Lane[], startS: number, parent: THREE.Group, kind: BikeKind, rng: () => number) {
    super(lanes[0], startS, 0.95, 0.35, 'cyclist');
    this.routePlan = lanes;
    this.noLaneChange = true;
    this.vCap = 5 + Math.random() * 1.4;

    // rider + bike (one skinned rider mesh, a merged frame, wheel/crank parts)
    this.rig = buildCycle(kind, rng);
    this.visual = this.rig.root;
    parent.add(this.visual);
  }

  syncVisualState(dt: number, focus: { x: number; z: number } | null): void {
    this.visual.position.set(this.user.x, this.elevatedY(), this.user.z);
    this.visual.rotation.set(0, this.user.heading, 0);
    const dist = focus ? Math.hypot(this.user.x - focus.x, this.user.z - focus.z) : 0;
    this.visual.visible = dist < 220;
    if (!this.visual.visible) return;
    this.rig.setDistance(dist);
    this.rig.update(dt, this.speed);
  }
}

/** The manager passes itself as the context; its player position drives LOD. */
function focusOf(ctx: TrafficContext): { x: number; z: number } | null {
  return (ctx as Partial<{ playerUser: { x: number; z: number } }>).playerUser ?? null;
}

export class CyclistSystem {
  private cyclists: Cyclist[] = [];

  constructor(world: CityWorld, parent: THREE.Group) {
    const rng = mulberry32(4711);
    for (const [ri, route] of ROUTES.entries()) {
      const lanes: Lane[] = [];
      for (const id of route) {
        const l = world.net.laneById(id);
        if (l) lanes.push(l);
      }
      if (lanes.length >= 2) {
        this.cyclists.push(new Cyclist(lanes, 12 + Math.random() * 40, parent, ROUTE_KIND[ri % ROUTE_KIND.length], rng));
      }
    }
  }

  get users(): RoadUser[] {
    return this.cyclists.map((c) => c.user);
  }

  addOccupancy(cb: (laneId: string, s: number, u: RoadUser) => void): void {
    for (const c of this.cyclists) cb(c.user.laneId!, c.user.s, c.user);
  }

  update(dt: number, ctx: TrafficContext): void {
    const focus = focusOf(ctx);
    for (const c of this.cyclists) {
      c.update(dt, ctx);
      c.syncVisualState(dt, focus);
    }
  }
}
