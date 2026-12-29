/**
 * Vehicle materials and procedural textures (no external assets).
 *
 *  - Paint: MeshPhysicalMaterial, clearcoat 1 / clearcoatRoughness ≈ 0.04-0.07;
 *    metallics get a subtle flake normal map on uv1, solids are dielectric.
 *    Panel gaps come from a per-body-design gap atlas (map + clearcoatMap).
 *  - Detail atlas: one shared MeshStandardMaterial for every small part of
 *    every vehicle (trims, frit, chrome, rubber, rims, interior, grille
 *    meshes...): a palette of flat cells plus a few patterned regions, with a
 *    packed ORM texture (G = roughness, B = metalness). Lets a whole car's
 *    detail render in one draw call.
 *  - Glass: premultiplied blend so reflections stay at full strength while
 *    the body behind (interior) shows through darkened.
 *  - Lamps: per-car MeshPhysicalMaterial whose emissive is driven by a mask
 *    texture (R/G/B = lamp functions) and per-car uniforms, so headlamps,
 *    DRL, tail/brake, reverse and both indicators are one draw call.
 */

import * as THREE from 'three';
import { noSnow } from '../render/snowCover';
import { canvas } from '../world/materials';

/* ------------------------------------------------------------------ */
/* detail atlas                                                        */
/* ------------------------------------------------------------------ */

interface CellDef {
  c: string;
  r: number;
  m: number;
}

/** Palette cells: albedo (sRGB), roughness, metalness. */
export const CELLS = {
  satin: { c: '#17181b', r: 0.6, m: 0 },
  gloss: { c: '#0d0e10', r: 0.06, m: 0 },
  under: { c: '#151618', r: 0.9, m: 0 },
  clad: { c: '#202124', r: 0.74, m: 0 },
  well: { c: '#0f1012', r: 0.96, m: 0 },
  chrome: { c: '#dde1e5', r: 0.07, m: 1 },
  satinChrome: { c: '#aeb2b7', r: 0.3, m: 1 },
  rubber: { c: '#17181a', r: 0.9, m: 0 },
  tread: { c: '#1c1d1f', r: 0.96, m: 0 },
  rimSilver: { c: '#b9bdc2', r: 0.26, m: 0.85 },
  rimGunmetal: { c: '#50545a', r: 0.3, m: 0.8 },
  rimBlack: { c: '#1a1b1e', r: 0.32, m: 0.3 },
  rimMachined: { c: '#d2d5d8', r: 0.16, m: 1 },
  rimSteel: { c: '#2a2c2f', r: 0.55, m: 0.4 },
  disc: { c: '#6a6c6e', r: 0.38, m: 0.9 },
  discHat: { c: '#4b3f36', r: 0.75, m: 0.4 },
  caliper: { c: '#232427', r: 0.5, m: 0.2 },
  caliperRed: { c: '#9c1a1a', r: 0.35, m: 0 },
  lug: { c: '#b8bcc0', r: 0.2, m: 1 },
  cabin: { c: '#1d1e21', r: 0.86, m: 0 },
  cabinMid: { c: '#2c2d31', r: 0.8, m: 0 },
  seat: { c: '#26272a', r: 0.94, m: 0 },
  headliner: { c: '#45454a', r: 0.95, m: 0 },
  screen: { c: '#07090b', r: 0.05, m: 0 },
  screenLit: { c: '#1b2a36', r: 0.05, m: 0 },
  mirror: { c: '#c4ccd3', r: 0.02, m: 1 },
  frame: { c: '#121315', r: 0.45, m: 0 },
  reflector: { c: '#5c0b0c', r: 0.15, m: 0 },
  amberRefl: { c: '#b56a10', r: 0.2, m: 0 },
  exhaust: { c: '#9a9da1', r: 0.25, m: 1 },
  wiper: { c: '#141517', r: 0.55, m: 0.2 },
  steel: { c: '#7d8084', r: 0.45, m: 0.9 },
  galv: { c: '#9da2a5', r: 0.5, m: 0.8 },
  whitePlastic: { c: '#d4d4d0', r: 0.45, m: 0 },
  redPaint: { c: '#9c1418', r: 0.35, m: 0 },
  yellowPaint: { c: '#d99a12', r: 0.4, m: 0 },
  greenLamp: { c: '#1d5a2c', r: 0.2, m: 0 },
  hose: { c: '#c9c3b5', r: 0.85, m: 0 },
  aluTread: { c: '#b0b3b6', r: 0.35, m: 1 },
  pushBar: { c: '#141517', r: 0.55, m: 0.3 },
  emblem: { c: '#c8ccd0', r: 0.12, m: 1 },
  /** Body-coloured cell (white) — for parts that take the paint colour via vertex colour. */
  white: { c: '#e6e6e2', r: 0.4, m: 0 },
} satisfies Record<string, CellDef>;

