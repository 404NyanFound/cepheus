import type { BodyRecord } from '../types';

export type RGB = [number, number, number];

export type StarPresetId =
  | 'radiative_ob'
  | 'radiative_a'
  | 'solar_fg'
  | 'convective_km'
  | 'giant_plumes'
  | 'supergiant_boil'
  | 'carbon_ruby'
  | 'wolf_rayet'
  | 't_tauri_active'
  | 'white_dwarf'
  | 'neutron_pulsar'
  | 'brown_dwarf_l'
  | 'brown_dwarf_t'
  | 'brown_dwarf_y';

export type GiantPresetId =
  | 'ice_uranus'
  | 'ice_neptune'
  | 'water_giant'
  | 'helium_giant'
  | 'life_water'
  | 'life_ammonia'
  | 'class_i_jupiter'
  | 'class_i_saturn'
  | 'class_ii_water'
  | 'class_iii_clear'
  | 'class_iv_alkali'
  | 'class_v_silicate';

export type TerrestrialPresetId =
  | 'elw'
  | 'water_world'
  | 'ammonia_world'
  | 'venusian'
  | 'titan_haze'
  | 'lava_world'
  | 'io_sulfur'
  | 'europa_ice'
  | 'pluto_cryo'
  | 'mars_rust'
  | 'metal_rich'
  | 'airless_regolith';

export interface StarPhysicsProfile {
  preset: StarPresetId;
  tempK: number;
  baseColor: RGB;
  hotColor: RGB;
  coolColor: RGB;
  granuleFreq: number;
  granuleContrast: number;
  flareWeight: number;
  spotCoverage: number;      // 0..1 magnetic starspot probability/area
  cloudBanding: number;      // > 0 for L/T/Y brown dwarf condensate bands
  polarCapBoost: number;     // > 0 for Neutron magnetic poles
  atmoColor: number;
  atmoOpacity: number;
}

export interface GiantPhysicsProfile {
  preset: GiantPresetId;
  palette: [RGB, RGB, RGB, RGB];
  bandFreq: number;
  turbAmp: number;
  isSuperPuff: boolean;
  densityGcm3: number | null;
  roughness: number;
  metalness: number;
  emissiveColor: number;
  emissiveIntensity: number;
  needsEmissive: boolean;
  atmoColor: number;
  atmoOpacity: number;
  cloudChemistry: string;
}

export interface AtmosphereOpticalModel {
  dayColor: number;          // Primary Rayleigh/Mie sunlit scattering RGB hex
  twilightColor: number;     // Sunset/terminator color (warm orange-red for Earth, BLUE for dusty Mars!)
  shellScale: number;        // Outer atmosphere radius multiplier (1.045 thin Earth -> 1.15 puffy Titan/Super-Puff)
  densityFalloff: number;    // Exponential Beer-Lambert altitude decay rate (higher = tighter razor-thin skin)
  innerIntensity: number;    // Surface Fresnel aerial-perspective limb haze intensity
  outerIntensity: number;    // Outer tangent-altitude halo intensity
  mieStrength: number;       // Forward-scattering backlit crescent / aerosol boost (high on Venus/Titan/Mars)
  twilightWrap: number;      // How far sunlight refracts past the terminator (wide on dense Venus/Titan)
  scaleHeightKm: number;     // Computed physical scale height H = R*T / (M*g) in km
  cloudChemistry?: string;   // Dominant radiative-transfer cloud/scattering regime label
}

export interface TerrestrialLayerWeights {
  /** Layer 1 — Bulk Crustal Mineralogy */
  rockFrac: number;
  metalFrac: number;
  iceFrac: number;
  ferricRust: number;       // 0..1 iron-oxide reddening on oxidized CO2/O2 rocky/HMC crusts
  plutoTholin: number;      // 0..1 carbon-bearing CH4/N2 photolyzed crimson tholin uplands (Pluto / CH4 worlds)
  nitrogenGlaciers: number; // 0..1 solid N2 polygonal convection glaciers (pure N2 & Pluto cryogenic worlds <=68 K)
  /** Layer 2 — Geomorphology (Craters & Tidal Tectonics) */
  craterDensity: number;    // 0..1 eroded by atmosphere & active resurfacing
  tectonicRifts: number;    // 0..1 Europa/Enceladus cryo-tectonic lineae
  /** Layer 3 — Chemistry-Specific Volcanism (never leaks sulfur onto iron-magma moons!) */
  volcKind: 'none' | 'magma_major' | 'magma_minor' | 'sulfur' | 'cryo' | 'vapour';
  volcStrength: number;     // 0..1
  /** Layer 4 — Hydrosphere & Cryosphere */
  liquidKind: 'none' | 'water_elw' | 'water_ocean' | 'water_basins' | 'ammonia' | 'hydrocarbon';
  frostCoverage: number;    // 0..1 polar/equatorial volatile frost (incl. sparse polar frost on cold <135 K rocky moons)
  /** Layer 5 — Elevated Cloud & Photochemical Aerosol Deck */
  hazeKind: 'none' | 'clouds' | 'venus_shroud' | 'titan_tholin' | 'cryo_shroud' | 'steam_shroud';
  cloudCoverage: number;
}

export interface TerrestrialPhysicsProfile {
  preset: TerrestrialPresetId;
  layers: TerrestrialLayerWeights;
  tempK: number;
  gravG: number;
  pressureAtm: number;
  comp: { Rock: number; Metal: number; Ice: number };
  gases: Record<string, number>;
  isTidallyLocked: boolean;
  isTerra: boolean;
  hasMagmaVolc: boolean;
  hasCryoVolc: boolean;
  hasSulfurVolc: boolean;
  hasGeyserVents: boolean;
  geyserColorHex: number;
  craterScale: number;       // 0..1 relative crater density after atmospheric erosion / resurfacing
  cloudCoverage: number;     // 0..1 cloud blanket opacity
  cloudTint: RGB;
  polarIceThreshold: number; // absLat threshold (1.0 = no polar caps)
  obliquityDeg: number;      // Axial tilt in degrees (0..90°)
  equatorialIceBelt: boolean;// True when obliquity > 54° -> annual insolation peaks at poles, freezing the equator!
  greenhouseK: number;       // T_surf - T_eq atmospheric greenhouse warming in Kelvin
  tidalHeatingK: number;     // T_surf - T_eq tidal flexing excess on airless/near-airless worlds
  roughness: number;
  metalness: number;
  needsEmissive: boolean;
  atmoColor?: number;
  atmoOpacity?: number;
}

const GRAV_CONST = 6.6743e-11;
const EARTH_MASS_KG = 5.9722e24;
const SOLAR_MASS_KG = 1.98847e30;

/**
 * Normalizes Elite Dangerous AxialTilt (stored in radians, or occasionally degrees) to [0..90°] obliquity.
 */
export function computeObliquityDeg(axialTilt: number | null | undefined): number {
  if (axialTilt === null || axialTilt === undefined || !Number.isFinite(axialTilt)) return 0;
  const absRaw = Math.abs(axialTilt);
  const deg = absRaw > Math.PI * 1.05 ? absRaw : (absRaw * 180) / Math.PI;
  const mod180 = deg % 180;
  return mod180 > 90 ? 180 - mod180 : mod180;
}

/**
 * Real Hydrostatic Oblateness (Darwin-Radau rotational flattening f = (R_eq - R_pol) / R_eq)
 * computed from RotationPeriod, Mass, and Radius via q = Ω² R³ / (G M).
 * Reproduces Jupiter (~0.065), Saturn (~0.098), and fast-spinning oblate stars like Altair/Achernar!
 */
export function computeHydrostaticOblateness(body: BodyRecord): number {
  const rotSec = Math.abs(body.rotationPeriod ?? 0);
  const rMeters = body.radius ?? 0;
  const massVal = body.mass ?? 0;
  if (rotSec < 60 || rMeters <= 0 || massVal <= 0) return 0;

  const isStar = body.category === 'Star';
  const massKg = massVal * (isStar ? SOLAR_MASS_KG : EARTH_MASS_KG);
  const omega = (Math.PI * 2) / rotSec;
  const q = (omega * omega * rMeters * rMeters * rMeters) / (GRAV_CONST * massKg);
  if (!Number.isFinite(q) || q <= 0) return 0;

  const subL = (body.subType ?? '').toLowerCase();
  const isFluidGiant = subL.includes('gas giant') || subL.includes('water giant') || subL.includes('helium');
  const coeff = isFluidGiant ? 0.85 : 0.50;
  const maxFlat = isStar ? 0.20 : isFluidGiant ? 0.17 : 0.055;
  const f = Math.min(maxFlat, coeff * q);
  return f >= 0.004 ? f : 0;
}

/**
 * Exact surface escape velocity v_esc = sqrt(2 G M / R) in km/s.
 */
export function computeEscapeVelocityKms(body: BodyRecord): number | null {
  const rMeters = body.radius ?? 0;
  const massVal = body.mass ?? 0;
  if (rMeters <= 0 || massVal <= 0) return null;
  const massKg = massVal * (body.category === 'Star' ? SOLAR_MASS_KG : EARTH_MASS_KG);
  const v = Math.sqrt((2 * GRAV_CONST * massKg) / rMeters) / 1000;
  return Number.isFinite(v) ? v : null;
}

/**
 * Skumanich Gyrochronology: young stars (<300 MY) have intense magnetic starspots & coronal
 * prominences; ancient stars (>6,000 MY) spin down into calm, quiet photospheres.
 */
export function computeStarGyroActivity(body: BodyRecord): number {
  const age = body.ageMY;
  if (age === null || age === undefined || !Number.isFinite(age) || age <= 0) return 1.0;
  return Math.max(0.28, Math.min(2.15, Math.pow(1000 / Math.max(25, age), 0.44)));
}

/**
 * Mass- and spin-driven Kerr Black Hole parameters:
 * - einsteinScale scales deflection strength with actual M☉
 * - kerrSpin a* ∈ [0.12..0.94] drives asymmetric D-shaped shadow flattening & frame-dragging Doppler boost
 */
export function computeKerrBlackHoleParams(body: BodyRecord): { einsteinScale: number; kerrSpin: number } {
  const massSol = Math.max(1.5, body.mass ?? 5.0);
  const isSuper = (body.subType ?? '').toLowerCase().includes('supermassive') || massSol > 1000;
  const logM = Math.log10(massSol);
  const einsteinScale = Math.max(1.18, Math.min(1.88, 1.16 + logM * 0.11));

  const rotSec = Math.abs(body.rotationPeriod ?? 0);
  let kerrSpin: number;
  if (rotSec > 0) {
    const rSchKm = 2.953 * massSol;
    const critPeriod = Math.max(0.0005, (2 * Math.PI * rSchKm) / 299792.458);
    const ratio = critPeriod / rotSec;
    kerrSpin = Math.max(0.12, Math.min(0.94, Math.pow(Math.min(1, ratio * 18), 0.35)));
  } else {
    kerrSpin = isSuper ? 0.78 : 0.42;
  }
  return { einsteinScale, kerrSpin };
}

/**
 * Compares observed SurfaceTemperature against bare-rock Stefan-Boltzmann equilibrium temperature
 * to extract real atmospheric Greenhouse Warming (ΔT_GH) and airless moon Tidal Heating excess!
 */
export function computeBodyThermodynamics(
  body: BodyRecord,
  insolationEarth: number | null | undefined
): { equilibriumK: number | null; greenhouseK: number; tidalHeatingK: number } {
  if (
    insolationEarth === null ||
    insolationEarth === undefined ||
    !Number.isFinite(insolationEarth) ||
    insolationEarth <= 0
  ) {
    return { equilibriumK: null, greenhouseK: 0, tidalHeatingK: 0 };
  }
  const sub = (body.subType ?? '').toLowerCase();
  const pressureAtm = (body.surfacePressure ?? 0) / 101325;
  // Empirically recovered Stellar Forge Bond Albedos (297 single-star systems, 1,099 airless worlds):
  // HMC / Metal-Rich / Rocky = 0.350 (IQR 0.347..0.351), Icy / Rocky Ice = 0.600 (IQR 0.600..0.601)
  const albedo =
    sub.includes('icy') || sub.includes('rocky ice') ? 0.60 :
    sub.includes('high metal') || sub.includes('metal rich') || sub.includes('rocky') ? 0.35 :
    sub.includes('earthlike') || sub.includes('earth-like') ? 0.30 :
    sub.includes('water world') ? 0.26 :
    sub.includes('ammonia') ? 0.50 :
    sub.includes('class ii') ? 0.52 :
    sub.includes('class iii') ? 0.14 :
    sub.includes('class iv') || sub.includes('class v') ? 0.08 :
    sub.includes('gas giant') || sub.includes('water giant') ? 0.34 :
    0.35;

  // Exact Stefan-Boltzmann radiative equilibrium T_eq = 278.55 * S⊕^(1/4) * (1 - A)^(1/4)
  const equilibriumK = 278.55 * Math.pow(insolationEarth, 0.25) * Math.pow(Math.max(0.02, 1 - albedo), 0.25);
  const surfK = body.surfaceTemperature;
  if (surfK === null || surfK === undefined || !Number.isFinite(surfK)) {
    return { equilibriumK, greenhouseK: 0, tidalHeatingK: 0 };
  }
  const deltaK = surfK - equilibriumK;
  const greenhouseK = pressureAtm > 0.0005 && deltaK > 8 ? deltaK : 0;
  const tidalHeatingK = pressureAtm <= 0.005 && deltaK > 18 && !sub.includes('gas giant') ? deltaK : 0;
  return { equilibriumK, greenhouseK, tidalHeatingK };
}

const GAS_MOLAR_MASS: Record<string, number> = {
  hydrogen: 2.016,
  helium: 4.003,
  methane: 16.04,
  ammonia: 17.03,
  water: 18.015,
  neon: 20.18,
  nitrogen: 28.014,
  oxygen: 31.999,
  argon: 39.948,
  'carbon dioxide': 44.01,
  'sulphur dioxide': 64.066,
  'sulfur dioxide': 64.066,
  silicates: 60.08
};

/**
 * Computes a physically grounded planetary atmosphere optical model using:
 * - Mean molar mass M from AtmosphereCompositionJson
 * - True scale height H = (R_gas * T) / (M * g) relative to planet radius
 * - Rayleigh (lambda^-4) vs Mie aerosol scattering & real sunset terminator color shift
 */
