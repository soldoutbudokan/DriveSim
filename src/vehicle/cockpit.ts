/**
 * The driver's seat of the player sedan. Built separately from the exterior
 * so it can carry close-up detail: a lofted dash with a cluster binnacle and
 * one long curved display (live speed, power, gear, clock and the street
 * map), slatted vents, a flat-bottomed wheel on a column with stalks, doors,
 * pillars, headliner, visors, seats, mirrors that show the actual street
 * behind, and a windshield that collects rain until the wipers clear it.
 *
 * Everything is in car-local metres (x left, y up, z forward), matched to
 * the sedan shell in designs.ts: cowl at z 1.0 / y 0.985, header at z 0.22 /
 * y 1.374, belt at y ≈ 0.99.
 */

import * as THREE from 'three';
import { noSnow } from '../render/snowCover';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { canvas } from '../world/materials';

/** Driver's eye in car space. */
export const DRIVER_EYE = new THREE.Vector3(0.37, 1.175, -0.1);

const SCREEN_W = 1536;
const SCREEN_H = 288;

type V3 = [number, number, number];

/* ---------------- geometry helpers ---------------- */

/** Smooth surface through a grid of points; `flip` reverses the facing. */
function sheet(rows: V3[][], flip = false, uvScale = 6): THREE.BufferGeometry {
  const nu = rows.length;
  const nv = rows[0].length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < nu; i++) {
    let acc = 0;
    for (let j = 0; j < nv; j++) {
      const p = rows[i][j];
      if (j) {
        const q = rows[i][j - 1];
        acc += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }
      pos.push(...p);
      uv.push((rows[i][0][0] + rows[i][0][2]) * uvScale, acc * uvScale);
    }
  }
  for (let i = 0; i + 1 < nu; i++)
    for (let j = 0; j + 1 < nv; j++) {
      const a = i * nv + j;
      const b = a + nv;
      if (flip) idx.push(a, b, a + 1, b, b + 1, a + 1);
      else idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Densify a profile with Catmull-Rom so lofts shade as curves. */
function smoothProfile(pts: Array<[number, number]>, n = 5): Array<[number, number]> {
  const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], 0)), false, 'centripetal');
  return c.getPoints((pts.length - 1) * n).map((p) => [p.x, p.y]);
}

function place(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z));
  return g;
}

function rbox(w: number, h: number, d: number, r: number, seg = 3): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
}

/** Bar between two points with an elliptical section (pillars, stalks, grab handles). */
function bar(a: V3, b: V3, rx: number, ry: number, seg = 14, bow = 0): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  mid.y += bow;
  const g = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(A, mid, B), 10, 1, seg, false);
  const c = new THREE.Vector3();
  const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const dir = B.clone().sub(A).normalize();
  const sideV = new THREE.Vector3(1, 0, 0).addScaledVector(dir, -dir.x).normalize();
  const upV = dir.clone().cross(sideV);
  for (let i = 0; i <= 10; i++) {
    curve.getPointAt(i / 10, c);
    for (let j = 0; j <= seg; j++) {
      const k = i * (seg + 1) + j;
      v.fromBufferAttribute(pos, k).sub(c);
      const s = v.dot(sideV);
      const u = v.dot(upV);
      v.copy(c).addScaledVector(sideV, s * rx).addScaledVector(upV, u * ry);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

/* ---------------- materials ---------------- */

/** Fine leather-grain normal map shared by the soft-touch parts. */
function grain(): THREE.CanvasTexture {
  const N = 256;
  const [c, g] = canvas(N, N);
  const h = new Float32Array(N * N);
  let s = 77;
  const rnd = (): number => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  // Worley-ish pebbles
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 900; i++) pts.push([rnd() * N, rnd() * N]);
  const cell = 16;
  const grid = new Map<number, Array<[number, number]>>();
  for (const p of pts) {
    const k = Math.floor(p[0] / cell) + Math.floor(p[1] / cell) * 64;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(p);
  }
  const M = N / cell;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let d1 = 99;
      let d2 = 99;
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const k = ((gx + ox + M) % M) + ((gy + oy + M) % M) * 64;
          for (const p of grid.get(k) ?? []) {
            let dx = Math.abs(p[0] - x);
            let dy = Math.abs(p[1] - y);
            dx = Math.min(dx, N - dx);
            dy = Math.min(dy, N - dy);
            const d = Math.hypot(dx, dy);
            if (d < d1) {
              d2 = d1;
              d1 = d;
            } else if (d < d2) d2 = d;
          }
        }
      h[y * N + x] = Math.min(1, (d2 - d1) / 3);
    }
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const dx = h[y * N + ((x + 1) % N)] - h[i];
      const dy = h[((y + 1) % N) * N + x] - h[i];
      img.data.set([128 - dx * 70, 128 + dy * 70, 255, 255], i * 4);
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/* ---------------- windshield water ---------------- */

const GLASS_VERT = /* glsl */ `
varying vec2 vP;
void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const GLASS_FRAG = /* glsl */ `
varying vec2 vP;
uniform float uTime;
uniform float uRain;
uniform float uWipeOn;
uniform float uWipeT;
uniform vec3 uSky;
uniform float uSpeed;

float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { return vec2(h12(p), h12(p + 71.7)); }

