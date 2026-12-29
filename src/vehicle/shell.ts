/**
 * Car body shell generator (v2). A body is described by side-view and
 * plan-view design lines in metres — centreline top/bottom silhouette,
 * rocker, max-width (door bulge) line, shoulder crease, belt line, DLO top
 * (roof rail), roof/hood edge — and lofted into a smooth skin:
 *
 *  - Each station (z) gets a cross-section through ten key points
 *    (underside → rocker → door bulge → shoulder crease → belt → side
 *    glass → roof rail → roof/hood edge → crown), joined by Hermite
 *    segments whose tangents blend between smooth and creased per key
 *    point, so feature lines (shoulder, belt, windshield edge) stay crisp
 *    while sheet metal reads curved.
 *  - Windows, pillars, frit bands and the roof are grid regions of the same
 *    skin: every glass edge is an isoparm (station or ring line), so the
 *    edges are clean at any distance.
 *  - Normals are analytic (finite differences of the design surface, not of
 *    the faceted mesh), one-sided at creases.
 *  - Plan-view ends are superelliptic, rings collapse to the centreline at
 *    the nose / tail so the fascias close smoothly without caps.
 *  - Wheel arches are cut exactly (circle/superellipse clip in side view)
 *    with a rolled lip, a well liner and an inner wall.
 *
 * Output is a `Soup` of the +x half in named groups (paint, glass, gloss,
 * trim, under, clad, well) for later cutting/mirroring, plus helpers.
 */

import * as THREE from 'three';
import { Curve, smoothstep } from './curve';
import { Soup, vtx, type Tri } from './soup';
import type { Poly2 } from './clip';

export interface ArchSpec {
  /** Axle z / arch centre (m). */
  z: number;
  /** Arch centre height (m) — usually a little above the axle. */
  y: number;
  /** Arch radius (m). */
  r: number;
  /** Superellipse exponent of the arch outline (2 = circle, 3+ = squarer SUV arch). */
  exp?: number;
  /** Depth of the well (m inward from the body side). */
  depth?: number;
  /** Black plastic arch moulding width (crossovers), 0 = none. */
  moulding?: number;
}

export interface ShellSpec {
  L: number;
  W: number;
  H: number;
  /** Centreline top silhouette (deck, rear face, backlight, roof, windshield, hood, nose). */
  top: Curve;
  /** Centreline underside. */
  bottom: Curve;
  /** Rocker (side sill) bottom height. */
  sill: Curve;
  /** Max half-width (before the plan-view end rounding). */
  hw: Curve;
  /** Height of the max width point (door bulge). */
  bulge: Curve;
  /** Shoulder crease height. */
  shoulder: Curve;
  /** Belt line (glass base; fender top / deck side edge elsewhere). */
  belt: Curve;
  /** DLO top / roof rail height (≤ belt means no side glass at that station). */
  rail: Curve;
  /** x insets from the max width. */
  shoulderIn: Curve;
  beltIn: Curve;
  railIn: Curve;
  /** Inset of the roof/hood/deck edge key point from the max width. */
  edgeIn: Curve;
  /** Drop of the roof/hood edge key point below the centreline top. */
  edgeDrop: Curve;
  /** Crease amounts 0 (smooth) … 1 (sharp). */
  creaseShoulder: Curve;
  creaseBelt: Curve;
  creaseEdge: Curve;
  /** Rocker bottom inset from max width (tuck-under). */
  rockerIn: number;
  /** Plan-view end rounding: corner length (m) and superellipse exponent. */
  front: { corner: number; exp: number };
  rear: { corner: number; exp: number };
  /** Glass zones along z (m): windshield [header, cowl], backlight [base, top], DLO [rear, front]. */
  windshield: [number, number];
  backlight: [number, number];
  dlo: [number, number];
  /** Gloss-black B-pillar applique [z0, z1]. */
  bPillar: [number, number];
  /** Further black pillar bands inside the DLO (e.g. quarter-glass divider). */
  extraPillars?: Array<[number, number]>;
  /** Frit / edge band widths (m) along the B8→crown segment, per station. */
  edgeBand: Curve;
  /** Windshield frit depth at the header and cowl (m along z). */
  fritHeader: number;
  fritCowl: number;
  /** Backlight frit at its top and base (m along z). */
  fritBackTop: number;
  fritBackBase: number;
  /** Lower-body black cladding below this height (crossovers). */
  cladding?: Curve;
  /** Gloss-black roof panel (two-tone / floating roof). */
  roofBlack?: boolean;
  /** Black roof-ditch mouldings along the roof edges. */
  roofDitch?: boolean;
  /** Chrome (instead of black) DLO surround. */
  dloChrome?: boolean;
  arches: ArchSpec[];
}

