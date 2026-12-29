/**
 * Cuts the district's lawn plane out from under the streets.
 *
 * The plane lies only 5 cm below the pavement, so any rasteriser that gets one
 * road triangle's depth slightly wrong (they do, when a vertex passes exactly
 * beside the camera) flashes a quad of grass through the road for a frame.
 * With no lawn there at all, nothing can show. The mask is conservative: the
 * lawn still runs about a metre in under the outer edge of every sidewalk.
 */

import * as THREE from 'three';

const X0 = -1300;
const Z0 = -1210;
const NX = 2600;
const NZ = 2300;

export function cutGroundUnderRoads(plane: THREE.Mesh, roads: readonly THREE.Object3D[]): void {
  // four samples per square metre, one bit each
  const bits = new Uint8Array(NX * NZ);
  const w = NX * 2;
  const h = NZ * 2;
  const v = new THREE.Vector3();
  for (const g of roads) g.updateMatrixWorld(true);
  for (const g of roads) g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith('road:')) return;
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const n = pos.count;
    // half-metre grid coordinates
    const px = new Float32Array(n);
    const pz = new Float32Array(n);
    const py = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      px[i] = (v.x - X0) * 2 - 0.5;
      pz[i] = (v.z - Z0) * 2 - 0.5;
      py[i] = v.y;
    }
    const idx = mesh.geometry.index;
    const m = idx ? idx.count : n;
    for (let t = 0; t < m; t += 3) {
      const a = idx ? idx.getX(t) : t;
      const b = idx ? idx.getX(t + 1) : t + 1;
      const c = idx ? idx.getX(t + 2) : t + 2;
      if (Math.max(py[a], py[b], py[c]) > 0.6 || Math.min(py[a], py[b], py[c]) < -0.1) continue;
      const area = (px[b] - px[a]) * (pz[c] - pz[a]) - (px[c] - px[a]) * (pz[b] - pz[a]);
      if (Math.abs(area) < 1e-4) continue;
      const s = Math.sign(area);
      const z0 = Math.max(0, Math.ceil(Math.min(pz[a], pz[b], pz[c])));
      const z1 = Math.min(h - 1, Math.floor(Math.max(pz[a], pz[b], pz[c])));
      for (let z = z0; z <= z1; z++) {
        // the span where all three edge functions are on the inside
        let lo = 0;
        let hi = w - 1;
        for (const [i, j] of [[a, b], [b, c], [c, a]]) {
          const A = -(pz[j] - pz[i]) * s;
          const B = ((px[j] - px[i]) * (z - pz[i]) + (pz[j] - pz[i]) * px[i]) * s;
          if (A > 1e-9) lo = Math.max(lo, -B / A);
          else if (A < -1e-9) hi = Math.min(hi, -B / A);
          else if (B < 0) hi = -1;
        }
        for (let x = Math.ceil(lo - 1e-4); x <= hi + 1e-4; x++) bits[(z >> 1) * NX + (x >> 1)] |= 1 << ((x & 1) + (z & 1) * 2);
      }
    }
  });
  const data = new Uint8Array(NX * NZ);
  for (let i = 0; i < data.length; i++) data[i] = bits[i] === 15 ? 255 : 0;
  const tex = new THREE.DataTexture(data, NX, NZ, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  // (sampled without mipmaps: the lookup has no usable derivatives at the horizon)
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;

  // Where a pixel meets the plane is worked out from the pixel itself, not from an
  // interpolated position: the triangles that get their depth wrong get that wrong too.
  const mat = plane.material as THREE.Material;
  const uInv = { value: new THREE.Matrix4() };
  const uPort = { value: new THREE.Vector4() };
  const uEye = { value: new THREE.Vector3() };
  const planeY = plane.position.y;
  plane.onBeforeRender = (renderer, _scene, camera) => {
    uInv.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    uEye.value.setFromMatrixPosition(camera.matrixWorld);
    renderer.getCurrentViewport(uPort.value);
    (mat as THREE.ShaderMaterial).uniformsNeedUpdate = true;
  };
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, { uRoadMask: { value: tex }, uGInv: uInv, uGPort: uPort, uGEye: uEye });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uRoadMask;\nuniform mat4 uGInv;\nuniform vec4 uGPort;\nuniform vec3 uGEye;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  {
    vec4 gp = uGInv * vec4( ( gl_FragCoord.xy - uGPort.xy ) / uGPort.zw * 2.0 - 1.0, 0.5, 1.0 );
    vec3 gd = gp.xyz / gp.w - uGEye;
    vec2 gw = uGEye.xz + gd.xz * ( ( ${planeY.toFixed(3)} - uGEye.y ) / gd.y );
    if ( texture2D( uRoadMask, ( gw - vec2( ${X0.toFixed(1)}, ${Z0.toFixed(1)} ) ) / vec2( ${NX.toFixed(1)}, ${NZ.toFixed(1)} ) ).r > 0.99 ) discard;
  }`);
  };
  mat.customProgramCacheKey = () => `${key}-cut`;
}
