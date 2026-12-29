/**
 * Shared vehicle types and nominal dimensions (used by traffic spacing,
 * physics-independent visuals and the replay). Kept dependency-free so any
 * module can import it without pulling in the geometry builders.
 */

import type * as THREE from 'three';

export type CarKind =
  | 'sedan'
  | 'hatch'
  | 'suv'
  | 'crossover'
  | 'minivan'
  | 'pickup'
  | 'van'
  | 'taxi'
  | 'police'
  | 'ambulance'
  | 'firetruck'
  | 'truck'
  | 'schoolbus'
  | 'streetcar';

export interface CarDims {
  length: number;
  width: number;
  height: number;
  wheelRadius: number;
}

/**
 * Overall body dimensions (bumper to bumper, mirrors folded) of the real
 * vehicle each kind is modelled on.
 */
export const CAR_DIMS: Record<CarKind, CarDims> = {
  // Civic / Corolla sedan
  sedan: { length: 4.65, width: 1.8, height: 1.42, wheelRadius: 0.322 },
  // Civic / Corolla hatchback, Mazda3 Sport
  hatch: { length: 4.38, width: 1.8, height: 1.45, wheelRadius: 0.322 },
  // RAV4 / CR-V compact SUV
  suv: { length: 4.6, width: 1.86, height: 1.69, wheelRadius: 0.36 },
  // Kona / HR-V / Corolla Cross subcompact crossover
  crossover: { length: 4.38, width: 1.82, height: 1.6, wheelRadius: 0.345 },
  // Sienna / Pacifica / Grand Caravan
  minivan: { length: 5.18, width: 2.0, height: 1.76, wheelRadius: 0.36 },
  // F-150 SuperCrew 5.5 ft box
  pickup: { length: 5.89, width: 2.03, height: 1.96, wheelRadius: 0.41 },
  // Transit / Sprinter high-roof delivery van
  van: { length: 5.98, width: 2.05, height: 2.75, wheelRadius: 0.37 },
  // Beck Taxi: Camry hybrid
  taxi: { length: 4.88, width: 1.84, height: 1.45, wheelRadius: 0.33 },
  // Ford Police Interceptor Utility (Explorer)
  police: { length: 5.05, width: 2.0, height: 1.78, wheelRadius: 0.37 },
  // Type III box ambulance on an E-450 / Sprinter cutaway
  ambulance: { length: 6.9, width: 2.4, height: 2.85, wheelRadius: 0.38 },
  // custom pumper (Spartan / Pierce class)
  firetruck: { length: 10.2, width: 2.55, height: 3.3, wheelRadius: 0.53 },
  // white cube van (E-450 cutaway with 16 ft box)
  truck: { length: 7.2, width: 2.35, height: 3.25, wheelRadius: 0.4 },
  // Type C conventional school bus
  schoolbus: { length: 10.5, width: 2.5, height: 3.05, wheelRadius: 0.5 },
  streetcar: { length: 16, width: 2.54, height: 3.3, wheelRadius: 0.33 },
};

/** A lamp function's brightness hook (a material or a shader uniform proxy). */
export interface LightChannel {
  emissiveIntensity: number;
}

export interface CarLightMats {
  head: LightChannel;
  tail: LightChannel;
  signalL: LightChannel;
  signalR: LightChannel;
  reverse: LightChannel;
  /** Daytime running light guides (always on while the car is in use). */
  drl?: LightChannel;
  beaconA?: LightChannel;
  beaconB?: LightChannel;
}

export interface BuiltCar {
  /** The paint actually used (vans are mostly fleet white whatever was asked). */
  color?: number;
  root: THREE.Group;
  chassis: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheels: THREE.Object3D[];
  lights: CarLightMats;
  dims: CarDims;
  kind: CarKind;
  /** Steering wheel (rotates with steer), passenger cars only. */
  steeringWheel?: THREE.Object3D;
}
