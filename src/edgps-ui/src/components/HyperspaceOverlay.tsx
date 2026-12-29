import React, { useEffect, useRef } from 'react';
import { getStarColor } from '../types';

interface HyperspaceOverlayProps {
  visible: boolean;
  visualMode?: 'galaxy_vector' | 'tunnel';
  destinationName: string;
  starClass: string | null;
  isScoopable: boolean;
  remainingJumps: number | null;
  fuelLevel: number;
  fuelCapacity: number;
  edsmKnown: boolean | null;
  theme: 'crimson' | 'amber' | 'cyan';
  onDismiss: () => void;
}

export const HyperspaceOverlay: React.FC<HyperspaceOverlayProps> = ({
  visible,
  visualMode = 'galaxy_vector',
  destinationName,
  starClass,
  isScoopable,
  remainingJumps,
  fuelLevel,
  fuelCapacity,
  edsmKnown,
  theme,
  onDismiss
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!visible || visualMode !== 'tunnel') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const accent = theme === 'amber' ? '#ff8c24' : theme === 'cyan' ? '#22d3ee' : '#ff2e4c';
    const stars = Array.from({ length: 260 }, () => ({
      x: (Math.random() - 0.5) * window.innerWidth,
      y: (Math.random() - 0.5) * window.innerHeight,
      z: Math.random() * 650 + 40,
      accented: Math.random() < 0.38
    }));

    let animId = 0;
    const draw = () => {
      animId = requestAnimationFrame(draw);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const speed = 28;

      for (const s of stars) {
        const prevZ = s.z;
        s.z -= speed;
        if (s.z <= 8) {
          s.z = 650;
          s.x = (Math.random() - 0.5) * canvas.width;
          s.y = (Math.random() - 0.5) * canvas.height;
          continue;
        }
        ctx.strokeStyle = s.accented ? accent : '#ffffff';
        ctx.lineWidth = Math.max(1, (1 - s.z / 650) * 2.8);
        ctx.beginPath();
        ctx.moveTo(cx + (s.x / prevZ) * 340, cy + (s.y / prevZ) * 340);
        ctx.lineTo(cx + (s.x / s.z) * 340, cy + (s.y / s.z) * 340);
        ctx.stroke();
      }
    };
    draw();

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, [visible, visualMode, theme]);

  if (!visible) return null;

  const starCol = getStarColor(starClass);

  // Compact telemetry banner positioned cleanly below the 2-tier header AND toast slot (zero overlap!)
  if (visualMode === 'galaxy_vector') {
    return (
      <div className="fixed top-[168px] left-1/2 -translate-x-1/2 z-50 pointer-events-auto max-w-[92vw]">
        <div
          className="px-5 py-3 hud-panel hud-cut flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs mono"
          style={{ borderColor: '#34d399', boxShadow: '0 0 32px rgba(52,211,153,0.28)' }}
        >
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="tracking-[0.22em] font-bold text-emerald-300">HYPERSPACE TRANSIT</span>
          </div>
          <span className="text-zinc-600">|</span>
          <span className="text-sm font-bold text-white tracking-wide">{destinationName || 'ACQUIRING TARGET...'}</span>
          {starClass && (
            <span className="px-2 py-0.5 rounded font-bold bg-white text-black flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full inline-block border border-black/30" style={{ background: starCol }} />
              {starClass === 'H' ? 'BLACK HOLE' : `CLASS ${starClass}`}
            </span>
          )}
          <span className={`px-2 py-0.5 rounded font-bold ${isScoopable ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>
            {isScoopable ? 'SCOOPABLE' : 'NON-SCOOPABLE'}
          </span>
          {edsmKnown !== null && (
            <span className="px-2 py-0.5 rounded font-bold" style={{ background: edsmKnown ? 'rgba(255,255,255,0.12)' : 'var(--t-accent-soft)', color: edsmKnown ? '#fff' : 'var(--t-accent)' }}>
              {edsmKnown ? 'EDSM KNOWN' : 'EDSM NEW'}
            </span>
          )}
          <span className="text-zinc-300">
            JUMPS: <strong className="text-white">{remainingJumps ?? '—'}</strong>
          </span>
          <span className="text-zinc-300">
            FUEL: <strong style={{ color: 'var(--t-accent)' }}>{fuelLevel.toFixed(1)}/{fuelCapacity.toFixed(0)}t</strong>
          </span>
          <button
            onClick={onDismiss}
            className="px-1.5 py-0.5 rounded border text-[10px] text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
            style={{ borderColor: 'var(--t-border-subtle)' }}
            title="Dismiss hyperspace banner"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/92">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
      <div className="relative z-10 max-w-lg w-full mx-4 px-7 py-6 hud-panel hud-cut text-center" style={{ borderColor: 'var(--t-accent)', boxShadow: '0 0 46px var(--t-accent-glow)' }}>
        <div className="text-xs mono tracking-[0.28em] font-bold animate-pulse mb-1.5" style={{ color: 'var(--t-accent)' }}>
          FRAME SHIFT DRIVE // HYPERSPACE TRANSIT
        </div>
        <div className="text-2xl font-bold mono tracking-wide text-white mb-3">
          {destinationName || 'ACQUIRING TARGET...'}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 mb-4 text-xs mono">
          {starClass && (
            <span className="px-2.5 py-0.5 rounded font-bold bg-white text-black flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full inline-block border border-black/30" style={{ background: starCol }} />
              {starClass === 'H' ? 'BLACK HOLE' : `CLASS ${starClass} STAR`}
            </span>
          )}
          <span className={`px-2.5 py-0.5 rounded font-bold ${isScoopable ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>
            {isScoopable ? 'SCOOPABLE (KGBFOAM)' : 'NON-SCOOPABLE'}
          </span>
          {edsmKnown !== null && (
            <span className="px-2.5 py-0.5 rounded font-bold" style={{ background: edsmKnown ? 'rgba(255,255,255,0.12)' : 'var(--t-accent-soft)', color: edsmKnown ? '#fff' : 'var(--t-accent)' }}>
              {edsmKnown ? 'EDSM: KNOWN' : 'EDSM: NOT ON RECORD'}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs mono mb-4">
          <div className="p-2.5 rounded border bg-black/60" style={{ borderColor: 'var(--t-border-subtle)' }}>
            <div className="text-zinc-400">REMAINING JUMPS</div>
            <div className="font-bold text-white text-sm mt-0.5">{remainingJumps ?? '—'}</div>
          </div>
          <div className="p-2.5 rounded border bg-black/60" style={{ borderColor: 'var(--t-border-subtle)' }}>
            <div className="text-zinc-400">FUEL LEVEL</div>
            <div className="font-bold text-sm mt-0.5" style={{ color: 'var(--t-accent)' }}>
              {fuelLevel.toFixed(1)} / {fuelCapacity.toFixed(0)} t
            </div>
          </div>
        </div>

        <button
          onClick={onDismiss}
          className="text-xs mono text-zinc-400 hover:text-white cursor-pointer underline"
        >
          Dismiss Overlay
        </button>
      </div>
    </div>
  );
};
