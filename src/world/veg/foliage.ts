/**
 * Foliage and bark materials: MeshStandardMaterial with shader hooks.
 *
 * Leaves
 *  - decode the data atlas (luminance / leaf id / underside / coverage,
 *    premultiplied) and colour every leaf from the species palette, with
 *    per-tree tint and per-leaf early-autumn turning (outer, sun-exposed
 *    leaves first; amount per instance), undersides (silver maple) and
 *    twig colour;
 *  - crown self-occlusion from the baked sky exposure (indirect light, and
 *    partly direct to stand in for leaf-scale shadowing the shadow map
 *    cannot resolve);
 *  - translucency: leaves glow yellow-green where the sun shines through
 *    them toward the camera (shadowed leaves do not, since the shadow term
 *    is already in the light colour);
 *  - double-sided cards keep their crown-bent normal on both faces;
 *  - alpha-to-coverage (with MSAA) so leaf edges resolve smoothly instead
 *    of crawling between frames;
 *  - vertex: LOD morph (cards that the next LOD drops shrink away, kept
 *    cards grow), per-instance defoliation/health, and wind — whole-tree
 *    bend with gusts, limb sway, leaf flutter — identical in the shadow
 *    depth material so shadows never detach from the crown.
 * Bark
 *  - same wind; baked AO; green algae on north faces and soil splash at
 *    the base.
 */

import * as THREE from 'three';
import { leafAtlas } from './leafAtlas';
import { barkSet } from './bark';
import { SPECIES, type SpeciesId } from './species';

/** Shared, per-frame uniforms. */
export const vegUniforms = {
  uVegTime: { value: 0 },
  /** x, z = wind direction (unit), y = strength (1 = light breeze). */
  uVegWind: { value: new THREE.Vector3(0.8, 0.6, 1) },
  /** World position LOD distances are measured from (the camera). */
  uVegLodRef: { value: new THREE.Vector3() },
};

/** Set wind direction (radians, world heading the wind blows toward) and strength (0 calm … 1 breeze … 3 storm). */
export function setVegetationWind(angle: number, strength: number): void {
  vegUniforms.uVegWind.value.set(Math.cos(angle), Math.sin(angle), strength);
}

/** LOD morph band [start, end] (m) for each LOD's leaves. */
export const LOD_BANDS: Array<[number, number]> = [
  [26, 42],
  [80, 108],
  [190, 240],
  [100000, 100001],
];

const VERT_PARS = /* glsl */ `
attribute vec4 aWind;
attribute vec4 aLeaf;
#ifdef VEG_LEAF
attribute vec3 aCenter;
#endif
#ifdef USE_INSTANCING
attribute vec4 aTree;
#endif
uniform float uVegTime;
uniform vec3 uVegWind;
uniform vec3 uVegLodRef;
uniform vec4 uVegLod;
uniform float uVegFlutter;
varying vec4 vVegLeaf;
varying vec4 vVegTree;
varying vec3 vVegWN;
varying float vVegY;
`;

