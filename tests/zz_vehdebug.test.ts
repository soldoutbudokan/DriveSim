import { test } from 'vitest';
import { passengerGeos } from '../src/vehicle/passenger';
import { wheelGeometry } from '../src/vehicle/wheels';
import { SEDAN } from '../src/vehicle/designs';
import type * as THREE from 'three';

const tc = (g: THREE.BufferGeometry | null): number => (g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0);
test('dbg', () => {
  for (const res of ['hero', 'lod0', 'lod1'] as const) {
    const t0 = performance.now();
    const g = passengerGeos(SEDAN, res);
    const t1 = performance.now();
    const w = wheelGeometry(SEDAN.dress.wheel, res, 'silver');
    const parts = { paint: tc(g.paint), glass: tc(g.glass), detail: tc(g.detail), lamp: tc(g.lamp), plate: tc(g.plate), steer: tc(g.steering?.geo ?? null), wheel: tc(w.wheel), cal: tc(w.caliper) };
    const total = parts.paint + parts.glass + parts.detail + parts.lamp + parts.plate + parts.steer + 4 * (parts.wheel + parts.cal);
    console.log(res, JSON.stringify(parts), 'total', total, 'ms', (t1 - t0).toFixed(0));
  }
});