export type CellName = keyof typeof CELLS;

const ATLAS_SIZE = 1024;
const CELL_PX = 32;
const CELL_COLS = ATLAS_SIZE / CELL_PX;
const cellIndex = new Map<CellName, number>((Object.keys(CELLS) as CellName[]).map((k, i) => [k, i]));

/** Atlas UV of a palette cell centre. */
export function cellUV(name: CellName): [number, number] {
  const i = cellIndex.get(name)!;
  const cx = (i % CELL_COLS) * CELL_PX + CELL_PX / 2;
  const cy = Math.floor(i / CELL_COLS) * CELL_PX + CELL_PX / 2;
  return [cx / ATLAS_SIZE, 1 - cy / ATLAS_SIZE];
}

/** Patterned atlas regions (pixel rects: x, y, w, h). */
export const REGIONS = {
  grilleHex: [0, 256, 1024, 192],
  grilleMesh: [0, 448, 1024, 128],
  slats: [0, 576, 1024, 128],
  tire: [0, 704, 1024, 64],
  disc: [0, 768, 256, 256],
  badge: [256, 768, 128, 128],
  screen: [384, 768, 256, 128],
  tread: [640, 768, 384, 64],
} as const;

export type RegionName = keyof typeof REGIONS;

/** Map a 0..1 local uv into an atlas region. */
export function regionUV(name: RegionName, u: number, v: number): [number, number] {
  const [x, y, w, h] = REGIONS[name];
  const pad = 2;
  const uu = (x + pad + Math.min(1, Math.max(0, u)) * (w - 2 * pad)) / ATLAS_SIZE;
  const vv = 1 - (y + pad + (1 - Math.min(1, Math.max(0, v))) * (h - 2 * pad)) / ATLAS_SIZE;
  return [uu, vv];
}

