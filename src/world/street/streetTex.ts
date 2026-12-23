/**
 * Procedural surface textures for street hardware, all canvas-generated and
 * cached: spun-concrete and weathered-wood pole wraps (with optional gig
 * poster/staple bands), galvanized zinc mottling, signal-lens Fresnel/LED
 * patterns, cast-iron tree grates and truncated-dome tactile plates, tree-pit
 * soil, bench/A-frame wood, solar cells, and subtle paint-grime for the
 * yellow signal housings. Colour maps are sRGB, normal/roughness maps linear.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';
import { colorTex, dataTex, makeCanvas, noise2, normalCanvas, paintPixels } from './canvasKit';

const cache = new Map<string, THREE.Texture>();
function cached<T extends THREE.Texture>(key: string, make: () => T): T {
  const hit = cache.get(key) as T | undefined;
  if (hit) return hit;
  const t = make();
  t.name = key;
  cache.set(key, t);
  return t;
}

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

/* ------------------------------------------------------------------ */
/* pole wraps (u = around, v = up; one texture spans the pole height)  */
/* ------------------------------------------------------------------ */

/** Poster band: layered paper gig posters + rusted staples, 0.8–2.2 m up a pole. */
function posterBand(g: CanvasRenderingContext2D, W: number, H: number, poleH: number, seed: number): void {
  const rng = mulberry32(seed);
  const yOf = (m: number): number => H * (1 - m / poleH);
  const top = yOf(2.25);
  const bot = yOf(0.75);
  const palette = ['#f1efe6', '#ece4c8', '#f06aa8', '#f4e04a', '#8fd0e8', '#f2f2ee', '#e9a23b', '#d9d4c4', '#b9e06a', '#f3a7c2'];
  for (let i = 0; i < 26; i++) {
    const w = W * (0.18 + rng() * 0.3);
    const h = (bot - top) * (0.22 + rng() * 0.35);
    const x = rng() * W;
    const y = top + rng() * (bot - top - h * 0.6);
    const col = palette[Math.floor(rng() * palette.length)];
    for (const dx of [0, -W]) {
      // posters wrap around the seam
      g.fillStyle = col;
      g.globalAlpha = 0.65 + rng() * 0.35;
      g.fillRect(x + dx, y, w, h);
      // printed blocks / text lines
      g.globalAlpha = 0.55;
      g.fillStyle = rng() < 0.5 ? '#1d1d1f' : '#a2231d';
      for (let k = 0; k < 4; k++) g.fillRect(x + dx + w * 0.1, y + h * (0.12 + k * 0.2), w * (0.4 + rng() * 0.45), Math.max(1, h * 0.06));
    }
    // torn lower edge: weathered back to the surface colour
    g.globalAlpha = 1;
  }
  // tears: scrape patches revealing older layers
  for (let i = 0; i < 18; i++) {
    g.fillStyle = rng() < 0.5 ? 'rgba(210,205,190,0.55)' : 'rgba(120,110,95,0.35)';
    g.fillRect(rng() * W, top + rng() * (bot - top), 2 + rng() * 10, 2 + rng() * 14);
  }
  // staples: thousands of rusty specks
  for (let i = 0; i < 900; i++) {
    const x = rng() * W;
    const y = top - 6 + rng() * (bot - top + 12);
    g.fillStyle = rng() < 0.6 ? 'rgba(92,74,58,0.9)' : 'rgba(150,150,145,0.9)';
    g.fillRect(x, y, rng() < 0.5 ? 2 : 1, 1);
  }
  g.globalAlpha = 1;
}

