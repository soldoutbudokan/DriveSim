/**
 * Toronto street-tree species: crown form, branching habit, bark, leaf
 * sprays and early-October colour, plus the per-context species mix and
 * size distributions taken from the City's street-tree inventory
 * (Norway maple dominant on residential streets, honey locust and linden
 * in downtown sidewalk pits, a few purple 'Crimson King' and turning
 * Freeman maples as local accents, giant multi-leader silver maples on old
 * Annex-style streets, blue spruce only in front yards).
 *
 * All colours are sRGB hex (converted to linear by THREE.Color).
 */

export type SpeciesId =
  | 'honeyLocust'
  | 'norwayMaple'
  | 'crimsonKing'
  | 'silverMaple'
  | 'linden'
  | 'freemanMaple'
  | 'ginkgo'
  | 'redOak'
  | 'blueSpruce';

export const SPECIES_IDS: SpeciesId[] = ['honeyLocust', 'norwayMaple', 'crimsonKing', 'silverMaple', 'linden', 'freemanMaple', 'ginkgo', 'redOak', 'blueSpruce'];

/** Where a tree stands; drives species mix, size and health. */
export type TreeContext = 'downtown' | 'residential' | 'park' | 'backyard';

export type BarkKind = 'plates' | 'interlace' | 'shaggy' | 'furrow' | 'scaly';

/** Leaf-spray atlas cells (see leafAtlas.ts). */
export const Cell = {
  Norway0: 0,
  Norway1: 1,
  Locust0: 2,
  Locust1: 3,
  Silver0: 4,
  Silver1: 5,
  Linden0: 6,
  Linden1: 7,
  Freeman0: 8,
  Freeman1: 9,
  Ginkgo0: 10,
  Oak0: 11,
  Spruce0: 12,
  Spruce1: 13,
  Cedar0: 14,
  Shrub0: 15,
} as const;

export interface LeafPalette {
  /** Two ends of the per-leaf green variation. */
  a: number;
  b: number;
  /** Leaf underside (shown where the spray texture flags a flipped leaf). */
  under: number;
  /** How strongly flagged undersides show (silver maple ≈ 1). */
  underAmt: number;
  /** Turning colours (per-leaf mix). */
  autumnA: number;
  autumnB: number;
  /** Twig / petiole colour inside the spray texture. */
  twig: number;
  /** Translucent (back-lit) tint multiplier. */
  transmit: number;
  /** Strength of the back-lit glow. */
  translucency: number;
  /** Surface roughness (glossy Norway maple ≈ 0.55, matte linden ≈ 0.8). */
  roughness: number;
}

export interface SpeciesDef {
  id: SpeciesId;
  /** decurrent: trunk forks into leaders; excurrent: central leader to the top; conifer: whorled tiers. */
  form: 'decurrent' | 'excurrent' | 'conifer';
  /** Crown diameter / tree height. */
  crownWidth: number;
  /** Lowest foliage as a fraction of height [min, max]. */
  crownBase: [number, number];
  /** Decurrent: fork height as a fraction of height. */
  forkFrac: [number, number];
  /** Radius fraction (0..1) of the crown envelope at t = 0 (crown base) … 1 (top). */
  envelope: (t: number) => number;
  /** Irregular lobes on the envelope (± fraction). */
  lumpiness: number;
  /** Decurrent: co-dominant leaders at the fork. */
  leaders: [number, number];
  /** Leader tilt from vertical (rad). */
  leaderTilt: [number, number];
  /** Scaffold limbs per metre of leader / trunk. */
  limbDensity: number;
  /** Scaffold limb angle (rad) at the crown bottom / top: from vertical (decurrent) or from the leader (excurrent). */
  limbAngle: [number, number];
  /** Sub-branches per metre of limb. */
  branchDensity: number;
  branchAngle: [number, number];
  /** Leaf-bearing twigs per metre of branch. */
  twigDensity: number;
  twigAngle: [number, number];
  /** Twig length (m). */
  twigLen: [number, number];
  /** Opposite (maples) or alternate (locust, linden, oak) branching. */
  opposite: boolean;
  /** Downward bend per metre on long limbs (droop). */
  gravity: number;
  /** Upward tendency per metre. */
  photo: number;
  /** Alternating sideways kink per node (honey locust zig-zag). */
  zigzag: number;
  /** Random curvature. */
  wander: number;
  /** Trunk diameter at 1.3 m per metre of tree height. */
  dbhPerM: number;
  /** Root-flare strength. */
  flare: number;
  bark: BarkKind;
  barkColor: number;
  /** Leaf spray cells used by this species. */
  cells: number[];
  /** Leaf card edge length (m) for a mid-size tree. */
  cardSize: number;
  /** Cards per metre of twig. */
  cardsPerM: number;
  /** Base foliage density 0..1 (fraction of cards shown). */
  density: number;
  /** Effective leaf layers over the crown shell (leaf-area budget; dense Norway maple ≈ 2.5, lacy honey locust ≈ 1.2). */
  layers: number;
  /** Measured alpha coverage of this species' spray cells (leafAtlas), for the leaf budget. */
  cover: number;
  /** Draw the leaf-bearing twigs as geometry (open crowns where they show). */
  showTwigs: boolean;
  /** Depth of the foliage shell under the crown surface (m, for a 12 m tree). */
  shellDepth: number;
  /** Foliage clumping: [strength 0..1, clump size m for a 12 m tree]. */
  clump: [number, number];
  palette: LeafPalette;
  /** Leaf flutter amount (silver maple shimmers). */
  flutter: number;
  /** Early-October turning amount for a typical tree [min, max]; some species have outliers. */
  autumn: [number, number];
  /** Probability of an outlier tree that has turned early, and its range. */
  autumnOutlier: [number, [number, number]];
}

