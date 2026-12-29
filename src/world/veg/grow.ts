/**
 * Procedural tree skeletons. A species definition (species.ts) and a
 * target height grow a branch hierarchy — trunk (with lean and sinuous
 * curvature), co-dominant leaders or a central leader with scaffold limbs,
 * sub-branches, and leaf-bearing twigs — bending under gravity and
 * phototropism, zig-zagging where the species does, and pruned to a lumpy
 * species-shaped crown envelope so silhouettes are irregular rather than
 * lollipops. Radii follow the pipe model (Leonardo's rule) from the twigs
 * down, rescaled so the trunk matches the species' diameter for its height.
 * Twigs carry oriented leaf cards; a voxel leaf-density grid then gives
 * every card and branch point an ambient-occlusion / sky-exposure term.
 *
 * Pure maths (no DOM / WebGL) so it can be unit-tested.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { SPECIES, type SpeciesDef, type SpeciesId } from './species';

export interface Branch {
  level: number;
  pts: THREE.Vector3[];
  radii: number[];
  /** Branch-sway weight at each point (0 at the trunk, grows toward twig tips). */
  bw: number[];
  /** Wind phase 0..1 (shared by a limb and its sub-branches). */
  phase: number;
  parent: Branch | null;
  /** Index on the parent polyline where this branch starts. */
  parentIdx: number;
  children: Branch[];
  /** Leaf-bearing terminal twig. */
  twig: boolean;
}

export interface LeafCard {
  /** Attach point (bottom edge centre of the card). */
  base: THREE.Vector3;
  /** Card v axis (attach → tip), unit. */
  up: THREE.Vector3;
  /** Card facing normal, unit. */
  normal: THREE.Vector3;
  size: number;
  cell: number;
  bw: number;
  phase: number;
  /** Random 0..1: LOD decimation order. */
  lodRank: number;
  /** 0..1: order in which cards drop for thin / declining / defoliating crowns. */
  healthRank: number;
  /** Sky exposure 0..1 (filled by computeOcclusion). */
  ao: number;
  /** Spatially coherent 0..1 tone: neighbouring sprays share tint and autumn turn order. */
  tone: number;
}

