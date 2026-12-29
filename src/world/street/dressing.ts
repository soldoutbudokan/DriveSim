/**
 * Placement rules for the streetscape: dress one block face of sidewalk
 * with Toronto street furniture, and put street-name blades on corners.
 *
 * Zones (see `sidewalkZones()` in network.ts): on main streets the 1.0 m
 * furnishing zone at the curb takes the poles, trees, rings, bins,
 * hydrants and pay machines (0.5–0.8 m behind the curb face), the clear
 * walk stays open and A-frames sit in the frontage zone against the
 * building line. On residential streets the 1.6 m grass boulevard takes
 * the trees, hydrants and acorn lights; the 1.8 m walk stays clear.
 *
 * Density follows the research benchmark for an 80–100 m Queen W block
 * face: 3–4 light poles, 4–8 post-and-rings (most with bikes), 1–2 bins,
 * one pay machine, one hydrant, 3–6 trees (some pits empty), a TTC stop
 * flag at the corner, 1–2 publication corrals near the stop, 2–4 A-frames.
 *
 * Callers pass the block-face extent [s0, s1] along the edge, excluding the
 * intersections: keep each end ≥ node.radius + 6 m from the node centre —
 * the signal hardware (corner poles, cabinets, red-light cameras) owns the
 * first ~15 m beyond a signalized node.
 */

import * as THREE from 'three';
import { polylineAt } from '../../core/math';
import type { EdgeRT, NodeRT, RoadNetwork } from '../network';
import { SIDEWALK_W } from '../network';
import type { Furniture, PoleRef } from '../furniture';
import { signalCornerPoles } from '../signals';
import { Parts } from './shapes';
import { bladeAssembly, bladeSpecFor } from './streetNames';
import { nodeCorners } from './corners';
import { radiusAt } from './poles';
import type { PitKind } from './items';

/** Sidewalk surface above the road elevation (geometry.ts Y_WALK). */
export const WALK_DY = 0.14;

export interface BlockFaceOpts {
  edge: EdgeRT;
  /** +1 = left of the edge's from→to direction, -1 = right. */
  side: 1 | -1;
  s0: number;
  s1: number;
  kind: 'main' | 'residential';
  /** A TTC streetcar stop at the s1 end of this face (far-side stop). */
  streetcarStop?: boolean;
  rng: () => number;
  /** Place streetlights (default true; turn off if lights are placed elsewhere). */
  lights?: boolean;
  /** Place a hydrant (default true). */
  hydrant?: boolean;
  /** Main streets: shop frontage with A-frames in the frontage zone (default true; false for parks, towers, blank walls). */
  retail?: boolean;
  /** Residential only: a Bike Share station in the boulevard near the s0 end. */
  bikeShare?: boolean;
  /** TTC route number + stop name for the stop flag. */
  route?: string;
  stopName?: string;
}

export interface BlockFaceResult {
  /** Trunk positions for street trees (tree pits on main streets, boulevard on residential). */
  treePits: Array<{ x: number; z: number; y: number }>;
  /** Light / utility poles placed on this face (for span wires, signs, banners). */
  poles: PoleRef[];
}

interface Frame {
  x: number;
  z: number;
  y: number;
  /** Street direction (unit) and the unit vector from the curb toward the road. */
  dx: number;
  dz: number;
  rx: number;
  rz: number;
}

/** Interval book-keeping so items never overlap along the face. */
class Strip {
  private used: Array<[number, number, number, number]> = [];
  /** Reserve [s-a, s+b] at lateral band [l0, l1]; false if it collides. */
  take(s: number, a: number, b: number, l0: number, l1: number): boolean {
    for (const [u0, u1, v0, v1] of this.used) if (s - a < u1 && s + b > u0 && l0 < v1 && l1 > v0) return false;
    this.used.push([s - a, s + b, l0, l1]);
    return true;
  }
}

/**
 * Dress one block face. Returns the tree-pit trunk positions (plant trees
 * there) and the poles placed.
 */
