/**
 * GLSL for the road surfaces, injected into MeshStandardMaterial with
 * onBeforeCompile so lighting, shadows, fog and the environment stay
 * three.js-standard. All procedural detail is computed in road space
 * (lateral offset / arc length carried in vertex attributes) and filtered
 * analytically (box-filtered bands via fwidth) so thin features — tar
 * snakes, cracks, rail heads, joints, gum spots — fade to their average
 * coverage at distance instead of shimmering.
 *
 * Rules kept throughout: every derivative (fwidth) and every implicit-LOD
 * texture fetch happens in uniform control flow (top of the function);
 * lookups inside branches use textureLod so strip seams never sparkle.
 */

import { WET_MIRROR_GLSL, wetMirrorUniforms } from '../../render/wetMirror';
import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* shared GLSL                                                         */
/* ------------------------------------------------------------------ */

/** Street-canyon ambient correction (see rCanyonAmbient); needs uCanyon. */
export const GLSL_CANYON = /* glsl */ `
// Street-canyon ambient. The environment map is sky-only, so an up-facing
// surface in shade is lit by a full hemisphere of blue sky and renders navy.
// At street level much of that hemisphere is really facades (sky view factor
// ~0.55-0.65 between 3-5 storey street walls) bouncing warm, neutral light.
// Pull the indirect light part-way toward a warm-neutral bounce of slightly
// lower energy. uCanyon = 0 disables it (e.g. once a city reflection probe exists).
// rSpecOcc: how much of the sky reflection the surface would really see
// (puddles in a street canyon mostly mirror dark facades); 1 = all of it.
uniform float uCanyon;
float rSpecOcc = 1.0;
void rCanyonAmbient(inout ReflectedLight rl) {
  rl.indirectSpecular *= mix(1.0, rSpecOcc, clamp(uCanyon * 2.2, 0.0, 1.0));
  const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
  float ld = dot(rl.indirectDiffuse, LUM);
  rl.indirectDiffuse = mix(rl.indirectDiffuse, ld * vec3(1.08, 1.0, 0.9) * 0.88, uCanyon);
  float ls = dot(rl.indirectSpecular, LUM);
  rl.indirectSpecular = mix(rl.indirectSpecular, ls * vec3(1.05, 1.0, 0.93) * 0.9, uCanyon * 0.7);
}
`;

export const GLSL_COMMON = GLSL_CANYON + WET_MIRROR_GLSL + /* glsl */ `
uniform sampler2D uRNoise;
uniform float uWet;
uniform float uSnow;

// pow() with a negative base is undefined in GLSL (NaN on Metal): square explicitly
float rSq(float x) { return x * x; }
float rHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 rHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
// Box-filtered coverage of the band |d| < hw for a pixel footprint w (in d units).
float rBand(float d, float hw, float w) {
  w = max(w, 1e-5);
  return clamp((clamp(d + hw, -w, w) - clamp(d - hw, -w, w)) / (2.0 * w), 0.0, 1.0);
}
// Box-filtered step: coverage of d < 0.
float rStepAA(float d, float w) {
  w = max(w, 1e-5);
  return clamp(0.5 - d / (2.0 * w), 0.0, 1.0);
}
// visual noise (mip-filtered) and control noise (LOD 0, safe in branches)
vec4 rN(vec2 p) { return texture2D(uRNoise, p); }
vec4 rNL(vec2 p) { return textureLod(uRNoise, p, 0.0); }
// Tangent-space normal → view space using an explicit world tangent (horizontal surfaces).
vec3 rWorldTangentNormal(vec3 n, vec3 tn, vec3 worldT) {
  vec3 Tv = normalize((viewMatrix * vec4(worldT, 0.0)).xyz);
  Tv = normalize(Tv - n * dot(n, Tv));
  vec3 Bv = cross(Tv, n); // world X × up = world +Z (texture +v)
  return normalize(Tv * tn.x + Bv * tn.y + n * tn.z);
}
// Tangent-space normal → view space with a derivative frame from a uv parametrisation.
vec3 rPerturbUV(vec3 eyePos, vec3 n, vec3 tn, vec2 uv) {
  vec3 q0 = dFdx(eyePos);
  vec3 q1 = dFdy(eyePos);
  vec2 st0 = dFdx(uv);
  vec2 st1 = dFdy(uv);
  vec3 q1perp = cross(q1, n);
  vec3 q0perp = cross(n, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(T * (tn.x * sc) + B * (tn.y * sc) + n * tn.z);
}
`;

