/**
 * The downtown skyline: Financial District bank towers modelled after the
 * real ones (TD Centre's black Mies slabs, First Canadian Place's white
 * pinstripes with notched corners and antenna, Scotia Plaza's red granite
 * chevron with its stepped crown, Commerce Court West/North, Royal Bank
 * Plaza's gold sawtooth triangles, Bay Adelaide, Brookfield Place, CIBC
 * Square, Pinnacle One Yonge's SkyTower, New and Old City Hall, Union
 * Station, the Royal York), plus generic condo / office tower clusters on
 * podiums with mechanical penthouses (CityPlace, South Core, Entertainment
 * District, Harbourfront, Yonge corridor, Liberty Village, North York).
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { BoxInstances, FacadeMeshBuilder, FacadeStyle, fixWinding, prism } from './facade';
import { FAR_GRID, KING_BAY } from './geo';

/* ------------------------------------------------------------------ */
/* palettes                                                            */
/* ------------------------------------------------------------------ */

const CONDO_GLASS = [0x4f7f82, 0x5f8f8f, 0x7da3b6, 0x687479, 0x3f4a50, 0x56777f, 0x6f8e95];
const CONDO_SLAB = [0xe6e8e7, 0xe0e2e0, 0xb7bcbf, 0x3c4247, 0xd5d8d6];
const OFFICE_GLASS = [0x5e7380, 0x5a7a72, 0x3a444a, 0x8c99a0, 0x4a5a66, 0x6d7f8a];
const PODIUM_WALL = [0x8f4535, 0x7a3a2e, 0x6e6c68, 0x3a3c3f, 0xa8a49c, 0xcbb483];

const pick = <T>(arr: T[], r: number): T => arr[Math.floor(r * arr.length) % arr.length];

/* ------------------------------------------------------------------ */
/* generic towers (instanced boxes)                                    */
/* ------------------------------------------------------------------ */

export interface TowerOpts {
  kind: 'condo' | 'office';
  podiumH?: number;
  rot?: number;
  lit?: number;
}

/** A tower on a podium with a mechanical penthouse; all instanced boxes. */
export function addTower(set: BoxInstances, rng: () => number, x: number, z: number, w: number, d: number, h: number, o: TowerOpts): void {
  const rot = o.rot ?? 0;
  const podH = o.podiumH ?? 9 + Math.floor(rng() * 4) * 4.2;
  const condo = o.kind === 'condo';
  const seed = rng() * 100;
  // podium: wider, brick / precast / dark metal, storefront glass at grade
  const pw = w + 8 + rng() * 14;
  const pd = d + 8 + rng() * 14;
  set.add({ x, z, w: pw, d: pd, h: podH, rot, style: FacadeStyle.Shopfront, floorH: 4.4, bayW: 6, wall: pick(PODIUM_WALL, rng()), glass: 0x3b4448, lit: 0.6, seed });
  const glass = condo ? pick(CONDO_GLASS, rng()) : pick(OFFICE_GLASS, rng());
  const slab = condo ? pick(CONDO_SLAB, rng()) : 0x5a6268;
  set.add({
    x,
    z,
    y: podH,
    w,
    d,
    h: h - podH,
    rot,
    style: condo ? (rng() < 0.12 ? FacadeStyle.Slab : FacadeStyle.Condo) : FacadeStyle.Office,
    floorH: condo ? 2.95 + rng() * 0.15 : 3.9 + rng() * 0.3,
    bayW: condo ? 2.8 + rng() * 0.6 : 3.0,
    wall: slab,
    glass,
    lit: o.lit ?? (condo ? 0.32 + rng() * 0.25 : 0.2 + rng() * 0.3),
    seed: seed + 1,
  });
  // mechanical penthouse (louvred, glass-screened on newer condos)
  const mh = condo ? 5 + rng() * 4 : 6 + rng() * 5;
  set.add({ x, z, y: h, w: w * (0.5 + rng() * 0.25), d: d * (0.5 + rng() * 0.25), h: mh, rot, style: rng() < 0.5 ? FacadeStyle.Louvre : FacadeStyle.Blank, floorH: 3, bayW: 3, wall: condo ? glass : 0x6e7276, glass, lit: 0, seed: seed + 2 });
}

export interface Cluster {
  x: number;
  z: number;
  /** Radius (m) of the scatter. */
  r: number;
  count: number;
  hMin: number;
  hMax: number;
  kind: 'condo' | 'office' | 'mixed';
  /** Height falloff from the centre (0 = none). */
  peak?: number;
}

/**
 * Scatter towers in a cluster with Toronto's 25 m tower separation and the
 * 750 m² floorplate cap (point towers ~25–32 m, a few slabs).
 */
