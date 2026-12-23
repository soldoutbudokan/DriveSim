/**
 * Toronto signal-head geometry. Vehicle heads are vertical stacks of
 * sections in FS-33538 yellow polycarbonate — the city's signature "12-8-8"
 * (300 mm red over 200 mm amber and green), plus 12-12-12 and 8-8-8 — with
 * cap/tunnel visors that are yellow outside and flat black inside, a flat
 * yellow HDPE backboard (yellow both sides, no black, no reflective border),
 * domed LED lenses that are slots in the LensBank, an optional bottom
 * left-turn arrow section, and the hanger/bracket hardware with the black
 * signal cable. Pedestrian heads are yellow boxes with a black door and one
 * PedBank face (hand/person left, countdown right). Accessible pushbuttons
 * (APS) are dark cast housings with a big round button, raised arrow,
 * speaker grille and the white information plate above.
 *
 * Local frame for every builder: +Z is the face direction, +Y up, origin at
 * the bottom-centre of the housing stack (vehicle/ped heads).
 */

import * as THREE from 'three';
import { signAtlasRect } from '../textures';
import { plate } from './atlas';
import { encodeSlot, type LensBank, type PedBank, type LensColor } from './lenses';
import { Parts, addRod, rbox, box } from './shapes';

export type HeadType = '12-8-8' | '12-12-12' | '8-8-8';

const S300 = 0.36;
const S200 = 0.26;
const DEPTH = 0.23;

export interface HeadSlots {
  red: number[];
  amber: number[];
  green: number[];
  arrow: number[];
}

export interface HeadResult {
  /** Housing stack height (m). */
  height: number;
  /** Backboard (or housing) outer half-width and bottom/top relative to origin. */
  halfW: number;
  bottom: number;
  top: number;
}

/** Planar-mapped shallow lens dome facing +Z (radius r, rise h). */
function lensDome(r: number, h: number, seg = 18): THREE.BufferGeometry {
  const R = (r * r + h * h) / (2 * h);
  const theta = Math.asin(r / R);
  const g = new THREE.SphereGeometry(R, seg, 3, 0, Math.PI * 2, 0, theta);
  g.rotateX(Math.PI / 2); // pole → +Z
  g.translate(0, 0, -(R - h));
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * r) + 0.5, pos.getY(i) / (2 * r) + 0.5);
  return g;
}

/** Bold left-pointing arrow outline (unit size ~1 across), CCW. */
function arrowShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.46, 0);
  s.lineTo(-0.06, 0.34);
  s.lineTo(-0.06, 0.13);
  s.lineTo(0.44, 0.13);
  s.lineTo(0.44, -0.13);
  s.lineTo(-0.06, -0.13);
  s.lineTo(-0.06, -0.34);
  s.closePath();
  return s;
}

/** Arrow lens: black disc with an arrow-shaped hole (slot `bg`) + the arrow itself (slot `arrow`). */
function arrowLens(r: number, bgSlot: number, arrowSlot: number): { bg: THREE.BufferGeometry; arrow: THREE.BufferGeometry } {
  const disc = new THREE.Shape();
  disc.absarc(0, 0, r, 0, Math.PI * 2, false);
  const hole = new THREE.Path(arrowShape().getPoints().map((p) => new THREE.Vector2(p.x * r * 1.55, p.y * r * 1.55)).reverse());
  disc.holes.push(hole);
  const bg = new THREE.ShapeGeometry(disc, 24);
  const ar = new THREE.ShapeGeometry(arrowShape());
  ar.scale(r * 1.55, r * 1.55, 1);
  for (const g of [bg, ar]) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * r) + 0.5, pos.getY(i) / (2 * r) + 0.5);
  }
  encodeSlot(bg, bgSlot);
  encodeSlot(ar, arrowSlot);
  return { bg, arrow: ar };
}

