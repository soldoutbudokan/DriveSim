/**
 * Vegetation previews:
 *  trees         — one of each species in a row on a lawn
 *  tree1         — a single tree (&species=norwayMaple&h=14&seed=1&autumn=0.3)
 *  street-trees  — downtown sidewalk with pit trees + a residential street under big maples
 *  tree-closeup  — a honey locust and a Norway maple with low crowns for 2 m crown-edge views
 *  leaf-atlas    — the leaf-spray atlas on cards under the sun
 *  hedges        — cedar hedges, shrubs and lawn
 */

import * as THREE from 'three';
import { registerPreview } from '../registry';
import { studioGround } from './ground';
import { CollisionWorld } from '../../physics/collision';
import { mulberry32 } from '../../core/math';
import { buildGround, buildHedges, buildTrees, type TreeSpot } from '../../world/vegetation';
import { SPECIES_IDS, type SpeciesId, type TreeContext } from '../../world/veg/species';
import { asphaltSet, concreteSet, surfaceMaterial } from '../../world/materials';
import { leafAtlas, cellUV, atlasCanvas } from '../../world/veg/leafAtlas';
import { speciesMaterials } from '../../world/veg/foliage';
import { LOD_KEEP } from '../../world/veg/treeMesh';

const q = new URLSearchParams(location.search);

function lawn(group: THREE.Group): void {
  buildGround(group);
}

function road(group: THREE.Group, x0: number, x1: number, z: number, w: number): void {
  const asphalt = surfaceMaterial(asphaltSet(), { normalScale: 0.9 });
  const L = x1 - x0;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(L, w), asphalt);
  m.rotation.x = -Math.PI / 2;
  m.position.set((x0 + x1) / 2, 0.01, z);
  const uv = m.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * L, uv.getY(i) * w);
  m.receiveShadow = true;
  group.add(m);
}

function walk(group: THREE.Group, x0: number, x1: number, z: number, w: number): void {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.15, w), surfaceMaterial(concreteSet(), { color: 0xc4c1ba }));
  m.position.set((x0 + x1) / 2, 0.075, z);
  const uv = m.geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0), uv.getY(i) * w);
  m.receiveShadow = true;
  group.add(m);
}

registerPreview('trees', async ({ group }) => {
  lawn(group);
  const spots: TreeSpot[] = [];
  const heights: Record<SpeciesId, number> = { honeyLocust: 10, norwayMaple: 14, crimsonKing: 11, silverMaple: 21, linden: 12, freemanMaple: 11, ginkgo: 9, redOak: 17, blueSpruce: 10 };
  let x = -70;
  for (const id of SPECIES_IDS) {
    spots.push({ x, z: 0, kind: id, height: heights[id], context: 'park' });
    x += id === 'silverMaple' || id === 'redOak' ? 21 : 16;
  }
  await buildTrees(spots, group, new CollisionWorld(), mulberry32(Number(q.get('seed') ?? 3))).ready;
});

registerPreview('tree1', async ({ group }) => {
  lawn(group);
  const id = (q.get('species') ?? 'norwayMaple') as SpeciesId;
  const h = Number(q.get('h') ?? 14);
  const ctx = (q.get('ctx') ?? 'park') as TreeContext;
  const n = Number(q.get('n') ?? 1);
  const spots: TreeSpot[] = [];
  const aut = q.get('aut');
  for (let i = 0; i < n; i++) spots.push({ x: (i - (n - 1) / 2) * h * 0.9, z: 0, kind: id, height: h, context: ctx, autumn: aut === null ? undefined : Number(aut) });
  await buildTrees(spots, group, new CollisionWorld(), mulberry32(Number(q.get('seed') ?? 1))).ready;
});

