/**
 * Transit previews: the TTC Flexity Outlook and the streetcar overhead.
 *
 *  - `flexity`: the car standing on a short Queen-St-like street under its
 *    wire (3/4 front, side, rear via &cam; night via &hour=22; &doors=1
 *    opens the doors; &west=1 shows the westbound sign).
 *  - `overhead`: 240 m of straight two-track street with an intersection at
 *    the middle — what a driver on Queen sees constantly.
 *  - `streetcar-curve`: articulation on a 25 m-radius curve (&t=… freezes the
 *    position along the curve, otherwise the car creeps through it).
 */

import * as THREE from 'three';
import { registerPreview } from '../registry';
import { RoadNetwork, type EdgeDef, type NodeDef } from '../../world/network';
import { buildStreetcarOverhead, RAIL_TOP_Y, TRACK_OFFSET } from '../../world/overhead';
import { buildFlexity, setFlexityNight, type TrackPose } from '../../vehicle/flexity';
import { asphaltSet, concreteSet, facadeSet, surfaceMaterial } from '../../world/materials';
import { mulberry32, polylineAt, polylineLength, type V2 } from '../../core/math';

const GAUGE = 1.495;
const ROAD_HALF = 6.85; // 2 × 3.3 m lanes + gutter each way
const WALK = 3.4;

const q = (): URLSearchParams => new URLSearchParams(location.search);

/** Straight E-W test street: road, curbs, sidewalks, embedded rails, building walls. */
function street(group: THREE.Group, x0: number, x1: number, opts: { cross?: boolean; buildings?: boolean } = {}): RoadNetwork {
  const len = x1 - x0;
  const asphalt = surfaceMaterial(asphaltSet(), { normalScale: 0.8 });
  const conc = surfaceMaterial(concreteSet(), { color: 0xc4c1ba });
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const metreUV = (g: THREE.BufferGeometry, w: number, d: number): THREE.BufferGeometry => {
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
    return g;
  };
  const road = metreUV(new THREE.PlaneGeometry(len, ROAD_HALF * 2), len, ROAD_HALF * 2);
  road.rotateX(-Math.PI / 2);
  mk(road, asphalt, (x0 + x1) / 2, 0.02, 0);
  // big ground plane beyond
  const gp = metreUV(new THREE.PlaneGeometry(len + 200, 260), len + 200, 260);
  gp.rotateX(-Math.PI / 2);
  mk(gp, asphalt, (x0 + x1) / 2, 0.0, 0);
  for (const s of [1, -1]) {
    const walk = metreUV(new THREE.BoxGeometry(len, 0.14, WALK), len, WALK);
    mk(walk, conc, (x0 + x1) / 2, 0.07, s * (ROAD_HALF + WALK / 2));
    const curb = new THREE.BoxGeometry(len, 0.15, 0.15);
    mk(curb, new THREE.MeshStandardMaterial({ color: 0xa9a59d, roughness: 0.9 }), (x0 + x1) / 2, 0.075, s * (ROAD_HALF + 0.075));
  }
  // rails: polished head + dark flangeway for each rail of each track
  const head = new THREE.MeshStandardMaterial({ color: 0xc9cbcd, roughness: 0.22, metalness: 1 });
  const groove = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
  for (const tc of [TRACK_OFFSET, -TRACK_OFFSET]) {
    for (const rs of [-1, 1]) {
      const z = tc + rs * (GAUGE / 2 + 0.03);
      mk(new THREE.BoxGeometry(len, 0.02, 0.062), head, (x0 + x1) / 2, RAIL_TOP_Y - 0.01, z);
      mk(new THREE.BoxGeometry(len, 0.02, 0.042), groove, (x0 + x1) / 2, RAIL_TOP_Y - 0.012, z - rs * 0.052);
    }
  }
  // lane lines: double yellow centre, dashed white lane lines
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.7 });
  const white = new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: 0.7 });
  for (const zz of [-0.09, 0.09]) mk(new THREE.BoxGeometry(len, 0.005, 0.1), yellow, (x0 + x1) / 2, 0.024, zz);
  for (const s of [1, -1]) {
    for (let x = x0 + 2; x < x1; x += 9) mk(new THREE.BoxGeometry(3, 0.005, 0.1), white, x + 1.5, 0.024, s * 3.3);
  }
  if (opts.cross) {
    const cr = metreUV(new THREE.PlaneGeometry(ROAD_HALF * 2 - 3, 260), ROAD_HALF * 2 - 3, 260);
    cr.rotateX(-Math.PI / 2);
    mk(cr, asphalt, 0, 0.021, 0);
  }
  if (opts.buildings) {
    const rng = mulberry32(7);
    const walls: Array<[number, number, number]> = [
      [128, 64, 48],
      [150, 112, 80],
      [168, 150, 120],
      [96, 84, 78],
    ];
    for (const s of [1, -1]) {
      for (let x = x0; x < x1; ) {
        const w = 7 + rng() * 9;
        if (opts.cross && Math.abs(x + w / 2) < ROAD_HALF + WALK + w / 2) {
          x += w;
          continue;
        }
        const h = 8 + rng() * 9;
        const set = facadeSet({ seed: Math.floor(rng() * 1000), style: 'punched', wall: walls[Math.floor(rng() * walls.length)] });
        const mat = surfaceMaterial(set, {});
        const g = new THREE.BoxGeometry(w, h, 10);
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
        const m = mk(g, mat, x + w / 2, h / 2, s * (ROAD_HALF + WALK + 5));
        m.castShadow = true;
        x += w;
      }
    }
  }
  // network: W → C → E streetcar edges + an N-S cross street through C
  const nodes: NodeDef[] = [
    { id: 'W', x: x0, z: 0, control: 'none' },
    { id: 'C', x: 0, z: 0, control: 'signal' },
    { id: 'E', x: x1, z: 0, control: 'none' },
    { id: 'N', x: 0, z: -120, control: 'none' },
    { id: 'S', x: 0, z: 120, control: 'none' },
  ];
  const base = { lanesF: 2, lanesB: 2, limit: 50, kind: 'city' as const, name: 'Queen St W', area: 'Preview', streetcar: true };
  const edges: EdgeDef[] = [
    { id: 'q1', from: 'W', to: 'C', ...base },
    { id: 'q2', from: 'C', to: 'E', ...base },
    { id: 'n1', from: 'N', to: 'C', lanesF: 1, lanesB: 1, limit: 40, kind: 'city', name: 'Cross St', area: 'Preview' },
    { id: 's1', from: 'C', to: 'S', lanesF: 1, lanesB: 1, limit: 40, kind: 'city', name: 'Cross St', area: 'Preview' },
  ];
  return new RoadNetwork(nodes, edges);
}

