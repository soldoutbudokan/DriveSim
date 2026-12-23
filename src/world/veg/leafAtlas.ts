/**
 * Leaf-spray atlas. Each 512² cell holds one botanically shaped spray — a
 * twig carrying leaves of the right outline and size for its species
 * (5-lobed Norway maple with tar spots, deeply cut silver maple with
 * silvery undersides, toothed heart-shaped linden, bipinnate honey locust
 * with 2 cm leaflets, ginkgo fans on spur shoots, bristle-tipped red oak,
 * blue-spruce needle sprays, flat white-cedar fronds, small shrub leaves).
 *
 * The texture stores DATA, not colour, so one atlas serves every palette
 * and every tree can turn colour individually in the shader:
 *   R = leaf luminance (in-spray self-shadowing, fold, veins, spots)
 *   G = per-leaf id 0.15..1 (0 = twig / petiole)
 *   B = underside flag (leaf seen from below)
 *   A = coverage
 * RGB are stored premultiplied by A so bilinear and mip filtering stay
 * correct at leaf edges (the shader divides by A). The mip chain is built
 * here with per-cell alpha rescaling so alpha-tested coverage is preserved
 * at every level: distant crowns keep their density instead of thinning
 * out and shimmering.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { Cell } from './species';

export const ATLAS_SIZE = 2048;
export const ATLAS_GRID = 4;
export const CELL_PX = ATLAS_SIZE / ATLAS_GRID;

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

/** Data colour for the canvas: channels 0..1. */
function data(r: number, g: number, b: number): string {
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

/* ------------------------------------------------------------------ */
/* leaf outlines (unit leaf: blade base at 0,0, tip toward +y)          */
/* ------------------------------------------------------------------ */

interface Lobe {
  a: number;
  L: number;
  w: number;
}

interface PalmateOpts {
  lobes: Lobe[];
  sinus: number;
  /** Teeth per lobe side: relative position (0 tip … 1 sinus), height, width. */
  teeth: Array<[number, number, number]>;
  tipSharp: number;
  jitter: number;
}

/** Palmately lobed leaf (maples) as a polar outline around the petiole junction. */
function palmate(o: PalmateOpts, rng: () => number): Pt[] {
  const lobes = o.lobes.map((l) => ({ a: l.a + (rng() - 0.5) * o.jitter * 0.3, L: l.L * (1 + (rng() - 0.5) * o.jitter), w: l.w }));
  const teeth = lobes.map(() => o.teeth.map(([p, h, w]) => [p + (rng() - 0.5) * 0.08, h * (0.7 + rng() * 0.6), w] as [number, number, number]));
  const pts: Pt[] = [];
  const N = 220;
  for (let i = 0; i <= N; i++) {
    const th = -Math.PI + (i / N) * Math.PI * 2;
    let acc = 0;
    for (let li = 0; li < lobes.length; li++) {
      const lb = lobes[li];
      let d = th - lb.a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const x = Math.abs(d) / lb.w;
      if (x >= 1.35) continue;
      // pointed acuminate tip falling to the sinus
      let p = o.sinus + (1 - o.sinus) * Math.max(0, 1 - Math.pow(Math.min(x, 1.35) / 1.0, o.tipSharp));
      // big teeth on each side of the lobe
      for (const [tp, th2, tw] of teeth[li]) {
        const t = Math.abs(x - tp) / tw;
        if (t < 1) p += th2 * Math.pow(1 - t, 1.8) * (1 - o.sinus * 0.5);
      }
      const r = Math.max(0, lb.L * p);
      acc += Math.pow(r, 8);
    }
    const r = Math.pow(acc, 1 / 8);
    pts.push([Math.sin(th) * r, Math.cos(th) * r]);
  }
  return pts;
}

/** Spine-based outline from a half-width function w(y), y in [y0, 1]; teeth add serration. */
function spineLeaf(halfW: (y: number) => number, y0: number, serr: number, serrN: number, asym: number, rng: () => number): Pt[] {
  const right: Pt[] = [];
  const left: Pt[] = [];
  const N = 120;
  const ph = rng() * 6.28;
  for (let i = 0; i <= N; i++) {
    const y = y0 + (1 - y0) * (i / N);
    const w = Math.max(0, halfW(y));
    const tooth = serr > 0 ? serr * Math.pow(Math.abs(Math.sin((i / N) * serrN * Math.PI + ph)), 6) : 0;
    right.push([w + tooth * w * 4, y]);
    left.push([-(w * (1 - asym) + tooth * w * 4), y + asym * 0.04 * (1 - y)]);
  }
  return [[0, 0], ...right, ...left.reverse()];
}

function lindenLeaf(rng: () => number): Pt[] {
  // cordate: basal lobes below the petiole, widest at 0.3, acuminate tip
  const pts = spineLeaf(
    (y) => {
      if (y < 0) return 0.36 * Math.sqrt(Math.max(0, 1 - Math.pow(y / -0.14, 2))) * (1 + y * 2);
      const env = Math.sin(Math.PI * Math.pow(y, 0.72));
      const tip = y > 0.82 ? 1 - (y - 0.82) / 0.18 * 0.55 : 1;
      return 0.47 * Math.pow(env, 0.85) * tip + 0.12 * (1 - y) * (y < 0.2 ? y / 0.2 : 1);
    },
    -0.13,
    0.012,
    34,
    0.12,
    rng,
  );
  return pts;
}

function oakLeaf(rng: () => number): Pt[] {
  // red oak: 7–9 bristle-tipped lobes, sinuses cut ~half way
  const lobeY = [0.22, 0.42, 0.6, 0.76];
  const jit = lobeY.map(() => (rng() - 0.5) * 0.05);
  return spineLeaf(
    (y) => {
      const env = 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(Math.max(0, y), 0.8))), 0.8);
      let lobe = 0;
      for (let i = 0; i < lobeY.length; i++) {
        const d = (y - lobeY[i] - jit[i]) / 0.07;
        lobe = Math.max(lobe, Math.exp(-d * d) + (Math.abs(d) < 0.25 ? 0.25 * (1 - Math.abs(d) / 0.25) : 0));
      }
      const tipLobe = y > 0.86 ? 0.5 + (y - 0.86) * 2 : 0;
      return env * (0.34 + 0.66 * Math.max(lobe, tipLobe));
    },
    0,
    0,
    0,
    0.08,
    rng,
  );
}

