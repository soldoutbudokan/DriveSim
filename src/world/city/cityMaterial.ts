/**
 * The city's single procedural building material.
 *
 * Every building surface (brick in common bond, painted brick, ashlar stone,
 * precast, stucco, paint, metal, roofing, siding, canvas, signs, murals and
 * three kinds of glass) is generated in the fragment shader from metre UVs
 * and a per-vertex surface code (see Surf in builder.ts). Patterns are
 * analytic, so they never tile, have true scale at any distance and fade to
 * their average colour before they can alias.
 *
 * Glass is opaque: the room behind it is ray-cast in the shader ("interior
 * mapping") — walls, floor, ceiling, blinds and curtains for flats; shelves
 * and lit ceilings for shops; ceiling light grids for office floors — and
 * added as emitted light behind a Fresnel-weighted reflection of the sky.
 */

import * as THREE from 'three';

export const cityUniforms = {
  /** 0 = day, 1 = full night (more rooms lit, signs on). */
  uCityNight: { value: 0 },
  /** Radiance scale for daylight reaching interiors (follows the sky). */
  uInteriorDay: { value: 0.07 },
  uSignAtlas: { value: null as THREE.Texture | null },
  uSignGrid: { value: new THREE.Vector2(4, 32) },
  /** World direction toward the sun and its strength (0 at night). */
  uCitySun: { value: new THREE.Vector3(-0.69, 0.56, 0.45) },
  uCitySunI: { value: 1.0 },
};