export function scatterCluster(set: BoxInstances, rng: () => number, c: Cluster, avoid: (x: number, z: number, r: number) => boolean, placed: Array<{ x: number; z: number; r: number }>): void {
  let tries = 0;
  let n = 0;
  while (n < c.count && tries < c.count * 30) {
    tries++;
    const a = rng() * Math.PI * 2;
    const rr = c.r * Math.sqrt(rng());
    const x = c.x + Math.cos(a) * rr;
    const z = c.z + Math.sin(a) * rr;
    const slab = rng() < 0.18;
    const w = slab ? 36 + rng() * 10 : 23 + rng() * 8;
    const d = slab ? 18 + rng() * 5 : 23 + rng() * 8;
    const rad = Math.hypot(w, d) / 2 + 12;
    if (avoid(x, z, rad)) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + rad)) continue;
    const fall = c.peak ? 1 - c.peak * (rr / c.r) : 1;
    const h = (c.hMin + (c.hMax - c.hMin) * Math.pow(rng(), 1.6)) * fall;
    const kind = c.kind === 'mixed' ? (rng() < 0.55 ? 'condo' : 'office') : c.kind;
    addTower(set, rng, x, z, w, d, Math.max(40, h), { kind, rot: rng() < 0.85 ? 0 : (rng() - 0.5) * 0.5 });
    placed.push({ x, z, r: rad });
    n++;
  }
}

/* ------------------------------------------------------------------ */
/* custom-shaped landmark towers                                       */
/* ------------------------------------------------------------------ */

/**
 * Vertical walls along a polyline between y0 and y1 (world space), facade
 * UVs in metres (u along the polyline). Each segment faces its right-hand
 * side in (x, z) — or, when `ref` is given, away from that point. Closed
 * polygons are oriented by their signed area so every face points out.
 */
function walls(poly: Array<[number, number]>, y0: number, y1: number, closed = true, ref?: [number, number], u0 = 0): THREE.BufferGeometry {
  let orient = 1;
  if (closed) {
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      area += ax * bz - bx * az;
    }
    orient = area > 0 ? 1 : -1;
  }
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  let u = u0;
  const segs = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < segs; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    let nx = ((bz - az) / len) * orient;
    let nz = (-(bx - ax) / len) * orient;
    if (ref && nx * ((ax + bx) / 2 - ref[0]) + nz * ((az + bz) / 2 - ref[1]) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const v = [
      [ax, y0, az, u, 0],
      [bx, y0, bz, u + len, 0],
      [bx, y1, bz, u + len, y1 - y0],
      [ax, y0, az, u, 0],
      [bx, y1, bz, u + len, y1 - y0],
      [ax, y1, az, u, y1 - y0],
    ];
    for (const q of v) {
      P.push(q[0], q[1], q[2]);
      U.push(q[3], q[4]);
      N.push(nx, 0, nz);
    }
    u += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  fixWinding(g);
  return g;
}

/** One wall segment a→b facing away from (cx, cz). */
function quad(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, cx: number, cz: number): THREE.BufferGeometry {
  return walls([[ax, az], [bx, bz]], y0, y1, false, [cx, cz]);
}

const prismWalls = (poly: Array<[number, number]>, y0: number, y1: number, closed = true): THREE.BufferGeometry => walls(poly, y0, y1, closed);

/** Roof cap only. */
function cap(poly: Array<[number, number]>, y: number): THREE.BufferGeometry {
  const g = prism(poly, y - 0.01, y);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  for (let i = 0; i < p.count; i += 3) {
    if (n.getY(i) < 0.5) continue;
    for (let k = 0; k < 3; k++) {
      P.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k));
      N.push(0, 1, 0);
      U.push(uv.getX(i + k), uv.getY(i + k));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return out;
}

const rectPoly = (x: number, z: number, w: number, d: number): Array<[number, number]> => [
  [x - w / 2, z - d / 2],
  [x + w / 2, z - d / 2],
  [x + w / 2, z + d / 2],
  [x - w / 2, z + d / 2],
];

const ROOF = { style: FacadeStyle.Blank, wall: 0x55575a, glass: 0x333333, lit: 0 } as const;

/** First Canadian Place: 298 m, square with re-entrant corner notches, white pinstripes, bronze corner glass. */
function firstCanadianPlace(fb: FacadeMeshBuilder, x: number, z: number): void {
  const H = 298;
  const a = 30;
  const n = 5.2;
  const faces: Array<[[number, number], [number, number]]> = [
    [[x - a + n, z - a], [x + a - n, z - a]],
    [[x + a, z - a + n], [x + a, z + a - n]],
    [[x + a - n, z + a], [x - a + n, z + a]],
    [[x - a, z + a - n], [x - a, z - a + n]],
  ];
  for (const [p, q] of faces) fb.add(quad(p[0], p[1], q[0], q[1], 0, H, x, z), { style: FacadeStyle.Pinstripe, floorH: 4.1, bayW: 1.52, wall: 0xe6e6e0, glass: 0x2c3034, lit: 0.22, seed: 11 });
  // notches: two short faces per corner in bronze glass
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cxn = x + sx * (a - n);
    const czn = z + sz * (a - n);
    fb.add(quad(cxn, z + sz * a, cxn, czn, 0, H, x, z), { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.6, wall: 0x2e2a26, glass: 0x5a4636, lit: 0.2, seed: 12 });
    fb.add(quad(cxn, czn, x + sx * a, czn, 0, H, x, z), { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.6, wall: 0x2e2a26, glass: 0x5a4636, lit: 0.2, seed: 13 });
  }
  const poly: Array<[number, number]> = [
    [x - a + n, z - a], [x + a - n, z - a], [x + a - n, z - a + n], [x + a, z - a + n], [x + a, z + a - n], [x + a - n, z + a - n],
    [x + a - n, z + a], [x - a + n, z + a], [x - a + n, z + a - n], [x - a, z + a - n], [x - a, z - a + n], [x - a + n, z - a + n],
  ];
  fb.add(cap(poly, H), ROOF);
  // rooftop mechanical crown + broadcast antenna
  fb.add(prism(rectPoly(x, z, 34, 34), H, H + 7), { style: FacadeStyle.Louvre, floorH: 3, bayW: 3, wall: 0xcfcfc9, glass: 0x444444, lit: 0 });
  fb.add(prism(rectPoly(x + 6, z - 4, 2.2, 2.2), H + 7, 352), { style: FacadeStyle.Blank, wall: 0xb9bbbb, lit: 0 });
  fb.add(prism(rectPoly(x - 9, z + 7, 1.2, 1.2), H + 7, 322), { style: FacadeStyle.Blank, wall: 0xb0b2b2, lit: 0 });
}

