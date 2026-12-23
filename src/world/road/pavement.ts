/**
 * Pavement geometry: the asphalt/concrete strips of every edge (one strip
 * per lane / bike / parking / gutter margin / shoulder / track allowance,
 * carrying road-space coordinates for the shader), the junction surfaces
 * (inset interior polygon + a gutter band along every curb return so grime
 * follows the curb), the streetcar track allowance carried across
 * junctions, highway gravel shoulders, and the pavement details: utility
 * cut patches, manholes with their patch rings, catch basins and asphalt
 * patches on the track slab.
 */

import * as THREE from 'three';
import { type V2 } from '../../core/math';
import { type EdgeRT } from '../network';
import { type BuildCtx } from './context';
import {
  crossSection,
  edgePath,
  isUrban,
  KIND_CODE,
  leftOf,
  roadRange,
  ROAD_Y,
  TRACK_OFFSET,
  TRACKBED_HALF,
  type EdgeEnd,
  type EdgePath,
  type Junction,
  type Strip,
} from './layout';
import { type Chunk } from './mesh';
import { type RoadLayer } from './surfaces';

/** Gutter band width along junction curbs (matches the strips' 1 m curb-distance vertex). */
const GUTTER = 0.6;
/** Curb distance is clamped here (a vertex row sits at this distance from each curb). */
const CURB_D_MAX = 1.0;

/* ------------------------------------------------------------------ */
/* shared helpers                                                      */
/* ------------------------------------------------------------------ */

export interface RoadInfo {
  kind: number;
  seed: number;
  age: number;
  half: number;
}

/** Emit a road-layer vertex. `decal` = [lx, ly, hw, hl] for patch decals. */
export function roadVert(
  ch: Chunk,
  x: number,
  y: number,
  z: number,
  n: readonly [number, number, number],
  lat: number,
  s: number,
  loc: number,
  curbD: number,
  info: RoadInfo,
  decal: readonly [number, number, number, number] = [0, 0, 0, 0],
): number {
  return ch.v(x, y, z, n[0], n[1], n[2], x, z, [lat, s, loc, curbD, info.kind, info.seed, info.age, info.half, decal[0], decal[1], decal[2], decal[3]]);
}

/** Surface normal of an edge at s (tilted on grades). */
export function edgeNormal(edge: EdgeRT, path: EdgePath, s: number): [number, number, number] {
  if (!edge.hasElevation) return [0, 1, 0];
  const g = (edge.elev(s + 0.5) - edge.elev(s - 0.5)) / 1.0;
  const f = path.frame(s);
  const l = Math.hypot(g * f.dx, 1, g * f.dz);
  return [(-g * f.dx) / l, 1 / l, (-g * f.dz) / l];
}

/** Station step along an edge: dense on grades, sparse on straight flat streets. */
export function stationStep(edge: EdgeRT): number {
  return edge.hasElevation ? 2 : 8;
}

/** Curb distance at a lateral position (clamped). */
function curbDist(edge: EdgeRT, lat: number): number {
  return Math.min(CURB_D_MAX, edge.halfL - lat, lat + edge.halfR);
}

/** Wheel-path reference for a lateral position inside a strip. */
function laneLocal(strip: Strip, lat: number): number {
  return strip.kind === 'track' ? Math.abs(lat) - TRACK_OFFSET : lat - strip.centre;
}

/** Unblocked sub-ranges of [s0, s1] (sampled every `step`, edges refined by bisection). */
export function clipRanges(s0: number, s1: number, blocked: (s: number) => boolean, step = 1): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (s1 - s0 < 0.1) return out;
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  const at = (i: number): number => s0 + ((s1 - s0) * i) / n;
  const refine = (a: number, b: number, aBlocked: boolean): number => {
    // find the transition between a (state aBlocked) and b
    for (let k = 0; k < 8; k++) {
      const m = (a + b) / 2;
      if (blocked(m) === aBlocked) a = m;
      else b = m;
    }
    return (a + b) / 2;
  };
  let prevB = blocked(s0);
  let start = prevB ? null : s0;
  for (let i = 1; i <= n; i++) {
    const s = at(i);
    const b = blocked(s);
    if (b !== prevB) {
      const t = refine(at(i - 1), s, prevB);
      if (b) {
        if (start !== null && t - start > 0.3) out.push([start, t]);
        start = null;
      } else start = t;
      prevB = b;
    }
  }
  if (start !== null && s1 - start > 0.3) out.push([start, s1]);
  return out;
}

