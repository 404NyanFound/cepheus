import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Globe2, LocateFixed, ZoomIn, ZoomOut } from 'lucide-react';
import type { JumpHistoryRecord, StarSystemSummary } from '../types';

interface GalacticInsetMapProps {
  target: {
    displayName: string;
    x: number;
    y: number;
    z: number;
    distanceFromSol: number;
    primaryStarClass?: string | null;
  };
  dataSource: 'local' | 'edsm';
  distanceFromShip: number | null;
  systems: StarSystemSummary[];
  jumpHistory: JumpHistoryRecord[];
  currentSystem: StarSystemSummary | null;
  onOpenInGalaxy?: () => void;
}

const LANDMARKS = [
  { name: 'SOL', x: 0, y: 0, z: 0, color: '#facc15' },
  { name: 'COLONIA', x: -9530.5, y: -910.28, z: 19808.13, color: '#38bdf8' },
  { name: 'GREAT ANNIHILATOR', x: -249.4, y: 21.1, z: 22999.4, color: '#c084fc' },
  { name: 'SAG A*', x: 25.22, y: -20.91, z: 25899.97, color: '#f43f5e' },
  { name: 'BEAGLE', x: -1111.56, y: -134.22, z: 65269.75, color: '#34d399' }
];

export const GalacticInsetMap: React.FC<GalacticInsetMapProps> = ({
  target,
  dataSource,
  distanceFromShip,
  systems,
  jumpHistory,
  currentSystem,
  onOpenInGalaxy
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewScope, setViewScope] = useState<'sector' | 'galaxy'>('sector');
  const [zoomFactor, setZoomFactor] = useState<number>(1.0);

  // Reset zoom factor when switching target or view scope
  useEffect(() => {
    setZoomFactor(1.0);
  }, [target.displayName, viewScope]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let lastDrawMs = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const draw = (timeMs: number) => {
      if (document.hidden || (lastDrawMs > 0 && timeMs - lastDrawMs < 50)) {
        raf = window.requestAnimationFrame(draw);
        return;
      }
      lastDrawMs = timeMs;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(180, Math.floor(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep space background
      ctx.fillStyle = '#050609';
      ctx.fillRect(0, 0, w, h);

      // Determine projection center & zoomed span (Elite X = East/West, Z = South->North toward Sag A*)
      let centerX = target.x;
      let centerZ = target.z;
      let baseSpanLy = 2400;

      if (viewScope === 'sector') {
        if (currentSystem) {
          const dx = target.x - currentSystem.x;
          const dz = target.z - currentSystem.z;
          const planarDist = Math.hypot(dx, dz);
          if (planarDist < 80) {
            // Very close to ship: tight 320 Ly neighborhood zoom!
            centerX = (target.x + currentSystem.x) * 0.5;
            centerZ = (target.z + currentSystem.z) * 0.5;
            baseSpanLy = 320;
          } else if (planarDist <= 9000) {
            // Frame both target & current ship comfortably with generous margins
            centerX = (target.x + currentSystem.x) * 0.5;
            centerZ = (target.z + currentSystem.z) * 0.5;
            baseSpanLy = Math.max(600, planarDist * 1.9);
          } else {
            // Far remote system (e.g., Sol / Colonia / Beagle): focus tightly on target sector
            centerX = target.x;
            centerZ = target.z;
            baseSpanLy = 4200;
          }
        } else {
          centerX = target.x;
          centerZ = target.z;
          baseSpanLy = 2600;
        }
      } else {
        // Fit the Milky Way disk (slightly tighter than 94k so regions are easier to read!)
        centerX = 0;
        centerZ = 25900;
        baseSpanLy = 78000;
      }

      const spanLy = Math.max(80, Math.min(110000, baseSpanLy / zoomFactor));
      const scale = Math.min(w, h) / spanLy;
      const toScreen = (ex: number, ez: number) => ({
        sx: w * 0.5 + (ex - centerX) * scale,
        sy: h * 0.5 - (ez - centerZ) * scale
      });

      // Galactic disk concentric guide rings (centered on Sag A*)
      const sagScreen = toScreen(25.22, 25899.97);
      ctx.strokeStyle = 'rgba(255,255,255,0.065)';
      ctx.lineWidth = 1;
      for (const radLy of [4000, 10000, 18000, 26000, 36000, 46000]) {
        const rPx = radLy * scale;
        if (rPx < 4 || rPx > w * 6) continue;
        ctx.beginPath();
        ctx.arc(sagScreen.sx, sagScreen.sy, rPx, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Faint galactic core glow
      const coreR = Math.max(12, 14000 * scale);
      if (sagScreen.sx + coreR > 0 && sagScreen.sx - coreR < w && sagScreen.sy + coreR > 0 && sagScreen.sy - coreR < h) {
        const coreGrad = ctx.createRadialGradient(sagScreen.sx, sagScreen.sy, 1, sagScreen.sx, sagScreen.sy, coreR);
        coreGrad.addColorStop(0, 'rgba(255, 196, 130, 0.22)');
        coreGrad.addColorStop(0.5, 'rgba(225, 29, 72, 0.08)');
        coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(sagScreen.sx, sagScreen.sy, coreR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle tactical sector grid
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1;
      const gridStep = Math.max(28, Math.floor(w / 8));
      for (let gx = gridStep; gx < w; gx += gridStep) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = gridStep; gy < h; gy += gridStep) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      // Plot CMDR's crimson visited expedition trail
      if (jumpHistory.length >= 2) {
        ctx.strokeStyle = 'rgba(255, 46, 76, 0.72)';
        ctx.lineWidth = viewScope === 'sector' ? 1.6 : 1.3;
        ctx.beginPath();
        let moved = false;
        for (let i = 0; i < jumpHistory.length; i++) {
          const j = jumpHistory[i];
          const p = toScreen(j.x, j.z);
          if (i > 0) {
            const prev = jumpHistory[i - 1];
            const dist = Math.hypot(j.x - prev.x, j.z - prev.z);
            if (dist > 600) moved = false;
          }
          if (!moved) {
            ctx.moveTo(p.sx, p.sy);
            moved = true;
          } else {
            ctx.lineTo(p.sx, p.sy);
          }
        }
        ctx.stroke();
      }

      // Plot visited systems as crisp star specks
      const starRadius = viewScope === 'sector' ? 2.0 : 1.1;
      for (const s of systems) {
        if (!s.visited) continue;
        const p = toScreen(s.x, s.z);
        if (p.sx < -4 || p.sx > w + 4 || p.sy < -4 || p.sy > h + 4) continue;
        ctx.fillStyle = 'rgba(255, 220, 224, 0.55)';
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, starRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Landmarks (Sol, Colonia, Great Annihilator, Sag A*, Beagle)
      ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (const lm of LANDMARKS) {
        const p = toScreen(lm.x, lm.z);
        if (p.sx < -12 || p.sx > w + 12 || p.sy < -12 || p.sy > h + 12) continue;
        ctx.fillStyle = lm.color;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(244,244,245,0.85)';
        ctx.fillText(lm.name, p.sx + 6, p.sy + 3);
      }

      // Vector line from current ship to queried target system
      const tPt = toScreen(target.x, target.z);
      if (currentSystem) {
        const sPt = toScreen(currentSystem.x, currentSystem.z);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = dataSource === 'edsm' ? 'rgba(56, 189, 248, 0.72)' : 'rgba(52, 211, 153, 0.75)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(sPt.sx, sPt.sy);
        ctx.lineTo(tPt.sx, tPt.sy);
        ctx.stroke();
        ctx.restore();

        // Ship emerald beacon
        if (sPt.sx >= -10 && sPt.sx <= w + 10 && sPt.sy >= -10 && sPt.sy <= h + 10) {
          ctx.fillStyle = '#34d399';
          ctx.beginPath();
          ctx.arc(sPt.sx, sPt.sy, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(sPt.sx, sPt.sy, 7.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#6ee7b7';
          ctx.fillText('SHIP', sPt.sx + 9, sPt.sy + 3);
        }
      }

      // Pulsing target reticle on queried system
      const pulse = (Math.sin(timeMs * 0.005) + 1) * 0.5;
      const targetColor = dataSource === 'edsm' ? '#38bdf8' : '#ff2e4c';
      const targetGlow = dataSource === 'edsm' ? 'rgba(56, 189, 248, 0.42)' : 'rgba(255, 46, 76, 0.44)';

      // Crosshair lines
      ctx.strokeStyle = targetGlow;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(tPt.sx - 18, tPt.sy);
      ctx.lineTo(tPt.sx + 18, tPt.sy);
      ctx.moveTo(tPt.sx, tPt.sy - 18);
      ctx.lineTo(tPt.sx, tPt.sy + 18);
      ctx.stroke();

      // Animated pulse ring
      ctx.strokeStyle = targetColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(tPt.sx, tPt.sy, 7 + pulse * 6, 0, Math.PI * 2);
      ctx.stroke();

      // Core dot + label
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tPt.sx, tPt.sy, 3.2, 0, Math.PI * 2);
      ctx.fill();

      const lbl = target.displayName.length > 22 ? `${target.displayName.slice(0, 21)}…` : target.displayName;
      const lblX = tPt.sx > w * 0.58 ? tPt.sx - 10 - ctx.measureText(lbl).width : tPt.sx + 11;
      ctx.fillStyle = dataSource === 'edsm' ? '#bae6fd' : '#fecdd3';
      ctx.fillText(lbl, Math.max(8, Math.min(w - 80, lblX)), Math.max(14, tPt.sy - 8));

      // Scale bar (top-left)
      const scaleLy = Math.round(spanLy * 0.25);
      const scaleLabel = scaleLy >= 1000 ? `${(scaleLy / 1000).toFixed(scaleLy >= 10000 ? 0 : 1)} kLy` : `${scaleLy} Ly`;
      const barPx = scaleLy * scale;
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(12, 16);
      ctx.lineTo(12 + barPx, 16);
      ctx.moveTo(12, 13);
      ctx.lineTo(12, 19);
      ctx.moveTo(12 + barPx, 13);
      ctx.lineTo(12 + barPx, 19);
      ctx.stroke();
      ctx.fillStyle = 'rgba(212,212,216,0.75)';
      ctx.fillText(scaleLabel, 12 + barPx + 5, 19);

      // Cropped corner brackets
      ctx.strokeStyle = dataSource === 'edsm' ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 46, 76, 0.55)';
      ctx.lineWidth = 1.5;
      const cLen = 11;
      ctx.beginPath();
      ctx.moveTo(4, 4 + cLen); ctx.lineTo(4, 4); ctx.lineTo(4 + cLen, 4);
      ctx.moveTo(w - 4 - cLen, 4); ctx.lineTo(w - 4, 4); ctx.lineTo(w - 4, 4 + cLen);
      ctx.moveTo(4, h - 4 - cLen); ctx.lineTo(4, h - 4); ctx.lineTo(4 + cLen, h - 4);
      ctx.moveTo(w - 4 - cLen, h - 4); ctx.lineTo(w - 4, h - 4); ctx.lineTo(w - 4, h - 4 - cLen);
      ctx.stroke();

      ctx.restore();
      raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, [target, dataSource, distanceFromShip, systems, jumpHistory, currentSystem, viewScope, zoomFactor]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    setZoomFactor(z => {
      const next = e.deltaY < 0 ? z * 1.25 : z / 1.25;
      return Math.max(0.35, Math.min(14, next));
    });
  };

  return (
    <div className="bg-[#090a0e]/95 border border-white/10 rounded-lg overflow-hidden flex flex-col shrink-0">
      <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between gap-1.5 bg-black/60">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className={`w-3.5 h-3.5 shrink-0 ${dataSource === 'edsm' ? 'text-sky-400' : 'text-red-400'}`} />
          <span className="text-[10px] font-mono tracking-widest uppercase text-zinc-200 truncate">
            Galactic Fix
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setZoomFactor(z => Math.min(14, z * 1.35))}
            title="Zoom in"
            className="p-0.5 rounded bg-white/5 hover:bg-white/15 text-zinc-300 cursor-pointer"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
          <button
            onClick={() => setZoomFactor(z => Math.max(0.35, z / 1.35))}
            title="Zoom out"
            className="p-0.5 rounded bg-white/5 hover:bg-white/15 text-zinc-300 cursor-pointer"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <button
            onClick={() => setViewScope('sector')}
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono transition cursor-pointer ${
              viewScope === 'sector'
                ? 'bg-red-600/85 text-white font-bold'
                : 'bg-white/5 text-zinc-400 hover:text-white'
            }`}
          >
            SECTOR
          </button>
          <button
            onClick={() => setViewScope('galaxy')}
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono transition cursor-pointer ${
              viewScope === 'galaxy'
                ? 'bg-red-600/85 text-white font-bold'
                : 'bg-white/5 text-zinc-400 hover:text-white'
            }`}
          >
            GALAXY
          </button>
        </div>
      </div>

      <div
        onWheel={handleWheel}
        title="Scroll to zoom cropped galactic map"
        className="relative h-[225px] w-full bg-[#050609] cursor-zoom-in"
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
        <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between text-[9px] font-mono pointer-events-none">
          <span className="px-1.5 py-0.5 rounded bg-black/80 border border-white/10 text-zinc-300">
            X {target.x.toFixed(0)} · Y {target.y.toFixed(0)} · Z {target.z.toFixed(0)}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-black/80 border border-emerald-500/30 text-emerald-300">
            ● SHIP
          </span>
        </div>
      </div>

      <div className="px-2.5 py-2 border-t border-white/10 bg-black/50 grid grid-cols-2 gap-1.5 text-[10px] font-mono">
        <div className="bg-white/[0.03] border border-white/10 rounded px-2 py-1">
          <div className="text-[8px] text-zinc-500 uppercase">Dist From Sol</div>
          <div className="text-zinc-100 font-semibold">{Math.round(target.distanceFromSol).toLocaleString()} Ly</div>
        </div>
        <div className="bg-white/[0.03] border border-white/10 rounded px-2 py-1">
          <div className="text-[8px] text-zinc-500 uppercase">Dist From Ship</div>
          <div className={`font-semibold ${dataSource === 'edsm' ? 'text-sky-300' : 'text-emerald-300'}`}>
            {distanceFromShip !== null ? `${Math.round(distanceFromShip).toLocaleString()} Ly` : '—'}
          </div>
        </div>
        {dataSource === 'local' && onOpenInGalaxy && (
          <button
            onClick={onOpenInGalaxy}
            className="col-span-2 mt-0.5 py-1 rounded bg-white/5 hover:bg-red-600/20 border border-white/10 hover:border-red-500/40 text-zinc-200 hover:text-white text-[10px] font-mono flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Globe2 className="w-3 h-3 text-red-400" />
            LOCATE ON FULL 3D GALAXY MAP
          </button>
        )}
        {dataSource === 'edsm' && (
          <div className="col-span-2 text-[9px] text-sky-300/80 flex items-center gap-1 px-0.5">
            <LocateFixed className="w-3 h-3 shrink-0" />
            Remote EDSM coordinates plotted relative to your ship
          </div>
        )}
      </div>
    </div>
  );
};
