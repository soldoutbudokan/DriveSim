/**
 * How the moving cars are drawn.
 *
 * Within a few car lengths of the driver each is its own model, with turning
 * wheels and an interior. Further out, where most of them are, its model
 * leaves the scene and the shared batch (vehicle/carBatch.ts) draws it,
 * lamps included.
 */

import * as THREE from 'three';
import { BATCHED, batchDesign, buildCar, CarVisual, castAsOne, lampLevels, type CarKind, type CarLightState } from '../vehicle/carFactory';
import { CarBatch } from '../vehicle/carBatch';
import type { Design } from '../vehicle/designs';
import { instancedLampMaterial } from '../vehicle/carMaterials';
import { lampAtlas } from '../vehicle/lampArt';
import { passengerGeos } from '../vehicle/passenger';
import { carFootprints, footprintScale } from '../world/parkedCars';

const CAP = 160;
/** Model inside, batch outside (m), with some play so a car at the edge does not flip back and forth. */
const NEAR = 30;
const FAR = 33;
const SILHOUETTE = 130;

interface Lamps {
  mesh: THREE.InstancedMesh;
  l0: THREE.InstancedBufferAttribute;
  l1: THREE.InstancedBufferAttribute;
  n: number;
}

export class FleetCar {
  near = true;
  constructor(
    readonly visual: CarVisual,
    readonly design: Design | null,
    readonly slot: number,
    readonly foot: THREE.Matrix4 | null,
  ) {}
}

const M = new THREE.Matrix4();
const F = new THREE.Matrix4();

export class Fleet {
  private readonly batch: CarBatch;
  private readonly feet = carFootprints(CAP);
  private readonly lamps = new Map<Design, Lamps>();
  private nFeet = 0;

  constructor(private readonly group: THREE.Group) {
    const designs = BATCHED.map((k) => batchDesign(k)!);
    this.batch = new CarBatch(designs, CAP);
    group.add(this.batch.group, this.feet);
    for (const d of designs) {
      const src = passengerGeos(d, 'lod1').lamp;
      const g = new THREE.BufferGeometry();
      g.index = src.index;
      for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
      const attr = (): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      const l0 = attr();
      const l1 = attr();
      g.setAttribute('aL0', l0);
      g.setAttribute('aL1', l1);
      const atlas = lampAtlas(d.name, d.dress.headlamp, d.dress.taillamp);
      const mesh = new THREE.InstancedMesh(g, instancedLampMaterial(atlas.map, atlas.mask), CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.name = 'fleet-lamps';
      group.add(mesh);
      this.lamps.set(d, { mesh, l0, l1, n: 0 });
    }
  }

  add(kind: CarKind, color: number): FleetCar {
    const built = buildCar(kind, color);
    const design = batchDesign(kind);
    const slot = design ? this.batch.add(design, new THREE.Color(built.color ?? color)) : -1;
    // batched kinds cast through the batch at every distance
    if (design) built.root.traverse((o) => (o.castShadow = false));
    else castAsOne(built);
    this.group.add(built.root);
    return new FleetCar(new CarVisual(built), design, slot, design ? footprintScale(design) : null);
  }

  remove(c: FleetCar): void {
    this.group.remove(c.visual.root);
    if (c.design) this.batch.remove(c.slot);
  }

  begin(): void {
    this.nFeet = 0;
    for (const l of this.lamps.values()) l.n = 0;
  }

  /** `d`: distance to the driver. */
  draw(c: FleetCar, x: number, y: number, z: number, heading: number, d: number, dt: number, time: number, speed: number, state: CarLightState): void {
    const near = !c.design || d < (c.near ? FAR : NEAR);
    if (near !== c.near) {
      c.near = near;
      if (near) this.group.add(c.visual.root);
      else this.group.remove(c.visual.root);
    }
    if (near) {
      c.visual.root.position.set(x, y, z);
      c.visual.root.rotation.set(0, heading, 0);
      c.visual.update(dt, time, speed, 0, state);
    }
    if (!c.design) return;
    M.makeRotationY(heading).setPosition(x, y, z);
    this.batch.place(c.slot, M);
    this.batch.show(c.slot, c.design, near ? 'none' : d < SILHOUETTE ? 'body' : 'silhouette');
    if (near) return;
    const l = this.lamps.get(c.design)!;
    const i = l.n++;
    M.toArray(l.mesh.instanceMatrix.array, i * 16);
    const v = lampLevels(state, time);
    l.l0.setXYZ(i, v[0], v[1], v[2]);
    l.l1.setXYZ(i, v[3], v[4], v[5]);
    F.multiplyMatrices(M, c.foot!).toArray(this.feet.instanceMatrix.array, this.nFeet++ * 16);
  }

  end(): void {
    for (const l of this.lamps.values()) {
      l.mesh.count = l.n;
      l.mesh.visible = l.n > 0;
      if (l.n) l.mesh.instanceMatrix.needsUpdate = l.l0.needsUpdate = l.l1.needsUpdate = true;
    }
    this.feet.count = this.nFeet;
    this.feet.visible = this.nFeet > 0;
    this.feet.instanceMatrix.needsUpdate = true;
  }
}
