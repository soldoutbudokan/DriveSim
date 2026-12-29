/**
 * Streetscape previews (signals, street furniture, dressed block faces).
 *
 *  - `signals`: a 4-leg downtown intersection (Queen St W × Spadina Ave
 *    style, protected left on the E–W axis) with the full Toronto signal
 *    dressing. Driver approach: cam=3.3,1.16,40,0,4.2,0 ; corner close-up:
 *    cam=3.2,2.6,-1.5,7.6,3.4,-7.6
 *  - `furniture`: every furniture item in a row on a sidewalk.
 *  - `blockface`: a 100 m Queen-St-like sidewalk dressed by dressBlockFace.
 *
 * Night versions: pass &hour=22 — the night factor from the sky drives the
 * street emissives and light pools each frame (the preview world has no
 * setNight hook of its own).
 */

import * as THREE from 'three';
import { registerPreview } from '../registry';
import { RoadNetwork, SIDEWALK_W, type EdgeDef, type NodeDef } from '../../world/network';
import { buildRoadGeometry } from '../../world/geometry';
import { SignalSystem } from '../../world/signals';
import { streetNight } from '../../world/street/streetMats';
import { concreteSet, surfaceMaterial } from '../../world/materials';
import { Furniture } from '../../world/furniture';
import { dressBlockFace } from '../../world/street/dressing';
import { CollisionWorld } from '../../physics/collision';
import { mulberry32 } from '../../core/math';
import { buildTrees } from '../../world/vegetation';
import { studioGround } from './ground';

/** Flat light-concrete ground under the test roads (stands in for building lots). */
function lotGround(group: THREE.Group, size = 400): void {
  const m = surfaceMaterial(concreteSet(), { color: 0xb7b3aa });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
  g.rotation.x = -Math.PI / 2;
  g.position.y = -0.01;
  const uv = g.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size * 0.5, uv.getY(i) * size * 0.5);
  g.receiveShadow = true;
  group.add(g);
}

/** Simple street-wall boxes so the corner reads against a building line. */
function blockWalls(group: THREE.Group, half: number): void {
  const mat = new THREE.MeshStandardMaterial({ color: 0x8f5a48, roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x2c3a40, roughness: 0.15, metalness: 0.4 });
  const off = half + 3.4;
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const w = 60;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 11, w), mat);
      b.position.set(sx * (off + w / 2), 5.5, sz * (off + w / 2));
      b.castShadow = b.receiveShadow = true;
      group.add(b);
      const sf = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 3.2, w + 0.2), glass);
      sf.position.set(b.position.x, 1.9, b.position.z);
      group.add(sf);
    }
  }
}

function crossNet(advance: 'EW' | 'NS' | undefined): RoadNetwork {
  const nodes: NodeDef[] = [
    { id: 'C', x: 0, z: 0, control: 'signal', signal: { advance, offset: 0, ewGreen: 20, nsGreen: 18 } },
    { id: 'N', x: 0, z: -200, control: 'none' },
    { id: 'S', x: 0, z: 200, control: 'none' },
    { id: 'E', x: 200, z: 0, control: 'none' },
    { id: 'W', x: -200, z: 0, control: 'none' },
  ];
  const ew = { limit: 50, kind: 'city' as const, name: 'Queen St W', area: 'Downtown', streetcar: true, lanesF: 2, lanesB: 2 };
  const ns = { limit: 50, kind: 'city' as const, name: 'Spadina Ave', area: 'Downtown', lanesF: 2, lanesB: 2 };
  const edges: EdgeDef[] = [
    { id: 'cn', from: 'C', to: 'N', ...ns },
    { id: 'cs', from: 'C', to: 'S', ...ns },
    { id: 'ce', from: 'C', to: 'E', ...ew },
    { id: 'cw', from: 'C', to: 'W', ...ew },
  ];
  return new RoadNetwork(nodes, edges);
}

/** Night factor hook for previews. */
function nightHook(engine: { sky: { nightFactor: number } }, onTick: (fn: (dt: number, t: number) => void) => void): void {
  onTick(() => streetNight(engine.sky.nightFactor));
}

registerPreview('signals', ({ group, engine, onTick }) => {
  const q = new URLSearchParams(location.search);
  const net = crossNet((q.get('advance') as 'EW' | 'NS' | null) ?? 'EW');
  lotGround(group);
  group.add(buildRoadGeometry(net));
  if (!q.has('nowalls')) blockWalls(group, 6.85);
  const sig = new SignalSystem(net);
  group.add(sig.group);
  // optional fixed signal time (&t=12.5) so frames are reproducible
  const tFix = q.has('t') ? Number(q.get('t')) : null;
  onTick((_dt, t) => sig.update(tFix ?? t));
  nightHook(engine, onTick);
});

/* ------------------------------------------------------------------ */
/* furniture line-up                                                   */
/* ------------------------------------------------------------------ */

/** Road + curb + 3.4 m sidewalk strip along x (curb face at z = -2, walk top 0.14). */
function straightWalk(group: THREE.Group, len: number): void {
  const walk = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, SIDEWALK_W), surfaceMaterial(concreteSet(), { color: 0xc4c1ba }));
  walk.position.set(0, 0.07, -2 - SIDEWALK_W / 2);
  const uv = walk.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len * 0.5, uv.getY(i) * SIDEWALK_W * 0.5);
  walk.receiveShadow = true;
  group.add(walk);
  const back = new THREE.Mesh(new THREE.BoxGeometry(len, 9, 1), new THREE.MeshStandardMaterial({ color: 0x8f5a48, roughness: 0.85 }));
  back.position.set(0, 4.5, -2 - SIDEWALK_W - 0.5);
  back.receiveShadow = true;
  group.add(back);
  const sf = new THREE.Mesh(new THREE.BoxGeometry(len, 3.0, 0.1), new THREE.MeshStandardMaterial({ color: 0x27323a, roughness: 0.12, metalness: 0.3 }));
  sf.position.set(0, 1.65, -2 - SIDEWALK_W - 0.02);
  group.add(sf);
}

