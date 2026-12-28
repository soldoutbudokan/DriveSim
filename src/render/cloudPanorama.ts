/**
 * Clouds, ray-marched into a sky panorama instead of on screen.
 *
 * Fair-weather cumulus sit 1.5 km up and drift a few metres a second, so
 * there is no need to march them for every pixel of every frame. The layer
 * is rendered into an azimuth x elevation panorama one narrow strip per
 * frame, into the back one of two textures, and swapped in when the sweep is
 * complete. That buys enough samples per ray for soft, grain-free edges at a
 * small fraction of the cost.
 *
 * rgb: light scattered toward the eye (premultiplied), a: transmittance.
 */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { CloudNoise } from './cloudNoise';
import { CLOUD_TILE_KM } from './cloudMap';

/** Direction -> panorama uv: rows bunch toward the horizon, where the layer is most compressed. */
export const CLOUD_PANO_UV_GLSL = /* glsl */ `
vec2 cloudPanoUv(vec3 d) {
  return vec2(atan(d.z, d.x) / 6.28318530718 + 0.5, sqrt(clamp(d.y, 0.0, 1.0)));
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSkyLut;
uniform sampler2D uCloudMap;
uniform highp sampler3D uCloudNoise;
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform float uSkyScale;
uniform float uNightSky;
uniform vec3 uNightHorizon;
uniform vec3 uGround;
uniform float uCloudCover;
uniform vec2 uCloudOffset;
uniform vec2 uCamXZ;
uniform float uTexel;
const float CLOUD_BASE = 1450.0;
const float CLOUD_TOP = 2550.0;
const float SHAPE_TILE = 2300.0;
const float DETAIL_TILE = 610.0;
// extinction of dense cumulus, per metre
const float SIGMA = 0.045;
const float CLOUD_TILE = ${(CLOUD_TILE_KM * 1000).toFixed(1)};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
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
  p.xz += vec2(0.75, 0.25) * f * 620.0; // wind shear leans the towers
  float wc = cloudCover(p.xz, lod);
  if (wc <= 0.0) return 0.0;
  float topH = 0.2 + 0.62 * wc * wc * wc;
  float hf = f / topH;
  if (hf >= 1.0) return 0.0;
  float prof = smoothstep(0.0, 0.035 / topH, hf) * (1.0 - smoothstep(0.25, 1.0, hf));
  vec4 n = textureLod(uCloudNoise, p / vec3(SHAPE_TILE, SHAPE_TILE * 0.6, SHAPE_TILE), lod * 0.6);
  float lowF = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float shape = remap(n.r, lowF - 1.0, 1.0, 0.0, 1.0);
  float base = clamp(remap(shape * prof, 1.0 - wc * 0.95, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (!detail || base <= 0.0) return base;
  vec3 dn = textureLod(uCloudNoise, p / DETAIL_TILE + vec3(0.0, 0.31, 0.0), lod * 0.6).gba;
  vec3 dn2 = textureLod(uCloudNoise, p / 173.0 + vec3(0.37, 0.0, 0.61), lod * 0.6).gba;
  float hfn = dn.x * 0.5 + dn.y * 0.22 + dn.z * 0.1 + (dn2.x * 0.6 + dn2.y * 0.4) * 0.26;
  hfn = mix(1.0 - hfn, hfn, clamp(hf * 5.0, 0.0, 1.0));
  float ero = mix(0.34, 0.74, clamp(hf * 2.5, 0.0, 1.0));
  float dens = clamp(remap(base, hfn * ero, 1.0, 0.0, 1.0), 0.0, 1.0);
  // thin, wispy margins around a dense core
  return dens * smoothstep(0.0, 0.16, dens) * 1.5;
}

// conservative "might there be cloud here" test for the coarse steps: the
// shape before erosion, with a margin so thin edges are not stepped over
bool cloudNear(vec3 p, float lod) {
  float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
  if (f < 0.0 || f > 1.0) return false;
  p.xz += vec2(0.75, 0.25) * f * 620.0; // wind shear leans the towers
  float wc = cloudCover(p.xz, lod);
  if (wc <= 0.0) return false;
  float topH = 0.2 + 0.62 * wc * wc * wc;
  float hf = f / topH;
  if (hf >= 1.0) return false;
  float prof = smoothstep(0.0, 0.035 / topH, hf) * (1.0 - smoothstep(0.25, 1.0, hf));
  vec4 n = textureLod(uCloudNoise, p / vec3(SHAPE_TILE, SHAPE_TILE * 0.6, SHAPE_TILE), lod * 0.6 + 1.0);
  float lowF = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float shape = remap(n.r, lowF - 1.0, 1.0, 0.0, 1.0);
  return shape * prof > 1.0 - wc * 0.95 - 0.1;
}

float hg(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5);
}


// thin high cirrus: fibrous streaks combed along the jet stream
float cirrus(vec3 d) {
  vec2 q = d.xz / max(d.y, 0.05) * 6.0;
  float ca = 0.88, sa = 0.47;
  vec2 r = vec2(q.x * ca + q.y * sa, -q.x * sa + q.y * ca);
  vec2 uv = r / vec2(64.0, 15.0) + uCloudOffset * 0.7;
  vec2 warp = texture2D(uCloudMap, r / 90.0).bg - 0.5;
  float a = texture2D(uCloudMap, uv + warp * 0.16).b;
  float f = texture2D(uCloudMap, uv * vec2(1.7, 5.0) + warp * 0.3).g;
  float band = texture2D(uCloudMap, r / 210.0 + 0.31).b;
  return smoothstep(0.42, 0.85, a) * smoothstep(0.35, 0.65, band) * (0.35 + 0.65 * f) * smoothstep(0.06, 0.3, d.y);
}

void main() {
  float az = (vUv.x - 0.5) * 6.28318530718;
  float y = max(vUv.y * vUv.y, 0.004);
  float h = sqrt(max(0.0, 1.0 - y * y));
  vec3 d = vec3(cos(az) * h, y, sin(az) * h);
  float mu = dot(d, uSunDir);
  vec3 zen = texture2D(uSkyLut, vec2(0.5, 1.0)).rgb * uSkyScale;
  vec3 wind = vec3(uCloudOffset.x, 0.0, uCloudOffset.y) * (CLOUD_TILE * 1.45);
  vec3 cam = vec3(uCamXZ.x, 2.0, uCamXZ.y) + wind;
  float tB = CLOUD_BASE / y;
  float tT = min(CLOUD_TOP / y, tB + 9000.0);
  float trans = 1.0;
  vec3 acc = vec3(0.0);
  float far = 1.0 - smoothstep(30000.0, 50000.0, tB);
  if (far > 0.0) {
    float span = tT - tB;
    float dtC = span / 40.0;
    float dtF = clamp(span / 120.0, 9.0, 45.0);
    float jit = hash12(gl_FragCoord.xy);
    float ph0 = mix(hg(mu, 0.7), hg(mu, -0.25), 0.45);
    float ph1 = mix(hg(mu, 0.35), hg(mu, -0.12), 0.45);
    float ph2 = mix(hg(mu, 0.17), hg(mu, -0.06), 0.45);
    vec3 sunL = uSunLight * 0.3;
    vec3 ambTop = zen * 1.15 + uNightHorizon * 1.6 * uNightSky;
    vec3 ambBot = zen * 0.5 + uGround * 0.6 + uNightHorizon * 1.2 * uNightSky;
    float lod = clamp(log2(max(tB * uTexel, 1.0) / (SHAPE_TILE / 64.0)) + 0.5, 0.0, 5.0);
    float t = tB + jit * dtC;
    float fine = 0.0;
    for (int i = 0; i < 170; i++) {
      if (t > tT) break;
      vec3 p = cam + d * t;
      if (fine <= 0.0) {
        if (cloudNear(p, lod)) {
          fine = 24.0;
          t = max(tB, t - dtC) + jit * dtF;
        } else t += dtC;
        continue;
      }
      float dens = cloudDensity(p, lod, true);
      if (dens < 0.003) {
        fine -= 1.0;
        t += dtF;
        continue;
      }
      fine = 24.0;
      float od = cloudDensity(p + uSunDir * 9.0, lod, true) * 16.0;
      od += cloudDensity(p + uSunDir * 30.0, lod, true) * 40.0;
      od += cloudDensity(p + uSunDir * 95.0, lod + 0.5, false) * 85.0;
      od += cloudDensity(p + uSunDir * 210.0, lod + 1.0, false) * 150.0;
      od += cloudDensity(p + uSunDir * 420.0, lod + 1.5, false) * 270.0;
      od *= SIGMA;
      // multiple scattering as three octaves (Wrenninge)
      float sc = exp(-od) * ph0 + 0.5 * exp(-od * 0.35) * ph1 + 0.25 * exp(-od * 0.12) * ph2;
      sc *= mix(1.0, 1.0 - exp(-dens * 6.0), 0.5 * (1.0 - max(mu, 0.0)));
      float f = (p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE);
      vec3 amb = mix(ambBot, ambTop, smoothstep(0.0, 0.6, f)) * (0.6 + 0.4 * exp(-od * 0.2));
      vec3 src = sunL * sc + amb;
      float Ts = exp(-dens * SIGMA * dtF);
      acc += trans * (1.0 - Ts) * src;
      trans *= Ts;
      if (trans < 0.015) break;
      t += dtF;
    }
    acc *= far;
    trans = mix(1.0, trans, far);
  }
  // cirrus behind the cumulus
  float ci = cirrus(d) * 0.42 * (1.0 - smoothstep(0.6, 0.9, uCloudCover));
  vec3 ciC = uSunLight * (0.16 + 0.1 * hg(mu, 0.6)) + zen * 0.9;
  acc += trans * ci * ciC;
  trans *= 1.0 - ci;
  gl_FragColor = vec4(acc, trans);
}
`;