/** Anti-tiled sampling of an albedo/normal/data set in world xz (two rotated scales). */
export const GLSL_TILED = /* glsl */ `
uniform sampler2D uAlb;
uniform sampler2D uNrm;
uniform sampler2D uDat;
uniform float uTile;
struct RSurf { vec3 alb; vec3 tn; vec4 dat; };
RSurf rSampleSurf(vec2 p, float blendSeed) {
  vec2 uvA = p / uTile;
  const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 uvB = ROT * p / (uTile * 1.37) + vec2(0.31, 0.77);
  float t = smoothstep(0.38, 0.62, texture2D(uRNoise, p * 0.021 + blendSeed).g);
  RSurf s;
  s.alb = mix(texture2D(uAlb, uvA).rgb, texture2D(uAlb, uvB).rgb, t);
  s.dat = mix(texture2D(uDat, uvA), texture2D(uDat, uvB), t);
  vec3 nA = texture2D(uNrm, uvA).xyz * 2.0 - 1.0;
  vec3 nB = texture2D(uNrm, uvB).xyz * 2.0 - 1.0;
  // B's tangent frame is rotated: bring its gradient back to world axes
  nB.xy = transpose(ROT) * nB.xy;
  s.tn = normalize(mix(nA, nB, t));
  return s;
}
`;

/* ------------------------------------------------------------------ */
/* asphalt + track                                                     */
/* ------------------------------------------------------------------ */

/**
 * Road surface fragment logic. Inputs: vRoad = (lateral, s, laneLocal,
 * curbDist), vInfo = (kind, seed, age, laneHalf), vDecal = (lx, ly, hw, hl)
 * for utility-cut patches (hw = 0 → not a patch), vRW world position.
 * Writes rAlb, rRough, rMetal, rTn (tangent normal in the world xz frame).
 * With TRACKBED defined the base is the concrete track allowance.
 * Kind codes match layout.ts KIND_CODE.
 */