// seconds since a blade last crossed this point (both blades park at the driver's right)
float sinceWiped(vec2 p) {
  if (uWipeOn < 0.5) return 60.0;
  float best = 60.0;
  for (int i = 0; i < 2; i++) {
    vec2 piv = i == 0 ? vec2(0.24, -0.03) : vec2(-0.42, -0.03);
    vec2 d = p - piv;
    float r = length(d);
    if (r < 0.1 || r > 0.62) continue;
    float a = atan(d.y, d.x); // 0 = toward the driver's side
    float x = clamp((3.05 - a) / 1.85, 0.0, 1.2);
    if (x > 1.0) continue;
    // blade position is 0.5 - 0.5 cos(2 pi t): solve for the two crossings
    float c = acos(clamp(1.0 - 2.0 * x, -1.0, 1.0)) / 6.2831853;
    float t1 = uWipeT - c; t1 = t1 < 0.0 ? t1 + 1.0 : t1;
    float t2 = uWipeT - (1.0 - c); t2 = t2 < 0.0 ? t2 + 1.0 : t2;
    best = min(best, min(t1, t2) * 1.25);
  }
  return best;
}

// one layer of beads: returns normal.xy and coverage
vec3 beads(vec2 p, float size, float density, float age, float seed) {
  vec2 g = p / size;
  vec2 id = floor(g);
  vec3 o = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = id + vec2(float(x), float(y));
    float r = h12(c + seed);
    if (r > density) continue;
    // each bead lands at its own moment after the wipe
    float born = h12(c * 1.7 + seed) * 4.0;
    float grow = smoothstep(born, born + 0.08, age);
    if (grow <= 0.0) continue;
    vec2 q = g - (c + 0.2 + 0.6 * h22(c + seed * 3.0));
    q.y *= 0.82 + 0.3 * r;
    float rad = (0.12 + 0.3 * h12(c + 9.1 + seed)) * grow;
    float d = length(q) / rad;
    if (d < 1.0) o = vec3(q / rad, 1.0);
  }
  return o;
}

