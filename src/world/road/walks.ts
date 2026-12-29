/**
 * Curbs and sidewalks. Every sidewalk — along an edge or wrapped round a
 * junction corner — is built from the same "run": a sequence of columns
 * along the curb, each with a curb face point, an outward direction and a
 * walk depth. Per column the cross profile is curb (battered face, rounded
 * arris, 150 mm top) → curb-side zone (unit pavers / concrete / grass
 * boulevard, per sidewalkZones) → cast-concrete walk to the property line
 * → a skirt or lawn edge. Curb ramps depress the curb and the first ~2 m of
 * walk, switch the curb-side zone to concrete and get a cast-iron tactile
 * plate.
 */

import { type V2 } from '../../core/math';
import { SIDEWALK_W, sidewalkZones, type EdgeRT } from '../network';
import { type BuildCtx } from './context';
import {
  CURB_REVEAL,
  CURB_TOP,
  edgePath,
  edgeRamps,
  isUrban,
  rampDepth,
  ROAD_Y,
  walkRange,
  type Corner,
  type EdgeEnd,
  type Junction,
} from './layout';
import { type Chunk } from './mesh';
import { clipRanges, ironRect } from './pavement';
import { type RoadLayer } from './surfaces';

/** Depressed curb height above the gutter at a ramp. */
const RAMP_LIP = 0.015;
/** Flat landing depth and end of the ramp slope (from the curb face). */
const RAMP_FLAT = 1.0;
const RAMP_END = 2.1;
const RAMP_FLARE = 0.6;
/** Ground plane height beyond the right-of-way (vegetation.ts). */
const GROUND_Y = -0.05;

type ZoneA = 'paverRed' | 'paverCharcoal' | 'concrete' | 'grass';

interface WalkStyle {
  zoneA: ZoneA;
  furnish: number;
  seed: number;
  gum: number;
  /** Outer edge treatment: vertical concrete skirt (main streets) or lawn roll-off. */
  outer: 'skirt' | 'lawn';
  panel: number;
}

interface WalkCol {
  x: number;
  z: number;
  /** unit outward direction (away from the road) */
  dx: number;
  dz: number;
  /** walk depth along dir (curb face → property line) */
  L: number;
  u: number;
  /** road surface height at the curb face */
  y0: number;
  /** ramp depression 0..1 */
  d: number;
  /** inside a ramp's influence (pavers/grass replaced by concrete) */
  ramp: boolean;
}

/* ------------------------------------------------------------------ */
/* styles                                                              */
/* ------------------------------------------------------------------ */

function styleFor(ctx: BuildCtx, edge: EdgeRT): WalkStyle {
  const z = sidewalkZones(edge.def.kind);
  const r = ctx.rng(`walk:${edge.def.id}`);
  let zoneA: ZoneA = 'concrete';
  if (z.grassBoulevard) zoneA = 'grass';
  else if (edge.def.streetcar) zoneA = 'paverRed';
  else if (/King/.test(edge.def.name)) zoneA = 'paverCharcoal';
  const main = edge.def.kind === 'city';
  return {
    zoneA,
    furnish: z.furnish,
    seed: r(),
    gum: edge.def.streetcar ? 0.03 : main ? 0.016 : 0.003,
    outer: z.grassBoulevard ? 'lawn' : 'skirt',
    panel: main ? 1.5 : 1.5,
  };
}

/* ------------------------------------------------------------------ */
/* run builder                                                         */
/* ------------------------------------------------------------------ */

const rampV = (v: number): number => (v <= RAMP_FLAT ? 1 : v >= RAMP_END ? 0 : (RAMP_END - v) / (RAMP_END - RAMP_FLAT));
const reveal = (d: number, v: number): number => CURB_REVEAL + (RAMP_LIP - CURB_REVEAL) * d * rampV(v);

