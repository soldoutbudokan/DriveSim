/**
 * Procedural facade shading for distant buildings. One MeshStandardMaterial
 * (patched with onBeforeCompile) draws every far building: window grids,
 * slab-edge stripes, mullions, spandrel "pixels", balcony guards, masonry
 * piers and roof membranes are all evaluated from facade coordinates in the
 * shader, with analytic box-filtered pulses so sub-pixel detail averages
 * out instead of shimmering. At night a per-window hash lights a fraction
 * of the windows warm or cool.
 *
 * Per-building data is passed as vertex attributes with the same names for
 * InstancedMesh boxes (InstancedBufferAttribute) and for merged custom
 * geometry (plain BufferAttribute), so the same material serves both:
 *   aParams = (floorH, bayW, style, seed)
 *   aWall   = wall / frame / slab colour (linear RGB)
 *   aGlass  = glass tint (linear RGB)
 *   aSize   = (w, h, d, litFraction) for unit-box instances; w < 0 means the
 *             geometry carries its own facade UVs in metres (custom meshes).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const enum FacadeStyle {
  /** Condo window wall: white/grey slab-edge stripe every floor, mullions, spandrel pixels, balcony glass. */
  Condo = 0,
  /** Office curtain wall: glass with thin mullions and a dark spandrel band per floor. */
  Office = 1,
  /** Punched windows in masonry / precast (mid-rise, warehouses, institutional). */
  Punched = 2,
  /** TD Centre: matte black steel, I-beam mullions every 1.5 m, bronze glass. */
  Mies = 3,
  /** First Canadian Place: tight white vertical pinstripes over narrow dark windows. */
  Pinstripe = 4,
  /** Royal Bank Plaza: mirror gold glass. */
  Gold = 5,
  /** Scotia Plaza: polished red granite piers with bronze window strips. */
  Granite = 6,
  /** 1960s apartment slab: continuous balcony bands, recessed dark glazing. */
  Slab = 7,
  /** Mechanical penthouse / louvres. */
  Louvre = 8,
  /** Plain wall, no windows (stadium drum, parking structures, blank party walls). */
  Blank = 9,
  /** Low-rise storefront row (big ground-floor glass, small upper windows). */
  Shopfront = 10,
}

/* ------------------------------------------------------------------ */
/* shader                                                              */
/* ------------------------------------------------------------------ */

const VERT_PARS = /* glsl */ `
attribute vec4 aParams;
attribute vec3 aWall;
attribute vec3 aGlass;
attribute vec4 aSize;
varying vec2 vCell;
varying vec2 vFac;
varying float vTop;
varying vec4 vParams;
varying vec3 vWall;
varying vec3 vGlass;
varying float vLit;
varying float vFaceSeed;
`;

const VERT_MAIN = /* glsl */ `
  vParams = aParams;
  vWall = aWall;
  vGlass = aGlass;
  vLit = aSize.w;
  vTop = step(0.5, normal.y);
  {
    float floorH = max(aParams.x, 0.5);
    float bayW = max(aParams.y, 0.3);
    vec2 fac;
    float faceW;
    if (aSize.x > 0.0) {
      vec3 lp = position * aSize.xyz;
      bool xFace = abs(normal.x) > 0.5;
      faceW = xFace ? aSize.z : aSize.x;
      float lat = xFace ? lp.z * sign(normal.x) : -lp.x * sign(normal.z);
      fac = vec2(lat + 0.5 * faceW, lp.y + 0.5 * aSize.y);
      if (normal.y > 0.5) fac = lp.xz;
      vFaceSeed = xFace ? (normal.x > 0.0 ? 1.0 : 2.0) : (normal.z > 0.0 ? 3.0 : 4.0);
    } else {
      fac = uv;
      faceW = 0.0;
      vFaceSeed = 0.0;
    }
    // fit a whole number of bays across each face so corners land on mullions
    float n = faceW > 0.0 ? max(1.0, floor(faceW / bayW + 0.5)) : 0.0;
    float bw = n > 0.0 ? faceW / n : bayW;
    vFac = fac;
    vCell = vec2(fac.x / bw, fac.y / floorH);
  }
`;

