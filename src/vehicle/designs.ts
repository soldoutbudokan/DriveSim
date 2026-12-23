/**
 * Body designs (metres, car-local: x left, y up, z forward, origin at the
 * body centre on the ground). Each passenger design is a ShellSpec for the
 * loft plus a dressing description (lamp outlines, grille, plates, wheels)
 * consumed by carFactory. Proportions follow real 2018-2025 vehicles that
 * dominate GTA traffic (Civic/Corolla, RAV4/CR-V, Sienna, F-150, Transit).
 */

import { curve, flat, type Curve } from './curve';
import type { ShellSpec } from './shell';
import type { Poly2 } from './clip';
import { arcPts, type GapLines } from './panelGaps';
import { makeDesign, headOutline, tailOutline, tailTall } from './template';

export interface WheelSpec {
  /** Tire outer radius, width, rim radius (m). */
  R: number;
  w: number;
  rim: number;
  spokes: number;
  style: 'split' | 'twin' | 'blade' | 'steel' | 'truck';
}

export interface LampDef {
  /** Outline in the end projection (u = arc metres from centreline, y), +x side. */
  outline: Poly2;
  /** Painter recipe for the lamp atlas. */
  kind: 'ledThin' | 'ledBlock' | 'tailWrap' | 'tailBar' | 'tailVan' | 'roundHead' | 'tailTruck';
}

export interface Dressing {
  wheel: WheelSpec;
  /** Wheel centre x (half track) and axle z positions. */
  track: number;
  axles: [number, number];
  /** Cylindrical end-projection axes (z) for front/rear features. */
  axisF: number;
  axisR: number;
  headlamp: LampDef;
  taillamp: LampDef;
  /** Optional centre tail bar (light bar across the trunk). */
  tailBar?: LampDef;
  /** Grille opening outline (+x half mirrored automatically, so give the full width with u ≥ 0 half). */
  grille: Poly2;
  grillePattern: 'grilleHex' | 'grilleMesh' | 'slats';
  /** Lower intake outline(s), +x side. */
  intakes: Poly2[];
  /** Front plate centre y, rear plate centre y (on the rear face). */
  plateF: number;
  plateR: number;
  /** Rear plate recess on the trunk/hatch (true) or on the bumper. */
  mirrorZ: number;
  /** Door handle z positions. */
  handles: number[];
  handleY: number;
  /** Shark-fin antenna z. */
  finZ: number | null;
  /** Rear diffuser / lower black band height on the rear face. */
  rearLowerY: number;
  frontLowerY: number;
  /** Interior layout reference: cowl z, seat rows. */
  cowl: number;
  seatRows: number[];
  /** CHMSL position on the trunk lip or roof. */
  chmsl: { z: number; y: number; w: number } | null;
  /** Shut lines painted into the paint's gap atlas. */
  gaps?: GapLines;
  /** Side lettering decals (conformed to both body sides, reading correctly on each). */
  decals?: DecalDef[];
  /** Pickup bed covered by a soft black tonneau [z rear, z front]. */
  tonneau?: [number, number];
  /** Cab-chassis: everything behind this z is dropped (a box body is mounted there). */
  cabCut?: number;
  /** Rear axle half track when it differs from the front (dual-rear-wheel trucks). */
  trackR?: number;
  /** Dual rear wheels (inner wheel mounted back to back with the outer one). */
  dualRear?: boolean;
}

export interface DecalDef {
  /** Side-view extent on the body. */
  z: [number, number];
  y: [number, number];
  /** v range of the livery decal texture holding the artwork. */
  v: [number, number];
}

export interface Design {
  name: string;
  shell: ShellSpec;
  dress: Dressing;
}

/* ------------------------------------------------------------------ */
/* Compact sedan — Civic/Corolla class (4.65 × 1.80 × 1.42)             */
/* ------------------------------------------------------------------ */

