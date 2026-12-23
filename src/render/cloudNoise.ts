/**
 * Tileable 3D noise for the volumetric cumulus, rendered once on the GPU
 * into a 64³ 3D render target (one draw per slice; a few milliseconds).
 *
 *  R: Perlin-Worley — billowy low-frequency shape (fBm Perlin dilated by
 *     inverted Worley, so it has round cauliflower lobes rather than the
 *     stringy look of plain fBm)
 *  G, B, A: inverted Worley fBm at 4, 8 and 16 cells per tile — combined in
 *     the sky shader to erode the shape: billows on top, wisps at the base
 *
 * Every channel wraps on all three axes, so the texture tiles seamlessly.
 */

import * as THREE from 'three';

const SIZE = 64;

const FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uZ;
vec3 hash33p(vec3 p, float period) {
  p = mod(p, period);
  vec3 p3 = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
// inverted Worley F1: 1 at feature points, 0 far from them
float worleyP(vec3 x, float cells) {
  vec3 p = x * cells;
  vec3 i = floor(p);
  vec3 f = p - i;
  float best = 9.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int xx = -1; xx <= 1; xx++) {
    vec3 g = vec3(float(xx), float(y), float(z));
    vec3 o = hash33p(i + g, cells);
    vec3 d = g + o - f;
    best = min(best, dot(d, d));
  }
  return 1.0 - min(1.0, sqrt(best));
}
float perlinP(vec3 x, float period) {
  vec3 p = x * period;
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n[8];
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 g = normalize(hash33p(i + o, period) * 2.0 - 1.0);
    n[k] = dot(g, f - o);
  }
  return mix(mix(mix(n[0], n[1], u.x), mix(n[2], n[3], u.x), u.y),
             mix(mix(n[4], n[5], u.x), mix(n[6], n[7], u.x), u.y), u.z);
}
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
void main() {
  vec3 p = vec3(vUv, uZ);
  float pn = 0.0;
  float amp = 1.0;
  float norm = 0.0;
  float per = 4.0;
  for (int o = 0; o < 4; o++) {
    pn += perlinP(p + float(o) * 0.13, per) * amp;
    norm += amp;
    amp *= 0.5;
    per *= 2.0;
  }
  pn = clamp(pn / norm * 0.9 + 0.5, 0.0, 1.0);
  float w4 = worleyP(p, 4.0);
  float w8 = worleyP(p, 8.0);
  float w16 = worleyP(p, 16.0);
  float w32 = worleyP(p, 32.0);
  float f4 = w4 * 0.625 + w8 * 0.25 + w16 * 0.125;
  float f8 = w8 * 0.625 + w16 * 0.25 + w32 * 0.125;
  float f16 = w16 * 0.7 + w32 * 0.3;
  float pw = clamp(remap(pn, f4 - 1.0, 1.0, 0.0, 1.0), 0.0, 1.0);
  // stretch to use the full range
  pw = clamp((pw - 0.38) / 0.5, 0.0, 1.0);
  gl_FragColor = vec4(pw, f4, f8, f16);
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export class CloudNoise {
  readonly target: THREE.WebGL3DRenderTarget;
  private done = false;

  constructor() {
    this.target = new THREE.WebGL3DRenderTarget(SIZE, SIZE, SIZE, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
    });
    const t = this.target.texture;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    // three regenerates the (tiny) mip chain after every slice; harmless
    t.generateMipmaps = true;
    t.colorSpace = THREE.NoColorSpace;
  }

  get texture(): THREE.Data3DTexture {
    return this.target.texture as unknown as THREE.Data3DTexture;
  }

  /** Render the volume once (no-op afterwards). */
  ensure(renderer: THREE.WebGLRenderer): void {
    if (this.done) return;
    this.done = true;
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false, uniforms: { uZ: { value: 0 } } });
    const scene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    scene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    const prevFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    for (let z = 0; z < SIZE; z++) {
      mat.uniforms.uZ.value = (z + 0.5) / SIZE;
      renderer.setRenderTarget(this.target, z);
      renderer.render(scene, cam);
    }
    renderer.setRenderTarget(prev, prevFace, prevMip);
    mat.dispose();
    quad.geometry.dispose();
  }
}