/** Scotia Plaza: 275 m chevron plan in red granite with a stepped, gabled crown. */
function scotiaPlaza(fb: FacadeMeshBuilder, x: number, z: number): void {
  const plan = (s: number): Array<[number, number]> => [
    [x - 26 * s, z - 18 * s],
    [x, z - 32 * s],
    [x + 26 * s, z - 18 * s],
    [x + 26 * s, z + 24 * s],
    [x, z + 12 * s],
    [x - 26 * s, z + 24 * s],
  ];
  const red = { style: FacadeStyle.Granite, floorH: 3.95, bayW: 1.75, wall: 0x7a2f2b, glass: 0x4a3226, lit: 0.22, seed: 21 } as const;
  fb.add(prismWalls(plan(1), 0, 246), red);
  fb.add(cap(plan(1), 246), ROOF);
  fb.add(prismWalls(plan(0.84), 246, 257), red);
  fb.add(cap(plan(0.84), 257), ROOF);
  fb.add(prismWalls(plan(0.66), 257, 265), red);
  fb.add(cap(plan(0.66), 265), ROOF);
  // gabled crown: a ridge running N–S over the chevron point
  const g = gable(x - 14, z - 18, x + 14, z + 14, 265, 275, 'z');
  fb.add(g, { style: FacadeStyle.Granite, floorH: 3, bayW: 2, wall: 0x6e2a26, glass: 0x3a2a22, lit: 0 });
}

