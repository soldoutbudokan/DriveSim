/**
 * Ontario traffic signals: per-node phase controllers with protected-left
 * ("advanced green" left arrow) phases, amber + all-red clearance and
 * pedestrian walk phases, dressed as a downtown Toronto intersection:
 *
 *  - one pole per corner, set 0.75 m behind both curbs: galvanized tapered
 *    octagonal (55 %), spun concrete (30 %) or black-painted (15 %), most
 *    carrying a davit-arm cobra-head streetlight;
 *  - per approach a PRIMARY head on the far-right pole, hung from a short
 *    1.8 m aluminium arm rising 25° so it sits over the curb lane at 4.9 m
 *    clearance, a SECONDARY head on the far-left pole (higher, 1.2 m arm)
 *    and a low AUXILIARY 200 mm head on the far-right pole at ~2.9 m;
 *  - Toronto-yellow housings and yellow backboards, 12-8-8 / 12-12-12 /
 *    8-8-8 heads, black visor interiors, a bottom green-arrow section on
 *    approaches with a protected-left phase plus the LEFT TURN SIGNAL sign;
 *  - two countdown pedestrian heads + APS pushbuttons per corner;
 *  - the oversized blue street-name sign on each far-right pole naming the
 *    cross street, time-of-day turn bans with tabs, a controller cabinet
 *    (often art-wrapped), occasional red-light cameras.
 *
 * All lenses live in one LensBank (one draw call, per-slot state texture)
 * and all pedestrian faces in one PedBank. Also the Level 1 PXO
 * (pedestrian crossover): internally lit overhead X boxes on mast arms with
 * four wig-wag amber beacons, side signs and pushbuttons.
 */

import * as THREE from 'three';
import type { EdgeRT, NodeRT, RoadNetwork } from './network';
import { compassOf } from './network';
import { signAtlasRect, signPlateSize, type SignKind } from './textures';
import { GeoBatch } from './batch';
import { plate, decalQuad } from './street/atlas';
import { LensBank, PedBank, PED_HAND, PED_WALK, pedCountCell, encodeSlot } from './street/lenses';
import { apsButton, hanger, pedHead, sideBracket, strap, vehicleHead, visor, PED_HEAD, type HeadSlots, type HeadType } from './street/signalHeads';
import { CORNER_SETBACK, farQuads, nodeCorners, OPPOSITE, DIR_VEC, legHalfToward, type Dir4, type NodeCorners, type Quadrant } from './street/corners';
import { Parts, addRod, rbox } from './street/shapes';
import { buildPole, poleSpec, radiusAt, type PoleKind, type PoleSpec } from './street/poles';
import { buildPoolMesh, cobraHead, davitArm, POOL_COLOR, type LampKind, type Pool } from './street/lights';
import { streetMaterials } from './street/streetMats';
import { bladeSpecFor, oversizedSign } from './street/streetNames';
import { artWrapRect, cabinetPlainRect } from './street/decals';

export type Compass = 'N' | 'S' | 'E' | 'W';

export interface LightState {
  ball: 'red' | 'amber' | 'green';
  /** Protected left arrow active (flashing). */
  leftArrow: boolean;
  /** Pedestrians may start crossing parallel to this approach. */
  pedWalk: boolean;
  /** Seconds until the ball changes (rough, for AI dilemma decisions). */
  timeToChange: number;
}

interface Phase {
  dur: number;
  ns: 'red' | 'amber' | 'green' | 'arrow';
  ew: 'red' | 'amber' | 'green' | 'arrow';
}

/** Lens / ped-face slots driven by one controller axis. */
interface AxisSlots extends HeadSlots {
  /** Pedestrian heads for people walking parallel to this axis (walk with its green). */
  ped: number[];
}

interface Controller {
  node: NodeRT;
  phases: Phase[];
  cycle: number;
  offset: number;
  ns: AxisSlots;
  ew: AxisSlots;
}

interface PxoBeacons {
  a: number[];
  b: number[];
}

/* ------------------------------------------------------------------ */
/* deterministic layout                                                */
/* ------------------------------------------------------------------ */

/** Stable [0,1) hash of a string (+ salt) for per-node variety. */
export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export interface CornerPole {
  nodeId: string;
  quad: Quadrant;
  x: number;
  z: number;
  /** Sidewalk surface height at the pole. */
  y: number;
  spec: PoleSpec;
  variant: number;
  /** Travel direction whose PRIMARY head is on this pole (far-right corner). */
  primary?: Dir4;
  /** Travel direction whose SECONDARY head is on this pole (far-left corner). */
  secondary?: Dir4;
  /** Crossings ending here: across the N/S street (head faces -sx) and across the E/W street (faces -sz). */
  crossNS: boolean;
  crossEW: boolean;
}

export interface NodePlan {
  node: NodeRT;
  nc: NodeCorners;
  poles: CornerPole[];
  approaches: Set<Dir4>;
  poleKind: PoleKind;
}

const WALK_Y = 0.14;

