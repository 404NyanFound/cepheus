import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Compass,
  Orbit,
  Radio,
  RefreshCw,
  Sparkles,
  Telescope
} from 'lucide-react';
import {
  formatCredits,
  getPlanetColor,
  getStarColor,
  type AutoSnapPolicy,
  type BodyRecord,
  type LiveShipStatus,
  type ShipLoadoutSnapshot,
  type StarSystemDetail,
  type StationRecord
} from '../types';
import { SystemOrrery3D, type ManualExportPlateTrigger } from './SystemOrrery3D';
import { SystemScaleLineup } from './SystemScaleLineup';
import { GenesisForecastPanel } from './GenesisForecastPanel';
import { SystemSurveySidebarPanel } from './SystemSurveySidebarPanel';
import { SystemAstroSidebarPanel } from './SystemAstroSidebarPanel';
import { computeGenesisForecast } from '../utils/genesisForecastEngine';
import {
  projectSystemToFutureEpoch,
  type FutureBodyMeta
} from '../utils/genesisFutureEpoch';
import {
  detectAstrophysicalInteractions,
  type AstrophysicalInteraction
} from '../utils/astrophysicsInteractions';
import { planOptimalDssRoute } from '../utils/dssRoutePlanner';
import { classifyNotableBody } from '../utils/nasaPlateRenderer';
import type { EclipsePrediction } from '../utils/cobraAstrodynamics';
import { computeSystemDataShare, getBodyProvenance } from '../utils/dataProvenance';
import { computeStellarForgeThermalBudget, decodeSystemAddressId64 } from '../utils/cobraAstrodynamics';
import {
  computeBodyThermodynamics,
  computeEscapeVelocityKms,
  computeHydrostaticOblateness,
  formatPressureSi,
  parseGasMap,
  resolveAtmosphereOpticalModel,
  resolveGiantPhysicsProfile,
  resolveTerrestrialPhysicsProfile
} from '../utils/astrophysicsPresets';
import { getMineralVisualSpec } from '../utils/mineralColors';

interface SystemMapViewProps {
  detail: StarSystemDetail;
  dataSource?: 'local' | 'spansh' | 'edsm' | 'hybrid';
  subView: 'schematic' | 'orrery';
  selectedBodyId: number | null;
  liveStatus?: LiveShipStatus | null;
  loadout?: ShipLoadoutSnapshot | null;
  shipName?: string | null;
  commanderName?: string | null;
  allowAutoSnapshots?: boolean;
  autoSnapPolicy?: AutoSnapPolicy;
  scanCompleteForSnaps?: boolean;
  autoSnapshotTrigger?: { systemAddress?: number; bodyId: number | null; reasonHint?: string; recordBadge?: { key: string; title: string; value: string }; returnToGalaxyAfter?: boolean; seq: number } | null;
  exportPlateTrigger?: ManualExportPlateTrigger | null;
  onPlateBusyChange?: (busy: boolean) => void;
  onAutoPlateComplete?: (returnToGalaxy: boolean) => void;
  defaultShowDssRoute?: boolean;
  defaultShowAstrophysicalInteractions?: boolean;
  onToggleAstrophysicalInteractions?: (enabled: boolean) => void;
  maxNonScoHaulLs?: number;
  minDssCreditsPerMinute?: number;
  simulatedTransitDistLs?: number | null;
  galaxyReturnSeconds?: number | null;
  onCancelGalaxyReturn?: () => void;
  spotCheckZoom?: boolean;
  streamMode?: boolean;
  theme: 'crimson' | 'amber' | 'cyan';
  edsmChecking: boolean;
  orreryControlTrigger?: { command: string; seq: number } | null;
  focusBodyTrigger?: { bodyId: number; seq: number } | null;
  directorSidebarReq?: { tab: 'dossier' | 'survey' | 'astro' | 'genesis'; ruleName: string; seq: number } | null;
  takeoverActive?: boolean;
  schematicModeReq?: { mode: 'hierarchy' | 'scale_1to1'; seq: number } | null;
  onSetSubView: (view: 'schematic' | 'orrery') => void;
  onSelectBody: (bodyId: number) => void;
  onBackToGalaxy: () => void;
  onCheckEdsm: () => void;
}

interface HierarchyNode {
  body: BodyRecord;
  children: HierarchyNode[];
}