function sedanShell(): ShellSpec {
  const L = 4.65;
  const zF = L / 2;
  const zR = -L / 2;
  const top: Curve = curve([
    [zR, 0.56],
    [zR + 0.012, 0.66],
    [zR + 0.04, 0.73],
    [zR + 0.06, 0.82],
    [zR + 0.075, 0.97],
    [zR + 0.1, 1.012, 1],
    [zR + 0.3, 1.02],
    [-1.66, 1.03],
    [-1.25, 1.2],
    [-0.75, 1.372],
    [-0.3, 1.42],
    [0.05, 1.4],
    [0.22, 1.37, 1],
    [0.62, 1.17],
    [1.0, 0.985, 1],
    [1.45, 0.905],
    [1.95, 0.83],
    [2.14, 0.79],
    [2.24, 0.75],
    [2.29, 0.69],
    [2.315, 0.6],
    [zF, 0.5],
  ]);
  const bottom = curve([
    [zR, 0.56],
    [zR + 0.01, 0.42],
    [zR + 0.04, 0.33],
    [zR + 0.12, 0.26],
    [zR + 0.35, 0.2],
    [-1.6, 0.14],
    [1.7, 0.135],
    [2.1, 0.18],
    [2.24, 0.215],
    [2.3, 0.29],
    [2.318, 0.4],
    [zF, 0.5],
  ]);
  const sill = curve([
    [zR, 0.56],
    [zR + 0.04, 0.35],
    [zR + 0.25, 0.29],
    [-1.75, 0.24],
    [-1.55, 0.168],
    [1.6, 0.163],
    [1.85, 0.235],
    [2.2, 0.255],
    [2.3, 0.33],
    [zF, 0.5],
  ]);
  const hw = curve([
    [zR, 0.86],
    [-2.0, 0.888],
    [-1.3, 0.9],
    [1.3, 0.9],
    [2.0, 0.89],
    [zF, 0.865],
  ]);
  const bulge = curve([
    [zR, 0.6],
    [-1.4, 0.62],
    [0, 0.6],
    [1.4, 0.6],
    [zF, 0.58],
  ]);
  // shoulder crease: a straight, slightly rising line headlamp → tail lamp
  const shoulder = curve([
    [zR, 0.9],
    [-1.8, 0.905],
    [0, 0.885],
    [1.6, 0.85],
    [2.1, 0.8],
    [zF, 0.75],
  ]);
  const belt = curve([
    [zR, 0.99],
    [zR + 0.1, 0.995],
    [-1.6, 1.005],
    [-1.25, 1.02],
    [0, 0.995],
    [0.95, 0.975],
    [1.05, 0.965],
    [1.5, 0.9],
    [2.0, 0.83],
    [2.15, 0.8],
    [zF, 0.7],
  ]);
  // DLO top: A-pillar (parallel to and behind the windshield), roof rail, tapering C-pillar tail
  const rail = curve([
    [-1.3, 1.0],
    [-1.22, 1.04],
    [-0.98, 1.19],
    [-0.62, 1.315],
    [-0.3, 1.355],
    [0.1, 1.335],
    [0.5, 1.2],
    [0.95, 0.985],
    [1.0, 0.95],
  ]);
  return {
    L,
    W: 1.8,
    H: 1.42,
    top,
    bottom,
    sill,
    hw,
    bulge,
    shoulder,
    belt,
    rail,
    shoulderIn: flat(0.006),
    beltIn: curve([
      [zR, 0.05],
      [-1.6, 0.07],
      [-1.2, 0.07],
      [0, 0.062],
      [1.0, 0.065],
      [1.6, 0.1],
      [zF, 0.12],
    ]),
    railIn: curve([
      [-1.3, 0.2],
      [-0.9, 0.18],
      [0, 0.17],
      [0.6, 0.19],
      [1.0, 0.21],
    ]),
    edgeIn: curve([
      [zR, 0.2],
      [-1.7, 0.2],
      [-1.4, 0.25],
      [-0.8, 0.245],
      [0, 0.235],
      [0.5, 0.26],
      [1.0, 0.33],
      [1.6, 0.37],
      [zF, 0.4],
    ]),
    edgeDrop: curve([
      [zR, 0.0],
      [-1.7, 0.012],
      [-1.2, 0.03],
      [-0.6, 0.042],
      [0.2, 0.045],
      [0.9, 0.035],
      [1.2, 0.006],
      [2.0, -0.008],
      [zF, 0],
    ]),
    creaseShoulder: flat(0.7),
    creaseBelt: curve([
      [zR, 0.35],
      [-1.7, 0.5],
      [-1.3, 1],
      [1.0, 1],
      [1.2, 0.55],
      [zF, 0.45],
    ]),
    creaseEdge: curve([
      [zR, 0.2],
      [-1.75, 0.3],
      [-1.6, 0.85],
      [-0.75, 0.9],
      [-0.6, 0.35],
      [0.15, 0.35],
      [0.3, 0.95],
      [0.95, 0.95],
      [1.1, 0.5],
      [zF, 0.4],
    ]),
    rockerIn: 0.045,
    front: { corner: 0.42, exp: 2.4 },
    rear: { corner: 0.36, exp: 2.6 },
    windshield: [0.22, 1.0],
    backlight: [-1.64, -0.74],
    dlo: [-1.3, 0.99],
    bPillar: [-0.27, -0.19],
    extraPillars: [[-1.0, -0.975]],
    edgeBand: curve([
      [zR, 0.02],
      [-1.7, 0.03],
      [-1.6, 0.075],
      [-0.75, 0.075],
      [-0.7, 0.03],
      [0.2, 0.03],
      [0.25, 0.085],
      [1.0, 0.085],
      [1.05, 0.03],
      [zF, 0.03],
    ]),
    fritHeader: 0.075,
    fritCowl: 0.055,
    fritBackTop: 0.06,
    fritBackBase: 0.05,
    roofDitch: true,
    arches: [
      { z: 1.42, y: 0.332, r: 0.356, exp: 2.15, depth: 0.3 },
      { z: -1.315, y: 0.332, r: 0.356, exp: 2.15, depth: 0.3 },
    ],
  };
}

