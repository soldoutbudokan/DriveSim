/**
 * Street furniture and civic landmarks. The street hardware follows the
 * Toronto research (see src/world/street/items.ts for the item builders):
 * spun-concrete cobra-head streetlights (mostly orange HPS, ~20 % 3000 K
 * LED) with elliptical night light pools split at the curb, residential
 * acorn post-tops, weathered wooden hydro poles with crossarm, porcelain
 * insulators, can transformers, secondary/telecom cables with sag and guy
 * wires, yellow City hydrants with blue/green bonnets, Canada Post boxes,
 * the Astral/Bell Coordinated Street Furniture family (multi-stream bins,
 * wood-slat benches, enclosed shelters with backlit ads, info pillars,
 * publication corrals), post-and-ring bike stands with locked bikes, Bike
 * Share Toronto stations, Green P pay machines, TTC stop flags, A-frames,
 * tree pits and cast-iron tactile plates. Also W-beam guardrails, overhead
 * sign gantries, high-mast highway lighting, the roundabout island,
 * construction props, the lake and the CN-Tower-style landmark + skyline.
 *
 * Everything static merges into one GeoBatch by material key (the legacy
 * keys below plus the shared street library from street/streetMats.ts).
 * Overhead wires are tubes in a distance-widened wire material.
 */

import * as THREE from 'three';
import { mulberry32, type V2 } from '../core/math';
import type { CollisionWorld } from '../physics/collision';
import { GeoBatch, metreBox, slab } from './batch';
import { SIDEWALK_W } from './network';
import { concreteSet, facadeSet, surfaceMaterial, waterNormal } from './materials';
import { signAtlasRect, signPlateSize, signTexture, type SignKind } from './textures';
import { plate } from './street/atlas';
import { streetMaterials, streetNight } from './street/streetMats';
import { Parts, sagPoints, tube, rod } from './street/shapes';
import { addFieldLamp } from '../render/lampField';
import { POOL_COLOR, type LampKind, type Pool } from './street/lights';
import { poleSpec, radiusAt, buildPole, type PoleKind } from './street/poles';
import {
  acornPost,
  aFrameParts,
  benchParts,
  bikeShareParts,
  binParts,
  concreteStreetlight,
  galvStreetlight,
  greenPParts,
  guyWire,
  hydrantParts,
  hydroPoleParts,
  infoPillarParts,
  lockedBike,
  postboxParts,
  postRingParts,
  pubCorralParts,
  shelterParts,
  tactileParts,
  treePitParts,
  ttcStopParts,
  type PitKind,
} from './street/items';
import { AD_COUNT } from './street/decals';
import type { BikeStyle } from './street/bicycle';

const mats = new Map<string, THREE.Material>();
const nightMats: THREE.MeshStandardMaterial[] = [];

function plain(key: string, color: number, rough = 0.6, metal = 0.5): THREE.MeshStandardMaterial {
  let m = mats.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    mats.set(key, m);
  }
  return m;
}

