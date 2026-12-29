import { describe, expect, it } from 'vitest';
import { AutoQuality, renderPixelRatio, SCALES, TIERS, TIER_ORDER } from '../src/core/quality';

describe('laptop graphics budgets', () => {
  /** Feed `seconds` of frames at a steady rate; returns every change made. */
  const run = (q: AutoQuality, fps: number, seconds: number) => {
    const out = [];
    for (let t = 0; t < seconds; t += 1 / fps) {
      const c = q.evaluate(1 / fps, fps);
      if (c) out.push(c);
    }
    return out;
  };

  it('lowers resolution before it touches the tier', () => {
    const q = new AutoQuality();
    expect(q.current).toBe('medium');
    expect(TIERS[q.current].bloom).toBe(false);
    const changes = run(q, 25, 30);
    expect(changes.slice(0, SCALES.length - 1).map((c) => [c.tier, c.scale, c.tierChanged])).toEqual(SCALES.slice(1).map((s) => ['medium', s, false]));
    expect(changes[SCALES.length - 1]).toEqual({ tier: 'low', scale: 1, tierChanged: true });
  });

  it('ignores loading hitches and the first seconds of a drive', () => {
    const q = new AutoQuality();
    expect(run(q, 25, 3)).toEqual([]);
    for (let i = 0; i < 50; i++) expect(q.evaluate(0.5, 2)).toBeNull();
    expect(run(q, 60, 5)).toEqual([]);
    expect(q.scale).toBe(1);
  });

  it('climbs after steady headroom, never to ultra, and not back into a tier that was too slow', () => {
    const up = new AutoQuality();
    expect(run(up, 60, 60).map((c) => c.tier)).toEqual(['high']);
    const down = new AutoQuality();
    run(down, 25, 21);
    expect(down.current).toBe('low');
    run(down, 60, 120);
    expect(down.current).toBe('low');
    expect(down.scale).toBe(1);
  });

  it('resets timing on tab resume and respects manual mode', () => {
    const q = new AutoQuality();
    run(q, 25, 5.5);
    q.reset();
    expect(run(q, 25, 3)).toEqual([]);
    q.enabled = false;
    expect(run(q, 10, 60)).toEqual([]);
    expect(q.current).toBe('medium');
  });

  it('bounds actual pixels on 1080p, Retina and 4K screens', () => {
    for (const [width, height, dpr] of [[1920, 1080, 1], [1512, 982, 2], [3840, 2160, 2]]) {
      for (const tier of TIER_ORDER) {
        const ratio = renderPixelRatio(tier, width, height, dpr);
        expect(width * height * ratio ** 2).toBeLessThanOrEqual(TIERS[tier].maxPixels + 0.001);
        expect(ratio).toBeLessThanOrEqual(dpr);
        expect(ratio).toBeLessThanOrEqual(TIERS[tier].pixelRatioCap);
      }
    }
    expect(renderPixelRatio('low', 3840, 2160, 1)).toBeCloseTo(Math.sqrt((1280 * 800) / (3840 * 2160)));
    expect(renderPixelRatio('low', 640, 360, 1)).toBe(1);
  });
});
