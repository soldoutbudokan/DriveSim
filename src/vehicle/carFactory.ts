/**
 * Procedural vehicle visuals (no external assets). One factory builds every
 * vehicle kind in the sim — the player car, AI traffic, transit and emergency
 * vehicles. Passenger cars are parametric shells (shell.ts) dressed with
 * flush LED lamp units, recessed grilles, plates, mirrors and a cabin
 * (passenger.ts), on wheels with alloy faces, discs and calipers
 * (wheels.ts), in clear-coated paint. Three detail levels per car are
 * switched by THREE.LOD. A `CarVisual` wraps the mesh with per-frame light /
 * suspension / steering-wheel animation shared by the player and AI.
 */

import * as THREE from 'three';
import { SHADOW_LAYER } from '../render/sunShadows';
import { noSnow } from '../render/snowCover';
import { canvas } from '../world/materials';
import { clamp, damp, mulberry32 } from '../core/math';
import { CAR_DIMS, type BuiltCar, type CarKind, type CarLightMats } from './vehicleTypes';
import { buildLegacyCar } from './legacyBodies';
import { passengerGeos } from './passenger';
import { wheelGeometry, type RimFinish } from './wheels';
import { carPaint, channel, detailMaterial, glassMaterial, lampMaterial, ontarioPlate, ontarioSerial, type PaintFinish } from './carMaterials';
import { lampAtlas } from './lampArt';
import { livery } from './liveries';
import { policeKit, taxiRoofLight, type Extras } from './extras';
import { fan, heavyKit, type HeavyKit } from './heavy';
import { buildCoach } from './coach';
import { gapTexture } from './panelGaps';
import { SEDAN, HATCH, CROSSOVER, SUV, MINIVAN, TAXI, POLICE, PICKUP, VAN, CUTAWAY, type Design } from './designs';
import type { ShellRes } from './shell';
import { bakedCar, bakedCarMaterial } from './bakedCar';
import { silhouette, silhouettePaint } from './silhouette';

export { CAR_DIMS };
export type { BuiltCar, CarDims, CarKind, CarLightMats } from './vehicleTypes';

/** Body designs per kind (kinds without one fall back to the legacy loft). */
const DESIGNS: Partial<Record<CarKind, Design>> = {
  sedan: SEDAN,
  hatch: HATCH,
  crossover: CROSSOVER,
  suv: SUV,
  minivan: MINIVAN,
  taxi: TAXI,
  police: POLICE,
  pickup: PICKUP,
  van: VAN,
  ambulance: CUTAWAY,
  truck: CUTAWAY,
};

/** LOD switch distances (m): hero detail inside the first, lod1 beyond the second. */
const LOD_NEAR = 13;
const LOD_FAR = 30;
/** Beyond this a car is a silhouette with lamps. */
const LOD_SILHOUETTE = 130;

/**
 * Paint finish by colour: whites/blacks/reds in traffic are mostly solid
 * (non-metallic) paints; greys, silvers and blues are metallic; pearl for
 * a few whites (tri-coat). Unlisted colours default to metallic.
 */
const FINISH: Record<number, PaintFinish> = {
  0xeceeef: 'solid', // Super White / Platinum White
  0xe6e4dc: 'pearl', // pearl white
  0x141518: 'solid', // solid black
  0x1b1d21: 'metallic', // Crystal Black Pearl
  0xb01e23: 'solid', // red
  0x858a8c: 'solid', // Cement / Nardo-style solid grey
};

/** Rim style per colour family (cheap variety). */
function rimFinishFor(seed: number): RimFinish {
  const r = seed % 7;
  return r < 3 ? 'silver' : r < 5 ? 'machined' : r < 6 ? 'gunmetal' : 'black';
}

let carSeq = 1;

const aoCache = new Map<string, THREE.Mesh>();
const NO_SHADOW = new THREE.MeshDepthMaterial({ alphaTest: 2 });

/**
 * Ground-contact occlusion: a soft dark footprint under the car (sky light
 * blocked by the body, darkest under the sills and tires). Keeps cars
 * grounded under overcast skies, at night and outside the sun's shadow map.
 */
