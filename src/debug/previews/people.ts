/**
 * People previews.
 *
 *   people        10 varied pedestrians standing / walking on a sidewalk (8 m)
 *   people-close  3 people at 3 m
 *   people-lineup 12 people facing the camera in a row (silhouette check)
 *   people-walk   one walker in profile for back-to-back gait frames
 *   cyclists      commuter hybrid, Bike Share, delivery e-bike, side view
 *                 (`&v=0` shows the stopped, feet-down pose)
 *
 * `&pt=<seconds>` freezes the animation at a time (stepped at 30 Hz from 0)
 * so captures are deterministic; `&seed=<n>` reshuffles the wardrobe;
 * `&rain=1` raises umbrellas.
 */

import * as THREE from 'three';
import { registerPreview, type PreviewContext } from '../registry';
import { studioGround } from './ground';
import { buildFigure, buildPerson, type Figure } from '../../traffic/figure';
import { randomLook, type PersonLook } from '../../traffic/people/look';
import { mulberry32 } from '../../core/math';
import { buildCycle } from '../../traffic/people/cycle';

const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const SEED = Number(q.get('seed') ?? 7);
const FIXED_T = q.has('pt') ? Number(q.get('pt')) : null;
const RAIN = q.get('rain') === '1';
const WALK_Y = 0.15;

interface Actor {
  fig: Figure;
  speed: number;
  dir: number;
  x: number;
  z: number;
  phase: number;
  walking: boolean;
  min: number;
  max: number;
}

/** Fixed-step driver so `pt` captures are reproducible. */
function drive(ctx: PreviewContext, actors: Actor[], cam: THREE.Vector3): void {
  let simT = 0;
  const step = (dt: number): void => {
    for (const a of actors) {
      a.fig.tick(dt);
      if (a.walking) {
        a.x += a.dir * a.speed * dt;
        if (a.x > a.max) a.x = a.min;
        if (a.x < a.min) a.x = a.max;
        a.phase += (Math.PI * 2 * a.speed * dt) / a.fig.stride(a.speed);
      }
      a.fig.walk(a.phase, a.walking ? 1 : 0, a.speed);
      a.fig.root.position.set(a.x, WALK_Y, a.z);
      a.fig.setDistance(cam.distanceTo(a.fig.root.position));
    }
    simT += dt;
  };
  step(0);
  ctx.onTick((dt, t) => {
    // capture tooling can steer time with window.__peopleT
    const ext = (window as unknown as { __peopleT?: number }).__peopleT;
    const target = ext ?? FIXED_T ?? t;
    if (target < simT - 1e-6) return;
    let guard = 0;
    while (simT < target - 1e-6 && guard++ < 2000) step(Math.min(1 / 30, target - simT));
    void dt;
  });
}

function camPos(): THREE.Vector3 {
  const c = (q.get('cam') ?? '0,1.6,-1').split(',').map(Number);
  return new THREE.Vector3(c[0], c[1], c[2]);
}

function actor(fig: Figure, x: number, z: number, heading: number, walking: boolean, speed = 1.3): Actor {
  fig.root.rotation.y = heading;
  fig.setRain(RAIN);
  return { fig, speed, dir: Math.sin(heading) >= 0 ? 1 : -1, x, z, phase: Math.random() * 6, walking, min: -9, max: 9 };
}

registerPreview('people', (ctx) => {
  studioGround(ctx.group);
  const rng = mulberry32(SEED);
  const actors: Actor[] = [];
  // a waiting cluster at the corner (left) and people walking both ways
  const spots: Array<[number, number, number, boolean]> = [
    [-3.6, -9.4, 0.3, false],
    [-2.9, -10.1, -0.2, false],
    [-2.3, -9.2, 0.6, false],
    [-4.3, -10.3, 0.9, false],
    [-1.0, -10.4, Math.PI / 2, true],
    [1.6, -9.6, -Math.PI / 2, true],
    [3.2, -10.5, Math.PI / 2, true],
    [0.4, -9.3, -Math.PI / 2, true],
    [4.4, -9.5, -Math.PI / 2, true],
    [-0.2, -11.0, Math.PI / 2, true],
  ];
  for (const [x, z, heading, walking] of spots) {
    const fig = buildFigure(rng);
    const a = actor(fig, x, z, heading, walking, 1.15 + rng() * 0.45);
    a.phase = rng() * 6;
    a.min = -6;
    a.max = 6;
    actors.push(a);
    ctx.group.add(fig.root);
  }
  drive(ctx, actors, camPos());
});

