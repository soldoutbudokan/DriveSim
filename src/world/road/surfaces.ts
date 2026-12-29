/**
 * Road materials: one MeshStandardMaterial per surface layer, each patched
 * with the road GLSL (shaders.ts) and driven by shared weather uniforms so
 * setWetness / setSnow update every layer at once.
 *
 * Layer keys are the contract between the geometry builders and this
 * module (see LAYERS below for each layer's vertex attributes).
 */

import * as THREE from 'three';
import { noSnow } from '../../render/snowCover';
import { lawnMaterial } from '../veg/lawn';
import { grassSet, surfaceMaterial } from '../materials';
import {
  applyCanyon,
  applyPatch,
  GLSL_COMMON,
  GLSL_PAINT_FRAG,
  GLSL_ROAD_FRAG,
  GLSL_TILED,
  GLSL_WALK_FRAG,
  type ShaderPatch,
} from './shaders';
import {
  asphaltTextures,
  concreteTextures,
  grateTextures,
  manholeTextures,
  roadNoiseTexture,
  tactileTextures,
  vaultTextures,
  type IronTextures,
  type SurfaceTextures,
} from './texgen';
import { type AttrSpec } from './mesh';

export const ROAD_ATTRS: AttrSpec[] = [
  { name: 'aRoad', size: 4 },
  { name: 'aInfo', size: 4 },
  { name: 'aDecal', size: 4 },
];
export const WALK_ATTRS: AttrSpec[] = [
  { name: 'aWalk', size: 4 },
  { name: 'aWalk2', size: 4 },
];
export const MARK_ATTRS: AttrSpec[] = [{ name: 'aMark', size: 4 }];

export type RoadLayer =
  | 'asphalt' // street / junction / highway pavement
  | 'asphaltTop' // ramps and other pavement that overlaps a mainline (drawn on top)
  | 'patch' // utility cuts, manhole rings (decal over asphalt)
  | 'track' // concrete streetcar track allowance
  | 'trackTop' // track allowance crossing a junction (over the junction asphalt)
  | 'walk' // cast concrete sidewalk + ramps
  | 'paverRed'
  | 'paverCharcoal'
  | 'curb'
  | 'grass' // boulevards and embankments
  | 'gravel' // highway outer shoulders
  | 'paintWhite'
  | 'paintYellow'
  | 'paintGreen'
  | 'seal' // tar sealant lines (junction seams)
  | 'manhole'
  | 'grate'
  | 'vault'
  | 'tactile';

export const LAYER_ATTRS: Record<RoadLayer, AttrSpec[]> = {
  asphalt: ROAD_ATTRS,
  asphaltTop: ROAD_ATTRS,
  patch: ROAD_ATTRS,
  track: ROAD_ATTRS,
  trackTop: ROAD_ATTRS,
  walk: WALK_ATTRS,
  paverRed: WALK_ATTRS,
  paverCharcoal: WALK_ATTRS,
  curb: WALK_ATTRS,
  grass: [],
  gravel: [],
  paintWhite: MARK_ATTRS,
  paintYellow: MARK_ATTRS,
  paintGreen: MARK_ATTRS,
  seal: MARK_ATTRS,
  manhole: [],
  grate: [],
  vault: [],
  tactile: [],
};

/** Linear-space RGB of an sRGB hex colour. */
function lin(hex: number): THREE.Vector3 {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}

export interface RoadMaterials {
  materials: Map<string, THREE.Material>;
  setWetness(f: number): void;
  setSnow(f: number): void;
}

/**
 * Strength of the street-canyon ambient correction on every road layer
 * (shaders.ts rCanyonAmbient). Shared uniform: set `.value = 0` to switch
 * it off once the renderer has a city reflection probe / facade bounce.
 */
export const ROAD_CANYON_AMBIENT: THREE.IUniform<number> = { value: 0.45 };

