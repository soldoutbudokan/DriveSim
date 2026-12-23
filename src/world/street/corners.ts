/**
 * Intersection corner geometry shared by the signal layout and the street
 * name signs. Each leg of a node is snapped to a compass direction; the four
 * corner quadrants get a pole position set back behind BOTH curbs (so it
 * stands on the corner of the two sidewalks, between the crosswalks), and
 * each approach knows its far-right / far-left quadrant.
 */

import type { EdgeRT, NodeRT, RoadNetwork } from '../network';
import { compassOf } from '../network';

export type Dir4 = 'N' | 'E' | 'S' | 'W';

export interface Leg {
  dir: Dir4;
  edge: EdgeRT;
  /** Outward unit vector from the node along the leg. */
  ox: number;
  oz: number;
  /** Paved half-widths to the left / right of the OUTWARD direction. */
  halfLeft: number;
  halfRight: number;
  name: string;
}

export interface Quadrant {
  /** +1 east / -1 west, +1 south / -1 north. */
  sx: 1 | -1;
  sz: 1 | -1;
  x: number;
  z: number;
}

export interface NodeCorners {
  node: NodeRT;
  legs: Map<Dir4, Leg>;
  /** Half-width of the N/S street on the east/west side, E/W street on the south/north side. */
  quads: Quadrant[];
}

export const DIR_VEC: Record<Dir4, [number, number]> = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };

/** Distance a corner pole stands back from each curb face. */
export const CORNER_SETBACK = 0.75;

function legOf(node: NodeRT, e: EdgeRT): Leg {
  const atStart = e.def.from === node.def.id;
  const pts = e.center;
  const a = atStart ? pts[0] : pts[pts.length - 1];
  const b = atStart ? pts[1] : pts[pts.length - 2];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const L = Math.hypot(dx, dz) || 1;
  const ox = dx / L;
  const oz = dz / L;
  const dir = compassOf(Math.atan2(ox, oz)) as Dir4;
  return {
    dir,
    edge: e,
    ox,
    oz,
    // edge halfL is left of from→to; seen outward from the 'to' end it is on the right
    halfLeft: atStart ? e.halfL : e.halfR,
    halfRight: atStart ? e.halfR : e.halfL,
    name: e.def.name,
  };
}

/** Half-width of a leg on the side pointing toward world direction (px, pz). */
export function legHalfToward(leg: Leg, px: number, pz: number): number {
  // left of outward (ox, oz) is (oz, -ox)
  return px * leg.oz - pz * leg.ox > 0 ? leg.halfLeft : leg.halfRight;
}

export function nodeCorners(net: RoadNetwork, node: NodeRT, setback = CORNER_SETBACK): NodeCorners {
  const legs = new Map<Dir4, Leg>();
  for (const e of node.edges) {
    const l = legOf(node, e);
    const prev = legs.get(l.dir);
    if (!prev || Math.max(l.halfLeft, l.halfRight) > Math.max(prev.halfLeft, prev.halfRight)) legs.set(l.dir, l);
  }
  void net;
  const quads: Quadrant[] = [];
  for (const sx of [1, -1] as const) {
    for (const sz of [1, -1] as const) {
      // N/S street half-width on the sx side: from the leg in direction sz (else its opposite)
      const ns = legs.get(sz > 0 ? 'S' : 'N') ?? legs.get(sz > 0 ? 'N' : 'S');
      const ew = legs.get(sx > 0 ? 'E' : 'W') ?? legs.get(sx > 0 ? 'W' : 'E');
      const wx = ns ? legHalfToward(ns, sx, 0) : 4;
      const wz = ew ? legHalfToward(ew, 0, sz) : 4;
      quads.push({ sx, sz, x: node.def.x + sx * (wx + setback), z: node.def.z + sz * (wz + setback) });
    }
  }
  return { node, legs, quads };
}

export function quadAt(nc: NodeCorners, sx: number, sz: number): Quadrant {
  return nc.quads.find((q) => q.sx === sx && q.sz === sz)!;
}

/** Far-right and far-left quadrants for traffic travelling in compass direction `travel`. */
export function farQuads(nc: NodeCorners, travel: Dir4): { right: Quadrant; left: Quadrant } {
  const [fx, fz] = DIR_VEC[travel];
  // right of travel = (-fz, fx) in this x-east/z-south frame
  const rx = -fz;
  const rz = fx;
  const right = quadAt(nc, Math.sign(fx + rx) || 1, Math.sign(fz + rz) || 1);
  const left = quadAt(nc, Math.sign(fx - rx) || 1, Math.sign(fz - rz) || 1);
  return { right, left };
}

export const OPPOSITE: Record<Dir4, Dir4> = { N: 'S', S: 'N', E: 'W', W: 'E' };
