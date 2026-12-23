/**
 * TTC Bombardier Flexity Outlook — Toronto's streetcar (fleet 4400-4663).
 *
 * 30.2 m, 2.54 m wide, five articulated sections (7.0 / 5.6 / 4.0 / 5.6 /
 * 6.6 m) on three bogies under S1, S3 and S5, with black bellows at the four
 * joints. Single-ended: one cab, four double plug doors on the RIGHT side
 * only, a continuous window band on the left. Livery: deep red body, a black
 * window band, a pair of thin white pinstripes under the band that sweep down
 * to the headlights at the front corners but wrap straight around the rear,
 * charcoal skirt. Amber LED destination signs, blue accessibility lamps,
 * single-arm pantograph raised mid-roof, trolley pole stowed at the rear.
 *
 * The whole car is ONE skinned rig: every section is a bone (plus one bone
 * per door leaf and three for the pantograph), all static parts are merged per
 * material into a handful of SkinnedMeshes, and the bellows are skinned
 * between the bones of the two sections they join — so the car bends on
 * curves for ~15 draw calls. `setPose` places the three bogies on the track
 * centreline (via a caller-supplied sampler) and hangs the suspended sections
 * S2/S4 between the joint pivots of their neighbours, which is how the real
 * multi-articulated car moves.
 *
 * Car frame (bind pose): +z forward (front face at +15.1), +x LEFT, y up from
 * top of rail. The right (door) side is -x.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { onStreetcarNight, overheadWireHeightAt, RAIL_TOP_Y } from '../world/overhead';

/* ------------------------------------------------------------------ */
/* dimensions                                                          */
/* ------------------------------------------------------------------ */

export const FLEXITY_LENGTH = 30.2;
export const FLEXITY_WIDTH = 2.54;
const HL = FLEXITY_LENGTH / 2;
/** Track gauge (Toronto broad gauge, 1495 mm). */
const GAUGE = 1.495;

/** Section front/rear faces in the car frame (front = +z). */
const SEC_FRONT = [15.1, 7.75, 1.8, -2.55, -8.5];
const SEC_REAR = [8.1, 2.15, -2.2, -8.15, -15.1];
/** Joint pivots between consecutive sections (centre of each bellows). */
const PIVOT = [7.925, 1.975, -2.375, -8.325];
/** Bone origins: bogie centres for S1/S3/S5, pivot midpoints for S2/S4. */
const BONE_Z = [9.8, 4.95, -0.2, -5.35, -10.2];
/** Track-sample offsets (from the car centre) of the three bogies. */
export const FLEXITY_BOGIE_OFFSETS = [BONE_Z[0], BONE_Z[2], BONE_Z[4]];
/** Right-side door centres (z) and the section (bone) each sits in. */
const DOORS: Array<{ z: number; sec: number }> = [
  { z: 12.2, sec: 0 },
  { z: 4.95, sec: 1 },
  { z: -5.35, sec: 3 },
  { z: -12.65, sec: 4 },
];
const DOOR_HALF = 0.65; // leaf pair is 1.3 m wide
const DOOR_JAMB = 0.05;
const DOOR_Y0 = 0.33; // floor / threshold
const DOOR_Y1 = 2.36; // head of the door opening
/** Where the front/rear caps meet the straight sides. */
const Z_CAP_FRONT = 13.6;
const Z_CAP_REAR = -13.9;
/** Pantograph hinge, knee arm lengths (S3 bone frame, z relative to the bone). */
const PANTO_HINGE = new THREE.Vector2(0.5, 3.68); // (z, y)
const PANTO_L1 = 1.25;
const PANTO_L2 = 1.35;
/** Head pivot sits this far below the contact strip top. */
const PANTO_HEAD_DROP = 0.105;
/** Nominal contact wire height above top of rail. */
const WIRE_HEIGHT = 5.5;

/** Livery texture domain: u = signed arc length around the car (m), v = height (m). */
const LIV_U = 3.0;
const LIV_H = 3.6;

/**
 * Half cross-section, bottom of skirt → roof centre, [x, y] from top of rail.
 * Index markers below are used to split the surface into material bands.
 */
const PROFILE: Array<[number, number]> = [
  [1.17, 0.2],
  [1.235, 0.26],
  [1.258, 0.36],
  [1.268, 0.5],
  [1.27, 0.8],
  [1.27, 1.02], // 5: band bottom
  [1.2698, 1.05], // 6: glass bottom (frame above band bottom)
  [1.262, 1.6],
  [1.254, 2.1],
  [1.2455, 2.57], // 9: glass top
  [1.245, 2.6], // 10: band top
  [1.236, 2.85],
  [1.222, 3.05],
  [1.195, 3.2],
  [1.15, 3.3],
  [1.085, 3.36],
  [1.0, 3.395], // 16: roof edge
  [0.6, 3.42],
  [0.0, 3.43],
];
const P_BAND0 = 5;
const P_GLASS0 = 6;
const P_GLASS1 = 9;
const P_BAND1 = 10;
const P_ROOF = 16;

/** Profile half-width at height y (clamped to the skirt…roof-edge range). */
function halfWidthAt(y: number): number {
  if (y <= PROFILE[0][1]) return PROFILE[0][0];
  for (let i = 1; i <= P_ROOF; i++) {
    const [x1, y1] = PROFILE[i];
    if (y <= y1) {
      const [x0, y0] = PROFILE[i - 1];
      return x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    }
  }
  // above the roof edge: the roof crown
  for (let i = P_ROOF + 1; i < PROFILE.length; i++) {
    const [x1, y1] = PROFILE[i];
    if (y <= y1) {
      const [x0, y0] = PROFILE[i - 1];
      return x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    }
  }
  return 0;
}

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function mkCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function canvasTex(c: HTMLCanvasElement, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Piecewise-linear lookup in [x, y] pairs (x ascending). */
function lut(pts: Array<[number, number]>, x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/* ------------------------------------------------------------------ */
/* textures                                                            */
/* ------------------------------------------------------------------ */

const RED = '#b4141e';
const WHITE = '#efefec';
const SKIRT = '#1c1d1f';

/** Height of the two white pinstripes (centre, half-thickness) vs signed arc length. */
function stripeAt(arc: number, which: 0 | 1): { y: number; h: number } | null {
  const a = Math.abs(arc);
  if (a < 0.84) return null; // ends at the headlight cluster
  const k = smooth(0.86, 1.8, a); // 0 at the corner, 1 along the side
  const ySide = which === 0 ? 0.935 : 0.862;
  const yFront = which === 0 ? 0.725 : 0.655;
  return { y: yFront + (ySide - yFront) * k, h: which === 0 ? 0.03 : 0.015 };
}

let liveryTex: THREE.CanvasTexture | null = null;
/**
 * Body livery in (signed arc length, height) space. Columns at the extreme
 * left/right (|arc| ≥ ~2.2 m) are the plain side livery used by every
 * straight side and by the rear cap (so the rear stripes wrap straight); the
 * centre is the front face where the stripes sweep down to the headlamps.
 */
function liveryTexture(): THREE.CanvasTexture {
  if (liveryTex) return liveryTex;
  const W = 1024;
  const H = 1024;
  const [c, g] = mkCanvas(W, H);
  const yPx = (y: number): number => (1 - y / LIV_H) * H;
  g.fillStyle = RED;
  g.fillRect(0, 0, W, H);
  // charcoal skirt everywhere; black anticlimber/bumper across the front face
  g.fillStyle = SKIRT;
  g.fillRect(0, yPx(0.42), W, H);
  for (let px = 0; px < W; px++) {
    const arc = ((px + 0.5) / W - 0.5) * 2 * LIV_U;
    const a = Math.abs(arc);
    if (a < 1.05) {
      const top = 0.47 - 0.05 * smooth(0.7, 1.05, a);
      g.fillStyle = '#141516';
      g.fillRect(px, yPx(top), 1, H);
    }
    for (const which of [0, 1] as const) {
      const st = stripeAt(arc, which);
      if (!st) continue;
      g.fillStyle = WHITE;
      const y0 = yPx(st.y + st.h);
      const y1 = yPx(st.y - st.h);
      g.fillRect(px, y0, 1, y1 - y0);
    }
  }
  // subtle grime toward the skirt and at the roof shoulder (no baked lighting)
  const grime = g.createLinearGradient(0, yPx(0.8), 0, yPx(0.42));
  grime.addColorStop(0, 'rgba(40,20,15,0)');
  grime.addColorStop(1, 'rgba(40,20,15,0.12)');
  g.fillStyle = grime;
  g.fillRect(0, yPx(0.8), W, yPx(0.42) - yPx(0.8));
  liveryTex = canvasTex(c, 8);
  return liveryTex;
}

/** Amber LED dot-matrix sign (route number large at left, two text lines). */
function ledSignTexture(route: string, top: string, bottom: string, cols = 192, rows = 30): THREE.CanvasTexture {
  const [sc, sg] = mkCanvas(cols, rows);
  sg.fillStyle = '#000';
  sg.fillRect(0, 0, cols, rows);
  sg.fillStyle = '#fff';
  sg.textBaseline = 'alphabetic';
  let x = 2;
  if (route) {
    sg.font = `bold ${Math.round(rows * 0.86)}px sans-serif`;
    sg.fillText(route, x, rows - 3);
    x += sg.measureText(route).width + 6;
  }
  const lineFont = `bold ${Math.round(rows * 0.42)}px sans-serif`;
  sg.font = lineFont;
  if (bottom) {
    sg.fillText(top, x, Math.round(rows * 0.43));
    sg.fillText(bottom, x, rows - 2);
  } else {
    sg.font = `bold ${Math.round(rows * 0.6)}px sans-serif`;
    sg.fillText(top, x, Math.round(rows * 0.78));
  }
  const px = sg.getImageData(0, 0, cols, rows).data;
  const pitch = 6;
  const [c, g] = mkCanvas(cols * pitch, rows * pitch);
  g.fillStyle = '#050505';
  g.fillRect(0, 0, c.width, c.height);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const lit = px[(j * cols + i) * 4] > 110;
      g.fillStyle = lit ? '#ffa41f' : '#1d1407';
      g.beginPath();
      g.arc((i + 0.5) * pitch, (j + 0.5) * pitch, pitch * (lit ? 0.42 : 0.34), 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTex(c, 4);
}

/** White decal art on transparent: TTC wordmark or fleet number. */
function decalTexture(text: string, w: number, h: number, italic: boolean): THREE.CanvasTexture {
  const [c, g] = mkCanvas(w, h);
  g.clearRect(0, 0, w, h);
  g.fillStyle = WHITE;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${italic ? 'italic ' : ''}900 ${Math.round(h * 0.82)}px sans-serif`;
  g.fillText(text, w / 2, h / 2 + h * 0.04);
  const t = canvasTex(c, 8);
  return t;
}

/* ------------------------------------------------------------------ */
/* materials (shared by every Flexity instance)                        */
/* ------------------------------------------------------------------ */

type MatKey =
  | 'paint'
  | 'glass'
  | 'trim'
  | 'matte'
  | 'roof'
  | 'metal'
  | 'interior'
  | 'ceiling'
  | 'head'
  | 'tail'
  | 'blue'
  | 'signFront'
  | 'signSide'
  | 'signRear'
  | 'doorLamp'
  | 'logo'
  | 'fleet';

interface SharedMats {
  paint: THREE.MeshPhysicalMaterial;
  glass: THREE.MeshPhysicalMaterial;
  trim: THREE.MeshStandardMaterial;
  matte: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  interior: THREE.MeshStandardMaterial;
  ceiling: THREE.MeshStandardMaterial;
  head: THREE.MeshStandardMaterial;
  blue: THREE.MeshStandardMaterial;
  logo: THREE.MeshPhysicalMaterial;
  fleet: THREE.MeshPhysicalMaterial;
  signs: Map<string, THREE.MeshStandardMaterial>;
}

/**
 * Street-canyon reflection occlusion. The scene's environment map is the
 * open sky, but a streetcar on Queen St is flanked by 3-6 storey street
 * walls: rays reflected near the horizon or downward hit brick and asphalt,
 * not bright sky. Without this the glossy body and glass turn white at
 * grazing angles (a side view from the next lane). Scales the IBL specular
 * (and clearcoat) by the world-space elevation of the reflected ray.
 */
function canyonReflections<T extends THREE.MeshStandardMaterial>(mat: T, floor = 0.32): T {
  const prev = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (sh, r): void => {
    prev(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  {
    // view-space reflection -> world elevation (transpose of the view rotation)
    float reflY = ( vec4( reflect( -geometryViewDir, geometryNormal ), 0.0 ) * viewMatrix ).y;
    // above the street walls: sky; near the horizon: facades; downward: asphalt (~0.1)
    float canyon = reflY >= 0.0
      ? mix( ${floor.toFixed(3)}, 1.0, smoothstep( 0.0, 0.55, reflY ) )
      : mix( ${floor.toFixed(3)}, 0.1, smoothstep( 0.0, -0.2, reflY ) );
    radiance *= canyon;
    #ifdef USE_CLEARCOAT
      clearcoatRadiance *= canyon;
    #endif
  }
#endif`,
    );
  };
  mat.customProgramCacheKey = (): string => `flexity-canyon-${floor}`;
  return mat;
}

let shared: SharedMats | null = null;
const interiorGlow = { value: 0.12 };
let nightF = 0;
const instances = new Set<FlexityVisual>();

function sharedMats(): SharedMats {
  if (shared) return shared;
  const interior = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
  // cabin lighting: ceiling LED lines light the upper cabin and up-facing
  // surfaces (seat cushions, floor) more than the lower walls
  interior.onBeforeCompile = (sh): void => {
    sh.uniforms.uGlow = interiorGlow;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying float vCabinShade;\nvoid main() {')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vCabinShade = mix(0.42, 1.0, smoothstep(0.3, 2.9, position.y)) * (1.0 + 0.32 * normal.y);',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uGlow;\nvarying float vCabinShade;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uGlow * vCabinShade;');
  };
  const decal = (map: THREE.Texture): THREE.MeshPhysicalMaterial =>
    canyonReflections(new THREE.MeshPhysicalMaterial({
      map,
      transparent: true,
      alphaTest: 0.35,
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.07,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      depthWrite: false,
    }));
  shared = {
    paint: canyonReflections(
      new THREE.MeshPhysicalMaterial({
        map: liveryTexture(),
        roughness: 0.34,
        metalness: 0,
        // the gloss lives in the clearcoat; the pigment layer's own specular is weak
        specularIntensity: 0.5,
        clearcoat: 0.7,
        clearcoatRoughness: 0.1,
        envMapIntensity: 0.5,
      }),
    ),
    glass: canyonReflections(
      new THREE.MeshPhysicalMaterial({
        color: 0x0b0e11,
        roughness: 0.035,
        metalness: 0,
        transparent: true,
        opacity: 0.84,
        envMapIntensity: 1.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      // sunlit facades across the street still show in the near-upright windshield
      0.45,
    ),
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05 }),
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 }),
    roof: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.12 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.85 }),
    interior,
    ceiling: new THREE.MeshStandardMaterial({ color: 0xe9eef2, roughness: 0.4, emissive: new THREE.Color(0xf2f6ff), emissiveIntensity: 0.5 }),
    head: new THREE.MeshStandardMaterial({ color: 0xdfe6ec, roughness: 0.2, emissive: new THREE.Color(0xeaf2ff), emissiveIntensity: 1.2 }),
    blue: new THREE.MeshStandardMaterial({ color: 0x1b3d8f, roughness: 0.25, emissive: new THREE.Color(0x1e5bff), emissiveIntensity: 2.2 }),
    logo: decal(decalTexture('TTC', 256, 96, true)),
    fleet: decal(decalTexture('4417', 256, 80, false)),
    signs: new Map(),
  };
  return shared;
}

