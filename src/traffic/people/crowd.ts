/**
 * Ambient sidewalk crowd: purely visual pedestrians that fill the main-street
 * sidewalks around the player (Queen W mid-afternoon is busy: roughly 20-60
 * people per 100 m of sidewalk, clumped at corners) on top of the handful of
 * gameplay pedestrians in PedestrianSystem that cross streets and trigger
 * yields.
 *
 * Crowd members never leave the sidewalk: they walk the clear-walk zone of a
 * block face, pause to look at a phone or a shop window, stand in small
 * groups near the corners, and at the end of a block turn the corner onto the
 * cross street's sidewalk (or turn back). They are recycled around the player
 * as it moves, appearing out at 50+ m where a pop is invisible. Collision
 * circles are still published (driving onto the sidewalk should hit them).
 *
 * Cost per member: one skinned draw call (three LODs) and ~20 µs of pose per
 * animated frame; poses of far members are updated at a reduced rate.
 */

import * as THREE from 'three';
import { polylineAt } from '../../core/math';
import type { CityWorld } from '../../world/world';
import { sidewalkZones, type EdgeRT } from '../../world/network';
import { buildFigure, type Figure } from '../figure';

const TAU = Math.PI * 2;
/** Sidewalk surface above the edge elevation (matches CityWorld.ground). */
const WALK_Y = 0.12;
/** Members farther than this from the focus are respawned. */
const RECYCLE_R = 150;
/** Spawn ring around the focus (respawns land outside SPAWN_MIN so they never pop in close). */
const SPAWN_MIN = 55;
const SPAWN_MAX = 135;
/** Beyond this a member is not drawn at all (a couple of pixels in the haze). */
const DRAW_R = 160;

type Mode = 'walk' | 'stand' | 'turn';

interface Member {
  fig: Figure;
  edge: EdgeRT;
  /** +1 = left sidewalk of from→to, −1 = right. */
  side: 1 | -1;
  s: number;
  dir: 1 | -1;
  /** Lateral position inside the clear walk, metres from the curb face. */
  lat: number;
  speed: number;
  phase: number;
  walkAmt: number;
  mode: Mode;
  /** Seconds left in the current stand. */
  timer: number;
  yaw: number;
  /** Absolute facing while standing (null = along the walk). */
  faceYaw: number | null;
  x: number;
  z: number;
  /** Rounding a corner: walk straight to (tx, tz), then continue on `next`. */
  tx: number;
  tz: number;
  next: { edge: EdgeRT; s: number; dir: 1 | -1; side: 1 | -1 } | null;
  id: string;
}

export class SidewalkCrowd {
  readonly group = new THREE.Group();
  private members: Member[] = [];
  private world: CityWorld;
  private rng: () => number;
  private edges: EdgeRT[] = [];
  private weights: number[] = [];
  private frame = 0;
  private target: number;
  private seeded = false;
  private lastFocus = { x: Number.NaN, z: 0 };
  /** Node clearance: distance from a node centre to the cross streets' sidewalks. */
  private nodeClear = new Map<string, number>();

  constructor(world: CityWorld, parent: THREE.Group, rng: () => number, count: number) {
    this.world = world;
    this.rng = rng;
    this.target = count;
    this.group.name = 'sidewalk-crowd';
    parent.add(this.group);
    for (const e of world.net.edges.values()) {
      const k = e.def.kind;
      if (k !== 'city' && k !== 'residential') continue;
      if (e.len < 30) continue;
      this.edges.push(e);
      // Annex side streets carry a dog walker or two; main streets carry the crowd
      this.weights.push(k === 'city' ? 1 : 0.1);
    }
    for (const n of world.net.nodes.values()) {
      let r = 6;
      for (const e of n.edges) r = Math.max(r, Math.max(e.halfL, e.halfR) + 2.2);
      this.nodeClear.set(n.def.id, r);
    }
  }

  /** Visual crowd members as collision users (sidewalk only). */
  get users(): Array<{ id: string; x: number; z: number }> {
    return this.members;
  }