export const SEDAN: Design = {
  name: 'sedan',
  shell: sedanShell(),
  dress: {
    wheel: { R: 0.322, w: 0.225, rim: 0.229, spokes: 5, style: 'split' },
    track: 0.785,
    axles: [1.42, -1.315],
    axisF: 1.35,
    axisR: -1.4,
    headlamp: {
      kind: 'ledThin',
      outline: [
        [0.34, 0.655],
        [0.86, 0.69],
        [1.0, 0.76],
        [0.98, 0.79],
        [0.6, 0.775],
        [0.36, 0.735],
      ],
    },
    taillamp: {
      kind: 'tailWrap',
      outline: [
        [0.3, 0.86],
        [0.82, 0.85],
        [1.02, 0.88],
        [1.08, 0.94],
        [0.9, 0.975],
        [0.3, 0.97],
      ],
    },
    grille: [
      [0.0, 0.43],
      [0.5, 0.43],
      [0.6, 0.5],
      [0.56, 0.62],
      [0.4, 0.655],
      [0.0, 0.655],
    ],
    grillePattern: 'grilleHex',
    intakes: [
      [
        [0.62, 0.3],
        [0.86, 0.32],
        [0.9, 0.42],
        [0.66, 0.43],
      ],
    ],
    plateF: 0.38,
    plateR: 0.72,
    mirrorZ: 0.86,
    handles: [0.34, -0.62],
    handleY: 0.905,
    finZ: -0.62,
    rearLowerY: 0.34,
    frontLowerY: 0.26,
    cowl: 1.0,
    seatRows: [-0.05, -0.95],
    chmsl: { z: -2.235, y: 1.012, w: 0.5 },
    gaps: {
      side: [
        // front door leading edge, door bottoms, B-pillar cut
        [[0.99, 0.985], [0.985, 0.9], [0.975, 0.6], [0.965, 0.25]],
        [[0.965, 0.25], [-0.9, 0.25]],
        [[-0.19, 1.0], [-0.205, 0.6], [-0.225, 0.25]],
        // rear door rear edge running round the rear arch
        [[-0.99, 1.0], [-1.0, 0.8], ...arcPts(-1.315, 0.34, 0.43, 0.82, 0.2, 10)],
        // front bumper / fender seam (headlamp corner → arch), rear bumper seam
        [[2.06, 0.7], [1.92, 0.665], [1.76, 0.625]],
        [[-2.12, 0.835], [-1.95, 0.79], [-1.7, 0.66]],
      ],
      top: [
        // hood edges (along the fender tops, across the nose)
        [[1.06, 0.66], [1.6, 0.655], [2.0, 0.62], [2.12, 0.56], [2.13, 0.0]],
        // deck lid front and side edges
        [[-1.68, 0.0], [-1.68, 0.6], [-1.75, 0.63], [-2.2, 0.63]],
      ],
      front: [
        // hood leading edge above the grille
        [[0.0, 0.79], [0.3, 0.79], [0.5, 0.78]],
      ],
      rear: [
        // deck lid lower edge between the tail lamps
        [[0.0, 0.855], [0.29, 0.855]],
      ],
    },
  },
};

