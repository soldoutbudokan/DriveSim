/**
 * The Queen St streetcar: loops the streetcar route on the track (innermost)
 * lanes, dwells at stops with doors open — while doors are open, same-
 * direction traffic must stop behind the rear doors (enforced for AI via
 * occupancy blockers; the coaching engine grades the player).
 *
 * Visual: a 30.2 m, five-section TTC Flexity Outlook whose bogies are placed
 * on the track centreline behind/ahead of the agent position, so the body
 * articulates through curves (see vehicle/flexity.ts).
 */

import * as THREE from 'three';
import { polylineAt } from '../core/math';
import { buildFlexity, FLEXITY_LENGTH, FLEXITY_WIDTH, type FlexityVisual, type TrackPose } from '../vehicle/flexity';
import type { CityWorld } from '../world/world';
import type { Lane } from '../world/network';
import { STREETCAR_ROUTE, STREETCAR_STOPS } from '../world/map';
import { TrafficCar } from './agent';
import type { TrafficContext } from './manager';
import type { RoadUser } from './types';

/** Destination signs per direction of travel along the route (F = eastbound). */
const SIGN_EAST = { route: '501', top: 'QUEEN', bottom: 'TO NEVILLE PARK' };
const SIGN_WEST = { route: '501', top: 'QUEEN', bottom: 'TO LONG BRANCH' };

export class Streetcar extends TrafficCar {
  doorsOpen = false;
  /** Set true for one poll when doors close (engine plays the bell). */
  bellPending = false;
  private dwell = 0;
  private stopsInLane: number[] = [];
  private stopsDone = new Set<number>();
  private visual: FlexityVisual;
  private world: CityWorld;
  private readonly sampler = (offset: number, out: TrackPose): void => this.sampleTrack(offset, out);

  constructor(world: CityWorld, parent: THREE.Group) {
    const lanes: Lane[] = [];
    for (const id of STREETCAR_ROUTE) {
      const l = world.net.laneById(`${id}:F0`);
      if (l) lanes.push(l);
    }
    for (const id of [...STREETCAR_ROUTE].reverse()) {
      const l = world.net.laneById(`${id}:B0`);
      if (l) lanes.push(l);
    }
    super(lanes[0], 16, FLEXITY_LENGTH / 2, FLEXITY_WIDTH / 2, 'streetcar');
    this.world = world;
    this.routePlan = lanes;
    this.noLaneChange = true;
    this.vCap = 9.5;
    this.kindName = 'streetcar';
    this.visual = buildFlexity({ sign: SIGN_EAST });
    parent.add(this.visual.root);
    this.refreshStops();
    this.syncVisual(0);
  }

  protected override onLaneAdvanced(): void {
    this.refreshStops();
  }

  private refreshStops(): void {
    this.stopsInLane = [];
    this.stopsDone.clear();
    for (const st of STREETCAR_STOPS) {
      if (st.edgeId !== this.lane.edge.def.id) continue;
      this.stopsInLane.push(this.lane.dir === 1 ? st.s : this.lane.len - st.s);
    }
    this.stopsInLane.sort((a, b) => a - b);
  }

  override update(dt: number, ctx: TrafficContext): void {
    if (this.doorsOpen) {
      this.dwell -= dt;
      this.speed = 0;
      if (this.dwell <= 0) {
        this.doorsOpen = false;
        this.bellPending = true;
      }
      this.syncVisual(dt);
      return;
    }

    // approach a stop?
    const nextStop = this.stopsInLane.find((s, i) => !this.stopsDone.has(i) && s > this.s - 1);
    if (nextStop !== undefined) {
      const d = nextStop - this.s;
      if (d < 1.2 && this.speed < 0.4) {
        const idx = this.stopsInLane.indexOf(nextStop);
        this.stopsDone.add(idx);
        this.doorsOpen = true;
        this.dwell = 6.5 + Math.random() * 3;
        this.syncVisual(dt);
        return;
      }
      if (d < 40) {
        // brake for the stop (virtual leader)
        const a = Math.min(-0.2, -(this.speed * this.speed) / (2 * Math.max(d - 1, 0.4)));
        if (a < -0.25) {
          this.speed = Math.max(0, this.speed + Math.max(a, -2.6) * dt);
          this.s += this.speed * dt;
          this.syncVisual(dt);
          return;
        }
      }
    }

    super.update(dt, ctx);
    this.syncVisual(dt);
  }

  /**
   * Track centreline pose `offset` metres along the route from the car
   * centre: walks into the neighbouring route lanes; at the route ends
   * (where the agent turns back onto the opposite track) it extrapolates
   * the lane straight instead, so the body never folds over the U-turn.
   */
  private sampleTrack(offset: number, out: TrackPose): void {
    const plan = this.routePlan;
    let lane = this.lane;
    let idx = this.planIdx;
    let s = Math.min(this.s, lane.len) + offset;
    if (plan) {
      const n = plan.length;
      while (s > lane.len) {
        const next = plan[(idx + 1) % n];
        if (next.edge === lane.edge && next.dir !== lane.dir) break;
        s -= lane.len;
        idx = (idx + 1) % n;
        lane = next;
      }
      while (s < 0) {
        const prev = plan[(idx - 1 + n) % n];
        if (prev.edge === lane.edge && prev.dir !== lane.dir) break;
        idx = (idx - 1 + n) % n;
        lane = prev;
        s += lane.len;
      }
    }
    // heading from the axle pair (±0.9 m) so the bogie yaws smoothly through polyline vertices
    const at = (q: number): { x: number; z: number } => {
      const c = Math.min(Math.max(q, 0), lane.len);
      const smp = polylineAt(lane.poly, c);
      return { x: smp.point.x + smp.dir.x * (q - c), z: smp.point.z + smp.dir.z * (q - c) };
    };
    const p = at(s);
    const a = at(s - 0.9);
    const b = at(s + 0.9);
    out.x = p.x;
    out.z = p.z;
    out.heading = Math.atan2(b.x - a.x, b.z - a.z);
    const sEdge = lane.dir === 1 ? s : lane.edge.len - s;
    out.y = lane.edge.elev(Math.min(Math.max(sEdge, 0), lane.edge.len));
  }

  private syncVisual(dt: number): void {
    this.visual.setPose(this.sampler);
    this.visual.update(dt, { doorsOpen: this.doorsOpen, braking: this.braking || this.speed < 0.05 });
    const east = this.lane.dir === 1;
    const sg = east ? SIGN_EAST : SIGN_WEST;
    this.visual.setSign(sg.route, sg.top, sg.bottom);
  }

  /** Own occupancy + a blocker on the adjacent same-direction lane while doors are open. */
  addOccupancy(cb: (laneId: string, s: number, u: RoadUser) => void): void {
    cb(this.lane.id, this.s, this.user);
    if (this.doorsOpen) {
      const adjacent = this.world.net.lanes.find(
        (l) => l.edge === this.lane.edge && l.dir === this.lane.dir && l.kind === 'drive' && l.index !== this.lane.index,
      );
      if (adjacent) {
        cb(adjacent.id, this.s - this.user.halfL - 2.5, {
          id: 'streetcar-door-blocker',
          kind: 'blocker',
          x: this.user.x,
          z: this.user.z,
          heading: this.user.heading,
          speed: 0,
          halfL: 0.5,
          halfW: 1,
          laneId: adjacent.id,
          s: this.s - this.user.halfL - 2.5,
        });
      }
    }
  }
}