/** Spun-concrete streetlight / TTC pole: #A6A49E with aggregate, water stains, grimy base. */
export function concretePoleTex(postered = false, seed = 1): THREE.CanvasTexture {
  return cached(`concPole${postered ? 'P' : ''}${seed}`, () => {
    const W = 128;
    const H = 512;
    const poleH = 10;
    const [c, g] = makeCanvas(W, H);
    const n = noise2(W, H, 11 + seed, 3, 24, 4);
    const streak = noise2(W, H, 23 + seed, 10, 2, 3);
    const rng = mulberry32(5 + seed);
    paintPixels(g, W, H, (x, y, i) => {
      const hM = poleH * (1 - y / H);
      // base: light warm grey, slight vertical water streaks (darker)
      let v = 166 + (n[i] - 0.5) * 18;
      const st = Math.max(0, streak[i] - 0.55) * 60;
      v -= st;
      // splash / road grime band near the base
      if (hM < 0.9) v -= (0.9 - hM) * 38;
      // aggregate speckle
      const sp = rng();
      if (sp < 0.05) v -= 26;
      else if (sp > 0.97) v += 18;
      return [clamp255(v + 2), clamp255(v), clamp255(v - 6)];
    });
    // rust drip under the hand-hole / band clamps
    g.fillStyle = 'rgba(120,80,50,0.25)';
    g.fillRect(W * 0.46, H * (1 - 0.9 / poleH), 3, H * (0.4 / poleH));
    if (postered) posterBand(g, W, H, poleH, 77 + seed);
    return colorTex(c, true);
  });
}

/** Weathered Toronto Hydro wood pole: silver-grey #8C857B, checks, darker creosoted base. */
export function woodPoleTex(postered = false, fresh = false): THREE.CanvasTexture {
  return cached(`woodPole${postered ? 'P' : ''}${fresh ? 'F' : ''}`, () => {
    const W = 128;
    const H = 1024;
    const poleH = 13;
    const [c, g] = makeCanvas(W, H);
    const grain = noise2(W, H, fresh ? 41 : 31, 24, 2, 4, 0.6);
    const blotch = noise2(W, H, 37, 3, 10, 3);
    const base: [number, number, number] = fresh ? [96, 77, 58] : [140, 133, 123];
    paintPixels(g, W, H, (x, y, i) => {
      const hM = poleH * (1 - y / H);
      let k = 1 + (grain[i] - 0.5) * 0.28 + (blotch[i] - 0.5) * 0.16;
      // checks (deep drying cracks): dark thin vertical lines
      if (grain[i] < 0.24) k *= 0.62;
      if (hM < 1.4) k *= 0.78 + hM * 0.15; // ground-line darkening
      return [clamp255(base[0] * k), clamp255(base[1] * k), clamp255(base[2] * k * 0.98)];
    });
    // aluminium pole tag at 1.8 m
    const ty = H * (1 - 1.8 / poleH);
    g.fillStyle = '#c4c7c8';
    g.fillRect(W * 0.18, ty, W * 0.1, 10);
    g.fillStyle = '#4a4c4e';
    g.fillRect(W * 0.19, ty + 3, W * 0.08, 2);
    if (postered) posterBand(g, W, H, poleH, 91);
    return colorTex(c, true);
  });
}

/** Normal map for the wood grain (vertical checks). */
export function woodPoleNormal(): THREE.CanvasTexture {
  return cached('woodPoleN', () => {
    const W = 128;
    const H = 512;
    const n = noise2(W, H, 31, 24, 1, 4, 0.6);
    return dataTex(normalCanvas(n, W, H, 6), true);
  });
}

/** Hot-dip galvanized zinc: mottled spangle, salt rust bloom near the base. */
export function galvTex(aged = false): THREE.CanvasTexture {
  return cached(`galv${aged ? 'A' : ''}`, () => {
    const W = 128;
    const H = 512;
    const poleH = 7.6;
    const [c, g] = makeCanvas(W, H);
    const sp = noise2(W, H, 51, 16, 64, 3, 0.7);
    const mot = noise2(W, H, 53, 3, 8, 3);
    const rust = noise2(W, H, 57, 8, 20, 3);
    paintPixels(g, W, H, (x, y, i) => {
      const hM = poleH * (1 - y / H);
      let v = (aged ? 128 : 158) + (sp[i] - 0.5) * 26 + (mot[i] - 0.5) * 30;
      let r = v;
      let gg = v + 2;
      let b = v + 5;
      if (hM < 0.6 && rust[i] > 0.45) {
        const t = Math.min(1, (0.6 - hM) * 2.2) * (rust[i] - 0.45) * 2;
        r = r * (1 - t) + 118 * t;
        gg = gg * (1 - t) + 84 * t;
        b = b * (1 - t) + 60 * t;
      }
      return [clamp255(r), clamp255(gg), clamp255(b)];
    });
    return colorTex(c, true);
  });
}

