/**
 * Road layout: the pure-geometry half of the road builder (no three.js).
 *
 *  - `EdgePath`: arc-length sampling of an edge centreline with mitred
 *    normals at interior vertices, shared by every ribbon and marking so they
 *    line up exactly.
 *  - `crossSection()`: the strips across an edge (lanes, bike, parking,
 *    gutter margin, highway shoulders, the streetcar track allowance).
 *  - `computeLayout()`: per-node junction geometry for urban intersections —
 *    edges sorted by angle, curb returns (fillets) between adjacent legs,
 *    straight and outside (reflex) corners, cul-de-sac bulbs — giving each
 *    leg the distance where its own road surface (mouth) and sidewalks (cut)
 *    start, the paved junction polygon, the curb path + outer boundary of
 *    each corner sidewalk, crosswalk positions and curb-ramp locations.
 *  - `junctionPaved()`: point-in-polygon test against the junction polygon,
 *    used by CityWorld.ground() so physics agrees with the drawn curb returns.
 */

import { type V2 } from '../../core/math';
import { BIKE_W, PARK_W, SIDEWALK_W, type EdgeKind, type EdgeRT, type NodeRT, type RoadNetwork } from '../network';
import { LOT_RECT, PXO } from '../map';

/* ------------------------------------------------------------------ */
/* constants shared by the builders                                    */
/* ------------------------------------------------------------------ */

/** Asphalt top above the y=0 datum (physics ground is 0). */
export const ROAD_Y = 0.02;
/** Curb reveal: old downtown curbs are buried by overlays to ~120 mm. */
export const CURB_REVEAL = 0.12;
/** Sidewalk top (physics walk height = 0.12 above the road datum). */
export const WALK_Y = ROAD_Y + CURB_REVEAL;
/** Width of the curb's top (the sidewalk surface starts behind it). */
export const CURB_TOP = 0.15;
/** Curb-return radius at urban corners (old-city corners are tight). Must stay < SIDEWALK_W. */
export const CORNER_R = 3.0;
/** Radius used to round the outside of bends (convex paved corners). */
export const OUTSIDE_R = 2.5;
/** TTC broad gauge 1,495 mm; track centres ±1.65 m from the road centreline. */
export const GAUGE = 1.495;
export const TRACK_OFFSET = 1.65;
/** Concrete track allowance: outer rails + ~0.56 m margins → ~5.9 m band. */
export const TRACKBED_HALF = TRACK_OFFSET + GAUGE / 2 + 0.56;
/** Crosswalk width (bar length) and its offset from the stop bar. */
export const CROSSWALK_W = 3.5;
/** Stop bar width (along travel). */
export const STOP_BAR_W = 0.45;

const STRAIGHT_TOL = (16 * Math.PI) / 180;

/* ------------------------------------------------------------------ */
/* small vector helpers                                                */
/* ------------------------------------------------------------------ */

const add = (a: V2, b: V2, k = 1): V2 => ({ x: a.x + b.x * k, z: a.z + b.z * k });
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, z: a.z - b.z });
const dot = (a: V2, b: V2): number => a.x * b.x + a.z * b.z;
const len = (a: V2): number => Math.hypot(a.x, a.z);
const unit = (a: V2): V2 => {
  const l = len(a) || 1;
  return { x: a.x / l, z: a.z / l };
};
/** Left normal of a direction (x = east, z = south): facing +z, left is +x. */
export const leftOf = (d: V2): V2 => ({ x: d.z, z: -d.x });

/** p1 + d1·t1 = p2 + d2·t2 → [t1, t2], or null for parallel lines. */
export function intersectLines(p1: V2, d1: V2, p2: V2, d2: V2): [number, number] | null {
  const den = d1.x * d2.z - d1.z * d2.x;
  if (Math.abs(den) < 1e-6) return null;
  const rx = p2.x - p1.x;
  const rz = p2.z - p1.z;
  return [(rx * d2.z - rz * d2.x) / den, (rx * d1.z - rz * d1.x) / den];
}

/** Points on an arc around c from a to b (inclusive), turning the short way. */
function arcPts(c: V2, a: V2, b: V2, maxStep: number): V2[] {
  const r = len(sub(a, c));
  const a0 = Math.atan2(a.z - c.z, a.x - c.x);
  const a1 = Math.atan2(b.z - c.z, b.x - c.x);
  let da = a1 - a0;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  const n = Math.max(2, Math.ceil(Math.abs(da) / maxStep));
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + (da * i) / n;
    out.push({ x: c.x + Math.cos(t) * r, z: c.z + Math.sin(t) * r });
  }
  return out;
}

function subdivide(a: V2, b: V2, step: number): V2[] {
  const n = Math.max(1, Math.ceil(len(sub(b, a)) / step));
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
  return out;
}

