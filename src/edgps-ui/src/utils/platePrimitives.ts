import type { BodyRecord } from '../types';

export const AU_METERS = 1.495978707e11;
export const EARTH_RADIUS_M = 6_371_000;
export const SOLAR_RADIUS_M = 696_340_000;
export const EARTH_MASS_KG = 5.9722e24;
export const SPEED_OF_LIGHT_KMS = 299_792.458;

export function estimateStarLuminositySolar(star: BodyRecord): number {
  if (star.radius && star.radius > 0 && star.surfaceTemperature && star.surfaceTemperature > 200) {
    const rSol = star.radius / SOLAR_RADIUS_M;
    return Math.max(1e-5, rSol * rSol * Math.pow(star.surfaceTemperature / 5778, 4));
  }
  if (star.absoluteMagnitude !== null && star.absoluteMagnitude !== undefined && Number.isFinite(star.absoluteMagnitude)) {
    const magLum = Math.pow(10, (4.83 - star.absoluteMagnitude) / 2.5);
    if (magLum > 1e-6 && magLum < 1e8) return magLum;
  }
  return 1.0;
}

export function findHostStarAndInsolation(
  body: BodyRecord,
  allBodies?: BodyRecord[]
): { hostStar: BodyRecord | null; lumSolar: number | null; insolationEarth: number | null; heliocentricAu: number | null } {
  if (!allBodies || allBodies.length === 0 || body.category !== 'Planet') {
    return { hostStar: null, lumSolar: null, insolationEarth: null, heliocentricAu: null };
  }
  const byId = new Map<number, BodyRecord>(allBodies.map(b => [b.bodyId, b]));
  let cur: BodyRecord | undefined = body;
  let heliocentricBody: BodyRecord = body;
  let hostStar: BodyRecord | null = null;
  let guard = 0;

  while (cur && cur.parentBodyId !== null && cur.parentBodyId !== undefined && guard++ < 10) {
    const par = byId.get(cur.parentBodyId);
    if (!par) break;
    if (par.category === 'Star') {
      hostStar = par;
      heliocentricBody = cur;
      break;
    }
    if (par.category === 'Planet') {
      heliocentricBody = par;
    }
    cur = par;
  }

  if (!hostStar) {
    hostStar = allBodies.find(b => b.category === 'Star' && b.subType !== 'H' && b.subType !== 'SupermassiveBlackHole') ?? allBodies.find(b => b.category === 'Star') ?? null;
  }

  const smaAu = heliocentricBody.semiMajorAxis && heliocentricBody.semiMajorAxis > 0
    ? heliocentricBody.semiMajorAxis / AU_METERS
    : body.distanceFromArrivalLS && body.distanceFromArrivalLS > 0
      ? body.distanceFromArrivalLS / 499.0048
      : null;

  if (!hostStar) return { hostStar: null, lumSolar: null, insolationEarth: null, heliocentricAu: smaAu };
  const lumSolar = estimateStarLuminositySolar(hostStar);
  const insolationEarth = smaAu && smaAu > 0 ? lumSolar / (smaAu * smaAu) : null;
  return { hostStar, lumSolar, insolationEarth, heliocentricAu: smaAu };
}

export function formatDurationShort(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec === 0) return '—';
  const a = Math.abs(sec);
  if (a < 1) return `${a.toFixed(3)} s`;
  if (a < 60) return `${a.toFixed(1)} s`;
  if (a < 3600) return `${(a / 60).toFixed(1)} m`;
  if (a < 86400 * 2) return `${(a / 3600).toFixed(1)} hrs`;
  const days = a / 86400;
  if (days < 730) return `${days.toFixed(1)} d`;
  return `${(days / 365.25).toFixed(1)} yr`;
}

