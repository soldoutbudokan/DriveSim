/**
 * Asset preview harness (development only). Open the app with
 * `?preview=<name>` to build a small studio scene — flat asphalt + sidewalk
 * ground under the game's real sky, sun, shadows, environment and post
 * stack — and drop one registered asset set into it. Camera is set from the
 * URL: `&cam=px,py,pz,lx,ly,lz&fov=50&hour=14.5&weather=clear`.
 *
 * Preview builders live in src/debug/previews/*.ts and register themselves
 * with `registerPreview(name, build)`; they are discovered with
 * import.meta.glob so separate modules never edit a shared list.
 */

import * as THREE from 'three';
import { Engine, type WorldBase } from '../core/engine';
import { CollisionWorld } from '../physics/collision';
import type { GroundSample, VehiclePose } from '../vehicle/vehicle';
import type { WeatherKind } from '../core/types';

import { registry } from './registry';
export { registerPreview } from './registry';

class PreviewWorld implements WorldBase {
  readonly group = new THREE.Group();
  readonly collision = new CollisionWorld();
  ticks: Array<(dt: number, t: number) => void> = [];
  ground(): GroundSample {
    return { height: 0, mu: 1, offRoad: false, dragExtra: 0 };
  }
  speedLimitAt(): number {
    return 50;
  }
  locationAt(): { street: string; area: string } {
    return { street: 'Preview', area: '' };
  }
  spawn(): VehiclePose {
    return { x: 0, z: -400, heading: 0 };
  }
  update(dt: number, t: number): void {
    for (const f of this.ticks) f(dt, t);
  }
}

// eager-load every preview module so they register
import.meta.glob('./previews/*.ts', { eager: true });

export async function runPreview(appEl: HTMLElement, uiEl: HTMLElement, name: string): Promise<void> {
  const q = new URLSearchParams(location.search);
  const tier = (q.get('tier') as 'low' | 'medium' | 'high' | 'ultra') || 'high';
  const engine = new Engine(appEl, uiEl, tier);
  engine.autoQuality.enabled = false;
  const world = new PreviewWorld();
  engine.setWorld(world);
  engine.buildPlayer(0x2f6fce);
  engine.hud.setVisible(false);
  if (q.get('weather')) engine.weather.set(q.get('weather') as WeatherKind);
  engine.sky.cycleSpeed = 0;
  engine.sky.hour = q.has('hour') ? Number(q.get('hour')) : 14.5;
  if (!q.has('car')) engine.playerVisual.root.visible = false;

  const build = registry.get(name);
  if (!build) {
    uiEl.innerHTML = `<div style="color:#fff;font:16px system-ui;padding:20px">Unknown preview "${name}". Available: ${[...registry.keys()].join(', ')}</div>`;
  } else {
    try {
      await build({ group: world.group, engine, onTick: (fn) => world.ticks.push(fn) });
    } catch (err) {
      console.error('preview build failed', err);
    }
  }

  const cam = (q.get('cam') ?? '12,2.2,12,0,1,0').split(',').map(Number);
  const fov = Number(q.get('fov') ?? 45);
  engine.camera.update = function (): void {
    const c = this.camera;
    c.position.set(cam[0], cam[1], cam[2]);
    c.lookAt(cam[3], cam[4], cam[5]);
    c.fov = fov;
    c.updateProjectionMatrix();
  };
  engine.start();
  engine.spawnAt({ x: 0, z: -400, heading: 0 });
  (window as unknown as { __preview: { engine: Engine; world: PreviewWorld; names: string[] } }).__preview = { engine, world, names: [...registry.keys()] };
}
