/**
 * The city fabric around the play area, out to the far plane: Toronto's
 * inner-city residential blocks (semi-detached and row houses fronting the
 * north–south side streets, laneways behind, a near-continuous tree canopy
 * over them), two-to-four storey shopfront strips along the arterials, brick
 * warehouses in Liberty Village / the Junction, ravine and park forests
 * (High Park, the Don and Humber valleys), North York bungalows north of the
 * 401, and the outer tower clusters (Yonge corridor, Yonge–Bloor, Yonge–
 * Eglinton, North York Centre, Liberty Village, Humber Bay, St James Town).
 *
 * Everything is instanced: facade boxes (one shared material whose shader
 * draws windows), gable roofs and canopy blobs, grouped in large sectors so
 * the whole backdrop costs a few dozen draw calls. Density falls off with
 * distance from the play area: houses stop at ~2.6 km (they cannot be seen
 * from street level beyond that), the canopy thins, towers continue.
 */

import * as THREE from 'three';
import { buildBlobs, canopyColor, type BlobSpot } from './far/blobTrees';
import { BoxInstances, FacadeMeshBuilder, FacadeStyle, setFacadeNight } from './far/facade';
import { buildFarTrees, type TreeSpot } from './vegetation';
import { CITYPLACE, DOWNTOWN, FAR_ART_Z, FAR_GRID, HWY, PLAY, WATERFRONT_Z0, hash2, inRect, type Rect } from './far/geo';
import { buildFarGround, type GroundSample } from './far/ground';
import { buildOuterClusters } from './far/towers';

export interface BackdropHandle {
  setNight(f: number): void;
}

/** Outer limit of the modelled city (the camera far plane is 6 km). */
const R_X = 7000;
const R_Z = 7000;
/** Houses are only built this far (m) from the play area edge. */
const HOUSE_D = 2600;
/** Full canopy density inside this distance, thinning beyond. */
const CANOPY_D = 1500;

type Use = 'none' | 'res' | 'bungalow' | 'park' | 'industrial' | 'paved' | 'corridor';

interface Zone {
  r: Rect;
  use: Use;
}

/** Parks, ravines and industrial districts (compressed Toronto geography). */
const ZONES: Zone[] = [
  // High Park (large oak savanna / forest) and Grenadier Pond west of the play area
  { r: { x0: -3500, z0: -900, x1: -2500, z1: 300 }, use: 'park' },
  // Trinity Bellwoods on Queen West
  { r: { x0: -1260, z0: -60, x1: -1010, z1: 90 }, use: 'park' },
  // Christie Pits / Bickford Park
  { r: { x0: -1700, z0: -1320, x1: -1420, z1: -1050 }, use: 'park' },
  // Humber River valley (far west)
  { r: { x0: -5700, z0: -7000, x1: -5100, z1: 640 }, use: 'park' },
  // Don Valley ravine (east) and the Rosedale ravine branch
  { r: { x0: 2950, z0: -7000, x1: 3450, z1: 640 }, use: 'park' },
  { r: { x0: 2200, z0: -2350, x1: 2950, z1: -1980 }, use: 'park' },
  // Cedarvale / Nordheimer ravine (north-west of Yonge-St Clair)
  { r: { x0: -200, z0: -2600, x1: 150, z1: -1700 }, use: 'park' },
  // Liberty Village (converted brick warehouses) and the Junction triangle
  { r: { x0: -1650, z0: 120, x1: -790, z1: 640 }, use: 'industrial' },
  { r: { x0: -3300, z0: -2100, x1: -2300, z1: -1350 }, use: 'industrial' },
  // Port Lands / Leslieville film studios (south-east)
  { r: { x0: 3450, z0: -200, x1: 7000, z1: 640 }, use: 'industrial' },
];

/** The 401 corridor beyond the drivable loops (decorative highway + verges). */
function inCorridor(x: number, z: number): boolean {
  return Math.abs(x) > 980 && z > HWY.zWB - 70 && z < HWY.zEB + 55;
}