export function dressBlockFace(furn: Furniture, opts: BlockFaceOpts): BlockFaceResult {
  const { edge, side, rng } = opts;
  const s0 = Math.min(opts.s0, opts.s1);
  const s1 = Math.max(opts.s0, opts.s1);
  const half = side > 0 ? edge.halfL : edge.halfR;
  const treePits: Array<{ x: number; z: number; y: number }> = [];
  const poles: PoleRef[] = [];
  const L = s1 - s0;
  if (L < 6) return { treePits, poles };
  const strip = new Strip();
  const main = opts.kind === 'main';
  /** Block lengths (~90 m) on this face: long faces repeat the whole set. */
  const blocks = Math.max(1, Math.round(L / 90));

  /** World frame at distance `s`, `d` metres behind the curb face. */
  const at = (s: number, d: number): Frame => {
    const smp = polylineAt(edge.center, s);
    const off = side * (half + d);
    // left of travel = (dir.z, -dir.x); toward the road from this side = -side·left
    return {
      x: smp.point.x + smp.dir.z * off,
      z: smp.point.z - smp.dir.x * off,
      y: edge.elev(s) + WALK_DY,
      dx: smp.dir.x,
      dz: smp.dir.z,
      rx: -side * smp.dir.z,
      rz: side * smp.dir.x,
    };
  };
  const hRoad = (f: Frame): number => Math.atan2(f.rx, f.rz);
  const hWalk = (f: Frame): number => Math.atan2(-f.rx, -f.rz);
  const hAlong = (f: Frame): number => Math.atan2(f.dx, f.dz);
  /** Heading whose local +X points toward the road. */
  const hXRoad = (f: Frame): number => Math.atan2(-f.rz, f.rx);
  const jitter = (k: number): number => (rng() - 0.5) * k;

  /* ---- light poles: deterministic stations so both sides stagger ---- */
  const lights: Array<{ s: number; pole: PoleRef }> = [];
  if (opts.lights !== false) {
    const step = main ? 32 : 36;
    const phase = side > 0 ? 0 : step / 2;
    const first = s0 + 5 + ((((phase - (s0 + 5)) % step) + step) % step);
    for (let s = first; s <= s1 - 4; s += step) {
      const d = main ? 0.6 : 0.8;
      const f = at(s, d);
      if (!strip.take(s, 0.4, 0.4, 0, 1.2)) continue;
      if (main || rng() < 0.5) furn.streetlight(f.x, f.z, hRoad(f), f.y, false, { curbDist: d });
      else furn.acorn(f.x, f.z, f.y);
      const pole = furn.poles[furn.poles.length - 1];
      poles.push(pole);
      lights.push({ s, pole });
    }
  }

  /* ---- TTC stop at the s1 end (far side of the intersection) ---- */
  let stopS: number | null = null;
  if (opts.streetcarStop && main) {
    stopS = s1 - 3;
    const near = lights.find((l) => Math.abs(l.s - stopS!) < 6);
    const f = at(stopS, 0.55);
    if (near) {
      const fp = at(near.s, 0.6);
      furn.ttcStop(fp.x, fp.z, hXRoad(fp), fp.y, opts.route ?? '501', opts.stopName ?? 'Queen', near.pole);
    } else if (strip.take(stopS, 0.2, 0.2, 0, 1)) {
      furn.ttcStop(f.x, f.z, hXRoad(f), f.y, opts.route ?? '501', opts.stopName ?? 'Queen');
    }
    // publication corral + bin by the stop
    const sc = stopS - 4.5;
    const fc = at(sc, 0.5);
    if (strip.take(sc, 0.7, 0.7, 0, 1)) furn.pubCorral(fc.x, fc.z, hWalk(fc) + Math.PI, fc.y, rng() < 0.5 ? 2 : 4);
  }

  /* ---- trees: main-street pits every 13–17 m (3–6 per 80–100 m face), boulevard trees every 8–11 m ---- */
  {
    const step = main ? 13 + rng() * 4 : 8 + rng() * 3;
    for (let s = s0 + 4 + rng() * 3; s <= s1 - 3; s += step + jitter(2.5)) {
      const d = main ? 0.72 : 0.8;
      if (!strip.take(s, 0.75, 0.75, 0, 1.4)) continue;
      const f = at(s, d);
      if (main) {
        const r = rng();
        const kind: PitKind = r < 0.35 ? 'grate' : r < 0.75 ? 'open' : 'pebble';
        furn.treePit(f.x, f.z, hAlong(f), f.y, kind, kind === 'grate' ? 1.2 : 1.3);
        // ~20 % of pits stand empty (dead tree removed)
        if (rng() > 0.2) treePits.push({ x: f.x, z: f.z, y: f.y });
      } else if (rng() > 0.1) {
        treePits.push({ x: f.x, z: f.z, y: f.y });
      }
    }
  }

  /* ---- hydrant ---- */
  if (opts.hydrant !== false) {
    for (let k = 0, left = blocks; k < 6 * blocks && left > 0; k++) {
      const b = blocks - left;
      const s = s0 + (L * (b + 0.3 + rng() * 0.4)) / blocks;
      if (!strip.take(s, 1.5, 1.5, 0, 0.9)) continue;
      const f = at(s, main ? 0.45 : 0.6);
      furn.hydrant(f.x, f.z, f.y, hRoad(f));
      left--;
    }
  }

  if (main) {
    /* ---- post-and-rings: clusters of 2–4 near the ends + singles ---- */
    const want = (5 + Math.floor(rng() * 4)) * blocks;
    let placed = 0;
    const clusterAt = [s0 + 3 + rng() * 6, s1 - 9 - rng() * 6];
    for (let b = 0; b < blocks * 2 - 1; b++) clusterAt.push(s0 + (L * (b + 0.7 + rng() * 0.6)) / (blocks * 2 - 1 + 0.4));
    for (const c of clusterAt) {
      let s = c;
      const n = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < n && placed < want && s < s1 - 1; i++) {
        if (strip.take(s, 0.55, 0.55, 0, 1.2)) {
          const f = at(s, 0.68);
          const r = rng();
          furn.postRing(f.x, f.z, hAlong(f), f.y, r < 0.3 ? 0 : r < 0.75 ? 1 : 2);
          placed++;
        }
        s += 1.9 + rng() * 1.2;
      }
    }

    /* ---- bins: one near an end, maybe a second mid-block ---- */
    const binS = [rng() < 0.5 ? s0 + 2.5 : s1 - 2.5];
    if (L > 70 && rng() < 0.6) binS.push(s0 + L * 0.55);
    for (let b = 1; b < blocks; b++) binS.push(s0 + (L * (b + rng() * 0.3)) / blocks);
    // publication boxes break up the longer faces
    for (let b = 0; b < blocks; b++) {
      const s = s0 + (L * (b + 0.25 + rng() * 0.5)) / blocks;
      if (rng() < 0.35 || !strip.take(s, 0.9, 0.9, 0, 1)) continue;
      const f = at(s, 0.5);
      furn.pubCorral(f.x, f.z, hWalk(f) + Math.PI, f.y, rng() < 0.5 ? 2 : 4);
    }
    for (const s of binS) {
      for (const ds of [0, 1.5, -1.5, 3, -3]) {
        if (!strip.take(s + ds, 0.65, 0.65, 0, 1)) continue;
        const f = at(s + ds, 0.55);
        furn.bin(f.x, f.z, f.y, hWalk(f));
        break;
      }
    }

    /* ---- Green P pay-by-plate machine mid-block, with a sign on the nearest pole ---- */
    for (let b = 0; b < blocks; b++) for (const ds of [0, 2, -2, 4, -4, 6]) {
      const s = s0 + (L * (b + 0.5)) / blocks + ds;
      if (!strip.take(s, 0.35, 0.35, 0, 0.9)) continue;
      const f = at(s, 0.5);
      furn.greenP(f.x, f.z, hWalk(f), f.y);
      break;
    }

    /* ---- parking / stopping regulation plates on some light poles ---- */
    for (const l of lights) {
      if (rng() < 0.45) continue;
      const f = at(l.s, 0.6);
      // face the drivers on this side (right-hand traffic: side -1 travels +dir)
      const face = side > 0 ? hAlong(f) : hAlong(f) + Math.PI;
      const r = rng();
      const list: Array<['noStopping' | 'parkingPermit' | 'noParkingTimes' | 'payAtMachine', string]> =
        r < 0.4 ? [['noStopping', '7 AM-10 AM|3 PM-7 PM|MON-FRI']] : r < 0.75 ? [['parkingPermit', '1 HR|10 AM-3 PM|7 PM-9 PM'], ['payAtMachine', '']] : [['noParkingTimes', '']];
      furn.poleSigns(l.pole, face, 2.75, list);
    }

    /* ---- A-frames in the frontage zone (building side), shop frontages only ---- */
    const nA = opts.retail === false ? 0 : (2 + Math.floor(rng() * 3)) * blocks;
    for (let i = 0; i < nA; i++) {
      const s = s0 + 3 + rng() * (L - 6);
      if (!strip.take(s, 0.45, 0.45, SIDEWALK_W - 0.8, SIDEWALK_W)) continue;
      const f = at(s, SIDEWALK_W - 0.42);
      furn.aFrame(f.x, f.z, hAlong(f) + jitter(0.4), f.y);
    }
  } else {
    /* ---- residential: a bin near the corner, Bike Share in the boulevard ---- */
    if (rng() < 0.35) {
      const s = s1 - 3;
      if (strip.take(s, 0.65, 0.65, 0, 1)) {
        const f = at(s, 0.6);
        furn.bin(f.x, f.z, f.y, hWalk(f));
      }
    }
    if (opts.bikeShare) {
      const docks = 9 + Math.floor(rng() * 6);
      const len = docks * 0.85 + 1.4;
      const s = s0 + 2;
      if (L > len + 6 && strip.take(s + len / 2, len / 2 + 0.5, len / 2 + 0.5, 0, 1.6)) {
        // docks along the street, bikes angled into the boulevard
        const f = at(s, 1.25);
        furn.bikeShareStation(f.x, f.z, hAlong(f), f.y, docks, 0.8 * (side > 0 ? 1 : -1));
      }
    }
  }
  return { treePits, poles };
}