/** Append points, skipping near-duplicates of the last point. */
function pushPts(dst: V2[], src: V2[]): void {
  for (const p of src) {
    const last = dst[dst.length - 1];
    if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1e-4) continue;
    dst.push(p);
  }
}

export function pointInPolygon(poly: V2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/* ------------------------------------------------------------------ */
/* edge path sampling                                                  */
/* ------------------------------------------------------------------ */

export interface Frame {
  x: number;
  z: number;
  /** unit direction of travel (from → to) */
  dx: number;
  dz: number;
  /** left normal */
  nx: number;
  nz: number;
}

/** Arc-length parametrised polyline; interior vertices get mitred (averaged) normals. */
export class EdgePath {
  readonly pts: V2[];
  readonly cum: number[];
  readonly len: number;
  private dirs: V2[];

  constructor(pts: V2[]) {
    this.pts = pts;
    this.cum = [0];
    this.dirs = [];
    for (let i = 1; i < pts.length; i++) {
      const d = sub(pts[i], pts[i - 1]);
      this.cum.push(this.cum[i - 1] + len(d));
      this.dirs.push(unit(d));
    }
    this.len = this.cum[this.cum.length - 1];
  }

  /** Interior vertex stations (s values). */
  vertexStations(): number[] {
    return this.cum.slice(1, -1);
  }

  frame(s: number): Frame {
    const n = this.pts.length;
    if (n < 2) return { x: this.pts[0].x, z: this.pts[0].z, dx: 0, dz: 1, nx: 1, nz: 0 };
    const sc = Math.max(0, Math.min(this.len, s));
    let i = 1;
    while (i < n - 1 && this.cum[i] < sc) i++;
    const s0 = this.cum[i - 1];
    const seg = this.cum[i] - s0;
    const t = seg > 1e-9 ? (sc - s0) / seg : 0;
    const a = this.pts[i - 1];
    const b = this.pts[i];
    let d = this.dirs[i - 1];
    // mitre at interior vertices so offset ribbons don't kink
    if (t > 1 - 1e-6 && i < n - 1) d = unit(add(this.dirs[i - 1], this.dirs[i]));
    else if (t < 1e-6 && i > 1) d = unit(add(this.dirs[i - 2], this.dirs[i - 1]));
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: d.x, dz: d.z, nx: d.z, nz: -d.x };
  }

  /** Point at arc length s and lateral offset lat (left positive). */
  at(s: number, lat: number): V2 {
    const f = this.frame(s);
    return { x: f.x + f.nx * lat, z: f.z + f.nz * lat };
  }

  /** Stations from s0 to s1 every ≤ step, including interior vertices and extra stops. */
  stations(s0: number, s1: number, step: number, extra: number[] = []): number[] {
    const out: number[] = [];
    const n = Math.max(1, Math.ceil((s1 - s0) / step));
    for (let i = 0; i <= n; i++) out.push(s0 + ((s1 - s0) * i) / n);
    for (const v of this.vertexStations()) if (v > s0 + 0.05 && v < s1 - 0.05) out.push(v);
    for (const v of extra) if (v > s0 + 0.01 && v < s1 - 0.01) out.push(v);
    out.sort((p, q) => p - q);
    const dedup: number[] = [];
    for (const v of out) if (!dedup.length || v - dedup[dedup.length - 1] > 0.02) dedup.push(v);
    if (dedup[dedup.length - 1] < s1 - 1e-6) dedup.push(s1);
    return dedup;
  }
}

const pathCache = new WeakMap<EdgeRT, EdgePath>();
export function edgePath(edge: EdgeRT): EdgePath {
  let p = pathCache.get(edge);
  if (!p) pathCache.set(edge, (p = new EdgePath(edge.center)));
  return p;
}

/* ------------------------------------------------------------------ */
/* cross sections                                                      */
/* ------------------------------------------------------------------ */

export type StripKind = 'lane' | 'parking' | 'bike' | 'margin' | 'shoulder' | 'track';

/** Shader codes for strip kinds (aInfo.x). */
export const KIND_CODE: Record<StripKind | 'junction' | 'patch', number> = {
  lane: 0,
  parking: 1,
  bike: 2,
  margin: 3,
  shoulder: 4,
  junction: 5,
  patch: 6,
  track: 7,
};

export interface Strip {
  lo: number;
  hi: number;
  kind: StripKind;
  /** Lateral centre of the lane this strip belongs to (wheel-path reference). */
  centre: number;
  /** Half width of that lane (lane-joint cracks sit at ±half). */
  half: number;
}

export function isUrban(kind: EdgeKind): boolean {
  return kind === 'city' || kind === 'residential' || kind === 'lot';
}

