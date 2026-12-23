/** City building previews: a stretch of Queen St W street wall. */
import * as THREE from 'three';
import { registerPreview } from '../registry';
import { studioGround } from './ground';
import { CityBuilder, Frame } from '../../world/city/builder';
import { cityMaterial, cityUniforms } from '../../world/city/cityMaterial';
import { buildFrontage, type District } from '../../world/city/mainstreet';
import { signAtlas } from '../../world/city/signs';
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
