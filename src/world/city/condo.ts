/**
 * Point tower on a podium (§6.3): a 3–6 storey podium built to the lot line
 * with retail at grade and a canopy, a tower floorplate of ≤ 750 m² set back
 * 3–5 m, window-wall skin with slab-edge bands, optional cantilevered
 * balconies with glass guards, a 2-storey mechanical penthouse, and red
 * aviation lights. Offices use the same shell with a different skin flag.
 */

import { CityBuilder, Frame, Surf, Wall } from './builder';
import { opening } from './parts';

export interface TowerOpts {
  /** Podium footprint along the frame (w) and depth. */
  pw: number;
  pd: number;
  podiumStoreys: number;
  /** 0 brick with punched windows, 1 precast, 2 glass. */
  podiumSkin: number;
  podiumTint: number;
  /** Tower footprint and offset from the podium's left edge / front face. */
  tw: number;
  td: number;
  ts: number;
  tt: number;
  floors: number;
  floorH: number;
  module: number;
  glassTint: number;
  office: boolean;
  /** 0 none, 1 stacked balconies on the street face, 2 wrapping two faces. */
  balconies: number;
  slabTint: number;
  /** Stepped top: a smaller upper section for the last floors. */
  stepTop: boolean;
  leftExposed: boolean;
  rightExposed: boolean;
  seed: number;
  /** Shop sign index for the podium (or -1). */
  sign: number;
}

const GF = 5.0;
const PODIUM_FH = 3.4;

