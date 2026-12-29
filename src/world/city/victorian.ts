/**
 * Victorian/Edwardian main-street commercial building (Queen St W, Dundas,
 * Bathurst): 2–4 storeys on a 5–13 m lot, zero setback, a shopfront with
 * bulkhead, plate glass, transom and recessed entry, a separate door to the
 * flats upstairs, a sign band, sometimes an awning; tall narrow sash windows
 * in deep brick reveals with segmental or round arched heads, stone sills,
 * and either a pressed-metal bracketed cornice or a corbelled brick parapet.
 *
 * All dimensions from the art bible §6.1 (metres).
 */

import { CityBuilder, Frame, Surf, Wall } from './builder';

export interface ShopOpts {
  /** Frame colour and surface (painted wood or anodised aluminium). */
  frame: number;
  frameMetal: boolean;
  bulkhead: number;
  /** Entry position: 0 left, 1 centre, 2 right. */
  entry: number;
  /** Door to the flats upstairs: -1 none, 0 left, 1 right. */
  door: number;
  sign: number;
  signLit: boolean;
  fascia: number;
  awning: { tint: number; stripe: number } | null;
}

export interface VicOpts {
  w: number;
  depth: number;
  storeys: number;
  gfH: number;
  upH: number;
  wallSurf: Surf;
  wall: number;
  /** Raw brick colour for the side and rear walls (painted fronts). */
  backBrick: number;
  peel: number;
  trim: number;
  trimSurf: Surf;
  /** 0 flat stone lintel, 1 segmental arch, 2 round arch. */
  head: number;
  nWin: number;
  winW: number;
  winH: number;
  sash: number;
  /** 0 bracketed cornice, 1 corbelled brick parapet, 2 plain parapet with coping. */
  cornice: number;
  corniceTint: number;
  keystone: boolean;
  shop: ShopOpts | null;
  /** Heights of the neighbours' walls (0 = none, the side is exposed). */
  leftH: number;
  rightH: number;
  /** Exposed flank faces a street: give it windows. */
  leftStreet: boolean;
  rightStreet: boolean;
  seed: number;
}

const REVEAL = 0.22;
const GLASS_T = -0.17;

/** Total height (top of parapet/cornice) for a spec. */
/** Overlap between coplanar wall pieces, metres. */
const LAP = 0.005;

export function vicHeight(o: VicOpts): number {
  return o.gfH + (o.storeys - 1) * o.upH + (o.cornice === 0 ? 0.95 : 0.8);
}

