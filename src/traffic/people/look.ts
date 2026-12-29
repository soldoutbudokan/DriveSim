/**
 * What a person wears and looks like — an early-October Toronto sidewalk
 * (12–18 °C, the leaves just starting to turn): mostly dark, muted outerwear (black/charcoal/navy/olive puffers
 * and quilted jackets, camel trench coats, wool overcoats, rain shells,
 * hoodies, the odd leather or denim jacket), jeans and black leggings,
 * white sneakers and Blundstone-style boots, toques starting to appear,
 * backpacks and canvas totes, phones and coffee cups, umbrellas in rain.
 * Skin tones span Toronto's mix; colours are sRGB hex and converted to
 * linear when painted into vertex colours.
 */

export type Outer = 'none' | 'puffer' | 'pufferLong' | 'trench' | 'overcoat' | 'leather' | 'shell' | 'hoodie' | 'denim' | 'fleece';
export type Inner = 'tee' | 'sweater' | 'hoodie' | 'shirt' | 'turtleneck';
export type Bottom = 'jeans' | 'slim' | 'chinos' | 'leggings' | 'trousers' | 'skirt' | 'joggers' | 'wide';
export type Shoe = 'sneaker' | 'runner' | 'boot' | 'chelsea' | 'dress';
export type HairStyle = 'bald' | 'buzz' | 'short' | 'medium' | 'long' | 'ponytail' | 'bun' | 'curly' | 'afro' | 'hijab';
export type Hat = 'none' | 'toque' | 'pom' | 'cap' | 'helmet';
export type Bag = 'none' | 'backpack' | 'tote' | 'crossbody' | 'delivery';
export type Prop = 'none' | 'phone' | 'coffee' | 'umbrella';
export type Beard = 'none' | 'stubble' | 'full';
export type Pose = 'arms' | 'pockets' | 'phone' | 'coffee';

/** Colour regions painted per vertex; a person's palette fills them. */
export const Region = {
  skin: 0,
  hair: 1,
  outer: 2,
  outerTrim: 3,
  inner: 4,
  bottom: 5,
  shoe: 6,
  sole: 7,
  hat: 8,
  bag: 9,
  bagTrim: 10,
  scarf: 11,
  propA: 12,
  propB: 13,
  dark: 14,
  beard: 15,
  hand: 16,
  lining: 17,
  COUNT: 18,
} as const;

export interface PersonLook {
  fem: number;
  child: number;
  height: number;
  girth: number;
  outer: Outer;
  inner: Inner;
  bottom: Bottom;
  shoe: Shoe;
  hair: HairStyle;
  hat: Hat;
  bag: Bag;
  /** Which prop the person carries (umbrella only shown open in rain). */
  prop: Prop;
  beard: Beard;
  scarf: boolean;
  glasses: boolean;
  gloves: boolean;
  /** 0..3 face texture variant. */
  face: number;
  /** sRGB hex per Region. */
  colors: number[];
  /** Gait personality. */
  armSwing: number;
  /** Idle posture preference. */
  idle: Pose;
}

/* ------------------------------------------------------------------ */
/* Palettes (sRGB)                                                     */
/* ------------------------------------------------------------------ */

/** Skin tones, light → deep, weighted for downtown Toronto's mix. */
const SKIN: Array<[number, number]> = [
  [0xeac3a6, 3],
  [0xe0b394, 4],
  [0xd6a383, 4],
  [0xc9946f, 4],
  [0xb98160, 3],
  [0xa86f4f, 3],
  [0x8f5b3e, 3],
  [0x74472f, 2.5],
  [0x5c3825, 2],
  [0x47291b, 1.5],
];
const HAIR_DARK = [0x16110e, 0x1d1510, 0x241a13];
const HAIR_BROWN = [0x3a281b, 0x4a3322, 0x5e4229];
const HAIR_LIGHT = [0x8a6a44, 0xa4875c, 0xb79b6c];
const HAIR_GREY = [0x5f5a54, 0x77726b, 0x928d85];
const HAIR_RED = [0x6a3219, 0x7d3e1f];

