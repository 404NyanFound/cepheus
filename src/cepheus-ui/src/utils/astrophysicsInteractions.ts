import type { BodyRecord } from '../types';
import { computeHydrostaticOblateness, computeKerrBlackHoleParams } from './astrophysicsPresets';

export const SOLAR_RADIUS_M = 695_700_000;
export const SOLAR_MASS_KG = 1.98847e30;
export const EARTH_MASS_SOLAR = 3.003489e-6;
export const EARTH_MASS_KG = 5.9722e24;
export const AU_METERS = 149_597_870_700;
export const LIGHT_SECOND_M = 299_792_458;

export type AstrophysicalPhenomenonKind =
  | 'roche_overflow'
  | 'contact_binary'
  | 'tidal_teardrop'
  | 'colliding_wind'
  | 'spider_pulsar'
  | 'wind_fed_accretion'
  | 'atmospheric_escape'
  | 'gw_inspiral'
  | 'roche_disintegration'
  | 'io_plasma_torus'
  | 'be_decretion_disk'
  | 'periastron_heartbeat'
  | 'magnetar_field'
  | 'kerr_ergosphere'
  | 'thorne_zytkow'
  | 'wr_lbv_nebula'
  | 'agb_dust_shell'
  | 'circumbinary_disk'
  | 'common_envelope'
  | 'planetary_bow_shock'
  | 'hot_jupiter_shift'
  | 'eyeball_world'
  | 'cryo_plume'
  | 'trojan_clouds'
  | 'planetary_aurora'
  | 'pulsar_wind_nebula'
  | 'magnetic_spi'
  | 'stellar_superflare'
  | 'einstein_lensing'
  | 'shepherd_resonance';

export interface AstrophysicalInteraction {
  id: string;
  kind: AstrophysicalPhenomenonKind;
  /** Primary / accretor / pulsar / host star bodyId */
  primaryId: number;
  /** Secondary / donor / companion / evaporating planet bodyId */
  secondaryId: number;
  primaryBody: BodyRecord;
  secondaryBody: BodyRecord;
  /** Display title for HUD, Dossier, and Phenomenon Plate */
  title: string;
  /** Short badge pill label (e.g. "MICROQUASAR · RLOF") */
  badge: string;
  /** Concise scientific summary explaining the active physical mechanism */
  summary: string;
  /** Physical center-to-center orbital separation (meters) */
  separationM: number;
  /** Orbital period in seconds (if available) */
  orbitalPeriodSec: number | null;
  /** Donor Roche lobe radius in meters (Eggleton 1983), if applicable */
  rocheLobeRadiusM: number | null;
  /** Dimensionless Roche fill factor R_donor / R_L (>= 1.0 = active overflow) */
  rocheFillFactor: number | null;
  /** Secondary Roche fill factor for contact binaries */
  secondaryRocheFillFactor: number | null;
  /** Mass ratio q = M_donor / M_accretor */
  massRatioQ: number | null;
  /** Wind momentum ratio eta for colliding winds, or insolation S_earth for evaporating worlds */
  extraMetricLabel: string;
  extraMetricValue: string;
  /** Visual accent color hex */
  accentHex: string;
  /** True when rare enough to auto-snap a bespoke Phenomenon Plate post-FSS */
  autoSnap: boolean;
  /** True for Wolf-Rayet pinwheel dust spiral variant */
  isPinwheel?: boolean;
  /** True when accretor is Black Hole or Neutron Star (adds relativistic polar jets on RLOF) */
  hasRelativisticJets?: boolean;
  /** True for hypothetical/theoretical astrophysical regimes (e.g. TZO, Penrose/Ergosphere) */
  isTheoretical?: boolean;
  /** True when phenomenon centers on a single exotic body (no separate companion) */
  isSingleBody?: boolean;
  /** Optional physical parameter for shaders (e.g. Kerr spin a*, eccentricity e, Herbig dust flag) */
  shaderParam?: number;
  /** Physical intensity scalar in [0.2 .. 1.0] driving dynamic shader brightness, geometry & tempo */
  intensity?: number;
  /** Epistemic observational tier for scientific transparency */
  scientificTier?: 'OBSERVED' | 'MODELLED' | 'THEORETICAL';
  /** Quantitative model/telemetry fidelity percentage (50..98%) */
  fidelityPct?: number;
  /** Primary peer-reviewed astrophysics citation / benchmark */
  citation?: string;
  /** Concise real-world observational proof or scientific basis */
  proofNote?: string;
}

export function isBlackHoleBody(b: BodyRecord): boolean {
  const s = (b.subType ?? '').trim().toUpperCase();
  return s === 'H' || s === 'SUPERMASSIVEBLACKHOLE' || s.includes('BLACK HOLE');
}

export function isNeutronBody(b: BodyRecord): boolean {
  const s = (b.subType ?? '').trim().toUpperCase();
  return s === 'N' || s.includes('NEUTRON');
}

export function isWhiteDwarfBody(b: BodyRecord): boolean {
  const s = (b.subType ?? '').trim().toUpperCase();
  return /^D[A-Z0-9_]*$/.test(s) || s.includes('WHITE DWARF');
}

export function isCompactRemnantBody(b: BodyRecord): boolean {
  return b.category === 'Star' && (isBlackHoleBody(b) || isNeutronBody(b) || isWhiteDwarfBody(b));
}

export function isWolfRayetBody(b: BodyRecord): boolean {
  const s = (b.subType ?? '').trim().toUpperCase();
  return b.category === 'Star' && (s === 'W' || /^W[NCO]/.test(s) || s.includes('WOLF'));
}

export function isMassiveWindStar(b: BodyRecord): boolean {
  if (b.category !== 'Star' || isCompactRemnantBody(b)) return false;
  const s = (b.subType ?? '').trim().toUpperCase();
  const lum = (b.luminosity ?? '').trim().toUpperCase();
  if (isWolfRayetBody(b)) return true;
  if (s === 'O' || s === 'B' || s.startsWith('B_') || s === 'AEBE') return true;
  if (s.includes('SUPERGIANT') || s.includes('SUPER GIANT') || lum.startsWith('I') || lum === '0') return true;
  if ((b.surfaceTemperature ?? 0) >= 14000) return true;
  return false;
}

export function isGiantOrSupergiantWindDonor(b: BodyRecord): boolean {
  if (b.category !== 'Star' || isCompactRemnantBody(b)) return false;
  if (isMassiveWindStar(b)) return true;
  const s = (b.subType ?? '').trim().toUpperCase();
  const lum = (b.luminosity ?? '').trim().toUpperCase();
  const rSol = (b.radius ?? 0) / SOLAR_RADIUS_M;
  return (
    s.includes('GIANT') ||
    s.startsWith('C') ||
    s === 'S' ||
    s === 'MS' ||
    lum === 'III' ||
    lum === 'II' ||
    lum.startsWith('I') ||
    rSol >= 8.0
  );
}

/**
 * Eggleton (1983) analytic Roche-lobe radius approximation (accurate to ~1% across all 0 < q < inf):
 *   R_L / a = (0.49 * q^(2/3)) / (0.6 * q^(2/3) + ln(1 + q^(1/3)))
 * where q = M_donor / M_accretor.
 */
export function computeEggletonRocheLobeRadius(
  donorMassSolar: number,
  accretorMassSolar: number,
  separationM: number
): number {
  if (donorMassSolar <= 0 || accretorMassSolar <= 0 || separationM <= 0) return 0;
  const q = Math.max(1e-6, Math.min(1e6, donorMassSolar / accretorMassSolar));
  const q13 = Math.cbrt(q);
  const q23 = q13 * q13;
  const ratio = (0.49 * q23) / (0.6 * q23 + Math.log(1 + q13));
  return separationM * ratio;
}

function getMassSolar(b: BodyRecord): number {
  if (b.category === 'Star') {
    if (b.mass && b.mass > 0) return b.mass;
    if (isBlackHoleBody(b)) return 4.5;
    if (isNeutronBody(b)) return 1.4;
    if (isWhiteDwarfBody(b)) return 0.65;
    return 0.6;
  }
  // Planet mass in Elite journals is Earth masses -> convert to solar masses
  return Math.max(1e-7, (b.mass ?? 1) * EARTH_MASS_SOLAR);
}

function getPhysicalRadiusM(b: BodyRecord): number {
  if (b.radius && b.radius > 0) return b.radius;
  if (isBlackHoleBody(b)) return 12_000;
  if (isNeutronBody(b)) return 12_000;
  if (isWhiteDwarfBody(b)) return 8_500_000;
  if (b.category === 'Star') return SOLAR_RADIUS_M * 0.6;
  return 6_371_000;
}

function estimateStarLuminositySolar(b: BodyRecord): number {
  if (b.category !== 'Star' || isBlackHoleBody(b)) return 0;
  const rSol = getPhysicalRadiusM(b) / SOLAR_RADIUS_M;
  const t = b.surfaceTemperature ?? 5778;
  return rSol * rSol * Math.pow(Math.max(100, t) / 5778, 4);
}

function estimateWindMomentumProxy(b: BodyRecord): { vInfKms: number; momentum: number } {
  // Approximate terminal wind speed (km/s) and relative wind momentum (Mdot * v_inf)
  if (isWolfRayetBody(b)) return { vInfKms: 2400, momentum: 18.0 };
  const s = (b.subType ?? '').trim().toUpperCase();
  const t = b.surfaceTemperature ?? 15000;
  if (s === 'O' || t >= 30000) return { vInfKms: 2600, momentum: 8.5 };
  if (s === 'B' || s.startsWith('B_') || t >= 15000) return { vInfKms: 1400, momentum: 2.2 };
  if (s.includes('SUPERGIANT') || s.includes('SUPER GIANT')) return { vInfKms: 850, momentum: 3.5 };
  return { vInfKms: 950, momentum: 1.0 };
}

function formatSepShort(meters: number): string {
  const ls = meters / LIGHT_SECOND_M;
  if (ls >= 500) return `${(meters / AU_METERS).toFixed(2)} AU`;
  if (ls >= 0.5) return `${ls.toFixed(2)} ls`;
  return `${Math.round(meters / 1000).toLocaleString()} km`;
}

function shortBodyTag(b: BodyRecord): string {
  const sfx = (b.displaySuffix || b.displayName || b.name || '').trim();
  return sfx || `#${b.bodyId}`;
}

function getBodyDensityKgM3(b: BodyRecord): number {
  const r = getPhysicalRadiusM(b);
  const mKg = b.category === 'Star' ? getMassSolar(b) * SOLAR_MASS_KG : Math.max(1e-4, b.mass ?? 1) * EARTH_MASS_KG;
  const vol = (4 / 3) * Math.PI * r * r * r;
  return vol > 0 ? mKg / vol : 3500;
}

/**
 * Peters (1964) quadrupole gravitational-wave inspiral merger timescale (years) for a circular compact binary:
 *   tau_GW = (5 / 256) * (c^5 * a^4) / (G^3 * M1 * M2 * (M1 + M2))
 */
function computePetersGwMergerYears(m1Solar: number, m2Solar: number, sepM: number): number {
  const G = 6.6743e-11;
  const c = 2.99792458e8;
  const m1 = m1Solar * SOLAR_MASS_KG;
  const m2 = m2Solar * SOLAR_MASS_KG;
  if (m1 <= 0 || m2 <= 0 || sepM <= 0) return Number.POSITIVE_INFINITY;
  const num = 5 * Math.pow(c, 5) * Math.pow(sepM, 4);
  const den = 256 * Math.pow(G, 3) * m1 * m2 * (m1 + m2);
  const sec = num / Math.max(1e-30, den);
  return sec / (365.25 * 86400);
}

function formatMergerTimeShort(years: number): string {
  if (!Number.isFinite(years) || years > 1e14) return '> 100 TY';
  if (years >= 1e9) return `${(years / 1e9).toFixed(1)} GY`;
  if (years >= 1e6) return `${(years / 1e6).toFixed(1)} MY`;
  if (years >= 1e3) return `${(years / 1e3).toFixed(1)} kY`;
  return `${Math.max(1, Math.round(years))} yr`;
}

interface BinaryPairCandidate {
  a: BodyRecord;
  b: BodyRecord;
  separationM: number;
  orbitalPeriodSec: number | null;
}

/**
 * Finds all physically coupled binary star pairs (both sibling barycenter pairs
 * and direct child-orbiting-star pairs) with accurate center-to-center separation.
 */