export function buildVictorian(b: CityBuilder, f: Frame, o: VicOpts): number {
  const W = new Wall(b, f);
  const H = vicHeight(o);
  const roofY = H - 0.7;
  b.setCell(f.x(o.w / 2, 0), f.z(o.w / 2, 0));
  b.seed(o.seed);

  /* ---------------- ground floor ---------------- */
  const pierW = 0.4;
  const shopTop = Math.min(3.25, o.gfH - 0.9);
  const signY0 = shopTop + 0.05;
  const signY1 = Math.min(o.gfH - 0.12, signY0 + 0.78);
  if (o.shop) {
    const sh = o.shop;
    // piers (front + returns into the recess)
    b.m(o.wallSurf, o.wall, 0, o.peel);
    W.rect(0, pierW, 0, signY0);
    W.rect(o.w - pierW, o.w, 0, signY0);
    W.sideR(pierW, 0, shopTop, -0.28, 0);
    W.sideL(o.w - pierW, 0, shopTop, -0.28, 0);
    // fascia / sign band (proud), sign board and storefront cornice
    b.m(Surf.Paint, sh.fascia);
    W.box(0, o.w, signY0, signY1, 0, 0.07, 0b001110);
    const signW = Math.min(o.w - 1.0, (signY1 - signY0 - 0.12) * 8);
    const sc = o.w / 2;
    b.surf(Surf.Sign, sh.sign, sh.signLit ? 255 : 0);
    W.rect(sc - signW / 2, sc + signW / 2, signY0 + 0.06, signY1 - 0.06, 0.075, [0, 0, 1, 1]);
    b.m(Surf.Paint, sh.fascia);
    W.box(-0.02, o.w + 0.02, signY1, signY1 + 0.14, 0, 0.14, 0b111110);
    // wall between the sign band and the first floor
    b.m(o.wallSurf, o.wall, 0, o.peel);
    if (signY1 + 0.14 < o.gfH) W.rect(0, o.w, signY1 + 0.14, o.gfH);
    // soffit over the recessed shopfront
    b.m(Surf.Paint, sh.frame);
    W.under(pierW - 0.01, o.w - pierW + 0.01, shopTop, -1.6, 0.01);
    // lip between the soffit and the sign band, and a dark box behind the whole
    // shopfront so no joint between its parts can show daylight
    W.rect(pierW - 0.01, o.w - pierW + 0.01, shopTop - 0.01, signY0 + 0.01, 0.005);
    b.m(Surf.Paint, 0x1b1a19);
    W.rect(0.02, o.w - 0.02, 0, signY0 + 0.05, -1.58);
    shopfront(b, W, o, pierW, o.w - pierW, shopTop);
  } else {
    // residential ground floor (converted): wall with two windows and a door
    b.m(o.wallSurf, o.wall, 0, o.peel);
    W.rect(0, o.w, 0, o.gfH);
  }

  /* ---------------- upper floors ---------------- */
  for (let k = 1; k < o.storeys; k++) {
    const yb = o.gfH + (k - 1) * o.upH;
    const top = k === o.storeys - 1 ? H - (o.cornice === 0 ? 0.95 : 0.8) : yb + o.upH;
    upperFloor(b, W, o, yb, top, k);
  }

  /* ---------------- cornice / parapet ---------------- */
  const cTop = H - (o.cornice === 0 ? 0.95 : 0.8);
  if (o.cornice === 0) {
    b.m(Surf.Paint, o.corniceTint);
    // frieze, bed moulding, brackets and crown
    W.box(0, o.w, cTop, cTop + 0.55, 0, 0.05, 0b001110);
    W.box(-0.03, o.w + 0.03, cTop - 0.08, cTop, 0, 0.1, 0b111110);
    const nb = Math.max(2, Math.round(o.w / 1.5) + 1);
    for (let i = 0; i < nb; i++) {
      const s = 0.12 + (i / (nb - 1)) * (o.w - 0.24);
      W.box(s - 0.08, s + 0.08, cTop + 0.12, cTop + 0.62, 0.05, 0.4, 0b110110);
      W.box(s - 0.06, s + 0.06, cTop + 0.02, cTop + 0.12, 0.05, 0.18, 0b110110);
    }
    W.box(-0.06, o.w + 0.06, cTop + 0.62, H, -0.3, 0.52, 0b111110);
    W.box(-0.04, o.w + 0.04, cTop + 0.55, cTop + 0.62, 0.05, 0.46, 0b110110);
  } else if (o.cornice === 1) {
    b.m(o.wallSurf, o.wall, 0, o.peel);
    W.rect(0, o.w, cTop, H - 0.1);
    // corbel table: stepped courses and a row of corbels
    W.box(-0.01, o.w + 0.01, H - 0.55, H - 0.42, 0, 0.05, 0b001110);
    W.box(-0.02, o.w + 0.02, H - 0.42, H - 0.28, 0, 0.1, 0b111110);
    const n = Math.max(3, Math.floor(o.w / 0.34));
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) * (o.w / n);
      W.box(s - 0.07, s + 0.07, H - 0.72, H - 0.55, 0, 0.06, 0b110110);
    }
    b.m(o.trimSurf, o.trim, 14);
    W.box(-0.03, o.w + 0.03, H - 0.1, H, -0.3, 0.14, 0b111110);
  } else {
    b.m(o.wallSurf, o.wall, 0, o.peel);
    W.rect(0, o.w, cTop, H - 0.08);
    b.m(Surf.Precast, 0xb9b3a7);
    W.box(-0.02, o.w + 0.02, H - 0.08, H, -0.3, 0.05, 0b111110);
  }

  /* ---------------- roof, flanks, rear ---------------- */
  b.m(Surf.Roof, 0x5d5b57);
  W.top(0, o.w, roofY, -o.depth, -0.3);
  // parapet inner face
  b.m(Surf.Brick, o.backBrick);
  W.box(0, o.w, roofY, H - 0.05, -0.3, -0.3 + 0.001, 0b000001);

  flank(b, f, o, H, true);
  flank(b, f, o, H, false);
  rear(b, f, o, H, roofY);
  return H;
}

/* ------------------------------------------------------------------ */

