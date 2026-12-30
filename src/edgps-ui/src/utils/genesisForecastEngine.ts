import type { BodyRecord } from '../types';
import { computeSystemDataShare } from './dataProvenance';
import {
  AU_METERS,
  EARTH_MASS_KG,
  EARTH_MASS_SOLAR,
  SOLAR_RADIUS_M,
  isBlackHoleBody,
  isCompactRemnantBody,
  isNeutronBody,
  isWhiteDwarfBody,
  isWolfRayetBody
} from './astrophysicsInteractions';

// ---------------------------------------------------------------------------
// C.E.P.H.E.U.S. — Planetary Genesis & Formation Forecast Engine (Phase 1)
// Pure TypeScript astrophysics module (zero Three.js / React dependencies).
// Operates strictly on local telemetry with explicit partial-scan and
// missing-telemetry safety guards.
// ---------------------------------------------------------------------------

export type DataCompletenessStatus = 'COMPLETE' | 'PARTIAL' | 'UNHONKED';
export type GenesisConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type FormationEra =
  | 'PRIMORDIAL_GAS_DISK'
  | 'GIANT_IMPACT_ERA'
  | 'DEBRIS_CLEARING'
  | 'MATURE_MAIN_SEQUENCE'
  | 'EVOLVED_GIANT'
  | 'COMPACT_REMNANT'
  | 'UNKNOWN_AGE';

export interface GenesisForecastInput {
  systemName: string;
  bodies: BodyRecord[];
  bodyCount: number;
  scannedBodyCount?: number;
  isHonked?: boolean;
  allBodiesFound: boolean;
  dataSource?: 'local' | 'spansh' | 'edsm' | 'hybrid';
}

export interface ThermodynamicLines {
  /** True when the active central host is a non-luminous Black Hole (photospheric snowlines N/A) */
  isNonLuminousHost: boolean;
  /** Bolometric luminosity of the active central host (L_sun) */
  luminositySolar: number;
  /** Source of luminosity estimate */
  luminositySource: 'stefan_boltzmann' | 'absolute_magnitude' | 'mass_relation';
  /** Silicate sublimation inner disk edge (~1500 K) in AU */
  silicateSublimationAu: number;
  /** Water-ice frost / snow line (~170 K, Hayashi / Ida & Lin) in AU */
  waterSnowLineAu: number;
  /** CO2 ice line (~70 K) in AU */
  co2IceLineAu: number;
  /** CO ice line (~25 K) in AU */
  coIceLineAu: number;
  /** Conservative habitable zone bounds (Kopparapu-like) in AU */
  habitableInnerAu: number;
  habitableOuterAu: number;
  /** Effective outer disk truncation radius in AU */
  diskOuterTruncationAu: number;
}

export interface BinaryStabilityZone {
  mode: 'P_TYPE_CIRCUMBINARY' | 'S_TYPE_CIRCUMSTELLAR';
  primaryMemberName: string;
  secondaryMemberName: string;
  binarySeparationAu: number;
  binaryEccentricity: number;
  massRatioMu: number;
  /** Holman & Wiegert (1999) critical stability radius in AU */
  criticalRadiusAu: number;
  /** True if any scanned planet currently orbits inside the unstable zone */
  perturbedPlanetNames: string[];
  summary: string;
}

export interface OrbitalSlotNode {
  bodyId: number;
  name: string;
  isBarycenter: boolean;
  isStar: boolean;
  smaAu: number;
  eccentricity: number;
  periapsisAu: number;
  apoapsisAu: number;
  totalMassSolar: number;
  totalMassEarth: number;
  hillRadiusAu: number;
}

export type FormationCandidateKind =
  | 'hill_gap_embryo'
  | 'belt_assembly'
  | 'roche_edge_moon';

export interface FormationCandidate {
  id: string;
  kind: FormationCandidateKind;
  label: string;
  hostBodyId: number;
  hostName: string;
  /** Predicted semi-major axis in AU (for planets/embryos) or meters / AU (for moons) */
  predictedOrbitAu: number;
  predictedOrbitMeters: number;
  zoneInnerAu: number;
  zoneOuterAu: number;
  /** Ring/planet radii ratio for Roche-edge moonlets (null for planetary candidates) */
  orbitInHostRadii: number | null;
  predictedSubType: string;
  predictedMassEarth: number;
  predictedRadiusKm: number;
  /** Expected assembly window in MY relative to system birth (or delta MY for moonlets) */
  formationWindowMY: [number, number];
  /** Mutual Hill separation factor Δa / R_H when applicable */
  hillClearanceRatio: number | null;
  /** Ring OuterRad / d_Roche when kind === 'roche_edge_moon' */
  rocheRatio: number | null;
  /** Physical plausibility score [0.0 .. 1.0] */
  probabilityScore: number;
  confidence: GenesisConfidence;
  mechanism: string;
}

export type StellarMilestoneStage =
  | 'CURRENT'
  | 'GAS_DISPERSAL'
  | 'TERRESTRIAL_SETTLED'
  | 'RED_GIANT'
  | 'SUPERNOVA'
  | 'WHITE_DWARF'
  | 'NEUTRON_OR_BH'
  | 'LONG_LIVED_MS';

export interface StellarEvolutionMilestone {
  /** Time offset from present day in MY (>= 0) */
  epochDeltaMY: number;
  stage: StellarMilestoneStage;
  title: string;
  summary: string;
  /** Estimated peak stellar engulfment radius in AU (Red Giant / Supergiant phase) */
  engulfmentRadiusAu: number | null;
  /** Count of currently scanned host-orbiting planets inside engulfmentRadiusAu */
  affectedPlanetCount: number;
}

export interface ConfidenceFactor {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  detail: string;
}

export interface ConfidenceBooster {
  id: string;
  label: string;
  deltaPct: number;
  kind: 'fss_remaining' | 'dss_ring' | 'dss_body';
  bodyId: number | null;
  bodyName: string | null;
  hint: string;
}

