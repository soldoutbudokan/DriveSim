/**
 * Direct mesh builder for the city's buildings.
 *
 * Buildings are tens of thousands of small rectangles (wall pieces between
 * windows, reveals, sills, cornices). Everything is written straight into
 * compact indexed vertex arrays — one bucket per spatial cell — and drawn
 * with a single procedural "uber" material (see cityMaterial.ts) that picks
 * the surface (brick, stone, glass, ...) from a per-vertex code. That keeps
 * the whole city to a few dozen draw calls.
 *
 * Facade work happens in a local frame: s along the frontage (left→right as
 * seen from the street), y up, t outward from the wall face. UVs are metres
 * in that frame, so procedural patterns keep their true size.
 */

import * as THREE from 'three';
import { registerLod } from '../../render/lodDraw';

const CELL = 130;

/**
 * Draw distances (m) a face can have, farthest first. A face is shed once its
 * thin side is under about a pixel: reveals, glazing bars and brackets go
 * long before the walls they sit in.
 */
const REACH = [1e6, 700, 420, 260, 170, 110, 70, 45];
function reachStep(thin: number): number {
  const d = thin * 1500;
  for (let i = REACH.length - 1; i > 0; i--) if (d <= REACH[i]) return i;
  return 0;
}

/** Surface codes understood by the city material. Keep in sync with cityMaterial.ts. */
export const enum Surf {
  Brick = 0,
  BrickPainted = 1,
  Stone = 2,
  Precast = 3,
  Stucco = 4,
  Paint = 5,
  Metal = 6,
  Roof = 7,
  GlassWin = 8,
  GlassShop = 9,
  Curtain = 10,
  Sign = 11,
  Canvas = 12,
  Concrete = 13,
  Siding = 14,
  Spandrel = 15,
  Dark = 16,
  Lamp = 17,
  Mural = 18,
  Shingle = 19,
}

export type V3 = [number, number, number];
type UV = [number, number];

interface Bucket {
  pos: number[];
  nor: number[];
  uv: number[];
  tint: number[];
  surf: number[];
  /** One index list per draw-distance step. */
  idx: number[][];
  verts: number;
}

export class CityBuilder {
  private buckets = new Map<string, Bucket>();
  private cur!: Bucket;
  private cellKey = '';
  /** Current tint (sRGB bytes) and surface code/params for emitted faces. */
  private tr = 200;
  private tg = 200;
  private tb = 200;
  private sType: number = Surf.Brick;
  private sSeed = 0;
  private sP1 = 0;
  private sP2 = 0;
  tris = 0;

  constructor() {
    this.setCell(0, 0);
  }

  /** Assign everything emitted from now on to the cell containing (x, z). */
  setCell(x: number, z: number): void {
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    if (key === this.cellKey) return;
    this.cellKey = key;
    let b = this.buckets.get(key);
    if (!b) {
      b = { pos: [], nor: [], uv: [], tint: [], surf: [], idx: REACH.map(() => []), verts: 0 };
      this.buckets.set(key, b);
    }
    this.cur = b;
  }

  /** Tint as 0xRRGGBB (sRGB). */
  tint(hex: number): this {
    this.tr = (hex >> 16) & 255;
    this.tg = (hex >> 8) & 255;
    this.tb = hex & 255;
    return this;
  }

  /** Surface code with optional seed (0..255) and two params (0..255). */
  surf(type: Surf, seed = this.sSeed, p1 = 0, p2 = 0): this {
    this.sType = type;
    this.sSeed = seed & 255;
    this.sP1 = Math.max(0, Math.min(255, Math.round(p1)));
    this.sP2 = Math.max(0, Math.min(255, Math.round(p2)));
    return this;
  }

  seed(s: number): this {
    this.sSeed = s & 255;
    return this;
  }

  /** Material + tint in one call. */
  m(type: Surf, hex: number, p1 = 0, p2 = 0): this {
    this.tint(hex);
    return this.surf(type, this.sSeed, p1, p2);
  }