/* ------------------------------------------------------------------ */
/* envelope shapes                                                      */
/* ------------------------------------------------------------------ */

/** Rounded profile widest at `w` (0..1), with superellipse exponents for the lower and upper halves. */
function rounded(t: number, w: number, pLow: number, pHigh: number, base: number): number {
  if (t < w) {
    const u = 1 - t / w;
    return Math.max(base, Math.pow(Math.max(0, 1 - Math.pow(u, pLow)), 1 / pLow));
  }
  const u = (t - w) / (1 - w);
  return Math.pow(Math.max(0, 1 - Math.pow(u, pHigh)), 1 / pHigh);
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/* ------------------------------------------------------------------ */
/* species table                                                        */
/* ------------------------------------------------------------------ */

export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  honeyLocust: {
    id: 'honeyLocust',
    form: 'decurrent',
    crownWidth: 0.78,
    crownBase: [0.39, 0.47],
    forkFrac: [0.22, 0.3],
    // open vase / umbrella: narrow at the fork, flat-topped
    envelope: (t) => (t < 0.68 ? 0.38 + 0.62 * Math.pow(t / 0.68, 0.75) : Math.sqrt(clamp01(1 - Math.pow((t - 0.68) / 0.32, 2)))),
    lumpiness: 0.28,
    leaders: [3, 4],
    leaderTilt: [0.3, 0.62],
    limbDensity: 0.9,
    limbAngle: [1.4, 0.9],
    branchDensity: 1.05,
    branchAngle: [0.7, 1.15],
    twigDensity: 3.24,
    twigAngle: [0.6, 1.1],
    twigLen: [0.35, 0.65],
    opposite: false,
    gravity: 0.05,
    photo: 0.02,
    zigzag: 0.32,
    wander: 0.12,
    dbhPerM: 0.024,
    flare: 0.35,
    bark: 'plates',
    barkColor: 0x5f5850,
    cells: [Cell.Locust0, Cell.Locust1],
    cardSize: 0.75,
    cardsPerM: 3.2,
    density: 0.78,
    layers: 1.7,
    cover: 0.19,
    showTwigs: true,
    shellDepth: 2.6,
    clump: [0.75, 2.2],
    palette: {
      a: 0x4e6630,
      b: 0x64793a,
      under: 0x7a8a58,
      underAmt: 0.35,
      autumnA: 0xd8b02e,
      autumnB: 0xe2c23a,
      twig: 0x4a4038,
      transmit: 0xb0bc66,
      translucency: 0.75,
      roughness: 0.72,
    },
    flutter: 1.2,
    autumn: [0.12, 0.38],
    autumnOutlier: [0.15, [0.5, 0.75]],
  },
  norwayMaple: {
    id: 'norwayMaple',
    form: 'decurrent',
    crownWidth: 0.86,
    crownBase: [0.29, 0.37],
    forkFrac: [0.2, 0.28],
    envelope: (t) => rounded(t, 0.4, 2.2, 2.0, 0.3),
    lumpiness: 0.24,
    leaders: [2, 4],
    leaderTilt: [0.3, 0.6],
    limbDensity: 1.0,
    limbAngle: [1.32, 0.55],
    branchDensity: 1.24,
    branchAngle: [0.6, 1.0],
    twigDensity: 4.05,
    twigAngle: [0.5, 1.0],
    twigLen: [0.4, 0.7],
    opposite: true,
    gravity: 0.07,
    photo: 0.03,
    zigzag: 0,
    wander: 0.1,
    dbhPerM: 0.03,
    flare: 0.4,
    bark: 'interlace',
    barkColor: 0x6a645c,
    cells: [Cell.Norway0, Cell.Norway1],
    cardSize: 0.95,
    cardsPerM: 3.0,
    density: 0.95,
    layers: 2.3,
    cover: 0.36,
    showTwigs: false,
    shellDepth: 2.4,
    clump: [0.4, 2.6],
    palette: {
      a: 0x36552a,
      b: 0x4a6a32,
      under: 0x5e7a44,
      underAmt: 0.5,
      autumnA: 0x9aa23a,
      autumnB: 0xc8ae3e,
      twig: 0x4a4438,
      transmit: 0xb0d060,
      translucency: 0.45,
      roughness: 0.55,
    },
    flutter: 0.7,
    autumn: [0.0, 0.1],
    autumnOutlier: [0.12, [0.18, 0.35]],
  },
  crimsonKing: {
    id: 'crimsonKing',
    form: 'decurrent',
    crownWidth: 0.85,
    crownBase: [0.29, 0.37],
    forkFrac: [0.2, 0.28],
    envelope: (t) => rounded(t, 0.42, 2.0, 2.2, 0.35),
    lumpiness: 0.15,
    leaders: [2, 4],
    leaderTilt: [0.3, 0.6],
    limbDensity: 1.0,
    limbAngle: [1.32, 0.55],
    branchDensity: 1.24,
    branchAngle: [0.6, 1.0],
    twigDensity: 4.05,
    twigAngle: [0.5, 1.0],
    twigLen: [0.4, 0.7],
    opposite: true,
    gravity: 0.07,
    photo: 0.03,
    zigzag: 0,
    wander: 0.1,
    dbhPerM: 0.03,
    flare: 0.4,
    bark: 'interlace',
    barkColor: 0x625b55,
    cells: [Cell.Norway0, Cell.Norway1],
    cardSize: 0.95,
    cardsPerM: 3.0,
    density: 0.93,
    layers: 2.2,
    cover: 0.36,
    showTwigs: false,
    shellDepth: 2.3,
    clump: [0.4, 2.6],
    palette: {
      a: 0x35201f,
      b: 0x452a2b,
      under: 0x4a2a2c,
      underAmt: 0.3,
      autumnA: 0x5e3a2a,
      autumnB: 0x6a4030,
      twig: 0x3e3430,
      transmit: 0xe05060,
      translucency: 0.5,
      roughness: 0.62,
    },
    flutter: 0.7,
    autumn: [0.0, 0.08],
    autumnOutlier: [0.05, [0.15, 0.3]],
  },
  silverMaple: {
    id: 'silverMaple',
    form: 'decurrent',
    crownWidth: 0.74,
    crownBase: [0.33, 0.41],
    forkFrac: [0.1, 0.17],
    // tall vase, wide high up, rounded top
    envelope: (t) => rounded(t, 0.66, 1.6, 2.0, 0.3),
    lumpiness: 0.24,
    leaders: [2, 4],
    leaderTilt: [0.22, 0.45],
    limbDensity: 0.55,
    limbAngle: [1.15, 0.38],
    branchDensity: 0.93,
    branchAngle: [0.6, 1.05],
    twigDensity: 3.51,
    twigAngle: [0.6, 1.2],
    twigLen: [0.45, 0.85],
    opposite: true,
    gravity: 0.11,
    photo: 0.035,
    zigzag: 0,
    wander: 0.14,
    dbhPerM: 0.036,
    flare: 0.55,
    bark: 'shaggy',
    barkColor: 0x8e8b84,
    cells: [Cell.Silver0, Cell.Silver1],
    cardSize: 1.05,
    cardsPerM: 2.6,
    density: 0.82,
    layers: 1.6,
    cover: 0.21,
    showTwigs: false,
    shellDepth: 2.3,
    clump: [0.8, 3.0],
    palette: {
      a: 0x4e6a34,
      b: 0x627e40,
      under: 0xb8c2b2,
      underAmt: 1.0,
      autumnA: 0xb8a64e,
      autumnB: 0xc9b85a,
      twig: 0x6e6658,
      transmit: 0xc0e070,
      translucency: 0.55,
      roughness: 0.7,
    },
    flutter: 1.6,
    autumn: [0.04, 0.2],
    autumnOutlier: [0.1, [0.3, 0.5]],
  },
  linden: {
    id: 'linden',
    form: 'excurrent',
    crownWidth: 0.6,
    crownBase: [0.33, 0.41],
    forkFrac: [0, 0],
    // dense neat pyramid-oval with a central leader
    envelope: (t) => (t < 0.28 ? 0.72 + 0.28 * Math.sqrt(t / 0.28) : Math.pow(clamp01(1 - Math.pow((t - 0.28) / 0.72, 1.7)), 0.62)),
    lumpiness: 0.09,
    leaders: [1, 1],
    leaderTilt: [0, 0.05],
    limbDensity: 2.6,
    limbAngle: [1.15, 0.6],
    branchDensity: 1.49,
    branchAngle: [0.6, 1.0],
    twigDensity: 4.32,
    twigAngle: [0.5, 0.95],
    twigLen: [0.3, 0.55],
    opposite: false,
    gravity: 0.06,
    photo: 0.02,
    zigzag: 0.06,
    wander: 0.08,
    dbhPerM: 0.028,
    flare: 0.35,
    bark: 'furrow',
    barkColor: 0x6e675e,
    cells: [Cell.Linden0, Cell.Linden1],
    cardSize: 0.72,
    cardsPerM: 3.6,
    density: 0.97,
    layers: 2.4,
    cover: 0.27,
    showTwigs: false,
    shellDepth: 2.0,
    clump: [0.3, 2.2],
    palette: {
      a: 0x34522a,
      b: 0x456630,
      under: 0x5a7440,
      underAmt: 0.45,
      autumnA: 0xa8a048,
      autumnB: 0xbfa94a,
      twig: 0x5a4a3a,
      transmit: 0xb8d868,
      translucency: 0.5,
      roughness: 0.78,
    },
    flutter: 0.8,
    autumn: [0.0, 0.12],
    autumnOutlier: [0.1, [0.2, 0.4]],
  },
  freemanMaple: {
    id: 'freemanMaple',
    form: 'decurrent',
    crownWidth: 0.62,
    crownBase: [0.31, 0.39],
    forkFrac: [0.2, 0.28],
    // upright oval
    envelope: (t) => rounded(t, 0.48, 1.9, 2.1, 0.4),
    lumpiness: 0.14,
    leaders: [2, 3],
    leaderTilt: [0.18, 0.38],
    limbDensity: 1.1,
    limbAngle: [1.1, 0.4],
    branchDensity: 1.24,
    branchAngle: [0.55, 0.9],
    twigDensity: 4.05,
    twigAngle: [0.5, 0.9],
    twigLen: [0.35, 0.6],
    opposite: true,
    gravity: 0.05,
    photo: 0.05,
    zigzag: 0,
    wander: 0.1,
    dbhPerM: 0.026,
    flare: 0.35,
    bark: 'interlace',
    barkColor: 0x7a766e,
    cells: [Cell.Freeman0, Cell.Freeman1],
    cardSize: 0.85,
    cardsPerM: 3.0,
    density: 0.9,
    layers: 1.9,
    cover: 0.26,
    showTwigs: false,
    shellDepth: 2.0,
    clump: [0.5, 2.4],
    palette: {
      a: 0x3e5e2c,
      b: 0x52703a,
      under: 0x7a8a6a,
      underAmt: 0.6,
      autumnA: 0xc8401e,
      autumnB: 0xe07a2a,
      twig: 0x6a3a2a,
      transmit: 0xf08040,
      translucency: 0.55,
      roughness: 0.7,
    },
    flutter: 1.0,
    autumn: [0.0, 0.15],
    autumnOutlier: [0.3, [0.45, 0.95]],
  },
  ginkgo: {
    id: 'ginkgo',
    form: 'excurrent',
    crownWidth: 0.42,
    crownBase: [0.35, 0.43],
    forkFrac: [0, 0],
    // narrow, gawky young ginkgo: a few stiff near-horizontal limbs
    envelope: (t) => (t < 0.35 ? 0.65 + 0.35 * (t / 0.35) : Math.pow(clamp01(1 - Math.pow((t - 0.35) / 0.65, 2.2)), 0.55)),
    lumpiness: 0.32,
    leaders: [1, 1],
    leaderTilt: [0, 0.06],
    limbDensity: 1.3,
    limbAngle: [1.25, 0.8],
    branchDensity: 0.87,
    branchAngle: [0.6, 1.1],
    twigDensity: 4.59,
    twigAngle: [0.7, 1.3],
    twigLen: [0.15, 0.3],
    opposite: false,
    gravity: 0.0,
    photo: 0.04,
    zigzag: 0.05,
    wander: 0.06,
    dbhPerM: 0.024,
    flare: 0.3,
    bark: 'furrow',
    barkColor: 0x7e766c,
    cells: [Cell.Ginkgo0],
    cardSize: 0.55,
    cardsPerM: 4.4,
    density: 0.85,
    layers: 1.3,
    cover: 0.21,
    showTwigs: true,
    shellDepth: 1.4,
    clump: [0.85, 1.8],
    palette: {
      a: 0x4c662f,
      b: 0x5a7236,
      under: 0x7e9a50,
      underAmt: 0.3,
      autumnA: 0xb8b038,
      autumnB: 0xe8c020,
      twig: 0x6a6052,
      transmit: 0xb4c468,
      translucency: 0.6,
      roughness: 0.75,
    },
    flutter: 0.9,
    autumn: [0.0, 0.06],
    autumnOutlier: [0.08, [0.15, 0.3]],
  },
  redOak: {
    id: 'redOak',
    form: 'decurrent',
    crownWidth: 1.0,
    crownBase: [0.29, 0.37],
    forkFrac: [0.22, 0.32],
    envelope: (t) => rounded(t, 0.45, 1.6, 1.6, 0.35),
    lumpiness: 0.3,
    leaders: [2, 4],
    leaderTilt: [0.45, 0.85],
    limbDensity: 0.7,
    limbAngle: [1.42, 0.75],
    branchDensity: 0.99,
    branchAngle: [0.7, 1.15],
    twigDensity: 3.51,
    twigAngle: [0.6, 1.1],
    twigLen: [0.35, 0.7],
    opposite: false,
    gravity: 0.06,
    photo: 0.01,
    zigzag: 0.14,
    wander: 0.2,
    dbhPerM: 0.034,
    flare: 0.45,
    bark: 'furrow',
    barkColor: 0x55524d,
    cells: [Cell.Oak0],
    cardSize: 1.0,
    cardsPerM: 2.8,
    density: 0.9,
    layers: 1.9,
    cover: 0.26,
    showTwigs: false,
    shellDepth: 2.1,
    clump: [0.8, 3.0],
    palette: {
      a: 0x34502a,
      b: 0x445e30,
      under: 0x627848,
      underAmt: 0.45,
      autumnA: 0x8c3b1e,
      autumnB: 0x7a4a2a,
      twig: 0x4e4236,
      transmit: 0xb0c858,
      translucency: 0.4,
      roughness: 0.6,
    },
    flutter: 0.6,
    autumn: [0.0, 0.1],
    autumnOutlier: [0.12, [0.2, 0.45]],
  },
  blueSpruce: {
    id: 'blueSpruce',
    form: 'conifer',
    crownWidth: 0.46,
    crownBase: [0.02, 0.06],
    forkFrac: [0, 0],
    envelope: (t) => Math.pow(clamp01(1 - t), 0.92) * (t < 0.06 ? 0.9 + t * 1.6 : 1),
    lumpiness: 0.07,
    leaders: [1, 1],
    leaderTilt: [0, 0.02],
    limbDensity: 5.0,
    limbAngle: [1.65, 1.15],
    branchDensity: 3.2,
    branchAngle: [0.8, 1.2],
    twigDensity: 0,
    twigAngle: [0, 0],
    twigLen: [0, 0],
    opposite: false,
    gravity: 0.03,
    photo: 0.04,
    zigzag: 0,
    wander: 0.06,
    dbhPerM: 0.03,
    flare: 0.25,
    bark: 'scaly',
    barkColor: 0x6a5e54,
    cells: [Cell.Spruce0, Cell.Spruce1],
    cardSize: 0.85,
    cardsPerM: 3.4,
    density: 1,
    layers: 4.2,
    cover: 0.27,
    showTwigs: false,
    shellDepth: 1.7,
    clump: [0.2, 2],
    palette: {
      a: 0x4a6670,
      b: 0x5a7880,
      under: 0x3e5a5e,
      underAmt: 0.5,
      autumnA: 0x4a6670,
      autumnB: 0x5a7880,
      twig: 0x5a4a3e,
      transmit: 0x80a0a0,
      translucency: 0.15,
      roughness: 0.75,
    },
    flutter: 0.15,
    autumn: [0, 0],
    autumnOutlier: [0, [0, 0]],
  },
};

