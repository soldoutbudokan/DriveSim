/**
 * Toronto houses for the residential streets, built with the city builder so
 * they share its brick, glass and interiors:
 *
 *  - bay-and-gable semis: the city's signature house. Two mirrored 5.2 m
 *    halves, each with a two-storey canted bay under a steep decorated gable,
 *    doors paired at the party wall under a shared porch;
 *  - Edwardian foursquares: detached, full-width brick-piered porch, hipped
 *    roof with a front dormer;
 *  - the odd modern infill: a flat-roofed box with big black-framed windows.
 *
 * The two halves of a semi are owned separately, so they are often painted
 * differently, which is as Toronto as the gables.
 */

import { mulberry32 } from '../../core/math';
import type { CollisionWorld } from '../../physics/collision';
import { CityBuilder, Frame, Surf, Wall, type V3 } from './builder';
import { opening, type OpeningOpts } from './parts';

export type HouseKind = 'semi' | 'foursquare' | 'infill';

const KINDS: HouseKind[] = ['semi', 'semi', 'semi', 'semi', 'foursquare', 'foursquare', 'foursquare', 'infill'];
export const HOUSE_KINDS = KINDS.length;

const SIZE: Record<HouseKind, { width: number; depth: number }> = {
  semi: { width: 10.6, depth: 11.5 },
  foursquare: { width: 7.6, depth: 10.5 },
  infill: { width: 6.6, depth: 13 },
};

export function houseSize(variant: number): { width: number; depth: number } {
  return SIZE[KINDS[variant % KINDS.length]];
}

export function pickHouseVariant(r: () => number, prev: number): number {
  let v = Math.floor(r() * KINDS.length);
  if (KINDS[v] === 'infill' && prev >= 0 && KINDS[prev] === 'infill') v = 0;
  return v;
}

const BRICKS = [0x8c4130, 0x7d382b, 0x9a4b36, 0x74392e, 0xc2a26e, 0x8a4434];
const PAINTS = [0xe4e1d8, 0x9aa3a6, 0x54606a, 0xd9cfb8, 0x3f4447, 0xb9c2bd];
const TRIMS = [0xeeeae0, 0xe8e4d8, 0x2c3a33, 0x4a2622, 0xf0eee8, 0x33363a, 0xd8cda8];
const DOORS = [0x7d1f1c, 0x1f3b2e, 0x1e2f4a, 0x2a2624, 0xb8862c, 0x5a3421, 0x0f4a55, 0x8a8f8c];
const SHINGLES = [0x4a4744, 0x3d3d40, 0x5a4c42, 0x54524f];

const pick = <T>(r: () => number, a: T[]): T => a[Math.floor(r() * a.length)];

/** Everything the emit helpers need for one house or half-house. */
interface Skin {
  wallSurf: Surf;
  wall: number;
  peel: number;
  trim: number;
  door: number;
  sash: number;
  gable: number;
}

function skin(r: () => number, brick: number): Skin {
  const painted = r() < 0.24;
  const trim = pick(r, TRIMS);
  return {
    wallSurf: painted ? Surf.BrickPainted : Surf.Brick,
    wall: painted ? pick(r, PAINTS) : brick,
    peel: painted ? 40 + r() * 60 : 0,
    trim,
    door: pick(r, DOORS),
    sash: r() < 0.7 ? 0xecebe6 : trim,
    gable: r() < 0.5 ? trim : pick(r, [0x7a5f4a, 0x5b6a64, 0x8d3f33, 0xcfc6ae]),
  };
}

/** Row of wall with openings: spans are filled around each [s0,s1,y0,y1] opening. */
function wallRow(b: CityBuilder, W: Wall, sk: Skin, s0: number, s1: number, y0: number, y1: number, wins: Array<[number, number, number, number]>, o: Partial<OpeningOpts> & { seed: number }): void {
  const wall = (): void => void b.m(sk.wallSurf, sk.wall, 0, sk.peel);
  let s = s0;
  for (const [a, e, wy0, wy1] of [...wins].sort((p, q) => p[0] - q[0])) {
    wall();
    if (a > s) W.rect(s, a, y0, y1);
    if (wy0 > y0) W.rect(a, e, y0, wy0);
    if (y1 > wy1) W.rect(a, e, wy1, y1);
    opening(b, W, a, e, wy0, wy1, {
      reveal: 0.14, wallSurf: sk.wallSurf, wall: sk.wall, wallP2: sk.peel, glass: Surf.GlassWin,
      lights: 1, transom: 0, frame: sk.sash, sill: 1, meet: 0.5, ...o, seed: (o.seed + Math.round(a * 7 + wy0 * 13)) & 255,
    });
    // brick soldier head / stone lintel over the opening
    b.m(sk.wallSurf === Surf.Brick ? Surf.Stone : sk.wallSurf, sk.wallSurf === Surf.Brick ? 0xc9bfa9 : sk.wall, 14);
    W.box(a - 0.1, e + 0.1, wy1, wy1 + 0.2, 0, 0.025, 0b111110);
    s = e;
  }
  wall();
  if (s1 > s) W.rect(s, s1, y0, y1);
}