export function createRoadMaterials(): RoadMaterials {
  const uWet = { value: 0 };
  const uSnow = { value: 0 };
  const uRNoise = { value: roadNoiseTexture() };
  const asphalt = asphaltTextures();
  const broom = concreteTextures(true);
  const smooth = concreteTextures(false);
  const materials = new Map<string, THREE.Material>();
  const ironMats: THREE.MeshStandardMaterial[] = [];

  const texUniforms = (t: SurfaceTextures): Record<string, THREE.IUniform> => ({
    uAlb: { value: t.map },
    uNrm: { value: t.normal },
    uDat: { value: t.data },
    uTile: { value: t.tile },
  });

  const roadMat = (key: string, tex: SurfaceTextures, tint: THREE.Vector3, opts: { trackbed?: boolean; offset?: number } = {}): THREE.MeshStandardMaterial => {
    const mat = noSnow(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }));
    if (opts.offset) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = opts.offset;
      mat.polygonOffsetUnits = opts.offset;
    }
    const patch: ShaderPatch = {
      attributes: { aRoad: 'vec4', aInfo: 'vec4', aDecal: 'vec4' },
      varyings: { vRoad: 'aRoad', vInfo: 'aInfo', vDecal: 'aDecal' },
      worldPos: true,
      fragHeader: GLSL_COMMON + GLSL_TILED + GLSL_ROAD_FRAG,
      fragMain: 'roadSurface();',
      normalMode: 'world',
      metal: true,
      defines: opts.trackbed ? { TRACKBED: 1 } : {},
      uniforms: { uRNoise, uWet, uSnow, uCanyon: ROAD_CANYON_AMBIENT, uTint: { value: tint }, ...texUniforms(tex) },
      cacheKey: `road-${opts.trackbed ? 'track' : 'asphalt'}`,
    };
    applyPatch(mat, patch);
    mat.name = `road:${key}`;
    return mat;
  };

  const walkMat = (key: string, tex: SurfaceTextures, mode: 0 | 1 | 3, tint: THREE.Vector3, tint2: THREE.Vector3 = tint): THREE.MeshStandardMaterial => {
    const mat = noSnow(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }));
    applyPatch(mat, {
      attributes: { aWalk: 'vec4', aWalk2: 'vec4' },
      varyings: { vWalk: 'aWalk', vWalk2: 'aWalk2' },
      worldPos: true,
      uvVarying: true,
      fragHeader: GLSL_COMMON + GLSL_TILED + GLSL_WALK_FRAG,
      fragMain: 'walkSurface();',
      normalMode: 'uv',
      defines: { WALK_MODE: mode },
      uniforms: { uRNoise, uWet, uSnow, uCanyon: ROAD_CANYON_AMBIENT, uTint: { value: tint }, uTint2: { value: tint2 }, ...texUniforms(tex) },
      cacheKey: `walk-${mode}`,
    });
    mat.name = `road:${key}`;
    return mat;
  };

  const paintMat = (key: string, colour: THREE.Vector3, rough: number): THREE.MeshStandardMaterial => {
    const mat = noSnow(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false }));
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -4;
    mat.polygonOffsetUnits = -4;
    applyPatch(mat, {
      attributes: { aMark: 'vec4' },
      varyings: { vMark: 'aMark' },
      worldPos: true,
      fragHeader: GLSL_COMMON + GLSL_TILED + GLSL_PAINT_FRAG,
      fragMain: 'paintSurface();',
      normalMode: 'world',
      alpha: true,
      uniforms: { uRNoise, uWet, uSnow, uCanyon: ROAD_CANYON_AMBIENT, uPaint: { value: colour }, uPaintRough: { value: rough }, ...texUniforms(asphalt) },
      cacheKey: 'paint',
    });
    mat.name = `road:${key}`;
    return mat;
  };

  const ironMat = (key: string, t: IronTextures, offset = -3): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap: t.normal,
      roughnessMap: t.data,
      metalnessMap: t.data,
      roughness: 1,
      metalness: 1,
      polygonOffset: true,
      polygonOffsetFactor: offset,
      polygonOffsetUnits: offset,
    });
    applyCanyon(mat, ROAD_CANYON_AMBIENT);
    mat.name = `road:${key}`;
    ironMats.push(mat);
    return mat;
  };

  // pavement
  materials.set('asphalt', roadMat('asphalt', asphalt, new THREE.Vector3(1, 1, 1)));
  materials.set('asphaltTop', roadMat('asphaltTop', asphalt, new THREE.Vector3(1, 1, 1), { offset: -1 }));
  materials.set('patch', roadMat('patch', asphalt, new THREE.Vector3(1, 1, 1), { offset: -2 }));
  // track allowance concrete #9A9893 relative to the texture's #B5B1A8 base
  const trackTint = lin(0x9a9893).divide(lin(0xb5b1a8));
  materials.set('track', roadMat('track', smooth, trackTint, { trackbed: true }));
  materials.set('trackTop', roadMat('trackTop', smooth, trackTint, { trackbed: true, offset: -1 }));

  // sidewalks + curbs
  // aged walk concrete (#B5B1A9 new → ~#A9A59D after years of grime)
  materials.set('walk', walkMat('walk', broom, 0, lin(0xaaa69e).divide(lin(0xb5b1a8))));
  materials.set('paverRed', walkMat('paverRed', smooth, 1, lin(0x8a4a3a), lin(0x74463a)));
  materials.set('paverCharcoal', walkMat('paverCharcoal', smooth, 1, lin(0x4a4846), lin(0x5a5753)));
  materials.set('curb', walkMat('curb', smooth, 3, lin(0xada9a1).divide(lin(0xb5b1a8))));

  // soft ground (matches the district ground plane's grass set)
  const grass = lawnMaterial({ wear: 0.45 });
  grass.name = 'road:grass';
  materials.set('grass', grass);
  // gravel shoulder: the smooth concrete set at half scale, darker and warmer (UVs in metres)
  const rep = (t: THREE.Texture): THREE.Texture => {
    const c = t.clone();
    c.repeat.setScalar(2 / smooth.tile);
    c.needsUpdate = true;
    return c;
  };
  const gravel = new THREE.MeshStandardMaterial({ color: 0x8f897c, map: rep(smooth.map), normalMap: rep(smooth.normal), roughness: 1, metalness: 0 });
  gravel.normalScale.setScalar(1.6);
  gravel.name = 'road:gravel';
  materials.set('gravel', gravel);

  // paint (fresh #EDEDE6 / #F2B51B; the shader dulls and wears them)
  materials.set('paintWhite', paintMat('paintWhite', lin(0xe8e7df), 0.55));
  materials.set('paintYellow', paintMat('paintYellow', lin(0xe9ae22), 0.55));
  materials.set('paintGreen', paintMat('paintGreen', lin(0x3e9b4f), 0.6));
  materials.set('seal', paintMat('seal', lin(0x141414), 0.58));

  // cast iron
  materials.set('manhole', ironMat('manhole', manholeTextures()));
  materials.set('grate', ironMat('grate', grateTextures()));
  materials.set('vault', ironMat('vault', vaultTextures()));
  materials.set('tactile', ironMat('tactile', tactileTextures()));

  return {
    materials,
    setWetness(f: number): void {
      uWet.value = f;
      for (const m of ironMats) {
        m.roughness = 1 - 0.55 * f;
        m.color.setScalar(1 - 0.3 * f);
      }
      grass.color.setScalar(1 - 0.25 * f);
    },
    setSnow(f: number): void {
      uSnow.value = f;
    },
  };
}
