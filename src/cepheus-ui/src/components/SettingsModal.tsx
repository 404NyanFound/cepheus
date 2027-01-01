import React, { useEffect, useState } from 'react';
import {
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  Hash,
  MessageSquare,
  Play,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  X
} from 'lucide-react';
import { api } from '../api';
import { audioEngine } from '../audio/AudioEngine';
import { CepheusLogo } from './CepheusLogo';
import { AutoSnapFilterEditor } from './AutoSnapFilterEditor';
import { DirectorRulesEditor } from './DirectorRulesEditor';
import { AUTO_SNAP_CATEGORIES, resolveAutoSnapPolicy } from '../utils/autoSnapPolicy';
import { resolveDirectorRules, type DirectorExecutionTrace } from '../utils/directorRuleEngine';
import { generateSampleTestPlate, type SamplePlatePreset } from '../utils/nasaPlateRenderer';
import {
  detectHardwareInfo,
  GRAPHICS_PRESETS,
  loadGraphicsPrefs,
  saveGraphicsPrefs,
  subscribeGraphicsPrefs,
  type GraphicsPrefs,
  type HeroTextureRes,
  type PlateOutputRes
} from '../utils/graphicsPrefs';
import { clearHeroTextureCache, getTextureCacheStats } from '../utils/proceduralTextures';
import type { AppSettings, ArchiveIntegrityReport, DatabaseStats, DirectorAutomationRule, DiscordStatus, EddnStatusSnapshot, EdsmAnchorRecord, EdsmBulkUplinkProgress, EdsmRateLimitSnapshot, ImportProgress, TwitchStatus } from '../types';

interface SettingsModalProps {
  serverUrl: string;
  settings: AppSettings;
  hasEdsmApiKey: boolean;
  stats: DatabaseStats;
  importProgress: ImportProgress;
  edsmBulkProgress: EdsmBulkUplinkProgress;
  edsmRateLimit: EdsmRateLimitSnapshot;
  edsmAnchors: EdsmAnchorRecord[];
  displayedAnchorCount: number;
  eddnStatus: EddnStatusSnapshot;
  integrityReport: ArchiveIntegrityReport | null;
  twitchStatus: TwitchStatus;
  discordStatus: DiscordStatus;
  initialTab?: 'general' | 'graphics' | 'archive' | 'director' | 'audio' | 'edsm' | 'eddn' | 'discord' | 'twitch';
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onRefreshBootstrap: () => Promise<void>;
  onReplayBootSplash: () => void;
  onTestStinger?: () => void;
  lastDirectorTrace?: DirectorExecutionTrace | null;
  onTestDirectorRule?: (rule: DirectorAutomationRule) => void;
}