export interface Skeleton {
  species: SpeciesId;
  height: number;
  crownBaseY: number;
  crownCenter: THREE.Vector3;
  crownRadii: THREE.Vector3;
  branches: Branch[];
  cards: LeafCard[];
  /** AO per branch point (same indexing as branches[i].pts). */
  branchAO: number[][];
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

/** Random unit vector perpendicular to `d`. */
function perpendicular(d: THREE.Vector3, ang: number, out: THREE.Vector3): THREE.Vector3 {
  const ref = Math.abs(d.y) < 0.9 ? UP : _w.set(1, 0, 0);
  const a = _v.copy(ref).cross(d).normalize();
  const b = out.copy(d).cross(a).normalize();
  return out.copy(a).multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
}

/** Rotate `d` away from itself by `angle` toward the perpendicular at azimuth `az`. */
function branchDir(d: THREE.Vector3, angle: number, az: number): THREE.Vector3 {
  const p = perpendicular(d, az, new THREE.Vector3());
  return new THREE.Vector3().copy(d).multiplyScalar(Math.cos(angle)).addScaledVector(p, Math.sin(angle)).normalize();
}

/** Smooth 3D value noise in [0, 1] (hash lattice, seeded). */
function noise3(x: number, y: number, z: number, seed: number): number {
  const h = (i: number, j: number, k: number): number => {
    let n = (i * 374761393 + j * 668265263 + k * 1274126177 + seed * 974711) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number): number => a + (b - a) * t;
  return l(
    l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

interface Bump {
  th: number;
  t: number;
  a: number;
}

class Envelope {
  readonly bumps: Bump[] = [];
  constructor(
    readonly def: SpeciesDef,
    readonly H: number,
    readonly yb: number,
    readonly R: number,
    readonly cx: number,
    readonly cz: number,
    rng: () => number,
  ) {
    // a few broad limb masses and notches between them (more notches than swells)
    const n = 6 + Math.floor(rng() * 4);
    for (let i = 0; i < n; i++) this.bumps.push({ th: rng() * Math.PI * 2, t: 0.12 + rng() * 0.8, a: (rng() * 1.7 - 1) * def.lumpiness * 1.5 });
  }

  /** Envelope radius at height y and azimuth th (≤ 0 means above the top). */
  radius(y: number, th: number): number {
    const t = (y - this.yb) / (this.H - this.yb);
    if (t > 1) return 0;
    const base = this.def.envelope(Math.max(0, t));
    let lump = 1;
    for (const b of this.bumps) {
      let d = th - b.th;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const dt = t - b.t;
      lump += b.a * Math.exp(-(d * d) / 0.36 - (dt * dt) / 0.05);
    }
    return this.R * base * Math.max(0.3, lump);
  }

  /** >1 outside. */
  ratio(p: THREE.Vector3): number {
    const dx = p.x - this.cx;
    const dz = p.z - this.cz;
    const r = Math.hypot(dx, dz);
    const rad = this.radius(p.y, Math.atan2(dz, dx));
    if (rad <= 0) return 9;
    return r / rad;
  }

  /** Distance from p along d until leaving the envelope (capped). */
  reach(p: THREE.Vector3, d: THREE.Vector3, cap: number): number {
    const q = new THREE.Vector3();
    const step = Math.max(0.15, this.H * 0.02);
    for (let s = step; s < cap; s += step) {
      q.copy(p).addScaledVector(d, s);
      if (q.y > this.yb && this.ratio(q) > 1) return s;
      if (q.y > this.H) return s;
    }
    return cap;
  }
}

interface GrowCtx {
  def: SpeciesDef;
  rng: () => number;
  env: Envelope;
  H: number;
  scale: number;
  branches: Branch[];
}

/**
 * Grow one branch polyline from `start` along `dir`. Bends under gravity,
 * phototropism, random wander and (optionally) zig-zag, stopping at the
 * crown envelope.
 */
function grow(ctx: GrowCtx, parent: Branch | null, parentIdx: number, start: THREE.Vector3, dir: THREE.Vector3, length: number, level: number, phase: number, twig: boolean): Branch {
  const { def, rng, env } = ctx;
  const segLen = twig ? length : level === 0 ? Math.min(0.45, length / 6) : level === 1 ? Math.max(0.3, Math.min(0.9, length / 9)) : level === 2 ? Math.max(0.35, length / 6) : Math.max(0.35, length / 4);
  const n = Math.max(twig ? 1 : 2, Math.ceil(length / segLen - 1e-6));
  const step = length / n;
  const pts = [start.clone()];
  const d = dir.clone();
  const p = start.clone();
  const lenM = length / ctx.scale;
  let zz = rng() < 0.5 ? 1 : -1;
  const wobble = new THREE.Vector3();
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    if (level > 0) {
      // droop grows along long limbs; tips turn back up toward the light
      d.y -= def.gravity * step * f * Math.min(2, lenM / 4) * (level >= 2 ? 1.3 : 1);
      d.y += def.photo * step * (1 + f);
      if (def.zigzag > 0 && !twig) {
        // alternate sideways kinks at each node (honey locust / oak)
        const side = perpendicular(d, 0, wobble).setY(0);
        if (side.lengthSq() > 1e-4) {
          side.normalize();
          d.addScaledVector(side, zz * def.zigzag * (0.7 + rng() * 0.6) * Math.min(1, step / 0.8) * (level === 1 ? 0.4 : 1));
          zz = -zz;
        }
      }
    }
    // finer wood meanders more (fewer, shorter segments must still read as grown, not ruled)
    const wd = def.wander * (level >= 2 ? 2.6 : level === 1 ? 1.5 : 1);
    d.x += (rng() - 0.5) * wd * 2 * step;
    d.y += (rng() - 0.5) * wd * step;
    d.z += (rng() - 0.5) * wd * 2 * step;
    d.normalize();
    p.addScaledVector(d, step);
    if (level >= 1 && !twig && p.y > env.yb + 0.3 && env.ratio(p) > 1.05 && i > 1) {
      pts.push(p.clone());
      break;
    }
    if (p.y < 0.3 && level > 0) d.y = Math.abs(d.y) + 0.2;
    pts.push(p.clone());
  }
  const b: Branch = { level, pts, radii: [], bw: [], phase, parent, parentIdx, children: [], twig };
  if (parent) parent.children.push(b);
  ctx.branches.push(b);
  return b;
}

function lengthOf(b: Branch): number {
  let L = 0;
  for (let i = 1; i < b.pts.length; i++) L += b.pts[i].distanceTo(b.pts[i - 1]);
  return L;
}

/** Point and direction at fraction t along a branch. */
function sample(b: Branch, t: number): { p: THREE.Vector3; d: THREE.Vector3; idx: number } {
  const f = t * (b.pts.length - 1);
  const i = Math.min(b.pts.length - 2, Math.max(0, Math.floor(f)));
  const k = f - i;
  const p = b.pts[i].clone().lerp(b.pts[i + 1], k);
  const d = b.pts[i + 1].clone().sub(b.pts[i]).normalize();
  return { p, d, idx: k > 0.5 ? i + 1 : i };
}

/** Spawn sub-branches along `parent`. */
function spawnChildren(ctx: GrowCtx, parent: Branch, level: number, density: number, angle: [number, number], t0: number, lenFrac: [number, number], terminal: boolean, angleByT = false): void {
  const { def, rng, env } = ctx;
  const L = lengthOf(parent);
  const count = Math.max(1, Math.round(L * density * (0.8 + rng() * 0.4)));
  let az = rng() * Math.PI * 2;
  const golden = 2.39996;
  const centre = new THREE.Vector3(env.cx, 0, env.cz);
  for (let i = 0; i < count; i++) {
    const t = t0 + (1 - t0) * ((i + 0.3 + rng() * 0.4) / count);
    const { p, d, idx } = sample(parent, Math.min(0.97, t));
    const pair = def.opposite ? [0, Math.PI] : [0];
    az += def.opposite ? Math.PI / 2 + (rng() - 0.5) * 0.4 : golden + (rng() - 0.5) * 0.5;
    for (const off of pair) {
      if (def.opposite && rng() < 0.3) continue; // one of the pair often aborted
      let cd: THREE.Vector3;
      if (angleByT) {
        // scaffold limbs: absolute elevation (from vertical) by height in the crown, aimed outward
        const hf = Math.max(0, Math.min(1, (p.y - env.yb) / Math.max(1, ctx.H - env.yb)));
        const a = angle[0] + (angle[1] - angle[0]) * hf + (rng() - 0.5) * 0.25;
        const ox = p.x - env.cx;
        const oz = p.z - env.cz;
        const outAz = ox * ox + oz * oz > 0.04 ? Math.atan2(oz, ox) : Math.atan2(d.z, d.x);
        const spread = (def.opposite ? (off === 0 ? 1 : -1) : i % 2 === 0 ? 1 : -1) * (0.25 + rng() * 1.1);
        const h = outAz + spread;
        cd = new THREE.Vector3(Math.cos(h) * Math.sin(a), Math.cos(a), Math.sin(h) * Math.sin(a)).normalize();
      } else {
        const a = angle[0] + (angle[1] - angle[0]) * rng();
        cd = branchDir(d, a, az + off);
      }
      // inward-growing shoots are shaded out: shorten / drop them
      const out = _w.set(p.x - centre.x, 0, p.z - centre.z);
      const outward = out.lengthSq() > 0.01 ? out.normalize().dot(_v.set(cd.x, 0, cd.z).normalize()) : 0;
      if (outward < -0.35 && rng() < 0.6) continue;
      if (terminal) {
        const tl = (def.twigLen[0] + rng() * (def.twigLen[1] - def.twigLen[0])) * Math.sqrt(ctx.scale);
        cd.y += 0.25;
        cd.normalize();
        grow(ctx, parent, idx, p, cd, tl, level, parent.phase + (rng() - 0.5) * 0.1, true);
      } else {
        const remaining = (1 - t) * L;
        const want = L * (lenFrac[0] + rng() * (lenFrac[1] - lenFrac[0])) * (0.55 + 0.45 * (1 - t)) * (outward < 0 ? 0.6 : 1);
        const reach = env.reach(p, cd, Math.max(remaining * 1.2, want) * 1.3);
        const len = Math.min(want, reach * (0.85 + rng() * 0.2));
        if (len < 0.25) continue;
        grow(ctx, parent, idx, p, cd, len, level, parent.phase + (rng() - 0.5) * 0.15, false);
      }
    }
  }
}

/** Crown shell area (m²) of the envelope, integrated over height. */
function shellArea(env: Envelope): number {
  let area = 0;
  const steps = 40;
  const dy = (env.H - env.yb) / steps;
  let prevR = 0;
  for (let i = 0; i <= steps; i++) {
    const y = env.yb + i * dy;
    let R = 0;
    for (let k = 0; k < 8; k++) R += env.radius(y, (k / 8) * Math.PI * 2);
    R /= 8;
    if (i === 0) area += Math.PI * R * R * 0.8; // crown underside
    else area += Math.PI * (R + prevR) * Math.hypot(dy, R - prevR);
    prevR = R;
  }
  return area;
}

interface NodeRef {
  p: THREE.Vector3;
  b: Branch;
  i: number;
}

/**
 * Leaf twigs that fill the crown shell evenly: sample foliage targets in a
 * species-deep shell under the envelope surface (leaf-area budget = `layers`
 * sprays over the shell), connect each to the nearest branch node — growing a
 * short branchlet first when it is far — and hang leaf cards along the twig.
 * A lightweight space-colonisation step on top of the recursive scaffold.
 * Conifers skip the twigs: needle sprays sit on the shell along their limb.
 */
function growFoliage(ctx: GrowCtx, carriers: Branch[], cardSize: number, addCard: (base: THREE.Vector3, along: THREE.Vector3, bw: number, phase: number, twigRand: number) => void): void {
  const { def, rng, env, H } = ctx;
  const area = shellArea(env);
  // small trees are mostly shell: they need more leaf per square metre to read as a full crown
  const small = Math.min(1, Math.max(0, (13 - H) / 6));
  const nCards = Math.round((def.layers * (1 + 1.15 * small) * area) / (def.cover * cardSize * cardSize));
  const perTwig = 2.6;
  const conifer = def.form === 'conifer';
  const nTwigs = Math.max(8, Math.round(conifer ? nCards : nCards / perTwig));
  const shell = def.shellDepth * Math.sqrt(ctx.scale);
  const reach = 1.5 * Math.sqrt(ctx.scale) + 0.7 * small;
  // dense 1 m grid of attach nodes over the crown box (linked lists in typed arrays)
  const CELL = 1.0;
  const margin = env.R * 1.8 + 2;
  const gx0 = env.cx - margin;
  const gz0 = env.cz - margin;
  const GX = Math.ceil((margin * 2) / CELL);
  const GZ = GX;
  const GY = Math.ceil((H + 3) / CELL);
  const head = new Int32Array(GX * GY * GZ).fill(-1);
  const nodes: NodeRef[] = [];
  const next: number[] = [];
  const addNode = (n: NodeRef): void => {
    const ix = Math.floor((n.p.x - gx0) / CELL);
    const iy = Math.floor((n.p.y + 1) / CELL);
    const iz = Math.floor((n.p.z - gz0) / CELL);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= GX || iy >= GY || iz >= GZ) return;
    const c = (iy * GZ + iz) * GX + ix;
    nodes.push(n);
    next.push(head[c]);
    head[c] = nodes.length - 1;
  };
  for (const b of carriers) for (let i = 1; i < b.pts.length; i++) addNode({ p: b.pts[i], b, i });
  /** Nearest attach node within 3 cells, or null (that part of the crown has no wood). */
  const nearest = (p: THREE.Vector3): NodeRef | null => {
    const cx = Math.floor((p.x - gx0) / CELL);
    const cy = Math.floor((p.y + 1) / CELL);
    const cz = Math.floor((p.z - gz0) / CELL);
    let best = -1;
    let bd = Infinity;
    for (let r = 1; r <= 3; r++) {
      const x0 = Math.max(0, cx - r);
      const x1 = Math.min(GX - 1, cx + r);
      const y0 = Math.max(0, cy - r);
      const y1 = Math.min(GY - 1, cy + r);
      const z0 = Math.max(0, cz - r);
      const z1 = Math.min(GZ - 1, cz + r);
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++)
          for (let x = x0; x <= x1; x++) {
            // inner shell already visited
            if (r > 1 && Math.abs(x - cx) < r && Math.abs(y - cy) < r && Math.abs(z - cz) < r) continue;
            for (let k = head[(y * GZ + z) * GX + x]; k >= 0; k = next[k]) {
              const d = nodes[k].p.distanceToSquared(p);
              if (d < bd) {
                bd = d;
                best = k;
              }
            }
          }
      if (best >= 0 && bd <= r * r * CELL * CELL) return nodes[best];
    }
    return best >= 0 ? nodes[best] : null;
  };
  const P = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const out = new THREE.Vector3();
  let made = 0;
  const clumpSeed = Math.floor(rng() * 100000);
  const start = new THREE.Vector3();
  const twigsAt = new Map<Branch, Uint8Array>();
  for (let attempt = 0; attempt < nTwigs * 12 && made < nTwigs; attempt++) {
    // area-weighted height sample, then a depth below the surface
    const y = env.yb + rng() * (H - env.yb);
    const th = rng() * Math.PI * 2;
    const R = env.radius(y, th);
    if (R <= 0.2) continue;
    if (rng() > Math.min(1, (R / env.R) * 1.4 + 0.25)) continue;
    const depth = -Math.log(1 - rng() * 0.98) * shell * 0.5;
    const r = Math.max(0, R - depth);
    P.set(env.cx + Math.cos(th) * r, y, env.cz + Math.sin(th) * r);
    // near the top, pull samples down into the dome rather than a flat lid
    const tTop = (y - env.yb) / (H - env.yb);
    if (tTop > 0.75) P.y -= depth * (tTop - 0.75) * 2.5;
    // clumping: foliage gathers into masses with gaps between (two octaves of 3D noise)
    const cs = def.clump[1] * Math.sqrt(ctx.scale);
    const cn = noise3(P.x / cs, P.y / cs, P.z / cs, clumpSeed) * 0.7 + noise3(P.x / (cs * 0.45), P.y / (cs * 0.45), P.z / (cs * 0.45), clumpSeed + 7) * 0.3;
    if (rng() > Math.pow(Math.min(1, Math.max(0, (cn - 0.5) * 2.2 + 0.5 + (1 - def.clump[0] * (1 - 0.6 * small)) * 0.5)), 1.5)) continue;
    const node = nearest(P);
    if (!node) continue;
    const d = P.distanceTo(node.p);
    if (conifer) {
      // needle sprays sit right on the shell, pointing along their limb and
      // outward; staying close to the limbs keeps the whorled tiers readable
      if (d > cardSize * 1.0) continue;
      const pb = node.b.pts[node.i - 1] ?? node.b.pts[0];
      dir.copy(node.p).sub(pb).normalize();
      out.set(P.x - env.cx, 0, P.z - env.cz).normalize();
      dir.addScaledVector(out, 0.8).normalize();
      addCard(P, dir.clone(), 0.3 + 0.7 * Math.min(1, node.i / node.b.pts.length), node.b.phase, rng());
      made++;
      continue;
    }
    const tl = (def.twigLen[0] + rng() * (def.twigLen[1] - def.twigLen[0])) * Math.sqrt(ctx.scale);
    // far targets have no wood nearby: leave that part of the crown empty
    if (d > tl + reach) continue;
    let from = node;
    if (d > tl + 1.0) {
      // branchlet toward the target; its nodes become attach points too
      dir.copy(P).sub(node.p).normalize();
      dir.y += 0.15;
      dir.normalize();
      const bl = grow(ctx, node.b, node.i, node.p, dir, d - tl * 0.7, Math.min(4, node.b.level + 1), node.b.phase + (rng() - 0.5) * 0.1, false);
      for (let i = 1; i < bl.pts.length; i++) addNode({ p: bl.pts[i], b: bl, i });
      from = { p: bl.pts[bl.pts.length - 1], b: bl, i: bl.pts.length - 1 };
    }
    // twigs spread along the branch: a segment that already carries its share
    // sends the next one to the nearest free segment, and a branch that is full
    // pushes out a new side shoot — never a sheaf of twigs from one point
    const usedOf = (br: Branch): Uint8Array => {
      let u = twigsAt.get(br);
      if (!u) twigsAt.set(br, (u = new Uint8Array(br.pts.length)));
      return u;
    };
    let used = usedOf(from.b);
    const cap = from.b.level === 0 ? 1 : 2;
    let fi = from.i;
    if (used[fi] >= cap) {
      let free = -1;
      for (let k = 1; k < used.length && free < 0; k++) {
        if (fi - k >= 1 && used[fi - k] < cap) free = fi - k;
        else if (fi + k < used.length && used[fi + k] < cap) free = fi + k;
      }
      if (free >= 0 && from.b.pts[free].distanceTo(from.p) < 0.9) fi = free;
      else {
        if (from.b.level === 0) continue;
        dir.copy(P).sub(from.p);
        const len = dir.length();
        if (len < 0.25) continue;
        const bl = grow(ctx, from.b, from.i, from.p, dir.normalize(), Math.max(0.35, len * 0.75), Math.min(4, from.b.level + 1), from.b.phase + (rng() - 0.5) * 0.1, false);
        for (let i = 1; i < bl.pts.length; i++) addNode({ p: bl.pts[i], b: bl, i });
        from = { p: bl.pts[bl.pts.length - 1], b: bl, i: bl.pts.length - 1 };
        used = usedOf(bl);
        fi = from.i;
      }
    }
    used[fi]++;
    const pa = from.b.pts[fi - 1] ?? from.b.pts[fi];
    start.copy(pa).lerp(from.b.pts[fi], rng());
    // twig: toward the target, biased outward and up
    out.set(start.x - env.cx, 0, start.z - env.cz);
    if (out.lengthSq() > 1e-4) out.normalize();
    dir.copy(P).sub(start);
    if (dir.lengthSq() < 1e-4) dir.copy(out);
    dir.normalize().addScaledVector(out, 0.4);
    dir.y += 0.2;
    dir.normalize();
    const tw = grow(ctx, from.b, fi, start, dir, tl, from.b.level + 1, from.b.phase + (rng() - 0.5) * 0.1, true);
    made++;
    const L = tl;
    const n = Math.max(1, Math.round(perTwig * (0.6 + rng() * 0.8) * Math.min(1.4, L / 0.5)));
    const tr = rng();
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? 0.75 : 0.25 + 0.75 * (k / (n - 1));
      const sm = sample(tw, t);
      addCard(sm.p, sm.d, 0, tw.phase, tr);
    }
  }
}