function landUse(x: number, z: number, keepOut: Rect): Use {
  if (z > WATERFRONT_Z0 || inRect(keepOut, x, z)) return 'none';
  // the 401 loops just outside the play area are drivable
  if (Math.abs(x) <= 1000 && z >= -700 && z <= -380) return 'none';
  if (inCorridor(x, z)) return 'corridor';
  if (inRect(DOWNTOWN, x, z) || inRect(CITYPLACE, x, z)) return 'paved';
  for (const zn of ZONES) if (inRect(zn.r, x, z)) return zn.use;
  return z < HWY.zWB - 70 ? 'bungalow' : 'res';
}

/** Distance from the play area rectangle. */
function playDist(x: number, z: number): number {
  const dx = Math.max(PLAY.x0 - x, 0, x - PLAY.x1);
  const dz = Math.max(PLAY.z0 - z, 0, z - PLAY.z1);
  return Math.hypot(dx, dz);
}

const isArtX = (x: number): boolean => Math.abs(x / FAR_GRID.artDx - Math.round(x / FAR_GRID.artDx)) * FAR_GRID.artDx < 1;
/** Distance to the nearest E-W arterial. */
function artZDist(z: number): number {
  let d = Infinity;
  for (const a of FAR_ART_Z) d = Math.min(d, Math.abs(z - a));
  return d;
}

/** Nearest E-W local street distance (grid offset to Queen St). */
function ewStreetDist(z: number): number {
  const u = (z - FAR_GRID.z0) / FAR_GRID.dz;
  return Math.abs(u - Math.round(u)) * FAR_GRID.dz;
}

const BRICK = [0x8f4535, 0x8f4535, 0x7d3d30, 0x9a5240, 0x6e4a3a, 0xcbb483, 0xb9a275, 0xd0ccc4, 0xa9a59c, 0x8c9396];
const SHOP = [0x8f4535, 0x7a3a2e, 0xcbb483, 0x6e6c68, 0xb7ada0, 0x5a5f63, 0x9a5240, 0xc9c1b2];
const ROOF = [0x3c3b3a, 0x4a4643, 0x2f2e2e, 0x55504a, 0x5a4a40, 0x464d50, 0x3a3f38, 0x6a6560];