let detailMat: THREE.MeshStandardMaterial | null = null;

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function paintAtlas(): { map: THREE.CanvasTexture; orm: THREE.CanvasTexture } {
  const [cm, gm] = canvas(ATLAS_SIZE, ATLAS_SIZE);
  const [co, go] = canvas(ATLAS_SIZE, ATLAS_SIZE);
  gm.fillStyle = '#202124';
  gm.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  go.fillStyle = 'rgb(0,200,0)';
  go.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  (Object.keys(CELLS) as CellName[]).forEach((k, i) => {
    const d: CellDef = CELLS[k];
    const x = (i % CELL_COLS) * CELL_PX;
    const y = Math.floor(i / CELL_COLS) * CELL_PX;
    gm.fillStyle = d.c;
    gm.fillRect(x, y, CELL_PX, CELL_PX);
    go.fillStyle = `rgb(255,${Math.round(d.r * 255)},${Math.round(d.m * 255)})`;
    go.fillRect(x, y, CELL_PX, CELL_PX);
  });
  const fill = (g: CanvasRenderingContext2D, r: readonly number[], style: string): void => {
    g.fillStyle = style;
    g.fillRect(r[0], r[1], r[2], r[3]);
  };
  // --- honeycomb grille: gloss black hex frame over a deep dark interior
  {
    const r = REGIONS.grilleHex;
    fill(gm, r, '#060607');
    fill(go, r, 'rgb(255,235,0)');
    gm.save();
    go.save();
    gm.beginPath();
    gm.rect(r[0], r[1], r[2], r[3]);
    gm.clip();
    go.beginPath();
    go.rect(r[0], r[1], r[2], r[3]);
    go.clip();
    const s = 13; // hex radius px (~1.5 cm on a 1.2 m wide grille)
    const hx = s * Math.sqrt(3);
    for (let row = -1; row * s * 1.5 < r[3] + s * 2; row++) {
      for (let col = -1; col * hx < r[2] + hx; col++) {
        const cx = r[0] + col * hx + (row % 2 ? hx / 2 : 0);
        const cy = r[1] + row * s * 1.5;
        const hexPath = (g: CanvasRenderingContext2D, rr: number): void => {
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = Math.PI / 6 + (k * Math.PI) / 3;
            const px = cx + Math.cos(a) * rr;
            const py = cy + Math.sin(a) * rr;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
        };
        hexPath(gm, s - 1.2);
        gm.lineWidth = 3.2;
        gm.strokeStyle = '#1b1c1f';
        gm.stroke();
        // upper edge catches light
        gm.lineWidth = 1;
        gm.strokeStyle = '#2e3034';
        gm.beginPath();
        gm.moveTo(cx - hx / 2 + 2, cy - s / 2);
        gm.lineTo(cx, cy - s + 1.5);
        gm.lineTo(cx + hx / 2 - 2, cy - s / 2);
        gm.stroke();
        hexPath(go, s - 1.2);
        go.lineWidth = 3.4;
        go.strokeStyle = 'rgb(255,40,0)';
        go.stroke();
      }
    }
    gm.restore();
    go.restore();
  }
  // --- fine mesh (lower intakes): small diamond mesh
  {
    const r = REGIONS.grilleMesh;
    fill(gm, r, '#070708');
    fill(go, r, 'rgb(255,230,0)');
    gm.strokeStyle = '#1d1e21';
    go.strokeStyle = 'rgb(255,70,0)';
    gm.lineWidth = go.lineWidth = 2.2;
    for (let x = -r[3]; x < r[2] + r[3]; x += 11) {
      for (const g of [gm, go]) {
        g.beginPath();
        g.moveTo(r[0] + x, r[1]);
        g.lineTo(r[0] + x + r[3], r[1] + r[3]);
        g.moveTo(r[0] + x + r[3], r[1]);
        g.lineTo(r[0] + x, r[1] + r[3]);
        g.stroke();
      }
    }
  }
  // --- horizontal slats (truck/van grilles)
  {
    const r = REGIONS.slats;
    fill(gm, r, '#08090a');
    fill(go, r, 'rgb(255,230,0)');
    for (let y = 4; y < r[3]; y += 16) {
      const grd = gm.createLinearGradient(0, r[1] + y, 0, r[1] + y + 9);
      grd.addColorStop(0, '#3a3c40');
      grd.addColorStop(0.35, '#1d1e21');
      grd.addColorStop(1, '#101113');
      gm.fillStyle = grd;
      gm.fillRect(r[0], r[1] + y, r[2], 9);
      go.fillStyle = 'rgb(255,50,0)';
      go.fillRect(r[0], r[1] + y, r[2], 9);
    }
  }
  // --- tire sidewall strip: u = around, v = bead (0) → shoulder (1)
  {
    const r = REGIONS.tire;
    const grd = gm.createLinearGradient(0, r[1] + r[3], 0, r[1]);
    grd.addColorStop(0, '#121314');
    grd.addColorStop(0.15, '#1b1c1e');
    grd.addColorStop(0.6, '#1d1e20');
    grd.addColorStop(0.85, '#18191b');
    grd.addColorStop(1, '#141517');
    gm.fillStyle = grd;
    gm.fillRect(r[0], r[1], r[2], r[3]);
    fill(go, r, 'rgb(255,225,0)');
    // raised lettering (slightly glossier, lighter)
    gm.font = '700 22px system-ui, sans-serif';
    gm.textBaseline = 'middle';
    go.font = gm.font;
    go.textBaseline = 'middle';
    const words = ['ALL SEASON', '225/45R18 91V', 'M+S', 'TUBELESS RADIAL', 'TREADWEAR 500', 'ALL SEASON', '225/45R18 91V', 'M+S'];
    let x = r[0] + 30;
    for (const w of words) {
      gm.fillStyle = '#27282b';
      gm.fillText(w, x, r[1] + r[3] * 0.48);
      go.fillStyle = 'rgb(255,150,0)';
      go.fillText(w, x, r[1] + r[3] * 0.48);
      x += gm.measureText(w).width + 70;
    }
  }
  // --- tread blocks
  {
    const r = REGIONS.tread;
    fill(gm, r, '#1c1d1f');
    fill(go, r, 'rgb(255,245,0)');
    gm.fillStyle = '#0c0c0d';
    for (let x = 0; x < r[2]; x += 12) {
      gm.fillRect(r[0] + x, r[1] + 6, 3, r[3] * 0.32);
      gm.fillRect(r[0] + x + 6, r[1] + r[3] * 0.55, 3, r[3] * 0.32);
    }
    for (const fy of [0.2, 0.5, 0.8]) gm.fillRect(r[0], r[1] + r[3] * fy - 2, r[2], 4);
  }
  // --- brake disc: vented face with a polished ring and darker hat
  {
    const r = REGIONS.disc;
    const cx = r[0] + r[2] / 2;
    const cy = r[1] + r[3] / 2;
    const R = r[2] / 2 - 2;
    fill(gm, r, '#55575a');
    const grd = gm.createRadialGradient(cx, cy, R * 0.3, cx, cy, R);
    grd.addColorStop(0, '#4a3f37');
    grd.addColorStop(0.42, '#4d4540');
    grd.addColorStop(0.46, '#6f7174');
    grd.addColorStop(0.7, '#86888b');
    grd.addColorStop(0.95, '#76787b');
    grd.addColorStop(1, '#4f4a46');
    gm.fillStyle = grd;
    gm.beginPath();
    gm.arc(cx, cy, R, 0, Math.PI * 2);
    gm.fill();
    // concentric pad wear rings
    gm.strokeStyle = 'rgba(40,40,42,0.25)';
    for (let k = 0; k < 14; k++) {
      gm.lineWidth = 1;
      gm.beginPath();
      gm.arc(cx, cy, R * (0.5 + k * 0.032), 0, Math.PI * 2);
      gm.stroke();
    }
    fill(go, r, 'rgb(255,110,220)');
    go.fillStyle = 'rgb(255,190,90)';
    go.beginPath();
    go.arc(cx, cy, R * 0.44, 0, Math.PI * 2);
    go.fill();
    // hat bolts
    gm.fillStyle = '#2a2a2b';
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      gm.beginPath();
      gm.arc(cx + Math.cos(a) * R * 0.27, cy + Math.sin(a) * R * 0.27, R * 0.045, 0, Math.PI * 2);
      gm.fill();
    }
  }
  // --- generic oval badge (no real brand)
  {
    const r = REGIONS.badge;
    fill(gm, r, '#9ea2a7');
    fill(go, r, 'rgb(255,40,255)');
    gm.strokeStyle = '#e8ebee';
    gm.lineWidth = 7;
    gm.beginPath();
    gm.ellipse(r[0] + 64, r[1] + 64, 54, 38, 0, 0, Math.PI * 2);
    gm.stroke();
    gm.lineWidth = 6;
    gm.beginPath();
    gm.moveTo(r[0] + 40, r[1] + 46);
    gm.lineTo(r[0] + 64, r[1] + 84);
    gm.lineTo(r[0] + 88, r[1] + 46);
    gm.stroke();
  }
  // --- infotainment / cluster screen
  {
    const r = REGIONS.screen;
    fill(gm, r, '#05070a');
    fill(go, r, 'rgb(255,14,0)');
    gm.fillStyle = '#16232f';
    gm.fillRect(r[0] + 8, r[1] + 8, r[2] - 16, r[3] - 16);
    gm.fillStyle = '#2d4a5e';
    gm.fillRect(r[0] + 16, r[1] + 16, r[2] * 0.55, r[3] - 32);
    gm.fillStyle = '#3b6a86';
    for (let k = 0; k < 4; k++) gm.fillRect(r[0] + r[2] * 0.66, r[1] + 18 + k * 24, r[2] * 0.26, 14);
  }
  const map = new THREE.CanvasTexture(cm);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const orm = new THREE.CanvasTexture(co);
  orm.colorSpace = THREE.NoColorSpace;
  orm.anisotropy = 8;
  return { map, orm };
}

