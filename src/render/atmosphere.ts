/**
 * Physically based clear-sky model (Rayleigh + Mie + ozone single scattering
 * with a cheap multiple-scattering term), shared by the CPU and the GPU.
 *
 * The GPU side bakes a small "sky-view" table (azimuth relative to the sun ×
 * elevation, finer near the horizon) whenever the sun moves; the sky dome
 * samples it. The CPU side evaluates the same integral for a handful of
 * directions to light the scene: the sun's colour after it crosses the air
 * (warm and dim near the horizon), the horizon colours that tint the
 * aerial-perspective haze, and the zenith/ground colours for the ambient
 * light. One model, so the haze on a distant tower matches the sky behind it.
 *
 * Units: radiance per unit solar irradiance (the sun is 1.0 above the air).
 * The engine multiplies by its sun intensity.
 */

import * as THREE from 'three';

// Earth and air (Bruneton / Hillaire reference values, metres)
const RG = 6360e3;
const RT = 6460e3;
const RAY_BETA = [5.802e-6, 13.558e-6, 33.1e-6];
const RAY_H = 8000;
/** City haze: a little above the clean-air reference aerosol load. */
export const MIE_SCALE = 1.4;
const MIE_SCAT = 3.996e-6 * MIE_SCALE;
const MIE_EXT = 4.44e-6 * MIE_SCALE;
const MIE_H = 1200;
const MIE_G = 0.72;
/** Strength of the isotropic multiple-scattering estimate. */
const MS_K = 0.2;
/**
 * Luminance compression of the sky gradient around the horizon reference.
 * Single scattering alone makes the horizon ~7x the zenith; measured clear
 * skies (CIE standard clear sky) are nearer 2.5-3.5x, so the luminance is
 * pulled toward the reference with this exponent (hue is kept).
 */
const SKY_COMPRESS = 0.42;
/**
 * Single scattering leaves the daytime horizon a faint aqua; many-bounce
 * light and city aerosols make the real one a pale, slightly lilac white.
 */
const HORIZON_TINT = [1.12, 0.96, 1.06];
const smooth01 = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const OZONE = [0.65e-6, 1.881e-6, 0.085e-6];
/** Camera height used for the sky (street level plus the lake-plain elevation). */
export const VIEW_ALT = 90;

