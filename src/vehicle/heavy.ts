/**
 * Bodies mounted behind the cab of a cutaway chassis (designs.ts CUTAWAY,
 * Ford E-450 / Chevrolet Express 4500 class):
 *  - Toronto Paramedic Services Type III ambulance: white patient module
 *    (2.4 m wide, 2.85 m tall) with the blue band + red pinstripe carried
 *    over from the cab, PARAMEDIC lettering, blue Star of Life, red/yellow
 *    chevrons on the rear doors, red and white warning lights, aluminium
 *    diamond-plate rear step.
 *  - White cube van (16 ft box, "Mom's attic" over the cab): aluminium top
 *    and bottom rails and corner posts, roll-up rear door, red/white
 *    conspicuity tape, exposed frame rails, quarter fenders over the duals.
 * The box is a side profile extruded across the width with rounded edges;
 * its two side faces carry a painted livery (readable on both sides). Static
 * meshes are cached per kind; lamp lenses get per-car materials driven
 * through the car's light channels (see `fan`).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas } from '../world/materials';
import { carPaint, detailMaterial, type CellName, type LightChannel } from './carMaterials';
import { cellGeo, placed } from './extras';
import { rbox } from './passenger';
import { AMB_BAND, AMB_PIN } from './liveries';
import type { Design } from './designs';

export type HeavyKind = 'ambulance' | 'truck';

export interface BoxSpec {
  /** Box front (lower front wall) and rear z, floor/skirt and roof heights, width. */
  zF: number;
  zR: number;
  y0: number;
  y1: number;
  W: number;
  /** Side profile (z, y), counter-clockwise in the (−z, y) plane. */
  profile: Array<[number, number]>;
}

/** Rear wheel-well notch in the ambulance skirt. */
export function archNotch(z: number, yc: number, r: number, y0: number, n = 14): Array<[number, number]> {
  const dz = Math.sqrt(r * r - (y0 - yc) * (y0 - yc));
  const a0 = Math.atan2(y0 - yc, dz);
  const out: Array<[number, number]> = [];
  // from the front intersection over the top to the rear one (z decreasing)
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((Math.PI - 2 * a0) * i) / n;
    out.push([z + Math.cos(a) * r, yc + Math.sin(a) * r]);
  }
  return out;
}

function boxSpec(kind: HeavyKind, design: Design): BoxSpec {
  const rearAxle = design.dress.axles[1];
  if (kind === 'ambulance') {
    const zF = 0.28;
    const zR = -3.42;
    const y0 = 0.5;
    const y1 = 2.85;
    const notch = archNotch(rearAxle, design.dress.wheel.R + 0.05, 0.5, y0);
    // walk: front-bottom → (arch) → rear-bottom → rear-top → front-top
    const profile: Array<[number, number]> = [[zF, y0], ...notch, [zR, y0], [zR, y1], [zF, y1]];
    return { zF, zR, y0, y1, W: 2.4, profile };
  }
  const zF = 0.24;
  const zR = -3.75;
  const y0 = 1.0;
  const y1 = 3.25;
  // lower front wall behind the cab, then the attic over the cab roof
  const profile: Array<[number, number]> = [
    [zF, y0],
    [zR, y0],
    [zR, y1],
    [zF + 0.78, y1],
    [zF + 0.8, y1 - 0.04],
    [zF + 0.8, 2.52],
    [zF + 0.74, 2.42],
    [zF, 2.3],
  ];
  return { zF, zR, y0, y1, W: 2.35, profile };
}

/**
 * Extrude the side profile across the width (rounded edges). Groups: 0 = the
 * two flat side faces, 1 = everything else. Side-face UVs are the side view
 * as seen from that side, so lettering reads correctly on both: by default
 * both sides share the whole texture (front at u = 0 on the +x side, at
 * u = 1 on the −x side); with `split` the +x side uses the top half (v 0.5…1)
 * and the −x side the bottom half, for asymmetric layouts (doors, stop arm).
 */
