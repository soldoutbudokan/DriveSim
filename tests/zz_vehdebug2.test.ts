import { test } from 'vitest';
import { passengerGeos } from '../src/vehicle/passenger';
import { MINIVAN } from '../src/vehicle/designs';

test('dbg2', () => {
  const D = MINIVAN;
  const yb = D.shell.backlight; // z range
  console.log('backlight', JSON.stringify(yb));
  const g = passengerGeos(D, 'lod0');
  for (const [name, geo] of Object.entries({ paint: g.paint, detail: g.detail, glass: g.glass })) {
    const p = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    const hits = new Map<string, { n: number; y0: number; y1: number; z0: number; z1: number; nz: number }>();
    for (let t = 0; t < p.count; t += 3) {
      const cy = (p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3;
      const cz = (p.getZ(t) + p.getZ(t + 1) + p.getZ(t + 2)) / 3;
      const cx = (p.getX(t) + p.getX(t + 1) + p.getX(t + 2)) / 3;
      if (cz < -2.3 && cy > 0.98 && cy < 1.2 && Math.abs(cx) < 0.6) {
        const k = `${uv.getX(t).toFixed(2)},${uv.getY(t).toFixed(2)}`;
        const h = hits.get(k) ?? { n: 0, y0: 9, y1: -9, z0: 9, z1: -9, nz: 0 };
        h.n++;
        h.y0 = Math.min(h.y0, cy); h.y1 = Math.max(h.y1, cy); h.z0 = Math.min(h.z0, cz); h.z1 = Math.max(h.z1, cz);
        h.nz += geo.getAttribute('normal').getZ(t);
        hits.set(k, h);
      }
    }
    for (const [k, h] of hits) console.log(name, k, h.n, 'y', h.y0.toFixed(3), h.y1.toFixed(3), 'z', h.z0.toFixed(3), h.z1.toFixed(3), 'nz', (h.nz / h.n).toFixed(2));
  }
});
