/**
 * TreeField: every tree in the world as a few dozen generated variants
 * (species × size class × 3 seeds) with per-tree rotation, scale, lean, tint,
 * autumn amount and foliage density so no two street trees look cloned.
 *
 * Trees inside ~250 m are multi-draw batches: the geometry of all variants
 * and levels sits in shared buffers and one call draws every crown, whatever
 * its species, level or seed. (One instanced mesh per variant and level cost
 * 500 draw calls a frame, more than the rest of the street together.) Past
 * that the last level is one instanced mesh per species.
 *
 * LOD selection runs on the CPU in `update(camera)` — the renderer calls it
 * (THREE.LOD contract) during scene projection, before any buffers upload,
 * so draw lists and shadow pass stay consistent within a frame.
 * Re-selection only happens after the camera has moved a few metres; the
 * shader-side morph bands are wider than that step so swaps never pop.
 */

import { sceneClock } from '../../core/clock';
import * as THREE from 'three';
import { LOD_KEEP, type TreeGeometry } from './treeMesh';
import { batchMaterials, LOD_BANDS, SPECIES_IDS, speciesMaterials, vegUniforms, type BarkKind } from './foliage';
import { SIZE_CLASSES, SPECIES, type SpeciesId } from './species';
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

/** The level drawn instanced; everything finer is batched. */
const FAR = LOD_KEEP.length - 1;

/** First index and index count of one part at one level. */
type Range = [number, number];

interface Slot {
  species: SpeciesId;
  sp: number;
  sizeClass: number;
  v: number;
  items: TreeInstance[];
  /** Index of the first item in the field's matrix texture. */
  base: number;
  page: Page | null;
  /** Per batched level: index ranges in the page's buffers. */
  leaves: Range[];
  bark: Range[];
  requested: TreeGeometry | null;
}

/**
 * A mesh the renderer draws with one multi-draw call per frame, through its
 * BatchedMesh path but with the draw list written by TreeField.select().
 */
class TreeBatch extends THREE.Mesh {
  readonly isBatchedMesh = true;
  readonly _matricesTexture: THREE.DataTexture;
  readonly _indirectTexture: THREE.DataTexture;
  readonly _colorsTexture = null;
  readonly colorTexture = null;
  readonly _multiDrawStarts: Int32Array;
  readonly _multiDrawCounts: Int32Array;
  _multiDrawCount = 0;
  private readonly ids: Uint32Array;
  all = 0;
  /** Draws in front of the player's camera come first. */
  front = 0;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, matrices: THREE.DataTexture, cap: number) {
    super(geo, mat);
    this._matricesTexture = matrices;
    const size = Math.max(4, Math.ceil(Math.sqrt(cap)));
    this.ids = new Uint32Array(size * size);
    this._indirectTexture = new THREE.DataTexture(this.ids, size, size, THREE.RedIntegerFormat, THREE.UnsignedIntType);
    this._multiDrawStarts = new Int32Array(cap);
    this._multiDrawCounts = new Int32Array(cap);
    this.frustumCulled = false;
    this.receiveShadow = true;
    // the player's camera draws only the trees in front of it; mirrors and
    // reflection captures still get every one
    this.onBeforeRender = (_r, _s, cam) => {
      this._multiDrawCount = cam === TreeField.viewer ? this.front : this.all;
    };
    this.onAfterRender = () => {
      this._multiDrawCount = this.all;
    };
  }

  begin(): void {
    this.all = this.front = 0;
  }
  put(r: Range, id: number, front: boolean): void {
    const k = this.all;
    if (k >= this._multiDrawStarts.length || r[1] === 0) return;
    this._multiDrawStarts[k] = r[0] * 4; // byte offset into 32-bit indices
    this._multiDrawCounts[k] = r[1];
    this.ids[k] = id;
    this.all = k + 1;
    if (front) this.front = k + 1;
  }
  end(): void {
    this._multiDrawCount = this.all;
    this.visible = this.all > 0;
    if (this.all) this._indirectTexture.needsUpdate = true;
  }
}

/** Variants that arrived together, in one pair of buffers. */
interface Page {
  leaves: TreeBatch;
  bark: Map<BarkKind, TreeBatch>;
  /** Shadow-only lists, one per entry of SHADOWS that is batched. */
  shadow: Array<{ leaves: TreeBatch; bark: TreeBatch }>;
}