export function profileBox(s: BoxSpec, bevel: number, split = false): THREE.BufferGeometry {
  // shape plane (sx, sy) = (−z, y); extrusion depth → car x
  const shape = new THREE.Shape(s.profile.map(([z, y]) => new THREE.Vector2(-z, y)));
  const depth = s.W - 2 * bevel;
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 4,
  });
  g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, -depth / 2, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1));
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const L = s.zF - s.zR;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const nx = nrm.getX(i);
    if (Math.abs(nx) > 0.9) {
      const z = pos.getZ(i);
      const y = pos.getY(i);
      const u = x > 0 ? (s.zF - z) / L : (z - s.zR) / L;
      const v = (y - s.y0) / (s.y1 - s.y0);
      uv.setXY(i, u, split ? (x > 0 ? 0.5 + v * 0.5 : v * 0.5) : v);
    } else {
      uv.setXY(i, 0, 0);
    }
  }
  return g;
}

/* ------------------------------------------------------------------ */
/* livery painting                                                     */
/* ------------------------------------------------------------------ */

const SW = 1024;
const SH = 640;

/** Blue six-armed Star of Life with the white staff. */
export function starOfLife(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  g.save();
  g.translate(cx, cy);
  g.fillStyle = '#1f4f9e';
  for (let i = 0; i < 3; i++) {
    g.save();
    g.rotate((i * Math.PI) / 3);
    g.fillRect(-r * 0.2, -r, r * 0.4, r * 2);
    g.restore();
  }
  g.strokeStyle = '#f3f3f1';
  g.lineWidth = r * 0.06;
  g.beginPath();
  g.moveTo(0, -r * 0.75);
  g.lineTo(0, r * 0.75);
  g.stroke();
  g.beginPath();
  for (let t = -0.6; t <= 0.6; t += 0.05) g.lineTo(Math.sin(t * 9) * r * 0.12, t * r);
  g.stroke();
  g.restore();
}

