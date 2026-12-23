/**
 * Passenger-car assembly: lofts the shell for a design and dresses it —
 * flush LED lamp units cut into the skin (with a shut-line gap), recessed
 * grille and intakes with real depth, front plate on a bracket, rear plate
 * in a recess, lower black bumper sections, cowl panel, side markers,
 * mirrors, flush door handles, shark-fin antenna, wipers, CHMSL and a
 * cabin (dash, cluster, screen, seats, headrests, steering wheel) visible
 * through the glass. Produces per-material geometries for one LOD level.
 */

import * as THREE from 'three';
import { Shell, ATLAS, pushOriented, type ShellRes } from './shell';
import { Soup, Probe, toGeometry, vtx, type Tri } from './soup';
import { ccw, bbox, area2, type Poly2 } from './clip';
import { cellUV, regionUV, type CellName, type RegionName } from './carMaterials';
import { lampUV, normOutline, type LampRegion } from './lampArt';
import type { Design, DecalDef } from './designs';

export interface PassengerGeos {
  paint: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  detail: THREE.BufferGeometry;
  lamp: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  /** Lettering decals (both sides), null if the design has none. */
  decals: THREE.BufferGeometry | null;
  /** Steering wheel (local to its pivot) and pivot placement. */
  steering: { geo: THREE.BufferGeometry; pos: THREE.Vector3; tilt: number } | null;
  tris: number;
}

const HULL_GROUPS = ['paint', 'glass', 'gloss', 'trim', 'under', 'clad', 'chrome', 'well'];
const CELL_OF: Record<string, CellName> = {
  gloss: 'gloss',
  trim: 'satin',
  under: 'under',
  clad: 'clad',
  chrome: 'chrome',
  well: 'well',
  lampgap: 'gloss',
  cowl: 'clad',
};

/* ------------------------------------------------------------------ */
/* small geometry helpers                                              */
/* ------------------------------------------------------------------ */

/**
 * Convex CCW pieces of a simple polygon: earcut triangles merged greedily
 * across shared diagonals while the union stays convex (Hertel–Mehlhorn),
 * so convex outlines cut the skin in one pass instead of per triangle.
 */
export function convexPieces(poly: Poly2): Poly2[] {
  const p = ccw(poly);
  const v2 = p.map(([x, y]) => new THREE.Vector2(x, y));
  const faces = THREE.ShapeUtils.triangulateShape(v2, []).map((f) => {
    const t: Poly2 = [p[f[0]], p[f[1]], p[f[2]]];
    return area2(t) < 0 ? [f[0], f[2], f[1]] : [f[0], f[1], f[2]];
  });
  const convex = (loop: number[]): boolean => {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = p[loop[i]];
      const b = p[loop[(i + 1) % n]];
      const c = p[loop[(i + 2) % n]];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-12) return false;
    }
    return true;
  };
  const merge = (a: number[], b: number[]): number[] | null => {
    for (let k = 0; k < a.length; k++) {
      const u = a[k];
      const v = a[(k + 1) % a.length];
      const j = b.indexOf(v);
      if (j < 0 || b[(j + 1) % b.length] !== u) continue;
      // a: v … u (all of a starting after the shared edge), then b's vertices between u and v
      const out: number[] = [];
      for (let i = 0; i < a.length; i++) out.push(a[(k + 1 + i) % a.length]);
      for (let i = 2; i < b.length; i++) out.push(b[(j + i) % b.length]);
      return out;
    }
    return null;
  };
  const loops = faces.slice();
  let again = true;
  while (again) {
    again = false;
    for (let i = 0; i < loops.length && !again; i++)
      for (let j = i + 1; j < loops.length && !again; j++) {
        const m = merge(loops[i], loops[j]);
        if (m && convex(m)) {
          loops[i] = m;
          loops.splice(j, 1);
          again = true;
        }
      }
  }
  return loops.map((l) => l.map((i) => p[i]));
}

/** Inset a CCW polygon by d (miter join; fine for gently curved outlines). */
export function insetPoly(poly: Poly2, d: number): Poly2 {
  const p = ccw(poly);
  const n = p.length;
  const out: Poly2 = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n];
    const b = p[i];
    const c = p[(i + 1) % n];
    const e0 = [b[0] - a[0], b[1] - a[1]];
    const e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(e0[0], e0[1]) || 1;
    const l1 = Math.hypot(e1[0], e1[1]) || 1;
    const n0 = [-e0[1] / l0, e0[0] / l0];
    const n1 = [-e1[1] / l1, e1[0] / l1];
    let mx = n0[0] + n1[0];
    let my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    const cos = Math.max(0.35, mx * n0[0] + my * n0[1]);
    out.push([b[0] + (mx * d) / cos, b[1] + (my * d) / cos]);
  }
  return out;
}

