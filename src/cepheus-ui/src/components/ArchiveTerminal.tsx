import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  Database,
  Filter,
  Globe2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Telescope,
  WifiOff
} from 'lucide-react';
import { api } from '../api';
import {
  formatCredits,
  getStarColor,
  type ArchiveQueryRequest,
  type ArchiveQueryResponse,
  type ArchiveSystemHit,
  type DatabaseStats,
  type EdsmRateLimitSnapshot,
  type JumpHistoryRecord,
  type StarSystemDetail,
  type StarSystemSummary
} from '../types';
import { GalacticInsetMap } from './GalacticInsetMap';
import { SystemMapView } from './SystemMapView';
import type { ManualExportPlateTrigger } from './SystemOrrery3D';
import { computeSystemDataShare, mergeLocalAndEdsmDetail } from '../utils/dataProvenance';

interface ArchiveTerminalProps {
  stats: DatabaseStats | null;
  systems: StarSystemSummary[];
  jumpHistory: JumpHistoryRecord[];
  currentSystem: StarSystemSummary | null;
  theme: 'crimson' | 'amber' | 'cyan';
  streamMode?: boolean;
  shipName?: string | null;
  commanderName?: string | null;
  edsmRateLimit?: EdsmRateLimitSnapshot | null;
  orreryControlTrigger?: { command: string; seq: number } | null;
  takeoverActive?: boolean;
  externalLookupRequest?: { systemName: string; forceEdsm?: boolean; seq: number } | null;
  externalLocalSystemRequest?: { systemAddress: number; bodyId?: number; seq: number } | null;
  externalBodySelectRequest?: { bodyId: number; seq: number } | null;
  externalSubViewRequest?: { subView: 'orrery' | 'schematic'; seq: number } | null;
  exportPlateTrigger?: ManualExportPlateTrigger | null;
  onActiveDetailChange?: (detail: StarSystemDetail | null) => void;
  onLoadingStateChange?: (status: { label: string; subLabel?: string } | null) => void;
  onLocateInGalaxy: (address: number) => void;
  onOpenInSystemView: (address: number) => void;
}

interface TelemetryIntegrity {
  status: 'intact' | 'partial' | 'corrupted';
  recoveredBodies: number;
  expectedBodies: number;
  missingBodies: number;
  missingOrbitalPlanets: number;
  headline: string;
  detail: string;
}

interface FailedTransmissionState {
  systemName: string;
  source: 'local' | 'edsm';
  kind: 'not_found' | 'comms_error' | 'rate_limited' | 'disabled';
  reason: string;
  edsmTried: boolean;
}

function evaluateTelemetryIntegrity(
  detail: StarSystemDetail | null,
  dataSource: 'local' | 'edsm'
): TelemetryIntegrity | null {
  if (!detail) return null;
  const bodies = detail.bodies ?? [];
  const realBodies = bodies.filter(b => b.category === 'Star' || b.category === 'Planet');
  const sys = detail.system;
  const recovered = realBodies.length;
  const expected = Math.max(sys.bodyCount || 0, sys.edsmBodyCount || 0, recovered);
  const missing = Math.max(0, expected - recovered);
  const planets = realBodies.filter(b => b.category === 'Planet');
  const missingOrbitalPlanets = planets.filter(
    b => (!b.semiMajorAxis || b.semiMajorAxis <= 0) && (b.distanceFromArrivalLS === null || b.distanceFromArrivalLS === undefined)
  ).length;

  // Completely empty / unrecoverable dataset -> Corrupted & Simulation Aborted
  if (recovered === 0) {
    return {
      status: 'corrupted',
      recoveredBodies: 0,
      expectedBodies: expected,
      missingBodies: expected,
      missingOrbitalPlanets: 0,
      headline: dataSource === 'edsm'
        ? 'EDSM TELEMETRY CORRUPTED · 0 BODIES RECEIVED'
        : 'LOCAL DATASET CORRUPTED · NO BODY PACKETS FOUND',
      detail: dataSource === 'edsm'
        ? `EDSM returned coordinates for ${sys.displayName}, but zero planetary or stellar scan packets are on record.`
        : `Navigation log recorded a jump into ${sys.displayName}, but no honk/FSS body telemetry packets exist in the local database.`
    };
  }

  // Partial / incomplete scan (either local or EDSM partial upload, or planets missing orbital mechanics)
  if (missing > 0 || missingOrbitalPlanets > 0) {
    const parts: string[] = [];
    if (missing > 0) parts.push(`${recovered}/${expected} bodies recovered (${missing} missing)`);
    if (missingOrbitalPlanets > 0) parts.push(`${missingOrbitalPlanets} world${missingOrbitalPlanets > 1 ? 's' : ''} missing Keplerian ephemeris`);
    return {
      status: 'partial',
      recoveredBodies: recovered,
      expectedBodies: expected,
      missingBodies: missing,
      missingOrbitalPlanets,
      headline: dataSource === 'edsm'
        ? 'PARTIAL EDSM DATASET · INCOMPLETE RELAY'
        : 'INCOMPLETE LOCAL DATASET · DEGRADED TELEMETRY',
      detail: parts.join(' · ')
    };
  }

  return {
    status: 'intact',
    recoveredBodies: recovered,
    expectedBodies: expected,
    missingBodies: 0,
    missingOrbitalPlanets: 0,
    headline: 'TELEMETRY INTACT',
    detail: `${recovered}/${expected} bodies verified`
  };
}

/**
 * Animated sci-fi subspace signal-loss & broken-orrery canvas for corrupted/unrenderable systems.
 */