function nodeElevation(node: NodeRT): number {
  const e = node.edges[0];
  if (!e) return 0;
  return e.def.from === node.def.id ? e.elev(0) : e.elev(e.len);
}

/** Corner-pole plan for one signalized node (shared with the street-name sign placement). */
export function planSignalNode(net: RoadNetwork, node: NodeRT): NodePlan {
  const nc = nodeCorners(net, node);
  const approaches = new Set<Dir4>();
  for (const lane of node.inbound) approaches.add(compassOf(net.laneHeading(lane, lane.len - 2)));
  const id = node.def.id;
  const hk = hash01(id, 7);
  const poleKind: PoleKind = hk < 0.55 ? 'galv' : hk < 0.85 ? 'conc' : 'black';
  const y = nodeElevation(node) + WALK_Y;
  const poles: CornerPole[] = [];
  const crosswalks = !node.def.noCrosswalk;
  for (const q of nc.quads) {
    const cp: CornerPole = {
      nodeId: id,
      quad: q,
      x: q.x,
      z: q.z,
      y,
      spec: poleSpec(poleKind, poleKind === 'conc' ? 10 : poleKind === 'galv' ? 8.8 : 8.2),
      variant: hash01(id, 11 + q.sx * 3 + q.sz),
      crossNS: crosswalks && nc.legs.has(q.sz < 0 ? 'N' : 'S'),
      crossEW: crosswalks && nc.legs.has(q.sx > 0 ? 'E' : 'W'),
    };
    poles.push(cp);
  }
  for (const t of approaches) {
    const fq = farQuads(nc, t);
    const pr = poles.find((p) => p.quad === fq.right)!;
    const sc = poles.find((p) => p.quad === fq.left)!;
    pr.primary = t;
    sc.secondary = t;
  }
  return { node, nc, poles: poles.filter((p) => p.primary || p.secondary || p.crossNS || p.crossEW), approaches, poleKind };
}

/** Every signal corner pole in the network (for banding street-name blades to them). */
export function signalCornerPoles(net: RoadNetwork): CornerPole[] {
  const out: CornerPole[] = [];
  for (const node of net.nodes.values()) if (node.def.control === 'signal') out.push(...planSignalNode(net, node).poles);
  return out;
}

/* ------------------------------------------------------------------ */
/* signal system                                                       */
/* ------------------------------------------------------------------ */

const ARM_PRIMARY = 1.8;
const ARM_SECONDARY = 1.2;
const ARM_RISE = Math.tan((25 * Math.PI) / 180);
/** Head-assembly clearance above the pavement (to the bottom of the backboard). */
const CLEARANCE = 4.9;

export class SignalSystem {
  readonly group = new THREE.Group();
  private controllers = new Map<string, Controller>();
  private batch = new GeoBatch();
  private lensBatch = new GeoBatch();
  private lenses = new LensBank();
  private peds = new PedBank();
  private pxoBeacons: PxoBeacons[] = [];
  private pools: Pool[] = [];
  private net: RoadNetwork;
  pxoActive = false;

  constructor(net: RoadNetwork) {
    this.group.name = 'signals';
    this.net = net;
    for (const node of net.nodes.values()) {
      if (node.def.control !== 'signal') continue;
      const cfg = node.def.signal ?? {};
      const nsG = cfg.nsGreen ?? 16;
      const ewG = cfg.ewGreen ?? 16;
      const phases: Phase[] = [];
      if (cfg.advance === 'EW') phases.push({ dur: 7, ns: 'red', ew: 'arrow' });
      phases.push({ dur: ewG, ns: 'red', ew: 'green' });
      phases.push({ dur: 3.4, ns: 'red', ew: 'amber' });
      phases.push({ dur: 1.6, ns: 'red', ew: 'red' });
      if (cfg.advance === 'NS') phases.push({ dur: 7, ns: 'arrow', ew: 'red' });
      phases.push({ dur: nsG, ns: 'green', ew: 'red' });
      phases.push({ dur: 3.4, ns: 'amber', ew: 'red' });
      phases.push({ dur: 1.6, ns: 'red', ew: 'red' });
      const cycle = phases.reduce((a, p) => a + p.dur, 0);
      const mk = (): AxisSlots => ({ red: [], amber: [], green: [], arrow: [], ped: [] });
      const ctrl: Controller = { node, phases, cycle, offset: cfg.offset ?? 0, ns: mk(), ew: mk() };
      this.buildIntersection(ctrl, planSignalNode(net, node), cfg.advance);
      this.controllers.set(node.def.id, ctrl);
    }
    this.finish();
  }

  private route = (key: string): GeoBatch => (key === 'lens' || key === 'ped' ? this.lensBatch : this.batch);

  /** Merge the static batches (called again after a PXO is added). */
  private finish(): void {
    const mats = streetMaterials();
    const meshes = this.batch.build(mats, this.group);
    const lensMats = new Map<string, THREE.Material>([['lens', this.lenses.material], ['ped', this.peds.material]]);
    meshes.push(...this.lensBatch.build(lensMats, this.group, { shadows: false, receive: false }));
    const pm = buildPoolMesh(this.pools);
    if (pm) this.group.add(pm);
    void meshes;
    this.pools = [];
    this.lenses.flush();
    this.peds.flush();
  }

