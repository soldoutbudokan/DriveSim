/**
 * One draw call per material for the static city.
 *
 * The world is built in tiles so that whatever is off screen can be culled.
 * Drawn one by one, those tiles were several hundred calls a frame, and the
 * cost of a call in a browser (validation and state changes in the graphics
 * process) dwarfs the cost of its triangles. Here every tile with the same
 * material goes into one buffer. Each pass still culls tile by tile, against
 * its own camera, and submits the survivors together with WEBGL_multi_draw.
 */

import * as THREE from 'three';
import { takeLod } from './lodDraw';

interface Tile {
  first: number;
  count: number;
  /** Index count within the distance budget (lodDraw.ts). */
  shown: number;
  sphere: THREE.Sphere;
}

interface MultiDraw {
  multiDrawElementsWEBGL(mode: number, counts: Int32Array, co: number, type: number, offsets: Int32Array, oo: number, n: number): void;
}

const frustum = new THREE.Frustum();
const PV = new THREE.Matrix4();
const noop = THREE.Object3D.prototype.onBeforeRender;

class TileSet extends THREE.Mesh {
  readonly tiles: Tile[];
  private readonly starts: Int32Array;
  private readonly counts: Int32Array;
  private rest = 0;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, tiles: Tile[]) {
    super(geo, mat);
    this.tiles = tiles;
    this.starts = new Int32Array(tiles.length);
    this.counts = new Int32Array(tiles.length);
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
    this.onBeforeRender = (_r, _s, cam) => this.cull(cam);
    this.onAfterRender = (r) => this.drawRest(r);
    const shadow = this as unknown as {
      onBeforeShadow: (r: THREE.WebGLRenderer, o: THREE.Object3D, cam: THREE.Camera, shadowCam: THREE.Camera) => void;
      onAfterShadow: (r: THREE.WebGLRenderer) => void;
    };
    shadow.onBeforeShadow = (_r, _o, _c, shadowCam) => this.cull(shadowCam);
    shadow.onAfterShadow = (r) => this.drawRest(r);
  }

  /** Tiles in view: the first goes through the renderer's own draw, the rest follow it. */
  private cull(cam: THREE.Camera): void {
    PV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(PV, cam.coordinateSystem);
    let n = 0;
    let first = 0;
    let count = 0;
    for (const t of this.tiles) {
      if (!t.shown || !frustum.intersectsSphere(t.sphere)) continue;
      if (!count) {
        first = t.first;
        count = t.shown;
        continue;
      }
      // neighbours in the buffer that are both whole join up
      if (n === 0 && first + count === t.first) {
        count += t.shown;
        continue;
      }
      if (n && this.starts[n - 1] / 4 + this.counts[n - 1] === t.first) {
        this.counts[n - 1] += t.shown;
        continue;
      }
      this.starts[n] = t.first * 4;
      this.counts[n++] = t.shown;
    }
    this.geometry.setDrawRange(first, count);
    this.rest = n;
  }

  /** The program, buffers and state of the draw just made are still bound. */
  private drawRest(r: THREE.WebGLRenderer): void {
    if (!this.rest) return;
    const gl = r.getContext();
    const ext = r.extensions.get('WEBGL_multi_draw') as MultiDraw | null;
    if (ext) ext.multiDrawElementsWEBGL(gl.TRIANGLES, this.counts, 0, gl.UNSIGNED_INT, this.starts, 0, this.rest);
    else for (let i = 0; i < this.rest; i++) gl.drawElements(gl.TRIANGLES, this.counts[i], gl.UNSIGNED_INT, this.starts[i]);
  }
}

function eligible(o: THREE.Object3D): o is THREE.Mesh<THREE.BufferGeometry, THREE.Material> {
  const m = o as THREE.Mesh;
  if (!m.isMesh || m.children.length || Array.isArray(m.material) || m.userData.dynamic || !m.geometry.index) return false;
  const k = m as unknown as { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean };
  if (k.isInstancedMesh || k.isSkinnedMesh || k.isBatchedMesh || m instanceof TileSet) return false;
  if (m.onBeforeRender !== noop || m.geometry.groups.length || Object.keys(m.geometry.morphAttributes).length) return false;
  // these are drawn in two passes, back faces first
  const mat = m.material;
  return !(mat.transparent && mat.side === THREE.DoubleSide && !mat.forceSinglePass) && !(mat as THREE.MeshBasicMaterial).wireframe;
}

