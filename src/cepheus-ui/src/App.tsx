import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  Globe,
  Info,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Volume2,
  VolumeX
} from 'lucide-react';
import { api, createTerminalHubConnection } from './api';
import { audioEngine } from './audio/AudioEngine';
import { ArchiveTerminal } from './components/ArchiveTerminal';
import { BootSplashScreen } from './components/BootSplashScreen';
import { BroadcastStingerOverlay } from './components/BroadcastStingerOverlay';
import { CepheusLogo } from './components/CepheusLogo';
import { ExplorationAtlasView } from './components/ExplorationAtlasView';
import { GalaxyMap3D, type CameraBookmark } from './components/GalaxyMap3D';
import { HyperspaceOverlay } from './components/HyperspaceOverlay';
import { IncomingTransmissionsTerminal } from './components/IncomingTransmissionsTerminal';
import { SettingsModal } from './components/SettingsModal';
import { IdleShipStatusWidget, ShipSystemsView } from './components/ShipSystemsView';
import { SystemMapView } from './components/SystemMapView';
import type { ManualExportPlateTrigger } from './components/SystemOrrery3D';
import { applyServerGraphicsPrefs, detectHardwareInfo, getLiveFpsSnapshot, loadGraphicsPrefs, notifyViewportActivity, saveGraphicsPrefs, setViewportStreamMode, subscribeGraphicsPrefs, type AutoFpsState, type EffectiveFpsCap, type TargetFpsMode } from './utils/graphicsPrefs';
import { getTextureCacheStats, type RenderTelemetryStats } from './utils/proceduralTextures';
import {
  evaluateDirectorRules,
  resolveDirectorRules,
  type DirectorEvalContext,
  type DirectorExecutionTrace
} from './utils/directorRuleEngine';
import {
  evaluateBodyAutoSnapPolicy,
  resolveAutoSnapPolicy,
  shouldAutoSnapPersonalRecord,
  shouldAutoSnapPhenomenon
} from './utils/autoSnapPolicy';
import { planOptimalDssRoute } from './utils/dssRoutePlanner';
import { classifyNotableBody } from './utils/nasaPlateRenderer';
import { computeGenesisForecast } from './utils/genesisForecastEngine';
import { detectAstrophysicalInteractions } from './utils/astrophysicsInteractions';
import {
  formatCredits,
  getStarColor,
  type AppSettings,
  type ArchiveIntegrityReport,
  type CommanderSnapshot,
  type DatabaseStats,
  type DirectorActionId,
  type DirectorAutomationRule,
  type DirectorTriggerId,
  type DiscordStatus,
  type EddnBlip,
  type EddnStatusSnapshot,
  type EdsmAnchorRecord,
  type EdsmBulkUplinkProgress,
  type EdsmRateLimitSnapshot,
  type ExplorationAtlasPayload,
  type GalacticRecordEntry,
  type ImportProgress,
  type JumpHistoryRecord,
  type LiveEventEnvelope,
  type ShipTelemetryBundle,
  type SpanshRadarSnapshot,
  type SpanshSectorStarRecord,
  type StarSystemDetail,
  type StarSystemSummary,
  type StationRecord,
  type TerminalCommand,
  type TwitchControlStateSnapshot,
  type TwitchStatus
} from './types';

type FilterMode = 'all' | 'terraformable' | 'highvalue' | 'unmapped' | 'incomplete' | 'route' | 'phenomena' | 'uncharted';

interface ToastItem {
  id: number;
  title: string;
  subtitle: string;
  severity: string;
}