function stripLayer(edge: EdgeRT, strip: Strip): RoadLayer {
  if (strip.kind === 'track') return 'track';
  return edge.def.kind === 'ramp' ? 'asphaltTop' : 'asphalt';
}

/* ------------------------------------------------------------------ */
/* edge strips                                                         */
/* ------------------------------------------------------------------ */

function edgeRoadRanges(ctx: BuildCtx, edge: EdgeRT): Array<[number, number]> {
  const [s0, s1] = roadRange(ctx.layout, edge);
  const path = edgePath(edge);
  // edges touching the practice lot stop at the lot pad (drawn by buildings.ts)
  const touchesLot = edge.center.some((p) => ctx.inLot(p.x, p.z, 12));
  if (!touchesLot) return s1 - s0 > 0.1 ? [[s0, s1]] : [];
  return clipRanges(s0, s1, (s) => {
    const p = path.at(s, 0);
    return ctx.inLot(p.x, p.z, -0.2);
  });
}

function buildEdgeStrips(ctx: BuildCtx, edge: EdgeRT): void {
  if (edge.def.kind === 'roundabout') return; // covered by the ring surface
  const path = edgePath(edge);
  const strips = crossSection(edge);
  const look = ctx.look(edge);
  for (const [s0, s1] of edgeRoadRanges(ctx, edge)) {
    const st = path.stations(s0, s1, stationStep(edge));
    for (const strip of strips) {
      const lats = [strip.lo, strip.hi];
      for (const v of [edge.halfL - CURB_D_MAX, -edge.halfR + CURB_D_MAX]) if (v > strip.lo + 0.02 && v < strip.hi - 0.02) lats.push(v);
      if (strip.kind === 'track') lats.push(0);
      lats.sort((a, b) => a - b);
      const info: RoadInfo = { kind: KIND_CODE[strip.kind], seed: look.seed, age: look.age, half: strip.half };
      const mid = path.at((s0 + s1) / 2, 0);
      const ch = ctx.chunk(stripLayer(edge, strip), mid.x, mid.z);
      const base = ch.count;
      for (const s of st) {
        const f = path.frame(s);
        const y = ROAD_Y + edge.elev(s);
        const n = edgeNormal(edge, path, s);
        for (const lat of lats) {
          roadVert(ch, f.x + f.nx * lat, y, f.z + f.nz * lat, n, lat, s, laneLocal(strip, lat), curbDist(edge, lat), info);
        }
      }
      const m = lats.length;
      const i0 = ch.idx.length;
      for (let i = 0; i < st.length - 1; i++) {
        for (let k = 0; k < m - 1; k++) {
          const a = base + i * m + k;
          ch.quad(a, a + 1, a + m + 1, a + m);
        }
      }
      ch.faceUpFrom(i0);
    }
  }
}

/* ------------------------------------------------------------------ */
/* junction surfaces                                                   */
/* ------------------------------------------------------------------ */

const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, z: a.z - b.z });
const unit = (a: V2): V2 => {
  const l = Math.hypot(a.x, a.z) || 1;
  return { x: a.x / l, z: a.z / l };
};

/** Offset a polyline to its left by g (mitred, clamped), with fixed end normals. */
function insetLeft(pts: V2[], g: number, n0: V2, n1: V2): V2[] {
  const out: V2[] = [];
  const m = pts.length;
  for (let i = 0; i < m; i++) {
    let nrm: V2;
    if (i === 0) nrm = n0;
    else if (i === m - 1) nrm = n1;
    else {
      const a = leftOf(unit(sub(pts[i], pts[i - 1])));
      const b = leftOf(unit(sub(pts[i + 1], pts[i])));
      const avg = unit({ x: a.x + b.x, z: a.z + b.z });
      const c = Math.max(0.5, avg.x * a.x + avg.z * a.z);
      nrm = { x: avg.x / c, z: avg.z / c };
    }
    out.push({ x: pts[i].x + nrm.x * g, z: pts[i].z + nrm.z * g });
  }
  return out;
}

