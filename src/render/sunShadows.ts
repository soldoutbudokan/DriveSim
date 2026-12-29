/**
 * Cascaded sun shadows that do not shimmer.
 *
 * One directional light can't give crisp contact shadows under the car, clean
 * eave and railing shadows on the houses beside it, and the long shadows
 * towers throw across a street 300 m away. Three lights share the sun's
 * direction and colour; each renders its own shadow map fitted to a slice of
 * the view frustum. A patched light loop weights them by view depth (with a
 * short cross-fade), so the sun is never counted twice.
 *
 * The fit uses each slice's bounding sphere (its size never changes as the
 * camera turns) and snaps the shadow camera to whole shadow-map texels, so
 * driving and turning don't make shadow edges crawl. The outer cascades
 * cover ground the camera crosses slowly, so they are re-rendered every few
 * frames instead of every frame.
 */

import * as THREE from 'three';

/**
 * Layer for objects drawn only into shadow maps. three tests the main
 * camera's layers in the shadow pass, but only after it has gathered the
 * objects for the main pass, so switching the layer on in between shows
 * these to the sun and to nobody else.
 */
export const SHADOW_LAYER = 7;
/** Which cascades an object casts into: userData.cascades = bit mask (1 near, 2 mid, 4 far). */
export const NEAR_CASCADES = 0b011;
export const FAR_CASCADE = 0b100;

/** x,y: near/mid split and blend; z,w: mid/far split and blend. A split of 0 disables the cascade beyond it. */
export const cascadeUniforms = {
  uSunCascade: { value: new Float32Array([26, 6, 85, 14]) },
};

const WEIGHT_GLSL = /* glsl */ `
uniform vec4 uSunCascade;
float sunCascadeWeight(const in int idx, const in float viewDepth) {
  float a = uSunCascade.x > 0.0 ? smoothstep(uSunCascade.x - uSunCascade.y, uSunCascade.x, viewDepth) : 0.0;
  float b = uSunCascade.z > 0.0 ? smoothstep(uSunCascade.z - uSunCascade.w, uSunCascade.z, viewDepth) : 0.0;
  if (idx == 0) return 1.0 - a;
  if (idx == 1) return a * (1.0 - b);
  if (idx == 2) return a * b;
  return 1.0;
}
`;

/**
 * three's PCF rotates five samples per pixel with a noise pattern, which shows
 * up as a dotted weave on every shadow edge and grazing surface. This is the
 * fixed 5x5-texel tent (nine bilinear compares): smooth and still.
 */
