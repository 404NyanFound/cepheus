import type { GenesisForecastResult } from './genesisForecastEngine';
import type { FutureEpochProjection } from './genesisFutureEpoch';

// ---------------------------------------------------------------------------
// C.E.P.H.E.U.S. — Sketch-Faithful Genesis & Fate Forecast Blueprint Plate
// Matches the 2-column scientific blueprint layout:
//  - Top telemetry bar + centered system/epoch title pill
//  - Left ~70%: Auto-framed elevated 3D orbital viewport with subtle AU grid
//    ticks, 3D-projected non-crossing leader-line callout cards, and a
//    synchronous 1:1 magnified telephoto inset window with zoom frustum rays
//  - Right ~28%: GENESIS & FATE FORECAST sidebar card (Formation Era progress,
//    Predicted New Bodies / Epoch Changes, 4-node horizontal System Fate
//    Timeline rail, and Confidence & Theoretical Caveat bar)
// ---------------------------------------------------------------------------

export interface GenesisPlateCalloutAnchor {
  id: string;
  title: string;
  subtitle: string;
  accentHex: string;
  /** Normalized viewport coordinates [0..1] on the rendered main canvas */
  nx: number;
  ny: number;
}

export interface GenesisPlateInset {
  canvas: HTMLCanvasElement;
  title: string;
  subtitle: string;
  zoomLabel: string;
  accentHex: string;
  /** Normalized target box center [0..1] on the rendered main canvas */
  targetNx: number;
  targetNy: number;
}

export interface GenesisPlateOptions {
  systemName: string;
  commanderName?: string | null;
  shipName?: string | null;
  forecast: GenesisForecastResult;
  projection: FutureEpochProjection;
  anchors: GenesisPlateCalloutAnchor[];
  inset: GenesisPlateInset | null;
  width?: number;
  height?: number;
}

function formatEpochShort(my: number): string {
  if (my <= 0) return 'NOW';
  if (my >= 1000) return `+${(my / 1000).toFixed(my % 1000 === 0 ? 0 : 1)} GY`;
  return `+${Math.round(my)} MY`;
}

function formatAuShort(au: number): string {
  if (!Number.isFinite(au) || au <= 0) return 'N/A';
  if (au >= 100) return `${au.toFixed(0)} AU`;
  if (au >= 10) return `${au.toFixed(1)} AU`;
  if (au >= 1) return `${au.toFixed(2)} AU`;
  if (au >= 0.05) return `${au.toFixed(3)} AU`;
  return `${au.toFixed(4)} AU`;
}

function drawRoundedRect(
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

function clipText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 6 && ctx.measureText(s + '…').width > maxW) {
    s = s.slice(0, -1);
  }
  return s + '…';
}