/* ------------------------------------------------------------------ */
/* signal lens                                                         */
/* ------------------------------------------------------------------ */

/** Fresnel rings + LED dot grid, greyscale (multiplies lens albedo and emission). */
export function lensTex(): THREE.CanvasTexture {
  return cached('lens', () => {
    const S = 128;
    const [c, g] = makeCanvas(S, S);
    paintPixels(g, S, S, (x, y) => {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      // concentric Fresnel steps
      const ring = 0.86 + 0.14 * Math.cos(r * 60);
      // LED dot grid (lit dots brighter than the gaps)
      const gx = Math.cos(((x + 0.5) / S) * Math.PI * 2 * 14);
      const gy = Math.cos(((y + 0.5) / S) * Math.PI * 2 * 14);
      const dot = 0.8 + 0.2 * Math.max(0, gx * gy);
      // vignette toward the bezel
      const edge = r > 0.92 ? 0.55 : 1;
      const v = 255 * ring * dot * edge;
      return [v, v, v];
    });
    return colorTex(c, false, 4);
  });
}

/* ------------------------------------------------------------------ */
/* cast iron                                                           */
/* ------------------------------------------------------------------ */

/** Radial-slot cast-iron tree grate (square), with the central trunk opening. */
export function treeGrateTex(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const map = cached('grateMap', () => {
    const S = 512;
    const [c, g] = makeCanvas(S, S);
    const h = grateHeight(S);
    const rust = noise2(S, S, 71, 6, 6, 4);
    paintPixels(g, S, S, (x, y, i) => {
      const v = h[i];
      if (v < 0.5) {
        // slot: soil/butts/leaves far below
        const d = 40 + rust[i] * 30;
        return [d * 1.15, d, d * 0.8];
      }
      const w = rust[i];
      // dark charcoal iron with brown rust wear on the raised bars
      const r = 44 + w * 50;
      const gg = 42 + w * 30;
      const b = 40 + w * 16;
      return [r, gg, b];
    });
    return colorTex(c, false);
  });
  const normal = cached('grateNormal', () => {
    const S = 512;
    return dataTex(normalCanvas(grateHeight(S), S, S, 10), false);
  });
  return { map, normal };
}

let grateH: Float32Array | null = null;
function grateHeight(S: number): Float32Array {
  if (grateH) return grateH;
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      let solid = 1;
      if (r < 0.14) solid = 0; // trunk opening
      else if (r < 0.165) solid = 1; // inner ring
      else if (Math.abs(dx) < 0.47 && Math.abs(dy) < 0.47) {
        // radial slots between spokes, broken by concentric rings
        const spoke = Math.abs(Math.sin(a * 24)) < 0.38;
        const ring = Math.abs(((r - 0.165) / 0.075) % 1) < 0.18;
        solid = spoke || ring ? 1 : 0;
      }
      out[y * S + x] = solid;
    }
  }
  grateH = out;
  return out;
}

/** Truncated-dome tactile plate (one 0.6 m module), neutral iron tone; tinted per material. */
export function tactileTex(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const S = 256;
  const domes = 10;
  const height = (): Float32Array => {
    const out = new Float32Array(S * S);
    const cell = S / domes;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const cx = ((x % cell) + 0.5) / cell - 0.5;
        const cy = ((y % cell) + 0.5) / cell - 0.5;
        const r = Math.hypot(cx, cy);
        out[y * S + x] = r < 0.27 ? 1 : r < 0.36 ? (0.36 - r) / 0.09 : 0;
      }
    }
    return out;
  };
  const map = cached('tactileMap', () => {
    const [c, g] = makeCanvas(S, S);
    const h = height();
    const n = noise2(S, S, 81, 5, 5, 4);
    paintPixels(g, S, S, (x, y, i) => {
      // dome tops are scuffed brighter, the field carries the rust patina
      const v = 150 + (n[i] - 0.5) * 70 + h[i] * 35;
      return [clamp255(v), clamp255(v * 0.92), clamp255(v * 0.86)];
    });
    return colorTex(c, true);
  });
  const normal = cached('tactileNormal', () => dataTex(normalCanvas(height(), S, S, 3.5), true));
  return { map, normal };
}