/** Simple gable roof prism over a rectangle, ridge along `axis`. */
function gable(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, axis: 'x' | 'z'): THREE.BufferGeometry {
  const P: number[] = [];
  const tri = (a: number[], b: number[], c: number[]): void => {
    P.push(...a, ...b, ...c);
  };
  const xm = (x0 + x1) / 2;
  const zm = (z0 + z1) / 2;
  if (axis === 'z') {
    // slopes facing east and west, gable triangles north and south
    tri([x0, y0, z0], [xm, y1, z0], [xm, y1, z1]);
    tri([x0, y0, z0], [xm, y1, z1], [x0, y0, z1]);
    tri([x1, y0, z0], [x1, y0, z1], [xm, y1, z1]);
    tri([x1, y0, z0], [xm, y1, z1], [xm, y1, z0]);
    tri([x0, y0, z0], [x1, y0, z0], [xm, y1, z0]);
    tri([x0, y0, z1], [xm, y1, z1], [x1, y0, z1]);
  } else {
    tri([x0, y0, z0], [x1, y0, z0], [x1, y1, zm]);
    tri([x0, y0, z0], [x1, y1, zm], [x0, y1, zm]);
    tri([x0, y0, z1], [x0, y1, zm], [x1, y1, zm]);
    tri([x0, y0, z1], [x1, y1, zm], [x1, y0, z1]);
    tri([x0, y0, z0], [x0, y1, zm], [x0, y0, z1]);
    tri([x1, y0, z0], [x1, y0, z1], [x1, y1, zm]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  // facade uv: horizontal along x or z, vertical = y - y0
  const uv: number[] = [];
  for (let i = 0; i < P.length; i += 3) uv.push(axis === 'z' ? P[i + 2] : P[i], P[i + 1] - y0);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // outward winding relative to the box centre
  const c = new THREE.Vector3(xm, (y0 + y1) / 2 - 2, zm);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    A.fromBufferAttribute(pos, i);
    B.fromBufferAttribute(pos, i + 1);
    C.fromBufferAttribute(pos, i + 2);
    const f = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
    const mid = A.clone().add(B).add(C).divideScalar(3).sub(c);
    if (f.dot(mid) < 0) {
      pos.setXYZ(i + 1, C.x, C.y, C.z);
      pos.setXYZ(i + 2, B.x, B.y, B.z);
      const t0 = uv[(i + 1) * 2];
      const t1 = uv[(i + 1) * 2 + 1];
      uv[(i + 1) * 2] = uv[(i + 2) * 2];
      uv[(i + 1) * 2 + 1] = uv[(i + 2) * 2 + 1];
      uv[(i + 2) * 2] = t0;
      uv[(i + 2) * 2 + 1] = t1;
    }
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Royal Bank Plaza: two triangular towers with serrated (sawtooth) gold-glass faces + atrium. */
function royalBankPlaza(fb: FacadeMeshBuilder, x: number, z: number): void {
  const gold = { style: FacadeStyle.Gold, floorH: 4.0, bayW: 1.6, wall: 0x8c6726, glass: 0xd4a548, lit: 0.18, seed: 31 } as const;
  const tower = (cx: number, cz: number, side: number, h: number, rot: number): void => {
    // triangle corners
    const R = side / Math.sqrt(3);
    const corners: Array<[number, number]> = [0, 1, 2].map((k) => {
      const a = rot + (k * 2 * Math.PI) / 3;
      return [cx + Math.cos(a) * R, cz + Math.sin(a) * R];
    });
    // serrated outline: each side becomes 5 teeth stepping in toward the corners
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 3; k++) {
      const [ax, az] = corners[k];
      const [bx, bz] = corners[(k + 1) % 3];
      const teeth = 5;
      const ex = (bx - ax) / teeth;
      const ez = (bz - az) / teeth;
      // inward normal
      const mx = cx - (ax + bx) / 2;
      const mz = cz - (az + bz) / 2;
      const ml = Math.hypot(mx, mz);
      const nx = mx / ml;
      const nz = mz / ml;
      for (let t = 0; t < teeth; t++) {
        const depth = 2.6;
        const px = ax + ex * t;
        const pz = az + ez * t;
        pts.push([px, pz]);
        pts.push([px + ex * 0.5 + nx * depth, pz + ez * 0.5 + nz * depth]);
      }
    }
    fb.add(prismWalls(pts, 0, h), gold);
    fb.add(cap(pts, h), ROOF);
  };
  tower(x + 22, z + 18, 58, 180, 0.6);
  tower(x - 36, z - 22, 46, 112, 2.7);
  // 12-storey glass atrium banking hall joining them
  fb.add(prismWalls(rectPoly(x - 6, z - 2, 34, 28), 0, 50), { style: FacadeStyle.Office, floorH: 4, bayW: 2, wall: 0x9a8a62, glass: 0xb08d4a, lit: 0.5 });
  fb.add(cap(rectPoly(x - 6, z - 2, 34, 28), 50), ROOF);
}

/** New City Hall: two curved towers (99 m east, 79 m west) around the council-chamber saucer. */
function newCityHall(fb: FacadeMeshBuilder, x: number, z: number): void {
  const curved = (cx: number, cz: number, R: number, thick: number, a0: number, a1: number, h: number, seed: number): void => {
    const outer: Array<[number, number]> = [];
    const inner: Array<[number, number]> = [];
    const N = 14;
    for (let i = 0; i <= N; i++) {
      const a = a0 + ((a1 - a0) * i) / N;
      const t = Math.sin((i / N) * Math.PI); // thickest in the middle
      outer.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]);
      inner.push([cx + Math.cos(a) * (R - thick * (0.45 + 0.55 * t)), cz + Math.sin(a) * (R - thick * (0.45 + 0.55 * t))]);
    }
    // convex back: ribbed concrete; concave front: glass grid
    fb.add(walls(outer, 0, h, false, [cx, cz]), { style: FacadeStyle.Punched, floorH: 3.6, bayW: 1.5, wall: 0xc9c4b8, glass: 0x8a8a84, lit: 0.05, seed });
    const mid = inner[N >> 1];
    const away: [number, number] = [mid[0] + (mid[0] - cx), mid[1] + (mid[1] - cz)];
    fb.add(walls([...inner].reverse(), 0, h, false, away), { style: FacadeStyle.Office, floorH: 3.6, bayW: 1.8, wall: 0xbfbab0, glass: 0x4c5a62, lit: 0.4, seed: seed + 1 });
    // end walls
    const c0: [number, number] = [(outer[1][0] + inner[1][0]) / 2, (outer[1][1] + inner[1][1]) / 2];
    const c1: [number, number] = [(outer[N - 1][0] + inner[N - 1][0]) / 2, (outer[N - 1][1] + inner[N - 1][1]) / 2];
    fb.add(quad(inner[0][0], inner[0][1], outer[0][0], outer[0][1], 0, h, c0[0], c0[1]), { style: FacadeStyle.Blank, wall: 0xc4bfb4, lit: 0 });
    fb.add(quad(outer[N][0], outer[N][1], inner[N][0], inner[N][1], 0, h, c1[0], c1[1]), { style: FacadeStyle.Blank, wall: 0xc4bfb4, lit: 0 });
    fb.add(cap([...outer, ...[...inner].reverse()], h), ROOF);
  };
  // the towers face each other across the square's long axis (concave sides inward)
  curved(x + 20, z, 62, 18, Math.PI * 0.72, Math.PI * 1.28, 99, 41); // east tower, opening west
  curved(x - 20, z, 58, 16, -Math.PI * 0.28, Math.PI * 0.28, 79, 43); // west tower, opening east
  // podium + saucer
  fb.add(prismWalls(rectPoly(x, z, 120, 70), 0, 9), { style: FacadeStyle.Office, floorH: 4.5, bayW: 3, wall: 0xb5b0a6, glass: 0x3c454a, lit: 0.5 });
  fb.add(cap(rectPoly(x, z, 120, 70), 9), ROOF);
  const saucer = new THREE.SphereGeometry(22, 20, 6, 0, Math.PI * 2, 0, Math.PI * 0.32);
  saucer.scale(1, 0.42, 1);
  saucer.translate(x, 6, z);
  const sp = saucer.toNonIndexed();
  const spos = sp.getAttribute('position') as THREE.BufferAttribute;
  const suv = new Float32Array(spos.count * 2);
  for (let i = 0; i < spos.count; i++) {
    suv[i * 2] = spos.getX(i);
    suv[i * 2 + 1] = spos.getZ(i);
  }
  sp.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
  fb.add(sp, { style: FacadeStyle.Blank, wall: 0xc8c3b7, lit: 0 });
}