  /** Change the crowd size (members are added lazily, a few per frame, or dropped). */
  setCount(n: number): void {
    this.target = Math.max(0, Math.round(n));
    while (this.members.length > this.target) {
      const m = this.members.pop()!;
      this.group.remove(m.fig.root);
    }
  }

  private rain = false;

  /** Rain: umbrella carriers open them (also applied to members spawned later). */
  setRain(on: boolean): void {
    this.rain = on;
    for (const m of this.members) m.fig.setRain(on);
  }

  /** Scatter everyone around a new focus (mode changes / teleports). */
  reseed(focus: { x: number; z: number }): void {
    for (const m of this.members) this.place(m, focus, 0);
  }

  update(dt: number, focus: { x: number; z: number } | null): void {
    if (!focus || this.edges.length === 0) return;
    this.frame++;
    // teleport (spawn, lesson start, replay seek): scatter everyone around the new spot
    const jump = Math.hypot(focus.x - this.lastFocus.x, focus.z - this.lastFocus.z);
    if (!(jump < 40)) {
      for (const m of this.members) this.place(m, focus, 0);
      this.seeded = false;
    }
    this.lastFocus.x = focus.x;
    this.lastFocus.z = focus.z;
    // grow toward the target a few per frame so figure building never hitches
    // (new outfit cuts cost ~50 ms; past the shape cap a figure is cheap)
    if (this.members.length < this.target) {
      const t0 = performance.now();
      for (let k = 0; k < 6 && this.members.length < this.target && (k === 0 || performance.now() - t0 < 6); k++) {
        this.members.push(this.spawn(focus, this.seeded ? SPAWN_MIN : 0));
      }
    } else this.seeded = true;

    for (let i = 0; i < this.members.length; i++) {
      const m = this.members[i];
      const d = Math.hypot(m.x - focus.x, m.z - focus.z);
      if (d > RECYCLE_R) {
        this.place(m, focus, SPAWN_MIN);
        continue;
      }
      this.step(m, dt);
      const vis = d < DRAW_R;
      m.fig.root.visible = vis;
      if (!vis) continue;
      m.fig.setDistance(d);
      // pose rate: every frame close up, every 2nd frame in mid range, every 4th far
      const every = d < 35 ? 1 : d < 75 ? 2 : 4;
      if ((this.frame + i) % every === 0) {
        m.fig.tick(dt * every);
        m.fig.walk(m.phase, m.walkAmt, m.speed);
      }
    }
  }

  /* ---------------- internals ---------------- */

  private spawn(focus: { x: number; z: number }, minR: number): Member {
    const fig = buildFigure(this.rng);
    fig.setRain(this.rain);
    this.group.add(fig.root);
    const m: Member = {
      fig,
      edge: this.edges[0],
      side: 1,
      s: 0,
      dir: 1,
      lat: 2,
      speed: 1.3,
      phase: this.rng() * TAU,
      walkAmt: 1,
      mode: 'walk',
      timer: 0,
      yaw: 0,
      faceYaw: null,
      x: 0,
      z: 0,
      tx: 0,
      tz: 0,
      next: null,
      id: `crowd${this.members.length}`,
    };
    this.place(m, focus, minR);
    return m;
  }

