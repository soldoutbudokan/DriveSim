/**
 * Large custom-bodied vehicles built from extruded side profiles (see
 * heavy.ts profileBox) rather than the passenger loft:
 *  - Ontario Type C school bus (Thomas Saf-T-Liner C2 / IC CE class,
 *    10.5 × 2.44 × 3.0 m): National School Bus chrome yellow, black rub
 *    rails, window band with split sash windows, SCHOOL BUS header boards,
 *    8-way red/amber warning lamps, driver-side stop arm, folding entrance
 *    door on the curb side, rear emergency door, dual rear wheels.
 *  - Toronto Fire Services pumper (Spartan custom cab + compartment body,
 *    10.2 × 2.55 × 3.3 m): red #B0141C with a white stripe, aluminium
 *    roll-up compartment doors, chrome front bumper, red/white light bar,
 *    ladders on the body roof.
 * Static geometry is cached per kind; lamps get per-car lens materials
 * driven through the CarLightMats channels.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas } from '../world/materials';
import { carPaint, detailMaterial, glassMaterial, type CellName } from './carMaterials';
import { cellGeo, placed } from './extras';
import { rbox } from './passenger';
import { archNotch, fan, lensMat, profileBox, type BoxSpec } from './heavy';
import { wheelGeometry } from './wheels';
import { CAR_DIMS, type BuiltCar, type CarLightMats } from './vehicleTypes';
import type { WheelSpec } from './designs';

export type CoachKind = 'schoolbus' | 'firetruck';

type LampFn = 'head' | 'tail' | 'sigL' | 'sigR' | 'rev' | 'markA' | 'beaconA' | 'beaconB' | 'beaconW';

/** Rounded corner arc (z, y) from angle a0 to a1 around (cz, cy). */
function arc(cz: number, cy: number, r: number, a0: number, a1: number, n = 6): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

interface Part {
  spec: BoxSpec;
  bevel: number;
  split: boolean;
  /** Side-face texture (null = plain paint) and the paint colour of the rest. */
  side: THREE.CanvasTexture | null;
  color: number;
}

interface CoachStatic {
  parts: Array<{ geo: THREE.BufferGeometry; side: THREE.CanvasTexture | null; color: number }>;
  /** Textured flat panels (front header, rear face, stop arm, cab doors…). */
  panels: Array<{ geo: THREE.BufferGeometry; tex: THREE.CanvasTexture; color: number }>;
  glass: THREE.BufferGeometry | null;
  detail: THREE.BufferGeometry;
  lamps: Map<LampFn, THREE.BufferGeometry>;
  plates: THREE.BufferGeometry;
  wheel: WheelSpec;
  /** [z, x, facing, front] per wheel. */
  wheels: Array<[number, number, number, boolean]>;
}

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Flat panel facing +z (front), −z (rear) or ±x, centred at (x, y, z). */
function panel(w: number, h: number, x: number, y: number, z: number, face: 'front' | 'rear' | 'left' | 'right', rx = 0): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  const ry = face === 'front' ? 0 : face === 'rear' ? Math.PI : face === 'left' ? Math.PI / 2 : -Math.PI / 2;
  return placed(g, x, y, z, rx, ry, 0);
}

class Kit {
  det: THREE.BufferGeometry[] = [];
  lampList: Array<{ fn: LampFn; geo: THREE.BufferGeometry }> = [];
  glass: THREE.BufferGeometry[] = [];
  plates: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, cell: CellName, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    this.det.push(cellGeo(placed(g, x, y, z, rx, ry, rz), cell));
  }
  lamp(fn: LampFn, g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const ng = placed(g.index ? g.toNonIndexed() : g, x, y, z, rx, ry, rz);
    for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal') ng.deleteAttribute(k);
    this.lampList.push({ fn, geo: ng });
  }
  /** Round lamp (lens + black bezel) facing +z / −z. */
  roundLamp(fn: LampFn, r: number, x: number, y: number, z: number, rear: boolean): void {
    const s = rear ? -1 : 1;
    this.add(new THREE.CylinderGeometry(r + 0.025, r + 0.025, 0.03, 16), 'satin', x, y, z + s * 0.012, Math.PI / 2);
    this.lamp(fn, new THREE.CylinderGeometry(r, r * 0.92, 0.03, 16), x, y, z + s * 0.03, Math.PI / 2);
  }
  plate(x: number, y: number, z: number, rear: boolean): void {
    const g = new THREE.PlaneGeometry(0.305, 0.152);
    if (rear) g.rotateY(Math.PI);
    g.translate(x, y, z);
    this.plates.push(g);
    this.add(new THREE.BoxGeometry(0.33, 0.17, 0.012), 'satin', x, y, z + (rear ? 0.008 : -0.008));
  }
  /** Black trim ring around a wheel-well notch on both sides. */
  archTrim(z: number, yc: number, r: number, hw: number): void {
    for (const sx of [-1, 1]) this.add(new THREE.RingGeometry(r, r + 0.06, 22, 1, 0.06, Math.PI - 0.12), 'clad', sx * (hw + 0.004), yc, z, 0, (sx * Math.PI) / 2);
  }
  /** West-coast mirror on a black arm off the body corner. */
  mirror(sx: number, x: number, y: number, z: number, len: number): void {
    this.add(new THREE.CylinderGeometry(0.018, 0.018, len, 8), 'satin', x + (sx * len) / 2, y + 0.25, z, 0, 0, Math.PI / 2);
    this.add(new THREE.CylinderGeometry(0.018, 0.018, len, 8), 'satin', x + (sx * len) / 2, y - 0.25, z, 0, 0, Math.PI / 2);
    this.add(rbox(0.07, 0.62, 0.24, 0.03, 0.01, 2), 'satin', x + sx * len, y, z);
    this.add(new THREE.PlaneGeometry(0.2, 0.56), 'mirror', x + sx * len, y, z - 0.123, 0, Math.PI);
  }
  lampMap(): Map<LampFn, THREE.BufferGeometry> {
    const out = new Map<LampFn, THREE.BufferGeometry>();
    for (const fn of new Set(this.lampList.map((l) => l.fn))) out.set(fn, mergeGeometries(this.lampList.filter((l) => l.fn === fn).map((l) => l.geo), false)!);
    return out;
  }
}