/** Visor: outer yellow shell + inner black shell, projecting `len` along +Z from z0. */
export function visor(p: Parts, r: number, len: number, y: number, z0: number, tunnel: boolean): void {
  const span = tunnel ? Math.PI * 1.55 : Math.PI * 1.12;
  const start = Math.PI - span / 2;
  const outer = new THREE.CylinderGeometry(r + 0.004, r + 0.012, len, 16, 1, true, start, span);
  outer.rotateX(Math.PI / 2);
  // slight downward droop: tilt the shell ~3° about X (front end lower)
  outer.rotateX(0.05);
  outer.translate(0, y, z0 + len / 2);
  p.add('sigYellow', outer);
  const inner = new THREE.CylinderGeometry(r - 0.002, r + 0.006, len - 0.004, 16, 1, true, start, span);
  inner.rotateX(Math.PI / 2);
  inner.rotateX(0.05);
  // flip winding so the inside faces render (front side = inside)
  const idx = inner.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, a);
  }
  const nor = inner.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nor.count; i++) nor.setXYZ(i, -nor.getX(i), -nor.getY(i), -nor.getZ(i));
  inner.translate(0, y, z0 + len / 2);
  p.add('visor', inner);
}

/**
 * Vehicle head. `slots` receives the allocated lens slot indices so the
 * controller can drive them; `arrow` appends a bottom green-arrow section.
 */
export function vehicleHead(p: Parts, bank: LensBank, type: HeadType, opts: { arrow?: boolean; backboard?: boolean; tunnel?: boolean; slots: HeadSlots; arrowSize?: 300 | 200 }): HeadResult {
  const sizes: number[] = type === '12-8-8' ? [S300, S200, S200] : type === '12-12-12' ? [S300, S300, S300] : [S200, S200, S200];
  const colors: LensColor[] = ['red', 'amber', 'green'];
  if (opts.arrow) {
    sizes.push(opts.arrowSize === 200 ? S200 : S300);
    colors.push('green');
  }
  // stack from the bottom: arrow (if any), green, amber, red
  const order = sizes.map((s, i) => ({ s, c: colors[i], arrow: opts.arrow && i === sizes.length - 1 })).reverse();
  let y = 0;
  let maxW = 0;
  for (const sec of order) {
    const s = sec.s;
    maxW = Math.max(maxW, s);
    // section body + front door bezel
    p.add('sigYellow', rbox(s, s - 0.004, DEPTH, 0.018), 0, y + s / 2, 0);
    p.add('sigYellow', rbox(s * 0.94, s * 0.94, 0.03, 0.03), 0, y + s / 2, DEPTH / 2 + 0.012);
    const lr = s * 0.4;
    const zFace = DEPTH / 2 + 0.028;
    // black lens gasket ring
    const ring = new THREE.RingGeometry(lr, lr * 1.12, 20);
    p.add('visor', ring, 0, y + s / 2, zFace + 0.005);
    if (sec.arrow) {
      const bgSlot = bank.alloc('black');
      const arSlot = bank.alloc('green');
      opts.slots.arrow.push(arSlot);
      const al = arrowLens(lr, bgSlot, arSlot);
      p.add('lens', al.bg, 0, y + s / 2, zFace + 0.004);
      p.add('lens', al.arrow, 0, y + s / 2, zFace + 0.004);
    } else {
      const slot = bank.alloc(sec.c);
      (sec.c === 'red' ? opts.slots.red : sec.c === 'amber' ? opts.slots.amber : opts.slots.green).push(slot);
      p.add('lens', encodeSlot(lensDome(lr, s * 0.035), slot), 0, y + s / 2, zFace + 0.001);
    }
    visor(p, lr * 1.16, s >= S300 ? 0.23 : 0.16, y + s / 2, zFace - 0.005, !!opts.tunnel);
    y += s;
  }
  // top cap with bird plug + back service door seams
  p.add('sigYellow', rbox(maxW * 0.55, 0.05, 0.16, 0.012), 0, y + 0.025, -0.01);
  const res: HeadResult = { height: y, halfW: maxW / 2, bottom: 0, top: y };
  if (opts.backboard) {
    const border = 0.12;
    const bw = maxW + border * 2;
    const bh = y + border * 2;
    p.add('sigBoard', rbox(bw, bh, 0.012, 0.03, 1), 0, y / 2, -0.035);
    res.halfW = bw / 2;
    res.bottom = -border;
    res.top = y + border;
  }
  return res;
}