  /** Put a member on a random sidewalk spot minR..SPAWN_MAX from the focus. */
  private place(m: Member, focus: { x: number; z: number }, minR: number): void {
    const rng = this.rng;
    let total = 0;
    for (const w of this.weights) total += w;
    for (let tries = 0; tries < 60; tries++) {
      let r = rng() * total;
      let e = this.edges[0];
      for (let k = 0; k < this.edges.length; k++) {
        r -= this.weights[k];
        if (r <= 0) {
          e = this.edges[k];
          break;
        }
      }
      const a = this.endClear(e, -1);
      const b = e.len - this.endClear(e, 1);
      if (b - a < 6) continue;
      const s = a + rng() * (b - a);
      const smp = polylineAt(e.center, s);
      const d = Math.hypot(smp.point.x - focus.x, smp.point.z - focus.z);
      if (d < minR || d > SPAWN_MAX) continue;
      // concentrate people where the player can see them: full density on the
      // nearby block faces, thinning out with distance
      if (tries < 45 && rng() > Math.exp(-(((Math.max(0, d - 30)) / 50) ** 2))) continue;
      m.edge = e;
      m.s = s;
      m.side = rng() < 0.5 ? 1 : -1;
      m.dir = rng() < 0.5 ? 1 : -1;
      const z = sidewalkZones(e.def.kind);
      // keep to the clear walk: a little off the furnishing zone and the shop fronts
      m.lat = z.furnish + 0.35 + rng() * Math.max(0.2, z.walk - 0.8);
      // Toronto walking speeds: 1.1-1.6 m/s, a few slow strollers
      m.speed = rng() < 0.12 ? 0.85 + rng() * 0.2 : 1.15 + rng() * 0.45;
      // a quarter are standing: at the corners (waiting, chatting) or mid-block (phone, window)
      if (rng() < 0.25) this.stand(m, 8 + rng() * 30, true, true);
      else {
        m.mode = 'walk';
        m.walkAmt = 1;
      }
      m.next = null;
      this.locate(m);
      m.yaw = m.faceYaw ?? this.heading(m);
      m.fig.root.rotation.y = m.yaw;
      return;
    }
    // no spot found (focus far from any street): park out of sight
    m.x = focus.x + 1e4;
    m.z = focus.z;
    m.fig.root.visible = false;
  }

  private stand(m: Member, seconds: number, nearCorner: boolean, relocate = false): void {
    m.mode = 'stand';
    m.timer = seconds;
    const rng = this.rng;
    if (nearCorner && rng() < 0.6) {
      // drift toward the nearer corner and face the street, as if waiting for the light
      const a = this.endClear(m.edge, -1) + 1.5;
      const b = m.edge.len - this.endClear(m.edge, 1) - 1.5;
      if (relocate && b > a) {
        m.s = m.s - a < b - m.s ? a + rng() * 3.5 : b - rng() * 3.5;
        const z = sidewalkZones(m.edge.def.kind);
        m.lat = z.furnish + 0.2 + rng() * 0.9;
      }
      if (rng() < 0.5) {
        // to cross their own street: face it (the curb is toward the centreline)
        const smp = polylineAt(m.edge.center, m.s);
        m.faceYaw = Math.atan2(-m.side * smp.dir.z, m.side * smp.dir.x) + (rng() - 0.5) * 0.5;
      } else {
        // to cross the cross street: face the corner
        const toEnd: 1 | -1 = m.s > m.edge.len / 2 ? 1 : -1;
        const smp = polylineAt(m.edge.center, m.s);
        m.faceYaw = Math.atan2(smp.dir.x * toEnd, smp.dir.z * toEnd) + (rng() - 0.5) * 0.5;
      }
    } else if (rng() < 0.45) {
      // a shop window (property line side) or just a phone check facing along the walk
      const smp = polylineAt(m.edge.center, m.s);
      m.faceYaw = Math.atan2(m.side * smp.dir.z, -m.side * smp.dir.x) + (rng() - 0.5) * 0.6;
    } else m.faceYaw = null;
  }

  /** Distance from an edge end (dir −1 = start, +1 = end) to where its sidewalk meets the cross street. */
  private endClear(e: EdgeRT, end: -1 | 1): number {
    return this.nodeClear.get(end < 0 ? e.def.from : e.def.to) ?? 6;
  }

  private heading(m: Member): number {
    const smp = polylineAt(m.edge.center, m.s);
    return Math.atan2(smp.dir.x * m.dir, smp.dir.z * m.dir);
  }

  private locate(m: Member): void {
    const e = m.edge;
    const smp = polylineAt(e.center, m.s);
    const off = m.side * ((m.side > 0 ? e.halfL : e.halfR) + m.lat);
    m.x = smp.point.x + smp.dir.z * off;
    m.z = smp.point.z - smp.dir.x * off;
    m.fig.root.position.set(m.x, e.elev(m.s) + WALK_Y, m.z);
  }

