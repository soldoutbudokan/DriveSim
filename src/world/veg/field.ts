/**
 * TreeField: every tree in the world as instances of a few dozen generated
 * variants (species × size class × 3 seeds), drawn as InstancedMeshes per
 * variant and LOD with per-instance rotation, scale, lean, tint, autumn
 * amount and foliage density so no two street trees look cloned.
 *
 * LOD selection runs on the CPU in `update(camera)` — the renderer calls it
 * (THREE.LOD contract) during scene projection, before any buffers upload,
 * so instance sets, counts and shadow pass stay consistent within a frame.
 * Re-selection only happens after the camera has moved a few metres; the
 * shader-side morph bands are wider than that step so swaps never pop.
 */

import { sceneClock } from '../../core/clock';
import * as THREE from 'three';
import { LOD_KEEP, type TreeGeometry } from './treeMesh';
import { LOD_BANDS, speciesMaterials, vegUniforms } from './foliage';
import type { SpeciesId } from './species';
import { variantPool } from './variant';
import { SHADOW_LAYER } from '../../render/sunShadows';

export interface TreeInstance {
  x: number;
  y: number;
  z: number;
  rotY: number;
  /** Uniform scale relative to the variant's native size. */
  scale: number;
  /** Lean: tilt (rad) toward azimuth leanDir. */
  lean: number;
  leanDir: number;
  /** -1..1 tint / brightness shift. */
  tint: number;
  autumn: number;
  density: number;
  seed: number;
}

interface LodMeshes {
  bark: THREE.InstancedMesh;
  leaves: THREE.InstancedMesh;
  tree: THREE.InstancedBufferAttribute;
}

interface VariantSlot {
  species: SpeciesId;
  sizeClass: number;
  v: number;
  /** Null until the worker delivers it. */
  geo: TreeGeometry | null;
  lods: LodMeshes[];
  /** Shadow-only copies, one per entry of SHADOWS (undefined where the family's first seed holds it). */
  shadow: Array<LodMeshes | undefined>;
  items: TreeInstance[];
  matrices: Float32Array;
  params: Float32Array;
}

/** Generated geometry for one variant (cached across fields; built on this thread). */
export function variantGeometry(species: SpeciesId, sizeClass: number, v: number): TreeGeometry {
  return variantPool.getSync({ species, sizeClass, v });
}

/** Share attribute buffers but give each mesh its own geometry (for its instanced attribute). */
function shallow(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) o.setAttribute(name, g.attributes[name]);
  o.setIndex(g.index);
  o.boundingSphere = g.boundingSphere;
  o.boundingBox = g.boundingBox;
  return o;
}

/**
 * What each shadow cascade draws: a tree's own crown where its shadow is seen
 * up close; further out, seeds of a species and size share one shape.
 */
const SHADOWS = [
  { mask: 0b001, lod: 1, from: 0, to: 58, own: true },
  { mask: 0b010, lod: 2, from: 0, to: 118, own: false },
  { mask: 0b100, lod: 3, from: 40, to: 420, own: false },
];

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const Q2 = new THREE.Quaternion();
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const AX = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

export interface FieldOptions {
  /** Highest LOD used up close (2 = far-only, for backdrop forests). */
  minLod?: number;
  castShadow?: boolean;
  /** Build every variant on the calling thread inside finish() (no pop-in, slower boot). */
  sync?: boolean;
}

interface PendingTree {
  species: SpeciesId;
  sizeClass: number;
  variant: number;
  inst: TreeInstance;
}

/** Whether a disc of ~26 m at distance d and forward distance f touches the view sector. */
function inSector(f: number, d: number, cosHalf: number, half: number): boolean {
  if (f >= d * cosHalf) return true;
  return Math.acos(Math.max(-1, Math.min(1, f / d))) - half < Math.asin(Math.min(1, 26 / d));
}