/** Everything past the batched levels: one instanced mesh pair per species. */
interface FarSet {
  slot: Slot;
  bark: THREE.InstancedMesh | null;
  leaves: THREE.InstancedMesh | null;
  shadow: THREE.InstancedMesh | null;
  cap: number;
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

/** Concatenate geometries (same attributes) and report each one's index range. */
function pack(parts: THREE.BufferGeometry[]): { geo: THREE.BufferGeometry; ranges: Range[] } {
  const geo = new THREE.BufferGeometry();
  let verts = 0;
  let count = 0;
  for (const p of parts) {
    verts += p.getAttribute('position').count;
    count += p.index!.count;
  }
  for (const name of Object.keys(parts[0].attributes)) {
    const a0 = parts[0].getAttribute(name) as THREE.BufferAttribute;
    // normals keep 8 bits: a quarter of the memory, and crowns are soft anyway
    const small = name === 'normal';
    const size = small ? 4 : a0.itemSize;
    const arr = small ? new Int8Array(verts * 4) : a0.array instanceof Uint8Array ? new Uint8Array(verts * size) : new Float32Array(verts * size);
    let o = 0;
    for (const p of parts) {
      const a = p.getAttribute(name) as THREE.BufferAttribute;
      if (small) for (let i = 0; i < a.count; i++) for (let k = 0; k < 3; k++) arr[o + i * 4 + k] = Math.round((a.array[i * 3 + k] as number) * 127);
      else arr.set(a.array as Float32Array, o);
      o += a.count * size;
    }
    geo.setAttribute(name, new THREE.BufferAttribute(arr, size, small || a0.normalized));
  }
  const idx = new Uint32Array(count);
  const ranges: Range[] = [];
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const src = p.index!.array;
    for (let i = 0; i < src.length; i++) idx[io + i] = src[i] + vo;
    ranges.push([io, src.length]);
    io += src.length;
    vo += p.getAttribute('position').count;
  }
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return { geo, ranges };
}

