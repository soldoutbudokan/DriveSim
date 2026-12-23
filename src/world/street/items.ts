/**
 * Street furniture item builders, each in local space (origin on the
 * sidewalk surface, +Y up, +Z = the item's front) so the Furniture class
 * just positions them. Toronto specifics from the research:
 *  - spun-concrete cobra-head streetlights, residential acorns, wooden
 *    hydro poles with crossarm, porcelain insulators, can transformers,
 *    secondary rack and Bell/Rogers splice cases;
 *  - City hydrant: yellow barrel, blue/green bonnet + caps, pentagon nut;
 *  - Canada Post red letter box with the domed top;
 *  - the Astral/Bell Coordinated Street Furniture family in one satin
 *    silver-graphite finish: WR-series multi-stream bin, wood-slat bench
 *    with mid armrest, enclosed transit shelter (thin finned roof, clear
 *    glass with a frit band, backlit ad end panel, route map, perch), info
 *    pillar, publication corral;
 *  - post-and-ring (phi) bike stand, Bike Share Toronto dock + solar kiosk,
 *    Green P pay-by-plate machine, TTC stop flag, chalkboard A-frame,
 *    tree pits (cast-iron radial grate / open soil / pebbles), cast-iron
 *    tactile plates.
 */

import * as THREE from 'three';
import { decalQuad } from './atlas';
import { adRect, aFrameRect, bikeShareKioskRect, binLabelRect, canadaPostRect, canadaPostSideRect, greenPPanelRect, mapStripRect, pubBoxRect, shelterMapRect, ttcFlagRect } from './decals';
import { cobraHead, davitArm, acornLantern, type LampKind } from './lights';
import { buildPole, poleSpec, woodShaft, radiusAt } from './poles';
import { Parts, addRod, box, lathe, rbox, ring, tube } from './shapes';
import { strap } from './signalHeads';
import { bicycle, type BikeStyle } from './bicycle';

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/* ------------------------------------------------------------------ */
/* lighting + utility poles                                            */
/* ------------------------------------------------------------------ */

/**
 * Spun-concrete arterial streetlight: arm along +Z. Returns the luminaire
 * position (local) for the light pool.
 */
export function concreteStreetlight(p: Parts, H: number, arm: number, lamp: LampKind, variant: number): THREE.Vector3 {
  const spec = poleSpec('conc', H);
  buildPole(p, spec, variant);
  const tip = davitArm(p, 'cobra', H - 0.25, arm, 0.5, spec.r1 * 0.85, 0.042);
  // clamp collar where the davit enters the pole
  p.add('cobra', new THREE.CylinderGeometry(spec.r1 + 0.02, spec.r1 + 0.02, 0.22, 14), 0, H - 0.7, 0);
  const head = new Parts();
  cobraHead(head, lamp);
  p.addParts(head, tip.x, tip.y, tip.z, 0);
  return new THREE.Vector3(tip.x, tip.y - 0.05, tip.z + 0.45);
}

/** Galvanized tall highway light (octagonal pole, longer davit). */
export function galvStreetlight(p: Parts, H: number, arm: number, lamp: LampKind, variant: number): THREE.Vector3 {
  const spec = poleSpec('galv', H);
  spec.r0 = 0.17;
  buildPole(p, spec, variant);
  const tip = davitArm(p, 'zinc', H - 0.25, arm, 0.6, spec.r1 * 0.9, 0.045);
  const head = new Parts();
  cobraHead(head, lamp);
  p.addParts(head, tip.x, tip.y, tip.z, 0);
  return new THREE.Vector3(tip.x, tip.y - 0.05, tip.z + 0.45);
}

/** Residential acorn post-top; returns the lantern centre. */
export function acornPost(p: Parts, H = 4.3): THREE.Vector3 {
  const top = acornLantern(p, H);
  return new THREE.Vector3(0, top, 0);
}

export interface HydroAttach {
  /** World-space attachment points after placement: 3 primaries, secondary, telecom. */
  local: THREE.Vector3[];
}

/**
 * Toronto Hydro wooden pole, crossarm across local X (i.e. across the
 * street when +Z points along it). Returns the local wire attachment points:
 * three primaries on the crossarm, the secondary triplex, the telecom cable.
 */
