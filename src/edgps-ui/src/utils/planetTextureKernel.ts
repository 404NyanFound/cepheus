import { type BodyRecord } from '../types';
import {
  blackbodyKelvinToRgb,
  parseGasMap,
  resolveAtmosphereOpticalModel,
  resolveGiantPhysicsProfile,
  resolveTerrestrialPhysicsProfile,
  type AtmosphereOpticalModel,
  type RGB
} from './astrophysicsPresets';

export interface PlanetTextureMeta {
  cloudDriftRadPerSec?: number;
  emissiveColor: number;
  emissiveIntensity: number;
  roughness: number;
  metalness: number;
  atmoColor?: number;
  atmoOpacity?: number;
  atmoModel: AtmosphereOpticalModel | null;
  auroraProfile: { colorA: number; colorB: number; intensity: number } | null;
  geyserPlumeColor: number | null;
  photometryMode: 'standard' | 'lommel_seeliger' | 'minnaert';
  photometryParam: number;
  primarySpectralHex: number;
  needsEmissive: boolean;
  needsOceanRoughness: boolean;
  needsCloudDeck: boolean;
  placeholderRgb: RGB;
}

export interface BakedPlanetBand {
  w: number;
  h: number;
  yStart: number;
  yEnd: number;
  colorData: Uint8ClampedArray;
  normData: Uint8ClampedArray;
  roughData?: Uint8ClampedArray;
  cloudData?: Uint8ClampedArray;
  emData?: Uint8ClampedArray;
  meta?: PlanetTextureMeta;
}

export interface BakedPlanetBuffers extends PlanetTextureMeta {
  w: number;
  h: number;
  colorData: Uint8ClampedArray;
  normData: Uint8ClampedArray;
  roughData?: Uint8ClampedArray;
  cloudData?: Uint8ClampedArray;
  emData?: Uint8ClampedArray;
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1597334677);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const fz = smoothstep(z - iz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function ridgedFbm3(x: number, y: number, z: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = noise3(x * freq, y * freq, z * freq, seed + i * 131);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

/**
 * Fast 3D cellular Voronoi distance (returns nearest cell distance `f1` and border metric `edge = f2 - f1`).
 * Used for real New Horizons Sputnik Planitia polygonal N2 ice convection cells on Pluto-like worlds.
 */
function voronoiCell3(x: number, y: number, z: number, seed: number): { f1: number; edge: number } {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let f1 = 8.0;
  let f2 = 8.0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const px = cx + hash3(cx, cy, cz, seed);
        const py = cy + hash3(cx, cy, cz, seed + 313);
        const pz = cz + hash3(cx, cy, cz, seed + 677);
        const rx = px - x;
        const ry = py - y;
        const rz = pz - z;
        const d = Math.sqrt(rx * rx + ry * ry + rz * rz);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
  }
  return { f1, edge: f2 - f1 };
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const u = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u)
  ];
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnvMix(hash: number, value: number): number {
  let h = (hash ^ (value >>> 0)) >>> 0;
  h = Math.imul(h, 16777619) >>> 0;
  return h;
}

