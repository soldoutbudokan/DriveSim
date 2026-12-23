/**
 * A rider on a bike: a person figure fitted to a procedurally sized bicycle.
 * Pedalling follows the bike's crank (gearing ties cadence to ground
 * speed); when the bike stops the rider slides off the saddle and stands
 * over the frame with both feet down, then remounts as it pulls away.
 */

import * as THREE from 'three';
import { buildPerson, type Figure } from '../figure';
import { randomLook } from './look';
import { buildBike, type Bike, type BikeKind } from './bike';

export interface CycleRig {
  readonly root: THREE.Group;
  readonly fig: Figure;
  readonly bike: Bike;
  /** Advance wheels, cranks and the rider for a ground speed (m/s). */
  update(dt: number, speed: number): void;
  setDistance(dist: number): void;
}

export function buildCycle(kind: BikeKind, rng: () => number): CycleRig {
  const look = randomLook(rng, kind === 'ebike' ? { delivery: true } : { cyclist: true });
  // Bike Share riders are mostly casual: few helmets
  if (kind === 'bikeshare' && look.hat === 'helmet' && rng() < 0.7) look.hat = rng() < 0.4 ? 'toque' : 'none';
  const fig = buildPerson(look, Math.floor(rng() * 1e6));
  const bike = buildBike(kind, fig.rider, rng);
  const root = new THREE.Group();
  root.name = `cyclist-${kind}`;
  root.add(bike.root, fig.root);
  let stand = 1;
  let crank = 0;
  const rig: CycleRig = {
    root,
    fig,
    bike,
    update(dt, speed) {
      crank = bike.update(dt, speed);
      const want = speed < 0.35 ? 1 : 0;
      stand += (want - stand) * (1 - Math.exp(-dt * (want ? 3.5 : 5)));
      fig.tick(dt);
      fig.pedal(crank, bike.fit, stand);
    },
    setDistance(dist) {
      fig.setDistance(dist);
    },
  };
  rig.update(0, 0);
  return rig;
}
