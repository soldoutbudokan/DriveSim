/**
 * Lake Ontario water. A MeshPhysicalMaterial (ior 1.333, so F0 ≈ 0.02 and
 * the Fresnel ramp is physically right) whose normal is rebuilt per pixel
 * from six layers of an animated, tileable wave-slope texture at four
 * scales (61 m swell down to 1.3 m chop), two directions per scale so the
 * pattern evolves instead of sliding. The texture stores mean slopes in RG
 * and mean squared slopes in BA (LEAN mapping): as mip levels average the
 * detail away, the lost slope variance is folded into GGX roughness, so the
 * distant lake keeps a correct broad sun-glitter path and blurred sky
 * reflection instead of turning into a mirror or sparkling noise.
 *
 * Reflections come from the scene environment (the sky); rays that would
 * dip below the horizon are bent back up so wave backs don't pick up the
 * environment's ground colour. The water body colour shifts from slate blue
 * offshore to murky green-grey within ~150 m of the dock walls. Layer UV
 * offsets are evaluated on the CPU in double precision around the camera, so
 * the fine chop stays crisp kilometres from the world origin.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { WATER_Y, shoreZ } from './geo';

/* ------------------------------------------------------------------ */
/* wave slope texture                                                  */
/* ------------------------------------------------------------------ */

const SLOPE_RANGE = 4; // stored slope range in RMS units (±4σ)
let slopeTex: THREE.DataTexture | null = null;

/**
 * Tileable wave field: a sum of directional cosine waves with integer
 * wave-vectors (so it wraps exactly), amplitude ∝ k⁻² (a saturation-range
 * spectrum), spread ±70° around the wind. Encodes RMS-normalised slopes.
 */