/* ------------------------------------------------------------------ */
/* Template designs (traffic)                                          */
/* ------------------------------------------------------------------ */

/** Corolla / Civic hatchback, Mazda3 Sport (4.38 × 1.80 × 1.45). */
export const HATCH: Design = makeDesign({
  name: 'hatch',
  L: 4.38,
  W: 1.8,
  H: 1.45,
  axles: [1.29, -1.35],
  wheel: { R: 0.316, w: 0.215, rim: 0.216, spokes: 5, style: 'twin' },
  track: 0.78,
  rideY: 0.135,
  sillY: 0.165,
  noseY: 0.5,
  faceLo: 0.3,
  chinY: 0.2,
  hoodY: 0.8,
  hoodSet: 0.2,
  cowl: [0.93, 0.99],
  header: [0.14, 1.4],
  roofPeak: -0.2,
  roofEnd: [-1.84, 1.33],
  rear: 'hatch',
  backBase: [-2.05, 1.0],
  deckY: 0.93,
  tailSet: 0.1,
  tailY: 0.55,
  beltF: 0.965,
  beltR: 1.04,
  dlo: [-1.58, 0.92],
  dloRearTop: -1.15,
  bPillar: -0.24,
  extraPillars: [[-1.2, -1.17]],
  tumble: 0.17,
  plan: { front: [0.4, 2.4], rear: [0.36, 2.5] },
  arch: { r: 0.35, dy: 0.012, exp: 2.15 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.33, 0.98, 0.64, 0.775) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.3, 0.98, 0.86, 0.97) },
    grille: [
      [0, 0.34],
      [0.46, 0.34],
      [0.58, 0.45],
      [0.54, 0.6],
      [0.36, 0.635],
      [0, 0.635],
    ],
    grillePattern: 'grilleHex',
    intakes: [
      [
        [0.6, 0.27],
        [0.84, 0.29],
        [0.88, 0.38],
        [0.64, 0.39],
      ],
    ],
    plateF: 0.4,
    plateR: 0.72,
    rearLowerY: 0.33,
    frontLowerY: 0.25,
  },
});