const PUFFER: Array<[number, number]> = [
  [0x1b1c1e, 9],
  [0x2c2d30, 4],
  [0x1e2534, 4],
  [0x3b3f2c, 3],
  [0x23302a, 2],
  [0x4a2428, 1.5],
  [0x6b6e72, 1.5],
  [0x9a7c5a, 1],
  [0xcdc6b6, 1],
  [0x5a3b2a, 1],
];
const TRENCH: Array<[number, number]> = [
  [0xa8855a, 5],
  [0xb59a72, 3],
  [0xbcb194, 2],
  [0x1e2330, 1.5],
  [0x1c1c1e, 1.5],
  [0x7b6a52, 1],
];
const OVERCOAT: Array<[number, number]> = [
  [0x2e2f33, 4],
  [0x1b1b1d, 4],
  [0x1f2636, 3],
  [0x8f6e4c, 2.5],
  [0x5d5e60, 2],
  [0x4a3a2e, 1.5],
  [0xb3a99a, 1],
];
const SHELL: Array<[number, number]> = [
  [0x18191b, 5],
  [0x2d3b31, 2],
  [0x2a4a63, 2],
  [0x3d4148, 2],
  [0x5a2f2a, 1],
  [0x7a6a3a, 1],
  [0x8a4a2a, 0.6],
];
const HOODIE: Array<[number, number]> = [
  [0x86888b, 4],
  [0x1d1d20, 4],
  [0x22293a, 3],
  [0x4a2a2e, 1.5],
  [0x34402f, 1.5],
  [0xa58a4e, 0.8],
  [0xc9c2b3, 1],
];
const LEATHER: Array<[number, number]> = [
  [0x1a1919, 5],
  [0x3e2a1e, 2],
  [0x5a3c26, 1],
];
const DENIM_JKT = [0x4c6283, 0x3a4c68, 0x6f86a4];
const FLEECE: Array<[number, number]> = [
  [0x2a2b2e, 3],
  [0x3d4a3a, 2],
  [0x5a5c60, 2],
  [0xc9bfa9, 1.5],
  [0x23304a, 2],
];
const INNER: Array<[number, number]> = [
  [0xd0cbbf, 3],
  [0x1f1f22, 3],
  [0x8a8b8e, 2],
  [0x2a3350, 2],
  [0x6b2a2a, 1],
  [0xb8a98c, 1.5],
  [0x46553f, 1],
  [0xa65a32, 0.7],
  [0xd6d1c6, 1],
];
const JEANS = [0x27344d, 0x2f4262, 0x3c5476, 0x5f7898, 0x1d1e22, 0x46484d];
const CHINOS: Array<[number, number]> = [
  [0x9d8866, 3],
  [0x4f533d, 2],
  [0x24293a, 2],
  [0x1d1d20, 2],
  [0x6c665d, 1.5],
  [0xb3a789, 1],
];
const TROUSERS = [0x2a2b2f, 0x1b1b1e, 0x45464b, 0x222838, 0x5e5650];
const SKIRT = [0x1c1c1f, 0x2a2b30, 0x8d6c4c, 0x3b2a2a, 0x34303c];
const SNEAKER: Array<[number, number]> = [
  [0xd9d6ce, 6],
  [0x1c1c1e, 4],
  [0x8c8e92, 2],
  [0x2b3348, 1],
  [0xb8ad98, 1],
];
const BOOT: Array<[number, number]> = [
  [0x3a2a1e, 3],
  [0x1d1b1a, 4],
  [0x5a3e28, 2],
  [0x6e5a46, 1],
];
const TOQUE: Array<[number, number]> = [
  [0x1c1c1e, 4],
  [0x6c6d70, 3],
  [0x1f2639, 2],
  [0x5a2328, 1.5],
  [0x9c7a3a, 1.2],
  [0x2f3d2e, 1.2],
  [0xcfc6b4, 1],
  [0xa8542a, 0.7],
];
/** Blue Jays royal blue, black, navy, grey, Raptors red. */
const CAP: Array<[number, number]> = [
  [0x134a8e, 3],
  [0x1b1b1d, 3],
  [0x1f2638, 2],
  [0x6f7175, 1],
  [0x9e1b25, 1],
  [0x4b5038, 1],
];
const BACKPACK: Array<[number, number]> = [
  [0x1b1b1d, 6],
  [0x3e4044, 2],
  [0x22293a, 2],
  [0x3d4232, 1.5],
  [0x6a5a44, 1],
  [0xb2302a, 0.6],
  [0xd8b23a, 0.5],
];
const TOTE: Array<[number, number]> = [
  [0xcdbfa3, 4],
  [0x1c1c1e, 3],
  [0x5c4630, 2],
  [0x8a8070, 1],
  [0x2d3a52, 1],
];
const SCARF: Array<[number, number]> = [
  [0x7a6a5a, 2],
  [0x5a2328, 2],
  [0x2a2b30, 2],
  [0xb08d5e, 2],
  [0x8c8e92, 2],
  [0x2f3d55, 1.5],
  [0xc0a050, 1],
  [0xd2c9b6, 1],
];
const COFFEE = [0xb5161f, 0xb5161f, 0xe7e3da, 0xa8845a]; // Tim Hortons red ×2, white, kraft
const UMBRELLA = [0x18181a, 0x18181a, 0x1f2a40, 0x3a3d42, 0x5a2a30, 0x2f4a3a];
/** Uber Eats (black + green), DoorDash (red), SkipTheDishes (orange). */
export const DELIVERY: Array<[number, number, number]> = [
  [0x1a1a1b, 0x06a25a, 3],
  [0xc9241a, 0x1a1a1b, 2.5],
  [0xe86a10, 0x1a1a1b, 2],
];