export function buildTower(b: CityBuilder, f: Frame, o: TowerOpts): { top: number } {
  b.setCell(f.x(o.pw / 2, -o.pd / 2), f.z(o.pw / 2, -o.pd / 2));
  b.seed(o.seed);
  const pH = GF + (o.podiumStoreys - 1) * PODIUM_FH;
  podium(b, f, o, pH);
  // tower shaft
  const base = pH;
  const steps: Array<{ s0: number; s1: number; t0: number; t1: number; y0: number; y1: number }> = [];
  const shaftH = o.floors * o.floorH;
  if (o.stepTop && o.floors > 24) {
    const lower = Math.round(o.floors * 0.78);
    steps.push({ s0: o.ts, s1: o.ts + o.tw, t0: o.tt - o.td, t1: o.tt, y0: base, y1: base + lower * o.floorH });
    const inset = Math.min(o.tw, o.td) * 0.16;
    steps.push({ s0: o.ts + inset, s1: o.ts + o.tw - inset * 0.4, t0: o.tt - o.td + inset * 0.5, t1: o.tt - inset, y0: base + lower * o.floorH, y1: base + shaftH });
  } else {
    steps.push({ s0: o.ts, s1: o.ts + o.tw, t0: o.tt - o.td, t1: o.tt, y0: base, y1: base + shaftH });
  }
  const p1 = Math.round(o.module * 20) + (o.office ? 128 : 0);
  const p2 = Math.round(o.floorH * 50);
  for (const st of steps) {
    const W = new Wall(b, f);
    const w = st.s1 - st.s0;
    const d = st.t1 - st.t0;
    const h = st.y1 - st.y0;
    b.m(Surf.Curtain, o.glassTint, p1, p2);
    // four faces with module-aligned UVs (v = 0 at the tower base so slabs line up)
    const vy0 = st.y0 - base;
    const vy1 = st.y1 - base;
    const fr = f;
    const P = (s: number, y: number, t: number) => fr.p(s, y, t);
    b.quad(P(st.s0, st.y0, st.t1), P(st.s1, st.y0, st.t1), P(st.s1, st.y1, st.t1), P(st.s0, st.y1, st.t1), [0, vy0], [w, vy0], [w, vy1], [0, vy1]);
    b.quad(P(st.s1, st.y0, st.t0), P(st.s0, st.y0, st.t0), P(st.s0, st.y1, st.t0), P(st.s1, st.y1, st.t0), [0, vy0], [w, vy0], [w, vy1], [0, vy1]);
    b.quad(P(st.s1, st.y0, st.t1), P(st.s1, st.y0, st.t0), P(st.s1, st.y1, st.t0), P(st.s1, st.y1, st.t1), [0, vy0], [d, vy0], [d, vy1], [0, vy1]);
    b.quad(P(st.s0, st.y0, st.t0), P(st.s0, st.y0, st.t1), P(st.s0, st.y1, st.t1), P(st.s0, st.y1, st.t0), [0, vy0], [d, vy0], [d, vy1], [0, vy1]);
    // roof of this step
    b.m(Surf.Roof, 0x6a6863);
    W.top(st.s0, st.s1, st.y1, st.t0, st.t1);
    b.m(Surf.Precast, o.slabTint);
    W.box(st.s0 - 0.05, st.s1 + 0.05, st.y1, st.y1 + 1.1, st.t0 - 0.05, st.t1 + 0.05, 0b111110);
    void h;
  }
  // balconies (cantilevered slabs with glass guards)
  if (o.balconies > 0 && !o.office) {
    const W = new Wall(b, f);
    const st = steps[0];
    const faces: Array<'front' | 'right'> = o.balconies === 2 ? ['front', 'right'] : ['front'];
    const lowerFloors = Math.round((st.y1 - st.y0) / o.floorH);
    for (const face of faces) {
      const len = face === 'front' ? st.s1 - st.s0 : st.t1 - st.t0;
      const nb = Math.max(1, Math.floor(len / 7.5));
      const bw = Math.min(7.0, len / nb - 1.2);
      for (let k = 2; k < lowerFloors; k++) {
        const y = st.y0 + k * o.floorH;
        const stagger = (k % 2) * (o.seed % 3 === 0 ? 1.8 : 0);
        for (let i = 0; i < nb; i++) {
          const c = (i + 0.5) * (len / nb) + stagger - (o.seed % 3 === 0 ? 0.9 : 0);
          if (face === 'front') {
            const s0 = st.s0 + c - bw / 2;
            const s1 = st.s0 + c + bw / 2;
            const t = st.t1;
            b.m(Surf.Concrete, o.slabTint);
            W.box(s0, s1, y - 0.22, y, t, t + 1.7, 0b111110);
            b.m(Surf.Spandrel, 0x7d9aa0);
            W.rect(s0, s1, y, y + 1.07, t + 1.68);
            W.box(s0, s0 + 0.02, y, y + 1.07, t, t + 1.68, 0b010000);
            W.box(s1 - 0.02, s1, y, y + 1.07, t, t + 1.68, 0b100000);
            b.m(Surf.Metal, 0x9ea4a8, 200);
            W.box(s0, s1, y + 1.04, y + 1.09, t + 1.65, t + 1.71, 0b001010);
          } else {
            const sf = f.right(st.s1).at(-st.t1 + 0, 0);
            const RW = new Wall(b, sf);
            const s0 = c - bw / 2;
            const s1 = c + bw / 2;
            b.m(Surf.Concrete, o.slabTint);
            RW.box(s0, s1, y - 0.22, y, 0, 1.7, 0b111110);
            b.m(Surf.Spandrel, 0x7d9aa0);
            RW.rect(s0, s1, y, y + 1.07, 1.68);
            b.m(Surf.Metal, 0x9ea4a8, 200);
            RW.box(s0, s1, y + 1.04, y + 1.09, 1.65, 1.71, 0b001010);
          }
        }
      }
    }
  }
  // mechanical penthouse + aviation lights
  const top = steps[steps.length - 1];
  const W = new Wall(b, f);
  const mw = (top.s1 - top.s0) * 0.55;
  const md = (top.t1 - top.t0) * 0.5;
  const ms = (top.s0 + top.s1) / 2;
  const mt = (top.t0 + top.t1) / 2;
  b.m(Surf.Siding, o.office ? 0x5c6166 : 0x8e9296);
  W.box(ms - mw / 2, ms + mw / 2, top.y1, top.y1 + 6.5, mt - md / 2, mt + md / 2, 0b111011);
  b.m(Surf.Roof, 0x5a5955);
  W.top(ms - mw / 2, ms + mw / 2, top.y1 + 6.5, mt - md / 2, mt + md / 2);
  b.m(Surf.Lamp, 0xff2a1a);
  for (const [s, t] of [[top.s0 + 0.4, top.t1 - 0.4], [top.s1 - 0.4, top.t1 - 0.4], [top.s0 + 0.4, top.t0 + 0.4], [top.s1 - 0.4, top.t0 + 0.4]]) {
    W.box(s - 0.15, s + 0.15, top.y1 + 1.1, top.y1 + 1.45, t - 0.15, t + 0.15, 0b111110);
  }
  return { top: top.y1 + 6.5 };
}

