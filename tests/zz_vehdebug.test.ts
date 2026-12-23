import { test } from 'vitest';
import { passengerGeos } from '../src/vehicle/passenger';
import { wheelGeometry } from '../src/vehicle/wheels';
import * as D from '../src/vehicle/designs';
import type * as THREE from 'three';

const tc = (g: THREE.BufferGeometry | null): number => (g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0);
test('dbg', () => {
  for (const d of [D.SEDAN, D.HATCH, D.CROSSOVER, D.SUV, D.MINIVAN, D.TAXI, D.POLICE, D.PICKUP, D.VAN, D.CUTAWAY]) {
    for (const res of (d === D.SEDAN ? ['hero', 'lod0', 'lod1'] : ['lod0', 'lod1']) as Array<'hero' | 'lod0' | 'lod1'>) {
      const t0 = performance.now();
      const g = passengerGeos(d, res);
      const w = wheelGeometry(d.dress.wheel, res, 'silver');
      const t1 = performance.now();
      const nw = d.dress.dualRear ? 6 : 4;
      const total = tc(g.paint) + tc(g.glass) + tc(g.detail) + tc(g.lamp) + tc(g.plate) + tc(g.steering?.geo ?? null) + nw * (tc(w.wheel) + tc(w.caliper));
      console.log(d.name, res, 'tris', total, 'ms', (t1 - t0).toFixed(0));
    }
  }
});
