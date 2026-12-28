/**
 * Local exposure. A clear-sky street spans far more range than a display:
 * the shaded sidewalk sits 3-4 stops under the sunlit one. A camera with a
 * modern sensor compresses that range regionally, keeping local contrast.
 *
 * A bilateral grid (screen x, screen y, log luminance) holds the average
 * log luminance of each neighbourhood split by brightness, so the lookup at
 * a pixel returns the level of the region it belongs to and edges between
 * sun and shade do not halo. The grade shader pulls each region part-way
 * toward middle grey.
 */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const GX = 32;
const GY = 18;
const GZ = 14;
/** log2 range covered by the slices. */
const LO = -10;
const HI = 4;

const FRAG = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() {
  vec2 px = floor(gl_FragCoord.xy);
  float slice = floor(px.x / ${GX.toFixed(1)});
  vec2 cell = vec2(px.x - slice * ${GX.toFixed(1)}, px.y);
  float centre = mix(${LO.toFixed(1)}, ${HI.toFixed(1)}, slice / ${(GZ - 1).toFixed(1)});
  float s = 0.0;
  float w = 0.0;
  // 10x10 taps over a +-2-cell gaussian footprint
  for (int j = 0; j < 10; j++) for (int i = 0; i < 10; i++) {
    vec2 o = (vec2(float(i), float(j)) + 0.5) / 10.0 * 4.0 - 2.0;
    vec2 uv = (cell + 0.5 + o) / vec2(${GX.toFixed(1)}, ${GY.toFixed(1)});
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
    vec3 c = texture2D(tSrc, uv).rgb;
    float l = log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.001, 16.0));
    float d = (l - centre) / 1.6;
    float k = exp(-dot(o, o) * 0.6 - d * d);
    s += l * k;
    w += k;
  }
  gl_FragColor = vec4(s, w, 0.0, 1.0);
}
`;

/** GLSL: region log2 luminance at a pixel. Needs `uniform sampler2D tGrid`. */
export const LOCAL_EXPOSURE_GLSL = /* glsl */ `
uniform sampler2D tGrid;
vec2 gridSlice(vec2 uv, float slice) {
  float x = clamp(uv.x * ${GX.toFixed(1)}, 0.5, ${(GX - 0.5).toFixed(1)}) + slice * ${GX.toFixed(1)};
  return texture2D(tGrid, vec2(x / ${(GX * GZ).toFixed(1)}, uv.y)).rg;
}
float regionLog(vec2 uv, float l) {
  float z = clamp((l - (${LO.toFixed(1)})) / ${(HI - LO).toFixed(1)}, 0.0, 1.0) * ${(GZ - 1).toFixed(1)};
  float z0 = floor(z);
  vec2 g = mix(gridSlice(uv, z0), gridSlice(uv, min(z0 + 1.0, ${(GZ - 1).toFixed(1)})), z - z0);
  return g.y > 1e-4 ? g.x / g.y : l;
}
`;

export class LocalExposure {
  private readonly rt = new THREE.WebGLRenderTarget(GX * GZ, GY, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  private readonly mat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: FRAG,
    uniforms: { tSrc: { value: null } },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly quad = new FullScreenQuad(this.mat);

  update(renderer: THREE.WebGLRenderer, src: THREE.Texture): THREE.Texture {
    this.mat.uniforms.tSrc.value = src;
    renderer.setRenderTarget(this.rt);
    this.quad.render(renderer);
    return this.rt.texture;
  }

  dispose(): void {
    this.rt.dispose();
    this.mat.dispose();
    this.quad.dispose();
  }
}
