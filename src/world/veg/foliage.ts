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
import { LOD_KEEP } from './treeMesh';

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
uniform vec4 uVegLods[4];
uniform float uVegFlutters[VEG_NS];
uniform float uVegSp;
uniform float uVegLodI;
flat varying float vVegSp;
varying vec4 vVegLeaf;
varying vec4 vVegTree;
varying vec3 vVegWN;
varying float vVegY;
`;

/**
 * Batched trees (see field.ts): the draw's id packs species << 24 | lod << 20 |
 * tree, and the unused bottom row of the tree's matrix carries its tint,
 * autumn, density and seed.
 */
const VERT_BATCH = /* glsl */ `
#ifdef USE_BATCHING
  int vegBS = textureSize( batchingIdTexture, 0 ).x;
  uint vegBatchId = texelFetch( batchingIdTexture, ivec2( gl_DrawID % vegBS, gl_DrawID / vegBS ), 0 ).r;
  mat4 batchingMatrix = getBatchingMatrix( float( vegBatchId & 0xfffffu ) );
  vec4 vegBatchTree = vec4( batchingMatrix[0][3], batchingMatrix[1][3], batchingMatrix[2][3], batchingMatrix[3][3] );
  batchingMatrix[0][3] = batchingMatrix[1][3] = batchingMatrix[2][3] = 0.0;
  batchingMatrix[3][3] = 1.0;
#endif
`;

const VERT_BEGIN = /* glsl */ `
vec3 transformed = vec3( position );
vec4 vegTree = vec4( 0.0, 0.0, 1.0, 0.5 );
#ifdef USE_INSTANCING
  vegTree = aTree;
  vec3 vegIPos = ( modelMatrix * vec4( instanceMatrix[3].xyz, 1.0 ) ).xyz;
  mat3 vegIM = mat3( instanceMatrix );
#elif defined( USE_BATCHING )
  vegTree = vegBatchTree;
  vec3 vegIPos = ( modelMatrix * vec4( batchingMatrix[3].xyz, 1.0 ) ).xyz;
  mat3 vegIM = mat3( batchingMatrix );
#else
  vec3 vegIPos = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  mat3 vegIM = mat3( 1.0 );
#endif
#ifdef USE_BATCHING
  vVegSp = float( vegBatchId >> 24u );
  vec4 uVegLod = uVegLods[ int( ( vegBatchId >> 20u ) & 15u ) ];
#else
  vVegSp = uVegSp;
  vec4 uVegLod = uVegLods[ int( uVegLodI + 0.5 ) ];
#endif
  float uVegFlutter = uVegFlutters[ int( vVegSp + 0.5 ) ];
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
flat varying float vVegSp;
float vegTrans = 1.0;
`;

const LEAF_FRAG_PARS = /* glsl */ `
uniform vec3 uLeafAS[VEG_NS];
uniform vec3 uLeafBS[VEG_NS];
uniform vec3 uLeafUnderS[VEG_NS];
uniform float uUnderAmtS[VEG_NS];
uniform vec3 uAutAS[VEG_NS];
uniform vec3 uAutBS[VEG_NS];
uniform vec3 uTwigS[VEG_NS];
uniform vec3 uTransmitS[VEG_NS];
uniform float uTransAmtS[VEG_NS];
uniform float uBareS[VEG_NS];
uniform float uBareF;
#define uLeafA uLeafAS[ int( vVegSp + 0.5 ) ]
#define uLeafB uLeafBS[ int( vVegSp + 0.5 ) ]
#define uLeafUnder uLeafUnderS[ int( vVegSp + 0.5 ) ]
#define uUnderAmt uUnderAmtS[ int( vVegSp + 0.5 ) ]
#define uAutA uAutAS[ int( vVegSp + 0.5 ) ]
#define uAutB uAutBS[ int( vVegSp + 0.5 ) ]
#define uTwig uTwigS[ int( vVegSp + 0.5 ) ]
#define uTransmit uTransmitS[ int( vVegSp + 0.5 ) ]
#define uTransAmt uTransAmtS[ int( vVegSp + 0.5 ) ]
#define uBare ( uBareF * uBareS[ int( vVegSp + 0.5 ) ] )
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

/** Species in shader-index order. */
export const SPECIES_IDS = Object.keys(SPECIES) as SpeciesId[];
const NS = SPECIES_IDS.length;

/** uVegLods entry for a leaf mesh at `lod`: band, keep fraction of the next LOD, grow ratio. */
function lodVector(lod: number, keep: readonly number[]): THREE.Vector4 {
  if (lod >= keep.length - 1) return new THREE.Vector4(1e5, 1e5 + 1, 2, 1);
  const k = keep[lod + 1] / keep[lod];
  return new THREE.Vector4(LOD_BANDS[lod][0], LOD_BANDS[lod][1], k, Math.sqrt(1 / k));
}

const col = (hex: number): THREE.Color => new THREE.Color(hex);
const each = <T>(f: (d: (typeof SPECIES)[SpeciesId], id: SpeciesId) => T): { value: T[] } => ({ value: SPECIES_IDS.map((id) => f(SPECIES[id], id)) });

const BARE = { value: 0 };
/** 0 in leaf .. 1 bare winter branches (deciduous species). */
export function setBareTrees(f: number): void {
  BARE.value = f;
}

