import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Radio } from 'lucide-react';
import type { EddnBlip, EddnStatusSnapshot } from '../types';

const TERMINAL_PREFS_KEY = 'cepheus_eddn_terminal_prefs_v1';

function loadTerminalPrefs(): { minimized: boolean; notableOnly: boolean } {
  try {
    const raw = window.localStorage.getItem(TERMINAL_PREFS_KEY);
    if (!raw) return { minimized: false, notableOnly: false };
    const p = JSON.parse(raw);
    return {
      minimized: Boolean(p.minimized),
      notableOnly: Boolean(p.notableOnly)
    };
  } catch {
    return { minimized: false, notableOnly: false };
  }
}

interface IncomingTransmissionsTerminalProps {
  blips: EddnBlip[];
  status: EddnStatusSnapshot;
  leftOffsetPx: number;
  rightOffsetPx?: number;
  bottomOffsetPx?: number;
  onFocusBlip: (blip: EddnBlip) => void;
}

function formatUtcTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toISOString().slice(11, 19);
  } catch {
    return '--:--:--';
  }
}

export const IncomingTransmissionsTerminal: React.FC<IncomingTransmissionsTerminalProps> = ({
  blips,
  status,
  leftOffsetPx,
  rightOffsetPx = 16,
  bottomOffsetPx = 64,
  onFocusBlip
}) => {
  const initialPrefs = useMemo(() => loadTerminalPrefs(), []);
  const [minimized, setMinimized] = useState(initialPrefs.minimized);
  const [notableOnly, setNotableOnly] = useState(initialPrefs.notableOnly);

  useEffect(() => {
    try {
      window.localStorage.setItem(TERMINAL_PREFS_KEY, JSON.stringify({ minimized, notableOnly }));
    } catch {
      // Ignore storage errors
    }
  }, [minimized, notableOnly]);

  const visibleBlips = useMemo(() => {
    const filtered = notableOnly
      ? blips.filter(
          b =>
            b.kind === 'exotic' ||
            b.kind === 'highvalue' ||
            b.kind === 'nearby' ||
            b.kind === 'edsm_sync' ||
            b.kind === 'archive_fill'
        )
      : blips;
    // Render chronologically (oldest at top, newest streaming in at bottom like a CRT radio log)
    return filtered.slice(0, 7).reverse();
  }, [blips, notableOnly]);

  return (
    <div
      className="pointer-events-auto absolute z-20 transition-all duration-300"
      style={{
        left: `${leftOffsetPx}px`,
        bottom: `${bottomOffsetPx}px`,
        width: minimized ? '252px' : `min(430px, max(252px, calc(100vw - ${leftOffsetPx + rightOffsetPx + 20}px)))`,
        minWidth: '252px'
      }}
    >
      <div
        className="rounded border overflow-hidden mono text-[11px]"
        style={{
          background: 'rgba(3, 4, 7, 0.90)',
          borderColor: status.listenerConnected ? 'rgba(34, 211, 238, 0.35)' : 'var(--t-border-subtle)',
          boxShadow: '0 0 24px rgba(0, 0, 0, 0.82), inset 0 0 20px rgba(34, 211, 238, 0.04)'
        }}
      >
        {/* Terminal Header Bar */}
        <div
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b"
          style={{ borderColor: 'rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.65)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Radio
              className={`w-3 h-3 shrink-0 ${status.listenerConnected ? 'text-cyan-400 animate-pulse' : 'text-zinc-500'}`}
            />
            <span className="font-bold tracking-[0.16em] text-[10px] text-cyan-300 truncate">
              INCOMING TRANSMISSIONS
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!minimized && (
              <button
                onClick={() => setNotableOnly(v => !v)}
                className="px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer border transition"
                style={{
                  borderColor: notableOnly ? 'var(--t-accent)' : 'rgba(255,255,255,0.14)',
                  color: notableOnly ? '#fff' : '#a1a1aa',
                  background: notableOnly ? 'var(--t-accent-soft)' : 'transparent'
                }}
                title="Toggle between all exploration transmissions and notable (exotic, high-value, nearby, EDSM sync & archive fills)"
              >
                {notableOnly ? 'NOTABLE' : 'ALL RX'}
              </button>
            )}
            <button
              onClick={() => setMinimized(v => !v)}
              className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
              title={minimized ? 'Expand Incoming Transmissions terminal' : 'Minimize terminal'}
            >
              {minimized ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* CRT Subspace Log Body */}
        {!minimized && (
          <div className="px-2.5 py-2 space-y-1 max-h-36 overflow-hidden relative">
            {visibleBlips.length === 0 ? (
              <div className="text-zinc-500 text-[10px] py-1">
                &gt; LISTENING ON EDDN SUBSPACE RELAY...{' '}
                <span className="inline-block w-1.5 h-3 align-middle bg-cyan-400 animate-pulse" />
              </div>
            ) : (
              visibleBlips.map((b, idx) => {
                const isLatest = idx === visibleBlips.length - 1;
                const glyph =
                  b.kind === 'nearby'
                    ? '⚠'
                    : b.kind === 'edsm_sync'
                      ? '⇅'
                      : b.kind === 'archive_fill'
                        ? '✦'
                        : b.kind === 'exotic'
                          ? '◆'
                          : b.kind === 'highvalue'
                            ? '◈'
                            : '▸';
                const accent =
                  b.kind === 'nearby'
                    ? '#f59e0b'
                    : b.kind === 'edsm_sync'
                      ? '#a78bfa'
                      : b.kind === 'archive_fill'
                        ? '#22d3ee'
                        : b.kind === 'exotic'
                          ? '#ff2e4c'
                          : b.kind === 'highvalue'
                            ? '#34d399'
                            : '#38bdf8';

                return (
                  <div
                    key={b.id}
                    onClick={() => onFocusBlip(b)}
                    className="flex items-center justify-between gap-2 text-[10px] leading-tight cursor-pointer rounded px-1 py-0.5 hover:bg-white/[0.07] transition-opacity"
                    style={{ opacity: isLatest ? 1 : 0.72 + (idx / Math.max(1, visibleBlips.length)) * 0.22 }}
                    title="Click to pan 3D Galaxy Map to transmission source"
                  >
                    <span className="truncate min-w-0">
                      <span className="text-zinc-500">[{formatUtcTime(b.timestampUtc)}]</span>{' '}
                      <span className="font-bold" style={{ color: accent }}>
                        {glyph}
                      </span>{' '}
                      <span className="text-zinc-100 font-bold">{b.systemName}</span>
                      <span className="text-zinc-400"> · {b.detail}</span>
                    </span>
                    {b.distanceFromCmdrLy !== null && (
                      <span className="text-zinc-500 shrink-0 tabular-nums">
                        {Math.round(b.distanceFromCmdrLy).toLocaleString()} Ly
                      </span>
                    )}
                  </div>
                );
              })
            )}

            {/* Blinking Lofi Subspace Cursor Line */}
            <div className="flex items-center justify-between pt-1 border-t text-[9px] text-zinc-500" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
              <span className="flex items-center gap-1">
                <span className="text-cyan-400">&gt;</span>
                <span>
                  RX {status.rxPerSecond >= 1 ? `${status.rxPerSecond.toFixed(1)}/s` : `${status.rxPerMinute}/m`} · TX {status.txPerMinute}/m
                </span>
                <span className="inline-block w-1.5 h-2.5 bg-cyan-400/85 animate-pulse ml-0.5" />
              </span>
              <span className="text-zinc-600">SUBSPACE // 9500</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
