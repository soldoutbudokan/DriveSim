/**
 * Tileable cloud-field texture for the sky dome's cumulus layer, generated
 * once on the GPU at start-up (so the per-pixel sky shader costs a few
 * texture fetches instead of hundreds of hash evaluations).
 *
 * The map covers CLOUD_TILE_KM × CLOUD_TILE_KM and wraps:
 *  R: cumulus cells — rounded domes ~1 km across (periodic Worley),
 *     merged with sub-cells for lobed, cauliflower outlines
 *  G: fine billowed detail (~250 m) that erodes the edges
 *  B: large-scale field noise (~4 km) that groups cells into fields with
 *     open blue gaps
 */

import * as THREE from 'three';

export const CLOUD_TILE_KM = 16;
const SIZE = 1024;

const FRAG = /* glsl */ `
varying vec2 vUv;
// periodic hashing: wrap the integer lattice so the texture tiles
vec2 hash22p(vec2 p, float period) {
  p = mod(p, period);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float hash12p(vec2 p, float period) {
  p = mod(p, period);
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoiseP(vec2 p, float period) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12p(i, period);
  float b = hash12p(i + vec2(1.0, 0.0), period);
  float c = hash12p(i + vec2(0.0, 1.0), period);
  float d = hash12p(i + vec2(1.0, 1.0), period);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// smooth-min Worley: rounded domes that merge into lobed clusters
float worleyP(vec2 p, float period, float jitter) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float res = 0.0;
  for (int y = -2; y <= 2; y++)
  for (int x = -2; x <= 2; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = 0.5 + (hash22p(i + g, period) - 0.5) * jitter;
    float r = hash12p(i + g + 17.0, period);
    vec2 dv = g + o - f;
    float d = dot(dv, dv) / (0.45 + 0.9 * r * r);
    res += exp(-6.0 * d);
  }
  return clamp(res, 0.0, 1.0);
}
float fbmP(vec2 p, float period, int oct) {
  float v = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= oct) break;
    v += a * vnoiseP(p, period);
    n += a;
    p *= 2.0;
    period *= 2.0;
    a *= 0.5;
  }
  return v / n;
}
float billowP(vec2 p, float period, int oct) {
  float v = 0.0;
  float a = 0.5;
  float n = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= oct) break;
    v += a * (1.0 - abs(vnoiseP(p, period) * 2.0 - 1.0));
    n += a;
    p *= 2.0;
    period *= 2.0;
    a *= 0.5;
  }
  return v / n;
}
void main() {
  float T = ${CLOUD_TILE_KM.toFixed(1)};
  vec2 q = vUv * T; // km
  // main cells ~1 km with smaller satellite puffs
  float big = worleyP(q * 1.0, T, 0.9);
  float sub = worleyP(q * 2.6 + 0.37, T * 2.6, 0.95);
  float cells = max(big, sub * 0.8) * 0.75 + big * sub * 0.5;
  float detail = billowP(q * 4.0, T * 4.0, 3);
  float field = fbmP(q * 0.25, T * 0.25, 3);
  gl_FragColor = vec4(clamp(cells, 0.0, 1.0), detail, field, 1.0);
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export class CloudMap {
  readonly target: THREE.WebGLRenderTarget;
  private done = false;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(SIZE, SIZE, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false,
      generateMipmaps: true,
    });
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.target.texture.anisotropy = 4;
  }

  /** Render the map once (no-op afterwards). */
  ensure(renderer: THREE.WebGLRenderer): void {
    if (this.done) return;
    this.done = true;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false });
    const scene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    scene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    mat.dispose();
    quad.geometry.dispose();
  }
}
