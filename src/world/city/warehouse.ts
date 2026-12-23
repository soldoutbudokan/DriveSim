/**
 * Brick-and-beam warehouse / loft (King-Spadina, Fashion District), also
 * used with stone or precast skins for University Ave's institutional
 * blocks: full-height piers at 4.5–6 m centres with recessed spandrels,
 * grouped windows per bay, a 1–2 storey stone base with big openings,
 * optional round-arched top floor and a corbelled parapet (§6.2, §6.5).
 */

import { CityBuilder, Frame, Surf, Wall } from './builder';
import { opening, wallWithGaps } from './parts';

export interface WarehouseOpts {
  w: number;
  depth: number;
  storeys: number;
  gfH: number;
  upH: number;
  bay: number;
  wallSurf: Surf;
  wall: number;
  wallP1?: number;
  baseSurf: Surf;
  base: number;
  baseStoreys: number;
  archTop: boolean;
  lights: number;
  frame: number;
  frameMetal: boolean;
  /** Retail at grade (glass) rather than loading doors / office windows. */
  retail: boolean;
  sign: number;
  leftH: number;
  rightH: number;
  leftStreet: boolean;
  rightStreet: boolean;
  seed: number;
  /** Parapet coping tint. */
  coping: number;
}

export function warehouseHeight(o: WarehouseOpts): number {
  return o.gfH + (o.storeys - 1) * o.upH + 1.1;
}

export function buildWarehouse(b: CityBuilder, f: Frame, o: WarehouseOpts): number {
  b.setCell(f.x(o.w / 2, 0), f.z(o.w / 2, 0));
  b.seed(o.seed);
  const H = warehouseHeight(o);
  facade(b, new Wall(b, f), o, o.w, true, H);
  // flanks: facade treatment when they face a street, plain brick otherwise
  for (const left of [true, false]) {
    const nH = left ? o.leftH : o.rightH;
    if (nH >= H - 0.05) continue;
    const sf = left ? f.left(o.depth) : f.right(o.w);
    const W = new Wall(b, sf);
    if (left ? o.leftStreet : o.rightStreet) {
      facade(b, W, o, o.depth, false, H);
    } else {
      b.m(Surf.Brick, o.wallSurf === Surf.Brick ? o.wall : 0x8a5a48);
      W.rect(0, o.depth, Math.max(0, nH), H);
    }
  }
  // rear wall and roof
  const W = new Wall(b, f.back(o.w, o.depth));
  b.m(Surf.Brick, o.wallSurf === Surf.Brick ? o.wall : 0x8a5a48);
  W.rect(0, o.w, 0, H);
  const roof = new Wall(b, f);
  b.m(Surf.Roof, 0x5f5d59);
  roof.top(0, o.w, H - 0.9, -o.depth, -0.35);
  b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
  roof.box(0, o.w, H - 0.9, H - 0.1, -0.35, -0.35 + 0.001, 0b000001);
  // rooftop: stair/elevator penthouse and a water-cooling unit
  b.m(Surf.Brick, o.wallSurf === Surf.Brick ? o.wall : 0x8a5a48);
  const px = o.w * (0.25 + ((o.seed * 37) % 50) / 100);
  roof.box(px - 2.2, px + 2.2, H - 0.9, H + 2.6, -o.depth * 0.6 - 2, -o.depth * 0.6 + 2, 0b111011);
  b.m(Surf.Roof, 0x55534f);
  roof.top(px - 2.3, px + 2.3, H + 2.6, -o.depth * 0.6 - 2.1, -o.depth * 0.6 + 2.1);
  b.m(Surf.Metal, 0x8e9196, 220);
  roof.box(o.w * 0.7 - 1.2, o.w * 0.7 + 1.2, H - 0.9, H + 0.6, -o.depth * 0.35 - 1.5, -o.depth * 0.35 + 1.5, 0b111011);
  return H;
}