/** Open tree pit: trodden soil, pebbles, butts and a few fallen leaflets. */
export function soilTex(): THREE.CanvasTexture {
  return cached('soil', () => {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    const n = noise2(S, S, 91, 6, 6, 5, 0.55);
    // dark compacted soil + shredded-bark mulch
    paintPixels(g, S, S, (x, y, i) => {
      const v = n[i];
      return [clamp255(50 + v * 42), clamp255(39 + v * 32), clamp255(30 + v * 24)];
    });
    const rng = mulberry32(93);
    for (let i = 0; i < 520; i++) {
      const t = rng();
      if (t < 0.7) {
        // bark chips: elongated, red-brown
        g.fillStyle = t < 0.35 ? '#5a3a26' : '#73503a';
        g.beginPath();
        g.ellipse(rng() * S, rng() * S, 2 + rng() * 4, 0.8 + rng(), rng() * 3.1, 0, Math.PI * 2);
        g.fill();
      } else {
        // small stones, cigarette butts, a bottle cap now and then
        g.fillStyle = t < 0.9 ? '#7d766c' : t < 0.97 ? '#d9d3c2' : '#c9a23a';
        const r = t < 0.9 ? 1.5 + rng() * 2 : 1.4;
        g.beginPath();
        g.ellipse(rng() * S, rng() * S, r, r * (0.6 + rng() * 0.4), rng() * 3, 0, Math.PI * 2);
        g.fill();
      }
    }
    // a few weeds
    for (let i = 0; i < 10; i++) {
      const x = rng() * S;
      const y = rng() * S;
      g.strokeStyle = rng() < 0.5 ? '#4c6a2c' : '#5f7d35';
      g.lineWidth = 1.2;
      for (let k = 0; k < 5; k++) {
        const a = rng() * Math.PI * 2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * (3 + rng() * 5), y + Math.sin(a) * (3 + rng() * 5));
        g.stroke();
      }
    }
    return colorTex(c, true);
  });
}

/** Grey river-stone mulch (decorative tree pits). */
export function pebbleTex(): THREE.CanvasTexture {
  return cached('pebble', () => {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    g.fillStyle = '#4a4641';
    g.fillRect(0, 0, S, S);
    const rng = mulberry32(97);
    for (let i = 0; i < 1400; i++) {
      const v = 110 + rng() * 80;
      const w = rng() < 0.3 ? 6 : 0;
      g.fillStyle = `rgb(${v + w},${v - 2 + w * 0.6},${v - 8})`;
      const r = 2 + rng() * 3.5;
      const x = rng() * S;
      const y = rng() * S;
      g.beginPath();
      g.ellipse(x, y, r, r * (0.6 + rng() * 0.35), rng() * 3.1, 0, Math.PI * 2);
      g.fill();
      // soft highlight
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.beginPath();
      g.ellipse(x - r * 0.25, y - r * 0.25, r * 0.45, r * 0.3, 0, 0, Math.PI * 2);
      g.fill();
    }
    return colorTex(c, true);
  });
}

/* ------------------------------------------------------------------ */
/* wood, solar, grime                                                  */
/* ------------------------------------------------------------------ */