export function hydroPoleParts(p: Parts, H: number, transformer: boolean, variant: number): THREE.Vector3[] {
  const key = variant < 0.25 ? 'hydroWoodFresh' : variant < 0.65 ? 'hydroWoodP' : 'hydroWood';
  woodShaft(p, H, key);
  const rTop = 0.12;
  const armY = H - 0.45;
  // 2.4 m crossarm offset to the road side (+X) with two flat steel braces
  p.add('crossarm', box(2.4, 0.095, 0.115), 0.3, armY, rTop + 0.06);
  addRod(p, 'steelDark', V(-0.5, armY - 0.03, rTop + 0.06), V(0, armY - 0.65, rTop), 0.012);
  addRod(p, 'steelDark', V(1.1, armY - 0.03, rTop + 0.06), V(0, armY - 0.65, rTop), 0.012);
  p.add('anchor', box(0.06, 0.06, 0.1), 0, armY - 0.65, rTop + 0.03);
  const pts: THREE.Vector3[] = [];
  for (const x of [-0.75, 0.35, 1.35]) {
    // pin insulator: steel pin + stacked porcelain skirts
    p.add('anchor', new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6), x, armY + 0.1, rTop + 0.06);
    p.add('porcelain', lathe([[0.03, 0], [0.075, 0.03], [0.05, 0.06], [0.07, 0.09], [0.045, 0.12], [0.06, 0.15], [0.03, 0.2], [0.001, 0.22]], 10), x, armY + 0.12, rTop + 0.06);
    pts.push(V(x, armY + 0.31, rTop + 0.06));
  }
  // neutral / secondary rack: three spool insulators stacked on a bracket
  const secY = H - 2.6;
  p.add('anchor', box(0.04, 0.6, 0.05), 0, secY, rTop + 0.03);
  for (let k = 0; k < 3; k++) p.add('porcelain', new THREE.CylinderGeometry(0.035, 0.035, 0.07, 8), 0, secY - 0.2 + k * 0.2, rTop + 0.1, 0, 0, Math.PI / 2);
  pts.push(V(0, secY + 0.2, rTop + 0.12));
  // Bell / Rogers lashed cable at ~5.6 m with a black splice case
  const telY = 5.6;
  p.add('anchor', box(0.08, 0.06, 0.1), 0, telY, rTop + 0.07);
  pts.push(V(0, telY - 0.03, rTop + 0.14));
  if (variant > 0.45) p.add('splice', new THREE.CylinderGeometry(0.075, 0.075, 0.55, 10), 0.35, telY - 0.08, rTop + 0.14, 0, 0, Math.PI / 2);
  if (transformer) {
    // grey can transformer hung on the pole below the crossarm, with bushings + cutout
    const ty = H - 1.75;
    p.add('xfmr', new THREE.CylinderGeometry(0.27, 0.27, 0.95, 16), 0, ty, -(rTop + 0.3));
    p.add('xfmr', new THREE.CylinderGeometry(0.28, 0.28, 0.05, 16), 0, ty + 0.5, -(rTop + 0.3));
    p.add('xfmr', new THREE.CylinderGeometry(0.29, 0.27, 0.06, 16), 0, ty - 0.48, -(rTop + 0.3));
    p.add('anchor', box(0.1, 0.7, 0.08), 0, ty, -(rTop + 0.02));
    for (const dx of [-0.12, 0.12]) p.add('porcelain', lathe([[0.03, 0], [0.04, 0.04], [0.025, 0.08], [0.035, 0.12], [0.015, 0.16]], 8), dx, ty + 0.52, -(rTop + 0.3));
    // fused cutout on a bracket under the crossarm
    p.add('porcelain', new THREE.CylinderGeometry(0.035, 0.035, 0.34, 8), -0.45, armY - 0.32, rTop + 0.18, 0, 0, 0.3);
    addRod(p, 'cable', V(-0.45, armY - 0.48, rTop + 0.18), V(-0.12, ty + 0.68, -(rTop + 0.3)), 0.008);
    addRod(p, 'cable', V(-0.75, armY + 0.31, rTop + 0.06), V(-0.45, armY - 0.14, rTop + 0.18), 0.006);
  }
  // aluminium pole tag + step bolts
  for (let k = 0; k < 6; k++) {
    const a = (k % 2 ? 1 : -1) * Math.PI * 0.5;
    p.add('anchor', new THREE.CylinderGeometry(0.01, 0.01, 0.2, 5), Math.sin(a) * 0.15, 2.6 + k * 0.45, Math.cos(a) * 0.15, a, 0, Math.PI / 2);
  }
  return pts;
}