const VERT_BEGIN = /* glsl */ `
vec3 transformed = vec3( position );
vec4 vegTree = vec4( 0.0, 0.0, 1.0, 0.5 );
#ifdef USE_INSTANCING
  vegTree = aTree;
  vec3 vegIPos = ( modelMatrix * vec4( instanceMatrix[3].xyz, 1.0 ) ).xyz;
  mat3 vegIM = mat3( instanceMatrix );
#else
  vec3 vegIPos = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  mat3 vegIM = mat3( 1.0 );
#endif
float vegS2 = max( 1e-4, dot( vegIM[0], vegIM[0] ) );
vVegTree = vegTree;
vVegLeaf = aLeaf;
#ifdef VEG_LEAF
{
  // LOD morph toward the next level + defoliation (thin / dropping crowns)
  float d = distance( vegIPos.xz, uVegLodRef.xz );
  float m = smoothstep( uVegLod.x, uVegLod.y, d );
  float s = aLeaf.x < uVegLod.z ? mix( 1.0, uVegLod.w, m ) : 1.0 - m;
  s *= step( aLeaf.y, vegTree.z );
  transformed = aCenter + ( transformed - aCenter ) * s;
}
#endif
{
  float iph = dot( vegIPos.xz, vec2( 0.071, 0.053 ) ) + vegTree.w * 6.2832;
  float t = uVegTime;
  float str = uVegWind.z;
  vec3 wdir = transpose( vegIM ) * vec3( uVegWind.x, 0.0, uVegWind.y ) / vegS2;
  float gust = 0.62 + 0.38 * sin( t * 0.37 + iph * 0.5 ) * sin( t * 0.23 + iph * 0.9 + 1.3 );
  float sway = sin( t * 0.9 + iph ) * 0.6 + sin( t * 1.53 + iph * 1.7 ) * 0.4;
  // past a few car lengths single leaves are thinner than a pixel: moving them
  // only makes the crown sparkle, so far trees sway as a whole instead
  float still = smoothstep( 14.0, 45.0, distance( vegIPos.xz, uVegLodRef.xz ) );
  vec3 off = wdir * aWind.x * str * ( 0.11 + 0.07 * sway ) * gust;
  float ph = aWind.z * 6.2832;
  float bp = t * ( 1.6 + aWind.z * 1.2 ) + ph + iph;
  off += vec3( sin( bp ), 0.4 * sin( bp * 1.37 + 1.0 ), cos( bp * 0.83 ) ) * aWind.y * str * 0.06 * ( 1.0 - 0.85 * still ) * gust / sqrt( vegS2 );
  #ifdef VEG_LEAF
  float fp = t * ( 5.5 + aLeaf.z * 5.0 ) + ph * 3.0 + iph * 2.0;
  off += normal * sin( fp ) * aWind.w * str * uVegFlutter * 0.03 * ( 1.0 - still ) * ( 0.5 + gust ) / sqrt( vegS2 );
  #endif
  transformed += off;
}
vVegWN = normalize( mat3( modelMatrix ) * ( vegIM * normal ) );
vVegY = vegIPos.y + transformed.y * sqrt( vegS2 );
`;

const FRAG_PARS = /* glsl */ `
varying vec4 vVegLeaf;
varying vec4 vVegTree;
varying vec3 vVegWN;
varying float vVegY;
float vegTrans = 1.0;
`;

const LEAF_FRAG_PARS = /* glsl */ `
uniform vec3 uLeafA;
uniform vec3 uLeafB;
uniform vec3 uLeafUnder;
uniform float uUnderAmt;
uniform vec3 uAutA;
uniform vec3 uAutB;
uniform vec3 uTwig;
uniform vec3 uTransmit;
uniform float uTransAmt;
uniform float uBare;
float vegLid = 0.5;
`;

const LEAF_MAP = /* glsl */ `
{
  vec4 lt = texture2D( map, vMapUv );
  float la = lt.a;
  vec3 ld = lt.rgb / max( la, 0.004 );
  float lum = ld.r;
  float lid = ld.g;
  float twig = 1.0 - smoothstep( 0.05, 0.13, lid );
  float idn = clamp( ( lid - 0.15 ) / 0.85, 0.0, 1.0 );
  vegLid = lid;
  float cardR = vVegLeaf.z;
  vec3 green = mix( uLeafA, uLeafB, clamp( idn * 0.75 + cardR * 0.25 + vVegTree.x * 0.3, 0.0, 1.0 ) );
  // early autumn: exposed outer leaves and whole sprays turn first
  // (thr is roughly uniform in 0..1, so aTree.y ≈ the share of turned leaves)
  float thr = cardR * 0.72 + idn * 0.28 - ( vVegLeaf.w - 0.5 ) * 0.2;
  float turn = smoothstep( thr - 0.06, thr + 0.06, vVegTree.y );
  vec3 aut = mix( uAutA, uAutB, clamp( idn * 0.7 + cardR * 0.3, 0.0, 1.0 ) );
  vec3 leaf = mix( green, aut, turn );
  leaf = mix( leaf, uLeafUnder, clamp( ld.b, 0.0, 1.0 ) * uUnderAmt );
  vec3 col = mix( leaf, uTwig, twig ) * ( 0.35 + lum * 0.95 );
  col *= 1.0 + vVegTree.x * 0.14 + ( cardR - 0.5 ) * 0.3;
  // city leaves by midsummer: dusty, waxy, olive rather than fresh green
  col = mix( vec3( dot( col, vec3( 0.3, 0.59, 0.11 ) ) ) * vec3( 1.06, 1.0, 0.72 ), col, 0.76 ) * 0.86;
  diffuseColor.rgb *= col;
  // cards seen edge-on would smear into streaks: erode them away instead
  vec3 fn = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
  float facing = abs( dot( fn, normalize( vViewPosition ) ) );
  // (eroding scales alpha, so leaf edges thin first and the card vanishes edge-on)
  diffuseColor.a *= la * mix( 0.2, 1.0, smoothstep( 0.1, 0.45, facing ) );
  // midwinter: only the twigs are left
  diffuseColor.a *= mix( 1.0, twig, uBare );
  vegTrans = 1.0 - twig;
  // leaves right in front of the lens thin out instead of filling the frame
  diffuseColor.a *= smoothstep( 0.9, 4.2, length( vViewPosition ) );
}
`;

