/**
 * Post-processing: scene → ambient occlusion → bloom → colour grade → screen.
 *
 * Rendered into one HDR multisampled target with a depth texture, so the
 * ambient occlusion reads the real depth of what was drawn (alpha-tested
 * leaves included — a separate normal pass would see them as solid cards).
 *
 * The grade replaces three's OutputPass: metered exposure, tone mapping
 * (a filmic curve by default), a gentle filmic contrast/saturation trim, a faint lens vignette and
 * fine temporal grain that hides banding in smooth sky gradients.
 */

import * as THREE from 'three';
import { ExposureMeter } from './exposureMeter';
import { LocalExposure, LOCAL_EXPOSURE_GLSL } from './localExposure';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/*
 * The scene renders into a half-float target (max 65504). A mirror-smooth
 * glint of the sun can exceed that, and one Inf/NaN pixel is enough for the
 * bloom blur to smear it over the whole frame; even finite glints of a few
 * thousand turn into a white veil once the bloom mips average them. Clamp
 * every built-in material's output (12 is already ~12x paper white, so
 * nothing visible changes except the size of the glare).
 */
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(
  'gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
  'outgoingLight = any( isnan( outgoingLight ) ) ? vec3( 0.0 ) : min( outgoingLight, vec3( 12.0 ) );\ngl_FragColor = vec4( outgoingLight, diffuseColor.a );',
);

export type ToneMap = 'film' | 'aces' | 'agx' | 'neutral';

const GRADE_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const GRADE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tMeter;
uniform float uExposure;
uniform vec3 uWhite;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uLocal;
varying vec2 vUv;
#include <common>
#include <tonemapping_pars_fragment>
${LOCAL_EXPOSURE_GLSL}

float hashG(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Uchimura's "GT" filmic curve: a short toe that keeps shade readable, a
// true linear mid section and a long soft shoulder for sky and sunlit concrete
float gt1(float x) {
  const float P = 1.0, a = 1.02, m = 0.22, l = 0.36, c = 1.22;
  const float l0 = (P - m) * l / a;
  const float S0 = m + l0;
  const float S1 = m + a * l0;
  const float C2 = a * P / (P - S1);
  float T = m * pow(max(x, 0.0) / m, c);
  float L = m + a * (x - m);
  float S = P - (P - S1) * exp(-C2 * (x - S0) / P);
  float w0 = 1.0 - smoothstep(0.0, m, x);
  float w2 = step(m + l0, x);
  return T * w0 + L * (1.0 - w0 - w2) + S * w2;
}
vec3 gtToneMapping(vec3 c) {
  // roll very bright colours toward white the way film and sensors clip
  float peak = max(c.r, max(c.g, c.b));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l), 0.55 * smoothstep(0.8, 6.0, peak));
  return vec3(gt1(c.r), gt1(c.g), gt1(c.b));
}

