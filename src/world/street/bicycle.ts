/**
 * Parked bicycles for the post-and-ring stands and the Bike Share docks,
 * built as cheap geometry (~600–900 triangles): rubber tyres + alloy rims
 * (tori), alpha-tested spoke discs (alphaToCoverage, so no hard alpha-card
 * fringe), tube frames along real geometry (700c diamond commuter, or the
 * heavy step-through PBSC "Iconic" share bike with fenders, chain guard and
 * front carrier), bar, saddle, crank and kickstand-free lean.
 *
 * Local frame: bike on the ground plane, wheels in the YZ plane, front wheel
 * toward +Z, origin at the ground under the bottom bracket.
 */

import * as THREE from 'three';
import { Parts, addRod, ring, tube } from './shapes';

export type BikeStyle = 'diamond' | 'mixte' | 'share';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

function wheel(p: Parts, z: number, R: number, tyre: number): void {
  // tyre (torus in the YZ plane) + rim + hub + spoke disc
  p.add('rubber', ring(R - tyre, tyre, 6, 28), 0, R, z, Math.PI / 2);
  p.add('chrome', ring(R - tyre * 2.1, tyre * 0.45, 4, 28), 0, R, z, Math.PI / 2);
  p.add('steelDark', new THREE.CylinderGeometry(0.018, 0.018, 0.1, 8), 0, R, z, 0, 0, Math.PI / 2);
  const disc = new THREE.CircleGeometry(R - tyre * 2.2, 24);
  p.add('spokes', disc, 0, R, z, Math.PI / 2);
}

/**
 * One parked bike. `frameKey` is the frame material (bikeBlack, bikeOrange,
 * …); share bikes take an accent key for the fenders/carrier panel.
 */