export function compositeGenesisForecastPlateCanvas(
  sourceCanvas: HTMLCanvasElement,
  opts: GenesisPlateOptions
): HTMLCanvasElement {
  const W = opts.width ?? 1920;
  const H = opts.height ?? 1080;
  const sc = W / 1920;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const isFuture = opts.projection.isFuture;
  const primaryAccent = isFuture ? '#38bdf8' : '#34d399';

  // 1. Deep space slate-navy backdrop
  ctx.fillStyle = '#040811';
  ctx.fillRect(0, 0, W, H);

  // Layout geometry matching the concept sketch
  const outerPad = 24 * sc;
  const topBarH = 92 * sc;
  const gap = 18 * sc;
  const sidebarW = 490 * sc;
  const vpX = outerPad;
  const vpY = topBarH + 10 * sc;
  const vpW = W - outerPad * 2 - sidebarW - gap;
  const vpH = H - vpY - outerPad - 18 * sc;

  const sbX = vpX + vpW + gap;
  const sbY = vpY;
  const sbH = vpH;

  // 2. Render Main 3D Orbital Viewport inside clipped left panel
  ctx.save();
  drawRoundedRect(ctx, vpX, vpY, vpW, vpH, 10 * sc);
  ctx.clip();
  ctx.fillStyle = '#03060d';
  ctx.fillRect(vpX, vpY, vpW, vpH);

  // Aspect-correct center crop of sourceCanvas into viewport box
  const srcW = sourceCanvas.width || vpW;
  const srcH = sourceCanvas.height || vpH;
  const srcAsp = srcW / Math.max(1, srcH);
  const dstAsp = vpW / Math.max(1, vpH);
  let drawW = vpW;
  let drawH = vpH;
  let drawX = vpX;
  let drawY = vpY;
  if (srcAsp > dstAsp) {
    drawH = vpH;
    drawW = vpH * srcAsp;
    drawX = vpX + (vpW - drawW) * 0.5;
  } else {
    drawW = vpW;
    drawH = vpW / Math.max(0.01, srcAsp);
    drawY = vpY + (vpH - drawH) * 0.5;
  }
  ctx.drawImage(sourceCanvas, drawX, drawY, drawW, drawH);

  // Helper to map normalized main-canvas coords [0..1] into viewport pixels
  const mapNormToVp = (nx: number, ny: number) => ({
    x: drawX + nx * drawW,
    y: drawY + ny * drawH
  });

  // Subtle scientific reticle grid & corner AU scale ticks inside viewport (matching sketch!)
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.11)';
  ctx.lineWidth = 1 * sc;
  const vCx = vpX + vpW * 0.5;
  const vCy = vpY + vpH * 0.5;
  ctx.beginPath();
  ctx.moveTo(vpX + 20 * sc, vCy);
  ctx.lineTo(vpX + vpW - 20 * sc, vCy);
  ctx.moveTo(vCx, vpY + 20 * sc);
  ctx.lineTo(vCx, vpY + vpH - 20 * sc);
  ctx.stroke();

  // Top-left scale ruler ticks
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
  ctx.lineWidth = 1.2 * sc;
  ctx.beginPath();
  ctx.moveTo(vpX + 18 * sc, vpY + 18 * sc);
  ctx.lineTo(vpX + 210 * sc, vpY + 18 * sc);
  ctx.moveTo(vpX + 18 * sc, vpY + 18 * sc);
  ctx.lineTo(vpX + 18 * sc, vpY + 150 * sc);
  for (let i = 1; i <= 12; i++) {
    const tx = vpX + 18 * sc + i * 15 * sc;
    const len = i % 4 === 0 ? 10 * sc : 5 * sc;
    ctx.moveTo(tx, vpY + 18 * sc);
    ctx.lineTo(tx, vpY + 18 * sc + len);
  }
  for (let i = 1; i <= 8; i++) {
    const ty = vpY + 18 * sc + i * 15 * sc;
    const len = i % 4 === 0 ? 10 * sc : 5 * sc;
    ctx.moveTo(vpX + 18 * sc, ty);
    ctx.lineTo(vpX + 18 * sc + len, ty);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
  ctx.font = `600 ${Math.round(12 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(
    isFuture ? `EPOCH ${formatEpochShort(opts.projection.epochDeltaMY)} · 1:1 HERO` : 'KEPLERIAN GENESIS GRID',
    vpX + 34 * sc,
    vpY + 42 * sc
  );

  // Subtle top-right compass rose glyph inside viewport
  const compX = vpX + vpW - 58 * sc;
  const compY = vpY + 58 * sc;
  const compR = 24 * sc;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1.2 * sc;
  ctx.beginPath();
  ctx.arc(compX, compY, compR, 0, Math.PI * 2);
  ctx.moveTo(compX, compY - compR - 6 * sc);
  ctx.lineTo(compX, compY + compR + 6 * sc);
  ctx.moveTo(compX - compR - 6 * sc, compY);
  ctx.lineTo(compX + compR + 6 * sc, compY);
  ctx.stroke();
  ctx.fillStyle = 'rgba(203, 213, 225, 0.75)';
  ctx.font = `700 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.fillText('N', compX, compY - compR - 10 * sc);
  ctx.textAlign = 'left';

  // 3. Bottom-Right Synchronous 1:1 Telephoto Inset Window (just like the sketch!)
  let insetBox: { x: number; y: number; w: number; h: number } | null = null;
  if (opts.inset) {
    const iw = 390 * sc;
    const ih = 240 * sc;
    const ix = vpX + vpW - iw - 22 * sc;
    const iy = vpY + vpH - ih - 22 * sc;
    insetBox = { x: ix, y: iy, w: iw, h: ih };

    const tPt = mapNormToVp(opts.inset.targetNx, opts.inset.targetNy);
    const inVpBounds =
      tPt.x >= vpX + 20 * sc &&
      tPt.x <= vpX + vpW - 20 * sc &&
      tPt.y >= vpY + 20 * sc &&
      tPt.y <= vpY + vpH - 20 * sc;

    // Target reticle box + dashed zoom frustum rays to inset corners
    if (inVpBounds) {
      const boxHalf = 22 * sc;
      ctx.strokeStyle = opts.inset.accentHex;
      ctx.lineWidth = 1.6 * sc;
      ctx.strokeRect(tPt.x - boxHalf, tPt.y - boxHalf, boxHalf * 2, boxHalf * 2);

      ctx.save();
      ctx.setLineDash([6 * sc, 5 * sc]);
      ctx.strokeStyle = `${opts.inset.accentHex}99`;
      ctx.lineWidth = 1.3 * sc;
      ctx.beginPath();
      ctx.moveTo(tPt.x + boxHalf, tPt.y - boxHalf);
      ctx.lineTo(ix, iy);
      ctx.moveTo(tPt.x - boxHalf, tPt.y + boxHalf);
      ctx.lineTo(ix, iy + ih);
      ctx.stroke();
      ctx.restore();
    }

    // Inset frame panel
    drawRoundedRect(ctx, ix, iy, iw, ih, 8 * sc);
    ctx.fillStyle = 'rgba(4, 10, 20, 0.94)';
    ctx.fill();
    ctx.strokeStyle = opts.inset.accentHex;
    ctx.lineWidth = 1.8 * sc;
    ctx.stroke();

    // Inset header bar
    const hdrH = 44 * sc;
    ctx.fillStyle = 'rgba(8, 16, 28, 0.95)';
    ctx.save();
    drawRoundedRect(ctx, ix + 1 * sc, iy + 1 * sc, iw - 2 * sc, hdrH, 7 * sc);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(13 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, opts.inset.title.toUpperCase(), iw - 104 * sc), ix + 12 * sc, iy + 20 * sc);

    ctx.fillStyle = opts.inset.accentHex;
    ctx.font = `600 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, opts.inset.subtitle, iw - 24 * sc), ix + 12 * sc, iy + 36 * sc);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `700 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(opts.inset.zoomLabel, ix + iw - 12 * sc, iy + 20 * sc);
    ctx.textAlign = 'left';

    // Draw live 1:1 telephoto inset image inside lower area
    const imgX = ix + 4 * sc;
    const imgY = iy + hdrH + 2 * sc;
    const imgW = iw - 8 * sc;
    const imgH = ih - hdrH - 6 * sc;
    ctx.save();
    drawRoundedRect(ctx, imgX, imgY, imgW, imgH, 5 * sc);
    ctx.clip();
    const isW = opts.inset.canvas.width || imgW;
    const isH = opts.inset.canvas.height || imgH;
    const isAsp = isW / Math.max(1, isH);
    const idAsp = imgW / Math.max(1, imgH);
    let idW = imgW;
    let idH = imgH;
    let idX = imgX;
    let idY = imgY;
    if (isAsp > idAsp) {
      idH = imgH;
      idW = imgH * isAsp;
      idX = imgX + (imgW - idW) * 0.5;
    } else {
      idW = imgW;
      idH = imgW / Math.max(0.01, isAsp);
      idY = imgY + (imgH - idH) * 0.5;
    }
    ctx.drawImage(opts.inset.canvas, idX, idY, idW, idH);
    ctx.restore();
  }

  // 4. Annotated Non-Crossing Leader-Line Callout Cards (top-left, top-right, bottom-left, mid-right)
  // Filter anchors that project cleanly inside the viewport
  const validAnchors = opts.anchors
    .map((a) => ({ ...a, pt: mapNormToVp(a.nx, a.ny) }))
    .filter(
      (a) =>
        a.pt.x >= vpX + 30 * sc &&
        a.pt.x <= vpX + vpW - 30 * sc &&
        a.pt.y >= vpY + 30 * sc &&
        a.pt.y <= vpY + vpH - 30 * sc
    )
    .slice(0, 4);

  // Assign clean non-overlapping corner/edge slots based on anchor position
  const cardW = 285 * sc;
  const cardH = 56 * sc;
  const candidateSlots = [
    { x: vpX + 26 * sc, y: vpY + 74 * sc, side: 'left' as const },
    { x: vpX + vpW - cardW - 26 * sc, y: vpY + 104 * sc, side: 'right' as const },
    { x: vpX + 26 * sc, y: vpY + vpH - cardH - 54 * sc, side: 'left' as const },
    { x: vpX + vpW - cardW - 26 * sc, y: vpY + 190 * sc, side: 'right' as const }
  ];

  // Greedy nearest-slot assignment so leader lines don't cross awkwardly
  const usedSlots = new Set<number>();
  const placedCallouts: Array<{
    anchor: (typeof validAnchors)[number];
    slot: (typeof candidateSlots)[number];
  }> = [];

  for (const anchor of validAnchors) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let si = 0; si < candidateSlots.length; si++) {
      if (usedSlots.has(si)) continue;
      const sl = candidateSlots[si];
      // Avoid colliding with insetBox
      if (
        insetBox &&
        !(
          sl.x + cardW + 10 * sc < insetBox.x ||
          sl.x > insetBox.x + insetBox.w + 10 * sc ||
          sl.y + cardH + 10 * sc < insetBox.y ||
          sl.y > insetBox.y + insetBox.h + 10 * sc
        )
      ) {
        continue;
      }
      const cx = sl.x + cardW * 0.5;
      const cy = sl.y + cardH * 0.5;
      const d = Math.hypot(anchor.pt.x - cx, anchor.pt.y - cy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = si;
      }
    }
    if (bestIdx >= 0) {
      usedSlots.add(bestIdx);
      placedCallouts.push({ anchor, slot: candidateSlots[bestIdx] });
    }
  }

  for (const { anchor, slot } of placedCallouts) {
    const { x: tx, y: ty } = anchor.pt;
    const edgeX = slot.side === 'left' ? slot.x + cardW : slot.x;
    const edgeY = slot.y + cardH * 0.5;
    const kneeX = slot.side === 'left' ? edgeX + 26 * sc : edgeX - 26 * sc;

    // Leader line + hollow target reticle ring (never buries small planets!)
    ctx.strokeStyle = anchor.accentHex;
    ctx.lineWidth = 1.6 * sc;
    ctx.beginPath();
    ctx.moveTo(edgeX, edgeY);
    ctx.lineTo(kneeX, edgeY);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(tx, ty, 6.5 * sc, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 10, 18, 0.72)';
    ctx.fill();
    ctx.strokeStyle = anchor.accentHex;
    ctx.lineWidth = 2 * sc;
    ctx.stroke();

    // Boxed callout card
    drawRoundedRect(ctx, slot.x, slot.y, cardW, cardH, 6 * sc);
    ctx.fillStyle = 'rgba(6, 13, 24, 0.90)';
    ctx.fill();
    ctx.strokeStyle = `${anchor.accentHex}bb`;
    ctx.lineWidth = 1.4 * sc;
    ctx.stroke();

    // Left accent bar
    ctx.fillStyle = anchor.accentHex;
    ctx.fillRect(slot.x + 1 * sc, slot.y + 6 * sc, 3.5 * sc, cardH - 12 * sc);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(13 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, anchor.title.toUpperCase(), cardW - 22 * sc), slot.x + 13 * sc, slot.y + 23 * sc);

    ctx.fillStyle = anchor.accentHex;
    ctx.font = `600 ${Math.round(11.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, anchor.subtitle, cardW - 22 * sc), slot.x + 13 * sc, slot.y + 43 * sc);
  }

  // Bottom-left subtle vessel & attribution tag inside viewport
  const vesselStr = [
    opts.shipName ? `VESSEL: ${opts.shipName.toUpperCase()}` : null,
    opts.commanderName ? `CMDR ${opts.commanderName.toUpperCase()}` : 'CMDR 404NYANFOUND'
  ]
    .filter(Boolean)
    .join('  //  ');
  ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
  ctx.font = `600 ${Math.round(11.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(vesselStr, vpX + 18 * sc, vpY + vpH - 14 * sc);

  ctx.restore(); // end viewport clip

  // Viewport crisp outer border
  drawRoundedRect(ctx, vpX, vpY, vpW, vpH, 10 * sc);
  ctx.strokeStyle = isFuture ? 'rgba(56, 189, 248, 0.48)' : 'rgba(52, 211, 153, 0.45)';
  ctx.lineWidth = 1.6 * sc;
  ctx.stroke();

  // 5. Top Telemetry Header Bar + Centered System/Epoch Title Pill (Sketch Match!)
  drawRoundedRect(ctx, outerPad, 14 * sc, W - outerPad * 2, topBarH - 16 * sc, 8 * sc);
  ctx.fillStyle = 'rgba(8, 15, 26, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
  ctx.lineWidth = 1.2 * sc;
  ctx.stroke();

  ctx.fillStyle = primaryAccent;
  ctx.font = `800 ${Math.round(19 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('C.E.P.H.E.U.S. //', outerPad + 18 * sc, 45 * sc);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('SYSTEM GENESIS & FORMATION FORECAST', outerPad + 225 * sc, 45 * sc);

  const utcStr = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(13 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(`UTC ${utcStr}  ·  TELEMETRY: LOCAL ARCHIVE`, W - outerPad - 18 * sc, 44 * sc);
  ctx.textAlign = 'left';

  // Centered floating title pill straddling header bottom (iconic sketch signature!)
  const pillText = isFuture
    ? `${opts.systemName.toUpperCase()} · FUTURE EPOCH ${formatEpochShort(opts.projection.epochDeltaMY)} · SYNTHETIC PROJECTION`
    : `${opts.systemName.toUpperCase()} · ${opts.forecast.systemAgeMY != null ? `AGE ${opts.forecast.systemAgeMY >= 1000 ? `${(opts.forecast.systemAgeMY / 1000).toFixed(2)} GY` : `${opts.forecast.systemAgeMY.toFixed(1)} MY`}` : 'AGE N/A'} · ${opts.forecast.eraLabel.toUpperCase()}`;
  ctx.font = `800 ${Math.round(15 * sc)}px "JetBrains Mono", Consolas, monospace`;
  const pillTextW = ctx.measureText(pillText).width;
  const pillW = Math.min(W - outerPad * 4, pillTextW + 44 * sc);
  const pillH = 34 * sc;
  const pillX = (W - pillW) * 0.5;
  const pillY = topBarH - 22 * sc;
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 17 * sc);
  ctx.fillStyle = '#071322';
  ctx.fill();
  ctx.strokeStyle = primaryAccent;
  ctx.lineWidth = 1.8 * sc;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(clipText(ctx, pillText, pillW - 24 * sc), W * 0.5, pillY + 22 * sc);
  ctx.textAlign = 'left';

  // 6. Right-Hand Dedicated GENESIS & FATE FORECAST Card (Exact 4-Section Sketch Layout!)
  drawRoundedRect(ctx, sbX, sbY, sidebarW, sbH, 10 * sc);
  ctx.fillStyle = 'rgba(7, 13, 24, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
  ctx.lineWidth = 1.5 * sc;
  ctx.stroke();

  const sx = sbX + 20 * sc;
  const sw = sidebarW - 40 * sc;
  let cy = sbY + 34 * sc;

  // Sidebar Title
  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${Math.round(20 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('GENESIS & FATE FORECAST', sx, cy);
  ctx.fillStyle = primaryAccent;
  ctx.textAlign = 'right';
  ctx.font = `700 ${Math.round(12 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(isFuture ? formatEpochShort(opts.projection.epochDeltaMY) : 'PRESENT', sbX + sidebarW - 20 * sc, cy - 2 * sc);
  ctx.textAlign = 'left';

  cy += 14 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1 * sc;
  ctx.beginPath();
  ctx.moveTo(sx, cy);
  ctx.lineTo(sx + sw, cy);
  ctx.stroke();
  cy += 16 * sc;

  // Section 6A: FORMATION ERA Box + Progress Bar
  const eraBoxH = 122 * sc;
  drawRoundedRect(ctx, sx, cy, sw, eraBoxH, 8 * sc);
  ctx.fillStyle = 'rgba(15, 26, 44, 0.75)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.22)';
  ctx.stroke();

  ctx.fillStyle = primaryAccent;
  ctx.font = `800 ${Math.round(13.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(clipText(ctx, `ERA: ${opts.forecast.eraLabel.toUpperCase()}`, sw - 24 * sc), sx + 14 * sc, cy + 25 * sc);

  const ageSub = isFuture
    ? `SIMULATED OFFSET ${formatEpochShort(opts.projection.epochDeltaMY)} · HOST ${opts.forecast.hostMassSolar.toFixed(2)} M☉`
    : `${opts.forecast.systemAgeMY != null ? `AGE ${opts.forecast.systemAgeMY >= 1000 ? `${(opts.forecast.systemAgeMY / 1000).toFixed(2)} GY` : `${opts.forecast.systemAgeMY.toFixed(1)} MY`}` : 'AGE MISSING'} · HOST ${opts.forecast.hostMassSolar.toFixed(2)} M☉ · ${opts.forecast.thermo.isNonLuminousHost ? 'NON-LUM BH' : `H₂O SNOW ${formatAuShort(opts.forecast.thermo.waterSnowLineAu)}`}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 ${Math.round(11.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(clipText(ctx, ageSub, sw - 24 * sc), sx + 14 * sc, cy + 46 * sc);

  // Era progress bar
  const eraBarX = sx + 14 * sc;
  const eraBarY = cy + 62 * sc;
  const eraBarW = sw - 28 * sc;
  const eraBarH = 14 * sc;
  const eraPct =
    opts.forecast.stellarLifetimeMY && opts.forecast.systemAgeMY != null
      ? Math.max(0.05, Math.min(1.0, (opts.forecast.systemAgeMY + opts.projection.epochDeltaMY) / opts.forecast.stellarLifetimeMY))
      : opts.forecast.era === 'PRIMORDIAL_GAS_DISK'
        ? Math.max(0.1, Math.min(1, (opts.forecast.systemAgeMY ?? 2) / 10))
        : 0.72;
  drawRoundedRect(ctx, eraBarX, eraBarY, eraBarW, eraBarH, 7 * sc);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  drawRoundedRect(ctx, eraBarX, eraBarY, Math.max(12 * sc, eraBarW * eraPct), eraBarH, 7 * sc);
  const eraBarGrad = ctx.createLinearGradient(eraBarX, 0, eraBarX + eraBarW, 0);
  eraBarGrad.addColorStop(0, '#38bdf8');
  eraBarGrad.addColorStop(1, '#34d399');
  ctx.fillStyle = eraBarGrad;
  ctx.fill();

  const msFoot =
    opts.forecast.stellarLifetimeMY != null
      ? `${Math.round(eraPct * 100)}% OF MAIN-SEQUENCE LIFETIME (τ_MS ≈ ${opts.forecast.stellarLifetimeMY >= 1000 ? `${(opts.forecast.stellarLifetimeMY / 1000).toFixed(1)} GY` : `${Math.round(opts.forecast.stellarLifetimeMY)} MY`})`
      : `${opts.forecast.eraLabel.toUpperCase()} · SECULAR EVOLUTION`;
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(clipText(ctx, msFoot, sw - 28 * sc), sx + 14 * sc, cy + 98 * sc);

  cy += eraBoxH + 18 * sc;

  // Section 6B: PREDICTED NEW BODIES / EPOCH CHANGES (Up to 3 Color-Coded Cards!)
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `800 ${Math.round(14 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(isFuture ? `EPOCH ${formatEpochShort(opts.projection.epochDeltaMY)} EVENTS` : 'PREDICTED NEW BODIES', sx, cy);
  cy += 12 * sc;

  interface CardItem {
    title: string;
    detail: string;
    accent: string;
    bg: string;
  }
  const cards: CardItem[] = [];
  if (isFuture && opts.projection.events.length > 0) {
    for (const ev of opts.projection.events.slice(0, 3)) {
      cards.push({
        title: ev.title,
        detail: ev.detail,
        accent: ev.accentHex,
        bg: 'rgba(15, 28, 44, 0.85)'
      });
    }
  } else if (opts.forecast.candidates.length > 0) {
    for (const c of opts.forecast.candidates.slice(0, 3)) {
      const isRoche = c.kind === 'roche_edge_moon';
      const isBelt = c.kind === 'belt_assembly';
      cards.push({
        title: isRoche
          ? `ROCHE RING: ${c.hostName} (${c.rocheRatio?.toFixed(2)}× d_R)`
          : `${c.label.toUpperCase()} @ ${formatAuShort(c.predictedOrbitAu)}`,
        detail: isRoche
          ? `${Math.round(c.probabilityScore * 100)}% — ${c.predictedSubType} (R~${c.predictedRadiusKm} km)`
          : `${Math.round(c.probabilityScore * 100)}% — ${c.predictedSubType} (~${c.predictedMassEarth} M⊕)`,
        accent: isRoche ? '#e879f9' : isBelt ? '#fbbf24' : '#34d399',
        bg: isRoche
          ? 'rgba(88, 28, 135, 0.25)'
          : isBelt
            ? 'rgba(120, 53, 15, 0.25)'
            : 'rgba(6, 78, 59, 0.28)'
      });
    }
  } else {
    cards.push({
      title: opts.forecast.gapAnalysisLocked ? 'GAP ANALYSIS LOCKED (PARTIAL SCAN)' : 'NO ACTIVE PRIMORDIAL NURSERIES',
      detail: opts.forecast.gapAnalysisLocked
        ? 'Complete FSS scan to unlock Hill-sphere gap evaluation.'
        : 'System formation era has closed; stellar evolution governs fate.',
      accent: opts.forecast.gapAnalysisLocked ? '#fb7185' : '#94a3b8',
      bg: 'rgba(30, 41, 59, 0.45)'
    });
  }

  const cardItemH = 68 * sc;
  for (const item of cards) {
    drawRoundedRect(ctx, sx, cy, sw, cardItemH, 7 * sc);
    ctx.fillStyle = item.bg;
    ctx.fill();
    ctx.strokeStyle = `${item.accent}88`;
    ctx.lineWidth = 1.3 * sc;
    ctx.stroke();

    // Glowing dot indicator
    ctx.beginPath();
    ctx.arc(sx + 16 * sc, cy + 23 * sc, 5 * sc, 0, Math.PI * 2);
    ctx.fillStyle = item.accent;
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(12.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, item.title, sw - 38 * sc), sx + 28 * sc, cy + 27 * sc);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 ${Math.round(11.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(clipText(ctx, item.detail, sw - 38 * sc), sx + 28 * sc, cy + 49 * sc);

    cy += cardItemH + 10 * sc;
  }

  // Push Timeline & Confidence cleanly to lower section of sidebar
  const confBoxH = 120 * sc;
  const tlBoxH = 132 * sc;
  const confY = sbY + sbH - confBoxH - 18 * sc;
  const tlY = confY - tlBoxH - 16 * sc;

  // Section 6C: SYSTEM FATE TIMELINE (Iconic 4-Node Horizontal Rail!)
  drawRoundedRect(ctx, sx, tlY, sw, tlBoxH, 8 * sc);
  ctx.fillStyle = 'rgba(13, 22, 38, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.22)';
  ctx.lineWidth = 1.2 * sc;
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `800 ${Math.round(13.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('SYSTEM FATE TIMELINE', sx + 14 * sc, tlY + 26 * sc);

  const milestones = opts.forecast.milestones.slice(0, 4);
  const railY = tlY + 62 * sc;
  const railStartX = sx + 42 * sc;
  const railEndX = sx + sw - 42 * sc;

  if (milestones.length > 1) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 2.4 * sc;
    ctx.beginPath();
    ctx.moveTo(railStartX, railY);
    ctx.lineTo(railEndX, railY);
    ctx.stroke();
  }

  milestones.forEach((m, idx) => {
    const t = milestones.length === 1 ? 0.5 : idx / (milestones.length - 1);
    const nx = railStartX + t * (railEndX - railStartX);
    const isDanger = m.stage === 'SUPERNOVA' || m.stage === 'RED_GIANT';
    const isActiveNode =
      (!isFuture && idx === 0) ||
      (isFuture &&
        ((idx === milestones.length - 1 && opts.projection.epochDeltaMY >= m.epochDeltaMY) ||
          (opts.projection.epochDeltaMY >= m.epochDeltaMY &&
            (idx + 1 >= milestones.length || opts.projection.epochDeltaMY < milestones[idx + 1].epochDeltaMY))));

    const nodeCol = isActiveNode ? '#fbbf24' : isDanger ? '#fb7185' : '#38bdf8';

    if (isActiveNode) {
      ctx.beginPath();
      ctx.arc(nx, railY, 12 * sc, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(nx, railY, 6.5 * sc, 0, Math.PI * 2);
    ctx.fillStyle = isActiveNode ? nodeCol : '#0b1424';
    ctx.fill();
    ctx.strokeStyle = nodeCol;
    ctx.lineWidth = 2.2 * sc;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = isActiveNode ? '#fde68a' : '#f1f5f9';
    ctx.font = `800 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
    const timeLbl = m.epochDeltaMY === 0 ? 'NOW' : formatEpochShort(m.epochDeltaMY);
    ctx.fillText(timeLbl, nx, railY + 26 * sc);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${Math.round(9.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
    const shortStage =
      m.stage === 'CURRENT'
        ? 'Observed'
        : m.stage === 'GAS_DISPERSAL'
          ? 'Gas Clears'
          : m.stage === 'TERRESTRIAL_SETTLED'
            ? 'Settled'
            : m.stage === 'RED_GIANT'
              ? 'Red Giant'
              : m.stage === 'SUPERNOVA'
                ? 'Supernova'
                : m.stage === 'WHITE_DWARF'
                  ? 'White Dwarf'
                  : m.stage === 'NEUTRON_OR_BH'
                    ? 'Remnant'
                    : 'Long MS';
    ctx.fillText(shortStage, nx, railY + 42 * sc);
    ctx.textAlign = 'left';
  });

  // Section 6D: CONFIDENCE & CAVEAT Box (Bottom-Right Sketch Match!)
  drawRoundedRect(ctx, sx, confY, sw, confBoxH, 8 * sc);
  ctx.fillStyle = 'rgba(13, 22, 38, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
  ctx.lineWidth = 1.2 * sc;
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `800 ${Math.round(13.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('CONFIDENCE & CAVEAT', sx + 14 * sc, confY + 24 * sc);

  ctx.fillStyle = '#fde68a';
  ctx.font = `700 ${Math.round(11 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('⚠ THEORETICAL FORECAST · STOCHASTIC DISK PHYSICS', sx + 14 * sc, confY + 46 * sc);

  const cBarX = sx + 14 * sc;
  const cBarY = confY + 58 * sc;
  const cBarW = sw - 28 * sc;
  const cBarH = 12 * sc;
  const confCol =
    opts.forecast.confidencePct >= 85
      ? '#34d399'
      : opts.forecast.confidencePct >= 60
        ? '#fbbf24'
        : '#fb7185';
  drawRoundedRect(ctx, cBarX, cBarY, cBarW, cBarH, 6 * sc);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fill();
  drawRoundedRect(ctx, cBarX, cBarY, Math.max(10 * sc, cBarW * (opts.forecast.confidencePct / 100)), cBarH, 6 * sc);
  ctx.fillStyle = confCol;
  ctx.fill();

  ctx.fillStyle = confCol;
  ctx.font = `800 ${Math.round(12.5 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(
    `${opts.forecast.confidencePct}% CONFIDENCE RATING  ·  ${opts.forecast.completeness} (${opts.forecast.scannedBodies}/${opts.forecast.totalBodies || opts.forecast.scannedBodies})`,
    sx + 14 * sc,
    confY + 90 * sc
  );

  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(10 * sc)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('NOT OBSERVED IN ELITE DANGEROUS · BY 404NYANFOUND', sx + 14 * sc, confY + 108 * sc);

  return canvas;
}
