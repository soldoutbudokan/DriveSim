/**
 * The waterfront between the play area and Lake Ontario: a gently rising
 * strip of land (park lawn in the west, paved urban ground downtown) carrying
 * Lake Shore Boulevard at grade under the elevated Gardiner Expressway
 * (precast deck on twin-column concrete bents every ~32 m), the Martin
 * Goodman Trail, park trees, and the shore edge itself: stacked limestone
 * armour stone on the open-lake shore, a sand beach at Sunnyside, and a
 * vertical concrete dock wall along the downtown harbour.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/math';
import { canvas, concreteSet, grassSet, surfaceMaterial, tex } from '../materials';
import { buildFarTrees } from '../vegetation';
import { buildBlobs, canopyColor, type BlobSpot } from './blobTrees';
import { chamferBox } from './shapes';
import { CITYPLACE, DOWNTOWN, GARDINER_HALF, SHORE_Y, WATERFRONT_Z0, WATER_Y, gardinerDz, gardinerZ, hash2, inLakeshoreBelt, inRect, shoreZ } from './geo';

/** East–west extent of the modelled waterfront. */
const X0 = -9000;
const X1 = 9000;
/** Gardiner deck top. */
const DECK_Y = 12.2;
/** Where the harbour dock walls begin (east of here). */
const DOCK_X = 650;
/** Sunnyside beach extent (sand instead of armour stone). */
const BEACH = { x0: -2900, x1: -1900 };

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Land elevation at (x, z) on the waterfront strip. */
export function waterfrontY(x: number, z: number): number {
  const zs = shoreZ(x);
  const t = smooth((z - WATERFRONT_Z0) / Math.max(30, zs - 10 - WATERFRONT_Z0));
  return 0.04 + (SHORE_Y - 0.04) * Math.pow(t, 0.7);
}

/** Lake Shore Blvd centreline z (just south of the Gardiner, under its south half downtown). */
export function lakeShoreZ(x: number): number {
  return gardinerZ(x) + 6 + 10 * (1 - smooth((x - 300) / 500));
}

/* ------------------------------------------------------------------ */
/* textures                                                            */
/* ------------------------------------------------------------------ */

/** Weathered Gardiner concrete: tide-mark staining, rust drips from the bearings, patch repairs. */
function gardinerTex(): THREE.CanvasTexture {
  const W = 512;
  const H = 128;
  const [c, g] = canvas(W, H);
  g.fillStyle = 'rgb(150,146,138)';
  g.fillRect(0, 0, W, H);
  const rng = mulberry32(1958);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '110,106,98' : '178,174,166'},${0.04 + rng() * 0.08})`;
    g.fillRect(rng() * W, rng() * H, 4 + rng() * 40, 3 + rng() * 20);
  }
  // drips (dark and rusty) running down from the top edge
  for (let i = 0; i < 90; i++) {
    const x = rng() * W;
    const len = 20 + rng() * 90;
    const rust = rng() < 0.35;
    const grad = g.createLinearGradient(0, 0, 0, len);
    const col = rust ? '120,80,52' : '70,68,64';
    grad.addColorStop(0, `rgba(${col},${0.25 + rng() * 0.25})`);
    grad.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.fillRect(x, 0, 1 + rng() * 3, len);
  }
  // repaired patches (lighter, crisp)
  for (let i = 0; i < 12; i++) {
    g.fillStyle = `rgba(196,192,184,${0.4 + rng() * 0.3})`;
    g.fillRect(rng() * W, rng() * H, 10 + rng() * 30, 6 + rng() * 14);
  }
  const t = tex(c, { aniso: 8 });
  // u: metres along / 16, v: metres up / 4
  t.repeat.set(1 / 16, 1 / 4);
  return t;
}

/** Quarried limestone armour stone: pitted, faint bedding planes, lichen / grime blotches. */
function limestoneTex(): THREE.CanvasTexture {
  const n = 256;
  const [c, g] = canvas(n, n);
  g.fillStyle = 'rgb(200,194,180)';
  g.fillRect(0, 0, n, n);
  const rng = mulberry32(4242);
  // bedding planes (horizontal on the block's side faces)
  for (let y = 0; y < n; y += 10 + rng() * 26) {
    g.fillStyle = `rgba(120,112,98,${0.12 + rng() * 0.2})`;
    g.fillRect(0, y, n, 1 + rng() * 2);
  }
  // tone blotches
  for (let i = 0; i < 260; i++) {
    const dark = rng() < 0.6;
    g.fillStyle = dark ? `rgba(110,104,92,${0.05 + rng() * 0.1})` : `rgba(228,224,212,${0.05 + rng() * 0.1})`;
    g.beginPath();
    g.ellipse(rng() * n, rng() * n, 3 + rng() * 26, 2 + rng() * 14, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // pits and fossil holes
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(70,66,58,${0.2 + rng() * 0.4})`;
    g.fillRect(rng() * n, rng() * n, 1 + rng() * 2, 1 + rng() * 2);
  }
  // black lichen / water staining dribbling down the sides
  for (let i = 0; i < 30; i++) {
    const x = rng() * n;
    const grad = g.createLinearGradient(0, 0, 0, n);
    grad.addColorStop(0, 'rgba(60,58,52,0)');
    grad.addColorStop(0.5 + rng() * 0.5, `rgba(60,58,52,${0.1 + rng() * 0.15})`);
    grad.addColorStop(1, 'rgba(60,58,52,0)');
    g.fillStyle = grad;
    g.fillRect(x, 0, 2 + rng() * 8, n);
  }
  return tex(c, { aniso: 8 });
}