const FRAG_PARS = /* glsl */ `
uniform float uNight;
varying vec2 vCell;
varying vec2 vFac;
varying float vTop;
varying vec4 vParams;
varying vec3 vWall;
varying vec3 vGlass;
varying float vLit;
varying float vFaceSeed;

float fHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// integral of a unit-period pulse that is 1 on [a, a+d)
float pulseI(float x, float a, float d) { return floor(x) * d + clamp(fract(x) - a, 0.0, d); }
// box-filtered pulse over a footprint of width w (exact anti-aliasing for any w)
float pulseF(float x, float a, float d, float w) {
  w = max(w, 1e-4);
  return (pulseI(x + 0.5 * w, a, d) - pulseI(x - 0.5 * w, a, d)) / w;
}

struct Fac { vec3 col; float rough; float metal; float glass; vec3 emit; };
`;

const FRAG_MAIN = /* glsl */ `
  Fac fc;
  {
    float style = vParams.z;
    float seed = floor(vParams.w * 1024.0 + 0.5) / 1024.0; // snapped: raw varyings make the hashes flip per pixel
    float faceSeed = floor(vFaceSeed + 0.5);
    vec2 cell = vCell;
    vec2 fw = max(fwidth(cell), vec2(1e-4));
    // 0 when the window grid is resolved, 1 when cells are sub-pixel
    float far = smoothstep(0.35, 1.1, max(fw.x, fw.y));
    vec2 id = floor(cell);
    vec2 c = fract(cell);
    float rnd = fHash(id + seed * 17.0 + faceSeed * 131.0);
    float rnd2 = fHash(id.yx * 1.37 + seed * 5.0 + 9.1);
    float rowR = fHash(vec2(id.y, seed + faceSeed));
    vec3 wall = vWall;
    vec3 glass = vGlass;
    float glassM = 0.0;     // glazed fraction of the pixel
    float frameM = 0.0;     // dark frame / mullion fraction
    float litable = 1.0;    // windows behind this pixel can be lit
    vec3 frameCol = wall * 0.45;
    float wallRough = 0.85;
    float glassRough = 0.12;
    float glassMetal = 0.35;
    // per-window glass variation (blinds, reflections of neighbours), averaged out at distance
    float gvar = mix(0.72 + 0.5 * rnd, 0.97, far);

    if (style < 0.5) {
      // condo window wall
      float slab = pulseF(cell.y, 0.0, 0.1, fw.y);
      float mull = pulseF(cell.x * 2.0, 0.0, 0.06, fw.x * 2.0);
      float spand = step(rnd, 0.28) * (1.0 - far) + 0.28 * far;
      float guard = step(0.55, fHash(vec2(floor(cell.x / 3.0), id.y) + seed)) * pulseF(cell.y, 0.1, 0.33, fw.y);
      guard = mix(guard, 0.18, far);
      glassM = (1.0 - slab) * (1.0 - mull * 0.8);
      wall = mix(vWall, glass * 0.8, (1.0 - slab) * spand);
      glassM *= 1.0 - spand * 0.85;
      glass = mix(glass, mix(glass, vec3(0.62, 0.66, 0.66), 0.55), guard);
      wallRough = 0.6;
      litable = 1.0 - spand;
    } else if (style < 1.5) {
      // office curtain wall
      float band = pulseF(cell.y, 0.0, 0.26, fw.y);
      float mull = pulseF(cell.x, 0.0, 0.07, fw.x);
      glassM = (1.0 - band * 0.92) * (1.0 - mull * 0.7);
      wall = mix(vWall, glass * 0.55, band);
      wallRough = 0.35;
      glassRough = 0.08;
      glassMetal = 0.45;
    } else if (style < 2.5) {
      // punched windows
      float wx = pulseF(cell.x, 0.24, 0.52, fw.x);
      float wy = pulseF(cell.y, 0.3, 0.48, fw.y);
      glassM = wx * wy;
      glassMetal = 0.2;
      glassRough = 0.18;
      wall *= mix(0.9 + 0.2 * rowR, 1.0, far);
    } else if (style < 3.5) {
      // TD Centre: black steel, bronze glass
      float band = pulseF(cell.y, 0.0, 0.24, fw.y);
      float mull = pulseF(cell.x, 0.0, 0.14, fw.x);
      glassM = (1.0 - band) * (1.0 - mull);
      wallRough = 0.55;
      glassRough = 0.1;
      glassMetal = 0.5;
      gvar = mix(0.85 + 0.25 * rnd, 1.0, far);
    } else if (style < 4.5) {
      // FCP pinstripes: white ceramic-frit spandrel strips, narrow dark windows
      float stripe = pulseF(cell.x, 0.0, 0.58, fw.x);
      float band = pulseF(cell.y, 0.0, 0.08, fw.y);
      glassM = (1.0 - stripe) * (1.0 - band * 0.5);
      wallRough = 0.3;
      glassRough = 0.08;
      glassMetal = 0.5;
    } else if (style < 5.5) {
      // gold mirror glass
      float band = pulseF(cell.y, 0.0, 0.05, fw.y);
      float mull = pulseF(cell.x, 0.0, 0.05, fw.x);
      glassM = (1.0 - band) * (1.0 - mull);
      glassRough = 0.07;
      glassMetal = 0.92;
      gvar = mix(0.9 + 0.15 * rnd, 1.0, far);
    } else if (style < 6.5) {
      // red granite piers + bronze window strips
      float wx = pulseF(cell.x, 0.3, 0.4, fw.x);
      float wy = pulseF(cell.y, 0.18, 0.66, fw.y);
      glassM = wx * wy;
      wallRough = 0.32;
      glassRough = 0.1;
      glassMetal = 0.55;
    } else if (style < 7.5) {
      // apartment slab: balcony bands, recessed glazing
      float bal = pulseF(cell.y, 0.0, 0.22, fw.y);
      float wx = pulseF(cell.x, 0.08, 0.84, fw.x);
      glassM = (1.0 - bal) * wx * 0.85;
      glass = mix(glass, wall * 0.35, 0.35);
      glassMetal = 0.15;
      glassRough = 0.25;
      wall *= mix(0.92 + 0.12 * rowR, 1.0, far);
    } else if (style < 8.5) {
      // louvres
      float lv = pulseF(cell.y * 6.0, 0.0, 0.5, fw.y * 6.0);
      wall *= 0.8 + 0.25 * lv;
      wallRough = 0.6;
      litable = 0.0;
    } else if (style < 9.5) {
      // blank
      litable = 0.0;
      wall *= mix(0.95 + 0.08 * rowR, 1.0, far);
    } else {
      // storefront row: big glass at grade, punched windows above
      float ground = 1.0 - step(1.0, cell.y);
      float wx = pulseF(cell.x, 0.22, 0.56, fw.x);
      float wy = pulseF(cell.y, 0.3, 0.45, fw.y);
      float shop = pulseF(cell.x, 0.06, 0.88, fw.x) * pulseF(cell.y, 0.05, 0.62, fw.y);
      glassM = mix(wx * wy, shop, ground);
      glassMetal = 0.2;
      glassRough = 0.15;
      wall *= mix(0.88 + 0.24 * fHash(vec2(floor(vFac.x / 6.0), seed)), 1.0, far);
    }

    // grime toward the ground and a lighter parapet line
    float base = smoothstep(4.0, 0.0, vFac.y);
    wall *= 1.0 - 0.18 * base;
    glass *= gvar;

    vec3 col = mix(wall, glass, glassM);
    col = mix(col, frameCol, frameM);
    float rough = mix(wallRough, glassRough, glassM);
    float metal = mix(0.0, glassMetal, glassM);

    // roofs: grey membrane / gravel with mottling
    if (vTop > 0.5) {
      float m = fHash(floor(vFac * 0.25) + seed);
      col = mix(vec3(0.16, 0.16, 0.155), vec3(0.3, 0.29, 0.27), m * 0.6 + 0.2);
      rough = 0.95;
      metal = 0.0;
      glassM = 0.0;
      litable = 0.0;
    }

    // night: a fraction of windows lit, warm or cool, with per-window brightness
    vec3 emit = vec3(0.0);
    if (uNight > 0.001 && litable > 0.0) {
      float on = step(fHash(id * 0.731 + seed * 3.3 + faceSeed), vLit * 0.6);
      float warm = step(0.35, rnd2);
      vec3 lc = mix(vec3(0.85, 0.9, 1.0), vec3(1.0, 0.72, 0.42), warm) * (0.12 + 1.15 * rnd2 * rnd2 * fHash(id.yx * 1.31 + seed));
      // sub-pixel windows: average over runs of bays along a floor (suites / office
      // floors are lit together) modulated per floor, so a distant tower reads as a
      // dark mass with uneven horizontal glow bands rather than a uniformly lit box
      float run = fHash(vec2(floor(cell.x / 7.0), id.y) + seed * 7.7 + faceSeed * 3.1);
      float flr = fHash(vec2(id.y * 0.37, seed + 4.0));
      vec3 avg = vec3(1.0, 0.8, 0.58) * 0.24 * vLit * (0.3 + 1.1 * run * run) * (0.55 + 0.9 * flr);
      emit = mix(on * lc, avg, far) * glassM * litable * uNight * 0.9;
    }
    fc = Fac(col, rough, metal, glassM, emit);
  }
`;

