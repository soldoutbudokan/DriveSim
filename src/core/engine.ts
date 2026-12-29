/**
 * Engine: owns the renderer, scene, player vehicle, cameras, audio, HUD and
 * the fixed-step game loop. Game modes (free roam / lessons / examiner /
 * replay) orchestrate on top of this via hooks.
 */

import { sceneClock } from './clock';
import * as THREE from 'three';
import { Emitter } from './events';
import type { GameEvents, CameraMode } from './types';
import { clamp, clamp01, damp, headingForward, type V2 } from './math';
import { AutoQuality, TIERS, renderPixelRatio, type Tier } from './quality';
import { cityUniforms } from '../world/city/cityMaterial';
import { Cockpit, DRIVER_EYE } from '../vehicle/cockpit';
import { TreeField } from '../world/veg/field';
import { WetMirror } from '../render/wetMirror';
import { setLodBias, updateLod } from '../render/lodDraw';
import { fogUniforms } from '../render/atmoFog';
import { SHADOW_LAYER, SunShadows } from '../render/sunShadows';
import { PostStack, type ToneMap } from '../render/postStack';
import { CityProbe } from '../render/cityProbe';
import { SkySystem, SUN_E } from '../weather/sky';
import { ENV_SIZE, SkyDome } from '../weather/skyDome';
import { WeatherSystem } from '../weather/weather';
import { Input } from '../controls/input';
import { Vehicle, type GroundSample, type VehiclePose } from '../vehicle/vehicle';
import { buildCar, CarVisual, castAsOne } from '../vehicle/carFactory';
import { laneAlignSteer } from '../vehicle/assist';
import { CameraRig } from '../camera/rig';
import { AudioManager } from '../audio/audio';
import { Hud } from '../ui/hud';
import { Minimap, type MinimapMarker } from '../ui/minimap';
import type { RoadNetwork } from '../world/network';
import type { TrafficManager } from '../traffic/manager';
import type { CollisionWorld } from '../physics/collision';
import { carOBB, obbVsCircle, obbVsObb } from '../physics/collision';

export interface WorldBase {
  readonly group: THREE.Object3D;
  readonly collision: CollisionWorld;
  /** Base surface sample (mu BEFORE weather scaling). */
  ground(x: number, z: number): GroundSample;
  speedLimitAt(x: number, z: number): number;
  locationAt(x: number, z: number): { street: string; area: string };
  /** Travel lane under a point, matched to a heading (for the steering assist). */
  laneAt?(x: number, z: number, heading: number): { heading: number; lateral: number } | null;
  spawn(): VehiclePose;
  update(dt: number, simTime: number, playerPos: V2): void;
  /** Called when the player hits a knockable prop (cones). */
  onPropHit?(ref: unknown): void;
  /** Night factor 0..1 for emissives (streetlights, windows). */
  setNight?(f: number): void;
  /** Viewer position, for level-of-detail selection. */
  viewFrom?(x: number, z: number): void;
  /** Whether scene.environment is the street-level reflection probe (else sky only). */
  setCityProbe?(active: boolean): void;
  /** Rain sheen 0..1 on the road surfaces. */
  setWetness?(f: number): void;
  /** Snow cover 0..1. */
  setSnow?(f: number): void;
}

export type SignalSide = 'off' | 'left' | 'right';

export interface EngineHooks {
  /** Called every frame after physics, before render. */
  tick?: (dt: number) => void;
  /** Whether driving input should reach the car. */
  inputEnabled?: () => boolean;
  /** Return true to take over pause handling (GameApp menus). */
  onPauseRequest?: () => boolean;
}

const BLINK_PERIOD = 0.8;

export class Engine {
  readonly events = new Emitter<GameEvents>();
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly input = new Input();
  readonly audio = new AudioManager();
  readonly vehicle = new Vehicle();
  readonly camera: CameraRig;
  readonly hud: Hud;

  world!: WorldBase;
  playerVisual!: CarVisual;
  headlightL!: THREE.SpotLight;
  headlightR!: THREE.SpotLight;
  /**
   * Follows the car but is not part of it: views that hide the car would
   * otherwise change the light count, and with it every lit program.
   */
  private readonly headlightRig = new THREE.Group();
  minimap: Minimap | null = null;
  traffic: TrafficManager | null = null;
  /** Overlays drawn on the minimap (examiner route, lesson markers). */
  routeOverlay: { x: number; z: number }[] | null = null;
  mapMarkers: MinimapMarker[] = [];