function sharedMat(m: SharedMats, key: MatKey): THREE.Material {
  switch (key) {
    case 'paint':
      return m.paint;
    case 'glass':
      return m.glass;
    case 'trim':
      return m.trim;
    case 'matte':
      return m.matte;
    case 'roof':
      return m.roof;
    case 'metal':
      return m.metal;
    case 'interior':
      return m.interior;
    case 'ceiling':
      return m.ceiling;
    case 'head':
      return m.head;
    case 'blue':
      return m.blue;
    case 'logo':
      return m.logo;
    case 'fleet':
      return m.fleet;
    default:
      return m.trim;
  }
}

function signMat(route: string, top: string, bottom: string): THREE.MeshStandardMaterial {
  const s = sharedMats();
  const key = `${route}|${top}|${bottom}`;
  let m = s.signs.get(key);
  if (!m) {
    const t = ledSignTexture(route, top, bottom, bottom ? 192 : 64, bottom ? 30 : 22);
    m = new THREE.MeshStandardMaterial({ color: 0x050505, map: t, emissiveMap: t, emissive: new THREE.Color(0xffffff), emissiveIntensity: 2.4, roughness: 0.5 });
    s.signs.set(key, m);
  }
  return m;
}

/**
 * Night factor 0..1 for every Flexity (interior LED lighting, lamp
 * intensities). Called by the overhead system's night hook; safe to call
 * from anywhere.
 */
export function setFlexityNight(f: number): void {
  nightF = f;
  const s = sharedMats();
  // cabin LEDs run day and night; after dark they dominate what the glass shows
  interiorGlow.value = 0.1 + f * 1.7;
  s.ceiling.emissiveIntensity = 0.6 + f * 1.6;
  // tinted glass reads far more transparent once the street is darker than the cabin
  s.glass.opacity = 0.84 - f * 0.24;
  s.glass.envMapIntensity = 1.2 - f * 0.5;
  s.head.emissiveIntensity = 1.2 + f * 2.6;
  s.blue.emissiveIntensity = 2.2 + f * 0.8;
  for (const m of s.signs.values()) m.emissiveIntensity = 2.4 - f * 0.9;
  for (const v of instances) v.refreshLamps();
}
onStreetcarNight(setFlexityNight);

/* ------------------------------------------------------------------ */
/* skinned geometry builder                                            */
/* ------------------------------------------------------------------ */

const _c = new THREE.Color();

/** Collects geometry per material with per-vertex colour + bone weights. */
class SkinBuilder {
  private lists = new Map<MatKey, THREE.BufferGeometry[]>();

  /** Add a geometry (car-frame coordinates after `m`) fully weighted to `bone`. */
  add(key: MatKey, geo: THREE.BufferGeometry, bone: number, color = 0xffffff, m?: THREE.Matrix4): void {
    this.addBlend(key, geo, bone, bone, () => 0, color, m);
  }

  /** Add with a per-vertex blend between two bones (weight of `b` from the position). */
  addBlend(key: MatKey, geo: THREE.BufferGeometry, a: number, b: number, wB: (p: THREE.Vector3) => number, color = 0xffffff, m?: THREE.Matrix4): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    _c.set(color);
    const col = new Float32Array(n * 3);
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      col[i * 3] = _c.r;
      col[i * 3 + 1] = _c.g;
      col[i * 3 + 2] = _c.b;
      p.fromBufferAttribute(pos, i);
      const w = a === b ? 0 : Math.min(1, Math.max(0, wB(p)));
      si[i * 4] = a;
      si[i * 4 + 1] = b;
      sw[i * 4] = 1 - w;
      sw[i * 4 + 1] = w;
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    let arr = this.lists.get(key);
    if (!arr) this.lists.set(key, (arr = []));
    arr.push(g);
  }

  /** Add raw triangles (position/normal/uv arrays) weighted to one bone. */
  addTris(key: MatKey, pos: number[], nor: number[], uv: number[], bone: number, color = 0xffffff): void {
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.add(key, g, bone, color);
  }

  build(): Map<MatKey, THREE.BufferGeometry> {
    const out = new Map<MatKey, THREE.BufferGeometry>();
    for (const [k, arr] of this.lists) {
      const m = mergeGeometries(arr, false);
      if (m) out.set(k, m);
    }
    return out;
  }
}

/** Triangle soup accumulator with outward-normal fix-up. */
class Tris {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  /** Quad a-b-c-d (any winding) with per-vertex normals; flipped to face along the normals. */
  quad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    na: THREE.Vector3,
    nb: THREE.Vector3,
    nc: THREE.Vector3,
    nd: THREE.Vector3,
    ua: [number, number],
    ub: [number, number],
    uc: [number, number],
    ud: [number, number],
  ): void {
    const e1 = new THREE.Vector3().subVectors(b, a);
    const e2 = new THREE.Vector3().subVectors(c, a);
    const fn = e1.cross(e2);
    const avg = new THREE.Vector3().add(na).add(nb).add(nc).add(nd);
    const flip = fn.dot(avg) < 0;
    const order: Array<[THREE.Vector3, THREE.Vector3, [number, number]]> = flip
      ? [
          [a, na, ua],
          [c, nc, uc],
          [b, nb, ub],
          [a, na, ua],
          [d, nd, ud],
          [c, nc, uc],
        ]
      : [
          [a, na, ua],
          [b, nb, ub],
          [c, nc, uc],
          [a, na, ua],
          [c, nc, uc],
          [d, nd, ud],
        ];
    for (const [p, n, u] of order) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(u[0], u[1]);
    }
  }
}

/* ------------------------------------------------------------------ */
/* body shell                                                          */
/* ------------------------------------------------------------------ */

/** Smoothed 2D outward normal of the profile at index i, for side sign s. */
function profileNormal(i: number, s: 1 | -1): THREE.Vector3 {
  const a = PROFILE[Math.max(0, i - 1)];
  const b = PROFILE[Math.min(PROFILE.length - 1, i + 1)];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const n = new THREE.Vector3(dy * s, -dx, 0);
  // the skirt bottom curls under: keep its normal mostly outward
  return n.normalize();
}