function ginkgoLeaf(rng: () => number): Pt[] {
  const pts: Pt[] = [[0, 0]];
  const half = 0.88 + rng() * 0.2;
  const notch = 0.1 + rng() * 0.2;
  const ph = rng() * 6;
  for (let i = 0; i <= 60; i++) {
    const th = -half + (i / 60) * half * 2;
    let r = 1 - notch * Math.exp(-Math.pow(th / 0.07, 2)) + 0.025 * Math.sin(th * 18 + ph);
    r *= 0.92 + 0.08 * Math.cos(th * 1.2);
    pts.push([Math.sin(th) * r * 1.05, 0.12 + Math.cos(th) * r * 0.9]);
  }
  return pts;
}

function leafletShape(rng: () => number): Pt[] {
  const asym = (rng() - 0.5) * 0.15;
  return spineLeaf((y) => 0.34 * Math.pow(Math.sin(Math.PI * Math.min(1, y * 0.94 + 0.03)), 0.7) * (1 - 0.25 * y), 0, 0, 0, asym, rng);
}

/* ------------------------------------------------------------------ */
/* drawing                                                              */
/* ------------------------------------------------------------------ */

function pathOf(pts: Pt[]): Path2D {
  const p = new Path2D();
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]);
  p.closePath();
  return p;
}

interface LeafDraw {
  /** Outline in unit-leaf coordinates. */
  shape: Pt[];
  /** Blade base position in px. */
  x: number;
  y: number;
  /** Direction the blade points (canvas radians; 0 = +y / down the card). */
  angle: number;
  /** Blade length (px). */
  len: number;
  /** Foreshortening across the blade (leaf tilted away from the card plane). */
  squash: number;
  lum: number;
  id: number;
  under: boolean;
  /** Vein style. */
  veins: 'palmate' | 'pinnate' | 'fan' | 'none';
  veinLobes?: number[];
  /** Tar spots (Norway maple). */
  spots: number;
}