  private step(m: Member, dt: number): void {
    const rng = this.rng;
    if (m.mode === 'turn') {
      // straight across the corner apron to the next sidewalk line
      const dx = m.tx - m.x;
      const dz = m.tz - m.z;
      const dist = Math.hypot(dx, dz);
      const v = m.speed * dt;
      m.phase += (TAU * v) / m.fig.stride(m.speed);
      if (dist <= v || !m.next) {
        if (m.next) {
          m.edge = m.next.edge;
          m.s = m.next.s;
          m.dir = m.next.dir;
          m.side = m.next.side;
        }
        m.next = null;
        m.mode = 'walk';
      } else {
        m.x += (dx / dist) * v;
        m.z += (dz / dist) * v;
        m.fig.root.position.set(m.x, m.edge.elev(m.s) + WALK_Y, m.z);
        this.faceToward(m, Math.atan2(dx, dz), dt);
        return;
      }
    } else if (m.mode === 'stand') {
      m.timer -= dt;
      m.walkAmt = Math.max(0, m.walkAmt - dt * 2.2);
      if (m.timer <= 0) {
        m.mode = 'walk';
        m.faceYaw = null;
        if (rng() < 0.5) m.dir = -m.dir as 1 | -1;
      }
    } else {
      m.walkAmt = Math.min(1, m.walkAmt + dt * 2.2);
      const v = m.speed * m.walkAmt;
      m.s += m.dir * v * dt;
      m.phase += (TAU * v * dt) / m.fig.stride(m.speed);
      const a = this.endClear(m.edge, -1);
      const b = m.edge.len - this.endClear(m.edge, 1);
      if (m.s < a || m.s > b) this.corner(m, m.s < a ? -1 : 1);
      else if (rng() < dt * 0.012) this.stand(m, 4 + rng() * 14, false);
    }
    // (corner() may have just started a turn)
    if ((m.mode as Mode) !== 'turn') this.locate(m);
    this.faceToward(m, m.mode === 'stand' && m.faceYaw !== null ? m.faceYaw : this.heading(m), dt);
  }

  /** Ease the body round instead of snapping (a turn takes ~0.4 s). */
  private faceToward(m: Member, want: number, dt: number): void {
    let dy = want - m.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    m.yaw += dy * (1 - Math.exp(-dt * 7));
    m.fig.root.rotation.y = m.yaw;
  }

  /** End of the block: wait at the corner, turn onto the cross street's sidewalk, or turn back. */
  private corner(m: Member, end: -1 | 1): void {
    const rng = this.rng;
    const e = m.edge;
    const nodeId = end < 0 ? e.def.from : e.def.to;
    m.s = end < 0 ? this.endClear(e, -1) : e.len - this.endClear(e, 1);
    if (rng() < 0.3) {
      // a clump forms at the corner
      this.stand(m, 6 + rng() * 20, true);
      m.dir = -m.dir as 1 | -1;
      return;
    }
    const node = this.world.net.node(nodeId);
    const options = node.edges.filter((x) => x !== e && (x.def.kind === 'city' || x.def.kind === 'residential') && x.len >= 30);
    if (options.length && rng() < 0.75) {
      // around the corner: same quadrant of the intersection, so pick the
      // sidewalk of the next edge whose corner end is nearest to us
      const next = options[Math.floor(rng() * options.length) % options.length];
      const atStart = next.def.from === nodeId;
      const sN = atStart ? this.endClear(next, -1) : next.len - this.endClear(next, 1);
      const smp = polylineAt(next.center, sN);
      let best: 1 | -1 = 1;
      let bestD = Infinity;
      for (const side of [1, -1] as const) {
        const off = side * ((side > 0 ? next.halfL : next.halfR) + m.lat);
        const d = Math.hypot(smp.point.x + smp.dir.z * off - m.x, smp.point.z - smp.dir.x * off - m.z);
        if (d < bestD) {
          bestD = d;
          best = side;
        }
      }
      // only if the corner is really ours (wide streets put the other quadrant far away)
      if (bestD < 14) {
        const off = best * ((best > 0 ? next.halfL : next.halfR) + m.lat);
        m.tx = smp.point.x + smp.dir.z * off;
        m.tz = smp.point.z - smp.dir.x * off;
        m.next = { edge: next, s: sN, dir: atStart ? 1 : -1, side: best };
        m.mode = 'turn';
        return;
      }
    }
    m.dir = -m.dir as 1 | -1;
  }
}
