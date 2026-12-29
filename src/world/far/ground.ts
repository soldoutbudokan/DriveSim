/**
 * Ground for the city beyond the play area: large vertex-coloured grid
 * patches (land-use tint: lawns and backyards, parks, paved downtown /
 * industrial) with the street grid drawn procedurally in the shader as
 * box-filtered stripes (asphalt + sidewalks), so it stays crisp from the
 * air and averages to the right grey-green at grazing angles without
 * shimmering. Holes are left for the play area and the 401 loops.
 */

import * as THREE from 'three';
import { FAR_GRID } from './geo';

const VERT_PARS = /* glsl */ `
attribute float aStreets;
varying vec2 vGW;
varying float vStreets;
`;
const VERT_MAIN = /* glsl */ `
  {
    vec4 gw = modelMatrix * vec4(transformed, 1.0);
    vGW = gw.xz;
    vStreets = aStreets;
  }
`;

const FRAG_PARS = /* glsl */ `
varying vec2 vGW;
varying float vStreets;
float gPulseI(float x, float a, float d) { return floor(x) * d + clamp(fract(x) - a, 0.0, d); }
// box-filtered periodic stripe: period P, stripe of width W centred on multiples of P (+offset)
float gStripe(float x, float P, float W, float off, float fw) {
  float u = (x - off) / P + 0.5 * W / P;
  float d = W / P;
  float w = max(fw / P, 1e-5);
  return (gPulseI(u + 0.5 * w, 0.0, d) - gPulseI(u - 0.5 * w, 0.0, d)) / w;
}
`;

function fragMain(): string {
  const g = FAR_GRID;
  return /* glsl */ `
  {
    vec2 fwg = max(fwidth(vGW), vec2(1e-3));
    // local streets (curb-to-curb) and their sidewalk/boulevard strips
    float nsRoad = gStripe(vGW.x, ${g.dx.toFixed(1)}, 8.5, 0.0, fwg.x);
    float nsWalk = gStripe(vGW.x, ${g.dx.toFixed(1)}, 15.0, 0.0, fwg.x) - nsRoad;
    float ewRoad = gStripe(vGW.y, ${g.dz.toFixed(1)}, 9.0, ${g.z0.toFixed(1)}, fwg.y);
    float ewWalk = gStripe(vGW.y, ${g.dz.toFixed(1)}, 15.5, ${g.z0.toFixed(1)}, fwg.y) - ewRoad;
    // N-S arterials every ${g.artDx} m are wider
    float nsArt = gStripe(vGW.x, ${g.artDx.toFixed(1)}, 18.0, 0.0, fwg.x);
    float nsArtW = gStripe(vGW.x, ${g.artDx.toFixed(1)}, 25.0, 0.0, fwg.x) - nsArt;
    // laneways behind the houses
    float lane = gStripe(vGW.x, ${g.dx.toFixed(1)}, 4.5, ${(g.dx / 2).toFixed(1)}, fwg.x);
    float road = clamp(max(max(nsRoad, ewRoad), nsArt), 0.0, 1.0);
    float walk = clamp(max(max(nsWalk, ewWalk), nsArtW), 0.0, 1.0) * (1.0 - road);
    float k = clamp(vStreets, 0.0, 1.0);
    vec3 asphalt = vec3(0.098, 0.098, 0.094);
    vec3 conc = vec3(0.42, 0.40, 0.37);
    vec3 laneC = vec3(0.16, 0.155, 0.15);
    vec3 base = diffuseColor.rgb;
    base = mix(base, laneC, lane * 0.85 * k);
    base = mix(base, conc, walk * k);
    base = mix(base, asphalt, road * k);
    diffuseColor.rgb = base;
  }
`;
}

let groundMat: THREE.MeshStandardMaterial | null = null;

function material(): THREE.MeshStandardMaterial {
  if (groundMat) return groundMat;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_PARS}`).replace('#include <color_fragment>', `#include <color_fragment>\n${fragMain()}`);
  };
  mat.customProgramCacheKey = () => 'far-ground-v1';
  groundMat = mat;
  return mat;
}

export interface GroundSample {
  /** sRGB hex colour of the land at this point. */
  color: number;
  /** 0..1: draw the street grid here. */
  streets: number;
}

/**
 * Build the ground over a set of non-overlapping rectangles, sampling the
 * land-use function on a `cell`-metre grid.
 */
export function buildFarGround(group: THREE.Group, rects: Array<[number, number, number, number]>, sample: (x: number, z: number) => GroundSample, cell = 100): THREE.Mesh {
  const pos: number[] = [];
  const col: number[] = [];
  const st: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (const [x0, z0, x1, z1] of rects) {
    const nx = Math.max(1, Math.round((x1 - x0) / cell));
    const nz = Math.max(1, Math.round((z1 - z0) / cell));
    const base = pos.length / 3;
    for (let j = 0; j <= nz; j++) {
      const z = z0 + ((z1 - z0) * j) / nz;
      for (let i = 0; i <= nx; i++) {
        const x = x0 + ((x1 - x0) * i) / nx;
        pos.push(x, 0, z);
        const s = sample(x, z);
        c.setHex(s.color, THREE.SRGBColorSpace);
        col.push(c.r, c.g, c.b);
        st.push(s.streets);
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + 1;
        const d = a + nx + 1;
        // +x then +z: (a, d, b) faces +y
        idx.push(a, d, b, b, d, d + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aStreets', new THREE.Float32BufferAttribute(st, 1));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, material());
  mesh.name = 'farGround';
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