registerPreview('street-trees', async ({ group }) => {
  lawn(group);
  // downtown block (z < 0): 14 m road, 3.4 m sidewalks, pit trees in the furnishing zone
  road(group, -120, 120, -20, 14);
  walk(group, -120, 120, -28.7, 3.4);
  walk(group, -120, 120, -11.3, 3.4);
  const spots: TreeSpot[] = [];
  const rng = mulberry32(5);
  for (let i = 0; i < 6; i++) spots.push({ x: -40 + i * 8.5 + (rng() - 0.5) * 2, z: -12.4, context: 'downtown' });
  for (let i = 0; i < 6; i++) spots.push({ x: -36 + i * 9 + (rng() - 0.5) * 2, z: -27.6, context: 'downtown' });
  // residential street (z > 0): 8.5 m road, grass boulevards with big trees
  road(group, -120, 120, 20, 8.5);
  walk(group, -120, 120, 27.2, 1.8);
  walk(group, -120, 120, 12.8, 1.8);
  for (let i = 0; i < 9; i++) {
    for (const z of [15.1, 24.9]) {
      if (rng() < 0.12) continue;
      spots.push({ x: -60 + i * 12 + (rng() - 0.5) * 4, z, context: 'residential' });
    }
  }
  await buildTrees(spots, group, new CollisionWorld(), mulberry32(Number(q.get('seed') ?? 11))).ready;
});

registerPreview('tree-closeup', async ({ group }) => {
  studioGround(group);
  lawn(group);
  await buildTrees(
    [
      { x: -4, z: 0, kind: 'honeyLocust', height: 7, context: 'downtown' },
      { x: 6, z: 0, kind: 'norwayMaple', height: 8, context: 'residential' },
    ],
    group,
    new CollisionWorld(),
    mulberry32(Number(q.get('seed') ?? 2)),
  ).ready;
});

registerPreview('leaf-atlas', ({ group }) => {
  studioGround(group);
  leafAtlas();
  (window as unknown as { __vegAtlas: HTMLCanvasElement | null }).__vegAtlas = atlasCanvas;
  const cellSpecies: SpeciesId[] = ['norwayMaple', 'crimsonKing', 'honeyLocust', 'honeyLocust', 'silverMaple', 'silverMaple', 'linden', 'linden', 'freemanMaple', 'freemanMaple', 'ginkgo', 'redOak', 'blueSpruce', 'blueSpruce', 'blueSpruce', 'norwayMaple'];
  for (let cell = 0; cell < 16; cell++) {
    const mat = speciesMaterials(cellSpecies[cell], LOD_KEEP).leaves[0];
    const [u0, v0, u1, v1] = cellUV(cell);
    const g = new THREE.PlaneGeometry(1, 1);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    // plane uv (0,1) top-left; card v0 = attach edge at the top
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + (1 - uv.getY(i)) * (v1 - v0));
    const n = uv.count;
    g.setAttribute('aWind', new THREE.Uint8BufferAttribute(new Uint8Array(n * 4), 4, true));
    const leaf = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) leaf.set([0, 0, 128, 230], i * 4);
    g.setAttribute('aLeaf', new THREE.Uint8BufferAttribute(leaf, 4, true));
    g.setAttribute('aCenter', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    const m = new THREE.Mesh(g, mat);
    m.position.set(((cell % 4) - 1.5) * 1.05, 2.6 - Math.floor(cell / 4) * 1.05, 0);
    group.add(m);
  }
});

registerPreview('hedges', async ({ group }) => {
  lawn(group);
  walk(group, -30, 30, 4, 1.8);
  buildHedges(
    [
      { x: -6, z: 2.4, heading: 0, length: 6, height: 1.5 },
      { x: 4, z: 2.4, heading: 0, length: 4, height: 1.0 },
      { x: 12, z: 0, heading: Math.PI / 2, length: 5, height: 1.9 },
    ],
    [
      { x: -2, z: -1, s: 0.8 },
      { x: 0, z: -2, s: 1.1 },
      { x: 9, z: -1, s: 0.7 },
      { x: 2, z: -0.5, s: 0.5 },
      { x: -9, z: -1.5, s: 0.9 },
      { x: 6.5, z: -2.5, s: 0.6 },
    ],
    group,
  );
  await buildTrees([{ x: 2, z: -6, kind: 'blueSpruce', height: 9, context: 'residential' }], group, new CollisionWorld(), mulberry32(4)).ready;
});
