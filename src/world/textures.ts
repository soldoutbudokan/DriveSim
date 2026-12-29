/**
 * Sign faces generated on canvases at runtime — Ontario-style signage
 * (MAXIMUM speed tabs, octagon STOP, school zones, green highway guides,
 * PXO, HOV, transit stops) plus the Toronto downtown regulatory set (turn
 * prohibitions with time tabs, LEFT TURN SIGNAL, NO RIGHT TURN ON RED,
 * rush-hour No Stopping / No Parking, Green P pay-at-machine, accessible
 * pedestrian pushbutton plates, PXO side signs) and the City-blue
 * street-name blade. Each face is drawn by one routine that can target a
 * standalone canvas texture (`signTexture`) or a cell of the shared sign
 * atlas (`signAtlasRect`) so whole poles of signs batch into one draw call.
 * Surface texture sets (asphalt, brick, facades…) live in materials.ts.
 */

import * as THREE from 'three';
import { signAtlas, type AtlasRect } from './street/atlas';
import { HWY_GOTHIC, SANS, roundRect } from './street/canvasKit';
import { drawStreetBlade } from './street/bladeFaces';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function tex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export type SignKind =
  | 'stop'
  | 'yield'
  | 'max'
  | 'school'
  | 'schoolMax'
  | 'construction'
  | 'constructionMax'
  | 'pxo'
  | 'guide401'
  | 'exit'
  | 'hov'
  | 'roundabout'
  | 'playground'
  | 'merge'
  | 'hill'
  | 'noParking'
  | 'deadEnd'
  | 'streetcarStop'
  | 'busStop'
  | 'driveTest'
  // Toronto downtown regulatory set
  | 'noLeftTurn'
  | 'noRightTurn'
  | 'timeTab'
  | 'ttcExcepted'
  | 'leftTurnSignal'
  | 'nrtor'
  | 'noStopping'
  | 'noParkingTimes'
  | 'parkingPermit'
  | 'payAtMachine'
  | 'pedButton'
  | 'pedButtonAudible'
  | 'pxoSide'
  | 'pxoTab'
  | 'redLightCamera'
  | 'bikeRoute';

/* Ontario sign colours (sRGB, slightly weathered retroreflective sheeting). */
const WHITE = '#f3f3ef';
const BLACK = '#161616';
const RED = '#c8102e';
const GREEN = '#0f7a3c';

/** Canvas size (px) for each kind: 256 px ≈ 0.6 m for regulatory plates. */
export function signCanvasSize(kind: SignKind): [number, number] {
  switch (kind) {
    case 'max':
    case 'schoolMax':
    case 'constructionMax':
    case 'nrtor':
    case 'pxoSide':
      return [256, 320];
    case 'timeTab':
    case 'ttcExcepted':
    case 'pxoTab':
      return [256, 112];
    case 'leftTurnSignal':
      return [192, 256];
    case 'noStopping':
    case 'noParkingTimes':
    case 'parkingPermit':
      return [192, 288];
    case 'payAtMachine':
      return [192, 160];
    case 'pedButton':
    case 'pedButtonAudible':
      return [176, 224];
    case 'redLightCamera':
      return [256, 256];
    default:
      return [256, 256];
  }
}

/** Physical plate size (m) matching signCanvasSize. */
export function signPlateSize(kind: SignKind): [number, number] {
  switch (kind) {
    case 'noLeftTurn':
    case 'noRightTurn':
      return [0.6, 0.6];
    case 'timeTab':
    case 'ttcExcepted':
      return [0.6, 0.26];
    case 'pxoTab':
      return [0.6, 0.26];
    case 'leftTurnSignal':
      return [0.45, 0.6];
    case 'nrtor':
      return [0.6, 0.75];
    case 'noStopping':
    case 'noParkingTimes':
    case 'parkingPermit':
      return [0.3, 0.45];
    case 'payAtMachine':
      return [0.3, 0.25];
    case 'pedButton':
    case 'pedButtonAudible':
      return [0.23, 0.3];
    case 'pxoSide':
      return [0.6, 0.75];
    case 'redLightCamera':
      return [0.6, 0.6];
    case 'bikeRoute':
      return [0.45, 0.45];
    default: {
      const [w, h] = signCanvasSize(kind);
      return [0.6, (0.6 * h) / w];
    }
  }
}