const CorruptedSimulationScreen: React.FC<{
  systemName: string;
  source: 'local' | 'edsm';
  headline: string;
  detail: string;
  edsmRecoveryNote?: string | null;
  canAttemptEdsm: boolean;
  retrying: boolean;
  onAttemptEdsm: () => void;
  onReturnToGate: () => void;
}> = ({
  systemName,
  source,
  headline,
  detail,
  edsmRecoveryNote,
  canAttemptEdsm,
  retrying,
  onAttemptEdsm,
  onReturnToGate
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let lastDrawMs = 0;
    const draw = (t: number) => {
      if (document.hidden || (lastDrawMs > 0 && t - lastDrawMs < 42)) {
        raf = window.requestAnimationFrame(draw);
        return;
      }
      lastDrawMs = t;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.fillStyle = '#050609';
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const jitter = Math.sin(t * 0.037) > 0.86 ? (Math.sin(t * 0.7) * 6) : 0;

      // Broken / torn holographic orbital rings attempting to reconstruct
      for (let i = 1; i <= 4; i++) {
        const rx = Math.min(w, h) * (0.12 * i);
        const ry = rx * 0.36;
        const rot = -0.18 + Math.sin(t * 0.0007 + i) * 0.04;
        ctx.save();
        ctx.translate(cx + (i % 2 === 0 ? jitter : -jitter * 0.5), cy);
        ctx.rotate(rot);
        ctx.setLineDash([12, 8 + i * 3, 4, 16]);
        ctx.lineDashOffset = -(t * 0.02 * (i % 2 === 0 ? 1 : -1));
        ctx.strokeStyle = i === 1 ? 'rgba(255,46,76,0.34)' : 'rgba(56,189,248,0.18)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Sporadic horizontal interference tear bars
      const bars = 9;
      for (let b = 0; b < bars; b++) {
        const seed = Math.sin(t * 0.008 + b * 17.3);
        if (seed > 0.68) {
          const y = ((b * 97 + t * 0.09) % h);
          const barH = 1 + (b % 3);
          ctx.fillStyle = b % 2 === 0 ? 'rgba(255, 46, 76, 0.12)' : 'rgba(56, 189, 248, 0.1)';
          ctx.fillRect(0, y, w, barH);
        }
      }

      // Faint static snow specks
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let s = 0; s < 55; s++) {
        const sx = Math.abs(Math.sin(t * 0.0011 + s * 43.7) * w);
        const sy = Math.abs(Math.cos(t * 0.0013 + s * 19.1) * h);
        ctx.fillRect(sx, sy, 2, 1);
      }

      raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden flex items-center justify-center p-6 bg-[#050609]">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block opacity-85" />
      <div className="corrupted-scanbar" />
      <div className="scanlines absolute inset-0" />

      <div className="relative z-10 max-w-lg w-full bg-[#090a10]/92 border border-red-500/50 rounded-xl p-6 shadow-[0_0_50px_rgba(255,46,76,0.2)] glitch-card-corrupt space-y-4 font-mono">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-lg bg-red-600/20 border border-red-500/50 flex items-center justify-center shrink-0">
            {source === 'edsm' ? (
              <WifiOff className="w-5 h-5 text-red-400" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-red-400" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-[10px] tracking-[0.2em] uppercase text-red-400 font-bold">
              {source === 'edsm'
                ? 'EDSM SUBSPACE RELAY // SIGNAL LOST'
                : 'LOCAL ARCHIVE // TELEMETRY CORRUPTED'}
            </div>
            <h2 className="text-base md:text-lg font-bold text-white mt-0.5 glitch-text">
              SIMULATION FAILED TO RENDER
            </h2>
            <div className="text-xs text-amber-300 font-semibold mt-0.5 truncate">
              TARGET: {systemName}
            </div>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-black/60 border border-red-500/30 space-y-1.5 text-[11px]">
          <div className="text-red-300 font-bold">{headline}</div>
          <div className="text-zinc-300 leading-relaxed">{detail}</div>
          <div className="pt-1.5 mt-1.5 border-t border-white/10 text-[9px] text-zinc-500 grid grid-cols-2 gap-1">
            <span>ERR_CODE: 0xE7_EPHEMERIS_VOID</span>
            <span>CRC32_VERIFY: FAILED</span>
            <span>ORBITAL_PACKETS: 0 RECOVERED</span>
            <span>HOLO_ENGINE: ABORTED</span>
          </div>
        </div>

        {edsmRecoveryNote && (
          <div className="p-2.5 rounded-lg bg-amber-950/45 border border-amber-500/40 text-[10px] text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{edsmRecoveryNote}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {canAttemptEdsm && (
            <button
              disabled={retrying}
              onClick={onAttemptEdsm}
              className="flex-1 px-3.5 py-2 rounded-lg bg-sky-600/25 hover:bg-sky-600/35 disabled:opacity-40 border border-sky-400/50 text-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              {retrying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
              {source === 'edsm' ? 'RETRY REMOTE TRANSMISSION' : 'ATTEMPT SPANSH / EDSM RECOVERY'}
            </button>
          )}
          <button
            onClick={onReturnToGate}
            className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-zinc-200 text-xs font-semibold transition cursor-pointer"
          >
            RETURN TO QUERY GATE
          </button>
        </div>
      </div>
    </div>
  );
};

const BODY_TYPE_OPTIONS = [
  { id: 'earthlike', label: 'Earth-Like', accent: 'emerald' },
  { id: 'water', label: 'Water World', accent: 'sky' },
  { id: 'ammonia', label: 'Ammonia World', accent: 'amber' },
  { id: 'terraformable', label: 'Terraformable', accent: 'cyan' },
  { id: 'hmc', label: 'High Metal Content', accent: 'orange' },
  { id: 'metal_rich', label: 'Metal-Rich', accent: 'yellow' },
  { id: 'gas_giant_life', label: 'GG w/ Life', accent: 'teal' },
  { id: 'gas_giant', label: 'Gas Giant', accent: 'zinc' },
  { id: 'landable', label: 'Landable', accent: 'zinc' },
  { id: 'ringed', label: 'Ringed', accent: 'zinc' },
  { id: 'ring_scanned', label: 'Scanned Ring', accent: 'emerald' },
  { id: 'ring_hotspot', label: 'Ring Hotspots', accent: 'amber' },
  { id: 'tritium', label: 'Tritium Ring', accent: 'cyan' },
  { id: 'atmospheric', label: 'Atmo Landable', accent: 'sky' },
  { id: 'bio', label: 'Biological', accent: 'emerald' },
  { id: 'geo', label: 'Geological', accent: 'amber' },
  { id: 'lava', label: 'Lava World', accent: 'red' },
  { id: 'volcanism', label: 'Volcanism', accent: 'red' }
];

const STAR_CLASS_OPTIONS = [
  { id: 'O', label: 'O' },
  { id: 'B', label: 'B' },
  { id: 'A', label: 'A' },
  { id: 'F', label: 'F' },
  { id: 'G', label: 'G' },
  { id: 'K', label: 'K' },
  { id: 'M', label: 'M' },
  { id: 'blackhole', label: 'Black Hole' },
  { id: 'neutron', label: 'Neutron' },
  { id: 'whitedwarf', label: 'White Dwarf' },
  { id: 'wolf_rayet', label: 'Wolf-Rayet' },
  { id: 'giant', label: 'Giant / Carbon' },
  { id: 'scoopable', label: 'Scoopable (KGBFOAM)' },
  { id: 'multi_star', label: 'Multi-Star (2+)' }
];

const QUICK_PRESETS: { label: string; desc: string; patch: Partial<ArchiveQueryRequest> }[] = [
  {
    label: 'Earth-Like Worlds',
    desc: 'All cataloged ELW systems',
    patch: { bodyTypes: ['earthlike'], starClasses: [], sortBy: 'value' }
  },
  {
    label: 'Water & Ammonia',
    desc: 'Oceanic & exotic biosphere candidates',
    patch: { bodyTypes: ['water', 'ammonia'], starClasses: [], sortBy: 'value' }
  },
  {
    label: 'Unmapped Terraformables',
    desc: 'Terraformable worlds still needing DSS',
    patch: { bodyTypes: ['terraformable'], needsDssOnly: true, starClasses: [], sortBy: 'value' }
  },
  {
    label: 'Exotic Stars',
    desc: 'Black Holes, Neutrons, White Dwarfs & O-Class',
    patch: { bodyTypes: [], starClasses: ['blackhole', 'neutron', 'whitedwarf', 'O'], sortBy: 'value' }
  },
  {
    label: '1M+ cr Jackpots',
    desc: 'Systems worth over 1,000,000 cr',
    patch: { bodyTypes: [], starClasses: [], minEstimatedValue: 1_000_000, sortBy: 'value' }
  },
  {
    label: 'Stations & Carriers',
    desc: 'Systems with ports or fleet carriers',
    patch: { bodyTypes: [], starClasses: [], hasStationsOnly: true, sortBy: 'dist_ship' }
  },
  {
    label: 'Biological Signals',
    desc: 'Landable worlds with Exobiology signals',
    patch: { bodyTypes: ['bio'], starClasses: [], sortBy: 'recent' }
  },
  {
    label: 'Tritium Rings',
    desc: 'Scanned rings with Fleet Carrier Tritium hotspots',
    patch: { bodyTypes: ['tritium'], starClasses: [], sortBy: 'dist_ship' }
  }
];

function createEmptyQuery(): ArchiveQueryRequest {
  return {
    text: '',
    bodyTypes: [],
    matchAllBodyTypes: false,
    starClasses: [],
    firstDiscoveryOnly: false,
    needsDssOnly: false,
    fullyScannedOnly: false,
    hasPhenomenaOnly: false,
    hasStationsOnly: false,
    minEstimatedValue: null,
    minDistSol: null,
    maxDistSol: null,
    sortBy: 'value',
    limit: 200
  };
}

export const ArchiveTerminal: React.FC<ArchiveTerminalProps> = ({
  stats,
  systems,
  jumpHistory,
  currentSystem,
  theme,
  streamMode = false,
  shipName,
  commanderName = null,
  edsmRateLimit,
  orreryControlTrigger,
  takeoverActive = false,
  externalLookupRequest,
  externalLocalSystemRequest,
  externalBodySelectRequest,
  externalSubViewRequest,
  exportPlateTrigger = null,
  onActiveDetailChange,
  onLoadingStateChange,
  onLocateInGalaxy,
  onOpenInSystemView
}) => {
  const [stage, setStage] = useState<'gate' | 'results'>('gate');
  const [query, setQuery] = useState<ArchiveQueryRequest>(() => createEmptyQuery());
  const [directName, setDirectName] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active workspace data
  const [queryResponse, setQueryResponse] = useState<ArchiveQueryResponse | null>(null);
  const [activeDataSource, setActiveDataSource] = useState<'local' | 'spansh' | 'edsm' | 'hybrid' | 'nasa'>('local');
  const [activeFromCache, setActiveFromCache] = useState(false);
  const [phaseEstimated, setPhaseEstimated] = useState(false);
  const [activeDetail, setActiveDetail] = useState<StarSystemDetail | null>(null);
  const [activeDistanceFromShip, setActiveDistanceFromShip] = useState<number | null>(null);
  const [selectedBodyId, setSelectedBodyId] = useState<number | null>(null);
  const [archiveFocusBodyTrigger, setArchiveFocusBodyTrigger] = useState<{ bodyId: number; seq: number } | null>(null);
  const [subView, setSubView] = useState<'schematic' | 'orrery'>('orrery');
  const [loadingSystem, setLoadingSystem] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('CONSTRUCTING 3D ORBITAL SIMULATION...');

  useEffect(() => {
    if (!onLoadingStateChange) return;
    if (loadingSystem || loading) {
      onLoadingStateChange({
        label: loadingMessage || 'SYNCHRONIZING ARCHIVE TELEMETRY…',
        subLabel: directName.trim() ? directName.trim().toUpperCase() : undefined
      });
    } else {
      onLoadingStateChange(null);
    }
  }, [loadingSystem, loading, loadingMessage, directName, onLoadingStateChange]);

  useEffect(() => () => {
    onLoadingStateChange?.(null);
  }, [onLoadingStateChange]);
  const [autoEdsmFallback, setAutoEdsmFallback] = useState(true);
  const [failedTx, setFailedTx] = useState<FailedTransmissionState | null>(null);
  const [edsmRecoveryNote, setEdsmRecoveryNote] = useState<string | null>(null);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    if (!edsmRateLimit) return;
    const thr = edsmRateLimit.throttleUntilUtc ? Date.parse(edsmRateLimit.throttleUntilUtc) : 0;
    if (thr <= Date.now()) return;
    const id = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [edsmRateLimit]);

  const edsmBudgetInfo = useMemo(() => {
    if (!edsmRateLimit) return null;
    const thrMs = edsmRateLimit.throttleUntilUtc ? Date.parse(edsmRateLimit.throttleUntilUtc) : 0;
    const thrSecs = thrMs > nowTickMs ? Math.ceil((thrMs - nowTickMs) / 1000) : 0;
    const isLimited = thrSecs > 0;
    const countdown = isLimited ? `${Math.floor(thrSecs / 60)}:${String(thrSecs % 60).padStart(2, '0')}` : null;
    const queued = edsmRateLimit.queuedRequests ?? 0;
    const reqMin = edsmRateLimit.localRequestsLastMinute ?? 0;
    const reqHr = edsmRateLimit.localRequestsLastHour ?? 0;
    const lastReason = edsmRateLimit.lastRequestReason ?? null;
    const headerSource = edsmRateLimit.headerSource ?? null;
    return { isLimited, countdown, queued, reqMin, reqHr, lastReason, headerSource };
  }, [edsmRateLimit, nowTickMs]);

  const hasAnyFilter = useMemo(() => {
    return (
      Boolean(query.text?.trim()) ||
      query.bodyTypes.length > 0 ||
      query.starClasses.length > 0 ||
      Boolean(query.firstDiscoveryOnly) ||
      Boolean(query.needsDssOnly) ||
      Boolean(query.fullyScannedOnly) ||
      Boolean(query.hasPhenomenaOnly) ||
      Boolean(query.hasStationsOnly) ||
      (query.minEstimatedValue !== null && query.minEstimatedValue !== undefined && query.minEstimatedValue > 0) ||
      (query.minDistSol !== null && query.minDistSol !== undefined && query.minDistSol > 0) ||
      (query.maxDistSol !== null && query.maxDistSol !== undefined && query.maxDistSol > 0)
    );
  }, [query]);

  const computeDistFromShip = useCallback(
    (x: number, y: number, z: number): number | null => {
      if (!currentSystem) return null;
      return Math.hypot(x - currentSystem.x, y - currentSystem.y, z - currentSystem.z);
    },
    [currentSystem]
  );

  const applyLocalWithAutoEdsmFallback = useCallback(
    async (det: StarSystemDetail, distFromShip: number | null, preferredBodyId?: number | null) => {
      const localEval = evaluateTelemetryIntegrity(det, 'local');

      // If local dataset is complete/intact, render immediately with zero EDSM calls!
      if (!localEval || localEval.status === 'intact' || !autoEdsmFallback) {
        setActiveDetail(det);
        setActiveDataSource('local');
        setPhaseEstimated(false);
        setActiveDistanceFromShip(distFromShip);
        const bestBody =
          preferredBodyId ??
          det.bodies.find(b => b.isHighValue)?.bodyId ??
          det.bodies[0]?.bodyId ??
          null;
        setSelectedBodyId(bestBody);
        return;
      }

      // Local dataset is partial or empty -> automatically check EDSM for missing telemetry!
      setLoadingMessage(`LOCAL TELEMETRY INCOMPLETE (${localEval.recoveredBodies}/${localEval.expectedBodies}) — QUERYING EDSM RELAY...`);
      try {
        const remote = await api.lookupArchiveSystem(det.system.name, true);
        const remoteRealCount = remote.found && remote.detail
          ? remote.detail.bodies.filter(b => b.category === 'Star' || b.category === 'Planet').length
          : 0;

        // If EDSM has more bodies than local:
        // - If local had SOME bodies (> 0), perform Local-First Smart Merge so CMDR's own bodies keep exact
        //   live orbital phase & discovery flags while EDSM fills ONLY the missing gaps!
        // - If local had 0 bodies, render pure EDSM remote dataset (LOCAL 0% · EDSM 100%).
        if (remote.found && remote.detail && remoteRealCount > localEval.recoveredBodies) {
          const remoteKind: 'spansh' | 'edsm' = remote.dataSource === 'spansh' ? 'spansh' : 'edsm';
          if (localEval.recoveredBodies > 0) {
            const { merged, addedRealBodies } = mergeLocalAndEdsmDetail(det, remote.detail, remoteKind);
            setActiveDetail(merged);
            setActiveDataSource('hybrid');
            setActiveFromCache(Boolean(remote.fromCache));
            setPhaseEstimated(Boolean(remote.phaseEstimated));
            setActiveDistanceFromShip(distFromShip ?? remote.distanceFromShip ?? null);
            setEdsmRecoveryNote(
              `Local-First Smart Merge: kept ${localEval.recoveredBodies} local CMDR scan(s) & merged +${addedRealBodies} missing body packet(s) from ${remoteKind.toUpperCase()}.`
            );
            const bestBody =
              preferredBodyId ??
              merged.bodies.find(b => b.isHighValue)?.bodyId ??
              merged.bodies[0]?.bodyId ??
              null;
            setSelectedBodyId(bestBody);
            return;
          }

          setActiveDetail(remote.detail);
          setActiveDataSource(remoteKind);
          setActiveFromCache(Boolean(remote.fromCache));
          setPhaseEstimated(Boolean(remote.phaseEstimated));
          setActiveDistanceFromShip(remote.distanceFromShip ?? distFromShip);
          setEdsmRecoveryNote(
            `Local log had 0 body packets — automatically recovered ${remoteRealCount} bodies from ${remoteKind.toUpperCase()}${remote.fromCache ? ' (local cache)' : ''}.`
          );
          const bestBody =
            remote.detail.bodies.find(b => b.isHighValue)?.bodyId ??
            remote.detail.bodies[0]?.bodyId ??
            null;
          setSelectedBodyId(bestBody);
          return;
        }

        // Neither local nor EDSM has ANY bodies at all -> full-blown No Results / Empty Telemetry
        if (localEval.recoveredBodies === 0 && remoteRealCount === 0) {
          setActiveDetail(det);
          setActiveDataSource('local');
          setPhaseEstimated(false);
          setActiveDistanceFromShip(distFromShip);
          setSelectedBodyId(null);
          setEdsmRecoveryNote(
            remote.failureKind === 'not_found'
              ? 'Auto-checked EDSM relay — neither Local Archive nor EDSM has any planetary telemetry for this system.'
              : `Auto-checked EDSM relay — ${remote.message || 'no remote planetary data available'}.`
          );
          return;
        }

        // Local has SOME bodies, EDSM has nothing better -> render local with Partial Corruption glitch!
        setActiveDetail(det);
        setActiveDataSource('local');
        setPhaseEstimated(false);
        setActiveDistanceFromShip(distFromShip);
        setEdsmRecoveryNote(
          remote.failureKind === 'not_found'
            ? 'EDSM relay checked — system not on EDSM record; displaying partial local telemetry.'
            : `EDSM relay checked (${remoteRealCount}b remote) — no additional bodies available; displaying partial local telemetry.`
        );
        const bestBody =
          preferredBodyId ??
          det.bodies.find(b => b.isHighValue)?.bodyId ??
          det.bodies[0]?.bodyId ??
          null;
        setSelectedBodyId(bestBody);
      } catch {
        // Fallback to local partial/corrupted state if EDSM request failed
        setActiveDetail(det);
        setActiveDataSource('local');
        setPhaseEstimated(false);
        setActiveDistanceFromShip(distFromShip);
        setEdsmRecoveryNote('EDSM auto-recovery check interrupted — displaying local telemetry.');
        const bestBody =
          preferredBodyId ??
          det.bodies.find(b => b.isHighValue)?.bodyId ??
          det.bodies[0]?.bodyId ??
          null;
        setSelectedBodyId(bestBody);
      }
    },
    [autoEdsmFallback]
  );

  const loadReqSeqRef = useRef(0);

  const loadLocalSystemByAddress = useCallback(async (address: number, preferredBodyId?: number | null) => {
    const reqId = ++loadReqSeqRef.current;
    setLoadingSystem(true);
    setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
    setErrorMsg(null);
    setFailedTx(null);
    setEdsmRecoveryNote(null);
    try {
      const det = await api.getSystemDetail(address);
      if (reqId !== loadReqSeqRef.current) return;
      const dist = computeDistFromShip(det.system.x, det.system.y, det.system.z);
      await applyLocalWithAutoEdsmFallback(det, dist, preferredBodyId);
      if (reqId !== loadReqSeqRef.current) return;
      setStage('results');
    } catch (err) {
      if (reqId !== loadReqSeqRef.current) return;
      const fallbackSys = systems.find(s => s.systemAddress === address);
      setActiveDetail(null);
      setActiveDataSource('local');
      setFailedTx({
        systemName: fallbackSys?.displayName ?? `ADDR:${address}`,
        source: 'local',
        kind: 'comms_error',
        reason: err instanceof Error ? err.message : 'Local SQLite record could not be decoded.',
        edsmTried: false
      });
      setStage('results');
    } finally {
      if (reqId === loadReqSeqRef.current) {
        setLoadingSystem(false);
        setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
      }
    }
  }, [computeDistFromShip, systems, applyLocalWithAutoEdsmFallback]);

  const loadLocalSystemForSimulation = useCallback(async (hit: ArchiveSystemHit) => {
    const reqId = ++loadReqSeqRef.current;
    setLoadingSystem(true);
    setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
    setErrorMsg(null);
    setFailedTx(null);
    setEdsmRecoveryNote(null);
    try {
      const det = await api.getSystemDetail(hit.system.systemAddress);
      if (reqId !== loadReqSeqRef.current) return;
      await applyLocalWithAutoEdsmFallback(det, hit.distanceFromShip, hit.matchingBodies[0]?.bodyId ?? null);
    } catch (err) {
      if (reqId !== loadReqSeqRef.current) return;
      setActiveDetail(null);
      setFailedTx({
        systemName: hit.system.displayName,
        source: 'local',
        kind: 'comms_error',
        reason: err instanceof Error ? err.message : 'Failed to decode local archive packets.',
        edsmTried: false
      });
    } finally {
      if (reqId === loadReqSeqRef.current) {
        setLoadingSystem(false);
        setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
      }
    }
  }, [applyLocalWithAutoEdsmFallback]);

  const executeLocalQuery = useCallback(async (override?: ArchiveQueryRequest) => {
    const req = override ?? query;
    setLoading(true);
    setErrorMsg(null);
    setFailedTx(null);
    setEdsmRecoveryNote(null);
    try {
      const res = await api.queryArchive(req);
      setQueryResponse(res);
      setStage('results');
      if (res.results.length > 0) {
        await loadLocalSystemForSimulation(res.results[0]);
      } else {
        setActiveDetail(null);
        setActiveDataSource('local');
        setActiveDistanceFromShip(null);
        setSelectedBodyId(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Archive query failed.');
    } finally {
      setLoading(false);
    }
  }, [query, loadLocalSystemForSimulation]);

  const executeNasaLookup = useCallback(async (nameToSearch: string) => {
    const clean = nameToSearch.trim();
    if (!clean) {
      setErrorMsg('Enter a real exoplanet host star (e.g. TRAPPIST-1, WASP-12, KELT-9, HR 8799, 55 Cnc).');
      return;
    }
    const reqId = ++loadReqSeqRef.current;
    setDirectName(clean);
    setLoading(true);
    setLoadingSystem(true);
    setLoadingMessage('QUERYING NASA EXOPLANET ARCHIVE (PSCOMPPARS)…');
    setErrorMsg(null);
    setFailedTx(null);
    setEdsmRecoveryNote(null);
    try {
      const res = await api.lookupNasaExoplanetSystem(clean);
      if (reqId !== loadReqSeqRef.current) return;
      if (!res.found || !res.detail) {
        setQueryResponse(null);
        setActiveDetail(null);
        setActiveDataSource('nasa');
        setActiveDistanceFromShip(null);
        setSelectedBodyId(null);
        setFailedTx({
          systemName: clean,
          source: 'edsm',
          kind: res.failureKind ?? 'not_found',
          reason: res.message || `No confirmed exoplanet system matching "${clean}" in NASA Exoplanet Archive.`,
          edsmTried: true
        });
        setStage('results');
        return;
      }
      setQueryResponse(null);
      setFailedTx(null);
      setActiveDetail(res.detail);
      setActiveDataSource('nasa');
      setActiveFromCache(Boolean(res.fromCache));
      setPhaseEstimated(true);
      setActiveDistanceFromShip(computeDistFromShip(res.detail.system.x, res.detail.system.y, res.detail.system.z));
      const bestBody =
        res.detail.bodies.find(b => b.category === 'Planet') ??
        res.detail.bodies[0] ??
        null;
      setSelectedBodyId(bestBody ? bestBody.bodyId : null);
      setStage('results');
    } catch (err) {
      if (reqId !== loadReqSeqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'NASA Exoplanet Archive lookup failed.');
    } finally {
      if (reqId === loadReqSeqRef.current) {
        setLoading(false);
        setLoadingSystem(false);
        setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
      }
    }
  }, [computeDistFromShip]);

  const executeDirectLookup = useCallback(async (nameToSearch: string, forceEdsm = false, isRecoveryAttempt = false) => {
    const clean = nameToSearch.trim();
    if (!clean) {
      setErrorMsg('Enter a system name (e.g., Sol, Colonia, Sagittarius A*) to look up.');
      return;
    }
    const reqId = ++loadReqSeqRef.current;
    setLoading(true);
    setLoadingSystem(true);
    setErrorMsg(null);
    if (!isRecoveryAttempt) {
      setFailedTx(null);
      setEdsmRecoveryNote(null);
    }
    try {
      const res = await api.lookupArchiveSystem(clean, forceEdsm);
      if (reqId !== loadReqSeqRef.current) return;
      if (!res.found || !res.detail) {
        if (isRecoveryAttempt && activeDetail) {
          // Keep showing the partial/empty local record, but flag that EDSM recovery ALSO came back empty!
          setEdsmRecoveryNote(
            `Subspace recovery via EDSM failed (${res.message || 'no remote telemetry returned'}). Local dataset remains incomplete.`
          );
          return;
        }
        const failKind =
          res.failureKind ??
          ((res.message ?? '').toLowerCase().includes('not found') || (res.message ?? '').toLowerCase().includes('no record')
            ? 'not_found'
            : 'comms_error');
        setQueryResponse(null);
        setActiveDetail(null);
        setActiveDataSource(forceEdsm ? 'edsm' : res.dataSource);
        setActiveDistanceFromShip(null);
        setSelectedBodyId(null);
        setFailedTx({
          systemName: clean,
          source: 'edsm',
          kind: failKind,
          reason: res.message || `No results found for "${clean}" in the local database or on EDSM.`,
          edsmTried: true
        });
        setStage('results');
        return;
      }

      // If this was an EDSM recovery attempt on a partial local record, perform Local-First Smart Merge!
      if (isRecoveryAttempt && activeDetail && activeDataSource !== 'edsm') {
        const localReal = activeDetail.bodies.filter(b => b.category === 'Star' || b.category === 'Planet').length;
        const remoteReal = res.detail.bodies.filter(b => b.category === 'Star' || b.category === 'Planet').length;
        if (remoteReal === 0) {
          setEdsmRecoveryNote(
            `EDSM subspace relay returned 0 body packets for ${res.detail.system.displayName} — no additional orbital telemetry available.`
          );
          return;
        }
        if (localReal > 0) {
          const remoteKind: 'spansh' | 'edsm' = res.dataSource === 'spansh' ? 'spansh' : 'edsm';
          const { merged, addedRealBodies } = mergeLocalAndEdsmDetail(activeDetail, res.detail, remoteKind);
          if (addedRealBodies > 0) {
            setActiveDetail(merged);
            setActiveDataSource('hybrid');
            setActiveFromCache(Boolean(res.fromCache));
            setPhaseEstimated(Boolean(res.phaseEstimated));
            setFailedTx(null);
            setEdsmRecoveryNote(
              `Local-First Smart Merge: kept ${localReal} local CMDR scan(s) & merged +${addedRealBodies} missing body packet(s) from ${remoteKind.toUpperCase()}.`
            );
            setStage('results');
            return;
          }
          setEdsmRecoveryNote(
            `${remoteKind.toUpperCase()} relay checked (${remoteReal}b remote) — no missing bodies found beyond your ${localReal} local scan(s).`
          );
          return;
        }
      }

      if (!isRecoveryAttempt) {
        setQueryResponse(null);
      }
      setFailedTx(null);

      // On AUTO LOOKUP (forceEdsm === false), if local DB matched but is partial/empty, auto-check EDSM too!
      if (!forceEdsm && !isRecoveryAttempt && res.dataSource === 'local') {
        await applyLocalWithAutoEdsmFallback(res.detail, res.distanceFromShip ?? null);
        setStage('results');
        return;
      }

      setActiveDetail(res.detail);
      setActiveDataSource(res.dataSource);
      setActiveFromCache(Boolean(res.fromCache));
      setPhaseEstimated(Boolean(res.phaseEstimated));
      setActiveDistanceFromShip(res.distanceFromShip ?? null);
      const bestBody =
        res.detail.bodies.find(b => b.isHighValue)?.bodyId ??
        res.detail.bodies[0]?.bodyId ??
        null;
      setSelectedBodyId(bestBody);
      setStage('results');
    } catch (err) {
      if (reqId !== loadReqSeqRef.current) return;
      const msg = err instanceof Error ? err.message : 'Subspace link error.';
      if (isRecoveryAttempt && activeDetail) {
        setEdsmRecoveryNote(`EDSM subspace recovery interrupted: ${msg}`);
      } else {
        setQueryResponse(null);
        setActiveDetail(null);
        setActiveDataSource('edsm');
        setFailedTx({
          systemName: clean,
          source: 'edsm',
          kind: 'comms_error',
          reason: `Communications link interrupted while querying EDSM: ${msg}`,
          edsmTried: true
        });
        setStage('results');
      }
    } finally {
      if (reqId === loadReqSeqRef.current) {
        setLoading(false);
        setLoadingSystem(false);
        setLoadingMessage('CONSTRUCTING 3D ORBITAL SIMULATION...');
      }
    }
  }, [activeDetail, applyLocalWithAutoEdsmFallback]);

  // Handle external Twitch !sys EDSM lookup triggers from App.tsx
  useEffect(() => {
    if (!externalLookupRequest?.systemName) return;
    setDirectName(externalLookupRequest.systemName);
    void executeDirectLookup(externalLookupRequest.systemName, Boolean(externalLookupRequest.forceEdsm));
  }, [externalLookupRequest?.seq]);

  // Handle clicking any previously visited (non-current) system from Galaxy view -> opens in Archive Simulator
  useEffect(() => {
    if (!externalLocalSystemRequest?.systemAddress) return;
    setQueryResponse(null);
    const reqBodyId = externalLocalSystemRequest.bodyId ?? null;
    void loadLocalSystemByAddress(externalLocalSystemRequest.systemAddress, reqBodyId).then(() => {
      if (reqBodyId !== null) {
        setSubView('orrery');
        setArchiveFocusBodyTrigger(prev => ({ bodyId: reqBodyId, seq: (prev?.seq ?? 0) + 1 }));
      }
    });
  }, [externalLocalSystemRequest?.seq]);

  // Handle Twitch !body / !terra selection right inside Archive without leaving the Archive Simulator
  useEffect(() => {
    if (externalBodySelectRequest === null || externalBodySelectRequest === undefined) return;
    setSubView('orrery');
    setSelectedBodyId(externalBodySelectRequest.bodyId);
    setArchiveFocusBodyTrigger(prev => ({ bodyId: externalBodySelectRequest.bodyId, seq: (prev?.seq ?? 0) + 1 }));
  }, [externalBodySelectRequest?.seq]);

  // Handle Twitch !orrery / !schematic switch right inside Archive
  useEffect(() => {
    if (!externalSubViewRequest?.subView) return;
    setSubView(externalSubViewRequest.subView);
  }, [externalSubViewRequest?.seq]);

  // Report currently displayed Archive system to App.tsx so Twitch !bodies / !body stay Archive-aware
  useEffect(() => {
    onActiveDetailChange?.(stage === 'results' ? activeDetail : null);
  }, [stage, activeDetail, onActiveDetailChange]);

  const toggleBodyType = (id: string) => {
    setQuery(prev => ({
      ...prev,
      bodyTypes: prev.bodyTypes.includes(id)
        ? prev.bodyTypes.filter(x => x !== id)
        : [...prev.bodyTypes, id]
    }));
  };

  const toggleStarClass = (id: string) => {
    setQuery(prev => ({
      ...prev,
      starClasses: prev.starClasses.includes(id)
        ? prev.starClasses.filter(x => x !== id)
        : [...prev.starClasses, id]
    }));
  };

  const runPreset = (patch: Partial<ArchiveQueryRequest>) => {
    const next: ArchiveQueryRequest = { ...createEmptyQuery(), ...patch };
    setQuery(next);
    void executeLocalQuery(next);
  };

  const activeFilterSummary = useMemo(() => {
    const chips: string[] = [];
    if (query.text?.trim()) chips.push(`"${query.text.trim()}"`);
    query.bodyTypes.forEach(b => chips.push(BODY_TYPE_OPTIONS.find(o => o.id === b)?.label ?? b));
    query.starClasses.forEach(s => chips.push(`★ ${STAR_CLASS_OPTIONS.find(o => o.id === s)?.label ?? s}`));
    if (query.firstDiscoveryOnly) chips.push('1st Discovery');
    if (query.needsDssOnly) chips.push('Needs DSS');
    if (query.fullyScannedOnly) chips.push('100% Scanned');
    if (query.hasPhenomenaOnly) chips.push('Phenomena');
    if (query.hasStationsOnly) chips.push('Stations/Carriers');
    if (query.minEstimatedValue && query.minEstimatedValue > 0) chips.push(`≥ ${formatCredits(query.minEstimatedValue)}`);
    return chips;
  }, [query]);

  const integrity = useMemo(
    () => evaluateTelemetryIntegrity(activeDetail, activeDataSource === 'edsm' ? 'edsm' : 'local'),
    [activeDetail, activeDataSource]
  );

  const dataShare = useMemo(
    () => (activeDetail && activeDataSource !== 'nasa' ? computeSystemDataShare(activeDetail.bodies, activeDataSource) : null),
    [activeDetail, activeDataSource]
  );

  // ===========================================================================
  // STAGE 1: STANDBY QUERY GATE ("LOGIN-STYLE" CARTOGRAPHIC MAINFRAME CONSOLE)
  // ===========================================================================
  if (stage === 'gate') {
    return (
      <div className="absolute inset-0 z-30 overflow-y-auto t-scroll bg-[#06070a] flex items-start justify-center p-4 md:p-6">
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,46,76,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(255,46,76,0.12) 1px, transparent 1px)',
            backgroundSize: '42px 42px'
          }}
        />

        <div className="relative z-10 w-full max-w-4xl my-auto bg-[#0b0c12]/95 border border-red-500/30 rounded-xl shadow-[0_0_50px_rgba(255,46,76,0.12)] overflow-hidden">
          <div className="px-5 py-4 border-b border-white/10 bg-gradient-to-r from-red-950/40 via-[#0d0f17] to-sky-950/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-600/20 border border-red-500/40 flex items-center justify-center">
                <Database className="w-5 h-5 text-red-400" />
              </div>
              <div>
                <div className="text-[10px] font-mono tracking-[0.22em] text-red-400 uppercase">
                  C.E.P.H.E.U.S. // CARTOGRAPHIC ARCHIVE MAINFRAME
                </div>
                <h1 className="text-base md:text-lg font-mono font-bold text-white tracking-wide">
                  SIMULATION QUERY GATE — ENTER SEARCH PARAMETERS
                </h1>
              </div>
            </div>

            {stats && (
              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                <span className="px-2 py-1 rounded bg-white/5 border border-white/10 text-zinc-200">
                  {stats.totalSystems.toLocaleString()} SYS
                </span>
                <span className="px-2 py-1 rounded bg-white/5 border border-white/10 text-zinc-200">
                  {stats.totalBodies.toLocaleString()} BODIES
                </span>
                <span className="px-2 py-1 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
                  {stats.totalTerraformables.toLocaleString()} TERRA
                </span>
                {edsmBudgetInfo && (
                  <span
                    className={`px-2 py-1 rounded border font-bold tabular-nums ${
                      edsmBudgetInfo.isLimited
                        ? 'bg-red-500/20 border-red-400/60 text-red-300'
                        : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                    }`}
                    title={
                      edsmBudgetInfo.isLimited
                        ? `EDSM Rate Limited (HTTP 429${edsmBudgetInfo.headerSource ? ` · ${edsmBudgetInfo.headerSource}` : ''}) — resumes in ${edsmBudgetInfo.countdown}${edsmBudgetInfo.queued > 0 ? ` · ${edsmBudgetInfo.queued} queued` : ''}${edsmBudgetInfo.lastReason ? ` · Last call: ${edsmBudgetInfo.lastReason}` : ''}`
                        : `EDSM Accepting Requests · Pace: ${edsmBudgetInfo.reqMin}/min (${edsmBudgetInfo.reqHr}/hr)${edsmBudgetInfo.lastReason ? ` · Last call: ${edsmBudgetInfo.lastReason}` : ''}`
                    }
                  >
                    EDSM {edsmBudgetInfo.isLimited ? 'LIMITED' : 'ACCEPTING'}
                    {edsmBudgetInfo.countdown ? ` · ↺${edsmBudgetInfo.countdown}` : ''}
                    {edsmBudgetInfo.queued > 0 ? ` · ${edsmBudgetInfo.queued}Q` : ''}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="p-5 space-y-5">
            {errorMsg && (
              <div className="px-3 py-2 rounded-lg bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono">
                {errorMsg}
              </div>
            )}

            {/* DIRECT SYSTEM SIMULATOR (LOCAL OR EXTERNAL SPANSH / EDSM) */}
            <div className="bg-black/45 border border-teal-500/30 rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-widest text-teal-300">
                  <CloudDownload className="w-3.5 h-3.5" />
                  Direct System Simulation — Local DB · Spansh · EDSM
                </div>
                <span className="text-[9px] font-mono text-zinc-400">
                  Complete Spansh systems cache locally · never pollutes your CMDR log
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={directName}
                    onChange={e => setDirectName(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') void executeDirectLookup(directName, false);
                    }}
                    placeholder="Enter any system name (e.g. Sol, Colonia, Sagittarius A*, Beagle Point)..."
                    className="w-full pl-9 pr-3 py-2 rounded bg-[#07080c] border border-white/15 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-teal-400"
                  />
                </div>
                <button
                  disabled={loading || !directName.trim()}
                  onClick={() => void executeDirectLookup(directName, false)}
                  title="Checks local CMDR archive first, then Spansh (exact ephemeris + local cache), then EDSM fallback"
                  className="px-3.5 py-2 rounded bg-emerald-600/25 hover:bg-emerald-600/35 disabled:opacity-40 border border-emerald-500/40 text-emerald-200 text-xs font-mono font-semibold flex items-center gap-1.5 transition cursor-pointer"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Telescope className="w-3.5 h-3.5" />}
                  AUTO LOOKUP
                </button>
                <button
                  disabled={loading || !directName.trim()}
                  onClick={() => void executeDirectLookup(directName, true)}
                  title="Pull directly from Spansh (full ephemeris + local cache) with EDSM fallback"
                  className="px-3.5 py-2 rounded bg-teal-600/25 hover:bg-teal-600/35 disabled:opacity-40 border border-teal-500/45 text-teal-200 text-xs font-mono font-semibold flex items-center gap-1.5 transition cursor-pointer"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
                  SPANSH / EDSM
                </button>
                <button
                  disabled={loading || !directName.trim()}
                  onClick={() => void executeNasaLookup(directName)}
                  title="Query real confirmed exoplanet systems live from NASA Exoplanet Archive (pscomppars)"
                  className="px-3.5 py-2 rounded bg-indigo-600/25 hover:bg-indigo-600/40 disabled:opacity-40 border border-indigo-400/50 text-indigo-200 text-xs font-mono font-semibold flex items-center gap-1.5 transition cursor-pointer"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe2 className="w-3.5 h-3.5" />}
                  ★ NASA REAL
                </button>
              </div>
              {/* Featured Real NASA Exoplanet Systems One-Click Strip */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                <span className="text-[9.5px] font-mono uppercase tracking-wider text-indigo-300 font-bold mr-1">
                  NASA REAL BENCHMARKS:
                </span>
                {[
                  { name: 'TRAPPIST-1', tag: '7 Earths · HZ' },
                  { name: 'WASP-12', tag: 'Roche Disintegration' },
                  { name: 'KELT-9', tag: '4,000K UHJ' },
                  { name: 'GJ 436', tag: 'Bleeding Neptune' },
                  { name: 'HR 8799', tag: 'Young 30MY · Genesis' },
                  { name: '55 Cnc', tag: 'Lava Super-Earth' },
                  { name: 'HD 189733', tag: 'Eastward Hotspot' },
                  { name: 'Kepler-16', tag: 'Circumbinary' },
                  { name: 'TOI-178', tag: '6-Planet Chain' },
                  { name: 'Proxima Cen', tag: '4.2 Ly Red Dwarf' }
                ].map(item => (
                  <button
                    key={item.name}
                    type="button"
                    disabled={loading}
                    onClick={() => void executeNasaLookup(item.name)}
                    title={`Simulate real NASA system ${item.name} (${item.tag})`}
                    className="px-2 py-0.5 rounded bg-indigo-500/12 hover:bg-indigo-500/28 border border-indigo-400/30 text-[10px] font-mono text-indigo-200 transition cursor-pointer disabled:opacity-40"
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>

            {/* QUICK PRESET QUERIES */}
            <div className="space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-widest text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                One-Click Archive Presets
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                {QUICK_PRESETS.map(p => (
                  <button
                    key={p.label}
                    disabled={loading}
                    onClick={() => runPreset(p.patch)}
                    className="text-left px-3 py-2 rounded-lg bg-white/[0.03] hover:bg-red-600/15 border border-white/10 hover:border-red-500/40 transition group cursor-pointer"
                  >
                    <div className="text-xs font-mono font-semibold text-zinc-100 group-hover:text-white">
                      {p.label}
                    </div>
                    <div className="text-[10px] text-zinc-500 group-hover:text-zinc-300 truncate">
                      {p.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* LOCAL ARCHIVE FILTER MATRIX */}
            <div className="border-t border-white/10 pt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] font-mono uppercase tracking-widest text-red-400 flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5" />
                  Local Database Filter Parameters
                </div>
                <div className="flex items-center gap-2 text-[10px] font-mono">
                  <span className="text-zinc-500">Body Match:</span>
                  <button
                    onClick={() => setQuery(q => ({ ...q, matchAllBodyTypes: false }))}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      !query.matchAllBodyTypes
                        ? 'bg-red-600/80 border-red-400 text-white'
                        : 'bg-white/5 border-white/10 text-zinc-400'
                    }`}
                  >
                    ANY
                  </button>
                  <button
                    onClick={() => setQuery(q => ({ ...q, matchAllBodyTypes: true }))}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      query.matchAllBodyTypes
                        ? 'bg-red-600/80 border-red-400 text-white'
                        : 'bg-white/5 border-white/10 text-zinc-400'
                    }`}
                  >
                    ALL
                  </button>
                </div>
              </div>

              {/* Valuable Body Types */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono text-zinc-400 uppercase">Valuable & Planetary Body Types</div>
                <div className="flex flex-wrap gap-1.5">
                  {BODY_TYPE_OPTIONS.map(opt => {
                    const active = query.bodyTypes.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        onClick={() => toggleBodyType(opt.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono border transition cursor-pointer ${
                          active
                            ? 'bg-red-600/85 border-red-400 text-white shadow-[0_0_12px_rgba(255,46,76,0.3)]'
                            : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Star Class Filters */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono text-zinc-400 uppercase flex items-center gap-1.5">
                  <Star className="w-3 h-3 text-amber-400" />
                  Star Spectral Class & Stellar Exotic Filters
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {STAR_CLASS_OPTIONS.map(opt => {
                    const active = query.starClasses.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        onClick={() => toggleStarClass(opt.id)}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono border transition flex items-center gap-1.5 cursor-pointer ${
                          active
                            ? 'bg-amber-500/85 border-amber-300 text-black font-bold'
                            : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {opt.id.length === 1 && (
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: getStarColor(opt.id) }}
                          />
                        )}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Survey Toggles + Text + Numeric Filters */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-mono text-zinc-400 uppercase mb-1">
                    System / Sector / Notes Fragment
                  </label>
                  <input
                    type="text"
                    value={query.text ?? ''}
                    onChange={e => setQuery(q => ({ ...q, text: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && hasAnyFilter) void executeLocalQuery();
                    }}
                    placeholder="e.g. Blo Aerb, Prae Ain, ELW..."
                    className="w-full px-3 py-1.5 rounded bg-[#07080c] border border-white/15 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-red-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-mono text-zinc-400 uppercase mb-1">
                    Min Estimated Value (cr)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={250000}
                    value={query.minEstimatedValue ?? ''}
                    onChange={e =>
                      setQuery(q => ({
                        ...q,
                        minEstimatedValue: e.target.value ? Number(e.target.value) : null
                      }))
                    }
                    placeholder="e.g. 1000000"
                    className="w-full px-3 py-1.5 rounded bg-[#07080c] border border-white/15 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-red-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-mono text-zinc-400 uppercase mb-1">
                    Sort Results By
                  </label>
                  <select
                    value={query.sortBy ?? 'value'}
                    onChange={e =>
                      setQuery(q => ({
                        ...q,
                        sortBy: e.target.value as ArchiveQueryRequest['sortBy']
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded bg-[#07080c] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-red-400"
                  >
                    <option value="value">Highest Estimated Value</option>
                    <option value="dist_ship">Nearest to Current Ship</option>
                    <option value="dist_sol">Farthest from Sol</option>
                    <option value="bodies">Most Bodies in System</option>
                    <option value="recent">Most Recently Visited</option>
                    <option value="name">System Name (A → Z)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { key: 'firstDiscoveryOnly', label: '1st Discovery Only' },
                  { key: 'needsDssOnly', label: 'Needs DSS Mapping' },
                  { key: 'fullyScannedOnly', label: '100% Scanned' },
                  { key: 'hasPhenomenaOnly', label: 'Notable Phenomena' },
                  { key: 'hasStationsOnly', label: 'Has Stations / Carriers' }
                ].map(t => {
                  const active = Boolean(query[t.key as keyof ArchiveQueryRequest]);
                  return (
                    <button
                      key={t.key}
                      onClick={() => setQuery(q => ({ ...q, [t.key]: !active }))}
                      className={`px-2.5 py-1 rounded text-[11px] font-mono border transition cursor-pointer ${
                        active
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                          : 'bg-white/[0.02] border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Footer Actions */}
            <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setQuery(createEmptyQuery());
                    setErrorMsg(null);
                  }}
                  className="px-3 py-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  CLEAR FILTERS
                </button>
                <button
                  disabled={loading}
                  onClick={() => void executeLocalQuery({ ...createEmptyQuery(), sortBy: query.sortBy })}
                  className="px-3 py-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white text-xs font-mono transition cursor-pointer"
                >
                  BROWSE ALL ARCHIVE SYSTEMS
                </button>
              </div>

              <button
                disabled={loading || !hasAnyFilter}
                onClick={() => void executeLocalQuery()}
                className="px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-mono text-xs font-bold tracking-wider uppercase flex items-center gap-2 shadow-[0_0_24px_rgba(255,46,76,0.35)] transition cursor-pointer"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                EXECUTE ARCHIVE QUERY →
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // STAGE 2: ACTIVE ARCHIVE SIMULATION WORKSPACE
  // ===========================================================================
  const isSpansh = activeDataSource === 'spansh';
  const isEdsm = activeDataSource === 'edsm';
  const isNasa = activeDataSource === 'nasa';
  const isRemote = isSpansh || isEdsm || isNasa;
  const isHybrid = activeDataSource === 'hybrid';
  const isNotFound = failedTx?.kind === 'not_found';
  const isCorrupted = (Boolean(failedTx) && !isNotFound) || integrity?.status === 'corrupted';
  const isPartial = !isCorrupted && !isNotFound && integrity?.status === 'partial';

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-[#06070a] overflow-hidden">
      {/* PROMINENT DATA SOURCE HEADING & TELEMETRY INTEGRITY BAR */}
      <div
        className={`px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
          isCorrupted
            ? 'bg-gradient-to-r from-red-950/80 via-[#12080c] to-[#080a10] border-red-500/60 glitch-card-corrupt'
            : isPartial
              ? 'bg-gradient-to-r from-amber-950/60 via-[#120e08] to-[#080a10] border-amber-500/50 glitch-card'
              : isNasa
                ? 'bg-gradient-to-r from-indigo-950/75 via-[#090b18] to-[#080a10] border-indigo-400/50'
                : isSpansh
                  ? 'bg-gradient-to-r from-teal-950/65 via-[#071116] to-[#080a10] border-teal-500/45'
                  : isEdsm
                    ? 'bg-gradient-to-r from-sky-950/65 via-[#090d16] to-[#080a10] border-sky-500/40'
                    : 'bg-gradient-to-r from-emerald-950/45 via-[#090b10] to-[#080a10] border-emerald-500/30'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div
            className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-bold tracking-wider uppercase flex items-center gap-1.5 ${
              isNasa
                ? 'bg-indigo-500/20 border-indigo-400/65 text-indigo-200 shadow-[0_0_16px_rgba(99,102,241,0.28)]'
                : isSpansh
                  ? 'bg-teal-500/20 border-teal-400/60 text-teal-200 shadow-[0_0_16px_rgba(20,184,166,0.22)]'
                  : isEdsm
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 shadow-[0_0_16px_rgba(56,189,248,0.2)]'
                    : isHybrid
                      ? 'bg-cyan-500/15 border-cyan-400/55 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                      : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.18)]'
            }`}
          >
            {isNasa ? (
              <Globe2 className="w-3.5 h-3.5 text-indigo-300" />
            ) : isRemote ? (
              <CloudDownload className={`w-3.5 h-3.5 ${isSpansh ? 'text-teal-300' : 'text-sky-300'}`} />
            ) : (
              <Database className="w-3.5 h-3.5 text-emerald-300" />
            )}
            {isNasa
              ? 'DATA SOURCE: NASA EXOPLANET ARCHIVE (REAL)'
              : isSpansh
                ? (activeFromCache ? 'DATA SOURCE: SPANSH LOCAL CACHE' : 'DATA SOURCE: SPANSH EXACT EPHEMERIS')
                : isEdsm
                  ? 'DATA SOURCE: EDSM REMOTE RENDER'
                  : isHybrid
                    ? 'DATA SOURCE: LOCAL + REMOTE SMART MERGE'
                    : 'DATA SOURCE: LOCAL DATABASE ARCHIVE'}
          </div>

          {dataShare && dataShare.totalReal > 0 && (
            <div
              className="flex items-center gap-2 px-2 py-1 rounded border bg-black/50 border-white/15 font-mono text-[10px]"
              title={`Data Share — Local CMDR: ${dataShare.localCount}b (${dataShare.localPct}%) · Spansh: ${dataShare.spanshCount}b (${dataShare.spanshPct}%) · EDDN Live: ${dataShare.eddnCount}b (${dataShare.eddnPct}%) · EDSM: ${dataShare.edsmCount}b (${dataShare.edsmPct}%)${dataShare.synthBaryCount > 0 ? ` · ${dataShare.synthBaryCount} synth barycenter(s)` : ''}`}
            >
              <div className="w-16 h-1.5 rounded-full overflow-hidden bg-zinc-800 flex shrink-0">
                {dataShare.localPct > 0 && (
                  <div className="h-full bg-emerald-400" style={{ width: `${dataShare.localPct}%` }} />
                )}
                {dataShare.spanshPct > 0 && (
                  <div className="h-full bg-teal-400" style={{ width: `${dataShare.spanshPct}%` }} />
                )}
                {dataShare.eddnPct > 0 && (
                  <div className="h-full bg-cyan-400" style={{ width: `${dataShare.eddnPct}%` }} />
                )}
                {dataShare.edsmPct > 0 && (
                  <div className="h-full bg-sky-400" style={{ width: `${dataShare.edsmPct}%` }} />
                )}
              </div>
              <span className="flex items-center gap-1.5 tabular-nums font-bold">
                {dataShare.localPct > 0 && <span className="text-emerald-300">LOCAL {dataShare.localPct}%</span>}
                {dataShare.spanshPct > 0 && <span className="text-teal-300">SPANSH {dataShare.spanshPct}%</span>}
                {dataShare.eddnPct > 0 && <span className="text-cyan-300">EDDN {dataShare.eddnPct}%</span>}
                {dataShare.edsmPct > 0 && <span className="text-sky-300">EDSM {dataShare.edsmPct}%</span>}
                {dataShare.localPct === 0 && dataShare.eddnPct === 0 && (dataShare.edsmPct === 100 || dataShare.spanshPct === 100) && (
                  <span className="text-zinc-400 font-normal">· 0% LOCAL</span>
                )}
              </span>
            </div>
          )}

          {isNotFound && (
            <span className="px-2 py-0.5 rounded bg-zinc-700/60 border border-zinc-500/60 text-zinc-200 font-mono text-[10px] font-bold tracking-wider uppercase flex items-center gap-1">
              <Search className="w-3 h-3 text-zinc-300" />
              NO RESULTS FOUND
            </span>
          )}

          {isCorrupted && (
            <span className="px-2 py-0.5 rounded bg-red-600/30 border border-red-400/70 text-red-200 font-mono text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 glitch-text">
              <AlertTriangle className="w-3 h-3 text-red-300" />
              CORRUPTED / SIGNAL LOST
            </span>
          )}

          {isPartial && integrity && (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-amber-200 font-mono text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 glitch-text">
              <AlertTriangle className="w-3 h-3 text-amber-300" />
              INCOMPLETE DATASET ({integrity.recoveredBodies}/{integrity.expectedBodies}b)
            </span>
          )}

          <span className="text-[11px] font-mono text-zinc-300 truncate">
            {isCorrupted
              ? (failedTx?.reason ?? integrity?.headline ?? 'Telemetry packet decode failed')
              : isNasa
                ? (activeDetail?.system.notes || 'Confirmed Real Exoplanet System · NASA Exoplanet Archive (pscomppars)')
                : isSpansh
                  ? `External Unvisited System · ${phaseEstimated ? 'Orbital Phase Simulated' : 'Exact Live Ephemeris'}${activeFromCache ? ' · Cached in Local DB' : ''}`
                  : isEdsm
                    ? `External Unvisited System${phaseEstimated ? ' · Orbital Phase Simulated' : ''} · Read-Only Preview`
                    : queryResponse
                      ? `${queryResponse.totalMatchingSystems.toLocaleString()} Matching Systems · ${queryResponse.totalMatchingBodies.toLocaleString()} Matching Bodies`
                      : 'Verified CMDR Journal Archive · Full Ephemeris'}
          </span>

          {!isEdsm && !isCorrupted && activeFilterSummary.length > 0 && (
            <div className="hidden xl:flex items-center gap-1">
              {activeFilterSummary.slice(0, 4).map(chip => (
                <span
                  key={chip}
                  className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-zinc-300"
                >
                  {chip}
                </span>
              ))}
              {activeFilterSummary.length > 4 && (
                <span className="text-[10px] font-mono text-zinc-500">+{activeFilterSummary.length - 4}</span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAutoEdsmFallback(v => !v)}
            title="Automatically query Spansh / EDSM when a local archive system has incomplete or 0 bodies"
            className={`px-2 py-1 rounded border text-[10px] font-mono font-bold transition cursor-pointer ${
              autoEdsmFallback
                ? 'bg-teal-500/20 border-teal-400/50 text-teal-200'
                : 'bg-white/5 border-white/15 text-zinc-400 hover:text-white'
            }`}
          >
            AUTO-SYNC: {autoEdsmFallback ? 'ON' : 'OFF'}
          </button>

          <div className="hidden sm:flex items-center gap-1 bg-black/50 border border-white/15 rounded px-2 py-1">
            <input
              type="text"
              value={directName}
              onChange={e => setDirectName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') void executeDirectLookup(directName, false);
              }}
              placeholder="Search Local / Spansh..."
              className="w-40 bg-transparent text-[11px] font-mono text-white placeholder-zinc-500 focus:outline-none"
            />
            <button
              disabled={loading || !directName.trim()}
              onClick={() => void executeDirectLookup(directName, false)}
              title="Search Local Database first, then fall back to Spansh / EDSM"
              className="text-sky-300 hover:text-sky-200 disabled:opacity-40 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudDownload className="w-3.5 h-3.5" />}
            </button>
          </div>

          <button
            onClick={() => setStage('gate')}
            className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/15 text-zinc-200 hover:text-white text-[11px] font-mono flex items-center gap-1.5 transition cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-red-400" />
            MODIFY QUERY
          </button>

          <button
            onClick={() => {
              setQuery(createEmptyQuery());
              setQueryResponse(null);
              setFailedTx(null);
              setEdsmRecoveryNote(null);
              setErrorMsg(null);
              setStage('gate');
            }}
            className="px-2.5 py-1 rounded bg-white/5 hover:bg-red-600/20 border border-white/15 hover:border-red-500/40 text-zinc-300 hover:text-white text-[11px] font-mono flex items-center gap-1 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            NEW
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-1.5 bg-red-950/70 border-b border-red-500/40 text-red-200 text-xs font-mono shrink-0">
          {errorMsg}
        </div>
      )}

      {/* MAIN SPLIT WORKSPACE */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: MATCHING SYSTEMS + CROPPED GALACTIC LOCATION INSET */}
        <div className="w-[330px] lg:w-[360px] shrink-0 border-r border-white/10 bg-[#08090d] flex flex-col min-h-0">
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {queryResponse ? (
              <>
                <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between text-[10px] font-mono text-zinc-400 bg-black/40 shrink-0">
                  <span>LOCAL QUERY MATCHES ({queryResponse.results.length})</span>
                  <span className="text-emerald-400">SQLITE</span>
                </div>
                <div className="flex-1 overflow-y-auto p-2 space-y-1.5 t-scroll">
                  {queryResponse.results.length === 0 ? (
                    <div className="p-4 text-center space-y-2">
                      <div className="text-xs font-mono text-zinc-400">
                        No local archive systems matched those parameters.
                      </div>
                      <button
                        onClick={() => setStage('gate')}
                        className="px-3 py-1.5 rounded bg-red-600/20 border border-red-500/40 text-red-200 text-[11px] font-mono cursor-pointer"
                      >
                        ADJUST PARAMETERS
                      </button>
                    </div>
                  ) : (
                    queryResponse.results.map(hit => {
                      const isSelected = activeDetail?.system.systemAddress === hit.system.systemAddress && !isEdsm;
                      const hitCorrupt = hit.system.scannedBodyCount === 0;
                      const hitIncomplete = !hitCorrupt && hit.system.bodyCount > 0 && hit.system.scannedBodyCount < hit.system.bodyCount;
                      return (
                        <button
                          key={hit.system.systemAddress}
                          onClick={() => void loadLocalSystemForSimulation(hit)}
                          className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer ${
                            isSelected
                              ? 'bg-red-600/15 border-red-500/60 shadow-[0_0_16px_rgba(255,46,76,0.12)]'
                              : hitCorrupt
                                ? 'bg-red-950/20 border-red-500/35 hover:border-red-400/60 glitch-card-corrupt'
                                : hitIncomplete
                                  ? 'bg-amber-950/15 border-amber-500/30 hover:border-amber-400/55 glitch-card'
                                  : 'bg-white/[0.025] border-white/10 hover:border-white/25 hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: getStarColor(hit.system.primaryStarClass) }}
                              />
                              <span className={`text-xs font-mono font-semibold text-white truncate ${hitCorrupt ? 'glitch-text' : ''}`}>
                                {hit.system.displayName}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-emerald-300 shrink-0">
                              {formatCredits(hit.system.totalEstimatedValue)}
                            </span>
                          </div>

                          <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-zinc-400">
                            <span>
                              {hit.system.scannedBodyCount}/{Math.max(hit.system.bodyCount, hit.system.scannedBodyCount)}b
                              {hit.starClassesInSystem.length > 0 ? ` · ★ ${hit.starClassesInSystem.slice(0, 3).join('/')}` : ''}
                            </span>
                            <span>
                              {hit.distanceFromShip !== null
                                ? `${Math.round(hit.distanceFromShip).toLocaleString()} Ly`
                                : `${Math.round(hit.system.distanceFromSol).toLocaleString()} Ly Sol`}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {hitCorrupt && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600/25 border border-red-500/50 text-[9px] font-mono text-red-200 font-bold">
                                ✕ CORRUPTED · 0b
                              </span>
                            )}
                            {hitIncomplete && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-[9px] font-mono text-amber-200 font-bold">
                                ⚠ INCOMPLETE
                              </span>
                            )}
                            {hit.matchReasons.slice(0, 3).map(r => (
                              <span
                                key={r}
                                className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[9px] font-mono text-sky-200"
                              >
                                {r}
                              </span>
                            ))}
                            {hit.matchingBodies.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] font-mono text-zinc-300">
                                {hit.matchingBodies.length} body hit{hit.matchingBodies.length > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="p-3 space-y-3 overflow-y-auto t-scroll">
                <div className="text-[10px] font-mono uppercase tracking-widest text-sky-300 flex items-center gap-1.5">
                  {isNasa ? (
                    <Globe2 className="w-3.5 h-3.5 text-indigo-300" />
                  ) : isRemote ? (
                    <CloudDownload className={`w-3.5 h-3.5 ${isSpansh ? 'text-teal-300' : ''}`} />
                  ) : (
                    <Database className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  {isNasa
                    ? 'NASA Exoplanet Dossier'
                    : isSpansh
                      ? (activeFromCache ? 'Spansh Local Cache' : 'Spansh Exact Ephemeris')
                      : isEdsm
                        ? 'EDSM Remote Simulation'
                        : 'Local Archive Dossier'}
                </div>

                {activeDetail ? (
                  <div className="space-y-2 text-xs font-mono">
                    <div
                      className={`p-2.5 rounded-lg border space-y-1 ${
                        isCorrupted
                          ? 'bg-red-950/35 border-red-500/50 glitch-card-corrupt'
                          : isPartial
                            ? 'bg-amber-950/25 border-amber-500/45 glitch-card'
                            : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <div className={`text-sm font-bold text-white ${isCorrupted || isPartial ? 'glitch-text' : ''}`}>
                        {activeDetail.system.displayName}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {integrity ? `${integrity.recoveredBodies}/${integrity.expectedBodies}` : `${activeDetail.bodies.length}/${Math.max(activeDetail.system.bodyCount, activeDetail.bodies.length)}`} Bodies · {activeDetail.stations?.length ?? 0} Stations/Carriers
                      </div>
                      {isCorrupted && (
                        <div className="text-[10px] text-red-300 font-bold">✕ CORRUPTED / EMPTY DATASET</div>
                      )}
                      {isPartial && integrity && (
                        <div className="text-[10px] text-amber-300 font-bold">
                          ⚠ INCOMPLETE DATASET ({integrity.missingBodies} MISSING)
                        </div>
                      )}
                      {activeDetail.system.allegiance && (
                        <div className="text-[10px] text-zinc-300">
                          {activeDetail.system.allegiance} · {activeDetail.system.economy || 'Uninhabited'}
                        </div>
                      )}
                      {activeDetail.system.population > 0 && (
                        <div className="text-[10px] text-amber-300">
                          Pop: {activeDetail.system.population.toLocaleString()}
                        </div>
                      )}
                    </div>

                    {dataShare && dataShare.totalReal > 0 && (
                      <div className="p-2.5 rounded-lg border border-white/10 bg-white/[0.025] space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span className="font-bold tracking-wider uppercase text-zinc-200">DATA SHARE</span>
                          <span>{dataShare.totalReal} BODIES</span>
                        </div>
                        <div className="w-full h-2 rounded-full overflow-hidden bg-zinc-800 flex">
                          {dataShare.localPct > 0 && (
                            <div className="h-full bg-emerald-400" style={{ width: `${dataShare.localPct}%` }} />
                          )}
                          {dataShare.spanshPct > 0 && (
                            <div className="h-full bg-teal-400" style={{ width: `${dataShare.spanshPct}%` }} />
                          )}
                          {dataShare.eddnPct > 0 && (
                            <div className="h-full bg-cyan-400" style={{ width: `${dataShare.eddnPct}%` }} />
                          )}
                          {dataShare.edsmPct > 0 && (
                            <div className="h-full bg-sky-400" style={{ width: `${dataShare.edsmPct}%` }} />
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] tabular-nums">
                          <span className="text-emerald-300 font-bold">
                            LOCAL {dataShare.localPct}% ({dataShare.localCount})
                          </span>
                          {dataShare.spanshCount > 0 && (
                            <span className="text-teal-300 font-bold">
                              SPANSH {dataShare.spanshPct}% ({dataShare.spanshCount})
                            </span>
                          )}
                          {dataShare.eddnCount > 0 && (
                            <span className="text-cyan-300 font-bold">
                              EDDN {dataShare.eddnPct}% ({dataShare.eddnCount})
                            </span>
                          )}
                          {dataShare.edsmCount > 0 && (
                            <span className="text-sky-300 font-bold">
                              EDSM {dataShare.edsmPct}% ({dataShare.edsmCount})
                            </span>
                          )}
                          {dataShare.synthBaryCount > 0 && (
                            <span className="text-violet-300">
                              +{dataShare.synthBaryCount} synth bary
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {edsmRecoveryNote && (
                      <div className="p-2 rounded-lg bg-sky-950/45 border border-sky-400/40 text-[10px] text-sky-200 leading-relaxed">
                        {edsmRecoveryNote}
                      </div>
                    )}

                    <div
                      className={`p-2.5 rounded-lg border text-[10px] leading-relaxed ${
                        isNasa
                          ? 'bg-indigo-950/35 border-indigo-400/35 text-indigo-200'
                          : isSpansh
                            ? 'bg-teal-950/35 border-teal-500/35 text-teal-200'
                            : isEdsm
                              ? 'bg-sky-950/35 border-sky-500/30 text-sky-200'
                              : 'bg-emerald-950/25 border-emerald-500/30 text-emerald-200'
                      }`}
                    >
                      {isNasa
                        ? 'Loaded live from the NASA Exoplanet Archive (pscomppars). SYSTEM tab remains locked to your ship’s current live surroundings.'
                        : isSpansh
                          ? 'Rendered from Spansh full-ephemeris EDDN data (exact Mean Anomaly, Ascending Node, real barycenters, and hotspots). Complete systems cache locally without polluting your CMDR log.'
                          : isEdsm
                            ? 'Rendered live from public EDSM API telemetry. Orbital ellipses, sizes, tilts, procedural textures, and Goldilocks zones are accurate; instantaneous orbital phase angle is simulated.'
                            : 'Loaded from your local CMDR journal archive. SYSTEM tab remains locked to your ship’s current live surroundings.'}
                    </div>

                    {!isRemote && activeDetail.system.systemAddress === currentSystem?.systemAddress && (
                      <button
                        onClick={() => onOpenInSystemView(activeDetail.system.systemAddress)}
                        className="w-full py-1.5 rounded bg-red-600/25 hover:bg-red-600/35 border border-red-500/40 text-red-100 text-[11px] font-mono transition cursor-pointer"
                      >
                        OPEN LIVE SYSTEM TAB →
                      </button>
                    )}
                  </div>
                ) : failedTx ? (
                  <div
                    className={`p-3 rounded-lg border space-y-1.5 text-xs font-mono ${
                      isNotFound
                        ? 'bg-white/[0.03] border-white/15'
                        : 'bg-red-950/40 border-red-500/45 glitch-card-corrupt'
                    }`}
                  >
                    <div className={isNotFound ? 'text-zinc-300 font-bold' : 'text-red-300 font-bold glitch-text'}>
                      {isNotFound ? '○ NO RESULTS FOUND' : '✕ SIGNAL INTERRUPTED'}
                    </div>
                    <div className="text-white font-semibold">{failedTx.systemName}</div>
                    <div className="text-[10px] text-zinc-400 leading-relaxed">{failedTx.reason}</div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Bottom Half: Cropped Galactic Location Inset */}
          {activeDetail && (
            <div className="p-2 border-t border-white/10 bg-[#06070a] shrink-0">
              <GalacticInsetMap
                target={{
                  displayName: activeDetail.system.displayName,
                  x: activeDetail.system.x,
                  y: activeDetail.system.y,
                  z: activeDetail.system.z,
                  distanceFromSol: activeDetail.system.distanceFromSol,
                  primaryStarClass: activeDetail.system.primaryStarClass
                }}
                dataSource={isEdsm ? 'edsm' : 'local'}
                distanceFromShip={activeDistanceFromShip}
                systems={systems}
                jumpHistory={jumpHistory}
                currentSystem={currentSystem}
                onOpenInGalaxy={
                  !isEdsm
                    ? () => onLocateInGalaxy(activeDetail.system.systemAddress)
                    : undefined
                }
              />
            </div>
          )}
        </div>

        {/* RIGHT STAGE: ON-DEMAND 3D SYSTEM ORRERY OR CORRUPTED SIGNAL FAILURE SCREEN */}
        <div className="flex-1 min-w-0 relative bg-[#050609]">
          {loadingSystem && (
            <div className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2 font-mono text-xs text-zinc-200">
              <Loader2 className="w-7 h-7 animate-spin text-red-400" />
              <span>{loadingMessage}</span>
            </div>
          )}

          {failedTx && isNotFound ? (
            <div className="h-full w-full flex items-center justify-center p-6 bg-[#050609]">
              <div className="max-w-lg w-full bg-[#0a0b10]/95 border border-white/15 rounded-xl p-6 space-y-4 font-mono shadow-[0_0_40px_rgba(0,0,0,0.6)]">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-lg bg-white/5 border border-white/15 flex items-center justify-center shrink-0">
                    <Search className="w-5 h-5 text-zinc-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] tracking-[0.2em] uppercase text-zinc-400 font-bold">
                      LOCAL ARCHIVE &amp; EDSM REGISTRY // 0 MATCHES
                    </div>
                    <h2 className="text-base md:text-lg font-bold text-white mt-0.5">
                      NO RESULTS FOUND
                    </h2>
                    <div className="text-xs text-sky-300 font-semibold mt-0.5 truncate">
                      QUERY: &ldquo;{failedTx.systemName}&rdquo;
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-black/50 border border-white/10 space-y-1.5 text-[11px] text-zinc-300 leading-relaxed">
                  <div>
                    No system matching <span className="text-white font-semibold">{failedTx.systemName}</span> exists in your local database or in the public EDSM registry.
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    EDSM only indexes systems previously visited and uploaded by commanders — uncharted systems or misspelled names will return no record.
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={() => {
                      const next = { ...createEmptyQuery(), text: failedTx.systemName };
                      setQuery(next);
                      void executeLocalQuery(next);
                    }}
                    className="flex-1 px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold transition cursor-pointer"
                  >
                    FUZZY SEARCH LOCAL ARCHIVE
                  </button>
                  <button
                    onClick={() => setStage('gate')}
                    className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-zinc-200 text-xs font-semibold transition cursor-pointer"
                  >
                    RETURN TO QUERY GATE
                  </button>
                </div>
              </div>
            </div>
          ) : failedTx ? (
            <CorruptedSimulationScreen
              systemName={failedTx.systemName}
              source={failedTx.source}
              headline={
                failedTx.kind === 'rate_limited'
                  ? 'EDSM SUBSPACE RELAY THROTTLED'
                  : failedTx.kind === 'disabled'
                    ? 'EDSM PUBLIC LOOKUPS DISABLED'
                    : failedTx.source === 'edsm'
                      ? 'SUBSPACE COMMUNICATIONS INTERRUPTED'
                      : 'LOCAL ARCHIVE RECORD UNREADABLE'
              }
              detail={failedTx.reason}
              edsmRecoveryNote={edsmRecoveryNote}
              canAttemptEdsm={failedTx.kind !== 'disabled'}
              retrying={loadingSystem}
              onAttemptEdsm={() => void executeDirectLookup(failedTx.systemName, true)}
              onReturnToGate={() => setStage('gate')}
            />
          ) : activeDetail && integrity?.status === 'corrupted' ? (
            <CorruptedSimulationScreen
              systemName={activeDetail.system.displayName}
              source={isEdsm ? 'edsm' : 'local'}
              headline={integrity.headline}
              detail={integrity.detail}
              edsmRecoveryNote={edsmRecoveryNote}
              canAttemptEdsm={true}
              retrying={loadingSystem}
              onAttemptEdsm={() => void executeDirectLookup(activeDetail.system.name, true, true)}
              onReturnToGate={() => setStage('gate')}
            />
          ) : activeDetail ? (
            <div className="relative h-full w-full overflow-hidden">
              {/* Partial / Degraded Telemetry Visual Interference + Floating Recovery Banner (above SystemMapView z-30!) */}
              {isPartial && integrity && (
                <>
                  <div className="pointer-events-none absolute inset-0 z-[35] overflow-hidden">
                    <div className="scanlines absolute inset-0 opacity-70" />
                    <div className="partial-tear-bar" />
                    <div className="corrupted-scanbar opacity-45" />
                    <div
                      className="absolute inset-0 border-2 border-amber-500/25"
                      style={{ boxShadow: 'inset 0 0 38px rgba(245, 158, 11, 0.12)' }}
                    />
                  </div>
                  <div className="absolute top-14 left-[39%] -translate-x-1/2 z-40 max-w-md w-[80%] px-3 py-2 rounded-lg bg-[#160e07]/92 border border-amber-400/70 shadow-[0_0_28px_rgba(245,158,11,0.32)] glitch-card backdrop-blur-md font-mono">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-amber-200 tracking-wide glitch-text">
                            {integrity.headline}
                          </div>
                          <div className="text-[10px] text-zinc-200 truncate">{integrity.detail}</div>
                        </div>
                      </div>

                      {!isEdsm && (
                        <button
                          disabled={loadingSystem}
                          onClick={() => void executeDirectLookup(activeDetail.system.name, true, true)}
                          className="px-2.5 py-1 rounded bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/60 text-sky-100 text-[10px] font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
                        >
                          <RefreshCw className={`w-3 h-3 ${loadingSystem ? 'animate-spin' : ''}`} />
                          ATTEMPT SPANSH / EDSM RECOVERY
                        </button>
                      )}
                    </div>
                    {dataShare && dataShare.totalReal > 0 && (
                      <div className="p-2.5 rounded-lg border border-white/10 bg-white/[0.025] space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span className="font-bold tracking-wider uppercase text-zinc-200">DATA SHARE</span>
                          <span>{dataShare.totalReal} BODIES</span>
                        </div>
                        <div className="w-full h-2 rounded-full overflow-hidden bg-zinc-800 flex">
                          {dataShare.localPct > 0 && (
                            <div className="h-full bg-emerald-400" style={{ width: `${dataShare.localPct}%` }} />
                          )}
                          {dataShare.spanshPct > 0 && (
                            <div className="h-full bg-teal-400" style={{ width: `${dataShare.spanshPct}%` }} />
                          )}
                          {dataShare.eddnPct > 0 && (
                            <div className="h-full bg-cyan-400" style={{ width: `${dataShare.eddnPct}%` }} />
                          )}
                          {dataShare.edsmPct > 0 && (
                            <div className="h-full bg-sky-400" style={{ width: `${dataShare.edsmPct}%` }} />
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] tabular-nums">
                          <span className="text-emerald-300 font-bold">
                            LOCAL {dataShare.localPct}% ({dataShare.localCount})
                          </span>
                          {dataShare.spanshCount > 0 && (
                            <span className="text-teal-300 font-bold">
                              SPANSH {dataShare.spanshPct}% ({dataShare.spanshCount})
                            </span>
                          )}
                          {dataShare.eddnCount > 0 && (
                            <span className="text-cyan-300 font-bold">
                              EDDN {dataShare.eddnPct}% ({dataShare.eddnCount})
                            </span>
                          )}
                          {dataShare.edsmCount > 0 && (
                            <span className="text-sky-300 font-bold">
                              EDSM {dataShare.edsmPct}% ({dataShare.edsmCount})
                            </span>
                          )}
                          {dataShare.synthBaryCount > 0 && (
                            <span className="text-violet-300">
                              +{dataShare.synthBaryCount} synth bary
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {edsmRecoveryNote && (
                      <div className="mt-1.5 pt-1.5 border-t border-amber-500/30 text-[10px] text-red-300 font-semibold glitch-text">
                        {edsmRecoveryNote}
                      </div>
                    )}
                  </div>
                </>
              )}

              <SystemMapView
                detail={activeDetail}
                dataSource={activeDataSource === 'nasa' ? 'local' : activeDataSource}
                subView={subView}
                selectedBodyId={selectedBodyId}
                liveStatus={null}
                loadout={null}
                shipName={shipName}
                commanderName={commanderName}
                spotCheckZoom={!streamMode}
                streamMode={streamMode}
                theme={theme}
                edsmChecking={false}
                orreryControlTrigger={orreryControlTrigger}
                focusBodyTrigger={archiveFocusBodyTrigger}
                exportPlateTrigger={exportPlateTrigger}
                takeoverActive={takeoverActive}
                onSetSubView={setSubView}
                onSelectBody={setSelectedBodyId}
                onBackToGalaxy={() => {
                  if (!isEdsm) onLocateInGalaxy(activeDetail.system.systemAddress);
                  else setStage('gate');
                }}
                onCheckEdsm={() => {
                  void executeDirectLookup(activeDetail.system.name, true, true);
                }}
              />
            </div>
          ) : (
            <div className="h-full w-full flex flex-col items-center justify-center gap-3 text-center p-6 font-mono">
              <Globe2 className="w-10 h-10 text-zinc-600" />
              <div className="text-sm text-zinc-300">No System Selected for Simulation</div>
              <div className="text-xs text-zinc-500 max-w-md">
                Pick a matching system from the left results column, modify your query parameters, or pull any known system directly from EDSM.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