export const GLSL_ROAD_FRAG = /* glsl */ `
varying vec4 vRoad;
varying vec4 vInfo;
varying vec4 vDecal;
varying vec3 vRW;
uniform vec3 uTint;

vec3 rAlb; float rRough; float rMetal; vec3 rTn;

void roadSurface() {
  vec2 wp = vRW.xz;
  float lat = vRoad.x;
  float s = vRoad.y;
  float loc = vRoad.z;
  float curbD = vRoad.w;
  float kind = vInfo.x;
  float seed = floor(vInfo.y * 256.0 + 0.5) / 256.0; // snapped: hashes of a raw varying flip per pixel
  float age = vInfo.z;
  float laneHalf = vInfo.w;
  bool isPatch = vDecal.z > 0.0;
  bool isJunction = kind > 4.5 && kind < 5.5;
  bool isTrack = kind > 6.5;
  bool isShoulder = kind > 3.5 && kind < 4.5;
  bool isLane = kind < 0.5;

  // ---- everything that needs derivatives / mip selection, in uniform flow ----
  float wl = fwidth(lat);
  float ws = fwidth(s);
  float wd = max(fwidth(vDecal.x), fwidth(vDecal.y));
  RSurf sf = rSampleSurf(wp, seed * 3.1);
  vec4 nzA = rN(wp * 0.011 + seed);          // ~20-90 m
  vec4 nzB = rN(wp * 0.043 + 0.37 + seed);   // ~5-25 m
  vec4 nzC = rN(wp * 0.17 + 0.71);           // ~1-6 m
  vec4 nzG = rN(wp * 0.9 + 0.13);            // grit, ~0.3-1 m
  vec4 nzS = rN(vec2(s * 0.7, lat * 3.0));   // rail head streaks
  vec2 snakeQ = isJunction ? wp * 0.07 : vec2(lat * 0.11, s * 0.035);
  float snakeN = rN(snakeQ + seed * 5.0).b - 0.5;
  float snakeN2 = rN(snakeQ * 2.3 + 0.5 + seed).b - 0.5;
  float wSnake = fwidth(snakeN);
  float wSnake2 = fwidth(snakeN2);

  vec3 alb = sf.alb * uTint;
  float rough = sf.dat.r;
  float hgt = sf.dat.a;
  vec3 tn = sf.tn;

  // ---- large-scale tone: different pours / ages / sun-bleaching -------------
  float macro = (nzA.r - 0.5) * 0.2 + (nzB.g - 0.5) * 0.12 + (nzC.b - 0.5) * 0.05;
  alb *= 1.0 + macro + (seed - 0.5) * 0.1;
  alb *= mix(vec3(1.0), vec3(1.035, 1.0, 0.955), smoothstep(0.55, 0.85, nzA.g));
  float fresh = age;
  if (isPatch) fresh = isTrack ? age : max(age, 0.45 + 0.4 * fract(seed * 7.13));
#ifndef TRACKBED
  // fresher binder still coats the aggregate: darker and flatter in tone
  vec3 freshAlb = mix(alb, vec3(dot(alb, vec3(0.333))), 0.6) * 0.32 + 0.012;
  alb = mix(alb, freshAlb, fresh);
  rough = mix(rough, 0.78, fresh * 0.5);
#endif

  // ---- traffic wear ------------------------------------------------------------
  float wheel = 0.0;
  float oil = 0.0;
  if (isLane || isTrack) {
    float wander = (rNL(vec2(s * 0.013, seed)).g - 0.5) * 0.25;
    float dl = abs(loc + wander);
    wheel = exp(-rSq((dl - 0.8) / 0.3));
    oil = exp(-rSq(loc / 0.24)) * smoothstep(0.35, 0.7, rNL(vec2(s * 0.09, lat * 0.2 + seed)).b);
  } else if (kind < 1.5) {
    // parking lane: drips where cars sit
    float bay = fract(s / 6.4 + seed);
    oil = exp(-rSq(loc / 0.5)) * exp(-rSq((bay - 0.5) / 0.18)) * 0.8;
  } else if (isJunction) {
    wheel = 0.35 * smoothstep(0.3, 0.7, nzC.g);
  }
#ifdef TRACKBED
  // tyre and oil streaks on the concrete (#75736F over #9A9893)
  // years of tyres and brake dust: a warm mid grey, each pour a slightly different one
  alb *= vec3(0.70, 0.685, 0.66) * (0.92 + 0.16 * fract(sin(floor(s / 6.0 + seed) * 12.9898) * 43758.5));
  alb *= 0.9 + 0.2 * rNL(vec2(s * 0.03, lat * 0.12)).r;
  alb *= 1.0 - wheel * 0.2 * (0.6 + 0.4 * nzC.r);
  alb *= 1.0 - oil * 0.25;
  rough -= wheel * 0.08;
#else
  alb *= 1.0 - wheel * 0.14 * (0.7 + 0.3 * nzC.r);
  alb *= 1.0 - oil * 0.3;
  rough -= wheel * 0.12 + oil * 0.1;
  // between the wheel paths: dustier, aggregate more exposed
  float between = isLane ? (1.0 - wheel) * smoothstep(0.25, 0.6, abs(loc)) * (1.0 - smoothstep(0.9, 1.3, abs(loc))) : 0.0;
  alb *= 1.0 + between * 0.04;
  if (isShoulder) alb *= 1.04;
  if (kind > 1.5 && kind < 2.5) alb *= 1.05; // bike lane: no polish, more grit
#endif

  // ---- gutter: sand, grit, dark wet staining along the curb ---------------------
  float gut = isTrack ? 0.0 : 1.0 - smoothstep(0.06, 0.5, curbD);
  {
    float grit = smoothstep(0.45, 0.75, nzG.b);
    alb = mix(alb, alb * vec3(1.12, 1.07, 0.98), gut * (0.35 + 0.4 * grit));
    alb *= 1.0 - gut * 0.22 * smoothstep(0.4, 0.75, nzC.r);
    rough += gut * 0.04;
  }

  // ---- cracks & tar snakes -----------------------------------------------------------
  float crackDark = 0.0;   // unsealed crack darkness
  float sealant = 0.0;     // glossy black sealant coverage
  float crackAge = clamp(1.0 - fresh * 1.6, 0.0, 1.0);
  if (!isJunction && crackAge > 0.0) {
    // transverse reflection cracks over the old concrete base slab joints
    float spacing = 5.2;
    float cell = floor(s / spacing);
    float h1 = rHash12(vec2(cell, seed * 91.7));
    float h2 = rHash12(vec2(cell + 17.0, seed * 13.1));
    float sc = (cell + 0.28 + 0.44 * h1) * spacing;
    float meander = (rNL(vec2(lat * 0.05 + cell * 0.31, cell * 0.17)).g - 0.5) * 0.9 + (rNL(vec2(lat * 0.21, cell * 0.53)).b - 0.5) * 0.12;
    float dT = s - sc - meander;
    float span = smoothstep(0.32, 0.42, rNL(vec2(lat * 0.035 + cell * 0.21, 0.5 + cell * 0.07)).g);
    float present = step(0.62, h2) * span * crackAge * smoothstep(0.25, 0.5, rNL(vec2(lat * 0.11 + cell * 0.7, cell * 0.37)).b);
    float sealed = step(0.35, rHash12(vec2(cell, 3.3 + seed)));
    float swid = 0.035 + 0.025 * rNL(vec2(lat * 0.6, cell)).b;
    sealant = max(sealant, rBand(dT, swid, ws) * present * sealed);
    crackDark = max(crackDark, rBand(dT, 0.005, ws) * present * (1.0 - sealed * 0.7));
    // longitudinal paving-joint crack beside each lane line
    if (isLane || kind > 1.5) {
      float dj = (laneHalf - loc) - 0.13 - (rNL(vec2(s * 0.03, seed)).g - 0.5) * 0.12;
      float seg = smoothstep(0.35, 0.5, rNL(vec2(s * 0.011 + lat * 0.01, seed + 0.2)).r) * crackAge;
      float lsealed = step(0.4, rNL(vec2(s * 0.004, seed + 0.6)).g);
      sealant = max(sealant, rBand(dj, 0.04, wl) * seg * lsealed);
      crackDark = max(crackDark, rBand(dj, 0.005, wl) * seg * (1.0 - lsealed * 0.7));
    }
  }
  // meandering crack-seal 'tar snakes' over block cracking (asphalt only: the
  // track slab cracks along its rails and joints instead)
#ifndef TRACKBED
  {
    float zone = smoothstep(0.62, 0.72, nzA.b) * crackAge;
    float snake = rBand(snakeN, 0.009 + 0.005 * nzC.g, wSnake) * smoothstep(0.7, 0.78, nzA.b) * crackAge * 0.7;
    sealant = max(sealant, snake);
    crackDark = max(crackDark, rBand(snakeN2, 0.003, wSnake2) * zone * 0.6);
  }
#endif
  // alligator (fatigue) cracking in the wheel paths of old pavement
  float gator = wheel * smoothstep(0.62, 0.75, nzB.r) * crackAge;
  if (gator > 0.01) {
    vec2 g = vec2(lat, s) / 0.2;
    vec2 gi = floor(g);
    vec2 gf = fract(g);
    float f1 = 8.0;
    float f2 = 8.0;
    for (int yy = -1; yy <= 1; yy++) {
      for (int xx = -1; xx <= 1; xx++) {
        vec2 o = vec2(float(xx), float(yy));
        vec2 pp = o + rHash22(gi + o) * 0.85;
        float dd = length(pp - gf);
        if (dd < f1) { f2 = f1; f1 = dd; } else if (dd < f2) { f2 = dd; }
      }
    }
    float edgeD = (f2 - f1) * 0.2; // metres
    crackDark = max(crackDark, rBand(edgeD, 0.003, max(wl, ws)) * gator);
    alb *= 1.0 - gator * 0.08;
  }

  // ---- streetcar rails (girder rail set flush in the slab) ------------------------
  float tl = abs(lat) - 1.65;
  float rl = abs(tl) - 0.7475; // distance outside the gauge face, < 0 inside
  float sideId = sign(lat) + sign(tl) * 2.0;
#ifdef TRACKBED
  {
    // sawcut transverse joints in the slab + cracks wandering along the rails
    float jd = (fract(s / 6.0 + seed) - 0.5) * 6.0;
    crackDark = max(crackDark, rBand(jd, 0.004, ws) * 0.8);
    float cr = rl - 0.2 - (rNL(vec2(s * 0.05, sideId)).g - 0.5) * 0.25;
    float crSeg = smoothstep(0.4, 0.55, rNL(vec2(s * 0.02, sideId * 0.37)).r);
    crackDark = max(crackDark, rBand(cr, 0.004, wl) * crSeg);
    sealant = max(sealant, rBand(rl - 0.09, 0.025, wl) * smoothstep(0.45, 0.6, rNL(vec2(s * 0.006, sideId + 3.0)).g));
    // dark grime hugging the rails
    alb *= 1.0 - 0.25 * exp(-rSq(max(rl - 0.07, 0.0) / 0.12)) * step(0.0, rl);
  }
#endif

  // ---- utility-cut patch seam (decal) -------------------------------------------------
  if (isPatch) {
    float de = min(vDecal.z - abs(vDecal.x), vDecal.w - abs(vDecal.y));
    sealant = max(sealant, rBand(de, 0.03, wd));
    alb *= 1.0 - 0.08 * (1.0 - smoothstep(0.03, 0.25, de));
  }

  // ---- shoulder rumble strips (milled, 0.3 m pitch) ---------------------------------
  if (isShoulder) {
    float into = abs(loc) - laneHalf; // metres past the edge line
    float zoneR = step(0.3, into) * step(into, 0.7);
    float groove = rBand((fract(s / 0.3) - 0.5) * 0.3, 0.075, ws);
    alb *= 1.0 - zoneR * groove * 0.18;
    rough += zoneR * groove * 0.05;
  }

  alb = mix(alb, alb * 0.45, crackDark);
  rough = mix(rough, 0.95, crackDark);
  // sealant: satin black, dulled by road dust (glossy only when wet)
  alb = mix(alb, vec3(0.022, 0.022, 0.0225), sealant * 0.72);
  rough = mix(rough, 0.58, sealant);
  tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), sealant * 0.8));

  rMetal = 0.0;
  float rHead = 0.0;
  float rGroove = 0.0;
  if (isTrack) {
    rHead = rBand(rl - 0.031, 0.031, wl);
    rGroove = rBand(rl + 0.0215, 0.0215, wl);
    float lip = rBand(rl + 0.051, 0.008, wl);
    float rust = rBand(rl - 0.068, 0.006, wl) + rBand(rl + 0.062, 0.004, wl);
    float headStreak = 0.85 + 0.15 * nzS.a;
    alb = mix(alb, vec3(0.42, 0.43, 0.44) * headStreak, rHead);
    rough = mix(rough, 0.2 + 0.12 * (1.0 - headStreak), rHead);
    rMetal = mix(rMetal, 1.0, rHead);
    alb = mix(alb, vec3(0.012, 0.011, 0.01), rGroove);
    rough = mix(rough, 0.9, rGroove);
    alb = mix(alb, vec3(0.12, 0.11, 0.1), lip);
    rough = mix(rough, 0.55, lip);
    rMetal = mix(rMetal, 0.6, lip);
    alb = mix(alb, vec3(0.1, 0.055, 0.03), rust * 0.8);
    tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), clamp(rHead + rGroove + lip, 0.0, 1.0)));
  }

  // ---- wet: darkening, gloss, puddles in ruts / gutters / settled patches ---------------
  if (uWet > 0.001) {
    float porous = 1.0 - rMetal;
    alb *= mix(1.0, 0.52 + 0.12 * hgt, uWet * porous);
    rough = mix(rough, mix(0.18, 0.1, sealant) + 0.15 * (1.0 - hgt), uWet * porous);
    float low = max(wheel * 0.75, gut * 1.1);
    if (isPatch) low = max(low, 0.5);
    low = max(low, rGroove * 0.35) * (1.0 - 0.6 * step(0.001, rMetal));
    float pn = nzB.b * 0.65 + nzC.g * 0.35;
    float puddle = smoothstep(0.6, 0.84, pn * 0.7 + low * 0.45 + (uWet - 1.0) * 0.35);
    alb *= mix(1.0, 0.7, puddle);
    rough = mix(rough, 0.04, puddle);
    // the sky-only environment would light every puddle up like a mirror of open
    // sky; at street level most of what they reflect is facade
    rSpecOcc = 1.0 - (0.5 * puddle + 0.15) * uWet;
    tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), max(puddle, uWet * 0.55)));
  }
  // ---- snow: salt crust off the wheel paths, slush at the curb -------------------------
  if (uSnow > 0.001) {
    // tyres keep two dark wet tracks open; grey-brown slush lies between them,
    // whiter where nobody drives, and the plough leaves a ridge along the curb
    float brk = nzC.r * 0.55 + nzB.g * 0.45;
    float slush = uSnow * smoothstep(0.32, 0.62, (1.0 - wheel) * 0.62 + (brk - 0.5) * 0.9);
    vec3 slushC = mix(vec3(0.34, 0.32, 0.30), vec3(0.66, 0.67, 0.68), smoothstep(0.35, 0.75, brk + (isJunction ? -0.15 : 0.0)));
    alb *= 1.0 - 0.35 * uSnow * wheel;
    alb = mix(alb, slushC, slush * 0.9);
    rough = mix(mix(rough, 0.32, uSnow * wheel * 0.7), 0.75, slush);
    float ridge = uSnow * (1.0 - smoothstep(0.25, 0.95, curbD + (nzC.g - 0.5) * 0.7));
    alb = mix(alb, vec3(0.74, 0.755, 0.77) * (0.85 + 0.2 * nzC.b), ridge);
    rough = mix(rough, 0.9, ridge);
  }

  rAlb = alb;
  rRough = clamp(rough, 0.03, 1.0);
  rTn = tn;
}
`;

