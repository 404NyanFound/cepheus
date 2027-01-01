export type DirectorTriggerId =
  | 'dss_entered'
  | 'dss_exited'
  | 'dss_scan_complete'
  | 'fss_entered'
  | 'fss_exited'
  | 'fss_all_bodies_found'
  | 'body_target_locked'
  | 'approach_or_touchdown'
  | 'fsd_arrived';

export type DirectorConditionId =
  | 'always'
  | 'has_survey_targets'
  | 'no_survey_targets'
  | 'has_astro_phenomena'
  | 'has_genesis_candidates'
  | 'target_is_high_value'
  | 'not_star_only';

export type DirectorActionId =
  | 'open_orrery_dossier'
  | 'open_orrery_survey'
  | 'open_orrery_astro'
  | 'open_orrery_genesis'
  | 'sidebar_dossier'
  | 'sidebar_survey'
  | 'sidebar_astro'
  | 'sidebar_genesis'
  | 'return_to_galaxy'
  | 'return_to_galaxy_7s'
  | 'flush_auto_snap_plates'
  | 'yield_to_others';

export type DirectorRuleScope = 'desktop' | 'stream' | 'both';

export interface DirectorAutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: DirectorTriggerId;
  condition: DirectorConditionId;
  action: DirectorActionId;
  scope: DirectorRuleScope;
  stopPropagation: boolean;
}

export type AutoSnapRuleMode = 'off' | 'unique' | 'first_discovery' | 'always';

export interface AutoSnapPolicy {
  enabled: boolean;
  earthLikeWorlds: AutoSnapRuleMode;
  terraformableWaterWorlds: AutoSnapRuleMode;
  nonTerraWaterWorlds: AutoSnapRuleMode;
  ammoniaWorlds: AutoSnapRuleMode;
  terraformableRockyWorlds: AutoSnapRuleMode;
  terraformableHmcWorlds: AutoSnapRuleMode;
  doubleTerraformablePairs: AutoSnapRuleMode;
  ringResourceBlueprints: AutoSnapRuleMode;
  blackHoles: AutoSnapRuleMode;
  neutronStars: AutoSnapRuleMode;
  whiteDwarfs: AutoSnapRuleMode;
  supergiantsAndExotics: AutoSnapRuleMode;
  stellarClustersAndBinaries: AutoSnapRuleMode;
  planetaryFreaks: AutoSnapRuleMode;
  phenomenaCompactRelativistic: AutoSnapRuleMode;
  phenomenaStellarBinary: AutoSnapRuleMode;
  phenomenaPlanetaryExtreme: AutoSnapRuleMode;
  phenomenaPlanetaryCommon: AutoSnapRuleMode;
  personalRecords: AutoSnapRuleMode;
  skipFarthestFromSolRecord: boolean;
}

