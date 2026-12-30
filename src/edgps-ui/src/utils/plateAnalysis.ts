import { formatCredits, type BodyRecord } from '../types';
import { computeHydrostaticOblateness } from './astrophysicsPresets';
import {
  detectAstrophysicalInteractions,
  groupPhenomenaBySpot,
  type AstrophysicalInteraction
} from './astrophysicsInteractions';
import {
  AU_METERS,
  EARTH_RADIUS_M,
  LIGHT_SECOND_M,
  SOLAR_RADIUS_M,
  findHostStarAndInsolation,
  formatDurationShort
} from './platePrimitives';

export interface PersonalRecordBadge {
  key: string;
  title: string;
  value: string;
}

export interface NotableBodyAnalysis {
  isNotable: boolean;
  isFreakOfNature: boolean;
  frameMode: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey';
  moonCount: number;
  headline: string;
  tags: string[];
  whyInteresting: string;
  metrics: { label: string; value: string }[];
  companionBody?: BodyRecord | null;
  phenomenon?: AstrophysicalInteraction | null;
  coPhenomena?: AstrophysicalInteraction[];
}

export interface RingBlueprintAnchors {
  planetCenter: { u: number; v: number };
  northPole: { u: number; v: number };
  southPole: { u: number; v: number };
  lowerRightLimb: { u: number; v: number };
  ringBands: { label: string; u: number; v: number }[];
  hotspots: { label: string; isTritium: boolean; u: number; v: number }[];
}

export interface PhenomenonBlueprintAnchor {
  id: string;
  u: number;
  v: number;
}

export interface PhenomenonInsetCapture {
  bodyId: number;
  headerLabel: string;
  zoomBadge?: string;
  phenomenonIds: string[];
  sourceUv: { u: number; v: number };
  accentHex: string;
  canvas: HTMLCanvasElement;
}

export interface MultiWorldInsetCapture {
  bodyIds: number[];
  headerLabel: string;
  subLabel: string;
  zoomBadge: string;
  sourceUv: { u: number; v: number };
  accentHex: string;
  canvas: HTMLCanvasElement;
}

export interface MultiWorldCalloutAnchor {
  bodyId: number;
  shortTag: string;
  subLabel: string;
  accentHex: string;
  u: number;
  v: number;
}

export interface MultiWorldBundleData {
  kind: 'trinary' | 'double_binary' | 'binary_pair' | 'double_terra';
  architectureLabel: string;
  primaryBodies: BodyRecord[];
  moonCountsByBodyId: Record<number, number>;
  barycenterPairs: [number, number][];
  anchors: MultiWorldCalloutAnchor[];
  insets: MultiWorldInsetCapture[];
}

export interface NasaPlateMetadata {
  systemName: string;
  systemDisplayName: string;
  distanceFromSol: number | null;
  body: BodyRecord;
  allBodies?: BodyRecord[];
  dataSource?: 'local' | 'spansh' | 'edsm' | 'hybrid';
  analysis: NotableBodyAnalysis;
  commanderName: string;
  shipName: string;
  recordBadge?: PersonalRecordBadge | null;
  captureScaleMode?: 'log' | 'true_au' | 'true_1to1';
  ringBlueprintAnchors?: RingBlueprintAnchors | null;
  phenomenonBlueprintAnchors?: PhenomenonBlueprintAnchor[] | null;
  phenomenonInsetCaptures?: PhenomenonInsetCapture[] | null;
  multiWorldBundle?: MultiWorldBundleData | null;
  timestampIso?: string;
}

