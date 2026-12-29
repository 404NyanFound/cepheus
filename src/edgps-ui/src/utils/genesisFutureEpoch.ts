import type { BodyRecord } from '../types';
import {
  AU_METERS,
  EARTH_MASS_KG,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  isBlackHoleBody,
  isCompactRemnantBody,
  isNeutronBody,
  isWhiteDwarfBody
} from './astrophysicsInteractions';
import {
  computeStarLuminositySolar,
  estimateMainSequenceLifetimeMY,
  type FormationCandidate,
  type GenesisForecastResult
} from './genesisForecastEngine';
import { GRAV_CONST, mulberry32 } from './orreryMath';

// ---------------------------------------------------------------------------
// C.E.P.H.E.U.S. — Future Epoch Synthetic Projection Engine (Phase 3)
// Pure, 100% non-destructive projection of a star system forward by +Δt MY.
// NEVER mutates input BodyRecord objects, SQLite, or real cartography state.
// All spawned synthetic worlds use negative bodyIds (<= -1000) and
// scanType = 'Genesis_Projected' so they are unmistakably isolated.
// ---------------------------------------------------------------------------

export const FUTURE_EPOCH_PRESETS_MY = [0, 10, 50, 100, 500, 1000, 5000] as const;

export type FutureBodyStatus =
  | 'OBSERVED'
  | 'EVOLVED_STAR'
  | 'ORBIT_EXPANDED'
  | 'SYNTHETIC_ACCRETING'
  | 'SYNTHETIC_FORMED'
  | 'SYNTHETIC_ROCHE_MOON'
  | 'ENGULFED'
  | 'EJECTED';

export interface FutureBodyMeta {
  bodyId: number;
  status: FutureBodyStatus;
  badge: string;
  summary: string;
  sourceCandidate?: FormationCandidate;
  originalSubType?: string | null;
  originalSemiMajorAxisAu?: number | null;
}

export interface FutureEpochEvent {
  id: string;
  kind: 'world_born' | 'moon_spawned' | 'star_evolved' | 'world_engulfed' | 'orbit_expanded';
  title: string;
  detail: string;
  bodyId: number | null;
  accentHex: string;
}

export interface FutureEpochProjection {
  epochDeltaMY: number;
  isFuture: boolean;
  /** Projected BodyRecord array safe to pass straight into SystemOrrery3D */
  projectedBodies: BodyRecord[];
  /** Metadata keyed by bodyId for holographic styling & dossier banners */
  metaByBodyId: Record<number, FutureBodyMeta>;
  /** Real or synthetic bodies lost to Red Giant engulfment or Supernova disruption */
  lostBodies: Array<{ bodyId: number; name: string; reason: 'ENGULFED' | 'EJECTED'; detail: string }>;
  /** High-level changelog of cosmic events by +epochDeltaMY */
  events: FutureEpochEvent[];
  syntheticCount: number;
  evolvedStarCount: number;
  engulfedCount: number;
}

function hashSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function isBrownDwarfSubType(subType: string | null): boolean {
  const s = (subType ?? '').trim().toUpperCase();
  return s === 'L' || s === 'T' || s === 'Y';
}

function estimatePeakGiantRadiusAu(massSolar: number): number {
  if (massSolar < 0.5) return 0.05;
  if (massSolar <= 2.2) return 0.85 * Math.pow(massSolar, 0.55);
  if (massSolar < 8.0) return 1.3 * Math.pow(massSolar / 2.0, 0.7);
  return Math.min(7.0, 3.2 * Math.pow(massSolar / 8.0, 0.45));
}

function computeKeplerPeriodSec(smaMeters: number, centralMassKg: number): number {
  if (!(smaMeters > 0) || !(centralMassKg > 0)) return 86400 * 30;
  return 2 * Math.PI * Math.sqrt((smaMeters * smaMeters * smaMeters) / (GRAV_CONST * centralMassKg));
}

/**
 * Pure non-destructive projection of a star system to NOW + epochDeltaMY.
 */
