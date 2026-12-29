import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Focus, Maximize2, Minus, Plus, Ruler } from 'lucide-react';
import { api } from '../api';
import { getPlanetColor, getStarColor, type BodyRecord } from '../types';
import { getProceduralBodyTextures } from '../utils/proceduralTextures';
import { computeHydrostaticOblateness } from '../utils/astrophysicsPresets';
import { renderLineupNasaPlateAsync, renderLineupNasaPlatePayloadsAsync } from '../utils/nasaPlateRenderer';
import { loadGraphicsPrefs, plateResToDimensions } from '../utils/graphicsPrefs';

interface SystemScaleLineupProps {
  systemAddress: number;
  systemName?: string;
  systemDisplayName?: string;
  distanceFromSol?: number | null;
  commanderName?: string | null;
  shipName?: string | null;
  bodies: BodyRecord[];
  selectedBodyId: number | null;
  onSelectBody: (bodyId: number) => void;
}

interface LineupEntry {
  id: string;
  bodyId: number | null;
  body: BodyRecord | null;
  label: string;
  subLabel: string;
  radiusM: number;
  category: 'Star' | 'Planet' | 'Ref';
  color: string;
  oblateness: number;
  rings: { innerM: number; outerM: number; rgb: [number, number, number]; alpha: number; seed: number }[];
  isReference?: boolean;
}

const EARTH_RADIUS_M = 6_371_000;
const JUPITER_RADIUS_M = 69_911_000;
const SOLAR_RADIUS_M = 695_700_000;

function formatRadiusMetric(radiusM: number): string {
  const km = radiusM / 1000;
  if (radiusM >= SOLAR_RADIUS_M * 0.25) {
    return `${(radiusM / SOLAR_RADIUS_M).toFixed(2)} R☉`;
  }
  if (radiusM >= JUPITER_RADIUS_M * 0.5) {
    return `${(radiusM / JUPITER_RADIUS_M).toFixed(2)} R♃`;
  }
  if (radiusM >= EARTH_RADIUS_M * 0.35) {
    return `${(radiusM / EARTH_RADIUS_M).toFixed(2)} R⊕`;
  }
  return `${Math.round(km).toLocaleString()} km`;
}

function formatScaleBar(meters: number): string {
  if (meters >= SOLAR_RADIUS_M * 0.5) {
    const rSol = meters / SOLAR_RADIUS_M;
    return `${rSol >= 10 ? Math.round(rSol).toLocaleString() : rSol.toFixed(1)} R☉`;
  }
  const km = meters / 1000;
  if (km >= 1_000_000) return `${(km / 1_000_000).toFixed(1)}M km`;
  if (km >= 1000) return `${Math.round(km).toLocaleString()} km`;
  return `${Math.max(1, Math.round(km))} km`;
}

function resolveBodyRadiusM(b: BodyRecord): number {
  if (b.radius && b.radius > 0) return b.radius;
  if (b.category === 'Star') {
    const s = (b.subType ?? '').toUpperCase();
    if (s === 'N') return 12_000;
    if (s === 'H') return 15_000;
    if (s.startsWith('D')) return 10_000_000;
    return SOLAR_RADIUS_M;
  }
  const sub = (b.subType ?? '').toLowerCase();
  if (sub.includes('gas giant')) return 58_000_000;
  return EARTH_RADIUS_M;
}

/**
 * Interactive 1:1 True-Scale Body Comparator (NASA / Kurzgesagt Style) for the System Schematic tab.
 * Lines up every Star, Planet & Moon in the system at EXACT 1:1 physical radius proportions
 * alongside optional Sol, Jupiter & Earth benchmark silhouettes, using the real procedural
 * planet & star textures, hydrostatic oblateness, and exact 1:1 planetary ring radii!
 */