/* ------------------------------------------------------------------ */
/* school bus                                                          */
/* ------------------------------------------------------------------ */

const BUS_YELLOW = '#f2ad06';

function busSide(s: BoxSpec): THREE.CanvasTexture {
  const W = 2048;
  const H = 1024;
  const [c, g] = canvas(W, H);
  const L = s.zF - s.zR;
  for (const doorSide of [false, true]) {
    // +x (driver) side in the top half, front at the left; −x (curb) side in the bottom half, front at the right
    const oy = doorSide ? H / 2 : 0;
    const X = (z: number): number => (doorSide ? (z - s.zR) / L : (s.zF - z) / L) * W;
    const Y = (y: number): number => oy + (1 - (y - s.y0) / (s.y1 - s.y0)) * (H / 2);
    const rect = (z0: number, z1: number, y0: number, y1: number, style: string): void => {
      const a = X(z0);
      const b = X(z1);
      g.fillStyle = style;
      g.fillRect(Math.min(a, b), Y(y1), Math.abs(b - a), Y(y0) - Y(y1));
    };
    g.fillStyle = BUS_YELLOW;
    g.fillRect(0, oy, W, H / 2);
    // window band: black rubber surround, split-sash panes
    const wz0 = doorSide ? 2.78 : 3.42;
    const wz1 = -4.78;
    rect(wz0, wz1, 1.5, 2.46, '#121315');
    const pane = 0.78;
    const gap = 0.1;
    const n = Math.floor((wz0 - wz1 + gap) / (pane + gap));
    const used = n * pane + (n - 1) * gap;
    let z = wz0 - (wz0 - wz1 - used) / 2;
    for (let i = 0; i < n; i++) {
      rect(z, z - pane, 1.56, 2.4, '#1f2429');
      // upper sash (drops down): slightly lighter, with a frame line
      rect(z - 0.02, z - pane + 0.02, 2.06, 2.38, '#283037');
      rect(z, z - pane, 2.03, 2.06, '#0e0f10');
      z -= pane + gap;
    }
    if (doorSide) {
      // folding entrance door: two leaves of tall glass in black frames
      rect(3.66, 2.86, 0.6, 2.46, '#121315');
      for (const [a, b] of [
        [3.62, 3.28],
        [3.24, 2.9],
      ]) {
        rect(a, b, 1.3, 2.4, '#1f2429');
        rect(a, b, 0.66, 1.18, '#1f2429');
      }
    }
    // black rub rails (full length; interrupted by the entrance door)
    for (const [y0, y1] of [
      [0.56, 0.6],
      [0.96, 1.03],
      [1.3, 1.37],
    ]) {
      rect(s.zF, doorSide ? 2.86 : s.zF, y0, y1, '#141516');
      if (doorSide) rect(3.66, s.zF, y0, y1, '#141516');
      if (doorSide) rect(2.86, s.zR, y0, y1, '#141516');
      else rect(s.zF, s.zR, y0, y1, '#141516');
    }
    // operator name + fleet number
    g.fillStyle = '#141516';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${Math.round(H * 0.026)}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText('LAKESHORE  STUDENT  TRANSPORTATION', X(-0.6), Y(1.165));
    g.font = `800 ${Math.round(H * 0.034)}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText('1287', X(doorSide ? 2.3 : 2.95), Y(2.7));
    g.fillText('1287', X(-4.6), Y(0.8));
    // road film toward the bottom
    const gr = g.createLinearGradient(0, Y(1.0), 0, Y(s.y0));
    gr.addColorStop(0, 'rgba(90,80,60,0)');
    gr.addColorStop(1, 'rgba(90,80,60,0.16)');
    g.fillStyle = gr;
    g.fillRect(0, Y(1.0), W, Y(s.y0) - Y(1.0));
  }
  return tex(c);
}

/** Header board: black SCHOOL BUS on yellow. */
function busHeader(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 96);
  g.fillStyle = BUS_YELLOW;
  g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#121314';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 66px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  const w = g.measureText('SCHOOL BUS').width;
  g.save();
  g.translate(256, 52);
  g.scale(Math.min(1, 470 / w), 1);
  g.fillText('SCHOOL BUS', 0, 0);
  g.restore();
  return tex(c);
}

/** Rear face: emergency door, rear windows, rub rails, lettering. */
function busRear(Wd: number, y0: number, y1: number): THREE.CanvasTexture {
  const N = 512;
  const [c, g] = canvas(N, N);
  const X = (x: number): number => (0.5 - x / Wd) * N;
  const Y = (y: number): number => (1 - (y - y0) / (y1 - y0)) * N;
  const rect = (xa: number, xb: number, ya: number, yb: number, style: string): void => {
    g.fillStyle = style;
    g.fillRect(Math.min(X(xa), X(xb)), Y(yb), Math.abs(X(xb) - X(xa)), Y(ya) - Y(yb));
  };
  g.fillStyle = BUS_YELLOW;
  g.fillRect(0, 0, N, N);
  // rear side windows
  rect(1.1, 0.62, 1.62, 2.36, '#121315');
  rect(-0.62, -1.1, 1.62, 2.36, '#121315');
  rect(1.06, 0.66, 1.66, 2.32, '#1f2429');
  rect(-0.66, -1.06, 1.66, 2.32, '#1f2429');
  // emergency door (frame, two windows, handle) + label
  rect(0.5, -0.5, 0.66, 2.4, '#121315');
  rect(0.46, -0.46, 0.7, 2.36, BUS_YELLOW);
  rect(0.4, -0.4, 1.62, 2.3, '#1f2429');
  rect(0.4, -0.4, 1.04, 1.5, '#1f2429');
  rect(0.32, 0.12, 1.55, 1.58, '#2b2d30');
  g.fillStyle = '#b3141c';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${Math.round(N * 0.03)}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('EMERGENCY  DOOR', N / 2, Y(0.86));
  // rub rails
  for (const [a, b] of [
    [0.96, 1.03],
    [1.3, 1.37],
  ]) {
    rect(1.3, 0.5, a, b, '#141516');
    rect(-0.5, -1.3, a, b, '#141516');
  }
  g.fillStyle = '#141516';
  g.font = `800 ${Math.round(N * 0.045)}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('1287', X(0.85), Y(1.18));
  g.fillText('STOP', X(-0.85), Y(1.18));
  return tex(c);
}

/** Folded stop arm: red octagon, white border and STOP. */
function stopArm(): THREE.CanvasTexture {
  const N = 256;
  const [c, g] = canvas(N, N);
  g.clearRect(0, 0, N, N);
  const oct = (r: number, style: string): void => {
    g.fillStyle = style;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      g.lineTo(N / 2 + Math.cos(a) * r, N / 2 + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  };
  oct(N * 0.49, '#f2f2ef');
  oct(N * 0.44, '#b8121b');
  g.fillStyle = '#f4f4f1';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 ${Math.round(N * 0.3)}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('STOP', N / 2, N / 2 + 4);
  const t = tex(c);
  return t;
}

function buildBus(): CoachStatic {
  const zF = 3.75;
  const zR = -5.15;
  const y0 = 0.55;
  const y1 = 3.0;
  const W = 2.44;
  const hw = W / 2;
  const wheel: WheelSpec = { R: 0.5, w: 0.28, rim: 0.29, spokes: 10, style: 'steel' };
  const axF = 4.3;
  const axR = -1.9;
  const notchY = wheel.R + 0.05;
  const body: BoxSpec = {
    zF,
    zR,
    y0,
    y1,
    W,
    profile: [
      [zF, y0],
      ...archNotch(axR, notchY, 0.62, y0),
      [zR, y0],
      ...arc(zR + 0.28, y1 - 0.28, 0.28, Math.PI, Math.PI / 2),
      ...arc(zF - 0.36, y1 - 0.28, 0.28, Math.PI / 2, 0.08),
      [zF, 1.5],
    ],
  };
  // hood + fenders over the front wheels
  const hz0 = zF;
  const hz1 = 5.08;
  const hn = archNotch(axF, notchY, 0.6, 0.62).filter((p) => p[0] >= hz0);
  const hood: BoxSpec = {
    zF: hz1,
    zR: hz0,
    y0: 0.62,
    y1: 1.52,
    W: 2.22,
    profile: [
      [hz1, 0.62],
      ...hn,
      [hz0, 0.62 + Math.sqrt(0.36 - (hz0 - axF) ** 2) - 0.07],
      [hz0, 1.52],
      [4.4, 1.47],
      [4.92, 1.39],
      [5.05, 1.33],
      [hz1, 1.24],
    ],
  };
  const parts: Part[] = [
    { spec: body, bevel: 0.05, split: true, side: busSide(body), color: 0xf2ad06 },
    { spec: hood, bevel: 0.07, split: false, side: null, color: 0xf2ad06 },
  ];
  const k = new Kit();
  // windshield (two panes, raked like the front wall) + centre post
  const rake = Math.atan2(zF - (zF - 0.07), 1.2);
  const glass: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    glass.push(placed(new THREE.PlaneGeometry(1.08, 0.86), sx * 0.57, 1.96, zF - 0.005, -rake));
    // dark cab interior behind the glass (the body wall would show through)
    k.add(new THREE.PlaneGeometry(1.08, 0.86), 'cabin', sx * 0.57, 1.96, zF - 0.018, -rake);
  }
  k.add(new THREE.BoxGeometry(0.06, 0.9, 0.03), 'satin', 0, 1.96, zF - 0.01, -rake);
  k.add(new THREE.BoxGeometry(2.3, 0.05, 0.03), 'satin', 0, 1.51, zF + 0.012);
  // front + rear warning lamps on the header ends (red outboard, amber inboard)
  const header = { y: 2.56, z: zF - 0.065 };
  for (const sx of [-1, 1]) {
    k.roundLamp(sx > 0 ? 'beaconA' : 'beaconB', 0.085, sx * 1.0, header.y, header.z, false);
    k.roundLamp('markA', 0.075, sx * 0.76, header.y, header.z, false);
    k.roundLamp(sx > 0 ? 'beaconA' : 'beaconB', 0.085, sx * 1.0, header.y, zR, true);
    k.roundLamp('markA', 0.075, sx * 0.76, header.y, zR, true);
  }
  // grille, headlamps, amber signals, bumper, crossing arm, front plate
  k.add(rbox(1.0, 0.5, 0.04, 0.03, 0.01, 2), 'gloss', 0, 0.98, hz1 + 0.01);
  for (let i = 0; i < 6; i++) k.add(new THREE.BoxGeometry(0.94, 0.018, 0.02), 'satinChrome', 0, 0.78 + i * 0.08, hz1 + 0.035);
  for (const sx of [-1, 1]) {
    k.add(rbox(0.36, 0.2, 0.04, 0.03, 0.01, 2), 'satin', sx * 0.78, 1.02, hz1 + 0.01);
    k.lamp('head', rbox(0.3, 0.15, 0.03, 0.025, 0.01, 2), sx * 0.78, 1.02, hz1 + 0.03);
    k.lamp(sx > 0 ? 'sigL' : 'sigR', rbox(0.14, 0.09, 0.03, 0.02, 0.008, 1), sx * 0.98, 1.22, hz1 - 0.02);
  }
  k.add(rbox(2.44, 0.3, 0.17, 0.03, 0.01, 2), 'satin', 0, 0.62, 5.165);
  k.add(rbox(1.3, 0.05, 0.05, 0.02, 0.008, 1), 'yellowPaint', -0.35, 0.68, 5.27);
  k.plate(0.55, 0.62, 5.255, false);
  // mirrors: west-coast mirrors off the windshield corners, crossview mirrors on the fenders
  for (const sx of [-1, 1]) {
    k.mirror(sx, sx * hw, 2.0, zF - 0.15, 0.22);
    k.add(new THREE.CylinderGeometry(0.014, 0.014, 0.5, 6), 'satin', sx * 1.08, 1.7, 4.98);
    k.add(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 'mirror', sx * 1.08, 1.98, 5.0, -Math.PI / 2);
    k.add(new THREE.CircleGeometry(0.13, 16), 'satin', sx * 1.08, 1.98, 5.0);
  }
  // wheel-well trims, mud flaps, rear bumper, tail lamps, rear plate
  k.archTrim(axR, notchY, 0.62, hw);
  k.archTrim(axF, notchY, 0.6, 1.11);
  for (const sx of [-1, 1]) k.add(new THREE.BoxGeometry(0.55, 0.44, 0.012), 'rubber', sx * (hw - 0.3), 0.34, axR - 0.66);
  k.add(rbox(2.44, 0.3, 0.17, 0.03, 0.01, 2), 'satin', 0, 0.62, zR - 0.07);
  for (const sx of [-1, 1]) {
    k.roundLamp('tail', 0.09, sx * 0.98, 1.12, zR, true);
    k.roundLamp(sx > 0 ? 'sigL' : 'sigR', 0.09, sx * 0.98, 0.9, zR, true);
    k.roundLamp('rev', 0.06, sx * 0.72, 0.9, zR, true);
    k.roundLamp('tail', 0.06, sx * 1.12, 2.68, zR, true);
  }
  k.plate(0.62, 1.12, zR - 0.006, true);
  // stop arm folded against the driver side (its two red lamps flash with the 8-way reds)
  const armZ = 3.0;
  const armY = 1.78;
  k.add(new THREE.BoxGeometry(0.06, 0.1, 0.12), 'satin', hw + 0.03, armY, armZ + 0.33);
  k.lamp('beaconA', new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12), hw + 0.07, armY + 0.17, armZ, 0, 0, Math.PI / 2);
  k.lamp('beaconB', new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12), hw + 0.07, armY - 0.17, armZ, 0, 0, Math.PI / 2);
  // roof hatches
  for (const z of [1.4, -2.6]) k.add(rbox(0.6, 0.06, 0.6, 0.02, 0.01, 1), 'whitePlastic', 0, y1 + 0.03, z);
  // chassis under the skirt: frame rails, fuel tank, exhaust
  for (const x of [-0.45, 0.45]) k.add(new THREE.BoxGeometry(0.09, 0.24, 8.6), 'under', x, 0.62, -0.6);
  k.add(new THREE.BoxGeometry(0.7, 0.4, 0.8), 'under', -0.55, 0.52, 0.8);
  k.add(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 10), 'exhaust', -0.85, 0.42, zR + 0.25, Math.PI / 2);

  const panels = [
    { geo: panel(1.5, 0.26, 0, header.y, header.z + 0.004, 'front'), tex: busHeader(), color: 0xffffff },
    { geo: panel(1.5, 0.26, 0, header.y, zR - 0.004, 'rear'), tex: busHeader(), color: 0xffffff },
    { geo: panel(W - 0.08, 2.4 - y0, 0, (y0 + 2.4) / 2, zR - 0.003, 'rear'), tex: busRear(W - 0.08, y0, 2.4), color: 0xffffff },
    { geo: panel(0.46, 0.46, hw + 0.035, armY, armZ, 'left'), tex: stopArm(), color: 0xffffff },
  ];
  const wheels: CoachStatic['wheels'] = [];
  for (const sx of [-1, 1]) {
    wheels.push([axF, sx * 1.02, sx, true]);
    wheels.push([axR, sx * 1.0, sx, false]);
    wheels.push([axR, sx * (1.0 - wheel.w - 0.03), -sx, false]);
  }
  return finish(parts, panels, glass, k, wheel, wheels);
}

