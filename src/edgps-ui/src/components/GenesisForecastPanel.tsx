import React, { useState } from 'react';
import {
  AlertTriangle,
  Sparkles,
  Orbit,
  Clock,
  ShieldAlert,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  FastForward,
  RotateCcw,
  Camera
} from 'lucide-react';
import type { FormationCandidate, GenesisForecastResult } from '../utils/genesisForecastEngine';
import {
  FUTURE_EPOCH_PRESETS_MY,
  type FutureEpochProjection
} from '../utils/genesisFutureEpoch';

interface GenesisForecastPanelProps {
  forecast: GenesisForecastResult;
  overlayEnabled: boolean;
  onToggleOverlay: (enabled: boolean) => void;
  futureEpochMY: number;
  futureProjection: FutureEpochProjection;
  onChangeFutureEpoch: (deltaMY: number) => void;
  onCaptureForecastPlate?: () => void;
  onFocusBody: (bodyId: number, switchToOneToOne?: boolean) => void;
}

function formatAuShort(au: number): string {
  if (au >= 100) return `${au.toFixed(0)} AU`;
  if (au >= 10) return `${au.toFixed(1)} AU`;
  if (au >= 1) return `${au.toFixed(2)} AU`;
  if (au >= 0.05) return `${au.toFixed(3)} AU`;
  return `${au.toFixed(4)} AU`;
}

function formatTimeMY(my: number | null): string {
  if (my == null || !Number.isFinite(my)) return 'N/A';
  if (my >= 100_000) return '>100 GY';
  if (my >= 1000) return `${(my / 1000).toFixed(2)} GY`;
  if (my >= 10) return `${Math.round(my)} MY`;
  return `${my.toFixed(1)} MY`;
}

