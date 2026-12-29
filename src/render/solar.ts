/**
 * Where the sun really is over downtown Toronto.
 *
 * The game clock is local clock time (EDT in early October). From it we get
 * the true solar time at Toronto's longitude, the sun's altitude and true
 * azimuth from the standard NOAA-style approximation, and then rotate that
 * into game space: the city's street grid is turned about 16.7° anticlockwise
 * from true north, so "up Spadina" (−z) is a true bearing of ~343° and
 * Queen St runs a little north of east. That rotation is why the afternoon
 * sun comes from the west-south-west down Queen and casts long shadows across
 * the north–south avenues, the way it does in the real city.
 */

const DEG = Math.PI / 180;

export const TORONTO = {
  latitudeDeg: 43.65,
  longitudeDeg: -79.38,
  /** Eastern Daylight Time. */
  utcOffsetH: -4,
  /** Street-grid "north" as a true bearing (degrees clockwise from true north). */
  gridNorthBearingDeg: 343.3,
  /** Early October (Oct 4). */
  dayOfYear: 277,
} as const;

export interface SunState {
  /** Unit vector toward the sun in game space (x = grid east, y = up, z = grid south). */
  dir: { x: number; y: number; z: number };
  altitudeDeg: number;
  /** True azimuth, degrees clockwise from true north. */
  azimuthDeg: number;
}

function declinationRad(n: number): number {
  // fractional year γ (Spencer), accurate to a few arc-minutes
  const g = ((2 * Math.PI) / 365) * (n - 1);
  return (
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g)
  );
}

function equationOfTimeMin(n: number): number {
  const g = ((2 * Math.PI) / 365) * (n - 1);
  return 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
}

/** Sun direction for a local clock hour (0..24). Writes into `out` to avoid allocation. */
export function sunAt(clockHour: number, out: SunState, site = TORONTO): SunState {
  const n = site.dayOfYear;
  const decl = declinationRad(n);
  const eot = equationOfTimeMin(n);
  // true solar time in hours
  const solar = clockHour + (4 * site.longitudeDeg - 60 * site.utcOffsetH + eot) / 60 - 0;
  // (4·lon − 60·tz) minutes: −317.5 + 240 = −77.5 min; plus EoT ≈ +11 min
  const ha = (solar - 12) * 15 * DEG;
  const lat = site.latitudeDeg * DEG;
  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  // azimuth from north, clockwise
  const cosAz = (Math.sin(decl) - Math.sin(alt) * Math.sin(lat)) / Math.max(1e-6, Math.cos(alt) * Math.cos(lat));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (ha > 0) az = 2 * Math.PI - az;
  // into the game grid: bearing relative to grid north
  const b = az - site.gridNorthBearingDeg * DEG;
  const ca = Math.cos(alt);
  out.dir.x = Math.sin(b) * ca;
  out.dir.y = Math.sin(alt);
  out.dir.z = -Math.cos(b) * ca;
  out.altitudeDeg = alt / DEG;
  out.azimuthDeg = az / DEG;
  return out;
}

export function makeSunState(): SunState {
  return { dir: { x: 0, y: 1, z: 0 }, altitudeDeg: 90, azimuthDeg: 180 };
}