/** Guy wire from a pole height to a ground anchor at local (0, 0, d), yellow guard at the bottom. */
export function guyWire(p: Parts, fromY: number, d: number): void {
  addRod(p, 'cable', V(0, fromY, 0.12), V(0, 0.05, d), 0.008, 0.008, 4);
  const len = Math.hypot(fromY, d);
  const dirY = (fromY - 0.05) / len;
  const dirZ = (0.12 - d) / len;
  // 2.4 m yellow plastic guard sleeve over the lower wire
  const g0 = V(0, 0.05, d);
  const g1 = V(0, 0.05 + dirY * 2.4, d + dirZ * 2.4);
  addRod(p, 'guard', g0, g1, 0.022, 0.022, 8);
  p.add('anchor', new THREE.CylinderGeometry(0.05, 0.06, 0.06, 8), 0, 0.02, d);
}

/* ------------------------------------------------------------------ */
/* hydrant, letter box                                                 */
/* ------------------------------------------------------------------ */

/** City of Toronto dry-barrel hydrant (yellow barrel, coloured bonnet + caps); pumper faces +Z. */
export function hydrantParts(p: Parts, bonnet: 'hydrantBlue' | 'hydrantGreen'): void {
  // ground flange with bolt heads, barrel, upper flange
  p.add('hydrant', lathe([[0.17, 0], [0.17, 0.05], [0.14, 0.07], [0.125, 0.09]], 18));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    p.add('hydrantIron', new THREE.CylinderGeometry(0.015, 0.015, 0.025, 6), Math.sin(a) * 0.15, 0.06, Math.cos(a) * 0.15);
  }
  p.add('hydrant', lathe([[0.122, 0], [0.118, 0.3], [0.12, 0.52], [0.15, 0.55], [0.15, 0.6], [0.13, 0.62]], 18), 0, 0.09, 0);
  // bonnet dome + pentagon operating nut
  p.add(bonnet, lathe([[0.14, 0], [0.135, 0.05], [0.11, 0.11], [0.06, 0.15], [0.035, 0.16]], 18), 0, 0.71, 0);
  p.add(bonnet, new THREE.CylinderGeometry(0.03, 0.035, 0.05, 5), 0, 0.89, 0);
  // two 65 mm side hose outlets + one 100 mm front pumper, all with chained caps
  for (const sx of [-1, 1]) {
    p.add('hydrant', new THREE.CylinderGeometry(0.045, 0.05, 0.09, 12), sx * 0.15, 0.5, 0, 0, 0, Math.PI / 2);
    p.add(bonnet, new THREE.CylinderGeometry(0.05, 0.05, 0.04, 6), sx * 0.21, 0.5, 0, 0, 0, Math.PI / 2);
    p.add('hydrantIron', ring(0.035, 0.006, 4, 10), sx * 0.15, 0.42, 0.06, Math.PI / 2);
  }
  p.add('hydrant', new THREE.CylinderGeometry(0.07, 0.075, 0.1, 14), 0, 0.42, 0.15, 0, Math.PI / 2);
  p.add(bonnet, new THREE.CylinderGeometry(0.075, 0.075, 0.05, 6), 0, 0.42, 0.22, 0, Math.PI / 2);
}

