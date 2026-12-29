/**
 * Shared PBR material library for street hardware (signals, poles, the
 * Coordinated Street Furniture family, utilities). One cached map keyed by
 * short names so the furniture batch and the signal batch merge geometry by
 * the same materials. Colours follow the Toronto research palette: signal
 * yellow FS 33538 (#F2B000, weathered), spun concrete #A6A49E, weathered
 * wood #8C857B, galvanized #9DA2A6, Astral/Bell CSF silver-graphite,
 * City-of-Toronto hydrant yellow with blue/green bonnets, Canada Post red.
 * Emissive night materials are registered in `streetNightMats` with their
 * night strength in `userData.night` (driven by furnitureNight()).
 */

import * as THREE from 'three';
import { decalAtlas, signAtlas } from './atlas';
import { poolMaterial } from './lights';
import { concretePoleTex, galvTex, grimeRough, grimeTex, slatWoodTex, soilTex, pebbleTex, solarTex, spokeTex, tactileTex, treeGrateTex, woodPoleNormal, woodPoleTex, fritTex } from './streetTex';

/** Night-glowing materials: emissiveIntensity = nightFactor × userData.night (+ userData.day). */
export const streetNightMats: THREE.MeshStandardMaterial[] = [];

let lib: Map<string, THREE.Material> | null = null;

function std(color: number, rough: number, metal: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
}

function glow(color: number, emissive: number, night: number, day = 0, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0, emissive: new THREE.Color(emissive), emissiveIntensity: day, ...extra });
  m.userData.night = night;
  m.userData.day = day;
  streetNightMats.push(m);
  return m;
}

