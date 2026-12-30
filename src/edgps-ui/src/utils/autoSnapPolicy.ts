import type {
  AppSettings,
  AutoSnapPolicy,
  AutoSnapRuleMode,
  BodyRecord
} from '../types';
import type { AstrophysicalPhenomenonKind } from './astrophysicsInteractions';
import { computeHydrostaticOblateness } from './astrophysicsPresets';

export type AutoSnapCategoryKey = Exclude<keyof AutoSnapPolicy, 'enabled' | 'skipFarthestFromSolRecord'>;

export interface AutoSnapCategoryMeta {
  key: AutoSnapCategoryKey;
  group: 'worlds' | 'stars' | 'freaks' | 'phenomena' | 'records';
  label: string;
  description: string;
  highlight?: 'rare' | 'grail';
  supportsUnique?: boolean;
}

export const AUTO_SNAP_CATEGORIES: AutoSnapCategoryMeta[] = [
  // Habitable & High-Value Worlds
  {
    key: 'earthLikeWorlds',
    group: 'worlds',
    label: 'Earth-Like Worlds (ELW)',
    description: 'Temperate oxygen-nitrogen biospheres (including ringed, moon & binary ELWs).',
    highlight: 'grail'
  },
  {
    key: 'doubleTerraformablePairs',
    group: 'worlds',
    label: 'Terraformable World + Terraformable Moon',
    description: 'Ultra-rare double-terraformable planet+moon pairs (~1 in 3,000–6,000 systems), framed together in moon-system mode.',
    highlight: 'grail'
  },
  {
    key: 'terraformableRockyWorlds',
    group: 'worlds',
    label: 'Terraformable Rocky Worlds',
    description: 'Scarce terraformable rocky planets & moons (rarer than ELWs across the galaxy).',
    highlight: 'rare'
  },
  {
    key: 'terraformableWaterWorlds',
    group: 'worlds',
    label: 'Terraformable Water Worlds',
    description: 'Habitable-zone ocean worlds eligible for terraforming (plus ringed/binary/supercritical WWs).'
  },
  {
    key: 'nonTerraWaterWorlds',
    group: 'worlds',
    label: 'Standard Non-Terraformable Water Worlds',
    description: 'Ordinary unringed non-terraformable Water Worlds (off by default to keep galleries crisp).'
  },
  {
    key: 'ammoniaWorlds',
    group: 'worlds',
    label: 'Ammonia Worlds',
    description: 'Exotic ammonia-ocean worlds (standard & ringed).'
  },
  {
    key: 'terraformableHmcWorlds',
    group: 'worlds',
    label: 'Standard Terraformable HMC Worlds',
    description: 'Unringed terraformable High Metal Content worlds (off by default; ringed/landable freaks snap separately).'
  },
  {
    key: 'ringResourceBlueprints',
    group: 'worlds',
    label: 'Post-DSS Ring Resource Blueprints',
    description: 'Option B engineering blueprints generated after DSS-probing rings on notable worlds.'
  },

  // Exotic Stars & Remnants
  {
    key: 'blackHoles',
    group: 'stars',
    label: 'Black Holes & Supermassive BHs',
    description: 'Stellar-mass & supermassive singularities. Optional UNIQUE mode snaps only Supermassive, Heavy (≥15 M☉), Mass-Gap (≤2.65 M☉), Extremal Kerr (≤2ms spin), Newborn (≤50 MY), Multi-BH, or Ringed BHs.',
    highlight: 'grail',
    supportsUnique: true
  },
  {
    key: 'neutronStars',
    group: 'stars',
    label: 'Neutron Stars & Millisecond Pulsars',
    description: 'UNIQUE snaps only Millisecond Pulsars (≤50ms), Magnetars, Heavy (≥1.4 M☉), Ultra-Hot (≥10M K / ≤50 MY), or Ringed Neutrons.',
    supportsUnique: true
  },
  {
    key: 'whiteDwarfs',
    group: 'stars',
    label: 'White Dwarfs',
    description: 'UNIQUE snaps only Rare Spectral Classes (DAV/DBV/DCV/DAZ/DBZ/DQ/DO/DAO), Massive (≥1.15 M☉), Scorching (≥30k K), Crystallizing (≤4.2k K), Rapid (≤1h), or Ringed WDs.',
    supportsUnique: true
  },
  {
    key: 'supergiantsAndExotics',
    group: 'stars',
    label: 'Supergiants, Wolf–Rayet, Carbon, Herbig & Class O',
    description: 'Colossal evolved supergiants (≥25 R☉), Wolf–Rayet, Carbon/S-type, Herbig Ae/Be, Class O, ringed & oblate stars.'
  },
  {
    key: 'stellarClustersAndBinaries',
    group: 'stars',
    label: 'Close Multi-Star Clusters & Binary World Pairs',
    description: 'Tight binary/trinary/quad star clusters, multi-exotic remnant systems, and bundled co-orbital binary/trinary worlds.',
    highlight: 'rare'
  },

  // Orbital & Planetary Freaks
  {
    key: 'planetaryFreaks',
    group: 'freaks',
    label: 'Planetary & Orbital Freaks ("Freaks of Nature")',
    description: 'Ringed terraformables/landables, 4M+ km Mega-Rings, Super-Radius Landables (≥12,000 km), Stellar-Temp Worlds (≥5,000 K), Shepherd/Speed Moons, ≥3.0G landables, Water/Helium/Class V giants, rich moon systems & comet orbits.',
    highlight: 'rare'
  },

  // Astrophysical Phenomena
  {
    key: 'phenomenaCompactRelativistic',
    group: 'phenomena',
    label: 'Compact & Relativistic Phenomena',
    description: 'Microquasars / Roche Accretion, Magnetars, Pulsar Wind Nebulae, GW Inspirals, Spider Pulsars, Thorne–Żytkow Objects.',
    highlight: 'grail'
  },
  {
    key: 'phenomenaStellarBinary',
    group: 'phenomena',
    label: 'Stellar & Binary Phenomena',
    description: 'Contact Binaries, Colliding-Wind Shocks, Tidal Teardrops, WR/LBV Bipolar Nebulae, AGB Carbon Dust Shells, Circumbinary Disks, Common Envelope Spirals, Superflares, Heartbeat Binaries & Herbig Disks.'
  },
  {
    key: 'phenomenaPlanetaryExtreme',
    group: 'phenomena',
    label: 'Extreme Planetary Phenomena',
    description: 'Evaporating Hot Jupiters, Tidally Locked Eyeball Ocean Worlds, Super-Rotating Hot-Jupiter Shifts, Roche Disintegration & Magnetic SPI Bridges.'
  },
  {
    key: 'phenomenaPlanetaryCommon',
    group: 'phenomena',
    label: 'Common Planetary & Optical Phenomena (Opt-In)',
    description: 'Magnetospheric Bow Shocks, Polar Aurorae, Cryo-Geyser Plumes, Io Plasma Tori, Trojan Swarms, 3D Ring Bending Waves & standalone Kerr/Einstein overlays (off by default).'
  },

  // Personal Career Records
  {
    key: 'personalRecords',
    group: 'records',
    label: 'Personal Career Galactic Records',
    description: 'Auto-snaps whenever you set a new personal record in your Exploration Atlas Hall of Fame.',
    highlight: 'rare'
  }
];

