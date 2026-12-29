/**
 * Indexed geometry accumulation for the road builder: vertices with custom
 * attribute layouts are appended straight into growable arrays per
 * (material key, 400 m cell), then turned into one BufferGeometry per cell
 * so off-screen parts of the district are frustum-culled (same cell size as
 * world/batch.ts GeoBatch, but keeping the custom shader attributes).
 */

import * as THREE from 'three';
import { registerLod } from '../../render/lodDraw';

const CELL = 400;
/** Flat ironwork and seams: small cells, dropped once they are a few pixels tall. */
const SMALL = new Map([['manhole', 110], ['grate', 90], ['vault', 90], ['tactile', 110], ['seal', 110], ['patch', 170]]);
const SMALL_CELL = 150;

export interface AttrSpec {
  name: string;
  size: number;
}

export class Chunk {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly extra: number[][];
  readonly idx: number[] = [];
  constructor(readonly specs: AttrSpec[]) {
    this.extra = specs.map(() => []);
  }

  get count(): number {
    return this.pos.length / 3;
  }

  /**
   * Append a vertex. `ex` holds the custom attributes back to back in spec
   * order (missing values are zero-filled).
   */
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, ex: ArrayLike<number> = []): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, w);
    let o = 0;
    for (let k = 0; k < this.specs.length; k++) {
      const arr = this.extra[k];
      for (let c = 0; c < this.specs[k].size; c++) arr.push(ex[o + c] ?? 0);
      o += this.specs[k].size;
    }
    return this.count - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Quad a-b-c-d (counter-clockwise seen from the front face). */
  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** Make every triangle face +y (fixes winding for flat ground pieces). */
  faceUpFrom(start: number): void {
    const p = this.pos;
    for (let i = start; i < this.idx.length; i += 3) {
      const a = this.idx[i] * 3;
      const b = this.idx[i + 1] * 3;
      const c = this.idx[i + 2] * 3;
      const ux = p[b] - p[a];
      const uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a];
      const vz = p[c + 2] - p[a + 2];
      // y of (b-a) x (c-a)
      const cy = uz * vx - ux * vz;
      if (cy < 0) {
        const t = this.idx[i + 1];
        this.idx[i + 1] = this.idx[i + 2];
        this.idx[i + 2] = t;
      }
    }
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    this.specs.forEach((s, k) => g.setAttribute(s.name, new THREE.Float32BufferAttribute(this.extra[k], s.size)));
    const n = this.count;
    g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

export interface LayerOpts {
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
}

export class RoadMeshBuilder {
  private chunks = new Map<string, Map<string, Chunk>>();
  private specs = new Map<string, AttrSpec[]>();

  /** Declare a material key and its custom attribute layout. */
  layer(key: string, specs: AttrSpec[]): void {
    this.specs.set(key, specs);
  }

  /** The chunk for `key` in the cell containing (x, z). Keep chunks < 65k vertices by splitting. */
  chunk(key: string, x: number, z: number): Chunk {
    const specs = this.specs.get(key);
    if (!specs) throw new Error(`RoadMeshBuilder: undeclared layer ${key}`);
    let byCell = this.chunks.get(key);
    if (!byCell) this.chunks.set(key, (byCell = new Map()));
    const size = SMALL.has(key) ? SMALL_CELL : CELL;
    const cell = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    let c = byCell.get(cell);
    if (!c) byCell.set(cell, (c = new Chunk(specs)));
    return c;
  }

  build(group: THREE.Object3D, materials: Map<string, THREE.Material>, opts: Map<string, LayerOpts> = new Map()): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [key, byCell] of this.chunks) {
      const mat = materials.get(key);
      if (!mat) {
        console.warn(`RoadMeshBuilder: no material for ${key}`);
        continue;
      }
      const o = opts.get(key) ?? {};
      for (const [cell, c] of byCell) {
        if (!c.idx.length) continue;
        const mesh = new THREE.Mesh(c.toGeometry(), mat);
        mesh.name = `road:${key}:${cell}`;
        mesh.castShadow = o.castShadow ?? false;
        mesh.receiveShadow = o.receiveShadow ?? true;
        if (o.renderOrder !== undefined) mesh.renderOrder = o.renderOrder;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        group.add(mesh);
        const reach = SMALL.get(key);
        if (reach) registerLod(mesh, [reach], [c.idx.length]);
        out.push(mesh);
      }
    }
    this.chunks.clear();
    return out;
  }
}