/** Quad a-b-c-d wound so its geometric normal agrees with vertex a's normal. */
function orientedQuad(ch: Chunk, a: number, b: number, c: number, d: number): void {
  const p = ch.pos;
  const ax = p[a * 3];
  const ay = p[a * 3 + 1];
  const az = p[a * 3 + 2];
  const ux = p[b * 3] - ax;
  const uy = p[b * 3 + 1] - ay;
  const uz = p[b * 3 + 2] - az;
  const vx = p[c * 3] - ax;
  const vy = p[c * 3 + 1] - ay;
  const vz = p[c * 3 + 2] - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const dot = nx * ch.nor[a * 3] + ny * ch.nor[a * 3 + 1] + nz * ch.nor[a * 3 + 2];
  if (dot >= 0) ch.quad(a, b, c, d);
  else ch.quad(a, d, c, b);
}

function walkLayerFor(zone: ZoneA): RoadLayer {
  return zone === 'grass' ? 'grass' : zone === 'concrete' ? 'walk' : zone;
}

function buildRun(ctx: BuildCtx, cols: WalkCol[], st: WalkStyle): void {
  if (cols.length < 2) return;
  const mid = cols[Math.floor(cols.length / 2)];
  const vset = [CURB_TOP, RAMP_FLAT, st.furnish, RAMP_END].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);

  // per-column vertex positions at each v (clamped to the column depth)
  const vs = (c: WalkCol): number[] => [...vset.map((v) => Math.min(v, c.L - 0.01)), c.L];
  const height = (c: WalkCol, v: number): number => c.y0 + reveal(c.d, v);

  // ---- curb ----------------------------------------------------------------------
  {
    const ch = ctx.chunk('curb', mid.x, mid.z);
    const base = ch.count;
    const prof = (R: number): Array<[number, number, number]> => [
      // [offset from face, height above gutter, profile arc length v]
      [0, 0, 0],
      [0.012, Math.max(0, R - 0.022), 0.1],
      [0.02, Math.max(0, R - 0.006), 0.117],
      [0.034, R, 0.132],
      [CURB_TOP, R, 0.248],
    ];
    for (const c of cols) {
      const R = reveal(c.d, 0);
      const flat = 1 - Math.min(1, (R - RAMP_LIP) / (CURB_REVEAL - RAMP_LIP));
      const face = [-c.dx, 0.12, -c.dz];
      const arris = [-c.dx * 0.7, 0.7, -c.dz * 0.7];
      const nrm = [face, face, arris, [0, 1, 0], [0, 1, 0]];
      const P = prof(R);
      for (let k = 0; k < P.length; k++) {
        const [o, h, v] = P[k];
        // a depressed curb is nearly flat: bend its normals up
        let nx = nrm[k][0] * (1 - flat);
        let ny = nrm[k][1] * (1 - flat) + flat;
        let nz = nrm[k][2] * (1 - flat);
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        ch.v(c.x + c.dx * o, c.y0 + h, c.z + c.dz * o, nx, ny, nz, c.u, v, [c.u, v, st.seed, 0, 0, 1, 1.5, 0]);
      }
    }
    for (let i = 0; i < cols.length - 1; i++) {
      for (let k = 0; k < 4; k++) {
        const a = base + i * 5 + k;
        orientedQuad(ch, a, a + 5, a + 6, a + 1);
      }
    }
  }

  // ---- walk surface: one quad per column pair per v-interval ------------------------
  const nInt = vset.length; // intervals: [vset[k], next] with the last ending at L
  const hCache = cols.map((c) => vs(c).map((v) => height(c, v)));
  for (let i = 0; i < cols.length - 1; i++) {
    const c0 = cols[i];
    const c1 = cols[i + 1];
    const v0s = vs(c0);
    const v1s = vs(c1);
    const ramp = c0.ramp || c1.ramp;
    for (let k = 0; k < nInt; k++) {
      const va = vset[k];
      const zoneA = va < st.furnish - 1e-3;
      let layer: RoadLayer = zoneA ? walkLayerFor(st.zoneA) : 'walk';
      if (ramp && zoneA) layer = 'walk';
      const ch = ctx.chunk(layer, c0.x, c0.z);
      const base = ch.count;
      const vA0 = v0s[k];
      const vB0 = v0s[k + 1];
      const vA1 = v1s[k];
      const vB1 = v1s[k + 1];
      if (vB0 - vA0 < 1e-3 && vB1 - vA1 < 1e-3) continue;
      const zv0 = zoneA ? CURB_TOP : st.furnish;
      const zv1 = zoneA ? st.furnish : SIDEWALK_W;
      const corners: Array<[WalkCol, number, number, number[], number]> = [
        [c0, vA0, hCache[i][k], hCache[i], i],
        [c0, vB0, hCache[i][k + 1], hCache[i], i],
        [c1, vB1, hCache[i + 1][k + 1], hCache[i + 1], i + 1],
        [c1, vA1, hCache[i + 1][k], hCache[i + 1], i + 1],
      ];
      // slope across (v) for this interval and along (u) from neighbouring columns
      const dHv = (c: WalkCol, v0: number, v1: number): number => (v1 - v0 > 1e-3 ? (height(c, v1) - height(c, v0)) / (v1 - v0) : 0);
      const gv0 = dHv(c0, vA0, vB0);
      const gv1 = dHv(c1, vA1, vB1);
      for (let q = 0; q < 4; q++) {
        const [c, v, h, , ci] = corners[q];
        const gv = q < 2 ? gv0 : gv1;
        // grade along the curb from the neighbouring columns at the same v row
        const ip = Math.max(0, ci - 1);
        const inx = Math.min(cols.length - 1, ci + 1);
        const kk = q === 0 || q === 3 ? k : k + 1;
        let ax = cols[inx].x - cols[ip].x;
        let az = cols[inx].z - cols[ip].z;
        const al = Math.hypot(ax, az);
        const gu = al > 1e-3 ? (hCache[inx][kk] - hCache[ip][kk]) / al : 0;
        ax /= al || 1;
        az /= al || 1;
        let nx = -c.dx * gv - ax * gu;
        let nz = -c.dz * gv - az * gu;
        let ny = 1;
        const l = Math.hypot(nx, ny, nz);
        nx /= l;
        ny /= l;
        nz /= l;
        const x = c.x + c.dx * v;
        const z = c.z + c.dz * v;
        if (layer === 'grass') ch.v(x, h, z, nx, ny, nz, x, z);
        else ch.v(x, h, z, nx, ny, nz, c.u, v, [c.u, v, st.seed, st.gum, zv0, zv1, st.panel, ramp ? 1 : 0]);
      }
      orientedQuad(ch, base, base + 1, base + 2, base + 3);
    }
  }

  // ---- outer edge: concrete skirt or lawn roll-off -------------------------------------
  {
    const layer: RoadLayer = st.outer === 'skirt' ? 'curb' : 'grass';
    const ch = ctx.chunk(layer, mid.x, mid.z);
    const base = ch.count;
    for (const c of cols) {
      const top = height(c, c.L);
      const x = c.x + c.dx * c.L;
      const z = c.z + c.dz * c.L;
      if (st.outer === 'skirt') {
        ch.v(x, top, z, c.dx, 0, c.dz, c.u, 0.3, [c.u, 0.3, st.seed, 0, 0, 1, 1.5, 0]);
        ch.v(x, GROUND_Y, z, c.dx, 0, c.dz, c.u, 0.3 + top - GROUND_Y, [c.u, 0.5, st.seed, 0, 0, 1, 1.5, 0]);
      } else {
        const x2 = x + c.dx * 0.45;
        const z2 = z + c.dz * 0.45;
        const nl = Math.hypot(0.4, 1);
        ch.v(x, top, z, (c.dx * 0.4) / nl, 1 / nl, (c.dz * 0.4) / nl, x, z);
        ch.v(x2, GROUND_Y, z2, (c.dx * 0.4) / nl, 1 / nl, (c.dz * 0.4) / nl, x2, z2);
      }
    }
    for (let i = 0; i < cols.length - 1; i++) {
      const a = base + i * 2;
      orientedQuad(ch, a, a + 1, a + 3, a + 2);
    }
  }
}

