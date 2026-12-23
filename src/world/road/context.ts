/**
 * Shared state for the road builders: the network, its junction layout,
 * the mesh accumulator, deterministic per-edge randomness and the spatial
 * queries the builders use to keep surfaces from overlapping (is a point
 * on some other edge's pavement / inside a junction / inside the lot).
 */

import { mulberry32, nearestOnPolyline, type V2 } from '../../core/math';
import { type EdgeRT, type RoadNetwork } from '../network';
import { LOT_RECT } from '../map';
import { getLayout, pointInPolygon, type Junction, type RoadLayout } from './layout';
import { type Chunk, RoadMeshBuilder } from './mesh';
import { type RoadLayer } from './surfaces';

/** FNV-1a hash of a string → 32-bit unsigned. */
export function hashStr(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface EdgeLook {
  /** 0..1 per-edge tone seed. */
  seed: number;
  /** 0 = old oxidised surface … 1 = fresh black overlay. */
  age: number;
  /** Paint wear 0 (fresh) … 1 (nearly gone). */
  wear: number;
}

export class BuildCtx {
  readonly layout: RoadLayout;
  readonly mb = new RoadMeshBuilder();
  private looks = new Map<string, EdgeLook>();
  /** Unique junctions (the roundabout is shared by its ring nodes). */
  readonly junctionList: Junction[];

  constructor(readonly net: RoadNetwork) {
    this.layout = getLayout(net);
    this.junctionList = [...new Set(this.layout.junctions.values())];
  }

  chunk(layer: RoadLayer, x: number, z: number): Chunk {
    return this.mb.chunk(layer, x, z);
  }

  /** Deterministic RNG for a named feature. */
  rng(key: string): () => number {
    return mulberry32(hashStr(key));
  }

  look(edge: EdgeRT): EdgeLook {
    let l = this.looks.get(edge.def.id);
    if (l) return l;
    const r = this.rng(`look:${edge.def.id}`);
    const k = edge.def.kind;
    let age: number;
    let wear: number;
    if (k === 'highway') {
      age = 0.35 + r() * 0.25;
      wear = 0.15 + r() * 0.15;
    } else if (k === 'ramp') {
      age = 0.3 + r() * 0.3;
      wear = 0.2 + r() * 0.15;
    } else if (k === 'roundabout') {
      age = 0.55;
      wear = 0.1;
    } else if (k === 'lot') {
      age = 0.3;
      wear = 0.4;
    } else if (edge.def.streetcar) {
      // Queen: decades of overlays, heavily worn paint
      age = r() * 0.12;
      wear = 0.35 + r() * 0.25;
    } else {
      age = r() * 0.35;
      wear = 0.2 + r() * 0.35;
    }
    l = { seed: r(), age, wear };
    this.looks.set(edge.def.id, l);
    return l;
  }

  junctionAt(nodeId: string): Junction | undefined {
    return this.layout.junctions.get(nodeId);
  }

  inLot(x: number, z: number, pad = 0): boolean {
    return x >= LOT_RECT.x0 - pad && x <= LOT_RECT.x1 + pad && z >= LOT_RECT.z0 - pad && z <= LOT_RECT.z1 + pad;
  }

  /**
   * Lateral position of (x, z) relative to `edge` when its projection falls
   * strictly inside the edge (not past either end), else null.
   */
  lateralOn(edge: EdgeRT, x: number, z: number): { s: number; lat: number } | null {
    const near = nearestOnPolyline(edge.center, { x, z });
    if (near.s <= 0.05 || near.s >= edge.len - 0.05) return null;
    return { s: near.s, lat: near.lateral };
  }

  /** Is (x, z) on the pavement of an edge other than `self` (within `margin`)? */
  onOtherPavement(self: EdgeRT | null, x: number, z: number, margin = 0): EdgeRT | null {
    for (const e of this.net.edgesNear(x, z)) {
      if (e === self) continue;
      const q = this.lateralOn(e, x, z);
      if (q && q.lat <= e.halfL + margin && q.lat >= -e.halfR - margin) return e;
    }
    return null;
  }

  /** Is (x, z) inside a junction polygon (any junction except those listed)? */
  inJunction(x: number, z: number, except: Junction[] = []): boolean {
    for (const j of this.junctionList) {
      if (!j.polygon || except.includes(j)) continue;
      if (Math.hypot(x - j.centre.x, z - j.centre.z) > j.bound) continue;
      if (pointInPolygon(j.polygon, x, z)) return true;
    }
    return false;
  }

  /** Is (x, z) blocked for a sidewalk of `self` (other pavement, junction, lot, ring)? */
  walkBlocked(self: EdgeRT, p: V2): boolean {
    if (this.inLot(p.x, p.z, 0.3)) return true;
    if (this.onOtherPavement(self, p.x, p.z, 0.25)) return true;
    return this.inJunction(p.x, p.z);
  }
}