/** The street hardware materials (created once). */
export function streetMaterials(): Map<string, THREE.Material> {
  if (lib) return lib;
  const m = new Map<string, THREE.Material>();
  const grime = grimeTex();
  const gr = grimeRough();

  /* ---- poles ---- */
  m.set('conc', std(0xffffff, 0.86, 0, { map: concretePoleTex(false, 1) }));
  m.set('concP', std(0xffffff, 0.84, 0, { map: concretePoleTex(true, 2) }));
  m.set('concBase', std(0x9c9a93, 0.95, 0));
  m.set('hydroWood', std(0xffffff, 0.92, 0, { map: woodPoleTex(false), normalMap: woodPoleNormal(), normalScale: new THREE.Vector2(0.8, 0.8) }));
  m.set('hydroWoodP', std(0xffffff, 0.9, 0, { map: woodPoleTex(true), normalMap: woodPoleNormal(), normalScale: new THREE.Vector2(0.8, 0.8) }));
  m.set('hydroWoodFresh', std(0xffffff, 0.85, 0, { map: woodPoleTex(false, true), normalMap: woodPoleNormal(), normalScale: new THREE.Vector2(0.6, 0.6) }));
  m.set('crossarm', std(0x7d776d, 0.92, 0, { map: slatWoodTex() }));
  m.set('zinc', std(0xffffff, 0.55, 0.75, { map: galvTex(false) }));
  m.set('zincAged', std(0xffffff, 0.62, 0.7, { map: galvTex(true) }));
  m.set('alu', std(0xb8bcc0, 0.42, 0.85));
  m.set('blackPaint', std(0x1e1f20, 0.48, 0.25));
  m.set('ttcPole', std(0x3a3b3a, 0.55, 0.45, { map: grime }));
  m.set('steelDark', std(0x3b3f45, 0.55, 0.6));
  m.set('band', std(0xc9ccce, 0.3, 0.9)); // stainless banding straps
  m.set('anchor', std(0x6f6c66, 0.7, 0.6)); // anchor bolts / base plates

  /* ---- signals ---- */
  m.set('sigYellow', std(0xe9a812, 0.5, 0, { map: grime, roughnessMap: gr }));
  m.set('sigBoard', std(0xe4a414, 0.68, 0, { map: grime }));
  m.set('visor', std(0x131313, 0.88, 0));
  m.set('sigBlack', std(0x1a1a1a, 0.55, 0.1)); // transit / bike heads, ped head door
  m.set('cable', std(0x111213, 0.6, 0));
  m.set('wire', wireMaterial(0x16171a));
  m.set('aps', std(0x2a2c2f, 0.5, 0.35));
  m.set('apsButton', std(0x8d9196, 0.35, 0.8));

  /* ---- lighting ---- */
  m.set('cobra', std(0x8e9398, 0.45, 0.55));
  m.set('cobraLED', std(0x5d6267, 0.45, 0.6));
  m.set('lampHPS', glow(0xfff2da, 0xffa040, 5.5, 0, { roughness: 0.2 }));
  m.set('lampLED', glow(0xf4f2ee, 0xffd6a0, 4.8, 0, { roughness: 0.2 }));
  m.set('lampAcorn', glow(0xe8e4dc, 0xffb466, 2.6, 0, { roughness: 0.15 }));
  m.set('lampMH', glow(0xf4f2e6, 0xf4f2e2, 2.2, 0, { roughness: 0.15, transparent: true, opacity: 0.92 }));
  m.set('acornPole', std(0x1c1e1d, 0.5, 0.35));

  /* ---- utilities ---- */
  m.set('porcelain', std(0x8e979e, 0.25, 0));
  m.set('xfmr', std(0x9ba1a5, 0.5, 0.35));
  m.set('guard', std(0xf2cd00, 0.5, 0)); // yellow guy-wire guard
  m.set('splice', std(0x161617, 0.6, 0));

  /* ---- hydrant / post ---- */
  m.set('hydrant', std(0xf0bd0c, 0.42, 0.05, { map: grime }));
  m.set('hydrantBlue', std(0x1f5fad, 0.4, 0.05));
  m.set('hydrantGreen', std(0x2e8b3a, 0.4, 0.05));
  m.set('hydrantIron', std(0x3a3632, 0.6, 0.5));
  m.set('postRed', new THREE.MeshPhysicalMaterial({ color: 0xd3241b, roughness: 0.32, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.25 }));

  /* ---- Coordinated Street Furniture (Astral / Bell) ---- */
  // one CSF finish family: satin silver metal and graphite powder coat (not metallic)
  m.set('csf', std(0x8a8f94, 0.42, 0.6, { roughnessMap: gr }));
  m.set('csfDark', std(0x50555a, 0.55, 0.15));
  m.set('benchWood', std(0xffffff, 0.8, 0, { map: slatWoodTex() }));
  m.set('glass', new THREE.MeshPhysicalMaterial({ color: 0x26302f, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.16, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false }));
  const frit = new THREE.MeshStandardMaterial({ color: 0xffffff, map: fritTex(), transparent: true, alphaTest: 0.35, roughness: 0.6, side: THREE.DoubleSide });
  m.set('frit', frit);
  m.set('rubber', std(0x1b1b1c, 0.88, 0));
  m.set('chrome', std(0xbfc3c6, 0.28, 0.9));
  m.set('ringAlu', std(0xa7abae, 0.48, 0.8, { roughnessMap: gr }));
  m.set('spokes', new THREE.MeshStandardMaterial({ color: 0xc8ccd0, map: spokeTex(), roughness: 0.35, metalness: 0.8, alphaTest: 0.3, alphaToCoverage: true, side: THREE.DoubleSide }));
  m.set('saddle', std(0x1d1c1b, 0.6, 0));
  for (const [k, c] of [
    ['bikeBlack', 0x1e1f21],
    ['bikeGrey', 0x6d7276],
    ['bikeNavy', 0x1f2c45],
    ['bikeRed', 0x8e1f22],
    ['bikeTeal', 0x2c6b6a],
    ['bikeCream', 0xd8cfb8],
    ['bikeOrange', 0xf26f1c],
  ] as Array<[string, number]>) {
    m.set(k, std(c, 0.38, 0.35));
  }
  m.set('dock', std(0x2a2c2e, 0.5, 0.4));
  m.set('solar', std(0xffffff, 0.22, 0.4, { map: solarTex() }));
  m.set('ledGreen', glow(0x1f5f3a, 0x30ff70, 0.6, 1.4));
  m.set('ledRed', glow(0x5f1f1f, 0xff3020, 0.6, 1.4));
  m.set('cabinet', std(0x9a9c98, 0.5, 0.55, { map: grime }));
  m.set('greenP', std(0x3e4246, 0.45, 0.5));
  // pit fills lie a few mm above the walk: pull forward in depth against z-fighting at range
  const fillOpts = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };
  m.set('soil', std(0xffffff, 0.98, 0, { map: soilTex(), ...fillOpts }));
  m.set('pebbles', std(0xffffff, 0.8, 0, { map: pebbleTex(), ...fillOpts })); // grey stone mulch
  const grate = treeGrateTex();
  m.set('grate', std(0xffffff, 0.7, 0.6, { map: grate.map, normalMap: grate.normal, normalScale: new THREE.Vector2(1.2, 1.2), ...fillOpts }));
  const tac = tactileTex();
  // plates sit 4 mm proud of the walk: pull them forward in depth so they never z-fight at range
  const tacOpts = { map: tac.map, normalMap: tac.normal, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
  m.set('tactileNew', std(0xa85a30, 0.7, 0.45, tacOpts));
  m.set('tactileAged', std(0x4a403a, 0.62, 0.55, tacOpts));
  m.set('ironBlack', std(0x1b1b1b, 0.55, 0.5));
  m.set('wood2', std(0xffffff, 0.8, 0, { map: slatWoodTex(), color: 0xc9a77a }));
  m.set('plastic', std(0x2a5a2e, 0.7, 0)); // tree watering bag

  /* ---- sign faces + decals (atlases) ---- */
  m.set('signFace', std(0xffffff, 0.38, 0, { map: signAtlas().texture }));
  m.set('signBack', std(0xa9adb0, 0.45, 0.75));
  m.set('decal', std(0xffffff, 0.45, 0.05, { map: decalAtlas().texture }));
  m.set('decalGloss', std(0xffffff, 0.25, 0.05, { map: decalAtlas().texture }));
  // backlit poster boxes: faint glow by day, bright cool-white at night
  const ad = glow(0xffffff, 0xffffff, 1.1, 0.08, { map: decalAtlas().texture, emissiveMap: decalAtlas().texture, roughness: 0.18 });
  m.set('adLit', ad);
  // PXO overhead X box: internally lit day and night
  m.set('pxoBox', glow(0xffd040, 0xffc830, 1.0, 1.3, { roughness: 0.3 }));
  m.set('pxoX', std(0x111111, 0.4, 0));
  lib = m;
  return m;
}

