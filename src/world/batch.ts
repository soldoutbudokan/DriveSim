/**
 * Geometry batching for static world dressing: collect transformed
 * geometries per material key and nearby cell, so off-screen parts of the
 * district can be culled without drawing each small object separately.
 * Also provides metre-scaled box UVs so tiled surface textures keep
 * a constant real-world size across every building.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lodSteps, partReach, registerLod } from '../render/lodDraw';
import { kitColumn, kitEligible, kitMaterial } from './kit';

const M = new THREE.Matrix4();
const NM = new THREE.Matrix3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
// Cell size for the static batches. Measured at 1600x900 on the district:
// 160 m cells cost ~80% more draw calls than one mesh per material for
// 10-25% fewer triangles; 400 m keeps most of the triangle (and shadow-pass)
// saving for 10-20% more calls.
const CELL_SIZE = 400;
/** Cells of the shared-material chunks: one draw each, so they can be small. */
const KIT_CELL = 180;
/**
 * A transformed copy of `geo`: new positions and normals, everything else
 * shared. Thousands of parts are placed at boot, and a full clone of each
 * was a third of the loading time.
 */
export function placed(geo: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
  if (geo.groups.length > 1 && geo.index === null) return geo.clone().applyMatrix4(m);
  const out = new THREE.BufferGeometry();
  out.index = geo.index;
  const e = m.elements;
  for (const name in geo.attributes) {
    const a = geo.attributes[name] as THREE.BufferAttribute;
    if (name === 'position' && !a.normalized && a.array instanceof Float32Array && a.itemSize === 3) {
      const src = a.array;
      const dst = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += 3) {
        const x = src[i];
        const y = src[i + 1];
        const z = src[i + 2];
        dst[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
        dst[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        dst[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      out.setAttribute(name, new THREE.BufferAttribute(dst, 3));
    } else if (name === 'normal') out.setAttribute(name, a.clone().applyNormalMatrix(NM.getNormalMatrix(m)));
    else if (name === 'position' || name === 'tangent') return geo.clone().applyMatrix4(m);
    else out.setAttribute(name, a);
  }
  return out;
}



export class GeoBatch {
  private lists = new Map<string, THREE.BufferGeometry[]>();

  add(key: string, geo: THREE.BufferGeometry, x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0): void {
    M.compose(V.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz));
    const g = placed(geo, M);
    let arr = this.lists.get(key);
    if (!arr) {
      arr = [];
      this.lists.set(key, arr);
    }
    arr.push(g);
  }

  /** Add with an explicit matrix. */
  addM(key: string, geo: THREE.BufferGeometry, m: THREE.Matrix4): void {
    const g = placed(geo, m);
    let arr = this.lists.get(key);
    if (!arr) {
      arr = [];
      this.lists.set(key, arr);
    }
    arr.push(g);
  }

  count(key: string): number {
    return this.lists.get(key)?.length ?? 0;
  }

  /** Merge every key into one geometry (no meshes), e.g. for instancing. */
  merged(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [key, arr] of this.lists) {
      const m = mergeGeometries(arr.map(normalizeAttrs), false);
      if (m) out.set(key, m);
    }
    this.lists.clear();
    return out;
  }

  /**
   * Merge everything into per-cell chunks. Plain opaque materials share the
   * palette material (kit.ts) and fine cells; textured, transparent and
   * custom ones keep their own. Parts are ordered so distant chunks shed
   * their small pieces (lodDraw.ts).
   */
  build(materials: Map<string, THREE.Material>, group: THREE.Object3D, opts: { shadows?: boolean; receive?: boolean; kit?: boolean; flatCast?: boolean } = {}): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const cast = opts.shadows ?? true;
    const kit = new Map<string, Part[]>();
    const finish = (name: string, parts: Part[], mat: THREE.Material, isKit: boolean): void => {
      parts.sort((a, b) => b.reach - a.reach);
      const g = mergeParts(parts, isKit);
      const mesh = new THREE.Mesh(g, mat);
      // plates, glass and pit fills lie on something that already casts
      mesh.castShadow = cast && (isKit || opts.flatCast === true);
      mesh.receiveShadow = opts.receive ?? true;
      mesh.name = name;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      const s = lodSteps(parts.map((q) => ({ reach: q.reach, n: q.n })));
      registerLod(mesh, s.reach, s.count);
      out.push(mesh);
    };
    for (const [key, arr] of this.lists) {
      const mat = materials.get(key);
      if (!mat) {
        console.warn(`GeoBatch: no material for key "${key}" (${arr.length} geometries)`);
        continue;
      }
      const isKit = (cast || opts.kit) && kitEligible(mat);
      const size = isKit ? KIT_CELL : CELL_SIZE;
      const col = isKit ? kitColumn(mat) : 0;
      const map = (mat as THREE.MeshStandardMaterial).map;
      const cells = isKit ? kit : new Map<string, Part[]>();
      for (const geo of arr) {
        if (isKit && map && (map.repeat.x !== 1 || map.repeat.y !== 1 || map.offset.x || map.offset.y)) {
          // placed copies share their source's coordinates: take a private set first
          const uv = (geo.getAttribute('uv') as THREE.BufferAttribute | undefined)?.clone();
          if (uv) geo.setAttribute('uv', uv);
          if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * map.repeat.x + map.offset.x, uv.getY(i) * map.repeat.y + map.offset.y);
        }
        geo.computeBoundingBox();
        const bb = geo.boundingBox!;
        bb.getCenter(V);
        const cell = `${Math.floor(V.x / size)},${Math.floor(V.z / size)}`;
        let local = cells.get(cell);
        if (!local) cells.set(cell, (local = []));
        const n = geo.index ? geo.index.count : geo.getAttribute('position').count;
        local.push({ geo, col, n, reach: partReach(bb.getSize(S).length(), n / 3) });
      }
      if (!isKit) for (const [cell, local] of cells) finish(`${key}:${cell}`, local, mat, false);
    }
    for (const [cell, local] of kit) finish(`kit:${cell}`, local, kitMaterial(), true);
    this.lists.clear();
    return out;
  }
}