function fnvMixStr(hash: number, text: string | null | undefined): number {
  if (!text) return hash;
  let h = hash >>> 0;
  for (let i = 0; i < text.length; i++) {
    h = fnvMix(h, text.charCodeAt(i));
  }
  return h;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function tintRgb(c: RGB, dr: number, dg: number, db: number): RGB {
  return [clampByte(c[0] + dr), clampByte(c[1] + dg), clampByte(c[2] + db)];
}

interface BodyNoiseDNA {
  dnaSeed: number;
  // Pass 1: Macro Domain-Warped Crustal Tectonics
  warpFreq: number;
  warpAmp: number;
  continentFreqMult: number;
  ridgeWeight: number;
  terraceStrength: number;
  terraceSteps: number;
  // Pass 2: Micro-Geomorphology, Aeolian Ripples & 4K Fine Relief
  aeolianWeight: number;
  aeolianAngle: number;
  microFreq: number;
  microAmp: number;
  microRidgeMix: number;
  // Pass 2c: Unique Per-World Geomorphology Archetypes (deterministic permanent hash per body!)
  geologicYouth: number;       // 0 = ancient scarred 4 Gyr crust, 1 = young smooth resurfaced plains
  craterDnaMult: number;       // 0.08..1.45 per-world crater density diversity
  reliefDnaMult: number;       // 0.55..1.28 per-world smoothness vs craggy deformation
  plainFloodLevel: number;     // 0..0.46 flat flooded Lunar Maria / resurfaced ice-plain threshold
  chasmStrength: number;       // 0..1 deep Valles Marineris / Miranda tectonic rift chasms
  chasmFreq: number;
  channelStrength: number;     // 0..1 sinuous dendritic river valleys / lava rilles / cryo channels
  channelFreq: number;
  scarpStrength: number;       // 0..1 Mercury-style compressional core-cooling lobate thrust scarps
  scarpFreq: number;
  // Pass 3: Impact Crater Morphology
  craterRayIntensity: number;
  craterCentralPeak: number;
  // Pass 4: Geochemistry-Bounded Chromatic Nuance (unique per world, stays scientifically faithful!)
  mineralDelta: [number, number, number];
  // Giant Fluid-Dynamics DNA (Jet Harmonics + Kelvin-Helmholtz Eddies + Storm Style)
  giantBandH2Amp: number;
  giantBandH3Amp: number;
  giantBandPhase2: number;
  giantEddyWarpAmp: number;
  giantEddyWarpFreq: number;
  giantStormAspect: number;
  giantPearlLat: number;
  giantPearlCount: number;
  giantChromophoreDelta: [number, number, number];
}

/**
 * Hashes a world's core astrophysical parameters (mass, radius, gravity, temperature, pressure,
 * rotation, tilt, eccentricity, composition, volcanism, atmosphere) into a deterministic
 * multi-pass Noise DNA profile so every body has unique geological & fluid-dynamical character!
 */
function buildBodyNoiseDNA(
  systemAddress: number,
  body: BodyRecord,
  comp: { Rock: number; Metal: number; Ice: number },
  pressureAtm: number
): BodyNoiseDNA {
  let h = 2166136261 >>> 0;
  h = fnvMix(h, systemAddress & 0xffffffff);
  h = fnvMix(h, Math.floor(systemAddress / 4294967296));
  h = fnvMix(h, body.bodyId + 101);
  h = fnvMix(h, Math.round((body.mass ?? 0) * 10000));
  h = fnvMix(h, Math.round((body.radius ?? 0) / 1000));
  h = fnvMix(h, Math.round((body.surfaceGravity ?? 0) * 1000));
  h = fnvMix(h, Math.round((body.surfaceTemperature ?? 0) * 10));
  h = fnvMix(h, Math.round(pressureAtm * 10000));
  h = fnvMix(h, Math.round((body.rotationPeriod ?? 0) / 60));
  h = fnvMix(h, Math.round((body.axialTilt ?? 0) * 1000));
  h = fnvMix(h, Math.round((body.eccentricity ?? 0) * 100000));
  h = fnvMix(h, Math.round(comp.Rock * 1000));
  h = fnvMix(h, Math.round(comp.Metal * 1000));
  h = fnvMix(h, Math.round(comp.Ice * 1000));
  h = fnvMixStr(h, body.subType);
  h = fnvMixStr(h, body.volcanism);
  h = fnvMixStr(h, body.atmosphereType);

  const r = seededRand(h || 9001);
  const metalFactor = Math.min(1, comp.Metal * 1.4);
  const iceFactor = Math.min(1, comp.Ice * 1.2);
  const atmoWind = smoothstep((pressureAtm - 0.012) / 0.35);
  const hasAnyVolc = !!body.volcanism && !body.volcanism.toLowerCase().includes('none');
  const eccStress = Math.min(1, (body.eccentricity ?? 0) * 6.5);

  // Per-world geological resurfacing age (0 = ancient 4 Gyr heavily battered crust, 1 = young smooth resurfaced plains!)
  const rawYouth = r();
  const youthBias = (hasAnyVolc ? 0.22 : 0) + atmoWind * 0.16 + eccStress * 0.10 - metalFactor * 0.10;
  const geologicYouth = Math.max(0, Math.min(1, rawYouth * 0.85 + youthBias + 0.05));
  const isVerySmoothPlain = r() < (0.18 + geologicYouth * 0.24);
  const craterDnaMult = isVerySmoothPlain
    ? 0.08 + r() * 0.28
    : 0.42 + (1 - geologicYouth) * 0.65 + r() * 0.42;
  const reliefDnaMult = isVerySmoothPlain
    ? 0.54 + r() * 0.24
    : 0.72 + (1 - geologicYouth) * 0.34 + r() * 0.24;

  // Flood-basalt / smooth resurfaced Maria lowlands (like Lunar Maria or resurfaced icy basins)
  const plainFloodLevel =
    isVerySmoothPlain
      ? 0.34 + r() * 0.14
      : r() < (0.28 + geologicYouth * 0.25)
        ? 0.24 + r() * 0.20
        : 0;

  // Deep tectonic rift chasms / Valles Marineris / Miranda & Ariel chasmata
  const chasmRoll = r();
  const chasmChance = 0.30 + eccStress * 0.24 + (hasAnyVolc ? 0.14 : 0) + iceFactor * 0.10;
  const chasmStrength = chasmRoll < chasmChance ? 0.35 + r() * 0.65 : 0;
  const chasmFreq = 1.65 + r() * 1.85;

  // Sinuous meandering channels, dendritic valleys, lunar lava rilles & cryo-channels
  const channelRoll = r();
  const channelChance = 0.26 + atmoWind * 0.34 + (hasAnyVolc ? 0.22 : 0) + iceFactor * 0.12;
  const channelStrength = channelRoll < channelChance ? 0.30 + r() * 0.70 : 0;
  const channelFreq = 4.2 + r() * 3.8;

  // Compressional lobate thrust scarps (Mercury-style core-cooling fault cliffs on dense/older worlds!)
  const scarpRoll = r();
  const scarpChance = 0.22 + metalFactor * 0.36 + (1 - geologicYouth) * 0.22;
  const scarpStrength = scarpRoll < scarpChance ? 0.30 + r() * 0.65 : 0;
  const scarpFreq = 2.4 + r() * 2.4;

  return {
    dnaSeed: (h ^ 0x5bd1e995) >>> 0,
    // Macro crustal folding: metal-rich & high-gravity worlds fold tighter; icy worlds warp smoothly
    warpFreq: 1.55 + r() * 2.15,
    warpAmp: (0.14 + r() * 0.34) * (1.0 + metalFactor * 0.25 - iceFactor * 0.15),
    continentFreqMult: 0.82 + r() * 0.40,
    ridgeWeight: (0.18 + r() * 0.34 + metalFactor * 0.12) * (isVerySmoothPlain ? 0.55 : 1.0),
    // Sedimentary / cryo-glacial terraced plains appear more strongly on atmospheric or icy bodies
    terraceStrength: r() < 0.45 ? (0.08 + r() * 0.26) * (0.5 + atmoWind * 0.5 + iceFactor * 0.35) : 0,
    terraceSteps: 5 + Math.floor(r() * 6),
    // Aeolian wind-carved dune ripples strictly gated by real atmospheric pressure (>0.012 atm)
    aeolianWeight: atmoWind > 0.05 ? atmoWind * (0.06 + r() * 0.18) : 0,
    aeolianAngle: r() * Math.PI,
    // 4K fine geological micro-relief baked directly into the Sobel normal map
    microFreq: 16.0 + r() * 14.0,
    microAmp: (0.045 + r() * 0.075) * (isVerySmoothPlain ? 0.55 : 1.0),
    microRidgeMix: 0.20 + r() * 0.65,
    geologicYouth,
    craterDnaMult,
    reliefDnaMult,
    plainFloodLevel,
    chasmStrength,
    chasmFreq,
    channelStrength,
    channelFreq,
    scarpStrength,
    scarpFreq,
    // Crater diversity (fresh bright ejecta rays + central rebound peaks on large craters)
    craterRayIntensity: 0.15 + r() * 0.65,
    craterCentralPeak: 0.25 + r() * 0.65,
    // Geochemically authentic per-world mineralogical variation along the real silicate/anorthosite/basalt axis:
    // albedoShift (bright lunar anorthosite <-> dark Mercury carbon basalt) + warmCool (warm pyroxene taupe <-> cool titanium slate),
    // preventing unrealistic chlorophyll-green or magenta rock rolls!
    mineralDelta: (() => {
      const albedoShift = (r() - 0.5) * 22;
      const warmCool = (r() - 0.5) * 20;
      const tintJit = (r() - 0.5) * 6;
      return [
        Math.round(albedoShift + warmCool * 0.85),
        Math.round(albedoShift + warmCool * 0.25 + tintJit * 0.4),
        Math.round(albedoShift - warmCool * 0.75 + tintJit)
      ] as [number, number, number];
    })(),
    // Giant atmospheric fluid-dynamics DNA
    giantBandH2Amp: 0.14 + r() * 0.32,
    giantBandH3Amp: 0.05 + r() * 0.18,
    giantBandPhase2: r() * Math.PI * 2,
    giantEddyWarpAmp: 0.12 + r() * 0.28,
    giantEddyWarpFreq: 2.2 + r() * 2.8,
    giantStormAspect: 0.36 + r() * 0.24,
    giantPearlLat: (r() > 0.5 ? 1 : -1) * (0.28 + r() * 0.34),
    giantPearlCount: r() < 0.42 ? 3 + Math.floor(r() * 5) : 0,
    giantChromophoreDelta: [
      Math.round((r() - 0.5) * 18),
      Math.round((r() - 0.5) * 16),
      Math.round((r() - 0.5) * 18)
    ]
  };
}

/**
 * Ultra-fast (<0.05ms) physics & CIE 1931 optical metadata resolver for instant 0ms planet mounting
 * while base/4K procedural textures stream asynchronously across the 4-worker CPU pool.
 */
export function computePlanetPlaceholderMeta(
  systemAddress: number,
  body: BodyRecord,
  insolationEarth?: number | null
): PlanetTextureMeta {
  const seed = (((systemAddress & 0xfffffff) ^ Math.imul(body.bodyId + 31, 2654435761)) >>> 0) || 1337;
  const subLower = (body.subType ?? '').toLowerCase();
  const isGasGiant = subLower.includes('gas giant') || subLower.includes('water giant') || subLower.includes('helium');
  const gases = parseGasMap(body.atmosphereCompositionJson);

  const giant = isGasGiant ? resolveGiantPhysicsProfile(body, gases, seed) : null;
  const terr = !isGasGiant ? resolveTerrestrialPhysicsProfile(body, insolationEarth) : null;

  const needsEmissive = giant ? giant.needsEmissive : !!terr?.needsEmissive;
  const needsOceanRoughness =
    !!terr && (terr.preset === 'elw' || terr.preset === 'water_world' || (terr.isTerra && (body.surfaceTemperature ?? 260) >= 210 && (body.surfaceTemperature ?? 260) <= 355));
  const needsCloudDeck =
    !!giant ||
    (!!terr && (terr.preset === 'elw' || terr.preset === 'water_world' || terr.preset === 'ammonia_world' || terr.preset === 'venusian' || terr.cloudCoverage > 0.14));

  const rotHrsRaw = body.rotationPeriod ? Math.abs(body.rotationPeriod) / 3600 : 18;
  const rossbySpin = Math.max(0, Math.min(1, (36 - Math.min(36, rotHrsRaw)) / 30));

  const atmoModel = resolveAtmosphereOpticalModel(body, giant, terr);
  const cloudDriftRadPerSec = needsCloudDeck
    ? giant
      ? (giant.preset === 'class_iv_alkali' || giant.preset === 'class_v_silicate'
          ? 0.056
          : giant.preset === 'ice_neptune'
            ? 0.044
            : 0.020 + rossbySpin * 0.028)
      : (terr?.preset === 'venusian' ? 0.065 : terr?.preset === 'ammonia_world' ? 0.032 : 0.022)
    : undefined;

  let auroraProfile: { colorA: number; colorB: number; intensity: number } | null = null;
  if (giant) {
    auroraProfile = {
      colorA: giant.preset === 'ice_uranus' || giant.preset === 'ice_neptune' ? 0x38bdf8 : 0xa855f7,
      colorB: 0x22d3ee,
      intensity: 0.72
    };
  } else if (terr && (terr.preset === 'elw' || terr.preset === 'water_world') && terr.pressureAtm >= 0.005) {
    auroraProfile = { colorA: 0x34d399, colorB: 0xa855f7, intensity: 0.85 };
  } else if (terr && terr.preset === 'ammonia_world' && terr.pressureAtm >= 0.005) {
    auroraProfile = { colorA: 0xc084fc, colorB: 0xf59e0b, intensity: 0.62 };
  } else if (terr && terr.isTerra && terr.pressureAtm > 0.15) {
    auroraProfile = { colorA: 0x2dd4bf, colorB: 0x818cf8, intensity: 0.55 };
  }

  let photometryMode: 'standard' | 'lommel_seeliger' | 'minnaert' = 'standard';
  let photometryParam = 1.0;
  if (giant) {
    photometryMode = 'minnaert';
    photometryParam =
      giant.preset === 'class_iii_clear' || giant.preset === 'class_iv_alkali' ? 1.12 :
      giant.preset === 'class_ii_water' || giant.preset === 'water_giant' ? 0.86 : 0.96;
  } else if (terr) {
    if (terr.preset === 'venusian' || terr.preset === 'titan_haze' || terr.layers.hazeKind === 'cryo_shroud' || terr.layers.hazeKind === 'steam_shroud') {
      photometryMode = 'minnaert';
      photometryParam = 0.88;
    } else if (terr.layers.liquidKind === 'none' && terr.pressureAtm < 0.12) {
      photometryMode = 'lommel_seeliger';
      // Smooth continuous Hapke/Lommel-Seeliger regolith scatter from dusty rock (0.85) -> bright icy crust (0.68)
      photometryParam = 0.85 - smoothstep((terr.layers.iceFrac - 0.15) / 0.55) * 0.17;
    }
  }

  let placeholderRgb: RGB = [132, 126, 120];
  if (giant) {
    placeholderRgb = mixRgb(giant.palette[0], giant.palette[1], 0.45);
  } else if (terr) {
    const L = terr.layers;
    if (L.hazeKind === 'steam_shroud') placeholderRgb = [214, 228, 238];
    else if (L.liquidKind === 'water_elw') placeholderRgb = [36, 98, 152];
    else if (L.liquidKind === 'water_ocean') placeholderRgb = terr.polarIceThreshold <= 0.02 ? [196, 218, 236] : [28, 114, 174];
    else if (L.liquidKind === 'ammonia') placeholderRgb = [138, 108, 68];
    else if (L.hazeKind === 'venus_shroud') placeholderRgb = [224, 202, 152];
    else if (L.hazeKind === 'titan_tholin') placeholderRgb = [208, 148, 64];
    else if (L.hazeKind === 'cryo_shroud') placeholderRgb = [166, 204, 228];
    else if (L.iceFrac >= 0.45) placeholderRgb = [196, 214, 228];
    else if (L.ferricRust > 0.35) placeholderRgb = [166, 98, 70];
    else if (L.volcKind === 'sulfur') placeholderRgb = [204, 178, 86];
    else placeholderRgb = [122, 116, 112];
  }

  let primarySpectralHex: number;
  if (giant) {
    const [r, g, b] = giant.palette[0];
    primarySpectralHex = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  } else if (atmoModel?.dayColor) {
    primarySpectralHex = atmoModel.dayColor;
  } else {
    primarySpectralHex = ((placeholderRgb[0] & 0xff) << 16) | ((placeholderRgb[1] & 0xff) << 8) | (placeholderRgb[2] & 0xff);
  }

  const terrTempK = body.surfaceTemperature ?? 260;
  const superHotEmissiveBoost = terr && needsEmissive ? smoothstep((terrTempK - 2200) / 2800) * 0.75 : 0;

  return {
    cloudDriftRadPerSec,
    emissiveColor: giant ? giant.emissiveColor : (needsEmissive ? 0xffffff : terr?.isTerra ? 0x0c4a6e : 0x000000),
    emissiveIntensity: giant ? giant.emissiveIntensity : (needsEmissive ? 1.18 + superHotEmissiveBoost : terr?.isTerra ? 0.25 : 0),
    roughness: needsOceanRoughness ? 1.0 : (giant ? giant.roughness : (terr?.roughness ?? 0.78)),
    metalness: giant ? giant.metalness : (terr?.metalness ?? 0.12),
    atmoColor: atmoModel?.dayColor ?? (giant ? giant.atmoColor : terr?.atmoColor),
    atmoOpacity: atmoModel?.outerIntensity ?? (giant ? giant.atmoOpacity : terr?.atmoOpacity),
    atmoModel,
    auroraProfile,
    // Ballistic Enceladus/Europa-style space geyser plumes only escape into orbit in near-vacuum (< 0.05 atm);
    // dense atmospheres (1–3,000,000 atm) suppress surface jets immediately at the crust!
    geyserPlumeColor: terr?.hasGeyserVents && terr.pressureAtm < 0.05 ? terr.geyserColorHex : null,
    photometryMode,
    photometryParam,
    primarySpectralHex,
    needsEmissive,
    needsOceanRoughness,
    needsCloudDeck,
    placeholderRgb
  };
}

/**
 * Pure worker-safe horizontal-band baker for multi-core parallel 4K planet streaming!
 * Computes a 1-row top/bottom elevation halo around [yStart, yEnd) so 3×3 Sobel normal maps
 * are 100% mathematically seamless across parallel worker stripes.
 */
export function bakePlanetBand(
  systemAddress: number,
  body: BodyRecord,
  w: number,
  h: number,
  yStart: number,
  yEnd: number,
  insolationEarth?: number | null,
  includeMeta = false
): BakedPlanetBand {
  const clampedStart = Math.max(0, Math.min(h, yStart));
  const clampedEnd = Math.max(clampedStart, Math.min(h, yEnd));
  const bandH = clampedEnd - clampedStart;
  const bandPx = w * bandH;

  // 1-row elevation halo above & below so Sobel normal map has exact vertical neighbors across band seams
  const haloStart = Math.max(0, clampedStart - 1);
  const haloEnd = Math.min(h, clampedEnd + 1);
  const haloH = haloEnd - haloStart;

  const seed = (((systemAddress & 0xfffffff) ^ Math.imul(body.bodyId + 31, 2654435761)) >>> 0) || 1337;
  const cData = new Uint8ClampedArray(bandPx * 4);
  const elevBuf = new Float32Array(w * haloH);

  const subLower = (body.subType ?? '').toLowerCase();
  const isGasGiant = subLower.includes('gas giant') || subLower.includes('water giant') || subLower.includes('helium');
  const gases = parseGasMap(body.atmosphereCompositionJson);

  const giant = isGasGiant ? resolveGiantPhysicsProfile(body, gases, seed) : null;
  const terr = !isGasGiant ? resolveTerrestrialPhysicsProfile(body, insolationEarth) : null;

  const needsEmissive = giant ? giant.needsEmissive : !!terr?.needsEmissive;
  const emData = needsEmissive ? new Uint8ClampedArray(bandPx * 4) : undefined;

  const needsOceanRoughness =
    !!terr && (
      terr.preset === 'elw' ||
      (terr.preset === 'water_world' && terr.polarIceThreshold > 0.02 && terr.layers.hazeKind !== 'steam_shroud') ||
      (terr.layers.liquidKind === 'water_basins')
    );
  const roughData = needsOceanRoughness ? new Uint8ClampedArray(bandPx * 4) : undefined;

  const needsCloudDeck =
    !!giant ||
    (!!terr && terr.pressureAtm >= 0.01 && (terr.preset === 'elw' || terr.preset === 'water_world' || terr.preset === 'ammonia_world' || terr.preset === 'venusian' || terr.cloudCoverage > 0.14));
  const cloudData = needsCloudDeck ? new Uint8ClampedArray(bandPx * 4) : undefined;

  const gravG = Math.max(0.03, (body.surfaceGravity ?? 9.81) / 9.80665);
  const radEarth = Math.max(0.04, (body.radius ?? 6_371_000) / 6_371_000);
  const comp = terr?.comp ?? { Rock: 0.7, Metal: 0.2, Ice: 0.1 };
  const tempK = body.surfaceTemperature ?? 260;
  const pressureAtm = (body.surfacePressure ?? 0) / 101325;
  const massEarth = body.mass && body.mass > 0 ? body.mass : Math.pow(radEarth, 3.2);
  // Warm water-ice crusts (>95 K) undergo viscous relaxation (flattening craters like Ganymede palimpsests);
  // cryogenic ice (<65 K) stays brittle and granite-hard.
  const iceRelax = 1 - comp.Ice * smoothstep((tempK - 95) / 115) * 0.34;
  // Atmospheric wind/aeolian erosion smoothly rounds sharp micrometeorite crags as pressure rises (>=0.03 atm)
  const atmoNormalSmooth =
    1 -
    smoothstep((Math.log10(Math.max(0.01, pressureAtm)) - Math.log10(0.03)) / (Math.log10(8.0) - Math.log10(0.03))) *
      0.42;
  // Mass/radius radiogenic heat retention (A/V = 3/R): heavy >0.35 M⊕ worlds resurface & soften ancient jagged topography
  const radiogenicSmooth =
    1 -
    smoothstep((Math.log10(Math.max(0.02, massEarth)) - Math.log10(0.35)) / (Math.log10(6.0) - Math.log10(0.35))) *
      0.24;

  // Buoyant Density-Differentiated Surface Ice Crust:
  // Iron (~7.9 g/cm³) sinks to core, rock (~3.3 g/cm³) forms mantle, water ice (~0.93 g/cm³) FLOATS to the surface!
  // E.g. 11% bulk ice by mass -> ~35% by volume -> a ~240 km global ice shell with dark rocky outcrops poking through!
  const volIceDenom = comp.Ice / 0.93 + comp.Rock / 3.3 + comp.Metal / 7.9;
  const iceVolFrac = volIceDenom > 0 ? (comp.Ice / 0.93) / volIceDenom : 0;
  const coldIceStable = 1 - smoothstep((tempK - 215) / 55);
  const buoyantIceShell = smoothstep((iceVolFrac - 0.05) / 0.28) * coldIceStable;

  const dna = buildBodyNoiseDNA(systemAddress, body, comp, pressureAtm);

  // Real planetary geomorphology:
  // - Maximum mountain height H_max ≈ σ_y / (ρ·g) -> fractional orbital relief scales inversely with (g · R)
  // - Modulated by atmospheric wind erosion, radiogenic resurfacing, warm-ice relaxation, AND unique per-world geological DNA!
  // - Gravity-regime impact craters scale smaller & shallower on heavy high-G worlds (D, d ∝ g^-1/4, D_t ∝ 1/g)
  const terrainFreqScale = Math.max(0.68, Math.min(1.65, 0.78 + Math.pow(radEarth, 0.28) * 0.22 + Math.log10(gravG + 0.5) * 0.42));
  const isostasyRelief = Math.max(0.38, Math.min(1.42, Math.pow(gravG, -0.14) * Math.pow(radEarth, -0.04) * iceRelax * radiogenicSmooth * (0.76 + dna.reliefDnaMult * 0.24)));
  const gravNormMult = Math.max(0.24, Math.min(1.48, Math.pow(gravG, -0.22) * Math.pow(radEarth, -0.06) * iceRelax * atmoNormalSmooth * radiogenicSmooth * dna.reliefDnaMult));
  const craterRadScale = Math.max(0.48, Math.min(1.28, Math.pow(gravG, -0.16) * Math.pow(radEarth, -0.14)));
  const craterDepthScale = Math.max(0.38, Math.min(1.25, Math.pow(gravG, -0.22) * iceRelax * atmoNormalSmooth));
  const complexCraterThresh = Math.max(0.055, Math.min(0.20, 0.12 / Math.pow(gravG, 0.38)));

  // Deterministic impact craters (gravity-scaled size & depth + per-world geological age variance!)
  const craters: { cx: number; cy: number; cz: number; r: number; depth: number }[] = [];
  if (terr && terr.craterScale > 0.05) {
    const rand = seededRand(seed + 777);
    const craterCount = Math.max(0, Math.round((4 + terr.craterScale * 26) * dna.craterDnaMult));
    for (let i = 0; i < craterCount; i++) {
      const u = rand() * 2 - 1;
      const th = rand() * Math.PI * 2;
      const sr = Math.sqrt(1 - u * u);
      craters.push({
        cx: sr * Math.cos(th),
        cy: u,
        cz: sr * Math.sin(th),
        r: (0.07 + Math.pow(rand(), 2.2) * 0.24) * craterRadScale,
        depth: (0.35 + rand() * 0.55) * craterDepthScale
      });
    }
  }

  // Rossby-scaled deterministic storm ovals for Giant atmospheres
  const rotHrsRaw = body.rotationPeriod ? Math.abs(body.rotationPeriod) / 3600 : 18;
  const rossbySpin = Math.max(0, Math.min(1, (36 - Math.min(36, rotHrsRaw)) / 30));
  const giantLonFreq = 3.2 + rossbySpin * 2.2;
  const storms: { cx: number; cy: number; cz: number; rx: number; ry: number }[] = [];
  if (giant) {
    const rand = seededRand(seed + 991);
    const count = Math.max(1, Math.min(7, Math.round(1 + rossbySpin * 5 + (rand() - 0.5) * 1.4)));
    for (let i = 0; i < count; i++) {
      const lat = (rand() - 0.5) * 1.12;
      const lon = rand() * Math.PI * 2;
      const rxBase = (0.24 - rossbySpin * 0.11) * (0.75 + rand() * 0.55);
      storms.push({
        cx: Math.cos(lat) * Math.cos(lon),
        cy: Math.sin(lat),
        cz: Math.cos(lat) * Math.sin(lon),
        rx: rxBase,
        ry: rxBase * (0.42 + rand() * 0.14)
      });
    }
  }

  const coriolisFactor = terr?.isTidallyLocked ? 0.14 : Math.max(0.14, Math.min(1.0, 24 / Math.max(4, rotHrsRaw)));
  const cloudLonFreq = 3.8 + coriolisFactor * 1.4;
  const cloudLatFreq = 3.6 + coriolisFactor * 5.8;
  const tidalFlex = Math.max(0, Math.min(1, ((terr?.tidalHeatingK ?? 0) / 80) + (body.eccentricity ?? 0) * 2.2));
  const europaLineaeFreq = 5.2 + tidalFlex * 4.4;
  const europaLineaeThresh = 0.78 - tidalFlex * 0.10;

  // Scale high-frequency 4K micro-relief cleanly with resolution (gentle on 256px thumbnails, razor-sharp on 2K/4K!)
  const microResFade = smoothstep((w - 256) / 1024);
  const aeolianCos = Math.cos(dna.aeolianAngle);
  const aeolianSin = Math.sin(dna.aeolianAngle);
  const rockCold: RGB = [118, 122, 130];
  const rockMid: RGB = [152, 126, 104];
  const rockHot: RGB = [132, 86, 64];
  const rockCharred: RGB = [86, 60, 52];
  const rockCol: RGB =
    tempK < 260
      ? mixRgb(rockCold, rockMid, smoothstep((tempK - 110) / 150))
      : tempK < 650
        ? mixRgb(rockMid, rockHot, smoothstep((tempK - 360) / 290))
        : mixRgb(rockHot, rockCharred, smoothstep((tempK - 650) / 480));
  // Continuous metallic regolith tint blending smoothly with Metal% (zero binary cliff at 45% Metal!)
  const metalBlendW = terr ? smoothstep((terr.layers.metalFrac - 0.18) / 0.55) : 0;
  const metalCol: RGB = mixRgb(
    mixRgb([118, 114, 120], [108, 86, 78], smoothstep((tempK - 520) / 550)),
    mixRgb([168, 152, 142], [136, 106, 94], smoothstep((tempK - 520) / 550)),
    metalBlendW
  );
  const iceCol: RGB = mixRgb([218, 236, 250], [194, 212, 224], smoothstep((tempK - 150) / 130));
  const compBase = mixRgb(mixRgb(rockCol, metalCol, Math.min(1, comp.Metal * 1.4)), iceCol, Math.min(1, comp.Ice * 1.15));

  // Precompute true Planck blackbody magma colors for incandescent lava worlds (1,300 K red-orange -> 2,500 K gold -> 5,000 K solar-white -> 9,000 K blue-white!)
  const moltenOceanT = !isGasGiant ? smoothstep((tempK - 1800) / 1600) : 0;
  const lavaHotBb: RGB = !isGasGiant && tempK >= 1000 ? blackbodyKelvinToRgb(Math.max(1350, Math.min(12000, tempK * 1.04))) : [255, 108, 22];
  const lavaWarmBb: RGB = !isGasGiant && tempK >= 1000 ? blackbodyKelvinToRgb(Math.max(1050, Math.min(9500, tempK * 0.74))) : [220, 68, 16];

  const cosLonArr = new Float32Array(w);
  const sinLonArr = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const lon = (x / w) * Math.PI * 2;
    cosLonArr[x] = Math.cos(lon);
    sinLonArr[x] = Math.sin(lon);
  }

  for (let y = haloStart; y < haloEnd; y++) {
    const v = (y + 0.5) / h;
    const lat = (0.5 - v) * Math.PI;
    const absLat = Math.abs(lat) / (Math.PI * 0.5);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    const haloRowOff = (y - haloStart) * w;
    const inBand = y >= clampedStart && y < clampedEnd;
    const bandRowOff = inBand ? (y - clampedStart) * w : 0;

    for (let x = 0; x < w; x++) {
      const sx = cosLat * cosLonArr[x];
      const sy = sinLat;
      const sz = cosLat * sinLonArr[x];

      let rgb: RGB = [140, 140, 140];
      let elev = 0.5;
      let lavaGlow = 0;
      let lavaRgb: RGB = [255, 108, 22];
      let surfRough = 0.85;
      let cloudAlpha = 0;
      let cloudRgb: RGB = [248, 251, 255];

      if (giant) {
        const gp = giant.palette;
        const gt = giant.preset;
        // Pass 1 (Fluid DNA): Domain-warped Kelvin-Helmholtz shear eddy field + multi-harmonic Rossby jet profile!
        const eddyQ = fbm3(sx * dna.giantEddyWarpFreq, sy * (giant.bandFreq * 1.45), sz * dna.giantEddyWarpFreq, dna.dnaSeed + 19, 3) - 0.5;
        const wSx = sx + eddyQ * dna.giantEddyWarpAmp;
        const wSz = sz - eddyQ * dna.giantEddyWarpAmp;
        const turb = fbm3(wSx * giantLonFreq, sy * (giant.bandFreq * 1.15), wSz * giantLonFreq, seed, 4) - 0.5;
        const fineEddy = microResFade > 0.05
          ? (fbm3(wSx * (giantLonFreq * 2.8), sy * (giant.bandFreq * 3.8), wSz * (giantLonFreq * 2.8), dna.dnaSeed + 431, 2) - 0.5) * 0.18 * microResFade
          : 0;
        elev = 0.5 + turb * 0.12 + fineEddy * 0.22;

        if (inBand) {
          const bandCoord = sy * giant.bandFreq + turb * giant.turbAmp;
          // Multi-harmonic zonal jet profile unique to each giant's physical DNA!
          const h1 = Math.sin(bandCoord * Math.PI * 1.35);
          const h2 = Math.sin(bandCoord * Math.PI * 2.75 + dna.giantBandPhase2) * dna.giantBandH2Amp;
          const h3 = Math.cos(bandCoord * Math.PI * 4.20 - dna.giantBandPhase2 * 0.7) * dna.giantBandH3Amp;
          const bWave = Math.max(0, Math.min(1, 0.5 + 0.5 * ((h1 + h2 + h3) / (1 + dna.giantBandH2Amp + dna.giantBandH3Amp)) + fineEddy));
          const pIdx = bWave * 2.99;
          const i0 = Math.floor(pIdx);
          const i1 = Math.min(3, i0 + 1);
          rgb = mixRgb(gp[i0], gp[i1], pIdx - i0);

          // Optional Saturnian "String of Pearls" convective white-oval necklace along a DNA-selected mid-latitude jet!
          if (dna.giantPearlCount > 0 && gt !== 'ice_uranus' && gt !== 'class_iii_clear' && gt !== 'class_iv_alkali') {
            const dLat = Math.abs(sy - dna.giantPearlLat);
            if (dLat < 0.075) {
              const lonAng = Math.atan2(sz, sx);
              const pearlWave = Math.pow(0.5 + 0.5 * Math.cos(lonAng * dna.giantPearlCount + dna.giantBandPhase2), 6);
              const latEnv = smoothstep(1 - dLat / 0.075);
              const pearl = pearlWave * latEnv * 0.42;
              if (pearl > 0.03) {
                rgb = mixRgb(rgb, gp[3], pearl);
                elev += pearl * 0.08;
              }
            }
          }

          const shearLon = giantLonFreq * 1.15;
          const shearLat = giant.bandFreq * 2.85;
          const cirrusPlume = fbm3(sx * shearLon + turb * 1.6, sy * shearLat, sz * shearLon - turb * 1.6, seed + 619, 3);
          const cirrusStreak = ridgedFbm3(sx * (shearLon * 0.72) + turb * 1.2, sy * (shearLat * 1.12), sz * (shearLon * 0.72), seed + 733, 3);

          if (gt === 'ice_neptune') {
            const cryoFrost = tempK > 0 && tempK < 64 && (gases['methane'] ?? 0) < 0.35
              ? smoothstep((64 - tempK) / 42)
              : 0;
            if (cryoFrost > 0.02) {
              const frostBase = mixRgb(gp[0], gp[1], 0.35);
              rgb = mixRgb(rgb, frostBase, cryoFrost * 0.44);
              const wispA = cirrusPlume > 0.54 ? smoothstep((cirrusPlume - 0.54) / 0.34) * 0.42 : 0;
              const streakA = cirrusStreak > 0.66 ? smoothstep((cirrusStreak - 0.66) / 0.28) * 0.55 : 0;
              const polarA = absLat > 0.54 ? smoothstep((absLat - 0.54) / 0.46) * 0.32 : 0;
              cloudAlpha = Math.min(0.62, Math.max(wispA, streakA, polarA) * cryoFrost);
              cloudRgb = mixRgb(gp[3], [238, 240, 248], 0.65);
            } else {
              const streakA = cirrusStreak > 0.68 ? smoothstep((cirrusStreak - 0.68) / 0.26) * 0.62 : 0;
              const wispA = cirrusPlume > 0.66 ? smoothstep((cirrusPlume - 0.66) / 0.26) * 0.42 : 0;
              cloudAlpha = Math.max(streakA, wispA);
              cloudRgb = mixRgb(gp[3], [232, 245, 255], 0.72);
            }
          } else if (gt === 'water_giant') {
            const warmSteam = smoothstep((tempK - 195) / 60);
            if (warmSteam > 0.05) {
              const fogBase = mixRgb(gp[0], gp[1], 0.35);
              rgb = mixRgb(rgb, fogBase, warmSteam * 0.72);
            }
            const steam = fbm3(sx * 4.5, sy * 4.5, sz * 4.5, seed + 443, 4);
            if (steam > 0.48) {
              cloudAlpha = smoothstep((steam - 0.48) / 0.38) * (0.38 + warmSteam * 0.24);
              cloudRgb = gp[3];
            }
          } else if (gt === 'class_iii_clear') {
            const smoothBase = mixRgb(gp[0], gp[1], 0.50);
            rgb = mixRgb(rgb, smoothBase, 0.56);
            if (cirrusPlume > 0.64) {
              cloudAlpha = smoothstep((cirrusPlume - 0.64) / 0.30) * (tempK < 380 ? 0.22 : 0.14);
              cloudRgb = gp[3];
            }
          } else if (gt === 'ice_uranus') {
            const cryoFrostU = tempK > 0 && tempK < 64 && (gases['methane'] ?? 0) < 0.35
              ? smoothstep((64 - tempK) / 42)
              : 0;
            const polarHood = absLat > 0.56 ? smoothstep((absLat - 0.56) / 0.44) * 0.36 : 0;
            const streakA = cirrusStreak > 0.68 ? smoothstep((cirrusStreak - 0.68) / 0.26) * (0.24 + cryoFrostU * 0.32) : 0;
            cloudAlpha = Math.max(polarHood, streakA);
            cloudRgb = cryoFrostU > 0.02 ? [238, 240, 248] : [206, 244, 248];
          } else if (gt === 'class_iv_alkali') {
            const rift = ridgedFbm3(sx * 5.2, sy * 10.5, sz * 5.2, seed + 821, 3);
            const warmFrac = Math.min(1, Math.max(0.20, (tempK - 860) / 520));
            if (rift > 0.66) {
              const heat = smoothstep((rift - 0.66) / 0.34) * warmFrac;
              lavaGlow = heat * 0.56;
              rgb = mixRgb(rgb, [168, 44, 34], heat * 0.48);
            }
            if (cirrusPlume > 0.62) {
              cloudAlpha = smoothstep((cirrusPlume - 0.62) / 0.32) * 0.20;
              cloudRgb = gp[3];
            }
          } else if (gt === 'class_v_silicate') {
            // Real Ultra-Hot Jupiter (WASP-121b / KELT-9b GCMs):
            // Supersonic wind-sheared MgSiO3 / Fe silicate cloud decks drifting over a smoothly glowing deeper
            // incandescent troposphere (soft fluid cloud windows & glowing zonal belts — never rigid lava cracks!)
            const cloudDeck = fbm3(wSx * (giantLonFreq * 1.05), sy * (giant.bandFreq * 1.45), wSz * (giantLonFreq * 1.05), seed + 709, 4);
            const cloudBreaks = fbm3(wSx * (giantLonFreq * 1.55) + turb * 1.8, sy * (giant.bandFreq * 2.15), wSz * (giantLonFreq * 1.55) - turb * 1.8, seed + 911, 4);
            const cloudOpacity = Math.max(0, Math.min(1, cloudDeck * 0.58 + bWave * 0.42));
            rgb = mixRgb(rgb, gp[3], smoothstep((cloudOpacity - 0.46) / 0.44) * 0.44);
            const ultraHot = smoothstep((tempK - 1850) / 550);
            // Deeper glowing thermal windows open smoothly wherever the upper silicate cloud deck thins out!
            const clearWindow = 1 - Math.max(0, Math.min(1, cloudOpacity * 0.55 + cloudBreaks * 0.45));
            const hotBoost = body.tidalLock === true ? (0.48 + 0.52 * Math.max(0, sx * 0.85 + sz * 0.35)) : 0.78;
            const windowThresh = 0.56 - ultraHot * 0.24;
            const thermalWindow = smoothstep((clearWindow - windowThresh) / (0.34 + ultraHot * 0.14));
            lavaGlow = Math.min(1, thermalWindow * hotBoost * (0.28 + ultraHot * 0.68));
            if (lavaGlow > 0.05) {
              const glowTint: RGB = ultraHot > 0.35 ? [255, 146, 68] : [218, 122, 128];
              rgb = mixRgb(rgb, glowTint, lavaGlow * (0.42 + ultraHot * 0.32));
            }
            if (cloudOpacity > 0.48) {
              cloudAlpha = smoothstep((cloudOpacity - 0.48) / 0.42) * 0.50;
              cloudRgb = gp[3];
            }
          } else {
            const wispThresh = gt === 'class_ii_water' ? 0.50 : 0.56;
            const maxA = gt === 'class_ii_water' ? 0.56 : giant.isSuperPuff ? 0.48 : 0.42;
            const wispA = cirrusPlume > wispThresh ? smoothstep((cirrusPlume - wispThresh) / 0.36) * maxA : 0;
            const streakA = cirrusStreak > 0.68 ? smoothstep((cirrusStreak - 0.68) / 0.26) * (maxA * 0.92) : 0;
            cloudAlpha = Math.max(wispA, streakA);
            cloudRgb = gp[3];
          }

          if (giant.isSuperPuff) rgb = mixRgb(rgb, gp[3], 0.18);

          if (gt !== 'ice_uranus' && gt !== 'class_iii_clear' && gt !== 'helium_giant') {
            for (const st of storms) {
              const d = Math.hypot(sx - st.cx, (sy - st.cy) * (st.rx / (st.ry * (0.85 + dna.giantStormAspect * 0.4))), sz - st.cz) / st.rx;
              if (d < 1) {
                const swirl = smoothstep(1 - d);
                if (gt === 'ice_neptune') rgb = mixRgb(rgb, gp[2], swirl * 0.58);
                else if (gt === 'class_iv_alkali') rgb = mixRgb(rgb, [28, 18, 34], swirl * 0.65);
                else {
                  rgb = mixRgb(rgb, gp[1], swirl * 0.65);
                  rgb = mixRgb(rgb, gp[3], swirl * swirl * 0.35);
                }
              }
            }
          }

          // Subtle physical-DNA chromophore individuality (bounded ±9 RGB so Sudarsky spectral accuracy stays intact!)
          rgb = tintRgb(rgb, dna.giantChromophoreDelta[0], dna.giantChromophoreDelta[1], dna.giantChromophoreDelta[2]);
        }
      } else if (terr) {
        const L = terr.layers;
        const tp = terr.preset;

        // Pass 1 (Crustal Tectonic DNA): Domain-warped continental & ridge synthesis driven by mass/gravity/core!
        const warpX = fbm3(sx * dna.warpFreq + 1.3, sy * dna.warpFreq, sz * dna.warpFreq - 0.9, dna.dnaSeed + 71, 2) - 0.5;
        const warpY = fbm3(sx * dna.warpFreq - 2.1, sy * dna.warpFreq + 1.7, sz * dna.warpFreq + 0.4, dna.dnaSeed + 149, 2) - 0.5;
        const wSx = sx + warpX * dna.warpAmp;
        const wSy = sy + warpY * (dna.warpAmp * 0.72);
        const wSz = sz - warpX * dna.warpAmp;

        const baseFreq = (L.liquidKind === 'water_elw' ? 2.6 : 3.4) * terrainFreqScale * dna.continentFreqMult;
        const ridgeFreq = 6.2 * terrainFreqScale * (0.9 + (dna.continentFreqMult - 0.82) * 0.5);
        const baseNoise = fbm3(wSx * baseFreq, wSy * baseFreq, wSz * baseFreq, seed, L.liquidKind === 'water_elw' ? 5 : 4);
        const detailNoise = fbm3(sx * (8.4 * terrainFreqScale), sy * (8.4 * terrainFreqScale), sz * (8.4 * terrainFreqScale), seed + 173, 3);
        const ridges = ridgedFbm3(wSx * ridgeFreq, wSy * ridgeFreq, wSz * ridgeFreq, seed + 331, 3);
        elev = L.liquidKind === 'water_elw'
          ? baseNoise
          : baseNoise * (1 - dna.ridgeWeight) + ridges * dna.ridgeWeight;

        // Pass 2a (Geomorphology): Optional sedimentary / cryo-glacial terraced strata + wind-carved aeolian dunes
        if (dna.terraceStrength > 0.01 && L.liquidKind !== 'water_elw' && L.liquidKind !== 'water_ocean') {
          const stp = dna.terraceSteps;
          const terraced = (Math.floor(elev * stp) + smoothstep((elev * stp) % 1)) / stp;
          elev = lerp(elev, terraced, dna.terraceStrength);
        }
        const isOpaqueShroud = L.hazeKind === 'venus_shroud' || L.hazeKind === 'titan_tholin' || L.hazeKind === 'cryo_shroud' || L.hazeKind === 'steam_shroud';
        if (dna.aeolianWeight > 0.01 && L.liquidKind === 'none' && !isOpaqueShroud) {
          const duneCoord = (sx * aeolianCos + sz * aeolianSin) * 18.0 + sy * 6.0 + detailNoise * 3.2;
          const duneWave = Math.sin(duneCoord * Math.PI);
          elev += duneWave * dna.aeolianWeight * 0.045;
        }

        // Pass 2b (4K High-Frequency Micro-Relief baked into Sobel Normal Map — crags, scree & fine surface grit!)
        // Atmospheric wind erosion smoothly softens sharp micrometeorite grit on high-pressure worlds.
        if (microResFade > 0.02 && L.liquidKind !== 'water_ocean' && !isOpaqueShroud) {
          const mf = dna.microFreq * terrainFreqScale;
          const mFbm = fbm3(sx * mf, sy * mf, sz * mf, dna.dnaSeed + 509, 2) - 0.5;
          const mRidge = ridgedFbm3(sx * (mf * 0.78), sy * (mf * 0.78), sz * (mf * 0.78), dna.dnaSeed + 613, 2) - 0.42;
          const microVal = lerp(mFbm, mRidge, dna.microRidgeMix);
          elev += microVal * dna.microAmp * microResFade * atmoNormalSmooth;
        }

        // Pass 2c (Deterministic Geomorphology Archetypes: Flood Plains, Deep Chasms, Sinuous Channels & Cooling Scarps!)
        let plainMask = 0;
        let chasmMask = 0;
        if (L.liquidKind === 'none' && !isOpaqueShroud) {
          // 1) Resurfaced Flat Flood-Basalt / Maria Plains: smoothly levels basins below plainFloodLevel
          if (dna.plainFloodLevel > 0.05 && elev < dna.plainFloodLevel) {
            const depthRatio = smoothstep((dna.plainFloodLevel - elev) / 0.16);
            plainMask = depthRatio;
            const flatShelf = dna.plainFloodLevel - (dna.plainFloodLevel - elev) * 0.18;
            elev = lerp(elev, flatShelf, depthRatio * 0.88);
          }

          // 2) Deep Tectonic Chasms / Valles Marineris / Miranda Chasmata: dramatic cliff-walled rifts
          if (dna.chasmStrength > 0.05) {
            const cf = dna.chasmFreq * terrainFreqScale;
            const chasmField = fbm3(wSx * cf + 3.1, wSy * cf - 1.7, wSz * cf + 2.4, dna.dnaSeed + 2011, 3);
            const chasmRegion = smoothstep((fbm3(sx * 1.4 - 0.8, sy * 1.4 + 1.2, sz * 1.4, dna.dnaSeed + 2063, 2) - 0.42) / 0.24);
            const distToRift = Math.abs(chasmField - 0.50);
            const riftWidth = 0.022 + dna.chasmStrength * 0.024;
            if (distToRift < riftWidth && chasmRegion > 0.05) {
              const wallProfile = 1 - smoothstep(distToRift / riftWidth);
              chasmMask = wallProfile * chasmRegion * dna.chasmStrength;
              elev -= chasmMask * 0.26;
            }
          }

          // 3) Sinuous Channels, Valley Networks & Lava/Cryo Rilles etched cleanly into the normal map
          if (dna.channelStrength > 0.05) {
            const chF = dna.channelFreq * terrainFreqScale;
            const chWave = Math.abs(fbm3(wSx * chF - 1.9, wSy * chF + 2.6, wSz * chF - 0.5, dna.dnaSeed + 2129, 3) - 0.50);
            const chMask = (1 - smoothstep(chWave / 0.022)) * smoothstep((detailNoise - 0.32) / 0.35);
            if (chMask > 0.02) {
              elev -= chMask * dna.channelStrength * 0.13;
              chasmMask = Math.max(chasmMask, chMask * dna.channelStrength * 0.45);
            }
          }

          // 4) Mercury-Style Compressional Core-Cooling Lobate Thrust Scarps (asymmetric fault step-cliffs!)
          if (dna.scarpStrength > 0.05) {
            const sf = dna.scarpFreq * terrainFreqScale;
            const scarpVal = fbm3(wSx * sf + 4.3, wSy * sf + 0.9, wSz * sf - 2.7, dna.dnaSeed + 2207, 3);
            const stepCliff = smoothstep((scarpVal - 0.48) / 0.045) - 0.5;
            elev += stepCliff * dna.scarpStrength * 0.11;
          }
        }

        // Pass 3 (Impact Craters): Multi-morphology bowls + rim walls + central rebound peaks + bright ejecta rays!
        let ejectaBoost = 0;
        if (L.craterDensity > 0.05) {
          for (const cr of craters) {
            const dx = sx - cr.cx;
            const dy = sy - cr.cy;
            const dz = sz - cr.cz;
            const d = Math.hypot(dx, dy, dz) / cr.r;
            if (d < 1.55) {
              if (d < 0.84) {
                elev -= smoothstep(1 - d / 0.84) * cr.depth * 0.34;
                // Simple-to-complex impact transition (D_t ∝ 1/g): higher gravity triggers central rebound peaks at smaller diameters!
                if (cr.r > complexCraterThresh && d < 0.24) {
                  elev += smoothstep(1 - d / 0.24) * cr.depth * 0.14 * dna.craterCentralPeak;
                }
              } else if (d < 1.22) {
                const rim = Math.max(0, 1 - Math.abs(d - 0.96) / 0.24);
                elev += rim * cr.depth * 0.18;
                ejectaBoost = Math.max(ejectaBoost, rim * cr.depth * 0.24);
              } else if (cr.r > 0.13 && dna.craterRayIntensity > 0.2) {
                // Radial rayed ejecta streaks extending past the rim on fresh craters
                const rayAng = Math.atan2(dy, dx + dz * 0.7);
                const rayMask = Math.pow(0.5 + 0.5 * Math.sin(rayAng * 7.0 + cr.cx * 19.0), 4);
                const rayFade = smoothstep(1 - (d - 1.22) / 0.33);
                ejectaBoost = Math.max(ejectaBoost, rayMask * rayFade * cr.depth * 0.22 * dna.craterRayIntensity);
              }
            }
          }
        }
        elev = Math.max(0, Math.min(1, elev));

        const isAirlessRegolith = terr.pressureAtm < 0.002 && L.ferricRust < 0.05;
        const rockTone: RGB = isAirlessRegolith
          ? (tempK < 520 ? [116, 114, 112] : [86, 68, 62])
          : mixRgb(
              tempK < 180 ? [98, 91, 86] : tempK < 580 ? [126, 108, 94] : [82, 60, 52],
              compBase,
              0.38
            );
        const metalTone: RGB = mixRgb([124, 116, 112], compBase, 0.35);
        const iceTone: RGB = [208, 224, 238];
        let rockCrustMid: RGB = mixRgb(rockTone, metalTone, Math.min(1, L.metalFrac * 1.45));
        if (L.ferricRust > 0.02) rockCrustMid = mixRgb(rockCrustMid, [184, 98, 64], L.ferricRust);
        // Pass 4: Geochemistry-bounded per-world mineralogical nuance (keeps each world subtly distinct!)
        rockCrustMid = tintRgb(rockCrustMid, dna.mineralDelta[0], dna.mineralDelta[1], dna.mineralDelta[2]);

        // Differentiated Ice Shell vs. Exposed Rocky Outcrops:
        // On cold differentiated worlds with buoyant ice (e.g. Rocky Ice Worlds at 10-40% bulk ice -> 30-70% volume!),
        // light 0.93 g/cm³ water ice floats to form a bright frosted crust while darker silicate rock massifs & deep
        // impact basins poke through proportionally to the world's non-ice rock+metal fraction!
        const rockBulk = Math.max(0, 1 - L.iceFrac);
        const outcropField =
          fbm3(wSx * 4.6 + 2.3, wSy * 4.6 - 1.1, wSz * 4.6 + 0.7, seed + 1907, 3) * 0.58 +
          ridges * 0.24 +
          (1 - elev) * 0.18;
        const outcropThresh = 0.76 - rockBulk * 0.24;
        const outcropMask =
          buoyantIceShell > 0.02 && rockBulk > 0.22
            ? smoothstep((outcropField - outcropThresh) / 0.17) * smoothstep((rockBulk - 0.20) / 0.45)
            : 0;
        const localIceCover = Math.max(0, Math.min(1, buoyantIceShell * (1 - outcropMask * 0.88)));

        let crustMid: RGB = mixRgb(rockCrustMid, tintRgb(iceTone, dna.mineralDelta[0] * 0.45, dna.mineralDelta[1] * 0.45, dna.mineralDelta[2] * 0.45), localIceCover);

        const rockHigh: RGB =
          L.ferricRust > 0.5 ? [222, 148, 102] :
          L.metalFrac >= 0.45 ? [192, 178, 164] :
          mixRgb(rockCrustMid, [174, 166, 158], 0.42);
        const rockLow: RGB =
          L.ferricRust > 0.5 ? [88, 52, 44] :
          mixRgb(rockCrustMid, [42, 38, 38], 0.55);
        const iceHigh: RGB = [240, 246, 252];
        const iceLow: RGB = [166, 186, 204];
        const crustHigh: RGB = mixRgb(rockHigh, iceHigh, localIceCover);
        const crustLow: RGB = mixRgb(rockLow, iceLow, localIceCover);

        rgb = elev > 0.52
          ? mixRgb(crustMid, crustHigh, (elev - 0.52) / 0.48)
          : mixRgb(crustLow, crustMid, elev / 0.52);
        // Subtle darker basaltic mare flooding & shadowed canyon-floor strata for geomorphology archetypes
        if (plainMask > 0.02) {
          const mareTint: RGB = localIceCover > 0.5 ? mixRgb(crustMid, [186, 204, 220], 0.45) : mixRgb(crustLow, [48, 46, 50], 0.35);
          rgb = mixRgb(rgb, mareTint, plainMask * 0.32);
        }
        if (chasmMask > 0.02) {
          rgb = mixRgb(rgb, crustLow, chasmMask * 0.52);
        }
        if (ejectaBoost > 0.02) rgb = mixRgb(rgb, crustHigh, ejectaBoost * 0.55);

        if (L.plutoTholin > 0.02 || L.nitrogenGlaciers > 0.02) {
          // Smooth continuous cryogenic N2-ice convection glaciers (Sputnik Planitia cells) + optional CH4 crimson tholin stain:
          // - Pure 100% N2 worlds (plutoTholin = 0): clean pale frosted water-ice uplands + bright ivory polygonal N2 basins!
          // - CH4 + N2 worlds (plutoTholin > 0, e.g. Pluto): dark crimson-ochre Cthulhu Macula tholin uplands + polygonal N2 heart!
          const glacierBlend = smoothstep(Math.max(L.plutoTholin, L.nitrogenGlaciers) / 0.82);
          const tholinStain = smoothstep(L.plutoTholin / 0.72);
          const basinField =
            fbm3(wSx * 2.4, wSy * 2.4, wSz * 2.4, seed, 4) +
            (detailNoise - 0.5) * 0.16;
          const basinT = smoothstep((basinField - 0.47) / 0.15);

          // Rugged crimson-ochre Cthulhu Macula tholin uplands ONLY when CH4 carbon photolysis is present;
          // pure N2 worlds keep their natural pale frosted water-ice highlands!
          const tholinBase = mixRgb([72, 42, 36], [154, 106, 84], smoothstep(basinField / 0.54));
          const ch4Crest = smoothstep((ridges - 0.62) / 0.28) * 0.42;
          const crimsonUplandCol = mixRgb(tholinBase, [208, 194, 182], ch4Crest);
          const uplandCol = mixRgb(rgb, crimsonUplandCol, tholinStain);
          const uplandElev = lerp(elev, 0.52 + detailNoise * 0.30 + ridges * 0.14, Math.max(tholinStain, 0.35));

          let cryoRgb: RGB = uplandCol;
          let cryoElev = uplandElev;
          if (basinT > 0.01) {
            const poly = voronoiCell3(sx * 11.5, sy * 11.5, sz * 11.5, dna.dnaSeed + 1871);
            const trough = smoothstep((0.15 - poly.edge) / 0.13);
            const cellDome = smoothstep((0.55 - poly.f1) / 0.45);
            const nitrogenPlain = mixRgb(
              tholinStain > 0.1 ? [206, 198, 188] : [206, 214, 216],
              tholinStain > 0.1 ? [244, 239, 230] : [238, 244, 246],
              Math.max(0, Math.min(1, 0.35 + cellDome * 0.55 - trough * (tholinStain > 0.1 ? 0.42 : 0.26)))
            );
            const plainElev = 0.30 + cellDome * 0.055 - trough * 0.055 + detailNoise * 0.04;

            const shoreBand = 4.0 * basinT * (1.0 - basinT);
            const shoreMountain = shoreBand * smoothstep((ridges - 0.46) / 0.32);
            const shoreCol: RGB = mixRgb([172, 180, 186], [176, 152, 136], tholinStain);
            const blended = mixRgb(uplandCol, nitrogenPlain, basinT);
            cryoRgb = shoreMountain > 0.05
              ? mixRgb(blended, shoreCol, shoreMountain * 0.65)
              : blended;
            cryoElev = lerp(uplandElev, plainElev, basinT) + shoreMountain * 0.16;
          }
          if (ejectaBoost > 0.02) cryoRgb = mixRgb(cryoRgb, [232, 236, 238], ejectaBoost * 0.45);
          rgb = mixRgb(rgb, cryoRgb, glacierBlend);
          elev = lerp(elev, cryoElev, glacierBlend);
        }

        if (L.tectonicRifts > 0.08) {
          const lineae = ridgedFbm3(sx * europaLineaeFreq, sy * europaLineaeFreq, sz * europaLineaeFreq, seed + 641, 3);
          const fineCracks = ridgedFbm3(sx * (europaLineaeFreq * 1.8), sy * (europaLineaeFreq * 1.8), sz * (europaLineaeFreq * 1.8), seed + 919, 2);
          const isActiveTidalIce = L.volcKind === 'cryo' || L.tectonicRifts > 0.32;
          if (lineae > europaLineaeThresh) {
            const t = smoothstep((lineae - europaLineaeThresh) / (1 - europaLineaeThresh)) * L.tectonicRifts;
            // Cryo-volcanic: fresh icy cyan; active tidally flexed Europa: hydrated-salt ochre; cold dead moon: pale slate-ice scarps
            const lineCol: RGB =
              L.volcKind === 'cryo'
                ? [125, 230, 252]
                : isActiveTidalIce
                  ? [142, 92, 72]
                  : [150, 158, 168];
            rgb = mixRgb(rgb, lineCol, t * (isActiveTidalIce ? 0.78 : 0.48));
            elev = Math.max(0, elev - t * 0.16);
          }
          if (isActiveTidalIce && fineCracks > europaLineaeThresh + 0.08) {
            rgb = mixRgb(rgb, [165, 243, 252], smoothstep((fineCracks - (europaLineaeThresh + 0.08)) / (1 - (europaLineaeThresh + 0.08))) * L.tectonicRifts * 0.50);
          }
        }

        if (L.volcKind === 'sulfur') {
          const mottling = fbm3(sx * 4.5, sy * 4.5, sz * 4.5, seed, 4);
          const sulfurPlume = fbm3(sx * 9.0, sy * 9.0, sz * 9.0, seed + 271, 3);
          const sulfPal: RGB = mottling > 0.56
            ? mixRgb([218, 198, 76], [244, 232, 132], (mottling - 0.56) / 0.44)
            : mottling > 0.34
              ? mixRgb([184, 114, 42], [218, 198, 76], (mottling - 0.34) / 0.22)
              : mixRgb([124, 54, 30], [184, 114, 42], mottling / 0.34);
          rgb = mixRgb(rgb, mixRgb(sulfPal, [238, 228, 198], Math.max(0, sulfurPlume - 0.66) * 0.7), L.volcStrength);
          const vent = ridgedFbm3(sx * 8.0, sy * 8.0, sz * 8.0, seed + 887, 3);
          if (vent > 0.82) {
            lavaGlow = smoothstep((vent - 0.82) / 0.18);
            rgb = mixRgb([28, 22, 22], [255, 112, 24], lavaGlow * 0.85);
          }
        } else if (L.volcKind === 'magma_major') {
          const cracks = ridgedFbm3(sx * 7.2, sy * 7.2, sz * 7.2, seed + 887, 3);
          const broadPool = fbm3(sx * 2.4, sy * 2.4, sz * 2.4, seed + 353, 3);
          if (moltenOceanT > 0.02) {
            // Super-heated >1,800 K -> 3,400+ K Planck blackbody magma ocean:
            // Above ~3,200 K silicate & iron crusts completely melt/vaporize into a boiling star-hot convective furnace!
            const convCells = fbm3(wSx * 4.4, wSy * 4.4, wSz * 4.4, seed + 617, 4);
            const hotUpwell = smoothstep((convCells * 0.62 + cracks * 0.38 - (0.58 - moltenOceanT * 0.42)) / 0.36);
            const crustRaft = (1 - moltenOceanT) * smoothstep((broadPool - 0.34) / 0.30);
            const oceanCol = mixRgb(lavaWarmBb, lavaHotBb, hotUpwell);
            const slagCol = mixRgb([36, 26, 26], lavaWarmBb, moltenOceanT * 0.65);
            const localCol = mixRgb(oceanCol, slagCol, crustRaft * 0.82);
            const localGlow = Math.max(0.28 * moltenOceanT, (1 - crustRaft * 0.78) * (0.48 + hotUpwell * 0.52));
            rgb = mixRgb(rgb, localCol, 0.35 + moltenOceanT * 0.65);
            lavaGlow = Math.max(lavaGlow, localGlow * Math.max(L.volcStrength, moltenOceanT));
            lavaRgb = mixRgb(lavaWarmBb, lavaHotBb, hotUpwell);
            elev = lerp(elev, 0.46 + convCells * 0.12, moltenOceanT);
          } else {
            if (tp === 'lava_world' || tempK >= 950) {
              rgb = mixRgb(rgb, mixRgb([34, 28, 30], [78, 56, 50], baseNoise), 0.78);
            } else {
              rgb = mixRgb(rgb, [46, 40, 40], smoothstep((0.46 - broadPool) / 0.32) * 0.45);
            }
            const lavaThresh = tempK > 1600 ? 0.62 : tempK > 950 ? 0.72 : 0.79;
            if (cracks > lavaThresh || (tempK > 1500 && broadPool < 0.32)) {
              const crackGlow = cracks > lavaThresh ? smoothstep((cracks - lavaThresh) / (1 - lavaThresh)) : 0;
              const poolGlow = tempK > 1500 && broadPool < 0.32 ? smoothstep((0.32 - broadPool) / 0.25) * 0.85 : 0;
              lavaGlow = Math.max(crackGlow, poolGlow) * L.volcStrength;
              lavaRgb = mixRgb(lavaWarmBb, lavaHotBb, lavaGlow);
              rgb = mixRgb(rgb, lavaRgb, lavaGlow);
            }
          }
        } else if (L.volcKind === 'magma_minor') {
          const mare = fbm3(sx * 2.9, sy * 2.9, sz * 2.9, seed + 353, 4);
          if (mare < 0.42) {
            const mareT = smoothstep((0.42 - mare) / 0.28) * 0.42;
            rgb = mixRgb(rgb, [64, 58, 56], mareT);
            elev = Math.max(0, elev - mareT * 0.14);
          }
          if (tempK >= 420) {
            const hotCrack = ridgedFbm3(sx * 7.8, sy * 7.8, sz * 7.8, seed + 887, 3);
            if (hotCrack > 0.87) {
              lavaGlow = smoothstep((hotCrack - 0.87) / 0.13) * 0.55;
              rgb = mixRgb(rgb, [242, 104, 28], lavaGlow * 0.75);
            }
          }
        } else if (L.volcKind === 'cryo' || L.volcKind === 'vapour') {
          const vent = ridgedFbm3(sx * 8.2, sy * 8.2, sz * 8.2, seed + 919, 3);
          if (vent > 0.82) {
            const depositCol: RGB = L.volcKind === 'cryo' ? [204, 240, 252] : [224, 218, 206];
            rgb = mixRgb(rgb, depositCol, smoothstep((vent - 0.82) / 0.18) * L.volcStrength * 0.65);
          }
        }

        if (L.liquidKind === 'water_elw') {
          const coolWet = smoothstep((312 - tempK) / 76);
          const seaLevel = Math.max(0.39, Math.min(0.60, 0.43 + coolWet * 0.11 + Math.min(0.08, comp.Ice * 0.25)));
          const coastMargin = 0.016;
          const landMask = smoothstep((baseNoise - (seaLevel - coastMargin * 0.4)) / (coastMargin * 1.4));

          // Beer-Lambert ocean bathymetry: deep cobalt abyss -> mid ocean -> shallow turquoise continental shelf
          const depthRatio = Math.max(0, Math.min(1, baseNoise / Math.max(0.01, seaLevel)));
          const shelfT = smoothstep((depthRatio - 0.80) / 0.20);
          const oceanDeep = mixRgb([10, 34, 82], [22, 86, 146], Math.pow(depthRatio, 1.85));
          const oceanCol = mixRgb(oceanDeep, [48, 154, 178], shelfT * 0.72);

          if (landMask <= 0.005) {
            rgb = oceanCol;
            elev = 0.25;
            // Cox-Munk orbital wave-slope roughness (~0.30 gives realistic silky orbital sun-glint instead of tiny billiard dots!)
            surfRough = 0.30;
          } else {
            const landH = Math.max(0, Math.min(1, (baseNoise - seaLevel) / Math.max(0.01, 1 - seaLevel)));
            // Hadley-cell atmospheric circulation biomes:
            // ITCZ rainforest (0-18°) -> subtropical descending desert belt (~18-34°) -> temperate forest -> subpolar tundra
            const moisture = detailNoise * 0.65 + fbm3(sx * 4.6, sy * 4.6, sz * 4.6, dna.dnaSeed + 1907, 3) * 0.35;
            const subtropicalBelt = Math.exp(-Math.pow((absLat - 0.41) / 0.19, 2.0));
            const aridity = Math.max(0, Math.min(1, subtropicalBelt * 0.85 + (0.52 - moisture) * 0.85 - Math.max(0, absLat - 0.65) * 0.7));
            const rainforestCol: RGB = [28, 96, 52];
            const temperateCol: RGB = [48, 108, 60];
            const desertCol: RGB = [194, 166, 114];
            const tundraCol: RGB = [118, 124, 102];

            let vegCol = mixRgb(rainforestCol, temperateCol, smoothstep((absLat - 0.22) / 0.32));
            vegCol = mixRgb(vegCol, tundraCol, smoothstep((absLat - 0.62) / 0.24));
            const biome = mixRgb(vegCol, desertCol, smoothstep((aridity - 0.28) / 0.45) * 0.82);

            // Coastal sandy / alluvial beach transition right at landMask 0.2..0.85
            const beachBand = smoothstep((0.12 - landH) / 0.12) * (1 - smoothstep((absLat - 0.65) / 0.2));
            let landCol = mixRgb(biome, [182, 168, 132], beachBand * 0.45);

            // Exposed granite crags & orographic alpine snowlines on tall mountain peaks
            const mountainH = Math.max(0, Math.min(1, landH * 0.78 + ridges * 0.28));
            if (mountainH > 0.56) {
              const rockT = smoothstep((mountainH - 0.56) / 0.26);
              landCol = mixRgb(landCol, [126, 120, 114], rockT);
              const snowElevThresh = Math.max(0.58, 0.86 - absLat * 0.32);
              if (mountainH > snowElevThresh) {
                const alpineSnow = smoothstep((mountainH - snowElevThresh) / 0.14);
                landCol = mixRgb(landCol, [238, 246, 254], alpineSnow * 0.88);
              }
            }

            rgb = mixRgb(oceanCol, landCol, landMask);
            elev = lerp(0.25, 0.44 + landH * 0.46 + ridges * 0.12, landMask);
            surfRough = lerp(0.30, 0.88, landMask);
          }
        } else if (L.liquidKind === 'water_ocean') {
          const wave = fbm3(sx * 3.5, sy * 3.5, sz * 3.5, seed, 4);
          rgb = mixRgb([12, 56, 116], [38, 148, 208], wave);
          elev = 0.35 + wave * 0.1;
          surfRough = 0.31;
        } else if (L.liquidKind === 'ammonia') {
          const amFreq = 3.0 * terrainFreqScale;
          const cont = fbm3(wSx * amFreq, wSy * amFreq, wSz * amFreq, seed, 4);
          const amLandT = smoothstep((cont - 0.44) / 0.09);
          const seaCol = mixRgb([58, 44, 28], [94, 74, 46], Math.min(1, cont / 0.48));
          const mudflatCol: RGB = [138, 108, 66];
          const landCol = mixRgb([158, 124, 74], [204, 172, 112], Math.max(0, (cont - 0.44) / 0.56));
          const shoreMud = 4.0 * amLandT * (1.0 - amLandT);
          rgb = mixRgb(mixRgb(seaCol, landCol, amLandT), mudflatCol, shoreMud * 0.55);
          elev = lerp(0.32, 0.44 + Math.max(0, cont - 0.44) * 0.72 + ridges * 0.10, amLandT);
          surfRough = lerp(0.34, 0.86, amLandT);
        } else if (L.liquidKind === 'water_basins' && elev < 0.38) {
          const basinT = smoothstep((0.38 - elev) / 0.38);
          rgb = mixRgb(rgb, [46, 122, 158], basinT * 0.58);
          surfRough = lerp(0.86, 0.22, basinT);
        }

        // Layer 4b: Topography-Coupled Fractal Polar / Equatorial Ice Caps & Glacial Snowline Margins
        // Uses domain-warped multi-octave noise + elevation-coupled frostline so ice caps follow mountain ridges
        // and glacial valleys organically (zero circular "bowl" cutoff!) and retain crisp 3D glacial normal relief!
        if (L.frostCoverage > 0.02 && !isOpaqueShroud) {
          if (terr.polarIceThreshold < 0.99) {
            const capWarp =
              (baseNoise - 0.5) * 0.24 +
              (detailNoise - 0.5) * 0.14 +
              (ridges - 0.45) * 0.12 +
              (elev - 0.5) * 0.18;
            let iceMask = 0;
            if (terr.polarIceThreshold <= 0.02) {
              // Global frozen snowball ocean (e.g. deep-frozen < 195 K or airless vacuum Water World!)
              iceMask = 1.0;
            } else if (terr.equatorialIceBelt) {
              const beltHalf = Math.max(0.14, (1 - terr.polarIceThreshold) * 0.65);
              const signedDist = beltHalf + capWarp - absLat;
              iceMask = smoothstep((signedDist + 0.045) / 0.11);
            } else {
              const iceLine = Math.max(0.38, terr.polarIceThreshold) - capWarp;
              iceMask = smoothstep((absLat - (iceLine - 0.055)) / 0.12);
            }
            if (iceMask > 0.01) {
              // Glacial sastrugi, wind-carved snowfields & subtle crevasse variation inside the ice sheet
              const glacierTex = fbm3(sx * 11.5, sy * 11.5, sz * 11.5, dna.dnaSeed + 1613, 3);
              const sastrugi = ridgedFbm3(sx * 16.0, sy * 10.0, sz * 16.0, dna.dnaSeed + 1777, 2);
              const snowCol: RGB = L.liquidKind === 'water_elw'
                ? mixRgb([214, 230, 244], [244, 250, 255], glacierTex)
                : mixRgb([196, 212, 228], [238, 246, 254], glacierTex);
              // High craggy nunatak peaks can partially poke through thin glacier edges
              const nunatakBreak = elev > 0.72 && iceMask < 0.85 ? (1 - smoothstep((elev - 0.72) / 0.18) * 0.55) : 1.0;
              const capStrength = iceMask * nunatakBreak * (L.liquidKind === 'water_elw' || L.liquidKind === 'water_ocean' ? 0.96 : 0.82);
              rgb = mixRgb(rgb, snowCol, capStrength);
              if (L.liquidKind === 'water_elw' || L.liquidKind === 'water_ocean') {
                const glacierElev = 0.54 + glacierTex * 0.14 + sastrugi * 0.08;
                elev = lerp(elev, glacierElev, capStrength);
                surfRough = lerp(surfRough, 0.72, capStrength);
              } else {
                // Add crisp glacial drift & sastrugi relief directly into Sobel normal elevation
                elev = Math.max(0, Math.min(1, elev + (glacierTex - 0.45) * 0.06 * capStrength + (sastrugi - 0.4) * 0.04 * capStrength));
              }
            }
          } else {
            // Cold airless rocky/metal moons (<145 K): irregular cryo cold-trap frost pockets along crater shadows & poles
            const frostPatch = fbm3(sx * 5.8 + (baseNoise - 0.5) * 0.8, sy * 5.8, sz * 5.8 - (baseNoise - 0.5) * 0.8, seed + 1237, 3);
            const polarBias = absLat + (elev - 0.5) * 0.14 + (detailNoise - 0.5) * 0.12;
            if (polarBias > 0.66 && frostPatch > 0.56 - L.frostCoverage * 0.16) {
              const fT = smoothstep((polarBias - 0.66) / 0.24) * smoothstep((frostPatch - (0.56 - L.frostCoverage * 0.16)) / 0.22);
              rgb = mixRgb(rgb, [224, 228, 234], fT * 0.85);
            }
          }
        }

        // True permanent day/night "Eyeball Planet" freeze or substellar melt ONLY occurs on planets
        // tidally locked directly to their HOST STAR — moons locked to a parent planet AND binary planet
        // pairs mutually locked to a local barycenter still spin through full day/night cycles!
        const isPlanetLockedMoon = body.parentType === 'Planet' || /[0-9]\s+[a-z](\s+[a-z])*$/i.test((body.name ?? '').trim());
        const isBinaryLockedPlanet =
          body.parentType === 'Null' &&
          (((body.semiMajorAxis ?? 0) > 0 && (body.semiMajorAxis ?? 0) < 0.05 * 149_597_870_700) ||
            (!!body.orbitalPeriod &&
              !!body.rotationPeriod &&
              Math.abs(Math.abs(body.rotationPeriod) - Math.abs(body.orbitalPeriod)) / Math.max(1, Math.abs(body.orbitalPeriod)) > 0.12));
        const hasWaterOrIce = L.liquidKind !== 'none' || comp.Ice >= 0.03 || (terr.gases['water'] ?? 0) >= 1.0;
        if (terr.isTidallyLocked && !isPlanetLockedMoon && !isBinaryLockedPlanet && !isOpaqueShroud) {
          const edgeJitter = (fbm3(sx * 4.2, sy * 4.2, sz * 4.2, seed + 1451, 3) - 0.5) * 0.28;
          if (tempK >= 165 && tempK <= 370 && (hasWaterOrIce || (terr.pressureAtm > 0.1 && tempK < 215))) {
            const nightFreeze = smoothstep((-sx - 0.12 + edgeJitter) / 0.55);
            const freezeAmt = hasWaterOrIce ? 0.78 : 0.26;
            if (nightFreeze > 0.01) rgb = mixRgb(rgb, [220, 238, 250], nightFreeze * freezeAmt);
            if (L.liquidKind !== 'water_ocean' && sx > 0.42 + edgeJitter) {
              rgb = mixRgb(rgb, [196, 158, 108], smoothstep((sx - (0.42 + edgeJitter)) / 0.58) * 0.32);
            }
          } else if (tempK > 650 && (L.volcKind === 'magma_major' || tempK >= 1220)) {
            const hotEye = smoothstep((sx - 0.15 + edgeJitter) / 0.65);
            if (hotEye > 0.15) {
              const crack = ridgedFbm3(sx * 8.0, sy * 8.0, sz * 8.0, seed + 887, 3);
              if (crack > 0.68) {
                const eyeLava = smoothstep((crack - 0.68) / 0.32) * hotEye;
                lavaGlow = Math.max(lavaGlow, eyeLava);
                rgb = mixRgb(rgb, [255, 128, 36], eyeLava * 0.85);
              }
            } else {
              const coolNight = smoothstep((-sx - 0.1) / 0.7);
              lavaGlow *= (1 - coolNight * 0.65);
              rgb = mixRgb(rgb, [40, 36, 42], coolNight * 0.38);
            }
          }
        }

        if (L.hazeKind === 'venus_shroud') {
          const lowerDeck = fbm3(sx * 2.8, sy * 5.0, sz * 2.8, seed + 101, 4);
          rgb = mixRgb([196, 166, 114], [234, 218, 172], lowerDeck);
          const chevron = fbm3(sx * 3.2 + Math.abs(sy) * 1.4, sy * 6.8, sz * 3.2 + Math.abs(sy) * 1.4, seed, 4);
          const streak = fbm3(sx * 5.5, sy * 12.0, sz * 5.5, seed + 227, 3);
          const band = chevron * 0.68 + streak * 0.32;
          cloudAlpha = 0.38 + smoothstep((band - 0.35) / 0.55) * 0.52;
          cloudRgb = band > 0.52
            ? mixRgb(terr.cloudTint, [252, 246, 224], (band - 0.52) / 0.48)
            : mixRgb([214, 194, 148], terr.cloudTint, 0.45);
          elev = 0.48 + band * 0.08;
        } else if (L.hazeKind === 'steam_shroud') {
          // Optically thick supercritical H2O steam envelope (Turbet et al. 2021 Runaway Greenhouse Steam Worlds!)
          // High Bond albedo (~0.70–0.78) pearlescent alabaster-blue steam clouds + super-rotating chevron anvil jets!
          const chevronPhase = Math.abs(sy) * 2.4;
          const jetWarp = (fbm3(sx * 2.6 + chevronPhase, sy * 5.2, sz * 2.6 - chevronPhase, seed + 163, 4) - 0.5) * 0.68;
          const zonalWave = 0.5 + 0.5 * Math.sin((sy * 5.8 + jetWarp * 2.2) * Math.PI);
          const lowerSteam = fbm3(sx * 3.8 + jetWarp * 1.4, sy * 7.2, sz * 3.8 - jetWarp * 1.4, seed + 241, 4);
          const deepVapor: RGB = terr.preset === 'water_world' ? [156, 186, 208] : [168, 182, 196];
          const brightSteam: RGB = [244, 248, 253];
          const steamField = Math.max(0, Math.min(1, lowerSteam * 0.68 + zonalWave * 0.32));
          rgb = mixRgb(deepVapor, brightSteam, 0.38 + steamField * 0.62);
          const convAnvils = fbm3(sx * 5.4 + jetWarp * 1.8, sy * 9.0, sz * 5.4 - jetWarp * 1.8, seed + 409, 4);
          const streaks = ridgedFbm3(sx * 7.5 + jetWarp * 2.0, sy * 13.5, sz * 7.5 - jetWarp * 2.0, seed + 619, 3);
          const substellarBoost = terr.isTidallyLocked ? smoothstep((sx - 0.15) / 0.85) * 0.18 : 0;
          const band = Math.min(1, convAnvils * 0.58 + streaks * 0.28 + zonalWave * 0.14 + substellarBoost);
          cloudAlpha = 0.44 + smoothstep((band - 0.24) / 0.58) * 0.54;
          cloudRgb = mixRgb(terr.cloudTint, [252, 254, 255], 0.68 + band * 0.30);
          elev = 0.46 + band * 0.12;
        } else if (L.hazeKind === 'cryo_shroud') {
          // Optically thick supercritical / dense non-CO2, non-steam cloud envelope (10+ atm N2/Ar/Ne/He/CH4/NH3!)
          // Chemically tinted by terr.cloudTint: warm parchment-ochre for super-pressure Ammonia Worlds,
          // pale glacier-blue for N2/Ar/He, aqua-cyan for CH4!
          const jetWarp = (fbm3(sx * 2.6, sy * 4.4, sz * 2.6, seed + 131, 4) - 0.5) * 0.42;
          const zonal = Math.sin((sy * 5.6 + jetWarp) * Math.PI) * 0.5 + 0.5;
          const lowerDeck = fbm3(sx * 3.4, sy * 6.8 + jetWarp * 1.4, sz * 3.4, seed + 197, 4);
          const isAmmoniaSuper = terr.preset === 'ammonia_world' || (terr.gases['ammonia'] ?? 0) >= 15;
          const baseDeep: RGB = isAmmoniaSuper ? [154, 126, 86] : [106, 148, 186];
          const baseBright: RGB = isAmmoniaSuper ? [232, 214, 178] : [196, 224, 242];
          const deepCryo = mixRgb(baseDeep, terr.cloudTint, 0.36);
          const brightCryo = mixRgb(baseBright, terr.cloudTint, 0.54);
          rgb = mixRgb(deepCryo, brightCryo, lowerDeck * 0.58 + zonal * 0.42);
          // Delicate frosted polar anticyclonic hood
          if (absLat > 0.66) {
            const hoodT = smoothstep((absLat - 0.66) / 0.28);
            const polarHoodCol: RGB = isAmmoniaSuper ? [238, 224, 194] : [224, 238, 248];
            rgb = mixRgb(rgb, polarHoodCol, hoodT * 0.45);
          }
          // Elevated pale ice-crystal cirrus streaks & baroclinic shear eddies
          const cirrus = fbm3(sx * 4.8 + jetWarp * 1.8, sy * 11.5, sz * 4.8 - jetWarp * 1.8, seed + 353, 4);
          const wisps = fbm3(sx * 8.4, sy * 16.0, sz * 8.4, seed + 521, 3);
          const band = cirrus * 0.68 + wisps * 0.32;
          cloudAlpha = 0.28 + smoothstep((band - 0.36) / 0.52) * 0.58;
          cloudRgb = mixRgb(terr.cloudTint, isAmmoniaSuper ? [248, 238, 216] : [242, 248, 255], 0.55 + band * 0.35);
          elev = 0.49 + band * 0.05;
        } else if (L.hazeKind === 'titan_tholin') {
          // True N2 + CH4 (+CO2) photochemical tholin haze (Cassini ISS + Trainer 2006 / Hörst 2018):
          // Continuous spectral shift: classic ~5% CH4 Titan (honey-gold) -> 45%+ CH4 Super-Titan (burnt copper) -> warm CO2 Archean Pale Orange Dot (apricot-sand)!
          const ch4Depth = smoothstep(((terr.gases['methane'] ?? 5) - 6) / 38);
          const co2Bleach = smoothstep(((terr.gases['carbon dioxide'] ?? 0) - 4) / 28) * smoothstep((tempK - 180) / 110);
          const titanLow = mixRgb(mixRgb([190, 134, 54], [156, 86, 36], ch4Depth), [208, 162, 108], co2Bleach);
          const titanHigh = mixRgb(mixRgb([244, 196, 104], [218, 140, 66], ch4Depth), [242, 206, 154], co2Bleach);
          const zonalShear = (fbm3(sx * 2.4, sy * 4.6, sz * 2.4, seed + 89, 4) - 0.5) * 0.36;
          const haze = fbm3(sx * 3.2, sy * 7.2 + zonalShear, sz * 3.2, seed, 4);
          const fineMist = fbm3(sx * 6.8, sy * 11.0, sz * 6.8, seed + 419, 3);
          const latBand = Math.sin((sy * 3.2 + zonalShear) * Math.PI) * 0.5 + 0.5;
          rgb = tintRgb(
            mixRgb(titanLow, titanHigh, haze * 0.62 + latBand * 0.24 + fineMist * 0.14),
            dna.mineralDelta[0] * 0.55,
            dna.mineralDelta[1] * 0.55,
            dna.mineralDelta[2] * 0.55
          );
          // Subtle Cassini polar vortex collar (dark smoky amber-olive winter hood, not blotchy dots)
          if (absLat > 0.72) {
            const hood = smoothstep((absLat - 0.72) / 0.24);
            rgb = mixRgb(rgb, [132, 98, 52], hood * (0.42 + fineMist * 0.22));
          }
          // Soft detached stratospheric tholin haze streaks on elevated cloud shell
          cloudAlpha = 0.22 + smoothstep((fineMist - 0.42) / 0.48) * 0.42;
          cloudRgb = mixRgb(titanHigh, [248, 224, 164], fineMist * 0.65);
          elev = 0.48 + haze * 0.06;
        } else if (L.hazeKind === 'clouds' && L.cloudCoverage > 0.08) {
          // Coriolis baroclinic cyclone swirl + trade-wind jet shear for realistic orbital weather fronts!
          const swirlX = (fbm3(sx * 2.6 + 1.9, sy * 3.4, sz * 2.6 - 1.1, seed + 521, 3) - 0.5) * 0.85;
          const swirlZ = (fbm3(sx * 2.6 - 2.3, sy * 3.4 + 1.4, sz * 2.6 + 0.7, seed + 617, 3) - 0.5) * 0.85;
          const coriolisShear = sy * 0.55;
          const cMacro = fbm3((sx + swirlX + coriolisShear) * cloudLonFreq + 3.1, sy * cloudLatFreq, (sz + swirlZ) * cloudLonFreq - 1.7, seed + 401, 4);
          const cWisps = fbm3((sx + swirlX * 1.4) * (cloudLonFreq * 2.1), sy * (cloudLatFreq * 1.9), (sz + swirlZ * 1.4) * (cloudLonFreq * 2.1), seed + 733, 3);
          const clouds = cMacro * 0.74 + cWisps * 0.26;
          const substellarAnvil = terr.isTidallyLocked && L.liquidKind !== 'none' ? smoothstep((sx - 0.22) / 0.68) * 0.26 : 0;
          // For dry atmospheric worlds (2-8 atm CO2/SO2/N2) and thick-atmosphere Ammonia Worlds (2-12 atm),
          // smoothly lower cloud threshold & add continuous haze floor so dense skies transition seamlessly into shrouds!
          const dryThickHaze = L.liquidKind === 'none'
            ? smoothstep((L.cloudCoverage - 0.62) / 0.34)
            : L.liquidKind === 'ammonia'
              ? smoothstep((terr.pressureAtm - 1.8) / 8.5)
              : 0;
          const cThresh =
            L.liquidKind === 'water_ocean' ? 0.50 :
            L.liquidKind === 'ammonia' ? lerp(0.51, 0.24, dryThickHaze) :
            L.liquidKind === 'water_elw' ? 0.52 :
            lerp(0.58, 0.22, dryThickHaze);
          const baseVeil = dryThickHaze * (L.liquidKind === 'ammonia' ? 0.34 : 0.42);
          const rawCloudA =
            clouds + substellarAnvil > cThresh
              ? smoothstep((clouds + substellarAnvil - cThresh) / (0.34 + dryThickHaze * 0.14)) * (L.liquidKind !== 'none' ? 0.84 : L.cloudCoverage)
              : 0;
          const ca = Math.min(0.94, Math.max(baseVeil, rawCloudA));
          if (ca > 0.01) {
            if (needsCloudDeck) {
              cloudAlpha = ca;
              cloudRgb = terr.cloudTint;
            } else {
              rgb = mixRgb(rgb, terr.cloudTint, ca);
            }
          }
        }
      }

      const finalElev = giant ? elev : Math.max(0, Math.min(1, 0.5 + (elev - 0.5) * isostasyRelief));
      elevBuf[haloRowOff + x] = finalElev;

      if (inBand) {
        const idx = (bandRowOff + x) * 4;
        cData[idx] = rgb[0];
        cData[idx + 1] = rgb[1];
        cData[idx + 2] = rgb[2];
        cData[idx + 3] = 255;

        if (emData) {
          const gVal = Math.max(0, Math.min(1, lavaGlow));
          if (giant) {
            const ev = Math.round(gVal * 255);
            emData[idx] = ev;
            emData[idx + 1] = Math.round(ev * 0.42);
            emData[idx + 2] = Math.round(ev * 0.08);
          } else {
            emData[idx] = Math.min(255, Math.round(gVal * lavaRgb[0]));
            emData[idx + 1] = Math.min(255, Math.round(gVal * lavaRgb[1]));
            emData[idx + 2] = Math.min(255, Math.round(gVal * lavaRgb[2]));
          }
          emData[idx + 3] = 255;
        }

        if (roughData) {
          const rv = Math.max(24, Math.min(245, Math.round(surfRough * 255)));
          roughData[idx] = rv;
          roughData[idx + 1] = rv;
          roughData[idx + 2] = rv;
          roughData[idx + 3] = 255;
        }

        if (cloudData) {
          const av = Math.max(0, Math.min(255, Math.round(cloudAlpha * 255)));
          cloudData[idx] = cloudRgb[0];
          cloudData[idx + 1] = cloudRgb[1];
          cloudData[idx + 2] = cloudRgb[2];
          cloudData[idx + 3] = av;
        }
      }
    }
  }

  // Exact 3x3 Sobel Tangent-Space Normal Map for [clampedStart, clampedEnd) using 1-row elevation halo
  // Scaled by real isostatic gravity + radius + warm-ice viscous relaxation (high-G super-Earths flatten smoothly, low-G moons stay craggy!)
  const nData = new Uint8ClampedArray(bandPx * 4);
  const resScale = Math.pow(w / 512, 0.82);
  const isShroudedDeck =
    !!terr &&
    (terr.layers.hazeKind === 'venus_shroud' ||
      terr.layers.hazeKind === 'titan_tholin' ||
      terr.layers.hazeKind === 'cryo_shroud' ||
      terr.layers.hazeKind === 'steam_shroud');
  const normStrength =
    (giant
      ? 0.85
      : terr?.preset === 'water_world' && terr.polarIceThreshold > 0.02
        ? 0.85
        : isShroudedDeck
          ? 1.15
          : 2.35 * gravNormMult) * resScale;

  for (let y = clampedStart; y < clampedEnd; y++) {
    const localY = y - haloStart;
    const ym1 = localY > 0 ? localY - 1 : 0;
    const yp1 = localY < haloH - 1 ? localY + 1 : haloH - 1;
    const lat = (0.5 - (y + 0.5) / h) * Math.PI;
    const invCosLat = 1 / Math.max(0.28, Math.cos(lat));
    const rowM = ym1 * w;
    const row0 = localY * w;
    const rowP = yp1 * w;
    const outRowOff = (y - clampedStart) * w;

    for (let x = 0; x < w; x++) {
      const xm1 = x > 0 ? x - 1 : w - 1;
      const xp1 = x < w - 1 ? x + 1 : 0;

      const tl = elevBuf[rowM + xm1];
      const t  = elevBuf[rowM + x];
      const tr = elevBuf[rowM + xp1];
      const l  = elevBuf[row0 + xm1];
      const r  = elevBuf[row0 + xp1];
      const bl = elevBuf[rowP + xm1];
      const b  = elevBuf[rowP + x];
      const br = elevBuf[rowP + xp1];

      const dX = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * 0.25 * normStrength * invCosLat;
      const dY = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * 0.25 * normStrength;
      const nx = -dX;
      const ny = dY;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const nIdx = (outRowOff + x) * 4;
      nData[nIdx]     = Math.max(0, Math.min(255, Math.round((nx * invLen * 0.5 + 0.5) * 255)));
      nData[nIdx + 1] = Math.max(0, Math.min(255, Math.round((ny * invLen * 0.5 + 0.5) * 255)));
      nData[nIdx + 2] = Math.max(0, Math.min(255, Math.round((nz * invLen * 0.5 + 0.5) * 255)));
      nData[nIdx + 3] = 255;
    }
  }

  return {
    w,
    h,
    yStart: clampedStart,
    yEnd: clampedEnd,
    colorData: cData,
    normData: nData,
    roughData,
    cloudData,
    emData,
    meta: includeMeta ? computePlanetPlaceholderMeta(systemAddress, body, insolationEarth) : undefined
  };
}

export function bakePlanetBuffers(
  systemAddress: number,
  body: BodyRecord,
  w: number,
  h: number,
  insolationEarth?: number | null
): BakedPlanetBuffers {
  const band = bakePlanetBand(systemAddress, body, w, h, 0, h, insolationEarth, true);
  const meta = band.meta!;
  return {
    ...meta,
    w,
    h,
    colorData: band.colorData,
    normData: band.normData,
    roughData: band.roughData,
    cloudData: band.cloudData,
    emData: band.emData
  };
}