/** Densify a closed polygon so no edge is longer than `step`. */
function densify(poly: Poly2, step: number): Poly2 {
  const out: Poly2 = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Rounded rectangle outline. */
export function rrect(u0: number, v0: number, u1: number, v1: number, r: number, n = 3): Poly2 {
  const out: Poly2 = [];
  const corner = (cx: number, cy: number, a0: number): void => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  corner(u1 - r, v0 + r, -Math.PI / 2);
  corner(u1 - r, v1 - r, 0);
  corner(u0 + r, v1 - r, Math.PI / 2);
  corner(u0 + r, v0 + r, Math.PI);
  return out;
}

/** BufferGeometry → Tri list, transformed, uv set to a cell (or kept). */
export function geoTris(geo: THREE.BufferGeometry, m: THREE.Matrix4 | null, cell: CellName | null, out: Tri[]): void {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const uvA = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const nm = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const cu = cell ? cellUV(cell) : null;
  for (let i = 0; i < pos.count; i += 3) {
    const t: Float64Array[] = [];
    for (let k = 0; k < 3; k++) {
      p.fromBufferAttribute(pos, i + k);
      n.fromBufferAttribute(nrm, i + k);
      if (m) p.applyMatrix4(m);
      if (nm) n.applyMatrix3(nm).normalize();
      const u = cu ? cu[0] : uvA ? uvA.getX(i + k) : 0;
      const v = cu ? cu[1] : uvA ? uvA.getY(i + k) : 0;
      t.push(vtx(p.x, p.y, p.z, n.x, n.y, n.z, u, v, 0, 0));
    }
    out.push([t[0], t[1], t[2]]);
  }
}

const M4 = new THREE.Matrix4();
const QQ = new THREE.Quaternion();
const EE = new THREE.Euler();
function mat(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return M4.clone().compose(new THREE.Vector3(x, y, z), QQ.setFromEuler(EE.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/** Rounded box (extruded rounded rectangle with bevel), centred. */
export function rbox(w: number, h: number, d: number, r: number, bevel = 0.01, seg = 3): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const x0 = -w / 2 + bevel;
  const y0 = -h / 2 + bevel;
  const ww = w - 2 * bevel;
  const hh = h - 2 * bevel;
  const rr = Math.max(0.0005, Math.min(r, ww / 2 - 0.0005, hh / 2 - 0.0005));
  s.moveTo(x0 + rr, y0);
  s.lineTo(x0 + ww - rr, y0);
  s.quadraticCurveTo(x0 + ww, y0, x0 + ww, y0 + rr);
  s.lineTo(x0 + ww, y0 + hh - rr);
  s.quadraticCurveTo(x0 + ww, y0 + hh, x0 + ww - rr, y0 + hh);
  s.lineTo(x0 + rr, y0 + hh);
  s.quadraticCurveTo(x0, y0 + hh, x0, y0 + hh - rr);
  s.lineTo(x0, y0 + rr);
  s.quadraticCurveTo(x0, y0, x0 + rr, y0);
  const depth = Math.max(0.001, d - 2 * bevel);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.95, bevelSegments: seg, curveSegments: seg });
  g.translate(0, 0, -depth / 2);
  // ExtrudeGeometry is already non-indexed (toNonIndexed would only warn)
  const ng = g.index ? g.toNonIndexed() : g;
  ng.computeVertexNormals();
  smoothByAngle(ng, 50);
  return ng;
}

/** Average normals of coincident vertices within a crease angle. */
export function smoothByAngle(geo: THREE.BufferGeometry, deg: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const fn: THREE.Vector3[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let f = 0; f < n / 3; f++) {
    a.fromBufferAttribute(pos, f * 3);
    b.fromBufferAttribute(pos, f * 3 + 1);
    c.fromBufferAttribute(pos, f * 3 + 2);
    const v = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    fn.push(v.lengthSq() > 0 ? v.normalize() : v);
  }
  const key = (i: number): string => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const map = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = key(i);
    const l = map.get(k);
    if (l) l.push(i);
    else map.set(k, [i]);
  }
  const cosT = Math.cos((deg * Math.PI) / 180);
  const out = new Float32Array(n * 3);
  const acc = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const f = fn[Math.floor(i / 3)];
    acc.set(0, 0, 0);
    for (const j of map.get(key(i))!) {
      const o = fn[Math.floor(j / 3)];
      if (o.dot(f) >= cosT) acc.add(o);
    }
    if (acc.lengthSq() === 0) acc.copy(f);
    acc.normalize();
    out[i * 3] = acc.x;
    out[i * 3 + 1] = acc.y;
    out[i * 3 + 2] = acc.z;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

/* ------------------------------------------------------------------ */
/* dresser                                                             */
/* ------------------------------------------------------------------ */

type End = 'front' | 'rear';

class Dresser {
  readonly shell: Shell;
  readonly d: Design;
  readonly res: ShellRes;
  probe!: Probe;
  /** Mirrored (+x half) lists per material. */
  readonly paint: Tri[] = [];
  readonly detail: Tri[] = [];
  readonly lamp: Tri[] = [];
  /** Non-mirrored lists. */
  readonly detailSolo: Tri[] = [];
  readonly plate: Tri[] = [];
  readonly decal: Tri[] = [];
  steering: PassengerGeos['steering'] = null;
  private readonly tmp = new THREE.Vector3();
  /** Plain boxes instead of rounded ones (cabin parts below hero detail). */
  private plain = false;

  constructor(design: Design, res: ShellRes) {
    this.d = design;
    this.res = res;
    this.shell = new Shell(design.shell, res);
  }

  get soup(): Soup {
    return this.shell.soup;
  }

  /** Rounded box with LOD-appropriate bevels (plain box at lod1). */
  box(w: number, h: number, d: number, r: number, bevel = 0.01, seg = 3): THREE.BufferGeometry {
    if (this.res === 'lod1' || this.plain) return new THREE.BoxGeometry(w, h, d).toNonIndexed();
    return rbox(w, h, d, r, bevel, this.res === 'hero' ? Math.min(seg, 2) : 1);
  }

  /* --- projections --- */

  private axis(end: End): { z: number; Rc: number; sgn: number } {
    const dr = this.d.dress;
    return end === 'front'
      ? { z: dr.axisF, Rc: this.shell.zF - dr.axisF, sgn: 1 }
      : { z: dr.axisR, Rc: dr.axisR - this.shell.zR, sgn: -1 };
  }

  /** Cylindrical end projection (u = arc metres from the centreline at the tip radius, y). */
  endProj(end: End): (a: Float64Array) => [number, number] | null {
    const { z: za, Rc, sgn } = this.axis(end);
    return (a) => {
      const dz = (a[2] - za) * sgn;
      if (dz < 0.02) return null;
      const th = Math.atan2(a[0], dz);
      const dot = a[3] * Math.sin(th) + a[5] * sgn * Math.cos(th);
      if (dot < 0.08) return null;
      return [th * Rc, a[1]];
    };
  }

  endRay(end: End, u: number, y: number): { o: THREE.Vector3; d: THREE.Vector3 } {
    const { z: za, Rc, sgn } = this.axis(end);
    const th = u / Rc;
    return { o: new THREE.Vector3(0, y, za), d: new THREE.Vector3(Math.sin(th), 0, Math.cos(th) * sgn) };
  }

  sideProj = (a: Float64Array): [number, number] | null => (a[3] > 0.25 && a[0] > 0.2 ? [a[2], a[1]] : null);
  sideProjStrict = (a: Float64Array): [number, number] | null => (a[3] > 0.7 && a[0] > 0.2 ? [a[2], a[1]] : null);
  topProj = (a: Float64Array): [number, number] | null => (a[4] > 0.3 ? [a[2], a[0]] : null);

  hitEnd(end: End, u: number, y: number): { p: THREE.Vector3; n: THREE.Vector3 } | null {
    const r = this.endRay(end, u, y);
    return this.probe.cast(r.o, r.d, 4);
  }
  hitSide(z: number, y: number): { p: THREE.Vector3; n: THREE.Vector3 } | null {
    return this.probe.cast(new THREE.Vector3(2, y, z), new THREE.Vector3(-1, 0, 0), 3);
  }
  hitTop(z: number, x: number): { p: THREE.Vector3; n: THREE.Vector3 } | null {
    return this.probe.cast(new THREE.Vector3(x, 3, z), new THREE.Vector3(0, -1, 0), 4);
  }

  /* --- operations --- */

  /** Move the part of the skin inside `outline` (in projection `proj`) into group `into` (or drop it). */
  cutTo(proj: (a: Float64Array) => [number, number] | null, outline: Poly2, into: string | null, from = ['paint', 'clad', 'gloss', 'trim', 'under']): void {
    this.soup.cut(from, proj, convexPieces(outline), into);
  }

  /** Lamp unit: cut into the skin with a shut-line gap; uv into the lamp atlas region. */
  lampCut(proj: (a: Float64Array) => [number, number] | null, outline: Poly2, region: LampRegion, gap = 0.0035): void {
    const { bb } = normOutline(outline);
    if (this.res === 'hero') {
      // shut-line gap ring around the lens (hero only: sub-pixel further away)
      this.cutTo(proj, outline, 'lampgap');
      this.soup.cut(['lampgap'], proj, convexPieces(insetPoly(outline, gap)), 'lampTmp');
    } else this.cutTo(proj, outline, 'lampTmp');
    for (const t of this.soup.list('lampTmp')) {
      for (const v of t) {
        const p = proj(v);
        if (!p) continue;
        const uv = lampUV(region, (p[0] - bb[0]) / (bb[2] - bb[0]), (p[1] - bb[1]) / (bb[3] - bb[1]));
        v[6] = uv[0];
        v[7] = uv[1];
      }
      this.lamp.push(t);
    }
    this.soup.groups.set('lampTmp', []);
  }

  /** Recessed opening: drop the skin, add walls (cell) and a floor patch (pattern region). */
  recess(end: End, outline: Poly2, depth: number, wallCell: CellName, floor: { region: RegionName; scale: [number, number] } | CellName, into: Tri[] = this.detail): void {
    const proj = this.endProj(end);
    // sample the surface along the outline BEFORE cutting (probe holds the original skin)
    const ring = densify(ccw(outline), this.res === 'hero' ? 0.012 : 0.03);
    const pts = ring.map(([u, y]) => this.hitEnd(end, u, y));
    this.cutTo(proj, outline, null);
    // centroid for wall orientation
    const cen = new THREE.Vector3();
    let cn = 0;
    for (const h of pts) if (h) {
      cen.add(h.p);
      cn++;
    }
    if (!cn) return;
    cen.multiplyScalar(1 / cn);
    const deep = (h: { p: THREE.Vector3; n: THREE.Vector3 }): THREE.Vector3 => h.p.clone().addScaledVector(h.n, -depth);
    const cu = cellUV(wallCell);
    for (let i = 0; i < ring.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % ring.length];
      if (!a || !b) continue;
      // skip the centreline edge (mirror seam)
      if (Math.abs(ring[i][0]) < 1e-6 && Math.abs(ring[(i + 1) % ring.length][0]) < 1e-6) continue;
      const da = deep(a);
      const db = deep(b);
      const nrm = new THREE.Vector3().subVectors(b.p, a.p).cross(new THREE.Vector3().subVectors(da, a.p)).normalize();
      if (nrm.dot(new THREE.Vector3().subVectors(cen, a.p)) < 0) nrm.negate();
      const V = (p: THREE.Vector3): Float64Array => vtx(p.x, p.y, p.z, nrm.x, nrm.y, nrm.z, cu[0], cu[1], 0, 0);
      pushOriented(into, V(a.p), V(b.p), V(da), this.tmp);
      pushOriented(into, V(b.p), V(db), V(da), this.tmp);
    }
    // floor: grid inside the outline, mapped onto the surface and pushed in
    const bb = bbox(outline);
    const tris = gridIn(outline, this.res === 'hero' ? 0.04 : 0.08);
    const cache = new Map<string, Float64Array | null>();
    const mapV = (u: number, y: number): Float64Array | null => {
      const k = `${u.toFixed(5)},${y.toFixed(5)}`;
      if (cache.has(k)) return cache.get(k)!;
      const h = this.hitEnd(end, u, y);
      let v: Float64Array | null = null;
      if (h) {
        const p = deep(h);
        let uv: [number, number];
        if (typeof floor === 'string') uv = cellUV(floor);
        else uv = regionUV(floor.region, (u - bb[0]) / floor.scale[0], (y - bb[1]) / floor.scale[1]);
        v = vtx(p.x, p.y, p.z, h.n.x, h.n.y, h.n.z, uv[0], uv[1], 0, 0);
      }
      cache.set(k, v);
      return v;
    };
    for (const t of tris) {
      const vs = t.map(([u, y]) => mapV(u, y));
      if (vs.some((v) => !v)) continue;
      pushOriented(into, new Float64Array(vs[0]!), new Float64Array(vs[1]!), new Float64Array(vs[2]!), this.tmp);
    }
  }

  /** Re-uv triangles moved into a palette group. */
  private cellize(list: Tri[], cell: CellName): void {
    const [u, v] = cellUV(cell);
    for (const t of list)
      for (const a of t) {
        a[6] = u;
        a[7] = v;
      }
  }

  /* --- features --- */

  dress(): void {
    const d = this.d.dress;
    const sh = this.shell;
    this.probe = new Probe(sh.allTris(['paint', 'glass', 'gloss', 'trim', 'clad', 'under', 'chrome']));
    const front = this.endProj('front');
    const rear = this.endProj('rear');
    // lower black bumper sections (exact horizontal split lines)
    this.cutTo(front, [[-0.01, -0.2], [2.2, -0.2], [2.2, d.frontLowerY], [-0.01, d.frontLowerY]], 'clad', ['paint']);
    this.cutTo(rear, [[-0.01, -0.2], [2.2, -0.2], [2.2, d.rearLowerY], [-0.01, d.rearLowerY]], 'clad', ['paint']);
    // cowl panel (black plastic strip ahead of the windshield base)
    const cz = sh.spec.windshield[1];
    const cw = this.shell.spec.W * 0.34;
    this.cutTo(this.topProj, [[cz - 0.002, -0.01], [cz + 0.05, -0.01], [cz + 0.05, cw], [cz - 0.002, cw]], 'cowl', ['paint']);
    // pickup bed: soft black tonneau cover between the bed rails
    if (d.tonneau) {
      const tx = this.shell.spec.W / 2 - 0.075;
      this.cutTo(this.topProj, [[d.tonneau[0], -0.01], [d.tonneau[1], -0.01], [d.tonneau[1], tx], [d.tonneau[0], tx]], 'clad', ['paint']);
    }
    // lamps
    this.lampCut(front, d.headlamp.outline, 'front');
    this.lampCut(rear, d.taillamp.outline, 'rear');
    if (d.chmsl) {
      const c = d.chmsl;
      const h = this.shell.spec.top.at(c.z);
      void h;
      this.lampCut(this.topProj, rrect(c.z - 0.012, 0, c.z + 0.012, c.w / 2, 0.004), 'chmsl', 0.002);
    }
    // side markers: amber at the front corners, red at the rear corners
    const zF = sh.zF;
    const zR = sh.zR;
    this.lampCut(this.sideProjStrict, rrect(zF - 0.33, 0.56, zF - 0.26, 0.582, 0.008), 'markerAmber', 0.002);
    this.lampCut(this.sideProjStrict, rrect(zR + 0.2, 0.56, zR + 0.28, 0.585, 0.008), 'markerRed', 0.002);
    // grille + intakes (recessed)
    const gb = bbox(d.grille);
    this.recess('front', d.grille, 0.045, 'gloss', { region: d.grillePattern, scale: [1.2, Math.max(0.2, gb[3] - gb[1])] });
    for (const it of d.intakes) {
      const ib = bbox(it);
      this.recess('front', it, 0.035, 'gloss', { region: 'grilleMesh', scale: [Math.max(0.2, ib[2] - ib[0]), Math.max(0.1, ib[3] - ib[1])] });
    }
    // rear plate recess + plate (non-mirrored plate)
    this.rearPlate();
    this.frontPlate();
    this.mirrors();
    if (this.res !== 'lod1') {
      this.handles();
      this.antenna();
      if (this.res === 'hero') this.wipers();
      this.cabin();
    }
    // hull groups that render with the detail material
    for (const g of HULL_GROUPS) {
      const cell = CELL_OF[g];
      if (!cell) continue;
      const l = this.soup.list(g);
      this.cellize(l, cell);
    }
    for (const g of ['lampgap', 'cowl']) this.cellize(this.soup.list(g), CELL_OF[g]);
    for (const dd of d.decals ?? []) this.sideDecal(dd);
  }

  /** Conform a lettering decal to both body sides (u flipped on +x so text reads front-to-back correctly). */
  private sideDecal(dd: DecalDef): void {
    const cell = this.res === 'hero' ? 0.05 : 0.1;
    const nz = Math.max(2, Math.ceil((dd.z[1] - dd.z[0]) / cell));
    const ny = Math.max(2, Math.ceil((dd.y[1] - dd.y[0]) / cell));
    const grid: Array<Array<{ p: THREE.Vector3; n: THREE.Vector3; u: number; v: number } | null>> = [];
    for (let i = 0; i <= nz; i++) {
      const row: Array<{ p: THREE.Vector3; n: THREE.Vector3; u: number; v: number } | null> = [];
      for (let j = 0; j <= ny; j++) {
        const z = dd.z[0] + ((dd.z[1] - dd.z[0]) * i) / nz;
        const y = dd.y[0] + ((dd.y[1] - dd.y[0]) * j) / ny;
        const h = this.hitSide(z, y);
        row.push(h ? { p: h.p.clone().addScaledVector(h.n, 0.0025), n: h.n, u: i / nz, v: dd.v[0] + ((dd.v[1] - dd.v[0]) * j) / ny } : null);
      }
      grid.push(row);
    }
    for (const side of [1, -1]) {
      const V = (g: { p: THREE.Vector3; n: THREE.Vector3; u: number; v: number }): Float64Array =>
        vtx(g.p.x * side, g.p.y, g.p.z, g.n.x * side, g.n.y, g.n.z, side > 0 ? 1 - g.u : g.u, 1 - g.v, 0, 0);
      for (let i = 0; i < nz; i++)
        for (let j = 0; j < ny; j++) {
          const a = grid[i][j];
          const b = grid[i + 1][j];
          const c = grid[i + 1][j + 1];
          const e = grid[i][j + 1];
          if (!a || !b || !c || !e) continue;
          pushOriented(this.decal, V(a), V(b), V(c), this.tmp);
          pushOriented(this.decal, V(a), V(c), V(e), this.tmp);
        }
    }
  }

  private rearPlate(): void {
    const d = this.d.dress;
    const w = 0.345;
    const h = 0.185;
    const y = d.plateR;
    const c = this.hitEnd('rear', 0, y);
    if (!c) return;
    // flat recess floor 2.2 cm behind the surface centre; walls from the skin down to it
    const outline = rrect(-0.001, y - h / 2, w / 2, y + h / 2, 0.02);
    const ring = densify(ccw(outline), this.res === 'hero' ? 0.01 : 0.03);
    const zFloor = c.p.z + 0.022;
    const pts = ring.map(([u, yy]) => this.hitEnd('rear', u, yy));
    this.cutTo(this.endProj('rear'), outline, null);
    const nrmOut = new THREE.Vector3(0, 0, -1);
    const bl = ATLAS.blank;
    for (let i = 0; i < ring.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % ring.length];
      if (!a || !b) continue;
      if (Math.abs(ring[i][0]) < 1e-6 && Math.abs(ring[(i + 1) % ring.length][0]) < 1e-6) continue;
      const da = new THREE.Vector3(a.p.x, a.p.y, zFloor);
      const db = new THREE.Vector3(b.p.x, b.p.y, zFloor);
      const nrm = new THREE.Vector3().subVectors(b.p, a.p).cross(new THREE.Vector3(0, 0, 1)).normalize();
      if (nrm.dot(new THREE.Vector3(-a.p.x, y - a.p.y, 0)) < 0) nrm.negate();
      const V = (p: THREE.Vector3): Float64Array => vtx(p.x, p.y, p.z, nrm.x, nrm.y, nrm.z, bl[0], bl[1], 0, 0);
      pushOriented(this.paint, V(a.p), V(b.p), V(da), this.tmp);
      pushOriented(this.paint, V(b.p), V(db), V(da), this.tmp);
    }
    // floor
    const fl = rrect(-0.001, y - h / 2, w / 2, y + h / 2, 0.02);
    const cen = [0.0, y];
    for (let i = 0; i < fl.length; i++) {
      const a = fl[i];
      const b = fl[(i + 1) % fl.length];
      const P = (q: number[]): Float64Array => vtx(q[0], q[1], zFloor, nrmOut.x, nrmOut.y, nrmOut.z, bl[0], bl[1], 0, 0);
      pushOriented(this.paint, P(cen), P(a), P(b), this.tmp);
    }
    // plate (full width, non-mirrored), 6 mm proud of the floor
    this.plateQuad(new THREE.Vector3(0, y, zFloor - 0.006), Math.PI, 0.33, 0.165);
    // plate lamps (tiny) and the trunk-release / camera strip above
    const cam = new THREE.Matrix4().compose(new THREE.Vector3(0.0, y + h / 2 + 0.012, c.p.z - 0.004), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    geoTris(this.box(0.14, 0.02, 0.02, 0.008, 0.004, 2), cam, 'chrome', this.detail);
  }

  private frontPlate(): void {
    const d = this.d.dress;
    const c = this.hitEnd('front', 0, d.plateF);
    if (!c) return;
    const zP = c.p.z + 0.03;
    // black bracket behind the plate
    geoTris(this.box(0.32, 0.15, 0.03, 0.01, 0.004, 2), mat(0.0, d.plateF, zP - 0.018), 'frame', this.detail);
    this.plateQuad(new THREE.Vector3(0, d.plateF, zP), 0, 0.33, 0.165);
  }

  /** Plate quad facing +z (ry = 0) or −z (ry = π); stored non-mirrored. */
  private plateQuad(c: THREE.Vector3, ry: number, w: number, h: number): void {
    const s = Math.cos(ry) > 0 ? 1 : -1;
    const n = [0, 0, s];
    const P = (dx: number, dy: number, u: number, v: number): Float64Array =>
      vtx(c.x + dx * s, c.y + dy, c.z, n[0], n[1], n[2], u, v, 0, 0);
    const a = P(-w / 2, -h / 2, 0, 0);
    const b = P(w / 2, -h / 2, 1, 0);
    const cc = P(w / 2, h / 2, 1, 1);
    const dd = P(-w / 2, h / 2, 0, 1);
    pushOriented(this.plate, a, b, cc, this.tmp);
    pushOriented(this.plate, new Float64Array(a), new Float64Array(cc), dd, this.tmp);
  }

  private mirrors(): void {
    const d = this.d.dress;
    const s = this.shell.spec;
    const z = d.mirrorZ;
    const yb = s.belt.at(z);
    const hit = this.hitSide(z, yb + 0.02);
    if (!hit) return;
    const hero = this.res === 'hero';
    // housing: superelliptic section swept from a flat rear face (glass) into a domed nose
    const x0 = hit.p.x + 0.035;
    const wx = 0.205;
    const hy = 0.128;
    const depth = 0.105;
    const yc = yb + 0.085;
    const zBack = z - 0.075;
    const nu = hero ? 22 : 12;
    const nd = hero ? 7 : 4;
    const ring = (t: number): Array<[number, number, number]> => {
      // t = 0 at the rear face, 1 at the nose tip; section shrinks toward the nose
      const sc = Math.pow(Math.max(0, 1 - Math.pow(t, 2.4)), 1 / 2.4);
      const pts: Array<[number, number, number]> = [];
      for (let i = 0; i < nu; i++) {
        const a = (i / nu) * Math.PI * 2;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const e = 2 / 3.2;
        let px = Math.sign(c) * Math.pow(Math.abs(c), e) * (wx / 2);
        let py = Math.sign(sn) * Math.pow(Math.abs(sn), e) * (hy / 2);
        // outer end a little shorter in height (tapered, like real housings), inner end tucked
        py *= 1 - 0.18 * Math.max(0, px / (wx / 2));
        px *= sc;
        py *= sc;
        // nose sweeps outward-forward: the outer end leads
        const zz = zBack + t * depth * (0.75 + 0.25 * (0.5 + px / wx));
        pts.push([x0 + wx / 2 + px, yc + py - t * 0.01, zz]);
      }
      return pts;
    };
    const rings: Array<Array<[number, number, number]>> = [];
    for (let j = 0; j <= nd; j++) rings.push(ring(j / nd));
    const pos: number[] = [];
    const idx: number[] = [];
    for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
    const tipI = pos.length / 3;
    const tip = rings[nd].reduce((acc, p) => [acc[0] + p[0] / nu, acc[1] + p[1] / nu, acc[2] + p[2] / nu], [0, 0, 0]);
    pos.push(tip[0], tip[1], tip[2] + 0.004);
    for (let j = 0; j < nd; j++)
      for (let i = 0; i < nu; i++) {
        const a = j * nu + i;
        const b = j * nu + ((i + 1) % nu);
        const c = (j + 1) * nu + i;
        const e = (j + 1) * nu + ((i + 1) % nu);
        idx.push(a, c, b, b, c, e);
      }
    for (let i = 0; i < nu; i++) idx.push(nd * nu + i, tipI, nd * nu + ((i + 1) % nu));
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    hg.setIndex(idx);
    hg.computeVertexNormals();
    const housing: Tri[] = [];
    geoTris(hg, null, null, housing);
    for (const t of housing) this.pushTriOut(this.paint, t, [x0 + wx / 2, yc, zBack + depth * 0.3]);
    // rear face: black rim ring + mirror glass, slightly recessed
    const back = rings[0];
    const cen: [number, number, number] = [x0 + wx / 2, yc, zBack];
    const rimIn = back.map((p) => [cen[0] + (p[0] - cen[0]) * 0.9, cen[1] + (p[1] - cen[1]) * 0.86, zBack + 0.006] as [number, number, number]);
    const nb = [0, 0, -1];
    const cs = cellUV('satin');
    const cm = cellUV('mirror');
    const V = (p: [number, number, number], c: [number, number]): Float64Array => vtx(p[0], p[1], p[2], nb[0], nb[1], nb[2], c[0], c[1], 0, 0);
    for (let i = 0; i < nu; i++) {
      const j = (i + 1) % nu;
      pushOriented(this.detail, V(back[i], cs), V(back[j], cs), V(rimIn[i], cs), this.tmp);
      pushOriented(this.detail, V(back[j], cs), V(rimIn[j], cs), V(rimIn[i], cs), this.tmp);
      pushOriented(this.detail, V([cen[0], cen[1], zBack + 0.006], cm), V(rimIn[i], cm), V(rimIn[j], cm), this.tmp);
    }
    // black sail / arm from the door (front corner of the side glass) to the housing
    geoTris(this.box(0.09, 0.05, 0.12, 0.018, 0.01, hero ? 3 : 2), mat(hit.p.x + 0.02, yb + 0.03, z - 0.02, 0, 0, -0.12), 'satin', this.detail);
    geoTris(this.box(0.07, 0.035, 0.06, 0.012, 0.008, 2), mat(x0 + 0.02, yb + 0.055, zBack + 0.04, 0, 0, -0.45), 'satin', this.detail);
    // indicator repeater strip on the housing's lower outer edge
    const repT: Tri[] = [];
    // a thin amber light guide set into the nose, just above the housing's lower edge
    geoTris(this.box(0.1, 0.009, 0.02, 0.004, 0.002, 2), mat(x0 + wx * 0.62, yc - hy * 0.36, zBack + depth * 0.72, 0, 0.35, 0), null, repT);
    const [ru, rv] = lampUV('repeater', 0.5, 0.5);
    for (const t of repT) for (const v of t) {
      v[6] = ru;
      v[7] = rv;
    }
    this.lamp.push(...repT);
    this.blankUV(this.paint);
  }

  /** Push a triangle oriented away from `c` (closed convex-ish parts with averaged normals). */
  private pushTriOut(list: Tri[], t: Tri, c: [number, number, number]): void {
    const mx = (t[0][0] + t[1][0] + t[2][0]) / 3 - c[0];
    const my = (t[0][1] + t[1][1] + t[2][1]) / 3 - c[1];
    const mz = (t[0][2] + t[1][2] + t[2][2]) / 3 - c[2];
    const nx = t[0][3] + t[1][3] + t[2][3];
    const ny = t[0][4] + t[1][4] + t[2][4];
    const nz = t[0][5] + t[1][5] + t[2][5];
    if (nx * mx + ny * my + nz * mz < 0)
      for (const v of t) {
        v[3] = -v[3];
        v[4] = -v[4];
        v[5] = -v[5];
      }
    pushOriented(list, t[0], t[1], t[2], this.tmp);
  }

  private blankUV(list: Tri[]): void {
    const bl = ATLAS.blank;
    for (const t of list) for (const v of t) if (v[6] === 0 && v[7] === 0) {
      v[6] = bl[0];
      v[7] = bl[1];
    }
  }

  private handles(): void {
    const d = this.d.dress;
    for (const z of d.handles) {
      const hit = this.hitSide(z, d.handleY);
      if (!hit) continue;
      const n = hit.n;
      const ry = Math.atan2(n.z, n.x);
      // pocket (dark, slightly inset) + body-colour pull handle
      geoTris(this.box(0.012, 0.05, 0.2, 0.006, 0.003, 2), mat(hit.p.x - 0.002, hit.p.y - 0.004, hit.p.z, 0, -ry, 0), 'satin', this.detail);
      const hg = this.box(0.022, 0.03, 0.19, 0.012, 0.007, 3);
      geoTris(hg, mat(hit.p.x + 0.008, hit.p.y, hit.p.z, 0, -ry, 0), null, this.paint);
    }
    this.blankUV(this.paint);
  }

  private antenna(): void {
    const d = this.d.dress;
    if (d.finZ === null) return;
    const hit = this.hitTop(d.finZ, 0.0005);
    if (!hit) return;
    const s = new THREE.Shape();
    s.moveTo(-0.09, 0);
    s.quadraticCurveTo(0.02, 0.0, 0.07, 0.0);
    s.quadraticCurveTo(0.075, 0.035, 0.045, 0.06);
    s.quadraticCurveTo(-0.02, 0.055, -0.09, 0.0);
    const hero = this.res === 'hero';
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: hero ? 3 : 1, curveSegments: hero ? 6 : 3 });
    g.translate(0, 0, -0.01);
    const ng = g.index ? g.toNonIndexed() : g;
    ng.computeVertexNormals();
    smoothByAngle(ng, 60);
    // shape x → car z (forward), so rotate about y by −90°
    const half: Tri[] = [];
    geoTris(ng, mat(0, hit.p.y - 0.004, d.finZ, 0, -Math.PI / 2, 0), null, half);
    // keep only the +x half (mirrored later)
    const keep = half.filter((t) => t[0][0] + t[1][0] + t[2][0] >= 0);
    this.cellize(keep, 'gloss');
    this.detail.push(...keep);
  }

  private wipers(): void {
    const s = this.shell.spec;
    const cz = s.windshield[1];
    // two parked blades lying along the windshield base
    for (const [x0, x1] of [[0.04, 0.62]] as Array<[number, number]>) {
      const n = 10;
      let prev: { p: THREE.Vector3; n: THREE.Vector3 } | null = null;
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        const zz = cz - 0.075 - (i / n) * 0.015;
        const h = this.hitTop(zz, x);
        if (h && prev) {
          const mid = prev.p.clone().add(h.p).multiplyScalar(0.5).addScaledVector(h.n, 0.012);
          const len = prev.p.distanceTo(h.p);
          const dir = new THREE.Vector3().subVectors(h.p, prev.p).normalize();
          const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
          const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
          geoTris(new THREE.BoxGeometry(len + 0.004, 0.012, 0.018), m, 'wiper', this.detail);
        }
        prev = h;
      }
    }
  }

  private cabin(): void {
    const d = this.d.dress;
    const s = this.shell.spec;
    const cow = d.cowl;
    const belt = s.belt.at(cow - 0.3);
    const floor = s.bottom.at(0) + 0.1;
    const solo = this.detailSolo;
    const hero = this.res === 'hero';
    const b = hero ? 0.02 : 0.012;
    this.plain = !hero;
    // dashboard: main slab under the windshield + upper pad
    geoTris(this.box(1.56, 0.2, 0.62, 0.06, b, hero ? 3 : 2), mat(0, belt - 0.06, cow - 0.3), 'cabin', solo);
    geoTris(this.box(1.5, 0.06, 0.4, 0.03, b * 0.6, hero ? 3 : 2), mat(0, belt + 0.035, cow - 0.42), 'cabinMid', solo);
    // driver cluster hood + centre screen (driver on the +x / left side)
    geoTris(this.box(0.34, 0.1, 0.16, 0.03, 0.01, 2), mat(0.37, belt + 0.07, cow - 0.6, -0.2), 'cabin', solo);
    if (hero) {
      const scr: Tri[] = [];
      geoTris(this.box(0.25, 0.14, 0.02, 0.01, 0.004, 2), mat(0.02, belt + 0.12, cow - 0.55, -0.15), null, scr);
      const [u0, v0] = regionUV('screen', 0.5, 0.5);
      for (const t of scr) for (const v of t) {
        v[6] = u0;
        v[7] = v0;
      }
      solo.push(...scr);
      geoTris(this.box(0.3, 0.12, 0.02, 0.01, 0.004, 2), mat(0.37, belt + 0.06, cow - 0.67, -0.25), 'screen', solo);
    }
    // centre console
    this.plain = true;
    geoTris(this.box(0.26, 0.28, 0.95, 0.04, b, 2), mat(0, floor + 0.18, cow - 0.95), 'cabin', solo);
    this.plain = !hero;
    // seats: cushion, backrest, headrest per seat
    const rows = d.seatRows;
    for (let r = 0; r < rows.length; r++) {
      const zs = rows[r];
      const seats = r === 0 ? [0.37, -0.37] : [0.38, 0, -0.38];
      // keep the seat inside the greenhouse: headrest tops 7 cm under the roof / backlight
      const zh = zs - 0.27;
      const room = s.top.at(zh) - 0.07 - (floor + 0.93 + 0.085);
      const dy = Math.min(0, room);
      for (const x of seats) {
        const w = r === 0 ? 0.5 : 0.42;
        this.plain = true;
        geoTris(this.box(w, 0.14, 0.5, 0.06, b, 2), mat(x, floor + 0.2, zs + 0.1), 'seat', solo);
        this.plain = !hero;
        geoTris(this.box(w * 0.96, 0.62 + dy, 0.13, 0.07, b, 2), mat(x, floor + 0.55 + dy / 2, zs - 0.18, -0.2), 'seat', solo);
        if (r === 0 || x !== 0) geoTris(this.box(0.25, 0.17, 0.09, 0.05, b * 0.8, 2), mat(x, floor + 0.93 + dy, zs - 0.27, -0.12), 'seat', solo);
      }
    }
    // rear parcel shelf (notchbacks) / cargo cover ahead of a near-vertical hatch
    {
      const [b0, b1] = s.backlight;
      const zs = b1 - b0 < 0.3 ? Math.min(b0, b1) + 0.35 : (b0 + b1) / 2 - 0.12;
      const ys = s.belt.at(zs) - 0.03;
      const hw = this.shell.sideX(zs, ys) - 0.07;
      geoTris(this.box(hw * 2, 0.03, 0.36, 0.02, 0.008, 1), mat(0, ys, zs), 'cabin', solo);
    }
    this.plain = false;
    // inner door cards / headliner: dark liner just inside the greenhouse + upper doors
    this.liner();
    // rear-view mirror
    geoTris(this.box(0.24, 0.065, 0.03, 0.02, 0.006, 2), mat(0, s.top.at(s.windshield[0] + 0.08) - 0.09, s.windshield[0] + 0.08), 'cabin', solo);
    // steering wheel (own object, rotates): rim torus + hub + spokes
    if (hero || this.res === 'lod0') {
      const parts: Tri[] = [];
      const tor = new THREE.TorusGeometry(0.185, 0.017, hero ? 10 : 6, hero ? 36 : 18);
      geoTris(tor, null, 'cabin', parts);
      geoTris(this.box(0.12, 0.09, 0.05, 0.03, 0.01, 2), mat(0, -0.01, -0.01), 'cabinMid', parts);
      for (const a of [Math.PI / 2 + 0.05, -Math.PI / 2 - 0.05, Math.PI]) {
        geoTris(new THREE.BoxGeometry(0.15, 0.03, 0.02), mat(Math.cos(a) * 0.1, Math.sin(a) * 0.1, -0.005, 0, 0, a), 'cabin', parts);
      }
      geoTris(new THREE.CylinderGeometry(0.03, 0.035, 0.32, 8), mat(0, 0, -0.17, Math.PI / 2), 'cabin', parts);
      this.steering = {
        geo: toGeometry(parts, false),
        pos: new THREE.Vector3(0.37, belt + 0.0, cow - 0.42),
        tilt: -0.42,
      };
    }
  }

  /** Inner shell: hull triangles of the greenhouse + upper doors, flipped and pushed inward. */
  private liner(): void {
    const s = this.shell.spec;
    const out: Tri[] = [];
    const cu = cellUV('headliner');
    const cd = cellUV('cabinMid');
    // built from the coarse shell: it lies inside the finer skin, and the
    // liner is only ever seen dimly through tinted glass
    const coarse = coarseShell(this.d);
    for (const g of ['paint', 'gloss', 'trim', 'chrome']) {
      for (const t of coarse.soup.list(g)) {
        const cz = (t[0][2] + t[1][2] + t[2][2]) / 3;
        const cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
        if (cz < s.backlight[0] - 0.05 || cz > s.windshield[1] + 0.05) continue;
        if (cy < s.bulge.at(cz) + 0.05) continue;
        // rear-facing (tailgate) pieces sit deeper: the coarse shell strays
        // further from the fine skin there and would poke through the hatch glass
        const nz = (t[0][5] + t[1][5] + t[2][5]) / 3;
        const inset = nz < -0.5 ? 0.05 : 0.012;
        const nt = t.map((v) => {
          const a = new Float64Array(v);
          a[0] -= v[3] * inset;
          a[1] -= v[4] * inset;
          a[2] -= v[5] * inset;
          a[3] = -v[3];
          a[4] = -v[4];
          a[5] = -v[5];
          const c = cy > s.belt.at(cz) + 0.15 ? cu : cd;
          a[6] = c[0];
          a[7] = c[1];
          return a;
        });
        out.push([nt[0], nt[2], nt[1]]);
      }
    }
    // the liner is symmetric: mirrored with the detail list
    this.detail.push(...out);
  }

  pack(): PassengerGeos {
    const soup = this.soup;
    const sp = this.shell.spec;
    const paint = [...soup.list('paint'), ...this.paint];
    const detail: Tri[] = [];
    for (const g of ['gloss', 'trim', 'under', 'clad', 'chrome', 'well', 'lampgap', 'cowl']) detail.push(...soup.list(g));
    detail.push(...this.detail);
    const solo = this.detailSolo;
    // mirror the +x antenna half into the solo list explicitly
    const lampG = toGeometry(this.lamp, true);
    const detailG = mergeTwo(toGeometry(detail, true), toGeometry(solo, solo === this.detailSolo ? false : true));
    const tris =
      (paint.length + soup.list('glass').length + detail.length + this.lamp.length) * 2 + solo.length + this.plate.length;
    return {
      paint: toGeometry(paint, true),
      glass: toGeometry(soup.list('glass'), true),
      detail: detailG,
      lamp: lampG,
      plate: toGeometry(this.plate, false),
      decals: this.decal.length ? toGeometry(this.decal, false) : null,
      steering: this.steering,
      tris,
    };
  }
}