function findCoupledStarPairs(bodies: BodyRecord[]): BinaryPairCandidate[] {
  const stars = bodies.filter(b => b.category === 'Star');
  const byId = new Map<number, BodyRecord>();
  for (const b of bodies) byId.set(b.bodyId, b);

  const pairs: BinaryPairCandidate[] = [];
  const seen = new Set<string>();
  const addPair = (a: BodyRecord, b: BodyRecord, sepM: number, periodSec: number | null) => {
    if (!Number.isFinite(sepM) || sepM <= 0 || a.bodyId === b.bodyId) return;
    const key = a.bodyId < b.bodyId ? `${a.bodyId}:${b.bodyId}` : `${b.bodyId}:${a.bodyId}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ a, b, separationM: sepM, orbitalPeriodSec: periodSec });
  };

  // 1) Sibling stars sharing the same Barycenter (Null) parent
  const byParent = new Map<number, BodyRecord[]>();
  for (const s of bodies) {
    if (s.category !== 'Star') continue;
    if (s.parentBodyId !== null && s.parentBodyId !== undefined && s.parentType === 'Null') {
      const list = byParent.get(s.parentBodyId) ?? [];
      list.push(s);
      byParent.set(s.parentBodyId, list);
    }
  }
  for (const siblings of byParent.values()) {
    if (siblings.length === 2) {
      const [s1, s2] = siblings;
      const a1 = s1.semiMajorAxis ?? 0;
      const a2 = s2.semiMajorAxis ?? 0;
      const sepM = a1 + a2;
      if (sepM > 0) {
        addPair(s1, s2, sepM, s1.orbitalPeriod ?? s2.orbitalPeriod ?? null);
      }
    }
  }

  // 2) Direct star-orbiting-star companions (ParentType === 'Star')
  for (const s of bodies) {
    if (s.category !== 'Star') continue;
    if (s.parentBodyId !== null && s.parentBodyId !== undefined && s.parentType === 'Star') {
      const host = byId.get(s.parentBodyId);
      if (host && host.category === 'Star' && s.semiMajorAxis && s.semiMajorAxis > 0) {
        addPair(host, s, s.semiMajorAxis, s.orbitalPeriod ?? null);
      }
    }
  }

  return pairs;
}

/**
 * Evaluates all 7 real close-binary & extreme astrophysical interaction regimes
 * strictly from physical telemetry (masses, radii, separations, temperatures, spin periods).
 */
export function detectAstrophysicalInteractions(bodies: BodyRecord[]): AstrophysicalInteraction[] {
  if (!bodies || bodies.length === 0) return [];
  const results: AstrophysicalInteraction[] = [];
  const byId = new Map<number, BodyRecord>();
  for (const b of bodies) byId.set(b.bodyId, b);

  // =========================================================================
  // PART A: STELLAR-STELLAR CLOSE BINARY INTERACTIONS (#1 - #6)
  // =========================================================================
  const starPairs = findCoupledStarPairs(bodies);

  for (const pair of starPairs) {
    const { a, b, separationM, orbitalPeriodSec } = pair;
    const mA = getMassSolar(a);
    const mB = getMassSolar(b);
    const rA = getPhysicalRadiusM(a);
    const rB = getPhysicalRadiusM(b);
    const compA = isCompactRemnantBody(a);
    const compB = isCompactRemnantBody(b);

    const rlA = computeEggletonRocheLobeRadius(mA, mB, separationM);
    const rlB = computeEggletonRocheLobeRadius(mB, mA, separationM);
    const fillA = rlA > 0 ? rA / rlA : 0;
    const fillB = rlB > 0 ? rB / rlB : 0;

    const tagA = shortBodyTag(a);
    const tagB = shortBodyTag(b);
    const sepStr = formatSepShort(separationM);

    // #8 BINARY COMPACT-OBJECT GRAVITATIONAL-WAVE INSPIRAL (BH+BH, NS+NS, BH+NS — LIGO / LISA Physics!)
    const isBhOrNsA = isBlackHoleBody(a) || isNeutronBody(a);
    const isBhOrNsB = isBlackHoleBody(b) || isNeutronBody(b);
    if (
      isBhOrNsA &&
      isBhOrNsB &&
      (separationM <= 30 * LIGHT_SECOND_M || (orbitalPeriodSec !== null && orbitalPeriodSec <= 86400))
    ) {
      const mergerYrs = computePetersGwMergerYears(mA, mB, separationM);
      const gwFreqHz = orbitalPeriodSec && orbitalPeriodSec > 0 ? 2 / orbitalPeriodSec : null;
      const gwFreqTxt =
        gwFreqHz !== null
          ? gwFreqHz >= 1e-3
            ? `${(gwFreqHz * 1000).toFixed(2)} mHz`
            : `${(gwFreqHz * 1e6).toFixed(1)} µHz`
          : formatMergerTimeShort(mergerYrs);
      const isBbh = isBlackHoleBody(a) && isBlackHoleBody(b);
      const isBns = isNeutronBody(a) && isNeutronBody(b);
      results.push({
        id: `gw:${Math.min(a.bodyId, b.bodyId)}:${Math.max(a.bodyId, b.bodyId)}`,
        kind: 'gw_inspiral',
        primaryId: a.bodyId,
        secondaryId: b.bodyId,
        primaryBody: a,
        secondaryBody: b,
        title: isBbh
          ? `BINARY BLACK HOLE GW INSPIRAL (${tagA} + ${tagB})`
          : isBns
            ? `KILONOVA PRECURSOR BNS (${tagA} + ${tagB})`
            : `BH-NEUTRON GW INSPIRAL (${tagA} + ${tagB})`,
        badge: isBbh ? '👑 GW INSPIRAL · BBH' : isBns ? '👑 KILONOVA PRECURSOR' : '👑 GW INSPIRAL · BH+NS',
        summary: `Tight compact binary at ${sepStr} radiates quadrupole gravitational waves (f_GW ≈ ${gwFreqTxt}, Peters merger τ ≈ ${formatMergerTimeShort(mergerYrs)}).`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: Math.min(mA, mB) / Math.max(1e-4, Math.max(mA, mB)),
        extraMetricLabel: 'GW MERGER τ',
        extraMetricValue: `${formatMergerTimeShort(mergerYrs)} · ${gwFreqTxt}`,
        accentHex: '#818cf8',
        autoSnap: true
      });
      continue;
    }

    // #15 THEORETICAL: THORNE-ZYTKOW OBJECT (TZO) CANDIDATE (Neutron Star closely bound to Red Giant / Supergiant!)
    const tzoA = isNeutronBody(a) && !compB && rB / SOLAR_RADIUS_M >= 60 && separationM <= rB * 3.8;
    const tzoB = isNeutronBody(b) && !compA && rA / SOLAR_RADIUS_M >= 60 && separationM <= rA * 3.8;
    if (tzoA || tzoB) {
      const ns = tzoA ? a : b;
      const giant = tzoA ? b : a;
      const gTag = shortBodyTag(giant);
      const nTag = shortBodyTag(ns);
      results.push({
        id: `tzo:${giant.bodyId}:${ns.bodyId}`,
        kind: 'thorne_zytkow',
        primaryId: giant.bodyId,
        secondaryId: ns.bodyId,
        primaryBody: giant,
        secondaryBody: ns,
        title: `THEORETICAL TZO CANDIDATE (${gTag} + ${nTag})`,
        badge: '🔮 THEORETICAL · TZO',
        summary: `Hypothetical Thorne-Żytkow Object (1975) precursor: neutron star ${nTag} skims/enters supergiant ${gTag}'s envelope at ${sepStr}, driving exotic rp-process nucleosynthesis.`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: tzoA ? rlB : rlA,
        rocheFillFactor: tzoA ? fillB : fillA,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(ns) / Math.max(1e-4, getMassSolar(giant)),
        extraMetricLabel: 'REGIME',
        extraMetricValue: 'RP-PROCESS TZO',
        accentHex: '#c084fc',
        autoSnap: true,
        isTheoretical: true
      });
      continue;
    }

    // #3 CONTACT / OVERCONTACT BINARY (W Ursae Majoris) — both non-compact stars fill/skim Roche lobes
    if (!compA && !compB && ((fillA >= 0.90 && fillB >= 0.90) || separationM <= (rA + rB) * 1.18)) {
      results.push({
        id: `contact:${Math.min(a.bodyId, b.bodyId)}:${Math.max(a.bodyId, b.bodyId)}`,
        kind: 'contact_binary',
        primaryId: a.bodyId,
        secondaryId: b.bodyId,
        primaryBody: a,
        secondaryBody: b,
        title: `W UMa CONTACT BINARY (${tagA} + ${tagB})`,
        badge: '👑 CONTACT BINARY · W UMa',
        summary: `Both stars fill their Eggleton Roche lobes (R/R_L = ${fillA.toFixed(2)} & ${fillB.toFixed(2)}) at ${sepStr}, sharing a common convective plasma envelope.`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: rlA,
        rocheFillFactor: fillA,
        secondaryRocheFillFactor: fillB,
        massRatioQ: mB / Math.max(1e-4, mA),
        extraMetricLabel: 'FILL FACTORS',
        extraMetricValue: `${fillA.toFixed(2)} / ${fillB.toFixed(2)}`,
        accentHex: '#fb923c',
        autoSnap: true
      });
      continue;
    }

    // #1 ROCHE-LOBE OVERFLOW & ACCRETION DISK (X-Ray Binary / Microquasar / Cataclysmic Variable / Algol)
    // Order: donor overflows onto accretor (prefer compact remnant as accretor when present!)
    let donor: BodyRecord | null = null;
    let accretor: BodyRecord | null = null;
    let donorFill = 0;
    let donorRl = 0;
    let donorM = 0;
    let accM = 0;

    if (compA && !compB && fillB >= 0.85) {
      accretor = a; donor = b; donorFill = fillB; donorRl = rlB; donorM = mB; accM = mA;
    } else if (compB && !compA && fillA >= 0.96) {
      accretor = b; donor = a; donorFill = fillA; donorRl = rlA; donorM = mA; accM = mB;
    } else if (!compA && !compB && (fillA >= 0.98 || fillB >= 0.98)) {
      if (fillA >= fillB) {
        donor = a; accretor = b; donorFill = fillA; donorRl = rlA; donorM = mA; accM = mB;
      } else {
        donor = b; accretor = a; donorFill = fillB; donorRl = rlB; donorM = mB; accM = mA;
      }
    }

    if (donor && accretor) {
      const accIsBh = isBlackHoleBody(accretor);
      const accIsNs = isNeutronBody(accretor);
      const accIsWd = isWhiteDwarfBody(accretor);
      const q = donorM / Math.max(1e-4, accM);
      const accTag = shortBodyTag(accretor);
      const donTag = shortBodyTag(donor);

      const title = accIsBh
        ? `BLACK HOLE MICROQUASAR (${accTag} ← ${donTag})`
        : accIsNs
          ? `NEUTRON X-RAY BINARY (${accTag} ← ${donTag})`
          : accIsWd
            ? `CATACLYSMIC VARIABLE (${accTag} ← ${donTag})`
            : `SEMI-DETACHED MASS TRANSFER (${accTag} ← ${donTag})`;
      const badge = accIsBh
        ? '👑 MICROQUASAR · RLOF'
        : accIsNs
          ? '👑 X-RAY BINARY · RLOF'
          : accIsWd
            ? '👑 CATACLYSMIC VARIABLE'
            : '👑 ROCHE MASS TRANSFER';

      results.push({
        id: `rlof:${accretor.bodyId}:${donor.bodyId}`,
        kind: 'roche_overflow',
        primaryId: accretor.bodyId,
        secondaryId: donor.bodyId,
        primaryBody: accretor,
        secondaryBody: donor,
        title,
        badge,
        summary: `Donor ${donTag} overflows its Eggleton Roche lobe (R/R_L = ${donorFill.toFixed(2)}) at ${sepStr}, streaming plasma through L₁ into a hot Keplerian accretion disk around ${accTag}.`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: donorRl,
        rocheFillFactor: donorFill,
        secondaryRocheFillFactor: null,
        massRatioQ: q,
        extraMetricLabel: 'ROCHE R/R_L',
        extraMetricValue: `${donorFill.toFixed(2)}× (L₁)`,
        accentHex: accIsBh ? '#fbbf24' : accIsNs || accIsWd ? '#38bdf8' : '#fb923c',
        autoSnap: true,
        hasRelativisticJets: accIsBh || accIsNs
      });
      continue;
    }

    // #5 SPIDER PULSAR (Black Widow / Redback — Neutron star irradiating close low-mass companion)
    const nsFirst = isNeutronBody(a) && !compB;
    const nsSecond = isNeutronBody(b) && !compA;
    if ((nsFirst || nsSecond) && separationM <= 25 * LIGHT_SECOND_M) {
      const pulsar = nsFirst ? a : b;
      const comp = nsFirst ? b : a;
      const compM = getMassSolar(comp);
      if (compM <= 0.85) {
        const isBlackWidow = compM < 0.12;
        const pRot = Math.abs(pulsar.rotationPeriod ?? 1);
        const hz = pRot > 0 ? Math.round(1 / pRot) : 0;
        const pTag = shortBodyTag(pulsar);
        const cTag = shortBodyTag(comp);
        results.push({
          id: `spider:${pulsar.bodyId}:${comp.bodyId}`,
          kind: 'spider_pulsar',
          primaryId: pulsar.bodyId,
          secondaryId: comp.bodyId,
          primaryBody: pulsar,
          secondaryBody: comp,
          title: isBlackWidow
            ? `BLACK WIDOW PULSAR (${pTag} → ${cTag})`
            : `REDBACK SPIDER PULSAR (${pTag} → ${cTag})`,
          badge: isBlackWidow ? '👑 BLACK WIDOW PULSAR' : '👑 REDBACK PULSAR',
          summary: `Relativistic pulsar wind from ${pTag}${hz >= 10 ? ` (${hz} Hz)` : ''} superheats ${cTag}'s facing hemisphere at ${sepStr}, stripping a glowing cometary ablation tail.`,
          separationM,
          orbitalPeriodSec,
          rocheLobeRadiusM: nsFirst ? rlB : rlA,
          rocheFillFactor: nsFirst ? fillB : fillA,
          secondaryRocheFillFactor: null,
          massRatioQ: compM / Math.max(1e-4, getMassSolar(pulsar)),
          extraMetricLabel: 'PULSAR SPIN',
          extraMetricValue: hz >= 1 ? `${hz.toLocaleString()} Hz` : `${pRot.toFixed(2)} s`,
          accentHex: '#a855f7',
          autoSnap: true
        });
        continue;
      }
    }

    // #6 WIND-FED ACCRETION WAKE (High-Mass X-Ray Binary / Cygnus X-1 regime)
    const windPairA = compA && isGiantOrSupergiantWindDonor(b) && separationM <= 0.65 * AU_METERS;
    const windPairB = compB && isGiantOrSupergiantWindDonor(a) && separationM <= 0.65 * AU_METERS;
    if (windPairA || windPairB) {
      const acc = windPairA ? a : b;
      const don = windPairA ? b : a;
      const accTag = shortBodyTag(acc);
      const donTag = shortBodyTag(don);
      const donFill = windPairA ? fillB : fillA;
      results.push({
        id: `wind_acc:${acc.bodyId}:${don.bodyId}`,
        kind: 'wind_fed_accretion',
        primaryId: acc.bodyId,
        secondaryId: don.bodyId,
        primaryBody: acc,
        secondaryBody: don,
        title: `WIND-FED X-RAY BINARY (${accTag} ← ${donTag})`,
        badge: '👑 WIND-FED HMXB',
        summary: `Compact remnant ${accTag} gravitationally focuses dense stellar wind from ${donTag} at ${sepStr} (Bondi-Hoyle wake & compact accretion ring).`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: windPairA ? rlB : rlA,
        rocheFillFactor: donFill,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(don) / Math.max(1e-4, getMassSolar(acc)),
        extraMetricLabel: 'ACCRETION MODE',
        extraMetricValue: 'BONDI-HOYLE WIND',
        accentHex: '#38bdf8',
        autoSnap: true
      });
      continue;
    }

    // #4 COLLIDING-WIND BOW SHOCK & WOLF-RAYET PINWHEEL (Close Massive O / B / Wolf-Rayet Pairs)
    if (isMassiveWindStar(a) && isMassiveWindStar(b) && separationM <= 5.0 * AU_METERS) {
      const wA = estimateWindMomentumProxy(a);
      const wB = estimateWindMomentumProxy(b);
      const stronger = wA.momentum >= wB.momentum ? a : b;
      const weaker = stronger === a ? b : a;
      const eta = Math.min(wA.momentum, wB.momentum) / Math.max(0.01, Math.max(wA.momentum, wB.momentum));
      const isPinwheel = isWolfRayetBody(a) || isWolfRayetBody(b);
      const sTag = shortBodyTag(stronger);
      const wTag = shortBodyTag(weaker);

      results.push({
        id: `cwb:${stronger.bodyId}:${weaker.bodyId}`,
        kind: 'colliding_wind',
        primaryId: stronger.bodyId,
        secondaryId: weaker.bodyId,
        primaryBody: stronger,
        secondaryBody: weaker,
        title: isPinwheel
          ? `WOLF-RAYET PINWHEEL BINARY (${sTag} + ${wTag})`
          : `COLLIDING-WIND BINARY (${sTag} + ${wTag})`,
        badge: isPinwheel ? '👑 WR PINWHEEL SHOCK' : '👑 COLLIDING-WIND SHOCK',
        summary: `Supersonic winds (~${Math.max(wA.vInfKms, wB.vInfKms).toLocaleString()} km/s) slam head-on at ${sepStr} (η = ${eta.toFixed(2)}), sculpting a glowing parabolic bow shock${isPinwheel ? ' and spiral carbon-dust pinwheel' : ''}.`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: null,
        rocheFillFactor: Math.max(fillA, fillB),
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(weaker) / Math.max(1e-4, getMassSolar(stronger)),
        extraMetricLabel: 'WIND RATIO η',
        extraMetricValue: `${eta.toFixed(2)} · ${Math.max(wA.vInfKms, wB.vInfKms)} km/s`,
        accentHex: isPinwheel ? '#f59e0b' : '#22d3ee',
        autoSnap: true,
        isPinwheel
      });
      continue;
    }

    // #2 ELLIPSOIDAL TIDAL DISTORTION & GRAVITY DARKENING (0.48 <= R/R_L < 0.85..0.92)
    const maxFill = Math.max(compA ? 0 : fillA, compB ? 0 : fillB);
    if (maxFill >= 0.48) {
      const stretchedIsA = !compA && (compB || fillA >= fillB);
      const stretched = stretchedIsA ? a : b;
      const puller = stretchedIsA ? b : a;
      const fill = stretchedIsA ? fillA : fillB;
      const rl = stretchedIsA ? rlA : rlB;
      const stTag = shortBodyTag(stretched);
      const plTag = shortBodyTag(puller);

      results.push({
        id: `tidal:${puller.bodyId}:${stretched.bodyId}`,
        kind: 'tidal_teardrop',
        primaryId: puller.bodyId,
        secondaryId: stretched.bodyId,
        primaryBody: puller,
        secondaryBody: stretched,
        title: `TIDAL ELLIPSOIDAL BINARY (${plTag} ↔ ${stTag})`,
        badge: 'TIDAL TEARDROP',
        summary: `Intense tidal gravity from ${plTag} at ${sepStr} stretches ${stTag} into a prolate teardrop (R/R_L = ${fill.toFixed(2)}) with von Zeipel gravity darkening at the nose.`,
        separationM,
        orbitalPeriodSec,
        rocheLobeRadiusM: rl,
        rocheFillFactor: fill,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(stretched) / Math.max(1e-4, getMassSolar(puller)),
        extraMetricLabel: 'TIDAL FILL R/R_L',
        extraMetricValue: `${Math.round(fill * 100)}% ROCHE`,
        accentHex: '#38bdf8',
        autoSnap: fill >= 0.72
      });
    }
  }

  // =========================================================================
  // PART B: PLANET / MOON EXTREME INTERACTIONS (#5B Spider, #7 Hot Jupiter,
  //         #9 Roche-Limit Disintegration, #10 Io Plasma Torus, #12 Periastron)
  // =========================================================================
  for (const p of bodies) {
    if (p.category !== 'Planet') continue;
    if (p.parentBodyId === null || p.parentBodyId === undefined) continue;
    const parent = byId.get(p.parentBodyId);
    if (!parent || (parent.category !== 'Star' && parent.category !== 'Planet')) continue;
    if (!p.semiMajorAxis || p.semiMajorAxis <= 0) continue;

    const smaM = p.semiMajorAxis;
    const smaAu = smaM / AU_METERS;
    const tempK = p.surfaceTemperature ?? 0;
    const pTag = shortBodyTag(p);
    const hTag = shortBodyTag(parent);
    const parentR = getPhysicalRadiusM(parent);
    const ecc = Math.max(0, Math.min(0.99, p.eccentricity ?? 0));
    const periM = smaM * (1 - ecc);

    // #9 ROCHE-LIMIT DISINTEGRATING EXOPLANET / MOON (WD 1145+017 / KIC 12557548 / Tight Moonlets)
    // Strictly inside fluid Roche limit (d/d_R <= 1.00), or <= 1.05 for molten/sublimating worlds (T >= 1500 K)
    const rhoParent = getBodyDensityKgM3(parent);
    const rhoBody = getBodyDensityKgM3(p);
    const rocheLimitM = 2.44 * parentR * Math.cbrt(Math.max(0.05, rhoParent / Math.max(100, rhoBody)));
    const rocheCutoffMult = tempK >= 1500 ? 1.05 : 1.0;
    if (periM > 0 && periM <= rocheLimitM * rocheCutoffMult && !isBlackHoleBody(parent) && !isNeutronBody(parent)) {
      const ratio = periM / Math.max(1, rocheLimitM);
      const isMoon = parent.category === 'Planet';
      results.push({
        id: `roche_shred:${parent.bodyId}:${p.bodyId}`,
        kind: 'roche_disintegration',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: isMoon
          ? `ROCHE-SHREDDING MOON (${pTag} → ${hTag})`
          : `DISINTEGRATING EXOPLANET (${pTag})`,
        badge: isMoon ? '👑 ROCHE-SHRED MOON' : '👑 DISINTEGRATING WORLD',
        summary: `Orbiting at ${ratio.toFixed(2)}× its fluid Roche limit (${formatSepShort(periM)}), ${pTag} is tidally stripped by ${hTag} into twin leading & trailing debris streams.`,
        separationM: periM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: rocheLimitM,
        rocheFillFactor: 1 / Math.max(0.1, ratio),
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'ROCHE RATIO',
        extraMetricValue: `${ratio.toFixed(2)}× d_R`,
        accentHex: '#f97316',
        autoSnap: ratio <= 1.02
      });
    }

    // #10 VOLCANIC MOON PLASMA TORUS & ALFVEN FLUX TUBE (Jupiter-Io / Saturn-Enceladus Physics!)
    // Restrict to truly vigorous magma worlds (Io-class) or ultra-close major cryo-geyser moons (Enceladus-class),
    // keeping at most the single strongest volcanic moon per gas giant so rings stay clean!
    const parentIsGiant =
      parent.category === 'Planet' &&
      ((parent.subType ?? '').toLowerCase().includes('gas giant') ||
        (parent.subType ?? '').toLowerCase().includes('water giant'));
    const volcLow = (p.volcanism ?? '').trim().toLowerCase();
    const hasActiveVolc =
      volcLow.length > 0 &&
      !volcLow.includes('no volcanism') &&
      volcLow !== 'none';
    const isMagmaVolc =
      hasActiveVolc &&
      (volcLow.includes('magma') ||
        volcLow.includes('silicate') ||
        volcLow.includes('metallic') ||
        volcLow.includes('iron') ||
        volcLow.includes('lava'));
    const isMajorGeyser = hasActiveVolc && volcLow.includes('major');
    const rFactor = smaM / Math.max(1, parentR);
    const qualifiesTorus =
      parentIsGiant &&
      ((isMagmaVolc && rFactor <= 7.0) ||
        (isMajorGeyser && rFactor <= 5.5));
    if (qualifiesTorus) {
      const existingIdx = results.findIndex(
        x => x.kind === 'io_plasma_torus' && x.primaryId === parent.bodyId
      );
      const isCryo = !isMagmaVolc;
      const candidate: AstrophysicalInteraction = {
        id: `io_torus:${parent.bodyId}:${p.bodyId}`,
        kind: 'io_plasma_torus',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `${isCryo ? 'CRYOVOLCANIC' : 'VOLCANIC'} PLASMA TORUS (${pTag} → ${hTag})`,
        badge: isCryo ? '⚡ CRYO PLASMA TORUS' : '⚡ IO PLASMA TORUS',
        summary: `Active ${isCryo ? 'cryo-geysers' : 'silicate/sulfur volcanism'} on ${pTag} (${rFactor.toFixed(1)} R_p from ${hTag}) feed a faint UV-ionized ${isCryo ? 'OH/O⁺' : 'S⁺/O⁺'} plasma torus and Alfvén auroral flux tube into ${hTag}'s poles.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'ORBIT SHELL',
        extraMetricValue: `${rFactor.toFixed(1)} R_planet`,
        accentHex: isCryo ? '#38bdf8' : '#facc15',
        autoSnap: false,
        shaderParam: isCryo ? 1.0 : 0.0
      };
      if (existingIdx === -1) {
        results.push(candidate);
      } else {
        // Keep the tighter / stronger volcanic moon (magma beats cryo, otherwise smaller R_p)
        const prev = results[existingIdx];
        const prevIsCryo = (prev.shaderParam ?? 0) > 0.5;
        if ((!isCryo && prevIsCryo) || (isCryo === prevIsCryo && smaM < prev.separationM)) {
          results[existingIdx] = candidate;
        }
      }
    }

    // #12 EXTREME-ECCENTRICITY PERIASTRON HEARTBEAT / TIDAL HEATING FLARE (KOI-54 / Thompson et al. 2012)
    // Quadrupole tidal force scales as (R / r_p)^3: requires genuinely close periastron r_p <= 10 × (R1 + R2)
    const pRadiusM = getPhysicalRadiusM(p);
    const isGiantP = (p.subType ?? '').toLowerCase().includes('giant');
    const canRaiseTides = parent.category === 'Planet' || isGiantP || (p.mass ?? 0) >= 30;
    if (ecc >= 0.40 && canRaiseTides && periM > 0 && periM <= (parentR + pRadiusM) * 10.0) {
      results.push({
        id: `heartbeat:${parent.bodyId}:${p.bodyId}`,
        kind: 'periastron_heartbeat',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `PERIASTRON TIDAL FLARE (${pTag})`,
        badge: `💓 ECCENTRIC e=${ecc.toFixed(2)}`,
        summary: `Extreme eccentricity (e = ${ecc.toFixed(3)}) plunges ${pTag} to ${formatSepShort(periM)} at periastron, triggering intense tidal flexing and thermal shock surges.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'PERIASTRON',
        extraMetricValue: `${formatSepShort(periM)} (e=${ecc.toFixed(2)})`,
        accentHex: '#fb7185',
        autoSnap: true,
        shaderParam: ecc
      });
    }

    if (parent.category !== 'Star') continue;
    const host = parent;

    // #5B Black Widow Pulsar evaporating an ultra-close companion planet
    if (isNeutronBody(host) && smaM <= 20 * LIGHT_SECOND_M) {
      const pRot = Math.abs(host.rotationPeriod ?? 1);
      const hz = pRot > 0 ? Math.round(1 / pRot) : 0;
      results.push({
        id: `spider_p:${host.bodyId}:${p.bodyId}`,
        kind: 'spider_pulsar',
        primaryId: host.bodyId,
        secondaryId: p.bodyId,
        primaryBody: host,
        secondaryBody: p,
        title: `PULSAR-ABLATED PLANET (${hTag} → ${pTag})`,
        badge: '👑 BLACK WIDOW PLANET',
        summary: `Pulsar wind & gamma-ray beam from ${hTag} strip a luminous ionized cometary plume from ${pTag} at ${formatSepShort(smaM)}.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'PULSAR SPIN',
        extraMetricValue: hz >= 1 ? `${hz.toLocaleString()} Hz` : `${pRot.toFixed(2)} s`,
        accentHex: '#a855f7',
        autoSnap: true
      });
      continue;
    }

    // #7 Hot-Jupiter, Warm Bleeding Neptune & Ultra-Short-Period Atmospheric Photoevaporation
    // Calibrated against NASA HST/JWST escape benchmarks: WASP-12 b, KELT-9 b, HD 209458 b, HD 189733 b, GJ 436 b, GJ 3470 b
    const isGiant = (p.subType ?? '').toLowerCase().includes('giant');
    const massE = p.mass ?? 0;
    const radM = p.radius ?? 0;
    const hasAtmo = isGiant || (p.surfacePressure ?? 0) > 100 || tempK >= 1650;
    const isWarmNeptuneSize = hasAtmo && massE >= 4 && massE <= 45 && radM >= 2.2 * 6_371_000;
    // Hydrogen Jeans escape parameter λ_H = G * M_p * m_H / (k_B * T_eq * R_p) (lower = faster hydrodynamic blowoff)
    const lambdaH =
      massE > 0 && radM > 0 && tempK > 50
        ? (6.6743e-11 * (massE * EARTH_MASS_KG) * 1.6735e-27) / (1.380649e-23 * tempK * radM)
        : 999;
    const isWarmBleedingNeptune =
      isWarmNeptuneSize && smaAu <= 0.05 && tempK >= 550 && lambdaH <= 68;
    const isActiveXuvHotJupiter =
      isGiant && smaAu <= 0.04 && tempK >= 1150;
    const isClassicUltraHot =
      hasAtmo && ((smaAu <= 0.055 && tempK >= 1350) || (smaAu <= 0.025 && tempK >= 1000));

    if (!isBlackHoleBody(host) && (isClassicUltraHot || isActiveXuvHotJupiter || isWarmBleedingNeptune)) {
      const lum = estimateStarLuminositySolar(host);
      const insol = smaAu > 0 ? lum / (smaAu * smaAu) : 0;
      const isExtreme = tempK >= 1800 || smaAu <= 0.022 || (isWarmBleedingNeptune && lambdaH <= 48);
      const badgeText = isWarmBleedingNeptune && !isClassicUltraHot
        ? '☄ BLEEDING WARM NEPTUNE'
        : isGiant
          ? '🔥 EVAPORATING HOT JUPITER'
          : '🔥 PHOTOEVAPORATING WORLD';
      const titleText = isWarmBleedingNeptune && !isClassicUltraHot
        ? `BLEEDING WARM NEPTUNE (${pTag})`
        : isGiant
          ? `EVAPORATING HOT JUPITER (${pTag})`
          : `PHOTOEVAPORATING LAVA WORLD (${pTag})`;
      const metricLbl = isWarmBleedingNeptune && !isClassicUltraHot ? 'JEANS λ_H' : 'STELLAR FLUX';
      const metricVal =
        isWarmBleedingNeptune && !isClassicUltraHot
          ? `λ=${lambdaH.toFixed(1)} · ${Math.round(tempK)} K`
          : `${insol >= 10 ? Math.round(insol).toLocaleString() : insol.toFixed(1)} S⊕`;

      results.push({
        id: `escape:${host.bodyId}:${p.bodyId}`,
        kind: 'atmospheric_escape',
        primaryId: host.bodyId,
        secondaryId: p.bodyId,
        primaryBody: host,
        secondaryBody: p,
        title: titleText,
        badge: badgeText,
        summary: isWarmBleedingNeptune && !isClassicUltraHot
          ? `Low gravitational escape threshold (λ_H=${lambdaH.toFixed(1)}) under intense close-in XUV flux at ${smaAu.toFixed(3)} AU drives a giant comet-like hydrogen exosphere (GJ 436 b / Owen & Wu 2017 regime).`
          : `Extreme stellar flux (${insol >= 10 ? Math.round(insol).toLocaleString() : insol.toFixed(1)} S⊕, ${Math.round(tempK).toLocaleString()} K) at ${smaAu.toFixed(3)} AU boils off a cometary ${isGiant ? 'hydrogen/helium' : 'silicate-sodium'} tail.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: metricLbl,
        extraMetricValue: metricVal,
        accentHex: isWarmBleedingNeptune && !isClassicUltraHot ? '#38bdf8' : isGiant ? '#fb923c' : '#f43f5e',
        autoSnap: isExtreme && (isGiant || isWarmBleedingNeptune)
      });
    }
  }

  // =========================================================================
  // PART C: SINGLE-STAR EXTREME & RELATIVISTIC REGIMES
  //         (#11 Be / Herbig Ae/Be Decretion Disk, #13 Magnetar, #14 Kerr Ergosphere)
  // =========================================================================
  for (const s of bodies) {
    if (s.category !== 'Star') continue;
    const sTag = shortBodyTag(s);
    const subUp = (s.subType ?? '').trim().toUpperCase();

    // #11 FAST-SPINNING Be / HERBIG Ae/Be CENTRIFUGAL DECRETION DISK
    // Classical Be stars (Rivinius et al. 2013): main-sequence / subgiant O/B/A stars spinning near breakup (f >= 0.14),
    // excluding colossal evolved supergiants/hypergiants (R >= 20 R_sun or luminosity class I/II).
    const isHerbig = subUp === 'AEBE' || subUp.includes('HERBIG');
    const lumUpBe = (s.luminosity ?? '').trim().toUpperCase();
    const rSolBe = getPhysicalRadiusM(s) / SOLAR_RADIUS_M;
    const isEvolvedSupergiantBe =
      rSolBe >= 20 ||
      subUp.includes('SUPERGIANT') ||
      (lumUpBe.startsWith('I') && !lumUpBe.startsWith('IV') && !lumUpBe.startsWith('III'));
    const isHotFast =
      !isEvolvedSupergiantBe &&
      (subUp === 'O' || subUp === 'B' || subUp.startsWith('B_') || subUp === 'A') &&
      computeHydrostaticOblateness(s) >= 0.14;
    if (isHerbig || isHotFast) {
      const f = computeHydrostaticOblateness(s);
      results.push({
        id: `decretion:${s.bodyId}`,
        kind: 'be_decretion_disk',
        primaryId: s.bodyId,
        secondaryId: s.bodyId,
        primaryBody: s,
        secondaryBody: s,
        title: isHerbig
          ? `HERBIG Ae/Be PROTO-DISK (${sTag})`
          : `Be-STAR DECRETION DISK (${sTag})`,
        badge: isHerbig ? '👑 HERBIG PROTO-DISK' : '✨ Be DECRETION DISK',
        summary: isHerbig
          ? `Young pre-main-sequence Herbig Ae/Be star ${sTag} is encircled by a luminous ionized gas and warm dusty circumstellar proto-planetary disk.`
          : `Rapid near-breakup rotation (oblateness f = ${f.toFixed(2)}) flings equatorial H-α plasma off ${sTag} into a glowing centrifugal decretion disk.`,
        separationM: getPhysicalRadiusM(s) * 4.5,
        orbitalPeriodSec: s.rotationPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: isHerbig ? 'DISK REGIME' : 'OBLATENESS f',
        extraMetricValue: isHerbig ? 'PROTO-STELLAR' : `f = ${f.toFixed(3)}`,
        accentHex: isHerbig ? '#fbbf24' : '#38bdf8',
        autoSnap: isHerbig,
        isSingleBody: true,
        shaderParam: isHerbig ? 1.0 : 0.0
      });
    }

    // #13 MAGNETAR TWISTED MAGNETOSPHERE (McGill Catalog / Kaspi & Beloborodov 2017 regime:
    //     young magnetically-braked remnant <= 20 MY with P >= 1.5s, slow + crust-heated P >= 3.5s & T >= 4.0M K, or extreme SGR/AXP P >= 6.0s)
    // #26 PULSAR WIND NEBULA (Chandra Crab/Vela-class equatorial termination shock torus on Millisecond / Young Pulsars!)
    if (isNeutronBody(s)) {
      const ageMy = s.ageMY ?? 9999;
      const absRot = Math.abs(s.rotationPeriod ?? 0);
      const tempK = s.surfaceTemperature ?? 0;
      if ((absRot > 0 && absRot < 0.08) || (ageMy > 0 && ageMy < 250)) {
        const spinHz = absRot > 0 ? 1 / absRot : 20;
        const spinLabel = spinHz >= 10 ? `${spinHz.toFixed(0)} Hz` : `${(absRot * 1000).toFixed(1)} ms`;
        const pwnIntensity = Math.min(1.0, Math.max(0.25, Math.log10(Math.max(10, spinHz)) / 3.0));
        results.push({
          id: `pwn:${s.bodyId}`,
          kind: 'pulsar_wind_nebula',
          primaryId: s.bodyId,
          secondaryId: s.bodyId,
          primaryBody: s,
          secondaryBody: s,
          title: `PULSAR WIND NEBULA (${sTag})`,
          badge: '👑 PULSAR WIND NEBULA',
          summary: `Extreme ${spinLabel} pulsar ${sTag} drives a relativistic e± wind into a glowing equatorial termination-shock torus & synchrotron wisps (Chandra Crab/Vela regime).`,
          separationM: getPhysicalRadiusM(s) * 28,
          orbitalPeriodSec: s.rotationPeriod ?? null,
          rocheLobeRadiusM: null,
          rocheFillFactor: null,
          secondaryRocheFillFactor: null,
          massRatioQ: null,
          extraMetricLabel: 'SPIN RATE',
          extraMetricValue: spinLabel,
          accentHex: '#38bdf8',
          autoSnap: true,
          isSingleBody: true,
          intensity: pwnIntensity
        });
      }
      const isYoungBrakedMagnetar = ageMy > 0 && ageMy <= 20 && absRot >= 1.5;
      const isHotSlowMagnetar = absRot >= 3.5 && tempK >= 4_000_000;
      const isUltraSlowSgr = absRot >= 6.0;
      if (isYoungBrakedMagnetar || isHotSlowMagnetar || isUltraSlowSgr) {
        const bField =
          isYoungBrakedMagnetar || isUltraSlowSgr
            ? '~10¹⁵ G'
            : absRot >= 4.5
              ? '~5×10¹⁴ G'
              : '~2×10¹⁴ G';
        const magIntensity = isYoungBrakedMagnetar
          ? 1.0
          : Math.min(1.0, Math.max(0.55, 0.55 + ((absRot - 3.5) / 5.0) * 0.35 + (tempK >= 6_000_000 ? 0.1 : 0)));
        const tempLabel = tempK >= 1_000_000 ? `${(tempK / 1_000_000).toFixed(2)}M K` : `${Math.round(tempK).toLocaleString()} K`;
        const diagNote = isYoungBrakedMagnetar
          ? `${ageMy.toFixed(0)} MY remnant · ${absRot.toFixed(2)}s spin`
          : `${absRot.toFixed(2)}s magnetically-braked spin · ${tempLabel} ohmic-heated crust`;
        results.push({
          id: `magnetar:${s.bodyId}`,
          kind: 'magnetar_field',
          primaryId: s.bodyId,
          secondaryId: s.bodyId,
          primaryBody: s,
          secondaryBody: s,
          title: `MAGNETAR MAGNETOSPHERE (${sTag})`,
          badge: `👑 MAGNETAR · ${bField}`,
          summary: `Ultra-magnetized neutron star ${sTag} (${bField}; ${diagNote}) twists its dipole magnetic loops into a stressed magnetosphere prone to giant crust-quake X-ray flares.`,
          separationM: getPhysicalRadiusM(s) * 12,
          orbitalPeriodSec: s.rotationPeriod ?? null,
          rocheLobeRadiusM: null,
          rocheFillFactor: null,
          secondaryRocheFillFactor: null,
          massRatioQ: null,
          extraMetricLabel: 'MAGNETIC B',
          extraMetricValue: bField,
          accentHex: '#e879f9',
          autoSnap: true,
          isSingleBody: true,
          intensity: magIntensity
        });
      }
    }

    // #14 KERR ERGOSPHERE & #29 SCHWARZSCHILD/KERR EINSTEIN-RING GRAVITATIONAL LENSING
    if (isBlackHoleBody(s)) {
      const kerr = computeKerrBlackHoleParams(s);
      const massSol = getMassSolar(s);
      const rSchKm = (2.953 * massSol).toFixed(1);
      results.push({
        id: `einstein:${s.bodyId}`,
        kind: 'einstein_lensing',
        primaryId: s.bodyId,
        secondaryId: s.bodyId,
        primaryBody: s,
        secondaryBody: s,
        title: `EINSTEIN LENSING RING (${sTag})`,
        badge: '🕳️ EINSTEIN LENSING',
        summary: `Spacetime curvature around ${massSol.toFixed(2)} M☉ black hole ${sTag} (R_s = ${rSchKm} km) bends background starlight into a concentric Einstein ring & sheared ghost arcs.`,
        separationM: getPhysicalRadiusM(s) * 6.0,
        orbitalPeriodSec: s.rotationPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'SCHWARZSCHILD R_s',
        extraMetricValue: `${rSchKm} km`,
        accentHex: '#fbbf24',
        autoSnap: false,
        isSingleBody: true,
        shaderParam: kerr.kerrSpin
      });

      if (kerr.kerrSpin >= 0.85) {
        results.push({
          id: `ergo:${s.bodyId}`,
          kind: 'kerr_ergosphere',
          primaryId: s.bodyId,
          secondaryId: s.bodyId,
          primaryBody: s,
          secondaryBody: s,
          title: `KERR ERGOSPHERE (${sTag} · a*=${kerr.kerrSpin.toFixed(2)})`,
          badge: `🌀 KERR ERGOSPHERE a*=${kerr.kerrSpin.toFixed(2)}`,
          summary: `Extreme Kerr spin (a* = ${kerr.kerrSpin.toFixed(2)}) drags spacetime superluminally inside ${sTag}'s oblate ergosphere — powering Penrose & Blandford-Znajek energy extraction.`,
          separationM: getPhysicalRadiusM(s) * 2.2,
          orbitalPeriodSec: s.rotationPeriod ?? null,
          rocheLobeRadiusM: null,
          rocheFillFactor: null,
          secondaryRocheFillFactor: null,
          massRatioQ: null,
          extraMetricLabel: 'KERR SPIN a*',
          extraMetricValue: `${kerr.kerrSpin.toFixed(2)} c`,
          accentHex: '#818cf8',
          autoSnap: false,
          isTheoretical: true,
          isSingleBody: true,
          shaderParam: kerr.kerrSpin
        });
      }
    }
  }

  // Also check Stellar Periastron Heartbeat binaries (KOI-54 regime: e >= 0.40 & r_p <= 10 × (R1 + R2))
  for (const pair of starPairs) {
    const eccA = Math.max(0, Math.min(0.99, pair.a.eccentricity ?? 0));
    const eccB = Math.max(0, Math.min(0.99, pair.b.eccentricity ?? 0));
    const maxEcc = Math.max(eccA, eccB);
    const periM = pair.separationM * (1 - maxEcc);
    const rSumM = getPhysicalRadiusM(pair.a) + getPhysicalRadiusM(pair.b);
    if (maxEcc >= 0.40 && periM > 0 && periM <= rSumM * 10.0) {
      const tagA = shortBodyTag(pair.a);
      const tagB = shortBodyTag(pair.b);
      results.push({
        id: `heartbeat_star:${Math.min(pair.a.bodyId, pair.b.bodyId)}:${Math.max(pair.a.bodyId, pair.b.bodyId)}`,
        kind: 'periastron_heartbeat',
        primaryId: pair.a.bodyId,
        secondaryId: pair.b.bodyId,
        primaryBody: pair.a,
        secondaryBody: pair.b,
        title: `HEARTBEAT STAR BINARY (${tagA} + ${tagB})`,
        badge: `💓 HEARTBEAT e=${maxEcc.toFixed(2)}`,
        summary: `High-eccentricity binary (e = ${maxEcc.toFixed(3)}) plunges to ${formatSepShort(periM)} at periastron, exciting tidal oscillation flares on closest approach.`,
        separationM: pair.separationM,
        orbitalPeriodSec: pair.orbitalPeriodSec,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(pair.b) / Math.max(1e-4, getMassSolar(pair.a)),
        extraMetricLabel: 'PERIASTRON',
        extraMetricValue: `${formatSepShort(periM)} (e=${maxEcc.toFixed(2)})`,
        accentHex: '#fb7185',
        autoSnap: true,
        shaderParam: maxEcc
      });
    }
  }

  // =========================================================================
  // PART D: PHASE 4 IRL-OBSERVED ASTROPHYSICS (JWST / HUBBLE / ALMA / CASSINI)
  //         (#16 WR/LBV Bipolar Nebula, #17 AGB Dust Shell, #18 Circumbinary Disk,
  //          #19 Common-Envelope Spiral, #20 Planetary Bow Shock, #21 Hot-Jupiter Shift,
  //          #22 Eyeball Ocean World, #23 Cryo-Plume Moon, #24 Trojan L4/L5 Clouds)
  // =========================================================================

  // #16 WOLF-RAYET / LUMINOUS BLUE VARIABLE (LBV) BIPOLAR NEBULA
  // #17 AGB / CARBON STAR & RED SUPERGIANT CIRCUMSTELLAR DUST SHELL
  for (const s of bodies) {
    if (s.category !== 'Star') continue;
    const sTag = shortBodyTag(s);
    const subRaw = (s.subType ?? '').trim();
    const subUp = subRaw.toUpperCase();
    const subLow = subRaw.toLowerCase();
    const massSol = s.mass ?? 0;
    const rSol = getPhysicalRadiusM(s) / SOLAR_RADIUS_M;
    const tempK = s.surfaceTemperature ?? 5778;

    const isWr = /^W([NCO]|NC)?$/i.test(subRaw) || subLow.includes('wolf');
    const isLbvHyper = (subUp === 'O' || subUp === 'B' || subUp.startsWith('B_')) && massSol >= 40;
    if (isWr || isLbvHyper) {
      results.push({
        id: `wr_nebula:${s.bodyId}`,
        kind: 'wr_lbv_nebula',
        primaryId: s.bodyId,
        secondaryId: s.bodyId,
        primaryBody: s,
        secondaryBody: s,
        title: isWr
          ? `WOLF-RAYET EJECTA NEBULA (${sTag})`
          : `LBV BIPOLAR NEBULA (${sTag})`,
        badge: isWr ? '👑 WR BIPOLAR NEBULA' : '👑 LBV HYPERGIANT NEBULA',
        summary: isWr
          ? `Evolved Wolf-Rayet star ${sTag} (${massSol.toFixed(1)} M☉) blasts 150,000+ km/h ionized gas & carbon dust into a glowing 3D bipolar nebula (WR 124 / M1-67 regime).`
          : `Hypermassive Eddington-limit star ${sTag} (${massSol.toFixed(1)} M☉, ${rSol.toFixed(0)} R☉) erupts into a double-lobed Homunculus-class bipolar nebula.`,
        separationM: getPhysicalRadiusM(s) * 8.0,
        orbitalPeriodSec: s.rotationPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: isWr ? 'EJECTA CLASS' : 'EDDINGTON MASS',
        extraMetricValue: isWr ? `${subUp} · ${massSol.toFixed(1)} M☉` : `${massSol.toFixed(1)} M☉`,
        accentHex: '#2dd4bf',
        autoSnap: true,
        isSingleBody: true,
        shaderParam: isWr ? 1.0 : 0.0
      });
    }

    const isCarbonAgb = /^(C|CN|CJ|CH|CHD|CS|MS|S)$/i.test(subRaw) || subLow.includes('carbon');
    const isRedSupergiantDust =
      subLow.includes('supergiant') || (rSol >= 80 && tempK > 0 && tempK <= 4200);
    if (isCarbonAgb || isRedSupergiantDust) {
      results.push({
        id: `agb_dust:${s.bodyId}`,
        kind: 'agb_dust_shell',
        primaryId: s.bodyId,
        secondaryId: s.bodyId,
        primaryBody: s,
        secondaryBody: s,
        title: isCarbonAgb
          ? `AGB CARBON DUST SHELL (${sTag})`
          : `SUPERGIANT DUST PLUME (${sTag})`,
        badge: isCarbonAgb ? '👑 AGB CARBON SHELL' : '✨ SUPERGIANT DUST SHELL',
        summary: isCarbonAgb
          ? `Asymptotic Giant Branch carbon star ${sTag} (${rSol.toFixed(0)} R☉, ${Math.round(tempK).toLocaleString()} K) sheds concentric carbon-soot dust shells (CW Leonis / IRC+10216 regime).`
          : `Cool red supergiant ${sTag} (${rSol.toFixed(0)} R☉, ${Math.round(tempK).toLocaleString()} K) expels massive asymmetric silicate dust plumes (Betelgeuse / VY CMa regime).`,
        separationM: getPhysicalRadiusM(s) * 6.0,
        orbitalPeriodSec: s.rotationPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'ENVELOPE RAD',
        extraMetricValue: `${rSol.toFixed(0)} R☉`,
        accentHex: '#f59e0b',
        autoSnap: isCarbonAgb,
        isSingleBody: true,
        shaderParam: isCarbonAgb ? 1.0 : 0.0
      });
    }
  }

  // #18 CIRCUMBINARY ("TATOOINE") DISK & #19 COMMON-ENVELOPE SPIRAL ENGULFMENT
  for (const pair of starPairs) {
    const tagA = shortBodyTag(pair.a);
    const tagB = shortBodyTag(pair.b);
    const subA = (pair.a.subType ?? '').toLowerCase();
    const subB = (pair.b.subType ?? '').toLowerCase();
    const minAge = Math.min(pair.a.ageMY ?? 9999, pair.b.ageMY ?? 9999);
    // Primordial circumbinary gas disks dissipate within ~3-15 MY (extreme M/TTS cases <= 20 MY; Mamajek 2009)
    const isYoungPair =
      (minAge > 0 && minAge <= 20) ||
      subA === 'aebe' ||
      subB === 'aebe';
    if (isYoungPair && pair.separationM > 0 && pair.separationM <= 0.5 * AU_METERS) {
      const sepAu = pair.separationM / AU_METERS;
      results.push({
        id: `circumbin:${Math.min(pair.a.bodyId, pair.b.bodyId)}:${Math.max(pair.a.bodyId, pair.b.bodyId)}`,
        kind: 'circumbinary_disk',
        primaryId: pair.a.bodyId,
        secondaryId: pair.b.bodyId,
        primaryBody: pair.a,
        secondaryBody: pair.b,
        title: `CIRCUMBINARY DISK (${tagA} + ${tagB})`,
        badge: '👑 CIRCUMBINARY DISK',
        summary: `Young tight binary ${tagA} + ${tagB} (age ~${Math.round(minAge)} MY, ${sepAu.toFixed(3)} AU) carves a tidal cavity inside a shared 3D flared circumbinary dust ring (GG Tau regime).`,
        separationM: pair.separationM,
        orbitalPeriodSec: pair.orbitalPeriodSec,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(pair.b) / Math.max(1e-4, getMassSolar(pair.a)),
        extraMetricLabel: 'CAVITY SPAN',
        extraMetricValue: `${(sepAu * 2.6).toFixed(3)} AU`,
        accentHex: '#fbbf24',
        autoSnap: true
      });
    }

    // #19 COMMON-ENVELOPE SPIRAL ENGULFMENT (Swollen Red Giant + plunging companion!)
    const rA = getPhysicalRadiusM(pair.a);
    const rB = getPhysicalRadiusM(pair.b);
    const giantIsA = rA >= rB;
    const giant = giantIsA ? pair.a : pair.b;
    const plunger = giantIsA ? pair.b : pair.a;
    const rGiant = Math.max(rA, rB);
    const giantRSol = rGiant / SOLAR_RADIUS_M;
    const giantTemp = giant.surfaceTemperature ?? 6000;
    const alreadyTzo = results.some(
      r =>
        r.kind === 'thorne_zytkow' &&
        ((r.primaryId === pair.a.bodyId && r.secondaryId === pair.b.bodyId) ||
          (r.primaryId === pair.b.bodyId && r.secondaryId === pair.a.bodyId))
    );
    if (!alreadyTzo && giantRSol >= 35 && giantTemp <= 4800 && pair.separationM <= rGiant * 4.5) {
      const gTag = shortBodyTag(giant);
      const pTag = shortBodyTag(plunger);
      results.push({
        id: `common_env:${giant.bodyId}:${plunger.bodyId}`,
        kind: 'common_envelope',
        primaryId: giant.bodyId,
        secondaryId: plunger.bodyId,
        primaryBody: giant,
        secondaryBody: plunger,
        title: `COMMON-ENVELOPE SPIRAL (${gTag} + ${pTag})`,
        badge: '👑 COMMON ENVELOPE',
        summary: `Companion ${pTag} skims inside ${gTag}'s swollen convective envelope (${(pair.separationM / rGiant).toFixed(2)}× R_giant), ejecting an equatorial spiral outflow shell.`,
        separationM: pair.separationM,
        orbitalPeriodSec: pair.orbitalPeriodSec,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: getMassSolar(plunger) / Math.max(1e-4, getMassSolar(giant)),
        extraMetricLabel: 'ORBIT / R_GIANT',
        extraMetricValue: `${(pair.separationM / rGiant).toFixed(2)}× R_g`,
        accentHex: '#fb7185',
        autoSnap: true
      });
    }
  }

  // #28 ACTIVE FLARE-STAR SUPERFLARES & CME ARCHES (Kepler/TESS young fast-rotating convective M/K/TTS/AeBe — max 1 fiercest per system!)
  // Exclude ultra-cool substellar TTS (< 2,000 K, brown-dwarf regime with largely neutral non-coronal atmospheres).
  let bestFlareStar: { star: BodyRecord; rotDays: number; ageMy: number } | null = null;
  for (const s of bodies) {
    if (s.category !== 'Star') continue;
    const stUp = (s.subType ?? '').trim().toUpperCase();
    const isFlareClass =
      stUp === 'TTS' ||
      stUp === 'AEBE' ||
      stUp.startsWith('M') ||
      stUp.startsWith('K');
    const tempK = s.surfaceTemperature ?? 0;
    const rotSec = Math.abs(s.rotationPeriod ?? 0);
    const rotDays = rotSec / 86400;
    const ageMy = s.ageMY ?? 9999;
    if (isFlareClass && tempK >= 2000 && rotSec > 0 && rotDays < 1.5 && ageMy > 0 && ageMy < 150) {
      if (!bestFlareStar || rotDays < bestFlareStar.rotDays) {
        bestFlareStar = { star: s, rotDays, ageMy };
      }
    }
  }
  if (bestFlareStar) {
    const { star: fs, rotDays, ageMy } = bestFlareStar;
    const sTag = shortBodyTag(fs);
    const rotStr = rotDays < 0.25 ? `${(rotDays * 24).toFixed(1)} hrs` : `${rotDays.toFixed(2)} d`;
    const spinFactor = Math.min(1, Math.max(0, (1.5 - rotDays) / 1.4));
    const ageFactor = Math.min(1, Math.max(0, (150 - ageMy) / 145));
    const flareIntensity = Math.min(1.0, Math.max(0.28, 0.30 + spinFactor * 0.45 + ageFactor * 0.25));
    results.push({
      id: `superflare:${fs.bodyId}`,
      kind: 'stellar_superflare',
      primaryId: fs.bodyId,
      secondaryId: fs.bodyId,
      primaryBody: fs,
      secondaryBody: fs,
      title: `STELLAR SUPERFLARE CME (${sTag})`,
      badge: '⚡ SUPERFLARE CME',
      summary: `Rapidly spinning young star ${sTag} (age ${Math.round(ageMy)} MY, P = ${rotStr}) twists its convective dynamo into erupting X-ray superflare coronal arches & CMEs.`,
      separationM: getPhysicalRadiusM(fs) * 3.0,
      orbitalPeriodSec: fs.rotationPeriod ?? null,
      rocheLobeRadiusM: null,
      rocheFillFactor: null,
      secondaryRocheFillFactor: null,
      massRatioQ: null,
      extraMetricLabel: 'DYNAMO SPIN',
      extraMetricValue: rotStr,
      accentHex: '#fb923c',
      autoSnap: true,
      isSingleBody: true,
      intensity: flareIntensity
    });
  }

  // #20 PLANETARY BOW SHOCK, #21 HOT-JUPITER EASTWARD SHIFT, #22 EYEBALL OCEAN WORLD,
  // #23 CRYO-PLUME MOON, #24 TROJAN L4/L5 CLOUDS, #25 POLAR AURORAE, #27 MAGNETIC SPI, #30 SHEPHERD RING RESONANCE
  let heaviestTrojanGiant: { planet: BodyRecord; star: BodyRecord; massE: number; smaM: number } | null = null;
  const cryoPlumeHosts = new Set<number>();
  const spiStarHosts = new Set<number>();
  const auroraCandidates: { score: number; planet: BodyRecord; star: BodyRecord; smaM: number; isGiant: boolean; rotHrs: number }[] = [];
  const shepherdHosts = new Set<number>();

  for (const p of bodies) {
    if (p.category !== 'Planet') continue;
    const parent = p.parentBodyId !== null && p.parentBodyId !== undefined ? byId.get(p.parentBodyId) : null;
    if (!parent) continue;
    const pTag = shortBodyTag(p);
    const hTag = shortBodyTag(parent);
    const subL = (p.subType ?? '').toLowerCase();
    const isGiant = subL.includes('gas giant') || subL.includes('water giant');
    const isOcean = subL.includes('earthlike') || subL.includes('water world');
    const tempK = p.surfaceTemperature ?? 0;
    const smaM = p.semiMajorAxis ?? 0;

    // #21 EASTWARD-SHIFTED HOT-JUPITER THERMAL HOTSPOT (JWST WASP-43b / HD 189733b!)
    if (isGiant && p.tidalLock && tempK >= 900 && parent.category === 'Star') {
      const shiftDeg = Math.round(24 + Math.min(22, (tempK - 900) / 65));
      results.push({
        id: `hot_jup_shift:${parent.bodyId}:${p.bodyId}`,
        kind: 'hot_jupiter_shift',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `SUPER-ROTATING HOT JUPITER (${pTag})`,
        badge: `🔥 JET SHIFT +${shiftDeg}°E`,
        summary: `Supersonic equatorial jets on tidally locked ${pTag} (${Math.round(tempK).toLocaleString()} K) drag its glowing thermal hotspot +${shiftDeg}° east of noon (JWST WASP-43b regime).`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'HOTSPOT SHIFT',
        extraMetricValue: `+${shiftDeg}° EAST`,
        accentHex: '#fb923c',
        autoSnap: true,
        shaderParam: shiftDeg
      });
    }

    // #22 TIDALLY LOCKED "EYEBALL" OCEAN WORLD
    if (isOcean && p.tidalLock && tempK >= 210 && tempK <= 350 && parent.category === 'Star') {
      results.push({
        id: `eyeball:${parent.bodyId}:${p.bodyId}`,
        kind: 'eyeball_world',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `EYEBALL OCEAN WORLD (${pTag})`,
        badge: '👁️ EYEBALL WORLD',
        summary: `Tidally locked ${pTag} (${Math.round(tempK)} K) holds a permanent sunlit ocean pupil surrounded by a convective storm ring and global anti-stellar ice shell.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'EQUIL. TEMP',
        extraMetricValue: `${Math.round(tempK)} K (LOCKED)`,
        accentHex: '#38bdf8',
        autoSnap: true,
        shaderParam: tempK
      });
    }

    // #20 PLANETARY MAGNETOSPHERIC BOW SHOCK & MAGNETOTAIL (close magnetized worlds <= 0.15 AU around wind-emitting stars)
    if (
      (isGiant || isOcean) &&
      parent.category === 'Star' &&
      !isBlackHoleBody(parent) &&
      (parent.surfaceTemperature ?? 0) >= 2200 &&
      smaM > 0 &&
      smaM <= 0.15 * AU_METERS
    ) {
      const smaAu = smaM / AU_METERS;
      const starLum = estimateStarLuminositySolar(parent);
      const windFlux = starLum / Math.max(0.0001, smaAu * smaAu);
      const bowIntensity = Math.min(1.0, Math.max(0.25, 0.22 + Math.log10(Math.max(1, windFlux)) * 0.22));
      results.push({
        id: `bow_shock:${parent.bodyId}:${p.bodyId}`,
        kind: 'planetary_bow_shock',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `MAGNETOSPHERIC BOW SHOCK (${pTag})`,
        badge: '🛡️ PLANET BOW SHOCK',
        summary: `Intense stellar wind at ${smaAu.toFixed(3)} AU compresses ${pTag}'s magnetosphere into a luminous dayside paraboloid bow shock and streaming nightside magnetotail.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'STANDOFF DIST',
        extraMetricValue: `${smaAu.toFixed(3)} AU`,
        accentHex: '#22d3ee',
        autoSnap: false,
        intensity: bowIntensity
      });
    }

    // #23 CRYOVOLCANIC MOON GEYSER PLUMES (Enceladus / Triton supersonic ice jets, T <= 250 K, max 1 per host planet!)
    const volcL = (p.volcanism ?? '').toLowerCase();
    const isEnceladus = (p.name ?? '').toLowerCase().includes('enceladus');
    const isColdCryoTemp = (p.surfaceTemperature ?? 0) > 0 && (p.surfaceTemperature ?? 999) <= 250;
    const isMajorCryo =
      isColdCryoTemp &&
      volcL.includes('major') &&
      volcL.includes('geyser') &&
      (volcL.includes('water') ||
        volcL.includes('nitrogen') ||
        volcL.includes('ammonia') ||
        volcL.includes('carbon dioxide') ||
        volcL.includes('methane'));
    if (parent.category === 'Planet' && (isMajorCryo || isEnceladus) && !cryoPlumeHosts.has(parent.bodyId)) {
      cryoPlumeHosts.add(parent.bodyId);
      results.push({
        id: `cryo_plume:${parent.bodyId}:${p.bodyId}`,
        kind: 'cryo_plume',
        primaryId: parent.bodyId,
        secondaryId: p.bodyId,
        primaryBody: parent,
        secondaryBody: p,
        title: `CRYOVOLCANIC PLUMES (${pTag})`,
        badge: '❄️ CRYO GEYSER PLUME',
        summary: `Tidal flexing fractures ${pTag}'s icy crust, blasting supersonic backlit cryo-geysers (${p.volcanism || 'Water Geysers'}) into space above ${hTag}.`,
        separationM: smaM,
        orbitalPeriodSec: p.orbitalPeriod ?? null,
        rocheLobeRadiusM: null,
        rocheFillFactor: null,
        secondaryRocheFillFactor: null,
        massRatioQ: null,
        extraMetricLabel: 'VOLCANISM',
        extraMetricValue: (p.volcanism || 'Water Geysers').replace(/\s*volcanism$/i, '').toUpperCase().slice(0, 18),
        accentHex: '#7dd3fc',
        autoSnap: false
      });
    }

    // #24 TROJAN L4 / L5 LAGRANGE DUST & ASTEROID CLOUDS (heaviest Jupiter-class giant >= 250 M_earth per system!)
    if (isGiant && parent.category === 'Star' && (p.mass ?? 0) >= 250 && smaM > 0.2 * AU_METERS) {
      if (!heaviestTrojanGiant || (p.mass ?? 0) > heaviestTrojanGiant.massE) {
        heaviestTrojanGiant = { planet: p, star: parent, massE: p.mass ?? 0, smaM };
      }
    }

    // #25 MAGNETOSPHERIC POLAR AURORAE (Magnetized Gas Giants & Fast-Spinning Atmospheric Worlds around active stars!)
    const rotSecP = Math.abs(p.rotationPeriod ?? 0);
    const rotHrsP = rotSecP / 3600;
    const pNameL = (p.name ?? '').toLowerCase();
    const pAtmStr = (p.atmosphereType || p.atmosphere || '').trim().toLowerCase();
    const hasRealAtmoForAurora =
      isGiant ||
      (pAtmStr.length > 0 && pAtmStr !== 'none' && (p.surfacePressure ?? 0) > 10);
    const isSolAuroraIcon = pNameL === 'earth' || pNameL === 'jupiter' || pNameL === 'saturn';
    if (
      parent.category === 'Star' &&
      !isBlackHoleBody(parent) &&
      hasRealAtmoForAurora &&
      (isSolAuroraIcon ||
        ((parent.surfaceTemperature ?? 0) >= 1800 &&
          (isGiant || isOcean) &&
          smaM > 0 &&
          smaM < 0.85 * AU_METERS &&
          rotSecP > 0 &&
          rotHrsP < 60))
    ) {
      const windScore = (isSolAuroraIcon ? 10 : 1) / Math.max(0.02, smaM / AU_METERS) / Math.max(4, rotHrsP || 24);
      auroraCandidates.push({
        score: windScore,
        planet: p,
        star: parent,
        smaM,
        isGiant,
        rotHrs: rotHrsP || 24
      });
    }

    // #27 MAGNETIC STAR-PLANET INTERACTION (SPI — Alfvén Flux Bridge inside ~7.5 R_star on active convective-dynamo stars, max 1 per star!)
    // Excludes radiative-envelope O/B/A stars (T >= 7500 K) which lack convective magnetic dynamos.
    const hostSubUp = (parent.subType ?? '').trim().toUpperCase();
    const hostIsRadiativeMs =
      hostSubUp === 'O' ||
      hostSubUp === 'B' ||
      hostSubUp.startsWith('B_') ||
      hostSubUp === 'A' ||
      hostSubUp.startsWith('A_');
    if (
      parent.category === 'Star' &&
      !isBlackHoleBody(parent) &&
      !isNeutronBody(parent) &&
      !isWhiteDwarfBody(parent) &&
      !hostIsRadiativeMs &&
      (parent.surfaceTemperature ?? 0) >= 1200 &&
      (parent.surfaceTemperature ?? 0) < 7500 &&
      smaM > 0 &&
      !spiStarHosts.has(parent.bodyId)
    ) {
      const rHostM = getPhysicalRadiusM(parent);
      const aOverR = smaM / Math.max(1e6, rHostM);
      if (aOverR >= 1.35 && aOverR <= 7.5) {
        spiStarHosts.add(parent.bodyId);
        const spiIntensity = Math.min(1.0, Math.max(0.25, (8.0 - aOverR) / 5.5));
        results.push({
          id: `spi:${parent.bodyId}:${p.bodyId}`,
          kind: 'magnetic_spi',
          primaryId: parent.bodyId,
          secondaryId: p.bodyId,
          primaryBody: parent,
          secondaryBody: p,
          title: `MAGNETIC SPI BRIDGE (${hTag} ↔ ${pTag})`,
          badge: '🧲 ALFVÉN SPI BRIDGE',
          summary: `Ultra-close world ${pTag} orbits deep inside ${hTag}'s Alfvén surface (${aOverR.toFixed(1)} R★), driving a glowing magnetic flux tube & chromospheric flare hotspot (HD 179949 regime).`,
          separationM: smaM,
          orbitalPeriodSec: p.orbitalPeriod ?? null,
          rocheLobeRadiusM: null,
          rocheFillFactor: null,
          secondaryRocheFillFactor: null,
          massRatioQ: null,
          extraMetricLabel: 'ALFVÉN RATIO',
          extraMetricValue: `${aOverR.toFixed(2)} R★`,
          accentHex: '#38bdf8',
          autoSnap: aOverR <= 4.5,
          intensity: spiIntensity
        });
      }
    }

    // #30 SHEPHERD MOON RING RESONANCES (Cassini / Encke / Mimas Lindblad density waves, max 1 per ringed giant!)
    if (parent.category === 'Planet' && !shepherdHosts.has(parent.bodyId) && smaM > 0) {
      const prings = (parent.rings ?? []).filter(r => !(r.name ?? '').toLowerCase().includes('belt') && r.outerRad > 0);
      if (prings.length > 0) {
        const rIn = Math.min(...prings.map(r => r.innerRad));
        const rOut = Math.max(...prings.map(r => r.outerRad));
        if (smaM >= 0.78 * rIn && smaM <= 1.95 * rOut) {
          shepherdHosts.add(parent.bodyId);
          const ratioR = smaM / rOut;
          const resLabel = ratioR <= 1.08 ? 'INNER GAP SHEPHERD' : ratioR <= 1.45 ? 'OUTER EDGE 3:2' : '2:1 CASSINI RESONANCE';
          results.push({
            id: `shepherd:${parent.bodyId}:${p.bodyId}`,
            kind: 'shepherd_resonance',
            primaryId: parent.bodyId,
            secondaryId: p.bodyId,
            primaryBody: parent,
            secondaryBody: p,
            title: `SHEPHERD RING RESONANCE (${pTag} → ${hTag})`,
            badge: '💍 RING RESONANCE',
            summary: `Moon ${pTag} orbits at ${ratioR.toFixed(2)}× ${hTag}'s outer ring radius, carving sharp Cassini/Encke gaps and exciting spiral Lindblad density waves.`,
            separationM: smaM,
            orbitalPeriodSec: p.orbitalPeriod ?? null,
            rocheLobeRadiusM: null,
            rocheFillFactor: null,
            secondaryRocheFillFactor: null,
            massRatioQ: null,
            extraMetricLabel: 'RESONANCE',
            extraMetricValue: resLabel,
            accentHex: '#67e8f9',
            autoSnap: false,
            shaderParam: ratioR
          });
        }
      }
    }
  }

  // Emit top 2 strongest Polar Aurorae per system with spectroscopically matched atmospheric emission bands
  auroraCandidates.sort((a, b) => b.score - a.score);
  for (const cand of auroraCandidates.slice(0, 2)) {
    const pTag = shortBodyTag(cand.planet);
    const atmL = (cand.planet.atmosphereType || cand.planet.atmosphere || '').toLowerCase();
    let chem = 'O/N EMERALD (558nm)';
    let accentHex = '#34d399';
    let badge = '🌌 POLAR AURORA';
    let shaderParam = 0.0;
    if (cand.isGiant) {
      chem = 'H₂ UV-VIOLET';
      accentHex = '#c084fc';
      badge = '🌌 H₂ POLAR AURORA';
      shaderParam = 1.0;
    } else if (atmL.includes('carbon') || atmL.includes('co2')) {
      chem = 'CO₂⁺ CRIMSON-UV';
      accentHex = '#fb7185';
      badge = '🌌 CO₂ POLAR AURORA';
      shaderParam = 0.25;
    } else if (atmL.includes('argon')) {
      chem = 'Ar II VIOLET-BLUE';
      accentHex = '#818cf8';
      badge = '🌌 Ar II POLAR AURORA';
      shaderParam = 0.75;
    } else if (atmL.includes('ammonia') || atmL.includes('methane')) {
      chem = 'NH/CH CYAN-VIOLET';
      accentHex = '#22d3ee';
      badge = '🌌 NH/CH POLAR AURORA';
      shaderParam = 0.5;
    }
    const smaAu = Math.max(0.01, cand.smaM / AU_METERS);
    const starLum = estimateStarLuminositySolar(cand.star);
    const insol = starLum / (smaAu * smaAu);
    const spinBoost = Math.min(0.35, Math.max(0, (30 - cand.rotHrs) / 60));
    const auroraIntensity = Math.min(1.0, Math.max(0.28, 0.28 + Math.log10(Math.max(1, insol + 1)) * 0.24 + spinBoost));
    results.push({
      id: `aurora:${cand.star.bodyId}:${cand.planet.bodyId}`,
      kind: 'planetary_aurora',
      primaryId: cand.star.bodyId,
      secondaryId: cand.planet.bodyId,
      primaryBody: cand.star,
      secondaryBody: cand.planet,
      title: `POLAR AURORAE (${pTag})`,
      badge,
      summary: `Rapidly spinning magnetized world ${pTag} (${cand.rotHrs.toFixed(1)} hr day) funnels stellar wind particles into luminous ${chem.toLowerCase()} north & south polar auroral ovals.`,
      separationM: cand.smaM,
      orbitalPeriodSec: cand.planet.orbitalPeriod ?? null,
      rocheLobeRadiusM: null,
      rocheFillFactor: null,
      secondaryRocheFillFactor: null,
      massRatioQ: null,
      extraMetricLabel: 'EMISSION BAND',
      extraMetricValue: chem,
      accentHex,
      autoSnap: false,
      shaderParam,
      intensity: auroraIntensity
    });
  }

  if (heaviestTrojanGiant) {
    const { planet: gp, star: gs, massE, smaM } = heaviestTrojanGiant;
    const pTag = shortBodyTag(gp);
    results.push({
      id: `trojan:${gs.bodyId}:${gp.bodyId}`,
      kind: 'trojan_clouds',
      primaryId: gs.bodyId,
      secondaryId: gp.bodyId,
      primaryBody: gs,
      secondaryBody: gp,
      title: `TROJAN L4/L5 SWARMS (${pTag})`,
      badge: '☄️ TROJAN L4/L5',
      summary: `Massive ${Math.round(massE).toLocaleString()} M⊕ giant ${pTag} shepherds twin stable three-body Trojan asteroid & dust swarms at ±60° ahead and behind its orbit.`,
      separationM: smaM,
      orbitalPeriodSec: gp.orbitalPeriod ?? null,
      rocheLobeRadiusM: null,
      rocheFillFactor: null,
      secondaryRocheFillFactor: null,
      massRatioQ: null,
      extraMetricLabel: 'SHEPHERD MASS',
      extraMetricValue: `${Math.round(massE).toLocaleString()} M⊕`,
      accentHex: '#a3e635',
      autoSnap: false
    });
  }

  // Stamp peer-reviewed scientific epistemic tier, citation & telemetry-weighted fidelity % on every phenomenon
  for (const ph of results) {
    const meta = PHENOMENON_SCIENTIFIC_META[ph.kind];
    if (!meta) continue;
    // Measure direct telemetry completeness of the target/companion pair (mass, radius, temp, orbital period)
    const target = ph.secondaryBody ?? ph.primaryBody;
    let measuredFields = 0;
    if ((target.mass ?? 0) > 0) measuredFields++;
    if ((target.radius ?? 0) > 0) measuredFields++;
    if ((target.surfaceTemperature ?? 0) > 0) measuredFields++;
    if ((target.orbitalPeriod ?? 0) > 0 || ph.isSingleBody) measuredFields++;
    const telAdjust = (measuredFields - 3) * 2; // -6% to +2% based on directly scanned telemetry
    ph.scientificTier = meta.tier;
    ph.fidelityPct = Math.max(48, Math.min(98, meta.baseFidelityPct + telAdjust));
    ph.citation = meta.citation;
    ph.proofNote = meta.proofNote;
  }

  return results;
}