/**
 * Self-pruning: limbs that ended up carrying no leaf twigs (shaded out, or
 * outside the foliage targets) would render as hair-thin pipe-model sticks.
 * Most are dropped; a few stay as short dead stubs.
 */
function pruneBare(ctx: GrowCtx, rng: () => number): void {
  // leaf twigs carried by each branch (children come after their parents)
  const twigs = new Map<Branch, number>();
  for (let i = ctx.branches.length - 1; i >= 0; i--) {
    const b = ctx.branches[i];
    let n = b.twig ? 1 : 0;
    for (const c of b.children) n += twigs.get(c) ?? 0;
    twigs.set(b, n);
  }
  const drop = new Set<Branch>();
  for (const b of ctx.branches) {
    const n = twigs.get(b) ?? 0;
    // bare, or a long whip carrying a single twig
    const bare = n === 0 || (n === 1 && !b.twig && b.level >= 2 && lengthOf(b) > 1.0);
    if (b.level === 0 || !bare) continue;
    if (b.parent && drop.has(b.parent)) {
      drop.add(b);
      continue;
    }
    if (rng() < 0.22 && b.pts.length > 2) {
      // dead stub: keep the first ~35 cm
      let acc = 0;
      let k = 1;
      for (; k < b.pts.length; k++) {
        acc += b.pts[k].distanceTo(b.pts[k - 1]);
        if (acc > 0.35) break;
      }
      b.pts.length = Math.min(b.pts.length, k + 1);
      b.bw.length = b.pts.length;
      for (const c of b.children) drop.add(c);
      b.children.length = 0;
    } else drop.add(b);
  }
  if (!drop.size) return;
  for (const b of ctx.branches) if (b.children.length) b.children = b.children.filter((c) => !drop.has(c));
  ctx.branches = ctx.branches.filter((b) => !drop.has(b));
}

