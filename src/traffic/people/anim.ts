/**
 * Procedural animation for the person rig.
 *
 * Walk: foot-planted gait. Each foot follows a stance/swing trajectory in
 * body space (stance ≈ 62 % of the cycle, the foot moving back at exactly
 * walking speed so it never slides; swing on a cycloid with a lift and the
 * heel-strike → foot-flat → heel-rise → toe-off rotation about heel and
 * ball), and analytic two-bone IK places hips, knees and ankles. On top:
 * pelvis bob derived from leg geometry (lowest at double support), lateral
 * sway over the stance foot, pelvic yaw and drop, counter-rotating thorax,
 * stabilised head, arm swing opposite the legs with a per-person amplitude
 * and elbow flexion that grows on the forward swing.
 *
 * Idle: contrapposto weight shift that switches sides every few seconds,
 * relaxed free knee, breathing, postural sway, look-around (or eyes down at
 * a phone), hands hanging / in pockets / holding a phone or a coffee.
 *
 * Pedal: pelvis on the saddle, torso leaning to the bars, leg IK to the
 * pedals with ankling, arm IK to the grips.
 *
 * No allocations per frame: every temporary is module-level scratch.
 */

import * as THREE from 'three';
import { B, PARENT as PARENT_OF, type BodyDims } from './rig';
import type { PersonLook, Pose } from './look';

/** Where a rider's contact points are, in the figure's root space (bike space). */
export interface BikeFit {
  /** Top of the saddle (sit-bone contact). */
  seat: THREE.Vector3;
  /** Bottom-bracket centre. */
  bb: THREE.Vector3;
  crankLen: number;
  /** Lateral offset of each pedal's centre. */
  pedalX: number;
  /** Hand positions on the grips. */
  gripL: THREE.Vector3;
  gripR: THREE.Vector3;
  /** Torso lean from vertical, radians (upright city bike ~0.3, road ~0.8). */
  lean: number;
  /** Stopped: how far ahead of the sit-bone point the pelvis stands (m). */
  standFwd?: number;
}

const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const sm = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const frac = (x: number): number => x - Math.floor(x);
/** Foot pitch at toe-off (rad). */
const PMAX = 0.95;

// scratch
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _t = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _pelvisQ = new THREE.Quaternion();
const _chestQ = new THREE.Quaternion();
const _chestP = new THREE.Vector3();
/** IK pole (kept apart from the scratch vectors armIK itself uses). */
const _pole = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Full set of joint parameters one frame of animation produces (blendable). */
class PoseVals {
  px = 0;
  py = 0;
  pz = 0;
  pYaw = 0;
  pRoll = 0;
  pTilt = 0;
  sYaw = 0;
  sRoll = 0;
  sPitch = 0;
  cYaw = 0;
  cRoll = 0;
  cPitch = 0;
  nYaw = 0;
  nPitch = 0;
  hYaw = 0;
  hPitch = 0;
  hRoll = 0;
  /** Ankle targets (root space) + foot pitch / yaw, per side (0 = L, 1 = R). */
  ax = [0, 0];
  ay = [0, 0];
  az = [0, 0];
  fp = [0, 0];
  fy = [0, 0];
  /** Arm angles per side: upper pitch / abduction / twist, elbow flex, wrist pitch. */
  uaP = [0, 0];
  uaA = [0, 0];
  uaT = [0, 0];
  el = [0, 0];
  wr = [0, 0];
  bagSwing = 0;

  lerpFrom(a: PoseVals, b: PoseVals, t: number): void {
    const keys = ['px', 'py', 'pz', 'pYaw', 'pRoll', 'pTilt', 'sYaw', 'sRoll', 'sPitch', 'cYaw', 'cRoll', 'cPitch', 'nYaw', 'nPitch', 'hYaw', 'hPitch', 'hRoll', 'bagSwing'] as const;
    for (const k of keys) this[k] = lerp(a[k], b[k], t);
    const arr = ['ax', 'ay', 'az', 'fp', 'fy', 'uaP', 'uaA', 'uaT', 'el', 'wr'] as const;
    for (const k of arr) for (let i = 0; i < 2; i++) this[k][i] = lerp(a[k][i], b[k][i], t);
  }
}