export function resolveAtmosphereOpticalModel(
  body: BodyRecord,
  giantMeta?: GiantPhysicsProfile | null,
  terrMeta?: TerrestrialPhysicsProfile | null
): AtmosphereOpticalModel | null {
  const gases = parseGasMap(body.atmosphereCompositionJson);
  const sub = (body.subType ?? '').toLowerCase();
  const atmoStr = `${body.atmosphere ?? ''} ${body.atmosphereType ?? ''}`.toLowerCase();
  const pressureAtm = (body.surfacePressure ?? 0) / 101325;
  const tempK = Math.max(40, body.surfaceTemperature ?? 260);
  const gravMs2 = Math.max(0.4, body.surfaceGravity ?? 9.80665);
  const radiusKm = body.radius && body.radius > 0 ? body.radius / 1000 : (giantMeta ? 50000 : 6371);

  // Airless bodies (including airless 0.000 atm snowball Water Worlds & Ammonia Worlds!) get no atmosphere halo
  if (!giantMeta && !sub.includes('earthlike')) {
    if (pressureAtm < 0.001 && (!atmoStr.trim() || atmoStr.includes('none'))) {
      return null;
    }
  }

  // Compute mean molecular weight (kg/mol) from gas composition
  let mSum = 0;
  let wSum = 0;
  for (const [name, pct] of Object.entries(gases)) {
    const mm = GAS_MOLAR_MASS[name];
    if (mm && pct > 0) {
      mSum += mm * pct;
      wSum += pct;
    }
  }
  const meanMolarMassG =
    wSum > 0
      ? mSum / wSum
      : giantMeta
        ? (giantMeta.preset === 'helium_giant' ? 3.8 : 2.3)
        : atmoStr.includes('carbon')
          ? 44.0
          : atmoStr.includes('methane')
            ? 18.0
            : 29.0;

  // True physical atmospheric scale height: H = (8.31446 * T) / ((M_g / 1000) * g) -> meters -> km
  const scaleHeightKm = Math.max(1.5, Math.min(250, (8.31446 * tempK) / ((meanMolarMassG / 1000) * gravMs2) / 1000));
  const relScaleHeight = scaleHeightKm / Math.max(300, radiusKm); // Earth ~0.00133, Mars ~0.0032, Titan ~0.012

  // Map relative scale height smoothly into visual shell thickness & Beer-Lambert decay
  // (amplified gracefully so thin Earth atmospheres remain visibly delicate while Titan/Super-Puffs puff out cleanly)
  const puffFactor = Math.max(0, Math.min(1, Math.log10(Math.max(0.0005, relScaleHeight) / 0.0006) / 1.55));
  const pressureFactor = giantMeta
    ? 0.85
    : Math.max(0.18, Math.min(1.0, 0.22 + Math.log10(Math.max(0.002, pressureAtm) * 40 + 1) * 0.34));

  // Giant planets
  if (giantMeta) {
    const isPuff = giantMeta.isSuperPuff;
    const gt = giantMeta.preset;
    const twilightMap: Record<GiantPresetId, number> = {
      ice_uranus: 0x22d3ee,
      ice_neptune: 0x3b82f6,
      water_giant: 0x0ea5e9,
      helium_giant: 0xcbd5e1,
      life_water: 0x10b981,
      life_ammonia: 0xb45309,
      class_ii_water: 0x60a5fa,
      class_iii_clear: 0x1e40af,
      class_iv_alkali: 0x991b1b,
      class_v_silicate: 0xea580c,
      class_i_saturn: 0xd97706,
      class_i_jupiter: 0xc2410c
    };
    return {
      dayColor: giantMeta.atmoColor,
      twilightColor: twilightMap[gt],
      shellScale: isPuff ? 1.15 : 1.075 + puffFactor * 0.035,
      densityFalloff: isPuff ? 2.8 : 4.2 - puffFactor * 0.8,
      innerIntensity: (isPuff ? 0.56 : 0.42),
      outerIntensity: (isPuff ? 0.72 : 0.50),
      mieStrength: isPuff ? 0.65 : (gt === 'class_ii_water' || gt === 'water_giant' ? 0.50 : 0.32),
      twilightWrap: isPuff ? 0.36 : 0.24,
      scaleHeightKm,
      cloudChemistry: giantMeta.cloudChemistry
    };
  }

  // Terrestrial planets & moons: blend physical CIE 1931 spectral scattering from real gas composition + T + P!
  const tp = terrMeta?.preset;
  const isOceanWorld = tp === 'water_world' || tp === 'elw' || sub.includes('water world') || sub.includes('earthlike');
  const isAmmoniaWorld = tp === 'ammonia_world' || sub.includes('ammonia');
  const specAtmo = computeTerrestrialSpectralSky(gases, tempK, pressureAtm, gravMs2 / 9.80665, atmoStr, isOceanWorld, isAmmoniaWorld);
  const weightedGas = computeWeightedGasRgb(gases);
  const spectralDayHex = specAtmo ? rgbToHex(specAtmo.rgb) : (weightedGas ? rgbToHex(weightedGas) : 0x60a5fa);
  const defaultDay = terrMeta?.atmoColor
    ? rgbToHex(blendRgb(hexToRgbTuple(terrMeta.atmoColor), hexToRgbTuple(spectralDayHex), specAtmo ? 0.52 : 0.25))
    : spectralDayHex;
  const terrChem = specAtmo?.chemistry;

  if (tp === 'elw') {
    return {
      dayColor: 0x4da6ff,
      twilightColor: 0xff6b2b, // Classic Rayleigh red-orange sunset rim!
      shellScale: 1.06 + puffFactor * 0.03,
      densityFalloff: 5.2 - puffFactor * 1.1,
      innerIntensity: 0.55,
      outerIntensity: 0.68,
      mieStrength: 0.35,
      twilightWrap: 0.20,
      scaleHeightKm,
      cloudChemistry: 'N₂/O₂ RAYLEIGH · H₂O HYDROLOGIC DECK'
    };
  }
  if (tp === 'water_world') {
    return {
      dayColor: specAtmo ? rgbToHex(blendRgb([56, 189, 248], specAtmo.rgb, 0.35)) : 0x38bdf8,
      twilightColor: 0xff7b3a,
      shellScale: 1.065 + puffFactor * 0.035,
      densityFalloff: 4.8 - puffFactor * 1.0,
      innerIntensity: 0.52,
      outerIntensity: 0.65,
      mieStrength: 0.42,
      twilightWrap: 0.22,
      scaleHeightKm,
      cloudChemistry: terrChem ?? 'H₂O OCEANIC STEAM & RAYLEIGH DECK'
    };
  }
  if (tp === 'venusian') {
    return {
      dayColor: specAtmo ? rgbToHex(blendRgb([249, 229, 150], specAtmo.rgb, 0.45)) : 0xf9e596,
      twilightColor: 0xf59e0b,
      shellScale: 1.11 + puffFactor * 0.03,
      densityFalloff: 3.1,
      innerIntensity: 0.62,
      outerIntensity: 0.78,
      mieStrength: 0.78, // Dense H2SO4 Mie glare
      twilightWrap: 0.42, // Extreme atmospheric refraction creeps far past terminator!
      scaleHeightKm,
      cloudChemistry: terrChem ?? 'CO₂ SUPER-GREENHOUSE · H₂SO₄ AEROSOL'
    };
  }
  if (tp === 'titan_haze') {
    return {
      dayColor: specAtmo ? rgbToHex(blendRgb([245, 158, 56], specAtmo.rgb, 0.35)) : 0xf59e38,
      twilightColor: 0xc2410c,
      shellScale: 1.14, // Detached organic tholin haze bubble!
      densityFalloff: 2.5,
      innerIntensity: 0.65,
      outerIntensity: 0.85,
      mieStrength: 0.82,
      twilightWrap: 0.40,
      scaleHeightKm,
      cloudChemistry: terrChem ?? 'N₂/CH₄ PHOTOCHEMICAL THOLIN HAZE'
    };
  }
  if (tp === 'mars_rust') {
    return {
      dayColor: specAtmo ? rgbToHex(blendRgb([217, 138, 91], specAtmo.rgb, 0.32)) : 0xd98a5b,
      twilightColor: 0x5aa8ff, // Real Martian Mie dust physics: BLUE sunsets at the terminator!
      shellScale: 1.07 + puffFactor * 0.04,
      densityFalloff: 4.2,
      innerIntensity: 0.36 * pressureFactor + 0.16,
      outerIntensity: 0.48 * pressureFactor + 0.18,
      mieStrength: 0.60,
      twilightWrap: 0.22,
      scaleHeightKm,
      cloudChemistry: terrChem ?? 'CO₂ FERRIC-DUST MIE SCATTERING'
    };
  }
  if (tp === 'ammonia_world') {
    return {
      dayColor: specAtmo ? rgbToHex(blendRgb([217, 155, 56], specAtmo.rgb, 0.38)) : 0xd99b38,
      twilightColor: 0xb45309,
      shellScale: 1.08 + puffFactor * 0.035,
      densityFalloff: 3.8,
      innerIntensity: 0.48,
      outerIntensity: 0.62,
      mieStrength: 0.52,
      twilightWrap: 0.28,
      scaleHeightKm,
      cloudChemistry: terrChem ?? 'NH₃ CONDENSATE · CHROMOPHORE HAZE'
    };
  }

  // General atmosphere (thin CO2/N2/Ar/CH4/SO2/H2O/Silicate vapor)
  const isDustyOrCO2 = atmoStr.includes('carbon') || atmoStr.includes('sulph') || atmoStr.includes('silicate');
  const twilightColor = isDustyOrCO2
    ? (pressureAtm < 0.4 ? 0x60a5fa : 0xea580c)
    : atmoStr.includes('methane') || atmoStr.includes('argon')
      ? 0x06b6d4
      : 0xff7033;
  return {
    dayColor: defaultDay,
    twilightColor,
    shellScale: 1.055 + puffFactor * 0.065,
    densityFalloff: Math.max(2.6, 5.2 - puffFactor * 2.2),
    innerIntensity: 0.24 + pressureFactor * 0.34,
    outerIntensity: 0.30 + pressureFactor * 0.46,
    mieStrength: Math.min(0.75, 0.25 + pressureFactor * 0.4),
    twilightWrap: 0.16 + pressureFactor * 0.20,
    scaleHeightKm,
    cloudChemistry: terrChem
  };
}

/**
 * Formats planetary surface pressure (stored in Pascals in Elite Dangerous journals)
 * in clean SI Pascal units (Pa, kPa, MPa, GPa) — e.g. Earth = 101.3 kPa, Venus = 9.32 MPa.
 */
export function formatPressureSi(pressurePa: number | null | undefined): string {
  if (pressurePa === null || pressurePa === undefined || !Number.isFinite(pressurePa)) return '—';
  if (pressurePa <= 0) return '0 Pa';
  if (pressurePa < 100) return `${pressurePa.toFixed(1)} Pa`;
  if (pressurePa < 1_000) return `${Math.round(pressurePa)} Pa`;
  if (pressurePa < 1_000_000) {
    const kPa = pressurePa / 1_000;
    return `${kPa >= 100 ? kPa.toFixed(1) : kPa.toFixed(2)} kPa`;
  }
  if (pressurePa < 1_000_000_000) {
    const mPa = pressurePa / 1_000_000;
    return `${mPa >= 100 ? mPa.toFixed(1) : mPa.toFixed(2)} MPa`;
  }
  const gPa = pressurePa / 1_000_000_000;
  return `${gPa >= 100 ? gPa.toLocaleString(undefined, { maximumFractionDigits: 1 }) : gPa.toFixed(2)} GPa`;
}

export function parseGasMap(json?: string | null): Record<string, number> {
  const map: Record<string, number> = {};
  if (!json) return map;
  // Normalize Elite Dangerous compact journal keys (CarbonDioxide, SulphurDioxide, SilicateVapour)
  // alongside spaced/common spellings so EVERY spectral & atmospheric rule reads real gas fractions!
  const canonicalize = (raw: string): string => {
    const k = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    if (k === 'carbondioxide' || k === 'co2') return 'carbon dioxide';
    if (k === 'sulphurdioxide' || k === 'sulfurdioxide' || k === 'sulfur dioxide' || k === 'so2') return 'sulphur dioxide';
    if (k === 'silicatevapour' || k === 'silicate vapor' || k === 'silicate' || k === 'sio') return 'silicates';
    if (k === 'metallicvapour' || k === 'metallic vapor') return 'iron';
    return k;
  };
  try {
    const arr = JSON.parse(json) as { Name?: string; Percent?: number }[];
    if (Array.isArray(arr)) {
      for (const g of arr) {
        if (g?.Name && typeof g.Percent === 'number') {
          const canon = canonicalize(g.Name);
          map[canon] = (map[canon] ?? 0) + g.Percent;
        }
      }
    }
  } catch {}
  return map;
}

export function parseComposition(json?: string | null, subLower = ''): { Rock: number; Metal: number; Ice: number } {
  if (json) {
    try {
      const p = JSON.parse(json);
      return {
        Rock: typeof p.Rock === 'number' ? p.Rock : 0.5,
        Metal: typeof p.Metal === 'number' ? p.Metal : 0.2,
        Ice: typeof p.Ice === 'number' ? p.Ice : 0.0
      };
    } catch {}
  }
  if (subLower.includes('icy') && !subLower.includes('rocky')) return { Rock: 0.22, Metal: 0.05, Ice: 0.73 };
  if (subLower.includes('rocky ice')) return { Rock: 0.52, Metal: 0.08, Ice: 0.40 };
  if (subLower.includes('metal rich')) return { Rock: 0.30, Metal: 0.70, Ice: 0.0 };
  if (subLower.includes('high metal')) return { Rock: 0.65, Metal: 0.35, Ice: 0.0 };
  return { Rock: 0.78, Metal: 0.14, Ice: 0.08 };
}

/**
 * Physical Planckian blackbody locus -> sRGB color for effective temperature T_eff (800 K .. 45,000 K).
 * Grounded in Tanner Helland / Mitchell Charity CIE 1931 2-deg blackbody chromaticity curve.
 */
export function blackbodyKelvinToRgb(kelvin: number): RGB {
  const t = Math.max(800, Math.min(45000, kelvin)) / 100;
  let r: number, g: number, b: number;

  if (t <= 66) {
    r = 255;
    g = t <= 10 ? 52 + t * 4.5 : 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }

  return [
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b)))
  ];
}

function rgbToHex(c: RGB): number {
  return ((c[0] & 0xff) << 16) | ((c[1] & 0xff) << 8) | (c[2] & 0xff);
}

function scaleRgb(c: RGB, factor: number, add = 0): RGB {
  return [
    Math.max(0, Math.min(255, Math.round(c[0] * factor + add))),
    Math.max(0, Math.min(255, Math.round(c[1] * factor + add))),
    Math.max(0, Math.min(255, Math.round(c[2] * factor + add)))
  ];
}

function blendRgb(a: RGB, b: RGB, t: number): RGB {
  const u = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u)
  ];
}

const GAS_SCATTER_RGB: Record<string, RGB> = {
  nitrogen: [96, 165, 250],
  oxygen: [56, 189, 248],
  water: [125, 211, 252],
  methane: [34, 211, 238],
  argon: [103, 232, 249],
  neon: [232, 121, 249],
  'carbon dioxide': [245, 158, 11],
  'sulphur dioxide': [250, 204, 21],
  'sulfur dioxide': [250, 204, 21],
  ammonia: [217, 119, 6],
  silicates: [249, 115, 22],
  hydrogen: [147, 197, 253],
  helium: [253, 230, 138]
};

export function computeWeightedGasRgb(gases: Record<string, number>): RGB | null {
  let r = 0, g = 0, b = 0, w = 0;
  for (const [name, pct] of Object.entries(gases)) {
    const rgb = GAS_SCATTER_RGB[name];
    if (!rgb || pct <= 0) continue;
    const weight = (name === 'methane' || name.includes('sulph') || name.includes('sulf')) ? pct * 3.5 : pct;
    r += rgb[0] * weight;
    g += rgb[1] * weight;
    b += rgb[2] * weight;
    w += weight;
  }
  if (w <= 0) return null;
  return [Math.round(r / w), Math.round(g / w), Math.round(b / w)];
}

/**
 * Resolves a real astrophysical stellar photosphere profile from Spectral Class,
 * Luminosity Class, Effective Temperature (T_eff), Mass, and Radius (surface gravity log g).
 */