/**
 * Overhead wire material. Thin tubes go sub-pixel at range and break up
 * into crawling dashes; the vertex shader grows the tube radius with view
 * distance so a wire never drops below ~1.2 px, like a line but with real
 * perspective thickness and shading up close. Tube normals point radially,
 * so pushing along the normal widens the tube about its axis.
 */
export function wireMaterial(color: number): THREE.MeshStandardMaterial {
  const mat = std(color, 0.55, 0.3);
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <project_vertex>',
      `vec4 wireWorld = modelMatrix * vec4(transformed, 1.0);
      float wireDist = length(wireWorld.xyz - cameraPosition);
      // ~1.2 px at 1080p / 45° fov; base wire radius ~12 mm
      transformed += normalize(objectNormal) * max(0.0, wireDist * 0.00062 - 0.012);
      #include <project_vertex>`,
    );
  };
  mat.customProgramCacheKey = () => 'streetWire';
  return mat;
}

/** Fetch one library material by key (throws on typos at build time). */
export function smat(key: string): THREE.Material {
  const mm = streetMaterials().get(key);
  if (!mm) throw new Error(`street material "${key}" missing`);
  return mm;
}

/** Drive the night emissives (0 = day, 1 = full night). */
export function streetNight(f: number): void {
  for (const mm of streetNightMats) mm.emissiveIntensity = (mm.userData.day ?? 0) * (1 - f) + f * (mm.userData.night ?? 1);
  // ground light pools fade in over dusk
  poolMaterial().opacity = Math.max(0, Math.min(1, (f - 0.15) / 0.6)) * 0.72;
}
