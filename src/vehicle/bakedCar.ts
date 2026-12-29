/**
 * A whole car as one draw.
 *
 * Beyond a few car lengths the separate paint, trim, glass, lamp and plate
 * materials cannot be told apart, but each still costs a draw per car. Here
 * the lod1 body and its wheels are folded into one mesh whose vertices carry
 * their colour, roughness and metalness (sampled from the detail materials'
 * own textures) and a mask that says where the paint colour applies.
 */

import * as THREE from 'three';
import type { Design } from './designs';
import { passengerGeos } from './passenger';
import { wheelGeometry, type RimFinish } from './wheels';
import { detailMaterial, lampMaterial } from './carMaterials';
import { lampAtlas } from './lampArt';

type RGB = [number, number, number];
interface Sampler {
  (u: number, v: number): RGB;
}

const lin = (b: number): number => {
  const c = b / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const samplers = new Map<THREE.Texture, Sampler>();
/** Read a canvas texture back as linear RGB (raw values when it holds data). */
function sampler(t: THREE.Texture): Sampler {
  const have = samplers.get(t);
  if (have) return have;
  const img = t.image as HTMLCanvasElement;
  const c = document.createElement('canvas');
  const W = (c.width = Math.min(512, img.width));
  const H = (c.height = Math.min(512, img.height));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  const srgb = t.colorSpace === THREE.SRGBColorSpace;
  const f: Sampler = (u, v) => {
    const x = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W)));
    const vv = v - Math.floor(v);
    const y = Math.min(H - 1, Math.max(0, Math.floor((t.flipY ? 1 - vv : vv) * H)));
    const k = (y * W + x) * 4;
    return srgb ? [lin(d[k]), lin(d[k + 1]), lin(d[k + 2])] : [d[k] / 255, d[k + 1] / 255, d[k + 2] / 255];
  };
  samplers.set(t, f);
  return f;
}

const cache = new Map<Design, THREE.BufferGeometry>();

export function bakedCar(d: Design, rim: RimFinish = 'silver'): THREE.BufferGeometry {
  const hit = cache.get(d);
  if (hit) return hit;
  const g = passengerGeos(d, 'lod1');
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const surf: number[] = [];
  const M = new THREE.Matrix4();
  const V = new THREE.Vector3();
  const add = (geo: THREE.BufferGeometry, m: THREE.Matrix4 | null, shade: (u: number, v: number) => { c: RGB; r: number; m: number; paint: number }): void => {
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const idx = geo.index;
    const count = idx ? idx.count : p.count;
    for (let i = 0; i + 2 < count; i += 3) {
      // one shade per triangle, read at its centre: crisp part edges, no bleeding
      const a = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k));
      const u = uv ? (uv.getX(a[0]) + uv.getX(a[1]) + uv.getX(a[2])) / 3 : 0;
      const v = uv ? (uv.getY(a[0]) + uv.getY(a[1]) + uv.getY(a[2])) / 3 : 0;
      const s = shade(u, v);
      for (const k of a) {
        V.fromBufferAttribute(p, k);
        if (m) V.applyMatrix4(m);
        pos.push(V.x, V.y, V.z);
        V.fromBufferAttribute(n, k);
        if (m) V.transformDirection(m);
        nor.push(Math.round(V.x * 127), Math.round(V.y * 127), Math.round(V.z * 127), 0);
        // square-root encoding keeps the darks in eight bits
        col.push(...s.c.map((x) => Math.round(Math.sqrt(Math.min(1, x)) * 255)), s.paint * 255);
        surf.push(Math.round(s.r * 255), Math.round(s.m * 255), 0, 0);
      }
    }
  };
  const det = detailMaterial();
  const dMap = sampler(det.map!);
  const dOrm = sampler(det.roughnessMap!);
  const detail = (u: number, v: number): { c: RGB; r: number; m: number; paint: number } => {
    const o = dOrm(u, v);
    return { c: dMap(u, v), r: o[1], m: o[2], paint: 0 };
  };
  const atlas = lampAtlas(d.name, d.dress.headlamp, d.dress.taillamp);
  const lMap = sampler(lampMaterial(atlas.map, atlas.mask).mat.map ?? atlas.map);
  add(g.paint, null, () => ({ c: [1, 1, 1], r: 0.26, m: 0, paint: 1 }));
  add(g.detail, null, detail);
  add(g.lamp, null, (u, v) => ({ c: lMap(u, v), r: 0.12, m: 0, paint: 0 }));
  add(g.plate, null, () => ({ c: [0.62, 0.64, 0.68], r: 0.45, m: 0, paint: 0 }));
  add(g.glass, null, () => ({ c: [0.012, 0.015, 0.017], r: 0.06, m: 0, paint: 0 }));
  const wheel = wheelGeometry(d.dress.wheel, 'lod1', rim).wheel;
  for (const z of d.dress.axles) {
    for (const s of [1, -1]) {
      const x = s * (z < 0 && d.dress.trackR !== undefined ? d.dress.trackR : d.dress.track);
      add(wheel, M.makeRotationY(s > 0 ? 0 : Math.PI).setPosition(x, d.dress.wheel.R, z).clone(), detail);
    }
  }
  const floor = new THREE.BoxGeometry(d.shell.W * 0.72, 0.05, d.shell.L * 0.86).translate(0, d.dress.wheel.R * 0.85, 0);
  add(floor, null, () => ({ c: [0.01, 0.01, 0.01], r: 0.95, m: 0, paint: 0 }));
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(nor), 4, true));
  out.setAttribute('aCol', new THREE.BufferAttribute(new Uint8Array(col), 4, true));
  out.setAttribute('aSurf', new THREE.BufferAttribute(new Uint8Array(surf), 4, true));
  out.computeBoundingSphere();
  cache.set(d, out);
  return out;
}

const mats = new Map<number, THREE.MeshStandardMaterial>();
/** Material for baked cars; `color` paints a single car, instances use instanceColor. */
export function bakedCarMaterial(color = 0xffffff): THREE.MeshStandardMaterial {
  let m = mats.get(color);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 1 });
  m.name = 'baked-car';
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aCol;\nattribute vec4 aSurf;\nvarying vec4 vCol;\nvarying vec2 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCol = vec4( aCol.rgb * aCol.rgb, aCol.a );\nvSurf = aSurf.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vCol;\nvarying vec2 vSurf;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix( vCol.rgb, diffuseColor.rgb, step( 0.5, vCol.a ) );')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;');
  };
  m.customProgramCacheKey = () => 'baked-car';
  mats.set(color, m);
  return m;
}
