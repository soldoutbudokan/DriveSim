/**
 * Tree variant generation and its worker pool.
 *
 * A variant (species × size class × seed) costs 30–200 ms to grow and mesh,
 * and a full map uses ~90 of them, so they are built off the main thread by
 * a small pool of module workers (veg/worker.ts) and shipped back as raw
 * typed arrays. Environments without Worker (tests, node) build them
 * synchronously. Results are cached per page, shared by every TreeField.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { growSkeleton } from './grow';
import { buildTreeGeometry, type TreeGeometry } from './treeMesh';
import { SIZE_CLASSES, type SpeciesId } from './species';

export interface VariantKey {
  species: SpeciesId;
  sizeClass: number;
  v: number;
}

export const variantKey = (k: VariantKey): string => `${k.species}:${k.sizeClass}:${k.v}`;

/** Deterministic seed and height for a variant. */
function variantSpec(k: VariantKey): { seed: number; height: number } {
  const { species, sizeClass, v } = k;
  const seed = (sizeClass * 13 + v * 101 + species.length * 7) * 17 + species.charCodeAt(0) * 3 + species.charCodeAt(2);
  return { seed, height: SIZE_CLASSES[sizeClass] * (0.94 + mulberry32(seed)() * 0.12) };
}

/** Grow and mesh one variant on the calling thread. */
export function generateVariant(k: VariantKey): TreeGeometry {
  const { seed, height } = variantSpec(k);
  return buildTreeGeometry(growSkeleton(k.species, height, seed), seed);
}

/* ------------------------------------------------------------------ */
/* transfer format                                                     */
/* ------------------------------------------------------------------ */

interface AttrData {
  array: Float32Array | Uint8Array;
  itemSize: number;
  normalized: boolean;
}

interface GeoData {
  attrs: Record<string, AttrData>;
  index: Uint16Array | Uint32Array;
}

export interface VariantData {
  lods: Array<{ bark: GeoData; leaves: GeoData; tris: number }>;
  height: number;
  crownRadius: number;
  trunkRadius: number;
}

function packGeo(g: THREE.BufferGeometry, transfer: ArrayBuffer[]): GeoData {
  const attrs: Record<string, AttrData> = {};
  for (const [name, a] of Object.entries(g.attributes)) {
    const attr = a as THREE.BufferAttribute;
    const array = attr.array as Float32Array | Uint8Array;
    attrs[name] = { array, itemSize: attr.itemSize, normalized: attr.normalized };
    transfer.push(array.buffer as ArrayBuffer);
  }
  const index = g.index!.array as Uint16Array | Uint32Array;
  transfer.push(index.buffer as ArrayBuffer);
  return { attrs, index };
}

/** Flatten a variant into transferable arrays (worker side). */
export function packVariant(t: TreeGeometry): { data: VariantData; transfer: ArrayBuffer[] } {
  const transfer: ArrayBuffer[] = [];
  const data: VariantData = {
    lods: t.lods.map((l) => ({ bark: packGeo(l.bark, transfer), leaves: packGeo(l.leaves, transfer), tris: l.tris })),
    height: t.height,
    crownRadius: t.crownRadius,
    trunkRadius: t.trunkRadius,
  };
  return { data, transfer };
}

function unpackGeo(d: GeoData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(d.attrs)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize, a.normalized));
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function unpackVariant(d: VariantData): TreeGeometry {
  return {
    lods: d.lods.map((l) => ({ bark: unpackGeo(l.bark), leaves: unpackGeo(l.leaves), tris: l.tris })),
    height: d.height,
    crownRadius: d.crownRadius,
    trunkRadius: d.trunkRadius,
  };
}

/* ------------------------------------------------------------------ */
/* pool                                                                 */
/* ------------------------------------------------------------------ */

interface Job {
  key: VariantKey;
  resolve: (g: TreeGeometry) => void;
}

class VariantPool {
  private cache = new Map<string, TreeGeometry>();
  private pending = new Map<string, Promise<TreeGeometry>>();
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private inflight = new Map<Worker, Job>();
  private failed = false;

  /** Already built (or null). */
  peek(k: VariantKey): TreeGeometry | null {
    return this.cache.get(variantKey(k)) ?? null;
  }

  /** Build now on this thread (cached). */
  getSync(k: VariantKey): TreeGeometry {
    const id = variantKey(k);
    let g = this.cache.get(id);
    if (!g) {
      g = generateVariant(k);
      this.cache.set(id, g);
    }
    return g;
  }

  /** Build in a worker when possible; resolves with the (cached) geometry. */
  request(k: VariantKey): Promise<TreeGeometry> {
    const id = variantKey(k);
    const hit = this.cache.get(id);
    if (hit) return Promise.resolve(hit);
    const p0 = this.pending.get(id);
    if (p0) return p0;
    if (!this.ensureWorkers()) return Promise.resolve(this.getSync(k));
    const p = new Promise<TreeGeometry>((resolve) => {
      this.queue.push({
        key: k,
        resolve: (g) => {
          this.cache.set(id, g);
          this.pending.delete(id);
          resolve(g);
        },
      });
    });
    this.pending.set(id, p);
    this.pump();
    return p;
  }

  private ensureWorkers(): boolean {
    if (this.failed || typeof Worker === 'undefined') return false;
    if (this.workers.length) return true;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: `veg-${i}` });
        w.onmessage = (e: MessageEvent<VariantData>) => this.done(w, e.data);
        w.onerror = (e) => this.fail(w, e);
        this.workers.push(w);
        this.idle.push(w);
      }
    } catch {
      this.failed = true;
      return false;
    }
    return true;
  }

  private pump(): void {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop()!;
      const job = this.queue.shift()!;
      this.inflight.set(w, job);
      w.postMessage(job.key);
    }
  }

  private done(w: Worker, data: VariantData): void {
    const job = this.inflight.get(w);
    this.inflight.delete(w);
    this.idle.push(w);
    if (job) job.resolve(unpackVariant(data));
    this.pump();
  }

  /** A worker died (e.g. blocked by CSP): finish everything on the main thread. */
  private fail(w: Worker, e: ErrorEvent): void {
    console.warn('[vegetation] worker failed, building trees on the main thread', e.message);
    this.failed = true;
    const jobs = [...this.inflight.values(), ...this.queue];
    this.inflight.clear();
    this.queue.length = 0;
    for (const x of this.workers) x.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    void w;
    for (const j of jobs) j.resolve(generateVariant(j.key));
  }
}

export const variantPool = new VariantPool();
