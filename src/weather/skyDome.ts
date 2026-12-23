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
uniform float uCamY;
uniform float uPixelAngle;
const float CLOUD_BASE = 1450.0;
const float CLOUD_TOP = 2450.0;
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
// heap height 0..1 of the cumulus field at a point (metres)
float cloudHeap(vec2 xz, float lod) {
  vec2 uv = xz / (CLOUD_TILE * 1.45) + uCloudOffset;
  vec4 m = textureLod(uCloudMap, uv, lod);
  float g2 = textureLod(uCloudMap, uv * 3.7 + 0.21, lod + 1.9).g;
  float v = m.r * 0.9 + (m.b - 0.5) * 1.1 + (m.g - 0.5) * 0.16 + (g2 - 0.5) * 0.07;
  float th = mix(1.3, 0.25, uCloudCover);
  return clamp((v - th) / 0.8, 0.0, 1.0);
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

  // --- cumulus layer: dome-shaped heaps between 1.45 and 2.45 km ---
  // March the slab along the view ray; a point is inside a cloud when its
  // height in the slab is below the local heap height, so heaps have flat
  // bases and rounded tops, and low on the horizon you see their flanks.
  if (y > 0.008) {
    vec3 zen = texture2D(uSkyLut, vec2(0.5, 1.0)).rgb * uSkyScale;
    vec3 sunH = vec3(uSunDir.x, 0.0, uSunDir.z);
    float sl = length(sunH);
    vec2 toSun = sl > 1e-4 ? sunH.xz / sl : vec2(1.0, 0.0);
    float fwd = pow(max(mu, 0.0), 8.0);
    float tB = (CLOUD_BASE - uCamY) / y;
    float tT = min((CLOUD_TOP - uCamY) / y, tB + 24000.0);
    float trans = 1.0;
    vec3 acc = vec3(0.0);
    float tFirst = -1.0;
    if (tB < 60000.0) {
      const int N = 36;
      float dt = (tT - tB) / float(N);
      float stepA = 1.0 - exp(-dt / 70.0);
      // interleaved gradient noise: breaks step banding into a fine, stable dither
      float ign = 0.25 + 0.5 * hash12(floor(gl_FragCoord.xy));
      for (int i = 0; i < N; i++) {
        float t = tB + (float(i) + ign) * dt;
        vec3 p = vec3(uCamXZ.x, uCamY, uCamXZ.y) + d * t;
        float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
        float lod = clamp(log2(max(t * uPixelAngle / max(y, 0.05), 1.0) / CLOUD_TEXEL), 0.0, 7.0);
        float h = cloudHeap(p.xz, lod);
        // rounded tops, steep flanks, flat base
        float top = sqrt(h) * 0.95;
        float dens = smoothstep(0.0, 0.2 + 0.03 * lod, top - f);
        if (dens < 0.003) continue;
        // sunlit flank: does the heap thin out toward the sun here?
        float hs = cloudHeap(p.xz + toSun * 160.0, lod);
        float flank = clamp((h - hs) * 3.0, -1.0, 1.0);
        float lit = clamp(0.12 + 0.95 * f + 0.55 * flank, 0.0, 1.0);
        lit = lit * lit * (3.0 - 2.0 * lit);
        vec3 sunC = uSunLight * 0.42 * lit * (0.8 + 1.6 * fwd * (0.25 + (1.0 - dens)));
        vec3 amb = zen * mix(0.5, 1.0, f) + uGround * 0.3 * (1.0 - f);
        vec3 c = sunC + amb * 0.8 + uNightHorizon * 1.8 * uNightSky * (1.0 - 0.5 * f);
        float a = dens * stepA;
        if (tFirst < 0.0) tFirst = t;
        acc += trans * a * c;
        trans *= 1.0 - a;
        if (trans < 0.03) break;
      }
    }
    float alpha = 1.0 - trans;
    if (alpha > 0.001) {
      vec3 cc = acc / alpha;
      cc = mix(cc, vec3(0.80, 0.83, 0.86) * skyLum * 0.6, clamp(uOvercast * 1.3, 0.0, 1.0));
      float ap = 1.0 - exp(-tFirst / 17000.0);
      cc = mix(cc, sky, ap * 0.92);
      alpha *= smoothstep(0.008, 0.045, y) * (1.0 - smoothstep(30000.0, 58000.0, tFirst));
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
      this.lut.update(renderer, sky.sunDir);
    }
  }

  /**
   * Bake the dome into a PMREM environment when the light has moved enough.
   * Returns the (possibly unchanged) environment texture.
   */
  refreshEnvironment(renderer: THREE.WebGLRenderer, sky: SkySystem, force = false): THREE.Texture | null {
    const moved = Math.abs(sky.hour - this.envHour) > 0.06 || Math.abs(this.overcast - this.envOvercast) > 0.06;
    if (!force && this.envTarget && !moved) return this.envTarget.texture;
    this.lut.update(renderer, sky.sunDir, force);
    this.clouds.ensure(renderer);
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