export const GenesisForecastPanel: React.FC<GenesisForecastPanelProps> = ({
  forecast,
  overlayEnabled,
  onToggleOverlay,
  futureEpochMY,
  futureProjection,
  onChangeFutureEpoch,
  onCaptureForecastPlate,
  onFocusBody
}) => {
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const confBarColor =
    forecast.confidencePct >= 85
      ? '#34d399'
      : forecast.confidencePct >= 60
        ? '#fbbf24'
        : '#fb7185';

  const completenessColor =
    forecast.completeness === 'COMPLETE' && !forecast.missingAgeTelemetry
      ? { border: 'rgba(52,211,153,0.45)', bg: 'rgba(16,185,129,0.14)', text: '#6ee7b7' }
      : forecast.gapAnalysisLocked
        ? { border: 'rgba(251,113,133,0.55)', bg: 'rgba(244,63,94,0.16)', text: '#fda4af' }
        : { border: 'rgba(251,191,36,0.50)', bg: 'rgba(245,158,11,0.14)', text: '#fde68a' };

  const completenessLabel =
    forecast.completeness === 'COMPLETE'
      ? forecast.missingAgeTelemetry
        ? `FULL ${forecast.scannedBodies}/${forecast.totalBodies || forecast.scannedBodies} · NO AGE`
        : `FULL ${forecast.scannedBodies}/${forecast.totalBodies || forecast.scannedBodies}`
      : forecast.completeness === 'UNHONKED'
        ? 'UNHONKED · GAPS LOCKED'
        : `PARTIAL ${forecast.scannedBodies}/${forecast.totalBodies} · GAPS LOCKED`;

  const eraAccent =
    forecast.era === 'PRIMORDIAL_GAS_DISK'
      ? '#34d399'
      : forecast.era === 'GIANT_IMPACT_ERA'
        ? '#fbbf24'
        : forecast.era === 'EVOLVED_GIANT'
          ? '#fb7185'
          : forecast.era === 'COMPACT_REMNANT'
            ? '#c084fc'
            : '#94a3b8';

  const handleCandidateClick = (c: FormationCandidate) => {
    onFocusBody(c.hostBodyId, c.kind === 'roche_edge_moon');
  };

  return (
    <div className="space-y-3 text-xs mono">
      {/* Header Banner */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
        <div className="min-w-0">
          <div className="text-[10px] tracking-widest text-emerald-400 font-bold flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>PLANETARY GENESIS &amp; FORMATION FORECAST</span>
          </div>
          <div className="text-sm font-bold text-white truncate mt-0.5">{forecast.hostLabel}</div>
          <div className="text-[10.5px] text-zinc-400 mt-0.5">
            {forecast.systemAgeMY != null ? `AGE ${formatTimeMY(forecast.systemAgeMY)}` : 'AGE MISSING'} ·{' '}
            HOST {forecast.hostMassSolar.toFixed(2)} M☉ ·{' '}
            {forecast.thermo.isNonLuminousHost
              ? 'NON-LUMINOUS BH'
              : forecast.thermo.luminositySolar >= 10
                ? `${forecast.thermo.luminositySolar.toFixed(1)} L☉`
                : forecast.thermo.luminositySolar >= 0.01
                  ? `${forecast.thermo.luminositySolar.toFixed(3)} L☉`
                  : `${forecast.thermo.luminositySolar.toExponential(1)} L☉`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onToggleOverlay(!overlayEnabled)}
          className="px-2 py-1 rounded border text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0 transition hover:brightness-125"
          style={{
            borderColor: overlayEnabled ? 'rgba(52,211,153,0.65)' : 'rgba(255,255,255,0.18)',
            background: overlayEnabled ? 'rgba(16,185,129,0.18)' : 'rgba(255,255,255,0.05)',
            color: overlayEnabled ? '#6ee7b7' : '#a1a1aa'
          }}
          title="Toggle 3D Orrery Genesis Rings & Nursery Bands"
        >
          {overlayEnabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
          <span>3D {overlayEnabled ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      {/* Future Epoch Time-Scrubber (Phase 3 — Non-Destructive Synthetic Projection) */}
      <div
        className="rounded p-2.5 border space-y-2"
        style={{
          borderColor: futureProjection.isFuture ? 'rgba(56,189,248,0.60)' : 'rgba(255,255,255,0.12)',
          background: futureProjection.isFuture ? 'rgba(14,165,233,0.11)' : 'rgba(255,255,255,0.03)'
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold tracking-wider text-sky-300 flex items-center gap-1.5">
            <FastForward className="w-3.5 h-3.5" />
            <span>FUTURE EPOCH SIMULATOR</span>
          </span>
          <div className="flex items-center gap-1.5">
            {onCaptureForecastPlate && (
              <button
                type="button"
                onClick={onCaptureForecastPlate}
                className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-100 border border-emerald-400/50 text-[9px] font-bold flex items-center gap-1 cursor-pointer"
                title="Export stamped Theoretical Genesis Forecast PNG directly to Pictures\\CEPHEUS (never saved as a real discovery)"
              >
                <Camera className="w-2.5 h-2.5" />
                <span>PLATE</span>
              </button>
            )}
            {futureProjection.isFuture ? (
              <button
                type="button"
                onClick={() => onChangeFutureEpoch(0)}
                className="px-1.5 py-0.5 rounded bg-sky-500/25 hover:bg-sky-500/40 text-sky-100 border border-sky-400/50 text-[9px] font-bold flex items-center gap-1 cursor-pointer"
                title="Return 3D Orrery to Present Observed Telemetry"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>NOW</span>
              </button>
            ) : (
              <span className="text-[9.5px] text-zinc-400 font-bold">PRESENT</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {FUTURE_EPOCH_PRESETS_MY.map((preset) => {
            const active = Math.abs(futureEpochMY - preset) < 0.5;
            const label =
              preset === 0 ? 'NOW' : preset >= 1000 ? `+${preset / 1000}G` : `+${preset}M`;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeFutureEpoch(preset)}
                className="px-1 py-1 rounded border text-[9.5px] font-bold cursor-pointer transition text-center"
                style={{
                  borderColor: active
                    ? preset === 0
                      ? '#34d399'
                      : '#38bdf8'
                    : 'rgba(255,255,255,0.12)',
                  background: active
                    ? preset === 0
                      ? 'rgba(16,185,129,0.22)'
                      : 'rgba(56,189,248,0.25)'
                    : 'rgba(255,255,255,0.03)',
                  color: active ? '#ffffff' : '#a1a1aa'
                }}
                title={preset === 0 ? 'Observed Present Epoch' : `Project system forward by +${formatTimeMY(preset)}`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {futureProjection.isFuture && (
          <div className="pt-1.5 border-t border-sky-400/25 space-y-1.5">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="text-sky-200 font-bold">
                EPOCH +{formatTimeMY(futureEpochMY)} · READ-ONLY PROJECTION
              </span>
              <span className="text-zinc-300">
                {futureProjection.syntheticCount > 0 && (
                  <span className="text-emerald-300 font-bold mr-1.5">
                    +{futureProjection.syntheticCount} SYNTH
                  </span>
                )}
                {futureProjection.evolvedStarCount > 0 && (
                  <span className="text-amber-300 font-bold mr-1.5">
                    {futureProjection.evolvedStarCount}★ EVOLVED
                  </span>
                )}
                {futureProjection.engulfedCount > 0 && (
                  <span className="text-rose-300 font-bold">
                    -{futureProjection.engulfedCount} LOST
                  </span>
                )}
              </span>
            </div>

            {futureProjection.events.length === 0 ? (
              <div className="text-[9.5px] text-zinc-400">
                No major planetary births or stellar phase transitions by +{formatTimeMY(futureEpochMY)} (slow secular cooling/aging).
              </div>
            ) : (
              <div className="space-y-1 max-h-40 overflow-y-auto t-scroll pr-0.5">
                {futureProjection.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded px-2 py-1 bg-black/35 border border-white/10 flex items-center justify-between gap-2 text-[9.5px]"
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate" style={{ color: ev.accentHex }}>
                        {ev.title}
                      </div>
                      <div className="text-[9px] text-zinc-400 truncate">{ev.detail}</div>
                    </div>
                    {ev.bodyId !== null && (
                      <button
                        type="button"
                        onClick={() => onFocusBody(ev.bodyId!, ev.kind === 'moon_spawned')}
                        className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-bold text-[8.5px] cursor-pointer shrink-0 border border-white/15"
                      >
                        FOCUS
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quantitative Forecast Confidence Gauge (0..100%) + Expandable Factor Breakdown */}
      <div className="rounded p-2.5 bg-white/[0.03] border border-white/10 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="px-1.5 py-0.5 rounded text-[9.5px] font-bold border tracking-wide"
              style={{
                borderColor: completenessColor.border,
                background: completenessColor.bg,
                color: completenessColor.text
              }}
            >
              {completenessLabel}
            </span>
            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-emerald-500/12 text-emerald-200 border border-emerald-400/35">
              THEORETICAL
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBreakdownOpen((v) => !v)}
            className="flex items-center gap-1 text-[10.5px] font-bold cursor-pointer hover:brightness-125 shrink-0"
            style={{ color: confBarColor }}
            title="Inspect itemized scientific confidence factors"
          >
            <span>{forecast.confidencePct}% CONF</span>
            {breakdownOpen ? <ChevronUp className="w-3.5 h-3.5 text-zinc-400" /> : <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />}
          </button>
        </div>

        {/* Continuous Progress Bar */}
        <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full transition-all duration-300 rounded-full"
            style={{
              width: `${forecast.confidencePct}%`,
              background: confBarColor
            }}
          />
        </div>

        {/* Itemized Score Breakdown */}
        {breakdownOpen && (
          <div className="pt-1.5 border-t border-white/10 space-y-1 text-[9.5px]">
            {forecast.confidenceBreakdown.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2">
                <span className="text-zinc-300 truncate">
                  {f.label} <span className="text-zinc-500">· {f.detail}</span>
                </span>
                <span
                  className="font-bold shrink-0"
                  style={{ color: f.score === f.maxScore ? '#6ee7b7' : f.score > 0 ? '#fde68a' : '#fda4af' }}
                >
                  {f.score}/{f.maxScore}%
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Actionable Confidence Boosters */}
        {forecast.confidenceBoosters.length > 0 && (
          <div className="pt-1.5 border-t border-white/10 space-y-1">
            <div className="text-[9px] font-bold tracking-wider text-cyan-300 uppercase flex items-center gap-1">
              <ArrowUpRight className="w-3 h-3" />
              <span>BOOST CONFIDENCE ({forecast.confidenceBoosters.length})</span>
            </div>
            {forecast.confidenceBoosters.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between gap-2 rounded px-2 py-1 bg-cyan-500/8 border border-cyan-400/25 text-[9.5px]"
              >
                <div className="min-w-0">
                  <div className="text-cyan-100 font-bold truncate">{b.label}</div>
                  <div className="text-[9px] text-zinc-400 truncate">{b.hint}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                    +{b.deltaPct}%
                  </span>
                  {b.bodyId !== null && (
                    <button
                      type="button"
                      onClick={() => onFocusBody(b.bodyId!, b.kind === 'dss_ring')}
                      className="px-1.5 py-0.2 rounded bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer border border-white/15"
                    >
                      FOCUS
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Partial-Scan / Missing-Age Safety Guard Notice */}
      {(forecast.gapAnalysisLocked || forecast.missingAgeTelemetry) && (
        <div
          className="rounded p-2.5 border text-[10.5px] leading-relaxed flex items-start gap-2"
          style={{
            borderColor: forecast.gapAnalysisLocked ? 'rgba(251,113,133,0.50)' : 'rgba(251,191,36,0.45)',
            background: forecast.gapAnalysisLocked ? 'rgba(244,63,94,0.12)' : 'rgba(245,158,11,0.10)',
            color: forecast.gapAnalysisLocked ? '#fecdd3' : '#fef3c7'
          }}
        >
          {forecast.gapAnalysisLocked ? (
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
          )}
          <span>
            {forecast.lockReason ??
              'Primary star AgeMY is unavailable in local telemetry — age-gated formation windows are held conservatively.'}
          </span>
        </div>
      )}

      {/* Formation Era Card */}
      <div className="rounded p-2.5 bg-white/[0.03] border border-white/10 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold tracking-wider text-[11px]" style={{ color: eraAccent }}>
            {forecast.eraLabel.toUpperCase()}
          </span>
          {forecast.remainingMsMY != null && (
            <span className="text-[10px] text-zinc-400 shrink-0">
              MS REM: <strong className="text-white">{formatTimeMY(forecast.remainingMsMY)}</strong>
            </span>
          )}
        </div>
        <p className="text-[10.5px] text-zinc-300 leading-relaxed">{forecast.eraSummary}</p>
      </div>

      {/* Thermodynamic Disk Condensation Lines */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
          DISK CONDENSATION LINES
        </div>
        {forecast.thermo.isNonLuminousHost ? (
          <div className="rounded p-2.5 bg-white/[0.025] border border-white/10 text-[10.5px] text-zinc-400 leading-relaxed">
            N/A — Central host is a non-luminous Black Hole (no photospheric thermal snowline; companion stars govern local insolation).
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded px-2.5 py-1.5 bg-white/[0.03] border border-white/10">
              <div className="text-[9.5px] text-zinc-400">SILICATE (~1500 K)</div>
              <div className="font-bold text-zinc-100 mt-0.5">{formatAuShort(forecast.thermo.silicateSublimationAu)}</div>
            </div>
            <div className="rounded px-2.5 py-1.5 bg-amber-500/10 border border-amber-400/35">
              <div className="text-[9.5px] text-amber-300 flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-0.5 bg-amber-400" />
                H₂O SNOW (~170 K)
              </div>
              <div className="font-bold text-amber-200 mt-0.5">{formatAuShort(forecast.thermo.waterSnowLineAu)}</div>
            </div>
            <div className="rounded px-2.5 py-1.5 bg-white/[0.03] border border-white/10">
              <div className="text-[9.5px] text-zinc-400">CO₂ ICE (~70 K)</div>
              <div className="font-bold text-zinc-100 mt-0.5">{formatAuShort(forecast.thermo.co2IceLineAu)}</div>
            </div>
            <div className="rounded px-2.5 py-1.5 bg-sky-500/10 border border-sky-400/30">
              <div className="text-[9.5px] text-sky-300 flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-0.5 bg-sky-400" />
                CO ICE (~25 K)
              </div>
              <div className="font-bold text-sky-200 mt-0.5">{formatAuShort(forecast.thermo.coIceLineAu)}</div>
            </div>
          </div>
        )}
      </div>

      {/* Holman & Wiegert Binary Stability */}
      {forecast.binaryStability && (
        <div className="rounded p-2.5 bg-rose-500/10 border border-rose-400/35 space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-bold text-rose-300 flex items-center gap-1.5">
              <Orbit className="w-3.5 h-3.5" />
              {forecast.binaryStability.mode === 'P_TYPE_CIRCUMBINARY'
                ? 'CIRCUMBINARY CAVITY'
                : 'S-TYPE BINARY TRUNCATION'}
            </span>
            <span className="font-bold text-rose-200">
              r_crit = {formatAuShort(forecast.binaryStability.criticalRadiusAu)}
            </span>
          </div>
          <p className="text-[10px] text-rose-100/85 leading-relaxed">{forecast.binaryStability.summary}</p>
          {forecast.binaryStability.perturbedPlanetNames.length > 0 && (
            <div className="text-[10px] text-rose-200 font-bold pt-0.5">
              ⚠ Perturbed Orbits: {forecast.binaryStability.perturbedPlanetNames.join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Ranked Predicted Formation Candidates */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
          <span>FORMATION CANDIDATES ({forecast.candidates.length})</span>
          <span className="flex items-center gap-2">
            {forecast.planetaryCandidates.length > 0 && (
              <span className="text-emerald-300">{forecast.planetaryCandidates.length} NURSERY</span>
            )}
            {forecast.rocheMoonCandidates.length > 0 && (
              <span className="text-fuchsia-300">{forecast.rocheMoonCandidates.length} ROCHE MOON</span>
            )}
          </span>
        </div>

        {forecast.candidates.length === 0 ? (
          <div className="rounded p-2.5 bg-white/[0.02] border border-white/10 text-[10.5px] text-zinc-400 leading-relaxed">
            {forecast.gapAnalysisLocked
              ? 'Complete FSS scan to unlock Hill-sphere orbital gap evaluation.'
              : !forecast.formationWindowOpen
                ? 'Primordial planet formation window is closed and no Roche-edge moon spawning rings were found.'
                : 'Existing worlds already pack available Hill-stable zones tightly.'}
          </div>
        ) : (
          <div className="space-y-2">
            {forecast.candidates.map((c) => {
              const isRoche = c.kind === 'roche_edge_moon';
              const isBelt = c.kind === 'belt_assembly';
              const accent = isRoche ? '#f0abfc' : isBelt ? '#fde68a' : '#6ee7b7';
              const borderCol = isRoche
                ? 'rgba(232,121,249,0.42)'
                : isBelt
                  ? 'rgba(251,191,36,0.42)'
                  : 'rgba(52,211,153,0.42)';
              return (
                <div
                  key={c.id}
                  className="rounded p-2.5 bg-white/[0.03] border transition hover:bg-white/[0.06]"
                  style={{ borderColor: borderCol }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[11px] truncate" style={{ color: accent }}>
                      {c.label}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-bold text-zinc-200 bg-white/10 px-1.5 py-0.5 rounded">
                        {Math.round(c.probabilityScore * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCandidateClick(c)}
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9.5px] font-bold text-white cursor-pointer border border-white/15"
                        title={`Focus ${c.hostName} in 3D Orrery`}
                      >
                        FOCUS
                      </button>
                    </div>
                  </div>
                  <div className="text-[10.5px] text-zinc-200 mt-1 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {isRoche
                        ? `${c.hostName} @ ${c.orbitInHostRadii} Rₚ (${c.rocheRatio?.toFixed(2)}× d_R)`
                        : `${formatAuShort(c.predictedOrbitAu)} · ${c.predictedSubType}`}
                    </span>
                    <span className="text-zinc-400 shrink-0 font-bold">
                      {isRoche ? `R~${c.predictedRadiusKm} km` : `~${c.predictedMassEarth} M⊕`}
                    </span>
                  </div>
                  <p className="text-[10px] text-zinc-400 mt-1 leading-relaxed">{c.mechanism}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* System Fate Milestones Timeline */}
      <div className="space-y-1.5 pt-1">
        <div className="text-[10px] font-bold tracking-widest text-zinc-400 uppercase flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          <span>SYSTEM FATE TIMELINE</span>
        </div>
        <div className="space-y-1.5">
          {forecast.milestones.map((m, i) => {
            const isDanger = m.stage === 'SUPERNOVA' || m.stage === 'RED_GIANT';
            const dotClass =
              m.stage === 'CURRENT'
                ? 'bg-emerald-400'
                : isDanger
                  ? 'bg-rose-400'
                  : m.stage === 'WHITE_DWARF' || m.stage === 'NEUTRON_OR_BH'
                    ? 'bg-purple-400'
                    : 'bg-sky-400';
            return (
              <div
                key={`${m.stage}_${i}`}
                className="rounded px-2.5 py-2 bg-white/[0.025] border border-white/10 flex items-start gap-2"
              >
                <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${dotClass}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[10.5px] text-zinc-100">{m.title}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-bold ${
                          isDanger ? 'text-rose-300' : 'text-zinc-400'
                        }`}
                      >
                        {m.epochDeltaMY === 0 ? 'NOW' : `+${formatTimeMY(m.epochDeltaMY)}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          // For Red Giant / Supernova milestones, jump slightly into the active phase (+5 MY) so the expanded star / remnant is visible!
                          const targetMY =
                            m.epochDeltaMY === 0
                              ? 0
                              : m.stage === 'RED_GIANT' || m.stage === 'SUPERNOVA'
                                ? m.epochDeltaMY + 5
                                : m.epochDeltaMY;
                          onChangeFutureEpoch(targetMY);
                        }}
                        className="px-1.5 py-0.2 rounded bg-sky-500/18 hover:bg-sky-500/35 text-sky-200 border border-sky-400/35 text-[8.5px] font-bold cursor-pointer"
                        title={
                          m.epochDeltaMY === 0
                            ? 'Return to Present Observed Epoch'
                            : `Jump Future Epoch 3D Orrery to +${formatTimeMY(m.epochDeltaMY)}`
                        }
                      >
                        {m.epochDeltaMY === 0 ? 'NOW' : 'JUMP →'}
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-400 leading-relaxed mt-0.5">{m.summary}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {forecast.warnings.filter((w) => !w.includes('AgeMY')).length > 0 && (
        <div className="rounded px-2.5 py-1.5 bg-sky-500/8 border border-sky-400/25 text-[9.5px] text-sky-200/85 leading-relaxed">
          {forecast.warnings
            .filter((w) => !w.includes('AgeMY'))
            .map((w, i) => (
              <div key={i}>ⓘ {w}</div>
            ))}
        </div>
      )}

      <div className="text-[9.5px] text-zinc-500 pt-2 border-t border-white/10">
        LOCAL TELEMETRY ONLY · IDA &amp; LIN (2004) · HOLMAN–WIEGERT (1999) · CRIDA–CHARNOZ (2012)
      </div>
    </div>
  );
};