void main() {
  // shade band at the very top
  float band = smoothstep(0.74, 0.86, vP.y);
  vec4 col = vec4(0.004, 0.007, 0.01, 0.03 + 0.42 * band);
  if (uRain > 0.01) {
    float age = sinceWiped(vP);
    vec3 b = beads(vP, 0.0075, 0.22 * uRain, age, 1.0);
    if (b.z < 0.5) b = beads(vP, 0.0125, 0.2 * uRain, age, 5.0);
    if (b.z < 0.5) b = beads(vP, 0.0038, 0.2 * uRain, age, 9.0);
    // runners: a few drops track down (or up, at speed) the glass
    vec2 cell = vec2(vP.x / 0.055, 0.0);
    float cid = floor(cell.x);
    float cr = h12(vec2(cid, 3.0));
    float dir = mix(-1.0, 1.0, smoothstep(12.0, 22.0, uSpeed));
    float ry = fract(cr * 7.0 + uTime * (0.05 + 0.1 * cr)) * 1.1 - 0.1;
    if (dir < 0.0) ry = 0.95 - ry;
    float wob = 0.006 * sin(vP.y * 38.0 + cr * 40.0) + 0.004 * sin(vP.y * 97.0);
    vec2 q = vec2(vP.x - (cid + 0.5) * 0.055 - wob, vP.y - ry);
    if (cr < 0.45 * uRain && age > 0.5) {
      float head = length(q / vec2(0.0034, 0.0055));
      if (head < 1.0) b = vec3(q / vec2(0.0034, 0.0055), 1.0);
      float trail = -q.y * dir;
      if (trail > 0.0 && trail < 0.16 && abs(q.x) < 0.0016) { b = vec3(q.x / 0.0016, 0.0, 0.5 * (1.0 - trail / 0.16)); }
    }
    if (b.z > 0.01) {
      // a bead is a tiny wide-angle lens: the bright sky shows at its bottom,
      // the dark street at its top, with a dark rim
      float rim = smoothstep(0.65, 1.0, length(b.xy));
      float t = 1.0 - smoothstep(-0.75, 0.35, b.y);
      vec3 c = mix(uSky * 0.42, uSky * 1.15, t) * (1.0 - 0.28 * rim);
      float spec = 1.0 - smoothstep(0.05, 0.22, length(b.xy - vec2(-0.25, 0.35)));
      c += uSky * spec * 0.9;
      col = vec4(c, b.z * (0.34 + 0.12 * rim));
    } else {
      // thin film left between beads
      col.rgb += uSky * 0.3 * 0.05;
      col.a = max(col.a, 0.05 * uRain * smoothstep(0.0, 2.0, age));
    }
  }
  gl_FragColor = col;
}
`;

/* ---------------- the cockpit ---------------- */

export interface CockpitState {
  speedKmh: number;
  limitKmh: number;
  /** -1 regen/brake … 1 full power. */
  power: number;
  gear: string;
  steer: number;
  signalL: boolean;
  signalR: boolean;
  headlights: boolean;
  hour: number;
  street: string;
  rain: number;
  wipers: boolean;
  sky: THREE.Color;
  night: number;
  map: HTMLCanvasElement | null;
}

export class Cockpit {
  readonly group = new THREE.Group();
  private readonly wheel = new THREE.Group();
  private readonly screen: CanvasRenderingContext2D;
  private readonly screenTex: THREE.CanvasTexture;
  private readonly screenMat: THREE.MeshBasicMaterial;
  private readonly glass: THREE.ShaderMaterial;
  private readonly blades: THREE.Object3D[] = [];
  private readonly rearRT = new THREE.WebGLRenderTarget(640, 176, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
  private readonly sideRT = new THREE.WebGLRenderTarget(320, 208, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
  private readonly rearCam = new THREE.PerspectiveCamera(20, 640 / 176, 0.4, 420);
  private readonly sideCam = new THREE.PerspectiveCamera(24, 320 / 208, 0.4, 320);
  private time = 0;
  private wipeT = 0;
  private wiping = false;
  private screenAge = 1;
  private frame = 0;
  private powerShown = 0;

  constructor(paint: number) {
    this.group.name = 'cockpit';
    const g = this.group;
    const n = grain();
    const std = (color: number, rough: number, metal = 0, grainAmt = 0): THREE.MeshStandardMaterial => {
      const m = noSnow(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: 0.32 }));
      if (grainAmt) {
        m.normalMap = n;
        m.normalScale.setScalar(grainAmt);
      }
      return m;
    };
    const soft = std(0x111214, 0.8, 0, 0.5);
    const softLo = std(0x17181b, 0.82, 0, 0.45);
    const leather = std(0x141416, 0.5, 0, 0.35);
    const tan = std(0x6b4a33, 0.62, 0, 0.5);
    const gloss = std(0x050506, 0.09);
    const satin = std(0xa9adb2, 0.32, 0.95);
    satin.envMapIntensity = 0.7;
    const liner = std(0x8d8a84, 0.95);
    const black = std(0x08090a, 0.9);
    const seat = std(0x232427, 0.78, 0, 0.6);
    const paintMat = new THREE.MeshPhysicalMaterial({ color: paint, roughness: 0.35, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.05 });

    const add = (m: THREE.Material, ...geos: THREE.BufferGeometry[]): THREE.Mesh => {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos.map((x) => {
        const y = x.index ? x.toNonIndexed() : x;
        for (const k of Object.keys(y.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') y.deleteAttribute(k);
        return y;
      }))!;
      const mesh = new THREE.Mesh(merged, m);
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };

    /* dash: upper pad + lower fascia, lofted across the car */
    const xs: number[] = [];
    for (let i = 0; i <= 64; i++) xs.push(0.81 - (1.62 * i) / 64);
    const bump = (x: number, c: number, w: number): number => {
      const t = Math.max(0, 1 - ((x - c) / w) ** 2);
      return t * t * (3 - 2 * t);
    };
    const upper: V3[][] = xs.map((x) => {
      const bow = 0.07 * (x / 0.8) ** 2; // the dash wraps toward the doors
      const b = 0.012 * bump(x, 0.37, 0.27);
      return smoothProfile([
        [1.03 - bow * 0.9, 0.93],
        [0.97 - bow * 0.8, 0.957],
        [0.86 - bow * 0.5, 0.962 + b * 0.5],
        [0.75 - bow * 0.3, 0.956 + b],
        [0.688 - bow * 0.2, 0.938 + b],
        [0.672 - bow * 0.2, 0.915],
        [0.69 - bow * 0.2, 0.893],
      ]).map(([z, y]): V3 => [x, y, z]);
    });
    add(soft, sheet(upper));
    const lower: V3[][] = xs.map((x) => {
      const bow = 0.07 * (x / 0.8) ** 2;
      return smoothProfile([
        [0.7 - bow * 0.2, 0.845],
        [0.665 - bow * 0.2, 0.828],
        [0.655 - bow * 0.2, 0.79],
        [0.672 - bow * 0.2, 0.72],
        [0.73, 0.62],
        [0.86, 0.48],
        [0.95, 0.3],
      ]).map(([z, y]): V3 => [x, y, z]);
    });
    add(softLo, sheet(lower));
    // the slot between them: a dark recess with vents and a satin blade
    const recess: V3[][] = xs.map((x) => {
      const bow = 0.07 * (x / 0.8) ** 2;
      return [
        [x, 0.9, 0.692 - bow * 0.2],
        [x, 0.893, 0.735 - bow * 0.2],
        [x, 0.845, 0.735 - bow * 0.2],
        [x, 0.843, 0.695 - bow * 0.2],
      ];
    });
    add(black, sheet(recess));
    const strip = (y0: number, y1: number, zOff: number): THREE.BufferGeometry =>
      sheet(xs.map((x) => {
        const bow = 0.07 * (x / 0.8) ** 2;
        const z = 0.676 - bow * 0.2 + zOff;
        return [[x, y1, z + 0.012], [x, y1 - 0.0015, z], [x, y0 + 0.0015, z], [x, y0, z + 0.012]] as V3[];
      }));
    add(satin, strip(0.8415, 0.8475, -0.004));
    const slats: THREE.BufferGeometry[] = [];
    const tabs: THREE.BufferGeometry[] = [];
    for (const [cx, w] of [[0.66, 0.17], [0.0, 0.3], [-0.6, 0.26]] as const) {
      const bow = 0.07 * (cx / 0.8) ** 2 * 0.2;
      for (let k = 0; k < 4; k++) slats.push(place(rbox(w, 0.0028, 0.026, 0.0012, 1), cx, 0.856 + k * 0.0098, 0.7 - bow, -0.12, Math.sign(cx) * 0.03 * Math.abs(cx)));
      tabs.push(place(rbox(0.014, 0.017, 0.012, 0.003, 2), cx, 0.871, 0.684 - bow));
    }
    add(std(0x1a1b1d, 0.42), ...slats);
    add(std(0x2c2e31, 0.4), ...tabs);
    // stitched seam along the pad's leading edge
    const stitch: THREE.BufferGeometry[] = [];
    for (let x = -0.76; x < 0.77; x += 0.011) {
      const bow = 0.07 * (x / 0.8) ** 2;
      const b = 0.012 * bump(x, 0.37, 0.27);
      stitch.push(place(new THREE.BoxGeometry(0.0062, 0.0011, 0.0013), x, 0.9572 + b * 0.9, 0.752 - bow * 0.3));
    }
    add(std(0x9a7a5a, 0.8), ...stitch);

    /* display: one curved slab, cluster on the left, map on the right */
    const [sc, sg] = canvas(SCREEN_W, SCREEN_H);
    this.screen = sg;
    this.screenTex = new THREE.CanvasTexture(sc);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTex.anisotropy = 8;
    this.screenMat = new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false });
    const scrX0 = 0.6;
    const scrX1 = -0.16;
    const scrH = (scrX0 - scrX1) * (SCREEN_H / SCREEN_W);
    const slab = (grow: number, dz: number, flip: boolean): THREE.BufferGeometry => {
      const rows: V3[][] = [];
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const x = scrX0 + grow + (scrX1 - scrX0 - 2 * grow) * t;
        const z = 0.668 - 0.05 * (2 * t - 1) ** 2 + dz;
        const y0 = 0.905 - grow;
        rows.push([[x, y0, z], [x, y0 + scrH + 2 * grow, z + 0.03]]);
      }
      const s = sheet(rows, flip);
      const uv = s.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i <= 24; i++) {
        uv.setXY(i * 2, i / 24, 0);
        uv.setXY(i * 2 + 1, i / 24, 1);
      }
      return s;
    };
    const scr = new THREE.Mesh(slab(0, 0, true), this.screenMat);
    g.add(scr);
    add(gloss, slab(0.007, 0.0012, true));
    const back = add(soft, slab(0.008, 0.016, false));
    back.material = black;
    // slab edge
    add(satin, ...[0, 1].map((e) => sheet(Array.from({ length: 25 }, (_, i): V3[] => {
      const t = i / 24;
      const x = scrX0 + 0.007 + (scrX1 - scrX0 - 0.014) * t;
      const z = 0.669 - 0.05 * (2 * t - 1) ** 2;
      const y = e ? 0.905 + scrH + 0.007 : 0.898;
      return [[x, y, z + (e ? 0.03 : 0)], [x, y + (e ? 0.001 : -0.001), z + 0.016 + (e ? 0.03 : 0)]];
    }), e === 0)));

    /* centre console */
    const con: V3[][] = [];
    for (let i = 0; i <= 16; i++) {
      const z = 0.68 - (1.06 * i) / 16;
      const y = z > 0.35 ? 0.62 + (z - 0.35) * 0.12 : 0.62 - 0.02 * Math.sin((0.35 - z) * 3);
      con.push(smoothProfile([[0.155, 0.25], [0.15, y - 0.03], [0.13, y], [0, y + 0.004], [-0.13, y], [-0.15, y - 0.03], [-0.155, 0.25]], 4).map(([x, yy]): V3 => [x, yy, z]));
    }
    add(softLo, sheet(con));
    add(gloss, place(rbox(0.2, 0.012, 0.34, 0.005), 0, 0.632, 0.3, -0.03));
    add(satin, place(new THREE.CylinderGeometry(0.026, 0.028, 0.024, 40), 0.045, 0.648, 0.36), place(rbox(0.034, 0.05, 0.07, 0.012), -0.045, 0.66, 0.3, -0.25));
    add(black, place(new THREE.CylinderGeometry(0.038, 0.034, 0.05, 32, 1, true), 0.05, 0.622, 0.18), place(new THREE.CylinderGeometry(0.038, 0.034, 0.05, 32, 1, true), -0.045, 0.622, 0.18));
    add(tan, place(rbox(0.25, 0.07, 0.34, 0.03), 0, 0.655, -0.17));
    // climate keys under the vents
    const trimDark = std(0x141517, 0.55);
    add(trimDark, place(rbox(0.33, 0.044, 0.012, 0.007), 0, 0.802, 0.655, 0.05));
    {
      // backlit readout between two knurled temperature dials
      const [cc, cg] = canvas(768, 96);
      cg.fillStyle = '#050608';
      cg.fillRect(0, 0, 768, 96);
      cg.textAlign = 'center';
      cg.textBaseline = 'middle';
      cg.fillStyle = '#dfe7ee';
      cg.font = '600 46px "Barlow", "Helvetica Neue", Arial, sans-serif';
      cg.fillText('21.0°', 110, 50);
      cg.fillText('21.5°', 658, 50);
      cg.font = '600 26px "Barlow", "Helvetica Neue", Arial, sans-serif';
      cg.fillStyle = '#8fa0ae';
      cg.fillText('AUTO', 236, 50);
      cg.fillText('A/C', 532, 50);
      for (let i = 0; i < 7; i++) {
        cg.fillStyle = i < 3 ? '#58b4ff' : '#26303a';
        cg.fillRect(318 + i * 20, 62 - 6 - i * 4, 12, 12 + i * 4);
      }
      const ct = new THREE.CanvasTexture(cc);
      ct.colorSpace = THREE.SRGBColorSpace;
      ct.anisotropy = 8;
      const readout = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.025), new THREE.MeshBasicMaterial({ map: ct, toneMapped: false, color: 0x8c8c8c }));
      readout.position.set(0, 0.8025, 0.6482);
      readout.rotation.set(0.05, Math.PI, 0);
      g.add(readout);
    }
    const dials: THREE.BufferGeometry[] = [];
    const caps: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) {
      dials.push(place(new THREE.CylinderGeometry(0.0155, 0.0165, 0.02, 40), s * 0.134, 0.802, 0.645, Math.PI / 2));
      for (let k = 0; k < 28; k++) {
        const a = (k / 28) * Math.PI * 2;
        dials.push(place(new THREE.BoxGeometry(0.0013, 0.0013, 0.016), s * 0.134 + Math.cos(a) * 0.0163, 0.802 + Math.sin(a) * 0.0163, 0.645));
      }
      caps.push(place(new THREE.TorusGeometry(0.0128, 0.0011, 8, 40), s * 0.134, 0.802, 0.6352), place(new THREE.BoxGeometry(0.0012, 0.006, 0.001), s * 0.134, 0.8085, 0.6348));
    }
    add(trimDark, ...dials);
    add(satin, ...caps);

    /* steering wheel */
    const wheelPos: V3 = [0.37, 0.795, 0.43];
    const tilt = 0.4;
    this.wheel.position.set(...wheelPos);
    this.wheel.rotation.x = tilt;
    g.add(this.wheel);
    const spin = new THREE.Group();
    spin.name = 'spin';
    this.wheel.add(spin);
    // rim: a slightly flattened circle, fatter at the 10-and-2 grips
    const R = 0.182;
    const rimPts: V3[][] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const flat = Math.max(0, -Math.sin(a) - 0.78) * 0.3;
      const rr = R * (1 - flat);
      const grip = 0.0022 * Math.exp(-(((Math.abs(Math.cos(a)) - 0.87) / 0.16) ** 2)) * (Math.sin(a) > 0 ? 1 : 0);
      const ring: V3[] = [];
      for (let k = 0; k <= 16; k++) {
        const b = (k / 16) * Math.PI * 2;
        const tr = 0.0162 + grip;
        ring.push([Math.cos(a) * (rr + Math.cos(b) * tr), Math.sin(a) * (rr + Math.cos(b) * tr), Math.sin(b) * tr * 1.12]);
      }
      rimPts.push(ring);
    }
    const wm = (m: THREE.Material, ...geos: THREE.BufferGeometry[]): void => {
      const mesh = add(m, ...geos);
      spin.add(mesh);
    };
    wm(leather, sheet(rimPts, false, 14));
    // airbag pad and spokes (the driver looks at the -z side)
    const padShape = new THREE.Shape();
    padShape.moveTo(-0.066, 0.036);
    padShape.quadraticCurveTo(0, 0.052, 0.066, 0.036);
    padShape.quadraticCurveTo(0.074, -0.01, 0.045, -0.05);
    padShape.quadraticCurveTo(0, -0.064, -0.045, -0.05);
    padShape.quadraticCurveTo(-0.074, -0.01, -0.066, 0.036);
    const pad = new THREE.ExtrudeGeometry(padShape, { depth: 0.018, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.012, bevelSegments: 5, curveSegments: 16 });
    wm(soft, place(pad, 0, 0, -0.012));
    const spokes: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) spokes.push(place(rbox(0.115, 0.034, 0.014, 0.006), s * 0.118, -0.002, 0.008, 0, s * 0.1));
    wm(gloss, ...spokes);
    wm(satin, place(rbox(0.026, 0.125, 0.01, 0.005), 0, -0.112, 0.012), ...[1, -1].map((s) => place(rbox(0.102, 0.0035, 0.004, 0.0015, 1), s * 0.118, -0.0195, 0, 0, s * 0.1)));
    const keys: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) for (const [kx, ky] of [[0.096, 0.004], [0.118, 0.004], [0.14, 0.004]]) keys.push(place(rbox(0.017, 0.013, 0.006, 0.003), s * kx, ky, -0.001, 0, s * 0.1));
    wm(std(0x2a2b2e, 0.5), ...keys);
    const badge = new THREE.TorusGeometry(0.013, 0.0016, 10, 36);
    badge.scale(1.35, 0.9, 1);
    wm(satin, place(badge, 0, -0.002, -0.0245), place(rbox(0.018, 0.002, 0.002, 0.0008, 1), 0, -0.002, -0.0245));
    // column shroud + stalks
    add(softLo, bar([0.37, 0.785, 0.46], [0.37, 0.79, 0.74], 0.046, 0.036, 18));
    add(gloss, bar([0.41, 0.812, 0.475], [0.545, 0.845, 0.455], 0.0075, 0.0075, 10), bar([0.33, 0.812, 0.475], [0.195, 0.845, 0.455], 0.0075, 0.0075, 10));

    /* doors, pillars, roof */
    for (const s of [1, -1]) {
      const door: V3[][] = [];
      const pull: V3[][] = [];
      for (let i = 0; i <= 30; i++) {
        const z = 1.0 - (1.95 * i) / 30;
        const y0 = 0.985 - 0.008 * (1 - z);
        const arm = 0.055 * Math.exp(-(((z - 0.02) / 0.42) ** 4));
        const p = smoothProfile([
          [0.835, y0 + 0.004],
          [0.79, y0],
          [0.765, y0 - 0.02],
          [0.76, y0 - 0.09],
          [0.752 - arm * 0.2, y0 - 0.17],
          [0.735 - arm, y0 - 0.215],
          [0.742 - arm, y0 - 0.25],
          [0.77, y0 - 0.3],
          [0.775, y0 - 0.5],
          [0.77, 0.24],
        ], 4);
        door.push(p.map(([x, y]): V3 => [s * x, y, z]));
        if (z > -0.45) pull.push([[s * 0.7625, y0 - 0.078, z], [s * 0.7595, y0 - 0.084, z], [s * 0.7595, y0 - 0.092, z], [s * 0.7625, y0 - 0.098, z]]);
      }
      add(soft, sheet(door, s > 0));
      add(satin, sheet(pull, s > 0));
      add(tan, place(rbox(0.07, 0.03, 0.5, 0.014), s * 0.716, 0.778, 0.0));
      add(gloss, place(rbox(0.05, 0.01, 0.17, 0.004), s * 0.71, 0.794, 0.18, 0.06));
      // A-pillar trim: from the cowl corner to the header
      add(liner, bar([s * 0.79, 0.955, 0.985], [s * 0.655, 1.335, 0.2], 0.036, 0.03, 18, 0.012));
      add(black, bar([s * 0.805, 0.965, 0.985], [s * 0.675, 1.345, 0.19], 0.036, 0.026, 12, 0.012));
      // cantrail, B- and C-pillars
      add(liner, bar([s * 0.65, 1.335, 0.24], [s * 0.63, 1.335, -1.05], 0.032, 0.026, 14, 0.028));
      add(liner, bar([s * 0.785, 0.95, -0.24], [s * 0.66, 1.33, -0.27], 0.03, 0.055, 16));
      add(liner, bar([s * 0.79, 0.93, -1.42], [s * 0.6, 1.33, -0.86], 0.05, 0.12, 16));
      // front quarter "sail" and mirror
      add(black, place(rbox(0.012, 0.09, 0.1, 0.004), s * 0.812, 1.0, 0.905));
      // front half of a rounded shell, open to a black bezel around the glass
      const housing = new THREE.SphereGeometry(1, 36, 24);
      const hp = housing.getAttribute('position') as THREE.BufferAttribute;
      const sq = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), 0.72);
      for (let i = 0; i < hp.count; i++) hp.setXYZ(i, sq(hp.getX(i)) * 0.108, sq(hp.getY(i)) * 0.07, Math.max(-0.018, hp.getZ(i) * 0.085));
      housing.computeVertexNormals();
      add(paintMat, place(housing, s * 0.99, 1.03, 0.86, 0, s * 0.3));
      add(black, bar([s * 0.82, 0.985, 0.88], [s * 0.93, 1.0, 0.875], 0.02, 0.014, 12));
      // seats: front pair
      add(seat, place(rbox(0.5, 0.15, 0.52, 0.06, 5), s * 0.37, 0.4, 0.0, -0.1), place(rbox(0.48, 0.62, 0.14, 0.06, 5), s * 0.37, 0.75, -0.36, -0.22), place(rbox(0.24, 0.17, 0.09, 0.04, 5), s * 0.37, 1.14, -0.47, -0.15));
    }
    // rear bench, shelf
    add(seat, place(rbox(1.3, 0.6, 0.14, 0.06, 5), 0, 0.78, -1.2, -0.3), place(rbox(1.3, 0.15, 0.5, 0.06, 5), 0, 0.42, -0.9));
    add(soft, place(rbox(1.3, 0.03, 0.45, 0.01), 0, 0.985, -1.5));
    // headliner
    const roof: V3[][] = [];
    for (let i = 0; i <= 20; i++) {
      const z = 0.235 - (1.05 * i) / 20;
      const y = 1.352 + 0.022 * Math.sin(((0.235 - z) / 1.05) * Math.PI) - 0.02 * Math.max(0, z);
      const row: V3[] = [];
      for (let j = 0; j <= 16; j++) {
        const x = 0.66 - (1.32 * j) / 16;
        row.push([x, y - 0.035 * (x / 0.66) ** 4, z]);
      }
      roof.push(row);
    }
    add(liner, sheet(roof));
    add(liner, bar([0.64, 1.335, 0.215], [-0.64, 1.335, 0.215], 0.02, 0.02, 14, 0.016));
    // visors, overhead console
    add(liner, ...[0.36, -0.36].map((x) => place(rbox(0.4, 0.016, 0.15, 0.007), x, 1.334, 0.13, 0.05)), place(rbox(0.14, 0.022, 0.13, 0.009), 0, 1.342, 0.12));
    // rear-view mirror (angled toward the driver) and side mirror glass
    const mirrorAim = new THREE.Vector3(0, 1.278, 0.33);
    const mir = new THREE.Group();
    mir.position.copy(mirrorAim);
    mir.rotation.set(0.12, 0.42, 0, 'YXZ');
    const shellM = new THREE.Mesh(rbox(0.238, 0.066, 0.03, 0.014, 4), gloss);
    shellM.position.z = 0.004;
    mir.add(shellM);
    const mirrorMat = (rt: THREE.WebGLRenderTarget): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false, color: 0xd9dee2 });
    const flipU = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
      return geo;
    };
    const face = new THREE.Mesh(flipU(roundedPlane(0.226, 0.055, 0.012)), mirrorMat(this.rearRT));
    face.rotation.y = Math.PI;
    face.position.z = -0.0118;
    mir.add(face);
    g.add(mir);
    add(black, bar([0, 1.3, 0.335], [0, 1.325, 0.31], 0.008, 0.008, 10), place(rbox(0.05, 0.026, 0.04, 0.01), 0, 1.322, 0.31, 0.45));
    const lm = new THREE.Mesh(flipU(roundedPlane(0.188, 0.118, 0.042)), mirrorMat(this.sideRT));
    lm.position.set(0.9843, 1.03, 0.8405);
    lm.rotation.set(0, Math.PI + 0.3, 0);
    g.add(lm);
    const rm = new THREE.Mesh(roundedPlane(0.188, 0.118, 0.042), std(0xc8ced4, 0.03, 1));
    rm.position.set(-0.9843, 1.03, 0.8405);
    rm.rotation.set(0, Math.PI - 0.3, 0);
    g.add(rm);

    /* windshield: local plane, origin at the cowl centre, y up the glass */
    const ws = new THREE.Group();
    ws.position.set(0, 0.985, 1.0);
    ws.rotation.x = -Math.atan2(0.78, 0.389);
    g.add(ws);
    this.glass = new THREE.ShaderMaterial({
      vertexShader: GLASS_VERT,
      fragmentShader: GLASS_FRAG,
      uniforms: { uTime: { value: 0 }, uRain: { value: 0 }, uWipeOn: { value: 0 }, uWipeT: { value: 0 }, uSky: { value: new THREE.Color() }, uSpeed: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pane = new THREE.BufferGeometry();
    pane.setAttribute('position', new THREE.Float32BufferAttribute([0.8, -0.02, 0, -0.8, -0.02, 0, 0.66, 0.86, 0, -0.66, 0.86, 0], 3));
    pane.setIndex([0, 1, 2, 2, 1, 3]);
    const paneMesh = new THREE.Mesh(pane, this.glass);
    paneMesh.renderOrder = 30;
    ws.add(paneMesh);
    for (const px of [0.24, -0.42]) {
      const arm = new THREE.Group();
      arm.position.set(px, -0.03, 0.012);
      const a = new THREE.Mesh(rbox(0.36, 0.011, 0.007, 0.003), black);
      a.position.x = 0.18;
      const bl = new THREE.Mesh(rbox(0.52, 0.007, 0.012, 0.003), black);
      bl.position.set(0.36, 0.006, -0.004);
      arm.add(a, bl);
      arm.rotation.z = 3.08;
      ws.add(arm);
      this.blades.push(arm);
    }
    g.visible = false;
  }

  /** Per-frame animation; call only while the cockpit view is on. */
  update(dt: number, s: CockpitState): void {
    this.time += dt;
    const spin = this.wheel.getObjectByName('spin')!;
    // the driver sees the wheel from behind it (-z), so left lock turns it toward +x over the top
    spin.rotation.z = -s.steer * 9;
    // finish the stroke before parking
    if (s.wipers) this.wiping = true;
    if (this.wiping) {
      this.wipeT += dt / 1.25;
      if (this.wipeT >= 1) {
        this.wipeT %= 1;
        if (!s.wipers) {
          this.wiping = false;
          this.wipeT = 0;
        }
      }
    }
    const x = 0.5 - 0.5 * Math.cos(this.wipeT * Math.PI * 2);
    for (const b of this.blades) b.rotation.z = 3.05 - x * 1.85;
    const u = this.glass.uniforms;
    u.uTime.value = this.time;
    u.uRain.value = s.rain;
    u.uWipeOn.value = this.wiping ? 1 : 0;
    u.uWipeT.value = this.wipeT;
    u.uSpeed.value = s.speedKmh / 3.6;
    (u.uSky.value as THREE.Color).copy(s.sky);
    this.powerShown += (s.power - this.powerShown) * Math.min(1, dt * 6);
    // displays sit well under the daylight outside, and dim at night
    this.screenMat.color.setScalar(0.62 - 0.42 * s.night);
    this.screenAge += dt;
    if (this.screenAge > 0.08) {
      this.screenAge = 0;
      this.drawScreen(s);
    }
  }

  private drawScreen(s: CockpitState): void {
    const g = this.screen;
    const H = SCREEN_H;
    g.fillStyle = '#04060a';
    g.fillRect(0, 0, SCREEN_W, H);
    const font = (w: number, px: number): string => `${w} ${px}px "Barlow", "Inter", "Helvetica Neue", Arial, sans-serif`;
    // ---- cluster (left 860 px): power arc, speed, gear, limit
    const cx = 440;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#f2f6fa';
    g.font = font(600, 158);
    g.fillText(String(Math.round(Math.abs(s.speedKmh))), cx, 182);
    g.font = font(500, 28);
    g.fillStyle = '#8d9aa8';
    g.fillText('km/h', cx, 222);
    // power / charge bar curving under the speed
    const pw = 300;
    g.lineCap = 'round';
    g.lineWidth = 9;
    g.strokeStyle = '#1b232c';
    g.beginPath();
    g.moveTo(cx - pw, 252);
    g.quadraticCurveTo(cx, 268, cx + pw, 252);
    g.stroke();
    const p = Math.max(-1, Math.min(1, this.powerShown));
    if (Math.abs(p) > 0.01) {
      g.strokeStyle = p > 0 ? '#58b4ff' : '#49d98a';
      g.beginPath();
      const n = 24;
      for (let i = 0; i <= n; i++) {
        const t = (p * i) / n;
        const y = 260 - 8 * t * t;
        if (i === 0) g.moveTo(cx, y);
        else g.lineTo(cx + pw * t, y);
      }
      g.stroke();
    }
    // gear selector
    g.font = font(600, 36);
    const gears = ['P', 'R', 'N', 'D'];
    gears.forEach((k, i) => {
      const on = s.gear.startsWith(k) || (k === 'D' && /^\d/.test(s.gear));
      g.fillStyle = on ? '#ffffff' : '#46525f';
      g.fillText(k, 112 + i * 40, 226);
    });
    // Canadian maximum-speed sign
    const lx = 742;
    g.fillStyle = '#f4f4f2';
    roundRect(g, lx - 42, 74, 84, 106, 9);
    g.fill();
    g.strokeStyle = '#15171a';
    g.lineWidth = 3;
    roundRect(g, lx - 37, 79, 74, 96, 6);
    g.stroke();
    g.fillStyle = '#121417';
    g.font = font(700, 13);
    g.fillText('MAXIMUM', lx, 101);
    g.font = font(700, s.limitKmh >= 100 ? 41 : 54);
    g.fillText(String(Math.round(s.limitKmh)), lx, s.limitKmh >= 100 ? 151 : 155);
    // telltales
    const arrow = (x: number, dir: number, on: boolean): void => {
      g.fillStyle = on ? '#3ee06f' : '#16201b';
      g.beginPath();
      g.moveTo(x + dir * 26, 46);
      g.lineTo(x, 26);
      g.lineTo(x, 38);
      g.lineTo(x - dir * 20, 38);
      g.lineTo(x - dir * 20, 54);
      g.lineTo(x, 54);
      g.lineTo(x, 66);
      g.fill();
    };
    arrow(cx - 230, -1, s.signalL);
    arrow(cx + 230, 1, s.signalR);
    const hh = Math.floor(s.hour) % 24;
    const mm = Math.floor((s.hour % 1) * 60);
    g.fillStyle = '#b8c4cf';
    g.font = font(500, 30);
    g.textAlign = 'left';
    g.fillText(`${hh}:${String(mm).padStart(2, '0')}`, 92, 58);
    if (s.headlights) {
      g.fillStyle = '#3ee06f';
      g.font = font(700, 24);
      g.fillText('≡D', 96, 112);
    }
    // ---- map (right)
    const mx = 880;
    const mw = SCREEN_W - mx;
    g.save();
    g.beginPath();
    g.rect(mx, 0, mw, H);
    g.clip();
    if (s.map && s.map.width > 0) {
      const k = Math.max(mw / s.map.width, H / s.map.height);
      g.drawImage(s.map, mx + mw / 2 - (s.map.width * k) / 2, H / 2 - (s.map.height * k) / 2, s.map.width * k, s.map.height * k);
    }
    const grd = g.createLinearGradient(mx, 0, mx + 60, 0);
    grd.addColorStop(0, '#04060a');
    grd.addColorStop(1, 'rgba(4,6,10,0)');
    g.fillStyle = grd;
    g.fillRect(mx, 0, 60, H);
    g.fillStyle = 'rgba(6,9,14,0.82)';
    roundRect(g, mx + 70, H - 66, Math.min(mw - 90, 40 + s.street.length * 17), 48, 12);
    g.fill();
    g.fillStyle = '#eef3f8';
    g.font = font(600, 30);
    g.fillText(s.street, mx + 88, H - 32);
    g.restore();
    this.screenTex.needsUpdate = true;
  }

  /** Render the street behind into the mirrors (one of the two each frame). */
  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene, car: THREE.Object3D): void {
    this.frame++;
    const rear = this.frame % 2 === 0 || this.frame < 3;
    const cam = rear ? this.rearCam : this.sideCam;
    const rt = rear ? this.rearRT : this.sideRT;
    const from = rear ? new THREE.Vector3(0, 1.27, -0.4) : new THREE.Vector3(0.98, 1.03, 0.8);
    const to = rear ? new THREE.Vector3(0, 0.95, -12) : new THREE.Vector3(2.4, 0.75, -10);
    cam.position.copy(car.localToWorld(from));
    cam.lookAt(car.localToWorld(to));
    cam.updateMatrixWorld();
    const vis = car.visible;
    car.visible = false;
    const prev = renderer.getRenderTarget();
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
    car.visible = vis;
  }

  dispose(): void {
    this.rearRT.dispose();
    this.sideRT.dispose();
    this.screenTex.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Rounded rectangle in the xy plane facing +z, uv 0..1. */
function roundedPlane(w: number, h: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ShapeGeometry(s, 8);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  return g;
}
