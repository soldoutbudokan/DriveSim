/**
 * Texture atlases for sign faces and decals. Every street-name blade,
 * regulatory plate, TTC flag, brand decal and poster is drawn into one of a
 * few shared 2048² canvases (shelf-packed, padded against mip bleeding), so
 * all sign faces in a batch cell share one material and one draw call.
 * Also builds thin rounded sign plates whose faces are UV-mapped into an
 * atlas rectangle, with a separate aluminium rim/back so nothing is
 * coplanar (no z-fighting at distance).
 */

import * as THREE from 'three';
import { colorTex, makeCanvas } from './canvasKit';

export interface AtlasRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export type DrawFn = (g: CanvasRenderingContext2D, w: number, h: number) => void;

export class Atlas {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private cache = new Map<string, AtlasRect>();
  /**
   * Skyline packer: the lowest filled edge across the page as x-sorted
   * segments; each cell goes where it ends highest-up (bottom-left rule),
   * which packs a stream of mixed-height cells far tighter than shelves.
   */
  private sky: Array<{ x: number; y: number; w: number }> = [];
  private full = false;
  private usedPx = 0;

  constructor(readonly size = 2048, private pad = 6, readonly name = 'atlas') {
    const [c, g] = makeCanvas(size, size);
    this.canvas = c;
    this.g = g;
    g.fillStyle = '#7f7f7f';
    g.fillRect(0, 0, size, size);
    this.texture = colorTex(c, false, 8);
    this.texture.name = name;
    this.sky = [{ x: 0, y: 0, w: size }];
  }

  has(key: string): boolean {
    return this.cache.has(key);
  }

  /** Fraction of the atlas area holding cells (incl. padding). */
  get usage(): number {
    return this.usedPx / (this.size * this.size);
  }

  /** Find a spot for a W×H cell; null when the atlas is full. */
  private slot(W: number, H: number): { x: number; y: number } | null {
    const S = this.size;
    if (W > S || H > S) return null;
    let best = -1;
    let bestY = Infinity;
    let bestW = Infinity;
    for (let i = 0; i < this.sky.length; i++) {
      const x = this.sky[i].x;
      if (x + W > S) break;
      // the cell rests on the highest segment it spans
      let y = 0;
      let rem = W;
      for (let j = i; rem > 0 && j < this.sky.length; j++) {
        y = Math.max(y, this.sky[j].y);
        rem -= this.sky[j].w;
      }
      if (y + H > S) continue;
      if (y < bestY || (y === bestY && this.sky[i].w < bestW)) {
        best = i;
        bestY = y;
        bestW = this.sky[i].w;
      }
    }
    if (best < 0) return null;
    const x = this.sky[best].x;
    // replace the covered span [x, x+W) with one segment at bestY + H
    const next: Array<{ x: number; y: number; w: number }> = [];
    for (const sg of this.sky) {
      const s0 = sg.x;
      const s1 = sg.x + sg.w;
      if (s1 <= x || s0 >= x + W) {
        next.push(sg);
        continue;
      }
      if (s0 < x) next.push({ x: s0, y: sg.y, w: x - s0 });
      if (s0 <= x) next.push({ x, y: bestY + H, w: W });
      if (s1 > x + W) next.push({ x: x + W, y: sg.y, w: s1 - x - W });
    }
    // merge neighbours at equal height
    const merged: Array<{ x: number; y: number; w: number }> = [];
    for (const sg of next) {
      const last = merged[merged.length - 1];
      if (last && last.y === sg.y && last.x + last.w === sg.x) last.w += sg.w;
      else merged.push({ ...sg });
    }
    this.sky = merged;
    return { x, y: bestY };
  }

  /**
   * Rectangle for `key`, drawing it with `draw` (in a w×h local space) the
   * first time it is requested. `padColor` fills the bleed margin.
   */
  get(key: string, w: number, h: number, draw: DrawFn, padColor = '#808080'): AtlasRect {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = this.pad;
    const W = Math.ceil(w) + p * 2;
    const H = Math.ceil(h) + p * 2;
    const at = this.slot(W, H);
    if (!at) {
      // out of space: reuse a cell rather than fail (logged once)
      if (!this.full) {
        const hist = new Map<string, number>();
        for (const k of this.cache.keys()) hist.set(k.split('|')[0], (hist.get(k.split('|')[0]) ?? 0) + 1);
        console.warn(`Atlas ${this.name}: full (${this.cache.size} cells, ${(this.usage * 100).toFixed(0)} % used; ${[...hist].map(([k, n]) => `${k}:${n}`).join(' ')}; wanted ${key} ${W}x${H}), reusing cells`);
      }
      this.full = true;
      const any = this.cache.values().next().value as AtlasRect;
      this.cache.set(key, any);
      return any;
    }
    const { x, y } = at;
    this.usedPx += W * H;
    const g = this.g;
    g.save();
    g.fillStyle = padColor;
    g.fillRect(x, y, W, H);
    g.translate(x + p, y + p);
    g.beginPath();
    g.rect(-p, -p, W, H);
    g.clip();
    draw(g, Math.ceil(w), Math.ceil(h));
    g.restore();
    this.texture.needsUpdate = true;
    const S = this.size;
    // canvas y runs down, texture v runs up (flipY)
    const r: AtlasRect = { u0: (x + p) / S, u1: (x + p + Math.ceil(w)) / S, v1: 1 - (y + p) / S, v0: 1 - (y + p + Math.ceil(h)) / S };
    this.cache.set(key, r);
    return r;
  }
}

