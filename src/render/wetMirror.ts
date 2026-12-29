/**
 * Mirror image of the street for wet pavement. When the road is wet the
 * scene is drawn once more from below the road plane (half size, mipmapped)
 * and the pavement shaders read it back through their own film of water:
 * sharp in puddles, smeared vertically on wet asphalt. This is what puts the
 * shop signs, headlights and signal heads into the road on a rainy night.
 */

import * as THREE from 'three';

/** Shared by every pavement material. */
export const wetMirrorUniforms = {
  uMirrorTex: { value: null as THREE.Texture | null },
  uMirrorMat: { value: new THREE.Matrix4() },
  uMirrorOn: { value: 0 },
};

export const WET_MIRROR_GLSL = /* glsl */ `
uniform sampler2D uMirrorTex;
uniform mat4 uMirrorMat;
uniform float uMirrorOn;
void rWetMirror(inout ReflectedLight rl, vec3 wpos, vec3 tn, float rough, float wet) {
  if (uMirrorOn < 0.5 || wet < 0.02) return;
  vec4 q = uMirrorMat * vec4(wpos, 1.0);
  if (q.w <= 0.0) return;
  vec2 uv = q.xy / q.w;
  vec3 V = cameraPosition - wpos;
  float dist = length(V);
  float cosV = clamp(V.y / dist, 0.02, 1.0);
  // surface slopes tilt the ray; mostly along the view for grazing angles
  uv += tn.xy * vec2(0.05, 0.09) * rough * 2.5;
  float spread = 0.012 + rough * 0.13;
  float lod = 0.4 + rough * 5.0;
  vec3 c = vec3(0.0);
  float w = 0.0;
  for (int i = -3; i <= 3; i++) {
    float f = float(i) / 3.0;
    float k = exp(-2.2 * f * f);
    vec2 u = clamp(uv + vec2(0.0, f * spread), vec2(0.002), vec2(0.998));
    c += min(textureLod(uMirrorTex, u, lod).rgb, vec3(24.0)) * k;
    w += k;
  }
  c /= w;
  float F = 0.025 + 0.975 * pow(clamp(1.0 - cosV, 0.0, 1.0), 5.0);
  // broken film on open asphalt, closed film in puddles
  float film = mix(1.0, 0.5, smoothstep(0.06, 0.4, rough));
  rl.indirectSpecular = mix(rl.indirectSpecular, c * F * film, clamp(wet * 1.2, 0.0, 1.0));
}
`;

export class WetMirror {
  private rt: THREE.WebGLRenderTarget | null = null;
  private readonly cam = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly clip = new THREE.Vector4();
  private readonly q = new THREE.Vector4();

  /** Draw the reflection for a camera above the plane y = `level`. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, level: number, hide: THREE.Object3D[]): void {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(2, Math.min(960, size.x >> 1));
    const h = Math.max(2, Math.round((w * size.y) / size.x));
    if (!this.rt) {
      this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    } else if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);

    camera.updateMatrixWorld();
    const cam = this.cam;
    const pos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const e = camera.matrixWorld.elements;
    const look = new THREE.Vector3(-e[8], -e[9], -e[10]);
    const up = new THREE.Vector3(e[4], e[5], e[6]);
    cam.position.set(pos.x, 2 * level - pos.y, pos.z);
    cam.up.set(up.x, -up.y, up.z).negate();
    cam.up.set(up.x, -up.y, up.z);
    cam.lookAt(cam.position.x + look.x, cam.position.y - look.y, cam.position.z + look.z);
    cam.near = camera.near;
    cam.far = Math.min(camera.far, 900);
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();

    wetMirrorUniforms.uMirrorMat.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse);

    // oblique near plane: nothing below the road may show (Lengyel)
    this.plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, level + 0.03, 0)).applyMatrix4(cam.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const p = cam.projectionMatrix;
    const pe = p.elements;
    this.q.set((Math.sign(this.clip.x) + pe[8]) / pe[0], (Math.sign(this.clip.y) + pe[9]) / pe[5], -1, (1 + pe[10]) / pe[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    pe[2] = this.clip.x;
    pe[6] = this.clip.y;
    pe[10] = this.clip.z + 1;
    pe[14] = this.clip.w;
    cam.projectionMatrixInverse.copy(p).invert();

    const vis = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    const prev = renderer.getRenderTarget();
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    wetMirrorUniforms.uMirrorOn.value = 0;
    wetMirrorUniforms.uMirrorTex.value = null;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
    hide.forEach((o, i) => (o.visible = vis[i]));
    wetMirrorUniforms.uMirrorTex.value = this.rt.texture;
    wetMirrorUniforms.uMirrorOn.value = 1;
  }

  off(): void {
    wetMirrorUniforms.uMirrorOn.value = 0;
  }
}