/** Pitched roof plane a-b (eave, left→right seen from outside) up to c-d, with thickness at the eave. */
function roofPlane(b: CityBuilder, tint: number, a: V3, bb: V3, c: V3, d: V3): void {
  const w = Math.hypot(bb[0] - a[0], bb[2] - a[2]);
  const l = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
  b.m(Surf.Shingle, tint);
  b.quad(a, bb, c, d, [0, 0], [w, 0], [w, l], [0, l]);
}

function steps(b: CityBuilder, W: Wall, s0: number, s1: number, top: number, t0: number): void {
  const n = Math.max(2, Math.round(top / 0.18));
  b.m(Surf.Concrete, 0xa7a299);
  for (let i = 0; i < n; i++) W.box(s0, s1, 0, top * (1 - i / n), t0 + i * 0.28, t0 + (i + 1) * 0.28, 0b111010);
}

function railing(b: CityBuilder, W: Wall, tint: number, s0: number, s1: number, y: number, t: number): void {
  b.m(Surf.Paint, tint);
  W.box(s0, s1, y + 0.86, y + 0.93, t - 0.035, t + 0.035);
  W.box(s0, s1, y + 0.1, y + 0.15, t - 0.025, t + 0.025);
  const n = Math.max(1, Math.round((s1 - s0) / 0.13));
  for (let i = 0; i < n; i++) {
    const s = s0 + ((i + 0.5) / n) * (s1 - s0);
    W.box(s - 0.017, s + 0.017, y + 0.15, y + 0.86, t - 0.017, t + 0.017, 0b110011);
  }
}

function sideRail(b: CityBuilder, W: Wall, tint: number, s: number, y: number, t0: number, t1: number): void {
  b.m(Surf.Paint, tint);
  W.box(s - 0.035, s + 0.035, y + 0.86, y + 0.93, t0, t1);
  W.box(s - 0.025, s + 0.025, y + 0.1, y + 0.15, t0, t1);
  const n = Math.max(1, Math.round((t1 - t0) / 0.13));
  for (let i = 0; i < n; i++) {
    const t = t0 + ((i + 0.5) / n) * (t1 - t0);
    W.box(s - 0.017, s + 0.017, y + 0.15, y + 0.86, t - 0.017, t + 0.017, 0b110011);
  }
}

function frontDoor(b: CityBuilder, W: Wall, sk: Skin, s0: number, s1: number, y0: number, seed: number): void {
  const T = -0.12;
  const top = y0 + 2.1;
  b.m(sk.wallSurf, sk.wall, 0, sk.peel);
  W.sideR(s0, y0, top + 0.45, T, 0);
  W.sideL(s1, y0, top + 0.45, T, 0);
  b.m(Surf.Paint, sk.trim);
  W.box(s0, s0 + 0.09, y0, top + 0.45, T, T + 0.06, 0b101010);
  W.box(s1 - 0.09, s1, y0, top + 0.45, T, T + 0.06, 0b011010);
  W.box(s0 + 0.09, s1 - 0.09, top, top + 0.08, T, T + 0.06, 0b001110);
  W.box(s0, s1, top + 0.38, top + 0.45, T, T + 0.06, 0b000110);
  b.surf(Surf.GlassWin, seed, (s1 - s0) / 0.025, 0.4 / 0.025);
  W.rect(s0, s1, top + 0.08, top + 0.45, T + 0.01, [0, 0, s1 - s0, 0.37]);
  // leaf: rails and stiles around a glazed upper panel
  const a = s0 + 0.09;
  const e = s1 - 0.09;
  b.m(Surf.Paint, sk.door);
  W.rect(a, e, y0, top, T);
  W.box(a + 0.12, e - 0.12, y0 + 0.18, y0 + 0.85, T, T + 0.02, 0b111110);
  b.surf(Surf.GlassWin, seed + 3, (e - a - 0.3) / 0.025, 0.85 / 0.025);
  W.rect(a + 0.15, e - 0.15, y0 + 1.08, y0 + 1.93, T + 0.012, [0, 0, e - a - 0.3, 0.85]);
  b.m(Surf.Metal, 0xb99a52, 60);
  W.box(e - 0.1, e - 0.05, y0 + 0.95, y0 + 1.05, T, T + 0.06);
  // house number plate and mailbox
  b.m(Surf.Metal, 0x25272a, 120);
  W.box(s1 + 0.14, s1 + 0.4, y0 + 1.25, y0 + 1.6, 0, 0.1);
}

const EAVE = 6.5;
const FOUND = 0.75;

