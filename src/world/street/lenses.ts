/**
 * Signal optics. Every vehicle-signal lens, arrow and PXO beacon in the city
 * is one slot in a `LensBank`: the lens geometry carries its slot index in
 * the integer part of uv.x, and a 2-row DataTexture holds each slot's lit
 * colour × intensity (row 0) and unlit tint (row 1). A single
 * MeshStandardMaterial (patched with onBeforeCompile) reads it, so all lenses
 * batch into one draw call while each switches independently. Lit LEDs use
 * the research colours (red #FF2A10, amber #FFA000, teal-green #00E6A8);
 * unlit lenses are dark-tinted, not black, with a Fresnel/LED-dot pattern.
 *
 * Pedestrian heads work the same way through a `PedBank`: each face shows
 * one cell of a 64-cell atlas (blank, white walking person, steady orange
 * hand, hand + countdown digits 1–30, digits only for the flash-off half).
 */

import * as THREE from 'three';
import { makeCanvas, colorTex } from './canvasKit';
import { lensTex } from './streetTex';

export type LensColor = 'red' | 'amber' | 'green' | 'black' | 'beacon';

const ON: Record<LensColor, number> = {
  red: 0xff2a10,
  amber: 0xffa000,
  green: 0x00e6a8,
  black: 0x000000,
  beacon: 0xffa000,
};
const OFF: Record<LensColor, number> = {
  red: 0x3a0f0c,
  amber: 0x3a2808,
  green: 0x0d2a24,
  black: 0x0c0c0c,
  beacon: 0x3a2808,
};
/** Peak emissive gain per colour (HDR, tuned against the bloom threshold). */
const GAIN: Record<LensColor, number> = { red: 7.5, amber: 6.5, green: 6.5, black: 0, beacon: 7 };
const MAX_GAIN = 8;

const tmpC = new THREE.Color();

/** Encode a slot into a geometry's UVs (uv.x = slot + local u squeezed into (0.02, 0.98)). */
export function encodeSlot(g: THREE.BufferGeometry, slot: number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, slot + 0.02 + Math.min(1, Math.max(0, uv.getX(i))) * 0.96);
  return g;
}

export class LensBank {
  private onRGB: number[] = [];
  private offRGB: number[] = [];
  private gain: number[] = [];
  private level: number[] = [];
  private data: Uint8Array | null = null;
  private tex: THREE.DataTexture | null = null;
  private dirty = true;
  private uniforms = { uLensState: { value: null as THREE.DataTexture | null }, uLensW: { value: 1 } };
  readonly material: THREE.MeshStandardMaterial;

