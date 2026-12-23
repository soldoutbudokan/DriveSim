/**
 * Rogers Centre (SkyDome, 1989), closed-roof configuration: a ~208 m grey
 * precast drum with tall window slots, a red signage band, and the four-panel
 * retractable roof (fixed north quarter-dome, two nested barrel-vault panels,
 * the rotating south quarter-dome) as stepped, ribbed pale-silver shells
 * peaking at 86 m. The panel overlaps show as steps and the ribs as fine
 * transverse lines, so it never reads as a smooth white dome.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas, tex } from '../materials';
import { FacadeMeshBuilder, FacadeStyle } from './facade';

const WALL_TOP = 38;
const PEAK = 86;

/** Ribbed roof panel texture: ribs every ~6 m along U, faint panel seams along V. */
function roofTex(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = 'rgb(206,206,202)';
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) {
    g.fillStyle = 'rgba(95,97,98,0.55)';
    g.fillRect(x, 0, 2, 256);
    g.fillStyle = 'rgba(255,255,255,0.45)';
    g.fillRect(x + 2, 0, 1, 256);
  }
  for (let y = 0; y < 256; y += 32) {
    g.fillStyle = 'rgba(120,122,122,0.2)';
    g.fillRect(0, y, 256, 1);
  }
  const t = tex(c, { aniso: 8 });
  t.repeat.set(1 / 96, 1 / 96);
  return t;
}

/** Roof height above grade at plan position (x, z) relative to the centre (closed). */
function domeY(x: number, z: number, R: number): number {
  const r2 = (x * x + z * z) / (R * R);
  return WALL_TOP + (PEAK - WALL_TOP) * Math.pow(Math.max(0, 1 - r2), 0.62);
}

export function buildRogersCentre(parent: THREE.Group, facades: FacadeMeshBuilder, cx: number, cz: number, R: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'rogersCentre';

  /* ---- drum walls (facade shader: tall slots in grey precast) ---- */
  const N = 96;
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    ring.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]);
  }
  // lower drum: concourse levels, tall narrow openings
  facades.add(wallBand(ring, 0, 26), { style: FacadeStyle.Punched, floorH: 8.6, bayW: 4.3, wall: 0xa9a7a2, glass: 0x2c3236, lit: 0.6, seed: 77 });
  // upper drum: blank precast with fewer slots (the 500 level), slightly lighter
  const inner = ring.map(([x, z]): [number, number] => [cx + (x - cx) * 0.985, cz + (z - cz) * 0.985]);
  facades.add(wallBand(inner, 26, WALL_TOP), { style: FacadeStyle.Punched, floorH: 12, bayW: 12.5, wall: 0xb2b0ab, glass: 0x30363a, lit: 0.3, seed: 78 });

  /* ---- red Rogers signage band + video board on the north-east face ---- */
  const signMat = new THREE.MeshStandardMaterial({ color: 0xc8251c, roughness: 0.5, metalness: 0.1, emissive: new THREE.Color(0xff3020), emissiveIntensity: 0 });
  const signs: THREE.BufferGeometry[] = [];
  for (const a0 of [-0.95, -0.35, 2.25]) {
    const arc = new THREE.CylinderGeometry(R + 0.4, R + 0.4, 3.4, 12, 1, true, a0, 0.34);
    arc.translate(cx, 29, cz);
    signs.push(arc.toNonIndexed());
  }
  const signMesh = new THREE.Mesh(mergeGeometries(signs, false)!, signMat);
  signMat.side = THREE.DoubleSide;
  group.add(signMesh);

  /* ---- roof: four panels as stepped shells ---- */
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: roofTex(), roughness: 0.45, metalness: 0.35, emissive: new THREE.Color(0xd8e0ff), emissiveIntensity: 0 });
  const roofParts: THREE.BufferGeometry[] = [];
  // panel bands along z (north = -z): [z0, z1, lift] in units of R
  const panels: Array<[number, number, number]> = [
    [-1.0, -0.42, 0.0], // fixed north quarter-dome (lowest)
    [-0.46, 0.04, 1.8], // barrel panel 2 (sits over panel 1's edge)
    [0.0, 0.5, 3.4], // barrel panel 3
    [0.44, 1.0, 1.6], // rotating south quarter-dome (tucks under panel 3)
  ];
  for (const [z0, z1, lift] of panels) roofParts.push(roofPanel(cx, cz, R, z0 * R, z1 * R, lift));
  // track beam ring at the wall top
  const beam = new THREE.CylinderGeometry(R + 0.6, R + 0.6, 2.2, N, 1, true);
  beam.translate(cx, WALL_TOP + 1.1, cz);
  roofParts.push(beam.toNonIndexed());
  const roof = new THREE.Mesh(mergeGeometries(roofParts, false)!, roofMat);
  roof.name = 'rogersRoof';
  group.add(roof);

  // roof-edge cap so the shells do not show a gap above the drum from below
  const capMat = new THREE.MeshStandardMaterial({ color: 0x8e8d89, roughness: 0.8 });
  const capRing = new THREE.RingGeometry(R * 0.86, R + 0.6, N, 1);
  capRing.rotateX(-Math.PI / 2);
  capRing.translate(cx, WALL_TOP - 0.3, cz);
  group.add(new THREE.Mesh(capRing, capMat));

  group.userData.setNight = (f: number): void => {
    signMat.emissiveIntensity = f * 1.4;
    roofMat.emissiveIntensity = f * 0.05;
  };
  parent.add(group);
  return group;
}