function drawLeaf(g: Ctx, d: LeafDraw, rng: () => number): void {
  g.save();
  g.translate(d.x, d.y);
  g.rotate(-d.angle);
  g.scale(d.len * d.squash, d.len);
  const path = pathOf(d.shape);
  const b = d.under ? 1 : 0;
  g.fillStyle = data(d.lum, d.id, b);
  g.fill(path);
  g.clip(path);
  // luminance only (R): slightly darker toward the base, and a V-fold along
  // the midrib so one half of the blade catches less light
  const fold = rng() < 0.5 ? -1 : 1;
  for (const [half, k] of [
    [fold, 0.84],
    [-fold, 1],
  ] as Array<[number, number]>) {
    const grad = g.createLinearGradient(0, -0.1, 0, 0.7);
    grad.addColorStop(0, data(d.lum * k * 0.84, d.id, b));
    grad.addColorStop(1, data(d.lum * k, d.id, b));
    g.fillStyle = grad;
    g.fillRect(half < 0 ? -2 : 0, -0.3, 2, 1.6);
  }
  // veins (lighter), width in unit-leaf space
  const vl = d.under ? 1.12 : 1.1;
  g.strokeStyle = data(Math.min(1, d.lum * vl + 0.05), d.id, b);
  g.lineWidth = 0.018 / Math.max(0.4, d.squash);
  g.lineCap = 'round';
  if (d.veins === 'palmate' && d.veinLobes) {
    for (const a of d.veinLobes) {
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.sin(a) * 0.85, Math.cos(a) * 0.85);
      g.stroke();
    }
  } else if (d.veins === 'pinnate') {
    g.beginPath();
    g.moveTo(0, -0.1);
    g.lineTo(0, 1);
    g.stroke();
    g.lineWidth *= 0.7;
    for (let i = 1; i < 8; i++) {
      const y = i * 0.11;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(0.42, y + 0.13);
      g.moveTo(0, y);
      g.lineTo(-0.42, y + 0.13);
      g.stroke();
    }
  } else if (d.veins === 'fan') {
    g.lineWidth *= 0.55;
    for (let i = -6; i <= 6; i++) {
      const a = i * 0.14;
      g.beginPath();
      g.moveTo(0, 0.05);
      g.lineTo(Math.sin(a) * 1.0, 0.12 + Math.cos(a) * 0.9);
      g.stroke();
    }
  }
  // tar spots: black blotches common on Toronto Norway maples by autumn
  for (let i = 0; i < d.spots; i++) {
    g.fillStyle = data(0.1, d.id, b);
    g.beginPath();
    const r = 0.035 + rng() * 0.05;
    g.ellipse((rng() - 0.5) * 0.9, 0.2 + rng() * 0.6, r, r * (0.7 + rng() * 0.3), rng() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/** Tapering twig / petiole stroke along a polyline. */
function drawStem(g: Ctx, pts: Pt[], w0: number, w1: number, lum: number): void {
  g.strokeStyle = data(lum, 0, 0);
  g.lineCap = 'round';
  for (let i = 1; i < pts.length; i++) {
    const t = i / (pts.length - 1);
    g.lineWidth = w0 + (w1 - w0) * t;
    g.beginPath();
    g.moveTo(pts[i - 1][0], pts[i - 1][1]);
    g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  }
}

/** A gently curving twig from (x0,y0) heading `ang`, `len` px long. */
function twigPath(x0: number, y0: number, ang: number, len: number, curl: number, rng: () => number, n = 10): Pt[] {
  const pts: Pt[] = [[x0, y0]];
  let a = ang;
  let x = x0;
  let y = y0;
  for (let i = 0; i < n; i++) {
    a += curl / n + (rng() - 0.5) * 0.08;
    x += Math.sin(a) * (len / n);
    y += Math.cos(a) * (len / n);
    pts.push([x, y]);
  }
  return pts;
}

function at(pts: Pt[], t: number): { p: Pt; a: number } {
  const f = t * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(f));
  const k = f - i;
  const p: Pt = [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
  const a = Math.atan2(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return { p, a };
}

const leafId = (rng: () => number): number => 0.15 + rng() * 0.85;

/* ------------------------------------------------------------------ */
/* spray builders (cell-local px, attach at the top centre)             */
/* ------------------------------------------------------------------ */

interface SprayCfg {
  shape: (rng: () => number) => Pt[];
  veins: LeafDraw['veins'];
  veinLobes?: number[];
  /** Blade length range in px (botanical size at the species' card size). */
  len: [number, number];
  /** Outline extent relative to blade length (palmate maples are wider than long). */
  extent: number;
  /** Petiole length as a fraction of blade length. */
  petiole: [number, number];
  /** Leaf nodes per shoot. */
  nodes: number;
  opposite: boolean;
  /** Leaves in each shoot's terminal cluster. */
  terminal: number;
  /** Side shoots off the main twig. */
  shoots: number;
  underP: number;
  spotsP: number;
}

/** True if a leaf of blade length `len` at (x, y) pointing `dir` stays inside the cell margin. */
function fits(x: number, y: number, dir: number, len: number, extent: number): boolean {
  const C = CELL_PX;
  const m = 6;
  const cx = x + Math.sin(dir) * len * 0.5;
  const cy = y + Math.cos(dir) * len * 0.5;
  const r = len * extent * 0.62;
  return cx - r > m && cx + r < C - m && cy - r > m && cy + r < C - m;
}

/** Broadleaf spray: a twig with side shoots, leaves at nodes and clustered at shoot tips. */
function broadleafSpray(g: Ctx, cfg: SprayCfg, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  const main = twigPath(C / 2 + (rng() - 0.5) * 16, 6, (rng() - 0.5) * 0.2, C * 0.62, (rng() - 0.5) * 0.4, rng);
  const shoots: Pt[][] = [main];
  // side shoots fan out sideways near the top and downward lower, filling the card
  for (let i = 0; i < cfg.shoots; i++) {
    const f = i / Math.max(1, cfg.shoots - 1);
    const t = 0.12 + f * 0.62 + rng() * 0.06;
    const q = at(main, t);
    const side = i % 2 === 0 ? 1 : -1;
    const ang = (1.35 - f * 0.65) + (rng() - 0.5) * 0.25;
    shoots.push(twigPath(q.p[0], q.p[1], q.a + side * ang, C * (0.28 + rng() * 0.12) * (1 - f * 0.2), -side * (0.3 + rng() * 0.3), rng, 6));
  }
  const leaves: Array<LeafDraw & { pet: Pt[] }> = [];
  const addLeaf = (px: number, py: number, dir: number, scale: number, depth: number): void => {
    let len = (cfg.len[0] + rng() * (cfg.len[1] - cfg.len[0])) * scale;
    const pet = len * (cfg.petiole[0] + rng() * (cfg.petiole[1] - cfg.petiole[0]));
    // keep the whole blade inside the cell: rotate toward the centre, then shrink, else skip
    let d = dir;
    let ok = false;
    for (let k = 0; k < 6 && !ok; k++) {
      const bx = px + Math.sin(d) * pet;
      const by = py + Math.cos(d) * pet;
      if (fits(bx, by, d, len, cfg.extent)) {
        ok = true;
        break;
      }
      const toC = Math.atan2(C / 2 - px, C * 0.55 - py);
      let diff = toC - d;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      d += diff * 0.35;
      len *= 0.93;
    }
    if (!ok) return;
    const bx = px + Math.sin(d) * pet;
    const by = py + Math.cos(d) * pet;
    leaves.push({
      shape: cfg.shape(rng),
      x: bx,
      y: by,
      angle: d + (rng() - 0.5) * 0.3,
      len,
      squash: 0.55 + rng() * 0.45,
      lum: (0.72 + rng() * 0.28) * (0.76 + depth * 0.24),
      id: leafId(rng),
      under: rng() < cfg.underP,
      veins: cfg.veins,
      veinLobes: cfg.veinLobes,
      spots: rng() < cfg.spotsP ? 1 + Math.floor(rng() * 3) : 0,
      pet: [
        [px, py],
        [bx, by],
      ],
    });
  };
  shoots.forEach((stem, si) => {
    const nodes = si === 0 ? cfg.nodes : Math.max(1, cfg.nodes - 1);
    for (let n = 0; n < nodes; n++) {
      const t = 0.2 + (n / Math.max(1, nodes)) * 0.7;
      const { p, a } = at(stem, t);
      const spread = 0.8 + rng() * 0.6;
      const sides = cfg.opposite ? [1, -1] : [n % 2 === 0 ? 1 : -1];
      for (const sd of sides) addLeaf(p[0], p[1], a + sd * spread, 0.8 + t * 0.25, rng());
    }
    // terminal cluster fanning around the shoot tip
    const tip = stem[stem.length - 1];
    const ta = at(stem, 1).a;
    for (let i = 0; i < cfg.terminal; i++) {
      const f = cfg.terminal === 1 ? 0 : i / (cfg.terminal - 1) - 0.5;
      addLeaf(tip[0], tip[1], ta + f * 2.6 + (rng() - 0.5) * 0.4, 1.0, 0.55 + rng() * 0.45);
    }
  });
  // back-to-front: darker leaves (deeper in the spray) first
  leaves.sort((l1, l2) => l1.lum - l2.lum);
  for (const sh of shoots) drawStem(g, sh, sh === main ? 7 : 4.5, 3, 0.32);
  for (const l of leaves) {
    drawStem(g, l.pet, 2.4, 1.8, 0.45);
    drawLeaf(g, l, rng);
  }
}

/** Honey locust: twig with fine bipinnate leaves of tiny leaflets. */
function locustSpray(g: Ctx, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  const stem = twigPath(C / 2 + (rng() - 0.5) * 30, 6, (rng() - 0.5) * 0.4, C * 0.55, (rng() - 0.5) * 0.9, rng, 8);
  drawStem(g, stem, 6, 3, 0.3);
  const nLeaves = 7 + Math.floor(rng() * 3);
  for (let i = 0; i < nLeaves; i++) {
    const t = 0.15 + (i / nLeaves) * 0.85;
    const { p, a } = at(stem, Math.min(1, t));
    const side = i % 2 === 0 ? 1 : -1;
    const dir = a + side * (0.5 + rng() * 0.7) * (i === nLeaves - 1 ? 0.2 : 1);
    const rachisLen = C * (0.2 + rng() * 0.1);
    const bipinnate = rng() < 0.55;
    const rachis = twigPath(p[0], p[1], dir, rachisLen, (rng() - 0.5) * 0.6, rng, 8);
    drawStem(g, rachis, 1.8, 1.0, 0.42);
    const depth = 0.75 + rng() * 0.25;
    const pinnae: Array<{ pts: Pt[] }> = [];
    if (bipinnate) {
      // 2–3 pairs of pinnae, each with its own leaflet rows
      const pairs = 2 + Math.floor(rng() * 2);
      for (let k = 0; k < pairs; k++) {
        const tt = 0.3 + (k / pairs) * 0.65;
        const q = at(rachis, tt);
        for (const s of [1, -1]) {
          const pl = rachisLen * (0.4 + rng() * 0.15);
          const pin = twigPath(q.p[0], q.p[1], q.a + s * (0.7 + rng() * 0.3), pl, (rng() - 0.5) * 0.3, rng, 5);
          drawStem(g, pin, 1.2, 0.8, 0.42);
          pinnae.push({ pts: pin });
        }
      }
    } else {
      pinnae.push({ pts: rachis });
    }
    for (const pin of pinnae) {
      const n = bipinnate ? 7 + Math.floor(rng() * 3) : 11 + Math.floor(rng() * 4);
      for (let j = 0; j < n; j++) {
        const tt = 0.12 + (j / n) * 0.86;
        const q = at(pin.pts, tt);
        for (const s of [1, -1]) {
          const len = C * (0.042 + rng() * 0.014) * (bipinnate ? 0.85 : 1);
          drawLeaf(
            g,
            {
              shape: leafletShape(rng),
              x: q.p[0],
              y: q.p[1],
              angle: q.a + s * (1.05 + (rng() - 0.5) * 0.35),
              len,
              squash: 0.6 + rng() * 0.4,
              lum: (0.75 + rng() * 0.25) * depth,
              id: leafId(rng),
              under: rng() < 0.2,
              veins: 'none',
              spots: 0,
            },
            rng,
          );
        }
      }
    }
  }
}

/** Ginkgo: short spur shoots on a stiff twig, each with a cluster of fans. */
function ginkgoSpray(g: Ctx, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  const stem = twigPath(C / 2, 6, (rng() - 0.5) * 0.2, C * 0.75, (rng() - 0.5) * 0.25, rng, 8);
  drawStem(g, stem, 8, 5, 0.38);
  const spurs = 6;
  for (let i = 0; i < spurs; i++) {
    const t = 0.15 + (i / spurs) * 0.85;
    const { p, a } = at(stem, Math.min(1, t));
    const side = i % 2 === 0 ? 1 : -1;
    const sx = p[0] + Math.sin(a + side * 1.2) * 10;
    const sy = p[1] + Math.cos(a + side * 1.2) * 10;
    drawStem(g, [p, [sx, sy]], 6, 5, 0.36);
    const n = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < n; k++) {
      const dir = a + side * 0.9 + (k / (n - 1) - 0.5) * 2.4 + (rng() - 0.5) * 0.3;
      const pet = C * (0.07 + rng() * 0.04);
      const bx = sx + Math.sin(dir) * pet;
      const by = sy + Math.cos(dir) * pet;
      drawStem(g, [[sx, sy], [bx, by]], 1.8, 1.4, 0.48);
      drawLeaf(g, { shape: ginkgoLeaf(rng), x: bx, y: by, angle: dir, len: C * (0.1 + rng() * 0.03), squash: 0.55 + rng() * 0.45, lum: 0.72 + rng() * 0.28, id: leafId(rng), under: rng() < 0.15, veins: 'fan', spots: 0 }, rng);
    }
  }
}

/** Blue spruce: a branchlet of dense bottle-brush shoots with stiff 2–3 cm forward-pointing needles. */
function spruceSpray(g: Ctx, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  const main = twigPath(C / 2 + (rng() - 0.5) * 20, 6, (rng() - 0.5) * 0.15, C * 0.92, (rng() - 0.5) * 0.25, rng, 12);
  const shoots: Array<{ pts: Pt[]; w: number }> = [{ pts: main, w: 6 }];
  const nSide = 11 + Math.floor(rng() * 3);
  for (let i = 0; i < nSide; i++) {
    const t = 0.08 + (i / nSide) * 0.84;
    const q = at(main, t);
    const s = i % 2 === 0 ? 1 : -1;
    const len = C * (0.22 + 0.24 * Math.sin(Math.PI * Math.min(1, t * 1.05))) * (0.8 + rng() * 0.4);
    const side = twigPath(q.p[0], q.p[1], q.a + s * (0.8 + rng() * 0.35), len, -s * 0.25, rng, 7);
    shoots.push({ pts: side, w: 3.5 });
    // second-order shoots
    for (let k = 0; k < 2; k++) {
      if (rng() < 0.35) continue;
      const r = at(side, 0.35 + k * 0.3);
      shoots.push({ pts: twigPath(r.p[0], r.p[1], r.a + (k === 0 ? 1 : -1) * (0.7 + rng() * 0.3), len * 0.35, 0, rng, 4), w: 2.5 });
    }
  }
  for (const sh of shoots) drawStem(g, sh.pts, sh.w, sh.w * 0.5, 0.32);
  g.lineCap = 'round';
  for (const sh of shoots) {
    let L = 0;
    for (let i = 1; i < sh.pts.length; i++) L += Math.hypot(sh.pts[i][0] - sh.pts[i - 1][0], sh.pts[i][1] - sh.pts[i - 1][1]);
    const n = Math.round(L * 2.4);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const { p, a } = at(sh.pts, t);
      // needles all around the shoot, seen in projection: azimuth sets apparent length and side
      const az = rng() * Math.PI * 2;
      const side = Math.cos(az);
      const fwd = 0.5 + rng() * 0.35;
      const len = C * (0.026 + rng() * 0.01) * (1 - t * 0.25);
      const dir = a + Math.sign(side) * fwd * (0.35 + 0.65 * Math.abs(side));
      const lum = (0.62 + rng() * 0.38) * (0.75 + 0.25 * Math.sin(az));
      g.strokeStyle = data(lum, leafId(rng), Math.sin(az) < -0.3 ? 1 : 0);
      g.lineWidth = 3.0 + rng() * 1.2;
      g.beginPath();
      g.moveTo(p[0], p[1]);
      g.lineTo(p[0] + Math.sin(dir) * len * (0.45 + 0.55 * Math.abs(side)), p[1] + Math.cos(dir) * len);
      g.stroke();
    }
  }
}

/** Eastern white cedar: flat, fern-like fronds of scale leaves. */
function cedarSpray(g: Ctx, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  const frond = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const main = twigPath(x, y, a, len, (rng() - 0.5) * 0.4, rng, 10);
    const lum = 0.7 + rng() * 0.3;
    const id = leafId(rng);
    g.lineCap = 'round';
    g.strokeStyle = data(lum * 0.9, id, 0);
    for (let i = 1; i < main.length; i++) {
      g.lineWidth = w * (1 - (i / main.length) * 0.5);
      g.beginPath();
      g.moveTo(main[i - 1][0], main[i - 1][1]);
      g.lineTo(main[i][0], main[i][1]);
      g.stroke();
    }
    if (depth > 0) {
      const n = depth > 1 ? 9 : 6;
      for (let i = 1; i < n; i++) {
        const q = at(main, i / n);
        for (const s of [1, -1]) {
          if (rng() < 0.1) continue;
          frond(q.p[0], q.p[1], q.a + s * (0.62 + rng() * 0.3), len * (0.46 - (i / n) * 0.25) * (0.8 + rng() * 0.4), w * 0.72, depth - 1);
        }
      }
    }
    // scale-leaf texture: tiny lighter flecks along the segments
    g.fillStyle = data(Math.min(1, lum * 1.12), id, 0);
    for (let i = 1; i < main.length; i += 1) {
      g.fillRect(main[i][0] - 1, main[i][1] - 1, 2, 2);
    }
  };
  frond(C / 2, 6, (rng() - 0.5) * 0.2, C * 0.85, 26, 2);
}