function semi(b: CityBuilder, f: Frame, r: () => number, seed: number): void {
  const { width: w2, depth: D } = SIZE.semi;
  const U = w2 / 2;
  const brick = pick(r, BRICKS);
  const roof = pick(r, SHINGLES);
  const RIDGE = EAVE + 3.3;
  const W = new Wall(b, f);
  const skins = [skin(r, brick), skin(r, brick)];
  const bayD = 0.85;
  for (let h = 0; h < 2; h++) {
    const sk = skins[h];
    // unit coordinate a: 0 at the outer wall, U at the party wall
    const iv = (a0: number, a1: number): [number, number] => (h === 0 ? [a0, a1] : [w2 - a1, w2 - a0]);
    const at = (a: number): number => (h === 0 ? a : w2 - a);
    b.seed(seed + h * 31);
    const bay0 = 0.32;
    const bay1 = 3.42;
    /* bay: three canted faces, two storeys */
    const [b0, b1] = iv(bay0, bay1);
    const cant = 0.72;
    const P = (s: number, t: number): [number, number] => [f.x(s, t), f.z(s, t)];
    const faces: Array<[[number, number], [number, number], number]> = [
      [P(b0, 0), P(b0 + cant, bayD), 0.52],
      [P(b0 + cant, bayD), P(b1 - cant, bayD), 1.12],
      [P(b1 - cant, bayD), P(b1, 0), 0.52],
    ];
    for (const [p, q, ww] of faces) {
      const dx = q[0] - p[0];
      const dz = q[1] - p[1];
      const len = Math.hypot(dx, dz);
      // u = (nz, -nx) so n = (-uz, ux)
      const fr = new Frame(p[0], p[1], -dz / len, dx / len);
      const BW = new Wall(b, fr);
      b.m(Surf.Stone, 0x8d877b, 16);
      BW.rect(0, len, 0, FOUND, 0.04);
      BW.top(0, len, FOUND, 0, 0.04);
      const c = len / 2;
      wallRow(b, BW, sk, 0, len, FOUND, 3.65, [[c - ww / 2, c + ww / 2, 1.35, 3.1]], { seed });
      // moulded band between floors
      b.m(Surf.Paint, sk.trim);
      BW.box(-0.03, len + 0.03, 3.65, 3.86, 0, 0.07, 0b111110);
      wallRow(b, BW, sk, 0, len, 3.86, EAVE - 0.1, [[c - ww / 2, c + ww / 2, 4.4, 6.0]], { seed: seed + 5 });
      b.m(Surf.Paint, sk.trim);
      BW.box(-0.03, len + 0.03, EAVE - 0.1, EAVE + 0.1, 0, 0.07, 0b111110);
    }
    /* gable over the bay, projecting on brackets */
    const g0 = b0 - 0.12;
    const g1 = b1 + 0.12;
    const gc = (g0 + g1) / 2;
    const gT = bayD + 0.05;
    const gy = EAVE + 0.1;
    const gTop = RIDGE - 0.15;
    // soffit beneath the gable's overhang beyond the canted corners
    b.m(Surf.Paint, sk.trim);
    W.under(g0, g1, gy, 0, gT);
    // face: shingled/boarded, with an attic light and a sunburst panel
    b.m(Surf.Siding, sk.gable);
    b.tri(f.p(g0, gy, gT), f.p(g1, gy, gT), f.p(gc, gTop, gT), [g0, gy], [g1, gy], [gc, gTop]);
    b.m(Surf.Paint, sk.trim);
    W.box(g0, g1, gy, gy + 0.16, gT, gT + 0.06, 0b111110);
    W.box(gc - 0.36, gc + 0.36, gy + 0.55, gy + 1.5, gT, gT + 0.05, 0b111110);
    b.surf(Surf.GlassWin, seed + h * 9, 0.52 / 0.025, 0.75 / 0.025);
    W.rect(gc - 0.26, gc + 0.26, gy + 0.65, gy + 1.4, gT + 0.055, [0, 0, 0.52, 0.75]);
    b.m(Surf.Paint, sk.trim);
    W.box(gc - 0.02, gc + 0.02, gy + 0.65, gy + 1.4, gT + 0.05, gT + 0.075, 0b110010);
    // bargeboards: thick boards following the rakes, standing proud of the face
    const over = 0.28;
    const bt = gT + over;
    for (const sd of [-1, 1]) {
      const e = sd < 0 ? g0 - 0.2 : g1 + 0.2;
      const slope = (gTop - gy) / (gc - g0);
      const ey = gy - 0.2 * slope;
      const lo = f.p(e, ey - 0.12, bt);
      const lo2 = f.p(e, ey + 0.14, bt);
      const hi = f.p(gc, gTop - 0.12, bt);
      const hi2 = f.p(gc, gTop + 0.14, bt);
      b.m(Surf.Paint, sk.trim);
      if (sd < 0) b.quad(lo, hi, hi2, lo2, [0, 0], [3, 0], [3, 0.26], [0, 0.26]);
      else b.quad(hi, lo, lo2, hi2, [0, 0], [3, 0], [3, 0.26], [0, 0.26]);
      // roof slab of the cross gable running back into the main slope
      const run = (y: number): number => -((y - EAVE) / (RIDGE - EAVE)) * (D / 2);
      const back = run(gTop + 0.14) - 0.1;
      const A = f.p(e, ey + 0.14, bt);
      const Bk = f.p(e, ey + 0.14, 0.2);
      const Ct = f.p(gc, gTop + 0.14, back);
      const Df = f.p(gc, gTop + 0.14, bt);
      if (sd < 0) roofPlane(b, roof, Bk, A, Df, Ct);
      else roofPlane(b, roof, A, Bk, Ct, Df);
      // underside of the overhang
      b.m(Surf.Paint, sk.trim);
      if (sd < 0) b.quad(f.p(e, ey - 0.1, gT), f.p(gc, gTop - 0.1, gT), hi, lo, [0, 0], [3, 0], [3, 0.3], [0, 0.3]);
      else b.quad(lo, hi, f.p(gc, gTop - 0.1, gT), f.p(e, ey - 0.1, gT), [0, 0], [3, 0], [3, 0.3], [0, 0.3]);
    }
    /* flat wall beside the bay: door below, a sash window above */
    const [d0, d1] = iv(bay1, U);
    const dc = at((bay1 + U) / 2 + 0.05);
    b.m(Surf.Stone, 0x8d877b, 16);
    W.rect(d0, d1, 0, FOUND, 0.03);
    b.m(sk.wallSurf, sk.wall, 0, sk.peel);
    W.rect(d0, dc - 0.52, FOUND, 3.3);
    W.rect(dc + 0.52, d1, FOUND, 3.3);
    frontDoor(b, W, sk, dc - 0.52, dc + 0.52, FOUND, seed + h * 5);
    b.m(sk.wallSurf, sk.wall, 0, sk.peel);
    W.rect(d0, d1, 3.3, 3.86);
    wallRow(b, W, sk, d0, d1, 3.86, EAVE, [[dc - 0.42, dc + 0.42, 4.4, 6.0]], { seed: seed + 17 });
    // sliver of wall outside the bay
    const [o0, o1] = iv(0, bay0);
    b.m(sk.wallSurf, sk.wall, 0, sk.peel);
    W.rect(o0, o1, 0, EAVE);
    /* outer side wall, up into the main gable */
    const sf = h === 0 ? f.left(D) : f.right(w2);
    const SW = new Wall(b, sf);
    b.m(Surf.Stone, 0x8d877b, 16);
    SW.rect(0, D, 0, FOUND, 0.03);
    const z1 = h === 0 ? D - 4 : 3;
    wallRow(b, SW, sk, 0, D, FOUND, 3.7, [[z1, z1 + 0.8, 1.6, 2.9]], { seed: seed + 40 });
    wallRow(b, SW, sk, 0, D, 3.7, EAVE, [[z1 + 0.6, z1 + 1.4, 4.4, 5.8], [D - z1 - 1.6, D - z1 - 0.8, 4.4, 5.8]], { seed: seed + 50 });
    b.m(sk.wallSurf, sk.wall, 0, sk.peel);
    b.tri(sf.p(0, EAVE, 0), sf.p(D, EAVE, 0), sf.p(D / 2, RIDGE, 0), [0, EAVE], [D, EAVE], [D / 2, RIDGE]);
    /* chimney on the outer wall */
    if (r() < 0.75) {
      b.m(Surf.Brick, brick);
      const cs = at(0.5);
      W.box(cs - 0.4, cs + 0.4, EAVE + 0.8, RIDGE + 1.2, -D * 0.55 - 0.3, -D * 0.55 + 0.3, 0b111011);
      b.m(Surf.Precast, 0xa9a49a);
      W.box(cs - 0.46, cs + 0.46, RIDGE + 1.2, RIDGE + 1.32, -D * 0.55 - 0.36, -D * 0.55 + 0.36);
      b.m(Surf.Stucco, 0x9a5a3e);
      b.cylinder(f.x(cs - 0.15, -D * 0.55), RIDGE + 1.32 + f.baseY, f.z(cs - 0.15, -D * 0.55), 0.11, 0.35, 8);
      b.cylinder(f.x(cs + 0.17, -D * 0.55), RIDGE + 1.32 + f.baseY, f.z(cs + 0.17, -D * 0.55), 0.11, 0.35, 8);
    }
    /* downspout at the outer corner */
    b.m(Surf.Metal, 0xc9c8c2, 60);
    const ds = at(0.16);
    W.box(ds - 0.04, ds + 0.04, 0.2, EAVE - 0.05, 0.02, 0.1, 0b110010);
  }
  /* main roof: ridge parallel to the street, party wall parapet */
  const e = 0.35;
  const sl = (RIDGE - EAVE) / (D / 2);
  const ey = EAVE - 0.3 * sl;
  roofPlane(b, roof, f.p(-e, ey, 0.3), f.p(w2 + e, ey, 0.3), f.p(w2 + e, RIDGE, -D / 2), f.p(-e, RIDGE, -D / 2));
  roofPlane(b, roof, f.p(w2 + e, ey, -D - 0.3), f.p(-e, ey, -D - 0.3), f.p(-e, RIDGE, -D / 2), f.p(w2 + e, RIDGE, -D / 2));
  b.m(Surf.Paint, 0xe6e3da);
  // eaves gutter over the entries and rake fascias
  W.box(3.4, w2 - 3.4, ey - 0.12, ey + 0.02, 0.28, 0.4);
  for (const s of [-e, w2 + e - 0.03]) {
    for (const back of [false, true]) {
      const t0 = back ? -D - 0.3 : 0.3;
      const a = f.p(s, ey - 0.18, t0);
      const c = f.p(s, RIDGE - 0.18, -D / 2);
      const c2 = f.p(s, RIDGE + 0.01, -D / 2);
      const a2 = f.p(s, ey + 0.01, t0);
      const flip = (s < 0) === back;
      b.quad(flip ? a : c, flip ? c : a, flip ? c2 : a2, flip ? a2 : c2, [0, 0], [6, 0], [6, 0.2], [0, 0.2]);
      b.quad(flip ? c : a, flip ? a : c, flip ? a2 : c2, flip ? c2 : a2, [0, 0], [6, 0], [6, 0.2], [0, 0.2]);
    }
  }
  b.m(Surf.Brick, brick);
  // rear wall
  const BW = new Wall(b, f.back(w2, D));
  wallRow(b, BW, { ...skins[0], wallSurf: Surf.Brick, wall: brick }, 0, w2, 0, 3.7, [[1.5, 2.6, 1.2, 2.8], [w2 - 2.6, w2 - 1.5, 1.2, 2.8]], { seed: seed + 60 });
  wallRow(b, BW, { ...skins[0], wallSurf: Surf.Brick, wall: brick }, 0, w2, 3.7, EAVE, [[1.5, 2.6, 4.3, 5.8], [w2 - 2.6, w2 - 1.5, 4.3, 5.8]], { seed: seed + 70 });
  /* shared porch across the paired doors */
  const p0 = 3.5;
  const p1 = w2 - 3.5;
  const pd = 1.75;
  const sk = skins[0];
  b.m(Surf.Siding, 0x7d7a74);
  W.box(p0, p1, 0.05, FOUND - 0.06, 0.05, pd - 0.05, 0b110010);
  b.m(Surf.Paint, 0x7c7f80);
  W.box(p0 - 0.05, p1 + 0.05, FOUND - 0.06, FOUND, 0, pd, 0b111010);
  b.m(Surf.Paint, sk.trim);
  const py = 3.25;
  for (const s of [p0 + 0.1, (p0 + p1) / 2, p1 - 0.1]) {
    W.box(s - 0.06, s + 0.06, FOUND, py, pd - 0.2, pd - 0.08, 0b110011);
    W.box(s - 0.1, s + 0.1, FOUND, FOUND + 0.2, pd - 0.24, pd - 0.04, 0b111011);
    W.box(s - 0.1, s + 0.1, py - 0.18, py, pd - 0.24, pd - 0.04, 0b110111);
  }
  W.box(p0 - 0.1, p1 + 0.1, py, py + 0.24, 0, pd, 0b110110);
  roofPlane(b, roof, f.p(p0 - 0.2, py + 0.24, pd + 0.15), f.p(p1 + 0.2, py + 0.24, pd + 0.15), f.p(p1 + 0.2, py + 0.78, 0), f.p(p0 - 0.2, py + 0.78, 0));
  b.m(Surf.Paint, sk.trim);
  b.tri(f.p(p0 - 0.2, py + 0.24, 0), f.p(p0 - 0.2, py + 0.24, pd + 0.15), f.p(p0 - 0.2, py + 0.78, 0), [0, 0], [1.9, 0], [0, 0.54]);
  b.tri(f.p(p1 + 0.2, py + 0.24, pd + 0.15), f.p(p1 + 0.2, py + 0.24, 0), f.p(p1 + 0.2, py + 0.78, 0), [1.9, 0], [0, 0], [0, 0.54]);
  const mid = (p0 + p1) / 2;
  sideRail(b, W, sk.trim, p0 + 0.1, FOUND, 0, pd - 0.2);
  sideRail(b, W, sk.trim, p1 - 0.1, FOUND, 0, pd - 0.2);
  railing(b, W, sk.trim, mid - 0.4, mid + 0.4, FOUND, pd - 0.14);
  steps(b, W, p0 + 0.2, mid - 0.42, FOUND, pd);
  steps(b, W, mid + 0.42, p1 - 0.2, FOUND, pd);
}