export interface AppSettings {
  journalPath: string;
  theme: 'crimson' | 'amber' | 'cyan';
  uppercaseSuffixes: boolean;
  autoOrbitDrift: boolean;
  showBootSplash: boolean;
  streamMode: boolean;
  serverPort: number;
  autoDirector: {
    autoZoomOnFsd: boolean;
    autoOpenSystemMapOnHonk: boolean;
    autoSwitchOnFssMode: boolean;
    autoFocusOnFssScan: 'off' | 'high_value' | 'all';
    highValueDwellSeconds: number;
    showHyperspaceOverlay: boolean;
    hyperspaceVisualMode?: 'galaxy_vector' | 'tunnel';
    showLiveToasts: boolean;
    autoZoomOnEddnProximity: boolean;
    streamPortholeEnabled?: boolean;
    streamPortholeMode?: 'transparent' | 'chroma_green';
    streamPortholePosition?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
    streamPortholeSize?: 'sm' | 'md' | 'lg';
    showSuggestedDssRoute?: boolean;
    maxNonScoHaulLs?: number;
    minDssCreditsPerMinute?: number;
    loadingStingerMode?: 'off' | 'loading_only' | 'all_transitions';
    showPlateCaptureShutter?: boolean;
    showSnapshotShowcaseOnStream?: boolean;
    streamSnapshotShowcaseFullscreen?: boolean;
    showAstrophysicalInteractions?: boolean;
    autoSnapWaitForPlanetDss?: boolean;
    autoSnapPolicy?: AutoSnapPolicy | null;
    automationRulesEnabled?: boolean;
    automationRules?: DirectorAutomationRule[] | null;
  };
  audio: {
    muted: boolean;
    masterVolume: number;
    voiceVolume: number;
    chimeVolume: number;
    eventModes: Record<string, 'off' | 'chime' | 'voice'>;
  };
  edsm: {
    publicLookupsEnabled: boolean;
    commanderName: string;
    apiKey: string;
    uplinkMode: 'off' | 'realtime' | 'departure';
    autoTrilaterateUnlocked: boolean;
    autoPullMoreAnchorsOnRetry: boolean;
    syncOnStartup: boolean;
    preemptiveArrivalUpload: boolean;
    anchorPullCount: number;
    showAnchorsOnMap: boolean;
    maxDisplayedAnchors: number;
    anchorDisplayRangeLy: number;
  };
  eddn: {
    listenEnabled: boolean;
    transmitEnabled: boolean;
    useTestSchema: boolean;
    anonymizeUploaderId: boolean;
    showBlipsOnMap: boolean;
    showTransmissionsTerminal: boolean;
    autoGapFillFromEdsm: boolean;
    autoSyncSpanshOnArrival?: boolean;
    showSpanshSectorRadar?: boolean;
    showDensityTunnels?: boolean;
    spanshSectorRadiusLy?: number;
    nearbyAlertRadiusLy: number;
  };
  discord: {
    richPresenceEnabled: boolean;
    applicationId: string;
    hideSystemName: boolean;
    showUnsoldValue: boolean;
    webhookEnabled: boolean;
    webhookUrl: string;
    webhookAutoPostPlates?: boolean;
    webhookSendTextDiscoveries?: boolean;
    webhookSendTextRecords?: boolean;
    webhookImageFormat?: 'direct_image' | 'embed';
    webhookIncludeDescription?: boolean;
  };
  twitch: {
    enabled: boolean;
    channel: string;
    botUsername: string;
    oAuthToken: string;
    refreshToken: string;
    clientId: string;
    commandCooldownSeconds: number;
    autoReturnSeconds: number;
    turnQueueEnabled?: boolean;
    turnIdleTimeoutSeconds?: number;
    turnMaxSeconds?: number;
    maxQueueSize?: number;
    lockDuringHyperspace: boolean;
    announceSystemArrival?: boolean;
    allowEdsmSystemLookup?: boolean;
    autoDetectProceduralSystemsInChat?: boolean;
    streamViewOnly?: boolean;
  };
  graphics?: {
    maxRenderWorkers: number;
    bg4kWorkers: number;
    heroTextureRes: '1k' | '2k' | '4k';
    backgroundSystemStreaming: boolean;
    heroVramCacheLimit: number;
    anisotropy: 2 | 4 | 8 | 16;
    geometryDetail: 'standard' | 'ultra';
    plateResolution: '1080p' | '4k';
    plate4kSupersampling: boolean;
    targetFps?: 0 | 30 | 60 | 120 | 165;
    autoIdleFps?: boolean;
  } | null;
}

export interface StarSystemSummary {
  systemAddress: number;
  name: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  distanceFromSol: number;
  primaryStarClass: string | null;
  allegiance: string | null;
  economy: string | null;
  government: string | null;
  security: string | null;
  population: number;
  bodyCount: number;
  nonBodyCount: number;
  scannedBodyCount: number;
  isHonked: boolean;
  allBodiesFound: boolean;
  visited: boolean;
  visitCount: number;
  firstVisitedAt: string | null;
  lastVisitedAt: string | null;
  totalEstimatedValue: number;
  maxPotentialValue: number;
  terraformableCount: number;
  priorityDssTotalCount?: number;
  priorityDssMappedCount?: number;
  unmappedHighValueCount: number;
  hasHighValueWorld: boolean;
  hasFirstDiscovery: boolean;
  hasNotablePhenomena: boolean;
  notablePhenomenaCount: number;
  stationCount?: number;
  carrierCount?: number;
  hasCartographics?: boolean;
  edsmId: number | null;
  edsmKnown: boolean | null;
  edsmCoordsLocked: boolean | null;
  edsmLocallyTrilaterated: boolean;
  edsmTrilaterationAnchors?: number | null;
  edsmNeedsMoreAnchors: boolean;
  edsmBodyCount: number | null;
  edsmFirstDiscoverer: string | null;
  spanshStatus?: 'complete' | 'partial' | 'uncharted' | null;
  spanshScannedBodies?: number | null;
  spanshBodyCount?: number | null;
  notes: string | null;
}