/** Kona / HR-V / Corolla Cross subcompact crossover (4.38 × 1.82 × 1.60). */
export const CROSSOVER: Design = makeDesign({
  name: 'crossover',
  L: 4.38,
  W: 1.82,
  H: 1.6,
  axles: [1.31, -1.33],
  wheel: { R: 0.345, w: 0.215, rim: 0.229, spokes: 5, style: 'split' },
  track: 0.79,
  rideY: 0.18,
  sillY: 0.235,
  noseY: 0.84,
  faceLo: 0.4,
  chinY: 0.27,
  hoodY: 0.95,
  hoodSet: 0.1,
  cowl: [0.86, 1.08],
  header: [0.08, 1.53],
  roofPeak: -0.45,
  roofEnd: [-1.98, 1.53],
  rear: 'box',
  backBase: [-2.1, 1.12],
  deckY: 1.06,
  tailSet: 0.075,
  tailY: 0.62,
  beltF: 1.07,
  beltR: 1.13,
  dlo: [-1.9, 0.84],
  dloRearTop: -1.8,
  bPillar: -0.32,
  extraPillars: [[-1.36, -1.32]],
  tumble: 0.14,
  plan: { front: [0.4, 3.0], rear: [0.32, 2.8] },
  arch: { r: 0.39, dy: 0.015, exp: 2.6, moulding: 0.065 },
  cladding: 0.42,
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.36, 0.96, 0.76, 0.88, 0.02) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.32, 0.98, 1.0, 1.1) },
    grille: [
      [0, 0.44],
      [0.5, 0.44],
      [0.6, 0.55],
      [0.56, 0.76],
      [0.34, 0.79],
      [0, 0.79],
    ],
    grillePattern: 'grilleMesh',
    intakes: [],
    plateF: 0.5,
    plateR: 0.82,
    rearLowerY: 0.42,
    frontLowerY: 0.36,
  },
});

/** RAV4 / CR-V compact SUV (4.60 × 1.86 × 1.69). */
export const SUV: Design = makeDesign({
  name: 'suv',
  L: 4.6,
  W: 1.86,
  H: 1.69,
  axles: [1.36, -1.33],
  wheel: { R: 0.362, w: 0.225, rim: 0.229, spokes: 5, style: 'twin' },
  track: 0.8,
  rideY: 0.2,
  sillY: 0.25,
  noseY: 0.9,
  faceLo: 0.42,
  chinY: 0.3,
  hoodY: 1.01,
  hoodSet: 0.1,
  cowl: [0.86, 1.13],
  header: [0.1, 1.62],
  roofPeak: -0.5,
  roofEnd: [-2.12, 1.63],
  rear: 'box',
  backBase: [-2.23, 1.17],
  deckY: 1.1,
  tailSet: 0.075,
  tailY: 0.66,
  beltF: 1.11,
  beltR: 1.17,
  dlo: [-2.02, 0.84],
  dloRearTop: -1.93,
  bPillar: -0.32,
  extraPillars: [[-1.42, -1.38]],
  tumble: 0.13,
  plan: { front: [0.42, 3.2], rear: [0.34, 3.0] },
  arch: { r: 0.405, dy: 0.015, exp: 2.8, moulding: 0.075 },
  cladding: 0.44,
  roofRails: true,
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.4, 1.0, 0.8, 0.93, 0.02) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.34, 1.0, 1.05, 1.16) },
    grille: [
      [0, 0.46],
      [0.55, 0.46],
      [0.66, 0.58],
      [0.6, 0.82],
      [0.38, 0.84],
      [0, 0.84],
    ],
    grillePattern: 'grilleHex',
    intakes: [],
    plateF: 0.53,
    plateR: 0.86,
    rearLowerY: 0.44,
    frontLowerY: 0.38,
  },
});

