/**
 * Lamp graphics painted into a per-design lamp atlas: an albedo map (what
 * you see through the clear lens when the lamp is off — dark chrome
 * housings, projector lenses, LED light guides, red/amber optics) and a
 * function mask (R/G/B → which pixels light up for which function, see
 * lampMaterial). Atlas: top half = front unit, bottom half = rear unit,
 * plus a strip for small lamps (side markers, CHMSL, mirror repeaters).
 */

import * as THREE from 'three';
import { canvas } from '../world/materials';
import type { Poly2 } from './clip';
import type { LampDef } from './designs';

export const LAMP_W = 1024;
export const LAMP_H = 1024;
/** Pixel rects of the atlas regions. */
export const LAMP_REGIONS = {
  front: [0, 0, 1024, 384],
  rear: [0, 384, 1024, 384],
  markerAmber: [0, 768, 256, 64],
  markerRed: [256, 768, 256, 64],
  chmsl: [512, 768, 512, 64],
  repeater: [0, 832, 256, 64],
  reflector: [256, 832, 256, 64],
  fog: [512, 832, 256, 128],
  roofLamp: [768, 832, 256, 128],
} as const;
export type LampRegion = keyof typeof LAMP_REGIONS;

/** UV of a normalized point inside a lamp atlas region. */
export function lampUV(region: LampRegion, u: number, v: number): [number, number] {
  const [x, y, w, h] = LAMP_REGIONS[region];
  const pad = 3;
  return [(x + pad + Math.min(1, Math.max(0, u)) * (w - 2 * pad)) / LAMP_W, 1 - (y + pad + (1 - Math.min(1, Math.max(0, v))) * (h - 2 * pad)) / LAMP_H];
}

interface Ctx {
  g: CanvasRenderingContext2D;
  m: CanvasRenderingContext2D;
  /** Map a normalized (u, v) (v up) of the region to pixels. */
  px: (u: number, v: number) => [number, number];
  w: number;
  h: number;
}

function regionCtx(g: CanvasRenderingContext2D, m: CanvasRenderingContext2D, r: readonly number[]): Ctx {
  const [x, y, w, h] = r;
  const pad = 3;
  return { g, m, w: w - 2 * pad, h: h - 2 * pad, px: (u, v) => [x + pad + u * (w - 2 * pad), y + pad + (1 - v) * (h - 2 * pad)] };
}