/** Straight-line track sampler along z = zc heading east (+x) from x = xc. */
function straightTrack(xc: number, zc: number, dirSign: 1 | -1): (offset: number, out: TrackPose) => void {
  return (offset, out) => {
    out.x = xc + dirSign * offset;
    out.y = 0;
    out.z = zc;
    out.heading = dirSign > 0 ? Math.PI / 2 : -Math.PI / 2;
  };
}

/** Sampler along a polyline at arc position s0 (+ offset), extrapolating straight past the ends. */
function polyTrack(poly: V2[], s0: () => number): (offset: number, out: TrackPose) => void {
  const len = polylineLength(poly);
  return (offset, out) => {
    const at = (s: number): V2 => {
      const c = Math.min(Math.max(s, 0), len);
      const smp = polylineAt(poly, c);
      return { x: smp.point.x + smp.dir.x * (s - c), z: smp.point.z + smp.dir.z * (s - c) };
    };
    const s = s0() + offset;
    const p = at(s);
    const a = at(s - 0.9);
    const b = at(s + 0.9);
    out.x = p.x;
    out.z = p.z;
    out.y = 0;
    out.heading = Math.atan2(b.x - a.x, b.z - a.z);
  };
}

registerPreview('flexity', ({ group, engine, onTick }) => {
  const net = street(group, -130, 130, { buildings: q().has('bld') });
  const ov = buildStreetcarOverhead(net, ['q1', 'q2'], mulberry32(3), { streetlights: 'both' });
  group.add(ov.group);
  const west = q().has('west');
  const car = buildFlexity({ sign: west ? { route: '501', top: 'QUEEN', bottom: 'TO LONG BRANCH' } : undefined });
  group.add(car.root);
  // eastbound track is right of travel (z = +1.65); westbound z = -1.65
  car.setPose(west ? straightTrack(0, -TRACK_OFFSET, -1) : straightTrack(0, TRACK_OFFSET, 1));
  const doors = q().has('doors');
  // tuning hooks: &glass=<opacity> &hide=<mesh-name-suffix,...>
  const hide = (q().get('hide') ?? '').split(',').filter(Boolean);
  car.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (q().has('glass') && mesh.name === 'flexity-glass') (mesh.material as THREE.MeshPhysicalMaterial).opacity = Number(q().get('glass'));
    if (hide.some((h) => mesh.name.endsWith(h))) mesh.visible = false;
  });
  onTick((dt) => {
    const nf = engine.sky.nightFactor;
    ov.setNight(nf);
    setFlexityNight(nf);
    car.update(Math.max(dt, 0.5), { doorsOpen: doors, braking: true });
  });
});