/** Canada Post street letter box (red, domed top sweeping toward the front +Z). */
export function postboxParts(p: Parts): void {
  const W = 0.56;
  const D = 0.46;
  // short base + box body
  p.add('ironBlack', rbox(W + 0.06, 0.08, D + 0.06, 0.01), 0, 0.04, 0);
  p.add('postRed', rbox(W, 0.98, D, 0.025), 0, 0.08 + 0.49, 0);
  // domed top: half-cylinder across X, slightly offset toward the front
  const dome = new THREE.CylinderGeometry(D / 2, D / 2, W, 20, 1, false, 0, Math.PI);
  dome.rotateZ(Math.PI / 2);
  dome.rotateX(-Math.PI / 2);
  p.add('postRed', dome, 0, 1.06, 0, 0, 0, 0, 1, 0.75, 1);
  // pull-down slot handle
  p.add('chrome', rbox(0.34, 0.04, 0.05, 0.012), 0, 1.03, D / 2 + 0.035);
  p.add('ironBlack', box(0.32, 0.015, 0.02), 0, 1.0, D / 2 + 0.005);
  // front decal (logo, bilingual text, collection plate) 5 mm proud; logo + wordmark on both sides
  p.add('decalGloss', decalQuad(W - 0.06, 0.88, canadaPostRect()), 0, 0.58, D / 2 + 0.005);
  for (const sx of [-1, 1]) p.add('decalGloss', decalQuad(D - 0.08, 0.36, canadaPostSideRect()), sx * (W / 2 + 0.005), 0.74, 0, (sx * Math.PI) / 2);
}

/* ------------------------------------------------------------------ */
/* Coordinated Street Furniture                                        */
/* ------------------------------------------------------------------ */

/** WR-series multi-stream litter bin (graphite or silver). Openings face +Z. */
export function binParts(p: Parts, streams: 2 | 3, silver: boolean): void {
  const key = silver ? 'csf' : 'csfDark';
  const W = streams === 3 ? 1.16 : 0.86;
  const D = 0.5;
  const H = 1.12;
  p.add(key, rbox(W, H - 0.08, D, 0.03), 0, (H - 0.08) / 2 + 0.04, 0);
  // slanted lid shell
  const lid = new THREE.BoxGeometry(W + 0.04, 0.1, D + 0.04);
  const lp = lid.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < lp.count; i++) if (lp.getY(i) > 0) lp.setY(i, lp.getY(i) + (lp.getZ(i) > 0 ? -0.03 : 0.02));
  lid.computeVertexNormals();
  p.add(key, lid, 0, H - 0.03, 0);
  // plinth
  p.add('csfDark', box(W - 0.06, 0.05, D - 0.06), 0, 0.025, 0);
  const kinds: Array<'litter' | 'recycle' | 'organics'> = streams === 3 ? ['litter', 'recycle', 'litter'] : ['litter', 'recycle'];
  const cw = W / streams;
  kinds.forEach((k, i) => {
    const x = -W / 2 + cw * (i + 0.5);
    // wide dark opening (WR5: ~0.36 m) in a silver frame, hinged hood above, pictogram plate below
    const ow = Math.min(0.34, cw * 0.78);
    p.add('csf', box(ow + 0.05, 0.27, 0.014), x, H - 0.25, D / 2 + 0.004);
    p.add('rubber', box(ow, 0.21, 0.02), x, H - 0.25, D / 2 + 0.006);
    p.add('csf', box(ow + 0.06, 0.035, 0.06), x, H - 0.105, D / 2 + 0.02, 0, -0.35);
    p.add('decal', decalQuad(cw * 0.6, cw * 0.45, binLabelRect(k)), x, H - 0.53, D / 2 + 0.004);
    // service door seams
    p.add('csfDark', box(0.01, 0.55, 0.008), x + cw / 2, 0.38, D / 2 + 0.002);
  });
  // back: recessed panel with the stream pictogram strip
  p.add('csfDark', box(W - 0.14, 0.6, 0.01), 0, 0.62, -D / 2 - 0.003);
  kinds.forEach((k, i) => p.add('decal', decalQuad(cw * 0.5, cw * 0.375, binLabelRect(k)), -(-W / 2 + cw * (i + 0.5)), 0.72, -D / 2 - 0.009, Math.PI));
}

