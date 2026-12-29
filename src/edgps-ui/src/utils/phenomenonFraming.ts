import type { AstrophysicalInteraction, PhenomenonSpotGroup } from './astrophysicsInteractions';

export type PhenomenonPlateFrameMode = 'portrait' | 'moon_system' | 'orbit_showcase';

export function isSecondaryFocusedPhenomenon(ph: AstrophysicalInteraction): boolean {
  return (
    ph.kind === 'atmospheric_escape' ||
    ph.kind === 'planetary_bow_shock' ||
    ph.kind === 'hot_jupiter_shift' ||
    ph.kind === 'eyeball_world' ||
    ph.kind === 'cryo_plume' ||
    ph.kind === 'trojan_clouds' ||
    ph.kind === 'planetary_aurora' ||
    (ph.kind === 'periastron_heartbeat' && ph.secondaryBody.category === 'Planet')
  );
}

export function getPhenomenonZoomTargetId(ph: AstrophysicalInteraction): number {
  return isSecondaryFocusedPhenomenon(ph) ? ph.secondaryId : ph.primaryId;
}

export interface PhenomenonCaptureSpec {
  leadId: number;
  frameMode: PhenomenonPlateFrameMode;
  sharedBary: number | undefined;
  reasonHint: string;
}

export function resolvePhenomenonCaptureSpec(spot: PhenomenonSpotGroup): PhenomenonCaptureSpec {
  const ph = spot.lead;
  const isPlanetOrbitPhen =
    ph.kind === 'trojan_clouds' ||
    (ph.kind === 'periastron_heartbeat' && ph.secondaryBody.category === 'Planet');
  const isPlanetPortraitPhen =
    ph.kind === 'atmospheric_escape' ||
    ph.kind === 'planetary_bow_shock' ||
    ph.kind === 'hot_jupiter_shift' ||
    ph.kind === 'eyeball_world' ||
    ph.kind === 'cryo_plume' ||
    ph.kind === 'planetary_aurora';
  const isSingleFocus = (isPlanetPortraitPhen || !!ph.isSingleBody) && spot.bodyIds.length <= 1;
  const frameMode: PhenomenonPlateFrameMode = isPlanetOrbitPhen
    ? 'orbit_showcase'
    : isSingleFocus || isPlanetPortraitPhen
      ? 'portrait'
      : 'moon_system';
  const sharedBary =
    !isSingleFocus &&
    !isPlanetOrbitPhen &&
    !isPlanetPortraitPhen &&
    ph.primaryBody.parentType === 'Null' &&
    ph.primaryBody.parentBodyId !== null &&
    ph.primaryBody.parentBodyId !== undefined &&
    ph.primaryBody.parentBodyId === ph.secondaryBody.parentBodyId
      ? ph.primaryBody.parentBodyId
      : undefined;

  return {
    leadId: isPlanetPortraitPhen || isPlanetOrbitPhen ? ph.secondaryId : ph.primaryId,
    frameMode,
    sharedBary,
    reasonHint: `PHENOMENON:${ph.id}`
  };
}