/** Old City Hall: Romanesque sandstone block with its 104 m clock tower. */
function oldCityHall(fb: FacadeMeshBuilder, x: number, z: number): void {
  const stone = { style: FacadeStyle.Punched, floorH: 6.5, bayW: 3.4, wall: 0xb79d84, glass: 0x2a2d30, lit: 0.3, seed: 51 } as const;
  fb.add(prismWalls(rectPoly(x, z, 80, 100), 0, 26), stone);
  fb.add(cap(rectPoly(x, z, 80, 100), 26), ROOF);
  fb.add(gable(x - 40, z - 50, x + 40, z + 50, 26, 38, 'z'), { style: FacadeStyle.Blank, wall: 0x5d6e66, lit: 0 });
  // clock tower on the south (Queen St) front
  const tz = z + 46;
  fb.add(prismWalls(rectPoly(x, tz, 14, 14), 0, 80), stone);
  fb.add(prismWalls(rectPoly(x, tz, 15.5, 15.5), 80, 88), { style: FacadeStyle.Punched, floorH: 8, bayW: 5, wall: 0xb39880, glass: 0xe8e0c8, lit: 0.9, seed: 52 });
  fb.add(pyramid(x, tz, 15.5, 88, 104), { style: FacadeStyle.Blank, wall: 0x4f6a5e, lit: 0 });
}

/** Square pyramid roof (copper / slate). */
function pyramid(x: number, z: number, w: number, y0: number, y1: number): THREE.BufferGeometry {
  const c = new THREE.ConeGeometry(w / Math.SQRT2, y1 - y0, 4, 1, true);
  c.rotateY(Math.PI / 4);
  c.translate(x, (y0 + y1) / 2, z);
  const g = c.toNonIndexed();
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) + p.getZ(i);
    uv[i * 2 + 1] = p.getY(i) - y0;
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Fairmont Royal York: stepped chateau block, buff stone, green copper roofs. */
function royalYork(fb: FacadeMeshBuilder, x: number, z: number): void {
  const stone = { style: FacadeStyle.Punched, floorH: 3.6, bayW: 2.6, wall: 0xc2b294, glass: 0x2c2f31, lit: 0.45, seed: 61 } as const;
  const copper = { style: FacadeStyle.Blank, wall: 0x5f8a73, lit: 0 } as const;
  fb.add(prismWalls(rectPoly(x, z, 120, 44), 0, 52), stone);
  fb.add(gable(x - 60, z - 22, x + 60, z + 22, 52, 62, 'x'), copper);
  fb.add(prismWalls(rectPoly(x, z, 54, 34), 52, 98), stone);
  fb.add(gable(x - 27, z - 17, x + 27, z + 17, 98, 110, 'x'), copper);
  fb.add(prismWalls(rectPoly(x, z, 18, 16), 98, 112), stone);
  fb.add(pyramid(x, z, 19, 112, 124), copper);
}

/** Union Station: 230 m Beaux-Arts limestone front with a colonnade, train shed behind. */
function unionStation(fb: FacadeMeshBuilder, x: number, z: number): void {
  fb.add(prismWalls(rectPoly(x, z, 230, 46), 0, 24), { style: FacadeStyle.Punched, floorH: 8, bayW: 5.2, wall: 0xcdc5b3, glass: 0x2b2e30, lit: 0.6, seed: 71 });
  fb.add(cap(rectPoly(x, z, 230, 46), 24), ROOF);
  fb.add(prismWalls(rectPoly(x, z - 2, 84, 40), 24, 32), { style: FacadeStyle.Blank, wall: 0xc7bfad, lit: 0 });
  fb.add(cap(rectPoly(x, z - 2, 84, 40), 32), ROOF);
  // train shed (low, dark) to the south
  fb.add(prismWalls(rectPoly(x, z + 90, 300, 120), 0, 11), { style: FacadeStyle.Blank, wall: 0x55595c, lit: 0 });
  fb.add(cap(rectPoly(x, z + 90, 300, 120), 11), { style: FacadeStyle.Blank, wall: 0x6b6f72, lit: 0 });
}

/** A box tower built as a custom mesh (for named towers with specific facades). */
function boxTower(fb: FacadeMeshBuilder, x: number, z: number, w: number, d: number, h: number, o: { style: FacadeStyle; floorH: number; bayW: number; wall: number; glass: number; lit?: number; seed?: number }, y0 = 0): void {
  fb.add(prismWalls(rectPoly(x, z, w, d), y0, h), o);
  fb.add(cap(rectPoly(x, z, w, d), h), ROOF);
}

export interface SkylineResult {
  /** Footprints already used (for the backdrop to avoid). */
  placed: Array<{ x: number; z: number; r: number }>;
}

/**
 * Financial District + named landmarks around King & Bay, plus the generic
 * condo/office clusters of the central waterfront and Yonge corridor.
 */
