/**
 * Ground cover: Toronto cool-season lawn (Kentucky bluegrass / fescue / rye,
 * fresh mid green again in early October) and an 'urban' variant for vacant
 * lots, rail edges and worn verges (compacted grey-brown dirt and gravel
 * with sparse weedy grass).
 *
 * Texture (4 × 4 m tile, UVs in metres): thousands of short blade strokes
 * drawn tileably over a dark inter-blade base, in clumps of slightly
 * different greens, with dead tips, thatch and a few clover patches; a
 * blade height field gives the normal map.
 *
 * Shader (onBeforeCompile): a second, rotated and rescaled sample of the
 * same texture blended by world noise so the tile never repeats visibly;
 * world-space patches (lusher dark-green, drier yellow-green, rare worn
 * dirt with ragged edges); detail and normal fade toward the texture's
 * average with distance so the far lawn doesn't moiré or shimmer. No
 * mowing stripes. `color`, `normalScale`, `roughness` and `map.repeat`
 * stay usable (the snow hook in props.ts drives them).
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { canvas, dataTex, noiseField, normalFromHeight, tex } from '../materials';

export type GroundMode = 'lawn' | 'urban';

/** World size (m) of one texture tile. */
export const LAWN_TILE = 4;

interface LawnSet {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
  /** Mean albedo of the tile (linear), for the distance fade. */
  mean: THREE.Color;
}

const N = 512;
const sets = new Map<GroundMode, LawnSet>();

const hex = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const lerp3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Draw `fn` at (x, y) and at its wrapped copies so strokes tile seamlessly. */
function wrapped(x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const ox of [0, -N, N]) {
    if (ox !== 0 && (ox < 0 ? x < N - r : x > r)) continue;
    for (const oy of [0, -N, N]) {
      if (oy !== 0 && (oy < 0 ? y < N - r : y > r)) continue;
      fn(x + ox, y + oy);
    }
  }
}