/** Shared detail material (palette + patterned regions). */
export function detailMaterial(): THREE.MeshStandardMaterial {
  if (detailMat) return detailMat;
  const { map, orm } = paintAtlas();
  detailMat = new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1, envMapIntensity: 1 });
  noSnow(detailMat);
  detailMat.name = 'vehicle-detail';
  return detailMat;
}

/* ------------------------------------------------------------------ */
/* paint                                                               */
/* ------------------------------------------------------------------ */

export type PaintFinish = 'solid' | 'metallic' | 'pearl';

let flakeTex: THREE.CanvasTexture | null = null;
/** Tiling metallic-flake normal map (subtle, random micro-facets). */
function flakeNormal(): THREE.CanvasTexture {
  if (flakeTex) return flakeTex;
  const N = 256;
  const [c, g] = canvas(N, N);
  const img = g.createImageData(N, N);
  let s = 1234567;
  const rnd = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = 0; i < N * N; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 2) * 0.5;
    img.data[i * 4] = Math.round((0.5 + Math.cos(a) * r * 0.5) * 255);
    img.data[i * 4 + 1] = Math.round((0.5 + Math.sin(a) * r * 0.5) * 255);
    img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  flakeTex = new THREE.CanvasTexture(c);
  flakeTex.colorSpace = THREE.NoColorSpace;
  flakeTex.wrapS = flakeTex.wrapT = THREE.RepeatWrapping;
  flakeTex.channel = 1;
  return flakeTex;
}