function sideLivery(kind: HeavyKind, s: BoxSpec): THREE.CanvasTexture {
  const [c, g] = canvas(SW, SH);
  const L = s.zF - s.zR;
  const X = (dz: number): number => (dz / L) * SW; // distance from the box front
  const Y = (y: number): number => (1 - (y - s.y0) / (s.y1 - s.y0)) * SH;
  if (kind === 'ambulance') {
    g.fillStyle = '#f2f2ef';
    g.fillRect(0, 0, SW, SH);
    // compartment door shut lines (thin dark seams with a light lower edge)
    const door = (a: number, b: number, y0: number, y1: number): void => {
      g.strokeStyle = 'rgba(70,72,76,0.55)';
      g.lineWidth = 2;
      g.beginPath();
      g.roundRect(X(a), Y(y1), X(b) - X(a), Y(y0) - Y(y1), 6);
      g.stroke();
      // recessed paddle handle
      g.fillStyle = '#3c3f43';
      g.fillRect(X(b) - X(0.2), Y(y0 + (y1 - y0) * 0.55), X(0.12), 10);
      g.fillStyle = '#b9bcbf';
      g.fillRect(X(b) - X(0.2), Y(y0 + (y1 - y0) * 0.55) + 2, X(0.12), 3);
    };
    door(0.05, 1.05, 0.56, 2.6);
    door(2.65, 3.62, 0.56, 1.95);
    door(1.1, 2.6, 1.42, 1.95);
    // red pinstripe + blue band (continuing the cab's), service name in the band
    g.fillStyle = '#c41e2a';
    g.fillRect(0, Y(AMB_PIN[1]), SW, Y(AMB_PIN[0]) - Y(AMB_PIN[1]));
    g.fillStyle = '#1f4f9e';
    g.fillRect(0, Y(AMB_BAND[1]), SW, Y(AMB_BAND[0]) - Y(AMB_BAND[1]));
    g.fillStyle = '#f3f3f1';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${Math.round(SH * 0.045)}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText('TORONTO  PARAMEDIC  SERVICES', X(L * 0.47), Y((AMB_BAND[0] + AMB_BAND[1]) / 2));
    // PARAMEDIC
    g.fillStyle = '#1f4f9e';
    g.font = `900 ${Math.round(SH * 0.15)}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    const w = g.measureText('PARAMEDIC').width;
    g.save();
    g.translate(X(L * 0.45), Y(2.2));
    g.scale(Math.min(1, (SW * 0.66) / w), 1);
    g.fillText('PARAMEDIC', 0, 0);
    g.restore();
    starOfLife(g, X(L * 0.9), Y(2.25), SH * 0.13);
    // unit number
    g.font = `700 ${Math.round(SH * 0.05)}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText('1142', X(L * 0.9), Y(1.72));
  } else {
    g.fillStyle = '#eeeeeb';
    g.fillRect(0, 0, SW, SH);
    // aluminium skin seams with rivet lines every 1.2 m
    for (let dz = 0.6; dz < L - 0.2; dz += 1.2) {
      g.fillStyle = 'rgba(120,122,124,0.28)';
      g.fillRect(X(dz) - 1, 0, 2, SH);
      g.fillStyle = 'rgba(90,92,95,0.35)';
      for (let y = 6; y < SH; y += 14) g.fillRect(X(dz) + 4, y, 2, 2);
    }
    // red / white conspicuity tape along the bottom rail
    for (let dz = 0, i = 0; dz < L; dz += 0.3, i++) {
      g.fillStyle = i % 2 ? '#f4f4f2' : '#c41e2a';
      g.fillRect(X(dz), Y(s.y0 + 0.17), X(0.3) + 1, Y(s.y0 + 0.12) - Y(s.y0 + 0.17));
    }
    // a light road-film gradient toward the bottom
    const gr = g.createLinearGradient(0, SH * 0.75, 0, SH);
    gr.addColorStop(0, 'rgba(120,112,100,0)');
    gr.addColorStop(1, 'rgba(120,112,100,0.12)');
    g.fillStyle = gr;
    g.fillRect(0, 0, SW, SH);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function rearLivery(kind: HeavyKind, s: BoxSpec): THREE.CanvasTexture {
  const N = 512;
  const [c, g] = canvas(N, N);
  const H = s.y1 - s.y0;
  const X = (x: number): number => (0.5 - x / s.W) * N; // viewed from behind: +x (left side) on the right
  const Y = (y: number): number => (1 - (y - s.y0) / H) * N;
  if (kind === 'ambulance') {
    g.fillStyle = '#f2f2ef';
    g.fillRect(0, 0, N, N);
    const top = 2.58;
    const bot = 0.6;
    // red / yellow chevrons on the lower doors (sloping down and outward)
    g.save();
    g.beginPath();
    g.rect(X(0.95), Y(1.42), X(-0.95) - X(0.95), Y(bot) - Y(1.42));
    g.clip();
    const step = (0.16 / s.W) * N;
    for (let i = -20; i < 20; i++) {
      for (const side of [-1, 1]) {
        g.fillStyle = i % 2 ? '#f2c200' : '#c8202b';
        g.beginPath();
        const x0 = N / 2 + side * i * step;
        g.moveTo(x0, Y(1.42));
        g.lineTo(x0 + side * step, Y(1.42));
        g.lineTo(x0 + side * step + side * N * 0.25, Y(bot));
        g.lineTo(x0 + side * N * 0.25, Y(bot));
        g.closePath();
        g.fill();
      }
    }
    g.restore();
    // door shut lines + windows
    g.strokeStyle = 'rgba(60,62,66,0.7)';
    g.lineWidth = 2;
    g.strokeRect(X(1.0), Y(top), X(-1.0) - X(1.0), Y(bot) - Y(top));
    g.beginPath();
    g.moveTo(N / 2, Y(top));
    g.lineTo(N / 2, Y(bot));
    g.stroke();
    // dark tinted door windows
    g.fillStyle = '#16191c';
    g.fillRect(X(0.82), Y(2.32), X(0.2) - X(0.82), Y(1.82) - Y(2.32));
    g.fillRect(X(-0.2), Y(2.32), X(-0.82) - X(-0.2), Y(1.82) - Y(2.32));
    // blue band above the chevrons
    g.fillStyle = '#1f4f9e';
    g.fillRect(0, Y(1.62), N, Y(1.48) - Y(1.62));
    starOfLife(g, N / 2, Y(2.07), N * 0.06);
    // door handles
    g.fillStyle = '#2f3236';
    g.fillRect(N / 2 - 30, Y(1.25), 22, 8);
    g.fillRect(N / 2 + 8, Y(1.25), 22, 8);
  } else {
    g.fillStyle = '#e4e5e3';
    g.fillRect(0, 0, N, N);
    // roll-up door panels
    for (let y = s.y0 + 0.12; y < s.y1 - 0.2; y += 0.27) {
      g.fillStyle = 'rgba(70,72,75,0.45)';
      g.fillRect(0, Y(y), N, 3);
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.fillRect(0, Y(y) + 3, N, 2);
    }
    // lift handle + lock
    g.fillStyle = '#2b2d30';
    g.fillRect(N / 2 - 26, Y(s.y0 + 0.2), 52, 10);
    g.fillRect(N / 2 + 40, Y(s.y0 + 0.24), 12, 18);
    // conspicuity tape
    for (let i = 0; i < 10; i++) {
      g.fillStyle = i % 2 ? '#f4f4f2' : '#c41e2a';
      g.fillRect((i * N) / 10, Y(s.y0 + 0.1), N / 10 + 1, Y(s.y0 + 0.04) - Y(s.y0 + 0.1));
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------------ */
/* static parts                                                        */
/* ------------------------------------------------------------------ */

interface LampSpot {
  /** Lens function. */
  fn: 'tail' | 'sigL' | 'sigR' | 'rev' | 'markA' | 'markR' | 'beaconA' | 'beaconB' | 'beaconW';
  geo: THREE.BufferGeometry;
}

interface StaticKit {
  box: THREE.BufferGeometry;
  rear: THREE.BufferGeometry;
  rearPlate: THREE.BufferGeometry;
  detail: THREE.BufferGeometry;
  lamps: Map<LampSpot['fn'], THREE.BufferGeometry>;
  side: THREE.CanvasTexture;
  rearTex: THREE.CanvasTexture;
}

const staticCache = new Map<HeavyKind, StaticKit>();

function buildStatic(kind: HeavyKind, design: Design): StaticKit {
  const hit = staticCache.get(kind);
  if (hit) return hit;
  const s = boxSpec(kind, design);
  const amb = kind === 'ambulance';
  const W = s.W;
  const hw = W / 2;
  const det: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, cell: CellName, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void => {
    det.push(cellGeo(placed(g, x, y, z, rx, ry, rz), cell));
  };
  const lampList: LampSpot[] = [];
  const lamp = (fn: LampSpot['fn'], g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0): void => {
    const ng = placed(g.index ? g.toNonIndexed() : g, x, y, z, rx, ry, 0);
    for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal') ng.deleteAttribute(k);
    lampList.push({ fn, geo: ng });
  };
  const cut = design.dress.cabCut ?? s.zF;
  const ax = design.dress.axles[1];
  const R = design.dress.wheel.R;

  // cab back wall below the box (the cab shell is open behind the cut)
  add(new THREE.BoxGeometry(1.94, s.y0 - 0.3 + 0.06, 0.03), 'under', 0, (s.y0 + 0.3) / 2, cut + 0.015);
  // frame rails + crossmembers, fuel tank, exhaust
  for (const x of [-0.46, 0.46]) add(new THREE.BoxGeometry(0.08, 0.22, cut - s.zR - 0.35), 'under', x, 0.68, (cut + s.zR + 0.35) / 2);
  for (const z of [ax + 0.7, ax - 0.75, s.zR + 0.5]) add(new THREE.BoxGeometry(0.92, 0.1, 0.08), 'under', 0, 0.72, z);
  add(new THREE.CylinderGeometry(0.24, 0.24, 0.85, 16), 'galv', 0.62, 0.56, cut - 0.75, Math.PI / 2);
  for (const dz of [-0.36, 0.36]) add(new THREE.BoxGeometry(0.52, 0.05, 0.04), 'satin', 0.62, 0.56, cut - 0.75 + dz);
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 10), 'exhaust', -0.7, 0.42, s.zR + 0.35, Math.PI / 2);
  // mud flaps behind the duals
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.5, 0.42, 0.012), 'rubber', sx * (hw - 0.27), 0.33, ax - R - 0.12);
  // rear grab handles beside the doors
  for (const sx of [-1, 1]) add(new THREE.CylinderGeometry(0.016, 0.016, 0.55, 8), 'chrome', sx * (hw - 0.07), 1.55, s.zR - 0.05);

  if (amb) {
    // black trim around the wheel-well notch
    for (const sx of [-1, 1]) {
      const ring = new THREE.RingGeometry(0.5, 0.56, 20, 1, 0.08, Math.PI - 0.16);
      add(ring, 'clad', sx * (hw + 0.004), R + 0.05, ax, 0, (sx * Math.PI) / 2);
    }
    // aluminium diamond-plate rear step on black brackets
    add(rbox(W * 0.86, 0.07, 0.34, 0.015, 0.006, 1), 'aluTread', 0, 0.47, s.zR - 0.17);
    for (const x of [-0.6, 0.6]) add(new THREE.BoxGeometry(0.08, 0.12, 0.3), 'under', x, 0.4, s.zR - 0.15);
    // roof: A/C condenser + vents
    add(rbox(0.9, 0.17, 0.7, 0.04, 0.01, 2), 'whitePlastic', 0, s.y1 + 0.085, s.zR + 0.9);
    add(rbox(0.36, 0.07, 0.36, 0.02, 0.008, 1), 'whitePlastic', 0.5, s.y1 + 0.035, s.zF - 1.1);
    // front-face light-bar housing
    add(rbox(W - 0.2, 0.2, 0.08, 0.03, 0.01, 2), 'gloss', 0, s.y1 - 0.16, s.zF + 0.03);
  } else {
    // aluminium top / bottom side rails, rear corner posts, header and sill
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(0.025, 0.09, s.zF - s.zR + 0.8), 'satinChrome', sx * (hw + 0.006), s.y1 - 0.05, (s.zF + 0.8 + s.zR) / 2);
      add(new THREE.BoxGeometry(0.03, 0.12, s.zF - s.zR), 'satinChrome', sx * (hw + 0.008), s.y0 + 0.06, (s.zF + s.zR) / 2);
      add(new THREE.BoxGeometry(0.11, s.y1 - s.y0, 0.07), 'satinChrome', sx * (hw - 0.04), (s.y0 + s.y1) / 2, s.zR - 0.02);
      // black quarter fenders over the duals
      const fender = new THREE.CylinderGeometry(R + 0.09, R + 0.09, 0.56, 14, 1, true, -Math.PI / 2 + 0.5, Math.PI - 1.0);
      add(fender, 'clad', sx * (hw - 0.3), R, ax, 0, 0, Math.PI / 2);
    }
    add(new THREE.BoxGeometry(W - 0.02, 0.16, 0.07), 'satinChrome', 0, s.y1 - 0.08, s.zR - 0.02);
    add(new THREE.BoxGeometry(W - 0.02, 0.1, 0.12), 'satinChrome', 0, s.y0 + 0.02, s.zR - 0.04);
    // box floor cross-sills under the body
    for (let z = s.zF - 0.3; z > s.zR + 0.2; z -= 0.45) add(new THREE.BoxGeometry(W - 0.1, 0.07, 0.06), 'under', 0, s.y0 - 0.04, z);
    // rear under-ride bumper + step
    add(new THREE.BoxGeometry(W * 0.9, 0.13, 0.11), 'satin', 0, 0.52, s.zR - 0.12);
    for (const x of [-0.5, 0.5]) add(new THREE.BoxGeometry(0.07, 0.4, 0.07), 'under', x, 0.72, s.zR - 0.08);
    add(rbox(0.6, 0.04, 0.22, 0.01, 0.004, 1), 'aluTread', 0, 0.62, s.zR - 0.14);
  }

  // rear lamp stacks (bezel + three lenses): indicator (top), tail/brake, reverse
  const lx = hw - 0.16;
  const ly = amb ? 0.98 : 1.38;
  for (const sx of [-1, 1]) {
    add(rbox(0.2, 0.5, 0.04, 0.02, 0.008, 1), 'satin', sx * lx, ly, s.zR - 0.02);
    const lens = rbox(0.17, 0.14, 0.03, 0.015, 0.008, 1);
    lamp(sx > 0 ? 'sigL' : 'sigR', lens.clone(), sx * lx, ly + 0.16, s.zR - 0.04);
    lamp('tail', lens.clone(), sx * lx, ly, s.zR - 0.04);
    lamp('rev', lens, sx * lx, ly - 0.16, s.zR - 0.04);
  }
  // clearance / ID lamps: amber at the front top corners, three red ID lamps centred at the rear top
  const mk = new THREE.BoxGeometry(0.1, 0.05, 0.035);
  const frontTopZ = amb ? s.zF + 0.02 : s.zF + 0.82;
  for (const sx of [-1, 1]) lamp('markA', mk.clone(), sx * (hw - 0.08), s.y1 - 0.06, frontTopZ);
  for (const x of [-0.22, 0, 0.22]) lamp('markR', mk.clone(), x, s.y1 - (amb ? 0.24 : 0.07), s.zR - 0.035);
  // side markers: amber front-low, red rear-low
  const sm = new THREE.BoxGeometry(0.03, 0.05, 0.1);
  for (const sx of [-1, 1]) {
    lamp('markA', sm.clone(), sx * (hw + 0.01), s.y0 + 0.2, s.zF - 0.25);
    lamp('markR', sm.clone(), sx * (hw + 0.01), s.y0 + 0.2, s.zR + 0.2);
  }
  if (amb) {
    // red warning lights: box front corners (+ white centre), rear upper corners, side upper corners
    const wl = rbox(0.32, 0.13, 0.05, 0.02, 0.01, 2);
    lamp('beaconA', wl.clone(), 0.82, s.y1 - 0.16, s.zF + 0.08);
    lamp('beaconB', wl.clone(), -0.82, s.y1 - 0.16, s.zF + 0.08);
    lamp('beaconW', rbox(0.44, 0.11, 0.05, 0.02, 0.01, 2), 0, s.y1 - 0.16, s.zF + 0.08);
    lamp('beaconA', wl.clone(), 0.86, s.y1 - 0.12, s.zR - 0.035, 0, Math.PI);
    lamp('beaconB', wl.clone(), -0.86, s.y1 - 0.12, s.zR - 0.035, 0, Math.PI);
    for (const sx of [-1, 1]) {
      const fn = sx > 0 ? 'beaconA' : 'beaconB';
      lamp(fn, wl.clone(), sx * (hw + 0.02), s.y1 - 0.16, s.zF - 0.3, 0, Math.PI / 2);
      lamp(fn, wl.clone(), sx * (hw + 0.02), s.y1 - 0.16, s.zR + 0.3, 0, Math.PI / 2);
      // mid-height intersection light ahead of the band
      lamp(fn, rbox(0.2, 0.1, 0.04, 0.02, 0.01, 1), sx * (hw + 0.02), 1.72, s.zF - 0.15, 0, Math.PI / 2);
    }
  }

  const lamps = new Map<LampSpot['fn'], THREE.BufferGeometry>();
  const fns = new Set(lampList.map((l) => l.fn));
  for (const fn of fns) lamps.set(fn, mergeGeometries(lampList.filter((l) => l.fn === fn).map((l) => l.geo), false)!);

  const rear = new THREE.PlaneGeometry(W - 0.06, s.y1 - s.y0 - 0.04);
  rear.rotateY(Math.PI);
  rear.translate(0, (s.y0 + s.y1) / 2, s.zR - 0.004);
  const rearPlate = new THREE.PlaneGeometry(0.305, 0.152);
  rearPlate.rotateY(Math.PI);
  if (amb) rearPlate.translate(0.7, 0.72, s.zR - 0.006);
  else rearPlate.translate(0, 0.72, s.zR - 0.06);
  if (!amb) {
    // plate bracket
    add(new THREE.BoxGeometry(0.34, 0.18, 0.02), 'satin', 0, 0.72, s.zR - 0.05);
  }

  const out: StaticKit = {
    box: profileBox(s, 0.05),
    rear,
    rearPlate,
    detail: mergeGeometries(det, false)!,
    lamps,
    side: sideLivery(kind, s),
    rearTex: rearLivery(kind, s),
  };
  staticCache.set(kind, out);
  return out;
}