/** Black turn arrow (Ontario regulatory style) pointing left or right, centred on (cx, cy). */
function turnArrow(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, dir: 1 | -1): void {
  g.save();
  g.translate(cx, cy);
  g.scale(dir * s, s);
  g.fillStyle = BLACK;
  g.beginPath();
  // stem up from the bottom, curving to point sideways (-x)
  g.moveTo(0.18, 0.62);
  g.lineTo(0.18, 0.02);
  g.quadraticCurveTo(0.18, -0.22, -0.08, -0.22);
  g.lineTo(-0.2, -0.22);
  g.lineTo(-0.2, -0.42);
  g.lineTo(-0.56, -0.12);
  g.lineTo(-0.2, 0.18);
  g.lineTo(-0.2, -0.02);
  g.lineTo(-0.08, -0.02);
  g.quadraticCurveTo(-0.02, -0.02, -0.02, 0.06);
  g.lineTo(-0.02, 0.62);
  g.closePath();
  g.fill();
  g.restore();
}

function prohibition(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, lw: number, slash = true): void {
  g.strokeStyle = RED;
  g.lineWidth = lw;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.stroke();
  if (slash) {
    g.beginPath();
    g.moveTo(cx - r * 0.7, cy - r * 0.7);
    g.lineTo(cx + r * 0.7, cy + r * 0.7);
    g.stroke();
  }
}

function whitePlate(g: CanvasRenderingContext2D, w: number, h: number, border = true, r = 10): void {
  g.fillStyle = WHITE;
  roundRect(g, 0, 0, w, h, r);
  g.fill();
  if (border) {
    g.strokeStyle = BLACK;
    g.lineWidth = Math.max(3, w * 0.022);
    roundRect(g, w * 0.03, w * 0.03, w - w * 0.06, h - w * 0.06, r * 0.7);
    g.stroke();
  }
}

/** Small double-headed / single extent arrow used on parking plates. */
function extentArrow(g: CanvasRenderingContext2D, cx: number, cy: number, len: number, mode: 'both' | 'left' | 'right'): void {
  g.strokeStyle = BLACK;
  g.fillStyle = BLACK;
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(cx - len / 2 + (mode !== 'right' ? 12 : 0), cy);
  g.lineTo(cx + len / 2 - (mode !== 'left' ? 12 : 0), cy);
  g.stroke();
  const head = (x: number, d: number): void => {
    g.beginPath();
    g.moveTo(x, cy);
    g.lineTo(x - d * 18, cy - 11);
    g.lineTo(x - d * 18, cy + 11);
    g.closePath();
    g.fill();
  };
  if (mode !== 'right') head(cx - len / 2, -1);
  if (mode !== 'left') head(cx + len / 2, 1);
}

