/**
 * Day/night cycle over downtown Toronto in early October.
 *
 * The sun follows the real solar path for the city (see render/solar.ts) and
 * everything it lights is derived from one physically based sky model
 * (render/atmosphere.ts): the colour and strength of direct sunlight after it
 * crosses the air, the sky the dome paints, the horizon colours that tint the
 * distance haze, and the ambient light. Night is a dim, light-polluted city
 * sky (muddy navy overhead, sodium-orange glow on the horizon) with moonlight.
 *
 * The night factor drives streetlights, windows and auto-headlights.
 */

import * as THREE from 'three';
import { clamp01, lerp } from '../core/math';
import { sunAt, makeSunState } from '../render/solar';
import { skyColor, sunlightColor, horizonReference } from '../render/atmosphere';

export interface Palette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
}

/** Engine irradiance of the sun above the atmosphere (scene-linear units). */
export const SUN_E = 3.4;

type V3 = [number, number, number];

const NIGHT_ZENITH = new THREE.Color(0x090c15);
const NIGHT_HORIZON = new THREE.Color(0x1f1c1f); // city sky glow
const NIGHT_HEMI_SKY = new THREE.Color(0x1c2436);
const NIGHT_HEMI_GROUND = new THREE.Color(0x1a1612);
const OVERCAST_TINT = new THREE.Color(0xc4cad0);