export function buildBackdrop(group: THREE.Group, rng: () => number, keepOut: Rect): BackdropHandle {
  const root = new THREE.Group();
  root.name = 'backdrop';
  group.add(root);
  const ko = keepOut;

  /* ---------------- ground ---------------- */
  const sample = (x: number, z: number): GroundSample => {
    const u = landUse(x, z, ko);
    const n = hash2(x * 0.01, z * 0.01, 7);
    switch (u) {
      case 'park':
        return { color: n < 0.5 ? 0x4c6a32 : 0x56733a, streets: 0 };
      case 'corridor':
        return { color: 0x4c6034, streets: 0 };
      case 'industrial':
        return { color: n < 0.5 ? 0x7e7b74 : 0x8a867e, streets: 1 };
      case 'paved':
        return { color: 0x8a8780, streets: 1 };
      case 'bungalow':
        return { color: n < 0.5 ? 0x4b5a31 : 0x526038, streets: 1 };
      default:
        return { color: n < 0.5 ? 0x475631 : 0x4e5c38, streets: 1 };
    }
  };
  // non-overlapping rectangles around the play area and the two 401 loops
  const X = R_X;
  const Zn = -R_Z;
  const Zs = WATERFRONT_Z0;
  const rects: Array<[number, number, number, number]> = [
    [-X, Zn, -1000, Zs],
    [1000, Zn, X, Zs],
    [-1000, Zn, 1000, ko.z0],
    [-1000, ko.z1, 1000, Zs],
    [-1000, -380, ko.x0, ko.z1],
    [ko.x1, -380, 1000, ko.z1],
  ];
  buildFarGround(root, rects, sample, 125);

  /* ---------------- buildings ---------------- */
  const boxes = new BoxInstances();
  const fb = new FacadeMeshBuilder();
  const roofs: Array<{ x: number; z: number; y: number; w: number; d: number; h: number; rot: number; c: number }> = [];
  const nearTrees: BlobSpot[] = [];
  const farTrees: BlobSpot[] = [];
  const realTrees: TreeSpot[] = [];
  const tree = (x: number, z: number, r: number, h: number, color: number): void => {
    const d = playDist(x, z);
    if (d > CANOPY_D) {
      // thin out with distance, but keep crowns large so the far canopy still reads as a mass
      const keep = Math.max(0.06, 1 - (d - CANOPY_D) / 1800);
      if (hash2(x, z, 11) > keep) return;
      const s = 1 + (1 / keep - 1) * 0.45;
      farTrees.push({ x, z, r: r * s, h: h * Math.min(1.5, s), color });
    } else if (d < 210) realTrees.push({ x, z, context: 'residential', height: Math.max(6, h * 1.35) });
    else if (d < 650) nearTrees.push({ x, z, r, h, color });
    else farTrees.push({ x, z, r, h, color });
  };

  // ---- residential blocks: houses fronting the N-S side streets ----
  const g = FAR_GRID;
  for (let sx = -X + g.dx; sx < X; sx += g.dx) {
    const art = isArtX(sx);
    for (let zc = Zn + 20; zc < Zs - 10; zc += 6) {
      for (const side of [-1, 1]) {
        // one lot: width along z ~6-8 m (pairs as semis), depth along x
        const u0 = landUse(sx + side * 25, zc, ko);
        if (u0 !== 'res' && u0 !== 'bungalow') continue;
        const d = playDist(sx, zc);
        if (d > HOUSE_D + 3000) continue;
        const bung = u0 === 'bungalow';
        // keep clear of E-W streets and arterial frontages
        const ew = ewStreetDist(zc);
        if (ew < 12) continue;
        if (artZDist(zc) < 34) continue;
        if (art) continue; // arterials get shopfronts instead (below)
        const hseed = hash2(sx * 0.37 + side, zc * 0.23, 5);
        // street trees on the boulevard every ~14 m
        if (Math.floor(zc / 6) % (bung ? 5 : 4) === 0 && hseed < 0.88) tree(sx + side * (6.2 + hseed), zc + (hseed - 0.5) * 3, 4.6 + hseed * 3.4, 5 + hseed * 3, canopyColor(rng));
        // backyard trees
        if (hseed > 0.8) tree(sx + side * (34 + hseed * 8), zc + (hseed - 0.5) * 4, 4.6 + hseed * 3, 5 + hseed * 2.6, canopyColor(rng));
        if (d > HOUSE_D) continue;
        // a semi-detached pair (or a short row) every 12 m; skip the odd lot (driveways, gaps)
        if (Math.floor(zc / 6) % 2 !== 0) continue;
        if (hseed < 0.08) continue;
        const w = bung ? 14 + hseed * 4 : 11 + hseed * 2;
        const depth = bung ? 11 + hseed * 3 : 11 + hseed * 5;
        const storeys = bung ? 1 : hseed < 0.75 ? 2 : 3;
        const h = storeys * 3.0 + (bung ? 0.8 : 1.2);
        const setback = bung ? 9 + hseed * 3 : 5 + hseed * 3;
        const cx = sx + side * (7.5 + setback + depth / 2);
        const wall = bung ? [0xb8ac98, 0xa08470, 0xc9c4b8, 0x8f4535, 0xd8d4cc][Math.floor(hseed * 5)] : BRICK[Math.floor(hseed * 97) % BRICK.length];
        boxes.add({ x: cx, z: zc, w: depth, d: w, h, style: FacadeStyle.Punched, floorH: 3.0, bayW: bung ? 3.4 : 2.6, wall, glass: 0x2d3236, lit: 0.4, seed: hseed * 100 });
        const flat = storeys === 3 && hseed > 0.86;
        if (!flat) roofs.push({ x: cx, z: zc, y: h, w: depth, d: w, h: bung ? 2.2 : 3 + hseed * 1.4, rot: 0, c: ROOF[Math.floor(hseed * 131) % ROOF.length] });
      }
    }
  }

  // ---- shopfront strips along the arterials ----
  const strip = (x: number, z: number, along: 'x' | 'z', facing: number): void => {
    const u = landUse(x, z, ko);
    if (u !== 'res' && u !== 'bungalow' && u !== 'industrial') return;
    const d = playDist(x, z);
    if (d > HOUSE_D + 400) return;
    const r = hash2(x * 0.13, z * 0.11, 9);
    const w = 6 + r * 9;
    const depth = 16 + r * 8;
    const tall = r > 0.93;
    const h = tall ? 18 + r * 22 : 7.5 + Math.floor(r * 3) * 3.6;
    const off = 11 + depth / 2;
    const cx = along === 'x' ? x : x + facing * off;
    const cz = along === 'x' ? z + facing * off : z;
    boxes.add({
      x: cx,
      z: cz,
      w: along === 'x' ? w : depth,
      d: along === 'x' ? depth : w,
      h,
      style: tall ? FacadeStyle.Condo : FacadeStyle.Shopfront,
      floorH: tall ? 3.0 : 3.6,
      bayW: 2.8,
      wall: tall ? 0xd8dbda : SHOP[Math.floor(r * 113) % SHOP.length],
      glass: tall ? 0x5f8f8f : 0x353c40,
      lit: 0.5,
      seed: r * 100,
    });
    if (r > 0.55 && r < 0.62) tree(along === 'x' ? x : x + facing * 8.5, along === 'x' ? z + facing * 8.5 : z, 3.5, 4.5, canopyColor(rng));
  };
  for (const az of FAR_ART_Z) {
    for (let x = -X; x < X; x += 9.5) {
      if (Math.abs(x / g.dx - Math.round(x / g.dx)) * g.dx < 8) continue; // side-street gaps
      strip(x, az, 'x', -1);
      strip(x, az, 'x', 1);
    }
  }
  for (let ax = Math.ceil(-X / g.artDx) * g.artDx; ax < X; ax += g.artDx) {
    for (let z = Zn; z < Zs; z += 9.5) {
      if (ewStreetDist(z) < 9 || artZDist(z) < 20) continue;
      strip(ax, z, 'z', -1);
      strip(ax, z, 'z', 1);
    }
  }

  // ---- industrial districts: big brick / metal-clad warehouses, low and wide ----
  for (const zn of ZONES) {
    if (zn.use !== 'industrial') continue;
    const r = zn.r;
    for (let x = r.x0 + 40; x < r.x1 - 30; x += 70) {
      for (let z = r.z0 + 30; z < r.z1 - 30; z += 60) {
        const k = hash2(x * 0.07, z * 0.05, 13);
        if (k < 0.2 || playDist(x, z) > HOUSE_D + 1500) continue;
        if (landUse(x, z, ko) !== 'industrial') continue;
        const brick = k < 0.6;
        boxes.add({
          x: x + (k - 0.5) * 12,
          z: z + (k - 0.5) * 10,
          w: 36 + k * 30,
          d: 28 + k * 24,
          h: brick ? 14 + k * 16 : 8 + k * 6,
          style: brick ? FacadeStyle.Punched : FacadeStyle.Blank,
          floorH: brick ? 4.2 : 6,
          bayW: brick ? 3.2 : 8,
          wall: brick ? [0x8f4535, 0x7d3d30, 0x9a5240, 0x8a5a44][Math.floor(k * 4)] : [0x9aa0a2, 0x8a8f90, 0xb4b6b2][Math.floor(k * 3)],
          glass: 0x30363a,
          lit: brick ? 0.45 : 0,
          seed: k * 100,
        });
      }
    }
  }

  // ---- parks and ravines: dense forest canopy ----
  for (const zn of ZONES) {
    if (zn.use !== 'park') continue;
    const r = zn.r;
    const ravine = r.x1 - r.x0 < 700 && r.z1 - r.z0 > 1500;
    for (let x = r.x0; x < r.x1; x += 11) {
      for (let z = r.z0; z < r.z1; z += 11) {
        const k = hash2(x * 0.3, z * 0.3, 17);
        if (k < (ravine ? 0.12 : 0.3)) continue;
        if (landUse(x, z, ko) !== 'park') continue;
        tree(x + (k - 0.5) * 9, z + (hash2(x, z, 18) - 0.5) * 9, 5 + k * 4, 6 + k * 5, canopyColor(rng));
      }
    }
  }

  // ---- outer tower clusters ----
  const blocked = (x: number, z: number, rad: number): boolean => {
    if (inRect(ko, x, z, rad + 30)) return true;
    if (z > WATERFRONT_Z0 - rad) return true;
    if (inRect(DOWNTOWN, x, z, rad) || inRect(CITYPLACE, x, z, rad)) return true;
    if (inCorridor(x, z) || (Math.abs(x) < 1000 + rad && z > -720 - rad && z < -360 + rad)) return true;
    const u = landUse(x, z, ko);
    return u === 'park' || u === 'none';
  };
  buildOuterClusters(fb, boxes, Math.floor(rng() * 1e6), blocked);

  console.info(`DriveSim backdrop: ${realTrees.length} near trees, ${nearTrees.length} + ${farTrees.length} canopy blobs`);
  boxes.build(root, 3500, 'backdropBoxes');
  fb.build(root, 'backdropLandmarks');
  buildRoofs(root, roofs, 3500);
  buildFarTrees(realTrees, root, 414);
  buildBlobs(root, nearTrees, rng, 'backdropTreesNear', 3500, 1);
  buildBlobs(root, farTrees, rng, 'backdropTreesFar', 3500, 0);

  root.traverse((o) => {
    o.castShadow = false;
  });
  return {
    setNight(f: number): void {
      setFacadeNight(f);
    },
  };
}