function buildJunctionSurface(ctx: BuildCtx, j: Junction): void {
  if (!j.polygon || j.corners.length === 0) return;
  const r = ctx.rng(`junction:${j.node.def.id}`);
  const info: RoadInfo = { kind: KIND_CODE.junction, seed: r(), age: j.type === 'roundabout' ? 0.55 : 0.05 + r() * 0.3, half: 1.65 };
  const ch = ctx.chunk('asphalt', j.centre.x, j.centre.z);
  const up: [number, number, number] = [0, 1, 0];
  const interior: V2[] = [];
  const i0 = ch.idx.length;
  for (const c of j.corners) {
    const R = c.roadEdge;
    if (R.length < 2) continue;
    // reflex corners have small radii: keep the inset from folding
    const g = c.kind === 'reflex' ? Math.min(GUTTER, 0.35) : GUTTER;
    // the polygon runs with the paved interior on its left; ends sit on the legs' mouth lines
    const n0 = { x: -c.a.n.x, z: -c.a.n.z };
    const n1 = { x: c.b.n.x, z: c.b.n.z };
    const I = insetLeft(R, g, n0, n1);
    const base = ch.count;
    for (let i = 0; i < R.length; i++) {
      roadVert(ch, R[i].x, ROAD_Y, R[i].z, up, R[i].x, R[i].z, 0, 0, info);
      roadVert(ch, I[i].x, ROAD_Y, I[i].z, up, I[i].x, I[i].z, 0, g, info);
    }
    for (let i = 0; i < R.length - 1; i++) {
      const a = base + i * 2;
      ch.quad(a, a + 2, a + 3, a + 1);
    }
    for (const p of I) {
      const last = interior[interior.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 1e-3) interior.push(p);
    }
  }
  if (interior.length > 2 && Math.hypot(interior[0].x - interior[interior.length - 1].x, interior[0].z - interior[interior.length - 1].z) < 1e-3) interior.pop();
  if (interior.length >= 3) {
    const contour = interior.map((p) => new THREE.Vector2(p.x, p.z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = ch.count;
    for (const p of interior) roadVert(ch, p.x, ROAD_Y, p.z, up, p.x, p.z, 0, GUTTER, info);
    for (const t of tris) ch.tri(base + t[0], base + t[1], base + t[2]);
  }
  ch.faceUpFrom(i0);
}

/** The concrete track allowance carried straight across a junction. */
function buildJunctionTrack(ctx: BuildCtx, j: Junction): void {
  if (j.type !== 'urban') return;
  const N: V2 = j.centre;
  const done = new Set<EdgeEnd>();
  for (const e of j.ends) {
    if (!e.edge.def.streetcar || done.has(e)) continue;
    let opp: EdgeEnd | null = null;
    for (const o of j.ends) {
      if (o === e) continue;
      if (e.d.x * o.d.x + e.d.z * o.d.z < -0.9) opp = o;
    }
    if (opp) done.add(opp);
    const A: V2 = { x: N.x + e.d.x * e.mouth, z: N.z + e.d.z * e.mouth };
    const B: V2 = opp ? { x: N.x + opp.d.x * opp.mouth, z: N.z + opp.d.z * opp.mouth } : N;
    const dir = unit(sub(B, A));
    const nrm = leftOf(dir);
    const L = Math.hypot(B.x - A.x, B.z - A.z);
    const look = ctx.look(e.edge);
    const info: RoadInfo = { kind: KIND_CODE.track, seed: look.seed, age: 0, half: TRACKBED_HALF };
    const ch = ctx.chunk('trackTop', N.x, N.z);
    const lats = [-TRACKBED_HALF, 0, TRACKBED_HALF];
    const base = ch.count;
    const n = Math.max(1, Math.ceil(L / 6));
    for (let i = 0; i <= n; i++) {
      const t = (L * i) / n;
      for (const lat of lats) {
        roadVert(ch, A.x + dir.x * t + nrm.x * lat, ROAD_Y, A.z + dir.z * t + nrm.z * lat, [0, 1, 0], lat, t + 1000, Math.abs(lat) - TRACK_OFFSET, 5, info);
      }
    }
    const i0 = ch.idx.length;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 2; k++) {
        const a = base + i * 3 + k;
        ch.quad(a, a + 1, a + 4, a + 3);
      }
    }
    ch.faceUpFrom(i0);
  }
}

/* ------------------------------------------------------------------ */
/* highway gravel shoulders                                            */
/* ------------------------------------------------------------------ */

