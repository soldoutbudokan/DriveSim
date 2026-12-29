/**
 * Main-street frontage: subdivides a straight run of property line into
 * Victorian lots with Toronto's rhythm — 14–18 buildings per 100 m, jagged
 * cornice line, no two neighbours alike in colour, height or window spacing,
 * 30–40 % painted fronts, 30–50 % awnings — with occasional laneway gaps.
 */

import { CityBuilder, Frame, Surf } from './builder';
import { buildVictorian, vicHeight, type VicOpts } from './victorian';
import { CHINA_SIGN0, signLit, signTradeBits } from './signs';

export type District = 'queen' | 'chinatown' | 'bathurst';

const RED = [0x8f4535, 0x7a3a2e, 0x9a5040, 0xa4543e, 0x86402f, 0x6f362a, 0x93493a];
const BUFF = [0xcbb483, 0xd4bf90, 0xbfa878, 0xb3a07a];
const BROWN = [0x6b3a2c, 0x7f3a2b, 0x74402f];
const PAINT = [0x262524, 0xe2dfd7, 0x3d3f41, 0x7b2621, 0x2f5f5e, 0xd5c9ad, 0x8b977a, 0x2a3346, 0xb58a3c, 0x5d6b73, 0xc9c4b9, 0x4a2e2a];
const CHINA_PAINT = [0xd8d2c4, 0xc9b9a0, 0x9c3a2e, 0xe5dfcf, 0x6d7f86, 0xc2a35a];
const CORNICE = [0x232323, 0x23382c, 0xe3d9c2, 0xe6e4dd, 0x5a1f1b, 0x6a6a66, 0x2f3d4f];
const SASH = [0xe8e6df, 0xe8e6df, 0xe8e6df, 0x242424, 0x2b3a30, 0x4a3426, 0x8e8c86];
const FRAME = [0x1e1e1e, 0x1e1e1e, 0xb5b9bc, 0x1f3a2e, 0x5a1f1b, 0x2a2a2a, 0x3b3f44];
const AWNING = [0x1c1c1c, 0x23452f, 0x5c1f24, 0x1f2a44, 0x6b2a20, 0x2d2d2d];
const CHINA_AWNING = [0xb4141e, 0xd9a521, 0x2e7d43, 0xc23a22, 0x1d5fa3];

interface Lot {
  o: VicOpts;
  s0: number;
  gapAfter: number;
}

export interface FrontageOpts {
  district: District;
  /** Exposed flanks at the run ends face streets. */
  leftStreet: boolean;
  rightStreet: boolean;
  /** Depth available behind the property line. */
  depth: number;
  rng: () => number;
  /** Laneway openings (m) roughly every this many metres; 0 = none. */
  laneEvery: number;
}