export const DEFAULT_AUTO_SNAP_POLICY: AutoSnapPolicy = {
  enabled: true,
  earthLikeWorlds: 'always',
  terraformableWaterWorlds: 'always',
  nonTerraWaterWorlds: 'off',
  ammoniaWorlds: 'always',
  terraformableRockyWorlds: 'always',
  terraformableHmcWorlds: 'off',
  doubleTerraformablePairs: 'always',
  ringResourceBlueprints: 'always',
  blackHoles: 'always',
  neutronStars: 'unique',
  whiteDwarfs: 'unique',
  supergiantsAndExotics: 'always',
  stellarClustersAndBinaries: 'always',
  planetaryFreaks: 'always',
  phenomenaCompactRelativistic: 'always',
  phenomenaStellarBinary: 'always',
  phenomenaPlanetaryExtreme: 'always',
  phenomenaPlanetaryCommon: 'off',
  personalRecords: 'always',
  skipFarthestFromSolRecord: true
};

export const AUTO_SNAP_PRESETS: { id: string; label: string; description: string; policy: AutoSnapPolicy }[] = [
  {
    id: 'balanced',
    label: 'BALANCED EXPLORER',
    description: 'Recommended default: rare worlds, double-terraformable pairs, exotics, freaks, rare phenomena & records.',
    policy: { ...DEFAULT_AUTO_SNAP_POLICY }
  },
  {
    id: 'first_disc',
    label: 'FIRST DISCOVERIES ONLY',
    description: 'Only snaps categories where you are the First Discoverer (ideal near Bubble / Colonia highways).',
    policy: {
      ...DEFAULT_AUTO_SNAP_POLICY,
      earthLikeWorlds: 'first_discovery',
      terraformableWaterWorlds: 'first_discovery',
      ammoniaWorlds: 'first_discovery',
      terraformableRockyWorlds: 'first_discovery',
      doubleTerraformablePairs: 'first_discovery',
      ringResourceBlueprints: 'first_discovery',
      blackHoles: 'first_discovery',
      neutronStars: 'first_discovery',
      whiteDwarfs: 'first_discovery',
      supergiantsAndExotics: 'first_discovery',
      stellarClustersAndBinaries: 'first_discovery',
      planetaryFreaks: 'first_discovery',
      phenomenaCompactRelativistic: 'first_discovery',
      phenomenaStellarBinary: 'first_discovery',
      phenomenaPlanetaryExtreme: 'first_discovery',
      personalRecords: 'always'
    }
  },
  {
    id: 'trophies',
    label: 'ULTRA-RARE TROPHIES ONLY',
    description: 'Only snaps ELWs, Double-Terraformable Pairs, Terra Rocky, Black Holes, Tight Clusters, Relativistic Phenomena & Records.',
    policy: {
      enabled: true,
      earthLikeWorlds: 'always',
      terraformableWaterWorlds: 'off',
      nonTerraWaterWorlds: 'off',
      ammoniaWorlds: 'off',
      terraformableRockyWorlds: 'always',
      terraformableHmcWorlds: 'off',
      doubleTerraformablePairs: 'always',
      ringResourceBlueprints: 'off',
      blackHoles: 'always',
      neutronStars: 'unique',
      whiteDwarfs: 'unique',
      supergiantsAndExotics: 'off',
      stellarClustersAndBinaries: 'always',
      planetaryFreaks: 'off',
      phenomenaCompactRelativistic: 'always',
      phenomenaStellarBinary: 'off',
      phenomenaPlanetaryExtreme: 'off',
      phenomenaPlanetaryCommon: 'off',
      personalRecords: 'always',
      skipFarthestFromSolRecord: true
    }
  },
  {
    id: 'everything',
    label: 'CAPTURE EVERYTHING',
    description: 'Enables every category including Terraformable HMCs, standard Water Worlds & common phenomena.',
    policy: {
      enabled: true,
      earthLikeWorlds: 'always',
      terraformableWaterWorlds: 'always',
      nonTerraWaterWorlds: 'always',
      ammoniaWorlds: 'always',
      terraformableRockyWorlds: 'always',
      terraformableHmcWorlds: 'always',
      doubleTerraformablePairs: 'always',
      ringResourceBlueprints: 'always',
      blackHoles: 'always',
      neutronStars: 'always',
      whiteDwarfs: 'always',
      supergiantsAndExotics: 'always',
      stellarClustersAndBinaries: 'always',
      planetaryFreaks: 'always',
      phenomenaCompactRelativistic: 'always',
      phenomenaStellarBinary: 'always',
      phenomenaPlanetaryExtreme: 'always',
      phenomenaPlanetaryCommon: 'always',
      personalRecords: 'always',
      skipFarthestFromSolRecord: false
    }
  }
];