/**
 * Fold the plain static meshes scattered under `root` into shared-material
 * chunks. Meshes that move, are instanced or need their own shader stay.
 */
export function kitify(root: THREE.Object3D, name: string): void {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const sets = [new GeoBatch(), new GeoBatch()];
  const mats = new Map<string, THREE.Material>();
  const gone: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.children.length || !m.visible || Array.isArray(m.material) || m.userData.dynamic) return;
    if (!kitEligible(m.material) || m.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || m.name.startsWith('kit:')) return;
    const g = m.geometry;
    if (Object.keys(g.attributes).some((k) => k !== 'position' && k !== 'normal' && k !== 'uv') || g.drawRange.count !== Infinity) return;
    mats.set(m.material.uuid, m.material);
    sets[m.castShadow ? 1 : 0].addM(m.material.uuid, g, new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    gone.push(m);
  });
  for (const m of gone) m.removeFromParent();
  sets.forEach((b, i) => {
    for (const m of b.build(mats, root, { shadows: i === 1, kit: true })) m.name = `${name}-${m.name}`;
  });
}

interface Part {
  geo: THREE.BufferGeometry;
  col: number;
  /** Index count. */
  n: number;
  reach: number;
}

/** Concatenate parts into one compact indexed geometry. */
function mergeParts(parts: Part[], kit: boolean): THREE.BufferGeometry {
  let nv = 0;
  let ni = 0;
  for (const p of parts) {
    if (!p.geo.getAttribute('normal')) p.geo.computeVertexNormals();
    nv += p.geo.getAttribute('position').count;
    ni += p.n;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Int8Array(nv * 4);
  const uv = new Float32Array(nv * 2);
  const mat = kit ? new Uint8Array(nv * 4) : null;
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0;
  let i = 0;
  for (const p of parts) {
    const gp = p.geo.getAttribute('position');
    const gn = p.geo.getAttribute('normal');
    const gu = p.geo.getAttribute('uv');
    const c = gp.count;
    for (let k = 0; k < c; k++) {
      const o = v + k;
      pos[o * 3] = gp.getX(k);
      pos[o * 3 + 1] = gp.getY(k);
      pos[o * 3 + 2] = gp.getZ(k);
      nor[o * 4] = Math.round(gn.getX(k) * 127);
      nor[o * 4 + 1] = Math.round(gn.getY(k) * 127);
      nor[o * 4 + 2] = Math.round(gn.getZ(k) * 127);
      if (gu) {
        uv[o * 2] = gu.getX(k);
        uv[o * 2 + 1] = gu.getY(k);
      }
      if (mat) mat[o * 4] = p.col;
    }
    const gi = p.geo.index;
    if (gi) for (let k = 0; k < gi.count; k++) idx[i++] = v + gi.getX(k);
    else for (let k = 0; k < c; k++) idx[i++] = v + k;
    v += c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (mat) g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Non-indexed with exactly position/normal/uv so merges never fail. */
export function normalizeAttrs(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const gg = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(gg.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') gg.deleteAttribute(name);
  }
  if (!gg.getAttribute('normal')) gg.computeVertexNormals();
  if (!gg.getAttribute('uv')) {
    gg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(gg.getAttribute('position').count * 2), 2));
  }
  return gg;
}

/**
 * Box whose UVs are in metres (1 UV unit = 1 m) per face, so a facade
 * texture tiles at true scale regardless of the box size. `v0` offsets the
 * vertical UV origin (stack boxes so floors line up).
 */
export function metreBox(w: number, h: number, d: number, v0 = 0, u0 = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = n.getX(i);
    const ny = n.getY(i);
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (Math.abs(ny) > 0.5) uv.setXY(i, u * w, v * d);
    else if (Math.abs(nx) > 0.5) uv.setXY(i, u * d + u0, v * h + v0);
    else uv.setXY(i, u * w + u0, v * h + v0);
  }
  return g;
}

