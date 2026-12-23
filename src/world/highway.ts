/** Highway 401 corridor dressing (placeholder while the landmarks are iterated). */
import * as THREE from 'three';
import type { RoadNetwork } from './network';

export interface HighwayDressingHandle {
  setNight(f: number): void;
}

export function buildHighwayDressing(net: RoadNetwork, group: THREE.Group, rng: () => number): HighwayDressingHandle {
  void net;
  void group;
  void rng;
  return { setNight(): void {} };
}