  constructor() {
    const pattern = lensTex();
    pattern.wrapS = pattern.wrapT = THREE.RepeatWrapping;
    pattern.needsUpdate = true;
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, map: pattern, roughness: 0.22, metalness: 0, emissive: 0xffffff, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    this.material.defines = { USE_UV: '' };
    this.material.name = 'signalLens';
    const u = this.uniforms;
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uLensState = u.uLensState;
      sh.uniforms.uLensW = u.uLensW;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uLensState;\nuniform float uLensW;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float lensSlot = floor(vUv.x);
          float lensU = (lensSlot + 0.5) / uLensW;
          vec4 lensOn = texture2D(uLensState, vec2(lensU, 0.25));
          vec3 lensOff = texture2D(uLensState, vec2(lensU, 0.75)).rgb;
          diffuseColor.rgb = lensOff * (0.75 + 0.25 * sampledDiffuseColor.r);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `totalEmissiveRadiance = lensOn.rgb * lensOn.a * ${MAX_GAIN.toFixed(1)} * (0.82 + 0.18 * sampledDiffuseColor.r);`,
        );
    };
    this.material.customProgramCacheKey = () => 'signalLensBank';
  }

  /** Reserve a lens slot of the given colour; returns the slot index. */
  alloc(color: LensColor, gainScale = 1): number {
    const i = this.gain.length;
    tmpC.setHex(ON[color]);
    this.onRGB.push(tmpC.r, tmpC.g, tmpC.b);
    tmpC.setHex(OFF[color]);
    this.offRGB.push(tmpC.r, tmpC.g, tmpC.b);
    this.gain.push(GAIN[color] * gainScale);
    this.level.push(0);
    this.dirty = true;
    return i;
  }

  /** Set a slot's brightness (0 = off, 1 = fully lit). */
  set(slot: number, on: number): void {
    if (this.level[slot] !== on) {
      this.level[slot] = on;
      this.dirty = true;
    }
  }

  get count(): number {
    return this.gain.length;
  }

  /** Upload changed state (call once per frame after all set() calls). */
  flush(): void {
    const n = Math.max(1, this.gain.length);
    if (!this.data || this.data.length !== n * 8) {
      this.data = new Uint8Array(n * 8);
      this.tex?.dispose();
      this.tex = new THREE.DataTexture(this.data, n, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
      this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
      this.tex.generateMipmaps = false;
      this.tex.colorSpace = THREE.NoColorSpace;
      this.uniforms.uLensState.value = this.tex;
      this.uniforms.uLensW.value = n;
      this.dirty = true;
    }
    if (!this.dirty) return;
    const d = this.data;
    for (let i = 0; i < this.gain.length; i++) {
      const a = Math.min(1, (this.level[i] * this.gain[i]) / MAX_GAIN);
      d[i * 4] = this.onRGB[i * 3] * 255;
      d[i * 4 + 1] = this.onRGB[i * 3 + 1] * 255;
      d[i * 4 + 2] = this.onRGB[i * 3 + 2] * 255;
      d[i * 4 + 3] = a * 255;
      const o = (n + i) * 4;
      d[o] = this.offRGB[i * 3] * 255;
      d[o + 1] = this.offRGB[i * 3 + 1] * 255;
      d[o + 2] = this.offRGB[i * 3 + 2] * 255;
      d[o + 3] = 255;
    }
    this.tex!.needsUpdate = true;
    this.dirty = false;
  }
}

/* ------------------------------------------------------------------ */
/* pedestrian heads                                                    */
/* ------------------------------------------------------------------ */

const CELLS = 8; // 8×8 atlas
const CELL = 128;
export const PED_BLANK = 0;
export const PED_WALK = 1;
export const PED_HAND = 2;
/** Cell for the flashing-hand phase: hand lit (flashOn) or not, with `n` seconds left. */
export function pedCountCell(n: number, flashOn: boolean): number {
  const k = Math.max(1, Math.min(30, Math.ceil(n)));
  return (flashOn ? 2 : 32) + k;
}

/** Seven-segment layout: [x, y, w, h] in a 1×2 digit box. */
const SEG: Array<[number, number, number, number]> = [
  [0.14, 0.0, 0.72, 0.12], // a
  [0.86, 0.06, 0.14, 0.88], // b
  [0.86, 1.06, 0.14, 0.88], // c
  [0.14, 1.88, 0.72, 0.12], // d
  [0.0, 1.06, 0.14, 0.88], // e
  [0.0, 0.06, 0.14, 0.88], // f
  [0.14, 0.94, 0.72, 0.12], // g
];
const DIGITS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

function drawDigit(g: CanvasRenderingContext2D, d: string, x: number, y: number, w: number, h: number): void {
  for (const ch of d) {
    const s = SEG['abcdefg'.indexOf(ch)];
    g.fillRect(x + s[0] * w, y + (s[1] / 2) * h, s[2] * w, (s[3] / 2) * h);
  }
}

