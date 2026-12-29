/**
 * Human figure shared by pedestrians and cyclists.
 *
 * Each figure is ONE skinned mesh (one draw call, plus a cheaper LOD mesh on
 * the same skeleton) built by src/traffic/people/: lofted body and clothing
 * with realistic proportions (~7.6 heads), October-Toronto wardrobe, hair,
 * hats, bags and hand props, a face-tile head. Geometry is cached by shape
 * and shared between figures; only the vertex-colour buffer is per person.
 *
 * The original interface is kept: `root`, limb handles (now bones), `walk`
 * and `pedal`; the extras (`tick`, `stride`, `setDistance`, `rain`) let the
 * systems drive foot-planted gaits, idle weight shifts and LOD.
 */

import * as THREE from 'three';
import { B, buildBones, boneInverses } from './people/rig';
import { randomLook, recolourLook, shapeKey, Region, type LookOpts, type PersonLook } from './people/look';
import { buildShape, type PersonShape } from './people/body';
import { PersonAnimator, type BikeFit } from './people/anim';
import { peopleMaterial } from './people/material';

export type { BikeFit } from './people/anim';
export type { PersonLook } from './people/look';

export interface Figure {
  root: THREE.Group;
  armL: THREE.Object3D;
  armR: THREE.Object3D;
  legL: THREE.Object3D;
  legR: THREE.Object3D;
  torso: THREE.Object3D;
  /** Walk cycle (phase in radians, 2π per stride) blended with the idle stance by `amount`. */
  walk(phase: number, amount: number, speed?: number): void;
  /**
   * Seated pedalling pose from a crank angle (0 = right pedal at 12 o'clock).
   * `fit` is in the space the root sits in (bike space); `stand` 0..1 blends
   * to straddling the stopped bike with both feet down.
   */
  pedal(crank: number, fit?: BikeFit, stand?: number): void;
  /** Advance idle micro-motion (weight shifts, glances, breathing). */
  tick(dt: number): void;
  /** Stride length (m per 2π of walk phase) at a speed — advance phase by 2π·v·dt / stride(v). */
  stride(speed: number): number;
  /** Pick the LOD for a camera distance (metres). */
  setDistance(dist: number): void;
  /** Rain: umbrellas go up. */
  setRain(on: boolean): void;
  readonly look: PersonLook;
  /** Standing height (crown), metres. */
  readonly height: number;
  /** Proportions a bike fit needs (metres, at this figure's size). */
  readonly rider: { height: number; hipH: number; torso: number; arm: number };
}

const shapeCache = new Map<string, PersonShape>();
/** LOD switch distances (m) and the distance past which figures stop casting shadows. */
const LOD1_DIST = 24;
const LOD2_DIST = 58;
const SHADOW_DIST = 34;
/**
 * Distinct pedestrian outfit cuts built per session. Each new cut costs
 * ~50 ms of lofting; past the cap a new pedestrian reuses a built cut with
 * fresh colours, skin and stature (see recolourLook), which is free.
 */
const PED_SHAPE_CAP = 28;
const pedCuts: PersonLook[] = [];
const _c = new THREE.Color();

/** Fill a Uint16 colour buffer from a person's palette and the shape's per-vertex region/shade. */
function colourBuffer(shape: PersonShape, lod: number, look: PersonLook): THREE.BufferAttribute {
  const { region, shade } = shape.lods[lod];
  const lin: number[] = [];
  for (let r = 0; r < Region.COUNT; r++) {
    _c.setHex(look.colors[r] ?? 0x808080);
    lin.push(_c.r, _c.g, _c.b);
  }
  const n = region.length;
  const arr = new Uint16Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = region[i] * 3;
    const s = shade[i] * 65535;
    arr[i * 3] = Math.min(65535, lin[k] * s);
    arr[i * 3 + 1] = Math.min(65535, lin[k + 1] * s);
    arr[i * 3 + 2] = Math.min(65535, lin[k + 2] * s);
  }
  return new THREE.BufferAttribute(arr, 3, true);
}