/**
 * Road film: a grey-brown haze that is thickest along the sills and behind
 * the wheels, and that dulls the clearcoat where it lies. `inst` varies it
 * from car to car by where each parked instance stands.
 */
export function roadFilm(sh: THREE.WebGLProgramParametersWithUniforms, inst: boolean): void {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec4 vFilm;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFilm = vec4( position, ${inst ? 'fract( sin( dot( instanceMatrix[3].xz, vec2( 12.99, 78.23 ) ) ) * 437.58 )' : '0.45'} );`);
  sh.fragmentShader = sh.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec4 vFilm;
float filmHash( vec2 p ) { return fract( sin( dot( p, vec2( 41.3, 289.1 ) ) ) * 4375.85 ); }
float filmNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( filmHash( i ), filmHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( filmHash( i + vec2( 0.0, 1.0 ) ), filmHash( i + 1.0 ), f.x ), f.y );
}
float filmAmt;`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
{
  vec2 fp = vec2( vFilm.z + vFilm.x * 0.7, vFilm.y );
  float fn = filmNoise( fp * vec2( 2.2, 5.0 ) + vFilm.w * 31.0 ) * 0.6 + filmNoise( fp * vec2( 9.0, 17.0 ) ) * 0.4;
  float low = 1.0 - smoothstep( 0.22, 0.5 + 0.5 * fn, vFilm.y );
  filmAmt = clamp( ( low * ( 0.35 + 0.5 * fn ) + 0.07 * fn ) * mix( 0.25, 1.25, vFilm.w ), 0.0, 0.8 );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.135, 0.122, 0.105 ), filmAmt );
  roughnessFactor = mix( roughnessFactor, 0.8, filmAmt );
}`,
    )
    .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - 0.85 * filmAmt;\n#endif');
}

const paintCache = new Map<string, THREE.MeshPhysicalMaterial>();

/**
 * Car paint. `gaps` is the body design's panel-gap atlas (white with dark
 * seams), shared by every car of that design.
 */
export function carPaint(color: number, finish: PaintFinish, gaps: THREE.Texture | null, livery: THREE.Texture | null = null): THREE.MeshPhysicalMaterial {
  const key = `${color}|${finish}|${gaps?.uuid ?? ''}|${livery?.uuid ?? ''}`;
  const hit = paintCache.get(key);
  if (hit) return hit;
  const metallic = finish === 'metallic';
  const m = new THREE.MeshPhysicalMaterial({
    color,
    metalness: metallic ? 0.5 : finish === 'pearl' ? 0.18 : 0,
    roughness: metallic ? 0.36 : finish === 'pearl' ? 0.3 : 0.32,
    clearcoat: 1,
    clearcoatRoughness: metallic ? 0.06 : 0.045,
    envMapIntensity: 1,
    map: livery ?? gaps,
    clearcoatMap: gaps,
  });
  if (metallic || finish === 'pearl') {
    m.normalMap = flakeNormal();
    m.normalScale.set(0.11, 0.11);
  }
  if (!livery) {
    m.onBeforeCompile = (sh) => roadFilm(sh, false);
    m.customProgramCacheKey = () => 'paint-film';
  }
  if (livery && gaps) {
    // liveried bodies: panel gaps multiply over the livery
    m.onBeforeCompile = (sh) => {
      sh.uniforms.gapMap = { value: gaps };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nuniform sampler2D gapMap;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n#ifdef USE_MAP\ndiffuseColor.rgb *= texture2D(gapMap, vMapUv).rgb;\n#endif');
    };
    m.customProgramCacheKey = () => 'paint-livery';
  }
  m.name = `paint-${color.toString(16)}`;
  paintCache.set(key, m);
  return m;
}

/* ------------------------------------------------------------------ */
/* glass                                                               */
/* ------------------------------------------------------------------ */

let glassMat: THREE.MeshPhysicalMaterial | null = null;

/**
 * Automotive glass: dark, slightly green-grey tint, sharp reflections. The
 * diffuse term is weighted by alpha but specular/env reflections are not
 * (premultiplied blending), so the glass reads as a reflective sheet with
 * the dim interior behind it — not as a faded transparent plastic.
 */
export function glassMaterial(): THREE.MeshPhysicalMaterial {
  if (glassMat) return glassMat;
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x0a0f12,
    roughness: 0.02,
    metalness: 0,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 1.25,
    specularIntensity: 1,
    ior: 1.52,
  });
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      'gl_FragColor = vec4( min( outgoingLight, vec3( 12.0 ) ) - totalDiffuse * ( 1.0 - diffuseColor.a ), diffuseColor.a );',
    );
  };
  m.customProgramCacheKey = () => 'vehicle-glass';
  m.name = 'vehicle-glass';
  glassMat = m;
  noSnow(m);
  return m;
}

/* ------------------------------------------------------------------ */
/* lamps                                                               */
/* ------------------------------------------------------------------ */

/** A light function whose brightness external code sets via `emissiveIntensity`. */
export interface LightChannel {
  emissiveIntensity: number;
}

export interface LampUniforms {
  uDrl: { value: number };
  uHead: { value: number };
  uTail: { value: number };
  uRev: { value: number };
  uSigL: { value: number };
  uSigR: { value: number };
}

/** Channel bound to a uniform. */
export function channel(u: { value: number }): LightChannel {
  return {
    get emissiveIntensity(): number {
      return u.value;
    },
    set emissiveIntensity(v: number) {
      u.value = v;
    },
  };
}

/**
 * Per-car lamp material. The emissive mask encodes functions per channel:
 * front units (z > 0): R = DRL light guides, G = low-beam emitters,
 * B = amber indicator; rear units: R = tail/brake, G = reverse, B = indicator.
 * Left/right indicators are split on the sign of object-space x.
 */
export function lampMaterial(map: THREE.Texture, mask: THREE.Texture): { mat: THREE.MeshPhysicalMaterial; u: LampUniforms } {
  const u: LampUniforms = {
    uDrl: { value: 0 },
    uHead: { value: 0 },
    uTail: { value: 0 },
    uRev: { value: 0 },
    uSigL: { value: 0 },
    uSigR: { value: 0 },
  };
  const m = new THREE.MeshPhysicalMaterial({
    map,
    emissiveMap: mask,
    emissive: 0xffffff,
    roughness: 0.25,
    metalness: 0.0,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLampPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLampPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vLampPos;\nuniform float uDrl, uHead, uTail, uRev, uSigL, uSigR;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
        vec4 lm = texture2D( emissiveMap, vEmissiveMapUv );
        float sig = vLampPos.x > 0.0 ? uSigL : uSigR;
        vec3 amber = vec3( 1.0, 0.42, 0.04 );
        vec3 eF = lm.r * uDrl * vec3( 0.9, 0.95, 1.0 ) + lm.g * uHead * vec3( 1.0, 0.95, 0.86 ) + lm.b * sig * amber;
        vec3 eR = lm.r * uTail * vec3( 1.0, 0.035, 0.02 ) + lm.g * uRev * vec3( 1.0, 0.98, 0.95 ) + lm.b * sig * amber;
        totalEmissiveRadiance = vLampPos.z > 0.0 ? eF : eR;
        `,
      );
  };
  m.customProgramCacheKey = () => 'vehicle-lamp';
  m.name = 'vehicle-lamp';
  return { mat: m, u };
}

