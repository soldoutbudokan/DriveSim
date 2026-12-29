/**
 * Pavement markings per the Ontario Traffic Manual / City of Toronto
 * practice: off-white 100 mm lane lines 3 m / 6 m, double solid yellow on
 * two-way arterials without streetcar tracks (the tracks divide Queen St),
 * none on residential side streets, 450 mm stop bars at the gameplay stop
 * line, Toronto zebra crosswalks at signals (600 mm bars / 600 mm gaps
 * between 100 mm borders, 3.5 m wide), legacy two-line crosswalks at
 * all-way stops, the PXO (double borders, zebra, shark teeth), bike lanes
 * (white line, bicycle + diamond, dashed conflict zone with green blocks),
 * through-turn arrows, parking T-marks, and on the 401 a yellow left edge,
 * white right edge, 3/6 lane lines, HOV diamonds and continuity lines at
 * the ramps. Thermoplastic items chip; everything wears in wheel paths.
 */

import { type EdgeRT, type Lane } from '../network';
import { PXO } from '../map';
import { type BuildCtx } from './context';
import {
  CROSSWALK_W,
  crossSection,
  edgePath,
  ROAD_Y,
  STOP_BAR_W,
  TRACK_OFFSET,
  TRACKBED_HALF,
  type EdgeEnd,
  type EdgePath,
  type Strip,
} from './layout';
import { type Chunk } from './mesh';
import { clipRanges } from './pavement';
import { type RoadLayer } from './surfaces';

const LIFT = 0.002;
/** No wheel-path wear for this vertex. */
const NO_WHEEL = 99;

interface Mark {
  wear: number;
  /** 0 paint, 1 thermoplastic, 2 ghost */
  style: number;
  seed: number;
}

type SL = readonly [number, number]; // (s, lat)

/** Paints onto one edge in its (s, lat) frame. */
class Painter {
  readonly path: EdgePath;
  readonly strips: Strip[];
  constructor(
    readonly ctx: BuildCtx,
    readonly edge: EdgeRT,
  ) {
    this.path = edgePath(edge);
    this.strips = crossSection(edge);
  }

  /** Lane-local coordinate for wheel-path wear at a lateral position. */
  local(lat: number): number {
    for (const s of this.strips) {
      if (lat >= s.lo - 1e-3 && lat <= s.hi + 1e-3) {
        if (s.kind === 'track') return Math.abs(lat) - TRACK_OFFSET;
        if (s.kind === 'lane' || s.kind === 'bike') return lat - s.centre;
        return NO_WHEEL;
      }
    }
    return NO_WHEEL;
  }

  /** Emit a vertex into `ch` (callers pick one chunk per primitive so indices stay valid). */
  private vert(ch: Chunk, s: number, lat: number, m: Mark, wheel: boolean): number {
    const p = this.path.at(s, lat);
    const y = ROAD_Y + this.edge.elev(s) + LIFT;
    return ch.v(p.x, y, p.z, 0, 1, 0, p.x, p.z, [wheel ? this.local(lat) : NO_WHEEL, m.wear, m.style, m.seed]);
  }

  /** Band over s ∈ [sA, sB], lat ∈ [latA, latB]. `wheel` subdivides across for wheel-path wear. */
  band(layer: RoadLayer, sA: number, sB: number, latA: number, latB: number, m: Mark, wheel = false): void {
    if (sB - sA < 0.02 || Math.abs(latB - latA) < 0.01) return;
    const p0 = this.path.at(sA, latA);
    const ch = this.ctx.chunk(layer, p0.x, p0.z);
    const step = this.edge.hasElevation ? 1.5 : 3;
    const st = this.path.stations(sA, sB, step);
    const nLat = wheel ? Math.max(1, Math.ceil(Math.abs(latB - latA) / 0.35)) : 1;
    const base = ch.count;
    for (const s of st) {
      for (let k = 0; k <= nLat; k++) this.vert(ch, s, latA + ((latB - latA) * k) / nLat, m, wheel);
    }
    const i0 = ch.idx.length;
    const w = nLat + 1;
    for (let i = 0; i < st.length - 1; i++) {
      for (let k = 0; k < nLat; k++) {
        const a = base + i * w + k;
        ch.quad(a, a + 1, a + w + 1, a + w);
      }
    }
    ch.faceUpFrom(i0);
  }

