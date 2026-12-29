/**
 * CityWorld: assembles the network, geometry, signals and props into the
 * drivable district, implements the engine's WorldBase (ground/limits/
 * location/spawn) and exposes the richer queries used by AI traffic, the
 * coaching engine and the examiner (signal state per lane, zones, PXO state,
 * maneuver locations, parking-gap geometry).
 */

import * as THREE from 'three';
import { nearestOnPolyline, polylineAt, headingOf, type V2 } from '../core/math';
import { CollisionWorld } from '../physics/collision';
import type { GroundSample, VehiclePose } from '../vehicle/vehicle';
import type { WorldBase } from '../core/engine';
import { RoadNetwork, type Lane, SIDEWALK_W } from './network';
import { buildMapDefs, LOT_RECT, MANEUVERS, PARKING_BAYS, PXO, SPAWNS, ZONES, type ZoneDef } from './map';
import { buildRoadGeometry, type RoadGroup } from './geometry';
import { junctionPaved } from './road/layout';
import { ROAD_CANYON_AMBIENT } from './road/surfaces';
import { SignalSystem, type LightState } from './signals';
import { syncKit } from './kit';
import { fuseTiles } from '../render/tileFuse';
import { finishLampField } from '../render/lampField';
import { cutGroundUnderRoads } from './road/groundMask';
import { buildProps, type PropsResult } from './props';
import { ExpressTraffic, expressNetwork } from './express';
import { buildFarCity, type FarCityHandle } from './landmarks';

export interface ManeuverSpot {
  x: number;
  z: number;
  heading: number;
  edgeId: string;
  s: number;
}

export interface PxoState {
  x: number;
  z: number;
  heading: number;
  /** A pedestrian is waiting or crossing. */
  active: boolean;
  /** Number of pedestrians currently on the crossing. */
  occupied: number;
}

export class CityWorld implements WorldBase {
  readonly group = new THREE.Group();
  readonly collision = new CollisionWorld();
  readonly net: RoadNetwork;
  readonly signals: SignalSystem;
  readonly props: PropsResult;
  readonly pxo: PxoState;
  private roads: RoadGroup;
  /** Lake, islands, CN Tower, skyline, backdrop city and 401 dressing. */
  private far: FarCityHandle;
  private expressRoads: RoadGroup;
  private express: ExpressTraffic;
  readonly zones: ZoneDef[] = ZONES;

  constructor() {
    const t0 = performance.now();
    const defs = buildMapDefs();
    this.net = new RoadNetwork(defs.nodes, defs.edges);
    const t1 = performance.now();
    this.roads = buildRoadGeometry(this.net);
    this.group.add(this.roads);
    const t2 = performance.now();
    this.signals = new SignalSystem(this.net);
    this.group.add(this.signals.group);
    const t3 = performance.now();
    this.props = buildProps(this.net, this.collision);
    this.group.add(this.props.group);
    // the 401 express lanes: scenery with its own private road network
    const express = expressNetwork();
    this.expressRoads = buildRoadGeometry(express);
    this.group.add(this.expressRoads);
    cutGroundUnderRoads(this.props.ground, [this.roads, this.expressRoads]);
    this.express = new ExpressTraffic();
    this.group.add(this.express.group);
    this.far = buildFarCity(this.net, express);
    this.group.add(this.far.group);
    finishLampField(); // the 401's lamps joined after the city's
    const t4 = performance.now();
    console.info(`DriveSim world built in ${Math.round(t4 - t0)} ms (network ${Math.round(t1 - t0)}, roads ${Math.round(t2 - t1)}, signals ${Math.round(t3 - t2)}, props ${Math.round(t4 - t3)})`);

    const pxoEdge = this.net.edge(PXO.edgeId);
    const smp = polylineAt(pxoEdge.center, PXO.s);
    this.pxo = { x: smp.point.x, z: smp.point.z, heading: headingOf(smp.dir), active: false, occupied: 0 };
    this.signals.buildPxo(this.pxo.x, this.pxo.z, this.pxo.heading);
    fuseTiles(this.group, [this.express.group, this.props.parked.group]);
    // (the PXO's zebra, borders and shark teeth are painted by the road geometry)
  }

  /* ---------------- WorldBase ---------------- */

  ground(x: number, z: number): GroundSample {
    // practice lot pad
    if (x >= LOT_RECT.x0 && x <= LOT_RECT.x1 && z >= LOT_RECT.z0 && z <= LOT_RECT.z1) {
      return { height: 0, mu: 1.0, offRoad: false, dragExtra: 0 };
    }
    const edges = this.net.edgesNear(x, z);
    let bestRoad: { h: number } | null = null;
    let bestWalk: { h: number } | null = null;
    for (const e of edges) {
      const near = nearestOnPolyline(e.center, { x, z });
      const onRoad = near.lateral <= e.halfL + 0.05 && near.lateral >= -e.halfR - 0.05;
      if (onRoad) {
        const h = e.elev(near.s);
        if (!bestRoad || h > bestRoad.h) bestRoad = { h };
      } else if (near.lateral <= e.halfL + SIDEWALK_W && near.lateral >= -e.halfR - SIDEWALK_W) {
        const h = e.elev(near.s) + 0.12;
        if (!bestWalk || h > bestWalk.h) bestWalk = { h };
      }
    }
    // intersections: the drawn junction surface (curb returns) where there is one,
    // else a disc around the node
    if (!bestRoad) {
      for (const e of edges) {
        for (const nid of [e.def.from, e.def.to]) {
          const n = this.net.node(nid);
          const d = Math.hypot(x - n.def.x, z - n.def.z);
          if (junctionPaved(this.net, n, x, z) ?? d <= n.radius + 0.6) {
            bestRoad = { h: 0 };
            break;
          }
        }
        if (bestRoad) break;
      }
    }
    if (bestRoad) return { height: bestRoad.h, mu: 1.0, offRoad: false, dragExtra: 0 };
    if (bestWalk) return { height: bestWalk.h, mu: 0.85, offRoad: true, dragExtra: 250 };
    return { height: 0, mu: 0.55, offRoad: true, dragExtra: 750 };
  }