/** Sienna / Pacifica minivan (5.18 × 2.00 × 1.76), sliding rear doors. */
export const MINIVAN: Design = makeDesign({
  name: 'minivan',
  L: 5.18,
  W: 2.0,
  H: 1.76,
  axles: [1.64, -1.42],
  wheel: { R: 0.36, w: 0.235, rim: 0.229, spokes: 5, style: 'blade' },
  track: 0.86,
  rideY: 0.15,
  sillY: 0.2,
  noseY: 0.66,
  faceLo: 0.36,
  chinY: 0.22,
  hoodY: 0.96,
  hoodSet: 0.22,
  cowl: [1.32, 1.04],
  header: [0.42, 1.68],
  roofPeak: -0.3,
  roofEnd: [-2.42, 1.7],
  rear: 'box',
  backBase: [-2.53, 1.15],
  deckY: 1.06,
  tailSet: 0.07,
  tailY: 0.62,
  beltF: 1.04,
  beltR: 1.12,
  dlo: [-2.36, 1.3],
  dloRearTop: -2.26,
  bPillar: 0.12,
  extraPillars: [
    [1.04, 1.08],
    [-0.98, -0.9],
  ],
  tumble: 0.15,
  plan: { front: [0.5, 2.3], rear: [0.3, 2.8] },
  arch: { r: 0.39, dy: 0.012, exp: 2.3 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.42, 1.06, 0.78, 0.93, 0.03) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.36, 1.06, 1.0, 1.12) },
    grille: [
      [0, 0.38],
      [0.56, 0.38],
      [0.66, 0.5],
      [0.6, 0.74],
      [0.4, 0.77],
      [0, 0.77],
    ],
    grillePattern: 'grilleMesh',
    intakes: [],
    plateF: 0.47,
    plateR: 0.82,
    handles: [0.62, -0.32],
    rearLowerY: 0.4,
    frontLowerY: 0.3,
    seatRows: [0.35, -0.55, -1.45],
  },
});

/** Beck Taxi: Camry hybrid (4.88 × 1.84 × 1.445). */
export const TAXI: Design = makeDesign({
  name: 'taxi',
  L: 4.88,
  W: 1.84,
  H: 1.445,
  axles: [1.46, -1.365],
  wheel: { R: 0.33, w: 0.215, rim: 0.216, spokes: 5, style: 'twin' },
  track: 0.8,
  rideY: 0.14,
  sillY: 0.17,
  noseY: 0.52,
  faceLo: 0.3,
  chinY: 0.2,
  hoodY: 0.8,
  hoodSet: 0.2,
  cowl: [1.02, 1.0],
  header: [0.2, 1.39],
  roofPeak: -0.3,
  roofEnd: [-0.86, 1.38],
  rear: 'notch',
  backBase: [-1.72, 1.04],
  deckY: 1.03,
  tailSet: 0.11,
  tailY: 0.56,
  beltF: 0.985,
  beltR: 1.03,
  dlo: [-1.42, 1.0],
  dloRearTop: -0.86,
  bPillar: -0.25,
  extraPillars: [[-1.07, -1.04]],
  tumble: 0.18,
  plan: { front: [0.42, 2.4], rear: [0.38, 2.6] },
  arch: { r: 0.365, dy: 0.012, exp: 2.15 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.36, 1.02, 0.66, 0.79) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.32, 1.06, 0.86, 0.97) },
    grille: [
      [0, 0.36],
      [0.52, 0.36],
      [0.64, 0.46],
      [0.58, 0.6],
      [0.4, 0.64],
      [0, 0.64],
    ],
    grillePattern: 'grilleMesh',
    intakes: [],
    plateF: 0.4,
    plateR: 0.72,
    decals: [
      { z: [-0.12, 0.9], y: [0.6, 0.84], v: [0.5, 0.0] },
      { z: [-1.0, -0.36], y: [0.58, 0.86], v: [1.0, 0.5] },
    ],
    rearLowerY: 0.34,
    frontLowerY: 0.26,
  },
});