/** Attribute names, sizes and types: only equal layouts can share a buffer. */
const layout = (g: THREE.BufferGeometry): string =>
  Object.keys(g.attributes)
    .sort()
    .map((n) => {
      const a = g.attributes[n] as THREE.BufferAttribute;
      return `${n}${a.itemSize}${a.array.constructor.name}${a.normalized}`;
    })
    .join();

function fuseGroup(meshes: Array<THREE.Mesh<THREE.BufferGeometry, THREE.Material>>, parent: THREE.Object3D): void {
  let nv = 0;
  let ni = 0;
  for (const m of meshes) {
    nv += m.geometry.getAttribute('position').count;
    ni += m.geometry.index!.count;
  }
  const g0 = meshes[0].geometry;
  const geo = new THREE.BufferGeometry();
  for (const name of Object.keys(g0.attributes)) {
    const a0 = g0.attributes[name] as THREE.BufferAttribute;
    const arr = new (a0.array.constructor as new (n: number) => Float32Array)(nv * a0.itemSize);
    let o = 0;
    for (const m of meshes) {
      const a = (m.geometry.attributes[name] as THREE.BufferAttribute).array;
      arr.set(a as Float32Array, o);
      o += a.length;
    }
    geo.setAttribute(name, new THREE.BufferAttribute(arr, a0.itemSize, a0.normalized));
  }
  const idx = new Uint32Array(ni);
  const tiles: Tile[] = [];
  let v = 0;
  let at = 0;
  for (const m of meshes) {
    const g = m.geometry;
    const src = g.index!.array;
    for (let i = 0; i < src.length; i++) idx[at + i] = src[i] + v;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const t: Tile = { first: at, count: src.length, shown: src.length, sphere: g.boundingSphere!.clone() };
    takeLod(m, (n) => (t.shown = n));
    tiles.push(t);
    at += src.length;
    v += g.getAttribute('position').count;
  }
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingBox = new THREE.Box3();
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    geo.boundingBox.union(m.geometry.boundingBox!);
  }
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
  const m0 = meshes[0];
  const set = new TileSet(geo, m0.material, tiles);
  set.name = m0.name.replace(/:?-?\d+,-?\d+$/, '');
  set.castShadow = m0.castShadow;
  set.receiveShadow = m0.receiveShadow;
  set.renderOrder = m0.renderOrder;
  set.layers.mask = m0.layers.mask;
  set.customDepthMaterial = m0.customDepthMaterial;
  // the far cascade leaves out small hardware (sunShadows.ts): decide it here, per set
  if (set.name.includes('kit')) set.userData.cascades = 0b011;
  else set.userData.cascades = 0b111;
  set.userData.unbounded = true;
  for (const m of meshes) {
    m.removeFromParent();
    m.geometry.dispose();
  }
  parent.add(set);
}

/** Fuse the static tiles under `root` (all of them at the origin, none ever moved or hidden). */
export function fuseTiles(root: THREE.Object3D, skip: readonly THREE.Object3D[] = []): void {
  root.updateMatrixWorld(true);
  const id = new THREE.Matrix4();
  const groups = new Map<string, Array<THREE.Mesh<THREE.BufferGeometry, THREE.Material>>>();
  const visit = (o: THREE.Object3D): void => {
    if (skip.includes(o) || !o.visible) return;
    if (eligible(o) && o.matrixWorld.equals(id)) {
      const depth = o.customDepthMaterial?.uuid ?? '';
      const key = [o.material.uuid, depth, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, o.name.includes('kit'), layout(o.geometry)].join('|');
      const l = groups.get(key);
      if (l) l.push(o);
      else groups.set(key, [o]);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  for (const l of groups.values()) if (l.length > 1) fuseGroup(l, root);
}

/** Static subtrees need no matrix work after they are placed. */
export function freeze(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.updateMatrixWorld = () => {};
}
