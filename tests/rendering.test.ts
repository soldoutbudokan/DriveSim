import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Engine } from '../src/core/engine';
import { SunShadows } from '../src/render/sunShadows';
import type { PostStack } from '../src/render/postStack';
import { SkyDome } from '../src/weather/skyDome';
import { SkySystem } from '../src/weather/sky';

afterEach(() => vi.unstubAllGlobals());

describe('graphics resource lifecycle', () => {
  it('sizes the HDR post targets with DPR and frees them when switching to low', () => {
    vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080 });
    vi.stubGlobal('devicePixelRatio', 2);
    let ratio = 1;
    const renderer = {
      setPixelRatio: (value: number) => { ratio = value; },
      getPixelRatio: () => ratio,
      getSize: (size: THREE.Vector2) => size.set(window.innerWidth, window.innerHeight),
      setSize: vi.fn(),
      shadowMap: { enabled: true },
    };
    const engine = Object.assign(Object.create(Engine.prototype), {
      renderer, sun: new THREE.DirectionalLight(), weather: {}, scene: new THREE.Scene(),
      shadows: new SunShadows(new THREE.DirectionalLight(), new THREE.DirectionalLight()),
      camera: { camera: new THREE.PerspectiveCamera() }, post: null,
    }) as Engine;
    const internal = engine as unknown as { post: PostStack | null; onResize(): void };
    engine.setQuality('high');
    const post = internal.post!;
    expect(post.sceneRT.width).toBeCloseTo(1920 * ratio, 0);
    expect(post.sceneRT.height).toBeCloseTo(1080 * ratio, 0);
    expect(post.sceneRT.samples).toBe(4);
    vi.stubGlobal('window', { innerWidth: 3840, innerHeight: 2160 });
    internal.onResize();
    expect(post.sceneRT.width).toBeCloseTo(3840 * ratio, 0);
    expect(post.sceneRT.height).toBeCloseTo(2160 * ratio, 0);
    const disposed = vi.fn();
    post.sceneRT.addEventListener('dispose', disposed);
    engine.setQuality('low');
    expect(internal.post).toBeNull();
    expect(disposed).toHaveBeenCalledOnce();
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(ratio).toBeCloseTo(1 / 3);
    engine.setQuality('high');
    expect(internal.post).not.toBe(post);
    engine.setQuality('low');
  });

  it('releases the old environment render target and reuses the generator', () => {
    const dome = new SkyDome();
    const oldTarget = new THREE.WebGLRenderTarget(16, 16);
    const nextTarget = new THREE.WebGLRenderTarget(16, 16);
    const disposed = vi.fn();
    oldTarget.addEventListener('dispose', disposed);
    const fromScene = vi.fn().mockReturnValue(nextTarget);
    Object.assign(dome, { envTarget: oldTarget, pmrem: { fromScene }, lut: { update: vi.fn() }, clouds: { ensure: vi.fn() }, cloudNoise: { ensure: vi.fn() } });
    const renderer = {} as THREE.WebGLRenderer;
    const sky = new SkySystem();
    expect(dome.refreshEnvironment(renderer, sky, true)).toBe(nextTarget.texture);
    expect(disposed).toHaveBeenCalledOnce();
    expect(dome.refreshEnvironment(renderer, sky)).toBe(nextTarget.texture);
    expect(fromScene).toHaveBeenCalledOnce();
    nextTarget.dispose();
  });
});

describe('shadow map toggling', () => {
  it('recompiles scene materials only when shadow maps turn on or off', () => {
    vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720 });
    vi.stubGlobal('devicePixelRatio', 1);
    const renderer = { setPixelRatio() {}, getPixelRatio: () => 1, shadowMap: { enabled: true } };
    const scene = new THREE.Scene();
    const mat = new THREE.MeshStandardMaterial();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
    const engine = Object.assign(Object.create(Engine.prototype), {
      renderer, sun: new THREE.DirectionalLight(), weather: {}, scene,
      shadows: new SunShadows(new THREE.DirectionalLight(), new THREE.DirectionalLight()),
      camera: { camera: new THREE.PerspectiveCamera() }, post: null,
    }) as Engine;
    const v0 = mat.version;
    engine.setQuality('medium'); // shadows stay on
    expect(mat.version).toBe(v0);
    engine.setQuality('low'); // off: old programs would keep sampling a disposed map
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(mat.version).toBe(v0 + 1);
    engine.setQuality('low');
    expect(mat.version).toBe(v0 + 1);
    engine.setQuality('medium'); // back on: programs need USE_SHADOWMAP again
    expect(mat.version).toBe(v0 + 2);
  });
});
