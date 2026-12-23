/**
 * Parametric body templates. A handful of hard points (axles, nose and
 * hood heights, cowl and header, roof, rear type, belt, DLO, pillars)
 * expand into a full ShellSpec + Dressing, so the traffic designs (hatch,
 * crossover, SUV, minivan, pickup, van, taxi, police) share one carefully
 * tuned construction instead of hand-written curves each. The player
 * sedan keeps its bespoke spec in designs.ts.
 *
 * Car-local metres: x left, y up, z forward, origin on the ground at the
 * body centre.
 */

import { curve, flat, type CAnchor } from './curve';
import type { ShellSpec } from './shell';
import type { Poly2 } from './clip';
import type { Design, Dressing, LampDef, WheelSpec } from './designs';
import { arcPts, type GapLines } from './panelGaps';

export type RearType = 'notch' | 'hatch' | 'box';

export interface Template {
  name: string;
  L: number;
  W: number;
  H: number;
  axles: [number, number];
  wheel: WheelSpec;
  track: number;
  /** Floor height between the axles and rocker bottom height. */
  rideY: number;
  sillY: number;
  /** Front: height of the front-most point (top of the bumper face), hood leading-edge height and set-back from the nose. */
  noseY: number;
  /** Bottom of the near-vertical front face and the chin (air dam) height. */
  faceLo: number;
  chinY: number;
  hoodY: number;
  hoodSet: number;
  /** Windshield base (cowl) and top (header) [z, y]. */
  cowl: [number, number];
  header: [number, number];
  /** z of the roof's highest point; [z, y] where the roof ends at the rear. */
  roofPeak: number;
  roofEnd: [number, number];
  rear: RearType;
  /** Backlight (notch) or hatch glass base [z, y]. */
  backBase: [number, number];
  /** notch: deck height at the tail; hatch / box: tail lip height. */
  deckY: number;
  /** Rear face set-back of the deck/lip edge from the tail (m). */
  tailSet: number;
  /** Rear bumper centre height. */
  tailY: number;
  /** Belt height at the A-pillar foot and at the DLO rear. */
  beltF: number;
  beltR: number;
  /** DLO [rear, front] and z where the rail starts dropping at the rear pillar. */
  dlo: [number, number];
  dloRearTop: number;
  bPillar: number;
  extraPillars?: Array<[number, number]>;
  /** Pickup: z of the cab / bed split. */
  bedGap?: number;
  /** Greenhouse inset of the DLO top (tumblehome). */
  tumble: number;
  plan: { front: [number, number]; rear: [number, number] };
  arch: { r: number; dy: number; exp: number; moulding?: number };
  /** Black lower cladding top height (crossovers / SUVs). */
  cladding?: number;
  roofBlack?: boolean;
  roofRails?: boolean;
  /** Dressing overrides. */
  dress: Partial<Dressing> & Pick<Dressing, 'headlamp' | 'taillamp' | 'grille' | 'grillePattern'>;
}

/** Slim LED headlamp outline in end projection (u0 inner, u1 outer wrap, bottom/top heights). */
export function headOutline(u0: number, u1: number, y0: number, y1: number, rake = 0.04): Poly2 {
  const h = y1 - y0;
  return [
    [u0, y0],
    [u1 - 0.12, y0 + h * 0.2],
    [u1, y0 + h * 0.75],
    [u1 - 0.02, y1],
    [u0 + 0.25, y1 - rake * 0.3],
    [u0 + 0.02, y0 + h * 0.62],
  ];
}

/** Wide wrap-around tail lamp outline (u0 inner, u1 outer wrap). */
export function tailOutline(u0: number, u1: number, y0: number, y1: number): Poly2 {
  const h = y1 - y0;
  return [
    [u0, y0 + h * 0.05],
    [u1 - 0.25, y0],
    [u1 - 0.06, y0 + h * 0.25],
    [u1, y0 + h * 0.7],
    [u1 - 0.18, y1],
    [u0, y1 - h * 0.05],
  ];
}