export class PersonAnimator {
  readonly bones: THREE.Bone[];
  readonly d: BodyDims;
  private readonly look: PersonLook;
  private readonly armOut: number;
  private readonly L: number;
  private readonly l1: number;
  private readonly l2: number;
  private readonly ua: number;
  private readonly fa: number;
  // personality
  private readonly swing: number;
  private readonly stepHalf: number;
  private readonly toeOut: number;
  private readonly sway: number;
  private readonly hipRoll: number;
  private readonly lean: number;
  private readonly seed: number;
  /** Current idle posture and whether the umbrella is up. */
  idlePose: Pose;
  rain = false;
  // idle state
  private time = 0;
  private wSide = 1;
  private wTarget = 1;
  private nextShift = 3;
  private lookYaw = 0;
  private lookTarget = 0;
  private lookPitch = 0.04;
  private nextLook = 1;
  private walkPose = new PoseVals();
  private idleVals = new PoseVals();
  private out = new PoseVals();

  constructor(bones: THREE.Bone[], d: BodyDims, look: PersonLook, armOut: number, seed: number) {
    this.bones = bones;
    this.d = d;
    this.look = look;
    this.armOut = armOut;
    this.l1 = d.thighLen;
    this.l2 = d.shinLen;
    this.L = d.thighLen + d.shinLen;
    this.ua = d.upperArmLen;
    this.fa = d.forearmLen;
    const r = (k: number): number => frac(Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453);
    this.seed = seed;
    this.swing = look.armSwing;
    this.stepHalf = d.hipHalf * (0.55 + 0.25 * r(1));
    this.toeOut = 0.06 + 0.09 * r(2);
    this.sway = (0.018 + 0.012 * look.fem) * d.s * (0.8 + 0.4 * r(3));
    this.hipRoll = (0.045 + 0.03 * look.fem) * (0.8 + 0.4 * r(4));
    this.lean = 0.02 + 0.05 * r(5);
    this.idlePose = look.idle;
    this.time = r(6) * 20;
    this.wTarget = r(7) < 0.5 ? 1 : -1;
    this.wSide = this.wTarget;
    this.nextShift = 2 + r(8) * 8;
  }

  /** Stride length (metres per full gait cycle) at a walking speed. */
  stride(speed: number): number {
    return (this.L / 0.85) * (0.78 + 0.48 * clamp(speed, 0.3, 2.2));
  }

  /** Advance idle clocks (weight shifts, glances). */
  tick(dt: number): void {
    this.time += dt;
    this.nextShift -= dt;
    if (this.nextShift <= 0) {
      this.wTarget = -this.wTarget;
      this.nextShift = 4 + 9 * frac(Math.sin(this.time * 3.7 + this.seed) * 9871.3);
    }
    this.wSide += (this.wTarget - this.wSide) * (1 - Math.exp(-dt * 2.2));
    this.nextLook -= dt;
    if (this.nextLook <= 0) {
      const r = frac(Math.sin(this.time * 7.1 + this.seed * 3) * 4517.7);
      this.lookTarget = r < 0.45 ? 0 : (r - 0.725) * 1.6;
      this.nextLook = 1.5 + 5 * frac(r * 91.7);
    }
    this.lookYaw += (this.lookTarget - this.lookYaw) * (1 - Math.exp(-dt * 3));
  }

  /* ---------------- gait ---------------- */