export interface RingHotspot {
  signalType: string;
  localizedName: string;
  count: number;
}

export interface BodyRing {
  name: string;
  ringClass: string;
  massMT: number;
  innerRad: number;
  outerRad: number;
  isMapped?: boolean;
  ringBodyId?: number | null;
  hotspots?: RingHotspot[];
}

export interface BodyMaterial {
  name: string;
  percent: number;
}

export interface BodySignal {
  source: string;
  signalType: string;
  localizedName: string;
  count: number;
}

export interface BodyRecord {
  id: number;
  systemAddress: number;
  bodyId: number;
  name: string;
  displayName: string;
  displaySuffix: string;
  category: 'Star' | 'Planet' | 'Belt' | 'Barycenter';
  subType: string | null;
  starSubclass: number | null;
  luminosity: string | null;
  scanType: string | null;
  parentBodyId: number | null;
  parentType: string | null;
  parentsJson: string | null;
  distanceFromArrivalLS: number | null;
  mass: number | null;
  radius: number | null;
  surfaceGravity: number | null;
  surfaceTemperature: number | null;
  surfacePressure: number | null;
  atmosphere: string | null;
  atmosphereType: string | null;
  atmosphereCompositionJson: string | null;
  compositionJson: string | null;
  volcanism: string | null;
  reserveLevel: string | null;
  terraformState: string | null;
  landable: boolean | null;
  tidalLock: boolean | null;
  ageMY: number | null;
  absoluteMagnitude: number | null;
  semiMajorAxis: number | null;
  eccentricity: number | null;
  orbitalInclination: number | null;
  periapsis: number | null;
  orbitalPeriod: number | null;
  ascendingNode: number | null;
  meanAnomaly: number | null;
  rotationPeriod: number | null;
  axialTilt: number | null;
  scannedAt?: string | null;
  wasDiscovered: boolean;
  wasMapped: boolean;
  wasFootfalled: boolean;
  firstDiscoveredByCmdr: boolean;
  firstMappedByCmdr: boolean;
  edsmFirstDiscoverer: string | null;
  isMappedByCmdr: boolean;
  dssProbesUsed: number | null;
  dssEfficiencyTarget: number | null;
  dssEfficiencyAchieved: boolean;
  estimatedFssValue: number;
  estimatedCurrentValue: number;
  estimatedPotentialDssValue: number;
  estimatedHonkValue: number;
  isHighValue: boolean;
  rings: BodyRing[];
  materials: BodyMaterial[];
  signals: BodySignal[];
}

export interface SystemSignal {
  systemAddress: number;
  signalName: string;
  localizedName: string;
  signalType: string | null;
  isNotablePhenomenon: boolean;
  isStation: boolean;
  threatLevel: number | null;
  firstSeenAt: string;
}

export interface JumpHistoryRecord {
  id: number;
  timestamp: string;
  eventType: string;
  systemAddress: number;
  systemName: string;
  displayName: string;
  fromSystemAddress: number | null;
  x: number;
  y: number;
  z: number;
  jumpDist: number;
  fuelUsed: number;
  fuelLevel: number;
  shipName: string | null;
  shipType: string | null;
}

export interface StationRecord {
  id: number;
  systemAddress: number;
  name: string;
  stationType: string;
  category: 'Orbital' | 'Carrier' | 'Planetary' | string;
  marketId: number | null;
  bodyId: number | null;
  bodyName: string | null;
  distanceFromArrivalLS: number | null;
  latitude: number | null;
  longitude: number | null;
  faction: string | null;
  economy: string | null;
  government: string | null;
  allegiance: string | null;
  services: string[];
  hasCartographics: boolean;
  hasVistaGenomics: boolean;
  hasRepair: boolean;
  hasRefuel: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  isSimulated?: boolean;
}

export interface StarSystemDetail {
  system: StarSystemSummary;
  bodies: BodyRecord[];
  signals: SystemSignal[];
  stations?: StationRecord[];
  visits: JumpHistoryRecord[];
}

export interface NavRouteWaypoint {
  index: number;
  systemAddress: number;
  starSystem: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  starClass: string;
  isScoopable: boolean;
  visited: boolean;
  edsmId: number | null;
  edsmKnown: boolean | null;
  edsmCoordsLocked: boolean | null;
  edsmBodyCount: number | null;
}