export function projectSystemToFutureEpoch(
  realBodies: BodyRecord[],
  forecast: GenesisForecastResult,
  epochDeltaMY: number
): FutureEpochProjection {
  const deltaMY = Number.isFinite(epochDeltaMY) && epochDeltaMY > 0 ? epochDeltaMY : 0;
  if (deltaMY <= 0) {
    return {
      epochDeltaMY: 0,
      isFuture: false,
      projectedBodies: realBodies,
      metaByBodyId: {},
      lostBodies: [],
      events: [],
      syntheticCount: 0,
      evolvedStarCount: 0,
      engulfedCount: 0
    };
  }

  const metaByBodyId: Record<number, FutureBodyMeta> = {};
  const lostBodies: FutureEpochProjection['lostBodies'] = [];
  const events: FutureEpochEvent[] = [];

  // Deep-enough clone of BodyRecord[] (rings/materials/signals cloned so real state is never mutated)
  const cloned: BodyRecord[] = realBodies.map((b) => ({
    ...b,
    rings: (b.rings ?? []).map((r) => ({ ...r })),
    materials: (b.materials ?? []).map((m) => ({ ...m })),
    signals: (b.signals ?? []).map((s) => ({ ...s }))
  }));

  const byId = new Map<number, BodyRecord>();
  for (const b of cloned) byId.set(b.bodyId, b);

  // Track stellar evolution state per star so child planets inherit engulfment & adiabatic orbit expansion
  interface StarEvolutionEffect {
    starId: number;
    stage: 'MS' | 'RED_GIANT' | 'WHITE_DWARF' | 'NEUTRON' | 'BLACK_HOLE';
    engulfmentRadiusAu: number;
    massRatioExpand: number; // M_initial / M_final (>= 1.0 -> adiabatic orbital expansion)
    supernovaDisrupted: boolean;
    luminositySolar: number;
  }
  const starEffects = new Map<number, StarEvolutionEffect>();
  let evolvedStarCount = 0;

  // 1. Evolve Real Stars along Main-Sequence / Red-Giant / Supernova / Remnant Tracks
  for (const star of cloned) {
    if (star.category !== 'Star') continue;
    const origSub = star.subType;
    const origMass = Math.max(0.05, star.mass ?? 1.0);
    const origRad = Math.max(SOLAR_RADIUS_M * 0.01, star.radius ?? SOLAR_RADIUS_M);
    const origTemp = Math.max(300, star.surfaceTemperature ?? 5778);
    const origLum = computeStarLuminositySolar(star).luminositySolar;

    // Compact remnants cool slowly without cataclysm
    if (isCompactRemnantBody(star)) {
      if (isWhiteDwarfBody(star)) {
        // Mestel cooling: T scales roughly as (1 + dt / 1000)^(-0.32)
        const coolFactor = Math.pow(1 + deltaMY / 1500, -0.32);
        star.surfaceTemperature = Math.max(2800, Math.round(origTemp * coolFactor));
        if (star.ageMY != null && star.ageMY > 0) star.ageMY = star.ageMY + deltaMY;
      }
      starEffects.set(star.bodyId, {
        starId: star.bodyId,
        stage: isBlackHoleBody(star) ? 'BLACK_HOLE' : isNeutronBody(star) ? 'NEUTRON' : 'WHITE_DWARF',
        engulfmentRadiusAu: 0,
        massRatioExpand: 1.0,
        supernovaDisrupted: false,
        luminositySolar: computeStarLuminositySolar(star).luminositySolar
      });
      continue;
    }

    if (isBrownDwarfSubType(star.subType)) {
      const coolFactor = Math.pow(1 + deltaMY / 2000, -0.25);
      star.surfaceTemperature = Math.max(250, Math.round(origTemp * coolFactor));
      if (star.ageMY != null && star.ageMY > 0) star.ageMY = star.ageMY + deltaMY;
      starEffects.set(star.bodyId, {
        starId: star.bodyId,
        stage: 'MS',
        engulfmentRadiusAu: 0,
        massRatioExpand: 1.0,
        supernovaDisrupted: false,
        luminositySolar: computeStarLuminositySolar(star).luminositySolar
      });
      continue;
    }

    const tauMs = estimateMainSequenceLifetimeMY(star);
    if (tauMs == null) continue;

    // If star age is missing (e.g. Eodgorph ZE-A g4), assume mid-main-sequence (0.5 * tauMs)
    const baseAge =
      star.ageMY != null && star.ageMY > 0
        ? star.ageMY
        : forecast.systemAgeMY != null && forecast.systemAgeMY > 0
          ? forecast.systemAgeMY
          : tauMs * 0.5;
    const futureAge = baseAge + deltaMY;
    const giantDurMY = origMass >= 8.0 ? Math.max(2.0, tauMs * 0.08) : Math.max(40.0, tauMs * 0.14);

    if (origMass < 0.5 || futureAge < tauMs) {
      // Still on Main Sequence — gradual Gough (1981) hydrogen-fusion brightening
      const fracAdvance = Math.min(0.95, deltaMY / Math.max(100, tauMs));
      const lumBoost = 1 / Math.max(0.55, 1 - 0.38 * fracAdvance);
      const radBoost = Math.pow(lumBoost, 0.35);
      star.radius = origRad * radBoost;
      star.surfaceTemperature = Math.round(origTemp * Math.pow(lumBoost / (radBoost * radBoost), 0.25));
      star.ageMY = futureAge;

      // Pre-MS protostars (AeBe / TTS) settle onto the ZAMS after ~25 MY!
      const subUp = (star.subType ?? '').trim().toUpperCase();
      if ((subUp === 'AEBE' || subUp === 'TTS') && futureAge >= 25) {
        const zamsClass =
          origMass >= 16 ? 'O' : origMass >= 2.2 ? 'B' : origMass >= 1.5 ? 'A' : origMass >= 1.05 ? 'F' : origMass >= 0.8 ? 'G' : origMass >= 0.5 ? 'K' : 'M';
        star.subType = zamsClass;
        star.luminosity = 'V';
        star.radius = SOLAR_RADIUS_M * Math.pow(origMass, origMass >= 1 ? 0.72 : 0.82);
        star.surfaceTemperature = Math.round(5778 * Math.pow(origMass, 0.54));
        evolvedStarCount++;
        metaByBodyId[star.bodyId] = {
          bodyId: star.bodyId,
          status: 'EVOLVED_STAR',
          badge: `ZAMS ${zamsClass}-STAR`,
          summary: `Pre-main-sequence ${origSub} protostar finished Hayashi contraction onto the Zero-Age Main Sequence (${zamsClass} V).`,
          originalSubType: origSub
        };
        events.push({
          id: `ev_zams_${star.bodyId}`,
          kind: 'star_evolved',
          title: `${star.name} → Main Sequence (${zamsClass} V)`,
          detail: `Finished pre-MS contraction by +${Math.round(deltaMY)} MY.`,
          bodyId: star.bodyId,
          accentHex: '#38bdf8'
        });
      }

      const zamsEngulfAu = (star.radius / AU_METERS) * 1.25;
      // If ZAMS expansion (e.g. compact Stellar Forge Herbig star -> full 4 R_sun B V star)
      // swells past inner primordial belts, vaporize those engulfed inner rings cleanly!
      if (star.rings.length > 0 && star.radius > origRad * 1.35) {
        const engulfM = zamsEngulfAu * AU_METERS;
        star.rings = star.rings.filter((r) => r.outerRad > engulfM);
      }

      starEffects.set(star.bodyId, {
        starId: star.bodyId,
        stage: 'MS',
        engulfmentRadiusAu: star.radius > origRad * 1.35 ? zamsEngulfAu : 0,
        massRatioExpand: 1.0,
        supernovaDisrupted: false,
        luminositySolar: computeStarLuminositySolar(star).luminositySolar
      });
    } else if (futureAge < tauMs + giantDurMY) {
      // RED GIANT / RED SUPERGIANT EXPANSION PHASE
      const peakRgAu = estimatePeakGiantRadiusAu(origMass);
      const progress = Math.max(0.25, Math.min(1.0, (futureAge - tauMs) / giantDurMY));
      const curRgAu = Math.max((origRad / AU_METERS) * 6, peakRgAu * (0.45 + 0.55 * progress));
      // Keep physical radius accurately in meters (1 AU = 1.496e11 m -> huge Red Giant!)
      star.radius = curRgAu * AU_METERS;
      star.surfaceTemperature = origMass >= 8.0 ? 3550 : 3250;
      star.subType = origMass >= 8.0 ? 'M_RedSuperGiant' : 'M_RedGiant';
      star.luminosity = origMass >= 8.0 ? 'Ia' : 'III';
      star.ageMY = futureAge;
      // Gentle RGB wind mass loss (~10%)
      star.mass = origMass * (1 - 0.1 * progress);
      evolvedStarCount++;

      metaByBodyId[star.bodyId] = {
        bodyId: star.bodyId,
        status: 'EVOLVED_STAR',
        badge: origMass >= 8.0 ? 'RED SUPERGIANT' : 'RED GIANT',
        summary: `Expanded to ${curRgAu.toFixed(2)} AU (${Math.round((curRgAu * AU_METERS) / SOLAR_RADIUS_M)} R☉) after exhausting core hydrogen (τ_MS ≈ ${Math.round(tauMs)} MY).`,
        originalSubType: origSub
      };
      events.push({
        id: `ev_rg_${star.bodyId}`,
        kind: 'star_evolved',
        title: `${star.name} → ${origMass >= 8.0 ? 'Red Supergiant' : 'Red Giant'}`,
        detail: `Envelope expanded to ${curRgAu.toFixed(2)} AU — Habitable Zone shifted dramatically outward.`,
        bodyId: star.bodyId,
        accentHex: '#fb7185'
      });

      // Vaporize any primordial star-attached asteroid belts / rings engulfed inside the Red Giant envelope!
      if (star.rings.length > 0) {
        const engulfM = curRgAu * AU_METERS * 1.05;
        star.rings = star.rings.filter((r) => r.outerRad > engulfM);
      }

      starEffects.set(star.bodyId, {
        starId: star.bodyId,
        stage: 'RED_GIANT',
        engulfmentRadiusAu: curRgAu,
        massRatioExpand: origMass / Math.max(0.1, star.mass),
        supernovaDisrupted: false,
        luminositySolar: Math.max(origLum * 50, computeStarLuminositySolar(star).luminositySolar)
      });
    } else {
      // POST-GIANT REMNANT: WHITE DWARF / NEUTRON STAR / BLACK HOLE
      const postRemnantMY = futureAge - (tauMs + giantDurMY);
      const peakRgAu = estimatePeakGiantRadiusAu(origMass);
      evolvedStarCount++;

      // Post-giant remnant: strip any primordial inner belts vaporized during the Giant / Supernova phase
      if (star.rings.length > 0) {
        const engulfM = peakRgAu * AU_METERS * 1.05;
        star.rings = star.rings.filter((r) => r.outerRad > engulfM);
      }

      if (origMass >= 20.0) {
        const bhMass = Math.max(5.0, origMass * 0.35);
        star.subType = 'H';
        star.luminosity = 'VII';
        star.mass = bhMass;
        star.radius = (2 * GRAV_CONST * bhMass * SOLAR_MASS_KG) / (299_792_458 * 299_792_458);
        star.surfaceTemperature = 0;
        star.ageMY = futureAge;
        metaByBodyId[star.bodyId] = {
          bodyId: star.bodyId,
          status: 'EVOLVED_STAR',
          badge: 'COLLAPSED BLACK HOLE',
          summary: `Core-collapse supernova left a ${bhMass.toFixed(2)} M☉ stellar-mass Black Hole after shedding >60% of progenitor mass.`,
          originalSubType: origSub
        };
        events.push({
          id: `ev_bh_${star.bodyId}`,
          kind: 'star_evolved',
          title: `${star.name} → Black Hole (${bhMass.toFixed(1)} M☉)`,
          detail: `Core-collapse detonation disrupted inner system out to ~${peakRgAu.toFixed(1)} AU.`,
          bodyId: star.bodyId,
          accentHex: '#c084fc'
        });
        starEffects.set(star.bodyId, {
          starId: star.bodyId,
          stage: 'BLACK_HOLE',
          engulfmentRadiusAu: peakRgAu,
          massRatioExpand: origMass / bhMass,
          supernovaDisrupted: true,
          luminositySolar: 0
        });
      } else if (origMass >= 8.0) {
        const nsMass = 1.45;
        star.subType = 'N';
        star.luminosity = 'VII';
        star.mass = nsMass;
        star.radius = 12_000;
        star.surfaceTemperature = Math.max(120_000, Math.round(900_000 * Math.pow(1 + postRemnantMY / 10, -0.35)));
        star.rotationPeriod = 0.04;
        star.ageMY = futureAge;
        metaByBodyId[star.bodyId] = {
          bodyId: star.bodyId,
          status: 'EVOLVED_STAR',
          badge: 'SUPERNOVA → NEUTRON STAR',
          summary: `Progenitor (${origMass.toFixed(2)} M☉) detonated as a core-collapse supernova, leaving a 1.45 M☉ Neutron Star.`,
          originalSubType: origSub
        };
        events.push({
          id: `ev_ns_${star.bodyId}`,
          kind: 'star_evolved',
          title: `${star.name} → Neutron Star (Supernova)`,
          detail: `Massive envelope loss (>80% mass) unbound or shattered close orbits.`,
          bodyId: star.bodyId,
          accentHex: '#38bdf8'
        });
        starEffects.set(star.bodyId, {
          starId: star.bodyId,
          stage: 'NEUTRON',
          engulfmentRadiusAu: peakRgAu,
          massRatioExpand: origMass / nsMass,
          supernovaDisrupted: true,
          luminositySolar: computeStarLuminositySolar(star).luminositySolar
        });
      } else {
        // Initial-Final Mass Relation (Kalirai 2008 / Cummings 2018): M_wd ≈ 0.52 + 0.11 * (M_i - 0.8)
        const wdMass = Math.max(0.52, Math.min(1.36, 0.52 + 0.11 * Math.max(0, origMass - 0.8)));
        const wdTemp = Math.max(3800, Math.round(42_000 * Math.pow(1 + postRemnantMY / 80, -0.38)));
        star.subType = 'DA';
        star.luminosity = 'VII';
        star.mass = Number(wdMass.toFixed(3));
        star.radius = 8_500_000 * Math.pow(0.6 / wdMass, 1 / 3);
        star.surfaceTemperature = wdTemp;
        star.ageMY = futureAge;
        const expandRatio = origMass / wdMass;

        metaByBodyId[star.bodyId] = {
          bodyId: star.bodyId,
          status: 'EVOLVED_STAR',
          badge: `WHITE DWARF (${wdMass.toFixed(2)} M☉)`,
          summary: `Planetary nebula dispersed; ${wdMass.toFixed(2)} M☉ DA White Dwarf cools at ${wdTemp.toLocaleString()} K while surviving orbits expand ${expandRatio.toFixed(2)}×.`,
          originalSubType: origSub
        };
        events.push({
          id: `ev_wd_${star.bodyId}`,
          kind: 'star_evolved',
          title: `${star.name} → DA White Dwarf (${wdMass.toFixed(2)} M☉)`,
          detail: `Envelope shed; surviving outer worlds expand adiabatically by ${expandRatio.toFixed(2)}×.`,
          bodyId: star.bodyId,
          accentHex: '#a78bfa'
        });
        starEffects.set(star.bodyId, {
          starId: star.bodyId,
          stage: 'WHITE_DWARF',
          engulfmentRadiusAu: peakRgAu,
          massRatioExpand: expandRatio,
          supernovaDisrupted: false,
          luminositySolar: computeStarLuminositySolar(star).luminositySolar
        });
      }
    }
  }

  // Helper: walk up any planetary/binary Barycenter chain to find the top-level heliocentric orbital carrier
  // (e.g., for binary planets GD 279 2 + 3 orbiting Barycenter #24 at 3.70 AU, their heliocentric SMA is 3.70 AU, NOT 0.01 AU!)
  const resolveHeliocentricCarrier = (b: BodyRecord): { carrier: BodyRecord; eff: StarEvolutionEffect | null } => {
    let curr: BodyRecord = b;
    const seen = new Set<number>();
    while (curr.parentBodyId != null && !seen.has(curr.bodyId)) {
      seen.add(curr.bodyId);
      const eff = starEffects.get(curr.parentBodyId);
      if (eff) return { carrier: curr, eff };
      const parent = byId.get(curr.parentBodyId);
      if (!parent) break;
      if (parent.category === 'Barycenter') {
        curr = parent;
        continue;
      }
      if (parent.category === 'Planet') {
        curr = parent;
        continue;
      }
      break;
    }
    const fallbackEff = forecast.primaryStar ? starEffects.get(forecast.primaryStar.bodyId) ?? null : null;
    return { carrier: curr, eff: fallbackEff };
  };

  // 2. Apply Engulfment / Supernova Disruption / Adiabatic Orbital Expansion to Real Planets & Barycenters
  const survivingRealIds = new Set<number>();
  const lostIdSet = new Set<number>();
  const expandedBaryIds = new Set<number>();

  // First pass: evaluate top-level planets (or planetary barycenter children) using true heliocentric carrier SMA
  for (const b of cloned) {
    if (b.category !== 'Planet') {
      survivingRealIds.add(b.bodyId);
      continue;
    }
    const parent = b.parentBodyId != null ? byId.get(b.parentBodyId) : undefined;
    // Moons follow their parent planet's fate in pass 2
    if (parent && parent.category === 'Planet') {
      survivingRealIds.add(b.bodyId);
      continue;
    }

    const { carrier, eff } = resolveHeliocentricCarrier(b);
    const smaAu = (carrier.semiMajorAxis ?? 0) / AU_METERS;
    const ecc = carrier.eccentricity ?? 0;
    const periAu = smaAu * (1 - ecc);

    if (eff && smaAu > 0) {
      if (eff.engulfmentRadiusAu > 0 && periAu <= eff.engulfmentRadiusAu * 1.05) {
        lostIdSet.add(b.bodyId);
        lostBodies.push({
          bodyId: b.bodyId,
          name: b.displayName || b.name,
          reason: 'ENGULFED',
          detail: `Periapsis (${periAu.toFixed(2)} AU) engulfed inside ${eff.engulfmentRadiusAu.toFixed(2)} AU stellar envelope.`
        });
        continue;
      }
      if (eff.supernovaDisrupted && eff.massRatioExpand > 2.0) {
        // Blaauw (1961) sudden mass loss > 50% unbinds circular orbits
        lostIdSet.add(b.bodyId);
        lostBodies.push({
          bodyId: b.bodyId,
          name: b.displayName || b.name,
          reason: 'EJECTED',
          detail: `Unbound by sudden supernova mass loss (Blaauw kick, M₀/M_f = ${eff.massRatioExpand.toFixed(1)}×).`
        });
        continue;
      }
      if (eff.massRatioExpand > 1.05 && carrier.semiMajorAxis && carrier.semiMajorAxis > 0) {
        const origAu = smaAu;
        // Expand the heliocentric carrier (planet directly, or its planetary barycenter ONCE!)
        if (carrier.bodyId === b.bodyId || !expandedBaryIds.has(carrier.bodyId)) {
          if (carrier.category === 'Barycenter') expandedBaryIds.add(carrier.bodyId);
          carrier.semiMajorAxis = carrier.semiMajorAxis * eff.massRatioExpand;
          if (carrier.orbitalPeriod && carrier.orbitalPeriod > 0) {
            carrier.orbitalPeriod = carrier.orbitalPeriod * eff.massRatioExpand * eff.massRatioExpand;
          }
        }
        const expandedAu = origAu * eff.massRatioExpand;
        if (eff.luminositySolar > 0 && expandedAu > 0) {
          const eqK = Math.max(30, Math.round(278.5 * Math.pow(eff.luminositySolar, 0.25) / Math.sqrt(Math.max(0.01, expandedAu))));
          b.surfaceTemperature = eqK;
        }
        metaByBodyId[b.bodyId] = {
          bodyId: b.bodyId,
          status: 'ORBIT_EXPANDED',
          badge: `ORBIT ×${eff.massRatioExpand.toFixed(2)}`,
          summary: `Adiabatic stellar mass loss widened heliocentric orbit from ${origAu.toFixed(2)} AU → ${expandedAu.toFixed(2)} AU.`,
          originalSemiMajorAxisAu: origAu
        };
      }
    }
    survivingRealIds.add(b.bodyId);
  }

  // Second pass: drop moons whose parent planet was engulfed or ejected
  for (const b of cloned) {
    if (b.category === 'Planet' && b.parentBodyId != null && lostIdSet.has(b.parentBodyId)) {
      survivingRealIds.delete(b.bodyId);
      lostIdSet.add(b.bodyId);
    }
  }

  if (lostBodies.length > 0) {
    const engulfed = lostBodies.filter((x) => x.reason === 'ENGULFED');
    const ejected = lostBodies.filter((x) => x.reason === 'EJECTED');
    if (engulfed.length > 0) {
      events.push({
        id: 'ev_engulf_summary',
        kind: 'world_engulfed',
        title: `${engulfed.length} Inner World${engulfed.length > 1 ? 's' : ''} Engulfed`,
        detail: engulfed.slice(0, 4).map((x) => x.name).join(', ') + (engulfed.length > 4 ? '…' : ''),
        bodyId: null,
        accentHex: '#f43f5e'
      });
    }
    if (ejected.length > 0) {
      events.push({
        id: 'ev_eject_summary',
        kind: 'world_engulfed',
        title: `${ejected.length} World${ejected.length > 1 ? 's' : ''} Unbound by Supernova`,
        detail: ejected.slice(0, 4).map((x) => x.name).join(', ') + (ejected.length > 4 ? '…' : ''),
        bodyId: null,
        accentHex: '#fb7185'
      });
    }
  }

  const projectedBodies: BodyRecord[] = cloned.filter((b) => survivingRealIds.has(b.bodyId));

  // 3. Spawn Deterministic Synthetic Worlds from Planetary Formation Candidates
  // STRICT PARTIAL-SCAN GUARD: NEVER spawn gap worlds when forecast.gapAnalysisLocked === true!
  let syntheticCount = 0;
  const hostStarEff = forecast.primaryStar ? starEffects.get(forecast.primaryStar.bodyId) ?? null : null;
  const futureHostMassSol = hostStarEff
    ? Math.max(0.05, forecast.hostMassSolar / hostStarEff.massRatioExpand)
    : forecast.hostMassSolar;
  const futureHostLum = hostStarEff ? hostStarEff.luminositySolar : forecast.thermo.luminositySolar;

  if (!forecast.gapAnalysisLocked && forecast.planetaryCandidates.length > 0) {
    const baseAge = forecast.systemAgeMY ?? 2;
    const futureAge = baseAge + deltaMY;

    forecast.planetaryCandidates.forEach((cand, idx) => {
      const [winStart, winEnd] = cand.formationWindowMY;
      // Only condense once the system reaches the candidate's active assembly window (or >= +5 MY forward)
      if (futureAge < winStart && deltaMY < 5) return;

      // Check whether host Red Giant / Supernova already destroyed this synthetic orbit!
      let orbitAu = cand.predictedOrbitAu;
      if (hostStarEff) {
        if (hostStarEff.engulfmentRadiusAu > 0 && orbitAu <= hostStarEff.engulfmentRadiusAu * 1.05) {
          lostBodies.push({
            bodyId: -1001 - idx,
            name: `Proto-${idx + 1} (${cand.label})`,
            reason: 'ENGULFED',
            detail: `Predicted embryo at ${orbitAu.toFixed(2)} AU engulfed during Red Giant / Supernova phase.`
          });
          return;
        }
        if (hostStarEff.supernovaDisrupted && hostStarEff.massRatioExpand > 2.0) {
          lostBodies.push({
            bodyId: -1001 - idx,
            name: `Proto-${idx + 1} (${cand.label})`,
            reason: 'EJECTED',
            detail: `Predicted embryo unbound by host Supernova mass loss.`
          });
          return;
        }
        orbitAu = orbitAu * hostStarEff.massRatioExpand;
      }

      const rng = mulberry32(hashSeed(`${forecast.systemName}:${cand.id}`));
      const maturity = Math.max(0.35, Math.min(1.0, (futureAge - winStart + 5) / Math.max(8, winEnd - winStart + 5)));
      const isSettled = maturity >= 0.92;

      const synthId = -1001 - idx;
      const synthMassEarth = Number(Math.max(0.005, cand.predictedMassEarth * (0.55 + 0.45 * maturity)).toFixed(3));
      const synthRadM = Math.max(300_000, cand.predictedRadiusKm * 1000 * Math.pow(0.65 + 0.35 * maturity, 0.33));
      const smaM = orbitAu * AU_METERS;
      const periodSec = computeKeplerPeriodSec(smaM, futureHostMassSol * SOLAR_MASS_KG);
      const eqTempK =
        futureHostLum > 0
          ? Math.round(278.5 * Math.pow(futureHostLum, 0.25) / Math.sqrt(Math.max(0.005, orbitAu)))
          : 45;
      // Young accreting proto-worlds glow with Kelvin-Helmholtz formation heat!
      const khHeatK = isSettled ? 0 : Math.round((1 - maturity) * 900);
      const surfTempK = Math.max(35, eqTempK + khHeatK);
      const surfGravity = (GRAV_CONST * synthMassEarth * EARTH_MASS_KG) / (synthRadM * synthRadM);
      const isGasGiant = cand.predictedSubType.toLowerCase().includes('gas giant');
      const synthLabel = `GENESIS-${idx + 1}`;
      const synthFullName = `${forecast.systemName} [${synthLabel}]`;

      const synthBody: BodyRecord = {
        id: synthId,
        systemAddress: realBodies[0]?.systemAddress ?? 0,
        bodyId: synthId,
        name: synthFullName,
        displayName: synthFullName,
        displaySuffix: `✦ ${synthLabel}`,
        category: 'Planet',
        subType: cand.predictedSubType,
        starSubclass: null,
        luminosity: null,
        scanType: 'Genesis_Projected',
        parentBodyId: cand.hostBodyId,
        parentType: forecast.hostIsBarycenter ? 'Null' : 'Star',
        parentsJson: null,
        distanceFromArrivalLS: Math.round(smaM / 299_792_458),
        mass: synthMassEarth,
        radius: synthRadM,
        surfaceGravity: Number(surfGravity.toFixed(2)),
        surfaceTemperature: surfTempK,
        surfacePressure: isGasGiant ? null : synthMassEarth >= 0.4 ? 101325 * Math.min(8, synthMassEarth * 0.9) : 0,
        atmosphere: isGasGiant ? '' : synthMassEarth >= 0.4 ? 'synthetic proto-atmosphere' : 'No atmosphere',
        atmosphereType: isGasGiant ? null : synthMassEarth >= 0.4 ? 'CarbonDioxide' : 'None',
        atmosphereCompositionJson: null,
        compositionJson: null,
        volcanism: !isSettled && !isGasGiant ? 'Major silicate vapour geysers volcanism' : 'No volcanism',
        reserveLevel: null,
        terraformState: null,
        landable: !isGasGiant,
        tidalLock: orbitAu < 0.08,
        ageMY: Math.max(1, Math.round(futureAge)),
        absoluteMagnitude: null,
        semiMajorAxis: smaM,
        eccentricity: Number((0.008 + rng() * 0.032).toFixed(4)),
        orbitalInclination: Number(((rng() - 0.5) * 2.4).toFixed(3)),
        periapsis: Number((rng() * 360).toFixed(2)),
        orbitalPeriod: periodSec,
        ascendingNode: Number((rng() * 360).toFixed(2)),
        meanAnomaly: Number((rng() * 360).toFixed(2)),
        rotationPeriod: 45_000 + rng() * 90_000,
        axialTilt: Number(((rng() - 0.5) * 22).toFixed(2)),
        wasDiscovered: false,
        wasMapped: false,
        wasFootfalled: false,
        firstDiscoveredByCmdr: false,
        firstMappedByCmdr: false,
        edsmFirstDiscoverer: null,
        isMappedByCmdr: false,
        dssProbesUsed: null,
        dssEfficiencyTarget: null,
        dssEfficiencyAchieved: false,
        estimatedFssValue: 0,
        estimatedCurrentValue: 0,
        estimatedPotentialDssValue: 0,
        estimatedHonkValue: 0,
        isHighValue: false,
        rings: [],
        materials: [],
        signals: []
      };

      // Conserve belt mass when an embryo consolidates out of a star-attached belt (~72% consolidated -> 28% residual)
      if (cand.kind === 'belt_assembly') {
        const hostStar = byId.get(cand.hostBodyId);
        if (hostStar && hostStar.rings.length > 0) {
          for (const br of hostStar.rings) {
            const brMidAu = Math.sqrt(Math.max(1e-8, (br.innerRad / AU_METERS) * (br.outerRad / AU_METERS)));
            if (Math.abs(brMidAu - cand.predictedOrbitAu) <= Math.max(0.02, cand.predictedOrbitAu * 0.5)) {
              br.massMT = br.massMT * 0.28;
            }
          }
        }
      }

      projectedBodies.push(synthBody);
      syntheticCount++;

      metaByBodyId[synthId] = {
        bodyId: synthId,
        status: isSettled ? 'SYNTHETIC_FORMED' : 'SYNTHETIC_ACCRETING',
        badge: isSettled ? 'SYNTHETIC WORLD' : 'ACCRETING EMBRYO',
        summary: cand.mechanism,
        sourceCandidate: cand
      };
      events.push({
        id: `ev_born_${synthId}`,
        kind: 'world_born',
        title: `${synthLabel}: ${cand.label} @ ${orbitAu.toFixed(2)} AU`,
        detail: `${isSettled ? 'Fully assembled' : 'Actively accreting'} ${cand.predictedSubType} (~${synthMassEarth} M⊕, ${surfTempK} K).`,
        bodyId: synthId,
        accentHex: cand.kind === 'belt_assembly' ? '#fbbf24' : '#34d399'
      });
    });
  }

  // 4. Spawn Synthetic Roche-Edge Outer Moonlets (works safely on partial scans too!)
  if (deltaMY >= 5 && forecast.rocheMoonCandidates.length > 0) {
    forecast.rocheMoonCandidates.forEach((mc, idx) => {
      if (!survivingRealIds.has(mc.hostBodyId)) return;
      const parent = byId.get(mc.hostBodyId);
      if (!parent || !(parent.mass && parent.mass > 0)) return;

      const rng = mulberry32(hashSeed(`${forecast.systemName}:${mc.id}`));
      const moonId = -2001 - idx;
      const smaM = mc.predictedOrbitMeters;
      const periodSec = computeKeplerPeriodSec(smaM, parent.mass * EARTH_MASS_KG);
      const radM = Math.max(45_000, mc.predictedRadiusKm * 1000);
      const massEarth = Math.max(1e-5, mc.predictedMassEarth);
      const surfGravity = (GRAV_CONST * massEarth * EARTH_MASS_KG) / (radM * radM);
      const moonSuffix = `✦ R-MOON ${idx + 1}`;
      const moonName = `${parent.displayName || parent.name} [${moonSuffix}]`;

      // Conserve mass: slightly thin parent's outermost ring (-2.5%)
      if (parent.rings.length > 0) {
        const outerRing = parent.rings[parent.rings.length - 1];
        outerRing.massMT = outerRing.massMT * 0.975;
      }

      const moonBody: BodyRecord = {
        id: moonId,
        systemAddress: parent.systemAddress,
        bodyId: moonId,
        name: moonName,
        displayName: moonName,
        displaySuffix: moonSuffix,
        category: 'Planet',
        subType: mc.predictedSubType,
        starSubclass: null,
        luminosity: null,
        scanType: 'Genesis_Projected',
        parentBodyId: parent.bodyId,
        parentType: 'Planet',
        parentsJson: null,
        distanceFromArrivalLS: parent.distanceFromArrivalLS,
        mass: massEarth,
        radius: radM,
        surfaceGravity: Number(surfGravity.toFixed(3)),
        surfaceTemperature: parent.surfaceTemperature ?? 110,
        surfacePressure: 0,
        atmosphere: 'No atmosphere',
        atmosphereType: 'None',
        atmosphereCompositionJson: null,
        compositionJson: null,
        volcanism: 'No volcanism',
        reserveLevel: null,
        terraformState: null,
        landable: true,
        tidalLock: true,
        ageMY: Math.round(deltaMY),
        absoluteMagnitude: null,
        semiMajorAxis: smaM,
        eccentricity: Number((0.002 + rng() * 0.008).toFixed(4)),
        orbitalInclination: Number(((rng() - 0.5) * 0.4).toFixed(3)),
        periapsis: Number((rng() * 360).toFixed(2)),
        orbitalPeriod: periodSec,
        ascendingNode: Number((rng() * 360).toFixed(2)),
        meanAnomaly: Number((rng() * 360).toFixed(2)),
        rotationPeriod: periodSec,
        axialTilt: 0,
        wasDiscovered: false,
        wasMapped: false,
        wasFootfalled: false,
        firstDiscoveredByCmdr: false,
        firstMappedByCmdr: false,
        edsmFirstDiscoverer: null,
        isMappedByCmdr: false,
        dssProbesUsed: null,
        dssEfficiencyTarget: null,
        dssEfficiencyAchieved: false,
        estimatedFssValue: 0,
        estimatedCurrentValue: 0,
        estimatedPotentialDssValue: 0,
        estimatedHonkValue: 0,
        isHighValue: false,
        rings: [],
        materials: [],
        signals: []
      };

      projectedBodies.push(moonBody);
      syntheticCount++;

      metaByBodyId[moonId] = {
        bodyId: moonId,
        status: 'SYNTHETIC_ROCHE_MOON',
        badge: 'ROCHE-EDGE MOONLET',
        summary: mc.mechanism,
        sourceCandidate: mc
      };
      events.push({
        id: `ev_moon_${moonId}`,
        kind: 'moon_spawned',
        title: `Moonlet spawned at ${parent.displaySuffix || parent.name}`,
        detail: `${mc.predictedSubType} (R~${mc.predictedRadiusKm} km) coalesced at ${mc.orbitInHostRadii} Rₚ past fluid Roche limit.`,
        bodyId: moonId,
        accentHex: '#e879f9'
      });
    });
  }

  return {
    epochDeltaMY: deltaMY,
    isFuture: true,
    projectedBodies,
    metaByBodyId,
    lostBodies,
    events,
    syntheticCount,
    evolvedStarCount,
    engulfedCount: lostBodies.length
  };
}