/* ------------------------------------------------------------------ */
/* fire pumper                                                         */
/* ------------------------------------------------------------------ */

const FIRE_RED = '#b0141c';

function fireSide(s: BoxSpec, cab: boolean): THREE.CanvasTexture {
  const W = 1024;
  const H = cab ? 512 : 1024;
  const [c, g] = canvas(W, H);
  const L = s.zF - s.zR;
  // cab: one layout on both sides; body: +x side in the top half (front at the
  // left), −x side in the bottom half (front at the right) — see profileBox split
  for (const lower of cab ? [false] : [false, true]) {
    const oy = lower ? H / 2 : 0;
    const hh = cab ? H : H / 2;
    const X = (dz: number): number => (lower ? 1 - dz / L : dz / L) * W; // dz from the front
    const Y = (y: number): number => oy + (1 - (y - s.y0) / (s.y1 - s.y0)) * hh;
    const rect = (a: number, b: number, ya: number, yb: number, style: string): void => {
      g.fillStyle = style;
      g.fillRect(Math.min(X(a), X(b)), Y(yb), Math.abs(X(b) - X(a)), Y(ya) - Y(yb));
    };
    g.fillStyle = FIRE_RED;
    g.fillRect(0, oy, W, hh);
    if (cab) {
      // front door + crew door with windows, TORONTO FIRE in gold, apparatus number
      rect(0.25, 1.2, 2.05, 2.95, '#16191c');
      rect(1.4, 2.35, 2.05, 2.95, '#16191c');
      g.strokeStyle = 'rgba(40,6,8,0.7)';
      g.lineWidth = 2;
      g.strokeRect(X(0.2), Y(3.0), X(1.25) - X(0.2), Y(0.75) - Y(3.0));
      g.strokeRect(X(1.35), Y(3.0), X(2.4) - X(1.35), Y(0.75) - Y(3.0));
      g.fillStyle = '#d9b14a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 ${Math.round(hh * 0.05)}px "Helvetica Neue", Arial, sans-serif`;
      g.fillText('TORONTO', X(0.72), Y(1.72));
      g.fillText('FIRE', X(0.72), Y(1.58));
      g.font = `800 ${Math.round(hh * 0.07)}px "Helvetica Neue", Arial, sans-serif`;
      g.fillText('P 333', X(1.88), Y(1.65));
    } else {
      // pump panel (gauges + valves) right behind the cab
      rect(0.1, 1.3, 0.9, 2.55, '#c6c9cc');
      for (let i = 0; i < 5; i++) {
        for (let j = 0; j < 3; j++) {
          g.fillStyle = j === 0 ? '#f4f4f0' : '#3b3e42';
          g.beginPath();
          g.arc(X(0.25 + i * 0.22), Y(2.25 - j * 0.42), j === 0 ? 9 : 7, 0, Math.PI * 2);
          g.fill();
        }
      }
      // aluminium roll-up compartment doors with ribs (the one over the wheel starts above the arch)
      const comps: Array<[number, number, number, number]> = [
        [1.4, 3.5, 0.7, 2.55],
        [3.6, 5.0, 1.36, 2.55],
        [5.1, 6.1, 0.7, 2.55],
        [6.2, 7.15, 0.7, 2.55],
      ];
      for (const [a, b, ya, yb] of comps) {
        rect(a, b, ya, yb, '#a9adb1');
        for (let y = ya + 0.05; y < yb; y += 0.045) rect(a, b, y, y + 0.006, 'rgba(60,62,66,0.5)');
        rect((a + b) / 2 - 0.08, (a + b) / 2 + 0.08, ya + 0.06, ya + 0.09, '#4a4d52');
      }
    }
    // white reflective stripe
    rect(0, L, 1.14, 1.28, '#f2f2ee');
  }
  return tex(c);
}