function smooth(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export class SkySystem {
  /** Local clock hour 0..24 (EDT). */
  hour = 15.25;
  /** Sim-hours advanced per real second when cycling (0 = fixed). */
  cycleSpeed = 0;
  nightFactor = 0;
  /** 0..1 cloud dimming from the weather (rain/fog/snow overcast). */
  overcast = 0;
  /** Current sun / moon world positions (updated every frame, around the player). */
  readonly sunPos = new THREE.Vector3();
  readonly moonPos = new THREE.Vector3();
  /** Unit vector toward the sun. */
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly moonDir = new THREE.Vector3();
  sunAltitudeDeg = 45;
  /** Horizon haze colours toward / across / away from the sun (scene-linear, include night glow). */
  readonly fogSun = new THREE.Color();
  readonly fogSide = new THREE.Color();
  readonly fogAway = new THREE.Color();
  /** Ground-level direct sunlight (colour × intensity) used by the clouds. */
  readonly sunLight = new THREE.Color();
  /** Weight of the night sky (city glow, stars) in the dome. */
  nightSky = 0;
  /**
   * Twilight adaptation: below the horizon the clear sky's radiance falls
   * ~10x every few degrees, but eyes (and cameras) adapt, so dusk still reads
   * as a luminous blue sky with a glowing west. The sky (and the ambient it
   * provides) is scaled up to a perceived-brightness curve; direct lights and
   * streetlights are not.
   */
  skyGain = 1;
  /** SUN_E × skyGain: what the dome multiplies the sky table by. */
  skyScale = SUN_E;

  private sun = makeSunState();
  private lastKey = '';
  private readonly cur: Palette = {
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    fog: new THREE.Color(),
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 0,
  };
  private v: V3 = [0, 0, 0];
  private c: V3 = [0, 0, 0];
  private tmp = new THREE.Color();

  get palette(): Palette {
    return this.cur;
  }

  setPreset(preset: 'day' | 'dusk' | 'night' | 'dawn' | 'cycle'): void {
    this.cycleSpeed = 0;
    switch (preset) {
      case 'day': this.hour = 15.25; break; // sun ~34° up in the south-west
      case 'dusk': this.hour = 19.1; break; // ~3° below the horizon, glow in the west
      case 'night': this.hour = 22.5; break;
      case 'dawn': this.hour = 7.2; break; // just before sunrise
      case 'cycle':
        this.hour = 10;
        this.cycleSpeed = 24 / (60 * 14); // full day in ~14 minutes
        break;
    }
  }

  /** Recompute the light/sky colours for the current sun (cheap; skipped when nothing moved). */
  private recompute(): void {
    const s = sunAt(this.hour, this.sun);
    this.sunDir.set(s.dir.x, s.dir.y, s.dir.z);
    this.sunAltitudeDeg = s.altitudeDeg;
    const sd: V3 = [s.dir.x, s.dir.y, s.dir.z];
    const alt = s.altitudeDeg;
    const oc = this.overcast;
    const p = this.cur;

    // night weight: streetlights come on around sunset, full night by -7°
    this.nightFactor = smooth(3, -7, alt);
    this.nightSky = smooth(1, -9, alt);

    // twilight adaptation (see skyGain)
    const refY = horizonReference(sd[1]) * SUN_E;
    const target = alt >= 8 ? refY : alt >= 0 ? lerp(0.16, refY, smooth(0, 8, alt)) : alt >= -3 ? lerp(0.09, 0.16, (alt + 3) / 3) : alt >= -6 ? lerp(0.035, 0.09, (alt + 6) / 3) : lerp(0.006, 0.035, clamp01((alt + 10) / 4));
    this.skyGain = Math.min(600, Math.max(1, target / Math.max(refY, 1e-9)));
    this.skyScale = SUN_E * this.skyGain;

    // direct sun
    sunlightColor(sd, this.c);
    const lumT = 0.2126 * this.c[0] + 0.7152 * this.c[1] + 0.0722 * this.c[2];
    const disc = smooth(-0.9, 0.6, alt); // the disc sinking below the horizon
    const sunI = SUN_E * lumT * disc * (1 - 0.93 * oc);
    if (lumT > 1e-6) p.sunColor.setRGB(this.c[0] / lumT, this.c[1] / lumT, this.c[2] / lumT);
    p.sunIntensity = sunI;
    this.sunLight.copy(p.sunColor).multiplyScalar(sunI);

    // sky colours at a few directions (sky model is relative to the sun's azimuth)
    const dir = (elDeg: number, azDeg: number): V3 => {
      const e = (elDeg * Math.PI) / 180;
      const a = (azDeg * Math.PI) / 180;
      // sun azimuth frame: rotate (cos a, ·, sin a) by the sun's horizontal direction
      const h = Math.hypot(sd[0], sd[2]) || 1;
      const sx = sd[0] / h;
      const sz = sd[2] / h;
      const x = Math.cos(a);
      const z = Math.sin(a);
      this.v[0] = (x * sx - z * sz) * Math.cos(e);
      this.v[1] = Math.sin(e);
      this.v[2] = (x * sz + z * sx) * Math.cos(e);
      return this.v;
    };
    const set = (out: THREE.Color, elDeg: number, azDeg: number, nightMix: THREE.Color): void => {
      skyColor(dir(elDeg, azDeg), sd, this.c);
      const k = this.skyScale;
      out.setRGB(this.c[0] * k, this.c[1] * k, this.c[2] * k);
      // overcast: a flat grey at a fraction of the clear horizon brightness
      if (oc > 0) {
        const l = 0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b;
        this.tmp.copy(OVERCAST_TINT).multiplyScalar((l * 0.55 + 0.002) / 0.58);
        out.lerp(this.tmp, Math.min(1, oc * 1.4));
      }
      if (oc > 0 && this.nightSky > 0) out.add(this.tmp.setRGB(0.042, 0.036, 0.034).multiplyScalar(oc * 1.6 * this.nightSky));
      out.r += nightMix.r * this.nightSky;
      out.g += nightMix.g * this.nightSky;
      out.b += nightMix.b * this.nightSky;
    };
    set(this.fogSun, 2, 0, NIGHT_HORIZON);
    set(this.fogSide, 2, 90, NIGHT_HORIZON);
    set(this.fogAway, 2, 180, NIGHT_HORIZON);
    set(p.zenith, 90, 0, NIGHT_ZENITH);
    set(p.horizon, 6, 90, NIGHT_HORIZON);
    p.fog.copy(this.fogSide).lerp(this.fogAway, 0.5);

    // ambient: the sky dome's environment map carries most of it by day;
    // the hemisphere light is a small fill (and the main fill at night)
    const day = 1 - this.nightFactor;
    p.hemiSky.copy(p.zenith).lerp(p.horizon, 0.5).lerp(NIGHT_HEMI_SKY, this.nightFactor);
    // shaded pavement photographs only slightly cool
    p.hemiSky.lerp(this.tmp.setScalar(0.2126 * p.hemiSky.r + 0.7152 * p.hemiSky.g + 0.0722 * p.hemiSky.b), 0.45 * day);
    p.hemiGround.setRGB(0.36, 0.33, 0.29).multiplyScalar(0.05 + 0.3 * day).lerp(NIGHT_HEMI_GROUND, this.nightFactor);
    p.hemiIntensity = lerp(0.17, 0.3, day) * (1 - 0.2 * oc);
  }

  update(
    dt: number,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    moon: THREE.DirectionalLight,
    hemi: THREE.HemisphereLight,
    playerX: number,
    playerZ: number,
  ): void {
    this.hour = (this.hour + this.cycleSpeed * dt + 24) % 24;
    const key = `${this.hour.toFixed(4)}|${this.overcast.toFixed(3)}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.recompute();
    }
    const p = this.cur;

    const r = 400;
    this.sunPos.set(playerX + this.sunDir.x * r, this.sunDir.y * r, playerZ + this.sunDir.z * r);
    sun.position.copy(this.sunPos);
    sun.color.copy(p.sunColor);
    sun.intensity = p.sunIntensity;
    sun.castShadow = p.sunIntensity > 0.05;

    // a waxing gibbous moon high in the south-east at night
    this.moonDir.set(0.45, 0.62, 0.64).normalize();
    moon.intensity = this.nightFactor * 0.22 * (1 - 0.8 * this.overcast);
    moon.color.setRGB(0.62, 0.7, 0.9);
    this.moonPos.set(playerX + this.moonDir.x * r, this.moonDir.y * r, playerZ + this.moonDir.z * r);
    moon.position.copy(this.moonPos);
    moon.target.position.set(playerX, 0, playerZ);

    hemi.color.copy(p.hemiSky);
    hemi.groundColor.copy(p.hemiGround);
    hemi.intensity = p.hemiIntensity;

    if (scene.background instanceof THREE.Color) scene.background.copy(p.fog);
    if (scene.fog) scene.fog.color.copy(p.fog);
  }
}
