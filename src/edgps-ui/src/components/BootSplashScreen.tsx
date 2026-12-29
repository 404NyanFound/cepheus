import React, { useEffect, useState } from 'react';
import { CepheusLogo } from './CepheusLogo';
import type { ArchiveIntegrityReport, CommanderSnapshot, DatabaseStats } from '../types';

interface BootSplashScreenProps {
  visible: boolean;
  dataReady: boolean;
  commander: CommanderSnapshot | null;
  stats: DatabaseStats | null;
  integrityReport: ArchiveIntegrityReport | null;
  onComplete: () => void;
}

export const BootSplashScreen: React.FC<BootSplashScreenProps> = ({
  visible,
  dataReady,
  commander,
  stats,
  integrityReport,
  onComplete
}) => {
  const [step, setStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    if (!visible) {
      setStep(0);
      setProgress(0);
      setFadingOut(false);
      return;
    }

    const timers: number[] = [];
    const schedule = [
      { ms: 160, s: 1, p: 18 },
      { ms: 460, s: 2, p: 36 },
      { ms: 780, s: 3, p: 58 },
      { ms: 1120, s: 4, p: 78 },
      { ms: 1480, s: 5, p: 94 },
      { ms: 1850, s: 6, p: 100 }
    ];

    schedule.forEach(item => {
      timers.push(window.setTimeout(() => {
        setStep(item.s);
        setProgress(item.p);
      }, item.ms));
    });

    return () => timers.forEach(id => window.clearTimeout(id));
  }, [visible]);

  // Once animation reaches 100% AND bootstrap data is ready, fade smoothly into the 3D terminal
  useEffect(() => {
    if (!visible || step < 6 || !dataReady) return;
    const t1 = window.setTimeout(() => setFadingOut(true), 280);
    const t2 = window.setTimeout(() => onComplete(), 720);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [visible, step, dataReady, onComplete]);

  if (!visible) return null;

  const sysCount = stats?.totalSystems ?? 0;
  const bodyCount = stats?.totalBodies ?? 0;
  const baryCount = stats?.totalBarycenters ?? 0;
  const cmdrName = commander?.commanderName ?? '404NyanFound';
  const shipLabel = commander?.shipName
    ? `${commander.shipName}${commander.shipIdent ? ` [${commander.shipIdent}]` : ''}`
    : 'ACTIVE EXPLORATION VESSEL';

  const integrityOk = integrityReport ? integrityReport.databaseOk : true;
  const completeSys = integrityReport?.completeSystems ?? sysCount;
  const incompleteSys = integrityReport?.incompleteSystems ?? 0;

  const lines = [
    { minStep: 1, text: 'INIT C.E.P.H.E.U.S. KERNEL v2.0 // CARTOGRAPHIC EXPLORATION SUITE', ok: 'BOOT' },
    {
      minStep: 2,
      text: `SQLITE WAL INTEGRITY AUDIT (PRAGMA QUICK_CHECK: ${(integrityReport?.pragmaStatus ?? 'OK').toUpperCase()})`,
      ok: integrityOk ? 'VERIFIED' : 'WARN'
    },
    {
      minStep: 3,
      text: `SYSTEM COMPLETENESS AUDIT: ${sysCount.toLocaleString()} SYS · ${completeSys.toLocaleString()} COMPLETE · ${incompleteSys.toLocaleString()} INCOMPLETE`,
      ok: incompleteSys > 0 ? 'GAP-FILL' : 'COMPLETE'
    },
    { minStep: 4, text: `AUTHENTICATING CMDR [${cmdrName.toUpperCase()}] // ${shipLabel.toUpperCase()}`, ok: 'LOCKED' },
    { minStep: 5, text: `INDEXING ${bodyCount.toLocaleString()} BODIES · ${baryCount.toLocaleString()} BARYCENTERS · KEPLERIAN 3D ORRERY`, ok: 'INDEXED' },
    { minStep: 6, text: 'LINKING JOURNAL STREAM · EDSM · EDDN ZMQ RELAY · DISCORD · TWITCH', ok: 'ONLINE' }
  ];

  return (
    <div
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black transition-opacity duration-500 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Subtle radial crimson deep-space glow */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: 'radial-gradient(circle at 50% 44%, rgba(255,46,76,0.14) 0%, rgba(0,0,0,0.96) 55%, #000 100%)'
        }}
      />
      <div className="scanlines absolute inset-0" />

      <div className="relative z-10 w-full max-w-2xl px-6 text-center mono">
        {/* Animated Astrometric Crest */}
        <div className="relative w-32 h-32 mx-auto mb-6 flex items-center justify-center">
          <div
            className="absolute inset-0 rounded-full border-2 border-dashed animate-spin"
            style={{ borderColor: 'var(--t-accent)', animationDuration: '14s' }}
          />
          <div
            className="absolute inset-3 rounded-full border border-white/35 animate-spin"
            style={{ animationDuration: '9s', animationDirection: 'reverse' }}
          />
          <CepheusLogo size={72} className="relative z-10" />
        </div>

        {/* Title */}
        <div className="text-3xl sm:text-4xl font-bold tracking-[0.34em] text-white">
          C.E.P.H.E.U.S.
        </div>
        <div className="text-xs tracking-[0.22em] mt-2 font-bold" style={{ color: 'var(--t-accent)' }}>
          CARTOGRAPHIC EXPLORATION, PLANETARY HIERARCHY &amp; EXOPLANET UTILITY SUITE
        </div>
        <div className="text-xs text-zinc-400 tracking-widest mt-1">
          BY 404NYANFOUND // ODYSSEY DEEP-SPACE CARTOGRAPHY OS
        </div>

        <div className="white-rule my-6" />

        {/* Live Telemetry Boot Sequence */}
        <div className="text-left space-y-1.5 bg-white/[0.025] border rounded p-4 min-h-[156px]" style={{ borderColor: 'var(--t-border-subtle)' }}>
          {lines.map((line, idx) =>
            step >= line.minStep ? (
              <div key={idx} className="flex items-center justify-between gap-3 text-xs">
                <span className="text-zinc-200 truncate">
                  <span style={{ color: 'var(--t-accent)' }}>&gt;</span> {line.text}
                </span>
                <span className="shrink-0 font-bold text-emerald-400">[{line.ok}]</span>
              </div>
            ) : null
          )}
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="flex justify-between text-xs mb-1.5">
            <span className="text-zinc-400 tracking-widest">
              {progress >= 100 && dataReady ? 'TERMINAL READY — ENGAGING STARFIELD' : 'INITIALIZING SUBSYSTEMS...'}
            </span>
            <span className="text-white font-bold">{progress}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full overflow-hidden bg-white/15">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${progress}%`,
                background: 'linear-gradient(90deg, var(--t-accent), #ffffff)',
                boxShadow: '0 0 14px var(--t-accent)'
              }}
            />
          </div>
        </div>

        <button
          onClick={onComplete}
          className="mt-5 text-xs text-zinc-500 hover:text-white tracking-widest cursor-pointer transition"
        >
          [ SKIP INITIALIZATION ]
        </button>
      </div>
    </div>
  );
};