function pathPoly(c: CanvasRenderingContext2D, ctx: Ctx, poly: Poly2): void {
  c.beginPath();
  poly.forEach(([u, v], i) => {
    const [x, y] = ctx.px(u, v);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.closePath();
}

/** Normalize an outline into its bbox (0..1). */
export function normOutline(poly: Poly2): { n: Poly2; bb: [number, number, number, number] } {
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [u, v] of poly) {
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  return { n: poly.map(([u, v]) => [(u - u0) / (u1 - u0), (v - v0) / (v1 - v0)]), bb: [u0, v0, u1, v1] };
}

/** Distance from the outline's top edge as a lerp along the outline (helper for light guides). */
function edgeStroke(ctx: Ctx, c: CanvasRenderingContext2D, pts: Poly2, width: number, style: string): void {
  c.beginPath();
  pts.forEach(([u, v], i) => {
    const [x, y] = ctx.px(u, v);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = style;
  c.stroke();
}

/** Slim LED headlamp: dark chrome housing, 3 projector cubes, a DRL light guide along the top, amber strip. */
function paintHeadThin(ctx: Ctx, outline: Poly2): void {
  const { g, m } = ctx;
  g.save();
  m.save();
  pathPoly(g, ctx, outline);
  g.clip();
  pathPoly(m, ctx, outline);
  m.clip();
  const [x0, y0] = ctx.px(0, 1);
  const [x1, y1] = ctx.px(1, 0);
  // housing: gunmetal with vertical gradient (lighter at the top, like chrome catching sky)
  const grd = g.createLinearGradient(0, y0, 0, y1);
  grd.addColorStop(0, '#4a4f55');
  grd.addColorStop(0.35, '#23262a');
  grd.addColorStop(1, '#121315');
  g.fillStyle = grd;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  m.fillStyle = '#000';
  m.fillRect(x0, y0, x1 - x0, y1 - y0);
  // inner bezel steps (horizontal ribs)
  g.strokeStyle = 'rgba(150,158,166,0.35)';
  g.lineWidth = 2;
  for (const v of [0.3, 0.55]) {
    const [a, b] = ctx.px(0, v);
    const [c] = ctx.px(1, v);
    g.beginPath();
    g.moveTo(a, b);
    g.lineTo(c, b);
    g.stroke();
  }
  // projector modules (inner half): chrome cups with dark lens + bright core
  const cubes = [0.12, 0.27, 0.42];
  for (const u of cubes) {
    const [cx, cy] = ctx.px(u, 0.42);
    const r = ctx.h * 0.2;
    const cg = g.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r * 1.3);
    cg.addColorStop(0, '#d6dce2');
    cg.addColorStop(0.5, '#6d747b');
    cg.addColorStop(1, '#1d2023');
    g.fillStyle = cg;
    g.fillRect(cx - r * 1.25, cy - r * 1.1, r * 2.5, r * 2.2);
    g.fillStyle = '#0b0d10';
    g.beginPath();
    g.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(200,215,230,0.55)';
    g.beginPath();
    g.arc(cx - r * 0.25, cy - r * 0.25, r * 0.22, 0, Math.PI * 2);
    g.fill();
    m.fillStyle = 'rgb(0,255,0)';
    m.beginPath();
    m.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    m.fill();
  }
  // reflector bowl at the outer end (high beam)
  {
    const [cx, cy] = ctx.px(0.72, 0.45);
    const r = ctx.h * 0.3;
    const cg = g.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    cg.addColorStop(0, '#e7ebef');
    cg.addColorStop(0.6, '#8b9299');
    cg.addColorStop(1, '#2a2d31');
    g.fillStyle = cg;
    g.beginPath();
    g.ellipse(cx, cy, r * 1.6, r, 0, 0, Math.PI * 2);
    g.fill();
    m.fillStyle = 'rgba(0,140,0,1)';
    m.beginPath();
    m.ellipse(cx, cy, r * 1.2, r * 0.7, 0, 0, Math.PI * 2);
    m.fill();
  }
  // DRL light guide: a crisp line just inside the top edge, running full length
  const guide: Poly2 = [];
  for (let i = 0; i <= 20; i++) {
    const u = 0.03 + (i / 20) * 0.94;
    guide.push([u, 0.84 - Math.pow(u, 3) * 0.08]);
  }
  edgeStroke(ctx, g, guide, ctx.h * 0.075, '#e9eef2');
  edgeStroke(ctx, g, guide, ctx.h * 0.03, '#ffffff');
  edgeStroke(ctx, m, guide, ctx.h * 0.09, 'rgb(255,0,0)');
  // amber indicator segment below the guide at the outer end
  const amber: Poly2 = [];
  for (let i = 0; i <= 10; i++) {
    const u = 0.55 + (i / 10) * 0.4;
    amber.push([u, 0.68 - Math.pow(u, 3) * 0.06]);
  }
  edgeStroke(ctx, g, amber, ctx.h * 0.08, '#b9741c');
  edgeStroke(ctx, m, amber, ctx.h * 0.1, 'rgb(0,0,255)');
  g.restore();
  m.restore();
  // chrome-ish outer rim line
  pathPoly(g, ctx, outline);
  g.lineWidth = 3;
  g.strokeStyle = '#5c6167';
  g.stroke();
}

/** Wide wrap-around LED tail lamp: deep red lens with an inner C light guide, reverse + amber zones. */
function paintTailWrap(ctx: Ctx, outline: Poly2): void {
  const { g, m } = ctx;
  g.save();
  m.save();
  pathPoly(g, ctx, outline);
  g.clip();
  pathPoly(m, ctx, outline);
  m.clip();
  const [x0, y0] = ctx.px(0, 1);
  const [x1, y1] = ctx.px(1, 0);
  const grd = g.createLinearGradient(0, y0, 0, y1);
  grd.addColorStop(0, '#6a0e12');
  grd.addColorStop(0.5, '#3c0609');
  grd.addColorStop(1, '#290406');
  g.fillStyle = grd;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  m.fillStyle = 'rgb(70,0,0)';
  m.fillRect(x0, y0, x1 - x0, y1 - y0);
  // fine vertical optic ribs
  g.strokeStyle = 'rgba(120,20,24,0.55)';
  g.lineWidth = 1.5;
  for (let u = 0.02; u < 1; u += 0.018) {
    const [a, b] = ctx.px(u, 1);
    const [, d] = ctx.px(u, 0);
    g.beginPath();
    g.moveTo(a, b);
    g.lineTo(a, d);
    g.stroke();
  }
  // reverse lamp (inner end, clear/smoked)
  {
    const [a, b] = ctx.px(0.02, 0.62);
    const [c, d] = ctx.px(0.2, 0.22);
    const rg = g.createLinearGradient(0, b, 0, d);
    rg.addColorStop(0, '#5a5c60');
    rg.addColorStop(1, '#2a2b2e');
    g.fillStyle = rg;
    g.fillRect(a, b, c - a, d - b);
    m.fillStyle = 'rgb(0,255,0)';
    m.fillRect(a, b, c - a, d - b);
  }
  // amber indicator block under the guide, mid lamp
  {
    const [a, b] = ctx.px(0.24, 0.5);
    const [c, d] = ctx.px(0.5, 0.2);
    g.fillStyle = '#6e3a0c';
    g.fillRect(a, b, c - a, d - b);
    g.strokeStyle = 'rgba(200,120,40,0.35)';
    g.lineWidth = 1;
    for (let u = 0.25; u < 0.5; u += 0.02) {
      const [p, q] = ctx.px(u, 0.5);
      const [, r2] = ctx.px(u, 0.2);
      g.beginPath();
      g.moveTo(p, q);
      g.lineTo(p, r2);
      g.stroke();
    }
    m.fillStyle = 'rgb(0,0,255)';
    m.fillRect(a, b, c - a, d - b);
  }
  // C-shaped light guide: along the top, around the outer end, back along the bottom
  const guide: Poly2 = [
    [0.22, 0.78],
    [0.6, 0.78],
    [0.84, 0.74],
    [0.93, 0.6],
    [0.9, 0.36],
    [0.76, 0.26],
    [0.55, 0.24],
  ];
  edgeStroke(ctx, g, guide, ctx.h * 0.09, '#b01822');
  edgeStroke(ctx, g, guide, ctx.h * 0.04, '#e0343c');
  edgeStroke(ctx, m, guide, ctx.h * 0.12, 'rgb(255,0,0)');
  // brake body inside the C
  {
    const [a, b] = ctx.px(0.55, 0.66);
    const [c, d] = ctx.px(0.84, 0.36);
    g.fillStyle = '#7c1016';
    g.fillRect(a, b, c - a, d - b);
    m.fillStyle = 'rgb(150,0,0)';
    m.fillRect(a, b, c - a, d - b);
  }
  g.restore();
  m.restore();
  pathPoly(g, ctx, outline);
  g.lineWidth = 3;
  g.strokeStyle = '#1a0405';
  g.stroke();
}

/** Simple small lamps (markers, CHMSL, repeaters). */
function paintSmall(ctx: Ctx, base: string, lens: string, mask: string, ribs = true): void {
  const { g, m } = ctx;
  const [x0, y0] = ctx.px(0, 1);
  const [x1, y1] = ctx.px(1, 0);
  const grd = g.createLinearGradient(0, y0, 0, y1);
  grd.addColorStop(0, lens);
  grd.addColorStop(1, base);
  g.fillStyle = grd;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  if (ribs) {
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    for (let x = x0 + 4; x < x1; x += 7) {
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x, y1);
      g.stroke();
    }
  }
  m.fillStyle = mask;
  m.fillRect(x0, y0, x1 - x0, y1 - y0);
}

const atlasCache = new Map<string, { map: THREE.CanvasTexture; mask: THREE.CanvasTexture }>();

/** Paint (cached) the lamp atlas for a design. */
export function lampAtlas(key: string, head: LampDef, tail: LampDef): { map: THREE.CanvasTexture; mask: THREE.CanvasTexture } {
  const hit = atlasCache.get(key);
  if (hit) return hit;
  const [cg, g] = canvas(LAMP_W, LAMP_H);
  const [cm, m] = canvas(LAMP_W, LAMP_H);
  g.fillStyle = '#16171a';
  g.fillRect(0, 0, LAMP_W, LAMP_H);
  m.fillStyle = '#000';
  m.fillRect(0, 0, LAMP_W, LAMP_H);
  const f = regionCtx(g, m, LAMP_REGIONS.front);
  const fo = normOutline(head.outline).n;
  if (head.kind === 'roundHead') paintRoundHead(f);
  else paintHeadThin(f, fo);
  const r = regionCtx(g, m, LAMP_REGIONS.rear);
  const ro = normOutline(tail.outline).n;
  paintTailWrap(r, ro);
  paintSmall(regionCtx(g, m, LAMP_REGIONS.markerAmber), '#5e3008', '#a86418', 'rgb(0,0,255)');
  paintSmall(regionCtx(g, m, LAMP_REGIONS.markerRed), '#3a0507', '#7a1015', 'rgb(90,0,0)');
  paintSmall(regionCtx(g, m, LAMP_REGIONS.chmsl), '#2a0406', '#5a0b0f', 'rgb(255,0,0)');
  paintSmall(regionCtx(g, m, LAMP_REGIONS.repeater), '#5a3209', '#a8701f', 'rgb(0,0,255)');
  paintSmall(regionCtx(g, m, LAMP_REGIONS.reflector), '#3c0507', '#6e0c11', 'rgb(0,0,0)');
  {
    const c = regionCtx(g, m, LAMP_REGIONS.fog);
    paintSmall(c, '#1c1e21', '#3d4248', 'rgb(0,0,0)', false);
    const [cx, cy] = c.px(0.5, 0.5);
    const rg = g.createRadialGradient(cx, cy, 2, cx, cy, c.h * 0.45);
    rg.addColorStop(0, '#dfe5ea');
    rg.addColorStop(0.6, '#7b8188');
    rg.addColorStop(1, '#202326');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(cx, cy, c.h * 0.45, 0, Math.PI * 2);
    g.fill();
  }
  {
    const c = regionCtx(g, m, LAMP_REGIONS.roofLamp);
    paintSmall(c, '#c9c9c4', '#efefea', 'rgb(0,0,0)', false);
  }
  const map = new THREE.CanvasTexture(cg);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mask = new THREE.CanvasTexture(cm);
  mask.colorSpace = THREE.NoColorSpace;
  const out = { map, mask };
  atlasCache.set(key, out);
  return out;
}

/** Round reflector headlamp (vans / trucks / buses). */
function paintRoundHead(ctx: Ctx): void {
  const { g, m } = ctx;
  const [x0, y0] = ctx.px(0, 1);
  const [x1, y1] = ctx.px(1, 0);
  g.fillStyle = '#2b2e32';
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  m.fillStyle = '#000';
  m.fillRect(x0, y0, x1 - x0, y1 - y0);
  const [cx, cy] = ctx.px(0.4, 0.5);
  const r = ctx.h * 0.42;
  const rg = g.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
  rg.addColorStop(0, '#f0f3f5');
  rg.addColorStop(0.55, '#9aa1a8');
  rg.addColorStop(1, '#3a3e43');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  m.fillStyle = 'rgb(0,255,0)';
  m.beginPath();
  m.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
  m.fill();
  const [ax, ay] = ctx.px(0.78, 0.75);
  const [bx, by] = ctx.px(0.97, 0.25);
  g.fillStyle = '#a5651a';
  g.fillRect(ax, ay, bx - ax, by - ay);
  m.fillStyle = 'rgb(0,0,255)';
  m.fillRect(ax, ay, bx - ax, by - ay);
  m.fillStyle = 'rgb(255,0,0)';
  m.fillRect(ax, ay - 6, bx - ax, 4);
}