function buildGravel(ctx: BuildCtx, edge: EdgeRT): void {
  const k = edge.def.kind;
  if (k !== 'highway' && k !== 'ramp') return;
  const path = edgePath(edge);
  const W = 2.6;
  for (const side of [1, -1] as const) {
    const half = side > 0 ? edge.halfL : edge.halfR;
    const ranges = clipRanges(0, edge.len, (s) => {
      for (const v of [0.4, W]) {
        const p = path.at(s, side * (half + v));
        if (ctx.onOtherPavement(edge, p.x, p.z, 0.1) || ctx.inJunction(p.x, p.z)) return true;
      }
      return false;
    }, 2);
    for (const [s0, s1] of ranges) {
      const st = path.stations(s0, s1, 6);
      const mid = path.at((s0 + s1) / 2, 0);
      const ch = ctx.chunk('gravel', mid.x, mid.z);
      const base = ch.count;
      for (const s of st) {
        const f = path.frame(s);
        const y = ROAD_Y + edge.elev(s);
        for (const [v, h] of [
          [0, y - 0.004],
          [W * 0.6, y - 0.05],
          [W, -0.07],
        ] as const) {
          const lat = side * (half + v);
          const x = f.x + f.nx * lat;
          const z = f.z + f.nz * lat;
          ch.v(x, h, z, 0, 1, 0, x, z);
        }
      }
      const i0 = ch.idx.length;
      for (let i = 0; i < st.length - 1; i++) {
        for (let q = 0; q < 2; q++) {
          const a = base + i * 3 + q;
          ch.quad(a, a + 1, a + 4, a + 3);
        }
      }
      ch.faceUpFrom(i0);
    }
  }
}

/* ------------------------------------------------------------------ */
/* details: patches, manholes, catch basins                            */
/* ------------------------------------------------------------------ */

/**
 * Patch decal over an edge: a rectangle centred at (sC, latC), half sizes
 * hl (along) × hw (across), split at strip boundaries so each piece keeps
 * its strip's wheel-path reference. `onTrack` keeps the track allowance.
 */
function patchRect(ctx: BuildCtx, edge: EdgeRT, sC: number, latC: number, hl: number, hw: number, seed: number, age: number, allowTrack: boolean): void {
  const path = edgePath(edge);
  const strips = crossSection(edge);
  const lo = latC - hw;
  const hi = latC + hw;
  const sA = Math.max(0.5, sC - hl);
  const sB = Math.min(edge.len - 0.5, sC + hl);
  if (sB - sA < 0.3) return;
  const st = path.stations(sA, sB, edge.hasElevation ? 1.5 : 4);
  const p0 = path.at(sC, latC);
  const ch = ctx.chunk('patch', p0.x, p0.z);
  const lift = 0.002;
  for (const strip of strips) {
    if (strip.kind === 'track' && !allowTrack) continue;
    const a = Math.max(lo, strip.lo);
    const b = Math.min(hi, strip.hi);
    if (b - a < 0.05) continue;
    const lats = [a, b];
    if (strip.kind === 'track' && a < 0 && b > 0) lats.splice(1, 0, 0);
    const info: RoadInfo = { kind: KIND_CODE[strip.kind], seed, age, half: strip.half };
    const base = ch.count;
    for (const s of st) {
      const f = path.frame(s);
      const y = ROAD_Y + edge.elev(s) + lift;
      const n = edgeNormal(edge, path, s);
      for (const lat of lats) {
        roadVert(ch, f.x + f.nx * lat, y, f.z + f.nz * lat, n, lat, s, laneLocal(strip, lat), curbDist(edge, lat), info, [lat - latC, s - sC, hw, hl]);
      }
    }
    const m = lats.length;
    const i0 = ch.idx.length;
    for (let i = 0; i < st.length - 1; i++) {
      for (let k = 0; k < m - 1; k++) {
        const q = base + i * m + k;
        ch.quad(q, q + 1, q + m + 1, q + m);
      }
    }
    ch.faceUpFrom(i0);
  }
}

