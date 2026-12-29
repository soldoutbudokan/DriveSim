/**
 * The 401 express lanes. The drivable eastbound and westbound roadways are
 * the collectors; between them run five express lanes each way with their own
 * traffic, which is what makes the corridor read as the 401 and not a country
 * freeway. The road itself comes from the same builder as every other road,
 * fed with a private two-road network, so nothing here is drivable and no AI
 * driver, map or lane query ever sees it.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bezier, mulberry32 } from '../core/math';
import { RoadNetwork, type EdgeDef, type NodeDef } from './network';
import { ParkedCars, type Car } from './parkedCars';

const ZE = -492;
const ZW = -588;
const X = 840;
const APEX = 921;
const LANES = 5;
const LANE = 3.7;

const LOOP_E = bezier({ x: X, z: ZE }, { x: APEX, z: ZE }, { x: APEX, z: -540 }, 14).concat(bezier({ x: APEX, z: -540 }, { x: APEX, z: ZW }, { x: X, z: ZW }, 14).slice(1));
const LOOP_W = bezier({ x: -X, z: ZW }, { x: -APEX, z: ZW }, { x: -APEX, z: -540 }, 14).concat(bezier({ x: -APEX, z: -540 }, { x: -APEX, z: ZE }, { x: -X, z: ZE }, 14).slice(1));

export function expressNetwork(): RoadNetwork {
  const none = { control: 'none' as const, noCrosswalk: true };
  const nodes: NodeDef[] = [
    { id: 'XE1', x: -X, z: ZE, ...none },
    { id: 'XE2', x: X, z: ZE, ...none },
    { id: 'XW1', x: X, z: ZW, ...none },
    { id: 'XW2', x: -X, z: ZW, ...none },
  ];
  const road = { lanesF: LANES, lanesB: 0, limit: 100, kind: 'highway' as const, area: 'Highway 401' };
  const edges: EdgeDef[] = [
    { id: 'xE', from: 'XE1', to: 'XE2', name: 'Highway 401 EXPRESS EAST', ...road },
    { id: 'xLoopE', from: 'XE2', to: 'XW1', name: 'Highway 401', ...road, via: LOOP_E.slice(1, -1) },
    { id: 'xW', from: 'XW1', to: 'XW2', name: 'Highway 401 EXPRESS WEST', ...road },
    { id: 'xLoopW', from: 'XW2', to: 'XE1', name: 'Highway 401', ...road, via: LOOP_W.slice(1, -1) },
  ];
  return new RoadNetwork(nodes, edges);
}

/* ---------------- a closed track for the traffic ---------------- */

interface Track {
  x: Float32Array;
  z: Float32Array;
  h: Float32Array;
  n: number;
  len: number;
}
const STEP = 4;

function track(): Track {
  const pts = [{ x: -X, z: ZE }, { x: X, z: ZE }, ...LOOP_E.slice(1), { x: -X, z: ZW }, ...LOOP_W.slice(1, -1)];
  const cum = [0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    cum.push(cum[i] + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const len = cum[pts.length];
  const n = Math.floor(len / STEP);
  const t: Track = { x: new Float32Array(n), z: new Float32Array(n), h: new Float32Array(n), n, len };
  let k = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * len;
    while (cum[k + 1] < s) k++;
    const a = pts[k];
    const b = pts[(k + 1) % pts.length];
    const f = (s - cum[k]) / (cum[k + 1] - cum[k]);
    t.x[i] = a.x + (b.x - a.x) * f;
    t.z[i] = a.z + (b.z - a.z) * f;
  }
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    t.h[i] = Math.atan2(t.x[b] - t.x[a], t.z[b] - t.z[a]);
  }
  return t;
}

/* ---------------- tractor-trailers ---------------- */

function box(w: number, h: number, l: number, x: number, y: number, z: number, c: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, l).translate(x, y, z).toNonIndexed();
  return tint(g, c);
}
function tint(g: THREE.BufferGeometry, c: number): THREE.BufferGeometry {
  const col = new THREE.Color(c);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}

