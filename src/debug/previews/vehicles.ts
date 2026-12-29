/**
 * Vehicle previews:
 *  - `vehicles`     every CarKind lined up (in traffic colours / liveries)
 *  - `vehicle-hero` the player sedan alone
 *  - `vehicle-rear` sedan + SUV from behind (tail lamps, plates)
 * URL extras: `&color=2f6fce` (hero paint), `&lights=brake|signal|hazard|reverse|off`
 * (lights follow the hour by default: low beams after dusk), `&steer=0.3`,
 * `&beacons=1` (flash emergency / school-bus warning lamps like emergency.ts).
 */
import * as THREE from 'three';
import { registerPreview, type PreviewContext } from '../registry';
import { studioGround } from './ground';
import { buildCar, CarVisual, type CarKind, type CarLightState } from '../../vehicle/carFactory';

const LINEUP: Array<[CarKind, number]> = [
  ['sedan', 0x2f6fce],
  ['hatch', 0xb01e23],
  ['crossover', 0x8f969c],
  ['suv', 0xeceeef],
  ['minivan', 0x5d6166],
  ['pickup', 0x141518],
  ['van', 0xeceeef],
  ['taxi', 0xee6a1f],
  ['police', 0xeceeef],
  ['ambulance', 0xeceeef],
  ['truck', 0xeceeef],
  ['firetruck', 0xb0141c],
  ['schoolbus', 0xf2b705],
];

function q(): URLSearchParams {
  return new URLSearchParams(location.search);
}

/** Drive the car's lights / wheels every frame from the URL options. */
function animate(ctx: PreviewContext, vis: CarVisual, steer = 0): void {
  const mode = q().get('lights') ?? '';
  const beacons = q().get('beacons') === '1';
  // the harness parks the (hidden) player 400 m away and the sun's shadow
  // frustum follows it: bring it close (facing away, so its headlamps
  // don't light the set) so the studio cars get sun shadows
  let parked = false;
  const st: CarLightState = { headlights: false, braking: false, reversing: false, signalLeft: false, signalRight: false, hazards: false };
  ctx.onTick((dt, t) => {
    if (!parked) {
      ctx.engine.spawnAt({ x: 0, z: -40, heading: Math.PI });
      parked = true;
    }
    const h = ctx.engine.sky.hour;
    st.headlights = mode !== 'off' && (h > 19.2 || h < 6.6);
    st.braking = mode === 'brake';
    st.reversing = mode === 'reverse';
    st.signalLeft = mode === 'signal';
    st.hazards = mode === 'hazard';
    vis.update(dt, t, 0, steer, st);
    if (beacons) {
      const flash = t % 0.3 < 0.15;
      const l = vis.built.lights;
      if (l.beaconA) l.beaconA.emissiveIntensity = flash ? 5 : 0.3;
      if (l.beaconB) l.beaconB.emissiveIntensity = flash ? 0.3 : 5;
    }
  });
}

function place(ctx: PreviewContext, kind: CarKind, color: number, x: number, z: number, ry: number, steer = 0): CarVisual {
  const car = buildCar(kind, color);
  car.root.position.set(x, 0, z);
  car.root.rotation.y = ry;
  ctx.group.add(car.root);
  const vis = new CarVisual(car);
  animate(ctx, vis, steer);
  return vis;
}

registerPreview('vehicle-hero', (ctx) => {
  studioGround(ctx.group);
  const c = q().get('color');
  place(ctx, 'sedan', c ? parseInt(c, 16) : 0x2f6fce, 0, 0, 0, Number(q().get('steer') ?? 0.0));
});

registerPreview('vehicle-rear', (ctx) => {
  studioGround(ctx.group);
  place(ctx, 'sedan', 0x8f969c, 1.3, 0, Math.PI);
  place(ctx, 'suv', 0xeceeef, -1.4, 0.6, Math.PI);
});

registerPreview('vehicles', (ctx) => {
  studioGround(ctx.group);
  // two staggered rows, nose toward +z, 3/4 to the default camera
  let x = 0;
  const gap = 0.9;
  const items: Array<[CarKind, number, number]> = [];
  for (const [kind, color] of LINEUP) {
    const car = buildCar(kind, color);
    const box = new THREE.Box3().setFromObject(car.root);
    const w = box.max.x - box.min.x;
    items.push([kind, color, x + w / 2]);
    x += w + gap;
  }
  for (const [kind, color, cx] of items) place(ctx, kind, color, cx - x / 2, 0, 0);
});

/** One vehicle of `&kind=` (default colour from the line-up) — for close inspection. */
registerPreview('vehicle-kind', (ctx) => {
  studioGround(ctx.group);
  const kind = (q().get('kind') ?? 'suv') as CarKind;
  const c = q().get('color');
  const def = LINEUP.find(([k]) => k === kind)?.[1] ?? 0xeceeef;
  place(ctx, kind, c ? parseInt(c, 16) : def, 0, 0, 0, Number(q().get('steer') ?? 0));
});

/** Every passenger design in a 3 × 3 grid (quick proportion check). */
registerPreview('vehicles-grid', (ctx) => {
  studioGround(ctx.group);
  const kinds: CarKind[] = ['sedan', 'hatch', 'taxi', 'crossover', 'suv', 'police', 'minivan', 'pickup', 'van'];
  kinds.forEach((k, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const def = LINEUP.find(([kk]) => kk === k)?.[1] ?? 0xeceeef;
    place(ctx, k, def, (col - 1) * 3.4, (1 - row) * 7.5, 0);
  });
});

/** Heavy / service vehicles side by side (ambulance, cube van, pumper, school bus). */
registerPreview('vehicles-heavy', (ctx) => {
  studioGround(ctx.group);
  const kinds: CarKind[] = ['ambulance', 'truck', 'firetruck', 'schoolbus'];
  kinds.forEach((k, i) => {
    const def = LINEUP.find(([kk]) => kk === k)?.[1] ?? 0xeceeef;
    place(ctx, k, def, (i - 1.5) * 4.2, (i % 2) * 2.5, 0);
  });
});