export function getGasVisualMeta(gasKey: string): { formula: string; color: string } {
  const k = gasKey.toLowerCase().replace(/[\s_-]+/g, '');
  if (k.includes('nitrogen')) return { formula: 'N₂', color: '#60a5fa' };
  if (k.includes('oxygen')) return { formula: 'O₂', color: '#34d399' };
  if (k.includes('carbondioxide')) return { formula: 'CO₂', color: '#f59e0b' };
  if (k.includes('hydrogen')) return { formula: 'H₂', color: '#e2e8f0' };
  if (k.includes('helium')) return { formula: 'He', color: '#fbbf24' };
  if (k.includes('methane')) return { formula: 'CH₄', color: '#22d3ee' };
  if (k.includes('water')) return { formula: 'H₂O', color: '#38bdf8' };
  if (k.includes('ammonia')) return { formula: 'NH₃', color: '#d97706' };
  if (k.includes('sulphur') || k.includes('sulfur')) return { formula: 'SO₂', color: '#facc15' };
  if (k.includes('argon')) return { formula: 'Ar', color: '#a78bfa' };
  if (k.includes('neon')) return { formula: 'Ne', color: '#fb7185' };
  if (k.includes('silicate')) return { formula: 'SiO', color: '#f97316' };
  if (k.includes('iron')) return { formula: 'Fe', color: '#ef4444' };
  return { formula: gasKey.slice(0, 4).toUpperCase(), color: '#94a3b8' };
}

/**
 * Classifies a star or planet for auto-snapshot eligibility and generates
 * concise, NASA-style scientific metadata explaining WHY the body is remarkable.
 */

export const LIGHT_SECOND_M = 299_792_458;


export function canvasToPngDataUrlAsync(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise(resolve => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(canvas.toDataURL('image/png'));
      return;
    }
    canvas.toBlob(blob => {
      if (!blob) {
        resolve(canvas.toDataURL('image/png'));
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : canvas.toDataURL('image/png'));
      reader.onerror = () => resolve(canvas.toDataURL('image/png'));
      reader.readAsDataURL(blob);
    }, 'image/png');
  });
}

/**
 * Downscales a full-resolution Telemetry Plate canvas to a compact 640×360 WebP thumbnail (~20–30 KB)
 * for local Atlas storage while full-resolution PNGs are dispatched to Discord / Stream FIFO / Pictures.
 */
export function canvasToThumbnailWebpDataUrlAsync(
  canvas: HTMLCanvasElement,
  maxW = 640,
  maxH = 360,
  quality = 0.85
): Promise<string> {
  const srcW = Math.max(1, canvas.width);
  const srcH = Math.max(1, canvas.height);
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  const tw = Math.max(1, Math.round(srcW * scale));
  const th = Math.max(1, Math.round(srcH * scale));
  const thumb = document.createElement('canvas');
  thumb.width = tw;
  thumb.height = th;
  const ctx = thumb.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, tw, th);
  }
  return new Promise(resolve => {
    if (typeof thumb.toBlob !== 'function') {
      resolve(thumb.toDataURL('image/webp', quality));
      return;
    }
    thumb.toBlob(blob => {
      if (!blob) {
        resolve(thumb.toDataURL('image/webp', quality));
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : thumb.toDataURL('image/webp', quality));
      reader.onerror = () => resolve(thumb.toDataURL('image/webp', quality));
      reader.readAsDataURL(blob);
    }, 'image/webp', quality);
  });
}

/**
 * Encodes both the full-resolution lossless PNG (for Discord / Stream FIFO) and compact 640×360 WebP thumbnail
 * (for local Atlas disk storage) concurrently off the main thread.
 */
export async function canvasToPlatePayloadsAsync(
  canvas: HTMLCanvasElement
): Promise<{ pngDataUrl: string; thumbnailWebpDataUrl: string }> {
  const [pngDataUrl, thumbnailWebpDataUrl] = await Promise.all([
    canvasToPngDataUrlAsync(canvas),
    canvasToThumbnailWebpDataUrlAsync(canvas, 640, 360, 0.85)
  ]);
  return { pngDataUrl, thumbnailWebpDataUrl };
}

/**
 * Loads an existing image URL (e.g. a legacy full-res PNG plate in Snapshots/) and downscales it to a compact
 * 640×360 WebP thumbnail for one-click storage reclamation.
 */