/** Strips across an edge, ascending lateral (left of from→to is positive). */
export function crossSection(edge: EdgeRT): Strip[] {
  const d = edge.def;
  const W = edge.laneW;
  const out: Strip[] = [];
  const shoulderKind: StripKind = d.kind === 'highway' || d.kind === 'ramp' ? 'shoulder' : 'margin';
  if (d.lanesB === 0) {
    const n = d.lanesF;
    let lo = -(n / 2) * W;
    // right-hand extras (descending lateral)
    const right: Strip[] = [];
    let cur = lo;
    const outerCentre = lo + W / 2;
    if (d.bike) {
      right.push({ lo: cur - BIKE_W, hi: cur, kind: 'bike', centre: cur - BIKE_W / 2, half: BIKE_W / 2 });
      cur -= BIKE_W;
    }
    if (d.parkingF) {
      right.push({ lo: cur - PARK_W, hi: cur, kind: 'parking', centre: cur - PARK_W / 2, half: PARK_W / 2 });
      cur -= PARK_W;
    }
    if (-edge.halfR < cur - 1e-3) right.push({ lo: -edge.halfR, hi: cur, kind: shoulderKind, centre: outerCentre, half: W / 2 });
    out.push(...right.reverse());
    for (let i = n - 1; i >= 0; i--) {
      const c = ((n - 1) / 2 - i) * W;
      out.push({ lo: c - W / 2, hi: c + W / 2, kind: 'lane', centre: c, half: W / 2 });
    }
    lo = (n / 2) * W;
    if (edge.halfL > lo + 1e-3) out.push({ lo, hi: edge.halfL, kind: shoulderKind, centre: lo - W / 2, half: W / 2 });
    return out;
  }
  const side = (sign: 1 | -1, count: number, bike: boolean, parking: boolean, half: number): Strip[] => {
    const strips: Strip[] = [];
    // the median's own strip is plain margin under the kerbed planter
    const M = (d.median ?? 0) / 2;
    if (M > 0) strips.push({ lo: sign > 0 ? 0 : -M, hi: sign > 0 ? M : 0, kind: 'margin', centre: sign * (M + W / 2), half: W / 2 });
    for (let i = 0; i < count; i++) {
      const a = M + i * W;
      const b = M + (i + 1) * W;
      strips.push({ lo: sign > 0 ? a : -b, hi: sign > 0 ? b : -a, kind: 'lane', centre: sign * (M + (i + 0.5) * W), half: W / 2 });
    }
    let cur = M + count * W;
    const outerCentre = sign * (M + (count - 0.5) * W);
    if (bike) {
      strips.push({ lo: sign > 0 ? cur : -(cur + BIKE_W), hi: sign > 0 ? cur + BIKE_W : -cur, kind: 'bike', centre: sign * (cur + BIKE_W / 2), half: BIKE_W / 2 });
      cur += BIKE_W;
    }
    if (parking) {
      strips.push({ lo: sign > 0 ? cur : -(cur + PARK_W), hi: sign > 0 ? cur + PARK_W : -cur, kind: 'parking', centre: sign * (cur + PARK_W / 2), half: PARK_W / 2 });
      cur += PARK_W;
    }
    if (half > cur + 1e-3) strips.push({ lo: sign > 0 ? cur : -half, hi: sign > 0 ? half : -cur, kind: shoulderKind, centre: outerCentre, half: W / 2 });
    return strips;
  };
  const right = side(-1, d.lanesF, !!d.bike, !!d.parkingF, edge.halfR).reverse();
  const left = side(1, d.lanesB, !!d.bike, !!d.parkingB, edge.halfL);
  let strips = [...right, ...left];
  if (d.streetcar) {
    // concrete track allowance down the centre; inner lanes keep the asphalt outside it
    const T = TRACKBED_HALF;
    const clipped: Strip[] = [];
    for (const s of strips) {
      if (s.hi <= -T || s.lo >= T) clipped.push(s);
      else if (s.lo < -T) clipped.push({ ...s, hi: -T });
      else if (s.hi > T) clipped.push({ ...s, lo: T });
    }
    const idx = clipped.findIndex((s) => s.lo >= T - 1e-6);
    clipped.splice(idx < 0 ? clipped.length : idx, 0, { lo: -T, hi: T, kind: 'track', centre: 0, half: T });
    strips = clipped;
  }
  return strips;
}

/* ------------------------------------------------------------------ */
/* junctions                                                           */
/* ------------------------------------------------------------------ */

/** A curb ramp along a leg's curb: centre distance from the node and half width. */
export interface Ramp {
  t: number;
  hw: number;
}

export interface EdgeEnd {
  edge: EdgeRT;
  node: NodeRT;
  atStart: boolean;
  /** Outgoing unit direction and its left normal. */
  d: V2;
  n: V2;
  phi: number;
  /** Curb offsets left / right of the outgoing direction. */
  left: number;
  right: number;
  urban: boolean;
  /** Distance from the node where this leg's own road surface begins. */
  mouth: number;
  /** Distance where the leg's own sidewalk strip begins (left / right side). */
  cutL: number;
  cutR: number;
  rampsL: Ramp[];
  rampsR: Ramp[];
  /** Crosswalk centre distance from the node (null = no painted crossing). */
  crosswalk: number | null;
}