function facade(b: CityBuilder, W: Wall, o: WarehouseOpts, len: number, front: boolean, H: number): void {
  const nb = Math.max(2, Math.round(len / o.bay));
  const bay = len / nb;
  const pier = Math.min(0.85, bay * 0.16);
  const pierP = 0.14; // piers stand proud of the infill
  const baseTop = o.gfH + (o.baseStoreys - 1) * o.upH;
  // ---- base (ground + mezzanine) ----
  const gaps: Array<[number, number]> = [];
  for (let i = 0; i < nb; i++) gaps.push([i * bay + pier / 2, (i + 1) * bay - pier / 2]);
  b.m(o.baseSurf, o.base, 25);
  // base piers
  for (let i = 0; i <= nb; i++) {
    const s = Math.max(0, Math.min(len, i * bay));
    const a = Math.max(0, s - pier / 2);
    const e = Math.min(len, s + pier / 2);
    W.box(a, e, 0, baseTop, 0, pierP, i === 0 ? 0b101010 : i === nb ? 0b011010 : 0b111010);
  }
  for (let i = 0; i < nb; i++) {
    const [a, e] = gaps[i];
    const y1 = o.gfH - 0.6;
    if (o.retail && front) {
      b.m(o.baseSurf, o.base, 25);
      W.rect(a, e, y1, o.gfH);
      opening(b, W, a, e, 0.45, y1, { reveal: 0.3, wallSurf: o.baseSurf, wall: o.base, glass: Surf.GlassShop, seed: o.seed + i * 11, lights: e - a > 3 ? 2 : 1, transom: 0.55, frame: o.frame, frameMetal: o.frameMetal, sill: 0 });
      b.m(Surf.Paint, 0x3a3a3a);
      W.box(a, e, 0, 0.45, -0.3, -0.18, 0b001010);
      b.m(o.baseSurf, o.base, 25);
      W.under(a, e, y1, -0.3, 0);
    } else if (i % 3 === 1 && front && !o.retail) {
      // loading door (roll-up)
      b.m(o.baseSurf, o.base, 25);
      W.rect(a, e, 3.6, o.gfH);
      b.m(Surf.Siding, 0x7b7f84);
      W.rect(a + 0.2, e - 0.2, 0, 3.6, -0.25);
      b.m(o.baseSurf, o.base, 25);
      W.sideR(a, 0, 3.6, -0.25, 0);
      W.sideL(e, 0, 3.6, -0.25, 0);
      W.under(a, e, 3.6, -0.25, 0);
      W.rect(a, a + 0.2, 0, 3.6, -0.25);
      W.rect(e - 0.2, e, 0, 3.6, -0.25);
    } else {
      b.m(o.baseSurf, o.base, 25);
      W.rect(a, e, 0, 0.9);
      W.rect(a, e, y1, o.gfH);
      opening(b, W, a, e, 0.9, y1, { reveal: 0.3, wallSurf: o.baseSurf, wall: o.base, glass: front && o.retail ? Surf.GlassShop : Surf.GlassWin, seed: o.seed + i * 7, lights: 3, transom: 0.6, frame: o.frame, frameMetal: o.frameMetal, sill: 1, sillTint: 0xcfc7b4 });
    }
    if (o.baseStoreys > 1) {
      for (let k = 1; k < o.baseStoreys; k++) {
        const yb = o.gfH + (k - 1) * o.upH;
        const wy0 = yb + 0.75;
        const wy1 = yb + o.upH - 0.45;
        b.m(o.baseSurf, o.base, 25);
        W.rect(a, e, yb, wy0);
        W.rect(a, e, wy1, yb + o.upH);
        opening(b, W, a, e, wy0, wy1, { reveal: 0.28, wallSurf: o.baseSurf, wall: o.base, glass: Surf.GlassWin, seed: o.seed + i * 5 + k * 31, lights: 3, transom: 0.5, frame: o.frame, frameMetal: o.frameMetal, sill: 1 });
      }
    }
  }
  // belt course over the base
  b.m(Surf.Stone, o.wallSurf === Surf.Stone ? o.wall : 0xcdc4b0, 18);
  W.box(-0.02, len + 0.02, baseTop - 0.05, baseTop + 0.3, 0, pierP + 0.08, 0b111110);
  // ---- upper storeys: piers and recessed bays ----
  const topY = o.gfH + (o.storeys - 1) * o.upH;
  b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
  for (let i = 0; i <= nb; i++) {
    const s = i * bay;
    const a = Math.max(0, s - pier / 2);
    const e = Math.min(len, s + pier / 2);
    W.box(a, e, baseTop + 0.3, topY, 0, pierP, i === 0 ? 0b101010 : i === nb ? 0b011010 : 0b111010);
  }
  for (let k = o.baseStoreys; k < o.storeys; k++) {
    const yb = o.gfH + (k - 1) * o.upH;
    const last = k === o.storeys - 1;
    const wy0 = yb + 0.8;
    const wy1 = yb + o.upH - 0.4;
    for (let i = 0; i < nb; i++) {
      const [a, e] = gaps[i];
      b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
      // spandrel (slightly darker, recessed)
      W.rect(a, e, Math.max(yb, baseTop + 0.3), wy0);
      if (last && o.archTop) {
        // round-arched top-floor window: arch approximated by stepped segments
        const segs = 6;
        const ww = e - a;
        const r = ww / 2;
        const spring = wy1 - r * 0.9;
        opening(b, W, a, e, wy0, spring, { reveal: 0.25, wallSurf: o.wallSurf, wall: o.wall, glass: Surf.GlassWin, seed: o.seed + i * 3 + k * 29, lights: o.lights, transom: 0, frame: o.frame, frameMetal: o.frameMetal, sill: 1 });
        const f = W.f;
        for (let j = 0; j < segs; j++) {
          const xa = a + (j / segs) * ww;
          const xb = a + ((j + 1) / segs) * ww;
          const ya = spring + Math.sqrt(Math.max(0, r * r - (xa - (a + r)) ** 2)) * 0.9;
          const yb2 = spring + Math.sqrt(Math.max(0, r * r - (xb - (a + r)) ** 2)) * 0.9;
          b.surf(Surf.GlassWin, (o.seed + i * 3 + k * 29) & 255, ww / 0.025, (wy1 - wy0) / 0.025);
          b.quad(f.p(xa, spring, -0.21), f.p(xb, spring, -0.21), f.p(xb, yb2, -0.21), f.p(xa, ya, -0.21), [xa - a, spring - wy0], [xb - a, spring - wy0], [xb - a, yb2 - wy0], [xa - a, ya - wy0]);
          b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
          b.quad(f.p(xa, ya, -0.25), f.p(xb, yb2, -0.25), f.p(xb, yb2, 0), f.p(xa, ya, 0), [xa, 0], [xb, 0], [xb, 0.25], [xa, 0.25]);
          b.quad(f.p(xa, ya, 0), f.p(xb, yb2, 0), f.p(xb, yb + o.upH, 0), f.p(xa, yb + o.upH, 0), [xa, ya], [xb, yb2], [xb, yb + o.upH], [xa, yb + o.upH]);
        }
        b.m(Surf.Paint, o.frame);
        W.box(a, e, spring - 0.04, spring + 0.03, -0.21, -0.16, 0b001110);
      } else {
        W.rect(a, e, wy1, yb + o.upH);
        opening(b, W, a, e, wy0, wy1, { reveal: 0.25, wallSurf: o.wallSurf, wall: o.wall, glass: Surf.GlassWin, seed: o.seed + i * 3 + k * 29, lights: o.lights, transom: 0.55, frame: o.frame, frameMetal: o.frameMetal, sill: 1 });
      }
    }
    // floor band at slab level across the bays
    b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
  }
  // ---- cornice: corbelled band + coping ----
  b.m(o.wallSurf, o.wall, o.wallP1 ?? 0);
  wallWithGaps(W, len, topY, H - 0.1, [], 0);
  W.box(-0.02, len + 0.02, topY + 0.25, topY + 0.45, 0, pierP + 0.06, 0b111110);
  W.box(-0.03, len + 0.03, topY + 0.45, topY + 0.62, 0, pierP + 0.14, 0b111110);
  const n = Math.max(4, Math.floor(len / 0.5));
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * (len / n);
    W.box(s - 0.09, s + 0.09, topY + 0.05, topY + 0.25, pierP, pierP + 0.07, 0b110110);
  }
  b.m(Surf.Precast, o.coping);
  W.box(-0.04, len + 0.04, H - 0.1, H, -0.35, pierP + 0.06, 0b111110);
}