/**
 * Straight side surface of profile rows [i0, i1] between z0 and z1 on side s
 * (+1 left / -1 right). UVs hit the plain-side columns of the livery.
 */
function sideStrip(t: Tris, i0: number, i1: number, z0: number, z1: number, s: 1 | -1): void {
  const u = s > 0 ? 1 : 0;
  for (let i = i0; i < i1; i++) {
    const [xa, ya] = PROFILE[i];
    const [xb, yb] = PROFILE[i + 1];
    const na = profileNormal(i, s);
    const nb = profileNormal(i + 1, s);
    const uvA: [number, number] = [u, ya / LIV_H];
    const uvB: [number, number] = [u, yb / LIV_H];
    t.quad(
      new THREE.Vector3(xa * s, ya, z0),
      new THREE.Vector3(xa * s, ya, z1),
      new THREE.Vector3(xb * s, yb, z1),
      new THREE.Vector3(xb * s, yb, z0),
      na,
      na,
      nb,
      nb,
      uvA,
      uvA,
      uvB,
      uvB,
    );
  }
}

/** Roof crown strip (profile rows P_ROOF..end) across both sides. */
function roofStrip(t: Tris, z0: number, z1: number): void {
  for (const s of [1, -1] as const) sideStrip(t, P_ROOF, PROFILE.length - 1, z0, z1, s);
}

/** Closed loop of the outer body section (both sides + floor edge), anticlockwise from +z. */
function outerLoop(): Array<[number, number]> {
  const loop: Array<[number, number]> = [];
  for (let i = 0; i < PROFILE.length; i++) loop.push([-PROFILE[i][0], PROFILE[i][1]]);
  for (let i = PROFILE.length - 2; i >= 0; i--) loop.push([PROFILE[i][0], PROFILE[i][1]]);
  return loop;
}

/** Gangway portal through the articulation: rounded rectangle, floor to ceiling. */
const PORTAL_HW = 1.06;
const PORTAL_Y0 = 0.35;
const PORTAL_Y1 = 2.88;
function portalLoop(): Array<[number, number]> {
  const loop: Array<[number, number]> = [];
  const r = 0.32;
  // right wall bottom → top-right arc → top-left arc → left wall → floor
  loop.push([-PORTAL_HW, PORTAL_Y0]);
  for (let k = 0; k <= 6; k++) {
    const a = Math.PI - (k / 6) * (Math.PI / 2);
    loop.push([-PORTAL_HW + r + Math.cos(a) * r, PORTAL_Y1 - r + Math.sin(a) * r]);
  }
  for (let k = 0; k <= 6; k++) {
    const a = Math.PI / 2 - (k / 6) * (Math.PI / 2);
    loop.push([PORTAL_HW - r + Math.cos(a) * r, PORTAL_Y1 - r + Math.sin(a) * r]);
  }
  loop.push([PORTAL_HW, PORTAL_Y0]);
  return loop;
}