/** CSF bench: wood slats on graphite cast frame with mid armrest; sitter faces -Z (back toward +Z). */
export function benchParts(p: Parts, L = 1.8): void {
  const frameX = [-L / 2 + 0.1, 0, L / 2 - 0.1];
  for (const x of frameX) {
    // side frame: leg + seat support + back post, one extruded profile
    const prof: Array<[number, number]> = [[0.22, 0], [0.16, 0], [0.12, 0.4], [-0.24, 0.42], [-0.24, 0.46], [0.14, 0.45], [0.2, 0.9], [0.24, 0.9], [0.18, 0.42]];
    const g = new THREE.Shape(prof.map(([z, y]) => new THREE.Vector2(z, y)));
    const geo = new THREE.ExtrudeGeometry(g, { depth: 0.05, bevelEnabled: false });
    geo.translate(0, 0, -0.025);
    geo.rotateY(-Math.PI / 2);
    p.add('csfDark', geo, x, 0, 0);
  }
  // armrests at the ends and the middle (anti-sleeping)
  for (const x of frameX) p.add('csfDark', rbox(0.05, 0.04, 0.42, 0.01), x, 0.66, -0.05);
  for (const x of frameX) addRod(p, 'csfDark', V(x, 0.46, -0.24), V(x, 0.66, -0.24), 0.02);
  // seat slats (along X) and backrest slats tilted
  for (let i = 0; i < 4; i++) p.add('benchWood', box(L, 0.035, 0.085), 0, 0.47, -0.2 + i * 0.1);
  for (let i = 0; i < 3; i++) p.add('benchWood', box(L, 0.085, 0.03), 0, 0.58 + i * 0.11, 0.165 + i * 0.012, 0, -0.12);
}

/**
 * Enclosed transit shelter, long glass wall at the back (-Z, away from the
 * curb when +Z faces the road), ad lightbox at the +X end, open front.
 */
export function shelterParts(p: Parts, W = 4.2, D = 1.5, adIndex = 0, adEnd: 1 | -1 = 1): void {
  const H = 2.62;
  const post = 0.08;
  // posts
  for (const x of [-W / 2, -W / 6, W / 6, W / 2]) for (const z of [-D / 2]) p.add('csf', rbox(post, H, post, 0.01), x, H / 2, z);
  // thin roof slab + cross fins
  p.add('csf', rbox(W + 0.4, 0.1, D + 0.4, 0.02), 0, H + 0.05, 0);
  for (let i = 0; i < 9; i++) {
    const x = -W / 2 - 0.1 + ((W + 0.2) * i) / 8;
    p.add('csf', box(0.04, 0.09, D + 0.34), x, H + 0.145, 0);
  }
  // LED strip under the roof (glows at night)
  p.add('lampLED', box(W - 0.4, 0.02, 0.05), 0, H - 0.01, 0);
  // glass: back wall in three panes + the closed end, raised 0.1 m
  const gh = 2.1;
  for (let i = 0; i < 3; i++) {
    const x0 = -W / 2 + (W / 3) * i;
    p.add('glass', box(W / 3 - post, gh, 0.012), x0 + W / 6, 0.1 + gh / 2, -D / 2);
    // frit band at eye level (a thin dotted strip 2 mm in front of the pane)
    p.add('frit', new THREE.PlaneGeometry(W / 3 - post - 0.02, 0.16), x0 + W / 6, 1.45, -D / 2 + 0.012);
    p.add('frit', new THREE.PlaneGeometry(W / 3 - post - 0.02, 0.16), x0 + W / 6, 1.45, -D / 2 - 0.012, Math.PI);
  }
  const endX = -adEnd * W / 2;
  p.add('csf', rbox(post, H, post, 0.01), endX, H / 2, D / 2 - 0.05);
  p.add('glass', box(0.012, gh, D - 0.15), endX, 0.1 + gh / 2, -0.04);
  p.add('frit', new THREE.PlaneGeometry(D - 0.2, 0.16), endX + 0.012, 1.45, -0.04, Math.PI / 2);
  p.add('frit', new THREE.PlaneGeometry(D - 0.2, 0.16), endX - 0.012, 1.45, -0.04, -Math.PI / 2);
  // ad lightbox at the other end: metal case + two backlit poster faces
  const ax = adEnd * (W / 2 + 0.02);
  p.add('csf', rbox(0.18, 2.0, 1.36, 0.02), ax, 1.08, -0.02);
  p.add('adLit', decalQuad(1.18, 1.72, adRect(adIndex)), ax + 0.095, 1.1, -0.02, Math.PI / 2);
  p.add('adLit', decalQuad(1.18, 1.72, adRect(adIndex + 1)), ax - 0.095, 1.1, -0.02, -Math.PI / 2);
  // route map case on the back wall (inside), perch bench with a mid armrest
  p.add('csfDark', box(0.56, 0.86, 0.04), -W / 2 + 1.0, 1.4, -D / 2 + 0.03);
  p.add('decal', decalQuad(0.5, 0.8, shelterMapRect()), -W / 2 + 1.0, 1.4, -D / 2 + 0.051);
  p.add('csf', box(1.6, 0.05, 0.3), W * 0.12, 0.55, -D / 2 + 0.2);
  for (const x of [W * 0.12 - 0.75, W * 0.12, W * 0.12 + 0.75]) p.add('csfDark', box(0.05, 0.55, 0.05), x, 0.275, -D / 2 + 0.2);
  p.add('csfDark', box(0.05, 0.2, 0.28), W * 0.12, 0.68, -D / 2 + 0.2);
}