export function App() {
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [hasEdsmApiKey, setHasEdsmApiKey] = useState(false);
  const [commander, setCommander] = useState<CommanderSnapshot | null>(null);
  const [shipTelemetry, setShipTelemetry] = useState<ShipTelemetryBundle | null>(null);
  const [atlas, setAtlas] = useState<ExplorationAtlasPayload | null>(null);
  const [twitchStatus, setTwitchStatus] = useState<TwitchStatus>({ connected: false, message: 'Disabled' });
  const [twitchControl, setTwitchControl] = useState<TwitchControlStateSnapshot | null>(null);
  const [twitchControlNowMs, setTwitchControlNowMs] = useState<number>(() => Date.now());
  const [discordStatus, setDiscordStatus] = useState<DiscordStatus>({ connected: false, message: 'Standby' });
  const [eddnStatus, setEddnStatus] = useState<EddnStatusSnapshot>({
    listenerConnected: false,
    transmitEnabled: false,
    useTestSchema: false,
    statusMessage: 'Standby',
    rxTotal: 0,
    rxProcessed: 0,
    rxDropped: 0,
    rxPerSecond: 0,
    rxPerMinute: 0,
    txSent: 0,
    txPerMinute: 0,
    txErrors: 0,
    gapFillsCompleted: 0,
    lastRxAtUtc: null,
    lastTxAtUtc: null,
    lastError: null,
    recentBlips: []
  });
  const [eddnBlips, setEddnBlips] = useState<EddnBlip[]>([]);
  const [eddnRxFlash, setEddnRxFlash] = useState(false);
  const [eddnTxFlash, setEddnTxFlash] = useState(false);
  const [showEddnPopover, setShowEddnPopover] = useState(false);
  const [proximityAlert, setProximityAlert] = useState<{ systemName: string; x: number; y: number; z: number; distanceLy: number } | null>(null);
  const proximityTimerRef = useRef<number | null>(null);
  const [integrityReport, setIntegrityReport] = useState<ArchiveIntegrityReport | null>(null);
  const lastEddnCountsRef = useRef({ rx: 0, tx: 0 });
  const urlParams = useMemo(() => new URLSearchParams(typeof window !== 'undefined' ? window.location.search : ''), []);
  const urlForcesStreamMode = urlParams.get('stream') === '1' || urlParams.get('obs') === '1';
  const urlSkipsSplash = urlForcesStreamMode || urlParams.get('splash') === '0';
  const [showBootSplash, setShowBootSplash] = useState(!urlSkipsSplash);
  const [archiveLoading, setArchiveLoading] = useState<{ label: string; subLabel?: string } | null>(null);
  const [systemLoadingName, setSystemLoadingName] = useState<string | null>(null);
  const [stingerPulse, setStingerPulse] = useState<{ seq: number; label: string; subLabel?: string; durationMs?: number } | null>(null);
  const prevModeForStingerRef = useRef<string | null>(null);
  const pendingSystemLoadsRef = useRef<number>(0);
  const [stats, setStats] = useState<DatabaseStats | null>(null);
  const [trilaterateMsg, setTrilaterateMsg] = useState<string | null>(null);
  const [systems, setSystems] = useState<StarSystemSummary[]>([]);
  const [edsmAnchors, setEdsmAnchors] = useState<EdsmAnchorRecord[]>([]);
  const [spanshRadar, setSpanshRadar] = useState<SpanshRadarSnapshot | null>(null);
  const [selectedSpanshStar, setSelectedSpanshStar] = useState<SpanshSectorStarRecord | null>(null);
  const [jumpHistory, setJumpHistory] = useState<JumpHistoryRecord[]>([]);
  const [importProgress, setImportProgress] = useState<ImportProgress>({
    isImporting: false,
    totalFiles: 0,
    processedFiles: 0,
    currentFile: '',
    eventsProcessed: 0,
    systemsImported: 0,
    bodiesImported: 0
  });
  const [edsmBulkProgress, setEdsmBulkProgress] = useState<EdsmBulkUplinkProgress>({
    isRunning: false,
    phase: 'Idle',
    message: '',
    totalEvents: 0,
    uploadedEvents: 0,
    totalBatches: 0,
    completedBatches: 0,
    systemsVerified: 0,
    totalSystemsToVerify: 0,
    unlockedFound: 0,
    trilateratedCount: 0,
    lockedCount: 0,
    rateLimitRemaining: 360
  });
  const [edsmRateLimit, setEdsmRateLimit] = useState<EdsmRateLimitSnapshot>({
    remaining: 360,
    limit: 360,
    resetAtUtc: null,
    updatedAtUtc: null
  });
  const [showAcronymCard, setShowAcronymCard] = useState(false);
  const [orreryControlTrigger, setOrreryControlTrigger] = useState<{ command: string; seq: number } | null>(null);

  // UI view state (default to 3D Orrery when inspecting a system)
  const [mode, setMode] = useState<'galaxy' | 'system' | 'archive' | 'ship' | 'atlas'>('galaxy');
  const [archiveLookupReq, setArchiveLookupReq] = useState<{ systemName: string; forceEdsm?: boolean; seq: number } | null>(null);
  const [archiveLocalReq, setArchiveLocalReq] = useState<{ systemAddress: number; bodyId?: number; seq: number } | null>(null);
  const [systemSubView, setSystemSubView] = useState<'schematic' | 'orrery'>('orrery');
  const [selectedAddress, setSelectedAddress] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<StarSystemDetail | null>(null);
  const [selectedBodyId, setSelectedBodyId] = useState<number | null>(null);
  const [showOverview, setShowOverview] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1480));
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'graphics' | 'archive' | 'director' | 'audio' | 'edsm' | 'eddn' | 'discord' | 'twitch'>('general');
  const [edsmChecking, setEdsmChecking] = useState(false);
  const [queryingSystems, setQueryingSystems] = useState<Set<number>>(() => new Set());

  // Search & filter
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');

  // Camera triggers
  const [bookmarkTrigger, setBookmarkTrigger] = useState<{ kind: CameraBookmark; seq: number } | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<{ x: number; y: number; z: number; dist?: number; seq: number } | null>(null);

  // Stream Overlays
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [hyperspace, setHyperspace] = useState<{
    visible: boolean;
    visualMode: 'galaxy_vector' | 'tunnel';
    destName: string;
    starClass: string | null;
    isScoopable: boolean;
    remainingJumps: number | null;
    fuelLevel: number;
    fuelCapacity: number;
    edsmKnown: boolean | null;
    targetX: number | null;
    targetY: number | null;
    targetZ: number | null;
  }>({
    visible: false,
    visualMode: 'galaxy_vector',
    destName: '',
    starClass: null,
    isScoopable: true,
    remainingJumps: null,
    fuelLevel: 0,
    fuelCapacity: 64,
    edsmKnown: null,
    targetX: null,
    targetY: null,
    targetZ: null
  });
  const simulatedHyperspaceTimerRef = useRef<number | null>(null);
  const hyperspaceVectorActiveRef = useRef<boolean>(false);
  hyperspaceVectorActiveRef.current =
    hyperspace.visible &&
    hyperspace.visualMode === 'galaxy_vector' &&
    hyperspace.targetX !== null &&
    hyperspace.targetY !== null &&
    hyperspace.targetZ !== null;

  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);
  const [replayActive, setReplayActive] = useState(false);
  const [showGalacticRegions, setShowGalacticRegions] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('cepheus_show_regions') !== '0';
    } catch {
      return true;
    }
  });
  const [replayScope, setReplayScope] = useState<{ title: string; startedAt: string; endedAt: string | null } | null>(null);
  const [archiveActiveDetail, setArchiveActiveDetail] = useState<StarSystemDetail | null>(null);
  const [archiveBodySelectReq, setArchiveBodySelectReq] = useState<{ bodyId: number; seq: number } | null>(null);
  const [archiveSubViewReq, setArchiveSubViewReq] = useState<{ subView: 'orrery' | 'schematic'; seq: number } | null>(null);
  const [schematicModeReq, setSchematicModeReq] = useState<{ mode: 'hierarchy' | 'scale_1to1'; seq: number } | null>(null);
  const [autoSnapshotTrigger, setAutoSnapshotTrigger] = useState<{
    systemAddress?: number;
    bodyId: number | null;
    reasonHint?: string;
    recordBadge?: { key: string; title: string; value: string };
    returnToGalaxyAfter?: boolean;
    seq: number;
  } | null>(null);
  const [manualExportPlateTrigger, setManualExportPlateTrigger] = useState<ManualExportPlateTrigger | null>(null);
  type StreamPlateItem = {
    seq: number;
    id: number;
    bodyDisplayName: string;
    systemDisplayName: string;
    headline: string;
    whyInteresting: string;
    tags: string[];
    isFreakOfNature: boolean;
    imageUrl: string;
    expiresAtMs: number;
  };
  const [streamPlateShowcase, setStreamPlateShowcase] = useState<StreamPlateItem | null>(null);
  const [streamPlateQueueCount, setStreamPlateQueueCount] = useState<number>(0);
  const [streamPlateCountdownSec, setStreamPlateCountdownSec] = useState<number>(10);
  const streamPlateTimerRef = useRef<number | null>(null);
  const streamPlateQueueRef = useRef<StreamPlateItem[]>([]);
  const streamPlateActiveIdRef = useRef<number>(0);
  const autoPlateReturnTimerRef = useRef<number | null>(null);
  const plateBusyRef = useRef<boolean>(false);
  const [focusBodyTrigger, setFocusBodyTrigger] = useState<{ bodyId: number; seq: number } | null>(null);
  const [twitchTakeoverActive, setTwitchTakeoverActive] = useState<boolean>(false);

  // Post-Scan FIFO Auto-Snapshot Queue:
  // Zero auto-snaps fire before the Honk OR while actively scanning in FSS!
  // Notable scans, arrival exotic stars, and personal records queue cleanly and drain 1-by-1
  // once scanning completes (FSSAllBodiesFound, FssModeExited, or star-only FSSDiscoveryScan).
  type QueuedAutoSnap = {
    systemAddress: number;
    bodyId: number | null;
    reasonHint?: string;
    recordBadge?: { key: string; title: string; value: string };
    dipFromGalaxy?: boolean;
  };
  const honkedSystemsRef = useRef<Set<number>>(new Set());
  const scanCompleteSystemsRef = useRef<Set<number>>(new Set());
  const autoSnappedBodiesRef = useRef<Set<string>>(new Set());
  const [scanCompleteTick, setScanCompleteTick] = useState<number>(0);
  const returnToGalaxyWhenQueueEmptyRef = useRef<boolean>(false);
  const pendingAutoSnapQueueRef = useRef<QueuedAutoSnap[]>([]);
  const postHonkSnapTimerRef = useRef<number | null>(null);
  const liveStatusRef = useRef<ShipTelemetryBundle['liveStatus'] | null>(null);
  liveStatusRef.current = shipTelemetry?.liveStatus ?? null;
  const loadoutRef = useRef<ShipTelemetryBundle['loadout'] | null>(null);
  loadoutRef.current = shipTelemetry?.loadout ?? null;
  const [directorSidebarReq, setDirectorSidebarReq] = useState<{
    tab: 'dossier' | 'survey' | 'astro' | 'genesis';
    ruleName: string;
    seq: number;
  } | null>(null);
  const [lastDirectorTrace, setLastDirectorTrace] = useState<DirectorExecutionTrace | null>(null);
  const [galaxyReturnSeconds, setGalaxyReturnSeconds] = useState<number | null>(null);
  const [simulatedStations, setSimulatedStations] = useState<{ systemAddress: number; stations: StationRecord[] } | null>(null);
  const simulatedStationsTimerRef = useRef<number | null>(null);
  const [simulatedTransitDistLs, setSimulatedTransitDistLs] = useState<number | null>(null);
  const simulatedTransitDistTimerRef = useRef<number | null>(null);

  // Refs for live SignalR closures
  const settingsRef = useRef<AppSettings | null>(null);
  settingsRef.current = settings;
  const streamModeRef = useRef<boolean>(urlForcesStreamMode);
  streamModeRef.current = urlForcesStreamMode || (settings?.streamMode ?? false);
  const systemsRef = useRef<StarSystemSummary[]>([]);
  systemsRef.current = systems;
  const selectedAddressRef = useRef<number | null>(null);
  selectedAddressRef.current = selectedAddress;
  const selectedDetailAddressRef = useRef<number | null>(null);
  selectedDetailAddressRef.current = selectedDetail?.system.systemAddress ?? null;
  const selectedDetailRef = useRef<StarSystemDetail | null>(null);
  selectedDetailRef.current = selectedDetail;
  const modeRef = useRef<'galaxy' | 'system' | 'archive' | 'ship' | 'atlas'>('galaxy');
  modeRef.current = mode;
  const systemSubViewRef = useRef<'schematic' | 'orrery'>('orrery');
  systemSubViewRef.current = systemSubView;
  const selectedBodyIdRef = useRef<number | null>(null);
  selectedBodyIdRef.current = selectedBodyId;
  const showOverviewRef = useRef<boolean>(false);
  showOverviewRef.current = showOverview;
  const surfaceEngagedRef = useRef<boolean>(false);
  surfaceEngagedRef.current = !!shipTelemetry?.liveStatus?.surfaceEngaged;
  const [spotCheckZoom, setSpotCheckZoom] = useState<boolean>(() => {
    if (urlForcesStreamMode) return false;
    try {
      return localStorage.getItem('cepheus_spot_check_zoom_v1') === '1';
    } catch {
      return false;
    }
  });
  const spotCheckZoomRef = useRef<boolean>(false);
  spotCheckZoomRef.current = !streamModeRef.current && spotCheckZoom;
  useEffect(() => {
    if (urlForcesStreamMode) return;
    const syncSpotCheck = () => {
      try {
        setSpotCheckZoom(localStorage.getItem('cepheus_spot_check_zoom_v1') === '1');
      } catch {
        // ignore
      }
    };
    window.addEventListener('cepheus-spot-check-zoom-changed', syncSpotCheck);
    window.addEventListener('storage', syncSpotCheck);
    return () => {
      window.removeEventListener('cepheus-spot-check-zoom-changed', syncSpotCheck);
      window.removeEventListener('storage', syncSpotCheck);
    };
  }, []);
  const highValueHoldUntilRef = useRef<number>(0);
  const savedViewBeforeTakeoverRef = useRef<{
    mode: 'galaxy' | 'system' | 'archive' | 'ship' | 'atlas';
    systemSubView: 'schematic' | 'orrery';
    selectedAddress: number | null;
    selectedBodyId: number | null;
    showOverview: boolean;
  } | null>(null);
  const fssCompleteReturnTimerRef = useRef<number | null>(null);
  const galaxyReturnIntervalRef = useRef<number | null>(null);
  const systemsRefreshTimerRef = useRef<number | null>(null);
  const detailRefreshTimerRef = useRef<number | null>(null);
  const detailReqSeqRef = useRef<number>(0);
  const twitchReturnTimerRef = useRef<number | null>(null);

  const cancelGalaxyReturnCountdown = useCallback(() => {
    if (fssCompleteReturnTimerRef.current) {
      window.clearTimeout(fssCompleteReturnTimerRef.current);
      fssCompleteReturnTimerRef.current = null;
    }
    if (galaxyReturnIntervalRef.current) {
      window.clearInterval(galaxyReturnIntervalRef.current);
      galaxyReturnIntervalRef.current = null;
    }
    setGalaxyReturnSeconds(null);
  }, []);

  const startGalaxyReturnCountdown = useCallback((seconds = 7) => {
    if (surfaceEngagedRef.current) return;
    cancelGalaxyReturnCountdown();
    setGalaxyReturnSeconds(seconds);
    let left = seconds;
    let queueWaitTicks = 0;
    galaxyReturnIntervalRef.current = window.setInterval(() => {
      if (surfaceEngagedRef.current) {
        cancelGalaxyReturnCountdown();
        return;
      }
      // Pause countdown ONLY while a Telemetry Plate is actively capturing (never freeze on guiFocus!)
      if (plateBusyRef.current) {
        queueWaitTicks = 0;
        return;
      }
      if (pendingAutoSnapQueueRef.current.length > 0) {
        // Actively kick the auto-snap queue if nothing is currently scheduled to drain it
        if (!postHonkSnapTimerRef.current) {
          const curAddr = selectedAddressRef.current;
          if (curAddr !== null) {
            pendingAutoSnapQueueRef.current = pendingAutoSnapQueueRef.current.filter(
              x => x.systemAddress === curAddr
            );
          }
          if (pendingAutoSnapQueueRef.current.length > 0) {
            flushNextAutoSnapRef.current(curAddr ?? undefined, 0, {
              assumeExitedFss: liveStatusRef.current?.guiFocus !== 9,
              assumeExitedDss: liveStatusRef.current?.guiFocus !== 10
            });
          }
        }
        queueWaitTicks += 1;
        // Safety valve: if the queue still hasn't triggered a plate after 4s, stop holding the countdown!
        if (pendingAutoSnapQueueRef.current.length > 0 && queueWaitTicks < 4) {
          return;
        }
      }
      queueWaitTicks = 0;
      left -= 1;
      if (left <= 0) {
        cancelGalaxyReturnCountdown();
        setMode('galaxy');
        setBookmarkTrigger(prev => ({ kind: 'ship', seq: (prev?.seq ?? 0) + 1 }));
      } else {
        setGalaxyReturnSeconds(left);
      }
    }, 1000);
  }, [cancelGalaxyReturnCountdown]);

  // Monotonic sequence-guarded detail fetch so out-of-order HTTP responses during rapid FSS scans
  // can NEVER overwrite newer 21/21 state with a stale 20/21 response!
  const fetchSelectedDetailSafe = useCallback(async (address: number) => {
    const reqId = ++detailReqSeqRef.current;
    try {
      const det = await api.getSystemDetail(address);
      if (det && (det.system.isHonked || det.system.bodyCount > 0 || det.system.allBodiesFound)) {
        honkedSystemsRef.current.add(det.system.systemAddress);
      }
      if (det && det.system.allBodiesFound) {
        if (!scanCompleteSystemsRef.current.has(det.system.systemAddress)) {
          scanCompleteSystemsRef.current.add(det.system.systemAddress);
          setScanCompleteTick(t => t + 1);
        }
      }
      if (reqId === detailReqSeqRef.current && selectedAddressRef.current === address) {
        setSelectedDetail(det);
      }
      return det;
    } catch {
      return null;
    }
  }, []);

  const scheduleDetailRefresh = useCallback((address: number, immediate = false) => {
    if (detailRefreshTimerRef.current) {
      window.clearTimeout(detailRefreshTimerRef.current);
      detailRefreshTimerRef.current = null;
    }
    if (immediate) {
      void fetchSelectedDetailSafe(address);
      return;
    }
    detailRefreshTimerRef.current = window.setTimeout(() => {
      detailRefreshTimerRef.current = null;
      if (selectedAddressRef.current === address) {
        void fetchSelectedDetailSafe(address);
      }
    }, 90);
  }, [fetchSelectedDetailSafe]);

  const scheduleSystemsRefresh = useCallback(() => {
    if (systemsRefreshTimerRef.current) return;
    systemsRefreshTimerRef.current = window.setTimeout(() => {
      systemsRefreshTimerRef.current = null;
      void api.getSystems().then(setSystems).catch(() => {});
    }, 350);
  }, []);

  // Snapshot the commander's exact current view before a temporary takeover (Proximity Alert or Twitch command).
  // Preserves the original pre-takeover view if back-to-back takeovers fire before restore completes.
  const captureViewBeforeTakeover = useCallback(() => {
    setTwitchTakeoverActive(true);
    if (savedViewBeforeTakeoverRef.current !== null) return;
    savedViewBeforeTakeoverRef.current = {
      mode: modeRef.current,
      systemSubView: systemSubViewRef.current,
      selectedAddress: selectedAddressRef.current,
      selectedBodyId: selectedBodyIdRef.current,
      showOverview: showOverviewRef.current
    };
  }, []);

  const restoreViewAfterTakeover = useCallback(() => {
    setTwitchTakeoverActive(false);
    setReplayActive(false);
    setReplayScope(null);
    const saved = savedViewBeforeTakeoverRef.current;
    savedViewBeforeTakeoverRef.current = null;
    if (!saved) {
      setMode('galaxy');
      setBookmarkTrigger(prev => ({ kind: 'ship', seq: (prev?.seq ?? 0) + 1 }));
      return;
    }

    setSystemSubView(saved.systemSubView);
    setShowOverview(saved.showOverview);
    setMode(saved.mode);

    if (saved.selectedAddress !== null && saved.selectedAddress !== selectedAddressRef.current) {
      setSelectedAddress(saved.selectedAddress);
      void fetchSelectedDetailSafe(saved.selectedAddress).then(det => {
        if (det && saved.selectedBodyId !== null) {
          setSelectedBodyId(saved.selectedBodyId);
        }
      });
    } else if (saved.selectedBodyId !== null) {
      setSelectedBodyId(saved.selectedBodyId);
    }

    if (saved.mode === 'galaxy') {
      setBookmarkTrigger(prev => ({ kind: 'ship', seq: (prev?.seq ?? 0) + 1 }));
    }
  }, [fetchSelectedDetailSafe]);

  // Keep backend Twitch bot aware of the active UI tab & Archive simulated system
  // so viewer !bodies / !body / !terra commands inspect the Archive system in-place instead of yanking back to ship!
  // When Twitch "Stream View Only" is active, only the Stream View reports its active state so desktop browsing never confuses chat.
  useEffect(() => {
    const isStreamClient = urlForcesStreamMode || (settings?.streamMode ?? false);
    if (settings?.twitch.streamViewOnly && !isStreamClient) return;
    const det = mode === 'archive' ? archiveActiveDetail : null;
    void api.reportActiveView({
      mode,
      systemAddress: det?.system.systemAddress ?? null,
      systemName: det?.system.name ?? null,
      systemDisplayName: det?.system.displayName ?? null,
      totalEstimatedValue: det?.system.totalEstimatedValue ?? 0,
      bodies: det
        ? det.bodies.map(b => ({
            bodyId: b.bodyId,
            name: b.name,
            displayName: b.displayName,
            displaySuffix: b.displaySuffix,
            category: b.category,
            subType: b.subType,
            terraformState: b.terraformState,
            estimatedCurrentValue: b.estimatedCurrentValue,
            estimatedPotentialDssValue: b.estimatedPotentialDssValue,
            isHighValue: b.isHighValue,
            isMappedByCmdr: b.isMappedByCmdr
          }))
        : []
    });
  }, [mode, archiveActiveDetail, settings?.twitch.streamViewOnly, settings?.streamMode, urlForcesStreamMode]);

  const loadBootstrap = useCallback(async () => {
    const data = await api.bootstrap();
    setServerUrl(data.serverUrl || window.location.origin);
    setSettings(data.settings);
    if (data.settings.graphics) {
      applyServerGraphicsPrefs(data.settings.graphics);
    } else if (!urlForcesStreamMode) {
      // Seed backend SQLite & OBS Stream View from Desktop's existing Graphics preferences on first sync
      void api.saveSettings({ ...data.settings, graphics: loadGraphicsPrefs() }).catch(() => {});
    }
    setHasEdsmApiKey(data.hasEdsmApiKey);
    setCommander(data.commander);
    setShipTelemetry(data.shipTelemetry);
    setAtlas(data.atlas);
    setTwitchStatus(data.twitchStatus);
    if (data.twitchControl) setTwitchControl(data.twitchControl);
    setDiscordStatus(data.discordStatus);
    if (data.eddnStatus) {
      setEddnStatus(data.eddnStatus);
      lastEddnCountsRef.current = { rx: data.eddnStatus.rxProcessed, tx: data.eddnStatus.txSent };
      if (data.eddnStatus.recentBlips?.length) setEddnBlips(data.eddnStatus.recentBlips.slice(0, 30));
    }
    if (data.integrityReport) setIntegrityReport(data.integrityReport);
    if (!data.settings.showBootSplash || urlSkipsSplash) setShowBootSplash(false);
    setStats(data.stats);
    setSystems(data.systems);
    setEdsmAnchors(data.edsmAnchors ?? []);
    if (data.spanshRadar) setSpanshRadar(data.spanshRadar);
    setJumpHistory(data.jumpHistory);
    setImportProgress(data.importProgress);
    if (data.edsmBulkProgress) setEdsmBulkProgress(data.edsmBulkProgress);
    if (data.edsmRateLimit) setEdsmRateLimit(data.edsmRateLimit);

    if (data.commander.currentSystemAddress && selectedAddressRef.current === null) {
      setSelectedAddress(data.commander.currentSystemAddress);
      try {
        const det = await api.getSystemDetail(data.commander.currentSystemAddress);
        setSelectedDetail(det);
        setNotesDraft(det.system.notes ?? '');
        setShowOverview(true);
      } catch {}
    }
    setLoading(false);
  }, []);

  const selectSystemByAddress = useCallback(async (address: number, flyTo = true, openMap = false, bodyId?: number) => {
    if (selectedAddressRef.current !== address) {
      setTrilaterateMsg(null);
    }
    setSelectedSpanshStar(null);
    setSelectedAddress(address);
    // Switch to System Map & target body IMMEDIATELY before awaiting HTTP detail fetch so a concurrent
    // SystemsUpdated / PreemptiveEdsmArrival refresh can NEVER race-cancel OpenSystemMap!
    if (openMap) setMode('system');
    if (bodyId !== undefined) setSelectedBodyId(bodyId);

    const sys = systemsRef.current.find(s => s.systemAddress === address);
    if (sys && flyTo) {
      setFocusTrigger(prev => ({ x: sys.x, y: sys.y, z: sys.z, dist: 88, seq: (prev?.seq ?? 0) + 1 }));
    }

    const reqId = ++detailReqSeqRef.current;
    // Only engage the full-screen loading stinger when switching to a genuinely NEW system map
    // (never during live in-system refreshes, FSS body scans, or fast honks on the active system!)
    const isFreshSystemMapLoad = openMap && selectedDetailAddressRef.current !== address;
    if (isFreshSystemMapLoad) {
      pendingSystemLoadsRef.current += 1;
      setSystemLoadingName(sys?.displayName ?? 'DEEP SPACE SYSTEM');
    }
    try {
      const det = await api.getSystemDetail(address);
      if (reqId !== detailReqSeqRef.current) return;
      setSelectedDetail(det);
      setNotesDraft(det.system.notes ?? '');
      setShowOverview(true);
      if (bodyId !== undefined) {
        setSelectedBodyId(bodyId);
      } else if (
        selectedAddressRef.current === address &&
        selectedBodyIdRef.current !== null &&
        det.bodies.some(b => b.bodyId === selectedBodyIdRef.current)
      ) {
        // Keep the currently selected body in this same system so refreshes never yank camera back to Star A!
      } else {
        const preferred = det.bodies.find(b => b.terraformState) ?? det.bodies.find(b => b.category !== 'Barycenter') ?? det.bodies[0];
        setSelectedBodyId(preferred?.bodyId ?? null);
      }
      if (openMap) setMode('system');

      // Auto-check & permanently cache EDSM lock status once if this system has never been checked yet
      // (already-cached Green systems require 0 API calls!)
      if (det.system.edsmKnown === null && settingsRef.current?.edsm.publicLookupsEnabled) {
        setQueryingSystems(prev => {
          const next = new Set(prev);
          next.add(address);
          return next;
        });
        void api.checkSystemEdsm(address).then(res => {
          if (res.detail && selectedAddressRef.current === address && reqId === detailReqSeqRef.current) {
            setSelectedDetail(res.detail);
          }
          void api.getSystems().then(setSystems).catch(() => {});
        }).catch(() => {}).finally(() => {
          setQueryingSystems(prev => {
            const next = new Set(prev);
            next.delete(address);
            return next;
          });
        });
      }
    } catch {
      // Unvisited NavRoute waypoint not yet in StarSystems table
      setSelectedDetail(null);
      setShowOverview(true);
    } finally {
      if (isFreshSystemMapLoad) {
        pendingSystemLoadsRef.current = Math.max(0, pendingSystemLoadsRef.current - 1);
        if (pendingSystemLoadsRef.current === 0) {
          setSystemLoadingName(null);
        }
      }
    }
  }, []);

  // =========================================================================
  // DIRECTOR AUTOMATION RULES ENGINE (Customizable WHEN -> IF -> THEN scripts)
  // =========================================================================
  const executeDirectorActionRef = useRef<
    (
      action: DirectorActionId,
      opts: {
        systemAddress?: number;
        bodyId?: number | null;
        bodyLabel?: string | null;
        ruleId: string;
        ruleName: string;
        trigger: DirectorTriggerId;
        isTest?: boolean;
      }
    ) => void
  >(() => {});

  executeDirectorActionRef.current = (action, opts) => {
    setLastDirectorTrace({
      timestampIso: new Date().toISOString(),
      trigger: opts.trigger,
      ruleId: opts.ruleId,
      ruleName: opts.ruleName,
      action,
      bodyLabel: opts.bodyLabel ?? null,
      isTest: opts.isTest
    });

    if (action === 'yield_to_others') return;

    const ensureSystemOrrery = (focusBodyId?: number | null) => {
      cancelGalaxyReturnCountdown();
      setSystemSubView('orrery');
      const addr = opts.systemAddress ?? selectedAddressRef.current;
      if (addr && selectedDetailRef.current?.system.systemAddress !== addr) {
        void selectSystemByAddress(addr, false, true, focusBodyId ?? undefined);
      } else {
        setMode('system');
      }
      if (focusBodyId !== null && focusBodyId !== undefined) {
        setSelectedBodyId(focusBodyId);
        setFocusBodyTrigger(prev => ({ bodyId: focusBodyId, seq: (prev?.seq ?? 0) + 1 }));
      }
    };

    const switchSidebar = (tab: 'dossier' | 'survey' | 'astro' | 'genesis') => {
      setDirectorSidebarReq(prev => ({
        tab,
        ruleName: opts.ruleName,
        seq: (prev?.seq ?? 0) + 1
      }));
    };

    switch (action) {
      case 'open_orrery_dossier':
        ensureSystemOrrery(opts.bodyId ?? null);
        switchSidebar('dossier');
        break;
      case 'open_orrery_survey':
        ensureSystemOrrery(null);
        switchSidebar('survey');
        break;
      case 'open_orrery_astro':
        ensureSystemOrrery(null);
        switchSidebar('astro');
        break;
      case 'open_orrery_genesis':
        ensureSystemOrrery(null);
        switchSidebar('genesis');
        break;
      case 'sidebar_dossier':
        if (opts.bodyId !== null && opts.bodyId !== undefined) {
          setSelectedBodyId(opts.bodyId);
        }
        switchSidebar('dossier');
        break;
      case 'sidebar_survey':
        switchSidebar('survey');
        break;
      case 'sidebar_astro':
        switchSidebar('astro');
        break;
      case 'sidebar_genesis':
        switchSidebar('genesis');
        break;
      case 'return_to_galaxy':
        cancelGalaxyReturnCountdown();
        setMode('galaxy');
        break;
      case 'return_to_galaxy_7s':
        startGalaxyReturnCountdown(7);
        break;
      case 'flush_auto_snap_plates':
        flushNextAutoSnapRef.current(opts.systemAddress ?? selectedAddressRef.current ?? undefined, 120, {
          forceBypassDssWait: true
        });
        break;
    }
  };

  // =========================================================================
  // UNIFIED AUTO-SNAP QUEUE (Deduplicates per body & waits for planet DSS)
  // =========================================================================
  const hasPendingRecommendedPlanetDssRef = useRef<
    (
      systemAddress: number,
      opts?: { justMappedBodyId?: number | null; serverUnmappedHighValue?: number; ignoreWaitSetting?: boolean }
    ) => boolean
  >(() => false);

  hasPendingRecommendedPlanetDssRef.current = (systemAddress, opts = {}) => {
    const curSettings = settingsRef.current;
    if (!opts.ignoreWaitSetting && curSettings?.autoDirector.autoSnapWaitForPlanetDss === false) return false;
    if (typeof opts.serverUnmappedHighValue === 'number' && opts.serverUnmappedHighValue === 0) {
      return false;
    }
    const det = selectedDetailRef.current;
    if (det && det.system.systemAddress === systemAddress) {
      const effectiveBodies =
        opts.justMappedBodyId !== null && opts.justMappedBodyId !== undefined
          ? det.bodies.map(b =>
              b.bodyId === opts.justMappedBodyId ? { ...b, isMappedByCmdr: true } : b
            )
          : det.bodies;
      // planOptimalDssRoute strictly checks recommended (worthwhile!) planets and excludes too-far skipped worlds & rings
      const plan = planOptimalDssRoute(effectiveBodies, null, loadoutRef.current ?? null, {
        maxNonScoHaulLs: curSettings?.autoDirector.maxNonScoHaulLs ?? 50000,
        minCreditsPerMinute: curSettings?.autoDirector.minDssCreditsPerMinute ?? 400000
      });
      return plan.recommended.length > 0;
    }
    return typeof opts.serverUnmappedHighValue === 'number' && opts.serverUnmappedHighValue > 0;
  };

  const flushNextAutoSnapRef = useRef<
    (
      targetAddr?: number,
      delayMs?: number,
      opts?: {
        forceBypassDssWait?: boolean;
        assumeExitedFss?: boolean;
        assumeExitedDss?: boolean;
        justMappedBodyId?: number | null;
        serverUnmappedHighValue?: number;
      }
    ) => void
  >(() => {});

  flushNextAutoSnapRef.current = (targetAddr, delayMs = 250, opts = {}) => {
    if (urlForcesStreamMode) return;
    if (postHonkSnapTimerRef.current) {
      window.clearTimeout(postHonkSnapTimerRef.current);
      postHonkSnapTimerRef.current = null;
    }
    const run = async () => {
      postHonkSnapTimerRef.current = null;
      if (plateBusyRef.current) return;
      const gf = liveStatusRef.current?.guiFocus;
      if (gf === 9 && !opts.assumeExitedFss) return; // Never interrupt active FSS scanning!
      if (gf === 10 && !opts.forceBypassDssWait && !opts.assumeExitedDss) return; // Never interrupt active DSS probe mode!

      const q = pendingAutoSnapQueueRef.current;
      const snapPolicy = resolveAutoSnapPolicy(settingsRef.current?.autoDirector);
      let cachedDet = selectedDetailRef.current;
      while (q.length > 0) {
        const next = q[0];
        if (targetAddr !== undefined && next.systemAddress !== targetAddr) {
          q.shift();
          continue;
        }
        if (
          !honkedSystemsRef.current.has(next.systemAddress) ||
          !scanCompleteSystemsRef.current.has(next.systemAddress)
        ) {
          return; // Wait until the system is honked AND FSS finishes!
        }
        if (
          !opts.forceBypassDssWait &&
          hasPendingRecommendedPlanetDssRef.current(next.systemAddress, opts)
        ) {
          return; // Hold plates cleanly until all recommended planets on the DSS route are mapped!
        }

        q.shift();
        const snapKey = `${next.systemAddress}:${next.bodyId ?? 'sys'}`;
        if (autoSnappedBodiesRef.current.has(snapKey)) {
          continue;
        }

        // Pre-dip / pre-snap policy gate: evaluate the body + system phenomena BEFORE dipping
        // out of Galaxy View so routine Neutron Stars / White Dwarfs (in UNIQUE or OFF mode)
        // never cause a pointless Galaxy -> Orrery -> Galaxy screen flicker!
        if (next.bodyId !== null && !next.recordBadge) {
          const needsFreshFetch =
            !cachedDet ||
            cachedDet.system.systemAddress !== next.systemAddress ||
            !cachedDet.bodies.some(x => x.bodyId === next.bodyId);
          if (needsFreshFetch) {
            try {
              cachedDet = await api.getSystemDetail(next.systemAddress);
            } catch {
              cachedDet = null;
            }
          }
          if (cachedDet && cachedDet.system.systemAddress === next.systemAddress) {
            const candidate = cachedDet.bodies.find(x => x.bodyId === next.bodyId);
            if (candidate) {
              const policyEval = evaluateBodyAutoSnapPolicy(candidate, cachedDet.bodies, snapPolicy, {
                reasonHint: next.reasonHint
              });
              if (!policyEval.allowed) {
                const phenomena = detectAstrophysicalInteractions(cachedDet.bodies);
                const hasAllowedPhenomenon = phenomena.some(p => {
                  const lead = p.primaryBody ?? candidate;
                  return shouldAutoSnapPhenomenon(p.kind, p.autoSnap, lead, snapPolicy);
                });
                if (!hasAllowedPhenomenon) {
                  autoSnappedBodiesRef.current.add(snapKey);
                  continue;
                }
              }
            }
          }
        }

        autoSnappedBodiesRef.current.add(snapKey);

        const shouldDip = !!next.dipFromGalaxy && modeRef.current === 'galaxy';
        if (shouldDip) {
          returnToGalaxyWhenQueueEmptyRef.current = true;
          if (autoPlateReturnTimerRef.current) {
            window.clearTimeout(autoPlateReturnTimerRef.current);
            autoPlateReturnTimerRef.current = null;
          }
          selectedAddressRef.current = next.systemAddress;
          setSystemSubView('orrery');
          void selectSystemByAddress(next.systemAddress, false, true, next.bodyId ?? undefined);
        }
        if (shouldDip || (modeRef.current === 'system' && systemSubViewRef.current === 'orrery')) {
          setAutoSnapshotTrigger(prev => ({
            systemAddress: next.systemAddress,
            bodyId: next.bodyId,
            reasonHint: next.reasonHint,
            recordBadge: next.recordBadge,
            returnToGalaxyAfter: shouldDip || undefined,
            seq: (prev?.seq ?? 0) + 1
          }));
          return;
        }
      }
      // If every queued item was skipped (e.g. routine White Dwarf / Neutron under UNIQUE mode)
      // and a ReturnToGalaxy command was waiting for the queue to drain, honor it immediately!
      if (
        q.length === 0 &&
        returnToGalaxyWhenQueueEmptyRef.current &&
        !plateBusyRef.current &&
        modeRef.current === 'system'
      ) {
        returnToGalaxyWhenQueueEmptyRef.current = false;
        const ls = liveStatusRef.current;
        const busyNow = (ls?.guiFocus === 9 && !opts.assumeExitedFss) || (ls?.guiFocus === 10 && !opts.assumeExitedDss) || !!ls?.surfaceEngaged;
        if (!busyNow) {
          cancelGalaxyReturnCountdown();
          setMode('galaxy');
        }
      }
    };
    if (delayMs > 0) {
      postHonkSnapTimerRef.current = window.setTimeout(() => {
        void run();
      }, delayMs);
    } else {
      void run();
    }
  };

  const enqueueAutoSnapRef = useRef<(item: QueuedAutoSnap, settleDelayMs?: number) => void>(() => {});

  enqueueAutoSnapRef.current = (item, settleDelayMs = 260) => {
    if (urlForcesStreamMode) return;
    if (!resolveAutoSnapPolicy(settingsRef.current?.autoDirector).enabled) return;
    const snapKey = `${item.systemAddress}:${item.bodyId ?? 'sys'}`;
    const q = pendingAutoSnapQueueRef.current;
    // Deduplicate & merge by (systemAddress, bodyId): if a PersonalRecord arrives for a body
    // already waiting in the queue, upgrade that single entry in place rather than snapping twice!
    const existing = q.find(x => x.systemAddress === item.systemAddress && x.bodyId === item.bodyId);
    if (existing) {
      if (item.recordBadge) {
        existing.recordBadge = item.recordBadge;
      }
      if (item.reasonHint) {
        existing.reasonHint = item.reasonHint;
      }
      if (item.dipFromGalaxy) {
        existing.dipFromGalaxy = true;
      }
    } else if (!autoSnappedBodiesRef.current.has(snapKey) && q.length < 64) {
      q.push(item);
    } else {
      return;
    }

    if (
      honkedSystemsRef.current.has(item.systemAddress) &&
      scanCompleteSystemsRef.current.has(item.systemAddress) &&
      liveStatusRef.current?.guiFocus !== 9 &&
      liveStatusRef.current?.guiFocus !== 10 &&
      !plateBusyRef.current
    ) {
      flushNextAutoSnapRef.current(item.systemAddress, settleDelayMs);
    }
  };

  const runDirectorRulesRef = useRef<
    (
      trigger: DirectorTriggerId,
      opts?: {
        systemAddress?: number;
        bodyId?: number | null;
        bodyName?: string | null;
        payload?: Record<string, any>;
      }
    ) => { matchedRules: DirectorAutomationRule[]; actions: DirectorActionId[]; yielded: boolean }
  >(() => ({ matchedRules: [], actions: [], yielded: false }));

  runDirectorRulesRef.current = (trigger, opts = {}) => {
    const curSettings = settingsRef.current;
    if (curSettings?.autoDirector.automationRulesEnabled === false) {
      return { matchedRules: [], actions: [], yielded: false };
    }

    const rules = resolveDirectorRules(curSettings?.autoDirector);
    const det = selectedDetailRef.current;
    const p = opts.payload ?? {};

    // Resolve target bodyId cleanly from event, Status.json BodyName, or currently selected body
    let resolvedBodyId: number | null =
      opts.bodyId !== undefined && opts.bodyId !== null
        ? opts.bodyId
        : typeof p.bodyId === 'number'
          ? p.bodyId
          : null;

    if (resolvedBodyId === null && det) {
      const lookupName = (opts.bodyName ?? liveStatusRef.current?.bodyName ?? '').trim().toLowerCase();
      if (lookupName) {
        const byName = det.bodies.find(
          b =>
            b.name.toLowerCase() === lookupName ||
            (b.displayName ?? '').toLowerCase() === lookupName
        );
        if (byName) resolvedBodyId = byName.bodyId;
      }
    }
    if (resolvedBodyId === null && trigger === 'dss_entered') {
      resolvedBodyId = selectedBodyIdRef.current;
    }

    const targetBody =
      det && resolvedBodyId !== null
        ? det.bodies.find(b => b.bodyId === resolvedBodyId) ?? null
        : null;

    // Build live system evaluation context (same survey/ring/genesis/astro logic as the 4 sidebar tabs!)
    let hasSurveyTargets = typeof p.unmappedHighValue === 'number' && p.unmappedHighValue > 0;
    let hasAstroPhenomena = false;
    let hasGenesisCandidates = false;
    let isStarOnly = Boolean(p.isStarOnly);

    if (det && (!opts.systemAddress || det.system.systemAddress === opts.systemAddress)) {
      // If SAAScanComplete or DssModeExited just fired for resolvedBodyId, treat that body as mapped in our fresh check
      const effectiveBodies =
        (trigger === 'dss_scan_complete' || (trigger === 'dss_exited' && p.unmappedHighValue === 0)) &&
        resolvedBodyId !== null
          ? det.bodies.map(b =>
              b.bodyId === resolvedBodyId ? { ...b, isMappedByCmdr: true } : b
            )
          : det.bodies;

      const dssPlan = planOptimalDssRoute(effectiveBodies, null, loadoutRef.current ?? null, {
        maxNonScoHaulLs: curSettings?.autoDirector.maxNonScoHaulLs ?? 50000,
        minCreditsPerMinute: curSettings?.autoDirector.minDssCreditsPerMinute ?? 400000
      });
      const recommendedIds = new Set(dssPlan.recommended.map(stop => stop.body.bodyId));
      // Only require ring probes on worthwhile DSS-recommended worlds (or already-mapped high-value worlds)!
      // Skipped far-away worlds, ordinary ringed giants/landables & Genesis ring boosters never force SURVEY!
      const pendingRings = effectiveBodies.filter(b => {
        if (b.category !== 'Planet') return false;
        const isDssWorld =
          recommendedIds.has(b.bodyId) ||
          (b.isMappedByCmdr &&
            (b.isHighValue ||
              (!!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable')));
        if (!isDssWorld) return false;
        const tr = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
        return tr.length > 0 && !tr.every(r => !!r.isMapped);
      }).length;
      const genesis = computeGenesisForecast({
        systemName: det.system.displayName || det.system.name || 'UNKNOWN',
        bodies: effectiveBodies,
        bodyCount: det.system.bodyCount,
        scannedBodyCount: det.system.scannedBodyCount,
        isHonked: det.system.isHonked || det.system.bodyCount > 0 || det.system.allBodiesFound,
        allBodiesFound: det.system.allBodiesFound || trigger === 'fss_all_bodies_found',
        dataSource: 'local'
      });

      // Use the exact DSS route planner (respecting maxNonScoHaulLs & minCreditsPerMinute) so skipped
      // far-away planets do NOT falsely trigger SURVEY or block return-to-Galaxy!
      hasSurveyTargets = dssPlan.recommended.length > 0 || pendingRings > 0;
      hasGenesisCandidates = genesis.candidates.length > 0;
      hasAstroPhenomena = detectAstrophysicalInteractions(effectiveBodies).length > 0;
      if (!isStarOnly) {
        isStarOnly =
          (det.system.allBodiesFound || trigger === 'fss_all_bodies_found') &&
          !effectiveBodies.some(b => b.category === 'Planet');
      }
    }

    const targetIsHighValue =
      Boolean(p.isHighValue) ||
      Boolean(targetBody && (targetBody.isHighValue || !!targetBody.terraformState));

    const ctx: DirectorEvalContext = {
      isStreamMode: streamModeRef.current,
      hasSurveyTargets,
      hasAstroPhenomena,
      hasGenesisCandidates,
      targetIsHighValue,
      isStarOnly
    };

    const result = evaluateDirectorRules(rules, trigger, ctx);
    for (const rule of result.matchedRules) {
      executeDirectorActionRef.current(rule.action, {
        systemAddress: opts.systemAddress ?? det?.system.systemAddress,
        bodyId: resolvedBodyId,
        bodyLabel: targetBody?.displayName ?? opts.bodyName ?? null,
        ruleId: rule.id,
        ruleName: rule.name,
        trigger
      });
    }

    return result;
  };

  // Bootstrap + SignalR connection
  useEffect(() => {
    void loadBootstrap();

    const hub = createTerminalHubConnection({
      onConnectionState: setConnected,
      onImportProgress: prog => {
        setImportProgress(prog);
        if (!prog.isImporting) {
          void loadBootstrap();
        }
      },
      onCommanderUpdated: snap => setCommander(snap),
      onShipTelemetryUpdated: bundle => setShipTelemetry(bundle),
      onTwitchStatusUpdated: st => setTwitchStatus(st),
      onTwitchControlUpdated: ctrl => setTwitchControl(ctrl),
      onDiscordStatusUpdated: st => setDiscordStatus(st),
      onEddnStatusUpdated: st => {
        if (st.rxProcessed > lastEddnCountsRef.current.rx) {
          setEddnRxFlash(true);
          window.setTimeout(() => setEddnRxFlash(false), 450);
        }
        if (st.txSent > lastEddnCountsRef.current.tx) {
          setEddnTxFlash(true);
          window.setTimeout(() => setEddnTxFlash(false), 650);
        }
        lastEddnCountsRef.current = { rx: st.rxProcessed, tx: st.txSent };
        setEddnStatus(st);
      },
      onEddnBlip: blip => {
        setEddnRxFlash(true);
        window.setTimeout(() => setEddnRxFlash(false), 450);
        setEddnBlips(prev => {
          const cutoff = Date.now() - 35_000;
          const fresh = prev.filter(b => new Date(b.timestampUtc).getTime() > cutoff);
          return [blip, ...fresh].slice(0, 40);
        });
      },
      onIntegrityReportUpdated: rep => setIntegrityReport(rep),
      onEdsmBulkProgress: prog => {
        setEdsmBulkProgress(prog);
        if (!prog.isRunning && (prog.phase === 'Completed' || prog.phase === 'Cancelled')) {
          scheduleSystemsRefresh();
          if (selectedAddressRef.current) {
            scheduleDetailRefresh(selectedAddressRef.current, true);
          }
        }
      },
      onEdsmRateLimitUpdated: snap => setEdsmRateLimit(snap),
      onEdsmAnchorsUpdated: anchors => setEdsmAnchors(anchors),
      onSpanshRadarUpdated: snap => setSpanshRadar(snap),
      onSystemsUpdated: () => {
        scheduleSystemsRefresh();
        if (selectedAddressRef.current) {
          scheduleDetailRefresh(selectedAddressRef.current, false);
        }
      },
      onAtlasUpdated: () => {
        void api.getAtlas().then(setAtlas).catch(() => {});
      },
      onSettingsUpdated: s => {
        setSettings(s);
        if (s.graphics) {
          applyServerGraphicsPrefs(s.graphics);
        }
      },
      onLiveEvent: ev => {
        const curSettings = settingsRef.current;
        if (ev.audioKey && curSettings) {
          audioEngine.triggerEvent(ev.audioKey, curSettings.audio);
        }

        if (ev.type === 'FuelUpdate') {
          const p = ev.payload ?? {};
          if (typeof p.fuelLevel === 'number') {
            setCommander(prev =>
              prev
                ? {
                    ...prev,
                    fuelLevel: p.fuelLevel,
                    fuelCapacity: typeof p.fuelCapacity === 'number' && p.fuelCapacity > 0 ? p.fuelCapacity : prev.fuelCapacity
                  }
                : prev
            );
          }
          return;
        }

        if (ev.type === 'StartJump' && curSettings?.autoDirector.showHyperspaceOverlay) {
          const p = ev.payload ?? {};
          const visMode: 'galaxy_vector' | 'tunnel' =
            p.visualModeOverride === 'tunnel' || p.visualModeOverride === 'galaxy_vector'
              ? p.visualModeOverride
              : (curSettings.autoDirector.hyperspaceVisualMode ?? 'galaxy_vector');
          const tx = typeof p.targetX === 'number' && Number.isFinite(p.targetX) ? p.targetX : null;
          const ty = typeof p.targetY === 'number' && Number.isFinite(p.targetY) ? p.targetY : null;
          const tz = typeof p.targetZ === 'number' && Number.isFinite(p.targetZ) ? p.targetZ : null;
          hyperspaceVectorActiveRef.current = visMode === 'galaxy_vector' && tx !== null && ty !== null && tz !== null;
          if (visMode === 'galaxy_vector') {
            setMode('galaxy');
          }
          setHyperspace({
            visible: true,
            visualMode: visMode,
            destName: ev.displayName ?? ev.systemName ?? 'TARGET SYSTEM',
            starClass: p.starClass ?? null,
            isScoopable: p.isScoopable ?? true,
            remainingJumps: p.remainingJumps ?? null,
            fuelLevel: p.fuelLevel ?? 0,
            fuelCapacity: p.fuelCapacity ?? 64,
            edsmKnown: null,
            targetX: tx,
            targetY: ty,
            targetZ: tz
          });
          if (simulatedHyperspaceTimerRef.current) {
            window.clearTimeout(simulatedHyperspaceTimerRef.current);
            simulatedHyperspaceTimerRef.current = null;
          }
          if (p.simulated) {
            simulatedHyperspaceTimerRef.current = window.setTimeout(() => {
              simulatedHyperspaceTimerRef.current = null;
              hyperspaceVectorActiveRef.current = false;
              setHyperspace(prev => ({ ...prev, visible: false }));
            }, 9000);
          }
        } else if (ev.type === 'FSDJump' || ev.type === 'CarrierJump' || ev.type === 'Location' || ev.type === 'LoadGame') {
          cancelGalaxyReturnCountdown();
          if (simulatedHyperspaceTimerRef.current) {
            window.clearTimeout(simulatedHyperspaceTimerRef.current);
            simulatedHyperspaceTimerRef.current = null;
          }
          savedViewBeforeTakeoverRef.current = null;
          setTwitchTakeoverActive(false);
          if (postHonkSnapTimerRef.current) {
            window.clearTimeout(postHonkSnapTimerRef.current);
            postHonkSnapTimerRef.current = null;
          }
          pendingAutoSnapQueueRef.current = [];
          autoSnappedBodiesRef.current.clear();
          returnToGalaxyWhenQueueEmptyRef.current = false;
          hyperspaceVectorActiveRef.current = false;
          setHyperspace(prev => ({ ...prev, visible: false }));
          const jp = ev.payload ?? {};
          if (
            (ev.type === 'FSDJump' || ev.type === 'CarrierJump') &&
            curSettings?.autoDirector.autoZoomOnFsd !== false &&
            typeof jp.x === 'number' && Number.isFinite(jp.x) &&
            typeof jp.y === 'number' && Number.isFinite(jp.y) &&
            typeof jp.z === 'number' && Number.isFinite(jp.z)
          ) {
            setFocusTrigger(prev => ({ x: jp.x, y: jp.y, z: jp.z, dist: 92, seq: (prev?.seq ?? 0) + 1 }));
          }
          void loadBootstrap();
          if (ev.type === 'FSDJump' || ev.type === 'CarrierJump') {
            runDirectorRulesRef.current('fsd_arrived', {
              systemAddress: ev.systemAddress,
              payload: ev.payload
            });
          }
        } else if (ev.type === 'SellExplorationData' || ev.type === 'MultiSellExplorationData') {
          void loadBootstrap();
          void api.getAtlas().then(setAtlas).catch(() => {});
        } else if (ev.type === 'Touchdown' || ev.type === 'ApproachBody' || ev.type === 'LaunchSRV' || ev.type === 'Disembark') {
          cancelGalaxyReturnCountdown();
          if (ev.type === 'Touchdown' || ev.type === 'ApproachBody') {
            runDirectorRulesRef.current('approach_or_touchdown', {
              systemAddress: ev.systemAddress,
              bodyId: ev.bodyId,
              bodyName: ev.bodyName,
              payload: ev.payload
            });
          }
        } else if (ev.type === 'Docked' || ev.type === 'ApproachSettlement' || ev.type === 'FleetCarrierDetected' || ev.type === 'StationSimulated') {
          cancelGalaxyReturnCountdown();
          const simList = ev.payload?.simulatedStations as StationRecord[] | undefined;
          if (Array.isArray(simList) && simList.length > 0 && ev.systemAddress) {
            if (simulatedStationsTimerRef.current) {
              window.clearTimeout(simulatedStationsTimerRef.current);
            }
            setSimulatedStations(prev => {
              const base = prev && prev.systemAddress === ev.systemAddress ? prev.stations : [];
              const merged = [...base];
              for (const st of simList) {
                if (!merged.some(x => x.name === st.name)) merged.push(st);
              }
              return { systemAddress: ev.systemAddress!, stations: merged };
            });
            simulatedStationsTimerRef.current = window.setTimeout(() => {
              simulatedStationsTimerRef.current = null;
              setSimulatedStations(null);
            }, 25_000);
          } else if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            scheduleDetailRefresh(ev.systemAddress, true);
            scheduleSystemsRefresh();
          }
        } else if (ev.type === 'FssModeEntered' || ev.type === 'DssModeEntered' || ev.type === 'BodyTargetLocked') {
          cancelGalaxyReturnCountdown();
          if (ev.type === 'FssModeEntered') {
            returnToGalaxyWhenQueueEmptyRef.current = false;
            if (postHonkSnapTimerRef.current) {
              window.clearTimeout(postHonkSnapTimerRef.current);
              postHonkSnapTimerRef.current = null;
            }
            if (ev.systemAddress && scanCompleteSystemsRef.current.has(ev.systemAddress)) {
              scanCompleteSystemsRef.current.delete(ev.systemAddress);
              setScanCompleteTick(t => t + 1);
            }
          }
          if (ev.type === 'BodyTargetLocked' && typeof ev.payload?.simulatedTransitDistLs === 'number') {
            if (simulatedTransitDistTimerRef.current) window.clearTimeout(simulatedTransitDistTimerRef.current);
            setSimulatedTransitDistLs(ev.payload.simulatedTransitDistLs);
            simulatedTransitDistTimerRef.current = window.setTimeout(() => {
              simulatedTransitDistTimerRef.current = null;
              setSimulatedTransitDistLs(null);
            }, 20_000);
          } else if (ev.type === 'BodyTargetLocked') {
            setSimulatedTransitDistLs(null);
          }
          if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            scheduleDetailRefresh(ev.systemAddress, true);
          }
          if (ev.type === 'DssModeEntered') {
            runDirectorRulesRef.current('dss_entered', {
              systemAddress: ev.systemAddress,
              bodyId: ev.bodyId,
              bodyName: ev.bodyName ?? liveStatusRef.current?.bodyName ?? undefined,
              payload: ev.payload
            });
          } else if (ev.type === 'FssModeEntered') {
            runDirectorRulesRef.current('fss_entered', {
              systemAddress: ev.systemAddress,
              payload: ev.payload
            });
          } else if (ev.type === 'BodyTargetLocked') {
            runDirectorRulesRef.current('body_target_locked', {
              systemAddress: ev.systemAddress,
              bodyId: ev.bodyId,
              bodyName: ev.bodyName,
              payload: ev.payload
            });
          }
        } else if (ev.type === 'FssModeExited') {
          if (liveStatusRef.current?.guiFocus === 9) {
            liveStatusRef.current = { ...liveStatusRef.current, guiFocus: 0 };
          }
          if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            scheduleDetailRefresh(ev.systemAddress, true);
          }
          scheduleSystemsRefresh();
          const fssExitEval = runDirectorRulesRef.current('fss_exited', {
            systemAddress: ev.systemAddress,
            payload: ev.payload
          });
          if (!urlForcesStreamMode && ev.systemAddress) {
            const addr = ev.systemAddress;
            const unmappedHv = typeof ev.payload?.unmappedHighValue === 'number' ? ev.payload.unmappedHighValue : undefined;
            if ((ev.payload?.bodyCount ?? 0) > 0 || (ev.payload?.scannedCount ?? 0) > 0) {
              honkedSystemsRef.current.add(addr);
            }
            scanCompleteSystemsRef.current.add(addr);
            setScanCompleteTick(t => t + 1);
            if (
              honkedSystemsRef.current.has(addr) &&
              !plateBusyRef.current &&
              pendingAutoSnapQueueRef.current.some(x => x.systemAddress === addr)
            ) {
              flushNextAutoSnapRef.current(addr, 650, {
                assumeExitedFss: true,
                serverUnmappedHighValue: unmappedHv
              });
            }
            // If raw unmappedHighValue > 0 ONLY because every remaining high-value world is too far away
            // (skipped by planOptimalDssRoute), the backend won't send ReturnToGalaxy — start the smooth 7s return here!
            if (
              fssExitEval.actions.length === 0 &&
              curSettings?.autoDirector.autoSwitchOnFssMode !== false &&
              (unmappedHv ?? 0) > 0 &&
              modeRef.current === 'system' &&
              !hasPendingRecommendedPlanetDssRef.current(addr, {
                serverUnmappedHighValue: unmappedHv,
                ignoreWaitSetting: true
              })
            ) {
              startGalaxyReturnCountdown(7);
            }
          }
        } else if (ev.type === 'DssModeExited') {
          if (liveStatusRef.current?.guiFocus === 10) {
            liveStatusRef.current = { ...liveStatusRef.current, guiFocus: 0 };
          }
          if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            scheduleDetailRefresh(ev.systemAddress, true);
          }
          scheduleSystemsRefresh();
          const dssExitEval = runDirectorRulesRef.current('dss_exited', {
            systemAddress: ev.systemAddress,
            bodyId: ev.bodyId,
            bodyName: ev.bodyName ?? liveStatusRef.current?.bodyName ?? undefined,
            payload: ev.payload
          });
          if (!urlForcesStreamMode && ev.systemAddress) {
            const p = ev.payload ?? {};
            const unmappedHv = typeof p.unmappedHighValue === 'number' ? p.unmappedHighValue : undefined;
            if (!hasPendingRecommendedPlanetDssRef.current(ev.systemAddress, {
              justMappedBodyId: ev.bodyId,
              serverUnmappedHighValue: unmappedHv
            })) {
              setScanCompleteTick(t => t + 1);
              if (pendingAutoSnapQueueRef.current.some(x => x.systemAddress === ev.systemAddress)) {
                flushNextAutoSnapRef.current(ev.systemAddress, 650, {
                  assumeExitedDss: true,
                  justMappedBodyId: ev.bodyId,
                  serverUnmappedHighValue: unmappedHv
                });
              }
            }
          }
          if (
            dssExitEval.actions.length === 0 &&
            curSettings?.autoDirector.autoSwitchOnFssMode !== false
          ) {
            const p = ev.payload ?? {};
            const exitedBody =
              ev.bodyId !== undefined && ev.bodyId !== null
                ? selectedDetailRef.current?.bodies.find(b => b.bodyId === ev.bodyId)
                : null;
            const exitedIsDssWorld =
              !!exitedBody &&
              (exitedBody.isHighValue ||
                (!!exitedBody.terraformState && exitedBody.terraformState.toLowerCase() !== 'not terraformable'));
            const awaitingRingProbe =
              exitedIsDssWorld &&
              exitedBody!.rings.some(r => !/\bbelt\b/i.test(r.name) && !r.isMapped);
            const noWorthwhileDssLeft = ev.systemAddress
              ? !hasPendingRecommendedPlanetDssRef.current(ev.systemAddress, {
                  justMappedBodyId: ev.bodyId,
                  serverUnmappedHighValue: typeof p.unmappedHighValue === 'number' ? p.unmappedHighValue : undefined,
                  ignoreWaitSetting: true
                })
              : (p.unmappedHighValue ?? 0) === 0;
            if (noWorthwhileDssLeft && !awaitingRingProbe && modeRef.current === 'system') {
              startGalaxyReturnCountdown(7);
            }
          }
        } else if (ev.type === 'RingScanComplete' || ev.type === 'RingHotspotsFound') {
          if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            scheduleDetailRefresh(ev.systemAddress, true);
          }
          scheduleSystemsRefresh();
        } else if (ev.type === 'Scan' || ev.type === 'SAAScanComplete' || ev.type === 'FSSDiscoveryScan' || ev.type === 'FSSAllBodiesFound' || ev.type === 'NotablePhenomena' || ev.type === 'NotablePhenomenon') {
          // Honk & Scan-Completion Gate:
          // - FSSDiscoveryScan marks system honked; ONLY marks scan-complete immediately if star-only (0 planets to FSS)!
          // - FSSAllBodiesFound marks honked + scan-complete and flushes queued snaps (unless held for planet DSS!).
          // - SAAScanComplete flushes held snaps once the last recommended planet on the DSS route is mapped (rings ignored!).
          // - Non-arrival Scan marks honked (queued silently until FSS & planet DSS finish).
          if (ev.systemAddress) {
            const unmappedHv = typeof ev.payload?.unmappedHighValue === 'number' ? ev.payload.unmappedHighValue : undefined;
            if (ev.type === 'FSSDiscoveryScan') {
              honkedSystemsRef.current.add(ev.systemAddress);
              if (ev.payload?.isStarOnly) {
                scanCompleteSystemsRef.current.add(ev.systemAddress);
                setScanCompleteTick(t => t + 1);
                if (pendingAutoSnapQueueRef.current.some(x => x.systemAddress === ev.systemAddress)) {
                  // Give honked companion stars & barycenters ~1.8s to land so close exotic binaries upgrade cleanly!
                  flushNextAutoSnapRef.current(ev.systemAddress, 1800);
                }
              }
            } else if (ev.type === 'FSSAllBodiesFound') {
              honkedSystemsRef.current.add(ev.systemAddress);
              scanCompleteSystemsRef.current.add(ev.systemAddress);
              setScanCompleteTick(t => t + 1);
              if (pendingAutoSnapQueueRef.current.some(x => x.systemAddress === ev.systemAddress)) {
                flushNextAutoSnapRef.current(ev.systemAddress, 650, { serverUnmappedHighValue: unmappedHv });
              }
            } else if (ev.type === 'SAAScanComplete') {
              honkedSystemsRef.current.add(ev.systemAddress);
              if (!hasPendingRecommendedPlanetDssRef.current(ev.systemAddress, {
                justMappedBodyId: ev.bodyId,
                serverUnmappedHighValue: unmappedHv
              })) {
                setScanCompleteTick(t => t + 1);
                if (pendingAutoSnapQueueRef.current.some(x => x.systemAddress === ev.systemAddress)) {
                  // 850ms settle lets any PersonalRecord emitted from this DSS payout merge before snapping!
                  flushNextAutoSnapRef.current(ev.systemAddress, 850, {
                    justMappedBodyId: ev.bodyId,
                    serverUnmappedHighValue: unmappedHv
                  });
                }
              }
            } else if (ev.type === 'Scan' && !ev.payload?.isArrivalAutoScanStar) {
              honkedSystemsRef.current.add(ev.systemAddress);
            }
          }

          if (ev.systemAddress && ev.systemAddress === selectedAddressRef.current) {
            const isTerminalEvent = ev.type === 'FSSAllBodiesFound' || ev.type === 'SAAScanComplete' || ev.type === 'FSSDiscoveryScan';
            scheduleDetailRefresh(ev.systemAddress, isTerminalEvent);
            // When actively viewing System Map during FSS scanning, track each newly scanned body
            // (outside high-value dwell) so multi-star sub-systems auto-zoom to their host star!
            if (
              ev.type === 'Scan' &&
              ev.bodyId !== undefined &&
              ev.bodyId !== null &&
              modeRef.current === 'system' &&
              !ev.payload?.isArrivalAutoScanStar &&
              !ev.payload?.isDuplicateScan &&
              (spotCheckZoomRef.current || Date.now() >= highValueHoldUntilRef.current)
            ) {
              setSelectedBodyId(ev.bodyId);
            }
            // Queue auto-capture of a Telemetry Plate when scanning a notable/freak body in the live 3D Orrery
            if (
              !urlForcesStreamMode &&
              ev.type === 'Scan' &&
              ev.bodyId !== undefined &&
              ev.bodyId !== null &&
              modeRef.current === 'system' &&
              systemSubViewRef.current === 'orrery' &&
              !ev.payload?.isArrivalAutoScanStar &&
              !ev.payload?.isDuplicateScan
            ) {
              enqueueAutoSnapRef.current({
                systemAddress: ev.systemAddress,
                bodyId: ev.bodyId
              });
            }
          }
          // Arrival auto-scanned exotic stars (White Dwarf, Neutron, Black Hole, Wolf-Rayet, Supergiant, Carbon, etc.):
          // Strictly queued and HELD until after the Honk (`FSSDiscoveryScan`) so we never race the honk
          // or snap a standalone Black Hole before its close binary companion star arrives!
          if (
            !urlForcesStreamMode &&
            ev.type === 'Scan' &&
            ev.systemAddress &&
            ev.bodyId !== undefined &&
            ev.bodyId !== null &&
            !!ev.payload?.isArrivalAutoScanStar &&
            !ev.payload?.isDuplicateScan
          ) {
            const st = String(ev.payload?.subType ?? '').trim();
            const isExoticArrivalStar =
              st === 'H' ||
              st === 'SupermassiveBlackHole' ||
              st === 'N' ||
              st.toUpperCase() === 'O' ||
              st.toLowerCase() === 'aebe' ||
              st === 'MS' ||
              st === 'S' ||
              /^(W|C|D)/i.test(st) ||
              /giant/i.test(st);
            if (isExoticArrivalStar) {
              enqueueAutoSnapRef.current(
                {
                  systemAddress: ev.systemAddress,
                  bodyId: ev.bodyId,
                  dipFromGalaxy: true
                },
                1800
              );
            }
          }
          scheduleSystemsRefresh();

          // Once all bodies are discovered OR the last valuable DSS target is mapped (0 remaining),
          // run Director Automation Rules first, then fall back to the 7-second Galaxy return countdown
          // (EXCEPT if the just-mapped planet still has unscanned planetary rings!).
          if (ev.type === 'FSSAllBodiesFound') {
            runDirectorRulesRef.current('fss_all_bodies_found', {
              systemAddress: ev.systemAddress,
              payload: ev.payload
            });
          } else if (ev.type === 'SAAScanComplete') {
            runDirectorRulesRef.current('dss_scan_complete', {
              systemAddress: ev.systemAddress,
              bodyId: ev.bodyId,
              bodyName: ev.bodyName,
              payload: ev.payload
            });
          }
          if ((ev.type === 'FSSAllBodiesFound' || ev.type === 'SAAScanComplete') && curSettings?.autoDirector.autoSwitchOnFssMode !== false) {
            const p = ev.payload ?? {};
            const gfNow = liveStatusRef.current?.guiFocus;
            const mappedBody =
              ev.type === 'SAAScanComplete' && ev.bodyId !== undefined && ev.bodyId !== null
                ? selectedDetailRef.current?.bodies.find(b => b.bodyId === ev.bodyId)
                : null;
            const mappedIsDssWorld =
              !!mappedBody &&
              (mappedBody.isHighValue ||
                (!!mappedBody.terraformState && mappedBody.terraformState.toLowerCase() !== 'not terraformable'));
            const awaitingRingProbe =
              mappedIsDssWorld &&
              mappedBody!.rings.some(r => !/\bbelt\b/i.test(r.name) && !r.isMapped);
            // Only start the 7s Galaxy return countdown if the CMDR is NOT still inside FSS (9) or DSS (10)!
            // When still inside FSS/DSS, FssModeExited / DssModeExited cleanly triggers the return once they exit.
            const inScannerUi = gfNow === 9 || gfNow === 10;
            const noWorthwhileDssLeft = ev.systemAddress
              ? !hasPendingRecommendedPlanetDssRef.current(ev.systemAddress, {
                  justMappedBodyId: ev.type === 'SAAScanComplete' ? ev.bodyId : undefined,
                  serverUnmappedHighValue: typeof p.unmappedHighValue === 'number' ? p.unmappedHighValue : undefined,
                  ignoreWaitSetting: true
                })
              : (p.unmappedHighValue ?? 0) === 0;
            if (noWorthwhileDssLeft && !awaitingRingProbe && !inScannerUi && modeRef.current === 'system') {
              startGalaxyReturnCountdown(7);
            }
          }
        } else if (
          !urlForcesStreamMode &&
          ev.type === 'PersonalRecord' &&
          ev.systemAddress
        ) {
          const recKey = typeof ev.payload?.recordKey === 'string' ? ev.payload.recordKey : '';
          const recPolicy = resolveAutoSnapPolicy(curSettings?.autoDirector);
          const recBody =
            ev.bodyId !== undefined && ev.bodyId !== null
              ? selectedDetailRef.current?.bodies.find(b => b.bodyId === ev.bodyId) ?? null
              : null;
          if (shouldAutoSnapPersonalRecord(recKey, recBody, recPolicy)) {
            const recTitle = typeof ev.payload?.recordTitle === 'string' ? ev.payload.recordTitle : (ev.title || 'PERSONAL RECORD');
            const recValue = typeof ev.payload?.recordValue === 'string' ? ev.payload.recordValue : (ev.subtitle || '');
            const isSystemWideRec = recKey === 'richest_system' || recKey === 'most_bodies' || recKey === 'most_stars';
            const recItem: QueuedAutoSnap = {
              systemAddress: ev.systemAddress,
              bodyId: ev.bodyId ?? null,
              reasonHint: recTitle,
              recordBadge: recKey ? { key: recKey, title: recTitle, value: recValue } : undefined,
              dipFromGalaxy: !isSystemWideRec
            };
            enqueueAutoSnapRef.current(recItem, 450);
          }
        } else if (ev.type === 'SnapshotCaptured') {
          const p = ev.payload ?? {};
          const imgUrl = typeof p.imageUrl === 'string' ? p.imageUrl : '';
          if (
            imgUrl &&
            streamModeRef.current &&
            curSettings?.autoDirector.showSnapshotShowcaseOnStream !== false
          ) {
            const snapId = Number(p.id ?? 0);
            const nowMs = Date.now();
            const q = streamPlateQueueRef.current;
            const dup = snapId > 0 && (streamPlateActiveIdRef.current === snapId || q.some(x => x.id === snapId));
            if (!dup && q.length < 24) {
              q.push({
                seq: nowMs,
                id: snapId,
                bodyDisplayName: String(p.bodyDisplayName || ev.bodyName || ev.displayName || 'CARTOGRAPHIC TARGET'),
                systemDisplayName: String(p.systemDisplayName || ev.displayName || ''),
                headline: String(p.headline || ev.title || 'TELEMETRY PLATE ARCHIVED'),
                whyInteresting: String(p.whyInteresting || ev.subtitle || ''),
                tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
                isFreakOfNature: Boolean(p.isFreakOfNature),
                imageUrl: `${imgUrl}${imgUrl.includes('?') ? '&' : '?'}t=${nowMs}`,
                expiresAtMs: nowMs + 10000
              });
            }
            const playNextQueuedPlate = () => {
              if (streamPlateTimerRef.current) {
                window.clearTimeout(streamPlateTimerRef.current);
                streamPlateTimerRef.current = null;
              }
              // Immediately discard the finished full-res PNG from server RAM now that Stream View finished displaying it!
              const finishedId = streamPlateActiveIdRef.current;
              if (finishedId > 0) {
                void api.discardEphemeralSnapshot(finishedId).catch(() => { });
              }
              const queue = streamPlateQueueRef.current;
              if (queue.length === 0) {
                streamPlateActiveIdRef.current = 0;
                setStreamPlateShowcase(null);
                setStreamPlateQueueCount(0);
                return;
              }
              const nextItem = queue.shift()!;
              const startedAt = Date.now();
              streamPlateActiveIdRef.current = nextItem.id;
              setStreamPlateQueueCount(queue.length);
              setStreamPlateCountdownSec(10);
              setStreamPlateShowcase({
                ...nextItem,
                seq: startedAt,
                expiresAtMs: startedAt + 10000
              });
              streamPlateTimerRef.current = window.setTimeout(() => {
                streamPlateTimerRef.current = null;
                playNextQueuedPlate();
              }, 10200);
            };
            if (streamPlateTimerRef.current === null) {
              playNextQueuedPlate();
            } else {
              setStreamPlateQueueCount(q.length);
            }
          }
          return;
        }

        if (ev.title && curSettings?.autoDirector.showLiveToasts) {
          setToast({
            id: Date.now(),
            title: ev.title,
            subtitle: ev.subtitle ?? '',
            severity: ev.severity ?? 'info'
          });
        }
      },
      onTerminalCommand: (cmd: TerminalCommand) => {
        notifyViewportActivity(4500);
        const curSettings = settingsRef.current;
        const now = Date.now();
        const isTwitchTakeover = cmd.source.startsWith('twitch:');
        // Optional split-view isolation: when "Twitch Commands Only Control Stream View" is enabled,
        // keep the desktop operator window undisturbed while OBS (?stream=1) responds to chat!
        if (isTwitchTakeover && curSettings?.twitch.streamViewOnly && !streamModeRef.current) {
          return;
        }
        if (cmd.action === 'RestoreLiveView') {
          if (twitchReturnTimerRef.current) {
            window.clearTimeout(twitchReturnTimerRef.current);
            twitchReturnTimerRef.current = null;
          }
          restoreViewAfterTakeover();
          return;
        }
        if (isTwitchTakeover) {
          captureViewBeforeTakeover();
        }

        if (cmd.action === 'ReturnToGalaxy') {
          // If Auto-Director tries to return to Galaxy on FssModeExited while the post-scan snapshot procedure
          // is still running or queued, finish capturing the queued plates on the 3D Orrery first!
          const curAddr = selectedAddressRef.current;
          const hasQueuedSnapsForSys =
            curAddr !== null && pendingAutoSnapQueueRef.current.some(x => x.systemAddress === curAddr);
          if (cmd.source === 'auto_director' && !urlForcesStreamMode && (plateBusyRef.current || hasQueuedSnapsForSys)) {
            returnToGalaxyWhenQueueEmptyRef.current = true;
            if (!plateBusyRef.current && hasQueuedSnapsForSys && !postHonkSnapTimerRef.current && curAddr !== null) {
              flushNextAutoSnapRef.current(curAddr, 120, { assumeExitedFss: true });
            }
            return;
          }
          cancelGalaxyReturnCountdown();
          setMode('galaxy');
          // Do not fight the active 3D hyperspace jump vector camera framing with a full-route zoom-out
          if (!hyperspaceVectorActiveRef.current) {
            setBookmarkTrigger(prev => ({ kind: 'route', seq: (prev?.seq ?? 0) + 1 }));
          }
        } else if (cmd.action === 'FocusSystem' && cmd.systemAddress) {
          // If the commander already honked straight into the System Map for this exact system, don't yank them back to Galaxy!
          const alreadyViewingThisSystemMap =
            cmd.source === 'auto_director' &&
            modeRef.current === 'system' &&
            selectedAddressRef.current === cmd.systemAddress;
          if (!alreadyViewingThisSystemMap) {
            setMode('galaxy');
            void selectSystemByAddress(cmd.systemAddress, true, false);
          }
        } else if (cmd.action === 'OpenSystemMap' && cmd.systemAddress) {
          if (cmd.viewMode === 'orrery' || cmd.viewMode === 'schematic') {
            setSystemSubView(cmd.viewMode);
          }
          void selectSystemByAddress(cmd.systemAddress, false, true, cmd.bodyId);
        } else if (cmd.action === 'InspectBody' && cmd.bodyId !== undefined) {
          if (cmd.parameter === 'archive') {
            setMode('archive');
            setArchiveBodySelectReq(prev => ({ bodyId: cmd.bodyId!, seq: (prev?.seq ?? 0) + 1 }));
          } else if (cmd.systemAddress) {
            // Respect high-value dwell hold during rapid scanning (unless Spot-Check Auto-Zoom is active)
            const isHighValCmd = cmd.parameter === 'high_value';
            if (cmd.source === 'auto_director' && !isHighValCmd && !spotCheckZoomRef.current && now < highValueHoldUntilRef.current) {
              return;
            }
            if (isHighValCmd) {
              const dwellMs = (curSettings?.autoDirector.highValueDwellSeconds ?? 3.5) * 1000;
              highValueHoldUntilRef.current = now + Math.min(dwellMs, 4000);
            }
            if (isTwitchTakeover) {
              setSystemSubView('orrery');
              setFocusBodyTrigger(prev => ({ bodyId: cmd.bodyId!, seq: (prev?.seq ?? 0) + 1 }));
            }
            void selectSystemByAddress(cmd.systemAddress, false, true, cmd.bodyId);
          }
        } else if (cmd.action === 'SetViewMode') {
          if (cmd.viewMode === 'orrery' || cmd.viewMode === 'schematic' || cmd.viewMode === 'lineup') {
            if (cmd.viewMode === 'lineup') {
              setMode('system');
              setSystemSubView('schematic');
              setSchematicModeReq(prev => ({ mode: 'scale_1to1', seq: (prev?.seq ?? 0) + 1 }));
            } else if (modeRef.current === 'archive' && isTwitchTakeover) {
              setArchiveSubViewReq(prev => ({ subView: cmd.viewMode as 'orrery' | 'schematic', seq: (prev?.seq ?? 0) + 1 }));
            } else {
              setMode('system');
              setSystemSubView(cmd.viewMode);
              if (cmd.viewMode === 'schematic') {
                setSchematicModeReq(prev => ({ mode: 'hierarchy', seq: (prev?.seq ?? 0) + 1 }));
              }
            }
          } else if (cmd.viewMode === 'archive') {
            setMode('archive');
          } else if (cmd.viewMode === 'ship') {
            setMode('ship');
          } else if (cmd.viewMode === 'atlas') {
            setMode('atlas');
          }
        } else if (cmd.action === 'ArchiveLookup' && (cmd.systemName || cmd.systemAddress)) {
          if (cmd.parameter === 'local' && cmd.systemAddress) {
            setArchiveLookupReq(null);
            setArchiveLocalReq(prev => ({
              systemAddress: cmd.systemAddress!,
              bodyId: cmd.bodyId,
              seq: (prev?.seq ?? 0) + 1
            }));
            setMode('archive');
          } else if (cmd.systemName) {
            setArchiveLocalReq(null);
            setArchiveLookupReq(prev => ({
              systemName: cmd.systemName!,
              forceEdsm: cmd.parameter === 'edsm',
              seq: (prev?.seq ?? 0) + 1
            }));
            setMode('archive');
          } else {
            setMode('archive');
          }
        } else if (cmd.action === 'CameraBookmark' && cmd.parameter) {
          setMode('galaxy');
          if (cmd.parameter === 'replay') {
            setReplayScope(null);
            setReplayActive(true);
          } else {
            setReplayActive(false);
            setReplayScope(null);
            const kind = cmd.parameter as CameraBookmark;
            setBookmarkTrigger(prev => ({ kind, seq: (prev?.seq ?? 0) + 1 }));
          }
        } else if (cmd.action === 'OrreryControl' && cmd.parameter) {
          if (modeRef.current !== 'archive') {
            setMode('system');
            setSystemSubView('orrery');
          }
          setOrreryControlTrigger(prev => ({ command: cmd.parameter!, seq: (prev?.seq ?? 0) + 1 }));
        } else if (cmd.action === 'ProximityZoom' && cmd.parameter) {
          const parts = cmd.parameter.split(',').map(Number);
          if (parts.length >= 4 && parts.every(n => !Number.isNaN(n))) {
            captureViewBeforeTakeover();
            setMode('galaxy');
            setProximityAlert({
              systemName: cmd.systemName ?? 'UNKNOWN CONTACT',
              x: parts[0],
              y: parts[1],
              z: parts[2],
              distanceLy: parts[3]
            });
            if (proximityTimerRef.current) window.clearTimeout(proximityTimerRef.current);
            proximityTimerRef.current = window.setTimeout(() => {
              proximityTimerRef.current = null;
              setProximityAlert(null);
              restoreViewAfterTakeover();
            }, 8500);
          }
        }

        // Classic per-command auto-return timer (only when Turn-Taking Control Queue is disabled;
        // when Turn Queue is enabled, the backend's idle/max turn clock sends RestoreLiveView!)
        if (isTwitchTakeover && curSettings?.twitch.turnQueueEnabled === false && curSettings?.twitch.autoReturnSeconds) {
          if (twitchReturnTimerRef.current) window.clearTimeout(twitchReturnTimerRef.current);
          twitchReturnTimerRef.current = window.setTimeout(() => {
            twitchReturnTimerRef.current = null;
            restoreViewAfterTakeover();
          }, curSettings.twitch.autoReturnSeconds * 1000);
        }
      }
    });

    hub.start()
      .then(() => {
        setConnected(true);
        if (settingsRef.current) {
          audioEngine.triggerEvent('standby', settingsRef.current.audio);
        }
      })
      .catch(() => setConnected(false));

    return () => {
      cancelGalaxyReturnCountdown();
      if (proximityTimerRef.current) window.clearTimeout(proximityTimerRef.current);
      if (twitchReturnTimerRef.current) window.clearTimeout(twitchReturnTimerRef.current);
      if (streamPlateTimerRef.current) window.clearTimeout(streamPlateTimerRef.current);
      if (postHonkSnapTimerRef.current) window.clearTimeout(postHonkSnapTimerRef.current);
      void hub.stop();
    };
  }, [loadBootstrap, selectSystemByAddress, scheduleDetailRefresh, scheduleSystemsRefresh, cancelGalaxyReturnCountdown, startGalaxyReturnCountdown, captureViewBeforeTakeover, restoreViewAfterTakeover]);

  const lastRadarTargetKeyRef = useRef<string | null>(null);

  // Follow whichever visited system is selected on the 3D Galaxy Map (or fall back to the ship's current system):
  // Immediately loads local SQLite radar hits (< 8 ms), then after a crisp 750ms settle starts a polite
  // progressive sonar sweep around that system if its neighborhood hasn't been swept recently!
  useEffect(() => {
    if (urlForcesStreamMode) return; // Dedicated OBS ?stream=1 browser source passively mirrors SpanshRadarUpdated broadcasts!
    if (mode !== 'galaxy') return;
    if (selectedSpanshStar) return; // Keep current radar sphere locked while inspecting a clicked remote Spansh contact!
    const radarOn = (settings?.eddn.showSpanshSectorRadar ?? true) || (settings?.eddn.showDensityTunnels ?? true);
    if (!radarOn) return;

    const targetAddr = selectedAddress ?? commander?.currentSystemAddress ?? null;
    if (!targetAddr) return;
    const targetSys = systems.find(s => s.systemAddress === targetAddr);
    if (!targetSys) return;

    const radiusLy = settings?.eddn.spanshSectorRadiusLy && settings.eddn.spanshSectorRadiusLy > 0
      ? settings.eddn.spanshSectorRadiusLy
      : 250;
    const centerName = targetSys.displayName || targetSys.name;
    const key = `${targetSys.systemAddress}:${radiusLy}`;
    if (lastRadarTargetKeyRef.current === key) return;
    lastRadarTargetKeyRef.current = key;

    let cancelled = false;
    void api
      .getSpanshRadar({ x: targetSys.x, y: targetSys.y, z: targetSys.z, radiusLy, centerName })
      .then(snap => {
        if (!cancelled) setSpanshRadar(snap);
      })
      .catch(() => {});

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void api
        .sweepSpanshRadar({ x: targetSys.x, y: targetSys.y, z: targetSys.z, radiusLy, centerName, force: false })
        .then(snap => {
          if (!cancelled) setSpanshRadar(snap);
        })
        .catch(() => {});
    }, 750);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    urlForcesStreamMode,
    mode,
    selectedAddress,
    selectedSpanshStar,
    commander?.currentSystemAddress,
    systems,
    settings?.eddn.showSpanshSectorRadar,
    settings?.eddn.showDensityTunnels,
    settings?.eddn.spanshSectorRadiusLy
  ]);

  const routeAddressSet = useMemo(
    () => new Set((commander?.activeNavRoute ?? []).map(w => w.systemAddress)),
    [commander?.activeNavRoute]
  );

  // Filtered system list
  const filteredSystems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return systems.filter(s => {
      if (q && !s.displayName.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q))
        return false;
      if (filter === 'terraformable') return s.terraformableCount > 0;
      if (filter === 'highvalue') return s.hasHighValueWorld;
      if (filter === 'unmapped') return s.unmappedHighValueCount > 0;
      if (filter === 'incomplete')
        return s.visited && !s.allBodiesFound && (s.bodyCount === 0 || s.scannedBodyCount < s.bodyCount);
      if (filter === 'route') return routeAddressSet.has(s.systemAddress) || s.systemAddress === commander?.currentSystemAddress;
      if (filter === 'phenomena') return s.hasNotablePhenomena;
      if (filter === 'uncharted') return s.edsmKnown === false || s.hasFirstDiscovery;
      return true;
    });
  }, [systems, search, filter, routeAddressSet, commander?.currentSystemAddress]);

  const filteredIdSet = useMemo(() => new Set(filteredSystems.map(s => s.systemAddress)), [filteredSystems]);

  const selectedWaypoint = useMemo(
    () => commander?.activeNavRoute.find(w => w.systemAddress === selectedAddress) ?? null,
    [commander?.activeNavRoute, selectedAddress]
  );

  // Memoize hyperspace jump vector prop so background EDDN/clock renders never re-trigger 3D jump camera framing
  const hyperspaceJumpProp = useMemo(
    () =>
      hyperspace.visible &&
      hyperspace.visualMode === 'galaxy_vector' &&
      hyperspace.targetX !== null &&
      hyperspace.targetY !== null &&
      hyperspace.targetZ !== null
        ? {
            destName: hyperspace.destName,
            starClass: hyperspace.starClass,
            x: hyperspace.targetX,
            y: hyperspace.targetY,
            z: hyperspace.targetZ
          }
        : null,
    [hyperspace.visible, hyperspace.visualMode, hyperspace.destName, hyperspace.starClass, hyperspace.targetX, hyperspace.targetY, hyperspace.targetZ]
  );

  const handleSaveSettings = async (next: AppSettings) => {
    const res = await api.saveSettings(next);
    setSettings(res.settings);
    setHasEdsmApiKey(res.hasEdsmApiKey);
    await loadBootstrap();
  };

  const toggleStreamMode = async () => {
    if (!settings) return;
    const next = { ...settings, streamMode: !settings.streamMode };
    setSettings(next);
    if (next.streamMode) setShowSettings(false);
    await api.saveSettings(next);
  };

  const toggleMute = async () => {
    if (!settings) return;
    const next = { ...settings, audio: { ...settings.audio, muted: !settings.audio.muted } };
    setSettings(next);
    await api.saveSettings(next);
  };

  const toggleAutoOrbit = async () => {
    if (!settings) return;
    const next = { ...settings, autoOrbitDrift: !settings.autoOrbitDrift };
    setSettings(next);
    await api.saveSettings(next);
  };

  const toggleSpanshRadar = async () => {
    if (!settings) return;
    const cur = settings.eddn.showSpanshSectorRadar ?? true;
    const next = { ...settings, eddn: { ...settings.eddn, showSpanshSectorRadar: !cur } };
    setSettings(next);
    await api.saveSettings(next);
  };

  const toggleDensityTunnels = async () => {
    if (!settings) return;
    const cur = settings.eddn.showDensityTunnels ?? true;
    const next = { ...settings, eddn: { ...settings.eddn, showDensityTunnels: !cur } };
    setSettings(next);
    await api.saveSettings(next);
  };

  const handleCheckSystemEdsm = async () => {
    if (!selectedAddress) return;
    setEdsmChecking(true);
    try {
      const res = await api.checkSystemEdsm(selectedAddress);
      if (res.detail) setSelectedDetail(res.detail);
      const all = await api.getSystems();
      setSystems(all);
    } finally {
      setEdsmChecking(false);
    }
  };

  const handleTrilaterateSystem = async () => {
    if (!selectedAddress) return;
    const addr = selectedAddress;
    setQueryingSystems(prev => new Set(prev).add(addr));
    setTrilaterateMsg('Submitting confirmed-locked 3D anchor distances to EDSM...');
    try {
      const res = await api.trilaterateSystemEdsm(addr);
      setTrilaterateMsg(res.result.message);
      if (res.detail) setSelectedDetail(res.detail);
      const all = await api.getSystems();
      setSystems(all);
    } catch (e: any) {
      setTrilaterateMsg(`Trilateration error: ${e.message}`);
    } finally {
      setQueryingSystems(prev => {
        const next = new Set(prev);
        next.delete(addr);
        return next;
      });
    }
  };

  const handlePullMoreAnchorsAndRetry = async () => {
    if (!selectedAddress) return;
    const addr = selectedAddress;
    const pullN = settings?.edsm.anchorPullCount ?? 8;
    setQueryingSystems(prev => new Set(prev).add(addr));
    setTrilaterateMsg(`Pulling +${pullN} random confirmed-locked EDSM anchors...`);
    try {
      const pulled = await api.pullEdsmAnchors(pullN);
      setEdsmAnchors(pulled.anchors);
      setTrilaterateMsg(`${pulled.message} Retrying 3D trilateration...`);
      const res = await api.trilaterateSystemEdsm(addr);
      setTrilaterateMsg(res.result.message);
      if (res.detail) setSelectedDetail(res.detail);
      const all = await api.getSystems();
      setSystems(all);
    } catch (e: any) {
      setTrilaterateMsg(`Anchor pull/retry error: ${e.message}`);
    } finally {
      setQueryingSystems(prev => {
        const next = new Set(prev);
        next.delete(addr);
        return next;
      });
    }
  };

  const openArchiveLocalSystem = useCallback((systemAddress: number, bodyId?: number) => {
    setArchiveLookupReq(null);
    setArchiveLocalReq(prev => ({
      systemAddress,
      bodyId,
      seq: (prev?.seq ?? 0) + 1
    }));
    setMode('archive');
  }, []);

  const openArchiveRemoteLookup = useCallback((systemName: string, forceEdsm = false) => {
    setArchiveLocalReq(null);
    setArchiveLookupReq(prev => ({
      systemName,
      forceEdsm,
      seq: (prev?.seq ?? 0) + 1
    }));
    setMode('archive');
  }, []);

  const handleJumpToRecord = (rec: GalacticRecordEntry) => {
    const isCur = commander?.currentSystemAddress === rec.systemAddress;
    if (!isCur && rec.bodyId !== null) {
      openArchiveLocalSystem(rec.systemAddress, rec.bodyId ?? undefined);
      return;
    }
    void selectSystemByAddress(rec.systemAddress, true, rec.bodyId !== null, rec.bodyId ?? undefined);
  };

  // Strict Elite Dangerous KGBFOAM scoopability check (ONLY O, B, A, F, G, K, M and their _Giant/_SuperGiant variants).
  // Explicitly treats TTS, AeBe, L/T/Y brown dwarfs, C/S/MS carbon stars, W*, D*, N, H, etc. as NON-scoopable.
  const isStarClassScoopable = (starClass?: string | null): boolean => {
    if (!starClass) return false;
    const root = starClass.trim().split('_')[0].trim().toUpperCase();
    return root === 'O' || root === 'B' || root === 'A' || root === 'F' || root === 'G' || root === 'K' || root === 'M';
  };

  // Fuel & Last Scoopable Star Route Guard — strictly checks KGBFOAM (rejecting TTS/AeBe/L/T/Y/etc.)
  // and only warns when within 5 jumps of an upcoming hazardous non-scoopable stretch (or already inside one).
  const routeFuelGuard = useMemo(() => {
    const route = commander?.activeNavRoute ?? [];
    if (route.length === 0) return null;

    const curIdx = commander?.currentSystemAddress
      ? route.findIndex(w => w.systemAddress === commander.currentSystemAddress)
      : -1;
    const shipIdx = curIdx >= 0 ? curIdx : 0;

    // Account for an active dry stretch if the ship is ALREADY sitting at a non-scoopable star (e.g. TTS, L, T, Y, N, H)
    let curStreak = 0;
    let streakStartOffset = 0; // 0 = currently inside or very next jump enters stretch
    const curStarScoopable = isStarClassScoopable(route[shipIdx]?.starClass);
    if (!curStarScoopable) {
      for (let back = shipIdx; back >= 0; back--) {
        if (isStarClassScoopable(route[back]?.starClass)) break;
        curStreak++;
      }
      streakStartOffset = 0;
    }

    let lastScoopSeen: string | null = curStarScoopable ? route[shipIdx].displayName : null;
    let nextHazard: {
      streak: number;
      jumpsUntilStretch: number;
      lastScoopableName: string | null;
      isAtLastScoopNow: boolean;
    } | null = null;

    for (let i = shipIdx + 1; i < route.length; i++) {
      const wp = route[i];
      const offset = i - (shipIdx + 1);
      if (isStarClassScoopable(wp.starClass)) {
        if (curStreak >= 3) {
          nextHazard = {
            streak: curStreak,
            jumpsUntilStretch: streakStartOffset,
            lastScoopableName: lastScoopSeen,
            isAtLastScoopNow: streakStartOffset === 0 && curStarScoopable
          };
          break;
        }
        lastScoopSeen = wp.displayName;
        curStreak = 0;
      } else {
        if (curStreak === 0) streakStartOffset = offset;
        curStreak++;
      }
    }

    // Handle a non-scoopable stretch that reaches the final destination
    if (!nextHazard && curStreak >= 2) {
      nextHazard = {
        streak: curStreak,
        jumpsUntilStretch: streakStartOffset,
        lastScoopableName: lastScoopSeen,
        isAtLastScoopNow: streakStartOffset === 0 && curStarScoopable
      };
    }

    if (!nextHazard) {
      return {
        maxNonScoopStreak: 0,
        jumpsUntilStretch: null as number | null,
        lastScoopableName: lastScoopSeen,
        isAtLastScoopNow: false,
        warning: false
      };
    }

    // Only alert when the CMDR is within 5 jumps of entering the non-scoopable stretch
    const WARN_LEAD_JUMPS = 5;
    const warning = nextHazard.jumpsUntilStretch <= WARN_LEAD_JUMPS;

    return {
      maxNonScoopStreak: nextHazard.streak,
      jumpsUntilStretch: nextHazard.jumpsUntilStretch,
      lastScoopableName: nextHazard.lastScoopableName,
      isAtLastScoopNow: nextHazard.isAtLastScoopNow,
      warning
    };
  }, [commander?.activeNavRoute, commander?.currentSystemAddress]);

  const prevLowFuelWarnRef = useRef<boolean>(false);
  useEffect(() => {
    const warn = !!routeFuelGuard?.warning;
    if (warn && !prevLowFuelWarnRef.current && settingsRef.current) {
      audioEngine.triggerEvent('low_fuel_route', settingsRef.current.audio);
    }
    prevLowFuelWarnRef.current = warn;
  }, [routeFuelGuard?.warning]);

  const handleSaveNotes = async () => {
    if (!selectedAddress) return;
    await api.saveSystemNotes(selectedAddress, notesDraft);
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1800);
  };

  // Track window width so panels auto-collapse cleanly when shrunken (zero overlap!)
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const theme = settings?.theme ?? 'crimson';
  const streamMode = urlForcesStreamMode || (settings?.streamMode ?? false);
  const isCompactWindow = viewportWidth < 1180;
  const rightCardVisible = mode === 'galaxy' && (showOverview ? !!(selectedDetail || selectedWaypoint || selectedSpanshStar) : !!(commander && shipTelemetry));
  const showLeftSidebar = !streamMode && sidebarOpen && !(isCompactWindow && showOverview);

  // Live 1s countdown ticker while the OBS Telemetry Plate Showcase is on screen
  useEffect(() => {
    if (!streamPlateShowcase) return;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((streamPlateShowcase.expiresAtMs - Date.now()) / 1000));
      setStreamPlateCountdownSec(rem);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [streamPlateShowcase]);

  // Live 250ms ticker for the Twitch Active Controller idle / max-turn HUD indicator
  useEffect(() => {
    if (!twitchControl?.active) return;
    setTwitchControlNowMs(Date.now());
    const id = window.setInterval(() => setTwitchControlNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [twitchControl?.active, twitchControl?.idleExpiresUtc]);

  const streamPlateFullscreen = settings?.autoDirector.streamSnapshotShowcaseFullscreen ?? true;
  const fullScreenPlateActive = Boolean(streamMode && streamPlateShowcase && streamPlateFullscreen);

  // Stream Mode Cockpit Porthole is ONLY active on Galaxy & System pages:
  // When switching to full-screen Archive, Ship, Atlas, or the Full-Screen Telemetry Plate Showcase,
  // the transparent cutout automatically closes so the page cleanly covers the game behind C.E.P.H.E.U.S.!
  const portholeEnabled =
    streamMode &&
    !fullScreenPlateActive &&
    (settings?.autoDirector.streamPortholeEnabled ?? false) &&
    (mode === 'galaxy' || mode === 'system');
  const portholeMode = settings?.autoDirector.streamPortholeMode ?? 'transparent';
  const portholePos = settings?.autoDirector.streamPortholePosition ?? 'bottom-left';
  const portholeSize = settings?.autoDirector.streamPortholeSize ?? 'md';
  const portholeTransparent = portholeEnabled && portholeMode === 'transparent';

  useEffect(() => {
    document.documentElement.classList.toggle('porthole-transparent', portholeTransparent);
    document.body.classList.toggle('porthole-transparent', portholeTransparent);
    return () => {
      document.documentElement.classList.remove('porthole-transparent');
      document.body.classList.remove('porthole-transparent');
    };
  }, [portholeTransparent]);

  const portholeDims = useMemo(() => {
    const isRight = portholePos === 'bottom-right' || portholePos === 'top-right';
    const isBottom = portholePos === 'bottom-right' || portholePos === 'bottom-left';

    // Fixed OBS-safe margins so the cutout clears top headers, the 2-row Trajectory bar, and right drawers
    // without ever jumping or resizing when switching between Galaxy, System, Archive, Ship, and Atlas!
    const leftPad = 18;
    const rightPad = isRight ? (isCompactWindow ? 344 : 420) : 18;
    const mt = 78;
    const mb = 98;

    const baseW = portholeSize === 'lg' ? 544 : portholeSize === 'sm' ? 320 : 416;
    const w = Math.max(220, Math.min(baseW, Math.floor(viewportWidth * 0.34)));
    const h = Math.round((w * 9) / 16);

    const x1 = isRight ? `calc(100% - ${rightPad + w}px)` : `${leftPad}px`;
    const x2 = isRight ? `calc(100% - ${rightPad}px)` : `${leftPad + w}px`;
    const y1 = isBottom ? `calc(100% - ${mb + h}px)` : `${mt}px`;
    const y2 = isBottom ? `calc(100% - ${mb}px)` : `${mt + h}px`;
    return {
      w,
      h,
      leftPad,
      rightPad,
      mt,
      mb,
      isRight,
      isBottom,
      clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1} ${y1}, ${x2} ${y1}, ${x2} ${y2}, ${x1} ${y2}, ${x1} ${y1})`
    };
  }, [portholeSize, portholePos, viewportWidth, isCompactWindow]);
  const hasActiveTrajectoryTape = (commander?.activeNavRoute?.length ?? 0) > 0;
  const galaxyFooterRef = useRef<HTMLDivElement | null>(null);
  const [galaxyFooterHeightPx, setGalaxyFooterHeightPx] = useState<number>(hasActiveTrajectoryTape ? 84 : 46);
  useEffect(() => {
    const el = galaxyFooterRef.current;
    if (!el || mode !== 'galaxy') return;
    const update = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) setGalaxyFooterHeightPx(h);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, hasActiveTrajectoryTape, routeFuelGuard?.warning, viewportWidth]);
  const galaxyBottomPx = Math.max(hasActiveTrajectoryTape ? 96 : 64, galaxyFooterHeightPx + 20);
  const hudInsets = useMemo(
    () => ({
      left: showLeftSidebar ? 320 : 12,
      right: rightCardVisible ? (isCompactWindow ? 344 : 404) : 12,
      bottom: galaxyBottomPx
    }),
    [showLeftSidebar, rightCardVisible, isCompactWindow, galaxyBottomPx]
  );
  // Real-time fuel from Status.json (1 Hz live during scooping/supercruise/jumps), falling back to DB commander snapshot
  const liveFuelCap =
    (shipTelemetry?.loadout?.fuelMainCapacity && shipTelemetry.loadout.fuelMainCapacity > 0
      ? shipTelemetry.loadout.fuelMainCapacity
      : commander?.fuelCapacity) || 64;
  const liveFuelMain =
    shipTelemetry?.liveStatus?.fuelMain !== null && shipTelemetry?.liveStatus?.fuelMain !== undefined
      ? shipTelemetry.liveStatus.fuelMain
      : (commander?.fuelLevel ?? 0);
  const liveFuelRes =
    shipTelemetry?.liveStatus?.fuelReservoir !== null && shipTelemetry?.liveStatus?.fuelReservoir !== undefined
      ? shipTelemetry.liveStatus.fuelReservoir
      : null;
  const liveFuelResCap =
    shipTelemetry?.loadout?.fuelReserveCapacity && shipTelemetry.loadout.fuelReserveCapacity > 0
      ? shipTelemetry.loadout.fuelReserveCapacity
      : 0.77;
  const fuelPct = liveFuelCap > 0
    ? Math.min(100, Math.max(0, (liveFuelMain / liveFuelCap) * 100))
    : 0;
  const fuelResPct = liveFuelRes !== null && liveFuelResCap > 0
    ? Math.min(100, Math.max(0, (liveFuelRes / liveFuelResCap) * 100))
    : null;

  // Keep all cached anchors in SQLite, but display only a stable random handful around the ship within range
  const visibleAnchors = useMemo(() => {
    const maxShown = settings?.edsm.maxDisplayedAnchors ?? 8;
    const rangeLy = settings?.edsm.anchorDisplayRangeLy ?? 1500;
    if (maxShown <= 0 || edsmAnchors.length === 0) return [];

    const shipSys = (commander?.currentSystemAddress
      ? systems.find(s => s.systemAddress === commander.currentSystemAddress)
      : undefined) ?? systems[0];
    const sx = shipSys?.x ?? 0;
    const sy = shipSys?.y ?? 0;
    const sz = shipSys?.z ?? 0;

    const inRange = edsmAnchors.filter(a => {
      if (a.confirmedLocked === false) return false;
      if (rangeLy <= 0) return true; // 0 = sample randomly across entire galaxy
      const d = Math.hypot(a.x - sx, a.y - sy, a.z - sz);
      return d <= rangeLy;
    });

    if (inRange.length <= maxShown) return inRange;

    // Deterministic per-system Fisher-Yates shuffle so the handful stays steady until you jump to a new system
    let seed = ((commander?.currentSystemAddress ?? 1) & 0xffffffff) >>> 0;
    const nextRand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pool = [...inRange];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, maxShown);
  }, [edsmAnchors, systems, commander?.currentSystemAddress, settings?.edsm.maxDisplayedAnchors, settings?.edsm.anchorDisplayRangeLy]);

  // Optional broadcast wipe stinger when switching major bridge views (Settings -> Director -> Loading + Tab Wipes)
  useEffect(() => {
    if (prevModeForStingerRef.current === null) {
      prevModeForStingerRef.current = mode;
      return;
    }
    if (prevModeForStingerRef.current === mode) return;
    prevModeForStingerRef.current = mode;
    if (showBootSplash || hyperspace.visible) return;
    if (settings?.autoDirector.loadingStingerMode !== 'all_transitions') return;

    const labels: Record<string, string> = {
      galaxy: 'ENGAGING 3D GALAXY CHART…',
      system: 'INITIALIZING LIVE 3D ORRERY…',
      archive: 'OPENING CARTOGRAPHIC ARCHIVE…',
      ship: 'SYNCING SHIP TELEMETRY BUS…',
      atlas: 'LOADING EXPLORATION ATLAS…'
    };
    setStingerPulse(prev => ({
      seq: (prev?.seq ?? 0) + 1,
      label: labels[mode] ?? 'SWITCHING BRIDGE VIEWPORT…',
      durationMs: 400
    }));
  }, [mode, showBootSplash, hyperspace.visible, settings?.autoDirector.loadingStingerMode]);

  const activeStingerLoading = useMemo(() => {
    if (showBootSplash) return null;
    if (importProgress.isImporting) {
      const pct = importProgress.totalFiles > 0
        ? ` (${importProgress.processedFiles}/${importProgress.totalFiles})`
        : '';
      return {
        label: `REBUILDING LOCAL JOURNAL ARCHIVE${pct}…`,
        subLabel: importProgress.currentFile || undefined
      };
    }
    if (archiveLoading) return archiveLoading;
    if (systemLoadingName) {
      return {
        label: 'HYDRATING 3D SYSTEM EPHEMERIS…',
        subLabel: systemLoadingName.toUpperCase()
      };
    }
    return null;
  }, [showBootSplash, importProgress, archiveLoading, systemLoadingName]);

  return (
    <div data-theme={theme} className={`flex flex-col w-screen h-screen ${portholeTransparent ? 'bg-transparent' : 'bg-black'} text-white overflow-hidden select-none`}>
      {/* Subtle Sci-Fi Scanlines */}
      {!portholeTransparent && <div className="scanlines fixed inset-0 z-10" />}

      {/* TOP COMMANDER BRIDGE HEADER (Spacious 2-Tier Console: Row 1 Brand+Nav · Row 2 Live Telemetry Bus) */}
      <header className="relative z-40 shrink-0 border-b bg-black/95" style={{ borderColor: 'var(--t-border)' }}>
        {/* Row 1: Identity, Ship & Primary Navigation */}
        <div className="flex items-center justify-between gap-3 px-4 py-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
            <button
              onClick={() => setShowAcronymCard(v => !v)}
              className="shrink-0 cursor-pointer hover:scale-105 transition-transform"
              title="C.E.P.H.E.U.S. — Deep-Space Mission Insignia"
            >
              <CepheusLogo size={36} />
            </button>
            <div className="min-w-0 overflow-hidden">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowAcronymCard(v => !v)}
                  className="flex items-center gap-1.5 text-left cursor-pointer group"
                  title="C.E.P.H.E.U.S. — Cartographic Exploration, Planetary Hierarchy & Exoplanet Utility Suite (Click for breakdown)"
                >
                  <span className="font-bold tracking-[0.2em] text-sm mono text-white whitespace-nowrap group-hover:text-red-300 transition">
                    C.E.P.H.E.U.S.
                  </span>
                  <Info className="w-3.5 h-3.5 text-zinc-400 group-hover:text-white shrink-0 transition" />
                </button>
                <span
                  className="text-[11px] mono font-bold tracking-wider hidden xl:inline whitespace-nowrap truncate"
                  style={{ color: 'var(--t-accent)' }}
                  title="Cartographic Exploration, Planetary Hierarchy & Exoplanet Utility Suite"
                >
                  // CARTOGRAPHIC EXPLORATION, PLANETARY HIERARCHY &amp; EXOPLANET UTILITY SUITE
                </span>
              </div>
              <div className="text-[11px] mono text-zinc-400 truncate">
                BY <span className="text-white font-bold">404NYANFOUND</span>
                {commander?.commanderName && (
                  <span className="hidden sm:inline">
                    {' · '}CMDR <span className="text-white">{commander.commanderName}</span>
                  </span>
                )}
                {commander?.shipName && (
                  <span className="hidden md:inline">
                    {' · '}
                    <span style={{ color: 'var(--t-accent)' }}>
                      {commander.shipName} {commander.shipIdent ? `[${commander.shipIdent}]` : ''}
                    </span>
                  </span>
                )}
                {commander?.shipType && <span className="hidden lg:inline"> ({commander.shipType})</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs mono shrink-0">
            {/* View Switcher */}
            <div className="flex items-center gap-0.5 p-0.5 rounded border" style={{ borderColor: 'var(--t-border-white)' }}>
              <button
                onClick={() => setMode('galaxy')}
                className="px-2.5 py-1 rounded font-bold cursor-pointer transition"
                style={{ background: mode === 'galaxy' ? 'var(--t-accent)' : 'transparent', color: mode === 'galaxy' ? '#fff' : 'var(--t-muted)' }}
              >
                GALAXY
              </button>
              <button
                onClick={() => {
                  const curAddr = commander?.currentSystemAddress;
                  if (curAddr && selectedAddress !== curAddr) {
                    void selectSystemByAddress(curAddr, false, true);
                  } else if (selectedAddress) {
                    setMode('system');
                  }
                }}
                disabled={!commander?.currentSystemAddress && !selectedDetail}
                className="px-2.5 py-1 rounded font-bold cursor-pointer transition disabled:opacity-40"
                style={{ background: mode === 'system' ? 'var(--t-accent)' : 'transparent', color: mode === 'system' ? '#fff' : 'var(--t-muted)' }}
                title="Live tactical view of your ship's current system"
              >
                SYSTEM
              </button>
              <button
                onClick={() => {
                  setArchiveLocalReq(null);
                  setArchiveLookupReq(null);
                  setMode('archive');
                }}
                className="px-2.5 py-1 rounded font-bold cursor-pointer transition"
                style={{ background: mode === 'archive' ? 'var(--t-accent)' : 'transparent', color: mode === 'archive' ? '#fff' : 'var(--t-muted)' }}
                title="Cartographic Archive Query Terminal & External EDSM Simulator"
              >
                ARCHIVE
              </button>
              <button
                onClick={() => setMode('ship')}
                className="px-2.5 py-1 rounded font-bold cursor-pointer transition"
                style={{ background: mode === 'ship' ? 'var(--t-accent)' : 'transparent', color: mode === 'ship' ? '#fff' : 'var(--t-muted)' }}
              >
                SHIP
              </button>
              <button
                onClick={() => setMode('atlas')}
                className="px-2.5 py-1 rounded font-bold cursor-pointer transition"
                style={{ background: mode === 'atlas' ? 'var(--t-accent)' : 'transparent', color: mode === 'atlas' ? '#fff' : 'var(--t-muted)' }}
              >
                ATLAS
              </button>
            </div>

            {/* Quick Audio Mute */}
            <button
              onClick={() => void toggleMute()}
              className="p-1.5 rounded border hover:bg-white/10 cursor-pointer text-white"
              style={{ borderColor: 'var(--t-border-subtle)' }}
              title={settings?.audio.muted ? 'Unmute Audio' : 'Mute Audio'}
            >
              {settings?.audio.muted ? <VolumeX className="w-4 h-4 text-zinc-400" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {/* Stream Mode Toggle */}
            <button
              onClick={() => void toggleStreamMode()}
              className="p-1.5 rounded border hover:bg-white/10 cursor-pointer"
              style={{
                borderColor: streamMode ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                color: streamMode ? 'var(--t-accent)' : '#fff'
              }}
              title={streamMode ? 'Exit Stream Mode' : 'Enter Clean Stream Mode (hides sidebar & settings)'}
            >
              {streamMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            {/* Settings Gear (Hidden automatically in Stream Mode so API keys never leak!) */}
            {!streamMode && (
              <button
                onClick={() => setShowSettings(true)}
                className="p-1.5 rounded border hover:bg-white/10 cursor-pointer text-white"
                style={{ borderColor: 'var(--t-border-white)' }}
                title="Terminal Settings"
              >
                <SettingsIcon className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Live Telemetry & Subspace Status Strip */}
        <div
          className="flex items-center justify-between gap-3 px-4 py-1 border-t text-[11px] mono overflow-x-auto"
          style={{ borderColor: 'var(--t-border-subtle)', background: 'rgba(10, 10, 14, 0.92)' }}
        >
          {/* Left: Atomic Clock + Mission Elapsed Time, Flight Phase Annunciator, Fuel & Vehicle State */}
          <div className="flex items-center gap-2.5 shrink-0">
            <AtomicClockPill
              missionStartIso={(() => {
                const exps = atlas?.expeditions ?? [];
                const logged = exps.filter(e => !e.isCareerSummary && e.id > 0);
                const active = logged.length > 0
                  ? logged.find(e => !e.endedAt)
                  : exps.find(e => !e.endedAt);
                return active?.startedAt ?? null;
              })()}
            />

            {/* NASA Flight Phase Annunciator */}
            {(() => {
              const ls = shipTelemetry?.liveStatus;
              const phase = hyperspace.visible
                ? { label: 'HYPERSPACE', cls: 'border-rose-400/75 bg-rose-500/20 text-rose-200', dot: 'bg-rose-400' }
                : ls?.docked
                  ? { label: 'DOCKED', cls: 'border-amber-400/70 bg-amber-500/15 text-amber-200', dot: 'bg-amber-400' }
                  : ls?.onFoot
                    ? { label: 'SURFACE EVA', cls: 'border-purple-400/70 bg-purple-500/15 text-purple-200', dot: 'bg-purple-400' }
                    : ls?.inSrv
                      ? { label: 'SRV RECON', cls: 'border-amber-400/70 bg-amber-500/15 text-amber-200', dot: 'bg-amber-400' }
                      : ls?.glideMode
                        ? { label: 'ORBITAL GLIDE', cls: 'border-sky-400/70 bg-sky-500/15 text-sky-200', dot: 'bg-sky-400' }
                        : ls?.landed
                          ? { label: 'SURFACE LOCK', cls: 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200', dot: 'bg-emerald-400' }
                          : ls?.guiFocus === 10
                            ? { label: 'ORBITAL DSS', cls: 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200', dot: 'bg-emerald-400' }
                            : ls?.guiFocus === 9
                              ? { label: 'FSS SURVEY', cls: 'border-sky-400/70 bg-sky-500/15 text-sky-200', dot: 'bg-sky-400' }
                              : ls?.supercruise
                                ? { label: 'SUPERCRUISE', cls: 'border-white/25 bg-white/[0.05] text-zinc-200', dot: 'bg-emerald-400' }
                                : { label: 'STANDBY', cls: 'border-white/15 bg-white/[0.03] text-zinc-400', dot: 'bg-zinc-500' };
              return (
                <button
                  type="button"
                  onClick={() => { if (selectedAddress && (ls?.surfaceEngaged || ls?.docked || ls?.guiFocus === 9 || ls?.guiFocus === 10)) { setMode('system'); setSystemSubView('orrery'); } }}
                  className={`hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded border font-bold tracking-wider transition ${phase.cls} ${ls?.surfaceEngaged || ls?.docked ? 'cursor-pointer hover:brightness-125' : 'cursor-default'}`}
                  title={`Current Flight Phase: ${phase.label}${ls?.bodyName ? ` · ${ls.bodyName}` : ''}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${phase.label !== 'STANDBY' ? 'animate-pulse' : ''} ${phase.dot}`} />
                  <span className="text-[10px] opacity-65">PHASE</span>
                  <span>{phase.label}</span>
                </button>
              );
            })()}

            {commander && (() => {
              const scooping = !!shipTelemetry?.liveStatus?.scoopingFuel;
              const lowFuel = fuelPct > 0 && fuelPct < 20;
              const fuelTitle = scooping
                ? `Fuel Scooping active — Main: ${liveFuelMain.toFixed(2)}t / ${liveFuelCap.toFixed(0)}t${liveFuelRes !== null ? ` · Reservoir: ${liveFuelRes.toFixed(2)}t / ${liveFuelResCap.toFixed(2)}t` : ''}`
                : `Main Tank: ${liveFuelMain.toFixed(2)}t / ${liveFuelCap.toFixed(0)}t${liveFuelRes !== null ? ` · Active Reservoir: ${liveFuelRes.toFixed(2)}t / ${liveFuelResCap.toFixed(2)}t` : ''}`;
              return (
                <div
                  className={`flex items-center gap-2 px-2 py-0.5 rounded border transition-all ${scooping ? 'animate-pulse' : ''}`}
                  style={{
                    borderColor: scooping
                      ? 'rgba(251,191,36,0.8)'
                      : lowFuel
                        ? 'rgba(244,63,94,0.75)'
                        : 'var(--t-border-subtle)',
                    background: scooping
                      ? 'rgba(251,191,36,0.14)'
                      : lowFuel
                        ? 'rgba(244,63,94,0.12)'
                        : 'rgba(255,255,255,0.03)',
                    boxShadow: scooping ? '0 0 12px rgba(251,191,36,0.28)' : 'none'
                  }}
                  title={fuelTitle}
                >
                  <span className={scooping ? 'text-amber-300 font-bold' : lowFuel ? 'text-rose-300 font-bold' : 'text-zinc-400'}>
                    {scooping ? '⚡ SCOOP' : 'FUEL'}
                  </span>
                  <div className="w-16 flex flex-col gap-[2px]">
                    <div className="w-full h-1.5 rounded-full overflow-hidden bg-white/15">
                      <div
                        className="h-full transition-all duration-300"
                        style={{
                          width: `${fuelPct}%`,
                          background: scooping
                            ? 'linear-gradient(90deg, #f59e0b, #fef08a)'
                            : lowFuel
                              ? 'linear-gradient(90deg, #e11d48, #fb7185)'
                              : 'linear-gradient(90deg, var(--t-accent), #ffffff)'
                        }}
                      />
                    </div>
                    {fuelResPct !== null && (
                      <div className="w-full h-[2px] rounded-full overflow-hidden bg-white/10">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${fuelResPct}%`,
                            background: fuelResPct < 20 ? '#fbbf24' : '#38bdf8'
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <span className={scooping ? 'text-amber-200 font-bold' : lowFuel ? 'text-rose-200 font-bold' : 'text-white font-bold'}>
                    {liveFuelMain.toFixed(1)}t
                  </span>
                </div>
              );
            })()}

            {(shipTelemetry?.liveStatus?.docked || shipTelemetry?.liveStatus?.surfaceEngaged) && (() => {
              const ls = shipTelemetry.liveStatus;
              const label = ls.docked ? 'DOCKED' : ls.onFoot ? 'ON FOOT' : ls.inSrv ? 'SRV' : ls.glideMode ? 'GLIDE' : 'LANDED';
              const cls = ls.docked
                ? 'border-amber-400/75 bg-amber-500/15 text-amber-200'
                : ls.onFoot
                  ? 'border-purple-400/70 bg-purple-500/15 text-purple-200'
                  : ls.inSrv
                    ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                    : ls.glideMode
                      ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                      : 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200';
              const dotCls = ls.docked ? 'bg-amber-400' : ls.onFoot ? 'bg-purple-400' : ls.inSrv ? 'bg-amber-400' : ls.glideMode ? 'bg-sky-400' : 'bg-emerald-400';
              return (
                <button
                  type="button"
                  onClick={() => { if (selectedAddress) { setMode('system'); setSystemSubView('orrery'); } }}
                  className={`flex items-center gap-1.5 px-2 py-0.5 rounded border font-bold cursor-pointer hover:brightness-125 transition ${cls}`}
                  title={`${label}${ls.bodyName ? ` · ${ls.bodyName}` : ''} — Click to view in 3D Orrery`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${dotCls}`} />
                  {label}
                </button>
              );
            })()}
          </div>

          {/* Right: Archive, Cartographics, Subspace Relays & Live Status */}
          <div className="flex items-center gap-2 shrink-0">
            {stats && (
              <div className="hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <span className="text-zinc-300">{stats.totalSystems} SYS</span>
                <span className="text-zinc-600">·</span>
                <span className="text-sky-300 font-bold">{stats.totalTerraformables} TERRA</span>
              </div>
            )}

            {atlas && atlas.unsold.unsoldEstimatedValue > 0 && (
              <button
                onClick={() => setMode('atlas')}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.03] cursor-pointer hover:bg-white/10"
                style={{ borderColor: 'var(--t-border-subtle)' }}
                title="Unsold Universal Cartographics at risk — click to open Atlas"
              >
                <span className="text-zinc-400">UNSOLD</span>
                <span className="font-bold" style={{ color: 'var(--t-accent)' }}>{formatCredits(atlas.unsold.unsoldEstimatedValue)}</span>
              </button>
            )}

            {!streamMode && edsmBulkProgress.isRunning && (
              <button
                onClick={() => setShowSettings(true)}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded border border-amber-400/60 bg-amber-500/15 text-amber-300 font-bold cursor-pointer hover:brightness-110"
                title={edsmBulkProgress.message}
              >
                <Radio className="w-3 h-3 animate-pulse" />
                EDSM {edsmBulkProgress.phase.toUpperCase()}
              </button>
            )}

            {!streamMode && commander && commander.pendingEdsmUplinks > 0 && (
              <button
                onClick={() => void api.uplinkEdsmNow()}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded border font-bold cursor-pointer hover:brightness-110"
                style={{ borderColor: 'var(--t-accent)', background: 'var(--t-accent-soft)', color: '#fff' }}
                title="Click to uplink queued events to EDSM now"
              >
                <Radio className="w-3 h-3 animate-pulse" style={{ color: 'var(--t-accent)' }} />
                {commander.pendingEdsmUplinks}
              </button>
            )}

            {!streamMode && settings?.edsm?.publicLookupsEnabled && (
              <EdsmRatePill rateLimit={edsmRateLimit} onClick={() => setShowSettings(true)} />
            )}

            {!streamMode && (settings?.eddn?.listenEnabled || settings?.eddn?.transmitEnabled) && (
              <button
                onClick={() => setShowEddnPopover(v => !v)}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded border cursor-pointer transition hover:brightness-125"
                style={{
                  borderColor: eddnStatus.listenerConnected || eddnStatus.transmitEnabled ? 'rgba(34,211,238,0.55)' : 'var(--t-border-subtle)',
                  background: eddnStatus.listenerConnected ? 'rgba(34,211,238,0.1)' : 'rgba(255,255,255,0.03)'
                }}
                title={`EDDN ${eddnStatus.statusMessage} — Click for live TX/RX telemetry`}
              >
                <span className="flex items-end gap-[1.5px] h-2.5" aria-hidden="true">
                  <span
                    className={`w-[2px] h-2.5 rounded-sm ${eddnStatus.listenerConnected ? 'bg-cyan-400 dsn-wave-bar' : 'bg-zinc-600'}`}
                    style={{ animationDelay: '0s' }}
                  />
                  <span
                    className={`w-[2px] h-1.5 rounded-sm ${eddnStatus.listenerConnected ? 'bg-cyan-300 dsn-wave-bar' : 'bg-zinc-600'}`}
                    style={{ animationDelay: '0.22s' }}
                  />
                  <span
                    className={`w-[2px] h-2.5 rounded-sm ${eddnStatus.listenerConnected ? 'bg-cyan-400 dsn-wave-bar' : 'bg-zinc-600'}`}
                    style={{ animationDelay: '0.44s' }}
                  />
                </span>
                <span className="font-bold text-cyan-300">DSN·EDDN</span>
                <span
                  className={`font-bold transition-colors ${eddnTxFlash ? 'text-white' : eddnStatus.transmitEnabled ? 'text-red-400' : 'text-zinc-500'}`}
                  title={`EDDN Transmit Rate: ${eddnStatus.txPerMinute}/min (${eddnStatus.txSent} total this session)`}
                >
                  ↑{eddnStatus.txPerMinute}/m
                </span>
                <span
                  className={`font-bold transition-colors ${eddnRxFlash ? 'text-emerald-300' : 'text-cyan-200'}`}
                  title={`EDDN Exploration Receive Rate: ${eddnStatus.rxPerSecond.toFixed(1)}/s · ${eddnStatus.rxPerMinute}/min (${eddnStatus.rxProcessed} kept, ${eddnStatus.rxDropped} noise skipped)`}
                >
                  ↓{eddnStatus.rxPerSecond >= 1 ? `${eddnStatus.rxPerSecond.toFixed(1)}/s` : `${eddnStatus.rxPerMinute}/m`}
                </span>
              </button>
            )}

            {!streamMode && discordStatus.connected && (
              <div className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-400/50 bg-indigo-500/15 text-indigo-300 font-bold">
                DISCORD
              </div>
            )}

            {!streamMode && twitchStatus.connected && (
              <div className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded border border-purple-400/50 bg-purple-500/15 text-purple-300 font-bold">
                TWITCH
              </div>
            )}

            <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded border ${connected ? 'border-emerald-400/45 bg-emerald-500/10 text-emerald-300' : 'border-red-500/45 bg-red-500/10 text-red-300'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'}`} />
              <span className="font-bold">{importProgress.isImporting ? 'SYNC' : (connected ? 'LIVE' : 'OFF')}</span>
            </div>
          </div>
        </div>

        {/* Row 3: Live Graphics Engine, CPU/GPU, VRAM & Worker Thread Telemetry Strip */}
        <RenderTelemetryStrip
          streamMode={streamMode}
          onOpenGraphicsSettings={() => {
            setSettingsInitialTab('graphics');
            setShowSettings(true);
          }}
          onToggleTargetFps={nextFps => {
            const savedGfx = saveGraphicsPrefs({ targetFps: nextFps });
            if (settings) {
              const nextSettings: AppSettings = { ...settings, graphics: savedGfx };
              setSettings(nextSettings);
              void api.saveSettings(nextSettings).catch(() => {});
            }
          }}
          onToggleAutoIdleFps={nextIdle => {
            const savedGfx = saveGraphicsPrefs({ autoIdleFps: nextIdle });
            if (settings) {
              const nextSettings: AppSettings = { ...settings, graphics: savedGfx };
              setSettings(nextSettings);
              void api.saveSettings(nextSettings).catch(() => {});
            }
          }}
        />
      </header>

      {/* MAIN WORKSPACE CONTAINER (fills exact remaining height below header — zero collision possible!) */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
      <main
        className="relative w-full h-full overflow-hidden"
        style={portholeTransparent ? { clipPath: portholeDims.clipPath } : undefined}
      >
        {/* C.E.P.H.E.U.S. Acronym Breakdown Popover */}
        {showAcronymCard && (
          <div
            className="absolute top-3 left-3.5 z-50 w-80 max-w-[calc(100vw-2rem)] hud-panel hud-cut p-4 mono text-xs space-y-2.5"
            style={{ boxShadow: '0 0 36px rgba(0,0,0,0.92)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold tracking-[0.2em] text-white">WHAT IS C.E.P.H.E.U.S.?</span>
              <button
                onClick={() => setShowAcronymCard(false)}
                className="px-1.5 py-0.5 rounded border text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
                style={{ borderColor: 'var(--t-border-subtle)' }}
              >
                ✕
              </button>
            </div>
            <div className="white-rule" />
            <div className="space-y-1 text-[12px]">
              {[
                ['C', 'artographic'],
                ['E', 'xploration,'],
                ['P', 'lanetary'],
                ['H', 'ierarchy &'],
                ['E', 'xoplanet'],
                ['U', 'tility'],
                ['S', 'uite']
              ].map(([letter, rest], idx) => (
                <div key={idx} className="flex items-baseline gap-1.5">
                  <span className="font-bold text-sm w-4 text-center" style={{ color: 'var(--t-accent)' }}>{letter}</span>
                  <span className="text-zinc-200 tracking-wide">{letter}{rest}</span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t text-[11px] text-zinc-400 space-y-1" style={{ borderColor: 'var(--t-border-subtle)' }}>
              <div>Created by <strong className="text-white">CMDR 404NyanFound</strong></div>
              <div>Twitch viewers can type <code className="text-white">!cepheus</code> or <code className="text-white">!help</code> in chat.</div>
            </div>
          </div>
        )}
        {/* Real-Time EDDN Telemetry Monitor Popover */}
        {showEddnPopover && (
          <div
            className="absolute top-3 right-3.5 z-50 w-96 max-w-[calc(100vw-2rem)] hud-panel hud-cut p-4 mono text-xs space-y-2.5"
            style={{ boxShadow: '0 0 36px rgba(0,0,0,0.92)' }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${eddnStatus.listenerConnected ? 'bg-cyan-400 animate-pulse' : 'bg-zinc-500'}`} />
                <span className="font-bold tracking-[0.16em] text-white">EDDN LIVE TELEMETRY</span>
              </div>
              <button
                onClick={() => setShowEddnPopover(false)}
                className="px-1.5 py-0.5 rounded border text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
                style={{ borderColor: 'var(--t-border-subtle)' }}
              >
                ✕
              </button>
            </div>
            <div className="white-rule" />
            <div className="grid grid-cols-4 gap-1.5 text-center text-[11px]">
              <div className="p-1.5 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-zinc-400">TX ↑</div>
                <div className="font-bold text-red-400">{eddnStatus.txPerMinute}/m</div>
                <div className="text-[9px] text-zinc-500">{eddnStatus.txSent} tot</div>
              </div>
              <div className="p-1.5 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-zinc-400">RX ↓</div>
                <div className="font-bold text-cyan-300">
                  {eddnStatus.rxPerSecond >= 1 ? `${eddnStatus.rxPerSecond.toFixed(1)}/s` : `${eddnStatus.rxPerMinute}/m`}
                </div>
                <div className="text-[9px] text-zinc-500">{eddnStatus.rxProcessed} tot</div>
              </div>
              <div className="p-1.5 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-zinc-400">SKIPPED</div>
                <div className="font-bold text-zinc-300">{eddnStatus.rxDropped}</div>
                <div className="text-[9px] text-zinc-500">noise</div>
              </div>
              <div className="p-1.5 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-zinc-400">GAP-FILL</div>
                <div className="font-bold text-emerald-300">{eddnStatus.gapFillsCompleted}</div>
                <div className="text-[9px] text-zinc-500">EDSM</div>
              </div>
            </div>
            <div className="text-[11px] text-zinc-400 flex items-center justify-between">
              <span>{eddnStatus.statusMessage}</span>
              <span className={eddnStatus.transmitEnabled ? 'text-emerald-300 font-bold' : 'text-zinc-500'}>
                TX: {eddnStatus.transmitEnabled ? (eddnStatus.useTestSchema ? 'TEST' : 'LIVE') : 'OFF'}
              </span>
            </div>
            {eddnStatus.lastError && <div className="text-[11px] text-red-400 truncate">{eddnStatus.lastError}</div>}
            <div className="space-y-1 max-h-44 overflow-y-auto t-scroll">
              {eddnBlips.length === 0 ? (
                <div className="text-[11px] text-zinc-500 py-2 text-center">Awaiting live exploration events from EDDN relay...</div>
              ) : (
                eddnBlips.slice(0, 10).map(b => (
                  <div
                    key={b.id}
                    onClick={() => {
                      setMode('galaxy');
                      setFocusTrigger(p => ({ x: b.x, y: b.y, z: b.z, dist: 1600, seq: (p?.seq ?? 0) + 1 }));
                    }}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white/[0.03] hover:bg-white/10 cursor-pointer text-[11px]"
                    title="Click to pan 3D Galaxy Map to this live EDDN event"
                  >
                    <span className="truncate text-white">
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full mr-1.5"
                        style={{
                          background: b.kind === 'exotic' ? '#ff2e4c' : b.kind === 'highvalue' ? '#34d399' : b.kind === 'nearby' ? '#f59e0b' : '#38bdf8'
                        }}
                      />
                      <strong>{b.systemName}</strong> · <span className="text-zinc-400">{b.detail}</span>
                    </span>
                    {b.distanceFromCmdrLy !== null && (
                      <span className="text-zinc-400 shrink-0">{Math.round(b.distanceFromCmdrLy).toLocaleString()} Ly</span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Persistent Pitch-Black 3D Galactic Map (pauses GPU rendering automatically when another tab is open!) */}
        <GalaxyMap3D
          active={mode === 'galaxy'}
          showRegions={showGalacticRegions}
          activeExpeditionStartedAt={(() => {
            const exps = atlas?.expeditions ?? [];
            const logged = exps.filter(e => !e.isCareerSummary && e.id > 0);
            const active = logged.length > 0
              ? logged.find(e => !e.endedAt)
              : exps.find(e => !e.endedAt);
            return active?.startedAt ?? null;
          })()}
          systems={systems}
          edsmAnchors={visibleAnchors}
          showAnchors={settings?.edsm.showAnchorsOnMap ?? true}
          spanshRadarSystems={spanshRadar?.systems ?? []}
          showSpanshRadar={settings?.eddn?.showSpanshSectorRadar ?? true}
          showDensityTunnels={settings?.eddn?.showDensityTunnels ?? true}
          spanshRadarRadiusLy={spanshRadar?.radiusLy ?? settings?.eddn?.spanshSectorRadiusLy ?? 250}
          eddnBlips={eddnBlips}
          showEddnBlips={settings?.eddn?.showBlipsOnMap ?? true}
          proximityAlert={proximityAlert}
          hyperspaceJump={hyperspaceJumpProp}
          filteredIds={filteredIdSet}
          jumpHistory={jumpHistory}
          navRoute={commander?.activeNavRoute ?? []}
          currentSystemAddress={commander?.currentSystemAddress ?? null}
          selectedSystemAddress={selectedAddress}
          shipType={shipTelemetry?.loadout?.ship ?? commander?.shipType ?? null}
          theme={theme}
          autoOrbitDrift={settings?.autoOrbitDrift ?? true}
          streamMode={streamMode}
          replayActive={replayActive}
          replayScope={replayScope}
          onReplayActiveChange={active => {
            setReplayActive(active);
            if (!active) setReplayScope(null);
          }}
          hudInsets={hudInsets}
          cameraBookmarkTrigger={bookmarkTrigger}
          focusTargetTrigger={focusTrigger}
          onSelectSystem={addr => {
            if (settings) audioEngine.playUiClick(settings.audio);
            setSelectedSpanshStar(null);
            void selectSystemByAddress(addr, true, false);
          }}
          onSelectSpanshStar={star => {
            if (settings) audioEngine.playUiClick(settings.audio);
            const starNameL = star.name.trim().toLowerCase();
            const localMatch = systemsRef.current.find(
              s =>
                (star.systemAddress && s.systemAddress === star.systemAddress) ||
                s.name.trim().toLowerCase() === starNameL
            );
            if (localMatch) {
              setSelectedSpanshStar(null);
              void selectSystemByAddress(localMatch.systemAddress, true, false);
              return;
            }
            setSelectedDetail(null);
            setSelectedAddress(null);
            setSelectedSpanshStar(star);
            setShowOverview(true);
          }}
        />

      {/* LIVE EXPLORATION TOAST BANNER */}
      {toast && (
        <div
          key={toast.id}
          onAnimationEnd={() => setToast(null)}
          className="toast-anim fixed top-[124px] left-1/2 z-50 pointer-events-none hud-panel hud-cut px-5 py-3 text-center mono min-w-[340px] max-w-lg"
          style={{
            borderColor:
              toast.severity === 'success' ? '#34d399'
                : toast.severity === 'phenomenon' ? '#c084fc'
                : toast.severity === 'highlight' ? 'var(--t-accent)'
                : '#ffffff',
            boxShadow: '0 0 32px rgba(0,0,0,0.85)'
          }}
        >
          <div
            className="text-xs font-bold tracking-[0.2em]"
            style={{
              color:
                toast.severity === 'success' ? '#34d399'
                  : toast.severity === 'phenomenon' ? '#c084fc'
                  : toast.severity === 'highlight' ? 'var(--t-accent)'
                  : '#ffffff'
            }}
          >
            ◆ {toast.title}
          </div>
          {toast.subtitle && <div className="text-xs text-white mt-1">{toast.subtitle}</div>}
        </div>
      )}

      {/* ========================================================= */}
      {/* TIER 1 & TIER 2: GALACTIC MAP HUD OVERLAYS                */}
      {/* ========================================================= */}
      {mode === 'galaxy' && (
        <div className="absolute inset-0 z-20 pointer-events-none">
          {/* COLLAPSED SECTOR INDEX PILL (on narrow windows or when user collapses sidebar) */}
          {!streamMode && !showLeftSidebar && (
            <button
              onClick={() => {
                setSidebarOpen(true);
                if (isCompactWindow) setShowOverview(false);
              }}
              className="pointer-events-auto absolute top-4 left-4 hud-panel rounded px-3 py-2 text-xs mono font-bold text-white flex items-center gap-2 cursor-pointer hover:brightness-125"
            >
              <PanelLeftOpen className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
              SECTOR INDEX ({filteredSystems.length})
            </button>
          )}

          {/* LEFT SECTOR INDEX SIDEBAR (hidden in Stream Mode or collapsed) */}
          {showLeftSidebar && (
            <aside
              className="pointer-events-auto absolute top-4 left-4 w-72 hud-panel rounded flex flex-col overflow-hidden transition-all duration-200"
              style={{ bottom: `${galaxyBottomPx}px` }}
            >
              <div className="p-3 border-b" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold tracking-[0.18em] mono text-white">SECTOR INDEX</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs mono font-bold" style={{ color: 'var(--t-accent)' }}>
                      {filteredSystems.length} / {systems.length}
                    </span>
                    <button
                      onClick={() => setSidebarOpen(false)}
                      className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
                      title="Collapse Sector Index"
                    >
                      <PanelLeftClose className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="white-rule mb-2.5" />

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
                  <input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search system..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded text-xs mono outline-none border bg-black text-white"
                    style={{ borderColor: 'var(--t-border-white)' }}
                  />
                </div>

                <div className="flex flex-wrap gap-1 mt-2">
                  {(
                    [
                      ['all', 'ALL'],
                      ['terraformable', 'TERRA'],
                      ['unmapped', 'NEEDS DSS'],
                      ['incomplete', 'INCOMPLETE'],
                      ['route', 'NAVROUTE'],
                      ['phenomena', 'PHENOMENA'],
                      ['uncharted', '1ST / NEW']
                    ] as [FilterMode, string][]
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => setFilter(k)}
                      className="px-2 py-0.5 rounded text-[11px] mono cursor-pointer font-bold transition"
                      style={{
                        background: filter === k ? 'var(--t-accent)' : 'rgba(255,255,255,0.06)',
                        color: filter === k ? '#fff' : 'var(--t-muted)'
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* System List */}
              <div className="flex-1 overflow-y-auto t-scroll p-2 space-y-1.5">
                {loading ? (
                  <div className="text-xs mono text-zinc-400 p-4 text-center">Loading cartography archive...</div>
                ) : filteredSystems.length === 0 ? (
                  <div className="text-xs mono text-zinc-400 p-4 text-center">No matching systems found.</div>
                ) : (
                  filteredSystems.slice(0, 250).map(s => {
                    const isSel = s.systemAddress === selectedAddress;
                    const isHere = s.systemAddress === commander?.currentSystemAddress;
                    const isIncomplete =
                      s.visited && !s.allBodiesFound && (s.bodyCount === 0 || s.scannedBodyCount < s.bodyCount);
                    const dssTotal = s.priorityDssTotalCount ?? (s.unmappedHighValueCount > 0 ? s.unmappedHighValueCount : 0);
                    const dssMapped = s.priorityDssMappedCount ?? Math.max(0, dssTotal - s.unmappedHighValueCount);
                    return (
                      <div
                        key={s.systemAddress}
                        onClick={() => {
                          if (settings) audioEngine.playUiClick(settings.audio);
                          void selectSystemByAddress(s.systemAddress, true, false);
                        }}
                        className="p-2 rounded border cursor-pointer transition hover:bg-white/[0.06]"
                        style={{
                          borderColor: isSel
                            ? 'var(--t-accent)'
                            : isIncomplete
                              ? 'rgba(245,158,11,0.38)'
                              : 'var(--t-border-subtle)',
                          background: isSel
                            ? 'var(--t-accent-soft)'
                            : isIncomplete
                              ? 'rgba(245,158,11,0.04)'
                              : 'rgba(255,255,255,0.02)'
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ background: getStarColor(s.primaryStarClass) }}
                            />
                            <span className="text-xs font-bold mono truncate text-white">{s.displayName}</span>
                          </div>
                          <span
                            className="text-[10px] mono font-bold px-1.5 py-0.5 rounded shrink-0"
                            style={{
                              background: isHere ? 'rgba(52,211,153,0.2)' : s.visited ? 'rgba(255,255,255,0.1)' : 'var(--t-accent-soft)',
                              color: isHere ? '#34d399' : s.visited ? '#fff' : 'var(--t-accent)'
                            }}
                          >
                            {isHere ? 'HERE' : s.visited ? 'VISITED' : 'UNVISITED'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[11px] mono text-zinc-400">
                          <span className="flex items-center gap-1.5">
                            <span
                              className={isIncomplete ? 'text-amber-300 font-bold' : ''}
                              title={
                                isIncomplete
                                  ? `Incomplete FSS scan (${s.scannedBodyCount}/${s.bodyCount || '?'} bodies cataloged)`
                                  : undefined
                              }
                            >
                              {isIncomplete ? '⚠ ' : ''}
                              {s.scannedBodyCount}/{s.bodyCount || s.scannedBodyCount}b
                              {s.hasNotablePhenomena ? ' · ✦NSP' : ''}
                            </span>
                            {queryingSystems.has(s.systemAddress) ? (
                              <span className="inline-flex items-center gap-1 text-cyan-300 font-bold" title="Querying EDSM...">
                                <RefreshCw className="w-2.5 h-2.5 animate-spin" /> EDSM
                              </span>
                            ) : s.edsmCoordsLocked === true ? (
                              <span
                                className="text-emerald-400 font-bold"
                                title={
                                  s.edsmTrilaterationAnchors
                                    ? `EDSM Confirmed Locked (Green) · ${s.edsmTrilaterationAnchors} verified anchors`
                                    : 'EDSM Confirmed Locked (Green)'
                                }
                              >
                                ●LOCK{s.edsmTrilaterationAnchors ? `·${s.edsmTrilaterationAnchors}A` : ''}
                              </span>
                            ) : s.edsmLocallyTrilaterated ? (
                              <span
                                className="text-sky-400 font-bold"
                                title={
                                  s.edsmTrilaterationAnchors
                                    ? `Locally Locked via ${s.edsmTrilaterationAnchors} verified anchors — EDSM stays Orange until a 2nd CMDR visits`
                                    : 'Locally Locked & Submitted — EDSM stays Orange until a 2nd CMDR visits (skipped by auto-trilaterate)'
                                }
                              >
                                ◆LOCAL{s.edsmTrilaterationAnchors ? `·${s.edsmTrilaterationAnchors}A` : ''}
                              </span>
                            ) : s.edsmCoordsLocked === false ? (
                              <span className="text-amber-400 font-bold" title={s.edsmNeedsMoreAnchors ? 'EDSM Needs More Anchors' : 'EDSM Unlocked (Orange)'}>
                                {s.edsmNeedsMoreAnchors ? '⚠ANCHORS' : '◐OPEN'}
                              </span>
                            ) : s.edsmKnown === false ? (
                              <span className="text-zinc-500 font-bold" title="Not on EDSM record yet — click system to lock & register">
                                ○NEW
                              </span>
                            ) : s.edsmKnown === true ? (
                              <span className="text-sky-400/70 font-bold" title="Known on EDSM (lock status pending verification)">
                                ·EDSM
                              </span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {dssTotal > 0 && (
                              <span
                                className={
                                  dssMapped >= dssTotal
                                    ? 'text-emerald-300 font-bold'
                                    : 'text-amber-300 font-bold'
                                }
                                title={`Priority DSS targets mapped: ${dssMapped} / ${dssTotal}`}
                              >
                                DSS {dssMapped}/{dssTotal}
                                {dssMapped >= dssTotal ? '✓' : ''}
                              </span>
                            )}
                            <span className={s.terraformableCount > 0 ? 'text-sky-300 font-bold' : ''}>
                              {s.terraformableCount > 0 ? `${s.terraformableCount} Terra` : formatCredits(s.totalEstimatedValue)}
                            </span>
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Camera Bookmark & Map Overlay Footer (2-row clean layout — zero overlap!) */}
              <div className="p-1.5 border-t flex flex-col gap-1 text-[10px] mono bg-black/60" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="grid grid-cols-4 gap-1">
                  <button
                    onClick={() => setBookmarkTrigger(p => ({ kind: 'ship', seq: (p?.seq ?? 0) + 1 }))}
                    className="px-1.5 py-1 rounded border text-white hover:bg-white/10 cursor-pointer flex items-center justify-center gap-1"
                    style={{ borderColor: 'var(--t-border-white)' }}
                    title="Focus Current Ship"
                  >
                    <Crosshair className="w-2.5 h-2.5 shrink-0" /> SHIP
                  </button>
                  <button
                    onClick={() => setBookmarkTrigger(p => ({ kind: 'route', seq: (p?.seq ?? 0) + 1 }))}
                    className="px-1.5 py-1 rounded border text-white hover:bg-white/10 cursor-pointer text-center"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                    title="Frame Active Route"
                  >
                    ROUTE
                  </button>
                  <button
                    onClick={() => setBookmarkTrigger(p => ({ kind: 'sol', seq: (p?.seq ?? 0) + 1 }))}
                    className="px-1.5 py-1 rounded border text-white hover:bg-white/10 cursor-pointer text-center"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                    title="Focus Sol"
                  >
                    SOL
                  </button>
                  <button
                    onClick={() => setBookmarkTrigger(p => ({ kind: 'all', seq: (p?.seq ?? 0) + 1 }))}
                    className="px-1.5 py-1 rounded border text-white hover:bg-white/10 cursor-pointer text-center"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                    title="Fit Entire Galaxy"
                  >
                    ALL
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  {jumpHistory.length >= 2 && (
                    <button
                      onClick={() => {
                        setReplayScope(null);
                        setReplayActive(v => !v);
                      }}
                      className="flex-1 px-1.5 py-1 rounded border cursor-pointer font-bold flex items-center justify-center gap-1 whitespace-nowrap"
                      style={{
                        borderColor: replayActive ? '#34d399' : 'var(--t-border-subtle)',
                        background: replayActive ? 'rgba(52,211,153,0.18)' : 'transparent',
                        color: replayActive ? '#6ee7b7' : '#e4e4e7'
                      }}
                      title="Replay your entire expedition jump-by-jump across the 3D Milky Way"
                    >
                      <Play className="w-2.5 h-2.5 shrink-0" /> REPLAY
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setShowGalacticRegions(prev => {
                        const next = !prev;
                        try { window.localStorage.setItem('cepheus_show_regions', next ? '1' : '0'); } catch {}
                        return next;
                      });
                    }}
                    className="flex-1 px-1.5 py-1 rounded border cursor-pointer font-bold whitespace-nowrap text-center"
                    style={{
                      borderColor: showGalacticRegions ? '#f59e0b' : 'var(--t-border-subtle)',
                      color: showGalacticRegions ? '#fbbf24' : 'var(--t-muted)'
                    }}
                    title="Toggle 42 Elite Dangerous Codex Galactic Region Outlines"
                  >
                    REG:{showGalacticRegions ? 'ON' : 'OFF'}
                  </button>
                  <button
                    onClick={() => void toggleAutoOrbit()}
                    className="flex-1 px-1.5 py-1 rounded border cursor-pointer font-bold whitespace-nowrap text-center"
                    style={{
                      borderColor: settings?.autoOrbitDrift ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                      color: settings?.autoOrbitDrift ? 'var(--t-accent)' : 'var(--t-muted)'
                    }}
                    title="Toggle Galaxy Auto-Orbit Drift"
                  >
                    ORB:{settings?.autoOrbitDrift ? 'ON' : 'OFF'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={() => void toggleSpanshRadar()}
                    className="px-1.5 py-1 rounded border cursor-pointer font-bold whitespace-nowrap text-center"
                    style={{
                      borderColor: (settings?.eddn.showSpanshSectorRadar ?? true) ? '#14b8a6' : 'var(--t-border-subtle)',
                      color: (settings?.eddn.showSpanshSectorRadar ?? true) ? '#2dd4bf' : 'var(--t-muted)'
                    }}
                    title={`Toggle Dim Spansh Sector Radar (${spanshRadar?.systems.length ?? 0} nearby explored systems within ${Math.round(spanshRadar?.radiusLy ?? settings?.eddn.spanshSectorRadiusLy ?? 250)} Ly)`}
                  >
                    RADAR:{(settings?.eddn.showSpanshSectorRadar ?? true) ? 'ON' : 'OFF'}
                  </button>
                  <button
                    onClick={() => void toggleDensityTunnels()}
                    className="px-1.5 py-1 rounded border cursor-pointer font-bold whitespace-nowrap text-center"
                    style={{
                      borderColor: (settings?.eddn.showDensityTunnels ?? true) ? '#38bdf8' : 'var(--t-border-subtle)',
                      color: (settings?.eddn.showDensityTunnels ?? true) ? '#7dd3fc' : 'var(--t-muted)'
                    }}
                    title="Toggle 3D Holographic Exploration Density Highways & Nebula Hotspot Shells (computed live from Spansh star density)"
                  >
                    TUNNELS:{(settings?.eddn.showDensityTunnels ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            </aside>
          )}

          {/* IDLE SHIP STATUS FLOATING WIDGET (when no System Overview card is open) */}
          {!showOverview && commander && shipTelemetry && (
            <IdleShipStatusWidget
              commander={commander}
              ship={shipTelemetry}
              onOpenShipTab={() => setMode('ship')}
            />
          )}

          {/* LOFI SCI-FI "INCOMING TRANSMISSIONS" SUBSPACE MINI-TERMINAL */}
          {settings?.eddn?.listenEnabled && settings?.eddn?.showTransmissionsTerminal && !replayActive && (
            <IncomingTransmissionsTerminal
              blips={eddnBlips}
              status={eddnStatus}
              leftOffsetPx={
                showLeftSidebar
                  ? 316
                  : (portholeEnabled && !portholeDims.isRight && portholeDims.isBottom
                      ? portholeDims.leftPad + portholeDims.w + 16
                      : 16)
              }
              rightOffsetPx={showOverview ? 404 : 16}
              bottomOffsetPx={galaxyBottomPx}
              onFocusBlip={b => {
                setFocusTrigger(p => ({ x: b.x, y: b.y, z: b.z, dist: 1400, seq: (p?.seq ?? 0) + 1 }));
              }}
            />
          )}

          {/* TIER 2: SYSTEM FOCUS OVERVIEW CARD */}
          {showOverview && (selectedDetail || selectedWaypoint || selectedSpanshStar) && (
            <aside
              className="pointer-events-auto absolute top-4 right-4 w-80 xl:w-96 hud-panel hud-cut p-4 animate-slide-in overflow-y-auto t-scroll transition-all duration-200"
              style={{ bottom: `${galaxyBottomPx}px` }}
            >
              {selectedSpanshStar ? (
                <div className="space-y-3 text-xs mono">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold tracking-widest text-teal-300">SPANSH SECTOR RADAR CONTACT</div>
                      <h2 className="text-lg font-bold text-white mt-0.5">{selectedSpanshStar.displayName}</h2>
                      <div className="text-zinc-400">
                        X {selectedSpanshStar.x.toFixed(1)} · Y {selectedSpanshStar.y.toFixed(1)} · Z {selectedSpanshStar.z.toFixed(1)}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setSelectedSpanshStar(null);
                        setShowOverview(false);
                      }}
                      className="px-2 py-1 rounded border text-white cursor-pointer"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="white-rule" />
                  <div className="flex flex-wrap gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-teal-500/20 text-teal-200 border border-teal-400/50 font-bold">
                      {selectedSpanshStar.isComplete ? '● SPANSH COMPLETE' : '◐ SPANSH PARTIAL'}
                    </span>
                    {selectedSpanshStar.primaryStarClass && (
                      <span className="px-2 py-0.5 rounded bg-white text-black font-bold">
                        {selectedSpanshStar.primaryStarClass === 'H' ? 'BLACK HOLE' : `CLASS ${selectedSpanshStar.primaryStarClass}`}
                      </span>
                    )}
                    {selectedSpanshStar.hasLocalFullCache && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/45 font-bold">
                        CACHED LOCALLY
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <div className="text-[10px] text-zinc-400">DIST FROM SHIP</div>
                      <div className="font-bold text-white mt-0.5">{selectedSpanshStar.distanceFromShip.toFixed(1)} Ly</div>
                    </div>
                    <div className="p-2 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <div className="text-[10px] text-zinc-400">CATALOGED BODIES</div>
                      <div className="font-bold text-white mt-0.5">
                        {selectedSpanshStar.scannedBodies}/{selectedSpanshStar.bodyCount || selectedSpanshStar.scannedBodies}
                      </div>
                    </div>
                  </div>
                  {selectedSpanshStar.estimatedValue > 0 && (
                    <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <div className="text-[10px] text-zinc-400">EST. MAPPING VALUE</div>
                      <div className="font-bold text-emerald-300 mt-0.5">{formatCredits(selectedSpanshStar.estimatedValue)}</div>
                    </div>
                  )}
                  <button
                    onClick={() => {
                      const targetName = selectedSpanshStar.name;
                      openArchiveRemoteLookup(targetName, false);
                    }}
                    className="w-full py-2 rounded font-bold tracking-[0.14em] cursor-pointer bg-teal-600/25 hover:bg-teal-600/35 border border-teal-400/55 text-teal-200 transition flex items-center justify-center gap-2"
                  >
                    <Compass className="w-4 h-4" /> SIMULATE IN ARCHIVE (SPANSH) →
                  </button>
                </div>
              ) : selectedDetail ? (
                <SystemOverviewCard
                  detail={selectedDetail}
                  isCurrentShip={selectedDetail.system.systemAddress === commander?.currentSystemAddress}
                  notesDraft={notesDraft}
                  notesSaved={notesSaved}
                  streamMode={streamMode}
                  trilaterateMsg={trilaterateMsg}
                  isQueryingEdsm={queryingSystems.has(selectedDetail.system.systemAddress) || edsmChecking}
                  anchorPullCount={settings?.edsm.anchorPullCount ?? 8}
                  onNotesChange={setNotesDraft}
                  onSaveNotes={handleSaveNotes}
                  onTrilaterate={handleTrilaterateSystem}
                  onPullAnchorsAndRetry={handlePullMoreAnchorsAndRetry}
                  onClose={() => {
                    setShowOverview(false);
                    setTrilaterateMsg(null);
                  }}
                  onOpenSystemMap={bodyId => {
                    const isCur = selectedDetail.system.systemAddress === commander?.currentSystemAddress;
                    if (!isCur) {
                      openArchiveLocalSystem(selectedDetail.system.systemAddress, bodyId);
                    } else {
                      if (bodyId !== undefined) setSelectedBodyId(bodyId);
                      setMode('system');
                    }
                  }}
                />
              ) : selectedWaypoint ? (
                <div className="space-y-3 text-xs mono">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold tracking-widest" style={{ color: 'var(--t-accent)' }}>PLOTTED NAVROUTE WAYPOINT</div>
                      <h2 className="text-lg font-bold text-white mt-0.5">{selectedWaypoint.displayName}</h2>
                      <div className="text-zinc-400">
                        X {selectedWaypoint.x.toFixed(1)} · Y {selectedWaypoint.y.toFixed(1)} · Z {selectedWaypoint.z.toFixed(1)}
                      </div>
                    </div>
                    <button onClick={() => setShowOverview(false)} className="px-2 py-1 rounded border text-white cursor-pointer" style={{ borderColor: 'var(--t-border-white)' }}>✕</button>
                  </div>
                  <div className="white-rule" />
                  <div className="flex flex-wrap gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-white/10 text-white border border-white/25 font-bold">NOT YET VISITED</span>
                    <span className="px-2 py-0.5 rounded bg-white text-black font-bold">
                      {selectedWaypoint.starClass === 'H' ? 'BLACK HOLE' : `CLASS ${selectedWaypoint.starClass}`}
                    </span>
                    <span className={`px-2 py-0.5 rounded font-bold ${isStarClassScoopable(selectedWaypoint.starClass) ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>
                      {isStarClassScoopable(selectedWaypoint.starClass) ? 'SCOOPABLE (KGBFOAM)' : 'NON-SCOOPABLE'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                    <div className="text-zinc-400">EDSM STATUS</div>
                    <div className="font-bold mt-0.5 text-white">
                      {selectedWaypoint.edsmKnown === true
                        ? `KNOWN ON EDSM${selectedWaypoint.edsmBodyCount ? ` (${selectedWaypoint.edsmBodyCount} bodies)` : ''}`
                        : selectedWaypoint.edsmKnown === false
                          ? 'EDSM: NOT ON RECORD'
                          : 'Not checked yet — click Sync Route below'}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      openArchiveRemoteLookup(selectedWaypoint.starSystem, false);
                    }}
                    className="w-full py-2 rounded font-bold tracking-[0.14em] cursor-pointer bg-sky-600/25 hover:bg-sky-600/35 border border-sky-400/50 text-sky-200 transition flex items-center justify-center gap-2"
                  >
                    <Compass className="w-4 h-4" /> SIMULATE VIA EDSM ARCHIVE →
                  </button>
                </div>
              ) : null}
            </aside>
          )}

          {/* BOTTOM NASA APOLLO/ARTEMIS MISSION TRAJECTORY TAPE & LEGEND BAR */}
          <div
            ref={galaxyFooterRef}
            className="pointer-events-auto absolute bottom-3 left-4 right-4 flex flex-col gap-1.5 px-3.5 py-2 rounded hud-panel text-xs mono"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              {commander && commander.activeNavRoute.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <span className="px-1.5 py-0.5 rounded font-bold bg-white text-black flex items-center gap-1 shrink-0">
                    <Navigation className="w-3 h-3" /> TRAJECTORY
                  </span>
                  <span className="text-white shrink-0">
                    DEST:{' '}
                    <strong
                      className="cursor-pointer underline decoration-white/30 hover:decoration-white"
                      onClick={() => {
                        const dest = commander.activeNavRoute[commander.activeNavRoute.length - 1];
                        setSelectedAddress(dest.systemAddress);
                        setFocusTrigger(p => ({ x: dest.x, y: dest.y, z: dest.z, dist: 95, seq: (p?.seq ?? 0) + 1 }));
                        void selectSystemByAddress(dest.systemAddress, true, false);
                      }}
                    >
                      {commander.activeNavRoute[commander.activeNavRoute.length - 1].displayName}
                    </strong>
                  </span>
                  <span className="px-1.5 py-0.5 rounded font-bold shrink-0" style={{ background: 'var(--t-accent-soft)', color: 'var(--t-accent)' }}>
                    {commander.activeNavRoute[commander.activeNavRoute.length - 1].starClass === 'H'
                      ? 'BLACK HOLE [H]'
                      : `CLASS ${commander.activeNavRoute[commander.activeNavRoute.length - 1].starClass}`}
                  </span>
                  <span className="text-zinc-400 shrink-0">
                    · {(() => {
                      if (commander.remainingJumpsInRoute !== null && commander.remainingJumpsInRoute !== undefined) {
                        return `${commander.remainingJumpsInRoute} JUMP${commander.remainingJumpsInRoute === 1 ? '' : 'S'} LEFT`;
                      }
                      const idx = commander.currentSystemAddress
                        ? commander.activeNavRoute.findIndex(w => w.systemAddress === commander.currentSystemAddress)
                        : -1;
                      const rem = idx >= 0 ? Math.max(0, commander.activeNavRoute.length - 1 - idx) : Math.max(0, commander.activeNavRoute.length - 1);
                      return `${rem} JUMP${rem === 1 ? '' : 'S'} LEFT`;
                    })()} ({commander.activeNavRoute.length} WAYPOINTS)
                  </span>
                  {routeFuelGuard?.warning && (
                    <span className="px-2 py-0.5 rounded font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50 shrink-0">
                      ⚠ {routeFuelGuard.maxNonScoopStreak} NON-SCOOPABLE{' '}
                      {routeFuelGuard.jumpsUntilStretch === 0
                        ? 'NEXT'
                        : `IN ${routeFuelGuard.jumpsUntilStretch} JUMP${routeFuelGuard.jumpsUntilStretch === 1 ? '' : 'S'}`}
                      {routeFuelGuard.lastScoopableName
                        ? routeFuelGuard.isAtLastScoopNow
                          ? ` · SCOOP HERE: ${routeFuelGuard.lastScoopableName}`
                          : ` · LAST SCOOP: ${routeFuelGuard.lastScoopableName}`
                        : ''}
                    </span>
                  )}
                  {!streamMode && (
                    <button
                      onClick={() => void api.checkRouteEdsm().then(r => setCommander(r.commander))}
                      className="px-2 py-0.5 rounded border text-[11px] hover:bg-white/10 cursor-pointer text-white shrink-0"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      CHECK ROUTE ON EDSM
                    </button>
                  )}
                </div>
              ) : (
                <div className="text-zinc-400 flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5" style={{ color: 'var(--t-accent)' }} />
                  No active NavRoute plotted in-game · Drag to orbit 3D galaxy · Scroll to zoom · Click any star to focus
                </div>
              )}

              <div className="hidden md:flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-400">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full inline-block" style={{ background: 'var(--t-accent)' }} /> Visited Trail</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full inline-block border border-white" /> Unvisited</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full inline-block bg-purple-400" /> Phenomena</span>
                <span
                  className="flex items-center gap-1"
                  title={`Showing ${visibleAnchors.length} nearby confirmed anchors within ${(settings?.edsm.anchorDisplayRangeLy ?? 1500).toLocaleString()} Ly (${edsmAnchors.length} cached in DB)`}
                >
                  <span className="text-cyan-400 leading-none">⚓</span> Anchors ({visibleAnchors.length}/{edsmAnchors.length})
                </span>
                {(settings?.eddn.showSpanshSectorRadar ?? true) && (() => {
                  const radLy = Math.round(spanshRadar?.radiusLy ?? settings?.eddn.spanshSectorRadiusLy ?? 250);
                  const loaded = spanshRadar?.systems.length ?? 0;
                  const totalInSphere = spanshRadar?.totalInSphere;
                  const countLabel = totalInSphere != null
                    ? `${loaded.toLocaleString()} / ${totalInSphere.toLocaleString()}`
                    : loaded.toLocaleString();
                  const centerName = spanshRadar?.centerSystemName;
                  const shipName = commander?.currentSystemDisplayName || commander?.currentSystemName;
                  const isOtherCenter = Boolean(centerName && shipName && centerName.toLowerCase() !== shipName.toLowerCase());
                  return (
                    <span
                      className="flex items-center gap-1 text-teal-300/90"
                      title={`Spansh Sector Radar${centerName ? ` @ ${centerName}` : ''}: ${countLabel} explored systems within ${radLy.toLocaleString()} Ly (${(spanshRadar?.totalIndexedSystems ?? 0).toLocaleString()} total cached in DB · streams in 500-star waves up to ${(spanshRadar?.maxSystemsCap ?? 5000).toLocaleString()} cap). Click any past visited system to sweep its neighborhood.`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full inline-block bg-teal-400/80 ${spanshRadar?.isSweeping ? 'animate-ping' : ''}`} />
                      Radar{isOtherCenter ? ` @ ${centerName}` : ''} ({countLabel} · {radLy.toLocaleString()} Ly)
                    </span>
                  );
                })()}
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full inline-block bg-emerald-400" /> Ship</span>
              </div>
            </div>

            {/* Apollo / Artemis Horizontal Mission Leg Progress Tape (fills full viewport width dynamically!) */}
            {commander && commander.activeNavRoute.length >= 2 && (() => {
              const route = commander.activeNavRoute;
              const curIdx = commander.currentSystemAddress
                ? route.findIndex(w => w.systemAddress === commander.currentSystemAddress)
                : 0;
              const shipIdx = curIdx >= 0 ? curIdx : 0;
              const ahead = route.slice(shipIdx + 1);
              const behindShown = Math.min(shipIdx, 5);
              const hiddenBehind = Math.max(0, shipIdx - behindShown);
              const maxPips = Math.max(
                14,
                Math.min(84, Math.floor((viewportWidth - 260 - behindShown * 22) / 24))
              );
              const shownAhead = ahead.slice(0, maxPips);
              const hiddenTail = Math.max(0, ahead.length - shownAhead.length);
              const pctDone = route.length > 1 ? Math.round((shipIdx / (route.length - 1)) * 100) : 0;

              return (
                <div className="hidden sm:flex items-center gap-1.5 pt-1 border-t border-white/10 text-[10px] overflow-hidden">
                  <span className="text-zinc-500 font-bold shrink-0">LEG {String(shipIdx + 1).padStart(2, '0')}/{String(route.length).padStart(2, '0')}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-400 shrink-0">{pctDone}%</span>
                  <div className="flex items-center gap-1 flex-1 min-w-0 ml-1">
                    {hiddenBehind > 0 && (
                      <>
                        <span className="text-zinc-500 shrink-0">+{hiddenBehind}</span>
                        <span className="h-[2px] w-2.5 shrink-0" style={{ background: 'var(--t-accent)', opacity: 0.65 }} />
                      </>
                    )}
                    {route.slice(shipIdx - behindShown, shipIdx).map((wp) => (
                      <React.Fragment key={`done-${wp.systemAddress}-${wp.index}`}>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ background: 'var(--t-accent)' }}
                          title={`Completed: ${wp.displayName} (Class ${wp.starClass})`}
                        />
                        <span className="h-[2px] w-3 shrink-0" style={{ background: 'var(--t-accent)' }} />
                      </React.Fragment>
                    ))}
                    <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 font-bold shrink-0">
                      ▶ SHIP
                    </span>
                    {shownAhead.map((wp, i) => {
                      const isLast = i === shownAhead.length - 1 && hiddenTail === 0;
                      const starCol = getStarColor(wp.starClass);
                      const wpScoopable = isStarClassScoopable(wp.starClass);
                      return (
                        <React.Fragment key={`${wp.systemAddress}-${wp.index}`}>
                          <span
                            className="h-[1.5px] flex-1 min-w-[6px]"
                            style={{ background: wpScoopable ? 'rgba(255,255,255,0.28)' : 'rgba(251,191,36,0.55)' }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAddress(wp.systemAddress);
                              setFocusTrigger(p => ({ x: wp.x, y: wp.y, z: wp.z, dist: 95, seq: (p?.seq ?? 0) + 1 }));
                              void selectSystemByAddress(wp.systemAddress, true, false);
                            }}
                            title={`Jump +${i + 1}: ${wp.displayName} (Class ${wp.starClass} · ${wpScoopable ? 'Scoopable KGBFOAM' : 'NON-SCOOPABLE'})`}
                            className="shrink-0 cursor-pointer hover:scale-125 transition-transform flex items-center justify-center"
                          >
                            {isLast ? (
                              <span className="px-1 rounded border border-sky-400/70 bg-sky-500/15 text-sky-200 font-bold text-[9px]">DEST</span>
                            ) : wpScoopable ? (
                              <span className="w-2 h-2 rounded-full inline-block" style={{ background: starCol }} />
                            ) : (
                              <span className="text-amber-400 font-bold leading-none text-[10px]">▲</span>
                            )}
                          </button>
                        </React.Fragment>
                      );
                    })}
                    {hiddenTail > 0 && (
                      <>
                        <span className="h-[1.5px] flex-1 min-w-[10px] bg-white/20" />
                        <span className="text-zinc-400 shrink-0">+{hiddenTail}</span>
                        <span className="h-[1.5px] w-3 bg-white/25 shrink-0" />
                        <button
                          type="button"
                          onClick={() => {
                            const dest = route[route.length - 1];
                            setSelectedAddress(dest.systemAddress);
                            setFocusTrigger(p => ({ x: dest.x, y: dest.y, z: dest.z, dist: 95, seq: (p?.seq ?? 0) + 1 }));
                            void selectSystemByAddress(dest.systemAddress, true, false);
                          }}
                          className="px-1 rounded border border-sky-400/70 bg-sky-500/15 text-sky-200 font-bold text-[9px] shrink-0 cursor-pointer hover:brightness-125"
                        >
                          DEST
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TIER 3: FULL SYSTEM MAP + 3D ORRERY + SCIENTIFIC DOSSIER  */}
      {/* ========================================================= */}
      {mode === 'system' && selectedDetail && (
        <SystemMapView
          detail={
            simulatedStations && simulatedStations.systemAddress === selectedDetail.system.systemAddress
              ? {
                  ...selectedDetail,
                  stations: [
                    ...(selectedDetail.stations ?? []),
                    ...simulatedStations.stations.filter(
                      sim => !(selectedDetail.stations ?? []).some(real => real.name === sim.name)
                    )
                  ]
                }
              : selectedDetail
          }
          subView={systemSubView}
          selectedBodyId={selectedBodyId}
          liveStatus={shipTelemetry?.liveStatus ?? null}
          loadout={shipTelemetry?.loadout ?? null}
          shipName={commander?.shipName ?? null}
          commanderName={commander?.commanderName ?? null}
          allowAutoSnapshots={!urlForcesStreamMode && resolveAutoSnapPolicy(settings?.autoDirector).enabled}
          autoSnapPolicy={resolveAutoSnapPolicy(settings?.autoDirector)}
          scanCompleteForSnaps={
            scanCompleteTick >= 0 &&
            (selectedDetail.system.allBodiesFound ||
              scanCompleteSystemsRef.current.has(selectedDetail.system.systemAddress)) &&
            !hasPendingRecommendedPlanetDssRef.current(selectedDetail.system.systemAddress)
          }
          autoSnapshotTrigger={autoSnapshotTrigger}
          exportPlateTrigger={manualExportPlateTrigger}
          onPlateBusyChange={busy => {
            plateBusyRef.current = busy;
          }}
          onAutoPlateComplete={returnToGalaxy => {
            if (returnToGalaxy) {
              returnToGalaxyWhenQueueEmptyRef.current = true;
            }
            if (!urlForcesStreamMode && pendingAutoSnapQueueRef.current.length > 0) {
              window.setTimeout(() => {
                flushNextAutoSnapRef.current(selectedAddressRef.current ?? undefined, 0);
                // If queue is now empty and we dipped from Galaxy, smoothly return
                if (
                  pendingAutoSnapQueueRef.current.length === 0 &&
                  returnToGalaxyWhenQueueEmptyRef.current &&
                  !plateBusyRef.current
                ) {
                  returnToGalaxyWhenQueueEmptyRef.current = false;
                  if (autoPlateReturnTimerRef.current) window.clearTimeout(autoPlateReturnTimerRef.current);
                  autoPlateReturnTimerRef.current = window.setTimeout(() => {
                    autoPlateReturnTimerRef.current = null;
                    const ls = liveStatusRef.current;
                    const busyScanning = ls?.guiFocus === 9 || ls?.guiFocus === 10 || !!ls?.surfaceEngaged;
                    if (!busyScanning && !plateBusyRef.current && pendingAutoSnapQueueRef.current.length === 0 && modeRef.current === 'system') {
                      setMode('galaxy');
                    }
                  }, 1350);
                }
              }, 140);
              return;
            }
            if (!returnToGalaxyWhenQueueEmptyRef.current) return;
            returnToGalaxyWhenQueueEmptyRef.current = false;
            if (autoPlateReturnTimerRef.current) {
              window.clearTimeout(autoPlateReturnTimerRef.current);
            }
            autoPlateReturnTimerRef.current = window.setTimeout(() => {
              autoPlateReturnTimerRef.current = null;
              const ls = liveStatusRef.current;
              const busyScanning = ls?.guiFocus === 9 || ls?.guiFocus === 10 || !!ls?.surfaceEngaged;
              if (!busyScanning && !plateBusyRef.current && pendingAutoSnapQueueRef.current.length === 0 && modeRef.current === 'system') {
                setMode('galaxy');
              }
            }, 1350);
          }}
          defaultShowDssRoute={settings?.autoDirector.showSuggestedDssRoute ?? true}
          defaultShowAstrophysicalInteractions={settings?.autoDirector.showAstrophysicalInteractions ?? true}
          onToggleAstrophysicalInteractions={enabled => {
            if (!settings) return;
            const next = {
              ...settings,
              autoDirector: { ...settings.autoDirector, showAstrophysicalInteractions: enabled }
            };
            setSettings(next);
            void api.saveSettings(next);
          }}
          maxNonScoHaulLs={settings?.autoDirector.maxNonScoHaulLs ?? 50000}
          minDssCreditsPerMinute={settings?.autoDirector.minDssCreditsPerMinute ?? 400000}
          simulatedTransitDistLs={simulatedTransitDistLs}
          galaxyReturnSeconds={galaxyReturnSeconds}
          onCancelGalaxyReturn={cancelGalaxyReturnCountdown}
          spotCheckZoom={!streamMode && spotCheckZoom}
          streamMode={streamMode}
          theme={theme}
          edsmChecking={edsmChecking}
          orreryControlTrigger={orreryControlTrigger}
          focusBodyTrigger={focusBodyTrigger}
          directorSidebarReq={directorSidebarReq}
          takeoverActive={twitchTakeoverActive}
          schematicModeReq={schematicModeReq}
          onSetSubView={setSystemSubView}
          onSelectBody={id => {
            if (settings) audioEngine.playUiClick(settings.audio);
            setSelectedBodyId(id);
          }}
          onBackToGalaxy={() => setMode('galaxy')}
          onCheckEdsm={handleCheckSystemEdsm}
        />
      )}

      {/* ========================================================= */}
      {/* CARTOGRAPHIC ARCHIVE QUERY & EDSM SIMULATOR TAB           */}
      {/* ========================================================= */}
      {mode === 'archive' && (
        <ArchiveTerminal
          stats={stats}
          systems={systems}
          jumpHistory={jumpHistory}
          currentSystem={systems.find(s => s.systemAddress === commander?.currentSystemAddress) ?? null}
          theme={settings?.theme ?? 'crimson'}
          streamMode={streamMode}
          shipName={commander?.shipName ?? null}
          commanderName={commander?.commanderName ?? null}
          edsmRateLimit={edsmRateLimit}
          orreryControlTrigger={orreryControlTrigger}
          takeoverActive={twitchTakeoverActive}
          externalLookupRequest={archiveLookupReq}
          externalLocalSystemRequest={archiveLocalReq}
          externalBodySelectRequest={archiveBodySelectReq}
          exportPlateTrigger={manualExportPlateTrigger}
          externalSubViewRequest={archiveSubViewReq}
          onActiveDetailChange={setArchiveActiveDetail}
          onLoadingStateChange={setArchiveLoading}
          onLocateInGalaxy={addr => {
            setMode('galaxy');
            void selectSystemByAddress(addr, true, false);
          }}
          onOpenInSystemView={addr => {
            void selectSystemByAddress(addr, false, true);
          }}
        />
      )}

      {/* ========================================================= */}
      {/* SHIP SYSTEMS & LIFETIME CAREER STATISTICS TAB             */}
      {/* ========================================================= */}
      {mode === 'ship' && commander && shipTelemetry && (
        <ShipSystemsView
          commander={commander}
          ship={shipTelemetry}
          dbStats={stats}
          theme={theme}
        />
      )}

      {/* EXPLORATION ATLAS TAB (Records, Unsold Ledger, Synthesis, Expeditions, Photos) */}
      {mode === 'atlas' && atlas && (
        <ExplorationAtlasView
          atlas={atlas}
          onJumpToRecord={handleJumpToRecord}
          onJumpToSnapshot={sn => {
            if (sn.systemAddress && sn.systemAddress === commander?.currentSystemAddress) {
              void selectSystemByAddress(sn.systemAddress, false, true, sn.bodyId ?? undefined);
            } else if (sn.systemAddress) {
              openArchiveLocalSystem(sn.systemAddress, sn.bodyId ?? undefined);
            }
          }}
          onExportSnapshotFull={sn => {
            if (!sn.systemAddress) return;
            setManualExportPlateTrigger(prev => ({
              systemAddress: sn.systemAddress,
              bodyId: sn.bodyId ?? null,
              mode: 'export_pictures',
              snapshotId: sn.id,
              headlineHint: sn.headline,
              whyHint: sn.whyInteresting,
              tagsHint: sn.tags,
              seq: (prev?.seq ?? 0) + 1
            }));
            if (sn.systemAddress === commander?.currentSystemAddress) {
              setSystemSubView('orrery');
              void selectSystemByAddress(sn.systemAddress, false, true, sn.bodyId ?? undefined);
            } else {
              openArchiveLocalSystem(sn.systemAddress, sn.bodyId ?? undefined);
            }
          }}
          onRepostSnapshotFullToDiscord={sn => {
            if (!sn.systemAddress) return;
            setManualExportPlateTrigger(prev => ({
              systemAddress: sn.systemAddress,
              bodyId: sn.bodyId ?? null,
              mode: 'repost_discord',
              snapshotId: sn.id,
              headlineHint: sn.headline,
              whyHint: sn.whyInteresting,
              tagsHint: sn.tags,
              seq: (prev?.seq ?? 0) + 1
            }));
            if (sn.systemAddress === commander?.currentSystemAddress) {
              setSystemSubView('orrery');
              void selectSystemByAddress(sn.systemAddress, false, true, sn.bodyId ?? undefined);
            } else {
              openArchiveLocalSystem(sn.systemAddress, sn.bodyId ?? undefined);
            }
          }}
          onReplayExpedition={exp => {
            setReplayScope({
              title: exp.name,
              startedAt: exp.startedAt,
              endedAt: exp.endedAt
            });
            setMode('galaxy');
            setReplayActive(true);
          }}
          onInspectSystemName={sysName => {
            openArchiveRemoteLookup(sysName, false);
          }}
          onRefreshAtlas={async () => {
            const fresh = await api.getAtlas();
            setAtlas(fresh);
          }}
        />
      )}
      </main>

      {/* STREAM VIEW TEMPORARY NASA TELEMETRY PLATE SHOWCASE (Corner Card mode when Full-Screen is OFF) */}
      {streamMode && streamPlateShowcase && !streamPlateFullscreen && (
        <div
          key={streamPlateShowcase.seq}
          className="absolute z-50 pointer-events-none animate-slide-in"
          style={{
            top: '14px',
            ...(portholeEnabled && portholePos === 'top-right' ? { left: '16px' } : { right: '16px' }),
            width: 'min(520px, 44vw)'
          }}
        >
          <div
            className="rounded overflow-hidden border bg-black/95"
            style={{
              borderColor: streamPlateShowcase.isFreakOfNature ? 'rgba(244,63,94,0.85)' : 'var(--t-accent)',
              boxShadow: '0 0 38px rgba(0,0,0,0.92), 0 0 22px var(--t-accent-glow)'
            }}
          >
            <div
              className="flex items-center justify-between gap-2 px-3 py-1.5 border-b mono text-[10px] font-bold tracking-[0.14em]"
              style={{
                borderColor: 'var(--t-border)',
                background: streamPlateShowcase.isFreakOfNature
                  ? 'linear-gradient(90deg, rgba(244,63,94,0.24), rgba(10,10,14,0.95))'
                  : 'linear-gradient(90deg, var(--t-accent-soft), rgba(10,10,14,0.95))'
              }}
            >
              <span className="flex items-center gap-1.5 text-white truncate">
                <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${streamPlateShowcase.isFreakOfNature ? 'bg-rose-400' : 'bg-emerald-400'}`} />
                {streamPlateShowcase.isFreakOfNature ? '★ ANOMALY PLATE ARCHIVED' : 'TELEMETRY PLATE ARCHIVED'}
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {streamPlateQueueCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/50 text-sky-200 text-[9px] font-bold">
                    +{streamPlateQueueCount} QUEUED
                  </span>
                )}
                <span className="px-1.5 py-0.5 rounded bg-white/10 text-zinc-200 text-[9px] shrink-0">
                  {streamPlateQueueCount > 0 ? `NEXT IN ${streamPlateCountdownSec}S` : `RETURNING IN ${streamPlateCountdownSec}S`}
                </span>
              </span>
            </div>

            <div className="relative bg-black aspect-video w-full overflow-hidden">
              <img
                src={streamPlateShowcase.imageUrl}
                alt={streamPlateShowcase.bodyDisplayName}
                className="w-full h-full object-contain block"
              />
            </div>

            <div className="px-3 py-2 border-t bg-black/95 mono space-y-1" style={{ borderColor: 'var(--t-border-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-bold text-white truncate">
                  {streamPlateShowcase.bodyDisplayName}
                </span>
                <span className="text-[10px] font-bold truncate" style={{ color: 'var(--t-accent)' }}>
                  {streamPlateShowcase.headline}
                </span>
              </div>
              {streamPlateShowcase.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {streamPlateShowcase.tags.slice(0, 4).map((t, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded border text-[9px] font-bold text-zinc-200 bg-white/[0.04]"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 10s linear countdown bar */}
            <div className="h-[2.5px] w-full bg-white/10 overflow-hidden">
              <div
                key={`card-bar-${streamPlateShowcase.seq}`}
                className="h-full w-full animate-plate-progress"
                style={{ background: streamPlateShowcase.isFreakOfNature ? '#fb7185' : 'var(--t-accent)' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* STREAM MODE 16:9 COCKPIT GAME PORTHOLE FRAME (OBS Native Alpha Cutout or Chroma Key Green) */}
      {portholeEnabled && (
        <div
          className="absolute z-40 pointer-events-none"
          style={{
            width: `${portholeDims.w}px`,
            height: `${portholeDims.h}px`,
            ...(portholeDims.isRight ? { right: `${portholeDims.rightPad}px` } : { left: `${portholeDims.leftPad}px` }),
            ...(portholeDims.isBottom ? { bottom: `${portholeDims.mb}px` } : { top: `${portholeDims.mt}px` })
          }}
        >
          {/* Optional solid Chroma-Key Green fill when Chroma Key mode is selected */}
          {portholeMode === 'chroma_green' && (
            <div className="absolute inset-0" style={{ background: '#00ff00' }} />
          )}

          {/* Sci-fi cockpit HUD perimeter frame */}
          <div
            className="absolute inset-0 border"
            style={{
              borderColor: 'var(--t-accent)',
              boxShadow: '0 0 22px var(--t-accent-glow), inset 0 0 12px rgba(0,0,0,0.55)'
            }}
          />

          {/* Crisp white corner targeting brackets */}
          <span className="absolute -top-0.5 -left-0.5 w-4 h-4 border-t-2 border-l-2 border-white" />
          <span className="absolute -top-0.5 -right-0.5 w-4 h-4 border-t-2 border-r-2 border-white" />
          <span className="absolute -bottom-0.5 -left-0.5 w-4 h-4 border-b-2 border-l-2 border-white" />
          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 border-b-2 border-r-2 border-white" />

          {/* Top cockpit feed telemetry tag */}
          <div
            className="absolute -top-5 left-0 right-0 flex items-center justify-between px-2 py-0.5 text-[10px] mono font-bold tracking-wider"
            style={{ background: 'rgba(5,5,7,0.9)', borderTop: '1px solid var(--t-border)', borderLeft: '1px solid var(--t-border)', borderRight: '1px solid var(--t-border)' }}
          >
            <span className="flex items-center gap-1.5 text-white">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
              COCKPIT VISUAL FEED
            </span>
            <span className="text-zinc-400">
              {portholeMode === 'chroma_green' ? 'CHROMA #00FF00' : '16:9 ALPHA'}
            </span>
          </div>
        </div>
      )}
      </div>

      {/* STREAM VIEW FULL-SCREEN NASA TELEMETRY PLATE SHOWCASE (when Full-Screen toggle is ON) */}
      {fullScreenPlateActive && streamPlateShowcase && (
        <div
          key={`fs-${streamPlateShowcase.seq}`}
          className="fixed inset-0 z-[70] flex flex-col bg-[#050508] pointer-events-none animate-slide-in"
        >
          {/* Top broadcast banner */}
          <div
            className="flex items-center justify-between gap-4 px-5 py-2.5 border-b mono shrink-0"
            style={{
              borderColor: streamPlateShowcase.isFreakOfNature ? 'rgba(244,63,94,0.65)' : 'var(--t-border)',
              background: streamPlateShowcase.isFreakOfNature
                ? 'linear-gradient(90deg, rgba(244,63,94,0.22), rgba(7,7,11,0.98) 55%)'
                : 'linear-gradient(90deg, var(--t-accent-soft), rgba(7,7,11,0.98) 55%)'
            }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className={`w-2 h-2 rounded-full animate-pulse shrink-0 ${streamPlateShowcase.isFreakOfNature ? 'bg-rose-400' : 'bg-emerald-400'}`} />
              <span className="text-[11px] font-bold tracking-[0.2em] text-zinc-300 shrink-0">
                {streamPlateShowcase.isFreakOfNature ? '★ ANOMALY PLATE ARCHIVED' : 'TELEMETRY PLATE ARCHIVED'}
              </span>
              <span className="text-zinc-600">//</span>
              <span className="text-[13px] font-bold text-white truncate">
                {streamPlateShowcase.bodyDisplayName}
              </span>
              <span className="text-[11px] font-bold truncate hidden md:inline" style={{ color: 'var(--t-accent)' }}>
                {streamPlateShowcase.headline}
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {streamPlateShowcase.tags.slice(0, 3).map((t, i) => (
                <span
                  key={i}
                  className="hidden lg:inline-block px-2 py-0.5 rounded border text-[10px] font-bold text-zinc-200 bg-white/[0.04]"
                  style={{ borderColor: 'var(--t-border-subtle)' }}
                >
                  {t}
                </span>
              ))}
              {streamPlateQueueCount > 0 && (
                <span className="px-2.5 py-1 rounded border border-sky-400/60 bg-sky-500/15 text-[11px] font-bold tracking-widest text-sky-200">
                  +{streamPlateQueueCount} QUEUED
                </span>
              )}
              <span
                className="px-2.5 py-1 rounded border text-[11px] font-bold tracking-widest text-white"
                style={{
                  borderColor: streamPlateShowcase.isFreakOfNature ? 'rgba(244,63,94,0.75)' : 'var(--t-accent)',
                  background: 'rgba(0,0,0,0.65)'
                }}
              >
                {streamPlateQueueCount > 0 ? `NEXT PLATE IN ${streamPlateCountdownSec}S` : `RETURNING IN ${streamPlateCountdownSec}S`}
              </span>
            </div>
          </div>

          {/* Full-screen centered 16:9 telemetry plate */}
          <div className="flex-1 min-h-0 flex items-center justify-center p-3 bg-[#040407]">
            <img
              src={streamPlateShowcase.imageUrl}
              alt={streamPlateShowcase.bodyDisplayName}
              className="max-w-full max-h-full w-auto h-auto object-contain rounded border"
              style={{
                borderColor: 'var(--t-border)',
                boxShadow: '0 0 60px rgba(0,0,0,0.95), 0 0 28px var(--t-accent-glow)'
              }}
            />
          </div>

          {/* Bottom 10s linear countdown bar */}
          <div className="h-[4px] w-full bg-white/10 shrink-0 overflow-hidden">
            <div
              key={`fs-bar-${streamPlateShowcase.seq}`}
              className="h-full w-full animate-plate-progress"
              style={{ background: streamPlateShowcase.isFreakOfNature ? '#fb7185' : 'var(--t-accent)' }}
            />
          </div>
        </div>
      )}

      {/* TWITCH ACTIVE CONTROLLER TURN & IDLE-TIMEOUT HUD INDICATOR (Stream View & Desktop) */}
      {twitchControl?.active && twitchControl.controllerName && !fullScreenPlateActive && !(settings?.twitch.streamViewOnly && !streamMode) && (() => {
        const idleExpMs = twitchControl.idleExpiresUtc ? Date.parse(twitchControl.idleExpiresUtc) : 0;
        const maxExpMs = twitchControl.maxTurnExpiresUtc ? Date.parse(twitchControl.maxTurnExpiresUtc) : 0;
        const idleRemMs = Math.max(0, idleExpMs - twitchControlNowMs);
        const idleRemSec = Math.ceil(idleRemMs / 1000);
        const maxRemSec = maxExpMs > 0 ? Math.max(0, Math.ceil((maxExpMs - twitchControlNowMs) / 1000)) : null;
        const idleTotalMs = Math.max(1000, (twitchControl.idleTimeoutSeconds || 20) * 1000);
        const idlePct = Math.max(0, Math.min(100, (idleRemMs / idleTotalMs) * 100));
        const isLow = idleRemSec <= 5;
        const qCount = twitchControl.queue?.length ?? 0;
        const nextUp = qCount > 0 ? twitchControl.queue[0] : null;

        return (
          <div
            className={`fixed left-1/2 -translate-x-1/2 z-[62] pointer-events-none select-none animate-slide-in ${
              mode === 'archive' ? 'top-[138px]' : 'top-[106px]'
            }`}
          >
            <div
              className="rounded-lg border-2 overflow-hidden shadow-2xl backdrop-blur-md mono"
              style={{
                background: isLow
                  ? 'linear-gradient(90deg, rgba(45, 24, 6, 0.94), rgba(14, 10, 18, 0.94))'
                  : 'linear-gradient(90deg, rgba(42, 16, 68, 0.94), rgba(12, 9, 22, 0.94))',
                borderColor: isLow ? 'rgba(251, 191, 36, 0.92)' : 'rgba(192, 132, 252, 0.90)',
                boxShadow: isLow
                  ? '0 8px 36px rgba(0, 0, 0, 0.85), 0 0 32px rgba(251, 191, 36, 0.40)'
                  : '0 8px 36px rgba(0, 0, 0, 0.85), 0 0 36px rgba(168, 85, 247, 0.45)'
              }}
            >
              <div className="flex items-center gap-3.5 px-5 py-2.5">
                <span className={`w-3 h-3 rounded-full animate-pulse shrink-0 ${isLow ? 'bg-amber-400 shadow-[0_0_10px_#fbbf24]' : 'bg-purple-400 shadow-[0_0_10px_#c084fc]'}`} />
                <div className="flex items-baseline gap-2.5">
                  <span className={`text-[11px] font-bold tracking-[0.2em] ${isLow ? 'text-amber-300' : 'text-purple-300'}`}>
                    TWITCH CONTROL
                  </span>
                  <span className="text-zinc-500 text-sm">//</span>
                  <span className="text-[16px] font-extrabold text-white tracking-wide">
                    @{twitchControl.controllerName}
                  </span>
                </div>

                <span
                  className={`px-2.5 py-1 rounded border text-[13px] font-extrabold tracking-wider tabular-nums ${
                    isLow
                      ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                      : 'bg-purple-500/25 border-purple-400/80 text-purple-100'
                  }`}
                >
                  IDLE {idleRemSec}S
                </span>

                {maxRemSec !== null && (
                  <span className="px-2 py-1 rounded bg-white/[0.08] border border-white/20 text-[12px] font-bold text-zinc-200 tabular-nums">
                    TURN {maxRemSec}S
                  </span>
                )}

                {qCount > 0 && (
                  <span
                    className="px-2.5 py-1 rounded bg-sky-500/25 border border-sky-400/70 text-[12px] font-bold text-sky-100"
                    title={`Next in queue: ${twitchControl.queue.map(u => '@' + u).join(', ')}`}
                  >
                    +{qCount} QUEUED{nextUp ? ` · NEXT @${nextUp}` : ''}
                  </span>
                )}

                {!streamMode && (
                  <button
                    type="button"
                    onClick={() => void api.releaseTwitchControl(true)}
                    className="pointer-events-auto ml-1 px-3 py-1 rounded border border-red-400/80 bg-red-500/25 hover:bg-red-500/40 text-red-100 text-[11px] font-extrabold tracking-wider cursor-pointer transition"
                    title="Immediately reclaim C.E.P.H.E.U.S. camera control and clear the viewer queue"
                  >
                    TAKE BACK
                  </button>
                )}
              </div>

              {/* Smooth live idle countdown bar */}
              <div className="h-[4px] w-full bg-white/15 overflow-hidden">
                <div
                  className="h-full transition-[width] duration-200 ease-linear"
                  style={{
                    width: `${idlePct}%`,
                    background: isLow ? '#fbbf24' : '#c084fc'
                  }}
                />
              </div>
            </div>
          </div>
        );
      })()}

      {/* HYPERSPACE JUMP OVERLAY / COMPACT GALAXY VECTOR BANNER */}
      <HyperspaceOverlay
        visible={hyperspace.visible}
        visualMode={hyperspace.visualMode}
        destinationName={hyperspace.destName}
        starClass={hyperspace.starClass}
        isScoopable={hyperspace.isScoopable}
        remainingJumps={hyperspace.remainingJumps}
        fuelLevel={hyperspace.fuelLevel}
        fuelCapacity={hyperspace.fuelCapacity}
        edsmKnown={hyperspace.edsmKnown}
        theme={theme}
        onDismiss={() => setHyperspace(prev => ({ ...prev, visible: false }))}
      />

      {/* BROADCAST LOADING & TRANSITION STINGER */}
      <BroadcastStingerOverlay
        loadingLabel={activeStingerLoading?.label ?? null}
        loadingSubLabel={activeStingerLoading?.subLabel ?? null}
        mode={settings?.autoDirector.loadingStingerMode ?? 'loading_only'}
        stingerPulse={stingerPulse}
      />

      {/* BOOT SPLASH SCREEN */}
      <BootSplashScreen
        visible={showBootSplash}
        dataReady={!loading}
        commander={commander}
        stats={stats}
        integrityReport={integrityReport}
        onComplete={() => setShowBootSplash(false)}
      />

      {/* SETTINGS MODAL */}
      {showSettings && settings && stats && (
        <SettingsModal
          serverUrl={serverUrl}
          settings={settings}
          hasEdsmApiKey={hasEdsmApiKey}
          stats={stats}
          importProgress={importProgress}
          edsmBulkProgress={edsmBulkProgress}
          edsmRateLimit={edsmRateLimit}
          edsmAnchors={edsmAnchors}
          displayedAnchorCount={visibleAnchors.length}
          eddnStatus={eddnStatus}
          integrityReport={integrityReport}
          twitchStatus={twitchStatus}
          discordStatus={discordStatus}
          initialTab={settingsInitialTab}
          onClose={() => {
            setShowSettings(false);
            setSettingsInitialTab('general');
          }}
          onSave={handleSaveSettings}
          onRefreshBootstrap={loadBootstrap}
          onReplayBootSplash={() => setShowBootSplash(true)}
          onTestStinger={() =>
            setStingerPulse(prev => ({
              seq: (prev?.seq ?? 0) + 1,
              label: 'SYNCHRONIZING DEEP-SPACE TELEMETRY…',
              subLabel: commander?.currentSystemDisplayName?.toUpperCase() ?? 'E.X.V. CEPHEID HORIZON',
              durationMs: 1150
            }))
          }
          lastDirectorTrace={lastDirectorTrace}
          onTestDirectorRule={rule => {
            const det = selectedDetailRef.current;
            const fallbackBody =
              selectedBodyIdRef.current ??
              det?.bodies.find(b => b.category === 'Planet')?.bodyId ??
              det?.bodies[0]?.bodyId ??
              null;
            executeDirectorActionRef.current(
              rule.action,
              {
                systemAddress: det?.system.systemAddress ?? commander?.currentSystemAddress ?? undefined,
                bodyId: fallbackBody,
                ruleId: rule.id,
                ruleName: rule.name,
                trigger: rule.trigger,
                isTest: true
              }
            );
          }}
        />
      )}
    </div>
  );
}

interface SystemOverviewCardProps {
  detail: StarSystemDetail;
  isCurrentShip: boolean;
  notesDraft: string;
  notesSaved: boolean;
  streamMode: boolean;
  trilaterateMsg: string | null;
  isQueryingEdsm: boolean;
  anchorPullCount: number;
  onNotesChange: (v: string) => void;
  onSaveNotes: () => void;
  onTrilaterate: () => void;
  onPullAnchorsAndRetry: () => void;
  onClose: () => void;
  onOpenSystemMap: (bodyId?: number) => void;
}

const SystemOverviewCard: React.FC<SystemOverviewCardProps> = ({
  detail,
  isCurrentShip,
  notesDraft,
  notesSaved,
  streamMode,
  trilaterateMsg,
  isQueryingEdsm,
  anchorPullCount,
  onNotesChange,
  onSaveNotes,
  onTrilaterate,
  onPullAnchorsAndRetry,
  onClose,
  onOpenSystemMap
}) => {
  const sys = detail.system;
  const pct = sys.bodyCount > 0 ? Math.min(100, Math.round((sys.scannedBodyCount / sys.bodyCount) * 100)) : (sys.allBodiesFound ? 100 : 0);
  const priorityTargets = detail.bodies.filter(
    b => b.category === 'Planet' && (b.terraformState || b.isHighValue)
  );

  return (
    <div className="space-y-3 text-xs mono">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: getStarColor(sys.primaryStarClass) }} />
            <span className="uppercase tracking-widest font-bold" style={{ color: 'var(--t-accent)' }}>
              {isCurrentShip ? 'CURRENT SHIP LOCATION' : 'CATALOGED SYSTEM'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-white truncate mt-0.5">{sys.displayName}</h2>
          <div className="text-zinc-400">
            X {sys.x.toFixed(2)} · Y {sys.y.toFixed(2)} · Z {sys.z.toFixed(2)}
          </div>
        </div>
        <button onClick={onClose} className="px-2 py-1 rounded border text-white hover:bg-white/10 cursor-pointer" style={{ borderColor: 'var(--t-border-white)' }}>
          ✕
        </button>
      </div>

      <div className="white-rule" />

      {/* EDSM Record & Coordinate Lock Strip (Green = Locked, Cyan = Local Lock / Awaiting 2nd CMDR, Orange = Unlocked) */}
      <div
        className="px-2.5 py-2 rounded border space-y-1.5"
        style={{
          borderColor:
            sys.edsmCoordsLocked === true ? 'rgba(52,211,153,0.45)'
              : sys.edsmLocallyTrilaterated ? 'rgba(56,189,248,0.5)'
              : sys.edsmCoordsLocked === false ? 'rgba(245,158,11,0.55)'
              : 'var(--t-border-subtle)',
          background:
            sys.edsmCoordsLocked === true ? 'rgba(52,211,153,0.08)'
              : sys.edsmLocallyTrilaterated ? 'rgba(56,189,248,0.09)'
              : sys.edsmCoordsLocked === false ? 'rgba(245,158,11,0.1)'
              : 'rgba(255,255,255,0.04)'
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-zinc-300 flex items-center gap-1.5">
            EDSM STATUS
            {isQueryingEdsm && <RefreshCw className="w-3 h-3 text-cyan-300 animate-spin" />}
            {sys.edsmKnown === true && (
              <a
                href={
                  sys.edsmId
                    ? `https://www.edsm.net/en/system/id/${sys.edsmId}/name/${encodeURIComponent(sys.name)}`
                    : `https://www.edsm.net/en/system/name/${encodeURIComponent(sys.name)}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="px-1.5 py-0.5 rounded border text-[10px] font-bold text-sky-300 hover:bg-sky-500/20 transition"
                style={{ borderColor: 'rgba(56,189,248,0.45)' }}
                title="Open this system's full record on EDSM.net in your browser"
              >
                EDSM ↗
              </a>
            )}
          </span>
          <span
            className={
              isQueryingEdsm ? 'text-cyan-300 font-bold'
                : sys.edsmCoordsLocked === true ? 'text-emerald-300 font-bold'
                : sys.edsmLocallyTrilaterated ? 'text-sky-300 font-bold'
                : sys.edsmCoordsLocked === false ? 'text-amber-300 font-bold'
                : 'text-white font-bold'
            }
          >
            {isQueryingEdsm
              ? 'QUERYING EDSM...'
              : sys.edsmCoordsLocked === true
                ? `● CONFIRMED LOCKED${sys.edsmBodyCount ? ` (${sys.edsmBodyCount}b)` : ''}`
                : sys.edsmLocallyTrilaterated
                  ? `◆ LOCAL LOCK · 2ND CMDR${sys.edsmBodyCount ? ` (${sys.edsmBodyCount}b)` : ''}`
                  : sys.edsmKnown === true
                    ? `${
                        sys.edsmNeedsMoreAnchors
                          ? '⚠ MORE ANCHORS NEEDED'
                          : sys.edsmCoordsLocked === false
                            ? '◐ UNLOCKED (ORANGE)'
                            : 'KNOWN'
                      }${sys.edsmBodyCount ? ` (${sys.edsmBodyCount}b)` : ''}`
                    : sys.edsmKnown === false
                      ? 'NOT ON EDSM RECORD'
                      : 'NOT CHECKED'}
          </span>
        </div>
        {sys.edsmCoordsLocked === true && sys.edsmTrilaterationAnchors && sys.edsmTrilaterationAnchors > 0 && (
          <div className="text-[10px] text-emerald-300/90">
            Zero-drift 3D lock confirmed via <strong className="text-emerald-200">{sys.edsmTrilaterationAnchors} verified anchors</strong>.
          </div>
        )}
        {sys.edsmCoordsLocked !== true && sys.edsmLocallyTrilaterated && (
          <div className="text-[10px] text-sky-300/90">
            {sys.edsmTrilaterationAnchors && sys.edsmTrilaterationAnchors > 0 ? (
              <>
                Zero-drift local lock confirmed via <strong className="text-sky-200">{sys.edsmTrilaterationAnchors} verified anchors</strong> &amp; submitted. EDSM stays Orange until a 2nd independent CMDR visits — skipped by auto-trilaterate.
              </>
            ) : (
              <>
                Exact coords submitted &amp; locked locally. EDSM stays Orange until a 2nd independent CMDR visits — skipped by auto-trilaterate to save EDSM requests.
              </>
            )}
          </div>
        )}
        {!streamMode && sys.edsmCoordsLocked !== true && !sys.edsmLocallyTrilaterated && (
          <div className="flex flex-col gap-1.5">
            <button
              onClick={onTrilaterate}
              className="w-full py-1 rounded border text-[11px] font-bold cursor-pointer hover:bg-white/10 text-amber-300"
              style={{ borderColor: 'rgba(245,158,11,0.45)' }}
            >
              ◎ LOCK COORDS ON EDSM (3D TRILATERATE)
            </button>
            {(sys.edsmNeedsMoreAnchors || sys.edsmCoordsLocked === false) && (
              <button
                onClick={onPullAnchorsAndRetry}
                className="w-full py-1 rounded border text-[11px] font-bold cursor-pointer hover:bg-cyan-500/15 text-cyan-300"
                style={{ borderColor: 'rgba(34,211,238,0.45)' }}
              >
                ⚓ PULL +{anchorPullCount} RANDOM LOCKED ANCHORS &amp; RETRY
              </button>
            )}
          </div>
        )}
        {trilaterateMsg && <div className="text-[11px] text-sky-300">{trilaterateMsg}</div>}
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-2">
        <div className="p-2 rounded border text-center bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-zinc-400">FSS SCAN</div>
          <div className="text-base font-bold text-white mt-0.5">{sys.allBodiesFound ? '100%' : `${pct}%`}</div>
          <div className="text-zinc-400">{sys.scannedBodyCount}/{sys.bodyCount || sys.scannedBodyCount}</div>
        </div>
        <div className="p-2 rounded border text-center bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-zinc-400">DIST SOL</div>
          <div className="text-base font-bold text-white mt-0.5">{Math.round(sys.distanceFromSol).toLocaleString()}</div>
          <div style={{ color: 'var(--t-accent)' }}>{sys.primaryStarClass ? `Class ${sys.primaryStarClass}` : 'Ly'}</div>
        </div>
        <div className="p-2 rounded border text-center bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-zinc-400">EST. VALUE</div>
          <div className="text-base font-bold mt-0.5" style={{ color: 'var(--t-accent)' }}>{formatCredits(sys.totalEstimatedValue).replace(' cr', '')}</div>
          <div className="text-zinc-300">Max {formatCredits(sys.maxPotentialValue).replace(' cr', '')}</div>
        </div>
      </div>

      {/* Badges */}
      <div className="flex flex-wrap gap-1.5">
        <span className={`px-2 py-0.5 rounded font-bold border ${sys.visited ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45' : 'bg-white/10 text-white border-white/25'}`}>
          {sys.visited ? `VISITED (${sys.visitCount}×)` : 'NOT VISITED'}
        </span>
        {sys.terraformableCount > 0 && (
          <span className="px-2 py-0.5 rounded font-bold bg-sky-500/20 text-sky-300 border border-sky-400/40 flex items-center gap-1">
            <Sparkles className="w-3 h-3" /> {sys.terraformableCount} TERRAFORMABLE
          </span>
        )}
        {sys.hasNotablePhenomena && (
          <span className="px-2 py-0.5 rounded font-bold bg-purple-500/20 text-purple-300 border border-purple-400/50">
            ✦ NOTABLE STELLAR PHENOMENA ({sys.notablePhenomenaCount})
          </span>
        )}
        {sys.hasFirstDiscovery && (
          <span className="px-2 py-0.5 rounded font-bold bg-white text-black">1ST DISCOVERY</span>
        )}
        {(detail.stations?.length ?? sys.stationCount ?? 0) > 0 && (
          <span className="px-2 py-0.5 rounded font-bold bg-amber-500/15 text-amber-200 border border-amber-400/45">
            ◈ {detail.stations?.length ?? sys.stationCount} PORT{(detail.stations?.length ?? sys.stationCount) === 1 ? '' : 'S'}
            {(detail.stations?.some(s => s.hasCartographics) || sys.hasCartographics) ? ' · CARTO' : ''}
          </span>
        )}
      </div>

      {/* Priority DSS Targets */}
      <div>
        <div className="font-bold tracking-wider text-white mb-1.5">PRIORITY DSS TARGETS ({priorityTargets.length})</div>
        {priorityTargets.length > 0 ? (
          <div className="space-y-1.5 max-h-36 overflow-y-auto t-scroll">
            {priorityTargets.map(b => (
              <div
                key={b.bodyId}
                onClick={() => onOpenSystemMap(b.bodyId)}
                className="flex items-center justify-between px-2.5 py-1.5 rounded border cursor-pointer hover:bg-white/10 transition bg-black/50"
                style={{ borderColor: 'var(--t-border-subtle)' }}
              >
                <div className="truncate text-white">
                  <strong>{b.displaySuffix || b.displayName}</strong>
                  <span className="text-zinc-400"> · {(b.subType ?? '').replace(' body', '')}</span>
                </div>
                <span
                  className="shrink-0 ml-2 px-1.5 py-0.5 rounded font-bold"
                  style={{
                    background: b.isMappedByCmdr ? 'rgba(52,211,153,0.18)' : 'var(--t-accent-soft)',
                    color: b.isMappedByCmdr ? '#34d399' : 'var(--t-accent)'
                  }}
                >
                  {b.isMappedByCmdr ? 'DSS ✓' : `MAP ${formatCredits(b.estimatedPotentialDssValue).replace(' cr', '')}`}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-zinc-400">No terraformable or high-value worlds logged in this system.</div>
        )}
      </div>

      {/* Personal Cartographer Notes (hidden in Stream Mode) */}
      {!streamMode && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <span className="text-zinc-400">CARTOGRAPHER NOTES</span>
            {notesSaved && <span className="text-emerald-400">SAVED ✓</span>}
          </div>
          <div className="flex gap-1.5">
            <input
              value={notesDraft}
              onChange={e => onNotesChange(e.target.value)}
              placeholder="Add exploration note..."
              className="flex-1 px-2 py-1 rounded border bg-black text-white outline-none"
              style={{ borderColor: 'var(--t-border-subtle)' }}
            />
            <button
              onClick={onSaveNotes}
              className="px-2.5 py-1 rounded border text-white hover:bg-white/10 cursor-pointer"
              style={{ borderColor: 'var(--t-border-white)' }}
            >
              SAVE
            </button>
          </div>
        </div>
      )}

      {/* Enter Full System Map / Archive Simulator CTA */}
      <button
        onClick={() => onOpenSystemMap()}
        className="w-full py-2.5 rounded font-bold tracking-[0.18em] cursor-pointer text-white hover:brightness-110 transition flex items-center justify-center gap-2"
        style={{ background: 'var(--t-accent)', boxShadow: '0 0 20px var(--t-accent-glow)' }}
      >
        <Compass className="w-4 h-4" />{' '}
        {isCurrentShip ? 'OPEN LIVE SYSTEM MAP & 3D ORRERY →' : 'OPEN IN ARCHIVE SIMULATOR →'}
      </button>
    </div>
  );
};

// TAI (International Atomic Time) leads UTC by exactly 37.000 seconds (zero leap seconds since 2017-01-01).
// Terrestrial Time (TT / JPL Ephemeris Time) = TAI + 32.184 seconds.
const TAI_OFFSET_MS = 37_000;

const GALACTIC_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const AtomicClockPill: React.FC<{ missionStartIso?: string | null }> = ({ missionStartIso }) => {
  const galDateRef = useRef<HTMLSpanElement | null>(null);
  const utcRef = useRef<HTMLSpanElement | null>(null);
  const taiRef = useRef<HTMLSpanElement | null>(null);
  const metRef = useRef<HTMLSpanElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sessionStartMsRef = useRef<number>(Date.now());

  useEffect(() => {
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const originMs = missionStartIso && Number.isFinite(Date.parse(missionStartIso))
      ? Date.parse(missionStartIso)
      : sessionStartMsRef.current;

    const tick = () => {
      const nowMs = Date.now();
      const utc = new Date(nowMs);
      const tai = new Date(nowMs + TAI_OFFSET_MS);
      const uStr = `${pad2(utc.getUTCHours())}:${pad2(utc.getUTCMinutes())}:${pad2(utc.getUTCSeconds())}`;
      const tenths = Math.floor(tai.getUTCMilliseconds() / 100);
      const tStr = `${pad2(tai.getUTCHours())}:${pad2(tai.getUTCMinutes())}:${pad2(tai.getUTCSeconds())}.${tenths}`;
      if (utcRef.current) utcRef.current.textContent = uStr;
      if (taiRef.current) taiRef.current.textContent = tStr;
      if (galDateRef.current && (tenths === 0 || !galDateRef.current.textContent)) {
        const galYear = utc.getUTCFullYear() + 1286;
        galDateRef.current.textContent = `${pad2(utc.getUTCDate())} ${GALACTIC_MONTHS[utc.getUTCMonth()]} ${galYear}`;
      }
      if (metRef.current && tenths === 0) {
        const elapsedSec = Math.max(0, Math.floor((nowMs - originMs) / 1000));
        const days = Math.floor(elapsedSec / 86400);
        const hrs = Math.floor((elapsedSec % 86400) / 3600);
        const mins = Math.floor((elapsedSec % 3600) / 60);
        const secs = elapsedSec % 60;
        metRef.current.textContent = days > 0
          ? `T+${days}d ${pad2(hrs)}:${pad2(mins)}`
          : `T+${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
      }
      if (containerRef.current && tenths === 0) {
        const galYear = utc.getUTCFullYear() + 1286;
        const tt = new Date(nowMs + TAI_OFFSET_MS + 32_184);
        const ttStr = `${pad2(tt.getUTCHours())}:${pad2(tt.getUTCMinutes())}:${pad2(tt.getUTCSeconds())}`;
        containerRef.current.title = `Galactic Standard Date: ${pad2(utc.getUTCDate())} ${GALACTIC_MONTHS[utc.getUTCMonth()]} ${galYear} (+1,286 yr) · Mission Elapsed Time (${missionStartIso ? 'Active Expedition' : 'Session'}) · UTC ${uStr}Z · International Atomic Time (TAI = UTC + 37.000s): ${tStr} · JPL Ephemeris TT: ${ttStr}`;
      }
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [missionStartIso]);

  return (
    <div
      ref={containerRef}
      className="flex items-center gap-2 px-2 py-0.5 rounded border bg-white/[0.03] tabular-nums"
      style={{ borderColor: 'var(--t-border-subtle)' }}
    >
      <span className="hidden 2xl:flex items-center gap-1">
        <span className="text-rose-400 font-bold">GAL</span>
        <span ref={galDateRef} className="text-zinc-200 font-bold"></span>
      </span>
      <span className="text-zinc-600 hidden 2xl:inline">·</span>
      <span className="hidden xl:flex items-center gap-1">
        <span className="text-amber-400 font-bold">MET</span>
        <span ref={metRef} className="text-amber-200 font-bold">T+00:00:00</span>
      </span>
      <span className="text-zinc-600 hidden xl:inline">·</span>
      <span className="flex items-center gap-1">
        <span className="text-zinc-400">UTC</span>
        <span ref={utcRef} className="text-white font-bold">00:00:00</span>
      </span>
      <span className="text-zinc-600 hidden sm:inline">·</span>
      <span className="hidden sm:flex items-center gap-1">
        <span className="text-cyan-400 font-bold">TAI</span>
        <span ref={taiRef} className="text-cyan-200 font-bold">00:00:37.0</span>
      </span>
    </div>
  );
};

const EdsmRatePill: React.FC<{ rateLimit: EdsmRateLimitSnapshot; onClick: () => void }> = ({ rateLimit, onClick }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const throttleMs = rateLimit.throttleUntilUtc ? Date.parse(rateLimit.throttleUntilUtc) : 0;
  const needsTick = throttleMs > nowMs;

  useEffect(() => {
    if (!needsTick) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [needsTick, rateLimit.throttleUntilUtc]);

  const throttleSecs = throttleMs > nowMs ? Math.ceil((throttleMs - nowMs) / 1000) : 0;
  const isLimited = throttleSecs > 0;
  const mm = Math.floor(throttleSecs / 60);
  const ss = throttleSecs % 60;
  const countdown = isLimited ? `${mm}:${String(ss).padStart(2, '0')}` : null;
  const queued = rateLimit.queuedRequests ?? 0;

  const reqMin = rateLimit.localRequestsLastMinute ?? 0;
  const reqHr = rateLimit.localRequestsLastHour ?? 0;

  const borderColor = isLimited ? 'rgba(244,63,94,0.65)' : 'rgba(16,185,129,0.42)';
  const background = isLimited ? 'rgba(244,63,94,0.16)' : 'rgba(16,185,129,0.08)';
  const textCls = isLimited ? 'text-red-300' : 'text-emerald-300';
  const dotCls = isLimited ? 'bg-red-400 animate-pulse' : 'bg-emerald-400';

  const headerNote = rateLimit.hasServerHeader && rateLimit.limit > 0
    ? ` · Last header: ${rateLimit.remaining}/${rateLimit.limit}`
    : '';
  const queueNote = queued > 0 ? ` · ${queued} queued` : '';
  const lastReqNote = rateLimit.lastRequestReason ? ` · Last call: ${rateLimit.lastRequestReason}` : '';
  const tooltip = isLimited
    ? `EDSM Rate Limited (HTTP 429${rateLimit.headerSource ? ` · ${rateLimit.headerSource}` : ''}) — queued requests resume in ${countdown}${queueNote}${lastReqNote} — Click to open Settings`
    : `EDSM Accepting Requests${queueNote}${headerNote} · Pace: ${reqMin}/min (${reqHr}/hr)${lastReqNote} — Click to open Settings`;

  return (
    <button
      onClick={onClick}
      className="hidden lg:flex items-center gap-1.5 px-2 py-0.5 rounded border cursor-pointer transition hover:brightness-125 tabular-nums"
      style={{ borderColor, background }}
      title={tooltip}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} />
      <span className="text-zinc-300 font-bold">EDSM</span>
      <span className={`font-bold ${textCls}`}>
        {isLimited ? 'LIMITED' : 'ACCEPTING'}
      </span>
      {countdown && (
        <span className="text-[10px] font-bold text-red-200">↺{countdown}</span>
      )}
      {queued > 0 && (
        <span className={`text-[10px] font-bold ${isLimited ? 'text-amber-300' : 'text-sky-300'}`}>
          {queued}Q
        </span>
      )}
    </button>
  );
};

const RenderTelemetryStrip: React.FC<{
  streamMode: boolean;
  onOpenGraphicsSettings: () => void;
  onToggleTargetFps?: (nextFps: TargetFpsMode) => void;
  onToggleAutoIdleFps?: (nextIdle: boolean) => void;
}> = ({
  streamMode,
  onOpenGraphicsSettings,
  onToggleTargetFps,
  onToggleAutoIdleFps
}) => {
  const [hw] = useState(() => detectHardwareInfo());
  const [rt, setRt] = useState<RenderTelemetryStats>(() => getTextureCacheStats());
  const [fpsSnap, setFpsSnap] = useState<{
    fps: number;
    mode: TargetFpsMode;
    effectiveMode: TargetFpsMode;
    effectiveCap: EffectiveFpsCap;
    state: AutoFpsState;
    autoIdleFps: boolean;
    isStream: boolean;
  }>(() => getLiveFpsSnapshot());

  useEffect(() => {
    setViewportStreamMode(streamMode);
    setFpsSnap(getLiveFpsSnapshot());
  }, [streamMode]);

  useEffect(() => {
    const refresh = () => {
      setRt(getTextureCacheStats());
      setFpsSnap(getLiveFpsSnapshot());
    };
    refresh();
    const unsub = subscribeGraphicsPrefs(() => {
      setFpsSnap(getLiveFpsSnapshot());
      setRt(getTextureCacheStats());
    });
    const id = window.setInterval(refresh, 500);
    return () => {
      unsub();
      window.clearInterval(id);
    };
  }, []);

  const totalWorkers = rt.poolWorkers > 0 ? rt.poolWorkers : rt.maxRenderWorkers;
  const totalQueued = rt.queuedPlate + rt.queuedFocus + rt.queuedBase + rt.queuedBg4k;
  const vramLabel = rt.estimatedVramMB >= 1024
    ? `${(rt.estimatedVramMB / 1024).toFixed(2)} GB`
    : `${rt.estimatedVramMB} MB`;
  const sysRamLabel = rt.estimatedSysRamMB >= 1024
    ? `${(rt.estimatedSysRamMB / 1024).toFixed(2)} GB`
    : `${rt.estimatedSysRamMB} MB`;

  const activityBadge = rt.activePlateWorkers > 0 || rt.queuedPlate > 0
    ? { label: 'PLATE 4K', cls: 'border-rose-400/70 bg-rose-500/20 text-rose-200', dot: 'bg-rose-400 animate-pulse' }
    : rt.activeFocusWorkers > 0 || rt.queuedFocus > 0
      ? { label: `HERO ${rt.heroResLabel}`, cls: 'border-sky-400/65 bg-sky-500/15 text-sky-200', dot: 'bg-sky-400 animate-pulse' }
      : rt.activeBaseWorkers > 0 || rt.queuedBase > 0
        ? { label: 'STREAM BASE', cls: 'border-amber-400/55 bg-amber-500/15 text-amber-200', dot: 'bg-amber-400 animate-pulse' }
        : rt.activeBg4kWorkers > 0 || rt.queuedBg4k > 0
          ? { label: `BG ${rt.heroResLabel}`, cls: 'border-cyan-400/55 bg-cyan-500/15 text-cyan-200', dot: 'bg-cyan-400 animate-pulse' }
          : { label: 'IDLE', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', dot: 'bg-emerald-400' };

  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-1 border-t text-[10.5px] mono overflow-x-auto tabular-nums"
      style={{ borderColor: 'var(--t-border-subtle)', background: 'rgba(6, 7, 11, 0.94)' }}
    >
      {/* Left: CPU, GPU & Worker Thread Pool */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.025]"
          style={{ borderColor: 'var(--t-border-subtle)' }}
          title={`CPU: ${hw.logicalThreads} Logical Threads · Configured Max Render Workers: ${rt.maxRenderWorkers} (BG 4K cap: ${rt.bg4kWorkers})`}
        >
          <Cpu className="w-3 h-3 text-sky-400 shrink-0" />
          <span className="text-zinc-400">CPU</span>
          <span className="text-sky-300 font-bold">{hw.logicalThreads}T</span>
        </div>

        <div
          className="hidden sm:flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.025] max-w-[290px]"
          style={{ borderColor: 'var(--t-border-subtle)' }}
          title={`WebGL2 Hardware GPU: ${hw.gpuRenderer}`}
        >
          <span className="text-zinc-400 shrink-0">GPU</span>
          <span className="text-emerald-300 font-bold truncate">{hw.gpuRenderer}</span>
        </div>

        <div
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded border transition-colors ${activityBadge.cls}`}
          title={`Worker Pool: ${rt.busyWorkers} busy / ${rt.idleWorkers} idle (${totalWorkers} total · max ${rt.maxRenderWorkers}, BG cap ${rt.bg4kWorkers}) · Queued bands: Plate ${rt.queuedPlate}, Focus ${rt.queuedFocus}, Base ${rt.queuedBase}, BG-4K ${rt.queuedBg4k}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${activityBadge.dot}`} />
          <span className="opacity-75">WORKERS</span>
          <span className="font-bold text-white">
            {rt.busyWorkers}/{totalWorkers} BUSY
          </span>
          <span className="opacity-50">·</span>
          <span className="font-bold">{rt.idleWorkers} IDLE</span>
          {(rt.busyWorkers > 0 || totalQueued > 0) && (
            <>
              <span className="opacity-50">·</span>
              <span className="font-bold">{activityBadge.label}</span>
              {totalQueued > 0 && <span className="opacity-80">+{totalQueued}Q</span>}
            </>
          )}
        </div>
      </div>

      {/* Right: VRAM Footprint, Texture Caches & Active Render Pipeline */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.025]"
          style={{ borderColor: 'var(--t-border-subtle)' }}
          title={`Estimated GPU Texture VRAM (RGBA8 + mipmaps): ${vramLabel} across ${rt.heroCached} ${rt.heroResLabel} hero worlds, ${rt.baseCached} base worlds, and ${rt.ringCached} 2K rings${rt.sysRamCached > 0 ? ` · SysRAM Offload: ${rt.sysRamCached} worlds (~${sysRamLabel}, auto-cleared on jump)` : ''}`}
        >
          <span className="text-zinc-400">VRAM</span>
          <span className="text-amber-300 font-bold">~{vramLabel}</span>
          <span className="text-zinc-600 hidden md:inline">·</span>
          <span className="hidden md:inline text-sky-300 font-bold">
            {rt.heroResLabel} {rt.heroCached}/{rt.heroLimit}
          </span>
          {rt.sysRamCached > 0 && (
            <>
              <span className="text-zinc-600 hidden md:inline">·</span>
              <span className="hidden md:inline text-violet-300 font-bold" title="Hero textures offloaded to System RAM for instant ~3ms re-promotion (wiped on jump)">
                RAM {rt.sysRamCached} (~{sysRamLabel})
              </span>
            </>
          )}
          <span className="text-zinc-600 hidden lg:inline">·</span>
          <span className="hidden lg:inline text-zinc-300">
            BASE {rt.baseCached}/{rt.baseLimit}
          </span>
          {rt.ringCached > 0 && (
            <>
              <span className="text-zinc-600 hidden xl:inline">·</span>
              <span className="hidden xl:inline text-zinc-400">{rt.ringCached} RINGS</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={
            streamMode
              ? undefined
              : () => {
                  const order: readonly TargetFpsMode[] = [0, 165, 120, 60, 30];
                  const idx = order.indexOf(fpsSnap.mode);
                  const nextFps: TargetFpsMode = order[(idx + 1) % order.length];
                  notifyViewportActivity(4200);
                  if (onToggleTargetFps) {
                    onToggleTargetFps(nextFps);
                  } else {
                    saveGraphicsPrefs({ targetFps: nextFps });
                  }
                  setFpsSnap(getLiveFpsSnapshot());
                }
          }
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.025] transition ${streamMode ? 'cursor-default' : 'cursor-pointer hover:bg-white/10 hover:border-cyan-400/50'}`}
          style={{
            borderColor:
              fpsSnap.effectiveMode === 0
                ? fpsSnap.state === 'auto_load'
                  ? 'rgba(251, 146, 60, 0.6)'
                  : fpsSnap.state === 'auto_idle'
                    ? 'rgba(56, 189, 248, 0.5)'
                    : 'rgba(34, 211, 238, 0.65)'
                : fpsSnap.effectiveMode === 30
                  ? 'rgba(251, 191, 36, 0.55)'
                  : fpsSnap.effectiveMode === 165
                    ? 'rgba(52, 211, 153, 0.5)'
                    : 'var(--t-border-subtle)'
          }}
          title={
            streamMode
              ? `Live 3D Frame Rate (Stream max 60 FPS) · Mode: ${fpsSnap.effectiveMode === 0 ? `60 AUTO (${fpsSnap.state === 'auto_load' ? '30 FPS Load Fallback' : fpsSnap.state === 'auto_idle' ? '30 FPS Idle Coast' : '60 FPS Active'})` : '30 FPS CAP'}`
              : `Live 3D Frame Rate · Mode: ${fpsSnap.mode === 0 ? `AUTO (Target ${fpsSnap.effectiveCap} FPS · ${fpsSnap.state === 'auto_load' ? 'Load Fallback' : fpsSnap.state === 'auto_idle' ? 'Idle Coast' : 'Active'})` : `${fpsSnap.mode} FPS CAP`} — Click to cycle AUTO → 165 → 120 → 60 → 30`
          }
        >
          <span
            className={`font-bold ${
              fpsSnap.fps > 0 && fpsSnap.fps < 24
                ? 'text-rose-400'
                : fpsSnap.state === 'auto_load'
                  ? 'text-orange-300'
                  : fpsSnap.effectiveCap === 30
                    ? 'text-amber-300'
                    : 'text-emerald-300'
            }`}
          >
            {fpsSnap.fps > 0 ? `${fpsSnap.fps}` : '--'} FPS
          </span>
          {fpsSnap.state === 'auto_idle' ? (
            <span className="text-[9px] font-bold text-sky-300">IDLE</span>
          ) : fpsSnap.effectiveMode === 0 ? (
            <span
              className={`text-[9px] font-bold ${
                fpsSnap.state === 'auto_load' ? 'text-orange-300' : 'text-cyan-300'
              }`}
            >
              {fpsSnap.state === 'auto_load'
                ? 'AUTO·LOAD'
                : streamMode
                  ? '60 AUTO'
                  : `AUTO·${fpsSnap.effectiveCap}`}
            </span>
          ) : (
            <span
              className={`text-[9px] font-bold ${
                fpsSnap.effectiveMode === 30
                  ? 'text-amber-400/90'
                  : fpsSnap.effectiveMode === 165
                    ? 'text-emerald-400/90'
                    : 'text-zinc-400'
              }`}
            >
              {fpsSnap.effectiveMode === 165 ? 'MAX' : `${fpsSnap.effectiveMode} CAP`}
            </span>
          )}
        </button>

        {!streamMode && fpsSnap.mode !== 30 && (
          <button
            type="button"
            onClick={() => {
              const nextIdle = !fpsSnap.autoIdleFps;
              notifyViewportActivity(4200);
              if (onToggleAutoIdleFps) {
                onToggleAutoIdleFps(nextIdle);
              } else {
                saveGraphicsPrefs({ autoIdleFps: nextIdle });
              }
              setFpsSnap(getLiveFpsSnapshot());
            }}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded border bg-white/[0.025] cursor-pointer transition hover:bg-white/10"
            style={{
              borderColor: fpsSnap.autoIdleFps ? 'rgba(56, 189, 248, 0.45)' : 'var(--t-border-subtle)'
            }}
            title={`Auto-Idle 30 FPS Downshift is ${fpsSnap.autoIdleFps ? 'ON' : 'OFF'} — Click to toggle`}
          >
            <span className={`text-[9.5px] font-bold ${fpsSnap.autoIdleFps ? 'text-sky-300' : 'text-zinc-500'}`}>
              IDLE {fpsSnap.autoIdleFps ? 'ON' : 'OFF'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={streamMode ? undefined : onOpenGraphicsSettings}
          className={`hidden md:flex items-center gap-1.5 px-2 py-0.5 rounded border bg-white/[0.025] transition ${streamMode ? 'cursor-default' : 'cursor-pointer hover:bg-white/10 hover:border-sky-400/50'}`}
          style={{ borderColor: 'var(--t-border-subtle)' }}
          title={streamMode ? 'Active Graphics Pipeline' : 'Click to open Graphics & Worker Pool Settings'}
        >
          <span className="text-zinc-400">GFX</span>
          <span className="text-white font-bold">{rt.heroResLabel}</span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-300">{rt.anisotropy}×AF</span>
          {rt.plate4kSupersampling && (
            <>
              <span className="text-zinc-600">·</span>
              <span className="text-cyan-300 font-bold">4×SSAA</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