export type ShellRes = 'hero' | 'lod0' | 'lod1';

/** Interval counts per section segment, by resolution. */
const SEG_N: Record<ShellRes, number[]> = {
  hero: [1, 2, 2, 3, 5, 3, 5, 2, 8],
  lod0: [1, 1, 2, 2, 3, 2, 4, 1, 5],
  lod1: [1, 1, 1, 1, 2, 1, 3, 1, 3],
};
const STATIONS: Record<ShellRes, number> = { hero: 104, lod0: 50, lod1: 28 };

interface Key {
  K: Array<[number, number]>;
  /** Unit tangent leaving / arriving at each key point. */
  tOut: Array<[number, number]>;
  tIn: Array<[number, number]>;
}

interface RingSample {
  x: number;
  y: number;
  seg: number;
  band: number;
  /** Section tangent at the start of the interval above (tu) and the end of the one below (td). */
  tu: [number, number];
  td: [number, number];
}

const norm2 = (x: number, y: number): [number, number] => {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? [x / l, y / l] : [0, 0];
};

export class Shell {
  readonly spec: ShellSpec;
  readonly res: ShellRes;
  readonly soup = new Soup();
  readonly zF: number;
  readonly zR: number;
  private readonly segN: number[];
  /** Station list (z, ascending). */
  readonly stations: number[] = [];

  constructor(spec: ShellSpec, res: ShellRes) {
    this.spec = spec;
    this.res = res;
    this.segN = SEG_N[res];
    this.zF = spec.L / 2;
    this.zR = -spec.L / 2;
    this.buildStations();
    this.buildSkin();
    for (const a of spec.arches) this.cutArch(a);
    this.assignUVs();
  }

  /* ---------------- design evaluation ---------------- */