function shopfront(b: CityBuilder, W: Wall, o: VicOpts, s0: number, s1: number, top: number): void {
  const sh = o.shop!;
  const T = -0.28; // glazing plane
  const bulkH = 0.48;
  const transom = top - 0.42;
  const frameSurf = sh.frameMetal ? Surf.Metal : Surf.Paint;
  const frameP1 = sh.frameMetal ? 200 : 0;
  // upstairs door
  let a = s0;
  let e = s1;
  if (sh.door === 0) {
    doorUp(b, W, o, a, a + 1.05, top);
    a += 1.05;
  } else if (sh.door === 1) {
    doorUp(b, W, o, e - 1.05, e, top);
    e -= 1.05;
  }
  // frame strip between the door and the shop
  b.m(frameSurf, sh.frame, frameP1);
  // entry bay
  const ew = Math.min(1.6, (e - a) * 0.38);
  let es: number;
  if (sh.entry === 0) es = a;
  else if (sh.entry === 2) es = e - ew;
  else es = (a + e) / 2 - ew / 2;
  const ee = es + ew;
  const depthIn = 1.25;
  // display windows either side of the entry
  for (const [x0, x1] of [[a, es], [ee, e]] as Array<[number, number]>) {
    if (x1 - x0 < 0.3) continue;
    // bulkhead (panelled)
    b.m(Surf.Paint, sh.bulkhead);
    W.box(x0, x1, 0, bulkH, T, T + 0.1, 0b001010);
    // glass: one sheet per window run (its panes, and the transom lights
    // above, share one interior: uv spans the run, p1/p2 its full size)
    const panes = x1 - x0 > 2.6 ? 2 : 1;
    const pw = (x1 - x0) / panes;
    const runW = x1 - x0;
    const runH = top - bulkH;
    b.surf(Surf.GlassShop, o.seed, runW / 0.025, runH / 0.025);
    W.rect(x0, x1, bulkH, transom, T, [0, 0, runW, transom - bulkH]);
    for (let i = 1; i < panes; i++) {
      b.m(frameSurf, sh.frame, frameP1);
      W.box(x0 + i * pw - 0.03, x0 + i * pw + 0.03, bulkH, transom, T, T + 0.06, 0b111010);
    }
    // frame: sill rail, jambs, transom bar
    b.m(frameSurf, sh.frame, frameP1);
    W.box(x0, x1, bulkH - 0.02, bulkH + 0.05, T, T + 0.09, 0b001010);
    W.box(x0, x1, transom - 0.04, transom + 0.05, T, T + 0.07, 0b000110);
    W.box(x0, x0 + 0.06, bulkH, top, T, T + 0.07, 0b101010);
    W.box(x1 - 0.06, x1, bulkH, top, T, T + 0.07, 0b011010);
    // transom lights
    b.surf(Surf.GlassShop, o.seed, runW / 0.025, runH / 0.025);
    W.rect(x0 + 0.06, x1 - 0.06, transom + 0.05, top, T, [0.06, transom + 0.05 - bulkH, runW - 0.06, runH]);
  }
  // recessed entry: tiled floor, angled-in returns (as straight returns), door at the back
  if (ee - es > 0.6) {
    b.m(Surf.Stone, 0x8c8478, 8);
    W.top(es, ee, 0.02, T - depthIn, T);
    // side returns: bulkhead + glass
    b.m(Surf.Paint, sh.bulkhead);
    W.sideR(es, 0, bulkH, T - depthIn, T);
    W.sideL(ee, 0, bulkH, T - depthIn, T);
    b.surf(Surf.GlassShop, o.seed, depthIn / 0.025, (top - bulkH) / 0.025);
    W.sideR(es, bulkH, top, T - depthIn, T);
    W.sideL(ee, bulkH, top, T - depthIn, T);
    // door + sidelights at the back of the recess
    const bt = T - depthIn;
    const dw = Math.min(0.95, ee - es - 0.1);
    const d0 = (es + ee) / 2 - dw / 2;
    b.m(frameSurf, sh.frame, frameP1);
    W.rect(es, d0, 0, top, bt);
    W.rect(d0 + dw, ee, 0, top, bt);
    W.box(d0, d0 + dw, 0, 0.12, bt, bt + 0.04, 0b000010);
    W.box(d0, d0 + 0.09, 0.12, 2.2, bt, bt + 0.05, 0b101010);
    W.box(d0 + dw - 0.09, d0 + dw, 0.12, 2.2, bt, bt + 0.05, 0b011010);
    W.box(d0, d0 + dw, 2.2, 2.32, bt, bt + 0.05, 0b000110);
    W.rect(d0, d0 + dw, 2.32, top, bt);
    b.surf(Surf.GlassShop, o.seed, (dw - 0.18) / 0.025, 2.08 / 0.025);
    W.rect(d0 + 0.09, d0 + dw - 0.09, 0.12, 2.2, bt - 0.01, [0, 0, dw - 0.18, 2.08]);
    // ceiling of the recess
    b.m(Surf.Paint, sh.frame);
    W.under(es, ee, top, bt, T);
  }
  // awning
  if (sh.awning) {
    const aw = sh.awning;
    const y0 = top + 0.02;
    const P = 1.45;
    const y1 = y0 - 0.55;
    const x0 = s0 - 0.05;
    const x1 = s1 + 0.05;
    b.m(Surf.Canvas, aw.tint, aw.stripe);
    const f = W.f;
    // top (faces up/out) and underside (faces down)
    b.quad(f.p(x0, y1, P), f.p(x1, y1, P), f.p(x1, y0, 0.02), f.p(x0, y0, 0.02), [x0, 0], [x1, 0], [x1, 1.55], [x0, 1.55]);
    b.quad(f.p(x0, y0, 0.02), f.p(x1, y0, 0.02), f.p(x1, y1, P), f.p(x0, y1, P), [x0, 1.55], [x1, 1.55], [x1, 0], [x0, 0]);
    // valance front and back
    W.rect(x0, x1, y1 - 0.26, y1, P);
    W.box(x0, x1, y1 - 0.26, y1, P - 0.005, P, 0b000001);
    // side flaps
    b.tri(f.p(x0, y1, P), f.p(x0, y0, 0.02), f.p(x0, y1, 0.02), [P, y1], [0, y0], [0, y1]);
    b.tri(f.p(x1, y1, P), f.p(x1, y1, 0.02), f.p(x1, y0, 0.02), [P, y1], [0, y1], [0, y0]);
    b.tri(f.p(x0, y1, 0.02), f.p(x0, y0, 0.02), f.p(x0, y1, P), [0, y1], [0, y0], [P, y1]);
    b.tri(f.p(x1, y0, 0.02), f.p(x1, y1, 0.02), f.p(x1, y1, P), [0, y0], [0, y1], [P, y1]);
    // arms
    b.m(Surf.Metal, 0x2a2b2d, 200);
    for (const x of [x0 + 0.15, x1 - 0.15]) W.box(x - 0.02, x + 0.02, y1 + 0.02, y1 + 0.06, 0.02, P - 0.05, 0b001100);
  }
}