export function buildSkyline(fb: FacadeMeshBuilder, boxes: BoxInstances, seed: number, avoid: (x: number, z: number, r: number) => boolean): SkylineResult {
  const rng = mulberry32(seed);
  const K = KING_BAY;
  const placed: Array<{ x: number; z: number; r: number }> = [];
  const mark = (x: number, z: number, r: number): void => {
    placed.push({ x, z, r });
  };

  // King & Bay: FCP NW, Scotia NE, TD SW, Commerce Court SE
  firstCanadianPlace(fb, K.x - 52, K.z - 50);
  mark(K.x - 52, K.z - 50, 50);
  scotiaPlaza(fb, K.x + 50, K.z - 52);
  mark(K.x + 50, K.z - 52, 48);
  const td = { style: FacadeStyle.Mies, floorH: 3.98, bayW: 1.52, wall: 0x1b1b1a, glass: 0x3b342e, lit: 0.25, seed: 1 };
  boxTower(fb, K.x - 60, K.z + 52, 61, 37, 223, td); // TD Bank Tower
  boxTower(fb, K.x - 130, K.z + 40, 37, 56, 139, { ...td, seed: 2 }); // TD West
  boxTower(fb, K.x - 108, K.z + 128, 55, 32, 183, { ...td, seed: 3 }); // Royal Trust
  boxTower(fb, K.x - 28, K.z + 130, 40, 30, 112, { ...td, seed: 4 }); // TD South / Ernst & Young
  mark(K.x - 80, K.z + 85, 95);
  boxTower(fb, K.x + 62, K.z + 58, 52, 34, 239, { style: FacadeStyle.Office, floorH: 3.9, bayW: 1.5, wall: 0xa7abad, glass: 0x3e464c, lit: 0.25, seed: 5 }); // Commerce Court West
  // Commerce Court North (1931 limestone setback tower)
  const ls = { style: FacadeStyle.Punched, floorH: 3.9, bayW: 2.6, wall: 0xcfc6b4, glass: 0x2d3033, lit: 0.35, seed: 6 };
  boxTower(fb, K.x + 112, K.z + 18, 42, 40, 98, ls);
  boxTower(fb, K.x + 112, K.z + 18, 30, 28, 124, ls, 98);
  boxTower(fb, K.x + 112, K.z + 18, 20, 18, 138, ls, 124);
  fb.add(pyramid(K.x + 112, K.z + 18, 14, 138, 146), { style: FacadeStyle.Blank, wall: 0x7c8882, lit: 0 });
  mark(K.x + 85, K.z + 40, 60);
  // Bay Adelaide West + East (north of King on Bay)
  boxTower(fb, K.x - 40, K.z - 170, 50, 40, 218, { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.5, wall: 0x9aa2a8, glass: 0x7f9099, lit: 0.3, seed: 7 });
  boxTower(fb, K.x + 30, K.z - 185, 48, 40, 200, { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.5, wall: 0x8f99a0, glass: 0x6c8592, lit: 0.3, seed: 8 });
  mark(K.x - 5, K.z - 178, 55);
  // Brookfield Place (Bay & Wellington): TD Canada Trust Tower 261 m, Bay Wellington 207 m
  boxTower(fb, K.x + 40, K.z + 165, 46, 40, 248, { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.5, wall: 0x6a7884, glass: 0x5a6e7a, lit: 0.3, seed: 9 });
  boxTower(fb, K.x + 40, K.z + 165, 30, 28, 261, { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.5, wall: 0x6a7884, glass: 0x5a6e7a, lit: 0.2, seed: 9 }, 248);
  boxTower(fb, K.x + 118, K.z + 175, 44, 38, 207, { style: FacadeStyle.Office, floorH: 4.1, bayW: 1.5, wall: 0x7a8890, glass: 0x627886, lit: 0.3, seed: 10 });
  mark(K.x + 80, K.z + 170, 70);
  // Royal Bank Plaza at Front & Bay, Union Station opposite, the Royal York west of it
  royalBankPlaza(fb, K.x - 30, K.z + 250);
  mark(K.x - 30, K.z + 250, 60);
  unionStation(fb, K.x - 10, K.z + 335);
  mark(K.x - 10, K.z + 380, 150);
  royalYork(fb, K.x - 195, K.z + 300);
  mark(K.x - 195, K.z + 300, 65);
  // CIBC Square straddling the rail corridor east of Union
  boxTower(fb, K.x + 170, K.z + 330, 50, 40, 240, { style: FacadeStyle.Office, floorH: 4.2, bayW: 3.2, wall: 0x7d97a6, glass: 0x6a8a9c, lit: 0.3, seed: 14 });
  boxTower(fb, K.x + 240, K.z + 440, 48, 38, 205, { style: FacadeStyle.Office, floorH: 4.2, bayW: 3.2, wall: 0x7d97a6, glass: 0x6a8a9c, lit: 0.3, seed: 15 });
  mark(K.x + 205, K.z + 385, 90);
  // Pinnacle One Yonge SkyTower (351 m) at Yonge & Lake Shore
  boxTower(fb, K.x + 270, K.z + 540, 34, 32, 351, { style: FacadeStyle.Condo, floorH: 3.0, bayW: 1.4, wall: 0xe2e4e3, glass: 0x5d7f88, lit: 0.4, seed: 16 }, 0);
  fb.add(gable(K.x + 253, K.z + 524, K.x + 287, K.z + 556, 351, 358, 'x'), { style: FacadeStyle.Blank, wall: 0x7d8a90, lit: 0 });
  boxTower(fb, K.x + 330, K.z + 500, 30, 30, 290, { style: FacadeStyle.Condo, floorH: 3.0, bayW: 1.4, wall: 0xe2e4e3, glass: 0x678a92, lit: 0.4, seed: 17 });
  mark(K.x + 300, K.z + 520, 50);
  // New City Hall on Queen (north side) and Old City Hall across Bay
  newCityHall(fb, K.x - 60, -20);
  mark(K.x - 60, -20, 75);
  oldCityHall(fb, K.x + 90, -10);
  mark(K.x + 90, -10, 65);

  // Financial District fill: office towers between the landmarks
  scatterCluster(boxes, rng, { x: K.x + 20, z: K.z + 60, r: 300, count: 34, hMin: 90, hMax: 215, kind: 'office', peak: 0.35 }, avoid, placed);
  // Entertainment District (King/John/Peter) condos between the FD and the CN Tower
  scatterCluster(boxes, rng, { x: K.x - 420, z: K.z + 40, r: 190, count: 18, hMin: 110, hMax: 185, kind: 'condo' }, avoid, placed);
  // South Core (Bay / Lake Shore)
  scatterCluster(boxes, rng, { x: K.x - 140, z: K.z + 470, r: 150, count: 14, hMin: 120, hMax: 210, kind: 'condo' }, avoid, placed);
  // CityPlace (Spadina–Bathurst, south of Front) — the condo forest west of the stadium
  scatterCluster(boxes, rng, { x: 470, z: 770, r: 150, count: 20, hMin: 110, hMax: 195, kind: 'condo' }, avoid, placed);
  // Fort York / Bathurst Quay mid-height condos
  scatterCluster(boxes, rng, { x: 160, z: 690, r: 80, count: 5, hMin: 70, hMax: 130, kind: 'condo' }, avoid, placed);
  // Harbourfront / Queens Quay condos and the Westin
  scatterCluster(boxes, rng, { x: 1500, z: 1110, r: 420, count: 16, hMin: 60, hMax: 130, kind: 'condo' }, avoid, placed);
  // St Lawrence / East Bayfront mid-height
  scatterCluster(boxes, rng, { x: 2150, z: 780, r: 300, count: 14, hMin: 50, hMax: 140, kind: 'mixed' }, avoid, placed);
  return { placed };
}