  /**
   * Quad a-b-c-d, counter-clockwise seen from the front, with per-corner UVs.
   */
  quad(a: V3, b: V3, c: V3, d: V3, ua: UV, ub: UV, uc: UV, ud: UV): void {
    const bk = this.cur;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = bk.verts;
    const seed = this.sSeed;
    if (this.sType === Surf.GlassWin) {
      // one seed per window: hash where the pane's bottom-left corner is, so
      // the pieces of an arched light share a room and its neighbours differ
      const ox = a[0] - nz * ua[0];
      const oz = a[2] + nx * ua[0];
      const oy = a[1] - ua[1];
      this.sSeed = (seed + Math.round(ox * 3 + 0.137) * 73 + Math.round(oz * 3 + 0.137) * 151 + Math.round(oy + 0.137) * 37) & 255;
    }
    this.vert(bk, a, ua, nx, ny, nz);
    this.vert(bk, b, ub, nx, ny, nz);
    this.vert(bk, c, uc, nx, ny, nz);
    this.vert(bk, d, ud, nx, ny, nz);
    this.sSeed = seed;
    const thin = Math.min(Math.hypot(e1x, e1y, e1z), Math.hypot(e2x, e2y, e2z));
    bk.idx[reachStep(thin)].push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.tris += 2;
  }

  tri(a: V3, b: V3, c: V3, ua: UV, ub: UV, uc: UV): void {
    const bk = this.cur;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = bk.verts;
    this.vert(bk, a, ua, nx, ny, nz);
    this.vert(bk, b, ub, nx, ny, nz);
    this.vert(bk, c, uc, nx, ny, nz);
    bk.idx[reachStep(Math.sqrt(l))].push(base, base + 1, base + 2);
    this.tris += 1;
  }

  private vert(bk: Bucket, p: V3, u: UV, nx: number, ny: number, nz: number): void {
    bk.pos.push(p[0], p[1], p[2]);
    bk.nor.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127));
    bk.uv.push(u[0], u[1]);
    bk.tint.push(this.tr, this.tg, this.tb);
    bk.surf.push(this.sType, this.sSeed, this.sP1, this.sP2);
    bk.verts++;
  }

  /** Box in world space rotated by ry about y, metre UVs; faces mask (+x,-x,+y,-y,+z,-z). */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, ry = 0, faces = 0b111111): void {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const P = (lx: number, ly: number, lz: number): V3 => [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
    const hw = w / 2, hh = h / 2, hd = d / 2;
    const y0 = cy - hh, y1 = cy + hh;
    if (faces & 0b100000) this.quad(P(hw, -hh, hd), P(hw, -hh, -hd), P(hw, hh, -hd), P(hw, hh, hd), [0, y0], [d, y0], [d, y1], [0, y1]);
    if (faces & 0b010000) this.quad(P(-hw, -hh, -hd), P(-hw, -hh, hd), P(-hw, hh, hd), P(-hw, hh, -hd), [0, y0], [d, y0], [d, y1], [0, y1]);
    if (faces & 0b001000) this.quad(P(-hw, hh, hd), P(hw, hh, hd), P(hw, hh, -hd), P(-hw, hh, -hd), [0, 0], [w, 0], [w, d], [0, d]);
    if (faces & 0b000100) this.quad(P(-hw, -hh, -hd), P(hw, -hh, -hd), P(hw, -hh, hd), P(-hw, -hh, hd), [0, 0], [w, 0], [w, d], [0, d]);
    if (faces & 0b000010) this.quad(P(-hw, -hh, hd), P(hw, -hh, hd), P(hw, hh, hd), P(-hw, hh, hd), [0, y0], [w, y0], [w, y1], [0, y1]);
    if (faces & 0b000001) this.quad(P(hw, -hh, -hd), P(-hw, -hh, -hd), P(-hw, hh, -hd), P(hw, hh, -hd), [0, y0], [w, y0], [w, y1], [0, y1]);
  }

  /** Cylinder (axis y) for columns, posts and lamps. */
  cylinder(cx: number, y0: number, cz: number, r: number, h: number, seg = 8, caps = true): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0: V3 = [cx + Math.sin(a0) * r, y0, cz + Math.cos(a0) * r];
      const p1: V3 = [cx + Math.sin(a1) * r, y0, cz + Math.cos(a1) * r];
      const u0 = (i / seg) * Math.PI * 2 * r;
      const u1 = ((i + 1) / seg) * Math.PI * 2 * r;
      this.quad(p0, p1, [p1[0], y0 + h, p1[2]], [p0[0], y0 + h, p0[2]], [u0, y0], [u1, y0], [u1, y0 + h], [u0, y0 + h]);
      if (caps) this.tri([cx, y0 + h, cz], [p0[0], y0 + h, p0[2]], [p1[0], y0 + h, p1[2]], [0, 0], [0, r], [r, 0]);
    }
  }

  get vertexCount(): number {
    let n = 0;
    for (const b of this.buckets.values()) n += b.verts;
    return n;
  }

  build(material: THREE.Material, group: THREE.Object3D, depthMaterial?: THREE.Material): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [key, b] of this.buckets) {
      if (!b.verts) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(b.nor), 3, true));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(b.tint), 3, true));
      g.setAttribute('aSurf', new THREE.BufferAttribute(new Uint8Array(b.surf), 4, false));
      const total = b.idx.reduce((a, l) => a + l.length, 0);
      const idx = b.verts > 65535 ? new Uint32Array(total) : new Uint16Array(total);
      const reach: number[] = [];
      const count: number[] = [];
      let at = 0;
      b.idx.forEach((l, i) => {
        if (!l.length) return;
        idx.set(l, at);
        at += l.length;
        reach.push(REACH[i]);
        count.push(at);
      });
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const m = new THREE.Mesh(g, material);
      if (depthMaterial) m.customDepthMaterial = depthMaterial;
      m.name = `city:${key}`;
      m.castShadow = true;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      group.add(m);
      registerLod(m, reach, count);
      out.push(m);
    }
    this.buckets.clear();
    this.cellKey = '';
    this.setCell(0, 0);
    return out;
  }
}

