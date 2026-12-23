/**
 * Bicycles: real geometry from frame-design numbers, sized to the rider.
 *
 *   hybrid     diamond aluminium frame, 700×35c wheels, flat bar, some with
 *              fenders — the downtown commuter.
 *   bikeshare  Bike Share Toronto PBSC "Iconic": heavy step-through frame,
 *              26" wheels, full fenders, chain guard, front carrier with a
 *              bungee, swept-back bar; black frame with Tangerine-orange
 *              panels (older fleet) or all orange (newer).
 *   ebike      food-delivery fat-tire e-bike: 20×4" tires, fat down tube
 *              with the battery, tall folding stem, rear rack, fenders.
 *
 * Frame numbers (hybrid, M): wheelbase 1.05 m, chainstay 0.43, BB drop
 * 70 mm, seat tube 73.5°, head tube 71° with 45 mm fork offset, crank
 * 170 mm, Q-factor ~170 mm; saddle height ≈ 0.87 × inseam above the BB.
 *
 * Everything shares the people material (vertex colour + per-vertex PBR).
 * Moving parts are separate meshes: two wheels (tire/rim/hub + spoke disc
 * — alpha-tested lacing when slow, a blurred haze when spinning), the crank
 * (arms + chainring) and two pedals that follow the rider's foot pitch.
 * The fit (saddle, BB, grips, torso lean) is solved so the rider's hands
 * land on the grips.
 */

import * as THREE from 'three';
import { MeshBuilder, paint, loft, tube, grid, pathRings, smoothPath, X, Y, type Ring } from './mesh';
import { peopleMaterial, spokeMaterials } from './material';
import type { BikeFit } from './anim';

export type BikeKind = 'hybrid' | 'bikeshare' | 'ebike';

/** Bike colour regions (independent of the person regions). */
const BR = {
  frame: 0,
  accent: 1,
  tire: 2,
  wall: 3,
  rim: 4,
  metal: 5,
  black: 6,
  saddle: 7,
  grip: 8,
  fender: 9,
  chain: 10,
  carrier: 11,
  light: 12,
  COUNT: 13,
} as const;

const ONE: ReadonlyArray<readonly [number, number]> = [[0, 1]];

/** Rider proportions the fit needs (metres, for the figure's actual height). */
export interface RiderDims {
  height: number;
  /** Hip joint height standing (≈ leg length). */
  hipH: number;
  /** Hip joint → shoulder joint, standing. */
  torso: number;
  /** Shoulder → grip reach with a straight arm. */
  arm: number;
}

export interface Bike {
  readonly kind: BikeKind;
  readonly root: THREE.Group;
  /** Rider contact points in bike space (forward +z, left +x, ground y = 0). */
  readonly fit: BikeFit;
  /** Wheel radius (m). */
  readonly radius: number;
  /** Spin wheels/cranks for a ground speed; returns the crank angle for the rider. */
  update(dt: number, speed: number): number;
}

const _col = new THREE.Color();
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Static mesh from a builder, coloured from a bike palette. */
function meshFrom(mb: MeshBuilder, pal: number[], name: string): THREE.Mesh {
  const g = mb.toStaticGeometry();
  const n = mb.count;
  const lin: number[] = [];
  for (let r = 0; r < BR.COUNT; r++) {
    _col.setHex(pal[r] ?? 0x808080);
    lin.push(_col.r, _col.g, _col.b);
  }
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = mb.region[i] * 3;
    const s = mb.shade[i];
    arr[i * 3] = lin[k] * s;
    arr[i * 3 + 1] = lin[k + 1] * s;
    arr[i * 3 + 2] = lin[k + 2] * s;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, peopleMaterial());
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Torus-like ring around the x axis (tires, rims, fenders as arcs):
 * superellipse cross-section with half-width `a` (axial) and half-height
 * `b` (radial) around major radius `R`. `arc` limits the major angle
 * (0 = straight up, positive toward +z).
 */