function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'uv1']) {
    const A = a.getAttribute(name) as THREE.BufferAttribute;
    const B = b.getAttribute(name) as THREE.BufferAttribute;
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array as Float32Array, 0);
    arr.set(B.array as Float32Array, A.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, A.itemSize));
  }
  out.computeBoundingSphere();
  return out;
}

/** Triangulate the inside of an outline with a regular grid (for conforming patches). */
function gridIn(outline: Poly2, cell: number): Array<Array<[number, number]>> {
  const pieces = convexPieces(outline);
  const bb = bbox(outline);
  const s = new Soup();
  const nu = Math.max(1, Math.ceil((bb[2] - bb[0]) / cell));
  const nv = Math.max(1, Math.ceil((bb[3] - bb[1]) / cell));
  const du = (bb[2] - bb[0]) / nu;
  const dv = (bb[3] - bb[1]) / nv;
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u0 = bb[0] + i * du;
      const v0 = bb[1] + j * dv;
      const P = (u: number, v: number): Float64Array => vtx(u, v, 0, 0, 0, 1, 0, 0, 0, 0);
      s.add('g', P(u0, v0), P(u0 + du, v0), P(u0 + du, v0 + dv));
      s.add('g', P(u0, v0), P(u0 + du, v0 + dv), P(u0, v0 + dv));
    }
  }
  s.cut(['g'], (a) => [a[0], a[1]], pieces, 'in');
  return s.list('in').map((t) => t.map((a) => [a[0], a[1]] as [number, number]));
}