/* ------------------------------------------------------------------ */
/* context mix and sizes                                                */
/* ------------------------------------------------------------------ */

/** Species weights per context (early-October Toronto inventory shares). */
export const CONTEXT_MIX: Record<TreeContext, Array<[SpeciesId, number]>> = {
  downtown: [
    ['honeyLocust', 42],
    ['linden', 22],
    ['ginkgo', 10],
    ['freemanMaple', 12],
    ['norwayMaple', 10],
    ['redOak', 4],
  ],
  residential: [
    ['norwayMaple', 34],
    ['crimsonKing', 7],
    ['silverMaple', 13],
    ['honeyLocust', 10],
    ['linden', 11],
    ['freemanMaple', 10],
    ['redOak', 9],
    ['ginkgo', 4],
  ],
  park: [
    ['norwayMaple', 22],
    ['silverMaple', 18],
    ['redOak', 18],
    ['linden', 12],
    ['honeyLocust', 8],
    ['freemanMaple', 9],
    ['crimsonKing', 4],
    ['blueSpruce', 6],
    ['ginkgo', 3],
  ],
  backyard: [
    ['norwayMaple', 36],
    ['silverMaple', 16],
    ['crimsonKing', 6],
    ['linden', 8],
    ['freemanMaple', 7],
    ['redOak', 8],
    ['blueSpruce', 11],
    ['honeyLocust', 8],
  ],
};