/** GLSL implementing the same model; included by the LUT and dome shaders. */
export const ATMOSPHERE_GLSL = /* glsl */ `
const float RG = 6360e3;
const float RT = 6460e3;
const vec3 RAY_BETA = vec3(${RAY_BETA.map((v) => v.toExponential(4)).join(', ')});
const float RAY_H = ${RAY_H.toFixed(1)};
const float MIE_SCAT = ${MIE_SCAT.toExponential(4)};
const float MIE_EXT = ${MIE_EXT.toExponential(4)};
const float MIE_H = ${MIE_H.toFixed(1)};
const float MIE_G = ${MIE_G.toFixed(3)};
const vec3 OZONE = vec3(${OZONE.map((v) => v.toExponential(4)).join(', ')});
const float MS_K = ${MS_K.toFixed(3)};

float raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return -1.0;
  float s = sqrt(d);
  float t0 = -b - s;
  float t1 = -b + s;
  return t0 > 0.0 ? t0 : t1;
}
vec3 extinctionAt(float h, out float rayD, out float mieD) {
  rayD = exp(-h / RAY_H);
  mieD = exp(-h / MIE_H);
  float oz = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
  return RAY_BETA * rayD + vec3(MIE_EXT) * mieD + OZONE * oz;
}
vec3 transmittanceToSun(vec3 p, vec3 sunDir) {
  float tTop = raySphere(p, sunDir, RT);
  float tGround = raySphere(p, sunDir, RG);
  if (tGround > 0.0) return vec3(0.0);
  const int N = 8;
  float ds = tTop / float(N);
  vec3 od = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec3 q = p + sunDir * (float(i) + 0.5) * ds;
    float rd; float md;
    od += extinctionAt(length(q) - RG, rd, md) * ds;
  }
  return exp(-od);
}
float phaseRayleigh(float mu) { return 3.0 / (16.0 * PI) * (1.0 + mu * mu); }
float phaseMie(float mu) {
  float g = MIE_G;
  float gg = g * g;
  // Cornette-Shanks
  return 3.0 / (8.0 * PI) * ((1.0 - gg) * (1.0 + mu * mu)) / ((2.0 + gg) * pow(1.0 + gg - 2.0 * g * mu, 1.5));
}
// Sky radiance seen from altitude h along rd, sun irradiance 1.
vec3 skyRadiance(float alt, vec3 rd, vec3 sunDir) {
  vec3 ro = vec3(0.0, RG + alt, 0.0);
  float tTop = raySphere(ro, rd, RT);
  float tG = raySphere(ro, rd, RG);
  float tMax = tG > 0.0 ? tG : tTop;
  tMax = min(tMax, 400e3);
  const int N = 28;
  vec3 sum = vec3(0.0);
  vec3 od = vec3(0.0);
  float mu = dot(rd, sunDir);
  float pr = phaseRayleigh(mu);
  float pm = phaseMie(mu);
  float tPrev = 0.0;
  for (int i = 0; i < N; i++) {
    // quadratic distribution: dense near the eye
    float f = (float(i) + 0.5) / float(N);
    float t = tMax * f * f;
    float ds = tMax * ((float(i) + 1.0) * (float(i) + 1.0) - float(i) * float(i)) / float(N * N);
    vec3 p = ro + rd * t;
    float h = length(p) - RG;
    float rdn; float mdn;
    vec3 ext = extinctionAt(h, rdn, mdn);
    od += ext * ds;
    vec3 tView = exp(-od);
    vec3 up = p / length(p);
    vec3 tSun = transmittanceToSun(p, sunDir);
    vec3 sR = RAY_BETA * rdn;
    float sM = MIE_SCAT * mdn;
    // single scattering + an isotropic multiple-scattering estimate that keeps
    // the horizon milky and the twilight sky from going black too early
    float sunUp = clamp(dot(up, sunDir) * 4.0 + 0.35, 0.0, 1.0);
    vec3 ms = (sR + vec3(sM)) * (MS_K * sunUp) * (0.4 + 0.6 * tSun);
    sum += tView * (tSun * (sR * pr + vec3(sM * pm)) + ms) * ds;
  }
  return sum;
}
`;

// ---------- CPU mirror (same maths) ----------

type V3 = [number, number, number];

function raySphere(ro: V3, rd: V3, r: number): number {
  const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
  const c = ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2] - r * r;
  const d = b * b - c;
  if (d < 0) return -1;
  const s = Math.sqrt(d);
  const t0 = -b - s;
  return t0 > 0 ? t0 : -b + s;
}

function extinction(h: number, out: V3): { rd: number; md: number } {
  const rd = Math.exp(-h / RAY_H);
  const md = Math.exp(-h / MIE_H);
  const oz = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
  for (let k = 0; k < 3; k++) out[k] = RAY_BETA[k] * rd + MIE_EXT * md + OZONE[k] * oz;
  return { rd, md };
}

const _e: V3 = [0, 0, 0];
export function transmittanceToSun(alt: number, sunDir: V3, out: V3 = [0, 0, 0]): V3 {
  return transmittanceFrom([0, RG + alt, 0], sunDir, out);
}

function transmittanceFrom(p: V3, sunDir: V3, out: V3): V3 {
  const tTop = raySphere(p, sunDir, RT);
  const tG = raySphere(p, sunDir, RG);
  if (tG > 0) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  const N = 16;
  const ds = tTop / N;
  const od: V3 = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) * ds;
    const qx = p[0] + sunDir[0] * t;
    const qy = p[1] + sunDir[1] * t;
    const qz = p[2] + sunDir[2] * t;
    extinction(Math.hypot(qx, qy, qz) - RG, _e);
    for (let k = 0; k < 3; k++) od[k] += _e[k] * ds;
  }
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-od[k]);
  return out;
}