/** 53-foot dry van behind a sleeper tractor; +z forward, cab tinted per instance. */
function rig(): { cab: THREE.BufferGeometry; rest: THREE.BufferGeometry } {
  const cab: THREE.BufferGeometry[] = [];
  const rest: THREE.BufferGeometry[] = [];
  // conventional sleeper tractor (Cascadia proportions), lofted front to back:
  // z, half width, bottom, top, corner exponent
  const loft = (st: Array<[number, number, number, number, number]>, c: number): THREE.BufferGeometry => {
    const N = 28;
    const pos: number[] = [];
    const idx: number[] = [];
    const ring = ([z, w, y0, y1, e]: [number, number, number, number, number]): void => {
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * Math.PI * 2 + Math.PI / 4;
        const cx = Math.cos(t);
        const sy = Math.sin(t);
        pos.push(Math.sign(cx) * Math.abs(cx) ** (2 / e) * w, (y0 + y1) / 2 + (Math.sign(sy) * Math.abs(sy) ** (2 / e) * (y1 - y0)) / 2, z);
      }
    };
    st.forEach(ring);
    const R = N + 1;
    for (let k = 0; k < st.length - 1; k++) for (let i = 0; i < N; i++) idx.push(k * R + i, k * R + i + 1, (k + 1) * R + i, k * R + i + 1, (k + 1) * R + i + 1, (k + 1) * R + i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // flat end caps, with their own vertices so the edge stays crisp
    const body = g.toNonIndexed();
    const P = Array.from(body.attributes.position.array);
    const Nn = Array.from(body.attributes.normal.array);
    for (const [k, f] of [[0, 1], [st.length - 1, -1]] as const) {
      for (let i = 0; i < N; i++) {
        const a = (k * R + (f > 0 ? i + 1 : i)) * 3;
        const b = (k * R + (f > 0 ? i : i + 1)) * 3;
        P.push(0, (st[k][2] + st[k][3]) / 2, st[k][0], pos[a], pos[a + 1], pos[a + 2], pos[b], pos[b + 1], pos[b + 2]);
        for (let q = 0; q < 3; q++) Nn.push(0, 0, -f);
      }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
    return tint(out, c);
  };
  /** Flat panel through four points (counter-clockwise from outside). */
  const quad = (p: number[][], c: number): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([p[0], p[1], p[2], p[0], p[2], p[3]].flat(), 3));
    g.computeVertexNormals();
    return tint(g, c);
  };
  // sleeper and cab, the roof fairing sweeping up to the trailer's height
  cab.push(loft([[5.95, 1.2, 0.95, 3.92, 9], [6.6, 1.23, 0.95, 3.94, 9], [7.4, 1.23, 0.95, 3.82, 8], [8.1, 1.22, 0.95, 3.55, 7], [8.62, 1.2, 0.95, 3.22, 7], [8.95, 1.18, 0.95, 2.86, 8], [9.28, 1.17, 0.95, 2.36, 9], [9.5, 1.15, 0.95, 2.02, 9]], 0xffffff));
  // hood, narrowing and dropping to a rounded nose between the fenders
  cab.push(loft([[9.4, 1.12, 0.9, 2.04, 6], [9.9, 1.05, 0.88, 1.96, 5], [10.5, 0.93, 0.82, 1.82, 5], [10.95, 0.84, 0.76, 1.66, 5], [11.13, 0.74, 0.74, 1.5, 4]], 0xffffff));
  const glass = 0x0a0d10;
  for (const e of [1, -1]) {
    // each half of the wrapped windshield
    rest.push(quad(e > 0 ? [[0.012, 2.13, 9.52], [1.08, 2.13, 9.43], [1.0, 3.02, 8.85], [0.012, 3.08, 8.89]] : [[-1.08, 2.13, 9.43], [-0.012, 2.13, 9.52], [-0.012, 3.08, 8.89], [-1.0, 3.02, 8.85]], glass));
    rest.push(quad(e > 0 ? [[0.1, 2.135, 9.53], [0.9, 2.2, 9.42], [0.9, 2.235, 9.4], [0.1, 2.165, 9.515]] : [[-0.9, 2.2, 9.42], [-0.1, 2.135, 9.53], [-0.1, 2.165, 9.515], [-0.9, 2.235, 9.4]], 0x1b1c1e)); // wiper
    const x = e * 1.232;
    const side = (pts: Array<[number, number]>, c: number, out = 0): void => {
      const q = pts.map(([z, y]) => [x + e * out, y, z]);
      rest.push(quad(e > 0 ? q : [q[3], q[2], q[1], q[0]], c));
    };
    side([[9.2, 2.02], [8.1, 1.98], [8.1, 2.82], [8.72, 2.8]], glass); // door glass, raked with the pillar
    side([[7.3, 2.25], [6.75, 2.25], [6.75, 2.72], [7.3, 2.72]], glass); // sleeper window
    for (const z of [9.24, 8.02]) side([[z + 0.012, 1.02], [z - 0.012, 1.02], [z - 0.012, 2.9], [z + 0.012, 2.9]].map(([a, y]) => [a - (y > 2.1 && z > 9 ? (y - 2.1) * 0.62 : 0), y] as [number, number]), 0x202224); // door shut lines
    rest.push(box(0.03, 0.04, 0.2, e * 1.25, 1.82, 8.2, 0xb9bdc0)); // handle
    // fender over the steer wheel
    const arch: Array<[number, number]> = [];
    for (let i = 0; i <= 12; i++) arch.push([-Math.cos((i / 12) * Math.PI) * 0.74, Math.sin((i / 12) * Math.PI) * 0.74]);
    const fs = new THREE.Shape();
    fs.moveTo(-0.92, 0);
    fs.quadraticCurveTo(-0.95, 1.02, 0.1, 1.02);
    fs.quadraticCurveTo(1.05, 0.98, 1.2, 0.34);
    fs.lineTo(1.16, 0);
    for (let i = 12; i >= 0; i--) fs.lineTo(arch[i][0], arch[i][1]);
    const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.34, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 10 });
    fg.rotateY(-Math.PI / 2).translate(e > 0 ? 1.2 : -0.86, 0.52, 9.9);
    cab.push(tint(fg.index ? fg.toNonIndexed() : fg, 0xffffff));
    // swept headlamp, turn signal and fog lamp
    rest.push(quad(e > 0 ? [[0.8, 0.98, 11.15], [1.18, 1.0, 10.98], [1.17, 1.24, 10.9], [0.8, 1.2, 11.12]] : [[-0.8, 1.2, 11.12], [-1.17, 1.24, 10.9], [-1.18, 1.0, 10.98], [-0.8, 0.98, 11.15]], 0xdfe6ea));
    rest.push(box(0.05, 0.08, 0.16, e * 1.225, 1.06, 10.9, 0xd07a10));
    // west-coast mirrors on arms
    rest.push(box(0.4, 0.035, 0.035, e * 1.36, 2.72, 9.02, 0x15161a), box(0.4, 0.035, 0.035, e * 1.36, 2.05, 9.1, 0x15161a), box(0.2, 0.82, 0.13, e * 1.6, 2.38, 9.05, 0x15161a), box(0.16, 0.56, 0.01, e * 1.6, 2.48, 8.98, 0x9aa6b0));
    // polished tank with straps, steps, chassis fairing behind
    const tank = new THREE.CylinderGeometry(0.31, 0.31, 1.25, 20).rotateX(Math.PI / 2).translate(e * 0.98, 0.72, 8.35);
    rest.push(tint(tank.toNonIndexed(), 0xc4c8cb), box(0.66, 0.66, 0.05, e * 0.98, 0.72, 8.0, 0x2a2c2e), box(0.66, 0.66, 0.05, e * 0.98, 0.72, 8.72, 0x2a2c2e));
    rest.push(box(0.1, 0.62, 1.65, e * 1.19, 0.72, 6.85, 0xd4d6d6));
    rest.push(box(0.12, 0.14, 0.03, e * 0.95, 1.0, -8.08, 0x9a0c0c));
    rest.push(box(0.03, 0.62, 5.2, e * 1.24, 0.72, 0.4, 0xc9ccce)); // trailer skirt
    // chrome stack behind the sleeper
    const stack = new THREE.CylinderGeometry(0.07, 0.07, 2.6, 12).translate(e * 1.0, 2.6, 5.82);
    rest.push(tint(stack.toNonIndexed(), 0xb8bcbf));
  }
  for (const mx of [-0.8, -0.4, 0, 0.4, 0.8]) rest.push(box(0.1, 0.05, 0.08, mx, 3.3 - Math.abs(mx) * 0.06, 8.6, 0xc9780f)); // roof marker lamps
  // grille: dark mesh, bright bars and surround
  rest.push(box(1.2, 0.8, 0.05, 0, 1.1, 11.14, 0x0e0f10));
  for (let k = 0; k < 6; k++) rest.push(box(1.16, 0.035, 0.03, 0, 0.78 + k * 0.13, 11.175, 0xb4b8bb));
  rest.push(box(0.05, 0.84, 0.05, 0.62, 1.1, 11.14, 0xb4b8bb), box(0.05, 0.84, 0.05, -0.62, 1.1, 11.14, 0xb4b8bb));
  const bump = loft([[10.78, 1.23, 0.3, 0.74, 5], [11.1, 1.2, 0.3, 0.74, 5], [11.3, 1.02, 0.32, 0.72, 4]], 0x3a3d40);
  rest.push(bump, box(0.62, 0.14, 0.02, 0, 0.5, 11.3, 0xe8e8e4));
  // trailer
  rest.push(box(2.6, 2.78, 13.7, 0, 2.62, -1.2, 0xe4e5e3));
  rest.push(box(2.62, 0.14, 13.72, 0, 1.2, -1.2, 0x8f9496));
  rest.push(box(2.62, 0.1, 13.72, 0, 4.0, -1.2, 0xa9adaf));
  for (let z = -7.4; z < 5.4; z += 1.22) for (const s of [1, -1]) rest.push(box(0.02, 2.6, 0.05, s * 1.31, 2.62, z, 0xcfd1d0));
  for (const x of [-0.65, 0, 0.65]) rest.push(box(0.04, 2.5, 0.03, x, 2.6, -8.06, 0x9fa3a5));
  rest.push(box(2.3, 0.08, 0.08, 0, 0.55, -7.95, 0xb02020));
  rest.push(box(1.0, 0.25, 15.5, 0, 0.98, 1.2, 0x15161a));
  for (const z of [-6.6, -5.3, 5.2, 6.5, 9.9])
    for (const s of [1, -1]) {
      const w = new THREE.CylinderGeometry(0.5, 0.5, z > 9 ? 0.32 : 0.62, 14).rotateZ(Math.PI / 2).translate(s * (z > 9 ? 1.08 : 0.95), 0.5, z);
      rest.push(tint(w.toNonIndexed(), 0x101011));
      const hub = new THREE.CylinderGeometry(0.27, 0.27, 0.02, 10).rotateZ(Math.PI / 2).translate(s * 1.265, 0.5, z);
      rest.push(tint(hub.toNonIndexed(), 0xa4a8aa));
    }
  return { cab: mergeGeometries(cab)!, rest: mergeGeometries(rest)! };
}