/** Vertical end cap across a run's end column, facing `sign` × run direction. */
function capRun(ctx: BuildCtx, cols: WalkCol[], atStart: boolean, st: WalkStyle): void {
  const c = atStart ? cols[0] : cols[cols.length - 1];
  const o = atStart ? cols[1] : cols[cols.length - 2];
  if (!o) return;
  // facing away from the run
  let fx = c.x - o.x;
  let fz = c.z - o.z;
  const fl = Math.hypot(fx, fz) || 1;
  fx /= fl;
  fz /= fl;
  const ch = ctx.chunk('curb', c.x, c.z);
  const base = ch.count;
  const pts = [0, CURB_TOP, RAMP_FLAT, Math.min(RAMP_END, c.L), c.L];
  for (const v of pts) {
    const x = c.x + c.dx * v;
    const z = c.z + c.dz * v;
    const top = c.y0 + reveal(c.d, v);
    ch.v(x, top, z, fx, 0, fz, v, 0.3, [v, 0.3, st.seed, 0, 0, 1, 1.5, 0]);
    ch.v(x, Math.min(c.y0, GROUND_Y + 0.07), z, fx, 0, fz, v, 0.5, [v, 0.5, st.seed, 0, 0, 1, 1.5, 0]);
  }
  for (let k = 0; k < pts.length - 1; k++) {
    const a = base + k * 2;
    orientedQuad(ch, a, a + 1, a + 3, a + 2);
  }
}