const VALID_MODES = new Set<string>(['off', 'unique', 'first_discovery', 'always']);

function normMode(val: unknown, fallback: AutoSnapRuleMode): AutoSnapRuleMode {
  return typeof val === 'string' && VALID_MODES.has(val) ? (val as AutoSnapRuleMode) : fallback;
}

export function resolveAutoSnapPolicy(
  autoDirector?: AppSettings['autoDirector'] | null
): AutoSnapPolicy {
  const raw = autoDirector?.autoSnapPolicy;
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_AUTO_SNAP_POLICY };
  }
  return {
    enabled: raw.enabled !== false,
    earthLikeWorlds: normMode(raw.earthLikeWorlds, DEFAULT_AUTO_SNAP_POLICY.earthLikeWorlds),
    terraformableWaterWorlds: normMode(raw.terraformableWaterWorlds, DEFAULT_AUTO_SNAP_POLICY.terraformableWaterWorlds),
    nonTerraWaterWorlds: normMode(raw.nonTerraWaterWorlds, DEFAULT_AUTO_SNAP_POLICY.nonTerraWaterWorlds),
    ammoniaWorlds: normMode(raw.ammoniaWorlds, DEFAULT_AUTO_SNAP_POLICY.ammoniaWorlds),
    terraformableRockyWorlds: normMode(raw.terraformableRockyWorlds, DEFAULT_AUTO_SNAP_POLICY.terraformableRockyWorlds),
    terraformableHmcWorlds: normMode(raw.terraformableHmcWorlds, DEFAULT_AUTO_SNAP_POLICY.terraformableHmcWorlds),
    doubleTerraformablePairs: normMode(raw.doubleTerraformablePairs, DEFAULT_AUTO_SNAP_POLICY.doubleTerraformablePairs),
    ringResourceBlueprints: normMode(raw.ringResourceBlueprints, DEFAULT_AUTO_SNAP_POLICY.ringResourceBlueprints),
    blackHoles: normMode(raw.blackHoles, DEFAULT_AUTO_SNAP_POLICY.blackHoles),
    neutronStars: normMode(raw.neutronStars, DEFAULT_AUTO_SNAP_POLICY.neutronStars),
    whiteDwarfs: normMode(raw.whiteDwarfs, DEFAULT_AUTO_SNAP_POLICY.whiteDwarfs),
    supergiantsAndExotics: normMode(raw.supergiantsAndExotics, DEFAULT_AUTO_SNAP_POLICY.supergiantsAndExotics),
    stellarClustersAndBinaries: normMode(raw.stellarClustersAndBinaries, DEFAULT_AUTO_SNAP_POLICY.stellarClustersAndBinaries),
    planetaryFreaks: normMode(raw.planetaryFreaks, DEFAULT_AUTO_SNAP_POLICY.planetaryFreaks),
    phenomenaCompactRelativistic: normMode(raw.phenomenaCompactRelativistic, DEFAULT_AUTO_SNAP_POLICY.phenomenaCompactRelativistic),
    phenomenaStellarBinary: normMode(raw.phenomenaStellarBinary, DEFAULT_AUTO_SNAP_POLICY.phenomenaStellarBinary),
    phenomenaPlanetaryExtreme: normMode(raw.phenomenaPlanetaryExtreme, DEFAULT_AUTO_SNAP_POLICY.phenomenaPlanetaryExtreme),
    phenomenaPlanetaryCommon: normMode(raw.phenomenaPlanetaryCommon, DEFAULT_AUTO_SNAP_POLICY.phenomenaPlanetaryCommon),
    personalRecords: normMode(raw.personalRecords, DEFAULT_AUTO_SNAP_POLICY.personalRecords),
    skipFarthestFromSolRecord: raw.skipFarthestFromSolRecord !== false
  };
}