export interface CommanderSnapshot {
  commanderName: string;
  shipName: string;
  shipIdent: string;
  shipType: string;
  fuelLevel: number;
  fuelCapacity: number;
  credits: number;
  currentSystemAddress: number | null;
  currentSystemName: string | null;
  currentSystemDisplayName: string | null;
  nextJumpSystemName: string | null;
  nextJumpStarClass: string | null;
  remainingJumpsInRoute: number | null;
  isInHyperspace: boolean;
  activeNavRoute: NavRouteWaypoint[];
  session: {
    systemsVisited: number;
    bodiesScanned: number;
    terraformablesFound: number;
    dssCompleted: number;
    estimatedCredits: number;
  };
  pendingEdsmUplinks: number;
}

export interface DatabaseStats {
  totalSystems: number;
  totalBodies: number;
  totalTerraformables: number;
  totalDssMapped: number;
  totalFirstDiscoveries: number;
  totalBarycenters: number;
  totalPhenomenaSystems: number;
  totalEstimatedValue: number;
  importedFilesCount: number;
  pendingEdsmUplinks: number;
}

export interface ImportProgress {
  isImporting: boolean;
  totalFiles: number;
  processedFiles: number;
  currentFile: string;
  eventsProcessed: number;
  systemsImported: number;
  bodiesImported: number;
}

export interface LiveEventEnvelope {
  type: string;
  timestamp: string;
  systemAddress?: number;
  systemName?: string;
  displayName?: string;
  bodyId?: number;
  bodyName?: string;
  title?: string;
  subtitle?: string;
  severity?: 'info' | 'highlight' | 'success' | 'warning' | 'phenomenon';
  audioKey?: string;
  payload?: Record<string, any>;
}

export interface TerminalCommand {
  action: 'FocusSystem' | 'OpenSystemMap' | 'InspectBody' | 'SetViewMode' | 'ReturnToGalaxy' | 'CameraBookmark' | 'OrreryControl' | 'ProximityZoom' | 'ArchiveLookup' | 'RestoreLiveView';
  systemAddress?: number;
  systemName?: string;
  bodyId?: number;
  viewMode?: string;
  parameter?: string;
  source: string;
}

export interface ArchiveQueryRequest {
  text?: string;
  bodyTypes: string[];
  matchAllBodyTypes?: boolean;
  starClasses: string[];
  firstDiscoveryOnly?: boolean;
  needsDssOnly?: boolean;
  fullyScannedOnly?: boolean;
  hasPhenomenaOnly?: boolean;
  hasStationsOnly?: boolean;
  minEstimatedValue?: number | null;
  minDistSol?: number | null;
  maxDistSol?: number | null;
  sortBy?: 'value' | 'recent' | 'dist_ship' | 'dist_sol' | 'bodies' | 'name';
  limit?: number;
}

export interface ArchiveBodyHit {
  bodyId: number;
  displayName: string;
  displaySuffix: string;
  category: string;
  subType: string | null;
  terraformState: string | null;
  estimatedCurrentValue: number;
  isMappedByCmdr: boolean;
  firstDiscoveredByCmdr: boolean;
  distanceFromArrivalLS: number | null;
  tags: string[];
}

export interface ArchiveSystemHit {
  system: StarSystemSummary;
  distanceFromShip: number | null;
  matchingBodies: ArchiveBodyHit[];
  starClassesInSystem: string[];
  matchReasons: string[];
}

export interface ArchiveQueryResponse {
  dataSource: 'local';
  totalMatchingSystems: number;
  totalMatchingBodies: number;
  results: ArchiveSystemHit[];
}

export interface ArchiveSystemLookupResponse {
  found: boolean;
  dataSource: 'local' | 'spansh' | 'edsm' | 'nasa';
  failureKind?: 'not_found' | 'comms_error' | 'rate_limited' | 'disabled' | null;
  message?: string | null;
  detail?: StarSystemDetail | null;
  distanceFromShip?: number | null;
  phaseEstimated?: boolean;
  fromCache?: boolean;
}