function buildSet(mode: GroundMode): LawnSet {
  const urban = mode === 'urban';
  const rng = mulberry32(urban ? 811 : 401);
  const [c, g] = canvas(N, N);
  const [hc, hg] = canvas(N, N);
  // clumps (tufts of slightly different colour / density) and a finer dither
  const clump = noiseField(N, N, urban ? 31 : 17, 10, 3, 0.55);
  const fine = noiseField(N, N, urban ? 37 : 19, 40, 2, 0.5);
  const at = (f: Float32Array, x: number, y: number): number => f[(((Math.floor(y) % N) + N) % N) * N + (((Math.floor(x) % N) + N) % N)];

  // base: shadowed space between blades (lawn) or compacted dirt with gravel (urban)
  if (urban) {
    const img = g.createImageData(N, N);
    const grit = noiseField(N, N, 41, 96, 2, 0.6);
    for (let i = 0; i < N * N; i++) {
      const k = clump[i] * 0.6 + grit[i] * 0.4;
      const base = lerp3(hex(0x5e5446), hex(0x8a7d68), k);
      img.data.set([base[0], base[1], base[2], 255], i * 4);
    }
    g.putImageData(img, 0, 0);
    // gravel and grit: small grey / tan stones
    for (let i = 0; i < 9000; i++) {
      const x = rng() * N;
      const y = rng() * N;
      const r = 0.6 + rng() * rng() * 2.6;
      const v = rng();
      const col = lerp3(hex(0x6c665c), hex(0xb2aa9a), v);
      g.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
      hg.fillStyle = `rgba(255,255,255,${0.25 + v * 0.4})`;
      wrapped(x, y, r + 1, (px, py) => {
        g.beginPath();
        g.ellipse(px, py, r, r * (0.6 + rng() * 0.4), rng() * 3.14, 0, Math.PI * 2);
        g.fill();
        hg.beginPath();
        hg.arc(px, py, r, 0, Math.PI * 2);
        hg.fill();
      });
    }
  } else {
    g.fillStyle = '#26351a';
    g.fillRect(0, 0, N, N);
  }
  hg.globalCompositeOperation = 'lighter';

  // blades: short strokes in random directions (a mown lawn seen from above)
  const lush = hex(0x4c6a2a);
  const mid = hex(0x648538);
  const light = hex(0x7f9a48);
  const dry = hex(0x9c9a58);
  const thatch = hex(0x7a6a48);
  const blades = urban ? 9000 : 46000;
  g.lineCap = 'round';
  for (let i = 0; i < blades; i++) {
    const x = rng() * N;
    const y = rng() * N;
    const cl = at(clump, x, y);
    // urban: grass only grows in the clumpier patches
    if (urban && rng() > Math.pow(Math.max(0, cl - 0.38) * 2.2, 1.5)) continue;
    const len = (urban ? 3 : 4) + rng() * (urban ? 9 : 11);
    const a = rng() * Math.PI * 2;
    const w = 0.8 + rng() * 1.3;
    const r = rng();
    let col: [number, number, number];
    if (r < (urban ? 0.16 : 0.035)) col = lerp3(dry, thatch, rng());
    else if (r < (urban ? 0.22 : 0.05)) col = lerp3(thatch, hex(0x5a4c34), rng());
    else {
      // clumps shift the green; per-blade brightness jitter on top
      const t = Math.min(1, Math.max(0, cl * 1.25 - 0.1 + (rng() - 0.5) * 0.5));
      col = t < 0.5 ? lerp3(lush, mid, t * 2) : lerp3(mid, light, (t - 0.5) * 2);
      if (urban) col = lerp3(col, dry, 0.35);
      const b = 0.82 + rng() * 0.3 + (at(fine, x, y) - 0.5) * 0.2;
      col = [col[0] * b, col[1] * b, col[2] * b];
    }
    const dx = Math.cos(a) * len;
    const dy = Math.sin(a) * len;
    g.strokeStyle = `rgb(${Math.min(255, col[0]) | 0},${Math.min(255, col[1]) | 0},${Math.min(255, col[2]) | 0})`;
    g.lineWidth = w;
    hg.strokeStyle = 'rgba(255,255,255,0.16)';
    hg.lineWidth = w + 0.6;
    wrapped(x, y, len + 2, (px, py) => {
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + dx, py + dy);
      g.stroke();
      hg.beginPath();
      hg.moveTo(px, py);
      hg.lineTo(px + dx, py + dy);
      hg.stroke();
    });
  }
  // white clover patches in the lawn: tiny trefoils, darker blue-green
  if (!urban) {
    for (let p = 0; p < 5; p++) {
      const cx = rng() * N;
      const cy = rng() * N;
      const rad = 14 + rng() * 26;
      for (let i = 0; i < 120; i++) {
        const a = rng() * Math.PI * 2;
        const d = Math.sqrt(rng()) * rad;
        const x = cx + Math.cos(a) * d;
        const y = cy + Math.sin(a) * d;
        const k = 0.85 + rng() * 0.3;
        g.fillStyle = `rgb(${(58 * k) | 0},${(96 * k) | 0},${(44 * k) | 0})`;
        const rot = rng() * 6.28;
        wrapped(x, y, 6, (px, py) => {
          for (let l = 0; l < 3; l++) {
            const la = rot + (l * Math.PI * 2) / 3;
            g.beginPath();
            g.arc(px + Math.cos(la) * 1.6, py + Math.sin(la) * 1.6, 1.5, 0, Math.PI * 2);
            g.fill();
          }
        });
      }
    }
  }

  // height from the accumulated blade strokes → normal; roughness from cover
  const hd = hg.getImageData(0, 0, N, N).data;
  const height = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) height[i] = hd[i * 4] / 255;
  const cd = g.getImageData(0, 0, N, N).data;
  const [rc, rg] = canvas(N, N);
  const rimg = rg.createImageData(N, N);
  let mr = 0;
  let mg = 0;
  let mb = 0;
  for (let i = 0; i < N * N; i++) {
    // grass blades have a faint sheen; dirt and gravel are dead matte
    const r = urban ? 0.94 - height[i] * 0.08 : 0.86 + (1 - height[i]) * 0.1;
    rimg.data.set([255, Math.round(r * 255), 0, 255], i * 4);
    mr += cd[i * 4];
    mg += cd[i * 4 + 1];
    mb += cd[i * 4 + 2];
  }
  rg.putImageData(rimg, 0, 0);
  const n2 = N * N * 255;
  const mean = new THREE.Color().setRGB(mr / n2, mg / n2, mb / n2, THREE.SRGBColorSpace);
  const map = tex(c, { aniso: 8 });
  const normal = dataTex(normalFromHeight(height, N, N, urban ? 2.2 : 1.6), { aniso: 8 });
  const rough = dataTex(rc, { aniso: 4 });
  for (const t of [map, normal, rough]) t.repeat.set(1 / LAWN_TILE, 1 / LAWN_TILE);
  return { map, normal, rough, mean };
}