/** Flat iron disc (manhole cover) with uv into the 0.84 m cover texture. */
function ironDisc(ctx: BuildCtx, x: number, y: number, z: number, r: number, rot: number): void {
  const ch = ctx.chunk('manhole', x, z);
  const base = ch.count;
  const seg = 28;
  const tex = 0.84;
  ch.v(x, y, z, 0, 1, 0, 0.5, 0.5);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const dx = Math.cos(a) * r;
    const dz = Math.sin(a) * r;
    const u = 0.5 + (Math.cos(a + rot) * r) / tex;
    const v = 0.5 + (Math.sin(a + rot) * r) / tex;
    ch.v(x + dx, y, z + dz, 0, 1, 0, u, v);
  }
  const i0 = ch.idx.length;
  for (let i = 0; i < seg; i++) ch.tri(base, base + 1 + i, base + 2 + i);
  ch.faceUpFrom(i0);
}

/** Flat textured rectangle (grates, vault covers, tactile plates) aligned to a direction. */
export function ironRect(
  ctx: BuildCtx,
  layer: 'grate' | 'vault' | 'tactile',
  cx: number,
  y: number,
  cz: number,
  dir: V2,
  halfAlong: number,
  halfAcross: number,
  uvAlong: number,
  uvAcross: number,
): void {
  const ch = ctx.chunk(layer, cx, cz);
  const nrm = leftOf(dir);
  const base = ch.count;
  for (const [a, b, u, v] of [
    [-1, -1, 0, 0],
    [1, -1, uvAlong, 0],
    [1, 1, uvAlong, uvAcross],
    [-1, 1, 0, uvAcross],
  ] as const) {
    ch.v(cx + dir.x * halfAlong * a + nrm.x * halfAcross * b, y, cz + dir.z * halfAlong * a + nrm.z * halfAcross * b, 0, 1, 0, u, v);
  }
  const i0 = ch.idx.length;
  ch.quad(base, base + 1, base + 2, base + 3);
  ch.faceUpFrom(i0);
}

/** s-range of an edge that is clear of both ends' crosswalk / stop areas. */
function midBlock(ctx: BuildCtx, edge: EdgeRT, pad: number): [number, number] {
  const e = ctx.layout.ends.get(edge.def.id)!;
  const endPad = (x: EdgeEnd): number => (x.crosswalk !== null ? x.crosswalk + 5 : x.mouth + 2) + pad;
  return [endPad(e.from), edge.len - endPad(e.to)];
}