export interface LiveShipStatus {
  timestamp: string;
  flags: number;
  flags2: number;
  pips: number[];
  fireGroup: number;
  guiFocus: number;
  fuelMain: number | null;
  fuelReservoir: number | null;
  cargoTons: number | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  heading: number | null;
  bodyName: string | null;
  legalState: string | null;
  destinationSystem?: number | null;
  destinationBody?: number | null;
  destinationName?: string | null;
  shipOriginBodyId?: number | null;
  docked: boolean;
  landed: boolean;
  landingGearDown: boolean;
  shieldsUp: boolean;
  supercruise: boolean;
  flightAssistOff: boolean;
  hardpointsDeployed: boolean;
  inWing: boolean;
  lightsOn: boolean;
  cargoScoopDeployed: boolean;
  silentRunning: boolean;
  scoopingFuel: boolean;
  srvHandbrake: boolean;
  fsdMassLocked: boolean;
  fsdCharging: boolean;
  fsdCooldown: boolean;
  lowFuel: boolean;
  overheating: boolean;
  inDanger: boolean;
  hudAnalysisMode: boolean;
  nightVision: boolean;
  fsdJump: boolean;
  hasLatLong?: boolean;
  inMainShip?: boolean;
  inFighter?: boolean;
  inSrv?: boolean;
  altitudeFromAverageRadius?: boolean;
  onFoot?: boolean;
  glideMode?: boolean;
  surfaceEngaged?: boolean;
  online: boolean;
}

export interface ShipModuleRecord {
  slot: string;
  category: 'Hardpoint' | 'Utility' | 'Core' | 'Optional';
  item: string;
  displayName: string;
  on: boolean;
  priority: number;
  health: number;
  value: number;
  ammoInClip: number | null;
  ammoInHopper: number | null;
  engineer: string | null;
  blueprint: string | null;
  engineeringLevel: number | null;
  engineeringQuality: number | null;
  experimentalEffect: string | null;
}

export interface ShipLoadoutSnapshot {
  updatedAt: string;
  ship: string;
  shipName: string;
  shipIdent: string;
  hullValue: number;
  modulesValue: number;
  hullHealth: number;
  unladenMass: number;
  cargoCapacity: number;
  maxJumpRange: number;
  fuelMainCapacity: number;
  fuelReserveCapacity: number;
  rebuy: number;
  modules: ShipModuleRecord[];
}

export interface CargoItemRecord {
  name: string;
  localizedName: string;
  count: number;
  stolen: number;
}

export interface CargoSnapshot {
  count: number;
  inventory: CargoItemRecord[];
}

export interface CommanderCareerStats {
  updatedAt: string;
  systemsVisited: number;
  explorationProfits: number;
  planetsScannedL2: number;
  planetsScannedL3: number;
  efficientScans: number;
  highestPayout: number;
  totalHyperspaceDistance: number;
  totalHyperspaceJumps: number;
  greatestDistanceFromStart: number;
  timePlayedSeconds: number;
  firstFootfalls: number;
  currentWealth: number;
  spentOnShips: number;
  spentOnOutfitting: number;
  spentOnRepairs: number;
  spentOnFuel: number;
  spentOnInsurance: number;
  insuranceClaims: number;
  ownedShipCount: number;
  bountiesClaimed: number;
  bountyHuntingProfit: number;
  combatBonds: number;
  combatBondProfits: number;
}

export interface ShipTelemetryBundle {
  liveStatus: LiveShipStatus;
  loadout: ShipLoadoutSnapshot | null;
  cargo: CargoSnapshot;
  careerStats: CommanderCareerStats | null;
}

export interface UnsoldCartographicsSummary {
  lastSaleOrDeathAt: string | null;
  unsoldSystemsCount: number;
  unsoldBodiesCount: number;
  unsoldTerraformablesCount: number;
  unsoldEstimatedValue: number;
}

export interface GalacticRecordEntry {
  key: string;
  title: string;
  valueDisplay: string;
  subtitle: string;
  systemAddress: number;
  systemDisplayName: string;
  bodyId: number | null;
  bodyDisplayName: string | null;
}

export interface RawMaterialItem {
  name: string;
  displayName: string;
  count: number;
}

export interface SynthesisRecipeReadiness {
  name: string;
  tier: string;
  craftableCount: number;
  limitingMaterials: string[];
}

export interface SurvivalMaterialsSummary {
  updatedAt: string | null;
  rawMaterials: RawMaterialItem[];
  synthesisRecipes: SynthesisRecipeReadiness[];
  lowCriticalMaterials: string[];
}

export interface ScreenshotRecord {
  id: number;
  timestamp: string;
  systemAddress: number | null;
  systemName: string;
  systemDisplayName: string;
  bodyName: string | null;
  filePath: string;
  width: number;
  height: number;
  fileExists: boolean;
}