export function classifyNotableBody(
  b: BodyRecord,
  allBodies?: BodyRecord[],
  reasonHint?: string,
  recordBadge?: PersonalRecordBadge | null,
  forceFrameMode?: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey'
): NotableBodyAnalysis {
  const tags: string[] = [];
  const reasons: string[] = [];
  let notable = false;
  let freak = false;

  const sub = b.subType ?? '';
  const subLower = sub.toLowerCase();
  const isStar = b.category === 'Star';
  const isPlanet = b.category === 'Planet';
  const isGasGiant = subLower.includes('gas giant') || subLower.includes('water giant');
  const isTerra = !!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable';
  const hasTrueRing = (b.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));

  // Count child moons orbiting this planet (direct children + moon-pair barycenter children)
  // AND detect ultra-rare Double-Terraformable Planet + Terraformable Moon pairs!
  let moonCount = 0;
  const terraChildMoons: BodyRecord[] = [];
  if (isPlanet && allBodies && allBodies.length > 0) {
    const childBaryIds = new Set<number>();
    for (const x of allBodies) {
      if (x.category === 'Barycenter' && x.parentBodyId === b.bodyId) {
        childBaryIds.add(x.bodyId);
      }
    }
    for (const x of allBodies) {
      if (x.category === 'Planet' && x.bodyId !== b.bodyId) {
        if (x.parentBodyId === b.bodyId || (x.parentBodyId !== null && x.parentBodyId !== undefined && childBaryIds.has(x.parentBodyId))) {
          moonCount++;
          const xSub = (x.subType ?? '').toLowerCase();
          const xTerra = xSub.includes('earthlike') || (!!x.terraformState && x.terraformState.toLowerCase() !== 'not terraformable');
          if (xTerra) terraChildMoons.push(x);
        }
      }
    }
  }
  const hasDoubleTerraPair = isPlanet && (isTerra || subLower.includes('earthlike')) && terraChildMoons.length > 0;
  const recKey = recordBadge?.key ?? '';
  const moonRecordHint = recKey === 'most_moons' || (!!reasonHint && /moon/i.test(reasonHint));

  let matchedPhenomenon: AstrophysicalInteraction | null = null;
  let coPhenomena: AstrophysicalInteraction[] = [];
  let companionBody: BodyRecord | null = null;

  if (recordBadge) {
    notable = true;
    freak = true;
    tags.push(`🏆 ${recordBadge.title}`);
    reasons.push(`New Personal Career Record — ${recordBadge.title}: ${recordBadge.value}.`);
  } else if (reasonHint && reasonHint.startsWith('PHENOMENON:')) {
    const phenId = reasonHint.slice('PHENOMENON:'.length).trim();
    const allInteractions = allBodies ? detectAstrophysicalInteractions(allBodies) : [];
    const spotGroups = groupPhenomenaBySpot(allInteractions);
    const matchedSpot = spotGroups.find(g => g.items.some(p => p.id === phenId)) ?? null;
    matchedPhenomenon = matchedSpot?.lead ?? allInteractions.find(p => p.id === phenId) ?? null;
    if (matchedPhenomenon) {
      coPhenomena = matchedSpot ? matchedSpot.items.filter(p => p.id !== matchedPhenomenon!.id) : [];
      notable = true;
      freak = true;
      tags.push(matchedPhenomenon.badge);
      for (const co of coPhenomena) {
        if (!tags.includes(co.badge)) tags.push(co.badge);
      }
      const allSpotItems = [matchedPhenomenon, ...coPhenomena];
      const hasTheo = allSpotItems.some(p => p.isTheoretical);
      const hasReal = allSpotItems.some(p => !p.isTheoretical);
      tags.push(
        hasTheo && hasReal
          ? 'SYNTHETIC + THEORETICAL'
          : hasTheo
            ? 'THEORETICAL ASTROPHYSICS'
            : 'SYNTHETIC ASTROPHYSICS'
      );
      reasons.push(matchedPhenomenon.summary);
      const isPlanetSoloPhen =
        matchedPhenomenon.kind === 'atmospheric_escape' ||
        matchedPhenomenon.kind === 'planetary_bow_shock' ||
        matchedPhenomenon.kind === 'hot_jupiter_shift' ||
        matchedPhenomenon.kind === 'eyeball_world' ||
        matchedPhenomenon.kind === 'cryo_plume' ||
        matchedPhenomenon.kind === 'trojan_clouds' ||
        matchedPhenomenon.kind === 'planetary_aurora' ||
        (matchedPhenomenon.kind === 'periastron_heartbeat' && matchedPhenomenon.secondaryBody.category === 'Planet');
      if (!isPlanetSoloPhen && !matchedPhenomenon.isSingleBody) {
        companionBody =
          matchedPhenomenon.primaryId === b.bodyId
            ? matchedPhenomenon.secondaryBody
            : matchedPhenomenon.primaryBody;
      }
    }
  } else if (reasonHint && reasonHint.startsWith('BINARY PAIR:')) {
    notable = true;
    freak = true;
    tags.push('👑 BUNDLED BINARY PAIR');
    reasons.push(`Co-orbital notable worlds framed together at 1:1 scale — ${reasonHint.slice('BINARY PAIR:'.length).trim()}.`);
    if (allBodies && b.parentBodyId !== null && b.parentBodyId !== undefined) {
      companionBody =
        allBodies.find(x => x.category === 'Planet' && x.bodyId !== b.bodyId && x.parentBodyId === b.parentBodyId) ?? null;
    }
  } else if (reasonHint && reasonHint.startsWith('DOUBLE-BINARY WORLDS:')) {
    notable = true;
    freak = true;
    tags.push('👑 DOUBLE-BINARY WORLDS');
    reasons.push(`Rare hierarchical quadruple planetary dance (A+B)+(C+D) — ${reasonHint.slice('DOUBLE-BINARY WORLDS:'.length).trim()}.`);
    if (allBodies && b.parentBodyId !== null && b.parentBodyId !== undefined) {
      companionBody =
        allBodies.find(x => x.category === 'Planet' && x.bodyId !== b.bodyId && x.parentBodyId === b.parentBodyId) ?? null;
    }
  } else if (reasonHint && reasonHint.startsWith('TRINARY WORLDS:')) {
    notable = true;
    freak = true;
    tags.push('👑 TRINARY WORLDS');
    reasons.push(`Rare hierarchical 3-world nested barycenter system (A+B)+C — ${reasonHint.slice('TRINARY WORLDS:'.length).trim()}.`);
    if (allBodies && b.parentBodyId !== null && b.parentBodyId !== undefined) {
      companionBody =
        allBodies.find(x => x.category === 'Planet' && x.bodyId !== b.bodyId && x.parentBodyId === b.parentBodyId) ?? null;
    }
  } else if (reasonHint && reasonHint.startsWith('MULTI-EXOTIC STARS:')) {
    notable = true;
    freak = true;
    tags.push('👑 MULTI-EXOTIC SYSTEM');
    reasons.push(`Rare multi-exotic stellar system — ${reasonHint.slice('MULTI-EXOTIC STARS:'.length).trim()}.`);
  } else if (reasonHint && reasonHint.startsWith('CONTACT BINARY:')) {
    notable = true;
    freak = true;
    tags.push('👑 CONTACT BINARY');
    reasons.push(`Ultra-tight "kissing" contact binary stars skimming photospheres — ${reasonHint.slice('CONTACT BINARY:'.length).trim()}.`);
  } else if (reasonHint && reasonHint.startsWith('NEAR-CONTACT ROCHE BINARY:')) {
    notable = true;
    freak = true;
    tags.push('👑 NEAR-CONTACT BINARY');
    reasons.push(`Near-contact Roche-lobe binary stars locked in tight tidal orbit — ${reasonHint.slice('NEAR-CONTACT ROCHE BINARY:'.length).trim()}.`);
  } else if (reasonHint && reasonHint.startsWith('TIGHT STAR CLUSTER:')) {
    notable = true;
    freak = true;
    const isQuad = /4\+|quad|4 stars|5 stars|6 stars/i.test(reasonHint);
    tags.push(isQuad ? '👑 TIGHT QUAD+ STARS' : '👑 TIGHT TRINARY STARS');
    reasons.push(`Spicy close-quarters multi-star arrival cluster — ${reasonHint.slice('TIGHT STAR CLUSTER:'.length).trim()}.`);
  } else if (reasonHint && reasonHint.startsWith('CLOSE EXOTIC BINARY:')) {
    notable = true;
    freak = true;
    tags.push('👑 CLOSE EXOTIC BINARY');
    reasons.push(`Extreme-proximity exotic stellar binary locked in rapid orbit — ${reasonHint.slice('CLOSE EXOTIC BINARY:'.length).trim()}.`);
  } else if (reasonHint && reasonHint.startsWith('CLOSE BINARY STARS:')) {
    notable = true;
    tags.push('CLOSE BINARY STARS');
    reasons.push(`Tightly orbiting binary star pair at true 1:1 scale — ${reasonHint.slice('CLOSE BINARY STARS:'.length).trim()}.`);
  }

  if (isStar) {
    const lumUp = (b.luminosity ?? '').trim().toUpperCase();
    const rSol = b.radius && b.radius > 0 ? b.radius / SOLAR_RADIUS_M : 0;
    const isSupergiant =
      subLower.includes('supergiant') ||
      (lumUp.startsWith('I') && !lumUp.startsWith('IV') && !lumUp.startsWith('III') && !lumUp.startsWith('II')) ||
      rSol >= 25;
    const oblate = computeHydrostaticOblateness(b);
    const isExoticRemnant =
      sub === 'H' || sub === 'SupermassiveBlackHole' || sub === 'N' || /^D/i.test(sub);

    if (sub === 'H' || sub === 'SupermassiveBlackHole') {
      notable = true; freak = true;
      const bhMass = b.mass ?? 0;
      const bhAgeMy = b.ageMY ?? 9999;
      const bhRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
      const bhCount = (allBodies ?? []).filter(
        x => x.category === 'Star' && (x.subType === 'H' || x.subType === 'SupermassiveBlackHole')
      ).length;
      const bhTraits: string[] = [];

      if (sub === 'SupermassiveBlackHole') {
        tags.push('👑 SUPERMASSIVE BH');
      } else if (bhRot > 0 && bhRot <= 0.002) {
        const ms = bhRot * 1000;
        const hz = Math.round(1 / bhRot);
        tags.push(`⚡ EXTREMAL KERR BH (${ms.toFixed(2)}ms)`);
        bhTraits.push(`near-extremal Kerr frame-dragging spin (${ms.toFixed(2)} ms / ${hz.toLocaleString()} Hz)`);
      } else if (bhMass >= 15) {
        tags.push(`👑 HEAVYWEIGHT ${bhMass.toFixed(1)} M☉ BH`);
        bhTraits.push(`massive ${bhMass.toFixed(2)} M☉ gravitational singularity`);
      } else if (bhMass > 0 && bhMass <= 2.65) {
        tags.push(`💎 MASS-GAP ${bhMass.toFixed(2)} M☉ BH`);
        bhTraits.push(`featherweight ${bhMass.toFixed(2)} M☉ Tolman–Oppenheimer–Volkoff mass-gap black hole`);
      } else if (bhAgeMy > 0 && bhAgeMy <= 50) {
        tags.push(`🔥 NEWBORN ${Math.round(bhAgeMy)} MY BH`);
        bhTraits.push(`newly collapsed ${Math.round(bhAgeMy)} MY core-collapse black hole`);
      } else {
        tags.push('BLACK HOLE');
      }

      // Secondary notable BH badges (stack cleanly if a BH has multiple standout traits!)
      if (sub !== 'SupermassiveBlackHole') {
        if (bhMass >= 15 && !tags.some(t => t.includes('HEAVYWEIGHT'))) {
          tags.push(`👑 ${bhMass.toFixed(1)} M☉ HEAVYWEIGHT`);
          bhTraits.push(`${bhMass.toFixed(1)} M☉ heavyweight mass`);
        } else if (bhMass > 0 && bhMass <= 2.65 && !tags.some(t => t.includes('MASS-GAP'))) {
          tags.push(`💎 ${bhMass.toFixed(2)} M☉ MASS-GAP`);
          bhTraits.push(`${bhMass.toFixed(2)} M☉ mass-gap boundary`);
        }
        if (bhAgeMy > 0 && bhAgeMy <= 50 && !tags.some(t => t.includes('NEWBORN'))) {
          tags.push(`🔥 NEWBORN ${Math.round(bhAgeMy)} MY`);
          bhTraits.push(`${Math.round(bhAgeMy)} MY newborn age`);
        }
      }
      if (bhCount >= 2) {
        tags.push(`👑 ${bhCount}× MULTI-BH SYSTEM`);
        bhTraits.push(`member of a ${bhCount}-black-hole system`);
      }
      if (hasTrueRing) {
        tags.push('👑 RINGED BLACK HOLE');
        bhTraits.push('encircled by a planetary ring system');
      }

      reasons.push(
        bhTraits.length > 0
          ? `Gravitational singularity warping spacetime with an Einstein ring — ${bhTraits.join(', ')}.`
          : 'Gravitational singularity warping spacetime with an Einstein ring.'
      );
    } else if (sub === 'N') {
      notable = true; freak = true;
      const absRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
      const nTempK = b.surfaceTemperature ?? 0;
      const nAgeMy = b.ageMY ?? 9999;
      const nMass = b.mass ?? 0;
      if (absRot > 0 && absRot <= 0.05) {
        const hz = Math.round(1 / absRot);
        tags.push(`⚡ ${hz} Hz MILLISECOND PULSAR`);
        reasons.push(`Ultra-rapid millisecond pulsar spinning at ${hz} Hz (${(absRot * 1000).toFixed(1)} ms period) — FSD supercharge capable.`);
      } else if ((nAgeMy > 0 && nAgeMy <= 20 && absRot >= 1.5) || (absRot >= 3.5 && nTempK >= 4_000_000) || absRot >= 6.0) {
        tags.push('👑 MAGNETAR');
        reasons.push(`Slow magnetically-braked neutron star (${absRot.toFixed(2)}s spin, ${(nTempK / 1e6).toFixed(2)}M K crust) in the McGill Magnetar regime.`);
      } else if (nMass >= 1.40) {
        tags.push(`⚡ HEAVY ${nMass.toFixed(2)} M☉ NEUTRON`);
        reasons.push(`Unusually massive ${nMass.toFixed(2)} M☉ neutron star compressed to ${b.radius ? (b.radius / 1000).toFixed(1) : '?'} km radius.`);
      } else if (nTempK >= 10_000_000) {
        tags.push(`🔥 ${(nTempK / 1e6).toFixed(1)}M K ULTRA-HOT NEUTRON`);
        reasons.push(`Blistering ${(nTempK / 1e6).toFixed(2)}M K X-ray hot neutron remnant.`);
      } else {
        tags.push('NEUTRON STAR');
        reasons.push('Degenerate relativistic stellar remnant (FSD supercharge capable).');
      }
    } else if (/^W/i.test(sub)) {
      notable = true; freak = true;
      tags.push('WOLF-RAYET STAR');
      reasons.push('Rare evolved massive star with intense stellar winds.');
    } else if (sub.toLowerCase() === 'aebe') {
      notable = true; freak = true;
      tags.push('HERBIG AE/BE');
      reasons.push('Young pre-main-sequence protostar.');
    } else if (/^C/i.test(sub) || sub === 'MS' || sub === 'S') {
      notable = true; freak = true;
      tags.push('CARBON STAR');
      reasons.push('Rare carbon-rich luminous giant star.');
    } else if (sub.toUpperCase() === 'O') {
      notable = true; freak = true;
      tags.push('CLASS O SUPERGIANT');
      reasons.push('Extreme-luminosity blue supergiant.');
    } else if (/^D/i.test(sub)) {
      notable = true; freak = true;
      const subUpWd = sub.trim().toUpperCase();
      const wdMass = b.mass ?? 0;
      const wdTemp = b.surfaceTemperature ?? 0;
      const wdRot = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? Math.abs(b.rotationPeriod) : 0;
      if (subUpWd === 'DAV' || subUpWd === 'DBV' || subUpWd === 'DCV') {
        tags.push(`💎 PULSATING ${subUpWd} WHITE DWARF`);
        reasons.push(`Rare non-radial g-mode pulsating (${subUpWd}) degenerate white dwarf.`);
      } else if (subUpWd === 'DAZ' || subUpWd === 'DBZ') {
        tags.push(`💎 METAL-POLLUTED ${subUpWd} WD`);
        reasons.push(`Rare metal-polluted ${subUpWd} white dwarf actively accreting shredded planetary debris.`);
      } else if (subUpWd === 'DQ') {
        tags.push('💎 CARBON DQ WHITE DWARF');
        reasons.push('Rare carbon-dredge-up DQ white dwarf with carbon molecular Swan bands.');
      } else if (subUpWd === 'DO' || subUpWd === 'DOV' || subUpWd === 'DAO') {
        tags.push(`💎 ULTRA-HOT ${subUpWd} WHITE DWARF`);
        reasons.push(`Rare ionized-helium ${subUpWd} newly exposed white dwarf core.`);
      } else if (wdMass >= 1.15) {
        tags.push(`👑 ${wdMass.toFixed(2)} M☉ CHANDRASEKHAR WD`);
        reasons.push(`Extreme near-Chandrasekhar ${wdMass.toFixed(2)} M☉ massive white dwarf (Type Ia progenitor regime).`);
      } else if (wdTemp >= 30_000) {
        tags.push(`🔥 ${Math.round(wdTemp).toLocaleString()} K NEWBORN WD`);
        reasons.push(`Scorching newly exposed ${Math.round(wdTemp).toLocaleString()} K white dwarf core.`);
      } else if (wdTemp > 0 && wdTemp <= 4_200) {
        tags.push(`💎 CRYSTALLIZING ${Math.round(wdTemp).toLocaleString()} K WD`);
        reasons.push(`Ancient ${Math.round(wdTemp).toLocaleString()} K white dwarf cooling into a crystallized carbon-oxygen diamond core.`);
      } else if (wdRot > 0 && wdRot <= 3_600) {
        tags.push(`⚡ ${(wdRot / 60).toFixed(0)}m RAPID-SPIN WD`);
        reasons.push(`Ultra-fast magnetized white dwarf spinning once every ${(wdRot / 60).toFixed(1)} minutes.`);
      } else {
        tags.push('WHITE DWARF');
        reasons.push('Compact electron-degenerate stellar core with twin synchrotron jets.');
      }
    } else if (isSupergiant) {
      notable = true; freak = true;
      tags.push(rSol >= 25 ? `SUPERGIANT ${rSol.toFixed(0)} R☉` : 'SUPERGIANT STAR');
      reasons.push(`Colossal evolved supergiant star spanning ${rSol >= 1 ? `${rSol.toFixed(1)} solar radii` : 'vast stellar scale'}.`);
    } else if (b.surfaceTemperature && b.surfaceTemperature >= 30000) {
      notable = true; freak = true;
      tags.push(`SCORCHING ${Math.round(b.surfaceTemperature).toLocaleString()}K`);
      reasons.push(`Ultra-hot ${Math.round(b.surfaceTemperature).toLocaleString()} K luminous blue star.`);
    }

    const isBrownDwarfStar = /^(L|T|Y)$/i.test(sub);
    const maxStarRingM = hasTrueRing
      ? (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name)).reduce((m, r) => Math.max(m, r.outerRad), 0)
      : 0;
    if (hasTrueRing && (!isBrownDwarfStar || maxStarRingM >= 2_000_000_000)) {
      notable = true; freak = true;
      tags.unshift(isExoticRemnant ? '👑 RINGED REMNANT' : isBrownDwarfStar ? '👑 MEGA-RING BROWN DWARF' : 'RINGED STAR');
      reasons.unshift(
        isExoticRemnant
          ? 'HOLY GRAIL — Compact stellar remnant encircled by a true planetary ring system!'
          : isBrownDwarfStar
            ? 'Colossal multi-million-km ring system encircling a brown dwarf!'
            : 'Rare stellar body encircled by a true planetary-style ring system.'
      );
    }
    if (oblate >= 0.14) {
      notable = true; freak = true;
      tags.push(`OBLATE f=${oblate.toFixed(2)}`);
      reasons.push('Extreme rapid-spinning star visibly flattened by centrifugal force.');
    }
  } else if (isPlanet) {
    const byId = allBodies && allBodies.length > 0 ? new Map<number, BodyRecord>(allBodies.map(x => [x.bodyId, x])) : null;
    const directParent = byId && b.parentBodyId !== null && b.parentBodyId !== undefined ? byId.get(b.parentBodyId) : undefined;
    // Resolve host planet if this body is a moon (either directly orbiting a Planet or a moon-pair Barycenter of a Planet)
    const hostPlanet: BodyRecord | undefined =
      directParent?.category === 'Planet'
        ? directParent
        : directParent?.category === 'Barycenter' && directParent.parentBodyId !== null && directParent.parentBodyId !== undefined
          ? (byId?.get(directParent.parentBodyId)?.category === 'Planet' ? byId?.get(directParent.parentBodyId) : undefined)
          : undefined;
    const isMoon = !!hostPlanet;

    const isElw = subLower.includes('earthlike');
    const isAmmonia = subLower.includes('ammonia world');
    const isWaterWorld = subLower.includes('water world');
    const isRockyBody = subLower === 'rocky body' || (subLower.includes('rocky body') && !subLower.includes('ice'));
    const pressureAtm = (b.surfacePressure ?? 0) / 101_325;
    const isSupercritSteamWw = isWaterWorld && (b.surfaceTemperature ?? 0) >= 647 && pressureAtm >= 50;

    // Check for Binary ELW / Binary Water Worlds sharing a non-star Barycenter!
    let hasRareBinaryPartner = false;
    if ((isElw || isWaterWorld) && directParent?.category === 'Barycenter' && allBodies) {
      hasRareBinaryPartner = allBodies.some(
        x =>
          x.bodyId !== b.bodyId &&
          x.category === 'Planet' &&
          x.parentBodyId === directParent.bodyId &&
          ((isElw && (x.subType ?? '').toLowerCase().includes('earthlike')) ||
            (isWaterWorld && (x.subType ?? '').toLowerCase().includes('water world')))
      );
    }

    let isRareClass = false;
    if (isElw) {
      notable = true; isRareClass = true;
      if (hasTrueRing) {
        freak = true;
        tags.push('👑 RINGED ELW');
        reasons.push('HOLY GRAIL — Ringed Earth-Like World with a temperate biosphere beneath planetary rings!');
      } else if (isMoon) {
        freak = true;
        tags.push('👑 ELW MOON');
        reasons.push(`HOLY GRAIL — Earth-Like Moon orbiting ${hostPlanet.displaySuffix || hostPlanet.displayName}!`);
      } else if (hasRareBinaryPartner) {
        freak = true;
        tags.push('👑 BINARY ELW');
        reasons.push('HOLY GRAIL — Co-orbital binary Earth-Like World pair locked in mutual orbit!');
      } else {
        tags.push('EARTH-LIKE WORLD');
        reasons.push('Temperate oxygen-nitrogen biosphere capable of supporting complex life.');
      }
    } else if (isAmmonia) {
      notable = true; isRareClass = true;
      if (hasTrueRing) freak = true;
      tags.push(hasTrueRing ? '👑 RINGED AMMONIA WORLD' : 'AMMONIA WORLD');
      reasons.push(hasTrueRing ? 'Rare ringed ammonia-based ocean & biosphere world.' : 'Exotic ammonia-based ocean & biosphere chemistry.');
    } else if (isWaterWorld && (isTerra || hasTrueRing || isMoon || hasRareBinaryPartner || isSupercritSteamWw)) {
      notable = true; isRareClass = true;
      if (hasRareBinaryPartner) {
        freak = true;
        tags.push('👑 BINARY WATER WORLD');
        reasons.push('Rare co-orbital binary ocean worlds dancing around a shared barycenter.');
      } else if (hasTrueRing && isTerra) {
        freak = true;
        tags.push('👑 RINGED TERRAFORMABLE WW');
        reasons.push('Rare ringed terraformable ocean world within the habitable zone!');
      } else if (isSupercritSteamWw) {
        freak = true;
        const mpa = (b.surfacePressure ?? 0) / 1_000_000;
        const pLabel = mpa >= 1000 ? `${(mpa / 1000).toFixed(2)} GPa` : `${mpa.toFixed(1)} MPa`;
        tags.push(hasTrueRing ? '👑 RINGED SUPERCRITICAL WW' : 'SUPERCRITICAL STEAM WW');
        reasons.push(`Extreme ${Math.round(b.surfaceTemperature ?? 0).toLocaleString()} K supercritical H₂O fluid ocean world under ${pLabel} steam shroud.`);
      } else if (hasTrueRing) {
        freak = true;
        tags.push('RINGED WATER WORLD');
        reasons.push('Global liquid-water ocean encircled by dramatic planetary rings.');
      } else if (isMoon) {
        freak = true;
        tags.push('WATER WORLD MOON');
        reasons.push(`Oceanic moon orbiting ${hostPlanet.displaySuffix || hostPlanet.displayName}.`);
      } else {
        tags.push('TERRAFORMABLE WATER WORLD');
        reasons.push('Global liquid-water ocean within the habitable zone (candidate for terraforming).');
      }
    } else if (isRockyBody && isTerra) {
      notable = true; isRareClass = true; freak = true;
      tags.push(hasTrueRing ? '👑 RINGED TERRAFORMABLE ROCKY' : '👑 TERRAFORMABLE ROCKY');
      reasons.push('Ultra-rare terraformable rocky world — scarcer than Earth-Like Worlds across the galaxy.');
    } else if (subLower.includes('water giant')) {
      notable = true; isRareClass = true; freak = true;
      tags.push('WATER GIANT');
      reasons.push('Rare super-dense volatile water giant.');
    } else if (subLower.includes('helium')) {
      notable = true; isRareClass = true; freak = true;
      tags.push('HELIUM-RICH GIANT');
      reasons.push('Unusually elevated atmospheric helium fraction.');
    } else if (subLower.includes('class v gas') && (b.surfaceTemperature ?? 0) >= 1400) {
      notable = true; isRareClass = true; freak = true;
      tags.push('GLOWING CLASS V GIANT');
      reasons.push('Incandescent silicate-cloud ultra-hot gas giant.');
    }

    // Gas Giants with Life are common enough to skip as standalone snapshots,
    // but still earn a tag if the giant qualifies via another freak anomaly or record!
    if (subLower.includes('gas giant with') && subLower.includes('life')) {
      tags.push('LIFE-BEARING GIANT');
    }

    // Super-Radius Landable World (R >= 12,000 km -> ~2x-3x Earth radius landable giant!)
    if (b.landable && b.radius !== null && b.radius !== undefined && b.radius >= 12_000_000) {
      notable = true; freak = true;
      const rKm = Math.round(b.radius / 1000);
      tags.push(`👑 SUPER-RADIUS LANDABLE (${rKm.toLocaleString()} KM)`);
      reasons.push(`Colossal landable world spanning ${(rKm / 6371).toFixed(2)}× Earth's radius (${rKm.toLocaleString()} km)!`);
    }

    // Stellar-Temperature Scorched World (non-gas planet hotter than a K-type star photosphere >= 5,000 K!)
    if (!isGasGiant && b.surfaceTemperature !== null && b.surfaceTemperature !== undefined && b.surfaceTemperature >= 5_000) {
      notable = true; freak = true;
      tags.push(`🔥 STELLAR-TEMP WORLD (${Math.round(b.surfaceTemperature).toLocaleString()} K)`);
      reasons.push(`Incandescent ${Math.round(b.surfaceTemperature).toLocaleString()} K world hotter than a K-type star's photosphere!`);
    }

    // Ultra-hot photoevaporating Jupiter (glowing comet-tail gas giant!)
    if (isGasGiant && b.surfaceTemperature !== null && b.surfaceTemperature !== undefined && b.surfaceTemperature >= 2000) {
      notable = true; freak = true;
      tags.push(`ROASTING ${Math.round(b.surfaceTemperature).toLocaleString()}K JUPITER`);
      reasons.push(`Extreme ${Math.round(b.surfaceTemperature).toLocaleString()} K photoevaporating hot Jupiter.`);
    }

    // Colossal Mega-Ring System (outer ring radius >= 2,000,000 km -> 4M+ km / 13+ ls wide!)
    if (isGasGiant && hasTrueRing) {
      const trueRingList = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name) && r.outerRad > r.innerRad);
      const maxOuterM = trueRingList.reduce((m, r) => Math.max(m, r.outerRad), 0);
      if (maxOuterM >= 2_000_000_000) {
        const diamMKm = (maxOuterM * 2) / 1_000_000_000;
        const diamLs = (maxOuterM * 2) / LIGHT_SECOND_M;
        notable = true; freak = true;
        tags.push(`👑 ${diamMKm.toFixed(1)}M KM MEGA-RINGS`);
        reasons.push(`Colossal ring system spanning ${diamMKm.toFixed(1)} million km across (${diamLs.toFixed(1)} ls diameter)!`);
      }
    }

    // Shepherd / Ring-Grazing Moon: moon orbiting inside or skimming within 15% of its host planet's true rings!
    if (isMoon && hostPlanet && b.semiMajorAxis && b.semiMajorAxis > 0 && (hostPlanet.rings?.length ?? 0) > 0) {
      const hostRings = hostPlanet.rings.filter(r => !/\bbelt\b/i.test(r.name) && r.outerRad > r.innerRad);
      const grazing = hostRings.some(r => b.semiMajorAxis! >= r.innerRad * 0.88 && b.semiMajorAxis! <= r.outerRad * 1.15);
      if (grazing) {
        notable = true; freak = true;
        tags.push('👑 SHEPHERD MOON');
        reasons.push(`Ring-grazing shepherd moon skimming the ring system of ${hostPlanet.displaySuffix || hostPlanet.displayName}!`);
      }
    }

    // Fast-Orbiting Moon (Mitterand Hollow class: completes a full orbit around its parent planet in <= 6 hours!)
    if (isMoon && b.orbitalPeriod !== null && b.orbitalPeriod !== undefined) {
      const absOrb = Math.abs(b.orbitalPeriod);
      if (absOrb > 60 && absOrb <= 21_600) {
        notable = true; freak = true;
        const hrs = absOrb / 3600;
        const lbl = hrs < 1 ? `${Math.round(absOrb / 60)}m` : `${hrs.toFixed(1)}h`;
        tags.push(`⚡ ${lbl} SPEED-ORBIT MOON`);
        reasons.push(`Mitterand-class rapid moon whipping around its parent in just ${lbl}!`);
      }
    }

    if (hasTrueRing && isTerra && !isElw && !isAmmonia && !isWaterWorld) {
      notable = true; freak = true;
      if (b.landable) {
        tags.push('👑 RINGED TERRAFORMABLE LANDABLE');
        reasons.push('Rare landable terraforming candidate crowned by dramatic overhead planetary rings!');
      } else {
        tags.push('RINGED TERRAFORMABLE');
        reasons.push('Rare ringed terraforming candidate within the stellar habitable zone.');
      }
    } else if (hasTrueRing && isRareClass && !isGasGiant && !isElw && !isAmmonia && !isWaterWorld) {
      notable = true; freak = true;
      tags.push('RINGED');
      reasons.push('Encircled by a planetary ring system.');
    } else if (hasTrueRing && b.landable) {
      notable = true; freak = true;
      tags.push('RINGED LANDABLE');
      reasons.push('Landable world featuring dramatic overhead planetary rings.');
    }

    if (b.landable && b.surfaceGravity !== null && b.surfaceGravity !== undefined) {
      const g = b.surfaceGravity / 9.80665;
      if (g >= 3.0) {
        notable = true; freak = true;
        tags.push(`HIGH-G ${g.toFixed(2)}G LANDABLE`);
        reasons.push(`Extreme ${g.toFixed(2)} G pancake-world surface gravity (caution on approach).`);
      }
    }

    if (b.landable && b.radius !== null && b.radius !== undefined && b.radius > 0) {
      const km = b.radius / 1000;
      if (km <= 280) {
        notable = true; freak = true;
        tags.push(`TINY ${Math.round(km)}km POTATO MOON`);
        reasons.push(`Ultra-compact ${Math.round(km)} km radius potato moonlet.`);
      }
    }

    // Only truly extreme comet-slingshot orbits (e >= 0.70)
    if (b.eccentricity !== null && b.eccentricity !== undefined && b.eccentricity >= 0.70) {
      notable = true; freak = true;
      tags.push(`COMET ORBIT e=${b.eccentricity.toFixed(2)}`);
      reasons.push(`Extreme slingshot comet orbit (e = ${b.eccentricity.toFixed(3)}).`);
    }

    // Blindingly fast hyper-spinning worlds (full day in <= 15 minutes!)
    if (b.rotationPeriod !== null && b.rotationPeriod !== undefined) {
      const absRot = Math.abs(b.rotationPeriod);
      if (absRot >= 10 && absRot <= 900) {
        notable = true; freak = true;
        const mins = Math.max(1, Math.round(absRot / 60));
        tags.push(`${mins}m HYPER-SPIN`);
        reasons.push(`Blinding axial spin completing one full day every ~${mins} minutes.`);
      }
    }

    // Ultra-rare Double-Terraformable Planet + Terraformable Moon pair!
    const hostIsTerraOrElw =
      !!hostPlanet &&
      ((hostPlanet.subType ?? '').toLowerCase().includes('earthlike') ||
        (!!hostPlanet.terraformState && hostPlanet.terraformState.toLowerCase() !== 'not terraformable'));
    if (hasDoubleTerraPair) {
      notable = true;
      freak = true;
      const moonList = terraChildMoons.map(m => m.displaySuffix || m.displayName).join(', ');
      tags.unshift('👑 DOUBLE TERRAFORMABLE PAIR');
      reasons.unshift(
        `ULTRA-RARE — Terraformable ${sub} orbited by terraformable moon ${moonList} (~1 in 3,000–6,000 systems)!`
      );
    } else if (isMoon && hostIsTerraOrElw && (isTerra || isElw)) {
      notable = true;
      freak = true;
      tags.unshift('👑 TERRAFORMABLE MOON OF TERRA');
      reasons.unshift(
        `ULTRA-RARE — Terraformable ${b.landable ? 'landable ' : ''}${sub} orbiting terraformable parent ${hostPlanet!.displaySuffix || hostPlanet!.displayName}!`
      );
    }

    // Rich moon-system showcase: >= 8 moons for gas giants, >= 4 moons for terrestrial worlds
    const moonTriggerMin = isGasGiant ? 8 : 4;
    if (moonCount >= moonTriggerMin || (moonRecordHint && moonCount >= 2)) {
      notable = true; freak = true;
      tags.push(`${moonCount} MOONS SYSTEM`);
      reasons.push(`Host to ${moonCount} natural satellites orbiting in a rich miniature planetary system.`);
    }
  }

  if (b.firstDiscoveredByCmdr) {
    tags.unshift('★ 1ST DISCOVERY');
  }

  if (isPlanet) {
    const hasTagLike = (kw: string) => tags.some(t => t.toUpperCase().includes(kw));
    if (b.tidalLock) tags.push('TIDALLY LOCKED');
    if (isTerra && !hasTagLike('TERRAFORM')) tags.push('TERRAFORMABLE');
    if (b.landable && !hasTagLike('LANDABLE')) tags.push('LANDABLE');
    if (b.volcanism && b.volcanism.trim().length > 0 && !hasTagLike('VOLCAN')) tags.push('VOLCANIC');
    if (hasTrueRing && !hasTagLike('RING')) tags.push('RINGED');
  }

  const isSystemWideRecord = recKey === 'richest_system' || recKey === 'most_bodies' || recKey === 'most_stars';
  const isOrbitRecord = recKey === 'most_eccentric' || recKey === 'most_inclined';
  const hasMappedTrueRing = isPlanet && hasTrueRing && b.rings.some(r => !/\bbelt\b/i.test(r.name) && !!r.isMapped);
  const defaultFrameMode: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey' =
    isSystemWideRecord
      ? 'system_wide'
      : isOrbitRecord
        ? 'orbit_showcase'
        : hasDoubleTerraPair
          ? 'moon_system'
          : hasMappedTrueRing && !(moonCount >= 4 || (moonRecordHint && moonCount >= 1))
            ? 'ring_survey'
            : isPlanet && (moonCount >= 4 || (moonRecordHint && moonCount >= 1))
              ? 'moon_system'
              : 'portrait';
  const frameMode = forceFrameMode ?? defaultFrameMode;

  if (frameMode === 'system_wide' && !recordBadge) {
    if (!tags.some(t => t.includes('SYSTEM'))) tags.unshift('FULL SYSTEM ORRERY');
    if (reasons.length === 0) {
      const sc = (allBodies ?? []).filter(x => x.category === 'Star').length;
      const pc = (allBodies ?? []).filter(x => x.category === 'Planet').length;
      reasons.push(`Complete 3D Keplerian system overview (${sc} star${sc === 1 ? '' : 's'}, ${pc} planet${pc === 1 ? '' : 's'}).`);
    }
  }

  const isClusterHint =
    !!reasonHint &&
    (reasonHint.startsWith('CONTACT BINARY:') ||
      reasonHint.startsWith('NEAR-CONTACT ROCHE BINARY:') ||
      reasonHint.startsWith('TIGHT STAR CLUSTER:') ||
      reasonHint.startsWith('CLOSE EXOTIC BINARY:') ||
      reasonHint.startsWith('CLOSE BINARY STARS:'));

  const metrics: { label: string; value: string }[] = [];
  if (matchedPhenomenon) {
    metrics.push({ label: matchedPhenomenon.extraMetricLabel, value: matchedPhenomenon.extraMetricValue });
    for (const co of coPhenomena) {
      if (metrics.length >= 3) break;
      if (!metrics.some(m => m.label === co.extraMetricLabel)) {
        metrics.push({ label: co.extraMetricLabel, value: co.extraMetricValue });
      }
    }
    if (matchedPhenomenon.isSingleBody) {
      if (b.mass !== null && b.mass !== undefined) {
        metrics.push({ label: 'MASS', value: b.mass >= 1000 ? `${(b.mass / 1000).toFixed(1)}k M☉` : `${b.mass.toFixed(2)} M☉` });
      }
      if (b.rotationPeriod !== null && b.rotationPeriod !== undefined) {
        metrics.push({ label: 'SPIN PERIOD', value: formatDurationShort(Math.abs(b.rotationPeriod)) });
      }
      if (b.ageMY !== null && b.ageMY !== undefined) {
        metrics.push({ label: 'AGE', value: `${Math.round(b.ageMY).toLocaleString()} MY` });
      } else if (b.surfaceTemperature) {
        metrics.push({ label: 'TEMP', value: `${Math.round(b.surfaceTemperature).toLocaleString()} K` });
      }
    } else {
      const sepLs = matchedPhenomenon.separationM / LIGHT_SECOND_M;
      const sepTxt = sepLs >= 500
        ? `${(matchedPhenomenon.separationM / AU_METERS).toFixed(2)} AU`
        : sepLs >= 0.1
          ? `${sepLs.toFixed(2)} ls`
          : `${Math.round(matchedPhenomenon.separationM / 1000).toLocaleString()} km`;
      metrics.push({ label: 'SEPARATION', value: sepTxt });
      metrics.push({ label: 'ORBIT PERIOD', value: formatDurationShort(matchedPhenomenon.orbitalPeriodSec) });
      if (matchedPhenomenon.massRatioQ !== null && Number.isFinite(matchedPhenomenon.massRatioQ)) {
        metrics.push({ label: 'MASS RATIO q', value: matchedPhenomenon.massRatioQ.toFixed(2) });
      } else if (b.surfaceTemperature) {
        metrics.push({ label: 'TEMP', value: `${Math.round(b.surfaceTemperature).toLocaleString()} K` });
      }
    }
  } else if (isClusterHint && allBodies && allBodies.length > 0) {
    const detected = detectCloseStellarClusters(allBodies);
    const matchCluster =
      detected.find(c => c.stars.some(s => s.bodyId === b.bodyId)) ?? detected[0] ?? null;
    if (matchCluster) {
      companionBody = matchCluster.stars.find(s => s.bodyId !== b.bodyId) ?? null;
      if (companionBody && !matchedPhenomenon) {
        matchedPhenomenon =
          detectAstrophysicalInteractions(allBodies).find(
            p =>
              p.kind !== 'atmospheric_escape' &&
              ((p.primaryId === b.bodyId && p.secondaryId === companionBody!.bodyId) ||
                (p.secondaryId === b.bodyId && p.primaryId === companionBody!.bodyId))
          ) ?? null;
      }
      const classes = matchCluster.stars
        .slice(0, 4)
        .map(s => (s.subType || '★').replace(/_.*$/, ''))
        .join(' + ');
      metrics.push({ label: `${matchCluster.stars.length}★ CLUSTER`, value: classes });
      metrics.push({
        label: matchCluster.stars.length >= 3 ? 'CLUSTER SPAN' : 'SEPARATION',
        value: matchCluster.spanLs >= 0.1 ? `${matchCluster.spanLs.toFixed(2)} ls` : `${Math.round(matchCluster.spanM / 1000).toLocaleString()} km`
      });
      metrics.push({
        label: 'ORBIT PERIOD',
        value: formatDurationShort(matchCluster.tightestPeriodSec)
      });
      if (matchCluster.stars.length === 2 && Number.isFinite(matchCluster.sepRadiusRatio)) {
        metrics.push({ label: 'SEP / RADII', value: `${matchCluster.sepRadiusRatio.toFixed(2)}× R` });
      } else {
        metrics.push({ label: 'COMBINED MASS', value: `${matchCluster.combinedMassSolar.toFixed(2)} M☉` });
      }
    }
  } else if (frameMode === 'system_wide' && allBodies && allBodies.length > 0) {
    const starCount = allBodies.filter(x => x.category === 'Star').length;
    const planetCount = allBodies.filter(x => x.category === 'Planet').length;
    const terraCount = allBodies.filter(x => x.category === 'Planet' && !!x.terraformState).length;
    metrics.push({ label: 'CATALOGED BODIES', value: `${starCount + planetCount} BODIES` });
    metrics.push({ label: 'STARS / PLANETS', value: `${starCount} ★ · ${planetCount} ●` });
    metrics.push({ label: 'TERRAFORMABLES', value: `${terraCount} WORLD${terraCount === 1 ? '' : 'S'}` });
    if (recordBadge) {
      metrics.push({ label: 'NEW RECORD', value: recordBadge.value });
    }
  } else if (isStar) {
    const isBh = sub === 'H' || sub === 'SupermassiveBlackHole';
    metrics.push({ label: 'SPECTRAL CLASS', value: isBh ? (sub === 'SupermassiveBlackHole' ? 'SUPERMASSIVE BH' : 'BLACK HOLE') : (sub || 'STAR') });
    if (b.mass !== null && b.mass !== undefined) {
      metrics.push({ label: 'STELLAR MASS', value: b.mass >= 1000 ? `${(b.mass / 1000).toFixed(1)}k M☉` : `${b.mass.toFixed(2)} M☉` });
    }
    if (isBh && b.radius !== null && b.radius !== undefined) {
      const rSol = b.radius / SOLAR_RADIUS_M;
      metrics.push({
        label: 'SCHWARZSCHILD R',
        value: rSol >= 0.1 ? `${rSol.toFixed(2)} R☉` : `${Math.round(b.radius / 1000).toLocaleString()} km`
      });
    } else if (b.surfaceTemperature !== null && b.surfaceTemperature !== undefined) {
      metrics.push({
        label: 'SURFACE TEMP',
        value: b.surfaceTemperature >= 1_000_000 ? `${(b.surfaceTemperature / 1_000_000).toFixed(2)}M K` : `${Math.round(b.surfaceTemperature).toLocaleString()} K`
      });
    }
    if (b.ageMY !== null && b.ageMY !== undefined) metrics.push({ label: 'STELLAR AGE', value: `${Math.round(b.ageMY).toLocaleString()} MY` });
  } else {
    if (recKey === 'most_eccentric' && b.eccentricity !== null && b.eccentricity !== undefined) {
      metrics.push({ label: 'ECCENTRICITY', value: `e = ${b.eccentricity.toFixed(4)}` });
    }
    if (recKey === 'most_inclined' && b.orbitalInclination !== null && b.orbitalInclination !== undefined) {
      metrics.push({ label: 'INCLINATION', value: `${b.orbitalInclination.toFixed(1)}°` });
    }
    if (b.surfaceGravity !== null && b.surfaceGravity !== undefined) {
      metrics.push({ label: 'GRAVITY', value: `${(b.surfaceGravity / 9.80665).toFixed(2)} G` });
    }
    if (b.surfaceTemperature !== null && b.surfaceTemperature !== undefined) {
      metrics.push({ label: 'TEMP', value: `${Math.round(b.surfaceTemperature).toLocaleString()} K` });
    }
    if (b.radius !== null && b.radius !== undefined) {
      metrics.push({ label: 'RADIUS', value: `${Math.round(b.radius / 1000).toLocaleString()} km` });
    }
    const estVal = Math.max(b.estimatedCurrentValue ?? 0, b.estimatedPotentialDssValue ?? 0);
    if (moonCount >= 4 || (moonRecordHint && moonCount >= 1)) {
      metrics.push({ label: 'MOONS', value: `${moonCount} SATELLITE${moonCount === 1 ? '' : 'S'}` });
    } else if (estVal > 0) {
      metrics.push({ label: 'EST. VALUE', value: formatCredits(estVal) });
    } else if (b.distanceFromArrivalLS !== null && b.distanceFromArrivalLS !== undefined) {
      metrics.push({ label: 'ARRIVAL DIST', value: `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls` });
    }
  }

  const primaryTag =
    recordBadge
      ? `🏆 ${recordBadge.title}`
      : (tags.find(t => !t.startsWith('★')) ?? (sub ? sub.toUpperCase() : b.category.toUpperCase()));
  const whyInteresting =
    matchedPhenomenon
      ? coPhenomena.length > 0
        ? `${matchedPhenomenon.summary} Co-located: ${coPhenomena.map(c => c.title.replace(/\s*\([^)]*\)/g, '') + ` (${c.extraMetricLabel}: ${c.extraMetricValue})`).join(' · ')}.`
        : matchedPhenomenon.summary
      : reasons.length > 0
        ? reasons.slice(0, 2).join(' ')
        : isTerra
          ? `${sub || 'Planet'} · Candidate for terraforming (${b.landable ? 'Landable' : 'Orbital survey'}).`
          : `${sub || b.category}${b.landable ? ' · Landable' : ''}${hasTrueRing ? ' · Ringed' : ''} · Manual cartographic telemetry plate.`;

  return {
    isNotable: notable,
    isFreakOfNature: freak,
    frameMode,
    moonCount,
    headline: primaryTag,
    tags: tags.slice(0, 5),
    whyInteresting,
    metrics: metrics.slice(0, 4),
    companionBody,
    phenomenon: matchedPhenomenon,
    coPhenomena
  };
}