function lawnSet(mode: GroundMode): LawnSet {
  let s = sets.get(mode);
  if (!s) {
    s = buildSet(mode);
    sets.set(mode, s);
  }
  return s;
}

let noiseTex: THREE.DataTexture | null = null;
/** Tileable 256² world noise: R = patch size ~1, G = second field, B = fine, A = worn-patch field. */
function groundNoise(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const n = 256;
  const a = noiseField(n, n, 5151, 4, 4, 0.55);
  const b = noiseField(n, n, 6262, 5, 4, 0.5);
  const c = noiseField(n, n, 7373, 16, 3, 0.5);
  const d = noiseField(n, n, 8484, 3, 5, 0.6);
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) data.set([a[i] * 255, b[i] * 255, c[i] * 255, d[i] * 255], i * 4);
  noiseTex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

const FRAG_PARS = /* glsl */ `
varying vec3 vLawnW;
uniform sampler2D uLawnNoise;
uniform vec3 uLawnMean;
uniform vec3 uLawnLush; // multiplier
uniform vec3 uLawnDry;
uniform vec3 uLawnDirt;
uniform vec4 uLawnAmt; // x lush, y dry, z worn, w urban
float lawnFar = 0.0;
`;

const FRAG_MAP = /* glsl */ `
{
  vec2 wp = vLawnW.xz;
  vec4 nz = texture2D( uLawnNoise, wp * ( 1.0 / 46.0 ) );
  vec4 nz2 = texture2D( uLawnNoise, wp * ( 1.0 / 13.0 ) + 0.37 );
  // anti-tiling: blend in a rotated, rescaled second sample of the tile
  vec2 uv2 = mat2( 0.8, -0.6, 0.6, 0.8 ) * vMapUv * 0.73 + vec2( 0.21, 0.57 );
  vec4 t1 = texture2D( map, vMapUv );
  vec4 t2 = texture2D( map, uv2 );
  float bm = smoothstep( 0.35, 0.65, nz2.g );
  vec3 g = mix( t1.rgb, t2.rgb, bm );
  // fade fine detail with distance (mip-average + world patches carry the far look)
  float dist = length( vViewPosition );
  lawnFar = smoothstep( 25.0, 140.0, dist );
  g = mix( g, uLawnMean, lawnFar * 0.75 );
  // world-space patches: lusher dark green, drier yellow-green
  float lush = smoothstep( 0.5, 0.8, nz.r * 0.8 + nz2.r * 0.2 ) * uLawnAmt.x;
  float dry = smoothstep( 0.55, 0.82, nz.g * 0.75 + nz2.r * 0.25 ) * uLawnAmt.y;
  g = mix( g, g * uLawnLush, lush );
  g = mix( g, mix( g, uLawnDry, 0.22 ), dry );
  g *= 0.95 + 0.1 * nz2.b;
  // an ordinary city lawn is never one green: clover and plantain patches, a tired
  // straw-coloured thin spot here and there, broad tonal drift over tens of metres
  if ( uLawnAmt.w < 0.5 ) {
    vec4 nz3 = texture2D( uLawnNoise, wp * ( 1.0 / 5.3 ) + vec2( 0.71, 0.13 ) );
    vec4 nz4 = texture2D( uLawnNoise, wp * ( 1.0 / 121.0 ) + 0.5 );
    float blade = dot( t1.rgb, vec3( 0.3, 0.59, 0.11 ) ) - 0.25;
    float clover = smoothstep( 0.6, 0.7, nz3.r + blade * 0.35 ) * smoothstep( 0.42, 0.6, nz2.a );
    g = mix( g, g * vec3( 0.8, 0.93, 0.92 ), clover * 0.6 );
    float straw = smoothstep( 0.56, 0.78, nz3.g * 0.6 + nz.a * 0.4 + blade * 0.5 );
    g = mix( g, mix( g, uLawnDry, 0.5 ), straw * 0.75 );
    g *= mix( vec3( 0.86, 0.9, 0.86 ), vec3( 1.13, 1.08, 1.02 ), smoothstep( 0.3, 0.7, nz4.r ) );
    // a few fallen leaves, only where they are big enough to see
    float px = length( fwidth( wp ) );
    if ( px < 0.05 ) {
      vec2 lc = floor( wp / 0.42 );
      vec2 lh = fract( sin( vec2( dot( lc, vec2( 127.1, 311.7 ) ), dot( lc, vec2( 269.5, 183.3 ) ) ) ) * 43758.5453 );
      if ( lh.x * lh.y > 0.62 - 0.3 * nz2.r ) {
        vec2 lq = wp / 0.42 - lc - 0.3 - 0.4 * fract( lh * 17.3 );
        float la = lh.x * 41.0;
        lq = mat2( cos( la ), -sin( la ), sin( la ), cos( la ) ) * lq * 0.42;
        float lr = length( lq * vec2( 1.0, 1.5 ) ) + 0.007 * sin( atan( lq.y, lq.x ) * 5.0 );
        float leaf = ( 1.0 - smoothstep( 0.024, 0.026 + px, lr ) ) * ( 1.0 - smoothstep( 0.02, 0.05, px ) );
        g = mix( g, mix( vec3( 0.30, 0.17, 0.06 ), vec3( 0.42, 0.33, 0.10 ), fract( lh.y * 7.7 ) ), leaf * 0.85 );
      }
    }
  }
  // rare worn / bare patches with ragged, blade-broken edges
  float tl = dot( t1.rgb, vec3( 0.3, 0.59, 0.11 ) );
  float worn = smoothstep( 0.0, 0.09, nz.a - ( 0.8 - uLawnAmt.z * 0.3 ) + ( tl - 0.25 ) * 0.25 + ( nz2.b - 0.5 ) * 0.12 );
  g = mix( g, uLawnDirt * ( 0.85 + 0.3 * nz2.b ), worn * ( uLawnAmt.z > 0.0 ? 1.0 : 0.0 ) );
  // cool-season turf reads greyer and darker than its blades: self-shadowing between them
  g = mix( vec3( dot( g, vec3( 0.3, 0.59, 0.11 ) ) ), g, 0.62 ) * vec3( 0.86, 0.78, 0.76 );
  diffuseColor.rgb *= g;
}
`;

