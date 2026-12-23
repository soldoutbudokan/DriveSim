/** Vehicle line-up: every CarKind side by side on the studio pad. */
import { registerPreview } from '../registry';
import { studioGround } from './ground';
import { buildCar, type CarKind } from '../../vehicle/carFactory';

const KINDS: Array<[CarKind, number]> = [
  ['sedan', 0x2f6fce],
  ['hatch', 0xb8252e],
  ['suv', 0xcfd2d6],
  ['truck', 0xe6e9ec],
  ['ambulance', 0xe6e9ec],
  ['taxi', 0xf2b01e],
  ['police', 0x1d1f24],
];

registerPreview('cars', ({ group }) => {
  studioGround(group);
  KINDS.forEach(([kind, color], i) => {
    const car = buildCar(kind, color);
    car.root.position.set((i - (KINDS.length - 1) / 2) * 3.2, 0, 0);
    car.root.rotation.y = 0.5;
    car.root.traverse((o) => (o.castShadow = true));
    group.add(car.root);
  });
});