  /* ---------------- intersection dressing ---------------- */

  private buildIntersection(ctrl: Controller, plan: NodePlan, advance?: 'NS' | 'EW'): void {
    const id = ctrl.node.def.id;
    const { nc } = plan;
    // one head type per node: 12-8-8 dominant, 12-12-12 on some arterials
    const hType: HeadType = hash01(id, 3) < 0.7 ? '12-8-8' : '12-12-12';
    const audible = nc.legs.size >= 4;
    for (const cp of plan.poles) {
      const p = new Parts();
      buildPole(p, cp.spec, cp.variant);
      const toNode = new THREE.Vector2(ctrl.node.def.x - cp.x, ctrl.node.def.z - cp.z).normalize();
      // streetlight davit pointing diagonally into the intersection (most corners)
      if (cp.variant < 0.85) this.cornerLight(p, cp, toNode, id);
      if (cp.primary) this.primaryAssembly(p, cp, ctrl, plan, cp.primary, hType, advance);
      if (cp.secondary) this.secondaryAssembly(p, cp, ctrl, plan, cp.secondary, hType, advance);
      this.pedAssembly(p, cp, ctrl, audible);
      p.commitTo(this.route, cp.x, cp.y, cp.z, 0);
    }
    this.cabinet(plan);
    if (hash01(id, 19) < 0.3) this.redLightCamera(plan);
  }

  /** Axis whose lenses a travel direction uses. */
  private axisOf(ctrl: Controller, t: Dir4): AxisSlots {
    return t === 'N' || t === 'S' ? ctrl.ns : ctrl.ew;
  }

  private cornerLight(p: Parts, cp: CornerPole, dir: THREE.Vector2, id: string): void {
    const kind: LampKind = hash01(id, 23 + cp.quad.sx * 5 + cp.quad.sz * 2) < 0.2 ? 'led' : 'hps';
    const sub = new Parts();
    const H = cp.spec.H;
    const armKey = cp.spec.kind === 'galv' ? 'zinc' : cp.spec.kind === 'black' ? 'blackPaint' : 'alu';
    const tip = davitArm(sub, armKey, H - 0.35, 2.3, 0.45, cp.spec.r1 * 0.9, 0.04);
    const head = new Parts();
    cobraHead(head, kind);
    sub.addParts(head, tip.x, tip.y, tip.z, 0);
    const ry = Math.atan2(dir.x, dir.y);
    p.addParts(sub, 0, 0, 0, ry);
    const d = 2.3 + 0.5;
    // the corner walk is beyond both curbs (the pole stands CORNER_SETBACK behind each)
    const { sx, sz } = cp.quad;
    const curbs = [
      { px: cp.x - sx * CORNER_SETBACK, pz: cp.z, nx: sx, nz: 0 },
      { px: cp.x, pz: cp.z - sz * CORNER_SETBACK, nx: 0, nz: sz },
    ];
    this.pools.push({ x: cp.x + dir.x * d, z: cp.z + dir.y * d, dx: dir.x, dz: dir.y, ra: 9, rb: 8, yRoad: cp.y - 0.12, corner: { curbs, yWalk: cp.y }, color: POOL_COLOR[kind], strength: kind === 'led' ? 0.75 : 0.95 });
  }

  /** Cross-street name for traffic travelling `t`. */
  private crossStreet(nc: NodeCorners, t: Dir4): string | null {
    const perp: Dir4[] = t === 'N' || t === 'S' ? ['E', 'W'] : ['N', 'S'];
    for (const d of perp) {
      const leg = nc.legs.get(d);
      if (leg && leg.name) return leg.name;
    }
    return null;
  }

