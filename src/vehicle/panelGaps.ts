/**
 * Panel-gap atlas painter. Each design lists its shut lines (door cuts,
 * bumper/fender seams, hood and deck-lid edges) as polylines in the four
 * projections of the shell's paint UV layout (see ATLAS in shell.ts); they
 * are painted as a dark 4 mm groove with a soft rolled-edge shadow on
 * either side. White elsewhere: the map multiplies the paint colour and
 * the clear coat, so the grooves are dark and don't reflect.
 */

import * as THREE from 'three';
import { canvas } from '../world/materials';
import type { Design } from './designs';

export interface GapLines {
  /** Side view polylines in (z, y). */
  side: Array<Array<[number, number]>>;
  /** Top view polylines in (z, x) (x ≥ 0 half). */
  top: Array<Array<[number, number]>>;
  /** Front / rear view polylines in (x, y) (x ≥ 0 half). */
  front: Array<Array<[number, number]>>;
  rear: Array<Array<[number, number]>>;
}

const GW = 2048;
const GH = 1024;
const cache = new Map<string, THREE.CanvasTexture>();

/** Paint (cached) the panel-gap atlas of a design (null if it lists none). */
export function gapTexture(design: Design): THREE.CanvasTexture | null {
  const lines = design.dress.gaps;
  if (!lines) return null;
  const hit = cache.get(design.name);
  if (hit) return hit;
  const { L, W, H } = design.shell;
  const [c, g] = canvas(GW, GH);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, GW, GH);
  // pixel mappers per region (canvas y grows downward, texture v upward)
  const side = (z: number, y: number): [number, number] => [((z + L / 2) / L) * GW, (1 - (0.55 + 0.45 * (y / H))) * GH];
  const top = (z: number, x: number): [number, number] => [((z + L / 2) / L) * GW, (1 - 0.25 * (x / (W / 2))) * GH];
  const front = (x: number, y: number): [number, number] => [0.48 * (x / (W / 2)) * GW, (1 - (0.27 + 0.26 * (y / H))) * GH];
  const rear = (x: number, y: number): [number, number] => [(0.52 + 0.48 * (x / (W / 2))) * GW, (1 - (0.27 + 0.26 * (y / H))) * GH];
  const stroke = (pts: Array<[number, number]>, map: (a: number, b: number) => [number, number], mmPx: number): void => {
    g.beginPath();
    pts.forEach(([a, b], i) => {
      const [x, y] = map(a, b);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // rolled-edge shading either side of the groove
    g.strokeStyle = 'rgba(40,40,40,0.22)';
    g.lineWidth = 9 * mmPx;
    g.stroke();
    g.strokeStyle = 'rgba(30,30,30,0.5)';
    g.lineWidth = 5.5 * mmPx;
    g.stroke();
    g.strokeStyle = 'rgb(16,16,16)';
    g.lineWidth = Math.max(1.2, 3.2 * mmPx);
    g.stroke();
  };
  // px per mm in each region (horizontal scale; vertical is similar)
  const sideMm = GW / (L * 1000);
  const topMm = GW / (L * 1000);
  const endMm = (0.48 * GW) / ((W / 2) * 1000);
  for (const p of lines.side) stroke(p, side, sideMm);
  for (const p of lines.top) stroke(p, top, topMm);
  for (const p of lines.front) stroke(p, front, endMm * 0.6);
  for (const p of lines.rear) stroke(p, rear, endMm * 0.6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(design.name, t);
  return t;
}

/** Arc polyline helper (centre, radius, angles in radians measured from +z toward +y). */
export function arcPts(cz: number, cy: number, r: number, a0: number, a1: number, n = 12): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}