/** The same lamps drawn instanced: channel levels come per car in `aL0` (drl, head, tail) and `aL1` (reverse, left, right). */
export function instancedLampMaterial(map: THREE.Texture, mask: THREE.Texture): THREE.MeshPhysicalMaterial {
  const { mat } = lampMaterial(map, mask);
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    base.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('varying vec3 vLampPos;', 'varying vec3 vLampPos;\nattribute vec3 aL0;\nattribute vec3 aL1;\nvarying vec3 vL0;\nvarying vec3 vL1;')
      .replace('vLampPos = position;', 'vLampPos = position;\nvL0 = aL0;\nvL1 = aL1;');
    sh.fragmentShader = sh.fragmentShader.replace(
      'uniform float uDrl, uHead, uTail, uRev, uSigL, uSigR;',
      'varying vec3 vL0;\nvarying vec3 vL1;\n#define uDrl vL0.x\n#define uHead vL0.y\n#define uTail vL0.z\n#define uRev vL1.x\n#define uSigL vL1.y\n#define uSigR vL1.z',
    );
  };
  mat.customProgramCacheKey = () => 'vehicle-lamp-instanced';
  return mat;
}

/* ------------------------------------------------------------------ */
/* Ontario licence plate                                               */
/* ------------------------------------------------------------------ */