export type CornerKind = 'fillet' | 'straight' | 'reflex' | 'cap';

export interface Corner {
  kind: CornerKind;
  /** Leg whose LEFT curb bounds this corner. */
  a: EdgeEnd;
  /** Leg whose RIGHT curb bounds this corner. */
  b: EdgeEnd;
  /** Junction polygon boundary from a's left mouth point to b's right mouth point. */
  roadEdge: V2[];
  /** Curb path from a's sidewalk cut to b's sidewalk cut (inner boundary of the corner sidewalk). */
  curb: V2[];
  /** Outer boundary point for each curb point (property line / fan apex). */
  outer: V2[];
  /** Cumulative arc length along `curb`. */
  u: number[];
  /** Curb ramps in `u` coordinates. */
  ramps: Array<{ u: number; hw: number }>;
  /** Both sides carry sidewalks → build the corner sidewalk. */
  walk: boolean;
  /** Residential corner (grass boulevard zone). */
  grass: boolean;
}

export interface Junction {
  node: NodeRT;
  /** Reference point (node position; the circle centre for the roundabout). */
  centre: V2;
  ends: EdgeEnd[];
  corners: Corner[];
  /** Paved polygon (urban junctions and the roundabout). */
  polygon: V2[] | null;
  /** Roundabout: outer radius of the circulating pavement. */
  ringR?: number;
  bound: number;
  type: 'urban' | 'simple' | 'roundabout' | 'lot';
}

export interface RoadLayout {
  junctions: Map<string, Junction>;
  /** Per edge id: the end records at its from / to nodes. */
  ends: Map<string, { from: EdgeEnd; to: EdgeEnd }>;
}

/** Sidewalk strip s-range on one side of an edge (left = edge's halfL side). */
export function walkRange(layout: RoadLayout, edge: EdgeRT, side: 'L' | 'R'): [number, number] {
  const e = layout.ends.get(edge.def.id)!;
  // the 'to' end's outgoing direction is reversed, so its sides swap
  return side === 'L' ? [e.from.cutL, edge.len - e.to.cutR] : [e.from.cutR, edge.len - e.to.cutL];
}

/** Curb ramps on one side of an edge in edge s coordinates. */
export function edgeRamps(layout: RoadLayout, edge: EdgeRT, side: 'L' | 'R'): Ramp[] {
  const e = layout.ends.get(edge.def.id)!;
  const a = side === 'L' ? e.from.rampsL : e.from.rampsR;
  const b = side === 'L' ? e.to.rampsR : e.to.rampsL;
  const out = [...a.map((r) => ({ t: r.t, hw: r.hw })), ...b.map((r) => ({ t: edge.len - r.t, hw: r.hw }))];
  // the PXO is a mid-block crossing with its own ramps
  if (edge.def.id === PXO.edgeId) out.push({ t: PXO.s, hw: 1.2 });
  return out;
}

export function roadRange(layout: RoadLayout, edge: EdgeRT): [number, number] {
  const e = layout.ends.get(edge.def.id)!;
  return [e.from.mouth, edge.len - e.to.mouth];
}

/** Ramp depression 0..1 at a coordinate given ramps (flat core ± 0.6 m flares). */
export function rampDepth(ramps: Array<{ t: number; hw: number }>, t: number): number {
  let d = 0;
  for (const r of ramps) {
    const x = Math.abs(t - r.t);
    if (x <= r.hw) return 1;
    if (x < r.hw + 0.6) d = Math.max(d, 1 - (x - r.hw) / 0.6);
  }
  return d;
}

function hasCrosswalks(node: NodeRT): boolean {
  const c = node.def.control;
  return (c === 'signal' || c === 'stop-all') && !node.def.noCrosswalk;
}

function inLot(p: V2, pad = 0): boolean {
  return p.x >= LOT_RECT.x0 - pad && p.x <= LOT_RECT.x1 + pad && p.z >= LOT_RECT.z0 - pad && p.z <= LOT_RECT.z1 + pad;
}

const layoutCache = new WeakMap<RoadNetwork, RoadLayout>();

export function getLayout(net: RoadNetwork): RoadLayout {
  let l = layoutCache.get(net);
  if (!l) layoutCache.set(net, (l = computeLayout(net)));
  return l;
}

function makeEnd(edge: EdgeRT, node: NodeRT, atStart: boolean): EdgeEnd {
  const path = edgePath(edge);
  // direction from the node over the first ~2 m of the leg
  const f0 = path.frame(atStart ? 0 : path.len);
  const p1 = path.at(atStart ? Math.min(2, path.len) : Math.max(0, path.len - 2), 0);
  const d = unit(sub(p1, { x: f0.x, z: f0.z }));
  return {
    edge,
    node,
    atStart,
    d,
    n: leftOf(d),
    phi: Math.atan2(d.x, d.z),
    left: atStart ? edge.halfL : edge.halfR,
    right: atStart ? edge.halfR : edge.halfL,
    urban: isUrban(edge.def.kind),
    mouth: 0,
    cutL: 0,
    cutR: 0,
    rampsL: [],
    rampsR: [],
    crosswalk: null,
  };
}