function buildHierarchy(bodies: BodyRecord[]): HierarchyNode[] {
  const map = new Map<number, HierarchyNode>();
  for (const b of bodies) {
    map.set(b.bodyId, { body: b, children: [] });
  }
  const roots: HierarchyNode[] = [];
  for (const node of map.values()) {
    const pid = node.body.parentBodyId;
    if (pid !== null && pid !== undefined && pid !== node.body.bodyId && map.has(pid)) {
      map.get(pid)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortTree = (arr: HierarchyNode[]) => {
    arr.sort((a, b) => a.body.bodyId - b.body.bodyId);
    arr.forEach(n => sortTree(n.children));
  };
  sortTree(roots);
  return roots;
}

const BELT_ROCKS_BACK: { a: number; dr: number; s: number; c: string }[] = [
  { a: 192, dr: -1.5, s: 1.5, c: '#a8a29e' },
  { a: 210, dr: 1.8, s: 1.1, c: '#d6d3d1' },
  { a: 228, dr: -0.6, s: 1.7, c: '#78716c' },
  { a: 248, dr: 1.4, s: 1.2, c: '#a8a29e' },
  { a: 270, dr: -1.0, s: 1.4, c: '#d6d3d1' },
  { a: 292, dr: 1.6, s: 1.1, c: '#78716c' },
  { a: 312, dr: -1.2, s: 1.6, c: '#a8a29e' },
  { a: 332, dr: 1.0, s: 1.2, c: '#d6d3d1' },
  { a: 349, dr: -0.8, s: 1.5, c: '#a8a29e' }
];

const BELT_ROCKS_FRONT: { a: number; dr: number; s: number; c: string }[] = [
  { a: 8, dr: 1.2, s: 1.6, c: '#d6d3d1' },
  { a: 26, dr: -1.6, s: 1.2, c: '#a8a29e' },
  { a: 45, dr: 1.5, s: 1.8, c: '#e7e5e4' },
  { a: 64, dr: -1.1, s: 1.3, c: '#78716c' },
  { a: 83, dr: 1.8, s: 1.5, c: '#d6d3d1' },
  { a: 100, dr: -1.4, s: 1.9, c: '#a8a29e' },
  { a: 118, dr: 1.1, s: 1.2, c: '#e7e5e4' },
  { a: 136, dr: -0.9, s: 1.6, c: '#78716c' },
  { a: 154, dr: 1.6, s: 1.3, c: '#d6d3d1' },
  { a: 171, dr: -1.2, s: 1.5, c: '#a8a29e' }
];

function getRingTint(ringClass?: string): string {
  const c = (ringClass ?? '').toLowerCase();
  if (c.includes('icy')) return '#bae6fd';
  if (c.includes('metalic') || c.includes('metallic')) return '#fde68a';
  if (c.includes('metalrich')) return '#e7e5e4';
  return '#d6d3d1';
}

const BodyAvatar: React.FC<{ body: BodyRecord; size: 'sm' | 'lg' }> = ({ body: b, size }) => {
  const isStar = b.category === 'Star';
  const isBary = b.category === 'Barycenter';

  if (isBary) {
    return (
      <div
        className={`${size === 'lg' ? 'w-12 h-12 text-lg border-2' : 'w-7 h-7 text-xs border'} rounded-full border-dashed flex items-center justify-center mono shrink-0`}
        style={{ borderColor: 'var(--t-accent)', color: 'var(--t-accent)' }}
      >
        ⊕
      </div>
    );
  }

  const col = isStar ? getStarColor(b.subType) : getPlanetColor(b.subType);
  const isBh = isStar && (b.subType === 'H' || b.subType === 'SupermassiveBlackHole');
  const hasBelt = b.rings.some(r => /\bbelt\b/i.test(r.name));
  const trueRings = b.rings.filter(r => !/\bbelt\b/i.test(r.name));
  const hasRing = trueRings.length > 0;
  const ringCol = getRingTint(trueRings[0]?.ringClass);
  const gradId = `bav-${size}-${b.bodyId}-${b.id}`;
  const glowId = `bgl-${size}-${b.bodyId}-${b.id}`;

  const w = size === 'lg' ? 62 : 36;
  const h = size === 'lg' ? 50 : 28;
  const rSphere = 19;

  const renderBeltHalf = (rocks: typeof BELT_ROCKS_BACK, isFront: boolean) => {
    const rx = 33.5;
    const ry = 10.5;
    const arcPath = isFront
      ? `M ${-rx} 0 A ${rx} ${ry} 0 0 0 ${rx} 0`
      : `M ${-rx} 0 A ${rx} ${ry} 0 0 1 ${rx} 0`;
    return (
      <g transform="rotate(-14)">
        <path
          d={arcPath}
          fill="none"
          stroke="#d6d3d1"
          strokeWidth={isFront ? 1.1 : 0.9}
          strokeDasharray="2.2 3.2"
          opacity={isFront ? 0.34 : 0.2}
        />
        {rocks.map((rk, i) => {
          const rad = (rk.a * Math.PI) / 180;
          const x = (rx + rk.dr) * Math.cos(rad);
          const y = (ry + rk.dr * 0.35) * Math.sin(rad);
          const rxRock = rk.s * 1.18;
          const ryRock = rk.s * 0.82;
          return (
            <ellipse
              key={i}
              cx={x}
              cy={y}
              rx={rxRock}
              ry={ryRock}
              fill={rk.c}
              opacity={isFront ? 0.92 : 0.62}
              transform={`rotate(${(rk.a * 1.7) % 180} ${x} ${y})`}
            />
          );
        })}
      </g>
    );
  };

  const renderRingHalf = (isFront: boolean) => {
    const sweep = isFront ? 0 : 1;
    return (
      <g transform="rotate(-16)">
        <path
          d={`M -33 0 A 33 9.2 0 0 ${sweep} 33 0`}
          fill="none"
          stroke={ringCol}
          strokeWidth="3.6"
          strokeLinecap="round"
          opacity={isFront ? 0.72 : 0.4}
        />
        <path
          d={`M -27.5 0 A 27.5 7.4 0 0 ${sweep} 27.5 0`}
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity={isFront ? 0.52 : 0.25}
        />
      </g>
    );
  };

  return (
    <svg
      width={w}
      height={h}
      viewBox="-40 -32 80 64"
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        {isStar ? (
          <>
            <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
              <stop offset="52%" stopColor={isBh ? '#ff2e4c' : col} stopOpacity={isBh ? '0.65' : '0.45'} />
              <stop offset="100%" stopColor={isBh ? '#ff2e4c' : col} stopOpacity="0" />
            </radialGradient>
            <radialGradient id={gradId} cx="35%" cy="35%" r="65%">
              <stop offset="0%" stopColor={isBh ? '#18181b' : '#ffffff'} />
              <stop offset="62%" stopColor={isBh ? '#050507' : col} />
              <stop offset="100%" stopColor={isBh ? '#000000' : col} stopOpacity="0.92" />
            </radialGradient>
          </>
        ) : (
          <radialGradient id={gradId} cx="32%" cy="30%" r="68%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.42" />
            <stop offset="32%" stopColor={col} />
            <stop offset="100%" stopColor="#050507" />
          </radialGradient>
        )}
      </defs>

      {/* Back half of Asteroid Belt / Planetary Ring (behind body) */}
      {hasBelt && renderBeltHalf(BELT_ROCKS_BACK, false)}
      {hasRing && renderRingHalf(false)}

      {/* Star halo / Sphere body */}
      {isStar && <circle cx="0" cy="0" r={rSphere + 10} fill={`url(#${glowId})`} />}
      <circle
        cx="0"
        cy="0"
        r={rSphere}
        fill={`url(#${gradId})`}
        stroke={isBh ? '#ff2e4c' : 'none'}
        strokeWidth={isBh ? 1.4 : 0}
      />

      {/* Front half of Asteroid Belt / Planetary Ring (in front of body) */}
      {hasBelt && renderBeltHalf(BELT_ROCKS_FRONT, true)}
      {hasRing && renderRingHalf(true)}
    </svg>
  );
};

export const SystemMapView: React.FC<SystemMapViewProps> = ({
  detail,
  dataSource = 'local',
  subView,
  selectedBodyId,
  liveStatus = null,
  loadout = null,
  shipName = null,
  commanderName = null,
  allowAutoSnapshots = false,
  autoSnapPolicy,
  scanCompleteForSnaps = true,
  autoSnapshotTrigger = null,
  exportPlateTrigger = null,
  onPlateBusyChange,
  onAutoPlateComplete,
  defaultShowDssRoute = true,
  defaultShowAstrophysicalInteractions = true,
  onToggleAstrophysicalInteractions,
  maxNonScoHaulLs = 50000,
  minDssCreditsPerMinute = 400000,
  simulatedTransitDistLs = null,
  galaxyReturnSeconds = null,
  onCancelGalaxyReturn,
  spotCheckZoom = false,
  streamMode = false,
  theme,
  edsmChecking,
  orreryControlTrigger,
  focusBodyTrigger = null,
  directorSidebarReq = null,
  takeoverActive = false,
  schematicModeReq = null,
  onSetSubView,
  onSelectBody,
  onBackToGalaxy,
  onCheckEdsm
}) => {
  const [showBelts, setShowBelts] = useState(false);
  const [schematicMode, setSchematicMode] = useState<'hierarchy' | 'scale_1to1'>('hierarchy');
  const [showSmartBuiltPanel, setShowSmartBuiltPanel] = useState(false);
  const [rightSidebarTab, setRightSidebarTab] = useState<'dossier' | 'survey' | 'astro' | 'genesis'>(
    () => directorSidebarReq?.tab ?? 'dossier'
  );
  const [showGenesisForecast, setShowGenesisForecast] = useState(false);
  const [futureEpochMY, setFutureEpochMY] = useState<number>(0);
  const [showAstroLocal, setShowAstroLocal] = useState(defaultShowAstrophysicalInteractions);
  useEffect(() => {
    setShowAstroLocal(defaultShowAstrophysicalInteractions);
  }, [defaultShowAstrophysicalInteractions]);

  const [genesisFocusTrigger, setGenesisFocusTrigger] = useState<{
    bodyId: number;
    oneToOne: boolean;
    seq: number;
  } | null>(null);
  const genesisFocusSeqRef = useRef(0);

  const [phenomenonActionTrigger, setPhenomenonActionTrigger] = useState<{
    kind: 'zoom' | 'plate';
    phenomenon: AstrophysicalInteraction;
    seq: number;
  } | null>(null);
  const phenActionSeqRef = useRef(0);

  const [eclipsePreviewTrigger, setEclipsePreviewTrigger] = useState<{
    eclipse: EclipsePrediction;
    seq: number;
  } | null>(null);
  const eclipsePreviewSeqRef = useRef(0);

  const [genesisPlateTriggerSeq, setGenesisPlateTriggerSeq] = useState(0);

  // Sync Twitch / remote OrreryControl commands for !genesis [on|off|now|10m..5g]
  const lastGenesisCtrlSeqRef = useRef(0);
  useEffect(() => {
    if (!orreryControlTrigger || orreryControlTrigger.seq === lastGenesisCtrlSeqRef.current) return;
    const cmd = orreryControlTrigger.command;
    if (!cmd.startsWith('genesis')) return;
    lastGenesisCtrlSeqRef.current = orreryControlTrigger.seq;
    if (cmd === 'genesis') {
      setShowGenesisForecast((prev) => {
        const next = !prev;
        if (!next) setFutureEpochMY(0);
        if (!streamMode) setRightSidebarTab(next ? 'genesis' : 'dossier');
        return next;
      });
    } else if (cmd === 'genesis:on') {
      setShowGenesisForecast(true);
      if (!streamMode) setRightSidebarTab('genesis');
    } else if (cmd === 'genesis:off') {
      setShowGenesisForecast(false);
      setFutureEpochMY(0);
      if (!streamMode) setRightSidebarTab('dossier');
    } else if (cmd.startsWith('genesis:epoch:')) {
      const val = Number(cmd.slice('genesis:epoch:'.length));
      if (Number.isFinite(val)) {
        const clamped = Math.max(0, Math.min(10000, val));
        setShowGenesisForecast(true);
        setFutureEpochMY(clamped);
        if (!streamMode) setRightSidebarTab('genesis');
      }
    }
  }, [orreryControlTrigger?.seq, orreryControlTrigger?.command, streamMode]);

  // Reset Future Epoch cleanly when a Twitch takeover expires
  const prevTakeoverForGenesisRef = useRef(takeoverActive);
  useEffect(() => {
    if (prevTakeoverForGenesisRef.current && !takeoverActive) {
      setFutureEpochMY(0);
    }
    prevTakeoverForGenesisRef.current = takeoverActive;
  }, [takeoverActive]);

  const astroInteractions = useMemo(
    () => detectAstrophysicalInteractions(detail.bodies),
    [detail.bodies]
  );

  const dssRoutePlanForBadge = useMemo(
    () =>
      planOptimalDssRoute(detail.bodies, null, loadout, {
        maxNonScoHaulLs,
        minCreditsPerMinute: minDssCreditsPerMinute
      }),
    [detail.bodies, loadout, maxNonScoHaulLs, minDssCreditsPerMinute]
  );

  const unmappedDssBadgeCount = dssRoutePlanForBadge.recommended.length;

  const pendingRingSurveyCount = useMemo(() => {
    const recIds = new Set(dssRoutePlanForBadge.recommended.map((s) => s.body.bodyId));
    return detail.bodies.filter((b) => {
      if (b.category !== 'Planet') return false;
      const isDssWorld =
        recIds.has(b.bodyId) ||
        (b.isMappedByCmdr &&
          (b.isHighValue ||
            (!!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable')));
      if (!isDssWorld) return false;
      const tr = (b.rings ?? []).filter((r) => !/\bbelt\b/i.test(r.name));
      return tr.length > 0 && !tr.every((r) => !!r.isMapped);
    }).length;
  }, [detail.bodies, dssRoutePlanForBadge]);

  const genesisForecast = useMemo(
    () =>
      computeGenesisForecast({
        systemName: detail.system.displayName || detail.system.name || 'UNKNOWN',
        bodies: detail.bodies,
        bodyCount: detail.system.bodyCount,
        scannedBodyCount: detail.system.scannedBodyCount,
        isHonked: detail.system.isHonked || detail.system.bodyCount > 0 || detail.system.allBodiesFound,
        allBodiesFound: detail.system.allBodiesFound,
        dataSource
      }),
    [
      detail.system.displayName,
      detail.system.name,
      detail.bodies,
      detail.system.bodyCount,
      detail.system.scannedBodyCount,
      detail.system.isHonked,
      detail.system.allBodiesFound,
      dataSource
    ]
  );

  // Director Automation Rules sidebar sync + system change reset
  const [surveyAutoDirected, setSurveyAutoDirected] = useState(false);
  const lastDirectorSidebarSeqRef = useRef<number>(directorSidebarReq?.seq ?? 0);
  const prevSystemAddrForDockRef = useRef<number>(detail.system.systemAddress);

  useEffect(() => {
    if (prevSystemAddrForDockRef.current !== detail.system.systemAddress) {
      prevSystemAddrForDockRef.current = detail.system.systemAddress;
      setSurveyAutoDirected(false);
      setFutureEpochMY(0);
    }
  }, [detail.system.systemAddress]);

  useEffect(() => {
    if (!directorSidebarReq || directorSidebarReq.seq === lastDirectorSidebarSeqRef.current) return;
    lastDirectorSidebarSeqRef.current = directorSidebarReq.seq;
    setRightSidebarTab(directorSidebarReq.tab);
    setSurveyAutoDirected(directorSidebarReq.tab === 'survey');
    if (directorSidebarReq.tab === 'genesis') {
      setShowGenesisForecast(true);
    }
  }, [directorSidebarReq?.seq, directorSidebarReq?.tab]);

  const surveyPriorityCount = unmappedDssBadgeCount + pendingRingSurveyCount;

  const futureProjection = useMemo(
    () => projectSystemToFutureEpoch(detail.bodies, genesisForecast, showGenesisForecast ? futureEpochMY : 0),
    [detail.bodies, genesisForecast, showGenesisForecast, futureEpochMY]
  );

  const handleToggleGenesisFromOrrery = (enabled: boolean) => {
    setShowGenesisForecast(enabled);
    setSurveyAutoDirected(false);
    if (!enabled) setFutureEpochMY(0);
    setRightSidebarTab(enabled ? 'genesis' : 'dossier');
  };

  useEffect(() => {
    if (!schematicModeReq) return;
    setSchematicMode(schematicModeReq.mode);
  }, [schematicModeReq?.seq]);

  const dataShare = useMemo(
    () => computeSystemDataShare(detail.bodies, dataSource),
    [detail.bodies, dataSource]
  );

  const visibleBodies = useMemo(
    () => (showBelts ? detail.bodies : detail.bodies.filter(b => b.category !== 'Belt')),
    [detail.bodies, showBelts]
  );

  const tree = useMemo(() => buildHierarchy(visibleBodies), [visibleBodies]);

  const activeBodiesForOrrery = futureProjection.isFuture ? futureProjection.projectedBodies : detail.bodies;

  const lastResolvedBodyRef = useRef<{ systemAddress: number; body: BodyRecord } | null>(null);
  const selectedBody = useMemo(() => {
    const exact = activeBodiesForOrrery.find(b => b.bodyId === selectedBodyId);
    if (exact) {
      lastResolvedBodyRef.current = { systemAddress: detail.system.systemAddress, body: exact };
      return exact;
    }
    // While a newly scanned bodyId is in flight (before the 90ms detail refresh returns),
    // keep the last resolved body in THIS system instead of flashing back to Star A!
    if (
      selectedBodyId !== null &&
      lastResolvedBodyRef.current &&
      lastResolvedBodyRef.current.systemAddress === detail.system.systemAddress
    ) {
      const stillInSystem = activeBodiesForOrrery.find(b => b.bodyId === lastResolvedBodyRef.current!.body.bodyId);
      if (stillInSystem) return stillInSystem;
    }
    return visibleBodies.find(b => b.category !== 'Barycenter') ?? visibleBodies[0] ?? null;
  }, [activeBodiesForOrrery, detail.system.systemAddress, visibleBodies, selectedBodyId]);

  const sys = detail.system;
  const guiFocus = liveStatus?.guiFocus ?? 0;
  const pct = sys.bodyCount > 0 ? Math.min(100, Math.round((sys.scannedBodyCount / sys.bodyCount) * 100)) : (sys.allBodiesFound ? 100 : 0);
  const terraCount = useMemo(
    () => detail.bodies.filter(b => b.category === 'Planet' && !!b.terraformState).length,
    [detail.bodies]
  );
  const dssTargetCount = useMemo(
    () => detail.bodies.filter(b => b.category === 'Planet' && (!!b.terraformState || b.isHighValue)).length,
    [detail.bodies]
  );

  const renderNode = (node: HierarchyNode, depth = 0): React.ReactNode => {
    const b = node.body;
    const isSel = selectedBody?.bodyId === b.bodyId;
    const isStar = b.category === 'Star';
    const isBary = b.category === 'Barycenter';
    const needsDss = !isStar && !isBary && !b.isMappedByCmdr && b.isHighValue;

    return (
      <div key={b.bodyId} className="space-y-1.5" style={{ marginLeft: depth > 0 ? 22 : 0 }}>
        <div
          onClick={() => onSelectBody(b.bodyId)}
          className="group flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border cursor-pointer transition hover:bg-white/[0.06]"
          style={{
            borderColor: isSel ? 'var(--t-accent)' : b.terraformState ? 'rgba(56,189,248,0.45)' : 'var(--t-border-subtle)',
            background: isSel ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <BodyAvatar body={b} size="sm" />

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold mono text-white truncate">
                  {isBary ? `BARYCENTER #${b.bodyId}` : (b.displaySuffix ? `BODY ${b.displaySuffix}` : b.displayName)}
                </span>
                <span className="text-xs mono text-zinc-400 truncate">
                  {isBary
                    ? (b.orbitalPeriod ? `Period ${(b.orbitalPeriod / 86400).toFixed(1)} d` : 'Orbital Barycenter')
                    : `${b.subType ?? b.category}${b.starSubclass !== null && b.starSubclass !== undefined ? ` ${b.starSubclass}` : ''}${b.luminosity ? ` ${b.luminosity}` : ''}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                {b.terraformState && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/40">
                    TERRAFORMABLE
                  </span>
                )}
                {b.isMappedByCmdr && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono font-bold bg-emerald-500/20 text-emerald-300">
                    DSS ✓{b.dssEfficiencyAchieved ? ' +25%' : ''}
                  </span>
                )}
                {needsDss && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono font-bold" style={{ background: 'var(--t-accent-soft)', color: 'var(--t-accent)' }}>
                    NEEDS DSS → {formatCredits(b.estimatedPotentialDssValue)}
                  </span>
                )}
                {b.firstDiscoveredByCmdr && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono font-bold bg-white text-black">
                    1ST DISC
                  </span>
                )}
                {(() => {
                  const prov = getBodyProvenance(b, dataSource);
                  if (prov === 'spansh') {
                    return (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] mono font-bold bg-teal-500/20 text-teal-200 border border-teal-400/45"
                        title="Synced from Spansh full ephemeris (exact MeanAnomaly & orbits) — FSS scan in-game to claim in CMDR log"
                      >
                        SPANSH
                      </span>
                    );
                  }
                  if (prov === 'edsm') {
                    return (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] mono font-bold bg-amber-500/20 text-amber-200 border border-amber-400/45"
                        title="Smart-built from EDSM (orbital phase approximate) — FSS scan recommended"
                      >
                        EDSM~ · FSS
                      </span>
                    );
                  }
                  if (prov === 'eddn') {
                    return (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] mono font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-400/45"
                        title="Passively filled via EDDN live stream — FSS scan to confirm personally"
                      >
                        EDDN · FSS
                      </span>
                    );
                  }
                  if (prov === 'synthesized') {
                    return (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] mono font-bold bg-violet-500/20 text-violet-200 border border-violet-400/45"
                        title="Synthesized Keplerian barycenter estimate — FSS scan pair to lock exact elements"
                      >
                        SYNTH BARY
                      </span>
                    );
                  }
                  return null;
                })()}
                {b.landable && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono bg-white/10 text-zinc-200">
                    LANDABLE
                  </span>
                )}
                {b.signals.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[11px] mono bg-purple-500/20 text-purple-300">
                    {b.signals.reduce((acc, s) => acc + s.count, 0)} SIGNALS
                  </span>
                )}
                {(detail.stations ?? [])
                  .filter(st => st.bodyId === b.bodyId)
                  .map(st => (
                    <span
                      key={`${st.name}-${st.id}`}
                      className={`px-1.5 py-0.5 rounded text-[11px] mono font-bold border ${
                        st.category === 'Carrier'
                          ? 'bg-cyan-500/15 text-cyan-200 border-cyan-400/45'
                          : st.category === 'Planetary'
                            ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/45'
                            : 'bg-amber-500/15 text-amber-200 border-amber-400/45'
                      }`}
                    >
                      {st.category === 'Carrier' ? '❖ ' : st.category === 'Planetary' ? '▲ ' : '◈ '}
                      {st.name}
                    </span>
                  ))}
              </div>
            </div>
          </div>

          <div className="text-right mono text-xs shrink-0">
            {b.distanceFromArrivalLS !== null && b.distanceFromArrivalLS !== undefined && (
              <div className="text-zinc-400">{Math.round(b.distanceFromArrivalLS).toLocaleString()} ls</div>
            )}
            {b.estimatedCurrentValue > 0 && (
              <div className="font-bold text-white">{formatCredits(b.estimatedCurrentValue)}</div>
            )}
          </div>
        </div>

        {node.children.length > 0 && (
          <div className="border-l pl-2 space-y-1.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
            {node.children.map(ch => renderNode(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-black/96">
      {/* System Sub-Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b" style={{ borderColor: 'var(--t-border)', background: '#050507' }}>
        <div className="flex items-center gap-3">
          {!streamMode && (
            <button
              onClick={onBackToGalaxy}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs mono font-bold cursor-pointer hover:bg-white/10 text-white"
              style={{ borderColor: 'var(--t-border-white)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" /> GALAXY MAP
            </button>
          )}
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-sm mono text-white">{sys.displayName}</span>
              <span className={`px-2 py-0.5 rounded text-xs mono font-bold ${sys.allBodiesFound ? 'bg-emerald-400 text-black' : 'bg-white text-black'}`}>
                {sys.allBodiesFound ? 'SCAN 100%' : `SCAN ${pct}%`}
              </span>
              {guiFocus === 9 && (
                <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-400/50 animate-pulse">
                  ◉ FSS ACTIVE
                </span>
              )}
              {guiFocus === 10 && (
                <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50 animate-pulse">
                  ◉ DSS PROBE
                </span>
              )}
              <span className={`px-2 py-0.5 rounded text-xs mono font-bold ${sys.visited ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-white'}`}>
                {sys.visited ? `VISITED (${sys.visitCount}×)` : 'UNVISITED'}
              </span>
              {sys.edsmCoordsLocked === true && (
                <span
                  className="px-2 py-0.5 rounded text-xs mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/45"
                  title={
                    sys.edsmTrilaterationAnchors
                      ? `Coordinates confirmed locked Green on EDSM (${sys.edsmTrilaterationAnchors} verified anchors)`
                      : 'Coordinates confirmed locked Green on EDSM'
                  }
                >
                  ● EDSM LOCKED{sys.edsmTrilaterationAnchors ? ` · ${sys.edsmTrilaterationAnchors}A` : ''}
                </span>
              )}
              {sys.edsmCoordsLocked === false && sys.edsmLocallyTrilaterated && (
                <span
                  className="px-2 py-0.5 rounded text-xs mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50"
                  title={
                    sys.edsmTrilaterationAnchors
                      ? `Zero-drift local lock confirmed via ${sys.edsmTrilaterationAnchors} verified anchors — EDSM stays Orange until a 2nd independent CMDR visits`
                      : 'Locally locked & submitted to EDSM — EDSM stays Orange until a 2nd independent CMDR visits'
                  }
                >
                  ◆ LOCAL LOCK{sys.edsmTrilaterationAnchors ? ` · ${sys.edsmTrilaterationAnchors} ANCHORS` : ' · 2ND CMDR'}
                </span>
              )}
              {sys.edsmCoordsLocked === false && !sys.edsmLocallyTrilaterated && (
                <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50" title="System coordinates are unlocked (Orange) on EDSM">
                  {sys.edsmNeedsMoreAnchors ? '⚠ NEEDS MORE ANCHORS' : '◐ EDSM UNLOCKED'}
                </span>
              )}
              {!streamMode && sys.edsmKnown === true && (
                <a
                  href={
                    sys.edsmId
                      ? `https://www.edsm.net/en/system/id/${sys.edsmId}/name/${encodeURIComponent(sys.name)}`
                      : `https://www.edsm.net/en/system/name/${encodeURIComponent(sys.name)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-0.5 rounded text-xs mono font-bold bg-sky-500/15 text-sky-300 border border-sky-400/45 hover:bg-sky-500/25 transition"
                  title="Open this system on EDSM.net"
                >
                  EDSM ↗
                </a>
              )}
              {sys.spanshStatus === 'complete' && (
                !streamMode ? (
                  <a
                    href={`https://spansh.co.uk/system/${sys.systemAddress}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2 py-0.5 rounded text-xs mono font-bold bg-teal-500/20 text-teal-200 border border-teal-400/55 hover:bg-teal-500/30 transition"
                    title={`100% cataloged on Spansh (${sys.spanshScannedBodies ?? sys.scannedBodyCount}/${sys.spanshBodyCount ?? sys.bodyCount} bodies) — click to open on Spansh.co.uk`}
                  >
                    ● SPANSH DISCOVERED ↗
                  </a>
                ) : (
                  <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-teal-500/20 text-teal-200 border border-teal-400/55">
                    ● SPANSH DISCOVERED
                  </span>
                )
              )}
              {sys.spanshStatus === 'partial' && (
                !streamMode ? (
                  <a
                    href={`https://spansh.co.uk/system/${sys.systemAddress}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2 py-0.5 rounded text-xs mono font-bold bg-amber-500/20 text-amber-200 border border-amber-400/55 hover:bg-amber-500/30 transition"
                    title={`Partially cataloged on Spansh (${sys.spanshScannedBodies ?? '?'}/${sys.spanshBodyCount ?? '?'} bodies) — finish FSS to complete for EDDN/Spansh`}
                  >
                    ◐ SPANSH PARTIAL{sys.spanshBodyCount ? ` (${sys.spanshScannedBodies ?? 0}/${sys.spanshBodyCount})` : ''} ↗
                  </a>
                ) : (
                  <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-amber-500/20 text-amber-200 border border-amber-400/55">
                    ◐ SPANSH PARTIAL{sys.spanshBodyCount ? ` (${sys.spanshScannedBodies ?? 0}/${sys.spanshBodyCount})` : ''}
                  </span>
                )
              )}
              {sys.spanshStatus === 'uncharted' && (
                <span
                  className="px-2 py-0.5 rounded text-xs mono font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/55"
                  title="Not on record in Spansh / EDDN — high chance of an unexplored virgin system!"
                >
                  ✦ SPANSH UNCHARTED
                </span>
              )}
              {(() => {
                const boxel = decodeSystemAddressId64(sys.systemAddress);
                if (!boxel) return null;
                return (
                  <span
                    className="px-2 py-0.5 rounded text-xs mono font-bold bg-white/[0.04] text-zinc-300 border border-white/15"
                    title={`64-Bit Id64 Boxel Decoder · Mass Code '${boxel.massCode}' (${boxel.boxelSizeLy} ly cube) · Seq #${boxel.sequenceIndex} · Boxel Center (${Math.round(boxel.boxelCenter.x)}, ${Math.round(boxel.boxelCenter.y)}, ${Math.round(boxel.boxelCenter.z)}) · ${boxel.massClassHint}`}
                  >
                    BOXEL <span className="text-sky-300 uppercase">{boxel.massCode}</span> · {boxel.boxelSizeLy} ly
                  </span>
                );
              })()}
              {sys.hasNotablePhenomena && (
                <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-purple-500/20 text-purple-300 border border-purple-400/40">
                  ✦ NOTABLE STELLAR PHENOMENA
                </span>
              )}
              {(detail.stations?.length ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded text-xs mono font-bold bg-amber-500/15 text-amber-200 border border-amber-400/45">
                  ◈ {detail.stations!.length} PORT{detail.stations!.length === 1 ? '' : 'S'}
                  {detail.stations!.some(s => s.hasCartographics) ? ' · CARTO' : ''}
                </span>
              )}
              {dataShare.isSmartBuilt && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowSmartBuiltPanel(v => !v)}
                    className="px-2 py-0.5 rounded text-xs mono font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/60 flex items-center gap-1 cursor-pointer transition"
                    title="Smart-built system: click to inspect bodies with estimated/unverified data recommended for an FSS scan"
                  >
                    <AlertTriangle className="w-3 h-3 text-amber-300" />
                    SMART-BUILT · {dataShare.estimatedBodies.length} EST.
                  </button>
                  {showSmartBuiltPanel && (
                    <div
                      className="absolute left-0 top-full mt-1.5 z-50 w-80 rounded-lg border bg-[#0b0d14]/96 p-3 shadow-2xl backdrop-blur-md space-y-2 mono text-[11px]"
                      style={{ borderColor: 'rgba(245, 158, 11, 0.55)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-amber-300 tracking-wider">
                          SMART-BUILT TELEMETRY AUDIT
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowSmartBuiltPanel(false)}
                          className="text-zinc-400 hover:text-white cursor-pointer px-1"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="text-[10px] text-zinc-300 leading-relaxed">
                        {dataShare.localCount > 0
                          ? `Local ${dataShare.localPct}% (${dataShare.localCount}b) · EDDN ${dataShare.eddnPct}% (${dataShare.eddnCount}b) · EDSM ${dataShare.edsmPct}% (${dataShare.edsmCount}b). `
                          : `Built from remote/stream telemetry (${dataShare.edsmCount} EDSM, ${dataShare.eddnCount} EDDN). `}
                        Run an in-game <strong className="text-white">FSS scan</strong> on the bodies below to verify exact live orbital phase &amp; ephemeris:
                      </div>
                      <div className="max-h-48 overflow-y-auto t-scroll space-y-1 pr-0.5">
                        {dataShare.estimatedBodies.map(eb => {
                          const prov = getBodyProvenance(eb, dataSource);
                          return (
                            <button
                              key={eb.bodyId}
                              type="button"
                              onClick={() => {
                                onSelectBody(eb.bodyId);
                                setShowSmartBuiltPanel(false);
                              }}
                              className="w-full text-left px-2 py-1 rounded border border-white/10 hover:border-amber-400/60 bg-white/[0.03] hover:bg-white/[0.07] flex items-center justify-between gap-2 transition cursor-pointer"
                            >
                              <span className="truncate text-white font-semibold">
                                {eb.displaySuffix || eb.displayName}
                              </span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                  prov === 'edsm'
                                    ? 'bg-amber-500/20 text-amber-200'
                                    : prov === 'eddn'
                                      ? 'bg-cyan-500/20 text-cyan-200'
                                      : 'bg-violet-500/20 text-violet-200'
                                }`}
                              >
                                {prov === 'edsm' ? 'EDSM APPROX' : prov === 'eddn' ? 'EDDN FILL' : 'SYNTH BARY'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="text-xs mono text-zinc-400">
              {sys.scannedBodyCount}/{sys.bodyCount || sys.scannedBodyCount} Bodies · {terraCount} Terraformable{terraCount === 1 ? '' : 's'}
              {dssTargetCount !== terraCount ? ` · ${dssTargetCount} DSS Target${dssTargetCount === 1 ? '' : 's'}` : ''}
              {' · '}Est. {formatCredits(sys.totalEstimatedValue)} (Max {formatCredits(sys.maxPotentialValue)})
            </div>
          </div>
        </div>

        {!streamMode && (
          <div className="flex items-center gap-2">
            <button
              onClick={onCheckEdsm}
              disabled={edsmChecking}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs mono cursor-pointer hover:bg-white/10 text-white disabled:opacity-50"
              style={{ borderColor: 'var(--t-border-subtle)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${edsmChecking ? 'animate-spin' : ''}`} />
              SYNC BODIES
            </button>

            <div className="flex items-center gap-1 p-0.5 rounded border text-xs mono" style={{ borderColor: 'var(--t-border-white)' }}>
              <button
                onClick={() => onSetSubView('schematic')}
                className="flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer font-bold transition"
                style={{
                  background: subView === 'schematic' ? 'var(--t-accent)' : 'transparent',
                  color: subView === 'schematic' ? '#fff' : 'var(--t-muted)'
                }}
              >
                <Compass className="w-3.5 h-3.5" /> SCHEMATIC
              </button>
              <button
                onClick={() => onSetSubView('orrery')}
                className="flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer font-bold transition"
                style={{
                  background: subView === 'orrery' ? 'var(--t-accent)' : 'transparent',
                  color: subView === 'orrery' ? '#fff' : 'var(--t-muted)'
                }}
              >
                <Orbit className="w-3.5 h-3.5" /> 3D ORRERY
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main System Content + Full Scientific Telemetry Inspector */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 relative overflow-auto t-scroll">
          {subView === 'orrery' ? (
            <SystemOrrery3D
              systemAddress={sys.systemAddress}
              systemName={sys.name}
              systemDisplayName={sys.displayName}
              distanceFromSol={sys.distanceFromSol}
              systemCoords={{ x: sys.x, y: sys.y, z: sys.z }}
              commanderName={commanderName}
              dataSource={dataSource}
              bodies={activeBodiesForOrrery}
              stations={detail.stations ?? []}
              selectedBodyId={selectedBodyId !== null ? selectedBodyId : (selectedBody?.bodyId ?? null)}
              scanPct={pct}
              scannedBodyCount={sys.scannedBodyCount}
              bodyCount={sys.bodyCount}
              isHonked={sys.isHonked || sys.bodyCount > 0 || sys.allBodiesFound}
              scanCompleteForSnaps={scanCompleteForSnaps}
              allBodiesFound={sys.allBodiesFound}
              fssActive={guiFocus === 9}
              saaActive={guiFocus === 10}
              liveStatus={liveStatus}
              loadout={loadout}
              shipName={shipName}
              defaultShowDssRoute={defaultShowDssRoute}
              defaultShowAstrophysicalInteractions={showAstroLocal}
              onToggleAstrophysicalInteractions={(enabled) => {
                setShowAstroLocal(enabled);
                onToggleAstrophysicalInteractions?.(enabled);
              }}
              showGenesisForecast={showGenesisForecast}
              onToggleGenesisForecast={handleToggleGenesisFromOrrery}
              genesisFocusTrigger={genesisFocusTrigger}
              phenomenonActionTrigger={phenomenonActionTrigger}
              eclipsePreviewTrigger={eclipsePreviewTrigger}
              dockHudToSidebar={!streamMode}
              futureEpochMY={futureProjection.isFuture ? futureProjection.epochDeltaMY : 0}
              onResetFutureEpoch={() => setFutureEpochMY(0)}
              baselineGenesisForecast={genesisForecast}
              futureProjection={futureProjection}
              captureGenesisPlateSeq={genesisPlateTriggerSeq}
              maxNonScoHaulLs={maxNonScoHaulLs}
              minDssCreditsPerMinute={minDssCreditsPerMinute}
              simulatedTransitDistLs={simulatedTransitDistLs}
              galaxyReturnSeconds={galaxyReturnSeconds}
              onCancelGalaxyReturn={onCancelGalaxyReturn}
              spotCheckZoom={spotCheckZoom}
              streamMode={streamMode}
              theme={theme}
              controlTrigger={orreryControlTrigger}
              focusBodyTrigger={focusBodyTrigger}
              takeoverActive={takeoverActive}
              allowAutoSnapshots={allowAutoSnapshots && !futureProjection.isFuture}
              autoSnapPolicy={autoSnapPolicy}
              autoSnapshotTrigger={autoSnapshotTrigger}
              exportPlateTrigger={exportPlateTrigger}
              onPlateBusyChange={onPlateBusyChange}
              onAutoPlateComplete={onAutoPlateComplete}
              onSelectBody={onSelectBody}
            />
          ) : (
            <div className="p-4 space-y-4">
              {/* Space Stations, Fleet Carriers & Planetary Ports */}
              {(detail.stations?.length ?? 0) > 0 && (
                <div className="hud-panel rounded p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs mono font-bold tracking-widest text-white mb-2.5">
                    <span>◈ STATIONS, FLEET CARRIERS &amp; PLANETARY PORTS ({detail.stations!.length})</span>
                    {detail.stations!.some(s => s.hasCartographics) && (
                      <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-400/45">
                        UNIVERSAL CARTOGRAPHICS AVAILABLE
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {detail.stations!.map(st => (
                      <button
                        key={`${st.name}-${st.id}`}
                        type="button"
                        onClick={() => { if (st.bodyId !== null && st.bodyId !== undefined) onSelectBody(st.bodyId); }}
                        className="text-left p-2.5 rounded border bg-white/[0.03] hover:bg-white/[0.07] transition cursor-pointer mono text-xs space-y-1"
                        style={{
                          borderColor: st.category === 'Carrier'
                            ? 'rgba(34,211,238,0.45)'
                            : st.category === 'Planetary'
                              ? 'rgba(52,211,153,0.45)'
                              : 'rgba(251,191,36,0.45)'
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white truncate">
                            <span className={st.category === 'Carrier' ? 'text-cyan-300' : st.category === 'Planetary' ? 'text-emerald-300' : 'text-amber-300'}>
                              {st.category === 'Carrier' ? '❖ ' : st.category === 'Planetary' ? '▲ ' : '◈ '}
                            </span>
                            {st.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-200 shrink-0">
                            {st.isSimulated ? 'SIM · ' : ''}{st.stationType}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2">
                          {st.bodyName && <span>{st.category === 'Planetary' ? 'Surface:' : 'Orbiting:'} <strong className="text-zinc-200">{st.bodyName}</strong></span>}
                          {st.distanceFromArrivalLS !== null && st.distanceFromArrivalLS !== undefined && (
                            <span>{Math.round(st.distanceFromArrivalLS).toLocaleString()} ls</span>
                          )}
                          {st.latitude !== null && st.longitude !== null && (
                            <span>{st.latitude.toFixed(2)}° / {st.longitude.toFixed(2)}°</span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {st.hasCartographics && <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300">CARTOGRAPHICS</span>}
                          {st.hasVistaGenomics && <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-200">VISTA</span>}
                          {st.hasRepair && <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/10 text-zinc-200">REPAIR</span>}
                          {st.hasRefuel && <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/10 text-zinc-200">REFUEL</span>}
                          {st.economy && <span className="px-1.5 py-0.5 rounded text-[10px] text-zinc-400">{st.economy}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* System Signals / Notable Stellar Phenomena Card */}
              {detail.signals.length > 0 && (
                <div className="hud-panel rounded p-3.5">
                  <div className="flex items-center gap-2 text-xs mono font-bold tracking-widest text-white mb-2">
                    <Radio className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
                    SYSTEM SIGNALS &amp; POINTS OF INTEREST ({detail.signals.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.signals.map((sig, i) => (
                      <span
                        key={`${sig.signalName}-${i}`}
                        className={`px-2 py-1 rounded text-xs mono border ${
                          sig.isNotablePhenomenon
                            ? 'bg-purple-500/20 border-purple-400/60 text-purple-200 font-bold'
                            : 'bg-white/[0.04] border-white/15 text-zinc-300'
                        }`}
                      >
                        {sig.isNotablePhenomenon ? '✦ ' : ''}{sig.localizedName}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Schematic Mode Switcher: Orbital Hierarchy Tree vs True 1:1 Scale Lineup */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center rounded border border-white/15 overflow-hidden text-[11px] mono">
                  <button
                    type="button"
                    onClick={() => setSchematicMode('hierarchy')}
                    className="px-3 py-1 font-bold tracking-wider cursor-pointer"
                    style={{
                      background: schematicMode === 'hierarchy' ? 'var(--t-accent)' : 'rgba(255,255,255,0.04)',
                      color: schematicMode === 'hierarchy' ? '#fff' : '#a1a1aa'
                    }}
                  >
                    ORBITAL HIERARCHY
                  </button>
                  <button
                    type="button"
                    onClick={() => setSchematicMode('scale_1to1')}
                    className="px-3 py-1 font-bold tracking-wider cursor-pointer"
                    style={{
                      background: schematicMode === 'scale_1to1' ? 'var(--t-accent)' : 'rgba(255,255,255,0.04)',
                      color: schematicMode === 'scale_1to1' ? '#fff' : '#a1a1aa'
                    }}
                  >
                    1:1 SCALE LINEUP
                  </button>
                </div>
                <span className="text-[10px] mono text-zinc-400">
                  {schematicMode === 'scale_1to1'
                    ? 'EXACT 1:1 PHYSICAL RADIUS PROPORTIONS · SOL / JUPITER / EARTH BENCHMARKS'
                    : 'KEPLERIAN PARENT-CHILD TREE & BARYCENTERS'}
                </span>
              </div>

              {schematicMode === 'scale_1to1' ? (
                <SystemScaleLineup
                  systemAddress={detail.system.systemAddress}
                  systemName={detail.system.name}
                  systemDisplayName={detail.system.displayName}
                  distanceFromSol={detail.system.distanceFromSol}
                  commanderName={commanderName}
                  shipName={shipName}
                  bodies={detail.bodies}
                  selectedBodyId={selectedBodyId}
                  onSelectBody={onSelectBody}
                />
              ) : (
                <div className="hud-panel rounded p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-xs mono font-bold tracking-widest text-white flex items-center gap-2">
                      <Telescope className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
                      ORBITAL HIERARCHY &amp; BARYCENTERS ({visibleBodies.length} NODES)
                    </span>
                    <label className="flex items-center gap-1.5 text-xs mono text-zinc-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showBelts}
                        onChange={e => setShowBelts(e.target.checked)}
                        className="accent-red-500"
                      />
                      Show Asteroid Belts
                    </label>
                  </div>
                  <div className="white-rule mb-3" />

                  {tree.length === 0 ? (
                    <div className="py-10 text-center mono text-xs text-zinc-400">
                      No scanned bodies cataloged in this system yet. Run an FSS scan in-game to populate full scientific telemetry.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {tree.map(n => renderNode(n, 0))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Sidebar: 4-Tab Mission Control Dock (Frees 100% of 3D Orrery Canvas) */}
        <aside
          className="w-full lg:w-[430px] border-t lg:border-t-0 lg:border-l flex flex-col overflow-hidden shrink-0"
          style={{ borderColor: 'var(--t-border)', background: 'var(--t-panel-solid)' }}
        >
          {/* 4-Tab Sidebar Strip */}
          <div
            className="grid grid-cols-4 gap-1 px-2.5 pt-2.5 pb-2 border-b shrink-0 mono text-[10px] font-bold"
            style={{ borderColor: 'var(--t-border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => {
                setSurveyAutoDirected(false);
                setRightSidebarTab('dossier');
              }}
              className="px-1.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-center gap-1"
              style={{
                borderColor: rightSidebarTab === 'dossier' ? 'var(--t-accent)' : 'rgba(255,255,255,0.10)',
                background: rightSidebarTab === 'dossier' ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.03)',
                color: rightSidebarTab === 'dossier' ? '#ffffff' : '#a1a1aa'
              }}
              title="Selected Star / Planet Scientific Dossier"
            >
              <span>DOSSIER</span>
            </button>

            <button
              type="button"
              onClick={() => setRightSidebarTab('survey')}
              className="px-1.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-center gap-1"
              style={{
                borderColor: rightSidebarTab === 'survey' ? '#38bdf8' : 'rgba(255,255,255,0.10)',
                background: rightSidebarTab === 'survey' ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.03)',
                color: rightSidebarTab === 'survey' ? '#7dd3fc' : '#a1a1aa'
              }}
              title="System Scan Progress, DSS Route, Ring Priority, Genesis Boosters, Eclipses & Stations"
            >
              <span>SURVEY</span>
              {surveyPriorityCount > 0 ? (
                <span className="px-1 rounded text-[8.5px] bg-sky-500/25 text-sky-200 border border-sky-400/45">
                  {surveyPriorityCount}
                </span>
              ) : (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    sys.allBodiesFound ? 'bg-emerald-400' : 'bg-red-400 animate-pulse'
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSurveyAutoDirected(false);
                setRightSidebarTab('astro');
              }}
              className="px-1.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-center gap-1"
              style={{
                borderColor:
                  rightSidebarTab === 'astro'
                    ? '#fbbf24'
                    : astroInteractions.length > 0
                      ? 'rgba(251,191,36,0.38)'
                      : 'rgba(255,255,255,0.10)',
                background:
                  rightSidebarTab === 'astro' ? 'rgba(251,191,36,0.16)' : 'rgba(255,255,255,0.03)',
                color:
                  rightSidebarTab === 'astro'
                    ? '#fde68a'
                    : astroInteractions.length > 0
                      ? '#fcd34d'
                      : '#a1a1aa'
              }}
              title="Astrophysical Phenomena, Telemetry Plate Triggers & Goldilocks Zone Key"
            >
              <span>⚡ ASTRO</span>
              {astroInteractions.length > 0 && (
                <span className="px-1 rounded text-[8.5px] bg-amber-500/25 text-amber-200 border border-amber-400/45">
                  {astroInteractions.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setRightSidebarTab('genesis');
                if (!showGenesisForecast) setShowGenesisForecast(true);
              }}
              className="px-1.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-center gap-1"
              style={{
                borderColor:
                  rightSidebarTab === 'genesis'
                    ? '#34d399'
                    : showGenesisForecast
                      ? 'rgba(52,211,153,0.45)'
                      : 'rgba(255,255,255,0.10)',
                background:
                  rightSidebarTab === 'genesis'
                    ? 'rgba(16,185,129,0.18)'
                    : 'rgba(255,255,255,0.03)',
                color: rightSidebarTab === 'genesis' ? '#6ee7b7' : showGenesisForecast ? '#a7f3d0' : '#a1a1aa'
              }}
              title="Planetary Genesis & Formation Forecast (enables 3D Orrery overlay)"
            >
              <span>✦ GENESIS</span>
              {genesisForecast.gapAnalysisLocked ? (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" title="Partial scan — gaps locked" />
              ) : genesisForecast.candidates.length > 0 ? (
                <span className="px-1 rounded text-[8.5px] bg-emerald-500/25 text-emerald-200 border border-emerald-400/40">
                  {genesisForecast.candidates.length}
                </span>
              ) : null}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto t-scroll p-4">
            {rightSidebarTab === 'genesis' ? (
              <GenesisForecastPanel
                forecast={genesisForecast}
                overlayEnabled={showGenesisForecast}
                onToggleOverlay={(enabled) => {
                  setShowGenesisForecast(enabled);
                  if (!enabled) setFutureEpochMY(0);
                }}
                futureEpochMY={futureProjection.isFuture ? futureProjection.epochDeltaMY : 0}
                futureProjection={futureProjection}
                onChangeFutureEpoch={(deltaMY) => {
                  if (deltaMY > 0 && !showGenesisForecast) setShowGenesisForecast(true);
                  setFutureEpochMY(deltaMY);
                }}
                onCaptureForecastPlate={() => {
                  if (!showGenesisForecast) setShowGenesisForecast(true);
                  setGenesisPlateTriggerSeq((s) => s + 1);
                }}
                onFocusBody={(targetBodyId, switchToOneToOne) => {
                  if (!showGenesisForecast) setShowGenesisForecast(true);
                  genesisFocusSeqRef.current += 1;
                  setGenesisFocusTrigger({
                    bodyId: targetBodyId,
                    oneToOne: Boolean(switchToOneToOne),
                    seq: genesisFocusSeqRef.current
                  });
                }}
              />
            ) : rightSidebarTab === 'survey' ? (
              <SystemSurveySidebarPanel
                bodies={detail.bodies}
                stations={detail.stations ?? []}
                selectedBodyId={selectedBodyId !== null ? selectedBodyId : (selectedBody?.bodyId ?? null)}
                scanPct={pct}
                scannedBodyCount={sys.scannedBodyCount}
                bodyCount={sys.bodyCount}
                allBodiesFound={sys.allBodiesFound}
                fssActive={guiFocus === 9}
                saaActive={guiFocus === 10}
                liveStatus={liveStatus}
                loadout={loadout}
                maxNonScoHaulLs={maxNonScoHaulLs}
                minDssCreditsPerMinute={minDssCreditsPerMinute}
                genesisBoosters={genesisForecast.confidenceBoosters}
                genesisConfidencePct={genesisForecast.confidencePct}
                autoDirectedNotice={surveyAutoDirected}
                onSelectBody={(bid, oneToOne) => {
                  onSelectBody(bid);
                  genesisFocusSeqRef.current += 1;
                  setGenesisFocusTrigger({ bodyId: bid, oneToOne: Boolean(oneToOne), seq: genesisFocusSeqRef.current });
                }}
                onPreviewEclipse={(ec) => {
                  eclipsePreviewSeqRef.current += 1;
                  setEclipsePreviewTrigger({ eclipse: ec, seq: eclipsePreviewSeqRef.current });
                }}
              />
            ) : rightSidebarTab === 'astro' ? (
              <SystemAstroSidebarPanel
                bodies={detail.bodies}
                selectedBodyId={selectedBodyId !== null ? selectedBodyId : (selectedBody?.bodyId ?? null)}
                astroInteractions={astroInteractions}
                showAstroInteractions={showAstroLocal}
                onToggleAstroInteractions={(enabled) => {
                  setShowAstroLocal(enabled);
                  onToggleAstrophysicalInteractions?.(enabled);
                }}
                onZoomPhenomenon={(ph) => {
                  if (!showAstroLocal) {
                    setShowAstroLocal(true);
                    onToggleAstrophysicalInteractions?.(true);
                  }
                  phenActionSeqRef.current += 1;
                  setPhenomenonActionTrigger({ kind: 'zoom', phenomenon: ph, seq: phenActionSeqRef.current });
                }}
                onCapturePhenomenonPlate={(ph) => {
                  phenActionSeqRef.current += 1;
                  setPhenomenonActionTrigger({ kind: 'plate', phenomenon: ph, seq: phenActionSeqRef.current });
                }}
              />
            ) : selectedBody ? (
              <div className="space-y-3">
                {futureProjection.isFuture && futureProjection.metaByBodyId[selectedBody.bodyId] && (() => {
                  const fm: FutureBodyMeta = futureProjection.metaByBodyId[selectedBody.bodyId];
                  return (
                    <div className="rounded p-2.5 border border-sky-400/55 bg-sky-500/12 text-xs mono space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sky-200 tracking-wider text-[10.5px]">
                          ✦ {fm.badge} · +{futureEpochMY >= 1000 ? `${(futureEpochMY / 1000).toFixed(2)} GY` : `${Math.round(futureEpochMY)} MY`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setFutureEpochMY(0)}
                          className="px-1.5 py-0.5 rounded bg-sky-500/25 hover:bg-sky-500/40 text-white text-[9px] font-bold cursor-pointer border border-sky-400/50"
                        >
                          RETURN TO NOW
                        </button>
                      </div>
                      <p className="text-[10px] text-sky-100/90 leading-relaxed">{fm.summary}</p>
                    </div>
                  );
                })()}
                <BodyScientificDossier
                  body={selectedBody}
                  allBodies={activeBodiesForOrrery}
                  dataSource={dataSource}
                  bodyStations={(detail.stations ?? []).filter(st => st.bodyId === selectedBody.bodyId)}
                />
              </div>
            ) : (
              <div className="text-xs mono text-zinc-400 p-4 text-center">
                Select a star, planet, moon, or barycenter to inspect complete scientific telemetry.
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

const GAS_META: Record<string, { formula: string; color: string }> = {
  nitrogen: { formula: 'N₂', color: '#38bdf8' },
  oxygen: { formula: 'O₂', color: '#34d399' },
  'carbon dioxide': { formula: 'CO₂', color: '#f97316' },
  water: { formula: 'H₂O', color: '#60a5fa' },
  hydrogen: { formula: 'H₂', color: '#a78bfa' },
  helium: { formula: 'He', color: '#facc15' },
  methane: { formula: 'CH₄', color: '#2dd4bf' },
  ammonia: { formula: 'NH₃', color: '#fbbf24' },
  argon: { formula: 'Ar', color: '#94a3b8' },
  'sulphur dioxide': { formula: 'SO₂', color: '#f43f5e' },
  'sulfur dioxide': { formula: 'SO₂', color: '#f43f5e' },
  neon: { formula: 'Ne', color: '#e879f9' },
  silicates: { formula: 'SiOₓ', color: '#d6d3d1' },
  iron: { formula: 'Fe', color: '#ef4444' }
};

function getGasMeta(name: string): { formula: string; color: string } {
  const key = name.trim().toLowerCase();
  return GAS_META[key] ?? { formula: name.slice(0, 4).toUpperCase(), color: '#cbd5e1' };
}

const BodyScientificDossier: React.FC<{
  body: BodyRecord;
  allBodies: BodyRecord[];
  dataSource?: 'local' | 'spansh' | 'edsm' | 'hybrid';
  bodyStations: StationRecord[];
}> = ({ body: b, allBodies, dataSource = 'local', bodyStations }) => {
  const isStar = b.category === 'Star';
  const isBary = b.category === 'Barycenter';
  const provenance = getBodyProvenance(b, dataSource);

  const atmoComp = useMemo<{ Name: string; Percent: number }[]>(() => {
    if (!b.atmosphereCompositionJson) return [];
    try { return JSON.parse(b.atmosphereCompositionJson); } catch { return []; }
  }, [b.atmosphereCompositionJson]);

  const coreComp = useMemo<{ Ice?: number; Rock?: number; Metal?: number } | null>(() => {
    if (!b.compositionJson) return null;
    try { return JSON.parse(b.compositionJson); } catch { return null; }
  }, [b.compositionJson]);

  const gEarth = b.surfaceGravity !== null && b.surfaceGravity !== undefined ? b.surfaceGravity / 9.80665 : null;
  const radiusKm = b.radius !== null && b.radius !== undefined ? b.radius / 1000 : null;
  const earthRadii = radiusKm !== null ? radiusKm / 6371 : null;
  const solarRadii = radiusKm !== null ? radiusKm / 695700 : null;
  const smaAu = b.semiMajorAxis !== null && b.semiMajorAxis !== undefined ? b.semiMajorAxis / 149597870700 : null;
  const orbitDays = b.orbitalPeriod !== null && b.orbitalPeriod !== undefined ? b.orbitalPeriod / 86400 : null;
  const rotHours = b.rotationPeriod !== null && b.rotationPeriod !== undefined ? b.rotationPeriod / 3600 : null;
  const tiltDeg = b.axialTilt !== null && b.axialTilt !== undefined ? (b.axialTilt * 180) / Math.PI : null;
  const pressureSi = b.surfacePressure !== null && b.surfacePressure !== undefined ? formatPressureSi(b.surfacePressure) : null;

  // Compute exact stellar insolation (S⊕) from parent star Stefan-Boltzmann luminosity + planet orbital AU
  const insolationInfo = useMemo<{ fluxEarth: number; pct: number; zoneLabel: string; zoneColor: string } | null>(() => {
    if (b.category !== 'Planet') return null;
    const byId = new Map<number, BodyRecord>();
    for (const x of allBodies) byId.set(x.bodyId, x);

    // Walk up hierarchy to find host star and the planet-level orbital semi-major axis around that star.
    // Guard against moons scanned BEFORE their parent planet (missing parentBodyId in allBodies -> never mistake a 0.01 AU lunar orbit for a stellar orbit!).
    let curr: BodyRecord | undefined = b;
    let planetOrbitSmaM: number | null = b.semiMajorAxis ?? null;
    let hostStar: BodyRecord | null = null;
    let reachedStarOrbit = false;
    const seen = new Set<number>();
    while (curr && !seen.has(curr.bodyId)) {
      seen.add(curr.bodyId);
      const parent: BodyRecord | undefined =
        curr.parentBodyId !== null && curr.parentBodyId !== undefined ? byId.get(curr.parentBodyId) : undefined;
      if (parent?.category === 'Star') {
        hostStar = parent;
        reachedStarOrbit = true;
        if (curr.semiMajorAxis && curr.semiMajorAxis > 0) planetOrbitSmaM = curr.semiMajorAxis;
        break;
      }
      if (parent?.category === 'Barycenter') {
        if (curr.category === 'Planet' && curr.semiMajorAxis && curr.semiMajorAxis > 0) {
          planetOrbitSmaM = curr.semiMajorAxis;
        }
        curr = parent;
        continue;
      }
      if (!parent) {
        // Parent body hasn't been scanned yet — if this body's parent is a Planet (moon), its own semiMajorAxis is lunar, not heliocentric!
        break;
      }
      if (curr.category === 'Planet' && curr.semiMajorAxis && curr.semiMajorAxis > 0) {
        planetOrbitSmaM = curr.semiMajorAxis;
      }
      curr = parent;
    }
    if (!hostStar) {
      hostStar = allBodies.find(x => x.category === 'Star') ?? null;
    }
    if (!hostStar || !hostStar.radius || !hostStar.surfaceTemperature) return null;

    const rSol = hostStar.radius / 695_700_000;
    const tRatio = hostStar.surfaceTemperature / 5778;
    const lumSolar = rSol * rSol * Math.pow(tRatio, 4);
    const isLikelyUnlinkedMoon = !reachedStarOrbit && (b.parentType === 'Planet' || /[0-9]\s+[a-z]$/i.test(b.name.trim()));
    const arrivalDistDeltaLs =
      b.distanceFromArrivalLS !== null && b.distanceFromArrivalLS !== undefined && b.distanceFromArrivalLS > 0
        ? Math.abs(b.distanceFromArrivalLS - (hostStar.distanceFromArrivalLS ?? 0))
        : 0;
    const arrivalAu = arrivalDistDeltaLs > 0 ? arrivalDistDeltaLs / 499.005 : 0;
    const rawPlanetSmaAu = planetOrbitSmaM && planetOrbitSmaM > 1e8 ? planetOrbitSmaM / 149_597_870_700 : 0;
    // Also catch binary planet pairs orbiting a local planet-planet barycenter (e.g. 0.003 AU pair orbit at 2,851 ls!)
    const isLocalBinaryPairSma = arrivalAu > 0.15 && rawPlanetSmaAu > 0 && rawPlanetSmaAu < arrivalAu * 0.15;
    const orbitAu =
      !isLikelyUnlinkedMoon && !isLocalBinaryPairSma && rawPlanetSmaAu > 0
        ? rawPlanetSmaAu
        : arrivalAu > 0
          ? arrivalAu
          : b.distanceFromArrivalLS && b.distanceFromArrivalLS > 0
            ? b.distanceFromArrivalLS / 499.005
            : null;
    if (!orbitAu || orbitAu <= 0 || !Number.isFinite(lumSolar) || lumSolar <= 0) return null;

    const fluxEarth = lumSolar / (orbitAu * orbitAu);
    if (!Number.isFinite(fluxEarth) || fluxEarth <= 0) return null;

    // Map log10(S⊕) smoothly onto ruler: left = hot (10 S⊕ -> 0%), center = Earth (1.0 S⊕ -> 50%), right = cold (0.1 S⊕ -> 100%)
    const logVal = Math.log10(fluxEarth);
    const pct = Math.max(3, Math.min(97, ((1.0 - logVal) / 2.0) * 100));
    const zoneLabel =
      fluxEarth >= 0.53 && fluxEarth <= 1.11
        ? 'CONSERVATIVE HZ'
        : fluxEarth >= 0.36 && fluxEarth <= 1.92
          ? 'OPTIMISTIC HZ'
          : fluxEarth > 1.92
            ? 'INNER SCORCHED'
            : 'OUTER CRYOGENIC';
    const zoneColor =
      fluxEarth >= 0.53 && fluxEarth <= 1.11
        ? '#34d399'
        : fluxEarth >= 0.36 && fluxEarth <= 1.92
          ? '#38bdf8'
          : fluxEarth > 1.92
            ? '#fb7185'
            : '#93c5fd';
    return { fluxEarth, pct, zoneLabel, zoneColor };
  }, [b, allBodies]);

  return (
    <div className="space-y-3.5 text-xs mono">
      {/* Header */}
      <div className="flex items-center gap-3">
        <BodyAvatar body={b} size="lg" />
        <div className="min-w-0">
          <div className="uppercase tracking-widest font-bold" style={{ color: 'var(--t-accent)' }}>
            {b.category} SCIENTIFIC DOSSIER · ID #{b.bodyId}
          </div>
          <h3 className="text-base font-bold text-white truncate">{b.displayName}</h3>
          <div className="text-zinc-300">
            {b.subType ?? b.category}
            {b.starSubclass !== null && b.starSubclass !== undefined ? ` (Subclass ${b.starSubclass})` : ''}
            {b.luminosity ? ` · ${b.luminosity}` : ''}
          </div>
        </div>
      </div>

      <div className="white-rule" />

      {/* Smart-Built / Spansh Telemetry Provenance & FSS Verification Note */}
      {provenance !== 'local' && (
        <div
          className={`p-2.5 rounded border text-[11px] leading-relaxed space-y-1 ${
            provenance === 'spansh'
              ? 'bg-teal-950/35 border-teal-400/50 text-teal-100'
              : provenance === 'edsm'
                ? 'bg-amber-950/35 border-amber-400/55 text-amber-100'
                : provenance === 'eddn'
                  ? 'bg-cyan-950/35 border-cyan-400/50 text-cyan-100'
                  : 'bg-violet-950/35 border-violet-400/50 text-violet-100'
          }`}
        >
          <div className="font-bold flex items-center gap-1.5 tracking-wide">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {provenance === 'spansh'
              ? 'SPANSH FULL EPHEMERIS · EXACT ORBITAL PHASE'
              : provenance === 'edsm'
                ? 'EDSM SMART-BUILD · APPROXIMATE ORBITAL PHASE'
                : provenance === 'eddn'
                  ? 'EDDN LIVE FILL · UNVERIFIED BY CMDR'
                  : 'SYNTHESIZED BARYCENTER · KEPLERIAN ESTIMATE'}
          </div>
          <div className="text-[10px] opacity-90">
            {provenance === 'spansh'
              ? 'Body synced from Spansh/EDDN with exact Mean Anomaly, Ascending Node, and real barycenters. FSS scan in-game anytime to verify personally in your CMDR journal.'
              : provenance === 'edsm'
                ? 'Body telemetry was filled from EDSM (Mean Anomaly / live orbital phase is estimated). Run an FSS scan in-game if you visit to lock exact ephemeris.'
                : provenance === 'eddn'
                  ? 'Body was passively populated from live EDDN telemetry (0 EDSM calls). FSS scan in-game to confirm personally and log into your CMDR journal.'
                  : 'Missing "Null" barycenter was reconstructed from child arrival distances using Kepler’s 3rd Law. FSS-scanning this pair in-game replaces it with exact Stellar Forge elements.'}
          </div>
        </div>
      )}

      {/* Cartography Status & Payout */}
      {!isBary && (
        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 rounded border" style={{ borderColor: 'var(--t-border-subtle)', background: 'rgba(255,255,255,0.03)' }}>
            <div className="text-zinc-400">DISCOVERY &amp; MAPPING</div>
            <div className="font-bold mt-0.5 text-white">
              {b.firstDiscoveredByCmdr ? '★ FIRST DISCOVERY' : (b.edsmFirstDiscoverer ? `EDSM: ${b.edsmFirstDiscoverer}` : (b.wasDiscovered ? 'Previously Discovered' : 'Unconfirmed'))}
            </div>
            <div className="font-bold mt-0.5" style={{ color: b.isMappedByCmdr ? '#34d399' : 'var(--t-accent)' }}>
              {b.isMappedByCmdr
                ? `DSS MAPPED (${b.dssProbesUsed ?? '?'}/${b.dssEfficiencyTarget ?? '?'})`
                : (b.wasMapped ? 'Mapped by Other' : 'NOT DSS MAPPED')}
            </div>
          </div>
          <div className="p-2.5 rounded border" style={{ borderColor: 'var(--t-border)', background: 'var(--t-accent-soft)' }}>
            <div className="text-zinc-300">CARTOGRAPHIC VALUE</div>
            <div className="text-sm font-bold text-white mt-0.5">{formatCredits(b.estimatedCurrentValue)}</div>
            <div className={b.estimatedPotentialDssValue > b.estimatedCurrentValue ? 'text-emerald-300' : 'text-zinc-300'}>
              {b.estimatedPotentialDssValue > b.estimatedCurrentValue
                ? `DSS Max: ${formatCredits(b.estimatedPotentialDssValue)}`
                : (b.dssEfficiencyAchieved ? '+25% Efficiency Bonus' : `FSS: ${formatCredits(b.estimatedFssValue)}`)}
            </div>
          </div>
        </div>
      )}

      {b.terraformState && (() => {
        const tsUp = b.terraformState.trim().toUpperCase();
        const label =
          tsUp === 'TERRAFORMABLE' || tsUp === 'CANDIDATE FOR TERRAFORMING'
            ? 'CANDIDATE FOR TERRAFORMING'
            : `CANDIDATE FOR TERRAFORMING (${tsUp})`;
        return (
          <div className="p-2 rounded border text-center font-bold bg-sky-500/15 border-sky-400/50 text-sky-300 flex items-center justify-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> {label}
          </div>
        );
      })()}

      {/* NASA / JPL Exoplanet Visual Fact Sheet: Earth Scale Comparison + Goldilocks Insolation Gauge */}
      {!isStar && !isBary && (earthRadii !== null || insolationInfo !== null) && (
        <div
          className="p-2.5 rounded border bg-black/65 space-y-2.5"
          style={{ borderColor: 'var(--t-border-subtle)' }}
        >
          {earthRadii !== null && (() => {
            const pCol = getPlanetColor(b.subType);
            // Keep both Earth & Subject cleanly proportioned inside the 72px vertical optical frame
            const maxRef = Math.max(1, earthRadii);
            const scalePx = 22 / Math.min(maxRef, 3.2);
            const earthR = Math.max(4, Math.min(22, 1 * scalePx));
            const subjR = Math.max(3.5, Math.min(26, earthRadii * scalePx));
            const baseY = 58;
            return (
              <div>
                <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
                  <span className="font-bold tracking-widest text-zinc-300">PLANETARY SCALE COMPARISON // R⊕</span>
                  <span className="text-white font-bold">{earthRadii.toFixed(2)}× EARTH</span>
                </div>
                <svg viewBox="0 0 320 74" className="w-full h-[74px] rounded border border-white/10 bg-[#04060b]">
                  {/* Hasselblad optical calibration reseau '+' marks */}
                  <path d="M10,12 h6 M13,9 v6 M304,12 h6 M307,9 v6" stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
                  <line x1="16" y1={baseY} x2="304" y2={baseY} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
                  {/* Earth 1.0 R⊕ reference wireframe */}
                  <circle
                    cx="92"
                    cy={baseY - earthR}
                    r={earthR}
                    fill="rgba(56,189,248,0.12)"
                    stroke="#7dd3fc"
                    strokeWidth="1.2"
                    strokeDasharray="3 2"
                  />
                  <text x="92" y="70" textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="700">
                    EARTH · 1.00 R⊕
                  </text>
                  {/* Scanned World Silhouette */}
                  <circle
                    cx="224"
                    cy={baseY - subjR}
                    r={subjR}
                    fill={pCol}
                    fillOpacity="0.88"
                    stroke={b.atmosphere ? 'rgba(125,211,252,0.75)' : 'rgba(255,255,255,0.55)'}
                    strokeWidth="1.4"
                  />
                  <text x="224" y="70" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="700">
                    {b.displaySuffix || 'BODY'} · {earthRadii.toFixed(2)} R⊕
                  </text>
                </svg>
              </div>
            );
          })()}

          {insolationInfo && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-zinc-400 font-bold tracking-wider">STELLAR INSOLATION</span>
                <span className="font-bold" style={{ color: insolationInfo.zoneColor }}>
                  {insolationInfo.fluxEarth >= 100
                    ? `${Math.round(insolationInfo.fluxEarth).toLocaleString()} S⊕`
                    : insolationInfo.fluxEarth >= 1
                      ? `${insolationInfo.fluxEarth.toFixed(2)} S⊕`
                      : `${insolationInfo.fluxEarth.toFixed(3)} S⊕`}{' '}
                  · {insolationInfo.zoneLabel}
                </span>
              </div>
              <div className="relative h-3 rounded bg-zinc-900 border border-white/15 overflow-hidden">
                {/* Scorched inner (left 0-36%), Goldilocks Optimistic (36-72%), Conservative Earth core (47-63%), Cold outer (72-100%) */}
                <div className="absolute inset-y-0 left-0 w-[36%] bg-rose-500/20" />
                <div className="absolute inset-y-0 left-[36%] w-[36%] bg-sky-500/20 border-x border-sky-400/35" />
                <div className="absolute inset-y-0 left-[47%] w-[16%] bg-emerald-500/35 border-x border-emerald-400/60" />
                <div className="absolute inset-y-0 left-[72%] right-0 bg-indigo-500/15" />
                <div
                  className="absolute top-0 bottom-0 w-1 -translate-x-1/2"
                  style={{
                    left: `${insolationInfo.pct}%`,
                    background: 'var(--t-accent)',
                    boxShadow: '0 0 8px var(--t-accent-glow)'
                  }}
                />
              </div>
              <div className="flex justify-between text-[9px] text-zinc-500">
                <span>10 S⊕ (HOT)</span>
                <span className="text-rose-300/75">VENUS</span>
                <span className="text-emerald-300 font-bold">EARTH 1.0</span>
                <span className="text-sky-300/75">MARS</span>
                <span>0.1 S⊕ (COLD)</span>
              </div>
              {(() => {
                const sfTherm = computeStellarForgeThermalBudget(b, insolationInfo.fluxEarth);
                if (!sfTherm) return null;
                return (
                  <div className="pt-1 mt-1 border-t border-white/10 flex items-center justify-between gap-2 text-[9.5px]">
                    <span className="text-zinc-400">
                      T_eq <strong className="text-zinc-200">{Math.round(sfTherm.tEqK)} K</strong> · A={sfTherm.bondAlbedo.toFixed(2)}
                    </span>
                    <span className="font-bold truncate" style={{ color: sfTherm.regimeColor }}>
                      {sfTherm.greenhouseTau !== null
                        ? `+${Math.round(sfTherm.deltaTK)} K GH · τ=${sfTherm.greenhouseTau >= 10 ? sfTherm.greenhouseTau.toFixed(0) : sfTherm.greenhouseTau.toFixed(1)}`
                        : sfTherm.internalFluxWm2 !== null
                          ? `+${Math.round(sfTherm.deltaTK)} K INT · ${sfTherm.internalFluxWm2 >= 100 ? Math.round(sfTherm.internalFluxWm2).toLocaleString() : sfTherm.internalFluxWm2.toFixed(1)} W/m²`
                          : sfTherm.regimeLabel}
                    </span>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Physical / Stellar Parameters */}
      {!isBary && (() => {
        const thermo = !isStar ? computeBodyThermodynamics(b, insolationInfo?.fluxEarth) : null;
        const vEsc = computeEscapeVelocityKms(b);
        const oblate = computeHydrostaticOblateness(b);
        const tempExtra =
          thermo && thermo.greenhouseK >= 15
            ? ` · +${Math.round(thermo.greenhouseK)}K GH`
            : thermo && thermo.tidalHeatingK >= 40
              ? ` · +${Math.round(thermo.tidalHeatingK)}K TIDAL`
              : '';
        const radiusStr =
          radiusKm !== null
            ? (isStar
                ? (solarRadii! < 0.01 ? `${Math.round(radiusKm).toLocaleString()} km` : `${solarRadii!.toFixed(3)} R☉`)
                : `${Math.round(radiusKm).toLocaleString()} km`) +
              (oblate >= 0.015 ? ` · f=${oblate.toFixed(2)}` : '')
            : '—';
        const gravStr =
          gEarth !== null
            ? `${gEarth.toFixed(2)} G${vEsc !== null ? ` · ${vEsc.toFixed(1)} km/s` : ` (${b.surfaceGravity!.toFixed(2)} m/s²)`}`
            : '—';
        return (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">
            {isStar ? 'STELLAR ASTROPHYSICS' : 'PHYSICAL & SURFACE PARAMETERS'}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <StatCell label="ARRIVAL DIST" value={b.distanceFromArrivalLS !== null ? `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls` : '—'} />
            <StatCell label="MASS" value={b.mass !== null ? (isStar ? `${b.mass.toFixed(4)} M☉` : `${b.mass.toFixed(4)} M⊕`) : '—'} />
            <StatCell label="RADIUS" value={radiusStr} />
            <StatCell label="SURFACE TEMP" value={b.surfaceTemperature !== null ? `${Math.round(b.surfaceTemperature).toLocaleString()} K (${Math.round(b.surfaceTemperature - 273.15)}°C)${tempExtra}` : '—'} />
            {isStar ? (
              <>
                <StatCell label="ABS MAGNITUDE" value={b.absoluteMagnitude !== null ? b.absoluteMagnitude.toFixed(2) : '—'} />
                <StatCell label="STELLAR AGE" value={b.ageMY !== null ? `${b.ageMY.toLocaleString()} MY` : '—'} />
              </>
            ) : (
              <>
                <StatCell label="SURFACE GRAVITY" value={gravStr} />
                <StatCell label="SURFACE PRESSURE" value={pressureSi ?? '—'} />
                <StatCell label="LANDABLE" value={b.landable ? 'YES' : 'NO'} highlight={b.landable ? '#34d399' : undefined} />
                <StatCell label="TIDAL LOCK" value={b.tidalLock ? 'TIDALLY LOCKED' : 'FREE ROTATION'} />
                {b.volcanism && <StatCell label="VOLCANISM" value={b.volcanism} span2 />}
                {b.reserveLevel && <StatCell label="RESERVES" value={b.reserveLevel.replace('Resources', '')} span2 />}
              </>
            )}
          </div>
        </div>
        );
      })()}

      {/* Atmosphere & Gas Composition (NASA / JPL Color-Coded Spectrum Strip + CIE 1931 Radiative Cloud Deck) */}
      {(b.atmosphere || atmoComp.length > 0) && (() => {
        const subL = (b.subType ?? '').toLowerCase();
        const isGiantBody = !isStar && (subL.includes('gas giant') || subL.includes('water giant') || subL.includes('helium'));
        const gasMap = parseGasMap(b.atmosphereCompositionJson);
        let spectralChem: string | null = null;
        let spectralHex: string | null = null;
        if (isGiantBody) {
          const gp = resolveGiantPhysicsProfile(b, gasMap, b.bodyId || 1);
          spectralChem = gp.cloudChemistry;
          const [r, g, bl] = gp.palette[0];
          spectralHex = `rgb(${r},${g},${bl})`;
        } else if (!isStar) {
          const tp = resolveTerrestrialPhysicsProfile(b, insolationInfo?.fluxEarth ?? null);
          const opt = resolveAtmosphereOpticalModel(b, null, tp);
          if (opt?.cloudChemistry) {
            spectralChem = opt.cloudChemistry;
            spectralHex = `#${opt.dayColor.toString(16).padStart(6, '0')}`;
          }
        }
        return (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">
            ATMOSPHERE // {(b.atmosphere || b.atmosphereType || 'NONE').replace(/([a-z])([A-Z])/g, '$1 / $2').toUpperCase()}
          </div>
          {spectralChem && (
            <div className="flex items-start gap-1.5 px-2 py-1 mb-2 rounded border border-cyan-500/25 bg-cyan-500/[0.06] text-[10px] tracking-wider leading-snug">
              <span
                className="w-2.5 h-2.5 mt-[2px] rounded-full shrink-0 border border-white/30"
                style={{ background: spectralHex ?? '#38bdf8' }}
                title="CIE 1931 Radiative-Transfer Primary Reflectance"
              />
              <span className="text-zinc-400 font-bold shrink-0">SPECTRAL:</span>
              <span className="text-cyan-200 font-bold break-words min-w-0 flex-1" title={spectralChem}>{spectralChem}</span>
            </div>
          )}
          {atmoComp.length > 0 ? (
            <div className="space-y-2">
              <div className="h-2.5 rounded overflow-hidden flex border border-white/15 bg-black/80">
                {atmoComp.map(g => {
                  const gm = getGasMeta(g.Name);
                  return (
                    <div
                      key={g.Name}
                      style={{ width: `${Math.max(1.5, Math.min(100, g.Percent))}%`, background: gm.color }}
                      title={`${g.Name} (${gm.formula}): ${g.Percent.toFixed(1)}%`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {atmoComp.map(g => {
                  const gm = getGasMeta(g.Name);
                  return (
                    <span
                      key={g.Name}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-white/10 bg-white/[0.03] text-[10px]"
                      title={g.Name}
                    >
                      <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: gm.color }} />
                      <span className="font-bold text-white">{gm.formula}</span>
                      <span className="text-zinc-300">{g.Percent.toFixed(1)}%</span>
                    </span>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="text-zinc-400">No measurable atmospheric gas composition.</div>
          )}
        </div>
        );
      })()}

      {/* Planetary Core Composition */}
      {coreComp && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">PLANETARY CORE COMPOSITION</div>
          <div className="h-2.5 rounded-full overflow-hidden flex bg-white/10 mb-1">
            <div style={{ width: `${(coreComp.Rock ?? 0) * 100}%`, background: '#e4e4e7' }} />
            <div style={{ width: `${(coreComp.Metal ?? 0) * 100}%`, background: 'var(--t-accent)' }} />
            <div style={{ width: `${(coreComp.Ice ?? 0) * 100}%`, background: '#38bdf8' }} />
          </div>
          <div className="flex justify-between">
            <span className="text-white">Rock {((coreComp.Rock ?? 0) * 100).toFixed(1)}%</span>
            <span style={{ color: 'var(--t-accent)' }}>Metal {((coreComp.Metal ?? 0) * 100).toFixed(1)}%</span>
            <span className="text-sky-300">Ice {((coreComp.Ice ?? 0) * 100).toFixed(1)}%</span>
          </div>
        </div>
      )}

      {/* Keplerian Orbital Mechanics */}
      {(smaAu !== null || orbitDays !== null || rotHours !== null) && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">KEPLERIAN ORBITAL ELEMENTS</div>
          <div className="grid grid-cols-2 gap-1.5">
            {smaAu !== null && <StatCell label="SEMI-MAJOR AXIS" value={`${smaAu >= 0.01 ? smaAu.toFixed(3) + ' AU' : Math.round((b.semiMajorAxis ?? 0) / 1000).toLocaleString() + ' km'}`} />}
            {b.eccentricity !== null && <StatCell label="ECCENTRICITY" value={b.eccentricity.toFixed(5)} />}
            {b.orbitalInclination !== null && <StatCell label="INCLINATION" value={`${b.orbitalInclination.toFixed(2)}°`} />}
            {orbitDays !== null && <StatCell label="ORBITAL PERIOD" value={`${orbitDays.toFixed(1)} d`} />}
            {b.periapsis !== null && <StatCell label="ARG. PERIAPSIS" value={`${b.periapsis.toFixed(2)}°`} />}
            {b.ascendingNode !== null && <StatCell label="ASCENDING NODE" value={`${b.ascendingNode.toFixed(2)}°`} />}
            {rotHours !== null && (() => {
              const absSec = Math.abs(b.rotationPeriod ?? 0);
              const rotLabel =
                absSec > 0 && absSec < 1
                  ? `${(absSec * 1000).toFixed(1)} ms (${Math.round(1 / absSec).toLocaleString()} Hz)`
                  : absSec > 0 && absSec < 60
                    ? `${absSec.toFixed(2)} s`
                    : absSec > 0 && absSec < 3600
                      ? `${(absSec / 60).toFixed(1)} min`
                      : `${rotHours.toFixed(1)} hrs`;
              return <StatCell label="ROTATION PERIOD" value={rotLabel} />;
            })()}
            {tiltDeg !== null && <StatCell label="AXIAL TILT" value={`${tiltDeg.toFixed(1)}°`} />}
          </div>
        </div>
      )}

      {/* Planetary Rings */}
      {b.rings.length > 0 && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">PLANETARY RINGS ({b.rings.length})</div>
          <div className="space-y-1.5">
            {b.rings.map(rg => {
              const isBelt = /\bbelt\b/i.test(rg.name);
              const cleanClass = (rg.ringClass || '')
                .replace(/^eRingClass_/i, '')
                .replace(/^Metalic$/i, 'Metallic')
                .replace(/^MetalRich$/i, 'Metal-Rich');
              const hotspots = rg.hotspots ?? [];
              const totalHotspots = hotspots.reduce((sum, h) => sum + h.count, 0);
              const leadHotspotSpec = hotspots.length > 0
                ? getMineralVisualSpec(hotspots[0].signalType, hotspots[0].localizedName)
                : null;

              return (
                <div
                  key={rg.name}
                  className="p-2 rounded border bg-white/[0.03] space-y-1.5"
                  style={{
                    borderColor: rg.isMapped && leadHotspotSpec
                      ? leadHotspotSpec.borderRgba
                      : rg.isMapped
                        ? 'rgba(52,211,153,0.45)'
                        : 'var(--t-border-subtle)'
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-white truncate">
                      {rg.name} · {cleanClass || rg.ringClass}
                    </div>
                    {!isBelt && (
                      rg.isMapped ? (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 shrink-0">
                          ✓ SCANNED{totalHotspots > 0 ? ` · ${totalHotspots}` : ''}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[9px] text-zinc-500 bg-white/[0.04] border border-white/10 shrink-0">
                          UNSCANNED
                        </span>
                      )
                    )}
                  </div>
                  <div className="text-zinc-400">
                    {Math.round(rg.innerRad / 1000).toLocaleString()} – {Math.round(rg.outerRad / 1000).toLocaleString()} km · {rg.massMT.toExponential(2)} MT
                  </div>
                  {rg.isMapped && (
                    hotspots.length > 0 ? (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {hotspots.map((hs, idx) => {
                          const spec = getMineralVisualSpec(hs.signalType, hs.localizedName);
                          return (
                            <span
                              key={`${hs.signalType}-${idx}`}
                              className="px-1.5 py-0.5 rounded border text-[10px] font-bold"
                              style={{
                                borderColor: spec.borderRgba,
                                background: spec.fillRgba,
                                color: spec.textHex
                              }}
                              title={`${hs.localizedName || hs.signalType} (${spec.formula}) — ${spec.note}`}
                            >
                              ◆ {hs.localizedName || hs.signalType} ×{hs.count}
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-[10px] text-zinc-500 italic">Ring probed · no mineral hotspots detected</div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Orbital Stations, Fleet Carriers & Surface Ports at this Body */}
      {bodyStations.length > 0 && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">STATIONS &amp; PORTS ({bodyStations.length})</div>
          <div className="space-y-1.5">
            {bodyStations.map(st => (
              <div
                key={`${st.name}-${st.id}`}
                className="p-2 rounded border bg-white/[0.03] space-y-1"
                style={{
                  borderColor: st.category === 'Carrier'
                    ? 'rgba(34,211,238,0.45)'
                    : st.category === 'Planetary'
                      ? 'rgba(52,211,153,0.45)'
                      : 'rgba(251,191,36,0.45)'
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">
                    {st.category === 'Carrier' ? '❖ ' : st.category === 'Planetary' ? '▲ ' : '◈ '}
                    {st.name}
                  </span>
                  <span className="text-[10px] text-zinc-400">{st.stationType}</span>
                </div>
                {st.latitude !== null && st.longitude !== null && (
                  <div className="text-[11px] text-emerald-300">
                    Surface Coords: {st.latitude.toFixed(2)}° / {st.longitude.toFixed(2)}°
                  </div>
                )}
                <div className="flex flex-wrap gap-1">
                  {st.hasCartographics && <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300">CARTOGRAPHICS</span>}
                  {st.hasVistaGenomics && <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-200">VISTA</span>}
                  {st.hasRepair && <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/10 text-zinc-200">REPAIR</span>}
                  {st.hasRefuel && <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/10 text-zinc-200">REFUEL</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Body Signals */}
      {b.signals.length > 0 && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">SURFACE &amp; RING SIGNALS</div>
          <div className="flex flex-wrap gap-1.5">
            {b.signals.map((sg, idx) => (
              <span key={`${sg.signalType}-${idx}`} className="px-2 py-0.5 rounded border border-purple-400/40 bg-purple-500/15 text-purple-200">
                [{sg.source}] {sg.localizedName} ×{sg.count}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Surface Materials */}
      {b.materials.length > 0 && (
        <div>
          <div className="font-bold tracking-widest text-white mb-1.5">SURFACE MATERIALS ({b.materials.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {b.materials.map(m => (
              <span key={m.name} className="px-2 py-0.5 rounded border bg-white/[0.04] text-zinc-200 capitalize" style={{ borderColor: 'var(--t-border-subtle)' }}>
                {m.name} {m.percent.toFixed(1)}%
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const StatCell: React.FC<{ label: string; value: string; highlight?: string; span2?: boolean }> = ({ label, value, highlight, span2 }) => (
  <div className={`p-2 rounded bg-white/[0.03] ${span2 ? 'col-span-2' : ''}`}>
    <div className="text-[11px] text-zinc-400">{label}</div>
    <div className="font-bold truncate" style={{ color: highlight ?? '#ffffff' }}>{value}</div>
  </div>
);
