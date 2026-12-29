/**
 * Eye adaptation: meters the frame on the GPU and eases a 1x1 exposure value
 * toward it, so a street in deep tower shade opens up and a sunlit one is
 * held back, the way a dash-cam or an eye would.
 *
 * The frame is reduced to a 32x32 log-luminance map (weighted to the lower
 * middle of the view, where the road is), then averaged into a 1x1 target
 * that is blended with the previous frame's. Nothing is read back to the CPU.
 */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const REDUCE = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() {
  float s = 0.0;
  float w = 0.0;
  // 4x4 taps per cell; clamp so lamps and sun glints do not drag the meter
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 uv = vUv + (vec2(float(x), float(y)) - 1.5) / 128.0;
    vec3 c = texture2D(tSrc, uv).rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    if (!(l >= 0.0)) l = 0.0;
    s += log2(clamp(l, 0.0008, 2.5));
    w += 1.0;
  }
  gl_FragColor = vec4(s / w, 0.0, 0.0, 1.0);
}
`;

const ADAPT = /* glsl */ `
uniform sampler2D tLum;
uniform sampler2D tPrev;
uniform float uBlend;
uniform float uKey;
uniform float uStrength;
uniform vec2 uRange;
void main() {
  float s = 0.0;
  float w = 0.0;
  for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) {
    vec2 uv = (vec2(float(x), float(y)) + 0.5) / 16.0;
    // centre-weighted, favouring the road and street walls over the sky
    float k = exp(-3.0 * (uv.x - 0.5) * (uv.x - 0.5)) * (1.1 - 0.98 * smoothstep(0.46, 0.72, uv.y));
    s += texture2D(tLum, uv).r * k;
    w += k;
  }
  float avg = exp2(s / w);
  float e = clamp(pow(uKey / avg, uStrength), uRange.x, uRange.y);
  float prev = texture2D(tPrev, vec2(0.5)).r;
  gl_FragColor = vec4(prev > 0.0 ? mix(prev, e, uBlend) : e, avg, 0.0, 1.0);
}
`;

export class ExposureMeter {
  private readonly lum = new THREE.WebGLRenderTarget(32, 32, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  private readonly state: THREE.WebGLRenderTarget[];
  private which = 0;
  private fresh = 3;
  private readonly reduce: THREE.ShaderMaterial;
  private readonly adapt: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;

  constructor() {
    const mk = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.state = [mk(), mk()];
    const common = { vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false };
    this.reduce = new THREE.ShaderMaterial({ ...common, fragmentShader: REDUCE, uniforms: { tSrc: { value: null } } });
    this.adapt = new THREE.ShaderMaterial({
      ...common,
      fragmentShader: ADAPT,
      uniforms: {
        tLum: { value: this.lum.texture },
        tPrev: { value: null },
        uBlend: { value: 1 },
        uKey: { value: 0.2 },
        // under-correct: shade should still look like shade, night like night
        uStrength: { value: 0.78 },
        uRange: { value: new THREE.Vector2(0.55, 4.2) },
      },
    });
    this.quad = new FullScreenQuad(this.reduce);
  }

  /** Jump to the right exposure on the next frame (after a teleport). */
  reset(): void {
    // snap for a few frames: the first may still measure the previous scene
    this.fresh = 3;
  }

  /** Highest gain the meter may apply: lower at night, so night stays night. */
  set maxGain(v: number) {
    (this.adapt.uniforms.uRange.value as THREE.Vector2).y = v;
  }

  /** Middle grey the street is exposed to: lower at night, so night looks like night. */
  set key(v: number) {
    this.adapt.uniforms.uKey.value = v;
  }

  update(renderer: THREE.WebGLRenderer, src: THREE.Texture, dt: number): THREE.Texture {
    this.reduce.uniforms.tSrc.value = src;
    this.quad.material = this.reduce;
    renderer.setRenderTarget(this.lum);
    this.quad.render(renderer);
    const prev = this.state[this.which];
    const next = this.state[1 - this.which];
    this.adapt.uniforms.tPrev.value = prev.texture;
    this.adapt.uniforms.uBlend.value = this.fresh ? 1 : 1 - Math.exp(-dt * 1.6);
    if (this.fresh > 0) this.fresh--;
    this.quad.material = this.adapt;
    renderer.setRenderTarget(next);
    this.quad.render(renderer);
    this.which = 1 - this.which;
    return next.texture;
  }

  dispose(): void {
    this.lum.dispose();
    for (const s of this.state) s.dispose();
    this.reduce.dispose();
    this.adapt.dispose();
    this.quad.dispose();
  }
}