  speedLimitAt(x: number, z: number): number {
    for (const zone of this.zones) {
      if (x >= zone.x0 && x <= zone.x1 && z >= zone.z0 && z <= zone.z1) return zone.limit;
    }
    const hit = this.net.nearestLane({ x, z }, undefined, 16);
    return hit ? hit.lane.speed : 50;
  }

  zoneAt(x: number, z: number): ZoneDef | null {
    for (const zone of this.zones) {
      if (x >= zone.x0 && x <= zone.x1 && z >= zone.z0 && z <= zone.z1) return zone;
    }
    return null;
  }

  locationAt(x: number, z: number): { street: string; area: string } {
    if (x >= LOT_RECT.x0 && x <= LOT_RECT.x1 && z >= LOT_RECT.z0 && z <= LOT_RECT.z1) {
      return { street: 'DriveTest Centre', area: 'North End' };
    }
    const hit = this.net.nearestLane({ x, z }, undefined, 26);
    if (!hit) return { street: '—', area: '' };
    return { street: hit.lane.edge.def.name, area: hit.lane.edge.def.area };
  }

  laneAt(x: number, z: number, heading: number): { heading: number; lateral: number } | null {
    const hit = this.net.nearestLane({ x, z }, heading, 6);
    return hit ? { heading: headingOf(hit.dir), lateral: hit.lateral } : null;
  }

  spawn(): VehiclePose {
    const lane = this.net.laneById(`${SPAWNS.freeRoam.edgeId}:F${SPAWNS.freeRoam.lane}`);
    if (!lane) return { x: 0, z: 0, heading: 0 };
    const smp = polylineAt(lane.poly, SPAWNS.freeRoam.s);
    return { x: smp.point.x, z: smp.point.z, heading: headingOf(smp.dir) };
  }

  examSpawn(): VehiclePose {
    return { x: SPAWNS.examStart.x, z: SPAWNS.examStart.z, heading: SPAWNS.examStart.heading };
  }

  onPropHit(ref: unknown): void {
    const cone = this.props.cones[ref as number];
    if (cone && !cone.knocked) {
      cone.knocked = true;
      cone.t = 0;
      this.collision.removeCircle(cone.collider);
    }
  }

  setNight(f: number): void {
    this.props.setNight(f);
    this.far.setNight(f);
    this.express.setNight(f);
    syncKit();
  }

  /**
   * With the street reflection probe the environment already contains the
   * facades, so the roads' sky-only canyon correction is mostly not needed.
   */
  setCityProbe(active: boolean): void {
    ROAD_CANYON_AMBIENT.value = active ? 0.12 : 0.45;
  }

  /** Rain sheen on asphalt / paint (0..1). */
  setWetness(f: number): void {
    this.roads.setWetness?.(f);
    this.expressRoads.setWetness?.(f);
    // rain means overcast: the lake goes from slate blue to steel grey
    this.far.setOvercast(f);
  }

  /** Snow cover on grass, salt/slush on the roads (0..1). */
  setSnow(f: number): void {
    this.props.setSnow(f);
    this.roads.setSnow?.(f);
    this.expressRoads.setSnow?.(f);
  }

  viewFrom(x: number, z: number): void {
    this.props.parked.update(x, z);
    this.express.view(x, z);
  }

  update(dt: number, simTime: number): void {
    this.signals.update(simTime);
    this.express.update(dt);
    this.signals.setPxoActive(this.pxo.active);
    for (const cone of this.props.cones) {
      if (cone.knocked && cone.t < 1) {
        cone.t = Math.min(1, cone.t + dt * 3);
        cone.mesh.rotation.z = (cone.t * Math.PI) / 2.2;
        cone.mesh.position.y = 0.3 - cone.t * 0.18;
        cone.sync();
      }
    }
  }

  /* ---------------- rich queries (AI / coaching / examiner) ---------------- */

  /** Signal state for a lane approaching its end node (null if not signalized). */
  signalForLane(lane: Lane, simTime: number): LightState | null {
    if (this.net.approachControl(lane) !== 'signal') return null;
    const h = this.net.laneHeading(lane, lane.len - 3);
    return this.signals.stateFor(lane.toNode, h, simTime);
  }

  maneuverSpot(key: keyof typeof MANEUVERS): ManeuverSpot {
    const m = MANEUVERS[key];
    const edge = this.net.edge(m.edgeId);
    const smp = polylineAt(edge.center, m.s);
    return { x: smp.point.x, z: smp.point.z, heading: headingOf(smp.dir), edgeId: m.edgeId, s: m.s };
  }

  /** Geometry of the parallel-parking gap (curb side, target box). */
  parkingGap(): { center: V2; heading: number; curbOffset: number; length: number; laneOffset: number } {
    const edge = this.net.edge(PARKING_BAYS.edgeId);
    const sMid = (PARKING_BAYS.gap0 + PARKING_BAYS.gap1) / 2;
    const smp = polylineAt(edge.center, sMid);
    const laneW = edge.laneW;
    const off = -(laneW + 2.3 / 2 + 0.15);
    return {
      center: { x: smp.point.x + smp.dir.z * off, z: smp.point.z - smp.dir.x * off },
      heading: headingOf(smp.dir),
      curbOffset: -(laneW + 2.3 + 0.15),
      length: PARKING_BAYS.gap1 - PARKING_BAYS.gap0,
      laneOffset: off,
    };
  }
}