/**
 * Tower clusters outside the downtown core: the Yonge corridor up to Bloor
 * and Eglinton, Liberty Village, Humber Bay Shores, Yorkville, North York
 * Centre, Thorncliffe Park. These give every horizon a skyline.
 */
export function buildOuterClusters(fb: FacadeMeshBuilder, boxes: BoxInstances, seed: number, avoid: (x: number, z: number, r: number) => boolean): SkylineResult {
  const rng = mulberry32(seed);
  const placed: Array<{ x: number; z: number; r: number }> = [];
  const mark = (x: number, z: number, r: number): void => {
    placed.push({ x, z, r });
  };
  // Yonge corridor north of Queen up to Bloor (tall condos)
  scatterCluster(boxes, rng, { x: 1780, z: -250, r: 260, count: 24, hMin: 90, hMax: 210, kind: 'condo' }, avoid, placed);
  // Yonge & Bloor: The One (308 m) + 1 Bloor + friends
  boxTower(fb, 1760, -1660, 34, 34, 308, { style: FacadeStyle.Condo, floorH: 3.2, bayW: 3.6, wall: 0x5a4a3c, glass: 0x4b5a60, lit: 0.4, seed: 18 });
  boxTower(fb, 1700, -1700, 34, 32, 257, { style: FacadeStyle.Condo, floorH: 3.0, bayW: 1.4, wall: 0xdcdedd, glass: 0x6f8f98, lit: 0.4, seed: 19 });
  mark(1730, -1680, 55);
  scatterCluster(boxes, rng, { x: 1700, z: -1600, r: 320, count: 26, hMin: 80, hMax: 230, kind: 'mixed', peak: 0.3 }, avoid, placed);
  // Yonge & Eglinton / Davisville
  scatterCluster(boxes, rng, { x: 1650, z: -3400, r: 350, count: 22, hMin: 70, hMax: 200, kind: 'condo' }, avoid, placed);
  // Liberty Village / King West condos (west)
  scatterCluster(boxes, rng, { x: -1150, z: 420, r: 230, count: 14, hMin: 60, hMax: 140, kind: 'condo' }, avoid, placed);
  // Humber Bay Shores (far west on the lake)
  scatterCluster(boxes, rng, { x: -4300, z: 900, r: 380, count: 18, hMin: 90, hMax: 200, kind: 'condo' }, avoid, placed);
  // Yorkville office/condo shoulder west of Yonge-Bloor
  scatterCluster(boxes, rng, { x: 1250, z: -1550, r: 220, count: 10, hMin: 50, hMax: 130, kind: 'mixed' }, avoid, placed);
  // North York Centre beyond the 401 (far north-east)
  scatterCluster(boxes, rng, { x: 2100, z: -6200, r: 500, count: 20, hMin: 80, hMax: 190, kind: 'mixed' }, avoid, placed);
  // Thorncliffe Park slab towers (east)
  scatterCluster(boxes, rng, { x: 3800, z: -1700, r: 400, count: 16, hMin: 55, hMax: 95, kind: 'condo' }, avoid, placed);
  // St James Town: 1960s apartment slabs east of Yonge-Bloor
  slabCluster(boxes, rng, 2350, -1250, 260, 14, avoid, placed);
  // Parkdale: 1960s rental slabs south of Queen, west of Liberty Village
  slabCluster(boxes, rng, -2200, 380, 320, 12, avoid, placed);
  // Flemingdon Park / Don Mills slabs, far north-east
  slabCluster(boxes, rng, 4300, -3600, 500, 14, avoid, placed);
  return { placed };
}