const HEADER = /* glsl */ `
uniform float uCityNight;
uniform float uInteriorDay;
uniform sampler2D uSignAtlas;
uniform vec2 uSignGrid;
uniform vec3 uCitySun;
uniform float uCitySunI;
varying vec3 vTint;
flat varying vec4 vSurfF;
varying vec3 vCityPos;
varying vec3 vCityNrm;
varying vec2 vCityUv;

float ch12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 ch22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float cnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ch12(i), ch12(i + vec2(1.0, 0.0)), u.x), mix(ch12(i + vec2(0.0, 1.0)), ch12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float cfbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * cnoise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}
float sq1(float x) { return x * x; }
vec3 lin(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

/* ---- brick (common bond: a header course every sixth) ---- */
const float COURSE = 0.0667;
const float MORTAR = 0.010;
// height (1 on brick faces, 0 in the joints) and the brick id
float brickH(vec2 uv, float fw, out vec2 id) {
  float row = floor(uv.y / COURSE);
  float header = step(5.0, mod(row, 6.0));
  float L = mix(0.21, 0.105, header);
  float off = mix(mod(row, 2.0) * 0.5 * L, 0.25 * L, header);
  float x = uv.x + off + ch12(vec2(row, 3.1)) * 0.0; // keep vertical joints aligned per bond
  id = vec2(floor(x / L), row);
  float fx = fract(x / L) * L;
  float fy = fract(uv.y / COURSE) * COURSE;
  float e = min(min(fx, L - fx), min(fy, COURSE - fy));
  float w = max(fw * 0.7, 0.0008);
  return smoothstep(MORTAR * 0.5 - w, MORTAR * 0.5 + w, e);
}

/* ---- ashlar stone ---- */
float stoneH(vec2 uv, float course, float fw, out vec2 id) {
  float row = floor(uv.y / course);
  float L = course * (1.6 + 1.4 * ch12(vec2(row, 7.7)));
  float off = ch12(vec2(row, 1.3)) * L;
  float x = uv.x + off;
  id = vec2(floor(x / L), row);
  float fx = fract(x / L) * L;
  float fy = fract(uv.y / course) * course;
  float e = min(min(fx, L - fx), min(fy, course - fy));
  float w = max(fw * 0.7, 0.0008);
  return smoothstep(0.003 - w, 0.003 + w, e);
}

/* ---- interior mapping ---- */
float cbox(float x, float a, float b, float w) {
  return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
}

// Shelving with goods: product groups of varying width per shelf (never a
// regular grid — that reads as brickwork from the street), mostly neutral
// packaging with some colour, filled to ~3/4 of each bay with a shadowed gap
// above and a thin light shelf lip. q in metres (x along, y up from floor).
vec3 shelfGoods(vec2 q, float seed, float fw, float dark) {
  float sh = 0.36 + 0.1 * ch12(vec2(seed, 21.0));
  float row = floor(q.y / sh);
  float fy = fract(q.y / sh);
  float gw = 0.28 + 0.62 * ch12(vec2(row, seed + 1.3));
  float gx = q.x / gw + row * 0.37 + seed * 0.13;
  float g = ch12(vec2(floor(gx), row) + seed);
  float g2 = ch12(vec2(floor(gx), row) + seed + 7.7);
  vec3 neutral = mix(vec3(0.5, 0.47, 0.42), vec3(0.16, 0.15, 0.14), g2);
  vec3 hue = 0.5 + 0.5 * cos(6.2831 * (g * 1.7 + vec3(0.0, 0.33, 0.67)));
  vec3 c = mix(neutral, hue * hue * 0.36 + 0.05, step(0.55, g) * 0.75) * (1.0 - 0.6 * dark);
  float det = 1.0 - smoothstep(0.008, 0.04, fw);
  float item = ch12(vec2(floor(q.x / (0.06 + 0.07 * g2)), row + seed));
  c *= 1.0 + (item - 0.5) * 0.5 * det;
  // single packages: a shadow gap between neighbours and a printed label
  float ix = fract(q.x / (0.06 + 0.07 * g2));
  c *= 1.0 - 0.55 * det * smoothstep(0.36, 0.5, abs(ix - 0.5));
  vec3 lab = item < 0.5 ? vec3(0.55, 0.53, 0.48) : hue.zxy * 0.3 + 0.03;
  c = mix(c, lab, 0.75 * det * step(abs(fy - 0.36 - 0.08 * (item - 0.5)), 0.1) * step(abs(ix - 0.5), 0.36));
  float fill = 0.6 + 0.25 * g2;
  float w = 0.03 + fw * 3.0;
  c = mix(c, vec3(0.03), smoothstep(fill - w, fill + w, fy));
  c = mix(c, vec3(0.5, 0.5, 0.48), 1.0 - smoothstep(0.05 - w * 0.5, 0.08 + w * 0.5, fy));
  return c;
}

// Hanging garments seen edge-on along a rail: hung in runs of one kind
// (shirts, jackets, long coats) and similar colour, each piece a soft fold.
vec3 garments(float x, float y, float seed, float fw, out float cover) {
  float run = floor(x / 0.42 + seed * 0.37);
  float g = ch12(vec2(run, seed));
  float g2 = ch12(vec2(run, seed + 4.0));
  float bottom = g2 < 0.4 ? 0.85 : (g2 < 0.75 ? 0.65 : 0.3);
  float piece = fract(x / 0.045);
  float pid = floor(x / 0.045);
  bottom += 0.04 * ch12(vec2(pid, seed));
  cover = cbox(y, bottom, 1.55, 0.015 + fw) * step(0.06, fract(x / 0.42 + seed * 0.37));
  vec3 pal = g < 0.3 ? vec3(0.025, 0.025, 0.03) : (g < 0.45 ? vec3(0.05, 0.06, 0.1) : (g < 0.6 ? vec3(0.4, 0.32, 0.24) : (g < 0.72 ? vec3(0.3, 0.3, 0.28) : (g < 0.84 ? vec3(0.6, 0.58, 0.54) : 0.12 + 0.3 * (0.5 + 0.5 * cos(6.2831 * (g2 + vec3(0.0, 0.33, 0.67))))))));
  float fold = mix(1.0, 0.75 + 0.35 * sin(piece * 3.1416), 1.0 - smoothstep(0.004, 0.02, fw));
  return pal * fold * (0.9 + 0.2 * ch12(vec2(pid, seed + 1.0)));
}

float shopTrade(float seed) {
  // the low four bits say what the sign above promises (signTradeBits)
  float x = mod(floor(seed + 0.5), 16.0);
  return x < 3.5 ? 0.0 : (x < 7.5 ? 1.0 : (x < 11.5 ? 2.0 : (x < 14.5 ? 3.0 : 4.0)));
}
float soft(float d, float w) { return 1.0 - smoothstep(-w, w, d); }
float seg2(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }

// Dressed window: what stands on the display ledge half a metre behind the
// glass. q is the hit point on that plane (metres, y from the glass's foot).
// Returns rgb + coverage.
vec4 shopDisplay(vec2 q, vec2 size, float seed, float trade, float fw) {
  float w = fw * 0.8 + 0.004;
  vec3 c = vec3(0.0); float a = 0.0;
  if (trade == 1.0) {
    // mannequins in this week's outfits
    float pitch = 0.85 + 0.4 * ch12(vec2(seed, 41.0));
    float id = floor(q.x / pitch);
    float h1 = ch12(vec2(id, seed + 2.0));
    float h2 = ch12(vec2(id, seed + 3.0));
    if (h1 > 0.18) {
      vec2 m = vec2(q.x - (id + 0.5 + (h2 - 0.5) * 0.25) * pitch, q.y - 0.05);
      m.x *= 0.97 + 0.06 * h1;
      float coat = step(0.45, h2);
      float skinD = min(length((m - vec2(0.0, 1.66)) / vec2(0.72, 1.0)) - 0.1, seg2(m, vec2(0.0, 1.45), vec2(0.0, 1.6)) - 0.04);
      float legs = min(seg2(m, vec2(-0.075, 0.05), vec2(-0.07, 0.85)), seg2(m, vec2(0.1, 0.05), vec2(0.06, 0.85))) - mix(0.05, 0.075, clamp(m.y, 0.0, 1.0));
      float hemY = mix(0.86, 0.5 + 0.2 * h1, coat);
      float half_ = mix(0.155 + 0.05 * coat, 0.2, smoothstep(hemY, 1.4, m.y)) - 0.035 * exp(-sq1((m.y - 1.08) / 0.12));
      half_ *= 1.0 - smoothstep(1.4, 1.53, m.y) * 0.72;
      float top = max(abs(m.x) - half_, max(hemY - m.y, m.y - 1.52));
      top = min(top, min(seg2(m, vec2(-0.2, 1.42), vec2(-0.27, 0.92)), seg2(m, vec2(0.2, 1.42), vec2(0.25 - 0.1 * h1, 0.98))) - 0.05);
      vec3 cTop = h1 < 0.4 ? vec3(0.05, 0.05, 0.06) : (h1 < 0.6 ? vec3(0.42, 0.3, 0.18) : (h1 < 0.75 ? vec3(0.62, 0.58, 0.5) : (h1 < 0.88 ? vec3(0.35, 0.05, 0.05) : vec3(0.08, 0.14, 0.26))));
      vec3 cLeg = h2 < 0.5 ? vec3(0.05, 0.07, 0.13) : vec3(0.1, 0.09, 0.08);
      float round_ = 0.65 + 0.35 * sqrt(max(0.0, 1.0 - sq1(clamp(m.x / 0.25, -1.0, 1.0))));
      float al = soft(legs, w); c = cLeg; a = al;
      float at = soft(top, w); c = mix(c, cTop, at); a = max(a, at);
      float as = soft(skinD, w); c = mix(c, vec3(0.24, 0.22, 0.2), as * (1.0 - at)); a = max(a, as);
      c *= round_ * (0.85 + 0.3 * cnoise(m * vec2(22.0, 7.0) + seed));
    }
  } else if (trade == 0.0 && mod(floor(seed + 0.5), 16.0) < 1.5) {
    // stepped produce crates and stacked goods under the glass line
    float step_ = q.y < 0.32 ? 0.0 : 1.0;
    float cx = floor(q.x / 0.52 + step_ * 0.5);
    float h1 = ch12(vec2(cx, seed + step_ * 7.0));
    float topY = 0.32 + step_ * (0.18 + 0.16 * h1);
    float inC = cbox(fract(q.x / 0.52 + step_ * 0.5), 0.03, 0.97, w / 0.52);
    if (q.y < topY + 0.06 && h1 > 0.12) {
      vec2 f = q / 0.075; vec2 fi = floor(f + vec2(0.5 * mod(floor(f.y), 2.0), 0.0));
      vec2 fr = fract(f + vec2(0.5 * mod(floor(f.y), 2.0), 0.0)) - 0.5;
      float ball = clamp(1.15 - dot(fr, fr) * 2.6, 0.25, 1.15);
      vec3 fruit = h1 < 0.3 ? vec3(0.55, 0.06, 0.03) : (h1 < 0.5 ? vec3(0.7, 0.28, 0.02) : (h1 < 0.7 ? vec3(0.16, 0.32, 0.04) : (h1 < 0.85 ? vec3(0.72, 0.52, 0.04) : vec3(0.3, 0.16, 0.08))));
      fruit *= ball * (0.8 + 0.4 * ch12(fi + seed));
      float slat = step(fract((q.y - step_ * 0.32) / 0.32), 0.42);
      vec3 wood = vec3(0.34, 0.22, 0.11) * (0.8 + 0.3 * cnoise(q * vec2(4.0, 40.0)));
      c = mix(fruit, wood, slat); a = inC * soft(q.y - topY - 0.03 * ball, w);
    }
  } else if (trade == 2.0) {
    // tables for two along the window, a few taken
    float pitch = 1.55;
    float id = floor(q.x / pitch);
    float h1 = ch12(vec2(id, seed + 2.0));
    vec2 m = vec2(q.x - (id + 0.5) * pitch, q.y + 0.15);
    float table = min(max(abs(m.x) - 0.32, abs(m.y - 0.74) - 0.018), max(abs(m.x) - 0.025, abs(m.y - 0.37) - 0.36));
    float ch = 1e3;
    for (int k = 0; k < 2; k++) {
      float sx = k == 0 ? -1.0 : 1.0;
      vec2 n = vec2((m.x) * sx, m.y);
      ch = min(ch, min(seg2(n, vec2(0.68, 0.45), vec2(0.72, 0.9)), min(seg2(n, vec2(0.45, 0.45), vec2(0.68, 0.45)), seg2(n, vec2(0.48, 0.45), vec2(0.45, 0.0)))) - 0.018);
      float taken = step(0.45, ch12(vec2(id * 2.0 + float(k), seed + 6.0)));
      if (taken > 0.5) {
        vec3 shirt = 0.03 + 0.12 * ch12(vec2(id, seed + float(k))) * vec3(0.9, 1.0, 1.1);
        float body = min(seg2(n, vec2(0.6, 0.62), vec2(0.58, 0.98)) - 0.13, seg2(n, vec2(0.52, 0.95), vec2(0.36, 0.8)) - 0.045);
        float head_ = length((n - vec2(0.56, 1.25)) / vec2(0.85, 1.0)) - 0.105;
        float hb = soft(body, w), hh = soft(head_, w);
        c = mix(c, shirt, hb); a = max(a, hb);
        float hairM = step(1.27, n.y + (n.x - 0.56) * 0.5);
        c = mix(c, mix(vec3(0.42, 0.25, 0.17), vec3(0.03, 0.02, 0.015), hairM), hh); a = max(a, hh);
      }
    }
    float tb = soft(min(table, ch), w);
    c = mix(c, vec3(0.13, 0.075, 0.04), tb); a = max(a, tb);
    float cup = soft(max(abs(m.x - 0.12) - 0.035, abs(m.y - 0.81) - 0.05), w);
    c = mix(c, vec3(0.75), cup); a = max(a, cup);
  } else if (trade == 3.0) {
    // a potted plant at one end and a framed print on an easel
    float px = ch12(vec2(seed, 44.0)) < 0.5 ? 0.42 : size.x - 0.42;
    vec2 m = vec2(q.x - px, q.y);
    float pot = max(abs(m.x) - 0.13 - m.y * 0.12, abs(m.y - 0.16) - 0.17);
    float leaf = 1e3;
    for (int k = 0; k < 7; k++) {
      float an = (float(k) - 3.0) * 0.36 + 0.15 * ch12(vec2(float(k), seed));
      float len = (0.4 + 0.45 * ch12(vec2(seed, 46.0))) * (0.7 + 0.5 * ch12(vec2(float(k) + 9.0, seed)));
      vec2 tip = vec2(sin(an), cos(an)) * len;
      vec2 pa = m - vec2(0.0, 0.3);
      float h = clamp(dot(pa, tip) / dot(tip, tip), 0.0, 1.0);
      leaf = min(leaf, length(pa - tip * h) - 0.075 * sin(3.1416 * clamp(h * 0.95 + 0.04, 0.0, 1.0)));
    }
    float lf = soft(leaf, w), pt = soft(pot, w);
    c = vec3(0.03, 0.062, 0.02) * (0.3 + 1.1 * cnoise(m * 9.0 + seed)); a = lf;
    c = mix(c, mix(vec3(0.3, 0.27, 0.24), vec3(0.05), step(0.5, ch12(vec2(seed, 47.0)))), pt); a = max(a, pt);
    vec2 e = vec2(q.x - size.x * 0.5, q.y - 0.95);
    if (size.x > 1.5) {
      float fr = soft(max(abs(e.x) - 0.34, abs(e.y) - 0.46), w);
      float art = soft(max(abs(e.x) - 0.29, abs(e.y) - 0.41), w);
      float g = ch12(vec2(seed, 45.0));
      vec3 pic = mix(0.24 + 0.12 * cos(6.2831 * (g + vec3(0.0, 0.33, 0.67))), vec3(0.75, 0.72, 0.66), smoothstep(-0.1, 0.12, e.y + 0.22 * cnoise(e * 4.0 + seed)));
      c = mix(c, vec3(0.04), fr); c = mix(c, pic, art); a = max(a, fr);
    }
  }
  return vec4(c, a);
}

// p: point on the glass in window space (metres from the glass's bottom-left)
// rd: ray in window space (x along, y up, z into the room)
// room: x0, x1, y0 (floor), y1 (ceiling); depth d
// kind: 0 flat, 1 shop, 2 office. Shops pick a trade from the seed:
// 0 grocery / convenience, 1 clothing, 2 restaurant / cafe, 3 gallery /
// salon / bright service, 4 vacant.
vec3 roomColor(vec2 p, vec3 rd, vec4 room, float depth, float seed, float kind, float lit, float fw, out float hitZ) {
  rd.z = max(rd.z, 0.02);
  // behind a slab edge or bulkhead the eye point can sit outside the room; the
  // walls would then be hit at negative distances and the falloff would explode
  p = clamp(p, room.xz + 0.002, room.yw - 0.002);
  float tx = rd.x > 0.0 ? (room.y - p.x) / max(rd.x, 1e-4) : (room.x - p.x) / min(rd.x, -1e-4);
  float ty = rd.y > 0.0 ? (room.w - p.y) / max(rd.y, 1e-4) : (room.z - p.y) / min(rd.y, -1e-4);
  float tz = depth / rd.z;
  float t = min(min(tx, ty), tz);
  vec3 h = vec3(p, 0.0) + rd * t;
  hitZ = h.z;
  float r1 = ch12(vec2(seed, 1.7));
  float r2 = ch12(vec2(seed, 5.3));
  float r3 = ch12(vec2(seed, 9.1));
  float style = kind > 0.5 && kind < 1.5 ? shopTrade(seed) : (kind > 1.5 ? 5.0 : 6.0);
  // footprint of a pixel grows with the parallax depth
  float fz = fw * (1.0 + t * 0.6) + 0.004;
  float y = h.y - room.z;
  float ceilY = room.w - room.z;
  // palettes (linear)
  vec3 wallC = mix(vec3(0.62, 0.58, 0.52), vec3(0.72, 0.7, 0.66), r1);
  if (r2 > 0.8) wallC = mix(vec3(0.55, 0.6, 0.62), vec3(0.6, 0.5, 0.4), r3);
  vec3 floorC = r3 > 0.5 ? vec3(0.22, 0.12, 0.06) : vec3(0.18, 0.17, 0.16);
  vec3 ceilC = vec3(0.78, 0.77, 0.74);
  vec3 lampC = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.86, 0.66), r2);
  float lampL = 0.4;
  if (style == 0.0) {
    wallC = vec3(0.68, 0.68, 0.66); floorC = vec3(0.36, 0.35, 0.33); ceilC = vec3(0.7);
    lampC = vec3(0.9, 0.96, 1.0); lampL = 0.4;
  } else if (style == 1.0) {
    wallC = r1 < 0.6 ? vec3(0.76, 0.75, 0.72) : vec3(0.07, 0.07, 0.075);
    floorC = r3 < 0.5 ? vec3(0.24, 0.14, 0.07) : vec3(0.32, 0.31, 0.3);
    ceilC = r1 < 0.6 ? vec3(0.75) : vec3(0.04);
    lampC = vec3(1.0, 0.86, 0.7); lampL = 0.34;
  } else if (style == 2.0) {
    wallC = r1 < 0.35 ? vec3(0.16, 0.09, 0.05) : (r1 < 0.6 ? vec3(0.06, 0.1, 0.08) : (r1 < 0.8 ? vec3(0.16, 0.08, 0.07) : vec3(0.36, 0.29, 0.23)));
    floorC = vec3(0.2, 0.19, 0.17); ceilC = vec3(0.05);
    lampC = vec3(1.0, 0.64, 0.34); lampL = 0.24;
  } else if (style == 3.0) {
    wallC = r1 < 0.3 ? vec3(0.62, 0.6, 0.56) : (r1 < 0.5 ? vec3(0.34, 0.4, 0.37) : (r1 < 0.68 ? vec3(0.5, 0.36, 0.26) : (r1 < 0.84 ? vec3(0.2, 0.25, 0.32) : vec3(0.55, 0.47, 0.36)))); floorC = r3 < 0.5 ? vec3(0.42, 0.42, 0.41) : vec3(0.3, 0.2, 0.12); ceilC = vec3(0.8);
    lampC = vec3(1.0, 0.86, 0.7); lampL = 0.4;
  } else if (style == 4.0) {
    wallC = vec3(0.4, 0.39, 0.37); floorC = vec3(0.26, 0.25, 0.24); ceilC = vec3(0.45);
    lampL = 0.0;
  } else if (style == 5.0) {
    wallC = vec3(0.55, 0.56, 0.57); floorC = vec3(0.12, 0.13, 0.14); ceilC = vec3(0.72);
    lampC = vec3(0.92, 0.96, 1.0); lampL = 0.3;
  }
  vec3 c;
  vec3 glow = vec3(0.0);
  float shade;
  if (t == tz) {
    c = wallC;
    shade = 0.55;
    if (style == 0.0) {
      if (y < 1.85) c = shelfGoods(h.xy, seed, fz, 0.0);
    } else if (style == 1.0) {
      // shelving cubbies with folded stock, a mirror
      if (y > 0.4 && y < 2.0 && fract(h.x / 2.6 + r2) < 0.55) c = shelfGoods(h.xy * vec2(1.0, 1.3), seed + 3.0, fz, 0.3);
    } else if (style == 2.0) {
      // bar back: bottles on shelves over a counter, a menu board
      if (y > 1.2 && y < 2.3 && abs(h.x - (room.x + room.y) * 0.5) < (room.y - room.x) * 0.3) c = shelfGoods(h.xy * vec2(2.0, 1.0), seed + 9.0, fz, 0.5);
      if (y > 2.35 && y < 2.95 && abs(h.x - (room.x + room.y) * 0.5) < 1.1) {
        c = vec3(0.025);
        glow = vec3(0.5, 0.48, 0.42) * step(0.6, ch12(floor(h.xy / vec2(0.09, 0.07)))) * (1.0 - smoothstep(0.01, 0.04, fz)) * 0.25;
      }
      if (y < 1.05) c = mix(vec3(0.12, 0.07, 0.04), vec3(0.2), r3);
    } else if (style == 3.0) {
      // artworks / mirrors
      float ax = fract(h.x / 1.9 + r1);
      float ai = ch12(vec2(floor(h.x / 1.9 + r1), seed));
      if (y > 1.1 && y < 2.0 && ax > 0.2 && ax < 0.75) c = (y < 1.14 || y > 1.96 || ax < 0.22 || ax > 0.73) ? vec3(0.05) : mix(vec3(0.1, 0.12, 0.15), vec3(0.5, 0.35, 0.2), ai) * (0.7 + 0.6 * cnoise(h.xy * 3.0 + seed));
      // a doorway to the back room, and a reception desk before it
      float dm = room.x + (room.y - room.x) * (0.25 + 0.5 * r2);
      if (abs(h.x - dm) < 0.45 && y < 2.1) c = abs(h.x - dm) > 0.4 || y > 2.05 ? vec3(0.3, 0.2, 0.12) : vec3(0.035, 0.03, 0.028);
      if (abs(h.x - dm - 1.0) < 0.9 && y < 1.05) c = y > 1.0 ? vec3(0.5, 0.47, 0.42) : vec3(0.2, 0.12, 0.07) * (0.85 + 0.3 * step(0.5, fract(h.x / 0.12)));
    } else if (style == 4.0) {
      if (fract(h.x / 2.3 + r1) < 0.08) c *= 0.6;
    } else {
      float fx = fract(h.x / 3.1 + r1);
      if (y < 0.8 + r2 * 0.9 && fx < 0.45) c *= 0.35 + r3 * 0.3;
    }
  } else if (t == ty) {
    if (rd.y > 0.0) {
      c = ceilC;
      shade = 0.7;
      if (style == 0.0 || style == 3.0 || style == 5.0) {
        // recessed 2x4 troffers / office panels
        vec2 q = vec2(h.x / 2.4 + r1, h.z / 1.8);
        float panel = cbox(fract(q.x), 0.3, 0.7, fz / 2.4) * cbox(fract(q.y), 0.33, 0.67, fz / 1.8);
        glow += panel * lampC * lit * (style == 5.0 ? 0.9 : 1.3);
        c *= 1.0 - panel * 0.5;
      } else if (style == 1.0) {
        // track spots
        vec2 q = vec2(fract(h.x / 1.2 + r1) - 0.5, fract(h.z / 1.6) - 0.5);
        float spot = 1.0 - smoothstep(0.03, 0.06 + fz, length(q * vec2(1.2, 1.6)));
        glow += spot * lampC * lit * 2.0;
      }
    } else {
      c = floorC;
      shade = 0.95;
      if (style == 6.0 && abs(h.x - (room.x + room.y) * 0.5) < 0.9 && h.z > 1.0 && h.z < 2.6) c *= vec3(1.4, 0.8, 0.7) * (0.6 + r2);
      if (style == 0.0 || style == 3.0) c *= 0.92 + 0.08 * step(0.5, fract(floor(h.x / 0.3) * 0.5 + floor(h.z / 0.3) * 0.5));
    }
  } else {
    c = wallC * 0.85;
    shade = 0.65;
    if (style == 0.0 && y < 2.0) {
      // drinks fridges along one side, shelving on the other
      if (r2 > 0.45 && rd.x > 0.0) {
        float door = fract(h.z / 0.76);
        float frame = 1.0 - cbox(door, 0.05, 0.95, fz / 0.76);
        c = mix(shelfGoods(vec2(h.z, y), seed + 5.0, fz, 0.0), vec3(0.1), frame);
        glow += vec3(0.75, 0.85, 1.0) * lit * 0.35 * (1.0 - frame) * step(0.15, y);
      } else c = shelfGoods(vec2(h.z, y), seed + 2.0, fz, 0.0);
    } else if (style == 1.0 && y < 1.7) {
      float cov;
      vec3 gc = garments(h.z, y, seed, fz, cov);
      c = mix(c, gc, cov);
    } else if (style == 2.0 && y < 1.2) {
      c = mix(vec3(0.15, 0.08, 0.04), vec3(0.08, 0.05, 0.04), r3);
    } else if (style == 6.0 && abs(h.z - depth * 0.5) < 0.4 && y > 1.2 && y < 1.9) {
      c = mix(vec3(0.3, 0.2, 0.15), vec3(0.2, 0.3, 0.4), r3);
    }
  }
  // freestanding things part-way into the room: gondola shelves, clothes
  // racks, tables and chairs, workstations, a sofa
  float zc = style < 4.0 ? depth * (0.38 + 0.2 * r3) : (style == 5.0 ? 2.4 + 1.2 * r1 : 1.2 + 1.6 * r1);
  float tm = zc / rd.z;
  if (tm < t && style != 4.0 && style != 3.0) {
    vec3 hm = vec3(p, 0.0) + rd * tm;
    float ym = hm.y - room.z;
    float xm = hm.x;
    float mid = (room.x + room.y) * 0.5;
    float hw = (room.y - room.x) * (0.22 + 0.2 * r2);
    bool hit = false;
    vec3 fc = vec3(0.0);
    if (style == 0.0) {
      if (abs(xm - mid) < hw && ym < 1.45) { hit = true; fc = shelfGoods(vec2(xm, ym), seed + 11.0, fz, 0.0); if (ym > 1.4) fc = vec3(0.45); }
    } else if (style == 1.0) {
      float cov;
      vec3 gc = garments(xm, ym, seed + 2.0, fz, cov);
      float onRack = cbox(xm, mid - hw, mid + hw, 0.01);
      if (onRack * cov > 0.5) { hit = true; fc = gc; }
      if (abs(ym - 1.58) < 0.015 + fz && onRack > 0.5) { hit = true; fc = vec3(0.5, 0.5, 0.52); }
    } else if (style == 2.0) {
      // tables at 0.75 m with chairs, repeating across the room
      float tx2 = fract(xm / 1.5 + r1);
      if (ym < 0.76 && (tx2 < 0.42 || (ym < 0.48 && tx2 > 0.55 && tx2 < 0.75) || (ym > 0.48 && ym < 0.92 && tx2 > 0.68 && tx2 < 0.74))) { hit = true; fc = mix(vec3(0.07, 0.04, 0.02), vec3(0.28, 0.2, 0.13), r2); if (ym > 0.72 && tx2 < 0.42) fc = vec3(0.4, 0.36, 0.3); }
      if (ym > 0.48 && ym < 0.94 && tx2 > 0.68 && tx2 < 0.74) { hit = true; fc = vec3(0.05); }
    } else if (style == 5.0) {
      // workstations with low partitions and monitors
      float wx = fract(xm / 3.2 + r1);
      if (ym < 1.15 && wx < 0.88) { hit = true; fc = mix(vec3(0.3, 0.31, 0.33), vec3(0.2, 0.22, 0.26), r2); if (ym > 1.1) fc = vec3(0.5); }
      float mx = fract(xm / 1.6 + r1);
      if (ym > 1.15 && ym < 1.5 && mx > 0.25 && mx < 0.5 && wx < 0.88) { hit = true; fc = vec3(0.02); }
    } else {
      float hcm = 0.55 + 0.4 * r2;
      if (ym < hcm && abs(xm - mix(room.x, room.y, 0.25 + 0.5 * r3)) < (room.y - room.x) * (0.18 + 0.25 * r1)) {
        hit = true; fc = mix(vec3(0.3, 0.22, 0.16), vec3(0.25, 0.28, 0.32), r3); if (ym > hcm - 0.06) fc *= 1.4;
      }
    }
    if (hit) { c = fc; h = hm; shade = 0.6; glow *= 0.0; }
  }
  // pendant lights in restaurants and some shops: small warm globes
  if (style == 2.0 || (style == 1.0 && r3 > 0.6)) {
    for (int k = 0; k < 2; k++) {
      float zp = 1.4 + float(k) * 2.1 + r1;
      float tp = zp / rd.z;
      if (tp < t) {
        vec2 hp = p + rd.xy * tp;
        float px = fract(hp.x / 1.5 + r2 + float(k) * 0.5) - 0.5;
        float py = hp.y - (room.w - 0.7);
        float d = length(vec2(px * 1.5, py));
        glow += lampC * lit * 3.0 * (1.0 - smoothstep(0.07, 0.1 + fz, d));
        if (abs(px * 1.5) < 0.008 + fz && py > 0.0) glow *= 0.0;
      }
    }
  }
  // most shops run neutral LEDs; only homes and a few bars stay tungsten
  if (kind > 0.5) lampC = mix(lampC, vec3(1.0, 0.95, 0.88), 0.65);
  // daylight falls off away from the window; artificial light where lit.
  // Against a sunlit street the eye sees interiors much darker than at
  // night, so lamps read dimmer by day.
  float day = uInteriorDay * shade * (0.35 + 0.65 * exp(-h.z / 2.2));
  float lamp = lit * lampL * mix(0.2, 1.5, uCityNight) * (0.6 + 0.4 * exp(-h.z / 3.5));
  if (style < 6.0) {
    // rooms are never evenly lit: downlights scallop the walls, corners and the
    // foot of the wall fall into shade, the floor shows a pool under each lamp
    float ex = min(h.x - room.x, room.y - h.x);
    float ez = min(h.z, depth - h.z);
    float corner = t == tz ? ex : (t == ty ? min(ex, ez) : ez);
    float ao = (0.55 + 0.45 * smoothstep(0.0, 0.7, corner)) * (0.6 + 0.4 * smoothstep(0.0, 0.5, min(y, ceilY - y) + (t == ty ? 9.0 : 0.0)));
    float along = t == tz ? h.x : h.z;
    float sx = (fract(along / 1.5 + r2) - 0.5) * 1.5;
    float drop = max(ceilY - y, 0.0);
    float scallop = t == ty ? 0.75 + 0.35 * exp(-(sx * sx) * 3.0) : 0.42 + 1.0 * exp(-sx * sx / (0.05 + 0.3 * drop)) * exp(-drop * 0.75) * smoothstep(0.0, 0.25, drop);
    lamp *= ao * scallop;
    day *= mix(1.0, ao, 0.7);
  }
  return c * (day + lamp * lampC) + glow * mix(0.22, 1.0, uCityNight);
}

struct CitySurf {
  vec3 albedo;
  float rough;
  float metal;
  float h;
  vec3 emit;
  float glass;
  vec3 f0;
};
`;