const PHENOMENON_SCIENTIFIC_META: Record<
  AstrophysicalPhenomenonKind,
  { tier: 'OBSERVED' | 'MODELLED' | 'THEORETICAL'; baseFidelityPct: number; citation: string; proofNote: string }
> = {
  roche_overflow: {
    tier: 'OBSERVED',
    baseFidelityPct: 94,
    citation: 'Eggleton (1983) · Real X-ray binaries',
    proofNote: 'Directly observed via X-ray accretion disks & Doppler tomography in SS 433, Sco X-1 & cataclysmic variables.'
  },
  contact_binary: {
    tier: 'OBSERVED',
    baseFidelityPct: 94,
    citation: 'Eggleton (1983) · W UMa binaries',
    proofNote: 'Directly measured in thousands of eclipsing W UMa binaries (Kepler/TESS) & V1309 Scorpii merger.'
  },
  tidal_teardrop: {
    tier: 'OBSERVED',
    baseFidelityPct: 93,
    citation: 'von Zeipel (1924) · Ellipsoidal variables',
    proofNote: 'Directly observed in Kepler/TESS ellipsoidal light curves & interferometric imaging of Beta Lyrae.'
  },
  colliding_wind: {
    tier: 'OBSERVED',
    baseFidelityPct: 91,
    citation: 'Usov (1992) · WR 140 JWST pinwheel',
    proofNote: 'Directly imaged in mid-infrared by JWST around WR 140 (17 concentric dust shells) & Keck around WR 104.'
  },
  spider_pulsar: {
    tier: 'OBSERVED',
    baseFidelityPct: 89,
    citation: 'Roberts (2013) · Black Widow / Redback',
    proofNote: 'Directly detected via radio eclipses & Fermi gamma-ray pulsars (PSR B1957+20 Black Widow).'
  },
  wind_fed_accretion: {
    tier: 'OBSERVED',
    baseFidelityPct: 90,
    citation: 'Bondi–Hoyle–Lyttleton · Cyg X-1 / Vela X-1',
    proofNote: 'Directly confirmed by Chandra/NuSTAR X-ray spectra of Cygnus X-1 & Vela X-1 wind-fed compact binaries.'
  },
  atmospheric_escape: {
    tier: 'OBSERVED',
    baseFidelityPct: 93,
    citation: 'Owen & Wu (2017) · HST/JWST WASP-12/GJ 436',
    proofNote: 'Directly observed by Hubble Lyman-α & JWST He 1083 nm comet-like tails on GJ 436 b, HD 189733 b & WASP-12 b.'
  },
  wr_lbv_nebula: {
    tier: 'OBSERVED',
    baseFidelityPct: 92,
    citation: 'Smith (2014) · Eta Carinae / NGC 6888',
    proofNote: 'Directly imaged by Hubble & JWST in the Homunculus Nebula (Eta Carinae), Crescent Nebula (NGC 6888) & WR 124.'
  },
  agb_dust_shell: {
    tier: 'OBSERVED',
    baseFidelityPct: 92,
    citation: 'Höfner & Olofsson (2018) · IRC+10216',
    proofNote: 'Directly imaged by ALMA & VLT/SPHERE as concentric carbon/silicate dust shells around IRC+10216 & R Sculptoris.'
  },
  circumbinary_disk: {
    tier: 'OBSERVED',
    baseFidelityPct: 90,
    citation: 'Holman & Wiegert (1999) · Kepler-16 / GG Tau',
    proofNote: 'Directly imaged by ALMA around GG Tau A & HD 142527; planets confirmed inside outer rings (Kepler-16 b).'
  },
  be_decretion_disk: {
    tier: 'OBSERVED',
    baseFidelityPct: 91,
    citation: 'Rivinius et al. (2013) · Classical Be disks',
    proofNote: 'Directly resolved by VLTI/CHARA optical interferometry & H-α double-peaked emission in Achernar & γ Cassiopeiae.'
  },
  common_envelope: {
    tier: 'MODELLED',
    baseFidelityPct: 82,
    citation: 'Ivanova et al. (2013) · CE hydrodynamic models',
    proofNote: '3D hydrodynamic models confirmed indirectly by bipolar planetary nebulae & post-CE close white-dwarf binaries.'
  },
  magnetar_field: {
    tier: 'OBSERVED',
    baseFidelityPct: 88,
    citation: 'Kaspi & Beloborodov (2017) · Twisted flux loops',
    proofNote: 'Directly measured via X-ray spin-down & giant flares in SGR 1806-20 & SGR 1935+2154 (10¹⁴–10¹⁵ G fields).'
  },
  kerr_ergosphere: {
    tier: 'THEORETICAL',
    baseFidelityPct: 68,
    citation: 'Kerr (1963) · GR frame-dragging horizon',
    proofNote: 'Exact General Relativity prediction supported by EHT M87* jet energetics & X-ray iron-line spin fits; ergosphere boundary not yet directly imaged.'
  },
  gw_inspiral: {
    tier: 'OBSERVED',
    baseFidelityPct: 95,
    citation: 'Peters (1964) · LIGO/Virgo GR chirp',
    proofNote: 'Directly proven by Hulse–Taylor PSR B1913+16 (1993 Nobel) & 90+ LIGO/Virgo/KAGRA compact binary mergers.'
  },
  thorne_zytkow: {
    tier: 'THEORETICAL',
    baseFidelityPct: 60,
    citation: 'Thorne & Żytkow (1977) · HV 2112 candidate',
    proofNote: 'Theoretical neutron-star-core supergiant predicted by stellar structure models; HV 2112 remains an unconfirmed candidate.'
  },
  periastron_heartbeat: {
    tier: 'OBSERVED',
    baseFidelityPct: 93,
    citation: 'Welsh et al. (2011) · KOI-54 Kepler heartbeats',
    proofNote: 'Directly observed as spiky periastron brightening in 170+ eccentric binaries by NASA Kepler & TESS (KOI-54).'
  },
  roche_disintegration: {
    tier: 'OBSERVED',
    baseFidelityPct: 95,
    citation: 'Roche (1849) · WASP-12 b / KIC 12557548',
    proofNote: 'Directly observed via asymmetric dusty transit tails on KIC 12557548 b, WD 1145+017 & tidally distorted WASP-12 b.'
  },
  io_plasma_torus: {
    tier: 'OBSERVED',
    baseFidelityPct: 94,
    citation: 'Bagenal (1994) · Voyager / Juno Io torus',
    proofNote: 'Directly sampled in situ by NASA Voyager, Galileo & Juno spacecraft orbiting Jupiter & Io.'
  },
  planetary_bow_shock: {
    tier: 'OBSERVED',
    baseFidelityPct: 90,
    citation: 'Chapman–Ferraro · Magnetopause standoff',
    proofNote: 'Directly crossed by spacecraft at Earth, Jupiter, Saturn & Mercury; inferred in UV pre-transit absorption on WASP-12 b.'
  },
  hot_jupiter_shift: {
    tier: 'OBSERVED',
    baseFidelityPct: 93,
    citation: 'Knutson et al. (2007) · Spitzer/JWST phase curves',
    proofNote: 'Directly mapped via Spitzer & JWST infrared phase curves showing eastward hotspot offsets on HD 189733 b & WASP-43 b.'
  },
  eyeball_world: {
    tier: 'MODELLED',
    baseFidelityPct: 84,
    citation: 'Pierrehumbert (2011) · 3D GCM tidal-lock ocean',
    proofNote: 'Robust 3D General Circulation Model climate prediction for synchronously locked temperate planets (TRAPPIST-1 d/e, Proxima b).'
  },
  cryo_plume: {
    tier: 'OBSERVED',
    baseFidelityPct: 91,
    citation: 'Porco et al. (2006) · Cassini Enceladus plumes',
    proofNote: 'Directly photographed & flown through by NASA Cassini at Enceladus and detected by Hubble/JWST at Europa.'
  },
  trojan_clouds: {
    tier: 'OBSERVED',
    baseFidelityPct: 92,
    citation: 'Lagrange (1772) · Gascheau L4/L5 stability',
    proofNote: 'Directly observed as 13,000+ Jupiter Trojans (visited by NASA Lucy) & co-orbital dust candidate in PDS 70 b.'
  },
  planetary_aurora: {
    tier: 'OBSERVED',
    baseFidelityPct: 88,
    citation: 'Clarke et al. (2005) · HST/Juno polar ovals',
    proofNote: 'Directly imaged in UV/IR on Earth, Jupiter, Saturn & Uranus by Hubble, Juno & JWST.'
  },
  pulsar_wind_nebula: {
    tier: 'OBSERVED',
    baseFidelityPct: 92,
    citation: 'Gaensler & Slane (2006) · Crab / Vela PWN',
    proofNote: 'Directly imaged in X-rays & optical by Chandra, Hubble & JWST in the Crab Nebula & Vela Pulsar.'
  },
  magnetic_spi: {
    tier: 'MODELLED',
    baseFidelityPct: 80,
    citation: 'Shkolnik et al. (2008) · Alfvén-wing SPI',
    proofNote: 'MHD Alfvén-wing interaction supported by orbital-phase Ca II H&K chromospheric flares in HD 179949 & YZ Ceti radio bursts.'
  },
  stellar_superflare: {
    tier: 'OBSERVED',
    baseFidelityPct: 91,
    citation: 'Maehara et al. (2012) · Kepler/TESS superflares',
    proofNote: 'Directly measured in thousands of active M/K/G dwarfs by NASA Kepler & TESS (10³³–10³⁶ erg white-light flares).'
  },
  einstein_lensing: {
    tier: 'OBSERVED',
    baseFidelityPct: 96,
    citation: 'Einstein (1936) · Exact Schwarzschild θ_E',
    proofNote: 'Directly confirmed by Eddington (1919), Hubble Einstein rings & OGLE/Gaia astrometric microlensing.'
  },
  shepherd_resonance: {
    tier: 'OBSERVED',
    baseFidelityPct: 93,
    citation: 'Goldreich & Tremaine (1980) · Cassini Daphnis waves',
    proofNote: 'Directly imaged by NASA Cassini as edge waves carved by Daphnis, Pan & Prometheus in Saturn’s rings.'
  }
};