  private primaryAssembly(p: Parts, cp: CornerPole, ctrl: Controller, plan: NodePlan, t: Dir4, hType: HeadType, advance?: 'NS' | 'EW'): void {
    const [fx, fz] = DIR_VEC[t];
    // local frame: +Z faces approaching traffic (-travel); +X = right of travel; the arm runs along -X
    const ry = Math.atan2(-fx, -fz);
    const sub = new Parts();
    const axis = this.axisOf(ctrl, t);
    const arrow = (advance === 'NS' && (t === 'N' || t === 'S')) || (advance === 'EW' && (t === 'E' || t === 'W'));
    const approachEdge = plan.nc.legs.get(OPPOSITE[t])?.edge;
    const minor = approachEdge?.def.kind === 'residential';
    const type: HeadType = minor ? '8-8-8' : hType;

    // head hung plumb from the arm tip, bottom of the backboard at CLEARANCE above the road
    const head = new Parts();
    const hr = vehicleHead(head, this.lenses, type, { arrow, backboard: true, slots: axis, arrowSize: type === '8-8-8' ? 200 : 300 });
    const yBottom = CLEARANCE - WALK_Y + 0.02 - hr.bottom;
    const reach = ARM_PRIMARY * Math.cos(Math.atan(ARM_RISE));
    const yTip = yBottom + hr.height + 0.2;
    const yBase = yTip - reach * ARM_RISE;
    const r = radiusAt(cp.spec, yBase);
    const xTip = -(r + reach);
    sub.addParts(head, xTip, yBottom, 0, 0);
    this.arm(sub, r, yBase, xTip, yTip, -1);
    hanger(sub, yBottom + hr.height, yTip);

    // arm-slot sign between pole and head: LEFT TURN SIGNAL / turn ban + tabs / NRTOR
    const slotX = -(r + 0.12 + 0.33);
    const ySlot = yBase + 0.33 * ARM_RISE - 0.06;
    const hv = hash01(ctrl.node.def.id, 31 + t.charCodeAt(0));
    if (arrow) this.hangSigns(sub, slotX, ySlot, [['leftTurnSignal', '']]);
    else if (approachEdge?.def.streetcar && hv < 0.55) this.hangSigns(sub, slotX, ySlot, [['noLeftTurn', ''], ['timeTab', hv < 0.3 ? '7-9 AM  4-6 PM|MON-FRI' : '7-10 AM  3-7 PM|MON-FRI'], ['ttcExcepted', '']]);
    else if (!minor && hv > 0.8) this.hangSigns(sub, slotX, ySlot, [['nrtor', '']]);

    // oversized street-name sign above the arm, naming the cross street
    const cross = this.crossStreet(plan.nc, t);
    if (cross) {
      const ewName = t === 'N' || t === 'S';
      const spec = bladeSpecFor(cross, ewName ? 'EW' : 'NS', cp.x, cp.z);
      const ySign = Math.min(cp.spec.H - 0.6, yTip + 0.08 + (spec.secondary ? 0.6 : 0.45) + 0.06);
      const rs = radiusAt(cp.spec, ySign);
      const os = new Parts();
      oversizedSign(os, spec, rs, -1);
      sub.addParts(os, 0, ySign, 0, 0);
      strap(sub, rs, ySign - 0.05);
      strap(sub, rs, ySign + 0.05);
    }

    // auxiliary low 200 mm head on the pole, no backboard, toward the road side
    const aux = new Parts();
    const ar = vehicleHead(aux, this.lenses, '8-8-8', { arrow: false, backboard: false, slots: axis });
    const yAux = 2.95;
    const rA = radiusAt(cp.spec, yAux);
    sub.addParts(aux, -0.2, yAux, rA + 0.1 + 0.115, 0);
    const br = new Parts();
    sideBracket(br, 0.1, yAux + 0.1, yAux + ar.height - 0.1);
    sub.addParts(br, -0.2, 0, rA + 0.1 + 0.115, 0);
    strap(sub, rA, yAux + 0.1);
    strap(sub, rA, yAux + ar.height - 0.1);
    // cable from the aux head into the pole
    addRod(sub, 'cable', new THREE.Vector3(-0.2, yAux + ar.height + 0.02, rA + 0.12), new THREE.Vector3(0, yAux + ar.height + 0.25, rA * 0.6), 0.01);

    p.addParts(sub, 0, 0, 0, ry);
  }

  private secondaryAssembly(p: Parts, cp: CornerPole, ctrl: Controller, plan: NodePlan, t: Dir4, hType: HeadType, advance?: 'NS' | 'EW'): void {
    const [fx, fz] = DIR_VEC[t];
    // +Z faces approaching traffic; the far-left pole's arm reaches toward the road along +X (right of travel)
    const ry = Math.atan2(-fx, -fz);
    const sub = new Parts();
    const axis = this.axisOf(ctrl, t);
    const arrow = (advance === 'NS' && (t === 'N' || t === 'S')) || (advance === 'EW' && (t === 'E' || t === 'W'));
    const approachEdge = plan.nc.legs.get(OPPOSITE[t])?.edge;
    const type: HeadType = approachEdge?.def.kind === 'residential' ? '8-8-8' : hType;
    const head = new Parts();
    const hr = vehicleHead(head, this.lenses, type, { arrow, backboard: true, slots: axis, arrowSize: type === '8-8-8' ? 200 : 300 });
    // mounted above the primary height where two arms share a pole
    const yBottom = CLEARANCE - WALK_Y + 0.02 - hr.bottom + 0.55;
    const reach = ARM_SECONDARY * Math.cos(Math.atan(ARM_RISE));
    const yTip = yBottom + hr.height + 0.2;
    const yBase = yTip - reach * ARM_RISE;
    const r = radiusAt(cp.spec, yBase);
    const xTip = r + reach;
    sub.addParts(head, xTip, yBottom, 0, 0);
    this.arm(sub, r, yBase, xTip, yTip, 1);
    hanger(sub, yBottom + hr.height, yTip);
    if (arrow) {
      // LEFT TURN SIGNAL on the pole just below the arm, beside the arrow head
      const k: SignKind = 'leftTurnSignal';
      const [w, h] = signPlateSize(k);
      const ys = yBase - 0.12 - h / 2;
      const rs = radiusAt(cp.spec, ys);
      const pl = plate(w, h, signAtlasRect(k), null, { r: 0.02 });
      sub.add('signFace', pl.face, 0, ys, rs + 0.025);
      sub.add('signBack', pl.rim, 0, ys, rs + 0.025);
      strap(sub, rs, ys + h * 0.3);
      strap(sub, rs, ys - h * 0.3);
    }
    p.addParts(sub, 0, 0, 0, ry);
  }