registerPreview('people-close', (ctx) => {
  studioGround(ctx.group);
  const rng = mulberry32(SEED + 11);
  const actors: Actor[] = [];
  for (let i = 0; i < 3; i++) {
    const fig = buildFigure(rng);
    const a = actor(fig, -1.1 + i * 1.1, -9.3 + (i === 1 ? 0.3 : 0), (i - 1) * -0.35 + (q.has('back') ? Math.PI : 0), false);
    actors.push(a);
    ctx.group.add(fig.root);
  }
  drive(ctx, actors, camPos());
});

/** `&outer=trench&hair=long…` forces look fields for targeted checks. */
function override(l: PersonLook): PersonLook {
  const o = l as unknown as Record<string, unknown>;
  for (const k of ['outer', 'inner', 'bottom', 'shoe', 'hair', 'hat', 'bag', 'prop', 'beard', 'idle']) {
    const v = q.get(k);
    if (v) o[k] = v;
  }
  for (const k of ['fem', 'child', 'girth', 'height']) {
    const v = q.get(k);
    if (v) o[k] = Number(v);
  }
  return l;
}

registerPreview('people-lineup', (ctx) => {
  studioGround(ctx.group);
  const rng = mulberry32(SEED + 3);
  const actors: Actor[] = [];
  const n = Number(q.get('n') ?? 12);
  for (let i = 0; i < n; i++) {
    const fig = buildPerson(override(randomLook(rng)), i);
    const a = actor(fig, (i - (n - 1) / 2) * 0.85, -9, q.has('back') ? Math.PI : 0, false);
    actors.push(a);
    ctx.group.add(fig.root);
  }
  drive(ctx, actors, camPos());
});

registerPreview('people-walk', (ctx) => {
  studioGround(ctx.group);
  const rng = mulberry32(SEED + 5);
  const looks: PersonLook[] = [override(randomLook(rng)), randomLook(rng)];
  const actors: Actor[] = looks.map((l, i) => {
    const a = actor(buildPerson(l, i + 1), 0, -9.6 + i * 1.2, Math.PI / 2, true, 1.35);
    a.min = -1e9;
    a.max = 1e9;
    a.x = -1.5 + i * 0.7;
    a.phase = 0.4 + i * 2.1; // deterministic, so `pt` frame pairs are comparable
    ctx.group.add(a.fig.root);
    return a;
  });
  // a camera that tracks the first walker would hide foot sliding; keep it fixed
  drive(ctx, actors, camPos());
});

registerPreview('cyclists', (ctx) => {
  studioGround(ctx.group);
  const rng = mulberry32(SEED + 9);
  const speed = Number(q.get('v') ?? 4.5);
  const kinds = ['hybrid', 'bikeshare', 'ebike'] as const;
  const rigs = kinds.map((k, i) => {
    const r = buildCycle(k, rng);
    // side view: riding toward +x, staggered in depth
    r.root.rotation.y = Math.PI / 2;
    r.root.position.set(-2.6 + i * 2.6, WALK_Y, -9.6 + i * 0.5);
    ctx.group.add(r.root);
    if (q.has('dbg')) {
      // fit markers: grips/seat/BB (red) — the rider's hands should close on them
      const mk = (p: THREE.Vector3, c: number): void => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: c, depthTest: false }));
        m.position.copy(p);
        m.renderOrder = 10;
        r.root.add(m);
      };
      for (const p of [r.bike.fit.gripL, r.bike.fit.gripR, r.bike.fit.seat, r.bike.fit.bb]) mk(p, 0xff2020);
    }
    return r;
  });
  let simT = 0;
  const step = (dt: number): void => {
    for (const r of rigs) r.update(dt, speed);
    simT += dt;
  };
  step(0);
  ctx.onTick((_dt, t) => {
    const ext = (window as unknown as { __peopleT?: number }).__peopleT;
    const target = ext ?? FIXED_T ?? t;
    let guard = 0;
    while (simT < target - 1e-6 && guard++ < 2000) step(Math.min(1 / 30, target - simT));
  });
});
