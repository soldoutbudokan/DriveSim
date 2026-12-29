/**
 * Shared layout of everything beyond the playable district (metres, x east,
 * z south, y up). The play area is roughly x -760…760, z -700…620; the lake
 * lies south, Highway 401 north. Geography is compressed Toronto:
 *
 *  - West / centre (x < ~150): open-lake shore (Coronation Park /
 *    Marilyn Bell style) ~260 m south of the residential streets, with Lake
 *    Shore Blvd and the elevated Gardiner Expressway in between.
 *  - East of x ~ 650 the landfill "downtown" waterfront pushes ~300 m further
 *    south: Rogers Centre and the CN Tower sit north of the Gardiner there,
 *    CityPlace condos to their west, South Core / Financial District to the
 *    east and north-east, Harbourfront / Queens Quay along the harbour.
 *  - Toronto Islands: a low, flat wooded strip 1.2–1.6 km offshore, with
 *    Billy Bishop airport on the west end.
 */

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Lake water level. The play-area ground is y≈0 (its grass plane at -0.05
 * reaches z≈1090, under the lake): the water sits 0.3 m above that plane so
 * the two never z-fight from street level, and the waterfront land rises to
 * ~1.3 m at the dock wall.
 */
export const WATER_Y = 0.3;
/** Height of the waterfront land at the shore edge. */
export const SHORE_Y = 1.45;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Gardiner Expressway centreline z at x (S-curve from the west shore to south of the stadium). */
export function gardinerZ(x: number): number {
  return 742 + 300 * smooth((x - 120) / 620);
}

/** Slope dz/dx of the Gardiner centreline. */
export function gardinerDz(x: number): number {
  const e = 0.5;
  return (gardinerZ(x + e) - gardinerZ(x - e)) / (2 * e);
}

/**
 * Shoreline (top of the dock wall / revetment) z at x before piers: the
 * land is north of it (z smaller), the lake south.
 */
export function shoreZ(x: number): number {
  // gentle natural undulation on the open-lake shore, straight dock walls downtown
  const base = gardinerZ(x) + 140;
  const wob = x < 500 ? Math.sin(x * 0.011) * 6 + Math.sin(x * 0.027 + 1.3) * 3 : 0;
  // Humber Bay Shores: a landfill point jutting into the lake far to the west
  const hb = (x + 4300) / 520;
  const humber = 230 * Math.exp(-hb * hb);
  // Ontario Place / Exhibition waterfront bulge south-west of the play area
  const op = (x + 1500) / 380;
  const ontPlace = 95 * Math.exp(-op * op * op * op);
  return base + wob + humber + ontPlace;
}

/** CN Tower base centre. */
export const CN_TOWER = { x: 950, z: 830 };
/** Rogers Centre centre (at the tower's south-west foot). */
export const ROGERS = { x: 778, z: 905, r: 104 };
/** King & Bay: the Financial District's centre of gravity. */
export const KING_BAY = { x: 1560, z: 520 };

/** Toronto Islands: south shore line is ISLAND_Z1(x), north (harbour) side ISLAND_Z0(x). */
export const ISLANDS = { x0: -760, x1: 3600 };
export function islandNorthZ(x: number): number {
  // crescent: closest to the city in the middle (Centre Island ~1.25 km off the 880 m shore)
  const t = (x - ISLANDS.x0) / (ISLANDS.x1 - ISLANDS.x0);
  return 2060 + 160 * Math.pow(Math.abs(t - 0.42) * 2, 2) + Math.sin(x * 0.004) * 25;
}
export function islandSouthZ(x: number): number {
  const t = (x - ISLANDS.x0) / (ISLANDS.x1 - ISLANDS.x0);
  return islandNorthZ(x) + 260 + 220 * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) + Math.sin(x * 0.009 + 2) * 18;
}

/** Highway 401 corridor (drivable one-way pair at z=-460 EB / -620 WB, loops at x=±840..960). */
export const HWY = { zEB: -460, zWB: -620, loopX: 840, loopOuter: 965 };

/** Play area (left empty by the backdrop). */
export const PLAY: Rect = { x0: -760, z0: -700, x1: 760, z1: 668 };

/** Where the waterfront land strip starts south of the play area. */
export const WATERFRONT_Z0 = 640;

/**
 * Downtown core east of the play area: the landmarks module fills it
 * (Financial District, South Core, Entertainment District, CityPlace) so the
 * backdrop leaves it alone.
 */
export const DOWNTOWN: Rect = { x0: 760, z0: -150, x1: 2450, z1: 1300 };
/** CityPlace / Fort York strip south of the play area, north of the Gardiner (also landmarks'). */
export const CITYPLACE: Rect = { x0: 250, z0: WATERFRONT_Z0, x1: 760, z1: 1000 };

/**
 * Street grid of the city beyond the play area (continuing the play area's
 * streets): local N-S streets every `dx` m (houses front onto them, laneways
 * mid-block), E-W streets every `dz` m offset to Queen St (z = 100), N-S
 * arterials every `artDx` m (Bathurst, Spadina, University ... Yonge).
 */
export const FAR_GRID = { dx: 100, dz: 125, z0: 100, artDx: 300 };
/** E-W arterials beyond the play area (Queen, Dundas, King; north of the 401 every 500 m). */
export const FAR_ART_Z = [350, 100, -150, -900, -1400, -1900, -2400, -2900, -3400, -3900, -4400, -4900, -5400, -5900];

/** Half-width of the land corridor reserved for the Gardiner + Lake Shore Blvd. */
export const GARDINER_HALF = 34;

/**
 * The condo belt between the play area and the Gardiner west of CityPlace
 * (Liberty Village / Fort York / Exhibition): x range and the Fort York
 * historic-site gap that stays open.
 */
export const BELT = { x0: -1640, x1: 245, fortX0: -560, fortX1: -330 };

/** True inside the condo belt (north of the Gardiner corridor, outside Fort York). */
export function inLakeshoreBelt(x: number, z: number, pad = 0): boolean {
  if (x < BELT.x0 - pad || x > BELT.x1 + pad) return false;
  if (x > BELT.fortX0 && x < BELT.fortX1) return false;
  return z > WATERFRONT_Z0 - pad && z < gardinerZ(x) - GARDINER_HALF - 4 + pad;
}

export function inRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

/** Deterministic hash → [0,1). */
export function hash2(x: number, z: number, seed = 0): number {
  let h = (Math.imul(Math.floor(x) | 0, 374761393) + Math.imul(Math.floor(z) | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