export class TreeField extends THREE.LOD {
  private slots = new Map<string, VariantSlot>();
  private pending: PendingTree[] = [];
  private last = new THREE.Vector2(1e9, 1e9);
  private readonly minLod: number;
  private readonly castShadows: boolean;
  private readonly sync: boolean;
  /** Forces a re-selection on the next update (new variants arrived). */
  private dirty = false;
  /** First update done (near variants forced). */
  private primed = false;
  /** Variants with a tree this close to the first camera are built synchronously then. */
  static readonly NEAR_SYNC = 140;
  /** The camera whose view the instance order is sorted for. */
  static viewer: THREE.Camera | null = null;
  private lastYaw = 1e9;
  /** Resolves once every variant's meshes exist. */
  ready: Promise<void> = Promise.resolve();
  /** Re-select LODs after the camera moves this far (m). */
  static readonly STEP = 10;

  constructor(opts: FieldOptions = {}) {
    super();
    this.name = 'trees';
    this.minLod = opts.minLod ?? 0;
    this.castShadows = opts.castShadow ?? true;
    this.sync = opts.sync ?? false;
    this.autoUpdate = true;
  }

  /**
   * Register a tree of a given variant (0..2). Rare species/size pairs share
   * fewer variants (a variant costs ~0.1 s to grow): about one per five trees.
   */
  addTree(species: SpeciesId, sizeClass: number, variant: number, inst: TreeInstance): void {
    this.pending.push({ species, sizeClass, variant, inst });
  }