  readonly sun: THREE.DirectionalLight;
  /** Mid and far shadow cascades: same sun, their own shadow maps (see SunShadows). */
  private readonly sunOuter: THREE.DirectionalLight[];
  readonly shadows: SunShadows;
  readonly hemi: THREE.HemisphereLight;
  readonly moon: THREE.DirectionalLight;
  readonly sky = new SkySystem();
  readonly skyDome = new SkyDome();
  readonly weather: WeatherSystem;
  readonly autoQuality = new AutoQuality();
  tier: Tier = 'medium';
  /** Auto-headlights at night (toggleable in settings). */
  autoHeadlights = true;
  /** Contextual key hints for the current drive (null = none, e.g. replay). */
  hints: { coaching: boolean; since: number } | null = null;
  /** Player setting: contextual key hints on/off. */
  showHints = true;
  /** Steering assist: straightens the car along its lane when the driver lets go. */
  steerAssist = true;
  private assistSteer = 0;
  private prevNight = 0;
  /** HDR post stack (AO, bloom, grade); every tier uses it, with fewer effects lower down. */
  post: PostStack | null = null;
  /** Street-level reflection capture for scene.environment (medium/high tiers). */
  probe: CityProbe | null = null;
  private probeSize = 0;
  private probeWasOn: boolean | null = null;
  /** Scene exposure (both the post grade and the direct path). */
  exposure = 1.0;
  toneMap: ToneMap = 'film';

  simTime = 0;
  paused = false;
  /** When false (replay), physics/traffic/world are suspended; render continues. */
  simulate = true;
  signal: SignalSide = 'off';
  headlights = false;
  hazards = false;
  wipers = false;
  /** Effective grip multiplier from weather (set by weather system). */
  weatherMu = 1;
  weatherDrag = 0;

  hooks: EngineHooks = {};

  /** Time of last mirror / shoulder observation (for HUD + coaching). */
  lastMirrorCheck = -99;
  lastShoulderLeft = -99;
  lastShoulderRight = -99;
  /** HUD scan meter baseline: a fresh drive starts with a full meter. */
  private scanSince = 0;

  private signalYawAcc = 0;
  private signalOnSince = -99;
  private safePose: VehiclePose | null = null;
  private safePoseTimer = 0;
  private mirrorViewT = 0;
  private cockpit!: Cockpit;
  private cockpitOn = false;
  private bodyHidden = false;
  private readonly wetMirror = new WetMirror();
  private readonly eye = new THREE.Vector3();
  private rearCam: THREE.PerspectiveCamera;
  private clockPrev = 0;
  private raf = 0;
  private running = false;
  private hudElapsed = 0;
  /** Per-frame fps sampling for the auto quality tier. */
  fpsSmooth = 60;
  /** Resolution share chosen by automatic quality (1 = the tier's full resolution). */
  renderScale = 1;
  private collisionCooldown = 0;

  constructor(appEl: HTMLElement, uiEl: HTMLElement, initialTier: Tier = 'medium') {
    this.tier = initialTier;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(renderPixelRatio(initialTier, window.innerWidth, window.innerHeight, devicePixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    appEl.appendChild(this.renderer.domElement);

    this.camera = new CameraRig(window.innerWidth / window.innerHeight);
    this.rearCam = new THREE.PerspectiveCamera(58, 2.6, 0.3, 600);
    this.hud = new Hud(uiEl);

    // lighting (the sky/weather system drives these per-frame)
    this.hemi = new THREE.HemisphereLight(0xbfd6ff, 0x46557093, 0.75);
    // the three sun lights must be the only shadow-casting directional lights
    // and come first in the scene (the cascade blend keys on light index)
    this.sun = new THREE.DirectionalLight(0xffeedd, 2.6);
    this.sunOuter = [new THREE.DirectionalLight(0xffeedd, 2.6), new THREE.DirectionalLight(0xffeedd, 2.6)];
    this.shadows = new SunShadows([this.sun, ...this.sunOuter]);
    this.moon = new THREE.DirectionalLight(0x8899ff, 0);
    this.moon.castShadow = false;
    this.scene.add(this.sun, this.sun.target);
    for (const l of this.sunOuter) this.scene.add(l, l.target);
    this.scene.add(this.hemi, this.moon, this.moon.target);
    // THREE.Fog read as (haze scale height, visibility) by the atmospheric fog chunk
    this.scene.fog = new THREE.Fog(0xbfd2e8, 900, 22000);
    this.scene.background = null;
    this.scene.add(this.skyDome.mesh);

    // image-based lighting comes from the sky dome itself: car paint, glass
    // and wet asphalt reflect the actual sky for the current hour/weather
    this.sky.update(0, this.scene, this.sun, this.moon, this.hemi, 0, 0);
    this.skyDome.update(0, 0, 0, 0, this.sky, this.sky.sunPos, this.sky.moonPos, this.sky.palette.fog, this.renderer);
    this.scene.environment = this.skyDome.refreshEnvironment(this.renderer, this.sky, true);
    this.scene.environmentIntensity = 0.82;
    this.syncAtmosphere();

    this.weather = new WeatherSystem(this.scene);
    TreeField.viewer = this.camera.camera;
    this.setQuality(initialTier);

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      cancelAnimationFrame(this.raf);
      this.input.reset();
      this.autoQuality.reset();
      this.fpsSmooth = 60;
      this.clockPrev = 0;
      if (this.running && !document.hidden) this.raf = requestAnimationFrame(this.frame);
    });
    this.camera.enableStreetPan(this.renderer.domElement);
    this.input.onFirstGesture(() => this.audio.init());
  }