/** Toronto Police: Ford Police Interceptor Utility (5.05 × 2.00 × 1.78). */
export const POLICE: Design = makeDesign({
  name: 'police',
  L: 5.05,
  W: 2.0,
  H: 1.78,
  axles: [1.575, -1.45],
  wheel: { R: 0.37, w: 0.255, rim: 0.229, spokes: 0, style: 'steel' },
  track: 0.86,
  rideY: 0.2,
  sillY: 0.27,
  noseY: 0.94,
  faceLo: 0.44,
  chinY: 0.32,
  hoodY: 1.05,
  hoodSet: 0.1,
  cowl: [0.98, 1.17],
  header: [0.05, 1.7],
  roofPeak: -0.6,
  roofEnd: [-2.3, 1.72],
  rear: 'box',
  backBase: [-2.42, 1.22],
  deckY: 1.15,
  tailSet: 0.085,
  tailY: 0.7,
  beltF: 1.15,
  beltR: 1.21,
  dlo: [-2.22, 0.96],
  dloRearTop: -2.12,
  bPillar: -0.36,
  extraPillars: [[-1.54, -1.5]],
  tumble: 0.14,
  plan: { front: [0.42, 3.4], rear: [0.36, 3.0] },
  arch: { r: 0.415, dy: 0.015, exp: 2.6 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.42, 1.06, 0.84, 0.98, 0.02) },
    taillamp: { kind: 'tailWrap', outline: tailOutline(0.36, 1.06, 1.08, 1.2) },
    grille: [
      [0, 0.5],
      [0.58, 0.5],
      [0.68, 0.62],
      [0.62, 0.86],
      [0.4, 0.88],
      [0, 0.88],
    ],
    grillePattern: 'slats',
    intakes: [],
    plateF: 0.56,
    plateR: 0.9,
    decals: [{ z: [-0.92, 0.86], y: [0.62, 1.08], v: [0.88, 0.06] }],
    rearLowerY: 0.46,
    frontLowerY: 0.4,
  },
});

/** F-150 SuperCrew, 5.5 ft box with a soft tonneau cover (5.89 × 2.03 × 1.96). */
export const PICKUP: Design = makeDesign({
  name: 'pickup',
  L: 5.89,
  W: 2.03,
  H: 1.96,
  axles: [2.0, -1.68],
  wheel: { R: 0.405, w: 0.265, rim: 0.229, spokes: 6, style: 'truck' },
  track: 0.86,
  rideY: 0.24,
  sillY: 0.37,
  noseY: 1.16,
  faceLo: 0.55,
  chinY: 0.4,
  hoodY: 1.27,
  hoodSet: 0.09,
  cowl: [0.98, 1.42],
  header: [0.26, 1.88],
  roofPeak: -0.2,
  roofEnd: [-0.56, 1.89],
  rear: 'notch',
  backBase: [-0.64, 1.43],
  deckY: 1.38,
  tailSet: 0.05,
  tailY: 0.72,
  beltF: 1.37,
  beltR: 1.41,
  dlo: [-0.6, 0.96],
  dloRearTop: -0.52,
  bPillar: 0.02,
  bedGap: -0.68,
  tumble: 0.1,
  plan: { front: [0.22, 4.0], rear: [0.12, 4] },
  arch: { r: 0.47, dy: 0.02, exp: 3.2, moulding: 0.05 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.52, 1.0, 1.02, 1.18, 0.0) },
    taillamp: { kind: 'tailWrap', outline: tailTall(0.86, 0.99, 0.95, 1.34) },
    grille: [
      [0, 0.82],
      [0.52, 0.82],
      [0.52, 1.24],
      [0, 1.24],
    ],
    grillePattern: 'slats',
    intakes: [],
    plateF: 0.62,
    plateR: 0.9,
    mirrorZ: 0.8,
    handles: [0.5, -0.32],
    finZ: -0.4,
    chmsl: { z: -0.6, y: 1.9, w: 0.3 },
    tonneau: [-2.89, -0.72],
    rearLowerY: 0.8,
    frontLowerY: 0.72,
    seatRows: [0.25, -0.35],
  },
});