export interface PhenomenonSpotGroup {
  /** Lead (highest-priority) phenomenon in this co-located spot */
  lead: AstrophysicalInteraction;
  /** All co-located phenomena sharing this spot (sorted by priority, lead first) */
  items: AstrophysicalInteraction[];
  /** Union of all bodyIds involved in this spot's framing */
  bodyIds: number[];
  /** True if any phenomenon in this spot qualifies for auto-snap */
  autoSnap: boolean;
}

const PHENOMENON_PRIORITY: Record<AstrophysicalPhenomenonKind, number> = {
  roche_overflow: 100,
  gw_inspiral: 96,
  thorne_zytkow: 94,
  common_envelope: 93,
  contact_binary: 92,
  colliding_wind: 88,
  circumbinary_disk: 86,
  spider_pulsar: 84,
  wind_fed_accretion: 80,
  wr_lbv_nebula: 78,
  agb_dust_shell: 76,
  tidal_teardrop: 74,
  roche_disintegration: 70,
  pulsar_wind_nebula: 77,
  magnetic_spi: 72,
  hot_jupiter_shift: 66,
  eyeball_world: 65,
  io_plasma_torus: 64,
  shepherd_resonance: 62,
  planetary_bow_shock: 60,
  periastron_heartbeat: 58,
  stellar_superflare: 57,
  cryo_plume: 56,
  atmospheric_escape: 54,
  planetary_aurora: 52,
  trojan_clouds: 50,
  kerr_ergosphere: 48,
  magnetar_field: 46,
  be_decretion_disk: 44,
  einstein_lensing: 42
};

