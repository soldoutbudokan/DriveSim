/**
 * Sky dome: one shader sphere around the camera that paints the atmosphere.
 *
 *  - Clear sky radiance from the physically based sky-view table (SkyLut),
 *    so the blue, the milky horizon and the warm glow around a low sun all
 *    come from the same scattering model that lights the scene.
 *  - The sun disc (limb-darkened, reddened by the air) — left out of the
 *    environment-map bake so paint and glass don't get a second sun.
 *  - A layer of fair-weather cumulus at ~1.5 km: clustered Worley cells with
 *    billowed edges, lit from the sun side with silver linings toward it,
 *    flat greyer bases overhead, fading into the horizon haze. Overcast
 *    weather closes the layer into grey stratus.
 *  - Night: a muddy navy, light-polluted city sky with a sodium glow on the
 *    horizon and on cloud bases, a few stars, and the moon.
 *  - Below the horizon, the distance-haze colour and a ground radiance, so
 *    the same mesh can be baked into the PMREM environment map.
 *
 * Drawn after the opaque scene at the far plane, so pixels hidden behind
 * buildings never run this shader.
 */

import * as THREE from 'three';
import type { SkySystem } from './sky';
import { SUN_E } from './sky';
import { SkyLut, SKY_LUT_MAPPING_GLSL } from '../render/atmosphere';
import { CloudMap, CLOUD_TILE_KM } from '../render/cloudMap';
import { CloudNoise } from '../render/cloudNoise';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at the far plane: only uncovered pixels shade
}
`;

const FRAG = /* glsl */ `
#include <common>
${SKY_LUT_MAPPING_GLSL}
varying vec3 vDir;
uniform sampler2D uSkyLut;
uniform float uSkyScale;
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform vec3 uSunTint;
uniform vec3 uMoonDir;
uniform float uNight;
uniform float uNightSky;
uniform vec3 uNightZenith;
uniform vec3 uNightHorizon;
uniform float uCloudCover;
uniform float uOvercast;
uniform vec2 uCloudOffset;
uniform vec2 uCamXZ;
uniform vec3 uFogSun;
uniform vec3 uFogSide;
uniform vec3 uFogAway;
uniform vec3 uGround;
uniform float uTime;
uniform float uEnvPass;
uniform sampler2D uCloudMap;
uniform highp sampler3D uCloudNoise;
uniform float uCamY;
uniform float uPixelAngle;
const float CLOUD_BASE = 1450.0;
const float CLOUD_TOP = 2650.0;
// shape noise tiles every 2.6 km, erosion detail every 520 m (64 voxels)
const float SHAPE_TILE = 2600.0;
const float DETAIL_TILE = 520.0;
// extinction of dense cumulus, per metre
const float SIGMA = 0.07;
const float CLOUD_TILE = ${(CLOUD_TILE_KM * 1000).toFixed(1)};
const float CLOUD_TEXEL = ${((CLOUD_TILE_KM * 1000) / 1024).toFixed(2)};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }

// weather coverage 0..1 of the cumulus field at a point (metres, wind-moved);
// soft-edged, so the 3D noise (not the map) shapes each cloud's outline
float cloudCover(vec2 xz, float lod) {
  vec2 uv = xz / (CLOUD_TILE * 1.45);
  vec4 m = textureLod(uCloudMap, uv, lod);
  float v = m.r * 0.9 + (m.b - 0.5) * 1.1 + (m.g - 0.5) * 0.16;
  float th = mix(1.3, 0.25, uCloudCover);
  return smoothstep(th - 0.3, th + 0.45, v);
}