export function isBodyTerraformableOrElw(b: BodyRecord): boolean {
  if (b.category !== 'Planet') return false;
  const sub = (b.subType ?? '').toLowerCase();
  if (sub.includes('earthlike')) return true;
  return !!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable';
}

export function getTerraformableChildMoons(parent: BodyRecord, allBodies?: BodyRecord[]): BodyRecord[] {
  if (parent.category !== 'Planet' || !allBodies || allBodies.length === 0) return [];
  const childBaryIds = new Set<number>();
  for (const x of allBodies) {
    if (x.category === 'Barycenter' && x.parentBodyId === parent.bodyId) {
      childBaryIds.add(x.bodyId);
    }
  }
  const moons: BodyRecord[] = [];
  for (const x of allBodies) {
    if (x.category !== 'Planet' || x.bodyId === parent.bodyId) continue;
    const isChild =
      x.parentBodyId === parent.bodyId ||
      (x.parentBodyId !== null && x.parentBodyId !== undefined && childBaryIds.has(x.parentBodyId));
    if (isChild && isBodyTerraformableOrElw(x)) {
      moons.push(x);
    }
  }
  return moons;
}

export function getHostPlanetOfBody(b: BodyRecord, allBodies?: BodyRecord[]): BodyRecord | null {
  if (b.category !== 'Planet' || !allBodies || allBodies.length === 0) return null;
  if (b.parentBodyId === null || b.parentBodyId === undefined) return null;
  const direct = allBodies.find(x => x.bodyId === b.parentBodyId);
  if (!direct) return null;
  if (direct.category === 'Planet') return direct;
  if (direct.category === 'Barycenter' && direct.parentBodyId !== null && direct.parentBodyId !== undefined) {
    const grand = allBodies.find(x => x.bodyId === direct.parentBodyId);
    if (grand?.category === 'Planet') return grand;
  }
  return null;
}

