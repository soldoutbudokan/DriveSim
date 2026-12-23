/**
 * Canvas artwork for Toronto street-name signs (2007 City standard): the
 * City-blue (#236192) retroreflective blade with an inset white border,
 * rounded corners and mixed-case Clearview-style lettering ("Queen St W",
 * suffix set slightly smaller); the white header plate carrying the City of
 * Toronto logo (two curved City Hall towers whose negative space reads as a
 * 'T') and TORONTO wordmark; the small white address tab (block number +
 * former municipality); the oversized blade used on signal poles; and the
 * Chinatown bilingual variant (Traditional Chinese beneath the English).
 */

import { CLEARVIEW, SANS, roundRect } from './canvasKit';

export const CITY_BLUE = '#236192';
const CITY_BLUE_DARK = '#1f5a8c';
const SIGN_WHITE = '#f4f6f7';

export interface BladeOpts {
  /** Second line of text (Chinatown / Greektown bilingual blades). */
  secondary?: string;
  /** Oversized signal-pole sign (logo inside the blue field). */
  oversized?: boolean;
}

/** Split "Queen St W" into the base name and the abbreviated suffix/direction. */
export function splitStreetName(name: string): [string, string] {
  const m = name.match(/^(.*?)(\s+(?:St|Ave|Rd|Blvd|Cres|Dr|Pkwy|Crt|Pl|Lane|Way|Gdns|Sq|Terr|Cir)\.?(?:\s+[NSEW])?)$/);
  if (!m) return [name, ''];
  return [m[1], m[2]];
}

/** City of Toronto logo: two facing crescent towers (City Hall) in `color`. */
export function drawCityLogo(g: CanvasRenderingContext2D, cx: number, cy: number, h: number, color: string): void {
  g.save();
  g.translate(cx, cy);
  g.fillStyle = color;
  const w = h * 0.36;
  const gap = h * 0.08;
  for (const side of [-1, 1]) {
    // outer edge nearly straight, inner edge concave so the gap flares into a 'T'
    const top = side < 0 ? -h * 0.42 : -h * 0.5;
    g.beginPath();
    g.moveTo(side * gap, h * 0.5);
    g.lineTo(side * (gap + w), h * 0.5);
    g.quadraticCurveTo(side * (gap + w * 1.08), 0, side * (gap + w * 0.92), top);
    g.quadraticCurveTo(side * (gap + w * 0.2), top + h * 0.12, side * gap * 0.6, top + h * 0.3);
    g.quadraticCurveTo(side * gap * 1.2, h * 0.1, side * gap, h * 0.5);
    g.closePath();
    g.fill();
  }
  g.restore();
}

/** Blue street-name blade face. */
export function drawStreetBlade(g: CanvasRenderingContext2D, name: string, w: number, h: number, o: BladeOpts): void {
  g.save();
  g.clearRect(0, 0, w, h);
  g.fillStyle = CITY_BLUE;
  roundRect(g, 0, 0, w, h, h * 0.12);
  g.fill();
  // thin inset white border
  const inset = h * 0.06;
  g.strokeStyle = SIGN_WHITE;
  g.lineWidth = Math.max(2, h * 0.04);
  roundRect(g, inset, inset, w - inset * 2, h - inset * 2, h * 0.08);
  g.stroke();
  g.fillStyle = SIGN_WHITE;
  g.textBaseline = 'alphabetic';
  let x0 = inset * 3;
  let avail = w - inset * 6;
  if (o.oversized) {
    // logo at the left end, inside the blue field
    drawCityLogo(g, x0 + h * 0.22, h * 0.5, h * 0.58, SIGN_WHITE);
    x0 += h * 0.55;
    avail -= h * 0.55;
  }
  const [base, suffix] = splitStreetName(name);
  const two = !!o.secondary;
  // cap height ≈ 50 % of the blade (font size ≈ 1.4 × cap height)
  let size = h * (two ? 0.36 : 0.62);
  const sufScale = 0.82;
  const measure = (): number => {
    g.font = `600 ${size}px ${CLEARVIEW}`;
    const a = g.measureText(base).width;
    g.font = `600 ${size * sufScale}px ${CLEARVIEW}`;
    return a + g.measureText(suffix).width;
  };
  while (measure() > avail && size > 8) size -= 1;
  const total = measure();
  const baseY = two ? h * 0.47 : h * 0.5 + size * 0.36;
  const sx = o.oversized ? x0 + (avail - total) / 2 : (w - total) / 2;
  g.textAlign = 'left';
  g.font = `600 ${size}px ${CLEARVIEW}`;
  g.fillText(base, sx, baseY);
  const bw = g.measureText(base).width;
  g.font = `600 ${size * sufScale}px ${CLEARVIEW}`;
  g.fillText(suffix, sx + bw, baseY);
  if (two && o.secondary) {
    g.textAlign = 'center';
    g.font = `500 ${h * 0.32}px "Songti TC", "PMingLiU", "MingLiU", "Noto Serif CJK TC", "Noto Serif TC", "Source Han Serif TC", "WenQuanYi Zen Hei", serif`;
    g.fillText(o.secondary, o.oversized ? x0 + avail / 2 : w / 2, h * 0.86, avail);
  }
  g.restore();
}

/** White header plate with the blue City logo + TORONTO wordmark (or a BIA topper). */
export function drawBladeHeader(g: CanvasRenderingContext2D, w: number, h: number, topper: 'city' | 'chinatown'): void {
  g.save();
  g.clearRect(0, 0, w, h);
  if (topper === 'chinatown') {
    // brushed-aluminium BIA topper with red lettering
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#d9dcdd');
    grad.addColorStop(1, '#b9bdbf');
    g.fillStyle = grad;
    roundRect(g, 0, 0, w, h, h * 0.18);
    g.fill();
    g.fillStyle = '#b3201c';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${h * 0.56}px ${SANS}`;
    g.fillText('Chinatown  唐人街', w / 2, h * 0.54, w * 0.9);
    g.restore();
    return;
  }
  g.fillStyle = SIGN_WHITE;
  roundRect(g, 0, 0, w, h, h * 0.18);
  g.fill();
  g.strokeStyle = 'rgba(35,97,146,0.5)';
  g.lineWidth = Math.max(1, h * 0.04);
  roundRect(g, h * 0.08, h * 0.08, w - h * 0.16, h - h * 0.16, h * 0.12);
  g.stroke();
  const logoH = h * 0.64;
  g.font = `700 ${h * 0.46}px ${SANS}`;
  const word = 'TORONTO';
  const ww = g.measureText(word).width;
  const total = logoH * 0.9 + h * 0.18 + ww;
  const lx = (w - total) / 2 + logoH * 0.45;
  drawCityLogo(g, lx, h * 0.5, logoH, CITY_BLUE_DARK);
  g.fillStyle = CITY_BLUE_DARK;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(word, lx + logoH * 0.45 + h * 0.18, h * 0.54);
  g.restore();
}

/** Small white address tab: block number above the former municipality. */
export function drawAddressTab(g: CanvasRenderingContext2D, w: number, h: number, num: string, muni: string): void {
  g.save();
  g.clearRect(0, 0, w, h);
  g.fillStyle = SIGN_WHITE;
  roundRect(g, 0, 0, w, h, h * 0.18);
  g.fill();
  g.fillStyle = CITY_BLUE_DARK;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${h * 0.5}px ${CLEARVIEW}`;
  g.fillText(num, w / 2, h * 0.38, w * 0.86);
  g.font = `600 ${h * 0.26}px ${CLEARVIEW}`;
  g.fillText(muni, w / 2, h * 0.78, w * 0.9);
  g.restore();
}