registerPreview('furniture', ({ group, engine, onTick }) => {
  studioGround(group);
  straightWalk(group, 110);
  const collision = new CollisionWorld();
  const furn = new Furniture(collision, mulberry32(7));
  const y = 0.14;
  const zc = (d: number): number => -2 - d; // d metres behind the curb face
  const toRoad = 0; // +z
  const along = Math.PI / 2; // +x
  let x = -50;
  const next = (w: number): number => {
    const c = x + w / 2;
    x += w + 1.2;
    return c;
  };
  furn.streetlight(next(1), zc(0.6), toRoad, y, false, { curbDist: 0.6, lamp: 'hps' });
  furn.streetlight(next(1), zc(0.6), toRoad, y, false, { curbDist: 0.6, lamp: 'led' });
  furn.acorn(next(0.6), zc(0.8), y);
  {
    const hx = next(1.5);
    furn.hydroPole(hx, zc(0.4), toRoad, true, y);
    furn.guy(hx, zc(0.4), Math.PI, y, 8.5, 2.6);
  }
  furn.hydrant(next(0.5), zc(0.45), y, toRoad);
  furn.postbox(next(0.6), zc(0.6), Math.PI, y);
  furn.bin(next(1.2), zc(0.55), y, Math.PI);
  furn.bench(next(1.8), zc(0.7), toRoad, y);
  furn.shelter(next(4.4), zc(1.55), toRoad, y);
  furn.infoPillar(next(1.3), zc(0.6), along, y);
  furn.pubCorral(next(1.1), zc(0.5), Math.PI, y, 2);
  for (let i = 0; i < 3; i++) furn.postRing(next(0.6), zc(0.68), along, y, i);
  {
    const bx = next(5);
    furn.bikeShareStation(bx - 2.5, zc(1.3), along, y, 5, 0);
  }
  furn.greenP(next(0.4), zc(0.5), Math.PI, y);
  furn.ttcStop(next(0.4), zc(0.5), -Math.PI / 2, y, '501', 'Queen');
  furn.aFrame(next(0.6), zc(3.0), along, y);
  furn.treePit(next(1.2), zc(0.72), along, y, 'grate', 1.2);
  furn.treePit(next(1.3), zc(0.72), along, y, 'open', 1.3);
  furn.treePit(next(1.3), zc(0.72), along, y, 'pebble', 1.3);
  furn.tactilePlate(next(2.4), zc(0.42), toRoad, y, 2.4, 0.6, false);
  furn.tactilePlate(next(2.4), zc(0.42), toRoad, y, 2.4, 0.6, true);
  {
    const sx = next(0.2);
    const pole = furn.signPole(sx, zc(0.5), y, 3.2);
    furn.poleSigns(pole, Math.PI / 2, 2.9, [['noStopping', '7 AM-10 AM|3 PM-7 PM|MON-FRI']]);
  }
  furn.finish(group);
  nightHook(engine, onTick);
  (window as unknown as { __furnEnd: number }).__furnEnd = x;
});

/* ------------------------------------------------------------------ */
/* dressed Queen-St-like block face                                    */
/* ------------------------------------------------------------------ */

registerPreview('blockface', ({ group, engine, onTick }) => {
  const nodes: NodeDef[] = [
    { id: 'A', x: -80, z: 0, control: 'none' },
    { id: 'B', x: 80, z: 0, control: 'none' },
  ];
  const edges: EdgeDef[] = [{ id: 'q', from: 'A', to: 'B', limit: 50, kind: 'city', name: 'Queen St W', area: 'Downtown', streetcar: true, lanesF: 2, lanesB: 2 }];
  const net = new RoadNetwork(nodes, edges);
  lotGround(group);
  group.add(buildRoadGeometry(net));
  const e = net.edge('q');
  // street walls with storefront glass on both sides
  const brick = new THREE.MeshStandardMaterial({ color: 0x8f4535, roughness: 0.85 });
  const buff = new THREE.MeshStandardMaterial({ color: 0xb9a57c, roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x26313a, roughness: 0.1, metalness: 0.35 });
  for (const side of [1, -1]) {
    const zf = -side * (e.halfL + SIDEWALK_W);
    for (let i = 0; i < 24; i++) {
      const w = 6 + (i % 3);
      const x0 = -80 + i * 7;
      const h = 8 + ((i * 7) % 5);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 12), i % 4 === 1 ? buff : brick);
      b.position.set(x0 + w / 2, h / 2, zf - side * 6);
      b.castShadow = b.receiveShadow = true;
      group.add(b);
      const g = new THREE.Mesh(new THREE.BoxGeometry(w - 0.8, 2.8, 0.1), glass);
      g.position.set(x0 + w / 2, 1.6, zf - side * 0.02);
      group.add(g);
    }
  }
  const collision = new CollisionWorld();
  const rng = mulberry32(42);
  const furn = new Furniture(collision, rng);
  const spots: Array<{ x: number; z: number }> = [];
  for (const side of [1, -1] as const) {
    const r = dressBlockFace(furn, { edge: e, side, s0: 10, s1: 150, kind: 'main', streetcarStop: side > 0, rng, route: '501', stopName: 'Queen' });
    spots.push(...r.treePits);
  }
  furn.finish(group);
  buildTrees(spots.map((s) => ({ x: s.x, z: s.z, kind: 'maple' as const, scale: 0.75 })), group, collision, rng);
  nightHook(engine, onTick);
});