/**
 * Off-main-thread PNG encoding via native HTMLCanvasElement.toBlob() (Chromium/WebView2 C++ thread pool).
 * Eliminates the ~150-300ms main-thread zlib freeze when capturing 1920×1080 telemetry plates!
 */

export interface LineupPlateMetadata {
  systemName: string;
  systemDisplayName: string;
  distanceFromSol: number | null;
  bodies: BodyRecord[];
  filterLabel: string;
  zoomReadout: string;
  commanderName: string;
  shipName: string;
  badgeText?: string;
  summaryOverride?: string;
  timestampIso?: string;
}

export const GIANT_STAR_LINEUP_MIN_RSOL = 15.0;

export interface CloseStellarCluster {
  kind: 'contact_binary' | 'tight_trinary' | 'close_exotic_binary' | 'close_binary';
  autoTrigger: boolean;
  barycenterId: number;
  leadStarId: number;
  stars: BodyRecord[];
  spanM: number;
  spanLs: number;
  sepRadiusRatio: number;
  tightestPeriodSec: number | null;
  combinedMassSolar: number;
  reasonHint: string;
  label: string;
}


export function isExoticStarClass(s: BodyRecord): boolean {
  const sub = (s.subType ?? '').trim();
  const subL = sub.toLowerCase();
  const lumUp = (s.luminosity ?? '').trim().toUpperCase();
  const rSol = s.radius && s.radius > 0 ? s.radius / SOLAR_RADIUS_M : 0;
  return (
    sub === 'H' ||
    sub === 'SupermassiveBlackHole' ||
    sub === 'N' ||
    /^D/i.test(sub) ||
    /^W/i.test(sub) ||
    subL === 'aebe' ||
    /^C/i.test(sub) ||
    sub === 'MS' ||
    sub === 'S' ||
    sub.toUpperCase() === 'O' ||
    subL.includes('supergiant') ||
    (lumUp.startsWith('I') && !lumUp.startsWith('IV') && !lumUp.startsWith('III') && !lumUp.startsWith('II')) ||
    rSol >= 25
  );
}

