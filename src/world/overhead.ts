/**
 * TTC streetcar overhead for downtown mixed-traffic streets (Queen, King,
 * Dundas, College): direct suspension, ONE grooved bronze contact wire per
 * track at 5.5 m above the rails, hung from galvanized span wires that run
 * straight across the street between raked steel poles on both sidewalks
 * (no centre poles, no messenger wire, no guy wires). Spans every ~30-35 m
 * with rod insulators near each pole and between the hangers, a ±0.2 m
 * pantograph zig-zag, extra diagonal spans over intersections (a modest
 * spiderweb), and a parallel feeder cable along one side.
 *
 * Wires are rendered as camera-facing ribbons whose width is clamped in the
 * vertex shader to a minimum on-screen size, with the true-width/drawn-width
 * ratio applied as alpha (pixel coverage). A 9 mm wire therefore never
 * breaks up into dashes or vanishes at distance — it fades out exactly as
 * much as its sub-pixel coverage says — and it is still lit by the scene's
 * sun, sky and environment through the standard PBR path.
 *
 * Poles optionally carry Toronto Hydro cobra-head streetlights and TTC stop
 * flags (red/white/red band + 2013-style stop plate).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CollisionWorld } from '../physics/collision';
import type { EdgeRT, RoadNetwork } from './network';
import { polylineAt } from '../core/math';
import { STREETCAR_STOPS } from './map';

/** Top of rail above the road datum (rails are drawn flush at the marking height). */
export const RAIL_TOP_Y = 0.055;
/** Contact wire height above top of rail (18 ft). */
export const CONTACT_WIRE_HEIGHT = 5.5;
/** Track centres sit ±1.65 m from the street centreline (3.3 m apart). */
export const TRACK_OFFSET = 1.65;

const SIDEWALK_TOP = 0.14; // sidewalk surface above the road datum
const POLE_SETBACK = 0.6; // pole axis behind the curb face
const POLE_H = 9.6;
const POLE_R0 = 0.155; // base radius (~0.31 m diameter)
const POLE_R1 = 0.095;
const POLE_RAKE = (1.6 * Math.PI) / 180; // lean away from the street
const SPAN_ATTACH = 7.0; // span clamp height above the sidewalk
const HANGER_DROP = 0.5; // span wire above the contact wire at a hanger
const STAGGER = 0.2;
const CORNER_GAP = 4.6; // corner span this far beyond the intersection radius
const SPACING = 32;

/**
 * Front door (door 1) of a Flexity standing with its centre on a stop point:
 * TTC stop flags sit where the operator opens the front door.
 */
export const STOP_FLAG_OFFSET = 12.2;

/**
 * Stop-flag placements matching where the streetcar actually halts (it
 * stops with its centre at the stop's edge s in both directions), for
 * `buildStreetcarOverhead({ stopFlags })`. side -1 = right of the edge's
 * from→to direction (eastbound curb on Queen), +1 = left (westbound).
 */
export function streetcarStopFlags(stops = STREETCAR_STOPS): Array<{ edgeId: string; s: number; side: 1 | -1; label: string }> {
  const out: Array<{ edgeId: string; s: number; side: 1 | -1; label: string }> = [];
  for (const st of stops) {
    out.push({ edgeId: st.edgeId, s: st.s + STOP_FLAG_OFFSET, side: -1, label: 'Eastbound' });
    out.push({ edgeId: st.edgeId, s: st.s - STOP_FLAG_OFFSET, side: 1, label: 'Westbound' });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* contact-wire registry (for pantographs)                             */
/* ------------------------------------------------------------------ */

const WIRE_CELL = 10;
const wireGrid = new Map<string, Array<[THREE.Vector3, THREE.Vector3]>>();

function registerWire(pts: THREE.Vector3[]): void {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const keys = new Set<string>();
    for (const t of [0, 0.5, 1]) {
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      keys.add(`${Math.floor(x / WIRE_CELL)},${Math.floor(z / WIRE_CELL)}`);
    }
    for (const k of keys) {
      let arr = wireGrid.get(k);
      if (!arr) wireGrid.set(k, (arr = []));
      arr.push([a, b]);
    }
  }
}

/**
 * World height of the contact wire nearest (x, z) — what a pantograph at
 * that point touches — or null if no wire is within 0.8 m in plan.
 */
export function overheadWireHeightAt(x: number, z: number): number | null {
  const arr = wireGrid.get(`${Math.floor(x / WIRE_CELL)},${Math.floor(z / WIRE_CELL)}`);
  if (!arr) return null;
  let best = 0.8;
  let y: number | null = null;
  for (const [a, b] of arr) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-9) continue;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / l2));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      y = a.y + (b.y - a.y) * t;
    }
  }
  return y;
}

/** Forget registered wires (rebuilds / tests). */
export function clearOverheadRegistry(): void {
  wireGrid.clear();
}

/* Night hook fan-out: streetcars register here so one `setNight` drives both. */
const nightListeners: Array<(f: number) => void> = [];

/** Subscribe to the overhead's night factor (the Flexity fleet registers itself). */
export function onStreetcarNight(cb: (f: number) => void): void {
  nightListeners.push(cb);
}

/* ------------------------------------------------------------------ */
/* wire material: screen-space-stable thin cylinders                   */
/* ------------------------------------------------------------------ */