export function pickSpecies(context: TreeContext, rng: () => number): SpeciesId {
  const mix = CONTEXT_MIX[context];
  let total = 0;
  for (const [, w] of mix) total += w;
  let r = rng() * total;
  for (const [id, w] of mix) {
    r -= w;
    if (r <= 0) return id;
  }
  return mix[0][0];
}

/** Typical mature height (m) by species and context. */
const MATURE: Record<SpeciesId, Record<TreeContext, number>> = {
  honeyLocust: { downtown: 9, residential: 14, park: 15, backyard: 13 },
  norwayMaple: { downtown: 10, residential: 15, park: 16, backyard: 14 },
  crimsonKing: { downtown: 9, residential: 12, park: 12, backyard: 11 },
  silverMaple: { downtown: 13, residential: 22, park: 22, backyard: 20 },
  linden: { downtown: 9.5, residential: 14, park: 15, backyard: 12 },
  freemanMaple: { downtown: 9, residential: 12, park: 13, backyard: 11 },
  ginkgo: { downtown: 9, residential: 10, park: 11, backyard: 9 },
  redOak: { downtown: 11, residential: 19, park: 20, backyard: 17 },
  blueSpruce: { downtown: 8, residential: 11, park: 13, backyard: 11 },
};

export function matureHeight(id: SpeciesId, context: TreeContext): number {
  return MATURE[id][context];
}