  /** Plan-view end rounding multiplier for x at station z. */
  taper(z: number): number {
    const { front, rear } = this.spec;
    let t = 1;
    const sF = (z - (this.zF - front.corner)) / front.corner;
    if (sF > 0) t *= Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, sF), front.exp)), 1 / front.exp);
    const sR = (this.zR + rear.corner - z) / rear.corner;
    if (sR > 0) t *= Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, sR), rear.exp)), 1 / rear.exp);
    return t;
  }

  /** Section key points at station z (before the plan taper). */
  keys(z: number): Key {
    const s = this.spec;
    const hw = s.hw.at(z);
    const top = s.top.at(z);
    const bot = Math.min(s.bottom.at(z), top);
    // fenders may peak a little above the hood centre, but not on steep fascias
    const peak = 0.03 * (1 - smoothstep(0.25, 0.9, Math.abs(s.top.slope(z, 0.004))));
    const yBelt = Math.min(s.belt.at(z), top + peak);
    const ySh = Math.max(bot, Math.min(s.shoulder.at(z), yBelt - 0.003));
    const yBul = Math.max(bot, Math.min(s.bulge.at(z), ySh - 0.006));
    const ySill = Math.max(bot, Math.min(s.sill.at(z), yBul - 0.01));
    const yRail = Math.min(Math.max(s.rail.at(z), yBelt), Math.max(top, yBelt));
    // ease the glasshouse in from the belt: a short ramp here folds the C-pillar foot
    const g = smoothstep(0, 0.24, yRail - yBelt);
    const x5 = Math.max(0, hw - s.shoulderIn.at(z));
    const x6 = Math.max(0, Math.min(x5, hw - s.beltIn.at(z)));
    const x7 = Math.max(0, Math.min(x6, hw - (s.beltIn.at(z) * (1 - g) + s.railIn.at(z) * g)));
    const x8 = Math.max(0, Math.min(x7 - 0.002, hw - s.edgeIn.at(z)));
    const y8 = Math.min(Math.max(top, yRail), Math.max(yRail, top - s.edgeDrop.at(z)));
    const rIn = Math.min(s.rockerIn, hw * 0.5);
    const K: Array<[number, number]> = [
      [0, bot],
      [Math.max(0, hw - rIn - 0.1), bot],
      [hw - rIn, ySill],
      [hw - rIn * 0.3, ySill + (yBul - ySill) * 0.28],
      [hw, yBul],
      [x5, ySh],
      [x6, yBelt],
      [x7, yRail],
      [x8, y8],
      [0, top],
    ];
    const crease = [0, 1, 0, 0, 0, s.creaseShoulder.at(z), s.creaseBelt.at(z), 1, s.creaseEdge.at(z), 0];
    const tOut: Array<[number, number]> = [];
    const tIn: Array<[number, number]> = [];
    const nextDiff = (i: number, dir: 1 | -1): [number, number] => {
      // direction to the nearest non-coincident neighbour
      for (let j = i + dir; j >= 0 && j < K.length; j += dir) {
        const dx = (K[j][0] - K[i][0]) * dir;
        const dy = (K[j][1] - K[i][1]) * dir;
        if (Math.hypot(dx, dy) > 1e-5) return norm2(dx, dy);
      }
      return [0, 0];
    };
    for (let i = 0; i < K.length; i++) {
      if (i === 0) {
        tOut.push([1, 0]);
        tIn.push([1, 0]);
        continue;
      }
      if (i === K.length - 1) {
        tOut.push([-1, 0]);
        tIn.push([-1, 0]);
        continue;
      }
      const a = nextDiff(i, -1); // arriving direction (from previous)
      const b = nextDiff(i, 1); // leaving direction (to next)
      let smooth = norm2(a[0] + b[0], a[1] + b[1]);
      if (i === 4) smooth = [0, 1];
      if (smooth[0] === 0 && smooth[1] === 0) smooth = b;
      const c = crease[i];
      tIn.push(norm2(smooth[0] * (1 - c) + a[0] * c, smooth[1] * (1 - c) + a[1] * c));
      tOut.push(norm2(smooth[0] * (1 - c) + b[0] * c, smooth[1] * (1 - c) + b[1] * c));
    }
    return { K, tOut, tIn };
  }

  /** Hermite point + derivative on segment s at parameter u. */
  private herm(k: Key, s: number, u: number): [number, number, number, number] {
    const P0 = k.K[s];
    const P1 = k.K[s + 1];
    const len = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
    const M0 = [k.tOut[s][0] * len, k.tOut[s][1] * len];
    const M1 = [k.tIn[s + 1][0] * len, k.tIn[s + 1][1] * len];
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    const d00 = 6 * u2 - 6 * u;
    const d10 = 3 * u2 - 4 * u + 1;
    const d01 = -6 * u2 + 6 * u;
    const d11 = 3 * u2 - 2 * u;
    return [
      h00 * P0[0] + h10 * M0[0] + h01 * P1[0] + h11 * M1[0],
      h00 * P0[1] + h10 * M0[1] + h01 * P1[1] + h11 * M1[1],
      d00 * P0[0] + d10 * M0[0] + d01 * P1[0] + d11 * M1[0],
      d00 * P0[1] + d10 * M0[1] + d01 * P1[1] + d11 * M1[1],
    ];
  }

  /** Sample fractions (by arc length) for each interval boundary of segment s. */
  private fractions(s: number, z: number, len: number): Array<[number, number]> {
    const n = this.segN[s];
    const out: Array<[number, number]> = []; // [fraction, band of the interval starting here]
    const sp = this.spec;
    if (s === 6 && n >= 3) {
      // belt moulding | glass | DLO surround
      let m = 0.014;
      let t = 0.02;
      if (len < (m + t) * 2) {
        const k = len / ((m + t) * 2);
        m *= k;
        t *= k;
      }
      const f0 = len > 1e-6 ? m / len : 0;
      const f1 = len > 1e-6 ? 1 - t / len : 1;
      out.push([0, 0]);
      for (let i = 1; i < n - 1; i++) out.push([f0 + ((f1 - f0) * (i - 1)) / (n - 2), 1]);
      out.push([f1, 2]);
      out.push([1, 2]);
      return out;
    }
    if (s === 8 && n >= 2) {
      const e = Math.min(sp.edgeBand.at(z), len * 0.4);
      const f0 = len > 1e-6 ? e / len : 0;
      out.push([0, 0]);
      for (let i = 1; i < n; i++) {
        // ease the remaining samples toward the crown for a smoother roof
        const t = (i - 1) / (n - 1);
        out.push([f0 + (1 - f0) * (1 - Math.pow(1 - t, 1.15)), 1]);
      }
      out.push([1, 1]);
      return out;
    }
    for (let i = 0; i <= n; i++) out.push([i / n, 0]);
    return out;
  }

  /** Full half ring at station z (taper applied). */
  ring(z: number): RingSample[] {
    const k = this.keys(z);
    const tp = this.taper(z);
    const out: RingSample[] = [];
    for (let s = 0; s < 9; s++) {
      // arc-length table
      const N = 24;
      const cum = [0];
      let prev = this.herm(k, s, 0);
      for (let i = 1; i <= N; i++) {
        const p = this.herm(k, s, i / N);
        cum.push(cum[i - 1] + Math.hypot(p[0] - prev[0], p[1] - prev[1]));
        prev = p;
      }
      const len = cum[N];
      const fr = this.fractions(s, z, len);
      const uAt = (f: number): number => {
        const target = f * len;
        if (len < 1e-9) return f;
        for (let i = 1; i <= N; i++) {
          if (cum[i] >= target) {
            const t = (target - cum[i - 1]) / Math.max(1e-12, cum[i] - cum[i - 1]);
            return (i - 1 + t) / N;
          }
        }
        return 1;
      };
      for (let i = 0; i < fr.length; i++) {
        if (s > 0 && i === 0) {
          // shared key point: record the tangent leaving into this segment
          const h = this.herm(k, s, 0);
          const t = norm2(h[2] * tp, h[3]);
          out[out.length - 1].tu = t;
          out[out.length - 1].band = fr[0][1];
          continue;
        }
        const u = uAt(fr[i][0]);
        const h = this.herm(k, s, u);
        const t = norm2(h[2] * tp, h[3]);
        out.push({ x: h[0] * tp, y: h[1], seg: s, band: fr[Math.min(i, fr.length - 2)][1], tu: t, td: t });
      }
    }
    return out;
  }

  /** Side-surface x at (z, y) — outermost crossing of the half ring with height y. */
  sideX(z: number, y: number): number {
    const r = this.ring(z);
    let best = 0;
    for (let j = 1; j < r.length; j++) {
      const a = r[j - 1];
      const b = r[j];
      if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) {
        const t = (y - a.y) / (b.y - a.y);
        best = Math.max(best, a.x + (b.x - a.x) * t);
      }
    }
    return best;
  }

  /* ---------------- stations ---------------- */

  private buildStations(): void {
    const s = this.spec;
    const N = STATIONS[this.res];
    const M = 2400;
    const zs: number[] = [];
    const cum: number[] = [0];
    let prevTop = s.top.at(this.zR);
    let prevBot = s.bottom.at(this.zR);
    let prevTp = this.taper(this.zR) * s.hw.at(this.zR);
    for (let i = 0; i <= M; i++) {
      const z = this.zR + (this.zF - this.zR) * (i / M);
      zs.push(z);
      if (i === 0) continue;
      const dz = (this.zF - this.zR) / M;
      const top = s.top.at(z);
      const bot = s.bottom.at(z);
      const tp = this.taper(z) * s.hw.at(z);
      // weight: plain length + silhouette and plan-taper arc lengths
      const w = dz + 0.9 * Math.abs(top - prevTop) + 0.5 * Math.abs(bot - prevBot) + 0.7 * Math.abs(tp - prevTp);
      cum.push(cum[i - 1] + w);
      prevTop = top;
      prevBot = bot;
      prevTp = tp;
    }
    const total = cum[M];
    const st: number[] = [];
    let j = 0;
    for (let i = 0; i < N; i++) {
      const target = (total * i) / (N - 1);
      while (j < M && cum[j + 1] < target) j++;
      const t = (target - cum[j]) / Math.max(1e-12, cum[j + 1] - cum[j]);
      st.push(zs[j] + (zs[Math.min(M, j + 1)] - zs[j]) * Math.min(1, t));
    }
    // feature stations (exact)
    const f: number[] = [
      s.windshield[0],
      s.windshield[1],
      s.windshield[0] + s.fritHeader,
      s.windshield[1] - s.fritCowl,
      s.backlight[0],
      s.backlight[1],
      s.backlight[0] + s.fritBackBase,
      s.backlight[1] - s.fritBackTop,
      s.dlo[0],
      s.dlo[1],
      s.bPillar[0],
      s.bPillar[1],
    ];
    for (const p of s.extraPillars ?? []) f.push(p[0], p[1]);
    const spacing = (this.zF - this.zR) / N;
    for (const fz of f) {
      if (fz <= this.zR || fz >= this.zF) continue;
      let bi = 0;
      for (let i = 1; i < st.length; i++) if (Math.abs(st[i] - fz) < Math.abs(st[bi] - fz)) bi = i;
      if (Math.abs(st[bi] - fz) < spacing * 0.35 && bi > 0 && bi < st.length - 1 && !f.includes(st[bi])) st[bi] = fz;
      else st.push(fz);
    }
    st.sort((a, b) => a - b);
    for (const z of st) if (!this.stations.length || z - this.stations[this.stations.length - 1] > 0.002) this.stations.push(z);
    this.stations[0] = this.zR;
    this.stations[this.stations.length - 1] = this.zF;
  }

  /* ---------------- skin ---------------- */

  private classify(zm: number, seg: number, band: number, yMid: number, segLen: number): string {
    const s = this.spec;
    const inZ = (r: [number, number]): boolean => zm > r[0] && zm < r[1];
    if (seg <= 1) return 'under';
    if (seg <= 5) {
      if (s.cladding && yMid < s.cladding.at(zm)) return 'clad';
      return 'paint';
    }
    if (seg === 6) {
      if (!inZ(s.dlo) || segLen < 0.012) return 'paint';
      if (band === 0) return s.dloChrome ? 'chrome' : 'trim';
      if (band === 2) return s.dloChrome ? 'chrome' : 'trim';
      if (inZ(s.bPillar)) return 'gloss';
      for (const p of s.extraPillars ?? []) if (inZ(p)) return 'gloss';
      return 'glass';
    }
    if (seg === 7) return 'paint';
    // seg 8: roof / glass / hood / deck
    const ws = s.windshield;
    const bl = s.backlight;
    if (inZ(ws)) {
      if (band === 0 || zm < ws[0] + s.fritHeader || zm > ws[1] - s.fritCowl) return 'gloss';
      return 'glass';
    }
    if (inZ(bl)) {
      if (band === 0 || zm < bl[0] + s.fritBackBase || zm > bl[1] - s.fritBackTop) return 'gloss';
      return 'glass';
    }
    if (zm > bl[1] && zm < ws[0]) {
      if (band === 0 && s.roofDitch) return 'trim';
      if (s.roofBlack) return 'gloss';
    }
    return 'paint';
  }

  private buildSkin(): void {
    const st = this.stations;
    const D = 0.0015;
    const rings = st.map((z) => this.ring(z));
    const ringsM = st.map((z) => this.ring(Math.max(this.zR, z - D)));
    const ringsP = st.map((z) => this.ring(Math.min(this.zF, z + D)));
    const R = rings[0].length;
    // ∂S/∂z per sample
    const dz = (i: number, j: number): [number, number, number] => {
      const a = ringsM[i][j];
      const b = ringsP[i][j];
      const zz = Math.min(this.zF, st[i] + D) - Math.max(this.zR, st[i] - D);
      return [(b.x - a.x) / zz, (b.y - a.y) / zz, 1];
    };
    const raw = (i: number, j: number, up: boolean): [number, number, number] | null => {
      const s = rings[i][j];
      const t = up ? s.tu : s.td;
      const d = dz(i, j);
      // outward = T × ∂z  (T in the x/y plane)
      const nx = t[1] * d[2] - 0 * d[1];
      const ny = 0 * d[0] - t[0] * d[2];
      const nz = t[0] * d[1] - t[1] * d[0];
      const l = Math.hypot(nx, ny, nz);
      return l > 1e-8 && Number.isFinite(l) ? [nx / l, ny / l, nz / l] : null;
    };
    const last = st.length - 1;
    const normal = (i: number, j: number, up: boolean): [number, number, number] => {
      // the end rings collapse to a point: borrow the neighbouring ring's
      // normal and bend it fully toward the end's axis
      if (i === 0 || i === last) {
        const nb = raw(i === 0 ? 1 : last - 1, j, up);
        const sgn = i === 0 ? -1 : 1;
        if (!nb) return [0, 0, sgn];
        const k = 0.5;
        const x = nb[0] * k;
        const y = nb[1] * k;
        const z = nb[2] * k + sgn * (1 - k);
        const l = Math.hypot(x, y, z);
        return [x / l, y / l, z / l];
      }
      return raw(i, j, up) ?? raw(i + (i < last / 2 ? 1 : -1), j, up) ?? [0, 0, 0];
    };
    const soup = this.soup;
    const P = new THREE.Vector3();
    for (let i = 0; i < st.length - 1; i++) {
      const zm = (st[i] + st[i + 1]) / 2;
      for (let j = 0; j < R - 1; j++) {
        const a = rings[i][j];
        const b = rings[i][j + 1];
        const c = rings[i + 1][j + 1];
        const d = rings[i + 1][j];
        const seg = a.seg === b.seg ? a.seg : b.seg;
        const yMid = (a.y + b.y + c.y + d.y) / 4;
        const segLen = Math.max(Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(c.x - d.x, c.y - d.y)) * this.segN[seg];
        const grp = this.classify(zm, seg, a.band, yMid, segLen);
        const na = normal(i, j, true);
        const nb = normal(i, j + 1, false);
        const nc = normal(i + 1, j + 1, false);
        const nd = normal(i + 1, j, true);
        const va = vtx(a.x, a.y, st[i], ...na, 0, 0, 0, 0);
        const vb = vtx(b.x, b.y, st[i], ...nb, 0, 0, 0, 0);
        const vc = vtx(c.x, c.y, st[i + 1], ...nc, 0, 0, 0, 0);
        const vd = vtx(d.x, d.y, st[i + 1], ...nd, 0, 0, 0, 0);
        this.pushTri(grp, va, vb, vd, P);
        this.pushTri(grp, vb, vc, vd, P);
      }
    }
    void soup;
  }

  /**
   * Add a triangle, wound to agree with its vertex normals (so generated
   * pieces like arch liners need no manual winding). Zero vertex normals
   * fall back to the face normal.
   */
  pushTri(g: string, a: Float64Array, b: Float64Array, c: Float64Array, tmp = new THREE.Vector3()): void {
    pushOriented(this.soup.list(g), a, b, c, tmp);
  }

  /* ---------------- arches ---------------- */

  archPoly(a: ArchSpec, grow = 0, n = 56): Poly2 {
    const e = a.exp ?? 2;
    const pts: Poly2 = [];
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const k = Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(s), e), -1 / e);
      pts.push([a.z + c * k * (a.r + grow), a.y + s * k * (a.r + grow)]);
    }
    return pts;
  }

  private cutArch(a: ArchSpec): void {
    const s = this.spec;
    const depth = a.depth ?? 0.3;
    const hwA = s.hw.at(a.z);
    const xWall = hwA - depth;
    const poly = this.archPoly(a);
    const yLimit = s.shoulder.at(a.z) - 0.02;
    this.soup.cut(
      ['paint', 'under', 'clad'],
      (v) => [v[2], v[1]],
      [poly],
      null,
      (t) => t.every((v) => v[0] > xWall - 0.01 && v[1] < yLimit),
    );
    // walk the arch edge from where it leaves the rocker (front) over the top to the rear
    const e = a.exp ?? 2;
    const arc: Array<{ z: number; y: number; nz: number; ny: number }> = [];
    const n = this.res === 'hero' ? 72 : this.res === 'lod0' ? 40 : 20;
    for (let i = 0; i <= n; i++) {
      const th = -0.35 + ((Math.PI + 0.7) * i) / n;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const k = Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(sn), e), -1 / e);
      const z = a.z + c * k * a.r;
      const y = a.y + sn * k * a.r;
      const sill = s.sill.at(z);
      if (y < Math.max(sill, s.bottom.at(z)) - 0.004) continue;
      const rn = norm2(c, sn);
      arc.push({ z, y, nz: rn[0], ny: rn[1] });
    }
    if (arc.length < 2) return;
    const lipG = (a.moulding ?? 0) > 0 ? 'clad' : 'paint';
    const pts = arc.map((p) => ({ ...p, x: this.sideX(p.z, p.y) }));
    const V = (x: number, y: number, z: number, n: [number, number, number]): Float64Array => vtx(x, y, z, ...n, 0, 0, 0, 0);
    const tmp = new THREE.Vector3();
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      // rolled lip: skin edge → 2.5 cm inboard, curling slightly outward of the arch line
      const lip = 0.025;
      const pOut = V(p.x, p.y, p.z, [0.6, -p.ny * 0.8, -p.nz * 0.8]);
      const qOut = V(q.x, q.y, q.z, [0.6, -q.ny * 0.8, -q.nz * 0.8]);
      const pIn = V(p.x - lip, p.y + p.ny * 0.006, p.z + p.nz * 0.006, [0, -p.ny, -p.nz]);
      const qIn = V(q.x - lip, q.y + q.ny * 0.006, q.z + q.nz * 0.006, [0, -q.ny, -q.nz]);
      this.pushTri(lipG, pOut, qOut, pIn, tmp);
      this.pushTri(lipG, qOut, qIn, pIn, tmp);
      // well liner (partial cylinder) down to the inner wall
      const pW0 = V(p.x - lip, p.y + p.ny * 0.006, p.z + p.nz * 0.006, [0, -p.ny, -p.nz]);
      const qW0 = V(q.x - lip, q.y + q.ny * 0.006, q.z + q.nz * 0.006, [0, -q.ny, -q.nz]);
      const pW1 = V(xWall, p.y + p.ny * 0.03, p.z + p.nz * 0.03, [0, -p.ny, -p.nz]);
      const qW1 = V(xWall, q.y + q.ny * 0.03, q.z + q.nz * 0.03, [0, -q.ny, -q.nz]);
      this.pushTri('well', pW0, qW0, pW1, tmp);
      this.pushTri('well', qW0, qW1, pW1, tmp);
      // inner wall (faces outward, +x), fanned to the arch centre at sill height
      const cy = Math.max(s.sill.at(a.z), s.bottom.at(a.z));
      const cen = V(xWall, cy, a.z, [1, 0, 0]);
      const w0 = V(xWall, p.y + p.ny * 0.03, p.z + p.nz * 0.03, [1, 0, 0]);
      const w1 = V(xWall, q.y + q.ny * 0.03, q.z + q.nz * 0.03, [1, 0, 0]);
      this.pushTri('well', cen, w1, w0, tmp);
      // optional black arch moulding standing proud of the skin
      const m = a.moulding ?? 0;
      if (m > 0) {
        const pr = 0.012;
        const xo = (pp: typeof p): number => this.sideX(pp.z + pp.nz * m, pp.y + pp.ny * m);
        const pM = V(p.x + pr, p.y, p.z, [1, 0, 0]);
        const qM = V(q.x + pr, q.y, q.z, [1, 0, 0]);
        const pM2 = V(xo(p) + pr * 0.6, p.y + p.ny * m, p.z + p.nz * m, [0.85, p.ny * 0.5, p.nz * 0.5]);
        const qM2 = V(xo(q) + pr * 0.6, q.y + q.ny * m, q.z + q.nz * m, [0.85, q.ny * 0.5, q.nz * 0.5]);
        this.pushTri('clad', pM, pM2, qM, tmp);
        this.pushTri('clad', qM, pM2, qM2, tmp);
        // return to the skin along the outer edge
        const pB = V(xo(p) - 0.004, p.y + p.ny * (m + 0.002), p.z + p.nz * (m + 0.002), [p.ny * 0 + 0.2, p.ny, p.nz]);
        const qB = V(xo(q) - 0.004, q.y + q.ny * (m + 0.002), q.z + q.nz * (m + 0.002), [0.2, q.ny, q.nz]);
        this.pushTri('clad', pM2, pB, qM2, tmp);
        this.pushTri('clad', qM2, pB, qB, tmp);
        // inner face between the skin edge and the moulding
        this.pushTri('clad', pOut, pM, qOut, tmp);
        this.pushTri('clad', qOut, pM, qM, tmp);
      }
    }
  }

  /* ---------------- uv ---------------- */

  /**
   * Detail-atlas projection per triangle: side faces → (z, y) in the upper
   * half, top faces → (z, x) in the lower half, everything else → a blank
   * corner. uv1 carries metric planar coords for tiling (paint flake).
   */
  assignUVs(): void {
    const { L, W, H } = this.spec;
    for (const tris of this.soup.groups.values()) for (const t of tris) projectTri(t, L, W, H);
  }

  /** All +x triangles (for probes). */
  allTris(groups?: string[]): Tri[] {
    const out: Tri[] = [];
    for (const [g, l] of this.soup.groups) if (!groups || groups.includes(g)) out.push(...l);
    return out;
  }
}

