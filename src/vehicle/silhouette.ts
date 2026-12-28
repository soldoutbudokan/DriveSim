/**
 * The far level of every passenger design: a ~400-triangle loft of the
 * design's own hard lines (nose, cowl, roof, belt, glass), drawn in one call
 * with baked part colours and the paint colour applied where marked.
 */

import * as THREE from 'three';
import type { Design } from './designs';

const cache = new Map<Design, THREE.BufferGeometry>();

/** Low-poly loft of the design's own hard lines; one draw, vertex colours, paint marked white. */
export function silhouette(d: Design): THREE.BufferGeometry {
  const hit = cache.get(d);
  if (hit) return hit;
  const s = d.shell;
  const pos: number[] = [];
  const col: number[] = [];
  const paintMask: number[] = [];
  const BODY = [1, 1, 1, 1];
  const GLASS = [0.012, 0.016, 0.02, 0];
  const BLACK = [0.012, 0.012, 0.013, 0];
  const tri = (a: number[], b: number[], c: number[], k: number[]): void => {
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      col.push(k[0], k[1], k[2]);
      paintMask.push(k[3]);
    }
  };
  const quad = (a: number[], b: number[], c: number[], e: number[], k: number[]): void => {
    tri(a, b, c, k);
    tri(a, c, e, k);
  };
  const zs = new Set<number>([s.L / 2 - 0.01, s.L / 2 - 0.12, s.L / 2 - 0.4, -s.L / 2 + 0.01, -s.L / 2 + 0.12, -s.L / 2 + 0.35, ...s.windshield, ...s.backlight, ...s.dlo]);
  for (let z = -s.L / 2 + 0.7; z < s.L / 2 - 0.6; z += 0.55) zs.add(z);
  const st = [...zs].sort((a, b) => a - b).filter((z, i, a) => i === 0 || z - a[i - 1] > 0.03);
  const ring = (z: number): number[][] => {
    const end = Math.max(0, Math.abs(z) - (s.L / 2 - 0.45)) / 0.45;
    const hw = s.hw.at(z) - 0.2 * end * end;
    const top = s.top.at(z);
    const belt = Math.min(s.belt.at(z), top - 0.004);
    const rail = Math.min(Math.max(s.rail.at(z), belt + 0.002), top - 0.002);
    const cab = rail > belt + 0.03;
    const sill = Math.min(s.sill.at(z), belt - 0.05);
    return [
      [hw - 0.05, sill, z],
      [hw, Math.min(Math.max(s.bulge.at(z), sill + 0.02), belt - 0.01), z],
      [hw - s.beltIn.at(z), belt, z],
      [hw - (cab ? s.railIn.at(z) : s.beltIn.at(z) + 0.02), rail, z],
      [Math.max(0.05, hw - s.edgeIn.at(z)), Math.max(rail, top - s.edgeDrop.at(z)), z],
      [0, top, z],
    ];
  };
  const inR = (z: number, r: [number, number]): boolean => z > Math.min(...r) + 0.01 && z < Math.max(...r) - 0.01;
  const flip = (p: number[]): number[] => [-p[0], p[1], p[2]];
  for (let i = 0; i + 1 < st.length; i++) {
    const A = ring(st[i]);
    const B = ring(st[i + 1]);
    const zm = (st[i] + st[i + 1]) / 2;
    for (let j = 0; j < 5; j++) {
      let k = BODY;
      if (j === 0 && s.cladding) k = BLACK;
      if (j === 2 && inR(zm, s.dlo)) k = GLASS;
      if (j >= 3 && (inR(zm, s.windshield) || inR(zm, s.backlight))) k = GLASS;
      quad(A[j], A[j + 1], B[j + 1], B[j], k);
      quad(flip(B[j]), flip(B[j + 1]), flip(A[j + 1]), flip(A[j]), k);
    }
  }
  // end caps with lamps
  for (const e of [1, -1]) {
    const z = e * (s.L / 2 - 0.005);
    const R = ring(z * 0.998);
    const w = R[1][0];
    const y0 = R[0][1];
    const y1 = R[5][1];
    const q = (x0: number, yy0: number, x1: number, yy1: number, dz: number, k: number[]): void => {
      const a = [x0, yy0, z + e * dz];
      const b = [x1, yy0, z + e * dz];
      const c = [x1, yy1, z + e * dz];
      const f = [x0, yy1, z + e * dz];
      if (e > 0) quad(a, b, c, f, k);
      else quad(b, a, f, c, k);
    };
    q(-w, y0, w, y1, 0, BODY);
    q(-w * 0.6, y0, w * 0.6, y0 + (y1 - y0) * 0.45, 0.006, BLACK);
    q(-0.16, y0 + 0.2, 0.16, y0 + 0.3, 0.012, [0.7, 0.7, 0.68, 0]);
    const lampK = e > 0 ? [0.55, 0.57, 0.6, 0] : [0.3, 0.012, 0.012, 0];
    for (const sx of [1, -1]) {
      const xa = sx * w * 0.62;
      const xb = sx * w * 0.98;
      q(Math.min(xa, xb), y1 - 0.13, Math.max(xa, xb), y1 - 0.02, 0.008, lampK);
    }
  }
  // wheels: dark discs with a pale rim, standing just proud of the body side
  const { R: wr, rim } = d.dress.wheel;
  for (const az of d.dress.axles)
    for (const sx of [1, -1]) {
      const x = sx * (s.hw.at(az) + 0.004);
      const disc = (r: number, xx: number, k: number[]): void => {
        for (let n = 0; n < 12; n++) {
          const a0 = (n / 12) * Math.PI * 2;
          const a1 = ((n + 1) / 12) * Math.PI * 2;
          const p0 = [xx, wr + Math.sin(a0) * r, az + Math.cos(a0) * r];
          const p1 = [xx, wr + Math.sin(a1) * r, az + Math.cos(a1) * r];
          if (sx > 0) tri([xx, wr, az], p1, p0, k);
          else tri([xx, wr, az], p0, p1, k);
        }
      };
      disc(wr + 0.03, x, BLACK);
      disc(rim * 0.92, x + sx * 0.004, [0.24, 0.245, 0.25, 0]);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBase', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPaint', new THREE.Float32BufferAttribute(paintMask, 1));
  g.computeVertexNormals();
  cache.set(d, g);
  return g;
}

export function silhouetteMaterial(color = 0xffffff): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.22, metalness: 0.1, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aBase;\nattribute float aPaint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\n  vColor.rgb = mix( aBase, instanceColor.rgb, aPaint );\n#endif');
  };
  m.customProgramCacheKey = () => 'parked-silhouette';
  return m;
}


const solid = new Map<number, THREE.MeshStandardMaterial>();

/** Same look for a single, non-instanced car in one paint colour. */
export function silhouettePaint(color: number): THREE.MeshStandardMaterial {
  const hit = solid.get(color);
  if (hit) return hit;
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.22, metalness: 0.1, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aBase;\nattribute float aPaint;\nvarying vec4 vSil;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSil = vec4( aBase, aPaint );');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vSil;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix( vSil.rgb, diffuseColor.rgb, vSil.a );');
  };
  m.customProgramCacheKey = () => 'silhouette-paint';
  solid.set(color, m);
  return m;
}