  /** Short aluminium mast arm: pole plate + straps at the pole, tapered tube rising 25° to the tip. */
  private arm(sub: Parts, r: number, yBase: number, xTip: number, yTip: number, side: 1 | -1): void {
    const x0 = side * (r + 0.02);
    addRod(sub, 'alu', new THREE.Vector3(x0, yBase, 0), new THREE.Vector3(xTip - side * 0.02, yTip, 0), 0.051, 0.044, 10);
    // tip end cap / tenon
    sub.add('alu', new THREE.CylinderGeometry(0.03, 0.03, 0.12, 8), xTip, yTip + 0.02, 0);
    // pole plate (clamp) + two stainless bands
    sub.add('alu', rbox(0.06, 0.42, 0.16, 0.012), side * (r + 0.015), yBase + 0.04, 0);
    strap(sub, r, yBase - 0.12);
    strap(sub, r, yBase + 0.2);
    // signal cable leaving the arm tip into the head runs inside; a short drip loop at the base
    addRod(sub, 'cable', new THREE.Vector3(side * (r + 0.03), yBase - 0.05, 0.04), new THREE.Vector3(side * (r + 0.01), yBase - 0.5, 0.06), 0.011);
  }

  /** Stack of regulatory plates hanging under an arm at local (x, yTop), facing +Z. */
  private hangSigns(sub: Parts, x: number, yTop: number, list: Array<[SignKind, string]>): void {
    let y = yTop;
    for (const [k, text] of list) {
      const [w, h] = signPlateSize(k);
      const pl = plate(w, h, signAtlasRect(k, text), null, { r: 0.02 });
      sub.add('signFace', pl.face, x, y - h / 2, 0.06);
      sub.add('signBack', pl.rim, x, y - h / 2, 0.06);
      y -= h + 0.025;
    }
    // two clamp hangers from the arm to the top plate
    for (const dx of [-0.2, 0.2]) sub.add('alu', new THREE.BoxGeometry(0.03, 0.14, 0.03), x + dx, yTop + 0.06, 0.04);
    // backing channel down the stack
    sub.add('alu', new THREE.BoxGeometry(0.05, yTop - y, 0.02), x, (yTop + y) / 2, 0.045);
  }

  private pedAssembly(p: Parts, cp: CornerPole, ctrl: Controller, audible: boolean): void {
    const { sx, sz } = cp.quad;
    const yPed = 2.45;
    const jobs: Array<{ face: [number, number]; axis: AxisSlots; aps: [number, number]; arrow: 1 | -1 }> = [];
    // across the N/S street: walk along x (with EW green); head faces the opposite corner (-sx)
    if (cp.crossNS) jobs.push({ face: [-sx, 0], axis: ctrl.ew, aps: [0, sz], arrow: (-sx * sz) as 1 | -1 });
    // across the E/W street: walk along z (with NS green)
    if (cp.crossEW) jobs.push({ face: [0, -sz], axis: ctrl.ns, aps: [sx, 0], arrow: (sx * sz) as 1 | -1 });
    for (const j of jobs) {
      const ry = Math.atan2(j.face[0], j.face[1]);
      const r = radiusAt(cp.spec, yPed + 0.2);
      const sub = new Parts();
      const head = new Parts();
      const slot = pedHead(head, this.peds);
      j.axis.ped.push(slot);
      const zc = r + 0.12 + PED_HEAD.d / 2;
      sub.addParts(head, 0, yPed, zc, 0);
      const br = new Parts();
      sideBracket(br, 0.12, yPed + 0.08, yPed + PED_HEAD.w - 0.08);
      sub.addParts(br, 0, 0, zc - PED_HEAD.d / 2 + 0.115, 0);
      strap(sub, r, yPed + 0.08);
      strap(sub, r, yPed + PED_HEAD.w - 0.08);
      p.addParts(sub, 0, 0, 0, ry);
      // APS pushbutton at 1.05 m facing the waiting pedestrian (outward along the leg)
      const ra = Math.atan2(j.aps[0], j.aps[1]);
      const rb = radiusAt(cp.spec, 1.05);
      const aps = new Parts();
      apsButton(aps, j.arrow, audible);
      const as = new Parts();
      as.addParts(aps, 0, 1.05, rb, 0);
      strap(as, rb, 1.0);
      strap(as, rb, 1.32);
      p.addParts(as, 0, 0, 0, ra);
    }
  }