function ringX(
  mb: MeshBuilder,
  c: THREE.Vector3,
  R: number,
  a: number,
  b: number,
  n: number,
  segMajor: number,
  segMinor: number,
  pt: (phi: number, t: number) => ReturnType<typeof paint>,
  arc?: readonly [number, number],
): void {
  const P: THREE.Vector3[][] = [];
  const e = 2 / n;
  const t0 = arc ? arc[0] : 0;
  const span = arc ? arc[1] - arc[0] : Math.PI * 2;
  const paints: Array<Array<ReturnType<typeof paint>>> = [];
  for (let i = 0; i <= segMinor; i++) {
    const phi = Math.PI + (Math.PI * 2 * i) / segMinor; // starts on the inner side
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const dr = Math.sign(cp) * Math.pow(Math.abs(cp), e) * b;
    const dx = Math.sign(sp) * Math.pow(Math.abs(sp), e) * a;
    const row: THREE.Vector3[] = [];
    const prow: Array<ReturnType<typeof paint>> = [];
    for (let j = 0; j <= segMajor; j++) {
      const t = t0 + (span * j) / segMajor;
      const rr = R + dr;
      row.push(v3(c.x + dx, c.y + rr * Math.cos(t), c.z + rr * Math.sin(t)));
      prow.push(pt(phi, t));
    }
    P.push(row);
    paints.push(prow);
  }
  grid(mb, P, {
    closed: !arc,
    inside: () => c,
    paint: (i, j) => paints[i][j],
    weights: ONE,
  });
}

/** Flat annulus (chainring, flanges) facing x. */
function annulusX(mb: MeshBuilder, c: THREE.Vector3, rIn: number, rOut: number, thick: number, seg: number, pt: ReturnType<typeof paint>, teeth = 0): void {
  const rings: Ring[] = [];
  for (const [dx, r] of [
    [-thick / 2, rIn],
    [-thick / 2, rOut],
    [thick / 2, rOut],
    [thick / 2, rIn],
  ] as const) {
    rings.push({ c: v3(c.x + dx, c.y, c.z), u: new THREE.Vector3(0, 0, 1), v: Y, rx: r, rf: r, n: 2, bump: teeth > 0 && r === rOut ? (th) => 0.004 * Math.max(0, Math.cos(th * teeth)) : undefined });
  }
  loft(mb, rings, { seg, paint: pt, weights: ONE });
  // close the inner bore so it reads as a solid plate from the side
  loft(mb, [rings[3], rings[0]], { seg, paint: pt, weights: ONE });
}

/** Small saddle loft along z: back → nose. */
function saddle(mb: MeshBuilder, top: THREE.Vector3, kind: BikeKind): void {
  const wide = kind === 'hybrid' ? 1 : 1.35;
  const len = kind === 'hybrid' ? 0.27 : 0.25;
  const rows: Array<[number, number, number]> = [
    // z fraction (0 back .. 1 nose), half width, thickness
    [0, 0.06, 0.035],
    [0.06, 0.078, 0.05],
    [0.22, 0.08, 0.055],
    [0.45, 0.058, 0.05],
    [0.65, 0.035, 0.045],
    [0.85, 0.024, 0.04],
    [1, 0.016, 0.03],
  ];
  const rings: Ring[] = rows.map(([f, w, t]) => ({
    c: v3(top.x, top.y - t * 0.5 + (f < 0.1 ? 0.004 : 0) + (f > 0.8 ? -0.006 : 0), top.z - len * 0.35 + f * len),
    u: X,
    v: Y,
    rx: w * wide,
    rf: t * 0.5,
    rb: t * 0.5,
    n: 2.6,
  }));
  loft(mb, rings, { seg: 14, paint: (_i, th) => paint(BR.saddle, 0.55, Math.cos(th) > 0.2 ? 1 : 0.6), weights: ONE, capStart: 0.004, capEnd: 0.003 });
  // rails / clamp under the saddle
  tube(mb, [v3(top.x, top.y - 0.05, top.z - 0.02), v3(top.x, top.y - 0.03, top.z + 0.02)], 0.012, 8, paint(BR.black, 0.5), ONE);
}