/** Transit / ProMaster high-roof delivery van (5.98 × 2.05 × 2.70). */
export const VAN: Design = makeDesign({
  name: 'van',
  L: 5.98,
  W: 2.05,
  H: 2.7,
  axles: [2.04, -1.72],
  wheel: { R: 0.36, w: 0.235, rim: 0.203, spokes: 0, style: 'steel' },
  track: 0.86,
  rideY: 0.2,
  sillY: 0.3,
  noseY: 0.8,
  faceLo: 0.45,
  chinY: 0.32,
  hoodY: 1.13,
  hoodSet: 0.22,
  cowl: [1.42, 1.32],
  header: [0.78, 2.03],
  roofPeak: -0.6,
  roofEnd: [-2.94, 2.64],
  rear: 'box',
  backBase: [-2.965, 1.78],
  deckY: 0.78,
  tailSet: 0.03,
  tailY: 0.56,
  beltF: 1.3,
  beltR: 1.32,
  dlo: [0.36, 1.4],
  dloRearTop: 0.46,
  bPillar: 0.38,
  tumble: 0.08,
  plan: { front: [0.45, 2.4], rear: [0.08, 4] },
  arch: { r: 0.42, dy: 0.03, exp: 2.4 },
  dress: {
    headlamp: { kind: 'ledThin', outline: headOutline(0.5, 1.02, 0.92, 1.1, 0.0) },
    taillamp: { kind: 'tailWrap', outline: tailTall(0.9, 1.01, 0.72, 1.24) },
    grille: [
      [0, 0.68],
      [0.5, 0.68],
      [0.56, 0.78],
      [0.5, 0.9],
      [0, 0.9],
    ],
    grillePattern: 'slats',
    intakes: [],
    plateF: 0.5,
    plateR: 0.62,
    mirrorZ: 1.22,
    handles: [0.85, -0.2],
    finZ: null,
    chmsl: { z: -2.95, y: 2.62, w: 0.3 },
    rearLowerY: 0.74,
    frontLowerY: 0.62,
    seatRows: [0.75],
  },
});

/**
 * Cab of a cutaway chassis (Ford E-450 / Chevrolet Express 4500 class) —
 * the platform of Toronto's Type III ambulances and of white cube vans.
 * The shell is a low-roof van cut off behind the cab doors (`cabCut`);
 * heavy.ts mounts the patient module / cargo box behind it. Dual rear
 * wheels on a wider rear track.
 */
export const CUTAWAY: Design = makeDesign({
  name: 'cutaway',
  L: 6.6,
  W: 2.03,
  H: 2.16,
  axles: [2.32, -1.72],
  wheel: { R: 0.37, w: 0.225, rim: 0.203, spokes: 8, style: 'truck' },
  track: 0.86,
  rideY: 0.26,
  sillY: 0.38,
  noseY: 0.98,
  faceLo: 0.5,
  chinY: 0.36,
  hoodY: 1.2,
  hoodSet: 0.16,
  cowl: [1.98, 1.36],
  header: [1.3, 1.98],
  roofPeak: 0.8,
  roofEnd: [-3.2, 2.1],
  rear: 'box',
  backBase: [-3.25, 1.6],
  deckY: 0.8,
  tailSet: 0.03,
  tailY: 0.6,
  beltF: 1.4,
  beltR: 1.42,
  dlo: [0.42, 1.92],
  dloRearTop: 0.5,
  bPillar: 0.46,
  tumble: 0.08,
  plan: { front: [0.4, 2.6], rear: [0.08, 4] },
  arch: { r: 0.45, dy: 0.04, exp: 2.6 },
  dress: {
    headlamp: { kind: 'ledBlock', outline: headOutline(0.5, 0.98, 0.98, 1.16, 0.0) },
    taillamp: { kind: 'tailVan', outline: tailTall(0.9, 1.0, 0.72, 1.2) },
    grille: [
      [0, 0.66],
      [0.5, 0.66],
      [0.56, 0.74],
      [0.5, 1.12],
      [0, 1.12],
    ],
    grillePattern: 'slats',
    intakes: [],
    plateF: 0.56,
    plateR: 0.62,
    mirrorZ: 1.82,
    handles: [1.05],
    finZ: null,
    chmsl: null,
    rearLowerY: 0.74,
    frontLowerY: 0.62,
    seatRows: [0.95],
    cabCut: 0.3,
    trackR: 0.97,
    dualRear: true,
  },
});