const wireViewportH = { value: 1080 };
const wireMinPx = { value: 1.5 };
/**
 * Coverage floor: a real 12 mm wire against a bright sky stays visible far
 * past where its physical pixel coverage would say (contrast, and the eye's
 * resolution far exceeds the frame's), so distant wires bottom out at this
 * opacity instead of fading to nothing.
 */
const wireMinAlpha = { value: 0.55 };
const _vp = new THREE.Vector4();

let wireMat: THREE.MeshStandardMaterial | null = null;

/**
 * PBR material for wire ribbons built by `WireBuilder`: positions are the
 * wire axis (mesh-local, rigid transforms only), expanded in the vertex shader
 * perpendicular to both the wire and the view ray to max(true radius,
 * minPx/2 pixels); alpha = true/drawn width.
 */
export function wireMaterial(): THREE.MeshStandardMaterial {
  if (wireMat) return wireMat;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.35, transparent: true, depthWrite: false });
  m.onBeforeCompile = (sh): void => {
    sh.uniforms.uWireViewportH = wireViewportH;
    sh.uniforms.uWireMinPx = wireMinPx;
    sh.uniforms.uWireMinAlpha = wireMinAlpha;
    sh.vertexShader = sh.vertexShader
      .replace(
        'void main() {',
        `attribute vec3 aTangent;
attribute float aSide;
attribute float aRadius;
uniform float uWireViewportH;
uniform float uWireMinPx;
uniform float uWireMinAlpha;
varying float vWireCoverage;
void main() {`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `// world-space axis point and tangent (the mesh may sit under a moved group; no scale)
mat3 wRot = mat3(modelMatrix);
vec3 wAxis = (modelMatrix * vec4(position, 1.0)).xyz;
vec3 wView = cameraPosition - wAxis;
wView /= max(length(wView), 1e-4);
vec3 wT = normalize(wRot * aTangent);
vec3 wSide = cross(wT, wView);
float wSideLen = length(wSide);
wSide = wSideLen > 1e-4 ? wSide / wSideLen : vec3(1.0, 0.0, 0.0);
float wDepth = max(-(viewMatrix * vec4(wAxis, 1.0)).z, 0.05);
float wPx = 2.0 * wDepth / (projectionMatrix[1][1] * uWireViewportH);
float wHalf = max(aRadius, uWireMinPx * 0.5 * wPx);
// the floor relaxes with distance so the vanishing point doesn't clot into a dark smudge
float wFloor = uWireMinAlpha * mix(1.0, 0.3, smoothstep(60.0, 260.0, wDepth));
vWireCoverage = max(clamp(aRadius / wHalf, 0.0, 1.0), wFloor);
vec3 wFacing = normalize(wView - wT * dot(wView, wT));
// a rounded normal across the ribbon so the wire shades like a cylinder
vec3 objectNormal = transpose(wRot) * normalize(wFacing + wSide * aSide * 0.5);`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = position + transpose(wRot) * (wSide * (aSide * wHalf));');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying float vWireCoverage;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.a *= vWireCoverage;');
  };
  wireMat = m;
  return m;
}

/** Keep the shader's pixel size in sync with whatever target is being drawn. */
function trackViewport(mesh: THREE.Mesh): void {
  mesh.onBeforeRender = (renderer): void => {
    renderer.getCurrentViewport(_vp);
    if (_vp.w > 0) wireViewportH.value = _vp.w;
  };
}

/** Accumulates wire polylines (axis points + radius + colour) into one ribbon geometry. */
export class WireBuilder {
  private pos: number[] = [];
  private tan: number[] = [];
  private side: number[] = [];
  private rad: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  private c = new THREE.Color();

  /** A wire through `pts` (world space) of radius r metres and sRGB colour. */
  add(pts: THREE.Vector3[], r: number, color: number): void {
    if (pts.length < 2) return;
    this.c.set(color);
    const base = this.pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const t = new THREE.Vector3().subVectors(b, a).normalize();
      for (const s of [-1, 1]) {
        this.pos.push(pts[i].x, pts[i].y, pts[i].z);
        this.tan.push(t.x, t.y, t.z);
        this.side.push(s);
        this.rad.push(r);
        this.col.push(this.c.r, this.c.g, this.c.b);
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = base + i * 2;
      this.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }

  /** Straight wire a→b subdivided (keeps the miter tangents exact on long spans). */
  line(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number): void {
    this.add([a, b], r, color);
  }

  build(): THREE.Mesh | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aTangent', new THREE.Float32BufferAttribute(this.tan, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(this.side, 1));
    g.setAttribute('aRadius', new THREE.Float32BufferAttribute(this.rad, 1));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    // the shader replaces the normal; a dummy keeps three's attribute checks happy
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(this.pos.length), 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    if (g.boundingSphere) g.boundingSphere.radius += 2;
    const mesh = new THREE.Mesh(g, wireMaterial());
    mesh.name = 'overhead-wires';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    // draw after the opaque world but before nearer glass (windshields)
    mesh.renderOrder = 1;
    trackViewport(mesh);
    return mesh;
  }
}

/* ------------------------------------------------------------------ */
/* static meshes (poles, lamps, stop flags)                            */
/* ------------------------------------------------------------------ */