/**
 * Every leaf in a spray faces a little differently: tilt the card's (bent)
 * normal per leaf id so sunlit sprays break into individually lit leaves
 * with their own glints instead of one flat patch.
 */
const LEAF_NORMAL = /* glsl */ `
{
  // low-frequency in the id so mip-blended texels between leaves stay smooth (no sparkle)
  vec2 j = vec2( sin( vegLid * 14.0 + 0.5 ), sin( vegLid * 21.0 + 2.1 ) );
  normal = normalize( normal + vec3( j, 0.0 ) * 0.5 );
}
`;

const LEAF_FUNCS = /* glsl */ `
void vegTranslucency( const in IncidentLight dl, const in vec3 n, const in vec3 v, const in vec3 albedo, inout ReflectedLight rl ) {
  float back = pow( saturate( dot( v, - dl.direction ) ), 3.0 );
  float wrap = saturate( - dot( n, dl.direction ) * 0.6 + 0.45 );
  rl.directDiffuse += dl.color * albedo * uTransmit * uTransAmt * ( back * 1.5 + 0.16 ) * wrap * vegTrans * ( 0.4 + 0.6 * vVegLeaf.w );
}
`;

const LEAF_AO = /* glsl */ `
{
  float fao = vVegLeaf.w;
  float aoI = 0.26 + 0.74 * sqrt( fao );
  // inside the crown the 'sky' is mostly lit leaves: shift the ambient from blue to leaf-green
  reflectedLight.indirectDiffuse *= aoI * mix( vec3( 0.86, 0.95, 0.66 ), vec3( 1.0 ), fao );
  // a leaf cluster hides most of what one flat leaf would mirror
  reflectedLight.indirectSpecular *= 0.3 * aoI * aoI;
  reflectedLight.directDiffuse *= 0.7 + 0.3 * smoothstep( 0.05, 0.6, fao );
  reflectedLight.directSpecular *= 0.45 * fao;
#if NUM_DIR_LIGHTS > 0
  // sunlight scattered down through the canopy (unshadowed, green-shifted):
  // keeps shaded lower foliage olive rather than black
  reflectedLight.indirectDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * uTransmit * ( 0.02 + 0.03 * uTransAmt ) * ( 0.35 + 0.65 * fao ) * vegTrans;
#endif
}
`;

const BARK_MAP = /* glsl */ `
#include <map_fragment>
{
  // algae / moss on north faces (-z), soil splash at the base
  float north = smoothstep( 0.15, 0.85, - vVegWN.z ) * ( 0.6 + 0.4 * vVegTree.w );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.17, 0.07 ), north * 0.32 );
  float soil = 1.0 - smoothstep( 0.0, 0.45, vVegY );
  diffuseColor.rgb *= 1.0 - soil * 0.35;
  diffuseColor.rgb *= 0.92 + vVegTree.x * 0.08;
  // young twigs: smoother, lighter grey-brown bark
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.19, 0.155, 0.12 ), vVegLeaf.y * 0.8 );
}
`;

const BARK_AO = /* glsl */ `
{
  float fao = vVegLeaf.x;
  reflectedLight.indirectDiffuse *= 0.18 + 0.82 * fao;
  reflectedLight.directDiffuse *= 0.45 + 0.55 * fao;
  reflectedLight.indirectSpecular *= fao;
}
`;