  private assignSlots(): void {
    const counts = new Map<string, number>();
    for (const t of this.pending) {
      const k = `${t.species}:${t.sizeClass}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const t of this.pending) {
      const n = counts.get(`${t.species}:${t.sizeClass}`) ?? 1;
      const v = t.variant % Math.max(1, Math.min(3, Math.ceil(n / 5)));
      const key = `${t.species}:${t.sizeClass}:${v}`;
      let slot = this.slots.get(key);
      if (!slot) {
        slot = { species: t.species, sizeClass: t.sizeClass, v, geo: null, lods: [], shadow: [], items: [], matrices: new Float32Array(0), params: new Float32Array(0) };
        this.slots.set(key, slot);
      }
      slot.items.push(t.inst);
    }
    this.pending.length = 0;
  }

  /** Create the instanced meshes once all trees are registered. */
  /**
   * Freeze the tree list and build. Variants already generated (by an earlier
   * field) appear at once; the rest arrive from the worker pool within a
   * second or so of boot — the most common variants first — unless `sync`.
   */
  finish(): void {
    this.assignSlots();
    const waits: Promise<void>[] = [];
    const order = [...this.slots.values()].sort((a, b) => b.items.length - a.items.length);
    for (const slot of order) {
      this.packInstances(slot);
      const key = { species: slot.species, sizeClass: slot.sizeClass, v: slot.v };
      const geo = this.sync ? variantPool.getSync(key) : variantPool.peek(key);
      if (geo) this.buildMeshes(slot, geo);
      else
        waits.push(
          variantPool.request(key).then((g) => {
            if (slot.geo) return; // already forced by the first update
            this.buildMeshes(slot, g);
            this.dirty = true;
          }),
        );
    }
    this.ready = Promise.all(waits).then(() => undefined);
  }

  private packInstances(slot: VariantSlot): void {
    const n = slot.items.length;
    slot.matrices = new Float32Array(n * 16);
    slot.params = new Float32Array(n * 4);
    slot.items.forEach((t, i) => {
      AX.set(Math.cos(t.leanDir), 0, Math.sin(t.leanDir));
      Q2.setFromAxisAngle(AX, t.lean);
      Q.setFromAxisAngle(Y, t.rotY).premultiply(Q2);
      M.compose(P.set(t.x, t.y, t.z), Q, S.set(t.scale, t.scale, t.scale));
      M.toArray(slot.matrices, i * 16);
      slot.params[i * 4] = t.tint;
      slot.params[i * 4 + 1] = t.autumn;
      slot.params[i * 4 + 2] = t.density;
      slot.params[i * 4 + 3] = t.seed;
    });
  }

  private buildMeshes(slot: VariantSlot, geo: TreeGeometry): void {
    slot.geo = geo;
    const mats = speciesMaterials(slot.species, LOD_KEEP);
    const n = slot.items.length;
    // the farthest level is shared by every seed of a species and size: at
    // 240 m only the crown's outline is left, and rotation hides the repeat
    const last = LOD_KEEP.length - 1;
    for (let lod = 0; lod <= last; lod++) {
      if (lod === last && slot.v > 0 && this.slots.has(`${slot.species}:${slot.sizeClass}:0`)) break;
      const cap = lod === last ? this.familySize(slot) : n;
      slot.lods.push(this.instanced(geo, lod, cap, mats));
    }
    if (!this.castShadows) return;
    slot.shadow = SHADOWS.map(({ mask, lod, own }) => {
      if (!own && !slot.lods[last]) return undefined; // shared, like the last level itself
      const l = this.instanced(geo, lod, own ? n : this.familySize(slot), mats);
      for (const m of [l.bark, l.leaves]) {
        // trunks are lost in the far cascade's texels
        m.castShadow = m === l.leaves || lod < last;
        m.layers.set(SHADOW_LAYER);
        m.userData.cascades = mask;
        m.userData.unbounded = true;
      }
      return l;
    });
  }

  private familySize(slot: VariantSlot): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.species === slot.species && s.sizeClass === slot.sizeClass) n += s.items.length;
    return n;
  }

  private instanced(geo: TreeGeometry, lod: number, n: number, mats: ReturnType<typeof speciesMaterials>): LodMeshes {
    const lg = geo.lods[lod];
    const barkG = shallow(lg.bark);
    const leafG = shallow(lg.leaves);
    const tree = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    barkG.setAttribute('aTree', tree);
    leafG.setAttribute('aTree', tree);
    const bark = new THREE.InstancedMesh(barkG, mats.bark, n);
    const leaves = new THREE.InstancedMesh(leafG, mats.leaves[lod], n);
    leaves.instanceMatrix = bark.instanceMatrix; // both parts stand in the same places
    bark.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bark.customDepthMaterial = mats.barkDepth;
    leaves.customDepthMaterial = mats.leafDepth[lod];
    for (const m of [bark, leaves]) {
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      m.castShadow = false;
      m.receiveShadow = true;
      // the player's camera draws only the trees in front of it; mirrors and
      // reflection captures still get every one
      m.onBeforeRender = (_r, _s, cam) => {
        if (cam === TreeField.viewer) m.count = m.userData.front as number;
      };
      m.onAfterRender = () => {
        m.count = m.userData.all as number;
      };
      m.userData.front = m.userData.all = 0;
      this.add(m);
    }
    return { bark, leaves, tree };
  }

  /** Called by the renderer for every camera before projection (THREE.LOD contract). */
  update(camera: THREE.Camera): void {
    vegUniforms.uVegTime.value = sceneClock.t;
    const cp = camera.getWorldPosition(P);
    vegUniforms.uVegLodRef.value.copy(cp);
    if (!this.primed) {
      // never let the trees around the player pop in: build those now
      this.primed = true;
      this.forceNear(cp.x, cp.z, TreeField.NEAR_SYNC);
    }
    const main = camera === TreeField.viewer;
    const e = camera.matrixWorld.elements;
    const yaw = main ? Math.atan2(-e[8], -e[10]) : this.lastYaw;
    let turn = Math.abs(yaw - this.lastYaw) % (Math.PI * 2);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    const moved = Math.hypot(cp.x - this.last.x, cp.z - this.last.y) >= TreeField.STEP;
    if (!this.dirty && !moved && turn < 0.14) return;
    this.dirty = false;
    this.last.set(cp.x, cp.z);
    this.lastYaw = yaw;
    const cam = camera as THREE.PerspectiveCamera;
    const half = main && cam.isPerspectiveCamera ? Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect) : Math.PI;
    // looking up or down widens the ground sector seen; past 35 degrees take everything
    const steep = Math.abs(e[9]) > 0.57;
    this.select(cp.x, cp.z, yaw, steep ? Math.PI : half + 0.14);
  }

  /** Build (on this thread) every still-missing variant with a tree within r of (x, z). */
  forceNear(x: number, z: number, r: number): void {
    for (const slot of this.slots.values()) {
      if (slot.geo) continue;
      if (!slot.items.some((t) => Math.hypot(t.x - x, t.z - z) < r)) continue;
      this.buildMeshes(slot, variantPool.getSync({ species: slot.species, sizeClass: slot.sizeClass, v: slot.v }));
      this.dirty = true;
    }
  }

  /** Force LOD selection around a point (e.g. right after a teleport). */
  select(cx: number, cz: number, yaw = 0, half = Math.PI): void {
    const d0 = LOD_BANDS[0][1] + TreeField.STEP * 1.3;
    const d1 = LOD_BANDS[1][1] + TreeField.STEP * 1.3;
    const d2 = LOD_BANDS[2][1] + TreeField.STEP * 1.3;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const cosHalf = Math.cos(Math.min(half, Math.PI));
    const last = LOD_KEEP.length - 1;
    const touched = new Set<LodMeshes>();
    const begin = (l: LodMeshes): void => {
      l.bark.userData.all = l.bark.userData.front = 0;
      touched.add(l);
    };
    for (const slot of this.slots.values()) {
      slot.lods.forEach(begin);
      for (const l of slot.shadow) if (l) begin(l);
    }
    const put = (l: LodMeshes, slot: VariantSlot, i: number, front: boolean): void => {
      const u = l.bark.userData;
      const k = u.all as number;
      if (k >= l.tree.count) return;
      u.all = k + 1;
      if (front) u.front = k + 1;
      (l.bark.instanceMatrix.array as Float32Array).set(slot.matrices.subarray(i * 16, i * 16 + 16), k * 16);
      (l.tree.array as Float32Array).set(slot.params.subarray(i * 4, i * 4 + 4), k * 4);
    };
    // trees in view first, then the rest
    for (let pass = 0; pass < 2; pass++) {
      for (const slot of this.slots.values()) {
        if (!slot.lods.length) continue;
        const farOwner = slot.lods[last] ? slot : (this.slots.get(`${slot.species}:${slot.sizeClass}:0`) ?? slot);
        for (let i = 0; i < slot.items.length; i++) {
          const t = slot.items[i];
          const dx = t.x - cx;
          const dz = t.z - cz;
          const d = Math.hypot(dx, dz);
          // crowns and their drift up to the next re-sort: 26 m of slack
          const front = d < 34 || half >= Math.PI || inSector(dx * fx + dz * fz, d, cosHalf, half);
          if (front !== (pass === 0)) continue;
          let lod = d < d0 ? 0 : d < d1 ? 1 : d < d2 ? 2 : last;
          if (lod < this.minLod) lod = this.minLod;
          const l = lod === last ? farOwner.lods[last] : slot.lods[lod];
          if (l) put(l, slot, i, front);
          for (let k = 0; k < SHADOWS.length; k++) {
            const w = SHADOWS[k];
            if (d < w.from || d > w.to) continue;
            const c = (w.own ? slot : farOwner).shadow[k];
            if (c) put(c, slot, i, front);
          }
        }
      }
    }
    for (const l of touched) {
      const { all, front } = l.bark.userData as { all: number; front: number };
      for (const m of [l.bark, l.leaves]) {
        m.count = all;
        m.userData.all = all;
        m.userData.front = front;
        m.visible = all > 0;
      }
      for (const a of [l.bark.instanceMatrix, l.tree]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, all * a.itemSize);
        a.needsUpdate = all > 0;
      }
    }
  }

  /** Tree count, variants, and triangles drawn per LOD at the last selection. */
  stats(): { trees: number; variants: number; tris: number; perLod: number[] } {
    const perLod = LOD_KEEP.map(() => 0);
    let trees = 0;
    for (const slot of this.slots.values()) {
      trees += slot.items.length;
      const geo = slot.geo;
      if (geo) slot.lods.forEach((l, lod) => (perLod[lod] += l.leaves.count * geo.lods[lod].tris));
    }
    return { trees, variants: this.slots.size, tris: perLod.reduce((a, b) => a + b, 0), perLod };
  }
}
