/**
 * The raised centre median of University Avenue: a granite kerb, long
 * planters of lawn behind low granite walls, clipped hedges and a row of
 * trees, broken at each junction with rounded noses.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { polylineAt } from '../core/math';
import type { CollisionWorld } from '../physics/collision';
import type { RoadNetwork } from './network';
import { lawnMaterial, type TreeSpot } from './vegetation';
import type { BushSpot } from './veg/hedge';

/** Plan outline of a bar with round ends, length along +y of the shape. */
function capsule(halfW: number, len: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, len / 2 - halfW, halfW, 0, Math.PI, false);
  s.absarc(0, -len / 2 + halfW, halfW, Math.PI, Math.PI * 2, false);
  s.closePath();
  return s;
}

/** A capsule slab standing on y = 0, long axis along z. */
function slab(halfW: number, len: number, h: number, bevel: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(capsule(halfW - bevel, len - bevel * 2), { depth: h - bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 14 });
  return g.rotateX(-Math.PI / 2);
}

export function buildMedians(net: RoadNetwork, group: THREE.Group, collision: CollisionWorld, trees: TreeSpot[], bushes: BushSpot[], rng: () => number): void {
  const stone: THREE.BufferGeometry[] = [];
  const grass: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  for (const e of net.edges.values()) {
    const W = e.def.median;
    if (!W) continue;
    const s0 = net.nodes.get(e.def.from)!.radius + 6.5;
    const s1 = e.len - net.nodes.get(e.def.to)!.radius - 6.5;
    const mid = polylineAt(e.center, (s0 + s1) / 2);
    const heading = Math.atan2(mid.dir.x, mid.dir.z);
    const put = (g: THREE.BufferGeometry, s: number, y: number): THREE.BufferGeometry => {
      const p = polylineAt(e.center, s).point;
      return g.applyMatrix4(m.compose(new THREE.Vector3(p.x, y, p.z), q.setFromAxisAngle(up, heading), one));
    };
    const len = s1 - s0;
    stone.push(put(slab(W / 2, len, 0.17, 0.03), (s0 + s1) / 2, 0.02));
    collision.addOBB({ x: mid.point.x, z: mid.point.z, heading, halfW: W / 2, halfL: len / 2, tag: 'median' });
    // planters about 34 m long with a paved gap between them
    const n = Math.max(1, Math.round((len - 6) / 38));
    const pitch = (len - 6) / n;
    const pl = pitch - 3.5;
    const hw = W / 2 - 0.9;
    for (let i = 0; i < n; i++) {
      const c = s0 + 3 + (i + 0.5) * pitch;
      stone.push(put(slab(hw, pl, 0.42, 0.025), c, 0.17));
      const lawn = new THREE.ShapeGeometry(capsule(hw - 0.22, pl - 0.44), 14).rotateX(-Math.PI / 2);
      const placed = put(lawn, c, 0.605);
      const P = placed.getAttribute('position');
      const uv = placed.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, P.getX(k), P.getZ(k));
      grass.push(placed);
      const f = polylineAt(e.center, c);
      const at = (ds: number, lat: number): { x: number; z: number } => ({ x: f.point.x + f.dir.x * ds + f.dir.z * lat, z: f.point.z + f.dir.z * ds - f.dir.x * lat });
      const cnt = Math.floor((pl - 5) / 10.5);
      for (let k = 0; k <= cnt; k++) {
        const ds = -((cnt * 10.5) / 2) + k * 10.5 + (rng() - 0.5) * 0.8;
        if (rng() < 0.08) continue;
        trees.push({ ...at(ds, (rng() - 0.5) * 0.3), y: 0.58, context: 'downtown', scale: 0.85 + rng() * 0.3 });
      }
      // low shrubs around the noses and in loose drifts between the trunks
      for (const end of [-1, 1]) for (let k = 0; k < 5; k++) bushes.push({ ...at(end * (pl / 2 - 1.5 - k * 0.35), (k % 2 ? 1 : -1) * (0.3 + 0.18 * k)), s: 0.42 + rng() * 0.2, y: 0.58 });
      for (let ds = -pl / 2 + 5; ds < pl / 2 - 5; ds += 1.1) if (Math.sin(ds * 0.7 + i) > 0.1) bushes.push({ ...at(ds, (rng() - 0.5) * 1.1), s: 0.36 + rng() * 0.22, y: 0.58 });
    }
  }
  if (!stone.length) return;
  // speckled stone with a joint every 1.5 m (UVs are in metres)
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(512, 512);
  for (let i = 0; i < 512 * 512; i++) {
    const y = Math.floor(i / 512);
    const joint = y < 4 ? 0.45 : 1;
    const v = (128 + (rng() - 0.5) * 46 + 4 * Math.sin(((i % 512) * Math.PI) / 128 + 2 * Math.sin((y * Math.PI) / 256)) * Math.sin((y * Math.PI) / 128)) * joint;
    img.data.set([v * 1.02, v, v * 0.965, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.setScalar(1 / 1.5);
  tex.anisotropy = 8;
  const granite = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82 });
  granite.name = 'median-granite';
  const sm = new THREE.Mesh(mergeGeometries(stone.map((g) => (g.index ? g.toNonIndexed() : g)))!, granite);
  sm.castShadow = sm.receiveShadow = true;
  const lm = new THREE.Mesh(mergeGeometries(grass)!, lawnMaterial());
  lm.receiveShadow = true;
  group.add(sm, lm);
}
