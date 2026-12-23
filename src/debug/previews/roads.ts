/**
 * Road surface previews: the real network's pavement, track allowance,
 * sidewalks, curbs, markings and iron covers, without buildings, props or
 * traffic — so the surfaces can be judged in isolation under the game's sky.
 * Point the camera with ?cam= (e.g. Queen & Spadina: cam=-322,20,78,-300,0,100).
 *
 *  - 'roads'      dry, as in the default October afternoon
 *  - 'roads-wet'  setWetness(1): darker, glossier pavement and puddles
 *  - 'roads-snow' setSnow(1): salt crust, gutter slush, snow on the walks
 */
import * as THREE from 'three';
import { registerPreview } from '../registry';
import { buildMapDefs } from '../../world/map';
import { RoadNetwork } from '../../world/network';
import { buildRoadGeometry } from '../../world/geometry';

function roads(group: THREE.Group, wet: number, snow: number): void {
  const defs = buildMapDefs();
  const net = new RoadNetwork(defs.nodes, defs.edges);
  // ground plane under the road group so gaps / missing pieces show up as bright red
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x7a2a22, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  group.add(ground);
  const g = buildRoadGeometry(net);
  g.setWetness?.(wet);
  g.setSnow?.(snow);
  group.add(g);
}

registerPreview('roads', ({ group }) => roads(group, 0, 0));
registerPreview('roads-wet', ({ group }) => roads(group, 1, 0));
registerPreview('roads-snow', ({ group }) => roads(group, 0, 1));