/** Draw one sign face into a w×h region whose origin is (0,0). */
export function drawSignFace(g: CanvasRenderingContext2D, kind: SignKind, text: string, w: number, h: number): void {
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // all legacy routines were authored for 256-wide faces
  const k = w / 256;
  const rounded = (x: number, y: number, ww: number, hh: number, r: number): void => roundRect(g, x, y, ww, hh, r);
  const F = (weight: number, px: number): string => `${weight} ${Math.round(px * k)}px ${HWY_GOTHIC}`;

  switch (kind) {
    case 'stop': {
      g.scale(k, k);
      g.fillStyle = RED;
      g.beginPath();
      const r = 122;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = 128 + r * Math.cos(a);
        const y = 128 + r * Math.sin(a);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.strokeStyle = WHITE;
      g.lineWidth = 9;
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const x = 128 + 112 * Math.cos(a);
        const y = 128 + 112 * Math.sin(a);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.stroke();
      g.fillStyle = WHITE;
      g.font = `700 76px ${HWY_GOTHIC}`;
      g.fillText('STOP', 128, 132);
      break;
    }
    case 'yield': {
      g.scale(k, k);
      g.fillStyle = WHITE;
      g.beginPath();
      g.moveTo(10, 16);
      g.lineTo(246, 16);
      g.lineTo(128, 240);
      g.closePath();
      g.fill();
      g.strokeStyle = RED;
      g.lineWidth = 30;
      g.stroke();
      break;
    }
    case 'max':
    case 'schoolMax':
    case 'constructionMax': {
      g.scale(k, k);
      if (kind === 'constructionMax') {
        g.fillStyle = '#f07c1a';
        rounded(4, 4, 248, 312, 14);
        g.fill();
      }
      g.fillStyle = WHITE;
      rounded(12, 12, 232, 296, 10);
      g.fill();
      g.strokeStyle = BLACK;
      g.lineWidth = 7;
      rounded(20, 20, 216, 280, 8);
      g.stroke();
      g.fillStyle = BLACK;
      g.font = `700 40px ${HWY_GOTHIC}`;
      g.fillText('MAXIMUM', 128, 72);
      g.font = `700 140px ${HWY_GOTHIC}`;
      g.fillText(text || '50', 128, 180);
      if (kind === 'schoolMax') {
        g.font = `700 28px ${HWY_GOTHIC}`;
        g.fillText('WHEN CHILDREN', 128, 262);
        g.fillText('PRESENT', 128, 290);
      } else {
        // black km/h tab
        g.fillStyle = BLACK;
        rounded(46, 254, 164, 40, 6);
        g.fill();
        g.fillStyle = WHITE;
        g.font = `700 30px ${HWY_GOTHIC}`;
        g.fillText('km/h', 128, 276);
      }
      break;
    }
    case 'school': {
      g.scale(k, k);
      g.fillStyle = '#c8e400';
      g.beginPath();
      g.moveTo(128, 8);
      g.lineTo(244, 96);
      g.lineTo(244, 244);
      g.lineTo(12, 244);
      g.lineTo(12, 96);
      g.closePath();
      g.fill();
      g.strokeStyle = BLACK;
      g.lineWidth = 8;
      g.stroke();
      g.fillStyle = BLACK;
      for (const dx of [-26, 22]) {
        g.beginPath();
        g.arc(128 + dx, 96, 14, 0, Math.PI * 2);
        g.fill();
        g.fillRect(128 + dx - 9, 112, 18, 52);
        g.fillRect(128 + dx - 13, 164, 10, 48);
        g.fillRect(128 + dx + 4, 164, 10, 48);
      }
      break;
    }
    case 'construction': {
      g.scale(k, k);
      g.translate(128, 128);
      g.rotate(Math.PI / 4);
      g.fillStyle = '#f07c1a';
      g.fillRect(-86, -86, 172, 172);
      g.strokeStyle = BLACK;
      g.lineWidth = 8;
      g.strokeRect(-86, -86, 172, 172);
      g.rotate(-Math.PI / 4);
      g.fillStyle = BLACK;
      g.beginPath();
      g.arc(-14, -40, 13, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.translate(-10, -10);
      g.rotate(0.5);
      g.fillRect(-8, -16, 16, 52);
      g.restore();
      g.save();
      g.rotate(-0.8);
      g.fillRect(-6, 10, 70, 9);
      g.restore();
      g.fillRect(-50, 42, 100, 9);
      break;
    }
    case 'pxo': {
      g.scale(k, k);
      g.fillStyle = WHITE;
      rounded(4, 4, 248, 248, 10);
      g.fill();
      g.strokeStyle = BLACK;
      g.lineWidth = 6;
      rounded(10, 10, 236, 236, 8);
      g.stroke();
      g.fillStyle = BLACK;
      g.font = `700 32px ${HWY_GOTHIC}`;
      g.fillText('STOP FOR', 128, 50);
      g.fillText('PEDESTRIANS', 128, 88);
      g.beginPath();
      g.arc(128, 130, 16, 0, Math.PI * 2);
      g.fill();
      g.fillRect(116, 148, 24, 56);
      g.fillRect(108, 200, 14, 40);
      g.fillRect(134, 200, 14, 40);
      break;
    }
    case 'guide401': {
      g.scale(k, k);
      g.fillStyle = '#047840';
      rounded(2, 28, 252, 200, 12);
      g.fill();
      g.strokeStyle = WHITE;
      g.lineWidth = 4;
      rounded(8, 34, 240, 188, 10);
      g.stroke();
      g.fillStyle = WHITE;
      g.beginPath();
      g.moveTo(128, 52);
      g.quadraticCurveTo(168, 56, 172, 64);
      g.quadraticCurveTo(172, 118, 128, 132);
      g.quadraticCurveTo(84, 118, 84, 64);
      g.quadraticCurveTo(88, 56, 128, 52);
      g.fill();
      g.fillStyle = '#047840';
      g.font = `700 44px ${HWY_GOTHIC}`;
      g.fillText('401', 128, 92);
      g.fillStyle = WHITE;
      g.font = `700 40px ${HWY_GOTHIC}`;
      g.fillText(text || 'EAST', 128, 168);
      g.font = `700 30px ${HWY_GOTHIC}`;
      g.fillText('→', 128, 204);
      break;
    }
    case 'exit': {
      g.scale(k, k);
      g.fillStyle = '#047840';
      rounded(2, 60, 252, 136, 10);
      g.fill();
      g.strokeStyle = WHITE;
      g.lineWidth = 4;
      rounded(8, 66, 240, 124, 8);
      g.stroke();
      g.fillStyle = WHITE;
      g.font = `700 44px ${HWY_GOTHIC}`;
      g.fillText(text || 'EXIT', 128, 106);
      g.font = `700 34px ${HWY_GOTHIC}`;
      g.fillText('McCaul Ave', 128, 156);
      break;
    }
    case 'hov': {
      g.scale(k, k);
      whitePlate(g, 256, 256);
      g.strokeStyle = BLACK;
      g.lineWidth = 9;
      g.beginPath();
      g.moveTo(128, 36);
      g.lineTo(176, 110);
      g.lineTo(128, 184);
      g.lineTo(80, 110);
      g.closePath();
      g.stroke();
      g.fillStyle = BLACK;
      g.font = `700 30px ${HWY_GOTHIC}`;
      g.fillText('HOV 2+', 128, 222);
      break;
    }
    case 'roundabout':
    case 'playground':
    case 'merge':
    case 'hill':
    case 'deadEnd': {
      g.scale(k, k);
      g.fillStyle = '#f5c518';
      g.translate(128, 128);
      g.rotate(Math.PI / 4);
      g.fillRect(-86, -86, 172, 172);
      g.strokeStyle = BLACK;
      g.lineWidth = 8;
      g.strokeRect(-86, -86, 172, 172);
      g.rotate(-Math.PI / 4);
      g.fillStyle = BLACK;
      g.strokeStyle = BLACK;
      if (kind === 'roundabout') {
        g.lineWidth = 10;
        g.beginPath();
        g.arc(0, 0, 46, 0.4, Math.PI * 2 - 0.6);
        g.stroke();
        g.beginPath();
        g.moveTo(52, -28);
        g.lineTo(30, -52);
        g.lineTo(62, -56);
        g.closePath();
        g.fill();
      } else if (kind === 'playground') {
        g.font = `700 26px ${HWY_GOTHIC}`;
        g.fillText('PLAYGROUND', 0, 60);
        g.beginPath();
        g.arc(-20, -40, 12, 0, Math.PI * 2);
        g.fill();
        g.save();
        g.rotate(-0.5);
        g.fillRect(-26, -30, 9, 48);
        g.restore();
        g.fillRect(8, -52, 8, 76);
        g.fillRect(-44, 18, 60, 8);
      } else if (kind === 'merge') {
        g.lineWidth = 12;
        g.beginPath();
        g.moveTo(-6, 70);
        g.lineTo(-6, -60);
        g.moveTo(46, 70);
        g.quadraticCurveTo(40, 10, -2, -16);
        g.stroke();
        g.beginPath();
        g.moveTo(-6, -76);
        g.lineTo(-22, -44);
        g.lineTo(10, -44);
        g.closePath();
        g.fill();
      } else if (kind === 'hill') {
        g.beginPath();
        g.moveTo(-70, 50);
        g.lineTo(70, 50);
        g.lineTo(70, -30);
        g.closePath();
        g.fill();
        g.font = `700 36px ${HWY_GOTHIC}`;
        g.fillText(text || '8%', -24, 22);
      } else {
        g.font = `700 34px ${HWY_GOTHIC}`;
        g.fillText('NO EXIT', 0, 4);
      }
      break;
    }
    case 'noParking': {
      g.scale(k, k);
      whitePlate(g, 256, 256);
      g.font = `700 120px ${HWY_GOTHIC}`;
      g.fillStyle = BLACK;
      g.fillText('P', 128, 124);
      prohibition(g, 128, 120, 84, 16);
      break;
    }
    case 'streetcarStop':
    case 'busStop': {
      // TTC stop flag face (kept for the legacy post sign): white, red bands
      g.scale(k, k);
      g.fillStyle = WHITE;
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#da251d';
      g.fillRect(0, 0, 256, 44);
      g.fillRect(0, 212, 256, 44);
      g.fillStyle = '#da251d';
      g.font = `800 64px ${SANS}`;
      g.fillText('TTC', 128, 96);
      g.fillStyle = BLACK;
      g.font = `700 40px ${SANS}`;
      g.fillText(kind === 'busStop' ? 'BUS' : text || '501', 128, 150);
      g.font = `700 26px ${SANS}`;
      g.fillText('STOP', 128, 188);
      break;
    }
    case 'driveTest': {
      g.scale(k, k);
      g.fillStyle = '#0c4a9e';
      rounded(2, 40, 252, 176, 12);
      g.fill();
      g.fillStyle = WHITE;
      g.font = `800 52px ${SANS}`;
      g.fillText('DriveTest', 128, 108);
      g.font = `600 30px ${SANS}`;
      g.fillText('Road Test Centre', 128, 168);
      break;
    }

    /* ---------------- Toronto downtown regulatory set ---------------- */
    case 'noLeftTurn':
    case 'noRightTurn': {
      whitePlate(g, w, h);
      turnArrow(g, w / 2 + (kind === 'noLeftTurn' ? 6 : -6) * k, h / 2, w * 0.5, kind === 'noLeftTurn' ? 1 : -1);
      prohibition(g, w / 2, h / 2, w * 0.36, w * 0.07);
      break;
    }
    case 'timeTab':
    case 'ttcExcepted':
    case 'pxoTab': {
      whitePlate(g, w, h, true, 8 * k);
      g.fillStyle = BLACK;
      const lines = kind === 'ttcExcepted' ? ['EXCEPT', 'TTC'] : kind === 'pxoTab' ? ['STOP FOR', 'PEDESTRIANS'] : (text || '7-9 AM  4-6 PM|MON-FRI').split('|');
      const fs = lines.length > 1 ? 38 : 48;
      lines.forEach((ln, i) => {
        g.font = F(700, fs);
        g.fillText(ln, w / 2, h / 2 + (i - (lines.length - 1) / 2) * fs * 1.05 * k, w * 0.88);
      });
      break;
    }
    case 'leftTurnSignal': {
      whitePlate(g, w, h, true, 8 * k);
      g.fillStyle = BLACK;
      g.font = `700 ${Math.round(h * 0.15)}px ${HWY_GOTHIC}`;
      g.fillText('LEFT', w / 2, h * 0.24, w * 0.84);
      g.fillText('TURN', w / 2, h * 0.43, w * 0.84);
      g.fillText('SIGNAL', w / 2, h * 0.62, w * 0.84);
      // small left arrow
      g.beginPath();
      g.moveTo(w * 0.22, h * 0.81);
      g.lineTo(w * 0.42, h * 0.72);
      g.lineTo(w * 0.42, h * 0.78);
      g.lineTo(w * 0.78, h * 0.78);
      g.lineTo(w * 0.78, h * 0.84);
      g.lineTo(w * 0.42, h * 0.84);
      g.lineTo(w * 0.42, h * 0.9);
      g.closePath();
      g.fill();
      break;
    }
    case 'nrtor': {
      whitePlate(g, w, h);
      g.fillStyle = BLACK;
      const L = ['NO', 'RIGHT', 'TURN', 'ON RED'];
      L.forEach((ln, i) => {
        g.font = `700 ${Math.round(h * 0.16)}px ${HWY_GOTHIC}`;
        g.fillText(ln, w / 2, h * (0.2 + i * 0.205), w * 0.86);
      });
      break;
    }
    case 'noStopping':
    case 'noParkingTimes':
    case 'parkingPermit': {
      whitePlate(g, w, h, true, 6 * k);
      const cx = w / 2;
      const cy = h * 0.27;
      const r = w * 0.27;
      if (kind === 'noStopping') {
        // red ring with a red X (Ontario No Stopping)
        g.strokeStyle = RED;
        g.lineWidth = w * 0.07;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.stroke();
        g.lineWidth = w * 0.06;
        g.beginPath();
        g.moveTo(cx - r * 0.62, cy - r * 0.62);
        g.lineTo(cx + r * 0.62, cy + r * 0.62);
        g.moveTo(cx + r * 0.62, cy - r * 0.62);
        g.lineTo(cx - r * 0.62, cy + r * 0.62);
        g.stroke();
      } else if (kind === 'noParkingTimes') {
        g.fillStyle = BLACK;
        g.font = `700 ${Math.round(r * 1.5)}px ${HWY_GOTHIC}`;
        g.fillText('P', cx, cy + r * 0.06);
        prohibition(g, cx, cy, r, w * 0.065);
      } else {
        g.strokeStyle = GREEN;
        g.lineWidth = w * 0.06;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = GREEN;
        g.font = `700 ${Math.round(r * 1.5)}px ${HWY_GOTHIC}`;
        g.fillText('P', cx, cy + r * 0.06);
      }
      g.fillStyle = kind === 'parkingPermit' ? GREEN : BLACK;
      const lines = (text || (kind === 'parkingPermit' ? '1 HR|9 AM-9 PM|EXCEPT SUN' : '7 AM-9 AM|4 PM-6 PM|MON-FRI')).split('|');
      lines.forEach((ln, i) => {
        g.font = `700 ${Math.round(h * 0.085)}px ${HWY_GOTHIC}`;
        g.fillText(ln, cx, h * (0.56 + i * 0.1), w * 0.86);
      });
      extentArrow(g, cx, h * 0.89, w * 0.62, 'both');
      break;
    }
    case 'payAtMachine': {
      whitePlate(g, w, h, true, 6 * k);
      // Green P mark
      g.fillStyle = '#00873e';
      g.beginPath();
      g.arc(w * 0.26, h * 0.5, h * 0.28, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = WHITE;
      g.font = `800 ${Math.round(h * 0.38)}px ${SANS}`;
      g.fillText('P', w * 0.26, h * 0.52);
      g.fillStyle = BLACK;
      g.font = `700 ${Math.round(h * 0.17)}px ${HWY_GOTHIC}`;
      g.fillText('PAY AT', w * 0.68, h * 0.38, w * 0.44);
      g.fillText('MACHINE', w * 0.68, h * 0.6, w * 0.44);
      break;
    }
    case 'pedButton':
    case 'pedButtonAudible': {
      whitePlate(g, w, h, true, 6 * k);
      g.fillStyle = BLACK;
      // walking-person pictogram + arrow along the crossing
      const px = w * 0.5;
      const py = h * 0.3;
      const s = h * 0.18;
      g.beginPath();
      g.arc(px, py - s * 0.62, s * 0.16, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = s * 0.22;
      g.lineCap = 'round';
      g.strokeStyle = BLACK;
      g.beginPath();
      g.moveTo(px, py - s * 0.4);
      g.lineTo(px - s * 0.06, py + s * 0.15);
      g.lineTo(px - s * 0.36, py + s * 0.62);
      g.moveTo(px - s * 0.06, py + s * 0.15);
      g.lineTo(px + s * 0.28, py + s * 0.62);
      g.moveTo(px - s * 0.34, py - s * 0.05);
      g.lineTo(px, py - s * 0.3);
      g.lineTo(px + s * 0.34, py);
      g.stroke();
      g.font = `700 ${Math.round(h * 0.085)}px ${HWY_GOTHIC}`;
      const lines = kind === 'pedButtonAudible' ? ['FOR AUDIBLE', 'SIGNAL', 'PUSH BUTTON'] : ['PUSH BUTTON', 'TO CROSS'];
      lines.forEach((ln, i) => g.fillText(ln, w / 2, h * (0.6 + i * 0.1), w * 0.86));
      extentArrow(g, w / 2, h * 0.9, w * 0.6, text === 'left' ? 'left' : 'right');
      break;
    }
    case 'pxoSide': {
      whitePlate(g, w, h);
      g.fillStyle = BLACK;
      g.font = `700 ${Math.round(h * 0.11)}px ${HWY_GOTHIC}`;
      g.fillText('PEDESTRIAN', w / 2, h * 0.15, w * 0.84);
      g.strokeStyle = BLACK;
      g.lineWidth = w * 0.13;
      g.lineCap = 'butt';
      g.beginPath();
      g.moveTo(w * 0.17, h * 0.3);
      g.lineTo(w * 0.83, h * 0.9);
      g.moveTo(w * 0.83, h * 0.3);
      g.lineTo(w * 0.17, h * 0.9);
      g.stroke();
      break;
    }
    case 'redLightCamera': {
      whitePlate(g, w, h);
      g.fillStyle = BLACK;
      g.font = `700 ${Math.round(h * 0.12)}px ${HWY_GOTHIC}`;
      g.fillText('RED LIGHT', w / 2, h * 0.2, w * 0.86);
      g.fillText('CAMERA', w / 2, h * 0.34, w * 0.86);
      // camera pictogram
      g.fillRect(w * 0.3, h * 0.5, w * 0.34, h * 0.2);
      g.beginPath();
      g.moveTo(w * 0.64, h * 0.56);
      g.lineTo(w * 0.74, h * 0.5);
      g.lineTo(w * 0.74, h * 0.7);
      g.lineTo(w * 0.64, h * 0.64);
      g.fill();
      g.fillRect(w * 0.44, h * 0.7, w * 0.06, h * 0.16);
      break;
    }
    case 'bikeRoute': {
      g.fillStyle = GREEN;
      roundRect(g, 0, 0, w, h, 8 * k);
      g.fill();
      g.strokeStyle = WHITE;
      g.lineWidth = 5 * k;
      roundRect(g, 6 * k, 6 * k, w - 12 * k, h - 12 * k, 6 * k);
      g.stroke();
      g.lineWidth = 9 * k;
      for (const dx of [-0.2, 0.2]) {
        g.beginPath();
        g.arc(w * (0.5 + dx), h * 0.6, w * 0.13, 0, Math.PI * 2);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(w * 0.3, h * 0.6);
      g.lineTo(w * 0.45, h * 0.38);
      g.lineTo(w * 0.62, h * 0.38);
      g.lineTo(w * 0.7, h * 0.6);
      g.moveTo(w * 0.45, h * 0.38);
      g.lineTo(w * 0.52, h * 0.6);
      g.lineTo(w * 0.62, h * 0.38);
      g.stroke();
      g.fillStyle = WHITE;
      g.font = `700 ${Math.round(h * 0.13)}px ${HWY_GOTHIC}`;
      g.fillText('ROUTE', w / 2, h * 0.18);
      break;
    }
  }
  g.restore();
}

const signCache = new Map<string, THREE.CanvasTexture>();

/** Standalone sign face texture (legacy API; prefer signAtlasRect for batching). */
export function signTexture(kind: SignKind, text = ''): THREE.CanvasTexture {
  const key = `${kind}|${text}`;
  const hit = signCache.get(key);
  if (hit) return hit;
  const [w, h] = signCanvasSize(kind);
  const [c, g] = canvas(w, h);
  drawSignFace(g, kind, text, w, h);
  const t = tex(c);
  signCache.set(key, t);
  return t;
}

/**
 * Atlas cell for a sign face. The base canvas sizes are ~430 px/m; atlas
 * cells use 0.8 of that (~340 px/m: 0.1 m letters get ~34 px), which keeps
 * a whole district's sign set inside one 2048² page.
 */
export function signAtlasRect(kind: SignKind, text = ''): AtlasRect {
  const [w, h] = signCanvasSize(kind);
  return signAtlas().get(`sign|${kind}|${text}`, w * 0.8, h * 0.8, (g, ww, hh) => drawSignFace(g, kind, text, ww, hh), '#e9e9e4');
}

/** Street-name blade (Toronto City blue, legacy standalone texture). */
export function streetBladeTexture(name: string): THREE.CanvasTexture {
  const key = `blade|${name}`;
  const hit = signCache.get(key);
  if (hit) return hit;
  const [c, g] = canvas(512, 112);
  drawStreetBlade(g, name, 512, 112, {});
  const t = tex(c);
  signCache.set(key, t);
  return t;
}