function fireRear(Wd: number, y0: number, y1: number): THREE.CanvasTexture {
  const N = 512;
  const [c, g] = canvas(N, N);
  const Y = (y: number): number => (1 - (y - y0) / (y1 - y0)) * N;
  g.fillStyle = FIRE_RED;
  g.fillRect(0, 0, N, N);
  // rear compartment door (aluminium) and hose bed opening
  g.fillStyle = '#a9adb1';
  g.fillRect(N * 0.3, Y(2.2), N * 0.4, Y(0.95) - Y(2.2));
  g.fillStyle = '#1c1e21';
  g.fillRect(N * 0.06, Y(2.75), N * 0.88, Y(2.35) - Y(2.75));
  // red / yellow chevrons on the lower panel
  g.save();
  g.beginPath();
  g.rect(0, Y(0.95), N, Y(0.55) - Y(0.95));
  g.clip();
  const step = N * 0.06;
  for (let i = -12; i < 12; i++) {
    for (const side of [-1, 1]) {
      g.fillStyle = i % 2 ? '#f2c200' : '#d01f26';
      g.beginPath();
      const x0 = N / 2 + side * i * step;
      g.moveTo(x0, Y(0.95));
      g.lineTo(x0 + side * step, Y(0.95));
      g.lineTo(x0 + side * step + side * N * 0.12, Y(0.55));
      g.lineTo(x0 + side * N * 0.12, Y(0.55));
      g.closePath();
      g.fill();
    }
  }
  g.restore();
  void Wd;
  return tex(c);
}

