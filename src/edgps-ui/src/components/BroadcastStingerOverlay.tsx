import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CepheusLogo } from './CepheusLogo';

interface BroadcastStingerOverlayProps {
  /** Non-null when a genuine async operation is loading (EDSM fetch, archive rebuild, etc.). */
  loadingLabel: string | null;
  /** Optional subtitle below the status line (e.g. system name). */
  loadingSubLabel?: string | null;
  /** Mode from Settings -> Director & OBS. */
  mode: 'off' | 'loading_only' | 'all_transitions';
  /** Imperative one-shot broadcast wipe trigger (used for Test button & 'all_transitions' view switches). */
  stingerPulse?: { seq: number; label: string; subLabel?: string; durationMs?: number } | null;
}

/**
 * Broadcast-grade C.E.P.H.E.U.S. loading & transition stinger overlay.
 * Uses a single ref-backed state machine so rapid back-to-back events (e.g. FSD arrival + fast honk)
 * can never race, deadlock, or leave the overlay stuck visible.
 */
export const BroadcastStingerOverlay: React.FC<BroadcastStingerOverlayProps> = ({
  loadingLabel,
  loadingSubLabel,
  mode,
  stingerPulse
}) => {
  const [visible, setVisible] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [displayLabel, setDisplayLabel] = useState('SYNCHRONIZING TELEMETRY…');
  const [displaySub, setDisplaySub] = useState<string | null>(null);

  // Authoritative refs (never stale across async timeouts or rapid event bursts)
  const visibleRef = useRef(false);
  const fadingRef = useRef(false);
  const shownAtRef = useRef(0);
  const pulseActiveRef = useRef(false);
  const loadingLabelRef = useRef<string | null>(loadingLabel);
  const loadingSubRef = useRef<string | null | undefined>(loadingSubLabel);
  const modeRef = useRef(mode);

  const delayTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const lastPulseSeqRef = useRef(0);

  loadingLabelRef.current = loadingLabel;
  loadingSubRef.current = loadingSubLabel;
  modeRef.current = mode;

  const clearHideTimers = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const clearDelayTimer = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
  }, []);

  const syncVisibility = useCallback(() => {
    const wantsPulse = pulseActiveRef.current;
    const wantsLoading = modeRef.current !== 'off' && Boolean(loadingLabelRef.current);

    if (wantsPulse || wantsLoading) {
      clearHideTimers();
      if (!wantsPulse && loadingLabelRef.current) {
        setDisplayLabel(loadingLabelRef.current);
        setDisplaySub(loadingSubRef.current ?? null);
      }

      if (visibleRef.current) {
        if (fadingRef.current) {
          fadingRef.current = false;
          setFadingOut(false);
        }
        return;
      }

      if (wantsPulse) {
        // Imperative stinger wipe shows immediately
        clearDelayTimer();
        shownAtRef.current = performance.now();
        visibleRef.current = true;
        fadingRef.current = false;
        setFadingOut(false);
        setVisible(true);
      } else if (delayTimerRef.current === null) {
        // Async loading hold waits 180ms so instant local loads never flicker
        delayTimerRef.current = window.setTimeout(() => {
          delayTimerRef.current = null;
          if (modeRef.current === 'off' || (!pulseActiveRef.current && !loadingLabelRef.current)) return;
          shownAtRef.current = performance.now();
          visibleRef.current = true;
          fadingRef.current = false;
          setFadingOut(false);
          setVisible(true);
        }, 180);
      }
      return;
    }

    // Neither pulse nor loading is active -> cleanly dismiss
    clearDelayTimer();
    if (!visibleRef.current) return;
    if (fadingRef.current || hideTimerRef.current !== null) return;

    const elapsed = performance.now() - shownAtRef.current;
    const remaining = Math.max(0, 280 - elapsed);
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      // Double-check nothing reactivated during dwell wait
      if (pulseActiveRef.current || (modeRef.current !== 'off' && Boolean(loadingLabelRef.current))) {
        return;
      }
      fadingRef.current = true;
      setFadingOut(true);
      fadeTimerRef.current = window.setTimeout(() => {
        fadeTimerRef.current = null;
        if (pulseActiveRef.current || (modeRef.current !== 'off' && Boolean(loadingLabelRef.current))) {
          fadingRef.current = false;
          setFadingOut(false);
          return;
        }
        visibleRef.current = false;
        fadingRef.current = false;
        setVisible(false);
        setFadingOut(false);
      }, 220);
    }, remaining);
  }, [clearDelayTimer, clearHideTimers]);

  // Imperative one-shot stinger wipes (Preview button or 'all_transitions' view switches)
  useEffect(() => {
    if (!stingerPulse || stingerPulse.seq === 0 || stingerPulse.seq === lastPulseSeqRef.current) return;
    lastPulseSeqRef.current = stingerPulse.seq;

    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }

    setDisplayLabel(stingerPulse.label);
    setDisplaySub(stingerPulse.subLabel ?? null);
    pulseActiveRef.current = true;
    syncVisibility();

    const holdMs = Math.max(180, stingerPulse.durationMs ?? 440);
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null;
      pulseActiveRef.current = false;
      syncVisibility();
    }, holdMs);
  }, [stingerPulse, syncVisibility]);

  // Sync whenever loading props or mode change
  useEffect(() => {
    if (mode === 'off' && !pulseActiveRef.current) {
      clearDelayTimer();
      clearHideTimers();
      visibleRef.current = false;
      fadingRef.current = false;
      setVisible(false);
      setFadingOut(false);
      return;
    }
    syncVisibility();
  }, [loadingLabel, loadingSubLabel, mode, syncVisibility, clearDelayTimer, clearHideTimers]);

  // Cleanup all timers solely on unmount
  useEffect(() => () => {
    clearDelayTimer();
    clearHideTimers();
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
  }, [clearDelayTimer, clearHideTimers]);

  if (!visible) return null;

  return (
    <div
      className={`fixed inset-0 z-[85] flex flex-col items-center justify-center transition-opacity duration-200 select-none pointer-events-none ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
      style={{
        background:
          'radial-gradient(circle at 50% 46%, rgba(16, 20, 28, 0.94) 0%, rgba(4, 6, 10, 0.97) 58%, rgba(0, 0, 0, 0.99) 100%)',
        backdropFilter: 'blur(8px)'
      }}
    >
      {/* Subtle CRT scanlines + top/bottom telemetry wipe bars */}
      <div className="scanlines absolute inset-0" />
      <div
        className="absolute top-0 left-0 right-0 h-[2px] stinger-wipe-bar"
        style={{ background: 'linear-gradient(90deg, transparent, var(--t-accent), #ffffff, var(--t-accent), transparent)' }}
      />
      <div
        className="absolute bottom-0 left-0 right-0 h-[2px] stinger-wipe-bar"
        style={{ background: 'linear-gradient(90deg, transparent, var(--t-accent), #ffffff, var(--t-accent), transparent)' }}
      />

      {/* Corner NASA optical brackets */}
      <div className="absolute top-6 left-6 w-7 h-7 border-t-2 border-l-2 opacity-65" style={{ borderColor: 'var(--t-accent)' }} />
      <div className="absolute top-6 right-6 w-7 h-7 border-t-2 border-r-2 opacity-65" style={{ borderColor: 'var(--t-accent)' }} />
      <div className="absolute bottom-6 left-6 w-7 h-7 border-b-2 border-l-2 opacity-65" style={{ borderColor: 'var(--t-accent)' }} />
      <div className="absolute bottom-6 right-6 w-7 h-7 border-b-2 border-r-2 opacity-65" style={{ borderColor: 'var(--t-accent)' }} />

      {/* Center Mission Patch Emblem + Astrometric Telemetry Ring */}
      <div
        className={`relative z-10 flex flex-col items-center text-center px-6 mono transition-transform duration-200 ${
          fadingOut ? 'scale-95' : 'scale-100'
        }`}
      >
        <div className="relative w-32 h-32 mb-5 flex items-center justify-center">
          <div
            className="absolute inset-0 rounded-full border-2 border-dashed animate-spin"
            style={{ borderColor: 'var(--t-accent)', animationDuration: '9s' }}
          />
          <div
            className="absolute inset-2.5 rounded-full border border-white/30 animate-spin"
            style={{ animationDuration: '5.5s', animationDirection: 'reverse' }}
          />
          <CepheusLogo size={82} className="relative z-10" />
        </div>

        <div className="text-[11px] font-bold tracking-[0.34em] text-zinc-400">
          C.E.P.H.E.U.S. // STANDBY
        </div>
        <div className="mt-1.5 text-base sm:text-lg font-bold tracking-[0.22em] text-white uppercase">
          {displayLabel}
        </div>
        {displaySub && (
          <div className="mt-1 text-xs font-bold tracking-[0.16em]" style={{ color: 'var(--t-accent)' }}>
            {displaySub}
          </div>
        )}

        {/* Animated Segmented Telemetry Bar */}
        <div
          className="mt-5 w-64 sm:w-80 h-1.5 rounded-full overflow-hidden border bg-black/80"
          style={{ borderColor: 'var(--t-border-subtle)' }}
        >
          <div
            className="h-full w-1/2 rounded-full stinger-scan-bar"
            style={{
              background: 'linear-gradient(90deg, transparent, var(--t-accent) 45%, #ffffff 70%, transparent)'
            }}
          />
        </div>
      </div>
    </div>
  );
};
