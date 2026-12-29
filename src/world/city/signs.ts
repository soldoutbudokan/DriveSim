/**
 * Shop sign atlas: one 2048² canvas holding 128 independent-shop fascia
 * signs (4 × 32 cells of 512 × 64, about 8:1). Names are invented and
 * generic — Queen West's eclectic independents, Chinatown's stacked
 * bilingual light boxes — never real brands.
 */

import * as THREE from 'three';
import { mulberry32 } from '../../core/math';

export const SIGN_COLS = 4;
export const SIGN_ROWS = 32;
export const SIGN_COUNT = SIGN_COLS * SIGN_ROWS;
/** First Chinatown-style sign index; signs below it are Queen West style. */
export const CHINA_SIGN0 = 96;

const QW_A = ['Lucky', 'Golden', 'Northern', 'Parkside', 'Little', 'Corner', 'Maple', 'Harbour', 'Red Door', 'Blue Heron', 'Union', 'Crown', 'Garrison', 'Lakeshore', 'Grange', 'Ossington', 'Trinity', 'Portland', 'Kensington', 'Wolseley', 'Brant', 'Augusta', 'Denison', 'Claremont', 'Niagara', 'Strachan', 'Stewart', 'Tecumseth'];
const QW_B = ['Variety', 'Pharmacy', 'Bakery', 'Café', 'Thai Kitchen', 'Pho House', 'Shawarma', 'Pizza', 'Barbers', 'Nails & Spa', 'Optical', 'Books', 'Vintage', 'Records', 'Cleaners', 'Hardware', 'Florist', 'Tattoo', 'Bar & Grill', 'Sushi', 'Dental', 'Coffee', 'Cycle', 'Furniture', 'Jewellers', 'Cannabis Co.', 'Wireless', 'Laundromat', 'Tavern', 'Gallery', 'Shoes', 'Kitchen', 'Ramen', 'Bistro', 'Deli', 'Thrift', 'Eyewear', 'Yoga'];
const CN_A = ['金城', '福华', '新龙', '永利', '大华', '华安', '金凤', '鸿福', '同乐', '万寿', '东方', '富豪'];
const CN_B = [['海鲜酒家', 'Seafood Restaurant'], ['超市', 'Supermarket'], ['面包店', 'Bakery'], ['茶餐厅', 'Tea House'], ['药房', 'Herbal Pharmacy'], ['珠宝', 'Jewellery'], ['烧腊', 'BBQ House'], ['果菜', 'Fruit & Vegetable'], ['点心', 'Dim Sum'], ['旅行社', 'Travel'], ['美发', 'Hair Salon'], ['礼品', 'Gift Shop']];
const CN_EN = ['Golden City', 'New Dragon', 'Prosperity', 'Wing Lee', 'Tai Wah', 'Hung Fook', 'Kam Fung', 'Man Sau', 'Tung Lok', 'Fu Hao', 'Dong Fang', 'Wah An'];

type Style = { bg: string; fg: string; font: string; border?: string; box?: boolean };

const QW_STYLES: Style[] = [
  { bg: '#1c1c1c', fg: '#e8dcc0', font: '600 38px "DejaVu Serif", serif' },
  { bg: '#23452f', fg: '#e9d9a8', font: 'italic 600 40px "DejaVu Serif", serif', border: '#b8a26a' },
  { bg: '#5c1f24', fg: '#f1e6d0', font: '700 36px "Caladea", serif' },
  { bg: '#ece8de', fg: '#1d1d1d', font: '800 36px "Inter", sans-serif' },
  { bg: '#1f2a44', fg: '#f4efe2', font: '600 34px "Inter", sans-serif' },
  { bg: '#d9cfb8', fg: '#3a2a1e', font: '700 38px "FreeSerif", serif' },
  { bg: '#2c2c2e', fg: '#e14b3c', font: '800 40px "Inter Display", sans-serif' },
  { bg: '#f3f1ea', fg: '#c8202a', font: '800 38px "Inter", sans-serif', box: true },
  { bg: '#0f3f63', fg: '#ffffff', font: '700 36px "Inter", sans-serif', box: true },
  { bg: '#e3b23c', fg: '#1a1a1a', font: '800 36px "Inter", sans-serif', box: true },
  { bg: '#3d3f41', fg: '#d7c48a', font: '600 36px "DejaVu Serif", serif' },
  { bg: '#7b2621', fg: '#f4d9a6', font: 'italic 700 38px "FreeSerif", serif', border: '#d8b070' },
];

const CN_STYLES: Style[] = [
  { bg: '#c8202a', fg: '#f2c21b', font: '700 34px "WenQuanYi Zen Hei", sans-serif', box: true },
  { bg: '#f2c21b', fg: '#b3141e', font: '700 34px "WenQuanYi Zen Hei", sans-serif', box: true },
  { bg: '#f4f2ea', fg: '#c8202a', font: '700 34px "WenQuanYi Zen Hei", sans-serif', box: true },
  { bg: '#1d6b3a', fg: '#ffffff', font: '700 34px "WenQuanYi Zen Hei", sans-serif', box: true },
  { bg: '#1c4d9c', fg: '#ffe14a', font: '700 34px "WenQuanYi Zen Hei", sans-serif', box: true },
];

let atlas: THREE.CanvasTexture | null = null;