function buildFire(): CoachStatic {
  const W = 2.5;
  const hw = W / 2;
  const wheel: WheelSpec = { R: 0.53, w: 0.31, rim: 0.29, spokes: 10, style: 'steel' };
  const axF = 3.55;
  const axR = -2.05;
  const notchY = wheel.R + 0.06;
  // custom cab: flat face, big windshield, raised roof
  const cab: BoxSpec = {
    zF: 4.95,
    zR: 2.3,
    y0: 0.6,
    y1: 3.2,
    W,
    profile: [
      [4.95, 0.6],
      ...archNotch(axF, notchY, 0.66, 0.6),
      [2.3, 0.6],
      [2.3, 3.2],
      ...arc(4.75, 3.0, 0.2, Math.PI / 2, 0.15),
      [4.95, 2.0],
      [4.97, 1.0],
    ],
  };
  const body: BoxSpec = {
    zF: 2.26,
    zR: -5.0,
    y0: 0.6,
    y1: 2.65,
    W,
    profile: [[2.26, 0.6], ...archNotch(axR, notchY, 0.68, 0.6), [-5.0, 0.6], [-5.0, 2.65], [2.26, 2.65]],
  };
  const parts: Part[] = [
    { spec: cab, bevel: 0.06, split: false, side: fireSide(cab, true), color: 0xb0141c },
    { spec: body, bevel: 0.04, split: true, side: fireSide(body, false), color: 0xb0141c },
  ];
  const k = new Kit();
  const glass: THREE.BufferGeometry[] = [];
  // windshield (two panes) + side cab windows are painted dark in the door texture
  for (const sx of [-1, 1]) {
    glass.push(placed(new THREE.PlaneGeometry(1.12, 0.9), sx * 0.6, 2.45, 4.978));
    k.add(new THREE.PlaneGeometry(1.12, 0.9), 'cabin', sx * 0.6, 2.45, 4.963);
  }
  k.add(new THREE.BoxGeometry(0.07, 0.95, 0.03), 'satin', 0, 2.45, 4.97);
  // chrome grille, quad headlamps, signals, chrome bumper extension
  k.add(rbox(1.3, 0.62, 0.04, 0.02, 0.01, 1), 'chrome', 0, 1.42, 4.97);
  for (let i = 0; i < 8; i++) k.add(new THREE.BoxGeometry(1.2, 0.03, 0.02), 'gloss', 0, 1.18 + i * 0.07, 4.995);
  for (const sx of [-1, 1]) {
    k.add(rbox(0.5, 0.2, 0.04, 0.02, 0.01, 1), 'chrome', sx * 0.95, 1.16, 4.97);
    k.lamp('head', rbox(0.2, 0.14, 0.03, 0.02, 0.008, 1), sx * 0.84, 1.16, 4.99);
    k.lamp('head', rbox(0.2, 0.14, 0.03, 0.02, 0.008, 1), sx * 1.06, 1.16, 4.99);
    k.lamp(sx > 0 ? 'sigL' : 'sigR', rbox(0.18, 0.1, 0.03, 0.02, 0.008, 1), sx * 0.95, 1.4, 4.99);
    // warning lights in the grille surround (red / white)
    k.lamp(sx > 0 ? 'beaconA' : 'beaconB', rbox(0.18, 0.08, 0.03, 0.02, 0.008, 1), sx * 0.95, 0.95, 4.99);
  }
  k.add(rbox(2.5, 0.32, 0.4, 0.03, 0.01, 2), 'chrome', 0, 0.72, 5.15);
  k.add(rbox(1.6, 0.06, 0.34, 0.02, 0.008, 1), 'gloss', 0, 0.9, 5.15);
  k.plate(0.75, 0.72, 5.352, false);
  // roof light bar (red outboard, white centre) + siren speaker
  k.add(rbox(2.0, 0.05, 0.36, 0.02, 0.01, 1), 'gloss', 0, 3.225, 4.3);
  for (const sx of [-1, 1]) k.lamp(sx > 0 ? 'beaconA' : 'beaconB', rbox(0.8, 0.12, 0.32, 0.03, 0.01, 2), sx * 0.55, 3.3, 4.3);
  k.lamp('beaconW', rbox(0.28, 0.12, 0.32, 0.03, 0.01, 2), 0, 3.3, 4.3);
  // mirrors, grab rails by the cab doors
  for (const sx of [-1, 1]) {
    k.mirror(sx, sx * hw, 2.3, 4.6, 0.26);
    k.add(new THREE.CylinderGeometry(0.016, 0.016, 1.0, 8), 'chrome', sx * (hw + 0.04), 1.75, 3.3);
  }
  // body top: ladders on a rack, hose bed rails, rear warning lights, tail lamps
  for (const sx of [-1, 1]) k.add(new THREE.BoxGeometry(0.05, 0.08, 6.4), 'satinChrome', sx * 0.55, 2.86, -1.5);
  for (let z = 1.6; z > -4.7; z -= 0.32) k.add(new THREE.CylinderGeometry(0.014, 0.014, 1.1, 6), 'satinChrome', 0, 2.86, z, 0, 0, Math.PI / 2);
  for (const z of [1.2, -1.5, -4.2]) for (const sx of [-1, 1]) k.add(new THREE.BoxGeometry(0.06, 0.2, 0.06), 'satin', sx * 0.55, 2.74, z);
  for (const sx of [-1, 1]) {
    k.add(new THREE.BoxGeometry(0.05, 0.08, 7.0), 'satinChrome', sx * (hw - 0.04), 2.7, -1.35);
    k.lamp(sx > 0 ? 'beaconA' : 'beaconB', rbox(0.22, 0.2, 0.05, 0.02, 0.01, 1), sx * 1.0, 2.45, -5.035);
    k.lamp(sx > 0 ? 'beaconA' : 'beaconB', rbox(0.05, 0.2, 0.24, 0.02, 0.01, 1), sx * (hw + 0.02), 2.45, -4.6);
    k.lamp(sx > 0 ? 'beaconA' : 'beaconB', rbox(0.05, 0.16, 0.22, 0.02, 0.01, 1), sx * (hw + 0.02), 1.9, 2.0);
    k.roundLamp('tail', 0.085, sx * 1.0, 1.12, -5.0, true);
    k.roundLamp(sx > 0 ? 'sigL' : 'sigR', 0.085, sx * 1.0, 1.34, -5.0, true);
    k.roundLamp('rev', 0.06, sx * 0.78, 1.12, -5.0, true);
  }
  k.archTrim(axF, notchY, 0.66, hw);
  k.archTrim(axR, notchY, 0.68, hw);
  // rear step + tailboard
  k.add(rbox(2.4, 0.12, 0.42, 0.02, 0.008, 1), 'aluTread', 0, 0.56, -5.2);
  k.plate(-0.75, 0.86, -5.006, true);
  // chassis
  for (const x of [-0.46, 0.46]) k.add(new THREE.BoxGeometry(0.1, 0.28, 9.0), 'under', x, 0.7, -0.2);
  const panels = [{ geo: panel(W - 0.06, 2.05 - 0.04, 0, 0.6 + 1.025, -5.003, 'rear'), tex: fireRear(W, 0.6, 2.65), color: 0xffffff }];
  const wheels: CoachStatic['wheels'] = [];
  for (const sx of [-1, 1]) {
    wheels.push([axF, sx * 1.04, sx, true]);
    wheels.push([axR, sx * 1.02, sx, false]);
    wheels.push([axR, sx * (1.02 - wheel.w - 0.03), -sx, false]);
  }
  return finish(parts, panels, glass, k, wheel, wheels);
}

