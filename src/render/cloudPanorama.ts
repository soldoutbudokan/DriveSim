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
import { mulberry32 } from '../core/math';

/** Direction -> panorama uv: rows bunch toward the horizon, where the layer is most compressed. */
export const CLOUD_PANO_UV_GLSL = /* glsl */ `
vec2 cloudPanoUv(vec3 d) {
  return vec2(atan(d.z, d.x) / 6.28318530718 + 0.5, sqrt(clamp(d.y, 0.0, 1.0)));
}
`;

const HEAP_TILE = 36000;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSkyLut;
uniform sampler2D uCloudMap;
uniform sampler2D uHeap;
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
const float CLOUD_BASE = 1300.0;
const float CLOUD_TOP = 2450.0;
const float HEAP_TILE = ${HEAP_TILE.toFixed(1)};
const float SHAPE_TILE = 2400.0;
// extinction of dense cumulus, per metre
const float SIGMA = 0.032;
const float CLOUD_TILE = ${(CLOUD_TILE_KM * 1000).toFixed(1)};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Signed "how deep inside the cloud" in metres. The heap map gives, per point
// on the ground, how high the cloud above it stands (negative outside, falling
// with distance); round bulges from inverted Worley noise at falling scales
// then swell the surface into cauliflower, strongly on the crowns and hardly
// at the flat, level base.
float cloudDepth(vec3 p, float lod, bool detail) {
  float y = p.y - CLOUD_BASE;
  float heap = textureLod(uHeap, p.xz / HEAP_TILE, max(lod - 1.0, 0.0)).r + (uCloudCover - 0.35) * 1500.0;
  if (heap < -260.0 || y > heap + 240.0) return -200.0;
  float up = clamp(y / 160.0, 0.0, 1.0);
  float amp = mix(0.3, 1.0, up);
  float m = min(heap - y, y * 1.2 + 6.0);
  float w1 = textureLod(uCloudNoise, p / 2300.0, lod * 0.6).g;
  float bulge = (w1 - 0.55) * 330.0;
  if (detail) {
    float w2 = textureLod(uCloudNoise, p / 870.0 + vec3(0.0, 0.31, 0.0), lod * 0.6).g;
    float w3 = textureLod(uCloudNoise, p / 330.0 + vec3(0.37, 0.0, 0.61), lod * 0.6).g;
    float w4 = textureLod(uCloudNoise, p / 121.0 + vec3(0.11, 0.7, 0.2), lod * 0.6).g;
    bulge += (w2 - 0.55) * 210.0 + (w3 - 0.55) * 105.0 + (w4 - 0.55) * 46.0;
  }
  // the base stays level: bulges push the crown and flanks, not the underside
  return min(heap - y + bulge * amp, y * 1.2 + 6.0 + bulge * 0.12) + min(m, 0.0) * 0.0;
}
float cloudDensity(vec3 p, float lod, bool detail) {
  float m = cloudDepth(p, lod, detail);
  // soft over the outer few tens of metres, dense inside
  float k = smoothstep(0.0, 95.0, m);
  return k * (0.35 + 0.65 * k);
}
bool cloudNear(vec3 p, float lod) { return cloudDepth(p, lod, false) > -190.0; }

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
  vec3 wind = vec3(uCloudOffset.x, 0.0, uCloudOffset.y) * (CLOUD_TILE * 1.25);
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
    // the light inside a cloud has bounced so often that it is nearly white: grey
    // bases, only faintly cool, lifted by sunlight soaking down through the heap
    vec3 zenC = mix(vec3(dot(zen, vec3(0.25, 0.6, 0.15))) * vec3(0.97, 1.0, 1.05), zen, 0.22);
    vec3 soak = uSunLight * 0.022 * (1.0 - 0.7 * uCloudCover);
    vec3 ambTop = zenC * 1.2 + soak + uNightHorizon * 1.6 * uNightSky;
    vec3 ambBot = zenC * 0.72 + soak + uGround * 0.6 + uNightHorizon * 1.2 * uNightSky;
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
  // Fair-weather cumulus over a hazy city never has cut-out edges or lilac
  // bases: thin its fringe and lift its shade toward the sky's own white.
  {
    float a = 1.0 - trans;
    float thin = a * mix(0.55, 0.9, smoothstep(0.25, 1.0, a));
    vec3 cc = acc / max(a, 1e-3);
    float cl = dot(cc, vec3(0.25, 0.6, 0.15));
    cc = mix(cc, vec3(cl) * vec3(1.0, 1.0, 1.01), 0.7);
    float white = dot(uSunLight, vec3(0.25, 0.6, 0.15)) * 0.105 + dot(zen, vec3(0.25, 0.6, 0.15)) * 0.9;
    cc = mix(cc, vec3(white), 0.38);
    acc = cc * thin;
    trans = 1.0 - thin;
  }
  // by night only the city lights the bases: a faint, low-contrast veil
  acc = mix(acc, acc * 0.55, uNightSky);
  trans = mix(trans, 0.45 + 0.55 * trans, uNightSky);
  // cirrus behind the cumulus
  float ci = cirrus(d) * 0.42 * (1.0 - smoothstep(0.6, 0.9, uCloudCover));
  vec3 ciC = uSunLight * (0.16 + 0.1 * hg(mu, 0.6)) + zen * 0.9;
  acc += trans * ci * ciC;
  trans *= 1.0 - ci;
  gl_FragColor = vec4(acc, trans);
}
`;

/**
 * Heap map: how high the fair-weather cumulus stand over each point of a
 * wrapping 36 km tile (metres; negative = distance to the nearest cloud).
 * Every cloud is a cluster of 6-20 round turrets on a common base, the way
 * thermals pile up, so outlines are lobed and crowns are domes.
 */
const HEAP_N = 1024;
function buildHeap(): THREE.DataTexture {
  const f = new Float32Array(HEAP_N * HEAP_N).fill(-900);
  const cell = HEAP_TILE / HEAP_N;
  const rng = mulberry32(4711);
  const put = (x: number, z: number, r: number, h: number): void => {
    const reach = r + 900;
    const n = Math.ceil(reach / cell);
    const ci = Math.round(x / cell);
    const cj = Math.round(z / cell);
    for (let j = -n; j <= n; j++) {
      for (let i = -n; i <= n; i++) {
        const d = Math.hypot((ci + i) * cell - x, (cj + j) * cell - z);
        const v = d < r ? h * Math.sqrt(1 - (d / r) * (d / r)) : -(d - r);
        if (v <= -900) continue;
        const k = (((cj + j) % HEAP_N) + HEAP_N) % HEAP_N * HEAP_N + (((ci + i) % HEAP_N) + HEAP_N) % HEAP_N;
        // smooth maximum: turrets melt into each other near the base
        const a = f[k];
        const w = 60;
        const t = Math.max(0, w - Math.abs(a - v)) / w;
        f[k] = Math.max(a, v) + t * t * w * 0.25;
      }
    }
  };
  // clouds gather in loose streets; sizes follow a power law (many small, few large)
  let placed = 0;
  for (let tries = 0; tries < 4000 && placed < 150; tries++) {
    const x = rng() * HEAP_TILE;
    const z = rng() * HEAP_TILE;
    const a = (Math.PI * 2) / HEAP_TILE;
    const street = Math.sin(a * (3 * x + 2 * z)) + Math.sin(a * (x - 3 * z) + 1.3) + 0.6 * Math.sin(a * (5 * x + z) + 4);
    if (street < 0.35 - rng() * 1.4) continue;
    placed++;
    const R = 230 + 1000 * Math.pow(rng(), 2.6);
    const dir = 0.6 + (rng() - 0.5) * 0.9;
    const n = 6 + Math.round(R / 70);
    for (let i = 0; i < n; i++) {
      const q = Math.sqrt(rng()) * 0.95;
      const an = rng() * Math.PI * 2;
      const u = Math.cos(an) * q * R * 1.25;
      const v = Math.sin(an) * q * R * 0.75;
      const r = R * (0.24 + 0.26 * rng()) * (1.15 - 0.55 * q);
      const h = (r * (0.75 + 0.6 * rng()) + R * 0.32) * (1.1 - 0.75 * q * q);
      put(x + u * Math.cos(dir) - v * Math.sin(dir), z + u * Math.sin(dir) + v * Math.cos(dir), r, h);
    }
  }
  const t = new THREE.DataTexture(Uint16Array.from(f, (v) => THREE.DataUtils.toHalfFloat(v)), HEAP_N, HEAP_N, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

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

const WIDTH = 4096;
const HEIGHT = 768;
const STRIPS = 128;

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
        uHeap: { value: buildHeap() },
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