type PartKey = 'poleDark' | 'poleGalv' | 'poleConc' | 'base' | 'footing' | 'fitting' | 'luminaire' | 'lens' | 'stopRed' | 'stopWhite';

let partMats: Map<PartKey, THREE.Material> | null = null;
let lensMat: THREE.MeshStandardMaterial | null = null;

function stopPlateTexture(dirWord: string): THREE.CanvasTexture {
  const W = 256;
  const H = 683;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f1';
  g.fillRect(0, 0, W, H);
  // red top bar: TTC logo + streetcar pictogram
  g.fillStyle = '#da291c';
  g.fillRect(0, 0, W, 150);
  g.fillStyle = '#f4f4f1';
  g.font = 'italic 900 70px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('TTC', W / 2, 52);
  // streetcar icon: rounded body, windows band, pantograph
  g.fillRect(58, 104, 140, 30);
  g.fillStyle = '#da291c';
  for (let i = 0; i < 5; i++) g.fillRect(66 + i * 26, 110, 18, 10);
  g.fillStyle = '#f4f4f1';
  g.fillRect(122, 92, 4, 12);
  g.fillRect(108, 90, 32, 3);
  // route bubble
  g.fillStyle = '#da291c';
  const bx = 38;
  const by = 200;
  const bw = 180;
  const bh = 110;
  g.beginPath();
  g.moveTo(bx + 20, by);
  g.arcTo(bx + bw, by, bx + bw, by + bh, 20);
  g.arcTo(bx + bw, by + bh, bx, by + bh, 20);
  g.arcTo(bx, by + bh, bx, by, 20);
  g.arcTo(bx, by, bx + bw, by, 20);
  g.fill();
  g.fillStyle = '#f4f4f1';
  g.font = '800 86px sans-serif';
  g.fillText('501', W / 2, by + bh / 2 + 4);
  // night-route bubble (Blue Night 301)
  g.fillStyle = '#1f4fa8';
  g.fillRect(70, 338, 116, 62);
  g.fillStyle = '#f4f4f1';
  g.font = '800 48px sans-serif';
  g.fillText('301', W / 2, 371);
  // stop number
  g.fillStyle = '#1b1b1b';
  g.font = '700 34px sans-serif';
  g.fillText('Stop 4137', W / 2, 455);
  g.font = '600 22px sans-serif';
  g.fillText('Text 898882', W / 2, 497);
  // red bottom bar with direction
  g.fillStyle = '#da291c';
  g.fillRect(0, H - 130, W, 130);
  g.fillStyle = '#f4f4f1';
  g.font = '800 40px sans-serif';
  g.fillText(dirWord, W / 2, H - 65);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const plateMats = new Map<string, THREE.MeshStandardMaterial>();
function plateMat(dirWord: string): THREE.MeshStandardMaterial {
  let m = plateMats.get(dirWord);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ map: stopPlateTexture(dirWord), roughness: 0.5, metalness: 0 });
    plateMats.set(dirWord, m);
  }
  return m;
}

function materials(): Map<PartKey, THREE.Material> {
  if (partMats) return partMats;
  const std = (color: number, rough: number, metal: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  lensMat = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.25, metalness: 0, emissive: new THREE.Color(0xffa850), emissiveIntensity: 0 });
  partMats = new Map<PartKey, THREE.Material>([
    ['poleDark', std(0x2a2c2e, 0.55, 0.45)],
    // weathered hot-dip galvanizing: dull, mostly diffuse grey (a fresh mirror-zinc pole reads white against the sky env)
    ['poleGalv', std(0x80858a, 0.62, 0.5)],
    ['poleConc', std(0x9a9892, 0.9, 0)],
    ['base', std(0x26282a, 0.7, 0.3)],
    ['footing', std(0x9e9b95, 0.92, 0)],
    ['fitting', std(0x3b3d40, 0.5, 0.6)],
    ['luminaire', std(0x8e9295, 0.45, 0.55)],
    ['lens', lensMat],
    ['stopRed', std(0xb5231a, 0.55, 0)],
    ['stopWhite', std(0xe6e6e2, 0.55, 0)],
  ]);
  return partMats;
}

class PartBatch {
  private lists = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  add(key: string, mat: THREE.Material, geo: THREE.BufferGeometry, m: THREE.Matrix4): void {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    let l = this.lists.get(key);
    if (!l) this.lists.set(key, (l = { mat, geos: [] }));
    l.geos.push(g);
  }
  build(group: THREE.Group): void {
    for (const [key, { mat, geos }] of this.lists) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `overhead-${key}`;
      mesh.castShadow = key !== 'lens';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.lists.clear();
  }
}

/* ------------------------------------------------------------------ */
/* layout                                                              */
/* ------------------------------------------------------------------ */

export interface OverheadPole {
  x: number;
  z: number;
  /** Sidewalk surface height at the pole base. */
  y: number;
  /** Heading pointing from the pole toward the street (forward = (sin h, cos h)). */
  heading: number;
  /** +1 = left of the edge's from→to direction, -1 = right. */
  side: 1 | -1;
  edgeId: string;
  s: number;
  /** Carries a cobra-head streetlight. */
  light: boolean;
  /** Carries a TTC stop flag. */
  stop: boolean;
}

