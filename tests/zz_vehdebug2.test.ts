import { test } from 'vitest';
import { Dresser } from '../src/vehicle/passenger';
import { SEDAN } from '../src/vehicle/designs';

test('dbg', () => {
  for (const res of ['hero', 'lod0'] as const) {
    const d = new Dresser(SEDAN, res);
    const proto = Object.getPrototypeOf(d);
    const counts: string[] = [];
    for (const m of ['rearPlate', 'frontPlate', 'mirrors', 'handles', 'antenna', 'wipers', 'cabin', 'liner', 'recess']) {
      const orig = proto[m];
      (d as any)[m] = function (...a: unknown[]) {
        const p0 = d.paint.length, d0 = d.detail.length, s0 = d.detailSolo.length;
        const r = orig.apply(d, a);
        counts.push(`${m}: paint+${d.paint.length - p0} detail+${d.detail.length - d0} solo+${d.detailSolo.length - s0}`);
        return r;
      };
    }
    d.dress();
    const g2: Record<string, number> = {};
    for (const [k, l] of d.soup.groups) g2[k] = l.length;
    console.log(res, 'dressed', JSON.stringify(g2), 'lamp', d.lamp.length, 'detail', d.detail.length, 'solo', d.detailSolo.length, 'paintExtra', d.paint.length);
    console.log(counts.join('\n'));
  }
});
