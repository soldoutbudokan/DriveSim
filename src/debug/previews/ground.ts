/** Default studio ground: asphalt pad + sidewalk strip, used by every preview. */
import * as THREE from 'three';
import { registerPreview } from '../registry';
import { asphaltSet, concreteSet, surfaceMaterial } from '../../world/materials';

export function studioGround(group: THREE.Group): void {
  const asphalt = surfaceMaterial(asphaltSet(), { normalScale: 0.9 });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), asphalt);
  road.rotation.x = -Math.PI / 2;
  const uv = road.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 120, uv.getY(i) * 120);
  road.receiveShadow = true;
  group.add(road);
  const walk = new THREE.Mesh(new THREE.BoxGeometry(120, 0.15, 4), surfaceMaterial(concreteSet(), { color: 0xc4c1ba }));
  walk.position.set(0, 0.075, -9);
  walk.receiveShadow = true;
  group.add(walk);
}

registerPreview('empty', ({ group }) => studioGround(group));

registerPreview('sky', ({ group }) => studioGround(group));