export interface OverheadOptions {
  /** Nominal span spacing (m). */
  spacing?: number;
  /** Cobra-head streetlights on the poles. */
  streetlights?: 'both' | 'staggered' | 'none';
  /** TTC stop flags: pole station nudged to `s` on the given side of the edge. */
  stopFlags?: Array<{ edgeId: string; s: number; side: 1 | -1; label?: string }>;
  /** Keep poles away from these spots (PXOs, driveways). */
  avoid?: Array<{ edgeId: string; s: number; r: number }>;
  /** Register a 'pole' circle collider per pole. */
  collision?: CollisionWorld;
}

export interface StreetcarOverhead {
  group: THREE.Group;
  poles: OverheadPole[];
  /** Cobra-head lamp positions (lamp centre) and the sidewalk height under each, for light pools. */
  lamps: Array<{ x: number; y: number; z: number; heading: number; groundY: number }>;
  setNight(f: number): void;
}

interface Station {
  s: number;
  corner: boolean;
  /** TTC stop flags carried by this station's poles. */
  flags: Array<{ side: 1 | -1; label: string }>;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);

/** Planar frame of an edge at s: centre point, forward and left unit vectors, road height. */
function frameAt(edge: EdgeRT, s: number): { p: THREE.Vector2; f: THREE.Vector2; l: THREE.Vector2; y: number } {
  const len = edge.len;
  const smp = polylineAt(edge.center, Math.min(Math.max(s, 0), len));
  const f = new THREE.Vector2(smp.dir.x, smp.dir.z);
  const p = new THREE.Vector2(smp.point.x, smp.point.z);
  // extrapolate straight beyond the ends (terminal spans past the last node)
  if (s < 0) p.addScaledVector(f, s);
  if (s > len) p.addScaledVector(f, s - len);
  return { p, f, l: new THREE.Vector2(f.y, -f.x), y: edge.elev(Math.min(Math.max(s, 0), len)) };
}

/**
 * Build the overhead for the given streetcar edges (in route order or not;
 * shared nodes are detected). Returns the group to add to the scene, the
 * pole list (for streetlights, stop flags, colliders, keeping trees away),
 * lamp positions and a night hook (cobra-head lenses + the Flexity fleet).
 */