export function imageUrlToThumbnailWebpAsync(
  imageUrl: string,
  maxW = 640,
  maxH = 360,
  quality = 0.85
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const srcW = Math.max(1, img.naturalWidth || img.width);
      const srcH = Math.max(1, img.naturalHeight || img.height);
      const scale = Math.min(1, maxW / srcW, maxH / srcH);
      const tw = Math.max(1, Math.round(srcW * scale));
      const th = Math.max(1, Math.round(srcH * scale));
      const c = document.createElement('canvas');
      c.width = tw;
      c.height = th;
      const ctx = c.getContext('2d');
      if (!ctx) {
        reject(new Error('Failed to create 2D context'));
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, tw, th);
      void canvasToThumbnailWebpDataUrlAsync(c, tw, th, quality).then(dataUrl =>
        resolve({ dataUrl, width: tw, height: th })
      );
    };
    img.onerror = () => reject(new Error(`Failed to load ${imageUrl}`));
    img.src = imageUrl;
  });
}

/**
 * Synchronously composites a tri-mode 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate onto an offscreen canvas.
 * Callers can immediately restore WebGL state and then encode to PNG off-thread via canvasToPngDataUrlAsync()!
 */

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function drawTraitPills(
  ctx: CanvasRenderingContext2D,
  tags: string[],
  startX: number,
  tagY: number,
  maxX: number,
  mono: string
) {
  const shown = tags.slice(0, 6);
  const compact = shown.length >= 4;
  let tagX = startX;
  ctx.font = compact ? `800 9.2px ${mono}` : `800 10.5px ${mono}`;
  const padX = compact ? 10 : 14;
  const gapX = compact ? 5 : 7;
  const pillH = compact ? 18.5 : 20;
  ctx.textAlign = 'left';
  for (const rawTag of shown) {
    const isRecord = rawTag.startsWith('🏆');
    const isFirst = rawTag.startsWith('★') || rawTag === 'LANDABLE';
    const isDanger = rawTag.includes('HIGH-G') || rawTag.includes('SCORCHED') || rawTag.includes('BLACK HOLE') || rawTag === 'VOLCANIC' || rawTag.includes('SUPERMASSIVE');
    const isBio = rawTag.includes('EARTH-LIKE') || rawTag.includes('WATER') || rawTag.includes('AMMONIA') || rawTag === 'TERRAFORMABLE' || rawTag.includes('NEUTRON') || rawTag.includes('MOONS');
    const isRing = rawTag.includes('RING');
    const isTidal = rawTag === 'TIDALLY LOCKED';

    const bg = isRecord
      ? 'rgba(245, 158, 11, 0.24)'
      : isFirst
        ? 'rgba(16, 185, 129, 0.20)'
        : isDanger
          ? 'rgba(255, 46, 76, 0.22)'
          : isRing
            ? 'rgba(168, 85, 247, 0.20)'
            : isBio
              ? 'rgba(56, 189, 248, 0.20)'
              : isTidal
                ? 'rgba(250, 204, 21, 0.16)'
                : 'rgba(245, 158, 11, 0.18)';
    const border = isRecord
      ? 'rgba(251, 191, 36, 0.88)'
      : isFirst
        ? 'rgba(52, 211, 153, 0.72)'
        : isDanger
          ? 'rgba(255, 46, 76, 0.72)'
          : isRing
            ? 'rgba(192, 132, 252, 0.72)'
            : isBio
              ? 'rgba(56, 189, 248, 0.72)'
              : isTidal
                ? 'rgba(250, 204, 21, 0.68)'
                : 'rgba(251, 191, 36, 0.68)';
    const fg = isRecord ? '#fde68a' : isFirst ? '#6ee7b7' : isDanger ? '#fda4af' : isRing ? '#d8b4fe' : isBio ? '#7dd3fc' : isTidal ? '#fef08a' : '#fde68a';

    const tw = ctx.measureText(rawTag).width + padX;
    if (tagX + tw > maxX) break;
    drawRoundedRect(ctx, tagX, tagY, tw, pillH, 3);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.fillText(rawTag, tagX + padX * 0.5, tagY + (compact ? 12.5 : 13.5));
    tagX += tw + gapX;
  }
}

// ============================================================================
// MODE 1: PLANETARY BODIES — OPTION A (JPL RIGHT WING) + OPTION B (SCALE/MASS)
// ============================================================================