/** Vertical tail lamp (SUV / minivan / van D-pillar style). */
export function tailTall(u0: number, u1: number, y0: number, y1: number): Poly2 {
  return [
    [u0, y0 + 0.08],
    [u0 + 0.06, y0],
    [u1, y0 + 0.02],
    [u1 + 0.02, y1 - 0.04],
    [u1 - 0.04, y1],
    [u0, y1 - 0.12],
  ];
}

const ease = (t: number): number => t * t * (3 - 2 * t);

export function makeDesign(t: Template): Design {
  const { L, W, H } = t;
  const zF = L / 2;
  const zR = -L / 2;
  const [cowlZ, cowlY] = t.cowl;
  const [headZ, headY] = t.header;
  const [reZ, reY] = t.roofEnd;
  const [bbZ0, bbY] = t.backBase;
  // hatch / box: keep the glass base ahead of the tail lip so the tailgate
  // face below the glass leans rearward (an undercut there folds the frit
  // band's triangles inside out at the coarser LODs)
  const bbZ = t.rear === 'notch' ? bbZ0 : Math.max(bbZ0, zR + t.tailSet + 0.015);

  /* ---- centreline top silhouette ---- */
  const top: CAnchor[] = [];
  // nose: elliptic quadrant from the fascia centre up to the hood leading edge
  const dh = t.hoodY - t.noseY;
  for (let i = 0; i <= 6; i++) {
    const th = (i / 6) * (Math.PI / 2);
    const c = Math.pow(Math.cos(th), 2 / 2.6);
    const s = Math.pow(Math.sin(th), 2 / 2.6);
    top.push([zF - t.hoodSet * (1 - c), t.noseY + dh * s]);
  }
  // hood: gentle crown from the leading edge to the cowl (sharp at the cowl)
  const hz0 = zF - t.hoodSet;
  for (let i = 1; i < 4; i++) {
    const f = i / 4;
    const z = hz0 + (cowlZ - hz0) * f;
    top.push([z, t.hoodY + (cowlY - t.hoodY) * Math.pow(f, 0.9) + 0.012 * Math.sin(f * Math.PI)]);
  }
  top.push([cowlZ, cowlY, 1]);
  // windshield (slightly convex) and header (sharp)
  top.push([(cowlZ + headZ) / 2, (cowlY + headY) / 2 + 0.018]);
  top.push([headZ, headY, 1]);
  // roof: up to the peak, then down to the roof end
  top.push([(headZ + t.roofPeak) / 2, (headY + H) / 2 + 0.006]);
  top.push([t.roofPeak, H]);
  top.push([(t.roofPeak + reZ) / 2, H - (H - reY) * 0.35]);
  if (t.rear === 'notch') {
    top.push([reZ, reY]);
    // backlight down to the deck (sharp)
    top.push([(reZ + bbZ) / 2, (reY + bbY) / 2 + 0.03]);
    top.push([bbZ, bbY, 1]);
    // deck and the rear face
    top.push([zR + t.tailSet + 0.05, t.deckY + 0.004]);
    top.push([zR + t.tailSet, t.deckY - 0.004, 1]);
    top.push([zR + t.tailSet * 0.75, t.deckY - 0.05]);
    top.push([zR + t.tailSet * 0.55, t.deckY - 0.2]);
    top.push([zR + t.tailSet * 0.3, t.tailY + 0.16]);
    top.push([zR + 0.012, t.tailY + 0.09]);
  } else {
    // hatch / box: roof end (sharp spoiler lip), glass, lower tailgate, bumper
    top.push([reZ, reY, 1]);
    top.push([(reZ + bbZ) / 2, (reY + bbY) / 2 + (t.rear === 'hatch' ? 0.02 : 0.004)]);
    top.push([bbZ, bbY, 1]);
    top.push([zR + t.tailSet, t.deckY, 1]);
    top.push([zR + t.tailSet * 0.55, t.deckY - 0.06]);
    top.push([zR + t.tailSet * 0.3, t.tailY + 0.12]);
    top.push([zR + 0.01, t.tailY + 0.06]);
  }
  top.push([zR, t.tailY]);

  /* ---- underside / rocker ---- */
  const fOver = zF - t.axles[0];
  const rOver = t.axles[1] - zR;
  const fl = t.noseY - t.faceLo;
  const bottom = curve([
    [zR, t.tailY],
    [zR + 0.01, t.tailY - 0.1],
    [zR + 0.05, t.tailY - 0.18],
    [zR + rOver * 0.35, t.rideY + 0.12],
    [zR + rOver * 0.8, t.rideY + 0.02],
    [t.axles[1] + 0.3, t.rideY],
    [t.axles[0] - 0.3, t.rideY],
    [zF - fOver * 0.55, t.rideY + 0.03],
    [zF - 0.16, t.chinY],
    [zF - 0.06, t.chinY + (t.faceLo - t.chinY) * 0.55],
    [zF - 0.022, t.faceLo],
    [zF - 0.006, t.faceLo + fl * 0.55],
    [zF, t.noseY],
  ]);
  const sillLow = t.sillY;
  const sill = curve([
    [zR, t.tailY],
    [zR + 0.04, t.tailY - 0.14],
    [zR + rOver * 0.3, sillLow + 0.12],
    [t.axles[1] - t.arch.r * 1.15, sillLow + 0.075],
    [t.axles[1] + t.arch.r * 0.9, sillLow],
    [t.axles[0] - t.arch.r * 0.9, sillLow],
    [t.axles[0] + t.arch.r * 1.2, sillLow + 0.07],
    [zF - 0.16, Math.max(sillLow + 0.08, t.chinY + 0.02)],
    [zF - 0.03, t.faceLo + 0.02],
    [zF, t.noseY],
  ]);
  const hw = curve([
    [zR, W / 2 - 0.04],
    [zR + rOver * 0.5, W / 2 - 0.012],
    [t.axles[1], W / 2],
    [t.axles[0], W / 2],
    [zF - fOver * 0.5, W / 2 - 0.01],
    [zF, W / 2 - 0.035],
  ]);

  /* ---- side lines ---- */
  const topC = curve(top);
  const midBelt = (t.beltF + t.beltR) / 2;
  const bulgeY = t.sillY + (midBelt - t.sillY) * 0.5;
  const bulge = curve([
    [zR, bulgeY + 0.02],
    [t.axles[1], bulgeY + 0.01],
    [t.axles[0], bulgeY],
    [zF, bulgeY - 0.02],
  ]);
  // belt: along the hood edge in front of the A-pillar, rising to the rear of the DLO,
  // then along the deck / tailgate edge
  const belt: CAnchor[] = [];
  const [dR, dF] = t.dlo;
  belt.push([zF, t.hoodY - 0.07]);
  belt.push([zF - t.hoodSet * 0.6, t.hoodY - 0.015]);
  for (let i = 1; i < 4; i++) {
    const z = hz0 + ((dF + 0.06 - hz0) * i) / 4;
    belt.push([z, topC.at(z) - 0.004]);
  }
  belt.push([dF + 0.02, t.beltF]);
  belt.push([(dF + dR) / 2, (t.beltF + t.beltR) / 2]);
  belt.push([dR, t.beltR]);
  if (t.rear === 'notch') {
    belt.push([zR + t.tailSet + 0.08, t.deckY - 0.012]);
  } else {
    belt.push([zR + t.tailSet + 0.1, t.beltR + 0.006]);
  }
  belt.push([zR, t.tailY + 0.2]);
  const beltC = curve(belt);
  const shoulder = curve([
    [zR, t.beltR - 0.11],
    [dR, t.beltR - 0.09],
    [dF, t.beltF - 0.085],
    [zF - t.hoodSet - 0.25, t.hoodY - 0.09],
    [zF, t.hoodY - 0.14],
  ]);
  // DLO top / rail: C/D pillar, roof rail, A-pillar parallel to the windshield
  const railDrop = 0.065;
  const rail: CAnchor[] = [];
  rail.push([dR, t.beltR]);
  if (t.rear === 'notch') {
    // fastback C-pillar
    const c0 = t.dloRearTop;
    for (let i = 1; i <= 3; i++) {
      const f = i / 3;
      const z = dR + (c0 - dR) * f;
      rail.push([z, t.beltR + (topC.at(c0) - railDrop - t.beltR) * Math.pow(f, 0.75)]);
    }
  } else {
    rail.push([dR + (t.dloRearTop - dR) * 0.5, t.beltR + (topC.at(t.dloRearTop) - railDrop - t.beltR) * 0.6]);
    rail.push([t.dloRearTop, topC.at(t.dloRearTop) - railDrop]);
  }
  for (let i = 1; i <= 3; i++) {
    const z = t.dloRearTop + ((headZ - 0.06 - t.dloRearTop) * i) / 3;
    rail.push([z, topC.at(z) - railDrop]);
  }
  for (let i = 1; i < 4; i++) {
    const f = i / 4;
    const z = headZ - 0.06 + (dF - (headZ - 0.06)) * f;
    rail.push([z, topC.at(z) - railDrop - (0.045 - railDrop) * f]);
  }
  rail.push([dF, t.beltF - 0.01]);
  const railC = curve(rail);

  /* ---- insets / creases ---- */
  const beltIn = curve([
    [zR, 0.07],
    [dR, 0.075],
    [(dR + dF) / 2, 0.065],
    [dF, 0.07],
    [zF - t.hoodSet - 0.2, 0.1],
    [zF, 0.12],
  ]);
  const railIn = flat(t.tumble);
  const edgeIn = curve([
    [zR, 0.2],
    [bbZ, 0.22],
    [reZ, t.tumble + 0.05],
    [(reZ + headZ) / 2, t.tumble + 0.045],
    [headZ, t.tumble + 0.06],
    [cowlZ, 0.3],
    [zF - t.hoodSet, 0.36],
    [zF, 0.4],
  ]);
  const edgeDrop = curve([
    [zR, 0],
    [bbZ, 0.01],
    [reZ, 0.03],
    [(reZ + headZ) / 2, 0.04],
    [headZ, 0.035],
    [cowlZ, 0.006],
    [zF, 0],
  ]);
  const creaseBelt = curve([
    [zR, 0.4],
    [dR - 0.1, 0.5],
    [dR + 0.05, 1],
    [dF - 0.05, 1],
    [dF + 0.15, 0.55],
    [zF, 0.45],
  ]);
  const creaseEdge = curve([
    [zR, 0.25],
    [bbZ - 0.1, 0.3],
    [bbZ + 0.05, 0.85],
    [reZ - 0.05, 0.9],
    [headZ + 0.08, 0.9],
    [cowlZ - 0.05, 0.35],
    [cowlZ + 0.1, 0.35],
    [zF, 0.4],
  ]);
  const edgeBand = curve([
    [zR, 0.025],
    [bbZ - 0.05, 0.03],
    [bbZ + 0.04, 0.07],
    [reZ - 0.04, 0.07],
    [reZ + 0.04, 0.03],
    [headZ - 0.04, 0.03],
    [headZ + 0.04, 0.08],
    [cowlZ - 0.04, 0.08],
    [cowlZ + 0.04, 0.03],
    [zF, 0.03],
  ]);
  const backlight: [number, number] = t.rear === 'notch' ? [bbZ, reZ] : [Math.min(bbZ, reZ), Math.max(bbZ, reZ)];
  const shell: ShellSpec = {
    L,
    W,
    H,
    top: topC,
    bottom,
    sill,
    hw,
    bulge,
    shoulder,
    belt: beltC,
    rail: railC,
    shoulderIn: flat(0.006),
    beltIn,
    railIn,
    edgeIn,
    edgeDrop,
    creaseShoulder: flat(0.65),
    creaseBelt,
    creaseEdge,
    rockerIn: 0.045,
    front: { corner: t.plan.front[0], exp: t.plan.front[1] },
    rear: { corner: t.plan.rear[0], exp: t.plan.rear[1] },
    windshield: [headZ, cowlZ],
    backlight,
    dlo: [dR, dF],
    bPillar: [t.bPillar - 0.04, t.bPillar + 0.04],
    extraPillars: t.extraPillars,
    edgeBand,
    fritHeader: 0.08,
    fritCowl: 0.055,
    fritBackTop: 0.06,
    fritBackBase: 0.05,
    cladding: t.cladding !== undefined ? flat(t.cladding) : undefined,
    roofBlack: t.roofBlack,
    roofDitch: !t.roofBlack,
    arches: t.axles.map((z) => ({
      z,
      y: t.wheel.R + t.arch.dy,
      r: t.arch.r,
      exp: t.arch.exp,
      depth: 0.3,
      moulding: t.arch.moulding,
    })),
  };

  /* ---- dressing ---- */
  const gaps: GapLines = {
    side: [
      [[dF, t.beltF], [dF - 0.008, (t.beltF + t.sillY) / 2], [dF - 0.018, t.sillY + 0.08]],
      [[dF - 0.018, t.sillY + 0.08], [t.axles[1] + t.arch.r + 0.05, t.sillY + 0.08]],
      [[t.bPillar + 0.03, t.beltF + (t.beltR - t.beltF) * 0.45], [t.bPillar + 0.01, t.sillY + 0.08]],
      [
        [dR + 0.14, t.beltR],
        [dR + 0.12, t.wheel.R + t.arch.dy + t.arch.r + 0.06],
        ...arcPts(t.axles[1], t.wheel.R + t.arch.dy, t.arch.r + 0.06, 1.1, 0.1, 8),
      ],
      [[zF - t.hoodSet - 0.02, t.hoodY - 0.08], [t.axles[0] + t.arch.r + 0.12, t.wheel.R + t.arch.dy + t.arch.r * 0.6]],
      ...(t.rear === 'notch'
        ? [[[zR + t.tailSet + 0.12, t.deckY - 0.18], [t.axles[1] - t.arch.r - 0.08, t.wheel.R + t.arch.dy + t.arch.r * 0.7]] as Array<[number, number]>]
        : []),
    ],
    top: [
      [[cowlZ + 0.06, 0.32 * W], [zF - t.hoodSet + 0.02, 0.32 * W], [zF - t.hoodSet + 0.01, 0]],
      ...(t.rear === 'notch'
        ? [[[bbZ - 0.04, 0], [bbZ - 0.04, 0.33 * W], [zR + 0.1, 0.34 * W]] as Array<[number, number]>]
        : []),
    ],
    front: [],
    rear:
      t.rear === 'notch'
        ? [[[0, t.deckY - 0.17], [0.3, t.deckY - 0.17]]]
        : [
            [[0, t.deckY - 0.02], [0.4 * W, t.deckY - 0.02], [0.43 * W, bbY + 0.05]],
          ],
  };
  if (t.bedGap !== undefined) {
    gaps.side.push([[t.bedGap, t.deckY + 0.1], [t.bedGap, t.sillY + 0.06]]);
    gaps.top.push([[t.bedGap, 0], [t.bedGap, W / 2]]);
  }
  const d = t.dress;
  const dress: Dressing = {
    wheel: t.wheel,
    track: t.track,
    axles: t.axles,
    axisF: d.axisF ?? t.axles[0] - 0.05,
    axisR: d.axisR ?? t.axles[1] + 0.05,
    headlamp: d.headlamp,
    taillamp: d.taillamp,
    grille: d.grille,
    grillePattern: d.grillePattern,
    intakes: d.intakes ?? [],
    plateF: d.plateF ?? (t.noseY + t.faceLo) / 2,
    plateR: d.plateR ?? (t.rear === 'notch' ? t.deckY - 0.28 : t.tailY + 0.2),
    mirrorZ: d.mirrorZ ?? dF - 0.13,
    handles: d.handles ?? [t.bPillar + 0.55, t.bPillar - 0.4],
    handleY: d.handleY ?? t.beltF - 0.075,
    finZ: d.finZ === undefined ? reZ + 0.25 : d.finZ,
    rearLowerY: d.rearLowerY ?? t.tailY - 0.2,
    frontLowerY: d.frontLowerY ?? t.chinY + 0.08,
    cowl: cowlZ,
    seatRows: d.seatRows ?? [t.bPillar + 0.22, t.bPillar - 0.7],
    chmsl: d.chmsl === undefined ? { z: reZ - 0.01, y: reY, w: 0.4 } : d.chmsl,
    gaps: d.gaps ?? gaps,
    decals: d.decals,
    tonneau: d.tonneau,
    cabCut: d.cabCut,
    trackR: d.trackR,
    dualRear: d.dualRear,
  };
  void ease;
  return { name: t.name, shell, dress };
}