/** Hardwood slat grain along U (bench slats, A-frame legs). */
export function slatWoodTex(): THREE.CanvasTexture {
  return cached('slatWood', () => {
    const W = 512;
    const H = 64;
    const [c, g] = makeCanvas(W, H);
    const n = noise2(W, H, 101, 2, 16, 4, 0.6);
    const fine = noise2(W, H, 103, 60, 8, 2, 0.5);
    paintPixels(g, W, H, (x, y, i) => {
      const k = 0.82 + n[i] * 0.3 + (fine[i] - 0.5) * 0.12;
      // weathered teak: warm brown greying out
      return [clamp255(128 * k), clamp255(104 * k), clamp255(80 * k)];
    });
    return colorTex(c, true);
  });
}

/** Monocrystalline solar panel: blue-black cells with silver busbars. */
export function solarTex(): THREE.CanvasTexture {
  return cached('solar', () => {
    const S = 128;
    const [c, g] = makeCanvas(S, S);
    g.fillStyle = '#c8ccd0';
    g.fillRect(0, 0, S, S);
    const cells = 4;
    const cs = S / cells;
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < cells; j++) {
        g.fillStyle = '#18202e';
        g.fillRect(i * cs + 1.5, j * cs + 1.5, cs - 3, cs - 3);
        g.fillStyle = 'rgba(170,180,190,0.6)';
        for (const f of [0.33, 0.66]) g.fillRect(i * cs + 1.5, j * cs + cs * f, cs - 3, 1);
      }
    }
    return colorTex(c, true);
  });
}

/** Subtle paint grime: dust bloom + faint vertical streaks (multiplies paint colour). */
export function grimeTex(): THREE.CanvasTexture {
  return cached('grime', () => {
    const S = 128;
    const [c, g] = makeCanvas(S, S);
    const n = noise2(S, S, 111, 4, 4, 4);
    const st = noise2(S, S, 113, 24, 2, 3);
    paintPixels(g, S, S, (x, y, i) => {
      const v = 255 * (0.9 + (n[i] - 0.5) * 0.12 - Math.max(0, st[i] - 0.6) * 0.25);
      return [v, v, v * 0.98];
    });
    return colorTex(c, true);
  });
}

/** Roughness variation for weathered paint (G channel), linear. */
export function grimeRough(): THREE.CanvasTexture {
  return cached('grimeRough', () => {
    const S = 128;
    const [c, g] = makeCanvas(S, S);
    const n = noise2(S, S, 121, 5, 5, 4);
    paintPixels(g, S, S, (x, y, i) => {
      const v = 255 * (0.75 + (n[i] - 0.5) * 0.4);
      return [v, v, v];
    });
    return dataTex(c, true);
  });
}

/** Bicycle spoke disc: radial spokes + hub flange on transparent ground (alpha-to-coverage). */
export function spokeTex(): THREE.CanvasTexture {
  return cached('spokes', () => {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    g.clearRect(0, 0, S, S);
    g.strokeStyle = 'rgba(200,204,208,1)';
    g.lineWidth = 1.6;
    const n = 32;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      // tangential lacing: spokes leave the hub offset from the centre
      const off = (i % 2 === 0 ? 1 : -1) * 0.35;
      g.beginPath();
      g.moveTo(S / 2 + Math.cos(a + off) * S * 0.04, S / 2 + Math.sin(a + off) * S * 0.04);
      g.lineTo(S / 2 + Math.cos(a) * S * 0.49, S / 2 + Math.sin(a) * S * 0.49);
      g.stroke();
    }
    g.fillStyle = 'rgba(190,194,198,1)';
    g.beginPath();
    g.arc(S / 2, S / 2, S * 0.05, 0, Math.PI * 2);
    g.fill();
    const t = colorTex(c, false, 4);
    return t;
  });
}

/** Fine glass frit dot band (white dots, alpha) for shelter glass at eye level. */
export function fritTex(): THREE.CanvasTexture {
  return cached('frit', () => {
    const W = 256;
    const H = 32;
    const [c, g] = makeCanvas(W, H);
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(236,238,236,1)';
    for (let y = 4; y < H; y += 8) {
      for (let x = (y / 8) % 2 === 0 ? 4 : 8; x < W; x += 8) {
        g.beginPath();
        g.arc(x, y, 2.2, 0, Math.PI * 2);
        g.fill();
      }
    }
    return colorTex(c, true);
  });
}
