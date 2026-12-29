/**
 * Fleet liveries painted into the paint UV atlas (colour blocks, same
 * layout as the panel-gap atlas — see ATLAS in shell.ts) plus a decal
 * texture for lettering that must read correctly on both sides (see
 * Dressing.decals). Colours from the Toronto research notes:
 *  - Beck Taxi: Omaha orange body, green roof and pillars, BECK on the
 *    front doors, TAXI + City licence number on the rear doors.
 *  - Toronto Paramedic Services: white, wide blue band with a red pinstripe
 *    below it (the box module continues it, see heavy.ts).
 *  - Toronto Police (2017 scheme): charcoal front and rear ends, white
 *    doors and roof, very large dark POLICE lettering across the doors.
 */

import * as THREE from 'three';
import { canvas } from '../world/materials';
import type { Design } from './designs';

const GW = 2048;
const GH = 1024;

export type LiveryKind = 'taxi' | 'police' | 'ambulance';

interface Painter {
  g: CanvasRenderingContext2D;
  side: (z: number, y: number) => [number, number];
  top: (z: number, x: number) => [number, number];
  /** Fill a side-view rectangle (z0..z1, y0..y1). */
  sideRect: (z0: number, z1: number, y0: number, y1: number, style: string) => void;
  topRect: (z0: number, z1: number, x0: number, x1: number, style: string) => void;
}

function painter(design: Design, g: CanvasRenderingContext2D): Painter {
  const { L, W, H } = design.shell;
  const side = (z: number, y: number): [number, number] => [((z + L / 2) / L) * GW, (1 - (0.55 + 0.45 * Math.min(1, Math.max(0, y / H)))) * GH];
  const top = (z: number, x: number): [number, number] => [((z + L / 2) / L) * GW, (1 - 0.25 * Math.min(1, x / (W / 2))) * GH];
  return {
    g,
    side,
    top,
    sideRect(z0, z1, y0, y1, style) {
      const [a, b] = side(z0, y1);
      const [c, d] = side(z1, y0);
      g.fillStyle = style;
      g.fillRect(a, b, c - a, d - b);
    },
    topRect(z0, z1, x0, x1, style) {
      const [a, b] = top(z0, x1);
      const [c, d] = top(z1, x0);
      g.fillStyle = style;
      g.fillRect(a, b, c - a, d - b);
    },
  };
}

const cache = new Map<string, { map: THREE.CanvasTexture; decal: THREE.CanvasTexture }>();

/** Toronto Paramedic Services side band and pinstripe heights (m above ground), shared with the box module. */
export const AMB_BAND: [number, number] = [1.06, 1.3];
export const AMB_PIN: [number, number] = [0.98, 1.02];

/** Livery colour map + lettering decal texture (cached per design). */
export function livery(kind: LiveryKind, design: Design): { map: THREE.CanvasTexture; decal: THREE.CanvasTexture } {
  const key = `${kind}|${design.name}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(GW, GH);
  const [dc, dg] = canvas(1024, 512);
  dg.clearRect(0, 0, 1024, 512);
  const p = painter(design, g);
  const s = design.shell;
  const zF = s.L / 2;
  const zR = -s.L / 2;
  if (kind === 'taxi') {
    const orange = '#ee6a1f';
    const green = '#3d7a3a';
    g.fillStyle = orange;
    g.fillRect(0, 0, GW, GH);
    // green greenhouse: pillars / window frames above the belt, and the roof
    const beltMax = Math.max(s.belt.at(s.dlo[0]), s.belt.at(s.dlo[1]));
    p.sideRect(s.dlo[0] - 0.4, s.dlo[1] + 0.05, beltMax + 0.03, s.H + 0.1, green);
    p.topRect(s.backlight[1] - 0.05, s.windshield[0] + 0.06, 0, s.W, green);
    // lettering: "Beck" (front doors), "TAXI" + licence (rear doors)
    dg.textAlign = 'center';
    dg.textBaseline = 'middle';
    dg.fillStyle = '#2f6a2e';
    dg.font = 'italic 800 150px "Helvetica Neue", Arial, sans-serif';
    dg.fillText('Beck', 512, 128);
    dg.font = '800 120px "Helvetica Neue", Arial, sans-serif';
    dg.fillText('TAXI', 512, 330);
    dg.font = '700 54px "Helvetica Neue", Arial, sans-serif';
    dg.fillText('TORONTO  T 2417', 512, 450);
  } else if (kind === 'ambulance') {
    // white cab carrying the patient module's blue band and red pinstripe (heavy.ts paints the box)
    g.fillStyle = '#f3f3f1';
    g.fillRect(0, 0, GW, GH);
    p.sideRect(zR, zF, AMB_BAND[0], AMB_BAND[1], '#1f4f9e');
    p.sideRect(zR, zF, AMB_PIN[0], AMB_PIN[1], '#c41e2a');
  } else {
    const charcoal = '#3a3d41';
    const white = '#f6f6f4';
    g.fillStyle = charcoal;
    g.fillRect(0, 0, GW, GH);
    const ax = design.dress.axles;
    const archR = s.arches[1]?.r ?? 0.4;
    // white doors (front door leading edge → rear door trailing edge), up through the window frames
    p.sideRect(ax[1] + archR + 0.06, s.dlo[1] - 0.015, 0, s.H + 0.1, white);
    // white roof
    p.topRect(s.backlight[1] - 0.02, s.windshield[0] + 0.02, 0, s.W, white);
    // POLICE across both doors, TORONTO above it on the front door
    dg.textAlign = 'center';
    dg.textBaseline = 'middle';
    dg.fillStyle = '#17191c';
    dg.font = '900 230px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    const w = dg.measureText('POLICE').width;
    dg.save();
    dg.translate(512, 300);
    dg.scale(Math.min(1, 980 / w), 1);
    dg.fillText('POLICE', 0, 0);
    dg.restore();
    dg.font = '800 70px "Helvetica Neue", Arial, sans-serif';
    dg.fillStyle = '#1d3f7a';
    dg.fillText('TORONTO', 512, 90);
  }
  void zF;
  void zR;
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const decal = new THREE.CanvasTexture(dc);
  decal.colorSpace = THREE.SRGBColorSpace;
  decal.anisotropy = 8;
  const out = { map, decal };
  cache.set(key, out);
  return out;
}