/** Point where the ray from (cx, cy) at angle a leaves the closed loop. */
function rayLoop(loop: Array<[number, number]>, cx: number, cy: number, a: number): [number, number] {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    const ex = x1 - x0;
    const ey = y1 - y0;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((x0 - cx) * ey - (y0 - cy) * ex) / den;
    const u = ((x0 - cx) * dy - (y0 - cy) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return [cx + dx * best, cy + dy * best];
}

const RING_N = 48;
const RING_CY = 1.62;

/**
 * Section end wall at z with the gangway portal cut out: the outward face
 * (into the bellows, dark) and the cabin face (light lining) as separate
 * triangle sets. `dir` +1 = the face looks toward +z.
 */
function portalRing(outer: Tris, inner: Tris, z: number, dir: 1 | -1): void {
  const lo = outerLoop();
  const lp = portalLoop();
  for (let k = 0; k < RING_N; k++) {
    const a0 = (k / RING_N) * Math.PI * 2;
    const a1 = ((k + 1) / RING_N) * Math.PI * 2;
    const o0 = rayLoop(lo, 0, RING_CY, a0);
    const o1 = rayLoop(lo, 0, RING_CY, a1);
    const p0 = rayLoop(lp, 0, RING_CY, a0);
    const p1 = rayLoop(lp, 0, RING_CY, a1);
    for (const [t, zz, d, k] of [
      [outer, z, dir, 1.0],
      [inner, z - dir * 0.012, -dir, 0.985],
    ] as Array<[Tris, number, number, number]>) {
      const n = new THREE.Vector3(0, 0, d);
      t.quad(
        new THREE.Vector3(o0[0] * k, RING_CY + (o0[1] - RING_CY) * k, zz),
        new THREE.Vector3(o1[0] * k, RING_CY + (o1[1] - RING_CY) * k, zz),
        new THREE.Vector3(p1[0], p1[1], zz),
        new THREE.Vector3(p0[0], p0[1], zz),
        n,
        n,
        n,
        n,
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      );
    }
  }
}

/* ---------------- front / rear caps ---------------- */

interface CapSpec {
  front: boolean;
  /** z where the cap meets the straight sides. */
  zBase: number;
  /** Extreme z at the centreline as a function of height. */
  zTip: (y: number) => number;
  /** Plan depth of the rounded corner region (m). */
  depth: (y: number) => number;
  /** Superellipse exponent (higher = squarer corners). */
  exp: (y: number) => number;
  /** Row heights: [side y, centre y] pairs. */
  rows: Array<[number, number]>;
}

/** 0 on the sides, 1 across the front face (for the row height blend). */
const frontness = (phi: number): number => 1 - smooth(0.45, 1.25, phi);

/** Plan point of the cap at height y, superellipse angle phi (0 = centre, π/2 = side), left half. */
function capPlan(spec: CapSpec, y: number, phi: number): THREE.Vector2 {
  const w = halfWidthAt(y);
  const d = spec.depth(y);
  const n = spec.exp(y);
  const sgn = spec.front ? 1 : -1;
  const zc = spec.zTip(y) - sgn * d;
  const sx = Math.pow(Math.max(0, Math.sin(phi)), 2 / n);
  const cz = Math.pow(Math.max(0, Math.cos(phi)), 2 / n);
  return new THREE.Vector2(w * sx, zc + sgn * d * cz);
}

interface CapGrid {
  /** [row][col] vertices of the LEFT half (col 0 = centreline, last = zBase). */
  p: THREE.Vector3[][];
  n: THREE.Vector3[][];
  /** Signed arc length from the centreline per vertex (left half ≥ 0). */
  arc: number[][];
  /** Superellipse angle per column (side columns = π/2). */
  phi: number[];
}

const PHI_STEPS = [0, 0.12, 0.24, 0.36, 0.46, 0.56, 0.66, 0.76, 0.86, 0.95, 1.04, 1.12, 1.2, 1.3, 1.4, 1.5, Math.PI / 2];

function capGrid(spec: CapSpec, phis = PHI_STEPS): CapGrid {
  const sideCols = 2;
  const p: THREE.Vector3[][] = [];
  for (let r = 0; r < spec.rows.length; r++) {
    const row: THREE.Vector3[] = [];
    for (const phi of phis) {
      const f = frontness(phi);
      const y = spec.rows[r][0] + (spec.rows[r][1] - spec.rows[r][0]) * f;
      const q = capPlan(spec, y, phi);
      row.push(new THREE.Vector3(q.x, y, q.y));
    }
    // side columns from the superellipse end back to zBase
    const yS = spec.rows[r][0];
    const last = row[row.length - 1];
    for (let k = 1; k <= sideCols; k++) {
      const z = last.z + ((spec.zBase - last.z) * k) / sideCols;
      row.push(new THREE.Vector3(halfWidthAt(yS), yS, z));
    }
    p.push(row);
  }
  const R = p.length;
  const C = p[0].length;
  const n: THREE.Vector3[][] = [];
  for (let r = 0; r < R; r++) {
    const row: THREE.Vector3[] = [];
    for (let k = 0; k < C; k++) {
      const du = new THREE.Vector3().subVectors(p[r][Math.min(C - 1, k + 1)], p[r][Math.max(0, k - 1)]);
      const dv = new THREE.Vector3().subVectors(p[Math.min(R - 1, r + 1)][k], p[Math.max(0, r - 1)][k]);
      const nn = new THREE.Vector3().crossVectors(du, dv);
      // outward for the front-left quadrant is +z/+x; rear flips
      if (!spec.front) nn.negate();
      if (nn.lengthSq() < 1e-12) nn.set(0, 1, 0);
      row.push(nn.normalize());
    }
    // centreline normals have no x component (mirror symmetry)
    row[0].x = 0;
    row[0].normalize();
    n.push(row);
  }
  const arc: number[][] = [];
  for (let r = 0; r < R; r++) {
    const a: number[] = [0];
    for (let k = 1; k < C; k++) a.push(a[k - 1] + p[r][k].distanceTo(p[r][k - 1]));
    arc.push(a);
  }
  return { p, n, arc, phi: [...phis, Math.PI / 2, Math.PI / 2] };
}

/** Emit both halves of a cap grid; `assign(r, k)` picks the material per quad (null = skip). */
function emitCap(grid: CapGrid, assign: (r: number, k: number) => MatKey | null, uvMode: 'front' | 'side', out: Map<MatKey, Tris>): void {
  const R = grid.p.length;
  const C = grid.p[0].length;
  const uvOf = (r: number, k: number, s: 1 | -1): [number, number] => {
    const y = grid.p[r][k].y;
    if (uvMode === 'side') return [s > 0 ? 1 : 0, y / LIV_H];
    return [0.5 + (s * grid.arc[r][k]) / (2 * LIV_U), y / LIV_H];
  };
  for (const s of [1, -1] as const) {
    const P = (r: number, k: number): THREE.Vector3 => {
      const v = grid.p[r][k];
      return new THREE.Vector3(v.x * s, v.y, v.z);
    };
    const N = (r: number, k: number): THREE.Vector3 => {
      const v = grid.n[r][k];
      return new THREE.Vector3(v.x * s, v.y, v.z);
    };
    for (let r = 0; r < R - 1; r++) {
      for (let k = 0; k < C - 1; k++) {
        const key = assign(r, k);
        if (!key) continue;
        let t = out.get(key);
        if (!t) out.set(key, (t = new Tris()));
        t.quad(P(r, k), P(r, k + 1), P(r + 1, k + 1), P(r + 1, k), N(r, k), N(r, k + 1), N(r + 1, k + 1), N(r + 1, k), uvOf(r, k, s), uvOf(r, k + 1, s), uvOf(r + 1, k + 1, s), uvOf(r + 1, k, s));
      }
    }
  }
}

/** Point + outward normal on a cap grid at (signed arc, y), interpolated; for lamps and signs. */
function capSurface(grid: CapGrid, arc: number, y: number): { p: THREE.Vector3; n: THREE.Vector3 } {
  const s = arc < 0 ? -1 : 1;
  const a = Math.abs(arc);
  // find bracketing rows by mean y
  const R = grid.p.length;
  let r = 0;
  const sampleRow = (rr: number): { p: THREE.Vector3; n: THREE.Vector3 } => {
    const arcs = grid.arc[rr];
    let k = 0;
    while (k < arcs.length - 2 && arcs[k + 1] < a) k++;
    const t = Math.min(1, Math.max(0, (a - arcs[k]) / Math.max(1e-6, arcs[k + 1] - arcs[k])));
    const p = new THREE.Vector3().lerpVectors(grid.p[rr][k], grid.p[rr][k + 1], t);
    const n = new THREE.Vector3().lerpVectors(grid.n[rr][k], grid.n[rr][k + 1], t).normalize();
    return { p, n };
  };
  let lo = sampleRow(0);
  for (r = 0; r < R - 1; r++) {
    const hi = sampleRow(r + 1);
    if (hi.p.y >= y) {
      const t = Math.min(1, Math.max(0, (y - lo.p.y) / Math.max(1e-6, hi.p.y - lo.p.y)));
      const p = new THREE.Vector3().lerpVectors(lo.p, hi.p, t);
      const n = new THREE.Vector3().lerpVectors(lo.n, hi.n, t).normalize();
      p.x *= s;
      n.x *= s;
      return { p, n };
    }
    lo = hi;
  }
  lo.p.x *= s;
  lo.n.x *= s;
  return lo;
}

/** Front cap: near-upright, slightly raked face, big wrap windshield, red cap above. */
const FRONT_CAP: CapSpec = {
  front: true,
  zBase: Z_CAP_FRONT,
  zTip: (y) =>
    HL -
    lut(
      [
        [0.2, 0.0],
        [0.5, 0.0],
        [0.8, 0.025],
        [1.08, 0.06],
        [2.92, 0.37],
        [3.08, 0.46],
        [3.22, 0.56],
        [3.32, 0.67],
        [3.38, 0.8],
        [3.42, 0.98],
        [3.43, 1.15],
      ],
      y,
    ),
  depth: (y) => lut([[0.2, 0.62], [1.1, 0.62], [2.9, 0.56], [3.43, 0.36]], y),
  exp: (y) => lut([[0.2, 3.3], [1.0, 3.5], [2.9, 3.4], [3.43, 2.6]], y),
  rows: [
    [0.2, 0.22],
    [0.26, 0.28],
    [0.36, 0.38],
    [0.5, 0.5],
    [0.8, 0.8],
    [1.02, 1.08], // 5 band bottom
    [1.05, 1.11], // 6 glass bottom
    [1.6, 1.7],
    [2.1, 2.3],
    [2.57, 2.89], // 9 glass top
    [2.6, 2.92], // 10 band top
    [2.85, 3.03],
    [3.05, 3.14],
    [3.2, 3.24],
    [3.3, 3.32],
    [3.36, 3.37],
    [3.395, 3.398], // 16 roof edge
    [3.42, 3.42],
    [3.43, 3.43],
  ],
};

/** Rear cap: flat upright back with rounded corners, the band and stripes wrap straight around. */
const REAR_CAP: CapSpec = {
  front: false,
  zBase: Z_CAP_REAR,
  zTip: (y) =>
    -HL +
    lut(
      [
        [0.2, 0.02],
        [0.5, 0.0],
        [2.6, 0.03],
        [2.85, 0.06],
        [3.05, 0.1],
        [3.2, 0.16],
        [3.3, 0.24],
        [3.36, 0.32],
        [3.395, 0.42],
        [3.42, 0.56],
        [3.43, 0.66],
      ],
      y,
    ),
  depth: (y) => lut([[0.2, 0.6], [3.0, 0.58], [3.43, 0.36]], y),
  exp: (y) => lut([[0.2, 2.9], [3.0, 2.9], [3.43, 2.4]], y),
  rows: PROFILE.map(([, y]) => [y, y] as [number, number]),
};

/* ------------------------------------------------------------------ */
/* the visual                                                          */
/* ------------------------------------------------------------------ */

export interface TrackPose {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** Fills `out` with the track centreline pose `offset` metres ahead of the car centre (negative = behind). */
export type TrackSampler = (offset: number, out: TrackPose) => void;

export interface FlexityState {
  doorsOpen: boolean;
  braking: boolean;
}

export interface FlexityOptions {
  fleetNumber?: number;
  /** Destination sign lines, e.g. { route: '501', top: 'QUEEN', bottom: 'TO NEVILLE PARK' }. */
  sign?: { route: string; top: string; bottom: string };
}

interface BuiltRig {
  geos: Map<MatKey, THREE.BufferGeometry>;
  boneBind: Array<{ parent: number; pos: THREE.Vector3 }>;
}

let rigCache: BuiltRig | null = null;

/** Bone indices. */
const B_SEC = [0, 1, 2, 3, 4];
const B_LEAF0 = 5; // 8 leaves: door d, leaf l (0 = front leaf, 1 = rear) → 5 + d*2 + l
const B_PANTO_LOWER = 13;
const B_PANTO_UPPER = 14;
const B_PANTO_HEAD = 15;

/** Solve the pantograph knee for a head pivot at (zh, yh) in the S3 bone frame. */
function pantoSolve(yh: number, zh = 0): { a1: number; a2: number; knee: THREE.Vector2; head: THREE.Vector2 } {
  const h = PANTO_HINGE;
  const dz = zh - h.x;
  const dy = yh - h.y;
  const D = Math.min(PANTO_L1 + PANTO_L2 - 1e-3, Math.hypot(dz, dy));
  const alpha = Math.atan2(dy, dz);
  const beta = Math.acos(Math.min(1, Math.max(-1, (PANTO_L1 * PANTO_L1 + D * D - PANTO_L2 * PANTO_L2) / (2 * PANTO_L1 * D))));
  const a1 = alpha + beta; // lower arm angle from +z (knee toward the rear)
  const knee = new THREE.Vector2(h.x + PANTO_L1 * Math.cos(a1), h.y + PANTO_L1 * Math.sin(a1));
  const a2 = Math.atan2(yh - knee.y, zh - knee.x);
  return { a1, a2, knee, head: new THREE.Vector2(zh, yh) };
}

const PANTO_BIND = pantoSolve(WIRE_HEIGHT - PANTO_HEAD_DROP);

function buildRig(): BuiltRig {
  if (rigCache) return rigCache;
  const sb = new SkinBuilder();
  const tris = new Map<MatKey, Tris>();
  const T = (k: MatKey): Tris => {
    let t = tris.get(k);
    if (!t) tris.set(k, (t = new Tris()));
    return t;
  };
  const M = new THREE.Matrix4();
  const box = (key: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, bone: number, color = 0xffffff, ry = 0, rx = 0, rz = 0): void => {
    M.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
    sb.add(key, new THREE.BoxGeometry(w, h, d), bone, color, M);
  };
  const rbox = (key: MatKey, w: number, h: number, d: number, r: number, x: number, y: number, z: number, bone: number, color: number): void => {
    M.makeTranslation(x, y, z);
    sb.add(key, new RoundedBoxGeometry(w, h, d, 2, r), bone, color, M);
  };
  const cyl = (key: MatKey, r0: number, r1: number, h: number, seg: number, x: number, y: number, z: number, bone: number, color: number, rx = 0, rz = 0): void => {
    M.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(1, 1, 1));
    sb.add(key, new THREE.CylinderGeometry(r1, r0, h, seg), bone, color, M);
  };
  /** Tube between two car-frame points. */
  const rod = (key: MatKey, a: THREE.Vector3, b: THREE.Vector3, r: number, bone: number, color: number, seg = 8): void => {
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    M.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    sb.add(key, g, bone, color, M);
  };
  /** Flat quad facing `n` centred at c with half extents (along `u`, along up-ish `v`). */
  const panel = (key: MatKey, c: THREE.Vector3, n: THREE.Vector3, hw: number, hh: number, bone: number, color = 0xffffff, up = new THREE.Vector3(0, 1, 0)): void => {
    const u = new THREE.Vector3().crossVectors(up, n).normalize();
    const v = new THREE.Vector3().crossVectors(n, u).normalize();
    const pts = [
      c.clone().addScaledVector(u, -hw).addScaledVector(v, -hh),
      c.clone().addScaledVector(u, hw).addScaledVector(v, -hh),
      c.clone().addScaledVector(u, hw).addScaledVector(v, hh),
      c.clone().addScaledVector(u, -hw).addScaledVector(v, hh),
    ];
    const t = new Tris();
    t.quad(pts[0], pts[1], pts[2], pts[3], n, n, n, n, [0, 0], [1, 0], [1, 1], [0, 1]);
    sb.addTris(key, t.pos, t.nor, t.uv, bone, color);
  };

  const C_BLACK = 0x111315;
  const C_RUBBER = 0x141414;
  const C_EQUIP = 0xb3b7ba;
  const C_ROOFDECK = 0x8d9195;

  /* ---------------- sides, roofs and section ends ---------------- */
  for (let si = 0; si < 5; si++) {
    const bone = B_SEC[si];
    const zF = si === 0 ? Z_CAP_FRONT : SEC_FRONT[si];
    const zR = si === 4 ? Z_CAP_REAR : SEC_REAR[si];
    // door cut-outs on the right side
    const cuts = DOORS.filter((d) => d.sec === si).map((d) => [d.z - DOOR_HALF - DOOR_JAMB, d.z + DOOR_HALF + DOOR_JAMB] as [number, number]);
    const solid: Array<[number, number]> = [];
    let cur = zF;
    for (const [c0, c1] of cuts.sort((a, b) => b[1] - a[1])) {
      if (cur > c1) solid.push([cur, c1]);
      cur = c0;
    }
    if (cur > zR) solid.push([cur, zR]);

    for (const s of [1, -1] as const) {
      const spans = s > 0 ? [[zF, zR] as [number, number]] : solid;
      for (const [z0, z1] of spans) {
        sideStrip(T('paint'), 0, P_BAND0, z0, z1, s);
        sideStrip(T('trim'), P_BAND0, P_GLASS0, z0, z1, s);
        sideStrip(T('trim'), P_GLASS1, P_BAND1, z0, z1, s);
        sideStrip(T('paint'), P_BAND1, P_ROOF, z0, z1, s);
        // window panes between pillars
        const span = z0 - z1;
        const nPanes = Math.max(1, Math.round(span / 1.45));
        const pillar = 0.085;
        const endPillar = 0.06;
        const avail = span - 2 * endPillar - (nPanes - 1) * pillar;
        const pane = avail / nPanes;
        let z = z0;
        sideStrip(T('trim'), P_GLASS0, P_GLASS1, z, z - endPillar, s);
        z -= endPillar;
        for (let k = 0; k < nPanes; k++) {
          sideStrip(T('glass'), P_GLASS0, P_GLASS1, z, z - pane, s);
          z -= pane;
          const pw = k === nPanes - 1 ? endPillar : pillar;
          sideStrip(T('trim'), P_GLASS0, P_GLASS1, z, z - pw, s);
          z -= pw;
        }
      }
    }
    // red roof band continues over each doorway
    for (const [c0, c1] of cuts) sideStrip(T('paint'), P_BAND1, P_ROOF, c1, c0, -1);
    // door portals: threshold, jambs, header (right side)
    for (const d of DOORS.filter((dd) => dd.sec === si)) {
      const z0 = d.z + DOOR_HALF + DOOR_JAMB;
      const z1 = d.z - DOOR_HALF - DOOR_JAMB;
      const xr = -1.268;
      const n = new THREE.Vector3(-1, 0, 0);
      const t = T('trim');
      const q = (ya: number, yb: number, za: number, zb: number, x = xr): void =>
        t.quad(new THREE.Vector3(x, ya, za), new THREE.Vector3(x, ya, zb), new THREE.Vector3(x, yb, zb), new THREE.Vector3(x, yb, za), n, n, n, n, [0, 0], [0, 0], [0, 0], [0, 0]);
      q(0.2, DOOR_Y0, z0, z1);
      q(DOOR_Y1, 2.6, z0, z1, -1.246);
      q(DOOR_Y0, DOOR_Y1, z0, d.z + DOOR_HALF);
      q(DOOR_Y0, DOOR_Y1, d.z - DOOR_HALF, z1);
      // reveals (wall thickness) visible when the leaves slide away
      const nz = new THREE.Vector3(0, 0, -1);
      const nz2 = new THREE.Vector3(0, 0, 1);
      const xi = -1.17;
      t.quad(new THREE.Vector3(xr, DOOR_Y0, d.z + DOOR_HALF), new THREE.Vector3(xi, DOOR_Y0, d.z + DOOR_HALF), new THREE.Vector3(xi, DOOR_Y1, d.z + DOOR_HALF), new THREE.Vector3(xr, DOOR_Y1, d.z + DOOR_HALF), nz, nz, nz, nz, [0, 0], [0, 0], [0, 0], [0, 0]);
      t.quad(new THREE.Vector3(xr, DOOR_Y0, d.z - DOOR_HALF), new THREE.Vector3(xi, DOOR_Y0, d.z - DOOR_HALF), new THREE.Vector3(xi, DOOR_Y1, d.z - DOOR_HALF), new THREE.Vector3(xr, DOOR_Y1, d.z - DOOR_HALF), nz2, nz2, nz2, nz2, [0, 0], [0, 0], [0, 0], [0, 0]);
      const ny = new THREE.Vector3(0, -1, 0);
      t.quad(new THREE.Vector3(xr, DOOR_Y1, d.z + DOOR_HALF), new THREE.Vector3(xr, DOOR_Y1, d.z - DOOR_HALF), new THREE.Vector3(xi, DOOR_Y1, d.z - DOOR_HALF), new THREE.Vector3(xi, DOOR_Y1, d.z + DOOR_HALF), ny, ny, ny, ny, [0, 0], [0, 0], [0, 0], [0, 0]);
    }
    roofStrip(T('roof'), zF, zR);
    // section end walls around the open gangway (the cabin is continuous)
    const lining = new Tris();
    if (si > 0) portalRing(T('matte'), lining, SEC_FRONT[si], 1);
    if (si < 4) portalRing(T('matte'), lining, SEC_REAR[si], -1);
    sb.addTris('interior', lining.pos, lining.nor, lining.uv, bone, 0x92979c);
    // underbody
    {
      const t = T('matte');
      const n = new THREE.Vector3(0, -1, 0);
      const zf = si === 0 ? HL - 0.15 : SEC_FRONT[si];
      const zr = si === 4 ? -HL + 0.15 : SEC_REAR[si];
      t.quad(new THREE.Vector3(1.17, 0.2, zf), new THREE.Vector3(-1.17, 0.2, zf), new THREE.Vector3(-1.17, 0.2, zr), new THREE.Vector3(1.17, 0.2, zr), n, n, n, n, [0, 0], [0, 0], [0, 0], [0, 0]);
    }
    // colours for vertex-coloured materials are applied per flush
    for (const [k, t] of tris) {
      const color = k === 'trim' ? C_BLACK : k === 'matte' ? C_RUBBER : k === 'roof' ? C_ROOFDECK : 0xffffff;
      sb.addTris(k, t.pos, t.nor, t.uv, bone, color);
    }
    tris.clear();
  }

  /* ---------------- front cap (S1) ---------------- */
  const fg = capGrid(FRONT_CAP);
  {
    const pillar0 = PHI_STEPS.indexOf(1.2);
    const pillar1 = PHI_STEPS.indexOf(1.3);
    emitCap(
      fg,
      (r, k) => {
        if (r < P_BAND0) return 'paint';
        if (r < P_GLASS0 || (r >= P_GLASS1 && r < P_BAND1)) return 'trim';
        if (r < P_GLASS1) return k >= pillar0 && k < pillar1 ? 'trim' : 'glass';
        if (r < P_ROOF) return 'paint';
        return 'roof';
      },
      'front',
      tris,
    );
    for (const [k, t] of tris) sb.addTris(k, t.pos, t.nor, t.uv, B_SEC[0], k === 'trim' ? C_BLACK : k === 'roof' ? C_ROOFDECK : 0xffffff);
    tris.clear();
  }
  /* ---------------- rear cap (S5) ---------------- */
  const rg = capGrid(REAR_CAP);
  {
    const pillar0 = PHI_STEPS.indexOf(1.04);
    const pillar1 = PHI_STEPS.indexOf(1.12);
    emitCap(
      rg,
      (r, k) => {
        if (r < P_BAND0) return 'paint';
        if (r < P_GLASS0 || (r >= P_GLASS1 && r < P_BAND1)) return 'trim';
        if (r < P_GLASS1) return k >= pillar0 && k < pillar1 ? 'trim' : 'glass';
        if (r < P_ROOF) return 'paint';
        return 'roof';
      },
      'side',
      tris,
    );
    for (const [k, t] of tris) sb.addTris(k, t.pos, t.nor, t.uv, B_SEC[4], k === 'trim' ? C_BLACK : k === 'roof' ? C_ROOFDECK : 0xffffff);
    tris.clear();
  }

  /* ---------------- front details ---------------- */
  {
    const b = B_SEC[0];
    // destination sign band: black backing behind the upper windshield + curved LED face
    const inset = (arc: number, y: number, d: number): THREE.Vector3 => {
      const s = capSurface(fg, arc, y);
      return s.p.addScaledVector(s.n, -d);
    };
    const signStrip = (key: MatKey, a0: number, a1: number, y0: number, y1: number, d: number, steps: number, uvRange: boolean): void => {
      const t = new Tris();
      for (let i = 0; i < steps; i++) {
        const ta = a0 + ((a1 - a0) * i) / steps;
        const tb = a0 + ((a1 - a0) * (i + 1)) / steps;
        const pa0 = inset(ta, y0, d);
        const pb0 = inset(tb, y0, d);
        const pb1 = inset(tb, y1, d);
        const pa1 = inset(ta, y1, d);
        const na = capSurface(fg, ta, (y0 + y1) / 2).n;
        const nb = capSurface(fg, tb, (y0 + y1) / 2).n;
        const ua = uvRange ? (ta - a0) / (a1 - a0) : 0;
        const ub = uvRange ? (tb - a0) / (a1 - a0) : 0;
        t.quad(pa0, pb0, pb1, pa1, na, nb, nb, na, [ua, 0], [ub, 0], [ub, 1], [ua, 1]);
      }
      sb.addTris(key, t.pos, t.nor, t.uv, b, key === 'trim' ? C_BLACK : 0xffffff);
    };
    signStrip('trim', -1.55, 1.55, 2.5, 2.97, 0.05, 24, false);
    signStrip('signFront', -0.86, 0.86, 2.62, 2.875, 0.028, 16, true);
    // driver's run-number box (small amber) low in the windshield, curb side
    // headlamp clusters at the lower corners: black housing + two LED modules each
    for (const s of [1, -1] as const) {
      const c = capSurface(fg, s * 0.7, 0.62);
      const n = c.n.clone();
      n.y = 0;
      n.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      M.compose(c.p.clone().addScaledVector(n, 0.005), q, new THREE.Vector3(1, 1, 1));
      sb.add('trim', new RoundedBoxGeometry(0.34, 0.15, 0.06, 2, 0.02), b, 0x0d0e10, M);
      for (const off of [-0.075, 0.075]) {
        const p = c.p.clone().addScaledVector(n, 0.037);
        const u = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
        p.addScaledVector(u, off);
        panel('head', p, n, 0.058, 0.04, b);
      }
      // amber turn signal strip under each lamp
      const pt = capSurface(fg, s * 0.7, 0.515);
      const nt = pt.n.clone();
      nt.y = 0;
      nt.normalize();
      panel('trim', pt.p.clone().addScaledVector(nt, 0.012), nt, 0.1, 0.014, b, 0x7a4a0e);
      // blue accessibility lamps high on the red cap above the windshield corners
      const bl = capSurface(fg, s * 0.98, 3.06);
      const qb = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), bl.n);
      M.compose(bl.p.clone().addScaledVector(bl.n, 0.008), qb, new THREE.Vector3(1, 1, 1));
      sb.add('blue', new THREE.CylinderGeometry(0.038, 0.04, 0.03, 12), b, 0xffffff, M);
      // mirror: short black arm from the cab corner + housing
      const mBase = new THREE.Vector3(1.2 * s, 2.36, 14.3);
      const mTip = new THREE.Vector3(1.52 * s, 2.34, 14.4);
      rod('trim', mBase, mTip, 0.022, b, 0x121315);
      rbox('trim', 0.28, 0.4, 0.12, 0.035, 1.64 * s, 2.24, 14.42, b, 0x121315);
      box('metal', 0.24, 0.34, 0.006, 1.64 * s, 2.24, 14.357, b, 0xb8c0c8);
    }
    // single wiper parked at the bottom of the windshield
    {
      const a = capSurface(fg, -0.55, 1.2);
      const c = capSurface(fg, 0.35, 1.25);
      const pa = a.p.addScaledVector(a.n, 0.02);
      const pc = c.p.addScaledVector(c.n, 0.02);
      rod('trim', pa, pc, 0.012, b, 0x0c0c0d, 6);
      const pivot = capSurface(fg, -0.62, 1.15);
      cyl('trim', 0.03, 0.03, 0.05, 8, pivot.p.x, pivot.p.y, pivot.p.z + 0.01, b, 0x0c0c0d, Math.PI / 2);
    }
    // fleet number decal centred below the windshield
    {
      const c = capSurface(fg, 0, 0.98);
      panel('fleet', c.p.clone().addScaledVector(c.n, 0.003), c.n, 0.16, 0.05, b);
    }
    // cab interior visible through the windshield: console, seat, back
    // partition. The cab is kept dark (operators run it unlit at night so
    // the windshield doesn't mirror the cabin); a glazed opening in the
    // partition, curb side, shows the lit passenger area behind.
    rbox('interior', 2.1, 0.32, 0.55, 0.06, 0, 0.98, 14.45, b, 0x15171a);
    rbox('interior', 0.55, 0.12, 0.5, 0.04, 0.35, 0.8, 13.85, b, 0x1a1d24);
    rbox('interior', 0.55, 0.65, 0.12, 0.04, 0.35, 1.2, 13.6, b, 0x1a1d24);
    box('interior', 2.36, 0.9, 0.05, 0, 0.85, 13.3, b, 0x1b1d20); // partition below the opening
    box('interior', 1.36, 1.3, 0.05, 0.5, 1.95, 13.3, b, 0x1b1d20); // operator's side, full height
    box('interior', 0.18, 1.3, 0.05, -1.09, 1.95, 13.3, b, 0x1b1d20); // curb-side jamb
    box('interior', 0.82, 0.3, 0.05, -0.59, 2.45, 13.3, b, 0x1b1d20); // header over the opening
    box('interior', 2.36, 0.03, 0.4, 0, 0.36, 13.85, b, 0x1d1f22);
  }

  /* ---------------- rear details ---------------- */
  {
    const b = B_SEC[4];
    for (const s of [1, -1] as const) {
      const c = capSurface(rg, s * 0.78, 0.66);
      const n = c.n.clone();
      n.y = 0;
      n.normalize();
      const qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      M.compose(c.p.clone().addScaledVector(n, 0.004), qq, new THREE.Vector3(1, 1, 1));
      sb.add('trim', new RoundedBoxGeometry(0.3, 0.2, 0.05, 2, 0.02), b, 0x0d0e10, M);
      panel('tail', c.p.clone().addScaledVector(n, 0.031).add(new THREE.Vector3(0, 0.035, 0)), n, 0.13, 0.055, b);
      const ind = capSurface(rg, s * 0.78, 0.57);
      const ni = ind.n.clone();
      ni.y = 0;
      ni.normalize();
      panel('tail', ind.p.clone().addScaledVector(ni, 0.031), ni, 0.13, 0.022, b);
    }
    // route-number sign at the top of the rear window
    {
      const t = new Tris();
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const ta = -0.36 + (0.72 * i) / steps;
        const tb = -0.36 + (0.72 * (i + 1)) / steps;
        const g = (a: number, y: number): THREE.Vector3 => {
          const s = capSurface(rg, a, y);
          return s.p.addScaledVector(s.n, -0.03);
        };
        const na = capSurface(rg, ta, 2.42).n;
        const nb = capSurface(rg, tb, 2.42).n;
        // rear sign UV runs left→right as seen from behind (arc is mirrored there)
        const ua = 1 - (ta + 0.36) / 0.72;
        const ub = 1 - (tb + 0.36) / 0.72;
        t.quad(g(ta, 2.3), g(tb, 2.3), g(tb, 2.53), g(ta, 2.53), na, nb, nb, na, [ua, 0], [ub, 0], [ub, 1], [ua, 1]);
      }
      sb.addTris('signRear', t.pos, t.nor, t.uv, b);
    }
    // hostling panel under the rear window; the end wall is only a frame
    // around it, so the window looks down the lit cabin (no rear cab)
    box('interior', 2.3, 0.6, 0.05, 0, 0.75, -14.6, b, 0x3a3e44);
    for (const sx of [1, -1]) box('interior', 0.3, 1.3, 0.05, 1.0 * sx, 1.7, -14.6, b, 0x26292d);
    rbox('interior', 0.6, 0.3, 0.25, 0.04, -0.5, 1.0, -14.45, b, 0x23262b);
    // trolley-pole rope retriever on the rear face
    const rt = capSurface(rg, 0.0, 3.0);
    rbox('trim', 0.3, 0.26, 0.14, 0.04, 0, 3.0, rt.p.z - 0.06, b, 0x121315);
  }

  /* ---------------- decals: TTC wordmark + fleet number on the sides ---------------- */
  for (const s of [1, -1] as const) {
    const x = 1.2715 * s;
    const n = new THREE.Vector3(s, 0, 0);
    panel('logo', new THREE.Vector3(x, 0.66, s > 0 ? 9.6 : 9.9), n, 0.28, 0.105, B_SEC[0]);
    panel('logo', new THREE.Vector3(x, 0.66, s > 0 ? -10.4 : -10.6), n, 0.28, 0.105, B_SEC[4]);
    panel('fleet', new THREE.Vector3(1.2715 * s, 0.66, 13.2), n, 0.15, 0.047, B_SEC[0]);
  }

  /* ---------------- side destination sign (curb side, behind door 1) ---------------- */
  panel('signSide', new THREE.Vector3(-1.2, 2.4, 10.45), new THREE.Vector3(-1, 0, 0), 0.62, 0.097, B_SEC[0]);
  box('trim', 0.03, 0.26, 1.34, -1.18, 2.4, 10.45, B_SEC[0], 0x060606);

  /* ---------------- doors: leaves (own bones) + amber door lamps ---------------- */
  DOORS.forEach((d, di) => {
    for (const l of [0, 1]) {
      const bone = B_LEAF0 + di * 2 + l;
      const zc = d.z + (l === 0 ? 1 : -1) * DOOR_HALF * 0.5;
      const x = -1.262;
      const hw = DOOR_HALF / 2 - 0.004;
      const yc = (DOOR_Y0 + DOOR_Y1) / 2;
      const hh = (DOOR_Y1 - DOOR_Y0) / 2 - 0.004;
      // frame: stiles + rails (black), glass pane, rubber nosing at the meeting edge
      const fr = 0.06;
      box('trim', 0.05, hh * 2, fr, x, yc, zc + hw - fr / 2, bone, 0x15171a);
      box('trim', 0.05, hh * 2, fr, x, yc, zc - hw + fr / 2, bone, 0x15171a);
      box('trim', 0.05, 0.08, hw * 2 - 2 * fr, x, DOOR_Y1 - 0.04 - 0.004, zc, bone, 0x15171a);
      box('trim', 0.05, 0.16, hw * 2 - 2 * fr, x, DOOR_Y0 + 0.08 + 0.004, zc, bone, 0x15171a);
      box('trim', 0.05, 0.05, hw * 2 - 2 * fr, x, 1.05, zc, bone, 0x15171a);
      box('glass', 0.012, (DOOR_Y1 - 0.084) - (DOOR_Y0 + 0.164), hw * 2 - 2 * fr, x + 0.004, (DOOR_Y1 - 0.084 + DOOR_Y0 + 0.164) / 2, zc, bone);
      box('matte', 0.06, hh * 2, 0.025, x, yc, d.z + (l === 0 ? 0.0125 : -0.0125), bone, 0x0a0a0a);
      // grab handle on the leaf inside (stainless) seen through the glass
      cyl('metal', 0.014, 0.014, 0.9, 6, -1.21, 1.35, zc + (l === 0 ? -0.12 : 0.12), bone, 0xc8ccd0);
    }
    // door-open lamp above each door (lit while open)
    panel('doorLamp', new THREE.Vector3(-1.249, 2.47, d.z), new THREE.Vector3(-1, 0, 0), 0.07, 0.025, d.sec);
    // interior stanchions either side of the door + door-area floor strip
    for (const dz of [-0.75, 0.75]) cyl('interior', 0.018, 0.018, 2.42, 8, -0.95, 0.35 + 1.21, d.z + dz, d.sec, 0xd8a91a);
    box('interior', 0.35, 0.01, 1.3, -1.0, 0.356, d.z, d.sec, 0xc9a227);
  });

  /* ---------------- interior: floor, walls, ceiling, seats, poles ---------------- */
  for (let si = 0; si < 5; si++) {
    const bone = B_SEC[si];
    const zF = si === 0 ? 13.3 : SEC_FRONT[si] - 0.02;
    const zR = si === 4 ? -14.6 : SEC_REAR[si] + 0.02;
    const len = zF - zR;
    const zc = (zF + zR) / 2;
    box('interior', 2.36, 0.04, len, 0, 0.33, zc, bone, 0x4a4d52); // floor
    for (const s of [1, -1] as const) {
      box('interior', 0.04, 0.68, len, 1.19 * s, 0.68, zc, bone, 0x858a90); // lower wall
      box('interior', 0.05, 0.3, len, 1.17 * s, 2.76, zc, bone, 0xa4a9ae); // upper cove
    }
    box('interior', 2.3, 0.04, len, 0, 2.92, zc, bone, 0xc2c6c9); // ceiling
    // LED strips along the ceiling
    for (const s of [1, -1] as const) box('ceiling', 0.09, 0.012, len - 0.3, 0.62 * s, 2.895, zc, bone);
    // over-bogie seating platforms (S1, S3, S5) and seats along both sides
    const doorsHere = DOORS.filter((d) => d.sec === si).map((d) => d.z);
    const seatZ: number[] = [];
    for (let z = zF - 0.55; z > zR + 0.4; z -= 0.78) seatZ.push(z);
    for (const s of [1, -1] as const) {
      for (const z of seatZ) {
        if (s < 0 && doorsHere.some((dz) => Math.abs(dz - z) < 1.15)) continue;
        if (si === 0 && z > 13.0) continue;
        const facing = (Math.round((z - zR) / 0.78) % 2 === 0 ? 1 : -1) * (si % 2 === 0 ? 1 : -1);
        const sx = s > 0 ? 0.78 : -0.8;
        const wide = s > 0 ? 0.88 : 0.46; // 2+1 seating, single seats on the door side
        rbox('interior', wide, 0.1, 0.44, 0.03, sx, 0.77, z, bone, 0x2b3140);
        rbox('interior', wide, 0.62, 0.08, 0.03, sx, 1.1, z - facing * 0.22, bone, 0x2b3140);
        box('interior', wide * 0.6, 0.42, 0.06, sx, 0.55, z, bone, 0x6b7076);
      }
      // stanchions at the aisle every few seats
      for (let i = 0; i < seatZ.length; i += 3) {
        const z = seatZ[i] - 0.39;
        if (s < 0 && doorsHere.some((dz) => Math.abs(dz - z) < 1.0)) continue;
        cyl('interior', 0.017, 0.017, 2.56, 8, (s > 0 ? 0.3 : -0.52), 0.35 + 1.28, z, bone, 0xd8a91a);
      }
    }
    // longitudinal ceiling grab rails
    for (const s of [1, -1] as const) cyl('metal', 0.016, 0.016, len - 0.4, 6, 0.42 * s, 2.25, zc, bone, 0xc6cacd, Math.PI / 2);
  }

  /* ---------------- bogies + wheels (S1, S3, S5) ---------------- */
  for (const si of [0, 2, 4]) {
    const bone = B_SEC[si];
    const z0 = BONE_Z[si];
    box('matte', 1.9, 0.12, 2.4, 0, 0.26, z0, bone, 0x1a1b1d);
    // wheel-well podiums inside (seats sit on these over the bogies)
    for (const s of [1, -1] as const) box('interior', 0.62, 0.44, 2.5, 0.86 * s, 0.55, z0, bone, 0x50545a);
    for (const az of [-0.9, 0.9]) {
      for (const s of [1, -1] as const) {
        M.compose(new THREE.Vector3(s * (GAUGE / 2 + 0.035), 0.33, z0 + az), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1));
        sb.add('metal', new THREE.CylinderGeometry(0.33, 0.33, 0.11, 22), bone, 0x55575a, M);
        M.compose(new THREE.Vector3(s * (GAUGE / 2 + 0.1), 0.33, z0 + az), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1));
        sb.add('matte', new THREE.CylinderGeometry(0.2, 0.2, 0.06, 12), bone, 0x202124, M);
      }
      // axle box / gearbox
      box('matte', 0.5, 0.2, 0.35, 0, 0.33, z0 + az, bone, 0x1d1e20);
    }
  }

  /* ---------------- roof equipment ---------------- */
  rbox('roof', 1.95, 0.36, 2.0, 0.07, 0, 3.6, 11.0, B_SEC[0], C_EQUIP); // HVAC
  rbox('roof', 1.6, 0.26, 1.0, 0.05, 0, 3.55, 9.2, B_SEC[0], C_EQUIP);
  rbox('roof', 1.7, 0.33, 3.2, 0.06, 0, 3.58, 4.95, B_SEC[1], C_EQUIP); // traction converter
  rbox('roof', 1.5, 0.22, 0.6, 0.04, 0, 3.52, 1.25, B_SEC[2], C_EQUIP);
  rbox('roof', 1.5, 0.22, 0.7, 0.04, 0, 3.52, -1.65, B_SEC[2], C_EQUIP);
  rbox('roof', 1.95, 0.36, 2.0, 0.07, 0, 3.6, -4.6, B_SEC[3], C_EQUIP); // HVAC
  rbox('roof', 1.4, 0.24, 1.6, 0.05, 0, 3.54, -6.95, B_SEC[3], C_EQUIP);
  rbox('roof', 1.95, 0.34, 1.9, 0.07, 0, 3.59, -11.3, B_SEC[4], C_EQUIP);
  // HVAC condenser fans (dark grilles in the lids) and converter side louvres
  for (const [z, top, bone] of [
    [11.0, 3.78, 0],
    [-4.6, 3.78, 3],
    [-11.3, 3.76, 4],
  ] as Array<[number, number, number]>) {
    for (const dz of [-0.48, 0.48]) {
      cyl('matte', 0.34, 0.34, 0.012, 20, 0, top + 0.002, z + dz, B_SEC[bone], 0x2a2d31);
      cyl('metal', 0.06, 0.06, 0.016, 10, 0, top + 0.006, z + dz, B_SEC[bone], 0x6d7174);
    }
  }
  for (const s of [1, -1] as const) {
    for (let k = 0; k < 7; k++) box('matte', 0.012, 0.15, 0.05, 0.852 * s, 3.58, 4.95 - 0.9 + k * 0.3, B_SEC[1], 0x6a6e72);
  }
  // roof-edge fairing lips (red) along S1 and S5 hide the box bases from the street
  for (const s of [1, -1] as const) {
    for (const [z0, z1, bone] of [
      [12.4, 8.4, 0],
      [-9.0, -12.6, 4],
    ] as Array<[number, number, number]>) {
      const t = new Tris();
      const n = new THREE.Vector3(s * 0.94, 0.34, 0).normalize();
      t.quad(new THREE.Vector3(1.0 * s, 3.395, z0), new THREE.Vector3(1.0 * s, 3.395, z1), new THREE.Vector3(0.96 * s, 3.53, z1), new THREE.Vector3(0.96 * s, 3.53, z0), n, n, n, n, [s > 0 ? 1 : 0, 0.95], [s > 0 ? 1 : 0, 0.95], [s > 0 ? 1 : 0, 0.97], [s > 0 ? 1 : 0, 0.97]);
      sb.addTris('paint', t.pos, t.nor, t.uv, bone);
    }
  }

  /* ---------------- pantograph (S3) ---------------- */
  {
    const b = B_SEC[2];
    const z0 = BONE_Z[2];
    for (const sx of [-0.32, 0.32]) for (const sz of [-0.55, 0.55]) cyl('roof', 0.055, 0.045, 0.17, 10, sx, 3.5, z0 + sz, b, 0xb9ae96);
    for (const sx of [-0.32, 0.32]) box('trim', 0.08, 0.07, 1.3, sx, 3.62, z0, b, 0x34373a);
    for (const sz of [-0.55, 0.55]) box('trim', 0.72, 0.07, 0.08, 0, 3.62, z0 + sz, b, 0x34373a);
    rbox('trim', 0.34, 0.16, 0.3, 0.03, 0, 3.7, z0 + 0.32, b, 0x2d3033); // raising cylinder box
    const P = PANTO_BIND;
    const hinge = new THREE.Vector3(0, PANTO_HINGE.y, z0 + PANTO_HINGE.x);
    const knee = new THREE.Vector3(0, P.knee.y, z0 + P.knee.x);
    const head = new THREE.Vector3(0, P.head.y, z0 + P.head.x);
    // lower arm: twin tubes converging at the knee + cross tube
    for (const s of [1, -1] as const) rod('trim', new THREE.Vector3(0.2 * s, hinge.y, hinge.z), new THREE.Vector3(0.05 * s, knee.y, knee.z), 0.032, B_PANTO_LOWER, 0x3a3d40);
    cyl('trim', 0.035, 0.035, 0.44, 8, 0, hinge.y, hinge.z, B_PANTO_LOWER, 0x3a3d40, 0, Math.PI / 2);
    cyl('trim', 0.045, 0.045, 0.16, 8, 0, knee.y, knee.z, B_PANTO_LOWER, 0x3a3d40, 0, Math.PI / 2);
    // upper arm + guide rod
    rod('trim', knee, head, 0.026, B_PANTO_UPPER, 0x3a3d40);
    rod('trim', new THREE.Vector3(0.0, knee.y - 0.1, knee.z - 0.05), new THREE.Vector3(0.0, head.y - 0.12, head.z - 0.03), 0.01, B_PANTO_UPPER, 0x2a2c2e, 6);
    // collector head: carrier, carbon strip, down-curved horns, springs
    box('metal', 1.12, 0.045, 0.07, 0, head.y + 0.06, head.z, B_PANTO_HEAD, 0x9a9ea2);
    box('matte', 1.0, 0.035, 0.055, 0, head.y + PANTO_HEAD_DROP - 0.0175, head.z, B_PANTO_HEAD, 0x1c1c1c);
    for (const s of [1, -1] as const) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.56 * s, head.y + 0.06, head.z), new THREE.Vector3(0.74 * s, head.y + 0.07, head.z), new THREE.Vector3(0.8 * s, head.y - 0.12, head.z));
      sb.add('metal', new THREE.TubeGeometry(curve, 6, 0.014, 6, false), B_PANTO_HEAD, 0x9a9ea2);
      box('trim', 0.05, 0.1, 0.05, 0.3 * s, head.y - 0.0, head.z, B_PANTO_HEAD, 0x2a2c2e);
    }
    box('trim', 0.7, 0.04, 0.04, 0, head.y - 0.05, head.z, B_PANTO_HEAD, 0x2a2c2e);
  }

  /* ---------------- trolley pole, stowed flat along the rear roof (S5) ---------------- */
  {
    const b = B_SEC[4];
    rbox('trim', 0.42, 0.22, 0.7, 0.04, 0.0, 3.53, -9.15, b, 0x2b2d30); // base + springs
    const base = new THREE.Vector3(0, 3.78, -9.35);
    const tip = new THREE.Vector3(0, 3.84, -14.45);
    rod('trim', new THREE.Vector3(0, 3.62, -9.3), new THREE.Vector3(0, 3.79, -9.36), 0.05, b, 0x2b2d30, 8);
    const g = new THREE.CylinderGeometry(0.022, 0.034, base.distanceTo(tip), 8, 1, true);
    const dir = new THREE.Vector3().subVectors(tip, base).normalize();
    M.compose(new THREE.Vector3().addVectors(base, tip).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir), new THREE.Vector3(1, 1, 1));
    sb.add('trim', g, b, 0x16171a, M);
    box('metal', 0.07, 0.06, 0.16, 0, 3.85, -14.52, b, 0x8c9094); // shoe
    // hook-down catcher and the rope to the retriever
    box('trim', 0.06, 0.4, 0.06, 0, 3.65, -14.38, b, 0x16171a);
    rod('matte', new THREE.Vector3(0, 3.82, -14.56), new THREE.Vector3(0, 3.12, -15.08), 0.006, b, 0x2a2622, 4);
  }

  /* ---------------- bellows (skinned between neighbouring sections) ---------------- */
  for (let j = 0; j < 4; j++) {
    const zA = SEC_REAR[j] + 0.06; // overlaps into section A
    const zB = SEC_FRONT[j + 1] - 0.06;
    const ring: Array<[number, number]> = [];
    for (let i = 2; i < PROFILE.length; i++) ring.push([PROFILE[i][0], PROFILE[i][1]]);
    for (let i = PROFILE.length - 2; i >= 2; i--) ring.push([-PROFILE[i][0], PROFILE[i][1]]);
    const cy = 1.85;
    const steps = 18;
    const pts: THREE.Vector3[][] = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const z = zA + (zB - zA) * t;
      // pleats: alternate ridge/valley; ends tuck in under the body faces
      const inner = k === 0 || k === steps ? 0.94 : k % 2 === 0 ? 0.975 : 0.955;
      const row: THREE.Vector3[] = [];
      for (const [x, y] of ring) row.push(new THREE.Vector3(x * inner, cy + (y - cy) * inner, z));
      pts.push(row);
    }
    const t = new Tris();
    for (let k = 0; k < steps; k++) {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = pts[k][i];
        const b2 = pts[k + 1][i];
        const c = pts[k + 1][i + 1];
        const d = pts[k][i + 1];
        const mid = new THREE.Vector3().add(a).add(c).multiplyScalar(0.5);
        const n = new THREE.Vector3(mid.x, mid.y - cy, 0).normalize();
        // pleat facets tilt fore/aft
        n.z = (k % 2 === 0 ? -1 : 1) * 0.45;
        n.normalize();
        t.quad(a, b2, c, d, n, n, n, n, [0, 0], [0, 0], [0, 0], [0, 0]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(t.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(t.uv, 2));
    sb.addBlend('matte', g, B_SEC[j], B_SEC[j + 1], (p) => (zA - p.z) / (zA - zB), 0x151515);

    // gangway lining: the portal shape swept across the joint, facing the cabin
    const lp = portalLoop();
    const lt = new Tris();
    const lf = new Tris();
    const zl0 = SEC_REAR[j] + 0.012;
    const zl1 = SEC_FRONT[j + 1] - 0.012;
    for (let i = 0; i < lp.length; i++) {
      const [x0, y0] = lp[i];
      const [x1, y1] = lp[(i + 1) % lp.length];
      const n = new THREE.Vector3(-(y1 - y0), x1 - x0, 0).normalize().negate();
      if (n.x * ((x0 + x1) / 2) + n.y * ((y0 + y1) / 2 - RING_CY) > 0) n.negate();
      const floor = y0 < PORTAL_Y0 + 0.01 && y1 < PORTAL_Y0 + 0.01;
      (floor ? lf : lt).quad(
        new THREE.Vector3(x0, y0, zl0),
        new THREE.Vector3(x1, y1, zl0),
        new THREE.Vector3(x1, y1, zl1),
        new THREE.Vector3(x0, y0, zl1),
        n,
        n,
        n,
        n,
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      );
    }
    for (const [tt, col] of [
      [lt, 0x8f949a],
      [lf, 0x3c3f44],
    ] as Array<[Tris, number]>) {
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.Float32BufferAttribute(tt.pos, 3));
      lg.setAttribute('normal', new THREE.Float32BufferAttribute(tt.nor, 3));
      lg.setAttribute('uv', new THREE.Float32BufferAttribute(tt.uv, 2));
      sb.addBlend('interior', lg, B_SEC[j], B_SEC[j + 1], (p) => (zl0 - p.z) / (zl0 - zl1), col);
    }
  }

  // bone bind positions (car frame)
  const boneBind: Array<{ parent: number; pos: THREE.Vector3 }> = [];
  for (let i = 0; i < 5; i++) boneBind.push({ parent: -1, pos: new THREE.Vector3(0, 0, BONE_Z[i]) });
  DOORS.forEach((d) => {
    for (const l of [0, 1]) boneBind.push({ parent: d.sec, pos: new THREE.Vector3(-1.262, 1.35, d.z + (l === 0 ? 1 : -1) * DOOR_HALF * 0.5) });
  });
  boneBind.push({ parent: 2, pos: new THREE.Vector3(0, PANTO_HINGE.y, BONE_Z[2] + PANTO_HINGE.x) });
  boneBind.push({ parent: B_PANTO_LOWER, pos: new THREE.Vector3(0, PANTO_BIND.knee.y, BONE_Z[2] + PANTO_BIND.knee.x) });
  boneBind.push({ parent: B_PANTO_UPPER, pos: new THREE.Vector3(0, PANTO_BIND.head.y, BONE_Z[2] + PANTO_BIND.head.x) });

  rigCache = { geos: sb.build(), boneBind };
  return rigCache;
}