/** Generic small-leaved shrub (boxwood / privet / yew mix): dense small ovals. */
function shrubSpray(g: Ctx, seed: number): void {
  const rng = mulberry32(seed);
  const C = CELL_PX;
  for (let s = 0; s < 5; s++) {
    const stem = twigPath(C / 2 + (rng() - 0.5) * 60, 6, (rng() - 0.5) * 1.4, C * (0.5 + rng() * 0.35), (rng() - 0.5) * 0.8, rng, 8);
    drawStem(g, stem, 4, 2, 0.32);
    for (let i = 0; i < 34; i++) {
      const q = at(stem, 0.1 + rng() * 0.9);
      const side = rng() < 0.5 ? 1 : -1;
      drawLeaf(
        g,
        {
          shape: leafletShape(rng),
          x: q.p[0],
          y: q.p[1],
          angle: q.a + side * (0.5 + rng() * 0.8),
          len: C * (0.045 + rng() * 0.025),
          squash: 0.7 + rng() * 0.3,
          lum: 0.6 + rng() * 0.4,
          id: leafId(rng),
          under: rng() < 0.15,
          veins: 'none',
          spots: 0,
        },
        rng,
      );
    }
  }
}

/* ------------------------------------------------------------------ */
/* species spray configs                                                */
/* ------------------------------------------------------------------ */