/** Instanced gable roofs (ridge along the house's local x / depth axis). */
function buildRoofs(group: THREE.Group, roofs: Array<{ x: number; z: number; y: number; w: number; d: number; h: number; rot: number; c: number }>, sector: number): void {
  // unit gable prism: x in [-0.5, 0.5] (ridge direction), z in [-0.5, 0.5], y in [0, 1], 2 cm eave overhang via scale
  const P = [
    // slopes
    -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0, -0.5, 0, -0.5, 0.5, 1, 0, -0.5, 1, 0,
    -0.5, 0, 0.5, -0.5, 1, 0, 0.5, 1, 0, -0.5, 0, 0.5, 0.5, 1, 0, 0.5, 0, 0.5,
    // gable ends
    -0.5, 0, -0.5, -0.5, 1, 0, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 1, 0,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.computeVertexNormals();
  // ensure outward winding
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const m = a.clone().add(b).add(c).divideScalar(3).sub(new THREE.Vector3(0, 0.35, 0));
    if (n.dot(m) < 0) {
      pos.setXYZ(i + 1, c.x, c.y, c.z);
      pos.setXYZ(i + 2, b.x, b.y, b.z);
    }
  }
  geo.computeVertexNormals();
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  const buckets = new Map<string, typeof roofs>();
  for (const r of roofs) {
    const k = `${Math.floor(r.x / sector)},${Math.floor(r.z / sector)}`;
    let l = buckets.get(k);
    if (!l) buckets.set(k, (l = []));
    l.push(r);
  }
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  for (const [k, list] of buckets) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((r, i) => {
      q.setFromAxisAngle(up, r.rot);
      m4.compose(new THREE.Vector3(r.x, r.y, r.z), q, new THREE.Vector3(r.w + 0.5, r.h, r.d + 0.6));
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.setHex(r.c, THREE.SRGBColorSpace));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.name = `backdropRoofs:${k}`;
    mesh.castShadow = false;
    group.add(mesh);
  }
}