const EVAL = /* glsl */ `
// per-pane tilt of curtain-wall glass (world space)
vec3 gPane = vec3(0.0);

CitySurf evalCity(vec2 uv, vec2 duvx, vec2 duvy, float fw, out vec2 dh) {
  CitySurf s;
  s.albedo = vec3(0.5);
  s.rough = 0.85;
  s.metal = 0.0;
  s.h = 0.0;
  s.emit = vec3(0.0);
  s.glass = 0.0;
  s.f0 = vec3(0.04);
  dh = vec2(0.0);
  int type = int(vSurfF.x + 0.5);
  float seed = vSurfF.y;
  float p1 = vSurfF.z;
  float p2 = vSurfF.w;
  vec3 tint = vTint;
  vec3 wp = vCityPos;
  // world-space macro variation, shared by every opaque surface
  float macro = cfbm(vec2(wp.x + wp.z, wp.y * 1.3) * 0.21 + seed);
  float streak = cnoise(vec2((wp.x - wp.z) * 2.3, wp.y * 0.12 + seed));
  if (type == 0 || type == 1 || type == 18) {
    vec2 id;
    float detail = 1.0 - smoothstep(0.016, 0.058, fw);
    float m = brickH(uv, fw, id);
    vec2 idx; vec2 idy;
    float mx = brickH(uv + duvx, fw, idx);
    float my = brickH(uv + duvy, fw, idy);
    dh = vec2(mx - m, my - m) * 0.006 * detail;
    float r = ch12(id + seed * 13.1);
    float r2 = ch12(id * 1.7 + seed * 3.3 + 11.0);
    vec3 mortar = vec3(0.5, 0.47, 0.42) * (0.85 + 0.15 * macro);
    if (type == 0 || type == 18) {
      // a century of soot: fired clay is browner and darker than a paint chip
      tint = mix(vec3(dot(tint, vec3(0.3, 0.55, 0.15))), tint, 0.88) * vec3(0.82, 0.785, 0.73);
      vec3 b = tint * (0.8 + 0.36 * r);
      b = mix(b, b * vec3(1.1, 0.9, 0.82), r2 * 0.45);
      if (r2 > 0.93) b *= 0.62; // clinkers
      vec3 avg = mix(tint * 0.95, mortar * vec3(0.86, 0.82, 0.76), 0.15);
      s.albedo = mix(avg, mix(mortar, b, m), detail);
      s.rough = mix(0.95, 0.86, m);
    } else {
      vec3 b = tint * (0.96 + 0.06 * r);
      float peel = smoothstep(0.52, 0.56, cfbm(uv * 1.7 + seed) * (p2 / 160.0));
      vec3 under = vec3(0.32, 0.12, 0.08) * (0.8 + 0.36 * r);
      vec3 painted = mix(b * 0.86, b, m);
      s.albedo = mix(tint * 0.97, mix(painted, mix(mortar, under, m), peel), detail);
      s.rough = mix(0.62, 0.88, peel);
    }
    s.albedo *= 0.86 + 0.28 * macro;
    if (type != 1) {
      // batches of brick, repointed areas and weather-stained courses: what
      // keeps a big plain wall from reading as one flat colour down the street
      float lot = cnoise(vec2((wp.x + wp.z) * 1.1 + seed * 7.0, wp.y * 2.6));
      float course = cnoise(vec2((wp.x + wp.z) * 0.35, wp.y * 9.0 + seed));
      s.albedo *= 0.88 + 0.16 * lot + 0.1 * course;
      vec2 rp = vec2((wp.x + wp.z) * 0.22 + seed, wp.y * 0.34);
      float fix = step(0.86, ch12(floor(rp) + seed)) * smoothstep(0.0, 0.03, min(fract(rp.x), fract(rp.y)));
      s.albedo = mix(s.albedo, s.albedo * vec3(1.16, 1.1, 1.05), fix * 0.6);
      s.albedo *= mix(0.74, 1.0, smoothstep(0.0, 1.6, wp.y)); // splash and salt at the base
    }
    s.albedo *= 1.0 - 0.12 * smoothstep(0.55, 0.85, streak) * (1.0 - step(0.5, float(type)));
    if (type == 18) {
      // faded painted ghost sign over the brick
      vec2 gs = vec2(p1, p2) * 0.1;
      vec2 q = clamp(uv / gs, 0.0, 1.0);
      vec2 cellSz = 1.0 / uSignGrid;
      vec2 base = vec2(mod(seed, uSignGrid.x), floor(seed / uSignGrid.x)) * cellSz;
      vec2 st = vec2(base.x + q.x * cellSz.x, 1.0 - (base.y + (1.0 - q.y) * cellSz.y));
      vec3 gc = lin(texture2D(uSignAtlas, st).rgb);
      gc = mix(vec3(dot(gc, vec3(0.3, 0.55, 0.15))), gc, 0.45);
      float erode = smoothstep(0.35, 0.6, cfbm(uv * 1.3 + seed) + 0.25 * m);
      s.albedo = mix(s.albedo, gc * 0.85 + 0.06, 0.62 * erode);
    }
  } else if (type == 2) {
    vec2 id;
    float course = max(p1, 10.0) / 50.0;
    float m = stoneH(uv, course, fw, id);
    vec2 idx; vec2 idy;
    float mx = stoneH(uv + duvx, course, fw, idx);
    float my = stoneH(uv + duvy, course, fw, idy);
    float detail = 1.0 - smoothstep(0.004, 0.02, fw);
    float tool = cnoise(uv * 38.0) * 0.5 + cnoise(uv * 9.0) * 0.5;
    dh = vec2(mx - m, my - m) * 0.004 * detail;
    float r = ch12(id + seed);
    s.albedo = tint * (0.93 + 0.1 * r) * (0.9 + 0.12 * tool) * mix(1.0, 0.8, (1.0 - m) * detail);
    s.albedo *= 0.9 + 0.18 * macro;
    s.albedo *= 1.0 - 0.14 * smoothstep(0.5, 0.85, streak);
    s.rough = 0.82;
  } else if (type == 3 || type == 13) {
    float n = cfbm(uv * 3.0 + seed);
    float fine = cnoise(uv * 41.0);
    s.albedo = tint * (0.88 + 0.2 * n) * (0.95 + 0.06 * fine);
    if (p1 > 0.0) {
      // panel joints every p1/10 m
      float pw = p1 / 10.0;
      float jx = abs(fract(uv.x / pw + 0.5) - 0.5) * pw;
      float jy = abs(fract(uv.y / (pw * 0.75) + 0.5) - 0.5) * pw * 0.75;
      float j = 1.0 - smoothstep(0.006, 0.006 + fw, min(jx, jy));
      s.albedo *= 1.0 - 0.35 * j;
    }
    s.albedo *= 1.0 - 0.18 * smoothstep(0.45, 0.85, streak);
    s.rough = type == 13 ? 0.92 : 0.78;
  } else if (type == 4) {
    float n = cfbm(uv * 6.0 + seed);
    s.albedo = tint * (0.9 + 0.16 * n) * (0.92 + 0.16 * macro);
    s.albedo *= 1.0 - 0.15 * smoothstep(0.5, 0.85, streak);
    s.rough = 0.93;
    s.h = n;
  } else if (type == 5) {
    float n = cnoise(uv * vec2(3.0, 40.0) + seed);
    s.albedo = tint * (0.95 + 0.06 * n) * (0.94 + 0.1 * macro);
    s.rough = 0.48 + 0.12 * macro;
  } else if (type == 6) {
    float n = cnoise(uv * 12.0 + seed);
    s.albedo = tint * (0.92 + 0.1 * n);
    s.metal = 0.85;
    s.rough = 0.32 + 0.12 * n + 0.15 * step(128.0, p1);
  } else if (type == 7) {
    float n = cnoise(uv * 45.0) * 0.6 + cfbm(uv * 0.8) * 0.4;
    s.albedo = tint * (0.7 + 0.5 * n);
    s.rough = 0.95;
  } else if (type == 8 || type == 9) {
    s.glass = 1.0;
    s.albedo = vec3(0.0);
    // even: varying it swims through the blur levels and paints wavy bands
    s.rough = 0.035;
    // window space
    vec3 V = normalize(cameraPosition - wp);
    vec3 N = normalize(vCityNrm);
    vec3 T = cross(vec3(0.0, 1.0, 0.0), N); T = dot(T, T) > 1e-6 ? normalize(T) : vec3(1.0, 0.0, 0.0);
    vec3 rdW = -V;
    vec3 rd = vec3(dot(rdW, T), rdW.y, dot(rdW, -N));
    vec2 size = vec2(p1, p2) * 0.025;
    // per-window seed (CityBuilder hashes the pane's position into it)
    float ws = ch12(vec2(seed * 1.618, 4.7));
    float ws2 = ch12(vec2(ws * 91.0, seed));
    bool shop = type == 9;
    float kind = shop ? 1.0 : 0.0;
    vec4 room = shop
      ? vec4(-0.15, size.x + 0.15, -0.5, size.y + 0.3)
      : vec4(-0.4 - ws * 1.3, size.x + 0.4 + ws2 * 1.3, -0.8, size.y + 0.35);
    float depth = shop ? 7.0 + ws * 6.0 : 3.2 + ws2 * 2.2;
    // a shop's trade comes from the building seed so every pane of one
    // shopfront shows the same interior; a few close up for the night
    float trade = shopTrade(seed);
    float litP = shop ? (trade == 4.0 ? 0.0 : mix(1.0, 0.7, uCityNight)) : mix(0.05, 0.36, uCityNight);
    float lit = step(shop ? ch12(vec2(seed, 2.9)) : ws2, litP) * (shop ? (0.8 + 0.2 * uCityNight) : 1.0);
    // homes are lit by everything from old bulbs to cool LEDs, bright or barely
    float lh = ch12(vec2(ws * 57.0, seed + 3.0));
    if (!shop) lit *= step(ch12(vec2(ws2 * 77.0, seed + 1.0)), 0.62) * mix(0.22, 1.25, ch12(vec2(seed + 9.0, ws * 23.0)));
    float hz;
    vec3 inside = roomColor(uv, rd, room, depth, shop ? seed : ws * 255.0, kind, lit, fw, hz);
    vec3 neon = vec3(0.0);
    float paper = 0.0;
    vec3 paperC = vec3(0.0);
    // blinds / shades and curtains (flats only)
    if (!shop) {
      float blind = ws < 0.35 ? 0.0 : (ws < 0.55 ? 1.0 : ws2 * 0.85);
      float by = size.y * (1.0 - blind);
      if (uv.y > by) {
        float slat = 0.75 + 0.25 * smoothstep(0.3, 0.5, abs(fract(uv.y / 0.03) - 0.5)) * (1.0 - smoothstep(0.004, 0.012, fw));
        vec3 bc = mix(vec3(0.62, 0.6, 0.55), vec3(0.45, 0.42, 0.38), ws2);
        float sunOn = max(dot(N, uCitySun), 0.0) * uCitySunI;
        inside = bc * slat * (uInteriorDay * 1.6 + sunOn * 0.22 + lit * 0.34 * mix(vec3(1.0, 0.6, 0.3), vec3(1.0, 0.86, 0.7), lh) * (0.55 + 0.6 * uv.y / size.y));
      }
      float cw = ws2 > 0.6 ? 0.22 : 0.0;
      float cx = abs(uv.x / size.x - 0.5) * 2.0;
      if (cx > 1.0 - cw * 2.0) {
        vec3 cc = mix(vec3(0.5, 0.42, 0.36), vec3(0.35, 0.38, 0.45), ws) * (0.85 + 0.15 * sin(uv.x * 40.0));
        float sunOn2 = max(dot(N, uCitySun), 0.0) * uCitySunI;
        inside = cc * (uInteriorDay * 1.2 + sunOn2 * 0.12 + lit * 0.35 * vec3(1.0, 0.75, 0.5));
      }
    } else {
      // window display shadowed by the bulkhead
      if (uv.y < 0.25) inside *= 0.6;
      if (trade < 4.0) {
        float dz = trade == 2.0 ? 0.75 : 0.45;
        vec2 dq = uv + rd.xy / max(rd.z, 0.05) * dz;
        float inR = step(0.0, dq.x) * step(dq.x, size.x);
        vec4 dsp = shopDisplay(dq, size, seed, trade, fw * 1.3);
        // display lit by its own spots plus the daylight falling through the glass
        float sunD = max(dot(N, uCitySun), 0.0) * uCitySunI;
        vec3 dl = vec3(uInteriorDay * 2.6 + sunD * 0.16) + lit * 0.42 * vec3(1.0, 0.86, 0.68);
        inside = mix(inside, dsp.rgb * dl, dsp.a * inR);
      }
      float r = ch12(vec2(seed, 31.0));
      if (trade == 4.0) {
        // vacant: papered over (kraft or newsprint), a lease sign
        float top = size.y * (0.55 + 0.35 * r);
        paper = cbox(uv.y, 0.04, top, fw) * cbox(uv.x, 0.04, size.x - 0.04, fw);
        float streak = cnoise(vec2(uv.x * 2.0, uv.y * 14.0) + seed) * 0.5 + 0.5;
        paperC = (r < 0.5 ? vec3(0.42, 0.32, 0.2) : vec3(0.62, 0.6, 0.55)) * (0.85 + 0.2 * streak);
        vec2 ls = vec2(size.x * 0.5 - 0.45, 0.75);
        float lease = cbox(uv.x, ls.x, ls.x + 0.9, fw) * cbox(uv.y, ls.y, ls.y + 0.6, fw);
        if (lease > 0.5) { paper = 1.0; paperC = uv.y > ls.y + 0.42 ? vec3(0.55, 0.04, 0.03) : vec3(0.75, 0.74, 0.72); }
      } else {
        // a neon OPEN sign hung in the window (lit shops only)
        if (lit > 0.0 && r > 0.45) {
          vec2 c0 = vec2(r > 0.72 ? size.x - 0.55 : 0.55, 0.95 + 0.2 * ws);
          vec2 q = uv - c0;
          vec2 bq = abs(q) - vec2(0.24, 0.1);
          float d = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - 0.03;
          float sw = 0.012;
          float ew = max(sw, fw * 0.75);
          float ring = (1.0 - smoothstep(sw * 0.5, ew, abs(d))) * (sw / ew);
          // four letters as small rings and bars
          float lx = fract((q.x + 0.2) / 0.1);
          float letter = step(-0.19, q.x) * step(q.x, 0.19) * step(abs(q.y), 0.055);
          float lstroke = letter * (1.0 - smoothstep(0.0, 0.18 + fw * 10.0, abs(abs(lx - 0.5) - 0.3))) * (sw / ew);
          vec3 cOut = ch12(vec2(seed, 33.0)) < 0.5 ? vec3(1.0, 0.06, 0.04) : vec3(0.08, 0.25, 1.0);
          vec3 cIn = ch12(vec2(seed, 34.0)) < 0.6 ? vec3(1.0, 0.06, 0.04) : vec3(1.0, 0.85, 0.2);
          neon = (cOut * ring + cIn * lstroke * 0.8) * mix(1.6, 9.0, uCityNight);
        }
        // vinyl on the glass: opening hours, a round logo, or a frosted band
        {
          float vr = ch12(vec2(seed, 51.0));
          float vis = 1.0 - smoothstep(0.012, 0.035, fw);
          vec2 hq = uv - vec2(size.x - 0.42, 1.25);
          float hb = step(0.0, hq.x) * step(hq.x, 0.3) * step(-0.24, hq.y) * step(hq.y, 0.0);
          float ln = step(0.45, fract(hq.y / 0.034)) * step(0.35, ch12(vec2(floor(hq.x / 0.014), floor(hq.y / 0.034) + seed)));
          if (vr < 0.55) { float m = hb * ln * vis * 0.85; paper = max(paper, m); paperC = mix(paperC, vec3(0.8), m); }
          vec2 lc = uv - vec2(size.x * 0.5, 1.75);
          float rad = length(lc);
          if (vr > 0.35 && size.x > 1.2) {
            float ring2 = cbox(rad, 0.2, 0.225, fw) + cbox(rad, 0.0, 0.17, fw) * step(0.5, cnoise(lc * 16.0 + seed)) * 0.9;
            paper = max(paper, ring2 * 0.85); paperC = mix(paperC, vec3(0.82, 0.8, 0.74), min(ring2, 1.0));
          }
          if (trade == 3.0 && vr > 0.5) {
            float fb = cbox(uv.y, 0.55, 1.15, fw) * 0.7;
            paper = max(paper, fb); paperC = mix(paperC, vec3(0.6, 0.63, 0.64), fb);
          }
        }
        // taped-up notices and posters
        if (ws > 0.82) {
          for (int k = 0; k < 2; k++) {
            float rk = ch12(vec2(seed + float(k) * 7.0, ws * 13.0));
            vec2 pc = vec2(0.3 + rk * max(size.x - 0.6, 0.0), 0.65 + 0.5 * fract(rk * 7.3));
            vec2 ps = k == 0 ? vec2(0.22, 0.28) : vec2(0.43, 0.56);
            float m = cbox(uv.x, pc.x, pc.x + ps.x, fw) * cbox(uv.y, pc.y, pc.y + ps.y, fw);
            if (m > 0.0 && float(k) < ws * 6.0 - 4.4) {
              vec2 lq = (uv - pc) / ps;
              vec3 pcol = k == 0 ? vec3(0.78, 0.77, 0.74) : mix(vec3(0.5, 0.48, 0.44), 0.08 + 0.4 * (0.5 + 0.5 * cos(6.2831 * (rk * 0.45 - 0.1 + vec3(0.0, 0.33, 0.67)))), step(0.35, fract(rk * 5.7)));
              float lines = step(0.5, fract(lq.y * 9.0)) * step(0.12, lq.x) * step(lq.x, 0.88) * step(lq.y, 0.7) * (1.0 - smoothstep(0.004, 0.012, fw));
              pcol *= 1.0 - 0.55 * lines;
              paper = max(paper, m);
              paperC = mix(paperC, pcol, m);
            }
          }
        }
      }
    }
    float NdV = clamp(dot(N, V), 0.0, 1.0);
    float F = 0.04 + 0.96 * pow(clamp(1.0 - NdV, 0.0, 1.0), 5.0);
    // From a sunlit street a window is mostly the street reflected: a pane
    // sends back 8-15 % and the dim room behind it passes through two of them.
    float seen = mix(shop ? 0.5 : 0.34, 0.95, uCityNight);
    s.emit = inside * (1.0 - F) * seen * (1.0 - paper) + neon * (1.0 - F * 0.5) * mix(0.6, 1.0, uCityNight);
    // old panes are never perfectly flat or coplanar: tilt each one a little
    vec2 tilt = (vec2(ws, ws2) - 0.5) * 0.035 + vec2(0.0, 0.0022 * sin(uv.x * 2.1 + ws * 6.0));
    dh = vec2(dot(tilt, duvx), dot(tilt, duvy));
    s.f0 = vec3(shop ? 0.095 : 0.135);
    // a little dirt / dust film on the glass
    s.albedo = vec3(0.022) * (0.4 + cnoise(uv * 4.0) + 0.8 * smoothstep(0.35, 0.0, uv.y));
    // paper behind the glass: lit by daylight through the pane (diffuse),
    // still under the glass's reflection
    s.albedo = mix(s.albedo, paperC * 0.8, paper);
    s.rough = mix(s.rough, 0.15, paper);
  } else if (type == 10) {
    // curtain wall: mullion grid, slab-edge bands, spandrels and office floors
    bool office = p1 >= 128.0;
    float mw = max(mod(p1, 128.0), 16.0) / 20.0;
    float fh = max(p2, 100.0) / 50.0;
    vec2 cell = floor(vec2(uv.x / mw, uv.y / fh));
    vec2 f = vec2(uv.x - cell.x * mw, uv.y - cell.y * fh);
    float r = ch12(cell + seed * 7.0);
    float bs = ch12(vec2(seed, 3.0));
    float slabH = 0.22 + 0.18 * ch12(vec2(seed, 4.0));
    vec3 slabC = bs < 0.4 ? vec3(0.72, 0.73, 0.72) : (bs < 0.75 ? vec3(0.42, 0.45, 0.47) : vec3(0.06, 0.07, 0.08));
    float mull = 0.045;
    float aa = max(fw, 0.002);
    // filtered coverage: once a pixel spans the bands they average out instead of flickering
    float inMull = mix(1.0 - smoothstep(mull - aa, mull + aa, min(f.x, mw - f.x)), 2.0 * mull / mw, smoothstep(0.5, 1.4, fw / mw * 2.5));
    float inSlab = mix(1.0 - smoothstep(slabH - aa, slabH + aa, f.y), slabH / fh, smoothstep(0.25, 0.8, fw / fh * 2.0));
    float spandrelFrac = ch12(vec2(seed, 6.0)) * 0.45;
    float pattern = ch12(vec2(seed, 8.0));
    // opaque panels stack in vertical strips or run as bands; never at random
    float isSpandrel = pattern < 0.5 ? step(ch12(vec2(cell.x, seed)), spandrelFrac) : step(fh - 0.55, f.y) * step(0.5, spandrelFrac * 2.0);
    // heat-strengthened panes are never quite flat or quite parallel
    gPane = (vec3(r, ch12(cell.yx + seed), ch12(cell + 31.0)) - 0.5) * 0.02;
    vec3 V = normalize(cameraPosition - wp);
    vec3 N = normalize(vCityNrm);
    float NdV = clamp(dot(N, V), 0.0, 1.0);
    float F = 0.08 + 0.92 * pow(clamp(1.0 - NdV, 0.0, 1.0), 5.0);
    if (isSpandrel > 0.5) {
      s.glass = 1.0;
      s.albedo = tint * 0.06;
      s.rough = 0.06;
      s.f0 = mix(vec3(0.1), tint * 0.4 + 0.07, 0.6);
    } else {
      s.glass = 1.0;
      s.albedo = vec3(0.0);
      s.rough = 0.035 + 0.02 * r;
      s.f0 = mix(vec3(0.13, 0.15, 0.17), tint * 0.45 + 0.1, 0.5);
      vec3 T = cross(vec3(0.0, 1.0, 0.0), N); T = dot(T, T) > 1e-6 ? normalize(T) : vec3(1.0, 0.0, 0.0);
      vec3 rdW = -V;
      vec3 rd = vec3(dot(rdW, T), rdW.y, dot(rdW, -N));
      float roomW = mw * (2.0 + floor(ch12(vec2(seed, 9.0)) * 3.0));
      float rx = floor(uv.x / roomW);
      float rs = ch12(vec2(rx, cell.y) + seed * 3.0);
      float litP = office ? mix(0.75, 0.2, uCityNight) : mix(0.04, 0.3, uCityNight);
      // offices go dark floor by floor after hours; homes glow at any level
      if (office) litP = mix(litP, step(ch12(vec2(cell.y, seed + 5.0)), 0.2) * 0.9 + 0.06, uCityNight);
      float lit = step(rs, litP) * mix(1.0, mix(0.15, 1.1, ch12(vec2(rs * 91.0, seed + 3.0))), uCityNight);
      vec2 p = vec2(uv.x - rx * roomW, f.y - slabH);
      vec4 room = vec4(0.0, roomW, -0.05, fh - slabH - 0.35);
      float hz;
      vec3 inside = roomColor(p, rd, room, office ? 9.0 : 4.5, rs * 255.0, office ? 2.0 : 0.0, lit, fw, hz);
      if (!office) {
        float blind = rs < 0.4 ? 0.0 : (rs < 0.55 ? 1.0 : ch12(vec2(rs, 2.0)) * 0.7);
        if (p.y > (fh - slabH) * (1.0 - blind)) inside = vec3(0.6, 0.58, 0.54) * (uInteriorDay * 1.4 + lit * 0.45 * vec3(1.0, 0.8, 0.55));
      }
      // tinted glass absorbs on the way in and out
      s.emit = inside * mix(tint * 1.6, vec3(0.75, 0.72, 0.66), 0.75 * uCityNight) * (1.0 - F);
    }
    // slab edges and mullions over the glass, blended by coverage
    vec3 mullC = bs < 0.5 ? vec3(0.45, 0.47, 0.49) : vec3(0.08, 0.09, 0.1);
    float cov = max(inSlab, inMull);
    vec3 solid = mix(mullC, slabC * (0.9 + 0.1 * macro), inSlab / max(cov, 1e-3));
    s.albedo = mix(s.albedo, solid, cov);
    s.f0 = mix(s.f0, vec3(0.06), cov);
    s.rough = mix(s.rough, 0.42, cov);
    s.emit *= 1.0 - cov;
    gPane *= 1.0 - cov;
  } else if (type == 11) {
    vec2 cellSz = 1.0 / uSignGrid;
    float idx = seed;
    vec2 base = vec2(mod(idx, uSignGrid.x), floor(idx / uSignGrid.x)) * cellSz;
    vec2 q = clamp(uv, vec2(0.004, 0.02), vec2(0.996, 0.98));
    vec2 st = vec2(base.x + q.x * cellSz.x, 1.0 - (base.y + (1.0 - q.y) * cellSz.y));
    vec3 c = texture2D(uSignAtlas, st).rgb;
    c = lin(c);
    s.albedo = c * 0.9;
    s.rough = 0.4;
    // box signs glow; painted fascias catch the gooseneck lamps above them
    float lit = mix(0.16, 1.0, step(0.5, p1)) * uCityNight;
    s.emit = c * lit * 2.2;
  } else if (type == 12) {
    float detail = 1.0 - smoothstep(0.002, 0.008, fw);
    float weave = 0.94 + 0.06 * sin(uv.x * 900.0) * sin(uv.y * 900.0) * detail;
    vec3 c = tint;
    if (p1 > 0.0) {
      float sw = p1 / 100.0;
      float stripe = step(0.5, fract(uv.x / sw));
      float aa = clamp(fw / sw * 2.0, 0.0, 1.0);
      stripe = mix(stripe, 0.5, aa);
      c = mix(c, vec3(0.75, 0.72, 0.66), stripe);
    }
    s.albedo = c * weave * (0.9 + 0.15 * macro);
    s.rough = 0.88;
  } else if (type == 14) {
    float lap = 0.16;
    float f = fract(uv.y / lap);
    float detail = 1.0 - smoothstep(0.02, 0.06, fw);
    float f2 = fract((uv.y + duvy.y) / lap);
    float fx2 = fract((uv.y + duvx.y) / lap);
    dh = vec2(fx2 - f, f2 - f) * 0.012 * detail;
    s.albedo = tint * (0.9 + 0.1 * f) * (0.94 + 0.08 * macro);
    s.rough = 0.55;
  } else if (type == 15) {
    s.glass = 1.0;
    s.albedo = tint * 0.08;
    s.rough = 0.1;
    s.f0 = vec3(0.05);
  } else if (type == 16) {
    s.albedo = vec3(0.012);
    s.rough = 0.95;
  } else if (type == 17) {
    s.albedo = tint * 0.4;
    s.rough = 0.3;
    s.emit = tint * uCityNight * 6.0;
  } else if (type == 19) {
    // asphalt shingles: 5 5/8" exposure, three tabs to a metre strip
    float row = floor(uv.y / 0.143);
    float fy = fract(uv.y / 0.143);
    float tx = uv.x / 0.305 + mod(row, 2.0) * 0.5 + 0.13 * ch12(vec2(row, seed));
    float detail = 1.0 - smoothstep(0.03, 0.09, fw);
    float r = ch12(vec2(floor(tx), row) + seed);
    float gap = 1.0 - smoothstep(0.0, 0.05 + fw * 3.0, min(fract(tx), 1.0 - fract(tx)));
    float butt = 1.0 - smoothstep(0.0, 0.12 + fw * 6.0, fy);
    s.albedo = tint * (0.82 + 0.36 * mix(0.5, r, detail)) * (0.85 + 0.3 * macro);
    s.albedo *= 1.0 - detail * max(gap * 0.35, butt * 0.45);
    s.albedo *= 0.9 + 0.2 * cnoise(uv * 160.0) * detail + 0.1 * (1.0 - detail);
    dh = vec2(fract((uv.y + duvx.y) / 0.143) - fy, fract((uv.y + duvy.y) / 0.143) - fy);
    dh = abs(dh.x) + abs(dh.y) > 0.9 ? vec2(0.0) : dh * -0.006 * detail;
    s.rough = 0.94;
  }
  if (s.glass < 0.5 && type != 16 && type != 17) {
    // Twenty winters of road film: paint and fired clay lose their chroma,
    // darken unevenly, and run dark below every ledge the rain finds.
    float luma = dot(s.albedo, vec3(0.3, 0.59, 0.11));
    float film = cfbm(vec2((wp.x + wp.z) * 0.55 + seed * 3.0, wp.y * 0.5));
    float run = cnoise(vec2((wp.x - wp.z) * 4.1 + seed, wp.y * 0.22)) * cnoise(vec2((wp.x + wp.z) * 0.8, wp.y * 0.4 + seed));
    float sat = type == 11 ? 0.86 : 0.74 - 0.16 * film;
    s.albedo = mix(vec3(luma) * vec3(1.03, 1.0, 0.95), s.albedo, sat);
    s.albedo *= (0.74 + 0.4 * film) * (1.0 - 0.3 * smoothstep(0.32, 0.62, run));
    s.rough = min(1.0, s.rough + 0.1 * film);
  }
  // grime at grade and a damp band at the foot of walls
  float foot = 1.0 - smoothstep(0.0, 0.7, wp.y);
  if (s.glass < 0.5) s.albedo *= 1.0 - 0.22 * foot * (0.6 + 0.4 * macro);
  return s;
}

vec3 cityPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
  vec3 vSigmaX = dFdx(surf_pos.xyz);
  vec3 vSigmaY = dFdy(surf_pos.xyz);
  vec3 vN = surf_norm;
  vec3 R1 = cross(vSigmaY, vN);
  vec3 R2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDirection;
  if (dot(dHdxy, dHdxy) < 1e-14 || abs(fDet) < 1e-14) return surf_norm;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  vec3 n = abs(fDet) * surf_norm - vGrad;
  float l = length(n);
  return l > 1e-12 ? n / l : surf_norm;
}
`;