/** Grow a full skeleton for one species at a target height. */
export function growSkeleton(id: SpeciesId, height: number, seed: number): Skeleton {
  const def = SPECIES[id];
  const rng = mulberry32(seed * 7919 + 17);
  const H = height;
  const scale = H / 12;
  const yb = H * (def.crownBase[0] + rng() * (def.crownBase[1] - def.crownBase[0]));
  const R = (H * def.crownWidth * (0.88 + rng() * 0.24)) / 2;
  // crown slightly off-centre (street trees lean toward open sky)
  const offA = rng() * Math.PI * 2;
  const offR = R * 0.08 * rng();
  const env = new Envelope(def, H, yb, R, Math.cos(offA) * offR, Math.sin(offA) * offR, rng);
  const ctx: GrowCtx = { def, rng, env, H, scale, branches: [] };

  // trunk with a small lean
  const lean = rng() * 0.06;
  const leanA = offA;
  const tdir = new THREE.Vector3(Math.cos(leanA) * Math.sin(lean), Math.cos(lean), Math.sin(leanA) * Math.sin(lean)).normalize();
  const decurrent = def.form === 'decurrent';
  const forkY = decurrent ? H * (def.forkFrac[0] + rng() * (def.forkFrac[1] - def.forkFrac[0])) : H * 0.96;
  const trunk = grow(ctx, null, 0, new THREE.Vector3(0, -0.25, 0), tdir, forkY + 0.25, 0, rng(), false);
  // keep the trunk inside the crown footprint
  trunk.pts.forEach((p) => {
    p.x *= 0.6;
    p.z *= 0.6;
  });

  const top = trunk.pts[trunk.pts.length - 1];
  const big = H > 11;
  const limbs: Branch[] = [];
  if (decurrent) {
    const n = def.leaders[0] + Math.floor(rng() * (def.leaders[1] - def.leaders[0] + 1)) + (H < 11 ? 1 : 0);
    const az0 = rng() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const az = az0 + (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.8;
      const tilt = def.leaderTilt[0] + rng() * (def.leaderTilt[1] - def.leaderTilt[0]);
      const d = new THREE.Vector3(Math.cos(az) * Math.sin(tilt), Math.cos(tilt), Math.sin(az) * Math.sin(tilt)).normalize();
      const reach = env.reach(top, d, H * 1.2);
      const len = Math.min(reach * (0.82 + rng() * 0.15), (H - top.y) * 1.25);
      limbs.push(grow(ctx, trunk, trunk.pts.length - 1, top, d, len, 1, rng(), false));
    }
    // a couple of lower scaffold limbs off the trunk just below the fork
    if (forkY > yb - 0.5) {
      const extra = rng() < 0.6 ? 1 + Math.floor(rng() * 2) : 0;
      for (let i = 0; i < extra; i++) {
        const t = 0.78 + rng() * 0.18;
        const { p, d, idx } = sample(trunk, t);
        const cd = branchDir(d, def.limbAngle[0] * (0.8 + rng() * 0.3), rng() * Math.PI * 2);
        const len = Math.min(env.reach(p, cd, H) * 0.9, H * 0.45);
        if (len > 1) limbs.push(grow(ctx, trunk, idx, p, cd, len, 1, rng(), false));
      }
    }
    // second-order limbs along the leaders
    for (const ld of [...limbs]) spawnChildren(ctx, ld, 2, (def.limbDensity * (H < 11 ? 1.6 : 1)) / Math.sqrt(scale), def.limbAngle, 0.03, [0.5, 0.95], false, true);
  } else {
    // excurrent / conifer: scaffold limbs along the central leader
    const L = lengthOf(trunk);
    const startT = Math.max(0.02, (yb + 0.25) / L);
    const conifer = def.form === 'conifer';
    const count = Math.round((L * (1 - startT)) * def.limbDensity * (H < 11 && !conifer ? 1.45 : 1) / Math.sqrt(scale));
    let az = rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const t = startT + (1 - startT) * ((i + rng() * 0.6) / count);
      if (t > 0.985) continue;
      const { p, d, idx } = sample(trunk, t);
      az += conifer ? (i % 5 === 0 ? 0.6 : 1.26) + (rng() - 0.5) * 0.3 : 2.39996 + (rng() - 0.5) * 0.4;
      const hf = (p.y - yb) / Math.max(1, H - yb);
      const ang = def.limbAngle[0] + (def.limbAngle[1] - def.limbAngle[0]) * hf + (rng() - 0.5) * 0.15;
      const cd = branchDir(d, ang, az);
      const envR = env.radius(p.y, Math.atan2(cd.z, cd.x));
      const len = Math.max(0.3, (envR / Math.max(0.3, Math.sin(ang))) * (0.8 + rng() * 0.28));
      limbs.push(grow(ctx, trunk, idx, p, cd, len, 1, rng(), false));
    }
  }

  // sub-branches, then leaf twigs on the outermost branches
  const level1 = ctx.branches.filter((b) => b.level === 1 || b.level === 2);
  const subLevel = decurrent ? 3 : 2;
  const subs: Branch[] = [];
  const carriers: Branch[] = [];
  for (const b of level1) {
    const L = lengthOf(b);
    if (def.form === 'conifer') {
      carriers.push(b);
      continue;
    }
    if (decurrent && b.level === 1) continue; // leaders carry level-2 limbs only
    // a few long sub-branches give big crowns their secondary structure;
    // the rest of the fine structure grows toward the foliage targets below
    if (L > 3 && def.branchDensity > 0) {
      const before = ctx.branches.length;
      spawnChildren(ctx, b, subLevel, (def.branchDensity * 0.45) / Math.sqrt(scale), def.branchAngle, 0.25, [0.35, 0.6], false);
      for (let i = before; i < ctx.branches.length; i++) subs.push(ctx.branches[i]);
    }
    carriers.push(b);
  }
  for (const s of subs) carriers.push(s);
  // conifers: flat side shoots along each limb become card carriers
  if (def.form === 'conifer') {
    for (const b of [...carriers]) {
      const before = ctx.branches.length;
      spawnChildren(ctx, b, 2, def.branchDensity, def.branchAngle, 0.15, [0.25, 0.45], false);
      for (let i = before; i < ctx.branches.length; i++) carriers.push(ctx.branches[i]);
    }
  }

  const cards: LeafCard[] = [];
  const toneSeed = Math.floor(rng() * 100000);
  const cardSize = def.cardSize * Math.pow(scale, 0.25) * (def.form !== 'conifer' && H < 11 ? 0.82 : 1);
  const crownMid = new THREE.Vector3(env.cx, (yb + H) / 2, env.cz);
  const addCard = (base: THREE.Vector3, along: THREE.Vector3, bw: number, phase: number, twigRand: number): void => {
    const up = along.clone();
    // spray hangs from the twig: tilt slightly outward and randomly roll
    const out = base.clone().sub(crownMid);
    out.y *= 0.4;
    out.normalize();
    up.addScaledVector(out, 0.35).addScaledVector(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5), 0.6).normalize();
    // face mostly skyward / outward
    const face = new THREE.Vector3(0, 1, 0).multiplyScalar(def.form === 'conifer' ? 0.9 : 0.5).addScaledVector(out, 1.0).addScaledVector(new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5), 1.0);
    const normal = face.addScaledVector(up, -face.dot(up));
    if (normal.lengthSq() < 1e-4) normal.copy(perpendicular(up, rng() * 6.28, new THREE.Vector3()));
    normal.normalize();
    const size = cardSize * (0.8 + rng() * 0.4);
    cards.push({
      base: base.clone(),
      up,
      normal,
      size,
      cell: def.cells[Math.floor(rng() * def.cells.length)],
      bw,
      phase,
      lodRank: rng(),
      healthRank: Math.min(1, 0.55 * twigRand + 0.45 * rng()),
      ao: 1,
      // whole branch regions turn together (2.5 m noise), with some per-spray scatter
      tone: Math.min(1, Math.max(0, (noise3(base.x / 2.4, base.y / 2.4, base.z / 2.4, toneSeed) - 0.5) * 1.8 + 0.5) * 0.75 + rng() * 0.25),
    });
  };

  growFoliage(ctx, carriers, cardSize, addCard);
  if (def.form !== 'conifer') pruneBare(ctx, rng);

  computeRadii(ctx, trunk, def, H);
  computeWind(ctx.branches);
  // card sway weights come from their twig's tip
  for (const c of cards) c.bw = Math.min(1, 0.55 + c.bw * 0.5);

  // crown ellipsoid for bent normals
  const cmin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const cmax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const c of cards) {
    cmin.min(c.base);
    cmax.max(c.base);
  }
  if (!cards.length) {
    cmin.set(-1, yb, -1);
    cmax.set(1, H, 1);
  }
  const crownCenter = cmin.clone().add(cmax).multiplyScalar(0.5);
  const crownRadii = cmax.clone().sub(cmin).multiplyScalar(0.5).addScalar(cardSize * 0.5);

  const sk: Skeleton = { species: id, height: H, crownBaseY: yb, crownCenter, crownRadii, branches: ctx.branches, cards, branchAO: [] };
  computeOcclusion(sk);
  return sk;
}