// Cumulus density at p (Nubis-style): the weather map says where clouds are
// and how tall; Perlin-Worley noise gives the lobed shape, narrowing with
// height into domes over flat bases; Worley fBm erodes it — a little at the
// base, cauliflower billows on the flanks and top.
float cloudDensity(vec3 p, float lod, bool detail) {
  float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
  if (f < 0.0 || f > 1.0) return 0.0;
  float wc = cloudCover(p.xz, lod);
  if (wc <= 0.0) return 0.0;
  float topH = 0.18 + 0.82 * wc * wc;
  float hf = f / topH;
  if (hf >= 1.0) return 0.0;
  float prof = smoothstep(0.0, 0.035 / topH, hf) * (1.0 - smoothstep(0.25, 1.0, hf));
  vec4 n = textureLod(uCloudNoise, p / vec3(SHAPE_TILE, SHAPE_TILE * 0.6, SHAPE_TILE), lod * 0.6);
  float lowF = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float shape = remap(n.r, lowF - 1.0, 1.0, 0.0, 1.0);
  float base = clamp(remap(shape * prof, 1.0 - wc * 0.8, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (!detail || base <= 0.0) return base;
  vec3 dn = textureLod(uCloudNoise, p / DETAIL_TILE + vec3(0.0, 0.31, 0.0), lod * 0.6).gba;
  float hfn = dn.x * 0.625 + dn.y * 0.25 + dn.z * 0.125;
  hfn = mix(1.0 - hfn, hfn, clamp(hf * 5.0, 0.0, 1.0));
  float ero = mix(0.14, 0.5, clamp(hf * 3.0, 0.0, 1.0));
  return clamp(remap(base, hfn * ero, 1.0, 0.0, 1.0), 0.0, 1.0);
}

// conservative "might there be cloud here" test for the coarse steps: the
// shape before erosion, with a margin so thin edges are not stepped over
bool cloudNear(vec3 p, float lod) {
  float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
  if (f < 0.0 || f > 1.0) return false;
  float wc = cloudCover(p.xz, lod);
  if (wc <= 0.0) return false;
  float topH = 0.18 + 0.82 * wc * wc;
  float hf = f / topH;
  if (hf >= 1.0) return false;
  float prof = smoothstep(0.0, 0.035 / topH, hf) * (1.0 - smoothstep(0.25, 1.0, hf));
  vec4 n = textureLod(uCloudNoise, p / vec3(SHAPE_TILE, SHAPE_TILE * 0.6, SHAPE_TILE), lod * 0.6 + 1.0);
  float lowF = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float shape = remap(n.r, lowF - 1.0, 1.0, 0.0, 1.0);
  return shape * prof > 1.0 - wc * 0.8 - 0.12;
}

float hg(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5);
}

vec3 hazeColor(vec3 d) {
  vec2 sh = uSunDir.xz;
  vec2 dh = d.xz;
  float ls = length(sh);
  float ld = length(dh);
  float cs = (ls > 1e-4 && ld > 1e-4) ? dot(sh / ls, dh / ld) : 0.0;
  return cs > 0.0 ? mix(uFogSide, uFogSun, cs) : mix(uFogSide, uFogAway, -cs);
}

void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  float yc = max(y, 0.0);

  // --- clear sky ---
  vec3 sky = texture2D(uSkyLut, skyLutUv(vec3(d.x, max(y, 0.0), d.z), uSunDir)).rgb * uSkyScale;
  // overcast greys it out
  float skyLum = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  sky = mix(sky, vec3(0.80, 0.83, 0.86) * skyLum * 0.62, clamp(uOvercast * 1.4, 0.0, 1.0));
  // the light-polluted night sky
  vec3 night = mix(uNightHorizon, uNightZenith, pow(yc, 0.45));
  sky += night * uNightSky;

  float mu = dot(d, uSunDir);
  // --- sun disc: 0.27° radius, limb darkening ---
  if (uEnvPass < 0.5) {
    float cosR = 0.999989;
    if (mu > cosR - 0.000006) {
      float r = sqrt(max(0.0, 1.0 - mu * mu)) / sqrt(1.0 - cosR * cosR);
      float limb = 1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - min(r, 1.0) * min(r, 1.0))));
      float edge = 1.0 - smoothstep(0.9, 1.05, r);
      sky += uSunTint * 90.0 * limb * edge * (1.0 - uOvercast) * step(-0.01, y);
    }
  }

  // --- stars (few: it's a city) and moon ---
  if (uEnvPass < 0.5) {
    vec3 p = d * 160.0;
    vec3 ip = floor(p);
    vec3 fp = p - ip;
    float h = hash13(ip);
    if (h > 0.985) {
      vec3 off = hash33(ip + 7.0) * 0.8 + 0.1;
      float bright = (h - 0.985) / 0.015;
      float tw = 0.8 + 0.2 * sin(uTime * (1.5 + bright * 3.0) + h * 40.0);
      float star = smoothstep(0.07, 0.0, length(fp - off)) * bright * bright * tw;
      sky += vec3(0.85, 0.9, 1.0) * star * 0.25 * uNight * smoothstep(0.08, 0.3, y) * (1.0 - uOvercast);
    }
  }
  {
    float md = dot(d, uMoonDir);
    float mdisc = smoothstep(0.99985, 0.99992, md);
    float mglow = pow(max(md, 0.0), 400.0) * 0.06 + pow(max(md, 0.0), 40.0) * 0.01;
    sky += vec3(0.75, 0.8, 0.9) * (mdisc * 0.9 + mglow) * uNight * (1.0 - uOvercast * 0.9);
  }

  // --- cumulus: ray-marched volume between 1.45 and 2.65 km ---
  if (y > 0.008) {
    vec3 zen = texture2D(uSkyLut, vec2(0.5, 1.0)).rgb * uSkyScale;
    vec3 wind = vec3(uCloudOffset.x, 0.0, uCloudOffset.y) * (CLOUD_TILE * 1.45);
    vec3 cam = vec3(uCamXZ.x, uCamY, uCamXZ.y) + wind;
    float tB = (CLOUD_BASE - uCamY) / y;
    float tT = min((CLOUD_TOP - uCamY) / y, tB + 9000.0);
    float trans = 1.0;
    vec3 acc = vec3(0.0);
    float tW = 0.0;
    float wSum = 0.0;
    if (tB < 50000.0) {
      // coarse steps through clear air; on entering a cloud, back up and
      // march it in fine steps (so edges stay soft instead of banding)
      float span = tT - tB;
      float dtC = span / (uEnvPass > 0.5 ? 12.0 : 28.0);
      float dtF = clamp(span / 90.0, 14.0, 60.0) * (uEnvPass > 0.5 ? 3.0 : 1.0);
      float jit = hash12(floor(gl_FragCoord.xy));
      // phase: forward lobe for silver linings, back lobe for sunlit faces
      float ph0 = mix(hg(mu, 0.7), hg(mu, -0.25), 0.45);
      float ph1 = mix(hg(mu, 0.35), hg(mu, -0.12), 0.45);
      float ph2 = mix(hg(mu, 0.17), hg(mu, -0.06), 0.45);
      vec3 sunL = uSunLight * 0.3;
      vec3 ambTop = zen * 1.05 + uNightHorizon * 1.6 * uNightSky;
      vec3 ambBot = zen * 0.3 + uGround * 0.55 + uNightHorizon * 1.2 * uNightSky;
      float lod = clamp(log2(max(tB * uPixelAngle / max(y, 0.05), 1.0) / (SHAPE_TILE / 64.0)) + 1.0, 0.0, 5.0);
      float t = tB + jit * dtC;
      float fine = 0.0;
      for (int i = 0; i < 110; i++) {
        if (t > tT) break;
        vec3 p = cam + d * t;
        if (fine <= 0.0) {
          // cheap probe: shape only
          if (cloudNear(p, lod)) {
            fine = 30.0;
            t = max(tB, t - dtC) + jit * dtF;
          } else t += dtC;
          continue;
        }
        float dens = cloudDensity(p, lod, true);
        if (dens < 0.004) {
          fine -= 1.0;
          t += dtF;
          continue;
        }
        fine = 30.0;
        // optical depth toward the sun: four taps, widening
        float od = cloudDensity(p + uSunDir * 9.0, lod, true) * 16.0;
        od += cloudDensity(p + uSunDir * 30.0, lod + 0.5, false) * 40.0;
        od += cloudDensity(p + uSunDir * 95.0, lod + 0.5, false) * 85.0;
        od += cloudDensity(p + uSunDir * 210.0, lod + 1.0, false) * 150.0;
        od += cloudDensity(p + uSunDir * 420.0, lod + 1.5, false) * 270.0;
        od *= SIGMA;
        // multiple scattering as three octaves (Wrenninge)
        float sc = exp(-od) * ph0 + 0.5 * exp(-od * 0.35) * ph1 + 0.25 * exp(-od * 0.12) * ph2;
        // powder: thin edges facing away from the sun scatter less back at you
        sc *= mix(1.0, 1.0 - exp(-dens * 6.0), 0.6 * (1.0 - max(mu, 0.0)));
        float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
        vec3 amb = mix(ambBot, ambTop, smoothstep(0.0, 0.7, f)) * (0.6 + 0.4 * exp(-od * 0.2));
        vec3 src = sunL * sc + amb;
        float Ts = exp(-dens * SIGMA * dtF);
        float a = trans * (1.0 - Ts);
        acc += a * src;
        tW += a * t;
        wSum += a;
        trans *= Ts;
        if (trans < 0.02) break;
        t += dtF;
      }
    }
    float alpha = 1.0 - trans;
    if (alpha > 0.001) {
      vec3 cc = acc / alpha;
      cc = mix(cc, vec3(0.80, 0.83, 0.86) * skyLum * 0.6, clamp(uOvercast * 1.3, 0.0, 1.0));
      float tm = tW / max(wSum, 1e-5);
      float ap = 1.0 - exp(-tm / 19000.0);
      cc = mix(cc, sky, ap * 0.9);
      alpha *= smoothstep(0.008, 0.045, y) * (1.0 - smoothstep(32000.0, 50000.0, tm));
      sky = mix(sky, cc, alpha);
    }
    // overcast / fog / rain: a closed stratus deck with gentle texture
    float strat = smoothstep(0.2, 0.85, uOvercast);
    if (strat > 0.0) {
      vec2 sp = (uCamXZ + d.xz * (1200.0 / max(y, 0.02))) / 1000.0;
      float n = texture2D(uCloudMap, sp / CLOUD_TILE + uCloudOffset * 0.05).b;
      vec3 deck = vec3(0.80, 0.83, 0.86) * skyLum * (0.5 + 0.25 * n);
      sky = mix(sky, deck, strat * smoothstep(0.0, 0.08, y));
    }
  }

  // --- horizon haze and ground ---
  vec3 haze = hazeColor(d);
  vec3 col = mix(haze, sky, smoothstep(-0.005, 0.045, y));
  if (y < 0.0) col = mix(haze, uGround, smoothstep(-0.01, -0.25, y));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly lut = new SkyLut();
  readonly clouds = new CloudMap();
  readonly cloudNoise = new CloudNoise();
  /** Radians per screen pixel of the main camera (cloud texture LOD). */
  pixelAngle = 0.0012;
  private envScene = new THREE.Scene();
  private envMesh: THREE.Mesh;
  private envMaterial: THREE.ShaderMaterial;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envHour = -99;
  private envOvercast = -1;
  private cloudOffset = new THREE.Vector2(0, 0);
  private camXZ = new THREE.Vector2();
  /** Cloud cover 0..1 (weather drives this). */
  cloudCover = 0.35;
  overcast = 0;

  constructor() {
    const uniforms = {
      uSkyLut: { value: this.lut.target.texture },
      uSkyScale: { value: SUN_E },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunLight: { value: new THREE.Color(1, 1, 1) },
      uSunTint: { value: new THREE.Color(1, 1, 1) },
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
      uNight: { value: 0 },
      uNightSky: { value: 0 },
      uNightZenith: { value: new THREE.Color(0x0b0e17) },
      uNightHorizon: { value: new THREE.Color(0x2a211f) },
      uCloudCover: { value: 0.35 },
      uOvercast: { value: 0 },
      uCloudOffset: { value: this.cloudOffset },
      uCamXZ: { value: this.camXZ },
      uFogSun: { value: new THREE.Color() },
      uFogSide: { value: new THREE.Color() },
      uFogAway: { value: new THREE.Color() },
      uGround: { value: new THREE.Color(0x30302c) },
      uTime: { value: 0 },
      uEnvPass: { value: 0 },
      uCloudMap: { value: this.clouds.target.texture },
      uCloudNoise: { value: this.cloudNoise.texture },
      uCamY: { value: 2 },
      uPixelAngle: { value: 0.0012 },
    };
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms,
    });
    const geo = new THREE.SphereGeometry(1, 64, 32);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.scale.setScalar(1400);
    this.mesh.frustumCulled = false;
    // after the opaque scene (early-z rejects covered pixels), before transparents
    this.mesh.renderOrder = 1e6;
    this.mesh.name = 'sky';
    // the env bake shares every uniform except the pass flag
    this.envMaterial = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: { ...uniforms, uEnvPass: { value: 1 }, uPixelAngle: { value: 0.02 } },
    });
    this.envMesh = new THREE.Mesh(geo, this.envMaterial);
    this.envMesh.scale.setScalar(40);
    this.envScene.add(this.envMesh);
  }

  update(dt: number, camX: number, camY: number, camZ: number, sky: SkySystem, _sunPos: THREE.Vector3, _moonPos: THREE.Vector3, _fog: THREE.Color, renderer?: THREE.WebGLRenderer): void {
    const u = this.material.uniforms;
    this.mesh.position.set(camX, camY, camZ);
    u.uSunDir.value.copy(sky.sunDir);
    u.uSkyScale.value = sky.skyScale;
    u.uMoonDir.value.copy(sky.moonDir);
    u.uSunLight.value.copy(sky.sunLight);
    // disc colour: the sunlight colour, brightness kept for bloom
    u.uSunTint.value.copy(sky.palette.sunColor).multiplyScalar(Math.min(1, sky.palette.sunIntensity / SUN_E) + 0.02);
    u.uNight.value = sky.nightFactor;
    u.uNightSky.value = sky.nightSky;
    u.uCloudCover.value = this.cloudCover;
    u.uOvercast.value = this.overcast;
    u.uFogSun.value.copy(sky.fogSun);
    u.uFogSide.value.copy(sky.fogSide);
    u.uFogAway.value.copy(sky.fogAway);
    // what the city below reflects back up: sunlit + skylit asphalt/concrete/roofs (~18 % albedo)
    const g = u.uGround.value as THREE.Color;
    const e = sky.palette.sunIntensity * Math.max(0, sky.sunDir.y) + 0.9 * (0.2126 * sky.palette.zenith.r + 0.7152 * sky.palette.zenith.g + 0.0722 * sky.palette.zenith.b) * Math.PI;
    g.setRGB(0.19, 0.18, 0.165).multiplyScalar(e / Math.PI).add(new THREE.Color(0x0a0807).multiplyScalar(sky.nightFactor));
    u.uTime.value += dt;
    // prevailing westerlies: the layer drifts toward the east-north-east
    this.cloudOffset.x -= dt * (8 / (CLOUD_TILE_KM * 1000));
    this.cloudOffset.y += dt * (2 / (CLOUD_TILE_KM * 1000));
    this.camXZ.set(camX, camZ);
    u.uCamY.value = camY;
    u.uPixelAngle.value = this.pixelAngle;
    if (renderer) {
      this.clouds.ensure(renderer);
      this.cloudNoise.ensure(renderer);
      this.lut.update(renderer, sky.sunDir);
    }
  }

  /**
   * Bake the dome into a PMREM environment when the light has moved enough.
   * Returns the (possibly unchanged) environment texture.
   */
  /** Draw the dome with its environment material (no sun disc) — for reflection probes. */
  useEnvMaterial(env: boolean): void {
    this.mesh.material = env ? this.envMaterial : this.material;
  }

  refreshEnvironment(renderer: THREE.WebGLRenderer, sky: SkySystem, force = false): THREE.Texture | null {
    const moved = Math.abs(sky.hour - this.envHour) > 0.06 || Math.abs(this.overcast - this.envOvercast) > 0.06;
    if (!force && this.envTarget && !moved) return this.envTarget.texture;
    this.lut.update(renderer, sky.sunDir, force);
    this.clouds.ensure(renderer);
    this.cloudNoise.ensure(renderer);
    this.envMesh.position.set(0, 0, 0);
    this.pmrem ??= new THREE.PMREMGenerator(renderer);
    const prev = this.envTarget;
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.0, 0.1, 100);
    prev?.dispose();
    this.envHour = sky.hour;
    this.envOvercast = this.overcast;
    return this.envTarget.texture;
  }
}