interface CornerDraft {
  kind: CornerKind;
  a: EdgeEnd;
  b: EdgeEnd;
  tA: number;
  tB: number;
  qA: number;
  qB: number;
  c: V2;
  r: number;
}

export function computeLayout(net: RoadNetwork): RoadLayout {
  const W = SIDEWALK_W;
  const junctions = new Map<string, Junction>();
  const ends = new Map<string, { from: EdgeEnd; to: EdgeEnd }>();
  const endOf = new Map<string, EdgeEnd>(); // `${edgeId}:${nodeId}:${start}`

  for (const node of net.nodes.values()) {
    const list: EdgeEnd[] = [];
    for (const edge of node.edges) {
      // a loop edge (from === to) appears twice
      if (edge.def.from === node.def.id) list.push(makeEnd(edge, node, true));
      if (edge.def.to === node.def.id) list.push(makeEnd(edge, node, false));
    }
    for (const e of list) endOf.set(`${e.edge.def.id}:${e.atStart ? 'F' : 'T'}`, e);
    list.sort((p, q) => p.phi - q.phi);
    const kinds = list.map((e) => e.edge.def.kind);
    let type: Junction['type'] = 'urban';
    if (kinds.includes('roundabout') || node.def.control === 'roundabout') type = 'roundabout';
    else if (kinds.some((k) => k === 'highway' || k === 'ramp')) type = 'simple';
    else if (inLot(node.def, -2)) type = 'lot';
    const j: Junction = { node, centre: { x: node.def.x, z: node.def.z }, ends: list, corners: [], polygon: null, bound: node.radius + 2, type };
    junctions.set(node.def.id, j);
    if (type !== 'urban' || list.length === 0) continue;
    buildUrbanJunction(j, W);
  }

  // the roundabout: one junction shared by its ring nodes
  const ringNodes = [...junctions.values()].filter((j) => j.type === 'roundabout').map((j) => j.node);
  if (ringNodes.length) {
    const rb = buildRoundabout(net, ringNodes, endOf, W);
    for (const n of ringNodes) junctions.set(n.def.id, rb);
  }

  for (const edge of net.edges.values()) {
    const from = endOf.get(`${edge.def.id}:F`)!;
    const to = endOf.get(`${edge.def.id}:T`)!;
    ends.set(edge.def.id, { from, to });
  }
  return { junctions, ends };
}