/**
 * A facade's local frame. Origin at the left end of the frontage at grade,
 * `n` the outward normal (toward the street); s increases to the right as
 * seen from the street (u = up × n), y up, t outward.
 */
export class Frame {
  readonly ox: number;
  readonly oz: number;
  readonly nx: number;
  readonly nz: number;
  readonly ux: number;
  readonly uz: number;
  readonly baseY: number;

  constructor(ox: number, oz: number, nx: number, nz: number, baseY = 0) {
    const l = Math.hypot(nx, nz) || 1;
    this.nx = nx / l;
    this.nz = nz / l;
    // u = up × n = (nz, 0, -nx)
    this.ux = this.nz;
    this.uz = -this.nx;
    this.ox = ox;
    this.oz = oz;
    this.baseY = baseY;
  }

  p(s: number, y: number, t: number): V3 {
    return [this.ox + this.ux * s + this.nx * t, this.baseY + y, this.oz + this.uz * s + this.nz * t];
  }

  x(s: number, t: number): number {
    return this.ox + this.ux * s + this.nx * t;
  }

  z(s: number, t: number): number {
    return this.oz + this.uz * s + this.nz * t;
  }

  /** Rotation about y that maps local +z (t) onto the outward normal. */
  get heading(): number {
    return Math.atan2(this.nx, this.nz);
  }

  /** Same orientation, origin moved to local (s, t). */
  at(s: number, t = 0, dy = 0): Frame {
    return new Frame(this.x(s, t), this.z(s, t), this.nx, this.nz, this.baseY + dy);
  }

  /** Frame of the wall turned to face +u (right side), origin at the front-right corner, s running back into the block. */
  right(w: number): Frame {
    return new Frame(this.x(w, 0), this.z(w, 0), this.ux, this.uz, this.baseY);
  }

  /** Frame of the left side wall (facing −u), origin at the back-left corner so its s runs toward the street. */
  left(depth: number): Frame {
    return new Frame(this.x(0, -depth), this.z(0, -depth), -this.ux, -this.uz, this.baseY);
  }