/* ------------------------------------------------------------------ */
/* sidewalk concrete, pavers, curbs                                    */
/* ------------------------------------------------------------------ */

/**
 * vWalk = (u along the curb, v from the curb face, seed, gumDensity),
 * vWalk2 = (zone v0, zone v1, panel length, newer-pour flag),
 * vRW world position, vUvW = (u, v) metres (texture laid with +v across
 * the walking direction so the broom grooves run across).
 * WALK_MODE: 0 = cast concrete walk, 1 = unit pavers, 3 = curb
 * (v = profile arc length from the gutter).
 */
export const GLSL_WALK_FRAG = /* glsl */ `
varying vec4 vWalk;
varying vec4 vWalk2;
varying vec3 vRW;
varying vec2 vUvW;
uniform vec3 uTint;
uniform vec3 uTint2;
vec3 rAlb; float rRough; float rMetal; vec3 rTn; vec2 rTnUv;

void walkSurface() {
  float u = vWalk.x;
  float v = vWalk.y;
  float seed = floor(vWalk.z * 256.0 + 0.5) / 256.0; // snapped: hashes of a raw varying flip per pixel
  float gumP = vWalk.w;
  vec2 wp = vRW.xz;
  float wu = fwidth(u);
  float wv = fwidth(v);
  vec2 tuv = vec2(u, v) / uTile;
  vec3 alb = texture2D(uAlb, tuv).rgb;
  vec4 dat = texture2D(uDat, tuv);
  vec3 tn = texture2D(uNrm, tuv).xyz * 2.0 - 1.0;
  float rough = dat.r;
  vec4 nzA = rN(wp * 0.02 + seed);
  vec4 nzC = rN(wp * 0.21 + 0.4);
  vec4 nzF = rN(vec2(u * 0.4, v * 0.4 + seed));
  float grime = 0.0;

#if WALK_MODE == 0
  // ---- cast panels: tooled joints every ~1.5 m, expansion joint every 4th --------
  float pl = max(vWalk2.z, 0.5);
  float pu = u / pl;
  float pid = floor(pu);
  float du = (fract(pu) - 0.5) * pl;
  float dJ = pl * 0.5 - abs(du);
  float jIdx = pid + step(0.0, du);
  float isExp = 1.0 - step(0.5, mod(jIdx, 4.0));
  float joint = rBand(dJ, 0.004, wu);
  float expJ = rBand(dJ, 0.009, wu) * isExp;
  // longitudinal joint down the middle of wide walks + the zone edges
  float dV = min(abs(v - vWalk2.x), abs(vWalk2.y - v));
  float vMid = (vWalk2.y - vWalk2.x) > 2.0 ? abs(v - 0.5 * (vWalk2.x + vWalk2.y)) : 99.0;
  float jointV = rBand(vMid, 0.004, wv) + rBand(dV, 0.005, wv) * 0.7;
  // smooth trowelled margins along the joints and the walk edges
  float margin = max(1.0 - smoothstep(0.045, 0.06, dJ), max(1.0 - smoothstep(0.05, 0.065, dV), 1.0 - smoothstep(0.045, 0.06, vMid)));
  tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), margin * 0.75));
  alb *= 1.0 + margin * 0.035;
  // panel-to-panel variation: pours, replacements, the odd asphalt-patched panel
  float side = vMid < 50.0 ? step(0.5 * (vWalk2.x + vWalk2.y), v) : 0.0;
  vec2 pkey = vec2(pid, seed * 31.0 + side * 7.0);
  float ph = rHash12(pkey);
  float ph2 = rHash12(pkey + 7.0);
  alb *= 0.9 + 0.14 * ph;
  float newer = max(step(0.86, ph2), vWalk2.w);
  alb = mix(alb, alb * 1.1, newer);
  float tar = step(0.975, rHash12(pkey + 3.0)) * (1.0 - newer);
  alb = mix(alb, vec3(0.095, 0.093, 0.09) * (0.7 + 0.5 * nzC.b) * (0.75 + dat.g * 0.4), tar);
  rough = mix(rough, 0.92, tar);
  // hairline cracks across some panels
  float crk = step(0.8, ph) * rBand(du - (ph2 - 0.5) * 0.9 - (nzC.g - 0.5) * 0.4, 0.002, wu);
  float j = clamp(joint + expJ + jointV, 0.0, 1.0);
  alb *= 1.0 - (joint * 0.6 + expJ * 0.85 + jointV * 0.55 + crk * 0.5);
  rough = mix(rough, 0.95, j);
  tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), j * 0.5));
#endif

#if WALK_MODE == 1
  // ---- unit pavers 200 x 100 mm, running bond along the curb -------------------
  float row = floor(v / 0.1);
  float off = mod(row, 2.0) * 0.1;
  float col = floor((u + off) / 0.2);
  vec2 cellId = vec2(col, row);
  float lu = fract((u + off) / 0.2) * 0.2;
  float lv = fract(v / 0.1) * 0.1;
  float eu = min(lu, 0.2 - lu);
  float ev = min(lv, 0.1 - lv);
  float e = min(eu, ev);
  float we = max(wu, wv);
  float jnt = rStepAA(e - 0.0025, we);
  float bevel = 1.0 - smoothstep(0.0025, 0.007, e);
  float ch = rHash12(cellId + seed * 13.0);
  float ch2 = rHash12(cellId + 51.7);
  vec3 pc = mix(uTint, uTint2, step(0.55, ch)) * (0.84 + 0.26 * ch2);
  pc *= 1.0 - 0.2 * smoothstep(0.5, 0.85, nzA.b); // dirt / tyre-black patches
  alb = alb * pc * 2.1;
  // bevel normal: tilt toward the nearest joint (fades out with distance)
  vec2 tilt = vec2(0.0);
  if (eu < ev) tilt.x = (lu < 0.1 ? -1.0 : 1.0); else tilt.y = (lv < 0.05 ? -1.0 : 1.0);
  float near = 1.0 - smoothstep(0.004, 0.012, we);
  vec2 rock = (rHash22(cellId + 3.3) - 0.5) * 0.08 * step(0.7, ch2);
  tn = normalize(vec3(tn.xy * 0.6 + (tilt * bevel * 0.45 + rock) * near, tn.z));
  vec3 sand = vec3(0.16, 0.15, 0.13);
  alb = mix(alb, sand * mix(1.0, 2.0, nzC.r), jnt);
  rough = mix(0.8, 0.97, jnt);
#endif

#if WALK_MODE == 3
  // ---- curb: grimy face, cleaner top, contraction joints every 3 m ----------------
  float face = 1.0 - smoothstep(0.1, 0.16, v);
  grime = (1.0 - smoothstep(0.0, 0.11, v)) * 0.5 + face * 0.15;
  float scuff = smoothstep(0.72, 0.8, nzF.r) * (1.0 - smoothstep(0.03, 0.09, v));
  alb *= 1.0 - scuff * 0.55;
  float cj = (fract(u / 3.0 + seed) - 0.5) * 3.0;
  alb *= 1.0 - rBand(cj, 0.005, wu) * 0.6;
  // chipped arris
  float chip = smoothstep(0.8, 0.86, nzF.b) * (1.0 - smoothstep(0.012, 0.03, abs(v - 0.125)));
  alb *= 1.0 - chip * 0.15;
  // tyre rubber marks low on the face
  float tyre = smoothstep(0.75, 0.85, nzF.g) * (1.0 - smoothstep(0.02, 0.07, v));
  alb *= 1.0 - tyre * 0.6;
  rough = mix(rough, 0.7, tyre);
#else
  // ---- stains, gum, leaf tannin, rust -------------------------------------------------
  float stain = smoothstep(0.55, 0.8, nzA.r) * 0.2 + smoothstep(0.6, 0.8, nzC.g) * 0.08;
  grime = stain;
  // gum spots: black dots 5-25 mm, dense near stops and doorways
  vec2 gc = vec2(u, v) / 0.09;
  vec2 gi = floor(gc);
  vec2 gf = fract(gc);
  float gh = rHash12(gi + seed * 7.0);
  vec2 gp = 0.2 + rHash22(gi + 1.7) * 0.6;
  float gr = 0.0025 + 0.0085 * rHash12(gi + 9.1);
  float gd = length((gf - gp) * 0.09) - gr;
  // clustered (stops, doorways), not an even speckle; old gum is flattened grey-black
  float gumCl = smoothstep(0.35, 0.75, nzA.g) * 2.2;
  float gum = step(gh, gumP * gumCl) * rStepAA(gd, max(wu, wv)) * (0.5 + 0.4 * rHash12(gi + 4.4));
  alb = mix(alb, vec3(0.05, 0.048, 0.046) * (0.7 + 0.6 * rHash12(gi + 2.2)), gum);
  rough = mix(rough, 0.55, gum);
#endif
#if WALK_MODE == 1
  alb *= 1.0 - grime;
#else
  alb *= uTint * (1.0 - grime);
#endif

  if (uWet > 0.001) {
    alb *= mix(1.0, 0.68, uWet);
    rough = mix(rough, 0.3, uWet);
    tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), uWet * 0.4));
  }
  if (uSnow > 0.001) {
    float cover = uSnow * smoothstep(0.2, 0.6, nzC.r * 0.5 + uSnow * 0.7);
    alb = mix(alb, vec3(0.8, 0.81, 0.83), cover);
    rough = mix(rough, 0.85, cover);
  }
  rAlb = alb;
  rRough = clamp(rough, 0.05, 1.0);
  rMetal = 0.0;
  rTn = tn;
  rTnUv = vUvW;
}
`;