const _poses: TrackPose[] = Array.from({ length: 5 }, () => ({ x: 0, y: 0, z: 0, heading: 0 }));

/** One Flexity instance: skinned meshes + skeleton + per-instance lamp materials. */
export class FlexityVisual {
  readonly root = new THREE.Group();
  private bones: THREE.Bone[] = [];
  private tail: THREE.MeshStandardMaterial;
  private doorLamp: THREE.MeshStandardMaterial;
  private signMeshes: THREE.SkinnedMesh[] = [];
  private doorT = 0;
  private braking = false;
  private doorsOpen = false;
  private wireY = WIRE_HEIGHT;
  private signKey = '';

  constructor(opts: FlexityOptions = {}) {
    const mats = sharedMats();
    const rig = buildRig();
    this.root.name = 'flexity';
    this.tail = new THREE.MeshStandardMaterial({ color: 0x6e0b0b, roughness: 0.3, emissive: new THREE.Color(0xff0a06), emissiveIntensity: 0.8 });
    this.doorLamp = new THREE.MeshStandardMaterial({ color: 0x5a3a08, roughness: 0.35, emissive: new THREE.Color(0xffa020), emissiveIntensity: 0 });
    // bones (bind pose = straight car at the origin)
    rig.boneBind.forEach((bb, i) => {
      const bone = new THREE.Bone();
      bone.name = `flexity-b${i}`;
      const parent = bb.parent >= 0 ? this.bones[bb.parent] : null;
      if (parent) {
        // every bind rotation is identity, so the local offset is a plain difference
        bone.position.copy(bb.pos).sub(rig.boneBind[bb.parent].pos);
        parent.add(bone);
      } else {
        bone.position.copy(bb.pos);
        this.root.add(bone);
      }
      this.bones.push(bone);
    });
    this.root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(this.bones);
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 2.2, 0), 17.5);
    const sign = opts.sign ?? { route: '501', top: 'QUEEN', bottom: 'TO NEVILLE PARK' };
    for (const [key, geo] of rig.geos) {
      let mat: THREE.Material;
      switch (key) {
        case 'tail':
          mat = this.tail;
          break;
        case 'doorLamp':
          mat = this.doorLamp;
          break;
        case 'signFront':
          mat = signMat(sign.route, sign.top, sign.bottom);
          break;
        case 'signSide':
          mat = signMat(sign.route, sign.top, sign.bottom);
          break;
        case 'signRear':
          mat = signMat(sign.route, '', '');
          break;
        default:
          mat = sharedMat(mats, key);
      }
      const mesh = new THREE.SkinnedMesh(geo, mat);
      mesh.name = `flexity-${key}`;
      mesh.boundingSphere = sphere;
      mesh.castShadow = key !== 'ceiling' && key !== 'interior' && key !== 'logo' && key !== 'fleet' && !key.startsWith('sign') && key !== 'head' && key !== 'tail' && key !== 'blue' && key !== 'doorLamp';
      mesh.receiveShadow = key === 'paint' || key === 'roof' || key === 'trim' || key === 'interior';
      this.root.add(mesh);
      mesh.bind(skeleton, new THREE.Matrix4());
      if (key === 'signFront' || key === 'signSide') this.signMeshes.push(mesh);
    }
    this.signKey = `${sign.route}|${sign.top}|${sign.bottom}`;
    instances.add(this);
    this.refreshLamps();
  }

  /** Swap the destination (front + curb-side signs). */
  setSign(route: string, top: string, bottom: string): void {
    const key = `${route}|${top}|${bottom}`;
    if (key === this.signKey) return;
    this.signKey = key;
    const m = signMat(route, top, bottom);
    m.emissiveIntensity = 2.4 - nightF * 0.9;
    for (const mesh of this.signMeshes) mesh.material = m;
  }

  /** Remove from the night registry (call when discarding the visual). */
  dispose(): void {
    instances.delete(this);
    this.root.removeFromParent();
  }

  /** Recompute per-instance lamp intensities (night / braking / doors). */
  refreshLamps(): void {
    // kept moderate: ACES drags hot saturated reds toward orange
    const running = 0.35 + nightF * 0.35;
    this.tail.emissiveIntensity = this.braking || this.doorsOpen ? 0.95 + nightF * 0.5 : running;
    this.doorLamp.emissiveIntensity = this.doorT > 0.02 ? 2.6 : 0;
  }

  /**
   * Place the car on the track: the three bogies sit on the centreline, the
   * suspended sections hang between the joint pivots of their neighbours.
   */
  setPose(sample: TrackSampler): void {
    sample(BONE_Z[0], _poses[0]);
    sample(BONE_Z[2], _poses[2]);
    sample(BONE_Z[4], _poses[4]);
    const pivot = (pose: TrackPose, boneZ: number, pz: number, out: { x: number; z: number }): void => {
      const d = pz - boneZ;
      out.x = pose.x + Math.sin(pose.heading) * d;
      out.z = pose.z + Math.cos(pose.heading) * d;
    };
    const j1 = { x: 0, z: 0 };
    const j2 = { x: 0, z: 0 };
    const j3 = { x: 0, z: 0 };
    const j4 = { x: 0, z: 0 };
    pivot(_poses[0], BONE_Z[0], PIVOT[0], j1);
    pivot(_poses[2], BONE_Z[2], PIVOT[1], j2);
    pivot(_poses[2], BONE_Z[2], PIVOT[2], j3);
    pivot(_poses[4], BONE_Z[4], PIVOT[3], j4);
    const hang = (a: { x: number; z: number }, b: { x: number; z: number }, ya: number, yb: number, out: TrackPose): void => {
      out.x = (a.x + b.x) / 2;
      out.z = (a.z + b.z) / 2;
      out.y = (ya + yb) / 2;
      out.heading = Math.atan2(a.x - b.x, a.z - b.z);
    };
    hang(j1, j2, _poses[0].y, _poses[2].y, _poses[1]);
    hang(j3, j4, _poses[2].y, _poses[4].y, _poses[3]);
    const c = _poses[2];
    this.root.position.set(c.x, c.y + RAIL_TOP_Y, c.z);
    this.root.rotation.set(0, c.heading, 0);
    const ch = Math.cos(c.heading);
    const sh = Math.sin(c.heading);
    for (let i = 0; i < 5; i++) {
      const p = _poses[i];
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      // world offset → root-local (inverse yaw), then subtract the bind offset of the bone origin
      const lx = dx * ch - dz * sh;
      const lz = dx * sh + dz * ch;
      this.bones[i].position.set(lx, p.y - c.y, lz);
      this.bones[i].rotation.set(0, p.heading - c.heading, 0);
    }
    // contact wire above the pantograph head (centre bogie)
    const wy = overheadWireHeightAt(c.x, c.z);
    this.wireY = wy === null ? WIRE_HEIGHT : wy - c.y - RAIL_TOP_Y;
  }

  /** Per-frame animation: doors, pantograph tracking the wire, lamps. */
  update(dt: number, state: FlexityState): void {
    const target = state.doorsOpen ? 1 : 0;
    const prevT = this.doorT;
    this.doorT += Math.sign(target - this.doorT) * Math.min(Math.abs(target - this.doorT), dt / 1.7);
    if (this.doorT !== prevT || this.braking !== state.braking || this.doorsOpen !== state.doorsOpen) {
      this.braking = state.braking;
      this.doorsOpen = state.doorsOpen;
      const t = this.doorT;
      // plug doors: swing out ~6 cm in the first quarter, then slide outward along the body
      const out = Math.min(1, t / 0.25) * 0.065;
      const slide = smooth(0.2, 1, t) * (DOOR_HALF - 0.02);
      for (let di = 0; di < DOORS.length; di++) {
        for (const l of [0, 1]) {
          const bone = this.bones[B_LEAF0 + di * 2 + l];
          const bind = buildRig().boneBind[B_LEAF0 + di * 2 + l].pos;
          const parentZ = BONE_Z[DOORS[di].sec];
          bone.position.set(bind.x - out, bind.y, bind.z - parentZ + (l === 0 ? slide : -slide));
        }
      }
      this.refreshLamps();
    }
    // pantograph follows the contact wire
    const yh = Math.min(this.wireY, 6.6) - PANTO_HEAD_DROP;
    const sol = pantoSolve(yh);
    const lower = this.bones[B_PANTO_LOWER];
    const upper = this.bones[B_PANTO_UPPER];
    const head = this.bones[B_PANTO_HEAD];
    // bone rotation about x by r lowers the arm angle (from +z) by r
    lower.rotation.x = -(sol.a1 - PANTO_BIND.a1);
    upper.rotation.x = -((sol.a2 - sol.a1) - (PANTO_BIND.a2 - PANTO_BIND.a1));
    head.rotation.x = sol.a2 - PANTO_BIND.a2;
  }
}

/** Build a Flexity Outlook visual. */
export function buildFlexity(opts: FlexityOptions = {}): FlexityVisual {
  return new FlexityVisual(opts);
}