/** 1960s–70s concrete apartment slabs (Toronto's "tower in the park" rentals). */
function slabCluster(set: BoxInstances, rng: () => number, cx: number, cz: number, r: number, count: number, avoid: (x: number, z: number, r: number) => boolean, placed: Array<{ x: number; z: number; r: number }>): void {
  let n = 0;
  for (let t = 0; t < count * 30 && n < count; t++) {
    const a = rng() * Math.PI * 2;
    const rr = r * Math.sqrt(rng());
    const x = cx + Math.cos(a) * rr;
    const z = cz + Math.sin(a) * rr;
    const w = 48 + rng() * 26;
    const d = 15 + rng() * 4;
    const rad = w / 2 + 20;
    if (avoid(x, z, rad) || placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + rad)) continue;
    const h = 45 + rng() * 55;
    const rot = rng() < 0.5 ? 0 : Math.PI / 2;
    set.add({ x, z, w, d, h, rot, style: FacadeStyle.Slab, floorH: 2.75, bayW: 3.2, wall: pick([0xc9c4b8, 0xb9b2a4, 0xd6d0c4, 0x9f988b, 0xbcae96], rng()), glass: 0x3a4248, lit: 0.45, seed: rng() * 100 });
    placed.push({ x, z, r: rad });
    n++;
  }
}

/**
 * Fill the street blocks of a district with mid-rise buildings (5–20
 * storeys, a few taller), built out to the block edges the way downtown
 * Toronto is, leaving the landmark footprints in `placed` alone.
 */
export function fillBlocks(set: BoxInstances, rng: () => number, rect: { x0: number; z0: number; x1: number; z1: number }, avoid: (x: number, z: number, r: number) => boolean, placed: Array<{ x: number; z: number; r: number }>, opt: { hMin: number; hMax: number; tallP: number }): void {
  const g = FAR_GRID;
  const sx0 = Math.ceil(rect.x0 / g.dx) * g.dx;
  const ez0 = Math.ceil((rect.z0 - g.z0) / g.dz) * g.dz + g.z0;
  for (let sx = sx0; sx < rect.x1; sx += g.dx) {
    for (let ez = ez0; ez < rect.z1; ez += g.dz) {
      // block interior between streets (half ROW ~10 m)
      const bx0 = sx + 10;
      const bx1 = sx + g.dx - 10;
      const bz0 = ez + 10;
      const bz1 = ez + g.dz - 10;
      const nx = 2;
      const nz = 3;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          if (rng() < 0.08) continue; // surface parking / plaza
          const lw = (bx1 - bx0) / nx;
          const ld = (bz1 - bz0) / nz;
          const x = bx0 + lw * (i + 0.5);
          const z = bz0 + ld * (j + 0.5);
          const rad = Math.hypot(lw, ld) / 2;
          if (avoid(x, z, rad * 0.6)) continue;
          if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + rad * 0.5)) continue;
          const tall = rng() < opt.tallP;
          const h = tall ? 70 + rng() * 60 : opt.hMin + Math.pow(rng(), 1.5) * (opt.hMax - opt.hMin);
          const r = rng();
          const style = r < 0.35 ? FacadeStyle.Office : r < 0.7 ? FacadeStyle.Punched : r < 0.85 ? FacadeStyle.Condo : FacadeStyle.Shopfront;
          const wall = style === FacadeStyle.Office ? pick([0x7a8890, 0x5a6268, 0x9aa2a8, 0x6d6a64], rng()) : style === FacadeStyle.Condo ? pick(CONDO_SLAB, rng()) : pick([0x8f4535, 0xb7ada0, 0xcbb483, 0x9a958c, 0x7a3a2e, 0xa8a49c], rng());
          set.add({
            x,
            z,
            w: lw - 1 - rng() * 4,
            d: ld - 1 - rng() * 4,
            h,
            style,
            floorH: style === FacadeStyle.Office ? 3.9 : style === FacadeStyle.Condo ? 3.0 : 3.8,
            bayW: style === FacadeStyle.Punched ? 2.8 : 3.0,
            wall,
            glass: style === FacadeStyle.Condo ? pick(CONDO_GLASS, rng()) : pick(OFFICE_GLASS, rng()),
            lit: 0.3 + rng() * 0.25,
            seed: rng() * 100,
          });
          if (h > 30) set.add({ x, z, y: h, w: (lw - 6) * 0.45, d: (ld - 6) * 0.45, h: 4 + rng() * 3, style: FacadeStyle.Louvre, floorH: 3, bayW: 3, wall: 0x7a7d80, glass: 0x444444, lit: 0, seed: rng() * 100 });
        }
      }
    }
  }
}