const NORWAY_LOBES: Lobe[] = [
  { a: 0, L: 1, w: 0.5 },
  { a: 0.98, L: 0.93, w: 0.48 },
  { a: -0.98, L: 0.93, w: 0.48 },
  { a: 1.98, L: 0.56, w: 0.42 },
  { a: -1.98, L: 0.56, w: 0.42 },
  { a: Math.PI, L: 0.12, w: 0.9 },
];
const SILVER_LOBES: Lobe[] = [
  { a: 0, L: 1, w: 0.4 },
  { a: 0.92, L: 0.86, w: 0.36 },
  { a: -0.92, L: 0.86, w: 0.36 },
  { a: 1.9, L: 0.46, w: 0.32 },
  { a: -1.9, L: 0.46, w: 0.32 },
  { a: Math.PI, L: 0.1, w: 0.9 },
];
const FREEMAN_LOBES: Lobe[] = [
  { a: 0, L: 1, w: 0.44 },
  { a: 0.95, L: 0.88, w: 0.4 },
  { a: -0.95, L: 0.88, w: 0.4 },
  { a: 1.95, L: 0.4, w: 0.34 },
  { a: -1.95, L: 0.4, w: 0.34 },
  { a: Math.PI, L: 0.12, w: 0.9 },
];

const norwayShape = (rng: () => number): Pt[] =>
  palmate(
    {
      lobes: NORWAY_LOBES,
      sinus: 0.44,
      teeth: [
        [0.42, 0.2, 0.16],
        [0.72, 0.13, 0.14],
      ],
      tipSharp: 0.55,
      jitter: 0.12,
    },
    rng,
  );