  /** Convex polygon given in (s, lat). */
  poly(layer: RoadLayer, pts: SL[], m: Mark, wheel = false): void {
    if (pts.length < 3) return;
    const p0 = this.path.at(pts[0][0], pts[0][1]);
    const ch = this.ctx.chunk(layer, p0.x, p0.z);
    const base = ch.count;
    for (const [s, lat] of pts) this.vert(ch, s, lat, m, wheel);
    const i0 = ch.idx.length;
    for (let i = 1; i < pts.length - 1; i++) ch.tri(base, base + i, base + i + 1);
    ch.faceUpFrom(i0);
  }

  /** Line segment of width w from (s0, l0) to (s1, l1) in (s, lat). */
  seg(layer: RoadLayer, a: SL, b: SL, w: number, m: Mark): void {
    const ds = b[0] - a[0];
    const dl = b[1] - a[1];
    const L = Math.hypot(ds, dl) || 1;
    const ns = (-dl / L) * (w / 2);
    const nl = (ds / L) * (w / 2);
    this.poly(layer, [[a[0] + ns, a[1] + nl], [b[0] + ns, b[1] + nl], [b[0] - ns, b[1] - nl], [a[0] - ns, a[1] - nl]], m, true);
  }

  /** Dashes along lat over [sA, sB]; phase anchored at `anchor`. */
  dashes(layer: RoadLayer, sA: number, sB: number, lat: number, w: number, on: number, off: number, m: Mark, anchor = sA): void {
    const period = on + off;
    let s = anchor + Math.ceil((sA - anchor) / period) * period;
    if (s - period + on > sA) s -= period;
    for (; s < sB; s += period) {
      const a = Math.max(s, sA);
      const b = Math.min(s + on, sB);
      if (b - a > 0.15) this.band(layer, a, b, lat - w / 2, lat + w / 2, m);
    }
  }
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const sAt = (edge: EdgeRT, end: EdgeEnd, t: number): number => (end.atStart ? t : edge.len - t);
/** End-local lateral (+ = the end's outgoing left) → edge lateral. */
const latAt = (end: EdgeEnd, lat: number): number => (end.atStart ? lat : -lat);

function stopT(end: EdgeEnd): number {
  return end.node.radius + (end.node.def.noCrosswalk ? 0.8 : 4.0);
}

/** Lanes on `edge` approaching the node of `end`. */
function approachLanes(ctx: BuildCtx, end: EdgeEnd): Lane[] {
  return ctx.net.lanes.filter((l) => l.edge === end.edge && l.toNode === end.node.def.id && l.kind === 'drive');
}

function control(ctx: BuildCtx, end: EdgeEnd): ReturnType<BuildCtx['net']['approachControl']> {
  const lanes = approachLanes(ctx, end);
  return lanes.length ? ctx.net.approachControl(lanes[0]) : 'none';
}

/** Distance from the node where longitudinal markings may begin at this end. */
function lineStartT(ctx: BuildCtx, end: EdgeEnd): number {
  const j = ctx.junctionAt(end.node.def.id);
  if (!j || j.type === 'simple') return 0;
  if (j.type === 'roundabout') return 1.0;
  const c = control(ctx, end);
  if (c === 'signal' || c === 'stop') return stopT(end) - STOP_BAR_W;
  if (end.crosswalk !== null) return end.crosswalk + CROSSWALK_W / 2 + 0.8;
  return end.mouth + 0.8;
}

function markFor(ctx: BuildCtx, edge: EdgeRT, extraWear = 0, style = 0, key = ''): Mark {
  const look = ctx.look(edge);
  const r = ctx.rng(`mark:${edge.def.id}:${key}`);
  return { wear: Math.min(0.9, look.wear + extraWear + (r() - 0.5) * 0.1), style, seed: r() * 10 };
}

/** Points of a longitudinal line on a highway/ramp that must not be drawn. */
function lineBlocked(ctx: BuildCtx, edge: EdgeRT, p: { x: number; z: number }, mode: 'hwy' | 'ramp'): 'lanes' | 'shoulder' | null {
  for (const e of ctx.net.edgesNear(p.x, p.z)) {
    if (e === edge) continue;
    const q = ctx.lateralOn(e, p.x, p.z);
    if (!q) continue;
    const k = e.def.kind;
    if (mode === 'hwy' && k !== 'ramp') continue;
    // lanes band of the other edge
    const lanesHalfL = e.def.lanesB === 0 ? (e.def.lanesF * e.laneW) / 2 : e.def.lanesB * e.laneW;
    const lanesHalfR = e.def.lanesB === 0 ? (e.def.lanesF * e.laneW) / 2 : e.def.lanesF * e.laneW;
    if (mode === 'hwy') {
      if (q.lat < lanesHalfL + 0.3 && q.lat > -lanesHalfR - 0.3) return 'lanes';
    } else {
      const isMain = k === 'highway' || k === 'city' || k === 'residential';
      if (!isMain) continue;
      if (k !== 'highway' && q.lat <= e.halfL + 0.2 && q.lat >= -e.halfR - 0.2) return 'lanes';
      if (q.lat < lanesHalfL - 0.2 && q.lat > -lanesHalfR + 0.2) return 'lanes';
      if (q.lat <= e.halfL + 0.05 && q.lat >= -e.halfR - 0.05) return 'shoulder';
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* symbols                                                             */
/* ------------------------------------------------------------------ */

/** Local (along a, left c) → edge (s, lat) for a lane symbol. */
type LocalMap = (a: number, c: number) => SL;

function laneMap(sBase: number, latC: number, dirSign: 1 | -1): LocalMap {
  return (a, c) => [sBase + dirSign * a, latC + dirSign * c];
}

function arrow(p: Painter, layer: RoadLayer, map: LocalMap, kind: 'through' | 'thruLeft' | 'thruRight', m: Mark): void {
  const sh = 0.075;
  const quad = (pts: Array<[number, number]>): void => p.poly(layer, pts.map(([a, c]) => map(a, c)), m, true);
  quad([
    [0, -sh],
    [3.0, -sh],
    [3.0, sh],
    [0, sh],
  ]);
  quad([
    [3.0, -0.36],
    [4.3, 0],
    [3.0, 0.36],
  ]);
  if (kind === 'through') return;
  const sgn = kind === 'thruLeft' ? 1 : -1;
  const ua = Math.SQRT1_2;
  const uc = Math.SQRT1_2 * sgn;
  const b0: [number, number] = [1.45, sh * sgn];
  const b1: [number, number] = [b0[0] + ua * 0.8, b0[1] + uc * 0.8];
  const pa = -uc * 0.075;
  const pc = ua * 0.075;
  quad([
    [b0[0] + pa, b0[1] + pc],
    [b1[0] + pa, b1[1] + pc],
    [b1[0] - pa, b1[1] - pc],
    [b0[0] - pa, b0[1] - pc],
  ]);
  const ha = -uc * 0.34;
  const hc = ua * 0.34;
  quad([
    [b1[0] + ha, b1[1] + hc],
    [b1[0] + ua * 0.85, b1[1] + uc * 0.85],
    [b1[0] - ha, b1[1] - hc],
  ]);
}

/** Bicycle pictogram (side view laid along the lane, read by the approaching cyclist). */
function bicycle(p: Painter, layer: RoadLayer, map: LocalMap, m: Mark): void {
  const A = 1.8; // along stretch of the 1 m tall side view
  const C = 0.95;
  const P = (x: number, y: number): SL => map(y * A, -x * C);
  const w = 0.07;
  const ring = (cx: number, cy: number, r: number): void => {
    const n = 22;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const o0 = P(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
      const o1 = P(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r);
      const i0 = P(cx + Math.cos(a0) * (r - w), cy + Math.sin(a0) * (r - w));
      const i1 = P(cx + Math.cos(a1) * (r - w), cy + Math.sin(a1) * (r - w));
      p.poly(layer, [o0, o1, i1, i0], m, true);
    }
  };
  ring(-0.32, 0.17, 0.17);
  ring(0.32, 0.17, 0.17);
  const bar = (x0: number, y0: number, x1: number, y1: number): void => p.seg(layer, P(x0, y0), P(x1, y1), 0.06, m);
  bar(-0.32, 0.17, 0, 0.17); // chain stay
  bar(0, 0.17, -0.07, 0.47); // seat tube
  bar(-0.07, 0.45, 0.24, 0.45); // top tube
  bar(0.24, 0.45, 0, 0.17); // down tube
  bar(0.24, 0.47, 0.32, 0.17); // fork
  bar(-0.07, 0.45, -0.32, 0.17); // seat stay
  bar(-0.15, 0.5, 0.02, 0.5); // saddle
  bar(0.24, 0.47, 0.2, 0.57); // stem
  bar(0.2, 0.57, 0.3, 0.58); // bars
}

/** Hollow diamond outline (bike lane / HOV). */
function diamond(p: Painter, layer: RoadLayer, map: LocalMap, halfLen: number, halfW: number, lw: number, m: Mark): void {
  const outer: Array<[number, number]> = [
    [-halfLen, 0],
    [0, -halfW],
    [halfLen, 0],
    [0, halfW],
  ];
  const k = 1 - lw / halfW;
  const inner = outer.map(([a, c]) => [a * k, c * k] as [number, number]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    p.poly(layer, [map(...outer[i]), map(...outer[j]), map(...inner[j]), map(...inner[i])], m, true);
  }
}

/* ------------------------------------------------------------------ */
/* per-edge longitudinal markings                                      */
/* ------------------------------------------------------------------ */

function edgeLines(ctx: BuildCtx, edge: EdgeRT): void {
  const d = edge.def;
  if (d.unmarked || d.kind === 'lot' || d.kind === 'roundabout') return;
  const p = new Painter(ctx, edge);
  const ends = ctx.layout.ends.get(edge.def.id)!;
  const W = edge.laneW;
  const sStart = lineStartT(ctx, ends.from);
  const sEnd = edge.len - lineStartT(ctx, ends.to);
  if (sEnd - sStart < 2) return;
  const hwy = d.kind === 'highway' || d.kind === 'ramp';
  const white = markFor(ctx, edge, 0, 0, 'white');
  const yellow = markFor(ctx, edge, 0.05, 0, 'yellow');

  if (hwy) {
    highwayLines(ctx, p, edge, sStart, sEnd, white, yellow);
    return;
  }

  // ---- centre line -------------------------------------------------------------------
  const twoWay = d.lanesB > 0;
  if (twoWay && d.kind === 'city' && !d.streetcar) {
    // one double line, or a single yellow edge line along each side of a median
    const M = d.median ? d.median / 2 + 0.1 : 0;
    p.band('paintYellow', sStart, sEnd, M + 0.05, M + 0.15, yellow);
    p.band('paintYellow', sStart, sEnd, -M - 0.15, -M - 0.05, { ...yellow, seed: yellow.seed + 3 });
  }
  if (d.streetcar) {
    // sealed joint between the asphalt and the track slab (intermittent)
    const seal: Mark = { wear: 0.35, style: 0, seed: white.seed + 7 };
    for (const sg of [1, -1]) {
      const r = ctx.rng(`trackseal:${edge.def.id}:${sg}`);
      for (let s = sStart; s < sEnd; ) {
        const len = 6 + r() * 30;
        if (r() < 0.6) p.band('seal', s, Math.min(sEnd, s + len), sg * TRACKBED_HALF - 0.03, sg * TRACKBED_HALF + 0.03, seal);
        s += len + r() * 12;
      }
    }
  }

  // ---- lane lines (dashed, solid on signal/stop approaches) -----------------------------
  const solidLen = 20;
  const groups: Array<{ count: number; sign: 1 | -1; toEnd: EdgeEnd; fromEnd: EdgeEnd }> = twoWay
    ? [
        { count: d.lanesF, sign: -1, toEnd: ends.to, fromEnd: ends.from },
        { count: d.lanesB, sign: 1, toEnd: ends.from, fromEnd: ends.to },
      ]
    : [{ count: d.lanesF, sign: -1, toEnd: ends.to, fromEnd: ends.from }];
  for (const g of groups) {
    const c = control(ctx, g.toEnd);
    const solidAt = c === 'signal' || c === 'stop';
    for (let i = 1; i < g.count; i++) {
      const lat = twoWay ? g.sign * ((d.median ?? 0) / 2 + i * W) : (g.count / 2 - i) * W;
      // approach end in edge s
      const tStop = stopT(g.toEnd);
      const sSolid0 = g.toEnd === ends.to ? edge.len - tStop - solidLen : tStop;
      const sSolid1 = g.toEnd === ends.to ? edge.len - tStop : tStop + solidLen;
      if (solidAt && sSolid1 - sSolid0 > 1) {
        p.band('paintWhite', Math.max(sStart, sSolid0), Math.min(sEnd, sSolid1), lat - 0.05, lat + 0.05, white);
        if (g.toEnd === ends.to) p.dashes('paintWhite', sStart, sSolid0 - 6, lat, 0.1, 3, 6, white, sSolid0 - 6);
        else p.dashes('paintWhite', sSolid1 + 6, sEnd, lat, 0.1, 3, 6, white, sSolid1 + 6);
      } else {
        p.dashes('paintWhite', sStart, sEnd, lat, 0.1, 3, 6, white);
      }
    }
    // ---- bike lane: line, conflict zone, symbols ---------------------------------------
    if (d.bike && g.count > 0) {
      const latLine = twoWay ? g.sign * ((d.median ?? 0) / 2 + g.count * W) : g.sign * (g.count / 2) * W;
      const latMid = latLine + g.sign * (1.7 / 2);
      const conflict = 25;
      const approachIsTo = g.toEnd === ends.to;
      const sC0 = approachIsTo ? sEnd - conflict : sStart;
      const sC1 = approachIsTo ? sEnd : sStart + conflict;
      const solidA = approachIsTo ? sStart : sC1;
      const solidB = approachIsTo ? sC0 : sEnd;
      p.band('paintWhite', solidA, solidB, latLine - 0.05, latLine + 0.05, white);
      if (solidAt) {
        p.dashes('paintWhite', sC0, sC1, latLine, 0.1, 1, 1, white, sC0);
        const green: Mark = { wear: Math.min(0.8, white.wear + 0.1), style: 1, seed: white.seed + 1 };
        const gA = approachIsTo ? sC1 - 15 : sC0;
        const gB = approachIsTo ? sC1 : sC0 + 15;
        for (let s = gA; s < gB - 0.5; s += 2) {
          p.band('paintGreen', s, s + 1, Math.min(latLine + g.sign * 0.1, latLine + g.sign * 1.6), Math.max(latLine + g.sign * 0.1, latLine + g.sign * 1.6), green, true);
        }
      } else {
        p.band('paintWhite', sC0, sC1, latLine - 0.05, latLine + 0.05, white);
      }
      // bicycle + diamond after the departure end and every ~100 m
      const thermo: Mark = { ...white, style: 1, wear: Math.min(0.85, white.wear + 0.1) };
      const dirSign: 1 | -1 = g.sign < 0 ? 1 : -1; // F lanes travel with s
      const startS = dirSign > 0 ? sStart + 6 : sEnd - 6;
      const endS = dirSign > 0 ? sEnd - 30 : sStart + 30;
      for (let s = startS; dirSign > 0 ? s < endS : s > endS; s += dirSign * 100) {
        bicycle(p, 'paintWhite', laneMap(s, latMid, dirSign), thermo);
        diamond(p, 'paintWhite', laneMap(s + dirSign * 3.4, latMid, dirSign), 0.95, 0.36, 0.1, thermo);
      }
    }
  }

  // ---- parking T-marks ---------------------------------------------------------------------
  for (const [has, sign, count] of [
    [d.parkingF, -1, d.lanesF],
    [d.parkingB, 1, d.lanesB],
  ] as Array<[boolean | undefined, number, number]>) {
    if (!has) continue;
    const latIn = sign * ((d.median ?? 0) / 2 + count * W + (d.bike ? 1.7 : 0));
    const m = markFor(ctx, edge, 0.15, 0, 'park');
    for (let s = sStart + 8; s < sEnd - 8; s += 6.5) {
      p.band('paintWhite', s - 0.05, s + 0.05, Math.min(latIn, latIn + sign * 0.6), Math.max(latIn, latIn + sign * 0.6), m);
      p.band('paintWhite', s - 0.3, s + 0.3, latIn + sign * 0.05 - 0.05, latIn + sign * 0.05 + 0.05, m);
    }
  }

  // ---- ghosts of old lines (ground off / painted over, still visible) -----------------------
  const rg = ctx.rng(`ghost:${edge.def.id}`);
  if (d.kind === 'city' && rg() < 0.45 && sEnd - sStart > 60) {
    const ghost: Mark = { wear: 0.25, style: 2, seed: rg() * 10 };
    const s0 = sStart + rg() * (sEnd - sStart - 50);
    const s1 = Math.min(sEnd, s0 + 40 + rg() * 90);
    const lat = (rg() < 0.5 ? -1 : 1) * (W * (0.5 + rg() * 0.8));
    p.dashes('paintWhite', s0, s1, lat, 0.12, 3, 6, ghost);
  }
}

function highwayLines(ctx: BuildCtx, p: Painter, edge: EdgeRT, sStart: number, sEnd: number, white: Mark, yellow: Mark): void {
  const d = edge.def;
  const W = edge.laneW;
  const n = d.lanesF;
  const isRamp = d.kind === 'ramp';
  const path = p.path;
  const leftLat = (n / 2) * W;
  const rightLat = -(n / 2) * W;
  const clip = (lat: number, accept: (b: ReturnType<typeof lineBlocked>) => boolean): Array<[number, number]> =>
    clipRanges(sStart, sEnd, (s) => !accept(lineBlocked(ctx, edge, path.at(s, lat), isRamp ? 'ramp' : 'hwy')), 1.5);

  if (!isRamp) {
    for (const [a, b] of clip(leftLat, (x) => x === null)) p.band('paintYellow', a, b, leftLat - 0.15, leftLat, yellow);
    for (const [a, b] of clip(rightLat, (x) => x === null)) p.band('paintWhite', a, b, rightLat, rightLat + 0.15, white);
    for (let i = 1; i < n; i++) {
      const lat = leftLat - i * W;
      if (d.hov && i === 1) {
        // HOV lane: double solid buffer lines
        for (const [a, b] of clip(lat, (x) => x === null)) {
          p.band('paintWhite', a, b, lat - 0.2, lat - 0.08, white);
          p.band('paintWhite', a, b, lat + 0.08, lat + 0.2, white);
        }
      } else {
        for (const [a, b] of clip(lat, (x) => x === null)) p.dashes('paintWhite', a, b, lat, 0.12, 3, 6, white, 0);
      }
    }
    if (d.hov) {
      const thermo: Mark = { ...white, style: 1 };
      const latC = leftLat - W / 2;
      for (let s = sStart + 40; s < sEnd - 40; s += 160) diamond(p, 'paintWhite', laneMap(s, latC, 1), 2.2, 0.55, 0.15, thermo);
    }
    return;
  }
  // ramps: left edge yellow where free-standing, white continuity line beside the mainline
  for (const [a, b] of clip(leftLat, (x) => x === null)) p.band('paintYellow', a, b, leftLat - 0.15, leftLat, yellow);
  for (const [a, b] of clip(leftLat, (x) => x === 'shoulder')) p.dashes('paintWhite', a, b, leftLat - 0.1, 0.2, 1, 3, white, 0);
  for (const [a, b] of clip(rightLat, (x) => x === null || x === 'shoulder')) p.band('paintWhite', a, b, rightLat, rightLat + 0.15, white);
}

/* ------------------------------------------------------------------ */
/* junction approach markings                                          */
/* ------------------------------------------------------------------ */

function endMarkings(ctx: BuildCtx, end: EdgeEnd): void {
  const edge = end.edge;
  const d = edge.def;
  if (d.kind === 'roundabout' || d.kind === 'lot') return;
  const j = ctx.junctionAt(end.node.def.id);
  if (!j) return;
  const p = new Painter(ctx, edge);
  const thermo = markFor(ctx, edge, -0.16, 1, `end:${end.node.def.id}`);
  const ctl = control(ctx, end);
  const twoWay = d.lanesB > 0;
  const oneWayIn = !twoWay && !end.atStart;
  const hasApproach = twoWay || oneWayIn;
  // approaching lanes occupy the end's outgoing-left side (two-way) or the full width (one-way in)
  const appLo = twoWay ? 0.15 + (d.median ?? 0) / 2 : -end.right + 0.3;
  const appHi = end.left - 0.3;

  // ---- crosswalk ------------------------------------------------------------------------
  if (end.crosswalk !== null && j.type === 'urban') {
    const t = end.crosswalk;
    const lo = -end.right + 0.35;
    const hi = end.left - 0.35;
    const s0 = sAt(edge, end, t - CROSSWALK_W / 2);
    const s1 = sAt(edge, end, t + CROSSWALK_W / 2);
    const sA = Math.min(s0, s1);
    const sB = Math.max(s0, s1);
    const la = Math.min(latAt(end, lo), latAt(end, hi));
    const lb = Math.max(latAt(end, lo), latAt(end, hi));
    if (end.node.def.control === 'signal') {
      p.band('paintWhite', sA, sA + 0.1, la, lb, thermo, true);
      p.band('paintWhite', sB - 0.1, sB, la, lb, thermo, true);
      for (let lat = -end.right + 0.5; lat + 0.6 <= end.left - 0.4; lat += 1.2) {
        const l0 = latAt(end, lat);
        const l1 = latAt(end, lat + 0.6);
        p.band('paintWhite', sA + 0.2, sB - 0.2, Math.min(l0, l1), Math.max(l0, l1), thermo, true);
      }
    } else {
      // all-way stop: legacy two-line crosswalk
      p.band('paintWhite', sA, sA + 0.15, la, lb, thermo, true);
      p.band('paintWhite', sB - 0.15, sB, la, lb, thermo, true);
    }
  }

  // ---- stop bar / yield teeth ---------------------------------------------------------------
  if (hasApproach && (ctl === 'signal' || ctl === 'stop')) {
    const t = stopT(end);
    const s0 = sAt(edge, end, t - STOP_BAR_W);
    const s1 = sAt(edge, end, t);
    const l0 = latAt(end, appLo);
    const l1 = latAt(end, appHi);
    p.band('paintWhite', Math.min(s0, s1), Math.max(s0, s1), Math.min(l0, l1), Math.max(l0, l1), thermo, true);
  } else if (hasApproach && (ctl === 'yield' || ctl === 'roundabout-yield')) {
    const t = stopT(end);
    for (let lat = appLo + 0.1; lat + 0.6 <= appHi; lat += 0.9) {
      const a = sAt(edge, end, t - 0.6);
      const b = sAt(edge, end, t + 0.15);
      // apex points at the approaching driver (away from the node)
      p.poly('paintWhite', [
        [a, latAt(end, lat)],
        [a, latAt(end, lat + 0.6)],
        [b, latAt(end, lat + 0.3)],
      ], thermo, true);
    }
  }

  // ---- shared through/turn arrows on 4-lane signalised approaches ---------------------------
  if (ctl === 'signal' && twoWay && !d.streetcar && d.kind === 'city') {
    const count = end.atStart ? d.lanesB : d.lanesF;
    if (count === 2) {
      const W = edge.laneW;
      const dirSign: 1 | -1 = end.atStart ? -1 : 1; // travel direction in edge s
      for (const back of [9, 40]) {
        const tA = stopT(end) + back + 4.3; // arrow tail
        if (tA > edge.len * 0.5) continue;
        const sTail = sAt(edge, end, tA);
        for (let i = 0; i < count; i++) {
          const latLocal = (d.median ?? 0) / 2 + (i + 0.5) * W; // leftmost lane next to the centre line
          arrow(p, 'paintWhite', laneMap(sTail, latAt(end, latLocal), dirSign), i === 0 ? 'thruLeft' : 'thruRight', thermo);
        }
      }
    }
  }

  // ---- sealed saw-cut seam where the junction pavement meets the leg ------------------------
  if (j.type === 'urban' && end.mouth > 0.5) {
    const s = sAt(edge, end, end.mouth);
    const l0 = latAt(end, -end.right + 0.02);
    const l1 = latAt(end, end.left - 0.02);
    p.band('seal', s - 0.025, s + 0.025, Math.min(l0, l1), Math.max(l0, l1), { wear: 0.25, style: 0, seed: thermo.seed + 2 });
  }
}

/** The pedestrian crossover on Queen: double borders, zebra infill, shark teeth both ways. */
function pxoMarkings(ctx: BuildCtx): void {
  const edge = ctx.net.edges.get(PXO.edgeId);
  if (!edge) return;
  const p = new Painter(ctx, edge);
  const m = markFor(ctx, edge, 0.05, 1, 'pxo');
  const s = PXO.s;
  const half = CROSSWALK_W / 2;
  const lo = -edge.halfR + 0.35;
  const hi = edge.halfL - 0.35;
  for (const sg of [-1, 1]) {
    const o = s + sg * half;
    p.band('paintWhite', Math.min(o, o - sg * 0.15), Math.max(o, o - sg * 0.15), lo, hi, m, true);
    const o2 = o - sg * 0.3;
    p.band('paintWhite', Math.min(o2, o2 - sg * 0.15), Math.max(o2, o2 - sg * 0.15), lo, hi, m, true);
  }
  for (let lat = lo + 0.15; lat + 0.6 <= hi; lat += 1.2) p.band('paintWhite', s - half + 0.6, s + half - 0.6, lat, lat + 0.6, m, true);
  // shark teeth 6 m upstream of each side, across that direction's lanes
  for (const [sTeeth, latLo, latHi, apex] of [
    [s - half - 6, -edge.halfR + 0.3, -0.15, -1],
    [s + half + 6, 0.15, edge.halfL - 0.3, 1],
  ] as Array<[number, number, number, number]>) {
    for (let lat = latLo; lat + 0.6 <= latHi + 1e-3; lat += 0.9) {
      p.poly('paintWhite', [
        [sTeeth, lat],
        [sTeeth, lat + 0.6],
        [sTeeth + apex * 0.75, lat + 0.3],
      ], m, true);
    }
  }
}

export function buildMarkings(ctx: BuildCtx): void {
  for (const edge of ctx.net.edges.values()) edgeLines(ctx, edge);
  for (const e of ctx.layout.ends.values()) {
    endMarkings(ctx, e.from);
    endMarkings(ctx, e.to);
  }
  pxoMarkings(ctx);
}