function doorUp(b: CityBuilder, W: Wall, o: VicOpts, s0: number, s1: number, top: number): void {
  const sh = o.shop!;
  const T = -0.34;
  // reveal around the door
  b.m(o.wallSurf, o.wall, 0, o.peel);
  W.rect(s0, s0 + 0.08, 0, top, -0.28);
  W.rect(s1 - 0.08, s1, 0, top, -0.28);
  W.sideR(s0 + 0.08, 0, top, T, -0.28);
  W.sideL(s1 - 0.08, 0, top, T, -0.28);
  // panelled door
  const dw = s1 - s0 - 0.16;
  const d0 = s0 + 0.08;
  b.m(Surf.Paint, (o.seed & 1) ? 0x2b2522 : sh.frame);
  W.rect(d0, d0 + dw, 0, 2.25, T);
  W.box(d0 + 0.12, d0 + dw - 0.12, 1.25, 2.05, T, T + 0.025, 0b111110);
  W.box(d0 + 0.12, d0 + dw - 0.12, 0.25, 1.1, T, T + 0.025, 0b111110);
  // transom
  b.m(Surf.Paint, 0x2b2b2b);
  W.box(d0, d0 + dw, 2.25, 2.33, T, T + 0.05, 0b001010);
  b.surf(Surf.GlassWin, o.seed + 77, dw / 0.025, (top - 2.33) / 0.025);
  W.rect(d0, d0 + dw, 2.33, top, T, [0, 0, dw, top - 2.33]);
  b.m(Surf.Paint, sh.frame);
  W.under(s0 + 0.08, s1 - 0.08, top, T, -0.28);
  // step
  b.m(Surf.Precast, 0xa8a399);
  W.box(s0 + 0.05, s1 - 0.05, 0, 0.12, T, -0.05, 0b001010);
}

