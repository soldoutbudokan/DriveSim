/** Graphics quality tiers + auto-detection targeting 60 fps. */

export type Tier = 'low' | 'medium' | 'high' | 'ultra';

export interface TierConfig {
  pixelRatioCap: number;
  shadowMap: number; // 0 = off (near cascade size)
  /** Far sun-shadow cascade size (0 = single cascade). */
  shadowFar: number;
  /** Screen-space ambient occlusion. */
  ao: boolean;
  bloom: boolean;
  particleScale: number;
  /** Maximum drawing-buffer area, independent of monitor resolution. */
  maxPixels: number;
  /** Multisampling of the main HDR target. */
  samples: number;
  /** Draw-distance scale for small street detail. */
  lod: number;
}

export const TIERS: Record<Tier, TierConfig> = {
  low: { pixelRatioCap: 1, maxPixels: 1280 * 800, samples: 2, lod: 0.6, shadowMap: 1024, shadowFar: 1024, ao: false, bloom: false, particleScale: 0.35 },
  medium: { pixelRatioCap: 1.25, maxPixels: 1680 * 1050, samples: 4, lod: 0.8, shadowMap: 2048, shadowFar: 1024, ao: false, bloom: false, particleScale: 0.7 },
  high: { pixelRatioCap: 1.5, maxPixels: 2240 * 1400, samples: 4, lod: 1, shadowMap: 2048, shadowFar: 2048, ao: true, bloom: true, particleScale: 1 },
  ultra: { pixelRatioCap: 2, maxPixels: 3840 * 2160, samples: 4, lod: 1.3, shadowMap: 4096, shadowFar: 4096, ao: true, bloom: true, particleScale: 1 },
};

export function renderPixelRatio(tier: Tier, width: number, height: number, dpr: number, scale = 1): number {
  const cfg = TIERS[tier];
  return scale * Math.min(dpr, cfg.pixelRatioCap, Math.sqrt(cfg.maxPixels / Math.max(1, width * height)));
}

export const TIER_ORDER: Tier[] = ['low', 'medium', 'high', 'ultra'];

/** Share of the tier's resolution (per side) that automatic mode may fall back to, best first. */
export const SCALES = [1, 0.86, 0.74];

/** What automatic mode wants drawn from now on. */
export interface QualityChange {
  tier: Tier;
  scale: number;
  /** The tier itself changed, not just the resolution. */
  tierChanged: boolean;
}

/** A single frame longer than this is a hitch (loading, a compile, a paused tab), not a frame rate. */
const HITCH_S = 0.2;
/** Time after a start, resume or change before frame times count. */
const SETTLE_S = 4;

/** A drop must raise the frame rate at least this much, or it is taken back. */
const GAIN = 1.06;

/**
 * Automatic quality. Resolution goes first, in small steps nobody notices;
 * a tier (which changes shadows and lighting) only goes when the lowest
 * resolution still cannot hold the frame rate. It climbs back the same way.
 *
 * Every drop is a trial. If the frame rate stays where it was, something else
 * is the bottleneck (a slow processor, another program), a worse picture buys
 * nothing, and the drop is undone and not tried again.
 */
export class AutoQuality {
  enabled = true;
  current: Tier = 'medium';
  scale = 1;
  private settle = SETTLE_S;
  private slow = 0;
  private fast = 0;
  /** Tiers that proved too heavy are not tried again this session. */
  private ceiling: number = TIER_ORDER.length - 2;
  /** The drop being tried: what it replaced and the frame rate it has to beat. */
  private trial: { tier: Tier; scale: number; fps: number } | null = null;
  /** Fewer pixels made no difference at this tier. */
  private pixelsFree = false;
  /** Tiers below this one made no difference. */
  private floor = 0;

  reset(): void {
    this.settle = SETTLE_S;
    this.slow = this.fast = 0;
  }

  private change(tierChanged: boolean): QualityChange {
    this.reset();
    return { tier: this.current, scale: this.scale, tierChanged };
  }

  /** Feed one frame; returns the new settings when a change should be applied. */
  evaluate(dt: number, fps: number): QualityChange | null {
    if (!this.enabled || dt > HITCH_S) return null;
    if (this.settle > 0) {
      this.settle -= dt;
      return null;
    }
    const idx = TIER_ORDER.indexOf(this.current);
    const step = SCALES.indexOf(this.scale);
    this.slow = fps < 48 ? this.slow + dt : 0;
    this.fast = fps > 56 ? this.fast + dt : 0;
    if (this.slow > 2) {
      const was = this.trial;
      this.trial = null;
      if (was && fps < was.fps * GAIN) {
        const tierChanged = was.tier !== this.current;
        if (tierChanged) this.floor = TIER_ORDER.indexOf(was.tier);
        this.pixelsFree = true;
        this.current = was.tier;
        this.scale = was.scale;
        return this.change(tierChanged);
      }
      const now = { tier: this.current, scale: this.scale, fps };
      if (!this.pixelsFree && step < SCALES.length - 1) {
        this.trial = now;
        this.scale = SCALES[step + 1];
        return this.change(false);
      }
      if (idx > this.floor) {
        this.trial = now;
        this.pixelsFree = false;
        this.ceiling = Math.min(this.ceiling, idx - 1);
        this.current = TIER_ORDER[idx - 1];
        this.scale = 1;
        return this.change(true);
      }
      this.slow = 0;
    }
    if (this.fast > 8) {
      this.trial = null;
      this.pixelsFree = false;
      if (step > 0) {
        this.scale = SCALES[step - 1];
        return this.change(false);
      }
      if (idx < this.ceiling) {
        // at most 'high' automatically; ultra is opt-in
        this.current = TIER_ORDER[idx + 1];
        return this.change(true);
      }
      this.fast = 0;
    }
    return null;
  }
}