let shared: THREE.MeshStandardMaterial | null = null;

export function cityMaterial(): THREE.MeshStandardMaterial {
  if (shared) return shared;
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  m.name = 'city';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cityUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aTint;
attribute vec4 aSurf;
varying vec3 vTint;
flat varying vec4 vSurfF;
varying vec3 vCityPos;
varying vec3 vCityNrm;
varying vec2 vCityUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTint = pow(aTint, vec3(2.2));
vSurfF = aSurf;
vCityUv = uv;
vCityPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vCityNrm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HEADER}\n${EVAL}`)
      .replace(
        '#include <map_fragment>',
        `vec2 cUv = vCityUv;
vec2 cdx = dFdx(cUv);
vec2 cdy = dFdy(cUv);
float cfw = max(length(cdx), length(cdy));
vec2 cDh;
CitySurf cs = evalCity(cUv, cdx, cdy, cfw, cDh);
diffuseColor.rgb = cs.albedo;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cs.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cs.metal;')
      .replace('#include <normal_fragment_maps>', 'normal = cityPerturb( - vViewPosition, normal, cDh, faceDirection );\nnormal = normalize(normal + (viewMatrix * vec4(gPane, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += cs.emit;')
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
if (cs.glass > 0.5) { material.specularColor = cs.f0; material.specularF90 = 1.0; }`,
      );
  };
  m.customProgramCacheKey = () => 'city-v4';
  shared = m;
  return m;
}

/** Night factor hook (0 day … 1 night), same convention as buildingNight. */
export function cityNight(f: number): void {
  cityUniforms.uCityNight.value = f;
}