export const SystemScaleLineup: React.FC<SystemScaleLineupProps> = ({
  systemAddress,
  systemName = '',
  systemDisplayName = '',
  distanceFromSol = null,
  commanderName = null,
  shipName = null,
  bodies,
  selectedBodyId,
  onSelectBody
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [filter, setFilter] = useState<'all' | 'stars' | 'planets'>('all');
  const [sortBy, setSortBy] = useState<'size' | 'order'>('size');
  const [showRefs, setShowRefs] = useState<boolean>(true);
  const [showRings, setShowRings] = useState<boolean>(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [snapBanner, setSnapBanner] = useState<string | null>(null);
  const [snapping, setSnapping] = useState<boolean>(false);

  // Camera state in world meters: centerX (meters along horizontal lineup), metersPerPx (zoom!)
  const camRef = useRef({
    centerX: 0,
    targetCenterX: 0,
    metersPerPx: 1e7,
    targetMetersPerPx: 1e7,
    initializedKey: ''
  });
  const [zoomReadout, setZoomReadout] = useState<string>('1:1');

  const entries = useMemo<LineupEntry[]>(() => {
    const list: LineupEntry[] = [];
    for (const b of bodies) {
      if (b.category !== 'Star' && b.category !== 'Planet') continue;
      if (filter === 'stars' && b.category !== 'Star') continue;
      if (filter === 'planets' && b.category !== 'Planet') continue;
      const radiusM = resolveBodyRadiusM(b);
      const trueRings = (b.rings ?? [])
        .filter(r => !/\bbelt\b/i.test(r.name) && r.outerRad > r.innerRad && r.outerRad > radiusM)
        .map((r, rIdx) => {
          const rc = (r.ringClass ?? '').toLowerCase();
          const rgb: [number, number, number] =
            rc.includes('icy') || rc.includes('ice')
              ? [176, 224, 248]
              : rc.includes('metallic')
                ? [226, 214, 192]
                : rc.includes('metal')
                  ? [196, 156, 122]
                  : [178, 154, 128];
          const alpha = rc.includes('icy') || rc.includes('ice') ? 0.62 : rc.includes('metallic') ? 0.60 : 0.56;
          const seed = (((systemAddress & 0xffff) ^ Math.imul(b.bodyId + 17, 2654435761) ^ Math.imul(rIdx + 7, 1597334677)) >>> 0);
          return { innerM: r.innerRad, outerM: r.outerRad, rgb, alpha, seed };
        });

      list.push({
        id: `b:${b.bodyId}`,
        bodyId: b.bodyId,
        body: b,
        label: b.displaySuffix || b.displayName,
        subLabel: b.subType ?? b.category,
        radiusM,
        category: b.category,
        color: b.category === 'Star' ? getStarColor(b.subType) : getPlanetColor(b.subType),
        oblateness: computeHydrostaticOblateness(b),
        rings: trueRings
      });
    }

    if (showRefs && list.length > 0) {
      const maxR = Math.max(...list.map(x => x.radiusM));
      const minR = Math.min(...list.map(x => x.radiusM));
      if (filter !== 'planets' && (maxR >= SOLAR_RADIUS_M * 0.08 || filter === 'stars')) {
        list.push({
          id: 'ref:sol',
          bodyId: null,
          body: null,
          label: 'SOL (REF)',
          subLabel: '1.00 R☉ · G2 V',
          radiusM: SOLAR_RADIUS_M,
          category: 'Ref',
          color: '#fbbf24',
          oblateness: 0,
          rings: [],
          isReference: true
        });
      }
      if (filter !== 'stars' && maxR >= JUPITER_RADIUS_M * 0.25) {
        list.push({
          id: 'ref:jupiter',
          bodyId: null,
          body: null,
          label: 'JUPITER (REF)',
          subLabel: '1.00 R♃ · 69,911 km',
          radiusM: JUPITER_RADIUS_M,
          category: 'Ref',
          color: '#f59e0b',
          oblateness: 0.065,
          rings: [],
          isReference: true
        });
      }
      if (filter !== 'stars' && minR <= EARTH_RADIUS_M * 25) {
        list.push({
          id: 'ref:earth',
          bodyId: null,
          body: null,
          label: 'EARTH (REF)',
          subLabel: '1.00 R⊕ · 6,371 km',
          radiusM: EARTH_RADIUS_M,
          category: 'Ref',
          color: '#38bdf8',
          oblateness: 0,
          rings: [],
          isReference: true
        });
      }
    }

    if (sortBy === 'size') {
      list.sort((a, b) => b.radiusM - a.radiusM);
    } else {
      list.sort((a, b) => {
        if (a.isReference && !b.isReference) return 1;
        if (!a.isReference && b.isReference) return -1;
        if (a.isReference && b.isReference) return b.radiusM - a.radiusM;
        return (a.body?.bodyId ?? 0) - (b.body?.bodyId ?? 0);
      });
    }
    return list;
  }, [bodies, filter, sortBy, showRefs]);

  // Compute exact 1:1 horizontal layout positions (x in meters) with proportional spacing so bodies never overlap!
  const layout = useMemo(() => {
    const items: (LineupEntry & { xM: number; spanM: number })[] = [];
    let cursorM = 0;
    const minVisibleGapM = entries.length > 0 ? Math.max(150_000, Math.min(...entries.map(e => e.radiusM)) * 0.55) : 1e6;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const maxRingOut = showRings && e.rings.length > 0 ? Math.max(...e.rings.map(r => r.outerM)) : e.radiusM;
      const halfSpan = Math.max(e.radiusM, Math.min(maxRingOut, e.radiusM * 3.6));
      if (i > 0) {
        const prev = items[i - 1];
        const gap = Math.max(minVisibleGapM, Math.min(prev.radiusM, e.radiusM) * 0.55, Math.max(prev.radiusM, e.radiusM) * 0.14);
        cursorM += prev.spanM + gap + halfSpan;
      } else {
        cursorM = halfSpan;
      }
      items.push({ ...e, xM: cursorM, spanM: halfSpan });
    }

    const totalWidthM = items.length > 0 ? items[items.length - 1].xM + items[items.length - 1].spanM : 1e8;
    const maxRadiusM = items.length > 0 ? Math.max(...items.map(x => x.radiusM)) : EARTH_RADIUS_M;
    return { items, totalWidthM, maxRadiusM };
  }, [entries, showRings]);

  // Pre-cache tiny 2D offscreen textured sphere stamps from our real proceduralTextures cache!
  const textureImageCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  useEffect(() => {
    textureImageCacheRef.current.clear();
  }, [systemAddress]);

  const fitAll = () => {
    const w = Math.max(320, containerRef.current?.clientWidth ?? 900);
    const h = Math.max(280, containerRef.current?.clientHeight ?? 480);
    const byWidth = (layout.totalWidthM * 1.14) / w;
    const byHeight = (layout.maxRadiusM * 2.85) / h;
    const mpp = Math.max(500, byWidth, byHeight);
    camRef.current.targetCenterX = layout.totalWidthM * 0.5;
    camRef.current.targetMetersPerPx = mpp;
  };

  const focusBodyId = (bid: number | null) => {
    if (bid === null) return;
    const item = layout.items.find(x => x.bodyId === bid);
    if (!item) return;
    const h = Math.max(280, containerRef.current?.clientHeight ?? 480);
    const desiredMpp = Math.max(25, (item.radiusM * 3.2) / h);
    camRef.current.targetCenterX = item.xM;
    camRef.current.targetMetersPerPx = desiredMpp;
  };

  const handleCaptureLineupPlate = async (exportOnlyToPictures = false) => {
    const canvas = canvasRef.current;
    if (!canvas || snapping) return;
    setSnapping(true);
    setSnapBanner(exportOnlyToPictures ? '◎ RENDERING FULL PNG → PICTURES...' : '◎ CAPTURING 1:1 LINEUP PLATE...');
    try {
      const filterLabel = filter === 'all' ? 'ALL BODIES' : filter === 'stars' ? 'STARS ONLY' : 'PLANETS & MOONS';
      const meta = {
        systemName: systemName || systemDisplayName || `System ${systemAddress}`,
        systemDisplayName: systemDisplayName || systemName || `System ${systemAddress}`,
        distanceFromSol,
        bodies,
        filterLabel,
        zoomReadout,
        commanderName: commanderName || '404NyanFound',
        shipName: shipName || 'E.X.V. Cepheid Horizon'
      };
      if (exportOnlyToPictures) {
        const pngDataUrl = await renderLineupNasaPlateAsync(canvas, meta);
        const res = await api.exportSnapshotToPictures({
          systemName: meta.systemName,
          bodyName: `${meta.systemDisplayName} 1:1 Lineup`,
          headline: `1:1 TRUE-SCALE LINEUP · ${meta.systemDisplayName}`,
          imagePngBase64: pngDataUrl
        });
        setSnapBanner(res.ok ? `✓ ${res.message}` : `✕ ${res.message}`);
        window.setTimeout(() => setSnapBanner(null), 3200);
        return;
      }
      const { pngDataUrl, thumbnailWebpDataUrl } = await renderLineupNasaPlatePayloadsAsync(canvas, meta);
      const plateDims = plateResToDimensions(loadGraphicsPrefs().plateResolution);
      const res = await api.saveCartoSnapshot({
        systemAddress,
        systemName: meta.systemName,
        bodyId: null,
        bodyName: `${meta.systemDisplayName} 1:1 Lineup`,
        headline: `1:1 TRUE-SCALE LINEUP · ${meta.systemDisplayName}`,
        whyInteresting: `Direct 1:1 proportional radius comparison (${filterLabel.toLowerCase()}, ${zoomReadout}).`,
        tags: ['TRUE 1:1 SCALE', '1:1 LINEUP', filterLabel],
        isAutoCaptured: false,
        imagePngBase64: pngDataUrl,
        thumbnailWebpBase64: thumbnailWebpDataUrl,
        width: plateDims.width,
        height: plateDims.height
      });
      setSnapBanner(
        res.autoPostedToDiscord
          ? '✓ 1:1 LINEUP ARCHIVED (THUMB) & FULL PNG POSTED TO DISCORD'
          : '✓ 1:1 LINEUP ARCHIVED TO ATLAS'
      );
      window.setTimeout(() => setSnapBanner(null), 2800);
    } catch {
      setSnapBanner('✕ FAILED TO SAVE LINEUP PLATE');
      window.setTimeout(() => setSnapBanner(null), 2500);
    } finally {
      setSnapping(false);
    }
  };

  // Auto-fit whenever system/filter/sort changes
  useEffect(() => {
    const key = `${systemAddress}:${filter}:${sortBy}:${showRefs}:${layout.items.length}`;
    if (camRef.current.initializedKey !== key && layout.items.length > 0) {
      camRef.current.initializedKey = key;
      const w = Math.max(320, containerRef.current?.clientWidth ?? 900);
      const h = Math.max(280, containerRef.current?.clientHeight ?? 480);
      const mpp = Math.max(500, (layout.totalWidthM * 1.14) / w, (layout.maxRadiusM * 2.85) / h);
      camRef.current.centerX = layout.totalWidthM * 0.5;
      camRef.current.targetCenterX = layout.totalWidthM * 0.5;
      camRef.current.metersPerPx = mpp;
      camRef.current.targetMetersPerPx = mpp;
    }
  }, [systemAddress, filter, sortBy, showRefs, layout]);

  // Interactive pan/zoom + 60fps 2D NASA Blueprint Renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;
    let dragging = false;
    let dragDist = 0;
    let lastX = 0;

    const hitTest = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const w = rect.width;
      const h = rect.height;
      const baselineY = h * 0.54;
      const { centerX, metersPerPx } = camRef.current;

      let best: (typeof layout.items)[number] | null = null;
      let bestDist = Infinity;
      for (const it of layout.items) {
        const sx = w * 0.5 + (it.xM - centerX) / metersPerPx;
        const rPx = it.radiusM / metersPerPx;
        const hitR = Math.max(14, rPx + 6);
        const d = Math.hypot(mx - sx, my - baselineY);
        if (d <= hitR && d < bestDist) {
          best = it;
          bestDist = d;
        }
      }
      return best;
    };

    const onDown = (e: MouseEvent) => {
      dragging = true;
      dragDist = 0;
      lastX = e.clientX;
    };
    const onMove = (e: MouseEvent) => {
      if (dragging) {
        const dx = e.clientX - lastX;
        lastX = e.clientX;
        dragDist += Math.abs(dx);
        camRef.current.targetCenterX -= dx * camRef.current.metersPerPx;
        camRef.current.centerX = camRef.current.targetCenterX;
      } else {
        const hit = hitTest(e.clientX, e.clientY);
        setHoveredId(hit?.id ?? null);
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    };
    const onUp = () => {
      dragging = false;
    };
    const onClick = (e: MouseEvent) => {
      if (dragDist > 5) return;
      const hit = hitTest(e.clientX, e.clientY);
      if (hit && hit.bodyId !== null) {
        onSelectBody(hit.bodyId);
      }
    };
    const onDblClick = (e: MouseEvent) => {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit) {
        const h = Math.max(280, container.clientHeight);
        camRef.current.targetCenterX = hit.xM;
        camRef.current.targetMetersPerPx = Math.max(25, (hit.radiusM * 3.1) / h);
        if (hit.bodyId !== null) onSelectBody(hit.bodyId);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const w = rect.width;
      const oldMpp = camRef.current.targetMetersPerPx;
      const worldUnderMouse = camRef.current.targetCenterX + (mx - w * 0.5) * oldMpp;
      const factor = e.deltaY > 0 ? 1.24 : 0.80;
      const maxMpp = Math.max(1e9, (layout.totalWidthM * 3) / Math.max(300, w));
      const newMpp = Math.max(15, Math.min(maxMpp, oldMpp * factor));
      camRef.current.targetMetersPerPx = newMpp;
      camRef.current.targetCenterX = worldUnderMouse - (mx - w * 0.5) * newMpp;
    };

    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    let frameCount = 0;
    const draw = () => {
      rafId = requestAnimationFrame(draw);
      const rect = container.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(260, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const cam = camRef.current;
      cam.centerX += (cam.targetCenterX - cam.centerX) * 0.14;
      cam.metersPerPx += (cam.targetMetersPerPx - cam.metersPerPx) * 0.14;

      if (frameCount++ % 8 === 0) {
        const pxPerEarth = EARTH_RADIUS_M / cam.metersPerPx;
        if (pxPerEarth >= 1) setZoomReadout(`1 R⊕ = ${pxPerEarth.toFixed(1)} px`);
        else setZoomReadout(`1 R☉ = ${(SOLAR_RADIUS_M / cam.metersPerPx).toFixed(1)} px`);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep astrometric dark backdrop + subtle telemetry grid
      ctx.fillStyle = '#03050a';
      ctx.fillRect(0, 0, w, h);

      const baselineY = h * 0.54;

      // Subtle vertical metric gridlines
      const niceGridSteps = [1e5, 5e5, 1e6, 5e6, 1e7, 5e7, 1e8, 5e8, 1e9, 5e9, 1e10, 5e10, 1e11, 5e11, 1e12];
      const targetGridM = cam.metersPerPx * 110;
      const stepM = niceGridSteps.find(s => s >= targetGridM) ?? 1e12;
      const leftM = cam.centerX - w * 0.5 * cam.metersPerPx;
      const rightM = cam.centerX + w * 0.5 * cam.metersPerPx;
      const firstGrid = Math.floor(leftM / stepM) * stepM;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.lineWidth = 1;
      for (let gx = firstGrid; gx <= rightM; gx += stepM) {
        const sx = w * 0.5 + (gx - cam.centerX) / cam.metersPerPx;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
        ctx.stroke();
      }

      // Central equatorial datum line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(0, baselineY);
      ctx.lineTo(w, baselineY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Render each body at exact 1:1 physical radius!
      const placedLabels: { x1: number; x2: number }[] = [];
      for (const it of layout.items) {
        const sx = w * 0.5 + (it.xM - cam.centerX) / cam.metersPerPx;
        const rPx = it.radiusM / cam.metersPerPx;
        const ryPx = rPx * (1 - it.oblateness);
        const maxDrawR = Math.max(rPx, showRings && it.rings.length > 0 ? Math.min(Math.max(...it.rings.map(r => r.outerM)) / cam.metersPerPx, rPx * 3.8) : rPx);
        if (sx + maxDrawR < -40 || sx - maxDrawR > w + 40) continue;

        const isSel = it.bodyId !== null && it.bodyId === selectedBodyId;
        const isHov = it.id === hoveredId;

        // Helper to draw a crisp striated back-half or front-half 1:1 annular planetary ring (zero wide-stroke pinch!)
        const drawRingHalf = (half: 'back' | 'front') => {
          if (!showRings || it.rings.length === 0 || rPx < 2) return;
          const tiltRatio = 0.24;
          for (const rg of it.rings) {
            const rInPx = Math.max(rPx * 1.05, rg.innerM / cam.metersPerPx);
            const rOutPx = Math.min(rg.outerM / cam.metersPerPx, rPx * 4.2);
            if (rOutPx - rInPx < 0.8) continue;
            ctx.save();
            ctx.translate(sx, baselineY);
            ctx.rotate(-0.22);
            // Clip cleanly to upper (behind planet) or lower (in front of planet) half of the ring plane
            ctx.beginPath();
            if (half === 'back') {
              ctx.rect(-rOutPx - 4, -rOutPx * tiltRatio - 4, (rOutPx + 4) * 2, rOutPx * tiltRatio + 4);
            } else {
              ctx.rect(-rOutPx - 4, 0, (rOutPx + 4) * 2, rOutPx * tiltRatio + 4);
            }
            ctx.clip();

            // Concentric density striations + Cassini-style optical divisions via elliptical radial gradient
            ctx.scale(1, tiltRatio);
            const [cr, cg, cb] = rg.rgb;
            const grad = ctx.createRadialGradient(0, 0, rInPx, 0, 0, rOutPx);
            const gap1 = 0.44 + ((rg.seed & 0xff) / 255) * 0.20;
            const gap2 = 0.20 + (((rg.seed >>> 8) & 0xff) / 255) * 0.14;
            const steps = 16;
            for (let si = 0; si <= steps; si++) {
              const u = si / steps;
              const edgeFade = Math.min(1, u / 0.08, (1 - u) / 0.08);
              const wave =
                0.55 +
                0.24 * Math.sin(u * 26 + (rg.seed & 63)) +
                0.21 * Math.sin(u * 67 + ((rg.seed >>> 6) & 63));
              let gap = 1.0;
              const d1 = Math.abs(u - gap1);
              if (d1 < 0.048) gap *= Math.max(0.10, d1 / 0.048);
              const d2 = Math.abs(u - gap2);
              if (d2 < 0.028) gap *= Math.max(0.22, d2 / 0.028);
              const lum = 0.78 + wave * 0.34;
              const a = Math.max(0.04, Math.min(0.88, rg.alpha * edgeFade * gap * (0.48 + wave * 0.75)));
              grad.addColorStop(
                u,
                `rgba(${Math.min(255, Math.round(cr * lum))},${Math.min(255, Math.round(cg * lum))},${Math.min(255, Math.round(cb * lum))},${a.toFixed(3)})`
              );
            }

            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(0, 0, rOutPx, 0, Math.PI * 2);
            ctx.moveTo(rInPx, 0);
            ctx.arc(0, 0, rInPx, 0, Math.PI * 2, true);
            ctx.fill('evenodd');

            // Subtle outer rim highlight
            ctx.strokeStyle = 'rgba(255,255,255,0.14)';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.arc(0, 0, rOutPx, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        };

        // Back half of 1:1 planetary rings
        drawRingHalf('back');

        if (it.isReference) {
          // Benchmark Silhouette (Sol / Jupiter / Earth)
          if (rPx < 1.5) {
            ctx.fillStyle = it.color;
            ctx.beginPath();
            ctx.arc(sx, baselineY, 2.2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.save();
            ctx.strokeStyle = it.color;
            ctx.fillStyle = `${it.color}16`;
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.ellipse(sx, baselineY, rPx, Math.max(1, ryPx), 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        } else if (rPx < 2.2) {
          // Sub-pixel / tiny body at current zoom: crisp pinpoint optical beacon so you see where tiny moons sit!
          ctx.save();
          ctx.fillStyle = it.color;
          ctx.beginPath();
          ctx.arc(sx, baselineY, Math.max(1.5, rPx), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = isSel ? '#ff2e4c' : 'rgba(255,255,255,0.28)';
          ctx.lineWidth = isSel ? 1.5 : 0.9;
          ctx.beginPath();
          ctx.arc(sx, baselineY, isSel ? 9 : 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else {
          // Star luminous aura halo
          if (it.category === 'Star') {
            const halo = ctx.createRadialGradient(sx, baselineY, rPx * 0.72, sx, baselineY, rPx * 1.65);
            halo.addColorStop(0, `${it.color}66`);
            halo.addColorStop(0.55, `${it.color}22`);
            halo.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(sx, baselineY, rPx * 1.65, 0, Math.PI * 2);
            ctx.fill();
          }

          // Draw real cached procedural texture clipped to true oblate ellipse!
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(sx, baselineY, rPx, Math.max(1.5, ryPx), 0, 0, Math.PI * 2);
          ctx.clip();

          let texCanvas: HTMLCanvasElement | null = null;
          if (it.body && rPx >= 5) {
            const cKey = `${systemAddress}:${it.body.bodyId}`;
            texCanvas = textureImageCacheRef.current.get(cKey) ?? null;
            if (!texCanvas) {
              const pTex = getProceduralBodyTextures(systemAddress, it.body, false);
              if (pTex.map?.image instanceof HTMLCanvasElement) {
                texCanvas = pTex.map.image;
                textureImageCacheRef.current.set(cKey, texCanvas);
              }
            }
          }

          if (texCanvas) {
            ctx.drawImage(texCanvas, sx - rPx, baselineY - ryPx, rPx * 2, ryPx * 2);
          } else {
            ctx.fillStyle = it.color;
            ctx.fillRect(sx - rPx, baselineY - ryPx, rPx * 2, ryPx * 2);
          }

          // Subtle 3/4 spherical shading for planets or incandescent center lift for stars
          if (it.category === 'Planet') {
            const sh = ctx.createRadialGradient(
              sx - rPx * 0.34,
              baselineY - ryPx * 0.30,
              rPx * 0.08,
              sx,
              baselineY,
              rPx * 1.08
            );
            sh.addColorStop(0, 'rgba(255,255,255,0.16)');
            sh.addColorStop(0.58, 'rgba(0,0,0,0.04)');
            sh.addColorStop(1, 'rgba(0,0,0,0.68)');
            ctx.fillStyle = sh;
            ctx.fillRect(sx - rPx, baselineY - ryPx, rPx * 2, ryPx * 2);
          } else {
            const glow = ctx.createRadialGradient(sx, baselineY, rPx * 0.1, sx, baselineY, rPx);
            glow.addColorStop(0, 'rgba(255,255,255,0.30)');
            glow.addColorStop(0.75, 'rgba(255,255,255,0.0)');
            glow.addColorStop(1, `${it.color}44`);
            ctx.fillStyle = glow;
            ctx.fillRect(sx - rPx, baselineY - ryPx, rPx * 2, ryPx * 2);
          }
          ctx.restore();

          // Front half of 1:1 planetary rings
          drawRingHalf('front');
        }

        // Precision NASA Selection / Hover Caliper Brackets
        if (isSel || isHov) {
          const calR = Math.max(11, rPx + 7);
          const calY = Math.max(11, ryPx + 7);
          ctx.save();
          ctx.strokeStyle = isSel ? '#ff2e4c' : 'rgba(255,255,255,0.65)';
          ctx.lineWidth = isSel ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(sx - calR, baselineY - calY - 6);
          ctx.lineTo(sx - calR, baselineY - calY - 12);
          ctx.lineTo(sx + calR, baselineY - calY - 12);
          ctx.lineTo(sx + calR, baselineY - calY - 6);
          ctx.stroke();
          ctx.restore();
        }

        // Clean collision-free labels underneath
        const lblW = Math.max(54, it.label.length * 7.2 + 12);
        const lx1 = sx - lblW * 0.5;
        const lx2 = sx + lblW * 0.5;
        const overlaps = !isSel && !isHov && placedLabels.some(p => !(lx2 < p.x1 || lx1 > p.x2));
        if (!overlaps) {
          placedLabels.push({ x1: lx1 - 4, x2: lx2 + 4 });
          const labelY = Math.min(h - 32, baselineY + Math.max(20, ryPx + 18));
          ctx.font = `${isSel || it.isReference ? '700' : '600'} 10px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.textAlign = 'center';
          ctx.fillStyle = isSel ? '#ffffff' : it.isReference ? it.color : '#d4d4d8';
          ctx.fillText(it.label, sx, labelY);
          ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillStyle = isSel ? '#fda4af' : '#71717a';
          ctx.fillText(formatRadiusMetric(it.radiusM), sx, labelY + 12);
        }
      }

      // Live Metric Scale Bar (bottom-left)
      const barPx = stepM / cam.metersPerPx;
      if (barPx >= 36 && barPx <= 240) {
        const bx = 18;
        const by = h - 18;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bx, by - 5);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + barPx, by);
        ctx.lineTo(bx + barPx, by - 5);
        ctx.stroke();
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillStyle = '#e4e4e7';
        ctx.fillText(`1:1 SCALE · ${formatScaleBar(stepM)}`, bx, by - 8);
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [layout, selectedBodyId, hoveredId, showRings, systemAddress, onSelectBody]);

  return (
    <div className="hud-panel rounded p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs mono font-bold tracking-widest text-white">
          <Ruler className="w-4 h-4" style={{ color: 'var(--t-accent)' }} />
          <span>1:1 TRUE-SCALE BODY LINEUP ({entries.filter(e => !e.isReference).length} BODIES)</span>
          <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/[0.06] border border-white/15 text-zinc-300 font-normal">
            {zoomReadout}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px] mono">
          {/* Filter */}
          <div className="flex items-center rounded border border-white/15 overflow-hidden">
            {(['all', 'stars', 'planets'] as const).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className="px-2 py-0.5 font-bold cursor-pointer uppercase"
                style={{
                  background: filter === f ? 'var(--t-accent)' : 'rgba(255,255,255,0.04)',
                  color: filter === f ? '#fff' : '#a1a1aa'
                }}
              >
                {f === 'all' ? 'ALL' : f === 'stars' ? 'STARS' : 'PLANETS'}
              </button>
            ))}
          </div>

          {/* Sort */}
          <button
            type="button"
            onClick={() => setSortBy(s => (s === 'size' ? 'order' : 'size'))}
            className="px-2 py-0.5 rounded border border-white/15 bg-white/[0.04] hover:bg-white/10 text-zinc-200 font-bold cursor-pointer"
            title="Toggle lineup order (Largest-to-Smallest vs Orbital Order)"
          >
            SORT: {sortBy === 'size' ? 'SIZE' : 'ORBIT'}
          </button>

          {/* Reference Benchmarks */}
          <button
            type="button"
            onClick={() => setShowRefs(v => !v)}
            className="px-2 py-0.5 rounded border font-bold cursor-pointer"
            style={{
              borderColor: showRefs ? 'rgba(56,189,248,0.55)' : 'rgba(255,255,255,0.14)',
              background: showRefs ? 'rgba(56,189,248,0.14)' : 'rgba(255,255,255,0.03)',
              color: showRefs ? '#bae6fd' : '#a1a1aa'
            }}
            title="Show dashed Sol, Jupiter & Earth 1:1 reference silhouettes"
          >
            SOL/EARTH REF
          </button>

          {/* Rings */}
          <button
            type="button"
            onClick={() => setShowRings(v => !v)}
            className="px-2 py-0.5 rounded border font-bold cursor-pointer"
            style={{
              borderColor: showRings ? 'rgba(251,191,36,0.5)' : 'rgba(255,255,255,0.14)',
              background: showRings ? 'rgba(251,191,36,0.12)' : 'rgba(255,255,255,0.03)',
              color: showRings ? '#fde68a' : '#a1a1aa'
            }}
          >
            RINGS
          </button>

          {/* Zoom / Fit Controls */}
          <button
            type="button"
            onClick={() => { camRef.current.targetMetersPerPx = Math.max(15, camRef.current.targetMetersPerPx * 0.55); }}
            className="p-1 rounded border border-white/15 bg-white/[0.05] hover:bg-white/10 text-white cursor-pointer"
            title="Zoom in"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => { camRef.current.targetMetersPerPx = camRef.current.targetMetersPerPx * 1.75; }}
            className="p-1 rounded border border-white/15 bg-white/[0.05] hover:bg-white/10 text-white cursor-pointer"
            title="Zoom out"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={fitAll}
            className="px-2 py-0.5 rounded border border-white/15 bg-white/[0.05] hover:bg-white/10 text-zinc-200 font-bold flex items-center gap-1 cursor-pointer"
            title="Fit entire 1:1 lineup"
          >
            <Maximize2 className="w-3 h-3" /> FIT
          </button>
          {selectedBodyId !== null && (
            <button
              type="button"
              onClick={() => focusBodyId(selectedBodyId)}
              className="px-2 py-0.5 rounded border border-red-400/50 bg-red-500/15 hover:bg-red-500/25 text-red-200 font-bold flex items-center gap-1 cursor-pointer"
              title="Zoom to selected body at 1:1 scale"
            >
              <Focus className="w-3 h-3" /> FOCUS
            </button>
          )}
          <button
            type="button"
            disabled={snapping}
            onClick={() => void handleCaptureLineupPlate(false)}
            className="px-2 py-0.5 rounded border border-sky-400/55 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
            title="Archive thumbnail to Atlas & post full PNG to Discord / Stream queue"
          >
            <Camera className="w-3 h-3" /> PLATE
          </button>
          <button
            type="button"
            disabled={snapping}
            onClick={() => void handleCaptureLineupPlate(true)}
            className="px-2 py-0.5 rounded border border-emerald-400/55 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
            title="Save a full-resolution lossless PNG directly to Pictures\\CEPHEUS"
          >
            PNG → PICTURES
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative w-full h-[460px] rounded border overflow-hidden select-none"
        style={{ borderColor: 'rgba(255,255,255,0.12)', background: '#03050a' }}
      >
        <canvas ref={canvasRef} className="w-full h-full block" />
        <div className="pointer-events-none absolute top-2 right-2.5 text-[10px] mono text-zinc-400 bg-black/75 border border-white/10 rounded px-2 py-0.5">
          DRAG TO PAN · SCROLL TO ZOOM · CLICK TO INSPECT · DBL-CLICK TO FOCUS
        </div>
        {snapBanner && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded border border-sky-400/65 bg-black/90 text-sky-200 text-[11px] mono font-bold shadow-xl">
            {snapBanner}
          </div>
        )}
      </div>
    </div>
  );
};