/* ------------------------------------------------------------------ */
/* paint                                                               */
/* ------------------------------------------------------------------ */

/**
 * Road paint. vMark = (laneLocal for wheel-path wear (|x| > 50 = none),
 * base wear 0..1, style (0 paint, 1 thermoplastic, 2 ghost), seed).
 * The asphalt relief shows through the film; worn areas go transparent.
 */
export const GLSL_PAINT_FRAG = /* glsl */ `
varying vec4 vMark;
varying vec3 vRW;
uniform vec3 uPaint;
uniform float uPaintRough;
vec3 rAlb; float rRough; float rAlpha; vec3 rTn; float rMetal;

void paintSurface() {
  vec2 wp = vRW.xz;
  RSurf sf = rSampleSurf(wp, 0.0);
  float hgt = sf.dat.a;
  float style = vMark.z;
  float seed = floor(vMark.w * 256.0 + 0.5) / 256.0;
  float wear = vMark.y;
  float wheel = abs(vMark.x) < 50.0 ? exp(-rSq((abs(vMark.x) - 0.8) / 0.32)) : 0.0;
  float big = rN(wp * 0.13 + seed).b;
  float mid = rN(wp * 0.5 + seed * 0.3).a;
  float fine = rN(wp * 2.1 + 0.3).a;
  float n = big * 0.55 + mid * 0.3 + fine * 0.15;
  float wn = fwidth(n);
  float thresh = wear * 0.75 + wheel * (0.45 + wear * 0.3);
  float cov;
  if (style > 0.5 && style < 1.5) {
    // thermoplastic: chips off in flakes with crisp edges
    cov = rStepAA(thresh - n, wn * 1.2);
  } else {
    cov = smoothstep(thresh - 0.12, thresh + 0.1, n);
  }
  // thin film: binder valleys hold less paint
  cov *= mix(0.72, 1.0, smoothstep(0.15, 0.5, hgt));
  vec3 col = uPaint;
  // dirt and tyre rubber dull the paint, more in wheel paths
  col *= 1.0 - (0.1 + wheel * 0.2 + wear * 0.12) * (0.6 + 0.4 * big);
  col *= 0.92 + 0.08 * hgt;
  float rough = uPaintRough - 0.12 * hgt;
  if (style > 1.5) {
    // ghost of an old line: ground-off scar / painted-over residue
    col = mix(sf.alb * 0.8, uPaint * 0.55, 0.35);
    cov *= 0.45;
    rough = 0.8;
  }
  vec3 tn = sf.tn;
  tn.xy *= 0.55;
  if (uWet > 0.001) {
    col *= mix(1.0, 0.85, uWet);
    rough = mix(rough, 0.18, uWet);
    tn = normalize(mix(tn, vec3(0.0, 0.0, 1.0), uWet * 0.6));
  }
  if (uSnow > 0.001) cov *= 1.0 - uSnow * 0.72;
  rAlb = col;
  rRough = clamp(rough, 0.05, 1.0);
  rAlpha = clamp(cov, 0.0, 1.0);
  rTn = normalize(tn);
  rMetal = 0.0;
}
`;

