/** Small shared geometry helpers for far-away dressing. */

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Unit cube (−0.5…0.5) with chamfered edges and corners: 6 faces, 12 edge
 * bevels and 8 corner triangles (44 triangles). Cheaper than
 * RoundedBoxGeometry and enough to make quarried blocks catch light on
 * their arrises instead of reading as CG boxes.
 */
export function chamferBox(c = 0.08): THREE.BufferGeometry {
  const h = 0.5;
  const i = h - c;
  const tris: number[][] = [];
  const quad = (a: number[], b: number[], cc: number[], d: number[]): void => {
    tris.push(a, b, cc, a, cc, d);
  };
  // the 24 vertices: each corner contributes one vertex per adjacent face
  const v = (sx: number, sy: number, sz: number, face: 'x' | 'y' | 'z'): number[] => [face === 'x' ? sx * h : sx * i, face === 'y' ? sy * h : sy * i, face === 'z' ? sz * h : sz * i];
  const S = [-1, 1];
  // faces
  for (const s of S) {
    quad(v(s, -1, -1, 'x'), v(s, 1, -1, 'x'), v(s, 1, 1, 'x'), v(s, -1, 1, 'x'));
    quad(v(-1, s, -1, 'y'), v(1, s, -1, 'y'), v(1, s, 1, 'y'), v(-1, s, 1, 'y'));
    quad(v(-1, -1, s, 'z'), v(1, -1, s, 'z'), v(1, 1, s, 'z'), v(-1, 1, s, 'z'));
  }
  // edge bevels
  for (const a of S) {
    for (const b of S) {
      // edges along x (between y and z faces)
      quad(v(-1, a, b, 'y'), v(1, a, b, 'y'), v(1, a, b, 'z'), v(-1, a, b, 'z'));
      // along y (between x and z faces)
      quad(v(a, -1, b, 'x'), v(a, 1, b, 'x'), v(a, 1, b, 'z'), v(a, -1, b, 'z'));
      // along z (between x and y faces)
      quad(v(a, b, -1, 'x'), v(a, b, 1, 'x'), v(a, b, 1, 'y'), v(a, b, -1, 'y'));
    }
  }
  // corners
  for (const a of S) for (const b of S) for (const d of S) tris.push(v(a, b, d, 'x'), v(a, b, d, 'y'), v(a, b, d, 'z'));
  const pos = new Float32Array(tris.length * 3);
  tris.forEach((p, k) => pos.set(p, k * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  // orient every triangle outward (all faces of a convex solid)
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (let k = 0; k < tris.length; k += 3) {
    A.fromArray(pos, k * 3);
    B.fromArray(pos, k * 3 + 3);
    C.fromArray(pos, k * 3 + 6);
    const n = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
    const m = A.clone().add(B).add(C);
    if (n.dot(m) < 0) {
      pos.set([C.x, C.y, C.z], k * 3 + 3);
      pos.set([B.x, B.y, B.z], k * 3 + 6);
    }
  }
  // flat face normals for the UV projection below
  g.computeVertexNormals();
  // box-projected UVs (dominant axis of each face)
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let k = 0; k < pos.length / 3; k++) {
    const nx = Math.abs(nrm.getX(k));
    const ny = Math.abs(nrm.getY(k));
    const nz = Math.abs(nrm.getZ(k));
    const x = pos[k * 3] + 0.5;
    const y = pos[k * 3 + 1] + 0.5;
    const z = pos[k * 3 + 2] + 0.5;
    if (ny >= nx && ny >= nz) uv.set([x, z], k * 2);
    else if (nx >= nz) uv.set([z, y], k * 2);
    else uv.set([x, y], k * 2);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // share the 24 corner vertices of each face (normals stay per face, so faces and bevels stay crisp)
  return mergeVertices(g, 1e-4);
}