const plateCache = new Map<string, THREE.CanvasTexture>();

/**
 * Ontario plate (2020+ re-issue of the classic): reflective white with a
 * faint warm gradient, embossed dark-blue serial "ABCD 123" with a small
 * crown between the groups, ONTARIO across the top and YOURS TO DISCOVER
 * along the bottom, plus a black dealer-style frame. 2:1 aspect.
 */
export function ontarioPlate(text: string, hi = false): THREE.CanvasTexture {
  const key = `${text}|${hi}`;
  const hit = plateCache.get(key);
  if (hit) return hit;
  const W = hi ? 512 : 256;
  const H = W / 2;
  const k = W / 512;
  const [c, g] = canvas(W, H);
  // frame (black plastic) — the plate face sits inside it
  g.fillStyle = '#141517';
  g.fillRect(0, 0, W, H);
  const fx = 10 * k;
  const fy = 9 * k;
  const pw = W - fx * 2;
  const ph = H - fy * 2 - 10 * k;
  const grd = g.createLinearGradient(0, fy, 0, fy + ph);
  grd.addColorStop(0, '#f1f1ec');
  grd.addColorStop(0.5, '#ebebe5');
  grd.addColorStop(1, '#e2e2dc');
  g.fillStyle = grd;
  roundRect(g, fx, fy, pw, ph, 10 * k);
  g.fill();
  const blue = '#1f3c8c';
  g.fillStyle = blue;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 ${30 * k}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('ONTARIO', W / 2, fy + 40 * k);
  g.font = `600 ${20 * k}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('YOURS TO DISCOVER', W / 2, fy + ph - 12 * k);
  // embossed serial: soft shadow below-right, highlight above-left, then ink.
  // The two groups are laid out as one centred line with the crown in the gap.
  const [letters, digits = ''] = text.split(' ');
  g.font = `700 ${118 * k}px "DIN Condensed", "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
  g.textAlign = 'left';
  const base = fy + ph * 0.75;
  const gap = 46 * k;
  const lw = g.measureText(letters).width;
  const dw = g.measureText(digits).width;
  const sx = Math.min(1, (pw * 0.88) / (lw + gap + dw));
  const x0 = W / 2 - ((lw + gap + dw) * sx) / 2;
  const drawSerial = (dx: number, dy: number, style: string): void => {
    g.fillStyle = style;
    g.fillText(letters, dx, base + dy);
    g.fillText(digits, lw + gap + dx, base + dy);
  };
  g.save();
  g.translate(x0, 0);
  g.scale(sx, 1);
  drawSerial(2.5 * k, 3 * k, 'rgba(60,60,70,0.35)');
  drawSerial(-1.5 * k, -1.5 * k, 'rgba(255,255,255,0.8)');
  drawSerial(0, 0, blue);
  g.restore();
  // crown between the groups
  g.save();
  g.translate(x0 + (lw + gap / 2) * sx, base - 40 * k);
  g.scale(k * 0.9, k * 0.9);
  g.fillStyle = blue;
  g.beginPath();
  g.moveTo(-14, 10);
  g.lineTo(-16, -6);
  g.lineTo(-8, 1);
  g.lineTo(0, -12);
  g.lineTo(8, 1);
  g.lineTo(16, -6);
  g.lineTo(14, 10);
  g.closePath();
  g.fill();
  g.fillRect(-14, 12, 28, 4);
  g.restore();
  // dealer frame text on the lower bar
  g.fillStyle = '#c9cbcf';
  g.font = `600 ${11 * k}px Arial, sans-serif`;
  g.textAlign = 'center';
  g.fillText('DOWNTOWN AUTO GROUP · TORONTO', W / 2, H - 4 * k);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  plateCache.set(key, t);
  return t;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

/** Random Ontario serial: 4 letters (no I, O, Q, U) + 3 digits. */
export function ontarioSerial(rng: () => number): string {
  const L = 'ABCDEFGHJKLMNPRSTVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += L[Math.floor(rng() * L.length)];
  s += ' ';
  for (let i = 0; i < 3; i++) s += Math.floor(rng() * 10);
  return s;
}

export { hexRgb };