/* ------------------------------------------------------------------ */

function upperFloor(b: CityBuilder, W: Wall, o: VicOpts, yb: number, top: number, k: number): void {
  const n = o.nWin;
  const ww = o.winW;
  const gap = (o.w - n * ww) / (n + 1);
  const y0 = yb + 0.78;
  const rise = o.head === 1 ? ww / 7 : o.head === 2 ? ww / 2 : 0;
  const band = o.head === 0 ? 0.24 : 0.22;
  let y1 = Math.min(y0 + o.winH, top - rise - band - 0.25);
  if (y1 < y0 + 1.2) y1 = y0 + 1.2;
  const yTop = y1 + rise + band;
  b.m(o.wallSurf, o.wall, 0, o.peel);
  // below the sills and above the arches; pieces overlap by LAP so no pinholes
  // sparkle where the edges of one meet the middle of another
  W.rect(0, o.w, yb - LAP, y0 - 0.1 + LAP);
  W.rect(0, o.w, yTop - LAP, top);
  // piers
  let s = 0;
  for (let i = 0; i < n; i++) {
    const w0 = gap + i * (ww + gap);
    b.m(o.wallSurf, o.wall, 0, o.peel);
    W.rect(Math.max(0, s - LAP), w0 + LAP, y0 - 0.1, yTop);
    window1(b, W, o, w0, w0 + ww, y0, y1, rise, band, yTop, k * 16 + i);
    s = w0 + ww;
  }
  b.m(o.wallSurf, o.wall, 0, o.peel);
  W.rect(s - LAP, o.w, y0 - 0.1, yTop);
}