  /** Push the sky's sun and haze colours to the far cascade and the shared fog uniforms. */
  syncAtmosphere(): void {
    this.sunOuter.forEach((l, i) => {
      const on = i + 1 < this.shadows.count;
      l.color.copy(this.sun.color);
      l.intensity = on ? this.sun.intensity : 0;
      l.castShadow = on;
    });
    const d = this.sky.sunDir;
    const f = fogUniforms;
    f.uFogSunDir.value[0] = d.x;
    f.uFogSunDir.value[1] = d.y;
    f.uFogSunDir.value[2] = d.z;
    this.sky.fogSun.toArray(f.uFogColSun.value);
    this.sky.fogSide.toArray(f.uFogColSide.value);
    this.sky.fogAway.toArray(f.uFogColAway.value);
    f.uFogParams.value[0] = 0.35 * (1 - this.sky.overcast);
    f.uFogParams.value[1] = 8;
    // building interiors and sunlit blinds follow the daylight
    const cu = cityUniforms;
    cu.uCitySun.value.copy(d);
    const sunI = this.sun.intensity / SUN_E;
    cu.uCitySunI.value = sunI;
    const day = Math.max(0, 1 - this.sky.nightFactor);
    cu.uInteriorDay.value = 0.075 * (0.25 + 0.75 * day) * (0.35 + 0.65 * Math.min(1, sunI + 0.3));
  }