const AUDIO_EVENTS: { key: string; label: string; group: string }[] = [
  { key: 'standby', label: 'System Online / Standby', group: 'Core Navigation' },
  { key: 'jumping', label: 'Hyperspace Jump Initiated', group: 'Core Navigation' },
  { key: 'dropping', label: 'Hyperspace Arrival', group: 'Core Navigation' },
  { key: 'fuel_scooping', label: 'Fuel Scooping Engaged', group: 'Core Navigation' },
  { key: 'jetcone_boost', label: 'Neutron Jet-Cone Supercharge', group: 'Core Navigation' },
  { key: 'honk', label: 'FSS Discovery Scan (Honk)', group: 'Exploration & Scanning' },
  { key: 'terraformable', label: 'Terraformable Candidate', group: 'Exploration & Scanning' },
  { key: 'earthlike', label: 'Earth-Like World', group: 'Exploration & Scanning' },
  { key: 'water', label: 'Water World', group: 'Exploration & Scanning' },
  { key: 'ammonia', label: 'Ammonia World', group: 'Exploration & Scanning' },
  { key: 'blackhole', label: 'Black Hole Detected', group: 'Exotic Stars & POIs' },
  { key: 'neutron', label: 'Neutron Star Detected', group: 'Exotic Stars & POIs' },
  { key: 'whitedwarf', label: 'White Dwarf Detected', group: 'Exotic Stars & POIs' },
  { key: 'phenomenon', label: 'Notable Stellar Phenomena', group: 'Exotic Stars & POIs' },
  { key: 'first_discovery', label: 'First Discovery Logged', group: 'Completion & Uplink' },
  { key: 'dss', label: 'Surface Scan (DSS) Complete', group: 'Completion & Uplink' },
  { key: 'dss_efficiency', label: 'DSS Efficiency Bonus (+25%)', group: 'Completion & Uplink' },
  { key: 'all_identified', label: 'All Bodies & Signals Identified', group: 'Completion & Uplink' },
  { key: 'edsm_uplink', label: 'EDSM Cartography Uplink', group: 'Completion & Uplink' },
  { key: 'carto_sold', label: 'Cartographic Data Sold', group: 'Completion & Uplink' },
  { key: 'screenshot', label: 'Photo Archived to Atlas', group: 'Completion & Uplink' },
  { key: 'approach', label: 'Orbital Glide / Planetary Approach', group: 'Surface & Planetary' },
  { key: 'touchdown', label: 'Surface Touchdown Confirmed', group: 'Surface & Planetary' },
  { key: 'liftoff', label: 'Surface Liftoff', group: 'Surface & Planetary' },
  { key: 'srv_eva', label: 'SRV Deployed / On-Foot EVA', group: 'Surface & Planetary' },
  { key: 'docked', label: 'Station / Carrier Docked', group: 'Stations & Carriers' },
  { key: 'undocked', label: 'Undocked / Departing Port', group: 'Stations & Carriers' },
  { key: 'station_detected', label: 'Station / Fleet Carrier Detected', group: 'Stations & Carriers' },
  { key: 'high_g', label: 'High-G Approach Warning (≥1.5G)', group: 'Deep-Space Safety' },
  { key: 'low_fuel_route', label: 'Non-Scoopable Fuel Route Warning', group: 'Deep-Space Safety' },
  { key: 'heat_warning', label: 'Thermal / Heat Warning', group: 'Deep-Space Safety' },
  { key: 'hull_damage', label: 'Hull Integrity Damage Alert', group: 'Deep-Space Safety' },
  { key: 'proximity', label: 'Deep-Space EDDN Proximity Alert', group: 'Subspace & Stream' },
  { key: 'twitch_command', label: 'Twitch Viewer Command Received', group: 'Subspace & Stream' },
  { key: 'click', label: 'UI Click / Selection Feedback', group: 'Interface' }
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  serverUrl,
  settings,
  hasEdsmApiKey,
  stats,
  importProgress,
  edsmBulkProgress,
  edsmRateLimit,
  edsmAnchors,
  displayedAnchorCount,
  eddnStatus,
  integrityReport,
  twitchStatus,
  discordStatus,
  initialTab = 'general',
  onClose,
  onSave,
  onRefreshBootstrap,
  onReplayBootSplash,
  onTestStinger,
  lastDirectorTrace = null,
  onTestDirectorRule
}) => {
  const [tab, setTab] = useState<'general' | 'graphics' | 'archive' | 'director' | 'audio' | 'edsm' | 'eddn' | 'discord' | 'twitch'>(initialTab);
  const [directorSubTab, setDirectorSubTab] = useState<'rules' | 'autosnap' | 'camera'>('rules');
  const [gfx, setGfx] = useState<GraphicsPrefs>(() => loadGraphicsPrefs());
  const [spotCheckZoom, setSpotCheckZoom] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cepheus_spot_check_zoom_v1') === '1';
    } catch {
      return false;
    }
  });
  const [hwInfo] = useState(() => detectHardwareInfo());
  const [cacheStats, setCacheStats] = useState(() => getTextureCacheStats());
  const [draft, setDraft] = useState<AppSettings>(() => {
    const cloned = structuredClone(settings);
    cloned.graphics = cloned.graphics ?? loadGraphicsPrefs();
    return cloned;
  });
  const updateGfx = (patch: Partial<GraphicsPrefs>) => {
    const saved = saveGraphicsPrefs(patch);
    setGfx(saved);
    setCacheStats(getTextureCacheStats());
    setDraft(prev => {
      const nextDraft = { ...prev, graphics: saved };
      // Persist immediately so OBS Browser Source (?stream=1) receives live Graphics updates over SignalR
      void api.saveSettings(nextDraft).catch(() => {});
      return nextDraft;
    });
  };
  useEffect(() => {
    return subscribeGraphicsPrefs(p => setGfx(p));
  }, []);
  useEffect(() => {
    if (tab !== 'graphics') return;
    setCacheStats(getTextureCacheStats());
    const id = window.setInterval(() => setCacheStats(getTextureCacheStats()), 900);
    return () => window.clearInterval(id);
  }, [tab]);
  const [saving, setSaving] = useState(false);
  const [edsmStatus, setEdsmStatus] = useState<string | null>(null);
  const [uplinkStatus, setUplinkStatus] = useState<string | null>(null);
  const [anchorStatus, setAnchorStatus] = useState<string | null>(null);
  const [pullingAnchors, setPullingAnchors] = useState(false);
  const [integrityBusy, setIntegrityBusy] = useState(false);
  const [integrityFeedback, setIntegrityFeedback] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [discordFeedback, setDiscordFeedback] = useState<string | null>(null);
  const [testPlatePreview, setTestPlatePreview] = useState<{
    preset: SamplePlatePreset;
    pngDataUrl: string;
    title: string;
    headline: string;
    whyInteresting: string;
    fileName: string;
  } | null>(null);
  const [postingTestPlate, setPostingTestPlate] = useState(false);
  const [backupFolder, setBackupFolder] = useState('');
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [archiveExportStatus, setArchiveExportStatus] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState<{
    currentDirectory: string;
    configuredDirectory: string;
    defaultDirectory: string;
    isCustom: boolean;
    databasePath: string;
    databaseSizeBytes: number;
    snapshotsDirectory: string;
    backupsDirectory: string;
    shipsDirectory: string;
    restartRequired: boolean;
    canBrowse: boolean;
  } | null>(null);
  const [storageDirInput, setStorageDirInput] = useState('');
  const [storageCopyExisting, setStorageCopyExisting] = useState(true);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageFeedback, setStorageFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (tab !== 'archive') return;
    let alive = true;
    void api.getStorageInfo()
      .then(info => {
        if (!alive) return;
        setStorageInfo(info);
        setStorageDirInput(prev => prev || info.configuredDirectory);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [tab]);
  const [twitchFeedback, setTwitchFeedback] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [edsmNowMs, setEdsmNowMs] = useState(() => Date.now());
  const edsmThrottleMs = edsmRateLimit.throttleUntilUtc ? Date.parse(edsmRateLimit.throttleUntilUtc) : 0;

  useEffect(() => {
    if (edsmThrottleMs <= Date.now()) return;
    const id = window.setInterval(() => setEdsmNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [edsmThrottleMs]);

  const edsmThrSecs = edsmThrottleMs > edsmNowMs ? Math.ceil((edsmThrottleMs - edsmNowMs) / 1000) : 0;
  const edsmIsLimited = edsmThrSecs > 0;
  const edsmCountdown = edsmIsLimited ? `${Math.floor(edsmThrSecs / 60)}:${String(edsmThrSecs % 60).padStart(2, '0')}` : null;
  const edsmQueued = edsmRateLimit.queuedRequests ?? 0;

  const handleSave = async () => {
    setSaving(true);
    try {
      try {
        localStorage.setItem('cepheus_spot_check_zoom_v1', spotCheckZoom ? '1' : '0');
        window.dispatchEvent(new Event('cepheus-spot-check-zoom-changed'));
      } catch {
        // ignore storage errors
      }
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleImport = async (rebuild: boolean) => {
    setImporting(true);
    try {
      await onSave(draft);
      await api.importLogs(rebuild);
      await onRefreshBootstrap();
    } finally {
      setImporting(false);
    }
  };

  const handleTestEdsm = async () => {
    setEdsmStatus('Testing EDSM credentials...');
    try {
      const res = await api.testEdsm(draft.edsm.commanderName, draft.edsm.apiKey);
      setEdsmStatus(res.message);
    } catch (e: any) {
      setEdsmStatus(`Error: ${e.message}`);
    }
  };

  const handleUplinkNow = async () => {
    setUplinkStatus('Transmitting cartography uplink...');
    try {
      const res = await api.uplinkEdsmNow();
      setUplinkStatus(res.message);
      await onRefreshBootstrap();
    } catch (e: any) {
      setUplinkStatus(`Error: ${e.message}`);
    }
  };

  const handleImportEdsmLogs = async () => {
    setUplinkStatus('Downloading historical flight logs from EDSM...');
    try {
      const res = await api.importEdsmFlightLogs();
      setUplinkStatus(res.message);
      await onRefreshBootstrap();
    } catch (e: any) {
      setUplinkStatus(`Error: ${e.message}`);
    }
  };

  const handleBulkUplinkArchive = async () => {
    setUplinkStatus('Saving settings & starting smart EDSM archive uplink...');
    try {
      await onSave(draft);
      const res = await api.bulkUplinkEdsm(draft.edsm.autoTrilaterateUnlocked);
      setUplinkStatus(res.message);
    } catch (e: any) {
      setUplinkStatus(`Error: ${e.message}`);
    }
  };

  const handleSyncAllEdsm = async () => {
    setUplinkStatus('Starting batch EDSM status check across all archived systems...');
    try {
      await onSave(draft);
      const res = await api.syncAllEdsm(draft.edsm.autoTrilaterateUnlocked);
      setUplinkStatus(res.message);
    } catch (e: any) {
      setUplinkStatus(`Error: ${e.message}`);
    }
  };

  const handleRetrilaterateLegacy = async () => {
    setUplinkStatus('Starting zero-drift re-trilateration for legacy & unlocked systems...');
    try {
      await onSave(draft);
      const res = await api.retrilaterateLegacyEdsm();
      setUplinkStatus(res.message);
    } catch (e: any) {
      setUplinkStatus(`Error: ${e.message}`);
    }
  };

  const handleCancelEdsmBulk = async () => {
    try {
      await api.cancelEdsmBulk();
    } catch {}
  };

  const handlePullMoreAnchors = async () => {
    setPullingAnchors(true);
    setAnchorStatus(`Querying EDSM for ${draft.edsm.anchorPullCount} random confirmed-locked anchor systems...`);
    try {
      await onSave(draft);
      const res = await api.pullEdsmAnchors(draft.edsm.anchorPullCount);
      setAnchorStatus(res.message);
    } catch (e: any) {
      setAnchorStatus(`Error: ${e.message}`);
    } finally {
      setPullingAnchors(false);
    }
  };

  const handleClearDynamicAnchors = async () => {
    try {
      const res = await api.clearDynamicEdsmAnchors();
      setAnchorStatus(res.message);
    } catch (e: any) {
      setAnchorStatus(`Error: ${e.message}`);
    }
  };

  const handleCopyUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(label);
      setTimeout(() => setCopiedUrl(null), 2000);
    } catch {}
  };

  const resolvedOrigin = serverUrl || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:47840');
  const obsStreamUrl = `${resolvedOrigin}/?stream=1`;

  const handleImportBackupFolder = async () => {
    if (!backupFolder.trim()) return;
    setBackupStatus('Importing backup journal archive...');
    try {
      const res = await api.importBackupFolder(backupFolder.trim());
      setBackupStatus(`Imported ${res.progress.eventsProcessed.toLocaleString()} events across ${res.progress.totalFiles} files (${res.stats.totalSystems} total systems).`);
      await onRefreshBootstrap();
    } catch (e: any) {
      setBackupStatus(`Error: ${e.message}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col hud-panel rounded-md overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--t-border)', background: '#050507' }}>
          <div className="flex items-center gap-3">
            <CepheusLogo size={38} className="shrink-0" />
            <div>
              <div className="text-sm font-bold tracking-[0.18em] mono text-white">C.E.P.H.E.U.S. // TERMINAL CONFIGURATION</div>
              <div className="text-[11px] mono font-bold tracking-wider mt-0.5" style={{ color: 'var(--t-accent)' }}>
                Cartographic Exploration, Planetary Hierarchy &amp; Exoplanet Utility Suite
              </div>
              <div className="text-[11px] mono text-zinc-400">v2.2.2 · Created by 404NyanFound · Hidden automatically in Stream Mode</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded border text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer" style={{ borderColor: 'var(--t-border-subtle)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Strip (8 dedicated uncluttered tabs with live status dots) */}
        <div className="flex flex-wrap gap-1 px-4 py-2 border-b text-xs mono" style={{ borderColor: 'var(--t-border-subtle)', background: '#07070a' }}>
          {[
            { id: 'general', label: 'GENERAL', icon: Sliders, dot: null as string | null },
            { id: 'graphics', label: 'GRAPHICS', icon: Cpu, dot: gfx.heroTextureRes === '4k' ? '#38bdf8' : null },
            { id: 'archive', label: 'ARCHIVE', icon: HardDrive, dot: null },
            { id: 'director', label: 'DIRECTOR & OBS', icon: Tv, dot: (draft.autoDirector.automationRulesEnabled ?? true) ? '#38bdf8' : null },
            { id: 'audio', label: 'AUDIO', icon: Volume2, dot: null },
            { id: 'edsm', label: 'EDSM', icon: Globe, dot: edsmBulkProgress.isRunning ? '#f59e0b' : hasEdsmApiKey ? '#34d399' : null },
            { id: 'eddn', label: 'EDDN', icon: Radio, dot: eddnStatus.listenerConnected ? '#22d3ee' : null },
            { id: 'discord', label: 'DISCORD', icon: MessageSquare, dot: discordStatus.connected ? '#818cf8' : null },
            { id: 'twitch', label: 'TWITCH', icon: Hash, dot: twitchStatus.connected ? '#c084fc' : null }
          ].map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded font-bold cursor-pointer transition"
                style={{
                  background: active ? 'var(--t-accent)' : 'transparent',
                  color: active ? '#fff' : 'var(--t-muted)'
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
                {t.dot && <span className="w-1.5 h-1.5 rounded-full" style={{ background: active ? '#fff' : t.dot }} />}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto t-scroll p-5 space-y-5 text-xs mono">
          {tab === 'graphics' && (
            <>
              {/* Detected Hardware & Live Worker/VRAM Telemetry */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white tracking-wider flex items-center gap-2">
                      <Cpu className="w-3.5 h-3.5 text-sky-400" />
                      HARDWARE TELEMETRY &amp; RENDER ENGINE
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      GPU: <span className="text-emerald-300 font-bold">{hwInfo.gpuRenderer}</span> · CPU:{' '}
                      <span className="text-sky-300 font-bold">{hwInfo.logicalThreads} Logical Threads</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearHeroTextureCache();
                      setCacheStats(getTextureCacheStats());
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    FLUSH VRAM CACHE
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[10px]">
                  <div className="px-2.5 py-1.5 rounded bg-black/50 border border-white/10">
                    <div className="text-zinc-500">WORKERS (BUSY / IDLE)</div>
                    <div className="text-white font-bold mt-0.5">
                      {cacheStats.busyWorkers} BUSY · <span className="text-emerald-300">{cacheStats.idleWorkers} IDLE</span>
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-black/50 border border-white/10">
                    <div className="text-zinc-500">EST. TEXTURE VRAM</div>
                    <div className="text-amber-300 font-bold mt-0.5">
                      {cacheStats.estimatedVramMB >= 1024
                        ? `${(cacheStats.estimatedVramMB / 1024).toFixed(2)} GB`
                        : `${cacheStats.estimatedVramMB} MB`}
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-black/50 border border-white/10">
                    <div className="text-zinc-500">{cacheStats.heroResLabel} HERO / SYSRAM</div>
                    <div className="text-sky-300 font-bold mt-0.5">
                      {cacheStats.heroCached}/{cacheStats.heroLimit} VRAM
                      {cacheStats.sysRamCached > 0 && (
                        <span className="text-violet-300">
                          {' '}· {cacheStats.sysRamCached} RAM ({cacheStats.estimatedSysRamMB >= 1024 ? `${(cacheStats.estimatedSysRamMB / 1024).toFixed(2)} GB` : `${cacheStats.estimatedSysRamMB} MB`})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-black/50 border border-white/10">
                    <div className="text-zinc-500">BASE / RING CACHE</div>
                    <div className="text-zinc-200 font-bold mt-0.5">{cacheStats.baseCached}/{cacheStats.baseLimit} · {cacheStats.ringCached}R</div>
                  </div>
                </div>
              </div>

              {/* 1-Click Hardware Quality Presets */}
              <div>
                <div className="font-bold text-white mb-2">QUICK QUALITY PRESETS (APPLIES IMMEDIATELY)</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.entries(GRAPHICS_PRESETS) as [keyof typeof GRAPHICS_PRESETS, (typeof GRAPHICS_PRESETS)[keyof typeof GRAPHICS_PRESETS]][]).map(([id, p]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateGfx(p.build())}
                      className="p-2.5 rounded border text-left cursor-pointer transition hover:border-sky-400/70 bg-white/[0.025]"
                      style={{ borderColor: id === 'extreme' ? 'rgba(56,189,248,0.45)' : 'var(--t-border-subtle)' }}
                    >
                      <div className="font-bold text-white text-[11px]">{p.label}</div>
                      <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">{p.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Multi-Core CPU Worker Pool Controls */}
              <div className="p-3.5 rounded border bg-white/[0.02] space-y-3.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white tracking-wider">MULTI-CORE PROCEDURAL TEXTURE WORKERS</div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-200 font-bold">Max Render Workers (Hero Focus &amp; Plates)</span>
                    <span className="text-sky-300 font-bold">
                      {gfx.maxRenderWorkers} / {hwInfo.maxWorkers} THREADS
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={hwInfo.maxWorkers}
                    step={1}
                    value={gfx.maxRenderWorkers}
                    onChange={e => {
                      const nextMax = Number(e.target.value);
                      updateGfx({
                        maxRenderWorkers: nextMax,
                        bg4kWorkers: Math.min(gfx.bg4kWorkers, nextMax)
                      });
                    }}
                    className="w-full accent-sky-400 cursor-pointer"
                  />
                  <div className="text-[10px] text-zinc-400 mt-0.5">
                    Splits 4K planet baking across parallel CPU threads. On a 16-core / 32-thread CPU, 8–12 workers bake a full 4K planet in ~0.3s while leaving plenty of cores free for Elite Dangerous &amp; OBS.
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-200 font-bold">Background System-Wide 4K Workers</span>
                    <span className="text-emerald-300 font-bold">
                      {gfx.bg4kWorkers === 0 ? 'OFF (FOCUSED ONLY)' : `${gfx.bg4kWorkers} WORKERS`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={gfx.maxRenderWorkers}
                    step={1}
                    value={gfx.bg4kWorkers}
                    onChange={e => updateGfx({ bg4kWorkers: Number(e.target.value) })}
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                  <div className="text-[10px] text-zinc-400 mt-0.5">
                    Caps how many workers silently pre-bake the rest of the star system in the background (focused worlds &amp; plates always jump to the front of the queue).
                  </div>
                </div>

                <ToggleRow
                  label="Whole-System Background 4K Streaming"
                  desc="Silently upgrades all worlds in the current star system to Hero resolution in priority order (ELW/WW/Terra/Ringed first)"
                  checked={gfx.backgroundSystemStreaming}
                  onChange={v => updateGfx({ backgroundSystemStreaming: v })}
                />
              </div>

              {/* Resolution, VRAM & GPU Quality */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="font-bold text-white mb-1.5">HERO PLANET TEXTURE RESOLUTION</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { id: '1k', label: '1K', sub: '1024×512' },
                      { id: '2k', label: '2K', sub: '2048×1024' },
                      { id: '4k', label: '4K UHD', sub: '4096×2048' }
                    ] as { id: HeroTextureRes; label: string; sub: string }[]).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateGfx({ heroTextureRes: opt.id })}
                        className="px-2 py-1.5 rounded border text-center cursor-pointer transition"
                        style={{
                          borderColor: gfx.heroTextureRes === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: gfx.heroTextureRes === opt.id ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                        }}
                      >
                        <div className="font-bold text-white">{opt.label}</div>
                        <div className="text-[9px] text-zinc-400">{opt.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="font-bold text-white mb-1.5">HERO VRAM CACHE LIMIT</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { v: 12, est: '~1.5GB' },
                      { v: 32, est: '~3.5GB' },
                      { v: 64, est: '~6GB' },
                      { v: 128, est: '~12GB' }
                    ].map(opt => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => updateGfx({ heroVramCacheLimit: opt.v })}
                        className="px-1.5 py-1.5 rounded border text-center cursor-pointer transition"
                        style={{
                          borderColor: gfx.heroVramCacheLimit === opt.v ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: gfx.heroVramCacheLimit === opt.v ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                        }}
                      >
                        <div className="font-bold text-white">{opt.v}</div>
                        <div className="text-[9px] text-zinc-400">{opt.est}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="font-bold text-white mb-1.5">ANISOTROPIC FILTERING</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([2, 4, 8, 16] as const).map(af => (
                      <button
                        key={af}
                        type="button"
                        onClick={() => updateGfx({ anisotropy: af })}
                        className="px-2 py-1.5 rounded border font-bold text-white text-center cursor-pointer transition"
                        style={{
                          borderColor: gfx.anisotropy === af ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: gfx.anisotropy === af ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                        }}
                      >
                        {af}×
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="font-bold text-white mb-1.5">3D SPHERE &amp; RING GEOMETRY</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: 'standard', label: 'STANDARD', sub: '64×48 · 80-seg rings' },
                      { id: 'ultra', label: 'ULTRA', sub: '96×64 · 128-seg rings' }
                    ] as const).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateGfx({ geometryDetail: opt.id })}
                        className="px-2 py-1.5 rounded border text-center cursor-pointer transition"
                        style={{
                          borderColor: gfx.geometryDetail === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: gfx.geometryDetail === opt.id ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                        }}
                      >
                        <div className="font-bold text-white">{opt.label}</div>
                        <div className="text-[9px] text-zinc-400">{opt.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3D Viewport Frame Rate Cap (Smart Auto / 165 / 120 / 60 / 30 FPS) + Optional Auto-Idle */}
              <div className="p-3 rounded border bg-white/[0.02] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-white">3D VIEWPORT FRAME RATE CAP (ORRERY &amp; GALAXY)</div>
                  <div className="text-[9.5px] text-cyan-300/90">OBS Stream View (?stream=1) stays at max 60 FPS (or 30 CAP)</div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {([
                    { fps: 0 as const, label: 'AUTO', sub: '165→120→60→30 load ladder' },
                    { fps: 165 as const, label: '165 FPS', sub: 'Native full refresh' },
                    { fps: 120 as const, label: '120 FPS', sub: 'High-refresh cap' },
                    { fps: 60 as const, label: '60 FPS', sub: 'Locked 60 smooth' },
                    { fps: 30 as const, label: '30 FPS', sub: 'Stream GPU saver' }
                  ]).map(opt => (
                    <button
                      key={opt.fps}
                      type="button"
                      onClick={() => updateGfx({ targetFps: opt.fps })}
                      className="px-2 py-2 rounded border text-left cursor-pointer transition"
                      style={{
                        borderColor: gfx.targetFps === opt.fps ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                        background: gfx.targetFps === opt.fps ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                      }}
                    >
                      <div className="font-bold text-white">{opt.label}</div>
                      <div className="text-[9px] text-zinc-400 mt-0.5">{opt.sub}</div>
                    </button>
                  ))}
                </div>
                <ToggleRow
                  label="Auto-Idle 30 FPS Downshift (GPU Power Saver)"
                  desc="Coasts down to 30 FPS after ~4s with no mouse/camera movement (drops GPU clocks to idle) and wakes instantly on drag, zoom, jump, or Twitch command"
                  checked={gfx.autoIdleFps}
                  onChange={v => updateGfx({ autoIdleFps: v })}
                />
              </div>

              {/* Telemetry Plate Output Resolution & Supersampling */}
              <div className="p-3.5 rounded border bg-white/[0.02] space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white tracking-wider">TELEMETRY PLATE CAPTURE OUTPUT</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {([
                    { id: '1080p', label: '1920×1080 FULL HD (RECOMMENDED)', sub: 'Discord-safe (~1.5–2.5 MB) · supports 4× SSAA' },
                    { id: '4k', label: '3840×2160 TRUE 4K UHD', sub: 'Ultra archive detail (~7–14 MB; may exceed 10 MB Discord cap)' }
                  ] as { id: PlateOutputRes; label: string; sub: string }[]).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateGfx({ plateResolution: opt.id })}
                      className="p-2.5 rounded border text-left cursor-pointer transition"
                      style={{
                        borderColor: gfx.plateResolution === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                        background: gfx.plateResolution === opt.id ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                      }}
                    >
                      <div className="font-bold text-white">{opt.label}</div>
                      <div className="text-[10px] text-zinc-400 mt-0.5">{opt.sub}</div>
                    </button>
                  ))}
                </div>
                <ToggleRow
                  label="4K WebGL Supersampling (4× SSAA on 1080p Plates)"
                  desc="Renders 3D WebGL at 3840×2160 and downscales into 1920×1080 for cinema-grade anti-aliasing on rings & limbs"
                  checked={gfx.plate4kSupersampling}
                  onChange={v => updateGfx({ plate4kSupersampling: v })}
                />
              </div>
            </>
          )}

          {tab === 'general' && (
            <>
              <div>
                <label className="block font-bold text-white mb-1.5">ELITE DANGEROUS JOURNAL DIRECTORY</label>
                <input
                  value={draft.journalPath}
                  onChange={e => setDraft({ ...draft, journalPath: e.target.value })}
                  className="w-full px-3 py-2 rounded border bg-black text-white outline-none"
                  style={{ borderColor: 'var(--t-border-white)' }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(['crimson', 'amber', 'cyan'] as const).map(th => (
                  <button
                    key={th}
                    onClick={() => setDraft({ ...draft, theme: th })}
                    className="p-3 rounded border text-left cursor-pointer transition"
                    style={{
                      borderColor: draft.theme === th ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                      background: draft.theme === th ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.03)'
                    }}
                  >
                    <div className="font-bold text-white uppercase">{th === 'crimson' ? 'Crimson (B / R / W)' : th === 'amber' ? 'Amber HUD' : 'Cyan Telemetry'}</div>
                    <div className="text-zinc-400 mt-0.5">{th === 'crimson' ? 'Pitch black, red accent, white highlights' : th === 'amber' ? 'Classic Elite cockpit amber' : 'Deep-space cyan tactical'}</div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <ToggleRow
                  label="Uppercase System & Body Suffixes"
                  desc="Display D5-45 & 5 A instead of d5-45 & 5 a"
                  checked={draft.uppercaseSuffixes}
                  onChange={v => setDraft({ ...draft, uppercaseSuffixes: v })}
                />
                <ToggleRow
                  label="Ambient 3D Auto-Orbit Drift"
                  desc="Slow cinematic rotation on the Galactic Map"
                  checked={draft.autoOrbitDrift}
                  onChange={v => setDraft({ ...draft, autoOrbitDrift: v })}
                />
                <ToggleRow
                  label="Sci-Fi Boot Splash Screen"
                  desc="Show animated C.E.P.H.E.U.S. initialization sequence on launch"
                  checked={draft.showBootSplash}
                  onChange={v => setDraft({ ...draft, showBootSplash: v })}
                />
                <div className="flex items-center justify-between p-3 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div>
                    <div className="font-bold text-white">Stream Intro Sequence</div>
                    <div className="text-zinc-400 mt-0.5">Replay the C.E.P.H.E.U.S. boot splash live</div>
                  </div>
                  <button
                    onClick={() => { onClose(); onReplayBootSplash(); }}
                    className="px-3 py-1.5 rounded font-bold cursor-pointer text-white shrink-0"
                    style={{ background: 'var(--t-accent)' }}
                  >
                    ▶ REPLAY
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'archive' && (
            <>
              {/* Data Storage Directory Configuration */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-white">DATA STORAGE DIRECTORY</span>
                      {storageInfo && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border"
                          style={{
                            borderColor: storageInfo.isCustom ? 'rgba(56,189,248,0.45)' : 'var(--t-border-subtle)',
                            color: storageInfo.isCustom ? '#7dd3fc' : '#a1a1aa',
                            background: storageInfo.isCustom ? 'rgba(56,189,248,0.10)' : 'rgba(255,255,255,0.03)'
                          }}
                        >
                          {storageInfo.isCustom ? 'CUSTOM PATH' : 'DEFAULT'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Stores your SQLite archive (<code className="text-zinc-200">cepheus.db</code>
                      {storageInfo && storageInfo.databaseSizeBytes > 0
                        ? ` · ${(storageInfo.databaseSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                        : ''}
                      ), Atlas thumbnails (<code className="text-zinc-200">Snapshots\</code>), backups (<code className="text-zinc-200">Backups\</code>), and drop-in 3D ships (<code className="text-zinc-200">models\ships\</code>).
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await api.openStorageFolder();
                          if (!res.ok) setStorageFeedback({ ok: false, text: res.message || 'Could not open folder.' });
                        } catch (e: any) {
                          setStorageFeedback({ ok: false, text: e.message || 'Could not open folder.' });
                        }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border font-bold cursor-pointer text-white hover:bg-white/10"
                      style={{ borderColor: 'var(--t-border-white)' }}
                      title="Open active data storage directory in Windows Explorer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      OPEN FOLDER
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.openStorageFolder('snapshots').catch(() => {})}
                      className="px-2 py-1.5 rounded border text-[11px] font-bold cursor-pointer text-zinc-300 hover:bg-white/10"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Open Atlas Snapshots subfolder"
                    >
                      SNAPSHOTS
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.openStorageFolder('backups').catch(() => {})}
                      className="px-2 py-1.5 rounded border text-[11px] font-bold cursor-pointer text-zinc-300 hover:bg-white/10"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Open SQLite Backups subfolder"
                    >
                      BACKUPS
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.openStorageFolder('ships').catch(() => {})}
                      className="px-2 py-1.5 rounded border text-[11px] font-bold cursor-pointer text-zinc-300 hover:bg-white/10"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Open custom drop-in 3D Ship Models folder (models\\ships)"
                    >
                      SHIPS
                    </button>
                  </div>
                </div>

                {storageInfo && (
                  <div className="text-[11px] text-zinc-400 break-all">
                    ACTIVE NOW: <code className="text-zinc-200">{storageInfo.currentDirectory}</code>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <input
                    value={storageDirInput}
                    onChange={e => setStorageDirInput(e.target.value)}
                    placeholder={storageInfo?.defaultDirectory ?? 'e.g. D:\\CepheusData'}
                    className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded border bg-black text-white outline-none font-mono text-[11px]"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                  />
                  {storageInfo?.canBrowse && (
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={async () => {
                        try {
                          const res = await api.pickStorageFolder();
                          if (res.selectedPath) setStorageDirInput(res.selectedPath);
                        } catch { /* ignore cancel */ }
                      }}
                      className="px-3 py-1.5 rounded border font-bold cursor-pointer text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      BROWSE...
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={storageBusy || !storageDirInput.trim()}
                    onClick={async () => {
                      setStorageBusy(true);
                      setStorageFeedback({ ok: true, text: storageCopyExisting ? 'Copying database & files safely to target folder...' : 'Updating data directory...' });
                      try {
                        const res = await api.setStorageDirectory(storageDirInput.trim(), storageCopyExisting);
                        setStorageFeedback({ ok: res.ok, text: res.message });
                        const refreshed = await api.getStorageInfo();
                        setStorageInfo(refreshed);
                        setStorageDirInput(refreshed.configuredDirectory);
                      } catch (e: any) {
                        setStorageFeedback({ ok: false, text: e.message || 'Failed to update data directory.' });
                      } finally {
                        setStorageBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded font-bold cursor-pointer text-white disabled:opacity-50"
                    style={{ background: 'var(--t-accent)' }}
                  >
                    {storageBusy ? 'APPLYING...' : 'APPLY DIRECTORY'}
                  </button>
                  {storageInfo?.isCustom && (
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={async () => {
                        setStorageBusy(true);
                        try {
                          const res = await api.resetStorageDirectory();
                          setStorageFeedback({ ok: res.ok, text: res.message });
                          const refreshed = await api.getStorageInfo();
                          setStorageInfo(refreshed);
                          setStorageDirInput(refreshed.configuredDirectory);
                        } catch (e: any) {
                          setStorageFeedback({ ok: false, text: e.message || 'Failed to reset directory.' });
                        } finally {
                          setStorageBusy(false);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded border font-bold cursor-pointer text-zinc-300 hover:bg-white/10 disabled:opacity-50"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    >
                      RESET DEFAULT
                    </button>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={storageCopyExisting}
                    onChange={e => setStorageCopyExisting(e.target.checked)}
                    className="accent-red-500"
                  />
                  <span>Copy existing database, snapshots, backups &amp; custom ship models safely into the new folder (existing files are never deleted)</span>
                </label>

                {storageInfo?.restartRequired && (
                  <div className="px-3 py-2 rounded border text-[11px] text-amber-200 bg-amber-500/10" style={{ borderColor: 'rgba(245,158,11,0.45)' }}>
                    <strong>Restart required:</strong> C.E.P.H.E.U.S. will load from <code className="text-white">{storageInfo.configuredDirectory}</code> on next launch.
                  </div>
                )}

                {storageFeedback && (
                  <div className={`text-[11px] break-all ${storageFeedback.ok ? 'text-emerald-300' : 'text-red-400'}`}>
                    {storageFeedback.text}
                  </div>
                )}
              </div>

              {/* SQLite Archive Actions */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white">LOCAL CARTOGRAPHY DATABASE (SQLITE)</div>
                    <div className="text-zinc-400 mt-0.5">
                      {stats.totalSystems} systems · {stats.totalBodies} bodies · {stats.totalTerraformables} terraformables · {stats.totalBarycenters} barycenters · {stats.importedFilesCount} log files
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleImport(false)}
                      disabled={importing || importProgress.isImporting}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded font-bold cursor-pointer text-white disabled:opacity-50"
                      style={{ background: 'var(--t-accent)' }}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${importing || importProgress.isImporting ? 'animate-spin' : ''}`} />
                      IMPORT NEW LOGS
                    </button>
                    <button
                      onClick={() => handleImport(true)}
                      disabled={importing || importProgress.isImporting}
                      className="px-3 py-1.5 rounded border font-bold cursor-pointer text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      REBUILD DB
                    </button>
                  </div>
                </div>
                {importProgress.isImporting && (
                  <div className="text-emerald-300">
                    Importing {importProgress.currentFile} ({importProgress.processedFiles}/{importProgress.totalFiles}) — {importProgress.eventsProcessed.toLocaleString()} events...
                  </div>
                )}

                <div className="pt-3 border-t space-y-1.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="text-zinc-300 font-bold">MERGE OLDER BACKUP JOURNAL FOLDER (NON-DESTRUCTIVE)</div>
                  <div className="flex gap-2">
                    <input
                      value={backupFolder}
                      onChange={e => setBackupFolder(e.target.value)}
                      placeholder="e.g. D:\Backups\EliteJournals"
                      className="flex-1 px-2.5 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                    <button
                      onClick={handleImportBackupFolder}
                      className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-white"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      MERGE FOLDER
                    </button>
                  </div>
                  {backupStatus && <div className="text-emerald-300">{backupStatus}</div>}
                </div>

                {/* One-Click Online SQLite Backup & Discoveries CSV Export */}
                <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-zinc-200 font-bold">ARCHIVE BACKUP &amp; PORTABLE CSV EXPORT</div>
                      <div className="text-[11px] text-zinc-400">
                        Creates a safe online SQLite snapshot (<code className="text-white">{storageInfo?.backupsDirectory ?? '%LOCALAPPDATA%\\Cepheus\\Backups'}</code>) or exports all systems &amp; discoveries to CSV.
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          setArchiveExportStatus('Creating safe online SQLite backup...');
                          try {
                            const res = await api.backupArchive();
                            setArchiveExportStatus(res.message);
                          } catch (e: any) {
                            setArchiveExportStatus(`Backup error: ${e.message}`);
                          }
                        }}
                        className="px-3 py-1.5 rounded font-bold cursor-pointer text-white"
                        style={{ background: 'var(--t-accent)' }}
                      >
                        BACKUP SQLITE DB
                      </button>
                      <a
                        href="/api/archive/export-csv"
                        download
                        className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-emerald-300"
                        style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                      >
                        EXPORT DISCOVERIES (CSV)
                      </a>
                    </div>
                  </div>
                  {archiveExportStatus && <div className="text-[11px] text-emerald-300 break-all">{archiveExportStatus}</div>}
                </div>

                {/* Database Integrity & Incomplete System Audit */}
                <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-zinc-200 font-bold">STARTUP INTEGRITY &amp; COMPLETENESS AUDIT</div>
                      <div className="text-[11px] text-zinc-400">
                        {integrityReport
                          ? `${integrityReport.summary}${integrityReport.gapFillCompleted > 0 ? ` · ${integrityReport.gapFillCompleted} gap-filled from EDSM` : ''}`
                          : 'Checks SQLite B-tree health and finds systems missing bodies/coords.'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={integrityBusy}
                        onClick={async () => {
                          setIntegrityBusy(true);
                          setIntegrityFeedback('Running SQLite integrity & completeness check...');
                          try {
                            const rep = await api.runIntegrityCheck(false);
                            setIntegrityFeedback(rep.summary);
                          } finally { setIntegrityBusy(false); }
                        }}
                        className="px-2.5 py-1 rounded border font-bold cursor-pointer hover:bg-white/10 text-white disabled:opacity-50"
                        style={{ borderColor: 'var(--t-border-white)' }}
                      >
                        RUN CHECK
                      </button>
                      <button
                        disabled={integrityBusy}
                        onClick={async () => {
                          setIntegrityBusy(true);
                          setIntegrityFeedback('Auditing & gap-filling incomplete systems from EDSM...');
                          try {
                            const rep = await api.runIntegrityCheck(true);
                            setIntegrityFeedback(`${rep.summary} · Gap-filled ${rep.gapFillCompleted} system(s).`);
                            await onRefreshBootstrap();
                          } finally { setIntegrityBusy(false); }
                        }}
                        className="px-2.5 py-1 rounded border font-bold cursor-pointer hover:bg-emerald-500/15 text-emerald-300 disabled:opacity-50"
                        style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                      >
                        GAP-FILL FROM EDSM
                      </button>
                    </div>
                  </div>
                  {integrityFeedback && <div className="text-[11px] text-sky-300">{integrityFeedback}</div>}
                </div>
              </div>
            </>
          )}

          {tab === 'director' && (
            <>
              {/* Dedicated Director Sub-Tab Selector: Automation Scripts vs Auto-Snap Filter vs Camera/Route/OBS */}
              <div className="flex flex-wrap items-center gap-2 pb-2 border-b" style={{ borderColor: 'var(--t-border-subtle)' }}>
                {[
                  {
                    id: 'rules',
                    label: `AUTOMATION SCRIPTS (${resolveDirectorRules(draft.autoDirector).filter(r => r.enabled).length} ACTIVE)`
                  },
                  {
                    id: 'autosnap',
                    label: (() => {
                      const pol = resolveAutoSnapPolicy(draft.autoDirector);
                      const cnt = AUTO_SNAP_CATEGORIES.filter(c => pol[c.key] !== 'off').length;
                      return `AUTO-SNAP FILTER (${pol.enabled ? `${cnt} ON` : 'OFF'})`;
                    })()
                  },
                  {
                    id: 'camera',
                    label: 'CAMERA, DSS ROUTE & OBS'
                  }
                ].map(sub => {
                  const active = directorSubTab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setDirectorSubTab(sub.id as 'rules' | 'autosnap' | 'camera')}
                      className="px-3 py-1.5 rounded font-bold cursor-pointer border transition"
                      style={{
                        borderColor: active ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                        background: active ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.03)',
                        color: active ? '#fff' : 'var(--t-muted)'
                      }}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>

              {directorSubTab === 'autosnap' && (
                <AutoSnapFilterEditor
                  policy={resolveAutoSnapPolicy(draft.autoDirector)}
                  onChangePolicy={nextPolicy =>
                    setDraft({
                      ...draft,
                      autoDirector: { ...draft.autoDirector, autoSnapPolicy: nextPolicy }
                    })
                  }
                />
              )}

              {directorSubTab === 'rules' && (
                <DirectorRulesEditor
                  enabled={draft.autoDirector.automationRulesEnabled ?? true}
                  rules={resolveDirectorRules(draft.autoDirector)}
                  lastTrace={lastDirectorTrace}
                  onToggleEnabled={v =>
                    setDraft({
                      ...draft,
                      autoDirector: { ...draft.autoDirector, automationRulesEnabled: v }
                    })
                  }
                  onChangeRules={nextRules =>
                    setDraft({
                      ...draft,
                      autoDirector: { ...draft.autoDirector, automationRules: nextRules }
                    })
                  }
                  onTestRule={
                    onTestDirectorRule
                      ? rule => {
                          onTestDirectorRule(rule);
                        }
                      : undefined
                  }
                />
              )}

              {directorSubTab === 'camera' && (
              <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <ToggleRow
                  label="Auto-Zoom on FSD Jump"
                  desc="Zoom out on StartJump, fly into arrival system on FSDJump"
                  checked={draft.autoDirector.autoZoomOnFsd}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoZoomOnFsd: v } })}
                />
                <ToggleRow
                  label="Auto-Open System Map on Honk"
                  desc="Opens 3D Orrery after FSSDiscoveryScan (stays in Galaxy View if star-only)"
                  checked={draft.autoDirector.autoOpenSystemMapOnHonk}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoOpenSystemMapOnHonk: v } })}
                />
                <ToggleRow
                  label="Auto-Switch View on FSS Enter / Exit"
                  desc="Opens 3D Orrery in FSS (skips star-only systems) and returns to Galaxy once done if no valuable DSS targets remain"
                  checked={draft.autoDirector.autoSwitchOnFssMode ?? true}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoSwitchOnFssMode: v } })}
                />
                <ToggleRow
                  label="Hyperspace Jump Overlay"
                  desc="Animated witchspace warp tunnel & destination lock card"
                  checked={draft.autoDirector.showHyperspaceOverlay}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, showHyperspaceOverlay: v } })}
                />
                <ToggleRow
                  label="Live Exploration Alert Banners"
                  desc="Stream-ready callout banners for discoveries & DSS"
                  checked={draft.autoDirector.showLiveToasts}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, showLiveToasts: v } })}
                />
                <ToggleRow
                  label="Auto-Zoom on Deep-Space Proximity Alert"
                  desc="Briefly frames your ship and any nearby EDDN CMDR with an amber range vector"
                  checked={draft.autoDirector.autoZoomOnEddnProximity}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoZoomOnEddnProximity: v } })}
                />
              </div>

              {/* SCO-Aware DSS Route Planner Economics */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white">DSS ROUTE PLANNER &amp; LONG-HAUL ECONOMICS (SCO AUTO-DETECT)</div>
                <div className="text-zinc-400 text-[11px]">
                  Automatically reads your fitted FSD from <strong className="text-white">Loadout</strong> to detect whether <strong className="text-sky-300">SCO (Supercruise Overdrive)</strong> is installed, plots the shortest live 3D ephemeris DSS route, and demotes low-yield distant sub-systems.
                </div>
                <ToggleRow
                  label="Plot Suggested DSS Route in 3D Orrery"
                  desc="Draws numbered ① → ② → ③ optimal visit order from your ship's current position after FSS"
                  checked={draft.autoDirector.showSuggestedDssRoute ?? true}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, showSuggestedDssRoute: v } })}
                />
                <ToggleRow
                  label="Wait for Planet DSS Before Auto-Snapping Plates"
                  desc="Holds post-FSS Telemetry Plate captures until all recommended worlds on the DSS route are mapped (ignores rings) — avoids mid-survey camera interruptions and merges post-DSS Personal Record badges onto a single plate"
                  checked={draft.autoDirector.autoSnapWaitForPlanetDss ?? true}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoSnapWaitForPlanetDss: v } })}
                />
                <ToggleRow
                  label="Synthetic Astrophysics: Close-Binary &amp; Tidal Phenomena"
                  desc="Renders real first-principles Roche-lobe accretion disks &amp; streams, tidal teardrops, W UMa contact bridges, colliding-wind bow shocks, spider pulsar plumes &amp; evaporating hot-Jupiter tails in the 3D Orrery"
                  checked={draft.autoDirector.showAstrophysicalInteractions ?? true}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, showAstrophysicalInteractions: v } })}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[10px] text-zinc-400 mb-1">MAX NON-SCO HAUL THRESHOLD (LS)</label>
                    <input
                      type="number"
                      min={5000}
                      max={500000}
                      step={5000}
                      value={draft.autoDirector.maxNonScoHaulLs ?? 50000}
                      onChange={e => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, maxNonScoHaulLs: Number(e.target.value) || 50000 } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-zinc-400 mb-1">MIN LONG-HAUL YIELD (CR / MIN)</label>
                    <input
                      type="number"
                      min={50000}
                      max={5000000}
                      step={50000}
                      value={draft.autoDirector.minDssCreditsPerMinute ?? 400000}
                      onChange={e => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, minDssCreditsPerMinute: Number(e.target.value) || 400000 } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white">HYPERSPACE TRANSIT VISUAL STYLE</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'galaxy_vector', label: '3D Galaxy Jump Vector + Compact Banner (Recommended)' },
                    { id: 'tunnel', label: 'Full-Screen Witchspace Tunnel' }
                  ].map(opt => {
                    const curMode = draft.autoDirector.hyperspaceVisualMode ?? 'galaxy_vector';
                    return (
                      <button
                        key={opt.id}
                        onClick={() => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, hyperspaceVisualMode: opt.id as 'galaxy_vector' | 'tunnel' } })}
                        className="px-3 py-1.5 rounded border cursor-pointer font-bold"
                        style={{
                          borderColor: curMode === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: curMode === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                          color: curMode === opt.id ? '#fff' : 'var(--t-muted)'
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white">AUTO-FOCUS BODY ON FSS SCAN</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'off', label: 'Off (Manual)' },
                    { id: 'high_value', label: 'High-Value & Terraformables Only' },
                    { id: 'all', label: 'Every Scanned Body' }
                  ].map(opt => (
                    <button
                      key={opt.id}
                      onClick={() => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoFocusOnFssScan: opt.id as 'off' | 'high_value' | 'all' } })}
                      className="px-3 py-1.5 rounded border cursor-pointer font-bold"
                      style={{
                        borderColor: draft.autoDirector.autoFocusOnFssScan === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                        background: draft.autoDirector.autoFocusOnFssScan === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                        color: draft.autoDirector.autoFocusOnFssScan === opt.id ? '#fff' : 'var(--t-muted)'
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <span className="text-zinc-400">High-Value Dwell Hold:</span>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.5}
                    value={draft.autoDirector.highValueDwellSeconds}
                    onChange={e => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, highValueDwellSeconds: Number(e.target.value) } })}
                    className="accent-red-500"
                  />
                  <span className="text-white font-bold">{draft.autoDirector.highValueDwellSeconds}s</span>
                </div>
                <div className="pt-2 border-t" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <ToggleRow
                    label="Spot-Check Auto-Zoom (Close-Up Every Scanned World)"
                    desc="Smoothly zooms the 3D Orrery camera right onto the 3/4 sunlit face of every world you FSS scan and holds until the next scan for side-by-side spot checks (desktop view only; keeps OBS stream cinematic)"
                    checked={spotCheckZoom}
                    onChange={v => {
                      setSpotCheckZoom(v);
                      if (v && draft.autoDirector.autoFocusOnFssScan !== 'all') {
                        setDraft({ ...draft, autoDirector: { ...draft.autoDirector, autoFocusOnFssScan: 'all' } });
                      }
                    }}
                  />
                </div>
              </div>

              {/* Loading & Broadcast Transition Stinger */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-white flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--t-accent)' }} />
                    LOADING &amp; BROADCAST TRANSITION STINGER
                  </div>
                  {onTestStinger && (
                    <button
                      onClick={() => {
                        onClose();
                        onTestStinger();
                      }}
                      className="px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer hover:bg-white/10 text-white"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      ▶ PREVIEW STINGER
                    </button>
                  )}
                </div>
                <div className="text-zinc-400 text-[11px]">
                  Displays the animated octagonal <strong className="text-white">C.E.P.H.E.U.S. Mission Patch</strong> standby wipe during genuine loading delays (EDSM lookups, archive rebuilds, large system loads) — with a 180ms anti-flicker threshold so instant local clicks never flash.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'off', label: 'OFF', desc: 'Disable standby stinger' },
                    { id: 'loading_only', label: 'LOADING ONLY (REC)', desc: 'Only on slow loads (>180ms)' },
                    { id: 'all_transitions', label: 'LOADING + TAB WIPES', desc: 'Also wipes on view switches' }
                  ].map(opt => {
                    const cur = draft.autoDirector.loadingStingerMode ?? 'loading_only';
                    return (
                      <button
                        key={opt.id}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            autoDirector: {
                              ...draft.autoDirector,
                              loadingStingerMode: opt.id as 'off' | 'loading_only' | 'all_transitions'
                            }
                          })
                        }
                        className="p-2.5 rounded border text-left cursor-pointer transition"
                        style={{
                          borderColor: cur === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: cur === opt.id ? 'var(--t-accent-soft)' : 'transparent'
                        }}
                      >
                        <div className="font-bold text-xs text-white">{opt.label}</div>
                        <div className="text-[10px] text-zinc-400 mt-0.5">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* OBS Studio / Streaming Browser Source URLs */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border)' }}>
                <div className="font-bold text-white flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Tv className="w-3.5 h-3.5" style={{ color: 'var(--t-accent)' }} />
                    STREAM MODE COCKPIT GAME PORTHOLE (16:9)
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-white/10 text-zinc-200 border border-white/20">
                    {draft.autoDirector.streamPortholeEnabled ? 'ACTIVE IN STREAM MODE' : 'DISABLED'}
                  </span>
                </div>
                <div className="text-zinc-400 text-[11px]">
                  Punches a sleek sci-fi 16:9 transparent viewport on <strong className="text-white">Galaxy &amp; System</strong> views in <strong className="text-white">Stream Mode</strong> so Elite Dangerous layered behind C.E.P.H.E.U.S. shines through. Automatically hides on <strong className="text-white">Archive, Ship &amp; Atlas</strong> so full-screen pages cleanly cover the game with zero overlap!
                </div>
                <ToggleRow
                  label="Enable Stream Mode Cockpit Porthole (Galaxy & System)"
                  desc="Displays a framed 16:9 transparent game cutout on Galaxy & System views in Stream Mode (?stream=1)"
                  checked={draft.autoDirector.streamPortholeEnabled ?? false}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, streamPortholeEnabled: v } })}
                />
                <ToggleRow
                  label="Showcase Captured Telemetry Plates on Stream View"
                  desc="Temporarily displays a 10s telemetry plate preview on OBS (?stream=1) whenever the desktop app captures a snapshot (OBS itself never takes duplicate snapshots)"
                  checked={draft.autoDirector.showSnapshotShowcaseOnStream ?? true}
                  onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, showSnapshotShowcaseOnStream: v } })}
                />
                {(draft.autoDirector.showSnapshotShowcaseOnStream ?? true) && (
                  <ToggleRow
                    label="Full-Screen Telemetry Plate Showcase (OBS)"
                    desc="Displays the captured telemetry plate full-screen on OBS with a live 10s countdown (turn OFF for a compact corner card)"
                    checked={draft.autoDirector.streamSnapshotShowcaseFullscreen ?? true}
                    onChange={v => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, streamSnapshotShowcaseFullscreen: v } })}
                  />
                )}
                {(draft.autoDirector.streamPortholeEnabled ?? false) && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <div>
                      <div className="text-[10px] text-zinc-400 mb-1">CUTOUT MODE</div>
                      <div className="flex flex-col gap-1">
                        {[
                          { id: 'transparent', label: 'Transparent Alpha (OBS)' },
                          { id: 'chroma_green', label: 'Chroma Key (#00FF00)' }
                        ].map(opt => {
                          const cur = draft.autoDirector.streamPortholeMode ?? 'transparent';
                          return (
                            <button
                              key={opt.id}
                              onClick={() => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, streamPortholeMode: opt.id as 'transparent' | 'chroma_green' } })}
                              className="px-2 py-1 rounded border cursor-pointer font-bold text-left text-[11px]"
                              style={{
                                borderColor: cur === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                                background: cur === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                                color: cur === opt.id ? '#fff' : 'var(--t-muted)'
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-zinc-400 mb-1">CORNER POSITION</div>
                      <div className="grid grid-cols-2 gap-1">
                        {[
                          { id: 'top-left', label: 'TOP-L' },
                          { id: 'top-right', label: 'TOP-R' },
                          { id: 'bottom-left', label: 'BOT-L' },
                          { id: 'bottom-right', label: 'BOT-R' }
                        ].map(opt => {
                          const cur = draft.autoDirector.streamPortholePosition ?? 'bottom-left';
                          return (
                            <button
                              key={opt.id}
                              onClick={() => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, streamPortholePosition: opt.id as 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' } })}
                              className="px-2 py-1 rounded border cursor-pointer font-bold text-[11px]"
                              style={{
                                borderColor: cur === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                                background: cur === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                                color: cur === opt.id ? '#fff' : 'var(--t-muted)'
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-zinc-400 mb-1">PORTHOLE SIZE (16:9)</div>
                      <div className="flex flex-col gap-1">
                        {[
                          { id: 'sm', label: 'Compact (320×180)' },
                          { id: 'md', label: 'Medium (448×252)' },
                          { id: 'lg', label: 'Large (576×324)' }
                        ].map(opt => {
                          const cur = draft.autoDirector.streamPortholeSize ?? 'md';
                          return (
                            <button
                              key={opt.id}
                              onClick={() => setDraft({ ...draft, autoDirector: { ...draft.autoDirector, streamPortholeSize: opt.id as 'sm' | 'md' | 'lg' } })}
                              className="px-2 py-1 rounded border cursor-pointer font-bold text-left text-[11px]"
                              style={{
                                borderColor: cur === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                                background: cur === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                                color: cur === opt.id ? '#fff' : 'var(--t-muted)'
                              }}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* OBS Studio / Streaming Browser Source URLs */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border)' }}>
                <div className="font-bold text-white flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Tv className="w-3.5 h-3.5" style={{ color: 'var(--t-accent)' }} />
                    OBS BROWSER SOURCE URLS (LIVE STREAM OVERLAY)
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
                    LOCAL SERVER ONLINE
                  </span>
                </div>
                <div className="text-zinc-400 text-[11px]">
                  Paste the <strong className="text-white">Clean Stream Mode URL</strong> into an OBS Browser Source (<strong className="text-white">1920 × 1080</strong>, <strong className="text-white">60 FPS</strong>). It automatically hides the sidebar, boot splash, and settings gear in OBS without changing your desktop window!
                </div>
                <div className="space-y-2">
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-1">CLEAN STREAM OVERLAY URL (RECOMMENDED FOR OBS)</div>
                    <div className="flex gap-2">
                      <input
                        readOnly
                        value={obsStreamUrl}
                        onFocus={e => e.currentTarget.select()}
                        className="flex-1 px-2.5 py-1.5 rounded border bg-black text-emerald-300 font-bold outline-none"
                        style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                      />
                      <button
                        onClick={() => void handleCopyUrl(obsStreamUrl, 'obs')}
                        className="px-3 py-1.5 rounded font-bold cursor-pointer text-white shrink-0"
                        style={{ background: 'var(--t-accent)' }}
                      >
                        {copiedUrl === 'obs' ? 'COPIED ✓' : 'COPY URL'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-zinc-400 mb-1">FULL INTERACTIVE TERMINAL URL (SECOND MONITOR / DISCORD)</div>
                    <div className="flex gap-2">
                      <input
                        readOnly
                        value={resolvedOrigin}
                        onFocus={e => e.currentTarget.select()}
                        className="flex-1 px-2.5 py-1.5 rounded border bg-black text-white outline-none"
                        style={{ borderColor: 'var(--t-border-subtle)' }}
                      />
                      <button
                        onClick={() => void handleCopyUrl(resolvedOrigin, 'full')}
                        className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-white shrink-0"
                        style={{ borderColor: 'var(--t-border-white)' }}
                      >
                        {copiedUrl === 'full' ? 'COPIED ✓' : 'COPY URL'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Stream Overlay Simulator */}
              <div className="p-3.5 rounded border bg-white/[0.025] space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="font-bold text-white flex items-center gap-2">
                  <Sliders className="w-3.5 h-3.5" style={{ color: 'var(--t-accent)' }} />
                  STREAM OVERLAY &amp; AUDIO SIMULATOR
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['hyperspace_vector', '▶ 3D Hyperspace Vector'],
                    ['hyperspace_tunnel', '▶ Witchspace Tunnel'],
                    ['arrival', '▶ Arrival Drop'],
                    ['honk', '▶ FSS Honk'],
                    ['terraformable', '▶ Terraformable'],
                    ['earthlike', '▶ Earth-Like'],
                    ['dss', '▶ DSS + Efficiency'],
                    ['all_identified', '▶ All Identified'],
                    ['phenomenon', '▶ Stellar Phenomena'],
                    ['edsm_uplink', '▶ EDSM Uplink'],
                    ['proximity', '▶ Proximity Alert'],
                    ['snapshot_showcase', '▶ Plate Showcase (Stream)'],
                    ['touchdown', '▶ Surface Touchdown'],
                    ['glide', '▶ Orbital Glide'],
                    ['liftoff', '▶ Liftoff'],
                    ['srv', '▶ Deploy SRV'],
                    ['onfoot', '▶ On Foot EVA'],
                    ['jetcone', '▶ Neutron Supercharge'],
                    ['scooping', '▶ Fuel Scooping'],
                    ['heat', '▶ Heat Warning'],
                    ['hull', '▶ Hull Damage'],
                    ['sell_data', '▶ Sell Cartographics'],
                    ['station_orbital', '▶ Orbital Station'],
                    ['station_carrier', '▶ Fleet Carrier'],
                    ['station_planetary', '▶ Planetary Port'],
                    ['station_docked', '▶ Docked (All Ports)'],
                    ['transit', '▶ Transit · System Body (Type-10)'],
                    ['transit_short', '▶ Transit · Short 420 ls (1×)'],
                    ['transit_deep', '▶ Transit · Deep 48.5k ls (1×)']
                  ].map(([id, lbl]) => (
                    <button
                      key={id}
                      onClick={() => {
                        void api.simulate(id);
                        if (
                          id === 'hyperspace_vector' ||
                          id === 'hyperspace_tunnel' ||
                          id === 'proximity' ||
                          id === 'touchdown' ||
                          id === 'glide' ||
                          id === 'srv' ||
                          id === 'onfoot' ||
                          id === 'scooping' ||
                          id === 'station_orbital' ||
                          id === 'station_carrier' ||
                          id === 'station_planetary' ||
                          id === 'station_docked' ||
                          id === 'transit' ||
                          id === 'transit_short' ||
                          id === 'transit_deep'
                        ) {
                          onClose();
                        }
                      }}
                      className="px-2.5 py-1.5 rounded border hover:bg-white/10 cursor-pointer text-white"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              </>
              )}
            </>
          )}

          {tab === 'audio' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded border bg-white/[0.025]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <VolumeSlider
                  label="MASTER VOLUME"
                  value={draft.audio.masterVolume}
                  onChange={v => setDraft({ ...draft, audio: { ...draft.audio, masterVolume: v } })}
                />
                <VolumeSlider
                  label="AI VOICE VOLUME"
                  value={draft.audio.voiceVolume}
                  onChange={v => setDraft({ ...draft, audio: { ...draft.audio, voiceVolume: v } })}
                />
                <VolumeSlider
                  label="CHIME VOLUME"
                  value={draft.audio.chimeVolume}
                  onChange={v => setDraft({ ...draft, audio: { ...draft.audio, chimeVolume: v } })}
                />
              </div>

              <div className="space-y-3">
                {Array.from(new Set(AUDIO_EVENTS.map(e => e.group))).map(group => (
                  <div key={group} className="space-y-1.5">
                    <div className="text-[10px] font-bold tracking-[0.16em] text-zinc-400 uppercase px-1 pt-1">
                      {group}
                    </div>
                    {AUDIO_EVENTS.filter(e => e.group === group).map(ev => {
                      const cur = draft.audio.eventModes[ev.key] ?? 'chime';
                      return (
                        <div key={ev.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                          <span className="font-bold text-white">{ev.label}</span>
                          <div className="flex items-center gap-1.5">
                            {(ev.key === 'click' ? (['off', 'chime'] as const) : (['off', 'chime', 'voice'] as const)).map(mode => (
                              <button
                                key={mode}
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    audio: {
                                      ...draft.audio,
                                      eventModes: { ...draft.audio.eventModes, [ev.key]: mode }
                                    }
                                  })
                                }
                                className="px-2 py-0.5 rounded uppercase cursor-pointer font-bold"
                                style={{
                                  background: cur === mode ? 'var(--t-accent)' : 'rgba(255,255,255,0.06)',
                                  color: cur === mode ? '#fff' : 'var(--t-muted)'
                                }}
                              >
                                {mode === 'voice' ? 'AI Voice' : mode}
                              </button>
                            ))}
                            <button
                              onClick={() => audioEngine.triggerEvent(ev.key, draft.audio, cur === 'off' ? 'chime' : cur)}
                              className="p-1 rounded border hover:bg-white/10 cursor-pointer text-white"
                              style={{ borderColor: 'var(--t-border-subtle)' }}
                              title={`Test ${cur === 'voice' ? 'AI Voice' : 'Chime'}`}
                            >
                              <Play className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'edsm' && (
            <>
              {/* EDSM Section */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'var(--t-border)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-white tracking-widest">EDSM // ELITE DANGEROUS STAR MAP UPLINK</div>
                  <div
                    className={`px-2.5 py-1 rounded border text-[11px] font-bold flex flex-wrap items-center gap-2 tabular-nums ${
                      edsmIsLimited
                        ? 'bg-red-500/20 border-red-400/60 text-red-300'
                        : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    }`}
                  >
                    <span>EDSM: {edsmIsLimited ? `LIMITED · ↺${edsmCountdown}` : 'ACCEPTING'}</span>
                    <span className="text-[10px] opacity-85">
                      {edsmQueued > 0 ? `· ${edsmQueued} Queued` : ''}
                      {edsmRateLimit.hasServerHeader && edsmRateLimit.limit > 0
                        ? ` · Header ${edsmRateLimit.remaining}/${edsmRateLimit.limit}`
                        : ''}
                      {edsmRateLimit.lastRequestReason ? ` · Last: ${edsmRateLimit.lastRequestReason}` : ''}
                    </span>
                  </div>
                </div>
                <ToggleRow
                  label="Public EDSM Lookups (No API Key Required)"
                  desc="Checks plotted NavRoute waypoints & system first-discoverers on EDSM"
                  checked={draft.edsm.publicLookupsEnabled}
                  onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, publicLookupsEnabled: v } })}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ToggleRow
                    label="Auto-Trilaterate Unlocked Systems"
                    desc="Submits 3D anchor distances when encountering an Orange (coordsLocked: false) EDSM system"
                    checked={draft.edsm.autoTrilaterateUnlocked}
                    onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, autoTrilaterateUnlocked: v } })}
                  />
                  <ToggleRow
                    label="Auto-Pull More Anchors &amp; Retry"
                    desc="When still unlocked and rate limits allow (>15 left), pulls fresh locked anchors and retries once"
                    checked={draft.edsm.autoPullMoreAnchorsOnRetry}
                    onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, autoPullMoreAnchorsOnRetry: v } })}
                  />
                </div>
                <div className="text-[11px] text-zinc-400 px-2.5 py-1.5 rounded bg-black/40 border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <strong className="text-zinc-200">EDSM Lock Note:</strong> EDSM turns coordinates <span className="text-emerald-300 font-bold">Green (Locked)</span> once multiple independent confirmations verify them (typically a 2nd CMDR visiting). Brand-new solo deep-space finds remaining <span className="text-amber-300 font-bold">Orange</span> is normal — your jumps can help lock older Orange systems visited by others!
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ToggleRow
                    label="Auto-Sync & Upload Lingering Data on Startup"
                    desc="Uploads pending telemetry, checks EDSM status & auto-trilaterates on launch"
                    checked={draft.edsm.syncOnStartup}
                    onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, syncOnStartup: v } })}
                  />
                  <ToggleRow
                    label="Pre-Emptive System Arrival Check & Registration"
                    desc="On FSD entry: skips cached Green locks, registers unknown systems early & dumps full scans on departure"
                    checked={draft.edsm.preemptiveArrivalUpload}
                    onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, preemptiveArrivalUpload: v } })}
                  />
                  <ToggleRow
                    label="Show Confirmed-Locked EDSM Anchors on Map"
                    desc="Renders cyan diamond anchor beacons used for 3D trilateration"
                    checked={draft.edsm.showAnchorsOnMap}
                    onChange={v => setDraft({ ...draft, edsm: { ...draft.edsm, showAnchorsOnMap: v } })}
                  />
                </div>

                {/* Dynamic Confirmed-Locked EDSM Anchor Pool Controls */}
                <div className="p-3 rounded border bg-black/50 space-y-2.5" style={{ borderColor: 'rgba(34,211,238,0.35)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-cyan-300">⚓ CONFIRMED-LOCKED EDSM ANCHOR NETWORK</div>
                      <div className="text-[11px] text-zinc-400">
                        Cached in DB: <strong className="text-white">{edsmAnchors.length} / 100 max</strong> (galaxy-wide random scatter: {edsmAnchors.filter(a => a.isCanonical).length} canonical + {edsmAnchors.filter(a => !a.isCanonical).length} dynamic) · Showing <strong className="text-cyan-300">{displayedAnchorCount}</strong> on map
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-0.5">
                        Capped at 100 scattered galactic anchors. Set Display Radius to 0 for whole-galaxy sampling. Every cached anchor is confirmed via EDSM before use.
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <label className="text-[11px] text-zinc-300">Map Display Cap</label>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={draft.edsm.maxDisplayedAnchors ?? 8}
                        onChange={e => setDraft({ ...draft, edsm: { ...draft.edsm, maxDisplayedAnchors: Math.max(0, Math.min(40, Number(e.target.value) || 0)) } })}
                        className="w-16 px-2 py-0.5 rounded border bg-black text-white text-center font-bold outline-none"
                        style={{ borderColor: 'rgba(34,211,238,0.5)' }}
                        title="Maximum random anchors rendered on the 3D Galaxy Map (all up to 100 anchors remain cached in SQLite)"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <label className="text-[11px] text-zinc-300">Display Radius (Ly)</label>
                      <input
                        type="number"
                        min={0}
                        max={65000}
                        step={100}
                        value={draft.edsm.anchorDisplayRangeLy ?? 1500}
                        onChange={e => setDraft({ ...draft, edsm: { ...draft.edsm, anchorDisplayRangeLy: Math.max(0, Math.min(65000, Number(e.target.value) || 0)) } })}
                        className="w-20 px-2 py-0.5 rounded border bg-black text-white text-center font-bold outline-none"
                        style={{ borderColor: 'rgba(34,211,238,0.5)' }}
                        title="Display a random handful within this distance of your ship (0 = sample across entire Milky Way)"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border bg-white/[0.02]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <label className="text-[11px] text-zinc-300">Pull / Request</label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={draft.edsm.anchorPullCount}
                        onChange={e => setDraft({ ...draft, edsm: { ...draft.edsm, anchorPullCount: Math.max(1, Math.min(30, Number(e.target.value) || 8)) } })}
                        className="w-16 px-2 py-0.5 rounded border bg-black text-white text-center font-bold outline-none"
                        style={{ borderColor: 'rgba(34,211,238,0.5)' }}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={handlePullMoreAnchors}
                      disabled={pullingAnchors}
                      className="px-3 py-1 rounded border font-bold cursor-pointer hover:bg-cyan-500/15 text-cyan-300 disabled:opacity-50"
                      style={{ borderColor: 'rgba(34,211,238,0.5)' }}
                    >
                      {pullingAnchors ? 'QUERYING EDSM...' : `⚓ PULL +${draft.edsm.anchorPullCount} RANDOM LOCKED ANCHORS`}
                    </button>
                    <button
                      onClick={handleClearDynamicAnchors}
                      className="px-2.5 py-1 rounded border font-bold cursor-pointer hover:bg-white/10 text-zinc-400 hover:text-white"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    >
                      RESET DYNAMIC POOL
                    </button>
                  </div>
                  {anchorStatus && <div className="text-[11px] text-cyan-300">{anchorStatus}</div>}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">EDSM COMMANDER NAME</label>
                    <input
                      value={draft.edsm.commanderName}
                      onChange={e => setDraft({ ...draft, edsm: { ...draft.edsm, commanderName: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      EDSM API KEY {hasEdsmApiKey && <span className="text-emerald-400">(SAVED)</span>}
                    </label>
                    <input
                      type="password"
                      placeholder="Paste your EDSM API key..."
                      value={draft.edsm.apiKey}
                      onChange={e => setDraft({ ...draft, edsm: { ...draft.edsm, apiKey: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    />
                  </div>
                </div>

                <div>
                  <div className="text-zinc-400 mb-1.5">CARTOGRAPHY UPLINK TIMING (AUTO-LOCKS COORDS &amp; DISCOVERIES)</div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'off', label: 'Off (Read-Only)' },
                      { id: 'realtime', label: 'Real-Time Live Stream' },
                      { id: 'departure', label: 'On System Departure (StartJump)' }
                    ].map(opt => (
                      <button
                        key={opt.id}
                        onClick={() => setDraft({ ...draft, edsm: { ...draft.edsm, uplinkMode: opt.id as 'off' | 'realtime' | 'departure' } })}
                        className="px-3 py-1.5 rounded border cursor-pointer font-bold"
                        style={{
                          borderColor: draft.edsm.uplinkMode === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                          background: draft.edsm.uplinkMode === opt.id ? 'var(--t-accent-soft)' : 'transparent',
                          color: draft.edsm.uplinkMode === opt.id ? '#fff' : 'var(--t-muted)'
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={handleTestEdsm}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-white"
                    style={{ borderColor: 'var(--t-border-white)' }}
                  >
                    TEST EDSM KEY
                  </button>
                  <button
                    onClick={handleUplinkNow}
                    className="px-3 py-1.5 rounded font-bold cursor-pointer text-white"
                    style={{ background: 'var(--t-accent)' }}
                  >
                    UPLINK QUEUE NOW ({stats.pendingEdsmUplinks})
                  </button>
                  <button
                    onClick={handleBulkUplinkArchive}
                    disabled={edsmBulkProgress.isRunning}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-amber-300 disabled:opacity-50"
                    style={{ borderColor: 'rgba(251,191,36,0.5)' }}
                    title="Uploads all historical journal logs in safe 100-event batches, then verifies Green/Orange lock status and selectively trilaterates any unlocked systems"
                  >
                    BULK UPLINK ARCHIVE TO EDSM
                  </button>
                  <button
                    onClick={handleSyncAllEdsm}
                    disabled={edsmBulkProgress.isRunning}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-emerald-300 disabled:opacity-50"
                    style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                    title="Batch-checks all local systems on EDSM (40/request) and selectively trilaterates Orange unlocked systems if Auto-Trilaterate is enabled"
                  >
                    VERIFY ALL SYSTEMS ({stats.totalSystems})
                  </button>
                  <button
                    onClick={handleRetrilaterateLegacy}
                    disabled={edsmBulkProgress.isRunning}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-cyan-500/15 text-cyan-300 disabled:opacity-50"
                    style={{ borderColor: 'rgba(34,211,238,0.45)' }}
                    title="Upgrades legacy ◆LOCAL and unlocked systems using the new iterative zero-drift 3D solver (skips already-Green ●LOCK and already zero-drift-locked systems; resumable if cancelled)"
                  >
                    ◎ RE-TRILATERATE LEGACY
                  </button>
                  <button
                    onClick={handleImportEdsmLogs}
                    disabled={edsmBulkProgress.isRunning}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-sky-300 disabled:opacity-50"
                    style={{ borderColor: 'rgba(56,189,248,0.45)' }}
                  >
                    PULL HISTORICAL EDSM LOGS
                  </button>
                </div>

                {/* Smart Rate-Limited EDSM Bulk Pipeline Progress */}
                {(edsmBulkProgress.isRunning || edsmBulkProgress.phase !== 'Idle') && (
                  <div className="p-3 rounded border bg-black/60 space-y-2" style={{ borderColor: 'var(--t-border-subtle)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            edsmBulkProgress.phase === 'Completed'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : edsmBulkProgress.phase === 'Error' || edsmBulkProgress.phase === 'Cancelled'
                                ? 'bg-red-500/20 text-red-300'
                                : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {edsmBulkProgress.phase}
                        </span>
                        <span className="text-zinc-200">{edsmBulkProgress.message}</span>
                      </div>
                      {edsmBulkProgress.isRunning && (
                        <button
                          onClick={handleCancelEdsmBulk}
                          className="px-2 py-0.5 rounded border border-red-500/50 text-red-300 hover:bg-red-500/15 cursor-pointer font-bold shrink-0"
                        >
                          CANCEL
                        </button>
                      )}
                    </div>
                    {edsmBulkProgress.totalBatches > 0 && edsmBulkProgress.phase === 'Uploading' && (
                      <div className="w-full h-1.5 rounded-full overflow-hidden bg-white/15">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, Math.round((edsmBulkProgress.completedBatches / edsmBulkProgress.totalBatches) * 100))}%`,
                            background: 'linear-gradient(90deg, var(--t-accent), #ffffff)'
                          }}
                        />
                      </div>
                    )}
                    {edsmBulkProgress.totalSystemsToVerify > 0 && edsmBulkProgress.phase === 'Verifying' && (
                      <div className="w-full h-1.5 rounded-full overflow-hidden bg-white/15">
                        <div
                          className="h-full transition-all duration-300 bg-emerald-400"
                          style={{
                            width: `${Math.min(100, Math.round((edsmBulkProgress.systemsVerified / edsmBulkProgress.totalSystemsToVerify) * 100))}%`
                          }}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3 text-[11px] text-zinc-400">
                      {edsmBulkProgress.totalEvents > 0 && (
                        <span>Events: <strong className="text-white">{edsmBulkProgress.uploadedEvents.toLocaleString()}/{edsmBulkProgress.totalEvents.toLocaleString()}</strong></span>
                      )}
                      {edsmBulkProgress.totalSystemsToVerify > 0 && (
                        <span>Verified: <strong className="text-white">{edsmBulkProgress.systemsVerified}/{edsmBulkProgress.totalSystemsToVerify}</strong></span>
                      )}
                      {edsmBulkProgress.lockedCount > 0 && (
                        <span>Green Locked: <strong className="text-emerald-300">{edsmBulkProgress.lockedCount}</strong></span>
                      )}
                      {edsmBulkProgress.unlockedFound > 0 && (
                        <span>Orange Unlocked: <strong className="text-amber-300">{edsmBulkProgress.unlockedFound}</strong></span>
                      )}
                      <span>
                        EDSM Queue:{' '}
                        <strong className={edsmIsLimited ? 'text-red-300' : 'text-emerald-300'}>
                          {edsmIsLimited ? `LIMITED · ↺${edsmCountdown}` : 'ACCEPTING'}
                          {edsmQueued > 0 ? ` (${edsmQueued}Q)` : ''}
                        </strong>
                      </span>
                    </div>
                  </div>
                )}

                {edsmStatus && <div className="text-sky-300">{edsmStatus}</div>}
                {uplinkStatus && <div className="text-emerald-300">{uplinkStatus}</div>}
              </div>
            </>
          )}

          {tab === 'eddn' && (
            <>
              {/* EDDN Live Relay Listener & Schema-Compliant Transmitter */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'rgba(34,211,238,0.45)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-cyan-300 tracking-widest">EDDN // ELITE DANGEROUS DATA NETWORK (LIVE RELAY &amp; TX)</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${eddnStatus.listenerConnected ? 'bg-cyan-500/20 text-cyan-300' : 'bg-white/10 text-zinc-400'}`}>
                    {eddnStatus.statusMessage.toUpperCase()} · ↑{eddnStatus.txPerMinute}/M · ↓{eddnStatus.rxPerSecond >= 1 ? `${eddnStatus.rxPerSecond.toFixed(1)}/S` : `${eddnStatus.rxPerMinute}/M`}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  Streams live ZeroMQ exploration events from <code className="text-white">tcp://eddn.edcd.io:9500</code> (abandoning market/BGS spam), optionally gap-fills incomplete local systems from EDSM in real time, and transmits strictly <strong className="text-white">live</strong> sanitized scans to <code className="text-white">eddn.edcd.io:4430</code> so EDSM, Spansh, Inara &amp; EDAstro all receive your finds!
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ToggleRow
                    label="Listen to Live EDDN Relay (ZeroMQ)"
                    desc="Receives real-time exploration jumps & scans while dropping market noise"
                    checked={draft.eddn.listenEnabled}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, listenEnabled: v } })}
                  />
                  <ToggleRow
                    label="Transmit Live Scans & Jumps to EDDN"
                    desc="Broadcasts strictly live exploration events (never historical backfills)"
                    checked={draft.eddn.transmitEnabled}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, transmitEnabled: v } })}
                  />
                  <ToggleRow
                    label="Use EDDN Test Schema (Validation Mode)"
                    desc="Sends to /test schemas for safe testing before flipping to live production"
                    checked={draft.eddn.useTestSchema}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, useTestSchema: v } })}
                  />
                  <ToggleRow
                    label="Show Live EDDN Blips on 3D Galaxy Map"
                    desc="Displays ephemeral galactic pulse pings as CMDRs explore live"
                    checked={draft.eddn.showBlipsOnMap}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, showBlipsOnMap: v } })}
                  />
                  <ToggleRow
                    label='Show "Incoming Transmissions" Mini-Terminal'
                    desc="Lofi sci-fi subspace radio log tucked cleanly above the bottom bar"
                    checked={draft.eddn.showTransmissionsTerminal}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, showTransmissionsTerminal: v } })}
                  />
                  <ToggleRow
                    label="Real-Time Spansh Auto-Sync on Jump"
                    desc="Automatically pulls full-ephemeris Spansh/EDDN system data (exact Mean Anomaly, real barycenters, hotspots & signals) when jumping into an already-explored system. Local in-game scans always take priority"
                    checked={draft.eddn.autoSyncSpanshOnArrival ?? true}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, autoSyncSpanshOnArrival: v } })}
                  />
                  <ToggleRow
                    label="Spansh Sector Radar on 3D Galaxy Map (Dim Layer)"
                    desc="Progressively streams nearby explored systems from Spansh in concentric 500-star sonar waves (up to 5,000 cap) around your ship — or any past visited system you click on the Galaxy Map"
                    checked={draft.eddn.showSpanshSectorRadar ?? true}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, showSpanshSectorRadar: v } })}
                  />
                  <ToggleRow
                    label="3D Exploration Density Highways &amp; Hotspot Shells"
                    desc="Computes live 3D holographic traffic tunnels along high-density CMDR exploration corridors and translucent volumetric shells around heavily scanned nebula clusters"
                    checked={draft.eddn.showDensityTunnels ?? true}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, showDensityTunnels: v } })}
                  />
                  {(draft.eddn.showSpanshSectorRadar ?? true) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border bg-white/[0.02] text-xs mono" style={{ borderColor: 'var(--t-border-subtle)' }}>
                      <div>
                        <div className="text-white font-semibold">Sector Radar Render &amp; Sonar Sweep Radius</div>
                        <div className="text-[10px] text-zinc-400">Streams 500-star waves outward (up to 5,000 max per sweep); distant stars outside this sphere unload cleanly from GPU memory</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {[100, 250, 400, 1000].map(rad => (
                          <button
                            key={rad}
                            type="button"
                            onClick={() => setDraft({ ...draft, eddn: { ...draft.eddn, spanshSectorRadiusLy: rad } })}
                            className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer transition ${
                              (draft.eddn.spanshSectorRadiusLy ?? 250) === rad
                                ? 'bg-teal-500/25 border-teal-400 text-teal-200'
                                : 'bg-white/[0.03] border-white/15 text-zinc-400 hover:text-white'
                            }`}
                          >
                            {rad.toLocaleString()} Ly
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => void api.sweepSpanshRadar(draft.eddn.spanshSectorRadiusLy ?? 250)}
                          className="px-2.5 py-1 rounded border border-teal-400/50 bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 text-[10px] font-bold cursor-pointer transition"
                          title="Run an immediate background Spansh sector sweep around your ship's current position"
                        >
                          SWEEP NOW
                        </button>
                      </div>
                    </div>
                  )}
                  <ToggleRow
                    label="Passive EDDN Enrichment &amp; Startup Gap-Check"
                    desc="Runs a 1-time startup gap-check, then passively fills incomplete local systems straight from live EDDN scans (0 EDSM tokens) and only queries EDSM when FSSAllBodiesFound fires"
                    checked={draft.eddn.autoGapFillFromEdsm}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, autoGapFillFromEdsm: v } })}
                  />
                  <ToggleRow
                    label="Anonymize EDDN Uploader ID (SHA-256)"
                    desc="Hashes your CMDR name before attaching to EDDN transmit headers"
                    checked={draft.eddn.anonymizeUploaderId}
                    onChange={v => setDraft({ ...draft, eddn: { ...draft.eddn, anonymizeUploaderId: v } })}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-zinc-400">DEEP-SPACE NEARBY CMDR ALERT RADIUS (LY):</label>
                    <input
                      type="number"
                      min={50}
                      max={5000}
                      step={50}
                      value={draft.eddn.nearbyAlertRadiusLy}
                      onChange={e => setDraft({ ...draft, eddn: { ...draft.eddn, nearbyAlertRadiusLy: Math.max(50, Number(e.target.value) || 500) } })}
                      className="w-20 px-2 py-1 rounded border bg-black text-white text-center font-bold outline-none"
                      style={{ borderColor: 'rgba(34,211,238,0.45)' }}
                    />
                  </div>
                  <button
                    onClick={async () => {
                      await onSave(draft);
                      await api.reconnectEddn();
                    }}
                    className="px-3 py-1 rounded border font-bold cursor-pointer hover:bg-cyan-500/15 text-cyan-300"
                    style={{ borderColor: 'rgba(34,211,238,0.5)' }}
                  >
                    RECONNECT EDDN RELAY
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'discord' && (
            <>
              {/* Discord Rich Presence & Discovery Webhooks */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white tracking-widest">DISCORD // RICH PRESENCE &amp; DISCOVERY WEBHOOK</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${discordStatus.connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-zinc-400'}`}>
                    {discordStatus.message.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ToggleRow
                    label='Discord "Playing" Rich Presence'
                    desc="Shows current ship, distance from Sol & survey status on Discord"
                    checked={draft.discord.richPresenceEnabled}
                    onChange={v => setDraft({ ...draft, discord: { ...draft.discord, richPresenceEnabled: v } })}
                  />
                  <ToggleRow
                    label="Privacy: Hide Exact System Name"
                    desc="Displays 'Deep Space (X Ly from Sol)' to prevent stream-sniping"
                    checked={draft.discord.hideSystemName}
                    onChange={v => setDraft({ ...draft, discord: { ...draft.discord, hideSystemName: v } })}
                  />
                  <ToggleRow
                    label="Show Unsold Cartographics Value"
                    desc="Includes current unsold data total in Discord status"
                    checked={draft.discord.showUnsoldValue}
                    onChange={v => setDraft({ ...draft, discord: { ...draft.discord, showUnsoldValue: v } })}
                  />
                  <ToggleRow
                    label="Enable Discord Webhook Uplink"
                    desc="Master switch for automated Discord channel posts below"
                    checked={draft.discord.webhookEnabled}
                    onChange={v => setDraft({ ...draft, discord: { ...draft.discord, webhookEnabled: v } })}
                  />
                </div>

                {/* Granular Webhook Routing & Media-Channel Format */}
                <div className="p-3 rounded border bg-black/45 space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold tracking-wider text-white">WEBHOOK CONTENT &amp; MEDIA-CHANNEL FORMAT</span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/35">
                      {(draft.discord.webhookImageFormat ?? 'direct_image') === 'direct_image'
                        ? 'IMAGE-CHANNEL SAFE'
                        : 'RICH EMBED MODE'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Auto-Post Telemetry Plates (PNG)"
                      desc="Automatically uploads captured 1920×1080 Full HD notable & record plates"
                      checked={draft.discord.webhookAutoPostPlates ?? true}
                      onChange={v => setDraft({ ...draft, discord: { ...draft.discord, webhookAutoPostPlates: v } })}
                    />
                    <ToggleRow
                      label="Include Description / Caption"
                      desc="Adds body & discovery notes with images (turn OFF for pure PNG-only posts)"
                      checked={draft.discord.webhookIncludeDescription ?? true}
                      onChange={v => setDraft({ ...draft, discord: { ...draft.discord, webhookIncludeDescription: v } })}
                    />
                    <ToggleRow
                      label="Text-Only Discovery Alerts"
                      desc="Sends text embed on ELW, Black Hole & Stellar Phenomena (OFF for image-only channels)"
                      checked={draft.discord.webhookSendTextDiscoveries ?? false}
                      onChange={v => setDraft({ ...draft, discord: { ...draft.discord, webhookSendTextDiscoveries: v } })}
                    />
                    <ToggleRow
                      label="Text-Only Personal Record Alerts"
                      desc="Sends text embed when breaking a career galactic record"
                      checked={draft.discord.webhookSendTextRecords ?? false}
                      onChange={v => setDraft({ ...draft, discord: { ...draft.discord, webhookSendTextRecords: v } })}
                    />
                  </div>

                  <div>
                    <div className="text-[10px] text-zinc-400 mb-1.5">IMAGE POST FORMAT</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[
                        {
                          id: 'direct_image',
                          label: 'DIRECT IMAGE ATTACHMENT (RECOMMENDED)',
                          desc: 'Native Discord PNG + optional plain-text caption — built for media/image-only channels'
                        },
                        {
                          id: 'embed',
                          label: 'RICH CRIMSON EMBED CARD',
                          desc: 'Wraps the PNG inside a C.E.P.H.E.U.S. telemetry embed box'
                        }
                      ].map(opt => {
                        const cur = draft.discord.webhookImageFormat ?? 'direct_image';
                        return (
                          <button
                            key={opt.id}
                            onClick={() =>
                              setDraft({
                                ...draft,
                                discord: {
                                  ...draft.discord,
                                  webhookImageFormat: opt.id as 'direct_image' | 'embed'
                                }
                              })
                            }
                            className="p-2.5 rounded border text-left cursor-pointer transition"
                            style={{
                              borderColor: cur === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                              background: cur === opt.id ? 'var(--t-accent-soft)' : 'transparent'
                            }}
                          >
                            <div className="font-bold text-[11px] text-white">{opt.label}</div>
                            <div className="text-[10px] text-zinc-400 mt-0.5">{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">DISCORD APPLICATION ID (FROM DEV PORTAL)</label>
                    <input
                      value={draft.discord.applicationId}
                      placeholder="Create an app named 'C.E.P.H.E.U.S.' & paste ID"
                      onChange={e => setDraft({ ...draft, discord: { ...draft.discord, applicationId: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">DISCOVERY WEBHOOK URL (OPTIONAL)</label>
                    <input
                      type="password"
                      value={draft.discord.webhookUrl}
                      placeholder="https://discord.com/api/webhooks/..."
                      onChange={e => setDraft({ ...draft, discord: { ...draft.discord, webhookUrl: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={async () => {
                      await onSave(draft);
                      const res = await api.syncDiscord();
                      setDiscordFeedback(res.message);
                    }}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-white"
                    style={{ borderColor: 'var(--t-border-white)' }}
                  >
                    SYNC RICH PRESENCE NOW
                  </button>
                  <button
                    onClick={async () => {
                      const res = await api.testDiscordWebhook(draft.discord.webhookUrl, {
                        imageFormat: draft.discord.webhookImageFormat ?? 'direct_image',
                        includeDescription: draft.discord.webhookIncludeDescription ?? true,
                        autoPostPlates: draft.discord.webhookAutoPostPlates ?? true,
                        sendTextDiscoveries: draft.discord.webhookSendTextDiscoveries ?? false
                      });
                      setDiscordFeedback(res.message);
                    }}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-sky-300"
                    style={{ borderColor: 'rgba(56,189,248,0.45)' }}
                  >
                    TEST DISCORD WEBHOOK
                  </button>
                </div>
                {discordFeedback && <div className="text-sky-300">{discordFeedback}</div>}

                {/* Dual-Mode NASA / JPL Telemetry Plate Test Render Lab */}
                <div className="p-3 rounded border bg-black/50 space-y-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold tracking-wider text-white">
                        C.E.P.H.E.U.S. TELEMETRY PLATE // TEST RENDER LAB (1920×1080)
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        Preview exact Option A+B (Planets) &amp; Option C+B (Stars/Remnants) renders locally or dispatch a test plate straight to Discord.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'elw_planet', label: 'RINGED ELW', sub: 'Option A + B Scale' },
                        { id: 'gas_giant', label: 'OBLATE GIANT', sub: 'Option A + 6 Moons' },
                        { id: 'neutron_pulsar', label: 'NEUTRON PULSAR', sub: 'Option C + Twin Jets' },
                        { id: 'black_hole', label: 'KERR BLACK HOLE', sub: 'Option C + Sol Scale' }
                      ] as const
                    ).map(item => {
                      const active = testPlatePreview?.preset === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            const rendered = generateSampleTestPlate(item.id);
                            setTestPlatePreview({ preset: item.id, ...rendered });
                            setDiscordFeedback(`Rendered ${item.label} test plate (${rendered.fileName}).`);
                          }}
                          className="p-2 rounded border text-left cursor-pointer transition hover:bg-white/10"
                          style={{
                            borderColor: active ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                            background: active ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.02)'
                          }}
                        >
                          <div className="text-[10.5px] font-bold text-white">{item.label}</div>
                          <div className="text-[9.5px] text-zinc-400 mt-0.5">{item.sub}</div>
                        </button>
                      );
                    })}
                  </div>

                  {testPlatePreview && (
                    <div className="space-y-2 pt-1">
                      <div className="rounded overflow-hidden border border-white/15 bg-black">
                        <img
                          src={testPlatePreview.pngDataUrl}
                          alt={testPlatePreview.title}
                          className="w-full h-auto block"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] text-zinc-400">
                          {testPlatePreview.fileName} · 1920×1080 PNG
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <a
                            href={testPlatePreview.pngDataUrl}
                            download={testPlatePreview.fileName}
                            className="px-2.5 py-1 rounded border text-[10.5px] font-bold text-zinc-200 hover:bg-white/10 transition"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          >
                            SAVE PNG
                          </a>
                          <button
                            type="button"
                            disabled={postingTestPlate}
                            onClick={async () => {
                              setPostingTestPlate(true);
                              try {
                                const res = await api.testDiscordWebhook(draft.discord.webhookUrl, {
                                  imageFormat: draft.discord.webhookImageFormat ?? 'direct_image',
                                  includeDescription: draft.discord.webhookIncludeDescription ?? true,
                                  autoPostPlates: true,
                                  sendTextDiscoveries: draft.discord.webhookSendTextDiscoveries ?? false,
                                  imagePngBase64: testPlatePreview.pngDataUrl,
                                  title: testPlatePreview.title,
                                  headline: testPlatePreview.headline,
                                  description: testPlatePreview.whyInteresting,
                                  fileName: testPlatePreview.fileName
                                });
                                setDiscordFeedback(res.message);
                              } finally {
                                setPostingTestPlate(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded border text-[10.5px] font-bold text-emerald-300 cursor-pointer hover:bg-emerald-500/15 transition disabled:opacity-50"
                            style={{ borderColor: 'rgba(52,211,153,0.55)' }}
                          >
                            {postingTestPlate ? 'POSTING TO DISCORD...' : 'POST THIS TEST PLATE TO DISCORD'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {tab === 'twitch' && (
            <>
              {/* Live Twitch Chat Command Bus */}
              <div className="p-4 rounded border bg-white/[0.025] space-y-3" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white tracking-widest">TWITCH CHAT COMMAND BUS (LIVE IRC)</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${twitchStatus.connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-zinc-400'}`}>
                    {twitchStatus.message.toUpperCase()}
                  </span>
                </div>
                <div className="text-zinc-400 space-y-1 text-[11px]">
                  <div>
                    <strong className="text-zinc-200">Tabs &amp; Views:</strong>{' '}
                    <code className="text-white">!galaxy</code> · <code className="text-white">!system</code> / <code className="text-white">!sys [name]</code> · <code className="text-white">!archive [name]</code> · <code className="text-white">!search &lt;filter&gt;</code> · <code className="text-white">!ship</code> · <code className="text-white">!atlas</code> · <code className="text-white">!orrery</code> · <code className="text-white">!schematic</code> · <code className="text-white">!lineup</code> · <code className="text-white">!bodies</code> · <code className="text-white">!body &lt;id&gt;</code> · <code className="text-white">!latest [1..5]</code> · <code className="text-white">!replay</code>
                  </div>
                  <div>
                    <strong className="text-zinc-200">3D &amp; Telemetry:</strong>{' '}
                    <code className="text-white">!cam</code> · <code className="text-white">!scale</code> / <code className="text-white">!1:1</code> · <code className="text-white">!hz</code> · <code className="text-white">!astro</code> · <code className="text-white">!genesis</code> · <code className="text-white">!warp</code> · <code className="text-white">!cepheus</code> · <code className="text-white">!science</code> · <code className="text-white">!here</code> · <code className="text-white">!mission</code> · <code className="text-white">!suggest &lt;sys&gt;</code> · <code className="text-white">!route</code> · <code className="text-white">!next</code> · <code className="text-white">!fuel</code> · <code className="text-white">!terra</code> · <code className="text-white">!unsold</code> · <code className="text-white">!stats</code> · <code className="text-white">!records [cat]</code> · <code className="text-white">!edsm</code>
                  </div>
                  <div className="text-zinc-400">
                    Type <code className="text-white">!help</code> for the compact list, or <code className="text-cyan-300">!&lt;cmd&gt; --help</code> / <code className="text-cyan-300">!help &lt;cmd&gt;</code> for full descriptions. Leave Bot Username &amp; OAuth Token blank for read-only listening.
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <ToggleRow
                    label="Enable Twitch Chat Bot"
                    desc="Connect to Twitch IRC over TLS (port 6697)"
                    checked={draft.twitch.enabled}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, enabled: v } })}
                  />
                  <ToggleRow
                    label="Twitch Commands Only Control Stream View (?stream=1)"
                    desc="Viewers drive your OBS ?stream=1 browser source while your desktop Cepheus.exe window stays undisturbed for your own controls & snapshotting"
                    checked={draft.twitch.streamViewOnly ?? false}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, streamViewOnly: v } })}
                  />
                  <ToggleRow
                    label="Lock During Hyperspace"
                    desc="Ignore chat view commands while jumping"
                    checked={draft.twitch.lockDuringHyperspace}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, lockDuringHyperspace: v } })}
                  />
                  <ToggleRow
                    label="Announce System Arrival in Chat (Live Only)"
                    desc="Posts a copy-pasteable arrival message & !bodies hint on each FSDJump — automatically paused whenever your Twitch stream is offline"
                    checked={draft.twitch.announceSystemArrival ?? false}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, announceSystemArrival: v } })}
                  />
                  <ToggleRow
                    label="Allow External EDSM System Lookup (!sys)"
                    desc="If a viewer queries an unvisited system (e.g. !sys Sol), pull read-only telemetry from EDSM into the Archive Simulator (20s cooldown)"
                    checked={draft.twitch.allowEdsmSystemLookup ?? true}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, allowEdsmSystemLookup: v } })}
                  />
                  <ToggleRow
                    label="Auto-Spot Procedural Systems in Chat"
                    desc="Passively spots Elite procedural sector codes (e.g. Blo Aerb VU-G c10-12) in chat, opens Archive + Galactic Fix, and offers !yes to nominate a waypoint (30s cooldown)"
                    checked={draft.twitch.autoDetectProceduralSystemsInChat ?? true}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, autoDetectProceduralSystemsInChat: v } })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">TWITCH CHANNEL</label>
                    <input
                      value={draft.twitch.channel}
                      placeholder="404nyanfound"
                      onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, channel: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-white)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">BOT USERNAME (OPTIONAL)</label>
                    <input
                      value={draft.twitch.botUsername}
                      placeholder="Leave blank for read-only"
                      onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, botUsername: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">OAUTH TOKEN (OPTIONAL)</label>
                    <input
                      type="password"
                      value={draft.twitch.oAuthToken}
                      placeholder="oauth:..."
                      onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, oAuthToken: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">REFRESH TOKEN (FOR AUTO-REFRESH)</label>
                    <input
                      type="password"
                      value={draft.twitch.refreshToken ?? ''}
                      placeholder="Optional — auto-rotates 4hr access tokens"
                      onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, refreshToken: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">CLIENT ID (FOR AUTO-REFRESH)</label>
                    <input
                      value={draft.twitch.clientId ?? ''}
                      placeholder="Paste Client ID from TwitchTokenGenerator"
                      onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, clientId: e.target.value } })}
                      className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={async () => {
                      await onSave(draft);
                      const res = await api.refreshTwitchToken();
                      setTwitchFeedback(res.message);
                    }}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-purple-500/15 text-purple-300"
                    style={{ borderColor: 'rgba(192,132,252,0.45)' }}
                  >
                    REFRESH TWITCH TOKEN NOW
                  </button>
                  <button
                    onClick={async () => {
                      await onSave(draft);
                      const res = await api.reconnectTwitch();
                      setTwitchFeedback(res.message);
                    }}
                    className="px-3 py-1.5 rounded border font-bold cursor-pointer hover:bg-white/10 text-white"
                    style={{ borderColor: 'var(--t-border-white)' }}
                  >
                    RECONNECT TWITCH IRC
                  </button>
                </div>
                {twitchFeedback && <div className="text-[11px] text-purple-300">{twitchFeedback}</div>}

                {/* Viewer Turn-Taking Control Queue & Idle Timeout */}
                <div className="p-3 rounded border bg-purple-950/15 space-y-3" style={{ borderColor: 'rgba(192,132,252,0.35)' }}>
                  <ToggleRow
                    label="Viewer Turn-Taking Control Queue (Zero Combo Cooldown)"
                    desc="Camera & view commands grant one viewer active control at a time with zero cooldown between combo commands (!archive → !body → !1:1), handing off cleanly on idle timeout or !done. Info commands stay open for everyone."
                    checked={draft.twitch.turnQueueEnabled ?? true}
                    onChange={v => setDraft({ ...draft, twitch: { ...draft.twitch, turnQueueEnabled: v } })}
                  />

                  {(draft.twitch.turnQueueEnabled ?? true) ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-zinc-300 mb-1">
                            IDLE TIMEOUT (SEC) <span className="text-purple-300">*</span>
                          </label>
                          <input
                            type="number"
                            min={5}
                            max={300}
                            value={draft.twitch.turnIdleTimeoutSeconds ?? 20}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                twitch: {
                                  ...draft.twitch,
                                  turnIdleTimeoutSeconds: Math.max(5, Number(e.target.value) || 5)
                                }
                              })
                            }
                            className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'rgba(192,132,252,0.5)' }}
                          />
                          <div className="text-[10px] text-zinc-400 mt-1">Resets on each camera command (min 5s)</div>
                        </div>
                        <div>
                          <label className="block text-zinc-300 mb-1">MAX TURN LIMIT (SEC · 0 = UNLIMITED)</label>
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={draft.twitch.turnMaxSeconds ?? 60}
                            onChange={e => {
                              const nextMax = Math.max(0, Number(e.target.value) || 0);
                              const curIdle = draft.twitch.turnIdleTimeoutSeconds ?? 20;
                              setDraft({
                                ...draft,
                                twitch: {
                                  ...draft.twitch,
                                  turnMaxSeconds: nextMax,
                                  turnIdleTimeoutSeconds: nextMax === 0 ? Math.max(5, curIdle) : curIdle
                                }
                              });
                            }}
                            className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          />
                          <div className="text-[10px] text-zinc-400 mt-1">
                            {(draft.twitch.turnMaxSeconds ?? 60) === 0
                              ? 'Unlimited turn — Idle Timeout enforces handoff'
                              : `Hard turn cap (${draft.twitch.turnMaxSeconds ?? 60}s)`}
                          </div>
                        </div>
                        <div>
                          <label className="block text-zinc-300 mb-1">MAX QUEUE SIZE</label>
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={draft.twitch.maxQueueSize ?? 5}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                twitch: {
                                  ...draft.twitch,
                                  maxQueueSize: Math.max(1, Math.min(20, Number(e.target.value) || 1))
                                }
                              })
                            }
                            className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          />
                          <div className="text-[10px] text-zinc-400 mt-1">Max viewers waiting in FIFO queue</div>
                        </div>
                      </div>
                      <div className="text-[10.5px] text-purple-200/80">
                        Viewers can check <code className="text-white">!turn</code> or release early with <code className="text-white">!done</code> / <code className="text-white">!leave</code>. Broadcaster always overrides instantly.
                      </div>
                    </>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-zinc-400 mb-1">USER COOLDOWN (SECONDS)</label>
                        <input
                          type="number"
                          min={2}
                          max={120}
                          value={draft.twitch.commandCooldownSeconds}
                          onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, commandCooldownSeconds: Number(e.target.value) } })}
                          className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                          style={{ borderColor: 'var(--t-border-subtle)' }}
                        />
                      </div>
                      <div>
                        <label className="block text-zinc-400 mb-1">AUTO-RETURN TO SHIP (SECONDS)</label>
                        <input
                          type="number"
                          min={5}
                          max={120}
                          value={draft.twitch.autoReturnSeconds}
                          onChange={e => setDraft({ ...draft, twitch: { ...draft.twitch, autoReturnSeconds: Number(e.target.value) } })}
                          className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                          style={{ borderColor: 'var(--t-border-subtle)' }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: 'var(--t-border-subtle)', background: '#050507' }}>
          <button onClick={onClose} className="px-4 py-1.5 rounded border text-xs mono font-bold cursor-pointer hover:bg-white/10 text-zinc-300" style={{ borderColor: 'var(--t-border-subtle)' }}>
            CANCEL
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-1.5 rounded text-xs mono font-bold cursor-pointer text-white hover:brightness-110 disabled:opacity-50"
            style={{ background: 'var(--t-accent)', boxShadow: '0 0 16px var(--t-accent-glow)' }}
          >
            {saving ? 'SAVING...' : 'SAVE SETTINGS'}
          </button>
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{ label: string; desc: string; checked: boolean; onChange: (v: boolean) => void }> = ({ label, desc, checked, onChange }) => (
  <label className="flex items-start justify-between gap-3 p-3 rounded border bg-white/[0.02] cursor-pointer" style={{ borderColor: 'var(--t-border-subtle)' }}>
    <div>
      <div className="font-bold text-white">{label}</div>
      <div className="text-zinc-400 mt-0.5">{desc}</div>
    </div>
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-1 accent-red-500 w-4 h-4 shrink-0" />
  </label>
);

const VolumeSlider: React.FC<{ label: string; value: number; onChange: (v: number) => void }> = ({ label, value, onChange }) => (
  <div>
    <div className="flex justify-between mb-1">
      <span className="text-zinc-400">{label}</span>
      <span className="text-white font-bold">{Math.round(value * 100)}%</span>
    </div>
    <input
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={value}
      onChange={e => onChange(Number(e.target.value))}
      className="w-full accent-red-500"
    />
  </div>
);