function contactShadow(L: number, W: number, axles: readonly number[], track: number): THREE.Mesh {
  const key = `${L}|${W}|${axles.join(',')}|${track}`;
  const hit = aoCache.get(key);
  if (hit) return hit.clone();
  const pad = 0.45;
  const gw = W + pad * 2;
  const gl = L + pad * 2;
  const PX = 96;
  const PZ = Math.round((PX * gl) / gw);
  const [c, g] = canvas(PX, PZ);
  const img = g.createImageData(PX, PZ);
  for (let j = 0; j < PZ; j++) {
    for (let i = 0; i < PX; i++) {
      const x = ((i + 0.5) / PX - 0.5) * gw;
      const z = ((j + 0.5) / PZ - 0.5) * gl;
      // signed distance to the body footprint (rounded rectangle)
      const r = 0.35;
      const qx = Math.abs(x) - (W / 2 - r);
      const qz = Math.abs(z) - (L / 2 - r);
      const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
      let a = 0.58 * Math.pow(1 - Math.min(1, Math.max(0, (d + 0.25) / 0.55)), 1.6);
      // tire contact patches
      for (const az of axles) {
        const tx = Math.abs(x) - track;
        const tz = z + az; // canvas z runs opposite to car z; symmetric enough
        const td = Math.hypot(tx / 0.16, tz / 0.32);
        a = Math.max(a, 0.85 * Math.max(0, 1 - td) ** 1.5);
      }
      // alphaMap reads the green channel: store the occlusion as grey
      const k = (j * PX + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(Math.min(1, a) * 255);
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(gw, gl).rotateX(-Math.PI / 2),
    noSnow(new THREE.MeshStandardMaterial({
      color: 0x0b0c0d,
      alphaMap: t,
      transparent: true,
      depthWrite: false,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })),
  );
  m.position.y = 0.012;
  m.renderOrder = 1;
  m.name = 'contact-shadow';
  // callers flag whole car trees castShadow = true: a depth material that
  // discards every fragment keeps this ground plane out of the shadow maps
  m.customDepthMaterial = NO_SHADOW;
  m.customDistanceMaterial = NO_SHADOW;
  aoCache.set(key, m);
  return m.clone();
}

/**
 * Build a vehicle mesh. The group faces +Z (forward) at rotation.y = 0,
 * sitting on y=0 (wheel contact).
 */
export function buildCar(kind: CarKind, color: number): BuiltCar {
  if (kind === 'schoolbus' || kind === 'firetruck') {
    const rng = mulberry32(carSeq++ * 7919 + 13);
    const plate = new THREE.MeshStandardMaterial({ map: ontarioPlate(ontarioSerial(rng)), roughness: 0.42, metalness: 0 });
    const built = buildCoach(kind, plate);
    built.root.add(contactShadow(built.dims.length, built.dims.width, [], 1));
    return built;
  }
  const design = DESIGNS[kind];
  if (!design) return buildLegacyCar(kind, color);
  return buildPassenger(kind, design, color);
}

function buildPassenger(kind: CarKind, design: Design, color: number): BuiltCar {
  const seq = carSeq++;
  const rng = mulberry32(seq * 7919 + 13);
  const dims = CAR_DIMS[kind];
  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  // commercial vans and cube vans are overwhelmingly fleet white
  if ((kind === 'van' || kind === 'truck') && rng() < 0.75) color = 0xeceeef;
  const fleet = kind === 'taxi' || kind === 'police' || kind === 'ambulance' ? livery(kind, design) : null;
  const finish = fleet ? 'solid' : (FINISH[color] ?? 'metallic');
  const paint = fleet ? carPaint(0xf3f3f1, 'solid', gapTexture(design), fleet.map) : carPaint(color, finish, gapTexture(design));
  const decalMat = fleet
    ? new THREE.MeshStandardMaterial({
        map: fleet.decal,
        transparent: true,
        depthWrite: false,
        roughness: 0.3,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    : null;
  const glass = glassMaterial();
  const detail = detailMaterial();
  const atlas = lampAtlas(design.name, design.dress.headlamp, design.dress.taillamp);
  const lamp = lampMaterial(atlas.map, atlas.mask);
  const plateMat = new THREE.MeshStandardMaterial({
    map: ontarioPlate(ontarioSerial(rng), kind === 'sedan'),
    roughness: 0.42,
    metalness: 0.0,
  });

  // body LOD
  const lod = new THREE.LOD();
  // the hero level (player-car grade, ~40k tris) only for the sedan — the
  // kind the player drives; traffic kinds start at lod0 (≤ 15k tris)
  const hero = kind === 'sedan';
  const levels: Array<[ShellRes, number]> = hero
    ? [
        ['hero', 0],
        ['lod0', LOD_NEAR],
        ['lod1', LOD_FAR],
      ]
    : [
        ['lod0', 0],
        ['lod1', LOD_FAR],
      ];
  let steeringWheel: THREE.Object3D | undefined;
  // plain cars collapse into one baked mesh plus lamps past LOD_FAR
  const baked = !fleet && kind !== 'ambulance' && kind !== 'truck';
  for (const [res, dist] of levels) {
    const g = passengerGeos(design, res);
    const lvl = new THREE.Group();
    if (baked && res === 'lod1') {
      const one = new THREE.Mesh(bakedCar(design), bakedCarMaterial(color));
      one.castShadow = one.receiveShadow = true;
      lvl.add(one, new THREE.Mesh(g.lamp, lamp.mat));
      lod.addLevel(lvl, dist);
      continue;
    }
    const body = new THREE.Mesh(g.paint, paint);
    const det = new THREE.Mesh(g.detail, detail);
    const lmp = new THREE.Mesh(g.lamp, lamp.mat);
    const plt = new THREE.Mesh(g.plate, plateMat);
    const gl = new THREE.Mesh(g.glass, glass);
    body.castShadow = det.castShadow = true;
    body.receiveShadow = det.receiveShadow = lmp.receiveShadow = true;
    gl.renderOrder = 2;
    // seen from the driver's seat only the painted hood remains (see cockpit.ts)
    for (const m of [det, lmp, plt, gl]) m.name = 'cabin-hidden';
    lvl.add(body, det, lmp, plt, gl);
    if (g.decals && decalMat) lvl.add(new THREE.Mesh(g.decals, decalMat));
    if (g.steering && !steeringWheel) {
      const pivot = new THREE.Group();
      pivot.position.copy(g.steering.pos);
      pivot.rotation.x = g.steering.tilt;
      const spin = new THREE.Group();
      spin.add(new THREE.Mesh(g.steering.geo, detail));
      pivot.add(spin);
      pivot.name = 'cabin-hidden';
      chassis.add(pivot);
      steeringWheel = spin;
    }
    lod.addLevel(lvl, dist);
  }
  const heavy = kind === 'ambulance' || kind === 'truck';
  if (!heavy) {
    // end of the block: one silhouette mesh plus the lamps
    const lvl = new THREE.Group();
    const body = new THREE.Mesh(silhouette(design), silhouettePaint(fleet ? 0xf3f3f1 : color));
    body.castShadow = body.receiveShadow = true;
    lvl.add(body, new THREE.Mesh(passengerGeos(design, 'lod1').lamp, lamp.mat));
    lod.addLevel(lvl, LOD_SILHOUETTE);
  }
  chassis.add(lod);
  root.add(
    heavy
      ? contactShadow(dims.length, dims.width, design.dress.axles, design.dress.track)
      : contactShadow(design.shell.L, design.shell.W, design.dress.axles, design.dress.track),
  );

  // wheels: spin group (tire + rim + disc) inside a steer pivot that also carries the caliper
  const dr = design.dress;
  const rimFinish: RimFinish = kind === 'police' ? 'black' : kind === 'van' || kind === 'truck' ? 'steel' : kind === 'ambulance' ? 'silver' : rimFinishFor(seq);
  const wheels: THREE.Object3D[] = [];
  const frontWheels: THREE.Object3D[] = [];
  const wheelLods: Array<[ShellRes, number]> = [['lod0', hero ? LOD_NEAR * 0.8 : 0]];
  if (hero) wheelLods.unshift(['hero', 0]);
  if (!baked) wheelLods.push(['lod1', LOD_FAR * 0.7]);
  // wheel stations: [axle z, half track, facing] — dual rear wheels add an
  // inner wheel mounted back to back with the outer one
  const stations: Array<[number, number, number]> = [];
  for (const z of dr.axles) {
    const rear = z < 0;
    const t = rear && dr.trackR !== undefined ? dr.trackR : dr.track;
    for (const side of [1, -1]) {
      stations.push([z, side * t, side]);
      if (rear && dr.dualRear) stations.push([z, side * (t - dr.wheel.w - 0.03), -side]);
    }
  }
  for (const [z, x, facing] of stations) {
    const pivot = new THREE.Group();
    pivot.position.set(x, dr.wheel.R, z);
    pivot.scale.x = facing;
    const spin = new THREE.LOD();
    // the caliper is fixed to the upright: its own LOD outside the spinning group
    const cal = new THREE.LOD();
    for (const [res, dist] of wheelLods) {
      const wg = wheelGeometry(dr.wheel, res, rimFinish);
      const m = new THREE.Mesh(wg.wheel, detail);
      m.castShadow = true;
      spin.addLevel(m, dist);
      if (wg.caliper) cal.addLevel(new THREE.Mesh(wg.caliper, detail), dist);
      else cal.addLevel(new THREE.Object3D(), dist);
    }
    if (!heavy) {
      const gone = baked ? LOD_FAR : LOD_SILHOUETTE;
      spin.addLevel(new THREE.Object3D(), gone);
      cal.addLevel(new THREE.Object3D(), gone);
    }
    pivot.add(cal);
    pivot.add(spin);
    root.add(pivot);
    wheels.push(spin);
    if (z > 0) frontWheels.push(pivot);
  }

  // fleet add-ons
  let extras: Extras | null = null;
  if (kind === 'taxi') extras = taxiRoofLight(design);
  else if (kind === 'police') extras = policeKit(design);
  if (extras) chassis.add(extras.group);
  let kit: HeavyKit | null = null;
  if (heavy) {
    kit = heavyKit(kind, design, plateMat);
    chassis.add(kit.group);
  }

  const lights: CarLightMats = {
    head: channel(lamp.u.uHead),
    tail: channel(lamp.u.uTail),
    signalL: channel(lamp.u.uSigL),
    signalR: channel(lamp.u.uSigR),
    reverse: channel(lamp.u.uRev),
    drl: channel(lamp.u.uDrl),
    beaconA: extras?.beaconA,
    beaconB: extras?.beaconB,
  };
  if (kit) {
    // box-mounted lamps follow the cab's channels (clearance lamps capped at the tail level)
    const ln = kit.lens;
    lights.tail = fan(lights.tail, [{ m: ln.tail }, { m: ln.markR, cap: 1.2 }, { m: ln.markA, k: 1.4, cap: 1.6 }]);
    lights.signalL = fan(lights.signalL, [{ m: ln.sigL }]);
    lights.signalR = fan(lights.signalR, [{ m: ln.sigR }]);
    lights.reverse = fan(lights.reverse, [{ m: ln.rev }]);
    if (kind === 'ambulance') {
      lights.beaconA = fan(null, [{ m: ln.beaconA }]);
      lights.beaconB = fan(null, [{ m: ln.beaconB }, { m: ln.beaconW, k: 0.7 }]);
    }
  }
  return { root, chassis, wheels, frontWheels, lights, dims, kind, steeringWheel, color };
}

/**
 * Build (and cache) the geometry, textures and lamp atlases of the given
 * kinds up front — call during loading so the first spawn of each traffic
 * kind does not hitch (passenger designs take ~0.2-0.5 s each on a laptop).
 */
export function prewarmCars(
  kinds: CarKind[] = ['sedan', 'crossover', 'suv', 'hatch', 'taxi', 'minivan', 'pickup', 'van', 'truck', 'police', 'ambulance', 'schoolbus'],
): void {
  for (const k of kinds) buildCar(k, 0xeceeef);
}

export interface CarLightState {
  headlights: boolean;
  braking: boolean;
  reversing: boolean;
  signalLeft: boolean;
  signalRight: boolean;
  hazards: boolean;
}

const LEVELS: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
/** Lamp levels for a state: drl, head, tail, reverse, left, right (one shared array). */
export function lampLevels(s: CarLightState, time: number): typeof LEVELS {
  const blinkOn = time % 0.8 < 0.4;
  // Canadian cars run DRLs whenever they're driving; the light guides dim
  // a little when the low beams are on (as most DRL systems do)
  LEVELS[0] = s.headlights ? 2.2 : 3.0;
  LEVELS[1] = s.headlights ? 3.0 : 0;
  LEVELS[2] = s.braking ? 4 : s.headlights ? 1.2 : 0;
  LEVELS[3] = s.reversing ? 2.5 : 0;
  LEVELS[4] = (s.signalLeft || s.hazards) && blinkOn ? 3.2 : 0;
  LEVELS[5] = (s.signalRight || s.hazards) && blinkOn ? 3.2 : 0;
  return LEVELS;
}

/** The design of a kind that can be drawn by the car batch at a distance (plain cars, no livery or box body). */
export function batchDesign(kind: CarKind): Design | null {
  return BATCHED.includes(kind) ? (DESIGNS[kind] ?? null) : null;
}
export const BATCHED: CarKind[] = ['sedan', 'crossover', 'suv', 'hatch', 'minivan', 'pickup', 'van'];

const PROXY_DEPTH = new THREE.MeshDepthMaterial();
const PROXY = new THREE.MeshBasicMaterial();

/**
 * One closed body on wheels casts for the whole car, instead of paint, trim,
 * four wheels and four calipers each in every shadow map.
 */
export function castAsOne(built: BuiltCar): void {
  const design = DESIGNS[built.kind];
  if (!design || built.kind === 'ambulance' || built.kind === 'truck') {
    built.root.traverse((o) => (o.castShadow = o.castShadow || o.type === 'Mesh'));
    return;
  }
  built.root.traverse((o) => (o.castShadow = false));
  const m = new THREE.Mesh(bakedCar(design), PROXY);
  m.name = 'car-shadow';
  m.castShadow = true;
  m.layers.set(SHADOW_LAYER);
  m.customDepthMaterial = PROXY_DEPTH;
  m.userData.cascades = 0b011;
  m.userData.shadowOnly = true;
  built.chassis.add(m);
}

/** Animates a built car: wheel spin/steer, light states, body roll/pitch. */
export class CarVisual {
  readonly built: BuiltCar;
  private roll = 0;
  private pitch = 0;
  private wheelAngle = 0;

  constructor(built: BuiltCar) {
    this.built = built;
  }

  get root(): THREE.Group {
    return this.built.root;
  }

  update(
    dt: number,
    time: number,
    speed: number,
    steer: number,
    lightState: CarLightState,
    gLat = 0,
    gLong = 0,
  ): void {
    const b = this.built;
    this.wheelAngle += (speed / b.dims.wheelRadius) * dt;
    for (const w of b.wheels) w.rotation.x = this.wheelAngle;
    for (const fw of b.frontWheels) fw.rotation.y = steer;
    if (b.steeringWheel) b.steeringWheel.rotation.z = -steer * 2.4;

    // body roll (lean OUT of the turn) and pitch (dive under braking)
    this.roll = damp(this.roll, clamp(gLat * 0.055, -0.07, 0.07), 7, dt);
    this.pitch = damp(this.pitch, clamp(gLong * 0.045, -0.05, 0.05), 7, dt);
    b.chassis.rotation.z = this.roll;
    b.chassis.rotation.x = this.pitch;

    const l = b.lights;
    const v = lampLevels(lightState, time);
    if (l.drl) l.drl.emissiveIntensity = v[0];
    l.head.emissiveIntensity = v[1];
    l.tail.emissiveIntensity = v[2];
    l.reverse.emissiveIntensity = v[3];
    l.signalL.emissiveIntensity = v[4];
    l.signalR.emissiveIntensity = v[5];
  }
}