export function buildStreetcarOverhead(net: RoadNetwork, edgeIds: string[], rng: () => number, opts: OverheadOptions = {}): StreetcarOverhead {
  const group = new THREE.Group();
  group.name = 'streetcar-overhead';
  const mats = materials();
  const parts = new PartBatch();
  const poles: OverheadPole[] = [];
  const lamps: StreetcarOverhead['lamps'] = [];
  const spacing = opts.spacing ?? SPACING;
  const lightMode = opts.streetlights ?? 'both';
  const edges = edgeIds.map((id) => net.edges.get(id)).filter((e): e is EdgeRT => !!e);
  const edgeSet = new Set(edges.map((e) => e.def.id));

  // node → overhead edges touching it
  const nodeEdges = new Map<string, EdgeRT[]>();
  for (const e of edges) {
    for (const n of [e.def.from, e.def.to]) {
      let arr = nodeEdges.get(n);
      if (!arr) nodeEdges.set(n, (arr = []));
      arr.push(e);
    }
  }

  /* ---------------- stations per edge ---------------- */
  const stationsOf = new Map<string, Station[]>();
  for (const e of edges) {
    const r0 = net.node(e.def.from).radius;
    const r1 = net.node(e.def.to).radius;
    const s0 = r0 + CORNER_GAP;
    const s1 = e.len - r1 - CORNER_GAP;
    const st: Station[] = [{ s: s0, corner: true, flags: [] }];
    const n = Math.max(1, Math.round((s1 - s0) / spacing));
    for (let k = 1; k < n; k++) st.push({ s: s0 + ((s1 - s0) * k) / n + (rng() - 0.5) * 3.0, corner: false, flags: [] });
    st.push({ s: s1, corner: true, flags: [] });
    // terminal spans beyond route-end nodes
    if ((nodeEdges.get(e.def.from)?.length ?? 0) === 1) st.unshift({ s: -(r0 + CORNER_GAP), corner: true, flags: [] });
    if ((nodeEdges.get(e.def.to)?.length ?? 0) === 1) st.push({ s: e.len + r1 + CORNER_GAP, corner: true, flags: [] });
    stationsOf.set(e.def.id, st);
  }
  // push stations off avoided spots, then claim one station per stop flag
  for (const av of opts.avoid ?? []) {
    const st = stationsOf.get(av.edgeId);
    if (!st) continue;
    for (const x of st) {
      if (x.corner || Math.abs(x.s - av.s) >= av.r) continue;
      x.s = av.s + Math.sign(x.s - av.s || 1) * av.r;
    }
  }
  const claimed = new Set<Station>();
  for (const sf of opts.stopFlags ?? []) {
    const st = stationsOf.get(sf.edgeId);
    if (!st) continue;
    const label = sf.label ?? (sf.side < 0 ? 'Eastbound' : 'Westbound');
    const cornerNear = st.find((x) => x.corner && Math.abs(x.s - sf.s) < 7);
    if (cornerNear) {
      cornerNear.flags.push({ side: sf.side, label });
      continue;
    }
    let best: Station | null = null;
    for (const x of st) if (!x.corner && !claimed.has(x) && (!best || Math.abs(x.s - sf.s) < Math.abs(best.s - sf.s))) best = x;
    if (!best) continue;
    claimed.add(best);
    best.s = sf.s;
    best.flags.push({ side: sf.side, label });
  }
  for (const st of stationsOf.values()) st.sort((a, b) => a.s - b.s);

  /* ---------------- poles ---------------- */
  interface PoleRT {
    base: THREE.Vector3;
    /** Unit vector pole → street (planar). */
    toStreet: THREE.Vector2;
    attach: THREE.Vector3;
    feeder: THREE.Vector3;
  }
  const poleAt = new Map<string, PoleRT>();
  const poleKey = (edgeId: string, s: number, side: number): string => `${edgeId}|${s.toFixed(2)}|${side}`;
  /** Point on the raked pole axis at height h above the base. */
  const onPole = (base: THREE.Vector3, toStreet: THREE.Vector2, h: number): THREE.Vector3 => {
    const lean = Math.tan(POLE_RAKE) * h;
    return new THREE.Vector3(base.x - toStreet.x * lean, base.y + h, base.z - toStreet.y * lean);
  };
  const addPole = (edge: EdgeRT, st: Station, side: 1 | -1, stationIdx: number): void => {
    const fr = frameAt(edge, st.s);
    const off = side * ((side > 0 ? edge.halfL : edge.halfR) + POLE_SETBACK);
    const x = fr.p.x + fr.l.x * off;
    const z = fr.p.y + fr.l.y * off;
    const y = fr.y + SIDEWALK_TOP;
    const toStreet = new THREE.Vector2(-fr.l.x * side, -fr.l.y * side);
    const base = new THREE.Vector3(x, y, z);
    const heading = Math.atan2(toStreet.x, toStreet.y);
    // which finish: TTC dark steel on one side, a Hydro mix on the other
    const r = rng();
    const kind: PartKey = side > 0 ? (r < 0.85 ? 'poleDark' : 'poleGalv') : r < 0.5 ? 'poleGalv' : r < 0.8 ? 'poleDark' : 'poleConc';
    const conc = kind === 'poleConc';
    // lean the top away from the street (axis along the curb)
    const rake = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(-toStreet.y, 0, toStreet.x), POLE_RAKE);
    // pole shaft (tapered; spun concrete is fatter)
    const r0 = conc ? 0.17 : POLE_R0;
    const r1 = conc ? 0.11 : POLE_R1;
    const shaft = new THREE.CylinderGeometry(r1, r0, POLE_H, conc ? 14 : 16, 1, false);
    shaft.translate(0, POLE_H / 2, 0);
    _m.compose(base, rake, _one);
    parts.add(kind, mats.get(kind)!, shaft, _m);
    // cap
    const cap = new THREE.SphereGeometry(r1 * 1.05, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.translate(0, POLE_H, 0);
    parts.add(kind, mats.get(kind)!, cap, _m);
    if (!conc) {
      // cast base cover + anchor flange
      const cover = new THREE.CylinderGeometry(r0 + 0.035, r0 + 0.06, 0.5, 16);
      cover.translate(0, 0.25, 0);
      parts.add('base', mats.get('base')!, cover, _m);
    }
    const foot = new THREE.CylinderGeometry(0.34, 0.34, 0.02, 18);
    foot.translate(0, 0.005, 0);
    _m.compose(base, new THREE.Quaternion(), _one);
    parts.add('footing', mats.get('footing')!, foot, _m);
    // span clamp band + eye bracket toward the street
    const att = onPole(base, toStreet, SPAN_ATTACH);
    const rAtt = r0 + (r1 - r0) * (SPAN_ATTACH / POLE_H);
    const band = new THREE.CylinderGeometry(rAtt + 0.018, rAtt + 0.018, 0.14, 14);
    _m.compose(att, rake, _one);
    parts.add('fitting', mats.get('fitting')!, band, _m);
    const eye = new THREE.BoxGeometry(0.05, 0.06, 0.16);
    eye.translate(0, 0, rAtt + 0.08);
    _q.setFromEuler(_e.set(0, heading, 0));
    _m.compose(att, _q, _one);
    parts.add('fitting', mats.get('fitting')!, eye, _m);
    const attach = att.clone().add(new THREE.Vector3(toStreet.x, 0, toStreet.y).multiplyScalar(rAtt + 0.15));
    // feeder bracket on the left-side poles
    const fd = onPole(base, toStreet, 8.25);
    const feeder = fd.clone().add(new THREE.Vector3(toStreet.x, 0, toStreet.y).multiplyScalar(-(rAtt + 0.22)));
    if (side > 0) {
      const arm = new THREE.BoxGeometry(0.06, 0.06, 0.34);
      arm.translate(0, 0, -(rAtt + 0.12));
      _m.compose(fd, _q, _one);
      parts.add('fitting', mats.get('fitting')!, arm, _m);
      const ins = new THREE.CylinderGeometry(0.035, 0.045, 0.14, 8);
      ins.translate(0, 0.07, 0);
      _m.compose(feeder.clone().add(new THREE.Vector3(0, 0.0, 0)), new THREE.Quaternion(), _one);
      parts.add('fitting', mats.get('fitting')!, ins, _m);
    }
    // streetlight: tapered davit arm + cobra head over the curb lane
    const lit = lightMode === 'both' || (lightMode === 'staggered' && (stationIdx + (side > 0 ? 0 : 1)) % 2 === 0);
    if (lit) {
      const top = onPole(base, toStreet, POLE_H - 0.45);
      const reach = 2.4;
      const ts = new THREE.Vector3(toStreet.x, 0, toStreet.y);
      const tip = top.clone().addScaledVector(ts, reach).add(new THREE.Vector3(0, 0.32, 0));
      const mid = top.clone().addScaledVector(ts, reach * 0.45).add(new THREE.Vector3(0, 0.38, 0));
      const curve = new THREE.QuadraticBezierCurve3(top, mid, tip);
      const tube = new THREE.TubeGeometry(curve, 10, 0.045, 8, false);
      parts.add(kind === 'poleConc' ? 'poleGalv' : kind, mats.get(kind === 'poleConc' ? 'poleGalv' : kind)!, tube, new THREE.Matrix4());
      // cobra head: elongated aluminium housing, flat lens underneath, slight up-tilt
      const head = new THREE.SphereGeometry(1, 14, 8);
      head.scale(0.19, 0.11, 0.42);
      head.translate(0, 0, 0.3);
      _q.setFromEuler(_e.set(-0.06, heading, 0, 'YXZ'));
      _m.compose(tip.clone().add(new THREE.Vector3(0, -0.02, 0)), _q, _one);
      parts.add('luminaire', mats.get('luminaire')!, head, _m);
      const lens = new THREE.PlaneGeometry(0.28, 0.56);
      lens.rotateX(Math.PI / 2);
      lens.translate(0, -0.1, 0.3);
      parts.add('lens', mats.get('lens')!, lens, _m);
      const lampPos = tip.clone().addScaledVector(ts, 0.32);
      lamps.push({ x: lampPos.x, y: lampPos.y - 0.1, z: lampPos.z, heading, groundY: base.y });
    }
    // TTC stop flag
    const stops = st.flags.filter((q) => q.side === side);
    for (const sf of stops) {
      const bands: Array<[PartKey, number, number]> = [
        ['stopRed', 1.47, 1.65],
        ['stopWhite', 1.65, 2.35],
        ['stopRed', 2.35, 2.53],
      ];
      for (const [k, y0, y1] of bands) {
        const rr = r0 + (r1 - r0) * (((y0 + y1) / 2) / POLE_H) + 0.004;
        const sleeve = new THREE.CylinderGeometry(rr, rr, y1 - y0, 18, 1, true);
        sleeve.translate(0, (y0 + y1) / 2, 0);
        _m.compose(base, rake, _one);
        parts.add(k, mats.get(k)!, sleeve, _m);
      }
      // plate: perpendicular to the curb, extending away from the street, both faces
      const pc = onPole(base, toStreet, 2.55);
      const ts = new THREE.Vector3(toStreet.x, 0, toStreet.y);
      pc.addScaledVector(ts, -(0.13 + 0.15));
      const along = new THREE.Vector3(-toStreet.y, 0, toStreet.x); // street direction
      for (const face of [1, -1]) {
        const plate = new THREE.PlaneGeometry(0.3, 0.8);
        const n = along.clone().multiplyScalar(face);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        _m.compose(pc.clone().addScaledVector(n, 0.006), q, _one);
        parts.add(`plate-${sf.label}`, plateMat(sf.label), plate, _m);
      }
      const edgeBox = new THREE.BoxGeometry(0.31, 0.81, 0.01);
      _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), along);
      _m.compose(pc, _q, _one);
      parts.add('fitting', mats.get('fitting')!, edgeBox, _m);
      // two strap brackets to the pole
      for (const by of [2.3, 2.8]) {
        const strap = new THREE.BoxGeometry(0.04, 0.03, 0.18);
        strap.translate(0, 0, -0.09);
        _q.setFromEuler(_e.set(0, heading, 0));
        _m.compose(onPole(base, toStreet, by).addScaledVector(ts, -0.1), _q, _one);
        parts.add('fitting', mats.get('fitting')!, strap, _m);
      }
    }
    opts.collision?.addCircle({ x, z, r: r0 + 0.05, tag: 'pole' });
    poles.push({ x, z, y, heading, side, edgeId: edge.def.id, s: st.s, light: lit, stop: stops.length > 0 });
    poleAt.set(poleKey(edge.def.id, st.s, side), { base, toStreet, attach, feeder });
  };

  for (const e of edges) {
    const st = stationsOf.get(e.def.id)!;
    st.forEach((x, i) => {
      addPole(e, x, 1, i);
      addPole(e, x, -1, i);
    });
  }

  /* ---------------- wires ---------------- */
  const wires = new Map<string, WireBuilder>();
  const W = (edgeId: string): WireBuilder => {
    let w = wires.get(edgeId);
    if (!w) wires.set(edgeId, (w = new WireBuilder()));
    return w;
  };
  // weathered: oxidised copper contact wire, dull galvanized spans, brown porcelain/fibreglass rods
  const C_CONTACT = 0x26221e;
  const C_SPAN = 0x5e6164;
  const C_INSUL = 0x5a4636;
  const C_HANGER = 0x232426;
  const C_FEEDER = 0x1a1b1d;
  const R_CONTACT = 0.005; // 2/0 grooved bronze trolley wire, ~10 mm
  const R_SPAN = 0.0042; // 5/16 in 7-strand galvanized
  const R_INSUL = 0.022;
  const R_FEEDER = 0.013;

  /** Contact-wire point for track t (+1 = left of edge direction) at station index k. */
  const hangerPt = (edge: EdgeRT, s: number, t: 1 | -1, k: number): THREE.Vector3 => {
    const fr = frameAt(edge, s);
    const lat = t * TRACK_OFFSET + (k % 2 === 0 ? STAGGER : -STAGGER);
    return new THREE.Vector3(fr.p.x + fr.l.x * lat, fr.y + RAIL_TOP_Y + CONTACT_WIRE_HEIGHT, fr.p.y + fr.l.y * lat);
  };

  /** Span wire from pole A to pole B through the hanger points (with insulators). */
  const span = (w: WireBuilder, a: THREE.Vector3, b: THREE.Vector3, hangers: THREE.Vector3[]): void => {
    const pts = [a, ...hangers.map((h) => h.clone().add(new THREE.Vector3(0, HANGER_DROP, 0))), b];
    // rod insulators 0.5-0.95 m out from each pole
    const at = (p: THREE.Vector3, q: THREE.Vector3, d: number): THREE.Vector3 => p.clone().add(q.clone().sub(p).normalize().multiplyScalar(d));
    const i0a = at(pts[0], pts[1], 0.5);
    const i0b = at(pts[0], pts[1], 0.95);
    const n = pts.length;
    const i1a = at(pts[n - 1], pts[n - 2], 0.5);
    const i1b = at(pts[n - 1], pts[n - 2], 0.95);
    w.line(pts[0], i0a, R_SPAN, C_SPAN);
    w.line(i0a, i0b, R_INSUL, C_INSUL);
    const inner = [i0b, ...pts.slice(1, n - 1), i1b];
    // double insulation: a short rod in the middle of the span between the hangers
    if (inner.length === 4) {
      const m0 = inner[1].clone().lerp(inner[2], 0.42);
      const m1 = inner[1].clone().lerp(inner[2], 0.58);
      w.add([inner[0], inner[1], m0], R_SPAN, C_SPAN);
      w.line(m0, m1, R_INSUL * 0.85, C_INSUL);
      w.add([m1, inner[2], inner[3]], R_SPAN, C_SPAN);
    } else {
      w.add(inner, R_SPAN, C_SPAN);
    }
    w.line(i1b, i1a, R_INSUL, C_INSUL);
    w.line(i1a, pts[n - 1], R_SPAN, C_SPAN);
    // hangers: insulated drop + ear clamp along the wire
    for (const h of hangers) {
      const top = h.clone().add(new THREE.Vector3(0, HANGER_DROP, 0));
      const mid = h.clone().add(new THREE.Vector3(0, 0.16, 0));
      w.line(top, mid, 0.016, C_HANGER);
      w.line(mid, h.clone().add(new THREE.Vector3(0, 0.012, 0)), 0.007, C_HANGER);
    }
  };

  const contactPolys = new Map<string, THREE.Vector3[]>(); // `${edgeId}|${t}` → hanger points in s order
  for (const e of edges) {
    const st = stationsOf.get(e.def.id)!;
    const w = W(e.def.id);
    for (const t of [1, -1] as const) contactPolys.set(`${e.def.id}|${t}`, st.map((x, k) => hangerPt(e, x.s, t, k)));
    st.forEach((x, k) => {
      const A = poleAt.get(poleKey(e.def.id, x.s, 1))!;
      const B = poleAt.get(poleKey(e.def.id, x.s, -1))!;
      span(w, A.attach, B.attach, [hangerPt(e, x.s, 1, k), hangerPt(e, x.s, -1, k)]);
      // ear clamps on the contact wires
      for (const t of [1, -1] as const) {
        const h = hangerPt(e, x.s, t, k);
        const f = frameAt(e, x.s).f;
        const d = new THREE.Vector3(f.x, 0, f.y).multiplyScalar(0.16);
        w.line(h.clone().sub(d).add(new THREE.Vector3(0, 0.006, 0)), h.clone().add(d).add(new THREE.Vector3(0, 0.006, 0)), 0.011, C_HANGER);
      }
    });
    // feeder along the left poles, sagging between them
    const fpts: THREE.Vector3[] = [];
    for (let k = 0; k < st.length; k++) {
      const p = poleAt.get(poleKey(e.def.id, st[k].s, 1))!.feeder;
      if (k > 0) {
        const q = fpts[fpts.length - 1];
        for (let i = 1; i < 8; i++) {
          const u = i / 8;
          const sag = 0.38 * 4 * u * (1 - u);
          fpts.push(new THREE.Vector3(q.x + (p.x - q.x) * u, q.y + (p.y - q.y) * u - sag, q.z + (p.z - q.z) * u));
        }
      }
      fpts.push(p);
    }
    w.add(fpts, R_FEEDER, C_FEEDER);
  }

  /* intersections: join the contact wires through shared nodes + diagonal spans */
  for (const [nodeId, list] of nodeEdges) {
    if (list.length !== 2) continue;
    const [ea, eb] = list;
    // orient both edges as "arriving" (a) and "departing" (b) through the node
    const aArrives = ea.def.to === nodeId;
    const bDeparts = eb.def.from === nodeId;
    const stA = stationsOf.get(ea.def.id)!;
    const stB = stationsOf.get(eb.def.id)!;
    const lastA = aArrives ? stA[stA.length - 1] : stA[0];
    const firstB = bDeparts ? stB[0] : stB[stB.length - 1];
    const w = W(ea.def.id);
    // diagonal spans corner to corner
    const sideA = (side: 1 | -1): 1 | -1 => (aArrives ? side : (-side as 1 | -1));
    const sideB = (side: 1 | -1): 1 | -1 => (bDeparts ? side : (-side as 1 | -1));
    const pA = (side: 1 | -1): THREE.Vector3 => poleAt.get(poleKey(ea.def.id, lastA.s, sideA(side)))!.attach;
    const pB = (side: 1 | -1): THREE.Vector3 => poleAt.get(poleKey(eb.def.id, firstB.s, sideB(side)))!.attach;
    // contact wire crossing: from A's last hanger to B's first hanger, per track (track side in travel frame)
    for (const t of [1, -1] as const) {
      const polyA = contactPolys.get(`${ea.def.id}|${sideA(t)}`)!;
      const polyB = contactPolys.get(`${eb.def.id}|${sideB(t)}`)!;
      const a = aArrives ? polyA[polyA.length - 1] : polyA[0];
      const b = bDeparts ? polyB[0] : polyB[polyB.length - 1];
      // the two diagonals cross each track near ±2.9 m from the node centre: hang the wire there
      const diagPts: THREE.Vector3[] = [];
      for (const [p, q] of [
        [pA(1), pB(-1)],
        [pA(-1), pB(1)],
      ] as Array<[THREE.Vector3, THREE.Vector3]>) {
        // intersect plan segment p→q with the wire line a→b
        const r = new THREE.Vector2(q.x - p.x, q.z - p.z);
        const s2 = new THREE.Vector2(b.x - a.x, b.z - a.z);
        const den = r.x * s2.y - r.y * s2.x;
        if (Math.abs(den) < 1e-6) continue;
        const u = ((a.x - p.x) * s2.y - (a.z - p.z) * s2.x) / den;
        const v = ((a.x - p.x) * r.y - (a.z - p.z) * r.x) / den;
        if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;
        diagPts.push(new THREE.Vector3(a.x + s2.x * v, a.y + (b.y - a.y) * v, a.z + s2.y * v));
      }
      diagPts.sort((p, q) => p.distanceTo(a) - q.distanceTo(a));
      const seq = [a, ...diagPts, b];
      contactPolys.set(`join|${nodeId}|${t}`, seq);
    }
    // diagonal span wires with hangers where they cross the tracks
    for (const [p, q] of [
      [pA(1), pB(-1)],
      [pA(-1), pB(1)],
    ] as Array<[THREE.Vector3, THREE.Vector3]>) {
      const hs: THREE.Vector3[] = [];
      for (const t of [1, -1] as const) {
        const seq = contactPolys.get(`join|${nodeId}|${t}`)!;
        for (const h of seq.slice(1, -1)) {
          // which diagonal does this hanger belong to? (closest in plan)
          const d = distToSeg2(h, p, q);
          if (d < 0.05) hs.push(h);
        }
      }
      hs.sort((h1, h2) => h1.distanceTo(p) - h2.distanceTo(p));
      if (hs.length) span(w, p, q, hs);
    }
  }

  // contact wires with sag between supports; register them for pantographs
  const sagged = (pts: THREE.Vector3[]): THREE.Vector3[] => {
    const out: THREE.Vector3[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = a.distanceTo(b);
      const n = Math.max(1, Math.ceil(len / 4));
      const sag = Math.min(0.09, len * 0.0022);
      for (let k = 1; k <= n; k++) {
        const u = k / n;
        out.push(new THREE.Vector3(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - sag * 4 * u * (1 - u), a.z + (b.z - a.z) * u));
      }
    }
    return out;
  };
  for (const [key, pts] of contactPolys) {
    const edgeId = key.startsWith('join|') ? edges[0].def.id : key.split('|')[0];
    const w = W(edgeSet.has(edgeId) ? edgeId : edges[0].def.id);
    const wire = sagged(pts);
    w.add(wire, R_CONTACT, C_CONTACT);
    registerWire(wire);
  }

  for (const w of wires.values()) {
    const mesh = w.build();
    if (mesh) group.add(mesh);
  }
  parts.build(group);

  const setNight = (f: number): void => {
    if (lensMat) lensMat.emissiveIntensity = f * 3.2;
    for (const cb of nightListeners) cb(f);
  };
  setNight(0);
  return { group, poles, lamps, setNight };
}

function distToSeg2(h: THREE.Vector3, p: THREE.Vector3, q: THREE.Vector3): number {
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const l2 = dx * dx + dz * dz;
  const t = Math.min(1, Math.max(0, ((h.x - p.x) * dx + (h.z - p.z) * dz) / l2));
  return Math.hypot(h.x - (p.x + dx * t), h.z - (p.z + dz * t));
}