export function pushOriented(list: Tri[], a: Float64Array, b: Float64Array, c: Float64Array, tmp = new THREE.Vector3()): void {
  const e1x = b[0] - a[0];
  const e1y = b[1] - a[1];
  const e1z = b[2] - a[2];
  const e2x = c[0] - a[0];
  const e2y = c[1] - a[1];
  const e2z = c[2] - a[2];
  tmp.set(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
  const ar = tmp.length();
  if (ar < 1e-10) return;
  tmp.multiplyScalar(1 / ar);
  const nx = a[3] + b[3] + c[3];
  const ny = a[4] + b[4] + c[4];
  const nz = a[5] + b[5] + c[5];
  let flip = false;
  if (nx * nx + ny * ny + nz * nz > 1e-8 && nx * tmp.x + ny * tmp.y + nz * tmp.z < 0) {
    flip = true;
    tmp.negate();
  }
  for (const v of [a, b, c]) {
    if (v[3] === 0 && v[4] === 0 && v[5] === 0) {
      v[3] = tmp.x;
      v[4] = tmp.y;
      v[5] = tmp.z;
    }
  }
  list.push(flip ? [a, c, b] : [a, b, c]);
}

/**
 * Panel-gap atlas layout (shared with the painter in panelGaps.ts):
 * side view v ∈ [0.55, 1], end views (front u < 0.5, rear u > 0.5)
 * v ∈ [0.27, 0.53], top view (x ≥ 0 half) v ∈ [0, 0.25]; one blank texel
 * for parts with no seams.
 */
export const ATLAS = {
  side: (z: number, y: number, L: number, H: number): [number, number] => [(z + L / 2) / L, 0.55 + 0.45 * clamp01(y / H)],
  top: (z: number, x: number, L: number, W: number): [number, number] => [(z + L / 2) / L, 0.25 * clamp01(Math.abs(x) / (W / 2))],
  end: (front: boolean, x: number, y: number, W: number, H: number): [number, number] => [
    front ? 0.48 * clamp01(Math.abs(x) / (W / 2)) : 0.52 + 0.48 * clamp01(Math.abs(x) / (W / 2)),
    0.27 + 0.26 * clamp01(y / H),
  ],
  blank: [0.995, 0.26] as [number, number],
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function projectTri(t: Tri, L: number, W: number, H: number): void {
  const nx = t[0][3] + t[1][3] + t[2][3];
  const ny = t[0][4] + t[1][4] + t[2][4];
  const nz = t[0][5] + t[1][5] + t[2][5];
  const l = Math.hypot(nx, ny, nz) || 1;
  const ax = Math.abs(nx / l);
  const ay = ny / l;
  const az = Math.abs(nz / l);
  // dominant axis; the top view wins over the end views on gently sloped hoods/decks
  const mode = ax >= 0.5 && ax >= Math.abs(ay) && ax >= az ? 0 : ay > 0.45 && ay >= az * 0.8 ? 1 : az > 0.3 ? 2 : 3;
  const front = nz > 0;
  for (const v of t) {
    let uv: [number, number];
    if (mode === 0) {
      uv = ATLAS.side(v[2], v[1], L, H);
      v[8] = v[2] * 3;
      v[9] = v[1] * 3;
    } else if (mode === 1) {
      uv = ATLAS.top(v[2], v[0], L, W);
      v[8] = v[2] * 3;
      v[9] = v[0] * 3;
    } else if (mode === 2) {
      uv = ATLAS.end(front, v[0], v[1], W, H);
      v[8] = v[0] * 3;
      v[9] = v[1] * 3;
    } else {
      uv = ATLAS.blank;
      v[8] = v[0] * 3;
      v[9] = v[1] * 3;
    }
    v[6] = uv[0];
    v[7] = uv[1];
  }
}
