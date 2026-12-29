/**
 * Street lighting for everything that stands under it.
 *
 * There are several hundred streetlights and shopfronts, far too many for
 * real lights, and additive decals only ever light the road. Instead their
 * light is accumulated once into a map of the district (1.5 m cells): how
 * much arrives, from which side, and how warm it is. Every standard
 * material then gets one extra directional light per pixel from that map,
 * so cars, coats, tree crowns, brick and wet asphalt all pick up the lamp
 * they are actually standing next to.
 */

import * as THREE from 'three';
import './atmoFog';

const X0 = -1008;
const Z0 = -708;
const CELL = 1.5;
const W = 1344;
const H = 928;

const acc = new Float32Array(W * H * 4);
const texData = new Uint16Array(W * H * 4);
const texture = new THREE.DataTexture(texData, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
texture.minFilter = texture.magFilter = THREE.LinearFilter;
texture.name = 'lamp-field';
// three clones uniform textures per material: hand every program the same one
texture.clone = () => texture;

/** x: strength (0 by day). Typed array: shared by reference with every program. */
const params = { value: new Float32Array([0, 0, 0, 0]) };

export interface FieldLamp {
  /** 1.7 for a street lamp's own pool; lower for highway optics that throw along the road. */
  falloff?: number;
  x: number;
  z: number;
  /** Mounting height above the street (m). */
  h: number;
  /** Relative output (1 = cobra-head streetlight). */
  power: number;
  /** 0 = 3000 K LED / shop light, 1 = high-pressure sodium. */
  warm: number;
  /** Reach (m). */
  reach: number;
}

export function clearLampField(): void {
  acc.fill(0);
}

export function addFieldLamp(l: FieldLamp): void {
  const ci = Math.round((l.x - X0) / CELL - 0.5);
  const cj = Math.round((l.z - Z0) / CELL - 0.5);
  const n = Math.ceil(l.reach / CELL);
  const h2 = l.h * l.h;
  for (let j = Math.max(0, cj - n); j <= Math.min(H - 1, cj + n); j++) {
    for (let i = Math.max(0, ci - n); i <= Math.min(W - 1, ci + n); i++) {
      const dx = l.x - (X0 + (i + 0.5) * CELL);
      const dz = l.z - (Z0 + (j + 0.5) * CELL);
      const r2 = dx * dx + dz * dz;
      const q = 1 - r2 / (l.reach * l.reach);
      if (q <= 0) continue;
      // intensity toward a point r away and h below, normalised to 1 right under the lamp
      const e = l.power * Math.pow(h2 / (h2 + r2), l.falloff ?? 1.7) * q;
      const k = (j * W + i) * 4;
      const d = Math.sqrt(r2 + h2);
      acc[k] += (dx / d) * e;
      acc[k + 1] += (dz / d) * e;
      acc[k + 2] += e;
      acc[k + 3] += e * l.warm;
    }
  }
}

export function finishLampField(): void {
  const h = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < acc.length; k += 4) {
    const e = acc[k + 2];
    texData[k] = h(e > 0 ? acc[k] / e : 0);
    texData[k + 1] = h(e > 0 ? acc[k + 1] / e : 0);
    texData[k + 2] = h(e);
    texData[k + 3] = h(e > 0 ? acc[k + 3] / e : 0);
  }
  texture.needsUpdate = true;
}

/** Drive with the night factor (0 day … 1 night). */
export function lampFieldNight(f: number): void {
  params.value[0] = f;
}

const PARS = /* glsl */ `
#if defined( USE_FOG ) && defined( STANDARD )
uniform sampler2D uLampField;
uniform vec4 uLampParams;
#endif
`;

const APPLY = /* glsl */ `
#if defined( USE_FOG ) && defined( STANDARD ) && defined( RE_Direct )
if ( uLampParams.x > 0.001 ) {
  mat3 lampV2W = transpose( mat3( viewMatrix ) );
  vec3 lampW = cameraPosition + lampV2W * geometryPosition;
  vec2 lampUv = ( lampW.xz - vec2( ${X0.toFixed(1)}, ${Z0.toFixed(1)} ) ) / vec2( ${(W * CELL).toFixed(1)}, ${(H * CELL).toFixed(1)} );
  if ( all( greaterThan( lampUv, vec2( 0.0 ) ) ) && all( lessThan( lampUv, vec2( 1.0 ) ) ) ) {
    vec4 lampS = texture2D( uLampField, lampUv );
    float lampUp = sqrt( max( 0.04, 1.0 - dot( lampS.xy, lampS.xy ) ) );
    // near the lamp's own height the light comes in sideways; above it there is almost none
    lampUp *= clamp( 1.0 - lampW.y / 8.5, -0.25, 1.0 );
    vec3 lampDir = normalize( vec3( lampS.x, lampUp, lampS.y ) + vec3( 1e-4 ) );
    float lampE = lampS.z * uLampParams.x * ( 1.0 - 0.94 * smoothstep( 5.5, 11.0, lampW.y ) );
    IncidentLight lampLight;
    lampLight.direction = normalize( ( viewMatrix * vec4( lampDir, 0.0 ) ).xyz );
    lampLight.color = mix( vec3( 1.0, 0.86, 0.68 ), vec3( 1.1, 0.67, 0.34 ), lampS.w ) * lampE * 1.55;
    lampLight.visible = true;
    RE_Direct( lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
}
#endif
`;

let installed = false;
export function installLampField(): void {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.fog_pars_fragment += PARS;
  THREE.ShaderChunk.lights_fragment_begin += APPLY;
  for (const key of ['standard', 'physical'] as const) {
    const u = THREE.ShaderLib[key].uniforms as Record<string, THREE.IUniform>;
    u.uLampField = { value: texture };
    u.uLampParams = params;
  }
}
installLampField();