function getSpotAnchorIds(ph: AstrophysicalInteraction): number[] {
  if (ph.isSingleBody) return [ph.primaryId];
  if (
    ph.kind === 'atmospheric_escape' ||
    ph.kind === 'roche_disintegration' ||
    ph.kind === 'io_plasma_torus' ||
    ph.kind === 'planetary_bow_shock' ||
    ph.kind === 'hot_jupiter_shift' ||
    ph.kind === 'eyeball_world' ||
    ph.kind === 'cryo_plume' ||
    ph.kind === 'trojan_clouds' ||
    ph.kind === 'planetary_aurora' ||
    ph.kind === 'shepherd_resonance' ||
    (ph.kind === 'periastron_heartbeat' && ph.secondaryBody.category === 'Planet')
  ) {
    // Planet/moon-focused phenomena anchor on the planet/moon so unrelated planets around the same star stay separate!
    return [ph.secondaryId];
  }
  return ph.primaryId === ph.secondaryId ? [ph.primaryId] : [ph.primaryId, ph.secondaryId];
}

/**
 * Groups co-located astrophysical phenomena (e.g., Black Hole Microquasar RLOF + Kerr Ergosphere on Star A)
 * into a single unified spot so auto-snap, HUD PLATE buttons, and Telemetry Plates represent all active
 * phenomena at that location on ONE cohesive plate!
 */