function patchVertex(shader: THREE.WebGLProgramParametersWithUniforms, flutter: number, lod: THREE.Vector4): void {
  shader.uniforms.uVegTime = vegUniforms.uVegTime;
  shader.uniforms.uVegWind = vegUniforms.uVegWind;
  shader.uniforms.uVegLodRef = vegUniforms.uVegLodRef;
  shader.uniforms.uVegLod = { value: lod };
  shader.uniforms.uVegFlutter = { value: flutter };
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`).replace('#include <begin_vertex>', VERT_BEGIN);
}

/** uVegLod for a leaf mesh at `lod`: band, keep fraction of the next LOD, grow ratio. */
function lodVector(lod: number, keep: readonly number[]): THREE.Vector4 {
  if (lod >= keep.length - 1) return new THREE.Vector4(1e5, 1e5 + 1, 2, 1);
  const k = keep[lod + 1] / keep[lod];
  return new THREE.Vector4(LOD_BANDS[lod][0], LOD_BANDS[lod][1], k, Math.sqrt(1 / k));
}

const col = (hex: number): THREE.Color => new THREE.Color(hex);

export interface SpeciesMaterials {
  leaves: THREE.MeshStandardMaterial[];
  leafDepth: THREE.MeshDepthMaterial[];
  bark: THREE.MeshStandardMaterial;
  barkDepth: THREE.MeshDepthMaterial;
}

const matCache = new Map<string, SpeciesMaterials>();

const BARE = { value: 0 };
/** 0 in leaf .. 1 bare winter branches (deciduous species). */
export function setBareTrees(f: number): void {
  BARE.value = f;
}

/** Leaf / bark / shadow-depth materials for a species, one leaf material per LOD. */
export function speciesMaterials(id: SpeciesId, keep: readonly number[]): SpeciesMaterials {
  const hit = matCache.get(id);
  if (hit) return hit;
  const def = SPECIES[id];
  const pal = def.palette;
  const atlas = leafAtlas();
  const leaves: THREE.MeshStandardMaterial[] = [];
  const leafDepth: THREE.MeshDepthMaterial[] = [];
  for (let lod = 0; lod < keep.length; lod++) {
    const lv = lodVector(lod, keep);
    const m = new THREE.MeshStandardMaterial({
      map: atlas,
      alphaTest: 0.5,
      alphaToCoverage: true,
      side: THREE.DoubleSide,
      roughness: pal.roughness,
      metalness: 0,
    });
    const uniforms = {
      uLeafA: { value: col(pal.a) },
      uLeafB: { value: col(pal.b) },
      uLeafUnder: { value: col(pal.under) },
      uUnderAmt: { value: pal.underAmt },
      uAutA: { value: col(pal.autumnA) },
      uAutB: { value: col(pal.autumnB) },
      uTwig: { value: col(pal.twig) },
      uTransmit: { value: col(pal.transmit) },
      uTransAmt: { value: pal.translucency },
      uBare: id === 'blueSpruce' ? { value: 0 } : BARE,
    };
    m.onBeforeCompile = (shader) => {
      patchVertex(shader, def.flutter, lv);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = '#define VEG_LEAF\n' + shader.vertexShader;
      const lightsBegin = THREE.ShaderChunk.lights_fragment_begin.replaceAll(
        'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );',
        'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );\n\t\tvegTranslucency( directLight, geometryNormal, geometryViewDir, material.diffuseColor, reflectedLight );',
      );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAG_PARS}\n${LEAF_FRAG_PARS}`)
        .replace('void main() {', `${LEAF_FUNCS}\nvoid main() {`)
        .replace('#include <map_fragment>', LEAF_MAP)
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '') + LEAF_NORMAL)
        .replace('#include <lights_fragment_begin>', lightsBegin)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${LEAF_AO}`);
    };
    m.customProgramCacheKey = () => 'veg-leaf';
    leaves.push(m);
    const dm = new THREE.MeshDepthMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
    dm.onBeforeCompile = (shader) => {
      patchVertex(shader, def.flutter, lv);
      shader.vertexShader = '#define VEG_LEAF\n' + shader.vertexShader;
    };
    dm.customProgramCacheKey = () => 'veg-leaf-depth';
    leafDepth.push(dm);
  }
  const bs = barkSet(def.bark);
  const bark = new THREE.MeshStandardMaterial({
    map: bs.map,
    normalMap: bs.normal,
    roughnessMap: bs.rough,
    color: col(def.barkColor).multiplyScalar(1.55),
    roughness: 1,
    metalness: 0,
  });
  bark.normalScale.set(1.2, 1.2);
  bark.onBeforeCompile = (shader) => {
    patchVertex(shader, 0, new THREE.Vector4(1e5, 1e5 + 1, 2, 1));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <map_fragment>', BARK_MAP)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${BARK_AO}`);
  };
  bark.customProgramCacheKey = () => 'veg-bark';
  const barkDepth = new THREE.MeshDepthMaterial();
  barkDepth.onBeforeCompile = (shader) => patchVertex(shader, 0, new THREE.Vector4(1e5, 1e5 + 1, 2, 1));
  barkDepth.customProgramCacheKey = () => 'veg-bark-depth';
  const out = { leaves, leafDepth, bark, barkDepth };
  matCache.set(id, out);
  return out;
}