/** Builder of one bike. */
export function buildBike(kind: BikeKind, rider: RiderDims, rng: () => number): Bike {
  const k = THREE.MathUtils.clamp(rider.height / 1.75, 0.88, 1.12);
  // ---------------- palette ----------------
  const pal: number[] = [];
  let newFleet = false;
  if (kind === 'bikeshare') {
    newFleet = rng() < 0.45;
    pal[BR.frame] = newFleet ? 0xf06e14 : 0x1e1f21;
    pal[BR.accent] = newFleet ? 0x1e1f21 : 0xf47920;
    pal[BR.fender] = newFleet ? 0xe8650f : 0x2a2b2e;
    pal[BR.carrier] = newFleet ? 0x262729 : 0xf06e14;
    pal[BR.wall] = 0x1b1b1c;
  } else if (kind === 'ebike') {
    pal[BR.frame] = [0x161617, 0x1c1d1f, 0x2b2d30, 0x30343a][Math.floor(rng() * 4)];
    pal[BR.accent] = rng() < 0.5 ? 0x8a8d91 : pal[BR.frame];
    pal[BR.fender] = 0x161617;
    pal[BR.carrier] = 0x1a1a1b;
    pal[BR.wall] = 0x1b1b1c;
  } else {
    const frames = [0x1a1b1d, 0x1a1b1d, 0x2f3236, 0x5b6066, 0x1f2c45, 0x24402f, 0x7d1f1b, 0xc9c6bd, 0x2f6f73, 0x3c4a2c];
    pal[BR.frame] = frames[Math.floor(rng() * frames.length)];
    pal[BR.accent] = rng() < 0.5 ? 0xc9c6bd : 0x1a1b1d;
    pal[BR.fender] = 0x1d1d1f;
    pal[BR.carrier] = 0x1d1d1f;
    pal[BR.wall] = rng() < 0.3 ? 0x8a6a45 : 0x1b1b1c; // some gumwall tires
  }
  pal[BR.tire] = 0x1b1b1c;
  pal[BR.rim] = kind === 'hybrid' && rng() < 0.5 ? 0xa7abb0 : 0x232427;
  pal[BR.metal] = 0x9da1a6;
  pal[BR.black] = 0x19191a;
  pal[BR.saddle] = kind === 'hybrid' && rng() < 0.2 ? 0x6a4528 : 0x1c1c1d;
  pal[BR.grip] = 0x1d1d1e;
  pal[BR.chain] = 0x3a3b3d;
  pal[BR.light] = 0xd8d6cf;
  const frameRough = kind === 'bikeshare' ? 0.42 : kind === 'ebike' ? 0.5 : rng() < 0.5 ? 0.35 : 0.6;
  const fp = (shade = 1): ReturnType<typeof paint> => paint(BR.frame, frameRough, shade, 0.15);

  // ---------------- geometry numbers ----------------
  const spec =
    kind === 'bikeshare'
      ? { R: 0.33, tw: 0.05, th: 0.046, wb: 1.13, cs: 0.46, drop: 0.06, sta: 70, hta: 68, off: 0.05, fork: 0.44, ht: 0.2, rimW: 0.026, rimH: 0.022 }
      : kind === 'ebike'
        ? { R: 0.33, tw: 0.1, th: 0.092, wb: 1.15, cs: 0.48, drop: 0.03, sta: 70, hta: 69, off: 0.045, fork: 0.42, ht: 0.16, rimW: 0.075, rimH: 0.02 }
        : { R: 0.345, tw: 0.035, th: 0.034, wb: 1.05, cs: 0.43, drop: 0.07, sta: 73.5, hta: 71, off: 0.045, fork: 0.395, ht: 0.15 * k, rimW: 0.022, rimH: 0.024 };
  const R = spec.R;
  const rear = v3(0, R, -spec.wb / 2);
  const front = v3(0, R, spec.wb / 2);
  const bb = v3(0, R - spec.drop, rear.z + Math.sqrt(spec.cs * spec.cs - spec.drop * spec.drop));
  const sta = THREE.MathUtils.degToRad(spec.sta);
  const stDir = v3(0, Math.sin(sta), -Math.cos(sta));
  const hta = THREE.MathUtils.degToRad(spec.hta);
  const ax = v3(0, Math.sin(hta), -Math.cos(hta)); // steering axis, up/back
  const nf = v3(0, Math.cos(hta), Math.sin(hta)); // perpendicular, forward
  const axisAtHub = front.clone().addScaledVector(nf, -spec.off);
  const crown = axisAtHub.clone().addScaledVector(ax, spec.fork);
  const htBot = crown.clone().addScaledVector(ax, 0.012);
  const htTop = htBot.clone().addScaledVector(ax, spec.ht);
  const crankLen = 0.17 * (k < 0.95 ? 0.97 : 1);
  // saddle height: the leg (hip joint → ankle) reaches ~95 % straight at the
  // bottom of the stroke with the ball of the foot on the pedal
  const leg = rider.hipH - 0.045 * rider.height;
  const ankleH = 0.045 * rider.height;
  const ball = 0.075 * rider.height;
  let saddleH = 0.7;
  {
    let bestErr = 1e9;
    for (let S = 0.5; S < 1.05; S += 0.004) {
      const hy = S * stDir.y + 0.085 * (rider.height / 1.75);
      const hz = S * stDir.z + 0.01;
      const py = -0.17 + 0.014 + ankleH * Math.cos(0.22) + ball * Math.sin(0.22);
      const pz = ankleH * Math.sin(0.22) - ball * Math.cos(0.22);
      const err = Math.abs(Math.hypot(hy - py, hz - pz) - 0.955 * leg);
      if (err < bestErr) {
        bestErr = err;
        saddleH = S;
      }
    }
  }
  const seatTop = bb.clone().addScaledVector(stDir, saddleH);
  // sit-bone contact sits a little behind the saddle's middle
  const seat = seatTop.clone().add(v3(0, 0.0, -0.045));
  const stLen = kind === 'hybrid' ? 0.49 * k : kind === 'bikeshare' ? 0.42 : 0.36;
  const stTop = bb.clone().addScaledVector(stDir, stLen);

  // ---------------- handlebar placement + fit ----------------
  // bar centre relative to the saddle: hybrids ~level and far, the Iconic high and close
  // hybrid: short riser stem forward of the steerer; Iconic: tall quill-style
  // stem up the steering axis; folding e-bike: long post, bars swept back
  const steerTop = htTop.clone().addScaledVector(ax, kind === 'ebike' ? 0.05 : 0.035);
  const barC =
    kind === 'hybrid'
      ? steerTop.clone().add(v3(0, 0.045, 0.075))
      : kind === 'bikeshare'
        ? htTop.clone().addScaledVector(ax, 0.2).add(v3(0, 0, 0.02))
        : v3(0, seatTop.y + 0.07, seatTop.z + 0.47 * k);
  const barHalf = kind === 'hybrid' ? 0.31 : kind === 'bikeshare' ? 0.29 : 0.33;
  const sweep = kind === 'bikeshare' ? 0.16 : kind === 'ebike' ? 0.06 : 0.03;
  const gripL = v3(barHalf - 0.06, barC.y + (kind === 'bikeshare' ? -0.01 : 0), barC.z - sweep);
  const gripR = gripL.clone().setX(-gripL.x);
  // torso lean so the shoulders sit ~88 % of an arm away from the grips
  const hip = v3(0, seat.y + 0.085 * (rider.height / 1.75), seat.z + 0.01);
  let lean = 0.3;
  let best = 1e9;
  for (let a = 0.05; a < 1.25; a += 0.01) {
    const sh = v3(gripL.x - 0.02, hip.y + rider.torso * Math.cos(a), hip.z + rider.torso * Math.sin(a));
    const err = Math.abs(sh.distanceTo(gripL) - rider.arm * 0.9);
    if (err < best) {
      best = err;
      lean = a;
    }
  }
  // stopped: straddle the top tube ahead of the nose; step through a Bike Share
  const standFwd = kind === 'hybrid' ? 0.22 : kind === 'bikeshare' ? 0.1 : 0.16;
  const fit: BikeFit = { seat, bb: bb.clone(), crankLen, pedalX: 0.13, gripL, gripR, lean, standFwd };

  // ---------------- frame ----------------
  const mb = new MeshBuilder();
  const rTT = kind === 'hybrid' ? 0.017 : 0.02;
  const rDT = kind === 'hybrid' ? 0.02 : 0.024;
  // head tube + fork crown + steerer/stem
  tube(mb, [htBot.clone().addScaledVector(ax, -0.01), htTop.clone().addScaledVector(ax, 0.008)], kind === 'hybrid' ? 0.019 : 0.023, 12, fp(), ONE);
  if (kind === 'hybrid') {
    // spacers + a short stem to the bar clamp
    tube(mb, [htTop, steerTop], 0.016, 10, paint(BR.black, 0.5), ONE);
    tube(mb, [steerTop.clone().addScaledVector(ax, -0.015), barC], 0.016, 10, paint(BR.black, 0.45), ONE);
  } else if (kind === 'bikeshare') {
    // tall stem up the steering axis with a short forward bend at the clamp
    const pts = smoothPath([htTop, htTop.clone().addScaledVector(ax, 0.16), barC], 3);
    tube(mb, pts, 0.018, 10, paint(BR.frame, frameRough, 0.95, 0.15), ONE);
  } else {
    // folding stem: a long straight post up the steering axis, then a short reach
    const top = htTop.clone().addScaledVector(ax, Math.max(0.05, (barC.y - htTop.y) / ax.y - 0.04));
    tube(mb, [htTop, top], 0.02, 10, fp(0.95), ONE);
    tube(mb, [top, barC], 0.016, 10, paint(BR.black, 0.45), ONE);
    // folding hinge block
    tube(mb, [htTop.clone().addScaledVector(ax, 0.06), htTop.clone().addScaledVector(ax, 0.1)], 0.027, 10, paint(BR.black, 0.45), ONE);
  }
  if (kind === 'hybrid') {
    // diamond: top tube, down tube, seat tube
    tube(mb, [stTop.clone().addScaledVector(stDir, -0.02), htTop.clone().addScaledVector(ax, -0.025)], rTT, 12, fp(), ONE);
    tube(mb, [bb.clone().add(v3(0, 0.01, 0.01)), htBot.clone().addScaledVector(ax, 0.035)], rDT, 12, fp(), ONE);
    tube(mb, [bb, stTop], 0.016, 12, fp(), ONE);
  } else if (kind === 'bikeshare') {
    // one fat curved main tube: head tube → low step-through → BB
    const pts = smoothPath(
      [
        htTop.clone().addScaledVector(ax, -0.04),
        htBot.clone().add(v3(0, -0.06, -0.08)),
        v3(0, bb.y + 0.11, bb.z + 0.2),
        v3(0, bb.y + 0.045, bb.z + 0.06),
        v3(0, bb.y + 0.02, bb.z - 0.01),
      ],
      5,
    );
    const rings = pathRings(pts, new THREE.Vector3(0, 1, 0), () => ({ rx: 0.026, rf: 0.042, n: 2.3 }));
    loft(mb, rings, { seg: 14, paint: fp(), weights: ONE, capStart: 0, capEnd: 0 });
    if (!newFleet) {
      // older fleet: Tangerine branding sleeve over the low sweep of the main tube
      const a0 = Math.round(rings.length * 0.4);
      const a1 = Math.round(rings.length * 0.78);
      const sleeve = rings.slice(a0, a1).map((r) => ({ ...r, rx: r.rx + 0.0015, rf: r.rf + 0.0015 }));
      loft(mb, sleeve, { seg: 14, paint: paint(BR.accent, 0.4, 1, 0.1), weights: ONE, capStart: 0, capEnd: 0 });
    }
    tube(mb, [bb.clone().addScaledVector(stDir, -0.01), stTop], 0.024, 12, fp(), ONE);
    // dock latch block on the head tube front
    tube(mb, [htBot.clone().addScaledVector(nf, 0.03).addScaledVector(ax, 0.02), htBot.clone().addScaledVector(nf, 0.03).addScaledVector(ax, 0.09)], 0.022, 8, paint(BR.black, 0.6), ONE);
  } else {
    // e-bike: fat battery down tube + short top tube
    const dtA = htBot.clone().addScaledVector(ax, 0.03);
    const dtB = bb.clone().add(v3(0, 0.05, 0.05));
    const dtPts = smoothPath([dtA, dtA.clone().lerp(dtB, 0.5).add(v3(0, -0.02, 0)), dtB], 4);
    const rings = pathRings(dtPts, new THREE.Vector3(0, 1, 0), (t) => ({ rx: 0.034, rf: 0.045 + 0.01 * Math.sin(Math.PI * t), n: 3.2 }));
    loft(mb, rings, {
      seg: 16,
      paint: (_i, th) => (Math.abs(Math.cos(th)) < 0.25 ? paint(BR.accent, 0.5, 0.9, 0.2) : fp()),
      weights: ONE,
      capStart: 0,
      capEnd: 0,
    });
    tube(mb, [bb, stTop], 0.022, 12, fp(), ONE);
    tube(mb, [stTop.clone().addScaledVector(stDir, -0.06), htTop.clone().addScaledVector(ax, -0.03)], 0.018, 12, fp(), ONE);
  }
  // BB shell
  tube(mb, [bb.clone().add(v3(0.04, 0, 0)), bb.clone().add(v3(-0.04, 0, 0))], 0.022, 12, fp(0.9), ONE);
  // stays (both sides)
  for (const sx of [1, -1]) {
    const hubP = rear.clone().add(v3(sx * 0.066, 0, 0));
    tube(mb, [bb.clone().add(v3(sx * 0.03, 0, -0.03)), hubP], kind === 'hybrid' ? 0.009 : 0.012, 8, fp(), ONE);
    tube(mb, [stTop.clone().addScaledVector(stDir, -0.035).add(v3(sx * 0.018, 0, 0)), hubP], kind === 'hybrid' ? 0.008 : 0.011, 8, fp(), ONE);
    // fork blades, curving forward to the dropout
    const top = crown.clone().add(v3(sx * 0.05, 0, 0));
    const hub = front.clone().add(v3(sx * 0.052, 0, 0));
    const mid = top.clone().lerp(hub, 0.6).addScaledVector(nf, -0.012);
    tube(mb, smoothPath([top, mid, hub], 3), (t) => (kind === 'ebike' ? 0.019 : 0.014) * (1 - 0.35 * t), 8, fp(), ONE);
  }
  tube(mb, [crown.clone().add(v3(0.06, 0, 0)), crown.clone().add(v3(-0.06, 0, 0))], 0.018, 8, fp(), ONE);
  // seat post + clamp + saddle
  tube(mb, [stTop.clone().addScaledVector(stDir, -0.03), seatTop.clone().addScaledVector(stDir, -0.045)], kind === 'hybrid' ? 0.0135 : 0.016, 10, paint(kind === 'hybrid' ? BR.black : BR.metal, 0.35, 1, kind === 'hybrid' ? 0 : 0.8), ONE);
  tube(mb, [stTop.clone().addScaledVector(stDir, -0.012), stTop.clone().addScaledVector(stDir, 0.012)], kind === 'hybrid' ? 0.02 : 0.026, 10, paint(BR.metal, 0.35, 0.85, 0.8), ONE);
  saddle(mb, seatTop, kind);
  // handlebar
  const barPts =
    kind === 'bikeshare'
      ? smoothPath([gripL.clone().add(v3(0.06, 0, -0.01)), v3(0.2, barC.y + 0.01, barC.z + 0.04), v3(0.07, barC.y, barC.z + 0.02), v3(-0.07, barC.y, barC.z + 0.02), v3(-0.2, barC.y + 0.01, barC.z + 0.04), gripR.clone().add(v3(-0.06, 0, -0.01))], 4)
      : smoothPath([gripL.clone().add(v3(0.06, 0, 0)), v3(0.12, barC.y + (kind === 'ebike' ? 0.03 : 0.005), barC.z - sweep * 0.3), v3(0, barC.y, barC.z), v3(-0.12, barC.y + (kind === 'ebike' ? 0.03 : 0.005), barC.z - sweep * 0.3), gripR.clone().add(v3(-0.06, 0, 0))], 4);
  tube(mb, barPts, 0.011, 8, paint(BR.black, 0.4, 1, 0.3), ONE);
  for (const g of [gripL, gripR]) {
    const sx = Math.sign(g.x);
    tube(mb, [g.clone().add(v3(-sx * 0.055, 0, 0)), g.clone().add(v3(sx * 0.07, 0, 0))], 0.0165, 10, paint(BR.grip, 0.85), ONE);
    // brake lever
    tube(mb, [g.clone().add(v3(-sx * 0.06, 0.01, 0.01)), g.clone().add(v3(sx * 0.03, -0.012, 0.05))], 0.006, 6, paint(BR.black, 0.5), ONE);
  }
  // chain: upper and lower runs to the rear cog
  const ringR = kind === 'hybrid' ? 0.095 : 0.085;
  const cogR = 0.04;
  const cx = -0.05;
  for (const sy of [1, -1]) {
    tube(mb, [bb.clone().add(v3(cx, sy * ringR, 0)), rear.clone().add(v3(cx, sy * cogR, 0))], 0.004, 6, paint(BR.chain, 0.5, 1, 0.6), ONE);
  }
  annulusX(mb, rear.clone().add(v3(cx, 0, 0)), 0.012, cogR + 0.002, 0.012, 16, paint(BR.chain, 0.5, 0.9, 0.7), 0);
  // fenders
  const fenders = kind !== 'hybrid' || rng() < 0.45;
  if (fenders) {
    const fw = kind === 'ebike' ? 0.06 : kind === 'bikeshare' ? 0.035 : 0.026;
    const fr = R + 0.022;
    const fpnt = (): ReturnType<typeof paint> => paint(BR.fender, kind === 'bikeshare' ? 0.4 : 0.5, 1, 0.1);
    // rear: from just behind the seat tube over the top to behind the wheel
    ringX(mb, rear, fr, fw, 0.006, 3, 24, 6, fpnt, [-1.95, 0.35]);
    // front: behind the fork crown over the top
    ringX(mb, front, fr, fw, 0.006, 3, 20, 6, fpnt, [-0.55, 1.75]);
    // stays
    for (const sx of [1, -1]) {
      tube(mb, [rear.clone().add(v3(sx * 0.07, 0, 0)), rear.clone().add(v3(sx * fw * 0.9, fr * Math.cos(-1.6), fr * Math.sin(-1.6)))], 0.003, 5, paint(BR.metal, 0.4, 1, 0.8), ONE);
      tube(mb, [front.clone().add(v3(sx * 0.055, 0, 0)), front.clone().add(v3(sx * fw * 0.9, fr * Math.cos(1.3), fr * Math.sin(1.3)))], 0.003, 5, paint(BR.metal, 0.4, 1, 0.8), ONE);
    }
  }
  if (kind === 'bikeshare') {
    // chain guard: a flat cover over the ring and upper chain run (right side)
    const gpts = smoothPath([bb.clone().add(v3(-0.065, ringR + 0.03, 0.08)), bb.clone().add(v3(-0.068, ringR + 0.03, -0.12)), rear.clone().add(v3(-0.068, cogR + 0.035, 0.08))], 4);
    const grs = pathRings(gpts, new THREE.Vector3(0, 1, 0), (t) => ({ rx: 0.006, rf: 0.035 - 0.012 * t, rb: 0.07 - 0.035 * t, n: 3 }));
    loft(mb, grs, { seg: 10, paint: paint(BR.black, 0.55), weights: ONE, capStart: 0, capEnd: 0 });
    // front carrier: tube frame on the head tube, bungee across, light under the front
    const cy = htTop.y + 0.005;
    const cz = htTop.z + 0.19;
    const hw = 0.17;
    const hd = 0.13;
    const corners = [v3(hw, cy, cz - hd), v3(hw, cy, cz + hd), v3(-hw, cy, cz + hd), v3(-hw, cy, cz - hd)];
    const cpnt = paint(BR.carrier, 0.45, 1, 0.1);
    for (let i = 0; i < 4; i++) tube(mb, [corners[i], corners[(i + 1) % 4]], 0.009, 8, cpnt, ONE);
    for (const x of [-0.08, 0, 0.08]) tube(mb, [v3(x, cy, cz - hd), v3(x, cy, cz + hd)], 0.006, 6, cpnt, ONE);
    tube(mb, [v3(0.17, cy + 0.012, cz + 0.02), v3(-0.17, cy + 0.012, cz + 0.02)], 0.007, 6, paint(BR.black, 0.8), ONE);
    // struts down to the fork crown
    for (const sx of [1, -1]) tube(mb, [v3(sx * 0.12, cy, cz + hd * 0.6), crown.clone().add(v3(sx * 0.05, 0.02, 0.01))], 0.007, 6, cpnt, ONE);
    tube(mb, [v3(0, cy, cz - hd), htTop.clone().addScaledVector(ax, -0.03)], 0.012, 8, cpnt, ONE);
    tube(mb, [v3(0, cy - 0.03, cz + hd + 0.005), v3(0, cy - 0.03, cz + hd + 0.035)], 0.03, 12, paint(BR.light, 0.3, 1, 0.1), ONE);
  }
  if (kind === 'ebike') {
    // rear rack over the wheel
    const ry = R + 0.39;
    const rpnt = paint(BR.carrier, 0.5, 1, 0.2);
    for (const sx of [1, -1]) {
      tube(mb, [v3(sx * 0.07, ry, stTop.z - 0.02), v3(sx * 0.07, ry, rear.z - 0.12)], 0.007, 6, rpnt, ONE);
      tube(mb, [v3(sx * 0.07, ry, rear.z - 0.1), rear.clone().add(v3(sx * 0.075, 0, 0))], 0.007, 6, rpnt, ONE);
    }
    tube(mb, [v3(0.07, ry, rear.z - 0.12), v3(-0.07, ry, rear.z - 0.12)], 0.007, 6, rpnt, ONE);
    // headlight on the stem
    tube(mb, [barC.clone().add(v3(0, -0.05, 0.02)), barC.clone().add(v3(0, -0.05, 0.06))], 0.022, 10, paint(BR.light, 0.3, 1, 0.1), ONE);
    // phone mount on the bar
    tube(mb, [barC.clone().add(v3(0.05, 0.035, -0.01)), barC.clone().add(v3(-0.05, 0.035, -0.01))], 0.006, 6, paint(BR.black, 0.5), ONE);
  }
  const frame = meshFrom(mb, pal, 'bike-frame');

  // ---------------- wheels ----------------
  const spokes = spokeMaterials();
  const rimInner = R - spec.th - spec.rimH;
  const mkWheel = (hubP: THREE.Vector3, isRear: boolean): { g: THREE.Group; still: THREE.Mesh; blur: THREE.Mesh } => {
    const w = new MeshBuilder();
    const o = new THREE.Vector3();
    // tire: crown tread darker, sidewalls in the wall colour
    ringX(w, o, R - spec.th / 2, spec.tw / 2, spec.th / 2, 2.3, 48, 10, (phi) => {
      const cp = Math.cos(phi);
      if (cp > 0.55) return paint(BR.tire, 0.92, 0.85);
      return paint(cp > -0.2 ? BR.wall : BR.tire, 0.85);
    });
    // rim: box section
    ringX(w, o, R - spec.th - spec.rimH / 2 + 0.003, spec.rimW / 2, spec.rimH / 2, 4, 48, 8, () => paint(BR.rim, 0.35, 1, 0.75));
    // hub + flanges
    const hubR = kind === 'ebike' && isRear ? 0.075 : 0.02;
    const hubL = isRear ? 0.12 : 0.09;
    tube(w, [v3(hubL / 2, 0, 0), v3(-hubL / 2, 0, 0)], hubR, 12, paint(kind === 'ebike' && isRear ? BR.black : BR.metal, 0.35, 1, kind === 'ebike' ? 0.3 : 0.8), ONE);
    if (!(kind === 'ebike' && isRear)) for (const sx of [1, -1]) annulusX(w, v3(sx * hubL * 0.3, 0, 0), 0.01, 0.03, 0.004, 14, paint(BR.metal, 0.35, 0.9, 0.8));
    const g = new THREE.Group();
    g.position.copy(hubP);
    g.add(meshFrom(w, pal, 'bike-wheel'));
    // spoke discs
    const disc = new THREE.CircleGeometry(rimInner, 40);
    disc.rotateY(Math.PI / 2);
    const still = new THREE.Mesh(disc, spokes[0]);
    const blur = new THREE.Mesh(disc, spokes[1]);
    blur.visible = false;
    still.castShadow = false;
    blur.castShadow = false;
    blur.renderOrder = 1;
    g.add(still, blur);
    return { g, still, blur };
  };
  const wR = mkWheel(rear, true);
  const wF = mkWheel(front, false);

  // ---------------- crank + pedals ----------------
  const crank = new THREE.Group();
  crank.position.copy(bb);
  const cm = new MeshBuilder();
  annulusX(cm, v3(cx, 0, 0), 0.05, ringR, 0.004, 40, paint(BR.metal, 0.35, 0.85, 0.85), 22);
  // spider arms behind the ring
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    tube(cm, [v3(cx + 0.006, 0, 0), v3(cx + 0.006, Math.cos(a) * 0.06, Math.sin(a) * 0.06)], 0.006, 6, paint(BR.black, 0.45, 1, 0.4), ONE);
  }
  tube(cm, [v3(0.085, 0, 0), v3(-0.085, 0, 0)], 0.012, 8, paint(BR.metal, 0.4, 0.9, 0.8), ONE);
  // right arm up at angle 0, left arm down
  tube(cm, [v3(-0.08, 0, 0), v3(-0.085, crankLen, 0)], 0.009, 8, paint(BR.black, 0.4, 1, 0.5), ONE);
  tube(cm, [v3(0.08, 0, 0), v3(0.085, -crankLen, 0)], 0.009, 8, paint(BR.black, 0.4, 1, 0.5), ONE);
  crank.add(meshFrom(cm, pal, 'bike-crank'));
  const pedals: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const pm = new MeshBuilder();
    const rings: Ring[] = [0, 0.45, 1].map((f) => ({ c: v3(sx * (0.095 + 0.09 * f), 0, 0), u: new THREE.Vector3(0, 0, 1), v: Y, rx: 0.04, rf: 0.012, n: 4 }));
    loft(pm, rings, { seg: 12, paint: paint(BR.black, 0.7), weights: ONE, capStart: 0, capEnd: 0 });
    const p = new THREE.Group();
    p.position.set(0, sx < 0 ? crankLen : -crankLen, 0);
    p.add(meshFrom(pm, pal, 'bike-pedal'));
    crank.add(p);
    pedals.push(p);
  }

  const root = new THREE.Group();
  root.name = `bike-${kind}`;
  root.add(frame, wR.g, wF.g, crank);

  let crankA = rng() * Math.PI * 2;
  let wheelA = 0;
  // gearing: metres of travel per crank revolution
  const devel = kind === 'bikeshare' ? 4.6 : kind === 'ebike' ? 5.4 : 5.8;
  return {
    kind,
    root,
    fit,
    radius: R,
    update(dt: number, speed: number): number {
      const om = speed / R;
      wheelA = (wheelA + om * dt) % (Math.PI * 2);
      wR.g.rotation.x = wheelA;
      wF.g.rotation.x = wheelA;
      // lacing reads at walking pace; beyond that the eye sees a blur
      const fast = om > 3.2;
      wR.still.visible = wF.still.visible = !fast;
      wR.blur.visible = wF.blur.visible = fast;
      crankA = (crankA + ((Math.PI * 2 * speed) / devel) * dt) % (Math.PI * 2);
      crank.rotation.x = crankA;
      // pedals follow the foot pitch the rider uses (0.22 − 0.2 sin c)
      for (let i = 0; i < 2; i++) {
        const c = crankA + (i === 0 ? 0 : Math.PI);
        pedals[i].rotation.x = -crankA + (0.22 - 0.2 * Math.sin(c));
      }
      return crankA;
    },
  };
}