let facadeMat: THREE.MeshStandardMaterial | null = null;
const nightUniform = { value: 0 };

/** The shared far-building material (one instance for every far building). */
export function facadeMaterial(): THREE.MeshStandardMaterial {
  if (facadeMat) return facadeMat;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = nightUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
    // (three always declares `attribute vec2 uv` in the vertex prefix)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_MAIN}\n  diffuseColor.rgb = fc.col;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = fc.rough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = fc.metal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += fc.emit;');
  };
  mat.customProgramCacheKey = () => 'far-facade-v1';
  facadeMat = mat;
  return mat;
}

export function setFacadeNight(f: number): void {
  nightUniform.value = f * 0.6; // distant blocks sit back behind the street
}

/* ------------------------------------------------------------------ */
/* building collectors                                                 */
/* ------------------------------------------------------------------ */

export interface BoxSpec {
  x: number;
  z: number;
  /** Base elevation. */
  y?: number;
  w: number;
  h: number;
  d: number;
  /** Rotation about Y (radians). */
  rot?: number;
  style: FacadeStyle;
  floorH?: number;
  bayW?: number;
  /** sRGB hex wall colour. */
  wall: number;
  /** sRGB hex glass colour. */
  glass?: number;
  /** Fraction of windows lit at night. */
  lit?: number;
  seed?: number;
}