function buildDetails(ctx: BuildCtx, edge: EdgeRT): void {
  const k = edge.def.kind;
  if (k === 'roundabout' || k === 'lot') return;
  const r = ctx.rng(`details:${edge.def.id}`);
  const path = edgePath(edge);
  const strips = crossSection(edge);
  const look = ctx.look(edge);
  const [m0, m1] = midBlock(ctx, edge, 0);
  if (m1 - m0 < 4) return;
  const lanes = strips.filter((s) => s.kind === 'lane');
  const urban = isUrban(k);
  const pick = <T>(arr: T[]): T => arr[Math.floor(r() * arr.length) % arr.length];
  const ranges = edgeRoadRanges(ctx, edge);
  const inRange = (s: number): boolean => ranges.some(([a, b]) => s > a + 1 && s < b - 1);

  // ---- utility-cut patches ----------------------------------------------------
  // downtown streets are a patchwork of cuts: about one every 20-30 m
  const nPatch = Math.round(((m1 - m0) / (urban ? 24 : 160)) * (0.6 + r() * 0.8));
  for (let i = 0; i < nPatch; i++) {
    const sC = m0 + r() * (m1 - m0);
    if (!inRange(sC)) continue;
    const seed = r();
    const age = 0.45 + r() * 0.45;
    const t = r();
    if (t < 0.5 && lanes.length) {
      const ln = pick(lanes);
      const w = Math.min(ln.hi - ln.lo - 0.2, 1.0 + r() * 1.6);
      const latC = ln.centre + (r() - 0.5) * (ln.hi - ln.lo - w) * 0.8;
      patchRect(ctx, edge, sC, latC, 0.6 + r() * 1.4, w / 2, seed, age, false);
    } else if (t < 0.68 && urban) {
      // long trench along the curb side of the road
      const side = r() < 0.5 ? 1 : -1;
      const half = side > 0 ? edge.halfL : edge.halfR;
      const w = 0.6 + r() * 0.35;
      const latC = side * (half - 0.9 - r() * 1.6);
      patchRect(ctx, edge, sC, latC, 4 + r() * 14, w / 2, seed, age, false);
    } else if (t < 0.88 && urban) {
      // transverse cut across one direction (service connection)
      const side = edge.def.lanesB === 0 ? 0 : r() < 0.5 ? 1 : -1;
      const lo = side === 0 ? -edge.halfR : side > 0 ? 0 : -edge.halfR;
      const hi = side === 0 ? edge.halfL : side > 0 ? edge.halfL : 0;
      const trimLo = edge.def.streetcar && side > 0 ? TRACKBED_HALF : lo + 0.25;
      const trimHi = edge.def.streetcar && side < 0 ? -TRACKBED_HALF : hi - 0.25;
      const a = side > 0 ? Math.max(lo, trimLo) : lo + 0.25;
      const b = side < 0 ? Math.min(hi, trimHi) : hi - 0.25;
      if (b - a > 1) patchRect(ctx, edge, sC, (a + b) / 2, 0.45 + r() * 0.4, (b - a) / 2, seed, age, false);
    } else {
      const ln = lanes.length ? pick(lanes) : null;
      if (ln) patchRect(ctx, edge, sC, ln.centre + (r() - 0.5) * 1.2, 0.4 + r() * 0.25, 0.4 + r() * 0.25, seed, age, false);
    }
  }

  // ---- asphalt patches on the track slab ----------------------------------------
  if (edge.def.streetcar) {
    // weathered asphalt (not fresh black) where the slab spalled along a rail
    const n = Math.round((m1 - m0) / 45);
    for (let i = 0; i < n; i++) {
      const sC = m0 + r() * (m1 - m0);
      const track = r() < 0.5 ? 1 : -1;
      const rail = r() < 0.5 ? 1 : -1;
      const latC = track * (TRACK_OFFSET + rail * (0.7475 + 0.03)) + (r() - 0.5) * 0.3;
      patchRect(ctx, edge, sC, latC, 0.8 + r() * 3, 0.25 + r() * 0.35, r(), 0.12 + r() * 0.25, true);
    }
  }

  if (!urban) return;

  // ---- manholes (centre of a lane, with a square cut-and-patch ring) ---------------
  const carLanes = lanes.length ? lanes : strips;
  for (let s = m0 + 10 + r() * 30; s < m1 - 6; s += 55 + r() * 60) {
    if (!inRange(s)) continue;
    const ln = pick(carLanes);
    const latC = ln.centre + (r() - 0.5) * 0.9;
    const p = path.at(s, latC);
    const y = ROAD_Y + edge.elev(s);
    const ring = 0.65 + r() * 0.15;
    patchRect(ctx, edge, s, latC, ring, ring, r(), 0.35 + r() * 0.4, false);
    ironDisc(ctx, p.x, y + 0.004, p.z, 0.39, r() * Math.PI * 2);
  }

  // ---- catch basins in the gutter: mid-block every 50-90 m + upstream of each end ----
  const e = ctx.layout.ends.get(edge.def.id)!;
  const endS = (x: EdgeEnd, atStart: boolean): number => {
    const t = (x.crosswalk !== null ? x.crosswalk + 1.75 : x.mouth) + 3.5;
    return atStart ? t : edge.len - t;
  };
  for (const side of [1, -1] as const) {
    const half = side > 0 ? edge.halfL : edge.halfR;
    const spots: number[] = [endS(e.from, true), endS(e.to, false)];
    for (let s = m0 + 30 + r() * 30; s < m1 - 20; s += 50 + r() * 40) spots.push(s);
    for (const s of spots) {
      if (!inRange(s)) continue;
      const f = path.frame(s);
      const lat = side * (half - 0.3);
      const p = path.at(s, lat);
      const y = ROAD_Y + edge.elev(s);
      patchRect(ctx, edge, s, lat + side * 0.05, 0.58, 0.42, r(), 0.75, false);
      ironRect(ctx, 'grate', p.x, y + 0.004, p.z, { x: f.dx, z: f.dz }, 0.34, 0.255, 1, 1);
    }
  }
}

/* ------------------------------------------------------------------ */
/* entry                                                               */
/* ------------------------------------------------------------------ */

export function buildPavement(ctx: BuildCtx): void {
  for (const edge of ctx.net.edges.values()) {
    buildEdgeStrips(ctx, edge);
    buildGravel(ctx, edge);
    buildDetails(ctx, edge);
  }
  for (const j of ctx.junctionList) {
    buildJunctionSurface(ctx, j);
    buildJunctionTrack(ctx, j);
  }
}