function drawHand(g: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  g.beginPath();
  // palm
  g.moveTo(cx - 0.3 * s, cy + 0.5 * s);
  g.lineTo(cx + 0.32 * s, cy + 0.5 * s);
  g.lineTo(cx + 0.36 * s, cy + 0.02 * s);
  // thumb out to the right
  g.lineTo(cx + 0.52 * s, cy - 0.12 * s);
  g.lineTo(cx + 0.44 * s, cy - 0.2 * s);
  g.lineTo(cx + 0.3 * s, cy - 0.08 * s);
  // four fingers up
  const fingers: Array<[number, number]> = [[0.2, -0.46], [0.06, -0.56], [-0.08, -0.54], [-0.22, -0.44]];
  for (const [fx, fy] of fingers) {
    g.lineTo(cx + (fx + 0.06) * s, cy - 0.08 * s);
    g.lineTo(cx + (fx + 0.06) * s, cy + fy * s);
    g.lineTo(cx + (fx - 0.06) * s, cy + fy * s);
    g.lineTo(cx + (fx - 0.06) * s, cy - 0.08 * s);
  }
  g.lineTo(cx - 0.3 * s, cy - 0.02 * s);
  g.closePath();
  g.fill();
}

function drawWalker(g: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  g.beginPath();
  g.arc(cx + 0.02 * s, cy - 0.5 * s, 0.1 * s, 0, Math.PI * 2);
  g.fill();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 0.13 * s;
  g.beginPath();
  // torso leaning forward, legs mid-stride, arms swinging
  g.moveTo(cx + 0.02 * s, cy - 0.34 * s);
  g.lineTo(cx - 0.04 * s, cy + 0.08 * s);
  g.lineTo(cx - 0.28 * s, cy + 0.52 * s);
  g.moveTo(cx - 0.04 * s, cy + 0.08 * s);
  g.lineTo(cx + 0.1 * s, cy + 0.28 * s);
  g.lineTo(cx + 0.24 * s, cy + 0.52 * s);
  g.moveTo(cx - 0.24 * s, cy - 0.02 * s);
  g.lineTo(cx + 0.0 * s, cy - 0.26 * s);
  g.lineTo(cx + 0.24 * s, cy - 0.06 * s);
  g.stroke();
}

let pedAtlasLit: THREE.CanvasTexture | null = null;
let pedFaceOff: THREE.CanvasTexture | null = null;

/** LED pixel mask: multiplies lit symbols so close-ups show dot structure. */
function ledMask(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  g.fillStyle = 'rgba(0,0,0,0.42)';
  for (let yy = 0; yy < h; yy += 3) g.fillRect(x, y + yy, w, 1);
  for (let xx = 0; xx < w; xx += 3) g.fillRect(x + xx, y, 1, h);
}

function pedLitAtlas(): THREE.CanvasTexture {
  if (pedAtlasLit) return pedAtlasLit;
  const [c, g] = makeCanvas(CELLS * CELL, CELLS * CELL);
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const WHITE = '#f2f4ff';
  const ORANGE = '#ff6a10';
  for (let i = 0; i < CELLS * CELLS; i++) {
    const x = (i % CELLS) * CELL;
    const y = Math.floor(i / CELLS) * CELL;
    if (i === PED_WALK) {
      g.fillStyle = WHITE;
      g.strokeStyle = WHITE;
      drawWalker(g, x + CELL * 0.27, y + CELL * 0.52, CELL * 0.62);
    } else if (i === PED_HAND || (i >= 3 && i <= 32)) {
      g.fillStyle = ORANGE;
      drawHand(g, x + CELL * 0.27, y + CELL * 0.54, CELL * 0.58);
    }
    const n = i >= 3 && i <= 32 ? i - 2 : i >= 33 && i <= 62 ? i - 32 : 0;
    if (n > 0) {
      g.fillStyle = ORANGE;
      const s = String(n).padStart(2, ' ');
      const dw = CELL * 0.17;
      const dh = CELL * 0.5;
      for (let k = 0; k < 2; k++) {
        const ch = s[k];
        if (ch !== ' ') drawDigit(g, DIGITS[Number(ch)], x + CELL * (0.56 + k * 0.22), y + CELL * 0.25, dw, dh);
      }
    }
    ledMask(g, x, y, CELL, CELL);
  }
  pedAtlasLit = colorTex(c, false, 4);
  return pedAtlasLit;
}

