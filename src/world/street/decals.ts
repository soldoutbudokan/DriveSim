/**
 * Decal artwork for street furniture, drawn into the shared decal atlas:
 * the TTC stop flag (white with red bands, route badges), Canada Post box
 * faces (bilingual POSTES CANADA POST, collection-times plate), Green P
 * pay-machine panel, multi-stream litter-bin openings (litter / recycling
 * pictograms), transit-shelter and info-pillar backlit posters (fictional
 * local advertisers), TO360 wayfinding map strip, Bike Share Toronto kiosk,
 * StreetARToronto "Outside the Box" cabinet art wraps, A-frame chalkboards
 * and publication-box fronts. Every function returns an AtlasRect.
 */

import { mulberry32 } from '../../core/math';
import { decalAtlas, type AtlasRect } from './atlas';
import { HWY_GOTHIC, SANS, noise2, roundRect } from './canvasKit';

const TTC_RED = '#da251d';

/** TTC stop flag (portrait), route like '501' + name like 'Queen'. */
export function ttcFlagRect(route: string, name: string, night = false): AtlasRect {
  return decalAtlas().get(`ttc|${route}|${name}|${night}`, 112, 432, (g, w, h) => {
    g.fillStyle = '#f2f2ee';
    g.fillRect(0, 0, w, h);
    g.fillStyle = TTC_RED;
    g.fillRect(0, 0, w, h * 0.13);
    g.fillRect(0, h * 0.87, w, h * 0.13);
    if (night) {
      g.fillStyle = '#1d4f9c';
      g.fillRect(0, h * 0.8, w, h * 0.07);
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = TTC_RED;
    g.font = `800 ${w * 0.4}px ${SANS}`;
    g.fillText('TTC', w / 2, h * 0.21, w * 0.9);
    // streetcar pictogram
    g.fillStyle = '#161616';
    const sy = h * 0.34;
    roundRect(g, w * 0.16, sy, w * 0.68, h * 0.09, w * 0.06);
    g.fill();
    g.fillStyle = '#f2f2ee';
    for (let i = 0; i < 3; i++) g.fillRect(w * (0.22 + i * 0.2), sy + h * 0.015, w * 0.14, h * 0.03);
    g.fillStyle = '#161616';
    g.fillRect(w * 0.48, sy - h * 0.035, w * 0.04, h * 0.035);
    g.fillRect(w * 0.36, sy - h * 0.04, w * 0.28, h * 0.008);
    // red route badge + name
    g.fillStyle = TTC_RED;
    roundRect(g, w * 0.14, h * 0.48, w * 0.72, h * 0.12, w * 0.05);
    g.fill();
    g.fillStyle = '#f7f7f4';
    g.font = `800 ${w * 0.32}px ${SANS}`;
    g.fillText(route, w / 2, h * 0.545, w * 0.66);
    g.fillStyle = '#161616';
    g.font = `700 ${w * 0.2}px ${SANS}`;
    g.fillText(name, w / 2, h * 0.67, w * 0.86);
    g.font = `600 ${w * 0.13}px ${SANS}`;
    g.fillText('STOP', w / 2, h * 0.76);
  }, '#f2f2ee');
}

/** Canada Post letter box front: logo band, slot label, bilingual text, collection plate. */
export function canadaPostRect(): AtlasRect {
  return decalAtlas().get('cpost', 192, 320, (g, w, h) => {
    g.fillStyle = '#d3241b';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // logo: stylised white flag/envelope mark
    g.fillStyle = '#f4f4f0';
    const lx = w * 0.5;
    const ly = h * 0.42;
    g.beginPath();
    g.moveTo(lx - w * 0.2, ly - h * 0.04);
    g.lineTo(lx + w * 0.02, ly - h * 0.08);
    g.lineTo(lx + w * 0.2, ly - h * 0.04);
    g.lineTo(lx + w * 0.2, ly + h * 0.05);
    g.lineTo(lx - w * 0.2, ly + h * 0.05);
    g.closePath();
    g.fill();
    g.fillStyle = '#d3241b';
    g.beginPath();
    g.moveTo(lx - w * 0.2, ly - h * 0.04);
    g.lineTo(lx, ly + h * 0.015);
    g.lineTo(lx + w * 0.2, ly - h * 0.04);
    g.lineWidth = 5;
    g.strokeStyle = '#d3241b';
    g.stroke();
    g.fillStyle = '#f4f4f0';
    g.font = `700 ${w * 0.12}px ${SANS}`;
    g.fillText('POSTES', w / 2, h * 0.56);
    g.fillText('CANADA', w / 2, h * 0.62);
    g.fillText('POST', w / 2, h * 0.68);
    // collection-times plate
    g.fillStyle = '#efefe9';
    roundRect(g, w * 0.2, h * 0.76, w * 0.6, h * 0.14, 4);
    g.fill();
    g.fillStyle = '#333';
    for (let i = 0; i < 4; i++) g.fillRect(w * 0.26, h * (0.785 + i * 0.028), w * (0.3 + (i % 2) * 0.16), 2);
    // slot label above the slot
    g.fillStyle = '#f4f4f0';
    g.font = `600 ${w * 0.075}px ${SANS}`;
    g.fillText('LETTERS · LETTRES', w / 2, h * 0.08);
  }, '#d3241b');
}

/** Canada Post box side panel: the white logo above the bilingual wordmark. */
export function canadaPostSideRect(): AtlasRect {
  return decalAtlas().get('cpostSide', 192, 176, (g, w, h) => {
    g.fillStyle = '#d3241b';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#f4f4f0';
    const lx = w * 0.5;
    const ly = h * 0.34;
    g.beginPath();
    g.moveTo(lx - w * 0.24, ly - h * 0.08);
    g.lineTo(lx + w * 0.02, ly - h * 0.16);
    g.lineTo(lx + w * 0.24, ly - h * 0.08);
    g.lineTo(lx + w * 0.24, ly + h * 0.1);
    g.lineTo(lx - w * 0.24, ly + h * 0.1);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(lx - w * 0.24, ly - h * 0.08);
    g.lineTo(lx, ly + h * 0.03);
    g.lineTo(lx + w * 0.24, ly - h * 0.08);
    g.lineWidth = 6;
    g.strokeStyle = '#d3241b';
    g.stroke();
    g.font = `700 ${w * 0.105}px ${SANS}`;
    g.fillText('POSTES CANADA', w / 2, h * 0.66, w * 0.92);
    g.fillText('POST', w / 2, h * 0.82);
  }, '#d3241b');
}

/** Green P pay-by-plate machine front panel: screen, keypad, tap pad, logo. */
export function greenPPanelRect(): AtlasRect {
  return decalAtlas().get('greenp', 128, 320, (g, w, h) => {
    g.fillStyle = '#3a3e42';
    g.fillRect(0, 0, w, h);
    // green brand band with the circle-P
    g.fillStyle = '#00873e';
    g.fillRect(0, h * 0.04, w, h * 0.16);
    g.fillStyle = '#f2f2ee';
    g.beginPath();
    g.arc(w * 0.28, h * 0.12, h * 0.06, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#00873e';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${h * 0.085}px ${SANS}`;
    g.fillText('P', w * 0.28, h * 0.125);
    g.fillStyle = '#f2f2ee';
    g.font = `700 ${h * 0.045}px ${SANS}`;
    g.fillText('Green P', w * 0.66, h * 0.1);
    g.font = `500 ${h * 0.028}px ${SANS}`;
    g.fillText('Pay by Plate', w * 0.66, h * 0.15);
    // LCD
    g.fillStyle = '#9fb3a2';
    g.fillRect(w * 0.16, h * 0.27, w * 0.68, h * 0.12);
    g.fillStyle = '#2f3a31';
    g.font = `600 ${h * 0.026}px ${SANS}`;
    g.fillText('ENTER PLATE', w / 2, h * 0.31);
    g.fillText('$4.00 / hr', w / 2, h * 0.35);
    // keypad
    g.fillStyle = '#20232a';
    g.fillRect(w * 0.2, h * 0.44, w * 0.6, h * 0.17);
    g.fillStyle = '#aeb2b6';
    for (let r = 0; r < 4; r++) for (let cc = 0; cc < 3; cc++) g.fillRect(w * (0.25 + cc * 0.18), h * (0.455 + r * 0.04), w * 0.12, h * 0.028);
    // tap / card zone
    g.fillStyle = '#15171a';
    roundRect(g, w * 0.26, h * 0.65, w * 0.48, h * 0.09, 4);
    g.fill();
    g.strokeStyle = '#e6e8ea';
    g.lineWidth = 2;
    for (let i = 1; i <= 3; i++) {
      g.beginPath();
      g.arc(w * 0.42, h * 0.695, i * 5, -0.7, 0.7);
      g.stroke();
    }
    g.fillStyle = '#0d0e10';
    g.fillRect(w * 0.3, h * 0.8, w * 0.4, h * 0.02);
  }, '#3a3e42');
}

/** One bin opening label: litter (dark) or recycling (blue) pictogram plate. */
export function binLabelRect(kind: 'litter' | 'recycle' | 'organics'): AtlasRect {
  return decalAtlas().get(`bin|${kind}`, 128, 96, (g, w, h) => {
    const col = kind === 'recycle' ? '#0067b1' : kind === 'organics' ? '#3d7f3a' : '#2b2e32';
    g.fillStyle = col;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#eef0f0';
    g.fillStyle = '#eef0f0';
    g.lineWidth = 4;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (kind === 'recycle') {
      // three chasing arrows
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        g.beginPath();
        g.arc(w / 2, h * 0.42, h * 0.2, a + 0.25, a + 1.75);
        g.stroke();
      }
    } else {
      // figure dropping litter into a bin
      g.beginPath();
      g.arc(w * 0.42, h * 0.22, h * 0.06, 0, Math.PI * 2);
      g.fill();
      g.fillRect(w * 0.4, h * 0.3, w * 0.05, h * 0.26);
      g.fillRect(w * 0.55, h * 0.4, w * 0.14, h * 0.18);
    }
    g.font = `700 ${h * 0.16}px ${SANS}`;
    g.fillText(kind === 'recycle' ? 'RECYCLING' : kind === 'organics' ? 'ORGANICS' : 'LITTER', w / 2, h * 0.82);
  }, '#2b2e32');
}

const ADS: Array<(g: CanvasRenderingContext2D, w: number, h: number) => void> = [
  (g, w, h) => {
    // festival poster: deep teal with big type
    g.fillStyle = '#0f4c5c';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e36414';
    g.beginPath();
    g.arc(w * 0.7, h * 0.3, w * 0.34, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fb8b24';
    g.fillRect(0, h * 0.52, w, h * 0.04);
    g.fillStyle = '#f4f1de';
    g.textAlign = 'left';
    g.font = `800 ${w * 0.16}px ${SANS}`;
    g.fillText('HARBOUR', w * 0.08, h * 0.66);
    g.fillText('LIGHTS', w * 0.08, h * 0.76);
    g.font = `500 ${w * 0.06}px ${SANS}`;
    g.fillText('Waterfront festival · Oct 9–12', w * 0.08, h * 0.86);
  },
  (g, w, h) => {
    // telecom style: white, product photo block, red accent
    g.fillStyle = '#f3f3f1';
    g.fillRect(0, 0, w, h);
    const grad = g.createLinearGradient(0, 0, w, h * 0.6);
    grad.addColorStop(0, '#6c8eb0');
    grad.addColorStop(1, '#1c2f4a');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h * 0.58);
    g.fillStyle = '#222';
    roundRect(g, w * 0.36, h * 0.12, w * 0.28, h * 0.38, 10);
    g.fill();
    g.fillStyle = '#8fb8e8';
    roundRect(g, w * 0.38, h * 0.14, w * 0.24, h * 0.34, 7);
    g.fill();
    g.fillStyle = '#c4161c';
    g.fillRect(w * 0.08, h * 0.64, w * 0.14, h * 0.012);
    g.fillStyle = '#1b1b1b';
    g.textAlign = 'left';
    g.font = `800 ${w * 0.1}px ${SANS}`;
    g.fillText('5G that keeps up', w * 0.08, h * 0.73, w * 0.86);
    g.fillText('with the 501.', w * 0.08, h * 0.81, w * 0.86);
    g.font = `600 ${w * 0.055}px ${SANS}`;
    g.fillText('Lakeview Mobile', w * 0.08, h * 0.92);
  },
  (g, w, h) => {
    // public health PSA: warm yellow
    g.fillStyle = '#f2c14e';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d3557';
    g.textAlign = 'center';
    g.font = `800 ${w * 0.13}px ${SANS}`;
    g.fillText('Get your', w / 2, h * 0.24);
    g.fillText('flu shot.', w / 2, h * 0.36);
    g.beginPath();
    g.arc(w / 2, h * 0.58, w * 0.2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f2c14e';
    g.fillRect(w * 0.46, h * 0.48, w * 0.08, h * 0.2);
    g.fillRect(w * 0.36, h * 0.54, w * 0.28, h * 0.08);
    g.fillStyle = '#1d3557';
    g.font = `600 ${w * 0.06}px ${SANS}`;
    g.fillText('Free at pharmacies across the city', w / 2, h * 0.86, w * 0.9);
  },
  (g, w, h) => {
    // coffee brand: dark brown with cup illustration
    g.fillStyle = '#3d2b1f';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e9dcc9';
    roundRect(g, w * 0.3, h * 0.2, w * 0.4, h * 0.36, 14);
    g.fill();
    g.fillStyle = '#b5651d';
    g.fillRect(w * 0.3, h * 0.3, w * 0.4, h * 0.08);
    g.strokeStyle = '#e9dcc9';
    g.lineWidth = 7;
    g.beginPath();
    g.arc(w * 0.72, h * 0.38, w * 0.07, -1.3, 1.3);
    g.stroke();
    g.fillStyle = '#e9dcc9';
    g.textAlign = 'center';
    g.font = `800 ${w * 0.12}px ${SANS}`;
    g.fillText('Ossington', w / 2, h * 0.7);
    g.fillText('Roasters', w / 2, h * 0.8);
    g.font = `500 ${w * 0.055}px ${SANS}`;
    g.fillText('Pumpkin oat latte is back', w / 2, h * 0.9);
  },
  (g, w, h) => {
    // condo pre-sale: skyline graphic
    g.fillStyle = '#e8e6e1';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#2a3d45';
    const rng = mulberry32(7);
    for (let i = 0; i < 9; i++) {
      const bw = w * (0.06 + rng() * 0.06);
      const bh = h * (0.15 + rng() * 0.4);
      g.fillRect(w * 0.05 + i * w * 0.1, h * 0.62 - bh, bw, bh);
    }
    g.fillStyle = '#c9a227';
    g.fillRect(w * 0.08, h * 0.66, w * 0.84, h * 0.006);
    g.fillStyle = '#2a3d45';
    g.textAlign = 'left';
    g.font = `300 ${w * 0.1}px ${SANS}`;
    g.fillText('THE GRANGE', w * 0.08, h * 0.76, w * 0.84);
    g.font = `600 ${w * 0.055}px ${SANS}`;
    g.fillText('Now selling · from the $690s', w * 0.08, h * 0.84, w * 0.84);
  },
];

/** Backlit poster (1.2 × 1.75 m portrait) — index picks one of the fictional advertisers. */
export function adRect(i: number): AtlasRect {
  const k = ((i % ADS.length) + ADS.length) % ADS.length;
  return decalAtlas().get(`ad|${k}`, 192, 280, ADS[k], '#202020');
}

export const AD_COUNT = ADS.length;

/** TO360-style wayfinding map strip (portrait) for info pillars. */
export function mapStripRect(): AtlasRect {
  return decalAtlas().get('mapStrip', 96, 320, (g, w, h) => {
    g.fillStyle = '#2b2d2f';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#e9e7e2';
    g.fillRect(w * 0.08, h * 0.12, w * 0.84, h * 0.6);
    g.strokeStyle = '#b9b6ae';
    g.lineWidth = 3;
    for (let i = 1; i < 6; i++) {
      g.beginPath();
      g.moveTo(w * 0.08, h * (0.12 + i * 0.1));
      g.lineTo(w * 0.92, h * (0.12 + i * 0.1));
      g.stroke();
      g.beginPath();
      g.moveTo(w * (0.08 + i * 0.14), h * 0.12);
      g.lineTo(w * (0.08 + i * 0.14), h * 0.72);
      g.stroke();
    }
    g.fillStyle = '#7fb069';
    g.fillRect(w * 0.5, h * 0.42, w * 0.28, h * 0.08);
    g.fillStyle = '#e4572e';
    g.beginPath();
    g.arc(w * 0.44, h * 0.36, w * 0.06, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(228,87,46,0.6)';
    g.beginPath();
    g.arc(w * 0.44, h * 0.36, w * 0.3, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f2f2ee';
    g.textAlign = 'center';
    g.font = `700 ${w * 0.16}px ${SANS}`;
    g.fillText('TO360', w / 2, h * 0.06);
    g.font = `500 ${w * 0.1}px ${SANS}`;
    for (let i = 0; i < 4; i++) g.fillRect(w * 0.12, h * (0.77 + i * 0.05), w * (0.5 + (i % 2) * 0.25), 3);
  }, '#2b2d2f');
}

/** Bike Share Toronto kiosk face: touchscreen, map, Tangerine-orange brand band. */
export function bikeShareKioskRect(): AtlasRect {
  return decalAtlas().get('bikeKiosk', 128, 352, (g, w, h) => {
    g.fillStyle = '#26282b';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f47920';
    g.fillRect(0, h * 0.03, w, h * 0.09);
    g.fillStyle = '#fff6ee';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${w * 0.13}px ${SANS}`;
    g.fillText('Bike Share', w / 2, h * 0.06);
    g.font = `600 ${w * 0.1}px ${SANS}`;
    g.fillText('Toronto', w / 2, h * 0.1);
    // touchscreen
    g.fillStyle = '#0d1b2a';
    g.fillRect(w * 0.18, h * 0.18, w * 0.64, h * 0.17);
    g.fillStyle = '#3a86ff';
    g.fillRect(w * 0.22, h * 0.21, w * 0.56, h * 0.03);
    g.fillStyle = '#90e0ef';
    g.fillRect(w * 0.22, h * 0.26, w * 0.4, h * 0.02);
    // card slot + map panel
    g.fillStyle = '#111';
    g.fillRect(w * 0.34, h * 0.38, w * 0.32, h * 0.015);
    g.fillStyle = '#e8e6df';
    g.fillRect(w * 0.12, h * 0.46, w * 0.76, h * 0.38);
    g.strokeStyle = '#bdb8ad';
    g.lineWidth = 2;
    for (let i = 1; i < 7; i++) {
      g.beginPath();
      g.moveTo(w * 0.12, h * (0.46 + i * 0.055));
      g.lineTo(w * 0.88, h * (0.46 + i * 0.055));
      g.stroke();
    }
    g.fillStyle = '#f47920';
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.arc(w * (0.2 + ((i * 37) % 60) / 100), h * (0.5 + ((i * 53) % 30) / 100), 3, 0, Math.PI * 2);
      g.fill();
    }
  }, '#26282b');
}

/** StreetARToronto "Outside the Box" controller-cabinet wraps (procedural murals). */
export function artWrapRect(i: number): AtlasRect {
  const k = ((i % 5) + 5) % 5;
  return decalAtlas().get(`wrap|${k}`, 256, 192, (g, w, h) => {
    const rng = mulberry32(400 + k * 31);
    const pals = [
      ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
      ['#3d348b', '#7678ed', '#f7b801', '#f18701', '#f35b04'],
      ['#0b3954', '#087e8b', '#bfd7ea', '#ff5a5f', '#c81d25'],
      ['#2d6a4f', '#40916c', '#95d5b2', '#d8f3dc', '#ffb703'],
      ['#22223b', '#4a4e69', '#9a8c98', '#c9ada7', '#f2e9e4'],
    ][k];
    g.fillStyle = pals[0];
    g.fillRect(0, 0, w, h);
    if (k === 0 || k === 3) {
      // botanical: big leaves and blossoms
      for (let n = 0; n < 34; n++) {
        g.fillStyle = pals[1 + Math.floor(rng() * 4)];
        g.save();
        g.translate(rng() * w, rng() * h);
        g.rotate(rng() * Math.PI * 2);
        g.beginPath();
        g.ellipse(0, 0, 10 + rng() * 26, 4 + rng() * 9, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      for (let n = 0; n < 10; n++) {
        const x = rng() * w;
        const y = rng() * h;
        g.fillStyle = pals[3 + Math.floor(rng() * 2)];
        for (let p = 0; p < 5; p++) {
          g.beginPath();
          g.arc(x + Math.cos(p * 1.256) * 7, y + Math.sin(p * 1.256) * 7, 6, 0, Math.PI * 2);
          g.fill();
        }
      }
    } else if (k === 1 || k === 4) {
      // geometric bands / skyline
      for (let n = 0; n < 9; n++) {
        g.fillStyle = pals[1 + (n % 4)];
        g.beginPath();
        g.moveTo(0, h * (n / 9));
        g.bezierCurveTo(w * 0.3, h * (n / 9) - 30 + rng() * 60, w * 0.7, h * (n / 9) - 30 + rng() * 60, w, h * (n / 9) + 10);
        g.lineTo(w, h * ((n + 1) / 9) + 10);
        g.lineTo(0, h * ((n + 1) / 9));
        g.closePath();
        g.fill();
      }
      g.fillStyle = pals[0];
      for (let n = 0; n < 12; n++) {
        const bw = 10 + rng() * 16;
        const bh = 20 + rng() * 70;
        g.fillRect(n * (w / 12), h - bh, bw, bh);
      }
    } else {
      // character mural: faces / eyes with bold outlines
      for (let n = 0; n < 6; n++) {
        const x = (n % 3) * (w / 3) + w / 6;
        const y = Math.floor(n / 3) * (h / 2) + h / 4;
        g.fillStyle = pals[1 + (n % 4)];
        g.beginPath();
        g.arc(x, y, h * 0.2, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#111';
        g.lineWidth = 3;
        g.stroke();
        g.fillStyle = '#fff';
        for (const dx of [-10, 10]) {
          g.beginPath();
          g.arc(x + dx, y - 4, 6, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = '#111';
        for (const dx of [-10, 10]) {
          g.beginPath();
          g.arc(x + dx + 2, y - 4, 3, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    // stickers and tags on the edges
    for (let n = 0; n < 8; n++) {
      g.fillStyle = ['#fff', '#111', '#ff006e', '#ffbe0b'][Math.floor(rng() * 4)];
      g.fillRect(rng() * w, rng() * h, 6 + rng() * 14, 4 + rng() * 9);
    }
  }, '#555');
}

/** Plain grey cabinet door with tags, stickers and the City inventory label. */
export function cabinetPlainRect(i: number): AtlasRect {
  const k = ((i % 2) + 2) % 2;
  return decalAtlas().get(`cab|${k}`, 192, 160, (g, w, h) => {
    const n = noise2(48, 40, 300 + k, 4, 4, 3);
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 48; x++) {
        const v = 150 + (n[y * 48 + x] - 0.5) * 22;
        g.fillStyle = `rgb(${v},${v + 2},${v - 3})`;
        g.fillRect((x / 48) * w, (y / 40) * h, w / 48 + 1, h / 40 + 1);
      }
    }
    const rng = mulberry32(310 + k);
    // tags
    g.strokeStyle = k ? '#2d2d2d' : '#3a2a6b';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(w * 0.15, h * 0.62);
    for (let i = 0; i < 9; i++) g.quadraticCurveTo(w * (0.18 + i * 0.07), h * (0.4 + rng() * 0.3), w * (0.22 + i * 0.07), h * (0.55 + rng() * 0.2));
    g.stroke();
    for (let n2 = 0; n2 < 6; n2++) {
      g.fillStyle = ['#f4f4f0', '#111', '#e63946', '#3a86ff', '#ffbe0b'][Math.floor(rng() * 5)];
      g.fillRect(rng() * w * 0.9, rng() * h * 0.9, 8 + rng() * 16, 6 + rng() * 10);
    }
    g.fillStyle = '#f2f2ee';
    g.fillRect(w * 0.72, h * 0.08, w * 0.2, h * 0.08);
    g.fillStyle = '#222';
    g.font = `600 ${h * 0.05}px ${SANS}`;
    g.textAlign = 'center';
    g.fillText('TS 1187', w * 0.82, h * 0.13);
  }, '#999');
}

const AFRAME_LINES = [
  ['TODAY', 'Pumpkin spice', 'latte  5.25', '— Oat milk —'],
  ['FRESH', 'BAGELS', 'Lox & schmear', 'all day'],
  ['HAPPY', 'HOUR', '3 – 6 pm', 'Pints $6'],
  ['Come in,', "we're OPEN!", 'Vintage · Records', '★ ★ ★'],
  ['PATIO', 'OPEN', 'heaters on', 'Tacos 2 for $9'],
];

/** Chalkboard A-frame face (hand-lettered specials). */
export function aFrameRect(i: number): AtlasRect {
  const k = ((i % AFRAME_LINES.length) + AFRAME_LINES.length) % AFRAME_LINES.length;
  return decalAtlas().get(`aframe|${k}`, 128, 176, (g, w, h) => {
    g.fillStyle = '#25282a';
    g.fillRect(0, 0, w, h);
    // smudged chalk haze
    const rng = mulberry32(500 + k);
    for (let n = 0; n < 40; n++) {
      g.fillStyle = `rgba(220,220,215,${0.02 + rng() * 0.04})`;
      g.beginPath();
      g.ellipse(rng() * w, rng() * h, 10 + rng() * 20, 4 + rng() * 10, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
    const cols = ['#f4f1e8', '#f7d488', '#9ad1d4', '#f6a6b2'];
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    AFRAME_LINES[k].forEach((ln, j) => {
      g.fillStyle = cols[(j + k) % cols.length];
      g.font = `${j < 2 ? 700 : 500} ${j < 2 ? h * 0.13 : h * 0.085}px "Comic Neue", "Segoe Print", "Bradley Hand", "Chalkboard SE", "Carlito", cursive`;
      g.fillText(ln, w / 2 + (rng() - 0.5) * 4, h * (0.18 + j * 0.2), w * 0.88);
    });
  }, '#25282a');
}

/** Publication box front (window + coin plate + masthead) — some empty. */
export function pubBoxRect(i: number): AtlasRect {
  const k = ((i % 4) + 4) % 4;
  return decalAtlas().get(`pub|${k}`, 96, 128, (g, w, h) => {
    g.fillStyle = '#3c3f43';
    g.fillRect(0, 0, w, h);
    // masthead strip
    const mast = ['#c1121f', '#1d3557', '#f1faee', '#3c3f43'][k];
    g.fillStyle = mast;
    g.fillRect(w * 0.08, h * 0.06, w * 0.84, h * 0.14);
    g.fillStyle = k === 2 ? '#111' : '#f4f4f0';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${h * 0.09}px ${SANS}`;
    g.fillText(['METRO', 'NOW', 'the grid', ''][k], w / 2, h * 0.135, w * 0.8);
    // window: paper visible, or empty (dark)
    g.fillStyle = k === 3 ? '#1b1d20' : '#d9d6cc';
    g.fillRect(w * 0.12, h * 0.26, w * 0.76, h * 0.4);
    if (k !== 3) {
      g.fillStyle = '#555';
      for (let n = 0; n < 6; n++) g.fillRect(w * 0.18, h * (0.3 + n * 0.055), w * (0.3 + (n % 3) * 0.12), 2);
    }
    g.fillStyle = '#9ea2a6';
    g.fillRect(w * 0.3, h * 0.74, w * 0.4, h * 0.06);
    g.fillStyle = '#c9a227';
    g.font = `600 ${h * 0.05}px ${HWY_GOTHIC}`;
    g.fillText('FREE', w / 2, h * 0.88);
  }, '#3c3f43');
}

/** Shelter TTC route map / schedule case (small portrait panel). */
export function shelterMapRect(): AtlasRect {
  return decalAtlas().get('shelterMap', 96, 160, (g, w, h) => {
    g.fillStyle = '#f1f0ec';
    g.fillRect(0, 0, w, h);
    g.fillStyle = TTC_RED;
    g.fillRect(0, 0, w, h * 0.1);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${h * 0.07}px ${SANS}`;
    g.fillText('TTC', w * 0.2, h * 0.05);
    g.strokeStyle = TTC_RED;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(w * 0.15, h * 0.3);
    g.lineTo(w * 0.85, h * 0.3);
    g.moveTo(w * 0.5, h * 0.15);
    g.lineTo(w * 0.5, h * 0.55);
    g.stroke();
    g.fillStyle = '#333';
    for (let i = 0; i < 10; i++) g.fillRect(w * 0.1, h * (0.62 + i * 0.033), w * (0.5 + (i % 3) * 0.12), 2);
  }, '#f1f0ec');
}