/** Info pillar: two backlit ad faces (±Z) + a narrow map strip on one edge. */
export function infoPillarParts(p: Parts, adIndex = 2): void {
  const W = 1.3;
  const H = 2.7;
  const D = 0.36;
  p.add('csf', rbox(W, H, D, 0.03), 0, H / 2, 0);
  p.add('csfDark', box(W + 0.04, 0.08, D + 0.04), 0, H + 0.04, 0);
  p.add('adLit', decalQuad(W - 0.32, 2.1, adRect(adIndex)), -0.1, 1.42, D / 2 + 0.004);
  p.add('adLit', decalQuad(W - 0.32, 2.1, adRect(adIndex + 2)), 0.1, 1.42, -D / 2 - 0.004, Math.PI);
  p.add('decal', decalQuad(0.2, 1.3, mapStripRect()), W / 2 - 0.12, 1.5, D / 2 + 0.004);
}

/** Publication corral holding `n` boxes (some empty), facing +Z. */
export function pubCorralParts(p: Parts, n: 2 | 4, seed: number): void {
  const bw = 0.5;
  const W = n * bw + 0.1;
  p.add('csfDark', box(W, 0.06, 0.5), 0, 1.15, 0);
  for (const x of [-W / 2 + 0.03, W / 2 - 0.03]) p.add('csfDark', box(0.05, 1.18, 0.5), x, 0.59, 0);
  p.add('csfDark', box(W, 0.04, 0.5), 0, 0.02, 0);
  for (let i = 0; i < n; i++) {
    const x = -W / 2 + 0.05 + bw * (i + 0.5);
    p.add('csfDark', rbox(bw - 0.04, 1.0, 0.44, 0.015), x, 0.58, 0);
    p.add('decal', decalQuad(bw - 0.1, 0.62, pubBoxRect(seed + i)), x, 0.72, 0.224);
  }
}

/** Post-and-ring bike stand (ring in the local YZ plane, i.e. parallel to the curb when +Z runs along the street). */
export function postRingParts(p: Parts, collar = true): void {
  p.add('ringAlu', new THREE.CylinderGeometry(0.032, 0.036, 0.95, 12), 0, 0.475, 0);
  p.add('ringAlu', new THREE.CylinderGeometry(0.03, 0.03, 0.02, 12), 0, 0.955, 0);
  p.add('ringAlu', ring(0.215, 0.014, 6, 32), 0, 0.7, 0, Math.PI / 2);
  if (collar) p.add('ringAlu', new THREE.CylinderGeometry(0.044, 0.044, 0.09, 12), 0, 0.49, 0);
  // base flange + anchor bolts
  p.add('ringAlu', new THREE.CylinderGeometry(0.07, 0.075, 0.015, 12), 0, 0.008, 0);
}