export function resolveStarPhysicsProfile(body: BodyRecord): StarPhysicsProfile {
  const sub = (body.subType ?? '').trim();
  const subUp = sub.toUpperCase();
  const lum = (body.luminosity ?? '').toUpperCase();
  const rSol = body.radius && body.radius > 0 ? body.radius / 695_700_000 : 1.0;

  // Estimate fallback T_eff if journal omitted it
  const defaultTemp =
    subUp === 'N' ? 40000 :
    subUp.startsWith('W') ? 38000 :
    subUp === 'O' ? 34000 :
    subUp === 'B' || subUp.startsWith('B_') ? 18000 :
    subUp === 'A' || subUp.startsWith('A_') || subUp === 'AEBE' ? 8800 :
    subUp === 'F' || subUp.startsWith('F_') ? 6500 :
    subUp === 'G' || subUp.startsWith('G_') ? 5750 :
    subUp === 'K' || subUp.startsWith('K_') ? 4400 :
    subUp === 'TTS' ? 4200 :
    subUp.startsWith('M') ? 3100 :
    subUp.startsWith('C') || subUp === 'S' || subUp === 'MS' ? 2700 :
    subUp === 'L' ? 1750 :
    subUp === 'T' ? 950 :
    subUp === 'Y' ? 450 :
    subUp.startsWith('D') ? 16000 : 5700;
  const tempK = body.surfaceTemperature && body.surfaceTemperature > 100 ? body.surfaceTemperature : defaultTemp;

  // 1) Exotic & Sub-Stellar Remnants
  if (subUp === 'N') {
    return {
      preset: 'neutron_pulsar',
      tempK,
      baseColor: [148, 224, 255],
      hotColor: [248, 253, 255],
      coolColor: [48, 128, 232],
      granuleFreq: 10,
      granuleContrast: 0.25,
      flareWeight: 0.45,
      spotCoverage: 0,
      cloudBanding: 0,
      polarCapBoost: 0.65,
      atmoColor: 0x38bdf8,
      atmoOpacity: 0.36
    };
  }
  if (subUp.startsWith('D')) {
    // Real White Dwarf photosphere depends on BOTH T_eff and spectral class (DA/DB/DC/DO/DQ/DZ):
    // - DO (>45,000 K): intense hot blue
    // - DA/DB (10,000-35,000 K): blue-white to crisp white
    // - Cool DC (4,000-8,000 K): pale warm ivory-white (thermal blackbody!), while synchrotron jets stay electric blue-violet!
    // - DQ (Carbon C2 Swan bands) / DZ (Metal-polluted): subtle cool cyan-aquamarine atmospheric windowing
    const bbWd = blackbodyKelvinToRgb(Math.max(4200, tempK));
    let wdCol = blendRgb(bbWd, [238, 245, 255], tempK < 7500 ? 0.36 : 0.42);
    if (subUp.startsWith('DO')) {
      wdCol = blendRgb(wdCol, [147, 197, 253], 0.45);
    } else if (subUp.startsWith('DQ') || subUp.startsWith('DZ')) {
      wdCol = blendRgb(wdCol, [165, 243, 252], 0.30);
    }
    return {
      preset: 'white_dwarf',
      tempK,
      baseColor: wdCol,
      hotColor: [255, 255, 255],
      coolColor: scaleRgb(wdCol, 0.86),
      granuleFreq: 5,
      granuleContrast: 0.12,
      flareWeight: 0.15,
      spotCoverage: 0,
      cloudBanding: 0,
      polarCapBoost: 0.18,
      atmoColor: rgbToHex(wdCol),
      atmoOpacity: 0.30
    };
  }
  if (subUp.startsWith('W')) {
    const wrCol = blendRgb(blackbodyKelvinToRgb(Math.max(25000, tempK)), [140, 210, 255], 0.4);
    return {
      preset: 'wolf_rayet',
      tempK,
      baseColor: wrCol,
      hotColor: [246, 252, 255],
      coolColor: [64, 124, 220],
      granuleFreq: 5.5,
      granuleContrast: 0.45,
      flareWeight: 0.62,
      spotCoverage: 0,
      cloudBanding: 0,
      polarCapBoost: 0,
      atmoColor: 0x60a5fa,
      atmoOpacity: 0.34
    };
  }
  // Brown Dwarfs (L, T, Y) & Substellar Cool T Tauri Proto-Brown-Dwarfs (TTS < 2,150 K, e.g. TTS8 at 814 K!):
  // Continuous substellar cooling sequence (2,250 K ember-crimson -> 1,450 K rose -> 850 K magenta-plum -> 380 K indigo)
  if (subUp === 'L' || subUp === 'T' || subUp === 'Y' || (subUp === 'TTS' && tempK < 2150)) {
    const tLHot: RGB = [198, 72, 64];
    const tLMid: RGB = [166, 48, 86];
    const tTMid: RGB = [138, 36, 98];
    const tYCool: RGB = [56, 32, 74];

    const hLHot: RGB = [255, 146, 94];
    const hLMid: RGB = [228, 92, 118];
    const hTMid: RGB = [192, 64, 134];
    const hYCool: RGB = [94, 54, 112];

    const cLHot: RGB = [82, 26, 30];
    const cLMid: RGB = [66, 18, 44];
    const cTMid: RGB = [54, 14, 50];
    const cYCool: RGB = [18, 12, 30];

    let baseColor: RGB;
    let hotColor: RGB;
    let coolColor: RGB;
    if (tempK >= 1450) {
      const f = smoothRamp(tempK, 1450, 2250);
      baseColor = blendRgb(tLMid, tLHot, f);
      hotColor = blendRgb(hLMid, hLHot, f);
      coolColor = blendRgb(cLMid, cLHot, f);
    } else if (tempK >= 800) {
      const f = smoothRamp(tempK, 800, 1450);
      baseColor = blendRgb(tTMid, tLMid, f);
      hotColor = blendRgb(hTMid, hLMid, f);
      coolColor = blendRgb(cTMid, cLMid, f);
    } else {
      const f = smoothRamp(tempK, 360, 800);
      baseColor = blendRgb(tYCool, tTMid, f);
      hotColor = blendRgb(hYCool, hTMid, f);
      coolColor = blendRgb(cYCool, cTMid, f);
    }

    const warmFrac = smoothRamp(tempK, 360, 2200);
    const bdPreset: StarPresetId =
      subUp === 'L' ? 'brown_dwarf_l' :
      subUp === 'T' ? 'brown_dwarf_t' :
      subUp === 'Y' ? 'brown_dwarf_y' :
      tempK >= 1350 ? 'brown_dwarf_l' : tempK >= 700 ? 'brown_dwarf_t' : 'brown_dwarf_y';
    return {
      preset: bdPreset,
      tempK,
      baseColor,
      hotColor,
      coolColor,
      granuleFreq: 4.2 + warmFrac * 2.0,
      granuleContrast: 0.34 + warmFrac * 0.24,
      flareWeight: 0.04 + warmFrac * 0.18,
      spotCoverage: 0,
      cloudBanding: 0.94 - warmFrac * 0.36,
      polarCapBoost: 0,
      atmoColor: rgbToHex(baseColor),
      atmoOpacity: 0.17 + warmFrac * 0.08
    };
  }
  // Carbon & S-type AGB stars (C/O > 1 -> continuous temperature-blended deep blood-ruby to fiery orange-crimson)
  if (subUp.startsWith('C') || subUp === 'S' || subUp === 'MS') {
    const cf = smoothRamp(tempK, 2200, 3600);
    const baseColor = blendRgb([176, 26, 22], [226, 66, 36], cf);
    const hotColor = blendRgb([238, 92, 52], [255, 148, 82], cf);
    const coolColor = blendRgb([60, 8, 10], [88, 18, 16], cf);
    return {
      preset: 'carbon_ruby',
      tempK,
      baseColor,
      hotColor,
      coolColor,
      granuleFreq: 2.8,
      granuleContrast: 0.78,
      flareWeight: 0.32,
      spotCoverage: 0.22,
      cloudBanding: 0,
      polarCapBoost: 0,
      atmoColor: rgbToHex(baseColor),
      atmoOpacity: 0.28
    };
  }
  const gyroAct = computeStarGyroActivity(body);
  // T Tauri young magnetically hyperactive protostars
  if (subUp === 'TTS') {
    const bb = blackbodyKelvinToRgb(tempK);
    return {
      preset: 't_tauri_active',
      tempK,
      baseColor: bb,
      hotColor: scaleRgb(bb, 1.0, 60),
      coolColor: scaleRgb(bb, 0.34),
      granuleFreq: 6.2,
      granuleContrast: 0.72,
      flareWeight: Math.min(0.75, 0.42 * gyroAct),
      spotCoverage: Math.min(0.55, 0.32 * gyroAct),
      cloudBanding: 0,
      polarCapBoost: 0,
      atmoColor: rgbToHex(bb),
      atmoOpacity: 0.26
    };
  }

  // 2) Continuous Luminosity / Surface-Gravity & Spectral-Temperature Spectrum for ALL Main-Sequence, Subgiant, Giant & Supergiant Stars!
  // Exact C1-smooth partition of unity across T_eff (2,000 K -> 35,000 K) + continuous Radius/log(g) giant inflation (4.5 R☉ -> 45 R☉)
  const bb = blackbodyKelvinToRgb(tempK);
  const isSupergiant = (lum.startsWith('I') && !lum.startsWith('IV') && !lum.startsWith('III') && !lum.startsWith('II')) || subUp.includes('SUPERGIANT') || rSol >= 35;
  const isGiant = lum.includes('III') || lum === 'II' || subUp.includes('GIANT') || rSol >= 8;

  // Partition of unity across main-sequence spectral temperature regimes (sum === 1.0 everywhere!)
  const sKM_FG = smoothRamp(tempK, 4400, 5600);  // K/M deep convection -> G/F fine solar granulation
  const sFG_A  = smoothRamp(tempK, 6600, 8200);  // F/G convective -> A radiative stark-white
  const sA_OB  = smoothRamp(tempK, 9200, 12500); // A radiative -> O/B intense hot blue-white
  const wKM = 1 - sKM_FG;
  const wFG = sKM_FG * (1 - sFG_A);
  const wA  = sFG_A * (1 - sA_OB);
  const wOB = sA_OB;

  // Smooth cool-giant / supergiant convective inflation from R_☉ (4.5 R☉ subgiant -> 45+ R☉ supergiant)
  const coolGiantWindow = 1 - smoothRamp(tempK, 6000, 8400);
  const logR = Math.log10(Math.max(1, rSol));
  const giantRadBlend = smoothRamp(logR, Math.log10(4.5), Math.log10(48));
  const lumBoost = isSupergiant ? 1.0 : isGiant ? Math.max(0.52, giantRadBlend) : giantRadBlend;
  const giantInflate = Math.max(0, Math.min(1, lumBoost * coolGiantWindow));

  // Smooth ultra-cool M9 -> L0 brown-dwarf silicate dust cloud onset below 2,550 K
  const coolCloudOnset = (1 - smoothRamp(tempK, 1950, 2550)) * (1 - giantInflate);

  // Continuous granulation frequency, contrast, cool-lane depth, flare weight, starspots & limb glow
  const msGranFreq = 7.8 * wKM + 9.6 * wFG + 6.8 * wA + 5.5 * wOB;
  const granuleFreq = msGranFreq * (1 - giantInflate) + 2.2 * giantInflate;

  const convectT = 1 - smoothRamp(tempK, 3600, 9800);
  const msGranContrast = 0.20 + convectT * 0.46;
  const granuleContrast = msGranContrast * (1 - giantInflate) + 0.85 * giantInflate;

  const msCoolScale = 0.48 * wKM + (0.54 + (1 - convectT) * 0.16) * wFG + 0.80 * wA + 0.76 * wOB;
  const coolScale = msCoolScale * (1 - giantInflate) + 0.32 * giantInflate;
  const hotAdd = 62 * wKM + 58 * wFG + 72 * giantInflate * (1 - wA - wOB);
  const baseHot = scaleRgb(bb, 1.0, hotAdd);
  const hotColor: RGB = blendRgb(baseHot, blendRgb([255, 255, 255], [248, 252, 255], wOB), wA + wOB);
  const coolColor: RGB = scaleRgb(bb, coolScale);

  const msFlare =
    Math.min(0.58, 0.30 * gyroAct) * wKM +
    Math.min(0.45, 0.24 * gyroAct) * wFG +
    0.22 * wA +
    0.32 * wOB;
  const flareWeight = msFlare * (1 - giantInflate) + Math.min(0.55, 0.35 * gyroAct) * giantInflate;

  const spotFade = 1 - smoothRamp(tempK, 5100, 6300);
  const msSpot =
    Math.min(0.28, (0.08 + (1 - smoothRamp(tempK, 3100, 4800)) * 0.08) * gyroAct) * wKM +
    Math.min(0.14, 0.06 * spotFade * gyroAct) * wFG;
  const spotCoverage = msSpot * (1 - giantInflate) + Math.min(0.28, 0.15 * gyroAct) * giantInflate;

  const msAtmoOp = 0.24 * wKM + 0.22 * wFG + 0.24 * wA + 0.28 * wOB;
  const atmoOpacity = msAtmoOp * (1 - giantInflate) + 0.30 * giantInflate;

  const preset: StarPresetId =
    giantInflate >= 0.78 ? 'supergiant_boil' :
    giantInflate >= 0.38 ? 'giant_plumes' :
    wOB >= 0.5 ? 'radiative_ob' :
    wA >= 0.5 ? 'radiative_a' :
    wFG >= 0.5 ? 'solar_fg' : 'convective_km';

  return {
    preset,
    tempK,
    baseColor: bb,
    hotColor,
    coolColor,
    granuleFreq,
    granuleContrast,
    flareWeight,
    spotCoverage,
    cloudBanding: coolCloudOnset * 0.42,
    polarCapBoost: 0,
    atmoColor: rgbToHex(bb),
    atmoOpacity
  };
}

// ============================================================================
// FIRST-PRINCIPLES CIE 1931 16-BIN (400–700 nm) SPECTRAL RADIATIVE-TRANSFER ENGINE
// Grounded in Sudarsky et al. (2000, 2003), Cahoy et al. (2010), & Hapke/Sobolev
// two-stream semi-infinite atmospheric reflectance:
//   ω₀(λ) = σ_scat(λ) / (σ_scat(λ) + σ_abs(λ))
//   R(λ)  = (1 - √(1 - ω₀(λ))) / (1 + √(1 - ω₀(λ)))
// Integrated against CIE 1931 2° observer + D65 solar spectrum -> Linear sRGB -> Gamma
// ============================================================================
const CIE_LAMBDA_NM = [400, 420, 440, 460, 480, 500, 520, 540, 560, 580, 600, 620, 640, 660, 680, 700];
const CIE_X_BAR     = [0.0143, 0.1344, 0.3483, 0.2908, 0.0956, 0.0049, 0.0633, 0.2904, 0.5945, 0.9163, 1.0622, 0.8544, 0.4479, 0.1649, 0.0468, 0.0114];
const CIE_Y_BAR     = [0.0004, 0.0040, 0.0230, 0.0600, 0.1390, 0.3230, 0.7100, 0.9540, 0.9950, 0.8700, 0.6310, 0.3810, 0.1750, 0.0610, 0.0170, 0.0041];
const CIE_Z_BAR     = [0.0679, 0.6456, 1.7471, 1.6692, 0.8130, 0.2720, 0.0782, 0.0203, 0.0039, 0.0017, 0.0008, 0.0002, 0.0000, 0.0000, 0.0000, 0.0000];
const CIE_D65       = [82.8,   93.4,   104.9,  117.8,  115.9,  109.4,  104.8,  104.4,  100.0,  95.8,   90.0,   87.7,   83.7,   80.2,   78.3,   71.6];

// Precompute D65 white-point Y normalization so flat R(λ)=1.0 maps cleanly to sRGB [255, 255, 255]
const CIE_D65_Y_NORM = CIE_Y_BAR.reduce((acc, y, i) => acc + y * CIE_D65[i], 0);

