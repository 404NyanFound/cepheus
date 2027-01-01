import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, ChevronDown, ChevronUp, Pause, Play } from 'lucide-react';
import { api } from '../api';
import { formatCredits, getPlanetColor, getStarColor, type AutoSnapPolicy, type BodyRecord, type LiveShipStatus, type ShipLoadoutSnapshot, type StationRecord } from '../types';
import {
  getCached4KPlanetTextures,
  getCachedBasePlanetTextures,
  getInstantPlanetPlaceholderPack,
  getProceduralAsteroidTextures,
  getProceduralBodyTextures,
  getProceduralBodyTexturesWorker4K,
  getProceduralBodyTexturesWorkerBase,
  getProceduralRingTexture,
  setActiveTextureSystem,
  setHeroEvictionHandler,
  setPinnedHeroBody,
  type ProceduralTexturePack
} from '../utils/proceduralTextures';
import { createFramePacer, getEffectiveTargetFps, loadGraphicsPrefs, notifyViewportActivity, plateResToDimensions, reportRenderedFrame, subscribeGraphicsPrefs, type GraphicsPrefs } from '../utils/graphicsPrefs';
import { createGalacticNoise3DTexture } from '../utils/galacticNoise3D';
import {
  blackbodyKelvinToRgb,
  computeHydrostaticOblateness,
  computeKerrBlackHoleParams,
  computeStarGyroActivity,
  resolveCompactRemnantJetProfile
} from '../utils/astrophysicsPresets';
import {
  computeRealTimePositionsLs,
  formatTravelTime,
  planOptimalDssRoute
} from '../utils/dssRoutePlanner';
import { computeSystemDataShare, getBodyProvenance } from '../utils/dataProvenance';
import {
  computeSurfaceSolarEphemeris,
  predictSystemEclipses,
  type EclipsePrediction,
  type SurfaceSolarEphemeris
} from '../utils/cobraAstrodynamics';
import {
  canvasToPlatePayloadsAsync,
  canvasToPngDataUrlAsync,
  classifyNotableBody,
  compositeNasaTelemetryPlateCanvas,
  detectCloseStellarClusters,
  detectExoticRemnantSystem,
  isGiantStarForLineup,
  renderGiantStarScaleLineupPlate,
  type MultiWorldBundleData,
  type MultiWorldCalloutAnchor,
  type MultiWorldInsetCapture,
  type PersonalRecordBadge,
  type PhenomenonBlueprintAnchor,
  type PhenomenonInsetCapture,
  type RingBlueprintAnchors
} from '../utils/nasaPlateRenderer';
import { loadCustomShipModel } from '../utils/shipModelLoader';
import { getMineralVisualSpec } from '../utils/mineralColors';
import {
  detectAstrophysicalInteractions,
  groupPhenomenaBySpot,
  type AstrophysicalInteraction
} from '../utils/astrophysicsInteractions';
import { buildAstrophysicalInteractionRig } from '../utils/astrophysicsEffects3D';
import { createPlanetaryAuroraMaterial, createShepherdResonanceWaveMaterial } from '../utils/astrophysicsShaders3D';
import { HdrOpticalBloomPipeline } from '../utils/hdrOpticalBloom';
import {
  DEFAULT_AUTO_SNAP_POLICY,
  evaluateBodyAutoSnapPolicy,
  getTerraformableChildMoons,
  isBodyTerraformableOrElw,
  passesSnapMode,
  shouldAutoSnapClusterOrPair,
  shouldAutoSnapPhenomenon,
  shouldAutoSnapRingBlueprint
} from '../utils/autoSnapPolicy';
import { computeGenesisForecast, type GenesisForecastResult } from '../utils/genesisForecastEngine';
import type { FutureEpochProjection } from '../utils/genesisFutureEpoch';
import {
  compositeGenesisForecastPlateCanvas,
  type GenesisPlateCalloutAnchor,
  type GenesisPlateInset
} from '../utils/genesisPlateRenderer';
import { buildGenesisOverlayRig, type GenesisOverlayRig } from '../utils/genesisOverlay3D';

export interface ManualExportPlateTrigger {
  systemAddress: number;
  bodyId: number | null;
  mode: 'export_pictures' | 'repost_discord';
  snapshotId?: number;
  headlineHint?: string;
  whyHint?: string;
  tagsHint?: string[];
  seq: number;
}

interface SystemOrrery3DProps {
  systemAddress: number;
  systemName?: string;
  systemDisplayName?: string;
  distanceFromSol?: number | null;
  systemCoords?: { x: number; y: number; z: number } | null;
  commanderName?: string | null;
  dataSource?: 'local' | 'spansh' | 'edsm' | 'hybrid';
  bodies: BodyRecord[];
  stations?: StationRecord[];
  selectedBodyId: number | null;
  scanPct: number;
  scannedBodyCount: number;
  bodyCount: number;
  isHonked?: boolean;
  scanCompleteForSnaps?: boolean;
  allBodiesFound: boolean;
  fssActive: boolean;
  saaActive: boolean;
  liveStatus?: LiveShipStatus | null;
  loadout?: ShipLoadoutSnapshot | null;
  shipName?: string | null;
  defaultShowDssRoute?: boolean;
  defaultShowAstrophysicalInteractions?: boolean;
  onToggleAstrophysicalInteractions?: (enabled: boolean) => void;
  showGenesisForecast?: boolean;
  onToggleGenesisForecast?: (enabled: boolean) => void;
  genesisFocusTrigger?: { bodyId: number; oneToOne: boolean; seq: number } | null;
  phenomenonActionTrigger?: { kind: 'zoom' | 'plate'; phenomenon: AstrophysicalInteraction; seq: number } | null;
  eclipsePreviewTrigger?: { eclipse: EclipsePrediction; seq: number } | null;
  /** When true (Desktop mode with 4-tab right sidebar), hides floating top-left/top-right HUD cards to free 100% of the 3D viewport */
  dockHudToSidebar?: boolean;
  /** Non-zero when rendering a non-destructive Future Epoch synthetic projection (+Δt MY) */
  futureEpochMY?: number;
  onResetFutureEpoch?: () => void;
  /** Optional baseline present-day Genesis forecast from parent so badge counts stay synced during Future Epoch */
  baselineGenesisForecast?: GenesisForecastResult | null;
  futureProjection?: FutureEpochProjection | null;
  /** Incremented to capture a stamped Theoretical Genesis Forecast PNG directly to Pictures\CEPHEUS */
  captureGenesisPlateSeq?: number;
  maxNonScoHaulLs?: number;
  minDssCreditsPerMinute?: number;
  simulatedTransitDistLs?: number | null;
  galaxyReturnSeconds?: number | null;
  onCancelGalaxyReturn?: () => void;
  spotCheckZoom?: boolean;
  streamMode?: boolean;
  theme: 'crimson' | 'amber' | 'cyan';
  controlTrigger?: { command: string; seq: number } | null;
  focusBodyTrigger?: { bodyId: number; seq: number } | null;
  takeoverActive?: boolean;
  allowAutoSnapshots?: boolean;
  autoSnapPolicy?: AutoSnapPolicy;
  autoSnapshotTrigger?: { systemAddress?: number; bodyId: number | null; reasonHint?: string; recordBadge?: PersonalRecordBadge; returnToGalaxyAfter?: boolean; seq: number } | null;
  exportPlateTrigger?: ManualExportPlateTrigger | null;
  onPlateBusyChange?: (busy: boolean) => void;
  onAutoPlateComplete?: (returnToGalaxy: boolean) => void;
  onSelectBody: (bodyId: number) => void;
}

import {
  ORRERY_PREFS_KEY,
  SOLAR_CAL_STORAGE_KEY,
  TRUE_1TO1_METERS_PER_UNIT,
  getOpticalGlintTexture,
  getSoftDustGrainTexture,
  J2000_EPOCH_SEC,
  wrapRadPi,
  loadSolarCalibrations,
  saveSolarCalibration,
  UGT_3300_EPOCH_SEC,
  computeBaseSpinRad,
  loadOrreryPrefs,
  shortTargetTag,
  buildType10DefenderMesh,
  AU_METERS,
  DEG2RAD,
  SOLAR_RADIUS_M,
  SOLAR_TEMP_K,
  GRAV_CONST,
  EARTH_MASS_KG,
  SOLAR_MASS_KG,
  LS_METERS,
  computeStationOrbitPeriodSec,
  computeStationSelfRotPeriodSec,
  computeStarLuminositySolar,
  computeStarGoldilocks,
  formatAuRange,
  formatLum,
  mulberry32,
  getBeltStyle,
  createStarAuMapper,
  solveKeplerEquation,
  positionOnKeplerOrbit,
  buildKeplerTree,
  TIME_WARPS,
  classifyExoticStar,
  type OrreryScaleMode,
  type SolarCalibrationEntry,
  type OrreryPrefs,
  type KeplerNode,
  type GoldilocksInfo,
  type ExoticStarKind
} from '../utils/orreryMath';
import {
  createRelativisticJetMaterial,
  createAnamorphicFlareMaterial,
  createBlackHoleLensMaterial,
  createStellarLimbMaterial,
  createStellarChromosphereMaterial,
  createStellarCoronaHaloMaterial,
  createFssRadarSweepMaterial,
  CONE_ECLIPSE_GLSL,
  createLunarEclipseMaterial,
  createPlanetShineMaterial,
  createMoonShadowOverlayMaterial,
  createSolarProminenceMaterial,
  createGeyserPlumeMaterial,
  createSolarFlarePlumeMaterial,
  createShadowedRingMaterial,
  createRingVolumeDustSlabMaterial,
  createPlanetRingShadowMaterial,
  createCloudShadowMaterial,
  createPhotoevapTailMaterial,
  createMilkyWaySkyboxMaterial,
  applyPlanetaryPhotometry
} from '../utils/orreryShaders';
import { getPhenomenonZoomTargetId, resolvePhenomenonCaptureSpec } from '../utils/phenomenonFraming';

interface PlanetaryMultiWorldGroupInfo {
  kind: 'trinary' | 'double_binary' | 'binary_pair';
  barycenterId: number;
  primaryBodies: BodyRecord[];
  barycenterPairs: [number, number][];
  reasonHint: string;
  architectureLabel: string;
}

/**
 * Resolves whether a planet belongs to a Binary (A+B), Trinary ((A+B)+C), or Double-Binary ((A+B)+(C+D))
 * planetary barycenter hierarchy, returning ONLY the primary co-orbital worlds (excluding moons of those worlds).
 */
function findPlanetaryMultiWorldGroup(
  body: BodyRecord | null | undefined,
  allBodies: BodyRecord[]
): PlanetaryMultiWorldGroupInfo | null {
  if (!body || body.category !== 'Planet' || body.parentBodyId === null || body.parentBodyId === undefined) {
    return null;
  }
  const byId = new Map<number, BodyRecord>();
  for (const x of allBodies) byId.set(x.bodyId, x);

  const isStellarBary = (baryId: number): boolean => {
    const visited = new Set<number>();
    const stack = [baryId];
    while (stack.length > 0) {
      const cid = stack.pop()!;
      if (visited.has(cid)) continue;
      visited.add(cid);
      for (const ch of allBodies) {
        if (ch.parentBodyId !== cid) continue;
        if (ch.category === 'Star') return true;
        if (ch.category === 'Barycenter') stack.push(ch.bodyId);
      }
    }
    return false;
  };

  // Climb to top-most non-stellar planetary barycenter above `body`
  let rootBaryId: number | null = null;
  let curParentId: number | null | undefined = body.parentBodyId;
  const guard = new Set<number>();
  while (curParentId !== null && curParentId !== undefined && !guard.has(curParentId)) {
    guard.add(curParentId);
    const par = byId.get(curParentId);
    if (!par || par.category !== 'Barycenter' || isStellarBary(par.bodyId)) break;
    rootBaryId = par.bodyId;
    curParentId = par.parentBodyId;
  }
  if (rootBaryId === null) return null;

  const subBaryIds = new Set<number>();
  const primaryBodies: BodyRecord[] = [];
  const stack = [rootBaryId];
  const visited = new Set<number>();
  while (stack.length > 0) {
    const cid = stack.pop()!;
    if (visited.has(cid)) continue;
    visited.add(cid);
    for (const ch of allBodies) {
      if (ch.parentBodyId !== cid) continue;
      if (ch.category === 'Barycenter') {
        subBaryIds.add(ch.bodyId);
        stack.push(ch.bodyId);
      } else if (ch.category === 'Planet') {
        primaryBodies.push(ch);
      }
    }
  }
  if (primaryBodies.length < 2) return null;
  primaryBodies.sort((a, b) => a.bodyId - b.bodyId);

  const barycenterPairs: [number, number][] = [];
  for (const sbId of subBaryIds) {
    const kids = primaryBodies.filter(p => p.parentBodyId === sbId);
    if (kids.length >= 2) {
      barycenterPairs.push([kids[0].bodyId, kids[1].bodyId]);
    }
  }

  const tagOf = (x: BodyRecord) => (x.displaySuffix || x.displayName || String(x.bodyId)).trim().toUpperCase();
  const names = primaryBodies.slice(0, 5).map(m => m.displaySuffix || m.displayName).join(', ');
  if (primaryBodies.length >= 4 && subBaryIds.size >= 2) {
    const p0 = barycenterPairs[0] ? `(${tagOf(byId.get(barycenterPairs[0][0])!)}+${tagOf(byId.get(barycenterPairs[0][1])!)})` : '(A+B)';
    const p1 = barycenterPairs[1] ? `(${tagOf(byId.get(barycenterPairs[1][0])!)}+${tagOf(byId.get(barycenterPairs[1][1])!)})` : '(C+D)';
    return {
      kind: 'double_binary',
      barycenterId: rootBaryId,
      primaryBodies,
      barycenterPairs,
      reasonHint: `DOUBLE-BINARY WORLDS: ${primaryBodies.length} worlds (${names})`,
      architectureLabel: `${p0} ↔ ${p1}`
    };
  }
  if (primaryBodies.length >= 3 && subBaryIds.size >= 1) {
    const pairSet = new Set(barycenterPairs[0] ?? []);
    const solo = primaryBodies.find(m => !pairSet.has(m.bodyId)) ?? primaryBodies[0];
    const pStr = barycenterPairs[0]
      ? `(${tagOf(byId.get(barycenterPairs[0][0])!)}+${tagOf(byId.get(barycenterPairs[0][1])!)})`
      : '(A+B)';
    return {
      kind: 'trinary',
      barycenterId: rootBaryId,
      primaryBodies,
      barycenterPairs,
      reasonHint: `TRINARY WORLDS: ${primaryBodies.length} worlds (${names})`,
      architectureLabel: `${pStr} ↔ ${tagOf(solo)}`
    };
  }
  return {
    kind: 'binary_pair',
    barycenterId: rootBaryId,
    primaryBodies,
    barycenterPairs: [[primaryBodies[0].bodyId, primaryBodies[1].bodyId]],
    reasonHint: `BINARY PAIR: ${primaryBodies.map(s => s.displaySuffix || s.displayName).join(' & ')}`,
    architectureLabel: `${tagOf(primaryBodies[0])} ↔ ${tagOf(primaryBodies[1])}`
  };
}

// Module-level persistent snapshot memory (survives tab switching SYSTEM <-> SHIP/ARCHIVE/ATLAS/GALAXY
// AND hydrates from saved Atlas plates in SQLite so completed systems never re-snapshot on reload!)
const persistentAutoSnappedKeys = new Set<string>();
const persistentPostFssEvaluatedSystems = new Set<number>();
let atlasSnapshotsHydrated = false;
let atlasSnapshotsHydratePromise: Promise<void> | null = null;

function hydrateAtlasSnapshotKeys(): Promise<void> {
  if (atlasSnapshotsHydrated) return Promise.resolve();
  if (!atlasSnapshotsHydratePromise) {
    atlasSnapshotsHydratePromise = api
      .getAtlas()
      .then(atlas => {
        for (const s of atlas.snapshots ?? []) {
          if (!s.systemAddress) continue;
          if (s.bodyId === null || s.bodyId === undefined) {
            persistentAutoSnappedKeys.add(`${s.systemAddress}:system_wide`);
            persistentAutoSnappedKeys.add(`${s.systemAddress}:multi_exotic`);
            persistentAutoSnappedKeys.add(`${s.systemAddress}:multi_remnant`);
          } else {
            persistentAutoSnappedKeys.add(`${s.systemAddress}:${s.bodyId}`);
          }
          const hl = (s.headline ?? '').toUpperCase();
          const tagStr = (s.tags ?? []).join(' ').toUpperCase();
          const combined = `${hl} ${tagStr}`;
          if (tagStr.includes('1:1 STAR SCALE') || hl.includes('1:1 SCALE')) {
            persistentAutoSnappedKeys.add(`${s.systemAddress}:giant_lineup`);
          }
          if (combined.includes('MULTI-EXOTIC') || combined.includes('FULL SYSTEM')) {
            persistentAutoSnappedKeys.add(`${s.systemAddress}:system_wide`);
            persistentAutoSnappedKeys.add(`${s.systemAddress}:multi_exotic`);
            persistentAutoSnappedKeys.add(`${s.systemAddress}:multi_remnant`);
          }
          if (
            combined.includes('TRINARY') ||
            combined.includes('DOUBLE-BINARY') ||
            combined.includes('BINARY PAIR') ||
            combined.includes('CONTACT BINARY') ||
            combined.includes('NEAR-CONTACT') ||
            combined.includes('CLOSE EXOTIC BINARY') ||
            combined.includes('TIGHT') ||
            combined.includes('SYNTHETIC ASTROPHYSICS') ||
            combined.includes('MICROQUASAR') ||
            combined.includes('X-RAY BINARY') ||
            combined.includes('CATACLYSMIC') ||
            combined.includes('ROCHE MASS TRANSFER') ||
            combined.includes('COLLIDING-WIND') ||
            combined.includes('PINWHEEL') ||
            combined.includes('BLACK WIDOW') ||
            combined.includes('REDBACK') ||
            combined.includes('WIND-FED') ||
            combined.includes('EVAPORATING') ||
            combined.includes('TIDAL TEARDROP') ||
            combined.includes('GW INSPIRAL') ||
            combined.includes('KILONOVA') ||
            combined.includes('ROCHE-SHRED') ||
            combined.includes('DISINTEGRATING') ||
            combined.includes('PLASMA TORUS') ||
            combined.includes('DECRETION') ||
            combined.includes('PROTO-DISK') ||
            combined.includes('HEARTBEAT') ||
            combined.includes('MAGNETAR') ||
            combined.includes('ERGOSPHERE') ||
            combined.includes('TZO') ||
            combined.includes('THEORETICAL') ||
            combined.includes('WR BIPOLAR') ||
            combined.includes('LBV HYPERGIANT') ||
            combined.includes('AGB CARBON') ||
            combined.includes('SUPERGIANT DUST') ||
            combined.includes('CIRCUMBINARY') ||
            combined.includes('COMMON ENVELOPE') ||
            combined.includes('BOW SHOCK') ||
            combined.includes('JET SHIFT') ||
            combined.includes('EYEBALL WORLD') ||
            combined.includes('CRYO GEYSER') ||
            combined.includes('TROJAN')
          ) {
            persistentPostFssEvaluatedSystems.add(s.systemAddress);
            persistentAutoSnappedKeys.add(`${s.systemAddress}:star_cluster_any`);
            if (s.bodyId !== null && s.bodyId !== undefined) {
              persistentAutoSnappedKeys.add(`${s.systemAddress}:phen_any:${s.bodyId}`);
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        atlasSnapshotsHydrated = true;
      });
  }
  return atlasSnapshotsHydratePromise;
}


export const SystemOrrery3D: React.FC<SystemOrrery3DProps> = ({
  systemAddress,
  systemName = '',
  systemDisplayName = '',
  distanceFromSol = null,
  systemCoords = null,
  commanderName = '404NyanFound',
  dataSource = 'local',
  bodies,
  stations = [],
  selectedBodyId,
  scanPct,
  scannedBodyCount,
  bodyCount,
  isHonked = false,
  scanCompleteForSnaps = true,
  allBodiesFound,
  fssActive,
  saaActive,
  liveStatus = null,
  loadout = null,
  shipName = null,
  defaultShowDssRoute = true,
  defaultShowAstrophysicalInteractions = true,
  onToggleAstrophysicalInteractions,
  showGenesisForecast: controlledShowGenesis,
  onToggleGenesisForecast,
  genesisFocusTrigger = null,
  phenomenonActionTrigger = null,
  eclipsePreviewTrigger = null,
  dockHudToSidebar = false,
  futureEpochMY = 0,
  onResetFutureEpoch,
  baselineGenesisForecast = null,
  futureProjection = null,
  captureGenesisPlateSeq = 0,
  maxNonScoHaulLs = 50000,
  minDssCreditsPerMinute = 400000,
  simulatedTransitDistLs = null,
  galaxyReturnSeconds = null,
  onCancelGalaxyReturn,
  spotCheckZoom = false,
  streamMode = false,
  theme,
  controlTrigger,
  focusBodyTrigger = null,
  takeoverActive = false,
  allowAutoSnapshots = false,
  autoSnapPolicy = DEFAULT_AUTO_SNAP_POLICY,
  autoSnapshotTrigger = null,
  exportPlateTrigger = null,
  onPlateBusyChange,
  onAutoPlateComplete,
  onSelectBody
}) => {
  const [atlasReady, setAtlasReady] = useState<boolean>(() => atlasSnapshotsHydrated);
  useEffect(() => {
    if (atlasSnapshotsHydrated) return;
    let alive = true;
    void hydrateAtlasSnapshotKeys().then(() => {
      if (alive) setAtlasReady(true);
    });
    return () => { alive = false; };
  }, []);
  const initialPrefs = useMemo(() => loadOrreryPrefs(), []);
  const [graphicsPrefs, setGraphicsPrefs] = useState<GraphicsPrefs>(() => loadGraphicsPrefs());
  const graphicsPrefsRef = useRef(graphicsPrefs);
  graphicsPrefsRef.current = graphicsPrefs;
  useEffect(() => subscribeGraphicsPrefs(next => setGraphicsPrefs(next)), []);

  const [scaleMode, setScaleMode] = useState<OrreryScaleMode>(initialPrefs.scaleMode);
  const scaleModeRef = useRef<OrreryScaleMode>(scaleMode);
  scaleModeRef.current = scaleMode;
  const [showHabitableZone, setShowHabitableZone] = useState(initialPrefs.showHabitableZone);
  const [showAsteroidBelts, setShowAsteroidBelts] = useState(initialPrefs.showAsteroidBelts);
  const [showDayNight, setShowDayNight] = useState(initialPrefs.showDayNight);
  const [showOpticalBloom, setShowOpticalBloom] = useState(initialPrefs.showOpticalBloom);
  const showOpticalBloomRef = useRef(showOpticalBloom);
  showOpticalBloomRef.current = showOpticalBloom;
  const [showDssRoute, setShowDssRoute] = useState(defaultShowDssRoute);
  const [showAstroInteractions, setShowAstroInteractions] = useState(defaultShowAstrophysicalInteractions);
  const showAstroInteractionsRef = useRef(showAstroInteractions);
  showAstroInteractionsRef.current = showAstroInteractions;
  useEffect(() => {
    setShowAstroInteractions(defaultShowAstrophysicalInteractions);
  }, [defaultShowAstrophysicalInteractions]);
  const astroInteractions = useMemo(() => detectAstrophysicalInteractions(bodies), [bodies]);
  const [astroHudExpanded, setAstroHudExpanded] = useState(true);
  const [internalShowGenesis, setInternalShowGenesis] = useState(false);
  const showGenesisForecast = controlledShowGenesis !== undefined ? controlledShowGenesis : internalShowGenesis;
  const setShowGenesisForecast = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(showGenesisForecast) : next;
    setInternalShowGenesis(resolved);
    onToggleGenesisForecast?.(resolved);
  };
  const showGenesisForecastRef = useRef(showGenesisForecast);
  showGenesisForecastRef.current = showGenesisForecast;
  const computedGenesisForecast = useMemo(
    () =>
      baselineGenesisForecast && futureEpochMY === 0
        ? baselineGenesisForecast
        : computeGenesisForecast({
            systemName: systemDisplayName || systemName || 'UNKNOWN',
            bodies,
            bodyCount,
            scannedBodyCount,
            isHonked,
            allBodiesFound,
            dataSource
          }),
    [baselineGenesisForecast, futureEpochMY, systemDisplayName, systemName, bodies, bodyCount, scannedBodyCount, isHonked, allBodiesFound, dataSource]
  );
  const genesisForecast = computedGenesisForecast;
  const genesisBadgeCount = (baselineGenesisForecast ?? genesisForecast).candidates.length;
  const genesisForecastRef = useRef(genesisForecast);
  genesisForecastRef.current = genesisForecast;
  const futureProjectionRef = useRef(futureProjection);
  futureProjectionRef.current = futureProjection;
  const pendingGenesisPlateRef = useRef(false);
  const lastGenesisPlateSeqRef = useRef(0);
  useEffect(() => {
    if (captureGenesisPlateSeq > 0 && captureGenesisPlateSeq !== lastGenesisPlateSeqRef.current) {
      lastGenesisPlateSeqRef.current = captureGenesisPlateSeq;
      pendingGenesisPlateRef.current = true;
    }
  }, [captureGenesisPlateSeq]);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [plateMenuOpen, setPlateMenuOpen] = useState(false);
  const [plateDest, setPlateDest] = useState<'archive' | 'export_pictures'>('archive');
  const [solarCalOpen, setSolarCalOpen] = useState(false);
  const solarCalOpenRef = useRef(solarCalOpen);
  solarCalOpenRef.current = solarCalOpen;
  const [plateBanner, setPlateBanner] = useState<{
    phase: 'acquiring' | 'flash' | 'saved';
    label: string;
    postedToDiscord?: boolean;
    customSavedMessage?: string;
  } | null>(null);
  const plateBannerTimerRef = useRef<number | null>(null);
  const plateBannerSeqRef = useRef<number>(0);
  const clearPlateBannerTimer = () => {
    if (plateBannerTimerRef.current !== null) {
      window.clearTimeout(plateBannerTimerRef.current);
      plateBannerTimerRef.current = null;
    }
  };
  const scheduleClearPlateBanner = (delayMs: number, expectedSeq?: number) => {
    clearPlateBannerTimer();
    plateBannerTimerRef.current = window.setTimeout(() => {
      plateBannerTimerRef.current = null;
      if (expectedSeq !== undefined && plateBannerSeqRef.current !== expectedSeq) return;
      if (plateCaptureRef.current?.active) return;
      setPlateBanner(null);
    }, delayMs);
  };
  const plateMetaRef = useRef({
    systemAddress,
    systemName,
    systemDisplayName,
    distanceFromSol,
    commanderName: commanderName || '404NyanFound',
    shipName: shipName || 'E.X.V. Cepheid Horizon'
  });
  plateMetaRef.current = {
    systemAddress,
    systemName,
    systemDisplayName,
    distanceFromSol,
    commanderName: commanderName || '404NyanFound',
    shipName: shipName || 'E.X.V. Cepheid Horizon'
  };
  const plateCaptureRef = useRef<{
    active: boolean;
    bodyId: number;
    body: BodyRecord;
    isAuto: boolean;
    frameMode: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey';
    forcedFrameMode?: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey';
    bundleBarycenterId?: number;
    reasonHint?: string;
    recordBadge?: PersonalRecordBadge;
    returnToGalaxyAfter?: boolean;
    moonBodyIds: Set<number>;
    savedScaleMode: OrreryScaleMode;
    switchedScaleForPlate: boolean;
    elapsedSec: number;
    captured: boolean;
    capturedAtSec?: number;
    wait4k: boolean;
    ready4k: boolean;
    started4kRigMap?: unknown;
    savedMode: 'fit_system' | 'fit_star' | 'fit_route' | 'focus_body' | 'dss_focus' | 'surface_focus';
    savedManualZoom: boolean;
    savedYaw: number;
    savedPitch: number;
    savedDist: number;
    savedTarget: THREE.Vector3;
    exportMode?: 'archive' | 'export_pictures' | 'repost_discord';
    repostSnapshotId?: number;
  } | null>(null);
  const lastAutoSnapSeqRef = useRef<number>(-1);
  const lastExportPlateSeqRef = useRef<number>(-1);
  const autoSnappedKeysRef = useRef<Set<string>>(persistentAutoSnappedKeys);
  const [solarCalMap, setSolarCalMap] = useState<Record<string, SolarCalibrationEntry>>(() => loadSolarCalibrations());
  const solarCalMapRef = useRef(solarCalMap);
  solarCalMapRef.current = solarCalMap;
  const solarCalApiRef = useRef<{
    calibratePreset: (bodyId: number, preset: 'dawn' | 'noon' | 'dusk' | 'night', lonDeg: number) => number | null;
    nudge: (bodyId: number, deltaDeg: number) => number | null;
    reset: (bodyId: number) => void;
    getSolarEphemeris: (bodyId: number, latDeg: number, lonDeg: number) => SurfaceSolarEphemeris | null;
  } | null>(null);
  const [liveSolarEph, setLiveSolarEph] = useState<SurfaceSolarEphemeris | null>(null);
  const [eclipsesExpanded, setEclipsesExpanded] = useState<boolean>(true);
  const showDayNightRef = useRef(initialPrefs.showDayNight);
  showDayNightRef.current = showDayNight;
  const planetSurfaceRigMapRef = useRef<Map<number, {
    body: BodyRecord;
    mat: THREE.MeshStandardMaterial;
    cloudMat: THREE.MeshStandardMaterial | null;
    cloudShadowMat: THREE.ShaderMaterial | null;
    insolationEarth: number | null;
    useHiRes: boolean;
    basePack: ProceduralTexturePack | null;
    isUltra: boolean;
  }>>(new Map());
  // 4K Streaming LoD effect is mounted right below surfaceTelemetryRef once surfaceBody is resolved.
  const lightingRigRef = useRef<{
    ambient: THREE.AmbientLight;
    realAmbientIntensity: number;
    starLights: { light: THREE.PointLight; realIntensity: number }[];
  } | null>(null);
  const [legendExpanded, setLegendExpanded] = useState(initialPrefs.legendExpanded);
  const [surveyExpanded, setSurveyExpanded] = useState(initialPrefs.surveyExpanded);
  const [cameraModeUi, setCameraModeUi] = useState<'fit_system' | 'fit_star' | 'fit_route' | 'focus_body' | 'dss_focus' | 'surface_focus'>('fit_system');
  const [focusedStarIdUi, setFocusedStarIdUi] = useState<number | null>(null);
  const [preferredWarpIdx, setPreferredWarpIdx] = useState(initialPrefs.warpIdx);
  const preferredWarpIdxRef = useRef(initialPrefs.warpIdx);
  preferredWarpIdxRef.current = preferredWarpIdx;
  const [warpIdx, setWarpIdx] = useState(initialPrefs.warpIdx);
  const transitAutoLiveRef = useRef<boolean>(false);
  const [paused, setPaused] = useState(initialPrefs.paused);

  const dataShare = useMemo(() => computeSystemDataShare(bodies, dataSource), [bodies, dataSource]);
  const hasSplitTelemetry = dataShare.localCount > 0 && (dataShare.edsmCount > 0 || dataShare.eddnCount > 0 || dataShare.synthBaryCount > 0);
  const desyncCount = useMemo(() => {
    return bodies.filter(b => {
      const prov = getBodyProvenance(b, dataSource);
      if (prov === 'local') return false;
      if (prov === 'spansh' && (b.category === 'Star' || (b.meanAnomaly !== null && b.meanAnomaly !== undefined))) return false;
      const missingParent = b.category === 'Planet' && (b.parentBodyId === null || b.parentBodyId === undefined);
      const missingPhys = (b.category === 'Planet' || b.category === 'Star') && b.radius === null && b.mass === null;
      return missingParent || missingPhys || hasSplitTelemetry || prov === 'synthesized';
    }).length;
  }, [bodies, dataSource, hasSplitTelemetry]);

  // Track Twitch takeover snapshot so viewer !scale / !1:1 / !hz / !warp / !body commands
  // NEVER overwrite saved localStorage prefs and restore cleanly on auto-return!
  const takeoverActiveRef = useRef<boolean>(takeoverActive);
  takeoverActiveRef.current = takeoverActive;
  const savedTakeoverOrreryRef = useRef<{
    scaleMode: OrreryScaleMode;
    showHabitableZone: boolean;
    showAstroInteractions: boolean;
    warpIdx: number;
    preferredWarpIdx: number;
    paused: boolean;
    cameraMode: 'fit_system' | 'fit_star' | 'focus_body' | 'fit_route' | 'dss_focus' | 'surface_focus';
    focusedStarId: number | null;
  } | null>(null);
  const prevTakeoverActiveRef = useRef<boolean>(false);

  // Persist scale, user's chosen speed (preferredWarpIdx), pause & overlay toggles across sessions
  // (suppressed while a temporary Twitch viewer takeover is active!)
  useEffect(() => {
    if (takeoverActiveRef.current) return;
    try {
      const prefs: OrreryPrefs = {
        scaleMode: plateCaptureRef.current?.active ? plateCaptureRef.current.savedScaleMode : scaleMode,
        warpIdx: preferredWarpIdx,
        paused,
        showHabitableZone,
        showAsteroidBelts,
        showDayNight,
        showOpticalBloom,
        legendExpanded,
        surveyExpanded
      };
      window.localStorage.setItem(ORRERY_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [scaleMode, preferredWarpIdx, paused, showHabitableZone, showAsteroidBelts, showDayNight, showOpticalBloom, legendExpanded, surveyExpanded]);

  // Apply realistic day/night stellar luminance vs flat tactical lighting immediately without rebuilding the 3D scene
  useEffect(() => {
    const rig = lightingRigRef.current;
    if (!rig) return;
    if (showDayNight) {
      rig.ambient.intensity = rig.realAmbientIntensity;
      for (const sl of rig.starLights) {
        sl.light.intensity = sl.realIntensity;
      }
    } else {
      rig.ambient.intensity = 1.08;
      for (const sl of rig.starLights) {
        sl.light.intensity = sl.realIntensity * 0.32;
      }
    }
  }, [showDayNight]);

  const hasAsteroidBelts = useMemo(
    () => bodies.some(b => b.category === 'Star' && b.rings.some(r => /\bbelt\b/i.test(r.name))),
    [bodies]
  );

  const hasTidalLockedBodies = useMemo(
    () => bodies.some(b => b.category === 'Planet' && b.tidalLock === true),
    [bodies]
  );

  // Multi-star awareness: resolve each body's nearest HOST STAR ancestor (never zooms into gas giant moons!)
  const starsInSystem = useMemo(
    () => bodies.filter(b => b.category === 'Star').sort((a, b) => a.bodyId - b.bodyId),
    [bodies]
  );
  const isMultiStar = starsInSystem.length >= 2;

  const hostStarByBodyId = useMemo(() => {
    const byId = new Map<number, BodyRecord>();
    const childrenByParent = new Map<number, BodyRecord[]>();
    const starBySuffix = new Map<string, number>();
    for (const b of bodies) {
      byId.set(b.bodyId, b);
      if (b.parentBodyId !== null && b.parentBodyId !== undefined) {
        const list = childrenByParent.get(b.parentBodyId) ?? [];
        list.push(b);
        childrenByParent.set(b.parentBodyId, list);
      }
      if (b.category === 'Star') {
        const tag = (b.displaySuffix || '').trim().toUpperCase();
        if (tag) starBySuffix.set(tag, b.bodyId);
      }
    }

    const result = new Map<number, number>();
    for (const b of bodies) {
      // 1) Direct ancestor walk for planets/moons orbiting a specific star
      let curr: BodyRecord | undefined = b;
      const seen = new Set<number>();
      let foundStarId: number | null = null;
      while (curr && !seen.has(curr.bodyId)) {
        seen.add(curr.bodyId);
        if (curr.category === 'Star') {
          foundStarId = curr.bodyId;
          break;
        }
        curr = curr.parentBodyId !== null && curr.parentBodyId !== undefined ? byId.get(curr.parentBodyId) : undefined;
      }

      // 2) Circumbinary sub-system fallback (e.g. planet "BC 1" orbiting a Null Barycenter between Star B & Star C)
      if (foundStarId === null && b.category === 'Planet') {
        const suf = (b.displaySuffix || '').trim().toUpperCase();
        const leadLetters = suf.match(/^([A-Z]+)/)?.[1];
        if (leadLetters) {
          for (const ch of leadLetters) {
            const matchId = starBySuffix.get(ch);
            if (matchId !== undefined) {
              foundStarId = matchId;
              break;
            }
          }
        }
        // Fallback via parent barycenter's direct child star
        if (foundStarId === null && b.parentBodyId !== null && b.parentBodyId !== undefined) {
          const sibs = childrenByParent.get(b.parentBodyId) ?? [];
          const sibStar = sibs.find(s => s.category === 'Star');
          if (sibStar) foundStarId = sibStar.bodyId;
        }
      }

      if (foundStarId !== null) {
        result.set(b.bodyId, foundStarId);
      }
    }
    return result;
  }, [bodies]);

  // Surface / Orbital Glide active body detection
  const surfaceBody = useMemo<BodyRecord | null>(() => {
    if (!liveStatus?.surfaceEngaged) return null;
    if (liveStatus.bodyName) {
      const m = bodies.find(b => b.name.toLowerCase() === liveStatus.bodyName!.toLowerCase());
      if (m) return m;
    }
    if (selectedBodyId !== null) {
      const m = bodies.find(b => b.bodyId === selectedBodyId && b.category === 'Planet');
      if (m) return m;
    }
    return null;
  }, [liveStatus?.surfaceEngaged, liveStatus?.bodyName, bodies, selectedBodyId]);

  const calTargetBody = useMemo<BodyRecord | null>(() => {
    if (surfaceBody) return surfaceBody;
    if (selectedBodyId !== null) {
      const sel = bodies.find(b => b.bodyId === selectedBodyId);
      if (sel && sel.category === 'Planet') return sel;
    }
    return null;
  }, [surfaceBody, selectedBodyId, bodies]);

  const activeCalEntry = calTargetBody ? solarCalMap[`${systemAddress}:${calTargetBody.bodyId}`] ?? null : null;
  const calRefLonDeg =
    calTargetBody && surfaceBody && calTargetBody.bodyId === surfaceBody.bodyId && liveStatus?.longitude !== null && liveStatus?.longitude !== undefined
      ? liveStatus.longitude
      : 0;
  const calRefLatDeg =
    calTargetBody && surfaceBody && calTargetBody.bodyId === surfaceBody.bodyId && liveStatus?.latitude !== null && liveStatus?.latitude !== undefined
      ? liveStatus.latitude
      : null;

  const handleSolarPreset = (preset: 'dawn' | 'noon' | 'dusk' | 'night') => {
    if (!calTargetBody || !solarCalApiRef.current) return;
    const offsetRad = solarCalApiRef.current.calibratePreset(calTargetBody.bodyId, preset, calRefLonDeg);
    if (offsetRad === null) return;
    const next = saveSolarCalibration(systemAddress, calTargetBody.bodyId, {
      offsetRad,
      calibratedAtUtc: new Date().toISOString(),
      preset
    });
    setSolarCalMap(next);
  };

  const handleSolarNudge = (deltaDeg: number) => {
    if (!calTargetBody || !solarCalApiRef.current) return;
    const offsetRad = solarCalApiRef.current.nudge(calTargetBody.bodyId, deltaDeg);
    if (offsetRad === null) return;
    const next = saveSolarCalibration(systemAddress, calTargetBody.bodyId, {
      offsetRad,
      calibratedAtUtc: new Date().toISOString(),
      preset: 'custom'
    });
    setSolarCalMap(next);
  };

  const handleSolarReset = () => {
    if (!calTargetBody || !solarCalApiRef.current) return;
    solarCalApiRef.current.reset(calTargetBody.bodyId);
    const next = saveSolarCalibration(systemAddress, calTargetBody.bodyId, null);
    setSolarCalMap(next);
  };

  // Resolve in-system locked target (from Status.json Destination) & ship's last known origin body
  const lockedTargetBody = useMemo<BodyRecord | null>(() => {
    if (!liveStatus || liveStatus.destinationSystem !== systemAddress) return null;
    if (liveStatus.destinationBody === null || liveStatus.destinationBody === undefined) return null;
    return bodies.find(b => b.bodyId === liveStatus.destinationBody) ?? null;
  }, [liveStatus, systemAddress, bodies]);

  const shipOriginBody = useMemo<BodyRecord | null>(() => {
    if (liveStatus?.shipOriginBodyId !== null && liveStatus?.shipOriginBodyId !== undefined) {
      const m = bodies.find(b => b.bodyId === liveStatus.shipOriginBodyId);
      if (m) return m;
    }
    if (liveStatus?.bodyName) {
      const m = bodies.find(b => b.name.toLowerCase() === liveStatus.bodyName!.toLowerCase());
      if (m) return m;
    }
    // Default origin: primary arrival star (lowest distanceFromArrivalLS / lowest bodyId)
    const stars = bodies
      .filter(b => b.category === 'Star')
      .sort((a, b) => (a.distanceFromArrivalLS ?? a.bodyId) - (b.distanceFromArrivalLS ?? b.bodyId));
    return stars[0] ?? bodies[0] ?? null;
  }, [liveStatus?.shipOriginBodyId, liveStatus?.bodyName, bodies]);

  // Live 3D Solar Eclipse & Moon Shadow Transit Predictor (next 48h, ±15s contact precision on 0.00046 ls Cobra ephemeris!)
  const upcomingEclipses = useMemo<EclipsePrediction[]>(
    () => predictSystemEclipses(bodies, Math.floor(Date.now() / 60_000) * 60, 48, 4),
    [bodies, systemAddress]
  );

  // Refresh live spherical-astronomy Local Solar Time & Sunrise/Sunset countdown while Solar Sync popover is open
  useEffect(() => {
    if (!solarCalOpen || !calTargetBody) {
      setLiveSolarEph(null);
      return;
    }
    const updateEph = () => {
      const eph = solarCalApiRef.current?.getSolarEphemeris(
        calTargetBody.bodyId,
        calRefLatDeg ?? 0,
        calRefLonDeg
      ) ?? null;
      setLiveSolarEph(eph);
    };
    updateEph();
    const id = window.setInterval(updateEph, 1000);
    return () => window.clearInterval(id);
  }, [solarCalOpen, calTargetBody, calRefLatDeg, calRefLonDeg, activeCalEntry]);

  const handlePreviewEclipse = (ec: EclipsePrediction) => {
    const nowSec = Date.now() / 1000;
    warpOffsetSecRef.current = ec.peakEpochSec - nowSec;
    transitAutoLiveRef.current = false;
    setPaused(true);
    setWarpIdx(0);
    handleManualSelectBody(ec.targetBodyId);
  };

  // Real-time 3D Ephemeris Multi-Stop DSS Route Planner (SCO auto-detected from fitted FSD!)
  const dssPlan = useMemo(
    () => planOptimalDssRoute(bodies, shipOriginBody, loadout, { maxNonScoHaulLs, minCreditsPerMinute: minDssCreditsPerMinute }),
    [bodies, shipOriginBody, loadout, maxNonScoHaulLs, minDssCreditsPerMinute]
  );

  const totalDssCount = dssPlan.recommended.length + dssPlan.skippedLongHaul.length + dssPlan.mapped.length;
  const unmappedDssCount = dssPlan.recommended.length;

  const dssRouteRef = useRef<{ show: boolean; originId: number | null; stopIds: number[] }>({
    show: false,
    originId: null,
    stopIds: []
  });
  dssRouteRef.current = {
    show: showDssRoute && (allBodiesFound || dssPlan.recommended.length >= 2) && dssPlan.recommended.length > 0,
    originId: shipOriginBody?.bodyId ?? null,
    stopIds: dssPlan.recommended.map(s => s.body.bodyId)
  };

  const arrivedAtLockedTarget = useMemo(() => {
    if (!lockedTargetBody) return false;
    if (saaActive) return true;
    if (liveStatus?.bodyName && liveStatus.bodyName.toLowerCase() === lockedTargetBody.name.toLowerCase()) return true;
    if (shipOriginBody && shipOriginBody.bodyId === lockedTargetBody.bodyId) return true;
    return false;
  }, [lockedTargetBody, saaActive, liveStatus?.bodyName, shipOriginBody]);

  const transitRef = useRef<{
    originId: number | null;
    targetId: number | null;
    arrived: boolean;
    supercruise: boolean;
  }>({ originId: null, targetId: null, arrived: false, supercruise: false });
  transitRef.current = {
    originId: shipOriginBody?.bodyId ?? null,
    targetId: lockedTargetBody?.bodyId ?? null,
    arrived: arrivedAtLockedTarget,
    supercruise: !!liveStatus?.supercruise
  };

  // Determine the active star's Goldilocks AU bounds for the HUD key (tracks selected star or selected planet's host star)
  const activeGoldilocks = useMemo<GoldilocksInfo | null>(() => {
    const byId = new Map<number, BodyRecord>();
    for (const b of bodies) byId.set(b.bodyId, b);

    if (selectedBodyId !== null) {
      let curr: BodyRecord | undefined = byId.get(selectedBodyId);
      const visited = new Set<number>();
      while (curr && !visited.has(curr.bodyId)) {
        visited.add(curr.bodyId);
        const hz = computeStarGoldilocks(curr);
        if (hz) return hz;
        curr = curr.parentBodyId !== null && curr.parentBodyId !== undefined ? byId.get(curr.parentBodyId) : undefined;
      }
    }

    const stars = bodies.filter(b => b.category === 'Star').sort((a, b) => a.bodyId - b.bodyId);
    for (const s of stars) {
      const hz = computeStarGoldilocks(s);
      if (hz) return hz;
    }
    return null;
  }, [bodies, selectedBodyId]);

  useEffect(() => {
    if (!controlTrigger) return;
    const cmd = controlTrigger.command;
    if (cmd === 'scale:true_au') {
      manualZoomRef.current = false;
      setScaleMode('true_au');
    } else if (cmd === 'scale:true_1to1' || cmd === 'scale:1to1' || cmd === 'scale:1:1') {
      manualZoomRef.current = false;
      setScaleMode('true_1to1');
    } else if (cmd === 'scale:log') {
      manualZoomRef.current = false;
      setScaleMode('log');
    } else if (cmd === 'scale') {
      manualZoomRef.current = false;
      setScaleMode(m => (m === 'log' ? 'true_au' : m === 'true_au' ? 'true_1to1' : 'log'));
    } else if (cmd === 'hz') {
      setShowHabitableZone(v => !v);
    } else if (cmd === 'astro') {
      setShowAstroInteractions(v => !v);
    } else if (cmd === 'astro:on') {
      setShowAstroInteractions(true);
    } else if (cmd === 'astro:off') {
      setShowAstroInteractions(false);
    } else if (cmd.startsWith('warp:')) {
      const arg = cmd.slice(5);
      if (arg === 'pause' || arg === 'stop' || arg === '0') {
        setPaused(true);
      } else if (arg === 'toggle') {
        setPaused(p => !p);
      } else if (arg === 'play' || arg === 'resume') {
        setPaused(false);
      } else if (arg === '1x' || arg === '1' || arg === 'live' || arg === 'realtime' || arg === 'now') {
        warpOffsetSecRef.current = 0;
        transitAutoLiveRef.current = false;
        setPaused(false);
        if (!takeoverActiveRef.current) setPreferredWarpIdx(0);
        setWarpIdx(0);
      } else if (arg === '10kx' || arg === '10k') {
        transitAutoLiveRef.current = false;
        setPaused(false);
        if (!takeoverActiveRef.current) setPreferredWarpIdx(1);
        setWarpIdx(1);
      } else if (arg === '100kx' || arg === '100k' || arg === '100x') {
        transitAutoLiveRef.current = false;
        setPaused(false);
        if (!takeoverActiveRef.current) setPreferredWarpIdx(2);
        setWarpIdx(2);
      } else if (arg === '1mx' || arg === '1m') {
        transitAutoLiveRef.current = false;
        setPaused(false);
        if (!takeoverActiveRef.current) setPreferredWarpIdx(3);
        setWarpIdx(3);
      } else if (arg === '10mx' || arg === '10m') {
        transitAutoLiveRef.current = false;
        setPaused(false);
        if (!takeoverActiveRef.current) setPreferredWarpIdx(4);
        setWarpIdx(4);
      } else {
        transitAutoLiveRef.current = false;
        setPaused(false);
        setWarpIdx(i => {
          const next = (i + 1) % TIME_WARPS.length;
          if (!takeoverActiveRef.current) setPreferredWarpIdx(next);
          return next;
        });
      }
    }
  }, [controlTrigger]);

  // Snapshot pre-takeover Orrery state when a Twitch takeover starts, and restore it cleanly when auto-return fires!
  useEffect(() => {
    const wasActive = prevTakeoverActiveRef.current;
    prevTakeoverActiveRef.current = takeoverActive;
    if (takeoverActive && !wasActive) {
      if (!savedTakeoverOrreryRef.current) {
        savedTakeoverOrreryRef.current = {
          scaleMode: plateCaptureRef.current?.active ? plateCaptureRef.current.savedScaleMode : scaleModeRef.current,
          showHabitableZone,
          showAstroInteractions,
          warpIdx,
          preferredWarpIdx: preferredWarpIdxRef.current,
          paused,
          cameraMode: cameraModeRef.current,
          focusedStarId: focusedStarIdRef.current
        };
      }
    } else if (!takeoverActive && wasActive && savedTakeoverOrreryRef.current) {
      const saved = savedTakeoverOrreryRef.current;
      savedTakeoverOrreryRef.current = null;
      if (!plateCaptureRef.current?.active) {
        if (saved.scaleMode !== scaleModeRef.current) {
          manualZoomRef.current = false;
          setScaleMode(saved.scaleMode);
        }
        setShowHabitableZone(saved.showHabitableZone);
        setShowAstroInteractions(saved.showAstroInteractions);
        setPreferredWarpIdx(saved.preferredWarpIdx);
        setWarpIdx(saved.warpIdx);
        setPaused(saved.paused);
        if (saved.warpIdx === 0) warpOffsetSecRef.current = 0;

        // Restore pre-takeover camera mode cleanly (un-focusing viewer !body zoom back to system/star/route!)
        if (!prevSaaActiveRef.current && !prevSurfaceEngagedRef.current) {
          clearHighValueCooldown();
          const restoreMode =
            saved.cameraMode === 'focus_body' && !spotCheckZoomRef.current
              ? (saved.focusedStarId !== null ? 'fit_star' : 'fit_system')
              : saved.cameraMode;
          cameraModeRef.current = restoreMode;
          manualZoomRef.current = false;
          setCameraModeUi(restoreMode);
          if (restoreMode === 'fit_system') {
            focusedStarIdRef.current = null;
            setFocusedStarIdUi(null);
            camRef.current.desiredTarget.set(0, 0, 0);
            camRef.current.desiredDist = fitDistRef.current;
            applyAntiEdgeOnFraming();
          } else if (restoreMode === 'fit_star' && saved.focusedStarId !== null) {
            focusedStarIdRef.current = saved.focusedStarId;
            setFocusedStarIdUi(saved.focusedStarId);
            applyAntiEdgeOnFraming(starPlaneNormalMapRef.current.get(saved.focusedStarId));
          } else if (restoreMode === 'focus_body') {
            snapSpotCheckCamRef.current = true;
          }
        }
      }
    }
  }, [takeoverActive, showHabitableZone, warpIdx, paused]);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);

  // Release the single shared WebGL context cleanly when SystemOrrery3D unmounts
  // so Chromium/WebView2 never accumulates stale contexts or evicts GalaxyMap3D!
  useEffect(() => {
    return () => {
      const r = rendererRef.current;
      rendererRef.current = null;
      if (r) {
        const el = r.domElement;
        r.dispose();
        r.forceContextLoss();
        if (el.parentNode) el.parentNode.removeChild(el);
      }
    };
  }, []);
  const simDaysRef = useRef<HTMLSpanElement | null>(null);
  // Real-time ephemeris offset: 0 = exact live UTC orbital positions! Non-zero only when warping ahead.
  const warpOffsetSecRef = useRef<number>(0);
  const lastSystemAddrRef = useRef<number | null>(null);
  if (lastSystemAddrRef.current !== systemAddress) {
    lastSystemAddrRef.current = systemAddress;
    warpOffsetSecRef.current = 0;
  }

  const selectedRef = useRef(selectedBodyId);
  selectedRef.current = selectedBodyId;
  const onSelectRef = useRef(onSelectBody);
  onSelectRef.current = onSelectBody;
  const simConfigRef = useRef({ mult: TIME_WARPS[initialPrefs.warpIdx].mult, paused: initialPrefs.paused });
  simConfigRef.current = { mult: TIME_WARPS[warpIdx].mult, paused };

  const hasActiveTransitRoute = !!(
    lockedTargetBody &&
    shipOriginBody &&
    !arrivedAtLockedTarget &&
    lockedTargetBody.bodyId !== shipOriginBody.bodyId
  );

  // True 3D light-second separation between origin & locked destination body
  const transitEstDistLs = useMemo<number | null>(() => {
    if (!hasActiveTransitRoute || !shipOriginBody || !lockedTargetBody) return null;
    if (simulatedTransitDistLs !== null && simulatedTransitDistLs > 0) return Math.round(simulatedTransitDistLs);
    const posMap = computeRealTimePositionsLs(bodies, Date.now() / 1000);
    const p0 = posMap.get(shipOriginBody.bodyId);
    const p1 = posMap.get(lockedTargetBody.bodyId);
    if (p0 && p1) {
      const d = p0.distanceTo(p1);
      if (Number.isFinite(d) && d > 0.5) return Math.round(d);
    }
    const d1 = shipOriginBody.distanceFromArrivalLS ?? 0;
    const d2 = lockedTargetBody.distanceFromArrivalLS ?? 0;
    const delta = Math.abs(d2 - d1);
    return Math.round(delta > 1 ? delta : Math.max(d2, 25));
  }, [hasActiveTransitRoute, shipOriginBody, lockedTargetBody, bodies, simulatedTransitDistLs]);

  // Camera choreography state machine:
  // - 'fit_system': centered at (0,0,0), auto-zoomed to fit whole system
  // - 'fit_star': in binary/trinary systems, centered on the active host star's sub-system (NEVER gas giants)
  // - 'fit_route': centered at route midpoint, auto-zoomed to keep full origin -> locked target route in view
  // - 'dss_focus': zoomed tightly onto the planet currently being DSS-probed (saaActive === true)
  // - 'surface_focus': locked onto the moon/planet during Orbital Glide, Touchdown, SRV, or On Foot EVA
  // - 'focus_body': zoomed onto a body (auto high-value finds auto-return after 7s cooldown!)
  const cameraModeRef = useRef<'fit_system' | 'fit_star' | 'fit_route' | 'focus_body' | 'dss_focus' | 'surface_focus'>('fit_system');
  const manualZoomRef = useRef<boolean>(false);
  const manualSurfaceOrbitRef = useRef<boolean>(false);
  const shipLabelRef = useRef<string>('TYPE-10 DEFENDER');
  shipLabelRef.current = (shipName?.trim() || 'TYPE-10 DEFENDER').toUpperCase();
  const fitDistRef = useRef<number>(76);
  const focusedStarIdRef = useRef<number | null>(null);
  const starExtentMapRef = useRef<Map<number, number>>(new Map());
  const subSystemCenterMapRef = useRef<Map<number, number>>(new Map());
  const starPlaneNormalMapRef = useRef<Map<number, THREE.Vector3>>(new Map());
  const systemPlaneNormalRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 1, 0));
  const lastFocusSystemRef = useRef<number | null>(null);
  const prevSelectedBodyIdRef = useRef<number | null>(null);
  const prevSaaActiveRef = useRef<boolean>(false);
  const prevSurfaceEngagedRef = useRef<boolean>(false);
  const prevAllBodiesFoundRef = useRef<boolean>(allBodiesFound);
  const allBodiesFoundRef = useRef<boolean>(allBodiesFound);
  allBodiesFoundRef.current = allBodiesFound;
  const unmappedDssCountRef = useRef<number>(unmappedDssCount);
  unmappedDssCountRef.current = unmappedDssCount;
  const prevRouteKeyRef = useRef<string>('');
  const highValueCooldownRef = useRef<number | null>(null);
  const subSystemCooldownRef = useRef<number | null>(null);
  const bodiesRef = useRef<BodyRecord[]>(bodies);
  bodiesRef.current = bodies;
  const plateQueueRef = useRef<{
    bodyId: number | null;
    isAuto: boolean;
    reasonHint?: string;
    recordBadge?: PersonalRecordBadge;
    returnToGalaxyAfter?: boolean;
    forcedFrameMode?: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey';
    forcedScaleMode?: OrreryScaleMode;
    bundleBarycenterId?: number;
    exportMode?: 'archive' | 'export_pictures' | 'repost_discord';
    repostSnapshotId?: number;
  }[]>([]);
  // Defer auto-snapshots on notable ringed worlds until the CMDR probes their ring(s) so the
  // resulting Option B Ring Resource Blueprint includes all discovered mineral hotspots!
  const pendingRingScanRef = useRef<{
    systemAddress: number;
    bodyIds: Set<number>;
    partialTimers: Map<number, number>;
  }>({ systemAddress: -1, bodyIds: new Set(), partialTimers: new Map() });
  const onPlateBusyChangeRef = useRef<((busy: boolean) => void) | undefined>(onPlateBusyChange);
  onPlateBusyChangeRef.current = onPlateBusyChange;
  const onAutoPlateCompleteRef = useRef<((returnToGalaxy: boolean) => void) | undefined>(onAutoPlateComplete);
  onAutoPlateCompleteRef.current = onAutoPlateComplete;
  // Defer bundled / multi-body plates (system-wide records, most_moons, & barycenter binary-planet pairs)
  // until FSS hits 100% completion so all moons/siblings are present and bundled cleanly 1 at a time!
  const pendingPostFssRef = useRef<{
    systemAddress: number;
    records: Map<string, { bodyId: number | null; reasonHint?: string; recordBadge?: PersonalRecordBadge }>;
    barycenterCandidates: Set<number>;
  }>({ systemAddress: -1, records: new Map(), barycenterCandidates: new Set() });
  const postFssEvaluatedSysRef = useRef<number | null>(null);
  const pendingCameraActionRef = useRef<{
    mode: 'fit_system' | 'fit_star' | 'focus_body' | 'fit_route' | 'dss_focus' | 'surface_focus';
    hostStarId?: number | null;
    dist?: number;
    snapSpotCheck?: boolean;
  } | null>(null);
  const spotCheckZoomRef = useRef<boolean>(false);
  spotCheckZoomRef.current = spotCheckZoom;
  const snapSpotCheckCamRef = useRef<boolean>(false);
  const saaActiveRef = useRef<boolean>(false);
  saaActiveRef.current = saaActive;
  const fssActiveRef = useRef<boolean>(false);
  fssActiveRef.current = fssActive;
  // Strictly resolve a Planet body for DSS probe visuals & camera focus (NEVER probe a Star or Barycenter!)
  const dssPlanetCandidate =
    (lockedTargetBody?.category === 'Planet' ? lockedTargetBody : null) ??
    (shipOriginBody?.category === 'Planet' ? shipOriginBody : null) ??
    (bodies.find(b => b.bodyId === selectedBodyId && b.category === 'Planet') ?? null);
  const dssBodyIdRef = useRef<number | null>(null);
  dssBodyIdRef.current = saaActive && dssPlanetCandidate ? dssPlanetCandidate.bodyId : null;
  const shipAnchorBodyIdRef = useRef<number | null>(null);
  shipAnchorBodyIdRef.current =
    (arrivedAtLockedTarget && lockedTargetBody ? lockedTargetBody.bodyId : null) ??
    shipOriginBody?.bodyId ??
    null;
  const surfaceBodyIdRef = useRef<number | null>(null);
  surfaceBodyIdRef.current = surfaceBody?.bodyId ?? null;
  const surfaceTelemetryRef = useRef<{
    engaged: boolean;
    lat: number;
    lon: number;
    heading: number | null;
    alt: number | null;
    colorHex: number;
    colorCss: string;
    tag: string;
  }>({ engaged: false, lat: 0, lon: 0, heading: null, alt: null, colorHex: 0x34d399, colorCss: '#34d399', tag: 'LANDED' });
  surfaceTelemetryRef.current = {
    engaged: !!(liveStatus?.surfaceEngaged && surfaceBody),
    lat: liveStatus?.latitude ?? 0,
    lon: liveStatus?.longitude ?? 0,
    heading: liveStatus?.heading ?? null,
    alt: liveStatus?.altitude ?? null,
    colorHex: liveStatus?.onFoot ? 0xc084fc : liveStatus?.inSrv ? 0xfbbf24 : liveStatus?.glideMode ? 0x38bdf8 : 0x34d399,
    colorCss: liveStatus?.onFoot ? '#c084fc' : liveStatus?.inSrv ? '#fbbf24' : liveStatus?.glideMode ? '#38bdf8' : '#34d399',
    tag: liveStatus?.onFoot ? 'EVA' : liveStatus?.inSrv ? 'SRV' : liveStatus?.glideMode ? 'GLIDE' : 'CMDR'
  };

  // Game-Engine Settled-Focus 4K Streaming LoD (4096×2048 on dedicated background Web Worker!):
  // Keeps zooming/orbiting at 100% locked 60 FPS with 0ms main-thread work, waits for a 550ms grace period
  // once selection settles, then streams 4K color + Sobel normal + clouds from a background CPU core!
  const activeHero4kId = liveStatus?.surfaceEngaged && surfaceBody ? surfaceBody.bodyId : selectedBodyId;
  useEffect(() => {
    setPinnedHeroBody(activeHero4kId);
    if (activeHero4kId === null) return;
    let cancelled = false;
    const apply4kPack = (
      rig: {
        body: BodyRecord;
        mat: THREE.MeshStandardMaterial;
        cloudMat: THREE.MeshStandardMaterial | null;
        cloudShadowMat: THREE.ShaderMaterial | null;
        insolationEarth: number | null;
        isUltra: boolean;
      },
      uhd: ReturnType<typeof getCached4KPlanetTextures>
    ) => {
      if (!uhd || rig.isUltra) return;
      rig.mat.map = uhd.map;
      rig.mat.normalMap = uhd.normalMap ?? null;
      rig.mat.roughnessMap = uhd.roughnessMap ?? null;
      rig.mat.emissiveMap = uhd.emissiveMap ?? null;
      rig.mat.needsUpdate = true;
      if (rig.cloudMat && uhd.cloudMap) {
        rig.cloudMat.map = uhd.cloudMap;
        rig.cloudMat.needsUpdate = true;
      }
      if (rig.cloudShadowMat && uhd.cloudMap) {
        rig.cloudShadowMat.uniforms.uCloudMap.value = uhd.cloudMap;
      }
      rig.isUltra = true;
    };

    // Fast path: if this planet's 4K pack is already cached in VRAM, swap immediately (0ms)!
    const instantRig = planetSurfaceRigMapRef.current.get(activeHero4kId);
    if (instantRig && !instantRig.isUltra && instantRig.body.category === 'Planet') {
      const hit4k = getCached4KPlanetTextures(systemAddress, instantRig.body, instantRig.insolationEarth);
      if (hit4k) {
        apply4kPack(instantRig, hit4k);
        return;
      }
    }

    // Settled-zoom grace period (550ms) so rapid clicks & camera glides run untouched at 60 FPS
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const rig = planetSurfaceRigMapRef.current.get(activeHero4kId);
      if (!rig || rig.isUltra || rig.body.category !== 'Planet') return;
      void getProceduralBodyTexturesWorker4K(
        systemAddress,
        rig.body,
        rig.insolationEarth,
        () => cancelled
      ).then(uhd4k => {
        if (cancelled || !uhd4k || rig.isUltra) return;
        apply4kPack(rig, uhd4k);
      });
    }, 550);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeHero4kId, systemAddress]);

  const clearHighValueCooldown = () => {
    if (highValueCooldownRef.current) {
      window.clearTimeout(highValueCooldownRef.current);
      highValueCooldownRef.current = null;
    }
    if (subSystemCooldownRef.current) {
      window.clearTimeout(subSystemCooldownRef.current);
      subSystemCooldownRef.current = null;
    }
  };

  useEffect(() => () => clearHighValueCooldown(), []);

  const camRef = useRef({
    yaw: 0.55,
    pitch: 0.58,
    dist: 76,
    target: new THREE.Vector3(0, 0, 0),
    desiredYaw: 0.55,
    desiredPitch: 0.58,
    desiredDist: 76,
    desiredTarget: new THREE.Vector3(0, 0, 0)
  });

  // Anti-edge-on & anti-flat-vertical framing: keeps inclined or near-vertical orbital planes at a
  // graceful 3D oblique perspective (never collapsed edge-on AND never dead-flat 2D!)
  const applyAntiEdgeOnFraming = (planeNormal?: THREE.Vector3) => {
    if (plateCaptureRef.current?.active) return;
    const rawN = planeNormal ?? systemPlaneNormalRef.current;
    const nLen = rawN.length();
    const n = nLen > 1e-6 ? rawN.clone().divideScalar(nLen) : new THREE.Vector3(0, 1, 0);
    if (n.y < 0) n.negate();

    const cam = camRef.current;
    let p = cam.desiredPitch;
    let y = cam.desiredYaw;

    const evalDot = (pitch: number, yaw: number) => {
      const vx = Math.cos(pitch) * Math.sin(yaw);
      const vy = Math.sin(pitch);
      const vz = Math.cos(pitch) * Math.cos(yaw);
      return Math.abs(vx * n.x + vy * n.y + vz * n.z);
    };

    if (n.y < 0.55) {
      // Steeply tilted or nearly vertical sub-system plane (e.g., secondary star inclined >56°):
      // Frame at a comfortable mid-low pitch with a ~26° oblique azimuth offset from the plane normal
      // so the disc shows clear 3D depth instead of edge-on collapse or a flat vertical bullseye.
      const faceYaw = Math.atan2(n.x, n.z);
      const candA = faceYaw + 0.45;
      const candB = faceYaw - 0.45;
      const dA = Math.abs(Math.atan2(Math.sin(candA - y), Math.cos(candA - y)));
      const dB = Math.abs(Math.atan2(Math.sin(candB - y), Math.cos(candB - y)));
      const chosenYaw = dA <= dB ? candA : candB;
      const yawDelta = Math.atan2(Math.sin(chosenYaw - y), Math.cos(chosenYaw - y));
      y = y + yawDelta;
      p = Math.max(0.28, Math.min(0.46, p));
      if (evalDot(p, y) < 0.56) {
        const directDelta = Math.atan2(Math.sin(faceYaw - y), Math.cos(faceYaw - y));
        y = y + directDelta * 0.55;
      }
    } else {
      const minPitch = 0.56;
      p = Math.max(minPitch, Math.min(1.12, p));
      const dot = evalDot(p, y);
      if (dot < 0.52) {
        const horiz = Math.hypot(n.x, n.z);
        if (horiz > 0.08) {
          const targetYaw = Math.atan2(n.x, n.z);
          const delta = Math.atan2(Math.sin(targetYaw - y), Math.cos(targetYaw - y));
          y = y + delta;
        }
        p = Math.max(0.64, p);
      }
    }
    cam.desiredYaw = y;
    cam.desiredPitch = p;
  };

  // Reset to centered full-system auto-fit whenever switching to a new system
  useEffect(() => {
    if (lastFocusSystemRef.current !== systemAddress) {
      lastFocusSystemRef.current = systemAddress;
      prevSelectedBodyIdRef.current = selectedBodyId;
      prevAllBodiesFoundRef.current = allBodiesFound;
      clearHighValueCooldown();
      plateCaptureRef.current = null;
      plateQueueRef.current = [];
      pendingCameraActionRef.current = null;
      setPlateBanner(null);
      focusedStarIdRef.current = null;
      setFocusedStarIdUi(null);
      transitAutoLiveRef.current = false;
      setWarpIdx(preferredWarpIdxRef.current);
      cameraModeRef.current = 'fit_system';
      manualZoomRef.current = false;
      setCameraModeUi('fit_system');
      camRef.current.desiredTarget.set(0, 0, 0);
      camRef.current.desiredPitch = 0.58;
    }
  }, [systemAddress, selectedBodyId, allBodiesFound]);

  // 0) Orbital Glide / Surface Touchdown / SRV / On Foot: lock camera cleanly onto the planet/moon!
  const isSurfaceEngaged = !!surfaceBody;
  useEffect(() => {
    const wasSurface = prevSurfaceEngagedRef.current;
    prevSurfaceEngagedRef.current = isSurfaceEngaged;
    if (isSurfaceEngaged && surfaceBody) {
      clearHighValueCooldown();
      // Temporarily lock to LIVE 1× real-time during surface landing/glide without overwriting user's preferred warp!
      warpOffsetSecRef.current = 0;
      transitAutoLiveRef.current = true;
      setPaused(false);
      setWarpIdx(0);
      if (plateCaptureRef.current?.active) {
        pendingCameraActionRef.current = { mode: 'surface_focus' };
        return;
      }
      cameraModeRef.current = 'surface_focus';
      manualZoomRef.current = false;
      manualSurfaceOrbitRef.current = false;
      setCameraModeUi('surface_focus');
    } else if (wasSurface && !isSurfaceEngaged && cameraModeRef.current === 'surface_focus') {
      if (!hasActiveTransitRoute && transitAutoLiveRef.current) {
        transitAutoLiveRef.current = false;
        setWarpIdx(preferredWarpIdxRef.current);
      }
      const nextMode = hasActiveTransitRoute
        ? 'fit_route'
        : isMultiStar && focusedStarIdRef.current !== null
          ? 'fit_star'
          : 'fit_system';
      cameraModeRef.current = nextMode;
      manualZoomRef.current = false;
      setCameraModeUi(nextMode);
      if (nextMode === 'fit_system') {
        camRef.current.desiredTarget.set(0, 0, 0);
        camRef.current.desiredDist = fitDistRef.current;
        applyAntiEdgeOnFraming();
      }
    }
  }, [isSurfaceEngaged, surfaceBody?.bodyId, hasActiveTransitRoute, isMultiStar]);

  // 1) Active DSS Probe Mode: zoom right into the body being scanned;
  //    when exiting DSS, smoothly zoom back out to the plotted route (if any) or centered full system!
  useEffect(() => {
    const wasSaa = prevSaaActiveRef.current;
    prevSaaActiveRef.current = saaActive;

    if (saaActive) {
      clearHighValueCooldown();
      if (plateCaptureRef.current?.active) {
        pendingCameraActionRef.current = { mode: 'dss_focus' };
        return;
      }
      cameraModeRef.current = 'dss_focus';
      manualZoomRef.current = false;
      setCameraModeUi('dss_focus');
    } else if (wasSaa && !saaActive) {
      clearHighValueCooldown();
      const nextMode = isSurfaceEngaged
        ? 'surface_focus'
        : hasActiveTransitRoute
          ? 'fit_route'
          : isMultiStar && focusedStarIdRef.current !== null
            ? 'fit_star'
            : 'fit_system';
      cameraModeRef.current = nextMode;
      manualZoomRef.current = false;
      setCameraModeUi(nextMode);
      if (nextMode === 'fit_system') {
        camRef.current.desiredTarget.set(0, 0, 0);
        camRef.current.desiredDist = fitDistRef.current;
        applyAntiEdgeOnFraming();
      }
    }
  }, [saaActive, hasActiveTransitRoute, isSurfaceEngaged, isMultiStar]);

  // 2) Plotted In-System Course: whenever a new target route becomes active (and not in DSS/surface),
  //    frame the ENTIRE route (origin -> locked destination) cleanly in view!
  const activeRouteKey = hasActiveTransitRoute
    ? `${shipOriginBody!.bodyId}->${lockedTargetBody!.bodyId}`
    : '';
  useEffect(() => {
    if (activeRouteKey === prevRouteKeyRef.current) return;
    prevRouteKeyRef.current = activeRouteKey;
    if (saaActive || isSurfaceEngaged) return;

    if (activeRouteKey) {
      clearHighValueCooldown();
      // Temporarily snap to exact LIVE 1× real-time positioning during in-system transit
      // WITHOUT overwriting the user's saved preferred simulation speed!
      warpOffsetSecRef.current = 0;
      transitAutoLiveRef.current = true;
      setPaused(false);
      setWarpIdx(0);
      if (plateCaptureRef.current?.active) {
        pendingCameraActionRef.current = { mode: 'fit_route' };
        return;
      }
      cameraModeRef.current = 'fit_route';
      manualZoomRef.current = false;
      setCameraModeUi('fit_route');
      applyAntiEdgeOnFraming();
    } else {
      if (transitAutoLiveRef.current && !isSurfaceEngaged) {
        transitAutoLiveRef.current = false;
        setWarpIdx(preferredWarpIdxRef.current);
      }
      if (cameraModeRef.current === 'fit_route') {
        cameraModeRef.current = 'fit_system';
        manualZoomRef.current = false;
        setCameraModeUi('fit_system');
        camRef.current.desiredTarget.set(0, 0, 0);
        camRef.current.desiredDist = fitDistRef.current;
        applyAntiEdgeOnFraming();
      }
    }
  }, [activeRouteKey, saaActive, isSurfaceEngaged]);

  // 3) High-value body spotlight + Multi-star host sub-system auto-zoom (NEVER zooms into gas giant moons!)
  useEffect(() => {
    if (selectedBodyId === null || saaActive || isSurfaceEngaged) {
      prevSelectedBodyIdRef.current = selectedBodyId;
      return;
    }
    // Wait until the newly scanned body actually arrives in `bodies` before locking prevSelectedBodyIdRef,
    // so a fast Scan/InspectBody never skips fit_star before /api/systems/{addr} returns!
    const b = bodies.find(x => x.bodyId === selectedBodyId);
    if (!b) return;
    if (selectedBodyId === prevSelectedBodyIdRef.current) return;
    prevSelectedBodyIdRef.current = selectedBodyId;

    // Don't hijack full-route framing if we just selected the body because a course was plotted to it
    if (hasActiveTransitRoute && lockedTargetBody?.bodyId === selectedBodyId) {
      return;
    }

    // Resolve parent host star for ANY scanned body (main Star A, companion Star B/C, etc.)
    const hostStarId = hostStarByBodyId.get(selectedBodyId) ?? null;
    const prevFocusedStarId = focusedStarIdRef.current;
    const alreadyFocusedOnThisStar =
      hostStarId !== null &&
      cameraModeRef.current === 'fit_star' &&
      prevFocusedStarId === hostStarId;
    if (hostStarId !== null) {
      focusedStarIdRef.current = hostStarId;
      setFocusedStarIdUi(hostStarId);
    }

    const isSpotCheck = spotCheckZoomRef.current && b.category !== 'Barycenter';
    const shouldFocusBody = !!b.terraformState || b.isHighValue || isSpotCheck;

    // Strict Snapshot Camera Lock: never hijack or jitter the camera while a Telemetry Plate is capturing!
    // Defer the requested camera movement to pendingCameraActionRef so it runs seamlessly once the snapshot finishes.
    if (plateCaptureRef.current?.active) {
      if (shouldFocusBody) {
        pendingCameraActionRef.current = {
          mode: 'focus_body',
          hostStarId,
          dist: isSpotCheck ? 0 : 32,
          snapSpotCheck: isSpotCheck
        };
      } else if (hostStarId !== null && !hasActiveTransitRoute) {
        pendingCameraActionRef.current = { mode: 'fit_star', hostStarId };
      }
      return;
    }

    if (shouldFocusBody) {
      clearHighValueCooldown();
      cameraModeRef.current = 'focus_body';
      manualZoomRef.current = false;
      setCameraModeUi('focus_body');

      if (isSpotCheck) {
        // Spot-Check Auto-Zoom: frame right onto the body's 3/4 sunlit face and hold steadily until the next scan!
        snapSpotCheckCamRef.current = true;
      } else {
        camRef.current.desiredDist = Math.min(camRef.current.desiredDist, 32);

        // 7-second showcase cooldown -> smoothly return to active route, parent star sub-system, or centered full system
        highValueCooldownRef.current = window.setTimeout(() => {
          highValueCooldownRef.current = null;
          if (plateCaptureRef.current?.active) return;
          if (cameraModeRef.current !== 'focus_body' || prevSaaActiveRef.current || prevSurfaceEngagedRef.current) return;
          const hasRoute = transitRef.current.targetId !== null &&
            transitRef.current.originId !== null &&
            !transitRef.current.arrived &&
            transitRef.current.targetId !== transitRef.current.originId;
          // If all bodies are now scanned and DSS targets remain, zoom out to full system to show all targets!
          const shouldShowFullSystemForDss = allBodiesFoundRef.current && unmappedDssCountRef.current > 0;
          const returnMode = hasRoute
            ? 'fit_route'
            : (shouldShowFullSystemForDss
                ? 'fit_system'
                : (focusedStarIdRef.current !== null ? 'fit_star' : 'fit_system'));
          cameraModeRef.current = returnMode;
          manualZoomRef.current = false;
          setCameraModeUi(returnMode);
          if (returnMode === 'fit_system') {
            camRef.current.desiredTarget.set(0, 0, 0);
            camRef.current.desiredDist = fitDistRef.current;
            applyAntiEdgeOnFraming();
          } else if (returnMode === 'fit_star' && focusedStarIdRef.current !== null) {
            applyAntiEdgeOnFraming(starPlaneNormalMapRef.current.get(focusedStarIdRef.current));
          }
        }, 7000);
      }
    } else if (hostStarId !== null && !hasActiveTransitRoute) {
      // Zoom in to fit the scanned body's parent star sub-system (main Star A, companion Star B, etc.)
      // If ALREADY framing this exact star sub-system, stay rock-steady (no yaw/pitch jerk or pull to main star!)
      clearHighValueCooldown();
      cameraModeRef.current = 'fit_star';
      setCameraModeUi('fit_star');
      if (!alreadyFocusedOnThisStar) {
        manualZoomRef.current = false;
        applyAntiEdgeOnFraming(starPlaneNormalMapRef.current.get(hostStarId));
      }
    }
  }, [selectedBodyId, bodies, saaActive, isSurfaceEngaged, hasActiveTransitRoute, lockedTargetBody, isMultiStar, hostStarByBodyId, spotCheckZoom]);

  // 3c) Explicit Focus-Body Trigger (Twitch !body / !terra / !search / !latest / !records):
  // Unconditionally zooms the 3D camera straight onto the requested body's 3/4 sunlit face
  // (works for ordinary rocky/gas worlds even when Spot-Check Zoom is off, and re-focuses even if already selected!)
  const lastFocusBodyTriggerSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!focusBodyTrigger || focusBodyTrigger.seq === lastFocusBodyTriggerSeqRef.current) return;
    if (saaActive || isSurfaceEngaged) return;
    const b = bodies.find(x => x.bodyId === focusBodyTrigger.bodyId);
    if (!b || b.category === 'Barycenter') return;
    lastFocusBodyTriggerSeqRef.current = focusBodyTrigger.seq;
    prevSelectedBodyIdRef.current = b.bodyId;

    const hostStarId = hostStarByBodyId.get(b.bodyId) ?? null;
    if (hostStarId !== null) {
      focusedStarIdRef.current = hostStarId;
      setFocusedStarIdUi(hostStarId);
    }

    if (plateCaptureRef.current?.active) {
      pendingCameraActionRef.current = {
        mode: 'focus_body',
        hostStarId,
        dist: 0,
        snapSpotCheck: true
      };
      return;
    }

    clearHighValueCooldown();
    cameraModeRef.current = 'focus_body';
    manualZoomRef.current = false;
    setCameraModeUi('focus_body');
    snapSpotCheckCamRef.current = true;
  }, [focusBodyTrigger?.seq, focusBodyTrigger?.bodyId, bodies, saaActive, isSurfaceEngaged, hostStarByBodyId]);

  // Sidebar Genesis Forecast FOCUS button trigger (switches to 1:1 for Roche moonlets, frames host cleanly)
  const lastGenesisFocusSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!genesisFocusTrigger || genesisFocusTrigger.seq === lastGenesisFocusSeqRef.current) return;
    lastGenesisFocusSeqRef.current = genesisFocusTrigger.seq;
    const { bodyId: targetBodyId, oneToOne } = genesisFocusTrigger;
    if (oneToOne) {
      const wasAlready1to1 = scaleModeRef.current === 'true_1to1';
      setScaleMode('true_1to1');
      handleManualSelectBody(targetBodyId);
      if (!wasAlready1to1) {
        window.setTimeout(() => {
          cameraModeRef.current = 'focus_body';
          manualZoomRef.current = false;
        }, 80);
      }
    } else {
      handleManualSelectBody(targetBodyId);
    }
  }, [genesisFocusTrigger?.seq, genesisFocusTrigger?.bodyId, genesisFocusTrigger?.oneToOne]);

  // Sidebar ASTRO tab action trigger (1:1 phenomenon zoom or unified Phenomenon Telemetry Plate capture)
  const lastPhenActionSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!phenomenonActionTrigger || phenomenonActionTrigger.seq === lastPhenActionSeqRef.current) return;
    lastPhenActionSeqRef.current = phenomenonActionTrigger.seq;
    const { kind, phenomenon: ph } = phenomenonActionTrigger;
    if (kind === 'zoom') {
      const targetId = getPhenomenonZoomTargetId(ph);
      const wasAlready1to1 = scaleModeRef.current === 'true_1to1';
      setScaleMode('true_1to1');
      clearHighValueCooldown();
      const hStarId = hostStarByBodyId.get(targetId) ?? null;
      if (hStarId !== null) {
        focusedStarIdRef.current = hStarId;
        setFocusedStarIdUi(hStarId);
      }
      selectedRef.current = targetId;
      prevSelectedBodyIdRef.current = targetId;
      cameraModeRef.current = 'focus_body';
      manualZoomRef.current = false;
      setCameraModeUi('focus_body');
      snapSpotCheckCamRef.current = true;
      onSelectBody(targetId);
      if (!wasAlready1to1) {
        window.setTimeout(() => {
          cameraModeRef.current = 'focus_body';
          manualZoomRef.current = false;
          snapSpotCheckCamRef.current = true;
        }, 80);
      }
    } else if (kind === 'plate') {
      const spotGroups = groupPhenomenaBySpot(astroInteractions);
      const spot = spotGroups.find((g) => g.items.some((x) => x.id === ph.id));
      const spec = resolvePhenomenonCaptureSpec(
        spot ?? { lead: ph, items: [ph], bodyIds: [ph.primaryId, ph.secondaryId], autoSnap: ph.autoSnap }
      );
      startPlateCapture(
        spec.leadId,
        false,
        undefined,
        spec.reasonHint,
        undefined,
        undefined,
        spec.frameMode,
        'true_1to1',
        spec.sharedBary
      );
    }
  }, [phenomenonActionTrigger?.seq]);

  // Sidebar SURVEY tab Eclipse PEAK preview trigger
  const lastEclipsePreviewSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!eclipsePreviewTrigger || eclipsePreviewTrigger.seq === lastEclipsePreviewSeqRef.current) return;
    lastEclipsePreviewSeqRef.current = eclipsePreviewTrigger.seq;
    handlePreviewEclipse(eclipsePreviewTrigger.eclipse);
  }, [eclipsePreviewTrigger?.seq]);

  // 3b) Immediate Spot-Check feedback: if user enables Spot-Check Auto-Zoom while already on a world, zoom right in!
  const prevSpotCheckZoomRef = useRef<boolean>(spotCheckZoom);
  useEffect(() => {
    const wasOn = prevSpotCheckZoomRef.current;
    prevSpotCheckZoomRef.current = spotCheckZoom;
    if (!wasOn && spotCheckZoom && selectedBodyId !== null && !saaActive && !isSurfaceEngaged && !plateCaptureRef.current?.active) {
      const b = bodies.find(x => x.bodyId === selectedBodyId);
      if (b && b.category !== 'Barycenter') {
        clearHighValueCooldown();
        cameraModeRef.current = 'focus_body';
        manualZoomRef.current = false;
        setCameraModeUi('focus_body');
        snapSpotCheckCamRef.current = true;
      }
    }
  }, [spotCheckZoom, selectedBodyId, bodies, saaActive, isSurfaceEngaged]);

  // 4) Final body scanned while viewing a multi-star sub-system:
  //    hold on that sub-system for a 7s cooldown, then zoom out to full system ONLY if unmapped DSS targets remain!
  useEffect(() => {
    const wasFound = prevAllBodiesFoundRef.current;
    prevAllBodiesFoundRef.current = allBodiesFound;
    if (!wasFound && allBodiesFound && isMultiStar && unmappedDssCount > 0 && !saaActive && !isSurfaceEngaged && !hasActiveTransitRoute) {
      if (cameraModeRef.current === 'fit_star') {
        if (subSystemCooldownRef.current) {
          window.clearTimeout(subSystemCooldownRef.current);
        }
        subSystemCooldownRef.current = window.setTimeout(() => {
          subSystemCooldownRef.current = null;
          if (
            cameraModeRef.current !== 'fit_star' ||
            prevSaaActiveRef.current ||
            prevSurfaceEngagedRef.current ||
            unmappedDssCountRef.current <= 0
          ) {
            return;
          }
          const hasRoute = transitRef.current.targetId !== null &&
            transitRef.current.originId !== null &&
            !transitRef.current.arrived &&
            transitRef.current.targetId !== transitRef.current.originId;
          const nextMode = hasRoute ? 'fit_route' : 'fit_system';
          cameraModeRef.current = nextMode;
          manualZoomRef.current = false;
          setCameraModeUi(nextMode);
          if (nextMode === 'fit_system') {
            camRef.current.desiredTarget.set(0, 0, 0);
            camRef.current.desiredDist = fitDistRef.current;
            applyAntiEdgeOnFraming();
          }
        }, 7000);
      }
    }
  }, [allBodiesFound, isMultiStar, unmappedDssCount, saaActive, isSurfaceEngaged, hasActiveTransitRoute]);

  const handleFitSystem = () => {
    clearHighValueCooldown();
    cameraModeRef.current = 'fit_system';
    manualZoomRef.current = false;
    setCameraModeUi('fit_system');
    camRef.current.desiredTarget.set(0, 0, 0);
    camRef.current.desiredDist = fitDistRef.current;
    applyAntiEdgeOnFraming();
  };

  const handleFitStar = (starId?: number | null) => {
    const targetStarId = starId ?? focusedStarIdRef.current ?? (selectedBodyId !== null ? hostStarByBodyId.get(selectedBodyId) ?? null : null) ?? starsInSystem[0]?.bodyId ?? null;
    if (targetStarId === null) {
      handleFitSystem();
      return;
    }
    clearHighValueCooldown();
    focusedStarIdRef.current = targetStarId;
    setFocusedStarIdUi(targetStarId);
    cameraModeRef.current = 'fit_star';
    manualZoomRef.current = false;
    setCameraModeUi('fit_star');
    applyAntiEdgeOnFraming(starPlaneNormalMapRef.current.get(targetStarId));
  };

  const handleFitRoute = () => {
    if (!hasActiveTransitRoute) {
      handleFitSystem();
      return;
    }
    clearHighValueCooldown();
    cameraModeRef.current = 'fit_route';
    manualZoomRef.current = false;
    setCameraModeUi('fit_route');
    applyAntiEdgeOnFraming();
  };

  const handleManualSelectBody = (bodyId: number) => {
    clearHighValueCooldown();
    if (isMultiStar) {
      const hs = hostStarByBodyId.get(bodyId) ?? null;
      if (hs !== null) {
        focusedStarIdRef.current = hs;
        setFocusedStarIdUi(hs);
      }
    }
    cameraModeRef.current = 'focus_body';
    manualZoomRef.current = false;
    setCameraModeUi('focus_body');
    camRef.current.desiredDist = Math.min(camRef.current.desiredDist, 34);
    onSelectBody(bodyId);
  };

  // Captures a standalone 1920×1080 Full HD 1:1 True-Scale Stellar Comparison Plate offscreen (SOL 1.0 R☉ + system stars in orbital order!)
  const captureGiantStarLineupPlate = (
    isAuto: boolean,
    returnToGalaxyAfter?: boolean,
    exportMode: 'archive' | 'export_pictures' | 'repost_discord' = 'archive',
    repostSnapshotId?: number
  ) => {
    const dedupKey = `${systemAddress}:giant_lineup`;
    if (isAuto && autoSnappedKeysRef.current.has(dedupKey)) {
      onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      return;
    }
    const pm = plateMetaRef.current;
    const built = renderGiantStarScaleLineupPlate({
      systemAddress: pm.systemAddress,
      systemName: pm.systemName,
      systemDisplayName: pm.systemDisplayName || pm.systemName,
      distanceFromSol: pm.distanceFromSol,
      bodies: bodiesRef.current,
      commanderName: pm.commanderName,
      shipName: pm.shipName
    });
    if (!built) {
      onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      return;
    }
    if (exportMode === 'archive') {
      autoSnappedKeysRef.current.add(dedupKey);
      // Mark all >= 15 R☉ giant stars in this system covered so they don't also spam plain single-star sphere portraits
      for (const s of bodiesRef.current) {
        if (isGiantStarForLineup(s)) {
          autoSnappedKeysRef.current.add(`${systemAddress}:${s.bodyId}`);
        }
      }
    }

    const doneLabel = `1:1 STAR SCALE (${built.largestRSol.toFixed(1)} R☉)`;
    const snapSeq = ++plateBannerSeqRef.current;
    clearPlateBannerTimer();
    setPlateBanner({ phase: 'flash', label: doneLabel });
    const plateDims = plateResToDimensions(graphicsPrefsRef.current.plateResolution);
    if (exportMode === 'export_pictures') {
      void built.pngDataUrlPromise
        .then(pngDataUrl =>
          api.exportSnapshotToPictures({
            systemName: pm.systemName,
            bodyName: `${pm.systemDisplayName || pm.systemName} 1:1 Star Lineup`,
            headline: built.headline,
            imagePngBase64: pngDataUrl
          })
        )
        .then(res => {
          if (plateBannerSeqRef.current !== snapSeq) return;
          setPlateBanner({
            phase: 'saved',
            label: doneLabel,
            customSavedMessage: res?.ok ? `✓ ${res.message}` : `✕ ${res?.message || 'EXPORT FAILED'}`
          });
          scheduleClearPlateBanner(3600, snapSeq);
        })
        .catch(() => {
          if (plateBannerSeqRef.current !== snapSeq) return;
          scheduleClearPlateBanner(900, snapSeq);
        });
      return;
    }
    if (exportMode === 'repost_discord' && repostSnapshotId) {
      void built.pngDataUrlPromise
        .then(pngDataUrl => api.postSnapshotToDiscord(repostSnapshotId, pngDataUrl))
        .then(res => {
          if (plateBannerSeqRef.current !== snapSeq) return;
          setPlateBanner({
            phase: 'saved',
            label: doneLabel,
            customSavedMessage: res?.ok
              ? `✓ FULL PNG POSTED TO DISCORD · ${doneLabel}`
              : `✕ ${res?.message || 'DISCORD POST FAILED'}`
          });
          scheduleClearPlateBanner(3200, snapSeq);
        })
        .catch(() => {
          if (plateBannerSeqRef.current !== snapSeq) return;
          scheduleClearPlateBanner(900, snapSeq);
        });
      return;
    }
    void Promise.all([built.pngDataUrlPromise, built.thumbnailWebpDataUrlPromise])
      .then(([pngDataUrl, thumbnailWebpDataUrl]) =>
        api.saveCartoSnapshot({
          systemAddress: pm.systemAddress,
          systemName: pm.systemName,
          bodyId: built.largestStar.bodyId,
          bodyName: `${pm.systemDisplayName || pm.systemName} 1:1 Star Lineup`,
          headline: built.headline,
          whyInteresting: built.whyInteresting,
          tags: built.tags,
          isAutoCaptured: isAuto,
          imagePngBase64: pngDataUrl,
          thumbnailWebpBase64: thumbnailWebpDataUrl,
          width: plateDims.width,
          height: plateDims.height
        })
      )
      .then(res => {
        if (plateBannerSeqRef.current !== snapSeq) return;
        setPlateBanner({
          phase: 'saved',
          label: doneLabel,
          postedToDiscord: !!res?.autoPostedToDiscord
        });
        scheduleClearPlateBanner(2800, snapSeq);
        onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      })
      .catch(() => {
        if (plateBannerSeqRef.current !== snapSeq) return;
        scheduleClearPlateBanner(900, snapSeq);
        onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      });
  };

  // Trigger NASA-style Deep Space Telemetry Plate capture (takes temporary smooth camera control,
  // frames a sunlit 3/4 portrait, captures a zero-HUD WebGL frame, composites NASA plate, then restores camera
  // or smoothly drains any queued back-to-back notable captures + deferred camera movements!)
  const startPlateCapture = (
    bodyId: number | null,
    isAuto: boolean,
    inheritedSaved?: {
      savedMode: 'fit_system' | 'fit_star' | 'focus_body' | 'fit_route' | 'dss_focus' | 'surface_focus';
      savedManualZoom: boolean;
      savedYaw: number;
      savedPitch: number;
      savedDist: number;
      savedTarget: THREE.Vector3;
      savedScaleMode: OrreryScaleMode;
    },
    reasonHint?: string,
    recordBadge?: PersonalRecordBadge,
    returnToGalaxyAfter?: boolean,
    forcedFrameMode?: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey',
    forcedScaleMode?: OrreryScaleMode,
    bundleBarycenterId?: number,
    exportMode: 'archive' | 'export_pictures' | 'repost_discord' = 'archive',
    repostSnapshotId?: number
  ) => {
    const allCurBodies = bodiesRef.current;
    const isSystemRecord =
      forcedFrameMode === 'system_wide' ||
      recordBadge?.key === 'richest_system' ||
      recordBadge?.key === 'most_bodies' ||
      recordBadge?.key === 'most_stars';
    const targetBody =
      (bodyId !== null ? allCurBodies.find(b => b.bodyId === bodyId) : null) ??
      (isSystemRecord ? (allCurBodies.find(b => b.category === 'Star') ?? allCurBodies[0] ?? null) : null);
    if (!targetBody || (!isSystemRecord && targetBody.category === 'Barycenter')) {
      if (isAuto) onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      return;
    }

    // Upgrade standalone auto-snap of an exotic/close star into a 1:1 Close Exotic Binary / Star Cluster plate
    // whenever the post-honk star tree shows it's locked in a close binary/cluster (e.g. BH + Star at 4.6 ls)!
    let effReasonHint = reasonHint;
    let effForcedFrameMode = forcedFrameMode;
    let effForcedScaleMode = forcedScaleMode;
    let effBundleBarycenterId = bundleBarycenterId;
    if (isAuto && targetBody.category === 'Star' && !recordBadge && !effForcedFrameMode && effBundleBarycenterId === undefined) {
      const matchCluster = detectCloseStellarClusters(allCurBodies).find(
        c => c.autoTrigger && c.stars.some(s => s.bodyId === targetBody.bodyId)
      );
      if (matchCluster) {
        effReasonHint = matchCluster.reasonHint;
        effForcedFrameMode = 'moon_system';
        effForcedScaleMode = 'true_1to1';
        effBundleBarycenterId = matchCluster.barycenterId;
      }
    }

    const resolvedBodyId = targetBody.bodyId;
    const analysis = classifyNotableBody(targetBody, allCurBodies, effReasonHint, recordBadge, effForcedFrameMode);
    if (isAuto) {
      if (!autoSnapPolicy.enabled) {
        onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
        return;
      }
      const isPhenOrRingPreApproved =
        (!!effReasonHint && effReasonHint.startsWith('PHENOMENON:')) ||
        effForcedFrameMode === 'ring_survey';
      if (!isPhenOrRingPreApproved) {
        const polCheck = evaluateBodyAutoSnapPolicy(targetBody, allCurBodies, autoSnapPolicy, {
          reasonHint: effReasonHint,
          recordBadgeKey: recordBadge?.key
        });
        if (!polCheck.allowed) {
          onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
          return;
        }
        if (!analysis.isNotable && !polCheck.forcedByPolicy && !recordBadge && effBundleBarycenterId === undefined) {
          onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
          return;
        }
      }
    }

    const dedupKey = recordBadge
      ? `${systemAddress}:rec:${recordBadge.key}:${resolvedBodyId}`
      : effReasonHint && effReasonHint.startsWith('PHENOMENON:')
        ? `${systemAddress}:phen:${effReasonHint.slice('PHENOMENON:'.length).trim()}`
        : effForcedFrameMode === 'system_wide'
          ? `${systemAddress}:system_wide`
          : effBundleBarycenterId !== undefined
            ? `${systemAddress}:bary:${effBundleBarycenterId}`
            : `${systemAddress}:${resolvedBodyId}`;
    if (isAuto && !inheritedSaved && (autoSnappedKeysRef.current.has(dedupKey) || inFlightSnapKeysRef.current.has(dedupKey))) {
      onAutoPlateCompleteRef.current?.(Boolean(returnToGalaxyAfter));
      return;
    }

    // If a snapshot is already in progress, enqueue this notable/record shot instead of dropping or hijacking!
    if (plateCaptureRef.current?.active && !inheritedSaved) {
      if (returnToGalaxyAfter) plateCaptureRef.current.returnToGalaxyAfter = true;
      if (
        (plateCaptureRef.current.bodyId !== resolvedBodyId || !!recordBadge || effBundleBarycenterId !== undefined || effForcedFrameMode === 'system_wide') &&
        !plateQueueRef.current.some(
          q =>
            q.bodyId === resolvedBodyId &&
            q.recordBadge?.key === recordBadge?.key &&
            q.bundleBarycenterId === effBundleBarycenterId &&
            q.forcedFrameMode === effForcedFrameMode
        ) &&
        plateQueueRef.current.length < 10
      ) {
        inFlightSnapKeysRef.current.add(dedupKey);
        plateQueueRef.current.push({
          bodyId: resolvedBodyId,
          isAuto,
          reasonHint: effReasonHint,
          recordBadge,
          returnToGalaxyAfter,
          forcedFrameMode: effForcedFrameMode,
          forcedScaleMode: effForcedScaleMode,
          bundleBarycenterId: effBundleBarycenterId,
          exportMode,
          repostSnapshotId
        });
      }
      return;
    }

    // Mark as in-flight (NOT permanently snapped yet!) — persistent dedup keys are committed only once capture completes,
    // so interrupted/unmounted snaps are never permanently lost!
    inFlightSnapKeysRef.current.add(dedupKey);
    reasonHint = effReasonHint;
    forcedFrameMode = effForcedFrameMode;
    forcedScaleMode = effForcedScaleMode;
    bundleBarycenterId = effBundleBarycenterId;

    // Collect direct & nested barycentric member worlds/stars (supports binary/trinary/quad planets AND tight star clusters!)
    const moonBodyIds = new Set<number>();
    if (reasonHint && reasonHint.startsWith('PHENOMENON:')) {
      const phenId = reasonHint.slice('PHENOMENON:'.length).trim();
      const spotGroups = groupPhenomenaBySpot(detectAstrophysicalInteractions(allCurBodies));
      const matchedSpot = spotGroups.find(g => g.items.some(x => x.id === phenId));
      const matchedPhen = matchedSpot?.lead ?? detectAstrophysicalInteractions(allCurBodies).find(x => x.id === phenId);
      if (matchedSpot && matchedSpot.bodyIds.length > 1) {
        for (const bid of matchedSpot.bodyIds) moonBodyIds.add(bid);
      } else if (matchedPhen && matchedPhen.kind !== 'atmospheric_escape' && !matchedPhen.isSingleBody) {
        moonBodyIds.add(matchedPhen.primaryId);
        moonBodyIds.add(matchedPhen.secondaryId);
      }
    }
    const collectCategory = targetBody.category === 'Star' ? 'Star' : 'Planet';
    if (bundleBarycenterId !== undefined) {
      const rootBody = allCurBodies.find(x => x.bodyId === bundleBarycenterId);
      if (rootBody && rootBody.category === collectCategory) {
        moonBodyIds.add(rootBody.bodyId);
      }
      const stack = [bundleBarycenterId];
      const seenBary = new Set<number>();
      while (stack.length > 0) {
        const curBary = stack.pop()!;
        if (seenBary.has(curBary)) continue;
        seenBary.add(curBary);
        for (const x of allCurBodies) {
          if (x.parentBodyId !== curBary) continue;
          if (x.category === 'Barycenter') {
            stack.push(x.bodyId);
          } else if (x.category === collectCategory) {
            moonBodyIds.add(x.bodyId);
          }
        }
      }
    } else if (!(reasonHint && reasonHint.startsWith('PHENOMENON:') && moonBodyIds.size > 0)) {
      const childBaryIds = new Set<number>();
      for (const x of allCurBodies) {
        if (x.category === 'Barycenter' && x.parentBodyId === resolvedBodyId) childBaryIds.add(x.bodyId);
      }
      for (const x of allCurBodies) {
        if (
          x.category === 'Planet' &&
          x.bodyId !== resolvedBodyId &&
          (x.parentBodyId === resolvedBodyId || (x.parentBodyId !== null && x.parentBodyId !== undefined && childBaryIds.has(x.parentBodyId)))
        ) {
          moonBodyIds.add(x.bodyId);
        }
      }
    }

    // Hybrid Scientific Plate Framing:
    // - Single-body Portraits (`portrait`) & Moon/Binary Systems (`moon_system`): default to TRUE 1:1 REAL-SPACE SCALE
    //   so rings, shepherd moons, binary partners, and moon-system orbits show exact true physical spacing!
    // - Wide System/Orbit Overviews (`orbit_showcase`, `system_wide`): default to LOG-KEPLER (manual 1:1 also available).
    const savedScaleMode = inheritedSaved?.savedScaleMode ?? scaleModeRef.current;
    const optimalScale: OrreryScaleMode =
      forcedScaleMode ??
      (analysis.frameMode === 'orbit_showcase' || analysis.frameMode === 'system_wide'
        ? 'log'
        : 'true_1to1');

    const switchedScaleForPlate = optimalScale !== scaleModeRef.current;
    if (switchedScaleForPlate) {
      setScaleMode(optimalScale);
    }

    const needs4kPrebake =
      targetBody.category === 'Planet' &&
      (analysis.frameMode === 'portrait' || analysis.frameMode === 'ring_survey');

    const cam = camRef.current;
    onPlateBusyChangeRef.current?.(true);
    plateCaptureRef.current = {
      active: true,
      bodyId: resolvedBodyId,
      body: targetBody,
      isAuto,
      frameMode: analysis.frameMode,
      forcedFrameMode,
      bundleBarycenterId,
      reasonHint,
      recordBadge,
      returnToGalaxyAfter,
      moonBodyIds,
      savedScaleMode,
      switchedScaleForPlate: switchedScaleForPlate || (inheritedSaved !== undefined && optimalScale !== savedScaleMode),
      elapsedSec: 0,
      captured: false,
      capturedAtSec: undefined,
      wait4k: needs4kPrebake,
      ready4k: !needs4kPrebake,
      started4kRigMap: undefined,
      savedMode: inheritedSaved?.savedMode ?? cameraModeRef.current,
      savedManualZoom: inheritedSaved?.savedManualZoom ?? manualZoomRef.current,
      savedYaw: inheritedSaved?.savedYaw ?? cam.desiredYaw,
      savedPitch: inheritedSaved?.savedPitch ?? cam.desiredPitch,
      savedDist: inheritedSaved?.savedDist ?? cam.desiredDist,
      savedTarget: inheritedSaved ? inheritedSaved.savedTarget.clone() : cam.desiredTarget.clone(),
      exportMode,
      repostSnapshotId
    };
    const bannerLabel = recordBadge
      ? `🏆 ${recordBadge.title}`
      : bundleBarycenterId !== undefined
        ? targetBody.category === 'Star'
          ? `CLOSE STAR CLUSTER (${moonBodyIds.size}★)`
          : `BINARY PAIR (${moonBodyIds.size} WORLDS)`
        : analysis.frameMode === 'moon_system'
          ? `${targetBody.displaySuffix || targetBody.displayName} + ${moonBodyIds.size} MOONS`
          : (targetBody.displaySuffix || targetBody.displayName);
    clearPlateBannerTimer();
    plateBannerSeqRef.current += 1;
    setPlateBanner({ phase: 'acquiring', label: bannerLabel });
  };

  // Reset post-FSS bundled snapshot queue whenever we enter a new star system (and clear busy lock/timers on unmount)
  const inFlightSnapKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => () => {
    clearPlateBannerTimer();
    inFlightSnapKeysRef.current.clear();
    pendingRingScanRef.current.partialTimers.forEach(t => window.clearTimeout(t));
    pendingRingScanRef.current.partialTimers.clear();
    onPlateBusyChangeRef.current?.(false);
  }, []);
  useEffect(() => {
    inFlightSnapKeysRef.current.clear();
    if (pendingPostFssRef.current.systemAddress !== systemAddress) {
      pendingPostFssRef.current = {
        systemAddress,
        records: new Map(),
        barycenterCandidates: new Set()
      };
      postFssEvaluatedSysRef.current = null;
    }
    if (pendingRingScanRef.current.systemAddress !== systemAddress) {
      pendingRingScanRef.current.partialTimers.forEach(t => window.clearTimeout(t));
      pendingRingScanRef.current = {
        systemAddress,
        bodyIds: new Set(),
        partialTimers: new Map()
      };
    }
  }, [systemAddress]);

  // Auto-trigger NASA Telemetry Plate when a live FSS scan or personal record finds a notable/freak body.
  // Bundled multi-body plates (system-wide records, most_moons, & barycenter binary-planet pairs) are queued
  // until FSS hits 100% completion (`allBodiesFound === true`) so all moons/siblings are present and snapped 1 at a time!
  useEffect(() => {
    if (!allowAutoSnapshots || !atlasReady) return;
    if (!autoSnapshotTrigger || autoSnapshotTrigger.seq === lastAutoSnapSeqRef.current) return;
    if (autoSnapshotTrigger.systemAddress !== undefined && autoSnapshotTrigger.systemAddress !== systemAddress) {
      return;
    }
    const recKey = autoSnapshotTrigger.recordBadge?.key;
    const isDeferredRecord =
      recKey === 'richest_system' ||
      recKey === 'most_bodies' ||
      recKey === 'most_stars' ||
      recKey === 'most_moons';

    if (isDeferredRecord && !allBodiesFound) {
      lastAutoSnapSeqRef.current = autoSnapshotTrigger.seq;
      if (pendingPostFssRef.current.systemAddress !== systemAddress) {
        pendingPostFssRef.current = { systemAddress, records: new Map(), barycenterCandidates: new Set() };
      }
      pendingPostFssRef.current.records.set(recKey!, {
        bodyId: autoSnapshotTrigger.bodyId,
        reasonHint: autoSnapshotTrigger.reasonHint,
        recordBadge: autoSnapshotTrigger.recordBadge
      });
      onAutoPlateCompleteRef.current?.(Boolean(autoSnapshotTrigger.returnToGalaxyAfter));
      return;
    }

    const isSystemRec = recKey === 'richest_system' || recKey === 'most_bodies' || recKey === 'most_stars';
    if (!isSystemRec && autoSnapshotTrigger.bodyId !== null && !bodies.some(b => b.bodyId === autoSnapshotTrigger.bodyId)) {
      return;
    }
    if (bodies.length === 0) return;

    // If a scanned planet orbits a non-star Barycenter (binary planet pair!) while FSS is still in progress,
    // defer it until FSS completes so if 2+ siblings on that barycenter are notable, we bundle them into ONE plate!
    if (!allBodiesFound && !autoSnapshotTrigger.recordBadge && autoSnapshotTrigger.bodyId !== null) {
      const scanned = bodies.find(b => b.bodyId === autoSnapshotTrigger.bodyId);
      if (scanned && scanned.category === 'Planet' && scanned.parentBodyId !== null && scanned.parentBodyId !== undefined) {
        const par = bodies.find(b => b.bodyId === scanned.parentBodyId);
        const isPlanetBary =
          par?.category === 'Barycenter' &&
          !bodies.some(x => x.category === 'Star' && x.parentBodyId === par.bodyId);
        if (isPlanetBary) {
          lastAutoSnapSeqRef.current = autoSnapshotTrigger.seq;
          if (pendingPostFssRef.current.systemAddress !== systemAddress) {
            pendingPostFssRef.current = { systemAddress, records: new Map(), barycenterCandidates: new Set() };
          }
          pendingPostFssRef.current.barycenterCandidates.add(scanned.bodyId);
          onAutoPlateCompleteRef.current?.(Boolean(autoSnapshotTrigger.returnToGalaxyAfter));
          return;
        }
      }
    }

    // Giant / Supergiant Star (>= 15 R☉): instead of a plain standalone glowing sphere portrait,
    // wait ~2.6s for any honked companion stars to land and capture a 1:1 Stars-Only + SOL Reference Lineup!
    if (!autoSnapshotTrigger.recordBadge && autoSnapshotTrigger.bodyId !== null) {
      const scanned = bodies.find(b => b.bodyId === autoSnapshotTrigger.bodyId);
      if (scanned && isGiantStarForLineup(scanned)) {
        const subUp = (scanned.subType ?? '').trim().toUpperCase();
        const isExoticJet =
          subUp === 'H' || subUp === 'SUPERMASSIVEBLACKHOLE' || subUp === 'N' || /^D/i.test(subUp) || /^W/i.test(subUp);
        if (!isExoticJet) {
          lastAutoSnapSeqRef.current = autoSnapshotTrigger.seq;
          const snapReturnGal = autoSnapshotTrigger.returnToGalaxyAfter;
          window.setTimeout(() => {
            captureGiantStarLineupPlate(true, snapReturnGal);
          }, 2600);
          return;
        }
      }
    }

    // If a high-value / terraformable DSS world has unscanned planetary rings, defer its auto-snapshot until
    // the CMDR probes its ring(s) so the captured Option B Ring Resource Blueprint includes mineral hotspots!
    // Non-DSS ringed worlds (e.g. ringed landables/giants) snap immediately since their rings are optional.
    if (!autoSnapshotTrigger.recordBadge && autoSnapshotTrigger.bodyId !== null) {
      const scanned = bodies.find(b => b.bodyId === autoSnapshotTrigger.bodyId);
      const isDssWorld =
        !!scanned &&
        scanned.category === 'Planet' &&
        (scanned.isHighValue ||
          (!!scanned.terraformState && scanned.terraformState.toLowerCase() !== 'not terraformable'));
      if (scanned && isDssWorld) {
        const trueRings = (scanned.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
        const hasUnscannedRing = trueRings.length > 0 && trueRings.some(r => !r.isMapped);
        if (hasUnscannedRing) {
          const analysis = classifyNotableBody(scanned, bodies);
          if (analysis.isNotable) {
            lastAutoSnapSeqRef.current = autoSnapshotTrigger.seq;
            if (pendingRingScanRef.current.systemAddress !== systemAddress) {
              pendingRingScanRef.current.partialTimers.forEach(t => window.clearTimeout(t));
              pendingRingScanRef.current = { systemAddress, bodyIds: new Set(), partialTimers: new Map() };
            }
            pendingRingScanRef.current.bodyIds.add(scanned.bodyId);
            onAutoPlateCompleteRef.current?.(Boolean(autoSnapshotTrigger.returnToGalaxyAfter));
            return;
          }
        }
      }
    }

    lastAutoSnapSeqRef.current = autoSnapshotTrigger.seq;
    const snapBodyId = autoSnapshotTrigger.bodyId;
    const snapHint = autoSnapshotTrigger.reasonHint;
    const snapRecord = autoSnapshotTrigger.recordBadge;
    const snapReturnGal = autoSnapshotTrigger.returnToGalaxyAfter;
    window.setTimeout(() => {
      startPlateCapture(snapBodyId, true, undefined, snapHint, snapRecord, snapReturnGal);
    }, 520);
  }, [autoSnapshotTrigger?.seq, autoSnapshotTrigger?.systemAddress, systemAddress, bodies, allBodiesFound, allowAutoSnapshots, atlasReady]);

  // Manual full-PNG export or Discord re-snap triggered from Exploration Atlas (works in both System & Archive views!)
  useEffect(() => {
    if (!exportPlateTrigger || exportPlateTrigger.seq === lastExportPlateSeqRef.current) return;
    if (exportPlateTrigger.systemAddress !== systemAddress) return;
    if (bodies.length === 0) return;
    if (exportPlateTrigger.bodyId !== null && !bodies.some(b => b.bodyId === exportPlateTrigger.bodyId)) return;

    lastExportPlateSeqRef.current = exportPlateTrigger.seq;
    const { bodyId: targetId, mode: exMode, snapshotId, headlineHint, whyHint, tagsHint } = exportPlateTrigger;
    const hlUp = (headlineHint ?? '').toUpperCase();
    const whyUp = (whyHint ?? '').toUpperCase();
    const tagsUp = (tagsHint ?? []).map(t => t.toUpperCase());

    window.setTimeout(() => {
      const curBodies = bodiesRef.current;
      // 1) Giant Star / 1:1 Scale Lineup
      if (hlUp.includes('1:1 SCALE') || hlUp.includes('LINEUP')) {
        captureGiantStarLineupPlate(false, false, exMode, snapshotId);
        return;
      }

      // 2) Full System / Multi-Remnant System
      const remSys = detectExoticRemnantSystem(curBodies);
      if (
        remSys &&
        (hlUp.includes('MULTI-') ||
          hlUp.includes('REMNANT') ||
          tagsUp.some(t => t.includes('REMNANT') || t.includes('EXOTIC SYSTEM')))
      ) {
        startPlateCapture(remSys.leadStarId, false, undefined, remSys.reasonHint, undefined, false, 'system_wide', 'log', undefined, exMode, snapshotId);
        return;
      }
      if (targetId === null) {
        startPlateCapture(null, false, undefined, 'FULL SYSTEM ORRERY', undefined, false, 'system_wide', 'log', undefined, exMode, snapshotId);
        return;
      }

      // 3) Astrophysical Phenomenon Plate (exact match by tags, badge, title, or summary!)
      const spots = groupPhenomenaBySpot(detectAstrophysicalInteractions(curBodies));
      const hasAstroTag = tagsUp.some(
        t => t.includes('ASTROPHYSICS') || t.includes('SYNTHETIC') || t.includes('THEORETICAL')
      );
      const matchedSpot = spots.find(g => {
        const hitsBody =
          g.bodyIds.includes(targetId) ||
          g.items.some(it => it.primaryId === targetId || it.secondaryId === targetId);
        if (!hitsBody) return false;
        if (hasAstroTag) return true;
        return g.items.some(it => {
          const badgeUp = it.badge.toUpperCase();
          const titleCore = it.title.toUpperCase().split('(')[0].trim();
          const sumLead = it.summary.toUpperCase().slice(0, 28);
          return (
            hlUp.includes(badgeUp) ||
            (titleCore.length >= 6 && hlUp.includes(titleCore)) ||
            tagsUp.some(t => t === badgeUp || t.includes(badgeUp) || (titleCore.length >= 6 && t.includes(titleCore))) ||
            (sumLead.length >= 16 && whyUp.includes(sumLead))
          );
        });
      });
      if (matchedSpot) {
        const spec = resolvePhenomenonCaptureSpec(matchedSpot);
        startPlateCapture(
          spec.leadId,
          false,
          undefined,
          spec.reasonHint,
          undefined,
          false,
          spec.frameMode,
          'true_1to1',
          spec.sharedBary,
          exMode,
          snapshotId
        );
        return;
      }

      // 4) Close Exotic Binary / Tight Stellar Cluster
      const matchCluster = detectCloseStellarClusters(curBodies).find(c =>
        c.stars.some(s => s.bodyId === targetId)
      );
      if (
        matchCluster &&
        (hlUp.includes('BINARY') ||
          hlUp.includes('TRINARY') ||
          hlUp.includes('CLUSTER') ||
          tagsUp.some(t => t.includes('BINARY') || t.includes('TRINARY') || t.includes('CLUSTER')))
      ) {
        startPlateCapture(
          matchCluster.leadStarId,
          false,
          undefined,
          matchCluster.reasonHint,
          undefined,
          false,
          'moon_system',
          'true_1to1',
          matchCluster.barycenterId,
          exMode,
          snapshotId
        );
        return;
      }

      // 5) Ring Resource Blueprint (Option B)
      if (
        hlUp.includes('RING RESOURCE') ||
        hlUp.includes('HOTSPOT') ||
        tagsUp.some(t => t.includes('HOTSPOT') || t.includes('RING SURVEY') || t.includes('MINERAL'))
      ) {
        startPlateCapture(targetId, false, undefined, undefined, undefined, false, 'ring_survey', 'true_1to1', undefined, exMode, snapshotId);
        return;
      }

      // 5.5) Hierarchical Planetary Multi-World Plate (Trinary / Double-Binary / Binary Pair — Option B)
      const targetBodyForGroup = curBodies.find(b => b.bodyId === targetId);
      const multiGroup = findPlanetaryMultiWorldGroup(targetBodyForGroup, curBodies);
      if (
        multiGroup &&
        (hlUp.includes('TRINARY') ||
          hlUp.includes('DOUBLE-BINARY') ||
          hlUp.includes('BINARY PAIR') ||
          tagsUp.some(t => t.includes('TRINARY') || t.includes('DOUBLE-BINARY') || t.includes('BINARY PAIR')))
      ) {
        startPlateCapture(
          multiGroup.primaryBodies[0].bodyId,
          false,
          undefined,
          multiGroup.reasonHint,
          undefined,
          false,
          'moon_system',
          'true_1to1',
          multiGroup.barycenterId,
          exMode,
          snapshotId
        );
        return;
      }

      // 6) Moon System Plate
      if (hlUp.includes('MOON SYSTEM') || tagsUp.some(t => /\bMOONS\b/.test(t))) {
        startPlateCapture(targetId, false, undefined, undefined, undefined, false, 'moon_system', 'true_1to1', undefined, exMode, snapshotId);
        return;
      }

      // 7) Personal Career Record Badge
      const recTag = (tagsHint ?? []).find(t => t.startsWith('🏆'));
      const recBadge: PersonalRecordBadge | undefined = recTag
        ? { key: 'career_record', title: recTag.replace(/^🏆\s*/, ''), value: headlineHint || '' }
        : undefined;

      startPlateCapture(targetId, false, undefined, undefined, recBadge, false, undefined, undefined, undefined, exMode, snapshotId);
    }, 620);
  }, [exportPlateTrigger?.seq, exportPlateTrigger?.systemAddress, systemAddress, bodies]);

  // Auto-detect ultra-rare Close Stellar Clusters & Exotic Multi-Remnant Systems ONLY AFTER HONK (`isHonked`):
  // Uses a stable star/barycenter signature so scanning planets NEVER resets or cancels the detection timer!
  // - True Contact / "Kissing" Binary Stars (sep / (R1 + R2) <= 1.25)
  // - Tight Trinary / Quad+ Star Clusters (3+ stars within <= 25 ls span)
  // - Close Exotic Binaries (exotic star in <= 25 ls or <= 12h orbit — barycenter OR direct star-around-star!)
  // - Exotic Multi-Remnant Systems (2+ Black Holes / Neutrons / White Dwarfs / Wolf-Rayets -> System Overview Plate)
  const starClusterSig = useMemo(
    () =>
      bodies
        .filter(b => b.category === 'Star' || b.category === 'Barycenter')
        .map(b => `${b.bodyId}:${b.parentBodyId ?? 'x'}:${b.subType ?? ''}:${Math.round((b.semiMajorAxis ?? 0) / 1e6)}`)
        .join('|'),
    [bodies]
  );
  useEffect(() => {
    const scanReady = scanCompleteForSnaps && !fssActive && !saaActive;
    if (!allowAutoSnapshots || !autoSnapPolicy.enabled || !atlasReady || !isHonked || !scanReady || bodiesRef.current.length < 2) return;
    const curBodies = bodiesRef.current;
    const clusters = detectCloseStellarClusters(curBodies).filter(
      c => c.autoTrigger && shouldAutoSnapClusterOrPair(c.stars, autoSnapPolicy)
    );
    const autoPhenomena = detectAstrophysicalInteractions(curBodies).filter(p =>
      shouldAutoSnapPhenomenon(
        p.kind,
        p.autoSnap,
        p.kind === 'atmospheric_escape' ? p.secondaryBody : p.primaryBody,
        autoSnapPolicy
      )
    );
    const rawRemSys = detectExoticRemnantSystem(curBodies);
    const remSys =
      rawRemSys && shouldAutoSnapClusterOrPair(curBodies.filter(b => b.category === 'Star'), autoSnapPolicy)
        ? rawRemSys
        : null;
    const isPhenSnapped = (ph: AstrophysicalInteraction) => {
      const leadId = ph.kind === 'atmospheric_escape' ? ph.secondaryId : ph.primaryId;
      const pKey = `${systemAddress}:phen:${ph.id}`;
      const anyLeadKey = `${systemAddress}:phen_any:${leadId}`;
      const bodyKey = `${systemAddress}:${leadId}`;
      const pairAlreadySnapped =
        ph.kind !== 'atmospheric_escape' && !ph.isSingleBody && autoSnappedKeysRef.current.has(`${systemAddress}:star_cluster_any`);
      return (
        autoSnappedKeysRef.current.has(pKey) ||
        inFlightSnapKeysRef.current.has(pKey) ||
        autoSnappedKeysRef.current.has(anyLeadKey) ||
        autoSnappedKeysRef.current.has(bodyKey) ||
        pairAlreadySnapped
      );
    };
    const needsPhenomenonSnap = autoPhenomena.some(ph => !isPhenSnapped(ph));
    const needsClusterSnap =
      clusters.some(cl => {
        const coveredByPhen = autoPhenomena.some(
          ph =>
            ph.kind !== 'atmospheric_escape' &&
            cl.stars.some(s => s.bodyId === ph.primaryId) &&
            cl.stars.some(s => s.bodyId === ph.secondaryId)
        );
        if (coveredByPhen) return false;
        const key = `${systemAddress}:bary:${cl.barycenterId}`;
        return !autoSnappedKeysRef.current.has(key) && !inFlightSnapKeysRef.current.has(key);
      }) && !autoSnappedKeysRef.current.has(`${systemAddress}:star_cluster_any`);
    const needsRemnantSnap =
      remSys !== null &&
      !autoSnappedKeysRef.current.has(`${systemAddress}:multi_remnant`) &&
      !autoSnappedKeysRef.current.has(`${systemAddress}:multi_exotic`) &&
      !autoSnappedKeysRef.current.has(`${systemAddress}:system_wide`) &&
      !inFlightSnapKeysRef.current.has(`${systemAddress}:system_wide`);
    if (!needsPhenomenonSnap && !needsClusterSnap && !needsRemnantSnap) return;

    const timer = window.setTimeout(() => {
      const latestBodies = bodiesRef.current;
      const latestAllPhen = detectAstrophysicalInteractions(latestBodies);
      const latestPhen = latestAllPhen.filter(p =>
        shouldAutoSnapPhenomenon(
          p.kind,
          p.autoSnap,
          p.kind === 'atmospheric_escape' ? p.secondaryBody : p.primaryBody,
          autoSnapPolicy
        )
      );
      const allowedPhenIds = new Set(latestPhen.map(p => p.id));
      const latestSpots = groupPhenomenaBySpot(latestAllPhen).filter(g =>
        g.items.some(item => allowedPhenIds.has(item.id))
      );
      if (needsPhenomenonSnap) {
        for (const spot of latestSpots) {
          if (spot.items.some(item => isPhenSnapped(item))) continue;
          const spec = resolvePhenomenonCaptureSpec(spot);
          for (const item of spot.items) {
            autoSnappedKeysRef.current.add(`${systemAddress}:phen:${item.id}`);
          }
          autoSnappedKeysRef.current.add(`${systemAddress}:phen_any:${spec.leadId}`);
          startPlateCapture(
            spec.leadId,
            true,
            undefined,
            spec.reasonHint,
            undefined,
            undefined,
            spec.frameMode,
            'true_1to1',
            spec.sharedBary
          );
        }
      }
      if (needsClusterSnap) {
        const latestClusters = detectCloseStellarClusters(latestBodies).filter(c => c.autoTrigger);
        for (const cl of latestClusters) {
          const coveredByPhen = latestPhen.some(
            ph =>
              ph.kind !== 'atmospheric_escape' &&
              cl.stars.some(s => s.bodyId === ph.primaryId) &&
              cl.stars.some(s => s.bodyId === ph.secondaryId)
          );
          if (coveredByPhen) continue;
          const key = `${systemAddress}:bary:${cl.barycenterId}`;
          if (autoSnappedKeysRef.current.has(key) || inFlightSnapKeysRef.current.has(key)) continue;
          startPlateCapture(
            cl.leadStarId,
            true,
            undefined,
            cl.reasonHint,
            undefined,
            undefined,
            'moon_system',
            'true_1to1',
            cl.barycenterId
          );
        }
      }
      if (needsRemnantSnap) {
        const latestRem = detectExoticRemnantSystem(latestBodies);
        if (
          latestRem &&
          !autoSnappedKeysRef.current.has(`${systemAddress}:multi_remnant`) &&
          !autoSnappedKeysRef.current.has(`${systemAddress}:system_wide`) &&
          !inFlightSnapKeysRef.current.has(`${systemAddress}:system_wide`)
        ) {
          startPlateCapture(
            latestRem.leadStarId,
            true,
            undefined,
            latestRem.reasonHint,
            undefined,
            undefined,
            'system_wide',
            'log'
          );
        }
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [starClusterSig, systemAddress, isHonked, allBodiesFound, fssActive, saaActive, scanCompleteForSnaps, bodyCount, scannedBodyCount, allowAutoSnapshots, autoSnapPolicy, atlasReady]);

  // Watch for DSS Ring Scans completing on notable ringed worlds:
  // - When ALL true rings on a notable world are mapped -> immediately fire Option B Ring Resource Blueprint!
  // - If a 2+ ring world has 1 ring mapped -> start an 18s grace window (resets on next ring) so either
  //   both rings get bundled together or the scanned ring still produces its Option B plate cleanly!
  useEffect(() => {
    if (!allowAutoSnapshots || !atlasReady || bodies.length === 0) return;
    if (pendingRingScanRef.current.systemAddress !== systemAddress) {
      pendingRingScanRef.current.partialTimers.forEach(t => window.clearTimeout(t));
      pendingRingScanRef.current = { systemAddress, bodyIds: new Set(), partialTimers: new Map() };
    }
    const pr = pendingRingScanRef.current;

    for (const b of bodies) {
      if (b.category !== 'Planet') continue;
      const trueRings = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
      if (trueRings.length === 0) continue;

      const mappedCount = trueRings.filter(r => !!r.isMapped).length;
      if (mappedCount === 0) continue;

      const dedupKey = `${systemAddress}:${b.bodyId}`;
      if (autoSnappedKeysRef.current.has(dedupKey)) {
        pr.bodyIds.delete(b.bodyId);
        const oldT = pr.partialTimers.get(b.bodyId);
        if (oldT !== undefined) {
          window.clearTimeout(oldT);
          pr.partialTimers.delete(b.bodyId);
        }
        continue;
      }

      const wasPending = pr.bodyIds.has(b.bodyId);
      const isNotableWorld = wasPending || classifyNotableBody(b, bodies).isNotable;
      if (!isNotableWorld || !shouldAutoSnapRingBlueprint(b, autoSnapPolicy)) continue;

      if (mappedCount >= trueRings.length) {
        // Every true ring on this notable world is now DSS-scanned -> fire Option B Ring Resource Blueprint!
        pr.bodyIds.delete(b.bodyId);
        const oldT = pr.partialTimers.get(b.bodyId);
        if (oldT !== undefined) {
          window.clearTimeout(oldT);
          pr.partialTimers.delete(b.bodyId);
        }
        const bid = b.bodyId;
        window.setTimeout(() => {
          startPlateCapture(bid, true, undefined, undefined, undefined, undefined, 'ring_survey', 'true_1to1');
        }, 650);
      } else if (!pr.partialTimers.has(b.bodyId)) {
        // Multi-ring world with at least 1 ring scanned: give CMDR 18s to probe remaining ring(s) before snapping
        const bid = b.bodyId;
        const timerId = window.setTimeout(() => {
          pr.partialTimers.delete(bid);
          pr.bodyIds.delete(bid);
          if (!autoSnappedKeysRef.current.has(`${systemAddress}:${bid}`)) {
            startPlateCapture(bid, true, undefined, undefined, undefined, undefined, 'ring_survey', 'true_1to1');
          }
        }, 18_000);
        pr.partialTimers.set(bid, timerId);
      }
    }
  }, [bodies, systemAddress, allowAutoSnapshots, autoSnapPolicy, atlasReady]);

  // Post-FSS Bundled Snapshot Sweep (runs once FSS hits 100% completion AND planet DSS wait clears):
  // 1) Bundles 2+ notable sibling worlds around a shared non-star Barycenter into ONE 1:1 binary-pair plate!
  // 2) Captures complete 1:1 Moon-System plates (>=8 moons on giants, >=4 on terrestrials) now that ALL moons are scanned!
  // 3) Drains deferred system-wide & most_moons record plates sequentially, 1 at a time!
  useEffect(() => {
    if (!allowAutoSnapshots || !autoSnapPolicy.enabled || !atlasReady || !allBodiesFound || !scanCompleteForSnaps || bodies.length === 0) return;
    const alreadyEvaluatedSys =
      postFssEvaluatedSysRef.current === systemAddress || persistentPostFssEvaluatedSystems.has(systemAddress);
    if (alreadyEvaluatedSys && pendingPostFssRef.current.records.size === 0 && pendingPostFssRef.current.barycenterCandidates.size === 0) {
      return;
    }

    const isFirstFullSweep = !alreadyEvaluatedSys;
    postFssEvaluatedSysRef.current = systemAddress;
    persistentPostFssEvaluatedSystems.add(systemAddress);

    const pendingRecs =
      pendingPostFssRef.current.systemAddress === systemAddress
        ? Array.from(pendingPostFssRef.current.records.values())
        : [];
    const baryCandIds =
      pendingPostFssRef.current.systemAddress === systemAddress
        ? Array.from(pendingPostFssRef.current.barycenterCandidates.values())
        : [];
    pendingPostFssRef.current.records.clear();
    pendingPostFssRef.current.barycenterCandidates.clear();

    const jobs: {
      bodyId: number | null;
      reasonHint?: string;
      recordBadge?: PersonalRecordBadge;
      forcedFrameMode?: 'portrait' | 'moon_system' | 'orbit_showcase' | 'system_wide' | 'ring_survey';
      bundleBarycenterId?: number;
    }[] = [];

    // 1) Evaluate planetary barycenters for bundled binary-pair plates (saves snapshots when 2+ siblings are notable!)
    const baryGroups = new Map<number, BodyRecord[]>();
    const considerBaryBodyIds = new Set<number>(baryCandIds);
    if (isFirstFullSweep) {
      for (const b of bodies) {
        if (b.category === 'Planet' && b.parentBodyId !== null && b.parentBodyId !== undefined) {
          const par = bodies.find(x => x.bodyId === b.parentBodyId);
          if (par?.category === 'Barycenter' && !bodies.some(s => s.category === 'Star' && s.parentBodyId === par.bodyId)) {
            considerBaryBodyIds.add(b.bodyId);
          }
        }
      }
    }
    for (const bid of considerBaryBodyIds) {
      const b = bodies.find(x => x.bodyId === bid);
      if (!b || b.parentBodyId === null || b.parentBodyId === undefined) continue;
      if (autoSnappedKeysRef.current.has(`${systemAddress}:${b.bodyId}`)) continue;
      const analysis = classifyNotableBody(b, bodies);
      if (!analysis.isNotable) continue;
      const arr = baryGroups.get(b.parentBodyId) ?? [];
      arr.push(b);
      baryGroups.set(b.parentBodyId, arr);
    }

    for (const [baryId, notableSibs] of baryGroups.entries()) {
      if (notableSibs.length >= 2 && shouldAutoSnapClusterOrPair(notableSibs, autoSnapPolicy)) {
        // Mark all individual siblings as covered so they aren't double-snapped!
        for (const sib of notableSibs) {
          autoSnappedKeysRef.current.add(`${systemAddress}:${sib.bodyId}`);
        }
        const names = notableSibs.map(s => s.displaySuffix || s.displayName).join(' & ');
        jobs.push({
          bodyId: notableSibs[0].bodyId,
          reasonHint: `BINARY PAIR: ${names}`,
          forcedFrameMode: 'moon_system',
          bundleBarycenterId: baryId
        });
      } else if (notableSibs.length === 1) {
        jobs.push({ bodyId: notableSibs[0].bodyId });
      }
    }

    // 2) Complete Moon-System Sweep (now that 100% of moons are cataloged, catch 8+ moon giants & 4+ moon terrestrials!)
    if (isFirstFullSweep) {
      const mostMoonsRecBodyId = pendingRecs.find(r => r.recordBadge?.key === 'most_moons')?.bodyId ?? null;
      for (const p of bodies) {
        if (p.category !== 'Planet') continue;
        if (p.bodyId === mostMoonsRecBodyId) continue; // handled with trophy badge below!
        if (autoSnappedKeysRef.current.has(`${systemAddress}:${p.bodyId}`)) continue;
        const childBaryIds = new Set(bodies.filter(x => x.category === 'Barycenter' && x.parentBodyId === p.bodyId).map(x => x.bodyId));
        const mCount = bodies.filter(
          x =>
            x.category === 'Planet' &&
            x.bodyId !== p.bodyId &&
            (x.parentBodyId === p.bodyId || (x.parentBodyId !== null && x.parentBodyId !== undefined && childBaryIds.has(x.parentBodyId)))
        ).length;
        const isGiant = (p.subType ?? '').toLowerCase().includes('gas giant') || (p.subType ?? '').toLowerCase().includes('water giant');
        const isDoubleTerraPair =
          isBodyTerraformableOrElw(p) &&
          getTerraformableChildMoons(p, bodies).length > 0 &&
          passesSnapMode(autoSnapPolicy.doubleTerraformablePairs, p);
        if (isDoubleTerraPair || (mCount >= (isGiant ? 8 : 4) && passesSnapMode(autoSnapPolicy.planetaryFreaks, p))) {
          jobs.push({ bodyId: p.bodyId, forcedFrameMode: 'moon_system' });
        }
      }
    }

    // 2.5) Crown-Tier Multi-Exotic Star Systems (2+ Black Holes / Neutrons / White Dwarfs / WR / Supergiants / O / Carbon / Herbig!)
    if (isFirstFullSweep) {
      // Also fire 1:1 Giant Star Scale Lineup if any companion star in the system is >= 15 R☉ and wasn't snapped on arrival!
      const giantStar = bodies.find(isGiantStarForLineup);
      if (
        giantStar &&
        !autoSnappedKeysRef.current.has(`${systemAddress}:giant_lineup`) &&
        passesSnapMode(autoSnapPolicy.supergiantsAndExotics, giantStar)
      ) {
        window.setTimeout(() => captureGiantStarLineupPlate(true), 800);
      }

      const exoticStars = bodies.filter(s => {
        if (s.category !== 'Star') return false;
        const sub = (s.subType ?? '').trim();
        const subL = sub.toLowerCase();
        const lumUp = (s.luminosity ?? '').trim().toUpperCase();
        const rSol = s.radius && s.radius > 0 ? s.radius / 695_700_000 : 0;
        const isSupergiant =
          subL.includes('supergiant') ||
          (lumUp.startsWith('I') && !lumUp.startsWith('IV') && !lumUp.startsWith('III') && !lumUp.startsWith('II')) ||
          rSol >= 25;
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
          isSupergiant
        );
      });
      if (exoticStars.length >= 2) {
        const multiExoticKey = `${systemAddress}:multi_exotic`;
        if (!autoSnappedKeysRef.current.has(multiExoticKey)) {
          autoSnappedKeysRef.current.add(multiExoticKey);
          const combo = exoticStars
            .slice(0, 4)
            .map(s => `${s.displaySuffix || s.displayName} (${s.subType || 'Exotic'})`)
            .join(' + ');
          jobs.push({
            bodyId: exoticStars[0].bodyId,
            reasonHint: `MULTI-EXOTIC STARS: ${exoticStars.length} exotic stars (${combo})`,
            forcedFrameMode: 'system_wide'
          });
        }
      }

      // 2.6) Crown-Tier Hierarchical Trinary (A+B)+C & Double-Binary (A+B)+(C+D) Planetary Systems!
      const byIdMap = new Map<number, BodyRecord>();
      for (const b of bodies) byIdMap.set(b.bodyId, b);

      const isStellarBary = (baryId: number): boolean => {
        const visited = new Set<number>();
        const stack = [baryId];
        while (stack.length > 0) {
          const cid = stack.pop()!;
          if (visited.has(cid)) continue;
          visited.add(cid);
          for (const ch of bodies) {
            if (ch.parentBodyId !== cid) continue;
            if (ch.category === 'Star') return true;
            if (ch.category === 'Barycenter') stack.push(ch.bodyId);
          }
        }
        return false;
      };

      for (const bary of bodies) {
        if (bary.category !== 'Barycenter') continue;
        if (isStellarBary(bary.bodyId)) continue;
        // Only inspect top-level planetary barycenters (parent is a Star or Stellar Barycenter, not another planetary barycenter)
        const parentBody = bary.parentBodyId !== null && bary.parentBodyId !== undefined ? byIdMap.get(bary.parentBodyId) : undefined;
        if (parentBody && parentBody.category === 'Barycenter' && !isStellarBary(parentBody.bodyId)) continue;
        const isMoonHierarchy = parentBody?.category === 'Planet';

        // Gather nested sub-barycenters & descendant planets
        const subBaryIds = new Set<number>();
        const memberPlanets: BodyRecord[] = [];
        const stack = [bary.bodyId];
        const visited = new Set<number>();
        while (stack.length > 0) {
          const cid = stack.pop()!;
          if (visited.has(cid)) continue;
          visited.add(cid);
          for (const ch of bodies) {
            if (ch.parentBodyId !== cid) continue;
            if (ch.category === 'Barycenter') {
              subBaryIds.add(ch.bodyId);
              stack.push(ch.bodyId);
            } else if (ch.category === 'Planet') {
              memberPlanets.push(ch);
            }
          }
        }

        // Must have at least 1 nested sub-barycenter AND 3+ worlds!
        if (subBaryIds.size === 0 || memberPlanets.length < 3) continue;

        // For moon-level nested hierarchies, require either 4+ worlds (double-binary moons) OR a high-value/ringed moon
        if (isMoonHierarchy) {
          const hasGemMoon = memberPlanets.some(m => {
            const sl = (m.subType ?? '').toLowerCase();
            return sl.includes('earthlike') || sl.includes('water world') || sl.includes('ammonia') || (m.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
          });
          if (memberPlanets.length < 4 && !hasGemMoon) continue;
        }

        if (!shouldAutoSnapClusterOrPair(memberPlanets, autoSnapPolicy)) continue;
        const baryKey = `${systemAddress}:hierarchy:${bary.bodyId}`;
        if (autoSnappedKeysRef.current.has(baryKey)) continue;
        autoSnappedKeysRef.current.add(baryKey);
        for (const mp of memberPlanets) {
          autoSnappedKeysRef.current.add(`${systemAddress}:${mp.bodyId}`);
        }

        const isDoubleBinary = memberPlanets.length >= 4 && subBaryIds.size >= 2;
        const names = memberPlanets.slice(0, 5).map(m => m.displaySuffix || m.displayName).join(', ');
        jobs.push({
          bodyId: memberPlanets[0].bodyId,
          reasonHint: `${isDoubleBinary ? 'DOUBLE-BINARY WORLDS' : 'TRINARY WORLDS'}: ${memberPlanets.length} worlds (${names})`,
          forcedFrameMode: 'moon_system',
          bundleBarycenterId: bary.bodyId
        });
      }
    }

    // 3) Deferred Career Records (most_moons, richest_system, most_bodies, most_stars)
    for (const rec of pendingRecs) {
      jobs.push({
        bodyId: rec.bodyId,
        reasonHint: rec.reasonHint,
        recordBadge: rec.recordBadge
      });
    }

    if (jobs.length === 0) return;
    window.setTimeout(() => {
      for (const job of jobs) {
        startPlateCapture(
          job.bodyId,
          true,
          undefined,
          job.reasonHint,
          job.recordBadge,
          undefined,
          job.forcedFrameMode,
          undefined,
          job.bundleBarycenterId
        );
      }
    }, 620);
  }, [allBodiesFound, scanCompleteForSnaps, systemAddress, bodies, allowAutoSnapshots, autoSnapPolicy, atlasReady]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#000000');

    const isOneToOneMode = scaleMode === 'true_1to1';
    const camera = new THREE.PerspectiveCamera(
      48,
      container.clientWidth / Math.max(1, container.clientHeight),
      isOneToOneMode ? 0.01 : 0.1,
      isOneToOneMode ? 8_000_000 : 450000
    );
    // Reuse a single persistent WebGLRenderer across FSS scans/body updates (prevents WebGL context exhaustion!)
    let renderer = rendererRef.current;
    if (renderer && renderer.getContext().isContextLost()) {
      const oldEl = renderer.domElement;
      renderer.dispose();
      if (oldEl.parentNode) oldEl.parentNode.removeChild(oldEl);
      renderer = null;
      rendererRef.current = null;
    }
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      rendererRef.current = renderer;
    }
    renderer.setSize(container.clientWidth, container.clientHeight);
    if (renderer.domElement.parentNode !== container) {
      container.appendChild(renderer.domElement);
    }

    const hasBlackHole = bodies.some(b => {
      if (b.category !== 'Star') return false;
      const ex = classifyExoticStar(b.subType);
      return ex === 'black_hole' || ex === 'supermassive_bh';
    });

    // True Galactic-Coordinate Milky Way Orientation relative to Sagittarius A* (25.2, -20.9, 25900 ly)!
    const sxGal = systemCoords?.x ?? 0;
    const syGal = systemCoords?.y ?? 0;
    const szGal = systemCoords?.z ?? 0;
    const toCore = new THREE.Vector3(25.2 - sxGal, -20.9 - syGal, 25900 - szGal);
    const distToCoreLy = Math.max(10, toCore.length());
    const coreDirRaw = toCore.normalize();
    // Tilt galactic plane by 28° relative to the ecliptic so the Milky Way band arcs naturally across the sky
    const tiltQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.49);
    const galCoreDir = coreDirRaw.clone().applyQuaternion(tiltQ).normalize();
    const galUp = new THREE.Vector3(0, 1, 0).applyQuaternion(tiltQ).normalize();
    const galRight = new THREE.Vector3().crossVectors(galUp, galCoreDir).normalize();
    const coreProx = Math.max(0, Math.min(1, 1 - distToCoreLy / 32000));

    // Infinite camera-locked celestial skybox (unit sphere scaled dynamically to ~0.42 * camera.far,
    // so it NEVER shrinks into a floating ball of dots when zoomed out in TRUE 1:1 mode!)
    // Unified rich deep-space starfield & Milky Way backdrop across ALL systems & plates (1 draw call, zero extra GPU cost!)
    const bgStarCount = 5600;
    const bgPos = new Float32Array(bgStarCount * 3);
    const bgCols = new Float32Array(bgStarCount * 3);
    const bgSizes = new Float32Array(bgStarCount);
    const tmpStarDir = new THREE.Vector3();
    for (let i = 0; i < bgStarCount; i++) {
      if (i < Math.floor(bgStarCount * 0.54)) {
        // Concentrate background stars along the Milky Way galactic plane & Sagittarius A* Core bulge!
        const isBulge = i < Math.floor(bgStarCount * (0.14 + coreProx * 0.14));
        const lon = isBulge
          ? ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 1.55
          : Math.random() * Math.PI * 2;
        const latSpread = isBulge ? 0.28 : 0.17;
        const lat = ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 2.0 * latSpread;
        const cosL = Math.cos(lat);
        tmpStarDir
          .copy(galCoreDir).multiplyScalar(cosL * Math.cos(lon))
          .addScaledVector(galRight, cosL * Math.sin(lon))
          .addScaledVector(galUp, Math.sin(lat))
          .normalize();
        bgPos[i * 3] = tmpStarDir.x;
        bgPos[i * 3 + 1] = tmpStarDir.y;
        bgPos[i * 3 + 2] = tmpStarDir.z;
      } else {
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(2 * Math.random() - 1);
        bgPos[i * 3] = Math.sin(ph) * Math.cos(th);
        bgPos[i * 3 + 1] = Math.cos(ph);
        bgPos[i * 3 + 2] = Math.sin(ph) * Math.sin(th);
      }
      // Realistic stellar magnitude distribution (many crisp pinpoint stars + jewel-like bright foreground stars)
      const magRoll = Math.random();
      const brightStar = magRoll > 0.94;
      const medStar = !brightStar && magRoll > 0.72;
      bgSizes[i] = brightStar
        ? 4.4 + Math.random() * 2.2
        : medStar
          ? 2.8 + Math.random() * 1.2
          : 1.7 + Math.random() * 0.9;
      const bGain = brightStar ? 1.0 : medStar ? 0.82 : 0.58;
      const tint = Math.random();
      if (tint < 0.24) {
        bgCols[i * 3] = 0.74 * bGain; bgCols[i * 3 + 1] = 0.87 * bGain; bgCols[i * 3 + 2] = 1.0 * bGain;
      } else if (tint < 0.46) {
        bgCols[i * 3] = 1.0 * bGain; bgCols[i * 3 + 1] = 0.88 * bGain; bgCols[i * 3 + 2] = 0.72 * bGain;
      } else if (tint < 0.54) {
        bgCols[i * 3] = 1.0 * bGain; bgCols[i * 3 + 1] = 0.76 * bGain; bgCols[i * 3 + 2] = 0.58 * bGain;
      } else {
        const bLum = (0.78 + Math.random() * 0.22) * bGain;
        bgCols[i * 3] = bLum; bgCols[i * 3 + 1] = bLum; bgCols[i * 3 + 2] = bLum;
      }
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    bgGeo.setAttribute('color', new THREE.BufferAttribute(bgCols, 3));
    bgGeo.setAttribute('aSize', new THREE.BufferAttribute(bgSizes, 1));
    const bgStarMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelScale: { value: 1.0 },
        uOpacity: { value: 0.95 }
      },
      vertexShader: `
        attribute float aSize;
        varying vec3 vColor;
        uniform float uPixelScale;
        void main() {
          vColor = color;
          vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          // Pin starfield strictly inside the far clip plane (just in front of Milky Way skybox, never far-clipped!)
          clipPos.z = clipPos.w * 0.9999985;
          gl_Position = clipPos;
          gl_PointSize = clamp(aSize * uPixelScale, 1.2, 14.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        uniform float uOpacity;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          // Crisp Airy-core optical star PSF (bright center + delicate halo)
          float core = exp(-r2 * 5.8);
          float halo = exp(-r2 * 2.1) * 0.32;
          float a = clamp((core + halo) * uOpacity, 0.0, 1.0);
          vec3 col = mix(vColor, vec3(1.0), core * 0.45);
          gl_FragColor = vec4(col, a);
        }
      `,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const bgStarfield = new THREE.Points(bgGeo, bgStarMat);
    bgStarfield.frustumCulled = false;
    bgStarfield.renderOrder = -100;

    // Shared 64³ seamless hardware-trilinear 3D noise volume for Orrery skybox & boiling star photospheres!
    const orreryNoise3DTex = createGalacticNoise3DTexture();

    // Attach Milky Way galactic dust & Core bulge skybox directly to bgStarfield so it inherits camera-lock & 1:1 origin shifts!
    const milkyWayMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.04, 48, 32),
      createMilkyWaySkyboxMaterial(galCoreDir, galUp, coreProx, orreryNoise3DTex, 1.12)
    );
    milkyWayMesh.frustumCulled = false;
    milkyWayMesh.renderOrder = -120;
    bgStarfield.add(milkyWayMesh);
    scene.add(bgStarfield);

    // Subtle ecliptic reference plane grid
    const grid = new THREE.GridHelper(240, 24, 0x26262e, 0x111116);
    grid.position.y = -0.1;
    scene.add(grid);

    // Realistic stellar luminance rig: deep-space starlight ambient floor + per-star spectral PointLights mounted inside each star's pivot
    const ambientLight = new THREE.AmbientLight(0xdbeafe, showDayNightRef.current ? 0.085 : 1.08);
    scene.add(ambientLight);
    const starLights: { light: THREE.PointLight; realIntensity: number; isLuminousStar: boolean }[] = [];
    const luminousStarCount = bodies.filter(
      b => b.category === 'Star' && b.subType !== 'H' && b.subType !== 'SupermassiveBlackHole'
    ).length;
    const multiStarAttenuation = luminousStarCount > 1 ? 1 / Math.pow(luminousStarCount, 0.22) : 1;

    const accentHex = theme === 'amber' ? 0xff8c24 : theme === 'cyan' ? 0x22d3ee : 0xff2e4c;

    const selRingMat = new THREE.MeshBasicMaterial({
      color: accentHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });
    const selRing = new THREE.Mesh(
      new THREE.RingGeometry(1.26, 1.305, 64),
      selRingMat
    );
    selRing.visible = false;
    scene.add(selRing);

    // In-System Supercruise Transit Vector (Origin -> Locked Destination Body)
    const TRANSIT_SEGS = 28;
    const transitPositions = new Float32Array((TRANSIT_SEGS + 1) * 3);
    const transitLineGeo = new THREE.BufferGeometry();
    transitLineGeo.setAttribute('position', new THREE.BufferAttribute(transitPositions, 3));
    const transitLineMat = new THREE.LineDashedMaterial({
      color: 0x34d399,
      dashSize: 1.6,
      gapSize: 1.0,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    const transitLine = new THREE.Line(transitLineGeo, transitLineMat);
    transitLine.visible = false;
    scene.add(transitLine);

    // 3D Lakon Type-10 Defender flying along the live supercruise transit vector!
    const type10 = buildType10DefenderMesh(accentHex);
    const transitShip = type10.group;
    transitShip.visible = false;
    scene.add(transitShip);
    const shipNextPt = new THREE.Vector3();

    // Soft smoky additive Supercruise Ion Contrail Ribbon factory (diffuses & fades cleanly over distance!)
    const TRAIL_SEGS = 28;
    const createExhaustContrail = () => {
      const vertCount = (TRAIL_SEGS + 1) * 2;
      const posArr = new Float32Array(vertCount * 3);
      const uvArr = new Float32Array(vertCount * 2);
      const indices: number[] = [];
      for (let i = 0; i <= TRAIL_SEGS; i++) {
        const v = i / TRAIL_SEGS;
        uvArr[i * 4] = 0;
        uvArr[i * 4 + 1] = v;
        uvArr[i * 4 + 2] = 1;
        uvArr[i * 4 + 3] = v;
        if (i < TRAIL_SEGS) {
          const a = i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, b, c, b, d, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      geo.setIndex(indices);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uCoreColor: { value: new THREE.Color(0xe0f2fe) },
          uSmokeColor: { value: new THREE.Color(0x22d3ee) },
          uOpacity: { value: 0.62 }
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uCoreColor;
          uniform vec3 uSmokeColor;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            float along = clamp(vUv.y, 0.0, 1.0);
            float crossDist = abs(vUv.x - 0.5) * 2.0;
            // Soft Gaussian cross-section (zero hard ribbon edges -> true smoky ion exhaust!)
            float crossFade = exp(-crossDist * crossDist * 3.2);
            // Smooth distance dissipation + subtle turbulent exhaust wisps
            float wisp = 0.80 + 0.20 * sin(along * 24.0 - uTime * 11.0 + vUv.x * 5.0);
            float lenFade = pow(1.0 - along, 2.05) * smoothstep(0.0, 0.04, along);
            vec3 col = mix(uCoreColor, uSmokeColor, smoothstep(0.04, 0.42, along));
            float alpha = clamp(crossFade * lenFade * wisp * uOpacity, 0.0, 1.0);
            gl_FragColor = vec4(col, alpha);
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 8;
      return { mesh, posArr, geo, mat };
    };

    const transitContrail = createExhaustContrail();
    transitContrail.mesh.visible = false;
    transitContrail.mesh.userData.hideInPlate = true;
    scene.add(transitContrail.mesh);

    // Unified Orbital Ship Visual Rig (handles 3 distinct orbital states, hidden during transit/surface/plates):
    // 1) Idle Orbiting: Type-10 calmly orbiting the current star/planet (NO probes, NO radar)
    // 2) DSS Active (Planet ONLY): Type-10 in cyan survey orbit firing ballistic surface scanner probes + ripples
    // 3) FSS Active: Type-10 orbiting current anchor body + 3D cyan subspace spectrometer radar sweep!
    const shipOrbitGroup = new THREE.Group();
    shipOrbitGroup.visible = false;
    shipOrbitGroup.userData.hideInPlate = true;
    scene.add(shipOrbitGroup);

    const dssOrbitPlane = new THREE.Group();
    dssOrbitPlane.rotation.x = 0.42; // 24° inclined survey orbit across both hemispheres
    dssOrbitPlane.rotation.z = 0.22;
    shipOrbitGroup.add(dssOrbitPlane);

    // Per-engine curved Supercruise Ion Exhaust Ribbons (up to 8 individual trails — 1 locked to each thruster nozzle!)
    const MAX_SHIP_TRAILS = 8;
    const orbitContrails = Array.from({ length: MAX_SHIP_TRAILS }, () => {
      const c = createExhaustContrail();
      c.mesh.visible = false;
      dssOrbitPlane.add(c.mesh);
      return c;
    });
    // Default procedural Type-10 quad stern thrusters (automatically upgraded to all 8 nozzles when type10.stl loads!)
    let activeShipThrusters: [number, number, number][] = [
      [-0.56, 0.03, -0.92],
      [-0.24, -0.04, -0.92],
      [0.24, -0.04, -0.92],
      [0.56, 0.03, -0.92]
    ];

    // Subtle dashed low-orbit ring (cyan during DSS, faint theme accent during idle/FSS orbit)
    const dssRingPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      dssRingPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const dssOrbitLineMat = new THREE.LineDashedMaterial({
      color: 0x22d3ee,
      dashSize: 0.12,
      gapSize: 0.08,
      transparent: true,
      opacity: 0.36,
      depthWrite: false
    });
    const dssOrbitLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(dssRingPts),
      dssOrbitLineMat
    );
    dssOrbitLine.computeLineDistances();
    dssOrbitPlane.add(dssOrbitLine);

    // 3D FSS Subspace Spectrometer Radar Sweep disc (visible ONLY during FSS mode!)
    const fssRadarMat = createFssRadarSweepMaterial();
    const fssRadarMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fssRadarMat);
    fssRadarMesh.rotation.x = -Math.PI / 2;
    fssRadarMesh.visible = false;
    fssRadarMesh.renderOrder = 9;
    shipOrbitGroup.add(fssRadarMesh);

    const dssType10 = buildType10DefenderMesh(accentHex);
    const dssShip = dssType10.group;
    shipOrbitGroup.add(dssShip);

    // Async drop-in 3D ship model (.glb / .gltf / .stl) upgrade from /models/ships/ (auto-matched to active Loadout.Ship!)
    // Keeps our blueprint procedural Type-10 active immediately on frame 0 and swaps cleanly if a custom file is present.
    let shipModelDisposed = false;
    void loadCustomShipModel(loadout?.ship, accentHex).then(custom => {
      if (!custom || shipModelDisposed) return;
      // Swap transitShip
      while (transitShip.children.length > 0) transitShip.remove(transitShip.children[0]);
      transitShip.add(custom.group);
      type10.plumes.length = 0;
      type10.plumes.push(...custom.plumes);
      // Clone for orbiting dssShip
      void loadCustomShipModel(loadout?.ship, accentHex).then(customOrbit => {
        if (!customOrbit || shipModelDisposed) return;
        while (dssShip.children.length > 0) dssShip.remove(dssShip.children[0]);
        dssShip.add(customOrbit.group);
        dssType10.plumes.length = 0;
        dssType10.plumes.push(...customOrbit.plumes);
        if (customOrbit.thrusterCoords.length > 0) {
          activeShipThrusters = customOrbit.thrusterCoords.slice(0, MAX_SHIP_TRAILS);
        }
      });
    });

    // 4-slot ballistic DSS surface scanner probes + curved flight arcs + surface impact scan ripples (DSS ONLY!)
    const DSS_PROBE_SEGS = 18;
    const dssProbes = Array.from({ length: 4 }, (_, idx) => {
      const probeGroup = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
      );
      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(0.135, 10, 10),
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      probeGroup.add(core, glow);
      probeGroup.visible = false;
      shipOrbitGroup.add(probeGroup);

      const trailArr = new Float32Array((DSS_PROBE_SEGS + 1) * 3);
      const trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute('position', new THREE.BufferAttribute(trailArr, 3));
      const trailMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const trailLine = new THREE.Line(trailGeo, trailMat);
      trailLine.visible = false;
      shipOrbitGroup.add(trailLine);

      const rippleGroup = new THREE.Group();
      const ringOutMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const ringOut = new THREE.Mesh(new THREE.RingGeometry(0.10, 0.145, 32), ringOutMat);
      ringOut.rotation.x = Math.PI / 2;
      const ringInMat = new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const ringIn = new THREE.Mesh(new THREE.RingGeometry(0.04, 0.075, 24), ringInMat);
      ringIn.rotation.x = Math.PI / 2;
      rippleGroup.add(ringOut, ringIn);
      rippleGroup.visible = false;
      shipOrbitGroup.add(rippleGroup);

      return {
        idx,
        probeGroup,
        trailGeo,
        trailMat,
        trailLine,
        rippleGroup,
        ringOut,
        ringOutMat,
        ringIn,
        ringInMat,
        activeCycle: -1,
        launchPos: new THREE.Vector3(),
        ctrlPos: new THREE.Vector3(),
        impactPos: new THREE.Vector3(),
        impactNormal: new THREE.Vector3(0, 1, 0)
      };
    });
    const dssShipLocalPos = new THREE.Vector3();
    const dssShipNextLocal = new THREE.Vector3();
    const dssTmpPt = new THREE.Vector3();
    const anchorWp = new THREE.Vector3();
    let smoothFssRadarR = 0;

    const targetLockRingMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });
    const targetLockRing = new THREE.Mesh(
      new THREE.RingGeometry(1.38, 1.425, 64),
      targetLockRingMat
    );
    targetLockRing.visible = false;
    scene.add(targetLockRing);

    const originShipRing = new THREE.Mesh(
      new THREE.RingGeometry(1.18, 1.22, 48),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false })
    );
    originShipRing.visible = false;
    scene.add(originShipRing);

    // Suggested Multi-Stop DSS Flight Path Overlay (Origin -> #1 -> #2 -> #3...)
    const MAX_DSS_ROUTE_PTS = 32;
    const dssRoutePosArr = new Float32Array(MAX_DSS_ROUTE_PTS * 3);
    const dssRouteGeo = new THREE.BufferGeometry();
    dssRouteGeo.setAttribute('position', new THREE.BufferAttribute(dssRoutePosArr, 3));
    dssRouteGeo.setDrawRange(0, 0);
    const dssRouteLine = new THREE.Line(
      dssRouteGeo,
      new THREE.LineDashedMaterial({
        color: 0xfbbf24,
        dashSize: 1.4,
        gapSize: 0.9,
        transparent: true,
        opacity: 0.72,
        depthWrite: false
      })
    );
    dssRouteLine.visible = false;
    scene.add(dssRouteLine);

    const roots = buildKeplerTree(bodies, scaleMode);
    const animatedNodes: {
      node: KeplerNode;
      pivot: THREE.Group;
      tiltGroup: THREE.Group;
      spinMesh: THREE.Object3D;
      tidalOverlayGroup?: THREE.Group;
      spinAngle: number;
      spinOmega: number;
      calOffsetRad: number;
      lastMeanAnomaly: number;
      isTidallyLocked: boolean;
      glitchLevel: 0 | 1 | 2;
      glitchSeed: number;
      holoShellMat?: THREE.MeshBasicMaterial;
      ghostMesh?: THREE.Mesh;
      ghostMat?: THREE.MeshBasicMaterial;
      orbitMat?: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
      baseOrbitOpacity?: number;
    }[] = [];
    const luminousStarPivots: {
      bodyId: number;
      pivot: THREE.Group;
      light: THREE.PointLight;
      color: THREE.Color;
      companionColor: THREE.Color;
      visualRadius: number;
      lumSolar: number;
      fullIntensity: number;
      lightEntry: { light: THREE.PointLight; realIntensity: number; isLuminousStar: boolean };
    }[] = [];
    const orbitingBelts: {
      group: THREE.Group;
      angularSpeed: number;
      baseRot: number;
    }[] = [];
    const planetAtmoRigs: { bodyId: number; pivot: THREE.Group; mats: THREE.ShaderMaterial[] }[] = [];
    const stellarLimbMats: THREE.ShaderMaterial[] = [];
    const starHaloRigs: { haloMesh: THREE.Mesh; haloMat: THREE.ShaderMaterial }[] = [];
    // Sub-pixel optical glint beacons for TRUE 1:1 realistic space scale (fade out smoothly when zoomed close!)
    const oneToOneBeacons: {
      pivot: THREE.Group;
      sprite: THREE.Sprite;
      mat: THREE.SpriteMaterial;
      visualRadius: number;
      isStar: boolean;
    }[] = [];
    const starProminenceRigs: {
      pivot: THREE.Group;
      visualRadius: number;
      slots: {
        group: THREE.Group;
        archMat: THREE.ShaderMaterial;
        plumeMat: THREE.ShaderMaterial;
        periodSec: number;
        phaseOffset: number;
        lastCycleIdx: number;
        seedBase: number;
      }[];
    }[] = [];
    const ringShadowRigs: {
      bodyId: number;
      pivot: THREE.Group;
      tiltGroup: THREE.Group;
      visualRadius: number;
      ringMats: THREE.ShaderMaterial[];
      planetShadowMats: THREE.ShaderMaterial[];
    }[] = [];
    const planetshineRigs: {
      bodyId: number;
      parentId: number;
      pivot: THREE.Group;
      mat: THREE.ShaderMaterial;
    }[] = [];
    const planetAlbedoColorById = new Map<number, THREE.Color>();
    const cloudDeckRigs: {
      bodyId: number;
      pivot: THREE.Group;
      tiltGroup: THREE.Group;
      mesh: THREE.Mesh;
      shadowMat: THREE.ShaderMaterial | null;
      driftSpeed: number;
    }[] = [];
    const auroraRigs: {
      pivot: THREE.Group;
      visualRadius: number;
      mats: THREE.ShaderMaterial[];
      heroPhenomenon?: boolean;
      speedMult?: number;
    }[] = [];
    const shepherdWaveRigs: {
      mesh: THREE.Mesh;
      mat: THREE.ShaderMaterial;
    }[] = [];
    const auroraPhenByBody = new Map<number, AstrophysicalInteraction>();
    const shepherdPhenByPlanet = new Map<number, AstrophysicalInteraction>();
    for (const inter of astroInteractions) {
      if (inter.kind === 'planetary_aurora') auroraPhenByBody.set(inter.secondaryId, inter);
      if (inter.kind === 'shepherd_resonance') shepherdPhenByPlanet.set(inter.primaryId, inter);
    }
    const geyserPlumeRigs: {
      pivot: THREE.Group;
      visualRadius: number;
      mats: THREE.ShaderMaterial[];
    }[] = [];
    const photoevapTailRigs: {
      bodyId: number;
      pivot: THREE.Group;
      tailGroup: THREE.Group;
      visualRadius: number;
      mat: THREE.ShaderMaterial;
    }[] = [];
    const lunarEclipseRigs: {
      bodyId: number;
      pivot: THREE.Group;
      parentBodyId: number;
      mat: THREE.ShaderMaterial;
    }[] = [];
    const moonShadowRigs: {
      bodyId: number;
      pivot: THREE.Group;
      childMoonIds: number[];
      mat: THREE.ShaderMaterial;
    }[] = [];
    const planetShineRigs: {
      bodyId: number;
      pivot: THREE.Group;
      parentBodyId: number;
      visualRadius: number;
      mat: THREE.ShaderMaterial;
    }[] = [];
    const rocheBinaryRigs: {
      bodyId: number;
      companionId: number;
      pivot: THREE.Group;
      tiltGroup: THREE.Group;
      rocheGroup: THREE.Group;
    }[] = [];
    const bodyPivotLookup = new Map<number, { pivot: THREE.Group; visualRadius: number; hasAtmo: boolean }>();
    const bodySpectralHexMap = new Map<number, number>();
    const planetSurfaceRigMap = new Map<number, {
      body: BodyRecord;
      mat: THREE.MeshStandardMaterial;
      cloudMat: THREE.MeshStandardMaterial | null;
      cloudShadowMat: THREE.ShaderMaterial | null;
      insolationEarth: number | null;
      useHiRes: boolean;
      basePack: ProceduralTexturePack | null;
      isUltra: boolean;
    }>();

    // Activate VRAM -> SysRAM tiering for this system (wipes previous system's SysRAM offload & stale hero VRAM!)
    setActiveTextureSystem(systemAddress);
    const handleHeroEvictToSysRam = (evSys: number, evBodyId: number) => {
      if (evSys !== systemAddress || planetSurfaceRigMapRef.current !== planetSurfaceRigMap) return;
      const rig = planetSurfaceRigMap.get(evBodyId);
      if (!rig || !rig.isUltra) return;
      const fallback =
        rig.basePack ??
        getCachedBasePlanetTextures(systemAddress, rig.body, rig.useHiRes, rig.insolationEarth);
      if (fallback) {
        rig.mat.map = fallback.map;
        rig.mat.normalMap = fallback.normalMap ?? null;
        rig.mat.roughnessMap = fallback.roughnessMap ?? null;
        rig.mat.emissiveMap = fallback.emissiveMap ?? null;
        rig.mat.needsUpdate = true;
        if (rig.cloudMat && fallback.cloudMap) {
          rig.cloudMat.map = fallback.cloudMap;
          rig.cloudMat.needsUpdate = true;
        }
        if (rig.cloudShadowMat && fallback.cloudMap) {
          rig.cloudShadowMat.uniforms.uCloudMap.value = fallback.cloudMap;
        }
      }
      rig.isUltra = false;
    };
    setHeroEvictionHandler(handleHeroEvictToSysRam);
    const bodyByIdMap = new Map<number, BodyRecord>(bodies.map(b => [b.bodyId, b]));

    // Pre-detect ultra-close binary star pairs for realistic Roche-Lobe tidal teardrop stretching
    const closeBinaryCompanionMap = new Map<number, { companionId: number; stretch: number }>();
    const allLuminousStars = bodies.filter(
      b => b.category === 'Star' && classifyExoticStar(b.subType) !== 'black_hole' && classifyExoticStar(b.subType) !== 'supermassive_bh'
    );
    for (let i = 0; i < allLuminousStars.length; i++) {
      for (let j = i + 1; j < allLuminousStars.length; j++) {
        const sA = allLuminousStars[i];
        const sB = allLuminousStars[j];
        const sameParent = sA.parentBodyId !== null && sA.parentBodyId === sB.parentBodyId;
        const directOrbit = sA.parentBodyId === sB.bodyId || sB.parentBodyId === sA.bodyId;
        if (!sameParent && !directOrbit) continue;
        const rA = sA.radius ?? 6.96e8;
        const rB = sB.radius ?? 6.96e8;
        const mA = Math.max(0.05, sA.mass ?? 1.0);
        const mB = Math.max(0.05, sB.mass ?? 1.0);
        const sepM = sameParent
          ? (sA.semiMajorAxis ?? 0) + (sB.semiMajorAxis ?? 0)
          : (sA.parentBodyId === sB.bodyId ? (sA.semiMajorAxis ?? 0) : (sB.semiMajorAxis ?? 0));
        // True Chandrasekhar cubic equilibrium-tide Roche distortion: ΔR/R ≈ 1.5 * (M_comp / M_star) * (R_star / a)^3
        // Scales authentically with each star's physical radius, orbital separation, and mass ratio (no footballs at 5× R!)
        if (sepM > 0 && sepM < (rA + rB) * 4.5) {
          const tideA = 1.5 * (mB / mA) * Math.pow(Math.min(0.62, rA / sepM), 3);
          const tideB = 1.5 * (mA / mB) * Math.pow(Math.min(0.62, rB / sepM), 3);
          const stretchA = Math.min(0.22, tideA);
          const stretchB = Math.min(0.22, tideB);
          if (stretchA >= 0.012 && !closeBinaryCompanionMap.has(sA.bodyId)) {
            closeBinaryCompanionMap.set(sA.bodyId, { companionId: sB.bodyId, stretch: stretchA });
          }
          if (stretchB >= 0.012 && !closeBinaryCompanionMap.has(sB.bodyId)) {
            closeBinaryCompanionMap.set(sB.bodyId, { companionId: sA.bodyId, stretch: stretchB });
          }
        }
      }
    }
    const pulsarJetRigs: {
      precessGroup: THREE.Group;
      precessSpeed: number;
      jetMats: THREE.ShaderMaterial[];
      flareMesh?: THREE.Mesh;
      flareMat?: THREE.ShaderMaterial;
    }[] = [];
    const blackHoleRigs: {
      bodyId: number;
      pivot: THREE.Group;
      coreMesh: THREE.Mesh;
      lensMesh: THREE.Mesh;
      lensMat: THREE.ShaderMaterial;
      visualRadius: number;
      shadowRadius: number;
      lensRadius: number;
      isSupermassive: boolean;
    }[] = [];
    const bhLensRadiusMap = new Map<number, number>();
    // Craggy displaced irregular asteroid boulder geometry (replaces bland smooth dodecahedrons!)
    const asteroidGeo = new THREE.IcosahedronGeometry(1, 2);
    {
      const posAttr = asteroidGeo.attributes.position as THREE.BufferAttribute;
      const vTmp = new THREE.Vector3();
      for (let vi = 0; vi < posAttr.count; vi++) {
        vTmp.fromBufferAttribute(posAttr, vi);
        const nx = vTmp.x;
        const ny = vTmp.y;
        const nz = vTmp.z;
        const nA = Math.sin(nx * 3.1 + ny * 2.4) * Math.cos(nz * 2.7 - nx * 1.9);
        const nB = Math.sin(ny * 6.3 - nz * 5.1) * Math.cos(nx * 5.7 + ny * 3.2);
        const crater = Math.max(0, 1 - Math.hypot(nx - 0.55, ny - 0.35, nz - 0.45) * 1.6);
        const disp = 1.0 + nA * 0.18 + nB * 0.075 - crater * 0.16;
        posAttr.setXYZ(vi, nx * disp, ny * disp, nz * disp);
      }
      posAttr.needsUpdate = true;
      asteroidGeo.computeVertexNormals();
    }
    const dummyObj = new THREE.Object3D();
    const tmpCol = new THREE.Color();

    const tmpPt = new THREE.Vector3();
    let maxSystemExtent = 18;
    const starExtentMap = new Map<number, number>();
    const starPlaneSumMap = new Map<number, THREE.Vector3>();
    const sysPlaneSum = new THREE.Vector3(0, 0, 0);
    const tmpNormal = new THREE.Vector3();

    const accumulatePlaneNormal = (n: KeplerNode, hostStarId: number | null) => {
      if (n.aDisplay <= 0.4) return;
      tmpNormal.set(0, 1, 0)
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), -n.incRad)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), -n.ascRad);
      if (tmpNormal.y < 0) tmpNormal.negate();
      const weight = Math.max(1, n.aDisplay);
      sysPlaneSum.addScaledVector(tmpNormal, weight);
      if (hostStarId !== null) {
        let sum = starPlaneSumMap.get(hostStarId);
        if (!sum) {
          sum = new THREE.Vector3(0, 0, 0);
          starPlaneSumMap.set(hostStarId, sum);
        }
        sum.addScaledVector(tmpNormal, weight);
      }
    };

    const nodeContainsStar = (node: KeplerNode): boolean => {
      if (node.body.category === 'Star') return true;
      for (const ch of node.children) {
        if (nodeContainsStar(ch)) return true;
      }
      return false;
    };

    const buildMeshes = (
      nodes: KeplerNode[],
      parentObj: THREE.Object3D,
      parentExtent = 0,
      hostStarId: number | null = null,
      extentFromHostStar = 0
    ) => {
      for (const n of nodes) {
        const isStar = n.body.category === 'Star';
        const isStellarBarycenter = n.body.category === 'Barycenter' && nodeContainsStar(n);
        const nodeExtent = parentExtent + n.aDisplay * (1 + n.e) + n.visualRadius;
        if (nodeExtent > maxSystemExtent) maxSystemExtent = nodeExtent;

        // Never let a companion-star barycenter (e.g. BC orbiting Star A at 180 units) inflate Star A's local sub-system extent!
        const activeHostStarId = isStar ? n.body.bodyId : (isStellarBarycenter ? null : hostStarId);
        const localExtent = isStar
          ? Math.max(12, n.visualRadius * 3.5)
          : (!isStellarBarycenter && hostStarId !== null)
            ? extentFromHostStar + n.aDisplay * (1 + n.e) + n.visualRadius
            : 0;
        if (activeHostStarId !== null) {
          const prev = starExtentMap.get(activeHostStarId) ?? 12;
          if (localExtent > prev) starExtentMap.set(activeHostStarId, localExtent);
        }
        if (!isStar && !isStellarBarycenter) {
          accumulatePlaneNormal(n, hostStarId);
        } else {
          accumulatePlaneNormal(n, null);
        }
        // Exact Cobra Engine -> Right-Handed Three.js Z-mirror Keplerian frame (verified to 0.0005 ls median error!):
        // Ry(-AscendingNode) -> Rx(-Inclination) -> Ry(-Periapsis) with prograde CCW orbit (+X -> -Z)
        const ascGroup = new THREE.Group();
        ascGroup.rotation.y = -n.ascRad;
        parentObj.add(ascGroup);

        const incGroup = new THREE.Group();
        incGroup.rotation.x = -n.incRad;
        ascGroup.add(incGroup);

        const periGroup = new THREE.Group();
        periGroup.rotation.y = -n.periRad;
        incGroup.add(periGroup);

        // Compute telemetry provenance & structural desync level for 3D hologram glitch rendering
        const isGenesisSynth = n.body.scanType === 'Genesis_Projected' || n.body.bodyId <= -1000;
        const isGenesisRocheMoon = n.body.bodyId <= -2000;
        const bodyProv = getBodyProvenance(n.body, dataSource);
        const missingParent = n.body.category === 'Planet' && (n.body.parentBodyId === null || n.body.parentBodyId === undefined);
        const missingPhys = (n.body.category === 'Planet' || n.body.category === 'Star') && n.body.radius === null && n.body.mass === null;
        const hasExactSpansh =
          bodyProv === 'spansh' &&
          !missingParent &&
          !missingPhys &&
          (n.body.category === 'Star' || (n.body.meanAnomaly !== null && n.body.meanAnomaly !== undefined));
        const glitchLevel: 0 | 1 | 2 =
          isGenesisSynth
            ? 1
            : bodyProv === 'local' || hasExactSpansh
              ? 0
              : (missingParent || missingPhys || hasSplitTelemetry || bodyProv === 'synthesized')
                ? 2
                : 1;
        const holoColor =
          isGenesisSynth
            ? isGenesisRocheMoon
              ? 0xe879f9
              : 0x34d399
            : bodyProv === 'eddn' || bodyProv === 'spansh'
              ? 0x22d3ee
              : bodyProv === 'synthesized'
                ? 0xa78bfa
                : 0xf59e0b;

        // True elliptical orbit path with parent at focus!
        let orbitMat: THREE.LineBasicMaterial | THREE.LineDashedMaterial | undefined;
        let baseOrbitOpacity = 0.22;
        if (n.aDisplay > 0.4) {
          const pts: THREE.Vector3[] = [];
          const segs = 128;
          for (let i = 0; i <= segs; i++) {
            const E = (i / segs) * Math.PI * 2;
            pts.push(positionOnKeplerOrbit(n.aDisplay, n.e, E, new THREE.Vector3()));
          }
          const isTerra = !!n.body.terraformState;
          const oGeo = new THREE.BufferGeometry().setFromPoints(pts);
          baseOrbitOpacity = isGenesisSynth ? 0.72 : isTerra ? 0.65 : glitchLevel === 2 ? 0.42 : glitchLevel === 1 ? 0.34 : 0.22;
          if (glitchLevel >= 1) {
            const dashScale = Math.max(0.8, n.aDisplay * 0.045);
            const dMat = new THREE.LineDashedMaterial({
              color: isTerra ? 0x38bdf8 : holoColor,
              dashSize: dashScale,
              gapSize: dashScale * (glitchLevel === 2 ? 0.78 : 0.55),
              transparent: true,
              opacity: baseOrbitOpacity
            });
            const oLine = new THREE.Line(oGeo, dMat);
            oLine.userData.orbitBodyId = n.body.bodyId;
            oLine.computeLineDistances();
            periGroup.add(oLine);
            orbitMat = dMat;
          } else {
            const bMat = new THREE.LineBasicMaterial({
              color: isTerra ? 0x38bdf8 : n.body.category === 'Barycenter' ? accentHex : 0xffffff,
              transparent: true,
              opacity: baseOrbitOpacity
            });
            const oLine = new THREE.Line(oGeo, bMat);
            oLine.userData.orbitBodyId = n.body.bodyId;
            periGroup.add(oLine);
            orbitMat = bMat;
          }
        }

        const pivot = new THREE.Group();
        periGroup.add(pivot);

        // Axial tilt frame (Cobra Engine tilts around X in the body's orbital frame; moons & rings share this equatorial plane!)
        const tiltGroup = new THREE.Group();
        tiltGroup.rotation.x = -n.axialTiltRad;
        pivot.add(tiltGroup);

        let spinMesh: THREE.Object3D;
        if (n.body.category === 'Barycenter') {
          const g = new THREE.Group();
          const bRing = new THREE.Mesh(
            new THREE.RingGeometry(n.visualRadius * 0.82, n.visualRadius * 1.18, 24),
            new THREE.MeshBasicMaterial({ color: accentHex, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
          );
          bRing.rotation.x = Math.PI / 2;
          bRing.userData.hideInPlate = true;
          g.add(bRing);
          spinMesh = g;
        } else if (n.body.category === 'Star') {
          const stSubNorm = (n.body.subType ?? '').trim().toUpperCase();
          const col =
            (stSubNorm === 'AEBE' || stSubNorm === 'TTS') && n.body.surfaceTemperature && n.body.surfaceTemperature > 800
              ? (() => {
                  const [r, g, b] = blackbodyKelvinToRgb(n.body.surfaceTemperature);
                  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
                })()
              : getStarColor(n.body.subType);
          const exoticKind = classifyExoticStar(n.body.subType);
          const isBh = exoticKind === 'black_hole' || exoticKind === 'supermassive_bh';
          const isSupermassive = exoticKind === 'supermassive_bh';
          const isNeutron = exoticKind === 'neutron';
          const isWhiteDwarf = exoticKind === 'white_dwarf';
          const starOblate = !isBh ? computeHydrostaticOblateness(n.body) : 0;
          const starLumSolar = !isBh ? computeStarLuminositySolar(n.body) : 0;
          const starLumNorm = !isBh
            ? Math.max(0, Math.min(1, (Math.log10(Math.max(1e-4, starLumSolar)) + 3.5) / 8.0))
            : 0;
          const isGiantStarMesh =
            (n.body.luminosity ?? '').includes('I') ||
            (n.body.radius ?? 0) > 5.5e9 ||
            (n.body.subType ?? '').toUpperCase().startsWith('C');
          const starSeedVal = ((Math.abs(systemAddress) % 9973) * 0.013 + (n.body.bodyId + 1) * 1.713) % 97.0;
          let starMat: THREE.Material;
          if (isBh) {
            starMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
          } else {
            const starRadiusSolar = n.body.radius && n.body.radius > 0 ? n.body.radius / 6.957e8 : 1.0;
            const limbMat = createStellarLimbMaterial(
              null,
              col,
              n.body.subType,
              starOblate,
              starLumNorm,
              n.body.surfaceTemperature ?? 5500,
              isGiantStarMesh,
              starSeedVal,
              starRadiusSolar,
              orreryNoise3DTex
            );
            stellarLimbMats.push(limbMat);
            starMat = limbMat;
          }
          const starSegW = graphicsPrefs.geometryDetail === 'ultra' ? 72 : 52;
          const starSegH = graphicsPrefs.geometryDetail === 'ultra' ? 52 : 36;
          const sphere = new THREE.Mesh(
            new THREE.SphereGeometry(isBh ? n.visualRadius * 0.94 : n.visualRadius, starSegW, starSegH),
            starMat
          );
          const rochePair = !isBh ? closeBinaryCompanionMap.get(n.body.bodyId) : undefined;
          let starRootObj: THREE.Object3D = sphere;
          if (rochePair) {
            const rocheGroup = new THREE.Group();
            sphere.scale.set(1 + rochePair.stretch, 1 - starOblate, 1 - rochePair.stretch * 0.32);
            rocheGroup.add(sphere);
            starRootObj = rocheGroup;
            rocheBinaryRigs.push({
              bodyId: n.body.bodyId,
              companionId: rochePair.companionId,
              pivot,
              tiltGroup,
              rocheGroup
            });
          } else if (starOblate > 0) {
            sphere.scale.set(1, 1 - starOblate, 1);
          }
          bodyPivotLookup.set(n.body.bodyId, { pivot, visualRadius: n.visualRadius, hasAtmo: false });
          if (isBh) {
            // Mass- & spin-driven Kerr Black Hole Real-Time Screen-Space Gravitational Lensing:
            // In TRUE 1:1 scale, real General Relativity gives an Einstein-ring distortion bubble ~18× larger
            // than the ultra-compact central Event Horizon shadow (1.4–2.1 ls distortion bubble around a tiny
            // dark singularity, expanding smoothly if you dive right up close to the Event Horizon!).
            const kerr = computeKerrBlackHoleParams(n.body);
            const lsUnit1to1 = LS_METERS / TRUE_1TO1_METERS_PER_UNIT;
            const bhMassSol = Math.max(1.5, n.body.mass ?? 4.0);
            const lensOuterMult = isOneToOneMode ? (isSupermassive ? 6.0 : 18.0) : 3.85;
            const einsteinR = isOneToOneMode ? (isSupermassive ? 2.1 : 5.4) : 1.32;
            const lensRadius = isOneToOneMode
              ? (isSupermassive
                  ? Math.max(n.visualRadius * 6.0, 3.8 * lsUnit1to1)
                  : Math.max(n.visualRadius * 18.0, (1.25 + Math.min(0.85, Math.log10(bhMassSol) * 0.38)) * lsUnit1to1))
              : n.visualRadius * 3.85;
            const shadowRadius = lensRadius / lensOuterMult;
            const lensMat = createBlackHoleLensMaterial(isSupermassive, kerr.einsteinScale, kerr.kerrSpin, lensOuterMult, einsteinR);
            // Use a 2-triangle camera-facing billboard attached to scene (NOT a 48×36 3D sphere!)
            // Eliminates near-plane sphere triangle clipping, FrontSide/BackSide flipping, and close-zoom tearing!
            const lensMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lensMat);
            lensMesh.frustumCulled = false;
            lensMesh.renderOrder = 25;
            scene.add(lensMesh);
            bhLensRadiusMap.set(n.body.bodyId, lensRadius);
            blackHoleRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              coreMesh: sphere,
              lensMesh,
              lensMat,
              visualRadius: n.visualRadius,
              shadowRadius,
              lensRadius,
              isSupermassive
            });

            // Subtle accretion/ambient twilight glow around black holes (cool slate-blue for stellar, warm gold for Sag A*)
            const bhGlowHex = isSupermassive ? 0xf59e0b : 0x60a5fa;
            const bhIntensity = isSupermassive ? 1.15 : 0.48;
            const bhLight = new THREE.PointLight(bhGlowHex, showDayNightRef.current ? bhIntensity : 0.22, 65, 0.72);
            pivot.add(bhLight);
            starLights.push({ light: bhLight, realIntensity: bhIntensity, isLuminousStar: false });
          } else {
            // Dedicated Layer 2a: Volumetric Inner Chromosphere Shell (soft radial view-dot falloff, zero hard rim!)
            const stSubUp = (n.body.subType ?? '').trim().toUpperCase();
            const isSubstellarTts = stSubUp === 'TTS' && (n.body.surfaceTemperature ?? 4000) < 2150;
            const isExoticLum = isNeutron || isWhiteDwarf;
            const remnantJet = isExoticLum
              ? resolveCompactRemnantJetProfile(n.body, isNeutron, n.rotPeriodSec)
              : null;
            const chromoHex = remnantJet ? remnantJet.chromoHex : isSubstellarTts ? '#9e3272' : col;
            const coronaScale = isNeutron ? 1.32 : isWhiteDwarf ? 1.28 : (1.16 + starLumNorm * 0.26);
            const corona = new THREE.Mesh(
              new THREE.SphereGeometry(n.visualRadius * coronaScale, 32, 24),
              createStellarChromosphereMaterial(chromoHex, starLumNorm, isExoticLum)
            );
            sphere.add(corona);

            // Dedicated Layer 2b: Luminosity-Driven Radial Corona / Optical Bloom Halo Billboard (log10 L_sun scaled!)
            const baseHaloSize = n.visualRadius * 2 * (isNeutron ? 4.2 : isWhiteDwarf ? 3.8 : (2.7 + starLumNorm * 3.1));
            const haloSize = isOneToOneMode && isNeutron
              ? Math.max(baseHaloSize, 0.95)
              : isOneToOneMode && isWhiteDwarf
                ? Math.max(baseHaloSize, 0.48)
                : baseHaloSize;
            const haloMat = createStellarCoronaHaloMaterial(chromoHex, starLumNorm, isExoticLum);
            const haloMesh = new THREE.Mesh(new THREE.PlaneGeometry(haloSize, haloSize), haloMat);
            haloMesh.renderOrder = 6;
            pivot.add(haloMesh);
            starHaloRigs.push({ haloMesh, haloMat });

            // Living Erupting Solar Flares & Coronal Mass Ejections (convective magnetic dynamo stars ONLY!
            // Radiative O/B/A stars lack deep solar convection zones and smooth spherical stellar winds have no loops.)
            const isBrownDwarf = stSubUp === 'L' || stSubUp === 'T' || stSubUp === 'Y' || isSubstellarTts;
            const isRadiativeHot = stSubUp === 'O' || stSubUp === 'B' || stSubUp.startsWith('B_') || stSubUp === 'A' || stSubUp.startsWith('A_');
            const canFlare = !isNeutron && !isWhiteDwarf && !isBrownDwarf && !isRadiativeHot;
            if (canFlare) {
              const gyroAct = computeStarGyroActivity(n.body);
              const isBlueWind =
                stSubUp === 'O' ||
                stSubUp === 'B' ||
                stSubUp.startsWith('B_') ||
                stSubUp.startsWith('W') ||
                (stSubUp === 'AEBE' && (n.body.surfaceTemperature ?? 8800) >= 9500);
              const isHyperActive = stSubUp === 'TTS' || stSubUp.startsWith('W') || stSubUp.startsWith('M') || stSubUp === 'AEBE';
              const isGiantStar = (n.body.luminosity ?? '').includes('I') || (n.body.radius ?? 0) > 6e9 || stSubUp.startsWith('C');
              const baseSlots = isHyperActive ? 5 : isBlueWind || isGiantStar ? 4 : 3;
              const slotCount = Math.max(2, Math.min(6, Math.round(baseSlots * Math.min(1.35, 0.75 + gyroAct * 0.35))));

              const flareCol = isBlueWind
                ? new THREE.Color(col).lerp(new THREE.Color(0x60a5fa), 0.55).getHex()
                : new THREE.Color(col).lerp(new THREE.Color(0xff6b22), 0.52).getHex();
              const hotCol = isBlueWind ? 0xe0f2fe : 0xfff7ed;

              const slots: (typeof starProminenceRigs)[number]['slots'] = [];
              for (let li = 0; li < slotCount; li++) {
                const seedBase = (n.body.bodyId + 1) * 43.17 + li * 19.31;
                const seedA = Math.abs(Math.sin(seedBase));
                const seedB = Math.abs(Math.cos(seedBase * 0.73 + 5.1));
                const archScale = (isGiantStar ? 1.25 : 0.92) * (0.78 + Math.min(0.55, gyroAct * 0.30));
                const archR = n.visualRadius * (0.16 + (seedA % 0.16)) * archScale;
                const tubeR = n.visualRadius * (isGiantStar ? 0.030 : 0.024);

                const slotGroup = new THREE.Group();
                const archMat = createSolarProminenceMaterial(flareCol, hotCol, seedA);
                const loopMesh = new THREE.Mesh(
                  new THREE.TorusGeometry(archR, tubeR, 10, 28, Math.PI),
                  archMat
                );
                slotGroup.add(loopMesh);

                // Paired radial CME plasma streamer erupting off the flare apex
                const plumeLen = archR * (isBlueWind ? 2.8 : 2.1);
                const plumeGeo = new THREE.CylinderGeometry(archR * 0.42, archR * 0.14, plumeLen, 16, 8, true);
                plumeGeo.translate(0, archR * 0.65 + plumeLen * 0.5, 0);
                const plumeMat = createSolarFlarePlumeMaterial(flareCol, hotCol, seedB);
                const plumeMesh = new THREE.Mesh(plumeGeo, plumeMat);
                slotGroup.add(plumeMesh);

                const lat = (seedA - 0.5) * 1.35;
                const lon = seedB * Math.PI * 2;
                const surfNormal = new THREE.Vector3(
                  Math.cos(lat) * Math.cos(lon),
                  Math.sin(lat),
                  Math.cos(lat) * Math.sin(lon)
                ).normalize();
                slotGroup.position.copy(surfNormal).multiplyScalar(n.visualRadius * 0.96);
                slotGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), surfNormal);
                slotGroup.rotateY(seedA * Math.PI * 2);
                sphere.add(slotGroup);

                const basePeriod = isHyperActive ? 7.5 : isBlueWind ? 8.5 : isGiantStar ? 14.0 : 11.5;
                slots.push({
                  group: slotGroup,
                  archMat,
                  plumeMat,
                  periodSec: basePeriod + (seedB * 5.0),
                  phaseOffset: li / slotCount,
                  lastCycleIdx: 0,
                  seedBase
                });
              }
              starProminenceRigs.push({ pivot, visualRadius: n.visualRadius, slots });
            }

            // Neutron Star & White Dwarf Twin Relativistic Synchrotron Jet Cones + Anamorphic Core Flare
            // Scientifically driven by spin-down power (Omega^4), spectral chemistry (DA/DB/DC/DO/DQ/DZ), & T_eff!
            if (remnantJet) {
              const jetPrecessGroup = new THREE.Group();
              const jetAxisGroup = new THREE.Group();
              // Deterministic magnetic obliquity (spin-axis offset -> sweeping helical pulsar cones!)
              const seedFrac = Math.abs(Math.sin((n.body.bodyId + 1) * 12.9898 + 78.233)) % 1;
              const magObliquity = isNeutron
                ? 0.22 + seedFrac * 0.24   // 13°–26° dramatic neutron sweep
                : 0.12 + seedFrac * 0.16;  // 7°–16° calmer white dwarf precession
              jetAxisGroup.rotation.z = magObliquity;
              jetPrecessGroup.add(jetAxisGroup);
              tiltGroup.add(jetPrecessGroup);

              // In TRUE 1:1 scale (1 unit = 100,000 km, 1 ls = 3.0 units), real Neutron Star synchrotron cones
              // span ~2.5–4.5 ls (7.5–13.5 units) per pole and White Dwarf cones span ~0.8–1.4 ls (2.4–4.2 units),
              // towering enormously over the tiny 12 km / 9,000 km degenerate core — just like in-game!
              const jetScaleUnit = isOneToOneMode
                ? (isNeutron ? 0.30 : Math.max(n.visualRadius, 0.16))
                : n.visualRadius;
              const jetLen = jetScaleUnit * remnantJet.jetLenMult;
              const rootR = isOneToOneMode && isNeutron
                ? Math.max(n.visualRadius * 0.45, 0.018)
                : n.visualRadius * remnantJet.rootRMult;
              const tipR = jetScaleUnit * remnantJet.tipRMult;
              const innerTipR = jetScaleUnit * remnantJet.innerTipRMult;
              const rootOffset = n.visualRadius * 0.78;

              const outerJetGeo = new THREE.CylinderGeometry(tipR, rootR, jetLen, 40, 44, true);
              outerJetGeo.translate(0, rootOffset + jetLen * 0.5, 0);
              const innerJetGeo = new THREE.CylinderGeometry(innerTipR, rootR * 0.55, jetLen * 0.88, 28, 36, true);
              innerJetGeo.translate(0, rootOffset + jetLen * 0.44, 0);

              const jetMats: THREE.ShaderMaterial[] = [];
              const buildPoleJet = (polarity: 1 | -1) => {
                const poleGroup = new THREE.Group();
                if (polarity === -1) poleGroup.rotation.x = Math.PI;

                const outerMat = createRelativisticJetMaterial({
                  coreColor: remnantJet.innerColor,
                  outerColor: remnantJet.outerColor,
                  flowSpeed: remnantJet.flowSpeed,
                  twist: remnantJet.twist,
                  wobbleAmp: jetScaleUnit * remnantJet.wobbleMult,
                  kinkFreq: remnantJet.kinkFreq,
                  opacity: remnantJet.outerOpacity,
                  polarity,
                  edgeSoftness: 1.35,
                  isInnerCore: false
                });
                const innerMat = createRelativisticJetMaterial({
                  coreColor: remnantJet.coreColor,
                  outerColor: remnantJet.innerColor,
                  flowSpeed: remnantJet.flowSpeed * 1.12,
                  twist: remnantJet.twist * 1.25,
                  wobbleAmp: jetScaleUnit * remnantJet.wobbleMult * 0.88,
                  kinkFreq: remnantJet.kinkFreq * 1.04,
                  opacity: remnantJet.innerOpacity,
                  polarity,
                  edgeSoftness: 1.1,
                  isInnerCore: true
                });
                jetMats.push(outerMat, innerMat);

                const outerMesh = new THREE.Mesh(outerJetGeo, outerMat);
                const innerMesh = new THREE.Mesh(innerJetGeo, innerMat);
                outerMesh.renderOrder = 12;
                innerMesh.renderOrder = 13;
                poleGroup.add(outerMesh, innerMesh);
                jetAxisGroup.add(poleGroup);
              };

              buildPoleJet(1);
              buildPoleJet(-1);

              // Millisecond Pulsar Rotational Motion-Blur Hourglass Envelope (P < 80 ms -> full brilliance at <= 2.5 ms):
              // When a neutron star spins hundreds of times per second (multiple full 360° revolutions per 1/60s frame),
              // eye/camera exposure integrates the sweeping beams into blazing twin electric-indigo & white hourglass cones!
              if (isNeutron && remnantJet.millisecondBlur > 0.05) {
                const msB = remnantJet.millisecondBlur;
                const blurOuterTipR = Math.max(tipR * 1.35, jetLen * Math.sin(magObliquity) * 0.82 + tipR * 0.45);
                const blurInnerTipR = blurOuterTipR * 0.46;
                const blurOuterGeo = new THREE.CylinderGeometry(blurOuterTipR, rootR * 1.15, jetLen * 1.02, 48, 36, true);
                blurOuterGeo.translate(0, rootOffset + jetLen * 0.51, 0);
                const blurInnerGeo = new THREE.CylinderGeometry(blurInnerTipR, rootR * 0.65, jetLen * 0.94, 36, 28, true);
                blurInnerGeo.translate(0, rootOffset + jetLen * 0.47, 0);

                for (const polarity of [1, -1] as const) {
                  const bPole = new THREE.Group();
                  if (polarity === -1) bPole.rotation.x = Math.PI;

                  const blurOuterMat = createRelativisticJetMaterial({
                    coreColor: remnantJet.innerColor,
                    outerColor: remnantJet.outerColor,
                    flowSpeed: remnantJet.flowSpeed * 1.35,
                    twist: remnantJet.twist * 0.75,
                    wobbleAmp: jetScaleUnit * 0.08, // Spin-averaged hourglass stays crisp on axis with subtle shimmer!
                    kinkFreq: remnantJet.kinkFreq * 1.25,
                    opacity: msB * 0.82,
                    polarity,
                    edgeSoftness: 1.55,
                    isInnerCore: false
                  });
                  const blurInnerMat = createRelativisticJetMaterial({
                    coreColor: 0xffffff,
                    outerColor: remnantJet.innerColor,
                    flowSpeed: remnantJet.flowSpeed * 1.55,
                    twist: remnantJet.twist * 1.05,
                    wobbleAmp: jetScaleUnit * 0.04,
                    kinkFreq: remnantJet.kinkFreq * 1.35,
                    opacity: msB * 0.94,
                    polarity,
                    edgeSoftness: 1.15,
                    isInnerCore: true
                  });
                  jetMats.push(blurOuterMat, blurInnerMat);

                  const bOuterMesh = new THREE.Mesh(blurOuterGeo, blurOuterMat);
                  const bInnerMesh = new THREE.Mesh(blurInnerGeo, blurInnerMat);
                  bOuterMesh.renderOrder = 11;
                  bInnerMesh.renderOrder = 12;
                  bPole.add(bOuterMesh, bInnerMesh);
                  tiltGroup.add(bPole);
                }
              }

              // Relativistic Precession Motion-Blur Wake / Full-Revolution Swept Funnel:
              // On fast Millisecond Pulsars the wake wraps nearly 360° so the motion blur runs straight
              // into itself as a continuous swirling plasma funnel with a blazing leading spear!
              const spinFrac = isNeutron
                ? Math.max(0, Math.min(1, (remnantJet.precessSpeed - 1.3) / 2.6))
                : Math.max(0, Math.min(1, (remnantJet.precessSpeed - 0.35) / 0.6));
              const wakeCount = isNeutron ? 10 : 6;
              // Fast millisecond pulsars wrap ~335° (running right into the back of the leading beam!);
              // slower neutrons wrap ~185°; White Dwarfs sweep a silky ~85°–135° fan.
              const totalWakeArcRad = isNeutron
                ? (3.25 + spinFrac * 2.65)
                : (1.45 + spinFrac * 0.90);
              const wakeStepRad = totalWakeArcRad / wakeCount;

              for (let wi = 0; wi < wakeCount; wi++) {
                const frac = (wi + 1) / wakeCount; // 0.1 .. 1.0 along the full swept arc
                const wakePivot = new THREE.Group();
                wakePivot.rotation.y = -wakeStepRad * (wi + 1);
                const wakeAxis = new THREE.Group();
                wakeAxis.rotation.z = magObliquity;
                wakePivot.add(wakeAxis);
                jetPrecessGroup.add(wakePivot);

                // Smooth exponential motion-blur decay + widening diffuse plasma spread as trail ages
                const wScale = 1.08 + frac * (isNeutron ? 0.48 : 0.42);
                const wOp = remnantJet.outerOpacity * (isNeutron
                  ? (0.44 + remnantJet.millisecondBlur * 0.24) * Math.pow(1 - frac * (0.84 - remnantJet.millisecondBlur * 0.16), 1.35)
                  : 0.34 * Math.pow(1 - frac * 0.88, 1.55));
                const wTimeLag = frac * (isNeutron ? 0.55 : 0.65);

                for (const polarity of [1, -1] as const) {
                  const wPole = new THREE.Group();
                  if (polarity === -1) wPole.rotation.x = Math.PI;
                  const wMat = createRelativisticJetMaterial({
                    coreColor: wi < 2 ? remnantJet.innerColor : remnantJet.outerColor,
                    outerColor: remnantJet.outerColor,
                    flowSpeed: remnantJet.flowSpeed,
                    twist: remnantJet.twist * (0.95 - frac * 0.25),
                    wobbleAmp: jetScaleUnit * remnantJet.wobbleMult * (1.0 + frac * 0.35),
                    kinkFreq: remnantJet.kinkFreq,
                    opacity: wOp,
                    polarity,
                    edgeSoftness: 1.75 + frac * 0.85,
                    isInnerCore: false
                  });
                  wMat.userData.timeLag = wTimeLag;
                  jetMats.push(wMat);
                  const wMesh = new THREE.Mesh(outerJetGeo, wMat);
                  wMesh.scale.set(wScale, 1.0 - frac * 0.08, wScale);
                  wMesh.renderOrder = 11 - Math.min(6, wi);
                  wPole.add(wMesh);
                  wakeAxis.add(wPole);
                }
              }

              // Signature White Dwarf / Neutron Star full-width horizontal anamorphic lens flare & blazing pinpoint bloom
              const flareW = jetScaleUnit * remnantJet.flareWidthMult;
              const flareH = jetScaleUnit * (isWhiteDwarf ? 6.2 : 8.8);
              const flareMat = createAnamorphicFlareMaterial(
                0xffffff,
                remnantJet.flareStreakColor,
                isWhiteDwarf
              );
              const flareMesh = new THREE.Mesh(new THREE.PlaneGeometry(flareW, flareH), flareMat);
              flareMesh.renderOrder = 14;
              pivot.add(flareMesh);

              pulsarJetRigs.push({
                precessGroup: jetPrecessGroup,
                precessSpeed: remnantJet.precessSpeed,
                jetMats,
                flareMesh,
                flareMat
              });
            }

            // Per-star spectral PointLight driven by real Stefan-Boltzmann luminosity (moves with the star!)
            const lumSolar = computeStarLuminositySolar(n.body);
            const logLum = Math.log10(Math.max(1e-4, lumSolar));
            const fullIntensity = Math.max(2.1, Math.min(4.8, 3.25 + logLum * 0.36));
            const realIntensity = Math.max(2.0, Math.min(4.8, fullIntensity * multiStarAttenuation));
            // Human-eye / optical white-balance chromatic adaptation (64% toward D65 neutral white for primary sun;
            // richer 34% spectral adaptation reserved for secondary binary/trinary companion suns!)
            const lightColor = new THREE.Color(col).lerp(new THREE.Color(0xffffff), 0.64);
            const companionLightColor = new THREE.Color(col).lerp(new THREE.Color(0xffffff), 0.34);
            const starLight = new THREE.PointLight(
              lightColor,
              showDayNightRef.current ? realIntensity : realIntensity * 0.32,
              0,
              isOneToOneMode ? 0.0 : 0.12
            );
            pivot.add(starLight);
            const lightEntry = { light: starLight, realIntensity, isLuminousStar: true };
            starLights.push(lightEntry);
            luminousStarPivots.push({
              bodyId: n.body.bodyId,
              pivot,
              light: starLight,
              color: lightColor.clone(),
              companionColor: companionLightColor,
              visualRadius: n.visualRadius,
              lumSolar: Math.max(0.001, lumSolar),
              fullIntensity,
              lightEntry
            });
          }

          const starMapAu = createStarAuMapper(n, scaleMode);

          // Dual-band Stellar Forge Goldilocks Zone via Stefan-Boltzmann Luminosity:
          // - Outer Broad Terraformable Zone (0.72 – 1.67 √L AU · ~260–320 K eq.)
          // - Inner Conservative Earth-Like Core (0.95 – 1.37 √L AU)
          const hz = showHabitableZone ? computeStarGoldilocks(n.body) : null;
          if (hz) {
            const optInR = starMapAu(hz.optInAu);
            const coreInR = Math.max(optInR + 0.4, starMapAu(hz.coreInAu));
            const coreOutR = Math.max(coreInR + 0.8, starMapAu(hz.coreOutAu));
            const optOutR = Math.max(coreOutR + 0.4, starMapAu(hz.optOutAu));
            if (parentExtent + optOutR > maxSystemExtent) maxSystemExtent = parentExtent + optOutR;
            const prevStarExt = starExtentMap.get(n.body.bodyId) ?? 12;
            if (optOutR > prevStarExt) starExtentMap.set(n.body.bodyId, optOutR);

            const addBand = (rIn: number, rOut: number, color: number, opacity: number) => {
              if (rOut <= rIn + 0.05) return;
              const mesh = new THREE.Mesh(
                new THREE.RingGeometry(rIn, rOut, 96),
                new THREE.MeshBasicMaterial({
                  color,
                  side: THREE.DoubleSide,
                  transparent: true,
                  opacity,
                  depthWrite: false
                })
              );
              mesh.rotation.x = Math.PI / 2;
              mesh.userData.hideInPlate = true;
              mesh.userData.isGoldilocksBand = true;
              pivot.add(mesh);
            };

            const addCircleBorder = (r: number, color: number, opacity: number) => {
              const pts: THREE.Vector3[] = [];
              const segs = 96;
              for (let i = 0; i < segs; i++) {
                const ang = (i / segs) * Math.PI * 2;
                pts.push(new THREE.Vector3(Math.cos(ang) * r, 0.015, Math.sin(ang) * r));
              }
              const geo = new THREE.BufferGeometry().setFromPoints(pts);
              const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
              const borderLoop = new THREE.LineLoop(geo, mat);
              borderLoop.userData.hideInPlate = true;
              borderLoop.userData.isGoldilocksBand = true;
              pivot.add(borderLoop);
            };

            // Non-overlapping concentric bands (zero z-fighting)
            addBand(optInR, coreInR, 0x14b8a6, 0.13);   // Inner Terraformable margin
            addBand(coreInR, coreOutR, 0x34d399, 0.22); // Conservative Earth-Like Core
            addBand(coreOutR, optOutR, 0x14b8a6, 0.13); // Outer Terraformable margin

            // Crisp zone boundary hairlines
            addCircleBorder(optInR, 0x2dd4bf, 0.42);
            addCircleBorder(coreInR, 0x34d399, 0.62);
            addCircleBorder(coreOutR, 0x34d399, 0.62);
            addCircleBorder(optOutR, 0x2dd4bf, 0.42);
          }

          // Orbiting 3D Stellar Asteroid Belts & Ringed-Star Discs at true scaled orbital radii
          if (n.body.rings.length > 0) {
            n.body.rings.forEach((ring, beltIdx) => {
              const isBelt = /\bbelt\b/i.test(ring.name);
              if (isBelt && !showAsteroidBelts) return;

              const style = getBeltStyle(ring.ringClass);
              const inAu = ring.innerRad > 0 ? ring.innerRad / AU_METERS : 0;
              const outAu = ring.outerRad > 0 ? ring.outerRad / AU_METERS : 0;

              let rIn: number;
              let rOut: number;
              if (isOneToOneMode && ring.outerRad > 0) {
                rIn = Math.max(n.visualRadius * 1.05, (ring.innerRad > 0 ? ring.innerRad : ring.outerRad * 0.72) / TRUE_1TO1_METERS_PER_UNIT);
                rOut = Math.max(rIn + Math.max(0.02, n.visualRadius * 0.15), ring.outerRad / TRUE_1TO1_METERS_PER_UNIT);
              } else if (outAu > 0) {
                rIn = Math.max(n.visualRadius + 1.45, starMapAu(inAu > 0 ? inAu : outAu * 0.72));
                rOut = Math.max(rIn + 1.35, starMapAu(outAu));
              } else {
                rIn = n.visualRadius + 2.0 + beltIdx * 2.4;
                rOut = rIn + 1.6;
              }

              if (!isBelt) {
                // True planetary-style ring around a star (e.g., Ringed White Dwarf, Neutron Star, Brown Dwarf, or T-Tauri)
                const srGeo = new THREE.RingGeometry(rIn, rOut, 128);
                const sPos = srGeo.attributes.position;
                const sUv = srGeo.attributes.uv;
                for (let vi = 0; vi < sPos.count; vi++) {
                  const dist = Math.hypot(sPos.getX(vi), sPos.getY(vi));
                  const u = Math.max(0, Math.min(1, (dist - rIn) / Math.max(0.001, rOut - rIn)));
                  sUv.setXY(vi, u, 0.5);
                }
                sUv.needsUpdate = true;
                const srTex = getProceduralRingTexture(systemAddress, n.body.bodyId, beltIdx, ring.ringClass);
                const ringDisc = new THREE.Mesh(
                  srGeo,
                  new THREE.MeshBasicMaterial({
                    map: srTex,
                    color: 0xffffff,
                    side: THREE.DoubleSide,
                    transparent: true,
                    opacity: 0.78,
                    depthWrite: false
                  })
                );
                ringDisc.rotation.x = Math.PI / 2;
                ringDisc.position.y = beltIdx * 0.004;
                tiltGroup.add(ringDisc);
                return;
              }

              const beltGroup = new THREE.Group();
              // Hide sparse stellar asteroid belts during close-up single-body portrait plates (visible in live 3D & system overviews)
              beltGroup.userData.hideInPortraitPlate = true;
              pivot.add(beltGroup);

              // Faint rocky/icy orbital dust track
              const dustTrack = new THREE.Mesh(
                new THREE.RingGeometry(rIn, rOut, 96),
                new THREE.MeshBasicMaterial({
                  color: style.dustHex,
                  side: THREE.DoubleSide,
                  transparent: true,
                  opacity: isOneToOneMode ? 0.05 : 0.075,
                  depthWrite: false
                })
              );
              dustTrack.rotation.x = Math.PI / 2;
              dustTrack.position.y = 0.025 + beltIdx * 0.008;
              beltGroup.add(dustTrack);

              const rand = mulberry32((n.body.bodyId + 17) * 7919 + (beltIdx + 1) * 104729);
              const rockCount = Math.min(260, Math.max(90, Math.round((rIn + rOut) * 3.8)));
              const beltWidth = Math.max(0.005, rOut - rIn);
              // Scale asteroid pebbles & vertical thickness cleanly so stars & remnants never get photobombed by oversized rocks!
              const maxRockSize = isOneToOneMode
                ? Math.min(0.26, Math.max(0.0025, Math.min(beltWidth * 0.035, n.visualRadius * 0.11)))
                : 0.115;
              const minRockSize = maxRockSize * 0.28;
              const ySpread = isOneToOneMode
                ? Math.min(0.85, Math.max(maxRockSize * 1.5, beltWidth * 0.06))
                : Math.min(0.55, Math.max(0.16, beltWidth * 0.16));
              const dustGrainSize = isOneToOneMode
                ? Math.min(0.26, Math.max(0.004, maxRockSize * 1.45))
                : 0.14;

              // 3D craggy textured asteroid boulders (InstancedMesh with cratered albedo + Sobel normal map!)
              const rcBeltLow = (ring.ringClass ?? '').toLowerCase();
              const astKind: 'metallic' | 'rocky' | 'icy' = rcBeltLow.includes('icy')
                ? 'icy'
                : (rcBeltLow.includes('metal') ? 'metallic' : 'rocky');
              const astTex = getProceduralAsteroidTextures(astKind);
              const rockMat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                map: astTex.map,
                normalMap: astTex.normalMap,
                normalScale: new THREE.Vector2(1.15, 1.15),
                roughness: astKind === 'icy' ? 0.58 : astKind === 'metallic' ? 0.62 : 0.88,
                metalness: style.metalness,
                emissive: new THREE.Color(style.dustHex),
                emissiveIntensity: 0.16
              });
              const rockInst = new THREE.InstancedMesh(asteroidGeo, rockMat, rockCount);
              for (let i = 0; i < rockCount; i++) {
                const ang = rand() * Math.PI * 2;
                const rad = rIn + rand() * (rOut - rIn);
                const y = (rand() - 0.5) * 2 * ySpread;
                const baseScale = minRockSize + Math.pow(rand(), 2.2) * (maxRockSize - minRockSize);
                dummyObj.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
                dummyObj.rotation.set(rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2);
                dummyObj.scale.set(
                  baseScale * (0.7 + rand() * 0.7),
                  baseScale * (0.55 + rand() * 0.6),
                  baseScale * (0.7 + rand() * 0.7)
                );
                dummyObj.updateMatrix();
                rockInst.setMatrixAt(i, dummyObj.matrix);
                tmpCol.set(style.palette[Math.floor(rand() * style.palette.length)]);
                rockInst.setColorAt(i, tmpCol);
              }
              rockInst.instanceMatrix.needsUpdate = true;
              if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
              beltGroup.add(rockInst);

              // Fine orbital dust grains (soft circular radial sprite, never giant square pixels!)
              const dustCount = Math.round(rockCount * 1.4);
              const dustPos = new Float32Array(dustCount * 3);
              for (let i = 0; i < dustCount; i++) {
                const ang = rand() * Math.PI * 2;
                const rad = rIn + rand() * (rOut - rIn);
                dustPos[i * 3] = Math.cos(ang) * rad;
                dustPos[i * 3 + 1] = (rand() - 0.5) * 2 * ySpread * 0.7;
                dustPos[i * 3 + 2] = Math.sin(ang) * rad;
              }
              const dustGeo = new THREE.BufferGeometry();
              dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
              beltGroup.add(
                new THREE.Points(
                  dustGeo,
                  new THREE.PointsMaterial({
                    color: style.dustHex,
                    map: getSoftDustGrainTexture(),
                    alphaTest: 0.04,
                    size: dustGrainSize,
                    sizeAttenuation: true,
                    transparent: true,
                    opacity: 0.65,
                    depthWrite: false
                  })
                )
              );

              // Approximate Keplerian angular velocity from Kepler's 3rd Law: T = sqrt(a³ / M_star) yr
              const meanAu = outAu > 0 ? Math.max(0.003, inAu > 0 ? (inAu + outAu) * 0.5 : outAu) : 0.04;
              const starMassSolar = Math.max(0.08, n.body.mass ?? 1);
              const periodSec = Math.max(21600, Math.sqrt(Math.pow(meanAu, 3) / starMassSolar) * 365.25 * 86400);
              orbitingBelts.push({
                group: beltGroup,
                angularSpeed: (Math.PI * 2) / periodSec,
                baseRot: rand() * Math.PI * 2
              });
            });
          }
          spinMesh = starRootObj;
        } else {
          const subL = (n.body.subType ?? '').toLowerCase();
          const useHiRes = subL.includes('earthlike') || subL.includes('gas giant') || n.body.bodyId === surfaceBodyIdRef.current;

          // Compute host-star Stefan-Boltzmann insolation S⊕ so greenhouse warming & tidal heating drive surface textures!
          // Guard against moons scanned before their parent planet (never mistake a 0.01 AU lunar orbit for a stellar orbit!).
          let bodyInsolationEarth: number | null = null;
          if (activeHostStarId !== null) {
            const hostStarRec = bodyByIdMap.get(activeHostStarId);
            if (hostStarRec && hostStarRec.category === 'Star') {
              let orbitRec: BodyRecord | undefined = n.body;
              let reachedStarOrBary = false;
              const seenIns = new Set<number>();
              while (orbitRec && !seenIns.has(orbitRec.bodyId) && orbitRec.parentBodyId !== null && orbitRec.parentBodyId !== undefined) {
                seenIns.add(orbitRec.bodyId);
                const par = bodyByIdMap.get(orbitRec.parentBodyId);
                if (!par) break;
                if (par.category === 'Star' || par.category === 'Barycenter') {
                  reachedStarOrBary = true;
                  break;
                }
                orbitRec = par;
              }
              const isUnlinkedMoon =
                !reachedStarOrBary &&
                (n.body.parentType === 'Planet' || /[0-9]\s+[a-z]$/i.test(n.body.name.trim()));
              const arrivalDeltaLs =
                n.body.distanceFromArrivalLS && n.body.distanceFromArrivalLS > 0
                  ? Math.abs(n.body.distanceFromArrivalLS - (hostStarRec.distanceFromArrivalLS ?? 0))
                  : 0;
              const arrivalAu = arrivalDeltaLs > 0 ? arrivalDeltaLs / 499.005 : 0;
              const rawSmaAu = orbitRec?.semiMajorAxis && orbitRec.semiMajorAxis > 0 ? orbitRec.semiMajorAxis / AU_METERS : 0;
              const isLocalBinaryPairSma = arrivalAu > 0.15 && rawSmaAu > 0 && rawSmaAu < arrivalAu * 0.15;
              const smaAu =
                !isUnlinkedMoon && !isLocalBinaryPairSma && rawSmaAu > 0
                  ? rawSmaAu
                  : arrivalAu;
              if (smaAu > 0) {
                bodyInsolationEarth = computeStarLuminositySolar(hostStarRec) / (smaAu * smaAu);
              }
            }
          }

          const initPlace = getInstantPlanetPlaceholderPack(systemAddress, n.body, useHiRes, bodyInsolationEarth);
          const pTex = initPlace.pack;
          const planetOblate = computeHydrostaticOblateness(n.body);
          const oblateScaleY = 1 - planetOblate;

          const planetMat = new THREE.MeshStandardMaterial({
            map: pTex.map,
            normalMap: pTex.normalMap,
            normalScale: new THREE.Vector2(1.0, 1.0),
            roughnessMap: pTex.roughnessMap,
            emissiveMap: pTex.emissiveMap,
            emissive: new THREE.Color(pTex.emissiveColor ?? 0x000000),
            emissiveIntensity: pTex.emissiveIntensity ?? 0,
            roughness: pTex.roughness,
            metalness: pTex.metalness
          });
          applyPlanetaryPhotometry(planetMat, pTex.photometryMode ?? 'standard', pTex.photometryParam ?? 1.0);

          // Match ALL close-hugging concentric planet overlay shells to the exact same sphere tessellation
          // so coarse facet midpoints can NEVER dip inside the planet sphere (eliminates rogue dark triangles on moons!)
          const planetSegW = graphicsPrefs.geometryDetail === 'ultra' ? 96 : 64;
          const planetSegH = graphicsPrefs.geometryDetail === 'ultra' ? 64 : 48;
          const ringSegs = graphicsPrefs.geometryDetail === 'ultra' ? 128 : 80;

          const sphere = new THREE.Mesh(
            new THREE.SphereGeometry(n.visualRadius, planetSegW, planetSegH),
            planetMat
          );
          if (planetOblate > 0) {
            sphere.scale.set(1, oblateScaleY, 1);
          }

          if (pTex.primarySpectralHex !== undefined) {
            bodySpectralHexMap.set(n.body.bodyId, pTex.primarySpectralHex);
          }

          bodyPivotLookup.set(n.body.bodyId, {
            pivot,
            visualRadius: n.visualRadius,
            hasAtmo: !!pTex.atmoModel || (n.body.surfacePressure ?? 0) > 500
          });

          // Analytical Lunar Eclipse Shell (if this body is a moon orbiting a Planet!)
          const parentBodyRec =
            n.body.parentBodyId !== null && n.body.parentBodyId !== undefined
              ? bodyByIdMap.get(n.body.parentBodyId)
              : undefined;
          if (parentBodyRec && parentBodyRec.category === 'Planet') {
            const parentHasAtmo =
              (parentBodyRec.surfacePressure ?? 0) > 1000 ||
              (parentBodyRec.subType ?? '').toLowerCase().includes('gas giant') ||
              (!!parentBodyRec.atmosphere && !parentBodyRec.atmosphere.toLowerCase().includes('none'));
            const lunarMat = createLunarEclipseMaterial(parentHasAtmo);
            const lunarMesh = new THREE.Mesh(new THREE.SphereGeometry(n.visualRadius * 1.0065, planetSegW, planetSegH), lunarMat);
            if (planetOblate > 0) lunarMesh.scale.set(1, oblateScaleY, 1);
            lunarMesh.renderOrder = 3;
            tiltGroup.add(lunarMesh);
            lunarEclipseRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              parentBodyId: parentBodyRec.bodyId,
              mat: lunarMat
            });

            // Subtle Planet-Shine Bounce Light on Moon's Night Side driven by parent's REAL CIE 1931 spectral color!
            const parentShineColor = bodySpectralHexMap.get(parentBodyRec.bodyId) ?? getPlanetColor(parentBodyRec.subType);
            const shineMat = createPlanetShineMaterial(parentShineColor);
            const shineMesh = new THREE.Mesh(new THREE.SphereGeometry(n.visualRadius * 1.0035, planetSegW, planetSegH), shineMat);
            if (planetOblate > 0) shineMesh.scale.set(1, oblateScaleY, 1);
            tiltGroup.add(shineMesh);
            planetShineRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              parentBodyId: parentBodyRec.bodyId,
              visualRadius: n.visualRadius,
              mat: shineMat
            });
          }

          // Analytical Moon-Transit Eclipse Shell (if this planet has child moons that can cast shadows across its clouds!)
          const childMoons = n.children
            .filter(c => c.body.category === 'Planet')
            .sort((a, b) => b.visualRadius - a.visualRadius)
            .slice(0, 6);
          if (childMoons.length > 0) {
            const moonShadMat = createMoonShadowOverlayMaterial();
            const moonShadMesh = new THREE.Mesh(new THREE.SphereGeometry(n.visualRadius * 1.008, planetSegW, planetSegH), moonShadMat);
            if (planetOblate > 0) moonShadMesh.scale.set(1, oblateScaleY, 1);
            tiltGroup.add(moonShadMesh);
            moonShadowRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              childMoonIds: childMoons.map(c => c.body.bodyId),
              mat: moonShadMat
            });
          }

          // Independent super-rotating elevated cloud/cirrus deck (Venus H2SO4, ELW/WW weather, Giant upper cirrus!)
          // Plus real-time 3D solar-aligned Cloud-Deck Drop Shadows on solid/ocean worlds (ISS-style stereo altitude depth!)
          let cloudMatRef: THREE.MeshStandardMaterial | null = null;
          let cloudShadowMatRef: THREE.ShaderMaterial | null = null;
          const isGasGiantPlanet = subL.includes('gas giant') || subL.includes('water giant') || subL.includes('helium');
          if (pTex.cloudMap) {
            cloudMatRef = new THREE.MeshStandardMaterial({
              map: pTex.cloudMap,
              transparent: true,
              opacity: 0.92,
              depthWrite: false,
              roughness: 0.92,
              metalness: 0.0
            });
            const cloudMesh = new THREE.Mesh(
              new THREE.SphereGeometry(n.visualRadius * 1.014, planetSegW, planetSegH),
              cloudMatRef
            );
            if (planetOblate > 0) cloudMesh.scale.set(1, oblateScaleY, 1);
            tiltGroup.add(cloudMesh);

            if (!isGasGiantPlanet) {
              cloudShadowMatRef = createCloudShadowMaterial(pTex.cloudMap);
              cloudShadowMatRef.uniforms.uDayNight.value = showDayNightRef.current ? 1.0 : 0.0;
              const cloudShadowMesh = new THREE.Mesh(
                new THREE.SphereGeometry(n.visualRadius * 1.0045, planetSegW, planetSegH),
                cloudShadowMatRef
              );
              if (planetOblate > 0) cloudShadowMesh.scale.set(1, oblateScaleY, 1);
              tiltGroup.add(cloudShadowMesh);
            }

            cloudDeckRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              tiltGroup,
              mesh: cloudMesh,
              shadowMat: cloudShadowMatRef,
              driftSpeed: pTex.cloudDriftRadPerSec ?? 0.022
            });
          }

          const planetRigEntry = {
            body: n.body,
            mat: planetMat,
            cloudMat: cloudMatRef,
            cloudShadowMat: cloudShadowMatRef,
            insolationEarth: bodyInsolationEarth,
            useHiRes,
            basePack: initPlace.cachedIs4k
              ? getCachedBasePlanetTextures(systemAddress, n.body, useHiRes, bodyInsolationEarth)
              : pTex,
            isUltra: initPlace.cachedIs4k
          };
          planetSurfaceRigMap.set(n.body.bodyId, planetRigEntry);

          // Stream base texture (512×256 or 256×128) across the worker pool so even 173-body systems mount in <16ms!
          // Always ensure a lightweight base fallback exists (even if cachedIs4k) so VRAM -> SysRAM demotion never flickers!
          if (initPlace.needsBaseStream || !planetRigEntry.basePack) {
            void getProceduralBodyTexturesWorkerBase(
              systemAddress,
              n.body,
              useHiRes,
              bodyInsolationEarth,
              () => planetSurfaceRigMapRef.current !== planetSurfaceRigMap
            ).then(basePack => {
              if (!basePack || planetSurfaceRigMapRef.current !== planetSurfaceRigMap) return;
              planetRigEntry.basePack = basePack;
              if (planetRigEntry.isUltra) return;
              planetRigEntry.mat.map = basePack.map;
              planetRigEntry.mat.normalMap = basePack.normalMap ?? null;
              planetRigEntry.mat.roughnessMap = basePack.roughnessMap ?? null;
              planetRigEntry.mat.emissiveMap = basePack.emissiveMap ?? null;
              planetRigEntry.mat.needsUpdate = true;
              if (planetRigEntry.cloudMat && basePack.cloudMap) {
                planetRigEntry.cloudMat.map = basePack.cloudMap;
                planetRigEntry.cloudMat.needsUpdate = true;
              }
              if (planetRigEntry.cloudShadowMat && basePack.cloudMap) {
                planetRigEntry.cloudShadowMat.uniforms.uCloudMap.value = basePack.cloudMap;
              }
            });
          }

          // Store dominant reflected albedo color for child moons' analytic Planetshine indirect bounce!
          const shineHex =
            pTex.atmoColor ??
            (n.body.subType?.toLowerCase().includes('earthlike') ? 0x5ca4e8 :
             n.body.subType?.toLowerCase().includes('water world') ? 0x4ca6e0 :
             n.body.subType?.toLowerCase().includes('ammonia') ? 0xc29354 :
             n.body.subType?.toLowerCase().includes('icy') ? 0xc7d7e8 : 0xb59c82);
          planetAlbedoColorById.set(n.body.bodyId, new THREE.Color(shineHex));

          // Analytic Planetshine (Single-Bounce Indirect Light from Parent Planet onto Moon's Nightside,
          // like Earthshine on a Crescent Moon or Jupitershine on Europa/Io!)
          if (n.body.parentBodyId !== null && n.body.parentBodyId !== undefined) {
            const pBody = bodies.find(pb => pb.bodyId === n.body.parentBodyId);
            if (pBody && pBody.category === 'Planet') {
              const pShineMat = new THREE.ShaderMaterial({
                uniforms: {
                  uParentDir: { value: new THREE.Vector3(1, 0, 0) },
                  uSunDir: { value: new THREE.Vector3(1, 0, 0) },
                  uParentColor: { value: new THREE.Color(0x9ec5e8) },
                  uStrength: { value: 0.0 },
                  uDayNight: { value: showDayNightRef.current ? 1.0 : 0.0 }
                },
                vertexShader: `
                  varying vec3 vWorldNormal;
                  void main() {
                    vWorldNormal = normalize(mat3(modelMatrix) * normal);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                  }
                `,
                fragmentShader: `
                  uniform vec3 uParentDir;
                  uniform vec3 uSunDir;
                  uniform vec3 uParentColor;
                  uniform float uStrength;
                  uniform float uDayNight;
                  varying vec3 vWorldNormal;
                  void main() {
                    if (uStrength < 0.002 || uDayNight < 0.05) discard;
                    vec3 N = normalize(vWorldNormal);
                    float nightMask = smoothstep(0.14, -0.30, dot(N, normalize(uSunDir))) * uDayNight;
                    float faceParent = max(0.0, dot(N, normalize(uParentDir)));
                    float bounce = pow(faceParent, 0.85) * nightMask * uStrength;
                    if (bounce < 0.002) discard;
                    gl_FragColor = vec4(uParentColor * bounce, clamp(bounce, 0.0, 0.34));
                  }
                `,
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false
              });
              const pShineMesh = new THREE.Mesh(
                new THREE.SphereGeometry(n.visualRadius * 1.006, Math.max(24, Math.floor(planetSegW * 0.75)), Math.max(16, Math.floor(planetSegH * 0.75))),
                pShineMat
              );
              if (planetOblate > 0) pShineMesh.scale.set(1, oblateScaleY, 1);
              pShineMesh.renderOrder = 3;
              tiltGroup.add(pShineMesh);
              planetshineRigs.push({
                bodyId: n.body.bodyId,
                parentId: pBody.bodyId,
                pivot,
                mat: pShineMat
              });
            }
          }

          // Unified Thermospheric Polar Aurora Shells (7th atmospheric layer curving right above the cloud tops!)
          // Mounted directly on tiltGroup as 2 nested concentric spherical shells (100 km emerald/cyan base +
          // 280 km crimson/violet upper fringe) confined strictly to north/south polar magnetic ovals — zero hat/crown rim!
          const auroraPhen = auroraPhenByBody.get(n.body.bodyId);
          if (pTex.auroraProfile || auroraPhen) {
            const sp = auroraPhen?.shaderParam ?? ((n.body.subType ?? '').toLowerCase().includes('gas giant') ? 1.0 : 0.0);
            const [heroColA, heroColB] =
              sp >= 0.9
                ? [0x38bdf8, 0xc084fc] // H₂ UV-Violet (Gas Giants)
                : sp >= 0.65
                  ? [0x6366f1, 0xa855f7] // Ar II Violet-Blue (Argon worlds)
                  : sp >= 0.4
                    ? [0x22d3ee, 0xa855f7] // NH/CH Cyan-Violet (Ammonia/Methane)
                    : sp >= 0.15
                      ? [0xfb7185, 0xc084fc] // CO₂⁺ Crimson-UV (CO₂ worlds)
                      : [0x10b981, 0xf43f5e]; // O/N Emerald 558nm + Crimson 630nm
            const ap = pTex.auroraProfile ?? {
              colorA: heroColA,
              colorB: heroColB,
              intensity: 1.0
            };
            const isHeroAurora = !!auroraPhen;
            const dynInt = auroraPhen?.intensity ?? 0.65;
            const colA = isHeroAurora ? heroColA : ap.colorA;
            const colB = isHeroAurora ? heroColB : ap.colorB;
            const inten = isHeroAurora ? (0.68 + dynInt * 0.72) : ap.intensity;

            const shellGeo = new THREE.SphereGeometry(n.visualRadius, 56, 40);
            const matLow = createPlanetaryAuroraMaterial(colA, colB, inten, 0.0);
            const matHigh = createPlanetaryAuroraMaterial(colA, colB, inten, 1.0);
            const lowR = 1.019 + dynInt * 0.006;
            const highR = 1.032 + dynInt * 0.012;
            const shellLow = new THREE.Mesh(shellGeo, matLow);
            shellLow.scale.set(lowR, lowR * oblateScaleY, lowR);
            shellLow.renderOrder = 6;
            const shellHigh = new THREE.Mesh(shellGeo, matHigh);
            shellHigh.scale.set(highR, highR * oblateScaleY, highR);
            shellHigh.renderOrder = 7;
            tiltGroup.add(shellLow, shellHigh);
            auroraRigs.push({
              pivot,
              visualRadius: n.visualRadius,
              mats: [matLow, matHigh],
              heroPhenomenon: isHeroAurora,
              speedMult: isHeroAurora ? (0.72 + dynInt * 0.85) : 1.0
            });
          }

          // Zoom-Dependent Enceladus-Style Cryo / Vapour Geyser Plumes (only materialize on close inspection!)
          if (pTex.geyserPlumeColor) {
            const gMats: THREE.ShaderMaterial[] = [];
            const plumeCount = 3;
            const plumeLen = n.visualRadius * 0.34;
            const plumeGeo = new THREE.CylinderGeometry(n.visualRadius * 0.12, n.visualRadius * 0.025, plumeLen, 14, 6, true);
            plumeGeo.translate(0, plumeLen * 0.5, 0);
            for (let gi = 0; gi < plumeCount; gi++) {
              const s1 = Math.abs(Math.sin((n.body.bodyId + 5) * 31.7 + gi * 17.3));
              const s2 = Math.abs(Math.cos((n.body.bodyId + 5) * 19.1 + gi * 41.9));
              const lat = (s1 - 0.5) * 1.4;
              const lon = s2 * Math.PI * 2;
              const gNorm = new THREE.Vector3(
                Math.cos(lat) * Math.cos(lon),
                Math.sin(lat),
                Math.cos(lat) * Math.sin(lon)
              ).normalize();
              const gMat = createGeyserPlumeMaterial(pTex.geyserPlumeColor, s1);
              gMats.push(gMat);
              const gMesh = new THREE.Mesh(plumeGeo, gMat);
              gMesh.position.copy(gNorm).multiplyScalar(n.visualRadius * 0.99);
              gMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), gNorm);
              sphere.add(gMesh);
            }
            geyserPlumeRigs.push({ pivot, visualRadius: n.visualRadius, mats: gMats });
          }

          // Hot-Jupiter Photoevaporation Comet Tail (ultra-hot gas giants T >= 1250 K shedding an anti-stellar ion plume)
          if (subL.includes('gas giant') && (n.body.surfaceTemperature ?? 0) >= 1250) {
            const tailGroup = new THREE.Group();
            const tailLen = n.visualRadius * 4.8;
            const tailGeo = new THREE.CylinderGeometry(n.visualRadius * 1.72, n.visualRadius * 0.72, tailLen, 28, 12, true);
            tailGeo.translate(0, n.visualRadius * 0.55 + tailLen * 0.5, 0);
            const tailMat = createPhotoevapTailMaterial(n.body.surfaceTemperature ?? 1500);
            const tailMesh = new THREE.Mesh(tailGeo, tailMat);
            tailGroup.add(tailMesh);
            pivot.add(tailGroup);
            photoevapTailRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              tailGroup,
              visualRadius: n.visualRadius,
              mat: tailMat
            });
          }
          if (pTex.atmoModel) {
            const am = pTex.atmoModel;
            const dayCol = new THREE.Color(am.dayColor);
            const twiCol = new THREE.Color(am.twilightColor);
            const initSun = new THREE.Vector3(1, 0.2, 0.3).normalize();

            // 1) Inner Rayleigh aerial-perspective limb & dual-star twilight terminator haze (FrontSide)
            const innerAtmoMat = new THREE.ShaderMaterial({
              uniforms: {
                uDayColor: { value: dayCol },
                uTwilightColor: { value: twiCol },
                uSunDir: { value: initSun.clone() },
                uSunDir2: { value: initSun.clone() },
                uSunWeight2: { value: 0.0 },
                uStarColor2: { value: new THREE.Color(0xffffff) },
                uDayNight: { value: showDayNightRef.current ? 1.0 : 0.0 },
                uInnerIntensity: { value: am.innerIntensity },
                uMieStrength: { value: am.mieStrength },
                uTwilightWrap: { value: am.twilightWrap }
              },
              vertexShader: `
                varying vec3 vWorldNormal;
                varying vec3 vWorldPos;
                void main() {
                  vec4 wp = modelMatrix * vec4(position, 1.0);
                  vWorldPos = wp.xyz;
                  vWorldNormal = normalize(mat3(modelMatrix) * normal);
                  gl_Position = projectionMatrix * viewMatrix * wp;
                }
              `,
              fragmentShader: `
                uniform vec3 uDayColor;
                uniform vec3 uTwilightColor;
                uniform vec3 uSunDir;
                uniform vec3 uSunDir2;
                uniform float uSunWeight2;
                uniform vec3 uStarColor2;
                uniform float uDayNight;
                uniform float uInnerIntensity;
                uniform float uMieStrength;
                uniform float uTwilightWrap;
                varying vec3 vWorldNormal;
                varying vec3 vWorldPos;
                void main() {
                  vec3 N = normalize(vWorldNormal);
                  vec3 V = normalize(cameraPosition - vWorldPos);
                  vec3 L = normalize(uSunDir);
                  float ndv = clamp(dot(N, V), 0.0, 1.0);
                  float ndl = dot(N, L);
                  float dayFactor = mix(1.0, smoothstep(-uTwilightWrap, 0.32, ndl), uDayNight);
                  float twiBand = uDayNight * exp(-pow((ndl - 0.015) / (0.18 + uTwilightWrap * 0.52), 2.0));
                  float fresnel = pow(1.0 - ndv, 3.6);
                  float mie = pow(max(dot(-V, L), 0.0), 5.0) * uMieStrength * pow(1.0 - ndv, 2.0);
                  // Warm Rayleigh sunset reddening across both limb and grazing day-night twilight terminator!
                  vec3 sunsetCol = mix(uTwilightColor, vec3(1.0, 0.42, 0.16), 0.35);
                  vec3 col = mix(uDayColor, sunsetCol, clamp(twiBand * 0.92, 0.0, 1.0));
                  float terminatorGlow = twiBand * (0.14 + 0.86 * fresnel) * uInnerIntensity * 0.48;
                  float alpha = (fresnel * uInnerIntensity + mie * 0.32) * dayFactor + terminatorGlow;

                  // Secondary close-binary star atmospheric scattering & dual-color sunset!
                  if (uSunWeight2 > 0.05) {
                    vec3 L2 = normalize(uSunDir2);
                    float ndl2 = dot(N, L2);
                    float day2 = mix(1.0, smoothstep(-uTwilightWrap, 0.32, ndl2), uDayNight) * uSunWeight2;
                    float twi2 = uDayNight * exp(-pow((ndl2 - 0.02) / (0.20 + uTwilightWrap * 0.55), 2.0));
                    vec3 col2 = mix(mix(uDayColor, uStarColor2, 0.42), mix(uTwilightColor, uStarColor2, 0.45), clamp(twi2 * 0.85, 0.0, 1.0));
                    float a2 = fresnel * uInnerIntensity * day2 * 0.72;
                    col = (col * alpha + col2 * a2) / max(0.001, alpha + a2);
                    alpha = clamp(alpha + a2, 0.0, 0.95);
                  }
                  gl_FragColor = vec4(col, alpha);
                }
              `,
              transparent: true,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.FrontSide
            });
            const innerAtmoMesh = new THREE.Mesh(
              new THREE.SphereGeometry(n.visualRadius * 1.0095, planetSegW, planetSegH),
              innerAtmoMat
            );
            sphere.add(innerAtmoMesh);

            // Resolve chemically faithful night-side upper-mesosphere airglow emission line:
            // - Oxygenated ELW/WW: 557.7 nm O(1S) emerald-green airglow (classic ISS night-limb halo!)
            // - CO2 / SO2 atmospheres (Venus/Mars): warm OH / NO2 amber-gold recombination airglow
            // - Cryo N2 / CH4 / Ar worlds (Titan/Pluto): N2 Vegard-Kaplan pale cyan-indigo airglow
            // - Gas Giants: faint H3+ upper-thermospheric violet-blue glow
            const atmoTxtLow = `${n.body.atmosphere ?? ''} ${n.body.atmosphereType ?? ''} ${n.body.atmosphereCompositionJson ?? ''}`.toLowerCase();
            const isOxyAirglow = subL.includes('earthlike') || subL.includes('water world') || atmoTxtLow.includes('oxygen');
            const isCo2Airglow = atmoTxtLow.includes('carbon dioxide') || atmoTxtLow.includes('carbondioxide') || atmoTxtLow.includes('sulphur') || atmoTxtLow.includes('sulfur');
            const airglowCol = isOxyAirglow
              ? new THREE.Color(0x4ade80)
              : isCo2Airglow
                ? new THREE.Color(0xf5b041)
                : isGasGiantPlanet
                  ? new THREE.Color(0x818cf8)
                  : new THREE.Color(0x60a5fa);
            const airglowStrength = isOxyAirglow
              ? 0.28
              : isCo2Airglow
                ? 0.18
                : isGasGiantPlanet
                  ? 0.08
                  : 0.15;

            // 2) Outer 8-Step Rayleigh + Mie Atmospheric Optical-Depth Ray Marching + Dual-Star Sunset + Night-Side Airglow (BackSide)
            const outerAtmoMat = new THREE.ShaderMaterial({
              uniforms: {
                uDayColor: { value: dayCol },
                uTwilightColor: { value: twiCol },
                uSunDir: { value: initSun.clone() },
                uSunDir2: { value: initSun.clone() },
                uSunWeight2: { value: 0.0 },
                uStarColor2: { value: new THREE.Color(0xffffff) },
                uDayNight: { value: showDayNightRef.current ? 1.0 : 0.0 },
                uPlanetRadius: { value: n.visualRadius },
                uShellScale: { value: am.shellScale },
                uFalloff: { value: am.densityFalloff },
                uOuterIntensity: { value: am.outerIntensity },
                uMieStrength: { value: am.mieStrength },
                uTwilightWrap: { value: am.twilightWrap },
                uAirglowColor: { value: airglowCol },
                uAirglowStrength: { value: airglowStrength }
              },
              vertexShader: `
                varying vec3 vWorldNormal;
                varying vec3 vWorldPos;
                varying vec3 vPlanetCenterW;
                void main() {
                  vec4 wp = modelMatrix * vec4(position, 1.0);
                  vWorldPos = wp.xyz;
                  vPlanetCenterW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
                  vWorldNormal = normalize(mat3(modelMatrix) * normal);
                  gl_Position = projectionMatrix * viewMatrix * wp;
                }
              `,
              fragmentShader: `
                uniform vec3 uDayColor;
                uniform vec3 uTwilightColor;
                uniform vec3 uSunDir;
                uniform vec3 uSunDir2;
                uniform float uSunWeight2;
                uniform vec3 uStarColor2;
                uniform float uDayNight;
                uniform float uPlanetRadius;
                uniform float uShellScale;
                uniform float uFalloff;
                uniform float uOuterIntensity;
                uniform float uMieStrength;
                uniform float uTwilightWrap;
                uniform vec3 uAirglowColor;
                uniform float uAirglowStrength;
                varying vec3 vWorldNormal;
                varying vec3 vWorldPos;
                varying vec3 vPlanetCenterW;

                void main() {
                  float rScale = max(1.015, uShellScale);
                  float pRad = max(1e-5, uPlanetRadius);
                  vec3 ro = (cameraPosition - vPlanetCenterW) / pRad;
                  vec3 rd = normalize(vWorldPos - cameraPosition);
                  vec3 L = normalize(uSunDir);

                  // Analytical ray-sphere intersection in unit-planet space (R_planet = 1.0, R_atmo = rScale)
                  float b = dot(ro, rd);
                  float cA = dot(ro, ro) - rScale * rScale;
                  float discA = b * b - cA;
                  if (discA < 0.0) discard;
                  float sqA = sqrt(discA);
                  float t0 = max(0.0, -b - sqA);
                  float t1 = -b + sqA;

                  float cP = dot(ro, ro) - 1.0;
                  float discP = b * b - cP;
                  if (discP > 0.0) {
                    float sqP = sqrt(discP);
                    float tP = -b - sqP;
                    if (tP > 0.0) t1 = min(t1, tP);
                  }
                  float segLen = t1 - t0;
                  if (segLen <= 1e-4) discard;

                  // True 8-Step Single-Scattering Rayleigh + Mie Atmospheric Optical-Depth Ray Marching
                  float dt = segLen / 8.0;
                  float invSpan = 1.0 / max(0.001, rScale - 1.0);
                  vec3 rayBeta = max(vec3(0.08), uDayColor) * 1.95;
                  vec3 sunsetBeta = max(vec3(0.08), vec3(1.16) - uTwilightColor) * 2.15;

                  vec3 scatterR = vec3(0.0);
                  vec3 scatterM = vec3(0.0);
                  vec3 scatterR2 = vec3(0.0);
                  float viewOd = 0.0;
                  vec3 L2 = normalize(uSunDir2);

                  for (int i = 0; i < 8; i++) {
                    vec3 p = ro + rd * (t0 + (float(i) + 0.5) * dt);
                    float rLen = length(p);
                    float h = clamp((rLen - 1.0) * invSpan, 0.0, 1.0);
                    float softEdge = (1.0 - h) * (1.0 - h);
                    float dR = exp(-h * uFalloff) * softEdge * dt;
                    float dM = exp(-h * (uFalloff * 1.75)) * softEdge * dt;
                    viewOd += dR;

                    vec3 pDir = p / max(0.001, rLen);
                    float sunCos = dot(pDir, L);
                    float sunVis = mix(1.0, smoothstep(-uTwilightWrap - 0.14, 0.24, sunCos), uDayNight);
                    float airmass = mix(1.0, 1.0 / max(0.11, sunCos + 0.24 + uTwilightWrap * 0.45), uDayNight);
                    float sunOd = exp(-h * uFalloff * 0.85) * airmass * 0.48;
                    vec3 atten = exp(-sunsetBeta * sunOd - rayBeta * viewOd * 0.26);
                    scatterR += dR * atten * sunVis;
                    scatterM += dM * atten * sunVis;

                    if (uSunWeight2 > 0.04) {
                      float sunCos2 = dot(pDir, L2);
                      float sunVis2 = mix(1.0, smoothstep(-uTwilightWrap - 0.14, 0.24, sunCos2), uDayNight) * uSunWeight2;
                      float airmass2 = mix(1.0, 1.0 / max(0.11, sunCos2 + 0.24 + uTwilightWrap * 0.45), uDayNight);
                      float sunOd2 = exp(-h * uFalloff * 0.85) * airmass2 * 0.48;
                      vec3 atten2 = exp(-sunsetBeta * sunOd2 - rayBeta * viewOd * 0.26);
                      scatterR2 += dR * atten2 * sunVis2;
                    }
                  }

                  // Exact Rayleigh + Henyey-Greenstein Mie phase functions
                  float mu = dot(rd, L);
                  float phaseR = 0.75 * (1.0 + mu * mu);
                  float g = 0.74;
                  float g2 = g * g;
                  float phaseM = ((1.0 - g2) / pow(max(0.05, 1.0 + g2 - 2.0 * g * mu), 1.5)) * 0.14;

                  // Normalize path integral cleanly across thin & thick scale heights
                  float normScale = 1.65 / max(0.28, sqrt(rScale - 1.0) * 3.1);
                  vec3 col =
                    (scatterR * uDayColor * phaseR * 1.15 +
                     scatterM * mix(uDayColor, uTwilightColor, 0.58) * phaseM * uMieStrength * 1.25) *
                    uOuterIntensity * normScale;

                  if (uSunWeight2 > 0.04) {
                    float mu2 = dot(rd, L2);
                    float phaseR2 = 0.75 * (1.0 + mu2 * mu2);
                    col += scatterR2 * mix(uDayColor, uStarColor2, 0.48) * phaseR2 * uOuterIntensity * normScale * 0.78;
                  }

                  // Razor-thin detached 90-100 km night-side chemiluminescent airglow limb (557.7nm O / OH / N2)
                  if (uAirglowStrength > 0.01 && uDayNight > 0.1) {
                    vec3 N = normalize(vWorldNormal);
                    float ndl = dot(N, L);
                    float nightMask = smoothstep(0.16, -0.34, ndl) * uDayNight;
                    if (uSunWeight2 > 0.04) {
                      float ndl2Air = dot(N, L2);
                      nightMask *= mix(1.0, smoothstep(0.16, -0.34, ndl2Air), clamp(uSunWeight2 * 1.4, 0.0, 1.0));
                    }
                    float rMin = length(ro + rd * clamp(-b, t0, t1));
                    float hMin = clamp((rMin - 1.0) * invSpan, 0.0, 1.0);
                    float airglowBand = exp(-pow((hMin - 0.24) / 0.13, 2.0)) * (1.0 - hMin);
                    col += uAirglowColor * (airglowBand * uAirglowStrength * nightMask * 0.92);
                  }

                  // Photographic exponential shoulder keeps backlit sunset limbs luminous without clipping
                  col = 1.0 - exp(-col * 1.38);
                  float alpha = clamp(max(col.r, max(col.g, col.b)) * 1.18, 0.0, 0.95);
                  if (alpha < 0.004) discard;
                  gl_FragColor = vec4(col, alpha);
                }
              `,
              transparent: true,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.BackSide
            });
            const outerAtmoMesh = new THREE.Mesh(
              new THREE.SphereGeometry(n.visualRadius * am.shellScale, planetSegW, planetSegH),
              outerAtmoMat
            );
            sphere.add(outerAtmoMesh);
            planetAtmoRigs.push({ bodyId: n.body.bodyId, pivot, mats: [innerAtmoMat, outerAtmoMat] });
          }
          const truePlanetRings = n.body.rings.filter(r => !/\bbelt\b/i.test(r.name));
          if (truePlanetRings.length > 0) {
            // Render each real planetary ring (A Ring, B Ring, etc.) with radial UVs, planet umbra shadow,
            // AND analytical ring-shadow stripes cast back onto the sunlit planet cloud tops!
            const maxOuterM = Math.max(...truePlanetRings.map(r => r.outerRad || 1), 1);
            const minInnerM = Math.min(...truePlanetRings.map(r => r.innerRad || maxOuterM * 0.4));
            const spanM = Math.max(1, maxOuterM - minInnerM);
            const ringShaderMats: THREE.ShaderMaterial[] = [];
            const planetShadowMats: THREE.ShaderMaterial[] = [];
            const blueprintRingBands: { label: string; rIn: number; rOut: number }[] = [];
            const blueprintHotspots: { label: string; isTritium: boolean; localPos: THREE.Vector3 }[] = [];

            truePlanetRings.forEach((ringRec, rIdx) => {
              const fracIn = truePlanetRings.length === 1
                ? 0
                : Math.max(0, Math.min(0.85, ((ringRec.innerRad || minInnerM) - minInnerM) / spanM));
              const fracOut = truePlanetRings.length === 1
                ? 1
                : Math.max(fracIn + 0.12, Math.min(1, ((ringRec.outerRad || maxOuterM) - minInnerM) / spanM));
              const hasRealRingMeters = isOneToOneMode && ringRec.innerRad > 0 && ringRec.outerRad > ringRec.innerRad;
              const rIn = hasRealRingMeters
                ? Math.max(n.visualRadius * 1.06, ringRec.innerRad / TRUE_1TO1_METERS_PER_UNIT)
                : n.visualRadius * (1.34 + fracIn * 0.96);
              const rOut = hasRealRingMeters
                ? Math.max(rIn + n.visualRadius * 0.08, ringRec.outerRad / TRUE_1TO1_METERS_PER_UNIT)
                : n.visualRadius * (1.34 + fracOut * 1.06);
              const rGeo = new THREE.RingGeometry(rIn, rOut, ringSegs, 1);
              // Remap RingGeometry UVs to radial (u = 0 at inner edge -> 1 at outer edge) for true concentric ringlets!
              const posAttr = rGeo.attributes.position;
              const uvAttr = rGeo.attributes.uv;
              for (let vi = 0; vi < posAttr.count; vi++) {
                const vx = posAttr.getX(vi);
                const vy = posAttr.getY(vi);
                const dist = Math.hypot(vx, vy);
                const u = Math.max(0, Math.min(1, (dist - rIn) / Math.max(0.001, rOut - rIn)));
                uvAttr.setXY(vi, u, 0.5);
              }
              uvAttr.needsUpdate = true;

              const rTex = getProceduralRingTexture(systemAddress, n.body.bodyId, rIdx, ringRec.ringClass);
              const rcLow = (ringRec.ringClass || '').toLowerCase();
              const isIcyRing = rcLow.includes('icy') || rcLow.includes('ice');
              const isMetalRing = rcLow.includes('metal');
              const ringMat = createShadowedRingMaterial(rTex, isIcyRing, isMetalRing);
              ringMat.uniforms.uPlanetRadius.value = n.visualRadius;
              ringMat.uniforms.uDayNight.value = showDayNightRef.current ? 1.0 : 0.0;
              ringShaderMats.push(ringMat);

              const ringMesh = new THREE.Mesh(rGeo, ringMat);
              ringMesh.rotation.x = Math.PI / 2;
              tiltGroup.add(ringMesh);

              // Subtle 3D Vertical Ring Dust Halo Slab (finite icy/dusty dispersion thickness when viewed edge-on!)
              const slabHalfH = Math.max(n.visualRadius * 0.016, (rOut - rIn) * 0.014);
              const dustSlabMat = createRingVolumeDustSlabMaterial(
                rTex,
                rIn,
                rOut,
                slabHalfH,
                isIcyRing,
                isMetalRing
              );
              dustSlabMat.uniforms.uPlanetRadius.value = n.visualRadius;
              dustSlabMat.uniforms.uDayNight.value = showDayNightRef.current ? 1.0 : 0.0;
              ringShaderMats.push(dustSlabMat);

              // Outer + mid vertical dust walls + vertically displaced top/bottom dispersion layers
              // Bake rotation + Y offset directly into geometry so vLocalPos is in exact tiltGroup (XZ plane, Y height) coords!
              const edgeCylOuter = new THREE.Mesh(
                new THREE.CylinderGeometry(rOut, rOut, slabHalfH * 2, 64, 1, true),
                dustSlabMat
              );
              const edgeCylMid = new THREE.Mesh(
                new THREE.CylinderGeometry((rIn + rOut) * 0.5, (rIn + rOut) * 0.5, slabHalfH * 2, 48, 1, true),
                dustSlabMat
              );
              const slabGeoTop = rGeo.clone();
              slabGeoTop.rotateX(Math.PI / 2);
              slabGeoTop.translate(0, slabHalfH * 0.42, 0);
              const slabCapTop = new THREE.Mesh(slabGeoTop, dustSlabMat);

              const slabGeoBot = rGeo.clone();
              slabGeoBot.rotateX(Math.PI / 2);
              slabGeoBot.translate(0, -slabHalfH * 0.42, 0);
              const slabCapBot = new THREE.Mesh(slabGeoBot, dustSlabMat);
              tiltGroup.add(edgeCylOuter, edgeCylMid, slabCapTop, slabCapBot);

              // #30 True 3D Shepherd Moon Lindblad Bending & Density Waves (Cassini Daphnis/Mimas 3D vertical ripples
              // anchored flush inside the outermost physical icy/dusty ring on tiltGroup!)
              const shepPhen = shepherdPhenByPlanet.get(n.body.bodyId);
              if (shepPhen && rIdx === truePlanetRings.length - 1) {
                const ratioR = shepPhen.shaderParam ?? 1.5;
                // Compute true 2:1 Cassini Lindblad resonance band inside the physical ring [rIn, rOut]
                const ringSpan = Math.max(0.02, rOut - rIn);
                const targetFrac = ratioR <= 1.08 ? 0.86 : Math.max(0.35, Math.min(0.88, 0.62996 * ratioR * 0.72));
                const bandHalfW = Math.max(ringSpan * 0.18, n.visualRadius * 0.12);
                const rBandIn = Math.max(rIn + ringSpan * 0.04, rIn + ringSpan * targetFrac - bandHalfW);
                const rBandOut = Math.min(rOut, rIn + ringSpan * targetFrac + bandHalfW);
                if (rBandOut > rBandIn + 0.005) {
                  const waveAmp = Math.max(slabHalfH * 2.6, ringSpan * 0.036);
                  const waveGeo = new THREE.RingGeometry(rBandIn, rBandOut, 160, 12);
                  waveGeo.rotateX(Math.PI / 2);
                  const waveMat = createShepherdResonanceWaveMaterial(rBandIn, rBandOut, waveAmp, isIcyRing);
                  const waveMesh = new THREE.Mesh(waveGeo, waveMat);
                  waveMesh.renderOrder = 8;
                  waveMesh.visible = showAstroInteractionsRef.current;
                  tiltGroup.add(waveMesh);
                  shepherdWaveRigs.push({ mesh: waveMesh, mat: waveMat });
                }
              }

              const rMatch = ringRec.name.match(/([A-Z])\s+Ring$/i);
              blueprintRingBands.push({
                label: rMatch ? rMatch[1].toUpperCase() : `${rIdx + 1}`,
                rIn,
                rOut
              });

              // DSS-Scanned Ring Hotspot Glow Patches (in-game glowing amber/cyan hotspot rings inside [rIn, rOut]!)
              // Kept visible in Option B Ring Resource Blueprint plates (`ring_survey`), hidden in pure Voyager portraits.
              const ringHotspots = ringRec.isMapped ? (ringRec.hotspots ?? []) : [];
              if (ringHotspots.length > 0) {
                const hotspotGroup = new THREE.Group();
                hotspotGroup.userData.isRingHotspotOverlay = true;
                const bandW = Math.max(0.01, rOut - rIn);
                const patchRad = Math.max(n.visualRadius * 0.08, Math.min(bandW * 0.36, n.visualRadius * 0.28));
                let placed = 0;
                const MAX_PATCHES = 14;
                for (let hi = 0; hi < ringHotspots.length && placed < MAX_PATCHES; hi++) {
                  const hs = ringHotspots[hi];
                  const sigLow = `${hs.signalType} ${hs.localizedName}`.toLowerCase();
                  const isTritium = sigLow.includes('tritium');
                  const mSpec = getMineralVisualSpec(hs.signalType, hs.localizedName);
                  const patchColor = mSpec.hexNum;
                  const rimColor = mSpec.rimHexNum;

                  // Deterministic hash per ring + mineral so hotspot glows stay stationary across re-renders
                  let hSeed = 2166136261 ^ n.body.bodyId ^ (rIdx * 131);
                  const keyStr = `${ringRec.name}:${hs.signalType}`;
                  for (let ci = 0; ci < keyStr.length; ci++) {
                    hSeed = Math.imul(hSeed ^ keyStr.charCodeAt(ci), 16777619);
                  }

                  const cnt = Math.min(hs.count, MAX_PATCHES - placed);
                  for (let k = 0; k < cnt; k++) {
                    const s1 = Math.abs(Math.sin((hSeed + k * 97.13) * 0.0137));
                    const s2 = Math.abs(Math.cos((hSeed + k * 53.71) * 0.0293));
                    const ang = ((placed * 2.399963) + s1 * 1.4) % (Math.PI * 2);
                    const rad = rIn + bandW * (0.20 + s2 * 0.60);

                    const glowMat = new THREE.MeshBasicMaterial({
                      color: patchColor,
                      transparent: true,
                      opacity: isTritium ? 0.56 : 0.48,
                      blending: THREE.AdditiveBlending,
                      side: THREE.DoubleSide,
                      depthWrite: false
                    });
                    const glowDisc = new THREE.Mesh(new THREE.CircleGeometry(patchRad, 18), glowMat);
                    glowDisc.rotation.x = -Math.PI / 2;
                    const hsPos = new THREE.Vector3(Math.cos(ang) * rad, n.visualRadius * 0.004, Math.sin(ang) * rad);
                    glowDisc.position.copy(hsPos);
                    glowDisc.renderOrder = 6;
                    hotspotGroup.add(glowDisc);
                    blueprintHotspots.push({
                      label: (hs.localizedName || hs.signalType).toUpperCase(),
                      isTritium,
                      localPos: hsPos
                    });

                    const rimMat = new THREE.MeshBasicMaterial({
                      color: rimColor,
                      transparent: true,
                      opacity: 0.86,
                      blending: THREE.AdditiveBlending,
                      side: THREE.DoubleSide,
                      depthWrite: false
                    });
                    const rimRing = new THREE.Mesh(new THREE.RingGeometry(patchRad * 0.72, patchRad * 0.96, 20), rimMat);
                    rimRing.rotation.x = -Math.PI / 2;
                    rimRing.position.set(Math.cos(ang) * rad, n.visualRadius * 0.006, Math.sin(ang) * rad);
                    rimRing.renderOrder = 7;
                    hotspotGroup.add(rimRing);

                    placed++;
                  }
                }
                tiltGroup.add(hotspotGroup);
              }

              // Analytical ring shadow cast onto the sunlit hemisphere of the host planet
              const pShadowMat = createPlanetRingShadowMaterial(rTex, rIn, rOut);
              pShadowMat.uniforms.uDayNight.value = showDayNightRef.current ? 1.0 : 0.0;
              planetShadowMats.push(pShadowMat);
              const pShadowMesh = new THREE.Mesh(
                new THREE.SphereGeometry(n.visualRadius * (1.005 + rIdx * 0.0006), planetSegW, planetSegH),
                pShadowMat
              );
              if (planetOblate > 0) pShadowMesh.scale.set(1, oblateScaleY, 1);
              tiltGroup.add(pShadowMesh);
            });

            // Analytic Cassini-style Ringshine: sunlit icy/rocky rings softly bounce indirect light onto
            // the host planet's dark nightside hemisphere (with a dark notch behind midnight where the planet shadows its own rings!)
            const hasIcyRing = truePlanetRings.some(r => /icy/i.test(r.ringClass || ''));
            const hasMetalRing = truePlanetRings.some(r => /metal/i.test(r.ringClass || ''));
            const ringShineCol = new THREE.Color(hasIcyRing ? 0xcce4ff : hasMetalRing ? 0xd8cdb8 : 0xc7b194);
            const ringShineAmp = hasIcyRing ? 0.145 : hasMetalRing ? 0.095 : 0.075;
            const ringShineMat = new THREE.ShaderMaterial({
              uniforms: {
                uSunDirLocal: { value: new THREE.Vector3(1, 0, 0) },
                uRingColor: { value: ringShineCol },
                uRingAmp: { value: ringShineAmp },
                uDayNight: { value: showDayNightRef.current ? 1.0 : 0.0 }
              },
              vertexShader: `
                varying vec3 vLocalNormal;
                void main() {
                  vLocalNormal = normalize(normal);
                  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
              `,
              fragmentShader: `
                uniform vec3 uSunDirLocal;
                uniform vec3 uRingColor;
                uniform float uRingAmp;
                uniform float uDayNight;
                varying vec3 vLocalNormal;
                void main() {
                  if (uDayNight < 0.05) discard;
                  vec3 N = normalize(vLocalNormal);
                  vec3 L = normalize(uSunDirLocal);
                  float nightMask = smoothstep(0.16, -0.34, dot(N, L)) * uDayNight;
                  if (nightMask < 0.003) discard;
                  // Mid-latitudes see the widest sunlit ring solid angle; equator sees rings edge-on; planet shadow carves midnight notch
                  float absLat = abs(N.y);
                  float ringVis = pow(absLat, 0.72) * (1.0 - absLat * 0.32);
                  // Brighter on the hemisphere facing the sunlit side of the ring plane
                  float sunTiltBoost = 0.65 + 0.35 * smoothstep(-0.25, 0.35, sign(N.y) * L.y);
                  vec2 nXZ = normalize(N.xz + vec2(1e-5));
                  vec2 lXZ = normalize(L.xz + vec2(1e-5));
                  float midnightNotch = 1.0 - 0.58 * pow(max(0.0, dot(nXZ, -lXZ)), 4.0);
                  float bounce = ringVis * sunTiltBoost * midnightNotch * nightMask * uRingAmp;
                  if (bounce < 0.002) discard;
                  gl_FragColor = vec4(uRingColor * bounce, clamp(bounce, 0.0, 0.26));
                }
              `,
              transparent: true,
              blending: THREE.AdditiveBlending,
              depthWrite: false
            });
            planetShadowMats.push(ringShineMat);
            const ringShineMesh = new THREE.Mesh(
              new THREE.SphereGeometry(n.visualRadius * 1.0075, Math.max(28, Math.floor(planetSegW * 0.75)), Math.max(18, Math.floor(planetSegH * 0.75))),
              ringShineMat
            );
            if (planetOblate > 0) ringShineMesh.scale.set(1, oblateScaleY, 1);
            ringShineMesh.renderOrder = 3;
            tiltGroup.add(ringShineMesh);

            tiltGroup.userData.ringBlueprintMeta = {
              rings: blueprintRingBands,
              hotspots: blueprintHotspots
            };

            ringShadowRigs.push({
              bodyId: n.body.bodyId,
              pivot,
              tiltGroup,
              visualRadius: n.visualRadius,
              ringMats: ringShaderMats,
              planetShadowMats
            });
          }

          // Tidally Locked Visualization: mounted on tiltGroup (independent of Prime Meridian calibration!)
          // so the amber terminator meridian & sub-parent lock axis always track the host body.
          let tidalOverlayGroup: THREE.Group | undefined;
          if (n.body.tidalLock === true && n.aDisplay > 0.01) {
            tidalOverlayGroup = new THREE.Group();
            tidalOverlayGroup.userData.hideInPlate = true;
            const termR = n.visualRadius * 1.045;
            const termPts: THREE.Vector3[] = [];
            for (let k = 0; k <= 48; k++) {
              const ang = (k / 48) * Math.PI * 2;
              termPts.push(new THREE.Vector3(0, Math.cos(ang) * termR, Math.sin(ang) * termR));
            }
            const termLine = new THREE.Line(
              new THREE.BufferGeometry().setFromPoints(termPts),
              new THREE.LineBasicMaterial({
                color: 0xf59e0b,
                transparent: true,
                opacity: 0.46,
                depthWrite: false
              })
            );
            tidalOverlayGroup.add(termLine);

            // Sub-parent hemisphere lock reticle on +X face (scales cleanly down to tiny 1:1 moons!)
            const lockInR = isOneToOneMode ? Math.max(0.0004, n.visualRadius * 0.14) : Math.max(0.08, n.visualRadius * 0.14);
            const lockOutR = isOneToOneMode ? Math.max(0.0007, n.visualRadius * 0.22) : Math.max(0.13, n.visualRadius * 0.22);
            const lockReticle = new THREE.Mesh(
              new THREE.RingGeometry(lockInR, lockOutR, 24),
              new THREE.MeshBasicMaterial({
                color: 0xfbbf24,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.85,
                depthWrite: false
              })
            );
            lockReticle.position.set(n.visualRadius * 1.055, 0, 0);
            lockReticle.rotation.y = Math.PI / 2;
            tidalOverlayGroup.add(lockReticle);

            // Short tidal-axis pointer tick directed along +X toward the gravitational parent
            const axisPts = [
              new THREE.Vector3(n.visualRadius * 1.06, 0, 0),
              new THREE.Vector3(n.visualRadius * 1.65, 0, 0)
            ];
            const axisRay = new THREE.Line(
              new THREE.BufferGeometry().setFromPoints(axisPts),
              new THREE.LineBasicMaterial({
                color: 0xfbbf24,
                transparent: true,
                opacity: 0.55,
                depthWrite: false
              })
            );
            tidalOverlayGroup.add(axisRay);
            tiltGroup.add(tidalOverlayGroup);
          }

          spinMesh = sphere;
          tiltGroup.userData.tidalOverlayGroup = tidalOverlayGroup;
        }

        tiltGroup.add(spinMesh);

        // Attach 3D holographic wireframe shell + chromatic desync ghost for smart-built / desynced bodies
        let holoShellMat: THREE.MeshBasicMaterial | undefined;
        let ghostMesh: THREE.Mesh | undefined;
        let ghostMat: THREE.MeshBasicMaterial | undefined;
        if (glitchLevel >= 1) {
          const shellR = n.body.category === 'Barycenter' ? 0.78 : n.visualRadius * 1.13;
          holoShellMat = new THREE.MeshBasicMaterial({
            color: holoColor,
            wireframe: true,
            transparent: true,
            opacity: glitchLevel === 2 ? 0.34 : 0.2,
            blending: THREE.AdditiveBlending,
            depthWrite: false
          });
          const holoShell = new THREE.Mesh(
            new THREE.IcosahedronGeometry(shellR, 1),
            holoShellMat
          );
          holoShell.userData.hideInPlate = true;
          tiltGroup.add(holoShell);

          if (glitchLevel === 2) {
            ghostMat = new THREE.MeshBasicMaterial({
              color: 0xff2e4c,
              wireframe: true,
              transparent: true,
              opacity: 0.0,
              blending: THREE.AdditiveBlending,
              depthWrite: false
            });
            ghostMesh = new THREE.Mesh(
              new THREE.IcosahedronGeometry(shellR * 1.07, 1),
              ghostMat
            );
            ghostMesh.visible = false;
            ghostMesh.userData.hideInPlate = true;
            tiltGroup.add(ghostMesh);
          }
        }

        const glitchSeed = ((n.body.bodyId + 1) * 1.6180339 + (systemAddress % 97) * 0.13) % 10;
        const safeRotPeriod = Math.abs(n.rotPeriodSec) >= 0.01 ? n.rotPeriodSec : 86400;
        const spinOmega = (Math.PI * 2) / safeRotPeriod;
        const isTidallyLocked = n.body.category === 'Planet' && n.body.tidalLock === true && n.aDisplay > 0.01;
        const initSimEpochSec = Date.now() / 1000 + warpOffsetSecRef.current;
        const savedCal = solarCalMapRef.current[`${systemAddress}:${n.body.bodyId}`];
        const calOffsetRad = savedCal ? savedCal.offsetRad : 0;
        const initSpinAngle = computeBaseSpinRad(n, initSimEpochSec) + calOffsetRad;
        spinMesh.rotation.y = initSpinAngle;
        animatedNodes.push({
          node: n,
          pivot,
          tiltGroup,
          spinMesh,
          tidalOverlayGroup: tiltGroup.userData.tidalOverlayGroup as THREE.Group | undefined,
          spinAngle: initSpinAngle,
          spinOmega,
          calOffsetRad,
          lastMeanAnomaly: n.meanAnomaly0Rad,
          isTidallyLocked,
          glitchLevel,
          glitchSeed,
          holoShellMat,
          ghostMesh,
          ghostMat,
          orbitMat,
          baseOrbitOpacity
        });

        // In TRUE 1:1 scale, sub-pixel bodies become microscopic specks across AU distances.
        // Mount a subtle photometric star-glint sprite that fades IN at long range and vanishes seamlessly on close approach!
        if (isOneToOneMode && n.body.category !== 'Barycenter') {
          const isSt = n.body.category === 'Star';
          const glintCol = isSt ? getStarColor(n.body.subType) : getPlanetColor(n.body.subType);
          const spMat = new THREE.SpriteMaterial({
            map: getOpticalGlintTexture(),
            color: new THREE.Color(glintCol).lerp(new THREE.Color(0xffffff), isSt ? 0.55 : 0.35),
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false
          });
          const sp = new THREE.Sprite(spMat);
          sp.renderOrder = 16;
          sp.visible = false;
          pivot.add(sp);
          oneToOneBeacons.push({
            pivot,
            sprite: sp,
            mat: spMat,
            visualRadius: n.visualRadius,
            isStar: isSt
          });
        }

        if (n.children.length > 0) {
          if (n.body.category === 'Barycenter') {
            // In Frontier's Cobra Engine, an inner binary pair (k0, k1) orbits the barycenter's own frame,
            // while outer circumbinary children (e.g., BC 1..N) orbit inside the primary inner component k0's orbital frame!
            const orbitalKids = n.children
              .filter(ch => (ch.body.semiMajorAxis ?? 0) > 0)
              .sort((a, b) => (a.body.semiMajorAxis ?? 0) - (b.body.semiMajorAxis ?? 0) || a.body.bodyId - b.body.bodyId);
            const hasInnerPair =
              orbitalKids.length >= 2 &&
              Math.abs((orbitalKids[0].body.orbitalInclination ?? 0) - (orbitalKids[1].body.orbitalInclination ?? 0)) < 0.1 &&
              Math.abs((orbitalKids[0].body.ascendingNode ?? 0) - (orbitalKids[1].body.ascendingNode ?? 0)) < 0.1;

            if (hasInnerPair) {
              const k0 = orbitalKids[0];
              const k1 = orbitalKids[1];
              const innerPair: KeplerNode[] = [];
              const outerChildren: KeplerNode[] = [];
              for (const ch of n.children) {
                if (ch.body.bodyId === k0.body.bodyId || ch.body.bodyId === k1.body.bodyId) {
                  innerPair.push(ch);
                } else {
                  outerChildren.push(ch);
                }
              }
              if (innerPair.length > 0) {
                buildMeshes(innerPair, pivot, nodeExtent, activeHostStarId, localExtent);
              }
              if (outerChildren.length > 0) {
                const cbAsc = new THREE.Group();
                cbAsc.rotation.y = -k0.ascRad;
                pivot.add(cbAsc);
                const cbInc = new THREE.Group();
                cbInc.rotation.x = -k0.incRad;
                cbAsc.add(cbInc);
                const cbPeri = new THREE.Group();
                cbPeri.rotation.y = -k0.periRad;
                cbInc.add(cbPeri);
                buildMeshes(outerChildren, cbPeri, nodeExtent, activeHostStarId, localExtent);
              }
            } else {
              buildMeshes(n.children, pivot, nodeExtent, activeHostStarId, localExtent);
            }
          } else {
            // Planets & Stars: mount moons/planets inside tiltGroup so they orbit in the parent's AxialTilt equatorial plane!
            buildMeshes(
              n.children,
              tiltGroup,
              nodeExtent,
              activeHostStarId,
              isStar ? 0 : localExtent
            );
          }
        }
      }
    };

    buildMeshes(roots, scene, 0, null, 0);

    // Place all bodies at their initial orbital positions once so we can measure exact
    // 3D sub-system extents (including circumbinary BC planets) AND wide-binary light cutoffs!
    const initLayoutEpochSec = Date.now() / 1000 + warpOffsetSecRef.current;
    for (const a of animatedNodes) {
      if (a.node.aDisplay > 0.01) {
        const meanMotion = (Math.PI * 2) / a.node.periodSec;
        const M = a.node.meanAnomaly0Rad + meanMotion * (initLayoutEpochSec - a.node.scannedAtSec);
        const E = solveKeplerEquation(M, a.node.e);
        positionOnKeplerOrbit(a.node.aDisplay, a.node.e, E, tmpPt);
        a.pivot.position.copy(tmpPt);
      }
    }
    scene.updateMatrixWorld(true);

    // Compute TRUE full sub-system center & bounding extent for every star (handling BOTH direct
    // planetary orbits around Star A/B/C AND circumbinary sub-systems like B/C + BC 1..N around a Barycenter!)
    const subSystemCenterMap = new Map<number, number>();
    const nodeByBodyId = new Map<number, (typeof animatedNodes)[0]>();
    const worldPosByBodyId = new Map<number, THREE.Vector3>();
    for (const a of animatedNodes) {
      nodeByBodyId.set(a.node.body.bodyId, a);
      worldPosByBodyId.set(a.node.body.bodyId, a.pivot.getWorldPosition(new THREE.Vector3()));
    }

    for (const starBody of starsInSystem) {
      const sId = starBody.bodyId;
      let centerId = sId;

      // If this star orbits a non-root Barycenter that ALSO directly parents circumbinary planets (e.g. BC 1),
      // center the sub-system on that Barycenter so both paired stars AND all circumbinary planets fit cleanly!
      if (starBody.parentBodyId !== null && starBody.parentBodyId !== undefined) {
        const pEntry = nodeByBodyId.get(starBody.parentBodyId);
        if (pEntry && pEntry.node.body.category === 'Barycenter') {
          const isRootBary = pEntry.node.body.parentBodyId === null || pEntry.node.body.parentBodyId === undefined;
          const hasDirectPlanets = pEntry.node.children.some(ch => ch.body.category === 'Planet');
          const hasOnlyLocalPair = pEntry.node.children.filter(ch => ch.body.category === 'Star').length <= 2;
          if (hasDirectPlanets && (!isRootBary || hasOnlyLocalPair)) {
            centerId = pEntry.node.body.bodyId;
          }
        }
      }
      subSystemCenterMap.set(sId, centerId);

      const centerWp = worldPosByBodyId.get(centerId);
      if (!centerWp) continue;

      let fullExt = starExtentMap.get(sId) ?? Math.max(14, (nodeByBodyId.get(sId)?.node.visualRadius ?? 2.5) * 4);

      for (const a of animatedNodes) {
        const b = a.node.body;
        const belongsToStar =
          hostStarByBodyId.get(b.bodyId) === sId ||
          (centerId !== sId && b.parentBodyId === centerId && (b.category === 'Star' || b.category === 'Planet'));
        if (!belongsToStar) continue;

        const bWp = worldPosByBodyId.get(b.bodyId);
        if (bWp) {
          const directDist = centerWp.distanceTo(bWp) + a.node.visualRadius;
          if (directDist > fullExt) fullExt = directDist;
        }
        // Include full orbital apoapsis for bodies orbiting this sub-system center (so the full ellipse always fits!)
        if (b.parentBodyId === centerId || b.parentBodyId === sId) {
          const apo = a.node.aDisplay * (1 + a.node.e) + a.node.visualRadius;
          if (apo > fullExt) fullExt = apo;
          // Also account for moons orbiting this planet
          for (const ch of a.node.children) {
            if (ch.body.category === 'Planet') {
              const moonReach = apo + ch.aDisplay * (1 + ch.e) + ch.visualRadius;
              if (moonReach > fullExt) fullExt = moonReach;
            }
          }
        }
      }
      starExtentMap.set(sId, fullExt);
    }
    subSystemCenterMapRef.current = subSystemCenterMap;

    // Distance-aware Multi-Star Luminance Scoping:
    // For wide sub-systems separated beyond a star's real physical daylight reach (~22 √L AU),
    // clamp each star's PointLight.distance strictly to its own sub-system so distant companion stars
    // never wash out the nightside of another star's planets! (Close binaries still share dual-color light.)
    if (luminousStarPivots.length >= 2) {
      const realPosLsMap = computeRealTimePositionsLs(bodies, initLayoutEpochSec);
      const starScenePos = new Map<number, THREE.Vector3>();
      for (const sp of luminousStarPivots) {
        starScenePos.set(sp.bodyId, worldPosByBodyId.get(sp.bodyId) ?? sp.pivot.getWorldPosition(new THREE.Vector3()));
      }

      for (const sp of luminousStarPivots) {
        const myScene = starScenePos.get(sp.bodyId)!;
        const myRealLs = realPosLsMap.get(sp.bodyId);
        const myBody = bodies.find(b => b.bodyId === sp.bodyId);
        const daylightReachAu = Math.max(12, 22 * Math.sqrt(Math.max(0.01, sp.lumSolar)));

        let nearestWideSceneDist = Infinity;
        for (const other of luminousStarPivots) {
          if (other.bodyId === sp.bodyId) continue;
          const otherScene = starScenePos.get(other.bodyId)!;
          const otherRealLs = realPosLsMap.get(other.bodyId);
          const otherBody = bodies.find(b => b.bodyId === other.bodyId);

          let dAu = 0;
          if (myRealLs && otherRealLs) {
            dAu = (myRealLs.distanceTo(otherRealLs) * LS_METERS) / AU_METERS;
          }
          if (dAu < 0.01 && myBody?.distanceFromArrivalLS !== null && myBody?.distanceFromArrivalLS !== undefined &&
              otherBody?.distanceFromArrivalLS !== null && otherBody?.distanceFromArrivalLS !== undefined) {
            dAu = (Math.abs(myBody.distanceFromArrivalLS - otherBody.distanceFromArrivalLS) * LS_METERS) / AU_METERS;
          }

          if (dAu > daylightReachAu) {
            const dScene = myScene.distanceTo(otherScene);
            if (dScene > 1 && dScene < nearestWideSceneDist) {
              nearestWideSceneDist = dScene;
            }
          }
        }

        if (Number.isFinite(nearestWideSceneDist)) {
          const ownExtent = starExtentMap.get(sp.bodyId) ?? 18;
          const maxCleanCut = Math.max(ownExtent * 1.18, nearestWideSceneDist * 0.68);
          const scopedRange = Math.max(18, Math.min(ownExtent * 1.65, maxCleanCut));
          sp.light.distance = scopedRange;
          sp.light.decay = 0.22;
          // Restore full local star intensity since its light is isolated to its own sub-system
          sp.lightEntry.realIntensity = sp.fullIntensity;
          sp.light.intensity = showDayNightRef.current ? sp.fullIntensity : sp.fullIntensity * 0.32;
        }
      }
    }

    // Fallback central illumination if an incomplete archive system has no Star body scanned yet
    const hasLuminousStar = starLights.some(s => s.isLuminousStar);
    if (!hasLuminousStar && starLights.length === 0) {
      const fallbackLight = new THREE.PointLight(0xffffff, showDayNightRef.current ? 3.0 : 1.0, 0, 0.12);
      scene.add(fallbackLight);
      starLights.push({ light: fallbackLight, realIntensity: 3.0, isLuminousStar: true });
    }
    const realAmbientIntensity = !hasLuminousStar && starLights.length > 0 ? 0.18 : 0.085;
    if (showDayNightRef.current) {
      ambientLight.intensity = realAmbientIntensity;
    }
    lightingRigRef.current = {
      ambient: ambientLight,
      realAmbientIntensity,
      starLights: starLights.map(({ light, realIntensity }) => ({ light, realIntensity }))
    };
    planetSurfaceRigMapRef.current = planetSurfaceRigMap;
    // Immediately queue 4K (4096×2048) background Web Worker streaming if a planet is already focused on mount
    const mountHeroId = surfaceTelemetryRef.current.engaged && surfaceBodyIdRef.current !== null
      ? surfaceBodyIdRef.current
      : selectedBodyId;
    if (mountHeroId !== null) {
      const initRig = planetSurfaceRigMap.get(mountHeroId);
      if (initRig && !initRig.isUltra && initRig.body.category === 'Planet') {
        const hit4k = getCached4KPlanetTextures(systemAddress, initRig.body, initRig.insolationEarth);
        if (hit4k) {
          initRig.mat.map = hit4k.map;
          initRig.mat.normalMap = hit4k.normalMap ?? null;
          initRig.mat.roughnessMap = hit4k.roughnessMap ?? null;
          initRig.mat.emissiveMap = hit4k.emissiveMap ?? null;
          initRig.mat.needsUpdate = true;
          if (initRig.cloudMat && hit4k.cloudMap) {
            initRig.cloudMat.map = hit4k.cloudMap;
            initRig.cloudMat.needsUpdate = true;
          }
          if (initRig.cloudShadowMat && hit4k.cloudMap) {
            initRig.cloudShadowMat.uniforms.uCloudMap.value = hit4k.cloudMap;
          }
          initRig.isUltra = true;
        } else {
          window.setTimeout(() => {
            if (planetSurfaceRigMapRef.current !== planetSurfaceRigMap || initRig.isUltra) return;
            void getProceduralBodyTexturesWorker4K(
              systemAddress,
              initRig.body,
              initRig.insolationEarth,
              () => planetSurfaceRigMapRef.current !== planetSurfaceRigMap
            ).then(uhd4k => {
              if (!uhd4k || planetSurfaceRigMapRef.current !== planetSurfaceRigMap || initRig.isUltra) return;
              initRig.mat.map = uhd4k.map;
              initRig.mat.normalMap = uhd4k.normalMap ?? null;
              initRig.mat.roughnessMap = uhd4k.roughnessMap ?? null;
              initRig.mat.emissiveMap = uhd4k.emissiveMap ?? null;
              initRig.mat.needsUpdate = true;
              if (initRig.cloudMat && uhd4k.cloudMap) {
                initRig.cloudMat.map = uhd4k.cloudMap;
                initRig.cloudMat.needsUpdate = true;
              }
              if (initRig.cloudShadowMat && uhd4k.cloudMap) {
                initRig.cloudShadowMat.uniforms.uCloudMap.value = uhd4k.cloudMap;
              }
              initRig.isUltra = true;
            });
          }, 550);
        }
      }
    }

    // Whole-System Background Hero Texture Streamer (respects Graphics Settings!)
    let bg4kSweepCancelled = false;
    const bg4kSweepTimer = window.setTimeout(() => {
      const gCfg = graphicsPrefsRef.current;
      if (
        bg4kSweepCancelled ||
        planetSurfaceRigMapRef.current !== planetSurfaceRigMap ||
        !gCfg.backgroundSystemStreaming ||
        gCfg.bg4kWorkers <= 0
      ) {
        return;
      }
      const priorityScore = (b: BodyRecord): number => {
        const st = (b.subType ?? '').toLowerCase();
        let s = 0;
        if (st.includes('earthlike')) s += 1000;
        else if (st.includes('water world')) s += 850;
        else if (st.includes('ammonia')) s += 800;
        if (b.terraformState) s += 500;
        if ((b.rings?.length ?? 0) > 0) s += 350;
        if (st.includes('gas giant') || st.includes('water giant')) s += 280;
        if (b.landable) s += 140;
        s += Math.min(200, Math.log10(Math.max(100_000, b.radius ?? 1_000_000)) * 25);
        return s;
      };
      // Stream top VIP bodies straight into GPU VRAM (up to heroVramCacheLimit), and pre-bake overflow worlds
      // in mega-systems (e.g. 173-body Bleia Dryiae XJ-R e4-1!) directly into the 4 GB SysRAM offload tier!
      const maxBgPlanets = Math.min(200, Math.max(gCfg.heroVramCacheLimit, planetSurfaceRigMap.size));
      const candidates = Array.from(planetSurfaceRigMap.values())
        .filter(r => r.body.category === 'Planet')
        .sort((a, b) => priorityScore(b.body) - priorityScore(a.body))
        .slice(0, maxBgPlanets);

      void (async () => {
        for (const rig of candidates) {
          if (bg4kSweepCancelled || planetSurfaceRigMapRef.current !== planetSurfaceRigMap) break;
          if (!graphicsPrefsRef.current.backgroundSystemStreaming || graphicsPrefsRef.current.bg4kWorkers <= 0) break;
          if (rig.isUltra) continue;
          const uhd4k = await getProceduralBodyTexturesWorker4K(
            systemAddress,
            rig.body,
            rig.insolationEarth,
            () => bg4kSweepCancelled || planetSurfaceRigMapRef.current !== planetSurfaceRigMap || rig.isUltra,
            'bg4k'
          );
          if (bg4kSweepCancelled || planetSurfaceRigMapRef.current !== planetSurfaceRigMap) break;
          if (uhd4k && !rig.isUltra) {
            rig.mat.map = uhd4k.map;
            rig.mat.normalMap = uhd4k.normalMap ?? null;
            rig.mat.roughnessMap = uhd4k.roughnessMap ?? null;
            rig.mat.emissiveMap = uhd4k.emissiveMap ?? null;
            rig.mat.needsUpdate = true;
            if (rig.cloudMat && uhd4k.cloudMap) {
              rig.cloudMat.map = uhd4k.cloudMap;
              rig.cloudMat.needsUpdate = true;
            }
            if (rig.cloudShadowMat && uhd4k.cloudMap) {
              rig.cloudShadowMat.uniforms.uCloudMap.value = uhd4k.cloudMap;
            }
            rig.isUltra = true;
          }
          await new Promise(r => window.setTimeout(r, 90));
        }
      })();
    }, 1400);

    // 3D Space Stations (Coriolis/Orbis), Fleet Carriers & Planetary Surface Ports
    const stationMarkers: {
      station: StationRecord;
      mesh: THREE.Object3D;
      orbitPivot?: THREE.Group;
      orbitAngle: number;
      orbitOmega: number;
      selfRotOmega: number;
    }[] = [];
    const primaryStarEntry = animatedNodes.find(a => a.node.body.category === 'Star') ?? animatedNodes[0];
    const stationInitEpochSec = Date.now() / 1000 + warpOffsetSecRef.current;

    stations.forEach((st, idx) => {
      let host =
        st.bodyId !== null && st.bodyId !== undefined
          ? animatedNodes.find(a => a.node.body.bodyId === st.bodyId)
          : undefined;

      if (!host && st.bodyName) {
        const bn = st.bodyName.trim().toLowerCase();
        host = animatedNodes.find(
          a =>
            a.node.body.name.toLowerCase() === bn ||
            a.node.body.displayName.toLowerCase() === bn
        );
      }

      if (!host && st.distanceFromArrivalLS !== null && st.distanceFromArrivalLS !== undefined && st.distanceFromArrivalLS > 0) {
        let bestDist = Infinity;
        for (const a of animatedNodes) {
          if (a.node.body.category !== 'Planet') continue;
          const d = a.node.body.distanceFromArrivalLS;
          if (d === null || d === undefined) continue;
          const diff = Math.abs(d - st.distanceFromArrivalLS);
          if (diff < bestDist && diff <= Math.max(20, st.distanceFromArrivalLS * 0.04)) {
            bestDist = diff;
            host = a;
          }
        }
      }

      // Never glue a planetary surface settlement onto a Star!
      if (!host) {
        if (st.category === 'Planetary') return;
        host = primaryStarEntry;
      }
      if (!host || (st.category === 'Planetary' && host.node.body.category === 'Star')) return;

      const hostR = host.node.visualRadius;
      if (st.category === 'Planetary') {
        // Anchored surface beacon on the planet/moon at exact Lat/Lon (scales proportionally in TRUE 1:1!)
        const latRad = ((st.latitude ?? 30) * Math.PI) / 180;
        const lonRad = ((st.longitude ?? idx * 60) * Math.PI) / 180;
        const beaconScale = isOneToOneMode ? Math.max(0.002, hostR * 0.26) : 1.0;
        const rSurf = isOneToOneMode ? hostR * 1.02 : hostR + 0.22;
        const beacon = new THREE.Group();
        beacon.userData.hideInPlate = true;
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(0.28, 0.56, 4),
          new THREE.MeshBasicMaterial({ color: 0x34d399 })
        );
        cone.position.y = 0.28;
        beacon.add(cone);
        const halo = new THREE.Mesh(
          new THREE.RingGeometry(0.32, 0.48, 20),
          new THREE.MeshBasicMaterial({ color: 0x6ee7b7, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
        );
        halo.rotation.x = Math.PI / 2;
        beacon.add(halo);
        beacon.scale.setScalar(beaconScale);

        const pos = new THREE.Vector3(
          rSurf * Math.cos(latRad) * Math.cos(lonRad),
          rSurf * Math.sin(latRad),
          -rSurf * Math.cos(latRad) * Math.sin(lonRad)
        );
        beacon.position.copy(pos);
        beacon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos.clone().normalize());
        host.spinMesh.add(beacon);
        stationMarkers.push({ station: st, mesh: beacon, orbitAngle: 0, orbitOmega: 0, selfRotOmega: 0 });
      } else {
        const isCarrier = st.category === 'Carrier';
        const orbitR = isOneToOneMode
          ? Math.max(0.006, hostR * ((isCarrier ? 2.25 : 1.65) + (idx % 3) * 0.35))
          : hostR + (isCarrier ? 2.6 : 1.85) + (idx % 3) * 0.75;
        const craftScale = isOneToOneMode ? Math.max(0.002, Math.min(1.0, hostR * 0.32)) : 1.0;
        const orbitPivot = new THREE.Group();
        orbitPivot.rotation.z = isCarrier ? 0.14 : -0.08;
        host.pivot.add(orbitPivot);

        // Subtle orbital station / carrier track ring
        const trackPts: THREE.Vector3[] = [];
        for (let k = 0; k <= 48; k++) {
          const a = (k / 48) * Math.PI * 2;
          trackPts.push(new THREE.Vector3(Math.cos(a) * orbitR, 0, Math.sin(a) * orbitR));
        }
        orbitPivot.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(trackPts),
            new THREE.LineBasicMaterial({
              color: isCarrier ? 0x22d3ee : 0xfbbf24,
              transparent: true,
              opacity: 0.38
            })
          )
        );

        const craft = new THREE.Group();
        craft.position.set(orbitR, 0, 0);
        craft.scale.setScalar(craftScale);
        if (isCarrier) {
          // Drake-Class Fleet Carrier elongated hull + crimson flight-deck beacon (oriented bow-first along orbital tangent)
          const hull = new THREE.Mesh(
            new THREE.BoxGeometry(0.95, 0.24, 0.36),
            new THREE.MeshBasicMaterial({ color: 0x22d3ee })
          );
          const bridge = new THREE.Mesh(
            new THREE.BoxGeometry(0.28, 0.32, 0.24),
            new THREE.MeshBasicMaterial({ color: 0xff2e4c })
          );
          bridge.position.set(-0.24, 0.18, 0);
          craft.add(hull, bridge);
          craft.rotation.y = Math.PI / 2;
        } else {
          // Coriolis / Orbis Starport glowing amber octahedron
          const portMesh = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.42, 0),
            new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
          );
          const wire = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.48, 0),
            new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.65 })
          );
          craft.add(portMesh, wire);
        }

        const orbitPeriodSec = computeStationOrbitPeriodSec(host.node.body, st, idx);
        const orbitOmega = (Math.PI * 2) / orbitPeriodSec;
        const selfRotPeriodSec = computeStationSelfRotPeriodSec(st);
        const selfRotOmega = selfRotPeriodSec > 0 ? (Math.PI * 2) / selfRotPeriodSec : 0;
        const baseAngle = idx * 2.1 + (isCarrier ? 1.1 : 0.4);
        const initOrbitAngle = baseAngle + orbitOmega * (stationInitEpochSec % orbitPeriodSec);
        orbitPivot.rotation.y = initOrbitAngle;

        orbitPivot.add(craft);
        stationMarkers.push({
          station: st,
          mesh: craft,
          orbitPivot,
          orbitAngle: initOrbitAngle,
          orbitOmega,
          selfRotOmega
        });
      }
    });

    // Finalize dominant TRUE WORLD-SPACE orbital plane normals (accounting for nested Star B/C parent inclination!)
    const worldSysPlaneSum = new THREE.Vector3(0, 0, 0);
    const worldStarPlaneSum = new Map<number, THREE.Vector3>();
    const tmpPlaneQuat = new THREE.Quaternion();
    const tmpWorldNormal = new THREE.Vector3();
    for (const a of animatedNodes) {
      if (a.node.aDisplay <= 0.4) continue;
      const planeCarrier = a.pivot.parent ?? a.pivot;
      planeCarrier.getWorldQuaternion(tmpPlaneQuat);
      tmpWorldNormal.set(0, 1, 0).applyQuaternion(tmpPlaneQuat).normalize();
      if (tmpWorldNormal.y < 0) tmpWorldNormal.negate();
      const weight = Math.max(1, a.node.aDisplay);
      worldSysPlaneSum.addScaledVector(tmpWorldNormal, weight);
      const hId = hostStarByBodyId.get(a.node.body.bodyId);
      if (hId !== undefined) {
        let s = worldStarPlaneSum.get(hId);
        if (!s) {
          s = new THREE.Vector3(0, 0, 0);
          worldStarPlaneSum.set(hId, s);
        }
        s.addScaledVector(tmpWorldNormal, weight);
      }
    }
    // Ensure every star (even one with only a Goldilocks zone or belt so far) has its true world plane normal
    for (const starBody of starsInSystem) {
      if (!worldStarPlaneSum.has(starBody.bodyId)) {
        const sEntry = nodeByBodyId.get(starBody.bodyId);
        if (sEntry) {
          sEntry.pivot.getWorldQuaternion(tmpPlaneQuat);
          tmpWorldNormal.set(0, 1, 0).applyQuaternion(tmpPlaneQuat).normalize();
          if (tmpWorldNormal.y < 0) tmpWorldNormal.negate();
          worldStarPlaneSum.set(starBody.bodyId, tmpWorldNormal.clone());
        }
      }
    }
    if (worldSysPlaneSum.lengthSq() > 1e-6) {
      systemPlaneNormalRef.current.copy(worldSysPlaneSum).normalize();
    } else if (sysPlaneSum.lengthSq() > 1e-6) {
      systemPlaneNormalRef.current.copy(sysPlaneSum).normalize();
    } else {
      systemPlaneNormalRef.current.set(0, 1, 0);
    }
    starExtentMapRef.current = starExtentMap;
    const normMap = new Map<number, THREE.Vector3>();
    worldStarPlaneSum.forEach((v, k) => {
      normMap.set(k, v.lengthSq() > 1e-6 ? v.clone().normalize() : new THREE.Vector3(0, 1, 0));
    });
    starPlaneNormalMapRef.current = normMap;

    // Exact 3D perspective-projection framing distance: projects a circular orbital disc of world normal `n`
    // onto screen-right (R), screen-up (U), AND depth toward the camera (F) so the closer near edge of tilted
    // orbits NEVER spills off the bottom of the screen behind the toolbar!
    const computeFitDistanceForExtent = (extent: number, planeNormal?: THREE.Vector3) => {
      const vFovRad = (camera.fov * Math.PI) / 180;
      const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * Math.max(0.65, camera.aspect));
      const p = camRef.current.desiredPitch;
      const y = camRef.current.desiredYaw;
      const n = planeNormal ?? systemPlaneNormalRef.current;
      const cosP = Math.cos(p);
      const sinP = Math.sin(p);
      const cosY = Math.cos(y);
      const sinY = Math.sin(y);
      // Camera basis: F = (cosP*sinY, sinP, cosP*cosY), R = (cosY, 0, -sinY), U = (-sinP*sinY, cosP, -sinP*cosY)
      const dotF = n.x * (cosP * sinY) + n.y * sinP + n.z * (cosP * cosY);
      const dotR = n.x * cosY - n.z * sinY;
      const dotU = -n.x * (sinP * sinY) + n.y * cosP - n.z * (sinP * cosY);
      const projX = Math.sqrt(Math.max(0.24, 1 - dotR * dotR));
      const projY = Math.sqrt(Math.max(0.30, 1 - dotU * dotU));
      const projZ = Math.sqrt(Math.max(0, 1 - dotF * dotF));
      // Perspective frustum inclusion: near edge sits at (D - extent * projZ), so add `+ projZ` to D!
      const hDist = extent * ((projX * 1.12) / Math.tan(hFovRad / 2) + projZ * 0.45);
      const vDist = extent * ((projY * 1.20) / Math.tan(vFovRad / 2) + projZ);
      const minFit = isOneToOneMode ? Math.max(0.25, extent * 1.6) : 20;
      const maxFit = isOneToOneMode ? 3_500_000 : 120000;
      return Math.max(minFit, Math.min(maxFit, Math.max(hDist, vDist)));
    };
    const computeFitDistance = () =>
      Math.max(isOneToOneMode ? 12 : 30, computeFitDistanceForExtent(maxSystemExtent, systemPlaneNormalRef.current));
    fitDistRef.current = computeFitDistance();
    if (cameraModeRef.current === 'fit_system' && !manualZoomRef.current && !plateCaptureRef.current?.active) {
      camRef.current.desiredTarget.set(0, 0, 0);
      applyAntiEdgeOnFraming(systemPlaneNormalRef.current);
      camRef.current.desiredDist = computeFitDistance();
    } else if (
      cameraModeRef.current === 'fit_star' &&
      focusedStarIdRef.current !== null &&
      !manualZoomRef.current &&
      !plateCaptureRef.current?.active
    ) {
      const fNorm = starPlaneNormalMapRef.current.get(focusedStarIdRef.current);
      applyAntiEdgeOnFraming(fNorm);
    }

    // Mouse controls
    let isDragging = false;
    let dragDist = 0;
    let prevX = 0;
    let prevY = 0;
    const dom = renderer.domElement;

    const onDown = (e: MouseEvent) => { isDragging = true; dragDist = 0; prevX = e.clientX; prevY = e.clientY; };
    const onUp = () => { isDragging = false; };
    const onMove = (e: MouseEvent) => {
      if (!isDragging || plateCaptureRef.current?.active) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      dragDist += Math.abs(dx) + Math.abs(dy);
      if (dragDist > 4 && cameraModeRef.current === 'surface_focus') {
        manualSurfaceOrbitRef.current = true;
      }
      camRef.current.desiredYaw -= dx * 0.006;
      camRef.current.desiredPitch = Math.max(-1.42, Math.min(1.45, camRef.current.desiredPitch + dy * 0.006));
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (plateCaptureRef.current?.active) return;
      manualZoomRef.current = true;
      const minDist = isOneToOneMode ? 0.004 : 3.2;
      const maxDist = isOneToOneMode ? 4_000_000 : 120000;
      const step = isOneToOneMode ? (e.deltaY > 0 ? 1.24 : 0.80) : (e.deltaY > 0 ? 1.15 : 0.87);
      camRef.current.desiredDist = Math.max(minDist, Math.min(maxDist, camRef.current.desiredDist * step));
    };
    const onClick = (e: MouseEvent) => {
      if (dragDist > 5) return;
      const rect = dom.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const wp = new THREE.Vector3();
      let bestId: number | null = null;
      let bestVisualR = 1.4;
      let bestD = 24;
      for (const a of animatedNodes) {
        a.pivot.getWorldPosition(wp).project(camera);
        if (wp.z > 1) continue;
        const sx = (wp.x * 0.5 + 0.5) * rect.width;
        const sy = (-wp.y * 0.5 + 0.5) * rect.height;
        const d = Math.hypot(sx - mx, sy - my);
        if (d < bestD) { bestD = d; bestId = a.node.body.bodyId; bestVisualR = a.node.visualRadius; }
      }
      if (bestId !== null) {
        clearHighValueCooldown();
        // Lock prevSelectedBodyIdRef BEFORE calling onSelectRef so Effect #3 never yanks a manual click back out to fit_star!
        prevSelectedBodyIdRef.current = bestId;
        const clickedHostStarId = hostStarByBodyId.get(bestId) ?? null;
        if (clickedHostStarId !== null) {
          focusedStarIdRef.current = clickedHostStarId;
          setFocusedStarIdUi(clickedHostStarId);
        }
        cameraModeRef.current = 'focus_body';
        manualZoomRef.current = false;
        setCameraModeUi('focus_body');
        snapSpotCheckCamRef.current = true;
        onSelectRef.current(bestId);
      }
    };

    dom.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('mousemove', onMove);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('click', onClick);

    // Lazy screen-space render target for real-time Black Hole gravitational lensing (0 cost in non-BH systems!)
    let bhRenderTarget: THREE.WebGLRenderTarget | null = null;
    const bloomPipeline = new HdrOpticalBloomPipeline();
    const bhDrawBufSize = new THREE.Vector2();
    const bhWorldPos = new THREE.Vector3();
    const bhNdcPos = new THREE.Vector3();

    const ensureBhRenderTarget = () => {
      renderer!.getDrawingBufferSize(bhDrawBufSize);
      const w = Math.max(2, Math.floor(bhDrawBufSize.x));
      const h = Math.max(2, Math.floor(bhDrawBufSize.y));
      if (!bhRenderTarget) {
        bhRenderTarget = new THREE.WebGLRenderTarget(w, h, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat,
          type: renderer!.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType
        });
      } else if (bhRenderTarget.width !== w || bhRenderTarget.height !== h) {
        bhRenderTarget.setSize(w, h);
      }
      return { rt: bhRenderTarget, w, h };
    };

    const drawSizeTmp = new THREE.Vector2();
    const renderSceneWithLensing = () => {
      // Camera-Relative Floating Origin (computed in JS Float64 before WebGL Float32 upload!):
      // Eliminates IEEE-754 float32 GPU vertex quantization on 12 km Neutron Stars / Black Holes / moons
      // orbiting thousands of AU away from the system barycenter in TRUE 1:1 scale!
      const shiftOrigin = isOneToOneMode && camRef.current.target.lengthSq() > 1e-2;
      const ox = shiftOrigin ? camRef.current.target.x : 0;
      const oy = shiftOrigin ? camRef.current.target.y : 0;
      const oz = shiftOrigin ? camRef.current.target.z : 0;
      // Keep the celestial skybox centered on the camera at clean float32 scale (vertex shaders pin z strictly < 1.0!)
      const skyRadius = Math.max(1500, Math.min(20000, camera.far * 0.04));
      renderer!.getDrawingBufferSize(drawSizeTmp);
      const drawW = Math.max(2, Math.floor(drawSizeTmp.x));
      const drawH = Math.max(2, Math.floor(drawSizeTmp.y));
      bgStarMat.uniforms.uPixelScale.value = Math.max(0.85, drawH / 1080);
      bgStarfield.scale.setScalar(skyRadius);
      bgStarfield.position.set(camera.position.x, camera.position.y, camera.position.z);
      const applyOriginUniformOffset = (dx: number, dy: number, dz: number) => {
        for (const rig of ringShadowRigs) {
          for (const rm of rig.ringMats) {
            (rm.uniforms.uStarPos.value as THREE.Vector3).x += dx;
            (rm.uniforms.uStarPos.value as THREE.Vector3).y += dy;
            (rm.uniforms.uStarPos.value as THREE.Vector3).z += dz;
            (rm.uniforms.uPlanetCenter.value as THREE.Vector3).x += dx;
            (rm.uniforms.uPlanetCenter.value as THREE.Vector3).y += dy;
            (rm.uniforms.uPlanetCenter.value as THREE.Vector3).z += dz;
          }
        }
        for (const rig of lunarEclipseRigs) {
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).x += dx;
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).y += dy;
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).z += dz;
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).x += dx;
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).y += dy;
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).z += dz;
        }
        for (const rig of moonShadowRigs) {
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).x += dx;
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).y += dy;
          (rig.mat.uniforms.uStarPos.value as THREE.Vector3).z += dz;
          const cnt = (rig.mat.uniforms.uMoonCount.value as number) || 0;
          const uArr = rig.mat.uniforms.uMoons.value as THREE.Vector4[];
          for (let mi = 0; mi < cnt; mi++) {
            uArr[mi].x += dx;
            uArr[mi].y += dy;
            uArr[mi].z += dz;
          }
        }
        for (const rig of planetShineRigs) {
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).x += dx;
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).y += dy;
          (rig.mat.uniforms.uParentPos.value as THREE.Vector3).z += dz;
        }
      };

      if (shiftOrigin) {
        scene.position.set(-ox, -oy, -oz);
        camera.position.set(camera.position.x - ox, camera.position.y - oy, camera.position.z - oz);
        applyOriginUniformOffset(-ox, -oy, -oz);
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
      } else {
        bgStarfield.updateMatrixWorld(true);
      }

      const useBloom = showOpticalBloomRef.current;

      try {
        if (blackHoleRigs.length === 0) {
          if (useBloom) {
            const sceneRt = bloomPipeline.beginScenePass(renderer!, drawW, drawH);
            renderer!.setRenderTarget(sceneRt);
            renderer!.clear();
            renderer!.render(scene, camera);
            bloomPipeline.finishAndComposite(renderer!, 0.34, 0.18);
          } else {
            renderer!.render(scene, camera);
          }
          return;
        }

        const { rt, w, h } = ensureBhRenderTarget();
        // Stateless visibility snapshot: read pivot visibility (for portrait photobomber culling) — NEVER latch
        // lensMesh.visible onto its previous frame state, or panning away for 1 frame permanently kills the lens!
        const pivotShownList: boolean[] = [];
        for (const bh of blackHoleRigs) {
          pivotShownList.push(bh.pivot.visible);
          bh.coreMesh.visible = false;
          bh.lensMesh.visible = false;
        }

        // Pass 1: capture real background scene (starfield, orbits, planets, companion stars) for lensing refraction.
        // Temporarily hide foreground ship & UI selection reticle during Pass 1 so they are never smeared into uSceneTex!
        const prevShipOrbitVis = shipOrbitGroup.visible;
        const prevTransitVis = transitShip.visible;
        const prevSelRingVis = selRing.visible;
        shipOrbitGroup.visible = false;
        transitShip.visible = false;
        selRing.visible = false;
        renderer!.setRenderTarget(rt);
        renderer!.clear();
        renderer!.render(scene, camera);
        renderer!.setRenderTarget(null);
        shipOrbitGroup.visible = prevShipOrbitVis;
        transitShip.visible = prevTransitVis;
        selRing.visible = prevSelRingVis;

        // Pass 2: position each 2-triangle camera-facing lensing quad and draw final gravitationally lensed frame
        const tanHalfFov = Math.tan(((camera.fov * Math.PI) / 180) * 0.5);
        const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        for (let i = 0; i < blackHoleRigs.length; i++) {
          const bh = blackHoleRigs[i];
          const pivotShown = pivotShownList[i];

          bh.pivot.getWorldPosition(bhWorldPos);
          const dist = camera.position.distanceTo(bhWorldPos);
          bhNdcPos.copy(bhWorldPos).project(camera);
          const inFront = bhNdcPos.z < 1.0 && bhNdcPos.z > -1.0 && dist > bh.shadowRadius * 0.08;

          const showLens = pivotShown && inFront;
          bh.lensMesh.visible = showLens;
          bh.coreMesh.visible = pivotShown && !showLens;
          if (showLens) {
            const uCenter = bhNdcPos.x * 0.5 + 0.5;
            const vCenter = bhNdcPos.y * 0.5 + 0.5;
            const screenRadUv = Math.min(0.32, (bh.shadowRadius / Math.max(0.004, dist * tanHalfFov)) * 0.5);
            bh.lensMat.uniforms.uSceneTex.value = rt.texture;
            bh.lensMat.uniforms.uResolution.value.set(w, h);
            bh.lensMat.uniforms.uBhCenterUv.value.set(uCenter, vCenter);
            bh.lensMat.uniforms.uBhRadiusUv.value = screenRadUv;
            bh.lensMat.uniforms.uAspect.value = camera.aspect;
            bh.lensMat.uniforms.uTime.value = realClockSec;
            bh.lensMat.uniforms.uHasAccretionDisk.value =
              showAstroInteractionsRef.current && bhAccretingIds.has(bh.bodyId) ? 1.0 : 0.0;

            // Orient 2-triangle billboard squarely to camera (zero sphere facets or near-plane clipping at any zoom!)
            bh.lensMesh.quaternion.copy(camera.quaternion);
            const insideEnvelope = dist < bh.lensRadius * 1.45;
            if (insideEnvelope) {
              // Zoomed inside or right against the lensing bubble: render as full-viewport plane safely past camera.near!
              const nearPlaneDist = Math.max(camera.near * 6.0, Math.min(0.25, dist * 0.45));
              bh.lensMesh.position
                .copy(camera.position)
                .addScaledVector(camForward, nearPlaneDist);
              // Account for scene floating-origin offset since lensMesh is a direct child of scene!
              if (shiftOrigin) {
                bh.lensMesh.position.x += ox;
                bh.lensMesh.position.y += oy;
                bh.lensMesh.position.z += oz;
              }
              const halfH = nearPlaneDist * tanHalfFov * 1.12;
              bh.lensMesh.scale.set(halfH * camera.aspect, halfH, 1);
              bh.lensMat.depthTest = false;
            } else {
              // Zoomed out: anchor billboard directly at the Black Hole's 3D world position with normal depth testing
              bh.lensMesh.position.copy(bhWorldPos);
              if (shiftOrigin) {
                bh.lensMesh.position.x += ox;
                bh.lensMesh.position.y += oy;
                bh.lensMesh.position.z += oz;
              }
              const quadScale = bh.lensRadius * 1.28;
              bh.lensMesh.scale.set(quadScale, quadScale, 1);
              bh.lensMat.depthTest = true;
            }
          }
        }

        if (useBloom) {
          const sceneRt = bloomPipeline.beginScenePass(renderer!, drawW, drawH);
          renderer!.setRenderTarget(sceneRt);
          renderer!.clear();
          renderer!.render(scene, camera);
          bloomPipeline.finishAndComposite(renderer!, 0.34, 0.18);
        } else {
          renderer!.render(scene, camera);
        }
      } finally {
        if (shiftOrigin) {
          applyOriginUniformOffset(ox, oy, oz);
          scene.position.set(0, 0, 0);
          bgStarfield.position.set(0, 0, 0);
          camera.position.set(camera.position.x + ox, camera.position.y + oy, camera.position.z + oz);
          scene.updateMatrixWorld(true);
          camera.updateMatrixWorld(true);
        }
      }
    };

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      if (bhRenderTarget) {
        renderer.getDrawingBufferSize(bhDrawBufSize);
        bhRenderTarget.setSize(Math.max(2, Math.floor(bhDrawBufSize.x)), Math.max(2, Math.floor(bhDrawBufSize.y)));
      }
      fitDistRef.current = computeFitDistance();
      if (cameraModeRef.current === 'fit_system' && !manualZoomRef.current) {
        camRef.current.desiredDist = fitDistRef.current;
      }
    };
    window.addEventListener('resize', onResize);

    let animId = 0;
    let lastNow = performance.now();
    let prevWallSec = Date.now() / 1000;
    let pausedSimEpochSec: number | null = null;
    let lastSimEpochSec = prevWallSec + warpOffsetSecRef.current;
    let realClockSec = 0;

    // Live per-body Solar Phase / Prime Meridian calibration API (used by bottom SOLAR SYNC popover)
    const tmpPlanetWp = new THREE.Vector3();
    const tmpStarWp = new THREE.Vector3();
    const tmpToStar = new THREE.Vector3();
    const tmpTiltQuatInv = new THREE.Quaternion();

    solarCalApiRef.current = {
      calibratePreset: (bodyId, preset, lonDeg) => {
        const entry = animatedNodes.find(a => a.node.body.bodyId === bodyId);
        if (!entry) return null;
        entry.pivot.getWorldPosition(tmpPlanetWp);
        // Locate dominant illuminating star in world space (respecting sub-system host star & light range cutoffs)
        const hostStarId = hostStarByBodyId.get(bodyId) ?? null;
        let bestScore = -1;
        tmpStarWp.set(0, 0, 0);
        for (const sp of luminousStarPivots) {
          const cand = new THREE.Vector3();
          sp.pivot.getWorldPosition(cand);
          const dist = Math.max(0.5, cand.distanceTo(tmpPlanetWp));
          // Skip wide companion stars whose scoped PointLight doesn't even reach this body
          if (sp.light.distance > 0 && dist > sp.light.distance && sp.bodyId !== hostStarId) continue;
          const rangeFalloff = sp.light.distance > 0
            ? Math.pow(Math.max(0.05, 1 - Math.pow(Math.min(1, dist / sp.light.distance), 4)), 2)
            : 1;
          const hostBoost = sp.bodyId === hostStarId ? 4.0 : 1.0;
          const score = (sp.lumSolar * rangeFalloff * hostBoost) / Math.pow(dist, sp.light.decay || 0.12);
          if (score > bestScore) {
            bestScore = score;
            tmpStarWp.copy(cand);
          }
        }
        tmpToStar.subVectors(tmpStarWp, tmpPlanetWp);
        if (tmpToStar.lengthSq() < 1e-6) return null;
        tmpToStar.normalize();
        entry.tiltGroup.getWorldQuaternion(tmpTiltQuatInv).invert();
        tmpToStar.applyQuaternion(tmpTiltQuatInv);
        // Equatorial azimuth in tiltGroup local frame where local +X points toward the star
        const starAzimuth = Math.atan2(-tmpToStar.z, tmpToStar.x);
        const lonRad = lonDeg * DEG2RAD;
        const dir = entry.node.rotPeriodSec < 0 ? -1 : 1;
        let targetTheta = starAzimuth - lonRad;
        if (preset === 'night') targetTheta += Math.PI;
        else if (preset === 'dawn') targetTheta -= dir * (Math.PI / 2);
        else if (preset === 'dusk') targetTheta += dir * (Math.PI / 2);

        const rawTheta = computeBaseSpinRad(entry.node, lastSimEpochSec);
        const newOffset = wrapRadPi(targetTheta - rawTheta);
        entry.calOffsetRad = newOffset;
        entry.spinAngle = rawTheta + newOffset;
        entry.spinMesh.rotation.y = entry.spinAngle;
        return newOffset;
      },
      nudge: (bodyId, deltaDeg) => {
        const entry = animatedNodes.find(a => a.node.body.bodyId === bodyId);
        if (!entry) return null;
        const newOffset = wrapRadPi(entry.calOffsetRad + deltaDeg * DEG2RAD);
        entry.calOffsetRad = newOffset;
        const rawTheta = computeBaseSpinRad(entry.node, lastSimEpochSec);
        entry.spinAngle = rawTheta + newOffset;
        entry.spinMesh.rotation.y = entry.spinAngle;
        return newOffset;
      },
      reset: (bodyId) => {
        const entry = animatedNodes.find(a => a.node.body.bodyId === bodyId);
        if (!entry) return;
        entry.calOffsetRad = 0;
        const rawTheta = computeBaseSpinRad(entry.node, lastSimEpochSec);
        entry.spinAngle = rawTheta;
        entry.spinMesh.rotation.y = rawTheta;
      },
      getSolarEphemeris: (bodyId, latDeg, lonDeg) => {
        const entry = animatedNodes.find(a => a.node.body.bodyId === bodyId);
        if (!entry) return null;
        entry.pivot.getWorldPosition(tmpPlanetWp);
        const hostStarId = hostStarByBodyId.get(bodyId) ?? null;
        let bestScore = -1;
        tmpStarWp.set(0, 0, 0);
        for (const sp of luminousStarPivots) {
          const cand = new THREE.Vector3();
          sp.pivot.getWorldPosition(cand);
          const dist = Math.max(0.5, cand.distanceTo(tmpPlanetWp));
          if (sp.light.distance > 0 && dist > sp.light.distance && sp.bodyId !== hostStarId) continue;
          const hostBoost = sp.bodyId === hostStarId ? 4.0 : 1.0;
          const score = (sp.lumSolar * hostBoost) / Math.pow(dist, sp.light.decay || 0.12);
          if (score > bestScore) {
            bestScore = score;
            tmpStarWp.copy(cand);
          }
        }
        tmpToStar.subVectors(tmpStarWp, tmpPlanetWp);
        if (tmpToStar.lengthSq() < 1e-6) return null;
        tmpToStar.normalize();
        // Transform star direction into spinMesh local frame to read exact live sub-solar (Lat, Lon)!
        entry.spinMesh.getWorldQuaternion(tmpTiltQuatInv).invert();
        tmpToStar.applyQuaternion(tmpTiltQuatInv);
        const subSolarLatDeg = Math.asin(Math.max(-1, Math.min(1, tmpToStar.y))) * (180 / Math.PI);
        const subSolarLonDeg = Math.atan2(-tmpToStar.z, tmpToStar.x) * (180 / Math.PI);
        return computeSurfaceSolarEphemeris(
          latDeg,
          lonDeg,
          subSolarLatDeg,
          subSolarLonDeg,
          entry.node.rotPeriodSec,
          entry.isTidallyLocked
        );
      }
    };
    const wp = new THREE.Vector3();
    const selWp = new THREE.Vector3();
    const originWp = new THREE.Vector3();
    const targetWp = new THREE.Vector3();
    const dssWp = new THREE.Vector3();
    const surfaceWp = new THREE.Vector3();
    const focusedStarWp = new THREE.Vector3();
    const midWp = new THREE.Vector3();
    const routeCenterWp = new THREE.Vector3();
    const pingWp = new THREE.Vector3();
    const pingDirWp = new THREE.Vector3();
    const pmOriginWp = new THREE.Vector3();
    const northPoleWp = new THREE.Vector3();
    const tmpGratCenterWp = new THREE.Vector3();
    const tmpGratDir = new THREE.Vector3();
    const tmpCamVec = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    // Live Lat/Lon Surface Radar Ping + Tactical Wireframe Graticule (attached dynamically during surface_focus)
    const radarGroup = new THREE.Group();
    radarGroup.visible = false;
    radarGroup.userData.hideInPlate = true;
    const radarDotMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
    const radarDot = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), radarDotMat);
    radarDot.position.y = 0.04;
    const radarPinMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
    const radarPin = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8), radarPinMat);
    radarPin.position.y = 0.2;
    const radarRing1Mat = new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false });
    const radarRing1 = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.16, 32), radarRing1Mat);
    radarRing1.rotation.x = Math.PI / 2;
    radarRing1.position.y = 0.03;
    const radarRing2Mat = new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.7, depthWrite: false });
    const radarRing2 = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.15, 32), radarRing2Mat);
    radarRing2.rotation.x = Math.PI / 2;
    radarRing2.position.y = 0.032;
    const radarHeadingPivot = new THREE.Group();
    const radarHeadingArrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.16, 4),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    radarHeadingArrow.rotation.x = -Math.PI / 2;
    radarHeadingArrow.position.set(0, 0.05, -0.22);
    radarHeadingPivot.add(radarHeadingArrow);
    radarGroup.add(radarDot, radarPin, radarRing1, radarRing2, radarHeadingPivot);

    // Tactical Lat/Lon Graticule Sphere (unit radius — scaled to active planet radius)
    const graticuleGroup = new THREE.Group();
    graticuleGroup.visible = false;
    graticuleGroup.userData.hideInPlate = true;
    const gratMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.22, depthWrite: false });
    const eqMat = new THREE.LineBasicMaterial({ color: 0xff2e4c, transparent: true, opacity: 0.45, depthWrite: false });
    const pmMat = new THREE.LineBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.82, depthWrite: false });
    const poleMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.78, depthWrite: false });
    for (const latDeg of [-60, -30, 0, 30, 60]) {
      const lr = (latDeg * Math.PI) / 180;
      const r = Math.cos(lr) * 1.022;
      const y = Math.sin(lr) * 1.022;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      }
      graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), latDeg === 0 ? eqMat : gratMat));
    }
    // Highlighted Gold Prime Meridian (0° lon half-arc: South Pole -> (0°, 0°) -> North Pole)
    {
      const pmPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 32; i++) {
        const lat = -Math.PI / 2 + (i / 32) * Math.PI;
        pmPts.push(new THREE.Vector3(Math.cos(lat) * 1.025, Math.sin(lat) * 1.025, 0));
      }
      graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pmPts), pmMat));
      // Anti-meridian (180° lon half-arc) in subtle cyan so 0° PM stands out unmistakably
      const antiPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 32; i++) {
        const lat = -Math.PI / 2 + (i / 32) * Math.PI;
        antiPts.push(new THREE.Vector3(-Math.cos(lat) * 1.022, Math.sin(lat) * 1.022, 0));
      }
      graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(antiPts), gratMat));
    }
    for (let lonDeg = 30; lonDeg < 180; lonDeg += 30) {
      const lr = (lonDeg * Math.PI) / 180;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const c = Math.cos(a) * 1.022;
        const s = Math.sin(a) * 1.022;
        pts.push(new THREE.Vector3(c * Math.cos(lr), s, c * Math.sin(lr)));
      }
      graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gratMat));
    }
    // (0° lat, 0° lon) Prime Meridian Origin Diamond + North Pole Axis Tick
    const pmOriginMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.026, 0),
      new THREE.MeshBasicMaterial({ color: 0xfde047 })
    );
    pmOriginMarker.position.set(1.028, 0, 0);
    graticuleGroup.add(pmOriginMarker);
    const northPoleTick = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 1.022, 0),
        new THREE.Vector3(0, 1.13, 0)
      ]),
      poleMat
    );
    const northPoleTip = new THREE.Mesh(
      new THREE.SphereGeometry(0.016, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc })
    );
    northPoleTip.position.set(0, 1.13, 0);
    graticuleGroup.add(northPoleTick, northPoleTip);
    let attachedSurfaceBodyId: number | null = null;
    let attachedGraticuleBodyId: number | null = null;

    // Live First-Principles Astrophysical Phenomena Rig (Roche accretion disks & streams,
    // tidal teardrops, W UMa contact bridges, colliding-wind bow shocks, spider pulsars & cometary planet tails!)
    const animatedByBodyId = new Map<number, (typeof animatedNodes)[number]>();
    for (const an of animatedNodes) {
      animatedByBodyId.set(an.node.body.bodyId, an);
    }
    const detectedInteractions = detectAstrophysicalInteractions(bodies);
    const bhAccretingIds = new Set<number>(
      detectedInteractions
        .filter(x => x.kind === 'roche_overflow' || x.kind === 'wind_fed_accretion')
        .map(x => x.primaryId)
    );
    const astroEscapePlanetIds = new Set<number>(
      detectedInteractions
        .filter(x => x.kind === 'atmospheric_escape')
        .map(x => x.secondaryId)
    );
    const interactionRig = buildAstrophysicalInteractionRig(detectedInteractions);
    interactionRig.group.visible = showAstroInteractionsRef.current;
    scene.add(interactionRig.group);
    let genesisRig: GenesisOverlayRig | null = null;
    let genesisRigForecast: typeof genesisForecastRef.current | null = null;
    const getInteractionBodyWorldPos = (bid: number, out: THREE.Vector3): boolean => {
      const an = animatedByBodyId.get(bid);
      if (!an) return false;
      an.pivot.getWorldPosition(out);
      return true;
    };
    const getInteractionBodyVisualRadius = (bid: number): number => {
      const an = animatedByBodyId.get(bid);
      return an ? an.node.visualRadius : 0.5;
    };
    const tmpVelNext = new THREE.Vector3();
    const tmpVelCur = new THREE.Vector3();
    const tmpOrbParentQ = new THREE.Quaternion();
    const getInteractionOrbitalFrame = (
      bid: number,
      velOut: THREE.Vector3,
      normalOut: THREE.Vector3
    ): boolean => {
      const an = animatedByBodyId.get(bid);
      if (!an || an.node.aDisplay <= 0.01) return false;
      const eCur = solveKeplerEquation(an.lastMeanAnomaly, an.node.e);
      const eNext = solveKeplerEquation(an.lastMeanAnomaly + 0.02, an.node.e);
      positionOnKeplerOrbit(an.node.aDisplay, an.node.e, eCur, tmpVelCur);
      positionOnKeplerOrbit(an.node.aDisplay, an.node.e, eNext, tmpVelNext);
      velOut.subVectors(tmpVelNext, tmpVelCur);
      if (velOut.lengthSq() < 1e-8) return false;
      velOut.normalize();
      normalOut.set(0, 1, 0);
      if (an.pivot.parent) {
        an.pivot.parent.getWorldQuaternion(tmpOrbParentQ);
        velOut.applyQuaternion(tmpOrbParentQ).normalize();
        normalOut.applyQuaternion(tmpOrbParentQ).normalize();
      }
      return true;
    };

    let lastLabelHtml = '';
    const framePacer = createFramePacer();
    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      if (document.hidden) {
        lastNow = now;
        return;
      }
      // Honor 30/60/120/165 FPS cap or Smart Auto-FPS ladder (always run full speed during active 1s plate captures!)
      const effectiveFpsCap = getEffectiveTargetFps(graphicsPrefsRef.current.targetFps, now);
      if (!plateCaptureRef.current?.active && !framePacer.shouldRender(effectiveFpsCap, now)) {
        return;
      }
      reportRenderedFrame(now);
      const dtSec = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      realClockSec += dtSec;

      const wallNowSec = Date.now() / 1000;
      const wallDtSec = Math.max(0, Math.min(0.25, wallNowSec - prevWallSec));
      prevWallSec = wallNowSec;

      let simEpochSec: number;
      let dtSimSec: number;
      if (simConfigRef.current.paused) {
        if (pausedSimEpochSec === null) {
          pausedSimEpochSec = wallNowSec + warpOffsetSecRef.current;
        }
        warpOffsetSecRef.current = pausedSimEpochSec - wallNowSec;
        simEpochSec = pausedSimEpochSec;
        dtSimSec = 0;
      } else {
        pausedSimEpochSec = null;
        if (simConfigRef.current.mult > 1) {
          warpOffsetSecRef.current += dtSec * (simConfigRef.current.mult - 1);
        }
        simEpochSec = wallNowSec + warpOffsetSecRef.current;
        dtSimSec = simConfigRef.current.mult === 1 ? wallDtSec : dtSec * simConfigRef.current.mult;
      }

      const warpOffsetSec = warpOffsetSecRef.current;
      lastSimEpochSec = simEpochSec;
      if (simDaysRef.current) {
        if (simConfigRef.current.paused) {
          const utcDate = new Date(simEpochSec * 1000);
          const hh = String(utcDate.getUTCHours()).padStart(2, '0');
          const mm = String(utcDate.getUTCMinutes()).padStart(2, '0');
          const ss = String(utcDate.getUTCSeconds()).padStart(2, '0');
          simDaysRef.current.textContent = `❚❚ ${hh}:${mm}:${ss}Z`;
          simDaysRef.current.style.color = '#fbbf24';
        } else if (simConfigRef.current.mult === 1 && Math.abs(warpOffsetSec) < 60) {
          const utcDate = new Date(simEpochSec * 1000);
          const hh = String(utcDate.getUTCHours()).padStart(2, '0');
          const mm = String(utcDate.getUTCMinutes()).padStart(2, '0');
          const ss = String(utcDate.getUTCSeconds()).padStart(2, '0');
          simDaysRef.current.textContent = `● LIVE ${hh}:${mm}:${ss}Z`;
          simDaysRef.current.style.color = '#34d399';
        } else {
          simDaysRef.current.textContent = `${warpOffsetSec >= 0 ? '+' : ''}${(warpOffsetSec / 86400).toFixed(1)}d`;
          simDaysRef.current.style.color = '#d4d4d8';
        }
      }

      let foundSelected = false;
      let foundOrigin = false;
      let foundTarget = false;
      let foundDss = false;
      let foundAnchor = false;
      let foundSurface = false;
      let foundFocusedStar = false;
      let surfaceSpinObj: THREE.Object3D | null = null;
      let selectedSpinObj: THREE.Object3D | null = null;
      let selectedIsPlanet = false;
      let selectedVisualR = 1.4;
      let selectedIsBary = false;
      let originVisualR = 1.4;
      let targetVisualR = 1.4;
      let dssVisualR = 1.4;
      let anchorVisualR = 1.4;
      let anchorIsStar = false;
      let anchorExoticStar: ReturnType<typeof classifyExoticStar> = null;
      let surfaceVisualR = 1.2;
      const tr = transitRef.current;
      const activeDssId = dssBodyIdRef.current;
      const activeAnchorId = shipAnchorBodyIdRef.current;
      const activeSurfaceId = surfaceBodyIdRef.current;
      const activeFocusedStarId = focusedStarIdRef.current;
      const activeFocusCenterId =
        activeFocusedStarId !== null
          ? (subSystemCenterMapRef.current.get(activeFocusedStarId) ?? activeFocusedStarId)
          : null;

      for (const a of animatedNodes) {
        const { node, pivot, spinMesh, glitchLevel, glitchSeed, holoShellMat, ghostMesh, ghostMat, orbitMat, baseOrbitOpacity } = a;
        let currentM = node.meanAnomaly0Rad;
        if (node.aDisplay > 0.01) {
          const meanMotion = (Math.PI * 2) / node.periodSec;
          // Exact real-time ephemeris: M(t) = M0 + n * (simEpochSec - T0_scan)
          const bodyElapsedSec = simEpochSec - node.scannedAtSec;
          currentM = node.meanAnomaly0Rad + meanMotion * bodyElapsedSec;
          const E = solveKeplerEquation(currentM, node.e);
          positionOnKeplerOrbit(node.aDisplay, node.e, E, tmpPt);
          pivot.position.copy(tmpPt);
        }
        a.lastMeanAnomaly = currentM;
        if (node.body.category !== 'Barycenter') {
          if (a.isTidallyLocked && a.tidalOverlayGroup) {
            // Keep tidal-lock terminator & golden sub-parent reticle glued strictly to the host star!
            const tidalBase = Math.PI + currentM;
            a.tidalOverlayGroup.rotation.y = tidalBase;
            a.pivot.getWorldPosition(tmpPlanetWp);
            const camRatio = camera.position.distanceTo(tmpPlanetWp) / Math.max(0.005, node.visualRadius);
            a.tidalOverlayGroup.visible = node.body.bodyId === selectedRef.current || camRatio < 18;
          }
          if (simConfigRef.current.mult === 1) {
            // UGT 3300-anchored inertial real-time rotation (zero drift, respects saved solar phase calibration!)
            a.spinAngle = computeBaseSpinRad(node, simEpochSec) + a.calOffsetRad;
            spinMesh.rotation.y = a.spinAngle;
          } else if (dtSimSec > 0) {
            // High time-warp smooth visual spin with anti-strobe cap
            const rawSpinStep = a.spinOmega * dtSimSec;
            const spinStep = Math.sign(rawSpinStep) * Math.min(Math.abs(rawSpinStep), 4.5 * dtSec);
            a.spinAngle += spinStep;
            spinMesh.rotation.y = a.spinAngle;
          }
        }

        // Sci-fi holographic shimmer & periodic desync glitch bursts for estimated / desynced bodies
        if (glitchLevel >= 1) {
          const t = realClockSec + glitchSeed;
          if (glitchLevel === 1) {
            if (holoShellMat) {
              holoShellMat.opacity = 0.14 + 0.09 * Math.sin(t * 2.4);
            }
          } else {
            // Periodic ~150ms holo-desync glitch burst every ~2.9s, uniquely phased per body
            const cycle = t % 2.9;
            const inBurst = cycle < 0.15 || (cycle > 0.24 && cycle < 0.30);
            if (inBurst) {
              const jitterAmp = Math.max(0.08, node.visualRadius * 0.16);
              const jx = Math.sin(t * 97.3) * jitterAmp;
              const jy = Math.cos(t * 131.7) * jitterAmp * 0.45;
              const jz = Math.sin(t * 73.1) * jitterAmp;
              spinMesh.position.set(jx, jy, jz);
              if (holoShellMat) holoShellMat.opacity = 0.58;
              if (ghostMesh && ghostMat) {
                ghostMesh.visible = true;
                ghostMesh.position.set(-jx * 1.45, jy * 0.8, -jz * 1.45);
                ghostMat.opacity = 0.42;
              }
              if (orbitMat && baseOrbitOpacity !== undefined) {
                orbitMat.opacity = Math.max(0.08, baseOrbitOpacity * (0.35 + 0.65 * Math.abs(Math.sin(t * 89))));
              }
            } else {
              if (spinMesh.position.lengthSq() > 0) spinMesh.position.set(0, 0, 0);
              if (holoShellMat) holoShellMat.opacity = 0.22 + 0.10 * Math.sin(t * 3.1);
              if (ghostMesh) ghostMesh.visible = false;
              if (orbitMat && baseOrbitOpacity !== undefined) orbitMat.opacity = baseOrbitOpacity;
            }
          }
        }
        if (node.body.bodyId === selectedRef.current) {
          pivot.getWorldPosition(selWp);
          selectedVisualR = node.visualRadius;
          selectedIsBary = node.body.category === 'Barycenter';
          selRing.visible = true;
          selRing.position.copy(selWp);
          selRing.quaternion.copy(camera.quaternion);
          const selCamDist = camera.position.distanceTo(selWp);
          const selScale = isOneToOneMode
            ? Math.max(node.visualRadius * 1.08, selCamDist * 0.016)
            : Math.max(1.1, node.visualRadius * 1.06);
          selRing.scale.setScalar(selScale);
          const selCamRatio = selCamDist / Math.max(isOneToOneMode ? 0.001 : 0.25, node.visualRadius);
          selRingMat.opacity = Math.max(0.22, Math.min(0.78, (selCamRatio - 2.5) / 6.5));
          if (cameraModeRef.current === 'focus_body' && !plateCaptureRef.current?.active) {
            camRef.current.desiredTarget.copy(selWp);
            const exFocus = node.body.category === 'Star' ? classifyExoticStar(node.body.subType) : null;
            const bhLensFocusR = bhLensRadiusMap.get(node.body.bodyId) ?? 0;

            if (snapSpotCheckCamRef.current) {
              snapSpotCheckCamRef.current = false;
              const trueRings = (node.body.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
              const hasRing = trueRings.length > 0;
              let ringOuterMult = 2.4;
              if (isOneToOneMode && hasRing && selectedVisualR > 0) {
                const maxRingM = Math.max(...trueRings.map(r => r.outerRad || 0));
                if (maxRingM > 0) {
                  const maxCap = node.body.category === 'Star' ? 14.0 : 6.8;
                  ringOuterMult = Math.max(1.6, Math.min(maxCap, (maxRingM / TRUE_1TO1_METERS_PER_UNIT) / selectedVisualR));
                }
              }
              const ringDist1to1 = hasRing ? selectedVisualR * Math.max(4.6, ringOuterMult * 2.4) : 0;
              const ringDistLog = hasRing ? Math.max(5.5, selectedVisualR * 5.6) : 0;
              const spotDist = isOneToOneMode
                ? (exFocus === 'neutron'
                    ? Math.max(20.0, selectedVisualR * 32.0, ringDist1to1)
                    : exFocus === 'white_dwarf'
                      ? Math.max(6.8, selectedVisualR * 20.5, ringDist1to1)
                      : exFocus === 'black_hole' || exFocus === 'supermassive_bh'
                        ? Math.max(bhLensFocusR * 2.1, 10.5, ringDist1to1)
                        : Math.max(0.008, hasRing ? ringDist1to1 : selectedVisualR * 3.85))
                : (exFocus === 'neutron'
                    ? Math.max(28.0, selectedVisualR * 32.0, ringDistLog)
                    : exFocus === 'white_dwarf'
                      ? Math.max(18.0, selectedVisualR * 20.5, ringDistLog)
                      : exFocus === 'black_hole' || exFocus === 'supermassive_bh'
                        ? Math.max(8.5, selectedVisualR * 6.4, ringDistLog)
                        : Math.max(3.4, hasRing ? ringDistLog : selectedVisualR * 3.85));
              camRef.current.desiredDist = spotDist;

              // Orient planets & moons onto their 3/4 sunlit face so spot checks never land on a dark night hemisphere!
              if (node.body.category === 'Planet') {
                const hostStarId = hostStarByBodyId.get(node.body.bodyId) ?? null;
                let starWp = new THREE.Vector3(0, 0, 0);
                let bestLum = -1;
                for (const sp of luminousStarPivots) {
                  const cPos = new THREE.Vector3();
                  sp.pivot.getWorldPosition(cPos);
                  const d = Math.max(0.5, cPos.distanceTo(selWp));
                  const boost = sp.bodyId === hostStarId ? 5.0 : 1.0;
                  const sc = (sp.lumSolar * boost) / d;
                  if (sc > bestLum) {
                    bestLum = sc;
                    starWp = cPos;
                  }
                }
                const toStar = new THREE.Vector3().subVectors(starWp, selWp);
                if (toStar.lengthSq() > 1e-5) {
                  const idealYaw = Math.atan2(toStar.x, toStar.z) + 0.50;
                  const yawDiff = Math.atan2(
                    Math.sin(idealYaw - camRef.current.desiredYaw),
                    Math.cos(idealYaw - camRef.current.desiredYaw)
                  );
                  camRef.current.desiredYaw += yawDiff;
                }
                camRef.current.desiredPitch = hasRing ? 0.34 : 0.18;
              }
            } else if (!manualZoomRef.current) {
              const focusMult =
                exFocus === 'neutron' ? 32.0 :
                exFocus === 'white_dwarf' ? 20.5 :
                exFocus === 'black_hole' || exFocus === 'supermassive_bh' ? 6.8 : (spotCheckZoomRef.current ? 3.5 : 4.8);
              const minFocusDist = isOneToOneMode
                ? (selectedIsBary
                    ? 1.5
                    : exFocus === 'neutron'
                      ? Math.max(18.0, selectedVisualR * focusMult)
                      : exFocus === 'white_dwarf'
                        ? Math.max(6.2, selectedVisualR * focusMult)
                        : exFocus === 'black_hole' || exFocus === 'supermassive_bh'
                          ? Math.max(bhLensFocusR * 2.55, 11.5)
                          : Math.max(0.008, selectedVisualR * focusMult))
                : (selectedIsBary ? 18 : Math.max(spotCheckZoomRef.current ? 3.2 : 10, selectedVisualR * focusMult));
              if (camRef.current.desiredDist < minFocusDist) {
                camRef.current.desiredDist = minFocusDist;
              }
            }
          }
          selectedSpinObj = spinMesh;
          selectedIsPlanet = node.body.category === 'Planet';
          foundSelected = true;
        }
        if (tr.originId !== null && node.body.bodyId === tr.originId) {
          pivot.getWorldPosition(originWp);
          originVisualR = node.visualRadius;
          foundOrigin = true;
        }
        if (tr.targetId !== null && node.body.bodyId === tr.targetId) {
          pivot.getWorldPosition(targetWp);
          targetVisualR = node.visualRadius;
          foundTarget = true;
        }
        if (activeDssId !== null && node.body.bodyId === activeDssId) {
          pivot.getWorldPosition(dssWp);
          dssVisualR = node.visualRadius;
          foundDss = true;
        }
        if (activeAnchorId !== null && node.body.bodyId === activeAnchorId) {
          pivot.getWorldPosition(anchorWp);
          anchorVisualR = node.visualRadius;
          anchorIsStar = node.body.category === 'Star';
          anchorExoticStar = anchorIsStar ? classifyExoticStar(node.body.subType) : null;
          foundAnchor = true;
        }
        if (activeSurfaceId !== null && node.body.bodyId === activeSurfaceId) {
          pivot.getWorldPosition(surfaceWp);
          surfaceVisualR = node.visualRadius;
          surfaceSpinObj = spinMesh;
          foundSurface = true;
        }
        if (activeFocusCenterId !== null && node.body.bodyId === activeFocusCenterId) {
          pivot.getWorldPosition(focusedStarWp);
          foundFocusedStar = true;
        }
      }

      // Update live 3D Astrophysical Phenomena shaders & orbital attachments
      const showAstroNow = showAstroInteractionsRef.current && detectedInteractions.length > 0;
      interactionRig.group.visible = showAstroNow;
      if (showAstroNow) {
        scene.updateMatrixWorld();
        interactionRig.update(
          realClockSec,
          camera.position,
          getInteractionBodyWorldPos,
          getInteractionBodyVisualRadius,
          getInteractionOrbitalFrame
        );
      }

      // Lazy 3D Planetary Genesis & Formation Forecast Overlay (zero GPU/CPU cost when OFF)
      const showGenesisNow = showGenesisForecastRef.current && !plateCaptureRef.current?.active;
      if (showGenesisNow) {
        if (!genesisRig || genesisRigForecast !== genesisForecastRef.current) {
          if (genesisRig) {
            scene.remove(genesisRig.group);
            genesisRig.dispose();
          }
          genesisRigForecast = genesisForecastRef.current;
          genesisRig = buildGenesisOverlayRig(genesisRigForecast, animatedByBodyId, scaleMode, {
            hideNurseryMarkers: futureEpochMY > 0
          });
          scene.add(genesisRig.group);
        }
        genesisRig.group.visible = true;
        scene.updateMatrixWorld();
        genesisRig.update(realClockSec);
      } else if (genesisRig) {
        genesisRig.group.visible = false;
      }

      // Live In-System Supercruise Transit Route: full course arc + steady looping ship sweep
      if (foundTarget) {
        const pulseScale = 1 + Math.sin(realClockSec * 4.5) * 0.06;
        targetLockRing.visible = true;
        targetLockRing.position.copy(targetWp);
        targetLockRing.quaternion.copy(camera.quaternion);
        targetLockRing.scale.setScalar(Math.max(1.18, targetVisualR * 1.12) * pulseScale);
        targetLockRingMat.color.setHex(tr.arrived ? 0x34d399 : 0x22d3ee);
        const tgtCamRatio = camera.position.distanceTo(targetWp) / Math.max(0.25, targetVisualR);
        targetLockRingMat.opacity = Math.max(0.24, Math.min(0.78, (tgtCamRatio - 2.5) / 6.5));

        if (foundOrigin && !tr.arrived && originWp.distanceToSquared(targetWp) > 0.25) {
          originShipRing.visible = true;
          originShipRing.position.copy(originWp);
          originShipRing.quaternion.copy(camera.quaternion);
          originShipRing.scale.setScalar(Math.max(1.1, originVisualR * 1.15));

          const dist = originWp.distanceTo(targetWp);
          const lift = Math.min(18, Math.max(2.2, dist * 0.16));
          midWp.addVectors(originWp, targetWp).multiplyScalar(0.5);
          midWp.y += lift;

          // Full dashed emerald course arc from origin -> destination
          const posAttr = transitLineGeo.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i <= TRANSIT_SEGS; i++) {
            const t = i / TRANSIT_SEGS;
            const omt = 1 - t;
            const px = omt * omt * originWp.x + 2 * omt * t * midWp.x + t * t * targetWp.x;
            const py = omt * omt * originWp.y + 2 * omt * t * midWp.y + t * t * targetWp.y;
            const pz = omt * omt * originWp.z + 2 * omt * t * midWp.z + t * t * targetWp.z;
            posAttr.setXYZ(i, px, py, pz);
          }
          posAttr.needsUpdate = true;
          transitLine.computeLineDistances();
          transitLine.visible = true;

          // Smooth, steady looping sweep of the 3D Type-10 Defender along the plotted route (~6.7s per pass)
          const loopPhase = (realClockSec * 0.15) % 1;
          const u = 0.04 + loopPhase * 0.92;
          const omu = 1 - u;
          transitShip.position.set(
            omu * omu * originWp.x + 2 * omu * u * midWp.x + u * u * targetWp.x,
            omu * omu * originWp.y + 2 * omu * u * midWp.y + u * u * targetWp.y,
            omu * omu * originWp.z + 2 * omu * u * midWp.z + u * u * targetWp.z
          );
          const uAhead = Math.min(0.995, u + 0.02);
          const omuA = 1 - uAhead;
          shipNextPt.set(
            omuA * omuA * originWp.x + 2 * omuA * uAhead * midWp.x + uAhead * uAhead * targetWp.x,
            omuA * omuA * originWp.y + 2 * omuA * uAhead * midWp.y + uAhead * uAhead * targetWp.y,
            omuA * omuA * originWp.z + 2 * omuA * uAhead * midWp.z + uAhead * uAhead * targetWp.z
          );
          transitShip.lookAt(shipNextPt);
          const transitScale = Math.max(0.55, Math.min(2.4, camRef.current.dist * 0.016));
          transitShip.scale.setScalar(transitScale);
          const plumePulse = 0.85 + Math.sin(realClockSec * 14) * 0.22;
          for (const pl of type10.plumes) pl.scale.set(1, plumePulse, 1);
          transitShip.visible = true;

          // Update fading supercruise exhaust ribbon behind transitShip along its live Bézier arc
          transitContrail.mat.uniforms.uTime.value = realClockSec;
          const tcPos = transitContrail.posArr;
          const trailSpanU = 0.16;
          const tSide = new THREE.Vector3();
          const tTan = new THREE.Vector3();
          const tPrev = new THREE.Vector3();
          const tCur = new THREE.Vector3();
          for (let ti = 0; ti <= TRAIL_SEGS; ti++) {
            const frac = ti / TRAIL_SEGS;
            const ut = Math.max(0.002, u - frac * trailSpanU);
            const om = 1 - ut;
            tCur.set(
              om * om * originWp.x + 2 * om * ut * midWp.x + ut * ut * targetWp.x,
              om * om * originWp.y + 2 * om * ut * midWp.y + ut * ut * targetWp.y,
              om * om * originWp.z + 2 * om * ut * midWp.z + ut * ut * targetWp.z
            );
            const ut2 = Math.max(0, ut - 0.005);
            const om2 = 1 - ut2;
            tPrev.set(
              om2 * om2 * originWp.x + 2 * om2 * ut2 * midWp.x + ut2 * ut2 * targetWp.x,
              om2 * om2 * originWp.y + 2 * om2 * ut2 * midWp.y + ut2 * ut2 * targetWp.y,
              om2 * om2 * originWp.z + 2 * om2 * ut2 * midWp.z + ut2 * ut2 * targetWp.z
            );
            tTan.subVectors(tCur, tPrev).normalize();
            tSide.crossVectors(tTan, upVec);
            if (tSide.lengthSq() < 1e-4) tSide.set(1, 0, 0);
            else tSide.normalize();
            const halfW = transitScale * (0.28 + frac * 0.72);
            const bIdx = ti * 6;
            tcPos[bIdx] = tCur.x - tSide.x * halfW;
            tcPos[bIdx + 1] = tCur.y - tSide.y * halfW;
            tcPos[bIdx + 2] = tCur.z - tSide.z * halfW;
            tcPos[bIdx + 3] = tCur.x + tSide.x * halfW;
            tcPos[bIdx + 4] = tCur.y + tSide.y * halfW;
            tcPos[bIdx + 5] = tCur.z + tSide.z * halfW;
          }
          (transitContrail.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
          transitContrail.mesh.visible = true;
        } else {
          transitLine.visible = false;
          transitShip.visible = false;
          transitContrail.mesh.visible = false;
          originShipRing.visible = false;
        }
      } else {
        transitLine.visible = false;
        transitShip.visible = false;
        transitContrail.mesh.visible = false;
        targetLockRing.visible = false;
        originShipRing.visible = false;
      }

      for (const b of orbitingBelts) {
        b.group.rotation.y = b.baseRot + b.angularSpeed * simEpochSec;
      }

      // Live Suggested DSS Multi-Stop Route Polyline (Origin -> #1 -> #2 -> #3...)
      const dr = dssRouteRef.current;
      const routeStopCoords: { order: number; pos: THREE.Vector3 }[] = [];
      if (dr.show && dr.stopIds.length > 0) {
        const nodePosById = new Map<number, THREE.Vector3>();
        for (const a of animatedNodes) {
          const bid = a.node.body.bodyId;
          if (bid === dr.originId || dr.stopIds.includes(bid)) {
            nodePosById.set(bid, a.pivot.getWorldPosition(new THREE.Vector3()));
          }
        }
        const pts: THREE.Vector3[] = [];
        if (dr.originId !== null && nodePosById.has(dr.originId)) {
          pts.push(nodePosById.get(dr.originId)!);
        }
        dr.stopIds.forEach((sid, idx) => {
          const p = nodePosById.get(sid);
          if (p) {
            pts.push(p);
            routeStopCoords.push({ order: idx + 1, pos: p });
          }
        });
        if (pts.length >= 2) {
          const count = Math.min(MAX_DSS_ROUTE_PTS, pts.length);
          const posAttr = dssRouteGeo.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < count; i++) {
            posAttr.setXYZ(i, pts[i].x, pts[i].y + 0.35, pts[i].z);
          }
          posAttr.needsUpdate = true;
          dssRouteGeo.setDrawRange(0, count);
          dssRouteLine.computeLineDistances();
          dssRouteLine.visible = true;
        } else {
          dssRouteLine.visible = false;
        }
      } else {
        dssRouteLine.visible = false;
      }

      for (const sm of stationMarkers) {
        if (sm.orbitPivot && dtSimSec > 0) {
          const rawOrbStep = sm.orbitOmega * dtSimSec;
          const orbStep = simConfigRef.current.mult === 1
            ? rawOrbStep
            : Math.sign(rawOrbStep) * Math.min(Math.abs(rawOrbStep), 2.4 * dtSec);
          sm.orbitAngle += orbStep;
          sm.orbitPivot.rotation.y = sm.orbitAngle;

          if (sm.selfRotOmega !== 0) {
            const rawSelfStep = sm.selfRotOmega * dtSimSec;
            const selfStep = simConfigRef.current.mult === 1
              ? rawSelfStep
              : Math.sign(rawSelfStep) * Math.min(Math.abs(rawSelfStep), 3.2 * dtSec);
            sm.mesh.rotation.y += selfStep;
          }
        }
      }

      // Update live world-space solar illumination direction & Day/Night twilight uniforms on every atmospheric shader
      const dnVal = showDayNightRef.current ? 1.0 : 0.0;
      const fxPlanetPos = new THREE.Vector3();
      const fxStarPos = new THREE.Vector3();
      const fxBestStarPos = new THREE.Vector3();
      let fxBestStarRadius = 2.0;
      const fxSunDir = new THREE.Vector3();
      const fxTiltInvQ = new THREE.Quaternion();
      const fxSunDirLocal = new THREE.Vector3();

      const resolveDominantStarDir = (bodyId: number, pivotObj: THREE.Group, outPos: THREE.Vector3, outDir: THREE.Vector3) => {
        pivotObj.getWorldPosition(outPos);
        const hostStarId = hostStarByBodyId.get(bodyId) ?? null;
        let bestScore = -1;
        fxBestStarPos.set(0, 0, 0);
        fxBestStarRadius = 2.0;
        for (const sp of luminousStarPivots) {
          sp.pivot.getWorldPosition(fxStarPos);
          const dist = Math.max(0.5, fxStarPos.distanceTo(outPos));
          const boost = sp.bodyId === hostStarId ? 5.0 : 1.0;
          const score = (sp.lumSolar * boost) / (dist * dist);
          if (score > bestScore) {
            bestScore = score;
            fxBestStarPos.copy(fxStarPos);
            fxBestStarRadius = sp.visualRadius;
          }
        }
        outDir.subVectors(fxBestStarPos, outPos);
        if (outDir.lengthSq() > 1e-6) outDir.normalize();
        else outDir.set(1, 0, 0);
      };

      // Dynamic Multi-Star Binary / Trinary Inverse-Square Spectral Illumination:
      // Weighs every reachable star's live incident flux (L_star / d^2) at the active focus target so
      // close binary pairs cast authentic dual-color sunlight (crisp primary day + richer Planck-tinted
      // companion twilight) while distant sub-system stars cleanly drop to zero!
      if (luminousStarPivots.length >= 2 && showDayNightRef.current) {
        const focusTargetPos = camRef.current.target;
        let maxFlux = 0;
        const fluxes: number[] = new Array(luminousStarPivots.length);
        for (let i = 0; i < luminousStarPivots.length; i++) {
          const sp = luminousStarPivots[i];
          sp.pivot.getWorldPosition(fxStarPos);
          const d = Math.max(0.25, fxStarPos.distanceTo(focusTargetPos));
          // Respect wide-binary sub-system range cutoffs so distant stars stay isolated to their own planets
          if (sp.light.distance > 0 && d > sp.light.distance * 1.15) {
            fluxes[i] = 0;
            continue;
          }
          const f = sp.lumSolar / (d * d);
          fluxes[i] = f;
          if (f > maxFlux) maxFlux = f;
        }
        if (maxFlux > 0) {
          for (let i = 0; i < luminousStarPivots.length; i++) {
            const sp = luminousStarPivots[i];
            const f = fluxes[i];
            if (f <= 0) {
              sp.light.intensity = sp.lightEntry.realIntensity;
              sp.light.color.copy(sp.color);
              continue;
            }
            const rel = f / maxFlux;
            const weight = rel >= 0.999 ? 1.0 : rel < 0.008 ? 0.0 : Math.min(0.94, Math.pow(rel, 0.65));
            sp.light.intensity = sp.fullIntensity * weight;
            // Secondary companion suns retain richer Planck spectral saturation for genuine binary dual-tinted skies!
            if (rel < 0.85) {
              sp.light.color.copy(sp.color).lerp(sp.companionColor, Math.min(1, 1 - rel));
            } else {
              sp.light.color.copy(sp.color);
            }
          }
        }
      }

      if (planetAtmoRigs.length > 0 && luminousStarPivots.length > 0) {
        const fxSunDir2 = new THREE.Vector3();
        const bestStarPos2 = new THREE.Vector3();
        const starCol1 = new THREE.Color(0xffffff);
        const starCol2 = new THREE.Color(0xffffff);
        for (const rig of planetAtmoRigs) {
          rig.pivot.getWorldPosition(fxPlanetPos);
          const hostStarId = hostStarByBodyId.get(rig.bodyId) ?? null;
          let best1 = -1;
          let best2 = -1;
          fxBestStarPos.set(0, 0, 0);
          bestStarPos2.set(0, 0, 0);
          starCol1.setHex(0xffffff);
          starCol2.setHex(0xffffff);
          for (const sp of luminousStarPivots) {
            sp.pivot.getWorldPosition(fxStarPos);
            const dist = Math.max(0.5, fxStarPos.distanceTo(fxPlanetPos));
            if (sp.light.distance > 0 && dist > sp.light.distance * 1.1 && sp.bodyId !== hostStarId) continue;
            const boost = sp.bodyId === hostStarId ? 5.0 : 1.0;
            const score = (sp.lumSolar * boost) / (dist * dist);
            if (score > best1) {
              best2 = best1;
              bestStarPos2.copy(fxBestStarPos);
              starCol2.copy(starCol1);
              best1 = score;
              fxBestStarPos.copy(fxStarPos);
              starCol1.copy(sp.companionColor);
            } else if (score > best2) {
              best2 = score;
              bestStarPos2.copy(fxStarPos);
              starCol2.copy(sp.companionColor);
            }
          }
          fxSunDir.subVectors(fxBestStarPos, fxPlanetPos);
          if (fxSunDir.lengthSq() > 1e-6) fxSunDir.normalize();
          else fxSunDir.set(1, 0, 0);

          const w2 = best1 > 0 && best2 > best1 * 0.04 ? Math.min(1.0, Math.pow(best2 / best1, 0.7)) : 0.0;
          if (w2 > 0) {
            fxSunDir2.subVectors(bestStarPos2, fxPlanetPos);
            if (fxSunDir2.lengthSq() > 1e-6) fxSunDir2.normalize();
            else fxSunDir2.copy(fxSunDir);
          }
          for (const m of rig.mats) {
            m.uniforms.uSunDir.value.copy(fxSunDir);
            m.uniforms.uSunDir2.value.copy(fxSunDir2);
            m.uniforms.uSunWeight2.value = w2;
            m.uniforms.uStarColor2.value.copy(starCol2);
            m.uniforms.uDayNight.value = dnVal;
          }
        }
      }

      // Analytical Planetary Ring Shadows (conical planet umbra/penumbra slicing across rings + ring bands on planet!)
      if (ringShadowRigs.length > 0 && luminousStarPivots.length > 0) {
        for (const rig of ringShadowRigs) {
          resolveDominantStarDir(rig.bodyId, rig.pivot, fxPlanetPos, fxSunDir);
          rig.tiltGroup.getWorldQuaternion(fxTiltInvQ).invert();
          fxSunDirLocal.copy(fxSunDir).applyQuaternion(fxTiltInvQ).normalize();
          for (const rm of rig.ringMats) {
            rm.uniforms.uStarPos.value.copy(fxBestStarPos);
            rm.uniforms.uStarRadius.value = fxBestStarRadius;
            rm.uniforms.uPlanetCenter.value.copy(fxPlanetPos);
            rm.uniforms.uDayNight.value = dnVal;
          }
          for (const pm of rig.planetShadowMats) {
            pm.uniforms.uSunDirLocal.value.copy(fxSunDirLocal);
            pm.uniforms.uDayNight.value = dnVal;
          }
        }
      }

      // Analytic Planetshine (indirect parent-planet reflection softly lighting close moons' nightsides!)
      if (planetshineRigs.length > 0 && luminousStarPivots.length > 0) {
        const psParentPos = new THREE.Vector3();
        const psToParent = new THREE.Vector3();
        for (const ps of planetshineRigs) {
          const parentInfo = bodyPivotLookup.get(ps.parentId);
          if (!parentInfo) continue;
          ps.pivot.getWorldPosition(fxPlanetPos);
          parentInfo.pivot.getWorldPosition(psParentPos);
          psToParent.subVectors(psParentPos, fxPlanetPos);
          const distToParent = Math.max(0.01, psToParent.length());
          psToParent.divideScalar(distToParent);

          resolveDominantStarDir(ps.bodyId, ps.pivot, fxPlanetPos, fxSunDir);
          // Parent's illuminated phase as seen from this moon (maximum when parent is "full" behind moon's nightside!)
          const parentPhase = Math.max(0.0, 0.5 + 0.5 * (-psToParent.dot(fxSunDir)));
          const solidAngle = Math.min(1.0, Math.pow(parentInfo.visualRadius / distToParent, 2) * (isOneToOneMode ? 14.0 : 9.5));
          const pCol = planetAlbedoColorById.get(ps.parentId);
          if (pCol) ps.mat.uniforms.uParentColor.value.copy(pCol);
          ps.mat.uniforms.uParentDir.value.copy(psToParent);
          ps.mat.uniforms.uSunDir.value.copy(fxSunDir);
          ps.mat.uniforms.uStrength.value = Math.min(0.24, solidAngle * parentPhase * 0.28);
          ps.mat.uniforms.uDayNight.value = dnVal;
        }
      }

      // Stellar Limb-Darkening granulation shimmer + Radial Corona Halo shimmer + Living Solar Flares
      if (stellarLimbMats.length > 0) {
        for (const sm of stellarLimbMats) sm.uniforms.uTime.value = realClockSec;
      }
      if (starHaloRigs.length > 0) {
        for (const hr of starHaloRigs) hr.haloMat.uniforms.uTime.value = realClockSec;
      }
      if (starProminenceRigs.length > 0) {
        const flareNormal = new THREE.Vector3();
        for (const rig of starProminenceRigs) {
          rig.pivot.getWorldPosition(fxPlanetPos);
          const camRatio = camera.position.distanceTo(fxPlanetPos) / Math.max(0.25, rig.visualRadius);
          // Subtle live corona presence at medium focus (0.28) ramping smoothly to full NASA SDO drama on close-up (1.0)!
          const closeUp = Math.max(0, Math.min(1, (34.0 - camRatio) / 22.0));
          for (const sl of rig.slots) {
            const rawCycle = (realClockSec / sl.periodSec) + sl.phaseOffset;
            const cycleIdx = Math.floor(rawCycle);
            const phase = rawCycle - cycleIdx;
            // Relocate flare to a fresh solar latitude/longitude on each new eruption cycle!
            if (cycleIdx !== sl.lastCycleIdx) {
              sl.lastCycleIdx = cycleIdx;
              const s1 = Math.abs(Math.sin(sl.seedBase + cycleIdx * 12.9898));
              const s2 = Math.abs(Math.cos(sl.seedBase * 1.37 + cycleIdx * 78.233));
              const lat = (s1 - 0.5) * 1.4;
              const lon = s2 * Math.PI * 2;
              flareNormal.set(
                Math.cos(lat) * Math.cos(lon),
                Math.sin(lat),
                Math.cos(lat) * Math.sin(lon)
              ).normalize();
              sl.group.position.copy(flareNormal).multiplyScalar(rig.visualRadius * 0.96);
              sl.group.quaternion.setFromUnitVectors(upVec, flareNormal);
              sl.group.rotateY(s1 * Math.PI * 2);
            }
            sl.archMat.uniforms.uTime.value = realClockSec;
            sl.archMat.uniforms.uPhase.value = phase;
            sl.archMat.uniforms.uCloseUp.value = closeUp;
            sl.plumeMat.uniforms.uTime.value = realClockSec;
            sl.plumeMat.uniforms.uPhase.value = phase;
            sl.plumeMat.uniforms.uCloseUp.value = closeUp;
          }
        }
      }

      // Independent super-rotating cloud deck drift + real-time 3D solar-aligned Cloud-Deck Drop Shadows!
      if (cloudDeckRigs.length > 0) {
        const warpBoost = simConfigRef.current.mult === 1 ? 1.0 : 4.0;
        for (const cr of cloudDeckRigs) {
          if (!simConfigRef.current.paused) {
            cr.mesh.rotation.y += cr.driftSpeed * warpBoost * dtSec;
          }
          if (cr.shadowMat && luminousStarPivots.length > 0) {
            resolveDominantStarDir(cr.bodyId, cr.pivot, fxPlanetPos, fxSunDir);
            cr.tiltGroup.getWorldQuaternion(fxTiltInvQ).invert();
            fxSunDirLocal.copy(fxSunDir).applyQuaternion(fxTiltInvQ).normalize();
            cr.shadowMat.uniforms.uSunDirLocal.value.copy(fxSunDirLocal);
            cr.shadowMat.uniforms.uCloudRotY.value = cr.mesh.rotation.y;
            cr.shadowMat.uniforms.uDayNight.value = dnVal;
          }
        }
      }

      // Unified 3D Magnetospheric Polar Auroras (flagship #25 aurora worlds stay crisp on medium zoom & plates!)
      if (auroraRigs.length > 0) {
        for (const rig of auroraRigs) {
          rig.pivot.getWorldPosition(fxPlanetPos);
          const camRatio = camera.position.distanceTo(fxPlanetPos) / Math.max(0.25, rig.visualRadius);
          const baseClose = Math.max(0, Math.min(1, (16.0 - camRatio) / 8.5));
          const closeUp = rig.heroPhenomenon ? Math.max(0.82, baseClose) : baseClose;
          for (const am of rig.mats) {
            am.uniforms.uTime.value = realClockSec * (rig.speedMult ?? 1.0);
            am.uniforms.uCloseUp.value = closeUp;
          }
        }
      }
      // #30 3D Vertical Cassini Shepherd Ring Bending Waves
      if (shepherdWaveRigs.length > 0) {
        const showAstro = showAstroInteractionsRef.current;
        for (const sr of shepherdWaveRigs) {
          sr.mesh.visible = showAstro;
          if (showAstro) sr.mat.uniforms.uTime.value = realClockSec;
        }
      }

      // Zoom-Dependent Enceladus-Style Cryo / Vapour Geyser Plumes (materialize only on close inspection!)
      if (geyserPlumeRigs.length > 0) {
        for (const rig of geyserPlumeRigs) {
          rig.pivot.getWorldPosition(fxPlanetPos);
          const camRatio = camera.position.distanceTo(fxPlanetPos) / Math.max(0.25, rig.visualRadius);
          const closeUp = Math.max(0, Math.min(1, (14.0 - camRatio) / 7.0));
          for (const gm of rig.mats) {
            gm.uniforms.uTime.value = realClockSec;
            gm.uniforms.uCloseUp.value = closeUp;
          }
        }
      }

      // Hot-Jupiter Photoevaporation Comet Tails (unified: yield cleanly to the inclined orbital-plane #7 tail when Phenomena is ON!)
      if (photoevapTailRigs.length > 0 && luminousStarPivots.length > 0) {
        for (const rig of photoevapTailRigs) {
          if (showAstroInteractionsRef.current && astroEscapePlanetIds.has(rig.bodyId)) {
            rig.tailGroup.visible = false;
            continue;
          }
          rig.tailGroup.visible = true;
          resolveDominantStarDir(rig.bodyId, rig.pivot, fxPlanetPos, fxSunDir);
          rig.pivot.getWorldQuaternion(fxTiltInvQ).invert();
          const antiSunLocal = fxSunDir.clone().negate().applyQuaternion(fxTiltInvQ).normalize();
          rig.tailGroup.quaternion.setFromUnitVectors(upVec, antiSunLocal);
          const camRatio = camera.position.distanceTo(fxPlanetPos) / Math.max(0.25, rig.visualRadius);
          const closeUp = Math.max(0, Math.min(1, (26.0 - camRatio) / 16.0));
          rig.mat.uniforms.uTime.value = realClockSec;
          rig.mat.uniforms.uCloseUp.value = closeUp;
        }
      }

      // Live Analytical Conical Mutual Eclipses: Parent Planet Eclipsing Moons (umbra/penumbra/antumbra + blood-red glow!)
      if (lunarEclipseRigs.length > 0 && luminousStarPivots.length > 0) {
        const parPos = new THREE.Vector3();
        for (const rig of lunarEclipseRigs) {
          const parInfo = bodyPivotLookup.get(rig.parentBodyId);
          if (!parInfo) continue;
          resolveDominantStarDir(rig.bodyId, rig.pivot, fxPlanetPos, fxSunDir);
          parInfo.pivot.getWorldPosition(parPos);
          rig.mat.uniforms.uStarPos.value.copy(fxBestStarPos);
          rig.mat.uniforms.uStarRadius.value = fxBestStarRadius;
          rig.mat.uniforms.uParentPos.value.copy(parPos);
          rig.mat.uniforms.uParentRadius.value = parInfo.visualRadius;
          rig.mat.uniforms.uDayNight.value = dnVal;
        }
      }

      // Live Analytical Conical Mutual Eclipses: Child Moons Dimming Parent Planet via True Angular-Cone Overlap!
      if (moonShadowRigs.length > 0 && luminousStarPivots.length > 0) {
        const moonPos = new THREE.Vector3();
        for (const rig of moonShadowRigs) {
          resolveDominantStarDir(rig.bodyId, rig.pivot, fxPlanetPos, fxSunDir);
          rig.mat.uniforms.uStarPos.value.copy(fxBestStarPos);
          rig.mat.uniforms.uStarRadius.value = fxBestStarRadius;
          rig.mat.uniforms.uDayNight.value = dnVal;
          const uArr = rig.mat.uniforms.uMoons.value as THREE.Vector4[];
          let count = 0;
          for (const cid of rig.childMoonIds) {
            if (count >= 6) break;
            const mInfo = bodyPivotLookup.get(cid);
            if (!mInfo) continue;
            mInfo.pivot.getWorldPosition(moonPos);
            uArr[count].set(moonPos.x, moonPos.y, moonPos.z, mInfo.visualRadius);
            count++;
          }
          rig.mat.uniforms.uMoonCount.value = count;
        }
      }

      // Planet-Shine Bounce Light on Close Moons (Earthshine / Jupiter-shine on night hemisphere!)
      if (planetShineRigs.length > 0 && luminousStarPivots.length > 0) {
        const parPos = new THREE.Vector3();
        for (const rig of planetShineRigs) {
          const parInfo = bodyPivotLookup.get(rig.parentBodyId);
          if (!parInfo) continue;
          resolveDominantStarDir(rig.bodyId, rig.pivot, fxPlanetPos, fxSunDir);
          parInfo.pivot.getWorldPosition(parPos);
          const sep = Math.max(0.5, parPos.distanceTo(fxPlanetPos));
          const angFactor = Math.min(1.0, (parInfo.visualRadius * 3.8) / sep);
          const camRatio = camera.position.distanceTo(fxPlanetPos) / Math.max(0.25, rig.visualRadius);
          const closeUp = Math.max(0, Math.min(1, (22.0 - camRatio) / 14.0));
          rig.mat.uniforms.uSunDir.value.copy(fxSunDir);
          rig.mat.uniforms.uParentPos.value.copy(parPos);
          rig.mat.uniforms.uStrength.value = angFactor * closeUp * 0.34;
          rig.mat.uniforms.uDayNight.value = dnVal;
        }
      }

      // Close-Binary Roche-Lobe Teardrop Orientation (tidal bulge always points straight toward companion star!)
      if (rocheBinaryRigs.length > 0) {
        const compPos = new THREE.Vector3();
        const dirToComp = new THREE.Vector3();
        const xAxis = new THREE.Vector3(1, 0, 0);
        for (const rig of rocheBinaryRigs) {
          const cInfo = bodyPivotLookup.get(rig.companionId);
          if (!cInfo) continue;
          rig.pivot.getWorldPosition(fxPlanetPos);
          cInfo.pivot.getWorldPosition(compPos);
          dirToComp.subVectors(compPos, fxPlanetPos);
          if (dirToComp.lengthSq() > 1e-6) {
            rig.tiltGroup.getWorldQuaternion(fxTiltInvQ).invert();
            dirToComp.applyQuaternion(fxTiltInvQ).normalize();
            rig.rocheGroup.quaternion.setFromUnitVectors(xAxis, dirToComp);
          }
        }
      }

      // Animate Neutron Star & White Dwarf relativistic jet precession & helical plasma flow
      if (pulsarJetRigs.length > 0) {
        for (const rig of pulsarJetRigs) {
          if (!simConfigRef.current.paused) {
            rig.precessGroup.rotation.y += rig.precessSpeed * dtSec;
          }
          for (const jm of rig.jetMats) {
            const lag = (jm.userData?.timeLag as number | undefined) ?? 0;
            jm.uniforms.uTime.value = realClockSec - lag;
          }
          if (rig.flareMat) {
            rig.flareMat.uniforms.uTime.value = realClockSec;
          }
        }
      }

      if (!foundSelected) {
        selRing.visible = false;
      }

      // Live Lat/Lon Surface Radar Ping + Tactical Graticule (with 0° Prime Meridian & North Pole)
      const surfTel = surfaceTelemetryRef.current;
      let showRadarLabel = false;
      let activeGraticuleBodyId: number | null = null;
      let activeGraticuleR = 1.0;
      if (surfTel.engaged && foundSurface && surfaceSpinObj && activeSurfaceId !== null) {
        if (attachedSurfaceBodyId !== activeSurfaceId) {
          surfaceSpinObj.add(radarGroup);
          attachedSurfaceBodyId = activeSurfaceId;
        }
        const latRad = (surfTel.lat * Math.PI) / 180;
        const lonRad = (surfTel.lon * Math.PI) / 180;
        const cosLat = Math.cos(latRad);
        const sinLat = Math.sin(latRad);
        const cosLon = Math.cos(lonRad);
        const sinLon = Math.sin(lonRad);
        const localUp = new THREE.Vector3(cosLat * cosLon, sinLat, -cosLat * sinLon);
        const localEast = new THREE.Vector3(-sinLon, 0, -cosLon);
        const localSouth = new THREE.Vector3(sinLat * cosLon, -cosLat, -sinLat * sinLon); // -North = +Z so -Z points True North!
        const enuMat = new THREE.Matrix4().makeBasis(localEast, localUp, localSouth);
        radarGroup.position.copy(localUp).multiplyScalar(surfaceVisualR);
        radarGroup.quaternion.setFromRotationMatrix(enuMat);
        const radarScale = isOneToOneMode
          ? Math.max(0.0012, surfaceVisualR * 0.62)
          : Math.max(0.45, surfaceVisualR * 0.68);
        radarGroup.scale.setScalar(radarScale);
        radarGroup.visible = true;

        // Color & animate expanding dual radar sonar pulses
        radarDotMat.color.setHex(surfTel.colorHex);
        radarRing1Mat.color.setHex(surfTel.colorHex);
        radarRing2Mat.color.setHex(surfTel.colorHex);
        const p1 = (realClockSec * 0.75) % 1;
        const p2 = (realClockSec * 0.75 + 0.5) % 1;
        radarRing1.scale.setScalar(0.6 + p1 * 2.8);
        radarRing1Mat.opacity = (1 - p1) * 0.9;
        radarRing2.scale.setScalar(0.6 + p2 * 2.8);
        radarRing2Mat.opacity = (1 - p2) * 0.9;
        if (surfTel.heading !== null) {
          radarHeadingPivot.visible = true;
          radarHeadingPivot.rotation.y = (-surfTel.heading * Math.PI) / 180;
        } else {
          radarHeadingPivot.visible = false;
        }
        radarGroup.getWorldPosition(pingWp);
        showRadarLabel = true;
      } else {
        radarGroup.visible = false;
      }

      // Attach & display Tactical Graticule (Red Equator + Gold 0° Prime Meridian + N Pole)
      // visible in surface_focus OR whenever SOLAR PHASE popover is open on a focused planet!
      const showSurfGrat =
        surfTel.engaged && foundSurface && surfaceSpinObj && activeSurfaceId !== null && cameraModeRef.current === 'surface_focus';
      const showCalGrat =
        !showSurfGrat && solarCalOpenRef.current && foundSelected && selectedIsPlanet && selectedSpinObj && selectedRef.current !== null;
      if (showSurfGrat && surfaceSpinObj && activeSurfaceId !== null) {
        if (attachedGraticuleBodyId !== activeSurfaceId) {
          surfaceSpinObj.add(graticuleGroup);
          attachedGraticuleBodyId = activeSurfaceId;
        }
        graticuleGroup.scale.setScalar(surfaceVisualR);
        graticuleGroup.visible = !plateCaptureRef.current?.active;
        activeGraticuleBodyId = activeSurfaceId;
        activeGraticuleR = surfaceVisualR;
        tmpGratCenterWp.copy(surfaceWp);
      } else if (showCalGrat && selectedSpinObj && selectedRef.current !== null) {
        if (attachedGraticuleBodyId !== selectedRef.current) {
          selectedSpinObj.add(graticuleGroup);
          attachedGraticuleBodyId = selectedRef.current;
        }
        graticuleGroup.scale.setScalar(selectedVisualR);
        graticuleGroup.visible = !plateCaptureRef.current?.active;
        activeGraticuleBodyId = selectedRef.current;
        activeGraticuleR = selectedVisualR;
        tmpGratCenterWp.copy(selWp);
      } else {
        graticuleGroup.visible = false;
      }
      if (graticuleGroup.visible) {
        pmOriginMarker.getWorldPosition(pmOriginWp);
        northPoleTip.getWorldPosition(northPoleWp);
      }

      // 4-Mode Ship Orbital Visual State Machine (strictly hidden during Supercruise Transit, Surface EVA, or Plates):
      // 1) DSS Active (Planet ONLY): orbiting Type-10 + cyan survey track + ballistic surface probes + scan ripples
      // 2) FSS Active: orbiting Type-10 at current anchor body + 3D cyan subspace spectrometer radar sweep
      // 3) Idle Orbiting: Type-10 calmly orbiting current anchor body (star/planet) with NO probes & NO radar
      const isDssOrbital = saaActiveRef.current && foundDss;
      const isFssOrbital = !isDssOrbital && fssActiveRef.current && foundAnchor && !transitShip.visible && !showRadarLabel;
      const isIdleOrbital = !isDssOrbital && !isFssOrbital && foundAnchor && !transitShip.visible && !showRadarLabel;

      if ((isDssOrbital || isFssOrbital || isIdleOrbital) && !plateCaptureRef.current?.active) {
        shipOrbitGroup.visible = true;
        const centerWp = isDssOrbital ? dssWp : anchorWp;
        const bodyVisualR = isDssOrbital ? dssVisualR : anchorVisualR;
        shipOrbitGroup.position.copy(centerWp);

        // True Elite Dangerous 1:1 FSD Arrival / Entry Distance:
        // - Main-sequence & Giant stars: ~2.38 × R★ from star core (~2.0 ls on M-dwarfs, ~5.0 ls on K/G stars, ~2000–5000 ls on Supergiants)
        // - Compact remnants (hardcoded FSD exclusion-zone safety floors):
        //   Neutron ~0.26 ls, White Dwarf ~0.55 ls, Stellar Black Hole ~0.22 ls, Supermassive BH ~2.5 ls
        const lsUnit1to1 = LS_METERS / TRUE_1TO1_METERS_PER_UNIT; // ~2.9979 units per light-second
        const anchorBhLensR = activeAnchorId !== null ? (bhLensRadiusMap.get(activeAnchorId) ?? 0) : 0;
        let starOrbit1to1 = bodyVisualR * 2.38;
        if (anchorExoticStar === 'neutron') starOrbit1to1 = Math.max(starOrbit1to1, 0.26 * lsUnit1to1);
        else if (anchorExoticStar === 'white_dwarf') starOrbit1to1 = Math.max(starOrbit1to1, 0.55 * lsUnit1to1);
        else if (anchorExoticStar === 'black_hole') starOrbit1to1 = Math.max(bodyVisualR * 4.5, anchorBhLensR * 1.32, 1.85 * lsUnit1to1);
        else if (anchorExoticStar === 'supermassive_bh') starOrbit1to1 = Math.max(bodyVisualR * 4.8, anchorBhLensR * 1.32, 4.8 * lsUnit1to1);
        else if (anchorIsStar) starOrbit1to1 = Math.max(starOrbit1to1, 1.8 * lsUnit1to1);

        const orbitR = isOneToOneMode
          ? Math.max(0.004, isDssOrbital ? bodyVisualR * 2.15 : anchorIsStar ? starOrbit1to1 : bodyVisualR * 2.10)
          : (isDssOrbital
              ? Math.max(1.85, bodyVisualR * 2.12)
              : Math.max(2.15, bodyVisualR * (anchorIsStar ? 2.48 : 2.05)));
        dssOrbitLine.scale.setScalar(orbitR);

        // Orbit track styling per mode: crisp cyan during DSS, faint accent track during Idle / FSS
        if (isDssOrbital) {
          dssOrbitLineMat.color.setHex(0x22d3ee);
          dssOrbitLineMat.opacity = 0.40;
          dssOrbitPlane.rotation.set(0.42, 0, 0.22);
        } else {
          dssOrbitLineMat.color.setHex(isFssOrbital ? 0x22d3ee : accentHex);
          dssOrbitLineMat.opacity = isFssOrbital ? 0.20 : 0.18;
          dssOrbitPlane.rotation.set(0.18, 0, 0.08);
        }

        // Orbit Type-10 smoothly around the body (faster active survey speed during DSS, calm cruise when idle/FSS)
        const orbAng = realClockSec * (isDssOrbital ? 0.44 : 0.26);
        dssShipLocalPos.set(Math.cos(orbAng) * orbitR, 0, Math.sin(orbAng) * orbitR);
        dssShipLocalPos.applyEuler(dssOrbitPlane.rotation);
        const orbAngAhead = orbAng + 0.06;
        dssShipNextLocal.set(Math.cos(orbAngAhead) * orbitR, 0, Math.sin(orbAngAhead) * orbitR);
        dssShipNextLocal.applyEuler(dssOrbitPlane.rotation);

        dssShip.position.copy(dssShipLocalPos);
        dssShip.lookAt(centerWp.x + dssShipNextLocal.x, centerWp.y + dssShipNextLocal.y, centerWp.z + dssShipNextLocal.z);
        const isBhAnchor = anchorExoticStar === 'black_hole' || anchorExoticStar === 'supermassive_bh';
        const shipScale = isOneToOneMode
          ? (isBhAnchor
              ? Math.min(0.11, Math.max(0.035, orbitR * 0.018))
              : Math.max(0.0012, Math.min(0.95, Math.max(bodyVisualR, orbitR * 0.35) * 0.22)))
          : Math.max(0.28, Math.min(0.95, bodyVisualR * 0.23));
        dssShip.scale.setScalar(shipScale);
        // Camera-lens proximity guard: hide orbiting ship & contrails whenever it swings right across the camera lens
        // so it can never photobomb close-ups as a huge dark silhouette!
        const shipWorldX = centerWp.x + dssShipLocalPos.x;
        const shipWorldY = centerWp.y + dssShipLocalPos.y;
        const shipWorldZ = centerWp.z + dssShipLocalPos.z;
        const shipToCamDist = Math.hypot(
          camera.position.x - shipWorldX,
          camera.position.y - shipWorldY,
          camera.position.z - shipWorldZ
        );
        const shipTooCloseToLens = shipToCamDist < Math.max(shipScale * 6.5, isBhAnchor ? 1.8 : 0.6);
        dssShip.visible = !shipTooCloseToLens;
        const dssPlumePulse = 0.84 + Math.sin(realClockSec * 15) * 0.22;
        for (const pl of dssType10.plumes) pl.scale.set(1, dssPlumePulse, 1);

        // Update individual curved Supercruise Ion Exhaust Ribbons streaming from EVERY engine nozzle (all 8 on Type-10!)
        const trailArcRad = isDssOrbital ? 1.25 : 1.02;
        const nEngines = Math.min(MAX_SHIP_TRAILS, activeShipThrusters.length);
        const perEngineOpacity = nEngines >= 6
          ? (isDssOrbital ? 0.44 : 0.34)
          : (isDssOrbital ? 0.58 : 0.46);
        const widthFactor = nEngines >= 6 ? 0.52 : 0.85;

        for (let ei = 0; ei < MAX_SHIP_TRAILS; ei++) {
          const ribbon = orbitContrails[ei];
          if (ei >= nEngines || shipTooCloseToLens) {
            ribbon.mesh.visible = false;
            continue;
          }
          ribbon.mesh.visible = true;
          const [tx, ty, tz] = activeShipThrusters[ei];
          const baseR = Math.max(shipScale * 0.4, orbitR + tx * shipScale);
          const baseY = ty * shipScale;
          const nozzleLagRad = Math.min(0.42, (Math.max(0.2, -tz + 0.06) * shipScale) / Math.max(shipScale * 0.5, baseR));

          ribbon.mat.uniforms.uTime.value = realClockSec + ei * 0.47;
          ribbon.mat.uniforms.uOpacity.value = perEngineOpacity;
          const arr = ribbon.posArr;
          for (let ti = 0; ti <= TRAIL_SEGS; ti++) {
            const frac = ti / TRAIL_SEGS;
            const ang = orbAng - nozzleLagRad - frac * trailArcRad;
            const ca = Math.cos(ang);
            const sa = Math.sin(ang);
            // Slim crisp thread right out of each nozzle bell, gently diffusing into smoky ion vapor!
            const halfW = shipScale * widthFactor * (0.085 + frac * 0.24);
            const rIn = Math.max(shipScale * 0.12, baseR - halfW);
            const rOut = baseR + halfW;
            const yDrift = Math.sin(frac * 10.0 - realClockSec * 4.8 + ei * 1.1) * shipScale * 0.028 * frac;
            const bIdx = ti * 6;
            arr[bIdx] = ca * rIn;
            arr[bIdx + 1] = baseY + yDrift;
            arr[bIdx + 2] = sa * rIn;
            arr[bIdx + 3] = ca * rOut;
            arr[bIdx + 4] = baseY - yDrift;
            arr[bIdx + 5] = sa * rOut;
          }
          (ribbon.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        }

        // 3D FSS Subspace Spectrometer Radar Sweep (ONLY when fssActive === true!)
        // Auto-scales smoothly to encompass the active host star's discovered orbital extent (full system in single-star
        // systems, localized to the ship's host sub-system in multi-star systems) with balanced holographic opacity!
        if (isFssOrbital) {
          fssRadarMesh.visible = true;
          const anchorHostId = anchorIsStar
            ? activeAnchorId
            : (activeAnchorId !== null ? (hostStarByBodyId.get(activeAnchorId) ?? null) : null);
          const subSysExt = anchorHostId !== null ? (starExtentMapRef.current.get(anchorHostId) ?? 0) : 0;
          const minRadarR = Math.max(orbitR * 2.4, bodyVisualR * 5.0);
          const targetRadarR = Math.max(minRadarR, subSysExt > 0 ? subSysExt * 1.04 : minRadarR);
          smoothFssRadarR = smoothFssRadarR > 0.1
            ? smoothFssRadarR + (targetRadarR - smoothFssRadarR) * 0.08
            : targetRadarR;

          fssRadarMesh.scale.set(smoothFssRadarR, smoothFssRadarR, 1);
          fssRadarMat.uniforms.uTime.value = realClockSec;
          fssRadarMat.uniforms.uInnerCut.value = Math.max(0.03, Math.min(0.24, (bodyVisualR * 1.15) / smoothFssRadarR));
          // Gently ease opacity when sweeping across wide outer systems so planet orbits & labels stay razor-sharp
          const sizeT = Math.max(0, Math.min(1, (smoothFssRadarR - 14) / 65));
          fssRadarMat.uniforms.uOpacity.value = 1.0 - sizeT * 0.42;
        } else {
          fssRadarMesh.visible = false;
          smoothFssRadarR = 0;
        }

        // Ballistic DSS Surface Scanner Probes + Impact Ripples (ONLY during active DSS on a Planet!)
        if (isDssOrbital) {
          const probeCycleSec = 5.8;
          const flightFrac = 0.42; // 0..0.42 = ballistic flight arc, 0.42..0.95 = surface scan ripple!
          for (const pr of dssProbes) {
            const raw = realClockSec / probeCycleSec + pr.idx * 0.25;
            const cyc = Math.floor(raw);
            const phase = raw - cyc;

            if (cyc !== pr.activeCycle) {
              pr.activeCycle = cyc;
              pr.launchPos.copy(dssShipLocalPos);
              const s1 = Math.sin(cyc * 12.9898 + pr.idx * 78.233);
              const s2 = Math.cos(cyc * 43.171 + pr.idx * 19.31);
              const baseDir = dssShipLocalPos.clone().normalize();
              const perpA = new THREE.Vector3(-baseDir.z, 0.25, baseDir.x).normalize();
              const perpB = new THREE.Vector3().crossVectors(baseDir, perpA).normalize();
              pr.impactNormal
                .copy(baseDir)
                .addScaledVector(perpA, s1 * 0.68)
                .addScaledVector(perpB, s2 * 0.68)
                .normalize();
              pr.impactPos.copy(pr.impactNormal).multiplyScalar(bodyVisualR * 1.015);
              pr.ctrlPos
                .addVectors(pr.launchPos, pr.impactPos)
                .multiplyScalar(0.5)
                .normalize()
                .multiplyScalar(orbitR * 1.16);
            }

            if (phase < flightFrac) {
              const u = phase / flightFrac;
              const omu = 1 - u;
              dssTmpPt.set(
                omu * omu * pr.launchPos.x + 2 * omu * u * pr.ctrlPos.x + u * u * pr.impactPos.x,
                omu * omu * pr.launchPos.y + 2 * omu * u * pr.ctrlPos.y + u * u * pr.impactPos.y,
                omu * omu * pr.launchPos.z + 2 * omu * u * pr.ctrlPos.z + u * u * pr.impactPos.z
              );
              pr.probeGroup.position.copy(dssTmpPt);
              pr.probeGroup.scale.setScalar(
                isOneToOneMode
                  ? Math.max(0.001, bodyVisualR * 0.42)
                  : Math.max(0.45, Math.min(1.4, bodyVisualR * 0.45))
              );
              pr.probeGroup.visible = true;

              const posAttr = pr.trailGeo.getAttribute('position') as THREE.BufferAttribute;
              const tailStart = Math.max(0, u - 0.55);
              for (let si = 0; si <= DSS_PROBE_SEGS; si++) {
                const tu = tailStart + (u - tailStart) * (si / DSS_PROBE_SEGS);
                const omt = 1 - tu;
                posAttr.setXYZ(
                  si,
                  omt * omt * pr.launchPos.x + 2 * omt * tu * pr.ctrlPos.x + tu * tu * pr.impactPos.x,
                  omt * omt * pr.launchPos.y + 2 * omt * tu * pr.ctrlPos.y + tu * tu * pr.impactPos.y,
                  omt * omt * pr.launchPos.z + 2 * omt * tu * pr.ctrlPos.z + tu * tu * pr.impactPos.z
                );
              }
              posAttr.needsUpdate = true;
              pr.trailMat.opacity = 0.78 * (1 - u * 0.25);
              pr.trailLine.visible = true;
              pr.rippleGroup.visible = false;
            } else if (phase < 0.96) {
              const rp = (phase - flightFrac) / (0.96 - flightFrac);
              pr.probeGroup.visible = false;
              pr.trailLine.visible = false;

              pr.rippleGroup.position.copy(pr.impactPos);
              pr.rippleGroup.quaternion.setFromUnitVectors(upVec, pr.impactNormal);
              const baseSc = isOneToOneMode
                ? Math.max(0.002, bodyVisualR * 1.05)
                : Math.max(0.6, bodyVisualR * 1.15);
              pr.ringOut.scale.setScalar(baseSc * (0.35 + rp * 3.1));
              pr.ringOutMat.opacity = (1 - rp) * 0.88;
              pr.ringIn.scale.setScalar(baseSc * (0.25 + rp * 2.1));
              pr.ringInMat.opacity = (1 - rp) * (1 - rp) * 0.72;
              pr.rippleGroup.visible = true;
            } else {
              pr.probeGroup.visible = false;
              pr.trailLine.visible = false;
              pr.rippleGroup.visible = false;
            }
          }
        } else {
          // Idle Orbit or FSS Mode: strictly hide all DSS probes, trails & impact ripples!
          for (const pr of dssProbes) {
            pr.activeCycle = -1;
            pr.probeGroup.visible = false;
            pr.trailLine.visible = false;
            pr.rippleGroup.visible = false;
          }
        }
      } else {
        shipOrbitGroup.visible = false;
        fssRadarMesh.visible = false;
        for (const pr of dssProbes) {
          pr.activeCycle = -1;
          pr.probeGroup.visible = false;
          pr.trailLine.visible = false;
          pr.rippleGroup.visible = false;
        }
      }

      // Dynamic camera framing per active choreography mode (or temporary NASA Telemetry Plate slew!)
      const activePlate = plateCaptureRef.current;
      let plateEntry: (typeof animatedNodes)[number] | null = null;
      if (activePlate && activePlate.active) {
        plateEntry = animatedNodes.find(a => a.node.body.bodyId === activePlate.bodyId) ?? null;
        if (!plateEntry) {
          plateCaptureRef.current = null;
          onPlateBusyChangeRef.current?.(false);
          clearPlateBannerTimer();
          setPlateBanner(null);
        }
      }

      if (activePlate && activePlate.active && plateEntry) {
        activePlate.elapsedSec += dtSec;
        const pWp = new THREE.Vector3();
        const baryEntry =
          activePlate.bundleBarycenterId !== undefined
            ? animatedNodes.find(a => a.node.body.bodyId === activePlate.bundleBarycenterId) ?? null
            : null;
        if (baryEntry) {
          baryEntry.pivot.getWorldPosition(pWp);
        } else {
          plateEntry.pivot.getWorldPosition(pWp);
        }

        if (activePlate.frameMode === 'system_wide') {
          // Full 3D System Orrery Archival Plate (supports both LOG-Keplerian and TRUE 1:1 Real-Space Scale!)
          const sysDist = fitDistRef.current;
          if (isOneToOneMode && (camRef.current.dist < sysDist * 0.12 || camRef.current.dist > sysDist * 10)) {
            camRef.current.target.set(0, 0, 0);
            camRef.current.dist = sysDist * 1.18;
          }
          camRef.current.desiredTarget.set(0, 0, 0);
          camRef.current.desiredDist = sysDist;
          camRef.current.desiredPitch = 0.62;
          const yawDiff = Math.atan2(
            Math.sin((activePlate.savedYaw + 0.25) - camRef.current.desiredYaw),
            Math.cos((activePlate.savedYaw + 0.25) - camRef.current.desiredYaw)
          );
          camRef.current.desiredYaw += yawDiff * 0.12;
        } else if (activePlate.frameMode === 'orbit_showcase') {
          // Full Orbital Path Showcase (frames BOTH parent star + full eccentric/inclined ellipse!)
          const parentId = plateEntry.node.body.parentBodyId;
          const parentEntry = parentId !== null && parentId !== undefined
            ? animatedNodes.find(a => a.node.body.bodyId === parentId) ?? null
            : null;
          const parentWp = new THREE.Vector3(0, 0, 0);
          if (parentEntry) parentEntry.pivot.getWorldPosition(parentWp);
          const orbitCenter = parentWp.clone().lerp(pWp, 0.35);
          const orbitSpan = Math.max(
            plateEntry.node.aDisplay * (1 + plateEntry.node.e) + plateEntry.node.visualRadius * 2,
            parentWp.distanceTo(pWp) * 1.15
          );
          const isInclinedRec = activePlate.recordBadge?.key === 'most_inclined';
          // Planet plates render inside the 70%-wide optical window (left of the 358px JPL Blueprint Wing),
          // so add 1.52× clearance so the full eccentric/inclined ellipse never clips at the window edges!
          const orbitWinFactor = plateEntry.node.body.category === 'Planet' ? 1.52 : 1.16;
          camRef.current.desiredTarget.copy(orbitCenter);
          camRef.current.desiredDist = Math.max(isOneToOneMode ? 0.5 : 24, computeFitDistanceForExtent(orbitSpan * orbitWinFactor));
          // For polar/inclined orbits, drop to a dramatic low profile (0.28 rad) so the vertical tilt pops;
          // for stretched eccentric comet orbits, elevate to 0.64 rad so the full ellipse shape reads clearly!
          camRef.current.desiredPitch = isInclinedRec ? 0.28 : 0.64;
          const idealYaw = isInclinedRec ? -plateEntry.node.ascRad + Math.PI * 0.5 : activePlate.savedYaw + 0.25;
          const yawDiff = Math.atan2(
            Math.sin(idealYaw - camRef.current.desiredYaw),
            Math.cos(idealYaw - camRef.current.desiredYaw)
          );
          camRef.current.desiredYaw += yawDiff * 0.14;
        } else {
          // Compute ideal 3/4 sunlit NASA portrait azimuth so planets are NEVER photographed from the pitch-black night side!
          let desiredPortraitYaw = activePlate.savedYaw;
          let sunDirWorld: THREE.Vector3 | null = null;
          if (plateEntry.node.body.category === 'Planet') {
            const hostStarId = hostStarByBodyId.get(activePlate.bodyId) ?? null;
            let starWp = new THREE.Vector3(0, 0, 0);
            let bestLum = -1;
            for (const sp of luminousStarPivots) {
              const cPos = new THREE.Vector3();
              sp.pivot.getWorldPosition(cPos);
              const d = Math.max(0.5, cPos.distanceTo(pWp));
              const boost = sp.bodyId === hostStarId ? 5.0 : 1.0;
              const sc = (sp.lumSolar * boost) / d;
              if (sc > bestLum) {
                bestLum = sc;
                starWp = cPos;
              }
            }
            const toStar = new THREE.Vector3().subVectors(starWp, pWp);
            if (toStar.lengthSq() > 1e-5) {
              sunDirWorld = toStar.clone().normalize();
              // Offset ~36° from sub-solar point -> classic Cassini/Voyager three-quarter crescent illumination!
              desiredPortraitYaw = Math.atan2(toStar.x, toStar.z) + 0.64;
            }
          } else {
            desiredPortraitYaw = activePlate.savedYaw + 0.35;
          }

          const trueRings = (plateEntry.node.body.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
          const hasRing = trueRings.length > 0;
          const exoticPlateKind =
            plateEntry.node.body.category === 'Star' ? classifyExoticStar(plateEntry.node.body.subType) : null;
          const rVis = plateEntry.node.visualRadius;
          let ringOuterMult = 2.4;
          if (isOneToOneMode && hasRing) {
            const maxRingM = Math.max(...trueRings.map(r => r.outerRad || 0));
            if (maxRingM > 0 && rVis > 0) {
              const maxCap =
                plateEntry.node.body.category === 'Star'
                  ? 14.0
                  : activePlate.frameMode === 'ring_survey'
                    ? 9.2
                    : 6.8;
              ringOuterMult = Math.max(1.6, Math.min(maxCap, (maxRingM / TRUE_1TO1_METERS_PER_UNIT) / rVis));
            }
          }
          const ringPortraitDist1to1 = hasRing
            ? rVis * Math.max(4.6, ringOuterMult * (activePlate.frameMode === 'ring_survey' ? 3.25 : 2.45))
            : 0;
          const ringPortraitDistLog = hasRing ? Math.max(5.5, rVis * (activePlate.frameMode === 'ring_survey' ? 6.8 : 5.6)) : 0;
          let portraitDist = isOneToOneMode
            ? (exoticPlateKind === 'neutron'
                ? Math.max(21.5, rVis * 34.0, ringPortraitDist1to1)
                : exoticPlateKind === 'white_dwarf'
                  ? Math.max(7.2, rVis * 21.5, ringPortraitDist1to1)
                  : exoticPlateKind === 'black_hole' || exoticPlateKind === 'supermassive_bh'
                    ? Math.max((bhLensRadiusMap.get(activePlate.bodyId) ?? 4.5) * 1.42, rVis * 7.8, ringPortraitDist1to1)
                    : Math.max(0.008, hasRing ? ringPortraitDist1to1 : rVis * 3.95))
            : (exoticPlateKind === 'neutron'
                ? Math.max(32, rVis * 34.0, ringPortraitDistLog)
                : exoticPlateKind === 'white_dwarf'
                  ? Math.max(22, rVis * 21.5, ringPortraitDistLog)
                  : exoticPlateKind === 'black_hole' || exoticPlateKind === 'supermassive_bh'
                    ? Math.max(8.4, rVis * 6.4, ringPortraitDistLog)
                    : Math.max(5.5, hasRing ? ringPortraitDistLog : rVis * 4.2));
          let portraitPitch =
            activePlate.frameMode === 'ring_survey'
              ? 0.45
              : hasRing
                ? (exoticPlateKind ? 0.34 : 0.36)
                : exoticPlateKind === 'neutron'
                  ? 0.20
                  : exoticPlateKind === 'white_dwarf'
                    ? 0.24
                    : exoticPlateKind === 'black_hole' || exoticPlateKind === 'supermassive_bh'
                      ? 0.25
                      : 0.24;

          // For Black Hole portraits, aim slightly off-center along the Milky Way inner arm so the warm
          // dusty Milky Way band, dark Great Rift & dense pinpoint starfield sweep diagonally behind
          // the Black Hole's Einstein ring without blowing out the top header!
          if (
            activePlate.frameMode === 'portrait' &&
            (exoticPlateKind === 'black_hole' || exoticPlateKind === 'supermassive_bh')
          ) {
            const bhBackdropDir = galCoreDir
              .clone()
              .multiplyScalar(0.84)
              .addScaledVector(galRight, 0.52)
              .addScaledVector(galUp, 0.06)
              .normalize();
            const camOffsetDir = bhBackdropDir.negate();
            desiredPortraitYaw = Math.atan2(camOffsetDir.x, camOffsetDir.z);
            portraitPitch = Math.asin(Math.max(-0.85, Math.min(0.85, camOffsetDir.y)));
          }

          // Pull back & elevate portraits of Be-Star Decretion / Herbig Disks / WR Nebulae / AGB Dust Shells
          // so the full 3D volumetric envelope shines cleanly without cropping!
          if (activePlate.frameMode === 'portrait' && activePlate.reasonHint?.startsWith('PHENOMENON:')) {
            if (activePlate.reasonHint.startsWith('PHENOMENON:decretion:')) {
              const isHerbigDisk = (plateEntry.node.body.subType ?? '').toLowerCase() === 'aebe';
              portraitDist = Math.max(portraitDist, rVis * (isHerbigDisk ? 11.5 : 8.8));
              portraitPitch = 0.50;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:wr_nebula:')) {
              const isWr = /^W/i.test((plateEntry.node.body.subType ?? '').trim());
              portraitDist = Math.max(portraitDist, rVis * (isWr ? 21.0 : 17.5));
              portraitPitch = 0.26;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:agb_dust:')) {
              portraitDist = Math.max(portraitDist, rVis * 13.5);
              portraitPitch = 0.28;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:bow_shock:')) {
              portraitDist = Math.max(portraitDist, rVis * 5.6);
              portraitPitch = 0.28;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:cryo_plume:')) {
              portraitDist = Math.max(portraitDist, rVis * 5.2);
              portraitPitch = -0.18;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:aurora:')) {
              portraitDist = Math.max(portraitDist, rVis * 4.4);
              portraitPitch = 0.54;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:pwn:')) {
              portraitDist = Math.max(portraitDist, Math.max(rVis * 18.0, 15.5));
              portraitPitch = 0.42;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:superflare:')) {
              portraitDist = Math.max(portraitDist, rVis * 7.2);
              portraitPitch = 0.24;
            } else if (activePlate.reasonHint.startsWith('PHENOMENON:einstein:')) {
              portraitDist = Math.max(portraitDist, Math.max(rVis * 12.5, 9.8));
              portraitPitch = 0.16;
            }
          }

          if (activePlate.frameMode === 'moon_system' && activePlate.moonBodyIds.size > 0) {
            // Measure full 3D bounding reach of the planet+moons OR close binary/trinary star cluster!
            const isStarCluster = plateEntry.node.body.category === 'Star';
            const clusterMembers: { pos: THREE.Vector3; rad: number; bodyId: number; pivot: THREE.Object3D }[] = [];
            const childWp = new THREE.Vector3();
            for (const a of animatedNodes) {
              if (activePlate.moonBodyIds.has(a.node.body.bodyId)) {
                a.pivot.getWorldPosition(childWp);
                clusterMembers.push({
                  pos: childWp.clone(),
                  rad: Math.max(a.node.visualRadius, bhLensRadiusMap.get(a.node.body.bodyId) ?? 0),
                  bodyId: a.node.body.bodyId,
                  pivot: a.pivot
                });
              }
            }

            if (isStarCluster && clusterMembers.length >= 2) {
              // Heroic Broadside Elevated 3/4 Binary Framing:
              // Aim perpendicular to the A<->B separation line & elevated ~25 deg above their true 3D orbital plane!
              // Guarantees BOTH stars, the accretion disk, polar jets, and L1 plasma stream are 100% unobstructed!
              const primaryMember =
                clusterMembers.find(m => m.bodyId === activePlate.bodyId) ?? clusterMembers[0];
              const secondaryMember =
                clusterMembers.find(m => m.bodyId !== primaryMember.bodyId) ?? clusterMembers[1];

              // True geometric midpoint of the bounding box of all cluster stars (centers A + B cleanly in 16:9!)
              const boxMin = new THREE.Vector3(Infinity, Infinity, Infinity);
              const boxMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
              for (const m of clusterMembers) {
                boxMin.x = Math.min(boxMin.x, m.pos.x - m.rad);
                boxMin.y = Math.min(boxMin.y, m.pos.y - m.rad);
                boxMin.z = Math.min(boxMin.z, m.pos.z - m.rad);
                boxMax.x = Math.max(boxMax.x, m.pos.x + m.rad);
                boxMax.y = Math.max(boxMax.y, m.pos.y + m.rad);
                boxMax.z = Math.max(boxMax.z, m.pos.z + m.rad);
              }
              const midPt = boxMin.clone().add(boxMax).multiplyScalar(0.5);
              pWp.copy(midPt);

              const pairSep = primaryMember.pos.distanceTo(secondaryMember.pos);
              let clusterSpan = Math.max(
                pairSep * 0.56 + Math.max(primaryMember.rad, secondaryMember.rad) * 1.15,
                boxMin.distanceTo(boxMax) * 0.52
              );
              for (const m of clusterMembers) {
                const reach = midPt.distanceTo(m.pos) + m.rad * 1.15;
                if (reach > clusterSpan) clusterSpan = reach;
              }

              const sepDir = new THREE.Vector3().subVectors(secondaryMember.pos, primaryMember.pos);
              if (sepDir.lengthSq() > 1e-6) {
                sepDir.normalize();
                const orbNorm = new THREE.Vector3(0, 1, 0);
                if (primaryMember.pivot.parent) {
                  const pq = new THREE.Quaternion();
                  primaryMember.pivot.parent.getWorldQuaternion(pq);
                  orbNorm.applyQuaternion(pq).normalize();
                }
                if (orbNorm.y < 0) orbNorm.negate();

                // Perpendicular broadside direction (places Primary A cleanly on the left, Companion B on the right!)
                const broadside = new THREE.Vector3().crossVectors(sepDir, orbNorm);
                if (broadside.lengthSq() < 1e-5) {
                  broadside.set(1, 0, 0).cross(sepDir);
                }
                broadside.normalize();

                // 16° oblique depth twist + 26° elevation above the binary's true inclined orbital plane
                const obliqueDir = broadside
                  .multiplyScalar(Math.cos(0.28))
                  .addScaledVector(sepDir, Math.sin(0.28))
                  .normalize();
                const elevRad = 0.44;
                const camDir = obliqueDir
                  .multiplyScalar(Math.cos(elevRad))
                  .addScaledVector(orbNorm, Math.sin(elevRad))
                  .normalize();

                desiredPortraitYaw = Math.atan2(camDir.x, camDir.z);
                portraitPitch = Math.asin(Math.max(-0.88, Math.min(0.88, camDir.y)));
              }

              const cbMult = activePlate.reasonHint?.startsWith('PHENOMENON:circumbin:') ? 2.15 : 1.18;
              portraitDist = Math.max(portraitDist, computeFitDistanceForExtent(clusterSpan * cbMult));
            } else if (!isStarCluster) {
              // Exact Blueprint-Window 3D Vertex Fit for Planetary Moon Systems, Binary Pairs & Trinary/Quad Worlds!
              // Measures the ACTUAL 3D world-space vertices of all kept orbit ellipses + member spheres under the
              // barycenter (or host planet), centers on the true geometric midpoint (eliminating off-center drift
              // & double-counted diameters), and projects onto the exact 69%-wide Blueprint optical window!
              const lineRoot =
                activePlate.bundleBarycenterId !== undefined
                  ? (animatedNodes.find(a => a.node.body.bodyId === activePlate.bundleBarycenterId)?.pivot ?? plateEntry.pivot)
                  : plateEntry.pivot;
              lineRoot.updateMatrixWorld(true);

              const samplePts: THREE.Vector3[] = [];
              const tmpV = new THREE.Vector3();
              const addSphereBounds = (c: THREE.Vector3, rad: number) => {
                const r = Math.max(rad, 1e-4);
                samplePts.push(
                  new THREE.Vector3(c.x + r, c.y, c.z),
                  new THREE.Vector3(c.x - r, c.y, c.z),
                  new THREE.Vector3(c.x, c.y + r, c.z),
                  new THREE.Vector3(c.x, c.y - r, c.z),
                  new THREE.Vector3(c.x, c.y, c.z + r),
                  new THREE.Vector3(c.x, c.y, c.z - r)
                );
              };

              addSphereBounds(pWp, plateEntry.node.visualRadius * (hasRing ? 2.4 : 1.35));
              for (const m of clusterMembers) {
                addSphereBounds(m.pos, m.rad * 1.45);
              }
              lineRoot.traverse(child => {
                if (
                  (child instanceof THREE.Line || child instanceof THREE.LineLoop) &&
                  !child.userData?.hideInPlate &&
                  !child.userData?.isRingHotspotOverlay
                ) {
                  const posAttr = child.geometry?.getAttribute?.('position');
                  if (posAttr && posAttr.count > 0) {
                    const stride = Math.max(1, Math.floor(posAttr.count / 48));
                    for (let i = 0; i < posAttr.count; i += stride) {
                      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(child.matrixWorld);
                      samplePts.push(tmpV.clone());
                    }
                  }
                }
              });

              // Compute true 3D bounding box midpoint of the bundled system / moon group
              const boxMin = new THREE.Vector3(Infinity, Infinity, Infinity);
              const boxMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
              for (const pt of samplePts) {
                if (pt.x < boxMin.x) boxMin.x = pt.x;
                if (pt.y < boxMin.y) boxMin.y = pt.y;
                if (pt.z < boxMin.z) boxMin.z = pt.z;
                if (pt.x > boxMax.x) boxMax.x = pt.x;
                if (pt.y > boxMax.y) boxMax.y = pt.y;
                if (pt.z > boxMax.z) boxMax.z = pt.z;
              }
              if (activePlate.bundleBarycenterId !== undefined && Number.isFinite(boxMin.x)) {
                pWp.copy(boxMin).add(boxMax).multiplyScalar(0.5);
              }

              // For bundled binary/trinary/quad worlds, orient camera broadside-oblique to the widest pair
              // separation so the worlds stretch cleanly across the wide horizontal axis instead of stacking!
              if (activePlate.bundleBarycenterId !== undefined && clusterMembers.length >= 2) {
                let bestA = clusterMembers[0];
                let bestB = clusterMembers[1];
                let bestD2 = -1;
                for (let i = 0; i < clusterMembers.length; i++) {
                  for (let j = i + 1; j < clusterMembers.length; j++) {
                    const d2 = clusterMembers[i].pos.distanceToSquared(clusterMembers[j].pos);
                    if (d2 > bestD2) {
                      bestD2 = d2;
                      bestA = clusterMembers[i];
                      bestB = clusterMembers[j];
                    }
                  }
                }
                const sep = new THREE.Vector3().subVectors(bestB.pos, bestA.pos);
                if (sep.lengthSq() > 1e-8) {
                  // Place camera ~75° off the pair axis (slightly oblique so orbital depth still reads!)
                  desiredPortraitYaw = Math.atan2(sep.x, sep.z) + Math.PI * 0.44;
                }
              }

              portraitPitch = 0.50;

              // Exact frustum projection of every sampled 3D vertex into the Planet Blueprint optical window
              // Left optical window = 69.06% of 16:9 width (target ~88% fill -> 0.608 half-NDC),
              // Clear vertical window between header & caption = 67.6% of height (target ~83% fill -> 0.560 half-NDC)
              const vFovRad = (camera.fov * Math.PI) / 180;
              const tanHalfV = Math.tan(vFovRad / 2);
              const tanHalfH = tanHalfV * Math.max(0.65, camera.aspect);
              const hasOptionBInsets = activePlate.bundleBarycenterId !== undefined;
              const effTanH = tanHalfH * (hasOptionBInsets ? 0.565 : 0.605);
              const effTanV = tanHalfV * (hasOptionBInsets ? 0.525 : 0.555);

              const cosP = Math.cos(portraitPitch);
              const sinP = Math.sin(portraitPitch);
              const cosY = Math.cos(desiredPortraitYaw);
              const sinY = Math.sin(desiredPortraitYaw);
              const camF = new THREE.Vector3(cosP * sinY, sinP, cosP * cosY);
              const camR = new THREE.Vector3(cosY, 0, -sinY);
              const camU = new THREE.Vector3(-sinP * sinY, cosP, -sinP * cosY);

              let tightDist = portraitDist;
              for (const pt of samplePts) {
                tmpV.subVectors(pt, pWp);
                const rx = Math.abs(tmpV.dot(camR));
                const ry = Math.abs(tmpV.dot(camU));
                const rz = tmpV.dot(camF);
                const dReq = Math.max(rx / effTanH, ry / effTanV) + rz;
                if (dReq > tightDist) tightDist = dReq;
              }
              portraitDist = Math.max(portraitDist, tightDist * 1.04);
            } else {
              let moonSpan = plateEntry.node.visualRadius * 1.4;
              for (const a of animatedNodes) {
                const bid = a.node.body.bodyId;
                if (activePlate.moonBodyIds.has(bid)) {
                  if (bid === activePlate.bodyId) continue;
                  a.pivot.getWorldPosition(childWp);
                  const d = pWp.distanceTo(childWp) + a.node.visualRadius;
                  if (d > moonSpan) moonSpan = d;
                  const apo = a.node.aDisplay * (1 + a.node.e) + a.node.visualRadius;
                  if (apo > moonSpan) moonSpan = apo;
                }
              }
              portraitDist = Math.max(portraitDist, computeFitDistanceForExtent(moonSpan * 1.42));
              portraitPitch = 0.42;
            }
          }

          // True 3D Ring-Plane Normal Alignment: elevate camera directly off the planet's ACTUAL 3D ring normal
          // (accounting for orbital inclination + axial tilt!) so inclined ringed worlds NEVER look edge-on!
          let ringNormalAligned = false;
          if (hasRing && plateEntry.node.body.category === 'Planet' && activePlate.frameMode !== 'moon_system') {
            const ringRig = ringShadowRigs.find(r => r.bodyId === activePlate.bodyId);
            if (ringRig) {
              const tgQuat = new THREE.Quaternion();
              ringRig.tiltGroup.getWorldQuaternion(tgQuat);
              const ringNormalW = new THREE.Vector3(0, 1, 0).applyQuaternion(tgQuat).normalize();
              if (ringNormalW.y < 0) ringNormalW.negate();

              const sunV = sunDirWorld ? sunDirWorld.clone() : new THREE.Vector3(0, 0, 1);
              const tangentSun = sunV.clone().addScaledVector(ringNormalW, -sunV.dot(ringNormalW));
              if (tangentSun.lengthSq() < 1e-4) {
                tangentSun.set(1, 0, 0).cross(ringNormalW);
                if (tangentSun.lengthSq() < 1e-4) tangentSun.set(0, 0, 1).cross(ringNormalW);
              }
              tangentSun.normalize().applyAxisAngle(ringNormalW, 0.62);

              // Guaranteed 41° Cassini oblique elevation for Ring Resource Blueprints, 30° for standard ringed portraits
              const elev = activePlate.frameMode === 'ring_survey' ? 0.72 : 0.52;
              const camDir = tangentSun
                .multiplyScalar(Math.cos(elev))
                .addScaledVector(ringNormalW, Math.sin(elev))
                .normalize();
              desiredPortraitYaw = Math.atan2(camDir.x, camDir.z);
              portraitPitch = Math.asin(Math.max(-0.92, Math.min(0.92, camDir.y)));
              ringNormalAligned = true;
            }
          }

          // Anti-clutter azimuth test: compare sunlit +0.64 rad vs -0.64 rad and pick whichever side has fewer nearby photobombers
          if (plateEntry.node.body.category === 'Planet' && !ringNormalAligned) {
            const baseSunYaw = desiredPortraitYaw - 0.64;
            const scoreYaw = (yawCand: number) => {
              const camDir = new THREE.Vector3(
                Math.cos(portraitPitch) * Math.sin(yawCand),
                Math.sin(portraitPitch),
                Math.cos(portraitPitch) * Math.cos(yawCand)
              );
              let penalty = 0;
              const otherWp = new THREE.Vector3();
              for (const a of animatedNodes) {
                const obId = a.node.body.bodyId;
                if (obId === activePlate.bodyId || activePlate.moonBodyIds.has(obId) || a.node.body.category === 'Barycenter') continue;
                a.pivot.getWorldPosition(otherWp);
                const rel = otherWp.sub(pWp);
                const dist = rel.length();
                if (dist > portraitDist * 3.2 || dist < 0.01) continue;
                const align = Math.abs(rel.normalize().dot(camDir));
                if (align > 0.78) penalty += (align / Math.max(0.5, dist / portraitDist));
              }
              return penalty;
            };
            const leftYaw = baseSunYaw + 0.64;
            const rightYaw = baseSunYaw - 0.64;
            desiredPortraitYaw = scoreYaw(rightYaw) + 0.05 < scoreYaw(leftYaw) ? rightYaw : leftYaw;
          }

          // When switching across orders of magnitude (e.g. LOG dist=80 -> TRUE 1:1 Earth dist=0.25 or wide 1:1 moon system),
          // seed the camera right at a smooth approach distance so the 1.05s slew settles cleanly every time!
          if (
            isOneToOneMode &&
            (camRef.current.dist > portraitDist * 14 ||
              camRef.current.dist < portraitDist * 0.08 ||
              camRef.current.target.distanceTo(pWp) > portraitDist * 20)
          ) {
            camRef.current.target.copy(pWp);
            camRef.current.dist = portraitDist * 1.38;
          }

          camRef.current.desiredTarget.copy(pWp);
          camRef.current.desiredDist = portraitDist;
          camRef.current.desiredPitch = portraitPitch;
          const yawDiff = Math.atan2(
            Math.sin(desiredPortraitYaw - camRef.current.desiredYaw),
            Math.cos(desiredPortraitYaw - camRef.current.desiredYaw)
          );
          camRef.current.desiredYaw += yawDiff * 0.16;
        }
      } else if (cameraModeRef.current === 'surface_focus' && foundSurface) {
        camRef.current.desiredTarget.copy(surfaceWp);
        if (!manualZoomRef.current) {
          camRef.current.desiredDist = isOneToOneMode
            ? Math.max(0.015, surfaceVisualR * 4.2)
            : Math.max(4.4, surfaceVisualR * 4.5);
        }
        // Gently face the pinged (Lat/Lon) hemisphere until the user manually orbits the globe!
        if (!isDragging && !manualSurfaceOrbitRef.current && showRadarLabel) {
          pingDirWp.subVectors(pingWp, surfaceWp).normalize();
          const targetYaw = Math.atan2(pingDirWp.x, pingDirWp.z);
          const targetPitch = Math.max(-0.95, Math.min(1.05, Math.asin(Math.max(-1, Math.min(1, pingDirWp.y))) + 0.18));
          const yawDelta = Math.atan2(Math.sin(targetYaw - camRef.current.desiredYaw), Math.cos(targetYaw - camRef.current.desiredYaw));
          camRef.current.desiredYaw += yawDelta * 0.04;
          camRef.current.desiredPitch += (targetPitch - camRef.current.desiredPitch) * 0.04;
        }
      } else if (cameraModeRef.current === 'dss_focus' && foundDss) {
        camRef.current.desiredTarget.copy(dssWp);
        if (!manualZoomRef.current) {
          camRef.current.desiredDist = isOneToOneMode
            ? Math.max(0.025, dssVisualR * 8.5)
            : Math.max(11, dssVisualR * 9.5);
        }
      } else if (cameraModeRef.current === 'fit_route' && foundOrigin && foundTarget && !tr.arrived) {
        routeCenterWp.addVectors(originWp, targetWp).multiplyScalar(0.5);
        const routeSpan = originWp.distanceTo(targetWp);
        routeCenterWp.y += Math.min(6, routeSpan * 0.05);
        camRef.current.desiredTarget.copy(routeCenterWp);
        if (!manualZoomRef.current) {
          const vFovRad = (camera.fov * Math.PI) / 180;
          const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * Math.max(0.65, camera.aspect));
          const limitingHalfFov = Math.min(vFovRad / 2, hFovRad / 2);
          const routeRad = Math.max(10, routeSpan * 0.58 + Math.max(originVisualR, targetVisualR) * 2.5);
          camRef.current.desiredDist = Math.max(24, Math.min(14000, (routeRad * 1.12) / Math.tan(limitingHalfFov)));
        }
      } else if (cameraModeRef.current === 'fit_star' && foundFocusedStar && activeFocusedStarId !== null) {
        camRef.current.desiredTarget.copy(focusedStarWp);
        if (!manualZoomRef.current) {
          const starExt = starExtentMapRef.current.get(activeFocusedStarId) ?? 22;
          const starNorm = starPlaneNormalMapRef.current.get(activeFocusedStarId);
          camRef.current.desiredDist = computeFitDistanceForExtent(starExt, starNorm);
        }
      } else if (cameraModeRef.current === 'fit_system') {
        camRef.current.desiredTarget.set(0, 0, 0);
        if (!manualZoomRef.current) {
          camRef.current.desiredDist = computeFitDistance();
        }
      }

      const cam = camRef.current;
      // Keep Smart Auto-FPS at 60 FPS during active camera glides, focus transitions, or zoom sweeps (works in OBS Stream View too!)
      if (
        Math.abs(cam.desiredDist - cam.dist) > Math.max(0.02, cam.dist * 0.015) ||
        Math.abs(cam.desiredPitch - cam.pitch) > 0.015 ||
        Math.abs(cam.desiredYaw - cam.yaw) > 0.045 ||
        cam.target.distanceTo(cam.desiredTarget) > Math.max(0.05, cam.dist * 0.015)
      ) {
        notifyViewportActivity(2500);
      }
      const camEase = activePlate?.active ? 0.16 : 0.08;
      cam.yaw += (cam.desiredYaw - cam.yaw) * camEase;
      cam.pitch += (cam.desiredPitch - cam.pitch) * camEase;
      cam.dist += (cam.desiredDist - cam.dist) * camEase;
      cam.target.lerp(cam.desiredTarget, camEase);

      camera.position.set(
        cam.target.x + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw),
        cam.target.y + cam.dist * Math.sin(cam.pitch),
        cam.target.z + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)
      );
      camera.lookAt(cam.target);

      // Dynamic near/far projection planes in TRUE 1:1 mode prevent z-fighting at 1,000 AU AND near-clipping on 200 km moons!
      if (isOneToOneMode) {
        const desiredNear = Math.max(0.00025, Math.min(2.5, cam.dist * 0.0025));
        const desiredFar = Math.max(500_000, cam.dist * 12_000);
        if (Math.abs(camera.near - desiredNear) / camera.near > 0.08 || Math.abs(camera.far - desiredFar) / camera.far > 0.08) {
          camera.near = desiredNear;
          camera.far = desiredFar;
          camera.updateProjectionMatrix();
        }
        // Update sub-pixel optical glint markers (visible across the vast 1:1 void, vanish seamlessly as you dive in!)
        const bWp = new THREE.Vector3();
        for (const bc of oneToOneBeacons) {
          bc.pivot.getWorldPosition(bWp);
          const dist = camera.position.distanceTo(bWp);
          const ratio = dist / Math.max(0.001, bc.visualRadius);
          if (ratio > 42) {
            bc.sprite.visible = true;
            const fade = Math.max(0, Math.min(1, (ratio - 42) / 65));
            bc.mat.opacity = fade * (bc.isStar ? 0.95 : 0.82);
            const spSize = dist * (bc.isStar ? 0.018 : 0.011);
            bc.sprite.scale.set(spSize, spSize, 1);
          } else {
            bc.sprite.visible = false;
          }
        }
      }

      // Keep White Dwarf / Neutron anamorphic flare & luminous star corona halos locked 100% squarely
      // to the current frame's camera in WORLD space (compensating for inclined parent orbital frames so
      // tilted binary/trinary stars NEVER slice their halo quad diagonally across the star's front face!)
      if (pulsarJetRigs.length > 0) {
        for (const rig of pulsarJetRigs) {
          if (rig.flareMesh) {
            if (rig.flareMesh.parent) {
              rig.flareMesh.parent.getWorldQuaternion(fxTiltInvQ).invert();
              rig.flareMesh.quaternion.copy(fxTiltInvQ).multiply(camera.quaternion);
            } else {
              rig.flareMesh.quaternion.copy(camera.quaternion);
            }
          }
        }
      }
      if (starHaloRigs.length > 0) {
        for (const hr of starHaloRigs) {
          if (hr.haloMesh.parent) {
            hr.haloMesh.parent.getWorldQuaternion(fxTiltInvQ).invert();
            hr.haloMesh.quaternion.copy(fxTiltInvQ).multiply(camera.quaternion);
          } else {
            hr.haloMesh.quaternion.copy(camera.quaternion);
          }
        }
      }

      // Fire the clean zero-HUD NASA Telemetry Plate capture once camera slew settles (~1.05s)
      // AND (for single-body / ringed-body planet portraits) strictly AFTER top-priority 4K texture streaming finishes!
      if (activePlate && activePlate.active && plateEntry) {
        if (!activePlate.captured && activePlate.wait4k && activePlate.started4kRigMap !== planetSurfaceRigMap) {
          activePlate.started4kRigMap = planetSurfaceRigMap;
          const pRig = planetSurfaceRigMap.get(activePlate.bodyId);
          if (!pRig || pRig.body.category !== 'Planet') {
            activePlate.ready4k = true;
          } else {
            const hitTrue4k = getCached4KPlanetTextures(systemAddress, pRig.body, pRig.insolationEarth, true);
            if (hitTrue4k) {
              pRig.mat.map = hitTrue4k.map;
              pRig.mat.normalMap = hitTrue4k.normalMap ?? null;
              pRig.mat.roughnessMap = hitTrue4k.roughnessMap ?? null;
              pRig.mat.emissiveMap = hitTrue4k.emissiveMap ?? null;
              pRig.mat.needsUpdate = true;
              if (pRig.cloudMat && hitTrue4k.cloudMap) {
                pRig.cloudMat.map = hitTrue4k.cloudMap;
                pRig.cloudMat.needsUpdate = true;
              }
              if (pRig.cloudShadowMat && hitTrue4k.cloudMap) {
                pRig.cloudShadowMat.uniforms.uCloudMap.value = hitTrue4k.cloudMap;
              }
              pRig.isUltra = true;
              activePlate.ready4k = true;
            } else {
              activePlate.ready4k = false;
              const capturedPlateRef = activePlate;
              const capturedRigMap = planetSurfaceRigMap;
              // Dispatch at #1 highest 'plate' priority (preempts focus, base & bg4k, forces true 4096×2048 across ALL workers!)
              void getProceduralBodyTexturesWorker4K(
                systemAddress,
                pRig.body,
                pRig.insolationEarth,
                () => planetSurfaceRigMapRef.current !== capturedRigMap || plateCaptureRef.current !== capturedPlateRef,
                'plate'
              ).then(uhd4k => {
                if (planetSurfaceRigMapRef.current !== capturedRigMap) return;
                if (uhd4k) {
                  pRig.mat.map = uhd4k.map;
                  pRig.mat.normalMap = uhd4k.normalMap ?? null;
                  pRig.mat.roughnessMap = uhd4k.roughnessMap ?? null;
                  pRig.mat.emissiveMap = uhd4k.emissiveMap ?? null;
                  pRig.mat.needsUpdate = true;
                  if (pRig.cloudMat && uhd4k.cloudMap) {
                    pRig.cloudMat.map = uhd4k.cloudMap;
                    pRig.cloudMat.needsUpdate = true;
                  }
                  if (pRig.cloudShadowMat && uhd4k.cloudMap) {
                    pRig.cloudShadowMat.uniforms.uCloudMap.value = uhd4k.cloudMap;
                  }
                  pRig.isUltra = true;
                }
                if (plateCaptureRef.current === capturedPlateRef) {
                  // Yield one animation frame after material swap so WebGL finishes GPU upload cleanly before capture
                  requestAnimationFrame(() => {
                    if (plateCaptureRef.current === capturedPlateRef) {
                      capturedPlateRef.ready4k = true;
                    }
                  });
                }
              });
            }
          }
        }

        const readyToSnap =
          activePlate.elapsedSec >= 1.05 &&
          (!activePlate.wait4k || activePlate.ready4k || activePlate.elapsedSec >= 15.0);

        if (!activePlate.captured && readyToSnap) {
          activePlate.captured = true;
          activePlate.capturedAtSec = activePlate.elapsedSec;
          const prevSelVis = selRing.visible;
          const prevLockVis = targetLockRing.visible;
          const prevOrigVis = originShipRing.visible;
          const prevTrLineVis = transitLine.visible;
          const prevTrShipVis = transitShip.visible;
          const prevDssVis = dssRouteLine.visible;
          const prevGridVis = grid.visible;

          // Selective wireframe visibility per plate framing mode:
          // - `portrait`: hide ALL orbit lines & HZ bands + cull nearby unrelated photobombers
          // - `moon_system`: keep ONLY the direct child moons' subtle orbit rings visible
          // - `orbit_showcase`: keep ONLY this record-breaking planet's orbit ellipse lit in gold!
          // - `system_wide`: keep all clean system orbit ellipses visible (hide only helper rings/grid/transit)
          const hiddenPlateObjs: { obj: THREE.Object3D; prev: boolean }[] = [];
          const boostedLines: { mat: THREE.LineBasicMaterial; prevColor: number; prevOpacity: number }[] = [];
          const keepLineObjs = new Set<THREE.Object3D>();
          if (activePlate.frameMode === 'moon_system') {
            const lineRoot =
              activePlate.bundleBarycenterId !== undefined
                ? (animatedNodes.find(a => a.node.body.bodyId === activePlate.bundleBarycenterId)?.pivot ?? plateEntry.pivot)
                : plateEntry.pivot;
            lineRoot.traverse(child => {
              if (child instanceof THREE.Line || child instanceof THREE.LineLoop) {
                keepLineObjs.add(child);
              }
            });
          } else if (activePlate.frameMode === 'orbit_showcase') {
            scene.traverse(obj => {
              if (obj instanceof THREE.Line && obj.userData?.orbitBodyId === activePlate.bodyId) {
                keepLineObjs.add(obj);
                const mat = obj.material as THREE.LineBasicMaterial;
                if (mat && 'color' in mat && 'opacity' in mat) {
                  boostedLines.push({ mat, prevColor: mat.color.getHex(), prevOpacity: mat.opacity });
                  mat.color.setHex(0xfbbf24);
                  mat.opacity = 0.92;
                }
              }
            });
          }
          scene.traverse(obj => {
            const isUnkeptLine =
              activePlate.frameMode !== 'system_wide' &&
              (obj instanceof THREE.Line || obj instanceof THREE.LineLoop || obj instanceof THREE.LineSegments) &&
              !keepLineObjs.has(obj);
            const hideForPortrait =
              (activePlate.frameMode === 'portrait' || activePlate.frameMode === 'ring_survey') &&
              !!obj.userData?.hideInPortraitPlate;
            const hideHotspots =
              activePlate.frameMode !== 'ring_survey' && !!obj.userData?.isRingHotspotOverlay;
            if (isUnkeptLine || obj.userData?.hideInPlate || hideForPortrait || hideHotspots) {
              hiddenPlateObjs.push({ obj, prev: obj.visible });
              obj.visible = false;
            }
          });
          // In LOG mode portraits, cull compressed nearby photobombers;
          // in TRUE 1:1 portraits, KEEP all real neighboring bodies (binary partners, shepherd moons, close stars!)
          // so anything appearing in frame genuinely proves how close it sits in real space!
          if ((activePlate.frameMode === 'portrait' || activePlate.frameMode === 'ring_survey') && !isOneToOneMode) {
            const pCenter = new THREE.Vector3();
            plateEntry.pivot.getWorldPosition(pCenter);
            const otherPos = new THREE.Vector3();
            const cullDist = camRef.current.dist * 1.9;
            for (const a of animatedNodes) {
              const obId = a.node.body.bodyId;
              if (obId === activePlate.bodyId || a.node.body.category === 'Barycenter') continue;
              // Never hide an ancestor pivot (would hide our subject!)
              let isAnc = false;
              let p: THREE.Object3D | null = plateEntry.pivot.parent;
              while (p) {
                if (p === a.pivot) { isAnc = true; break; }
                p = p.parent;
              }
              if (isAnc) continue;
              a.pivot.getWorldPosition(otherPos);
              if (otherPos.distanceTo(pCenter) < cullDist) {
                hiddenPlateObjs.push({ obj: a.pivot, prev: a.pivot.visible });
                a.pivot.visible = false;
              }
            }
          }

          // Hide synthetic 1:1 star-glint crosshair HUD sprites on single-body portraits for pure Voyager photography;
          // KEEP them on 1:1 Full-System & 1:1 Moon-System overview plates so sub-pixel worlds remain visible along their orbits!
          if (activePlate.frameMode === 'portrait' || activePlate.frameMode === 'ring_survey') {
            for (const bc of oneToOneBeacons) {
              if (bc.sprite.visible) {
                hiddenPlateObjs.push({ obj: bc.sprite, prev: true });
                bc.sprite.visible = false;
              }
            }
          }

          selRing.visible = false;
          targetLockRing.visible = false;
          originShipRing.visible = false;
          transitLine.visible = false;
          transitShip.visible = false;
          dssRouteLine.visible = false;
          grid.visible = false;

          // Fallback safety: if 4K worker failed/timed out, still guarantee at least 2K before snapping!
          const platePlanetRig = planetSurfaceRigMap.get(activePlate.bodyId);
          if (platePlanetRig && !platePlanetRig.isUltra && platePlanetRig.body.category === 'Planet') {
            const uhd =
              getCached4KPlanetTextures(systemAddress, platePlanetRig.body, platePlanetRig.insolationEarth, true) ??
              getProceduralBodyTextures(systemAddress, platePlanetRig.body, 'ultra', platePlanetRig.insolationEarth);
            platePlanetRig.mat.map = uhd.map;
            platePlanetRig.mat.normalMap = uhd.normalMap ?? null;
            platePlanetRig.mat.roughnessMap = uhd.roughnessMap ?? null;
            platePlanetRig.mat.emissiveMap = uhd.emissiveMap ?? null;
            platePlanetRig.mat.needsUpdate = true;
            if (platePlanetRig.cloudMat && uhd.cloudMap) {
              platePlanetRig.cloudMat.map = uhd.cloudMap;
              platePlanetRig.cloudMat.needsUpdate = true;
            }
            if (platePlanetRig.cloudShadowMat && uhd.cloudMap) {
              platePlanetRig.cloudShadowMat.uniforms.uCloudMap.value = uhd.cloudMap;
            }
            platePlanetRig.isUltra = true;
          }

          const prevSize = renderer.getSize(new THREE.Vector2());
          const prevPixelRatio = renderer.getPixelRatio();
          const prevAspect = camera.aspect;
          const gCfgPlate = graphicsPrefsRef.current;
          const plateDims = plateResToDimensions(gCfgPlate.plateResolution);
          const want4kWebgl = gCfgPlate.plateResolution === '4k' || gCfgPlate.plate4kSupersampling;
          const can4k = want4kWebgl && renderer.capabilities.maxTextureSize >= 4096;
          const capW = can4k ? 3840 : 1920;
          const capH = can4k ? 2160 : 1080;
          let plateCanvas: HTMLCanvasElement | null = null;
          try {
            // Render the plate WebGL frame at native 4K (3840×2160) without disturbing on-screen CSS sizing!
            renderer.setPixelRatio(1);
            renderer.setSize(capW, capH, false);
            camera.aspect = capW / capH;
            camera.updateProjectionMatrix();
            renderSceneWithLensing();

            // Project real 3D planet poles, limb, each ring band (A/B/C), and glowing mineral hotspots
            // straight through the active 4K 16:9 camera so Option B leader branches align with sub-pixel accuracy!
            let ringBlueprintAnchors: RingBlueprintAnchors | null = null;
            const rigForPlate = ringShadowRigs.find(r => r.bodyId === activePlate.bodyId);
            if (rigForPlate && (activePlate.frameMode === 'ring_survey' || activePlate.forcedFrameMode === 'ring_survey')) {
              scene.updateMatrixWorld(true);
              camera.updateMatrixWorld(true);
              const projectUv = (worldPt: THREE.Vector3) => {
                const ndc = worldPt.clone().project(camera);
                return { u: ndc.x * 0.5 + 0.5, v: -ndc.y * 0.5 + 0.5 };
              };
              const tg = rigForPlate.tiltGroup;
              const rVis = rigForPlate.visualRadius;
              const pCenterW = new THREE.Vector3();
              tg.getWorldPosition(pCenterW);
              const nPoleW = new THREE.Vector3(0, rVis, 0).applyMatrix4(tg.matrixWorld);
              const sPoleW = new THREE.Vector3(0, -rVis, 0).applyMatrix4(tg.matrixWorld);

              // Lower-right sphere limb in camera screen space
              const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
              const camDown = new THREE.Vector3(0, -1, 0).applyQuaternion(camera.quaternion).normalize();
              const limbW = pCenterW
                .clone()
                .addScaledVector(camRight, rVis * 0.78)
                .addScaledVector(camDown, rVis * 0.62);

              const rbMeta = tg.userData.ringBlueprintMeta as
                | {
                    rings: { label: string; rIn: number; rOut: number }[];
                    hotspots: { label: string; isTritium: boolean; localPos: THREE.Vector3 }[];
                  }
                | undefined;

              const pCenterUv = projectUv(pCenterW);
              const ringBands: { label: string; u: number; v: number }[] = [];
              if (rbMeta && rbMeta.rings.length > 0) {
                const outerR = Math.max(...rbMeta.rings.map(r => r.rOut));
                let bestAng = 0;
                let bestScore = -1e9;
                const tmpW = new THREE.Vector3();
                for (let s = 0; s < 64; s++) {
                  const a = (s / 64) * Math.PI * 2;
                  tmpW.set(Math.cos(a) * outerR, 0, Math.sin(a) * outerR).applyMatrix4(tg.matrixWorld);
                  const uv = projectUv(tmpW);
                  const radSep = Math.hypot(uv.u - pCenterUv.u, uv.v - pCenterUv.v);
                  const score = radSep * 2.2 + (uv.u - pCenterUv.u) * 1.4 - Math.abs(uv.v - 0.34) * 1.8;
                  if (uv.u > pCenterUv.u + 0.06 && uv.v > 0.14 && uv.v < 0.56 && score > bestScore) {
                    bestScore = score;
                    bestAng = a;
                  }
                }
                rbMeta.rings.forEach((rg, idx) => {
                  const rMid = (rg.rIn + rg.rOut) * 0.5;
                  const angOffset = rbMeta.rings.length > 1 ? (idx - (rbMeta.rings.length - 1) * 0.5) * 0.22 : 0;
                  const ptW = new THREE.Vector3(
                    Math.cos(bestAng + angOffset) * rMid,
                    0,
                    Math.sin(bestAng + angOffset) * rMid
                  ).applyMatrix4(tg.matrixWorld);
                  const uv = projectUv(ptW);
                  ringBands.push({ label: rg.label, u: uv.u, v: uv.v });
                });
              }

              const projHotspots = (rbMeta?.hotspots ?? []).map(h => {
                const w = h.localPos.clone().applyMatrix4(tg.matrixWorld);
                const uv = projectUv(w);
                return { label: h.label, isTritium: h.isTritium, u: uv.u, v: uv.v };
              });

              ringBlueprintAnchors = {
                planetCenter: pCenterUv,
                northPole: projectUv(nPoleW),
                southPole: projectUv(sPoleW),
                lowerRightLimb: projectUv(limbW),
                ringBands,
                hotspots: projHotspots
              };
            }

            const pm = plateMetaRef.current;
            const analysis = classifyNotableBody(activePlate.body, bodiesRef.current, activePlate.reasonHint, activePlate.recordBadge, activePlate.forcedFrameMode);

            // Project exact 3D visual feature points for Option B Multi-Phenomenon Blueprint leader lines!
            let phenomenonBlueprintAnchors: PhenomenonBlueprintAnchor[] | null = null;
            let phenomenonInsetCaptures: PhenomenonInsetCapture[] | null = null;
            let wideBackdropCanvas: HTMLCanvasElement = renderer.domElement;

            if (analysis.phenomenon && (analysis.coPhenomena?.length ?? 0) >= 1) {
              scene.updateMatrixWorld(true);
              camera.updateMatrixWorld(true);
              const projectPhenUv = (worldPt: THREE.Vector3) => {
                const ndc = worldPt.clone().project(camera);
                return { u: ndc.x * 0.5 + 0.5, v: -ndc.y * 0.5 + 0.5 };
              };
              const camRightW = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
              const camUpW = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
              const wideCamPos = camera.position.clone();
              const wideCamQuat = camera.quaternion.clone();
              const wideCamNear = camera.near;
              const wideCamFar = camera.far;
              const wideCamTarget = camRef.current.target.clone();
              const tanHalfFovWide = Math.tan(((camera.fov * Math.PI) / 180) * 0.5);

              const allSpotPhens = [analysis.phenomenon, ...(analysis.coPhenomena ?? [])];
              const pA = new THREE.Vector3();
              const pB = new THREE.Vector3();
              const anchorsOut: PhenomenonBlueprintAnchor[] = [];
              allSpotPhens.forEach((ph, idx) => {
                const hasA = getInteractionBodyWorldPos(ph.primaryId, pA);
                const hasB = getInteractionBodyWorldPos(ph.secondaryId, pB);
                const rA = getInteractionBodyVisualRadius(ph.primaryId);
                const rB = getInteractionBodyVisualRadius(ph.secondaryId);
                const ptW = new THREE.Vector3();
                if (hasA && hasB && ph.primaryId !== ph.secondaryId) {
                  const sep = pA.distanceTo(pB);
                  if (ph.kind === 'circumbinary_disk') {
                    // Land squarely on the glowing flared golden circumbinary dust torus wall (~0.56 × sep)
                    ptW.copy(pA).add(pB).multiplyScalar(0.5);
                    ptW.addScaledVector(camRightW, Math.max(sep * 0.56, (rA + rB) * 1.9));
                  } else if (
                    ph.kind === 'roche_overflow' ||
                    ph.kind === 'wind_fed_accretion' ||
                    ph.kind === 'contact_binary' ||
                    ph.kind === 'colliding_wind' ||
                    ph.kind === 'spider_pulsar' ||
                    ph.kind === 'magnetic_spi' ||
                    ph.kind === 'gw_inspiral' ||
                    ph.kind === 'common_envelope' ||
                    ph.kind === 'tidal_teardrop'
                  ) {
                    const tLerp = ph.kind === 'roche_overflow' || ph.kind === 'wind_fed_accretion' ? 0.36 : 0.5;
                    ptW.copy(pA).lerp(pB, tLerp);
                  } else if (ph.kind === 'planetary_bow_shock') {
                    const toStar = pA.clone().sub(pB);
                    if (toStar.lengthSq() > 1e-6) toStar.normalize();
                    else toStar.copy(camRightW);
                    ptW.copy(pB).addScaledVector(toStar, rB * 1.72);
                  } else if (ph.kind === 'planetary_aurora') {
                    ptW.copy(pB).addScaledVector(camUpW, rB * 0.95);
                  } else if (ph.kind === 'shepherd_resonance') {
                    ptW.copy(pA).addScaledVector(camRightW, Math.max(rA * 1.85, sep * 0.72));
                  } else {
                    ptW.copy(pB);
                  }
                } else if (hasA) {
                  ptW.copy(pA);
                  const sideSign = idx % 2 === 0 ? 1 : -1;
                  if (
                    ph.kind === 'be_decretion_disk' ||
                    ph.kind === 'stellar_superflare' ||
                    ph.kind === 'agb_dust_shell' ||
                    ph.kind === 'wr_lbv_nebula'
                  ) {
                    ptW.addScaledVector(camRightW, sideSign * Math.max(rA * 1.45, 0.08));
                    ptW.addScaledVector(camUpW, (idx % 3 === 0 ? 0.55 : -0.45) * Math.max(rA, 0.06));
                  } else {
                    ptW.addScaledVector(camRightW, sideSign * Math.max(rA * 1.15, 0.05));
                  }
                } else {
                  return;
                }
                const uv = projectPhenUv(ptW);
                anchorsOut.push({ id: ph.id, u: uv.u, v: uv.v });
              });
              phenomenonBlueprintAnchors = anchorsOut;

              // Synchronously capture up to 2 Magnified 1:1 Zoom Inset Windows for compact/small sub-bodies
              // hosting bespoke phenomena (e.g. Black Hole A Kerr/Einstein ring, Herbig Star B Superflare/Proto-Disk,
              // or Cryo-Plume Moon Enceladus) — zero extra auto-snaps, ~3ms total GPU time!
              const insetGroups = new Map<
                number,
                { body: BodyRecord; phens: AstrophysicalInteraction[]; priority: number }
              >();
              for (const ph of allSpotPhens) {
                let hostBody: BodyRecord | null = null;
                let prio = 1;
                if (
                  ph.kind === 'einstein_lensing' ||
                  ph.kind === 'kerr_ergosphere' ||
                  ph.kind === 'magnetar_field' ||
                  ph.kind === 'pulsar_wind_nebula' ||
                  ph.kind === 'thorne_zytkow'
                ) {
                  hostBody = ph.primaryBody;
                  prio = 3;
                } else if (
                  ph.kind === 'be_decretion_disk' ||
                  ph.kind === 'stellar_superflare' ||
                  ph.kind === 'agb_dust_shell' ||
                  ph.kind === 'wr_lbv_nebula'
                ) {
                  hostBody = ph.primaryBody;
                  prio = 2;
                } else if (ph.kind === 'cryo_plume') {
                  hostBody = ph.secondaryBody;
                  prio = 2;
                }
                if (!hostBody) continue;
                const existing = insetGroups.get(hostBody.bodyId);
                if (existing) {
                  existing.phens.push(ph);
                  existing.priority = Math.max(existing.priority, prio) + 1;
                } else {
                  insetGroups.set(hostBody.bodyId, { body: hostBody, phens: [ph], priority: prio });
                }
              }

              const insetCandidates: {
                body: BodyRecord;
                phens: AstrophysicalInteraction[];
                worldPos: THREE.Vector3;
                rVis: number;
                closeDistOverride?: number;
                headerLabelOverride?: string;
                sourceUv: { u: number; v: number };
                priority: number;
              }[] = [];

              for (const [bid, grp] of insetGroups.entries()) {
                const wPos = new THREE.Vector3();
                if (!getInteractionBodyWorldPos(bid, wPos)) continue;
                const rVis = getInteractionBodyVisualRadius(bid);
                const distWide = Math.max(1e-4, wideCamPos.distanceTo(wPos));
                const screenFrac = rVis / (distWide * tanHalfFovWide);
                const subU = (grp.body.subType ?? '').trim().toUpperCase();
                const isCompactExotic =
                  subU === 'H' ||
                  subU === 'SUPERMASSIVEBLACKHOLE' ||
                  subU.includes('BLACK HOLE') ||
                  subU === 'N' ||
                  subU.includes('NEUTRON');
                // Only zoom-inset bodies that are small in the wide frame (or compact BH/NS whose horizon is tiny!)
                if (!isCompactExotic && screenFrac > 0.24) continue;
                const uv = projectPhenUv(wPos);
                if (uv.u < 0.05 || uv.u > 0.95 || uv.v < 0.05 || uv.v > 0.95) continue;
                insetCandidates.push({
                  body: grp.body,
                  phens: grp.phens,
                  worldPos: wPos,
                  rVis,
                  sourceUv: uv,
                  priority: grp.priority
                });
              }

              // Also add an Inner-Binary Close-Up Inset whenever a wide outer disk (Circumbinary Disk / Trojan)
              // wraps a tight inner binary phenomenon (e.g., Tidal Teardrop, Contact Binary, Roche Overflow, Colliding Wind)
              // so the deformed stars / plasma bridge get a crisp close-up inset inside the wide disk plate!
              const hasWideOuterPhen = allSpotPhens.some(
                p => p.kind === 'circumbinary_disk' || p.kind === 'trojan_clouds'
              );
              if (hasWideOuterPhen && insetCandidates.length < 2) {
                const innerBinPhen = allSpotPhens.find(
                  p =>
                    p.primaryId !== p.secondaryId &&
                    (p.kind === 'tidal_teardrop' ||
                      p.kind === 'contact_binary' ||
                      p.kind === 'roche_overflow' ||
                      p.kind === 'colliding_wind' ||
                      p.kind === 'gw_inspiral' ||
                      p.kind === 'common_envelope')
                );
                if (innerBinPhen) {
                  const binA = new THREE.Vector3();
                  const binB = new THREE.Vector3();
                  if (
                    getInteractionBodyWorldPos(innerBinPhen.primaryId, binA) &&
                    getInteractionBodyWorldPos(innerBinPhen.secondaryId, binB)
                  ) {
                    const midW = binA.clone().add(binB).multiplyScalar(0.5);
                    const rA = getInteractionBodyVisualRadius(innerBinPhen.primaryId);
                    const rB = getInteractionBodyVisualRadius(innerBinPhen.secondaryId);
                    const sepBin = binA.distanceTo(binB);
                    const wideDistMid = Math.max(1e-4, wideCamPos.distanceTo(midW));
                    const uvMid = projectPhenUv(midW);
                    const tagA = (innerBinPhen.primaryBody.displaySuffix || innerBinPhen.primaryBody.displayName || 'A').trim().toUpperCase();
                    const tagB = (innerBinPhen.secondaryBody.displaySuffix || innerBinPhen.secondaryBody.displayName || 'B').trim().toUpperCase();
                    // Zoom tight onto the L1 tidal interface / deformed inner binary (~2.4x-5x closer than wide shot!)
                    const targetCloseBin = Math.max(sepBin * 1.15, (rA + rB) * 1.55, 0.16);
                    insetCandidates.push({
                      body: innerBinPhen.primaryBody,
                      phens: [innerBinPhen],
                      worldPos: midW,
                      rVis: Math.max(rA, rB),
                      closeDistOverride: Math.min(wideDistMid * 0.40, targetCloseBin),
                      headerLabelOverride: `MAGNIFIED // ${tagA} ↔ ${tagB} BINARY`,
                      sourceUv: uvMid,
                      priority: 2
                    });
                  }
                }
              }

              insetCandidates.sort((a, b) => b.priority - a.priority);
              const selectedInsets = insetCandidates.slice(0, 2);

              if (selectedInsets.length > 0) {
                // Copy wide WebGL frame FIRST so inset renders into renderer.domElement never overwrite it!
                const wideCopy = document.createElement('canvas');
                wideCopy.width = renderer.domElement.width;
                wideCopy.height = renderer.domElement.height;
                const wCtx = wideCopy.getContext('2d');
                if (wCtx) wCtx.drawImage(renderer.domElement, 0, 0);
                wideBackdropCanvas = wideCopy;

                // Temporarily hide orbital path lines during zoomed inset renders for pure deep-space photography!
                const hiddenInsetLines: { obj: THREE.Object3D; prev: boolean }[] = [];
                scene.traverse(obj => {
                  if ((obj instanceof THREE.Line || obj instanceof THREE.LineLoop) && obj.visible) {
                    hiddenInsetLines.push({ obj, prev: obj.visible });
                    obj.visible = false;
                  }
                });

                const insetW = 640;
                const insetH = 400;
                const builtInsets: PhenomenonInsetCapture[] = [];
                try {
                  renderer.setPixelRatio(1);
                  renderer.setSize(insetW, insetH, false);
                  camera.aspect = insetW / insetH;

                  for (const cand of selectedInsets) {
                    const subU = (cand.body.subType ?? '').trim().toUpperCase();
                    const isBhBody =
                      subU === 'H' || subU === 'SUPERMASSIVEBLACKHOLE' || subU.includes('BLACK HOLE');
                    const bhLensR = bhLensRadiusMap.get(cand.body.bodyId) ?? 0;
                    const hasWideCorona = cand.phens.some(
                      p =>
                        p.kind === 'be_decretion_disk' ||
                        p.kind === 'stellar_superflare' ||
                        p.kind === 'agb_dust_shell' ||
                        p.kind === 'wr_lbv_nebula' ||
                        p.kind === 'magnetar_field' ||
                        p.kind === 'pulsar_wind_nebula'
                    );
                    const wideDistCand = Math.max(1e-4, wideCamPos.distanceTo(cand.worldPos));
                    const rawCloseDist =
                      cand.closeDistOverride ??
                      (isBhBody
                        ? Math.max(cand.rVis * 5.2, bhLensR * 1.48, 0.32)
                        : hasWideCorona
                          ? Math.max(cand.rVis * 7.6, 0.20)
                          : Math.max(cand.rVis * 3.8, 0.05));
                    // Always guarantee a genuine telephoto magnification (>= 2.2x closer than the main wide camera!)
                    const closeDist = Math.max(1e-3, Math.min(rawCloseDist, wideDistCand * 0.44));
                    const zoomRatio = wideDistCand / closeDist;
                    const zoomBadge =
                      zoomRatio >= 10 ? `${Math.round(zoomRatio)}× ZOOM` : `${zoomRatio.toFixed(1)}× ZOOM`;

                    // Match the wide shot's viewing direction (gently tilted ~18° for 3D disk depth!)
                    const viewDir = wideCamPos.clone().sub(cand.worldPos);
                    if (viewDir.lengthSq() < 1e-6) viewDir.set(0, 0.35, 1);
                    viewDir.normalize();
                    viewDir.addScaledVector(camUpW, 0.22).normalize();

                    camRef.current.target.copy(cand.worldPos);
                    camera.position.copy(cand.worldPos).addScaledVector(viewDir, closeDist);
                    camera.lookAt(cand.worldPos);
                    camera.near = Math.max(1e-5, closeDist * 0.004);
                    camera.far = Math.max(100000, closeDist * 2000);
                    camera.updateProjectionMatrix();
                    camera.updateMatrixWorld(true);

                    if (interactionRig.group.visible) {
                      interactionRig.update(
                        realClockSec,
                        camera.position,
                        getInteractionBodyWorldPos,
                        getInteractionBodyVisualRadius,
                        getInteractionOrbitalFrame
                      );
                    }
                    renderSceneWithLensing();

                    const insCanvas = document.createElement('canvas');
                    insCanvas.width = insetW;
                    insCanvas.height = insetH;
                    const iCtx = insCanvas.getContext('2d');
                    if (iCtx) iCtx.drawImage(renderer.domElement, 0, 0);

                    const shortTag = (cand.body.displaySuffix || cand.body.displayName || cand.body.name || 'TARGET')
                      .trim()
                      .toUpperCase();
                    const detailSub = isBhBody
                      ? `${(cand.body.mass ?? 0).toFixed(1)} M☉ BH`
                      : cand.body.category === 'Star' && cand.body.subType
                        ? `${cand.body.subType.toUpperCase()}${cand.body.starSubclass ?? ''}`
                        : '';
                    builtInsets.push({
                      bodyId: cand.body.bodyId,
                      headerLabel:
                        cand.headerLabelOverride ??
                        (detailSub ? `MAGNIFIED // ${shortTag} · ${detailSub}` : `MAGNIFIED // ${shortTag}`),
                      zoomBadge,
                      phenomenonIds: cand.phens.map(p => p.id),
                      sourceUv: cand.sourceUv,
                      accentHex: cand.phens[0]?.accentHex || '#38bdf8',
                      canvas: insCanvas
                    });
                  }
                  phenomenonInsetCaptures = builtInsets;
                } finally {
                  for (const h of hiddenInsetLines) h.obj.visible = h.prev;
                  camRef.current.target.copy(wideCamTarget);
                  camera.position.copy(wideCamPos);
                  camera.quaternion.copy(wideCamQuat);
                  camera.near = wideCamNear;
                  camera.far = wideCamFar;
                  camera.updateProjectionMatrix();
                  camera.updateMatrixWorld(true);
                  if (interactionRig.group.visible) {
                    interactionRig.update(
                      realClockSec,
                      camera.position,
                      getInteractionBodyWorldPos,
                      getInteractionBodyVisualRadius,
                      getInteractionOrbitalFrame
                    );
                  }
                }
              }
            }

            // Option B Multi-World Telemetry Plate Data + Synchronous GPU Telephoto Zoom Insets!
            // Triggers for TRINARY WORLDS, DOUBLE-BINARY WORLDS, BINARY PAIR, and DOUBLE TERRAFORMABLE PAIR plates!
            let multiWorldBundle: MultiWorldBundleData | null = null;
            if (
              activePlate.body.category === 'Planet' &&
              activePlate.frameMode === 'moon_system' &&
              !phenomenonInsetCaptures
            ) {
              const hintStr = activePlate.reasonHint ?? '';
              const isBundledDance =
                hintStr.startsWith('TRINARY WORLDS:') ||
                hintStr.startsWith('DOUBLE-BINARY WORLDS:') ||
                hintStr.startsWith('BINARY PAIR:');
              const isDoubleTerraPlate =
                analysis.tags.some(t => t.includes('DOUBLE TERRAFORMABLE PAIR') || t.includes('TERRAFORMABLE MOON OF TERRA'));

              let mwKind: MultiWorldBundleData['kind'] | null = null;
              let mwArchLabel = '';
              let mwPrimaries: BodyRecord[] = [];
              let mwPairs: [number, number][] = [];

              if (isBundledDance) {
                const grp = findPlanetaryMultiWorldGroup(activePlate.body, bodiesRef.current);
                if (grp && grp.primaryBodies.length >= 2) {
                  mwKind = grp.kind;
                  mwArchLabel = grp.architectureLabel;
                  mwPrimaries = grp.primaryBodies;
                  mwPairs = grp.barycenterPairs;
                }
              } else if (isDoubleTerraPlate) {
                const allCur = bodiesRef.current;
                let hostP = activePlate.body;
                let terraMoons = isBodyTerraformableOrElw(hostP) ? getTerraformableChildMoons(hostP, allCur) : [];
                if (terraMoons.length === 0 && hostP.parentBodyId !== null && hostP.parentBodyId !== undefined) {
                  const par = allCur.find(x => x.bodyId === hostP.parentBodyId);
                  if (par && par.category === 'Planet' && isBodyTerraformableOrElw(par)) {
                    hostP = par;
                    terraMoons = getTerraformableChildMoons(hostP, allCur);
                  }
                }
                if (terraMoons.length > 0) {
                  mwKind = 'double_terra';
                  const hTag = (hostP.displaySuffix || hostP.displayName).trim().toUpperCase();
                  const mTags = terraMoons.map(m => (m.displaySuffix || m.displayName).trim().toUpperCase()).join('+');
                  mwArchLabel = `${hTag} ← ${mTags}`;
                  mwPrimaries = [hostP, ...terraMoons];
                }
              }

              if (mwKind && mwPrimaries.length >= 2) {
                const allCur = bodiesRef.current;
                const moonCountsByBodyId: Record<number, number> = {};
                for (const mp of mwPrimaries) {
                  const cBary = new Set(
                    allCur.filter(x => x.category === 'Barycenter' && x.parentBodyId === mp.bodyId).map(x => x.bodyId)
                  );
                  moonCountsByBodyId[mp.bodyId] = allCur.filter(
                    x =>
                      x.category === 'Planet' &&
                      x.bodyId !== mp.bodyId &&
                      (x.parentBodyId === mp.bodyId ||
                        (x.parentBodyId !== null && x.parentBodyId !== undefined && cBary.has(x.parentBodyId)))
                  ).length;
                }

                // Helper to project any 3D world position to UV on the wide WebGL frame
                const wideCamPosMw = camera.position.clone();
                const wideCamTargetMw = camRef.current.target.clone();
                const wideCamQuatMw = camera.quaternion.clone();
                const wideCamNearMw = camera.near;
                const wideCamFarMw = camera.far;
                const camUpMw = new THREE.Vector3(0, 1, 0).applyQuaternion(wideCamQuatMw).normalize();
                const projectMwUv = (wp: THREE.Vector3) => {
                  const ndc = wp.clone().project(camera);
                  return {
                    u: Math.max(0.03, Math.min(0.97, (ndc.x + 1) * 0.5)),
                    v: Math.max(0.04, Math.min(0.96, (1 - ndc.y) * 0.5))
                  };
                };
                const getMwWorldPos = (bid: number, out: THREE.Vector3): boolean => {
                  const nd = animatedNodes.find(a => a.node.body.bodyId === bid);
                  if (!nd) return false;
                  nd.pivot.getWorldPosition(out);
                  return true;
                };
                const getMwVisRad = (bid: number): number => {
                  const nd = animatedNodes.find(a => a.node.body.bodyId === bid);
                  return nd?.node.visualRadius ?? 0.05;
                };

                const anchors: MultiWorldCalloutAnchor[] = [];
                for (const mp of mwPrimaries) {
                  const wp = new THREE.Vector3();
                  if (!getMwWorldPos(mp.bodyId, wp)) continue;
                  const uv = projectMwUv(wp);
                  const mCnt = moonCountsByBodyId[mp.bodyId] ?? 0;
                  anchors.push({
                    bodyId: mp.bodyId,
                    shortTag: (mp.displaySuffix || mp.displayName || String(mp.bodyId)).trim().toUpperCase(),
                    subLabel: `${(mp.subType ?? 'Planet').toUpperCase()}${mCnt > 0 ? ` · ${mCnt}M` : ''}`,
                    accentHex: getPlanetColor(mp.subType),
                    u: uv.u,
                    v: uv.v
                  });
                }

                // Select up to 2 crisp telephoto zoom inset targets:
                // - Trinary (A+B)+C -> Inset 1: Solo/dominant world C, Inset 2: Nested binary sub-pair A <-> B
                // - Double-Binary (A+B)+(C+D) -> Inset 1: Pair A <-> B, Inset 2: Pair C <-> D
                // - Binary Pair / Double-Terra -> Inset 1: World A, Inset 2: World B
                interface MwInsetCand {
                  bodyIds: number[];
                  worldPos: THREE.Vector3;
                  closeDist: number;
                  headerLabel: string;
                  subLabel: string;
                  accentHex: string;
                  sourceUv: { u: number; v: number };
                  hasRing: boolean;
                  pairSepDir?: THREE.Vector3;
                }
                const mwInsetCands: MwInsetCand[] = [];
                const buildSingleCand = (mp: BodyRecord): MwInsetCand | null => {
                  const wp = new THREE.Vector3();
                  if (!getMwWorldPos(mp.bodyId, wp)) return null;
                  const rVis = getMwVisRad(mp.bodyId);
                  const mpRings = (mp.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
                  const mpHasRing = mpRings.length > 0;
                  let ringMult = 1.0;
                  if (mpHasRing && rVis > 0) {
                    const maxRM = Math.max(...mpRings.map(r => r.outerRad || 0));
                    if (maxRM > 0) {
                      ringMult = Math.max(1.8, Math.min(4.8, (maxRM / TRUE_1TO1_METERS_PER_UNIT) / rVis));
                    }
                  }
                  const tag = (mp.displaySuffix || mp.displayName || '?').trim().toUpperCase();
                  const shortT = (mp.subType ?? 'Planet')
                    .replace(/^Sudarsky class /i, 'Class ')
                    .replace(/Gas giant with water based life/i, 'Water-Life')
                    .replace(/Gas giant with ammonia based life/i, 'Ammonia-Life')
                    .replace(/ gas giant$/i, ' Giant')
                    .replace(/High metal content body/i, 'HMC')
                    .replace(/Earthlike body/i, 'ELW')
                    .replace(/Rocky ice body/i, 'Rocky Ice')
                    .replace(/Rocky body/i, 'Rocky')
                    .replace(/Icy body/i, 'Icy')
                    .toUpperCase();
                  const mCnt = moonCountsByBodyId[mp.bodyId] ?? 0;
                  const radKm = mp.radius ? `${Math.round(mp.radius / 1000).toLocaleString()} km` : '';
                  const tmpK = mp.surfaceTemperature ? `${Math.round(mp.surfaceTemperature).toLocaleString()} K` : '';
                  const subParts = [radKm, tmpK, mCnt === 1 ? '1 MOON' : `${mCnt} MOONS`, mpHasRing ? 'RINGED' : ''].filter(Boolean);
                  return {
                    bodyIds: [mp.bodyId],
                    worldPos: wp,
                    closeDist: Math.max(0.004, rVis * (mpHasRing ? Math.max(3.6, ringMult * 2.25) : 3.25)),
                    headerLabel: `MAGNIFIED // ${tag} · ${shortT}`,
                    subLabel: subParts.join(' · '),
                    accentHex: getPlanetColor(mp.subType),
                    sourceUv: projectMwUv(wp),
                    hasRing: mpHasRing
                  };
                };

                const pushPairOrSingles = (idA: number, idB: number) => {
                  const bA = mwPrimaries.find(x => x.bodyId === idA);
                  const bB = mwPrimaries.find(x => x.bodyId === idB);
                  if (!bA || !bB) return;
                  const wpA = new THREE.Vector3();
                  const wpB = new THREE.Vector3();
                  if (!getMwWorldPos(idA, wpA) || !getMwWorldPos(idB, wpB)) return;
                  const sep = wpA.distanceTo(wpB);
                  const rA = getMwVisRad(idA);
                  const rB = getMwVisRad(idB);
                  // Only combine into a single pair inset if the two worlds are close enough
                  // (sep <= 14× sum of radii) for BOTH globes to be clearly visible side-by-side!
                  // Wide pairs (e.g., 3M km apart) get individual close-up portraits so smaller worlds aren't 1px specks!
                  if (sep <= (rA + rB) * 14.0) {
                    const mid = wpA.clone().add(wpB).multiplyScalar(0.5);
                    const tA = (bA.displaySuffix || bA.displayName || '?').trim().toUpperCase();
                    const tB = (bB.displaySuffix || bB.displayName || '?').trim().toUpperCase();
                    const mTot = (moonCountsByBodyId[idA] ?? 0) + (moonCountsByBodyId[idB] ?? 0);
                    const sepKm = sep > 0 ? `${Math.round((sep * TRUE_1TO1_METERS_PER_UNIT) / 1000).toLocaleString()} km SEP` : '';
                    const subParts = [
                      sepKm,
                      `${Math.round(bA.surfaceTemperature ?? 0)}K / ${Math.round(bB.surfaceTemperature ?? 0)}K`,
                      mTot > 0 ? `${mTot} MOONS` : ''
                    ].filter(Boolean);
                    const sepDir = wpB.clone().sub(wpA);
                    if (sepDir.lengthSq() > 1e-10) sepDir.normalize();
                    mwInsetCands.push({
                      bodyIds: [idA, idB],
                      worldPos: mid,
                      closeDist: Math.max(0.006, sep * 1.38 + Math.max(rA, rB) * 2.2, (rA + rB) * 3.2),
                      headerLabel: `MAGNIFIED // ${tA} ↔ ${tB} BINARY`,
                      subLabel: subParts.join(' · '),
                      accentHex: '#38bdf8',
                      sourceUv: projectMwUv(mid),
                      hasRing:
                        (bA.rings ?? []).some(r => !/\bbelt\b/i.test(r.name)) ||
                        (bB.rings ?? []).some(r => !/\bbelt\b/i.test(r.name)),
                      pairSepDir: sepDir.lengthSq() > 0.5 ? sepDir : undefined
                    });
                  } else {
                    const cA = buildSingleCand(bA);
                    const cB = buildSingleCand(bB);
                    if (cA) mwInsetCands.push(cA);
                    if (cB) mwInsetCands.push(cB);
                  }
                };

                if (mwKind === 'trinary' && mwPairs.length >= 1) {
                  const [pA, pB] = mwPairs[0];
                  const pairSet = new Set([pA, pB]);
                  const solo = mwPrimaries.find(m => !pairSet.has(m.bodyId)) ?? mwPrimaries[0];
                  const cSolo = buildSingleCand(solo);
                  if (cSolo) mwInsetCands.push(cSolo);
                  pushPairOrSingles(pA, pB);
                } else if (mwKind === 'double_binary' && mwPairs.length >= 2) {
                  pushPairOrSingles(mwPairs[0][0], mwPairs[0][1]);
                  pushPairOrSingles(mwPairs[1][0], mwPairs[1][1]);
                } else {
                  const c1 = buildSingleCand(mwPrimaries[0]);
                  const c2 = buildSingleCand(mwPrimaries[1]);
                  if (c1) mwInsetCands.push(c1);
                  if (c2) mwInsetCands.push(c2);
                }

                const builtMwInsets: MultiWorldInsetCapture[] = [];
                if (mwInsetCands.length > 0) {
                  // Snapshot the wide WebGL frame FIRST before reusing renderer.domElement for telephoto insets!
                  const wideCopy = document.createElement('canvas');
                  wideCopy.width = renderer.domElement.width;
                  wideCopy.height = renderer.domElement.height;
                  const wCtx = wideCopy.getContext('2d');
                  if (wCtx) wCtx.drawImage(renderer.domElement, 0, 0);
                  wideBackdropCanvas = wideCopy;

                  // Hide orbital lines & 1:1 star-glint beacons during zoomed close-up photography
                  const hiddenMwLines: { obj: THREE.Object3D; prev: boolean }[] = [];
                  scene.traverse(obj => {
                    if ((obj instanceof THREE.Line || obj instanceof THREE.LineLoop) && obj.visible) {
                      hiddenMwLines.push({ obj, prev: obj.visible });
                      obj.visible = false;
                    }
                  });
                  for (const bc of oneToOneBeacons) {
                    if (bc.sprite.visible) {
                      hiddenMwLines.push({ obj: bc.sprite, prev: true });
                      bc.sprite.visible = false;
                    }
                  }

                  const insetW = 640;
                  const insetH = 400;
                  try {
                    renderer.setPixelRatio(1);
                    renderer.setSize(insetW, insetH, false);
                    camera.aspect = insetW / insetH;

                    for (const cand of mwInsetCands.slice(0, 4)) {
                      const wideDistCand = Math.max(1e-4, wideCamPosMw.distanceTo(cand.worldPos));
                      const closeDist = Math.max(1e-4, Math.min(cand.closeDist, wideDistCand * 0.48));
                      const zoomRatio = wideDistCand / closeDist;
                      const zoomBadge =
                        zoomRatio >= 10 ? `${Math.round(zoomRatio)}× ZOOM` : `${zoomRatio.toFixed(1)}× ZOOM`;

                      const viewDir = wideCamPosMw.clone().sub(cand.worldPos);
                      if (viewDir.lengthSq() < 1e-6) viewDir.set(0, 0.35, 1);
                      viewDir.normalize();
                      // For close binary pair insets, swing perpendicular to the pair axis so A & B sit
                      // cleanly side-by-side horizontally instead of stacked vertically!
                      if (cand.pairSepDir) {
                        const perp = new THREE.Vector3().crossVectors(cand.pairSepDir, camUpMw);
                        if (perp.lengthSq() > 1e-4) {
                          perp.normalize();
                          if (perp.dot(viewDir) < 0) perp.negate();
                          viewDir.copy(perp).addScaledVector(camUpMw, 0.22).normalize();
                        }
                      } else if (cand.hasRing) {
                        viewDir.addScaledVector(camUpMw, 0.28).normalize();
                      }

                      camRef.current.target.copy(cand.worldPos);
                      camera.position.copy(cand.worldPos).addScaledVector(viewDir, closeDist);
                      camera.lookAt(cand.worldPos);
                      camera.near = Math.max(1e-6, closeDist * 0.004);
                      camera.far = Math.max(100000, closeDist * 2000);
                      camera.updateProjectionMatrix();
                      camera.updateMatrixWorld(true);

                      renderSceneWithLensing();

                      const insCanvas = document.createElement('canvas');
                      insCanvas.width = insetW;
                      insCanvas.height = insetH;
                      const iCtx = insCanvas.getContext('2d');
                      if (iCtx) iCtx.drawImage(renderer.domElement, 0, 0);

                      builtMwInsets.push({
                        bodyIds: cand.bodyIds,
                        headerLabel: cand.headerLabel,
                        subLabel: cand.subLabel,
                        zoomBadge,
                        sourceUv: cand.sourceUv,
                        accentHex: cand.accentHex,
                        canvas: insCanvas
                      });
                    }
                  } finally {
                    for (const h of hiddenMwLines) h.obj.visible = h.prev;
                    camRef.current.target.copy(wideCamTargetMw);
                    camera.position.copy(wideCamPosMw);
                    camera.quaternion.copy(wideCamQuatMw);
                    camera.near = wideCamNearMw;
                    camera.far = wideCamFarMw;
                    camera.updateProjectionMatrix();
                    camera.updateMatrixWorld(true);
                  }
                }

                multiWorldBundle = {
                  kind: mwKind,
                  architectureLabel: mwArchLabel,
                  primaryBodies: mwPrimaries,
                  moonCountsByBodyId,
                  barycenterPairs: mwPairs,
                  anchors,
                  insets: builtMwInsets
                };
              }
            }

            plateCanvas = compositeNasaTelemetryPlateCanvas(wideBackdropCanvas, {
              systemName: pm.systemName,
              systemDisplayName: pm.systemDisplayName || pm.systemName,
              distanceFromSol: pm.distanceFromSol,
              body: activePlate.body,
              allBodies: bodiesRef.current,
              dataSource,
              analysis,
              commanderName: pm.commanderName,
              shipName: pm.shipName,
              recordBadge: activePlate.recordBadge ?? null,
              captureScaleMode: scaleMode,
              ringBlueprintAnchors,
              phenomenonBlueprintAnchors,
              phenomenonInsetCaptures,
              multiWorldBundle
            });
          } finally {
            renderer.setPixelRatio(prevPixelRatio);
            renderer.setSize(prevSize.x, prevSize.y, false);
            camera.aspect = prevAspect;
            camera.updateProjectionMatrix();
          }

          const pm = plateMetaRef.current;
          const analysis = classifyNotableBody(activePlate.body, bodiesRef.current, activePlate.reasonHint, activePlate.recordBadge, activePlate.forcedFrameMode);

          for (const h of hiddenPlateObjs) h.obj.visible = h.prev;
          for (const bl of boostedLines) {
            bl.mat.color.setHex(bl.prevColor);
            bl.mat.opacity = bl.prevOpacity;
          }
          selRing.visible = prevSelVis;
          targetLockRing.visible = prevLockVis;
          originShipRing.visible = prevOrigVis;
          transitLine.visible = prevTrLineVis;
          transitShip.visible = prevTrShipVis;
          dssRouteLine.visible = prevDssVis;
          grid.visible = prevGridVis;

          const doneLabel = activePlate.recordBadge
            ? `🏆 ${activePlate.recordBadge.title}`
            : (activePlate.body.displaySuffix || activePlate.body.displayName);
          const snapSeq = ++plateBannerSeqRef.current;
          const snapSysAddr = pm.systemAddress;
          const snapSysName = pm.systemName;
          const snapBodyId = activePlate.frameMode === 'system_wide' ? null : activePlate.body.bodyId;
          const snapBodyName = activePlate.frameMode === 'system_wide' ? pm.systemDisplayName : activePlate.body.name;
          const snapIsAuto = activePlate.isAuto;
          const snapExportMode = activePlate.exportMode ?? 'archive';
          const snapRepostId = activePlate.repostSnapshotId;
          // Commit persistent dedup keys ONLY when archiving (never lock out auto-snap from a manual Pictures export!)
          const commitKey = activePlate.recordBadge
            ? `${snapSysAddr}:rec:${activePlate.recordBadge.key}:${activePlate.bodyId}`
            : activePlate.frameMode === 'system_wide'
              ? `${snapSysAddr}:system_wide`
              : activePlate.bundleBarycenterId !== undefined
                ? `${snapSysAddr}:bary:${activePlate.bundleBarycenterId}`
                : `${snapSysAddr}:${activePlate.bodyId}`;
          if (snapExportMode === 'archive') {
            autoSnappedKeysRef.current.add(commitKey);
          }
          inFlightSnapKeysRef.current.delete(commitKey);
          if (snapExportMode === 'archive' && activePlate.frameMode === 'system_wide') {
            autoSnappedKeysRef.current.add(`${snapSysAddr}:system_wide`);
            autoSnappedKeysRef.current.add(`${snapSysAddr}:multi_exotic`);
            autoSnappedKeysRef.current.add(`${snapSysAddr}:multi_remnant`);
          }
          if (snapExportMode === 'archive' && activePlate.bundleBarycenterId !== undefined && activePlate.body.category === 'Star') {
            autoSnappedKeysRef.current.add(`${snapSysAddr}:star_cluster_any`);
            for (const memberId of activePlate.moonBodyIds) {
              autoSnappedKeysRef.current.add(`${snapSysAddr}:${memberId}`);
            }
          }
          clearPlateBannerTimer();
          setPlateBanner({ phase: 'flash', label: doneLabel });
          if (plateCanvas) {
            if (snapExportMode === 'export_pictures') {
              void canvasToPngDataUrlAsync(plateCanvas)
                .then(pngDataUrl =>
                  api.exportSnapshotToPictures({
                    systemName: snapSysName,
                    bodyName: snapBodyName,
                    headline: analysis.headline,
                    imagePngBase64: pngDataUrl
                  })
                )
                .then(res => {
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  setPlateBanner({
                    phase: 'saved',
                    label: doneLabel,
                    customSavedMessage: res?.ok ? `✓ ${res.message}` : `✕ ${res?.message || 'EXPORT FAILED'}`
                  });
                  scheduleClearPlateBanner(3800, snapSeq);
                })
                .catch(() => {
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  scheduleClearPlateBanner(900, snapSeq);
                });
            } else if (snapExportMode === 'repost_discord' && snapRepostId) {
              void canvasToPngDataUrlAsync(plateCanvas)
                .then(pngDataUrl => api.postSnapshotToDiscord(snapRepostId, pngDataUrl))
                .then(res => {
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  setPlateBanner({
                    phase: 'saved',
                    label: doneLabel,
                    customSavedMessage: res?.ok
                      ? `✓ FULL PNG POSTED TO DISCORD · ${doneLabel}`
                      : `✕ ${res?.message || 'DISCORD POST FAILED'}`
                  });
                  scheduleClearPlateBanner(3200, snapSeq);
                })
                .catch(() => {
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  scheduleClearPlateBanner(900, snapSeq);
                });
            } else {
              void canvasToPlatePayloadsAsync(plateCanvas)
                .then(({ pngDataUrl, thumbnailWebpDataUrl }) =>
                  api.saveCartoSnapshot({
                    systemAddress: snapSysAddr,
                    systemName: snapSysName,
                    bodyId: snapBodyId,
                    bodyName: snapBodyName,
                    headline: analysis.headline,
                    whyInteresting: analysis.whyInteresting,
                    tags: analysis.tags,
                    isAutoCaptured: snapIsAuto,
                    imagePngBase64: pngDataUrl,
                    thumbnailWebpBase64: thumbnailWebpDataUrl,
                    width: plateDims.width,
                    height: plateDims.height
                  })
                )
                .then(res => {
                  // Only display the saved banner if a newer plate capture hasn't superseded this upload,
                  // and ALWAYS schedule auto-dismiss so slow Discord webhook posts can never leave it stuck!
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  setPlateBanner({
                    phase: 'saved',
                    label: doneLabel,
                    postedToDiscord: !!res?.autoPostedToDiscord
                  });
                  scheduleClearPlateBanner(2600, snapSeq);
                })
                .catch(() => {
                  if (plateBannerSeqRef.current !== snapSeq) return;
                  scheduleClearPlateBanner(900, snapSeq);
                });
            }
          }
        } else if (
          activePlate.captured &&
          (activePlate.elapsedSec - (activePlate.capturedAtSec ?? 1.05) >= 0.70 ||
            (activePlate.elapsedSec - (activePlate.capturedAtSec ?? 1.05) >= 0.15 &&
              (pendingCameraActionRef.current?.mode === 'dss_focus' ||
                pendingCameraActionRef.current?.mode === 'surface_focus')))
        ) {
          // 1) If another notable world queued up while we were shooting (and not entering DSS/Surface),
          //    seamlessly transition straight into capturing the next queued Telemetry Plate!
          const urgentCockpitMode =
            pendingCameraActionRef.current?.mode === 'dss_focus' ||
            pendingCameraActionRef.current?.mode === 'surface_focus';
          const nextQueued = !urgentCockpitMode ? plateQueueRef.current.shift() : undefined;
          if (nextQueued) {
            const inherited = {
              savedMode: activePlate.savedMode,
              savedManualZoom: activePlate.savedManualZoom,
              savedYaw: activePlate.savedYaw,
              savedPitch: activePlate.savedPitch,
              savedDist: activePlate.savedDist,
              savedTarget: activePlate.savedTarget.clone(),
              savedScaleMode: activePlate.savedScaleMode
            };
            plateCaptureRef.current = null;
            startPlateCapture(
              nextQueued.bodyId,
              nextQueued.isAuto,
              inherited,
              nextQueued.reasonHint,
              nextQueued.recordBadge,
              nextQueued.returnToGalaxyAfter || activePlate.returnToGalaxyAfter,
              nextQueued.forcedFrameMode,
              nextQueued.forcedScaleMode,
              nextQueued.bundleBarycenterId,
              nextQueued.exportMode,
              nextQueued.repostSnapshotId
            );
          } else {
            // 2) Queue drained -> restore scaleMode if we switched for anti-clutter/moon framing,
            //    release camera lock, and replay any deferred camera move (latest-wins)!
            const scaleToRestore = activePlate.switchedScaleForPlate ? activePlate.savedScaleMode : null;
            const shouldReturnGalaxy = !!activePlate.returnToGalaxyAfter;
            plateCaptureRef.current = null;
            onPlateBusyChangeRef.current?.(false);
            if (scaleToRestore && scaleToRestore !== scaleModeRef.current) {
              setScaleMode(scaleToRestore);
            }
            const deferred = pendingCameraActionRef.current;
            pendingCameraActionRef.current = null;

            if (deferred) {
              cameraModeRef.current = deferred.mode;
              manualZoomRef.current = false;
              setCameraModeUi(deferred.mode);
              if (deferred.mode === 'fit_star' && deferred.hostStarId != null) {
                focusedStarIdRef.current = deferred.hostStarId;
                setFocusedStarIdUi(deferred.hostStarId);
                applyAntiEdgeOnFraming(starPlaneNormalMapRef.current.get(deferred.hostStarId));
              } else if (deferred.mode === 'focus_body') {
                if (deferred.snapSpotCheck) {
                  snapSpotCheckCamRef.current = true;
                } else if (deferred.dist) {
                  cam.desiredDist = Math.min(cam.desiredDist, deferred.dist);
                }
              } else if (deferred.mode === 'fit_system') {
                cam.desiredTarget.set(0, 0, 0);
                cam.desiredDist = fitDistRef.current;
                applyAntiEdgeOnFraming();
              } else if (deferred.mode === 'fit_route') {
                applyAntiEdgeOnFraming();
              }
            } else {
              cameraModeRef.current = activePlate.savedMode;
              manualZoomRef.current = activePlate.savedManualZoom;
              cam.desiredYaw = activePlate.savedYaw;
              cam.desiredPitch = activePlate.savedPitch;
              cam.desiredDist = activePlate.savedDist;
              cam.desiredTarget.copy(activePlate.savedTarget);
            }
            scheduleClearPlateBanner(2200, plateBannerSeqRef.current);
            onAutoPlateCompleteRef.current?.(Boolean(shouldReturnGalaxy));
          }
        }
      }

      const labelEl = labelRef.current;
      if (labelEl) {
        const rect = dom.getBoundingClientRect();
        const placed: { x1: number; y1: number; x2: number; y2: number }[] = [];
        const sorted = [...animatedNodes].sort((a, b) => {
          const pa = a.node.body.bodyId === selectedRef.current ? 100 : a.node.body.terraformState ? 60 : a.node.body.category === 'Star' ? 50 : 10;
          const pb = b.node.body.bodyId === selectedRef.current ? 100 : b.node.body.terraformState ? 60 : b.node.body.category === 'Star' ? 50 : 10;
          return pb - pa;
        });

        let html = '';
        for (const a of sorted) {
          const b = a.node.body;
          const isSel = b.bodyId === selectedRef.current;
          if (!isSel && b.category === 'Barycenter') continue;
          a.pivot.getWorldPosition(wp).project(camera);
          if (wp.z > 1) continue;
          const sx = (wp.x * 0.5 + 0.5) * rect.width;
          const sy = (-wp.y * 0.5 + 0.5) * rect.height;
          if (sx < 8 || sx > rect.width - 8 || sy < 8 || sy > rect.height - 54) continue;

          const lbl = b.category === 'Barycenter' ? `⊕ B#${b.bodyId}` : (b.displaySuffix || b.displayName);
          const w = lbl.length * 7 + 10;
          const h = 17;
          const x1 = sx + 10;
          const y1 = sy - 9;
          const x2 = x1 + w;
          const y2 = y1 + h;

          let hit = false;
          for (const r of placed) {
            if (!(x2 + 4 < r.x1 || x1 - 4 > r.x2 || y2 + 3 < r.y1 || y1 - 3 > r.y2)) {
              hit = true;
              break;
            }
          }
          if (hit && !isSel) continue;
          placed.push({ x1, y1, x2, y2 });

          const col = isSel ? '#ff2e4c' : b.terraformState ? '#38bdf8' : '#ffffff';
          html += `<div style="position:absolute;left:${x1}px;top:${y1}px;color:${col};background:rgba(0,0,0,0.72);padding:1px 5px;border-radius:3px;text-shadow:0 0 6px #000;" class="mono text-[11px] font-bold whitespace-nowrap pointer-events-none">${lbl}</div>`;
        }

        // Station, Fleet Carrier & Planetary Port 3D Labels (collision-checked against body labels!)
        for (const sm of stationMarkers) {
          sm.mesh.getWorldPosition(wp).project(camera);
          if (wp.z > 1) continue;
          const sx = (wp.x * 0.5 + 0.5) * rect.width;
          const sy = (-wp.y * 0.5 + 0.5) * rect.height;
          if (sx < 8 || sx > rect.width - 8 || sy < 8 || sy > rect.height - 54) continue;
          const st = sm.station;
          const icon = st.category === 'Carrier' ? '❖' : st.category === 'Planetary' ? '▲' : '◈';
          const col = st.category === 'Carrier' ? '#22d3ee' : st.category === 'Planetary' ? '#34d399' : '#fbbf24';
          const lbl = `${icon} ${st.name}`;
          const w = lbl.length * 6.5 + 12;
          const h = 18;
          let x1 = sx + 8;
          let y1 = sy - 10;
          const collides = (ax: number, ay: number) =>
            placed.some(r => !(ax + w + 4 < r.x1 || ax - 4 > r.x2 || ay + h + 3 < r.y1 || ay - 3 > r.y2));
          if (collides(x1, y1)) {
            if (!collides(x1, sy + 12)) y1 = sy + 12;
            else if (!collides(x1, sy - 28)) y1 = sy - 28;
            else continue;
          }
          placed.push({ x1, y1, x2: x1 + w, y2: y1 + h });
          html += `<div style="position:absolute;left:${x1}px;top:${y1}px;color:${col};background:rgba(0,0,0,0.82);border:1px solid ${col}66;padding:1px 5px;border-radius:3px;text-shadow:0 0 6px #000;" class="mono text-[11px] font-bold whitespace-nowrap pointer-events-none">${lbl}</div>`;
        }

        // Numbered Suggested DSS Route Waypoint Badges (#1, #2, #3...) with overlap dodge
        for (const rs of routeStopCoords) {
          wp.copy(rs.pos).project(camera);
          if (wp.z > 1) continue;
          const sx = (wp.x * 0.5 + 0.5) * rect.width;
          const sy = (-wp.y * 0.5 + 0.5) * rect.height;
          if (sx < 8 || sx > rect.width - 8 || sy < 8 || sy > rect.height - 54) continue;
          const bw = 24;
          const bh = 16;
          let bx = sx - 12;
          let by = sy - 26;
          const collides = (ax: number, ay: number) =>
            placed.some(r => !(ax + bw + 3 < r.x1 || ax - 3 > r.x2 || ay + bh + 2 < r.y1 || ay - 2 > r.y2));
          if (collides(bx, by)) {
            if (!collides(sx - 12, sy + 14)) { bx = sx - 12; by = sy + 14; }
            else if (!collides(sx - 30, sy - 9)) { bx = sx - 30; by = sy - 9; }
          }
          placed.push({ x1: bx, y1: by, x2: bx + bw, y2: by + bh });
          html += `<div style="position:absolute;left:${bx}px;top:${by}px;color:#000;background:#fbbf24;padding:0px 5px;border-radius:999px;box-shadow:0 0 10px rgba(251,191,36,0.65);" class="mono text-[11px] font-extrabold whitespace-nowrap pointer-events-none">#${rs.order}</div>`;
        }

        // Live 3D Lakon Type-10 Defender Supercruise Tag
        if (transitShip.visible) {
          wp.copy(transitShip.position).project(camera);
          if (wp.z <= 1) {
            const sx = (wp.x * 0.5 + 0.5) * rect.width;
            const sy = (-wp.y * 0.5 + 0.5) * rect.height;
            if (sx >= 8 && sx <= rect.width - 8 && sy >= 8 && sy <= rect.height - 54) {
              html += `<div style="position:absolute;left:${sx + 10}px;top:${sy - 14}px;color:#6ee7b7;background:rgba(0,0,0,0.85);border:1px solid #34d39988;padding:1px 6px;border-radius:3px;box-shadow:0 0 10px rgba(52,211,153,0.35);" class="mono text-[11px] font-bold whitespace-nowrap pointer-events-none">▸ ${shipLabelRef.current}</div>`;
            }
          }
        }

        // Prime Meridian (0° PM) & North Pole (N) Tactical Callouts when Graticule is visible
        if (graticuleGroup.visible && activeGraticuleBodyId !== null) {
          tmpCamVec.subVectors(camera.position, tmpGratCenterWp).normalize();
          tmpGratDir.subVectors(pmOriginWp, tmpGratCenterWp).normalize();
          // Show 0° PM label when on the camera-facing hemisphere (or right on the limb)
          if (tmpGratDir.dot(tmpCamVec) > -0.12 && activeGraticuleR > 0) {
            wp.copy(pmOriginWp).project(camera);
            if (wp.z <= 1) {
              const sx = (wp.x * 0.5 + 0.5) * rect.width;
              const sy = (-wp.y * 0.5 + 0.5) * rect.height;
              if (sx >= 8 && sx <= rect.width - 8 && sy >= 8 && sy <= rect.height - 54) {
                const isLocked = Boolean(solarCalMapRef.current[`${systemAddress}:${activeGraticuleBodyId}`]);
                const pmTxt = isLocked ? '◆ 0° PM · SYNCED' : '◆ 0° PM · NOON DEF';
                const pmBorder = isLocked ? '1px solid rgba(253,224,71,0.85)' : '1px dashed rgba(251,191,36,0.75)';
                const pmColor = isLocked ? '#fde047' : '#fbbf24';
                html += `<div style="position:absolute;left:${sx + 7}px;top:${sy - 10}px;color:${pmColor};background:rgba(0,0,0,0.78);border:${pmBorder};padding:1px 5px;border-radius:3px;" class="mono text-[9px] font-bold whitespace-nowrap pointer-events-none">${pmTxt}</div>`;
              }
            }
          }
          // North Pole (N) badge
          wp.copy(northPoleWp).project(camera);
          if (wp.z <= 1) {
            const sx = (wp.x * 0.5 + 0.5) * rect.width;
            const sy = (-wp.y * 0.5 + 0.5) * rect.height;
            if (sx >= 8 && sx <= rect.width - 8 && sy >= 8 && sy <= rect.height - 54) {
              html += `<div style="position:absolute;left:${sx - 7}px;top:${sy - 16}px;color:#7dd3fc;background:rgba(0,0,0,0.76);border:1px solid rgba(125,211,252,0.55);padding:0px 4px;border-radius:2px;" class="mono text-[9px] font-bold whitespace-nowrap pointer-events-none">N</div>`;
            }
          }
        }

        // Live CMDR Surface Lat/Lon Radar Callout
        if (showRadarLabel) {
          wp.copy(pingWp).project(camera);
          if (wp.z <= 1) {
            const sx = (wp.x * 0.5 + 0.5) * rect.width;
            const sy = (-wp.y * 0.5 + 0.5) * rect.height;
            if (sx >= 8 && sx <= rect.width - 8 && sy >= 8 && sy <= rect.height - 54) {
              const c = surfTel.colorCss;
              const coordTxt = `${surfTel.lat.toFixed(2)}° / ${surfTel.lon.toFixed(2)}°`;
              html += `<div style="position:absolute;left:${sx + 10}px;top:${sy - 14}px;color:${c};background:rgba(0,0,0,0.82);border:1px solid ${c};padding:2px 6px;border-radius:3px;box-shadow:0 0 12px ${c}55;" class="mono text-[10px] font-bold whitespace-nowrap pointer-events-none">◎ ${surfTel.tag} · ${coordTxt}</div>`;
            }
          }
        }

        // Planetary Genesis & Formation Forecast Overlay Callouts (strictly hidden when GENESIS is OFF)
        if (showGenesisForecastRef.current && genesisRig && !plateCaptureRef.current?.active) {
          for (const anchor of genesisRig.getLabelAnchors()) {
            wp.copy(anchor.worldPos).project(camera);
            if (wp.z <= 1 && wp.z >= -1) {
              const sx = (wp.x * 0.5 + 0.5) * rect.width;
              const sy = (-wp.y * 0.5 + 0.5) * rect.height;
              if (sx >= 12 && sx <= rect.width - 12 && sy >= 12 && sy <= rect.height - 58) {
                html += `<div style="position:absolute;left:${sx + 8}px;top:${sy - 10}px;color:${anchor.colorCss};background:rgba(4,8,14,0.82);border:1px dashed ${anchor.colorCss}99;padding:1px 5px;border-radius:3px;" class="mono text-[9px] font-bold whitespace-nowrap pointer-events-none">${anchor.text}</div>`;
              }
            }
          }
        }
        if (html !== lastLabelHtml) {
          labelEl.innerHTML = html;
          lastLabelHtml = html;
        }
      }

      renderSceneWithLensing();

      // Frame-accurate Auto-Framed Stamped Theoretical Genesis Forecast Blueprint Plate
      // Temporarily positions camera at a 42° elevated hero orbital vantage, projects real 3D
      // callout leader anchors, captures a synchronous 1:1 telephoto inset window, and restores
      // the user's exact camera & HUD visibility in the same tick (zero flicker, never Atlas).
      if (pendingGenesisPlateRef.current) {
        pendingGenesisPlateRef.current = false;
        const proj: FutureEpochProjection = futureProjectionRef.current ?? {
          epochDeltaMY: futureEpochMY,
          isFuture: futureEpochMY > 0,
          projectedBodies: bodies,
          metaByBodyId: {},
          lostBodies: [],
          events: [],
          syntheticCount: 0,
          evolvedStarCount: 0,
          engulfedCount: 0
        };
        const baseFc = baselineGenesisForecast ?? genesisForecastRef.current;
        const activeFc = genesisForecastRef.current;
        const dims = plateResToDimensions(graphicsPrefs.plateResolution);

        // Ensure Genesis 3D overlay exists for the hero orbital shot
        if (!genesisRig) {
          genesisRigForecast = activeFc;
          genesisRig = buildGenesisOverlayRig(activeFc, animatedByBodyId, scaleMode, {
            hideNurseryMarkers: proj.isFuture
          });
          scene.add(genesisRig.group);
        }

        // Save live camera, floating-origin target, renderer size & HUD helper visibility state
        const savedCamPos = camera.position.clone();
        const savedCamQuat = camera.quaternion.clone();
        const savedCamFov = camera.fov;
        const savedCamAspect = camera.aspect;
        const savedCamNear = camera.near;
        const savedCamFar = camera.far;
        const savedCamTarget = camRef.current.target.clone();
        const savedPixelRatio = renderer.getPixelRatio();
        const savedSize = renderer.getSize(new THREE.Vector2());
        const savedGenesisVis = genesisRig.group.visible;
        const savedGridVis = grid.visible;
        const savedSelRingVis = selRing.visible;
        const savedTargetLockVis = targetLockRing.visible;
        const savedOriginShipVis = originShipRing.visible;
        const savedTransitLineVis = transitLine.visible;
        const savedTransitShipVis = transitShip.visible;
        const savedDssRouteVis = dssRouteLine.visible;
        const hiddenPlateObjs: Array<{ obj: THREE.Object3D; prev: boolean }> = [];

        // Hide Goldilocks bands & giant camera-scaled 1:1 star crosshair beacons (eliminates white washout!)
        scene.traverse((obj) => {
          if (obj.userData?.isGoldilocksBand && obj.visible) {
            hiddenPlateObjs.push({ obj, prev: true });
            obj.visible = false;
          }
        });
        for (const bc of oneToOneBeacons) {
          if (bc.sprite.visible) {
            hiddenPlateObjs.push({ obj: bc.sprite, prev: true });
            bc.sprite.visible = false;
          }
        }
        grid.visible = false;
        selRing.visible = false;
        targetLockRing.visible = false;
        originShipRing.visible = false;
        transitLine.visible = false;
        transitShip.visible = false;
        dssRouteLine.visible = false;

        let plateCanvas: HTMLCanvasElement | null = null;
        try {
          genesisRig.group.visible = true;
          scene.updateMatrixWorld();
          genesisRig.update(realClockSec);

          const hostHandle =
            animatedByBodyId.get(activeFc.hostBodyId) ??
            (activeFc.primaryStar ? animatedByBodyId.get(activeFc.primaryStar.bodyId) : undefined) ??
            animatedNodes[0];

          const hostPos = new THREE.Vector3();
          if (hostHandle) hostHandle.pivot.getWorldPosition(hostPos);
          const hostVisualR = hostHandle ? Math.max(0.25, hostHandle.node.visualRadius) : 1.0;

          // Compute crisp hero framing radius around active genesis zones & spawned/inner worlds
          let heroRadius = hostVisualR * 6.0;
          const mapAu = hostHandle ? createStarAuMapper(hostHandle.node, scaleMode) : null;

          if (mapAu) {
            if (!activeFc.thermo.isNonLuminousHost && activeFc.thermo.waterSnowLineAu > 0) {
              const sR = mapAu(activeFc.thermo.waterSnowLineAu);
              if (Number.isFinite(sR) && sR < hostVisualR * 350) {
                heroRadius = Math.max(heroRadius, sR * 1.12);
              }
            }
            if (activeFc.binaryStability) {
              const bR = mapAu(activeFc.binaryStability.criticalRadiusAu);
              if (Number.isFinite(bR) && bR < hostVisualR * 350) {
                heroRadius = Math.max(heroRadius, bR * 1.22);
              }
            }
            if (!proj.isFuture && !baseFc.gapAnalysisLocked) {
              for (const c of baseFc.planetaryCandidates) {
                const cR = mapAu(c.zoneOuterAu);
                if (Number.isFinite(cR) && cR < hostVisualR * 400) {
                  heroRadius = Math.max(heroRadius, cR * 1.15);
                }
              }
            }
          }

          // Include live positions of spawned synthetic planets & innermost real planets around host
          const synthPlanetHandles = animatedNodes.filter(
            (an) => an.node.body.bodyId <= -1001 && an.node.body.bodyId >= -1999
          );
          const hostChildPlanetHandles = animatedNodes
            .filter(
              (an) =>
                an.node.body.category === 'Planet' &&
                an.node.body.parentBodyId === (hostHandle?.node.body.bodyId ?? -99999)
            )
            .sort((a, b) => a.node.aDisplay - b.node.aDisplay)
            .slice(0, 4);

          const tmpP = new THREE.Vector3();
          for (const h of [...synthPlanetHandles, ...hostChildPlanetHandles]) {
            h.pivot.getWorldPosition(tmpP);
            const d = tmpP.distanceTo(hostPos);
            if (Number.isFinite(d) && d > 0 && d < hostVisualR * 450) {
              heroRadius = Math.max(heroRadius, d * 1.15);
            }
          }

          // Render Hero Orbital Frame at exact left-viewport aspect ratio (1364x942 -> 1.45:1)
          // with 64-bit floating origin centered cleanly on hostPos!
          const heroW = 1440;
          const heroH = 990;
          renderer.setPixelRatio(1);
          renderer.setSize(heroW, heroH, false);
          camRef.current.target.copy(hostPos);

          const pitch = 0.70;
          const yaw = 0.46;
          const heroDist = Math.max(hostVisualR * 6.5, heroRadius * 2.05);
          camera.fov = 40;
          camera.aspect = heroW / heroH;
          camera.near = Math.max(0.01, heroDist * 0.001);
          camera.far = Math.max(250_000, heroDist * 30);
          camera.updateProjectionMatrix();
          camera.position.set(
            hostPos.x + Math.cos(pitch) * Math.sin(yaw) * heroDist,
            hostPos.y + Math.sin(pitch) * heroDist,
            hostPos.z + Math.cos(pitch) * Math.cos(yaw) * heroDist
          );
          camera.lookAt(hostPos);
          camera.updateMatrixWorld(true);

          if (showAstroInteractionsRef.current && detectedInteractions.length > 0) {
            interactionRig.update(
              realClockSec,
              camera.position,
              getInteractionBodyWorldPos,
              getInteractionBodyVisualRadius,
              getInteractionOrbitalFrame
            );
          }
          renderSceneWithLensing();

          // Snapshot hero frame into offscreen canvas
          const mainFrameCanvas = document.createElement('canvas');
          mainFrameCanvas.width = heroW;
          mainFrameCanvas.height = heroH;
          mainFrameCanvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);

          // Project real 3D anchors from this exact hero camera into [0..1] normalized coordinates
          const projectWorld = (wPos: THREE.Vector3): { nx: number; ny: number } | null => {
            const p = wPos.clone().project(camera);
            if (p.z < -1 || p.z > 1) return null;
            return { nx: p.x * 0.5 + 0.5, ny: -p.y * 0.5 + 0.5 };
          };

          const anchors: GenesisPlateCalloutAnchor[] = [];
          const rigAnchors = genesisRig.getLabelAnchors();

          if (proj.isFuture) {
            for (const sh of synthPlanetHandles.slice(0, 2)) {
              sh.pivot.getWorldPosition(tmpP);
              const pr = projectWorld(tmpP);
              if (!pr) continue;
              const meta = proj.metaByBodyId[sh.node.body.bodyId];
              anchors.push({
                id: `synth_${sh.node.body.bodyId}`,
                title: sh.node.body.displaySuffix || sh.node.body.name,
                subtitle: `${meta?.badge ?? 'SYNTHETIC'} · ${((sh.node.body.semiMajorAxis ?? 0) / AU_METERS).toFixed(2)} AU`,
                accentHex: '#34d399',
                nx: pr.nx,
                ny: pr.ny
              });
            }
            if (hostHandle) {
              const pr = projectWorld(hostPos);
              const hostMeta = proj.metaByBodyId[hostHandle.node.body.bodyId];
              if (pr && hostMeta) {
                anchors.push({
                  id: 'evolved_host',
                  title: hostMeta.badge,
                  subtitle: `${hostHandle.node.body.name} · ${hostHandle.node.body.subType ?? ''}`,
                  accentHex: '#fbbf24',
                  nx: pr.nx,
                  ny: pr.ny
                });
              }
            }
          } else {
            const snowA = rigAnchors.find((a) => a.id === 'genesis_snowline');
            if (snowA) {
              const pr = projectWorld(snowA.worldPos);
              if (pr) {
                anchors.push({
                  id: 'snow',
                  title: 'FROST / SNOW LINE',
                  subtitle: `H₂O ~170 K · ${activeFc.thermo.waterSnowLineAu.toFixed(2)} AU`,
                  accentHex: '#fbbf24',
                  nx: pr.nx,
                  ny: pr.ny
                });
              }
            }
            const binA = rigAnchors.find((a) => a.id === 'genesis_hw_crit');
            if (binA && activeFc.binaryStability) {
              const pr = projectWorld(binA.worldPos);
              if (pr) {
                anchors.push({
                  id: 'binary_cav',
                  title: activeFc.binaryStability.mode === 'P_TYPE_CIRCUMBINARY' ? 'CIRCUMBINARY CAVITY' : 'S-TYPE TRUNCATION',
                  subtitle: `Holman–Wiegert r_crit = ${activeFc.binaryStability.criticalRadiusAu.toFixed(2)} AU`,
                  accentHex: '#fb7185',
                  nx: pr.nx,
                  ny: pr.ny
                });
              }
            }
            for (const cand of baseFc.planetaryCandidates.slice(0, 2)) {
              const ca = rigAnchors.find((a) => a.id === `genesis_cand_${cand.id}`);
              if (!ca) continue;
              const pr = projectWorld(ca.worldPos);
              if (pr) {
                anchors.push({
                  id: cand.id,
                  title: cand.kind === 'belt_assembly' ? 'SILICATE EMBRYO BELT' : 'UNFILLED HILL-STABILITY GAP',
                  subtitle: `${cand.label} · ${cand.predictedOrbitAu < 0.05 ? cand.predictedOrbitAu.toFixed(4) : cand.predictedOrbitAu.toFixed(2)} AU`,
                  accentHex: cand.kind === 'belt_assembly' ? '#fde68a' : '#34d399',
                  nx: pr.nx,
                  ny: pr.ny
                });
              }
            }
          }

          if (proj.isFuture && anchors.length < 4) {
            const snowA = rigAnchors.find((a) => a.id === 'genesis_snowline');
            if (snowA) {
              const pr = projectWorld(snowA.worldPos);
              if (pr) {
                anchors.push({
                  id: 'future_snow',
                  title: 'SHIFTED H₂O SNOW LINE',
                  subtitle: `~170 K · ${activeFc.thermo.waterSnowLineAu.toFixed(2)} AU`,
                  accentHex: '#fbbf24',
                  nx: pr.nx,
                  ny: pr.ny
                });
              }
            }
          }

          // Synchronous 1:1 Telephoto Magnified Inset Window (64-bit floating origin centered DEAD-ON target!)
          let inset: GenesisPlateInset | null = null;
          let insetHandle: (typeof animatedNodes)[number] | undefined;
          let insetTitle = '';
          let insetSubtitle = '';
          let insetAccent = '#38bdf8';
          let insetKeepGenesisRig = false;
          let insetDistMult = 3.8;

          if (proj.isFuture && synthPlanetHandles.length > 0) {
            insetHandle = synthPlanetHandles[0];
            const b = insetHandle.node.body;
            const meta = proj.metaByBodyId[b.bodyId];
            insetTitle = `MAGNIFIED // ${b.displaySuffix || 'GENESIS WORLD'}`;
            insetSubtitle = `${meta?.badge ?? 'SYNTHETIC'} · ~${b.mass ?? 0} M⊕ · ${Math.round(b.surfaceTemperature ?? 0)} K`;
            insetAccent = '#34d399';
            insetDistMult = 4.0;
          } else if (proj.isFuture && animatedNodes.some((an) => an.node.body.bodyId <= -2001)) {
            insetHandle = animatedNodes.find((an) => an.node.body.bodyId <= -2001);
            if (insetHandle) {
              insetTitle = `MAGNIFIED // ${insetHandle.node.body.displaySuffix || 'ROCHE MOONLET'}`;
              insetSubtitle = `Crida–Charnoz Outer Moonlet · R~${Math.round((insetHandle.node.body.radius ?? 0) / 1000)} km`;
              insetAccent = '#e879f9';
              insetDistMult = 3.8;
            }
          } else if (baseFc.rocheMoonCandidates.length > 0) {
            const topRc = baseFc.rocheMoonCandidates[0];
            insetHandle = animatedByBodyId.get(topRc.hostBodyId);
            if (insetHandle) {
              insetTitle = 'ROCHE-EDGE MOON SPAWNING';
              insetSubtitle = `${topRc.hostName} · ${topRc.rocheRatio?.toFixed(2)}× d_R (Crida–Charnoz)`;
              insetAccent = '#e879f9';
              insetKeepGenesisRig = true;
              insetDistMult = 6.0;
            }
          } else if (hostHandle) {
            insetHandle = hostHandle;
            const hostMeta = proj.isFuture ? proj.metaByBodyId[hostHandle.node.body.bodyId] : undefined;
            insetTitle = hostMeta ? `MAGNIFIED // ${hostMeta.badge}` : `MAGNIFIED // ${hostHandle.node.body.displaySuffix || 'HOST STAR'}`;
            insetSubtitle = `${hostHandle.node.body.subType ?? 'Star'} · ${(hostHandle.node.body.mass ?? 0).toFixed(2)} M☉ · ${Math.round(hostHandle.node.body.surfaceTemperature ?? 0).toLocaleString()} K`;
            insetAccent = proj.isFuture ? '#38bdf8' : '#fbbf24';
            insetDistMult = 4.6;
          }

          if (insetHandle) {
            const targetPos = new THREE.Vector3();
            insetHandle.pivot.getWorldPosition(targetPos);
            const targetProj = projectWorld(targetPos);
            const tVisR = Math.max(0.05, insetHandle.node.visualRadius);
            const insetDist = Math.max(tVisR * insetDistMult, 0.22);

            // Re-anchor 64-bit floating origin & native 640×380 inset aspect ratio directly onto targetPos!
            const inW = 640;
            const inH = 380;
            renderer.setSize(inW, inH, false);
            camRef.current.target.copy(targetPos);

            const toHost = hostPos.clone().sub(targetPos);
            if (toHost.lengthSq() < 1e-4) toHost.set(0.8, 0.25, 0.8);
            toHost.normalize();
            const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), toHost);
            if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
            side.normalize();
            const insetCamPos = targetPos
              .clone()
              .addScaledVector(toHost, insetDist * 0.62)
              .addScaledVector(side, insetDist * 0.68)
              .add(new THREE.Vector3(0, insetDist * 0.32, 0));

            genesisRig.group.visible = insetKeepGenesisRig;
            camera.fov = 34;
            camera.aspect = inW / inH;
            camera.near = Math.max(0.0005, insetDist * 0.01);
            camera.far = Math.max(100_000, insetDist * 500);
            camera.updateProjectionMatrix();
            camera.position.copy(insetCamPos);
            camera.lookAt(targetPos);
            camera.updateMatrixWorld(true);

            if (showAstroInteractionsRef.current && detectedInteractions.length > 0) {
              interactionRig.update(
                realClockSec,
                camera.position,
                getInteractionBodyWorldPos,
                getInteractionBodyVisualRadius,
                getInteractionOrbitalFrame
              );
            }
            renderSceneWithLensing();

            const insetCanvas = document.createElement('canvas');
            insetCanvas.width = inW;
            insetCanvas.height = inH;
            insetCanvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);

            const zoomVal = Math.max(1.5, heroDist / Math.max(0.05, insetDist));
            inset = {
              canvas: insetCanvas,
              title: insetTitle,
              subtitle: insetSubtitle,
              zoomLabel: zoomVal >= 100 ? `${Math.round(zoomVal)}× ZOOM` : `${zoomVal.toFixed(1)}× ZOOM`,
              accentHex: insetAccent,
              targetNx: targetProj?.nx ?? 0.5,
              targetNy: targetProj?.ny ?? 0.5
            };
          }

          plateCanvas = compositeGenesisForecastPlateCanvas(mainFrameCanvas, {
            systemName: systemDisplayName || systemName || 'UNKNOWN SYSTEM',
            commanderName,
            shipName,
            forecast: baseFc,
            projection: proj,
            anchors,
            inset,
            width: dims.width,
            height: dims.height
          });
        } finally {
          // Restore exact live renderer size, 64-bit floating origin, camera & HUD helpers on the same tick!
          renderer.setPixelRatio(savedPixelRatio);
          renderer.setSize(savedSize.x, savedSize.y, false);
          camRef.current.target.copy(savedCamTarget);
          camera.position.copy(savedCamPos);
          camera.quaternion.copy(savedCamQuat);
          camera.fov = savedCamFov;
          camera.aspect = savedCamAspect;
          camera.near = savedCamNear;
          camera.far = savedCamFar;
          camera.updateProjectionMatrix();
          camera.updateMatrixWorld(true);
          genesisRig.group.visible = savedGenesisVis;
          grid.visible = savedGridVis;
          selRing.visible = savedSelRingVis;
          targetLockRing.visible = savedTargetLockVis;
          originShipRing.visible = savedOriginShipVis;
          transitLine.visible = savedTransitLineVis;
          transitShip.visible = savedTransitShipVis;
          dssRouteLine.visible = savedDssRouteVis;
          for (const item of hiddenPlateObjs) {
            item.obj.visible = item.prev;
          }
          renderSceneWithLensing();
        }

        if (plateCanvas) {
          const epochLbl =
            proj.isFuture
              ? proj.epochDeltaMY >= 1000
                ? `+${(proj.epochDeltaMY / 1000).toFixed(2)} GY`
                : `+${Math.round(proj.epochDeltaMY)} MY`
              : 'PRESENT FORECAST';
          const snapSeq = ++plateBannerSeqRef.current;
          clearPlateBannerTimer();
          setPlateBanner({ phase: 'flash', label: `GENESIS FORECAST · ${epochLbl}` });
          void canvasToPngDataUrlAsync(plateCanvas)
            .then((pngDataUrl) =>
              api.exportSnapshotToPictures({
                systemName: systemDisplayName || systemName || 'UNKNOWN',
                bodyName: `GENESIS_${epochLbl.replace(/[^A-Za-z0-9]+/g, '_')}`,
                headline: `THEORETICAL GENESIS FORECAST · ${epochLbl}`,
                imagePngBase64: pngDataUrl
              })
            )
            .then((res) => {
              if (plateBannerSeqRef.current !== snapSeq) return;
              setPlateBanner({
                phase: 'saved',
                label: `GENESIS FORECAST · ${epochLbl}`,
                customSavedMessage: res?.fileName
                  ? `✓ FORECAST PLATE EXPORTED → Pictures\\CEPHEUS\\${res.fileName}`
                  : `✓ FORECAST PLATE EXPORTED → Pictures\\CEPHEUS`
              });
              scheduleClearPlateBanner(3200, snapSeq);
            })
            .catch(() => {
              if (plateBannerSeqRef.current !== snapSeq) return;
              scheduleClearPlateBanner(900, snapSeq);
            });
        }
      }
    };

    animId = requestAnimationFrame(animate);

    return () => {
      shipModelDisposed = true;
      bg4kSweepCancelled = true;
      window.clearTimeout(bg4kSweepTimer);
      setHeroEvictionHandler(null);
      lightingRigRef.current = null;
      solarCalApiRef.current = null;
      cancelAnimationFrame(animId);
      bhRenderTarget?.dispose();
      bloomPipeline.dispose();
      orreryNoise3DTex.dispose();
      dom.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('mousemove', onMove);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('click', onClick);
      window.removeEventListener('resize', onResize);
      // Dispose scene geometries & materials cleanly while keeping the single WebGLRenderer & cached procedural textures alive
      interactionRig.dispose();
      genesisRig?.dispose();
      scene.traverse(obj => {
        if (
          obj instanceof THREE.Mesh ||
          obj instanceof THREE.Line ||
          obj instanceof THREE.LineLoop ||
          obj instanceof THREE.LineSegments ||
          obj instanceof THREE.Points
        ) {
          obj.geometry?.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach(m => m.dispose());
          else mat?.dispose();
        }
      });
      asteroidGeo.dispose();
    };
  }, [bodies, stations, theme, scaleMode, showHabitableZone, showAsteroidBelts, dataSource, hasSplitTelemetry, loadout?.ship, graphicsPrefs.geometryDetail, graphicsPrefs.heroTextureRes]);

  return (
    <div className="relative w-full h-full bg-black">
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      <div ref={labelRef} className="absolute inset-0 pointer-events-none overflow-hidden" />

      {/* Subtle Optical Camera Shutter Flash & Telemetry Plate Acquisition Badge */}
      {plateBanner?.phase === 'flash' && (
        <div className="absolute inset-0 z-40 pointer-events-none bg-white/25 transition-opacity duration-200" />
      )}
      {plateBanner && (
        <div
          className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none hud-panel px-3.5 py-1.5 rounded border text-xs mono flex items-center gap-2"
          style={{
            borderColor: plateBanner.phase === 'saved' ? 'rgba(52,211,153,0.75)' : 'rgba(56,189,248,0.75)',
            background: 'rgba(4,6,11,0.9)'
          }}
        >
          <Camera className={`w-3.5 h-3.5 ${plateBanner.phase === 'saved' ? 'text-emerald-300' : 'text-sky-300 animate-pulse'}`} />
          <span className={plateBanner.phase === 'saved' ? 'text-emerald-300 font-bold' : 'text-sky-200 font-bold'}>
            {plateBanner.phase === 'saved'
              ? plateBanner.customSavedMessage
                ? plateBanner.customSavedMessage
                : plateBanner.postedToDiscord
                  ? `✓ PLATE ARCHIVED (THUMB) & FULL PNG POSTED TO DISCORD · ${plateBanner.label}`
                  : `✓ TELEMETRY PLATE ARCHIVED · ${plateBanner.label}`
              : `◎ ACQUIRING TELEMETRY PLATE · ${plateBanner.label}`}
          </span>
        </div>
      )}

      {/* Goldilocks Habitable / Terraformable Zone Key + Active Astrophysical Phenomena Panel (Stream/standalone only when right sidebar is not docked) */}
      {!dockHudToSidebar && (
      <div className="absolute top-3 left-4 pointer-events-none flex flex-col gap-2 max-w-[300px] z-20">
      {showHabitableZone && (
        <div className="pointer-events-auto rounded hud-panel px-3 py-2 text-[11px] mono">
          <button
            type="button"
            onClick={() => setLegendExpanded(v => !v)}
            className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
            title="Toggle Goldilocks Zone Key"
          >
            <span className="font-bold tracking-wider text-emerald-300 flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />
              GOLDILOCKS ZONE KEY
            </span>
            <span className="flex items-center gap-1.5 text-zinc-400">
              {activeGoldilocks && (
                <span className="text-[10px] text-zinc-300">
                  ★ {activeGoldilocks.starLabel} · {formatLum(activeGoldilocks.luminositySolar)}
                </span>
              )}
              {legendExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>

          {legendExpanded && (
            <div className="mt-2 pt-2 border-t border-white/10 space-y-1.5">
              <div className="flex items-start gap-2">
                <span
                  className="mt-0.5 inline-block w-3.5 h-3.5 rounded-sm shrink-0 border"
                  style={{ background: 'rgba(52,211,153,0.34)', borderColor: '#34d399' }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-emerald-300">EARTH-LIKE CORE</span>
                    <span className="text-[10px] text-zinc-300">
                      {activeGoldilocks ? formatAuRange(activeGoldilocks.coreInAu, activeGoldilocks.coreOutAu) : '0.95–1.37 √L'}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    0.95–1.37 √L · Conservative liquid-water zone
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <span
                  className="mt-0.5 inline-block w-3.5 h-3.5 rounded-sm shrink-0 border"
                  style={{ background: 'rgba(20,184,166,0.24)', borderColor: '#2dd4bf' }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-teal-300">TERRAFORMABLE ZONE</span>
                    <span className="text-[10px] text-zinc-300">
                      {activeGoldilocks ? formatAuRange(activeGoldilocks.optInAu, activeGoldilocks.optOutAu) : '0.72–1.67 √L'}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    0.72–1.67 √L · Stellar Forge ~260–320 K eq.
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1 border-t border-white/5">
                <span className="inline-block w-3.5 h-0.5 shrink-0 rounded bg-sky-400" />
                <span className="text-[10px] text-sky-300 font-bold">TERRAFORMABLE CANDIDATE ORBIT</span>
              </div>
              {hasAsteroidBelts && showAsteroidBelts && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center gap-0.5 w-3.5 shrink-0">
                    <span className="w-1 h-1 rounded-full bg-stone-300" />
                    <span className="w-1.5 h-1 rounded-full bg-stone-400" />
                  </span>
                  <span className="text-[10px] text-stone-300 font-bold">ORBITING ASTEROID BELT</span>
                </div>
              )}
              {hasTidalLockedBodies && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-3.5 shrink-0">
                    <span className="w-2.5 h-2.5 rounded-full border border-amber-400/90 relative">
                      <span className="absolute right-[-3px] top-1/2 -translate-y-1/2 w-1.5 h-0.5 bg-amber-300" />
                    </span>
                  </span>
                  <span className="text-[10px] text-amber-300 font-bold">TIDALLY LOCKED TERMINATOR &amp; AXIS</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showAstroInteractions && astroInteractions.length > 0 && (
        <div
          className="pointer-events-auto rounded hud-panel px-3 py-2 text-[10.5px] mono border"
          style={{ borderColor: 'rgba(251,191,36,0.42)', background: 'rgba(6,8,14,0.88)' }}
        >
          <button
            type="button"
            onClick={() => setAstroHudExpanded(v => !v)}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
            title="Active first-principles astrophysical phenomena detected in this system"
          >
            <span className="font-bold tracking-wider text-amber-300 flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              ASTROPHYSICAL PHENOMENA ({astroInteractions.length})
            </span>
            {astroHudExpanded ? <ChevronUp className="w-3.5 h-3.5 text-zinc-400" /> : <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />}
          </button>
          {astroHudExpanded && (
            <div className="mt-2 pt-1.5 border-t border-white/10 space-y-1.5">
              {astroInteractions.map((ph: AstrophysicalInteraction) => (
                <div
                  key={ph.id}
                  className="rounded px-2 py-1.5 bg-white/[0.03] border border-white/10 hover:border-amber-400/50 transition"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const targetId = getPhenomenonZoomTargetId(ph);
                        const wasAlready1to1 = scaleModeRef.current === 'true_1to1';
                        setScaleMode('true_1to1');
                        clearHighValueCooldown();
                        const hStarId = hostStarByBodyId.get(targetId) ?? null;
                        if (hStarId !== null) {
                          focusedStarIdRef.current = hStarId;
                          setFocusedStarIdUi(hStarId);
                        }
                        selectedRef.current = targetId;
                        prevSelectedBodyIdRef.current = targetId;
                        cameraModeRef.current = 'focus_body';
                        manualZoomRef.current = false;
                        setCameraModeUi('focus_body');
                        snapSpotCheckCamRef.current = true;
                        onSelectBody(targetId);
                        if (!wasAlready1to1) {
                          // Re-arm snap zoom right after the 1:1 scene rebuild commits
                          window.setTimeout(() => {
                            cameraModeRef.current = 'focus_body';
                            manualZoomRef.current = false;
                            snapSpotCheckCamRef.current = true;
                          }, 80);
                        }
                      }}
                      className="text-left font-bold truncate cursor-pointer hover:underline"
                      style={{ color: ph.accentHex }}
                      title={`Jump & zoom to 1:1 view of ${ph.title}`}
                    >
                      {ph.badge}
                    </button>
                    {!streamMode && (() => {
                      const spotGroups = groupPhenomenaBySpot(astroInteractions);
                      const spot = spotGroups.find(g => g.items.some(x => x.id === ph.id));
                      // Co-located phenomena at the same spot share ONE unified plate button on the lead item!
                      if (spot && spot.lead.id !== ph.id) {
                        return (
                          <span
                            className="px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 border border-white/10 text-[8.5px] font-semibold shrink-0"
                            title={`Combined onto ${spot.lead.badge}'s unified plate`}
                          >
                            COMBINED
                          </span>
                        );
                      }
                      const leadPh = spot?.lead ?? ph;
                      const groupCount = spot?.items.length ?? 1;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            const spec = resolvePhenomenonCaptureSpec(
                              spot ?? { lead: leadPh, items: [leadPh], bodyIds: [leadPh.primaryId, leadPh.secondaryId], autoSnap: leadPh.autoSnap }
                            );
                            startPlateCapture(
                              spec.leadId,
                              false,
                              undefined,
                              spec.reasonHint,
                              undefined,
                              undefined,
                              spec.frameMode,
                              'true_1to1',
                              spec.sharedBary
                            );
                          }}
                          className="px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 text-sky-200 border border-sky-400/40 text-[9px] font-bold cursor-pointer shrink-0"
                          title={
                            groupCount > 1
                              ? `Capture unified 1:1 Plate combining all ${groupCount} co-located phenomena`
                              : 'Capture bespoke 1:1 Astrophysical Phenomenon Telemetry Plate'
                          }
                        >
                          {groupCount > 1 ? `PLATE (${groupCount})` : 'PLATE'}
                        </button>
                      );
                    })()}
                  </div>
                  <div className="text-[9.5px] text-zinc-300 mt-0.5 leading-snug">{ph.title}</div>
                  <div className="text-[9px] text-zinc-400 mt-0.5 flex items-center justify-between gap-2">
                    <span>{ph.extraMetricLabel}</span>
                    <span className="text-white font-bold">{ph.extraMetricValue}</span>
                  </div>
                </div>
              ))}
              <div className="text-[8.5px] text-zinc-500 pt-0.5">
                SYNTHETIC ASTROPHYSICS · EGGLETON (1983) · TOGGLE IN DISPLAY ▾
              </div>
            </div>
          )}
        </div>
      )}
      </div>
      )}

      {/* Future Epoch Synthetic Projection Read-Only Banner (unmistakable separation from observed reality) */}
      {futureEpochMY > 0 && (
        <div
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto rounded hud-panel px-3.5 py-1.5 text-[11px] mono flex items-center gap-2.5 border shadow-2xl"
          style={{
            borderColor: 'rgba(56,189,248,0.75)',
            background: 'rgba(6,18,32,0.92)',
            boxShadow: '0 0 22px rgba(56,189,248,0.28)'
          }}
        >
          <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
          <span className="font-bold tracking-wider text-sky-200 whitespace-nowrap">
            ✦ FUTURE EPOCH SIMULATION · +{futureEpochMY >= 1000 ? `${(futureEpochMY / 1000).toFixed(2)} GY` : `${Math.round(futureEpochMY)} MY`} · SYNTHETIC PROJECTION
          </span>
          {onResetFutureEpoch && (
            <button
              type="button"
              onClick={onResetFutureEpoch}
              className="px-2 py-0.5 rounded bg-sky-500/25 hover:bg-sky-500/45 text-white border border-sky-400/60 text-[10px] font-bold cursor-pointer whitespace-nowrap"
            >
              RETURN TO NOW
            </button>
          )}
        </div>
      )}

      {/* In-System Locked Target / Surface Telemetry Pill / Post-DSS Galaxy Return Countdown */}
      {(surfaceBody || lockedTargetBody || galaxyReturnSeconds !== null) && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-auto flex flex-col items-center gap-1.5">
          {surfaceBody && liveStatus?.surfaceEngaged && (
            <button
              type="button"
              onClick={() => {
                cameraModeRef.current = 'surface_focus';
                manualZoomRef.current = false;
                manualSurfaceOrbitRef.current = false;
                setCameraModeUi('surface_focus');
                onSelectBody(surfaceBody.bodyId);
              }}
              className="rounded hud-panel px-3 py-1.5 text-[11px] mono flex items-center gap-2 cursor-pointer hover:brightness-125 transition border"
              style={{
                borderColor: liveStatus.onFoot
                  ? 'rgba(192,132,252,0.75)'
                  : liveStatus.inSrv
                    ? 'rgba(251,191,36,0.75)'
                    : liveStatus.glideMode
                      ? 'rgba(56,189,248,0.75)'
                      : 'rgba(52,211,153,0.75)',
                boxShadow: '0 0 18px rgba(52,211,153,0.2)'
              }}
              title="Surface / Orbital Glide focus locked — click to re-center"
            >
              <span
                className={`w-2 h-2 rounded-full animate-pulse ${
                  liveStatus.onFoot
                    ? 'bg-purple-400'
                    : liveStatus.inSrv
                      ? 'bg-amber-400'
                      : liveStatus.glideMode
                        ? 'bg-sky-400'
                        : 'bg-emerald-400'
                }`}
              />
              <span
                className={`font-bold tracking-wider ${
                  liveStatus.onFoot
                    ? 'text-purple-300'
                    : liveStatus.inSrv
                      ? 'text-amber-300'
                      : liveStatus.glideMode
                        ? 'text-sky-300'
                        : 'text-emerald-300'
                }`}
              >
                {liveStatus.onFoot
                  ? 'ON FOOT EVA'
                  : liveStatus.inSrv
                    ? 'SRV RECON'
                    : liveStatus.glideMode
                      ? 'ORBITAL GLIDE'
                      : 'SURFACE LANDED'}
              </span>
              <span className="text-zinc-500">·</span>
              <span className="text-white font-bold">{surfaceBody.displaySuffix || surfaceBody.displayName}</span>
              {liveStatus.latitude !== null && liveStatus.latitude !== undefined && liveStatus.longitude !== null && liveStatus.longitude !== undefined && (
                <span className="text-zinc-300">
                  {liveStatus.latitude.toFixed(2)}° / {liveStatus.longitude.toFixed(2)}°
                </span>
              )}
              {liveStatus.altitude !== null && liveStatus.altitude !== undefined && liveStatus.altitude > 5 && (
                <span className="text-sky-300">
                  ALT {liveStatus.altitude >= 1000 ? `${(liveStatus.altitude / 1000).toFixed(1)} km` : `${Math.round(liveStatus.altitude)} m`}
                </span>
              )}
            </button>
          )}
          {surfaceBody && liveStatus?.surfaceEngaged && calTargetBody && (
            <div className="pointer-events-auto flex items-center gap-1 px-2 py-0.5 rounded bg-black/85 border border-white/15 backdrop-blur text-[9.5px] font-mono">
              <span className="text-zinc-400 font-bold tracking-wider mr-0.5">SYNC SUN</span>
              {(['dawn', 'noon', 'dusk', 'night'] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleSolarPreset(p)}
                  className="px-1.5 py-0.5 rounded border uppercase font-bold cursor-pointer hover:brightness-125 transition"
                  style={{
                    borderColor: activeCalEntry?.preset === p ? '#34d399' : 'rgba(255,255,255,0.12)',
                    background: activeCalEntry?.preset === p ? 'rgba(52,211,153,0.22)' : 'rgba(255,255,255,0.04)',
                    color: p === 'noon' ? '#fde68a' : p === 'night' ? '#93c5fd' : '#e4e4e7'
                  }}
                >
                  {p}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleSolarNudge(-5)}
                className="px-1 py-0.5 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-300 cursor-pointer"
                title="Nudge solar phase -5°"
              >
                -5°
              </button>
              <button
                type="button"
                onClick={() => handleSolarNudge(5)}
                className="px-1 py-0.5 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-300 cursor-pointer"
                title="Nudge solar phase +5°"
              >
                +5°
              </button>
              {activeCalEntry && (
                <button
                  type="button"
                  onClick={handleSolarReset}
                  className="px-1 py-0.5 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer font-bold"
                  title="Reset to raw UGT 3300 predicted rotation"
                >
                  RST
                </button>
              )}
            </div>
          )}
          {lockedTargetBody && (
            <button
              type="button"
              onClick={hasActiveTransitRoute ? handleFitRoute : () => handleManualSelectBody(lockedTargetBody.bodyId)}
              className="rounded hud-panel px-3 py-1.5 text-[11px] mono flex items-center gap-2 cursor-pointer hover:brightness-125 transition border"
              style={{
                borderColor: arrivedAtLockedTarget ? 'rgba(52,211,153,0.65)' : 'rgba(34,211,238,0.65)',
                boxShadow: arrivedAtLockedTarget ? '0 0 18px rgba(52,211,153,0.22)' : '0 0 18px rgba(34,211,238,0.22)'
              }}
              title={hasActiveTransitRoute ? 'Click to frame full supercruise transit route' : 'Click to focus locked target body'}
            >
              <span className={`w-2 h-2 rounded-full ${arrivedAtLockedTarget ? 'bg-emerald-400' : 'bg-cyan-400 animate-pulse'}`} />
              <span className={`font-bold tracking-wider ${arrivedAtLockedTarget ? 'text-emerald-300' : 'text-cyan-300'}`}>
                {saaActive ? 'DSS PROBE SCAN' : arrivedAtLockedTarget ? 'IN ORBIT' : liveStatus?.supercruise ? 'SUPERCRUISE TRANSIT' : 'TARGET LOCKED'}
              </span>
              <span className="text-zinc-500">·</span>
              {!arrivedAtLockedTarget && shipOriginBody && shipOriginBody.bodyId !== lockedTargetBody.bodyId && (
                <>
                  <span className="text-zinc-400">{shipOriginBody.displaySuffix || shipOriginBody.displayName}</span>
                  <span className="text-emerald-400 font-bold">→</span>
                </>
              )}
              <span className="text-white font-bold">{lockedTargetBody.displaySuffix || lockedTargetBody.displayName}</span>
              {(transitEstDistLs ?? lockedTargetBody.distanceFromArrivalLS) !== null && (transitEstDistLs ?? lockedTargetBody.distanceFromArrivalLS) !== undefined && (
                <span className="text-zinc-400">
                  ({Math.round((transitEstDistLs ?? lockedTargetBody.distanceFromArrivalLS)!).toLocaleString()} ls)
                </span>
              )}
              {lockedTargetBody.terraformState && !lockedTargetBody.isMappedByCmdr && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/45">
                  DSS TARGET
                </span>
              )}
            </button>
          )}
          {galaxyReturnSeconds !== null && (
            <div
              className="rounded hud-panel px-3 py-1 text-[11px] mono flex items-center gap-2 border"
              style={{ borderColor: 'rgba(52,211,153,0.55)', background: 'rgba(6,24,18,0.9)' }}
            >
              <span className="text-emerald-300 font-bold">
                ✓ ALL TARGETS COMPLETE · GALAXY MAP IN {galaxyReturnSeconds}s
              </span>
              {onCancelGalaxyReturn && (
                <button
                  type="button"
                  onClick={onCancelGalaxyReturn}
                  className="px-1.5 py-0.5 rounded border text-[10px] font-bold text-white hover:bg-white/15 cursor-pointer"
                  style={{ borderColor: 'rgba(255,255,255,0.35)' }}
                >
                  STAY
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Survey Progress + Valuable DSS Targets Checklist (Stream/standalone only when docked to right sidebar) */}
      {!dockHudToSidebar && (
      <div className="absolute top-3 right-4 pointer-events-auto rounded hud-panel px-3 py-2 text-[11px] mono w-[290px] max-w-[calc(100%-2rem)]">
        <button
          type="button"
          onClick={() => setSurveyExpanded(v => !v)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
          title="Toggle Scan Progress & Priority DSS Checklist"
        >
          <span className="flex items-center gap-1.5 font-bold tracking-wider">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                fssActive ? 'bg-cyan-400 animate-pulse' : allBodiesFound ? 'bg-emerald-400' : 'bg-red-500 animate-pulse'
              }`}
            />
            <span className={allBodiesFound ? 'text-emerald-300' : 'text-white'}>
              SCAN {allBodiesFound ? '100%' : `${scanPct}%`}
            </span>
            <span className="text-[10px] text-zinc-400 font-normal">
              ({scannedBodyCount}/{bodyCount || scannedBodyCount})
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            {fssActive && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-400/50 animate-pulse">
                FSS LIVE
              </span>
            )}
            {saaActive && !fssActive && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50 animate-pulse">
                DSS PROBE
              </span>
            )}
            {!fssActive && !saaActive && unmappedDssCount > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/45">
                {unmappedDssCount} DSS
              </span>
            )}
            {surveyExpanded ? <ChevronUp className="w-3.5 h-3.5 text-zinc-400" /> : <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />}
          </span>
        </button>

        {/* Compact scan progress bar */}
        <div className="mt-1.5 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${allBodiesFound ? 100 : Math.max(0, Math.min(100, scanPct))}%`,
              background: allBodiesFound ? '#34d399' : fssActive ? '#22d3ee' : 'var(--t-accent)'
            }}
          />
        </div>

        {surveyExpanded && (
          <div className="mt-2 pt-2 border-t border-white/10 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] gap-1">
              <span className="font-bold tracking-wider text-zinc-300">
                DSS ROUTE ({dssPlan.recommended.length}/{totalDssCount})
              </span>
              <span
                className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                  dssPlan.hasSco
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                    : 'bg-white/5 text-zinc-300 border-white/15'
                }`}
                title={`Detected FSD: ${dssPlan.fsdName}`}
              >
                {dssPlan.hasSco ? '⚡ SCO FSD' : 'STD SC · NO SCO'}
              </span>
            </div>

            {dssPlan.recommended.length > 0 && (
              <div className="text-[10px] text-amber-200/90 bg-amber-500/10 border border-amber-400/30 rounded px-2 py-1 flex items-center justify-between gap-2">
                <span>
                  {dssPlan.recommended.length} stop{dssPlan.recommended.length === 1 ? '' : 's'} · {Math.round(dssPlan.totalDistLs).toLocaleString()} ls · ~{formatTravelTime(dssPlan.totalTravelSec)}
                </span>
                <span className="font-bold text-amber-300 shrink-0">{formatCredits(dssPlan.totalPayout)}</span>
              </div>
            )}

            {totalDssCount === 0 && (
              <div className="text-[10px] text-zinc-400 py-1">
                {allBodiesFound
                  ? 'No terraformable or high-value DSS targets in this system.'
                  : 'Scanning system — optimal DSS route will compute live.'}
              </div>
            )}

            <div className="space-y-1 max-h-52 overflow-y-auto t-scroll pr-0.5">
              {/* Optimal Recommended DSS Stops (#1 -> #2 -> #3...) */}
                {dssPlan.recommended.map(stop => {
                  const b = stop.body;
                  const isSel = b.bodyId === selectedBodyId;
                  const isLockedDest = lockedTargetBody?.bodyId === b.bodyId;
                  const trueRings = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
                  const unmappedRings = trueRings.filter(r => !r.isMapped);
                  const totalRingHs = trueRings.reduce((sum, r) => sum + (r.hotspots ?? []).reduce((s2, h) => s2 + h.count, 0), 0);
                  const ringLetters = unmappedRings
                    .map(r => {
                      const m = r.name.match(/([A-Z])\s+Ring$/i);
                      return m ? m[1].toUpperCase() : 'R';
                    })
                    .join('/');
                  return (
                    <button
                      key={b.bodyId}
                      type="button"
                      onClick={() => handleManualSelectBody(b.bodyId)}
                      className="w-full text-left px-2 py-1.5 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
                      style={{
                        borderColor: isLockedDest
                          ? '#22d3ee'
                          : isSel
                            ? 'var(--t-accent)'
                            : 'rgba(251,191,36,0.45)',
                        background: isLockedDest
                          ? 'rgba(34,211,238,0.14)'
                          : isSel
                            ? 'var(--t-accent-soft)'
                            : 'rgba(56,189,248,0.08)'
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1 py-0.2 rounded-full bg-amber-400 text-black text-[9px] font-extrabold shrink-0">
                            #{stop.order}
                          </span>
                          <span className="font-bold text-white truncate">{b.displaySuffix || b.displayName}</span>
                          {isLockedDest && (
                            <span className="text-[9px] px-1 py-0.2 rounded bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 font-bold shrink-0">
                              ▸ LOCK
                            </span>
                          )}
                          <span className="text-[9px] px-1 py-0.2 rounded bg-white/10 text-sky-300 font-bold shrink-0">
                            {shortTargetTag(b)}
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          +{Math.round(stop.legDistLs).toLocaleString()} ls · ~{formatTravelTime(stop.legTravelSec)} ·{' '}
                          <span className="text-zinc-200">{formatCredits(stop.payout)}</span>
                        </div>
                        {unmappedRings.length > 0 && (
                          <div className="text-[9px] text-cyan-300 font-bold mt-0.5 truncate">
                            ◎ PRIORITY RING PROBE ({ringLetters} RING) · BLUEPRINT QUEUED
                          </div>
                        )}
                        {trueRings.length > 0 && unmappedRings.length === 0 && (
                          <div className="text-[9px] text-emerald-300 font-bold mt-0.5 truncate">
                            ✓ RINGS SCANNED{totalRingHs > 0 ? ` · ${totalRingHs} HOTSPOTS` : ''}
                          </div>
                        )}
                      </div>
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                        style={{ background: 'var(--t-accent)', color: '#fff' }}
                      >
                        MAP
                      </span>
                    </button>
                  );
                })}

                {/* Notable Ringed Worlds still waiting for a Ring DSS Probe (e.g. Ringed Landable or already surface-mapped planet!) */}
                {(() => {
                  const recIds = new Set(dssPlan.recommended.map(s => s.body.bodyId));
                  const pendingRingTargets = bodies.filter(b => {
                    if (b.category !== 'Planet' || recIds.has(b.bodyId)) return false;
                    const tr = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
                    if (tr.length === 0 || tr.every(r => !!r.isMapped)) return false;
                    return classifyNotableBody(b, bodies).isNotable;
                  });
                  if (pendingRingTargets.length === 0) return null;
                  return (
                    <div className="pt-1 space-y-1">
                      <div className="text-[9px] font-bold tracking-wider text-cyan-300 uppercase px-0.5">
                        ◎ RING SURVEY PRIORITY ({pendingRingTargets.length})
                      </div>
                      {pendingRingTargets.map(b => {
                        const isSel = b.bodyId === selectedBodyId;
                        const unmappedRings = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name) && !r.isMapped);
                        const ringLetters = unmappedRings
                          .map(r => {
                            const m = r.name.match(/([A-Z])\s+Ring$/i);
                            return m ? m[1].toUpperCase() : 'R';
                          })
                          .join('/');
                        return (
                          <button
                            key={`ring-${b.bodyId}`}
                            type="button"
                            onClick={() => handleManualSelectBody(b.bodyId)}
                            className="w-full text-left px-2 py-1 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
                            style={{
                              borderColor: isSel ? '#22d3ee' : 'rgba(34,211,238,0.4)',
                              background: 'rgba(34,211,238,0.08)'
                            }}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-white truncate">{b.displaySuffix || b.displayName}</span>
                                <span className="text-[9px] px-1 rounded bg-cyan-500/20 text-cyan-200 font-bold shrink-0">
                                  {ringLetters} RING
                                </span>
                              </div>
                              <div className="text-[9px] text-cyan-200/85 truncate">
                                Probe ring{unmappedRings.length > 1 ? 's' : ''} for hotspots &amp; Option B plate
                              </div>
                            </div>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 shrink-0">
                              RING
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Demoted Long-Haul Low-Yield Targets (e.g. 300k ls without SCO) */}
                {dssPlan.skippedLongHaul.length > 0 && (
                  <div className="pt-1 space-y-1">
                    <div className="text-[9px] font-bold tracking-wider text-amber-400/90 uppercase px-0.5">
                      ⚠ LONG HAUL · LOW YIELD (SKIPPED)
                    </div>
                    {dssPlan.skippedLongHaul.map(sk => {
                      const b = sk.body;
                      const isSel = b.bodyId === selectedBodyId;
                      return (
                        <button
                          key={b.bodyId}
                          type="button"
                          onClick={() => handleManualSelectBody(b.bodyId)}
                          className="w-full text-left px-2 py-1 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10 opacity-75 hover:opacity-100"
                          style={{
                            borderColor: isSel ? 'var(--t-accent)' : 'rgba(245,158,11,0.35)',
                            background: 'rgba(245,158,11,0.06)'
                          }}
                          title={`Sub-system ${sk.hostStarLabel} combined yield: ${formatCredits(sk.clusterCreditsPerMin)}/min (${formatCredits(sk.clusterPayout)} total)`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-zinc-200 truncate">{b.displaySuffix || b.displayName}</span>
                              <span className="text-[9px] px-1 rounded bg-white/10 text-amber-300 font-bold shrink-0">
                                {shortTargetTag(b)}
                              </span>
                            </div>
                            <div className="text-[9px] text-amber-200/80">
                              {Math.round(sk.distFromOriginLs).toLocaleString()} ls · ~{formatTravelTime(sk.travelSec)} · {formatCredits(sk.clusterCreditsPerMin)}/m
                            </div>
                          </div>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 shrink-0">
                            SKIP
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Already DSS Mapped Targets */}
                {dssPlan.mapped.map(b => {
                  const isSel = b.bodyId === selectedBodyId;
                  return (
                    <button
                      key={b.bodyId}
                      type="button"
                      onClick={() => handleManualSelectBody(b.bodyId)}
                      className="w-full text-left px-2 py-1 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
                      style={{
                        borderColor: isSel ? 'var(--t-accent)' : 'rgba(52,211,153,0.3)',
                        background: 'rgba(52,211,153,0.06)'
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-white truncate">{b.displaySuffix || b.displayName}</span>
                          <span className="text-[9px] px-1 rounded bg-white/10 text-sky-300 font-bold shrink-0">
                            {shortTargetTag(b)}
                          </span>
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {b.distanceFromArrivalLS !== null && b.distanceFromArrivalLS !== undefined
                            ? `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls · `
                            : ''}
                          <span className="text-zinc-200">{formatCredits(b.estimatedCurrentValue)}</span>
                        </div>
                      </div>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 bg-emerald-500/20 text-emerald-300">
                        DSS ✓
                      </span>
                    </button>
                  );
                })}
            </div>

            {/* Live 3D Solar Eclipse & Moon Shadow Transit Predictor (next 48h on 0.00046 ls Cobra ephemeris!) */}
            {upcomingEclipses.length > 0 && (
              <div className="pt-2 mt-1 border-t border-white/10 space-y-1">
                <button
                  type="button"
                  onClick={() => setEclipsesExpanded(v => !v)}
                  className="w-full flex items-center justify-between text-[10px] cursor-pointer hover:brightness-125"
                >
                  <span className="font-bold tracking-wider text-violet-300">
                    🌘 ECLIPSES · 48H ({upcomingEclipses.length})
                  </span>
                  <span className="text-zinc-400 flex items-center gap-1">
                    {upcomingEclipses.some(e => e.isActiveNow) && (
                      <span className="px-1 py-0.2 rounded bg-rose-500/25 text-rose-300 border border-rose-400/50 text-[8.5px] font-bold animate-pulse">
                        NOW
                      </span>
                    )}
                    {eclipsesExpanded ? '▴' : '▾'}
                  </span>
                </button>
                {eclipsesExpanded && (
                  <div className="space-y-1 max-h-32 overflow-y-auto t-scroll pr-0.5">
                    {upcomingEclipses.map(ec => {
                      const deltaSec = Math.max(0, ec.startEpochSec - Date.now() / 1000);
                      const hrs = Math.floor(deltaSec / 3600);
                      const mins = Math.round((deltaSec % 3600) / 60);
                      const etaStr = ec.isActiveNow
                        ? 'LIVE NOW'
                        : hrs > 0
                          ? `T+${hrs}h ${mins}m`
                          : `T+${Math.max(1, mins)}m`;
                      const peakUtc = new Date(ec.peakEpochSec * 1000);
                      const peakStr = `${String(peakUtc.getUTCHours()).padStart(2, '0')}:${String(peakUtc.getUTCMinutes()).padStart(2, '0')}Z`;
                      const tagLabel =
                        ec.kind === 'TOTAL_MOON_ECLIPSE'
                          ? 'TOTAL'
                          : ec.kind === 'PARTIAL_MOON_ECLIPSE'
                            ? `${ec.totalityPct}%`
                            : 'TRANSIT';
                      return (
                        <div
                          key={ec.id}
                          className="px-2 py-1 rounded border flex items-center justify-between gap-2 text-[9.5px]"
                          style={{
                            borderColor: ec.isActiveNow ? 'rgba(251,113,133,0.55)' : 'rgba(167,139,250,0.32)',
                            background: ec.isActiveNow ? 'rgba(251,113,133,0.10)' : 'rgba(139,92,246,0.08)'
                          }}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <span
                                className="px-1 rounded text-[8.5px] font-extrabold shrink-0"
                                style={{
                                  background: ec.kind === 'TOTAL_MOON_ECLIPSE' ? 'rgba(244,63,94,0.28)' : 'rgba(139,92,246,0.28)',
                                  color: ec.kind === 'TOTAL_MOON_ECLIPSE' ? '#fda4af' : '#ddd6fe'
                                }}
                              >
                                {tagLabel}
                              </span>
                              <span className="font-bold text-white truncate" title={ec.summary}>
                                {ec.occluderName} → {ec.targetName}
                              </span>
                              {ec.targetLandable && ec.kind !== 'MOON_SHADOW_TRANSIT' && (
                                <span className="text-[8px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-bold shrink-0">
                                  LAND
                                </span>
                              )}
                            </div>
                            <div className="text-[9px] text-zinc-400">
                              <span className={ec.isActiveNow ? 'text-rose-300 font-bold' : 'text-violet-200 font-semibold'}>
                                {etaStr}
                              </span>
                              {' · '}peak {peakStr} · ~{ec.durationMin}m
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePreviewEclipse(ec)}
                            className="px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 cursor-pointer border border-violet-400/50 bg-violet-500/20 text-violet-200 hover:bg-violet-500/35"
                            title="Warp 3D Orrery time straight to maximum eclipse (click LIVE 1× to return)"
                          >
                            VIEW
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Stations, Fleet Carriers & Planetary Ports in System */}
            {stations.length > 0 && (
              <div className="pt-2 mt-1 border-t border-white/10 space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold tracking-wider text-amber-300">
                    ◈ STATIONS &amp; CARRIERS ({stations.length})
                  </span>
                  {stations.some(s => s.hasCartographics) && (
                    <span className="text-emerald-300 font-bold">CARTO ✓</span>
                  )}
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto t-scroll pr-0.5">
                  {stations.map(st => {
                    const icon = st.category === 'Carrier' ? '❖' : st.category === 'Planetary' ? '▲' : '◈';
                    const accent = st.category === 'Carrier' ? 'text-cyan-300' : st.category === 'Planetary' ? 'text-emerald-300' : 'text-amber-300';
                    return (
                      <button
                        key={`${st.name}-${st.id}`}
                        type="button"
                        onClick={() => { if (st.bodyId !== null && st.bodyId !== undefined) handleManualSelectBody(st.bodyId); }}
                        className="w-full text-left px-2 py-1 rounded border bg-white/[0.03] hover:bg-white/10 transition cursor-pointer flex items-center justify-between gap-2"
                        style={{ borderColor: 'rgba(255,255,255,0.12)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">
                            <span className={`${accent} mr-1`}>{icon}</span>
                            {st.name}
                          </div>
                          <div className="text-[9px] text-zinc-400 truncate">
                            {st.isSimulated ? '[SIM] ' : ''}{st.stationType}
                            {st.hasCartographics ? ' · Cartographics' : ''}
                          </div>
                        </div>
                        {st.hasCartographics && (
                          <span className="px-1 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300 shrink-0">
                            SELL
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Scientific Keplerian Controls Overlay (Stream Mode shows clean minimal live UTC pill only) */}
      <div className="absolute bottom-3 left-4 right-4 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {streamMode ? (
          <div className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded hud-panel text-xs mono">
            <span ref={simDaysRef} className="text-emerald-300 font-bold">● LIVE UTC</span>
            <span className="text-zinc-500">·</span>
            <span className="text-zinc-300">{scaleMode === 'true_1to1' ? 'TRUE 1:1' : scaleMode === 'true_au' ? 'TRUE AU' : 'LOG-KEPLER'}</span>
          </div>
        ) : (
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 px-3 py-1.5 rounded hud-panel text-xs mono">
            <button
              onClick={() => { manualZoomRef.current = false; setScaleMode('log'); }}
              className="px-2 py-0.5 rounded font-bold cursor-pointer"
              style={{ background: scaleMode === 'log' ? 'var(--t-accent)' : 'rgba(255,255,255,0.08)', color: '#fff' }}
              title="Logarithmic Keplerian scale (all orbits clearly visible)"
            >
              LOG
            </button>
            <button
              onClick={() => { manualZoomRef.current = false; setScaleMode('true_au'); }}
              className="px-2 py-0.5 rounded font-bold cursor-pointer"
              style={{ background: scaleMode === 'true_au' ? 'var(--t-accent)' : 'rgba(255,255,255,0.08)', color: '#fff' }}
              title="True astronomical AU distance scale"
            >
              TRUE AU
            </button>
            <button
              onClick={() => { manualZoomRef.current = false; setScaleMode('true_1to1'); }}
              className="px-2 py-0.5 rounded font-bold cursor-pointer"
              style={{ background: scaleMode === 'true_1to1' ? '#0ea5e9' : 'rgba(255,255,255,0.08)', color: '#fff' }}
              title="True 1:1 physical scale — exact real-world ratios between orbits, star/planet radii & rings (click any body to dive in!)"
            >
              1:1
            </button>
            <span className="text-zinc-600">|</span>
            <button
              onClick={handleFitSystem}
              className="px-2 py-0.5 rounded font-bold cursor-pointer border"
              style={{
                borderColor: cameraModeUi === 'fit_system' ? '#ffffff' : 'var(--t-border-subtle)',
                background: cameraModeUi === 'fit_system' ? 'rgba(255,255,255,0.16)' : 'transparent',
                color: cameraModeUi === 'fit_system' ? '#ffffff' : 'var(--t-muted)'
              }}
              title="Center & auto-zoom camera to fit the entire star system"
            >
              {isMultiStar ? 'FIT ALL' : 'FIT'}
            </button>
            {isMultiStar && (() => {
              const activeStarObj = starsInSystem.find(s => s.bodyId === (focusedStarIdUi ?? (selectedBodyId !== null ? hostStarByBodyId.get(selectedBodyId) : null))) ?? starsInSystem[0];
              const starTag = activeStarObj?.displaySuffix || 'A';
              return (
                <button
                  onClick={() => handleFitStar(activeStarObj?.bodyId)}
                  className="px-2 py-0.5 rounded font-bold cursor-pointer border"
                  style={{
                    borderColor: cameraModeUi === 'fit_star' ? '#fbbf24' : 'var(--t-border-subtle)',
                    background: cameraModeUi === 'fit_star' ? 'rgba(251,191,36,0.18)' : 'transparent',
                    color: cameraModeUi === 'fit_star' ? '#fde68a' : 'var(--t-muted)'
                  }}
                  title="Frame only the active star's local sub-system & Goldilocks Zone"
                >
                  STAR {starTag}
                </button>
              );
            })()}
            {hasActiveTransitRoute && (
              <button
                onClick={handleFitRoute}
                className="px-2 py-0.5 rounded font-bold cursor-pointer border"
                style={{
                  borderColor: cameraModeUi === 'fit_route' ? '#22d3ee' : 'var(--t-border-subtle)',
                  background: cameraModeUi === 'fit_route' ? 'rgba(34,211,238,0.18)' : 'transparent',
                  color: cameraModeUi === 'fit_route' ? '#22d3ee' : 'var(--t-muted)'
                }}
                title="Frame full supercruise transit route (origin → locked destination)"
              >
                ROUTE
              </button>
            )}

            {/* Direct 1-Click GENESIS Forecast Overlay Pill (Theoretical Astrophysics) */}
            <button
              type="button"
              onClick={() => setShowGenesisForecast(v => !v)}
              className="px-2 py-0.5 rounded font-bold cursor-pointer border flex items-center gap-1 transition"
              style={{
                borderColor: showGenesisForecast ? '#34d399' : 'var(--t-border-subtle)',
                background: showGenesisForecast ? 'rgba(16,185,129,0.18)' : 'rgba(255,255,255,0.04)',
                color: showGenesisForecast ? '#6ee7b7' : '#a1a1aa'
              }}
              title="Toggle Theoretical Planetary Genesis & Formation Forecast Overlay (Snow lines, Hill stability nurseries, Binary cavities, Roche-edge moonlets)"
            >
              <span>✦ GENESIS</span>
              {genesisBadgeCount > 0 && (
                <span className="px-1 rounded text-[9px] bg-emerald-500/25 text-emerald-200 border border-emerald-400/40">
                  {genesisBadgeCount}
                </span>
              )}
            </button>

            {/* Compact DISPLAY Popover (tucks secondary visual overlays & Solar Sync cleanly off the main bar) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setDisplayMenuOpen(o => !o);
                  setSolarCalOpen(false);
                }}
                className="px-2 py-0.5 rounded font-bold cursor-pointer border flex items-center gap-1"
                style={{
                  borderColor: displayMenuOpen || solarCalOpen ? '#fbbf24' : 'var(--t-border-subtle)',
                  background: displayMenuOpen || solarCalOpen ? 'rgba(251,191,36,0.16)' : 'rgba(255,255,255,0.05)',
                  color: displayMenuOpen || solarCalOpen ? '#fde68a' : '#e4e4e7'
                }}
                title="Toggle Goldilocks Zone, DSS Route, Asteroid Belts, Day/Night & Solar Phase Sync"
              >
                DISPLAY {displayMenuOpen ? '▴' : '▾'}
              </button>

              {displayMenuOpen && (
                <div
                  className="absolute bottom-9 left-0 z-30 w-60 rounded hud-panel p-2.5 border text-[11px] mono shadow-2xl space-y-1.5"
                  style={{ borderColor: 'rgba(255,255,255,0.2)', background: 'rgba(6,8,12,0.96)' }}
                >
                  <div className="flex items-center justify-between pb-1 border-b border-white/10 text-[10px] font-bold tracking-wider text-zinc-300">
                    <span>ORRERY LAYERS</span>
                    <button
                      type="button"
                      onClick={() => setDisplayMenuOpen(false)}
                      className="text-zinc-500 hover:text-white cursor-pointer px-1"
                    >
                      ✕
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHabitableZone(v => !v)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                    style={{
                      borderColor: showHabitableZone ? 'rgba(52,211,153,0.55)' : 'rgba(255,255,255,0.1)',
                      color: showHabitableZone ? '#6ee7b7' : '#a1a1aa'
                    }}
                  >
                    <span>Goldilocks HZ</span>
                    <span className="font-bold">{showHabitableZone ? 'ON' : 'OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGenesisForecast(v => !v)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                    style={{
                      borderColor: showGenesisForecast ? 'rgba(52,211,153,0.65)' : 'rgba(255,255,255,0.1)',
                      color: showGenesisForecast ? '#6ee7b7' : '#a1a1aa'
                    }}
                    title="Toggle Theoretical Planetary Genesis & Formation Forecast Overlay (Snow/CO lines, Hill nurseries, Binary cavities, Roche moonlets)"
                  >
                    <span className="truncate">✦ Genesis Forecast{genesisBadgeCount > 0 ? ` (${genesisBadgeCount})` : ''}</span>
                    <span className="font-bold">{showGenesisForecast ? 'ON' : 'OFF'}</span>
                  </button>
                  {dssPlan.recommended.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDssRoute(v => !v)}
                      className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                      style={{
                        borderColor: showDssRoute ? 'rgba(251,191,36,0.55)' : 'rgba(255,255,255,0.1)',
                        color: showDssRoute ? '#fde68a' : '#a1a1aa'
                      }}
                    >
                      <span>DSS Flight Route</span>
                      <span className="font-bold">{showDssRoute ? 'ON' : 'OFF'}</span>
                    </button>
                  )}
                  {hasAsteroidBelts && (
                    <button
                      type="button"
                      onClick={() => setShowAsteroidBelts(v => !v)}
                      className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                      style={{
                        borderColor: showAsteroidBelts ? 'rgba(214,211,209,0.55)' : 'rgba(255,255,255,0.1)',
                        color: showAsteroidBelts ? '#e7e5e4' : '#a1a1aa'
                      }}
                    >
                      <span>Asteroid Belts</span>
                      <span className="font-bold">{showAsteroidBelts ? 'ON' : 'OFF'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showAstroInteractions;
                      setShowAstroInteractions(next);
                      onToggleAstrophysicalInteractions?.(next);
                    }}
                    className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                    style={{
                      borderColor: showAstroInteractions ? 'rgba(251,191,36,0.60)' : 'rgba(255,255,255,0.1)',
                      color: showAstroInteractions ? '#fde68a' : '#a1a1aa'
                    }}
                    title="Toggle real first-principles synthetic astrophysics (Roche accretion disks, tidal teardrops, contact bridges, bow shocks, spider pulsars & evaporating planets)"
                  >
                    <span className="truncate">⚡ Phenomena{astroInteractions.length > 0 ? ` (${astroInteractions.length})` : ''}</span>
                    <span className="font-bold">{showAstroInteractions ? 'ON' : 'OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOpticalBloom(v => !v)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                    style={{
                      borderColor: showOpticalBloom ? 'rgba(56,189,248,0.60)' : 'rgba(255,255,255,0.1)',
                      color: showOpticalBloom ? '#7dd3fc' : '#a1a1aa'
                    }}
                    title="Toggle Dual-Scale Selective HDR Optical Bloom on stars, accretion disks, polar jets, lava fissures & auroras"
                  >
                    <span>✨ Optical Bloom</span>
                    <span className="font-bold">{showOpticalBloom ? 'ON' : 'OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDayNight(v => !v)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                    style={{
                      borderColor: showDayNight ? 'rgba(245,158,11,0.55)' : 'rgba(255,255,255,0.1)',
                      color: showDayNight ? '#fde68a' : '#a1a1aa'
                    }}
                  >
                    <span>Day / Night Lighting</span>
                    <span className="font-bold">{showDayNight ? 'ON' : 'OFF'}</span>
                  </button>
                  {showDayNight && calTargetBody && (
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayMenuOpen(false);
                        setSolarCalOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-2 py-1 rounded border cursor-pointer hover:bg-white/10"
                      style={{
                        borderColor: activeCalEntry ? 'rgba(52,211,153,0.55)' : 'rgba(245,158,11,0.45)',
                        color: activeCalEntry ? '#6ee7b7' : '#fde68a'
                      }}
                    >
                      <span>☀ Solar Phase Sync</span>
                      <span className="font-bold">{activeCalEntry ? 'LOCKED' : 'SYNC →'}</span>
                    </button>
                  )}
                </div>
              )}

              {solarCalOpen && showDayNight && calTargetBody && (
                <div
                  className="absolute bottom-9 left-0 z-30 w-72 rounded hud-panel p-2.5 border text-[10px] mono shadow-2xl"
                  style={{ borderColor: 'rgba(245,158,11,0.45)', background: 'rgba(6,8,12,0.96)' }}
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-white/10">
                    <div className="truncate font-bold text-amber-300">
                      ☀ SOLAR PHASE · {calTargetBody.displaySuffix || calTargetBody.displayName}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSolarCalOpen(false)}
                      className="text-zinc-500 hover:text-white cursor-pointer px-1"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-2">
                    <span>
                      {calRefLatDeg !== null
                        ? `REF: CMDR ${calRefLatDeg.toFixed(1)}° / ${calRefLonDeg.toFixed(1)}°`
                        : 'REF: PRIME MERIDIAN (0° LON)'}
                    </span>
                    <span className={activeCalEntry ? 'text-emerald-300 font-bold' : 'text-zinc-500'}>
                      {activeCalEntry
                        ? `${activeCalEntry.offsetRad >= 0 ? '+' : ''}${Math.round((activeCalEntry.offsetRad * 180) / Math.PI)}°`
                        : 'ESTIMATED'}
                    </span>
                  </div>
                  {liveSolarEph && (
                    <div className="mb-2 px-2 py-1.5 rounded border border-white/10 bg-white/[0.04] space-y-0.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold" style={{ color: liveSolarEph.phaseColor }}>
                          {liveSolarEph.phaseLabel} · {liveSolarEph.localSolarTimeLabel}
                        </span>
                        <span className="text-zinc-200 font-bold">
                          SUN {liveSolarEph.solarElevationDeg >= 0 ? '+' : ''}
                          {liveSolarEph.solarElevationDeg.toFixed(1)}°
                        </span>
                      </div>
                      <div className="text-[9.5px] text-amber-200/90 font-semibold">
                        {liveSolarEph.nextTransitionLabel}
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-1 mb-1.5">
                    {(['dawn', 'noon', 'dusk', 'night'] as const).map(p => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => handleSolarPreset(p)}
                        className="px-1.5 py-1 rounded border text-[10px] font-bold uppercase cursor-pointer hover:brightness-125 transition"
                        style={{
                          borderColor: activeCalEntry?.preset === p ? '#34d399' : 'rgba(255,255,255,0.14)',
                          background: activeCalEntry?.preset === p ? 'rgba(52,211,153,0.22)' : 'rgba(255,255,255,0.05)',
                          color: p === 'noon' ? '#fde68a' : p === 'night' ? '#93c5fd' : '#e4e4e7'
                        }}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1 mb-1.5">
                    {[-30, -5, 5, 30].map(deg => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => handleSolarNudge(deg)}
                        className="flex-1 py-0.5 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                      >
                        {deg > 0 ? `+${deg}°` : `${deg}°`}
                      </button>
                    ))}
                    {activeCalEntry && (
                      <button
                        type="button"
                        onClick={handleSolarReset}
                        className="px-1.5 py-0.5 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                        title="Clear saved solar calibration for this body"
                      >
                        RST
                      </button>
                    )}
                  </div>
                  <div className="text-[10px] text-zinc-400 leading-snug">
                    Default 0° PM (gold) anchors to NOON at scan. Set once to lock true in-game W₀ via RotationPeriod.
                  </div>
                </div>
              )}
            </div>

            {bodies.length > 0 && (() => {
              const selValid = selectedBodyId !== null ? bodies.find(b => b.bodyId === selectedBodyId && b.category !== 'Barycenter') ?? null : null;
              const selMoonCount = selValid && selValid.category === 'Planet'
                ? bodies.filter(b => b.category === 'Planet' && b.parentBodyId === selValid.bodyId).length
                : 0;
              return (
                <div className="relative">
                  <button
                    type="button"
                    disabled={plateBanner?.phase === 'acquiring' || plateBanner?.phase === 'flash'}
                    onClick={() => { setPlateMenuOpen(v => !v); setDisplayMenuOpen(false); setSolarCalOpen(false); }}
                    className="px-2 py-0.5 rounded font-bold cursor-pointer border flex items-center gap-1 hover:bg-sky-500/20 disabled:opacity-40"
                    style={{
                      borderColor: plateMenuOpen ? '#38bdf8' : 'rgba(56,189,248,0.55)',
                      background: plateMenuOpen ? 'rgba(56,189,248,0.22)' : 'rgba(56,189,248,0.12)',
                      color: '#7dd3fc'
                    }}
                    title="Capture & archive a clean 1920×1080 Full HD Cartographic Telemetry Plate (Portrait 1:1 or Full System)"
                  >
                    <Camera className="w-3 h-3" /> PLATE ▾
                  </button>
                  {plateMenuOpen && (
                    <div
                      className="absolute bottom-8 left-0 z-30 w-60 rounded hud-panel p-1.5 border text-[11px] mono space-y-1 shadow-2xl"
                      style={{ borderColor: plateDest === 'export_pictures' ? 'rgba(52,211,153,0.55)' : 'rgba(56,189,248,0.45)', background: 'rgba(6,8,12,0.96)' }}
                    >
                      {/* Stamped Theoretical Genesis Forecast Plate Export (Always PNG -> Pictures\CEPHEUS, never pollutes Atlas) */}
                      {(showGenesisForecast || futureEpochMY > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlateMenuOpen(false);
                            pendingGenesisPlateRef.current = true;
                          }}
                          className="w-full text-left px-2 py-1.5 rounded border border-sky-400/55 bg-sky-500/15 hover:bg-sky-500/28 text-sky-100 cursor-pointer flex items-center justify-between gap-2 mb-1"
                          title="Export a stamped Theoretical Genesis Forecast PNG directly to Pictures\\CEPHEUS (never saved as an observed discovery)"
                        >
                          <span className="truncate font-bold">✦ Forecast Plate</span>
                          <span className="text-[9px] text-sky-300 shrink-0 font-bold">
                            {futureEpochMY > 0
                              ? futureEpochMY >= 1000
                                ? `+${(futureEpochMY / 1000).toFixed(1)}G PNG`
                                : `+${Math.round(futureEpochMY)}M PNG`
                              : 'PNG'}
                          </span>
                        </button>
                      )}
                      {futureEpochMY > 0 ? (
                        <div className="px-2 py-1.5 text-[9.5px] text-zinc-400 border-t border-white/10">
                          Observed Discovery Plates are locked while in Future Epoch simulation. Return to NOW to capture real cartography plates.
                        </div>
                      ) : (
                      <>
                      {/* Output Destination Toggle: Atlas+Discord vs Full PNG directly to Pictures\CEPHEUS */}
                      <div className="grid grid-cols-2 gap-1 pb-1 mb-0.5 border-b border-white/10 text-[9.5px] font-bold">
                        <button
                          type="button"
                          onClick={() => setPlateDest('archive')}
                          className="px-1.5 py-1 rounded border cursor-pointer transition text-center"
                          style={{
                            borderColor: plateDest === 'archive' ? 'rgba(56,189,248,0.7)' : 'rgba(255,255,255,0.1)',
                            background: plateDest === 'archive' ? 'rgba(56,189,248,0.2)' : 'rgba(255,255,255,0.03)',
                            color: plateDest === 'archive' ? '#bae6fd' : '#71717a'
                          }}
                          title="Save thumbnail to Atlas + post full PNG to Discord / Stream FIFO"
                        >
                          ATLAS + DISCORD
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlateDest('export_pictures')}
                          className="px-1.5 py-1 rounded border cursor-pointer transition text-center"
                          style={{
                            borderColor: plateDest === 'export_pictures' ? 'rgba(52,211,153,0.75)' : 'rgba(255,255,255,0.1)',
                            background: plateDest === 'export_pictures' ? 'rgba(16,185,129,0.22)' : 'rgba(255,255,255,0.03)',
                            color: plateDest === 'export_pictures' ? '#6ee7b7' : '#71717a'
                          }}
                          title="Export full-resolution lossless PNG directly into Pictures\\CEPHEUS (no Atlas entry)"
                        >
                          PNG → PICTURES
                        </button>
                      </div>
                      {selValid && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlateMenuOpen(false);
                            startPlateCapture(selValid.bodyId, false, undefined, undefined, undefined, undefined, 'portrait', undefined, undefined, plateDest);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded hover:bg-sky-500/20 text-sky-200 flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate font-bold">Body Portrait ({selValid.displaySuffix || selValid.displayName})</span>
                          <span className="text-[9px] px-1 rounded bg-sky-500/20 text-sky-300 shrink-0">1:1</span>
                        </button>
                      )}
                      {selValid && selValid.category === 'Planet' && selValid.rings.some(r => !/\bbelt\b/i.test(r.name)) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlateMenuOpen(false);
                            startPlateCapture(selValid.bodyId, false, undefined, undefined, undefined, undefined, 'ring_survey', 'true_1to1', undefined, plateDest);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded hover:bg-cyan-500/20 text-cyan-200 flex items-center justify-between gap-2 cursor-pointer"
                          title="Option B Cartographic Blueprint featuring the ringed world, glowing mineral hotspots & resource manifest"
                        >
                          <span className="truncate font-bold">Ring Resource Blueprint</span>
                          <span className="text-[9px] px-1 rounded bg-cyan-500/20 text-cyan-300 shrink-0">OPT B</span>
                        </button>
                      )}
                      {selValid && selValid.category === 'Planet' && (() => {
                        const mwGrp = findPlanetaryMultiWorldGroup(selValid, bodies);
                        if (!mwGrp) return null;
                        const labelPrefix =
                          mwGrp.kind === 'double_binary'
                            ? '👑 Double-Binary Worlds'
                            : mwGrp.kind === 'trinary'
                              ? '👑 Trinary Worlds'
                              : '👑 Binary World Pair';
                        const membersLbl = mwGrp.primaryBodies
                          .map(m => (m.displaySuffix || m.displayName).trim())
                          .join(' · ');
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setPlateMenuOpen(false);
                              startPlateCapture(
                                mwGrp.primaryBodies[0].bodyId,
                                false,
                                undefined,
                                mwGrp.reasonHint,
                                undefined,
                                undefined,
                                'moon_system',
                                'true_1to1',
                                mwGrp.barycenterId,
                                plateDest
                              );
                            }}
                            className="w-full text-left px-2 py-1.5 rounded hover:bg-amber-500/20 text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
                            title="Option B Multi-World Annotated Plate with telephoto zoom insets, hierarchical orbit diagram & member world profiles"
                          >
                            <span className="truncate font-bold">{labelPrefix} ({membersLbl})</span>
                            <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-300 shrink-0">OPT B</span>
                          </button>
                        );
                      })()}
                      {selValid && selMoonCount >= 1 && (() => {
                        const terraMoons = isBodyTerraformableOrElw(selValid)
                          ? getTerraformableChildMoons(selValid, bodies)
                          : [];
                        const isDoubleTerra = terraMoons.length > 0;
                        const labelText = isDoubleTerra
                          ? `👑 Double-Terra Pair (${selValid.displaySuffix || selValid.displayName} + ${terraMoons.map(m => m.displaySuffix || m.displayName).join(', ')})`
                          : `Moon System (${selMoonCount} ${selMoonCount === 1 ? 'moon' : 'moons'})`;
                        return (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setPlateMenuOpen(false);
                                startPlateCapture(selValid.bodyId, false, undefined, undefined, undefined, undefined, 'moon_system', 'log', undefined, plateDest);
                              }}
                              className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                                isDoubleTerra
                                  ? 'hover:bg-amber-500/20 text-amber-200'
                                  : 'hover:bg-sky-500/20 text-zinc-200'
                              }`}
                            >
                              <span className="truncate font-bold">{labelText}</span>
                              <span className="text-[9px] px-1 rounded bg-white/10 text-zinc-300 shrink-0">LOG</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPlateMenuOpen(false);
                                startPlateCapture(selValid.bodyId, false, undefined, undefined, undefined, undefined, 'moon_system', 'true_1to1', undefined, plateDest);
                              }}
                              className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                                isDoubleTerra
                                  ? 'hover:bg-amber-500/20 text-amber-200'
                                  : 'hover:bg-sky-500/20 text-sky-200'
                              }`}
                            >
                              <span className="truncate font-bold">{labelText}</span>
                              <span
                                className={`text-[9px] px-1 rounded shrink-0 ${
                                  isDoubleTerra
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-sky-500/20 text-sky-300'
                                }`}
                              >
                                1:1
                              </span>
                            </button>
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => {
                          setPlateMenuOpen(false);
                          startPlateCapture(null, false, undefined, 'FULL SYSTEM ORRERY', undefined, undefined, 'system_wide', 'log', undefined, plateDest);
                        }}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-sky-500/20 text-zinc-200 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-bold">Full System Orrery</span>
                        <span className="text-[9px] px-1 rounded bg-white/10 text-zinc-300 shrink-0">LOG</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlateMenuOpen(false);
                          startPlateCapture(null, false, undefined, 'FULL SYSTEM ORRERY (1:1)', undefined, undefined, 'system_wide', 'true_1to1', undefined, plateDest);
                        }}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-sky-500/20 text-sky-200 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-bold">Full System Orrery</span>
                        <span className="text-[9px] px-1 rounded bg-sky-500/20 text-sky-300 shrink-0">1:1</span>
                      </button>
                      {(() => {
                        const remSys = detectExoticRemnantSystem(bodies);
                        if (!remSys) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setPlateMenuOpen(false);
                              startPlateCapture(
                                remSys.leadStarId,
                                false,
                                undefined,
                                remSys.reasonHint,
                                undefined,
                                undefined,
                                'system_wide',
                                'log',
                                undefined,
                                plateDest
                              );
                            }}
                            className="w-full text-left px-2 py-1.5 rounded hover:bg-purple-500/20 text-purple-200 flex items-center justify-between gap-2 cursor-pointer"
                            title={`Multi-Remnant System Telemetry Plate: ${remSys.reasonHint}`}
                          >
                            <span className="font-bold truncate">
                              👑 {remSys.label}
                            </span>
                            <span className="text-[9px] px-1 rounded bg-purple-500/25 text-purple-200 shrink-0">SYS</span>
                          </button>
                        );
                      })()}
                      {groupPhenomenaBySpot(astroInteractions).map(spot => {
                        const ph = spot.lead;
                        const spec = resolvePhenomenonCaptureSpec(spot);
                        const labelText =
                          spot.items.length > 1
                            ? `${ph.badge} (+${spot.items.length - 1})`
                            : ph.badge;
                        return (
                          <button
                            key={ph.id}
                            type="button"
                            onClick={() => {
                              setPlateMenuOpen(false);
                              startPlateCapture(
                                spec.leadId,
                                false,
                                undefined,
                                spec.reasonHint,
                                undefined,
                                undefined,
                                spec.frameMode,
                                'true_1to1',
                                spec.sharedBary,
                                plateDest
                              );
                            }}
                            className="w-full text-left px-2 py-1.5 rounded hover:bg-amber-500/20 text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
                            title={
                              spot.items.length > 1
                                ? `1:1 Unified Phenomenon Plate: ${spot.items.map(i => i.title).join(' + ')}`
                                : `1:1 Bespoke Astrophysical Phenomenon Plate: ${ph.title}`
                            }
                          >
                            <span className="font-bold truncate">{labelText}</span>
                            <span className="text-[9px] px-1 rounded bg-amber-500/25 text-amber-200 shrink-0">
                              {spot.items.length > 1 ? `${spot.items.length}× 1:1` : '1:1'}
                            </span>
                          </button>
                        );
                      })}
                      {(() => {
                        const closeClusters = detectCloseStellarClusters(bodies);
                        if (closeClusters.length === 0) return null;
                        const topCl = closeClusters[0];
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setPlateMenuOpen(false);
                              startPlateCapture(
                                topCl.leadStarId,
                                false,
                                undefined,
                                topCl.reasonHint,
                                undefined,
                                undefined,
                                'moon_system',
                                'true_1to1',
                                topCl.barycenterId,
                                plateDest
                              );
                            }}
                            className="w-full text-left px-2 py-1.5 rounded hover:bg-rose-500/20 text-rose-200 flex items-center justify-between gap-2 cursor-pointer"
                            title={`1:1 Close-Up Stellar Cluster Plate: ${topCl.label}`}
                          >
                            <span className="font-bold truncate">
                              {topCl.autoTrigger ? '👑 ' : ''}{topCl.label}
                            </span>
                            <span className="text-[9px] px-1 rounded bg-rose-500/25 text-rose-200 shrink-0">1:1</span>
                          </button>
                        );
                      })()}
                      {bodies.some(b => b.category === 'Star') && (() => {
                        const hasGiantStar = bodies.some(isGiantStarForLineup);
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setPlateMenuOpen(false);
                              captureGiantStarLineupPlate(false, false, plateDest);
                            }}
                            className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                              hasGiantStar
                                ? 'hover:bg-amber-500/20 text-amber-200'
                                : 'hover:bg-sky-500/20 text-zinc-200'
                            }`}
                            title="1:1 True-Scale Stellar Comparison in orbital order alongside Sol (1.00 R☉)"
                          >
                            <span className="font-bold truncate">
                              {hasGiantStar ? '👑 Giant Star Scale' : 'Stars 1:1 Lineup'}
                            </span>
                            <span
                              className={`text-[9px] px-1 rounded shrink-0 ${
                                hasGiantStar ? 'bg-amber-500/25 text-amber-300' : 'bg-white/10 text-zinc-300'
                              }`}
                            >
                              SOL 1:1
                            </span>
                          </button>
                        );
                      })()}
                      </>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            <span className="text-zinc-600">|</span>
            <button
              onClick={() => setPaused(p => !p)}
              className="p-1 rounded border text-white hover:bg-white/10 cursor-pointer"
              style={{ borderColor: 'var(--t-border-subtle)' }}
              title={paused ? 'Resume Simulation' : 'Pause Simulation'}
            >
              {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            </button>
            {TIME_WARPS.map((tw, idx) => (
              <button
                key={tw.label}
                onClick={() => {
                  if (idx === 0) {
                    warpOffsetSecRef.current = 0;
                    setPaused(false);
                  }
                  transitAutoLiveRef.current = false;
                  setPreferredWarpIdx(idx);
                  setWarpIdx(idx);
                }}
                className="px-1.5 py-0.5 rounded cursor-pointer font-bold"
                style={{
                  background: warpIdx === idx
                    ? (idx === 0 ? 'rgba(52,211,153,0.92)' : 'rgba(255,255,255,0.9)')
                    : 'transparent',
                  color: warpIdx === idx ? '#000' : 'var(--t-muted)'
                }}
                title={idx === 0 ? 'Snap back to exact real-time UTC orbital ephemeris (1×)' : `Preview orbital motion at ${tw.label}`}
              >
                {tw.label}
              </button>
            ))}
            <span ref={simDaysRef} className="text-emerald-300 font-bold ml-1">● LIVE UTC</span>
          </div>
        )}

        <div
          className={`hidden xl:block px-3 py-1.5 rounded hud-panel text-xs mono ${
            desyncCount > 0 ? 'text-amber-300 border border-amber-400/45' : 'text-zinc-400'
          }`}
          title={
            desyncCount > 0
              ? 'Dashed orbits & glitching holo-shells indicate reconstructed/desynced telemetry from EDSM/EDDN or synthesized barycenters — FSS scan in-game to verify'
              : undefined
          }
        >
          {desyncCount > 0
            ? `⚡ HOLO-DESYNC (${desyncCount} EST.) · Reconstructed Telemetry`
            : scaleMode === 'true_1to1'
              ? 'TRUE 1:1 REAL-SPACE SCALE · 1 UNIT = 100,000 km · CLICK ANY BODY TO DIVE IN'
              : 'EXACT 3D KEPLERIAN EPHEMERIS · Focus-Accurate Ellipses'}
        </div>
      </div>
    </div>
  );
};
