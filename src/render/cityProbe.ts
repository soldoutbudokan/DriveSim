/**
 * City reflection probe: the scene environment map, captured from just
 * above the player instead of being sky-only, so windows reflect the
 * buildings across the street, car paint reflects the street wall, and wet
 * asphalt reflects facades and lit signs.
 *
 * The cube is rendered one face per frame (amortised over six frames) and
 * then prefiltered with PMREM into one of two alternating targets, so the
 * environment the materials sample never changes mid-capture. The sky is
 * drawn with the dome's environment material (no sun disc: the sun is
 * already a light). A new capture starts when the player has moved far
 * enough, the sun has moved, or on demand.
 */

import * as THREE from 'three';

export class CityProbe {
  private cubeRT: THREE.WebGLCubeRenderTarget;
  private cam: THREE.CubeCamera;
  private pmrem: THREE.PMREMGenerator;
  private targets: [THREE.WebGLRenderTarget | null, THREE.WebGLRenderTarget | null] = [null, null];
  private which = 0;
  /** Face being rendered (0..5), 6 = prefilter pending, -1 = idle. */
  private face = -1;
  private readonly at = new THREE.Vector3();
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private lastSunY = -2;
  private age = 1e9;
  texture: THREE.Texture | null = null;
  /** Metres the player must move before a new capture. */
  moveThreshold = 22;
  height = 3.2;

  constructor(renderer: THREE.WebGLRenderer, size = 128) {
    this.cubeRT = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cam = new THREE.CubeCamera(0.5, 3000, this.cubeRT);
    this.cam.name = 'cityProbe';
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** Kick off a capture now (e.g. after a teleport). */
  invalidate(): void {
    this.age = 1e9;
    this.last.set(1e9, 0, 0);
  }

  /**
   * Advance the capture. `swapSky` toggles the sky dome between its normal
   * and environment materials around each face render; `hide` lists objects
   * (the player car) to leave out of the reflection.
   */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, dt: number, x: number, y: number, z: number, sunY: number, swapSky: (env: boolean) => void, hide: THREE.Object3D[]): THREE.Texture | null {
    this.age += dt;
    if (this.face < 0) {
      const moved = Math.hypot(x - this.last.x, z - this.last.z) > this.moveThreshold;
      const sun = Math.abs(sunY - this.lastSunY) > 0.01;
      if ((moved && this.age > 0.8) || sun || this.age > 30) {
        this.at.set(x, y + this.height, z);
        this.last.set(x, 0, z);
        this.lastSunY = sunY;
        this.age = 0;
        this.face = 0;
        // first capture: render every face at once so there is something to show
        if (!this.texture) {
          for (let f = 0; f < 6; f++) this.renderFace(renderer, scene, f, swapSky, hide);
          this.face = 6;
        }
      }
    }
    if (this.face >= 0 && this.face < 6) {
      this.renderFace(renderer, scene, this.face, swapSky, hide);
      this.face++;
    } else if (this.face === 6) {
      const next = 1 - this.which;
      const rt = this.pmrem.fromCubemap(this.cubeRT.texture, this.targets[next] ?? undefined);
      this.targets[next] = rt;
      this.which = next;
      this.texture = rt.texture;
      this.face = -1;
    }
    return this.texture;
  }

  private renderFace(renderer: THREE.WebGLRenderer, scene: THREE.Scene, face: number, swapSky: (env: boolean) => void, hide: THREE.Object3D[]): void {
    const cam = this.cam;
    if (cam.coordinateSystem !== renderer.coordinateSystem) {
      cam.coordinateSystem = renderer.coordinateSystem;
      cam.updateCoordinateSystem();
    }
    cam.position.copy(this.at);
    cam.updateMatrixWorld(true);
    const faceCam = cam.children[face] as THREE.PerspectiveCamera;
    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevAuto = scene.matrixWorldAutoUpdate;
    const vis = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    swapSky(true);
    renderer.xr.enabled = false;
    // reuse this frame's shadow maps instead of re-rendering them per face
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    renderer.setRenderTarget(this.cubeRT, face);
    renderer.render(scene, faceCam);
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevShadow;
    renderer.xr.enabled = prevXr;
    scene.matrixWorldAutoUpdate = prevAuto;
    swapSky(false);
    hide.forEach((o, i) => (o.visible = vis[i]));
  }

  dispose(): void {
    this.cubeRT.dispose();
    for (const t of this.targets) t?.dispose();
    this.pmrem.dispose();
  }
}