/* ------------------------------------------------------------------ */
/* whole-network dressing                                              */
/* ------------------------------------------------------------------ */

export interface DressNetworkOpts {
  /** Skip an edge entirely (e.g. edges whose frontage is a park or the DriveTest lot). */
  skipEdge?: (edge: EdgeRT) => boolean;
  /**
   * Which side of a residential edge carries the wooden hydro poles (their
   * cobra heads light that side, so dressBlockFace adds no lights there).
   * Default: side -1, matching props.ts' hydro-pole loop.
   */
  hydroSide?: (edge: EdgeRT) => 1 | -1 | 0;
  /** Residential edges with a Bike Share station (by edge id). */
  bikeShareEdges?: Set<string>;
  /** Main-street sides with shop frontage (A-frames); default every 'city' side. */
  retail?: (edge: EdgeRT, side: 1 | -1) => boolean;
  /** Whether a block face gets its own streetlights (default true; e.g. false where the streetcar poles carry them). */
  lights?(edge: EdgeRT, side: 1 | -1): boolean;
}

/**
 * Dress every 'city' (main street) and 'residential' edge, both sides, with
 * dressBlockFace. Block faces stop short of each node: 14 m past a
 * signalized node's centre beyond its paved radius (the signal corner
 * hardware owns that), 4 m elsewhere. Returns every tree-pit trunk position
 * (plant trees there — they sit in the furnishing zone, so do NOT run them
 * through a "not on the sidewalk" filter) and the poles placed.
 */