export interface CloudState {
  sunDir: THREE.Vector3;
  sunLight: THREE.Color;
  skyScale: number;
  nightSky: number;
  cover: number;
  ground: THREE.Color;
  nightHorizon: THREE.Color;
  offset: THREE.Vector2;
  cam: THREE.Vector2;
}

const WIDTH = 2560;
const HEIGHT = 512;
const STRIPS = 64;

export class CloudPanorama {
  private readonly targets: THREE.WebGLRenderTarget[];
  private front = 0;
  private strip = 0;
  private primed = false;
  private readonly noise = new CloudNoise();
  private readonly mat: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly primedSun = new THREE.Vector3();
  private primedCover = -1;

  constructor(skyLut: THREE.Texture, cloudMap: THREE.Texture) {
    const mk = (): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.RepeatWrapping,
        depthBuffer: false,
      });
    this.targets = [mk(), mk()];
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uSkyLut: { value: skyLut },
        uCloudMap: { value: cloudMap },
        uCloudNoise: { value: this.noise.texture },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunLight: { value: new THREE.Color(1, 1, 1) },
        uSkyScale: { value: 1 },
        uNightSky: { value: 0 },
        uNightHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uCloudCover: { value: 0.35 },
        uCloudOffset: { value: new THREE.Vector2() },
        uCamXZ: { value: new THREE.Vector2() },
        uTexel: { value: (Math.PI * 2) / WIDTH },
      },
    });
    this.quad = new FullScreenQuad(this.mat);
  }

  set(s: CloudState): void {
    // a sweep keeps the state it started with, or its strips would not match
    if (this.primed && this.strip !== 0 && !this.jumped(s)) return;
    const u = this.mat.uniforms;
    u.uSunDir.value.copy(s.sunDir);
    u.uSunLight.value.copy(s.sunLight);
    u.uSkyScale.value = s.skyScale;
    u.uNightSky.value = s.nightSky;
    u.uCloudCover.value = s.cover;
    u.uGround.value.copy(s.ground);
    u.uNightHorizon.value.copy(s.nightHorizon);
    u.uCloudOffset.value.copy(s.offset);
    u.uCamXZ.value.copy(s.cam);
    if (this.jumped(s)) this.primed = false;
  }

  /** Whether the light or weather changed too far to blend in strip by strip. */
  private jumped(s: CloudState): boolean {
    return s.sunDir.distanceToSquared(this.primedSun) > 0.004 || Math.abs(s.cover - this.primedCover) > 0.25;
  }

  update(renderer: THREE.WebGLRenderer): THREE.Texture {
    this.noise.ensure(renderer);
    if (!this.primed) {
      this.primed = true;
      this.strip = 0;
      this.render(renderer, this.targets[this.front], 0, WIDTH);
      this.note();
      return this.targets[this.front].texture;
    }
    const w = WIDTH / STRIPS;
    this.render(renderer, this.targets[1 - this.front], this.strip * w, w);
    if (++this.strip >= STRIPS) {
      this.strip = 0;
      this.front = 1 - this.front;
      this.note();
    }
    return this.targets[this.front].texture;
  }

  private note(): void {
    this.primedSun.copy(this.mat.uniforms.uSunDir.value as THREE.Vector3);
    this.primedCover = this.mat.uniforms.uCloudCover.value as number;
  }

  private render(renderer: THREE.WebGLRenderer, rt: THREE.WebGLRenderTarget, x: number, w: number): void {
    const prev = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    rt.scissorTest = true;
    rt.scissor.set(x, 0, w, HEIGHT);
    renderer.setRenderTarget(rt);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
  }

  dispose(): void {
    for (const t of this.targets) t.dispose();
    this.mat.dispose();
    this.quad.dispose();
  }
}