/**
 * Detects tightly bound stellar configurations in a star system:
 * - Auto-trigger tier (ultra-rare community favorites):
 *   1) True Contact / "Kissing" Binary Stars: sep / (R1 + R2) <= 1.25
 *   2) Tight Trinary / Quad+ Star Cluster: 3+ stars nested within <= 20 ls span
 *   3) Close Exotic Binary: binary with >=1 exotic star within <= 10 ls OR orbital period <= 12 hrs
 * - Manual-plate tier (spicy 1:1 binary showcase):
 *   4) Close Binary Stars: any 2-star pair with sep / (R1 + R2) <= 3.5 OR span <= 15 ls
 */
export function detectCloseStellarClusters(bodies: BodyRecord[]): CloseStellarCluster[] {
  const results: CloseStellarCluster[] = [];
  const barys = bodies.filter(b => b.category === 'Barycenter');

  // Collect all descendant stars under each stellar barycenter + max radial reach from that barycenter
  const collectDescendantStars = (rootId: number): { stars: BodyRecord[]; maxReachM: number } => {
    const stars: BodyRecord[] = [];
    const seen = new Set<number>();
    const dfs = (curId: number, accumM: number) => {
      if (seen.has(curId)) return;
      seen.add(curId);
      for (const child of bodies) {
        if (child.parentBodyId !== curId) continue;
        const stepM = child.semiMajorAxis && child.semiMajorAxis > 0 ? child.semiMajorAxis * (1 + Math.max(0, child.eccentricity ?? 0)) : 0;
        if (child.category === 'Barycenter') {
          dfs(child.bodyId, accumM + stepM);
        } else if (child.category === 'Star') {
          stars.push(child);
          const rM = child.radius && child.radius > 0 ? child.radius : 0;
          const totalM = accumM + stepM + rM;
          if (totalM > maxReach) maxReach = totalM;
        }
      }
    };
    let maxReach = 0;
    dfs(rootId, 0);
    return { stars, maxReachM: maxReach };
  };

  // 1) Check nested 3+ star tight clusters first (so a tight trinary gets crowned as a whole cluster!)
  const claimedStarIds = new Set<number>();
  const baryInfo = barys
    .map(bary => {
      const { stars, maxReachM } = collectDescendantStars(bary.bodyId);
      return { bary, stars, maxReachM };
    })
    .filter(x => x.stars.length >= 2)
    // Prefer larger star counts first when checking tight trinary+ clusters
    .sort((a, c2) => c2.stars.length - a.stars.length);

  for (const { bary, stars, maxReachM } of baryInfo) {
    if (stars.length < 3) continue;
    const spanM = maxReachM * 2;
    const spanLs = spanM / LIGHT_SECOND_M;
    if (spanLs > 25 || spanM <= 0) continue;
    if (stars.some(s => claimedStarIds.has(s.bodyId))) continue;

    const periods = stars
      .map(s => (s.orbitalPeriod ? Math.abs(s.orbitalPeriod) : Number.POSITIVE_INFINITY))
      .filter(p => Number.isFinite(p) && p > 0);
    const tightestPeriodSec = periods.length > 0 ? Math.min(...periods) : null;
    const combinedMassSolar = stars.reduce((sum, s) => sum + (s.mass ?? 0), 0);
    const names = stars.slice(0, 4).map(s => `${s.displaySuffix || s.displayName} (${s.subType || 'Star'})`).join(' + ');

    for (const s of stars) claimedStarIds.add(s.bodyId);
    results.push({
      kind: 'tight_trinary',
      autoTrigger: true,
      barycenterId: bary.bodyId,
      leadStarId: stars[0].bodyId,
      stars,
      spanM,
      spanLs,
      sepRadiusRatio: Number.POSITIVE_INFINITY,
      tightestPeriodSec,
      combinedMassSolar,
      reasonHint: `TIGHT STAR CLUSTER: ${stars.length} stars within ${spanLs.toFixed(1)} ls (${names})`,
      label: stars.length >= 4 ? `Tight ${stars.length}-Star Cluster (${spanLs.toFixed(1)} ls)` : `Tight Trinary Stars (${spanLs.toFixed(1)} ls)`
    });
  }

  // 2) Check 2-star binary barycenters for Contact Binaries, Close Exotic Binaries & Manual Close Binaries
  for (const { bary, stars } of baryInfo) {
    if (stars.length !== 2) continue;
    if (stars.some(s => claimedStarIds.has(s.bodyId))) continue;
    const [s1, s2] = stars;
    const sepM = (s1.semiMajorAxis ?? 0) + (s2.semiMajorAxis ?? 0);
    if (sepM <= 0) continue;
    const rSumM = (s1.radius ?? 0) + (s2.radius ?? 0);
    const ratio = rSumM > 0 ? sepM / rSumM : Number.POSITIVE_INFINITY;
    const spanLs = sepM / LIGHT_SECOND_M;
    const p1 = s1.orbitalPeriod ? Math.abs(s1.orbitalPeriod) : null;
    const p2 = s2.orbitalPeriod ? Math.abs(s2.orbitalPeriod) : null;
    const tightestPeriodSec = p1 && p2 ? Math.min(p1, p2) : (p1 ?? p2);
    const hasExotic = isExoticStarClass(s1) || isExoticStarClass(s2);
    const combinedMassSolar = (s1.mass ?? 0) + (s2.mass ?? 0);
    const pairNames = `${s1.displaySuffix || s1.displayName} (${s1.subType || 'Star'}) + ${s2.displaySuffix || s2.displayName} (${s2.subType || 'Star'})`;

    if (ratio <= 1.25) {
      claimedStarIds.add(s1.bodyId);
      claimedStarIds.add(s2.bodyId);
      results.push({
        kind: 'contact_binary',
        autoTrigger: true,
        barycenterId: bary.bodyId,
        leadStarId: s1.bodyId,
        stars,
        spanM: sepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `CONTACT BINARY: ${pairNames} · ${ratio.toFixed(2)}× radii (${formatDurationShort(tightestPeriodSec)})`,
        label: `Contact Binary (${ratio.toFixed(2)}× R)`
      });
    } else if (ratio <= 1.75) {
      claimedStarIds.add(s1.bodyId);
      claimedStarIds.add(s2.bodyId);
      results.push({
        kind: 'contact_binary',
        autoTrigger: true,
        barycenterId: bary.bodyId,
        leadStarId: s1.bodyId,
        stars,
        spanM: sepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `NEAR-CONTACT ROCHE BINARY: ${pairNames} · ${ratio.toFixed(2)}× radii (${formatDurationShort(tightestPeriodSec)})`,
        label: `Near-Contact Binary (${ratio.toFixed(2)}× R)`
      });
    } else if (hasExotic && (spanLs <= 25 || (tightestPeriodSec !== null && tightestPeriodSec <= 43_200))) {
      claimedStarIds.add(s1.bodyId);
      claimedStarIds.add(s2.bodyId);
      results.push({
        kind: 'close_exotic_binary',
        autoTrigger: true,
        barycenterId: bary.bodyId,
        leadStarId: s1.bodyId,
        stars,
        spanM: sepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `CLOSE EXOTIC BINARY: ${pairNames} · ${spanLs.toFixed(2)} ls (${formatDurationShort(tightestPeriodSec)})`,
        label: `Close Exotic Binary (${spanLs.toFixed(1)} ls)`
      });
    } else if (ratio <= 3.5 || spanLs <= 25) {
      results.push({
        kind: 'close_binary',
        autoTrigger: false,
        barycenterId: bary.bodyId,
        leadStarId: s1.bodyId,
        stars,
        spanM: sepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `CLOSE BINARY STARS: ${pairNames} · ${ratio.toFixed(2)}× radii (${formatDurationShort(tightestPeriodSec)})`,
        label: `Close Binary (${ratio.toFixed(2)}× R · ${formatDurationShort(tightestPeriodSec)})`
      });
    }
  }

  // 3) Direct star-around-star orbits (e.g. a Neutron Star orbiting a heavier Black Hole directly with no Null Barycenter!)
  const starById = new Map<number, BodyRecord>();
  for (const b of bodies) {
    if (b.category === 'Star') starById.set(b.bodyId, b);
  }
  const directChildrenByHost = new Map<number, BodyRecord[]>();
  for (const b of bodies) {
    if (b.category !== 'Star' || b.parentBodyId === null || b.parentBodyId === undefined) continue;
    if (!starById.has(b.parentBodyId)) continue;
    const arr = directChildrenByHost.get(b.parentBodyId) ?? [];
    arr.push(b);
    directChildrenByHost.set(b.parentBodyId, arr);
  }

  for (const [hostId, children] of directChildrenByHost) {
    const host = starById.get(hostId);
    if (!host || claimedStarIds.has(hostId)) continue;
    // Consider close direct companions (within <= 25 ls or <= 12h orbit)
    const closeKids = children.filter(c => {
      if (claimedStarIds.has(c.bodyId)) return false;
      const smaM = c.semiMajorAxis && c.semiMajorAxis > 0 ? c.semiMajorAxis * (1 + Math.max(0, c.eccentricity ?? 0)) : 0;
      const distM = smaM > 0 ? smaM : (c.distanceFromArrivalLS && c.distanceFromArrivalLS > 0 ? c.distanceFromArrivalLS * LIGHT_SECOND_M : 0);
      const distLs = distM / LIGHT_SECOND_M;
      const periodSec = c.orbitalPeriod ? Math.abs(c.orbitalPeriod) : null;
      return (distLs > 0 && distLs <= 25) || (periodSec !== null && periodSec > 0 && periodSec <= 43_200);
    });
    if (closeKids.length === 0) continue;

    const group = [host, ...closeKids];
    const sepMs = closeKids.map(c => {
      const smaM = c.semiMajorAxis && c.semiMajorAxis > 0 ? c.semiMajorAxis : 0;
      return smaM > 0 ? smaM : (c.distanceFromArrivalLS ?? 0) * LIGHT_SECOND_M;
    }).filter(m => m > 0);
    const maxSepM = sepMs.length > 0 ? Math.max(...sepMs) : 0;
    const spanLs = maxSepM / LIGHT_SECOND_M;
    const periods = closeKids.map(c => (c.orbitalPeriod ? Math.abs(c.orbitalPeriod) : Number.POSITIVE_INFINITY)).filter(p => Number.isFinite(p) && p > 0);
    const tightestPeriodSec = periods.length > 0 ? Math.min(...periods) : null;
    const hasExotic = group.some(isExoticStarClass);
    const combinedMassSolar = group.reduce((sum, s) => sum + (s.mass ?? 0), 0);
    const names = group.slice(0, 4).map(s => `${s.displaySuffix || s.displayName} (${s.subType || 'Star'})`).join(' + ');
    const rSumM = closeKids.length === 1 ? (host.radius ?? 0) + (closeKids[0].radius ?? 0) : 0;
    const ratio = rSumM > 0 && maxSepM > 0 ? maxSepM / rSumM : Number.POSITIVE_INFINITY;

    if (group.length >= 3 && spanLs <= 25) {
      for (const s of group) claimedStarIds.add(s.bodyId);
      results.push({
        kind: 'tight_trinary',
        autoTrigger: true,
        barycenterId: host.bodyId,
        leadStarId: host.bodyId,
        stars: group,
        spanM: maxSepM * 2,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `TIGHT STAR CLUSTER: ${group.length} stars within ${spanLs.toFixed(1)} ls (${names})`,
        label: `Tight ${group.length}-Star Cluster (${spanLs.toFixed(1)} ls)`
      });
    } else if (hasExotic) {
      for (const s of group) claimedStarIds.add(s.bodyId);
      results.push({
        kind: 'close_exotic_binary',
        autoTrigger: true,
        barycenterId: host.bodyId,
        leadStarId: host.bodyId,
        stars: group,
        spanM: maxSepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `CLOSE EXOTIC BINARY: ${names} · ${spanLs.toFixed(2)} ls (${formatDurationShort(tightestPeriodSec)})`,
        label: `Close Exotic Binary (${spanLs.toFixed(1)} ls)`
      });
    } else {
      results.push({
        kind: 'close_binary',
        autoTrigger: false,
        barycenterId: host.bodyId,
        leadStarId: host.bodyId,
        stars: group,
        spanM: maxSepM,
        spanLs,
        sepRadiusRatio: ratio,
        tightestPeriodSec,
        combinedMassSolar,
        reasonHint: `CLOSE BINARY STARS: ${names} · ${spanLs.toFixed(1)} ls (${formatDurationShort(tightestPeriodSec)})`,
        label: `Close Companion (${spanLs.toFixed(1)} ls)`
      });
    }
  }

  return results;
}