function foursquare(b: CityBuilder, f: Frame, r: () => number, seed: number): void {
  const { width: w, depth: D } = SIZE.foursquare;
  const W = new Wall(b, f);
  const brick = pick(r, BRICKS);
  const sk = skin(r, brick);
  const roof = pick(r, SHINGLES);
  b.seed(seed);
  const doorLeft = r() < 0.5;
  const mir = (a: number, e: number): [number, number] => (doorLeft ? [a, e] : [w - e, w - a]);
  b.m(Surf.Stone, 0x8b8579, 18);
  W.rect(0, w, 0, FOUND, 0.03);
  const [d0, d1] = mir(0.85, 1.95);
  const [w0, w1] = mir(3.1, 6.6);
  // ground floor: door and a wide three-light window
  b.m(sk.wallSurf, sk.wall, 0, sk.peel);
  W.rect(Math.min(d0, w1), 0, FOUND, FOUND);
  const lo = Math.min(d1, w1);
  const hi = Math.max(d0, w0);
  W.rect(0, Math.min(d0, w0), FOUND, 3.7);
  W.rect(lo, hi, FOUND, 3.7);
  W.rect(Math.max(d1, w1), w, FOUND, 3.7);
  W.rect(d0, d1, FOUND + 2.55, 3.7);
  frontDoor(b, W, sk, d0, d1, FOUND, seed + 2);
  b.m(sk.wallSurf, sk.wall, 0, sk.peel);
  W.rect(w0, w1, FOUND, 1.35);
  W.rect(w0, w1, 3.05, 3.7);
  opening(b, W, w0, w1, 1.35, 3.05, { reveal: 0.14, wallSurf: sk.wallSurf, wall: sk.wall, wallP2: sk.peel, glass: Surf.GlassWin, seed: seed + 4, lights: 3, transom: 0.45, frame: sk.sash, sill: 1 });
  wallRow(b, W, sk, 0, w, 3.7, EAVE + 0.1, [[0.9, 2.2, 4.5, 6.0], [w - 2.2, w - 0.9, 4.5, 6.0]], { seed: seed + 6 });
  // sides and rear
  for (const [sf, len] of [[f.left(D), D], [f.right(w), D], [f.back(w, D), w]] as Array<[Frame, number]>) {
    const SW = new Wall(b, sf);
    b.m(Surf.Stone, 0x8b8579, 18);
    SW.rect(0, len, 0, FOUND, 0.03);
    wallRow(b, SW, sk, 0, len, FOUND, 3.7, [[len * 0.25, len * 0.25 + 0.9, 1.6, 3.0], [len * 0.62, len * 0.62 + 0.9, 1.6, 3.0]], { seed: seed + 10 });
    wallRow(b, SW, sk, 0, len, 3.7, EAVE + 0.1, [[len * 0.22, len * 0.22 + 0.9, 4.5, 5.9], [len * 0.65, len * 0.65 + 0.9, 4.5, 5.9]], { seed: seed + 20 });
  }
  // hipped roof with deep soffits
  const o = 0.55;
  const y0 = EAVE + 0.1;
  const rise = 2.9;
  b.m(Surf.Paint, sk.trim);
  W.box(-o, w + o, y0, y0 + 0.2, -D - o, o, 0b110111);
  const rl = (D - w) / 2;
  const y1 = y0 + 0.2;
  const R0 = f.p(w / 2, y1 + rise, -D / 2 + rl + 0.3);
  const R1 = f.p(w / 2, y1 + rise, -D / 2 - rl - 0.3);
  const A = f.p(-o, y1, o);
  const B = f.p(w + o, y1, o);
  const C = f.p(w + o, y1, -D - o);
  const E = f.p(-o, y1, -D - o);
  const L = Math.hypot(rise, w / 2 + o);
  b.m(Surf.Shingle, roof);
  b.tri(A, B, R0, [0, 0], [w + 2 * o, 0], [w / 2 + o, L]);
  b.tri(C, E, R1, [0, 0], [w + 2 * o, 0], [w / 2 + o, L]);
  b.quad(B, C, R1, R0, [0, 0], [D + 2 * o, 0], [D / 2 + o + rl, L], [D / 2 + o - rl, L]);
  b.quad(E, A, R0, R1, [0, 0], [D + 2 * o, 0], [D / 2 + o + rl, L], [D / 2 + o - rl, L]);
  // front dormer
  const dw = 1.15;
  const dt = -0.9;
  const dy0 = y1 + 0.75;
  const dy1 = y1 + 1.95;
  const c = w / 2;
  b.m(Surf.Shingle, sk.gable);
  W.box(c - dw, c + dw, dy0, dy1, dt - 2.2, dt, 0b110000);
  b.m(Surf.Siding, sk.gable);
  W.rect(c - dw, c + dw, dy0, dy1, dt);
  for (const s of [c - 0.52, c + 0.52]) {
    b.m(Surf.Paint, sk.trim);
    W.box(s - 0.42, s + 0.42, dy0 + 0.18, dy1 - 0.1, dt, dt + 0.05, 0b111110);
    b.surf(Surf.GlassWin, seed + Math.round(s * 9), 0.66 / 0.025, 0.76 / 0.025);
    W.rect(s - 0.33, s + 0.33, dy0 + 0.26, dy1 - 0.18, dt + 0.055, [0, 0, 0.66, 0.76]);
  }
  b.m(Surf.Paint, sk.trim);
  W.box(c - dw - 0.25, c + dw + 0.25, dy1, dy1 + 0.12, dt - 2.4, dt + 0.25, 0b110110);
  const dA = f.p(c - dw - 0.25, dy1 + 0.12, dt + 0.25);
  const dB = f.p(c + dw + 0.25, dy1 + 0.12, dt + 0.25);
  const dR = f.p(c, dy1 + 0.85, dt - 1.0);
  const dRb = f.p(c, dy1 + 0.85, dt - 3.0);
  b.m(Surf.Shingle, roof);
  b.tri(dA, dB, dR, [0, 0], [2.8, 0], [1.4, 1.5]);
  b.quad(dB, f.p(c + dw + 0.25, dy1 + 0.12, dt - 3.0), dRb, dR, [0, 0], [3.2, 0], [3.2, 1.5], [1.2, 1.5]);
  b.quad(f.p(c - dw - 0.25, dy1 + 0.12, dt - 3.0), dA, dR, dRb, [0, 0], [3.2, 0], [2, 1.5], [0, 1.5]);
  // chimney
  b.m(Surf.Brick, brick);
  W.box(w - 0.9, w - 0.1, y0, y1 + rise + 0.9, -D * 0.6, -D * 0.6 + 0.6, 0b111011);
  // full-width porch on brick piers
  const pd = 2.1;
  const py = 3.2;
  b.m(sk.wallSurf, sk.wall, 0, sk.peel);
  const [s0, s1] = [d0 - 0.15, d1 + 0.15];
  W.box(0.1, w - 0.1, 0, FOUND - 0.05, 0.05, pd - 0.05, 0b110010);
  b.m(Surf.Paint, 0x83878a);
  W.box(0.0, w, FOUND - 0.05, FOUND, 0, pd, 0b111010);
  for (const s of [0.35, s1 < w / 2 ? s1 + 0.35 : s0 - 0.35, w - 0.35]) {
    b.m(sk.wallSurf, sk.wall, 0, sk.peel);
    W.box(s - 0.24, s + 0.24, FOUND, FOUND + 1.05, pd - 0.55, pd - 0.07, 0b110011);
    b.m(Surf.Stone, 0xc4bca8, 18);
    W.box(s - 0.28, s + 0.28, FOUND + 1.05, FOUND + 1.13, pd - 0.59, pd - 0.03);
    b.m(Surf.Paint, sk.trim);
    W.box(s - 0.13, s + 0.13, FOUND + 1.13, py, pd - 0.44, pd - 0.18, 0b110011);
  }
  b.m(Surf.Paint, sk.trim);
  W.box(-0.05, w + 0.05, py, py + 0.3, 0, pd, 0b110110);
  roofPlane(b, roof, f.p(-0.25, py + 0.3, pd + 0.25), f.p(w + 0.25, py + 0.3, pd + 0.25), f.p(w + 0.25, py + 0.95, 0), f.p(-0.25, py + 0.95, 0));
  b.m(Surf.Siding, sk.gable);
  b.tri(f.p(-0.2, py + 0.3, 0), f.p(-0.2, py + 0.3, pd + 0.2), f.p(-0.2, py + 0.95, 0), [0, 0], [2.3, 0], [0, 0.65]);
  b.tri(f.p(w + 0.2, py + 0.3, pd + 0.2), f.p(w + 0.2, py + 0.3, 0), f.p(w + 0.2, py + 0.95, 0), [2.3, 0], [0, 0], [0, 0.65]);
  if (s1 < w / 2) railing(b, W, sk.trim, s1 + 0.6, w - 0.6, FOUND, pd - 0.3);
  else railing(b, W, sk.trim, 0.6, s0 - 0.6, FOUND, pd - 0.3);
  steps(b, W, s0, s1, FOUND, pd);
}

