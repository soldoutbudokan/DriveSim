/**
 * Aerial perspective for every material that uses scene fog.
 *
 * three.js's stock fog is a flat colour by depth. Real distance haze is
 * neither: its colour depends on where you look relative to the sun (warm
 * and bright toward it, bluer away from it) and its density falls off with
 * height, so a tower's top stays crisper than the street at its foot and the
 * CN Tower at 1.5 km reads hazy blue-grey without the nearby blocks going
 * milky. This module swaps the fog shader chunks once, globally, before any
 * material compiles:
 *
 *  - `scene.fog` stays a THREE.Fog, but `far` is read as the meteorological
 *    visibility (metres; ~5 % contrast left) and `near` as the haze scale
 *    height (metres). The weather system sets both.
 *  - The in-scatter colour comes from three horizon colours (toward the sun,
 *    90° to it, away from it) plus a forward-scatter glow, all computed by
 *    the sky model each frame and shared with every program by reference.
 */

import * as THREE from 'three';

/** Shared uniform payloads (Float32Arrays are passed by reference through three's uniform cloning). */
export const fogUniforms = {
  uFogSunDir: { value: new Float32Array([0, 1, 0]) },
  uFogColSun: { value: new Float32Array([0.7, 0.75, 0.8]) },
  uFogColSide: { value: new Float32Array([0.6, 0.68, 0.78]) },
  uFogColAway: { value: new Float32Array([0.55, 0.65, 0.78]) },
  /** x: forward-glow strength, y: glow exponent, z: min haze (fraction), w: 1 = enabled */
  uFogParams: { value: new Float32Array([0.0, 10.0, 0.0, 1.0]) },
};

const PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogView;
#endif
`;

const VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogView = mvPosition.xyz;
#endif
`;

const PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogView;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform vec3 uFogSunDir;
  uniform vec3 uFogColSun;
  uniform vec3 uFogColSide;
  uniform vec3 uFogColAway;
  uniform vec4 uFogParams;

  // optical depth of exponential height fog from the eye to a point
  float atmoFogDepth(float dist, float camY, float dy, float sigma0, float scaleH) {
    float b = 1.0 / max(scaleH, 1.0);
    float h0 = max(camY, 0.0);
    float x = b * dy;
    float f = abs(x) > 1e-3 ? (1.0 - exp(-x)) / x : 1.0 - 0.5 * x;
    return sigma0 * dist * exp(-b * h0) * f;
  }
  vec3 atmoFogColor(vec3 dir) {
    if (uFogParams.w < 0.5) return fogColor;
    vec2 sh = uFogSunDir.xz;
    vec2 dh = dir.xz;
    float ls = length(sh);
    float ld = length(dh);
    float cs = (ls > 1e-4 && ld > 1e-4) ? dot(sh / ls, dh / ld) : 0.0;
    vec3 c = cs > 0.0 ? mix(uFogColSide, uFogColSun, cs) : mix(uFogColSide, uFogColAway, -cs);
    float mu = max(dot(dir, uFogSunDir), 0.0);
    return c * (1.0 + uFogParams.x * pow(mu, uFogParams.y));
  }
#endif
`;

const FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
  #else
    float fogDist = length( vFogView );
    vec3 fogDir = fogDist > 1e-4 ? transpose( mat3( viewMatrix ) ) * ( vFogView / fogDist ) : vec3( 0.0, 0.0, -1.0 );
    // fogFar = visibility (3 optical depths), fogNear = haze scale height
    float fogTau = atmoFogDepth( fogDist, cameraPosition.y, fogDir.y * fogDist, 3.0 / max( fogFar, 1.0 ), fogNear );
    float fogFactor = max( 1.0 - exp( - fogTau ), uFogParams.z * smoothstep( 0.0, 400.0, fogDist ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, atmoFogColor( fogDir ), fogFactor );
  #endif
#endif
`;

let installed = false;

/** Patch three's fog chunks and give every fog-aware built-in program the shared uniforms. Idempotent. */
export function installAtmosphericFog(): void {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.fog_pars_vertex = PARS_VERTEX;
  THREE.ShaderChunk.fog_vertex = VERTEX;
  THREE.ShaderChunk.fog_pars_fragment = PARS_FRAGMENT;
  THREE.ShaderChunk.fog_fragment = FRAGMENT;
  // later UniformsUtils.merge([UniformsLib.fog, ...]) calls pick these up too
  Object.assign(THREE.UniformsLib.fog, fogUniforms);
  for (const key of Object.keys(THREE.ShaderLib) as Array<keyof typeof THREE.ShaderLib>) {
    const lib = THREE.ShaderLib[key] as { uniforms?: Record<string, THREE.IUniform> };
    if (lib.uniforms && 'fogColor' in lib.uniforms) Object.assign(lib.uniforms, fogUniforms);
  }
}

installAtmosphericFog();