let signAtlasInst: Atlas | null = null;
let decalAtlasInst: Atlas | null = null;

/** Street-name blades (standard + oversized) and regulatory plates. */
export function signAtlas(): Atlas {
  return (signAtlasInst ??= new Atlas(2048, 6, 'signAtlas'));
}

/** Brand decals, posters, ads, art wraps, panels. */
export function decalAtlas(): Atlas {
  return (decalAtlasInst ??= new Atlas(2048, 6, 'decalAtlas'));
}

/* ------------------------------------------------------------------ */
/* plates                                                              */
/* ------------------------------------------------------------------ */

function outline(w: number, h: number, r: number, seg: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const rr = Math.min(r, w / 2, h / 2);
  const corners: Array<[number, number, number]> = [
    [w / 2 - rr, h / 2 - rr, 0],
    [-w / 2 + rr, h / 2 - rr, Math.PI / 2],
    [-w / 2 + rr, -h / 2 + rr, Math.PI],
    [w / 2 - rr, -h / 2 + rr, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, a0] of corners) {
    if (rr <= 1e-4) {
      pts.push(new THREE.Vector2(cx, cy));
      continue;
    }
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
    }
  }
  return pts;
}

/** Custom outline for non-rectangular plates (octagons etc.): CCW points. */
export type PlateOutline = THREE.Vector2[];

export function octagonOutline(across: number): PlateOutline {
  const pts: THREE.Vector2[] = [];
  const R = across / 2 / Math.cos(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    pts.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R));
  }
  return pts;
}

function faceGeo(pts: THREE.Vector2[], w: number, h: number, rect: AtlasRect, z: number, back: boolean): THREE.BufferGeometry {
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  for (const t of tris) {
    // enforce counter-clockwise (seen from +Z) for the front, clockwise for the back
    const [a, b, c] = [pts[t[0]], pts[t[1]], pts[t[2]]];
    const ccw = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    const order = ccw !== back ? t : [t[0], t[2], t[1]];
    for (const k of order) {
      const p = pts[k];
      // back face is seen mirrored: flip u so text reads correctly
      const fu = p.x / w + 0.5;
      const fv = p.y / h + 0.5;
      pos.push(p.x, p.y, z);
      uv.push(rect.u0 + (back ? 1 - fu : fu) * (rect.u1 - rect.u0), rect.v0 + fv * (rect.v1 - rect.v0));
      nor.push(0, 0, back ? -1 : 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function rimGeo(pts: THREE.Vector2[], t: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const L = Math.hypot(ex, ey) || 1;
    const nx = ey / L;
    const ny = -ex / L;
    pos.push(a.x, a.y, t / 2, a.x, a.y, -t / 2, b.x, b.y, t / 2, b.x, b.y, t / 2, a.x, a.y, -t / 2, b.x, b.y, -t / 2);
    for (let k = 0; k < 6; k++) nor.push(nx, ny, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return g;
}

export interface Plate {
  /** Front (and, if double-sided, back) faces mapped into the atlas. */
  face: THREE.BufferGeometry;
  /** Aluminium rim (+ plain back when single-sided). */
  rim: THREE.BufferGeometry;
}

/**
 * Thin sign plate in the XY plane facing +Z, centred at the origin.
 * `back` = atlas rect for the reverse face (double-sided blades), or null
 * for a plain aluminium back.
 */
export function plate(w: number, h: number, front: AtlasRect, back: AtlasRect | null, opts: { r?: number; t?: number; outline?: PlateOutline } = {}): Plate {
  const t = opts.t ?? 0.006;
  const pts = opts.outline ?? outline(w, h, opts.r ?? 0.02, 3);
  const faces = [faceGeo(pts, w, h, front, t / 2, false)];
  const rims = [rimGeo(pts, t)];
  if (back) faces.push(faceGeo(pts, w, h, back, -t / 2, true));
  else {
    const plain = faceGeo(pts, w, h, { u0: 0, v0: 0, u1: 0, v1: 0 }, -t / 2, true);
    rims.push(plain);
  }
  return { face: merge(faces), rim: merge(rims) };
}

function merge(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (gs.length === 1) return gs[0];
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const size = name === 'uv' ? 2 : 3;
    const total = gs.reduce((a, g) => a + g.getAttribute(name).count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const g of gs) {
      const src = g.getAttribute(name).array as Float32Array;
      arr.set(src, o);
      o += src.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

/** Flat quad (XY plane, facing +Z) mapped to an atlas rect — for decals on boxes. */
export function decalQuad(w: number, h: number, rect: AtlasRect): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, rect.u0 + uv.getX(i) * (rect.u1 - rect.u0), rect.v0 + uv.getY(i) * (rect.v1 - rect.v0));
  }
  return g;
}

/** Remap a geometry's existing 0..1 UVs into an atlas rect (e.g. a cylinder wrap). */
export function remapUV(g: THREE.BufferGeometry, rect: AtlasRect): THREE.BufferGeometry {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, rect.u0 + uv.getX(i) * (rect.u1 - rect.u0), rect.v0 + uv.getY(i) * (rect.v1 - rect.v0));
  }
  return g;
}