const tmpC = new THREE.Color();
function lin(hex: number): [number, number, number] {
  tmpC.setHex(hex, THREE.SRGBColorSpace);
  return [tmpC.r, tmpC.g, tmpC.b];
}

/** Collects unit-box building instances and emits one InstancedMesh per sector. */
export class BoxInstances {
  readonly specs: BoxSpec[] = [];

  add(s: BoxSpec): void {
    this.specs.push(s);
  }

  get count(): number {
    return this.specs.length;
  }

  /**
   * Build InstancedMeshes, grouped into square sectors (for frustum culling)
   * of `sector` metres.
   */
  build(group: THREE.Group, sector = 1500, name = 'farBoxes'): THREE.InstancedMesh[] {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.deleteAttribute('uv');
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
    const buckets = new Map<string, BoxSpec[]>();
    for (const s of this.specs) {
      const k = `${Math.floor(s.x / sector)},${Math.floor(s.z / sector)}`;
      let b = buckets.get(k);
      if (!b) buckets.set(k, (b = []));
      b.push(s);
    }
    const out: THREE.InstancedMesh[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    for (const [key, list] of buckets) {
      const g = geo.clone();
      const n = list.length;
      const params = new Float32Array(n * 4);
      const wall = new Float32Array(n * 3);
      const glass = new Float32Array(n * 3);
      const size = new Float32Array(n * 4);
      const mesh = new THREE.InstancedMesh(g, facadeMaterial(), n);
      list.forEach((s, i) => {
        q.setFromAxisAngle(up, s.rot ?? 0);
        pos.set(s.x, (s.y ?? 0) + s.h / 2, s.z);
        scl.set(s.w, s.h, s.d);
        m4.compose(pos, q, scl);
        mesh.setMatrixAt(i, m4);
        params.set([s.floorH ?? 3.1, s.bayW ?? 3, s.style, s.seed ?? i * 0.37], i * 4);
        wall.set(lin(s.wall), i * 3);
        glass.set(lin(s.glass ?? 0x4f6f76), i * 3);
        size.set([s.w, s.h, s.d, s.lit ?? 0.35], i * 4);
      });
      g.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
      g.setAttribute('aWall', new THREE.InstancedBufferAttribute(wall, 3));
      g.setAttribute('aGlass', new THREE.InstancedBufferAttribute(glass, 3));
      g.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 4));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.name = `${name}:${key}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
      out.push(mesh);
    }
    return out;
  }
}

/**
 * Collects custom (non-box) building geometry in world space with facade UVs
 * in metres, plus per-vertex facade attributes, merged into one mesh.
 */
export class FacadeMeshBuilder {
  private parts: THREE.BufferGeometry[] = [];

  /**
   * Add geometry already positioned in world space. `uv` must hold facade
   * coordinates in metres (x along the face, y up from the building base).
   */
  add(geo: THREE.BufferGeometry, o: { style: FacadeStyle; floorH?: number; bayW?: number; wall: number; glass?: number; lit?: number; seed?: number }): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    const params = new Float32Array(n * 4);
    const wall = new Float32Array(n * 3);
    const glass = new Float32Array(n * 3);
    const size = new Float32Array(n * 4);
    const w = lin(o.wall);
    const gl = lin(o.glass ?? 0x4f6f76);
    for (let i = 0; i < n; i++) {
      params.set([o.floorH ?? 3.1, o.bayW ?? 3, o.style, o.seed ?? 1], i * 4);
      wall.set(w, i * 3);
      glass.set(gl, i * 3);
      size.set([-1, 0, 0, o.lit ?? 0.35], i * 4);
    }
    g.setAttribute('aParams', new THREE.Float32BufferAttribute(params, 4));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(wall, 3));
    g.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 4));
    this.parts.push(g);
  }

  build(group: THREE.Group, name = 'farFacades'): THREE.Mesh | null {
    if (!this.parts.length) return null;
    const merged = mergeGeometries(this.parts, false);
    this.parts = [];
    if (!merged) return null;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, facadeMaterial());
    mesh.name = name;
    group.add(mesh);
    return mesh;
  }
}

/**
 * Extruded prism from a closed footprint polygon (x,z pairs, CCW seen from
 * above) between y0 and y1, with facade UVs in metres running around the
 * perimeter. Includes the roof cap.
 */
export function prism(poly: Array<[number, number]>, y0: number, y1: number, uOffset = 0): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  let u = uOffset;
  const h = y1 - y0;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    area += x0 * z1 - x1 * z0;
  }
  const orient = area > 0 ? 1 : -1;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    // outward normal: right-hand perpendicular for a positively oriented (x, z) polygon
    let nx = (bz - az) * orient;
    let nz = -(bx - ax) * orient;
    const nl = Math.hypot(nx, nz);
    nx /= nl;
    nz /= nl;
    const u0 = u;
    const u1 = u + len;
    // two triangles: a0 b0 b1, a0 b1 a1 (order fixed below by normal check)
    const quad = [
      [ax, y0, az, u0, 0],
      [bx, y0, bz, u1, 0],
      [bx, y1, bz, u1, h],
      [ax, y0, az, u0, 0],
      [bx, y1, bz, u1, h],
      [ax, y1, az, u0, h],
    ];
    for (const v of quad) {
      pos.push(v[0], v[1], v[2]);
      uv.push(v[3], v[4]);
      nrm.push(nx, 0, nz);
    }
    u = u1;
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  walls.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  walls.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  fixWinding(walls);
  // roof cap via ShapeGeometry (x, -z) then rotate to horizontal
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const cap = new THREE.ShapeGeometry(shape);
  cap.rotateX(-Math.PI / 2);
  cap.translate(0, y1, 0);
  const capN = cap.toNonIndexed();
  const cpos = capN.getAttribute('position') as THREE.BufferAttribute;
  const cuv = new Float32Array(cpos.count * 2);
  for (let i = 0; i < cpos.count; i++) {
    cuv[i * 2] = cpos.getX(i);
    cuv[i * 2 + 1] = cpos.getZ(i);
  }
  capN.setAttribute('uv', new THREE.Float32BufferAttribute(cuv, 2));
  capN.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(cpos.count * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  fixWinding(capN);
  return mergeGeometries([walls, capN], false)!;
}

/** Flip triangles whose winding disagrees with their stored normal (front faces outward). */
export function fixWinding(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const fn = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    fn.subVectors(b, a).cross(c.sub(a));
    const dot = fn.x * n.getX(i) + fn.y * n.getY(i) + fn.z * n.getZ(i);
    if (dot < 0) {
      // swap vertices 1 and 2
      for (const attr of [p, n, uv]) {
        if (!attr) continue;
        for (let k = 0; k < attr.itemSize; k++) {
          const t = attr.getComponent(i + 1, k);
          attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
          attr.setComponent(i + 2, k, t);
        }
      }
    }
  }
}
