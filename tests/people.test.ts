import { describe, expect, it } from 'vitest';
import { randomLook, recolourLook, shapeKey } from '../src/traffic/people/look';
import { buildFigure, builtShapeCount } from '../src/traffic/figure';
import { mulberry32 } from '../src/core/math';

describe('people', () => {
  it('recolourLook keeps the cut (shape key) and repaints the person', () => {
    const rng = mulberry32(21);
    for (let i = 0; i < 40; i++) {
      const a = randomLook(rng);
      const b = recolourLook(rng, a);
      expect(shapeKey(b)).toBe(shapeKey(a));
      expect(b.height).toBeGreaterThanOrEqual(a.child > 0 ? 0.9 : 1.55);
      expect(b.height).toBeLessThanOrEqual(1.95);
    }
  });

  it('caps distinct pedestrian geometries while every figure stays usable', () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 70; i++) {
      const f = buildFigure(rng);
      f.walk(i * 0.3, i % 2, 1.3);
      f.setDistance(i * 2);
      expect(f.height).toBeGreaterThan(0.9);
    }
    // 28 pedestrian cuts (+ none for riders here)
    expect(builtShapeCount()).toBeLessThanOrEqual(28);
  }, 120000);
});