function buildUrbanJunction(j: Junction, W: number): void {
  const N: V2 = { x: j.node.def.x, z: j.node.def.z };
  const list = j.ends;
  const m = list.length;
  const drafts: CornerDraft[] = [];
  const cross = hasCrosswalks(j.node);

  // ---- pass 1: corner geometry + tangent distances --------------------
  for (let k = 0; k < m; k++) {
    const a = list[k];
    const b = list[(k + 1) % m];
    let gap = m === 1 ? Math.PI * 2 : b.phi - a.phi;
    if (gap <= 0) gap += Math.PI * 2;
    const draft: CornerDraft = { kind: 'straight', a, b, tA: 0, tB: 0, qA: 0, qB: 0, c: N, r: 0 };
    if (m === 1) {
      draft.kind = 'cap';
      const rb = Math.max(j.node.radius + 0.55, Math.max(a.left, a.right) + 1.2);
      draft.r = rb;
      draft.tA = Math.sqrt(Math.max(0, rb * rb - a.left * a.left));
      draft.tB = Math.sqrt(Math.max(0, rb * rb - a.right * a.right));
    } else if (gap < Math.PI - STRAIGHT_TOL) {
      const R = Math.min(CORNER_R, W - 0.25);
      const hitC = intersectLines(add(N, a.n, a.left + R), a.d, add(N, b.n, -(b.right + R)), b.d);
      const hitQ = intersectLines(add(N, a.n, a.left + W), a.d, add(N, b.n, -(b.right + W)), b.d);
      if (hitC && hitQ && hitC[0] > 0 && hitC[1] > 0) {
        draft.kind = 'fillet';
        draft.tA = hitC[0];
        draft.tB = hitC[1];
        draft.qA = hitQ[0];
        draft.qB = hitQ[1];
        draft.c = add(add(N, a.d, hitC[0]), a.n, a.left + R);
        draft.r = R;
      }
    } else if (gap > Math.PI + STRAIGHT_TOL) {
      const R2 = Math.max(0.5, Math.min(OUTSIDE_R, a.left - 0.4, b.right - 0.4));
      const hit = intersectLines(add(N, a.n, a.left - R2), a.d, add(N, b.n, -(b.right - R2)), b.d);
      if (hit) {
        draft.kind = 'reflex';
        draft.tA = hit[0];
        draft.tB = hit[1];
        draft.c = add(add(N, a.d, hit[0]), a.n, a.left - R2);
        draft.r = R2;
      }
    }
    drafts.push(draft);
  }

  // ---- mouths ------------------------------------------------------------
  for (const d of drafts) {
    if (d.kind === 'fillet' || d.kind === 'cap' || d.kind === 'reflex') {
      d.a.mouth = Math.max(d.a.mouth, d.tA);
      d.b.mouth = Math.max(d.b.mouth, d.tB);
    }
  }
  for (const e of list) {
    // never run a junction surface past the middle of a short block
    e.mouth = Math.min(e.mouth, e.edge.len * 0.45);
    e.cutL = e.mouth;
    e.cutR = e.mouth;
    if (cross && e.urban) e.crosswalk = j.node.radius + 1.0;
  }

  // ---- pass 2: polygon edges + corner sidewalks ---------------------------
  const mouthPt = (e: EdgeEnd, side: 1 | -1): V2 => add(add(N, e.d, e.mouth), e.n, side > 0 ? e.left : -e.right);
  const curbPt = (e: EdgeEnd, side: 1 | -1, t: number): V2 => add(add(N, e.d, t), e.n, side > 0 ? e.left : -e.right);
  const ARC_STEP = (6 * Math.PI) / 180;
  for (const d of drafts) {
    const { a, b } = d;
    const walk = a.urban && b.urban && !inLot(a.node.def, 4);
    const grass = a.edge.def.kind === 'residential' && b.edge.def.kind === 'residential';
    const roadEdge: V2[] = [];
    const curb: V2[] = [];
    const outer: V2[] = [];
    if (d.kind === 'fillet') {
      const TA = curbPt(a, 1, d.tA);
      const TB = curbPt(b, -1, d.tB);
      const arc = arcPts(d.c, TA, TB, ARC_STEP);
      pushPts(roadEdge, [mouthPt(a, 1), TA]);
      pushPts(roadEdge, arc);
      pushPts(roadEdge, [TB, mouthPt(b, -1)]);
      // corner sidewalk: fan from the property corner Q
      a.cutL = Math.max(a.cutL, d.qA);
      b.cutR = Math.max(b.cutR, d.qB);
      const Q = add(add(N, a.d, d.qA), a.n, a.left + W);
      pushPts(curb, subdivide(curbPt(a, 1, a.cutL), TA, 0.5));
      pushPts(curb, arc);
      pushPts(curb, subdivide(TB, curbPt(b, -1, b.cutR), 0.5));
      for (let i = 0; i < curb.length; i++) outer.push(Q);
    } else if (d.kind === 'straight') {
      pushPts(roadEdge, [mouthPt(a, 1), mouthPt(b, -1)]);
      const p0 = mouthPt(a, 1);
      const p1 = mouthPt(b, -1);
      const o0 = add(p0, a.n, W);
      const o1 = add(p1, b.n, -W);
      const pts = subdivide(p0, p1, 0.75);
      pushPts(curb, pts);
      for (let i = 0; i < curb.length; i++) {
        const t = curb.length > 1 ? i / (curb.length - 1) : 0;
        outer.push({ x: o0.x + (o1.x - o0.x) * t, z: o0.z + (o1.z - o0.z) * t });
      }
    } else if (d.kind === 'reflex') {
      const TA = curbPt(a, 1, d.tA);
      const TB = curbPt(b, -1, d.tB);
      const arc = arcPts(d.c, TA, TB, ARC_STEP);
      pushPts(roadEdge, [mouthPt(a, 1)]);
      if (a.mouth > d.tA + 0.01) pushPts(roadEdge, subdivide(mouthPt(a, 1), TA, 0.75));
      pushPts(roadEdge, arc);
      if (b.mouth > d.tB + 0.01) pushPts(roadEdge, subdivide(TB, mouthPt(b, -1), 0.75));
      pushPts(roadEdge, [mouthPt(b, -1)]);
      pushPts(curb, roadEdge);
      for (let i = 0; i < curb.length; i++) {
        const p = curb[i];
        const prev = curb[Math.max(0, i - 1)];
        const next = curb[Math.min(curb.length - 1, i + 1)];
        // outward = right of the curb direction (the path runs with the road on its left... compute explicitly)
        const tdir = unit(sub(next, prev));
        let o = { x: -tdir.z, z: tdir.x };
        // make sure we point away from the node centre side of the paved area
        if (dot(o, sub(p, d.c)) < 0) o = { x: -o.x, z: -o.z };
        outer.push(add(p, o, W));
      }
    } else {
      // cul-de-sac bulb around the node, from the left curb round the back to the right curb
      const rb = d.r;
      const aL = Math.atan2(curbPt(a, 1, a.mouth).z - N.z, curbPt(a, 1, a.mouth).x - N.x);
      const aR = Math.atan2(curbPt(a, -1, a.mouth).z - N.z, curbPt(a, -1, a.mouth).x - N.x);
      // go the long way round (through the back of the node)
      const back = Math.atan2(-a.d.z, -a.d.x);
      // choose the sweep direction so that the arc passes through `back`
      const norm = (v: number): number => {
        while (v < 0) v += Math.PI * 2;
        while (v >= Math.PI * 2) v -= Math.PI * 2;
        return v;
      };
      let sweep = norm(aR - aL);
      if (norm(back - aL) > sweep) sweep = sweep - Math.PI * 2;
      const steps = Math.max(8, Math.ceil(Math.abs(sweep) / ARC_STEP));
      const arc: V2[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = aL + (sweep * i) / steps;
        arc.push({ x: N.x + Math.cos(t) * rb, z: N.z + Math.sin(t) * rb });
      }
      pushPts(roadEdge, [curbPt(a, 1, a.mouth)]);
      pushPts(roadEdge, arc);
      pushPts(roadEdge, [curbPt(a, -1, a.mouth)]);
      pushPts(curb, roadEdge);
      for (const p of curb) outer.push(add(p, unit(sub(p, N)), W));
    }
    const u: number[] = [0];
    for (let i = 1; i < curb.length; i++) u.push(u[i - 1] + len(sub(curb[i], curb[i - 1])));
    j.corners.push({ kind: d.kind, a, b, roadEdge, curb, outer, u, ramps: [], walk, grass });
  }

  // ---- curb ramps at crosswalk landings -----------------------------------
  if (cross) {
    for (const e of list) {
      if (e.crosswalk === null) continue;
      e.rampsL.push({ t: e.crosswalk, hw: 1.2 });
      e.rampsR.push({ t: e.crosswalk, hw: 1.2 });
    }
    for (const c of j.corners) {
      if (!c.walk) continue;
      // ramp for the crossing over leg a (lands on a's left curb) and over leg b (b's right curb)
      const findU = (e: EdgeEnd, t: number, fromStart: boolean): number | null => {
        // walk the curb path from the matching end until its projection on e.d reaches t
        const n = c.curb.length;
        let prevT = Infinity;
        for (let k = 0; k < n; k++) {
          const i = fromStart ? k : n - 1 - k;
          const pt = dot(sub(c.curb[i], N), e.d);
          if (k > 0 && (pt - t) * (prevT - t) <= 0) {
            const iPrev = fromStart ? i - 1 : i + 1;
            const f = (t - prevT) / (pt - prevT || 1);
            return c.u[iPrev] + (c.u[i] - c.u[iPrev]) * f;
          }
          // stop once we have left the leg (projection grows again past the arc)
          if (k > 0 && pt > prevT + 0.5) break;
          prevT = pt;
        }
        return null;
      };
      if (c.a.crosswalk !== null) {
        const uu = findU(c.a, c.a.crosswalk, true);
        if (uu !== null) c.ramps.push({ u: uu, hw: 1.2 });
      }
      if (c.b.crosswalk !== null) {
        const uu = findU(c.b, c.b.crosswalk, false);
        if (uu !== null) c.ramps.push({ u: uu, hw: 1.2 });
      }
    }
  }

  // ---- polygon ------------------------------------------------------------
  const poly: V2[] = [];
  for (let k = 0; k < m; k++) {
    const e = list[k];
    const c = j.corners[k];
    if (m === 1) {
      pushPts(poly, [mouthPt(e, -1)]);
      pushPts(poly, c.roadEdge);
      continue;
    }
    pushPts(poly, [mouthPt(e, -1), mouthPt(e, 1)]);
    pushPts(poly, c.roadEdge.slice(1, -1));
  }
  if (poly.length > 2 && Math.hypot(poly[0].x - poly[poly.length - 1].x, poly[0].z - poly[poly.length - 1].z) < 1e-4) poly.pop();
  j.polygon = poly.length >= 3 ? poly : null;
  let bound = 0;
  for (const p of poly) bound = Math.max(bound, Math.hypot(p.x - N.x, p.z - N.z));
  j.bound = bound + 0.1;
}

