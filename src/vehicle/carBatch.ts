/**
 * Every car beyond arm's length, whatever its design, in one draw.
 *
 * Baked bodies (bakedCar.ts) and silhouettes share one vertex layout and one
 * material, so a whole street of parked or moving cars goes to the graphics
 * process as a single multi-draw with a transform and a paint colour per
 * car. A second batch, seen only by the shadow maps, casts for all of them
 * and for the detailed cars nearby as well.
 */

import * as THREE from 'three';
import type { Design } from './designs';
import { bakedCar, bakedCarMaterial } from './bakedCar';
import { silhouette } from './silhouette';
import { SHADOW_LAYER } from '../render/sunShadows';

const depthMat = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
const shadowOnly = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/** The silhouette in the baked body's vertex layout. */
function bakedSilhouette(d: Design): THREE.BufferGeometry {
  const s = silhouette(d);
  const n = s.getAttribute('position').count;
  const nor = new Int8Array(n * 4);
  const col = new Uint8Array(n * 4);
  const surf = new Uint8Array(n * 4);
  const sn = s.getAttribute('normal');
  const base = s.getAttribute('aBase');
  const paint = s.getAttribute('aPaint');
  for (let i = 0; i < n; i++) {
    nor.set([sn.getX(i) * 127, sn.getY(i) * 127, sn.getZ(i) * 127], i * 4);
    for (let k = 0; k < 3; k++) col[i * 4 + k] = Math.round(Math.sqrt(Math.min(1, base.getComponent(i, k))) * 255);
    col[i * 4 + 3] = paint.getX(i) * 255;
    surf[i * 4] = 56;
    surf[i * 4 + 1] = 26;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', s.getAttribute('position'));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4, true));
  return g;
}

/** Positions only, for the shadow maps. */
function shadowGeo(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', g.getAttribute('position'));
  return o;
}

const HIDDEN = -1;
/** What the batch draws for a car: nothing (it is drawn in detail elsewhere), the baked body, or the silhouette. */
export type CarLevel = 'none' | 'body' | 'silhouette';

export class CarBatch {
  readonly group = new THREE.Group();
  private readonly body: THREE.BatchedMesh;
  private readonly shadow: THREE.BatchedMesh;
  private readonly geo = new Map<Design, { body: number; sil: number; sBody: number; sSil: number }>();
  private readonly state: number[] = [];

  constructor(designs: readonly Design[], capacity: number) {
    const parts = designs.map((d) => ({ d, b: bakedCar(d), s: bakedSilhouette(d) }));
    const verts = parts.reduce((a, p) => a + p.b.getAttribute('position').count + p.s.getAttribute('position').count, 0);
    const mat = bakedCarMaterial().clone();
    mat.onBeforeCompile = bakedCarMaterial().onBeforeCompile;
    mat.customProgramCacheKey = bakedCarMaterial().customProgramCacheKey;
    mat.side = THREE.DoubleSide;
    this.body = new THREE.BatchedMesh(capacity, verts, 0, mat);
    this.shadow = new THREE.BatchedMesh(capacity, verts, 0, shadowOnly);
    for (const { d, b, s } of parts)
      this.geo.set(d, { body: this.body.addGeometry(b), sil: this.body.addGeometry(s), sBody: this.shadow.addGeometry(shadowGeo(b)), sSil: this.shadow.addGeometry(shadowGeo(s)) });
    this.body.name = 'car-batch';
    this.body.sortObjects = false;
    this.body.frustumCulled = false;
    this.body.receiveShadow = true;
    this.shadow.name = 'car-batch-shadow';
    this.shadow.sortObjects = false;
    this.shadow.castShadow = true;
    this.shadow.layers.set(SHADOW_LAYER);
    this.shadow.customDepthMaterial = depthMat;
    this.shadow.userData.cascades = 0b011;
    this.shadow.userData.unbounded = true;
    this.group.add(this.body, this.shadow);
  }

  /** Reserve a slot. Slots in both meshes run in step. */
  add(d: Design, color: THREE.Color): number {
    const g = this.geo.get(d)!;
    const id = this.body.addInstance(g.body);
    this.shadow.addInstance(g.sBody);
    this.body.setColorAt(id, color);
    this.body.setVisibleAt(id, false);
    this.shadow.setVisibleAt(id, false);
    this.state[id] = HIDDEN;
    return id;
  }

  remove(id: number): void {
    this.body.deleteInstance(id);
    this.shadow.deleteInstance(id);
  }

  place(id: number, m: THREE.Matrix4): void {
    this.body.setMatrixAt(id, m);
    this.shadow.setMatrixAt(id, m);
  }

  /** `on` false hides the car altogether, shadow included. */
  show(id: number, d: Design, level: CarLevel, on = true): void {
    const st = !on ? HIDDEN : level === 'none' ? 0 : level === 'body' ? 1 : 2;
    if (this.state[id] === st) return;
    this.state[id] = st;
    const g = this.geo.get(d)!;
    this.body.setVisibleAt(id, st > 0);
    this.shadow.setVisibleAt(id, st >= 0);
    if (st > 0) this.body.setGeometryIdAt(id, st === 1 ? g.body : g.sil);
    if (st >= 0) this.shadow.setGeometryIdAt(id, st === 2 ? g.sSil : g.sBody);
  }
}