/** Pipe-model radii from the twigs down; the trunk is rescaled to the species' DBH. */
function computeRadii(ctx: GrowCtx, trunk: Branch, def: SpeciesDef, H: number): void {
  const E = 2.3;
  const rTwig = 0.006;
  // children are created after their parents: walk backwards
  for (let bi = ctx.branches.length - 1; bi >= 0; bi--) {
    const b = ctx.branches[bi];
    const n = b.pts.length;
    const add = new Float64Array(n);
    for (const c of b.children) add[Math.min(n - 1, c.parentIdx)] += Math.pow(c.radii[0], E);
    let acc = Math.pow(b.twig ? rTwig * 0.6 : rTwig, E);
    const r = new Array<number>(n);
    for (let i = n - 1; i >= 0; i--) {
      acc += add[i];
      r[i] = Math.pow(acc, 1 / E);
    }
    if (b.twig) {
      r[0] = rTwig * 1.2;
      for (let i = 1; i < n; i++) r[i] = rTwig * (1.2 - (0.6 * i) / (n - 1));
    }
    // smooth the steps the children leave
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < n - 1; i++) r[i] = Math.max(r[i + 1], (r[i - 1] + r[i] * 2 + r[i + 1]) / 4);
    // mechanics: a limb must be stout enough to hold its own length
    // (a 3 m limb is never hair-thin, whatever few twigs it carries)
    if (!b.twig) {
      let tip = 0;
      for (let i = n - 1; i >= 0; i--) {
        if (i < n - 1) tip += b.pts[i + 1].distanceTo(b.pts[i]);
        r[i] = Math.max(r[i], 0.006 * Math.pow(tip, 1.1));
      }
    }
    b.radii = r;
  }
  // child bases never thicker than ~80 % of the parent where they join
  for (const b of ctx.branches) {
    if (!b.parent) continue;
    const pr = b.parent.radii[Math.min(b.parent.radii.length - 1, b.parentIdx)];
    const lim = pr * (b.twig ? 0.7 : 0.82);
    if (b.radii[0] > lim) {
      const k = lim / b.radii[0];
      for (let i = 0; i < b.radii.length; i++) b.radii[i] = Math.max(rTwig * 0.5, b.radii[i] * (i < 2 ? k : Math.pow(k, 1 - i / b.radii.length)));
    }
  }
  // rescale toward the target DBH, in log space so twigs stay thin
  const target = (def.dbhPerM * H) / 2;
  const iBh = trunk.pts.findIndex((p) => p.y > 1.3);
  const have = trunk.radii[Math.max(0, iBh)];
  const s = target / Math.max(1e-4, have);
  const lr0 = Math.log(rTwig);
  const lr1 = Math.log(Math.max(have, rTwig * 2));
  for (const b of ctx.branches) {
    for (let i = 0; i < b.radii.length; i++) {
      const r = b.radii[i];
      const w = Math.min(1, Math.max(0, (Math.log(r) - lr0) / (lr1 - lr0)));
      b.radii[i] = r * Math.pow(s, Math.pow(w, 1.5));
    }
  }
}