const speciesUniforms = {
  uVegLods: { value: LOD_KEEP.map((_, i) => lodVector(i, LOD_KEEP)) },
  uVegFlutters: each((d) => d.flutter),
  uLeafAS: each((d) => col(d.palette.a)),
  uLeafBS: each((d) => col(d.palette.b)),
  uLeafUnderS: each((d) => col(d.palette.under)),
  uUnderAmtS: each((d) => d.palette.underAmt),
  uAutAS: each((d) => col(d.palette.autumnA)),
  uAutBS: each((d) => col(d.palette.autumnB)),
  uTwigS: each((d) => col(d.palette.twig)),
  uTransmitS: each((d) => col(d.palette.transmit)),
  uTransAmtS: each((d) => d.palette.translucency),
  uBareS: each((_, id) => (id === 'blueSpruce' ? 0 : 1)),
  uBareF: BARE,
  uLeafRoughS: each((d) => d.palette.roughness),
  uBarkColS: each((d) => col(d.barkColor).multiplyScalar(1.55)),
};

/** `sp` / `lod` address meshes drawn one species and level at a time; batches carry both per draw. */
function patchVertex(shader: THREE.WebGLProgramParametersWithUniforms, leaf: boolean, sp: number, lod: number): void {
  Object.assign(shader.uniforms, vegUniforms, speciesUniforms, { uVegSp: { value: sp }, uVegLodI: { value: lod } });
  shader.vertexShader =
    (leaf ? '#define VEG_LEAF\n' : '') +
    `#define VEG_NS ${NS}\n` +
    shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <batching_vertex>', VERT_BATCH)
      .replace('#include <begin_vertex>', VERT_BEGIN);
  shader.fragmentShader = `#define VEG_NS ${NS}\n` + shader.fragmentShader;
}

function leafMaterial(sp: number, lod: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: leafAtlas(), alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    patchVertex(shader, true, sp, lod);
    const lightsBegin = THREE.ShaderChunk.lights_fragment_begin.replaceAll(
      'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );',
      'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );\n\t\tvegTranslucency( directLight, geometryNormal, geometryViewDir, material.diffuseColor, reflectedLight );',
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}\n${LEAF_FRAG_PARS}\nuniform float uLeafRoughS[VEG_NS];`)
      .replace('void main() {', `${LEAF_FUNCS}\nvoid main() {`)
      .replace('#include <map_fragment>', LEAF_MAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = uLeafRoughS[ int( vVegSp + 0.5 ) ];')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '') + LEAF_NORMAL)
      .replace('#include <lights_fragment_begin>', lightsBegin)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${LEAF_AO}`);
  };
  m.customProgramCacheKey = () => 'veg-leaf';
  return m;
}

function leafDepthMaterial(sp: number, lod: number): THREE.MeshDepthMaterial {
  const dm = new THREE.MeshDepthMaterial({ map: leafAtlas(), alphaTest: 0.5, side: THREE.DoubleSide });
  dm.onBeforeCompile = (shader) => patchVertex(shader, true, sp, lod);
  dm.customProgramCacheKey = () => 'veg-leaf-depth';
  return dm;
}

function barkMaterial(kind: BarkKind, sp: number): THREE.MeshStandardMaterial {
  const bs = barkSet(kind);
  const bark = new THREE.MeshStandardMaterial({ map: bs.map, normalMap: bs.normal, roughnessMap: bs.rough, roughness: 1, metalness: 0 });
  bark.normalScale.set(1.2, 1.2);
  bark.onBeforeCompile = (shader) => {
    patchVertex(shader, false, sp, 3);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}\nuniform vec3 uBarkColS[VEG_NS];`)
      .replace('#include <map_fragment>', `diffuseColor.rgb *= uBarkColS[ int( vVegSp + 0.5 ) ];\n${BARK_MAP}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${BARK_AO}`);
  };
  bark.customProgramCacheKey = () => 'veg-bark';
  return bark;
}

function barkDepthMaterial(): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (shader) => patchVertex(shader, false, 0, 3);
  m.customProgramCacheKey = () => 'veg-bark-depth';
  return m;
}

export type BarkKind = Parameters<typeof barkSet>[0];

export interface SpeciesMaterials {
  leaves: THREE.MeshStandardMaterial;
  leafDepth: THREE.MeshDepthMaterial;
  bark: THREE.MeshStandardMaterial;
  barkDepth: THREE.MeshDepthMaterial;
}

const matCache = new Map<string, SpeciesMaterials>();
/** Materials for drawing one species at one level (plain or instanced meshes). */
export function speciesMaterials(id: SpeciesId, lod: number): SpeciesMaterials {
  const key = `${id}:${lod}`;
  let m = matCache.get(key);
  if (!m) {
    const sp = SPECIES_IDS.indexOf(id);
    m = { leaves: leafMaterial(sp, lod), leafDepth: leafDepthMaterial(sp, lod), bark: barkMaterial(SPECIES[id].bark, sp), barkDepth: barkDepthMaterial() };
    matCache.set(key, m);
  }
  return m;
}

let batch: { leaves: THREE.MeshStandardMaterial; leafDepth: THREE.MeshDepthMaterial; barkDepth: THREE.MeshDepthMaterial } | null = null;
const batchBark = new Map<BarkKind, THREE.MeshStandardMaterial>();
/** Materials shared by every species in a multi-draw batch. */
export function batchMaterials(): NonNullable<typeof batch> & { bark(kind: BarkKind): THREE.MeshStandardMaterial } {
  batch ??= { leaves: leafMaterial(0, 0), leafDepth: leafDepthMaterial(0, 0), barkDepth: barkDepthMaterial() };
  return {
    ...batch,
    bark(kind) {
      let m = batchBark.get(kind);
      if (!m) batchBark.set(kind, (m = barkMaterial(kind, 0)));
      return m;
    },
  };
}