  /** Pad-mounted controller cabinet on one corner, just past a crosswalk in the furnishing zone. */
  private cabinet(plan: NodePlan): void {
    const id = plan.node.def.id;
    const legs = [...plan.nc.legs.values()];
    if (!legs.length) return;
    const leg = legs[Math.floor(hash01(id, 41) * legs.length)];
    const side = hash01(id, 43) < 0.5 ? 1 : -1;
    // lateral unit: left of outward (oz, -ox) for side +1
    const lx = leg.oz * side;
    const lz = -leg.ox * side;
    const half = side > 0 ? leg.halfLeft : leg.halfRight;
    const along = plan.node.radius + 1.6 + 1.3 + 1.6;
    const lat = half + 0.16 + 0.42;
    const x = plan.node.def.x + leg.ox * along + lx * lat;
    const z = plan.node.def.z + leg.oz * along + lz * lat;
    const y = plan.poles[0]?.y ?? WALK_Y;
    // cabinet front faces the sidewalk (away from the road)
    const ry = Math.atan2(lx, lz);
    const p = new Parts();
    const W = 0.92;
    const H = 1.32;
    const D = 0.62;
    p.add('concBase', new THREE.BoxGeometry(W + 0.2, 0.12, D + 0.2), 0, 0.03, 0);
    p.add('cabinet', rbox(W, H, D, 0.015), 0, 0.09 + H / 2, 0);
    // drip-edge roof
    p.add('cabinet', new THREE.BoxGeometry(W + 0.05, 0.03, D + 0.05), 0, 0.09 + H + 0.012, 0);
    const art = hash01(id, 47) < 0.45;
    const k = Math.floor(hash01(id, 53) * 5);
    const front = art ? artWrapRect(k) : cabinetPlainRect(k);
    const sideR = art ? artWrapRect(k + 2) : cabinetPlainRect(k + 1);
    const yc = 0.09 + H / 2;
    // wraps sit 6 mm proud of the cabinet skin
    p.add('decal', decalQuad(W - 0.02, H - 0.04, front), 0, yc, -(D / 2 + 0.006), Math.PI);
    p.add('decal', decalQuad(W - 0.02, H - 0.04, art ? artWrapRect(k + 1) : front), 0, yc, D / 2 + 0.006, 0);
    p.add('decal', decalQuad(D - 0.04, H - 0.04, sideR), W / 2 + 0.006, yc, 0, Math.PI / 2);
    p.add('decal', decalQuad(D - 0.04, H - 0.04, sideR), -(W / 2 + 0.006), yc, 0, -Math.PI / 2);
    // door (sidewalk side) handle + lock
    p.add('steelDark', new THREE.BoxGeometry(0.03, 0.14, 0.03), W * 0.36, yc, D / 2 + 0.02);
    p.commitTo(this.route, x, y, z, ry);
  }

  /** Grey camera pole on the near-side right corner of one approach. */
  private redLightCamera(plan: NodePlan): void {
    const id = plan.node.def.id;
    const appr = [...plan.approaches];
    if (!appr.length) return;
    const t = appr[Math.floor(hash01(id, 61) * appr.length)];
    const [fx, fz] = DIR_VEC[t];
    // near side = upstream of the node; right of travel = (-fz, fx)
    const leg = plan.nc.legs.get(OPPOSITE[t]);
    if (!leg) return;
    const half = legHalfToward(leg, -fz, fx);
    const back = plan.node.radius + 9;
    const lat = half + 0.75;
    const x = plan.node.def.x - fx * back - fz * lat;
    const z = plan.node.def.z - fz * back + fx * lat;
    const y = plan.poles[0]?.y ?? WALK_Y;
    const p = new Parts();
    const s = poleSpec('galv', 5.6);
    buildPole(p, s, 0.7);
    // camera housing aimed at the intersection (+Z = travel direction)
    p.add('steelDark', rbox(0.34, 0.3, 0.62, 0.03), 0, 5.75, 0.12);
    p.add('sigBlack', new THREE.CylinderGeometry(0.07, 0.07, 0.06, 12), 0, 5.75, 0.45, 0, Math.PI / 2);
    p.add('steelDark', rbox(0.3, 0.3, 0.12, 0.02), 0, 5.4, 0.12);
    // flash unit
    p.add('steelDark', rbox(0.26, 0.2, 0.2, 0.02), 0, 5.05, 0.16);
    // RED LIGHT CAMERA warning sign facing approaching drivers
    const [w, h] = signPlateSize('redLightCamera');
    const pl = plate(w, h, signAtlasRect('redLightCamera'), null, { r: 0.02 });
    p.add('signFace', pl.face, 0, 2.6, -0.16, Math.PI);
    p.add('signBack', pl.rim, 0, 2.6, -0.16, Math.PI);
    p.commitTo(this.route, x, y, z, Math.atan2(fx, fz));
  }

  /* ---------------- PXO ---------------- */