/**
 * Pick a height for one tree: ±40 % variation around the mature size, with
 * downtown pits skewed small and an occasional young replacement tree.
 */
export function pickHeight(id: SpeciesId, context: TreeContext, rng: () => number): number {
  const m = MATURE[id][context];
  const young = rng() < (context === 'downtown' ? 0.12 : 0.08);
  if (young) return 3.4 + rng() * 1.8;
  const skew = context === 'downtown' ? 0.62 + rng() * 0.6 : 0.68 + rng() * 0.62;
  return Math.max(4, m * skew);
}

/** Size classes a variant is generated at (m). Instances scale ±~20 % around these. */
export const SIZE_CLASSES = [4.5, 7, 10, 14, 19, 25];

export function sizeClassFor(height: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < SIZE_CLASSES.length; i++) {
    // compare in log space so 4.5→7 and 19→25 split evenly
    const d = Math.abs(Math.log(height / SIZE_CLASSES[i]));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Early-October turning amount for one tree. */
export function pickAutumn(def: SpeciesDef, rng: () => number): number {
  // mid-September: the street is green, a few leaves gone early, and the odd
  // stressed tree has turned as a whole
  const [p, range] = def.autumnOutlier;
  if (rng() < p * 0.35) return range[0] + rng() * (range[1] - range[0]);
  return (def.autumn[0] + rng() * (def.autumn[1] - def.autumn[0])) * 0.3;
}
