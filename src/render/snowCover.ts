/**
 * Lying snow for every standard material.
 *
 * When it snows, everything that faces the sky turns white: roofs, cornices,
 * sills, benches, parked cars, the tops of bins and barriers. Rather than
 * teach each of the city's materials about it, the shared lighting chunk
 * whitens any fragment whose world normal points up, with a noisy edge so the
 * cover breaks up on slopes. Roads and walks draw their own (tracked, salted)
 * snow; glass, water and the car interior opt out with `defines.NO_SNOW`.
 */

import * as THREE from 'three';
import './atmoFog';

/** x: cover 0..1. Typed array: shared by reference with every program. */
const params = { value: new Float32Array([0]) };

export function setSnowCover(f: number): void {
  params.value[0] = f;
}

/** Keep snow off a material (roads with their own snow, glass, interiors). */
export function noSnow<T extends THREE.Material>(m: T): T {
  m.defines = { ...(m.defines ?? {}), NO_SNOW: 1 };
  return m;
}

const PARS = /* glsl */ `
#if defined( USE_FOG ) && defined( STANDARD ) && ! defined( NO_SNOW )
uniform float uSnowCover[ 1 ];
float snowN( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  vec4 h = fract( sin( vec4( dot( i, vec2( 12.9898, 78.233 ) ), dot( i + vec2( 1, 0 ), vec2( 12.9898, 78.233 ) ), dot( i + vec2( 0, 1 ), vec2( 12.9898, 78.233 ) ), dot( i + 1.0, vec2( 12.9898, 78.233 ) ) ) ) * 43758.5453 );
  return mix( mix( h.x, h.y, f.x ), mix( h.z, h.w, f.x ), f.y );
}
#endif
`;

const APPLY = /* glsl */ `
#if defined( USE_FOG ) && defined( STANDARD ) && ! defined( NO_SNOW )
if ( uSnowCover[ 0 ] > 0.001 ) {
  mat3 snowV2W = transpose( mat3( viewMatrix ) );
  vec3 snowNrm = snowV2W * normal;
  vec3 snowW = mod( cameraPosition + snowV2W * ( - vViewPosition ), 512.0 );
  float snowK = snowN( snowW.xz * 2.3 ) * 0.6 + snowN( snowW.xz * 9.0 + snowW.y * 5.0 ) * 0.4;
  snowK = uSnowCover[ 0 ] * smoothstep( 0.55, 0.85, snowNrm.y + ( snowK - 0.5 ) * 0.3 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.80, 0.815, 0.84 ), snowK * 0.94 );
  roughnessFactor = mix( roughnessFactor, 0.85, snowK );
  metalnessFactor *= 1.0 - snowK;
}
#endif
`;

let installed = false;
export function installSnowCover(): void {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.fog_pars_fragment += PARS;
  THREE.ShaderChunk.lights_physical_fragment = APPLY + THREE.ShaderChunk.lights_physical_fragment;
  for (const key of ['standard', 'physical'] as const) {
    (THREE.ShaderLib[key].uniforms as Record<string, THREE.IUniform>).uSnowCover = params;
  }
}
installSnowCover();