const coarseCache = new Map<string, Shell>();
function coarseShell(d: Design): Shell {
  let s = coarseCache.get(d.name);
  if (!s) {
    s = new Shell(d.shell, 'lod1');
    coarseCache.set(d.name, s);
  }
  return s;
}

const geoCache = new Map<string, PassengerGeos>();

/** Drop every triangle lying entirely behind `zCut` (cab-chassis shells; non-indexed input). */
function trimBehind(geo: THREE.BufferGeometry, zCut: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const keep: number[] = [];
  for (let t = 0; t < pos.count; t += 3) {
    if (Math.max(pos.getZ(t), pos.getZ(t + 1), pos.getZ(t + 2)) >= zCut) keep.push(t);
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.getAttribute(name) as THREE.BufferAttribute;
    const n = a.itemSize;
    const arr = new Float32Array(keep.length * 3 * n);
    let k = 0;
    for (const t of keep) for (let i = 0; i < 3 * n; i++) arr[k++] = (a.array as Float32Array)[t * n + i];
    out.setAttribute(name, new THREE.BufferAttribute(arr, n));
  }
  out.computeBoundingSphere();
  return out;
}

/** Build (cached) the geometry of a passenger design at one resolution. */
export function passengerGeos(design: Design, res: ShellRes): PassengerGeos {
  const key = `${design.name}|${res}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  const dr = new Dresser(design, res);
  dr.dress();
  const out = dr.pack();
  const cut = design.dress.cabCut;
  if (cut !== undefined) {
    out.paint = trimBehind(out.paint, cut);
    out.glass = trimBehind(out.glass, cut);
    out.detail = trimBehind(out.detail, cut);
    out.lamp = trimBehind(out.lamp, cut);
    out.plate = trimBehind(out.plate, cut);
    if (out.decals) out.decals = trimBehind(out.decals, cut);
  }
  geoCache.set(key, out);
  return out;
}

export { Dresser };
