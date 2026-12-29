/**
 * One material for all the plain hardware on the street.
 *
 * Poles, signal housings, bikes, bins, benches and hydrants use some seventy
 * simple materials (a colour, a roughness, a metalness, sometimes a small
 * tiling texture). Drawn separately they cost hundreds of draw calls a
 * frame. Here each becomes one column of a small palette texture and its
 * tiling texture one layer of a shared array; vertices carry the palette
 * column, so a whole city block of hardware is a single draw.
 */

import * as THREE from 'three';

const COLS = 128;
const ROWS = 3;
const LAYER = 256;
const MAX_LAYERS = 20;

const palData = new Float32Array(COLS * ROWS * 4);
const palTex = new THREE.DataTexture(palData, COLS, ROWS, THREE.RGBAFormat, THREE.FloatType);
palTex.minFilter = palTex.magFilter = THREE.NearestFilter;
palTex.clone = () => palTex;

const layerData = new Uint8Array(LAYER * LAYER * 4 * MAX_LAYERS);
const layerTex = new THREE.DataArrayTexture(layerData, LAYER, LAYER, MAX_LAYERS);
layerTex.colorSpace = THREE.SRGBColorSpace;
layerTex.format = THREE.RGBAFormat;
layerTex.wrapS = layerTex.wrapT = THREE.RepeatWrapping;
layerTex.minFilter = THREE.LinearMipmapLinearFilter;
layerTex.magFilter = THREE.LinearFilter;
layerTex.generateMipmaps = true;
layerTex.anisotropy = 4;
layerTex.clone = () => layerTex;

const cols = new Map<THREE.MeshStandardMaterial, number>();
const layers = new Map<THREE.Texture, number>();
const glowing: Array<{ m: THREE.MeshStandardMaterial; col: number; last: number }> = [];

/** Whether a material is simple enough to live in the palette. */
export function kitEligible(m: THREE.Material): m is THREE.MeshStandardMaterial {
  const s = m as THREE.MeshStandardMaterial;
  if (!s.isMeshStandardMaterial || s.transparent || s.alphaTest > 0 || s.polygonOffset || s.vertexColors || s.side !== THREE.FrontSide || s.normalMap && !s.map) return false;
  if (Object.prototype.hasOwnProperty.call(s, 'onBeforeCompile') || s.emissiveMap) return false;
  if (s.map) {
    const img = s.map.image as { width?: number; height?: number } | undefined;
    if (!img?.width || img.width > 1024 || (img.height ?? 0) > 1024) return false; // atlases stay sharp
  }
  return true;
}

function layerFor(t: THREE.Texture): number {
  const have = layers.get(t);
  if (have !== undefined) return have;
  const i = layers.size;
  if (i >= MAX_LAYERS) return -1;
  const c = document.createElement('canvas');
  c.width = c.height = LAYER;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  let src = t.image as CanvasImageSource & { data?: Uint8Array; width: number; height: number };
  if (src.data) {
    const s = document.createElement('canvas');
    s.width = src.width;
    s.height = src.height;
    s.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(src.data), src.width, src.height), 0, 0);
    src = s as unknown as typeof src;
  }
  if (t.flipY) {
    g.translate(0, LAYER);
    g.scale(1, -1);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, LAYER, LAYER);
  layerData.set(g.getImageData(0, 0, LAYER, LAYER).data, i * LAYER * LAYER * 4);
  layerTex.needsUpdate = true;
  layers.set(t, i);
  return i;
}

/** Palette column of a material (allocated on first use). */
export function kitColumn(m: THREE.MeshStandardMaterial): number {
  const have = cols.get(m);
  if (have !== undefined) return have;
  const c = cols.size;
  if (c >= COLS) throw new Error('kit palette full');
  cols.set(m, c);
  const put = (row: number, v: number[]): void => palData.set(v, (row * COLS + c) * 4);
  put(0, [m.color.r, m.color.g, m.color.b, m.roughness * (m.roughnessMap ? 0.92 : 1)]);
  put(1, [m.metalness, m.map ? layerFor(m.map) : -1, 0, 0]);
  put(2, [m.emissive.r * m.emissiveIntensity, m.emissive.g * m.emissiveIntensity, m.emissive.b * m.emissiveIntensity, 0]);
  if (m.emissive.r + m.emissive.g + m.emissive.b > 0) glowing.push({ m, col: c, last: m.emissiveIntensity });
  palTex.needsUpdate = true;
  return c;
}

/** Follow the source materials' emissive strength (lamps at dusk). */
export function syncKit(): void {
  let dirty = false;
  for (const g of glowing) {
    const v = g.m.emissiveIntensity;
    if (Math.abs(v - g.last) < 0.004) continue;
    g.last = v;
    palData.set([g.m.emissive.r * v, g.m.emissive.g * v, g.m.emissive.b * v], (2 * COLS + g.col) * 4);
    dirty = true;
  }
  if (dirty) palTex.needsUpdate = true;
}

let mat: THREE.MeshStandardMaterial | null = null;
export function kitMaterial(): THREE.MeshStandardMaterial {
  if (mat) return mat;
  mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  mat.name = 'kit';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uKitPal = { value: palTex };
    sh.uniforms.uKitTex = { value: layerTex };
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aMat;
        uniform sampler2D uKitPal;
        varying vec2 vKitUv;
        flat varying vec4 vKitA;
        flat varying vec2 vKitB;
        flat varying vec3 vKitE;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        int kc = int( aMat + 0.5 );
        vKitA = texelFetch( uKitPal, ivec2( kc, 0 ), 0 );
        vKitB = texelFetch( uKitPal, ivec2( kc, 1 ), 0 ).xy;
        vKitE = texelFetch( uKitPal, ivec2( kc, 2 ), 0 ).rgb;
        vKitUv = uv;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        precision mediump sampler2DArray;
        uniform sampler2DArray uKitTex;
        varying vec2 vKitUv;
        flat varying vec4 vKitA;
        flat varying vec2 vKitB;
        flat varying vec3 vKitE;`,
      )
      .replace(
        '#include <map_fragment>',
        `diffuseColor.rgb = vKitA.rgb;
        if ( vKitB.y > -0.5 ) diffuseColor.rgb *= texture( uKitTex, vec3( vKitUv, vKitB.y ) ).rgb;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vKitA.a;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vKitB.x;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vKitE;');
  };
  mat.customProgramCacheKey = () => 'kit-v1';
  return mat;
}