function finish(
  parts: Part[],
  panels: CoachStatic['panels'],
  glass: THREE.BufferGeometry[],
  k: Kit,
  wheel: WheelSpec,
  wheels: CoachStatic['wheels'],
): CoachStatic {
  return {
    parts: parts.map((p) => ({ geo: profileBox(p.spec, p.bevel, p.split), side: p.side, color: p.color })),
    panels,
    glass: glass.length ? mergeGeometries(glass, false) : null,
    detail: mergeGeometries(k.det, false)!,
    lamps: k.lampMap(),
    plates: mergeGeometries(k.plates, false)!,
    wheel,
    wheels,
  };
}

const cache = new Map<CoachKind, CoachStatic>();

/** Build a school bus or fire pumper (faces +z, wheels on y = 0). */
export function buildCoach(kind: CoachKind, plateMat: THREE.Material): BuiltCar {
  let st = cache.get(kind);
  if (!st) {
    st = kind === 'schoolbus' ? buildBus() : buildFire();
    cache.set(kind, st);
  }
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);
  const det = detailMaterial();
  for (const p of st.parts) {
    const rest = carPaint(p.color, 'solid', null);
    const sideMat = p.side ? carPaint(0xffffff, 'solid', null, p.side) : rest;
    const m = new THREE.Mesh(p.geo, [sideMat, rest]);
    m.castShadow = m.receiveShadow = true;
    chassis.add(m);
  }
  for (const p of st.panels) {
    const m = new THREE.Mesh(p.geo, carPaint(p.color, 'solid', null, p.tex));
    m.receiveShadow = true;
    chassis.add(m);
  }
  if (st.glass) {
    const g = new THREE.Mesh(st.glass, glassMaterial());
    g.renderOrder = 2;
    chassis.add(g);
  }
  const d = new THREE.Mesh(st.detail, det);
  d.castShadow = d.receiveShadow = true;
  chassis.add(d, new THREE.Mesh(st.plates, plateMat));
  const lens: Partial<Record<LampFn, THREE.MeshStandardMaterial>> = {
    head: lensMat(0xc3c6c9, 0xfff3e2),
    tail: lensMat(0x5a0b0d, 0xff2414),
    sigL: lensMat(0x7a4208, 0xff8c1a),
    sigR: lensMat(0x7a4208, 0xff8c1a),
    rev: lensMat(0xb9bcbe, 0xfff4e6),
    markA: lensMat(0x7a4208, 0xff8c1a),
    beaconA: lensMat(0x5a0b0d, 0xff1a12),
    beaconB: lensMat(0x5a0b0d, 0xff1a12),
    beaconW: lensMat(0xc9ccce, 0xfff6ec),
  };
  for (const [fn, geo] of st.lamps) chassis.add(new THREE.Mesh(geo, lens[fn]));

  // wheels (steer pivots for the front axle, back-to-back duals at the rear)
  const wheels: THREE.Object3D[] = [];
  const frontWheels: THREE.Object3D[] = [];
  for (const [z, x, facing, front] of st.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(x, st.wheel.R, z);
    pivot.scale.x = facing;
    const spin = new THREE.LOD();
    for (const [res, dist] of [
      ['lod0', 0],
      ['lod1', 30],
    ] as const) {
      const m = new THREE.Mesh(wheelGeometry(st.wheel, res, 'steel').wheel, det);
      m.castShadow = true;
      spin.addLevel(m, dist);
    }
    pivot.add(spin);
    root.add(pivot);
    wheels.push(spin);
    if (front) frontWheels.push(pivot);
  }

  const lights: CarLightMats = {
    head: fan(null, [{ m: lens.head }]),
    tail: fan(null, [{ m: lens.tail }, { m: lens.markA, k: 1.2, cap: 1.5 }]),
    signalL: fan(null, [{ m: lens.sigL }]),
    signalR: fan(null, [{ m: lens.sigR }]),
    reverse: fan(null, [{ m: lens.rev }]),
    beaconA: fan(null, [{ m: lens.beaconA }]),
    beaconB: fan(null, [{ m: lens.beaconB }, { m: lens.beaconW, k: 0.7 }]),
  };
  return { root, chassis, wheels, frontWheels, lights, dims: CAR_DIMS[kind], kind };
}