export interface ExpeditionRecord {
  id: number;
  expeditionNumber?: number;
  isCareerSummary?: boolean;
  name: string;
  startedAt: string;
  endedAt: string | null;
  notes: string;
  jumpCount: number;
  systemsCount: number;
  totalDistanceLy: number;
  terraformablesFound: number;
  estimatedValue: number;
}

export interface MissionWaypointRecord {
  id: number;
  systemName: string;
  displayName: string;
  systemAddress: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
  suggestedBy: string;
  notes: string;
  status: 'Pending' | 'Accepted' | 'Visited' | string;
  createdAtUtc: string;
  visitedAtUtc: string | null;
}

export interface CartoSnapshotRecord {
  id: number;
  timestamp: string;
  systemAddress: number;
  systemName: string;
  systemDisplayName: string;
  bodyId: number | null;
  bodyName: string;
  bodyDisplayName: string;
  headline: string;
  whyInteresting: string;
  tags: string[];
  isAutoCaptured: boolean;
  filePath: string;
  width: number;
  height: number;
  fileExists: boolean;
}

export interface ExplorationAtlasPayload {
  unsold: UnsoldCartographicsSummary;
  records: GalacticRecordEntry[];
  survival: SurvivalMaterialsSummary;
  screenshots: ScreenshotRecord[];
  snapshots?: CartoSnapshotRecord[];
  expeditions: ExpeditionRecord[];
  missionWaypoints?: MissionWaypointRecord[];
}

export interface TrilaterationResult {
  success: boolean;
  systemName: string;
  coordsLockedNow: boolean;
  locallyTrilaterated?: boolean;
  needsMoreAnchors: boolean;
  anchorsSubmitted: number;
  autoPulledAnchors: number;
  message: string;
}

export interface EdsmAnchorRecord {
  name: string;
  displayName: string;
  systemAddress: number | null;
  x: number;
  y: number;
  z: number;
  sourceRegion: string;
  isCanonical: boolean;
  confirmedLocked?: boolean;
  fetchedAtUtc: string;
  lastVerifiedAtUtc?: string | null;
}

export interface EddnBlip {
  id: string;
  timestampUtc: string;
  systemName: string;
  x: number;
  y: number;
  z: number;
  eventType: string;
  detail: string;
  kind: 'jump' | 'highvalue' | 'exotic' | 'nearby' | 'edsm_sync' | 'archive_fill';
  distanceFromCmdrLy: number | null;
}

export interface EddnStatusSnapshot {
  listenerConnected: boolean;
  transmitEnabled: boolean;
  useTestSchema: boolean;
  statusMessage: string;
  rxTotal: number;
  rxProcessed: number;
  rxDropped: number;
  rxPerSecond: number;
  rxPerMinute: number;
  txSent: number;
  txPerMinute: number;
  txErrors: number;
  gapFillsCompleted: number;
  lastRxAtUtc: string | null;
  lastTxAtUtc: string | null;
  lastError: string | null;
  recentBlips: EddnBlip[];
}

export interface ArchiveIntegrityReport {
  checked: boolean;
  databaseOk: boolean;
  pragmaStatus: string;
  totalSystems: number;
  completeSystems: number;
  incompleteSystems: number;
  missingCoordsSystems: number;
  uncheckedEdsmSystems: number;
  gapFillQueued: number;
  gapFillCompleted: number;
  summary: string;
  checkedAtUtc: string;
}

export interface EdsmBulkUplinkProgress {
  isRunning: boolean;
  phase: 'Idle' | 'Reading' | 'Uploading' | 'Verifying' | 'Trilaterating' | 'Completed' | 'Cancelled' | 'Error';
  message: string;
  totalEvents: number;
  uploadedEvents: number;
  totalBatches: number;
  completedBatches: number;
  systemsVerified: number;
  totalSystemsToVerify: number;
  unlockedFound: number;
  trilateratedCount: number;
  lockedCount: number;
  rateLimitRemaining: number;
}

export interface TwitchStatus {
  connected: boolean;
  message: string;
}

export interface TwitchControlStateSnapshot {
  active: boolean;
  controllerName: string | null;
  turnStartedUtc: string | null;
  idleExpiresUtc: string | null;
  maxTurnExpiresUtc: string | null;
  idleTimeoutSeconds: number;
  maxTurnSeconds: number;
  queue: string[];
}

export interface DiscordStatus {
  connected: boolean;
  message: string;
}