const silverShape = (rng: () => number): Pt[] =>
  palmate(
    {
      lobes: SILVER_LOBES,
      sinus: 0.2,
      teeth: [
        [0.3, 0.12, 0.1],
        [0.5, 0.14, 0.1],
        [0.7, 0.1, 0.09],
        [0.88, 0.07, 0.08],
      ],
      tipSharp: 0.6,
      jitter: 0.15,
    },
    rng,
  );
const freemanShape = (rng: () => number): Pt[] =>
  palmate(
    {
      lobes: FREEMAN_LOBES,
      sinus: 0.32,
      teeth: [
        [0.35, 0.1, 0.1],
        [0.58, 0.11, 0.1],
        [0.8, 0.08, 0.09],
      ],
      tipSharp: 0.6,
      jitter: 0.14,
    },
    rng,
  );

/* ------------------------------------------------------------------ */
/* atlas build + coverage-preserving mips                               */
/* ------------------------------------------------------------------ */

function drawCell(g: Ctx, cell: number): void {
  const C = CELL_PX;
  g.save();
  g.translate((cell % ATLAS_GRID) * C, Math.floor(cell / ATLAS_GRID) * C);
  g.beginPath();
  g.rect(4, 2, C - 8, C - 6);
  g.clip();
  const seed = 1000 + cell * 7919;
  switch (cell) {
    case Cell.Norway0:
    case Cell.Norway1:
      // 10–13 cm blades (wider than long) on a 0.8 m card
      broadleafSpray(g, { shape: norwayShape, veins: 'palmate', veinLobes: [0, 0.98, -0.98, 1.98, -1.98], len: [C * 0.13, C * 0.17], extent: 1.5, petiole: [0.6, 1.0], nodes: 2, opposite: true, terminal: cell === Cell.Norway0 ? 5 : 6, shoots: 5, underP: 0.14, spotsP: 0.2 }, seed);
      break;
    case Cell.Silver0:
    case Cell.Silver1:
      // 9–13 cm deeply cut leaves, silvery undersides
      broadleafSpray(g, { shape: silverShape, veins: 'palmate', veinLobes: [0, 0.92, -0.92, 1.9, -1.9], len: [C * 0.11, C * 0.14], extent: 1.45, petiole: [0.7, 1.1], nodes: 3, opposite: true, terminal: 5, shoots: 5, underP: 0.4, spotsP: 0 }, seed);
      break;
    case Cell.Freeman0:
    case Cell.Freeman1:
      broadleafSpray(g, { shape: freemanShape, veins: 'palmate', veinLobes: [0, 0.95, -0.95, 1.95, -1.95], len: [C * 0.12, C * 0.15], extent: 1.4, petiole: [0.55, 0.9], nodes: 3, opposite: true, terminal: 5, shoots: 5, underP: 0.2, spotsP: 0 }, seed);
      break;
    case Cell.Linden0:
    case Cell.Linden1:
      // 5–7 cm heart-shaped leaves, many per shoot
      broadleafSpray(g, { shape: lindenLeaf, veins: 'pinnate', len: [C * 0.08, C * 0.1], extent: 1.05, petiole: [0.35, 0.55], nodes: 8, opposite: false, terminal: 3, shoots: 6, underP: 0.16, spotsP: 0 }, seed);
      break;
    case Cell.Oak0:
      broadleafSpray(g, { shape: oakLeaf, veins: 'pinnate', len: [C * 0.16, C * 0.2], extent: 1.05, petiole: [0.15, 0.25], nodes: 2, opposite: false, terminal: 5, shoots: 4, underP: 0.15, spotsP: 0 }, seed);
      break;
    case Cell.Locust0:
    case Cell.Locust1:
      locustSpray(g, seed);
      break;
    case Cell.Ginkgo0:
      ginkgoSpray(g, seed);
      break;
    case Cell.Spruce0:
    case Cell.Spruce1:
      spruceSpray(g, seed);
      break;
    case Cell.Cedar0:
      cedarSpray(g, seed);
      break;
    case Cell.Shrub0:
      shrubSpray(g, seed);
      break;
  }
  g.restore();
}

