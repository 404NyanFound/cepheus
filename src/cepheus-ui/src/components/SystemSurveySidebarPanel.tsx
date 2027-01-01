import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  formatCredits,
  type BodyRecord,
  type LiveShipStatus,
  type ShipLoadoutSnapshot,
  type StationRecord
} from '../types';
import {
  formatTravelTime,
  planOptimalDssRoute
} from '../utils/dssRoutePlanner';
import {
  predictSystemEclipses,
  type EclipsePrediction
} from '../utils/cobraAstrodynamics';
import { classifyNotableBody } from '../utils/nasaPlateRenderer';
import { shortTargetTag } from '../utils/orreryMath';
import type { ConfidenceBooster } from '../utils/genesisForecastEngine';

interface SystemSurveySidebarPanelProps {
  bodies: BodyRecord[];
  stations: StationRecord[];
  selectedBodyId: number | null;
  scanPct: number;
  scannedBodyCount: number;
  bodyCount: number;
  allBodiesFound: boolean;
  fssActive: boolean;
  saaActive: boolean;
  liveStatus?: LiveShipStatus | null;
  loadout?: ShipLoadoutSnapshot | null;
  maxNonScoHaulLs?: number;
  minDssCreditsPerMinute?: number;
  genesisBoosters?: ConfidenceBooster[];
  genesisConfidencePct?: number;
  autoDirectedNotice?: boolean;
  onSelectBody: (bodyId: number, switchToOneToOne?: boolean) => void;
  onPreviewEclipse: (ec: EclipsePrediction) => void;
}

