import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  Check,
  Compass,
  Copy,
  Download,
  Flag,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Wrench,
  X
} from 'lucide-react';
import { api } from '../api';
import { imageUrlToThumbnailWebpAsync } from '../utils/nasaPlateRenderer';
import {
  formatCredits,
  type CartoSnapshotRecord,
  type ExpeditionRecord,
  type ExplorationAtlasPayload,
  type GalacticRecordEntry
} from '../types';

interface ExplorationAtlasViewProps {
  atlas: ExplorationAtlasPayload;
  onJumpToRecord: (rec: GalacticRecordEntry) => void;
  onJumpToSnapshot: (snap: CartoSnapshotRecord) => void;
  onExportSnapshotFull: (snap: CartoSnapshotRecord) => void;
  onRepostSnapshotFullToDiscord: (snap: CartoSnapshotRecord) => void;
  onReplayExpedition: (exp: ExpeditionRecord) => void;
  onInspectSystemName: (systemName: string) => void;
  onRefreshAtlas: () => Promise<void>;
}

export const ExplorationAtlasView: React.FC<ExplorationAtlasViewProps> = ({
  atlas,
  onJumpToRecord,
  onJumpToSnapshot,
  onExportSnapshotFull,
  onRepostSnapshotFullToDiscord,
  onReplayExpedition,
  onInspectSystemName,
  onRefreshAtlas
}) => {
  const [subTab, setSubTab] = useState<'records' | 'survival' | 'expeditions' | 'photos'>('records');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'plates' | 'ingame'>('all');
  const [lightboxSnap, setLightboxSnap] = useState<CartoSnapshotRecord | null>(null);
  const [discordBusyId, setDiscordBusyId] = useState<number | null>(null);
  const [discordNotice, setDiscordNotice] = useState<string | null>(null);
  const [shrinkingProgress, setShrinkingProgress] = useState<string | null>(null);
  const [expName, setExpName] = useState('');
  const [expStart, setExpStart] = useState(new Date().toISOString().slice(0, 10));
  const [expEnd, setExpEnd] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [closeActiveOnCreate, setCloseActiveOnCreate] = useState(true);
  const [creatingExp, setCreatingExp] = useState(false);
  const [editingExpId, setEditingExpId] = useState<number | null>(null);
  const [editExpName, setEditExpName] = useState('');
  const [editExpStart, setEditExpStart] = useState('');
  const [editExpEnd, setEditExpEnd] = useState('');
  const [editExpNotes, setEditExpNotes] = useState('');
  const [savingExpId, setSavingExpId] = useState<number | null>(null);
  const [wpName, setWpName] = useState('');
  const [wpNotes, setWpNotes] = useState('');
  const [addingWp, setAddingWp] = useState(false);
  const [wpMsg, setWpMsg] = useState<string | null>(null);
  const [copiedWpId, setCopiedWpId] = useState<number | null>(null);

  const waypoints = atlas.missionWaypoints ?? [];
  const snapshots = atlas.snapshots ?? [];
  const loggedExpeditions = atlas.expeditions.filter(e => !e.isCareerSummary && e.id > 0);
  const careerArchiveExp = atlas.expeditions.find(e => e.isCareerSummary || e.id === 0) ?? null;
  const activeLoggedExpeditions = loggedExpeditions.filter(e => !e.endedAt);
  const completedLoggedExpeditions = loggedExpeditions.filter(e => Boolean(e.endedAt));
  const earliestLoggedExp = loggedExpeditions.length > 0
    ? loggedExpeditions.reduce((earliest, cur) =>
        new Date(cur.startedAt).getTime() < new Date(earliest.startedAt).getTime() ? cur : earliest
      )
    : null;
  const hasUnloggedPriorHistory = Boolean(
    careerArchiveExp &&
    earliestLoggedExp &&
    new Date(careerArchiveExp.startedAt).getTime() < new Date(earliestLoggedExp.startedAt).getTime() - 3_600_000
  );

  const toUtcStartIso = (dateStr: string) => `${dateStr}T00:00:00.000Z`;
  const toUtcEndIso = (dateStr: string) => `${dateStr}T23:59:59.999Z`;
  const isoToDateInput = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
  const formatExpDuration = (startedAt: string, endedAt: string | null) => {
    const startMs = new Date(startedAt).getTime();
    const endMs = endedAt ? new Date(endedAt).getTime() : Date.now();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '—';
    const days = Math.max(1, Math.ceil((Math.max(endMs, startMs) - startMs) / 86_400_000));
    return days === 1 ? '1 DAY' : `${days.toLocaleString()} DAYS`;
  };
  const legacyPngSnapshots = snapshots.filter(
    sn => sn.fileExists && sn.filePath.toLowerCase().endsWith('.png')
  );
  const pendingWpCount = waypoints.filter(w => w.status === 'Pending').length;

  const handleShrinkLegacyPngs = async () => {
    if (shrinkingProgress || legacyPngSnapshots.length === 0) return;
    let totalSaved = 0;
    let converted = 0;
    try {
      for (let i = 0; i < legacyPngSnapshots.length; i++) {
        const sn = legacyPngSnapshots[i];
        setShrinkingProgress(`SHRINKING ${i + 1} / ${legacyPngSnapshots.length}...`);
        try {
          const { dataUrl, width, height } = await imageUrlToThumbnailWebpAsync(
            `/api/snapshots/${sn.id}/image?t=${Date.now()}`,
            640,
            360,
            0.85
          );
          const res = await api.replaceSnapshotThumbnail(sn.id, {
            thumbnailWebpBase64: dataUrl,
            width,
            height
          });
          if (res.ok) {
            converted++;
            totalSaved += res.savedBytes;
          }
        } catch { }
      }
      await onRefreshAtlas();
      const mb = (totalSaved / (1024 * 1024)).toFixed(2);
      setDiscordNotice(
        `✓ Converted ${converted} legacy PNG plates to compact 640×360 WebP thumbnails — reclaimed ${mb} MB!`
      );
    } finally {
      setShrinkingProgress(null);
    }
  };

  const handleAddWaypoint = async () => {
    if (!wpName.trim()) return;
    setAddingWp(true);
    setWpMsg(null);
    try {
      const res = await api.addMissionWaypoint(wpName.trim(), wpNotes.trim(), 'CMDR', 'Accepted');
      setWpMsg(res.message);
      if (res.added) {
        setWpName('');
        setWpNotes('');
        await onRefreshAtlas();
      }
    } finally {
      setAddingWp(false);
    }
  };

  const handleCopyWp = async (id: number, name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      setCopiedWpId(id);
      window.setTimeout(() => setCopiedWpId(prev => (prev === id ? null : prev)), 1500);
    } catch { }
  };

  const handleCreateExpedition = async () => {
    if (!expName.trim() || !expStart) return;
    setCreatingExp(true);
    try {
      const startIso = toUtcStartIso(expStart);
      const endIso = expEnd ? toUtcEndIso(expEnd) : null;
      await api.createExpedition(
        expName.trim(),
        startIso,
        endIso,
        expNotes.trim(),
        !endIso && closeActiveOnCreate
      );
      setExpName('');
      setExpEnd('');
      setExpNotes('');
      await onRefreshAtlas();
    } finally {
      setCreatingExp(false);
    }
  };

  const handleBeginEditExpedition = (exp: ExpeditionRecord) => {
    setEditingExpId(exp.id);
    setEditExpName(exp.name);
    setEditExpStart(isoToDateInput(exp.startedAt));
    setEditExpEnd(isoToDateInput(exp.endedAt));
    setEditExpNotes(exp.notes ?? '');
  };

  const handleSaveEditExpedition = async (id: number) => {
    if (!editExpName.trim() || !editExpStart) return;
    setSavingExpId(id);
    try {
      await api.updateExpedition(
        id,
        editExpName.trim(),
        toUtcStartIso(editExpStart),
        editExpEnd ? toUtcEndIso(editExpEnd) : null,
        editExpNotes.trim()
      );
      setEditingExpId(null);
      await onRefreshAtlas();
    } finally {
      setSavingExpId(null);
    }
  };

  const handleCompleteOrReopenExpedition = async (exp: ExpeditionRecord, complete: boolean) => {
    if (exp.id <= 0) return;
    setSavingExpId(exp.id);
    try {
      await api.updateExpedition(
        exp.id,
        exp.name,
        exp.startedAt,
        complete ? new Date().toISOString() : null,
        exp.notes ?? ''
      );
      await onRefreshAtlas();
    } finally {
      setSavingExpId(null);
    }
  };

  const handlePrefillPriorSurvey = () => {
    if (!careerArchiveExp || !earliestLoggedExp) return;
    const firstDate = isoToDateInput(careerArchiveExp.startedAt);
    const earliestMs = new Date(earliestLoggedExp.startedAt).getTime();
    const dayBeforeDate = isoToDateInput(new Date(earliestMs - 86_400_000).toISOString());
    const safeEndDate = dayBeforeDate >= firstDate ? dayBeforeDate : firstDate;
    setExpName('Cepheid Horizon — Initial Survey');
    setExpStart(firstDate);
    setExpEnd(safeEndDate);
    setExpNotes(`Deep-space survey logged prior to ${earliestLoggedExp.name}.`);
  };

  const handleDeleteExpedition = async (id: number) => {
    if (id <= 0) return;
    if (editingExpId === id) setEditingExpId(null);
    await api.deleteExpedition(id);
    await onRefreshAtlas();
  };

  const u = atlas.unsold;

  return (
    <div className="absolute inset-0 z-30 overflow-y-auto t-scroll bg-black/97 p-5">
      <div className="max-w-7xl mx-auto space-y-5 text-xs mono">
        {/* UNSOLD CARTOGRAPHICS RISK BANNER */}
        <div className="hud-panel hud-cut p-5" style={{ borderColor: 'var(--t-accent)' }}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 font-bold tracking-[0.22em]" style={{ color: 'var(--t-accent)' }}>
                <AlertTriangle className="w-4 h-4" /> UNSOLD UNIVERSAL CARTOGRAPHICS LEDGER
              </div>
              <div className="text-3xl font-bold text-white mt-1">
                {formatCredits(u.unsoldEstimatedValue)}
              </div>
              <div className="text-zinc-400 mt-0.5">
                {u.lastSaleOrDeathAt
                  ? `Accumulated since ${new Date(u.lastSaleOrDeathAt).toLocaleDateString()} — protect hull integrity until docked!`
                  : 'Total estimated value across current archive (resets automatically upon SellExplorationData or ship destruction)'}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-[10px] text-zinc-400">SYSTEMS</div>
                <div className="text-base font-bold text-white mt-0.5">{u.unsoldSystemsCount}</div>
              </div>
              <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-[10px] text-zinc-400">BODIES</div>
                <div className="text-base font-bold text-white mt-0.5">{u.unsoldBodiesCount.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="text-[10px] text-zinc-400">TERRAFORMABLES</div>
                <div className="text-base font-bold text-sky-300 mt-0.5">{u.unsoldTerraformablesCount}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Tab Selector */}
        <div className="flex flex-wrap gap-1.5 border-b pb-2.5" style={{ borderColor: 'var(--t-border-subtle)' }}>
          {[
            { id: 'records', label: `GALACTIC RECORDS (${atlas.records.length})`, icon: Trophy },
            { id: 'survival', label: 'SURVIVAL & SYNTHESIS', icon: Wrench },
            { id: 'expeditions', label: `EXPEDITIONS & MISSIONS (${loggedExpeditions.length > 0 ? loggedExpeditions.length : atlas.expeditions.length}${pendingWpCount > 0 ? ` · ${pendingWpCount} NEW` : ''})`, icon: Flag },
            { id: 'photos', label: `PHOTO & TELEMETRY PLATES (${snapshots.length + atlas.screenshots.length})`, icon: Camera }
          ].map(t => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id as typeof subTab)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded font-bold cursor-pointer transition"
                style={{
                  background: active ? 'var(--t-accent)' : 'rgba(255,255,255,0.05)',
                  color: active ? '#fff' : 'var(--t-muted)'
                }}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: GALACTIC RECORDS (PERSONAL HALL OF FAME) */}
        {subTab === 'records' && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {atlas.records.map(rec => (
              <div
                key={rec.key}
                onClick={() => onJumpToRecord(rec)}
                className="hud-panel rounded p-4 cursor-pointer hover:brightness-125 transition space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold tracking-widest" style={{ color: 'var(--t-accent)' }}>{rec.title}</span>
                  <Compass className="w-3.5 h-3.5 text-zinc-400" />
                </div>
                <div className="text-xl font-bold text-white">{rec.valueDisplay}</div>
                <div className="text-zinc-300 truncate">{rec.bodyDisplayName || rec.systemDisplayName}</div>
                <div className="text-zinc-500 truncate">{rec.subtitle} · Click to fly camera →</div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 2: DEEP-SPACE SURVIVAL & SYNTHESIS READINESS */}
        {subTab === 'survival' && (
          <div className="space-y-4">
            {atlas.survival.lowCriticalMaterials.length > 0 && (
              <div className="p-3.5 rounded border border-amber-500/50 bg-amber-500/10 text-amber-200 flex items-center gap-2">
                <Sparkles className="w-4 h-4 shrink-0 text-amber-300" />
                <span>
                  <strong>LOW SYNTHESIS MATERIALS (&lt;10):</strong> {atlas.survival.lowCriticalMaterials.join(', ')} — scan landable rocky/icy bodies to restock!
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {atlas.survival.synthesisRecipes.map((r, i) => (
                <div key={`${r.name}-${r.tier}-${i}`} className="hud-panel rounded p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-white">{r.name}</div>
                      <div className="text-zinc-400">{r.tier} Grade</div>
                    </div>
                    <div
                      className={`text-xl font-bold px-2.5 py-1 rounded ${
                        r.craftableCount === 0
                          ? 'bg-red-500/20 text-red-400'
                          : r.craftableCount < 5
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      ×{r.craftableCount}
                    </div>
                  </div>
                  {r.limitingMaterials.length > 0 && (
                    <div className="text-[11px] text-zinc-400">
                      Bottleneck: {r.limitingMaterials.join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="hud-panel rounded p-4">
              <div className="font-bold text-white tracking-widest mb-2">RAW MATERIALS INVENTORY ({atlas.survival.rawMaterials.length})</div>
              <div className="white-rule mb-3" />
              <div className="flex flex-wrap gap-1.5">
                {atlas.survival.rawMaterials.length > 0 ? (
                  atlas.survival.rawMaterials.map(m => (
                    <span
                      key={m.name}
                      className="px-2 py-1 rounded border bg-white/[0.03] text-white"
                      style={{ borderColor: m.count < 10 ? 'rgba(245,158,11,0.5)' : 'var(--t-border-subtle)' }}
                    >
                      {m.displayName}: <strong className={m.count < 10 ? 'text-amber-300' : 'text-emerald-300'}>{m.count}</strong>
                    </span>
                  ))
                ) : (
                  <span className="text-zinc-400">No Materials inventory logged yet.</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: EXPEDITION LOGBOOK & MISSION WAYPOINT QUEUE */}
        {subTab === 'expeditions' && (
          <div className="space-y-4">
            {/* Mission Waypoint Queue (CMDR targets + Twitch !suggest nominations) */}
            <div className="hud-panel rounded p-4 space-y-3" style={{ borderColor: pendingWpCount > 0 ? 'rgba(56,189,248,0.55)' : undefined }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-white tracking-widest flex items-center gap-2">
                  <Compass className="w-4 h-4 text-sky-300" />
                  MISSION WAYPOINT QUEUE ({waypoints.filter(w => w.status !== 'Visited').length} ACTIVE)
                </div>
                <span className="text-[11px] text-zinc-400">
                  Viewers can nominate targets with <code className="text-white">!suggest &lt;system&gt;</code> or <code className="text-white">!yes</code> · Auto-completes on FSDJump!
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                <input
                  value={wpName}
                  onChange={e => setWpName(e.target.value)}
                  placeholder="Add destination system (e.g. Colonia or Blo Aerb ...)"
                  className="md:col-span-2 px-3 py-1.5 rounded border bg-black text-white outline-none"
                  style={{ borderColor: 'var(--t-border-white)' }}
                />
                <input
                  value={wpNotes}
                  onChange={e => setWpNotes(e.target.value)}
                  placeholder="Mission note / POI reason..."
                  className="md:col-span-2 px-3 py-1.5 rounded border bg-black text-white outline-none"
                  style={{ borderColor: 'var(--t-border-subtle)' }}
                />
                <button
                  onClick={() => void handleAddWaypoint()}
                  disabled={addingWp || !wpName.trim()}
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded font-bold text-white cursor-pointer disabled:opacity-40"
                  style={{ background: 'var(--t-accent)' }}
                >
                  <Plus className="w-3.5 h-3.5" /> ADD TARGET
                </button>
              </div>
              {wpMsg && <div className="text-[11px] text-sky-300">{wpMsg}</div>}

              {waypoints.length === 0 ? (
                <div className="text-zinc-500 text-[11px] py-1">
                  No mission waypoints queued yet. Add one above, or let viewers nominate destinations via Twitch chat!
                </div>
              ) : (
                <div className="space-y-1.5">
                  {waypoints.map(wp => {
                    const isPending = wp.status === 'Pending';
                    const isAccepted = wp.status === 'Accepted';
                    const isVisited = wp.status === 'Visited';
                    return (
                      <div
                        key={wp.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded border bg-white/[0.025]"
                        style={{
                          borderColor: isPending
                            ? 'rgba(251,191,36,0.5)'
                            : isAccepted
                              ? 'rgba(56,189,248,0.5)'
                              : 'rgba(52,211,153,0.35)',
                          opacity: isVisited ? 0.65 : 1
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                isPending
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : isAccepted
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'bg-emerald-500/20 text-emerald-300'
                              }`}
                            >
                              {isPending ? 'VIEWER NOMINATION' : isAccepted ? 'ACTIVE MISSION' : 'VISITED ✓'}
                            </span>
                            <span className="font-bold text-white">{wp.displayName}</span>
                            <span className="text-zinc-400 text-[11px]">by {wp.suggestedBy}</span>
                          </div>
                          {wp.notes && <div className="text-zinc-300 text-[11px] mt-0.5">{wp.notes}</div>}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {isPending && (
                            <button
                              onClick={async () => {
                                await api.updateMissionWaypointStatus(wp.id, 'Accepted');
                                await onRefreshAtlas();
                              }}
                              className="px-2 py-1 rounded font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 hover:bg-emerald-500/30 cursor-pointer flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> ACCEPT
                            </button>
                          )}
                          {isAccepted && (
                            <>
                              <button
                                onClick={() => void handleCopyWp(wp.id, wp.systemName)}
                                className="px-2 py-1 rounded border text-zinc-200 hover:bg-white/10 cursor-pointer flex items-center gap-1"
                                style={{ borderColor: 'var(--t-border-subtle)' }}
                                title="Copy exact system name to paste into Elite Dangerous Galaxy Map"
                              >
                                <Copy className="w-3 h-3" /> {copiedWpId === wp.id ? 'COPIED ✓' : 'COPY'}
                              </button>
                              <button
                                onClick={async () => {
                                  await api.updateMissionWaypointStatus(wp.id, 'Visited');
                                  await onRefreshAtlas();
                                }}
                                className="px-2 py-1 rounded border text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                                style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                              >
                                DONE ✓
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => onInspectSystemName(wp.systemName)}
                            className="px-2 py-1 rounded border text-sky-300 hover:bg-sky-500/15 cursor-pointer"
                            style={{ borderColor: 'rgba(56,189,248,0.45)' }}
                            title="Inspect system & Galactic Fix in Archive Simulator"
                          >
                            SIMULATE →
                          </button>
                          <button
                            onClick={async () => {
                              await api.deleteMissionWaypoint(wp.id);
                              await onRefreshAtlas();
                            }}
                            className="p-1.5 rounded border text-zinc-400 hover:text-red-400 cursor-pointer"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                            title={isPending ? 'Dismiss nomination' : 'Remove waypoint'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* CAREER EXPEDITION COUNTER SUMMARY */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <div className="hud-panel rounded p-3">
                <div className="text-[10px] text-zinc-400 tracking-widest">EXPEDITIONS LOGGED</div>
                <div className="text-xl font-bold text-white mt-0.5">{loggedExpeditions.length}</div>
                <div className="text-[10px] text-zinc-400 mt-0.5">
                  {activeLoggedExpeditions.length} ACTIVE · {completedLoggedExpeditions.length} COMPLETED
                </div>
              </div>
              <div className="hud-panel rounded p-3">
                <div className="text-[10px] text-zinc-400 tracking-widest">CAREER JUMPS</div>
                <div className="text-xl font-bold text-white mt-0.5">
                  {(careerArchiveExp?.jumpCount ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-zinc-400 mt-0.5">
                  {(careerArchiveExp?.systemsCount ?? 0).toLocaleString()} UNIQUE SYSTEMS
                </div>
              </div>
              <div className="hud-panel rounded p-3">
                <div className="text-[10px] text-zinc-400 tracking-widest">CAREER DISTANCE</div>
                <div className="text-xl font-bold mt-0.5" style={{ color: 'var(--t-accent)' }}>
                  {Math.round(careerArchiveExp?.totalDistanceLy ?? 0).toLocaleString()} Ly
                </div>
                <div className="text-[10px] text-zinc-400 mt-0.5">TOTAL HYPERSPACE LOG</div>
              </div>
              <div className="hud-panel rounded p-3">
                <div className="text-[10px] text-zinc-400 tracking-widest">CAREER CARTOGRAPHY</div>
                <div className="text-xl font-bold text-emerald-300 mt-0.5">
                  {formatCredits(careerArchiveExp?.estimatedValue ?? 0)}
                </div>
                <div className="text-[10px] text-sky-300 mt-0.5">
                  {(careerArchiveExp?.terraformablesFound ?? 0).toLocaleString()} TERRAFORMABLES
                </div>
              </div>
            </div>

            <div className="hud-panel rounded p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-white tracking-widest">LOG NEW EXPEDITION</div>
                <span className="text-[11px] text-zinc-400">
                  Leave End Date blank for an active mission, or set both dates to log a past expedition.
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-6 gap-2">
                <input
                  value={expName}
                  onChange={e => setExpName(e.target.value)}
                  placeholder="Expedition name (e.g. Colonia Ridge Survey)"
                  className="md:col-span-2 px-3 py-1.5 rounded border bg-black text-white outline-none"
                  style={{ borderColor: 'var(--t-border-white)' }}
                />
                <div className="flex flex-col gap-0.5">
                  <span className="text-[9px] text-zinc-500 tracking-wider">START DATE</span>
                  <input
                    type="date"
                    value={expStart}
                    onChange={e => setExpStart(e.target.value)}
                    className="px-2.5 py-1 rounded border bg-black text-white outline-none"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                  />
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[9px] text-zinc-500 tracking-wider">END DATE (OPTIONAL)</span>
                  <input
                    type="date"
                    value={expEnd}
                    onChange={e => setExpEnd(e.target.value)}
                    className="px-2.5 py-1 rounded border bg-black text-white outline-none"
                    style={{ borderColor: 'var(--t-border-subtle)' }}
                  />
                </div>
                <button
                  onClick={handleCreateExpedition}
                  disabled={creatingExp || !expName.trim() || !expStart}
                  className="md:col-span-2 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded font-bold text-white cursor-pointer disabled:opacity-40 self-end h-[32px]"
                  style={{ background: 'var(--t-accent)' }}
                >
                  <Plus className="w-3.5 h-3.5" /> {expEnd ? 'LOG PAST EXPEDITION' : 'START EXPEDITION'}
                </button>
              </div>
              <input
                value={expNotes}
                onChange={e => setExpNotes(e.target.value)}
                placeholder="Mission objective / expedition notes..."
                className="w-full px-3 py-1.5 rounded border bg-black text-white outline-none"
                style={{ borderColor: 'var(--t-border-subtle)' }}
              />
              {!expEnd && activeLoggedExpeditions.length > 0 && (
                <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={closeActiveOnCreate}
                    onChange={e => setCloseActiveOnCreate(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  Automatically mark current active expedition ({activeLoggedExpeditions.map(e => `"${e.name}"`).join(', ')}) as COMPLETED when starting this one
                </label>
              )}
            </div>

            {/* LOGGED EXPEDITIONS LIST */}
            <div className="space-y-3">
              {loggedExpeditions.map(exp => {
                const isActive = !exp.endedAt;
                const isEditing = editingExpId === exp.id;
                const isBusy = savingExpId === exp.id;
                const expNum = String(exp.expeditionNumber ?? 1).padStart(2, '0');

                return (
                  <div
                    key={exp.id}
                    className="hud-panel rounded p-4 space-y-3"
                    style={{ borderColor: isActive ? 'rgba(52,211,153,0.45)' : undefined }}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white tracking-widest">EDIT EXP-{expNum}</span>
                          <button
                            onClick={() => setEditingExpId(null)}
                            className="p-1 rounded border text-zinc-400 hover:text-white cursor-pointer"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                          <input
                            value={editExpName}
                            onChange={e => setEditExpName(e.target.value)}
                            className="md:col-span-2 px-3 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-white)' }}
                          />
                          <input
                            type="date"
                            value={editExpStart}
                            onChange={e => setEditExpStart(e.target.value)}
                            className="px-2.5 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          />
                          <input
                            type="date"
                            value={editExpEnd}
                            onChange={e => setEditExpEnd(e.target.value)}
                            placeholder="Active"
                            className="px-2.5 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={editExpNotes}
                            onChange={e => setEditExpNotes(e.target.value)}
                            placeholder="Expedition notes..."
                            className="flex-1 min-w-[200px] px-3 py-1.5 rounded border bg-black text-white outline-none"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          />
                          <button
                            onClick={() => void handleSaveEditExpedition(exp.id)}
                            disabled={isBusy || !editExpName.trim() || !editExpStart}
                            className="px-3 py-1.5 rounded font-bold text-white cursor-pointer disabled:opacity-40 flex items-center gap-1"
                            style={{ background: 'var(--t-accent)' }}
                          >
                            <Check className="w-3.5 h-3.5" /> SAVE
                          </button>
                          <button
                            onClick={() => setEditingExpId(null)}
                            className="px-3 py-1.5 rounded border text-zinc-300 hover:bg-white/10 cursor-pointer"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                          >
                            CANCEL
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="px-2 py-0.5 rounded font-bold text-[10px] tracking-wider"
                              style={{ background: 'var(--t-accent-soft)', color: 'var(--t-accent)' }}
                            >
                              EXP-{expNum}
                            </span>
                            <span className="text-base font-bold text-white">{exp.name}</span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isActive
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                                  : 'bg-white/10 text-zinc-300'
                              }`}
                            >
                              {isActive ? 'ACTIVE' : 'COMPLETED'}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300 text-[11px]">
                              {new Date(exp.startedAt).toLocaleDateString()} → {exp.endedAt ? new Date(exp.endedAt).toLocaleDateString() : 'PRESENT'} · {formatExpDuration(exp.startedAt, exp.endedAt)}
                            </span>
                          </div>
                          {exp.notes && <div className="text-zinc-400 mt-1">{exp.notes}</div>}
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <div><span className="text-zinc-400">JUMPS </span><strong className="text-white">{exp.jumpCount.toLocaleString()}</strong></div>
                          <div><span className="text-zinc-400">SYSTEMS </span><strong className="text-white">{exp.systemsCount.toLocaleString()}</strong></div>
                          <div><span className="text-zinc-400">DISTANCE </span><strong style={{ color: 'var(--t-accent)' }}>{Math.round(exp.totalDistanceLy).toLocaleString()} Ly</strong></div>
                          <div><span className="text-zinc-400">TERRA </span><strong className="text-sky-300">{exp.terraformablesFound.toLocaleString()}</strong></div>
                          <div><span className="text-zinc-400">VALUE </span><strong className="text-emerald-300">{formatCredits(exp.estimatedValue)}</strong></div>
                          {exp.jumpCount >= 2 && (
                            <button
                              onClick={() => onReplayExpedition(exp)}
                              className="flex items-center gap-1 px-2.5 py-1 rounded font-bold cursor-pointer bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 hover:bg-emerald-500/30 transition"
                              title={`Play 3D Galaxy Flight Recorder timelapse for "${exp.name}"`}
                            >
                              <Play className="w-3 h-3" /> REPLAY
                            </button>
                          )}
                          {isActive ? (
                            <button
                              onClick={() => void handleCompleteOrReopenExpedition(exp, true)}
                              disabled={isBusy}
                              className="flex items-center gap-1 px-2.5 py-1 rounded font-bold cursor-pointer bg-sky-500/15 text-sky-300 border border-sky-400/45 hover:bg-sky-500/25 transition disabled:opacity-40"
                              title="Mark this expedition as completed now"
                            >
                              <Check className="w-3 h-3" /> COMPLETE
                            </button>
                          ) : (
                            <button
                              onClick={() => void handleCompleteOrReopenExpedition(exp, false)}
                              disabled={isBusy}
                              className="flex items-center gap-1 px-2 py-1 rounded border text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-40"
                              style={{ borderColor: 'var(--t-border-subtle)' }}
                              title="Reopen this expedition as active"
                            >
                              <RotateCcw className="w-3 h-3" /> REOPEN
                            </button>
                          )}
                          <button
                            onClick={() => handleBeginEditExpedition(exp)}
                            className="p-1.5 rounded border text-zinc-400 hover:text-white cursor-pointer"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                            title="Edit expedition name, dates, or notes"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => void handleDeleteExpedition(exp.id)}
                            className="p-1.5 rounded border text-zinc-400 hover:text-red-400 cursor-pointer"
                            style={{ borderColor: 'var(--t-border-subtle)' }}
                            title="Delete expedition entry (jump logs are never deleted)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* ALWAYS-AVAILABLE LIFETIME FULL CAREER ARCHIVE CARD */}
              {careerArchiveExp && (
                <div
                  className="hud-panel rounded p-4 flex flex-wrap items-center justify-between gap-4 bg-white/[0.02]"
                  style={{ borderColor: 'var(--t-border-subtle)' }}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-bold text-[10px] tracking-wider flex items-center gap-1">
                        <Archive className="w-3 h-3" /> FULL CAREER
                      </span>
                      <span className="text-base font-bold text-white">{careerArchiveExp.name}</span>
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] text-zinc-400 text-[11px]">
                        {new Date(careerArchiveExp.startedAt).toLocaleDateString()} → PRESENT · {formatExpDuration(careerArchiveExp.startedAt, null)}
                      </span>
                    </div>
                    <div className="text-zinc-400 mt-1">{careerArchiveExp.notes}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div><span className="text-zinc-400">JUMPS </span><strong className="text-white">{careerArchiveExp.jumpCount.toLocaleString()}</strong></div>
                    <div><span className="text-zinc-400">SYSTEMS </span><strong className="text-white">{careerArchiveExp.systemsCount.toLocaleString()}</strong></div>
                    <div><span className="text-zinc-400">DISTANCE </span><strong style={{ color: 'var(--t-accent)' }}>{Math.round(careerArchiveExp.totalDistanceLy).toLocaleString()} Ly</strong></div>
                    <div><span className="text-zinc-400">TERRA </span><strong className="text-sky-300">{careerArchiveExp.terraformablesFound.toLocaleString()}</strong></div>
                    <div><span className="text-zinc-400">VALUE </span><strong className="text-emerald-300">{formatCredits(careerArchiveExp.estimatedValue)}</strong></div>
                    {hasUnloggedPriorHistory && (
                      <button
                        onClick={handlePrefillPriorSurvey}
                        className="flex items-center gap-1 px-2.5 py-1 rounded font-bold cursor-pointer bg-amber-500/15 text-amber-200 border border-amber-400/50 hover:bg-amber-500/25 transition"
                        title="Pre-fill the form above with your earlier jump history before your first logged expedition"
                      >
                        <Plus className="w-3 h-3" /> LOG PRIOR SURVEY
                      </button>
                    )}
                    {careerArchiveExp.jumpCount >= 2 && (
                      <button
                        onClick={() => onReplayExpedition(careerArchiveExp)}
                        className="flex items-center gap-1 px-2.5 py-1 rounded font-bold cursor-pointer bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 hover:bg-emerald-500/30 transition"
                        title="Play 3D Galaxy Flight Recorder timelapse across your entire career archive"
                      >
                        <Play className="w-3 h-3" /> REPLAY ALL
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: PHOTO ATLAS & NASA TELEMETRY PLATES GALLERY */}
        {subTab === 'photos' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'all', label: `ALL (${snapshots.length + atlas.screenshots.length})` },
                  { id: 'plates', label: `TELEMETRY PLATES (${snapshots.length})` },
                  { id: 'ingame', label: `IN-GAME F10 (${atlas.screenshots.length})` }
                ].map(opt => (
                  <button
                    key={opt.id}
                    onClick={() => setPhotoFilter(opt.id as typeof photoFilter)}
                    className="px-2.5 py-1 rounded font-bold cursor-pointer border transition"
                    style={{
                      borderColor: photoFilter === opt.id ? 'var(--t-accent)' : 'var(--t-border-subtle)',
                      background: photoFilter === opt.id ? 'var(--t-accent-soft)' : 'rgba(255,255,255,0.03)',
                      color: photoFilter === opt.id ? '#fff' : 'var(--t-muted)'
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {legacyPngSnapshots.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(shrinkingProgress)}
                    onClick={() => void handleShrinkLegacyPngs()}
                    className="px-2.5 py-1 rounded font-bold cursor-pointer border border-amber-400/55 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 transition disabled:opacity-50"
                    title="Convert existing full-size PNG snapshots in Snapshots/ to compact 640×360 WebP thumbnails to reclaim disk space"
                  >
                    {shrinkingProgress ?? `SHRINK ${legacyPngSnapshots.length} LEGACY PNGs → THUMBS`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void api.openPicturesFolder()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded font-bold cursor-pointer border border-emerald-400/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 transition"
                  title="Open Pictures\\CEPHEUS folder containing exported full-resolution PNG plates"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> PICTURES FOLDER
                </button>
              </div>
            </div>

            {discordNotice && (
              <div className="px-3 py-2 rounded border border-sky-400/50 bg-sky-500/10 text-sky-200 text-[11px]">
                {discordNotice}
              </div>
            )}

            {/* NASA-Style Deep Space Telemetry Plates */}
            {(photoFilter === 'all' || photoFilter === 'plates') && snapshots.length > 0 && (
              <div className="space-y-2">
                {photoFilter === 'all' && (
                  <div className="text-[11px] font-bold tracking-widest text-sky-300">
                    ◎ C.E.P.H.E.U.S. DEEP SPACE TELEMETRY PLATES ({snapshots.length})
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {snapshots.map(sn => (
                    <div key={sn.id} className="hud-panel rounded overflow-hidden flex flex-col">
                      {sn.fileExists ? (
                        <img
                          src={`/api/snapshots/${sn.id}/image`}
                          alt={sn.bodyDisplayName}
                          onClick={() => setLightboxSnap(sn)}
                          className="w-full aspect-video object-cover bg-black cursor-pointer hover:brightness-110 transition"
                          title="Click to open full-resolution Telemetry Plate"
                        />
                      ) : (
                        <div className="w-full aspect-video flex items-center justify-center bg-black text-zinc-500 text-xs">
                          Plate PNG moved/deleted
                        </div>
                      )}
                      <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-white truncate">{sn.bodyDisplayName}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${sn.isAutoCaptured ? 'bg-sky-500/20 text-sky-300' : 'bg-white/10 text-zinc-300'}`}>
                              {sn.isAutoCaptured ? 'AUTO' : 'MANUAL'}
                            </span>
                          </div>
                          <div className="text-zinc-400 text-[11px] mt-0.5 line-clamp-2">{sn.whyInteresting}</div>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-white/10">
                          <button
                            onClick={() => onJumpToSnapshot(sn)}
                            className="px-2 py-1 rounded border text-[10px] font-bold text-sky-300 hover:bg-sky-500/15 cursor-pointer"
                            style={{ borderColor: 'rgba(56,189,248,0.45)' }}
                          >
                            3D →
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => onExportSnapshotFull(sn)}
                              className="flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                              style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                              title="Re-render a fresh full-resolution lossless PNG in 3D Orrery and save to Pictures\\CEPHEUS"
                            >
                              <Download className="w-3 h-3" /> EXPORT PNG
                            </button>
                            <button
                              disabled={discordBusyId === sn.id}
                              onClick={async () => {
                                const isThumbOnly = sn.filePath.toLowerCase().endsWith('.webp');
                                if (isThumbOnly) {
                                  onRepostSnapshotFullToDiscord(sn);
                                  return;
                                }
                                setDiscordBusyId(sn.id);
                                setDiscordNotice(null);
                                try {
                                  const res = await api.postSnapshotToDiscord(sn.id);
                                  setDiscordNotice(res.message);
                                } finally {
                                  setDiscordBusyId(null);
                                }
                              }}
                              className="px-2 py-1 rounded border text-[10px] font-bold text-indigo-300 hover:bg-indigo-500/15 cursor-pointer disabled:opacity-40"
                              style={{ borderColor: 'rgba(129,140,248,0.45)' }}
                              title="Post full-resolution PNG to Discord (re-renders live in 3D Orrery if archived as thumbnail)"
                            >
                              {discordBusyId === sn.id ? 'SENDING...' : 'DISCORD'}
                            </button>
                            <button
                              onClick={async () => {
                                await api.deleteCartoSnapshot(sn.id);
                                if (lightboxSnap?.id === sn.id) setLightboxSnap(null);
                                await onRefreshAtlas();
                              }}
                              className="p-1 rounded border text-zinc-400 hover:text-red-400 cursor-pointer"
                              style={{ borderColor: 'var(--t-border-subtle)' }}
                              title="Delete Telemetry Plate"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* In-Game F10 Screenshots */}
            {(photoFilter === 'all' || photoFilter === 'ingame') && atlas.screenshots.length > 0 && (
              <div className="space-y-2">
                {photoFilter === 'all' && snapshots.length > 0 && (
                  <div className="text-[11px] font-bold tracking-widest text-zinc-300 pt-2">
                    IN-GAME F10 SCREENSHOTS ({atlas.screenshots.length})
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {atlas.screenshots.map(sc => (
                    <div key={sc.id} className="hud-panel rounded overflow-hidden">
                      {sc.fileExists ? (
                        <img
                          src={`/api/screenshots/${sc.id}/image`}
                          alt={sc.systemDisplayName}
                          className="w-full h-48 object-cover bg-black"
                        />
                      ) : (
                        <div className="w-full h-48 flex items-center justify-center bg-black text-zinc-500 text-xs">
                          Image moved/deleted ({sc.filePath})
                        </div>
                      )}
                      <div className="p-3">
                        <div className="font-bold text-white">{sc.systemDisplayName}</div>
                        <div className="text-zinc-400">{sc.bodyName || 'Deep Space'} · {new Date(sc.timestamp).toLocaleString()}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {((photoFilter === 'all' && snapshots.length === 0 && atlas.screenshots.length === 0) ||
              (photoFilter === 'plates' && snapshots.length === 0) ||
              (photoFilter === 'ingame' && atlas.screenshots.length === 0)) && (
              <div className="hud-panel rounded p-10 text-center text-zinc-400">
                No captures here yet. Scan a rare/outlier world in the 3D Orrery (or click <strong className="text-sky-300">PLATE</strong> on any body) to archive a Telemetry Plate, or press <strong>F10</strong> in-game!
              </div>
            )}

            {/* Full-Resolution Telemetry Plate Lightbox */}
            {lightboxSnap && (
              <div
                onClick={() => setLightboxSnap(null)}
                className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-6 cursor-pointer"
              >
                <div
                  onClick={e => e.stopPropagation()}
                  className="max-w-5xl w-full hud-panel rounded overflow-hidden space-y-2 p-3 cursor-default"
                >
                  <img
                    src={`/api/snapshots/${lightboxSnap.id}/image`}
                    alt={lightboxSnap.bodyDisplayName}
                    className="w-full rounded border border-white/15"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                    <span className="text-zinc-300">
                      <strong className="text-white">{lightboxSnap.bodyDisplayName}</strong> · {lightboxSnap.whyInteresting}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          const target = lightboxSnap;
                          setLightboxSnap(null);
                          onExportSnapshotFull(target);
                        }}
                        className="flex items-center gap-1 px-3 py-1 rounded border border-emerald-400/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer font-bold"
                        title="Render a fresh full-resolution lossless PNG and save directly into Pictures\\CEPHEUS"
                      >
                        <Download className="w-3.5 h-3.5" /> EXPORT FULL PNG → PICTURES
                      </button>
                      <button
                        onClick={() => setLightboxSnap(null)}
                        className="px-3 py-1 rounded border text-white hover:bg-white/10 cursor-pointer font-bold"
                        style={{ borderColor: 'var(--t-border-white)' }}
                      >
                        CLOSE ✕
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