/** What each shadow cascade draws: finer crowns where their shadow is seen up close. */
const SHADOWS = [
  { mask: 0b001, lod: 1, from: 0, to: 58 },
  { mask: 0b010, lod: 2, from: 0, to: 118 },
];
const FAR_SHADOW = { mask: 0b100, from: 40, to: 420 };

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
  private slots = new Map<string, Slot>();
  private pending: PendingTree[] = [];
  private pages: Page[] = [];
  private far = new Map<SpeciesId, FarSet>();
  private matrices: THREE.DataTexture | null = null;
  private last = new THREE.Vector2(1e9, 1e9);
  private readonly minLod: number;
  private readonly castShadows: boolean;
  private readonly sync: boolean;
  /** Variants delivered but not yet in a page, and how many are still being grown. */
  private arrived: Slot[] = [];
  private waiting = 0;
  /** Forces a re-selection on the next update (new variants arrived). */
  private dirty = false;
  /** First update done (near variants forced). */
  private primed = false;
  /** Variants with a tree this close to the first camera are built synchronously then. */
  static readonly NEAR_SYNC = 140;
  /** The camera whose view the draw order is sorted for. */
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
        slot = { species: t.species, sp: SPECIES_IDS.indexOf(t.species), sizeClass: t.sizeClass, v, items: [], base: 0, page: null, leaves: [], bark: [], requested: null };
        this.slots.set(key, slot);
      }
      slot.items.push(t.inst);
    }
    this.pending.length = 0;
  }

  /**
   * Freeze the tree list and build. Variants already generated (by an earlier
   * field) appear at once; the rest arrive from the worker pool within a
   * second or so of boot — the most common variants first — unless `sync`.
   */
  finish(): void {
    this.assignSlots();
    this.packMatrices();
    const waits: Promise<void>[] = [];
    const order = [...this.slots.values()].sort((a, b) => b.items.length - a.items.length);
    for (const slot of order) {
      const f = this.far.get(slot.species);
      if (f) f.cap += slot.items.length;
      else this.far.set(slot.species, { slot, bark: null, leaves: null, shadow: null, cap: slot.items.length });
    }
    const now: Slot[] = [];
    // a far-only field needs no more than the one shape per species
    const wanted = this.minLod >= FAR ? [...this.far.values()].map((f) => f.slot) : order;
    for (const slot of wanted) {
      const key = { species: slot.species, sizeClass: slot.sizeClass, v: slot.v };
      const geo = this.sync ? variantPool.getSync(key) : variantPool.peek(key);
      if (geo) {
        slot.requested = geo;
        now.push(slot);
        continue;
      }
      this.waiting++;
      waits.push(
        variantPool.request(key).then((g) => {
          this.waiting--;
          if (!slot.requested) {
            slot.requested = g;
            this.arrived.push(slot);
          }
          // a page per few dozen variants: each page is a few draw calls
          if (this.arrived.length >= Math.max(24, this.waiting) || this.waiting === 0) this.addPage(this.arrived.splice(0));
        }),
      );
    }
    this.addPage(now);
    this.ready = Promise.all(waits).then(() => undefined);
  }

  /** Every tree's transform, with tint, autumn, density and seed in the unused bottom row. */
  private packMatrices(): void {
    let n = 0;
    for (const s of this.slots.values()) {
      s.base = n;
      n += s.items.length;
    }
    const size = Math.max(4, Math.ceil(Math.sqrt(n * 4) / 4) * 4);
    const data = new Float32Array(size * size * 4);
    for (const s of this.slots.values())
      s.items.forEach((t, i) => {
        AX.set(Math.cos(t.leanDir), 0, Math.sin(t.leanDir));
        Q2.setFromAxisAngle(AX, t.lean);
        Q.setFromAxisAngle(Y, t.rotY).premultiply(Q2);
        M.compose(P.set(t.x, t.y, t.z), Q, S.set(t.scale, t.scale, t.scale));
        const o = (s.base + i) * 16;
        M.toArray(data, o);
        data[o + 3] = t.tint;
        data[o + 7] = t.autumn;
        data[o + 11] = t.density;
        data[o + 15] = t.seed;
      });
    this.matrices = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.matrices.needsUpdate = true;
  }

  private addPage(slots: Slot[]): void {
    if (!slots.length || !this.matrices) return;
    this.dirty = true;
    for (const s of slots) if (this.far.get(s.species)!.slot === s) this.buildFar(this.far.get(s.species)!, s.requested!);
    if (this.minLod >= FAR) return;
    const lv: THREE.BufferGeometry[] = [];
    const bk: THREE.BufferGeometry[] = [];
    for (const s of slots)
      for (let lod = this.minLod; lod < FAR; lod++) {
        lv.push(s.requested!.lods[lod].leaves);
        bk.push(s.requested!.lods[lod].bark);
      }
    const L = pack(lv);
    const B = pack(bk);
    const mats = batchMaterials();
    const cap = slots.reduce((a, s) => a + s.items.length, 0);
    const tex = this.matrices;
    const make = (g: THREE.BufferGeometry, m: THREE.Material): TreeBatch => {
      const b = new TreeBatch(g, m, tex, cap);
      b.visible = false;
      this.add(b);
      return b;
    };
    const page: Page = { leaves: make(L.geo, mats.leaves), bark: new Map(), shadow: [] };
    page.leaves.name = 'crowns';
    let k = 0;
    for (const s of slots) {
      const kind = SPECIES[s.species].bark;
      if (!page.bark.has(kind)) page.bark.set(kind, make(B.geo, mats.bark(kind)));
      s.page = page;
      s.requested = null;
      for (let lod = this.minLod; lod < FAR; lod++, k++) {
        s.leaves[lod] = L.ranges[k];
        s.bark[lod] = B.ranges[k];
      }
    }
    if (this.castShadows)
      page.shadow = SHADOWS.map(({ mask }) => {
        const l = make(L.geo, mats.leaves);
        const b = make(B.geo, mats.barkDepth);
        l.customDepthMaterial = mats.leafDepth;
        b.customDepthMaterial = mats.barkDepth;
        for (const m of [l, b]) shadowOnly(m, mask);
        return { leaves: l, bark: b };
      });
    this.pages.push(page);
  }

  private buildFar(f: FarSet, geo: TreeGeometry): void {
    if (f.leaves) return;
    const mats = speciesMaterials(f.slot.species, FAR);
    const lg = geo.lods[FAR];
    const make = (g: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh => {
      const gg = shallow(g);
      gg.setAttribute('aTree', new THREE.InstancedBufferAttribute(new Float32Array(f.cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const m = new THREE.InstancedMesh(gg, mat, f.cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.visible = false;
      m.onBeforeRender = (_r, _s, cam) => {
        if (cam === TreeField.viewer) m.count = m.userData.front as number;
      };
      m.onAfterRender = () => {
        m.count = m.userData.all as number;
      };
      this.add(m);
      return m;
    };
    f.leaves = make(lg.leaves, mats.leaves);
    f.bark = make(lg.bark, mats.bark);
    if (this.castShadows) {
      // trunks are lost in the far cascade's texels
      f.shadow = make(lg.leaves, mats.leaves);
      f.shadow.customDepthMaterial = mats.leafDepth;
      shadowOnly(f.shadow, FAR_SHADOW.mask);
    }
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
    if (this.minLod >= FAR) return;
    for (const slot of this.slots.values()) {
      if (slot.page || slot.requested) continue;
      if (!slot.items.some((t) => Math.hypot(t.x - x, t.z - z) < r)) continue;
      slot.requested = variantPool.getSync({ species: slot.species, sizeClass: slot.sizeClass, v: slot.v });
      this.arrived.push(slot);
    }
    this.addPage(this.arrived.splice(0));
  }

  /** Force LOD selection around a point (e.g. right after a teleport). */
  select(cx: number, cz: number, yaw = 0, half = Math.PI): void {
    const d0 = LOD_BANDS[0][1] + TreeField.STEP * 1.3;
    const d1 = LOD_BANDS[1][1] + TreeField.STEP * 1.3;
    const d2 = LOD_BANDS[2][1] + TreeField.STEP * 1.3;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const cosHalf = Math.cos(Math.min(half, Math.PI));
    const batches: TreeBatch[] = [];
    for (const p of this.pages) {
      batches.push(p.leaves, ...p.bark.values());
      for (const s of p.shadow) batches.push(s.leaves, s.bark);
    }
    for (const b of batches) b.begin();
    const insts: THREE.InstancedMesh[] = [];
    for (const f of this.far.values()) for (const m of [f.leaves, f.bark, f.shadow]) if (m) insts.push(m);
    for (const m of insts) m.userData.all = m.userData.front = 0;
    const src = this.matrices!.image.data as Float32Array;
    const putFar = (m: THREE.InstancedMesh | null, at: number, ratio: number, front: boolean): void => {
      if (!m) return;
      const k = m.userData.all as number;
      m.userData.all = k + 1;
      if (front) m.userData.front = k + 1;
      const a = m.instanceMatrix.array as Float32Array;
      const t = (m.geometry.getAttribute('aTree') as THREE.InstancedBufferAttribute).array as Float32Array;
      for (let c = 0; c < 4; c++) {
        const r = c < 3 ? ratio : 1;
        for (let i = 0; i < 3; i++) a[k * 16 + c * 4 + i] = src[at + c * 4 + i] * r;
        a[k * 16 + c * 4 + 3] = c < 3 ? 0 : 1;
        t[k * 4 + c] = src[at + c * 4 + 3];
      }
    };
    // trees in view first, then the rest
    for (let pass = 0; pass < 2; pass++) {
      for (const slot of this.slots.values()) {
        const far = this.far.get(slot.species)!;
        // the far shape was grown at one size class: scale it to this one's
        const ratio = SIZE_CLASSES[slot.sizeClass] / SIZE_CLASSES[far.slot.sizeClass];
        const page = slot.page;
        const bark = page?.bark.get(SPECIES[slot.species].bark);
        for (let i = 0; i < slot.items.length; i++) {
          const t = slot.items[i];
          const dx = t.x - cx;
          const dz = t.z - cz;
          const d = Math.hypot(dx, dz);
          // crowns and their drift up to the next re-sort: 26 m of slack
          const front = d < 34 || half >= Math.PI || inSector(dx * fx + dz * fz, d, cosHalf, half);
          if (front !== (pass === 0)) continue;
          let lod = d < d0 ? 0 : d < d1 ? 1 : d < d2 ? 2 : FAR;
          if (lod < this.minLod) lod = this.minLod;
          const at = slot.base + i;
          const id = ((slot.sp << 24) | at) >>> 0;
          if (lod === FAR) {
            putFar(far.leaves, at * 16, ratio, front);
            putFar(far.bark, at * 16, ratio, front);
          } else if (page && bark) {
            page.leaves.put(slot.leaves[lod], (id | (lod << 20)) >>> 0, front);
            bark.put(slot.bark[lod], (id | (lod << 20)) >>> 0, front);
          }
          if (!this.castShadows) continue;
          if (page)
            for (let k = 0; k < SHADOWS.length; k++) {
              const w = SHADOWS[k];
              if (d < w.from || d > w.to) continue;
              page.shadow[k].leaves.put(slot.leaves[w.lod], (id | (w.lod << 20)) >>> 0, front);
              page.shadow[k].bark.put(slot.bark[w.lod], (id | (w.lod << 20)) >>> 0, front);
            }
          if (d >= FAR_SHADOW.from && d <= FAR_SHADOW.to) putFar(far.shadow, at * 16, ratio, front);
        }
      }
    }
    for (const b of batches) b.end();
    for (const m of insts) {
      const all = m.userData.all as number;
      m.count = all;
      m.visible = all > 0;
      for (const a of [m.instanceMatrix, m.geometry.getAttribute('aTree') as THREE.InstancedBufferAttribute]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, all * a.itemSize);
        a.needsUpdate = all > 0;
      }
    }
  }

  /** Tree count, variants, and triangles in the draw lists of the last selection. */
  stats(): { trees: number; variants: number; tris: number } {
    let trees = 0;
    for (const s of this.slots.values()) trees += s.items.length;
    let tris = 0;
    for (const p of this.pages) for (let i = 0; i < p.leaves.all; i++) tris += p.leaves._multiDrawCounts[i] / 3;
    return { trees, variants: this.slots.size, tris };
  }
}

/** Keep a mesh out of every view and in the given shadow cascades. */
function shadowOnly(m: THREE.Mesh, mask: number): void {
  m.castShadow = true;
  m.layers.set(SHADOW_LAYER);
  m.userData.cascades = mask;
  m.userData.unbounded = true;
}