/** Legacy keys still used by the landmark, roadside and props code (+ the street library). */
function ensureMats(): void {
  if (mats.has('poleGrey')) return;
  plain('poleGrey', 0x8e949a, 0.45, 0.7);
  plain('poleDark', 0x3b3f45, 0.6, 0.6);
  plain('benchIron', 0x2a2d31, 0.6, 0.5);
  plain('galv', 0xb4bcc4, 0.35, 0.85);
  plain('concrete', 0xb9b6ae, 0.9, 0);
  plain('orange', 0xf26a1b, 0.6, 0.05);
  plain('white', 0xf2f2ee, 0.6, 0.05);
  plain('yellowMachine', 0xe8a020, 0.55, 0.2);
  plain('track', 0x2a2a2a, 0.9, 0.1);
  plain('boardwalk', 0x8a6a48, 0.9, 0);
  plain('soil', 0x3a2c20, 1, 0);
  plain('apron', 0x5a3a30, 0.9, 0);
  plain('shelterFrame', 0x2f3338, 0.5, 0.6);
  mats.set('shelterGlass', new THREE.MeshPhysicalMaterial({ color: 0xaac4d4, transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf4f0e4, emissive: new THREE.Color(0xffd29a), emissiveIntensity: 0, roughness: 0.4 });
  lamp.userData.night = 3.2;
  nightMats.push(lamp);
  mats.set('lampLens', lamp);
  mats.set('sidewalk', surfaceMaterial(concreteSet(), { color: 0xc9c6bf }));
  for (const [k, m] of streetMaterials()) if (!mats.has(k)) mats.set(k, m);
}

export interface FurnitureResult {
  group: THREE.Group;
  nightMats: THREE.MeshStandardMaterial[];
  poolMat: THREE.MeshBasicMaterial | null;
}

/** A pole registered for strapping signs / flags / blades to it. */
export interface PoleRef {
  x: number;
  z: number;
  /** Sidewalk height at the base. */
  y: number;
  kind: PoleKind | 'wood' | 'ttc';
  H: number;
  /** Radius at height h above the base. */
  r(h: number): number;
}

const WIRE_R = 0.012;

/** An Ontario freeway guide panel: green, white border, destination lines, crown shield. */
function guidePanel(lines: string[], shield?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 120 + lines.length * 128;
  const g = c.getContext('2d')!;
  const F = '"Overpass", "Highway Gothic", "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#0a6b3d';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#f2f4f0';
  g.lineWidth = 12;
  g.beginPath();
  g.roundRect(16, 16, c.width - 32, c.height - 32, 40);
  g.stroke();
  g.fillStyle = '#f2f4f0';
  g.textBaseline = 'middle';
  let x0 = 0;
  if (shield) {
    // King's Highway shield: white crest, black number
    const cx = 170;
    const cy = c.height / 2;
    const r = Math.min(110, c.height * 0.34);
    g.beginPath();
    g.moveTo(cx - r, cy - r * 0.75);
    g.quadraticCurveTo(cx, cy - r * 1.15, cx + r, cy - r * 0.75);
    g.lineTo(cx + r, cy + r * 0.1);
    g.quadraticCurveTo(cx + r * 0.9, cy + r * 0.8, cx, cy + r * 1.15);
    g.quadraticCurveTo(cx - r * 0.9, cy + r * 0.8, cx - r, cy + r * 0.1);
    g.closePath();
    g.fill();
    g.fillStyle = '#111';
    g.textAlign = 'center';
    g.font = `700 ${Math.round(r * 0.85)}px ${F}`;
    g.fillText(shield, cx, cy);
    g.fillStyle = '#f2f4f0';
    x0 = 270;
  }
  g.textAlign = 'center';
  lines.forEach((t, i) => {
    let px = 104;
    do g.font = `600 ${px}px ${F}`;
    while (g.measureText(t).width > c.width - 110 - x0 && (px -= 4) > 40);
    g.fillText(t, (c.width + x0) / 2, 60 + 128 * (i + 0.5) + 6);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Furniture {
  readonly batch = new GeoBatch();
  readonly group = new THREE.Group();
  /** Line segments (pairs) — rendered as thin wires at finish(). */
  readonly lines: THREE.Vector3[] = [];
  /** Round light pools (legacy: highway masts). */
  readonly pools: Array<{ x: number; y: number; z: number; r: number }> = [];
  /** Elliptical light pools, split at the curb. */
  readonly poolSpecs: Pool[] = [];
  /** Poles placed so far (signs, TTC flags and blades get strapped to them). */
  readonly poles: PoleRef[] = [];
  constructor(private collision: CollisionWorld, private rng: () => number) {
    ensureMats();
    this.group.name = 'furniture';
  }

  /** Place a local-space part set (local +Z → heading). */
  place(p: Parts, x: number, y: number, z: number, heading: number): void {
    p.commit(this.batch, x, y, z, heading);
  }

  /* ---------------- lighting ---------------- */

  /**
   * Cobra-head streetlight with its arm pointing along `heading` (toward the
   * road). Two calling conventions:
   * - legacy (no `opts`): `y` is the ROAD elevation and the pole stands at
   *   the back of the sidewalk, SIDEWALK_W - 0.5 m behind the curb face (how
   *   props.ts places them); highway (`tall`) poles stand on the shoulder.
   * - with `opts`: `y` is the surface the pole stands on (the sidewalk top
   *   for city streets) and `opts.curbDist` is the distance from the pole to
   *   the curb face along the arm. The night light pool is split at the
   *   curb between road and sidewalk height.
   */
  streetlight(x: number, z: number, heading: number, y = 0, tall = false, opts?: { curbDist?: number; lamp?: LampKind }): void {
    const legacy = !opts;
    const curbDist = opts?.curbDist ?? (legacy ? SIDEWALK_W - 0.5 : 0.7);
    // legacy city poles: lift the base from the road onto the walk
    const yBase = legacy && !tall ? y + 0.14 : y;
    const p = new Parts();
    const kind: LampKind = opts?.lamp ?? (this.rng() < 0.2 ? 'led' : 'hps');
    const H = tall ? 12 : 9.4 + this.rng() * 1.2;
    // the arm reaches ~1.5 m past the curb over the road
    const arm = tall ? 3.2 : Math.min(3.6, Math.max(2.0, curbDist + 1.3 + this.rng() * 0.4));
    const head = tall ? galvStreetlight(p, H, arm, kind, this.rng()) : concreteStreetlight(p, H, arm, kind, this.rng());
    this.place(p, x, yBase, z, heading);
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const hx = x + fx * head.z;
    const hz = z + fz * head.z;
    // ellipse elongated along the street (perpendicular to the arm)
    this.poolSpecs.push({
      x: hx + fx * 0.6,
      z: hz + fz * 0.6,
      dx: fz,
      dz: -fx,
      ra: tall ? 15 : 10.5,
      rb: tall ? 11 : 7.5,
      yRoad: tall ? y + 0.03 : yBase - 0.12,
      curb: tall ? undefined : { px: x + fx * curbDist, pz: z + fz * curbDist, nx: -fx, nz: -fz, yWalk: yBase },
      color: POOL_COLOR[kind],
      // the LED colour carries ~2x the luminance of the sodium orange
      strength: kind === 'led' ? 0.55 : 1,
    });
    const spec = poleSpec(tall ? 'galv' : 'conc', H);
    this.poles.push({ x, z, y: yBase, kind: tall ? 'galv' : 'conc', H, r: (h) => radiusAt(spec, h) });
    this.collision.addCircle({ x, z, r: spec.r0 + 0.03, tag: 'pole' });
  }

  /** Residential acorn post-top lantern (pedestrian scale). */
  acorn(x: number, z: number, y = 0, H = 4.3): void {
    const p = new Parts();
    const lamp = acornPost(p, H);
    this.place(p, x, y, z, this.rng() * Math.PI);
    this.poolSpecs.push({ x, z, dx: 1, dz: 0, ra: 5.5, rb: 5.5, yRoad: y, color: POOL_COLOR.hps, strength: 0.6 });
    void lamp;
    this.collision.addCircle({ x, z, r: 0.2, tag: 'pole' });
  }

  highMast(x: number, z: number): void {
    const b = this.batch;
    const H = 26;
    b.add('concrete', new THREE.CylinderGeometry(0.6, 0.7, 0.8, 12), x, 0.4, z);
    b.add('zinc', new THREE.CylinderGeometry(0.12, 0.3, H, 10), x, H / 2, z);
    b.add('poleDark', new THREE.TorusGeometry(1.1, 0.05, 6, 16), x, H - 0.5, z, 0, 1, 1, 1, Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      b.add('cobraLED', new THREE.BoxGeometry(0.55, 0.22, 0.55), x + Math.cos(a) * 1.1, H - 0.6, z + Math.sin(a) * 1.1, -a);
      b.add('lampLED', new THREE.BoxGeometry(0.45, 0.02, 0.45), x + Math.cos(a) * 1.1, H - 0.72, z + Math.sin(a) * 1.1, -a);
    }
    this.pools.push({ x, y: 0.03, z, r: 30 });
  }

  /* ---------------- hydro poles + wires ---------------- */

  /**
   * Wooden hydro pole; `heading` points from the pole across the road (the
   * crossarm runs that way). Returns world attachment points: three
   * primaries, the secondary triplex and the telecom cable.
   */
  hydroPole(x: number, z: number, heading: number, transformer: boolean, y = 0): THREE.Vector3[] {
    const p = new Parts();
    const H = 11 + this.rng() * 1.6;
    const local = hydroPoleParts(p, H, transformer, this.rng());
    // local +X (crossarm) → heading
    const ry = heading - Math.PI / 2;
    this.place(p, x, y, z, ry);
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    this.poles.push({ x, z, y, kind: 'wood', H, r: (h) => 0.17 - (0.05 * h) / H });
    this.collision.addCircle({ x, z, r: 0.22, tag: 'pole' });
    return local.map((v) => new THREE.Vector3(x + v.x * c + v.z * s, y + v.y, z - v.x * s + v.z * c));
  }

  /** Guy wire from a pole (at x,z) to an anchor `d` m away along `heading`. */
  guy(x: number, z: number, heading: number, y: number, fromY: number, d: number): void {
    const p = new Parts();
    guyWire(p, fromY, d);
    this.place(p, x, y, z, heading);
  }

  /** Sagging wires between matching attachment points of two poles (tubes, distance-widened). */
  wires(a: THREE.Vector3[], b: THREE.Vector3[], sag = 0.6): void {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const pts = sagPoints(a[i], b[i], sag * (0.85 + (i % 3) * 0.12), 10);
      const path: THREE.Vector3[] = [pts[0]];
      for (let k = 1; k < pts.length; k += 2) path.push(pts[k]);
      // telecom (last) and secondary cables are thicker than the bare primaries
      const r = i >= n - 1 ? 0.02 : i === n - 2 ? 0.016 : WIRE_R;
      this.wireBatch.add('wire', tube(path, r, 4, 2, false));
    }
  }

  /* ---------------- small furniture ---------------- */

  hydrant(x: number, z: number, y = 0, heading?: number): void {
    const p = new Parts();
    hydrantParts(p, this.rng() < 0.6 ? 'hydrantBlue' : 'hydrantGreen');
    this.place(p, x, y, z, heading ?? this.rng() * Math.PI * 2);
    this.collision.addCircle({ x, z, r: 0.2, tag: 'hydrant' });
  }

  postbox(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    postboxParts(p);
    this.place(p, x, y, z, heading);
    this.collision.addCircle({ x, z, r: 0.35, tag: 'postbox' });
  }

  /** CSF bench; the backrest is toward `heading` (people sit facing away from it). */
  bench(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    benchParts(p);
    this.place(p, x, y, z, heading);
  }

  /** WR-series multi-stream litter bin; openings face `heading` (default: random quarter turn). */
  bin(x: number, z: number, y = 0, heading?: number): void {
    const p = new Parts();
    binParts(p, this.rng() < 0.6 ? 3 : 2, this.rng() < 0.55);
    this.place(p, x, y, z, heading ?? Math.floor(this.rng() * 4) * (Math.PI / 2));
    this.collision.addCircle({ x, z, r: 0.45, tag: 'furniture' });
  }

  /** Enclosed transit shelter; `heading` points from the back glass toward the curb. */
  shelter(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    shelterParts(p, 4.2, 1.5, Math.floor(this.rng() * AD_COUNT), this.rng() < 0.5 ? 1 : -1);
    this.place(p, x, y, z, heading);
    this.collision.addOBB({ x, z, heading, halfW: 2.2, halfL: 0.78, tag: 'shelter' });
  }

  infoPillar(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    infoPillarParts(p, Math.floor(this.rng() * AD_COUNT));
    this.place(p, x, y, z, heading);
    this.collision.addOBB({ x, z, heading, halfW: 0.65, halfL: 0.18, tag: 'furniture' });
  }

  pubCorral(x: number, z: number, heading: number, y = 0, n: 2 | 4 = 2): void {
    const p = new Parts();
    pubCorralParts(p, n, Math.floor(this.rng() * 8));
    this.place(p, x, y, z, heading);
    this.collision.addOBB({ x, z, heading, halfW: n * 0.25 + 0.05, halfL: 0.25, tag: 'furniture' });
  }

  /**
   * Post-and-ring bike stand; `heading` = street direction (the ring is
   * parallel to the curb). `bikes` = how many bikes are locked to it (0–2).
   */
  postRing(x: number, z: number, heading: number, y = 0, bikes = 0): void {
    const p = new Parts();
    postRingParts(p);
    const styles: BikeStyle[] = ['diamond', 'diamond', 'mixte'];
    const cols = ['bikeBlack', 'bikeGrey', 'bikeNavy', 'bikeRed', 'bikeTeal', 'bikeCream', 'bikeBlack'];
    const sides: Array<1 | -1> = this.rng() < 0.5 ? [1, -1] : [-1, 1];
    for (let i = 0; i < Math.min(2, bikes); i++) {
      const st = styles[Math.floor(this.rng() * styles.length)];
      lockedBike(p, sides[i], st, cols[Math.floor(this.rng() * cols.length)], (this.rng() - 0.5) * 0.3);
    }
    this.place(p, x, y, z, heading);
    this.collision.addCircle({ x, z, r: 0.12, tag: 'pole' });
  }

  /** Bike Share Toronto station: docks run along `heading` from (x, z); bikes latch on the -X side. */
  bikeShareStation(x: number, z: number, heading: number, y = 0, docks = 11, angle = 0): void {
    const p = new Parts();
    const fill = 0.55 + this.rng() * 0.3;
    const { length } = bikeShareParts(p, docks, () => (this.rng() < fill ? (this.rng() < 0.6 ? 'orange' : 'black') : null), angle);
    this.place(p, x, y, z, heading);
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    this.collision.addOBB({ x: x + fx * (length / 2 - 0.3), z: z + fz * (length / 2 - 0.3), heading, halfW: 0.5, halfL: length / 2, tag: 'furniture' });
  }

  /** Green P solar pay-by-plate machine; screen faces `heading`. */
  greenP(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    greenPParts(p);
    this.place(p, x, y, z, heading);
    this.collision.addCircle({ x, z, r: 0.25, tag: 'furniture' });
  }

  /**
   * TTC stop flag. With `pole` the flag is strapped to that registered pole,
   * otherwise it gets its own grey post. `heading` = the street direction;
   * the flag sticks out toward `side` (+1 = left of heading).
   */
  ttcStop(x: number, z: number, heading: number, y = 0, route = '501', name = 'Queen', pole?: PoleRef): void {
    const p = new Parts();
    ttcStopParts(p, route, name, pole ? pole.r(2.6) : null);
    // flag sticks out along local +X: point it toward the road (caller passes heading so +X = road)
    this.place(p, pole ? pole.x : x, pole ? pole.y : y, pole ? pole.z : z, heading);
    if (!pole) this.collision.addCircle({ x, z, r: 0.08, tag: 'pole' });
  }

  /** Chalkboard A-frame in the frontage zone; faces ±heading. */
  aFrame(x: number, z: number, heading: number, y = 0): void {
    const p = new Parts();
    aFrameParts(p, Math.floor(this.rng() * 5));
    this.place(p, x, y, z, heading);
  }

  /** Tree pit (grate / open soil / pebbles) in the walk; returns the trunk spot. */
  treePit(x: number, z: number, heading: number, y = 0, kind: PitKind = 'open', size = 1.3): { x: number; z: number } {
    const p = new Parts();
    treePitParts(p, kind, size);
    this.place(p, x, y, z, heading);
    return { x, z };
  }

  /** Cast-iron tactile plate (w across × d deep); `heading` = direction of travel down the ramp. */
  tactilePlate(x: number, z: number, heading: number, y = 0, w = 1.5, d = 0.6, aged = false): void {
    const p = new Parts();
    tactileParts(p, w, d, aged);
    this.place(p, x, y + 0.004, z, heading);
  }

  /** Stack of regulatory plates strapped to a registered pole, facing `faceHeading`, top at `yTop` above its base. */
  poleSigns(pole: PoleRef, faceHeading: number, yTop: number, list: Array<[SignKind, string]>): void {
    const p = new Parts();
    let y = yTop;
    for (const [kind, text] of list) {
      const [w, h] = signPlateSize(kind);
      const r = pole.r(y - h / 2);
      const pl = plate(w, h, signAtlasRect(kind, text), null, { r: 0.015 });
      p.add('signFace', pl.face, 0, y - h / 2, r + 0.02);
      p.add('signBack', pl.rim, 0, y - h / 2, r + 0.02);
      for (const f of [0.25, 0.75]) p.add('band', new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.02, 12, 1, true), 0, y - h * f, 0);
      y -= h + 0.03;
    }
    this.place(p, pole.x, pole.y, pole.z, faceHeading);
  }

  /** Standalone round galvanized sign post (for signs / blades where no pole is near). */
  signPole(x: number, z: number, y = 0, H = 3.2): PoleRef {
    const p = new Parts();
    p.add(this.rng() < 0.5 ? 'zinc' : 'zincAged', new THREE.CylinderGeometry(0.04, 0.045, H, 10), 0, H / 2, 0);
    p.add('zinc', new THREE.CylinderGeometry(0.03, 0.04, 0.03, 10), 0, H + 0.015, 0);
    p.add('anchor', new THREE.CylinderGeometry(0.08, 0.08, 0.012, 10), 0, 0.006, 0);
    this.place(p, x, y, z, 0);
    const ref: PoleRef = { x, z, y, kind: 'galv', H, r: () => 0.042 };
    this.poles.push(ref);
    this.collision.addCircle({ x, z, r: 0.06, tag: 'pole' });
    return ref;
  }

  /* ---------------- roads-side structures ---------------- */
  /** W-beam guardrail along a polyline at a lateral offset over [s0, s1]: posts + one continuous beam strip. */
  guardrail(poly: V2[], offset: number, s0: number, s1: number, elev: (s: number) => number, sampleAt: (s: number) => { point: V2; dir: V2 }): void {
    const b = this.batch;
    const pts: Array<{ x: number; y: number; z: number; nx: number; nz: number }> = [];
    for (let s = s0; s <= s1; s += 3.0) {
      const smp = sampleAt(s);
      const px = smp.point.x + smp.dir.z * offset;
      const pz = smp.point.z - smp.dir.x * offset;
      const py = elev(s);
      pts.push({ x: px, y: py, z: pz, nx: smp.dir.z, nz: -smp.dir.x });
      b.add('poleDark', new THREE.BoxGeometry(0.15, 0.75, 0.1), px, py + 0.38, pz, Math.atan2(smp.dir.x, smp.dir.z));
    }
    if (pts.length < 2) return;
    // beam: two facing strips (front + back) 0.31 m tall, offset 0.06 m toward the road
    for (const face of [1, -1]) {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      pts.forEach((p, i) => {
        const ox = p.nx * 0.03 * face * Math.sign(offset);
        const oz = p.nz * 0.03 * face * Math.sign(offset);
        pos.push(p.x + ox, p.y + 0.56, p.z + oz, p.x + ox, p.y + 0.87, p.z + oz);
        uv.push(i * 3, 0, i * 3, 0.31);
        if (i > 0) {
          const a = (i - 1) * 2;
          if (face > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      b.addM('galv', g, new THREE.Matrix4());
    }
  }

  /** Overhead sign gantry across a road. */
  gantry(x: number, z: number, heading: number, span: number, signs: Array<{ lines: string[]; shield?: string; at: number; w: number }>, y = 0): void {
    const b = this.batch;
    const H = 7.5;
    const L = (dx: number): [number, number] => [x + Math.cos(heading) * dx, z - Math.sin(heading) * dx];
    for (const dx of [-span / 2, span / 2]) {
      const [px, pz] = L(dx);
      b.add('concrete', new THREE.BoxGeometry(1.2, 1.0, 1.2), px, y + 0.5, pz, heading);
      b.add('galv', new THREE.CylinderGeometry(0.22, 0.28, H, 10), px, y + H / 2, pz);
    }
    // open box truss: four chords, verticals and alternating diagonals
    const HT = 1.2;
    const nd = (d: number): [number, number] => [Math.sin(heading) * d, Math.cos(heading) * d];
    for (const d of [-0.45, 0.45]) {
      const [ox, oz] = nd(d);
      for (const e of [-1, 1]) b.add('galv', new THREE.BoxGeometry(span + 0.8, 0.13, 0.13), x + ox, y + H + 0.3 + (e * HT) / 2, z + oz, heading);
      const n = Math.round(span / 1.5);
      const bay = span / n;
      for (let i = 0; i <= n; i++) {
        const [px, pz] = L(-span / 2 + i * bay);
        b.add('galv', new THREE.BoxGeometry(0.07, HT, 0.07), px + ox, y + H + 0.3, pz + oz, heading);
        if (i === n) break;
        const [qx, qz] = L(-span / 2 + (i + 0.5) * bay);
        const diag = new THREE.BoxGeometry(Math.hypot(bay, HT), 0.06, 0.06).rotateZ((i % 2 ? 1 : -1) * Math.atan2(HT, bay));
        b.add('galv', diag, qx + ox, y + H + 0.3, qz + oz, heading);
      }
    }
    for (let i = 0; i <= Math.round(span / 3); i++) {
      const [px, pz] = L(-span / 2 + (i * span) / Math.round(span / 3));
      for (const e of [-1, 1]) b.add('galv', new THREE.BoxGeometry(0.07, 0.07, 0.9), px, y + H + 0.3 + (e * HT) / 2, pz, heading);
    }
    for (const s of signs) {
      const [px, pz] = L(s.at);
      const t = guidePanel(s.lines, s.shield);
      const aspect = (t.image as HTMLCanvasElement).height / (t.image as HTMLCanvasElement).width;
      // retroreflective sheeting: by night it holds a little of the headlights' light
      const mat = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.5 });
      const face = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.w * aspect), mat);
      // hung on brackets in front of the truss, on the side the traffic comes from
      const nx = -Math.sin(heading);
      const nz = -Math.cos(heading);
      const cy = y + H + 0.3;
      face.position.set(px + nx * 0.66, cy, pz + nz * 0.66);
      face.rotation.y = heading + Math.PI;
      this.group.add(face);
      b.add('galv', new THREE.BoxGeometry(s.w, s.w * aspect, 0.05), px + nx * 0.62, cy, pz + nz * 0.62, heading);
      for (const k of [-0.36, 0, 0.36]) {
        const [bx, bz] = L(s.at + k * s.w);
        b.add('galv', new THREE.BoxGeometry(0.09, s.w * aspect * 0.96, 0.12), bx + nx * 0.53, cy, bz + nz * 0.53, heading);
      }
    }
  }

  /** Sign on a square galvanized post (atlas-batched face + aluminium back). */
  signPost(x: number, z: number, y: number, faceHeading: number, kind: SignKind, text = '', scale = 0.62, postH = 2.4): void {
    const b = this.batch;
    b.add('galv', new THREE.BoxGeometry(0.06, postH, 0.06), x, y + postH / 2, z);
    const t = signTexture(kind, text);
    const aspect = (t.image as HTMLCanvasElement).height / (t.image as HTMLCanvasElement).width;
    const fh = scale * aspect;
    const fy = y + postH - fh / 2 + 0.1;
    const p = new Parts();
    const pl = plate(scale, fh, signAtlasRect(kind, text), null, { r: Math.min(0.03, scale * 0.04) });
    p.add('signFace', pl.face, 0, fy - y, 0.04);
    p.add('signBack', pl.rim, 0, fy - y, 0.04);
    // two clamp brackets to the post
    for (const dy of [-fh * 0.3, fh * 0.3]) p.add('band', new THREE.BoxGeometry(0.1, 0.03, 0.05), 0, fy - y + dy, 0.012);
    this.place(p, x, y, z, faceHeading);
  }

  roundaboutIsland(cx: number, cz: number, r: number): TreeSpotLike[] {
    const b = this.batch;
    // truck apron (darker concrete ring) + raised curb + landscaped mound
    b.add('apron', new THREE.RingGeometry(r - 3.2, r - 0.2, 64, 1), cx, 0.06, cz, 0, 1, 1, 1, -Math.PI / 2);
    // granite kerb, then a soft planted mound
    b.add('concrete', new THREE.CylinderGeometry(r - 3.2, r - 3.14, 0.22, 64), cx, 0.11, cz);
    const mound = new THREE.SphereGeometry(1, 40, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(r - 3.5, 0.2, r - 3.5);
    b.add('soil', mound, cx, 0.2, cz);
    b.add('poleGrey', new THREE.CylinderGeometry(0.05, 0.05, 4.5, 8), cx, 2.5, cz);
    b.add('concrete', new THREE.BoxGeometry(2.4, 0.5, 0.3), cx, 0.75, cz + r - 5.2);
    this.collision.addCircle({ x: cx, z: cz, r: r - 3.2, tag: 'island' });
    const spots: TreeSpotLike[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      spots.push({ x: cx + Math.cos(a) * (r - 6.5), z: cz + Math.sin(a) * (r - 6.5), scale: 0.6 });
    }
    return spots;
  }

  /* ---------------- construction ---------------- */

  barrel(x: number, z: number, y = 0): void {
    const b = this.batch;
    b.add('orange', new THREE.CylinderGeometry(0.28, 0.25, 0.95, 12), x, y + 0.48, z);
    for (const yy of [0.25, 0.55, 0.85]) b.add('white', new THREE.CylinderGeometry(0.285, 0.285, 0.1, 12), x, y + yy, z);
    b.add('poleDark', new THREE.CylinderGeometry(0.4, 0.4, 0.06, 12), x, y + 0.03, z);
    this.collision.addCircle({ x, z, r: 0.3, tag: 'knockable' });
  }

  jerseyBarrier(x: number, z: number, heading: number, len = 3.0, y = 0): void {
    const shape = new THREE.Shape();
    shape.moveTo(-0.3, 0);
    shape.lineTo(0.3, 0);
    shape.lineTo(0.3, 0.1);
    shape.lineTo(0.12, 0.35);
    shape.lineTo(0.08, 0.8);
    shape.lineTo(-0.08, 0.8);
    shape.lineTo(-0.12, 0.35);
    shape.lineTo(-0.3, 0.1);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
    g.translate(0, 0, -len / 2);
    this.batch.add('concrete', g, x, y, z, heading);
    this.collision.addOBB({ x, z, heading, halfW: 0.3, halfL: len / 2, tag: 'construction' });
  }

  excavator(x: number, z: number, heading: number, y = 0): void {
    const b = this.batch;
    const R = (dx: number, dz: number): [number, number] => [x + Math.cos(heading) * dx + Math.sin(heading) * dz, z - Math.sin(heading) * dx + Math.cos(heading) * dz];
    for (const dx of [-1.2, 1.2]) b.add('track', new THREE.BoxGeometry(0.6, 0.9, 3.8), ...R(dx, 0), heading);
    b.add('yellowMachine', new THREE.BoxGeometry(2.6, 0.5, 3.2), x, y + 1.15, z, heading);
    b.add('yellowMachine', new THREE.BoxGeometry(2.4, 1.3, 2.2), ...R(0, -0.6), heading);
    b.add('shelterFrame', new THREE.BoxGeometry(1.1, 1.4, 1.2), ...R(-0.6, 0.6), heading);
    b.add('shelterGlass', new THREE.BoxGeometry(1.0, 1.1, 0.04), ...R(-0.6, 1.2), heading);
    // boom + stick + bucket
    b.add('yellowMachine', new THREE.BoxGeometry(0.5, 0.6, 3.6), ...R(0.5, 2.4), heading, 1, 1, 1, -0.6);
    b.add('yellowMachine', new THREE.BoxGeometry(0.4, 0.5, 2.6), ...R(0.5, 4.4), heading, 1, 1, 1, 0.9);
    b.add('poleDark', new THREE.BoxGeometry(1.0, 0.7, 0.8), ...R(0.5, 5.0), heading);
    this.collision.addOBB({ x, z, heading, halfW: 1.7, halfL: 2.6, tag: 'construction' });
  }

  /* ---------------- water + landmark ---------------- */

  lake(group: THREE.Group): void {
    const water = new THREE.MeshPhysicalMaterial({
      color: 0x2c5a80,
      roughness: 0.08,
      metalness: 0.15,
      envMapIntensity: 1.4,
      normalMap: waterNormal(),
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
    water.normalMap!.repeat.set(220, 50);
    const lake = new THREE.Mesh(new THREE.PlaneGeometry(2600, 600), water);
    lake.rotation.x = -Math.PI / 2;
    lake.position.set(0, 0.02, 980);
    group.add(lake);
    // sand/rock shore + boardwalk with rails
    const shore = new THREE.Mesh(new THREE.PlaneGeometry(2600, 26), new THREE.MeshStandardMaterial({ color: 0xb9a77c, roughness: 1 }));
    shore.rotation.x = -Math.PI / 2;
    shore.position.set(0, 0.0, 692);
    group.add(shore);
    const b = this.batch;
    b.add('boardwalk', slab(2600, 5), 0, 0.35, 676);
    for (let x = -1290; x <= 1290; x += 4) {
      b.add('boardwalk', new THREE.BoxGeometry(0.12, 0.45, 0.12), x, 0.35, 676);
      b.add('poleDark', new THREE.BoxGeometry(0.12, 1.0, 0.12), x, 0.85, 678.4);
    }
    b.add('poleDark', new THREE.BoxGeometry(2600, 0.06, 0.06), 0, 1.35, 678.4);
  }

  cnTower(group: THREE.Group): void {
    const b = this.batch;
    const x = 220;
    const z = 800;
    // tripod base fins + main shaft
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const fin = new THREE.BoxGeometry(6, 200, 14);
      fin.translate(0, 100, 10);
      b.add('concrete', fin, x, 0, z, a);
    }
    b.add('concrete', new THREE.CylinderGeometry(6, 11, 330, 12), x, 165, z);
    // main pod: rings + observation deck
    b.add('poleDark', new THREE.CylinderGeometry(22, 18, 8, 14), x, 330, z);
    b.add('concrete', new THREE.CylinderGeometry(20, 22, 6, 14), x, 337, z);
    b.add('poleGrey', new THREE.CylinderGeometry(18, 20, 5, 14), x, 342, z);
    b.add('concrete', new THREE.CylinderGeometry(14, 18, 6, 14), x, 347, z);
    // skypod + antenna
    b.add('concrete', new THREE.CylinderGeometry(8, 8, 7, 12), x, 445, z);
    b.add('concrete', new THREE.CylinderGeometry(5, 5.5, 105, 10), x, 400, z);
    b.add('poleGrey', new THREE.CylinderGeometry(0.6, 2.2, 100, 8), x, 500, z);
    group.add(this.group);
  }

  /** Distant downtown skyline behind the lake shore for depth. */
  skyline(group: THREE.Group, rng: () => number): void {
    const mat = surfaceMaterial(facadeSet({ seed: 900, style: 'glass', wall: [90, 96, 108], floorH: 3.4, bayW: 3.4, lit: 0.5 }));
    (mat as THREE.MeshStandardMaterial).emissiveIntensity = 0;
    (mat as THREE.MeshStandardMaterial).userData.night = 0.9;
    nightMats.push(mat as THREE.MeshStandardMaterial);
    for (let i = 0; i < 26; i++) {
      const w = 22 + rng() * 30;
      const d = 22 + rng() * 30;
      const h = 60 + rng() * 190;
      const x = -600 + rng() * 1000;
      const z = 720 + rng() * 60;
      if (Math.abs(x - 220) < 60) continue;
      const g = metreBox(w, h, d);
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, h / 2, z);
      group.add(m);
    }
  }

  /* ---------------- finish ---------------- */

  private wireBatch = new GeoBatch();

  finish(parent: THREE.Group): FurnitureResult {
    // straight line segments pushed by callers (catenary, droppers) become thin wires too
    for (let i = 0; i + 1 < this.lines.length; i += 2) {
      const a = this.lines[i];
      const c = this.lines[i + 1];
      if (a.distanceToSquared(c) < 1e-6) continue;
      const r = rod(a, c, 0.0075, 0.0075, 4);
      this.wireBatch.addM('wire', r.geo, r.m);
    }
    this.batch.build(mats, this.group);
    this.wireBatch.build(mats, this.group, { shadows: false, receive: false });
    const pools: Pool[] = [...this.poolSpecs];
    for (const p of this.pools) pools.push({ x: p.x, z: p.z, dx: 1, dz: 0, ra: p.r, rb: p.r, yRoad: p.y - 0.03, color: POOL_COLOR.led, strength: 0.7 });
    for (const p of pools) {
      const small = p.ra < 8;
      const hwy = p.ra > 14;
      addFieldLamp({ x: p.x, z: p.z, h: small ? 4.4 : hwy ? 14 : 8.6, power: (p.strength ?? 1) * (small ? 0.9 : hwy ? 0.75 : 1), warm: hwy ? 0.18 : p.color === POOL_COLOR.hps ? 1 : 0, reach: small ? 15 : hwy ? 62 : Math.max(26, p.ra * 1.6), falloff: hwy ? 1.05 : undefined });
    }
    parent.add(this.group);
    return { group: this.group, nightMats, poolMat: null };
  }
}

export interface TreeSpotLike {
  x: number;
  z: number;
  scale?: number;
}

/** Night factor (0 day … 1 night): legacy glows + the street library emissives and light pools. */
export function furnitureNight(res: FurnitureResult, f: number): void {
  for (const m of res.nightMats) m.emissiveIntensity = f * (m.userData.night ?? 1);
  streetNight(f);
}

export { mulberry32 };
