/**
 * Procedural wheels: a lathed tire with a bulged sidewall, rounded
 * shoulders and circumferential tread grooves; an alloy rim with a
 * concave multi-spoke face (extruded window cut-outs, chamfered spokes,
 * machined face vs painted pockets), barrel, flange, centre cap and lug
 * nuts; a vented brake disc that turns with the wheel and a caliper that
 * does not. All parts use the shared detail atlas (one material). Geometry
 * faces +x (outboard); the factory mirrors it for the other side.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cellUV, regionUV, type CellName } from './carMaterials';
import { roundPoly } from './clip';
import type { WheelSpec } from './designs';
import type { ShellRes } from './shell';

export interface WheelGeo {
  /** Spinning part: tire + rim + disc. */
  wheel: THREE.BufferGeometry;
  /** Non-spinning caliper (null at low LOD). */
  caliper: THREE.BufferGeometry | null;
}

const cache = new Map<string, WheelGeo>();
export let DEBUG_PARTS: number[] | null = null;
export function debugParts(on: boolean): void {
  DEBUG_PARTS = on ? [] : null;
}

type RimFinish = 'silver' | 'machined' | 'gunmetal' | 'black' | 'steel';

/** Set every uv of a geometry to one palette cell. */
function paintCell(g: THREE.BufferGeometry, cell: CellName): THREE.BufferGeometry {
  const [u, v] = cellUV(cell);
  const n = g.getAttribute('position').count;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Remove triangles facing −z (an extrusion's hidden back cap, before rotation). */
function dropBackFaces(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const uvA = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const keep: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const nz = (nrm.getZ(i) + nrm.getZ(i + 1) + nrm.getZ(i + 2)) / 3;
    if (nz > -0.95) keep.push(i, i + 1, i + 2);
  }
  const out = new THREE.BufferGeometry();
  const P = new Float32Array(keep.length * 3);
  const N = new Float32Array(keep.length * 3);
  const U = new Float32Array(keep.length * 2);
  keep.forEach((src, k) => {
    P.set([pos.getX(src), pos.getY(src), pos.getZ(src)], k * 3);
    N.set([nrm.getX(src), nrm.getY(src), nrm.getZ(src)], k * 3);
    if (uvA) U.set([uvA.getX(src), uvA.getY(src)], k * 2);
  });
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  return out;
}

function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
  if (!ng.getAttribute('normal')) ng.computeVertexNormals();
  return ng;
}

/**
 * Custom lathe around the x axis: profile points (x, r); uv from a
 * callback (profile index, angle fraction) so tread/sidewall map into the
 * right atlas regions. Normals from the profile tangent (smooth unless
 * `sharp` marks a corner index).
 */