/* ---------------- the fleet ---------------- */

interface Mover {
  car: Car | null;
  s: number;
  v: number;
  lat: number;
  half: number;
  truck: number;
  lampY: number;
}

export class ExpressTraffic {
  readonly group = new THREE.Group();
  private readonly t = track();
  private readonly movers: Mover[] = [];
  private readonly cars: ParkedCars;
  private readonly cab: THREE.InstancedMesh;
  private readonly rest: THREE.InstancedMesh;
  private readonly lamps: THREE.InstancedMesh;
  private readonly lampMat: THREE.ShaderMaterial;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly p = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private night = 0;

  constructor(seed = 8121) {
    const rng = mulberry32(seed);
    this.group.name = 'express-traffic';
    const len = this.t.len;
    let trucks = 0;
    // per lane (0 = right, slow), one speed per lane so nobody ever drives through anybody
    for (let l = 0; l < LANES; l++) {
      const v = 25.5 + l * 1.35;
      let s = rng() * 40;
      while (s < len - 45) {
        const truck = l < 3 && rng() < 0.16;
        if (truck) s += 14;
        this.movers.push({ car: null, s, v, lat: ((LANES - 1) / 2 - l) * LANE + (rng() - 0.5) * 0.5, half: 2.3, truck: truck ? trucks++ : -1, lampY: truck ? 1.1 : 0.68 });
        s += (truck ? 20 : 0) + 17 + -Math.log(1 - rng() * 0.97) * 26;
      }
    }
    const drivers = this.movers.filter((m) => m.truck < 0);
    this.cars = new ParkedCars(drivers.map(() => ({ x: 0, z: 0, heading: 0 })), null, seed);
    this.cars.group.name = 'express-cars';
    drivers.forEach((d, i) => {
      d.car = this.cars.all[i];
      d.half = d.car.len / 2;
    });
    this.group.add(this.cars.group);
    const g = rig();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0 });
    this.cab = new THREE.InstancedMesh(g.cab, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.08 }), Math.max(1, trucks));
    this.rest = new THREE.InstancedMesh(g.rest, mat, Math.max(1, trucks));
    const PAINT = [0xe9eaea, 0xe9eaea, 0x8d1218, 0x1b3f7a, 0x15171a, 0x2f6b3f, 0xc9a11d];
    for (let i = 0; i < trucks; i++) this.cab.setColorAt(i, new THREE.Color(PAINT[Math.floor(rng() * PAINT.length)]));
    for (const m of [this.cab, this.rest]) {
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
    // night: a headlight pair and a tail-light pair per vehicle, facing out of the car
    this.lampMat = new THREE.ShaderMaterial({
      uniforms: { uNight: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uNight;
        varying vec3 vC;
        varying vec2 vP;
        void main() {
          mat4 mm = modelMatrix * instanceMatrix;
          // position: xy corner, z: +1 headlight pair, -1 tail pair; uv.x: left or right lamp
          vec3 c = (mm * vec4(uv.x, 0.0, position.z > 0.0 ? 1.0 : -1.0, 1.0)).xyz;
          vec3 fwd = normalize((mm * vec4(0.0, 0.0, position.z, 0.0)).xyz);
          vec3 v = cameraPosition - c;
          float d = length(v);
          float facing = max(0.0, dot(v / d, fwd));
          vec4 vp = viewMatrix * vec4(c, 1.0);
          bool head = position.z > 0.0;
          float r = head ? 0.17 + 0.16 * facing : 0.16;
          r = max(r, d * 0.0011);
          vp.xy += position.xy * r;
          vp.z += 0.3;
          vP = position.xy;
          vC = head ? vec3(1.0, 0.95, 0.86) * (0.4 + 16.0 * pow(max(facing, 0.0), 5.0)) : vec3(1.0, 0.03, 0.015) * 3.2 * smoothstep(0.0, 0.25, facing);
          vC *= uNight;
          gl_Position = projectionMatrix * vp;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC;
        varying vec2 vP;
        void main() {
          float a = max(0.0, 1.0 - dot(vP, vP));
          gl_FragColor = vec4(vC * a * a, 1.0);
        }`,
    });
    const lp: number[] = [];
    const lu: number[] = [];
    for (const z of [1, -1])
      for (const x of [0.68, -0.68])
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
          lp.push(a, b, z);
          lu.push(x, 0);
        }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute('uv', new THREE.Float32BufferAttribute(lu, 2));
    this.lamps = new THREE.InstancedMesh(lg, this.lampMat, this.movers.length);
    this.lamps.frustumCulled = false;
    this.lamps.visible = false;
    this.lamps.name = 'express-lamps';
    this.group.add(this.lamps);
    this.place();
  }

  setNight(f: number): void {
    this.night = f;
    this.lampMat.uniforms.uNight.value = f;
    this.lamps.visible = f > 0.02;
  }

  update(dt: number): void {
    for (const m of this.movers) m.s = (m.s + m.v * dt) % this.t.len;
    this.place();
  }

  /** Re-sort into detail levels for a viewer; hidden when nobody can see the highway. */
  view(x: number, z: number): void {
    const seen = z < 40;
    this.group.visible = seen;
    if (seen) this.cars.update(x, z, true);
  }

  private place(): void {
    if (!this.group.visible) return;
    const t = this.t;
    const s = new THREE.Vector3();
    this.movers.forEach((mv, i) => {
      const f = (mv.s / t.len) * t.n;
      const a = Math.floor(f) % t.n;
      const b = (a + 1) % t.n;
      const k = f - Math.floor(f);
      let dh = t.h[b] - t.h[a];
      if (dh > Math.PI) dh -= 2 * Math.PI;
      if (dh < -Math.PI) dh += 2 * Math.PI;
      const h = t.h[a] + dh * k;
      // right of travel = (-cos h, sin h)
      const x = t.x[a] + (t.x[b] - t.x[a]) * k - Math.cos(h) * mv.lat;
      const z = t.z[a] + (t.z[b] - t.z[a]) * k + Math.sin(h) * mv.lat;
      this.q.setFromAxisAngle(this.up, h);
      this.m.compose(this.p.set(x, 0, z), this.q, this.one);
      if (mv.car) {
        mv.car.m.copy(this.m);
        mv.car.x = x;
        mv.car.z = z;
      } else {
        this.cab.setMatrixAt(mv.truck, this.m);
        this.rest.setMatrixAt(mv.truck, this.m);
      }
      if (this.night > 0.02) {
        const half = mv.car ? mv.half : 11.2;
        this.m.compose(this.p.set(x, mv.lampY, z), this.q, s.set(1, 1, half));
        this.lamps.setMatrixAt(i, this.m);
      }
    });
    this.cab.instanceMatrix.needsUpdate = this.rest.instanceMatrix.needsUpdate = true;
    this.lamps.instanceMatrix.needsUpdate = true;
  }
}