/** A parked bike locked to a ring, leaning, on side `s` (±X). */
export function lockedBike(p: Parts, side: 1 | -1, style: BikeStyle, frameKey: string, along: number): void {
  const b = new Parts();
  bicycle(b, style, frameKey);
  // lean the bike onto the ring and offset so the top tube touches the post
  for (const [, g] of b.list) {
    g.rotateZ(side * -0.07);
    g.translate(side * 0.11, 0, along);
  }
  for (const [k, g] of b.list) p.list.push([k, g]);
  // U-lock around the frame and the ring
  p.add('steelDark', ring(0.07, 0.009, 4, 12, Math.PI), side * 0.05, 0.62, along * 0.3, Math.PI / 2, 0, Math.PI / 2);
}

/**
 * Bike Share Toronto station: docks along +Z on a baseplate, kiosk at the
 * start; bikes in some docks, latched front-first from the -X side and
 * swung by `angle` (0 = perpendicular to the row, ~0.75 for angled docking
 * on a narrow boulevard).
 */
export function bikeShareParts(p: Parts, docks: number, occupied: (i: number) => 'black' | 'orange' | null, angle = 0): { length: number } {
  const pitch = 0.85;
  const L = docks * pitch + 1.4;
  p.add('dock', box(0.5, 0.04, L), 0, 0.02, L / 2 - 0.3);
  // kiosk: tall dark post + angled face + solar panel on top
  p.add('dock', rbox(0.42, 2.05, 0.3, 0.02), 0, 1.03, 0.0);
  p.add('decal', decalQuad(0.38, 1.04, bikeShareKioskRect()), 0, 1.25, 0.152);
  p.add('dock', box(0.06, 0.4, 0.06), 0, 2.2, 0);
  p.add('solar', box(0.62, 0.03, 0.48), 0, 2.42, 0, 0, -0.45);
  for (let i = 0; i < docks; i++) {
    const z = 1.0 + i * pitch;
    // dock post with status LEDs; bikes latch facing -X (toward the curb side of the plate)
    p.add('dock', rbox(0.16, 0.95, 0.12, 0.02), 0, 0.5, z);
    p.add('dock', box(0.2, 0.12, 0.16), -0.06, 0.82, z);
    const occ = occupied(i);
    p.add(occ ? 'ledGreen' : 'ledRed', box(0.012, 0.03, 0.03), 0.081, 0.78, z);
    if (occ) {
      const b = new Parts();
      bicycle(b, 'share', occ === 'orange' ? 'bikeOrange' : 'bikeBlack', occ === 'orange' ? 'bikeOrange' : 'bikeOrange');
      // bike rolled in front-first toward the dock: front wheel at the post
      const ry = Math.PI / 2 - angle;
      p.addParts(b, -1.06 * Math.sin(ry), 0, z - 1.06 * Math.cos(ry), ry);
    }
  }
  return { length: L };
}

/** Green P solar pay-by-plate machine; screen faces +Z. */
export function greenPParts(p: Parts): void {
  p.add('greenP', rbox(0.4, 1.5, 0.3, 0.03), 0, 0.75, 0);
  p.add('greenP', box(0.44, 0.06, 0.34), 0, 1.53, 0);
  p.add('decal', decalQuad(0.34, 0.86, greenPPanelRect()), 0, 0.98, 0.152);
  p.add('greenP', box(0.05, 0.22, 0.05), 0, 1.66, -0.05);
  p.add('solar', box(0.42, 0.025, 0.32), 0, 1.8, -0.02, 0, -0.5);
  p.add('concBase', box(0.5, 0.05, 0.4), 0, 0.02, 0);
}