/** Only the four vertical faces of a box (metre UVs), for facades. */
export function wallBox(w: number, h: number, d: number, v0 = 0): THREE.BufferGeometry {
  const g = metreBox(w, h, d, v0);
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z with 6 vertices (2 tris) each after toNonIndexed
  const ng = g.toNonIndexed();
  const pos = ng.getAttribute('position') as THREE.BufferAttribute;
  const nor = ng.getAttribute('normal') as THREE.BufferAttribute;
  const uv = ng.getAttribute('uv') as THREE.BufferAttribute;
  const keepP: number[] = [];
  const keepN: number[] = [];
  const keepU: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    if (Math.abs(nor.getY(i)) > 0.5) continue;
    for (let k = 0; k < 3; k++) {
      keepP.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      keepN.push(nor.getX(i + k), nor.getY(i + k), nor.getZ(i + k));
      keepU.push(uv.getX(i + k), uv.getY(i + k));
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(keepP, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(keepN, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(keepU, 2));
  return out;
}

/** Horizontal quad (metre UVs) at y=0 facing up, centred. */
export function slab(w: number, d: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, d);
  g.rotateX(-Math.PI / 2);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
  return g;
}

/**
 * Gable roof prism: ridge along z, width w (x), length d (z), rise h.
 * Includes the two sloped faces (metre UVs) and the two gable triangles.
 */
export function gableRoof(w: number, d: number, h: number, overhangX = 0.35, overhangZ = 0.35): { slopes: THREE.BufferGeometry; gables: THREE.BufferGeometry } {
  const hw = w / 2 + overhangX;
  const hd = d / 2 + overhangZ;
  const slopeLen = Math.hypot(hw, h);
  const p: number[] = [];
  const u: number[] = [];
  const quad = (a: number[], b: number[], c: number[], dd: number[], ua: number[], ub: number[], uc: number[], ud: number[]): void => {
    p.push(...a, ...b, ...c, ...a, ...c, ...dd);
    u.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
  };
  // right slope (+x side), facing +x/+y
  quad([0, h, -hd], [0, h, hd], [hw, 0, hd], [hw, 0, -hd], [0, 0], [d + 2 * overhangZ, 0], [d + 2 * overhangZ, slopeLen], [0, slopeLen]);
  // left slope
  quad([0, h, hd], [0, h, -hd], [-hw, 0, -hd], [-hw, 0, hd], [0, 0], [d + 2 * overhangZ, 0], [d + 2 * overhangZ, slopeLen], [0, slopeLen]);
  const slopes = new THREE.BufferGeometry();
  slopes.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  slopes.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  slopes.computeVertexNormals();
  // gable triangles (at ±d/2, no overhang), facing outward
  const gp: number[] = [];
  const gu: number[] = [];
  const tri = (a: number[], b: number[], c: number[]): void => {
    gp.push(...a, ...b, ...c);
    gu.push(a[0] + w / 2, a[1], b[0] + w / 2, b[1], c[0] + w / 2, c[1]);
  };
  tri([-w / 2, 0, d / 2], [w / 2, 0, d / 2], [0, h, d / 2]);
  tri([w / 2, 0, -d / 2], [-w / 2, 0, -d / 2], [0, h, -d / 2]);
  const gables = new THREE.BufferGeometry();
  gables.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  gables.setAttribute('uv', new THREE.Float32BufferAttribute(gu, 2));
  gables.computeVertexNormals();
  return { slopes, gables };
}

/**
 * Sloped roof plane for bays and porches: width w along x, high edge (y=h)
 * at z=0 against the wall, low edge (y=0) at z=run. Faces up.
 */
export function shedRoof(w: number, run: number, h: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const p = [-w / 2, h, 0, w / 2, h, 0, w / 2, 0, run, -w / 2, h, 0, w / 2, 0, run, -w / 2, 0, run];
  const L = Math.hypot(run, h);
  const u = [0, 0, w, 0, w, L, 0, 0, w, L, 0, L];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.computeVertexNormals();
  return g;
}
