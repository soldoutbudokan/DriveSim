/**
 * Human skeleton: bone ids, bind-pose joint positions derived from
 * anthropometric proportions (Drillis & Contini segment ratios, ~7.6 heads
 * tall for adults, bigger heads and shorter legs for children), and the
 * THREE.Bone hierarchy for a SkinnedMesh.
 *
 * Bind pose: standing, facing +z, feet at y = 0, legs and arms hanging
 * straight down (the animation adds abduction), every bone unrotated — so
 * a bone's local X rotation is pitch (negative = swing forward), Z is
 * abduction (positive = toward +x) and Y is twist.
 */

import * as THREE from 'three';

/** Bone ids (indices into the skeleton). */
export const B = {
  root: 0,
  pelvis: 1,
  spine: 2,
  chest: 3,
  neck: 4,
  head: 5,
  upperArmL: 6,
  forearmL: 7,
  handL: 8,
  upperArmR: 9,
  forearmR: 10,
  handR: 11,
  thighL: 12,
  shinL: 13,
  footL: 14,
  thighR: 15,
  shinR: 16,
  footR: 17,
  /** Hand-held prop (phone, cup, umbrella), child of handR. */
  propR: 18,
  /** Shoulder bag pivot, child of chest (pendulum swing). */
  bag: 19,
  COUNT: 20,
} as const;

export const PARENT: readonly number[] = [
  -1, // root
  B.root, // pelvis
  B.pelvis, // spine
  B.spine, // chest
  B.chest, // neck
  B.neck, // head
  B.chest, // upperArmL
  B.upperArmL,
  B.forearmL,
  B.chest, // upperArmR
  B.upperArmR,
  B.forearmR,
  B.pelvis, // thighL
  B.thighL,
  B.shinL,
  B.pelvis, // thighR
  B.thighR,
  B.shinR,
  B.handR, // propR
  B.chest, // bag
];

/** Continuous body parameters (all derived from a PersonLook). */
export interface BodyParams {
  /** Standing height to the crown, metres (hair excluded). */
  height: number;
  /** 0 = male build, 1 = female build (proportions only). */
  fem: number;
  /** 0 = adult … 1 = ~7-year-old proportions. */
  child: number;
  /** Girth multiplier (0.9 slim … 1.3 heavy). */
  girth: number;
}

/** Bind-pose joints and segment dimensions, metres. */
export interface BodyDims {
  p: BodyParams;
  /** Adult-equivalent scale (body below the chin), H_adult / 1.75. */
  s: number;
  /** Head height chin → crown. */
  headH: number;
  /** Head half width / half depth. */
  headW: number;
  headD: number;
  chinY: number;
  joints: THREE.Vector3[];
  thighLen: number;
  shinLen: number;
  upperArmLen: number;
  forearmLen: number;
  handLen: number;
  /** Ankle height above the sole. */
  ankleH: number;
  /** Heel distance behind / ball of foot ahead of the ankle. */
  heelBack: number;
  ballFwd: number;
  toeFwd: number;
  hipHalf: number;
  shoulderHalf: number;
}

export function bodyDims(p: BodyParams): BodyDims {
  const H = p.height;
  // children: head ~1/6 of height at 7 years vs ~1/7.6 adult, legs relatively shorter
  const headFrac = 0.131 + 0.045 * p.child;
  const headH = H * headFrac;
  const chinY = H - headH;
  // adult-equivalent height whose chin sits at chinY (adult chin = 0.869 H)
  const Ha = chinY / 0.869;
  const s = Ha / 1.75;
  const f = p.fem;
  const legShort = 1 - 0.05 * p.child;
  const hipY = 0.53 * Ha * legShort;
  const kneeY = 0.285 * Ha * legShort;
  const ankleH = 0.045 * Ha;
  const hipHalf = (0.05 + 0.004 * f) * Ha;
  const shoulderHalf = (0.106 - 0.009 * f) * Ha * (1 + 0.04 * (p.girth - 1));
  const shY = 0.808 * Ha;
  const elbowY = 0.632 * Ha;
  const wristY = 0.487 * Ha;
  const j: THREE.Vector3[] = [];
  const set = (b: number, x: number, y: number, z: number): void => {
    j[b] = new THREE.Vector3(x, y, z);
  };
  set(B.root, 0, 0, 0);
  set(B.pelvis, 0, hipY, 0);
  set(B.spine, 0, 0.6 * Ha, -0.005 * Ha);
  set(B.chest, 0, 0.71 * Ha, -0.008 * Ha);
  set(B.neck, 0, 0.818 * Ha, -0.018 * Ha);
  set(B.head, 0, chinY + headH * 0.18, -0.01 * Ha);
  set(B.upperArmL, shoulderHalf, shY, -0.02 * Ha);
  set(B.forearmL, shoulderHalf, elbowY, -0.02 * Ha);
  set(B.handL, shoulderHalf, wristY, -0.02 * Ha);
  set(B.upperArmR, -shoulderHalf, shY, -0.02 * Ha);
  set(B.forearmR, -shoulderHalf, elbowY, -0.02 * Ha);
  set(B.handR, -shoulderHalf, wristY, -0.02 * Ha);
  set(B.thighL, hipHalf, hipY, 0);
  set(B.shinL, hipHalf, kneeY, 0);
  set(B.footL, hipHalf, ankleH, 0);
  set(B.thighR, -hipHalf, hipY, 0);
  set(B.shinR, -hipHalf, kneeY, 0);
  set(B.footR, -hipHalf, ankleH, 0);
  set(B.propR, -shoulderHalf, wristY - 0.075 * Ha, 0);
  set(B.bag, shoulderHalf * 0.75, 0.82 * Ha, -0.02 * Ha);
  return {
    p,
    s,
    headH,
    headW: headH * (0.33 + 0.02 * p.child),
    headD: headH * (0.43 - 0.01 * p.child),
    chinY,
    joints: j,
    thighLen: hipY - kneeY,
    shinLen: kneeY - ankleH,
    upperArmLen: shY - elbowY,
    forearmLen: elbowY - wristY,
    handLen: 0.108 * Ha,
    ankleH,
    heelBack: 0.031 * Ha,
    ballFwd: 0.075 * Ha,
    toeFwd: 0.112 * Ha,
    hipHalf,
    shoulderHalf,
  };
}

/** Build the bone hierarchy at the bind pose; bone 0 is the root. */
export function buildBones(d: BodyDims): THREE.Bone[] {
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < B.COUNT; i++) {
    const b = new THREE.Bone();
    const par = PARENT[i];
    const jp = d.joints[i];
    if (par >= 0) b.position.subVectors(jp, d.joints[par]);
    else b.position.copy(jp);
    bones.push(b);
    if (par >= 0) bones[par].add(b);
  }
  return bones;
}

/** Bind-pose inverse matrices for a joint table (identity rotations). */
export function boneInverses(d: BodyDims): THREE.Matrix4[] {
  return d.joints.map((jp) => new THREE.Matrix4().makeTranslation(-jp.x, -jp.y, -jp.z));
}