/** Name parts of every sign, fixed by the seed so other modules can ask what a shop sells. */
const SIGN_PARTS: Array<[number, number]> = (() => {
  const rng = mulberry32(4242);
  // consecutive signs hang side by side: deal the trades like cards so a
  // travel agent never stands next to another
  let deck: number[] = [];
  const deal = (n: number): number => {
    if (!deck.length) {
      deck = Array.from({ length: n }, (_, k) => k);
      for (let k = n - 1; k > 0; k--) {
        const j = Math.floor(rng() * (k + 1));
        [deck[k], deck[j]] = [deck[j], deck[k]];
      }
    }
    return deck.pop()!;
  };
  return Array.from({ length: SIGN_COUNT }, (_, i): [number, number] => {
    if (i === CHINA_SIGN0) deck = [];
    return i < CHINA_SIGN0 ? [Math.floor(rng() * QW_A.length), deal(QW_B.length)] : [Math.floor(rng() * CN_A.length), deal(CN_B.length)];
  });
})();

const GOODS = new Set(['Variety', 'Pharmacy', 'Hardware', 'Books', 'Records', 'Cycle', 'Deli', '超市', '药房', '果菜', '礼品']);
const PRODUCE = new Set(['Variety', 'Deli', '超市', '果菜']);
const CLOTHES = new Set(['Vintage', 'Cleaners', 'Shoes', 'Thrift']);
const FOOD = new Set(['Bakery', 'Café', 'Thai Kitchen', 'Pho House', 'Shawarma', 'Pizza', 'Bar & Grill', 'Sushi', 'Coffee', 'Tavern', 'Kitchen', 'Ramen', 'Bistro', '海鲜酒家', '面包店', '茶餐厅', '烧腊', '点心']);

/**
 * What stands behind the glass under a sign, as the low four bits of a shop
 * seed (see shopTrade in cityMaterial): 0-1 groceries with produce crates,
 * 2-3 shelved goods, 4-7 clothing, 8-11 food, 12-14 services.
 */
export function signTradeBits(index: number, pick: number): number {
  const b = SIGN_PARTS[index][1];
  const name = index < CHINA_SIGN0 ? QW_B[b] : CN_B[b][0];
  if (PRODUCE.has(name)) return pick & 1;
  if (GOODS.has(name)) return 2 + (pick & 1);
  if (CLOTHES.has(name)) return 4 + (pick & 3);
  if (FOOD.has(name)) return 8 + (pick & 3);
  return 12 + (pick % 3);
}

/** Whether a sign index is a backlit plastic box (glows at night). */
export function signLit(index: number): boolean {
  if (index >= CHINA_SIGN0) return true;
  return QW_STYLES[index % QW_STYLES.length].box === true;
}

export function signAtlas(): THREE.CanvasTexture {
  if (atlas) return atlas;
  const W = 2048;
  const H = 2048;
  const cw = W / SIGN_COLS;
  const chh = H / SIGN_ROWS;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  for (let i = 0; i < SIGN_COUNT; i++) {
    const x = (i % SIGN_COLS) * cw;
    const y = Math.floor(i / SIGN_COLS) * chh;
    g.save();
    g.beginPath();
    g.rect(x, y, cw, chh);
    g.clip();
    if (i < CHINA_SIGN0) {
      const st = QW_STYLES[i % QW_STYLES.length];
      const name = `${QW_A[SIGN_PARTS[i][0]]} ${QW_B[SIGN_PARTS[i][1]]}`;
      g.fillStyle = st.bg;
      g.fillRect(x, y, cw, chh);
      // weathering: a soft gradient and a few scuffs
      const grad = g.createLinearGradient(x, y, x, y + chh);
      grad.addColorStop(0, 'rgba(255,255,255,0.06)');
      grad.addColorStop(1, 'rgba(0,0,0,0.12)');
      g.fillStyle = grad;
      g.fillRect(x, y, cw, chh);
      if (st.border) {
        g.strokeStyle = st.border;
        g.lineWidth = 3;
        g.strokeRect(x + 6, y + 6, cw - 12, chh - 12);
      }
      if (st.box) {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x, y, cw, 3);
        g.fillRect(x, y + chh - 3, cw, 3);
      }
      g.fillStyle = st.fg;
      g.font = st.font;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const m = g.measureText(name);
      const sx = Math.min(1, (cw - 40) / m.width);
      g.translate(x + cw / 2, y + chh / 2 + 2);
      g.scale(sx, 1);
      g.fillText(name, 0, 0);
    } else {
      const st = CN_STYLES[i % CN_STYLES.length];
      const k = SIGN_PARTS[i][0];
      const b = CN_B[SIGN_PARTS[i][1]];
      g.fillStyle = st.bg;
      g.fillRect(x, y, cw, chh);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(x, y + chh - 4, cw, 4);
      g.fillStyle = st.fg;
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.font = st.font;
      const zh = CN_A[k] + b[0];
      g.fillText(zh, x + 14, y + chh / 2 + 1);
      const zw = g.measureText(zh).width;
      g.font = '700 22px "Inter", sans-serif';
      g.textAlign = 'right';
      const en = `${CN_EN[k]} ${b[1]}`.toUpperCase();
      const ew = g.measureText(en).width;
      const avail = cw - zw - 44;
      g.translate(x + cw - 14, y + chh / 2 + 1);
      g.scale(Math.min(1, avail / ew), 1);
      g.fillText(en, 0, 0);
    }
    g.restore();
  }
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.NoColorSpace; // decoded in the shader
  atlas.anisotropy = 8;
  atlas.generateMipmaps = true;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  return atlas;
}