export function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '…';
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  let overflowed = false;
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      if (lines.length >= maxLines) {
        overflowed = true;
        break;
      }
      cur = w;
    }
  }
  if (!overflowed && cur && lines.length < maxLines) lines.push(cur);
  if (lines.length > 0) {
    const idx = lines.length - 1;
    if (overflowed) {
      let out = lines[idx].replace(/[.,;:\s]+$/, '');
      while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
        out = out.slice(0, -1).trimEnd();
      }
      lines[idx] = out + '…';
    } else {
      lines[idx] = truncateText(ctx, lines[idx], maxWidth);
    }
  }
  return lines;
}

// ============================================================================
// MODE 3: OPTION B — NASA / JPL PLANETARY RING & RESOURCE HOTSPOT BLUEPRINT
// ============================================================================

export function drawCepheusMissionPatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
): void {
  const s = size / 512;
  const tracePoly = (pts: [number, number][]) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  };

  const outerOct: [number, number][] = [
    [162, 38], [350, 38], [474, 162], [474, 350],
    [350, 474], [162, 474], [38, 350], [38, 162]
  ];
  const innerOct: [number, number][] = [
    [172, 72], [340, 72], [440, 172], [440, 340],
    [340, 440], [172, 440], [72, 340], [72, 172]
  ];

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  tracePoly(outerOct);
  ctx.fillStyle = '#0a0d13';
  ctx.fill();
  ctx.strokeStyle = '#ff2e4c';
  ctx.lineWidth = 22;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  const bg = ctx.createRadialGradient(256, 215, 10, 256, 215, 220);
  bg.addColorStop(0, '#141a24');
  bg.addColorStop(1, '#07090e');
  tracePoly(innerOct);
  ctx.fillStyle = bg;
  ctx.fill();

  ctx.save();
  tracePoly(innerOct);
  ctx.clip();

  ctx.save();
  ctx.translate(268, 350);
  ctx.rotate((-30 * Math.PI) / 180);
  ctx.beginPath();
  ctx.ellipse(0, 0, 160, 54, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#ff2e4c';
  ctx.lineWidth = 20;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 154, 48, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 11;
  ctx.stroke();
  ctx.restore();

  const quadArc = (x0: number, y0: number, qx: number, qy: number, x2: number, y2: number, color: string, width: number) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(qx, qy, x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  quadArc(48, 382, 256, 258, 464, 382, '#ffffff', 24);
  quadArc(48, 412, 256, 288, 464, 412, '#07090e', 14);
  quadArc(48, 428, 256, 304, 464, 428, '#ffffff', 15);

  ctx.save();
  ctx.translate(268, 350);
  ctx.rotate((-30 * Math.PI) / 180);
  ctx.beginPath();
  ctx.ellipse(0, 0, 160, 54, 0, (18 * Math.PI) / 180, (162 * Math.PI) / 180);
  ctx.strokeStyle = '#07090e';
  ctx.lineWidth = 32;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 160, 54, 0, (-4 * Math.PI) / 180, (184 * Math.PI) / 180);
  ctx.strokeStyle = '#ff2e4c';
  ctx.lineWidth = 20;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 154, 48, 0, (-4 * Math.PI) / 180, (184 * Math.PI) / 180);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 11;
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 126); ctx.lineTo(206, 186); ctx.lineTo(220, 250);
  ctx.lineTo(292, 242); ctx.lineTo(304, 182); ctx.lineTo(256, 126);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  for (const [sx, sy, sr] of [[206, 186, 10], [304, 182, 9.5], [220, 250, 9.5], [292, 242, 9]] as const) {
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  tracePoly([
    [256, 86], [267, 115], [296, 126], [267, 137],
    [256, 166], [245, 137], [216, 126], [245, 115]
  ]);
  ctx.fillStyle = '#ff2e4c';
  ctx.fill();

  tracePoly([
    [256, 102], [263, 119], [280, 126], [263, 133],
    [256, 150], [249, 133], [232, 126], [249, 119]
  ]);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.restore();

  tracePoly(innerOct);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.stroke();

  ctx.restore();
}