/** Vertical wall band through a closed ring (facade UVs in metres). */
function wallBand(ring: Array<[number, number]>, y0: number, y1: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  let u = 0;
  // centroid for outward normals
  let mx = 0;
  let mz = 0;
  for (const [x, z] of ring) {
    mx += x;
    mz += z;
  }
  mx /= ring.length;
  mz /= ring.length;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(bx - ax, bz - az);
    const ex = (ax + bx) / 2 - mx;
    const ez = (az + bz) / 2 - mz;
    const el = Math.hypot(ex, ez);
    const nx = ex / el;
    const nz = ez / el;
    const quad = [
      [ax, y0, az, u, y0],
      [bx, y0, bz, u + len, y0],
      [bx, y1, bz, u + len, y1],
      [ax, y0, az, u, y0],
      [bx, y1, bz, u + len, y1],
      [ax, y1, az, u, y1],
    ];
    for (const q of quad) {
      pos.push(q[0], q[1], q[2]);
      uv.push(q[3], q[4]);
      nrm.push(nx, 0, nz);
    }
    u += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return windOutward(g);
}

function windOutward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    A.fromBufferAttribute(p, i);
    B.fromBufferAttribute(p, i + 1).sub(A);
    C.fromBufferAttribute(p, i + 2).sub(A);
    const f = B.cross(C);
    if (f.x * n.getX(i) + f.y * n.getY(i) + f.z * n.getZ(i) < 0) {
      for (const attr of [p, n, uv]) {
        for (let k = 0; k < attr.itemSize; k++) {
          const t = attr.getComponent(i + 1, k);
          attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
          attr.setComponent(i + 2, k, t);
        }
      }
    }
  }
  return g;
}

/**
 * One roof panel: the part of the dome surface between z0 and z1 (plan),
 * lifted by `lift` metres, with vertical step faces at both panel edges.
 * U runs across the panel (E–W) so the rib stripes are transverse arches.
 */
function roofPanel(cx: number, cz: number, R: number, z0: number, z1: number, lift: number): THREE.BufferGeometry {
  const nx = 40;
  const nz = 12;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const Rr = R + 0.6;
  for (let j = 0; j <= nz; j++) {
    const z = z0 + ((z1 - z0) * j) / nz;
    const half = Math.sqrt(Math.max(0, Rr * Rr - z * z));
    for (let i = 0; i <= nx; i++) {
      const x = -half + (2 * half * i) / nx;
      const y = domeY(x, z, Rr) + lift * Math.pow(Math.max(0, 1 - (x * x + z * z) / (Rr * Rr)), 0.3);
      pos.push(cx + x, y, cz + z);
      uv.push(x + Rr, z + Rr);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      idx.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1);
    }
  }
  const surf = new THREE.BufferGeometry();
  surf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  surf.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  surf.setIndex(idx);
  surf.computeVertexNormals();
  // make sure the shell faces up
  const nrm = surf.getAttribute('normal') as THREE.BufferAttribute;
  let up = 0;
  for (let i = 0; i < nrm.count; i++) up += nrm.getY(i);
  if (up < 0) {
    const ix = surf.getIndex()!;
    for (let i = 0; i < ix.count; i += 3) {
      const t = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, t);
    }
    surf.computeVertexNormals();
  }
  const parts = [surf.toNonIndexed()];
  // step faces at the panel edges (drop of `lift` + 1 m fascia)
  for (const [z, sgn] of [[z0, -1], [z1, 1]] as Array<[number, number]>) {
    const half = Math.sqrt(Math.max(0, Rr * Rr - z * z));
    const fp: number[] = [];
    const fu: number[] = [];
    for (let i = 0; i < nx; i++) {
      const xa = -half + (2 * half * i) / nx;
      const xb = -half + (2 * half * (i + 1)) / nx;
      const ya = domeY(xa, z, Rr) + lift * Math.pow(Math.max(0, 1 - (xa * xa + z * z) / (Rr * Rr)), 0.3);
      const yb = domeY(xb, z, Rr) + lift * Math.pow(Math.max(0, 1 - (xb * xb + z * z) / (Rr * Rr)), 0.3);
      const d = 1.2 + lift;
      fp.push(cx + xa, ya, cz + z, cx + xb, yb, cz + z, cx + xb, yb - d, cz + z, cx + xa, ya, cz + z, cx + xb, yb - d, cz + z, cx + xa, ya - d, cz + z);
      fu.push(xa, 0, xb, 0, xb, 1, xa, 0, xb, 1, xa, 1);
    }
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    f.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2));
    const fn = new Float32Array(fp.length);
    for (let i = 2; i < fn.length; i += 3) fn[i] = sgn;
    f.setAttribute('normal', new THREE.Float32BufferAttribute(fn, 3));
    parts.push(windOutward(f));
  }
  return mergeGeometries(parts, false)!;
}
