/**
 * Pedestrians: walk the sidewalks, cross at signalized/all-way intersections
 * on the proper phase, and use the Queen St PXO (activating its beacons —
 * vehicles must stop until the crossover is completely clear).
 */

import * as THREE from 'three';
import { mulberry32, polylineAt } from '../core/math';
import type { CityWorld } from '../world/world';
import { sidewalkZones, type EdgeRT } from '../world/network';
import { PXO } from '../world/map';
import type { TrafficContext } from './manager';
import { buildFigure, type Figure } from './figure';
import { SidewalkCrowd } from './people/crowd';

type PedState = 'walk' | 'waitCross' | 'cross' | 'pxoWait' | 'pxoCross';

interface Ped {
  id: string;
  group: THREE.Group;
  fig: Figure;
  state: PedState;
  edge: EdgeRT;
  /** +1 = left sidewalk of from→to, -1 = right. */
  side: 1 | -1;
  s: number;
  dir: 1 | -1;
  speed: number;
  bobT: number;
  x: number;
  z: number;
  /** crossing progress 0..1 */
  crossT: number;
  crossingNode: string | null;
  waitT: number;
  pxoUser: boolean;
  /** Visual: walk/stand blend 0..1, eased body yaw, lateral walking line (m from the curb). */
  walkAmt: number;
  yaw: number;
  lat: number;
  latGoal: number;
}

const COUNT = 16;
/** Sidewalk surface above the road (matches CityWorld.ground). */
const WALK_Y = 0.12;
const ROAD_Y = 0.04;
const TAU = Math.PI * 2;
/** Waiting to cross, people step up to the curb (and the crossing keeps its original length). */
const CURB_WAIT = 1.2;

/** Ambient (visual-only) sidewalk crowd size at density 1. */
const CROWD_BASE = 72;
let crowdDensity = 1;
const systems: PedestrianSystem[] = [];

/**
 * Scale the ambient sidewalk crowd (0 = none, 1 = default ~72 people around
 * the player, 1.5 = rush hour). Gameplay pedestrians are unaffected. Hook to
 * the graphics tier: low 0.35, medium 0.7, high 1, ultra 1.4.
 */
export function setPedestrianDensity(k: number): void {
  crowdDensity = Math.max(0, k);
  for (const s of systems) s.crowd.setCount(CROWD_BASE * crowdDensity);
}

export class PedestrianSystem {
  private peds: Ped[] = [];
  private world: CityWorld;
  private rng = mulberry32(99);
  /** Visual-only crowd that fills the sidewalks around the player. */
  readonly crowd: SidewalkCrowd;
  private allUsers: Array<{ id: string; x: number; z: number }> = [];

  constructor(world: CityWorld, parent: THREE.Group) {
    this.world = world;
    this.crowd = new SidewalkCrowd(world, parent, mulberry32(1234), CROWD_BASE * crowdDensity);
    systems.push(this);
    for (let i = 0; i < COUNT; i++) {
      const fig = buildFigure(this.rng, 0.92 + this.rng() * 0.16);
      const group = fig.root;
      parent.add(group);
      const ped: Ped = {
        id: `ped${i}`,
        group,
        fig,
        state: 'walk',
        edge: world.net.edge('qn3'),
        side: 1,
        s: 10,
        dir: 1,
        speed: 1.1 + this.rng() * 0.5,
        bobT: this.rng() * 10,
        x: 0,
        z: 0,
        crossT: 0,
        crossingNode: null,
        waitT: 0,
        pxoUser: false,
        walkAmt: 1,
        yaw: 0,
        lat: 2.2,
        latGoal: 2.2,
      };
      this.respawn(ped, { x: 0, z: 100 });
      this.peds.push(ped);
    }
  }

  /** Gameplay pedestrians plus the ambient crowd (collision circles; the crowd never leaves the sidewalk). */
  get users(): Array<{ id: string; x: number; z: number }> {
    const out = this.allUsers;
    out.length = 0;
    for (const p of this.peds) out.push(p);
    for (const c of this.crowd.users) out.push(c);
    return out;
  }

  crossingAt(nodeId: string): number {
    let n = 0;
    for (const p of this.peds) if (p.crossingNode === nodeId && (p.state === 'cross' || p.state === 'waitCross')) n++;
    return n;
  }

  private walkableEdges(): EdgeRT[] {
    return [...this.world.net.edges.values()].filter(
      (e) => e.def.kind === 'city' || e.def.kind === 'residential',
    );
  }

  private respawn(ped: Ped, near: { x: number; z: number }): void {
    const edges = this.walkableEdges();
    for (let tries = 0; tries < 20; tries++) {
      const e = edges[Math.floor(this.rng() * edges.length)];
      const s = 8 + this.rng() * Math.max(8, e.len - 16);
      const smp = polylineAt(e.center, s);
      const d = Math.hypot(smp.point.x - near.x, smp.point.z - near.z);
      if (d < 40 || d > 300) continue;
      ped.edge = e;
      ped.s = s;
      ped.side = this.rng() < 0.5 ? 1 : -1;
      ped.dir = this.rng() < 0.5 ? 1 : -1;
      ped.state = 'walk';
      ped.crossingNode = null;
      ped.pxoUser = false;
      this.pickLat(ped);
      ped.lat = ped.latGoal;
      return;
    }
  }