function infill(b: CityBuilder, f: Frame, r: () => number, seed: number): void {
  const { width: w, depth: D } = SIZE.infill;
  const W = new Wall(b, f);
  b.seed(seed);
  const sk: Skin = { wallSurf: Surf.Stucco, wall: pick(r, [0xe6e4df, 0x3a3c3f, 0xb9b6af]), peel: 0, trim: 0x1f2123, door: 0x5b3a22, sash: 0x1b1c1e, gable: 0x7a4e2c };
  const H = 9.3;
  const frame = 0x1b1c1e;
  const op = { lights: 2, meet: 0, transom: 0, frame, frameMetal: true, sill: 0 as const };
  b.m(Surf.Brick, 0x2e2f31);
  W.rect(0, w, 0, 0.5, 0.02);
  b.m(sk.wallSurf, sk.wall);
  W.rect(0, 0.5, 0.5, 3.3);
  W.rect(1.75, 2.3, 0.5, 3.3);
  W.rect(w - 0.4, w, 0.5, 3.3);
  W.rect(2.3, w - 0.4, 0.5, 0.75);
  W.rect(2.3, w - 0.4, 3.0, 3.3);
  W.rect(0.5, 1.75, 3.05, 3.3);
  frontDoor(b, W, sk, 0.5, 1.75, 0.5, seed);
  opening(b, W, 2.3, w - 0.4, 0.75, 3.0, { reveal: 0.12, wallSurf: sk.wallSurf, wall: sk.wall, glass: Surf.GlassWin, seed, ...op, lights: 3 });
  // cedar-clad upper box, cantilevered a little
  const t = 0.5;
  const up = new Frame(f.x(0, t), f.z(0, t), f.nx, f.nz, f.baseY);
  const UW = new Wall(b, up);
  const cedar: Skin = { ...sk, wallSurf: Surf.Siding, wall: 0x8a5a34 };
  b.m(Surf.Stucco, sk.wall);
  W.under(0, w, 3.3, 0, t);
  wallRow(b, UW, cedar, 0, w, 3.3, 6.3, [[0.6, w - 0.6, 3.9, 5.9]], { seed, ...op, lights: 3 });
  wallRow(b, UW, sk, 0, w, 6.3, H, [[0.6, 2.4, 6.9, 8.8], [w - 2.6, w - 0.6, 6.9, 8.8]], { seed: seed + 5, ...op, lights: 1 });
  b.m(sk.wallSurf, sk.wall);
  UW.sideL(0, 3.3, H, -t, 0);
  UW.sideR(w, 3.3, H, -t, 0);
  for (const [sf, len] of [[f.left(D), D], [f.right(w), D], [f.back(w, D), w]] as Array<[Frame, number]>) {
    const SW = new Wall(b, sf);
    b.m(sk.wallSurf, sk.wall);
    SW.rect(0, len, 0, H);
  }
  b.m(Surf.Roof, 0x66645f);
  W.top(0, w, H - 0.3, -D, t);
  b.m(Surf.Metal, 0x2a2c2e, 200);
  W.box(-0.03, w + 0.03, H, H + 0.08, t - 0.2, t + 0.04, 0b111110);
  steps(b, W, 0.4, 1.85, 0.5, 0.02);
}

