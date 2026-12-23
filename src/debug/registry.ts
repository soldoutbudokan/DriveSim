/** Preview registry (separate module so preview builders can import it without a cycle). */
import type * as THREE from 'three';
import type { Engine } from '../core/engine';

export interface PreviewContext {
  group: THREE.Group;
  engine: Engine;
  /** Per-frame hook (animation, LOD tests). */
  onTick(fn: (dt: number, t: number) => void): void;
}

export type PreviewBuilder = (ctx: PreviewContext) => void | Promise<void>;

export const registry = new Map<string, PreviewBuilder>();

export function registerPreview(name: string, build: PreviewBuilder): void {
  registry.set(name, build);
}