  /** Frame of the rear wall (facing −n), origin at the back-right corner. */
  back(w: number, depth: number): Frame {
    return new Frame(this.x(w, -depth), this.z(w, -depth), -this.nx, -this.nz, this.baseY);
  }
}

/** Facade-space emit helpers bound to a builder and a frame. */
export class Wall {
  constructor(public b: CityBuilder, public f: Frame) {}

  /** Rectangle facing outward at depth t; UVs are local metres unless given. */
  rect(s0: number, s1: number, y0: number, y1: number, t = 0, uv?: [number, number, number, number]): void {
    const f = this.f;
    const [u0, v0, u1, v1] = uv ?? [s0, y0, s1, y1];
    this.b.quad(f.p(s0, y0, t), f.p(s1, y0, t), f.p(s1, y1, t), f.p(s0, y1, t), [u0, v0], [u1, v0], [u1, v1], [u0, v1]);
  }

  /** Rectangle facing up (horizontal) at height y spanning t0..t1. */
  top(s0: number, s1: number, y: number, t0: number, t1: number): void {
    const f = this.f;
    this.b.quad(f.p(s0, y, t1), f.p(s1, y, t1), f.p(s1, y, t0), f.p(s0, y, t0), [s0, t1], [s1, t1], [s1, t0], [s0, t0]);
  }

  /** Rectangle facing down (soffit) at height y spanning t0..t1. */
  under(s0: number, s1: number, y: number, t0: number, t1: number): void {
    const f = this.f;
    this.b.quad(f.p(s0, y, t0), f.p(s1, y, t0), f.p(s1, y, t1), f.p(s0, y, t1), [s0, t0], [s1, t0], [s1, t1], [s0, t1]);
  }

  /** Side face facing −s (left jamb of an opening is on the right of a pier...): plane at s, spanning t0..t1. */
  sideL(s: number, y0: number, y1: number, t0: number, t1: number): void {
    const f = this.f;
    // faces −u
    this.b.quad(f.p(s, y0, t0), f.p(s, y0, t1), f.p(s, y1, t1), f.p(s, y1, t0), [t0, y0], [t1, y0], [t1, y1], [t0, y1]);
  }

  /** Side face facing +s at s, spanning t0..t1. */
  sideR(s: number, y0: number, y1: number, t0: number, t1: number): void {
    const f = this.f;
    this.b.quad(f.p(s, y0, t1), f.p(s, y0, t0), f.p(s, y1, t0), f.p(s, y1, t1), [t1, y0], [t0, y0], [t0, y1], [t1, y1]);
  }

  /** Box in local coordinates; faces mask: +s,-s,+y,-y,+t,-t. */
  box(s0: number, s1: number, y0: number, y1: number, t0: number, t1: number, faces = 0b111111): void {
    if (faces & 0b000010) this.rect(s0, s1, y0, y1, t1);
    if (faces & 0b000001) {
      const f = this.f;
      this.b.quad(f.p(s1, y0, t0), f.p(s0, y0, t0), f.p(s0, y1, t0), f.p(s1, y1, t0), [s1, y0], [s0, y0], [s0, y1], [s1, y1]);
    }
    if (faces & 0b100000) this.sideR(s1, y0, y1, t0, t1);
    if (faces & 0b010000) this.sideL(s0, y0, y1, t0, t1);
    if (faces & 0b001000) this.top(s0, s1, y1, t0, t1);
    if (faces & 0b000100) this.under(s0, s1, y0, t0, t1);
  }

  /**
   * Opening (window/door) cut into a wall plane at t=0: the four reveal faces
   * going back to depth -d. The caller draws the wall around it and the glass.
   */
  reveal(s0: number, s1: number, y0: number, y1: number, d: number, sill = true): void {
    this.sideR(s0, y0, y1, -d, 0); // left jamb faces +s
    this.sideL(s1, y0, y1, -d, 0); // right jamb faces −s
    this.under(s0, s1, y1, -d, 0); // head soffit faces down
    if (sill) this.top(s0, s1, y0, -d, 0);
  }
}
