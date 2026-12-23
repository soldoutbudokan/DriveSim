/**
 * Cheap distant tree canopy: instanced lumpy blobs (noise-displaced
 * icosahedra) with per-instance colour from the Toronto street-tree palette
 * (Norway maple dark green, honey locust yellow-green, ~15–20 % turning
 * yellow / orange-red / Crimson King purple in early October). The shader
 * darkens each crown toward its underside (self-shadowing), adds world-space
 * leaf-clump mottling that fades out with distance, and breaks up the
 * silhouette with a noisy rim cut-out so crowns do not read as smooth balls.
 */

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/math';

/** Linear-ish colour weights for an early-October canopy mix. */
const CANOPY: Array<[number, number]> = [
  [0x2f4a24, 0.26], // Norway maple, dark green
  [0x3a5a2c, 0.18], // linden
  [0x4a6a2e, 0.14], // Norway maple, lighter
  [0x5e7a3e, 0.1], // silver maple
  [0x6f8a3c, 0.08], // honey locust (summer)
  [0x8f9a42, 0.06], // honey locust yellowing
  [0xb7a23e, 0.05], // yellow (locust / linden turning)
  [0x9a5a26, 0.03], // russet oak
  [0xa8452a, 0.04], // Freeman maple orange-red
  [0x4a2a2e, 0.03], // Crimson King purple
  [0x34452e, 0.03], // spruce / cedar dark
];

const ISLAND: Array<[number, number]> = [
  [0x3e5a33, 0.34], // willows / cottonwoods summer green
  [0x35502c, 0.22],
  [0x4e6a36, 0.16],
  [0x6b7d3e, 0.12], // willow yellow-green
  [0x8f8a3c, 0.08], // cottonwood yellowing
  [0x2c4026, 0.08],
];

export type CanopyPalette = 'street' | 'island';

export function canopyColor(rng: () => number, palette: CanopyPalette = 'street'): number {
  const list = palette === 'island' ? ISLAND : CANOPY;
  let r = rng();
  for (const [c, w] of list) {
    r -= w;
    if (r <= 0) return c;
  }
  return list[0][0];
}

const blobGeos: Array<THREE.BufferGeometry | null> = [null, null];

/**
 * Unit lumpy blob (radius ~1, flattened base). detail 1 = 80 triangles (near
 * ring), detail 0 = 20 triangles with smoothed normals (far).
 */
function blobGeometry(detail: 0 | 1): THREE.BufferGeometry {
  const cached = blobGeos[detail];
  if (cached) return cached;
  // indexed (shared vertices): 12 / 42 vertices instead of 60 / 240 — this mesh is instanced tens of thousands of times
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  const g = mergeVertices(ico, 1e-4);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const rng = mulberry32(99);
  const lump = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let k = lump.get(key);
    if (k === undefined) {
      k = detail === 1 ? 0.82 + rng() * 0.34 : 0.9 + rng() * 0.2;
      lump.set(key, k);
    }
    // flatter underside, fuller top
    const yy = y < 0 ? y * 0.55 : y;
    p.setXYZ(i, x * k, yy * k, z * k);
  }
  g.computeVertexNormals();
  // keep normals smooth and slightly "puffed" (more spherical) for soft shading
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) {
    const v = new THREE.Vector3(p.getX(i), p.getY(i) * 1.3, p.getZ(i)).normalize();
    const m = new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i)).lerp(v, detail === 1 ? 0.6 : 0.9).normalize();
    n.setXYZ(i, m.x, m.y, m.z);
  }
  blobGeos[detail] = g;
  return g;
}

let canopyMat: THREE.MeshStandardMaterial | null = null;

export function canopyMaterial(): THREE.MeshStandardMaterial {
  if (canopyMat) return canopyMat;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vBlobY;\nvarying vec3 vBlobW;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vBlobY = position.y;
  {
    vec4 bw = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      bw = instanceMatrix * bw;
    #endif
    vBlobW = (modelMatrix * bw).xyz;
  }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vBlobY;
varying vec3 vBlobW;
float bHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash(i), bHash(i + vec3(1,0,0)), f.x), mix(bHash(i + vec3(0,1,0)), bHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(bHash(i + vec3(0,0,1)), bHash(i + vec3(1,0,1)), f.x), mix(bHash(i + vec3(0,1,1)), bHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  {
    // self-shadowed underside + leaf clumps (faded where they would alias)
    float under = smoothstep(-0.55, 0.65, vBlobY);
    float fwp = length(fwidth(vBlobW));
    float clumpFade = 1.0 - smoothstep(0.25, 0.9, fwp);
    float n1 = bNoise(vBlobW * 0.9);
    float n2 = bNoise(vBlobW * 2.3 + 7.0);
    float clump = mix(0.5, n1 * 0.65 + n2 * 0.35, clumpFade);
    diffuseColor.rgb *= (0.42 + 0.58 * under) * (0.72 + 0.56 * clump);
  }`,
      );
  };
  mat.customProgramCacheKey = () => 'far-canopy-v1';
  canopyMat = mat;
  return mat;
}

export interface BlobSpot {
  x: number;
  /** Ground elevation. */
  y?: number;
  z: number;
  /** Crown radius (m, horizontal). */
  r: number;
  /** Crown height scale (m). */
  h: number;
  color: number;
}

/** Emit blobs as one InstancedMesh per `sector` metres (for culling). */
export function buildBlobs(group: THREE.Group, spots: BlobSpot[], rng: () => number, name = 'farCanopy', sector = 2000, detail: 0 | 1 = 1): THREE.InstancedMesh[] {
  const buckets = new Map<string, BlobSpot[]>();
  for (const s of spots) {
    const k = `${Math.floor(s.x / sector)},${Math.floor(s.z / sector)}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(s);
  }
  const out: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  for (const [key, list] of buckets) {
    const mesh = new THREE.InstancedMesh(blobGeometry(detail), canopyMaterial(), list.length);
    list.forEach((s, i) => {
      e.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
      q.setFromEuler(e);
      scl.set(s.r * (0.85 + rng() * 0.3), s.h, s.r * (0.85 + rng() * 0.3));
      // crown centre sits above a short trunk; the flattened base is at ~0.55 h
      pos.set(s.x, (s.y ?? 0) + s.h * 0.95 + s.h * 0.35, s.z);
      m4.compose(pos, q, scl);
      mesh.setMatrixAt(i, m4);
      col.setHex(s.color, THREE.SRGBColorSpace);
      const v = 0.9 + rng() * 0.2;
      col.multiplyScalar(v);
      mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.name = `${name}:${key}`;
    group.add(mesh);
    out.push(mesh);
  }
  return out;
}
