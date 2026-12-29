import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Box,
  Cpu,
  Flame,
  Shield,
  Wrench
} from 'lucide-react';
import {
  formatCredits,
  type CommanderSnapshot,
  type DatabaseStats,
  type ShipTelemetryBundle
} from '../types';
import { ShipShowcase3D } from './ShipShowcase3D';

interface IdleShipStatusWidgetProps {
  commander: CommanderSnapshot;
  ship: ShipTelemetryBundle;
  onOpenShipTab: () => void;
}

export const IdleShipStatusWidget: React.FC<IdleShipStatusWidgetProps> = ({
  commander,
  ship,
  onOpenShipTab
}) => {
  const st = ship.liveStatus;
  const lo = ship.loadout;
  const hullPct = Math.round((lo?.hullHealth ?? 1) * 100);
  const fuelMain = st.fuelMain ?? commander.fuelLevel;
  const fuelCap = lo?.fuelMainCapacity || commander.fuelCapacity || 64;
  const fuelPct = Math.min(100, Math.max(0, (fuelMain / fuelCap) * 100));

  const flags = [
    { lbl: 'SUPERCRUISE', on: st.supercruise, col: '#38bdf8' },
    { lbl: 'SHIELDS', on: st.shieldsUp, col: '#34d399' },
    { lbl: 'SCOOPING', on: st.scoopingFuel, col: '#f59e0b' },
    { lbl: 'FSD CHARGE', on: st.fsdCharging, col: '#ff2e4c' },
    { lbl: 'ANALYSIS', on: st.hudAnalysisMode, col: '#38bdf8' },
    { lbl: 'HARDPOINTS', on: st.hardpointsDeployed, col: '#ff2e4c' },
    { lbl: 'GEAR', on: st.landingGearDown, col: '#ffffff' },
    { lbl: 'NIGHT VIS', on: st.nightVision, col: '#34d399' },
    { lbl: 'OVERHEAT', on: st.overheating, col: '#ff2e4c' }
  ];

  const wornModules = (lo?.modules ?? []).filter(m => m.health < 0.99);

  return (
    <aside className="pointer-events-auto absolute top-4 right-4 w-80 hud-panel hud-cut p-3.5 text-xs mono animate-slide-in space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-bold tracking-widest" style={{ color: 'var(--t-accent)' }}>
            <Activity className="w-3.5 h-3.5" /> SHIP TELEMETRY
          </div>
          <div className="text-sm font-bold text-white truncate mt-0.5">
            {lo?.shipName || commander.shipName || 'ACTIVE VESSEL'}
          </div>
          <div className="text-zinc-400">
            {commander.shipType || lo?.ship} · {lo?.shipIdent || commander.shipIdent}
          </div>
        </div>
        <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${st.online ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-zinc-400'}`}>
          {st.online ? 'IN-FLIGHT' : 'STANDBY'}
        </span>
      </div>

      <div className="white-rule" />

      {/* Hull, Fuel, Jump Range */}
      <div className="grid grid-cols-3 gap-1.5 text-center">
        <div className="p-2 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-[10px] text-zinc-400">HULL</div>
          <div className={`font-bold mt-0.5 ${hullPct < 80 ? 'text-red-400' : 'text-emerald-300'}`}>{hullPct}%</div>
        </div>
        <div className="p-2 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-[10px] text-zinc-400">MAX JUMP</div>
          <div className="font-bold text-white mt-0.5">{lo ? `${lo.maxJumpRange.toFixed(1)} Ly` : '—'}</div>
        </div>
        <div className="p-2 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
          <div className="text-[10px] text-zinc-400">CARGO</div>
          <div className="font-bold text-white mt-0.5">{ship.cargo.count}/{lo?.cargoCapacity ?? '—'}t</div>
        </div>
      </div>

      {/* Main Fuel Bar */}
      <div>
        <div className="flex justify-between text-[11px] mb-1">
          <span className="text-zinc-400">MAIN FUEL TANK</span>
          <span className="text-white font-bold">{fuelMain.toFixed(1)} / {fuelCap.toFixed(0)} t</span>
        </div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full" style={{ width: `${fuelPct}%`, background: 'linear-gradient(90deg, var(--t-accent), #ffffff)' }} />
        </div>
      </div>

      {/* Pips Bar (SYS / ENG / WEP) */}
      <PipDisplay pips={st.pips} />

      {/* Live Status Annunciators */}
      <div className="flex flex-wrap gap-1">
        {flags.map(f => (
          <span
            key={f.lbl}
            className="px-1.5 py-0.5 rounded text-[10px] font-bold border"
            style={{
              borderColor: f.on ? f.col : 'rgba(255,255,255,0.1)',
              background: f.on ? `${f.col}22` : 'transparent',
              color: f.on ? f.col : '#52525b'
            }}
          >
            {f.lbl}
          </span>
        ))}
      </div>

      {wornModules.length > 0 && (
        <div className="px-2 py-1.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[11px]">
          ⚠ {wornModules.length} module(s) below 99% integrity (AFMU check)
        </div>
      )}

      <button
        onClick={onOpenShipTab}
        className="w-full py-2 rounded font-bold tracking-widest cursor-pointer text-white hover:brightness-110 transition"
        style={{ background: 'var(--t-accent)', boxShadow: '0 0 14px var(--t-accent-glow)' }}
      >
        SHIP SYSTEMS &amp; CAREER STATS →
      </button>
    </aside>
  );
};

interface ShipSystemsViewProps {
  commander: CommanderSnapshot;
  ship: ShipTelemetryBundle;
  dbStats: DatabaseStats | null;
  theme?: 'crimson' | 'amber' | 'cyan';
}

export const ShipSystemsView: React.FC<ShipSystemsViewProps> = ({
  commander,
  ship,
  dbStats,
  theme = 'crimson'
}) => {
  const [modFilter, setModFilter] = useState<'ALL' | 'Hardpoint' | 'Utility' | 'Core' | 'Optional'>('ALL');
  const lo = ship.loadout;
  const st = ship.liveStatus;
  const cs = ship.careerStats;

  const modules = useMemo(() => {
    const all = (lo?.modules ?? []).map(m =>
      m.slot.toLowerCase().includes('tinyhardpoint') ? { ...m, category: 'Utility' } : m
    );
    if (modFilter === 'ALL') return all;
    return all.filter(m => m.category === modFilter);
  }, [lo?.modules, modFilter]);

  const timePlayedHrs = cs ? Math.round(cs.timePlayedSeconds / 3600) : 0;

  // Compute live performance telemetry bars & C&W annunciators
  const allMods = lo?.modules ?? [];
  const fsdMod = allMods.find(m => m.slot.toLowerCase().includes('frameshiftdrive') || m.item.toLowerCase().includes('hyperdrive'));
  const dssMod = allMods.find(m => m.item.toLowerCase().includes('surfacescanner'));
  const afmuMod = allMods.find(m => m.item.toLowerCase().includes('repairer'));
  const ppMod = allMods.find(m => m.slot.toLowerCase().includes('powerplant'));
  const scoopMod = allMods.find(m => m.item.toLowerCase().includes('fuelscoop'));

  const hullPct = Math.round((lo?.hullHealth ?? 1) * 100);
  const fsdPct = Math.round((fsdMod?.health ?? 1) * 100);
  const ppPct = Math.round((ppMod?.health ?? 1) * 100);
  const fuelMain = st.fuelMain ?? commander.fuelLevel;
  const fuelCap = Math.max(1, lo?.fuelMainCapacity || commander.fuelCapacity || 64);
  const fuelPct = Math.min(100, Math.max(0, (fuelMain / fuelCap) * 100));

  const maxJump = lo?.maxJumpRange ?? 0;
  // Benchmark expedition jump scale: 85 Ly = 100%
  const jumpBarPct = Math.min(100, Math.max(4, (maxJump / 85) * 100));

  const avgModHealthPct = allMods.length > 0
    ? Math.round((allMods.reduce((sum, m) => sum + (m.health ?? 1), 0) / allMods.length) * 100)
    : 100;
  const lowestMod = allMods.reduce<(typeof allMods)[number] | null>(
    (min, m) => (!min || m.health < min.health ? m : min),
    null
  );
  const wornCount = allMods.filter(m => m.health < 0.99).length;

  const cargoCap = lo?.cargoCapacity ?? 0;
  const cargoPct = cargoCap > 0 ? Math.min(100, (ship.cargo.count / cargoCap) * 100) : 0;
  const unladenMass = lo?.unladenMass ?? 0;
  // Heavy-frame structural class bar (0..1500 t scale)
  const massBarPct = Math.min(100, Math.max(8, (unladenMass / 1500) * 100));

  const hasAnyCaution = st.overheating || st.lowFuel || hullPct < 85 || fsdPct < 85 || st.inDanger;

  type LampTone = 'ok' | 'warn' | 'crit' | 'dim';
  const lamps: { label: string; value: string; tone: LampTone }[] = [
    {
      label: 'FSD DRIVE',
      value: st.fsdCharging ? 'CHARGING' : st.fsdCooldown ? 'COOLDOWN' : st.fsdMassLocked ? 'MASS LOCK' : fsdPct < 85 ? `WORN ${fsdPct}%` : 'NOMINAL',
      tone: fsdPct < 80 ? 'crit' : (st.fsdCharging || st.fsdCooldown || st.fsdMassLocked || fsdPct < 95) ? 'warn' : 'ok'
    },
    {
      label: 'HULL',
      value: `${hullPct}%`,
      tone: hullPct < 60 ? 'crit' : hullPct < 85 ? 'warn' : 'ok'
    },
    {
      label: 'PROPELLANT',
      value: st.lowFuel ? 'LOW FUEL' : st.scoopingFuel ? 'SCOOPING' : `${fuelMain.toFixed(1)}t`,
      tone: st.lowFuel ? 'crit' : st.scoopingFuel || fuelPct < 30 ? 'warn' : 'ok'
    },
    {
      label: 'SHIELDS',
      value: st.shieldsUp ? 'UP' : 'OFFLINE',
      tone: st.shieldsUp ? 'ok' : 'dim'
    },
    {
      label: 'THERMAL',
      value: st.overheating ? 'OVERHEAT' : 'NOMINAL',
      tone: st.overheating ? 'crit' : 'ok'
    },
    {
      label: 'SURFACE DSS',
      value: dssMod ? (st.guiFocus === 10 ? 'PROBING' : 'ONLINE') : 'NOT FITTED',
      tone: dssMod ? (st.guiFocus === 10 ? 'warn' : 'ok') : 'dim'
    },
    {
      label: 'AFMU REPAIR',
      value: afmuMod ? (afmuMod.on ? 'ONLINE' : 'STANDBY') : 'NOT FITTED',
      tone: afmuMod ? (afmuMod.on ? 'ok' : 'dim') : 'dim'
    },
    {
      label: 'FUEL SCOOP',
      value: scoopMod ? (st.scoopingFuel ? 'ACTIVE' : 'READY') : 'NONE',
      tone: scoopMod ? (st.scoopingFuel ? 'warn' : 'ok') : 'dim'
    }
  ];

  const lampStyle = (tone: LampTone) =>
    tone === 'crit'
      ? 'border-red-500/80 bg-red-500/20 text-red-200 animate-pulse'
      : tone === 'warn'
        ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
        : tone === 'ok'
          ? 'border-emerald-400/50 bg-emerald-500/12 text-emerald-300'
          : 'border-white/10 bg-white/[0.03] text-zinc-500';

  return (
    <div className="absolute inset-0 z-30 overflow-y-auto t-scroll bg-black/97 p-5">
      <div className="max-w-7xl mx-auto space-y-5 text-xs mono">
        {/* HERO FLIGHT DECK: Live 3D Straight-Line Supercruise Showcase + Performance Stat Bars */}
        <div className="hud-panel hud-cut p-4 sm:p-5">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            {/* Left (7 cols): Tilted 3D Straight-Line Flyby Canvas */}
            <div className="xl:col-span-7 flex flex-col">
              <ShipShowcase3D
                shipId={lo?.ship ?? commander.shipType}
                shipName={lo?.shipName || commander.shipName || 'ACTIVE VESSEL'}
                shipIdent={lo?.shipIdent || commander.shipIdent || 'EXV'}
                shipLabel={commander.shipType || lo?.ship || 'Exploration Hull'}
                cmdrName={commander.commanderName}
                liveStatus={st}
                unladenMass={lo?.unladenMass ?? null}
                theme={theme}
              />
            </div>

            {/* Right (5 cols): Hangar-Style Segmented Spacecraft Performance Bars */}
            <div className="xl:col-span-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold tracking-[0.2em]" style={{ color: 'var(--t-accent)' }}>
                    PERFORMANCE PROFILE
                  </span>
                  <span className="text-[10px] text-zinc-400">
                    REBUY: <strong className="text-white">{lo ? formatCredits(lo.rebuy) : '—'}</strong>
                  </span>
                </div>
                <div className="white-rule" />

                <div className="space-y-3">
                  <PerformanceStatBar
                    label="FSD JUMP RANGE"
                    value={lo ? `${maxJump.toFixed(2)} Ly` : '—'}
                    subLabel={fsdMod?.engineeringLevel ? `G${fsdMod.engineeringLevel} · FSD ${fsdPct}%` : `FSD ${fsdPct}%`}
                    pct={jumpBarPct}
                    color="#38bdf8"
                    segments={16}
                  />

                  <PerformanceStatBar
                    label="HULL INTEGRITY"
                    value={`${hullPct}%`}
                    subLabel={hullPct >= 95 ? 'STRUCTURAL NOMINAL' : hullPct >= 75 ? 'MINOR WEAR' : 'HULL DAMAGE'}
                    pct={hullPct}
                    color={hullPct < 65 ? '#ef4444' : hullPct < 85 ? '#f59e0b' : '#34d399'}
                    segments={16}
                  />

                  <PerformanceStatBar
                    label="PROPELLANT RESERVE"
                    value={`${fuelMain.toFixed(1)} / ${fuelCap.toFixed(0)} t`}
                    subLabel={lo?.fuelReserveCapacity ? `+${lo.fuelReserveCapacity.toFixed(2)}t RES` : `${Math.round(fuelPct)}%`}
                    pct={fuelPct}
                    color={fuelPct < 25 ? '#ef4444' : st.scoopingFuel || fuelPct < 45 ? '#f59e0b' : 'var(--t-accent)'}
                    segments={16}
                  />

                  <PerformanceStatBar
                    label="SYSTEMS INTEGRITY"
                    value={`${avgModHealthPct}%`}
                    subLabel={
                      wornCount > 0 && lowestMod
                        ? `${wornCount} WORN · MIN ${Math.round(lowestMod.health * 100)}%`
                        : `${allMods.length} MODULES NOMINAL`
                    }
                    pct={avgModHealthPct}
                    color={avgModHealthPct < 85 ? '#f59e0b' : '#34d399'}
                    segments={16}
                  />

                  <PerformanceStatBar
                    label="REACTOR & THERMAL"
                    value={`${ppPct}%`}
                    subLabel={st.overheating ? '⚠ OVERHEAT' : st.scoopingFuel ? 'SOLAR LOAD' : 'THERMAL NOMINAL'}
                    pct={ppPct}
                    color={st.overheating ? '#ef4444' : ppPct < 85 ? '#f59e0b' : '#a78bfa'}
                    segments={16}
                  />

                  <PerformanceStatBar
                    label="HULL MASS & CARGO"
                    value={lo ? `${unladenMass.toFixed(0)} t` : '—'}
                    subLabel={`CARGO ${ship.cargo.count}/${cargoCap || '—'} t`}
                    pct={cargoCap > 0 && ship.cargo.count > 0 ? cargoPct : massBarPct}
                    color="#e2e8f0"
                    segments={16}
                  />
                </div>
              </div>

              {/* Power Distributor Pips & Compact Flight Status Strip */}
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                <PipDisplay pips={st.pips} />
                <div className="flex flex-wrap gap-1.5 justify-between">
                  <StatusPill icon={Shield} label="SHIELDS" active={st.shieldsUp} />
                  <StatusPill icon={Flame} label="SCOOPING" active={st.scoopingFuel} />
                  <StatusPill icon={Activity} label="SUPERCRUISE" active={st.supercruise} />
                  <StatusPill icon={Cpu} label="ANALYSIS" active={st.hudAnalysisMode} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* NASA Caution & Warning (C&W) Annunciator Console (Full-Width Telemetry Strip) */}
        <div className="hud-panel rounded p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold tracking-widest text-white">
              CAUTION &amp; WARNING (C&amp;W) ANNUNCIATOR MATRIX
            </span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                hasAnyCaution
                  ? 'border-amber-400/70 bg-amber-500/15 text-amber-200 animate-pulse'
                  : 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
              }`}
            >
              {hasAnyCaution ? 'CAUTION ACTIVE' : 'ALL SYSTEMS NOMINAL'}
            </span>
          </div>
          <div className="white-rule" />
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {lamps.map(l => (
              <div key={l.label} className={`rounded border px-2 py-2 text-center ${lampStyle(l.tone)}`}>
                <div className="text-[9px] opacity-75 tracking-wider">{l.label}</div>
                <div className="font-bold text-[11px] mt-0.5 tracking-wide truncate">{l.value}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Career Statistics + Cargo Hold Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Lifetime Exploration & Career Stats */}
          <div className="lg:col-span-2 hud-panel rounded p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold tracking-widest text-white flex items-center gap-2">
                <Award className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
                COMMANDER LIFETIME CAREER STATISTICS
              </span>
              {cs && <span className="text-zinc-400">TIME PLAYED: {timePlayedHrs.toLocaleString()} HRS</span>}
            </div>
            <div className="white-rule" />

            {cs ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <MetricBox label="SYSTEMS VISITED" value={cs.systemsVisited.toLocaleString()} accent="#ffffff" />
                <MetricBox label="TOTAL JUMPS" value={cs.totalHyperspaceJumps.toLocaleString()} />
                <MetricBox label="DISTANCE TRAVELED" value={`${Math.round(cs.totalHyperspaceDistance).toLocaleString()} Ly`} accent="var(--t-accent)" />
                <MetricBox label="MAX DIST FROM START" value={`${Math.round(cs.greatestDistanceFromStart).toLocaleString()} Ly`} />
                <MetricBox label="PLANETS SCANNED" value={cs.planetsScannedL3.toLocaleString()} />
                <MetricBox label="EFFICIENT DSS" value={cs.efficientScans.toLocaleString()} accent="#34d399" />
                <MetricBox label="EXPLORATION PROFIT" value={formatCredits(cs.explorationProfits)} accent="#34d399" />
                <MetricBox label="HIGHEST PAYOUT" value={formatCredits(cs.highestPayout)} />
                <MetricBox label="NET WEALTH" value={formatCredits(cs.currentWealth)} />
                <MetricBox label="BOUNTIES CLAIMED" value={cs.bountiesClaimed.toLocaleString()} />
                <MetricBox label="COMBAT BONDS" value={cs.combatBonds.toLocaleString()} />
                <MetricBox label="LOCAL DB ARCHIVE" value={dbStats ? `${dbStats.totalSystems} sys / ${dbStats.totalBodies}b` : '—'} />
              </div>
            ) : (
              <div className="text-zinc-400 py-4">No lifetime Statistics event imported yet.</div>
            )}
          </div>

          {/* Cargo Hold & Ship Valuation */}
          <div className="hud-panel rounded p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold tracking-widest text-white flex items-center gap-2">
                <Box className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
                CARGO HOLD ({ship.cargo.count} / {lo?.cargoCapacity ?? '—'} t)
              </span>
            </div>
            <div className="white-rule" />
            {ship.cargo.inventory.length > 0 ? (
              <div className="space-y-1.5">
                {ship.cargo.inventory.map(item => (
                  <div key={item.name} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-white/[0.03] border" style={{ borderColor: 'var(--t-border-subtle)' }}>
                    <span className="text-white font-bold">{item.localizedName}</span>
                    <span className="text-zinc-300">{item.count} t{item.stolen > 0 ? ' (Stolen)' : ''}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-zinc-400">Cargo bay empty.</div>
            )}

            {lo && (
              <div className="pt-2 border-t space-y-1 text-zinc-400" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <div className="flex justify-between"><span>Hull Value</span><span className="text-white">{formatCredits(lo.hullValue)}</span></div>
                <div className="flex justify-between"><span>Modules Value</span><span className="text-white">{formatCredits(lo.modulesValue)}</span></div>
                <div className="flex justify-between"><span>Total Ship Value</span><span className="font-bold text-white">{formatCredits(lo.hullValue + lo.modulesValue)}</span></div>
              </div>
            )}
          </div>
        </div>

        {/* Installed Ship Modules & Engineering Matrix */}
        <div className="hud-panel rounded p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold tracking-widest text-white flex items-center gap-2">
              <Wrench className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
              SHIP SYSTEMS &amp; ENGINEERING ({modules.length} MODULES)
            </span>
            <div className="flex flex-wrap gap-1">
              {(['ALL', 'Core', 'Optional', 'Hardpoint', 'Utility'] as const).map(cat => (
                <button
                  key={cat}
                  onClick={() => setModFilter(cat)}
                  className="px-2.5 py-1 rounded font-bold cursor-pointer"
                  style={{
                    background: modFilter === cat ? 'var(--t-accent)' : 'rgba(255,255,255,0.06)',
                    color: modFilter === cat ? '#fff' : 'var(--t-muted)'
                  }}
                >
                  {cat.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="white-rule" />

          {modules.length === 0 ? (
            <div className="text-zinc-400 py-4 text-center">No Loadout telemetry recorded yet.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {modules.map((m, idx) => {
                const hp = Math.round(m.health * 100);
                return (
                  <div
                    key={`${m.slot}-${idx}`}
                    className="p-2.5 rounded border bg-white/[0.025] space-y-1.5"
                    style={{ borderColor: hp < 95 ? 'rgba(245,158,11,0.5)' : 'var(--t-border-subtle)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-zinc-400 truncate">{m.slot}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${m.on ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-800 text-zinc-500'}`}>
                          {m.on ? 'ON' : 'OFF'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/10 text-white">P{m.priority}</span>
                        <span className={`font-bold ${hp < 90 ? 'text-red-400' : hp < 99 ? 'text-amber-300' : 'text-emerald-300'}`}>
                          {hp}%
                        </span>
                      </div>
                    </div>
                    <div className="font-bold text-white truncate">{m.displayName}</div>
                    {m.blueprint && (
                      <div className="text-[11px] text-sky-300 truncate">
                        ✦ G{m.engineeringLevel ?? '?'} {m.blueprint}
                        {m.experimentalEffect ? ` · ${m.experimentalEffect}` : ''}
                      </div>
                    )}
                    {m.ammoInHopper !== null && (
                      <div className="text-[11px] text-zinc-400">
                        Ammo: {m.ammoInClip ?? 0} / {m.ammoInHopper}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const PerformanceStatBar: React.FC<{
  label: string;
  value: string;
  subLabel?: string;
  pct: number;
  color: string;
  segments?: number;
}> = ({ label, value, subLabel, pct, color, segments = 16 }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const filledCount = Math.round((clamped / 100) * segments);
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="text-zinc-400 tracking-wider font-bold">{label}</span>
        <div className="flex items-baseline gap-2 min-w-0">
          {subLabel && <span className="text-[10px] text-zinc-500 truncate">{subLabel}</span>}
          <span className="text-white font-bold shrink-0">{value}</span>
        </div>
      </div>
      <div className="flex gap-[3px] h-2">
        {Array.from({ length: segments }, (_, i) => {
          const lit = i < filledCount;
          return (
            <div
              key={i}
              className="flex-1 rounded-[1px] transition-all duration-300"
              style={{
                background: lit ? color : 'rgba(255,255,255,0.08)',
                boxShadow: lit ? `0 0 6px ${color}55` : 'none',
                opacity: lit ? 0.82 + (i / segments) * 0.18 : 1
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

const PipDisplay: React.FC<{ pips: number[] }> = ({ pips }) => {
  const labels = ['SYS', 'ENG', 'WEP'];
  return (
    <div className="grid grid-cols-3 gap-2">
      {labels.map((lbl, i) => {
        const val = pips?.[i] ?? 4; // 0..8 half pips
        return (
          <div key={lbl} className="p-1.5 rounded bg-white/[0.03] border text-center" style={{ borderColor: 'var(--t-border-subtle)' }}>
            <div className="text-[10px] text-zinc-400 mb-1">{lbl}</div>
            <div className="flex gap-0.5 justify-center">
              {[0, 1, 2, 3].map(slot => {
                const fill = Math.max(0, Math.min(2, val - slot * 2));
                return (
                  <div
                    key={slot}
                    className="h-2 flex-1 rounded-sm"
                    style={{
                      background: fill === 2 ? 'var(--t-accent)' : fill === 1 ? 'rgba(255,46,76,0.45)' : 'rgba(255,255,255,0.1)'
                    }}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const MetricBox: React.FC<{ label: string; value: string; accent?: string }> = ({ label, value, accent }) => (
  <div className="p-2.5 rounded border bg-white/[0.03]" style={{ borderColor: 'var(--t-border-subtle)' }}>
    <div className="text-[10px] text-zinc-400">{label}</div>
    <div className="text-sm font-bold mt-0.5 truncate" style={{ color: accent ?? '#ffffff' }}>{value}</div>
  </div>
);

const StatusPill: React.FC<{ icon: React.ComponentType<{ className?: string }>; label: string; active: boolean }> = ({ icon: Icon, label, active }) => (
  <span
    className="flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-bold"
    style={{
      borderColor: active ? 'var(--t-accent)' : 'var(--t-border-subtle)',
      background: active ? 'var(--t-accent-soft)' : 'transparent',
      color: active ? '#fff' : '#52525b'
    }}
  >
    <Icon className="w-3 h-3" /> {label}
  </span>
);