/* ------------------------------------------------------------------ */
/* run sampling helpers (tactile plates, vault covers)                 */
/* ------------------------------------------------------------------ */

function sampleRun(cols: WalkCol[], u: number): WalkCol | null {
  for (let i = 0; i < cols.length - 1; i++) {
    const a = cols[i];
    const b = cols[i + 1];
    const lo = Math.min(a.u, b.u);
    const hi = Math.max(a.u, b.u);
    if (u < lo - 1e-6 || u > hi + 1e-6) continue;
    const t = hi - lo > 1e-6 ? (u - a.u) / (b.u - a.u) : 0;
    const dx = a.dx + (b.dx - a.dx) * t;
    const dz = a.dz + (b.dz - a.dz) * t;
    const dl = Math.hypot(dx, dz) || 1;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      dx: dx / dl,
      dz: dz / dl,
      L: a.L + (b.L - a.L) * t,
      u,
      y0: a.y0 + (b.y0 - a.y0) * t,
      d: a.d + (b.d - a.d) * t,
      ramp: a.ramp || b.ramp,
    };
  }
  return null;
}

/**
 * Cast-iron tactile plate (rust-brown, 0.6 m modules) on a ramp landing,
 * clipped to the run's u-range: a crosswalk landing often straddles the
 * corner sidewalk / edge run seam, and each piece builds its own part.
 * The texture u is measured from the plate centre so the two parts' dome
 * grids meet even though the runs' u directions may be opposite.
 */
function tactilePlate(ctx: BuildCtx, cols: WalkCol[], uC: number, halfW: number): void {
  if (cols.length < 2) return;
  const v0 = CURB_TOP + 0.17;
  const v1 = v0 + 0.6;
  const uLo = Math.min(cols[0].u, cols[cols.length - 1].u);
  const uHi = Math.max(cols[0].u, cols[cols.length - 1].u);
  const a = Math.max(uC - halfW, uLo + 0.01);
  const b = Math.min(uC + halfW, uHi - 0.01);
  if (b - a < 0.1) return;
  const n = Math.max(1, Math.ceil((b - a) / 0.3));
  const us: number[] = [];
  for (let i = 0; i <= n; i++) us.push(a + ((b - a) * i) / n);
  // a vertex on the centre line, where the mirrored texture u folds
  if (uC > a + 0.02 && uC < b - 0.02 && us.every((u) => Math.abs(u - uC) > 0.02)) us.push(uC);
  us.sort((p, q) => p - q);
  const ch = ctx.chunk('tactile', cols[0].x, cols[0].z);
  const base = ch.count;
  let ok = 0;
  for (const u of us) {
    const c = sampleRun(cols, u);
    if (!c) return;
    const y = c.y0 + reveal(c.d, v1) + 0.004;
    for (const v of [v0, v1]) {
      ch.v(c.x + c.dx * v, y, c.z + c.dz * v, 0, 1, 0, 0.5 + Math.abs(u - uC) / 0.6, (v - v0) / 0.6);
    }
    ok++;
  }
  for (let i = 0; i < ok - 1; i++) {
    const a = base + i * 2;
    orientedQuad(ch, a, a + 1, a + 3, a + 2);
  }
}

