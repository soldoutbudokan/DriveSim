/**
 * Fleet add-ons mounted on passenger shells: the Beck roof light, the
 * Toronto Police low-profile LED light bar (red driver side / blue
 * passenger side) and push bar. Built once per design, merged into a few
 * meshes on the shared detail material plus per-car lens materials so
 * emergency.ts can flash them through CarLightMats.beaconA/B.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvas } from '../world/materials';
import { cellUV, detailMaterial, type CellName } from './carMaterials';
import { rbox } from './passenger';
import type { Design } from './designs';

export function cellGeo(g: THREE.BufferGeometry, cell: CellName): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const [u, v] = cellUV(cell);
  const n = ng.getAttribute('position').count;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  ng.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
  return ng;
}

export function placed(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
  return g;
}

let roofSignTex: THREE.CanvasTexture | null = null;
function roofSignTexture(): THREE.CanvasTexture {
  if (roofSignTex) return roofSignTex;
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#e9e8e2';
  g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#1e5a2a';
  g.font = '800 44px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('TAXI', 128, 34);
  roofSignTex = new THREE.CanvasTexture(c);
  roofSignTex.colorSpace = THREE.SRGBColorSpace;
  return roofSignTex;
}

export interface Extras {
  group: THREE.Group;
  beaconA?: THREE.MeshStandardMaterial;
  beaconB?: THREE.MeshStandardMaterial;
}

/** Beck roof light: white box with TAXI on both faces, softly lit. */
export function taxiRoofLight(design: Design): Extras {
  const s = design.shell;
  const z = (s.windshield[0] + s.bPillar[0]) / 2 - 0.08;
  const y = s.top.at(z);
  const group = new THREE.Group();
  const base = new THREE.Mesh(cellGeo(placed(rbox(0.5, 0.03, 0.16, 0.012, 0.006, 2), 0, y + 0.012, z), 'satin'), detailMaterial());
  const mat = new THREE.MeshStandardMaterial({
    color: 0xeeeeea,
    map: roofSignTexture(),
    emissive: 0xfff3d8,
    emissiveMap: roofSignTexture(),
    emissiveIntensity: 0.55,
    roughness: 0.4,
  });
  const box = rbox(0.62, 0.13, 0.2, 0.04, 0.02, 3);
  // UV: front/back faces show the sign, sides get the plain white edge of the texture
  const pos = box.getAttribute('position') as THREE.BufferAttribute;
  const nrm = box.getAttribute('normal') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const facing = Math.abs(nrm.getZ(i)) > 0.6;
    const flip = nrm.getZ(i) < 0 ? -1 : 1;
    uv[i * 2] = facing ? 0.5 + (pos.getX(i) / 0.62) * flip : 0.02;
    uv[i * 2 + 1] = facing ? 0.5 + pos.getY(i) / 0.13 : 0.9;
  }
  box.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const sign = new THREE.Mesh(placed(box, 0, y + 0.09, z), mat);
  base.castShadow = sign.castShadow = true;
  group.add(base, sign);
  return { group };
}

/** Low-profile LED light bar + push bar for the Toronto Police Interceptor Utility. */
export function policeKit(design: Design): Extras {
  const s = design.shell;
  const d = design.dress;
  const group = new THREE.Group();
  const det = detailMaterial();
  // light bar above the B-pillar
  const z = s.bPillar[1] + 0.12;
  const y = s.top.at(z);
  const W = 1.24;
  const H = 0.07;
  const D = 0.3;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(cellGeo(placed(rbox(W, 0.03, D, 0.03, 0.01, 2), 0, y + 0.045, z), 'gloss'));
  for (const fx of [-0.42, 0.42])
    for (const fz of [-0.1, 0.1]) parts.push(cellGeo(placed(new THREE.BoxGeometry(0.06, 0.035, 0.06), fx, y + 0.017, z + fz), 'satin'));
  group.add(new THREE.Mesh(mergeGeometries(parts, false)!, det));
  // lens modules: red on the driver side (+x), blue on the passenger side
  const lens = (color: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.18, metalness: 0, emissive: color, emissiveIntensity: 0.3 });
  const beaconA = lens(0xff1a12);
  const beaconB = lens(0x1f5cff);
  const half = rbox(W / 2 - 0.03, H, D - 0.02, 0.025, 0.012, 2);
  const lensA = new THREE.Mesh(placed(half.clone(), W / 4, y + 0.06 + H / 2, z), beaconA);
  const lensB = new THREE.Mesh(placed(half, -W / 4, y + 0.06 + H / 2, z), beaconB);
  lensA.castShadow = lensB.castShadow = true;
  group.add(lensA, lensB);
  // push bar: two uprights ahead of the grille, a cross tube and rubber pads
  const zF = s.L / 2;
  const pb: THREE.BufferGeometry[] = [];
  const y0 = 0.36;
  const y1 = d.plateF + 0.4;
  for (const x of [-0.3, 0.3]) {
    pb.push(cellGeo(placed(new THREE.CylinderGeometry(0.028, 0.028, y1 - y0, 10), x, (y0 + y1) / 2, zF + 0.1), 'pushBar'));
    pb.push(cellGeo(placed(rbox(0.07, y1 - y0 - 0.06, 0.03, 0.012, 0.006, 1), x, (y0 + y1) / 2, zF + 0.135), 'rubber'));
    // mount back to the frame
    pb.push(cellGeo(placed(new THREE.BoxGeometry(0.05, 0.05, 0.16), x, y0 + 0.06, zF + 0.02), 'pushBar'));
  }
  pb.push(cellGeo(placed(new THREE.CylinderGeometry(0.024, 0.024, 0.66, 10), 0, y1 - 0.04, zF + 0.1, 0, 0, Math.PI / 2), 'pushBar'));
  pb.push(cellGeo(placed(new THREE.CylinderGeometry(0.024, 0.024, 0.66, 10), 0, y0 + 0.12, zF + 0.1, 0, 0, Math.PI / 2), 'pushBar'));
  const bar = new THREE.Mesh(mergeGeometries(pb, false)!, det);
  bar.castShadow = true;
  group.add(bar);
  return { group, beaconA, beaconB };
}
