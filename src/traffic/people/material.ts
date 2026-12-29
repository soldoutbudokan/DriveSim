/**
 * Shared materials for people and bicycles.
 *
 * Everything opaque (bodies, clothes, hair, bags, bike frames) renders with
 * ONE MeshStandardMaterial: base colour from per-person vertex colours,
 * roughness/metalness from a per-vertex `pbr` attribute (puffer nylon 0.4,
 * wool 0.95, skin 0.55, chrome 0.25…), and a small multiply atlas that only
 * the head samples — four face tiles (male / female, with / without
 * glasses) painted in a cylindrical unwrap of the head: brows, lash lines,
 * irises, nostrils, lips, ear shading. Faces are a handful of pixels at
 * gameplay distance, so the features are soft and slightly understated —
 * enough to read as a face, never a doll.
 */

import * as THREE from 'three';

let shared: THREE.MeshStandardMaterial | null = null;
let spokeMats: THREE.MeshStandardMaterial[] | null = null;

/** Head UV for (theta, yy) in face tile `tile` — front-weighted cylindrical unwrap, seam at the back. */
export function faceUV(tile: number, theta: number, yy: number): [number, number] {
  const u = 0.5 + 0.5 * Math.sin(theta / 2);
  return [(tile + 0.04 + u * 0.92) / 4, 0.02 + Math.max(0, Math.min(1, yy)) * 0.96];
}

function drawFaces(): HTMLCanvasElement {
  const T = 256;
  const cv = document.createElement('canvas');
  cv.width = T * 4;
  cv.height = T;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, cv.width, cv.height);
  for (let tile = 0; tile < 4; tile++) {
    const fem = tile % 2 === 1;
    const glasses = tile >= 2;
    const px = (theta: number, yy: number): [number, number] => {
      const [u, v] = faceUV(tile, theta, yy);
      return [u * cv.width, (1 - v) * cv.height];
    };
    g.save();
    g.globalCompositeOperation = 'multiply';
    const blob = (theta: number, yy: number, rx: number, ry: number, col: string, blur = 2): void => {
      const [x, y] = px(theta, yy);
      g.filter = `blur(${blur}px)`;
      g.fillStyle = col;
      g.beginPath();
      g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
      g.filter = 'none';
    };
    // soft modelling shadows: eye sockets, under the brow, nose sides, under the lower lip, ear bowls
    for (const s of [-1, 1]) {
      blob(s * 0.4, 0.505, 15, 9, 'rgb(222,206,198)', 4);
      blob(s * 0.11, 0.4, 4, 13, 'rgb(236,224,218)', 3);
      blob(s * 1.72, 0.46, 6, 12, 'rgb(205,180,172)', 2);
      blob(s * 0.72, 0.36, 12, 9, fem ? 'rgb(255,236,232)' : 'rgb(255,242,238)', 5);
    }
    blob(0, 0.155, 13, 4, 'rgb(232,220,214)', 3);
    // eyes: lash line + iris, slightly almond; lids keep the skin tone
    for (const s of [-1, 1]) {
      const [cx, cy] = px(s * 0.4, 0.5);
      const w = 10;
      g.filter = 'blur(0.6px)';
      g.fillStyle = 'rgb(242,238,236)';
      g.beginPath();
      g.ellipse(cx, cy + 0.5, w, 3.6, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgb(70,52,44)';
      g.beginPath();
      g.arc(cx + s * -0.6, cy + 0.6, 3.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgb(35,26,24)';
      g.beginPath();
      g.arc(cx + s * -0.6, cy + 0.6, 1.6, 0, Math.PI * 2);
      g.fill();
      // upper lash line (heavier for the female tile), thin lower line
      g.strokeStyle = fem ? 'rgb(42,30,28)' : 'rgb(78,60,54)';
      g.lineWidth = fem ? 2.4 : 1.7;
      g.beginPath();
      g.ellipse(cx, cy + 1.6, w + 0.6, 4.6, 0, Math.PI * 1.08, Math.PI * 1.92);
      g.stroke();
      g.strokeStyle = 'rgb(150,125,115)';
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(cx, cy - 0.4, w - 1, 4.2, 0, Math.PI * 0.15, Math.PI * 0.85);
      g.stroke();
      // brows
      const [bx0, by0] = px(s * 0.16, fem ? 0.59 : 0.585);
      const [bx1, by1] = px(s * 0.38, fem ? 0.615 : 0.6);
      const [bx2, by2] = px(s * 0.62, fem ? 0.585 : 0.588);
      g.filter = 'blur(0.8px)';
      g.strokeStyle = fem ? 'rgb(96,74,64)' : 'rgb(72,56,48)';
      g.lineWidth = fem ? 2.6 : 4.2;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(bx0, by0);
      g.quadraticCurveTo(bx1, by1 - 2, bx2, by2);
      g.stroke();
    }
    g.filter = 'none';
    // nostrils + nose tip shadow
    for (const s of [-1, 1]) blob(s * 0.07, 0.305, 3, 1.8, 'rgb(150,112,104)', 0.8);
    blob(0, 0.29, 7, 2, 'rgb(225,205,198)', 1.5);
    // mouth: upper / lower lip and the line between
    {
      const [mx, my] = px(0, 0.205);
      g.filter = 'blur(0.8px)';
      g.fillStyle = fem ? 'rgb(196,128,126)' : 'rgb(214,160,152)';
      g.beginPath();
      g.ellipse(mx, my - 2.5, 13, 3.2, 0, Math.PI, 0);
      g.fill();
      g.fillStyle = fem ? 'rgb(206,140,136)' : 'rgb(224,174,166)';
      g.beginPath();
      g.ellipse(mx, my + 0.5, 12, 4.2, 0, 0, Math.PI);
      g.fill();
      g.strokeStyle = 'rgb(128,86,80)';
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(mx - 13, my - 0.6);
      g.quadraticCurveTo(mx, my + 0.8, mx + 13, my - 0.6);
      g.stroke();
      g.filter = 'none';
    }
    if (glasses) {
      g.strokeStyle = 'rgb(36,32,30)';
      g.lineWidth = 2.6;
      g.filter = 'blur(0.4px)';
      for (const s of [-1, 1]) {
        const [cx, cy] = px(s * 0.41, 0.5);
        g.beginPath();
        g.roundRect(cx - 14, cy - 8, 28, 16, 5);
        g.stroke();
        // temple arm back toward the ear
        const [ex, ey] = px(s * 1.62, 0.52);
        g.beginPath();
        g.moveTo(cx + s * 14, cy - 5);
        g.lineTo(ex, ey);
        g.stroke();
      }
      const [lx] = px(-0.2, 0.5);
      const [rx, ry] = px(0.2, 0.5);
      g.beginPath();
      g.moveTo(lx, ry - 3);
      g.quadraticCurveTo((lx + rx) / 2, ry - 6, rx, ry - 3);
      g.stroke();
      g.filter = 'none';
    }
    g.restore();
  }
  return cv;
}

/** The single opaque material for people + bikes (see module doc). */
export function peopleMaterial(): THREE.MeshStandardMaterial {
  if (shared) return shared;
  // (headless tests have no canvas: faces fall back to plain skin)
  const tex: THREE.Texture =
    typeof document === 'undefined'
      ? new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
      : new THREE.CanvasTexture(drawFaces());
  tex.needsUpdate = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 1, metalness: 1 });
  m.name = 'people';
  patchPbr(m);
  shared = m;
  return m;
}

