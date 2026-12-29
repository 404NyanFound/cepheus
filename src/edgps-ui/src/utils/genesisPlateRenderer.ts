import type { GenesisForecastResult } from './genesisForecastEngine';
import type { FutureEpochProjection } from './genesisFutureEpoch';

// ---------------------------------------------------------------------------
// C.E.P.H.E.U.S. — Stamped Theoretical Genesis Forecast Plate Renderer (Phase 4)
// Composites a high-resolution lossless PNG telemetry plate directly from the
// live 3D Orrery canvas, unmistakably stamped as a THEORETICAL PROJECTION
// (never observed in Elite Dangerous) and exported straight to Pictures\CEPHEUS\.
// ---------------------------------------------------------------------------

export interface GenesisPlateOptions {
  systemName: string;
  commanderName?: string | null;
  shipName?: string | null;
  forecast: GenesisForecastResult;
  projection: FutureEpochProjection;
  width?: number;
  height?: number;
}

function formatEpochShort(my: number): string {
  if (my <= 0) return 'PRESENT (NOW)';
  if (my >= 1000) return `+${(my / 1000).toFixed(my % 1000 === 0 ? 0 : 2)} GY`;
  return `+${Math.round(my)} MY`;
}

function formatAuShort(au: number): string {
  if (!Number.isFinite(au) || au <= 0) return 'N/A';
  if (au >= 100) return `${au.toFixed(0)} AU`;
  if (au >= 10) return `${au.toFixed(1)} AU`;
  if (au >= 1) return `${au.toFixed(2)} AU`;
  return `${au.toFixed(3)} AU`;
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

export function compositeGenesisForecastPlateCanvas(
  sourceCanvas: HTMLCanvasElement,
  opts: GenesisPlateOptions
): HTMLCanvasElement {
  const W = opts.width ?? 1920;
  const H = opts.height ?? 1080;
  const scale = W / 1920;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Background fill + center-cropped aspect-correct 3D viewport capture
  ctx.fillStyle = '#03050a';
  ctx.fillRect(0, 0, W, H);

  const srcW = sourceCanvas.width || W;
  const srcH = sourceCanvas.height || H;
  const srcAspect = srcW / Math.max(1, srcH);
  const dstAspect = W / H;
  let drawW = W;
  let drawH = H;
  let drawX = 0;
  let drawY = 0;
  if (srcAspect > dstAspect) {
    drawH = H;
    drawW = H * srcAspect;
    drawX = (W - drawW) * 0.5;
  } else {
    drawW = W;
    drawH = W / Math.max(0.01, srcAspect);
    drawY = (H - drawH) * 0.5;
  }
  ctx.drawImage(sourceCanvas, drawX, drawY, drawW, drawH);

  // Subtle top & bottom gradient scrims for crisp telemetry legibility
  const topGrad = ctx.createLinearGradient(0, 0, 0, 175 * scale);
  topGrad.addColorStop(0, 'rgba(3, 8, 16, 0.90)');
  topGrad.addColorStop(0.65, 'rgba(3, 8, 16, 0.48)');
  topGrad.addColorStop(1, 'rgba(3, 8, 16, 0.0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 175 * scale);

  const botGrad = ctx.createLinearGradient(0, H - 235 * scale, 0, H);
  botGrad.addColorStop(0, 'rgba(3, 8, 16, 0.0)');
  botGrad.addColorStop(0.32, 'rgba(3, 8, 16, 0.72)');
  botGrad.addColorStop(1, 'rgba(3, 8, 16, 0.96)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, H - 235 * scale, W, 235 * scale);

  const pad = 34 * scale;
  const isFuture = opts.projection.isFuture;
  const accentCss = isFuture ? '#38bdf8' : '#34d399';
  const accentSoft = isFuture ? 'rgba(56, 189, 248, 0.16)' : 'rgba(52, 211, 153, 0.16)';

  // Outer blueprint frame border
  ctx.strokeStyle = isFuture ? 'rgba(56, 189, 248, 0.42)' : 'rgba(52, 211, 153, 0.42)';
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.strokeRect(pad * 0.65, pad * 0.65, W - pad * 1.3, H - pad * 1.3);

  // Top-Left Header Block
  ctx.fillStyle = accentCss;
  ctx.font = `700 ${Math.round(16 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText('C.E.P.H.E.U.S. // THEORETICAL GENESIS FORECAST PLATE', pad + 10 * scale, pad + 26 * scale);

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(40 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(opts.systemName.toUpperCase(), pad + 10 * scale, pad + 72 * scale);

  const hostLine = [
    `HOST ${opts.forecast.hostLabel.toUpperCase()}`,
    `${opts.forecast.hostMassSolar.toFixed(2)} M☉`,
    opts.forecast.systemAgeMY != null ? `BASE AGE ${opts.forecast.systemAgeMY >= 1000 ? `${(opts.forecast.systemAgeMY / 1000).toFixed(2)} GY` : `${opts.forecast.systemAgeMY.toFixed(1)} MY`}` : 'AGE MISSING',
    `${opts.forecast.eraLabel.toUpperCase()}`
  ].join('  ·  ');
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 ${Math.round(15 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(hostLine, pad + 10 * scale, pad + 100 * scale);

  // Top-Right Theoretical Epoch & Confidence Stamp Box
  const stampW = 390 * scale;
  const stampH = 104 * scale;
  const stampX = W - pad - stampW - 8 * scale;
  const stampY = pad + 8 * scale;
  drawRoundedRect(ctx, stampX, stampY, stampW, stampH, 8 * scale);
  ctx.fillStyle = 'rgba(4, 12, 22, 0.88)';
  ctx.fill();
  ctx.strokeStyle = accentCss;
  ctx.lineWidth = Math.max(1.5, 1.8 * scale);
  ctx.stroke();

  const utcStr = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(13 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(utcStr, stampX + stampW - 14 * scale, stampY + 24 * scale);

  // Epoch badge pill
  const epochLabel = isFuture
    ? `FUTURE EPOCH ${formatEpochShort(opts.projection.epochDeltaMY)} · SYNTHETIC`
    : 'PRESENT GENESIS DIAGNOSTIC';
  drawRoundedRect(ctx, stampX + 14 * scale, stampY + 34 * scale, stampW - 28 * scale, 28 * scale, 4 * scale);
  ctx.fillStyle = accentSoft;
  ctx.fill();
  ctx.strokeStyle = accentCss;
  ctx.lineWidth = 1.2 * scale;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(14 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(epochLabel, stampX + stampW * 0.5, stampY + 53 * scale);

  // Confidence bar inside top-right stamp
  const barX = stampX + 14 * scale;
  const barY = stampY + 76 * scale;
  const barW = stampW - 120 * scale;
  const barH = 10 * scale;
  const confCol =
    opts.forecast.confidencePct >= 85
      ? '#34d399'
      : opts.forecast.confidencePct >= 60
        ? '#fbbf24'
        : '#fb7185';
  drawRoundedRect(ctx, barX, barY, barW, barH, 5 * scale);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill();
  drawRoundedRect(ctx, barX, barY, Math.max(8 * scale, barW * (opts.forecast.confidencePct / 100)), barH, 5 * scale);
  ctx.fillStyle = confCol;
  ctx.fill();

  ctx.textAlign = 'right';
  ctx.fillStyle = confCol;
  ctx.font = `800 ${Math.round(14 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(`${opts.forecast.confidencePct}% CONF`, stampX + stampW - 14 * scale, barY + 10 * scale);
  ctx.textAlign = 'left';

  // Bottom Telemetry Deck
  const deckY = H - 172 * scale;
  const deckH = 128 * scale;
  drawRoundedRect(ctx, pad + 6 * scale, deckY, W - pad * 2 - 12 * scale, deckH, 8 * scale);
  ctx.fillStyle = 'rgba(5, 11, 20, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1.2 * scale;
  ctx.stroke();

  // Left side of deck: Badges + Summary + Explicit Theoretical Disclaimer
  const leftX = pad + 24 * scale;
  let badgeX = leftX;
  const badgeY = deckY + 16 * scale;

  const pills: Array<{ text: string; fg: string; bg: string; border: string }> = [
    {
      text: '✦ THEORETICAL FORECAST',
      fg: '#e0f2fe',
      bg: 'rgba(14, 165, 233, 0.22)',
      border: 'rgba(56, 189, 248, 0.65)'
    },
    {
      text:
        opts.forecast.completeness === 'COMPLETE'
          ? `LOCAL SCAN ${opts.forecast.scannedBodies}/${opts.forecast.totalBodies || opts.forecast.scannedBodies}`
          : `PARTIAL ${opts.forecast.scannedBodies}/${opts.forecast.totalBodies} · GAPS LOCKED`,
      fg: opts.forecast.gapAnalysisLocked ? '#fecdd3' : '#a7f3d0',
      bg: opts.forecast.gapAnalysisLocked ? 'rgba(244,63,94,0.2)' : 'rgba(16,185,129,0.2)',
      border: opts.forecast.gapAnalysisLocked ? 'rgba(251,113,133,0.55)' : 'rgba(52,211,153,0.55)'
    }
  ];

  if (isFuture) {
    if (opts.projection.syntheticCount > 0) {
      pills.push({
        text: `+${opts.projection.syntheticCount} SYNTHETIC BODIES`,
        fg: '#6ee7b7',
        bg: 'rgba(16,185,129,0.18)',
        border: 'rgba(52,211,153,0.5)'
      });
    }
    if (opts.projection.evolvedStarCount > 0) {
      pills.push({
        text: `${opts.projection.evolvedStarCount}★ STELLAR EVOLUTION`,
        fg: '#fde68a',
        bg: 'rgba(245,158,11,0.18)',
        border: 'rgba(251,191,36,0.5)'
      });
    }
    if (opts.projection.engulfedCount > 0) {
      pills.push({
        text: `-${opts.projection.engulfedCount} ENGULFED / LOST`,
        fg: '#fda4af',
        bg: 'rgba(244,63,94,0.18)',
        border: 'rgba(251,113,133,0.5)'
      });
    }
  } else if (opts.forecast.candidates.length > 0) {
    pills.push({
      text: `${opts.forecast.candidates.length} FORMATION CANDIDATE${opts.forecast.candidates.length === 1 ? '' : 'S'}`,
      fg: '#6ee7b7',
      bg: 'rgba(16,185,129,0.18)',
      border: 'rgba(52,211,153,0.5)'
    });
  }

  ctx.font = `800 ${Math.round(12.5 * scale)}px "JetBrains Mono", Consolas, monospace`;
  for (const p of pills) {
    const tw = ctx.measureText(p.text).width;
    const pw = tw + 18 * scale;
    drawRoundedRect(ctx, badgeX, badgeY, pw, 24 * scale, 4 * scale);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1.1 * scale;
    ctx.stroke();
    ctx.fillStyle = p.fg;
    ctx.fillText(p.text, badgeX + 9 * scale, badgeY + 16.5 * scale);
    badgeX += pw + 10 * scale;
  }

  // Primary summary line (either top Future Epoch events or Present Formation summary)
  const summaryText = isFuture
    ? opts.projection.events.length > 0
      ? opts.projection.events
          .slice(0, 3)
          .map((e) => e.title)
          .join('  ·  ')
      : `Projected forward by ${formatEpochShort(opts.projection.epochDeltaMY)} — slow secular aging & cooling.`
    : opts.forecast.candidates.length > 0
      ? opts.forecast.candidates
          .slice(0, 3)
          .map((c) => `${c.label} (${c.kind === 'roche_edge_moon' ? `${c.orbitInHostRadii} Rp` : formatAuShort(c.predictedOrbitAu)})`)
          .join('  ·  ')
      : opts.forecast.eraSummary;

  ctx.fillStyle = '#f1f5f9';
  ctx.font = `600 ${Math.round(15 * scale)}px "JetBrains Mono", Consolas, monospace`;
  const maxSummaryW = W - pad * 2 - 520 * scale;
  let clippedSummary = summaryText;
  while (clippedSummary.length > 12 && ctx.measureText(clippedSummary).width > maxSummaryW) {
    clippedSummary = clippedSummary.slice(0, -4) + '…';
  }
  ctx.fillText(clippedSummary, leftX, deckY + 68 * scale);

  // Explicit Scientific Provenance & Attribution Disclaimer
  const vesselTag = [
    opts.shipName ? `VESSEL: ${opts.shipName.toUpperCase()}` : null,
    opts.commanderName ? `CMDR ${opts.commanderName.toUpperCase()}` : 'CMDR 404NYANFOUND'
  ]
    .filter(Boolean)
    .join('  //  ');
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${Math.round(12.5 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(vesselTag, leftX, deckY + 94 * scale);

  ctx.fillStyle = '#38bdf8';
  ctx.font = `700 ${Math.round(12 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.fillText(
    'THEORETICAL ASTROPHYSICS PROJECTION — NOT OBSERVED IN ELITE DANGEROUS  ·  IDA & LIN · HOLMAN–WIEGERT · CRIDA–CHARNOZ',
    leftX,
    deckY + 114 * scale
  );

  // Right side of deck: 4 compact physics readouts
  const metricsX = W - pad - 460 * scale;
  const metrics = [
    {
      label: 'H₂O SNOW LINE',
      val: opts.forecast.thermo.isNonLuminousHost ? 'N/A (BH)' : formatAuShort(opts.forecast.thermo.waterSnowLineAu)
    },
    {
      label: 'CO ICE LINE',
      val: opts.forecast.thermo.isNonLuminousHost ? 'N/A (BH)' : formatAuShort(opts.forecast.thermo.coIceLineAu)
    },
    {
      label: 'EPOCH OFFSET',
      val: formatEpochShort(opts.projection.epochDeltaMY)
    },
    {
      label: 'MS REMAINING',
      val:
        opts.forecast.remainingMsMY == null
          ? 'N/A'
          : opts.forecast.remainingMsMY >= 1000
            ? `${(opts.forecast.remainingMsMY / 1000).toFixed(2)} GY`
            : `${Math.round(opts.forecast.remainingMsMY)} MY`
    }
  ];

  metrics.forEach((m, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const mx = metricsX + col * 225 * scale;
    const my = deckY + 26 * scale + row * 52 * scale;
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${Math.round(11.5 * scale)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(m.label, mx, my);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(19 * scale)}px "JetBrains Mono", Consolas, monospace`;
    ctx.fillText(m.val, mx, my + 24 * scale);
  });

  // Footer signature
  ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
  ctx.font = `700 ${Math.round(12 * scale)}px "JetBrains Mono", Consolas, monospace`;
  ctx.textAlign = 'right';
  ctx.fillText('C.E.P.H.E.U.S.  ·  BY 404NYANFOUND', W - pad - 4 * scale, H - 14 * scale);
  ctx.textAlign = 'left';

  return canvas;
}