/* ------------------------------------------------------------------ */
/* Random generation                                                   */
/* ------------------------------------------------------------------ */

export type Rng = () => number;

export function pickW<T>(rng: Rng, items: ReadonlyArray<readonly [T, number]>): T {
  let total = 0;
  for (const it of items) total += it[1];
  let r = rng() * total;
  for (const it of items) {
    r -= it[1];
    if (r <= 0) return it[0];
  }
  return items[items.length - 1][0];
}
export const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length) % items.length];

/** Slight per-person tint so two "black puffers" are not the same black. */
function vary(rng: Rng, hex: number, amt = 0.06): number {
  const k = 1 + (rng() - 0.5) * 2 * amt;
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}

/** Normal-ish random (sum of uniforms). */
const gauss = (rng: Rng): number => (rng() + rng() + rng() - 1.5) / 0.5;

export interface LookOpts {
  /** Force a child (≈ 1.15–1.45 m). */
  child?: boolean;
  /** Delivery rider: helmet-optional, dark clothes, insulated cube bag. */
  delivery?: boolean;
  /** Cyclist: helmet more likely, no long coats / umbrellas / coffee. */
  cyclist?: boolean;
}

export function randomLook(rng: Rng, o: LookOpts = {}): PersonLook {
  const isChild = o.child ?? (!o.cyclist && !o.delivery && rng() < 0.05);
  const fem = o.delivery ? (rng() < 0.1 ? 1 : 0) : rng() < 0.5 ? 1 : 0;
  const child = isChild ? 0.45 + rng() * 0.55 : 0;
  // adult stature: men ~1.76 ± 0.07, women ~1.63 ± 0.065 (clamped to 1.55–1.95)
  let height = fem ? 1.63 + gauss(rng) * 0.065 : 1.76 + gauss(rng) * 0.07;
  height = Math.min(1.95, Math.max(1.55, height));
  if (isChild) height = 1.45 - child * 0.32 + (rng() - 0.5) * 0.06;
  const girth = isChild ? 0.95 : Math.max(0.9, Math.min(1.32, 1.02 + gauss(rng) * 0.08 + (rng() < 0.18 ? 0.14 : 0)));

  // outerwear
  let outer: Outer = pickW<Outer>(rng, [
    ['puffer', 5],
    ['pufferLong', fem ? 0.6 : 0.2],
    ['trench', fem ? 7 : 3],
    ['overcoat', 3],
    ['shell', 11],
    ['hoodie', 17],
    ['leather', 6],
    ['denim', 9],
    ['fleece', 7],
    ['none', 24],
  ]);
  if (o.cyclist && (outer === 'pufferLong' || outer === 'trench' || outer === 'overcoat')) outer = 'shell';
  if (o.delivery) outer = pickW<Outer>(rng, [['puffer', 4], ['shell', 4], ['hoodie', 3]]);
  if (isChild && (outer === 'trench' || outer === 'overcoat' || outer === 'leather')) outer = 'puffer';
  const inner: Inner =
    outer === 'hoodie' ? 'tee' : pickW<Inner>(rng, [['hoodie', outer === 'none' ? 0 : 4], ['sweater', 5], ['tee', 3], ['shirt', 3], ['turtleneck', fem ? 1.5 : 0.6]]);

  let bottom: Bottom = fem
    ? pickW<Bottom>(rng, [['leggings', 9], ['jeans', 7], ['slim', 6], ['trousers', 4], ['skirt', 3], ['wide', 3], ['joggers', 1]])
    : pickW<Bottom>(rng, [['jeans', 10], ['slim', 4], ['chinos', 6], ['trousers', 4], ['joggers', 2.5]]);
  if (o.cyclist && (bottom === 'skirt' || bottom === 'wide')) bottom = 'slim';
  if (o.delivery) bottom = pickW<Bottom>(rng, [['joggers', 3], ['jeans', 3], ['chinos', 1]]);
  const shoe: Shoe = pickW<Shoe>(rng, [
    ['sneaker', 10],
    ['runner', 5],
    ['chelsea', fem ? 4 : 3],
    ['boot', 3],
    ['dress', outer === 'overcoat' || bottom === 'trousers' ? 5 : 0.5],
  ]);

  let hair: HairStyle = fem
    ? pickW<HairStyle>(rng, [['long', 10], ['ponytail', 5], ['bun', 4], ['medium', 5], ['curly', 2.5], ['afro', 1], ['short', 1.5], ['hijab', 2]])
    : pickW<HairStyle>(rng, [['short', 12], ['buzz', 5], ['medium', 2], ['curly', 2], ['bald', 2.5], ['afro', 0.8]]);
  if (isChild && hair === 'bald') hair = 'short';
  let hat: Hat = pickW<Hat>(rng, [['none', 34], ['toque', 1.6], ['pom', 0.1], ['cap', fem ? 1.5 : 5]]);
  if (hair === 'hijab') hat = 'none';
  if (o.cyclist || o.delivery) hat = rng() < (o.delivery ? 0.45 : 0.7) ? 'helmet' : rng() < 0.5 ? 'toque' : 'none';
  if (hair === 'hijab' && hat === 'helmet') hat = 'none';

  let bag: Bag = pickW<Bag>(rng, [['none', 9], ['backpack', isChild ? 12 : 8], ['tote', fem ? 6 : 1.2], ['crossbody', fem ? 4 : 2]]);
  if (o.delivery) bag = 'delivery';
  if (o.cyclist && bag !== 'delivery' && bag !== 'none') bag = rng() < 0.75 ? 'backpack' : 'crossbody';

  let prop: Prop = pickW<Prop>(rng, [['none', 14], ['phone', 5], ['coffee', 3], ['umbrella', 3]]);
  if (o.cyclist || o.delivery) prop = 'none';
  const beard: Beard = !fem && !isChild ? pickW<Beard>(rng, [['none', 5], ['stubble', 3], ['full', 2.5]]) : 'none';
  const scarf = !o.delivery && rng() < (outer === 'trench' || outer === 'overcoat' ? 0.3 : 0.03);
  const glasses = rng() < (isChild ? 0.12 : 0.3);
  const gloves = rng() < 0.01;
  const face = (fem ? 1 : 0) + (glasses ? 2 : 0);
  return finishLook(rng, { fem, child, height, girth, outer, inner, bottom, shoe, hair, hat, bag, prop, beard, scarf, glasses, gloves, face }, false);
}