/** Branch-sway weights accumulate from the trunk to the twig tips. */
function computeWind(branches: Branch[]): void {
  const flex = [0, 0.28, 0.32, 0.3, 0.3];
  for (const b of branches) {
    const start = b.parent ? b.parent.bw[Math.min(b.parent.bw.length - 1, b.parentIdx)] ?? 0 : 0;
    const L = lengthOf(b) || 1;
    let s = 0;
    b.bw = b.pts.map((p, i) => {
      if (i > 0) s += p.distanceTo(b.pts[i - 1]);
      return Math.min(1, start + (s / L) * (b.twig ? 0.25 : flex[Math.min(4, b.level)]));
    });
  }
}

/**
 * Leaf-area voxel grid → sky exposure for every card and branch point:
 * transmittance toward the sky hemisphere through the crown's own leaves.
 */
export function computeOcclusion(sk: Skeleton): void {
  const lo = sk.crownCenter.clone().sub(sk.crownRadii).addScalar(-0.5);
  const hi = sk.crownCenter.clone().add(sk.crownRadii).addScalar(0.5);
  lo.y = Math.min(lo.y, 0);
  const N = 14;
  const size = hi.clone().sub(lo);
  const cell = new THREE.Vector3(size.x / N, size.y / N, size.z / N);
  const grid = new Float32Array(N * N * N);
  const vol = cell.x * cell.y * cell.z;
  const idx = (x: number, y: number, z: number): number => (y * N + z) * N + x;
  for (const c of sk.cards) {
    const p = c.base.clone().addScaledVector(c.up, c.size * 0.5);
    const x = Math.floor((p.x - lo.x) / cell.x);
    const y = Math.floor((p.y - lo.y) / cell.y);
    const z = Math.floor((p.z - lo.z) / cell.z);
    if (x < 0 || y < 0 || z < 0 || x >= N || y >= N || z >= N) continue;
    // ~55 % of a card is leaf
    grid[idx(x, y, z)] += (c.size * c.size * 0.55) / vol;
  }
  const dirs: THREE.Vector3[] = [new THREE.Vector3(0, 1, 0)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    dirs.push(new THREE.Vector3(Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8).normalize());
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    dirs.push(new THREE.Vector3(Math.cos(a), 0.12, Math.sin(a)).normalize());
  }
  const step = Math.min(cell.x, cell.y, cell.z) * 0.9;
  const k = 0.22; // extinction per unit leaf-area density per metre
  const q = new THREE.Vector3();
  const exposure = (p: THREE.Vector3): number => {
    let sum = 0;
    for (let di = 0; di < dirs.length; di++) {
      const d = dirs[di];
      let tau = 0;
      q.copy(p).addScaledVector(d, step * 0.8);
      for (let s = 0; s < 32; s++) {
        const x = Math.floor((q.x - lo.x) / cell.x);
        const y = Math.floor((q.y - lo.y) / cell.y);
        const z = Math.floor((q.z - lo.z) / cell.z);
        if (x < 0 || y < 0 || z < 0 || x >= N || y >= N || z >= N) break;
        tau += grid[idx(x, y, z)] * step * k;
        q.addScaledVector(d, step);
      }
      // the zenith and upper ring carry more sky light than the horizon
      const w = di === 0 ? 1.6 : di < 6 ? 1.1 : 0.6;
      sum += Math.exp(-tau) * w;
    }
    return sum / (1.6 + 5 * 1.1 + 3 * 0.6);
  };
  for (const c of sk.cards) c.ao = exposure(c.base.clone().addScaledVector(c.up, c.size * 0.5));
  sk.branchAO = sk.branches.map((b) => b.pts.map((p) => (b.level >= 3 || b.twig ? 0.7 : exposure(p))));
}