export interface EdsmRateLimitSnapshot {
  isLimited?: boolean;
  queuedRequests?: number;
  hasServerHeader?: boolean;
  headerSource?: string | null;
  remaining: number;
  limit: number;
  resetAtUtc: string | null;
  throttleUntilUtc?: string | null;
  updatedAtUtc: string | null;
  localRequestsLastMinute?: number;
  localRequestsLastHour?: number;
  lastRequestReason?: string | null;
  lastRequestAtUtc?: string | null;
}

export interface SpanshSectorStarRecord {
  systemAddress: number;
  name: string;
  displayName: string;
  x: number;
  y: number;
  z: number;
  distanceFromShip: number;
  primaryStarClass: string | null;
  bodyCount: number;
  scannedBodies: number;
  isComplete: boolean;
  estimatedValue: number;
  hasLocalFullCache: boolean;
}

export interface SpanshRadarSnapshot {
  centerX: number;
  centerY: number;
  centerZ: number;
  centerSystemName?: string | null;
  radiusLy: number;
  totalInSphere?: number | null;
  maxSystemsCap?: number;
  totalIndexedSystems: number;
  lastSweepAtUtc: string | null;
  isSweeping: boolean;
  systems: SpanshSectorStarRecord[];
}

export interface BootstrapPayload {
  serverUrl: string;
  settings: AppSettings;
  hasEdsmApiKey: boolean;
  commander: CommanderSnapshot;
  shipTelemetry: ShipTelemetryBundle;
  atlas: ExplorationAtlasPayload;
  twitchStatus: TwitchStatus;
  twitchControl?: TwitchControlStateSnapshot;
  discordStatus: DiscordStatus;
  eddnStatus: EddnStatusSnapshot;
  integrityReport: ArchiveIntegrityReport;
  stats: DatabaseStats;
  systems: StarSystemSummary[];
  edsmAnchors: EdsmAnchorRecord[];
  spanshRadar?: SpanshRadarSnapshot;
  jumpHistory: JumpHistoryRecord[];
  importProgress: ImportProgress;
  edsmBulkProgress: EdsmBulkUplinkProgress;
  edsmRateLimit?: EdsmRateLimitSnapshot;
}

export const STAR_COLORS: Record<string, string> = {
  O: '#7dd3fc',
  B: '#93c5fd',
  A: '#ffffff',
  F: '#fef9c3',
  G: '#fde047',
  K: '#fb923c',
  M: '#ff4d4f',
  L: '#dc2626',
  T: '#991b1b',
  Y: '#7f1d1d',
  N: '#38bdf8',
  H: '#ff2e4c',
  SupermassiveBlackHole: '#ff2e4c',
  TTS: '#fdba74',
  AeBe: '#bae6fd'
};

export function getStarColor(starClass: string | null | undefined): string {
  if (!starClass) return '#e4e4e7';
  if (STAR_COLORS[starClass]) return STAR_COLORS[starClass];
  if (starClass.startsWith('D')) return '#e2e8f0';
  if (starClass.startsWith('W')) return '#67e8f9';
  if (starClass.startsWith('C') || starClass === 'MS') return '#ef4444';
  if (starClass.startsWith('M_')) return '#f87171';
  const root = starClass.split('_')[0];
  return STAR_COLORS[root] ?? '#ffffff';
}

export function getPlanetColor(subType: string | null | undefined): string {
  const s = (subType ?? '').toLowerCase();
  if (s.includes('earthlike')) return '#22c55e';
  if (s.includes('water world')) return '#3b82f6';
  if (s.includes('water giant')) return '#0284c7';
  if (s.includes('ammonia')) return '#b45309';
  if (s.includes('metal rich')) return '#d97706';
  if (s.includes('high metal')) return '#b47b56';
  if (s.includes('class i gas')) return '#d6c3a5';
  if (s.includes('class ii gas')) return '#e2d4ba';
  if (s.includes('class iii gas')) return '#60a5fa';
  if (s.includes('class iv gas')) return '#9a3412';
  if (s.includes('class v gas')) return '#f97316';
  if (s.includes('gas giant')) return '#c29b75';
  if (s.includes('icy')) return '#bae6fd';
  if (s.includes('rocky ice')) return '#93c5fd';
  return '#a8a29e';
}

export function formatCredits(val: number): string {
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B cr`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M cr`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k cr`;
  return `${Math.round(val).toLocaleString()} cr`;
}