export function waveSlopeTexture(): THREE.DataTexture {
  if (slopeTex) return slopeTex;
  const N = 256;
  const rng = mulberry32(424242);
  const K = 110;
  const kx: number[] = [];
  const ky: number[] = [];
  const amp: number[] = [];
  const ph: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; kx.length < K && i < K * 20; i++) {
    const kmag = 2 * Math.pow(24, rng()); // 2..48 cycles per tile, log-uniform
    // directional spread: mostly downwind, some cross-sea
    const g = (rng() + rng() + rng() - 1.5) * 0.95;
    const th = g + (rng() < 0.12 ? Math.PI * (rng() - 0.5) : 0);
    const ix = Math.round(kmag * Math.cos(th));
    const iy = Math.round(kmag * Math.sin(th));
    if (ix === 0 && iy === 0) continue;
    const key = `${ix},${iy}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const km = Math.hypot(ix, iy);
    kx.push(ix);
    ky.push(iy);
    amp.push((0.6 + 0.8 * rng()) / (km * km));
    ph.push(rng() * Math.PI * 2);
  }
  const sx = new Float32Array(N * N);
  const sy = new Float32Array(N * N);
  const sa = new Float32Array(N);
  const ca = new Float32Array(N);
  const sb = new Float32Array(N);
  const cb = new Float32Array(N);
  for (let w = 0; w < kx.length; w++) {
    const A = amp[w] * Math.PI * 2;
    for (let i = 0; i < N; i++) {
      const a = (Math.PI * 2 * kx[w] * i) / N + ph[w];
      const b = (Math.PI * 2 * ky[w] * i) / N;
      sa[i] = Math.sin(a);
      ca[i] = Math.cos(a);
      sb[i] = Math.sin(b);
      cb[i] = Math.cos(b);
    }
    const ax = -A * kx[w];
    const ay = -A * ky[w];
    for (let y = 0; y < N; y++) {
      const sby = sb[y];
      const cby = cb[y];
      const row = y * N;
      for (let x = 0; x < N; x++) {
        const s = sa[x] * cby + ca[x] * sby; // sin(a + b)
        sx[row + x] += ax * s;
        sy[row + x] += ay * s;
      }
    }
  }
  // normalise to unit RMS per component (isotropic scale)
  let ss = 0;
  for (let i = 0; i < N * N; i++) ss += sx[i] * sx[i] + sy[i] * sy[i];
  const rms = Math.sqrt(ss / (2 * N * N));
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const x = sx[i] / rms;
    const y = sy[i] / rms;
    data[i * 4] = Math.round(THREE.MathUtils.clamp(x / (2 * SLOPE_RANGE) + 0.5, 0, 1) * 255);
    data[i * 4 + 1] = Math.round(THREE.MathUtils.clamp(y / (2 * SLOPE_RANGE) + 0.5, 0, 1) * 255);
    data[i * 4 + 2] = Math.round(THREE.MathUtils.clamp((x * x) / (SLOPE_RANGE * SLOPE_RANGE), 0, 1) * 255);
    data[i * 4 + 3] = Math.round(THREE.MathUtils.clamp((y * y) / (SLOPE_RANGE * SLOPE_RANGE), 0, 1) * 255);
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.colorSpace = THREE.NoColorSpace;
  t.premultiplyAlpha = false;
  t.needsUpdate = true;
  slopeTex = t;
  return t;
}

/* ------------------------------------------------------------------ */
/* material                                                            */
/* ------------------------------------------------------------------ */

interface Layer {
  /** Tile size (m). */
  L: number;
  /** Direction of travel (radians, 0 = +x). */
  dir: number;
  /** Phase speed (m/s). */
  c: number;
  /** RMS slope of this layer. */
  s: number;
}

// wind from the WSW: waves run toward the ENE (+x, slightly -z)
const WIND = -0.28;
const LAYERS: Layer[] = [
  { L: 61, dir: WIND + 0.12, c: 4.6, s: 0.045 },
  { L: 17.3, dir: WIND - 0.35, c: 2.5, s: 0.06 },
  { L: 13.1, dir: WIND + 0.55, c: 2.2, s: 0.045 },
  { L: 4.9, dir: WIND + 0.2, c: 1.35, s: 0.065 },
  { L: 3.7, dir: WIND - 0.75, c: 1.15, s: 0.045 },
  { L: 1.31, dir: WIND - 0.1, c: 0.7, s: 0.05 },
];

const VERT_PARS = /* glsl */ `
uniform vec2 uWaterOrigin;
varying vec2 vWLocal;
varying vec3 vWPos;
`;
const VERT_MAIN = /* glsl */ `
  {
    vec4 wp = modelMatrix * vec4(transformed, 1.0);
    vWPos = wp.xyz;
    vWLocal = wp.xz - uWaterOrigin;
  }
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uSlope;
uniform vec4 uLayerM[${LAYERS.length}];
uniform vec2 uLayerO[${LAYERS.length}];
uniform float uLayerS[${LAYERS.length}];
uniform float uChop;
uniform float uSlopeRMS;
uniform vec3 uDeep;
uniform vec3 uMurk;
uniform float uTimeW;
varying vec2 vWLocal;
varying vec3 vWPos;

float wSmooth(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float wShoreZ(float x) {
  float base = 742.0 + 300.0 * wSmooth((x - 120.0) / 620.0) + 140.0;
  float hb = (x + 4300.0) / 520.0;
  float op = (x + 1500.0) / 380.0;
  return base + (x < 500.0 ? sin(x * 0.011) * 6.0 + sin(x * 0.027 + 1.3) * 3.0 : 0.0)
    + 230.0 * exp(-hb * hb) + 95.0 * exp(-op * op * op * op);
}

// world-space slope (xz) and the slope variance lost to filtering
vec3 waterSlope(out float dist) {
  dist = length(vWPos - cameraPosition);
  vec2 s = vec2(0.0);
  float var = 0.0;
  for (int i = 0; i < ${LAYERS.length}; i++) {
    vec4 m = uLayerM[i];
    vec2 uv = vec2(m.x * vWLocal.x + m.y * vWLocal.y, m.z * vWLocal.x + m.w * vWLocal.y) + uLayerO[i];
    vec4 t = texture2D(uSlope, uv);
    vec2 mean = (t.rg - 0.5) * ${(2 * SLOPE_RANGE).toFixed(1)};
    vec2 sq = t.ba * ${(SLOPE_RANGE * SLOPE_RANGE).toFixed(1)};
    vec2 v = max(sq - mean * mean, vec2(0.0));
    float a = uLayerS[i] * uChop;
    // rotate the texture-space slope back to world (rows of m are the rotated axes / L)
    vec2 ax = normalize(m.xy);
    vec2 ay = normalize(m.zw);
    s += a * (mean.x * ax + mean.y * ay);
    var += a * a * (v.x + v.y);
  }
  return vec3(s, var);
}

`;

const FRAG_IBL = /* glsl */ `
#ifdef USE_ENVMAP
vec3 waterIBL(const in vec3 viewDir, const in vec3 n, const in float roughness) {
  #ifdef ENVMAP_TYPE_CUBE_UV
    vec3 r = reflect(-viewDir, n);
    r = inverseTransformDirection(r, viewMatrix);
    // On open water a ray reflected below the horizon hits the next wave and sees
    // sky again, so the effective reflected radiance is sky only. Keep the ray on
    // the sky side and cap the prefilter width: the wide LEAN lobe is for the sun
    // glitter, and at full width the prefiltered env would average in the dark
    // below-horizon ground of the sky dome.
    float rEnv = min(roughness, 0.28);
    r.y = max(r.y, 0.006 + 0.9 * rEnv * rEnv);
    r = normalize(r);
    vec4 env = textureCubeUV(envMap, envMapRotation * r, rEnv);
    return env.rgb * envMapIntensity;
  #else
    return vec3(0.0);
  #endif
}
#endif
`;

const FRAG_NORMAL = /* glsl */ `
  float wDist;
  vec3 wsv = waterSlope(wDist);
  // cat's-paw gust patches: slow large-scale modulation of the chop strength
  float gust = (texture2D(uSlope, vWPos.xz * 0.0013 + vec2(uTimeW * 0.0011, uTimeW * 0.0004)).r - 0.5) * 8.0
             + (texture2D(uSlope, vWPos.xz * 0.00041 + vec2(0.37, uTimeW * 0.0003)).g - 0.5) * 8.0;
  float chopMul = clamp(1.0 + 0.16 * gust, 0.6, 1.45);
  vec2 wSlope = wsv.xy * chopMul;
  float wVar = wsv.z * chopMul * chopMul;
  // Masking: from a low vantage the facets tilted toward the viewer cover more of
  // each pixel than those tilted away, so the visible mean normal leans toward the
  // camera by a fraction of the total slope RMS. This raises the reflected ray
  // (bluer sky, lower Fresnel) exactly where a flat-mean normal would read silver.
  vec3 wV = normalize(cameraPosition - vWPos);
  vec2 toCam = normalize(wV.xz + 1e-5);
  float graze = smoothstep(0.02, 0.35, 1.0 - wV.y);
  wSlope -= toCam * (uSlopeRMS * chopMul * 0.55 * graze);
  vec3 wN = normalize(vec3(-wSlope.x, 1.0, -wSlope.y));
  normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
`;

const FRAG_ROUGH = /* glsl */ `
  {
    // LEAN: unresolved slope variance widens the GGX lobe (alpha^2 = alpha0^2 + m^2)
    float a0 = roughnessFactor * roughnessFactor;
    float alpha = sqrt(a0 * a0 + wVar * 1.15);
    roughnessFactor = clamp(sqrt(alpha), 0.06, 0.6);
  }
`;

const FRAG_COLOR = /* glsl */ `
  {
    float dShore = vWPos.z - wShoreZ(vWPos.x);
    float murk = 1.0 - smoothstep(10.0, 170.0, dShore);
    diffuseColor.rgb = mix(uDeep, uMurk, murk);
  }
`;

export interface WaterHandle {
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  /** 0 = clear, 1 = overcast/steel (dulls the colour). */
  setOvercast(f: number): void;
  setNight(f: number): void;
}

/**
 * Grid mesh for the lake: the first row follows the shoreline (a few metres
 * under the dock wall / armour stone), rows spread out geometrically toward
 * the horizon, columns are densest in front of the city.
 */
function lakeGeometry(zFar: number, xHalf: number): THREE.BufferGeometry {
  const nx = 160;
  const nz = 64;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nz; j++) {
    const t = j / nz;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const x = -xHalf + 2 * xHalf * (0.5 + 0.5 * Math.sign(u - 0.5) * Math.pow(Math.abs(u - 0.5) * 2, 1.8));
      const zN = shoreZ(x) - 6;
      const z = zN + (zFar - zN) * Math.pow(t, 2.6);
      pos.push(x, 0, z);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  return g;
}

const DEEP_SUN = new THREE.Color(0x235a7a);
const DEEP_GREY = new THREE.Color(0x3c4a52);
const MURK = new THREE.Color(0x2c4644);

export function buildLake(group: THREE.Group): WaterHandle {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x235a7a,
    roughness: 0.07,
    metalness: 0,
    ior: 1.333,
    specularIntensity: 1,
    envMapIntensity: 1,
    // the play area's grass plane runs on under the lake ~0.35 m lower; at grazing
    // angles 1 km out that is below depth-buffer precision (near plane 0.1 m), so
    // pull the water one depth-slope step forward: it then always wins, at the
    // cost of at most ~1 px where it meets the dock walls
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
  const M: THREE.Vector4[] = LAYERS.map(() => new THREE.Vector4());
  const O: THREE.Vector2[] = LAYERS.map(() => new THREE.Vector2());
  const S: number[] = LAYERS.map((l) => l.s);
  const origin = new THREE.Vector2();
  LAYERS.forEach((l, i) => {
    const c = Math.cos(l.dir);
    const s = Math.sin(l.dir);
    // rows: rotated u axis (along travel) and v axis, divided by the tile size
    M[i].set(c / l.L, s / l.L, -s / l.L, c / l.L);
  });
  const uniforms = {
    uSlope: { value: waveSlopeTexture() },
    uLayerM: { value: M },
    uLayerO: { value: O },
    uLayerS: { value: S },
    uChop: { value: 1 },
    uSlopeRMS: { value: Math.sqrt(LAYERS.reduce((a, l) => a + l.s * l.s, 0)) },
    uDeep: { value: new THREE.Color().copy(DEEP_SUN) },
    uMurk: { value: new THREE.Color().copy(MURK) },
    uTimeW: { value: 0 },
    uWaterOrigin: { value: origin },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOR}`)
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <clearcoat_normal_fragment_begin>', `${FRAG_ROUGH}\n#include <clearcoat_normal_fragment_begin>`)
      .replace('#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>\n${FRAG_IBL}`);
    // the IBL call lives inside an included chunk: inline it so the replacement above can apply
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      THREE.ShaderChunk.lights_fragment_maps.replace('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )', 'waterIBL( geometryViewDir, geometryNormal, material.roughness )'),
    );
  };
  mat.customProgramCacheKey = () => 'lake-water-v1';

  const geo = lakeGeometry(18000, 18000);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = WATER_Y;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.name = 'lakeOntario';
  mesh.renderOrder = -2;

  const t0 = performance.now();
  mesh.onBeforeRender = (_r, _s, camera) => {
    const t = (performance.now() - t0) / 1000;
    uniforms.uTimeW.value = t;
    // origin at the camera (double precision on the CPU); per-layer offsets absorb it exactly
    const ox = camera.position.x;
    const oz = camera.position.z;
    origin.set(ox, oz);
    LAYERS.forEach((l, i) => {
      const m = M[i];
      const u = m.x * ox + m.y * oz + (l.c * t) / l.L;
      const v = m.z * ox + m.w * oz;
      O[i].set(u - Math.floor(u), v - Math.floor(v));
    });
  };
  group.add(mesh);

  const handle: WaterHandle = {
    mesh,
    material: mat,
    setOvercast(f: number): void {
      uniforms.uDeep.value.lerpColors(DEEP_SUN, DEEP_GREY, f);
      uniforms.uChop.value = 1 + f * 0.25;
    },
    setNight(f: number): void {
      // body colour darkens with the light; the env map already darkens the reflection
      uniforms.uDeep.value.copy(DEEP_SUN).multiplyScalar(1 - 0.6 * f);
      uniforms.uMurk.value.copy(MURK).multiplyScalar(1 - 0.6 * f);
    },
  };
  return handle;
}