/** Read roughness/metalness from the per-vertex `pbr` attribute. */
function patchPbr(m: THREE.MeshStandardMaterial): void {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 pbr;\nvarying vec4 vPbr;\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPbr = pbr;\n\tvBind = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vPbr;
varying vec3 vBind;
float pHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(pHash(i), pHash(i+vec2(1,0)), f.x), mix(pHash(i+vec2(0,1)), pHash(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  float hairK = smoothstep(0.75, 0.95, vPbr.z);
  float clothK = (1.0 - hairK) * smoothstep(0.25, 0.45, vPbr.z);
  float strand = 0.5;
  float hairLod = 0.0;
  if (hairK > 0.0) {
    // strands fall from the crown: azimuth around the head, barely varying with height
    float az = atan(vBind.x, vBind.z + 0.012);
    float px = length(fwidth(vBind)) * 1.0;
    hairLod = 1.0 - smoothstep(0.0016, 0.006, px);
    float sway = 0.10 * sin(vBind.y * 21.0 + az * 3.0) + 0.05 * sin(vBind.y * 47.0);
    float wide = pNoise(vec2((az + sway) * 9.0, vBind.y * 3.0));
    float fine = pNoise(vec2((az + sway) * 46.0, vBind.y * 7.0));
    if (vPbr.x > 0.68) {
      // curls: small round clumps instead of falling strands
      wide = pNoise(vec2(az * 14.0, vBind.y * 95.0));
      fine = pNoise(vec2(az * 34.0 + 4.0, vBind.y * 230.0));
    }
    strand = mix(wide, fine, 0.55 * hairLod);
    diffuseColor.rgb *= mix(1.0, 0.5 + 1.0 * strand, 0.85);
    // loose ends: locks of different length instead of a cut edge
    if (vPbr.w < 0.5 * pNoise(vec2((az + sway) * 15.0, 3.0)) + 0.3 * fine * hairLod - 0.04) discard;
  }
  if (clothK > 0.0) {
    // broad folds and wear so garments are not one flat colour
    float w = pNoise(vBind.xy * vec2(9.0, 5.0) + vBind.z * 7.0) * 0.6 + pNoise(vBind.xy * 23.0 + vBind.z * 19.0) * 0.4;
    diffuseColor.rgb *= mix(1.0, 0.8 + 0.4 * w, clothK);
  }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 side = normalize(cross(up, normal) + 1e-4);
    normal = normalize(normal + side * hairK * (strand - 0.5) * 1.1);
    if (clothK > 0.0) {
      // drape: soft diagonal wrinkles
      float e = 0.012;
      vec2 q = vec2(vBind.x + vBind.z * 0.8, vBind.y * 0.75 + vBind.x * 0.35) * 17.0;
      float c0 = pNoise(q);
      vec2 dn = vec2(pNoise(q + vec2(0.25, 0.0)) - c0, pNoise(q + vec2(0.0, 0.25)) - c0);
      normal = normalize(normal - (side * dn.x + up * dn.y) * 0.75 * clothK);
    }
  }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max( roughness * vPbr.x, 0.04 );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vPbr.y;');
  };
  m.customProgramCacheKey = (): string => 'people-pbr-v2';
}