  setQuality(tier: Tier): void {
    this.tier = tier;
    const cfg = TIERS[tier];
    this.renderer.setPixelRatio(renderPixelRatio(tier, window.innerWidth, window.innerHeight, devicePixelRatio, this.renderScale));
    setLodBias(cfg.lod);
    const shadowsOn = cfg.shadowMap > 0;
    const shadowsToggled = this.renderer.shadowMap.enabled !== shadowsOn;
    this.renderer.shadowMap.enabled = shadowsOn;
    this.shadows.configure(shadowsOn, Math.max(512, cfg.shadowMap), cfg.shadowFar);
    if (shadowsToggled) {
      // three.js bakes USE_SHADOWMAP into each lit program when it compiles
      // and does not recompile when shadowMap.enabled changes, so without
      // this the old programs keep sampling a shadow map that no longer
      // exists (GL_INVALID_OPERATION on every draw) or never learn about a
      // new one.
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (!m) return;
        for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
      });
    }
    this.weather.particleScale = cfg.particleScale;
    const opts = { ao: cfg.ao, bloom: cfg.bloom, samples: cfg.samples };
    if (!this.post) this.post = new PostStack(this.scene, this.camera.camera, opts);
    else this.post.configure(opts);
    // the probe itself is created lazily by the frame loop
    this.probeSize = tier === 'low' ? 0 : ENV_SIZE;
    if (this.probeSize === 0 && this.probe) {
      this.probe.dispose();
      this.probe = null;
    }
    this.resizePost();
  }

  private resizePost(): void {
    const pr = this.renderer.getPixelRatio();
    this.post?.setSize(window.innerWidth * pr, window.innerHeight * pr);
  }

  setWorld(world: WorldBase): void {
    if (this.world) this.scene.remove(this.world.group);
    this.world = world;
    this.scene.add(world.group);
  }

  attachMinimap(net: RoadNetwork): void {
    this.minimap = new Minimap(net, this.hud.minimapCanvas);
  }

  attachTraffic(tm: TrafficManager): void {
    if (this.traffic) this.scene.remove(this.traffic.group);
    this.traffic = tm;
    this.scene.add(tm.group);
  }

  buildPlayer(color = 0x1d3f73): void {
    if (this.playerVisual) this.scene.remove(this.playerVisual.root);
    const built = buildCar('sedan', color);
    this.playerVisual = new CarVisual(built);
    castAsOne(built);
    // real spotlights for night driving
    this.headlightL = new THREE.SpotLight(0xfff3d0, 0, 70, 0.66, 1, 0.9);
    this.headlightR = new THREE.SpotLight(0xfff3d0, 0, 70, 0.66, 1, 0.9);
    this.headlightRig.clear();
    this.scene.add(this.headlightRig);
    for (const [light, side] of [
      [this.headlightL, -0.62] as const,
      [this.headlightR, 0.62] as const,
    ]) {
      light.position.set(side, 0.7, this.vehicle.p.length / 2 - 0.1);
      const target = new THREE.Object3D();
      target.position.set(side * 0.7, 0.2, 30);
      this.headlightRig.add(target);
      light.target = target;
      this.headlightRig.add(light);
    }
    this.cockpit?.dispose();
    this.cockpit = new Cockpit(color);
    built.chassis.add(this.cockpit.group);
    this.cockpitOn = false;
    this.bodyHidden = false;
    this.scene.add(built.root);
  }

  /** Swap between the exterior dressing and the driver's-seat interior. */
  private setCockpitView(on: boolean): void {
    if (on === this.cockpitOn) return;
    this.cockpitOn = on;
    document.getElementById('ui')?.classList.toggle('in-cockpit', on);
    this.cockpit.group.visible = on;
    this.playerVisual.root.traverse((o) => {
      if (o.name === 'cabin-hidden') o.visible = !on;
    });
  }

  /** In the street view the car is only its shadow: the lens sits on its roof. */
  private setBodyHidden(on: boolean): void {
    if (on === this.bodyHidden) return;
    this.bodyHidden = on;
    this.playerVisual.root.traverse((o) => o.layers.set(on || o.userData.shadowOnly ? SHADOW_LAYER : 0));
  }

  /** Weather-aware ground query passed to vehicle physics. */
  groundQuery = (x: number, z: number): GroundSample => {
    const g = this.world.ground(x, z);
    return {
      height: g.height,
      mu: g.mu * this.weatherMu,
      offRoad: g.offRoad,
      dragExtra: g.dragExtra + this.weatherDrag,
    };
  };

  get blinkPhase(): boolean {
    return this.simTime % BLINK_PERIOD < BLINK_PERIOD / 2;
  }

  setSignal(side: SignalSide, auto = false): void {
    if (this.signal === side && side !== 'off') side = 'off';
    this.signal = side;
    this.signalYawAcc = 0;
    if (side !== 'off') this.signalOnSince = this.simTime;
    this.events.emit('signal', { side, auto });
    this.audio.click(side === 'off' ? 700 : 980);
  }

  get signalAgeS(): number {
    return this.signal === 'off' ? 0 : this.simTime - this.signalOnSince;
  }

  respawn(): void {
    if (!this.safePose) this.safePose = this.world.spawn();
    this.vehicle.teleport(this.safePose);
    this.probe?.invalidate();
    this.post?.meter.reset();
    this.signal = 'off';
    this.camera.snap();
    this.hud.toast('Respawned at the last safe spot.', 'info');
  }

  spawnAt(pose: VehiclePose): void {
    this.vehicle.teleport(pose);
    this.probe?.invalidate();
    this.post?.meter.reset();
    this.safePose = { ...pose };
    this.signal = 'off';
    this.scanSince = this.simTime;
    this.camera.snap();
  }

  private handleTaps(): void {
    for (const tap of this.input.drainTaps()) {
      switch (tap) {
        case 'pause':
          if (!this.hooks.onPauseRequest?.()) this.setPaused(!this.paused);
          break;
        case 'help':
          this.hud.showHelp();
          break;
        case 'signalLeft':
          this.setSignal('left');
          break;
        case 'signalRight':
          this.setSignal('right');
          break;
        case 'checkLeft':
          this.camera.doGlance('shoulderLeft');
          this.lastShoulderLeft = this.simTime;
          this.events.emit('check', { kind: 'shoulderLeft', time: this.simTime });
          break;
        case 'checkRight':
          this.camera.doGlance('shoulderRight');
          this.lastShoulderRight = this.simTime;
          this.events.emit('check', { kind: 'shoulderRight', time: this.simTime });
          break;
        case 'mirror':
          this.camera.doGlance('mirror');
          this.mirrorViewT = 1.0;
          this.lastMirrorCheck = this.simTime;
          this.events.emit('check', { kind: 'mirror', time: this.simTime });
          break;
        case 'camera':
          this.camera.cycleMode();
          break;
        case 'cockpit':
          this.camera.toggleCockpit();
          break;
        case 'respawn':
          this.respawn();
          break;
        case 'headlights':
          this.headlights = !this.headlights;
          this.audio.click(this.headlights ? 900 : 600);
          break;
        case 'hazards':
          this.hazards = !this.hazards;
          this.audio.click(880);
          break;
        case 'wipers':
          this.wipers = !this.wipers;
          this.audio.click(820);
          break;
        case 'gearToggle': {
          const next = this.vehicle.toggleReverse();
          if (next) {
            this.audio.click(next === 'R' ? 640 : 900);
            this.events.emit('gear', { gear: next });
          } else {
            this.hud.toast('Stop fully before selecting Reverse.', 'warn');
          }
          break;
        }
        default:
          break;
      }
    }
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.hud.centerMsg('PAUSED', 'P to resume · ? for help', true);
    else this.hud.centerMsg('');
  }

  setCameraMode(m: CameraMode): void {
    this.camera.setMode(m);
  }

  private updateSignals(dt: number): void {
    if (this.signal === 'off') return;
    this.signalYawAcc += this.vehicle.yawRate * dt;
    const steered = Math.abs(this.vehicle.steer) < 0.05;
    if (
      (this.signal === 'left' && this.signalYawAcc > 0.62 && steered) ||
      (this.signal === 'right' && this.signalYawAcc < -0.62 && steered)
    ) {
      this.setSignal('off', true);
    }
  }

  /** Steering assist input, eased so it never snaps the wheel. */
  private laneAssist(dt: number): number {
    const v = this.vehicle;
    const lane = this.steerAssist && !this.input.steerHeld ? this.world.laneAt?.(v.x, v.z, v.heading) ?? null : null;
    this.assistSteer = damp(this.assistSteer, laneAlignSteer(v, lane), 6, dt);
    return this.assistSteer;
  }

  private updateCollisions(dt: number): void {
    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);
    const v = this.vehicle;
    const obb = carOBB(v.x, v.z, v.heading, v.p.length, v.p.width, 'player');
    const contacts = this.world.collision.collide(obb);
    // dynamic obstacles: traffic, transit, cyclists, pedestrians
    if (this.traffic) {
      const dyn = this.traffic.dynamicObstacles(v.x, v.z, 32);
      for (const o of dyn.obbs) {
        const c = obbVsObb(obb, o);
        if (c) {
          contacts.push(c);
          this.traffic.notifyHit(o.ref);
        }
      }
      for (const ci of dyn.circles) {
        const c = obbVsCircle(obb, ci);
        if (c) contacts.push(c);
      }
    }
    for (const c of contacts) {
      if (c.tag === 'cone' || c.tag === 'knockable') {
        this.world.onPropHit?.(c.ref);
        if (this.collisionCooldown <= 0) {
          this.audio.impact(1.2);
          this.events.emit('collision', { impulse: 0.6, x: v.x, z: v.z, kind: c.tag });
          this.collisionCooldown = 0.5;
        }
        continue;
      }
      const j = v.applyImpact({ x: c.nx, z: c.nz }, c.depth, 0.22, c.offsetAlong);
      if (j > 0.25 && this.collisionCooldown <= 0) {
        this.audio.impact(j);
        this.camera.addShake(clamp(j / 10, 0.06, 0.4));
        this.events.emit('collision', { impulse: j, x: v.x, z: v.z, kind: c.tag });
        this.collisionCooldown = 0.65;
      }
    }
  }

  private updateSafePose(dt: number): void {
    this.safePoseTimer -= dt;
    const v = this.vehicle;
    if (this.safePoseTimer <= 0 && !v.offRoad && v.speed < 6 && this.collisionCooldown <= 0) {
      this.safePose = { x: v.x, z: v.z, heading: v.heading };
      this.safePoseTimer = 3;
    }
  }

  /** One simulation + render frame. */
  private frame = (tMs: number): void => {
    if (!this.running || document.hidden) return;
    this.raf = requestAnimationFrame(this.frame);
    // rAF timestamps can precede the clock captured after a long synchronous
    // world build; a negative dt would make every exponential damp explode
    const elapsed = this.clockPrev > 0 ? Math.max(0, (tMs - this.clockPrev) / 1000) : 1 / 60;
    const dt = Math.min(elapsed, 0.1);
    this.clockPrev = tMs;
    const fps = elapsed > 0 ? 1 / elapsed : 60;
    if (elapsed < 0.2) this.fpsSmooth += (fps - this.fpsSmooth) * (1 - Math.exp(-elapsed * 3));

    this.input.setEnabled(this.hooks.inputEnabled?.() ?? true);
    this.input.update(dt, { speed: this.vehicle.speed, steerLimit: this.vehicle.steerLimitFor(0.7) });
    this.handleTaps();

    if (!this.paused) {
      this.simTime += dt;
      if (this.simulate) {
        const inputEnabled = this.hooks.inputEnabled?.() ?? true;
        const effInput = inputEnabled
          ? { ...this.input.state, steer: clamp(this.input.state.steer + this.laneAssist(dt), -1, 1) }
          : { throttle: 0, brake: 0.4, steer: 0, handbrake: false, precise: false, horn: false };

        this.vehicle.update(dt, effInput, this.groundQuery);
        this.updateCollisions(dt);
        this.updateSignals(dt);
        this.updateSafePose(dt);
        this.world.update(dt, this.simTime, this.vehicle.pos);
        this.traffic?.update(
          dt,
          this.simTime,
          { x: this.vehicle.x, z: this.vehicle.z, heading: this.vehicle.heading, speed: this.vehicle.vx },
          this.weatherMu,
          this.sky.nightFactor,
        );
      }

      // environment (runs in replay too — sky/weather are part of the scene)
      const v = this.vehicle;
      const wv = v.worldVel;
      this.weather.light.copy(this.sky.palette.horizon);
      this.weather.update(dt, this.scene, v.x, v.y, v.z, wv.x, wv.z);
      this.sky.overcast = clamp01(this.weather.skyDim / 0.45);
      this.sky.update(dt, this.scene, this.sun, this.moon, this.hemi, v.x, v.z);
      this.skyDome.cloudCover = this.weather.cloudCover;
      this.skyDome.overcast = this.sky.overcast;
      const cp = this.camera.camera.position;
      this.skyDome.update(dt, cp.x, cp.y, cp.z, this.sky, this.sky.sunPos, this.sky.moonPos, (this.scene.fog as THREE.Fog).color, this.renderer);
      this.syncAtmosphere();
      const skyEnv = this.skyDome.refreshEnvironment(this.renderer, this.sky);
      if (this.probeSize > 0 && !this.probe) this.probe = new CityProbe(this.renderer, this.probeSize);
      // lit surfaces cannot draw until every shadow map exists (first frame):
      // a capture taken before that is black and leaves the street unlit
      const canProbe = !!this.probe && this.shadows.lights.every((l) => !l.castShadow || !!l.shadow.map);
      const env = this.probe && canProbe
        ? this.probe.update(this.renderer, this.scene, dt, v.x, v.y, v.z, this.sky.sunDir.y, (e) => this.skyDome.useEnvMaterial(e), this.probeHidden()) ?? skyEnv
        : skyEnv;
      if (env && env !== this.scene.environment) this.scene.environment = env;
      const probeOn = !!this.probe?.texture;
      if (probeOn !== this.probeWasOn) {
        this.world.setCityProbe?.(probeOn);
        this.probeWasOn = probeOn;
      }
      this.scene.environmentIntensity = 0.82;
      sceneClock.t += dt;
      updateLod(cp);
      this.world.viewFrom?.(cp.x, cp.z);
      this.world.setNight?.(this.sky.nightFactor);
      this.world.setWetness?.(this.weather.wetness);
      this.world.setSnow?.(this.weather.snowCover);
      this.weatherMu = this.weather.gripMul;
      this.weatherDrag = this.weather.kind === 'snow' ? 60 : 0;
      if (this.simulate && this.autoHeadlights && this.sky.nightFactor > 0.55 && this.prevNight <= 0.55) this.headlights = true;
      if (this.simulate && this.autoHeadlights && this.sky.nightFactor < 0.35 && this.prevNight >= 0.35) this.headlights = false;
      this.prevNight = this.sky.nightFactor;

      this.hooks.tick?.(dt);
    }

    const change = this.paused ? null : this.autoQuality.evaluate(elapsed, this.fpsSmooth);
    if (change) {
      this.renderScale = change.scale;
      if (change.tierChanged) this.setQuality(change.tier);
      else this.onResize();
    }

    this.render(dt);
  };

  /** Left out of the street reflection: the car itself, and movers that would be stale by the next capture. */
  private probeHidden(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    if (this.playerVisual) out.push(this.playerVisual.root);
    if (this.traffic) out.push(this.traffic.group);
    return out;
  }

  private render(dt: number): void {
    const v = this.vehicle;
    this.mirrorViewT = Math.max(0, this.mirrorViewT - dt);

    // player visual
    this.playerVisual.root.position.set(v.x, v.y, v.z);
    this.playerVisual.root.rotation.set(0, v.heading, 0);
    // pitch the whole car with road grade
    this.playerVisual.root.rotation.x = -Math.asin(clamp(v.pitchSlope, -0.4, 0.4));
    this.headlightRig.position.copy(this.playerVisual.root.position);
    this.headlightRig.rotation.copy(this.playerVisual.root.rotation);
    this.playerVisual.update(
      dt,
      this.simTime,
      v.vx,
      v.steer,
      {
        headlights: this.headlights,
        braking: v.brakePedal > 0.04 || v.handbrakeOn,
        reversing: v.gear === 'R',
        signalLeft: this.signal === 'left',
        signalRight: this.signal === 'right',
        hazards: this.hazards,
      },
      v.gLat * 9.81,
      v.gLong * 9.81,
    );
    const beam = this.headlights ? 20 : 0;
    this.headlightL.intensity = beam;
    this.headlightR.intensity = beam;

    // camera + sun follow
    const inCar = this.camera.mode === 'cockpit' && !this.camera.showcase && !this.camera.orbiting;
    this.setCockpitView(inCar);
    this.setBodyHidden(this.camera.mode === 'street' && !this.camera.showcase && !this.camera.orbiting);
    if (inCar) {
      this.playerVisual.root.updateMatrixWorld(true);
      this.playerVisual.built.chassis.localToWorld(this.eye.copy(DRIVER_EYE));
    }
    this.camera.update(dt, {
      x: v.x,
      y: v.y,
      z: v.z,
      heading: v.heading,
      speed: v.speed,
      vx: v.vx,
      pitchSlope: v.pitchSlope,
      yawRate: this.simulate ? v.yawRate : 0,
      eye: inCar ? this.eye : undefined,
    });
    if (inCar) {
      const night = this.sky.nightFactor;
      this.cockpit.update(dt, {
        speedKmh: v.speedKmh,
        limitKmh: this.world.speedLimitAt(v.x, v.z),
        power: v.brakePedal > 0.02 ? -v.brakePedal : v.accelPedal,
        gear: v.powertrain.gearLabel,
        steer: v.steer,
        signalL: (this.signal === 'left' || this.hazards) && this.blinkPhase,
        signalR: (this.signal === 'right' || this.hazards) && this.blinkPhase,
        headlights: this.headlights,
        hour: this.sky.hour,
        street: this.world.locationAt(v.x, v.z).street,
        rain: this.weather.rainLevel * (this.weather.kind === 'rain' ? 1 : 0),
        wipers: this.wipers,
        sky: this.weather.light,
        night,
        map: this.hud.minimapCanvas,
      });
    }
    this.shadows.update(this.camera.camera, this.sky.sunDir);

    // audio
    const skid = clamp01(Math.max(v.frontSat, v.rearSat) - 0.92) * 8 * clamp01(v.speed / 6 - 0.2) + (v.wheelspin ? 0.35 : 0);
    this.audio.setHorn(this.input.state.horn);
    this.audio.update(dt, {
      rpm: v.rpm,
      throttle: v.accelPedal,
      speed: v.speed,
      skid: clamp01(skid),
      shifting: v.powertrain.shifting,
      rainLevel: this.weather.rainLevel * (this.wipers ? 0.8 : 1),
      blinkPhaseOn: this.signal !== 'off' || this.hazards ? this.blinkPhase : undefined,
      idleCity: 0.5,
    });
    const fwd = headingForward(v.heading);
    // emergency siren + streetcar bell
    const em = this.traffic?.emergency;
    this.audio.setSiren(!!em?.active);
    this.audio.setSpatial(
      { x: v.x, y: v.y + 1.2, z: v.z, fx: fwd.x, fz: fwd.z },
      em?.active ? { x: em.user.x, y: 1.5, z: em.user.z } : undefined,
    );
    if (this.traffic?.streetcar.bellPending) {
      this.traffic.streetcar.bellPending = false;
      this.audio.bell();
    }

    // The UI needs readable updates, not a DOM rewrite at monitor refresh rate.
    this.hudElapsed += dt;
    if (this.hudElapsed >= 1 / 20) {
      this.hudElapsed %= 1 / 20;
      const loc = this.world.locationAt(v.x, v.z);
      this.hud.update({
        speedKmh: v.speedKmh,
        limitKmh: this.world.speedLimitAt(v.x, v.z),
        rpmFrac: clamp01((v.rpm - 600) / (v.p.redlineRpm - 600)),
        gear: v.powertrain.gearLabel,
        signalLeft: this.signal === 'left',
        signalRight: this.signal === 'right',
        blinkPhase: this.blinkPhase,
        headlights: this.headlights,
        hazards: this.hazards,
        handbrake: v.handbrakeOn || v.gear === 'P',
        abs: v.absActive,
        wipers: this.wipers,
        scanAge: this.simTime - Math.max(this.lastMirrorCheck, this.scanSince),
        street: loc.street,
        area: loc.area,
        gamepad: this.input.gamepadActive,
      });
      if (this.hints && this.showHints && this.simulate) {
        const checkedAt = this.signal === 'left' ? this.lastShoulderLeft : this.signal === 'right' ? this.lastShoulderRight : -99;
        this.hud.setHints({
          coaching: this.hints.coaching,
          driveTime: this.simTime - this.hints.since,
          speedKmh: v.speedKmh,
          gear: v.gear,
          throttle: this.input.state.throttle,
          signal: this.signal,
          signalAge: this.signalAgeS,
          // mirror → signal → shoulder check; a check just before signalling counts too
          shoulderChecked: checkedAt >= this.signalOnSince - 3,
          scanAge: this.simTime - Math.max(this.lastMirrorCheck, this.scanSince),
          night: this.sky.nightFactor > 0.55,
          headlights: this.headlights,
          raining: this.weather.rainLevel > 0.25,
          wipers: this.wipers,
          emergencyBrake: this.input.emergencyBrake && v.speed > 0.5,
        });
      } else {
        this.hud.setHints(null);
      }

      this.minimap?.update({ x: v.x, z: v.z, heading: v.heading, speed: v.speed }, this.routeOverlay ?? undefined, this.mapMarkers);
    }

    if (inCar) this.cockpit.renderMirrors(this.renderer, this.scene, this.playerVisual.root);
    // wet pavement mirrors the street (skipped on the two lower tiers)
    if (this.weather.wetness > 0.3 && this.post && (this.tier === 'high' || this.tier === 'ultra') && this.camera.mode !== 'top') {
      this.wetMirror.render(this.renderer, this.scene, this.camera.camera, v.y, [this.cockpit.group]);
    } else this.wetMirror.off();
    // main render (HDR post stack except on the lowest tier)
    this.renderer.setScissorTest(false);
    this.renderer.toneMappingExposure = this.exposure;
    if (this.post) {
      this.post.exposure = this.exposure;
      this.post.toneMap = this.toneMap;
      this.post.meter.key = 0.2 - 0.09 * this.sky.nightFactor;
      this.post.meter.maxGain = 7 - 4.2 * this.sky.nightFactor;
      this.post.setLocal(0.26 - 0.12 * this.sky.nightFactor, 0.24);
      this.post.render(this.renderer, this.camera.camera, dt);
    } else {
      this.renderer.render(this.scene, this.camera.camera);
    }

    // rear-view mirror inset (scissor viewport)
    const showMirror = this.mirrorViewT > 0 && !inCar;
    if (showMirror) {
      const w = Math.min(420, window.innerWidth * 0.32);
      const h = w / 2.6;
      const x = (window.innerWidth - w) / 2;
      const y = 14;
      this.rearCam.position.set(v.x - fwd.x * 0.5, v.y + 1.35, v.z - fwd.z * 0.5);
      this.rearCam.lookAt(v.x - fwd.x * 30, v.y + 1.1, v.z - fwd.z * 30);
      this.rearCam.aspect = w / h;
      this.rearCam.updateProjectionMatrix();
      // setScissor/setViewport take CSS pixels — three.js applies the pixel
      // ratio itself, so pre-multiplying by dpr breaks on Retina displays
      this.renderer.setScissorTest(true);
      this.renderer.setScissor(x, window.innerHeight - y - h, w, h);
      this.renderer.setViewport(x, window.innerHeight - y - h, w, h);
      const autoUpdate = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.render(this.scene, this.rearCam);
      this.renderer.shadowMap.autoUpdate = autoUpdate;
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      this.hud.layoutMirror(x, y, w, h, true);
    } else {
      this.hud.layoutMirror(0, 0, 0, 0, false);
    }
  }

  private onResize(): void {
    this.renderer.setPixelRatio(renderPixelRatio(this.tier, window.innerWidth, window.innerHeight, devicePixelRatio, this.renderScale));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.resizePost();
    this.camera.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.camera.updateProjectionMatrix();
  }

  /** Compile every material in the scene off the main thread, before the first frame needs them. */
  async precompile(): Promise<void> {
    if (!this.post) return;
    // programs depend on the target they draw into: use the real one
    this.renderer.setRenderTarget(this.post.sceneRT);
    const done = this.renderer.compileAsync(this.scene, this.camera.camera);
    this.renderer.setRenderTarget(null);
    // never hold the game back for a driver that does not report readiness
    await Promise.race([done, new Promise((r) => setTimeout(r, 15000))]);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.spawnAt(this.world.spawn());
    this.clockPrev = 0;
    if (!document.hidden) this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
}