function window1(b: CityBuilder, W: Wall, o: VicOpts, s0: number, s1: number, y0: number, y1: number, rise: number, band: number, yTop: number, idx: number): void {
  const f = W.f;
  const ww = s1 - s0;
  // wall below the sill line between the sill and the opening
  b.m(o.wallSurf, o.wall, 0, o.peel);
  W.rect(s0, s1, y0 - 0.1, y0);
  // reveal jambs and sill
  W.sideR(s0, y0, y1, -REVEAL, 0);
  W.sideL(s1, y0, y1, -REVEAL, 0);
  W.top(s0, s1, y0, -REVEAL, 0);
  // glass (rectangular part)
  const gSeed = (o.seed * 7 + idx * 13) & 255;
  const gh = y1 - y0 + rise;
  b.surf(Surf.GlassWin, gSeed, ww / 0.025, gh / 0.025);
  W.rect(s0, s1, y0, y1, GLASS_T, [0, 0, ww, y1 - y0]);
  // head
  if (rise > 0.01) {
    const segs = rise > ww * 0.3 ? 8 : 5;
    const c = ww;
    const R = (c * c / 4 + rise * rise) / (2 * rise);
    const sc = (s0 + s1) / 2;
    const yc = y1 + rise - R;
    const yin = (x: number): number => yc + Math.sqrt(Math.max(0, R * R - (x - sc) * (x - sc)));
    const yout = (x: number): number => yc + Math.sqrt(Math.max(0, (R + band) * (R + band) - (x - sc) * (x - sc)));
    for (let i = 0; i < segs; i++) {
      const xa = s0 + (i / segs) * c;
      const xb = s0 + ((i + 1) / segs) * c;
      const ia = yin(xa), ib = yin(xb);
      const oa = Math.min(yout(xa), yTop), ob = Math.min(yout(xb), yTop);
      // glass under the arch
      b.surf(Surf.GlassWin, gSeed, ww / 0.025, gh / 0.025);
      b.quad(f.p(xa, y1, GLASS_T), f.p(xb, y1, GLASS_T), f.p(xb, ib, GLASS_T), f.p(xa, ia, GLASS_T), [xa - s0, y1 - y0], [xb - s0, y1 - y0], [xb - s0, ib - y0], [xa - s0, ia - y0]);
      // arch soffit
      b.m(o.wallSurf, o.wall, 0, o.peel);
      b.quad(f.p(xa, ia, -REVEAL), f.p(xb, ib, -REVEAL), f.p(xb, ib, 0.013), f.p(xa, ia, 0.013), [xa, 0], [xb, 0], [xb, REVEAL], [xa, REVEAL]);
      // voussoir band (soldier bricks: radial UVs)
      b.m(o.trimSurf, o.trim, 14);
      const la = (xa - sc) / R;
      const lb = (xb - sc) / R;
      b.quad(f.p(xa, ia, 0.012), f.p(xb, ib, 0.012), f.p(xb, ob, 0.012), f.p(xa, oa, 0.012), [0, la * R], [0, lb * R], [band, lb * R], [band, la * R]);
      // wall above the band
      b.m(o.wallSurf, o.wall, 0, o.peel);
      if (yTop - Math.max(oa, ob) > 0.002) {
        const l = 0.03; // tucked behind the proud band
        b.quad(f.p(xa, oa - l, 0), f.p(xb, ob - l, 0), f.p(xb, yTop + LAP, 0), f.p(xa, yTop + LAP, 0), [xa, oa - l], [xb, ob - l], [xb, yTop + LAP], [xa, yTop + LAP]);
      }
    }
    // the band's edge where it stands proud of the wall
    b.m(o.trimSurf, o.trim, 14);
    const ye = Math.min(yout(s0), yTop);
    W.sideL(s0, y1, ye, -0.06, 0.012);
    W.sideR(s1, y1, ye, -0.06, 0.012);
    if (o.keystone) {
      b.m(Surf.Stone, 0xd2c8b2, 16);
      W.box(sc - 0.1, sc + 0.1, y1 + rise - 0.02, y1 + rise + band + 0.06, 0, 0.045);
    }
  } else {
    // flat stone lintel
    b.m(Surf.Stone, o.trimSurf === Surf.Stone ? o.trim : 0xcbc3b0, 14);
    W.box(s0 - 0.12, s1 + 0.12, y1, y1 + band, 0, 0.03);
    W.under(s0, s1, y1, -REVEAL, 0);
    b.m(o.wallSurf, o.wall, 0, o.peel);
    if (yTop - (y1 + band) > 0.002) W.rect(s0, s1, y1 + band, yTop);
  }
  // sash: outer frame, meeting rail and the arched top rail
  b.m(Surf.Paint, o.sash);
  const fT = GLASS_T;
  const fw = 0.065;
  W.box(s0, s0 + fw, y0, y1, fT, fT + 0.05, 0b101010);
  W.box(s1 - fw, s1, y0, y1, fT, fT + 0.05, 0b011010);
  W.box(s0 + fw, s1 - fw, y0, y0 + 0.09, fT, fT + 0.06, 0b001010);
  const meet = y0 + (y1 - y0) * 0.52;
  W.box(s0 + fw, s1 - fw, meet - 0.03, meet + 0.03, fT, fT + 0.07, 0b001110);
  W.box(s0, s1, y1 - 0.05, y1 + 0.02, fT, fT + 0.05, 0b001110);
  // stone sill (projecting, visible from below)
  b.m(Surf.Stone, 0xcfc7b4, 12);
  W.box(s0 - 0.07, s1 + 0.07, y0 - 0.1, y0 + 0.015, -0.05, 0.065);
}

/* ------------------------------------------------------------------ */

