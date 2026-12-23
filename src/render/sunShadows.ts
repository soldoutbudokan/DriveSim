/**
 * Two-cascade sun shadows that do not shimmer.
 *
 * One directional light can't give both crisp contact shadows under the car
 * and the long shadows towers throw across a street 300 m away. Two lights
 * share the sun's direction and colour; each renders its own shadow map
 * fitted to a slice of the view frustum (0–SPLIT m, SPLIT–FAR m). A patched
 * light loop gives every fragment the near light below the split and the far
 * light beyond it (with a short cross-fade), so the sun is never counted twice.
 *
 * The fit uses each slice's bounding sphere (its size never changes as the
 * camera turns) and snaps the shadow camera to whole shadow-map texels, so
 * driving and turning don't make shadow edges crawl.
 */

import * as THREE from 'three';

/** x: split depth, y: blend width, z: unused, w: 1 = cascades active */
export const cascadeUniforms = {
  uSunCascade: { value: new Float32Array([60, 12, 0, 0]) },
};

const WEIGHT_GLSL = /* glsl */ `
uniform vec4 uSunCascade;
float sunCascadeWeight(const in int idx, const in float viewDepth) {
  if (uSunCascade.w < 0.5) return 1.0;
  float wNear = 1.0 - smoothstep(uSunCascade.x - uSunCascade.y, uSunCascade.x, viewDepth);
  if (idx == 0) return wNear;
  if (idx == 1) return 1.0 - wNear;
  return 1.0;
}
`;

let installed = false;
export function installSunCascades(): void {
  if (installed) return;
  installed = true;
  const anchor = 'getDirectionalLightInfo( directionalLight, directLight );';
  const src = THREE.ShaderChunk.lights_fragment_begin;
  if (!src.includes(anchor)) {
    console.warn('sunShadows: light loop anchor not found; cascades disabled');
    return;
  }
  THREE.ShaderChunk.lights_fragment_begin = src.replace(
    anchor,
    `${anchor}\n\t\tdirectLight.color *= sunCascadeWeight( UNROLLED_LOOP_INDEX, - geometryPosition.z );`,
  );
  // declare the helper next to the other light uniforms
  THREE.ShaderChunk.lights_pars_begin = `${THREE.ShaderChunk.lights_pars_begin}\n${WEIGHT_GLSL}`;
  Object.assign(THREE.UniformsLib.lights, cascadeUniforms);
  for (const key of Object.keys(THREE.ShaderLib) as Array<keyof typeof THREE.ShaderLib>) {
    const lib = THREE.ShaderLib[key] as { uniforms?: Record<string, THREE.IUniform> };
    if (lib.uniforms && 'directionalLights' in lib.uniforms) Object.assign(lib.uniforms, cascadeUniforms);
  }
}
installSunCascades();

interface Slice {
  near: number;
  far: number;
}

const UP = new THREE.Vector3(0, 1, 0);

export class SunShadows {
  /** Near cascade: also the "sun" the rest of the engine talks to. */
  readonly near: THREE.DirectionalLight;
  readonly far: THREE.DirectionalLight;
  cascades = true;
  private sliceNear: Slice = { near: 0.1, far: 60 };
  private sliceFar: Slice = { near: 50, far: 520 };
  private tmpC = new THREE.Vector3();
  private right = new THREE.Vector3();
  private upv = new THREE.Vector3();
  private fwd = new THREE.Vector3();

  constructor(near: THREE.DirectionalLight, far: THREE.DirectionalLight) {
    this.near = near;
    this.far = far;
    for (const l of [near, far]) {
      l.castShadow = true;
      l.shadow.camera.near = 1;
      l.shadow.autoUpdate = true;
    }
    near.shadow.bias = -0.0002;
    near.shadow.normalBias = 0.025;
    near.shadow.radius = 1.6;
    far.shadow.bias = -0.0004;
    far.shadow.normalBias = 0.12;
    far.shadow.radius = 1.2;
  }

  configure(cascades: boolean, nearSize: number, farSize: number, split = 60): void {
    this.cascades = cascades;
    this.sliceNear.far = cascades ? split : 110;
    this.sliceFar.near = split - 12;
    const u = cascadeUniforms.uSunCascade.value;
    u[0] = split;
    u[1] = 12;
    u[3] = cascades ? 1 : 0;
    this.far.castShadow = cascades;
    for (const [l, size] of [
      [this.near, nearSize],
      [this.far, farSize],
    ] as const) {
      if (l.shadow.mapSize.x !== size) {
        l.shadow.map?.dispose();
        l.shadow.map = null;
        l.shadow.mapSize.set(size, size);
      }
    }
  }

  /** Bounding sphere of a frustum slice: distance of its centre along the view axis and its radius. */
  private sphere(slice: Slice, fovDeg: number, aspect: number): { c: number; r: number } {
    const tv = Math.tan((fovDeg * Math.PI) / 360);
    const th = tv * aspect;
    const k2 = tv * tv + th * th;
    const { near: n, far: f } = slice;
    let c = ((f + n) * (1 + k2)) / 2;
    let r: number;
    if (c >= f) {
      c = f;
      r = f * Math.sqrt(k2);
    } else {
      r = Math.sqrt((f - c) * (f - c) + f * f * k2);
    }
    return { c, r };
  }

  /** Fit both shadow cameras to the view; call once per frame before rendering. */
  update(camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3): void {
    camera.getWorldDirection(this.fwd);
    // a fixed, generous fov keeps the sphere size constant while the camera zooms with speed
    const fov = Math.max(72, camera.fov);
    this.right.crossVectors(UP, sunDir);
    if (this.right.lengthSq() < 1e-8) this.right.set(1, 0, 0);
    this.right.normalize();
    this.upv.crossVectors(sunDir, this.right).normalize();
    this.fit(this.near, this.sliceNear, camera, fov, sunDir);
    if (this.cascades) this.fit(this.far, this.sliceFar, camera, fov, sunDir);
  }

  private fit(light: THREE.DirectionalLight, slice: Slice, camera: THREE.PerspectiveCamera, fov: number, sunDir: THREE.Vector3): void {
    const { c, r } = this.sphere(slice, fov, camera.aspect);
    const radius = Math.ceil(r);
    const center = this.tmpC.copy(camera.position).addScaledVector(this.fwd, c);
    // snap to texels in the light's view plane
    const texel = (2 * radius) / light.shadow.mapSize.x;
    const cr = center.dot(this.right);
    const cu = center.dot(this.upv);
    center.addScaledVector(this.right, Math.floor(cr / texel) * texel - cr);
    center.addScaledVector(this.upv, Math.floor(cu / texel) * texel - cu);
    // pull the light back far enough to catch tall towers outside the slice
    const back = radius + 420;
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(sunDir, back);
    const cam = light.shadow.camera;
    if (cam.right !== radius || cam.far !== back + radius + 40) {
      cam.left = -radius;
      cam.right = radius;
      cam.top = radius;
      cam.bottom = -radius;
      cam.near = 1;
      cam.far = back + radius + 40;
      cam.updateProjectionMatrix();
    }
  }
}