/** Build a person from an explicit look. */
export function buildPerson(look: PersonLook, seed = 1): Figure {
  const key = shapeKey(look);
  let shape = shapeCache.get(key);
  if (!shape) {
    shape = buildShape(look);
    shapeCache.set(key, shape);
  }
  const root = new THREE.Group();
  root.name = 'person';
  const scale = look.height / shape.refHeight;
  root.scale.setScalar(scale);
  const bones = buildBones(shape.dims);
  root.add(bones[0]);
  const skeleton = new THREE.Skeleton(bones, boneInverses(shape.dims));
  const mat = peopleMaterial();
  const meshes: THREE.SkinnedMesh[] = shape.lods.map((l, i) => {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv', 'pbr', 'skinIndex', 'skinWeight']) g.setAttribute(name, l.geo.getAttribute(name));
    g.setIndex(l.geo.getIndex());
    g.setAttribute('color', colourBuffer(shape!, i, look));
    const H = shape!.refHeight;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, H * 0.55, 0), H * 0.75 + (look.prop === 'umbrella' ? 0.6 : 0));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.9, 0, -0.9), new THREE.Vector3(0.9, H + 0.8, 0.9));
    const m = new THREE.SkinnedMesh(g, mat);
    m.boundingSphere = g.boundingSphere.clone();
    m.boundingBox = g.boundingBox.clone();
    m.bind(skeleton, new THREE.Matrix4());
    m.castShadow = true;
    m.receiveShadow = true;
    m.visible = i === 0;
    root.add(m);
    return m;
  });
  const anim = new PersonAnimator(bones, shape.dims, look, shape.armOut, seed);
  const d = shape.dims;
  const rider = {
    height: look.height,
    hipH: d.joints[B.pelvis].y * scale,
    torso: (d.joints[B.upperArmL].y - d.joints[B.pelvis].y) * scale,
    arm: (d.upperArmLen + d.forearmLen + 0.45 * d.handLen) * scale,
  };
  // the fit arrives in bike space; the animator works in (scaled) root space
  const localFit: BikeFit = { seat: new THREE.Vector3(), bb: new THREE.Vector3(), crankLen: 0, pedalX: 0, gripL: new THREE.Vector3(), gripR: new THREE.Vector3(), lean: 0 };
  let lod = 0;
  const fig: Figure = {
    root,
    armL: bones[B.upperArmL],
    armR: bones[B.upperArmR],
    legL: bones[B.thighL],
    legR: bones[B.thighR],
    torso: bones[B.chest],
    look,
    height: look.height,
    rider,
    walk(phase, amount, speed = 1.35) {
      anim.pose(phase, amount, speed / scale);
    },
    pedal(crank, fit, stand = 0) {
      if (!fit) return;
      const inv = 1 / scale;
      localFit.seat.copy(fit.seat).multiplyScalar(inv);
      localFit.bb.copy(fit.bb).multiplyScalar(inv);
      localFit.gripL.copy(fit.gripL).multiplyScalar(inv);
      localFit.gripR.copy(fit.gripR).multiplyScalar(inv);
      localFit.crankLen = fit.crankLen * inv;
      localFit.pedalX = fit.pedalX * inv;
      localFit.lean = fit.lean;
      localFit.standFwd = (fit.standFwd ?? 0.2) * inv;
      anim.pedal(crank, localFit, stand);
    },
    tick(dt) {
      anim.tick(dt);
    },
    stride(speed) {
      return anim.stride(speed / scale) * scale;
    },
    setDistance(dist) {
      // LOD0 for close-ups, LOD1 through chase-camera range, LOD2 (a few
      // hundred pixels of person at most) beyond; far figures stop casting
      const want = dist > LOD2_DIST ? 2 : dist > LOD1_DIST ? 1 : 0;
      if (want !== lod) {
        meshes[lod].visible = false;
        meshes[want].visible = true;
        lod = want;
      }
      const cast = dist < SHADOW_DIST;
      if (meshes[lod].castShadow !== cast) for (const m of meshes) m.castShadow = cast;
    },
    setRain(on) {
      anim.rain = on;
    },
  };
  fig.walk(0, 0);
  return fig;
}

/**
 * Build a random October-Toronto pedestrian (or rider, with `opts`).
 * `scale` is kept for API compatibility; stature now comes from the look.
 */
export function buildFigure(rng: () => number, scale = 1, opts: LookOpts = {}): Figure {
  void scale;
  let look = randomLook(rng, opts);
  const plain = !opts.cyclist && !opts.delivery && opts.child === undefined;
  if (plain && !shapeCache.has(shapeKey(look))) {
    if (pedCuts.length >= PED_SHAPE_CAP) look = recolourLook(rng, pedCuts[Math.floor(rng() * pedCuts.length) % pedCuts.length]);
    else pedCuts.push(look);
  }
  return buildPerson(look, Math.floor(rng() * 1e6));
}

/** Number of distinct body/outfit geometries built so far (diagnostics). */
export function builtShapeCount(): number {
  return shapeCache.size;
}
