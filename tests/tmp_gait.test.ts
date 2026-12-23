import { test } from 'vitest';
import * as THREE from 'three';
import { bodyDims, buildBones, B } from '../src/traffic/people/rig';
import { PersonAnimator } from '../src/traffic/people/anim';
import { randomLook } from '../src/traffic/people/look';
import { mulberry32 } from '../src/core/math';

test('gait numbers', () => {
  const look = randomLook(mulberry32(3));
  const d = bodyDims({ height: 1.64, fem: 1, child: 0, girth: 1 });
  const bones = buildBones(d);
  const a = new PersonAnimator(bones, d, look, 0.1, 1);
  const root = bones[0];
  const out: string[] = [];
  out.push(`L=${(d.thighLen + d.shinLen).toFixed(3)} pelvisBind=${d.joints[B.pelvis].y.toFixed(3)} ankleH=${d.ankleH.toFixed(3)} stride=${a.stride(1.35).toFixed(3)}`);
  const p = new THREE.Vector3();
  for (let i = 0; i < 16; i++) {
    const ph = (i / 16) * Math.PI * 2;
    a.pose(ph, 1, 1.35);
    root.updateMatrixWorld(true);
    const knee = (bones[B.shinL].rotation.x * 180 / Math.PI).toFixed(0);
    const hip = (bones[B.thighL].rotation.x * 180 / Math.PI).toFixed(0);
    bones[B.footL].getWorldPosition(p);
    out.push(`p=${(i / 16).toFixed(3)} pelvisY=${bones[B.pelvis].position.y.toFixed(3)} hipL=${hip} kneeL=${knee} ankleL=(${p.z.toFixed(3)},${p.y.toFixed(3)})`);
  }
  console.log(out.join('\n'));
});