export interface ExoticRemnantSystemInfo {
  leadStarId: number;
  remnants: BodyRecord[];
  blackHoleCount: number;
  neutronCount: number;
  whiteDwarfCount: number;
  wolfRayetCount: number;
  label: string;
  reasonHint: string;
}

/**
 * Detects rare Multi-Remnant Systems (e.g. Black Hole + 2 Neutron Stars, Binary/Triple Black Holes,
 * Binary Neutrons, or 2+ compact exotic remnants) so both auto-snap and the manual PLATE menu can
 * capture all exotic remnants together in a single System Overview plate.
 */
export function detectExoticRemnantSystem(bodies: BodyRecord[]): ExoticRemnantSystemInfo | null {
  const stars = bodies.filter(b => b.category === 'Star');
  let bh = 0;
  let ns = 0;
  let wd = 0;
  let wr = 0;
  const remnants: BodyRecord[] = [];

  for (const s of stars) {
    const st = (s.subType ?? '').trim();
    const lower = st.toLowerCase();
    if (st === 'H' || st === 'SupermassiveBlackHole' || lower.includes('black hole')) {
      bh++;
      remnants.push(s);
    } else if (st === 'N' || lower.includes('neutron')) {
      ns++;
      remnants.push(s);
    } else if (st.startsWith('D') || lower.includes('white dwarf')) {
      wd++;
      remnants.push(s);
    } else if (st.startsWith('W') || lower.includes('wolf')) {
      wr++;
      remnants.push(s);
    }
  }

  if (remnants.length < 2) return null;
  const parts: string[] = [];
  if (bh > 0) parts.push(`${bh}× Black Hole${bh > 1 ? 's' : ''}`);
  if (ns > 0) parts.push(`${ns}× Neutron${ns > 1 ? 's' : ''}`);
  if (wd > 0) parts.push(`${wd}× White Dwarf${wd > 1 ? 's' : ''}`);
  if (wr > 0) parts.push(`${wr}× Wolf-Rayet${wr > 1 ? 's' : ''}`);

  const summary = parts.join(' + ');
  const shortLabel =
    bh >= 3
      ? `Triple Black Hole (${bh}★)`
      : bh >= 2 && ns === 0
        ? `Binary Black Holes (${bh}★)`
        : bh > 0 && ns > 0
          ? `BH + ${ns} Neutron${ns > 1 ? 's' : ''} (${remnants.length}★)`
          : `Exotic Remnants (${remnants.length}★)`;

  const lead = remnants.find(r => (r.subType ?? '') === 'H' || (r.subType ?? '') === 'SupermassiveBlackHole') ?? remnants[0];
  return {
    leadStarId: lead.bodyId,
    remnants,
    blackHoleCount: bh,
    neutronCount: ns,
    whiteDwarfCount: wd,
    wolfRayetCount: wr,
    label: shortLabel,
    reasonHint: `MULTI-EXOTIC STARS: ${summary}`
  };
}

/**
 * Returns true if a star meets our empirical Stellar Forge Giant / Supergiant threshold (>= 15 R☉),
 * cleanly separating true Orange/Red/Carbon Giants & Supergiants from main-sequence O/B stars (<= 9 R☉).
 */
export function isGiantStarForLineup(b: BodyRecord): boolean {
  if (b.category !== 'Star') return false;
  if (!b.radius || b.radius <= 0) return false;
  return b.radius / SOLAR_RADIUS_M >= GIANT_STAR_LINEUP_MIN_RSOL;
}

/**
 * Renders a standalone 1920×1080 Full HD NASA / JPL 1:1 True-Scale Stellar Comparison Plate offscreen
 * featuring SOL (1.00 R☉) alongside all stars in the system in orbital order!
 */
