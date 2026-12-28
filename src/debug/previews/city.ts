/** City building previews: a stretch of Queen St W street wall. */
import * as THREE from 'three';
import { registerPreview } from '../registry';
import { studioGround } from './ground';
import { CityBuilder, Frame } from '../../world/city/builder';
import { cityMaterial, cityUniforms } from '../../world/city/cityMaterial';
import { buildFrontage, type District } from '../../world/city/mainstreet';
import { signAtlas } from '../../world/city/signs';
import { buildHouse, houseSize } from '../../world/city/house';
import { CollisionWorld } from '../../physics/collision';
import { mulberry32 } from '../../core/math';

function street(group: THREE.Group, district: District, seed: number): void {
  studioGround(group);
  cityUniforms.uSignAtlas.value = signAtlas();
  const b = new CityBuilder();
  const rng = mulberry32(seed);
  // north side faces +z (south), south side faces -z
  buildFrontage(b, new Frame(-60, -11, 0, 1), 120, { district, leftStreet: false, rightStreet: false, depth: 20, rng, laneEvery: 60 });
  buildFrontage(b, new Frame(60, 11, 0, -1), 120, { district, leftStreet: false, rightStreet: false, depth: 20, rng, laneEvery: 60 });
  const meshes = b.build(cityMaterial(), group);
  console.info(`city preview: ${b.tris} tris, ${meshes.length} meshes`);
}

registerPreview('queen', ({ group }) => street(group, 'queen', 7));
registerPreview('chinatown', ({ group }) => street(group, 'chinatown', 11));

registerPreview('houses', ({ group }) => {
  studioGround(group);
  const b = new CityBuilder();
  const col = new CollisionWorld();
  let x = -40;
  [0, 4, 1, 7, 2, 5, 3].forEach((variant) => {
    const w = houseSize(variant).width;
    buildHouse(b, { x: x + w / 2, z: -16, heading: 0, variant }, col);
    x += w + 1.2;
  });
  b.build(cityMaterial(), group);
  console.info(`houses preview: ${b.tris} tris`);
});