  /** Walk in the clear-walk zone (not the furnishing strip of poles, trees and bins), slightly varied per person. */
  private pickLat(ped: Ped): void {
    const z = sidewalkZones(ped.edge.def.kind);
    ped.latGoal = z.furnish + z.walk * (0.32 + 0.36 * this.rng());
  }

  /** Feet on the sidewalk, stepping down the curb ramp onto the road. */
  private crossY(ped: Ped, off: number): number {
    const half = off > 0 ? ped.edge.halfL : ped.edge.halfR;
    const k = Math.min(1, Math.max(0, (Math.abs(off) - half + 0.1) / 0.6));
    return ROAD_Y + (WALK_Y - ROAD_Y) * k * k * (3 - 2 * k);
  }

  private sidewalkPos(ped: Ped): { x: number; z: number; heading: number } {
    const smp = polylineAt(ped.edge.center, ped.s);
    const off = ped.side * ((ped.side > 0 ? ped.edge.halfL : ped.edge.halfR) + ped.lat);
    return {
      x: smp.point.x + smp.dir.z * off,
      z: smp.point.z - smp.dir.x * off,
      heading: Math.atan2(smp.dir.x * ped.dir, smp.dir.z * ped.dir),
    };
  }

  update(dt: number, ctx: TrafficContext): void {
    const player = ctx.world; // for pxo state
    void player;
    let pxoWaiting = 0;
    let pxoCrossing = 0;

    const focus = (ctx as Partial<{ playerUser: { x: number; z: number } }>).playerUser ?? null;
    this.crowd.update(dt, focus);

    for (const ped of this.peds) {
      const moving = ped.state === 'walk' || ped.state === 'cross' || ped.state === 'pxoCross';
      // foot-planted gait: phase advances with distance walked, blended with the idle stance
      ped.walkAmt += ((moving ? 1 : 0) - ped.walkAmt) * Math.min(1, dt * 4);
      if (moving) ped.bobT += (TAU * ped.speed * dt) / ped.fig.stride(ped.speed);
      const dist = focus ? Math.hypot(ped.x - focus.x, ped.z - focus.z) : 0;
      ped.group.visible = dist < 170;
      ped.fig.setDistance(dist);
      ped.fig.tick(dt);
      ped.fig.walk(ped.bobT, ped.walkAmt, ped.speed);

      if (ped.state === 'walk') {
        ped.s += ped.dir * ped.speed * dt;
        // drift onto the walking line (after a crossing, or a new block face)
        ped.lat += (ped.latGoal - ped.lat) * Math.min(1, dt * 0.8);
        const pos = this.sidewalkPos(ped);
        ped.x = pos.x;
        ped.z = pos.z;
        ped.group.position.set(pos.x, WALK_Y, pos.z);
        this.face(ped, pos.heading, dt);

        // PXO opportunity
        if (ped.edge.def.id === PXO.edgeId && !ped.pxoUser && Math.abs(ped.s - PXO.s) < 1.6 && this.rng() < 0.012) {
          ped.state = 'pxoWait';
          ped.waitT = 1.4;
          ped.pxoUser = true;
        }

        // reached the end of the block?
        if (ped.s < 6 || ped.s > ped.edge.len - 6) {
          const nodeId = ped.s < 6 ? ped.edge.def.from : ped.edge.def.to;
          const node = this.world.net.node(nodeId);
          const canCross = (node.def.control === 'signal' || node.def.control === 'stop-all') && this.rng() < 0.4;
          if (canCross) {
            ped.state = 'waitCross';
            ped.crossingNode = nodeId;
            ped.crossT = 0;
            ped.waitT = 0;
          } else {
            // continue onto a random connected edge
            const options = node.edges.filter((e) => e !== ped.edge && (e.def.kind === 'city' || e.def.kind === 'residential'));
            if (options.length && this.rng() < 0.8) {
              const next = options[Math.floor(this.rng() * options.length)];
              const atStart = next.def.from === nodeId;
              ped.edge = next;
              ped.s = atStart ? 7 : next.len - 7;
              ped.dir = atStart ? 1 : -1;
              ped.side = this.rng() < 0.5 ? 1 : -1;
              this.pickLat(ped);
            } else {
              ped.dir = -ped.dir as 1 | -1;
              ped.s += ped.dir * 2;
            }
          }
        }
      } else if (ped.state === 'waitCross') {
        const nodeId = ped.crossingNode!;
        // cross my own street at this corner: allowed on the cross-street's green
        const axis = Math.abs(Math.sin(this.headingOfEdge(ped.edge))) > 0.7 ? 'ew' : 'ns';
        const node = this.world.net.node(nodeId);
        const ok =
          node.def.control === 'signal'
            ? this.world.signals.pedPhase(nodeId, axis === 'ns' ? 'ns' : 'ew', ctx.simTime)
            : (ped.waitT += dt) > 0.8;
        if (ok) {
          ped.state = 'cross';
          ped.crossT = 0;
        } else {
          // waiting at the corner: step up to the curb and face the crossing
          ped.lat += (CURB_WAIT - ped.lat) * Math.min(1, dt * 1.2);
          const pos = this.sidewalkPos(ped);
          ped.x = pos.x;
          ped.z = pos.z;
          ped.group.position.set(pos.x, WALK_Y, pos.z);
          const smp = polylineAt(ped.edge.center, ped.s);
          this.face(ped, Math.atan2(smp.dir.z * -ped.side, -smp.dir.x * -ped.side), dt);
        }
      } else if (ped.state === 'cross') {
        const width = ped.edge.halfL + ped.edge.halfR + 2 * ped.lat;
        ped.crossT += (ped.speed * dt) / width;
        const sEnd = ped.s < ped.edge.len / 2 ? Math.max(ped.s, 7) : Math.min(ped.s, ped.edge.len - 7);
        const smp = polylineAt(ped.edge.center, sEnd);
        const startOff = ped.side * ((ped.side > 0 ? ped.edge.halfL : ped.edge.halfR) + ped.lat);
        const endOff = -ped.side * ((ped.side > 0 ? ped.edge.halfR : ped.edge.halfL) + ped.lat);
        const off = startOff + (endOff - startOff) * Math.min(ped.crossT, 1);
        ped.x = smp.point.x + smp.dir.z * off;
        ped.z = smp.point.z - smp.dir.x * off;
        ped.group.position.set(ped.x, this.crossY(ped, off), ped.z);
        this.face(ped, Math.atan2(smp.dir.z * -ped.side, -smp.dir.x * -ped.side), dt);
        if (ped.crossT >= 1) {
          ped.side = -ped.side as 1 | -1;
          ped.state = 'walk';
          ped.crossingNode = null;
        }
      } else if (ped.state === 'pxoWait') {
        pxoWaiting++;
        ped.waitT -= dt;
        // line up on the crossover at the curb, facing the road
        ped.s += (PXO.s - ped.s) * Math.min(1, dt * 2.5);
        ped.lat += (CURB_WAIT - ped.lat) * Math.min(1, dt * 2.5);
        const pos = this.sidewalkPos(ped);
        ped.x = pos.x;
        ped.z = pos.z;
        ped.group.position.set(pos.x, WALK_Y, pos.z);
        const smpW = polylineAt(ped.edge.center, ped.s);
        this.face(ped, Math.atan2(smpW.dir.z * -ped.side, -smpW.dir.x * -ped.side), dt);
        if (ped.waitT <= 0) {
          ped.state = 'pxoCross';
          ped.crossT = 0;
        }
      } else if (ped.state === 'pxoCross') {
        pxoCrossing++;
        const width = ped.edge.halfL + ped.edge.halfR + 2 * ped.lat;
        ped.crossT += (ped.speed * 0.9 * dt) / width;
        const smp = polylineAt(ped.edge.center, PXO.s);
        const startOff = ped.side * ((ped.side > 0 ? ped.edge.halfL : ped.edge.halfR) + ped.lat);
        const endOff = -ped.side * ((ped.side > 0 ? ped.edge.halfR : ped.edge.halfL) + ped.lat);
        const off = startOff + (endOff - startOff) * Math.min(ped.crossT, 1);
        ped.x = smp.point.x + smp.dir.z * off;
        ped.z = smp.point.z - smp.dir.x * off;
        ped.group.position.set(ped.x, this.crossY(ped, off), ped.z);
        this.face(ped, Math.atan2(smp.dir.z * -ped.side, -smp.dir.x * -ped.side), dt);
        if (ped.crossT >= 1) {
          ped.side = -ped.side as 1 | -1;
          ped.state = 'walk';
        }
      }

      // recycle far-away peds
      const dp = Math.hypot(ped.x - ctx.world.pxo.x, ped.z - ctx.world.pxo.z);
      void dp;
    }

    // PXO beacon state: active while anyone waits or crosses
    this.world.pxo.active = pxoWaiting > 0 || pxoCrossing > 0;
    this.world.pxo.occupied = pxoCrossing;
  }

  /** Ease the body toward a heading (no instant 180° snaps when turning back). */
  private face(ped: Ped, heading: number, dt: number): void {
    let d = heading - ped.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    ped.yaw += d * Math.min(1, dt * 7);
    ped.group.rotation.y = ped.yaw;
  }

  private headingOfEdge(edge: EdgeRT): number {
    const a = edge.center[0];
    const b = edge.center[edge.center.length - 1];
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  /** Rain on/off: people carrying umbrellas open them (gameplay pedestrians and the crowd). */
  setRain(on: boolean): void {
    for (const p of this.peds) p.fig.setRain(on);
    this.crowd.setRain(on);
  }

  /** Re-seed pedestrians around a position (mode changes). */
  reseed(near: { x: number; z: number }): void {
    for (const ped of this.peds) this.respawn(ped, near);
    this.crowd.reseed(near);
  }
}
