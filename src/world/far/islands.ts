/**
 * Toronto Islands seen across the harbour: a long, low, flat crescent of
 * sandbar (< 2 m above the lake) under a continuous dark-green deciduous
 * treeline (willows, cottonwoods, silver maples), with sand beaches on the
 * lake side, Billy Bishop airport on the west end (runway, terminal, hangars,
 * a couple of parked Q400s), the RCYC clubhouse and moored sailboats on the
 * harbour shore, and the Centreville Ferris wheel poking above the trees.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildBlobs, canopyColor, type BlobSpot } from './blobTrees';
import { ISLANDS, WATER_Y, islandNorthZ, islandSouthZ } from './geo';

const LAND_Y = WATER_Y + 1.6;
const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const AIRPORT_X1 = 420;

export interface IslandsHandle {
  group: THREE.Group;
  setNight(f: number): void;
}

export function buildIslands(parent: THREE.Group, rng: () => number): IslandsHandle {
  const group = new THREE.Group();
  group.name = 'torontoIslands';

  /* ---- land strip (vertex-coloured: lawn, airport apron, beach rim) ---- */
  const nx = 220;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const lawn = new THREE.Color(0x56703a);
  const dryLawn = new THREE.Color(0x76804a);
  const sand = new THREE.Color(0xb9a47c);
  const apron = new THREE.Color(0x77787a);
  const rows = 6;
  for (let i = 0; i <= nx; i++) {
    const x = ISLANDS.x0 + ((ISLANDS.x1 - ISLANDS.x0) * i) / nx;
    const z0 = islandNorthZ(x);
    const z1 = islandSouthZ(x);
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      const z = z0 + (z1 - z0) * t;
      // rounded ends: taper the strip to a point at both tips
      const end = Math.min(1, (x - ISLANDS.x0) / 120, (ISLANDS.x1 - x) / 260);
      const zz = (z0 + z1) / 2 + (z - (z0 + z1) / 2) * Math.max(0.05, Math.sqrt(Math.max(0, end)));
      const edge = j === 0 || j === rows;
      pos.push(x, edge ? WATER_Y - 0.4 : LAND_Y, zz);
      if (j >= rows - 1) c.copy(sand);
      else if (x < AIRPORT_X1 && j > 0 && j < rows - 1) c.copy(apron).lerp(lawn, 0.55);
      else c.copy(lawn).lerp(dryLawn, rng() * 0.5);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const landGeo = new THREE.BufferGeometry();
  landGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  landGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  landGeo.setIndex(idx);
  landGeo.computeVertexNormals();
  const landMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const land = new THREE.Mesh(landGeo, landMat);
  land.name = 'islandLand';
  group.add(land);

  /* ---- treeline ---- */
  // mature cottonwoods / willows / silver maples, 15–25 m: a continuous canopy with
  // a ragged top, thinning out toward the airport and the beaches
  const spots: BlobSpot[] = [];
  for (let x = AIRPORT_X1 - 60; x < ISLANDS.x1 - 60; x += 5.5) {
    const z0 = islandNorthZ(x);
    const z1 = islandSouthZ(x);
    const w = z1 - z0;
    const fringe = smooth((x - (AIRPORT_X1 - 60)) / 260);
    const clearing = Math.sin(x * 0.0061) * Math.sin(x * 0.0137 + 1) > 0.6;
    const n = clearing ? 1 : Math.round((2 + rng() * 3) * (0.4 + 0.6 * fringe));
    for (let k = 0; k < n; k++) {
      const t = Math.pow(rng(), 0.8) * 0.82;
      const z = z0 + 6 + t * (w - 40);
      const big = rng() < 0.3;
      const hs = 0.75 + 0.25 * fringe;
      spots.push({
        x: x + (rng() - 0.5) * 5,
        y: LAND_Y,
        z,
        r: ((big ? 10 : 6.5) + rng() * 4) * hs,
        h: ((big ? 9.5 : 7) + rng() * 3) * hs,
        color: canopyColor(rng, 'island'),
      });
    }
  }
  buildBlobs(group, spots, rng, 'islandTrees', 2500, 0);

  /* ---- Billy Bishop airport ---- */
  const conc = new THREE.MeshStandardMaterial({ color: 0x8a8b8c, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(1180, 46), conc);
  runway.rotation.x = -Math.PI / 2;
  runway.rotation.z = 0.06;
  runway.position.set((ISLANDS.x0 + AIRPORT_X1) / 2 + 20, LAND_Y + 0.02, (islandNorthZ(-200) + islandSouthZ(-200)) / 2 + 10);
  group.add(runway);
  const bldMat = new THREE.MeshStandardMaterial({ color: 0xc9cbcc, roughness: 0.7, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2c3a44, roughness: 0.1, metalness: 0.6, emissive: new THREE.Color(0xffe0b0), emissiveIntensity: 0 });
  const bParts: THREE.BufferGeometry[] = [];
  const gParts: THREE.BufferGeometry[] = [];
  const box = (x: number, z: number, w: number, h: number, d: number, list: THREE.BufferGeometry[]): void => {
    const b = new THREE.BoxGeometry(w, h, d);
    b.translate(x, LAND_Y + h / 2, z);
    list.push(b.toNonIndexed());
  };
  const zt = islandNorthZ(-250) + 35;
  box(-250, zt, 120, 9, 30, bParts); // terminal
  box(-250, zt - 15.5, 116, 5, 1, gParts); // terminal glazing (city side)
  box(-120, zt + 6, 22, 14, 22, bParts); // hangar
  box(-60, zt + 4, 40, 11, 28, bParts); // hangar
  box(-380, zt + 2, 8, 26, 8, bParts); // control tower shaft
  box(-380, zt + 2, 12, 4, 12, gParts); // tower cab
  // parked Q400s: white fuselage + navy tail (tiny at this distance)
  const navy = new THREE.MeshStandardMaterial({ color: 0x1f2a44, roughness: 0.5 });
  const nParts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const px = -330 + k * 46;
    const pz = zt + 34;
    const fus = new THREE.CylinderGeometry(1.35, 1.35, 32, 8);
    fus.rotateZ(Math.PI / 2);
    fus.translate(px, LAND_Y + 2.8, pz);
    bParts.push(fus.toNonIndexed());
    const wing = new THREE.BoxGeometry(4, 0.4, 28);
    wing.translate(px + 1, LAND_Y + 4.2, pz);
    bParts.push(wing.toNonIndexed());
    const tail = new THREE.BoxGeometry(3.2, 6, 0.4);
    tail.translate(px - 14.5, LAND_Y + 6.4, pz);
    nParts.push(tail.toNonIndexed());
  }
  /* ---- RCYC clubhouse + marina ---- */
  const zc = islandNorthZ(1900);
  box(1900, zc + 40, 60, 12, 22, bParts);
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5a4a42, roughness: 0.8 });
  const rf = new THREE.ConeGeometry(36, 6, 4, 1);
  rf.rotateY(Math.PI / 4);
  rf.scale(1, 1, 0.42);
  rf.translate(1900, LAND_Y + 15, zc + 40);
  const mastParts: THREE.BufferGeometry[] = [];
  const hullParts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 70; k++) {
    const mx = 1700 + (k % 35) * 11 + rng() * 3;
    const mz = zc - 18 - Math.floor(k / 35) * 16 + rng() * 2;
    const mh = 9 + rng() * 6;
    const mast = new THREE.BoxGeometry(0.18, mh, 0.18);
    mast.translate(mx, WATER_Y + 1 + mh / 2, mz);
    mastParts.push(mast.toNonIndexed());
    const hull = new THREE.BoxGeometry(3, 1.2, 9);
    hull.translate(mx, WATER_Y + 0.5, mz);
    hullParts.push(hull.toNonIndexed());
  }
  // docks
  for (let k = 0; k < 2; k++) {
    const dock = new THREE.BoxGeometry(390, 0.5, 2.4);
    dock.translate(1890, WATER_Y + 0.7, zc - 10 - k * 16);
    hullParts.push(dock.toNonIndexed());
  }
  /* ---- Centreville Ferris wheel ---- */
  const wheelParts: THREE.BufferGeometry[] = [];
  const wx = 1420;
  const wz = (islandNorthZ(wx) + islandSouthZ(wx)) / 2;
  const ring = new THREE.TorusGeometry(10, 0.35, 5, 40);
  ring.translate(wx, LAND_Y + 13, wz);
  wheelParts.push(ring.toNonIndexed());
  for (let k = 0; k < 8; k++) {
    const sp = new THREE.BoxGeometry(0.2, 20, 0.2);
    sp.rotateZ((k / 8) * Math.PI);
    sp.translate(wx, LAND_Y + 13, wz);
    wheelParts.push(sp.toNonIndexed());
  }
  for (const s of [-1, 1]) {
    const leg = new THREE.BoxGeometry(0.4, 14, 0.4);
    leg.rotateZ(s * 0.35);
    leg.translate(wx + s * 2.4, LAND_Y + 6.5, wz);
    wheelParts.push(leg.toNonIndexed());
  }
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5, metalness: 0.2 });

  group.add(new THREE.Mesh(mergeGeometries(bParts, false)!, bldMat));
  group.add(new THREE.Mesh(mergeGeometries(gParts, false)!, glassMat));
  group.add(new THREE.Mesh(mergeGeometries(nParts, false)!, navy));
  group.add(new THREE.Mesh(rf, roofMat));
  group.add(new THREE.Mesh(mergeGeometries([...mastParts, ...hullParts, ...wheelParts], false)!, whiteMat));

  group.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });
  parent.add(group);
  return {
    group,
    setNight(f: number): void {
      glassMat.emissiveIntensity = f * 1.2;
    },
  };
}