void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float gain = uExposure * texture2D(tMeter, vec2(0.5)).r;
  // regional exposure: pull shade up and highlights down toward middle grey
  float lp = log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.001, 16.0));
  float off = -2.4 - (regionLog(vUv, lp) + log2(max(gain, 1e-4)));
  gain *= exp2(off > 0.0 ? min(off, 4.0) * uLocal.x : max(off, -4.0) * uLocal.y);
  c *= gain * uWhite;
  // a single NaN/Inf pixel would otherwise turn into a black hole (or, through bloom, a black frame)
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  #if defined(TM_AGX)
    c = AgXToneMapping(c);
  #elif defined(TM_NEUTRAL)
    c = NeutralToneMapping(c);
  #elif defined(TM_FILM)
    c = gtToneMapping(c);
  #else
    c = ACESFilmicToneMapping(c);
  #endif
  // trim in display space: a soft S-curve around mid grey, saturation
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  vec3 s = c * c * (3.0 - 2.0 * c);
  c = mix(c, s, uContrast);
  // lens vignette (cos^4-ish falloff, very light)
  vec2 q = vUv - 0.5;
  q.x *= uResolution.x / uResolution.y;
  float v = 1.0 - uVignette * smoothstep(0.35, 1.05, length(q));
  c *= v;
  c = clamp(c, 0.0, 1.0);
  vec4 o = sRGBTransferOETF(vec4(c, 1.0));
  // fine luminance grain after encoding (≈ ±0.6 code values)
  float g = hashG(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  o.rgb += g * uGrain;
  gl_FragColor = o;
}
`;

export interface PostOptions {
  ao: boolean;
  bloom: boolean;
  samples: number;
}

export class PostStack {
  readonly sceneRT: THREE.WebGLRenderTarget;
  private aoRT: THREE.WebGLRenderTarget;
  private gtao: GTAOPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  readonly meter = new ExposureMeter();
  private readonly local = new LocalExposure();
  private width = 1;
  private height = 1;
  private opts: PostOptions;
  private camera: THREE.PerspectiveCamera;
  private scene: THREE.Scene;
  toneMap: ToneMap = 'film';

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, opts: PostOptions) {
    this.scene = scene;
    this.camera = camera;
    this.opts = opts;
    const depth = new THREE.DepthTexture(1, 1);
    depth.type = THREE.UnsignedIntType;
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: opts.samples,
      depthTexture: depth,
    });
    this.aoRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.grade = new THREE.ShaderMaterial({
      vertexShader: GRADE_VERT,
      fragmentShader: GRADE_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        tMeter: { value: null },
        tGrid: { value: null },
        // share of the shade / highlight offset that is corrected
        uLocal: { value: new THREE.Vector2(0.34, 0.24) },
        toneMappingExposure: { value: 1 },
        uExposure: { value: 1 },
        // a touch warmer than daylight balance: open shade is lit by blue sky
        uWhite: { value: new THREE.Vector3(1.025, 1.0, 0.955) },
        uContrast: { value: 0.16 },
        uSaturation: { value: 0.86 },
        uVignette: { value: 0.18 },
        uGrain: { value: 0.012 },
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(1, 1) },
      },
      depthTest: false,
      depthWrite: false,
      // tone mapping is done here explicitly; keep three from adding its own
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.grade);
    this.configure(opts);
  }

  configure(opts: PostOptions): void {
    this.opts = opts;
    if (this.sceneRT.samples !== opts.samples) {
      this.sceneRT.samples = opts.samples;
      this.sceneRT.dispose();
    }
    if (opts.ao && !this.gtao) {
      this.gtao = new GTAOPass(this.scene, this.camera, Math.max(1, this.width >> 1), Math.max(1, this.height >> 1));
      // read depth from the beauty pass, reconstruct normals from it
      this.gtao.setGBuffer(this.sceneRT.depthTexture ?? undefined);
      this.gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12, distanceFallOff: 0.9, screenSpaceRadius: false });
      this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      this.gtao.blendIntensity = 0.85;
    } else if (!opts.ao && this.gtao) {
      this.gtao.dispose();
      this.gtao = null;
    }
    if (opts.bloom && !this.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.1, 0.55, 1.0);
    } else if (!opts.bloom && this.bloom) {
      this.bloom.dispose();
      this.bloom = null;
    }
    this.setSize(this.width, this.height);
  }

  setSize(w: number, h: number): void {
    this.width = Math.max(1, Math.floor(w));
    this.height = Math.max(1, Math.floor(h));
    this.sceneRT.setSize(this.width, this.height);
    this.aoRT.setSize(this.width, this.height);
    this.gtao?.setSize(Math.max(1, this.width >> 1), Math.max(1, this.height >> 1));
    this.bloom?.setSize(this.width, this.height);
    (this.grade.uniforms.uResolution.value as THREE.Vector2).set(this.width, this.height);
  }

  set exposure(v: number) {
    this.grade.uniforms.uExposure.value = v;
  }

  /** Strength of the regional shade lift and highlight hold-back (0..1). */
  setLocal(shade: number, highlight: number): void {
    (this.grade.uniforms.uLocal.value as THREE.Vector2).set(shade, highlight);
  }

  setGrade(p: { contrast?: number; saturation?: number; vignette?: number; grain?: number; white?: THREE.Vector3 }): void {
    const u = this.grade.uniforms;
    if (p.contrast !== undefined) u.uContrast.value = p.contrast;
    if (p.saturation !== undefined) u.uSaturation.value = p.saturation;
    if (p.vignette !== undefined) u.uVignette.value = p.vignette;
    if (p.grain !== undefined) u.uGrain.value = p.grain;
    if (p.white) (u.uWhite.value as THREE.Vector3).copy(p.white);
  }

  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, dt: number): void {
    this.camera = camera;
    const prevTM = renderer.toneMapping;
    renderer.setRenderTarget(this.sceneRT);
    renderer.render(this.scene, camera);
    let src: THREE.WebGLRenderTarget = this.sceneRT;
    if (this.gtao) {
      this.gtao.camera = camera;
      this.gtao.render(renderer, this.aoRT, this.sceneRT, dt, false);
      src = this.aoRT;
    }
    this.grade.uniforms.tMeter.value = this.meter.update(renderer, src.texture, dt);
    this.grade.uniforms.tGrid.value = this.local.update(renderer, src.texture);
    if (this.bloom) this.bloom.render(renderer, src, src, dt, false);
    const def = this.toneMap === 'film' ? 'TM_FILM' : this.toneMap === 'agx' ? 'TM_AGX' : this.toneMap === 'neutral' ? 'TM_NEUTRAL' : 'TM_ACES';
    if (!(def in (this.grade.defines ?? {}))) {
      this.grade.defines = { [def]: '' };
      this.grade.needsUpdate = true;
    }
    this.grade.uniforms.tDiffuse.value = src.texture;
    this.grade.uniforms.uTime.value += dt;
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
    renderer.toneMapping = prevTM;
  }

  dispose(): void {
    this.sceneRT.dispose();
    this.aoRT.dispose();
    this.gtao?.dispose();
    this.bloom?.dispose();
    this.grade.dispose();
    this.quad.dispose();
    this.meter.dispose();
    this.local.dispose();
  }
}