const RARE_WD_CLASSES = new Set<string>(['DAV', 'DBV', 'DCV', 'DAZ', 'DBZ', 'DQ', 'DO', 'DOV', 'DAO']);

export function isUniqueNeutronStar(b: BodyRecord): boolean {
  if (b.category !== 'Star' || (b.subType ?? '').trim() !== 'N') return false;
  const hasTrueRing = (b.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
  if (hasTrueRing) return true;
  const absRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
  const tempK = b.surfaceTemperature ?? 0;
  const ageMy = b.ageMY ?? 9999;
  const massSol = b.mass ?? 0;
  // Millisecond pulsar (<= 50 ms / >= 20 Hz)
  if (absRot > 0 && absRot <= 0.05) return true;
  // McGill Magnetar regime
  if ((ageMy > 0 && ageMy <= 20 && absRot >= 1.5) || (absRot >= 3.5 && tempK >= 4_000_000) || absRot >= 6.0) return true;
  // Heavy TOV-regime neutron star (>= 1.40 M_sun)
  if (massSol >= 1.40) return true;
  // Ultra-hot (>= 10M K) or genuinely young (<= 50 MY) remnant
  if (tempK >= 10_000_000 || (ageMy > 0 && ageMy <= 50)) return true;
  return false;
}

export function isUniqueWhiteDwarf(b: BodyRecord): boolean {
  if (b.category !== 'Star') return false;
  const subUp = (b.subType ?? '').trim().toUpperCase();
  if (!subUp.startsWith('D')) return false;
  const hasTrueRing = (b.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
  if (hasTrueRing) return true;
  if (RARE_WD_CLASSES.has(subUp)) return true;
  const massSol = b.mass ?? 0;
  const tempK = b.surfaceTemperature ?? 0;
  const absRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
  // Near-Chandrasekhar massive WD (>= 1.15 M_sun)
  if (massSol >= 1.15) return true;
  // Scorching newborn WD (>= 30,000 K) or ancient crystallizing diamond-core WD (<= 4,200 K)
  if (tempK >= 30_000 || (tempK > 0 && tempK <= 4_200)) return true;
  // Rapid-spinning magnetized WD (<= 1 hour)
  if (absRot > 0 && absRot <= 3_600) return true;
  return false;
}

export function isUniqueBlackHole(b: BodyRecord, allBodies?: BodyRecord[]): boolean {
  if (b.category !== 'Star') return false;
  const sub = (b.subType ?? '').trim();
  if (sub !== 'H' && sub !== 'SupermassiveBlackHole') return false;
  if (sub === 'SupermassiveBlackHole') return true;
  const hasTrueRing = (b.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
  if (hasTrueRing) return true;
  const massSol = b.mass ?? 0;
  const ageMy = b.ageMY ?? 9999;
  const absRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
  // Extremal Kerr spinner (<= 2 ms -> near Thorne-Kerr horizon spin limit a* ~ 1)
  if (absRot > 0 && absRot <= 0.002) return true;
  // Heavyweight stellar BH (>= 15 M_sun) or Lower Mass-Gap / TOV-boundary BH (<= 2.65 M_sun)
  if (massSol >= 15 || (massSol > 0 && massSol <= 2.65)) return true;
  // Newborn black hole (<= 50 MY)
  if (ageMy > 0 && ageMy <= 50) return true;
  // Multi-Black-Hole system (>= 2 BHs in the same star system)
  if (allBodies && allBodies.filter(x => x.category === 'Star' && (x.subType === 'H' || x.subType === 'SupermassiveBlackHole')).length >= 2) {
    return true;
  }
  return false;
}

export function passesSnapMode(mode: AutoSnapRuleMode, body?: BodyRecord | null, allBodies?: BodyRecord[]): boolean {
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  if (mode === 'unique') {
    if (!body) return false;
    const sub = (body.subType ?? '').trim();
    const subUp = sub.toUpperCase();
    if (sub === 'H' || sub === 'SupermassiveBlackHole') return isUniqueBlackHole(body, allBodies);
    if (subUp === 'N') return isUniqueNeutronStar(body);
    if (subUp.startsWith('D')) return isUniqueWhiteDwarf(body);
    return true;
  }
  // first_discovery
  if (!body) return true;
  return Boolean(body.firstDiscoveredByCmdr || !body.wasDiscovered);
}

const COMPACT_RELATIVISTIC_PHENS = new Set<AstrophysicalPhenomenonKind>([
  'roche_overflow',
  'wind_fed_accretion',
  'gw_inspiral',
  'magnetar_field',
  'pulsar_wind_nebula',
  'spider_pulsar',
  'thorne_zytkow'
]);

const STELLAR_BINARY_PHENS = new Set<AstrophysicalPhenomenonKind>([
  'contact_binary',
  'colliding_wind',
  'tidal_teardrop',
  'wr_lbv_nebula',
  'agb_dust_shell',
  'circumbinary_disk',
  'common_envelope',
  'stellar_superflare',
  'periastron_heartbeat',
  'be_decretion_disk'
]);

const PLANETARY_EXTREME_PHENS = new Set<AstrophysicalPhenomenonKind>([
  'atmospheric_escape',
  'eyeball_world',
  'hot_jupiter_shift',
  'roche_disintegration',
  'magnetic_spi'
]);

export function getPhenomenonPolicyKey(kind: AstrophysicalPhenomenonKind): AutoSnapCategoryKey {
  if (COMPACT_RELATIVISTIC_PHENS.has(kind)) return 'phenomenaCompactRelativistic';
  if (STELLAR_BINARY_PHENS.has(kind)) return 'phenomenaStellarBinary';
  if (PLANETARY_EXTREME_PHENS.has(kind)) return 'phenomenaPlanetaryExtreme';
  return 'phenomenaPlanetaryCommon';
}

export function shouldAutoSnapPhenomenon(
  kind: AstrophysicalPhenomenonKind,
  defaultAutoSnap: boolean,
  leadBody: BodyRecord | null | undefined,
  policy: AutoSnapPolicy
): boolean {
  if (!policy.enabled) return false;
  const key = getPhenomenonPolicyKey(kind);
  const mode = policy[key];
  if (key === 'phenomenaPlanetaryCommon') {
    // Opt-in tier: only snaps if user explicitly turned phenomenaPlanetaryCommon ON!
    return passesSnapMode(mode, leadBody);
  }
  // For core phenomena tiers, respect the physics threshold (`defaultAutoSnap`) AND user policy
  return defaultAutoSnap && passesSnapMode(mode, leadBody);
}

export function shouldAutoSnapPersonalRecord(
  recordKey: string,
  body: BodyRecord | null | undefined,
  policy: AutoSnapPolicy
): boolean {
  if (!policy.enabled) return false;
  if (policy.skipFarthestFromSolRecord && recordKey === 'farthest_sol') return false;
  return passesSnapMode(policy.personalRecords, body);
}

export function shouldAutoSnapClusterOrPair(
  bodies: BodyRecord[],
  policy: AutoSnapPolicy
): boolean {
  if (!policy.enabled) return false;
  const mode = policy.stellarClustersAndBinaries;
  if (mode === 'off') return false;
  if (mode === 'always') return true;
  return bodies.some(b => Boolean(b.firstDiscoveredByCmdr || !b.wasDiscovered));
}

export function shouldAutoSnapRingBlueprint(
  body: BodyRecord,
  policy: AutoSnapPolicy
): boolean {
  if (!policy.enabled) return false;
  return passesSnapMode(policy.ringResourceBlueprints, body);
}

/**
 * Evaluates whether a scanned body should auto-snap under the user's AutoSnapPolicy.
 * Returns { allowed, forcedByPolicy } where forcedByPolicy is true for opt-in categories
 * (e.g. standard Terraformable HMC or Non-Terra Water Worlds) that classifyNotableBody
 * normally leaves non-notable by default.
 */
export function evaluateBodyAutoSnapPolicy(
  b: BodyRecord,
  allBodies: BodyRecord[],
  policy: AutoSnapPolicy,
  opts?: { reasonHint?: string; recordBadgeKey?: string }
): { allowed: boolean; forcedByPolicy: boolean; matchedKey?: AutoSnapCategoryKey } {
  if (!policy.enabled) return { allowed: false, forcedByPolicy: false };

  if (opts?.recordBadgeKey) {
    if (shouldAutoSnapPersonalRecord(opts.recordBadgeKey, b, policy)) {
      return { allowed: true, forcedByPolicy: false, matchedKey: 'personalRecords' };
    }
    return { allowed: false, forcedByPolicy: false };
  }

  const hint = opts?.reasonHint ?? '';
  if (
    hint.startsWith('CONTACT BINARY:') ||
    hint.startsWith('NEAR-CONTACT ROCHE BINARY:') ||
    hint.startsWith('TIGHT STAR CLUSTER:') ||
    hint.startsWith('CLOSE EXOTIC BINARY:') ||
    hint.startsWith('CLOSE BINARY STARS:') ||
    hint.startsWith('MULTI-EXOTIC STARS:') ||
    hint.startsWith('BINARY PAIR:') ||
    hint.startsWith('DOUBLE-BINARY WORLDS:') ||
    hint.startsWith('TRINARY WORLDS:')
  ) {
    return {
      allowed: passesSnapMode(policy.stellarClustersAndBinaries, b),
      forcedByPolicy: false,
      matchedKey: 'stellarClustersAndBinaries'
    };
  }

  const sub = b.subType ?? '';
  const subLower = sub.toLowerCase();
  const isStar = b.category === 'Star';
  const isPlanet = b.category === 'Planet';
  const isTerra = !!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable';
  const hasTrueRing = (b.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));

  if (isStar) {
    if (sub === 'H' || sub === 'SupermassiveBlackHole') {
      return { allowed: passesSnapMode(policy.blackHoles, b, allBodies), forcedByPolicy: false, matchedKey: 'blackHoles' };
    }
    if (sub === 'N') {
      return { allowed: passesSnapMode(policy.neutronStars, b, allBodies), forcedByPolicy: false, matchedKey: 'neutronStars' };
    }
    if (/^D/i.test(sub)) {
      return { allowed: passesSnapMode(policy.whiteDwarfs, b, allBodies), forcedByPolicy: false, matchedKey: 'whiteDwarfs' };
    }
    const lumUp = (b.luminosity ?? '').trim().toUpperCase();
    const rSol = b.radius && b.radius > 0 ? b.radius / 696_340_000 : 0;
    const isBrownDwarf = /^(L|T|Y)$/i.test(sub);
    const maxStarRingOuterM = hasTrueRing
      ? (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name)).reduce((m, r) => Math.max(m, r.outerRad), 0)
      : 0;
    const isRingedTrueStar = hasTrueRing && (!isBrownDwarf || maxStarRingOuterM >= 2_000_000_000);
    const isSupergiant =
      subLower.includes('supergiant') ||
      (lumUp.startsWith('I') && !lumUp.startsWith('IV') && !lumUp.startsWith('III') && !lumUp.startsWith('II')) ||
      rSol >= 25;
    const oblate = computeHydrostaticOblateness(b);
    if (
      /^W/i.test(sub) ||
      subLower === 'aebe' ||
      /^C/i.test(sub) ||
      sub === 'MS' ||
      sub === 'S' ||
      sub.toUpperCase() === 'O' ||
      isSupergiant ||
      (b.surfaceTemperature ?? 0) >= 30000 ||
      isRingedTrueStar ||
      oblate >= 0.14
    ) {
      return {
        allowed: passesSnapMode(policy.supergiantsAndExotics, b),
        forcedByPolicy: false,
        matchedKey: 'supergiantsAndExotics'
      };
    }
    return { allowed: false, forcedByPolicy: false };
  }

  if (!isPlanet) return { allowed: false, forcedByPolicy: false };

  const isElw = subLower.includes('earthlike');
  const isWw = subLower.includes('water world');
  const isAmmonia = subLower.includes('ammonia world');
  const isRocky = subLower === 'rocky body' || (subLower.includes('rocky body') && !subLower.includes('ice'));
  const isHmc = subLower.includes('high metal content');
  const isGasGiant = subLower.includes('gas giant') || subLower.includes('water giant');

  // 1) ULTRA-RARE Double-Terraformable Planet + Moon pair (checked first so it works even if standalone WW/HMC is OFF!)
  const terraChildMoons = isBodyTerraformableOrElw(b) ? getTerraformableChildMoons(b, allBodies) : [];
  const hostPlanet = getHostPlanetOfBody(b, allBodies);
  const isTerraMoonOfTerra = isBodyTerraformableOrElw(b) && !!hostPlanet && isBodyTerraformableOrElw(hostPlanet);
  if ((terraChildMoons.length > 0 || isTerraMoonOfTerra) && passesSnapMode(policy.doubleTerraformablePairs, b)) {
    return { allowed: true, forcedByPolicy: false, matchedKey: 'doubleTerraformablePairs' };
  }

  // 2) Rare / Habitable World classes
  if (isElw && passesSnapMode(policy.earthLikeWorlds, b)) {
    return { allowed: true, forcedByPolicy: false, matchedKey: 'earthLikeWorlds' };
  }
  if (isAmmonia && passesSnapMode(policy.ammoniaWorlds, b)) {
    return { allowed: true, forcedByPolicy: false, matchedKey: 'ammoniaWorlds' };
  }
  if (isRocky && isTerra && passesSnapMode(policy.terraformableRockyWorlds, b)) {
    return { allowed: true, forcedByPolicy: false, matchedKey: 'terraformableRockyWorlds' };
  }
  if (isWw) {
    const pressureAtm = (b.surfacePressure ?? 0) / 101_325;
    const isSupercritWw = (b.surfaceTemperature ?? 0) >= 647 && pressureAtm >= 50;
    if ((isTerra || hasTrueRing || !!hostPlanet || isSupercritWw) && passesSnapMode(policy.terraformableWaterWorlds, b)) {
      return { allowed: true, forcedByPolicy: false, matchedKey: 'terraformableWaterWorlds' };
    }
    if (!isTerra && !hasTrueRing && !hostPlanet && !isSupercritWw && passesSnapMode(policy.nonTerraWaterWorlds, b)) {
      return { allowed: true, forcedByPolicy: true, matchedKey: 'nonTerraWaterWorlds' };
    }
  }

  // 3) Planetary & Orbital Freaks (Ringed Terra/Landable, Mega-Rings, Shepherd/Speed Moons, High-G, Ecc/Inc, Hyper-Spin, Rare Giants)
  const gEarth = b.landable && b.surfaceGravity ? b.surfaceGravity / 9.80665 : 0;
  const maxRingOuterM = hasTrueRing
    ? (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name)).reduce((m, r) => Math.max(m, r.outerRad), 0)
    : 0;
  const isMegaRing = isGasGiant && maxRingOuterM >= 2_000_000_000;
  const isRoastingGiant = isGasGiant && (b.surfaceTemperature ?? 0) >= 2000;
  const isRareGiant =
    subLower.includes('water giant') ||
    subLower.includes('helium') ||
    (subLower.includes('class v gas') && (b.surfaceTemperature ?? 0) >= 1400);
  const isSuperRadiusLandable = b.landable && (b.radius ?? 0) >= 12_000_000;
  const isTinyPotatoMoon = b.landable && (b.radius ?? 0) > 0 && (b.radius ?? 0) <= 280_000;
  const isStellarTempWorld = !isGasGiant && (b.surfaceTemperature ?? 0) >= 5_000;
  const absRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
  const isHyperSpin = absRot >= 10 && absRot <= 900;
  const absOrb = b.orbitalPeriod !== null && b.orbitalPeriod !== undefined ? Math.abs(b.orbitalPeriod) : 0;
  const isSpeedMoon = !!hostPlanet && absOrb > 60 && absOrb <= 21_600;
  const isShepherdMoon =
    !!hostPlanet &&
    !!b.semiMajorAxis &&
    b.semiMajorAxis > 0 &&
    (hostPlanet.rings ?? [])
      .filter(r => !/\bbelt\b/i.test(r.name) && r.outerRad > r.innerRad)
      .some(r => b.semiMajorAxis! >= r.innerRad * 0.88 && b.semiMajorAxis! <= r.outerRad * 1.15);
  const directMoonCount = allBodies.filter(
    x => x.category === 'Planet' && x.bodyId !== b.bodyId && x.parentBodyId === b.bodyId
  ).length;
  const isRichMoonSystem = isGasGiant ? directMoonCount >= 10 : directMoonCount >= 5;
  const isFreak =
    isMegaRing ||
    isRoastingGiant ||
    isRareGiant ||
    isSuperRadiusLandable ||
    isTinyPotatoMoon ||
    isStellarTempWorld ||
    isHyperSpin ||
    isSpeedMoon ||
    isShepherdMoon ||
    isRichMoonSystem ||
    (hasTrueRing && (isTerra || b.landable)) ||
    gEarth >= 3.0 ||
    (b.eccentricity ?? 0) >= 0.70;

  if (isFreak && passesSnapMode(policy.planetaryFreaks, b)) {
    return { allowed: true, forcedByPolicy: false, matchedKey: 'planetaryFreaks' };
  }

  // 4) Opt-in Standard Terraformable HMC
  if (isHmc && isTerra && passesSnapMode(policy.terraformableHmcWorlds, b)) {
    return { allowed: true, forcedByPolicy: true, matchedKey: 'terraformableHmcWorlds' };
  }

  return { allowed: false, forcedByPolicy: false };
}