function lathe(
  prof: Array<[number, number]>,
  seg: number,
  uvOf: (i: number, a: number) => [number, number],
  sharp: Set<number> = new Set(),
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const n = prof.length;
  // profile normals (in x/r plane) per point, split at sharp corners
  const segN: Array<[number, number]> = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = prof[i + 1][0] - prof[i][0];
    const dr = prof[i + 1][1] - prof[i][1];
    const l = Math.hypot(dx, dr) || 1;
    // outward normal of a profile running in +x: (−dr, dx)/l
    segN.push([-dr / l, dx / l]);
  }
  const ptN = (i: number, s: number): [number, number] => {
    // normal at point i for use in segment s
    if (sharp.has(i) || i === 0 || i === n - 1) return segN[s];
    const a = segN[i - 1];
    const b = segN[i];
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
  };
  for (let s = 0; s < n - 1; s++) {
    const n0 = ptN(s, s);
    const n1 = ptN(s + 1, s);
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      const quad: Array<[number, number, [number, number], number]> = [
        [s, a0, n0, k / seg],
        [s, a1, n0, (k + 1) / seg],
        [s + 1, a1, n1, (k + 1) / seg],
        [s + 1, a0, n1, k / seg],
      ];
      const P = quad.map(([i, a, nn, af]) => {
        const [x, r] = prof[i];
        const c = Math.cos(a);
        const sn = Math.sin(a);
        return { p: [x, r * c, r * sn], n: [nn[0], nn[1] * c, nn[1] * sn], uv: uvOf(i, af) };
      });
      for (const idx of [0, 1, 2, 0, 2, 3]) {
        pos.push(...P[idx].p);
        nrm.push(...P[idx].n);
        uv.push(...P[idx].uv);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function tireGeo(spec: WheelSpec, seg: number, detailed: boolean): THREE.BufferGeometry {
  const { R, w, rim } = spec;
  const h = R - rim;
  const hw = w / 2;
  // half profile from the outer bead (x = +hw) to the tread centre; mirrored
  const side: Array<[number, number]> =
    seg >= 24
      ? [
          [hw - 0.012, rim + 0.004],
          [hw - 0.003, rim + h * 0.15],
          [hw + 0.006, rim + h * 0.5],
          [hw - 0.002, rim + h * 0.8],
          [hw - 0.022, R - 0.006],
          [hw - 0.045, R],
        ]
      : [
          [hw - 0.012, rim + 0.004],
          [hw + 0.006, rim + h * 0.5],
          [hw - 0.018, R - 0.008],
          [hw - 0.045, R],
        ];
  const tread: Array<[number, number]> = [];
  if (detailed) {
    // three circumferential grooves
    const g = [-0.04, 0.04];
    let x = hw - 0.045;
    tread.push([x, R]);
    for (const gx of [...g].reverse()) {
      tread.push([gx + 0.006, R - 0.0005]);
      tread.push([gx + 0.004, R - 0.008]);
      tread.push([gx - 0.004, R - 0.008]);
      tread.push([gx - 0.006, R - 0.0005]);
    }
    x = -(hw - 0.045);
    tread.push([x, R]);
  } else {
    tread.push([hw - 0.045, R], [0, R + 0.001], [-(hw - 0.045), R]);
  }
  const prof: Array<[number, number]> = [
    ...side.slice(0, -1),
    ...tread,
    ...side
      .slice(0, -1)
      .reverse()
      .map(([x, r]) => [-x, r] as [number, number]),
  ];
  // profile runs from outboard bead to inboard bead (decreasing x): reverse for outward normals
  prof.reverse();
  const ns = side.length - 1;
  const nt = tread.length;
  const sharp = new Set<number>();
  if (detailed) for (let i = ns + 1; i < ns + nt - 1; i++) sharp.add(i);
  const tireRegion = (i: number, a: number): [number, number] => {
    // i indexes the reversed profile: [0, ns) inboard side, [ns, ns+nt) tread, rest outboard
    if (i < ns) return regionUV('tire', a, 0.0);
    if (i >= ns + nt) return regionUV('tire', a, (prof[i][1] - rim) / h);
    return regionUV('tread', a, (i - ns) / Math.max(1, nt - 1));
  };
  return lathe(prof, seg, tireRegion, sharp);
}

/** 2-D window outlines (between spokes) for the rim face, in the y/z plane. */
function rimWindows(spec: WheelSpec, faceR: number, curveSeg: number): THREE.Path[] {
  const N = spec.spokes;
  const r1 = faceR * 0.36;
  const r2 = faceR * 0.9;
  const out: THREE.Path[] = [];
  const style = spec.style;
  const spokeW = style === 'blade' ? 0.018 : style === 'twin' ? 0.02 : style === 'truck' ? 0.034 : 0.026;
  const mk = (aMid: number, halfSpan: number, rIn: number, rOut: number, wSpoke: number, round: number): THREE.Path => {
    const pts: Array<[number, number]> = [];
    const n = 2;
    const edge = (r: number): number => halfSpan - Math.asin(Math.min(0.9, wSpoke / 2 / r));
    // left spoke edge outward
    for (let i = 0; i <= n; i++) {
      const r = rIn + ((rOut - rIn) * i) / n;
      const a = aMid - edge(r);
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    // outer arc
    const aL = aMid - edge(rOut);
    const aR = aMid + edge(rOut);
    for (let i = 1; i < n; i++) {
      const a = aL + ((aR - aL) * i) / n;
      pts.push([Math.cos(a) * rOut, Math.sin(a) * rOut]);
    }
    for (let i = n; i >= 0; i--) {
      const r = rIn + ((rOut - rIn) * i) / n;
      const a = aMid + edge(r);
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const rp = roundPoly(pts, round, 2);
    const p = new THREE.Path();
    rp.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    return p;
  };
  if (style === 'split') {
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      out.push(mk(a + Math.PI / N, Math.PI / N, r1, r2, spokeW * 2.1, 0.012));
      // slot splitting each spoke from mid radius out
      out.push(mk(a, 0.075, faceR * 0.52, r2 - 0.004, 0.022, 0.006));
    }
  } else if (style === 'twin') {
    for (let i = 0; i < N * 2; i++) {
      const a = (i / (N * 2)) * Math.PI * 2;
      const big = i % 2 === 0;
      out.push(mk(a + Math.PI / (N * 2), Math.PI / (N * 2), big ? r1 : faceR * 0.5, r2, spokeW, 0.01));
    }
  } else if (style === 'steel') {
    // steel wheel: small round vent holes
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const p = new THREE.Path();
      p.absellipse(Math.cos(a) * faceR * 0.62, Math.sin(a) * faceR * 0.62, faceR * 0.11, faceR * 0.07, 0, Math.PI * 2, false, a);
      out.push(p);
    }
  } else {
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      out.push(mk(a + Math.PI / N, Math.PI / N, r1, r2, spokeW, style === 'truck' ? 0.02 : 0.01));
    }
  }
  return out;
}

function rimFaceGeo(spec: WheelSpec, finish: RimFinish, curveSeg: number, faceX: number): THREE.BufferGeometry {
  const faceR = spec.rim - 0.012;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, faceR, 0, Math.PI * 2, false);
  shape.holes.push(...rimWindows(spec, faceR, curveSeg));
  const depth = spec.style === 'steel' ? 0.006 : 0.022;
  const bevel = spec.style === 'steel' ? 0.002 : 0.006;
  // only the hero level gets the chamfered (bevelled) spoke edges
  const hero = curveSeg >= 3;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: hero ? depth : depth + bevel,
    bevelEnabled: hero,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: hero ? 18 : 12,
  });
  const g = dropBackFaces(clean(geo));
  // extrude axis z → wheel axis x (front cap faces +x), then dish: hub sits deeper
  g.rotateY(Math.PI / 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const concave = spec.style === 'steel' ? 0.035 : spec.style === 'truck' ? 0.01 : 0.03;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(y, z) / faceR;
    pos.setX(i, pos.getX(i) + faceX - depth - concave * Math.pow(Math.max(0, 1 - r), 1.4));
  }
  g.computeVertexNormals();
  // analytic normals on the dished front cap (avoids faceting on the machined face)
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 3) {
    const nx = (nrm.getX(i) + nrm.getX(i + 1) + nrm.getX(i + 2)) / 3;
    if (nx < 0.75) continue;
    for (let k = 0; k < 3; k++) {
      const y = pos.getY(i + k);
      const z = pos.getZ(i + k);
      const rho = Math.hypot(y, z) || 1e-6;
      const r = rho / faceR;
      const fp = (concave * 1.4 * Math.pow(Math.max(0, 1 - r), 0.4)) / faceR;
      const l = Math.hypot(1, fp);
      nrm.setXYZ(i + k, 1 / l, (-fp * y) / rho / l, (-fp * z) / rho / l);
    }
  }
  // machined face (cap, normal ≈ +x) vs painted pocket walls
  const uv = new Float32Array(pos.count * 2);
  const faceCell: CellName =
    finish === 'machined' ? 'rimMachined' : finish === 'gunmetal' ? 'rimGunmetal' : finish === 'black' ? 'rimBlack' : finish === 'steel' ? 'rimSteel' : 'rimSilver';
  const wallCell: CellName = finish === 'machined' ? 'rimGunmetal' : finish === 'silver' ? 'rimSilver' : faceCell;
  const fu = cellUV(faceCell);
  const wu = cellUV(wallCell);
  for (let i = 0; i < pos.count; i += 3) {
    const nx = (nrm.getX(i) + nrm.getX(i + 1) + nrm.getX(i + 2)) / 3;
    const c = nx > 0.82 ? fu : wu;
    for (let k = 0; k < 3; k++) {
      uv[(i + k) * 2] = c[0];
      uv[(i + k) * 2 + 1] = c[1];
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Brake disc (vented rotor face + hat), turning with the wheel. */
function discGeo(spec: WheelSpec, seg: number, x: number): THREE.BufferGeometry {
  const rD = Math.min(spec.rim - 0.035, spec.rim * 0.82);
  const parts: THREE.BufferGeometry[] = [];
  const ring = new THREE.RingGeometry(0.05, rD, seg, 1);
  ring.rotateY(Math.PI / 2);
  ring.translate(x, 0, 0);
  const rp = ring.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(rp.count * 2);
  for (let i = 0; i < rp.count; i++) {
    const [u, v] = regionUV('disc', 0.5 + rp.getZ(i) / (2 * rD), 0.5 + rp.getY(i) / (2 * rD));
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  ring.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  parts.push(clean(ring));
  // disc edge (rotor thickness)
  const edge = new THREE.CylinderGeometry(rD, rD, 0.026, seg, 1, true);
  edge.rotateZ(Math.PI / 2);
  edge.translate(x - 0.013, 0, 0);
  parts.push(paintCell(clean(edge), 'disc'));
  return mergeGeometries(parts, false)!;
}

function caliperGeo(spec: WheelSpec, x: number, red: boolean, hero: boolean): THREE.BufferGeometry {
  const rD = Math.min(spec.rim - 0.035, spec.rim * 0.82);
  // curved body hugging the rotor edge, behind the axle and a little above
  const shape = new THREE.Shape();
  // shape x maps to wheel −z after the rotation: small angles = behind the axle, above it
  const a0 = Math.PI * 0.06;
  const a1 = Math.PI * 0.36;
  const rIn = rD - 0.045;
  const rOut = rD + 0.014;
  shape.absarc(0, 0, rOut, a0, a1, false);
  shape.absarc(0, 0, rIn, a1, a0, true);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: hero ? 6 : 4 });
  const g = clean(geo);
  // shape plane is (y, z) after rotation: shape x → wheel z (forward), shape y → up
  g.rotateY(Math.PI / 2);
  g.translate(x - 0.066, 0, 0);
  g.computeVertexNormals();
  return paintCell(g, red ? 'caliperRed' : 'caliper');
}

/**
 * Build (cached) wheel geometry. `finish` picks the rim colourway.
 */
export function wheelGeometry(spec: WheelSpec, res: ShellRes, finish: RimFinish = 'silver', redCaliper = false): WheelGeo {
  const key = `${spec.R}|${spec.w}|${spec.rim}|${spec.spokes}|${spec.style}|${res}|${finish}|${redCaliper}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const seg = res === 'hero' ? 32 : res === 'lod0' ? 18 : 12;
  const curveSeg = res === 'hero' ? 4 : res === 'lod0' ? 2 : 1;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(clean(tireGeo(spec, seg, res === 'hero')));
  const hw = spec.w / 2;
  const faceX = hw - 0.018;
  // barrel + flange (lathe): outer flange lip rolls over the tire bead
  const fl: Array<[number, number]> = [
    [hw - 0.016, spec.rim - 0.004],
    [hw - 0.004, spec.rim + 0.008],
    [hw + 0.006, spec.rim - 0.002],
    [hw - 0.004, spec.rim - 0.016],
  ];
  const rimCell: CellName = finish === 'black' ? 'rimBlack' : finish === 'gunmetal' ? 'rimGunmetal' : finish === 'steel' ? 'rimSteel' : 'rimSilver';
  const flange = lathe(fl, seg, () => cellUV(rimCell));
  // barrel interior is seen through the spokes: darker, use the steel cell on the inner surface
  parts.push(clean(flange));
  // barrel (inward-facing: profile runs −x at constant radius)
  const bg = lathe(
    [
      [hw - 0.016, spec.rim - 0.016],
      [-hw + 0.016, spec.rim - 0.016],
    ],
    seg,
    () => cellUV('rimSteel'),
  );
  parts.push(bg);
  // the far LOD drops the split-spoke slots
  parts.push(rimFaceGeo(res !== 'hero' && spec.style === 'split' ? { ...spec, style: 'blade' } : spec, finish, curveSeg, faceX));
  // centre cap + lug nuts
  const capR = spec.rim * 0.2;
  const cap = new THREE.CylinderGeometry(capR, capR * 1.04, 0.012, Math.max(12, seg / 2));
  cap.rotateZ(-Math.PI / 2);
  cap.translate(faceX - 0.02, 0, 0);
  const capG = clean(cap);
  const cpos = capG.getAttribute('position') as THREE.BufferAttribute;
  const cuv = new Float32Array(cpos.count * 2);
  for (let i = 0; i < cpos.count; i++) {
    const [u, v] = regionUV('badge', 0.5 + cpos.getZ(i) / (2 * capR), 0.5 + cpos.getY(i) / (2 * capR));
    cuv[i * 2] = u;
    cuv[i * 2 + 1] = v;
  }
  capG.setAttribute('uv', new THREE.BufferAttribute(cuv, 2));
  parts.push(capG);
  if (res === 'hero') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const nut = new THREE.CylinderGeometry(0.0105, 0.0105, 0.02, 6);
      nut.rotateZ(-Math.PI / 2);
      nut.translate(faceX - 0.008, Math.cos(a) * spec.rim * 0.3, Math.sin(a) * spec.rim * 0.3);
      parts.push(paintCell(clean(nut), 'lug'));
    }
  }
  parts.push(discGeo(spec, seg / 2, faceX - 0.065));
  if (DEBUG_PARTS) DEBUG_PARTS.push(...parts.map((g) => g.getAttribute('position').count / 3));
  const wheel = mergeGeometries(parts.map(clean), false)!;
  wheel.computeBoundingSphere();
  const out: WheelGeo = {
    wheel,
    caliper: res === 'lod1' ? null : caliperGeo(spec, faceX - 0.036, redCaliper, res === 'hero'),
  };
  cache.set(key, out);
  return out;
}

export type { RimFinish };