/** Utility vault lids / valve boxes in the walk. */
function vaultCovers(ctx: BuildCtx, cols: WalkCol[], st: WalkStyle, key: string): void {
  if (cols.length < 2) return;
  const r = ctx.rng(`vault:${key}`);
  const u0 = cols[0].u;
  const u1 = cols[cols.length - 1].u;
  if (Math.abs(u1 - u0) < 8) return;
  const sgn = u1 > u0 ? 1 : -1;
  // Bell / Hydro vaults crowd the main streets; residential walks see the odd one
  const gap = st.zoneA === 'grass' ? 190 : 85;
  for (let u = u0 + sgn * (6 + r() * 30); sgn * (u1 - u) > 4; u += sgn * (gap + r() * 50)) {
    const c = sampleRun(cols, u);
    if (!c || c.ramp || c.d > 0) continue;
    const v = st.furnish + 0.6 + r() * (c.L - st.furnish - 1.4);
    if (v > c.L - 0.6) continue;
    const y = c.y0 + reveal(0, v) + 0.003;
    const dir: V2 = { x: -c.dz, z: c.dx };
    ironRect(ctx, 'vault', c.x + c.dx * v, y, c.z + c.dz * v, dir, 0.42, 0.3, 1, 1);
  }
}

/* ------------------------------------------------------------------ */
/* edge sidewalks                                                      */
/* ------------------------------------------------------------------ */

/** Does the junction at this end build a corner sidewalk on the given side of the edge? */
function cornerJoins(ctx: BuildCtx, end: EdgeEnd, edgeSide: 'L' | 'R'): boolean {
  const j = ctx.junctionAt(end.node.def.id);
  if (!j || (j.type !== 'urban' && j.type !== 'roundabout')) return false;
  // edge-left at the from end is the outgoing left (corner.a); at the to end it is the outgoing right (corner.b)
  const wantA = (edgeSide === 'L') === end.atStart;
  return j.corners.some((c) => c.walk && (wantA ? c.a === end : c.b === end));
}

function buildEdgeWalks(ctx: BuildCtx, edge: EdgeRT): void {
  if (!isUrban(edge.def.kind)) return;
  const path = edgePath(edge);
  const st = styleFor(ctx, edge);
  const ends = ctx.layout.ends.get(edge.def.id)!;
  for (const side of ['L', 'R'] as const) {
    const sg = side === 'L' ? 1 : -1;
    const half = side === 'L' ? edge.halfL : edge.halfR;
    const [w0, w1] = walkRange(ctx.layout, edge, side);
    if (w1 - w0 < 0.5) continue;
    const ramps = edgeRamps(ctx.layout, edge, side);
    const ranges = clipRanges(w0, w1, (s) => {
      for (const v of [0.3, 1.7, SIDEWALK_W - 0.2]) {
        if (ctx.walkBlocked(edge, path.at(s, sg * (half + v)))) return true;
      }
      return false;
    });
    const breaks: number[] = [];
    for (const rp of ramps) breaks.push(rp.t - rp.hw - RAMP_FLARE, rp.t - rp.hw, rp.t, rp.t + rp.hw, rp.t + rp.hw + RAMP_FLARE);
    for (const [a, b] of ranges) {
      const sts = path.stations(a, b, edge.hasElevation ? 2 : 4, breaks);
      const cols: WalkCol[] = sts.map((s) => {
        const f = path.frame(s);
        const d = rampDepth(ramps, s);
        return {
          x: f.x + f.nx * sg * half,
          z: f.z + f.nz * sg * half,
          dx: f.nx * sg,
          dz: f.nz * sg,
          L: SIDEWALK_W,
          u: s,
          y0: ROAD_Y + edge.elev(s),
          d,
          ramp: ramps.some((rp) => Math.abs(s - rp.t) < rp.hw + RAMP_FLARE - 1e-3),
        };
      });
      buildRun(ctx, cols, st);
      for (const rp of ramps) if (rp.t + rp.hw > a && rp.t - rp.hw < b) tactilePlate(ctx, cols, rp.t, Math.min(0.9, rp.hw - 0.15));
      vaultCovers(ctx, cols, st, `${edge.def.id}:${side}:${a.toFixed(1)}`);
      // caps where the run doesn't continue into a corner sidewalk
      const joinsStart = Math.abs(a - w0) < 0.05 && cornerJoins(ctx, ends.from, side);
      const joinsEnd = Math.abs(b - w1) < 0.05 && cornerJoins(ctx, ends.to, side);
      if (!joinsStart) capRun(ctx, cols, true, st);
      if (!joinsEnd) capRun(ctx, cols, false, st);
    }
  }
}