  private gait(phase: number, speed: number, P: PoseVals): void {
    const d = this.d;
    const p = frac(phase / TAU);
    const v = clamp(speed, 0.3, 2.2);
    const S = this.stride(v);
    const D = clamp(0.64 - 0.04 * (v - 1.2), 0.56, 0.7);
    const ah = d.ankleH;
    const a = 0.215 * S;
    const L = this.L;
    const amp = clamp(v / 1.35, 0.4, 1.4);

    // pelvis: bob from leg geometry, sway over the stance foot, yaw, drop, tilt
    const [, hsY] = this.pivotOffset(-0.24);
    const yMs = ah + 0.993 * L;
    const yDs = ah + hsY + Math.sqrt(Math.max(0, (0.997 * L) ** 2 - a * a));
    const bounce = clamp(yMs - yDs, 0.008, 0.055);
    P.py = yMs - bounce * (0.5 + 0.5 * Math.cos(2 * TAU * (p - 0.03)));
    // foot trajectories
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const q = frac(p + (i === 0 ? 0 : 0.5));
      let z: number;
      let lift = 0;
      let pitch: number;
      let ox: number;
      let oy: number;
      if (q < D) {
        z = a - S * q;
        if (q < 0.08) pitch = lerp(-0.24, 0, sm(q / 0.08));
        else if (q < 0.3) pitch = 0;
        else pitch = PMAX * Math.pow((q - 0.3) / (D - 0.3), 1.7);
        [ox, oy] = this.pivotOffset(pitch);
      } else {
        const u = (q - D) / (1 - D);
        z = a + S * (u - Math.sin(TAU * u) / TAU) - S * q;
        lift = 0.07 * (L / 0.85) * Math.sin(Math.PI * Math.pow(u, 0.75)) * amp;
        pitch = u < 0.35 ? lerp(PMAX, 0.1, sm(u / 0.35)) : lerp(0.1, -0.24, sm((u - 0.35) / 0.65));
        const [tx, ty] = this.pivotOffset(PMAX);
        const [hx, hy] = this.pivotOffset(-0.24);
        const k = sm(u);
        ox = lerp(tx, hx, k);
        oy = lerp(ty, hy, k);
        // knee-driven clearance: the swing knee flexes ~57-60° early in swing
        // (gait data), so never let the ankle hang lower than that allows
        const flexMin = u < 0.25 ? lerp(0.36, 1.0, sm(u / 0.25)) : lerp(1.0, 0.06, sm((u - 0.25) / 0.75));
        const dmax = L * Math.cos(flexMin / 2);
        const dz = z + ox;
        const dx = side * (this.stepHalf - d.hipHalf);
        const h2 = dmax * dmax - dz * dz - dx * dx;
        if (h2 > 0) {
          const yMin = P.py - Math.sqrt(h2);
          const yNow = ah + lift + oy;
          if (yNow < yMin) lift += yMin - yNow;
        }
      }
      P.ax[i] = side * this.stepHalf;
      P.ay[i] = ah + lift + oy;
      P.az[i] = z + ox;
      P.fp[i] = pitch;
      P.fy[i] = side * this.toeOut;
    }
    P.px = this.sway * Math.sin(TAU * p) * (0.7 + 0.3 * amp);
    P.pz = 0;
    const yawA = 0.075 * amp;
    P.pYaw = -yawA * Math.cos(TAU * p);
    P.pRoll = this.hipRoll * Math.sin(TAU * (p - 0.02)) * 0.8;
    P.pTilt = 0.05 + 0.015 * Math.cos(2 * TAU * p);
    // thorax counter-rotation and posture
    const chestYawWorld = 0.6 * yawA * Math.cos(TAU * p);
    P.sYaw = 0.5 * (chestYawWorld - P.pYaw);
    P.cYaw = 0.5 * (chestYawWorld - P.pYaw);
    P.sRoll = -0.55 * P.pRoll;
    P.cRoll = -0.3 * P.pRoll;
    P.sPitch = this.lean + 0.02 * amp;
    P.cPitch = 0.01 * Math.cos(2 * TAU * (p - 0.1));
    // head steady: undo the thorax yaw and lean
    P.nYaw = -0.45 * chestYawWorld;
    P.hYaw = -0.45 * chestYawWorld;
    P.nPitch = -0.5 * (P.sPitch + P.pTilt * 0.5);
    P.hPitch = -0.3 * (P.sPitch + P.pTilt * 0.5) + 0.04;
    P.hRoll = -0.2 * (P.sRoll + P.cRoll + P.pRoll);
    // arms: opposite the legs (left arm back at left heel strike)
    const sw = 0.3 * this.swing * amp;
    for (let i = 0; i < 2; i++) {
      const c = Math.cos(TAU * (p - 0.035) + (i === 0 ? 0 : Math.PI));
      P.uaP[i] = sw * c + 0.04;
      P.uaA[i] = this.armOut + 0.015;
      P.uaT[i] = 0;
      P.el[i] = 0.16 + 0.4 * this.swing * amp * Math.max(0, -c) + 0.06 * Math.max(0, c);
      P.wr[i] = 0.05;
    }
    P.bagSwing = 0.1 * Math.sin(TAU * (2 * p - 0.15));
    this.heldArms(P, true);
  }

  /**
   * Ankle displacement (z, y) from its flat-foot position when the foot rolls
   * to `pitch` (toes-down positive): about the heel for negative pitch; for
   * positive pitch first about the ball of the foot, then over the toe tip.
   */
  private pivotOffset(pitch: number, _pivot?: 'heel' | 'ball'): [number, number] {
    const ah = this.d.ankleH;
    // R(p)·(y, z) = (y cos − z sin, y sin + z cos)
    const rot = (y: number, z: number, p: number): [number, number] => [y * Math.cos(p) - z * Math.sin(p), y * Math.sin(p) + z * Math.cos(p)];
    if (pitch <= 0) {
      const [ry, rz] = rot(-ah, -this.d.heelBack, pitch);
      return [-this.d.heelBack - rz, -ah - ry];
    }
    const BALL = 0.42;
    const pb = Math.min(pitch, BALL);
    const by = -ah;
    const bz = this.d.ballFwd;
    // ankle after rolling about the ball: A1 = B + R(pb)(A0 − B), A0 = 0
    let [ay, az] = rot(-by, -bz, pb);
    ay += by;
    az += bz;
    if (pitch <= BALL) return [az, ay];
    // toe tip after the first roll, then roll the rest about it
    const ty0 = -ah + 0.01;
    const tz0 = this.d.toeFwd + 0.01 * this.d.s;
    let [ty, tz] = rot(ty0 - by, tz0 - bz, pb);
    ty += by;
    tz += bz;
    let [ry, rz] = rot(ay - ty, az - tz, pitch - pb);
    ry += ty;
    rz += tz;
    return [rz, ry];
  }

  /* ---------------- idle ---------------- */

  private idle(P: PoseVals): void {
    const d = this.d;
    const t = this.time;
    const w = this.wSide; // +1 weight on the left leg
    const ah = d.ankleH;
    const roll = 0.04 * w;
    P.px = 0.032 * d.s * w + 0.004 * Math.sin(t * 0.63 + this.seed);
    P.pz = 0.005 * Math.sin(t * 0.41 + this.seed * 2);
    P.py = ah + 0.995 * this.L - d.hipHalf * Math.abs(Math.sin(roll)) * 0.5;
    P.pYaw = 0.06 * w;
    P.pRoll = roll;
    P.pTilt = 0.04;
    P.sYaw = -0.03 * w;
    P.cYaw = -0.03 * w;
    P.sRoll = -0.5 * roll;
    P.cRoll = -0.35 * roll;
    const breath = Math.sin((t * TAU) / 4.3 + this.seed);
    P.sPitch = 0.015;
    P.cPitch = 0.01 * breath;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const weight = side === Math.sign(w || 1);
      const k = Math.abs(w);
      // weight foot under the hip; free foot out and forward, heel slightly up
      P.ax[i] = side * d.hipHalf * (weight ? 0.95 : lerp(1, 1.5, k));
      P.az[i] = weight ? -0.01 : lerp(0, 0.075, k) * d.s;
      P.fp[i] = weight ? 0 : 0.05 * k;
      const [, oy] = this.pivotOffset(P.fp[i]);
      P.ay[i] = ah + oy;
      P.fy[i] = side * (weight ? this.toeOut : this.toeOut + 0.18 * k);
    }
    const phone = this.idlePose === 'phone';
    P.nYaw = phone ? 0 : 0.45 * this.lookYaw - 0.5 * (P.pYaw + P.sYaw + P.cYaw);
    P.hYaw = phone ? 0 : 0.55 * this.lookYaw - 0.4 * (P.pYaw + P.sYaw + P.cYaw);
    P.nPitch = phone ? 0.3 : 0.02;
    P.hPitch = phone ? 0.32 : this.lookPitch + 0.015 * Math.sin(t * 0.7);
    P.hRoll = -0.4 * (P.pRoll + P.sRoll + P.cRoll) + 0.03 * Math.sin(t * 0.37 + this.seed);
    for (let i = 0; i < 2; i++) {
      P.uaA[i] = this.armOut + 0.03;
      P.uaP[i] = 0.03 + 0.015 * breath;
      P.uaT[i] = 0;
      P.el[i] = 0.14;
      P.wr[i] = 0.08;
    }
    if (this.idlePose === 'pockets') {
      for (let i = 0; i < 2; i++) {
        P.uaP[i] = 0.12;
        P.uaA[i] = this.armOut + 0.09;
        P.uaT[i] = (i === 0 ? 1 : -1) * 0.35;
        P.el[i] = 0.6;
        P.wr[i] = 0.25;
      }
    }
    P.bagSwing = 0;
    this.heldArms(P, false);
  }

  /** Arms busy with a prop override the swing (phone, coffee, open umbrella). */
  private heldArms(P: PoseVals, walking: boolean): void {
    const prop = this.look.prop;
    const R = 1;
    if (prop === 'umbrella' && this.rain) {
      P.uaP[R] = -0.32;
      P.uaA[R] = 0.12 + this.armOut * 0.3;
      P.uaT[R] = 0.25;
      P.el[R] = 1.55;
    } else if (prop === 'phone' && (this.idlePose === 'phone' || walking)) {
      P.uaP[R] = -0.12;
      P.uaA[R] = this.armOut * 0.6;
      P.uaT[R] = 0.55;
      P.el[R] = 1.55;
      if (!walking) {
        P.uaP[0] = -0.08;
        P.uaA[0] = this.armOut * 0.6;
        P.uaT[0] = -0.5;
        P.el[0] = 1.35;
      }
      P.nPitch = Math.max(P.nPitch, walking ? 0.18 : 0.3);
      P.hPitch = Math.max(P.hPitch, walking ? 0.2 : 0.32);
    } else if (prop === 'coffee') {
      P.uaP[R] = walking ? 0.05 + P.uaP[R] * 0.3 : -0.02;
      P.uaA[R] = this.armOut + 0.03;
      P.uaT[R] = 0.2;
      P.el[R] = 1.25;
    }
  }

  /* ---------------- apply ---------------- */

  /** Walk/idle blend: phase in radians (2π per stride), amount 0 = standing, 1 = walking. */
  pose(phase: number, amount: number, speed: number): void {
    const a = clamp(amount, 0, 1);
    if (a > 0.001) this.gait(phase, speed, this.walkPose);
    if (a < 0.999) this.idle(this.idleVals);
    if (a >= 0.999) this.apply(this.walkPose);
    else if (a <= 0.001) this.apply(this.idleVals);
    else {
      this.out.lerpFrom(this.idleVals, this.walkPose, sm(a));
      this.apply(this.out);
    }
  }

  private setQ(b: number, x: number, y: number, z: number, order: THREE.EulerOrder = 'YXZ'): void {
    _e.set(x, y, z, order);
    this.bones[b].quaternion.setFromEuler(_e);
  }

  private apply(P: PoseVals): void {
    const bn = this.bones;
    const d = this.d;
    bn[B.pelvis].position.set(P.px, P.py, P.pz);
    this.setQ(B.pelvis, P.pTilt, P.pYaw, P.pRoll, 'YZX');
    this.setQ(B.spine, P.sPitch, P.sYaw, P.sRoll);
    this.setQ(B.chest, P.cPitch, P.cYaw, P.cRoll);
    this.setQ(B.neck, P.nPitch, P.nYaw, 0);
    this.setQ(B.head, P.hPitch, P.hYaw, P.hRoll);
    // legs
    _pelvisQ.copy(bn[B.pelvis].quaternion);
    for (let i = 0; i < 2; i++) {
      _t.set(P.ax[i], P.ay[i], P.az[i]);
      this.legIK(i, _t, P.fp[i], P.fy[i]);
    }
    // arms
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const ua = i === 0 ? B.upperArmL : B.upperArmR;
      const fa = i === 0 ? B.forearmL : B.forearmR;
      const hd = i === 0 ? B.handL : B.handR;
      // pitch about x (positive = back), abduction about z (outward), twist about y
      this.setQ(ua, P.uaP[i], P.uaT[i], side * P.uaA[i], 'ZXY');
      this.setQ(fa, -P.el[i], 0, 0);
      this.setQ(hd, -P.wr[i], 0, -side * 0.05);
    }
    this.propPose(P);
    this.setQ(B.bag, P.bagSwing * 0.5, 0, -P.bagSwing * 0.3);
    void d;
  }

  /** Keep hand props sensible: cup upright, umbrella shaft vertical, phone facing the eyes. */
  private propPose(P: PoseVals): void {
    const prop = this.look.prop;
    const bn = this.bones;
    const pr = bn[B.propR];
    if (prop === 'none') return;
    const show = prop !== 'umbrella' || this.rain;
    pr.scale.setScalar(show ? 1 : 0.0001);
    if (!show) return;
    // hand world (root-space) orientation → aim the hand so the prop axis is where we want it
    if (prop === 'umbrella' || prop === 'coffee') {
      const hd = bn[B.handR];
      // parent orientation of the hand in root space
      this.rootQuat(B.forearmR, _q);
      // desired: the grip axis (hand-space +z: umbrella shaft, cup axis) → world up
      const axis = _v.set(0, 0, 1);
      _qi.copy(_q).invert();
      _v2.copy(UP).applyQuaternion(_qi); // up, in forearm space
      _q2.setFromUnitVectors(axis, _v2.normalize());
      hd.quaternion.copy(_q2);
      void P;
    } else if (prop === 'phone') {
      const hd = bn[B.handR];
      hd.quaternion.setFromEuler(_e.set(-0.25, 0.25, 0.45, 'YXZ'));
    }
  }

  /** Root-space orientation of a bone from its local quaternions (bind rotations are identity). */
  private rootQuat(b: number, out: THREE.Quaternion): THREE.Quaternion {
    const chain: number[] = [];
    let i = b;
    while (i > 0) {
      chain.push(i);
      i = PARENT_OF[i];
    }
    out.identity();
    for (let k = chain.length - 1; k >= 0; k--) out.multiply(this.bones[chain[k]].quaternion);
    return out;
  }

  /** Root-space position of a bone's joint (walks the chain). */
  private rootPos(b: number, out: THREE.Vector3): THREE.Vector3 {
    const chain: number[] = [];
    let i = b;
    while (i >= 0) {
      chain.push(i);
      i = PARENT_OF[i];
    }
    out.set(0, 0, 0);
    _q3.identity();
    for (let k = chain.length - 1; k >= 0; k--) {
      const bone = this.bones[chain[k]];
      _v3.copy(bone.position).applyQuaternion(_q3);
      out.add(_v3);
      _q3.multiply(bone.quaternion);
    }
    return out;
  }

  /** Two-bone leg IK: ankle at `target` (root space), foot pitch/yaw in root space. */
  private legIK(i: number, target: THREE.Vector3, footPitch: number, footYaw: number): void {
    const bn = this.bones;
    const th = i === 0 ? B.thighL : B.thighR;
    const sh = i === 0 ? B.shinL : B.shinR;
    const ft = i === 0 ? B.footL : B.footR;
    const pel = bn[B.pelvis];
    // target into pelvis space, relative to the hip joint
    _qi.copy(pel.quaternion).invert();
    _v.copy(target).sub(pel.position).applyQuaternion(_qi).sub(bn[th].position);
    const l1 = this.l1;
    const l2 = this.l2;
    const dist = clamp(_v.length(), 0.3 * (l1 + l2), 0.9995 * (l1 + l2));
    const abd = Math.atan2(_v.x, -_v.y);
    const down = Math.hypot(_v.x, _v.y);
    const phi = Math.atan2(_v.z, down);
    const a1 = Math.acos(clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1));
    const a2 = Math.acos(clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1));
    this.setQ(th, -(phi + a1), 0, abd, 'ZXY');
    this.setQ(sh, Math.PI - a2, 0, 0, 'XYZ');
    // foot: desired root-space orientation → local
    _e.set(footPitch, footYaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _q2.copy(pel.quaternion).multiply(bn[th].quaternion).multiply(bn[sh].quaternion).invert();
    bn[ft].quaternion.copy(_q2.multiply(_q));
  }

  /** General two-bone arm IK toward `target` with the elbow bending toward `pole` (root space). */
  private armIK(i: number, target: THREE.Vector3, pole: THREE.Vector3): void {
    const bn = this.bones;
    const ua = i === 0 ? B.upperArmL : B.upperArmR;
    const fa = i === 0 ? B.forearmL : B.forearmR;
    // shoulder position + chest orientation in root space
    this.rootPos(B.chest, _chestP);
    this.rootQuat(B.chest, _chestQ);
    const S = _v.copy(bn[ua].position).applyQuaternion(_chestQ).add(_chestP);
    const toT = _v2.copy(target).sub(S);
    const l1 = this.ua;
    const l2 = this.fa + this.d.handLen * 0.45;
    const dist = clamp(toT.length(), 0.35 * (l1 + l2), 0.999 * (l1 + l2));
    const dir = toT.normalize();
    const a1 = Math.acos(clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1));
    // pole component perpendicular to dir
    _z.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    // upper-arm direction
    _y.copy(dir).multiplyScalar(Math.cos(a1)).addScaledVector(_z, Math.sin(a1)).normalize();
    // elbow → forearm direction
    _x.copy(S).addScaledVector(_y, l1);
    const f = _v3.copy(S).addScaledVector(dir, dist).sub(_x).normalize();
    // bone basis: Y' = -upper direction, Z' = bend direction (forearm side), X' = Y' × Z'
    const Yb = _y.negate();
    const Zb = _z.copy(f).addScaledVector(Yb, -f.dot(Yb));
    if (Zb.lengthSq() < 1e-8) Zb.copy(pole);
    Zb.normalize();
    const Xb = _x.crossVectors(Yb, Zb).normalize();
    _m.makeBasis(Xb, Yb, Zb);
    _q.setFromRotationMatrix(_m);
    _qi.copy(_chestQ).invert();
    bn[ua].quaternion.copy(_qi.multiply(_q));
    const bend = Math.acos(clamp(-Yb.dot(f), -1, 1));
    this.setQ(fa, -bend, 0, 0);
  }

  /**
   * Seated pedalling pose for a crank angle (0 = right pedal at 12 o'clock).
   * `stand` (0..1) blends to the stopped pose: off the saddle, straddling
   * the frame with both feet on the ground and the hands still on the grips.
   */
  pedal(crank: number, fit: BikeFit, stand = 0): void {
    const bn = this.bones;
    const d = this.d;
    const st = sm(stand);
    const lean = fit.lean * (1 - 0.55 * st);
    // seated: hip joints ~8.5 cm above the sit bones; standing: just in
    // front of the saddle nose, legs nearly straight
    const hipStand = d.joints[B.pelvis].y - 0.03 * d.s;
    bn[B.pelvis].position.set(
      fit.seat.x,
      lerp(fit.seat.y + 0.085 * d.s, hipStand, st),
      lerp(fit.seat.z + 0.01 * d.s, fit.seat.z + (fit.standFwd ?? 0.2), st),
    );
    const rock = 0.025 * Math.sin(crank) * (1 - st);
    this.setQ(B.pelvis, lean * 0.45, 0, rock * 0.6, 'YZX');
    this.setQ(B.spine, lean * 0.3, 0, -rock * 0.5);
    this.setQ(B.chest, lean * 0.25, 0.015 * Math.sin(crank) * (1 - st), -rock * 0.3);
    this.setQ(B.neck, -lean * 0.4, 0, 0);
    this.setQ(B.head, -lean * 0.45 + 0.05, 0.25 * st * this.lookYaw, 0);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const c = crank + (i === 0 ? Math.PI : 0);
      const py = fit.bb.y + fit.crankLen * Math.cos(c);
      const pz = fit.bb.z + fit.crankLen * Math.sin(c);
      const pitch = 0.22 - 0.2 * Math.sin(c);
      // ball of the foot on the pedal: ankle above and behind it
      const cs = Math.cos(pitch);
      const sn = Math.sin(pitch);
      const top = 0.014;
      _t.set(side * fit.pedalX, py + top + d.ankleH * cs + d.ballFwd * sn, pz + d.ankleH * sn - d.ballFwd * cs);
      if (st > 0) {
        // feet planted either side of the frame, slightly ahead of the BB
        _v.set(side * (0.17 * d.s + 0.02), d.ankleH, fit.bb.z + (0.2 + 0.06 * side) * d.s);
        _t.lerp(_v, st);
      }
      this.legIK(i, _t, pitch * (1 - st), side * (0.03 + 0.12 * st));
    }
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      _t.copy(i === 0 ? fit.gripL : fit.gripR);
      // elbows bend out, down and back
      _pole.set(side * 0.7, -0.5, -0.5).normalize();
      this.armIK(i, _t, _pole);
      this.setQ(i === 0 ? B.handL : B.handR, -0.1, 0, -side * 0.15);
    }
    this.setQ(B.bag, 0, 0, 0);
  }
}