function pick<T>(rng: () => number, arr: T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

export function buildFrontage(b: CityBuilder, f: Frame, length: number, fo: FrontageOpts): { lots: number } {
  const rng = fo.rng;
  const lots: Lot[] = [];
  let s = 0;
  let nextLane = fo.laneEvery > 0 ? fo.laneEvery * (0.6 + rng() * 0.8) : Infinity;
  let prev: VicOpts | null = null;
  let signIdx = Math.floor(rng() * 256);
  while (s < length - 4.5) {
    // lot width: mostly 5.5–6.6, some 4.8, some doubles 10–13
    const r = rng();
    let w = r < 0.12 ? 4.8 + rng() * 0.6 : r < 0.82 ? 5.4 + rng() * 1.4 : 9.5 + rng() * 3.5;
    if (s + w > length) w = length - s;
    if (w < 4.2) {
      if (lots.length) lots[lots.length - 1].o.w += w;
      break;
    }
    const o = makeSpec(fo, w, rng, prev, signIdx++);
    let gap = 0;
    if (s + w > nextLane && length - (s + w) > 14) {
      gap = 4.5 + rng() * 1.5;
      nextLane = s + w + gap + fo.laneEvery * (0.7 + rng() * 0.6);
    }
    lots.push({ o, s0: s, gapAfter: gap });
    prev = gap > 0 ? null : o;
    s += w + gap;
  }
  // neighbour heights for party walls
  for (let i = 0; i < lots.length; i++) {
    const L = lots[i];
    const left = i > 0 && lots[i - 1].gapAfter === 0 ? vicHeight(lots[i - 1].o) : 0;
    const right = i < lots.length - 1 && L.gapAfter === 0 ? vicHeight(lots[i + 1].o) : 0;
    L.o.leftH = left;
    L.o.rightH = right;
    L.o.leftStreet = i === 0 && fo.leftStreet;
    L.o.rightStreet = i === lots.length - 1 && fo.rightStreet;
  }
  for (const L of lots) buildVictorian(b, f.at(L.s0), L.o);
  return { lots: lots.length };
}

/** A shop's look seed whose low bits match its sign; about one in thirty stands empty. */
function shopSeed(r: number, sign: number): number {
  return r % 31 === 0 ? r | 15 : (r & 0xf0) | signTradeBits(sign, r & 15);
}

function makeSpec(fo: FrontageOpts, w: number, rng: () => number, prev: VicOpts | null, signIdx: number): VicOpts {
  const china = fo.district === 'chinatown';
  // storeys: mostly 2–3, some 4
  let storeys = rng() < 0.42 ? 2 : rng() < 0.8 ? 3 : 4;
  if (w > 9 && rng() < 0.5) storeys = Math.max(storeys, 3);
  const gfH = 4.0 + rng() * 0.7;
  let upH = 3.3 + rng() * 0.45;
  if (prev && prev.storeys === storeys && Math.abs(prev.upH - upH) < 0.15) upH += 0.25 * (rng() < 0.5 ? -1 : 1);
  // wall
  const painted = rng() < (china ? 0.55 : 0.34);
  let base = rng() < 0.62 ? pick(rng, RED) : rng() < 0.7 ? pick(rng, BUFF) : pick(rng, BROWN);
  if (prev && !painted && prev.wall === base) base = pick(rng, RED);
  let wall = painted ? pick(rng, china ? CHINA_PAINT : PAINT) : base;
  if (prev && prev.wall === wall) wall = painted ? pick(rng, PAINT) : pick(rng, BUFF);
  const isBuff = BUFF.includes(base);
  const trimSurf = rng() < 0.7 ? Surf.Brick : Surf.Stone;
  const trim = painted ? wall : trimSurf === Surf.Stone ? 0xcdc4b0 : isBuff ? pick(rng, RED) : rng() < 0.6 ? 0xd2bd8c : base;
  // windows: 2–3 on a single lot, 4–5 on a double
  const winW = 0.86 + rng() * 0.18;
  let nWin = Math.max(2, Math.min(6, Math.floor((w - 0.6) / (winW + 0.85))));
  if (prev && prev.nWin === nWin && w < 7 && nWin > 2 && rng() < 0.5) nWin -= 1;
  const head = rng() < 0.5 ? 1 : rng() < 0.55 ? 2 : 0;
  const cornice = rng() < 0.45 ? 0 : rng() < 0.7 ? 1 : 2;
  const awn = rng() < (china ? 0.55 : 0.4);
  const sign = china ? CHINA_SIGN0 + (signIdx % (128 - CHINA_SIGN0)) : signIdx % CHINA_SIGN0;
  const frame = pick(rng, FRAME);
  return {
    w,
    depth: fo.depth,
    storeys,
    gfH,
    upH,
    wallSurf: painted ? Surf.BrickPainted : Surf.Brick,
    wall,
    backBrick: base,
    peel: painted && rng() < 0.3 ? 40 + rng() * 45 : 0,
    trim,
    trimSurf: painted ? Surf.BrickPainted : trimSurf,
    head,
    nWin,
    winW,
    winH: 1.75 + rng() * 0.4,
    sash: pick(rng, SASH),
    cornice,
    corniceTint: pick(rng, CORNICE),
    keystone: head > 0 && rng() < 0.3,
    shop: {
      frame,
      frameMetal: frame === 0xb5b9bc || rng() < 0.4,
      bulkhead: rng() < 0.5 ? frame : pick(rng, [0x2a2a2a, 0x3d3f41, 0x6b6b66, 0x1f3a2e, 0x5a1f1b]),
      entry: Math.floor(rng() * 3),
      door: w < 5.2 ? -1 : rng() < 0.5 ? 0 : 1,
      sign,
      signLit: signLit(sign),
      fascia: china ? 0x2a2a2a : rng() < 0.5 ? 0x1c1c1c : frame,
      awning: awn ? { tint: pick(rng, china ? CHINA_AWNING : AWNING), stripe: rng() < 0.18 ? 30 : 0 } : null,
    },
    leftH: 0,
    rightH: 0,
    leftStreet: false,
    rightStreet: false,
    seed: shopSeed(Math.floor(rng() * 256), sign),
  };
}