/* ------------------------------------------------------------------ */
/* material patching                                                   */
/* ------------------------------------------------------------------ */

export interface ShaderPatch {
  /** Extra vertex attributes: name → GLSL type. */
  attributes: Record<string, string>;
  /** Varyings assigned from attributes: varyingName → attributeName. */
  varyings: Record<string, string>;
  /** Pass world position as vRW. */
  worldPos?: boolean;
  /** Pass uv as vUvW (vec2). */
  uvVarying?: boolean;
  /** GLSL appended to the fragment header (after <common>). */
  fragHeader: string;
  /** GLSL run at <map_fragment>; must set rAlb / rRough / rMetal / rTn (and rAlpha if used). */
  fragMain: string;
  /** How rTn is mapped to view space. */
  normalMode: 'world' | 'uv';
  /** Write rAlpha into diffuseColor.a. */
  alpha?: boolean;
  /** Write rMetal into metalnessFactor. */
  metal?: boolean;
  defines?: Record<string, string | number>;
  uniforms: Record<string, THREE.IUniform>;
  cacheKey: string;
}

/** Add only the street-canyon ambient correction to a plain standard material. */
export function applyCanyon(mat: THREE.MeshStandardMaterial, uCanyon: THREE.IUniform<number>): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCanyon = uCanyon;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_CANYON}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n rCanyonAmbient(reflectedLight);`);
  };
  mat.customProgramCacheKey = () => 'road-iron-canyon';
}

/** Hook a ShaderPatch into a standard material. */
export function applyPatch(mat: THREE.MeshStandardMaterial, p: ShaderPatch): void {
  mat.defines = { ...(mat.defines ?? {}), ...(p.defines ?? {}) };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, p.uniforms, wetMirrorUniforms);
    const attrDecl = Object.entries(p.attributes)
      .map(([n, t]) => `attribute ${t} ${n};`)
      .join('\n');
    const varDecl = Object.entries(p.varyings)
      .map(([v, a]) => `varying ${p.attributes[a]} ${v};`)
      .join('\n');
    const varAssign = Object.entries(p.varyings)
      .map(([v, a]) => `${v} = ${a};`)
      .join('\n');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${attrDecl}\n${varDecl}\n${p.worldPos ? 'varying vec3 vRW;' : ''}\n${p.uvVarying ? 'varying vec2 vUvW;' : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>\n${varAssign}\n${p.worldPos ? 'vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;' : ''}\n${p.uvVarying ? 'vUvW = uv;' : ''}`,
      );
    const normalCode =
      p.normalMode === 'world'
        ? 'normal = rWorldTangentNormal(normal, rTn, vec3(1.0, 0.0, 0.0));'
        : 'normal = rPerturbUV(-vViewPosition, normal, rTn, rTnUv);';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${p.fragHeader}`)
      .replace('#include <map_fragment>', `${p.fragMain}\n diffuseColor.rgb = rAlb;${p.alpha ? '\n diffuseColor.a *= rAlpha;' : ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = rRough;')
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${p.metal ? ' metalnessFactor = rMetal;' : ' metalnessFactor = 0.0;'}`)
      .replace('#include <normal_fragment_maps>', normalCode)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n rCanyonAmbient(reflectedLight);${p.worldPos ? '\n rWetMirror(reflectedLight, vRW, rTn, rRough, uWet);' : ''}`);
  };
  mat.customProgramCacheKey = () => p.cacheKey;
  mat.needsUpdate = true;
}