function phaseR(mu: number): number {
  return (3 / (16 * Math.PI)) * (1 + mu * mu);
}
function phaseM(mu: number): number {
  const g = MIE_G;
  const gg = g * g;
  return ((3 / (8 * Math.PI)) * ((1 - gg) * (1 + mu * mu))) / ((2 + gg) * Math.pow(1 + gg - 2 * g * mu, 1.5));
}

export function skyRadiance(alt: number, rd: V3, sunDir: V3, out: V3 = [0, 0, 0]): V3 {
  const ro: V3 = [0, RG + alt, 0];
  const tTop = raySphere(ro, rd, RT);
  const tG = raySphere(ro, rd, RG);
  const tMax = Math.min(tG > 0 ? tG : tTop, 400e3);
  const N = 28;
  const sum: V3 = [0, 0, 0];
  const od: V3 = [0, 0, 0];
  const mu = rd[0] * sunDir[0] + rd[1] * sunDir[1] + rd[2] * sunDir[2];
  const pr = phaseR(mu);
  const pm = phaseM(mu);
  const ts: V3 = [0, 0, 0];
  for (let i = 0; i < N; i++) {
    const f = (i + 0.5) / N;
    const t = tMax * f * f;
    const ds = (tMax * ((i + 1) * (i + 1) - i * i)) / (N * N);
    const px = ro[0] + rd[0] * t;
    const py = ro[1] + rd[1] * t;
    const pz = ro[2] + rd[2] * t;
    const r = Math.hypot(px, py, pz);
    const { rd: rdn, md: mdn } = extinction(r - RG, _e);
    for (let k = 0; k < 3; k++) od[k] += _e[k] * ds;
    transmittanceFrom([px, py, pz], sunDir, ts);
    const upDot = (px * sunDir[0] + py * sunDir[1] + pz * sunDir[2]) / r;
    const sunUp = Math.min(1, Math.max(0, upDot * 4 + 0.35));
    const sM = MIE_SCAT * mdn;
    for (let k = 0; k < 3; k++) {
      const sR = RAY_BETA[k] * rdn;
      const tv = Math.exp(-od[k]);
      const ms = (sR + sM) * MS_K * sunUp * (0.4 + 0.6 * ts[k]);
      sum[k] += tv * (ts[k] * (sR * pr + sM * pm) + ms) * ds;
    }
  }
  out[0] = sum[0];
  out[1] = sum[1];
  out[2] = sum[2];
  return out;
}

// ---------- display mapping (shared by CPU and GPU) ----------

let _wb: V3 | null = null;
/** "Daylight" camera white balance: the 60°-high sun renders neutral white. */
export function whiteBalance(): V3 {
  if (_wb) return _wb;
  const a = (60 * Math.PI) / 180;
  const t = transmittanceToSun(VIEW_ALT, [Math.cos(a), Math.sin(a), 0]);
  _wb = [t[1] / t[0], 1, t[1] / t[2]];
  return _wb;
}

const lum = (c: V3): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
let _refY = -9;
let _refVal = 0.1;
/** Luminance of the horizon 90° from the sun, 4° up: the gradient's pivot. */
export function horizonReference(sunY: number): number {
  if (Math.abs(sunY - _refY) < 1e-4) return _refVal;
  const ch = Math.sqrt(Math.max(0, 1 - sunY * sunY));
  const e = (4 * Math.PI) / 180;
  const L = skyRadiance(VIEW_ALT, [0, Math.sin(e), Math.cos(e)], [ch, sunY, 0]);
  const wb = whiteBalance();
  _refVal = Math.max(1e-9, lum([L[0] * wb[0], L[1] * wb[1], L[2] * wb[2]]));
  _refY = sunY;
  return _refVal;
}

/** Display sky colour in a direction (white-balanced, gradient-compressed), as the dome shows it. */
export function skyColor(dir: V3, sunDir: V3, out: V3 = [0, 0, 0]): V3 {
  const d: V3 = dir[1] < 0.002 ? normalize3([dir[0], 0.002, dir[2]]) : dir;
  skyRadiance(VIEW_ALT, d, sunDir, out);
  const wb = whiteBalance();
  for (let k = 0; k < 3; k++) out[k] *= wb[k];
  const f = Math.pow(Math.max(lum(out), 1e-9) / horizonReference(sunDir[1]), -SKY_COMPRESS);
  const w = Math.exp(-Math.max(d[1], 0) * 5) * smooth01((sunDir[1] - 0.05) / 0.3);
  for (let k = 0; k < 3; k++) out[k] *= f * (1 + (HORIZON_TINT[k] - 1) * w);
  return out;
}

