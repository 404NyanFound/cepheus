import React, { useMemo } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { BodyRecord } from '../types';
import {
  groupPhenomenaBySpot,
  type AstrophysicalInteraction
} from '../utils/astrophysicsInteractions';
import {
  computeStarGoldilocks,
  formatAuRange,
  formatLum,
  type GoldilocksInfo
} from '../utils/orreryMath';

interface SystemAstroSidebarPanelProps {
  bodies: BodyRecord[];
  selectedBodyId: number | null;
  astroInteractions: AstrophysicalInteraction[];
  showAstroInteractions: boolean;
  onToggleAstroInteractions: (enabled: boolean) => void;
  onZoomPhenomenon: (phenomenon: AstrophysicalInteraction) => void;
  onCapturePhenomenonPlate: (phenomenon: AstrophysicalInteraction) => void;
}

export const SystemAstroSidebarPanel: React.FC<SystemAstroSidebarPanelProps> = ({
  bodies,
  selectedBodyId,
  astroInteractions,
  showAstroInteractions,
  onToggleAstroInteractions,
  onZoomPhenomenon,
  onCapturePhenomenonPlate
}) => {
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
        curr = curr.parentBodyId != null ? byId.get(curr.parentBodyId) : undefined;
      }
    }
    for (const s of bodies) {
      const hz = computeStarGoldilocks(s);
      if (hz) return hz;
    }
    return null;
  }, [bodies, selectedBodyId]);

  const spotGroups = useMemo(() => groupPhenomenaBySpot(astroInteractions), [astroInteractions]);
  const hasAsteroidBelts = useMemo(
    () => bodies.some((b) => b.category === 'Belt' || (b.rings ?? []).some((r) => /\bbelt\b/i.test(r.name))),
    [bodies]
  );
  const hasTidalLockedBodies = useMemo(() => bodies.some((b) => b.tidalLock === true), [bodies]);

  return (
    <div className="space-y-3 text-xs mono">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
        <div>
          <div className="text-[10px] tracking-widest text-amber-300 font-bold flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>ASTROPHYSICAL PHENOMENA ({astroInteractions.length})</span>
          </div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            First-principles synthetic astrophysics · Eggleton (1983)
          </div>
        </div>
        <button
          type="button"
          onClick={() => onToggleAstroInteractions(!showAstroInteractions)}
          className="px-2 py-1 rounded border text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0 transition hover:brightness-125"
          style={{
            borderColor: showAstroInteractions ? 'rgba(251,191,36,0.65)' : 'rgba(255,255,255,0.18)',
            background: showAstroInteractions ? 'rgba(251,191,36,0.16)' : 'rgba(255,255,255,0.05)',
            color: showAstroInteractions ? '#fde68a' : '#a1a1aa'
          }}
          title="Toggle 3D Astrophysical Phenomena Shaders"
        >
          {showAstroInteractions ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          <span>3D {showAstroInteractions ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      {/* Active Phenomena Cards */}
      {astroInteractions.length === 0 ? (
        <div className="rounded p-2.5 bg-white/[0.02] border border-white/10 text-[10.5px] text-zinc-400 leading-relaxed">
          No extreme binary, tidal, magnetospheric, or compact-remnant astrophysical interactions triggered in this system.
        </div>
      ) : (
        <div className="space-y-2">
          {astroInteractions.map((ph) => {
            const spot = spotGroups.find((g) => g.items.some((x) => x.id === ph.id));
            const isCombinedSecondary = Boolean(spot && spot.lead.id !== ph.id);
            const groupCount = spot?.items.length ?? 1;
            return (
              <div
                key={ph.id}
                className="rounded p-2.5 bg-white/[0.03] border border-white/10 hover:border-amber-400/50 transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onZoomPhenomenon(ph)}
                    className="text-left font-bold text-[11px] truncate cursor-pointer hover:underline"
                    style={{ color: ph.accentHex }}
                    title={`Jump & zoom to 1:1 view of ${ph.title}`}
                  >
                    {ph.badge}
                  </button>
                  {isCombinedSecondary ? (
                    <span
                      className="px-1.5 py-0.5 rounded bg-white/[0.04] text-zinc-400 border border-white/10 text-[9px] font-semibold shrink-0"
                      title={`Combined onto ${spot?.lead.badge}'s unified plate`}
                    >
                      COMBINED
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onCapturePhenomenonPlate(spot?.lead ?? ph)}
                      className="px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 text-sky-200 border border-sky-400/40 text-[9.5px] font-bold cursor-pointer shrink-0"
                      title={
                        groupCount > 1
                          ? `Capture unified 1:1 Plate combining all ${groupCount} co-located phenomena`
                          : 'Capture bespoke 1:1 Astrophysical Phenomenon Telemetry Plate'
                      }
                    >
                      {groupCount > 1 ? `PLATE (${groupCount})` : 'PLATE'}
                    </button>
                  )}
                </div>
                <div className="text-[10.5px] text-zinc-200 mt-1 leading-snug">{ph.title}</div>
                <div className="text-[10px] text-zinc-400 mt-1 flex items-center justify-between gap-2">
                  <span>{ph.extraMetricLabel}</span>
                  <span className="text-white font-bold">{ph.extraMetricValue}</span>
                </div>
                {ph.scientificTier && ph.fidelityPct != null && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[9px]">
                    <span
                      className="px-1.5 py-0.5 rounded font-bold tracking-wider border shrink-0"
                      style={{
                        borderColor:
                          ph.scientificTier === 'OBSERVED'
                            ? 'rgba(52,211,153,0.45)'
                            : ph.scientificTier === 'MODELLED'
                              ? 'rgba(56,189,248,0.45)'
                              : 'rgba(192,132,252,0.45)',
                        background:
                          ph.scientificTier === 'OBSERVED'
                            ? 'rgba(52,211,153,0.12)'
                            : ph.scientificTier === 'MODELLED'
                              ? 'rgba(56,189,248,0.12)'
                              : 'rgba(192,132,252,0.12)',
                        color:
                          ph.scientificTier === 'OBSERVED'
                            ? '#6ee7b7'
                            : ph.scientificTier === 'MODELLED'
                              ? '#7dd3fc'
                              : '#d8b4fe'
                      }}
                      title="Scientific observational grounding & telemetry-weighted model fidelity"
                    >
                      {ph.scientificTier} · {ph.fidelityPct}%
                    </span>
                    {ph.citation && (
                      <span className="text-zinc-500 truncate" title={ph.citation}>
                        {ph.citation}
                      </span>
                    )}
                  </div>
                )}
                {ph.summary && (
                  <p className="text-[9.5px] text-zinc-400 mt-1 leading-relaxed">{ph.summary}</p>
                )}
                {ph.proofNote && (
                  <div
                    className={`mt-1.5 rounded px-2 py-1 border text-[9px] leading-relaxed ${
                      ph.scientificTier === 'OBSERVED'
                        ? 'bg-emerald-950/30 border-emerald-400/25 text-emerald-200/90'
                        : ph.scientificTier === 'MODELLED'
                          ? 'bg-sky-950/30 border-sky-400/25 text-sky-200/90'
                          : 'bg-purple-950/30 border-purple-400/25 text-purple-200/90'
                    }`}
                  >
                    <span
                      className={`font-bold ${
                        ph.scientificTier === 'OBSERVED'
                          ? 'text-emerald-300'
                          : ph.scientificTier === 'MODELLED'
                            ? 'text-sky-300'
                            : 'text-purple-300'
                      }`}
                    >
                      {ph.scientificTier === 'OBSERVED'
                        ? 'OBSERVATIONAL PROOF: '
                        : ph.scientificTier === 'MODELLED'
                          ? 'SCIENTIFIC BASIS: '
                          : 'THEORETICAL BASIS: '}
                    </span>
                    {ph.proofNote}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Goldilocks Habitable / Terraformable Zone Reference Key */}
      <div className="pt-2.5 border-t border-white/10 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold tracking-wider text-emerald-300 flex items-center gap-1.5 text-[10.5px]">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />
            GOLDILOCKS ZONE KEY
          </span>
          {activeGoldilocks && (
            <span className="text-[10px] text-zinc-300 truncate">
              ★ {activeGoldilocks.starLabel} · {formatLum(activeGoldilocks.luminositySolar)}
            </span>
          )}
        </div>

        <div className="space-y-1.5 text-[10.5px]">
          <div className="rounded p-2 bg-white/[0.025] border border-white/10 flex items-start gap-2">
            <span
              className="mt-0.5 inline-block w-3.5 h-3.5 rounded-sm shrink-0 border"
              style={{ background: 'rgba(52,211,153,0.34)', borderColor: '#34d399' }}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-300">EARTH-LIKE CORE</span>
                <span className="text-[10px] text-zinc-200 font-bold">
                  {activeGoldilocks ? formatAuRange(activeGoldilocks.coreInAu, activeGoldilocks.coreOutAu) : '0.95–1.37 √L'}
                </span>
              </div>
              <div className="text-[9.5px] text-zinc-400">0.95–1.37 √L · Conservative liquid-water zone</div>
            </div>
          </div>

          <div className="rounded p-2 bg-white/[0.025] border border-white/10 flex items-start gap-2">
            <span
              className="mt-0.5 inline-block w-3.5 h-3.5 rounded-sm shrink-0 border"
              style={{ background: 'rgba(20,184,166,0.24)', borderColor: '#2dd4bf' }}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-teal-300">TERRAFORMABLE ZONE</span>
                <span className="text-[10px] text-zinc-200 font-bold">
                  {activeGoldilocks ? formatAuRange(activeGoldilocks.optInAu, activeGoldilocks.optOutAu) : '0.72–1.67 √L'}
                </span>
              </div>
              <div className="text-[9.5px] text-zinc-400">0.72–1.67 √L · Stellar Forge ~260–320 K eq.</div>
            </div>
          </div>

          <div className="pt-1 space-y-1 text-[10px]">
            <div className="flex items-center gap-2">
              <span className="inline-block w-3.5 h-0.5 shrink-0 rounded bg-sky-400" />
              <span className="text-sky-300 font-bold">TERRAFORMABLE CANDIDATE ORBIT</span>
            </div>
            {hasAsteroidBelts && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center gap-0.5 w-3.5 shrink-0">
                  <span className="w-1 h-1 rounded-full bg-stone-300" />
                  <span className="w-1.5 h-1 rounded-full bg-stone-400" />
                </span>
                <span className="text-stone-300 font-bold">ORBITING ASTEROID BELT</span>
              </div>
            )}
            {hasTidalLockedBodies && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-3.5 shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full border border-amber-400/90 relative">
                    <span className="absolute right-[-3px] top-1/2 -translate-y-1/2 w-1.5 h-0.5 bg-amber-300" />
                  </span>
                </span>
                <span className="text-amber-300 font-bold">TIDALLY LOCKED TERMINATOR &amp; AXIS</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
