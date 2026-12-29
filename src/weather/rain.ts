/**
 * Falling rain, animated entirely on the GPU. Each drop is a quad stretched
 * along its motion relative to the camera over the shutter time, wrapped in
 * a box that travels with the viewer. Streaks thinner than a pixel keep a
 * one-pixel footprint and give up opacity instead, so rain reads as a soft
 * veil with a few near drops and never as a grid of white dashes.
 */

import * as THREE from 'three';

const BOX = new THREE.Vector3(34, 16, 34);

export class Rain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly u;

  constructor(readonly capacity: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(capacity * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    this.u = {
      uTime: { value: 0 },
      uVel: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color() },
      uAlpha: { value: 0 },
      uBox: { value: BOX },
      uPx: { value: 1 / 900 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uVel;
        uniform vec3 uBox;
        uniform float uPx;
        varying float vA;
        varying vec2 vQ;
        void main() {
          float fall = 7.0 + 2.6 * aSeed.w;
          // gusting wind leans the whole field a little
          vec3 v = vec3(1.1 + 0.5 * sin(uTime * 0.37), -fall, 0.5 * cos(uTime * 0.23));
          vec3 p = aSeed.xyz * uBox + v * uTime;
          p = mod(p - cameraPosition, uBox) - 0.5 * uBox + cameraPosition;
          vec3 streak = (v - uVel) * 0.021;
          vec3 c = p - cameraPosition;
          float d = length(c);
          vec3 side = normalize(cross(streak, c));
          float want = 0.0011;
          float w = max(want, d * uPx * 1.05);
          vec3 q = p + streak * (position.y - 0.5) + side * position.x * w;
          vA = min(1.0, want / w * 1.5) * 0.55 * smoothstep(1.2, 4.5, d) * (1.0 - smoothstep(11.0, 16.5, d));
          vQ = vec2(position.x, position.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uAlpha;
        varying float vA;
        varying vec2 vQ;
        void main() {
          float a = max(0.0, 1.0 - vQ.x * vQ.x) * smoothstep(0.0, 0.25, vQ.y) * (1.0 - smoothstep(0.6, 1.0, vQ.y));
          // multisampling can extrapolate vQ past the quad edge, so never let this go negative
          gl_FragColor = vec4(uColor, clamp(a * vA * uAlpha, 0.0, 1.0));
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.name = 'rain';
    this.mesh.visible = false;
  }

  update(dt: number, amount: number, count: number, light: THREE.Color, vx: number, vz: number): void {
    this.u.uTime.value = (this.u.uTime.value + dt) % 3600;
    this.u.uVel.value.set(vx, 0, vz);
    this.u.uColor.value.copy(light).multiplyScalar(1.05);
    this.u.uAlpha.value = amount;
    this.mesh.visible = amount > 0.01;
    this.mesh.geometry.instanceCount = count;
  }
}