export function bicycle(p: Parts, style: BikeStyle, frameKey: string, accentKey = 'bikeBlack'): void {
  const share = style === 'share';
  const R = share ? 0.33 : 0.34; // 26" share bike vs 700c
  const tyre = share ? 0.026 : 0.017;
  const wb = share ? 1.12 : 1.04; // wheelbase
  const zr = -wb * 0.42;
  const zf = wb * 0.58;
  wheel(p, zr, R, tyre);
  wheel(p, zf, R, tyre);
  const bb = V(0, 0.29, 0);
  const rear = V(0, R, zr);
  const front = V(0, R, zf);
  const seatTop = V(0, share ? 0.86 : 0.82, -0.16);
  const headTop = V(0, share ? 0.92 : 0.84, zf - 0.17);
  const headBot = V(0, share ? 0.7 : 0.7, zf - 0.12);
  const rF = share ? 0.02 : 0.016;
  if (style === 'diamond') {
    addRod(p, frameKey, bb, seatTop, rF);
    addRod(p, frameKey, seatTop, headTop, rF * 0.9);
    addRod(p, frameKey, bb, headBot, rF * 1.1);
  } else {
    // step-through: one big curved down tube + seat tube
    addRod(p, frameKey, bb, seatTop, rF);
    p.add(frameKey, tube([headTop, V(0, 0.62, zf - 0.32), V(0, 0.36, 0.2), bb], rF * 1.3, 6, 5));
  }
  addRod(p, frameKey, headBot, headTop, rF * 1.2);
  // stays
  for (const dx of [-0.05, 0.05]) {
    addRod(p, frameKey, V(dx * 0.6, bb.y, bb.z), V(dx, rear.y, rear.z), rF * 0.6);
    addRod(p, frameKey, V(dx * 0.5, seatTop.y - 0.03, seatTop.z), V(dx, rear.y, rear.z), rF * 0.55);
    // fork blades
    addRod(p, frameKey, V(dx * 0.6, headBot.y, headBot.z), V(dx, front.y, front.z + 0.03), rF * 0.65);
  }
  // seat post + saddle
  addRod(p, 'chrome', seatTop, V(0, seatTop.y + 0.12, seatTop.z - 0.04), 0.012);
  p.add('saddle', new THREE.BoxGeometry(0.13, 0.05, 0.26), 0, seatTop.y + 0.15, seatTop.z - 0.06);
  // stem + bars (riser for share / flat for commuter)
  const stemTop = V(0, headTop.y + 0.08, headTop.z - (share ? 0.06 : -0.04));
  addRod(p, 'chrome', headTop, stemTop, 0.013);
  const barW = share ? 0.29 : 0.3;
  p.add('chrome', tube([V(-barW, stemTop.y + (share ? 0.04 : 0), stemTop.z - (share ? 0.14 : 0.02)), V(-0.1, stemTop.y, stemTop.z), V(0.1, stemTop.y, stemTop.z), V(barW, stemTop.y + (share ? 0.04 : 0), stemTop.z - (share ? 0.14 : 0.02))], 0.011, 5, 3));
  for (const sx of [-1, 1]) p.add('rubber', new THREE.CylinderGeometry(0.016, 0.016, 0.11, 6), sx * (barW - 0.05), stemTop.y + (share ? 0.035 : 0), stemTop.z - (share ? 0.12 : 0.02), 0, 0, Math.PI / 2);
  // crank, chainring, pedals
  p.add('steelDark', new THREE.CylinderGeometry(0.09, 0.09, 0.008, 18), 0.055, bb.y, bb.z, 0, 0, Math.PI / 2);
  addRod(p, 'steelDark', V(0.065, bb.y, bb.z), V(0.07, bb.y - 0.16, bb.z + 0.04), 0.009);
  addRod(p, 'steelDark', V(-0.065, bb.y, bb.z), V(-0.07, bb.y + 0.16, bb.z - 0.04), 0.009);
  p.add('rubber', new THREE.BoxGeometry(0.09, 0.02, 0.06), 0.11, bb.y - 0.16, bb.z + 0.04);
  p.add('rubber', new THREE.BoxGeometry(0.09, 0.02, 0.06), -0.11, bb.y + 0.16, bb.z - 0.04);
  if (share) {
    // full fenders (arc tubes), chain guard, front carrier with a branded panel
    // angles measured in the wheel plane from +Z (front) toward +Y (up)
    for (const [zc, a0, a1] of [[zr, 0.35, 1.1], [zf, -0.05, 0.75]] as Array<[number, number, number]>) {
      const pts: THREE.Vector3[] = [];
      const rf = R + 0.03;
      for (let k = 0; k <= 8; k++) {
        const a = (a0 + ((a1 - a0) * k) / 8) * Math.PI;
        pts.push(V(0, R + Math.sin(a) * rf, zc + Math.cos(a) * rf));
      }
      p.add(accentKey, tube(pts, 0.028, 6, 2));
    }
    p.add(accentKey, new THREE.BoxGeometry(0.02, 0.09, 0.5), 0.07, bb.y + 0.02, (bb.z + zr) / 2);
    // front carrier (tray + side panel) mounted on the head tube
    p.add('steelDark', new THREE.BoxGeometry(0.34, 0.02, 0.32), 0, headTop.y - 0.02, headTop.z + 0.22);
    p.add(accentKey, new THREE.BoxGeometry(0.33, 0.14, 0.02), 0, headTop.y + 0.05, headTop.z + 0.38);
    addRod(p, 'steelDark', V(0, headTop.y - 0.03, headTop.z + 0.36), V(0, front.y + 0.03, front.z + 0.06), 0.01);
    // dynamo headlight
    p.add('chrome', new THREE.CylinderGeometry(0.035, 0.03, 0.06, 10), 0, headTop.y - 0.07, headTop.z + 0.4, 0, Math.PI / 2);
  } else {
    // rear rack on some commuters + bell
    p.add('steelDark', new THREE.BoxGeometry(0.12, 0.012, 0.34), 0, R + 0.24, zr + 0.06);
    addRod(p, 'steelDark', V(0.05, R + 0.24, zr - 0.08), V(0.05, R, zr), 0.006);
    addRod(p, 'steelDark', V(-0.05, R + 0.24, zr - 0.08), V(-0.05, R, zr), 0.006);
  }
}

/** Bike lean: roll angle (rad) for a bike leaning on a stand. */
export const BIKE_LEAN = 0.06;