/** Premultiplied RGBA level (Uint8). */
interface Level {
  w: number;
  h: number;
  px: Uint8Array;
}

function downsample(src: Level): Level {
  const w = Math.max(1, src.w >> 1);
  const h = Math.max(1, src.h >> 1);
  const out = new Uint8Array(w * h * 4);
  const s = src.px;
  const sw = src.w;
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(src.h - 1, y * 2);
    const y1 = Math.min(src.h - 1, y * 2 + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(sw - 1, x * 2);
      const x1 = Math.min(sw - 1, x * 2 + 1);
      const a = (y0 * sw + x0) * 4;
      const b = (y0 * sw + x1) * 4;
      const c = (y1 * sw + x0) * 4;
      const d = (y1 * sw + x1) * 4;
      const o = (y * w + x) * 4;
      out[o] = (s[a] + s[b] + s[c] + s[d] + 2) >> 2;
      out[o + 1] = (s[a + 1] + s[b + 1] + s[c + 1] + s[d + 1] + 2) >> 2;
      out[o + 2] = (s[a + 2] + s[b + 2] + s[c + 2] + s[d + 2] + 2) >> 2;
      out[o + 3] = (s[a + 3] + s[b + 3] + s[c + 3] + s[d + 3] + 2) >> 2;
    }
  }
  return { w, h, px: out };
}