/* ------------------------------------------------------------------ */
/* corner sidewalks                                                    */
/* ------------------------------------------------------------------ */

function cornerCols(c: Corner): WalkCol[] {
  const us = [...c.u];
  for (const r of c.ramps) us.push(r.u - r.hw - RAMP_FLARE, r.u - r.hw, r.u, r.u + r.hw, r.u + r.hw + RAMP_FLARE);
  const uMax = c.u[c.u.length - 1];
  const list = us.filter((u) => u >= 0 && u <= uMax).sort((a, b) => a - b);
  const dedup: number[] = [];
  for (const u of list) if (!dedup.length || u - dedup[dedup.length - 1] > 0.02) dedup.push(u);
  const out: WalkCol[] = [];
  let seg = 0;
  for (const u of dedup) {
    while (seg < c.u.length - 2 && c.u[seg + 1] < u) seg++;
    const u0 = c.u[seg];
    const u1 = c.u[seg + 1] ?? u0;
    const t = u1 - u0 > 1e-6 ? Math.min(1, Math.max(0, (u - u0) / (u1 - u0))) : 0;
    const p0 = c.curb[seg];
    const p1 = c.curb[Math.min(seg + 1, c.curb.length - 1)];
    const o0 = c.outer[seg];
    const o1 = c.outer[Math.min(seg + 1, c.outer.length - 1)];
    const x = p0.x + (p1.x - p0.x) * t;
    const z = p0.z + (p1.z - p0.z) * t;
    const ox = o0.x + (o1.x - o0.x) * t;
    const oz = o0.z + (o1.z - o0.z) * t;
    const L = Math.hypot(ox - x, oz - z);
    const d = rampDepth(c.ramps.map((r) => ({ t: r.u, hw: r.hw })), u);
    out.push({
      x,
      z,
      dx: (ox - x) / (L || 1),
      dz: (oz - z) / (L || 1),
      L: Math.max(L, CURB_TOP + 0.05),
      u,
      y0: ROAD_Y,
      d,
      ramp: c.ramps.some((r) => Math.abs(u - r.u) < r.hw + RAMP_FLARE - 1e-3),
    });
  }
  return out;
}

function buildCornerWalks(ctx: BuildCtx, j: Junction): void {
  if (j.type !== 'urban' && j.type !== 'roundabout') return;
  for (const c of j.corners) {
    if (!c.walk || c.curb.length < 2) continue;
    const cols = cornerCols(c);
    const st = styleFor(ctx, c.a.edge);
    if (c.grass) st.zoneA = 'grass';
    buildRun(ctx, cols, st);
    for (const r of c.ramps) tactilePlate(ctx, cols, r.u, Math.min(0.9, r.hw - 0.15));
  }
}

export function buildWalks(ctx: BuildCtx): void {
  for (const edge of ctx.net.edges.values()) buildEdgeWalks(ctx, edge);
  for (const j of ctx.junctionList) buildCornerWalks(ctx, j);
}