const TENT_GLSL = /* glsl */ `
				vec2 uvT = shadowCoord.xy * shadowMapSize;
				vec2 baseT = floor( uvT + 0.5 );
				vec2 st = uvT + 0.5 - baseT;
				baseT = ( baseT - 0.5 ) / shadowMapSize;
				vec3 uw = vec3( 4.0 - 3.0 * st.x, 7.0, 1.0 + 3.0 * st.x );
				vec3 vw = vec3( 4.0 - 3.0 * st.y, 7.0, 1.0 + 3.0 * st.y );
				vec3 uo = vec3( ( 3.0 - 2.0 * st.x ) / uw.x - 2.0, ( 3.0 + st.x ) / uw.y, st.x / uw.z + 2.0 ) / shadowMapSize.x;
				vec3 vo = vec3( ( 3.0 - 2.0 * st.y ) / vw.x - 2.0, ( 3.0 + st.y ) / vw.y, st.y / vw.z + 2.0 ) / shadowMapSize.y;
				shadow = (
					uw.x * vw.x * texture( shadowMap, vec3( baseT + vec2( uo.x, vo.x ), shadowCoord.z ) ) +
					uw.y * vw.x * texture( shadowMap, vec3( baseT + vec2( uo.y, vo.x ), shadowCoord.z ) ) +
					uw.z * vw.x * texture( shadowMap, vec3( baseT + vec2( uo.z, vo.x ), shadowCoord.z ) ) +
					uw.x * vw.y * texture( shadowMap, vec3( baseT + vec2( uo.x, vo.y ), shadowCoord.z ) ) +
					uw.y * vw.y * texture( shadowMap, vec3( baseT + vec2( uo.y, vo.y ), shadowCoord.z ) ) +
					uw.z * vw.y * texture( shadowMap, vec3( baseT + vec2( uo.z, vo.y ), shadowCoord.z ) ) +
					uw.x * vw.z * texture( shadowMap, vec3( baseT + vec2( uo.x, vo.z ), shadowCoord.z ) ) +
					uw.y * vw.z * texture( shadowMap, vec3( baseT + vec2( uo.y, vo.z ), shadowCoord.z ) ) +
					uw.z * vw.z * texture( shadowMap, vec3( baseT + vec2( uo.z, vo.z ), shadowCoord.z ) )
				) / 144.0;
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
  // Most lights add nothing to most pixels: two of the three cascades, the
  // moon by day, the headlights when off. Skip their shadow lookups and
  // reflection maths instead of multiplying the result by zero.
  const dirAt = src.indexOf('NUM_DIR_LIGHTS > 0');
  const call = 'RE_Direct( directLight, geometryPosition,';
  const lit = 'if ( directLight.color.r + directLight.color.g + directLight.color.b > 0.0 ) ';
  THREE.ShaderChunk.lights_fragment_begin =
    src.slice(0, dirAt).replaceAll(call, lit + call) +
    src
      .slice(dirAt)
      .replaceAll(call, lit + call)
      .replace('DirectionalLight directionalLight;', 'DirectionalLight directionalLight;\n\tfloat sunW = 0.0;')
      .replace(anchor, `${anchor}\n\t\tsunW = sunCascadeWeight( UNROLLED_LOOP_INDEX, - geometryPosition.z );\n\t\tdirectLight.color *= sunW;`)
      .replace('( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap', '( sunW > 0.0 && receiveShadow ) ? getShadow( directionalShadowMap');
  {
    const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
    const from = chunk.indexOf('vec2 texelSize = vec2( 1.0 ) / shadowMapSize;');
    const to = chunk.indexOf(') * 0.2;', from);
    if (from < 0 || to < 0) console.warn('sunShadows: PCF anchor not found; keeping the default filter');
    else THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, from) + TENT_GLSL + chunk.slice(to + ') * 0.2;'.length);
  }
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
  /** Lights in scene order: [near (the "sun" the engine talks to), mid, far]. */
  readonly lights: readonly THREE.DirectionalLight[];
  /** How many cascades are drawn (1..3). */
  count = 3;
  private slices: Slice[] = [
    { near: 0.1, far: 26 },
    { near: 20, far: 85 },
    { near: 70, far: 520 },
  ];
  /** Frames between re-renders of each cascade. */
  private static readonly EVERY = [1, 2, 6];
  /** The camera whose layers the shadow pass reads. */
  private view: THREE.Camera | null = null;
  private frame = 0;
  private stale = true;
  private readonly lastCam = new THREE.Vector3(1e9, 0, 0);
  private readonly lastSun = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private right = new THREE.Vector3();
  private upv = new THREE.Vector3();
  private fwd = new THREE.Vector3();

  constructor(lights: readonly THREE.DirectionalLight[]) {
    this.lights = lights;
    const bias = [-0.00012, -0.0002, -0.0004];
    const normalBias = [0.016, 0.04, 0.14];
    const radius = [2.0, 1.5, 1.2];
    lights.forEach((l, i) => {
      // the far cascade only needs what throws a shadow across a street 100 m
      // away: skip hardware, people and other small casters
      const f = l.shadow.getFrustum();
      const base = f.intersectsObject.bind(f);
      f.intersectsObject = (o) => {
        const mask = o.userData.cascades as number | undefined;
        if (mask !== undefined) return (mask & (1 << i)) !== 0 && (!o.userData.unbounded ? base(o) : true);
        if (i === 2) {
          const m = o as THREE.Mesh;
          if (m.name.startsWith('kit:')) return false;
          const s = m.geometry?.boundingSphere;
          if (s && s.radius <= 6) return false;
        }
        return base(o);
      };
      l.shadow.getFrustum = () => {
        this.view?.layers.enable(SHADOW_LAYER);
        return f;
      };
      l.castShadow = true;
      l.shadow.camera.near = 1;
      l.shadow.autoUpdate = false;
      l.shadow.bias = bias[i];
      l.shadow.normalBias = normalBias[i];
      l.shadow.radius = radius[i];
    });
  }

  /** `farSize` 0 drops the far cascade. */
  configure(on: boolean, size: number, farSize: number): void {
    this.count = !on ? 1 : farSize > 0 ? 3 : 2;
    this.slices[1].far = this.count === 3 ? 85 : 130;
    const u = cascadeUniforms.uSunCascade.value;
    u[0] = on ? 26 : 0;
    u[2] = this.count === 3 ? 85 : 0;
    this.lights.forEach((l, i) => {
      l.castShadow = on && i < this.count;
      const sz = i === 2 ? Math.max(512, farSize) : size;
      if (l.shadow.mapSize.x !== sz) {
        l.shadow.map?.dispose();
        l.shadow.map = null;
        l.shadow.mapSize.set(sz, sz);
      }
    });
    this.stale = true;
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

  /** Fit the shadow cameras that are due this frame; call once per frame before rendering. */
  update(camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3): void {
    this.view = camera;
    camera.layers.disable(SHADOW_LAYER);
    // the number of casting lights is baked into every lit program, so at
    // night the lights stay on the list and their maps are simply left alone
    // (but each must exist once: a program with an unbound shadow map draws nothing)
    if (this.lights[0].intensity <= 0.05 && this.lights.every((l) => l.shadow.map)) {
      this.stale = true;
      return;
    }
    this.frame++;
    camera.getWorldDirection(this.fwd);
    const force = this.stale || camera.position.distanceToSquared(this.lastCam) > 400 || sunDir.distanceToSquared(this.lastSun) > 1e-5;
    this.lastCam.copy(camera.position);
    if (force) this.lastSun.copy(sunDir);
    this.stale = false;
    // a fixed, generous fov keeps the sphere size constant while the camera zooms with speed
    const fov = Math.max(72, camera.fov);
    this.right.crossVectors(UP, sunDir);
    if (this.right.lengthSq() < 1e-8) this.right.set(1, 0, 0);
    this.right.normalize();
    this.upv.crossVectors(sunDir, this.right).normalize();
    for (let i = 0; i < this.count; i++) {
      // stagger the outer cascades so they never land on the same frame
      if (!force && (this.frame + i * 3) % SunShadows.EVERY[i] !== 0) continue;
      this.fit(this.lights[i], this.slices[i], camera, fov, sunDir);
      this.lights[i].shadow.needsUpdate = true;
    }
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