/** Hanger from an arm tip down into the top of a head (pipe, cast bracket, black cable loop). */
export function hanger(p: Parts, topY: number, tipY: number): void {
  const len = Math.max(0.05, tipY - topY);
  p.add('alu', new THREE.CylinderGeometry(0.026, 0.026, len, 8), 0, topY + len / 2, 0);
  p.add('sigYellow', rbox(0.14, 0.07, 0.12, 0.015), 0, topY + 0.035, 0);
  // cable dropping beside the pipe into the head
  addRod(p, 'cable', new THREE.Vector3(0.04, tipY - 0.02, -0.03), new THREE.Vector3(0.05, topY + 0.02, -0.04), 0.009, 0.009, 5);
}

/** Two-point side bracket from a pole surface (at local z = -reach) to the head back. */
export function sideBracket(p: Parts, reach: number, y0: number, y1: number): void {
  for (const y of [y0, y1]) {
    p.add('alu', box(0.05, 0.04, reach), 0, y, -DEPTH / 2 - reach / 2);
    p.add('sigYellow', box(0.1, 0.08, 0.03), 0, y, -DEPTH / 2 - 0.015);
  }
  p.add('alu', new THREE.CylinderGeometry(0.022, 0.022, y1 - y0, 6), 0, (y0 + y1) / 2, -DEPTH / 2 - reach + 0.03);
}

/* ------------------------------------------------------------------ */
/* pedestrian head                                                     */
/* ------------------------------------------------------------------ */

const PED_W = 0.44;
const PED_D = 0.24;

/** Yellow-bodied pedestrian head with black door and one PedBank face; returns its slot. */
export function pedHead(p: Parts, bank: PedBank): number {
  p.add('sigYellow', rbox(PED_W, PED_W, PED_D, 0.02), 0, PED_W / 2, 0);
  // black front door (frame) proud of the body
  p.add('sigBlack', rbox(PED_W - 0.02, PED_W - 0.02, 0.03, 0.012), 0, PED_W / 2, PED_D / 2 + 0.008);
  const slot = bank.alloc();
  const face = new THREE.PlaneGeometry(PED_W - 0.07, PED_W - 0.07);
  encodeSlot(face, slot);
  p.add('ped', face, 0, PED_W / 2, PED_D / 2 + 0.03);
  // shallow cap hood
  p.add('sigBlack', box(PED_W - 0.02, 0.012, 0.07), 0, PED_W - 0.012, PED_D / 2 + 0.055, 0, -0.18);
  return slot;
}

export const PED_HEAD = { w: PED_W, d: PED_D };

/** Accessible pedestrian signal pushbutton + information plate; face +Z, arrow points +X or -X. */
export function apsButton(p: Parts, arrowDir: 1 | -1, audible: boolean): void {
  p.add('aps', rbox(0.12, 0.17, 0.07, 0.015), 0, 0, 0.035);
  // speaker grille slots
  for (let i = 0; i < 4; i++) p.add('sigBlack', box(0.07, 0.006, 0.004), 0, 0.055 - i * 0.012, 0.0705);
  // big round button with a raised arrow
  p.add('apsButton', new THREE.CylinderGeometry(0.026, 0.028, 0.016, 18), 0, -0.03, 0.075, 0, Math.PI / 2);
  p.add('aps', box(0.03, 0.007, 0.006), arrowDir * 0.002, -0.03, 0.085);
  p.add('aps', box(0.012, 0.012, 0.006), arrowDir * 0.016, -0.03, 0.085, 0, 0, Math.PI / 4);
  // white information plate above (arrow along the crossing)
  const kind = audible ? 'pedButtonAudible' : 'pedButton';
  const r = signAtlasRect(kind, arrowDir > 0 ? 'right' : 'left');
  const pl = plate(0.2, 0.26, r, null, { r: 0.012 });
  p.add('signFace', pl.face, 0, 0.27, 0.012);
  p.add('signBack', pl.rim, 0, 0.27, 0.012);
}

/** Stainless banding strap ring around a round pole of radius r at height y. */
export function strap(p: Parts, r: number, y: number, x = 0, z = 0): void {
  p.add('band', new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.02, 14, 1, true), x, y, z);
}