/** Wheeled carts by the side path: Toronto's blue (recycling), green (organics) and grey (garbage). */
function bins(b: CityBuilder, f: Frame, s: number, t: number, r: () => number): void {
  const W = new Wall(b, f);
  const set: Array<[number, number, number]> = [[0x1d4f9e, 0.6, 1.1], [0x3c4144, 0.55, 1.02], [0x2f6b3a, 0.42, 0.8]];
  let x = s;
  for (const [c, w, h] of set) {
    if (r() < 0.2) continue;
    b.m(Surf.Paint, c);
    W.box(x, x + w, 0.12, h, t, t + w * 1.05, 0b110011);
    b.m(Surf.Paint, c);
    W.box(x - 0.03, x + w + 0.03, h, h + 0.07, t - 0.05, t + w * 1.05 + 0.05);
    b.m(Surf.Dark, 0x111111);
    W.box(x + 0.04, x + w - 0.04, 0, 0.18, t - 0.02, t + 0.16);
    x += w + 0.1;
  }
}

export interface HouseSite {
  x: number;
  z: number;
  heading: number;
  variant: number;
  setback?: number;
}

/** Build every house into the builder's cells and register its collider. */
export function buildHouse(b: CityBuilder, site: HouseSite, collision: CollisionWorld): void {
  const kind = KINDS[site.variant % KINDS.length];
  const { width: w, depth: D } = SIZE[kind];
  const seed = (Math.abs(Math.round(site.x * 13 + site.z * 7)) * 2654435761) >>> 0;
  const r = mulberry32(seed);
  const nx = Math.sin(site.heading);
  const nz = Math.cos(site.heading);
  // frontage's left end: centre + n·D/2 − u·w/2, u = (nz, −nx)
  const f = new Frame(site.x + (nx * D) / 2 - (nz * w) / 2, site.z + (nz * D) / 2 + (nx * w) / 2, nx, nz);
  b.setCell(site.x, site.z);
  const sd = seed & 255;
  if (kind === 'semi') semi(b, f, r, sd);
  else if (kind === 'foursquare') foursquare(b, f, r, sd);
  else infill(b, f, r, sd);
  // front walk to the sidewalk
  const W = new Wall(b, f);
  const set = site.setback ?? 5;
  const walks = kind === 'semi' ? [3.7 + 0.6, w - 3.7 - 0.6] : [w / 2 < 3.5 ? 1.15 : w / 2];
  b.m(Surf.Concrete, 0xb3aea4, 12);
  for (const s of kind === 'foursquare' ? [] : walks) W.box(s - 0.55, s + 0.55, 0, 0.05, 1.8, set, 0b111010);
  if (r() < 0.55) bins(b, f, kind === 'semi' ? 0.3 : 0.2, 2.4, r);
  collision.addOBB({ x: site.x, z: site.z, heading: site.heading, halfW: w / 2 + 0.2, halfL: D / 2 + 0.6, tag: 'building' });
}