export function groupPhenomenaBySpot(interactions: AstrophysicalInteraction[]): PhenomenonSpotGroup[] {
  if (interactions.length === 0) return [];
  const sorted = [...interactions].sort((a, b) => {
    const pa = PHENOMENON_PRIORITY[a.kind] ?? 0;
    const pb = PHENOMENON_PRIORITY[b.kind] ?? 0;
    return pb - pa;
  });

  const groups: { items: AstrophysicalInteraction[]; anchorSet: Set<number> }[] = [];
  for (const ph of sorted) {
    const anchors = getSpotAnchorIds(ph);
    const matching = groups.filter(g => anchors.some(id => g.anchorSet.has(id)));
    if (matching.length === 0) {
      groups.push({ items: [ph], anchorSet: new Set(anchors) });
    } else {
      const target = matching[0];
      target.items.push(ph);
      for (const id of anchors) target.anchorSet.add(id);
      // Merge any other overlapping groups into target
      for (let i = 1; i < matching.length; i++) {
        const extra = matching[i];
        target.items.push(...extra.items);
        for (const id of extra.anchorSet) target.anchorSet.add(id);
        const idx = groups.indexOf(extra);
        if (idx >= 0) groups.splice(idx, 1);
      }
    }
  }

  return groups.map(g => {
    g.items.sort((a, b) => (PHENOMENON_PRIORITY[b.kind] ?? 0) - (PHENOMENON_PRIORITY[a.kind] ?? 0));
    const lead = g.items[0];
    const bodyIdSet = new Set<number>();
    for (const ph of g.items) {
      if (ph.kind === 'atmospheric_escape') {
        bodyIdSet.add(ph.secondaryId);
      } else if (ph.isSingleBody) {
        bodyIdSet.add(ph.primaryId);
      } else {
        bodyIdSet.add(ph.primaryId);
        bodyIdSet.add(ph.secondaryId);
      }
    }
    return {
      lead,
      items: g.items,
      bodyIds: Array.from(bodyIdSet),
      autoSnap: g.items.some(x => x.autoSnap)
    };
  });
}
