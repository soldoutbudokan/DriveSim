/**
 * Previews for everything beyond the play area.
 *   ?preview=lake      shore-level view of Lake Ontario and the Islands
 *   ?preview=skyline   street-level view toward the CN Tower / Financial District
 *   ?preview=cntower   close view of the main pod
 *   ?preview=farcity   landmarks + backdrop + 401 dressing, camera from the URL
 *
 * They run under the game's real sky, atmospheric fog (scene.fog read as
 * haze scale height / visibility) and 6 km camera far plane. `&far=12000`
 * overrides the far plane to inspect what lies beyond it. A stand-in for the
 * play area's grass plane (same size / height as vegetation.ts) is added so
 * z-fighting against it shows up here too.
 */

import * as THREE from 'three';
import type { Engine } from '../../core/engine';
import { mulberry32 } from '../../core/math';
import { buildBackdrop } from '../../world/backdrop';
import { buildLandmarks } from '../../world/landmarks';
import { PLAY } from '../../world/far/geo';
import { registerPreview } from '../registry';

function farSetup(engine: Engine, group: THREE.Group): void {
  const q = new URLSearchParams(location.search);
  if (q.has('far')) {
    const cam = engine.camera.camera;
    const far = Number(q.get('far'));
    // the preview harness re-applies the camera each frame; keep the far plane
    const orig = engine.camera.update.bind(engine.camera);
    engine.camera.update = (...args: Parameters<typeof orig>): void => {
      orig(...args);
      cam.far = far;
      cam.updateProjectionMatrix();
    };
  }
  // stand-in for vegetation.ts' grass plane (2600 x 2300 centred at (0, -60), y = -0.05)
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2300), new THREE.MeshStandardMaterial({ color: 0x5a7a3a, roughness: 0.95 }));
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(0, -0.05, -60);
  grass.receiveShadow = true;
  group.add(grass);
}

/** Night factor follows the sky (setNight is normally called by the world every frame). */
function nightHook(engine: Engine, onTick: (fn: (dt: number, t: number) => void) => void, set: (f: number) => void): void {
  onTick(() => set(engine.sky.nightFactor));
  set(engine.sky.nightFactor);
}

function buildAll(group: THREE.Group, engine: Engine, onTick: (fn: (dt: number, t: number) => void) => void, withBackdrop: boolean): void {
  farSetup(engine, group);
  const lm = buildLandmarks(group, mulberry32(416));
  const bd = withBackdrop ? buildBackdrop(group, mulberry32(417), PLAY) : null;
  nightHook(engine, onTick, (f) => {
    lm.setNight(f);
    bd?.setNight(f);
  });
}

registerPreview('lake', ({ group, engine, onTick }) => buildAll(group, engine, onTick, false));
registerPreview('skyline', ({ group, engine, onTick }) => buildAll(group, engine, onTick, true));
registerPreview('cntower', ({ group, engine, onTick }) => buildAll(group, engine, onTick, false));
registerPreview('farcity', ({ group, engine, onTick }) => buildAll(group, engine, onTick, true));