/** Lake Shore Blvd: 3+3 lanes, dashed white lane lines, double-yellow-on-median kerbs, faded patches. */
function roadTex(): THREE.CanvasTexture {
  const W = 512;
  const H = 256; // v spans the 26 m width
  const [c, g] = canvas(W, H);
  g.fillStyle = 'rgb(84,84,82)';
  g.fillRect(0, 0, W, H);
  const rng = mulberry32(7);
  for (let i = 0; i < 300; i++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '60,60,58' : '110,110,106'},${0.05 + rng() * 0.08})`;
    g.fillRect(rng() * W, rng() * H, 8 + rng() * 60, 2 + rng() * 10);
  }
  // wheel paths darker
  const mpp = H / 26;
  for (const lane of [0, 1, 2]) {
    for (const side of [-1, 1]) {
      const c0 = 13 + side * (1.2 + 3.5 * lane + 1.75);
      for (const off of [-0.9, 0.9]) {
        g.fillStyle = 'rgba(55,55,53,0.18)';
        g.fillRect(0, (c0 + off) * mpp - 4, W, 8);
      }
    }
  }
  // median kerb (raised concrete, 2.4 m)
  g.fillStyle = 'rgb(150,148,142)';
  g.fillRect(0, (13 - 1.2) * mpp, W, 2.4 * mpp);
  // yellow edge lines along the median
  g.fillStyle = 'rgb(196,160,60)';
  g.fillRect(0, (13 - 1.35) * mpp, W, 2);
  g.fillRect(0, (13 + 1.35) * mpp - 2, W, 2);
  // dashed lane lines (3 m dash / 9 m gap → tile length 24 m = 2 cycles)
  g.fillStyle = 'rgb(214,214,206)';
  for (const side of [-1, 1]) {
    for (const lane of [1, 2]) {
      const y = (13 + side * (1.2 + 3.5 * lane)) * mpp;
      for (let k = 0; k < 2; k++) g.fillRect((k * 12 * W) / 24, y - 1, (3 * W) / 24, 2);
    }
    // solid edge line
    g.fillRect(0, (13 + side * (1.2 + 3.5 * 3 + 0.3)) * mpp - 1, W, 2);
  }
  const t = tex(c, { aniso: 16 });
  t.repeat.set(1 / 24, 1);
  return t;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/** Sample xs along the waterfront: fine in front of the play area, coarse far out. */
function sampleXs(step0: number): number[] {
  const xs: number[] = [];
  let x = X0;
  while (x < X1) {
    xs.push(x);
    const d = Math.max(0, Math.abs(x - 300) - 1600);
    x += step0 * (1 + d / 900);
  }
  xs.push(X1);
  return xs;
}

/**
 * Ribbon along a path z = f(x): lateral offsets `ns` (m, + = south) at
 * heights from `ys`. Returns triangles with uv (along-metres, lateral metres).
 */
function ribbon(xs: number[], zf: (x: number) => number, n0: number, n1: number, y0: number | ((x: number, z: number) => number), y1: number | ((x: number, z: number) => number), vMode: 'lateral' | 'vertical' = 'lateral'): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  let s = 0;
  const pts = xs.map((x) => {
    const z = zf(x);
    return { x, z };
  });
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cum.push(s);
  }
  const at = (i: number, n: number, y: number | ((x: number, z: number) => number)): [number, number, number] => {
    const p = pts[i];
    const dz = (zf(p.x + 0.5) - zf(p.x - 0.5)) / 1;
    const l = Math.hypot(1, dz);
    // lateral unit (south-pointing for a path heading east)
    const nx = -dz / l;
    const nz = 1 / l;
    const X = p.x + nx * n;
    const Z = p.z + nz * n;
    const Y = typeof y === 'number' ? y : y(X, Z);
    return [X, Y, Z];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a0 = at(i, n0, y0);
    const a1 = at(i, n1, y1);
    const b0 = at(i + 1, n0, y0);
    const b1 = at(i + 1, n1, y1);
    const va0 = vMode === 'lateral' ? n0 : a0[1];
    const va1 = vMode === 'lateral' ? n1 : a1[1];
    const vb0 = vMode === 'lateral' ? n0 : b0[1];
    const vb1 = vMode === 'lateral' ? n1 : b1[1];
    pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    uv.push(cum[i], va0, cum[i + 1], vb0, cum[i + 1], vb1, cum[i], va0, cum[i + 1], vb1, cum[i], va1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Flip triangles so their geometric normal points toward `dir` (roughly). */
function faceToward(g: THREE.BufferGeometry, dir: THREE.Vector3): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    if (b.cross(c).dot(dir) < 0) {
      for (const attr of [p, uv]) {
        for (let k = 0; k < attr.itemSize; k++) {
          const t = attr.getComponent(i + 1, k);
          attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
          attr.setComponent(i + 2, k, t);
        }
      }
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Horizontal depth of the armour-stone revetment (top edge to waterline). */
const REVET = 4.5;
/** Paved (urban) ground east of here. */
const PAVED_X = 600;
const SAND_TINT = new THREE.Color(1.9, 1.45, 1.6);

/** 0..1 weight of the Sunnyside sand beach at x. */
function beachF(x: number): number {
  return x > BEACH.x0 && x < BEACH.x1 ? smooth(Math.min(x - BEACH.x0, BEACH.x1 - x) / 120) : 0;
}

/** z of the land's south edge: top of the revetment, the beach waterline, or the dock wall. */
function landEdgeZ(x: number): number {
  if (x >= DOCK_X) return shoreZ(x);
  const b = beachF(x);
  return shoreZ(x) - REVET * (1 - b);
}

/**
 * Land strip between the play area and the shore edge (metre UVs, vertex
 * colours from `tint`). Rows get denser toward the shore.
 */
function landStrip(xs: number[], mat: THREE.Material, name: string, tint: (x: number, z: number, dShore: number, c: THREE.Color) => void): THREE.Mesh {
  const rows = 22;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const ze = landEdgeZ(x);
    const beach = beachF(x);
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      const z = WATERFRONT_Z0 + (ze - WATERFRONT_Z0) * (1 - Math.pow(1 - t, 1.4));
      let y = waterfrontY(x, z);
      const dShore = ze - z;
      // beach: sand slopes down to the waterline over the last ~45 m
      if (beach > 0 && dShore < 45) y = THREE.MathUtils.lerp(y, WATER_Y - 0.15 + (dShore / 45) * (SHORE_Y - WATER_Y - 0.2), beach);
      pos.push(x, y, z);
      uv.push(x, z);
      tint(x, z, dShore, c);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      // a → a+1 is +z, a → b is +x: (a, a+1, b) winds counter-clockwise seen from +y
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  if (nrm.getY(0) < 0) {
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i += 3) {
      const t = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, t);
    }
    g.computeVertexNormals();
  }
  const m = new THREE.Mesh(g, mat);
  m.name = name;
  m.receiveShadow = true;
  return m;
}

/* ------------------------------------------------------------------ */
/* build                                                               */
/* ------------------------------------------------------------------ */

export interface WaterfrontHandle {
  group: THREE.Group;
  setNight(f: number): void;
}

export function buildWaterfront(parent: THREE.Group, rng: () => number): WaterfrontHandle {
  const group = new THREE.Group();
  group.name = 'waterfront';
  const xs = sampleXs(12);

  /* ---- land strip: mown lawn in the west, paved ground downtown ---- */
  const lawnXs = xs.filter((x) => x <= PAVED_X + 24);
  const pavedXs = xs.filter((x) => x >= PAVED_X - 24);
  const lawnMat = surfaceMaterial(grassSet(), { macro: { scale: 45, strength: 0.22 } });
  lawnMat.vertexColors = true;
  group.add(landStrip(lawnXs, lawnMat, 'waterfrontLawn', (x, z, dShore, c) => {
    const n = hash2(x * 0.04, z * 0.04, 3);
    c.setRGB(0.86 - 0.1 * n, 0.62 - 0.06 * n, 0.62 + 0.06 * n);
    // Sunnyside beach sand
    const beach = beachF(x);
    if (beach > 0 && dShore < 50) c.lerp(SAND_TINT, beach * smooth((50 - dShore) / 10));
  }));
  const pavedMat = surfaceMaterial(concreteSet(), { color: 0xb3afa6, macro: { scale: 30, strength: 0.25 } });
  pavedMat.vertexColors = true;
  group.add(landStrip(pavedXs, pavedMat, 'waterfrontPaved', (x, z, _d, c) => {
    const n = hash2(x * 0.03, z * 0.03, 5);
    c.setScalar(0.85 + 0.2 * n);
  }));
  // the Martin Goodman Trail (asphalt, 4 m) ~16 m in from the top of the revetment
  {
    const trailZ = (x: number): number => shoreZ(x) - REVET - 16;
    const g = ribbon(lawnXs, trailZ, -2, 2, (x, z) => waterfrontY(x, z) + 0.04, (x, z) => waterfrontY(x, z) + 0.04);
    faceToward(g, new THREE.Vector3(0, 1, 0));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x5e5d5a, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.name = 'martinGoodmanTrail';
    m.receiveShadow = true;
    group.add(m);
  }

  /* ---- Lake Shore Blvd ---- */
  {
    const g = ribbon(xs, lakeShoreZ, -13, 13, (x, z) => waterfrontY(x, z) + 0.06, (x, z) => waterfrontY(x, z) + 0.06);
    // v (lateral) → [0, 1] across the texture
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) + 13) / 26);
    faceToward(g, new THREE.Vector3(0, 1, 0));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: roadTex(), roughness: 0.88, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.name = 'lakeShoreBlvd';
    m.receiveShadow = true;
    group.add(m);
  }

  /* ---- Gardiner Expressway ---- */
  const gardTex = gardinerTex();
  const gardMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: gardTex, roughness: 0.9, metalness: 0 });
  const deckTopMat = new THREE.MeshStandardMaterial({ color: 0x5f5f5c, roughness: 0.9, metalness: 0 });
  const underMat = new THREE.MeshStandardMaterial({ color: 0x6f6c66, roughness: 0.95, metalness: 0 });
  {
    const half = 15.6;
    const top = DECK_Y;
    const bot = DECK_Y - 2.3;
    const par = DECK_Y + 1.05;
    const parts: THREE.BufferGeometry[] = [];
    // outer fascias (north and south), including the parapet
    for (const s of [-1, 1]) {
      const f = ribbon(xs, gardinerZ, s * half, s * half, bot, par, 'vertical');
      parts.push(faceToward(f, new THREE.Vector3(0, 0, s)));
      // parapet inner face + top
      const pi = ribbon(xs, gardinerZ, s * (half - 0.45), s * (half - 0.45), top, par, 'vertical');
      parts.push(faceToward(pi, new THREE.Vector3(0, 0, -s)));
      const pt = ribbon(xs, gardinerZ, s * (half - 0.45), s * half, par, par);
      parts.push(faceToward(pt, new THREE.Vector3(0, 1, 0)));
    }
    // central Jersey barrier
    for (const s of [-1, 1]) parts.push(faceToward(ribbon(xs, gardinerZ, s * 0.3, s * 0.3, top, top + 0.85, 'vertical'), new THREE.Vector3(0, 0, s)));
    parts.push(faceToward(ribbon(xs, gardinerZ, -0.3, 0.3, top + 0.85, top + 0.85), new THREE.Vector3(0, 1, 0)));
    const fascia = new THREE.Mesh(mergeGeometries(parts, false)!, gardMat);
    fascia.name = 'gardinerFascia';
    group.add(fascia);
    const deck = faceToward(ribbon(xs, gardinerZ, -half + 0.45, half - 0.45, top, top), new THREE.Vector3(0, 1, 0));
    group.add(new THREE.Mesh(deck, deckTopMat));
    const under = faceToward(ribbon(xs, gardinerZ, -half, half, bot, bot), new THREE.Vector3(0, -1, 0));
    group.add(new THREE.Mesh(under, underMat));

    // bents: twin columns + cap beam (instanced boxes)
    const boxes: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let x = X0 + 10; x < X1; x += 32) {
      const z = gardinerZ(x);
      const yaw = -Math.atan(gardinerDz(x));
      q.setFromAxisAngle(up, yaw);
      const lat = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const g0 = waterfrontY(x, z);
      for (const s of [-1, 1]) {
        const cx = x + lat.x * s * 8.5;
        const cz = z + lat.z * s * 8.5;
        const h = bot - 1.6 - g0 + 0.3;
        m4.compose(new THREE.Vector3(cx, g0 - 0.3 + h / 2, cz), q, new THREE.Vector3(1.9, h, 1.9));
        boxes.push(m4.clone());
      }
      m4.compose(new THREE.Vector3(x, bot - 0.8, z), q, new THREE.Vector3(2.1, 1.6, 25));
      boxes.push(m4.clone());
    }
    const colGeo = new THREE.BoxGeometry(1, 1, 1);
    // world-ish uvs are not needed: a plain stained concrete tone works on the columns
    const colMat = new THREE.MeshStandardMaterial({ color: 0x8f8c86, roughness: 0.92, metalness: 0 });
    const cols = new THREE.InstancedMesh(colGeo, colMat, boxes.length);
    boxes.forEach((b, i) => cols.setMatrixAt(i, b));
    cols.instanceMatrix.needsUpdate = true;
    cols.computeBoundingSphere();
    cols.name = 'gardinerBents';
    group.add(cols);
  }

  /* ---- shore edge ---- */
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: limestoneTex(), roughness: 0.88, metalness: 0 });
  {
    // rubble underlayer: a dark slope under the blocks so gaps never show through
    const rxs = xs.filter((x) => x < DOCK_X + 12);
    const top = (x: number): number => shoreZ(x) - REVET;
    const rub = ribbon(rxs, top, -0.5, REVET + 3, SHORE_Y - 0.25, WATER_Y - 1.6);
    faceToward(rub, new THREE.Vector3(0, 1, 0.3));
    group.add(new THREE.Mesh(rub, new THREE.MeshStandardMaterial({ color: 0x55524b, roughness: 0.95 })));

    const near: Array<{ m: THREE.Matrix4; c: THREE.Color }> = [];
    const far: Array<{ m: THREE.Matrix4; c: THREE.Color }> = [];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const base = new THREE.Color(0xd2cbbd);
    for (let x = -4200; x < DOCK_X; x += 1.75) {
      if (beachF(x) > 0.02) continue;
      // beyond ~1.6 km from the play area the blocks are sub-pixel: fewer, plain boxes
      const isNear = x > -1400;
      if (!isNear && hash2(x, 1, 9) < 0.4) continue;
      const zt = shoreZ(x) - REVET;
      const dz = (shoreZ(x + 0.5) - shoreZ(x - 0.5)) / 1;
      const yaw = -Math.atan(dz);
      const lat = new THREE.Vector3(-dz, 0, 1).normalize();
      // stepped courses of rectangular limestone armour stone from the lawn edge down into the lake
      for (let k = 0; k < 4; k++) {
        if (k === 0 && rng() < 0.35) continue; // gaps in the top course
        if (!isNear && k === 3) continue;
        const w = 1.4 + rng() * 1.0;
        const h = 0.75 + rng() * 0.35;
        const d = 1.1 + rng() * 0.5;
        const off = 0.6 + k * 1.35 + (rng() - 0.5) * 0.3;
        const yTop = SHORE_Y + 0.15 - k * 0.62 + (rng() - 0.5) * 0.15;
        e.set((rng() - 0.5) * 0.12, yaw + (rng() - 0.5) * 0.22, (rng() - 0.5) * 0.12);
        q.setFromEuler(e);
        const px = x + (rng() - 0.5) * 0.5 + lat.x * off;
        const pz = zt + lat.z * off;
        const m = new THREE.Matrix4().compose(new THREE.Vector3(px, yTop - h / 2, pz), q, new THREE.Vector3(w, h, d));
        const c = base.clone().offsetHSL((rng() - 0.5) * 0.02, (rng() - 0.5) * 0.05, (rng() - 0.5) * 0.12);
        // wet, algae-darkened blocks at and below the waterline
        if (yTop - h < WATER_Y + 0.25) c.multiplyScalar(k === 3 ? 0.5 : 0.72);
        (isNear ? near : far).push({ m, c });
      }
    }
    // rough-hewn blocks: chamfered edges catch the light the way quarried limestone does
    for (const [list, geo, name] of [
      [near, chamferBox(0.09), 'armourStone'],
      [far, new THREE.BoxGeometry(1, 1, 1), 'armourStoneFar'],
    ] as Array<[typeof near, THREE.BufferGeometry, string]>) {
      const inst = new THREE.InstancedMesh(geo, stoneMat, list.length);
      list.forEach((r, i) => {
        inst.setMatrixAt(i, r.m);
        inst.setColorAt(i, r.c);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.name = name;
      group.add(inst);
    }

    // downtown dock wall (vertical concrete face + cap) from DOCK_X east
    const dxs = xs.filter((x) => x >= DOCK_X - 20);
    const wall = faceToward(ribbon(dxs, shoreZ, 0, 0, WATER_Y - 1.5, SHORE_Y + 0.05, 'vertical'), new THREE.Vector3(0, 0, 1));
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.9, metalness: 0 });
    // darker wet band near the waterline via vertex colours
    const wp = wall.getAttribute('position') as THREE.BufferAttribute;
    const wc = new Float32Array(wp.count * 3);
    for (let i = 0; i < wp.count; i++) {
      const y = wp.getY(i);
      const k = y < WATER_Y + 0.6 ? 0.55 : 1;
      wc.set([k, k, k], i * 3);
    }
    wall.setAttribute('color', new THREE.Float32BufferAttribute(wc, 3));
    wallMat.vertexColors = true;
    group.add(new THREE.Mesh(wall, wallMat));
    const capG = faceToward(ribbon(dxs, shoreZ, -0.8, 0.05, SHORE_Y + 0.05, SHORE_Y + 0.05), new THREE.Vector3(0, 1, 0));
    group.add(new THREE.Mesh(capG, new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.85 })));
  }

  /* ---- park trees ---- */
  {
    const spots: BlobSpot[] = [];
    const avoid = (x: number, z: number): boolean => inRect(DOWNTOWN, x, z, 10) || inRect(CITYPLACE, x, z, 10) || inLakeshoreBelt(x, z, 4) || Math.abs(z - gardinerZ(x)) < GARDINER_HALF || Math.abs(z - lakeShoreZ(x)) < 16;
    for (let x = X0; x < X1; x += 7) {
      const far = Math.abs(x - 200) > 2500;
      if (far && hash2(x, 3, 1) < 0.5) continue;
      const zs = shoreZ(x);
      // trees along the trail and scattered clumps in the park
      for (let k = 0; k < 3; k++) {
        const z = WATERFRONT_Z0 + 10 + rng() * (zs - WATERFRONT_Z0 - 22);
        if (avoid(x, z)) continue;
        const clump = Math.sin(x * 0.013) * Math.sin(x * 0.0071 + z * 0.02) > 0.1;
        if (!clump && rng() < 0.75) continue;
        const y = waterfrontY(x, z);
        spots.push({ x: x + (rng() - 0.5) * 6, y, z, r: 4 + rng() * 3.5, h: 4.2 + rng() * 2.6, color: canopyColor(rng) });
      }
    }
    // close enough to drive past: grown trees; the rest stay canopy blobs
    const real = spots.filter((p) => Math.abs(p.x) < 950);
    buildFarTrees(real.map((p) => ({ x: p.x, z: p.z, y: p.y, context: 'park' as const, height: p.h * 1.5 })), group, 415);
    const near = spots.filter((p) => Math.abs(p.x) >= 950 && Math.abs(p.x) < 1500);
    const far = spots.filter((p) => Math.abs(p.x - 0) >= 1500);
    buildBlobs(group, near, rng, 'waterfrontTrees', 3000, 1);
    buildBlobs(group, far, rng, 'waterfrontTreesFar', 4000, 0);
  }

  // nothing here is near enough to matter for the player's shadow camera
  group.traverse((o) => {
    o.castShadow = false;
  });
  parent.add(group);
  return {
    group,
    setNight(f: number): void {
      underMat.emissiveIntensity = f;
    },
  };
}