  /** Nearest edge to a point (for the PXO's road width). */
  private edgeNear(x: number, z: number): EdgeRT | null {
    let best: EdgeRT | null = null;
    let bd = Infinity;
    for (const e of this.net.edges.values()) {
      const c = e.center;
      for (let i = 1; i < c.length; i++) {
        const ax = c[i - 1].x;
        const az = c[i - 1].z;
        const bx = c[i].x - ax;
        const bz = c[i].z - az;
        const L2 = bx * bx + bz * bz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / L2));
        const d = Math.hypot(ax + bx * t - x, az + bz * t - z);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
    }
    return best;
  }

  /** Build the Level 1 PXO at a world position (called by world). */
  buildPxo(x: number, z: number, heading: number): void {
    const e = this.edgeNear(x, z);
    const halfL = e?.halfL ?? 7;
    const halfR = e?.halfR ?? 7;
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    // left of travel = (fz, -fx)
    const y = (e ? e.elev(0) : 0) + WALK_Y;
    for (const side of [1, -1] as const) {
      const half = side > 0 ? halfL : halfR;
      const lat = side * (half + 0.75);
      const px = x + fz * lat;
      const pz = z - fx * lat;
      // local frame: +X across the road toward the centre, ±Z along the road
      const ry = side > 0 ? heading + Math.PI : heading;
      const p = new Parts();
      const s = poleSpec('galv', 7.4);
      buildPole(p, s, side > 0 ? 0.2 : 0.6);
      // mast arm over this side's lanes to the lane-pair centre
      const reach = half * 0.55 + 0.75;
      const yArm = 6.55;
      const r = radiusAt(s, yArm);
      addRod(p, 'zinc', new THREE.Vector3(r, yArm, 0), new THREE.Vector3(reach + 0.4, yArm + 0.18, 0), 0.07, 0.05, 10);
      addRod(p, 'zinc', new THREE.Vector3(r, yArm - 0.9, 0), new THREE.Vector3(1.4, yArm + 0.04, 0), 0.025, 0.025, 6);
      p.add('zinc', rbox(0.08, 0.5, 0.2, 0.01), r + 0.02, yArm, 0);
      strap(p, r, yArm - 0.15);
      strap(p, r, yArm + 0.15);
      // X box + beacons centred at `reach`, bottom at ~5.1 m above the road
      const yBox = 5.1 - WALK_Y + 0.02 + 0.4;
      this.pxoAssembly(p, reach, yBox, yArm + 0.14);
      // side signs back-to-back (facing both directions) + tabs, bottoms ~2.2 m
      for (const face of [0, Math.PI]) {
        const sp = new Parts();
        const [w, h] = signPlateSize('pxoSide');
        const [tw, th] = signPlateSize('pxoTab');
        const rs = radiusAt(s, 2.6);
        const main = plate(w, h, signAtlasRect('pxoSide'), null, { r: 0.02 });
        sp.add('signFace', main.face, 0, 2.2 + th + 0.03 + h / 2, rs + 0.03);
        sp.add('signBack', main.rim, 0, 2.2 + th + 0.03 + h / 2, rs + 0.03);
        const tab = plate(tw, th, signAtlasRect('pxoTab'), null, { r: 0.015 });
        sp.add('signFace', tab.face, 0, 2.2 + th / 2, rs + 0.03);
        sp.add('signBack', tab.rim, 0, 2.2 + th / 2, rs + 0.03);
        strap(sp, rs, 2.5);
        strap(sp, rs, 3.0);
        p.addParts(sp, 0, 0, 0, face);
      }
      // pushbutton on the pole face along the road, arrow pointing across (+X)
      const aps = new Parts();
      apsButton(aps, 1, false);
      p.addParts(aps, 0, 1.05, radiusAt(s, 1.05), 0);
      p.commitTo(this.route, px, y, pz, ry);
    }
    this.finish();
  }

  /** Double-faced internally lit X box with two back-to-back beacons each end, centred at local x. */
  private pxoAssembly(p: Parts, xc: number, yc: number, yArm: number): void {
    const W = 1.0;
    const H = 0.8;
    const D = 0.24;
    // the box in local frame: faces ±Z (along travel)
    p.add('pxoBox', rbox(W, H, D, 0.02), xc, yc, 0);
    p.add('sigYellow', new THREE.BoxGeometry(W + 0.04, 0.05, D + 0.04), xc, yc + H / 2 + 0.02, 0);
    p.add('sigYellow', new THREE.BoxGeometry(W + 0.04, 0.05, D + 0.04), xc, yc - H / 2 - 0.02, 0);
    // bold black X on both faces (bars 8 mm proud)
    const ang = Math.atan2(H - 0.16, W - 0.16);
    const len = Math.hypot(W - 0.16, H - 0.16);
    for (const zf of [D / 2 + 0.008, -(D / 2 + 0.008)]) {
      for (const a of [ang, -ang]) p.add('pxoX', new THREE.BoxGeometry(len, 0.13, 0.008), xc, yc, zf, 0, 0, a);
    }
    // hangers to the arm
    for (const dx of [-0.32, 0.32]) {
      p.add('zinc', new THREE.CylinderGeometry(0.02, 0.02, yArm - (yc + H / 2), 6), xc + dx, (yArm + yc + H / 2) / 2, 0);
    }
    const beacons: PxoBeacons = { a: [], b: [] };
    for (const end of [-1, 1] as const) {
      const bx = xc + end * (W / 2 + 0.24);
      p.add('sigYellow', rbox(0.36, 0.36, 0.3, 0.02), bx, yc, 0);
      p.add('sigYellow', new THREE.BoxGeometry(0.1, 0.04, 0.04), bx - end * 0.2, yc + 0.1, 0);
      for (const zs of [1, -1]) {
        const slot = this.lenses.alloc('beacon');
        (end < 0 ? beacons.a : beacons.b).push(slot);
        const lens = new THREE.CircleGeometry(0.135, 20);
        const pos = lens.getAttribute('position') as THREE.BufferAttribute;
        const uv = lens.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 0.27 + 0.5, pos.getY(i) / 0.27 + 0.5);
        encodeSlot(lens, slot);
        p.add('lens', lens, bx, yc, zs * 0.158, zs > 0 ? 0 : Math.PI);
        p.add('visor', new THREE.RingGeometry(0.135, 0.16, 20), bx, yc, zs * 0.157, zs > 0 ? 0 : Math.PI);
        // cap visor: yellow outside, black inside
        const vp = new Parts();
        visor(vp, 0.165, 0.2, 0, 0.152, false);
        p.addParts(vp, bx, yc, 0, zs > 0 ? 0 : Math.PI);
      }
    }
    this.pxoBeacons.push(beacons);
  }

  /* ---------------- controller logic (unchanged) ---------------- */

  private phaseAt(ctrl: Controller, simTime: number): { phase: Phase; remain: number } {
    let t = (simTime + ctrl.offset) % ctrl.cycle;
    for (const p of ctrl.phases) {
      if (t < p.dur) return { phase: p, remain: p.dur - t };
      t -= p.dur;
    }
    return { phase: ctrl.phases[0], remain: ctrl.phases[0].dur };
  }

  /** Signal state for traffic approaching `nodeId` heading `approachHeading`. */
  stateFor(nodeId: string, approachHeading: number, simTime: number): LightState | null {
    const ctrl = this.controllers.get(nodeId);
    if (!ctrl) return null;
    const compass = compassOf(approachHeading);
    const axis = compass === 'N' || compass === 'S' ? 'ns' : 'ew';
    const { phase, remain } = this.phaseAt(ctrl, simTime);
    const own = axis === 'ns' ? phase.ns : phase.ew;
    const ball: LightState['ball'] = own === 'green' ? 'green' : own === 'amber' ? 'amber' : 'red';
    const leftArrow = own === 'arrow';
    const pedWalk = own === 'green' && remain > 6;
    return { ball, leftArrow, pedWalk, timeToChange: remain };
  }

  /** Whether pedestrians may cross the street that runs along `axis` at this node. */
  pedPhase(nodeId: string, crossingAxis: 'ns' | 'ew', simTime: number): boolean {
    const ctrl = this.controllers.get(nodeId);
    if (!ctrl) return true; // stop-controlled: peds have priority
    const { phase, remain } = this.phaseAt(ctrl, simTime);
    // crossing the NS street means walking with EW green
    const own = crossingAxis === 'ns' ? phase.ew : phase.ns;
    return own === 'green' && remain > 5;
  }

  setPxoActive(on: boolean): void {
    this.pxoActive = on;
  }

  update(simTime: number): void {
    const flash = simTime % 0.66 < 0.36;
    const pedFlash = simTime % 1.0 < 0.5;
    const L = this.lenses;
    for (const ctrl of this.controllers.values()) {
      const { phase, remain } = this.phaseAt(ctrl, simTime);
      for (const axis of ['ns', 'ew'] as const) {
        const state = phase[axis];
        const s = ctrl[axis];
        const red = state === 'red' || state === 'arrow' ? 1 : 0;
        const amber = state === 'amber' ? 1 : 0;
        const green = state === 'green' ? 1 : 0;
        const arrow = state === 'arrow' && flash ? 1 : 0;
        for (const i of s.red) L.set(i, red);
        for (const i of s.amber) L.set(i, amber);
        for (const i of s.green) L.set(i, green);
        for (const i of s.arrow) L.set(i, arrow);
        // pedestrians parallel to this axis: walking person while green with time left,
        // then the flashing orange hand with the countdown, steady hand otherwise
        const walk = state === 'green' && remain > 6;
        const clearing = state === 'green' && remain <= 6;
        const cell = walk ? PED_WALK : clearing ? pedCountCell(remain, pedFlash) : PED_HAND;
        for (const i of s.ped) this.peds.set(i, cell);
      }
    }
    // PXO beacons wig-wag left/right at ~1 Hz while active; the X box stays lit
    const wig = simTime % 1.0 < 0.5;
    for (const b of this.pxoBeacons) {
      for (const i of b.a) L.set(i, this.pxoActive && wig ? 1 : 0);
      for (const i of b.b) L.set(i, this.pxoActive && !wig ? 1 : 0);
    }
    L.flush();
    this.peds.flush();
  }
}