/** The geometry-defining part of a look (everything but colours and gait personality). */
type LookBuild = Omit<PersonLook, 'colors' | 'armSwing' | 'idle'>;

/**
 * Same outfit cut as `t` (so the same cached geometry), new person: fresh
 * colours, skin, hair colour and stature. Lets a crowd reuse a small pool
 * of built shapes while every member still looks different.
 */
export function recolourLook(rng: Rng, t: PersonLook): PersonLook {
  let height = t.fem ? 1.63 + gauss(rng) * 0.065 : 1.76 + gauss(rng) * 0.07;
  height = t.child > 0 ? 1.45 - t.child * 0.32 + (rng() - 0.5) * 0.06 : Math.min(1.95, Math.max(1.55, height));
  const { colors: _c, armSwing: _a, idle: _i, ...build } = t;
  void _c;
  void _a;
  void _i;
  return finishLook(rng, { ...build, height }, true);
}

/** Colours + gait personality for a built look. `keepHair` stops the bald→buzz swap (shape must not change). */
function finishLook(rng: Rng, b: LookBuild, keepHair: boolean): PersonLook {
  const { fem, child, height, girth, outer, inner, bottom, shoe, hat, bag, prop, beard, scarf, glasses, gloves, face } = b;
  let hair = b.hair;
  const isChild = child > 0;
  // ---- colours ----
  const skin = pickW(rng, SKIN);
  const darkSkin = SKIN.findIndex((s) => s[0] === skin) >= 6;
  const age = isChild ? 0 : rng();
  let hairCol: number;
  if (age > 0.9) hairCol = pick(rng, HAIR_GREY);
  else if (darkSkin) hairCol = pick(rng, HAIR_DARK);
  else hairCol = pickW(rng, [[pick(rng, HAIR_DARK), 5], [pick(rng, HAIR_BROWN), 4], [pick(rng, HAIR_LIGHT), 1.6], [pick(rng, HAIR_RED), 0.4]]);
  if (!keepHair && hair === 'bald' && age < 0.4 && rng() < 0.5) hair = 'buzz';

  const outerCol =
    outer === 'puffer' || outer === 'pufferLong'
      ? pickW(rng, PUFFER)
      : outer === 'trench'
        ? pickW(rng, TRENCH)
        : outer === 'overcoat'
          ? pickW(rng, OVERCOAT)
          : outer === 'shell'
            ? pickW(rng, SHELL)
            : outer === 'hoodie'
              ? pickW(rng, HOODIE)
              : outer === 'leather'
                ? pickW(rng, LEATHER)
                : outer === 'denim'
                  ? pick(rng, DENIM_JKT)
                  : outer === 'fleece'
                    ? pickW(rng, FLEECE)
                    : pickW(rng, INNER);
  const innerCol = pickW(rng, INNER);
  const bottomCol =
    bottom === 'jeans' || bottom === 'slim'
      ? pick(rng, JEANS)
      : bottom === 'chinos'
        ? pickW(rng, CHINOS)
        : bottom === 'leggings'
          ? rng() < 0.85
            ? 0x151517
            : 0x2a2b30
          : bottom === 'skirt'
            ? pick(rng, SKIRT)
            : bottom === 'joggers'
              ? pick(rng, [0x1c1c1f, 0x6e7074, 0x242a3a])
              : pick(rng, TROUSERS);
  const shoeCol = shoe === 'sneaker' || shoe === 'runner' ? pickW(rng, SNEAKER) : pickW(rng, BOOT);
  const soleCol =
    shoe === 'sneaker' ? (shoeCol === 0x1c1c1e && rng() < 0.5 ? 0x1c1c1e : 0xdcd9d0) : shoe === 'runner' ? pick(rng, [0xe2dfd6, 0x2a2a2c, 0xd8d3c5]) : shoe === 'chelsea' ? 0x2a2522 : 0x1e1c1b;
  const hatCol = hat === 'cap' ? pickW(rng, CAP) : hat === 'helmet' ? pick(rng, [0x1c1c1e, 0x1c1c1e, 0xdedbd4, 0x5c5f64, 0x2a4a7a, 0xa0302a]) : pickW(rng, TOQUE);
  let bagCol = bag === 'tote' ? pickW(rng, TOTE) : pickW(rng, BACKPACK);
  let bagTrim = bag === 'backpack' && rng() < 0.3 ? 0x7a5a3a : 0x1e1e20;
  if (bag === 'delivery') {
    const d = pickW(rng, DELIVERY.map((x) => [x, x[2]] as const));
    bagCol = d[0];
    bagTrim = d[1];
  }
  const propCol = prop === 'coffee' ? pick(rng, COFFEE) : prop === 'umbrella' ? pick(rng, UMBRELLA) : 0x141416;
  const propB = prop === 'coffee' ? 0xe9e6df : 0x3a3b3e;
  const trim =
    outer === 'shell' || outer === 'puffer' || outer === 'pufferLong' ? (rng() < 0.3 ? 0x1b1b1c : outerCol) : outer === 'denim' ? 0xc7bfae : outer === 'trench' ? vary(rng, outerCol, 0.2) : outerCol;
  const colors: number[] = [];
  colors[Region.skin] = skin;
  colors[Region.hair] = hair === 'hijab' ? pickW(rng, [[0x1b1b1d, 4], [0x24293a, 2], [0x8a7a64, 2], [0x5a2a30, 1.5], [0xc8bba5, 1], [0x5d5f63, 1.5]]) : hairCol;
  colors[Region.outer] = vary(rng, outerCol);
  colors[Region.outerTrim] = trim;
  colors[Region.inner] = vary(rng, innerCol);
  colors[Region.bottom] = vary(rng, bottomCol, 0.05);
  colors[Region.shoe] = vary(rng, shoeCol, 0.04);
  colors[Region.sole] = soleCol;
  colors[Region.hat] = hatCol;
  colors[Region.bag] = vary(rng, bagCol, 0.04);
  colors[Region.bagTrim] = bagTrim;
  colors[Region.scarf] = pickW(rng, SCARF);
  colors[Region.propA] = propCol;
  colors[Region.propB] = propB;
  colors[Region.dark] = 0x161617;
  colors[Region.beard] = hairCol;
  colors[Region.hand] = gloves ? pick(rng, [0x1a1a1b, 0x2a2420, 0x3a2c22]) : skin;
  colors[Region.lining] = outer === 'trench' ? 0x6e5a44 : 0x1f1f21;

  const idle: Pose = prop === 'phone' ? 'phone' : prop === 'coffee' ? 'coffee' : pickW<Pose>(rng, [['arms', 5], ['pockets', outer === 'none' ? 1 : 4]]);
  return {
    fem,
    child,
    height,
    girth,
    outer,
    inner,
    bottom,
    shoe,
    hair,
    hat,
    bag,
    prop,
    beard,
    scarf,
    glasses,
    gloves,
    face,
    colors,
    armSwing: (bag === 'tote' ? 0.6 : 1) * (0.75 + rng() * 0.5),
    idle,
  };
}

/** Shape key: everything that changes geometry (colours excluded). */
export function shapeKey(l: PersonLook): string {
  const q = (v: number, step: number): number => Math.round(v / step);
  return [
    q(l.fem, 1),
    q(l.child, 0.25),
    q(l.girth, 0.1),
    l.outer,
    l.inner === 'hoodie' ? 'h' : l.inner === 'turtleneck' ? 't' : '-',
    l.bottom,
    l.shoe,
    l.hair,
    l.hat,
    l.bag,
    l.prop,
    l.beard === 'full' ? 'b' : '-',
    l.scarf ? 's' : '-',
    l.face,
  ].join('|');
}