export function dressNetwork(net: RoadNetwork, furn: Furniture, rng: () => number, opts: DressNetworkOpts = {}): BlockFaceResult {
  const treePits: Array<{ x: number; z: number; y: number }> = [];
  const poles: PoleRef[] = [];
  const endGap = (n: NodeRT): number => {
    if (n.edges.length <= 1) return 2;
    return n.radius + SIDEWALK_W + (n.def.control === 'signal' ? 8 : 2);
  };
  for (const edge of net.edges.values()) {
    const k = edge.def.kind;
    if (k !== 'city' && k !== 'residential') continue;
    if (opts.skipEdge?.(edge)) continue;
    const s0 = endGap(net.node(edge.def.from));
    const s1 = edge.len - endGap(net.node(edge.def.to));
    if (s1 - s0 < 8) continue;
    const hydro = k === 'residential' ? (opts.hydroSide?.(edge) ?? -1) : 0;
    for (const side of [1, -1] as const) {
      const r = dressBlockFace(furn, {
        edge,
        side,
        s0,
        s1,
        kind: k === 'city' ? 'main' : 'residential',
        rng,
        lights: hydro !== side && (opts.lights?.(edge, side) ?? true),
        retail: k === 'city' ? (opts.retail?.(edge, side) ?? true) : false,
        bikeShare: side === 1 && !!opts.bikeShareEdges?.has(edge.def.id),
      });
      treePits.push(...r.treePits);
      poles.push(...r.poles);
    }
  }
  return { treePits, poles };
}

/* ------------------------------------------------------------------ */
/* street-name blades at corners                                       */
/* ------------------------------------------------------------------ */

function nodeElev(node: NodeRT): number {
  const e = node.edges[0];
  if (!e) return 0;
  return e.def.from === node.def.id ? e.elev(0) : e.elev(e.len);
}

/**
 * Street-name blade assemblies at intersections: two blades at right angles
 * (one per street, each parallel to the street it names) on one or two
 * diagonal corners per intersection, banded to the signal corner pole
 * (above the pedestrian heads) or to a nearby registered pole, else on a
 * new galvanized post.
 */