/* ------------------------------------------------------------------ */
/* Bicycle spokes                                                      */
/* ------------------------------------------------------------------ */

function drawSpokes(blur: number, n: number): HTMLCanvasElement {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  g.clearRect(0, 0, S, S);
  const c = S / 2;
  g.translate(c, c);
  if (blur > 0) {
    // spinning: a faint grey haze with a hint of radial streaks
    const grad = g.createRadialGradient(0, 0, S * 0.04, 0, 0, S * 0.49);
    grad.addColorStop(0, 'rgba(170,172,176,0.6)');
    grad.addColorStop(0.15, 'rgba(170,172,176,0.36)');
    grad.addColorStop(1, 'rgba(170,172,176,0.22)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, S * 0.49, 0, Math.PI * 2);
    g.fill();
    // a few soft radial glints: light catching spokes mid-blur
    g.strokeStyle = 'rgba(200,202,206,0.22)';
    g.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      g.beginPath();
      g.moveTo(Math.cos(a) * S * 0.06, Math.sin(a) * S * 0.06);
      g.lineTo(Math.cos(a) * S * 0.48, Math.sin(a) * S * 0.48);
      g.stroke();
    }
  } else {
    g.strokeStyle = 'rgba(176,178,182,1)';
    g.lineWidth = 2.4;
    for (let i = 0; i < n; i++) {
      // tangential lacing: spokes leave the hub flange off-centre
      const a = (i / n) * Math.PI * 2;
      const side = i % 2 ? 1 : -1;
      const hx = Math.cos(a + side * 0.5) * S * 0.05;
      const hy = Math.sin(a + side * 0.5) * S * 0.05;
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(Math.cos(a) * S * 0.49, Math.sin(a) * S * 0.49);
      g.stroke();
    }
  }
  return cv;
}

/** Spoke-disc materials: [static, spinning]. Alpha-to-coverage under MSAA keeps thin spokes stable. */
export function spokeMaterials(): THREE.MeshStandardMaterial[] {
  if (spokeMats) return spokeMats;
  spokeMats = [0, 1].map((blur) => {
    const tex: THREE.Texture =
      typeof document === 'undefined'
        ? new THREE.DataTexture(new Uint8Array([176, 178, 182, 255]), 1, 1)
        : new THREE.CanvasTexture(drawSpokes(blur, 32));
    tex.needsUpdate = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const m = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.8,
      transparent: blur > 0,
      alphaTest: blur > 0 ? 0 : 0.25,
      alphaToCoverage: blur === 0,
      depthWrite: blur === 0,
      side: THREE.DoubleSide,
    });
    m.name = blur ? 'spokes-blur' : 'spokes';
    return m;
  });
  return spokeMats;
}