registerPreview('overhead', ({ group, engine, onTick }) => {
  const net = street(group, -120, 120, { cross: true, buildings: true });
  const ov = buildStreetcarOverhead(net, ['q1', 'q2'], mulberry32(5), {
    streetlights: 'both',
    stopFlags: [{ edgeId: 'q2', s: 40, side: -1, label: 'Eastbound' }],
  });
  group.add(ov.group);
  if (q().has('car')) {
    // &car=<x>: an eastbound Flexity there; &carv=<m/s> drives it at a fixed 60 fps step
    const car = buildFlexity({});
    group.add(car.root);
    const x0 = Number(q().get('car')) || 40;
    const v = Number(q().get('carv') ?? 0);
    let n = 0;
    car.setPose(straightTrack(x0, TRACK_OFFSET, 1));
    onTick(() => {
      if (v) car.setPose(straightTrack(x0 + (n++ * v) / 60, TRACK_OFFSET, 1));
      car.update(1 / 60, { doorsOpen: false, braking: false });
    });
  }
  // &drive=<m/s>: slide the street past the fixed camera at a steady 60 fps step (flicker checks)
  const drive = Number(q().get('drive') ?? 0);
  let frame = 0;
  onTick(() => {
    ov.setNight(engine.sky.nightFactor);
    if (drive) group.position.x = -(frame++ * drive) / 60;
  });
});

registerPreview('streetcar-curve', ({ group, engine, onTick }) => {
  // ground pad
  const asphalt = surfaceMaterial(asphaltSet(), { normalScale: 0.8 });
  const gp = new THREE.PlaneGeometry(200, 200);
  const uv = gp.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 200, uv.getY(i) * 200);
  gp.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(gp, asphalt);
  ground.receiveShadow = true;
  group.add(ground);
  // track: straight in from the west, 90° left curve R = 25 m, straight north
  const R = Number(q().get('r') ?? 25);
  const poly: V2[] = [];
  for (let x = -60; x < 0; x += 2) poly.push({ x, z: 0 });
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * (Math.PI / 2);
    poly.push({ x: Math.sin(a) * R, z: -(R - Math.cos(a) * R) });
  }
  for (let z = -R - 2; z > -R - 60; z -= 2) poly.push({ x: R, z });
  // rails along the curve
  const railMat = new THREE.MeshStandardMaterial({ color: 0xc9cbcd, roughness: 0.25, metalness: 1 });
  for (const off of [-GAUGE / 2 - 0.03, GAUGE / 2 + 0.03]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[Math.max(0, i - 1)];
      const b = poly[Math.min(poly.length - 1, i + 1)];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const l = Math.hypot(dx, dz);
      pts.push(new THREE.Vector3(poly[i].x + (dz / l) * off, RAIL_TOP_Y - 0.005, poly[i].z - (dx / l) * off));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 400, 0.035, 4, false);
    const m = new THREE.Mesh(tube, railMat);
    m.receiveShadow = true;
    group.add(m);
  }
  const car = buildFlexity({});
  group.add(car.root);
  const fixed = q().get('t');
  let s = fixed !== null ? Number(fixed) : 50;
  const sampler = polyTrack(poly, () => s);
  car.setPose(sampler);
  onTick((dt) => {
    if (fixed === null) s = 50 + ((s - 50 + dt * 2) % 60);
    car.setPose(sampler);
    car.update(dt, { doorsOpen: false, braking: false });
    setFlexityNight(engine.sky.nightFactor);
  });
});