/** Side wall: exposed above the neighbour, with windows when it faces a street. */
function flank(b: CityBuilder, f: Frame, o: VicOpts, H: number, left: boolean): void {
  const nH = left ? o.leftH : o.rightH;
  const street = left ? o.leftStreet : o.rightStreet;
  if (nH >= H - 0.05) return;
  const sf = left ? f.left(o.depth) : f.right(o.w);
  // in the side frame: s runs 0..depth (left: back→front; right: front→back)
  const W = new Wall(b, sf);
  const y0 = Math.max(0, nH);
  const front = left ? o.depth : 0; // s position of the street face edge
  b.seed(o.seed + (left ? 3 : 5));
  if (!street) {
    b.m(Surf.Brick, o.backBrick);
    W.rect(0, o.depth, y0, H - 0.05);
    // ghost sign or mural on tall blank flanks
    if (H - y0 > 5 && (o.seed % 4) === 1) {
      // faded painted advertisement on the exposed party wall
      const a = Math.min(o.depth * 0.18, 3);
      const gw = Math.min(o.depth - 2 * a, 16);
      const gh = Math.min(gw / 4, H - Math.max(y0, 1) - 1.6);
      const g0 = Math.max(y0, 1) + (H - Math.max(y0, 1) - gh) * 0.6;
      if (gh > 1.2) {
        b.m(Surf.Mural, o.backBrick, gw / 0.1, gh / 0.1).seed(o.seed % 96);
        W.rect(a, a + gw, g0, g0 + gh, 0.004, [0, 0, gw, gh]);
      }
    }
    return;
  }
  // street flank: brick with upper-floor windows; ground floor is plain or has a side window
  b.m(o.wallSurf === Surf.BrickPainted ? Surf.BrickPainted : Surf.Brick, o.wallSurf === Surf.BrickPainted ? o.wall : o.backBrick, 0, o.peel);
  W.rect(0, o.depth, y0, o.gfH);
  const n = Math.max(1, Math.floor((o.depth - 2) / 2.6));
  for (let k = 1; k < o.storeys; k++) {
    const yb = o.gfH + (k - 1) * o.upH;
    const top = yb + o.upH;
    const yy0 = yb + 0.85;
    const yy1 = yy0 + Math.min(1.7, o.upH - 1.3);
    b.m(o.wallSurf === Surf.BrickPainted ? Surf.BrickPainted : Surf.Brick, o.wallSurf === Surf.BrickPainted ? o.wall : o.backBrick, 0, o.peel);
    W.rect(0, o.depth, yb - LAP, yy0 + LAP);
    W.rect(0, o.depth, yy1 - LAP, top);
    const span = o.depth - 2;
    const gap = (span - n * 0.9) / (n + 1);
    let s = 0;
    for (let i = 0; i < n; i++) {
      const a = 1 + gap + i * (0.9 + gap);
      const a0 = left ? a : a;
      b.m(o.wallSurf === Surf.BrickPainted ? Surf.BrickPainted : Surf.Brick, o.wallSurf === Surf.BrickPainted ? o.wall : o.backBrick, 0, o.peel);
      W.rect(Math.max(0, s - LAP), a0 + LAP, yy0, yy1);
      W.sideR(a0, yy0, yy1, -0.18, 0);
      W.sideL(a0 + 0.9, yy0, yy1, -0.18, 0);
      W.top(a0, a0 + 0.9, yy0, -0.18, 0);
      W.under(a0, a0 + 0.9, yy1, -0.18, 0);
      b.surf(Surf.GlassWin, (o.seed * 3 + k * 7 + i) & 255, 0.9 / 0.025, (yy1 - yy0) / 0.025);
      W.rect(a0, a0 + 0.9, yy0, yy1, -0.15, [0, 0, 0.9, yy1 - yy0]);
      b.m(Surf.Stone, 0xcfc7b4, 12);
      W.box(a0 - 0.06, a0 + 0.96, yy0 - 0.09, yy0 + 0.01, -0.05, 0.05);
      s = a0 + 0.9;
    }
    b.m(o.wallSurf === Surf.BrickPainted ? Surf.BrickPainted : Surf.Brick, o.wallSurf === Surf.BrickPainted ? o.wall : o.backBrick, 0, o.peel);
    W.rect(s, o.depth, yy0, yy1);
  }
  const yTopWall = o.gfH + (o.storeys - 1) * o.upH;
  W.rect(0, o.depth, yTopWall, H - 0.05);
  void front;
}

function rear(b: CityBuilder, f: Frame, o: VicOpts, H: number, roofY: number): void {
  const bf = f.back(o.w, o.depth);
  const W = new Wall(b, bf);
  b.seed(o.seed + 9);
  b.m(Surf.Brick, o.backBrick);
  W.rect(0, o.w, 0, Math.min(H, roofY + 0.4));
  // a few flush rear windows and a door
  for (let k = 1; k < o.storeys; k++) {
    const y0 = o.gfH + (k - 1) * o.upH + 0.9;
    const s0 = o.w * 0.3 - 0.45;
    b.surf(Surf.GlassWin, (o.seed * 5 + k) & 255, 0.9 / 0.025, 1.4 / 0.025);
    W.rect(s0, s0 + 0.9, y0, y0 + 1.4, 0.02, [0, 0, 0.9, 1.4]);
  }
  b.m(Surf.Metal, 0x6e6a64, 200);
  W.rect(o.w * 0.65, o.w * 0.65 + 0.95, 0, 2.1, 0.02);
}
