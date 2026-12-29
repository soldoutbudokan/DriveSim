/**
 * Distance budget for merged static geometry.
 *
 * A merged chunk holds hundreds of parts, from ten-metre poles to bolts.
 * Its index buffer is sorted by how far away each part is still worth
 * drawing, so one number (the draw range) sheds the small stuff as the
 * chunk recedes: no extra buffers, no extra draws. `updateLod` runs once a
 * frame for the player's camera; every pass (shadows, mirrors, reflections)
 * then shares the result.
 */

import * as THREE from 'three';

/** Distance (m) up to which a part of this size (m) and triangle count is drawn. */
export function partReach(size: number, tris: number): number {
  // a part goes once it covers fewer pixels than its triangles deserve
  const px = Math.min(4.5, Math.max(1.1, Math.sqrt(tris) / 5));
  return (720 * size) / px;
}

interface Entry {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  /** Descending reach of each step and the index count to draw up to it. */
  reach: Float32Array;
  count: Uint32Array;
  /** Index count last applied. */
  shown: number;
  /** Where the count goes instead of the mesh, once it has been fused with others (tileFuse.ts). */
  apply?: (n: number) => void;
}

const entries = new Set<Entry>();
let bias = 1;

/** Scales every reach: below 1 sheds detail sooner (lower quality tiers). */
export function setLodBias(b: number): void {
  bias = b;
}

/**
 * Register a mesh whose index is ordered by falling reach. `reach[i]` is the
 * draw distance of step i and `count[i]` the index count through step i.
 */
export function registerLod(mesh: THREE.Mesh, reach: number[], count: number[]): void {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  // drop its entry if the group is rebuilt
  for (const e of entries) if (e.mesh === mesh) entries.delete(e);
  entries.add({ mesh, box: g.boundingBox!.clone(), reach: Float32Array.from(reach), count: Uint32Array.from(count), shown: -1 });
}

export function unregisterLod(mesh: THREE.Mesh): void {
  for (const e of entries) if (e.mesh === mesh) entries.delete(e);
}

/** Send a registered mesh's index count somewhere else from now on. */
export function takeLod(mesh: THREE.Mesh, apply: (n: number) => void): void {
  for (const e of entries)
    if (e.mesh === mesh) {
      e.apply = apply;
      e.shown = -1;
    }
}

export function updateLod(p: THREE.Vector3): void {
  for (const e of entries) {
    const d = e.box.distanceToPoint(p) / bias;
    // last step whose reach still covers d
    let lo = 0;
    let hi = e.reach.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (e.reach[mid] >= d) lo = mid + 1;
      else hi = mid;
    }
    const n = lo ? e.count[lo - 1] : 0;
    if (n === e.shown) continue;
    e.shown = n;
    if (e.apply) {
      e.apply(n);
      continue;
    }
    e.mesh.visible = n > 0;
    e.mesh.geometry.setDrawRange(0, n);
  }
}

/** Collapse a sorted per-part list into at most ~24 steps. */
export function lodSteps(parts: Array<{ reach: number; n: number }>): { reach: number[]; count: number[] } {
  const reach: number[] = [];
  const count: number[] = [];
  let total = 0;
  for (const p of parts) {
    total += p.n;
    const last = reach.length - 1;
    // same step while the reach is within 12 %
    if (last >= 0 && p.reach > reach[last] * 0.88) count[last] = total;
    else {
      reach.push(p.reach);
      count.push(total);
    }
  }
  return { reach, count };
}
