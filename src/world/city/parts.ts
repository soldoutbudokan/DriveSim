/** Shared facade parts: punched openings with reveals, glazing and frames. */

import { CityBuilder, Surf, Wall } from './builder';

export interface OpeningOpts {
  /** Reveal depth (m) from the wall face to the glass. */
  reveal: number;
  /** Wall surface/tint for the reveal faces. */
  wallSurf: Surf;
  wall: number;
  wallP2?: number;
  /** Glass kind. */
  glass: Surf;
  seed: number;
  /** Vertical glazing bars (lights across) and a transom bar height from the top (0 = none). */
  lights: number;
  transom: number;
  frame: number;
  frameMetal?: boolean;
  /** Sill: 0 none, 1 stone, 2 metal flashing. */
  sill: number;
  sillTint?: number;
  /** Horizontal meeting rail fraction (0 = none). */
  meet?: number;
}

/**
 * An opening s0..s1 × y0..y1 punched into the wall plane t=0. Draws reveals,
 * glass, glazing bars and the sill; the caller draws the wall around it.
 */
export function opening(b: CityBuilder, W: Wall, s0: number, s1: number, y0: number, y1: number, o: OpeningOpts): void {
  const d = o.reveal;
  const gt = -d + 0.04;
  b.m(o.wallSurf, o.wall, 0, o.wallP2 ?? 0);
  W.sideR(s0, y0, y1, -d, 0);
  W.sideL(s1, y0, y1, -d, 0);
  W.under(s0, s1, y1, -d, 0);
  W.top(s0, s1, y0, -d, 0);
  const ww = s1 - s0;
  const hh = y1 - y0;
  b.surf(o.glass, o.seed, ww / 0.025, hh / 0.025);
  W.rect(s0, s1, y0, y1, gt, [0, 0, ww, hh]);
  const fs = o.frameMetal ? Surf.Metal : Surf.Paint;
  b.m(fs, o.frame, o.frameMetal ? 200 : 0);
  const fw = 0.06;
  W.box(s0, s0 + fw, y0, y1, gt, gt + 0.05, 0b101010);
  W.box(s1 - fw, s1, y0, y1, gt, gt + 0.05, 0b011010);
  W.box(s0 + fw, s1 - fw, y0, y0 + 0.07, gt, gt + 0.05, 0b001010);
  W.box(s0 + fw, s1 - fw, y1 - 0.06, y1, gt, gt + 0.05, 0b000110);
  for (let i = 1; i < o.lights; i++) {
    const x = s0 + (i / o.lights) * ww;
    W.box(x - 0.03, x + 0.03, y0 + 0.07, y1 - 0.06, gt, gt + 0.05, 0b110010);
  }
  if (o.transom > 0) {
    const yt = y1 - o.transom;
    W.box(s0 + fw, s1 - fw, yt - 0.035, yt + 0.035, gt, gt + 0.055, 0b001110);
  }
  if (o.meet && o.meet > 0) {
    const ym = y0 + hh * o.meet;
    W.box(s0 + fw, s1 - fw, ym - 0.03, ym + 0.03, gt, gt + 0.06, 0b001110);
  }
  if (o.sill === 1) {
    b.m(Surf.Stone, o.sillTint ?? 0xcfc7b4, 12);
    W.box(s0 - 0.06, s1 + 0.06, y0 - 0.1, y0 + 0.012, -0.04, 0.06);
  } else if (o.sill === 2) {
    b.m(Surf.Metal, o.sillTint ?? 0x8d9094, 200);
    W.box(s0 - 0.02, s1 + 0.02, y0 - 0.03, y0 + 0.01, -0.04, 0.05, 0b111110);
  }
}

/** Fill a wall band y0..y1 across s=0..w with openings cut out at [s0,s1] spans. */
export function wallWithGaps(W: Wall, w: number, y0: number, y1: number, gaps: Array<[number, number]>, t = 0): void {
  let s = 0;
  for (const [a, e] of gaps) {
    if (a > s + 0.001) W.rect(s, a, y0, y1, t);
    s = e;
  }
  if (w > s + 0.001) W.rect(s, w, y0, y1, t);
}
