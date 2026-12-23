/**
 * CN Tower (553.3 m). Built to the published heights:
 *  - post-tensioned concrete shaft: a hexagonal core with three tapering
 *    wings (Y plan, ~57 m tip to tip at grade) that slim down into the main
 *    pod; glass elevator strips run up the valleys between the wings;
 *  - main pod 322–365 m: concrete flare, the light radome "donut" (~338 m),
 *    the outward-sloping LookOut window band (342–351 m), the 360 Restaurant
 *    band, the EdgeWalk ledge (356 m) with its overhead rail, concrete cap;
 *  - upper hexagonal shaft to the SkyPod (447 m) and its window ring;
 *  - the stepped 102 m antenna to 553 m with red aircraft beacons.
 * Warm grey slip-formed concrete by day; at night an LED wash (red shaft,
 * white uplight under both pods), lit observation windows and blinking
 * beacons.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/math';
import { canvas, tex } from '../materials';

const H_TOTAL = 553.3;

/* ------------------------------------------------------------------ */
/* textures                                                            */
/* ------------------------------------------------------------------ */

/** Slip-formed concrete: faint vertical streaks + horizontal pour lines (tile 24 m x 48 m). */
function concreteTex(): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const [c, g] = canvas(W, H);
  g.fillStyle = 'rgb(186,181,171)';
  g.fillRect(0, 0, W, H);
  const rng = mulberry32(553);
  // vertical weathering streaks (rain runs down the shaft)
  for (let i = 0; i < 140; i++) {
    const x = rng() * W;
    const w = 1 + rng() * 5;
    const a = 0.03 + rng() * 0.06;
    const dark = rng() < 0.7;
    const grad = g.createLinearGradient(0, 0, 0, H);
    const col = dark ? '70,66,60' : '225,222,214';
    grad.addColorStop(0, `rgba(${col},0)`);
    grad.addColorStop(0.3 + rng() * 0.4, `rgba(${col},${a})`);
    grad.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.fillRect(x, 0, w, H);
  }
  // horizontal slip-form pour bands every ~1.5 m (32 px = 3 m)
  for (let y = 0; y < H; y += 16) {
    g.fillStyle = `rgba(90,86,80,${0.03 + rng() * 0.04})`;
    g.fillRect(0, y, W, 1);
  }
  // blotchy tone variation
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '120,115,108' : '210,206,198'},${0.02 + rng() * 0.03})`;
    g.beginPath();
    g.ellipse(rng() * W, rng() * H, 4 + rng() * 20, 4 + rng() * 30, 0, 0, Math.PI * 2);
    g.fill();
  }
  const t = tex(c, { aniso: 8 });
  t.repeat.set(1 / 24, 1 / 48);
  return t;
}

/** Radome fabric panels: light grey with faint seams. */
function radomeTex(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 64);
  g.fillStyle = 'rgb(214,214,209)';
  g.fillRect(0, 0, 256, 64);
  for (let x = 0; x < 256; x += 8) {
    g.fillStyle = 'rgba(120,120,118,0.18)';
    g.fillRect(x, 0, 1, 64);
  }
  g.fillStyle = 'rgba(255,255,255,0.15)';
  g.fillRect(0, 20, 256, 10);
  const t = tex(c, { aniso: 8 });
  return t;
}

/* ------------------------------------------------------------------ */
/* geometry helpers                                                    */
/* ------------------------------------------------------------------ */

type Outline = (y: number) => Array<[number, number]>;

/**
 * Loft a closed outline through a list of heights. Sides are flat-shaded
 * around the perimeter (crisp concrete arrises) and continuous vertically.
 * UVs: u = perimeter distance (m), v = height (m).
 */
function loft(outline: Outline, ys: number[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const rings = ys.map((y) => outline(y));
  const n = rings[0].length;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const nn = new THREE.Vector3();
  for (let j = 0; j < ys.length - 1; j++) {
    const r0 = rings[j];
    const r1 = rings[j + 1];
    const y0 = ys[j];
    const y1 = ys[j + 1];
    let u0 = 0;
    let u1 = 0;
    for (let i = 0; i < n; i++) {
      const p00 = r0[i];
      const p01 = r0[(i + 1) % n];
      const p10 = r1[i];
      const p11 = r1[(i + 1) % n];
      const l0 = Math.hypot(p01[0] - p00[0], p01[1] - p00[1]);
      const l1 = Math.hypot(p11[0] - p10[0], p11[1] - p10[1]);
      // outward face normal (outline is CCW in x/z seen from +y when x east, z south)
      a.set(p01[0] - p00[0], 0, p01[1] - p00[1]);
      b.set(p10[0] - p00[0], y1 - y0, p10[1] - p00[1]);
      nn.crossVectors(b, a).normalize();
      const quad: Array<[number[], number, number]> = [
        [[p00[0], y0, p00[1]], u0, y0],
        [[p01[0], y0, p01[1]], u0 + l0, y0],
        [[p11[0], y1, p11[1]], u1 + l1, y1],
        [[p00[0], y0, p00[1]], u0, y0],
        [[p11[0], y1, p11[1]], u1 + l1, y1],
        [[p10[0], y1, p10[1]], u1, y1],
      ];
      for (const [p, u, v] of quad) {
        pos.push(p[0], p[1], p[2]);
        nrm.push(nn.x, nn.y, nn.z);
        uv.push(u, v);
      }
      u0 += l0;
      u1 += l1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  ensureOutward(g);
  return g;
}

/** Make every triangle's winding match its stored normal. */
function ensureOutward(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    A.fromBufferAttribute(p, i);
    B.fromBufferAttribute(p, i + 1).sub(A);
    C.fromBufferAttribute(p, i + 2).sub(A);
    const f = B.cross(C);
    if (f.x * n.getX(i) + f.y * n.getY(i) + f.z * n.getZ(i) < 0) {
      for (const attr of [p, n, uv]) {
        for (let k = 0; k < attr.itemSize; k++) {
          const t = attr.getComponent(i + 1, k);
          attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
          attr.setComponent(i + 2, k, t);
        }
      }
    }
  }
}

/** Lathe from (r, y) profile points; UV v = arc length (m), u = circumference (m). */
function lathe(profile: Array<[number, number]>, segs = 64): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, segs);
  // metre UVs
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  let acc = 0;
  const arc: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    acc += pts[i].distanceTo(pts[i - 1]);
    arc.push(acc);
  }
  const rMax = Math.max(...profile.map((p) => p[0]));
  for (let i = 0; i < uv.count; i++) {
    const seg = Math.round(uv.getX(i) * segs);
    const j = Math.round(uv.getY(i) * (pts.length - 1));
    uv.setXY(i, (seg / segs) * Math.PI * 2 * rMax, arc[Math.min(j, arc.length - 1)]);
  }
  return g;
}

/** Y-plan shaft outline at height y: hexagonal core plus three tapering wings. */
function shaftOutline(y: number): Array<[number, number]> {
  const t = Math.min(1, Math.max(0, y / 335));
  // wing tip distance from the centre: ~33 m at grade, the ribs fade into the core under the pod
  const tipR = 8.9 + 24.1 * Math.pow(1 - t, 1.32);
  const halfW = 3.7 + 1.9 * (1 - t); // wing half-thickness
  const coreR = 6.9 + 1.6 * (1 - t); // core hexagon circumradius
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / 3; // wing 0 points north (-z)
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    const vx = -uz;
    const vz = ux;
    // root where the wing side meets the core
    const root = Math.sqrt(Math.max(0, coreR * coreR - halfW * halfW)) * 0.92;
    // order: root(-v) → tip(-v) → tip(+v) → root(+v) → valley
    const chamf = 0.9;
    pts.push([ux * root - vx * halfW, uz * root - vz * halfW]);
    pts.push([ux * (tipR - chamf) - vx * halfW, uz * (tipR - chamf) - vz * halfW]);
    pts.push([ux * tipR - vx * (halfW - chamf), uz * tipR - vz * (halfW - chamf)]);
    pts.push([ux * tipR + vx * (halfW - chamf), uz * tipR + vz * (halfW - chamf)]);
    pts.push([ux * (tipR - chamf) + vx * halfW, uz * (tipR - chamf) + vz * halfW]);
    pts.push([ux * root + vx * halfW, uz * root + vz * halfW]);
    // valley: a hex face of the core between this wing and the next
    const av = a + Math.PI / 3;
    const inR = coreR * Math.cos(Math.PI / 6);
    const fx = Math.cos(av);
    const fz = Math.sin(av);
    const half = coreR * 0.5 * 0.9;
    pts.push([fx * inR + fz * half, fz * inR - fx * half]);
    pts.push([fx * inR - fz * half, fz * inR + fx * half]);
  }
  // ensure consistent (counter-clockwise in x,z) ordering
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    area += x0 * z1 - x1 * z0;
  }
  return area < 0 ? pts.reverse() : pts;
}

function hexOutline(r: number, rot = 0): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = rot + (i * Math.PI) / 3;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/* ------------------------------------------------------------------ */
/* build                                                               */
/* ------------------------------------------------------------------ */

export interface CnTowerHandle {
  group: THREE.Group;
  setNight(f: number): void;
}

export function buildCnTower(parent: THREE.Group, x: number, z: number): CnTowerHandle {
  const group = new THREE.Group();
  group.name = 'cnTower';
  group.position.set(x, 0, z);

  const concrete = new THREE.MeshStandardMaterial({ color: 0xf4f0ea, map: concreteTex(), roughness: 0.88, metalness: 0, emissive: new THREE.Color(0xff1e1e), emissiveIntensity: 0 });
  const concreteCap = new THREE.MeshStandardMaterial({ color: 0xa9a49a, roughness: 0.85, metalness: 0, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0 });
  const radome = new THREE.MeshStandardMaterial({ color: 0xd2d2ce, map: radomeTex(), roughness: 0.7, metalness: 0, emissive: new THREE.Color(0xfff4e8), emissiveIntensity: 0 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x15191d, roughness: 0.12, metalness: 0.65, emissive: new THREE.Color(0xffc98a), emissiveIntensity: 0 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d9195, roughness: 0.45, metalness: 0.8 });
  const antennaMat = new THREE.MeshStandardMaterial({ color: 0xc9cbca, roughness: 0.5, metalness: 0.35, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0 });
  const elevator = new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 0.15, metalness: 0.6, emissive: new THREE.Color(0xfff0d0), emissiveIntensity: 0 });

  /* ---- main shaft (Y plan) ---- */
  const ys: number[] = [];
  for (let y = 0; y <= 335; y += y < 40 ? 4 : 12) ys.push(y);
  if (ys[ys.length - 1] !== 335) ys.push(335);
  const shaft = loft(shaftOutline, ys);
  const shaftMesh = new THREE.Mesh(shaft, concrete);
  group.add(shaftMesh);

  // glass elevator strips on the three valley faces
  const elevParts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const av = -Math.PI / 2 + (k * 2 * Math.PI) / 3 + Math.PI / 3;
    const fx = Math.cos(av);
    const fz = Math.sin(av);
    for (let e = -1; e <= 1; e += 2) {
      const outline: Outline = (y) => {
        const t = Math.min(1, y / 335);
        const coreR = 6.9 + 1.6 * (1 - t);
        const inR = coreR * Math.cos(Math.PI / 6) + 0.35;
        const off = e * 1.35;
        const cx = fx * inR + fz * off;
        const cz = fz * inR - fx * off;
        const hw = 0.55;
        const d = 0.5;
        return [
          [cx + fz * hw, cz - fx * hw],
          [cx + fz * hw + fx * d, cz - fx * hw + fz * d],
          [cx - fz * hw + fx * d, cz + fx * hw + fz * d],
          [cx - fz * hw, cz + fx * hw],
        ];
      };
      elevParts.push(loft(outline, [8, 120, 240, 336]));
    }
  }
  group.add(new THREE.Mesh(mergeGeometries(elevParts, false)!, elevator));

  // base: a low podium / entrance pavilion wrapping the legs
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(40, 42, 9, 48), new THREE.MeshStandardMaterial({ color: 0x9c9890, roughness: 0.85 }));
  podium.position.y = 4.5;
  group.add(podium);

  /* ---- main pod ---- */
  // the pod's underside flares out of the shaft over the wing ends
  const flare = lathe([
    [9.9, 312],
    [10.4, 320],
    [11.6, 327],
    [13.6, 332.2],
    [15.4, 335.3],
  ]);
  const radomeProfile: Array<[number, number]> = [];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    radomeProfile.push([15.6 + 3.6 * Math.cos(a), 338.6 + 3.3 * Math.sin(a)]);
  }
  const radomeGeo = lathe(radomeProfile);
  const ledge1 = lathe([
    [15.9, 341.9],
    [16.9, 342.1],
    [16.9, 342.9],
    [16.4, 343.0],
  ]);
  const win1 = lathe([
    [16.4, 343.0],
    [19.1, 350.8],
  ]);
  const ledge2 = lathe([
    [19.1, 350.8],
    [19.7, 351.0],
    [19.7, 351.7],
    [19.3, 351.8],
  ]);
  const win2 = lathe([
    [19.3, 351.8],
    [19.55, 355.3],
  ]);
  const deck = lathe([
    [19.55, 355.3],
    [21.0, 355.5],
    [21.0, 356.3],
    [18.6, 356.5],
  ]);
  const cap = lathe([
    [18.6, 356.5],
    [17.4, 358.2],
    [14.6, 360.6],
    [10.4, 362.8],
    [7.0, 364.4],
    [6.2, 365.0],
  ]);
  group.add(new THREE.Mesh(mergeGeometries([flare, cap], false)!, concreteCap));
  group.add(new THREE.Mesh(radomeGeo, radome));
  group.add(new THREE.Mesh(mergeGeometries([win1, win2], false)!, glass));
  group.add(new THREE.Mesh(mergeGeometries([ledge1, ledge2, deck], false)!, steel));

  // EdgeWalk overhead rail on posts
  const railParts: THREE.BufferGeometry[] = [];
  const ring = new THREE.TorusGeometry(20.4, 0.16, 6, 96);
  ring.rotateX(Math.PI / 2);
  ring.translate(0, 358.7, 0);
  railParts.push(ring);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const post = new THREE.CylinderGeometry(0.09, 0.09, 2.4, 5);
    post.translate(Math.cos(a) * 20.4, 357.5, Math.sin(a) * 20.4);
    railParts.push(post);
  }
  group.add(new THREE.Mesh(mergeGeometries(railParts.map((g) => g.toNonIndexed()), false)!, steel));

  /* ---- upper shaft + SkyPod ---- */
  const upper = loft((y) => hexOutline(6.1 - ((y - 364) / (440 - 364)) * 1.0, Math.PI / 6), [364, 390, 415, 441]);
  group.add(new THREE.Mesh(upper, concrete));
  const skyUnder = lathe([
    [5.2, 440],
    [6.4, 442.2],
    [7.6, 443.6],
  ]);
  const skyWin = lathe([
    [7.6, 443.6],
    [7.9, 449.6],
  ]);
  const skyTop = lathe([
    [7.9, 449.6],
    [8.3, 450.2],
    [7.6, 451.2],
    [5.6, 452.6],
    [3.4, 453.6],
  ]);
  group.add(new THREE.Mesh(mergeGeometries([skyUnder, skyTop], false)!, concreteCap));
  group.add(new THREE.Mesh(skyWin, glass));

  /* ---- antenna: stepped mast with cladding rings ---- */
  const antParts: THREE.BufferGeometry[] = [];
  const segsA: Array<[number, number, number, number]> = [
    [453.5, 481, 2.7, 2.35],
    [481, 509, 1.75, 1.45],
    [509, 532, 1.0, 0.82],
    [532, H_TOTAL - 1.2, 0.5, 0.3],
  ];
  for (const [y0, y1, r0, r1] of segsA) {
    const c = new THREE.CylinderGeometry(r1, r0, y1 - y0, 16, 1);
    c.translate(0, (y0 + y1) / 2, 0);
    antParts.push(c.toNonIndexed());
    const collar = new THREE.CylinderGeometry(r0 + 0.25, r0 + 0.25, 0.9, 16, 1);
    collar.translate(0, y0 + 0.45, 0);
    antParts.push(collar.toNonIndexed());
  }
  // segment banding (antenna panels read as rings from below)
  for (let y = 458; y < 530; y += 4.6) {
    const r = y < 481 ? 2.4 + (481 - y) * 0.012 : y < 509 ? 1.5 + (509 - y) * 0.01 : 0.85;
    const band = new THREE.CylinderGeometry(r + 0.06, r + 0.06, 0.35, 16, 1);
    band.translate(0, y, 0);
    antParts.push(band.toNonIndexed());
  }
  group.add(new THREE.Mesh(mergeGeometries(antParts, false)!, antennaMat));

  /* ---- aircraft beacons (red, blinking at night) ---- */
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0, depthWrite: false, fog: true });
  const beaconGeo = new THREE.SphereGeometry(0.9, 8, 6);
  const beaconPos: Array<[number, number, number]> = [[0, H_TOTAL + 0.3, 0]];
  for (const [y, r] of [[531, 1.05], [508, 1.8], [480, 2.8], [453, 5.8], [365.5, 6.6]] as Array<[number, number]>) {
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.4;
      beaconPos.push([Math.cos(a) * r, y, Math.sin(a) * r]);
    }
  }
  const beacons = new THREE.InstancedMesh(beaconGeo, beaconMat, beaconPos.length);
  const m4 = new THREE.Matrix4();
  beaconPos.forEach((p, i) => {
    const s = i === 0 ? 1.6 : 1;
    m4.makeScale(s, s, s).setPosition(p[0], p[1], p[2]);
    beacons.setMatrixAt(i, m4);
  });
  beacons.frustumCulled = false;
  beacons.renderOrder = 6;
  group.add(beacons);

  // nothing in the tower casts into the player's shadow camera (it is >1 km away)
  group.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });

  let night = 0;
  const t0 = performance.now();
  beacons.onBeforeRender = () => {
    const t = (performance.now() - t0) / 1000;
    // FAA-style slow red flash (~30 per minute), soft rise/fall
    const ph = (t * 0.5) % 1;
    const flash = ph < 0.45 ? Math.sin((ph / 0.45) * Math.PI) : 0;
    beaconMat.opacity = night * (0.25 + 0.75 * flash);
  };

  parent.add(group);
  return {
    group,
    setNight(f: number): void {
      night = f;
      // LED wash: red shaft, white uplight on the pod undersides and antenna
      concrete.emissiveIntensity = f * 0.55;
      concreteCap.emissiveIntensity = f * 0.42;
      radome.emissiveIntensity = f * 0.75;
      glass.emissiveIntensity = f * 0.9;
      antennaMat.emissiveIntensity = f * 0.35;
      elevator.emissiveIntensity = f * 0.5;
    },
  };
}