export interface GenesisForecastResult {
  systemName: string;
  completeness: DataCompletenessStatus;
  scannedBodies: number;
  totalBodies: number;
  gapAnalysisLocked: boolean;
  lockReason: string | null;
  missingAgeTelemetry: boolean;
  confidence: GenesisConfidence;
  /** Quantitative telemetry confidence score (0..100%) */
  confidencePct: number;
  /** Itemized breakdown explaining how confidencePct was earned */
  confidenceBreakdown: ConfidenceFactor[];
  /** Actionable scans (FSS / Ring DSS / Planet DSS) that directly raise Genesis confidence */
  confidenceBoosters: ConfidenceBooster[];
  hostBodyId: number;
  hostLabel: string;
  hostIsBarycenter: boolean;
  primaryStar: BodyRecord | null;
  systemAgeMY: number | null;
  hostMassSolar: number;
  era: FormationEra;
  eraLabel: string;
  eraSummary: string;
  formationWindowOpen: boolean;
  thermo: ThermodynamicLines;
  binaryStability: BinaryStabilityZone | null;
  slots: OrbitalSlotNode[];
  /** All planetary/embryo & belt formation candidates (empty when gapAnalysisLocked or era closed) */
  planetaryCandidates: FormationCandidate[];
  /** Roche-edge moon spawning candidates on scanned ringed worlds (safe even on partial scans) */
  rocheMoonCandidates: FormationCandidate[];
  /** Combined ranked candidate list */
  candidates: FormationCandidate[];
  stellarLifetimeMY: number | null;
  remainingMsMY: number | null;
  milestones: StellarEvolutionMilestone[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Helpers: Star classification, Luminosity, Stellar Lifetimes
// ---------------------------------------------------------------------------

const SOLAR_TEFF_K = 5778;
const SUN_ABS_BOL_MAG = 4.74;

function isPreMainSequenceStar(b: BodyRecord): boolean {
  if (b.category !== 'Star') return false;
  const s = (b.subType ?? '').trim().toUpperCase();
  return s === 'AEBE' || s === 'TTS' || s.includes('HERBIG') || s.includes('TAURI');
}

function isBrownDwarfStar(b: BodyRecord): boolean {
  if (b.category !== 'Star') return false;
  const s = (b.subType ?? '').trim().toUpperCase();
  return s === 'L' || s === 'T' || s === 'Y';
}

function isEvolvedGiantStar(b: BodyRecord): boolean {
  if (b.category !== 'Star' || isCompactRemnantBody(b) || isPreMainSequenceStar(b)) return false;
  const s = (b.subType ?? '').trim().toUpperCase();
  const lum = (b.luminosity ?? '').trim().toUpperCase();
  if (isWolfRayetBody(b)) return true;
  if (
    s.includes('GIANT') ||
    s === 'C' ||
    s.startsWith('CN') ||
    s.startsWith('CJ') ||
    s.startsWith('CH') ||
    s === 'MS' ||
    s === 'S'
  ) {
    return true;
  }
  if (/^(0|I[AB0-9]*|II|III)/.test(lum)) return true;
  // Large evolved radius (> 15 R_sun) on cooler star (< 7500 K)
  const rSol = (b.radius ?? 0) / SOLAR_RADIUS_M;
  if (rSol >= 15 && (b.surfaceTemperature ?? 99999) < 7500) return true;
  return false;
}

/**
 * Compute star bolometric luminosity in L_sun.
 * Prefers Stefan-Boltzmann from physical (Radius, Teff) because some E:D catalog
 * stars carry inconsistent AbsoluteMagnitude values (e.g. GD 279 AbsMag=11.6).
 */
export function computeStarLuminositySolar(star: BodyRecord): {
  luminositySolar: number;
  source: 'stefan_boltzmann' | 'absolute_magnitude' | 'mass_relation';
} {
  if (isBlackHoleBody(star)) {
    return { luminositySolar: 1e-6, source: 'stefan_boltzmann' };
  }
  const r = star.radius ?? 0;
  const t = star.surfaceTemperature ?? 0;
  if (r > 0 && t > 50) {
    const rSol = r / SOLAR_RADIUS_M;
    const tRatio = t / SOLAR_TEFF_K;
    const lum = rSol * rSol * Math.pow(tRatio, 4);
    if (Number.isFinite(lum) && lum > 0) {
      return { luminositySolar: Math.max(1e-7, lum), source: 'stefan_boltzmann' };
    }
  }
  if (star.absoluteMagnitude != null && Number.isFinite(star.absoluteMagnitude)) {
    const lum = Math.pow(10, 0.4 * (SUN_ABS_BOL_MAG - star.absoluteMagnitude));
    if (Number.isFinite(lum) && lum > 0) {
      return { luminositySolar: Math.max(1e-7, lum), source: 'absolute_magnitude' };
    }
  }
  const m = Math.max(0.05, star.mass ?? 1.0);
  const lum = m < 0.43 ? 0.23 * Math.pow(m, 2.3) : m <= 2 ? Math.pow(m, 3.8) : 1.4 * Math.pow(m, 3.5);
  return { luminositySolar: Math.max(1e-6, lum), source: 'mass_relation' };
}

/**
 * Piecewise empirical Main-Sequence lifetime τ_MS in MY (calibrated to MESA / Geneva tracks).
 * Returns null for compact remnants or brown dwarfs (sub-hydrogen-burning).
 */
export function estimateMainSequenceLifetimeMY(star: BodyRecord): number | null {
  if (isCompactRemnantBody(star) || isBrownDwarfStar(star)) return null;
  const m = star.mass ?? 0;
  if (!Number.isFinite(m) || m <= 0.075) return null;
  if (m < 0.43) {
    // Fully convective M-dwarfs live > 100 GY to trillions of years
    return Math.min(2_000_000, 10_000 * Math.pow(m, -2.5) * 1.4);
  }
  if (m <= 2.0) {
    return 10_000 * Math.pow(m, -2.5);
  }
  const tauAt2 = 10_000 * Math.pow(2.0, -2.5); // ~1768 MY
  if (m <= 10.0) {
    return tauAt2 * Math.pow(m / 2.0, -2.2);
  }
  const tauAt10 = tauAt2 * Math.pow(5.0, -2.2); // ~51.3 MY
  return Math.max(3.0, tauAt10 * Math.pow(m / 10.0, -1.5));
}

/**
 * Estimate peak Red Giant / Supergiant envelope radius in AU for a main-sequence star.
 */
function estimatePeakGiantRadiusAu(massSolar: number): number {
  if (massSolar < 0.5) return 0.05; // M-dwarfs never become large red giants
  if (massSolar <= 2.2) {
    // Solar-like RGB/AGB tip ~0.8 - 1.5 AU
    return 0.85 * Math.pow(massSolar, 0.55);
  }
  if (massSolar < 8.0) {
    // Intermediate-mass AGB super-envelope ~1.5 - 3.5 AU
    return 1.3 * Math.pow(massSolar / 2.0, 0.7);
  }
  // Massive red supergiant ~3.5 - 6.5 AU
  return Math.min(7.0, 3.2 * Math.pow(massSolar / 8.0, 0.45));
}

/**
 * Holman & Wiegert (1999) P-type circumbinary critical stability radius (units of a_b).
 */
export function computeHolmanWiegertPType(aBinAu: number, e: number, mu: number): number {
  const ec = Math.max(0, Math.min(0.8, e));
  const m = Math.max(0.01, Math.min(0.5, mu));
  const factor =
    1.60 +
    5.10 * ec -
    2.22 * ec * ec +
    4.12 * m -
    4.27 * ec * m -
    5.09 * m * m +
    4.61 * ec * ec * m * m;
  return aBinAu * Math.max(1.6, factor);
}

/**
 * Holman & Wiegert (1999) S-type circumstellar critical outer stability radius (units of a_b).
 */
export function computeHolmanWiegertSType(aBinAu: number, e: number, mu: number): number {
  const ec = Math.max(0, Math.min(0.8, e));
  const m = Math.max(0.01, Math.min(0.95, mu));
  const factor =
    0.464 -
    0.380 * m -
    0.631 * ec +
    0.586 * m * ec +
    0.150 * ec * ec -
    0.198 * m * ec * ec;
  return aBinAu * Math.max(0.04, factor);
}

// ---------------------------------------------------------------------------
// Hierarchy Helpers
// ---------------------------------------------------------------------------

function buildChildrenMap(bodies: BodyRecord[]): Map<number, BodyRecord[]> {
  const map = new Map<number, BodyRecord[]>();
  for (const b of bodies) {
    if (b.parentBodyId == null) continue;
    const list = map.get(b.parentBodyId) ?? [];
    list.push(b);
    map.set(b.parentBodyId, list);
  }
  return map;
}

function sumDescendantMassSolar(
  bodyId: number,
  byId: Map<number, BodyRecord>,
  childrenMap: Map<number, BodyRecord[]>,
  visited = new Set<number>()
): number {
  if (visited.has(bodyId)) return 0;
  visited.add(bodyId);
  const b = byId.get(bodyId);
  let total = 0;
  if (b) {
    if (b.category === 'Star' && (b.mass ?? 0) > 0) {
      total += b.mass!;
    } else if (b.category === 'Planet' && (b.mass ?? 0) > 0) {
      total += b.mass! * EARTH_MASS_SOLAR;
    }
  }
  for (const ch of childrenMap.get(bodyId) ?? []) {
    total += sumDescendantMassSolar(ch.bodyId, byId, childrenMap, visited);
  }
  return total;
}

function collectDescendantStars(
  bodyId: number,
  byId: Map<number, BodyRecord>,
  childrenMap: Map<number, BodyRecord[]>,
  visited = new Set<number>()
): BodyRecord[] {
  if (visited.has(bodyId)) return [];
  visited.add(bodyId);
  const res: BodyRecord[] = [];
  const b = byId.get(bodyId);
  if (b && b.category === 'Star') res.push(b);
  for (const ch of childrenMap.get(bodyId) ?? []) {
    res.push(...collectDescendantStars(ch.bodyId, byId, childrenMap, visited));
  }
  return res;
}

function collectDescendantPlanets(
  bodyId: number,
  byId: Map<number, BodyRecord>,
  childrenMap: Map<number, BodyRecord[]>,
  visited = new Set<number>()
): BodyRecord[] {
  if (visited.has(bodyId)) return [];
  visited.add(bodyId);
  const res: BodyRecord[] = [];
  const b = byId.get(bodyId);
  if (b && b.category === 'Planet') res.push(b);
  for (const ch of childrenMap.get(bodyId) ?? []) {
    res.push(...collectDescendantPlanets(ch.bodyId, byId, childrenMap, visited));
  }
  return res;
}

function resolveNodeLabel(
  node: BodyRecord,
  byId: Map<number, BodyRecord>,
  childrenMap: Map<number, BodyRecord[]>
): string {
  if (node.name && node.name.trim().length > 0) return node.name.trim();
  const kids = childrenMap.get(node.bodyId) ?? [];
  const names = kids
    .map((k) => {
      if (k.displaySuffix && k.displaySuffix.trim()) return k.displaySuffix.trim();
      if (k.name && k.name.trim()) return k.name.trim();
      return resolveNodeLabel(k, byId, childrenMap);
    })
    .filter(Boolean);
  return names.length > 0 ? names.slice(0, 2).join(' + ') : `Barycenter #${node.bodyId}`;
}

/**
 * Determine the active central planetary host (either primary star or root stellar barycenter)
 * plus any binary pair governing Holman & Wiegert stability.
 */
function resolveCentralHost(
  systemName: string,
  bodies: BodyRecord[],
  byId: Map<number, BodyRecord>,
  childrenMap: Map<number, BodyRecord[]>
): {
  hostBodyId: number;
  hostLabel: string;
  hostIsBarycenter: boolean;
  primaryStar: BodyRecord | null;
  centralStars: BodyRecord[];
  binaryStability: BinaryStabilityZone | null;
} {
  const stars = bodies.filter((b) => b.category === 'Star');
  const sortedStars = [...stars].sort((a, b) => (b.mass ?? 0) - (a.mass ?? 0));
  const rootBody = bodies.find((b) => b.parentBodyId == null) ?? sortedStars[0] ?? bodies[0];

  if (!rootBody) {
    return {
      hostBodyId: 0,
      hostLabel: systemName,
      hostIsBarycenter: false,
      primaryStar: null,
      centralStars: [],
      binaryStability: null
    };
  }

  // Case A: Root is a Star (single star or hierarchical star with outer companions)
  if (rootBody.category === 'Star') {
    const directChildren = childrenMap.get(rootBody.bodyId) ?? [];
    // Check if an outer stellar companion truncates the primary's S-type disk
    const outerStars = directChildren.filter((c) => {
      if ((c.semiMajorAxis ?? 0) <= 0) return false;
      if (c.category === 'Star') return true;
      if (c.category === 'Barycenter') {
        const descStars = collectDescendantStars(c.bodyId, byId, childrenMap);
        return descStars.length > 0;
      }
      return false;
    });

    let binaryStability: BinaryStabilityZone | null = null;
    if (outerStars.length > 0) {
      // Pick the innermost massive stellar perturber (mass >= 0.05 M_sun or closest star)
      const scored = outerStars
        .map((c) => ({
          node: c,
          smaAu: (c.semiMajorAxis ?? 0) / AU_METERS,
          ecc: c.eccentricity ?? 0,
          massSol: sumDescendantMassSolar(c.bodyId, byId, childrenMap)
        }))
        .filter((x) => x.smaAu > 0 && x.massSol >= 0.01)
        .sort((a, b) => a.smaAu - b.smaAu);

      if (scored.length > 0) {
        const m1 = Math.max(0.05, rootBody.mass ?? 1.0);
        // Holman & Wiegert (1999) S-type binary truncation is only physically valid for
        // genuine stellar-mass binary companions (mu >= 0.05); substellar brown dwarfs / tiny
        // planetary-mass TTS companions carve a local Hill gap instead of truncating the whole disk.
        const binaryComp = scored.find((c) => c.massSol / (m1 + c.massSol) >= 0.05);
        if (binaryComp) {
          const comp = binaryComp;
          const m2 = comp.massSol;
          const mu = m2 / (m1 + m2);
          const rCrit = computeHolmanWiegertSType(comp.smaAu, comp.ecc, mu);
          const compName = resolveNodeLabel(comp.node, byId, childrenMap);
          const perturbed = directChildren
            .filter((c) => {
              if (c.bodyId === comp.node.bodyId) return false;
              const sma = (c.semiMajorAxis ?? 0) / AU_METERS;
              if (sma <= 0 || sma >= comp.smaAu * 0.98) return false;
              const hasPlanet = c.category === 'Planet' || collectDescendantPlanets(c.bodyId, byId, childrenMap).length > 0;
              return hasPlanet && sma > rCrit;
            })
            .map((c) => resolveNodeLabel(c, byId, childrenMap));

          binaryStability = {
            mode: 'S_TYPE_CIRCUMSTELLAR',
            primaryMemberName: rootBody.name || `${systemName} A`,
            secondaryMemberName: compName,
            binarySeparationAu: comp.smaAu,
            binaryEccentricity: comp.ecc,
            massRatioMu: mu,
            criticalRadiusAu: rCrit,
            perturbedPlanetNames: perturbed,
            summary: `Companion ${compName} at ${comp.smaAu.toFixed(2)} AU tidally truncates stable S-type orbits around ${rootBody.name || 'Primary'} beyond ${rCrit.toFixed(2)} AU (Holman & Wiegert 1999).`
          };
        }
      }
    }

    return {
      hostBodyId: rootBody.bodyId,
      hostLabel: rootBody.name || systemName,
      hostIsBarycenter: false,
      primaryStar: rootBody,
      centralStars: [rootBody],
      binaryStability
    };
  }

  // Case B: Root is a Barycenter — check whether planets orbit the root barycenter (P-type circumbinary)
  // or orbit one of the individual component stars (S-type circumstellar, e.g., wide binary).
  const rootChildren = childrenMap.get(rootBody.bodyId) ?? [];
  const stellarBranches = rootChildren.filter(
    (c) => c.category === 'Star' || collectDescendantStars(c.bodyId, byId, childrenMap).length > 0
  );
  const circumbinaryPlanetaryBranches = rootChildren.filter((c) => {
    if (c.category === 'Planet') return true;
    if (c.category === 'Barycenter') {
      const ds = collectDescendantStars(c.bodyId, byId, childrenMap);
      const dp = collectDescendantPlanets(c.bodyId, byId, childrenMap);
      return ds.length === 0 && dp.length > 0;
    }
    return false;
  });

  // Sort the 2 innermost stellar branches to characterize the central binary
  const innerStellar = [...stellarBranches]
    .map((c) => ({
      node: c,
      smaAu: (c.semiMajorAxis ?? 0) / AU_METERS,
      ecc: c.eccentricity ?? 0,
      massSol: sumDescendantMassSolar(c.bodyId, byId, childrenMap),
      stars: collectDescendantStars(c.bodyId, byId, childrenMap)
    }))
    .sort((a, b) => a.smaAu - b.smaAu);

  // If the binary pair is tight (< 5 AU separation) OR there are circumbinary planets directly around root:
  const binPair = innerStellar.slice(0, 2);
  const binSepAu = binPair.length === 2 ? binPair[0].smaAu + binPair[1].smaAu : 0;
  const useCircumbinaryHost =
    binPair.length === 2 && (circumbinaryPlanetaryBranches.length > 0 || binSepAu <= 5.0);

  if (useCircumbinaryHost) {
    const mA = Math.max(0.01, binPair[0].massSol);
    const mB = Math.max(0.01, binPair[1].massSol);
    const mu = Math.min(mA, mB) / (mA + mB);
    const binEcc = Math.max(binPair[0].ecc, binPair[1].ecc);
    const rCrit = computeHolmanWiegertPType(binSepAu, binEcc, mu);
    const centralStars = [...binPair[0].stars, ...binPair[1].stars];
    const primaryStar = [...centralStars].sort((a, b) => (b.mass ?? 0) - (a.mass ?? 0))[0] ?? sortedStars[0] ?? null;

    const perturbed = circumbinaryPlanetaryBranches
      .filter((c) => {
        const sma = (c.semiMajorAxis ?? 0) / AU_METERS;
        return sma > 0 && sma < rCrit;
      })
      .map((c) => resolveNodeLabel(c, byId, childrenMap));

    const nameA = resolveNodeLabel(binPair[0].node, byId, childrenMap);
    const nameB = resolveNodeLabel(binPair[1].node, byId, childrenMap);

    return {
      hostBodyId: rootBody.bodyId,
      hostLabel: `${systemName} Central Binary`,
      hostIsBarycenter: true,
      primaryStar,
      centralStars,
      binaryStability: {
        mode: 'P_TYPE_CIRCUMBINARY',
        primaryMemberName: nameA,
        secondaryMemberName: nameB,
        binarySeparationAu: binSepAu,
        binaryEccentricity: binEcc,
        massRatioMu: mu,
        criticalRadiusAu: rCrit,
        perturbedPlanetNames: perturbed,
        summary: `Central binary (${nameA} + ${nameB}, a = ${binSepAu.toFixed(2)} AU, e = ${binEcc.toFixed(2)}) clears an inner unstable resonance cavity out to ${rCrit.toFixed(2)} AU (Holman & Wiegert 1999).`
      }
    };
  }

  // Wide binary without circumbinary worlds: select the star with the most planets (or highest mass)
  let bestStar = sortedStars[0] ?? null;
  let bestPlanetCount = -1;
  for (const st of stars) {
    const cnt = collectDescendantPlanets(st.bodyId, byId, childrenMap).length;
    if (cnt > bestPlanetCount || (cnt === bestPlanetCount && (st.mass ?? 0) > (bestStar?.mass ?? 0))) {
      bestPlanetCount = cnt;
      bestStar = st;
    }
  }

  let binaryStability: BinaryStabilityZone | null = null;
  if (bestStar && binPair.length === 2 && binSepAu > 0) {
    const hostBranch = binPair.find((bp) => bp.stars.some((s) => s.bodyId === bestStar!.bodyId));
    const compBranch = binPair.find((bp) => bp !== hostBranch);
    if (hostBranch && compBranch) {
      const mHost = Math.max(0.05, hostBranch.massSol);
      const mComp = Math.max(0.05, compBranch.massSol);
      const mu = mComp / (mHost + mComp);
      const binEcc = Math.max(hostBranch.ecc, compBranch.ecc);
      const rCrit = computeHolmanWiegertSType(binSepAu, binEcc, mu);
      const compName = resolveNodeLabel(compBranch.node, byId, childrenMap);
      const directPlanets = (childrenMap.get(bestStar.bodyId) ?? []).filter(
        (c) => c.category === 'Planet' || collectDescendantPlanets(c.bodyId, byId, childrenMap).length > 0
      );
      const perturbed = directPlanets
        .filter((c) => (c.semiMajorAxis ?? 0) / AU_METERS > rCrit)
        .map((c) => resolveNodeLabel(c, byId, childrenMap));

      binaryStability = {
        mode: 'S_TYPE_CIRCUMSTELLAR',
        primaryMemberName: bestStar.name || systemName,
        secondaryMemberName: compName,
        binarySeparationAu: binSepAu,
        binaryEccentricity: binEcc,
        massRatioMu: mu,
        criticalRadiusAu: rCrit,
        perturbedPlanetNames: perturbed,
        summary: `Wide companion ${compName} (a = ${binSepAu.toFixed(2)} AU, e = ${binEcc.toFixed(2)}) limits stable S-type planetary orbits around ${bestStar.name || 'host'} to ≤ ${rCrit.toFixed(2)} AU.`
      };
    }
  }

  return {
    hostBodyId: bestStar?.bodyId ?? rootBody.bodyId,
    hostLabel: bestStar?.name || systemName,
    hostIsBarycenter: false,
    primaryStar: bestStar,
    centralStars: bestStar ? [bestStar] : [],
    binaryStability
  };
}

// ---------------------------------------------------------------------------
// Core Physics Engine
// ---------------------------------------------------------------------------

export function computeGenesisForecast(input: GenesisForecastInput): GenesisForecastResult {
  const { systemName, bodies, bodyCount, isHonked = true, allBodiesFound } = input;
  const warnings: string[] = [];

  const byId = new Map<number, BodyRecord>();
  for (const b of bodies) byId.set(b.bodyId, b);
  const childrenMap = buildChildrenMap(bodies);

  // 1. Local Data Completeness & Partial-Scan Guard (zero remote dependency)
  const scannedRealBodies =
    input.scannedBodyCount != null
      ? input.scannedBodyCount
      : bodies.filter((b) => b.category === 'Star' || b.category === 'Planet').length;

  let completeness: DataCompletenessStatus;
  let gapAnalysisLocked = false;
  let lockReason: string | null = null;

  if (allBodiesFound || (bodyCount > 0 && scannedRealBodies >= bodyCount)) {
    completeness = 'COMPLETE';
  } else if (bodyCount === 0 && !isHonked) {
    completeness = 'UNHONKED';
    gapAnalysisLocked = true;
    lockReason = 'System has not been honked / FSS-scanned yet — orbital gap predictions suspended.';
  } else if (bodyCount > 0 && scannedRealBodies < bodyCount) {
    completeness = 'PARTIAL';
    gapAnalysisLocked = true;
    lockReason = `Partial local scan (${scannedRealBodies}/${bodyCount} bodies) — orbital gap & nursery predictions suspended until FSS is complete so unscanned worlds are never misclassified as empty gaps.`;
  } else {
    // Edge case: bodyCount == 0 while isHonked == true (e.g. legacy partial import)
    completeness = 'PARTIAL';
    gapAnalysisLocked = true;
    lockReason = 'Total body count unavailable in local telemetry — orbital gap predictions suspended.';
  }

  // 2. Resolve Active Central Host & Binary Stability
  const {
    hostBodyId,
    hostLabel,
    hostIsBarycenter,
    primaryStar,
    centralStars,
    binaryStability
  } = resolveCentralHost(systemName, bodies, byId, childrenMap);

  // 3. System Age & Missing-Age Guard
  const validStarAges = centralStars
    .map((s) => s.ageMY)
    .filter((a): a is number => a != null && Number.isFinite(a) && a > 0);
  const allValidAges =
    validStarAges.length > 0
      ? validStarAges
      : bodies
          .filter((b) => b.category === 'Star' && b.ageMY != null && Number.isFinite(b.ageMY) && b.ageMY > 0)
          .map((b) => b.ageMY!);

  const systemAgeMY = allValidAges.length > 0 ? Math.min(...allValidAges) : null;
  const missingAgeTelemetry = systemAgeMY == null;
  if (missingAgeTelemetry) {
    warnings.push('Primary star age telemetry (AgeMY) is missing or zero — formation era gated conservatively.');
  }

  // 4. Host Mass & Bolometric Luminosity -> Thermodynamic Condensation Lines
  const hostMassSolar = Math.max(
    0.05,
    centralStars.reduce((acc, s) => acc + Math.max(0, s.mass ?? 0), 0) || (primaryStar?.mass ?? 1.0)
  );

  let totalLum = 0;
  let lumSource: ThermodynamicLines['luminositySource'] = 'stefan_boltzmann';
  for (const st of centralStars) {
    const res = computeStarLuminositySolar(st);
    totalLum += res.luminositySolar;
    if (res.source !== 'stefan_boltzmann') lumSource = res.source;
  }
  const isNonLuminousHost =
    centralStars.length > 0 && centralStars.every((st) => isBlackHoleBody(st));
  const luminositySolar = isNonLuminousHost ? 0 : Math.max(1e-6, totalLum || 1.0);
  const sqrtL = Math.sqrt(Math.max(1e-6, luminositySolar));

  // Passive irradiated disk equilibrium: T_eq(r) ≈ 278.5 K * L^(1/4) * r^(-1/2)
  // Matches Hayashi (1981) / Ida & Lin (2004): H2O snowline = 2.68 AU at 1 L_sun.
  const rForTemp = (tempK: number) => Math.max(0.002, sqrtL * Math.pow(278.5 / tempK, 2));
  const silicateSublimationAu = isNonLuminousHost ? 0 : rForTemp(1500);
  const waterSnowLineAu = isNonLuminousHost ? 0 : rForTemp(170);
  const co2IceLineAu = isNonLuminousHost ? 0 : rForTemp(70);
  const coIceLineAu = isNonLuminousHost ? 0 : rForTemp(25);
  const habitableInnerAu = isNonLuminousHost ? 0 : Math.max(0.005, Math.sqrt(luminositySolar / 1.1));
  const habitableOuterAu = isNonLuminousHost ? 0 : Math.max(0.01, Math.sqrt(luminositySolar / 0.36));

  let diskOuterTruncationAu = Math.max(15, 100 * Math.pow(hostMassSolar, 0.45));
  if (binaryStability?.mode === 'S_TYPE_CIRCUMSTELLAR') {
    diskOuterTruncationAu = Math.min(diskOuterTruncationAu, binaryStability.criticalRadiusAu);
  }

  const thermo: ThermodynamicLines = {
    isNonLuminousHost,
    luminositySolar,
    luminositySource: lumSource,
    silicateSublimationAu,
    waterSnowLineAu,
    co2IceLineAu,
    coIceLineAu,
    habitableInnerAu,
    habitableOuterAu,
    diskOuterTruncationAu
  };

  // 5. Formation Era Classification
  let era: FormationEra;
  let eraLabel: string;
  let eraSummary: string;
  let formationWindowOpen = false;

  const isRemnant = primaryStar ? isCompactRemnantBody(primaryStar) : false;
  const isEvolved = primaryStar ? isEvolvedGiantStar(primaryStar) : false;
  const isPreMs = primaryStar ? isPreMainSequenceStar(primaryStar) : false;
  const earlyMsLifetimeMY = primaryStar ? estimateMainSequenceLifetimeMY(primaryStar) : null;
  const msAgeFraction =
    earlyMsLifetimeMY != null && earlyMsLifetimeMY > 0 && systemAgeMY != null
      ? systemAgeMY / earlyMsLifetimeMY
      : 0;
  // Massive UV-intense O/B/A stars (M >= 2.5 M_sun) photoevaporate protoplanetary disks much faster (Ribas et al. 2015)
  const isMassiveUvStar = !isPreMs && hostMassSolar >= 2.5;
  const gasDiskCutoffMY = isMassiveUvStar ? 6 : 12;
  const giantImpactCutoffMY = isMassiveUvStar ? 20 : 100;
  const debrisCutoffMY = isMassiveUvStar ? 45 : 300;

  if (isPreMs && luminositySolar < 0.2 * Math.pow(Math.max(1, hostMassSolar), 2)) {
    warnings.push(
      'Thermodynamic snowlines are calibrated to observed Stellar Forge radius & Teff so zones remain consistent with in-game bodies.'
    );
  }

  if (isRemnant) {
    era = 'COMPACT_REMNANT';
    eraLabel = 'Compact Remnant Era';
    eraSummary =
      'Primordial protoplanetary disk dissipated billions of years ago. Only Roche-edge moon spawning or theoretical 2nd-generation fallback disks apply.';
    formationWindowOpen = false;
  } else if (isEvolved || (!isPreMs && earlyMsLifetimeMY != null && msAgeFraction >= 1.0)) {
    era = 'EVOLVED_GIANT';
    eraLabel = 'Post-Main-Sequence Evolved Era';
    eraSummary =
      'Host star has left or reached the end of its main-sequence lifetime. Primordial planet formation is closed; stellar envelope expansion and wind mass-loss dominate orbital fate.';
    formationWindowOpen = false;
  } else if (missingAgeTelemetry) {
    era = 'UNKNOWN_AGE';
    eraLabel = 'Age Telemetry Unavailable';
    eraSummary =
      'Local journal telemetry lacks star AgeMY. Thermodynamic snow lines, binary stability, and stellar lifetime bounds are active, while age-gated planet birth windows are held conservatively.';
    formationWindowOpen = false;
  } else if (systemAgeMY <= gasDiskCutoffMY || (isPreMs && systemAgeMY <= 18)) {
    era = 'PRIMORDIAL_GAS_DISK';
    eraLabel = 'Primordial Gas Disk (Active Accretion)';
    eraSummary = `System age (${systemAgeMY.toFixed(1)} MY) lies inside the active protoplanetary gas & pebble-accretion window — both gas/ice-giant core accretion and inner rocky embryos remain physically open.`;
    formationWindowOpen = true;
  } else if (systemAgeMY <= giantImpactCutoffMY && msAgeFraction < 0.35) {
    era = 'GIANT_IMPACT_ERA';
    eraLabel = 'Giant-Impact Terrestrial Assembly';
    eraSummary = `Primordial H/He gas has mostly dispersed (${systemAgeMY.toFixed(0)} MY), leaving terrestrial proto-cores and planetesimal belts actively colliding and clearing remaining Hill-stable zones.`;
    formationWindowOpen = true;
  } else if (systemAgeMY <= debrisCutoffMY && msAgeFraction < 0.50) {
    era = 'DEBRIS_CLEARING';
    eraLabel = 'Late Debris-Disk Clearing';
    eraSummary = `Major planetary accretion has finished (${systemAgeMY.toFixed(0)} MY); residual asteroid belts experience late heavy bombardment and resonant sculpting.`;
    formationWindowOpen = false;
  } else {
    era = 'MATURE_MAIN_SEQUENCE';
    eraLabel = 'Mature Main-Sequence System';
    eraSummary = `At ${(systemAgeMY / 1000).toFixed(2)} GY, primordial planet formation is long closed. Dynamic change is now governed by Roche-edge ring spreading and future stellar evolution.`;
    formationWindowOpen = false;
  }

  // 6. Collect Top-Level Orbital Slots around Active Host
  const hostChildren = childrenMap.get(hostBodyId) ?? [];
  const centralStarIdSet = new Set(centralStars.map((s) => s.bodyId));

  const slots: OrbitalSlotNode[] = [];
  for (const ch of hostChildren) {
    if (ch.category === 'Belt') continue;
    // Skip central binary components themselves when host is a circumbinary barycenter
    if (hostIsBarycenter) {
      const descStars = collectDescendantStars(ch.bodyId, byId, childrenMap);
      if (descStars.length > 0 && descStars.every((s) => centralStarIdSet.has(s.bodyId))) {
        continue;
      }
    }
    const smaM = ch.semiMajorAxis ?? 0;
    if (!Number.isFinite(smaM) || smaM <= 0) continue;
    const smaAu = smaM / AU_METERS;
    const ecc = Math.max(0, Math.min(0.99, ch.eccentricity ?? 0));
    const totalMassSolar = Math.max(
      1e-9,
      sumDescendantMassSolar(ch.bodyId, byId, childrenMap)
    );
    const totalMassEarth = totalMassSolar / EARTH_MASS_SOLAR;
    const hillRadiusAu = smaAu * Math.cbrt(totalMassSolar / (3 * hostMassSolar));
    const descStars = collectDescendantStars(ch.bodyId, byId, childrenMap);
    const isStarSlot = ch.category === 'Star' || descStars.length > 0;

    slots.push({
      bodyId: ch.bodyId,
      name: resolveNodeLabel(ch, byId, childrenMap),
      isBarycenter: ch.category === 'Barycenter',
      isStar: isStarSlot,
      smaAu,
      eccentricity: ecc,
      periapsisAu: smaAu * (1 - ecc),
      apoapsisAu: smaAu * (1 + ecc),
      totalMassSolar,
      totalMassEarth,
      hillRadiusAu
    });
  }
  slots.sort((a, b) => a.smaAu - b.smaAu);

  // 7. Planetary / Embryo Formation Candidates (ONLY when COMPLETE scan AND formation window open!)
  const planetaryCandidates: FormationCandidate[] = [];

  if (!gapAnalysisLocked && formationWindowOpen) {
    const primaryRadiusAu = (primaryStar?.radius ?? SOLAR_RADIUS_M) / AU_METERS;
    const physicalInnerEdgeAu = Math.max(primaryRadiusAu * 2.8, silicateSublimationAu * 1.15, 0.004);
    const minStableAu =
      binaryStability?.mode === 'P_TYPE_CIRCUMBINARY'
        ? Math.max(physicalInnerEdgeAu, binaryStability.criticalRadiusAu * 1.05)
        : physicalInnerEdgeAu;

    const maxStableAu = diskOuterTruncationAu;

    // 7a. Inner Asteroid / Planetesimal Belt Embryo Assembly (star.rings)
    const hostStarRings = (primaryStar?.rings ?? []).filter(
      (r) => r.outerRad > 0 && r.outerRad > r.innerRad
    );
    for (let i = 0; i < hostStarRings.length; i++) {
      const belt = hostStarRings[i];
      const innerAu = belt.innerRad / AU_METERS;
      const outerAu = belt.outerRad / AU_METERS;
      const midAu = Math.sqrt(Math.max(1e-8, innerAu * outerAu));
      // Belts physically exist in Stellar Forge around compact PMS stars down to ~0.005 AU;
      // require only that the outer belt edge clears the star's Roche/photosphere boundary.
      if (outerAu < primaryRadiusAu * 2.0 || midAu > maxStableAu) continue;

      // Ensure no existing planet sits right inside the belt
      const overlapsPlanet = slots.some((s) => s.smaAu >= innerAu * 0.85 && s.smaAu <= outerAu * 1.15);
      if (overlapsPlanet) continue;

      const insideSnow = midAu < waterSnowLineAu;
      const nearSublimation = midAu <= silicateSublimationAu * 1.25;
      // Strict mass conservation: 1 M_earth = 5.9722e15 MT (since 1 MT = 1e9 kg).
      // Realistic oligarchic belt consolidation retains ~72% of measured belt mass (never inflating above observed mass!).
      const beltMassEarth = Math.max(1e-6, (belt.massMT || 0) / 5.9722e15);
      const assembledMassEarth = beltMassEarth * 0.72;
      const densityKgM3 = insideSnow ? 3400 : 1850;
      const assembledMassKg = assembledMassEarth * EARTH_MASS_KG;
      const predictedRadiusKm = Math.max(
        60,
        Math.round(Math.cbrt((3 * assembledMassKg) / (4 * Math.PI * densityKgM3)) / 1000)
      );

      let beltLabel: string;
      if (!insideSnow) {
        beltLabel = assembledMassEarth < 0.03 ? 'Icy Dwarf Proto-Core' : 'Icy Planetesimal Core';
      } else if (nearSublimation) {
        beltLabel = assembledMassEarth < 0.03 ? 'Refractory Dwarf Proto-Core' : 'Refractory Silicate Embryo';
      } else if (assembledMassEarth < 0.03) {
        beltLabel = 'Lunar-Class Silicate Proto-Core';
      } else if (assembledMassEarth < 0.25) {
        beltLabel = 'Mars-Class Silicate Embryo';
      } else {
        beltLabel = 'Silicate Terrestrial Embryo';
      }

      const formattedMassEarth =
        assembledMassEarth >= 0.01
          ? Number(assembledMassEarth.toFixed(3))
          : Number(assembledMassEarth.toExponential(2));

      planetaryCandidates.push({
        id: `belt_${hostBodyId}_${i}`,
        kind: 'belt_assembly',
        label: beltLabel,
        hostBodyId,
        hostName: hostLabel,
        predictedOrbitAu: midAu,
        predictedOrbitMeters: midAu * AU_METERS,
        zoneInnerAu: innerAu,
        zoneOuterAu: outerAu,
        orbitInHostRadii: null,
        predictedSubType: insideSnow ? (assembledMassEarth < 0.05 ? 'Rocky body' : 'High metal content body') : 'Icy body',
        predictedMassEarth: formattedMassEarth,
        predictedRadiusKm,
        formationWindowMY: era === 'PRIMORDIAL_GAS_DISK' ? [10, 60] : [Math.round(systemAgeMY ?? 20), 120],
        hillClearanceRatio: null,
        rocheRatio: null,
        probabilityScore: nearSublimation ? 0.52 : era === 'PRIMORDIAL_GAS_DISK' ? 0.78 : 0.62,
        confidence: 'MEDIUM',
        mechanism: insideSnow
          ? `Inner ${belt.ringClass || 'silicate'} belt (${innerAu < 0.05 ? innerAu.toFixed(4) : innerAu.toFixed(2)}–${outerAu < 0.05 ? outerAu.toFixed(4) : outerAu.toFixed(2)} AU, ${(belt.massMT || 0).toExponential(2)} MT ≈ ${beltMassEarth.toFixed(3)} M⊕) inside H₂O snowline (${waterSnowLineAu.toFixed(2)} AU)${nearSublimation ? ' near silicate sublimation edge' : ''} — mass-conserved oligarchic consolidation (~72% retention).`
          : `Planetesimal belt (${innerAu.toFixed(2)}–${outerAu.toFixed(2)} AU, ${(belt.massMT || 0).toExponential(2)} MT) beyond snowline — mass-conserved icy core consolidation.`
      });
    }

    // 7b. Mutual Hill-Sphere Unfilled Orbital Gaps (between adjacent stable slots)
    const minHillMultiple = era === 'PRIMORDIAL_GAS_DISK' ? 12.0 : 14.0;

    // Build gap pairs: (inner edge -> first slot), (slot[i] -> slot[i+1]), and (last planetary slot -> outer truncation if young)
    const gapIntervals: Array<{
      innerAu: number;
      outerAu: number;
      innerSlot: OrbitalSlotNode | null;
      outerSlot: OrbitalSlotNode | null;
      hillScaleAu: number;
    }> = [];

    // Check inner nursery gap before innermost slot (only if no belt already covers it)
    if (slots.length > 0 && slots[0].periapsisAu > minStableAu * 1.8) {
      const innerBound = Math.max(minStableAu, slots[0].periapsisAu * 0.25);
      const outerBound = slots[0].periapsisAu - 3.5 * slots[0].hillRadiusAu;
      if (outerBound > innerBound * 1.35 && outerBound <= maxStableAu) {
        const coveredByBelt = planetaryCandidates.some(
          (c) => c.predictedOrbitAu >= innerBound * 0.8 && c.predictedOrbitAu <= outerBound * 1.2
        );
        if (!coveredByBelt) {
          const mid = Math.sqrt(innerBound * outerBound);
          const testHill = mid * Math.cbrt((5 * EARTH_MASS_SOLAR) / (3 * hostMassSolar));
          gapIntervals.push({
            innerAu: innerBound,
            outerAu: outerBound,
            innerSlot: null,
            outerSlot: slots[0],
            hillScaleAu: Math.max(testHill, 1e-4)
          });
        }
      }
    }

    // Adjacent slot pairs
    for (let i = 0; i < slots.length - 1; i++) {
      const a = slots[i];
      const b = slots[i + 1];
      if (a.smaAu > maxStableAu) break;
      const clampedOuterSma = Math.min(b.periapsisAu, maxStableAu);
      const innerEdge = Math.max(minStableAu, a.apoapsisAu);
      if (clampedOuterSma <= innerEdge * 1.25) continue;

      const avgA = 0.5 * (a.smaAu + b.smaAu);
      const mutualHill =
        avgA * Math.cbrt((a.totalMassSolar + b.totalMassSolar) / (3 * hostMassSolar));
      const usableSpan = clampedOuterSma - innerEdge;
      const ratio = mutualHill > 0 ? usableSpan / mutualHill : 0;

      if (ratio >= minHillMultiple) {
        gapIntervals.push({
          innerAu: innerEdge + 3.5 * a.hillRadiusAu,
          outerAu: clampedOuterSma - 3.5 * b.hillRadiusAu,
          innerSlot: a,
          outerSlot: b,
          hillScaleAu: mutualHill
        });
      }
    }

    // Pure disk with 0 planets (e.g., 2 MY Herbig AeBe with no planets yet!)
    if (slots.length === 0 && maxStableAu > minStableAu * 2.5) {
      const targetAu = Math.min(maxStableAu * 0.65, Math.max(minStableAu * 1.6, waterSnowLineAu * 1.35));
      const testHill = targetAu * Math.cbrt((10 * EARTH_MASS_SOLAR) / (3 * hostMassSolar));
      gapIntervals.push({
        innerAu: Math.max(minStableAu, targetAu * 0.7),
        outerAu: Math.min(maxStableAu, targetAu * 1.4),
        innerSlot: null,
        outerSlot: null,
        hillScaleAu: testHill
      });
    }

    // Convert top 3 strongest dynamically open gaps into FormationCandidates
    const rankedGaps = gapIntervals
      .map((g) => {
        const span = Math.max(0, g.outerAu - g.innerAu);
        const hillClearance = g.hillScaleAu > 0 ? span / g.hillScaleAu : 0;
        const midAu = Math.sqrt(Math.max(1e-6, g.innerAu * g.outerAu));
        // Favor zones near or just outside the H2O snowline where solid surface density jumps ~4x
        const snowBoost =
          midAu >= waterSnowLineAu * 0.9 && midAu <= co2IceLineAu * 1.5 ? 1.25 : 1.0;
        return { ...g, span, hillClearance, midAu, rankScore: hillClearance * snowBoost };
      })
      .filter((g) => g.outerAu > g.innerAu * 1.12 && g.hillClearance >= 6.0)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 3);

    for (let idx = 0; idx < rankedGaps.length; idx++) {
      const g = rankedGaps[idx];
      const r = g.midAu;
      const isPrimordial = era === 'PRIMORDIAL_GAS_DISK';
      let label: string;
      let predictedSubType: string;
      let predictedMassEarth: number;
      let predictedRadiusKm: number;
      let mechanism: string;

      if (r < waterSnowLineAu) {
        label = isPrimordial ? 'Proto-Terrestrial Super-Earth' : 'Rocky Terrestrial Candidate';
        predictedSubType = 'High metal content body';
        predictedMassEarth = isPrimordial ? 2.4 : 1.1;
        predictedRadiusKm = Math.round(6371 * Math.pow(predictedMassEarth, 0.27));
        mechanism = `Warm inner Hill-stable gap (${g.innerAu.toFixed(2)}–${g.outerAu.toFixed(2)} AU, Δa ≈ ${g.hillClearance.toFixed(1)} R_H) inside H₂O snowline (${waterSnowLineAu.toFixed(2)} AU) favors refractory silicate/iron core assembly.`;
      } else if (isPrimordial && r <= coIceLineAu) {
        label = 'Gas / Ice Giant Core Candidate';
        predictedSubType = 'Sudarsky class I gas giant';
        predictedMassEarth = Math.min(180, Math.max(15, 22 * Math.pow(hostMassSolar, 0.6)));
        predictedRadiusKm = Math.round(32000 * Math.pow(predictedMassEarth / 20, 0.22));
        mechanism = `Wide Hill-stable nursery (${g.innerAu.toFixed(2)}–${g.outerAu.toFixed(2)} AU, Δa ≈ ${g.hillClearance.toFixed(1)} R_H) beyond H₂O snowline where water-ice condensation boosts solid density ~4× for pebble/core accretion (Ida & Lin 2004).`;
      } else {
        label = 'Icy Super-Earth / Ice Core';
        predictedSubType = 'Icy body';
        predictedMassEarth = 4.8;
        predictedRadiusKm = Math.round(6371 * Math.pow(predictedMassEarth, 0.31));
        mechanism = `Post-gas Hill-stable zone (${g.innerAu.toFixed(2)}–${g.outerAu.toFixed(2)} AU, Δa ≈ ${g.hillClearance.toFixed(1)} R_H) beyond snowline — icy planetesimal assembly window.`;
      }

      const prob = Math.min(
        0.92,
        Math.max(0.32, (isPrimordial ? 0.55 : 0.38) + Math.min(0.32, (g.hillClearance - 8) * 0.018))
      );

      planetaryCandidates.push({
        id: `gap_${hostBodyId}_${idx}`,
        kind: 'hill_gap_embryo',
        label,
        hostBodyId,
        hostName: hostLabel,
        predictedOrbitAu: r,
        predictedOrbitMeters: r * AU_METERS,
        zoneInnerAu: g.innerAu,
        zoneOuterAu: g.outerAu,
        orbitInHostRadii: null,
        predictedSubType,
        predictedMassEarth: Number(predictedMassEarth.toFixed(2)),
        predictedRadiusKm,
        formationWindowMY: isPrimordial
          ? [Math.max(2, Math.round(systemAgeMY ?? 2)), 15]
          : [Math.round(systemAgeMY ?? 20), 120],
        hillClearanceRatio: Number(g.hillClearance.toFixed(1)),
        rocheRatio: null,
        probabilityScore: Number(prob.toFixed(2)),
        confidence: isPrimordial && g.hillClearance >= 14 ? 'HIGH' : 'MEDIUM',
        mechanism
      });
    }
  }

  // 8. Crida & Charnoz (2012) Roche-Edge Ring-to-Moon Spawning
  // Evaluated per scanned ringed planet (valid even on PARTIAL scans because ring telemetry is local to that scanned planet!).
  // Calibrated to real viscous-spreading physics:
  //  - Ring must contain real coalescible outer mass >= 1e-5 M_earth (Mimas-class, ~6e19 kg -> ring >= ~2.4e11 MT, no artificial floor!)
  //  - Ring must genuinely overflow past the fluid Roche limit (outerRad / d_Roche >= 1.35, or >= 1.15 in young < 500 MY systems)
  //  - No existing outer shepherd moon already confining the ring edge via Lindblad resonances (0.90..1.60 × outerRad)
  const rocheMoonCandidates: FormationCandidate[] = [];
  const isYoungRingSystem = systemAgeMY != null && systemAgeMY < 500;
  for (const body of bodies) {
    if (body.category !== 'Planet') continue;
    if (!body.rings || body.rings.length === 0) continue;
    const radM = body.radius ?? 0;
    const massEarth = body.mass ?? 0;
    if (radM <= 1e6 || massEarth <= 0.5) continue;
    // Small terrestrial worlds in old >500 MY systems rarely sustain massive viscous rings unless super-massive (>= 1e12 MT)
    const isGiantHost =
      massEarth >= 5.0 ||
      (body.subType ?? '').toLowerCase().includes('giant');

    const massKg = massEarth * EARTH_MASS_KG;
    const vol = (4 / 3) * Math.PI * radM * radM * radM;
    const rhoPlanet = massKg / vol;

    // Collect direct moons orbiting this planet to check for an existing outer confining shepherd moon
    const hostMoons = (childrenMap.get(body.bodyId) ?? []).filter(
      (m) => m.category === 'Planet' && (m.semiMajorAxis ?? 0) > 0
    );

    const minRocheRatio = isYoungRingSystem ? 1.15 : 1.35;

    // Inspect outermost significant ring
    let bestRing: { ring: BodyRecord['rings'][number]; ratio: number; dRocheM: number; rhoRing: number; rawMoonMassEarth: number } | null = null;
    for (const r of body.rings) {
      if (/\bbelt\b/i.test(r.name ?? '')) continue;
      if (r.outerRad <= radM * 1.1 || (r.massMT ?? 0) < 2.4e11) continue;
      if (!isGiantHost && !isYoungRingSystem && r.massMT < 1e12) continue;

      const rc = (r.ringClass ?? '').toLowerCase();
      const rhoRing = rc.includes('icy') ? 920 : rc.includes('rock') ? 2700 : 4500;
      const dRocheM = 2.456 * radM * Math.cbrt(Math.max(0.05, rhoPlanet / rhoRing));
      const ratio = r.outerRad / dRocheM;
      if (ratio < minRocheRatio || ratio > 8.5) continue;

      // Real viscous-spreading mass yield (~2.5% of massive ring past Roche edge): must clear Mimas-class floor naturally
      const ringMassEarth = r.massMT / 5.9722e15;
      const rawMoonMassEarth = Math.min(0.05, ringMassEarth * 0.025);
      if (rawMoonMassEarth < 1e-5) continue;

      // Suppress if an existing moon already shepherds/confines the outer ring edge via Lindblad resonances
      const confinedByShepherd = hostMoons.some((m) => {
        const sma = m.semiMajorAxis ?? 0;
        return sma >= r.outerRad * 0.90 && sma <= r.outerRad * 1.60;
      });
      if (confinedByShepherd) continue;

      if (!bestRing || r.massMT > bestRing.ring.massMT) {
        bestRing = { ring: r, ratio, dRocheM, rhoRing, rawMoonMassEarth };
      }
    }

    if (bestRing) {
      // Spawn orbit just beyond outer ring edge / fluid Roche limit
      const spawnM = Math.max(bestRing.dRocheM * 1.12, bestRing.ring.outerRad * 1.06);
      const moonMassEarth = bestRing.rawMoonMassEarth;
      const moonMassKg = moonMassEarth * EARTH_MASS_KG;
      const moonRadKm = Math.max(
        45,
        Math.round(Math.cbrt((3 * moonMassKg) / (4 * Math.PI * bestRing.rhoRing)) / 1000)
      );
      const rcLow = (bestRing.ring.ringClass ?? '').toLowerCase();
      const moonSubType = rcLow.includes('icy') ? 'Icy body' : 'Rocky body';
      const prob = Math.min(
        0.92,
        0.54 + Math.min(0.24, (bestRing.ratio - minRocheRatio) * 0.22) + (bestRing.ring.massMT >= 1e12 ? 0.14 : 0.06)
      );

      rocheMoonCandidates.push({
        id: `roche_moon_${body.bodyId}`,
        kind: 'roche_edge_moon',
        label: 'Roche-Edge Outer Moonlet',
        hostBodyId: body.bodyId,
        hostName: body.name || `Body ${body.bodyId}`,
        predictedOrbitAu: spawnM / AU_METERS,
        predictedOrbitMeters: spawnM,
        zoneInnerAu: bestRing.dRocheM / AU_METERS,
        zoneOuterAu: spawnM / AU_METERS,
        orbitInHostRadii: Number((spawnM / radM).toFixed(2)),
        predictedSubType: moonSubType,
        predictedMassEarth: Number(moonMassEarth.toExponential(2)),
        predictedRadiusKm: moonRadKm,
        formationWindowMY: [1, 25],
        hillClearanceRatio: null,
        rocheRatio: Number(bestRing.ratio.toFixed(2)),
        probabilityScore: Number(prob.toFixed(2)),
        confidence: bestRing.ring.massMT >= 1e11 ? 'HIGH' : 'MEDIUM',
        mechanism: `${bestRing.ring.ringClass || 'Planetary'} ring (${bestRing.ring.massMT.toExponential(2)} MT) extends to ${bestRing.ratio.toFixed(2)}× fluid Roche limit — viscous spreading aggregates outer moonlets (Crida & Charnoz 2012).`
      });
    }
  }
  rocheMoonCandidates.sort((a, b) => b.probabilityScore - a.probabilityScore);

  const candidates = [...planetaryCandidates, ...rocheMoonCandidates].sort(
    (a, b) => b.probabilityScore - a.probabilityScore
  );

  // 9. Stellar Lifetime & Future Fate Milestones
  const stellarLifetimeMY = primaryStar ? estimateMainSequenceLifetimeMY(primaryStar) : null;
  const remainingMsMY =
    stellarLifetimeMY != null && systemAgeMY != null
      ? Math.max(0, stellarLifetimeMY - systemAgeMY)
      : null;

  const milestones: StellarEvolutionMilestone[] = [];
  const planetSlots = slots.filter((s) => !s.isStar);

  milestones.push({
    epochDeltaMY: 0,
    stage: 'CURRENT',
    title: 'Present Observed Epoch',
    summary: eraLabel,
    engulfmentRadiusAu: null,
    affectedPlanetCount: 0
  });

  if (era === 'PRIMORDIAL_GAS_DISK' && systemAgeMY != null) {
    const gasEnd = Math.max(2, Math.round(12 - systemAgeMY));
    milestones.push({
      epochDeltaMY: gasEnd,
      stage: 'GAS_DISPERSAL',
      title: 'Primordial Gas Dispersal',
      summary: 'Photoevaporation clears H/He nebula; giant-planet core accretion locks in.',
      engulfmentRadiusAu: null,
      affectedPlanetCount: 0
    });
    milestones.push({
      epochDeltaMY: Math.max(50, Math.round(90 - systemAgeMY)),
      stage: 'TERRESTRIAL_SETTLED',
      title: 'Terrestrial Assembly Complete',
      summary: 'Inner silicate embryos finish giant-impact phase and stabilize into final orbits.',
      engulfmentRadiusAu: null,
      affectedPlanetCount: 0
    });
  } else if (era === 'GIANT_IMPACT_ERA' && systemAgeMY != null) {
    milestones.push({
      epochDeltaMY: Math.max(15, Math.round(120 - systemAgeMY)),
      stage: 'TERRESTRIAL_SETTLED',
      title: 'Debris Clearing & Settled Orbits',
      summary: 'Residual planetesimal belts clear; late heavy bombardment tapers off.',
      engulfmentRadiusAu: null,
      affectedPlanetCount: 0
    });
  }

  if (primaryStar && !isRemnant && !isBrownDwarfStar(primaryStar)) {
    const mStar = primaryStar.mass ?? 1.0;
    const peakRgAu = estimatePeakGiantRadiusAu(mStar);
    const engulfedCount = planetSlots.filter((p) => p.periapsisAu <= peakRgAu).length;

    if (mStar >= 8.0) {
      const snDelta =
        remainingMsMY != null
          ? Math.max(1, Math.round(remainingMsMY))
          : Math.max(2, Math.round((stellarLifetimeMY ?? 15) * 0.5));
      milestones.push({
        epochDeltaMY: snDelta,
        stage: 'SUPERNOVA',
        title: 'Core-Collapse Supernova',
        summary: `High-mass host (${mStar.toFixed(2)} M☉) exhausts core fusion, expanding to ~${peakRgAu.toFixed(1)} AU before detonating into a ${mStar >= 20 ? 'Black Hole' : 'Neutron Star'}.`,
        engulfmentRadiusAu: peakRgAu,
        affectedPlanetCount: engulfedCount
      });
    } else if (mStar >= 0.5) {
      const rgDelta =
        isEvolved
          ? 10
          : remainingMsMY != null
            ? Math.max(10, Math.round(remainingMsMY))
            : Math.round((stellarLifetimeMY ?? 5000) * 0.5);
      milestones.push({
        epochDeltaMY: rgDelta,
        stage: 'RED_GIANT',
        title: 'Red Giant Envelope Expansion',
        summary: `Host star swells to ~${peakRgAu.toFixed(2)} AU, shifting the Habitable Zone outward${engulfedCount > 0 ? ` and engulfing ${engulfedCount} inner world${engulfedCount > 1 ? 's' : ''}` : ''}.`,
        engulfmentRadiusAu: peakRgAu,
        affectedPlanetCount: engulfedCount
      });
      milestones.push({
        epochDeltaMY: Math.round(rgDelta + Math.max(50, rgDelta * 0.15)),
        stage: 'WHITE_DWARF',
        title: 'White Dwarf Cooling Remnant',
        summary: 'Outer envelope shed as a planetary nebula; surviving outer worlds settle into wider expanded orbits.',
        engulfmentRadiusAu: null,
        affectedPlanetCount: 0
      });
    } else {
      milestones.push({
        epochDeltaMY: 50_000,
        stage: 'LONG_LIVED_MS',
        title: 'Ultra-Long Red Dwarf Stability',
        summary: `Low-mass convective host (${mStar.toFixed(2)} M☉) burns hydrogen steadily for > 100 GY without a destructive Red Giant phase.`,
        engulfmentRadiusAu: null,
        affectedPlanetCount: 0
      });
    }
  } else if (isRemnant && primaryStar) {
    const label = isBlackHoleBody(primaryStar)
      ? 'Black Hole'
      : isNeutronBody(primaryStar)
        ? 'Neutron Star'
        : isWhiteDwarfBody(primaryStar)
          ? 'White Dwarf'
          : 'Remnant';
    milestones.push({
      epochDeltaMY: 1000,
      stage: isWhiteDwarfBody(primaryStar) ? 'WHITE_DWARF' : 'NEUTRON_OR_BH',
      title: `${label} Secular Cooling`,
      summary: 'System already occupies its post-stellar remnant state; surviving planets undergo slow tidal & dynamical relaxation.',
      engulfmentRadiusAu: null,
      affectedPlanetCount: 0
    });
  }

  // Ensure milestones are strictly chronological and drop any formation milestones
  // that would occur after the host star leaves the main sequence (e.g. massive O/B supernova).
  const firstCataclysmDelta = milestones.find(
    (m) => m.stage === 'SUPERNOVA' || m.stage === 'RED_GIANT'
  )?.epochDeltaMY;
  const cleanMilestones = milestones
    .filter((m) => {
      if (
        firstCataclysmDelta != null &&
        (m.stage === 'GAS_DISPERSAL' || m.stage === 'TERRESTRIAL_SETTLED') &&
        m.epochDeltaMY >= firstCataclysmDelta
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.epochDeltaMY - b.epochDeltaMY);

  // 10. Quantitative Telemetry Confidence Score (0..100%) + Actionable Confidence Boosters
  const confidenceBreakdown: ConfidenceFactor[] = [];
  const confidenceBoosters: ConfidenceBooster[] = [];

  // 10a. FSS Scan Completeness (max 45 pts)
  let fssScore = 0;
  if (completeness === 'COMPLETE') {
    fssScore = 45;
  } else if (completeness === 'PARTIAL' && bodyCount > 0) {
    fssScore = Math.round(45 * Math.min(0.92, scannedRealBodies / bodyCount));
    const remainingBodies = Math.max(1, bodyCount - scannedRealBodies);
    confidenceBoosters.push({
      id: 'boost_fss_complete',
      label: `Complete FSS Scan (${remainingBodies} unscanned bod${remainingBodies === 1 ? 'y' : 'ies'})`,
      deltaPct: 45 - fssScore,
      kind: 'fss_remaining',
      bodyId: null,
      bodyName: null,
      hint: 'Unlocks full Hill-sphere orbital gap & planetary nursery analysis'
    });
  } else {
    fssScore = 0;
    confidenceBoosters.push({
      id: 'boost_fss_honk',
      label: 'Honk & Complete System FSS Scan',
      deltaPct: 45,
      kind: 'fss_remaining',
      bodyId: null,
      bodyName: null,
      hint: 'Required to verify orbital hierarchy and unlock gap analysis'
    });
  }
  confidenceBreakdown.push({
    id: 'fss',
    label: 'FSS Scan Coverage',
    score: fssScore,
    maxScore: 45,
    detail:
      completeness === 'COMPLETE'
        ? `All ${bodyCount || scannedRealBodies} bodies verified`
        : `${scannedRealBodies}/${bodyCount || '?'} scanned`
  });

  // 10b. Stellar Age Telemetry (max 15 pts)
  const ageScore = missingAgeTelemetry ? 0 : 15;
  confidenceBreakdown.push({
    id: 'age',
    label: 'Stellar Age (AgeMY)',
    score: ageScore,
    maxScore: 15,
    detail: missingAgeTelemetry ? 'Missing in journal (caps conf ≤65%)' : `${systemAgeMY!.toFixed(0)} MY recorded`
  });

  // 10c. Luminosity / Thermal Calibration (max 15 pts)
  const lumScore = isNonLuminousHost
    ? 15
    : lumSource === 'stefan_boltzmann'
      ? 15
      : lumSource === 'absolute_magnitude'
        ? 9
        : 5;
  confidenceBreakdown.push({
    id: 'lum',
    label: 'Thermal Luminosity',
    score: lumScore,
    maxScore: 15,
    detail: isNonLuminousHost
      ? 'Black hole (non-luminous)'
      : lumSource === 'stefan_boltzmann'
        ? 'Stefan–Boltzmann (R, Teff)'
        : lumSource === 'absolute_magnitude'
          ? 'Absolute Magnitude fallback'
          : 'Mass–Luminosity estimate'
  });

  // 10d. Keplerian Ephemeris Completeness & Local Provenance (max 15 pts)
  const dataShare = computeSystemDataShare(bodies, input.dataSource ?? 'local');
  const scannedPlanets = bodies.filter((b) => b.category === 'Planet');
  let ephScore = 15;
  let ephDetail: string;
  if (scannedPlanets.length > 0) {
    const fullEph = scannedPlanets.filter(
      (p) => (p.semiMajorAxis ?? 0) > 0 && (p.mass ?? 0) > 0 && (p.radius ?? 0) > 0
    ).length;
    ephScore = Math.round(15 * (fullEph / scannedPlanets.length));
    ephDetail = `${scannedPlanets.length} planets · ${dataShare.localPct}% local`;
  } else if (completeness !== 'COMPLETE') {
    ephScore = 5;
    ephDetail = 'Awaiting planetary orbits';
  } else {
    ephDetail = `Star-only verified · ${dataShare.localPct}% local`;
  }

  // Penalize remote-merged / SMART-BUILT reconstructed orbits so direct local CMDR scans always outrank estimates
  const remoteRatio = Math.max(0, Math.min(1, 1 - dataShare.localPct / 100));
  const smartPenalty =
    dataShare.isSmartBuilt || remoteRatio > 0.05
      ? Math.min(6, Math.max(2, Math.round(remoteRatio * 5 + (dataShare.isSmartBuilt ? 1 : 0))))
      : 0;
  if (smartPenalty > 0 && ephScore > 4) {
    ephScore = Math.max(4, ephScore - smartPenalty);
    ephDetail = dataShare.isSmartBuilt
      ? `${dataShare.localPct}% local · ${dataShare.estimatedBodies.length} SMART-BUILT est.`
      : `${dataShare.localPct}% local · remote-merged`;
    const remoteCount = Math.max(1, dataShare.totalReal - dataShare.localCount);
    confidenceBoosters.push({
      id: 'boost_local_rescan',
      label: `Verify Locally via FSS (${remoteCount} remote/est. bod${remoteCount === 1 ? 'y' : 'ies'})`,
      deltaPct: smartPenalty,
      kind: 'fss_remaining',
      bodyId: null,
      bodyName: null,
      hint: 'Replaces reconstructed SMART-BUILT / remote orbits with verified local journal ephemeris'
    });
  }

  confidenceBreakdown.push({
    id: 'ephemeris',
    label: 'Keplerian Ephemeris',
    score: ephScore,
    maxScore: 15,
    detail: ephDetail
  });

  // 10e. DSS Surface & Ring Probe Refinement (max 10 pts)
  const refinementTargets: Array<{
    kind: 'dss_ring' | 'dss_body';
    body: BodyRecord;
    mapped: boolean;
    hint: string;
  }> = [];

  for (const rc of rocheMoonCandidates.slice(0, 3)) {
    const p = byId.get(rc.hostBodyId);
    if (!p) continue;
    const trueRings = (p.rings ?? []).filter((r) => !/\bbelt\b/i.test(r.name));
    const allRingsMapped = trueRings.length > 0 && trueRings.every((r) => Boolean(r.isMapped));
    refinementTargets.push({
      kind: 'dss_ring',
      body: p,
      mapped: allRingsMapped,
      hint: `Probe ring composition & density (${rc.rocheRatio?.toFixed(2)}× fluid Roche limit)`
    });
  }

  // If young/active formation system has unmapped planets flanking nurseries, mapping up to 2 refines volatile/core budget
  if (formationWindowOpen && scannedPlanets.length > 0 && refinementTargets.length < 3) {
    const existingIds = new Set(refinementTargets.map((t) => t.body.bodyId));
    const flanking = scannedPlanets
      .filter((p) => !existingIds.has(p.bodyId) && (p.semiMajorAxis ?? 0) > 0)
      .slice(0, Math.min(2, 3 - refinementTargets.length));
    for (const fp of flanking) {
      refinementTargets.push({
        kind: 'dss_body',
        body: fp,
        mapped: Boolean(fp.isMappedByCmdr || fp.wasMapped),
        hint: 'DSS surface scan refines inner volatile/mineral composition budget'
      });
    }
  }

  let dssScore = 10;
  if (refinementTargets.length > 0) {
    const mappedCnt = refinementTargets.filter((t) => t.mapped).length;
    dssScore = Math.round(10 * (mappedCnt / refinementTargets.length));
    const unmappedTargets = refinementTargets.filter((t) => !t.mapped);
    if (unmappedTargets.length > 0) {
      const remainingPts = 10 - dssScore;
      const perTarget = Math.max(1, Math.round(remainingPts / unmappedTargets.length));
      for (const ut of unmappedTargets) {
        const labelShort = ut.body.displaySuffix || ut.body.displayName || ut.body.name;
        confidenceBoosters.push({
          id: `boost_${ut.kind}_${ut.body.bodyId}`,
          label:
            ut.kind === 'dss_ring'
              ? `DSS-Probe Ring on ${labelShort}`
              : `DSS-Map World ${labelShort}`,
          deltaPct: perTarget,
          kind: ut.kind,
          bodyId: ut.body.bodyId,
          bodyName: ut.body.name,
          hint: ut.hint
        });
      }
    }
  }
  confidenceBreakdown.push({
    id: 'dss',
    label: 'DSS Ring & Body Probes',
    score: dssScore,
    maxScore: 10,
    detail:
      refinementTargets.length === 0
        ? 'No extra DSS refinement needed'
        : `${refinementTargets.filter((t) => t.mapped).length}/${refinementTargets.length} key targets probed`
  });

  let confidencePct = Math.max(
    0,
    Math.min(100, fssScore + ageScore + lumScore + ephScore + dssScore)
  );
  // Hard scientific caps: never display a green "high" score when FSS is incomplete or star age is missing!
  if (gapAnalysisLocked) {
    confidencePct = Math.min(confidencePct, 55);
  } else if (missingAgeTelemetry) {
    confidencePct = Math.min(confidencePct, 65);
  }

  let confidence: GenesisConfidence = 'HIGH';
  if (completeness !== 'COMPLETE' || missingAgeTelemetry || confidencePct < 60) {
    confidence = 'LOW';
  } else if (lumSource !== 'stefan_boltzmann' || hostIsBarycenter || confidencePct < 85) {
    confidence = 'MEDIUM';
  }

  return {
    systemName,
    completeness,
    scannedBodies: scannedRealBodies,
    totalBodies: bodyCount,
    gapAnalysisLocked,
    lockReason,
    missingAgeTelemetry,
    confidence,
    confidencePct,
    confidenceBreakdown,
    confidenceBoosters,
    hostBodyId,
    hostLabel,
    hostIsBarycenter,
    primaryStar,
    systemAgeMY,
    hostMassSolar: Number(hostMassSolar.toFixed(3)),
    era,
    eraLabel,
    eraSummary,
    formationWindowOpen,
    thermo,
    binaryStability,
    slots,
    planetaryCandidates,
    rocheMoonCandidates,
    candidates,
    stellarLifetimeMY: stellarLifetimeMY != null ? Number(stellarLifetimeMY.toFixed(1)) : null,
    remainingMsMY: remainingMsMY != null ? Number(remainingMsMY.toFixed(1)) : null,
    milestones: cleanMilestones,
    warnings
  };
}