/** Unlit face: black door with the dark LED symbols faintly visible. */
function pedOffFace(): THREE.CanvasTexture {
  if (pedFaceOff) return pedFaceOff;
  const [c, g] = makeCanvas(CELL, CELL);
  g.fillStyle = '#141414';
  g.fillRect(0, 0, CELL, CELL);
  g.fillStyle = '#262626';
  g.strokeStyle = '#262626';
  drawHand(g, CELL * 0.27, CELL * 0.54, CELL * 0.58);
  drawWalker(g, CELL * 0.27, CELL * 0.52, CELL * 0.62);
  g.fillStyle = '#1f1f1f';
  for (let k = 0; k < 2; k++) drawDigit(g, DIGITS[8], CELL * (0.56 + k * 0.22), CELL * 0.25, CELL * 0.17, CELL * 0.5);
  // repeat: the slot index lives in the integer part of uv.x
  pedFaceOff = colorTex(c, true, 4);
  return pedFaceOff;
}

export class PedBank {
  private cells: number[] = [];
  private data: Uint8Array | null = null;
  private tex: THREE.DataTexture | null = null;
  private dirty = true;
  private uniforms = { uPedState: { value: null as THREE.DataTexture | null }, uPedW: { value: 1 }, uPedLit: { value: pedLitAtlas() } };
  readonly material: THREE.MeshStandardMaterial;

  constructor() {
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, map: pedOffFace(), roughness: 0.3, metalness: 0, emissive: 0xffffff, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    this.material.defines = { USE_UV: '' };
    this.material.name = 'pedFaces';
    const u = this.uniforms;
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uPedState = u.uPedState;
      sh.uniforms.uPedW = u.uPedW;
      sh.uniforms.uPedLit = u.uPedLit;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uPedState;\nuniform sampler2D uPedLit;\nuniform float uPedW;')
        .replace(
          '#include <emissivemap_fragment>',
          `float pedSlot = floor(vUv.x);
          vec2 pedLocal = vec2(fract(vUv.x), vUv.y);
          float pedCell = floor(texture2D(uPedState, vec2((pedSlot + 0.5) / uPedW, 0.5)).r * 255.0 + 0.5);
          vec2 cellXY = vec2(mod(pedCell, ${CELLS}.0), floor(pedCell / ${CELLS}.0));
          // atlas canvas row 0 is at the top (flipY): v runs bottom-up
          vec2 pedUv = vec2((cellXY.x + pedLocal.x) / ${CELLS}.0, 1.0 - (cellXY.y + 1.0 - pedLocal.y) / ${CELLS}.0);
          vec3 pedLit = texture2D(uPedLit, pedUv).rgb;
          totalEmissiveRadiance = pedLit * 3.2;`,
        );
    };
    this.material.customProgramCacheKey = () => 'pedFaceBank';
  }

  alloc(): number {
    this.cells.push(PED_HAND);
    this.dirty = true;
    return this.cells.length - 1;
  }

  set(slot: number, cell: number): void {
    if (this.cells[slot] !== cell) {
      this.cells[slot] = cell;
      this.dirty = true;
    }
  }

  flush(): void {
    const n = Math.max(1, this.cells.length);
    if (!this.data || this.data.length !== n * 4) {
      this.data = new Uint8Array(n * 4);
      this.tex?.dispose();
      this.tex = new THREE.DataTexture(this.data, n, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
      this.tex.generateMipmaps = false;
      this.tex.colorSpace = THREE.NoColorSpace;
      this.uniforms.uPedState.value = this.tex;
      this.uniforms.uPedW.value = n;
      this.dirty = true;
    }
    if (!this.dirty) return;
    for (let i = 0; i < this.cells.length; i++) {
      this.data[i * 4] = this.cells[i];
      this.data[i * 4 + 3] = 255;
    }
    this.tex!.needsUpdate = true;
    this.dirty = false;
  }
}