/**
 * Physics query: is (x, z) inside the drawn paved area of this junction?
 * Returns null where the junction has no polygon (highway/ramp nodes,
 * the roundabout, the lot) so callers can fall back to their own test.
 */
export function junctionPaved(net: RoadNetwork, node: NodeRT, x: number, z: number): boolean | null {
  const j = getLayout(net).junctions.get(node.def.id);
  if (!j || !j.polygon) return null;
  if (Math.hypot(x - j.centre.x, z - j.centre.z) > j.bound) return false;
  return pointInPolygon(j.polygon, x, z);
}

/* ------------------------------------------------------------------ */
/* roundabout                                                          */
/* ------------------------------------------------------------------ */

/** Curb-return radius where an approach throat meets the ring. */
const RING_FILLET = 4.0;

/**
 * The single-lane roundabout: a paved ring (radius = circulating lane
 * centre + half width + margin) joined to each approach by a straight throat
 * from its ring node, with curb-return fillets between throat and ring. The
 * corners between approaches carry the curb + sidewalk around the ring.
 */
function buildRoundabout(net: RoadNetwork, ringNodes: NodeRT[], endOf: Map<string, EdgeEnd>, W: number): Junction {
  const C: V2 = { x: 0, z: 0 };
  for (const n of ringNodes) {
    C.x += n.def.x / ringNodes.length;
    C.z += n.def.z / ringNodes.length;
  }
  // ring radius from the circulating edges' geometry
  let ringR = 0;
  for (const e of net.edges.values()) {
    if (e.def.kind !== 'roundabout') continue;
    for (const p of e.def.via ?? []) ringR = Math.max(ringR, Math.hypot(p.x - C.x, p.z - C.z) + Math.max(e.halfL, e.halfR));
  }
  ringR += 0.4;
  const legs: EdgeEnd[] = [];
  for (const n of ringNodes) {
    for (const e of n.edges) {
      if (e.def.kind === 'roundabout') continue;
      const end = endOf.get(`${e.def.id}:${e.def.from === n.def.id ? 'F' : 'T'}`);
      if (end) legs.push(end);
    }
  }
  legs.sort((p, q) => p.phi - q.phi);
  const j: Junction = { node: ringNodes[0], centre: C, ends: legs, corners: [], polygon: null, bound: 0, type: 'roundabout', ringR };
  const rf = RING_FILLET;
  const ARC_STEP = (6 * Math.PI) / 180;
  const tangentT = (lat: number, r: number): number => Math.sqrt(Math.max(0, r * r - lat * lat));
  for (let k = 0; k < legs.length; k++) {
    const a = legs[k];
    const b = legs[(k + 1) % legs.length];
    const Da = len(sub(a.node.def, C));
    const Db = len(sub(b.node.def, C));
    const at = (e: EdgeEnd, t: number, lat: number): V2 => add(add(C, e.d, t), e.n, lat);
    // a's left throat curb → fillet → ring
    const tFa = tangentT(a.left + rf, ringR + rf);
    const Fa = at(a, tFa, a.left + rf);
    const T1a = at(a, tFa, a.left);
    const T2a = add(C, sub(Fa, C), ringR / (ringR + rf));
    const tQa = tangentT(a.left + W, ringR + W);
    const Qa = at(a, tQa, a.left + W);
    // b's right throat curb
    const tFb = tangentT(b.right + rf, ringR + rf);
    const Fb = at(b, tFb, -(b.right + rf));
    const T1b = at(b, tFb, -b.right);
    const T2b = add(C, sub(Fb, C), ringR / (ringR + rf));
    const tQb = tangentT(b.right + W, ringR + W);
    const Qb = at(b, tQb, -(b.right + W));

    const curb: V2[] = [];
    const outer: V2[] = [];
    const push = (pts: V2[], o: (p: V2) => V2): void => {
      for (const p of pts) {
        const last = curb[curb.length - 1];
        if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1e-4) continue;
        curb.push(p);
        outer.push(o(p));
      }
    };
    push(subdivide(at(a, Da, a.left), T1a, 1.0), (p) => add(p, a.n, W));
    push(arcPts(Fa, T1a, T2a, ARC_STEP), () => Qa);
    push(arcPts(C, T2a, T2b, ARC_STEP / 2).slice(1, -1), (p) => add(C, unit(sub(p, C)), ringR + W));
    push(arcPts(Fb, T2b, T1b, ARC_STEP), () => Qb);
    push(subdivide(T1b, at(b, Db, -b.right), 1.0), (p) => add(p, b.n, -W));
    const u: number[] = [0];
    for (let i = 1; i < curb.length; i++) u.push(u[i - 1] + len(sub(curb[i], curb[i - 1])));
    j.corners.push({ kind: 'fillet', a, b, roadEdge: curb.slice(), curb, outer, u, ramps: [], walk: a.urban && b.urban, grass: false });
  }
  // polygon: each leg's mouth (at its ring node) then the corner path
  const poly: V2[] = [];
  for (let k = 0; k < legs.length; k++) {
    const c = j.corners[k];
    pushPts(poly, c.roadEdge);
  }
  j.polygon = poly.length >= 3 ? poly : null;
  let bound = 0;
  for (const p of poly) bound = Math.max(bound, Math.hypot(p.x - C.x, p.z - C.z));
  j.bound = bound + 0.1;
  return j;
}