const VERT_PARS = /* glsl */ `
varying vec3 vLawnW;
`;
const VERT_POS = /* glsl */ `
#include <project_vertex>
{
  vec4 lw = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    lw = instanceMatrix * lw;
  #endif
  vLawnW = ( modelMatrix * lw ).xyz;
}
`;

export interface LawnOpts {
  mode?: GroundMode;
  /** 0..1: how much of the area is worn / bare (default 0.25 lawn, 0.8 urban). */
  wear?: number;
}

/**
 * A lawn (or urban dirt/gravel) ground material. Geometry UVs must be in
 * metres; the texture tiles every LAWN_TILE m.
 */
export function lawnMaterial(o: LawnOpts = {}): THREE.MeshStandardMaterial {
  const mode = o.mode ?? 'lawn';
  const s = lawnSet(mode);
  const urban = mode === 'urban';
  const mat = new THREE.MeshStandardMaterial({
    map: s.map,
    normalMap: s.normal,
    roughnessMap: s.rough,
    roughness: 1,
    metalness: 0,
  });
  mat.normalScale.set(1, 1);
  const uniforms = {
    uLawnNoise: { value: groundNoise() },
    uLawnMean: { value: s.mean },
    uLawnLush: { value: new THREE.Vector3(0.8, 0.92, 0.68) },
    uLawnDry: { value: new THREE.Color(urban ? 0x8a7f58 : 0x8e8f4c) },
    uLawnDirt: { value: new THREE.Color(0x6f604c) },
    uLawnAmt: { value: new THREE.Vector4(urban ? 0.2 : 0.55, urban ? 0.8 : 0.5, o.wear ?? (urban ? 0.8 : 0.25), urban ? 1 : 0) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`).replace('#include <project_vertex>', VERT_POS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <map_fragment>', FRAG_MAP)
      // blades shade one another: turf has almost no mirror reflection
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectSpecular *= 0.22;')
      // far lawn: flatten the blade normals so they don't sparkle
      .replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * ( 1.0 - lawnFar * 0.85 );');
  };
  mat.customProgramCacheKey = () => `veg-lawn2-${mode}`;
  return mat;
}