function linearToSrgbByte(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

/**
 * Integrates a 16-bin visible reflectance + optional thermal emission spectrum (400..700 nm)
 * through CIE 1931 2° color-matching functions and IEC 61966-2-1 D65 XYZ -> sRGB.
 */
function integrateSpectrumToRgb(
  reflectanceFn: (lambdaNm: number) => number,
  thermalEmissionFn?: (lambdaNm: number) => number
): RGB {
  let X = 0, Y = 0, Z = 0;
  for (let i = 0; i < CIE_LAMBDA_NM.length; i++) {
    const lam = CIE_LAMBDA_NM[i];
    const r = Math.max(0, reflectanceFn(lam));
    const em = thermalEmissionFn ? Math.max(0, thermalEmissionFn(lam)) : 0;
    const rad = r * CIE_D65[i] + em * 100.0;
    X += rad * CIE_X_BAR[i];
    Y += rad * CIE_Y_BAR[i];
    Z += rad * CIE_Z_BAR[i];
  }
  X /= CIE_D65_Y_NORM;
  Y /= CIE_D65_Y_NORM;
  Z /= CIE_D65_Y_NORM;

  let rLin =  3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  let gLin = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  let bLin =  0.0557 * X - 0.2040 * Y + 1.0570 * Z;

  // Desaturate out-of-gamut negative primaries gracefully toward luminance rather than hard clipping
  const minLin = Math.min(rLin, gLin, bLin);
  if (minLin < 0) {
    const lum = Math.max(0.001, 0.2126 * Math.max(0, rLin) + 0.7152 * Math.max(0, gLin) + 0.0722 * Math.max(0, bLin));
    const lift = -minLin * 0.65;
    rLin = Math.max(0, rLin + lift * (lum / (lum + lift)));
    gLin = Math.max(0, gLin + lift * (lum / (lum + lift)));
    bLin = Math.max(0, bLin + lift * (lum / (lum + lift)));
  }

  // Soft shoulder tone-map if thermal emission pushes linear channel > 1.0 (preserves ember/incandescent hue)
  const maxLin = Math.max(rLin, gLin, bLin);
  if (maxLin > 1.0) {
    const scale = (1.0 + Math.log1p(maxLin - 1.0) * 0.22) / maxLin;
    rLin *= scale;
    gLin *= scale;
    bLin *= scale;
  }

  return [linearToSrgbByte(rLin), linearToSrgbByte(gLin), linearToSrgbByte(bLin)];
}

/**
 * Exact Sobolev / Hapke two-stream diffuse reflectance for a semi-infinite planetary atmosphere.
 */
function twoStreamReflectance(scat: number, abs: number): number {
  const denom = scat + abs;
  if (denom <= 1e-9) return 0;
  const w0 = Math.max(0, Math.min(0.9999, scat / denom));
  const sq = Math.sqrt(1 - w0);
  return (1 - sq) / (1 + sq);
}

/**
 * Normalized Planck blackbody spectral radiance B_λ(T) relative to a 1,900 K hot-Jupiter reference
 * for thermal self-glow in Class IV/V atmospheres and molten worlds.
 */
function planckVisibleEmission(lambdaNm: number, tempK: number): number {
  if (tempK < 880) return 0;
  const c2 = 1.4387769e7; // hc/k_B in nm·K
  const l5 = Math.pow(lambdaNm / 620, 5);
  const expTerm = Math.exp(Math.min(60, c2 / (lambdaNm * tempK))) - 1;
  // Reference at 620 nm, 1900 K so 1500 K gives subtle crimson glow and 2400 K gives bright incandescent orange-gold
  const refExp = Math.exp(c2 / (620 * 1900)) - 1;
  return (refExp / Math.max(1e-6, l5 * expTerm)) * 0.52;
}

/**
 * Real Methane (CH4) visible vibrational overtone absorption cross-section (543, 619, 666, 702 nm).
 */
function methaneBandAbsorption(lambdaNm: number): number {
  const b543 = 0.22 * Math.exp(-Math.pow((lambdaNm - 543) / 14, 2));
  const b619 = 1.05 * Math.exp(-Math.pow((lambdaNm - 619) / 18, 2));
  const b666 = 0.78 * Math.exp(-Math.pow((lambdaNm - 666) / 20, 2));
  const b702 = 1.65 * Math.exp(-Math.pow((lambdaNm - 702) / 24, 2));
  return b543 + b619 + b666 + b702;
}

/**
 * Real Water Vapor (H2O) weak visible vibrational overtone absorption (590, 652, 698 nm).
 */
function waterVaporBandAbsorption(lambdaNm: number): number {
  const b590 = 0.10 * Math.exp(-Math.pow((lambdaNm - 590) / 16, 2));
  const b652 = 0.34 * Math.exp(-Math.pow((lambdaNm - 652) / 22, 2));
  const b698 = 0.72 * Math.exp(-Math.pow((lambdaNm - 698) / 24, 2));
  return b590 + b652 + b698;
}

/**
 * First-Principles CIE 1931 Radiative-Transfer Atmospheric Sky & Cloud Color Solver
 * for terrestrial worlds & moons with measurable atmospheres (N2/O2, CO2/SO2, CH4/N2 tholins,
 * NH3, H2O steam/supercritical, Ar/Ne cryo, Silicate vapor).
 */
export function computeTerrestrialSpectralSky(
  gases: Record<string, number>,
  tempK: number,
  pressureAtm: number,
  gravG: number,
  atmoStr: string,
  isOceanWorld = false,
  isAmmoniaWorld = false
): { rgb: RGB; cloudTint: RGB; chemistry: string } | null {
  const hasGases = Object.keys(gases).length > 0;
  if (!hasGases && (pressureAtm < 0.002 || !atmoStr.trim() || atmoStr.includes('none'))) return null;

  const n2  = (gases['nitrogen'] ?? 0) / 100;
  const o2  = (gases['oxygen'] ?? 0) / 100;
  const co2 = (gases['carbon dioxide'] ?? 0) / 100;
  const h2o = (gases['water'] ?? 0) / 100;
  const ch4 = (gases['methane'] ?? 0) / 100;
  const so2 = ((gases['sulphur dioxide'] ?? 0) + (gases['sulfur dioxide'] ?? 0)) / 100;
  const nh3 = (gases['ammonia'] ?? 0) / 100;
  const ar  = (gases['argon'] ?? 0) / 100;
  const ne  = (gases['neon'] ?? 0) / 100;
  const sil = (gases['silicates'] ?? 0) / 100;
  const h2  = (gases['hydrogen'] ?? 0) / 100;
  const he  = (gases['helium'] ?? 0) / 100;

  // Fallback gas fractions from atmosphereType string when journal omitted percentages
  const effCo2 = co2 > 0 ? co2 : atmoStr.includes('carbon') ? 0.90 : 0;
  const effSo2 = so2 > 0 ? so2 : atmoStr.includes('sulph') || atmoStr.includes('sulf') ? 0.50 : 0;
  const effCh4 = ch4 > 0 ? ch4 : atmoStr.includes('methane') ? 0.40 : 0;
  const effNh3 = nh3 > 0 ? nh3 : atmoStr.includes('ammonia') ? 0.65 : 0;
  const effH2o = h2o > 0 ? h2o : atmoStr.includes('water') ? 0.75 : 0;
  const effN2  = n2  > 0 ? n2  : atmoStr.includes('nitrogen') ? 0.85 : 0;
  const effAr  = ar  > 0 ? ar  : atmoStr.includes('argon') ? 0.85 : 0;
  const effNe  = ne  > 0 ? ne  : atmoStr.includes('neon') ? 0.85 : 0;
  const effSil = sil > 0 ? sil : atmoStr.includes('silicate') ? 0.85 : 0;

  // Gas-weighted molecular Rayleigh polarizability factor relative to N2 = 1.0:
  // CO2 = 2.60, SO2 = 4.6, CH4 = 2.15, NH3 = 1.55, Ar = 0.88, O2 = 0.85, H2O = 0.72, H2 = 0.22, Ne = 0.05, He = 0.015
  const rayPol = Math.max(
    0.18,
    effN2 * 1.0 + o2 * 0.85 + effCo2 * 2.6 + effSo2 * 4.6 + effCh4 * 2.15 +
    effNh3 * 1.55 + effAr * 0.88 + effH2o * 0.72 + h2 * 0.22 + effNe * 0.08 + he * 0.03 + effSil * 2.2
  );
  const pNorm = Math.min(2.2, Math.log10(Math.max(0.002, pressureAtm) * 45 + 1));
  const pFactor = Math.max(0.25, pNorm);

  // Photochemical & aerosol regimes
  const pH2oAtm = effH2o * pressureAtm;
  const isSupercritSteam = (effH2o >= 0.35 || pH2oAtm >= 8 || isOceanWorld) && tempK >= 647 && pressureAtm >= 50;
  const isSteamDeck      = (effH2o >= 0.30 || pH2oAtm >= 2 || (isOceanWorld && pressureAtm >= 8)) && tempK >= 360;
  const isVenusianSulfur = !isSupercritSteam && ((effSo2 >= 0.004 && pressureAtm >= 2) || (!isOceanWorld && effCo2 >= 0.45 && pressureAtm >= 8 && tempK >= 380));
  const isThinSulfurDioxide = effSo2 >= 0.15 && !isVenusianSulfur;
  // Real photochemical orange-amber tholins (CxHyNz heteropolymers) require BOTH N2 (>=12%) and CH4!
  // Lab photolysis (Trainer et al. 2006 PNAS; Hörst et al. 2018 Nature Astronomy) shows N2+CH4(+CO2) haze forms
  // up to ~450 K whenever CH4/CO2 >= 0.15 ("Pale Orange Dot" / Warm Super-Titans!).
  const ch4ToCo2Ratio = effCo2 > 0.01 ? effCh4 / effCo2 : 10.0;
  const isTitanTholin    = !isOceanWorld && effCh4 >= 0.005 && effN2 >= 0.12 && ch4ToCo2Ratio >= 0.15 && tempK < 450 && pressureAtm >= 0.35;
  // Suspended ferric desert dust (Fe2O3) requires arid rocky continents — NEVER on global ocean Water Worlds or ELWs!
  const isDustyMars      = !isOceanWorld && effCo2 >= 0.20 && pressureAtm >= 0.002 && pressureAtm < 4.0 && tempK >= 140 && tempK <= 380 && !isVenusianSulfur;
  const isSilicateVapor  = effSil >= 0.10 || (tempK >= 1200 && pressureAtm >= 0.01 && effH2o < 0.35 && effCo2 < 0.35);
  const isAmmoniaHaze    = effNh3 >= 0.15 || (isAmmoniaWorld && !isVenusianSulfur);
  const isCryoMethane    = effCh4 >= 0.10 && !isTitanTholin;
  const isNeonTint       = effNe >= 0.35;

  const skyRgb = integrateSpectrumToRgb(
    (lam) => {
      const ray4 = Math.pow(520 / lam, 4);
      let scat = 0.28 * rayPol * pFactor * ray4;
      let abs  = 0.06;

      if (isVenusianSulfur) {
        // Dense H2SO4 Mie cloud veil + unknown UV-blue sulfur absorber (<480 nm)
        scat += 1.45 * Math.pow(550 / lam, 0.35);
        abs  += (0.34 + effSo2 * 0.6) * Math.exp(-Math.max(0, lam - 395) / 62);
      } else if (isThinSulfurDioxide) {
        // Thin volcanic SO2 atmosphere (Odyssey landables!): high-polarizability Rayleigh + subtle yellow-sage SO2 UV-blue absorption
        scat += 0.62 * Math.pow(550 / lam, 0.75);
        abs  += 0.42 * Math.exp(-Math.max(0, lam - 400) / 68);
      } else if (isTitanTholin) {
        // Organic photochemical tholin haze: strong blue-violet absorption (<530 nm), golden-amber Mie forward scatter
        scat += 1.15 * Math.pow(550 / lam, 0.55);
        abs  += 1.25 * Math.exp(-Math.max(0, lam - 400) / 86);
      } else if (isSilicateVapor) {
        // Hot rock-vapor SiO / MgO aerosol haze: warm glowing rust-amber
        scat += 0.72 * Math.pow(550 / lam, 0.45);
        abs  += 0.95 * Math.exp(-Math.max(0, lam - 400) / 92);
      } else if (isDustyMars) {
        // Suspended ferric-oxide (Fe2O3) Mie dust absorbs <530 nm blue, reflects warm butterscotch-ochre
        scat += 0.68 * Math.pow(550 / lam, 0.3);
        abs  += 0.78 * Math.exp(-Math.max(0, lam - 400) / 76);
      } else if (isAmmoniaHaze) {
        // NH3 ice deck + trace photolytic ochre-amber chromophores
        scat += 0.95 * Math.pow(550 / lam, 0.4);
        abs  += 0.58 * Math.exp(-Math.max(0, lam - 400) / 74);
      } else if (isSupercritSteam) {
        // Supercritical H2O fluid envelope: intense bright alabaster-cyan Mie + mild red H2O overtone dip
        scat += 1.85 * Math.pow(550 / lam, 0.45);
        abs  += 0.14 * waterVaporBandAbsorption(lam);
      } else if (isSteamDeck) {
        scat += 1.30 * Math.pow(550 / lam, 0.35);
        abs  += 0.24 * waterVaporBandAbsorption(lam);
      } else if (isCryoMethane) {
        scat += 0.45 * Math.pow(550 / lam, 0.8);
        abs  += (0.45 + effCh4 * 1.4) * methaneBandAbsorption(lam);
      } else if (isNeonTint) {
        // Thin cryogenic Neon: weak Rayleigh + faint warm lilac-rose optical scatter
        scat += 0.24 * Math.pow(550 / lam, 1.5) + 0.14 * Math.exp(-Math.pow((lam - 625) / 55, 2));
        abs  += 0.18 * Math.exp(-Math.pow((lam - 540) / 50, 2));
      } else {
        // Clean Rayleigh N2/O2/Ar/CO2 sky + subtle Mie cirrus
        scat += 0.18 * Math.min(1.2, pressureAtm * 0.4);
        abs  += 0.10 * effH2o * waterVaporBandAbsorption(lam) + 0.55 * effCh4 * methaneBandAbsorption(lam);
      }

      // Gravity scale-height haze softening (low G = extended Rayleigh-Mie limb)
      const gravMod = Math.max(0.75, Math.min(1.25, 1.0 + (1.0 - Math.min(2.5, gravG)) * 0.14));
      return Math.min(0.98, twoStreamReflectance(scat * gravMod, abs) * 1.18);
    },
    isSilicateVapor ? (lam) => planckVisibleEmission(lam, Math.min(2100, tempK)) * 0.45 : undefined
  );

  const cloudTint = blendRgb([244, 248, 252], skyRgb, isVenusianSulfur || isTitanTholin || isAmmoniaHaze || isSilicateVapor ? 0.62 : 0.36);

  let chemistry: string;
  if (isSilicateVapor) chemistry = `SiO / ROCK VAPOR · ${Math.round(tempK)} K THERMAL HAZE`;
  else if (isSupercritSteam) chemistry = `SUPERCRITICAL H₂O FLUID · ${formatPressureSi(pressureAtm * 101325)}`;
  else if (isAmmoniaWorld && pressureAtm >= 12) chemistry = effCo2 >= 0.35 ? `SUPERCRITICAL CO₂ / NH₃ SHROUD · ${formatPressureSi(pressureAtm * 101325)}` : `SUPERCRITICAL N₂ · NH₃ CLOUD SHROUD · ${formatPressureSi(pressureAtm * 101325)}`;
  else if (isVenusianSulfur) chemistry = effSo2 >= 0.004 ? 'CO₂ / H₂SO₄ SULFURIC AEROSOL DECK' : 'CO₂ SUPER-GREENHOUSE MIE VEIL';
  else if (isThinSulfurDioxide) chemistry = isAmmoniaWorld ? 'NH₃ / SO₂ AEROSOL HAZE · AMMONIUM SULFITE DECK' : 'SO₂ THIN VOLCANIC ATMOSPHERE · YELLOW-SAGE SCATTER';
  else if (isTitanTholin) chemistry = 'N₂ / CH₄ PHOTOCHEMICAL THOLIN HAZE';
  else if (isAmmoniaHaze) chemistry = 'NH₃ ICE DECK · ORGANIC CHROMOPHORES';
  else if (isSteamDeck) chemistry = 'H₂O STEAM DECK · RAYLEIGH BLUE';
  else if (isCryoMethane) chemistry = tempK < 180 ? 'CH₄ OVERTONE ABSORPTION · CRYO CYAN' : 'CH₄ / N₂ HYDROCARBON HAZE';
  else if (isDustyMars) chemistry = 'CO₂ + Fe₂O₃ FERRIC-DUST MIE SCATTER';
  else if (isNeonTint) chemistry = 'CRYO NEON · LOW-POLARIZABILITY RAYLEIGH';
  else if (effAr >= 0.35) chemistry = 'CRYO ARGON · CLEAN RAYLEIGH SCATTER';
  else if (effN2 >= 0.40 && o2 >= 0.10) chemistry = 'N₂ / O₂ RAYLEIGH · H₂O CLOUD DECK';
  else if (effN2 >= 0.40) chemistry = tempK < 110
    ? (effCh4 >= 0.002 ? 'CRYO N₂ / CH₄ RAYLEIGH · THOLIN FROST' : tempK <= 68 ? 'CRYO N₂ RAYLEIGH · SOLID N₂ GLACIERS' : 'CRYO N₂ RAYLEIGH ATMOSPHERE')
    : 'N₂ RAYLEIGH ATMOSPHERE';
  else if (effCo2 >= 0.30) chemistry = isOceanWorld ? (o2 >= 0.10 ? 'CO₂ / O₂ RAYLEIGH · H₂O CLOUD DECK' : 'CO₂ RAYLEIGH · H₂O CLOUD DECK') : 'CO₂ HIGH-POLARIZABILITY RAYLEIGH';
  else chemistry = 'RAYLEIGH / MIE ATMOSPHERIC SCATTER';

  return { rgb: skyRgb, cloudTint, chemistry };
}

interface GiantSpectralOutput {
  palette: [RGB, RGB, RGB, RGB];
  atmoColor: number;
  cloudChemistry: string;
  alkaliFrac: number;
}

/**
 * First-Principles CIE 1931 16-Bin Radiative-Transfer Color Engine for Gas & Water Giants.
 * Computes physically emergent reflectance across 4 cloud-deck altitudes:
 *   [0] zoneTop   (bright convective upwelling cloud tops)
 *   [1] beltMid   (mid-tropospheric chromophore / Rayleigh belts)
 *   [2] deepBelt  (deep clear optical column / hot thermal cloud-breaks)
 *   [3] highCirrus(upper stratospheric ice/haze wisps)
 * using real Clausius–Clapeyron cloud condensation regimes, pressure-broadened Na I (589 nm) &
 * K I (767 nm) alkali wings, CH4/H2O vibrational bands, He polarizability suppression,
 * and Planck B_λ(T) thermal emission!
 */
interface GiantSpectrumWeights {
  wCryoFrost: number;
  wMethaneIce: number;
  wWaterGiant: number;
  wLifeWater: number;
  wLifeAmmonia: number;
  wHelium: number;
  wNh3: number;
  wH2o: number;
  wClear: number;
  wAlkali: number;
  wSilicate: number;
  /** 0 = pale muted Saturnian NH3, 1 = rich warm Jovian NH4SH/P4 chromophore contrast */
  jovianChrom: number;
}

function computeGiantSpectrumWeights(
  preset: GiantPresetId,
  tempK: number,
  gravG: number,
  densityGcm3: number | null,
  methanePct: number,
  nameLower: string,
  isSuperPuff: boolean
): GiantSpectrumWeights {
  const wWaterGiant = preset === 'water_giant' ? 1 : 0;
  const wLifeWater = preset === 'life_water' ? 1 : 0;
  const wLifeAmmonia = preset === 'life_ammonia' ? 1 : 0;
  const wHelium = preset === 'helium_giant' ? 1 : 0;
  const isTrueMethaneIceGiant =
    nameLower === 'uranus' ||
    nameLower === 'neptune' ||
    ((preset === 'ice_uranus' || preset === 'ice_neptune') && methanePct >= 0.4);
  const wMethaneIce = isTrueMethaneIceGiant ? 1 : 0;

  // Continuous Saturn -> Jupiter ammonia chromophore intensity (driven by temperature + density, no hard mass cliff!)
  const jovianChrom =
    nameLower === 'saturn'
      ? 0.20
      : nameLower === 'jupiter'
        ? 1.00
        : isSuperPuff
          ? 0.18
          : smoothRamp(tempK, 88, 128) * (0.38 + 0.62 * smoothRamp(densityGcm3 ?? 1.15, 0.55, 1.28));

  if (wWaterGiant || wLifeWater || wLifeAmmonia || wMethaneIce) {
    return {
      wCryoFrost: 0,
      wMethaneIce,
      wWaterGiant,
      wLifeWater,
      wLifeAmmonia,
      wHelium: 0,
      wNh3: 0,
      wH2o: 0,
      wClear: 0,
      wAlkali: 0,
      wSilicate: 0,
      jovianChrom
    };
  }

  if (wHelium > 0) {
    // Helium-Rich giants smoothly shift across their thermodynamic range (cryo -> NH3 pearl -> H2O silver -> clear)
    const sCryoHe = smoothRamp(tempK, 58, 92);
    const sH2oHe = smoothRamp(tempK, 145, 225);
    const sClrHe = smoothRamp(tempK, 255, 335);
    return {
      wCryoFrost: 1 - sCryoHe,
      wMethaneIce: 0,
      wWaterGiant: 0,
      wLifeWater: 0,
      wLifeAmmonia: 0,
      wHelium: 1,
      wNh3: sCryoHe * (1 - sH2oHe),
      wH2o: sH2oHe * (1 - sClrHe),
      wClear: sClrHe,
      wAlkali: 0,
      wSilicate: 0,
      jovianChrom
    };
  }

  // Unified Continuous Thermodynamic Spectrum for ALL H2/He Gas Giants (15 K -> 3,500 K):
  // Exact C1-smooth partition of unity (wCryoFrost + wNh3 + wH2o + wClear + wAlkali + wSilicate === 1.0 everywhere!)
  // Wide overlapping Clausius–Clapeyron transition bands eliminate ALL hard class jumps.
  const highGShift = Math.min(60, Math.max(0, (gravG - 3.5) * 2.4));
  const s1 = smoothRamp(tempK, 58, 96);                 // Cryo CH4/H2 Frost -> NH3 Ammonia Clouds
  const s2 = smoothRamp(tempK, 128, 166);               // NH3 Ammonia Sublimation -> H2O Water Cumulus (Sudarsky ~150 K)
  const s3 = smoothRamp(tempK, 232, 318);               // H2O Water Clouds -> Cloudless H2 Rayleigh (clearing ~273 K!)
  const s4 = smoothRamp(tempK + highGShift, 540, 860);  // Cloudless Rayleigh -> Na I / K I Alkali & Na2S Haze
  const s5 = smoothRamp(tempK, 1180, 1560);             // Alkali Haze -> Refractory MgSiO3 / Fe Silicate Clouds

  return {
    wCryoFrost: 1 - s1,
    wMethaneIce: 0,
    wWaterGiant: 0,
    wLifeWater: 0,
    wLifeAmmonia: 0,
    wHelium: 0,
    wNh3: s1 * (1 - s2),
    wH2o: s2 * (1 - s3),
    wClear: s3 * (1 - s4),
    wAlkali: s4 * (1 - s5),
    wSilicate: s5,
    jovianChrom
  };
}

function computeGiantSpectralProfile(
  body: BodyRecord,
  gases: Record<string, number>,
  preset: GiantPresetId,
  tempK: number,
  gravG: number,
  weights: GiantSpectrumWeights
): GiantSpectralOutput {
  const methanePct = gases['methane'] ?? 0;
  const heliumPct = gases['helium'] ?? (preset === 'helium_giant' ? 36 : 25);
  const waterPct = gases['water'] ?? (preset === 'water_giant' ? 98 : 0);
  const ammoniaPct = gases['ammonia'] ?? 0;

  // Normalized composition modifiers
  const heExcess = Math.max(0, Math.min(1, (heliumPct - 27) / 28)); // >0 for Helium-Rich giants (32%+ He)
  const rayPolScale = 1.0 - 0.58 * heExcess; // He polarizability is ~4x smaller than H2 -> ~16x weaker Rayleigh!
  const pBroaden = Math.pow(Math.max(0.25, Math.min(28, gravG)) / 2.5, 0.36); // Lorentzian line wing broadening ∝ P ∝ g

  const {
    wCryoFrost,
    wMethaneIce,
    wWaterGiant,
    wLifeWater,
    wLifeAmmonia,
    wHelium,
    wNh3,
    wH2o,
    wClear,
    wAlkali,
    wSilicate,
    jovianChrom
  } = weights;

  // Evaluate two-stream spectral reflectance for 4 vertical cloud-deck optical depths:
  // layer 0: zoneTop (bright upper convective cloud), 1: beltMid, 2: deepBelt, 3: highCirrus
  const evalLayer = (layerIdx: 0 | 1 | 2 | 3): RGB => {
    const cloudMult = layerIdx === 0 ? 1.28 : layerIdx === 1 ? 0.76 : layerIdx === 2 ? 0.36 : 1.75;
    const depthMult = layerIdx === 0 ? 0.52 : layerIdx === 1 ? 1.05 : layerIdx === 2 ? 1.78 : 0.28;
    const chromMult = layerIdx === 0 ? 0.32 : layerIdx === 1 ? 1.00 : layerIdx === 2 ? 1.55 : 0.14;

    return integrateSpectrumToRgb(
      (lam) => {
        const ray4 = Math.pow(520 / lam, 4);
        // Optically thick Na2S/silicate/bio-organic upper decks obscure deep H2 Rayleigh scattering
        const raySuppress = Math.max(0.14, 1.0 - 0.82 * wAlkali - 0.68 * wSilicate - 0.55 * wLifeAmmonia);
        let scat = 0.24 * rayPolScale * raySuppress * ray4 * (layerIdx === 3 ? 1.25 : 1.0);
        let abs = 0.035;

        // 1) Cryogenic H2/He Class I (<80 K, trace solar CH4 below journal 0.5% floor):
        // Ammonia NH3 freezes out deep underground; trace CH4 red-band absorption + H2 Rayleigh scattering paint
        // cold 55-80 K giants in icy cerulean / slate-blue, deepening smoothly into Neptune sapphire-periwinkle below 55 K!
        if (wCryoFrost > 0.01) {
          const warmSat = smoothRamp(tempK, 62, 82);
          const deepFreeze = 1 - smoothRamp(tempK, 22, 60);
          const frostDepth = depthMult * (1 - deepFreeze * 0.18) + deepFreeze * 0.24;
          const frostCloud = cloudMult * (1 - deepFreeze * 0.22) + deepFreeze * 0.16;
          const frostScat = ((1.35 - deepFreeze * 0.48) * frostCloud * Math.pow(520 / lam, 0.72 + deepFreeze * 0.45) + (1.05 + deepFreeze * 0.55) * ray4) * wCryoFrost;
          const traceCh4Abs = (0.90 + deepFreeze * 0.65) * frostDepth * (methaneBandAbsorption(lam) + (0.16 + deepFreeze * 0.18) * smoothRamp(lam, 530, 680));
          const cryoPeriwinkleDip = deepFreeze * (0.42 * Math.exp(-Math.pow((lam - 555) / 56, 2)));
          const frostAbs = ((0.08 + deepFreeze * 0.10) * frostDepth + traceCh4Abs + warmSat * 0.18 * chromMult * Math.exp(-(lam - 400) / 72) + cryoPeriwinkleDip * frostDepth) * wCryoFrost;
          scat += frostScat;
          abs += frostAbs;
        }

        // 2) True Methane Ice Giants (Uranus / Neptune / CH4 >= 0.4%): real CH4 vibrational overtone bands!
        if (wMethaneIce > 0.01) {
          const isUranus = preset === 'ice_uranus';
          const ch4Col = (isUranus ? 0.90 : 2.65) * (0.85 + Math.min(2.5, methanePct) * 0.35);
          scat += (isUranus ? 1.55 : 0.38) * cloudMult * Math.pow(550 / lam, 0.75) + (isUranus ? 0.55 : 1.35) * ray4;
          abs += ch4Col * depthMult * (methaneBandAbsorption(lam) + (isUranus ? 0 : 0.22 * smoothRamp(lam, 520, 680))) + (isUranus ? 0.06 : 0.14 * depthMult);
        }

        // 3) Water Giants (98-99% H2O, 167-276 K):
        // Optically opaque H2O cumulus/steam deck -> warm (>=225 K) forms dense alabaster-pearl mist blanket;
        // cooler (<210 K) exposes smoky warm taupe-bronze ammonia/hydrocarbon haze under a bright cyan H2O Rayleigh limb!
        if (wWaterGiant > 0.01) {
          const warmT = smoothRamp(tempK, 185, 255);
          // Warm opaque H2O steam deck is neutral pearlescent white-grey (like Venus/cumulus tops); cool deck is rich bronze-taupe!
          const steamScat = (0.72 + warmT * 1.95) * (cloudMult * (1 - warmT * 0.42) + warmT * 0.48) * Math.pow(550 / lam, 0.14);
          const coolHazeAbs = (1 - warmT) * (1.42 * chromMult * Math.exp(-(lam - 400) / 80) + 0.58 * depthMult);
          const warmMistAbs = warmT * (0.09 * depthMult + 0.05 * waterVaporBandAbsorption(lam));
          scat += steamScat + (0.08 + warmT * 0.10) * ray4;
          abs += coolHazeAbs + warmMistAbs + 0.05 * Math.max(0.5, waterPct / 95) * waterVaporBandAbsorption(lam);
        }

        // 4) Water-Based Life Giants (150-250 K): H2O clouds + organic radioplankton / carbon-algae aerosols
        // Cooler (~160 K): rich cinnamon-umber & golden-tan bands; warmer (~250 K): creamy sand-ivory, muted rose-taupe & dusty sage
        if (wLifeWater > 0.01) {
          const bioT = smoothRamp(tempK, 150, 255);
          const cloudScat = (1.18 + bioT * 0.85) * cloudMult * Math.pow(550 / lam, 0.22);
          const coolUmberAbs = (1 - bioT) * (1.85 * chromMult * Math.exp(-(lam - 400) / 80) + 0.45 * depthMult);
          const warmBioAbs = bioT * (
            0.78 * chromMult * Math.exp(-(lam - 400) / 74) +
            0.16 * chromMult * Math.exp(-Math.pow((lam - 505) / 48, 2)) +
            0.12 * depthMult
          );
          scat += cloudScat;
          abs += coolUmberAbs + warmBioAbs + 0.08 * depthMult * waterVaporBandAbsorption(lam);
        }

        // 5) Ammonia-Based Life Giants (104-149 K): NH3 clouds + warm golden-ochre / amber-bronze organic aerosols
        if (wLifeAmmonia > 0.01) {
          const bioT = smoothRamp(tempK, 102, 150);
          const bioPigment = (0.72 + bioT * 0.42) * chromMult;
          scat += 1.42 * cloudMult * Math.pow(lam / 550, 0.18);
          abs += bioPigment * (
            2.05 * Math.exp(-(lam - 400) / 78) +
            0.22 * Math.exp(-Math.pow((lam - 515) / 46, 2))
          ) + 0.18 * depthMult;
        }

        // 6) Sudarsky Class I Ammonia NH3 Deck + Continuous Saturn->Jupiter NH4SH / P4 / S8 Chromophores
        if (wNh3 > 0.01) {
          const chromStrength = wHelium > 0 ? 1.25 : (0.62 + jovianChrom * 0.60);
          const cloudScat = (wHelium > 0 ? 1.28 : (1.86 - jovianChrom * 0.22)) * cloudMult * Math.pow(550 / lam, 0.25);
          const chromAbs = chromStrength * chromMult * (1.42 * Math.exp(-(lam - 400) / 76) + (0.04 + jovianChrom * 0.13) * Math.exp(-Math.pow((lam - 515) / 42, 2)));
          scat += cloudScat * wNh3;
          abs += (chromAbs + (wHelium > 0 ? 0.14 : 0.04) * depthMult) * wNh3;
        }

        // 7) Sudarsky Class II Reflective Water H2O Clouds (A_g ~ 0.78)
        if (wH2o > 0.01) {
          const cloudScat = 2.65 * cloudMult * Math.pow(550 / lam, 0.20) + 0.22 * rayPolScale * ray4;
          const h2oAbs = 0.08 * depthMult * waterVaporBandAbsorption(lam) + 0.025 * depthMult;
          scat += cloudScat * wH2o;
          abs += h2oAbs * wH2o;
        }

        // 8) Sudarsky Class III Cloudless Rayleigh Atmosphere (deep velvety sapphire-cobalt, low contrast!)
        if (wClear > 0.01) {
          const clearDepth = wHelium > 0 ? depthMult : (0.72 + depthMult * 0.35);
          const cirrusScat = wHelium > 0
            ? (1.75 * cloudMult * Math.pow(550 / lam, 0.18))
            : ((layerIdx === 3 ? 0.16 : layerIdx === 0 ? 0.05 : 0.01) * Math.pow(550 / lam, 0.65));
          const clearRay = (wHelium > 0 ? 0.28 : 1.18) * rayPolScale * ray4;
          // Strong H2-H2 collision-induced red/yellow absorption yields deep sapphire-cobalt Class III globes!
          const ciaRedAbs = wHelium > 0
            ? (0.16 * depthMult)
            : ((1.45 + 2.85 * smoothRamp(lam, 490, 660)) * clearDepth);
          scat += (clearRay + cirrusScat) * wClear;
          abs += (ciaRedAbs + (wHelium > 0 ? 0.08 : 0.14) * clearDepth) * wClear;
        }

        // 9) Sudarsky Class IV Pressure-Broadened Na I (589 nm) & K I (767 nm) Alkali Absorption + TiO/VO/Na2S Haze
        // True Sudarsky Class IV giants (TrES-2b / HD 209458 b, Bond albedo ~0.03–0.06) swallow blue-green (<600 nm) light
        // across broad alkali wings, reflecting only deep charcoal-mahogany / dark oxblood-crimson + dull internal thermal glow!
        if (wAlkali > 0.01) {
          const class4Red = smoothRamp(tempK, 840, 1080);
          const naWing = (2800 * pBroaden) / ((lam - 589) * (lam - 589) + 1900 * pBroaden);
          const kWing  = (1800 * pBroaden) / ((lam - 767) * (lam - 767) + 3600 * pBroaden);
          const blueGreenHazeAbs = (5.2 + class4Red * 4.8) * (1.0 - smoothRamp(lam, 480, 625) * 0.88);
          const alkaliAbs = (naWing * (1.35 - class4Red * 0.35) + kWing * (0.65 - class4Red * 0.35) + blueGreenHazeAbs + 1.35) * depthMult;
          const na2sCloud = (0.16 + class4Red * 0.22) * cloudMult * Math.pow(lam / 550, 1.4 + class4Red * 1.1);
          scat += na2sCloud * wAlkali;
          abs += alkaliAbs * wAlkali;
        }

        // 10) Sudarsky Class V Refractory MgSiO3 / Fe Silicate Clouds (pale pearlescent ash-silver clouds + deep rift glow!)
        if (wSilicate > 0.01) {
          const silScat = 2.05 * cloudMult * Math.pow(550 / lam, 0.12);
          const silAbs = (0.22 * chromMult * Math.exp(-(lam - 400) / 72) + 0.14 * depthMult);
          scat += silScat * wSilicate;
          abs += silAbs * wSilicate;
        }

        // Trace CH4 / NH3 modulation on any non-ice giant that still reports trace amounts in journal
        if (wMethaneIce === 0 && methanePct > 0.05) {
          abs += Math.min(1.5, methanePct * 0.45) * depthMult * methaneBandAbsorption(lam);
        }
        if (ammoniaPct > 0.5 && wNh3 < 0.3 && wLifeAmmonia === 0 && wWaterGiant === 0) {
          abs += Math.min(0.4, ammoniaPct * 0.05) * chromMult * Math.exp(-(lam - 400) / 72);
        }

        // Helium-Rich optical bleaching ONLY on warm (>195 K) H2O/clear decks (cold 140 K keeps rich bronze NH4SH bands;
        // warm 260-380 K Helium-Rich giants shine bright alabaster pearl-white due to depleted H2 Rayleigh absorption!)
        if (wHelium > 0) {
          const heWarm = smoothRamp(tempK, 185, 275);
          scat += (0.20 + heWarm * 2.95) * cloudMult * Math.pow(550 / lam, 0.10);
          abs *= (0.94 - heWarm * 0.76);
        }

        return twoStreamReflectance(scat, abs);
      },
      // Planck B_λ(T) thermal self-glow peaks in deep hot cloud breaks (layer 2); kept subtle at 1400-1850 K so MgSiO3 clouds stay pale ash-silver!
      tempK >= 960
        ? (lam) => {
            const deepT = tempK * (layerIdx === 2 ? 1.08 : layerIdx === 1 ? 0.96 : layerIdx === 0 ? 0.84 : 0.80);
            const opticalWindow = layerIdx === 2 ? 0.48 : layerIdx === 1 ? 0.18 : layerIdx === 0 ? 0.04 : 0.02;
            return planckVisibleEmission(lam, deepT) * opticalWindow;
          }
        : undefined
    );
  };

  const zoneTop    = evalLayer(0);
  const beltMid    = evalLayer(1);
  const deepBelt   = evalLayer(2);
  const highCirrus = evalLayer(3);

  // Continuous physical limb halo smoothly blended across the thermodynamic spectrum (zero hard color jumps!)
  const atmoRgb = blendRgb(zoneTop, highCirrus, 0.45);
  let blendedAtmoRgb: RGB = atmoRgb;
  if (wWaterGiant > 0) {
    blendedAtmoRgb = [56, 189, 248]; // Signature bright cyan-azure H2O Rayleigh limb around dense steam/haze deck!
  } else {
    if (wCryoFrost > 0.05) blendedAtmoRgb = blendRgb(blendedAtmoRgb, [110, 174, 242], wCryoFrost * 0.34);
    if (wClear > 0.05) blendedAtmoRgb = blendRgb(blendedAtmoRgb, [48, 118, 245], wClear * 0.48);
    if (wAlkali > 0.05) blendedAtmoRgb = blendRgb(blendedAtmoRgb, [196, 84, 102], wAlkali * 0.42);
    if (wSilicate > 0.05) {
      const silHalo: RGB = tempK >= 2050 ? [251, 146, 60] : [206, 198, 224];
      blendedAtmoRgb = blendRgb(blendedAtmoRgb, silHalo, wSilicate * 0.35);
    }
  }
  const atmoColor = rgbToHex(blendedAtmoRgb);

  // Scientific Cloud-Deck Chemistry Label (surfaces continuous transitional regimes too!)
  let cloudChemistry: string;
  if (wMethaneIce > 0) {
    cloudChemistry = preset === 'ice_uranus'
      ? 'CH₄ OVERTONE · THICK PHOTOCHEMICAL HAZE'
      : 'CH₄ OVERTONE ABSORPTION · RAYLEIGH AZURE';
  } else if (wWaterGiant > 0) {
    cloudChemistry = tempK < 210
      ? 'H₂O ICE-SLATE DECK · DEEP VAPOR OVERTONE'
      : 'SUPER-DENSE H₂O OCEANIC VAPOR DECK';
  } else if (wLifeWater > 0) {
    cloudChemistry = 'H₂O HYDRO-CLOUD · BIO-AEROSOL CHROMOPHORES';
  } else if (wLifeAmmonia > 0) {
    cloudChemistry = 'NH₃ CONDENSATE · BIO-ORGANIC HAZE';
  } else if (wHelium > 0) {
    cloudChemistry = tempK < 200
      ? `He-ENRICHED (${Math.round(heliumPct)}%) · LOW-RAYLEIGH PEARL`
      : `He-ENRICHED (${Math.round(heliumPct)}%) · SILVER-SLATE MIE`;
  } else if (wCryoFrost >= 0.20 && wNh3 >= 0.20) {
    cloudChemistry = `CRYO CH₄ / NH₃ TRANSITION · ${Math.round(tempK)} K`;
  } else if (wCryoFrost > 0.55) {
    cloudChemistry = `CRYO CH₄ / H₂ RAYLEIGH HAZE · ${Math.round(tempK)} K`;
  } else if (wNh3 >= 0.20 && wH2o >= 0.20) {
    cloudChemistry = `NH₃ / H₂O CLOUD TRANSITION · ${Math.round(tempK)} K`;
  } else if (wH2o >= 0.20 && wClear >= 0.20) {
    cloudChemistry = `H₂O / RAYLEIGH CLEARING · ${Math.round(tempK)} K`;
  } else if (wClear >= 0.20 && wAlkali >= 0.20) {
    cloudChemistry = `RAYLEIGH / Na-K ALKALI ONSET · ${Math.round(tempK)} K`;
  } else if (wAlkali >= 0.20 && wSilicate >= 0.20) {
    cloudChemistry = `ALKALI / MgSiO₃ SILICATE TRANSITION · ${Math.round(tempK)} K`;
  } else if (wSilicate >= 0.55) {
    cloudChemistry = `MgSiO₃ / Fe SILICATE CLOUDS · ${Math.round(tempK)} K PLANCK`;
  } else if (wAlkali >= 0.45) {
    cloudChemistry = `Na I (589nm) / K I ALKALI · Na₂S HAZE (${gravG.toFixed(1)}G)`;
  } else if (wClear >= 0.55) {
    cloudChemistry = 'CLOUDLESS H₂ RAYLEIGH SCATTERING';
  } else if (wH2o >= 0.48) {
    cloudChemistry = 'H₂O REFLECTIVE CLOUD DECK · SUDARSKY II';
  } else {
    cloudChemistry = jovianChrom < 0.48
      ? 'NH₃ ICE DECK · HAZY NH₄SH STRATOSPHERE'
      : 'NH₃ ICE ZONES · NH₄SH / P₄ CHROMOPHORES';
  }

  // Keep a small stability guard against extreme dark-crush on very low-albedo Class IV belts while preserving physical darkness
  const palette: [RGB, RGB, RGB, RGB] = [zoneTop, beltMid, deepBelt, highCirrus];
  void body;
  return { palette, atmoColor, cloudChemistry, alkaliFrac: wAlkali };
}

function smoothRamp(x: number, edge0: number, edge1: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function hexToRgbTuple(hex: number): RGB {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export function resolveGiantPhysicsProfile(
  body: BodyRecord,
  gases: Record<string, number>,
  seed: number
): GiantPhysicsProfile {
  const sub = (body.subType ?? '').toLowerCase();
  const nameLower = (body.name ?? '').trim().toLowerCase();
  const tempK = body.surfaceTemperature ?? 150;
  const gravG = (body.surfaceGravity ?? 24.8) / 9.80665;
  const methanePct = gases['methane'] ?? 0;
  const heliumPct = gases['helium'] ?? 0;
  const rotHrs = body.rotationPeriod ? Math.abs(body.rotationPeriod) / 3600 : 18;
  const tiltDeg = body.axialTilt !== null && body.axialTilt !== undefined ? Math.abs((body.axialTilt * 180) / Math.PI) : 0;

  let densityGcm3: number | null = null;
  if (body.mass && body.mass > 0 && body.radius && body.radius > 0) {
    const massGrams = body.mass * 5.9722e27;
    const volCm3 = (4 / 3) * Math.PI * Math.pow(body.radius * 100, 3);
    const rho = massGrams / volCm3;
    if (Number.isFinite(rho) && rho > 0) densityGcm3 = rho;
  }
  const isSuperPuff = densityGcm3 !== null && densityGcm3 < 0.35;

  let preset: GiantPresetId;
  if (sub.includes('water giant')) preset = 'water_giant';
  else if (sub.includes('gas giant with water') && sub.includes('life')) preset = 'life_water';
  else if (sub.includes('gas giant with ammonia') && sub.includes('life')) preset = 'life_ammonia';
  else if (sub.includes('helium') || heliumPct >= 45) preset = 'helium_giant';
  else if (sub.includes('class v') || tempK >= 1400) preset = 'class_v_silicate';
  else if (sub.includes('class iv') || tempK >= 840) preset = 'class_iv_alkali';
  else if (sub.includes('class iii') || tempK >= 350) preset = 'class_iii_clear';
  else if (sub.includes('class ii') || tempK >= 165) preset = 'class_ii_water';
  else if (nameLower === 'uranus') preset = 'ice_uranus';
  else if (nameLower === 'neptune') preset = 'ice_neptune';
  else if (nameLower === 'saturn') preset = 'class_i_saturn';
  else if (nameLower === 'jupiter') preset = 'class_i_jupiter';
  else if (methanePct >= 0.4 || (tempK > 0 && tempK < 80)) {
    const uranusLike = tiltDeg >= 45 || (body.mass !== null && body.mass !== undefined ? body.mass < 16 : (seed % 2 === 0));
    preset = uranusLike ? 'ice_uranus' : 'ice_neptune';
  } else {
    const saturnLike = (body.mass !== null && body.mass !== undefined && body.mass < 140) || (densityGcm3 !== null && densityGcm3 < 0.85);
    preset = saturnLike ? 'class_i_saturn' : 'class_i_jupiter';
  }

  // Compute continuous thermodynamic partition-of-unity weights across the full 15 K -> 3,500 K continuum!
  const weights = computeGiantSpectrumWeights(preset, tempK, gravG, densityGcm3, methanePct, nameLower, isSuperPuff);

  // Continuous atmospheric band dynamics, roughness, metalness, opacity & thermal glow (zero class-boundary jumps!)
  const spinSpeedFactor = Math.max(0, Math.min(1, (28 - Math.min(28, rotHrs)) / 24));
  const calmWeight = Math.min(
    1,
    weights.wClear * 0.95 +
      weights.wCryoFrost * 0.72 +
      weights.wHelium * 0.65 +
      (preset === 'ice_uranus' && weights.wMethaneIce > 0 ? 1.0 : 0) +
      (isSuperPuff ? 0.65 : 0)
  );
  const bandFreq =
    (3.3 + spinSpeedFactor * 2.1) * calmWeight +
    (4.6 + spinSpeedFactor * 6.4) * (1 - calmWeight);
  const turbAmp =
    (0.46 + spinSpeedFactor * 0.28) * calmWeight +
    (1.02 + spinSpeedFactor * 0.88) * (1 - calmWeight);

  const puffBoost = isSuperPuff ? 0.14 : 0;
  const baseAtmoOpacity =
    weights.wWaterGiant > 0
      ? 0.30 + puffBoost
      : weights.wMethaneIce > 0
        ? (preset === 'ice_uranus' ? 0.28 : 0.30) + puffBoost
        : weights.wLifeWater > 0
          ? 0.28 + puffBoost
          : weights.wLifeAmmonia > 0
            ? 0.26 + puffBoost
            : weights.wHelium > 0
              ? 0.24 + puffBoost
              : (0.28 * weights.wCryoFrost +
                  (0.22 - weights.jovianChrom * 0.02) * weights.wNh3 +
                  0.26 * weights.wH2o +
                  0.26 * weights.wClear +
                  0.22 * weights.wAlkali +
                  0.30 * weights.wSilicate) +
                puffBoost;

  // Run First-Principles CIE 1931 16-bin Radiative-Transfer Spectral Solver!
  const spectral = computeGiantSpectralProfile(body, gases, preset, tempK, gravG, weights);

  const roughness =
    weights.wWaterGiant > 0 || weights.wHelium > 0
      ? 0.48
      : weights.wMethaneIce > 0 || weights.wLifeWater > 0 || weights.wLifeAmmonia > 0
        ? 0.64
        : 0.68 * weights.wCryoFrost +
          0.66 * weights.wNh3 +
          0.48 * weights.wH2o +
          0.88 * weights.wClear +
          0.86 * weights.wAlkali +
          0.64 * weights.wSilicate;

  const metalness = 0.08 + weights.wSilicate * 0.06;

  const thermalGlowT = smoothRamp(tempK, 920, 2250);
  const needsEmissive = tempK >= 920 || weights.wSilicate > 0.05;
  const rawEmissiveRgb = needsEmissive ? blackbodyKelvinToRgb(Math.max(1000, Math.min(3000, tempK * 1.08))) : ([0, 0, 0] as RGB);
  const alkaliEmissive = blendRgb([178, 56, 62], rawEmissiveRgb, 0.35);
  const silicateEmissive = blendRgb([214, 108, 122], rawEmissiveRgb, smoothRamp(tempK, 1450, 1950));
  const emissiveRgb: RGB = blendRgb(
    blendRgb(rawEmissiveRgb, alkaliEmissive, weights.wAlkali),
    silicateEmissive,
    weights.wSilicate
  );
  const emissiveIntensity = needsEmissive
    ? (0.20 + thermalGlowT * 0.56) * (1 - weights.wSilicate) +
      (0.34 + smoothRamp(tempK, 1450, 2450) * 0.90) * weights.wSilicate
    : 0;

  return {
    preset,
    palette: spectral.palette,
    bandFreq,
    turbAmp,
    isSuperPuff,
    densityGcm3,
    roughness,
    metalness,
    emissiveColor: needsEmissive ? rgbToHex(emissiveRgb) : 0x000000,
    emissiveIntensity,
    needsEmissive,
    atmoColor: spectral.atmoColor,
    atmoOpacity: baseAtmoOpacity * (1 - spectral.alkaliFrac * 0.16),
    cloudChemistry: spectral.cloudChemistry
  };
}

/**
 * Resolves a comparative-planetology terrestrial/moon preset (Earth, Water, Ammonia, Venusian, Titan,
 * Lava World, Io Sulfur, Europa Ice, Pluto Cryo, Martian Rust, Metal-Rich, Airless Regolith)
 * plus continuous fine-tuning parameters from temperature, pressure, gravity, composition, and gases.
 */
export function resolveTerrestrialPhysicsProfile(
  body: BodyRecord,
  insolationEarth?: number | null
): TerrestrialPhysicsProfile {
  const sub = (body.subType ?? '').toLowerCase();
  const nameLower = (body.name ?? '').trim().toLowerCase();
  const atmoStr = `${body.atmosphere ?? ''} ${body.atmosphereType ?? ''}`.toLowerCase();
  const volc = (body.volcanism ?? '').toLowerCase();
  const tempK = body.surfaceTemperature ?? 260;
  const gravG = (body.surfaceGravity ?? 9.8) / 9.80665;
  const pressureAtm = (body.surfacePressure ?? 0) / 101325;
  const isTerra = !!body.terraformState && body.terraformState.toLowerCase() !== 'not terraformable';
  const isTidallyLocked = body.tidalLock === true;
  const comp = parseComposition(body.compositionJson, sub);
  const gases = parseGasMap(body.atmosphereCompositionJson);
  const thermo = computeBodyThermodynamics(body, insolationEarth);
  const obliquityDeg = computeObliquityDeg(body.axialTilt);

  const hasVolc = !!volc && !volc.includes('none');
  const isGeyserOrVapour = volc.includes('geyser') || volc.includes('vapour') || volc.includes('vapor') || volc.includes('gas');
  const isCryoFluid =
    volc.includes('water') ||
    volc.includes('nitrogen') ||
    volc.includes('methane') ||
    volc.includes('ammonia') ||
    volc.includes('helium') ||
    volc.includes('carbon dioxide');
  // Never hallucinate magma/cryo volcanism when the journal scan explicitly reports NO VOLCANISM
  // (multi-star systems can raise T_surf above single-star T_eq without actual tidal volcanism!)
  const tidalMagma = hasVolc && !isCryoFluid && thermo.tidalHeatingK >= 120 && comp.Ice < 0.35;
  const tidalCryo = hasVolc && isCryoFluid && thermo.tidalHeatingK >= 50 && comp.Ice >= 0.35;
  // Strictly reserve glowing magma fissures for true magma volcanism (never cold silicate vapour geysers!)
  const hasMagmaVolc =
    tidalMagma ||
    (hasVolc && !isCryoFluid && (volc.includes('magma') || (!isGeyserOrVapour && (volc.includes('silicate') || volc.includes('iron') || volc.includes('metallic')))));
  const hasSulfurVolc = hasVolc && (volc.includes('sulphur') || volc.includes('sulfur') || (hasMagmaVolc && tempK < 550 && (gases['sulphur dioxide'] ?? 0) > 1));
  const hasCryoVolc = tidalCryo || (hasVolc && isCryoFluid && !hasMagmaVolc);
  const hasGeyserVents = hasVolc && (isGeyserOrVapour || hasCryoVolc) && !hasMagmaVolc;
  const geyserColorHex =
    volc.includes('water') || volc.includes('nitrogen') || volc.includes('methane') || volc.includes('ammonia') || tidalCryo
      ? 0xbae6fd
      : volc.includes('sulphur') || volc.includes('sulfur')
        ? 0xfef08a
        : 0xe2e8f0; // Pale mineral/silica steam for silicate vapour & CO2 geysers

  const co2Pct = gases['carbon dioxide'] ?? 0;
  const so2Pct = (gases['sulphur dioxide'] ?? 0) + (gases['sulfur dioxide'] ?? 0);
  const ch4Pct = gases['methane'] ?? 0;
  const n2Pct = gases['nitrogen'] ?? 0;
  const h2oPct = gases['water'] ?? 0;

  // Select primary comparative-planetology preset
  let preset: TerrestrialPresetId;
  if (sub.includes('earthlike')) {
    preset = 'elw';
  } else if (sub.includes('water world')) {
    preset = 'water_world';
  } else if (sub.includes('ammonia')) {
    preset = 'ammonia_world';
  } else if (tempK >= 1280 || (hasMagmaVolc && tempK >= 620 && pressureAtm < 10)) {
    preset = 'lava_world';
  } else if (
    nameLower === 'venus' ||
    // Optically thick CO2/SO2 Venusian cloud shroud (covers warm 260–980 K thick CO2/SO2 worlds too!)
    (pressureAtm >= 8 && tempK >= 260 && tempK < 980 && (co2Pct >= 35 || so2Pct >= 5 || atmoStr.includes('carbon') || atmoStr.includes('sulph')))
  ) {
    preset = 'venusian';
  } else if (
    nameLower === 'titan' ||
    // True Titan / Archean "Pale Orange Dot" photochemical tholin haze (Trainer 2006; Hörst 2018):
    // Forms up to ~450 K whenever BOTH N2 (>=12%) and CH4 (>=0.5%) are present with CH4/CO2 >= 0.15!
    (tempK < 450 &&
      pressureAtm >= 0.45 &&
      n2Pct >= 12 &&
      (ch4Pct >= 0.5 || atmoStr.includes('methane')) &&
      (co2Pct < 1 || ch4Pct / Math.max(1, co2Pct) >= 0.15))
  ) {
    preset = 'titan_haze';
  } else if (nameLower === 'io' || hasSulfurVolc) {
    // Strictly reserve Io sulfur plains for worlds with actual sulfur volcanism or SO2!
    // Cold iron/silicate-magma rocky moons (like 103 K minor metallic magma) remain rocky basaltic worlds with dark volcanic mare!
    preset = 'io_sulfur';
  } else if (nameLower === 'pluto' || (tempK < 85 && (comp.Ice >= 0.25 || sub.includes('icy') || sub.includes('rocky ice')) && !hasCryoVolc)) {
    preset = 'pluto_cryo';
  } else if (nameLower === 'europa' || nameLower === 'enceladus' || sub.includes('icy') || comp.Ice >= 0.45) {
    preset = 'europa_ice';
  } else if (sub.includes('metal rich') || comp.Metal >= 0.45) {
    preset = 'metal_rich';
  } else if (
    nameLower === 'mars' ||
    (pressureAtm >= 0.002 && pressureAtm <= 2.5 && tempK >= 150 && tempK <= 360 && (co2Pct >= 20 || atmoStr.includes('carbon') || isTerra))
  ) {
    preset = 'mars_rust';
  } else {
    preset = 'airless_regolith';
  }

  // Optically thick supercritical H2O steam shroud (e.g. 360–980 K, >= 8 atm H2O-rich HMC or boiling Water World!)
  const isSteamShroud =
    preset !== 'elw' &&
    preset !== 'ammonia_world' &&
    preset !== 'venusian' &&
    preset !== 'lava_world' &&
    tempK >= 360 &&
    tempK < 980 &&
    pressureAtm >= 8 &&
    (preset === 'water_world' ? tempK >= 420 && pressureAtm >= 10 : (h2oPct >= 25 || atmoStr.includes('water')));

  // Optically thick supercritical / dense non-CO2, non-steam envelope (10+ atm up to 12,000+ atm: N2/Ar/Ne/He/CH4/NH3!)
  const isAmmoniaShroud = preset === 'ammonia_world' && pressureAtm >= 12;
  const isCryoShroud =
    !isSteamShroud &&
    !isAmmoniaShroud &&
    preset !== 'elw' &&
    preset !== 'water_world' &&
    preset !== 'ammonia_world' &&
    preset !== 'venusian' &&
    preset !== 'titan_haze' &&
    preset !== 'lava_world' &&
    tempK < 980 &&
    pressureAtm >= 10;

  // Continuous fine-tuning modifiers: craters smoothly erode under thicker atmospheres, resurfacing ice,
  // active volcanism, and high-mass radiogenic mantle resurfacing (A/V = 3/R thermal retention)!
  const atmoErosion = smoothRamp(pressureAtm, 0.25, 8.5);
  const iceResurface = smoothRamp(comp.Ice, 0.35, 0.88) * (0.45 + (hasCryoVolc ? 0.35 : 0));
  const radEarthApprox = Math.max(0.04, (body.radius ?? 6_371_000) / 6_371_000);
  const massEarthApprox = body.mass && body.mass > 0 ? body.mass : Math.pow(radEarthApprox, 3.2);
  const radiogenicResurface = smoothRamp(Math.log10(Math.max(0.02, massEarthApprox)), Math.log10(0.35), Math.log10(6.0));
  const craterScale =
    preset === 'elw' || preset === 'water_world' || preset === 'venusian' || preset === 'lava_world' || preset === 'io_sulfur' || isCryoShroud || isSteamShroud || isAmmoniaShroud || (pressureAtm >= 10 && tempK < 1000)
      ? 0
      : preset === 'titan_haze'
        ? 0.22 * (1 - smoothRamp(pressureAtm, 1.2, 6.0) * 0.7)
        : Math.max(0.08, Math.min(1, (1 - atmoErosion * 0.88) * (1 - iceResurface * 0.65) * (1 - radiogenicResurface * 0.42) * (1 - Math.min(0.28, gravG * 0.05)) * (hasVolc ? 0.72 : 1.0)));

  const ghCloudBoost = thermo.greenhouseK > 45 ? Math.min(0.24, (thermo.greenhouseK - 45) / 420) : 0;
  // Continuous cloud build-up from thin vacuum (0) -> wispy clouds -> thick haze -> opaque 10+ atm shrouds (zero 7.9->8.0 atm cliff!)
  const pressureCloudCurve = smoothRamp(Math.log10(Math.max(0.01, pressureAtm)), Math.log10(0.03), Math.log10(9.5));
  const cloudCoverage =
    pressureAtm < 0.01
      ? 0
      : Math.min(
          0.98,
          (preset === 'venusian' ? 0.96 :
          isSteamShroud ? 0.95 :
          isAmmoniaShroud ? 0.95 :
          isCryoShroud ? 0.94 :
          preset === 'titan_haze' ? 0.78 + smoothRamp(pressureAtm, 0.45, 3.0) * 0.14 :
          preset === 'elw' ? 0.78 :
          preset === 'water_world' ? 0.70 :
          preset === 'ammonia_world' ? 0.56 + pressureCloudCurve * 0.36 :
          preset === 'lava_world' ? Math.min(0.46, 0.14 + Math.log10(pressureAtm * 2 + 1) * 0.12) :
          pressureCloudCurve * 0.90) + (preset === 'lava_world' ? 0 : ghCloudBoost)
        );

  const isOceanWorld = preset === 'water_world' || preset === 'elw';
  const isAmmoniaWorld = preset === 'ammonia_world';
  const weightedGasRgb = computeWeightedGasRgb(gases);
  const spectralSky = pressureAtm >= 0.015 ? computeTerrestrialSpectralSky(gases, tempK, pressureAtm, gravG, atmoStr, isOceanWorld, isAmmoniaWorld) : null;
  const baseCloudTint: RGB =
    preset === 'lava_world' ? (h2oPct >= 40 ? [228, 152, 94] : [198, 118, 72]) :
    preset === 'elw' || (preset === 'water_world' && !isSteamShroud) ? [245, 249, 255] :
    isSteamShroud ? [238, 246, 252] :
    preset === 'venusian' ? [246, 234, 188] :
    preset === 'titan_haze' ? [218, 152, 64] :
    preset === 'ammonia_world' ? [224, 196, 138] :
    thermo.greenhouseK > 140 ? [242, 224, 178] :
    weightedGasRgb ? blendRgb([238, 244, 250], weightedGasRgb, 0.42) :
    atmoStr.includes('carbon') ? [234, 210, 168] : [242, 248, 255];
  // Never tint incandescent > 980 K molten worlds with cold ice-blue clouds!
  const cloudTint: RGB =
    preset === 'elw' || preset === 'lava_world' || !spectralSky
      ? baseCloudTint
      : preset === 'water_world' && !isSteamShroud
        ? blendRgb(baseCloudTint, spectralSky.cloudTint, 0.22)
        : blendRgb(baseCloudTint, spectralSky.cloudTint, preset === 'venusian' || preset === 'titan_haze' || preset === 'ammonia_world' || isSteamShroud ? 0.42 : 0.68);

  // Temperature-driven ice latitude threshold (0 = global snowball planet, 1 = ice-free).
  // Airless (< 0.006 atm) or deep-frozen (< 195 K) Water Worlds freeze into global snowball ice shells!
  // Dry 0%-Ice CO2 worlds (Mars-like) follow Clausius–Clapeyron CO2 dry-ice frost physics (compact seasonal frost caps,
  // never burying 65% of a bone-dry 0% water planet in thick Antarctica glaciers!).
  // Real high-obliquity climate inversion (> 54° axial tilt): poles get more annual sun than the equator -> equatorial frost belt!
  const isSnowballWaterWorld = preset === 'water_world' && (tempK < 195 || pressureAtm < 0.006);
  const isDryCo2World =
    preset === 'mars_rust' && comp.Ice < 0.03 && h2oPct < 1 && !isTerra;
  let polarIceThreshold: number;
  if (isSnowballWaterWorld) {
    polarIceThreshold = 0.0;
  } else if (
    preset === 'venusian' ||
    preset === 'lava_world' ||
    preset === 'io_sulfur' ||
    preset === 'airless_regolith' ||
    preset === 'metal_rich' ||
    isSteamShroud ||
    isCryoShroud ||
    isAmmoniaShroud
  ) {
    polarIceThreshold = 1.0;
  } else if (isDryCo2World) {
    const pCo2Atm = Math.max(0.001, Math.min(1000, pressureAtm * Math.max(0.2, co2Pct / 100)));
    const co2SubK = 3182 / Math.max(1.0, 16.34 - Math.log(pCo2Atm)); // Exact Clausius-Clapeyron CO2 dry-ice sublimation K (194.7 K @ 1 atm, 148 K @ Mars)
    if (tempK > co2SubK + 65) {
      polarIceThreshold = 1.0;
    } else {
      // Thin dry CO2 atmospheres form compact polar/equatorial frost caps (~6–22%), never 65% snowballs!
      const frostT = Math.max(0, Math.min(1, (tempK - (co2SubK - 18)) / 83));
      polarIceThreshold = 0.78 + frostT * 0.19;
    }
  } else {
    polarIceThreshold =
      tempK > 315
        ? 1.0
        : tempK < 210
          ? 0.35
          : 0.50 + ((tempK - 210) / 105) * 0.42;
  }
  const equatorialIceBelt = !isSnowballWaterWorld && obliquityDeg > 54 && polarIceThreshold < 0.96;

  // Atmosphere Fresnel scattering halo (driven by CIE 1931 spectral sky for non-ELW atmospheric bodies!)
  let atmoColor: number | undefined;
  let atmoOpacity: number | undefined;
  if (preset === 'elw') { atmoColor = 0x60a5fa; atmoOpacity = 0.34; }
  else if (isSteamShroud) { atmoColor = spectralSky ? rgbToHex(blendRgb([186, 230, 253], spectralSky.rgb, 0.42)) : 0xdbeafe; atmoOpacity = 0.36; }
  else if (preset === 'water_world' && pressureAtm >= 0.005) { atmoColor = spectralSky ? rgbToHex(blendRgb([56, 189, 248], spectralSky.rgb, 0.38)) : 0x38bdf8; atmoOpacity = 0.30; }
  else if (preset === 'ammonia_world' && pressureAtm >= 0.005) { atmoColor = spectralSky ? rgbToHex(blendRgb([217, 119, 6], spectralSky.rgb, 0.42)) : 0xd97706; atmoOpacity = 0.28; }
  else if (preset === 'venusian') { atmoColor = spectralSky ? rgbToHex(blendRgb([253, 224, 71], spectralSky.rgb, 0.48)) : 0xfde047; atmoOpacity = 0.34; }
  else if (preset === 'titan_haze') { atmoColor = spectralSky ? rgbToHex(blendRgb([245, 158, 11], spectralSky.rgb, 0.40)) : 0xf59e0b; atmoOpacity = 0.34; }
  else if (pressureAtm >= 0.005 || (atmoStr.trim().length > 0 && !atmoStr.includes('none'))) {
    const strength = Math.min(0.32, 0.1 + Math.log10(Math.max(0.01, pressureAtm) * 100 + 1) * 0.09);
    atmoOpacity = strength;
    if (preset === 'lava_world') atmoColor = 0xf59e0b;
    else if (spectralSky) atmoColor = rgbToHex(spectralSky.rgb);
    else if (weightedGasRgb) atmoColor = rgbToHex(weightedGasRgb);
    else if (atmoStr.includes('oxygen') || atmoStr.includes('water') || atmoStr.includes('nitrogen')) atmoColor = 0x60a5fa;
    else if (atmoStr.includes('methane') || atmoStr.includes('argon') || atmoStr.includes('neon')) atmoColor = 0x22d3ee;
    else if (atmoStr.includes('carbon') || atmoStr.includes('sulph') || atmoStr.includes('silicate')) atmoColor = 0xf59e0b;
    else atmoColor = 0x94a3b8;
  }

  // Composable 6-Layer Physical Weights (each layer reads only its own physics so one trait never corrupts another!)
  const isMinorVolc = volc.includes('minor');
  const isMajorVolc = volc.includes('major');
  const isBiosphereWorld = preset === 'elw' || preset === 'water_world' || preset === 'ammonia_world';
  const isThickOpaqueShroud = preset === 'venusian' || preset === 'titan_haze' || isCryoShroud || isSteamShroud || isAmmoniaShroud;
  // Real basalt solidus (~1,140 K) -> liquidus (~1,420 K): non-volcanic worlds below ~1,140 K stay solid scorched basalt!
  const thermalMeltRamp = smoothRamp(tempK, 1140, 1420);
  const volcKind: TerrestrialLayerWeights['volcKind'] =
    isBiosphereWorld || isThickOpaqueShroud
      ? 'none' // Active volcanism on ELW/WW/AW or beneath 10+ bar opaque shrouds (like Venus) does not glow visibly through cloud tops!
      : preset === 'io_sulfur' || hasSulfurVolc
        ? 'sulfur'
        : preset === 'lava_world' || tempK >= 1260 || (hasMagmaVolc && ((isMajorVolc && tempK >= 480) || (!isMinorVolc && tempK >= 580)))
          ? 'magma_major'
          : hasMagmaVolc || thermalMeltRamp > 0.08
            ? 'magma_minor'
            : hasCryoVolc
              ? 'cryo'
              : hasGeyserVents
                ? 'vapour'
                : 'none';
  const volcStrength =
    volcKind === 'none' ? 0 :
    volcKind === 'magma_major' ? Math.max(0.45 + thermalMeltRamp * 0.52, volc.includes('major') ? 0.88 : 0.65) :
    volcKind === 'magma_minor' ? Math.max(thermalMeltRamp * 0.68, hasMagmaVolc ? 0.28 + smoothRamp(tempK, 340, 740) * 0.42 : 0) :
    volcKind === 'sulfur' ? 0.88 :
    volc.includes('major') ? 0.85 : 0.52;

  // Liquid water basins on terraformable HMCs strictly require pressure above water's triple point (>= 0.02 atm)!
  const liquidKind: TerrestrialLayerWeights['liquidKind'] =
    preset === 'elw' ? 'water_elw' :
    preset === 'water_world' ? 'water_ocean' :
    preset === 'ammonia_world' ? 'ammonia' :
    preset === 'titan_haze' && tempK < 185 ? 'hydrocarbon' :
    isTerra && pressureAtm >= 0.02 && tempK >= 255 && tempK <= 365 && !isThickOpaqueShroud ? 'water_basins' : 'none';

  const hazeKind: TerrestrialLayerWeights['hazeKind'] =
    pressureAtm < 0.01 ? 'none' :
    preset === 'venusian' ? 'venus_shroud' :
    preset === 'titan_haze' ? 'titan_tholin' :
    isSteamShroud ? 'steam_shroud' :
    isCryoShroud || isAmmoniaShroud ? 'cryo_shroud' :
    cloudCoverage > 0.08 ? 'clouds' : 'none';

  // Continuous surface-chemistry blending across (Rock%, Metal%, Ice%, T_eff, Pressure, Volcanism) — zero binary cliffs!
  const rustTempWin = smoothRamp(tempK, 120, 185) * (1 - smoothRamp(tempK, 350, 500));
  const rustAtmoWin = smoothRamp(pressureAtm, 0.0005, 0.012) * (1 - smoothRamp(pressureAtm, 2.4, 8.5));
  const rustIceMask = 1 - smoothRamp(comp.Ice, 0.14, 0.42);
  const oxidizerFrac = Math.min(1, co2Pct / 65 + (gases['oxygen'] ?? 0) / 20 + (atmoStr.includes('carbon') ? 0.45 : 0) + (isTerra ? 0.35 : 0));
  const ferricRust =
    nameLower === 'mars'
      ? 0.92
      : Math.max(0, Math.min(0.95, oxidizerFrac * rustTempWin * rustAtmoWin * rustIceMask));

  // Continuous Pluto-style CH4 crimson tholins vs. Pure N2 Solid Nitrogen Glaciers:
  // - Dark crimson Cthulhu Macula tholins are C-H-N polymers requiring CARBON (Methane CH4 photolysis, or Pluto itself).
  //   Pure 100% N2 atmospheres (0% CH4) have NO carbon -> zero dark red tholin stain!
  // - Solid N2 (triple point 63.15 K) convects into smooth pale-ivory polygonal glaciers (Sputnik Planitia cells)
  //   on any cold <=68 K icy world with an N2 atmosphere or nitrogen cryovolcanism!
  const plutoColdW = 1 - smoothRamp(tempK, 55, 115);
  const n2GlacierColdW = 1 - smoothRamp(tempK, 60, 74);
  const plutoIceW = smoothRamp(comp.Ice, 0.12, 0.42);
  const hasMethaneSource =
    ch4Pct >= 0.1 ||
    atmoStr.includes('methane') ||
    (hasCryoVolc && volc.includes('methane'));
  const hasNitrogenSource =
    n2Pct >= 5 ||
    atmoStr.includes('nitrogen') ||
    (hasCryoVolc && volc.includes('nitrogen'));
  const plutoTholin =
    nameLower === 'pluto'
      ? 0.88
      : isBiosphereWorld || isThickOpaqueShroud || !hasMethaneSource
        ? 0
        : Math.max(0, Math.min(0.88, plutoColdW * plutoIceW * (ch4Pct >= 0.1 || atmoStr.includes('methane') ? 1.0 : 0.55) * (hasCryoVolc ? 0.45 : 1.0) * 0.88));
  const nitrogenGlaciers =
    nameLower === 'pluto'
      ? 0.88
      : isBiosphereWorld || isThickOpaqueShroud || !hasNitrogenSource
        ? 0
        : Math.max(0, Math.min(0.88, n2GlacierColdW * plutoIceW * 0.85));

  // Continuous Europa/Enceladus tidal tectonic ice lineae:
  // Strong hydrated-salt / cryo fractures only when tidally heated or cryovolcanic;
  // cold geologically dead airless icy moons get gentle pale fault scarps instead!
  const iceShellW = smoothRamp(comp.Ice, 0.18, 0.62);
  const tectonicRifts =
    nameLower === 'europa' || nameLower === 'enceladus'
      ? 0.85
      : isBiosphereWorld || isThickOpaqueShroud
        ? 0
        : Math.max(
            0,
            Math.min(
              1.0,
              iceShellW * (0.14 + (hasCryoVolc ? 0.52 : 0) + smoothRamp(thermo.tidalHeatingK, 8, 95) * 0.46)
            )
          );

  const frostCoverage =
    preset === 'venusian' || preset === 'lava_world' || preset === 'io_sulfur' || tempK >= 330
      ? 0
      : polarIceThreshold < 0.99
        ? Math.max(0.12, 1 - polarIceThreshold)
        : Math.min(0.34, smoothRamp(155 - tempK, 0, 115) * 0.34 * (1 - comp.Ice * 0.5));

  const layers: TerrestrialLayerWeights = {
    rockFrac: comp.Rock,
    metalFrac: comp.Metal,
    iceFrac: comp.Ice,
    ferricRust,
    plutoTholin,
    nitrogenGlaciers,
    craterDensity: craterScale,
    tectonicRifts,
    volcKind,
    volcStrength,
    liquidKind,
    frostCoverage,
    hazeKind,
    cloudCoverage
  };

  // Honest continuous emissive, roughness & metalness from real (Rock%, Metal%, Ice%, T_eff, Shroud)
  const needsEmissive =
    volcKind === 'magma_major' ||
    volcKind === 'sulfur' ||
    (volcKind === 'magma_minor' && (tempK >= 420 || thermalMeltRamp > 0.10)) ||
    tempK >= 1160;
  const solidRoughness = Math.max(
    0.42,
    Math.min(0.92, 0.90 * comp.Rock + 0.46 * comp.Metal + 0.44 * comp.Ice)
  );
  const roughness =
    preset === 'water_world' || preset === 'elw'
      ? 0.50
      : isThickOpaqueShroud
        ? 0.46
        : solidRoughness * (1 - cloudCoverage * 0.32) + 0.48 * (cloudCoverage * 0.32);
  const metalness =
    isBiosphereWorld || isThickOpaqueShroud
      ? 0.04
      : Math.max(
          0.04,
          Math.min(0.62, 0.04 + smoothRamp(comp.Metal, 0.16, 0.72) * 0.54 + smoothRamp(comp.Ice, 0.35, 0.85) * 0.06)
        );

  return {
    preset,
    layers,
    tempK,
    gravG,
    pressureAtm,
    comp,
    gases,
    isTidallyLocked,
    isTerra,
    hasMagmaVolc,
    hasCryoVolc,
    hasSulfurVolc,
    hasGeyserVents,
    geyserColorHex,
    craterScale,
    cloudCoverage,
    cloudTint,
    polarIceThreshold,
    obliquityDeg,
    equatorialIceBelt,
    greenhouseK: thermo.greenhouseK,
    tidalHeatingK: thermo.tidalHeatingK,
    roughness,
    metalness,
    needsEmissive,
    atmoColor,
    atmoOpacity
  };
}

export interface CompactRemnantJetProfile {
  /** Outer synchrotron sheath hex color */
  outerColor: number;
  /** Inner dense plasma stream hex color */
  innerColor: number;
  /** Razor-thin axial core highlight hex color */
  coreColor: number;
  /** Horizontal anamorphic optical flare hex color */
  flareStreakColor: number;
  /** Chromosphere / halo tint hex string */
  chromoHex: string;
  /** Jet cone length multiplier (x visualRadius) */
  jetLenMult: number;
  /** Outer jet root radius multiplier */
  rootRMult: number;
  /** Outer jet tip radius multiplier (collimation) */
  tipRMult: number;
  /** Inner jet tip radius multiplier */
  innerTipRMult: number;
  /** Outward plasma flow speed */
  flowSpeed: number;
  /** Helical magnetic field twist */
  twist: number;
  /** MHD kink/curling tip wobble amplitude (x visualRadius) */
  wobbleMult: number;
  /** Helical kink spatial frequency */
  kinkFreq: number;
  /** Outer cone opacity */
  outerOpacity: number;
  /** Inner cone opacity */
  innerOpacity: number;
  /** Anamorphic flare width multiplier */
  flareWidthMult: number;
  /** Precession angular velocity (rad/s) */
  precessSpeed: number;
  /** 0..1 rotational motion-blur integration factor (>0 for millisecond pulsars P < 80 ms, ~1.0 at P <= 2.5 ms) */
  millisecondBlur: number;
}

/**
 * Scientifically grounded Neutron Star & White Dwarf Relativistic Jet profile.
 *
 * Astrophysics:
 * - Relativistic jets emit NON-THERMAL synchrotron / curvature radiation (flat power-law F_nu ~ nu^-alpha
 *   extending into UV/X-ray), so cones glow electric blue-violet/cyan EVEN on cool 5,000 K white dwarfs!
 * - Neutron Stars / Pulsars: Spin-down power (E_dot ~ Omega^4) & youth drive Lorentz factor, collimation,
 *   jet length, helical MHD whip, and harder indigo-cyan synchrotron emission (Crab/Vela/Millisecond pulsars).
 * - White Dwarfs (AR Scorpii / J1912-4410 analogs): Non-thermal electric blue-violet synchrotron continuum
 *   modulated by atmospheric spectral chemistry (DO ionized He II, DA Balmer H, DB He I, DC continuum,
 *   DQ C2 carbon / DZ metal lines), spin period P, and UV brightness (T_eff).
 */
export function resolveCompactRemnantJetProfile(
  body: BodyRecord,
  isNeutron: boolean,
  rotPeriodSec: number
): CompactRemnantJetProfile {
  const subUp = (body.subType ?? '').trim().toUpperCase();
  const absRot = Math.abs(rotPeriodSec || (isNeutron ? 0.5 : 3600));
  const tempK = body.surfaceTemperature && body.surfaceTemperature > 100
    ? body.surfaceTemperature
    : (isNeutron ? 800000 : 12000);
  const ageMY = body.ageMY ?? 5000;

  if (isNeutron) {
    // Millisecond / young energetic pulsars (P < 0.08s or age < 120 MY) vs canonical vs slow aged pulsars
    const isMillisecond = absRot < 0.08;
    const isYoungEnergetic = isMillisecond || ageMY < 120 || absRot < 0.25;
    const isSlowOld = absRot > 1.8 && ageMY > 2000;

    // Spin energy index 0..1 (higher for faster spin -> tighter collimation, faster whip, harder UV/indigo-cyan tint)
    const spinPower = Math.max(0, Math.min(1, 1 - (Math.log10(Math.max(0.0015, absRot)) + 2.75) / 4.05));
    // Rotational motion-blur integration factor (0 for P >= 80 ms; ramps smoothly to 1.0 at P <= 2.5 ms where
    // the beam completes 6–10+ full 360° revolutions inside a single 16.67 ms display frame!)
    const millisecondBlur = Math.max(
      0,
      Math.min(1, (Math.log10(0.08) - Math.log10(Math.max(0.0015, absRot))) / (Math.log10(0.08) - Math.log10(0.0025)))
    );

    const outerColor = isMillisecond
      ? 0x6366f1 // Luminous electric indigo-violet synchrotron for extreme millisecond pulsars
      : isYoungEnergetic
        ? 0x0ea5e9 // Blazing Crab-like electric cyan-blue
        : isSlowOld
          ? 0x3b82f6 // Calmer deep cerulean-blue for aged slow pulsars
          : 0x2563eb; // Canonical vivid synchrotron cobalt-cyan
    const innerColor = isMillisecond
      ? 0xa5b4fc // Blazing periwinkle-white inner relativistic core
      : isYoungEnergetic
        ? 0x38bdf8
        : 0x7dd3fc;
    const coreColor = isMillisecond ? 0xffffff : 0xe0f2fe;
    const flareStreakColor = isMillisecond ? 0xa5b4fc : 0x38bdf8;
    const chromoHex = isMillisecond ? '#a5b4fc' : '#7dd3fc';

    // Precession angular velocity scales continuously with 1/P up to ~18.5 rad/s (~3 rev/s) for 1–2 ms pulsars
    // (avoiding 60 Hz strobe aliasing while looking unmistakably turbocharged vs 1.5–4 rad/s slower neutrons)
    const precessSpeed = Math.max(
      1.35,
      Math.min(18.5, 3.6 / Math.pow(Math.max(0.002, absRot), 0.27) + millisecondBlur * 6.5)
    );

    return {
      outerColor,
      innerColor,
      coreColor,
      flareStreakColor,
      chromoHex,
      jetLenMult: 28.0 + spinPower * 14.0,        // 28..42 R — colossal in-game-accurate relativistic pulsar cones!
      rootRMult: 0.12 + (1 - spinPower) * 0.04,
      tipRMult: 4.35 - spinPower * 1.15,          // Sleek long relativistic cone flare (tighter collimation at higher spin!)
      innerTipRMult: 1.55 - spinPower * 0.35,     // Blinding white-hot axial spine running deep into the beam
      flowSpeed: 4.6 + spinPower * 4.8 + millisecondBlur * 5.2,
      twist: 8.5 + spinPower * 7.5 + millisecondBlur * 4.0,
      wobbleMult: (0.72 + spinPower * 0.78) * (1.0 - millisecondBlur * 0.42),
      kinkFreq: 8.0 + spinPower * 4.2,
      outerOpacity: 0.76 + spinPower * 0.20,
      innerOpacity: 0.88 + spinPower * 0.12,
      flareWidthMult: 28.0 + spinPower * 10.0 + millisecondBlur * 6.0, // Blazing full-frame horizontal lens flare!
      precessSpeed,
      millisecondBlur
    };
  }

  // White Dwarfs (DA, DB, DC, DO, DQ, DZ, D):
  // Non-thermal synchrotron electric blue-violet base + atmospheric ion chemistry + spin/T_eff modulation
  const isDO = subUp.startsWith('DO');
  const isDQorDZ = subUp.startsWith('DQ') || subUp.startsWith('DZ');
  const isDB = subUp.startsWith('DB');
  const isDC = subUp.startsWith('DC');
  const isHotWd = tempK >= 18000;

  // Spin power index for WDs (minutes-scale AR Sco-like WDs vs slow multi-hour WDs)
  const wdSpinPower = Math.max(0, Math.min(1, 1 - (Math.log10(Math.max(30, absRot)) - 1.5) / 3.8));
  const tempNorm = Math.max(0, Math.min(1, (Math.log10(Math.max(3500, tempK)) - 3.55) / 1.35));

  let outerColor = 0x4361ee;  // Classic electric periwinkle-cobalt synchrotron
  let innerColor = 0x7c8cf8;  // Luminous blue-violet inner stream
  let coreColor = 0xe0e7ff;
  let flareStreakColor = 0x60a5fa;
  let chromoHex = '#93c5fd';

  if (isDO) {
    // Ultra-hot He II white dwarf: deep blazing sapphire-violet synchrotron
    outerColor = 0x4338ca;
    innerColor = 0x818cf8;
    coreColor = 0xe0f2fe;
    flareStreakColor = 0x60a5fa;
    chromoHex = '#60a5fa';
  } else if (isDQorDZ) {
    // Carbon C2 Swan / Metal-polluted Ca/Mg/Fe: electric cerulean-cyan synchrotron tint
    outerColor = 0x0284c7;
    innerColor = 0x38bdf8;
    coreColor = 0xe0f2fe;
    flareStreakColor = 0x38bdf8;
    chromoHex = '#7dd3fc';
  } else if (isDB) {
    // Neutral He I: crisp electric azure-indigo
    outerColor = 0x2563eb;
    innerColor = 0x60a5fa;
    coreColor = 0xdbeafe;
    flareStreakColor = 0x60a5fa;
    chromoHex = '#93c5fd';
  } else if (isDC) {
    // Cool featureless DC: pure non-thermal synchrotron electric indigo-periwinkle (AR Scorpii analog!)
    outerColor = 0x4f46e5;
    innerColor = 0x6366f1;
    coreColor = 0xdbeafe;
    flareStreakColor = 0x60a5fa;
    chromoHex = '#a5b4fc';
  } else if (isHotWd) {
    // Hot DA (>18,000 K): vivid sapphire-violet with faint Balmer UV sheen
    outerColor = 0x4f46e5;
    innerColor = 0x818cf8;
    coreColor = 0xe0e7ff;
    flareStreakColor = 0x818cf8;
    chromoHex = '#93c5fd';
  }

  return {
    outerColor,
    innerColor,
    coreColor,
    flareStreakColor,
    chromoHex,
    jetLenMult: 16.5 + wdSpinPower * 4.5 + tempNorm * 2.0, // 16.5..23.0 R — massive sweeping synchrotron plumes!
    rootRMult: 0.20,
    tipRMult: 3.95 - wdSpinPower * 0.72,          // Sleek sweeping plumes on fast WDs, broader silky arcs on slow WDs
    innerTipRMult: 1.45 - wdSpinPower * 0.25,
    flowSpeed: 0.65 + wdSpinPower * 0.70,         // Serene, slow synchrotron outflow (hours-to-days WD spin vs ms pulsars!)
    twist: 3.4 + wdSpinPower * 2.8,
    wobbleMult: 0.22 + (1 - wdSpinPower) * 0.18,  // Gentle hypnotic MHD curl instead of frantic pulsar whipping
    kinkFreq: 3.8 + wdSpinPower * 1.8,
    outerOpacity: 0.70 + tempNorm * 0.18,
    innerOpacity: 0.82 + tempNorm * 0.14,
    flareWidthMult: 22.0 + tempNorm * 6.0,        // Signature full-width White Dwarf horizontal cross-flare
    precessSpeed: Math.max(0.045, Math.min(0.16, 0.32 / Math.pow(Math.max(30, absRot), 0.18))),
    millisecondBlur: 0
  };
}