/** Fraction of texels in a cell rectangle whose alpha × scale passes the 0.5 test. */
function coverage(lv: Level, x0: number, y0: number, cw: number, ch: number, scale: number): number {
  let n = 0;
  const thr = 127.5 / scale;
  for (let y = y0; y < y0 + ch; y++) {
    let o = (y * lv.w + x0) * 4 + 3;
    for (let x = 0; x < cw; x++, o += 4) if (lv.px[o] > thr) n++;
  }
  return n / (cw * ch);
}

/** Rescale a level's alpha per cell so its alpha-test coverage matches level 0. */
function preserveCoverage(lv: Level, target: number[]): Level {
  const out = new Uint8Array(lv.px);
  const cells = Math.min(ATLAS_GRID, lv.w);
  const cw = Math.max(1, Math.floor(lv.w / cells));
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const want = target[cy * ATLAS_GRID + cx] ?? 0;
      if (want <= 0) continue;
      let lo = 1;
      let hi = 6;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(lv, cx * cw, cy * cw, cw, cw, mid) < want) lo = mid;
        else hi = mid;
      }
      const sc = (lo + hi) / 2;
      for (let y = cy * cw; y < (cy + 1) * cw; y++) {
        for (let x = cx * cw; x < (cx + 1) * cw; x++) {
          const o = (y * lv.w + x) * 4;
          const a = lv.px[o + 3];
          if (a === 0) continue;
          const na = Math.min(255, a * sc);
          const k = na / a;
          out[o] = Math.min(255, lv.px[o] * k);
          out[o + 1] = Math.min(255, lv.px[o + 1] * k);
          out[o + 2] = Math.min(255, lv.px[o + 2] * k);
          out[o + 3] = na;
        }
      }
    }
  }
  return { w: lv.w, h: lv.h, px: out };
}

let atlas: THREE.DataTexture | null = null;
/** The source canvas, kept for debug inspection (dev previews). */
export let atlasCanvas: HTMLCanvasElement | null = null;

/** The shared leaf-spray atlas (built once, ~2048² RGBA with a custom mip chain). */
export function leafAtlas(): THREE.DataTexture {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = ATLAS_SIZE;
  c.height = ATLAS_SIZE;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  for (let i = 0; i < ATLAS_GRID * ATLAS_GRID; i++) drawCell(g, i);
  if (import.meta.env.DEV) atlasCanvas = c;
  const img = g.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data;
  // premultiply
  const base = new Uint8Array(img.length);
  for (let i = 0; i < img.length; i += 4) {
    const a = img[i + 3];
    base[i] = (img[i] * a + 127) / 255;
    base[i + 1] = (img[i + 1] * a + 127) / 255;
    base[i + 2] = (img[i + 2] * a + 127) / 255;
    base[i + 3] = a;
  }
  let lv: Level = { w: ATLAS_SIZE, h: ATLAS_SIZE, px: base };
  const target: number[] = [];
  for (let cy = 0; cy < ATLAS_GRID; cy++) for (let cx = 0; cx < ATLAS_GRID; cx++) target.push(coverage(lv, cx * CELL_PX, cy * CELL_PX, CELL_PX, CELL_PX, 1));
  const mips: Array<{ data: Uint8Array; width: number; height: number }> = [{ data: base, width: ATLAS_SIZE, height: ATLAS_SIZE }];
  while (lv.w > 1) {
    lv = downsample(lv);
    const fixed = lv.w >= ATLAS_GRID ? preserveCoverage(lv, target) : lv;
    mips.push({ data: fixed.px, width: fixed.w, height: fixed.h });
  }
  const t = new THREE.DataTexture(base, ATLAS_SIZE, ATLAS_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  t.flipY = false;
  t.needsUpdate = true;
  atlas = t;
  return t;
}

/** UV rectangle [u0, v0, u1, v1] of a cell (v0 = the spray's attach edge). */
export function cellUV(cell: number): [number, number, number, number] {
  const cx = cell % ATLAS_GRID;
  const cy = Math.floor(cell / ATLAS_GRID);
  const e = 1.5 / ATLAS_SIZE;
  return [cx / ATLAS_GRID + e, cy / ATLAS_GRID + e, (cx + 1) / ATLAS_GRID - e, (cy + 1) / ATLAS_GRID - e];
}