/* ------------------------------------------------------------------ */
/* per-car kit                                                         */
/* ------------------------------------------------------------------ */

export interface HeavyKit {
  group: THREE.Group;
  /** Per-function lens materials (driven through `fan`). */
  lens: Partial<Record<LampSpot['fn'], THREE.MeshStandardMaterial>>;
}

/** Lens: dark tinted body colour by day, emissive when driven. */
export function lensMat(color: number, emissive: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.16, metalness: 0, emissive, emissiveIntensity: 0 });
}

/** Box body, lamps and running gear dressing for a cutaway-chassis vehicle. */
export function heavyKit(kind: HeavyKind, design: Design, plateMat: THREE.Material): HeavyKit {
  const st = buildStatic(kind, design);
  const group = new THREE.Group();
  const sidePaint = carPaint(0xf3f3f1, 'solid', null, st.side);
  const plain = carPaint(0xf0f0ed, 'solid', null);
  const box = new THREE.Mesh(st.box, [sidePaint, plain]);
  const rear = new THREE.Mesh(st.rear, carPaint(0xf3f3f1, 'solid', null, st.rearTex));
  const det = new THREE.Mesh(st.detail, detailMaterial());
  box.castShadow = det.castShadow = true;
  box.receiveShadow = rear.receiveShadow = det.receiveShadow = true;
  group.add(box, rear, det, new THREE.Mesh(st.rearPlate, plateMat));
  const lens: HeavyKit['lens'] = {
    tail: lensMat(0x5a0b0d, 0xff2414),
    sigL: lensMat(0x7a4208, 0xff8c1a),
    sigR: lensMat(0x7a4208, 0xff8c1a),
    rev: lensMat(0xb9bcbe, 0xfff4e6),
    markA: lensMat(0x7a4208, 0xff8c1a),
    markR: lensMat(0x5a0b0d, 0xff2414),
    beaconA: lensMat(0x5a0b0d, 0xff1a12),
    beaconB: lensMat(0x5a0b0d, 0xff1a12),
    beaconW: lensMat(0xc9ccce, 0xfff6ec),
  };
  for (const [fn, geo] of st.lamps) group.add(new THREE.Mesh(geo, lens[fn]));
  return { group, lens };
}

/**
 * A light channel that drives a base channel plus extra lens materials
 * (`k` scales the value, `cap` limits it — e.g. clearance lamps follow the
 * tail lamps but do not brighten under braking).
 */
export function fan(base: LightChannel | null, mats: Array<{ m: THREE.MeshStandardMaterial | undefined; k?: number; cap?: number }>): LightChannel {
  let v = 0;
  return {
    get emissiveIntensity(): number {
      return v;
    },
    set emissiveIntensity(nv: number) {
      v = nv;
      if (base) base.emissiveIntensity = nv;
      for (const t of mats) if (t.m) t.m.emissiveIntensity = Math.min(nv * (t.k ?? 1), t.cap ?? Infinity);
    },
  };
}