export function placeStreetNameSigns(net: RoadNetwork, furn: Furniture): void {
  const sigPoles = signalCornerPoles(net);
  for (const node of net.nodes.values()) {
    if (node.edges.length < 3) continue;
    const kinds = node.edges.map((e) => e.def.kind);
    if (!kinds.every((k) => k === 'city' || k === 'residential')) continue;
    const nc = nodeCorners(net, node);
    const ew = nc.legs.get('E') ?? nc.legs.get('W');
    const ns = nc.legs.get('N') ?? nc.legs.get('S');
    if (!ew || !ns || !ew.name || !ns.name || ew.name === ns.name) continue;
    const h = hashStr(node.def.id);
    const first = nc.quads[h % 4];
    const corners = [first];
    if ((h >> 3) % 3 === 0) corners.push(nc.quads.find((q) => q.sx === -first.sx && q.sz === -first.sz)!);
    for (const q of corners) {
      const sp = sigPoles.find((c) => c.nodeId === node.def.id && c.quad.sx === q.sx && c.quad.sz === q.sz);
      let x = q.x;
      let z = q.z;
      let y = nodeElev(node) + WALK_DY;
      let yBase = 2.75;
      let r = 0.045;
      if (sp) {
        x = sp.x;
        z = sp.z;
        y = sp.y;
        yBase = 3.85;
        r = radiusAt(sp.spec, yBase + 0.3);
      } else {
        const near = furn.poles.find((p) => Math.hypot(p.x - q.x, p.z - q.z) < 2.5);
        if (near) {
          x = near.x;
          z = near.z;
          y = near.y;
          r = near.r(yBase + 0.3);
        } else {
          furn.signPole(x, z, y, 3.7);
        }
      }
      // lower blade names the E–W street and runs along x toward the node; upper names the N–S street
      const pairs: Array<{ name: string; axis: 'EW' | 'NS'; dir: [number, number]; y: number }> = [
        { name: ew.name, axis: 'EW', dir: [-q.sx, 0], y: yBase },
        { name: ns.name, axis: 'NS', dir: [0, -q.sz], y: yBase + 0.42 + (bladeHasSecondary(ns.name, x, z) ? 0.1 : 0) },
      ];
      for (const b of pairs) {
        const p = new Parts();
        bladeAssembly(p, bladeSpecFor(b.name, b.axis, x, z));
        // local +X → blade direction; ry with (cos ry, -sin ry) = dir
        const ry = Math.atan2(-b.dir[1], b.dir[0]);
        const sub = new Parts();
        sub.addParts(p, r + 0.01, b.y, 0, 0);
        // stainless bands at the bracket
        sub.add('band', new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.02, 12, 1, true), 0, b.y + 0.08, 0);
        sub.add('band', new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.02, 12, 1, true), 0, b.y + 0.3, 0);
        furn.place(sub, x, y, z, ry);
      }
    }
  }
}

function bladeHasSecondary(name: string, x: number, z: number): boolean {
  return !!bladeSpecFor(name, 'NS', x, z).secondary;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Cast-iron tactile plates at both ends of every crosswalk (at the curb
 * ramp position, 0.2 m behind the curb face), new rusty-orange or aged.
 */
export function placeTactilePlates(net: RoadNetwork, furn: Furniture): void {
  for (const node of net.nodes.values()) {
    if (node.def.noCrosswalk || node.edges.length < 3) continue;
    if (!['signal', 'stop-all', 'minor-stop'].includes(node.def.control)) continue;
    const nc = nodeCorners(net, node);
    const y = nodeElev(node) + WALK_DY;
    for (const leg of nc.legs.values()) {
      if (leg.edge.def.kind !== 'city' && leg.edge.def.kind !== 'residential') continue;
      const along = node.radius + 1.6;
      for (const s of [1, -1] as const) {
        const half = s > 0 ? leg.halfLeft : leg.halfRight;
        // lateral (left of outward) = (oz, -ox)
        const lat = s * (half + 0.12 + 0.3);
        const x = node.def.x + leg.ox * along + leg.oz * lat;
        const z = node.def.z + leg.oz * along - leg.ox * lat;
        const aged = hashStr(`${node.def.id}${leg.dir}${s}`) % 3 !== 0;
        // plate spans the crosswalk width along the leg, 0.6 m deep across the curb line
        furn.tactilePlate(x, z, Math.atan2(leg.ox, leg.oz), y, 2.4, 0.6, aged);
      }
    }
  }
}