/** TTC stop: grey post with a double-faced flag at 2.1 m, flag faces ±X (across the curb line when +Z runs along the street). */
export function ttcStopParts(p: Parts, route: string, name: string, onPole: number | null): void {
  const fw = 0.24;
  const fh = 0.93;
  const y0 = 2.1;
  const r = ttcFlagRect(route, name);
  if (onPole === null) {
    p.add('ttcPole', new THREE.CylinderGeometry(0.04, 0.045, 3.2, 10), 0, 1.6, 0);
    p.add('ttcPole', new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10), 0, 3.21, 0);
  }
  const off = (onPole ?? 0.045) + 0.02;
  // flag sticks out from the pole toward the road (+X), both faces readable along the street
  const f = decalQuad(fw, fh, r);
  p.add('decal', f, off + fw / 2, y0 + fh / 2, 0.006);
  p.add('decal', f, off + fw / 2, y0 + fh / 2, -0.006, Math.PI);
  p.add('signBack', box(fw + 0.01, fh + 0.01, 0.01), off + fw / 2, y0 + fh / 2, 0);
  for (const y of [y0 + 0.12, y0 + fh - 0.12]) {
    p.add('band', box(off + 0.02, 0.025, 0.02), off / 2, y, 0);
    if (onPole !== null) strap(p, onPole, y);
  }
}

/** Chalkboard A-frame sandwich board; one face toward +Z, one toward -Z. */
export function aFrameParts(p: Parts, k: number): void {
  const w = 0.6;
  const h = 0.9;
  const a = 0.18;
  for (const s of [1, -1] as const) {
    const sub = new Parts();
    sub.add('wood2', box(w, h, 0.025), 0, 0, 0);
    sub.add('decal', decalQuad(w - 0.08, h - 0.12, aFrameRect(k + (s > 0 ? 0 : 1))), 0, 0.01, 0.0135);
    for (const [key, g] of sub.list) {
      // face the board outward, lean its top in to the hinge, stand it on the ground
      if (s < 0) g.rotateY(Math.PI);
      g.rotateX(-s * a);
      g.translate(0, (h / 2) * Math.cos(a), s * ((h / 2) * Math.sin(a) + 0.015));
      p.list.push([key, g]);
    }
  }
  // hinge bar at the apex
  p.add('steelDark', box(w, 0.025, 0.05), 0, h * Math.cos(a) - 0.01, 0);
}

export type PitKind = 'grate' | 'open' | 'pebble';

/**
 * Tree pit on the walk: steel angle frame + cast-iron radial grate, open
 * soil or stone mulch, square side `s`. The walk ribbon is solid, so the
 * pit fill is laid just above it (pulled forward in depth by the material)
 * rather than recessed.
 */
export function treePitParts(p: Parts, kind: PitKind, s = 1.3): void {
  for (const [x, z, w, d] of [[0, s / 2, s + 0.06, 0.06], [0, -s / 2, s + 0.06, 0.06], [s / 2, 0, 0.06, s], [-s / 2, 0, 0.06, s]] as Array<[number, number, number, number]>) {
    p.add('ironBlack', box(w, 0.014, d), x, 0.007, z);
  }
  const fill = new THREE.PlaneGeometry(s - 0.02, s - 0.02);
  fill.rotateX(-Math.PI / 2);
  if (kind === 'grate') {
    p.add('grate', fill, 0, 0.009, 0);
  } else {
    const uv = fill.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
    p.add(kind === 'pebble' ? 'pebbles' : 'soil', fill, 0, 0.006, 0);
  }
}

/** Cast-iron truncated-dome tactile plate (w across the ramp × d deep), 4 mm proud. */
export function tactileParts(p: Parts, w: number, d: number, aged: boolean): void {
  const g = new THREE.BoxGeometry(w, 0.008, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  // UVs in plate modules (0.6 m per texture repeat) on the top face
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / 0.6, (pos.getZ(i) + d / 2) / 0.6);
  p.add(aged ? 'tactileAged' : 'tactileNew', g, 0, 0.0, 0);
}

/** Pole-mounted regulatory sign plates strapped to a pole of radius r, facing +Z, top at yTop. */
export function strapSigns(p: Parts, r: number, yTop: number, plates: Array<{ geoFace: THREE.BufferGeometry; geoRim: THREE.BufferGeometry; h: number }>): number {
  let y = yTop;
  for (const pl of plates) {
    p.add('signFace', pl.geoFace, 0, y - pl.h / 2, r + 0.02);
    p.add('signBack', pl.geoRim, 0, y - pl.h / 2, r + 0.02);
    strap(p, r, y - pl.h * 0.25);
    strap(p, r, y - pl.h * 0.75);
    y -= pl.h + 0.03;
  }
  return y;
}

export { radiusAt, tube };
