import { test } from 'vitest';
import { buildShape } from '../src/traffic/people/body';
import { randomLook } from '../src/traffic/people/look';
import { mulberry32 } from '../src/core/math';

test('counts', () => {
  const rng = mulberry32(5);
  const out: string[] = [];
  let t0 = performance.now();
  for (let i = 0; i < 8; i++) {
    const l = randomLook(rng);
    const sh = buildShape(l);
    out.push(`${l.outer}/${l.hair}/${l.bag}: lod0 v=${sh.lods[0].geo.getAttribute('position').count} t=${sh.lods[0].geo.getIndex()!.count / 3}  lod1 v=${sh.lods[1].geo.getAttribute('position').count} t=${sh.lods[1].geo.getIndex()!.count / 3}`);
  }
  out.push(`ms per shape ${((performance.now() - t0) / 8).toFixed(1)}`);
  console.log(out.join('\n'));
});