export const SystemSurveySidebarPanel: React.FC<SystemSurveySidebarPanelProps> = ({
  bodies,
  stations,
  selectedBodyId,
  scanPct,
  scannedBodyCount,
  bodyCount,
  allBodiesFound,
  fssActive,
  saaActive,
  liveStatus = null,
  loadout = null,
  maxNonScoHaulLs = 50000,
  minDssCreditsPerMinute = 400000,
  genesisBoosters = [],
  genesisConfidencePct,
  autoDirectedNotice = false,
  onSelectBody,
  onPreviewEclipse
}) => {
  const [eclipsesExpanded, setEclipsesExpanded] = useState(true);

  const shipOriginBody = useMemo(() => {
    if (!liveStatus?.bodyName) return null;
    const target = liveStatus.bodyName.toLowerCase();
    return bodies.find((b) => b.name.toLowerCase() === target) ?? null;
  }, [bodies, liveStatus?.bodyName]);

  const lockedTargetBody = useMemo(() => {
    const raw = liveStatus?.destinationName?.trim();
    if (!raw) return null;
    const low = raw.toLowerCase();
    return bodies.find((b) => b.name.toLowerCase() === low) ?? null;
  }, [bodies, liveStatus?.destinationName]);

  const dssPlan = useMemo(
    () =>
      planOptimalDssRoute(bodies, shipOriginBody, loadout, {
        maxNonScoHaulLs,
        minCreditsPerMinute: minDssCreditsPerMinute
      }),
    [bodies, shipOriginBody, loadout, maxNonScoHaulLs, minDssCreditsPerMinute]
  );

  const totalDssCount = dssPlan.recommended.length + dssPlan.skippedLongHaul.length + dssPlan.mapped.length;
  const unmappedDssCount = dssPlan.recommended.length;

  const upcomingEclipses = useMemo(
    () => predictSystemEclipses(bodies, Date.now() / 1000, 48),
    [bodies]
  );

  const pendingRingTargets = useMemo(() => {
    const recIds = new Set(dssPlan.recommended.map((s) => s.body.bodyId));
    return bodies.filter((b) => {
      if (b.category !== 'Planet' || recIds.has(b.bodyId)) return false;
      const tr = (b.rings ?? []).filter((r) => !/\bbelt\b/i.test(r.name));
      if (tr.length === 0 || tr.every((r) => !!r.isMapped)) return false;
      return classifyNotableBody(b, bodies).isNotable;
    });
  }, [bodies, dssPlan.recommended]);

  return (
    <div className="space-y-3 text-xs mono">
      {/* Scan Progress Header */}
      <div className="pb-2.5 border-b border-white/10 space-y-2">
        {autoDirectedNotice && (
          <div className="rounded px-2 py-1 bg-sky-500/15 border border-sky-400/40 text-[9.5px] text-sky-200 font-bold tracking-wide">
            ◎ AUTO-DIRECTED · FSS COMPLETE — PRIORITY TARGETS READY
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-bold tracking-wider">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                fssActive ? 'bg-cyan-400 animate-pulse' : allBodiesFound ? 'bg-emerald-400' : 'bg-red-500 animate-pulse'
              }`}
            />
            <span className={allBodiesFound ? 'text-emerald-300' : 'text-white'}>
              SYSTEM SCAN {allBodiesFound ? '100%' : `${scanPct}%`}
            </span>
            <span className="text-[10.5px] text-zinc-400 font-normal">
              ({scannedBodyCount}/{bodyCount || scannedBodyCount})
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            {fssActive && (
              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-400/50 animate-pulse">
                FSS LIVE
              </span>
            )}
            {saaActive && !fssActive && (
              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50 animate-pulse">
                DSS PROBE
              </span>
            )}
            {!fssActive && !saaActive && unmappedDssCount > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/45">
                {unmappedDssCount} DSS
              </span>
            )}
          </span>
        </div>

        <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${allBodiesFound ? 100 : Math.max(0, Math.min(100, scanPct))}%`,
              background: allBodiesFound ? '#34d399' : fssActive ? '#22d3ee' : 'var(--t-accent)'
            }}
          />
        </div>
      </div>

      {/* DSS Optimal Flight Route */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[10.5px] gap-2">
          <span className="font-bold tracking-wider text-zinc-300">
            DSS ROUTE ({dssPlan.recommended.length}/{totalDssCount})
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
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
          <div className="text-[10.5px] text-amber-200/90 bg-amber-500/10 border border-amber-400/30 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span>
              {dssPlan.recommended.length} stop{dssPlan.recommended.length === 1 ? '' : 's'} ·{' '}
              {Math.round(dssPlan.totalDistLs).toLocaleString()} ls · ~{formatTravelTime(dssPlan.totalTravelSec)}
            </span>
            <span className="font-bold text-amber-300 shrink-0">{formatCredits(dssPlan.totalPayout)}</span>
          </div>
        )}

        {totalDssCount === 0 && (
          <div className="rounded p-2.5 bg-white/[0.02] border border-white/10 text-[10.5px] text-zinc-400">
            {allBodiesFound
              ? 'No terraformable or high-value DSS targets in this system.'
              : 'Scanning system — optimal DSS route will compute live.'}
          </div>
        )}

        <div className="space-y-1.5">
          {dssPlan.recommended.map((stop) => {
            const b = stop.body;
            const isSel = b.bodyId === selectedBodyId;
            const isLockedDest = lockedTargetBody?.bodyId === b.bodyId;
            const trueRings = (b.rings ?? []).filter((r) => !/\bbelt\b/i.test(r.name));
            const unmappedRings = trueRings.filter((r) => !r.isMapped);
            const totalRingHs = trueRings.reduce(
              (sum, r) => sum + (r.hotspots ?? []).reduce((s2, h) => s2 + h.count, 0),
              0
            );
            const ringLetters = unmappedRings
              .map((r) => {
                const m = r.name.match(/([A-Z])\s+Ring$/i);
                return m ? m[1].toUpperCase() : 'R';
              })
              .join('/');
            return (
              <button
                key={b.bodyId}
                type="button"
                onClick={() => onSelectBody(b.bodyId)}
                className="w-full text-left px-2.5 py-2 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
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
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-black text-[9.5px] font-extrabold shrink-0">
                      #{stop.order}
                    </span>
                    <span className="font-bold text-white truncate">{b.displaySuffix || b.displayName}</span>
                    {isLockedDest && (
                      <span className="text-[9px] px-1 rounded bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 font-bold shrink-0">
                        ▸ LOCK
                      </span>
                    )}
                    <span className="text-[9.5px] px-1 rounded bg-white/10 text-sky-300 font-bold shrink-0">
                      {shortTargetTag(b)}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400 mt-0.5">
                    +{Math.round(stop.legDistLs).toLocaleString()} ls · ~{formatTravelTime(stop.legTravelSec)} ·{' '}
                    <span className="text-zinc-200">{formatCredits(stop.payout)}</span>
                  </div>
                  {unmappedRings.length > 0 && (
                    <div className="text-[9.5px] text-cyan-300 font-bold mt-0.5 truncate">
                      ◎ PRIORITY RING PROBE ({ringLetters} RING) · BLUEPRINT QUEUED
                    </div>
                  )}
                  {trueRings.length > 0 && unmappedRings.length === 0 && (
                    <div className="text-[9.5px] text-emerald-300 font-bold mt-0.5 truncate">
                      ✓ RINGS SCANNED{totalRingHs > 0 ? ` · ${totalRingHs} HOTSPOTS` : ''}
                    </div>
                  )}
                </div>
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-bold shrink-0"
                  style={{ background: 'var(--t-accent)', color: '#fff' }}
                >
                  MAP
                </span>
              </button>
            );
          })}

          {pendingRingTargets.length > 0 && (
            <div className="pt-1 space-y-1.5">
              <div className="text-[9.5px] font-bold tracking-wider text-cyan-300 uppercase">
                ◎ RING SURVEY PRIORITY ({pendingRingTargets.length})
              </div>
              {pendingRingTargets.map((b) => {
                const isSel = b.bodyId === selectedBodyId;
                const unmappedRings = (b.rings ?? []).filter((r) => !/\bbelt\b/i.test(r.name) && !r.isMapped);
                const ringLetters = unmappedRings
                  .map((r) => {
                    const m = r.name.match(/([A-Z])\s+Ring$/i);
                    return m ? m[1].toUpperCase() : 'R';
                  })
                  .join('/');
                return (
                  <button
                    key={`ring-${b.bodyId}`}
                    type="button"
                    onClick={() => onSelectBody(b.bodyId)}
                    className="w-full text-left px-2.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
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
                      <div className="text-[9.5px] text-cyan-200/85 truncate">
                        Probe ring{unmappedRings.length > 1 ? 's' : ''} for hotspots &amp; Option B plate
                      </div>
                    </div>
                    <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-cyan-500/25 text-cyan-200 border border-cyan-400/50 shrink-0">
                      RING
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {dssPlan.skippedLongHaul.length > 0 && (
            <div className="pt-1 space-y-1.5">
              <div className="text-[9.5px] font-bold tracking-wider text-amber-400/90 uppercase">
                ⚠ LONG HAUL · LOW YIELD (SKIPPED)
              </div>
              {dssPlan.skippedLongHaul.map((sk) => {
                const b = sk.body;
                const isSel = b.bodyId === selectedBodyId;
                return (
                  <button
                    key={b.bodyId}
                    type="button"
                    onClick={() => onSelectBody(b.bodyId)}
                    className="w-full text-left px-2.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10 opacity-80 hover:opacity-100"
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
                      <div className="text-[9.5px] text-amber-200/80">
                        {Math.round(sk.distFromOriginLs).toLocaleString()} ls · ~{formatTravelTime(sk.travelSec)} ·{' '}
                        {formatCredits(sk.clusterCreditsPerMin)}/m
                      </div>
                    </div>
                    <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-500/20 text-amber-300 shrink-0">
                      SKIP
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {dssPlan.mapped.map((b) => {
            const isSel = b.bodyId === selectedBodyId;
            return (
              <button
                key={b.bodyId}
                type="button"
                onClick={() => onSelectBody(b.bodyId)}
                className="w-full text-left px-2.5 py-1.5 rounded border transition cursor-pointer flex items-center justify-between gap-2 hover:bg-white/10"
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
      </div>

      {/* Genesis Confidence Boosters (Scans that increase Theoretical Genesis Confidence %) */}
      {genesisBoosters.length > 0 && (
        <div className="pt-2.5 border-t border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold tracking-wider text-emerald-300">
              ✦ GENESIS CONFIDENCE BOOSTERS ({genesisBoosters.length})
            </span>
            {genesisConfidencePct != null && (
              <span className="text-[9.5px] text-zinc-400 font-bold">NOW {genesisConfidencePct}%</span>
            )}
          </div>
          <div className="space-y-1.5">
            {genesisBoosters.map((gb) => (
              <div
                key={gb.id}
                className="px-2.5 py-1.5 rounded border border-emerald-400/35 bg-emerald-500/8 flex items-center justify-between gap-2 text-[10px]"
              >
                <div className="min-w-0">
                  <div className="font-bold text-emerald-100 truncate">{gb.label}</div>
                  <div className="text-[9.5px] text-zinc-400 truncate mt-0.5">{gb.hint}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-bold text-[9.5px]">
                    +{gb.deltaPct}%
                  </span>
                  {gb.bodyId !== null && (
                    <button
                      type="button"
                      onClick={() => onSelectBody(gb.bodyId!, gb.kind === 'dss_ring')}
                      className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-bold text-[9px] cursor-pointer border border-white/15"
                    >
                      FOCUS
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live 48h Solar Eclipse & Moon Shadow Predictor */}
      {upcomingEclipses.length > 0 && (
        <div className="pt-2.5 border-t border-white/10 space-y-1.5">
          <button
            type="button"
            onClick={() => setEclipsesExpanded((v) => !v)}
            className="w-full flex items-center justify-between text-[10.5px] cursor-pointer hover:brightness-125"
          >
            <span className="font-bold tracking-wider text-violet-300">
              🌘 ECLIPSES · 48H ({upcomingEclipses.length})
            </span>
            <span className="text-zinc-400 flex items-center gap-1.5">
              {upcomingEclipses.some((e) => e.isActiveNow) && (
                <span className="px-1.5 py-0.2 rounded bg-rose-500/25 text-rose-300 border border-rose-400/50 text-[9px] font-bold animate-pulse">
                  NOW
                </span>
              )}
              {eclipsesExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </span>
          </button>
          {eclipsesExpanded && (
            <div className="space-y-1.5">
              {upcomingEclipses.map((ec) => {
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
                    className="px-2.5 py-1.5 rounded border flex items-center justify-between gap-2 text-[10px]"
                    style={{
                      borderColor: ec.isActiveNow ? 'rgba(251,113,133,0.55)' : 'rgba(167,139,250,0.32)',
                      background: ec.isActiveNow ? 'rgba(244,63,94,0.12)' : 'rgba(139,92,246,0.08)'
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="px-1 rounded text-[9px] font-bold bg-violet-500/25 text-violet-200 border border-violet-400/40 shrink-0">
                          {tagLabel}
                        </span>
                        <span className="font-bold text-white truncate" title={ec.summary}>
                          {ec.occluderName} → {ec.targetName}
                        </span>
                        {ec.targetLandable && ec.kind !== 'MOON_SHADOW_TRANSIT' && (
                          <span className="text-[8.5px] px-1 rounded bg-emerald-500/20 text-emerald-300 font-bold shrink-0">
                            LAND
                          </span>
                        )}
                      </div>
                      <div className="text-[9.5px] text-zinc-400 truncate mt-0.5">
                        <span className={ec.isActiveNow ? 'text-rose-300 font-bold' : 'text-violet-200 font-semibold'}>
                          {etaStr}
                        </span>
                        {' · '}peak {peakStr} · ~{ec.durationMin}m
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onPreviewEclipse(ec)}
                      className="px-2 py-0.5 rounded bg-violet-500/25 hover:bg-violet-500/40 text-violet-100 border border-violet-400/50 text-[9.5px] font-bold cursor-pointer shrink-0"
                      title="Jump 3D Orrery clock straight to eclipse peak"
                    >
                      PEAK
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Stations, Fleet Carriers & Planetary Ports */}
      {stations.length > 0 && (
        <div className="pt-2.5 border-t border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold tracking-wider text-amber-300">
              ◈ STATIONS &amp; CARRIERS ({stations.length})
            </span>
            {stations.some((s) => s.hasCartographics) && (
              <span className="text-emerald-300 font-bold">CARTO ✓</span>
            )}
          </div>
          <div className="space-y-1.5">
            {stations.map((st) => {
              const icon = st.category === 'Carrier' ? '❖' : st.category === 'Planetary' ? '▲' : '◈';
              const accent =
                st.category === 'Carrier'
                  ? 'text-cyan-300'
                  : st.category === 'Planetary'
                    ? 'text-emerald-300'
                    : 'text-amber-300';
              return (
                <button
                  key={`${st.name}-${st.id}`}
                  type="button"
                  onClick={() => {
                    if (st.bodyId !== null && st.bodyId !== undefined) onSelectBody(st.bodyId);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded border bg-white/[0.03] hover:bg-white/10 transition cursor-pointer flex items-center justify-between gap-2"
                  style={{ borderColor: 'rgba(255,255,255,0.12)' }}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      <span className={`${accent} mr-1`}>{icon}</span>
                      {st.name}
                    </div>
                    <div className="text-[9.5px] text-zinc-400 truncate">
                      {st.isSimulated ? '[SIM] ' : ''}
                      {st.stationType}
                      {st.hasCartographics ? ' · Cartographics' : ''}
                    </div>
                  </div>
                  {st.hasCartographics && (
                    <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-emerald-500/20 text-emerald-300 shrink-0">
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
  );
};