function podium(b: CityBuilder, f: Frame, o: TowerOpts, pH: number): void {
  const W = new Wall(b, f);
  // ground floor: continuous retail glazing with piers and a canopy
  const nb = Math.max(2, Math.round(o.pw / 6));
  const bay = o.pw / nb;
  const skinSurf = o.podiumSkin === 0 ? Surf.Brick : o.podiumSkin === 1 ? Surf.Precast : Surf.Metal;
  const skinP1 = o.podiumSkin === 1 ? 30 : o.podiumSkin === 2 ? 220 : 0;
  for (let i = 0; i < nb; i++) {
    const a = i * bay;
    const e = a + bay;
    b.m(skinSurf, o.podiumTint, skinP1);
    W.box(a, a + 0.5, 0, GF, -0.4, 0, i === 0 ? 0b101010 : 0b111010);
    const g0 = a + 0.5;
    const g1 = i === nb - 1 ? e - 0.5 : e;
    if (i === nb - 1) {
      b.m(skinSurf, o.podiumTint, skinP1);
      W.box(e - 0.5, e, 0, GF, -0.4, 0, 0b011010);
    }
    b.m(skinSurf, o.podiumTint, skinP1);
    W.rect(g0, g1, GF - 0.7, GF, 0);
    opening(b, W, g0, g1, 0.0, GF - 0.7, { reveal: 0.4, wallSurf: skinSurf, wall: o.podiumTint, glass: Surf.GlassShop, seed: o.seed + i * 13, lights: 2, transom: 0.6, frame: 0x2b2e31, frameMetal: true, sill: 0 });
  }
  // canopy
  b.m(Surf.Metal, 0x3b3f43, 200);
  W.box(-0.1, o.pw + 0.1, 3.9, 4.1, 0, 1.8, 0b111110);
  if (o.sign >= 0) {
    b.surf(Surf.Sign, o.sign, 255);
    const sw = Math.min(o.pw * 0.4, 5.6);
    W.rect(o.pw * 0.3 - sw / 2, o.pw * 0.3 + sw / 2, 4.12, 4.82, 0.06, [0, 0, 1, 1]);
  }
  // upper podium storeys
  for (let k = 1; k < o.podiumStoreys; k++) {
    const yb = GF + (k - 1) * PODIUM_FH;
    if (o.podiumSkin === 2) {
      b.m(Surf.Curtain, 0x8fa3a5, Math.round(1.5 * 20) + 128, Math.round(PODIUM_FH * 50));
      W.rect(0, o.pw, yb, yb + PODIUM_FH, 0, [0, 0, o.pw, PODIUM_FH]);
      continue;
    }
    const n = Math.max(2, Math.round(o.pw / 3.2));
    const step = o.pw / n;
    const gaps: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) gaps.push([i * step + 0.55, (i + 1) * step - 0.55]);
    b.m(skinSurf, o.podiumTint, skinP1);
    W.rect(0, o.pw, yb, yb + 0.9);
    W.rect(0, o.pw, yb + PODIUM_FH - 0.5, yb + PODIUM_FH);
    let s = 0;
    for (const [a, e] of gaps) {
      b.m(skinSurf, o.podiumTint, skinP1);
      W.rect(s, a, yb + 0.9, yb + PODIUM_FH - 0.5);
      opening(b, W, a, e, yb + 0.9, yb + PODIUM_FH - 0.5, { reveal: 0.2, wallSurf: skinSurf, wall: o.podiumTint, glass: Surf.GlassWin, seed: o.seed + k * 17 + Math.round(a), lights: 2, transom: 0, frame: 0x2b2e31, frameMetal: true, sill: 2 });
      s = e;
    }
    b.m(skinSurf, o.podiumTint, skinP1);
    W.rect(s, o.pw, yb + 0.9, yb + PODIUM_FH - 0.5);
  }
  // podium roof, parapet, flanks, back
  b.m(Surf.Roof, 0x66645f);
  W.top(0, o.pw, pH, -o.pd, 0);
  b.m(Surf.Precast, 0xb4b0a7);
  W.box(-0.05, o.pw + 0.05, pH, pH + 1.0, -0.3, 0.05, 0b111110);
  b.m(skinSurf, o.podiumTint, skinP1);
  if (o.leftExposed) new Wall(b, f.left(o.pd)).rect(0, o.pd, 0, pH);
  if (o.rightExposed) new Wall(b, f.right(o.pw)).rect(0, o.pd, 0, pH);
  new Wall(b, f.back(o.pw, o.pd)).rect(0, o.pw, 0, pH);
}