/** Colour of direct sunlight at street level (white-balanced), sun above the air = 1. */
export function sunlightColor(sunDir: V3, out: V3 = [0, 0, 0]): V3 {
  transmittanceToSun(VIEW_ALT, sunDir, out);
  const wb = whiteBalance();
  for (let k = 0; k < 3; k++) out[k] *= wb[k];
  return out;
}

function normalize3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

// ---------- GPU sky-view table ----------

export const SKY_LUT_W = 192;
export const SKY_LUT_H = 108;

/**
 * LUT layout: u = azimuth from the sun 0..π (the sky is symmetric about the
 * sun's vertical plane), v = elevation with a square-root mapping that spends
 * half the rows within ~13° of the horizon. Shared with the sampling code.
 */
export const SKY_LUT_MAPPING_GLSL = /* glsl */ `
vec2 skyLutUv(vec3 d, vec3 sunDir) {
  float el = asin(clamp(d.y, -1.0, 1.0));
  vec2 sh = sunDir.xz;
  vec2 dh = d.xz;
  float ls = length(sh);
  float ld = length(dh);
  float az = 0.0;
  if (ls > 1e-4 && ld > 1e-4) az = acos(clamp(dot(sh / ls, dh / ld), -1.0, 1.0));
  float u = az / PI;
  float l = el / (0.5 * PI);
  float v = 0.5 + 0.5 * sign(l) * sqrt(abs(l));
  return vec2(u, v);
}
`;

const LUT_FRAG = /* glsl */ `
#include <common>
${ATMOSPHERE_GLSL}
uniform vec3 uSunDir;
uniform float uAlt;
uniform vec3 uWB;
uniform float uYref;
varying vec2 vUv;
void main() {
  float az = vUv.x * PI;
  float vv = vUv.y * 2.0 - 1.0;
  float el = sign(vv) * vv * vv * 0.5 * PI;
  // build the direction in a frame where the sun's azimuth is +x
  vec3 sunH = vec3(sqrt(max(0.0, 1.0 - uSunDir.y * uSunDir.y)), uSunDir.y, 0.0);
  vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  // below the horizon, look at the horizon instead: the city hides the rest
  if (d.y < 0.002) d = normalize(vec3(d.x, 0.002, d.z));
  vec3 L = skyRadiance(uAlt, d, sunH) * uWB;
  float Y = dot(L, vec3(0.2126, 0.7152, 0.0722));
  L *= pow(max(Y, 1e-9) / uYref, -${SKY_COMPRESS.toFixed(3)});
  L *= mix(vec3(1.0), vec3(${HORIZON_TINT.map((v) => v.toFixed(3)).join(', ')}), exp(-max(d.y, 0.0) * 5.0) * smoothstep(0.05, 0.35, uSunDir.y));
  gl_FragColor = vec4(L, 1.0);
}
`;

const LUT_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export class SkyLut {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private lastSunY = -9;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(SKY_LUT_W, SKY_LUT_H, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      generateMipmaps: false,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: LUT_VERT,
      fragmentShader: LUT_FRAG,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uAlt: { value: VIEW_ALT },
        uWB: { value: new THREE.Vector3(1, 1, 1) },
        uYref: { value: 0.1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Re-render when the sun's elevation changed (azimuth is relative, so it doesn't matter). */
  update(renderer: THREE.WebGLRenderer, sunDir: THREE.Vector3, force = false): void {
    if (!force && Math.abs(sunDir.y - this.lastSunY) < 0.0008) return;
    this.lastSunY = sunDir.y;
    this.mat.uniforms.uSunDir.value.copy(sunDir);
    const wb = whiteBalance();
    this.mat.uniforms.uWB.value.set(wb[0], wb[1], wb[2]);
    this.mat.uniforms.uYref.value = horizonReference(sunDir.y);
    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = prevXr;
  }
}
