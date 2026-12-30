import { formatCredits, getPlanetColor, getStarColor, type BodyRecord } from '../types';
import { getMineralVisualSpec } from './mineralColors';
import { getProceduralBodyTextures } from './proceduralTextures';
import { loadGraphicsPrefs, plateResToDimensions } from './graphicsPrefs';
import {
  computeBodyThermodynamics,
  computeEscapeVelocityKms,
  computeHydrostaticOblateness,
  computeKerrBlackHoleParams,
  computeObliquityDeg,
  formatPressureSi,
  parseComposition,
  parseGasMap,
  resolveGiantPhysicsProfile
} from './astrophysicsPresets';
import {
  AU_METERS,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  SOLAR_RADIUS_M,
  SPEED_OF_LIGHT_KMS,
  canvasToPlatePayloadsAsync,
  canvasToPngDataUrlAsync,
  canvasToThumbnailWebpDataUrlAsync,
  drawCepheusMissionPatch,
  drawRoundedRect,
  drawTraitPills,
  estimateStarLuminositySolar,
  findHostStarAndInsolation,
  formatDurationShort,
  getGasVisualMeta,
  imageUrlToThumbnailWebpAsync,
  truncateText,
  wrapText
} from './platePrimitives';
import {
  GIANT_STAR_LINEUP_MIN_RSOL,
  classifyNotableBody,
  type LineupPlateMetadata,
  type MultiWorldBundleData,
  type MultiWorldCalloutAnchor,
  type MultiWorldInsetCapture,
  type NasaPlateMetadata,
  type NotableBodyAnalysis,
  type PersonalRecordBadge,
  type PhenomenonBlueprintAnchor,
  type PhenomenonInsetCapture,
  type RingBlueprintAnchors
} from './plateAnalysis';
import type { AstrophysicalInteraction } from './astrophysicsInteractions';

export {
  canvasToPlatePayloadsAsync,
  canvasToPngDataUrlAsync,
  canvasToThumbnailWebpDataUrlAsync,
  imageUrlToThumbnailWebpAsync
} from './platePrimitives';
export {
  GIANT_STAR_LINEUP_MIN_RSOL,
  classifyNotableBody,
  detectCloseStellarClusters,
  detectExoticRemnantSystem,
  isGiantStarForLineup,
  type CloseStellarCluster,
  type ExoticRemnantSystemInfo,
  type LineupPlateMetadata,
  type MultiWorldBundleData,
  type MultiWorldCalloutAnchor,
  type MultiWorldInsetCapture,
  type NasaPlateMetadata,
  type NotableBodyAnalysis,
  type PersonalRecordBadge,
  type PhenomenonBlueprintAnchor,
  type PhenomenonInsetCapture,
  type RingBlueprintAnchors
} from './plateAnalysis';

/**
 * Option B Multi-Phenomenon Engineering Callout + Magnified Zoom Inset Overlay:
 * Renders 1–2 live zoomed-in 3D inset windows (connected by dashed JWST-style zoom brackets & frustum lines
 * to the tiny sub-body in the main wide window) alongside crisp leader-line callout cards for every
 * remaining co-located phenomenon.
 */
function drawMultiPhenomenonCalloutOverlay(
  ctx: CanvasRenderingContext2D,
  allPhens: AstrophysicalInteraction[],
  anchors: PhenomenonBlueprintAnchor[] | null | undefined,
  insets: PhenomenonInsetCapture[] | null | undefined,
  opts: {
    stageLeft: number;
    stageRight: number;
    stageTop: number;
    stageBot: number;
    dx: number;
    dy: number;
    drawW: number;
    drawH: number;
    cardW: number;
    mono: string;
  }
) {
  if (allPhens.length < 2) return;
  const { stageLeft, stageRight, stageTop, stageBot, dx, dy, drawW, drawH, cardW, mono } = opts;
  const stageCenterX = (stageLeft + stageRight) * 0.5;
  const anchorById = new Map((anchors ?? []).map(a => [a.id, a]));
  const phenIndexById = new Map(allPhens.map((p, i) => [p.id, i]));
  const phenById = new Map(allPhens.map(p => [p.id, p]));

  const clampTarget = (x: number, y: number) => ({
    x: Math.max(stageLeft + cardW + 28, Math.min(stageRight - cardW - 28, x)),
    y: Math.max(stageTop + 18, Math.min(stageBot - 18, y))
  });

  // Track phenomena that are already showcased inside a Magnified Zoom Inset Window
  const activeInsets = (insets ?? []).slice(0, 2);
  const coveredByInsetIds = new Set<string>();
  for (const ins of activeInsets) {
    for (const pid of ins.phenomenonIds) coveredByInsetIds.add(pid);
  }

  type SideWidget =
    | {
        kind: 'inset';
        inset: PhenomenonInsetCapture;
        phens: AstrophysicalInteraction[];
        tx: number;
        ty: number;
      }
    | {
        kind: 'card';
        ph: AstrophysicalInteraction;
        idx: number;
        tx: number;
        ty: number;
      };

  const widgets: SideWidget[] = [];

  for (const ins of activeInsets) {
    const pt = clampTarget(dx + ins.sourceUv.u * drawW, dy + ins.sourceUv.v * drawH);
    const insPhens = ins.phenomenonIds
      .map(id => phenById.get(id))
      .filter((x): x is AstrophysicalInteraction => Boolean(x));
    if (insPhens.length > 0) {
      widgets.push({ kind: 'inset', inset: ins, phens: insPhens, tx: pt.x, ty: pt.y });
    }
  }

  allPhens.slice(0, 6).forEach((ph, idx) => {
    if (coveredByInsetIds.has(ph.id)) return;
    const a = anchorById.get(ph.id);
    const rawX = a ? dx + a.u * drawW : stageCenterX + (idx % 2 === 0 ? -42 : 42);
    const rawY = a ? dy + a.v * drawH : stageTop + (stageBot - stageTop) * ((idx + 1) / (allPhens.length + 1));
    const pt = clampTarget(rawX, rawY);
    widgets.push({ kind: 'card', ph, idx, tx: pt.x, ty: pt.y });
  });

  // Gently separate overlapping target reticles (34px minimum gap so labels never touch!)
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < widgets.length; i++) {
      for (let j = i + 1; j < widgets.length; j++) {
        const ddx = widgets[j].tx - widgets[i].tx;
        const ddy = widgets[j].ty - widgets[i].ty;
        const dist = Math.hypot(ddx, ddy);
        if (dist < 34) {
          const ang = dist > 0.5 ? Math.atan2(ddy, ddx) : (i * 1.45 + j * 0.9);
          const push = (34 - dist) * 0.55;
          widgets[i].tx -= Math.cos(ang) * push;
          widgets[i].ty -= Math.sin(ang) * push;
          widgets[j].tx += Math.cos(ang) * push;
          widgets[j].ty += Math.sin(ang) * push;
          const ci = clampTarget(widgets[i].tx, widgets[i].ty);
          const cj = clampTarget(widgets[j].tx, widgets[j].ty);
          widgets[i].tx = ci.x; widgets[i].ty = ci.y;
          widgets[j].tx = cj.x; widgets[j].ty = cj.y;
        }
      }
    }
  }

  // Balance Left vs Right columns cleanly without EVER crossing horizontally!
  // Sort by tx ascending so leftmost targets ALWAYS go Left and rightmost targets ALWAYS go Right.
  const leftWidgets: SideWidget[] = [];
  const rightWidgets: SideWidget[] = [];
  const insetWidgets = widgets.filter(w => w.kind === 'inset');
  const cardWidgets = widgets.filter(w => w.kind === 'card');

  if (widgets.length === 2) {
    // 2 widgets -> strictly leftmost on Left, rightmost on Right (0% chance of horizontal line crossing!)
    const byX = [...widgets].sort((a, b) => a.tx - b.tx);
    leftWidgets.push(byX[0]);
    rightWidgets.push(byX[1]);
  } else {
    if (insetWidgets.length === 2) {
      const sortedIns = [...insetWidgets].sort((a, b) => (a.tx - b.tx) * 0.6 + (a.ty - b.ty) * 0.4);
      leftWidgets.push(sortedIns[0]);
      rightWidgets.push(sortedIns[1]);
    } else if (insetWidgets.length === 1) {
      const w0 = insetWidgets[0];
      if (w0.tx <= stageCenterX) leftWidgets.push(w0);
      else rightWidgets.push(w0);
    }

    const maxPerSide = Math.max(1, Math.ceil(widgets.length / 2));
    const sortedCards = [...cardWidgets].sort((a, b) => Math.abs(b.tx - stageCenterX) - Math.abs(a.tx - stageCenterX));
    for (const cw of sortedCards) {
      const preferLeft = cw.tx <= stageCenterX;
      const leftWeight = leftWidgets.reduce((s, x) => s + (x.kind === 'inset' ? 2 : 1), 0);
      const rightWeight = rightWidgets.reduce((s, x) => s + (x.kind === 'inset' ? 2 : 1), 0);
      if (preferLeft && leftWidgets.length < maxPerSide && leftWeight <= rightWeight + 1) {
        leftWidgets.push(cw);
      } else if (!preferLeft && rightWidgets.length < maxPerSide && rightWeight <= leftWeight + 1) {
        rightWidgets.push(cw);
      } else if (leftWeight <= rightWeight) {
        leftWidgets.push(cw);
      } else {
        rightWidgets.push(cw);
      }
    }
    if (widgets.length >= 2 && leftWidgets.length === 0 && rightWidgets.length >= 2) {
      rightWidgets.sort((a, b) => a.tx - b.tx);
      leftWidgets.push(rightWidgets.shift()!);
    } else if (widgets.length >= 2 && rightWidgets.length === 0 && leftWidgets.length >= 2) {
      leftWidgets.sort((a, b) => a.tx - b.tx);
      rightWidgets.push(leftWidgets.pop()!);
    }
  }

  // Sort each side top-to-bottom by target ty so leader lines & zoom frustums NEVER cross!
  leftWidgets.sort((a, b) => a.ty - b.ty);
  rightWidgets.sort((a, b) => a.ty - b.ty);

  const drawSide = (sideList: SideWidget[], isRight: boolean) => {
    if (sideList.length === 0) return;
    const availH = stageBot - stageTop;
    const hasOnlyOneInset = sideList.length === 1 && sideList[0].kind === 'inset';

    const heights = sideList.map(w => {
      if (w.kind === 'inset') {
        const footerRows = Math.min(2, w.phens.length);
        const imgH = hasOnlyOneInset ? Math.min(156, Math.round(cardW * 0.58)) : Math.min(120, Math.round(cardW * 0.46));
        return 20 + imgH + 10 + footerRows * 24;
      }
      return sideList.length >= 3 ? 52 : 56;
    });

    const sumH = heights.reduce((a, b) => a + b, 0);
    const gapY = sideList.length > 1 ? Math.min(24, Math.max(10, (availH - sumH) / (sideList.length + 1))) : 0;
    const totalH = sumH + gapY * Math.max(0, sideList.length - 1);
    let curY = stageTop + Math.max(0, (availH - totalH) * 0.5);

    sideList.forEach((w, slotIdx) => {
      const boxH = heights[slotIdx];
      const boxX = isRight ? stageRight - cardW : stageLeft;
      const boxY = curY;
      curY += boxH + gapY;

      if (w.kind === 'inset') {
        const ins = w.inset;
        const color = ins.accentHex || '#38bdf8';
        const innerX = isRight ? boxX : boxX + cardW;
        const footerRows = Math.min(2, w.phens.length);
        const imgH = boxH - 20 - (10 + footerRows * 24);
        const vpY = boxY + 21;
        const vpMidY = vpY + imgH * 0.5;
        const zHalf = 14;

        ctx.save();
        // 1) Optical dashed magnification frustum rays snapping cleanly to the inset image viewport corners!
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = `${color}58`;
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(w.tx + (isRight ? zHalf : -zHalf), w.ty - zHalf);
        ctx.lineTo(innerX, vpY + 1);
        ctx.moveTo(w.tx + (isRight ? zHalf : -zHalf), w.ty + zHalf);
        ctx.lineTo(innerX, vpY + imgH - 1);
        ctx.stroke();
        ctx.restore();

        // 2) Crisp center zoom rail connecting zoom box to inset image viewport edge
        const elbowX = isRight ? innerX - 18 : innerX + 18;
        ctx.strokeStyle = 'rgba(2, 5, 11, 0.78)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(innerX, vpMidY);
        ctx.lineTo(elbowX, vpMidY);
        ctx.lineTo(w.tx + (isRight ? zHalf : -zHalf), w.ty);
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(innerX, vpMidY);
        ctx.lineTo(elbowX, vpMidY);
        ctx.lineTo(w.tx + (isRight ? zHalf : -zHalf), w.ty);
        ctx.stroke();

        // 3) Hubble/JWST Dashed Zoom Target Reticle Box around the magnified body in main frame (hollow center!)
        ctx.save();
        ctx.strokeStyle = 'rgba(2, 5, 11, 0.78)';
        ctx.lineWidth = 3.0;
        ctx.strokeRect(w.tx - zHalf, w.ty - zHalf, zHalf * 2, zHalf * 2);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = `${color}aa`;
        ctx.lineWidth = 1.0;
        ctx.strokeRect(w.tx - zHalf, w.ty - zHalf, zHalf * 2, zHalf * 2);
        ctx.restore();

        // Bright L-corner brackets on zoom box
        const tk = 5.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.65;
        for (const [cx, cy, sx, sy] of [
          [w.tx - zHalf, w.ty - zHalf, 1, 1],
          [w.tx + zHalf, w.ty - zHalf, -1, 1],
          [w.tx - zHalf, w.ty + zHalf, 1, -1],
          [w.tx + zHalf, w.ty + zHalf, -1, -1]
        ] as const) {
          ctx.beginPath();
          ctx.moveTo(cx + sx * tk, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + sy * tk);
          ctx.stroke();
        }

        // 4) Magnified Inset Frame Container
        drawRoundedRect(ctx, boxX, boxY, cardW, boxH, 4);
        ctx.fillStyle = 'rgba(4, 7, 14, 0.92)';
        ctx.fill();
        ctx.strokeStyle = `${color}99`;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Header bar inside inset frame
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.fillRect(boxX + 1, boxY + 1, cardW - 2, 19);
        ctx.fillStyle = color;
        ctx.fillRect(boxX + 1, boxY + 1, 3, 19);
        ctx.textAlign = 'left';
        ctx.font = `800 8.5px ${mono}`;
        ctx.fillStyle = color;
        ctx.fillText(truncateText(ctx, ins.headerLabel, cardW - 74), boxX + 9, boxY + 13.5);
        ctx.textAlign = 'right';
        ctx.font = `700 8px ${mono}`;
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(ins.zoomBadge || 'MAGNIFIED', boxX + cardW - 7, boxY + 13.5);

        // Zoomed 3D Viewport Image (cropped cleanly to fit inset width × imgH)
        const vpX = boxX + 3;
        const vpW = cardW - 6;
        ctx.save();
        ctx.beginPath();
        ctx.rect(vpX, vpY, vpW, imgH);
        ctx.clip();
        ctx.fillStyle = '#02040a';
        ctx.fillRect(vpX, vpY, vpW, imgH);
        const iSrcW = ins.canvas.width || 640;
        const iSrcH = ins.canvas.height || 400;
        const iScale = Math.max(vpW / iSrcW, imgH / iSrcH);
        const iDrawW = iSrcW * iScale;
        const iDrawH = iSrcH * iScale;
        ctx.drawImage(
          ins.canvas,
          vpX + (vpW - iDrawW) * 0.5,
          vpY + (imgH - iDrawH) * 0.5,
          iDrawW,
          iDrawH
        );
        // Subtle optical border inside inset viewport
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1;
        ctx.strokeRect(vpX + 0.5, vpY + 0.5, vpW - 1, imgH - 1);
        ctx.restore();

        // Phenomenon Manifest Footer inside the Inset Frame (1–2 rows)
        const footTop = vpY + imgH + 5;
        w.phens.slice(0, 2).forEach((ph, rIdx) => {
          const ry = footTop + rIdx * 24;
          const pIdx = (phenIndexById.get(ph.id) ?? rIdx) + 1;
          const numS = String(pIdx).padStart(2, '0');
          const pCol = ph.accentHex || color;
          ctx.textAlign = 'left';
          ctx.font = `800 8.8px ${mono}`;
          ctx.fillStyle = pCol;
          ctx.fillText(truncateText(ctx, `${numS} // ${ph.badge}`, cardW - 16), boxX + 8, ry + 9);
          ctx.font = `600 8.5px ${mono}`;
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(
            truncateText(ctx, `${ph.extraMetricLabel}: ${ph.extraMetricValue}`, cardW - 16),
            boxX + 8,
            ry + 20
          );
        });

        ctx.restore();
        return;
      }

      // Standard Callout Card + Hollow Optical Target Ring (100% transparent interior so tiny features stay unobstructed!)
      const ph = w.ph;
      const color = ph.accentHex || '#38bdf8';
      const cardMidY = boxY + boxH * 0.5;
      const cardInnerX = isRight ? boxX : boxX + cardW;
      const elbowX = isRight ? cardInnerX - 24 : cardInnerX + 24;
      const numStr = String(w.idx + 1).padStart(2, '0');
      const ringR = 15.5;

      // Terminate leader line cleanly AT the hollow ring's rim (never stabbing across the feature!)
      const rdx = w.tx - elbowX;
      const rdy = w.ty - cardMidY;
      const rLen = Math.max(1, Math.hypot(rdx, rdy));
      const rimX = w.tx - (rdx / rLen) * (ringR + 1);
      const rimY = w.ty - (rdy / rLen) * (ringR + 1);

      ctx.save();
      ctx.strokeStyle = 'rgba(2, 5, 11, 0.80)';
      ctx.lineWidth = 3.4;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cardInnerX, cardMidY);
      ctx.lineTo(elbowX, cardMidY);
      ctx.lineTo(rimX, rimY);
      ctx.stroke();

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.moveTo(cardInnerX, cardMidY);
      ctx.lineTo(elbowX, cardMidY);
      ctx.lineTo(rimX, rimY);
      ctx.stroke();

      // Hollow optical target ring (dark contrast halo + dashed colored circle + 4 outer micro-ticks, NO center fill!)
      ctx.strokeStyle = 'rgba(2, 5, 11, 0.78)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(w.tx, w.ty, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.arc(w.tx, w.ty, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 4 crisp outer crosshair ticks at N/S/E/W
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      for (const [tx0, ty0, tx1, ty1] of [
        [w.tx, w.ty - ringR - 3.5, w.tx, w.ty - ringR + 1.5],
        [w.tx, w.ty + ringR - 1.5, w.tx, w.ty + ringR + 3.5],
        [w.tx - ringR - 3.5, w.ty, w.tx - ringR + 1.5, w.ty],
        [w.tx + ringR - 1.5, w.ty, w.tx + ringR + 3.5, w.ty]
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(tx0, ty0);
        ctx.lineTo(tx1, ty1);
        ctx.stroke();
      }

      // Clean index label outside the ring opposite the leader rail
      ctx.font = `800 8.5px ${mono}`;
      ctx.textAlign = isRight ? 'right' : 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(numStr, w.tx + (isRight ? -ringR - 6 : ringR + 6), w.ty + 3);

      drawRoundedRect(ctx, boxX, boxY, cardW, boxH, 4);
      ctx.fillStyle = 'rgba(4, 8, 16, 0.86)';
      ctx.fill();
      ctx.strokeStyle = `${color}77`;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.fillRect(isRight ? boxX : boxX + cardW - 3, boxY + 3, 3, boxH - 6);

      const textX = isRight ? boxX + 10 : boxX + 9;
      const textMaxW = cardW - 18;
      ctx.textAlign = 'left';

      ctx.font = `800 9.5px ${mono}`;
      ctx.fillStyle = color;
      ctx.fillText(truncateText(ctx, `${numStr} // ${ph.badge}`, textMaxW), textX, boxY + 15);

      ctx.font = `700 9.5px ${mono}`;
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(
        truncateText(ctx, `${ph.extraMetricLabel}: ${ph.extraMetricValue}`, textMaxW),
        textX,
        boxY + 31
      );

      const cleanTitle = ph.title.toUpperCase();
      const regimeTag = ph.isTheoretical ? 'THEORETICAL' : 'SYNTHETIC';
      ctx.font = `600 8.2px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(truncateText(ctx, `${cleanTitle} · ${regimeTag}`, textMaxW), textX, boxY + 45);

      ctx.restore();
    });
  };

  drawSide(leftWidgets, false);
  drawSide(rightWidgets, true);
}

export function compositeNasaTelemetryPlateCanvas(
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata
): HTMLCanvasElement {
  const W = 1280;
  const H = 720;
  const plateDims = plateResToDimensions(loadGraphicsPrefs().plateResolution);
  const c = document.createElement('canvas');
  c.width = plateDims.width;
  c.height = plateDims.height;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(plateDims.scale, plateDims.scale);

  const isSystemPlate = meta.analysis.frameMode === 'system_wide';
  const isRingSurvey = meta.analysis.frameMode === 'ring_survey';
  const isMultiWorldOptB =
    meta.body.category === 'Planet' &&
    !isSystemPlate &&
    !isRingSurvey &&
    (meta.multiWorldBundle?.primaryBodies.length ?? 0) >= 2;
  const usePlanetWingMode = meta.body.category === 'Planet' && !isSystemPlate;

  if (isRingSurvey && meta.body.category === 'Planet') {
    renderRingHotspotBlueprintPlate(ctx, webglCanvas, meta, W, H);
  } else if (isMultiWorldOptB) {
    renderMultiWorldBlueprintPlate(ctx, webglCanvas, meta, W, H);
  } else if (usePlanetWingMode) {
    renderPlanetBlueprintPlate(ctx, webglCanvas, meta, W, H);
  } else {
    renderStellarPressPlate(ctx, webglCanvas, meta, W, H);
  }

  return c;
}

/**
 * Composites a tri-mode 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate PNG (synchronous).
 */
export function renderNasaTelemetryPlate(
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata
): string {
  return compositeNasaTelemetryPlateCanvas(webglCanvas, meta).toDataURL('image/png');
}

/**
 * Composites a tri-mode 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate PNG off the main thread.
 */
export function renderNasaTelemetryPlateAsync(
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata
): Promise<string> {
  return canvasToPngDataUrlAsync(compositeNasaTelemetryPlateCanvas(webglCanvas, meta));
}


export function renderGiantStarScaleLineupPlate(meta: {
  systemAddress: number;
  systemName: string;
  systemDisplayName: string;
  distanceFromSol: number | null;
  bodies: BodyRecord[];
  commanderName: string;
  shipName: string;
  timestampIso?: string;
}): {
  pngDataUrlPromise: Promise<string>;
  thumbnailWebpDataUrlPromise: Promise<string>;
  largestStar: BodyRecord;
  largestRSol: number;
  headline: string;
  whyInteresting: string;
  tags: string[];
} | null {
  const stars = meta.bodies
    .filter(b => b.category === 'Star')
    .sort((a, b) => a.bodyId - b.bodyId);
  if (stars.length === 0) return null;

  const resolveStarRadiusM = (s: BodyRecord): number => {
    if (s.radius && s.radius > 0) return s.radius;
    const sub = (s.subType ?? '').toUpperCase();
    if (sub === 'N') return 12_000;
    if (sub === 'H' || sub === 'SUPERMASSIVEBLACKHOLE') return 15_000;
    if (sub.startsWith('D')) return 10_000_000;
    return SOLAR_RADIUS_M;
  };

  let largestStar = stars[0];
  let largestRadiusM = resolveStarRadiusM(stars[0]);
  for (const s of stars) {
    const r = resolveStarRadiusM(s);
    if (r > largestRadiusM) {
      largestRadiusM = r;
      largestStar = s;
    }
  }
  const largestRSol = largestRadiusM / SOLAR_RADIUS_M;
  const volRatio = Math.pow(largestRSol, 3);

  interface StarLineupItem {
    isRef: boolean;
    body: BodyRecord | null;
    label: string;
    subLabel: string;
    metaLine: string;
    radiusM: number;
    rSol: number;
    color: string;
  }

  const items: StarLineupItem[] = [
    {
      isRef: true,
      body: null,
      label: 'SOL (REF)',
      subLabel: '1.00 R☉',
      metaLine: 'G2 V · 1.00 M☉',
      radiusM: SOLAR_RADIUS_M,
      rSol: 1.0,
      color: '#fbbf24'
    },
    ...stars.map(s => {
      const rM = resolveStarRadiusM(s);
      const rSol = rM / SOLAR_RADIUS_M;
      const spec = `${s.subType || 'STAR'}${s.starSubclass !== null && s.starSubclass !== undefined ? s.starSubclass : ''}${s.luminosity ? ` ${s.luminosity}` : ''}`.trim();
      const massTxt = s.mass !== null && s.mass !== undefined ? `${s.mass.toFixed(2)} M☉` : '';
      const radTxt = rSol >= 0.05 ? `${rSol >= 10 ? rSol.toFixed(1) : rSol.toFixed(2)} R☉` : `${Math.round(rM / 1000).toLocaleString()} km`;
      return {
        isRef: false,
        body: s,
        label: s.displaySuffix || s.displayName || 'STAR',
        subLabel: radTxt,
        metaLine: [spec, massTxt].filter(Boolean).join(' · '),
        radiusM: rM,
        rSol,
        color: getStarColor(s.subType)
      };
    })
  ];

  // Offscreen 1860×765 (1.5× supersampled) stage matching renderLineupNasaPlate's 1920×1080 optical window 1:1
  const W = 1240;
  const H = 510;
  const STAGE_SCALE = 1.5;
  const stage = document.createElement('canvas');
  stage.width = Math.round(W * STAGE_SCALE);
  stage.height = Math.round(H * STAGE_SCALE);
  const ctx = stage.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(STAGE_SCALE, STAGE_SCALE);
  const mono = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

  // Deep-space astrometric background + subtle vertical grid
  ctx.fillStyle = '#03050b';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.055)';
  ctx.lineWidth = 1;
  for (let gx = 40; gx < W; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, H);
    ctx.stroke();
  }
  for (let gy = 40; gy < H; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(W, gy + 0.5);
    ctx.stroke();
  }

  // Compute exact 1:1 physical horizontal layout with clean spacing & guaranteed legible margins for tiny stars/Sol
  const maxR = Math.max(...items.map(it => it.radiusM), SOLAR_RADIUS_M);
  const byHeightMpp = (maxR * 2.65) / (H - 96);
  // First pass: lay out with minimum visual spacing of 72px converted to meters so tiny companion stars & Sol labels never collide
  const layoutSpacingPass = (mppEst: number) => {
    const minSlotGapM = Math.max(maxR * 0.22, 86 * mppEst);
    const positioned: (StarLineupItem & { xM: number })[] = [];
    let curX = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (i === 0) {
        curX = Math.max(it.radiusM, 55 * mppEst);
      } else {
        const prev = positioned[i - 1];
        const gap = Math.max(minSlotGapM, (prev.radiusM + it.radiusM) * 0.22);
        curX = prev.xM + prev.radiusM + gap + it.radiusM;
      }
      positioned.push({ ...it, xM: curX });
    }
    const last = positioned[positioned.length - 1];
    const totalM = last.xM + Math.max(last.radiusM, 55 * mppEst);
    return { positioned, totalM };
  };

  let pass = layoutSpacingPass(byHeightMpp);
  let mpp = Math.max(byHeightMpp, (pass.totalM * 1.08) / (W - 72));
  pass = layoutSpacingPass(mpp);
  mpp = Math.max(byHeightMpp, (pass.totalM * 1.08) / (W - 72));

  const baselineY = Math.round(H * 0.50);
  const centerXM = pass.totalM * 0.5;

  // Faint equatorial reference rail
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.moveTo(28, baselineY + 0.5);
  ctx.lineTo(W - 28, baselineY + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const it of pass.positioned) {
    const sx = W * 0.5 + (it.xM - centerXM) / mpp;
    const rPx = it.radiusM / mpp;

    if (it.isRef) {
      // SOL (1.00 R☉) universal benchmark
      if (rPx < 4.5) {
        // Tiny true-scale dot next to a monstrous giant/supergiant -> draw true 1:1 pixel dot + golden calibration reticle!
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(sx, baselineY, Math.max(1.4, rPx), 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(sx, baselineY, 16, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Crisp leader arrow above Sol reticle
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(sx, baselineY - 17);
        ctx.lineTo(sx, baselineY - 48);
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.font = `800 10px ${mono}`;
        ctx.fillStyle = '#fde047';
        ctx.fillText('SOL (1.00 R☉)', sx, baselineY - 64);
        ctx.font = `600 9px ${mono}`;
        ctx.fillStyle = '#fbbf24';
        ctx.fillText('TRUE 1:1 SCALE SPECK', sx, baselineY - 52);
      } else {
        const halo = ctx.createRadialGradient(sx, baselineY, rPx * 0.75, sx, baselineY, rPx * 1.55);
        halo.addColorStop(0, 'rgba(251,191,36,0.45)');
        halo.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, baselineY, rPx * 1.55, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.strokeStyle = '#fbbf24';
        ctx.fillStyle = 'rgba(251,191,36,0.28)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(sx, baselineY, rPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    } else if (rPx < 3.0) {
      // Tiny companion dwarf / neutron / black hole next to a colossal giant
      ctx.fillStyle = it.color;
      ctx.beginPath();
      ctx.arc(sx, baselineY, Math.max(1.5, rPx), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(sx, baselineY, 10, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Luminous spectral coronal halo
      const halo = ctx.createRadialGradient(sx, baselineY, rPx * 0.80, sx, baselineY, rPx * 1.52);
      halo.addColorStop(0, `${it.color}77`);
      halo.addColorStop(0.50, `${it.color}28`);
      halo.addColorStop(1, `${it.color}00`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sx, baselineY, rPx * 1.52, 0, Math.PI * 2);
      ctx.fill();

      // Clipped procedural star photosphere + convective limb darkening
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, baselineY, rPx, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = it.color;
      ctx.fillRect(sx - rPx, baselineY - rPx, rPx * 2, rPx * 2);

      if (it.body) {
        try {
          const proc = getProceduralBodyTextures(meta.systemAddress, it.body, false);
          const img = proc?.map?.image as CanvasImageSource | undefined;
          if (img) {
            ctx.globalAlpha = 0.86;
            ctx.drawImage(img, sx - rPx, baselineY - rPx, rPx * 2, rPx * 2);
            ctx.globalAlpha = 1.0;
          }
        } catch {
          // Graceful solid photosphere fallback
        }
      }

      // Realistic stellar limb darkening (bright hot photosphere core -> richer rim)
      const limb = ctx.createRadialGradient(sx - rPx * 0.14, baselineY - rPx * 0.14, rPx * 0.12, sx, baselineY, rPx);
      limb.addColorStop(0, 'rgba(255,255,255,0.28)');
      limb.addColorStop(0.62, 'rgba(255,255,255,0.0)');
      limb.addColorStop(1, 'rgba(0,0,0,0.46)');
      ctx.fillStyle = limb;
      ctx.fillRect(sx - rPx, baselineY - rPx, rPx * 2, rPx * 2);
      ctx.restore();
    }

    // Crisp bottom telemetry label under every star
    const labelY = Math.min(H - 36, Math.max(baselineY + Math.max(rPx, 20) + 18, baselineY + 46));
    ctx.textAlign = 'center';
    ctx.font = `800 11px ${mono}`;
    ctx.fillStyle = it.isRef ? '#fde047' : '#ffffff';
    ctx.fillText(it.label, sx, labelY);

    ctx.font = `700 10.5px ${mono}`;
    ctx.fillStyle = it.isRef ? '#fbbf24' : it.rSol >= GIANT_STAR_LINEUP_MIN_RSOL ? '#38bdf8' : '#cbd5e1';
    ctx.fillText(it.subLabel, sx, labelY + 14);

    if (it.metaLine) {
      ctx.font = `600 9px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(it.metaLine, sx, labelY + 27);
    }
  }

  // Top-right Volume Comparison Readout inside stage
  const volLabel =
    volRatio >= 1_000_000
      ? `${(volRatio / 1_000_000).toFixed(2)}M× SOL VOLUME`
      : volRatio >= 1_000
        ? `${Math.round(volRatio).toLocaleString()}× SOL VOLUME`
        : `${volRatio.toFixed(1)}× SOL VOLUME`;
  ctx.textAlign = 'right';
  ctx.font = `800 11px ${mono}`;
  ctx.fillStyle = '#fde68a';
  ctx.fillText(`★ LARGEST: ${(largestStar.displaySuffix || largestStar.displayName).toUpperCase()} (${largestRSol.toFixed(1)} R☉)`, W - 24, 28);
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(volLabel, W - 24, 44);

  // Bottom-left 1:1 Astrometric Scale Bar
  const targetBarM = 120 * mpp;
  const targetBarSol = targetBarM / SOLAR_RADIUS_M;
  const niceSteps = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  let barSol = niceSteps[0];
  for (const s of niceSteps) {
    if (s <= targetBarSol * 1.35) barSol = s;
  }
  const barPx = (barSol * SOLAR_RADIUS_M) / mpp;
  const sbX = 24;
  const sbY = H - 20;
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sbX, sbY - 5);
  ctx.lineTo(sbX, sbY);
  ctx.lineTo(sbX + barPx, sbY);
  ctx.lineTo(sbX + barPx, sbY - 5);
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.font = `700 9.5px ${mono}`;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(`SCALE BAR: ${barSol} R☉ (${Math.round((barSol * SOLAR_RADIUS_M) / 1000).toLocaleString()} km)`, sbX, sbY - 9);

  const isSuper = largestRSol >= 60 || (largestStar.subType ?? '').toLowerCase().includes('supergiant') || /^(0|I[AB]?)$/i.test((largestStar.luminosity ?? '').trim());
  const badgeText = isSuper
    ? `👑 SUPERGIANT · ${largestRSol.toFixed(1)} R☉`
    : `👑 GIANT STAR · ${largestRSol.toFixed(1)} R☉`;
  const zoomReadout = `1 R☉ = ${(SOLAR_RADIUS_M / mpp).toFixed(1)} px`;
  const headline = isSuper
    ? `👑 SUPERGIANT 1:1 SCALE · ${largestRSol.toFixed(1)} R☉`
    : `👑 GIANT STAR 1:1 SCALE · ${largestRSol.toFixed(1)} R☉`;
  const whyInteresting = `True 1:1 stellar radius comparison (${largestStar.subType || 'Giant'}${largestStar.luminosity ? ` ${largestStar.luminosity}` : ''} spanning ${largestRSol.toFixed(1)} R☉ — ${volLabel.toLowerCase()}) lined up in orbital order beside Sol.`;

  const plateCanvas = compositeLineupNasaPlateCanvas(stage, {
    systemName: meta.systemName,
    systemDisplayName: meta.systemDisplayName,
    distanceFromSol: meta.distanceFromSol,
    bodies: meta.bodies,
    filterLabel: 'STARS ONLY · ORBITAL ORDER (+ SOL REF)',
    zoomReadout,
    commanderName: meta.commanderName,
    shipName: meta.shipName,
    badgeText,
    summaryOverride: whyInteresting,
    timestampIso: meta.timestampIso
  });

  const tags = [
    ...(largestStar.firstDiscoveredByCmdr ? ['★ 1ST DISCOVERY'] : []),
    isSuper ? `👑 SUPERGIANT ${largestRSol.toFixed(0)} R☉` : `👑 GIANT ${largestRSol.toFixed(0)} R☉`,
    '1:1 STAR SCALE',
    'SOL BENCHMARK'
  ];

  return {
    pngDataUrlPromise: canvasToPngDataUrlAsync(plateCanvas),
    thumbnailWebpDataUrlPromise: canvasToThumbnailWebpDataUrlAsync(plateCanvas, 640, 360, 0.85),
    largestStar,
    largestRSol,
    headline,
    whyInteresting,
    tags
  };
}

/**
 * Composites a 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate canvas from the interactive 1:1 Scale Lineup.
 */
export function compositeLineupNasaPlateCanvas(
  lineupCanvas: HTMLCanvasElement,
  meta: LineupPlateMetadata
): HTMLCanvasElement {
  const W = 1280;
  const H = 720;
  const plateDims = plateResToDimensions(loadGraphicsPrefs().plateResolution);
  const c = document.createElement('canvas');
  c.width = plateDims.width;
  c.height = plateDims.height;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(plateDims.scale, plateDims.scale);
  const mono = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';
  const sans = '"Inter", "Segoe UI", system-ui, sans-serif';

  ctx.fillStyle = '#03050a';
  ctx.fillRect(0, 0, W, H);

  // Outer NASA instrument border
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(18.5, 18.5, W - 37, H - 37);

  // Top Header Strip (y = 19..104)
  const topH = 86;
  ctx.fillStyle = 'rgba(6, 10, 18, 0.96)';
  ctx.fillRect(19, 19, W - 38, topH);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.moveTo(19, 19 + topH + 0.5);
  ctx.lineTo(W - 19, 19 + topH + 0.5);
  ctx.stroke();

  drawCepheusMissionPatch(ctx, 34, 30, 62);

  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('C.E.P.H.E.U.S. // 1:1 TRUE-SCALE ASTROMETRIC BODY LINEUP', 110, 44);

  ctx.font = `800 24px ${sans}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText((meta.systemDisplayName || meta.systemName).toUpperCase(), 110, 73);

  const starCount = meta.bodies.filter(b => b.category === 'Star').length;
  const planetCount = meta.bodies.filter(b => b.category === 'Planet').length;
  const solTxt = meta.distanceFromSol !== null ? `${Math.round(meta.distanceFromSol).toLocaleString()} LY FROM SOL` : 'DEEP SPACE';
  ctx.font = `600 10.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`${solTxt}  ·  ${starCount} STAR${starCount === 1 ? '' : 'S'} · ${planetCount} PLANET${planetCount === 1 ? '' : 'S'}  ·  VIEW: ${meta.filterLabel}`, 110, 93);

  // Right header metadata & TRUE 1:1 badge
  const ts = (meta.timestampIso ? new Date(meta.timestampIso) : new Date())
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19) + 'Z';
  ctx.textAlign = 'right';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(`EPOCH ${ts}`, W - 36, 44);
  ctx.font = `600 10px ${mono}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText(`TRUE 1:1 SCALE  ·  ${meta.zoomReadout}`, W - 36, 63);

  const badgeTxt = meta.badgeText || 'TRUE 1:1 PHYSICAL RADII';
  ctx.font = `800 10px ${mono}`;
  const bw = ctx.measureText(badgeTxt).width + 20;
  drawRoundedRect(ctx, W - 36 - bw, 72, bw, 22, 4);
  const isGiantBadge = !!meta.badgeText;
  ctx.fillStyle = isGiantBadge ? 'rgba(245, 158, 11, 0.22)' : 'rgba(14, 165, 233, 0.20)';
  ctx.fill();
  ctx.strokeStyle = isGiantBadge ? 'rgba(251, 191, 36, 0.78)' : 'rgba(56, 189, 248, 0.70)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = isGiantBadge ? '#fde68a' : '#bae6fd';
  ctx.fillText(badgeTxt, W - 36 - 10, 86.5);

  // Optical 1:1 Lineup Window (y = 106..616)
  const winX = 20;
  const winY = 106;
  const winW = W - 40;
  const winH = 510;
  ctx.fillStyle = '#03050a';
  ctx.fillRect(winX, winY, winW, winH);

  const srcW = Math.max(1, lineupCanvas.width);
  const srcH = Math.max(1, lineupCanvas.height);
  const scale = Math.min(winW / srcW, winH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = winX + (winW - drawW) * 0.5;
  const dy = winY + (winH - drawH) * 0.5;
  ctx.drawImage(lineupCanvas, 0, 0, srcW, srcH, dx, dy, drawW, drawH);

  // Bottom Footer Strip (y = 616..701)
  const botY = 616;
  ctx.fillStyle = 'rgba(6, 10, 18, 0.96)';
  ctx.fillRect(19, botY, W - 38, H - 19 - botY);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.moveTo(19, botY + 0.5);
  ctx.lineTo(W - 19, botY + 0.5);
  ctx.stroke();

  const shipLabel = (meta.shipName || 'E.X.V. CEPHEID HORIZON').toUpperCase();
  const cmdrLabel = (meta.commanderName || '404NYANFOUND').toUpperCase();
  const estVal = meta.bodies.reduce((acc, b) => acc + (b.estimatedCurrentValue || b.estimatedFssValue || 0), 0);

  ctx.textAlign = 'left';
  ctx.font = `700 12px ${sans}`;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText(
    truncateText(
      ctx,
      meta.summaryOverride ||
        `Direct 1:1 proportional radius comparison across ${starCount + planetCount} cataloged bodies (Sol / Jupiter / Earth reference benchmarks).`,
      980
    ),
    36,
    botY + 30
  );

  ctx.font = `600 10px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`VESSEL: ${shipLabel}  //  CMDR ${cmdrLabel}`, 36, botY + 53);

  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('CAPTURE SCALE: TRUE 1:1 PHYSICAL  ·  PLANETARY TEXTURES SYNTHESIZED BY C.E.P.H.E.U.S.', 36, botY + 72);

  ctx.textAlign = 'right';
  ctx.font = `700 9.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('SYSTEM EST. VALUE', W - 36, botY + 32);
  ctx.font = `800 20px ${mono}`;
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(formatCredits(estVal), W - 36, botY + 58);

  return c;
}

/**
 * Composites a 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate PNG from the interactive 1:1 Scale Lineup canvas (sync).
 */
export function renderLineupNasaPlate(
  lineupCanvas: HTMLCanvasElement,
  meta: LineupPlateMetadata
): string {
  return compositeLineupNasaPlateCanvas(lineupCanvas, meta).toDataURL('image/png');
}

/**
 * Composites a 1920×1080 Full HD NASA / JPL Deep Space Telemetry Plate PNG off the main thread via toBlob().
 */
export function renderLineupNasaPlateAsync(
  lineupCanvas: HTMLCanvasElement,
  meta: LineupPlateMetadata
): Promise<string> {
  return canvasToPngDataUrlAsync(compositeLineupNasaPlateCanvas(lineupCanvas, meta));
}

export function renderLineupNasaPlatePayloadsAsync(
  lineupCanvas: HTMLCanvasElement,
  meta: LineupPlateMetadata
): Promise<{ pngDataUrl: string; thumbnailWebpDataUrl: string }> {
  return canvasToPlatePayloadsAsync(compositeLineupNasaPlateCanvas(lineupCanvas, meta));
}


function renderPlanetBlueprintPlate(
  ctx: CanvasRenderingContext2D,
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata,
  W: number,
  H: number
) {
  const mono = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  const sans = '"Inter", "Segoe UI", system-ui, sans-serif';
  const b = meta.body;
  const subLower = (b.subType ?? '').toLowerCase();
  const isGiant = subLower.includes('gas giant') || subLower.includes('water giant') || subLower.includes('helium');

  const wingX = 903;
  const wingW = W - 19 - wingX; // 358px
  const leftCenterX = (19 + wingX) * 0.5; // 461px

  // 1) Deep space backdrop + 3D WebGL frame shifted cleanly into the 70% left optical window!
  ctx.fillStyle = '#020305';
  ctx.fillRect(0, 0, W, H);

  const srcW = webglCanvas.width || W;
  const srcH = webglCanvas.height || H;
  const scale = Math.max(W / srcW, H / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = leftCenterX - drawW * 0.5;
  const dy = 342 - drawH * 0.5;
  ctx.drawImage(webglCanvas, dx, dy, drawW, drawH);

  // Top & bottom optical gradient scrims inside left optical window
  const topGrad = ctx.createLinearGradient(0, 0, 0, 126);
  topGrad.addColorStop(0, 'rgba(2, 4, 8, 0.88)');
  topGrad.addColorStop(1, 'rgba(2, 4, 8, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(19, 19, wingX - 19, 110);

  const botBarY = 602;
  const botGrad = ctx.createLinearGradient(0, botBarY - 36, 0, H);
  botGrad.addColorStop(0, 'rgba(2, 4, 8, 0)');
  botGrad.addColorStop(0.32, 'rgba(4, 6, 11, 0.90)');
  botGrad.addColorStop(1, 'rgba(4, 6, 11, 0.96)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(19, botBarY - 36, wingX - 19, H - (botBarY - 36));

  // Optical reseau '+' crosshairs in left window
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  for (const [rx, ry] of [[52, 116], [wingX - 30, 116], [52, botBarY - 24], [wingX - 30, botBarY - 24]]) {
    ctx.beginPath();
    ctx.moveTo(rx - 6, ry + 0.5); ctx.lineTo(rx + 6, ry + 0.5);
    ctx.moveTo(rx + 0.5, ry - 6); ctx.lineTo(rx + 0.5, ry + 6);
    ctx.stroke();
  }

  // 2) Top-Left Mission Patch & Identification Header
  drawCepheusMissionPatch(ctx, 32, 31, 52);
  ctx.fillStyle = '#ff2e4c';
  ctx.fillRect(92, 33, 3, 48);

  ctx.textAlign = 'left';
  ctx.font = `700 10.5px ${mono}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillText('C.E.P.H.E.U.S. // DEEP SPACE TELEMETRY PLATE', 104, 44);

  ctx.font = `800 22px ${sans}`;
  ctx.fillStyle = '#ffffff';
  let bodyTitle = (b.displayName || b.name || meta.systemDisplayName).toUpperCase();
  while (bodyTitle.length > 10 && ctx.measureText(bodyTitle).width > wingX - 125) {
    bodyTitle = bodyTitle.slice(0, -4) + '...';
  }
  ctx.fillText(bodyTitle, 104, 68);

  ctx.font = `600 11px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  const solDistTxt =
    meta.distanceFromSol !== null && Number.isFinite(meta.distanceFromSol)
      ? `  ·  SOL DIST ${Math.round(meta.distanceFromSol).toLocaleString()} LY`
      : '';
  let subLine = `SYSTEM: ${meta.systemDisplayName.toUpperCase()}${solDistTxt}${b.subType ? `  ·  ${b.subType.toUpperCase()}` : ''}`;
  while (subLine.length > 20 && ctx.measureText(subLine).width > wingX - 125) {
    subLine = subLine.slice(0, -4) + '...';
  }
  ctx.fillText(subLine, 104, 85);

  // 2B) Option B Multi-Phenomenon Callouts inside the Planet Optical Window (when 2+ co-located phenomena exist!)
  const multiPlanetPhen = meta.analysis.phenomenon ?? null;
  const multiPlanetCoPhens = meta.analysis.coPhenomena ?? [];
  if (multiPlanetPhen && multiPlanetCoPhens.length >= 1) {
    drawMultiPhenomenonCalloutOverlay(
      ctx,
      [multiPlanetPhen, ...multiPlanetCoPhens],
      meta.phenomenonBlueprintAnchors,
      meta.phenomenonInsetCaptures,
      {
        stageLeft: 30,
        stageRight: wingX - 18,
        stageTop: 108,
        stageBot: botBarY - 14,
        dx,
        dy,
        drawW,
        drawH,
        cardW: 214,
        mono
      }
    );
  }

  // 3) Bottom-Left Trait Pills, Anomaly Brief & Synthetic Provenance
  ctx.fillStyle = 'rgba(4, 6, 11, 0.90)';
  ctx.fillRect(19, botBarY, wingX - 19, H - 19 - botBarY);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.beginPath();
  ctx.moveTo(19, botBarY + 0.5); ctx.lineTo(wingX, botBarY + 0.5);
  ctx.stroke();

  drawTraitPills(ctx, meta.analysis.tags, 34, botBarY + 11, wingX - 20, mono);

  ctx.font = `500 12.5px ${sans}`;
  ctx.fillStyle = '#e2e8f0';
  const planetBriefText =
    multiPlanetPhen && multiPlanetCoPhens.length >= 1 ? multiPlanetPhen.summary : meta.analysis.whyInteresting;
  const noteLines = wrapText(ctx, planetBriefText, wingX - 54, 2);
  if (noteLines.length <= 1) {
    ctx.fillText(noteLines[0] ?? '', 34, botBarY + 55);
  } else {
    ctx.fillText(noteLines[0], 34, botBarY + 49);
    ctx.fillText(noteLines[1], 34, botBarY + 66);
  }

  ctx.font = `600 9.5px ${mono}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
  const shipLabel = (meta.shipName || 'E.X.V. CEPHEID HORIZON').toUpperCase();
  const cmdrLabel = (meta.commanderName || '404NYANFOUND').toUpperCase();
  const scaleTag =
    meta.captureScaleMode === 'true_1to1'
      ? 'CAPTURE: TRUE 1:1 SCALE'
      : meta.captureScaleMode === 'true_au'
        ? 'CAPTURE: TRUE AU SCALE'
        : 'CAPTURE: LOG-KEPLERIAN';
  ctx.fillText(`VESSEL ${shipLabel}  //  CMDR ${cmdrLabel}  ·  ${scaleTag}  ·  TEXTURES BY C.E.P.H.E.U.S.`, 34, botBarY + 86);

  // 4) RIGHT JPL SCIENTIFIC BLUEPRINT WING (358px wide)
  ctx.fillStyle = 'rgba(6, 10, 18, 0.94)';
  ctx.fillRect(wingX, 19, wingW, H - 38);
  ctx.strokeStyle = meta.recordBadge ? 'rgba(251, 191, 36, 0.48)' : 'rgba(56, 189, 248, 0.36)';
  ctx.beginPath();
  ctx.moveTo(wingX + 0.5, 19); ctx.lineTo(wingX + 0.5, H - 19);
  ctx.stroke();

  const wx = wingX + 18;
  const ww = wingW - 36; // 322px inner card width
  const utc = (meta.timestampIso ? new Date(meta.timestampIso) : new Date())
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19) + 'Z';

  // Wing Header (Epoch + Discovery / Record Badge)
  ctx.textAlign = 'left';
  ctx.font = `700 9.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`EPOCH ${utc}`, wx, 42);

  if (meta.recordBadge || b.firstDiscoveredByCmdr) {
    const isRec = !!meta.recordBadge;
    const badgeTxt = isRec ? '🏆 CAREER RECORD' : '★ 1ST DISCOVERY';
    ctx.font = `800 9.5px ${mono}`;
    const bw = ctx.measureText(badgeTxt).width + 14;
    const bx = wx + ww - bw;
    drawRoundedRect(ctx, bx, 29, bw, 19, 3);
    ctx.fillStyle = isRec ? 'rgba(251, 191, 36, 0.22)' : 'rgba(52, 211, 153, 0.18)';
    ctx.fill();
    ctx.strokeStyle = isRec ? '#fbbf24' : '#34d399';
    ctx.stroke();
    ctx.fillStyle = isRec ? '#fde68a' : '#6ee7b7';
    ctx.fillText(badgeTxt, bx + 7, 42);
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.moveTo(wx, 55.5); ctx.lineTo(wx + ww, 55.5);
  ctx.stroke();

  // Compute physical parameters for Sections 01–04
  const { hostStar, lumSolar, insolationEarth, heliocentricAu } = findHostStarAndInsolation(b, meta.allBodies);
  const thermo = computeBodyThermodynamics(b, insolationEarth);
  const oblate = computeHydrostaticOblateness(b);
  const vEsc = computeEscapeVelocityKms(b);
  const gases = parseGasMap(b.atmosphereCompositionJson);
  const comp = parseComposition(b.compositionJson, subLower);
  const earthRadii = b.radius && b.radius > 0 ? b.radius / EARTH_RADIUS_M : 1.0;
  const densityGcm3 =
    b.mass && b.mass > 0 && b.radius && b.radius > 0
      ? (b.mass * EARTH_MASS_KG) / ((4 / 3) * Math.PI * Math.pow(b.radius, 3)) / 1000
      : null;

  // =========================================================================
  // SEC 01 // OPTION B PROPORTIONAL SCALE COMPARISON & MASS
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('01 // SCALE COMPARISON & MASS', wx, 74);

  drawRoundedRect(ctx, wx, 82, ww, 124, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  // Baseline ruler
  const baseY = 170;
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath();
  ctx.moveTo(wx + 10, baseY); ctx.lineTo(wx + 174, baseY);
  ctx.stroke();
  ctx.restore();

  // True proportional sizing on shared baseline (clamped cleanly so both remain legible)
  const maxR = 35;
  const ratio = Math.max(0.08, Math.min(18, earthRadii));
  let earthPx: number;
  let subjPx: number;
  if (ratio >= 1) {
    subjPx = Math.min(maxR, Math.max(20, 18 + Math.log10(ratio) * 18));
    earthPx = Math.max(4.5, subjPx / Math.min(ratio, 7.5));
  } else {
    earthPx = 26;
    subjPx = Math.max(4.5, earthPx * ratio);
  }

  // Earth 1.00 R⊕ wireframe
  const earthCx = wx + 44;
  ctx.save();
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.arc(earthCx, baseY - earthPx, earthPx, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fill();
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.font = `700 8.5px ${mono}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('EARTH', earthCx, 185);
  ctx.font = `600 8px ${mono}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText('1.00 R⊕', earthCx, 197);

  // Subject body sitting on baseline (oblate ellipse for giants, cutaway core/mantle wedge for terrestrials!)
  const subjCx = wx + 128;
  const subjRy = subjPx * (1 - oblate);
  const subjCy = baseY - subjRy;
  const pCol = getPlanetColor(b.subType);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(subjCx, subjCy, subjPx, subjRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = pCol;
  ctx.fill();

  // Interior Metal/Rock core cutaway wedge on terrestrial worlds (when radius is big enough to read cleanly)
  if (!isGiant && subjPx >= 14) {
    ctx.save();
    ctx.clip();
    // Silicate/Ice mantle wedge (top-right quadrant)
    ctx.beginPath();
    ctx.moveTo(subjCx, subjCy);
    ctx.arc(subjCx, subjCy, subjPx, -Math.PI * 0.5, 0);
    ctx.closePath();
    ctx.fillStyle = comp.Ice > 0.45 ? '#7dd3fc' : '#b45309';
    ctx.fill();

    // Metallic inner core proportional to Metal %
    const coreFrac = Math.max(0.24, Math.min(0.75, Math.sqrt(Math.max(0.06, comp.Metal))));
    ctx.beginPath();
    ctx.moveTo(subjCx, subjCy);
    ctx.arc(subjCx, subjCy, subjPx * coreFrac, -Math.PI * 0.5, 0);
    ctx.closePath();
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.ellipse(subjCx, subjCy, subjPx, subjRy, 0, 0, Math.PI * 2);
  ctx.strokeStyle = isGiant ? '#fde68a' : '#e2e8f0';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.restore();

  const shortId = (b.displaySuffix || 'BODY').slice(0, 10);
  ctx.font = `700 8.5px ${mono}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(oblate >= 0.02 ? `${shortId} (f=${oblate.toFixed(2)})` : shortId, subjCx, 185);
  ctx.font = `700 8px ${mono}`;
  ctx.fillStyle = isGiant ? '#fde68a' : '#38bdf8';
  ctx.fillText(`${earthRadii.toFixed(2)} R⊕`, subjCx, 197);

  // Vertical divider + Option B crisp 6-row Physical Table
  const tblDivX = wx + 182;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.beginPath();
  ctx.moveTo(tblDivX, 92); ctx.lineTo(tblDivX, 196);
  ctx.stroke();

  const kvRows1: [string, string, string][] = [
    ['RADIUS', b.radius ? `${Math.round(b.radius / 1000).toLocaleString()} km` : '—', '#ffffff'],
    ['MASS', b.mass !== null && b.mass !== undefined ? (b.mass >= 10 ? `${b.mass.toFixed(1)} M⊕` : `${b.mass.toFixed(2)} M⊕`) : '—', '#ffffff'],
    ['DENSITY', densityGcm3 !== null ? `${densityGcm3.toFixed(2)} g/cm³` : '—', densityGcm3 !== null && densityGcm3 < 0.35 ? '#fde68a' : '#38bdf8'],
    ['GRAVITY', b.surfaceGravity !== null && b.surfaceGravity !== undefined ? `${(b.surfaceGravity / 9.80665).toFixed(2)} G` : '—', '#ffffff'],
    ['V_ESC', vEsc !== null ? `${vEsc.toFixed(1)} km/s` : '—', '#34d399'],
    isGiant
      ? ['OBLATE', oblate >= 0.005 ? `f = ${oblate.toFixed(3)}` : 'SPHERICAL', '#fbbf24']
      : ['CORE', `${Math.round(comp.Metal * 100)}% Fe`, '#fbbf24']
  ];
  kvRows1.forEach(([k, v, col], idx) => {
    const ry = 104 + idx * 17.5;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, tblDivX + 10, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, wx + ww - 10, ry);
  });

  // =========================================================================
  // SEC 02 // ATMOSPHERE & THERMAL BALANCE
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(isGiant ? '02 // ENVELOPE & THERMAL PROFILE' : '02 // ATMOSPHERE & THERMAL BALANCE', wx, 228);

  drawRoundedRect(ctx, wx, 236, ww, 124, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  const gasEntries = Object.entries(gases).filter(([, p]) => p > 0.1).sort((a, c2) => c2[1] - a[1]);
  const barX = wx + 12;
  const barW = ww - 24;
  const barY = 249;
  const pressurePa = b.surfacePressure !== null && b.surfacePressure !== undefined ? b.surfacePressure : null;

  if (gasEntries.length > 0) {
    let gx = barX;
    for (const [gName, pct] of gasEntries) {
      const gw = Math.max(2, (pct / 100) * barW);
      ctx.fillStyle = getGasVisualMeta(gName).color;
      ctx.fillRect(gx, barY, Math.min(barX + barW - gx, gw), 10);
      gx += gw;
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, 9);

    let lx = barX;
    ctx.font = `700 9px ${mono}`;
    for (const [gName, pct] of gasEntries.slice(0, 3)) {
      const gm = getGasVisualMeta(gName);
      const txt = `${gm.formula} ${pct.toFixed(1)}%`;
      if (lx + ctx.measureText(txt).width > barX + barW - 64) break;
      ctx.textAlign = 'left';
      ctx.fillStyle = gm.color;
      ctx.fillText(txt, lx, barY + 23);
      lx += ctx.measureText(txt).width + 10;
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      pressurePa !== null && pressurePa > 0
        ? formatPressureSi(pressurePa)
        : (isGiant ? 'DEEP ENVELOPE' : 'TRACE'),
      barX + barW,
      barY + 23
    );
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(barX, barY, barW, 10);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, 9);
    ctx.textAlign = 'left';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText((b.atmosphere || 'AIRLESS VACUUM / NO ATMOSPHERE').toUpperCase().slice(0, 36), barX, barY + 23);
  }

  // Thermal & Insolation lines
  const surfTempTxt = b.surfaceTemperature !== null && b.surfaceTemperature !== undefined
    ? `${Math.round(b.surfaceTemperature).toLocaleString()} K (${Math.round(b.surfaceTemperature - 273.15)}°C)`
    : '—';

  let row2Label = 'EQUILIBRIUM';
  let row2Val = thermo.equilibriumK !== null ? `${Math.round(thermo.equilibriumK)} K` : '—';
  let row2Col = '#cbd5e1';
  if (isGiant) {
    const gp = resolveGiantPhysicsProfile(b, gases, b.bodyId + 17);
    row2Label = 'SUDARSKY CLASS';
    row2Val = gp.preset.replace(/_/g, ' ').toUpperCase();
    row2Col = '#fde68a';
  } else if (thermo.greenhouseK >= 12) {
    row2Val = `${Math.round(thermo.equilibriumK ?? 0)} K · +${Math.round(thermo.greenhouseK)}K GH`;
    row2Col = '#fbbf24';
  } else if (thermo.tidalHeatingK >= 35) {
    row2Val = `${Math.round(thermo.equilibriumK ?? 0)} K · +${Math.round(thermo.tidalHeatingK)}K TIDAL`;
    row2Col = '#fb7185';
  }

  let insolTxt = '—';
  let insolCol = '#94a3b8';
  let insolPct = 0.5;
  if (insolationEarth !== null && insolationEarth > 0) {
    const fStr = insolationEarth >= 100
      ? `${Math.round(insolationEarth).toLocaleString()} S⊕`
      : insolationEarth >= 1
        ? `${insolationEarth.toFixed(2)} S⊕`
        : `${insolationEarth.toFixed(3)} S⊕`;
    const zoneTag = insolationEarth > 1.92 ? 'SCORCHED'
      : insolationEarth >= 0.53 && insolationEarth <= 1.11 ? 'EARTH CORE'
      : insolationEarth >= 0.36 && insolationEarth <= 1.92 ? 'HABITABLE'
      : 'OUTER COLD';
    insolCol = zoneTag === 'EARTH CORE' ? '#34d399' : zoneTag === 'HABITABLE' ? '#38bdf8' : zoneTag === 'SCORCHED' ? '#fb7185' : '#818cf8';
    insolTxt = `${fStr} · ${zoneTag}`;
    // Log scale 10 S⊕ (left=0) -> 0.1 S⊕ (right=1)
    insolPct = Math.max(0.02, Math.min(0.98, (1 - Math.log10(insolationEarth)) / 2));
  }

  const thermRows: [string, string, string][] = [
    [isGiant ? 'CLOUD TOP TEMP' : 'SURFACE TEMP', surfTempTxt, '#ffffff'],
    [row2Label, row2Val, row2Col],
    ['INSOLATION', insolTxt, insolCol]
  ];
  thermRows.forEach(([k, v, col], idx) => {
    const ty = 294 + idx * 16.5;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, barX, ty);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, barX + barW, ty);
  });

  // Mini Goldilocks Insolation Bar
  const gzY = 342;
  ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
  ctx.fillRect(barX, gzY, barW * 0.35, 7);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
  ctx.fillRect(barX + barW * 0.35, gzY, barW * 0.37, 7);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.65)';
  ctx.fillRect(barX + barW * 0.46, gzY, barW * 0.16, 7);
  ctx.fillStyle = 'rgba(99, 102, 241, 0.32)';
  ctx.fillRect(barX + barW * 0.72, gzY, barW * 0.28, 7);
  if (insolationEarth !== null) {
    const nx = barX + insolPct * barW;
    ctx.fillStyle = '#ff2e4c';
    ctx.fillRect(nx - 1.5, gzY - 2, 3, 11);
  }

  // =========================================================================
  // SEC 03 // KEPLERIAN ORBIT & OBLIQUITY
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('03 // KEPLERIAN ORBIT & OBLIQUITY', wx, 382);

  drawRoundedRect(ctx, wx, 390, ww, 148, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  // Left: Vector Keplerian Ellipse Diagram
  const orbCx = wx + 86;
  const orbCy = 460;
  const ecc = Math.max(0, Math.min(0.88, b.eccentricity ?? 0));
  const rxOrb = 50;
  const ryOrb = Math.max(14, rxOrb * Math.sqrt(1 - ecc * ecc));
  const focusOff = rxOrb * ecc;

  // Faint emerald HZ ring if planet orbits star directly
  if (lumSolar !== null && heliocentricAu !== null && heliocentricAu > 0) {
    const hzAu = Math.sqrt(lumSolar);
    const hzPx = Math.max(16, Math.min(58, (hzAu / heliocentricAu) * rxOrb));
    ctx.beginPath();
    ctx.arc(orbCx - focusOff, orbCy, hzPx, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.20)';
    ctx.lineWidth = 9;
    ctx.stroke();
  }

  // True focus-accurate ellipse
  ctx.beginPath();
  ctx.ellipse(orbCx, orbCy, rxOrb, ryOrb, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Host star / parent focus dot
  ctx.beginPath();
  ctx.arc(orbCx - focusOff, orbCy, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = hostStar ? getStarColor(hostStar.subType) : '#fef08a';
  ctx.fill();

  // Planet marker at real meanAnomaly
  const maRad = ((b.meanAnomaly ?? 45) * Math.PI) / 180;
  const pxOrb = orbCx + Math.cos(maRad) * rxOrb;
  const pyOrb = orbCy - Math.sin(maRad) * ryOrb;
  ctx.beginPath();
  ctx.arc(pxOrb, pyOrb, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ff2e4c';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = `600 8.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  const incStr = b.orbitalInclination !== null && b.orbitalInclination !== undefined ? `${b.orbitalInclination.toFixed(1)}°` : '0.0°';
  const trueEcc = Math.max(0, b.eccentricity ?? 0);
  ctx.fillText(`e = ${trueEcc.toFixed(3)} · i = ${incStr}`, orbCx, 526);

  // Right: Axial Obliquity Tilt Dial + Orbital Stats
  const dialCx = wx + 250;
  const dialCy = 428;
  const obliqDeg = computeObliquityDeg(b.axialTilt);
  const obliqRad = (obliqDeg * Math.PI) / 180;

  ctx.save();
  ctx.translate(dialCx, dialCy);
  ctx.beginPath();
  ctx.ellipse(0, 0, 19, 19 * (1 - oblate), 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Equatorial reference line
  ctx.save();
  ctx.rotate(obliqRad);
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.moveTo(-21, 0); ctx.lineTo(21, 0);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.stroke();
  ctx.setLineDash([]);
  // Golden spin axis vector
  ctx.beginPath();
  ctx.moveTo(0, -25); ctx.lineTo(0, 25);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.font = `700 8.5px ${mono}`;
  ctx.fillStyle = obliqDeg > 54 ? '#7dd3fc' : '#fde68a';
  ctx.fillText(obliqDeg > 54 ? `TILT ${obliqDeg.toFixed(1)}° (INV)` : `TILT ${obliqDeg.toFixed(1)}°`, dialCx, 466);

  const smaTxt = b.semiMajorAxis && b.semiMajorAxis > 0
    ? (b.semiMajorAxis / AU_METERS >= 0.05
      ? `${(b.semiMajorAxis / AU_METERS).toFixed(2)} AU`
      : `${Math.round(b.semiMajorAxis / 1000).toLocaleString()} km`)
    : '—';
  const orbRows: [string, string, string][] = [
    ['SMA', smaTxt, '#ffffff'],
    ['PERIOD', formatDurationShort(b.orbitalPeriod), '#ffffff'],
    ['ROT', b.tidalLock ? 'TIDAL LOCK' : formatDurationShort(b.rotationPeriod), b.tidalLock ? '#fbbf24' : '#38bdf8']
  ];
  orbRows.forEach(([k, v, col], idx) => {
    const oy = 488 + idx * 16;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, wx + 186, oy);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, wx + ww - 10, oy);
  });

  // =========================================================================
  // SEC 04 // SURVEY VALUATION & SYSTEM CONTEXT
  // =========================================================================
  const showMoonHeadline = meta.analysis.moonCount >= 3 || meta.recordBadge?.key === 'most_moons';
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(showMoonHeadline ? '04 // SATELLITE & SURVEY SUMMARY' : '04 // SURVEY VALUATION', wx, 560);

  drawRoundedRect(ctx, wx, 568, ww, 118, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  const estVal = Math.max(b.estimatedCurrentValue ?? 0, b.estimatedPotentialDssValue ?? 0);
  ctx.textAlign = 'left';
  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    showMoonHeadline ? 'NATURAL SATELLITES IN ORBIT' : 'EST. CARTOGRAPHIC VALUE (DSS MAX)',
    wx + 14,
    588
  );
  ctx.font = `800 19px ${mono}`;
  ctx.fillStyle = showMoonHeadline ? '#fbbf24' : '#34d399';
  ctx.fillText(
    showMoonHeadline ? `${meta.analysis.moonCount} MOONS` : (estVal > 0 ? formatCredits(estVal) : 'CATALOGED'),
    wx + 14,
    610
  );

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.beginPath();
  ctx.moveTo(wx + 14, 620.5); ctx.lineTo(wx + ww - 14, 620.5);
  ctx.stroke();

  const trueRings = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
  const partnerPlanet = meta.analysis.companionBody && meta.analysis.companionBody.category === 'Planet'
    ? meta.analysis.companionBody
    : null;
  const planetPhen = meta.analysis.phenomenon ?? null;
  const parentStarTxt = hostStar
    ? `${hostStar.subType || 'STAR'}${hostStar.starSubclass ?? ''} ${hostStar.luminosity || ''} (${(lumSolar ?? 1).toFixed(2)} L☉)`.trim()
    : 'PRIMARY STAR';
  const ringTxt = trueRings.length > 0
    ? `${trueRings.length > 1 ? `${trueRings.length} RINGS` : 'RINGED'} (${(trueRings[0].ringClass || '').replace('eRingClass_', '')})`
    : (b.volcanism
        ? b.volcanism.replace(/\s*volcanism\s*$/i, '').trim().slice(0, 22).toUpperCase()
        : (meta.dataSource === 'spansh' ? 'SPANSH EPHEMERIS' : meta.dataSource === 'edsm' ? 'EDSM ARCHIVE' : 'LOCAL CMDR SCAN'));

  const partnerRadiusRe = partnerPlanet?.radius && partnerPlanet.radius > 0 ? partnerPlanet.radius / EARTH_RADIUS_M : null;
  const partnerSummary = partnerPlanet
    ? `${(partnerPlanet.displaySuffix || 'B').toUpperCase()} · ${partnerRadiusRe !== null ? `${partnerRadiusRe.toFixed(2)} R⊕` : ''}${partnerPlanet.surfaceTemperature ? ` · ${Math.round(partnerPlanet.surfaceTemperature)}K` : ''}`
    : null;
  const valRows: [string, string, string][] = partnerPlanet
    ? [
        ['PAIR PARTNER', (partnerPlanet.subType || 'WORLD').toUpperCase().slice(0, 24), '#fde68a'],
        ['PARTNER SPECS', (partnerSummary ?? '—').slice(0, 24), '#7dd3fc'],
        ['PARENT STAR', parentStarTxt.slice(0, 24), '#fef08a']
      ]
    : planetPhen
      ? [
          ['PHENOMENON', planetPhen.badge.replace(/^[^\w]+/, '').slice(0, 24), planetPhen.accentHex],
          [planetPhen.extraMetricLabel.slice(0, 13), planetPhen.extraMetricValue.slice(0, 24), '#fbbf24'],
          ['PROVENANCE', 'SYNTHETIC ASTROPHYSICS', '#7dd3fc']
        ]
      : [
          ['ARRIVAL DIST', b.distanceFromArrivalLS !== null ? `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls` : '—', '#ffffff'],
          ['PARENT STAR', parentStarTxt.slice(0, 24), '#fef08a'],
          [trueRings.length > 0 ? 'RING SYSTEM' : (b.volcanism ? 'VOLCANISM' : 'TELEMETRY'), ringTxt.slice(0, 24), trueRings.length > 0 ? '#e2e8f0' : '#38bdf8']
        ];
  valRows.forEach(([k, v, col], idx) => {
    const vy = 637 + idx * 17;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, wx + 14, vy);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, wx + ww - 14, vy);
  });

  // 5) Outer optical calibration frame + film-edge credit
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18.5, 18.5, W - 37, H - 37);

  ctx.textAlign = 'right';
  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.fillText('C.E.P.H.E.U.S.  ·  BY 404NYANFOUND', W - 20, H - 5.5);
  ctx.textAlign = 'left';
}

function shortenWorldSubType(subType?: string | null): string {
  const s = (subType ?? 'Planet').trim();
  return s
    .replace(/^Sudarsky class /i, 'Class ')
    .replace(/ gas giant$/i, ' Giant')
    .replace(/Gas giant with water based life/i, 'Water-Life Giant')
    .replace(/Gas giant with ammonia based life/i, 'Ammonia-Life Giant')
    .replace(/High metal content body/i, 'High Metal Content')
    .replace(/Metal rich body/i, 'Metal-Rich World')
    .replace(/Earthlike body/i, 'Earth-Like World')
    .replace(/Rocky ice body/i, 'Rocky Ice World')
    .replace(/Rocky body/i, 'Rocky World')
    .replace(/Icy body/i, 'Icy World')
    .toUpperCase();
}

/**
 * Option B Multi-World Annotated Telemetry Plate:
 * Showcases hierarchical Trinary Worlds ((A+B)+C), Double-Binary Worlds ((A+B)+(C+D)),
 * Binary Planet Pairs (A+B), and Double-Terraformable Planet+Moon Pairs with:
 * - Tightly framed 1:1 orbital dance on the left stage + smart corner-placed telephoto Zoom Insets
 * - Astrometric world callout pins on the wide orbit
 * - Right-side Multi-Body Dossier: Hierarchical Orbit Schematic (showing ALL primary bodies!),
 *   per-world Profile Cards with moon counts, and combined System Survey Summary.
 */
function renderMultiWorldBlueprintPlate(
  ctx: CanvasRenderingContext2D,
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata,
  W: number,
  H: number
) {
  const mono = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  const sans = '"Inter", "Segoe UI", system-ui, sans-serif';
  const bundle = meta.multiWorldBundle!;
  const primaryBodies = bundle.primaryBodies.slice(0, 4);
  const b = meta.body;

  const wingX = 903;
  const wingW = W - 19 - wingX; // 358px
  const leftCenterX = (19 + wingX) * 0.5; // 461px

  // 1) Deep space backdrop + 3D WebGL frame shifted cleanly into the 70% left optical window
  ctx.fillStyle = '#020305';
  ctx.fillRect(0, 0, W, H);

  const srcW = webglCanvas.width || W;
  const srcH = webglCanvas.height || H;
  const scale = Math.max(W / srcW, H / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = leftCenterX - drawW * 0.5;
  const dy = 342 - drawH * 0.5;
  ctx.drawImage(webglCanvas, dx, dy, drawW, drawH);

  // Subtle top & bottom gradient scrims inside left optical window
  const topGrad = ctx.createLinearGradient(0, 0, 0, 118);
  topGrad.addColorStop(0, 'rgba(2, 4, 8, 0.90)');
  topGrad.addColorStop(1, 'rgba(2, 4, 8, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(19, 19, wingX - 19, 102);

  const botBarY = 606;
  const botGrad = ctx.createLinearGradient(0, botBarY - 26, 0, H);
  botGrad.addColorStop(0, 'rgba(2, 4, 8, 0)');
  botGrad.addColorStop(0.32, 'rgba(2, 4, 8, 0.88)');
  botGrad.addColorStop(1, 'rgba(2, 4, 8, 0.97)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(19, botBarY - 26, wingX - 19, H - botBarY + 26);

  // 2) Astrometric World Callout Pins on the wide orbit (crisp compact ID badges next to each primary world)
  const stageLeft = 30;
  const stageRight = wingX - 14;
  const stageTop = 104;
  const stageBot = botBarY - 12;
  const toStage = (uv: { u: number; v: number }) => ({
    x: dx + uv.u * drawW,
    y: dy + uv.v * drawH
  });

  // Draw subtle astrometric world label pins first (so telephoto inset frames cleanly sit above)
  const placedPinRects: { x: number; y: number; w: number; h: number }[] = [];
  for (const anc of bundle.anchors) {
    const pt = toStage(anc);
    if (pt.x < stageLeft + 8 || pt.x > stageRight - 8 || pt.y < stageTop + 8 || pt.y > stageBot - 8) continue;
    const col = anc.accentHex || '#38bdf8';
    ctx.save();
    ctx.font = `800 9px ${mono}`;
    const tagTxt = anc.shortTag;
    const pw = Math.max(22, ctx.measureText(tagTxt).width + 12);
    const ph = 16;

    // Pick a clean non-overlapping offset around the world dot
    const candOffsets = [
      { ox: 12, oy: -22 },
      { ox: -pw - 12, oy: -22 },
      { ox: 12, oy: 10 },
      { ox: -pw - 12, oy: 10 }
    ];
    let px = pt.x + 12;
    let py = pt.y - 22;
    for (const o of candOffsets) {
      const tx = Math.max(stageLeft + 4, Math.min(stageRight - pw - 4, pt.x + o.ox));
      const ty = Math.max(stageTop + 4, Math.min(stageBot - ph - 4, pt.y + o.oy));
      const overlaps = placedPinRects.some(
        r => !(tx + pw + 4 < r.x || tx > r.x + r.w + 4 || ty + ph + 4 < r.y || ty > r.y + r.h + 4)
      );
      if (!overlaps) {
        px = tx;
        py = ty;
        break;
      }
    }
    placedPinRects.push({ x: px, y: py, w: pw, h: ph });

    // Thin leader tick from planet dot to pill
    const edgeX = px + pw * 0.5 < pt.x ? px + pw : px;
    const edgeY = py + ph * 0.5;
    ctx.strokeStyle = `${col}cc`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(edgeX, edgeY);
    ctx.stroke();

    // Small glowing target dot
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();

    // Compact badge pill
    drawRoundedRect(ctx, px, py, pw, ph, 3);
    ctx.fillStyle = 'rgba(4, 8, 16, 0.88)';
    ctx.fill();
    ctx.strokeStyle = `${col}bb`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(tagTxt, px + pw * 0.5, py + 11);
    ctx.restore();
  }

  // 3) Option B Corner-Placed Magnified Telephoto Inset Windows (up to 4 — 1 per primary world!)
  const activeInsets = bundle.insets.slice(0, 4);
  if (activeInsets.length > 0) {
    const compactMode = activeInsets.length >= 3;
    const cardW = compactMode ? 232 : 248;
    const cardH = compactMode ? 148 : 158;
    const imgH = compactMode ? 104 : 114;
    const cornerSlots = [
      { id: 'tl', x: stageLeft, y: stageTop + 2, side: 'left' as const },
      { id: 'bl', x: stageLeft, y: stageBot - cardH, side: 'left' as const },
      { id: 'tr', x: stageRight - cardW, y: stageTop + 2, side: 'right' as const },
      { id: 'br', x: stageRight - cardW, y: stageBot - cardH, side: 'right' as const }
    ];
    const anchorPts = bundle.anchors.map(a => toStage(a));
    const insetTargets = activeInsets.map(ins => {
      const targetPt = toStage(ins.sourceUv);
      return {
        ins,
        tx: Math.max(stageLeft + 24, Math.min(stageRight - 24, targetPt.x)),
        ty: Math.max(stageTop + 20, Math.min(stageBot - 20, targetPt.y))
      };
    });

    // Globally optimal assignment of insets to the 4 corners (minimizing frustum length,
    // avoiding covering ANY primary world anchor, and penalizing crossing leader rays!)
    const scoreSlotForTarget = (slot: (typeof cornerSlots)[number], tx: number, ty: number) => {
      const cx = slot.x + cardW * 0.5;
      const cy = slot.y + cardH * 0.5;
      let penalty = 0;
      for (const ap of anchorPts) {
        if (ap.x >= slot.x - 16 && ap.x <= slot.x + cardW + 16 && ap.y >= slot.y - 16 && ap.y <= slot.y + cardH + 16) {
          penalty += 5000;
        }
      }
      // Prefer bottom corners slightly when only 1-2 insets so top title breathes
      const topBias = !compactMode && slot.id.startsWith('t') ? 45 : 0;
      return Math.hypot(cx - tx, cy - ty) + penalty + topBias;
    };

    const segsCross = (
      ax: number, ay: number, bx: number, by: number,
      cx: number, cy: number, dx2: number, dy2: number
    ) => {
      const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
        (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
      return (
        ccw(ax, ay, cx, cy, dx2, dy2) !== ccw(bx, by, cx, cy, dx2, dy2) &&
        ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx2, dy2)
      );
    };

    let bestAssign: number[] = insetTargets.map((_, i) => i);
    let bestTotal = Infinity;
    const perm: number[] = [];
    const usedIdx = new Set<number>();
    const searchPerm = (depth: number, curScore: number) => {
      if (curScore >= bestTotal) return;
      if (depth === insetTargets.length) {
        let crossPen = 0;
        for (let i = 0; i < perm.length; i++) {
          for (let j = i + 1; j < perm.length; j++) {
            const sA = cornerSlots[perm[i]];
            const sB = cornerSlots[perm[j]];
            const tA = insetTargets[i];
            const tB = insetTargets[j];
            if (
              segsCross(
                sA.x + cardW * 0.5, sA.y + cardH * 0.5, tA.tx, tA.ty,
                sB.x + cardW * 0.5, sB.y + cardH * 0.5, tB.tx, tB.ty
              )
            ) {
              crossPen += 900;
            }
          }
        }
        if (curScore + crossPen < bestTotal) {
          bestTotal = curScore + crossPen;
          bestAssign = [...perm];
        }
        return;
      }
      const tgt = insetTargets[depth];
      for (let si = 0; si < cornerSlots.length; si++) {
        if (usedIdx.has(si)) continue;
        usedIdx.add(si);
        perm.push(si);
        searchPerm(depth + 1, curScore + scoreSlotForTarget(cornerSlots[si], tgt.tx, tgt.ty));
        perm.pop();
        usedIdx.delete(si);
      }
    };
    searchPerm(0, 0);

    for (let idx = 0; idx < insetTargets.length; idx++) {
      const { ins, tx, ty } = insetTargets[idx];
      const bestSlot = cornerSlots[bestAssign[idx]];

      const boxX = bestSlot.x;
      const boxY = bestSlot.y;
      const isRight = bestSlot.side === 'right';
      const color = ins.accentHex || '#38bdf8';
      const innerX = isRight ? boxX : boxX + cardW;
      const vpY = boxY + 20;
      const vpMidY = vpY + imgH * 0.5;
      const zHalf = 14;

      ctx.save();
      // Dashed optical frustum rays from zoom reticle to inset image corners
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = `${color}58`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(tx + (isRight ? zHalf : -zHalf), ty - zHalf);
      ctx.lineTo(innerX, vpY + 1);
      ctx.moveTo(tx + (isRight ? zHalf : -zHalf), ty + zHalf);
      ctx.lineTo(innerX, vpY + imgH - 1);
      ctx.stroke();
      ctx.restore();

      // Center zoom rail
      const elbowX = isRight ? innerX - 18 : innerX + 18;
      ctx.strokeStyle = 'rgba(2, 5, 11, 0.78)';
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(innerX, vpMidY);
      ctx.lineTo(elbowX, vpMidY);
      ctx.lineTo(tx + (isRight ? zHalf : -zHalf), ty);
      ctx.stroke();

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(innerX, vpMidY);
      ctx.lineTo(elbowX, vpMidY);
      ctx.lineTo(tx + (isRight ? zHalf : -zHalf), ty);
      ctx.stroke();

      // JWST Hollow Target Reticle Box around the magnified world(s) on the main orbit
      ctx.save();
      ctx.strokeStyle = 'rgba(2, 5, 11, 0.78)';
      ctx.lineWidth = 2.8;
      ctx.strokeRect(tx - zHalf, ty - zHalf, zHalf * 2, zHalf * 2);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = `${color}aa`;
      ctx.lineWidth = 1.0;
      ctx.strokeRect(tx - zHalf, ty - zHalf, zHalf * 2, zHalf * 2);
      ctx.restore();

      // Bright L-corner brackets on zoom box
      const tk = 5.5;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      for (const [cx, cy, sx, sy] of [
        [tx - zHalf, ty - zHalf, 1, 1],
        [tx + zHalf, ty - zHalf, -1, 1],
        [tx - zHalf, ty + zHalf, 1, -1],
        [tx + zHalf, ty + zHalf, -1, -1]
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * tk, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + sy * tk);
        ctx.stroke();
      }

      // Magnified Inset Frame Container
      drawRoundedRect(ctx, boxX, boxY, cardW, cardH, 4);
      ctx.fillStyle = 'rgba(4, 7, 14, 0.94)';
      ctx.fill();
      ctx.strokeStyle = `${color}a8`;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Header bar inside inset frame
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.fillRect(boxX + 1, boxY + 1, cardW - 2, 18);
      ctx.fillStyle = color;
      ctx.fillRect(boxX + 1, boxY + 1, 3, 18);
      ctx.textAlign = 'left';
      ctx.font = `800 8.5px ${mono}`;
      ctx.fillStyle = color;
      ctx.fillText(truncateText(ctx, ins.headerLabel, cardW - 68), boxX + 9, boxY + 13);
      ctx.textAlign = 'right';
      ctx.font = `700 8px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(ins.zoomBadge || 'MAGNIFIED', boxX + cardW - 7, boxY + 13);

      // Zoomed 3D Viewport Image
      const vpX = boxX + 3;
      const vpW = cardW - 6;
      ctx.save();
      ctx.beginPath();
      ctx.rect(vpX, vpY, vpW, imgH);
      ctx.clip();
      ctx.fillStyle = '#02040a';
      ctx.fillRect(vpX, vpY, vpW, imgH);
      const iSrcW = ins.canvas.width || 640;
      const iSrcH = ins.canvas.height || 400;
      const iScale = Math.max(vpW / iSrcW, imgH / iSrcH);
      const iDrawW = iSrcW * iScale;
      const iDrawH = iSrcH * iScale;
      ctx.drawImage(ins.canvas, vpX + (vpW - iDrawW) * 0.5, vpY + (imgH - iDrawH) * 0.5, iDrawW, iDrawH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(vpX + 0.5, vpY + 0.5, vpW - 1, imgH - 1);
      ctx.restore();

      // Inset Footer line
      ctx.textAlign = 'left';
      ctx.font = `700 8.5px ${mono}`;
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(truncateText(ctx, ins.subLabel, cardW - 16), boxX + 8, vpY + imgH + 15);
      ctx.restore();
    }
  }

  // 4) Top-left Mission Header
  drawCepheusMissionPatch(ctx, 59, 57, 25);

  ctx.textAlign = 'left';
  ctx.font = `700 10.5px ${mono}`;
  ctx.fillStyle = '#ff6b81';
  ctx.fillText('C.E.P.H.E.U.S. // MULTI-WORLD TELEMETRY PLATE', 96, 46);

  const memberTagsStr = primaryBodies
    .map(m => (m.displaySuffix || m.displayName || '').trim().toUpperCase())
    .join(' · ');
  const sysUpper = (meta.systemDisplayName || meta.systemName || '').toUpperCase();
  const titleText = `${sysUpper}  (${memberTagsStr})`;
  ctx.font = `800 22px ${sans}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(truncateText(ctx, titleText, wingX - 116), 96, 71);

  const solTxt =
    meta.distanceFromSol !== null && Number.isFinite(meta.distanceFromSol)
      ? `SOL DIST ${Math.round(meta.distanceFromSol).toLocaleString()} LY`
      : 'DEEP SPACE SECTOR';
  const kindLabel =
    bundle.kind === 'double_binary'
      ? 'DOUBLE-BINARY PLANETARY SYSTEM'
      : bundle.kind === 'trinary'
        ? 'TRINARY PLANETARY SYSTEM'
        : bundle.kind === 'double_terra'
          ? 'DOUBLE-TERRAFORMABLE PAIR'
          : 'BINARY PLANETARY PAIR';
  ctx.font = `600 10.5px ${mono}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(
    truncateText(ctx, `SYSTEM: ${sysUpper}   ·   ${solTxt}   ·   ${kindLabel}`, wingX - 116),
    96,
    90
  );

  // 5) Bottom-Left Trait Pills & Mission Footer
  const pillsToShow = meta.analysis.tags.slice(0, 5);
  drawTraitPills(ctx, pillsToShow, 34, botBarY + 6, wingX - 54, mono);

  ctx.font = `600 12px ${sans}`;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(truncateText(ctx, meta.analysis.whyInteresting, wingX - 56), 34, botBarY + 46);

  const scaleBadgeTxt =
    meta.captureScaleMode === 'log'
      ? 'CAPTURE: LOG-KEPLER'
      : meta.captureScaleMode === 'true_au'
        ? 'CAPTURE: TRUE AU'
        : 'CAPTURE: TRUE 1:1 + TELEPHOTO INSETS';
  ctx.font = `600 9.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    `VESSEL ${meta.shipName.toUpperCase()}  //  CMDR ${meta.commanderName.toUpperCase()}   ·   ${scaleBadgeTxt}   ·   TEXTURES BY C.E.P.H.E.U.S.`,
    34,
    botBarY + 74
  );

  // 6) RIGHT TELEMETRY WING (x = 903..1261, Multi-World Dossier!)
  ctx.fillStyle = 'rgba(5, 9, 17, 0.96)';
  ctx.fillRect(wingX, 19, wingW, H - 38);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(wingX + 0.5, 19);
  ctx.lineTo(wingX + 0.5, H - 19);
  ctx.stroke();

  const wx = wingX + 16;
  const ww = wingW - 32; // 326px

  // Top-right Epoch + Discovery badge
  const iso = (meta.timestampIso ?? new Date().toISOString()).replace('T', ' ').slice(0, 19) + 'Z';
  ctx.textAlign = 'left';
  ctx.font = `600 9.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`EPOCH ${iso}`, wx, 42);

  const anyFirstDisc = primaryBodies.some(m => m.firstDiscoveredByCmdr);
  const statusBadge = anyFirstDisc
    ? '★ 1ST DISCOVERY'
    : bundle.kind === 'double_terra'
      ? 'ULTRA-RARE PAIR'
      : 'MULTI-WORLD';
  ctx.font = `700 9.5px ${mono}`;
  const sbW = Math.min(118, ctx.measureText(statusBadge).width + 16);
  drawRoundedRect(ctx, wx + ww - sbW, 28, sbW, 20, 3);
  ctx.fillStyle = anyFirstDisc ? 'rgba(16, 185, 129, 0.22)' : 'rgba(56, 189, 248, 0.18)';
  ctx.fill();
  ctx.strokeStyle = anyFirstDisc ? 'rgba(52, 211, 153, 0.65)' : 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = anyFirstDisc ? '#6ee7b7' : '#7dd3fc';
  ctx.fillText(statusBadge, wx + ww - sbW * 0.5, 41.5);

  // =========================================================================
  // SEC 01 // HIERARCHICAL ORBIT ARCHITECTURE (All Primary Bodies!)
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('01 // MULTI-BODY ORBITAL ARCHITECTURE', wx, 68);

  drawRoundedRect(ctx, wx, 76, ww, 146, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  // Left: Vector Hierarchical Orbit Schematic showing ALL primary bodies!
  const schCx = wx + 92;
  const schCy = 148;
  const maxRBody = Math.max(...primaryBodies.map(m => m.radius ?? EARTH_RADIUS_M), EARTH_RADIUS_M);
  const drawBodyDot = (x: number, y: number, body: BodyRecord, maxDotR: number) => {
    const rRatio = Math.sqrt(Math.max(0.08, (body.radius ?? EARTH_RADIUS_M) / maxRBody));
    const dotR = Math.max(4.5, Math.min(maxDotR, maxDotR * rRatio));
    const col = getPlanetColor(body.subType);
    const bodyHasRing = (body.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
    const mCnt = bundle.moonCountsByBodyId[body.bodyId] ?? 0;

    // Subtle dashed moon-halo if this world hosts moons
    if (mCnt > 0) {
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.arc(x, y, dotR + 5.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
    if (bodyHasRing) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y, dotR * 1.85, dotR * 0.55, -0.32, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(x, y, dotR, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const lbl = (body.displaySuffix || body.displayName || '?').trim().toUpperCase();
    ctx.textAlign = 'center';
    ctx.font = `800 8.5px ${mono}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(lbl, x, y + dotR + 12);
  };

  const drawBaryCross = (x: number, y: number, col = '#fbbf24') => {
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 3.5, y);
    ctx.lineTo(x + 3.5, y);
    ctx.moveTo(x, y - 3.5);
    ctx.lineTo(x, y + 3.5);
    ctx.stroke();
  };

  if (bundle.kind === 'double_terra') {
    // Host planet centered + Terraformable moon(s) on dashed satellite orbit(s)
    const host = primaryBodies[0];
    const moons = primaryBodies.slice(1);
    drawBodyDot(schCx - 6, schCy, host, 15);
    moons.forEach((m, idx) => {
      const orbR = 38 + idx * 14;
      ctx.beginPath();
      ctx.ellipse(schCx - 6, schCy, orbR, orbR * 0.72, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      const ang = -0.45 + idx * 2.2;
      drawBodyDot(schCx - 6 + Math.cos(ang) * orbR, schCy + Math.sin(ang) * orbR * 0.72, m, 9);
    });
  } else if (bundle.kind === 'double_binary' && bundle.barycenterPairs.length >= 2) {
    // Outer shared orbit + two nested sub-binary orbits on opposite sides
    ctx.beginPath();
    ctx.ellipse(schCx, schCy, 56, 36, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    drawBaryCross(schCx, schCy);

    const byId = new Map(primaryBodies.map(m => [m.bodyId, m]));
    const centers = [
      { x: schCx - 48, y: schCy - 10 },
      { x: schCx + 48, y: schCy + 10 }
    ];
    bundle.barycenterPairs.slice(0, 2).forEach(([idA, idB], pIdx) => {
      const c = centers[pIdx];
      ctx.save();
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.arc(c.x, c.y, 17, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
      drawBaryCross(c.x, c.y, '#38bdf8');
      const bA = byId.get(idA);
      const bB = byId.get(idB);
      if (bA) drawBodyDot(c.x - 14, c.y - 6, bA, 8.5);
      if (bB) drawBodyDot(c.x + 14, c.y + 6, bB, 8.5);
    });
  } else if (bundle.kind === 'trinary' && bundle.barycenterPairs.length >= 1) {
    // Outer hierarchical orbit with Solo World on one side & Nested Sub-Binary Pair on the other!
    const [pairA, pairB] = bundle.barycenterPairs[0];
    const pairSet = new Set([pairA, pairB]);
    const solo = primaryBodies.find(m => !pairSet.has(m.bodyId)) ?? primaryBodies[0];
    const pA = primaryBodies.find(m => m.bodyId === pairA) ?? primaryBodies[1];
    const pB = primaryBodies.find(m => m.bodyId === pairB) ?? primaryBodies[2];

    // Outer orbit ellipse (red hierarchical ring)
    ctx.beginPath();
    ctx.ellipse(schCx + 4, schCy, 52, 34, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    drawBaryCross(schCx + 14, schCy);

    // Solo (dominant) world near inner focus
    if (solo) drawBodyDot(schCx + 28, schCy + 3, solo, 13.5);

    // Nested sub-binary pair on opposite outer limb
    const subCx = schCx - 46;
    const subCy = schCy - 10;
    ctx.save();
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.arc(subCx, subCy, 19, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
    drawBaryCross(subCx, subCy, '#38bdf8');
    if (pA) drawBodyDot(subCx - 16, subCy - 8, pA, 8.5);
    if (pB) drawBodyDot(subCx + 16, subCy + 8, pB, 8.5);
  } else {
    // Binary Pair (A + B orbiting shared barycenter)
    ctx.beginPath();
    ctx.ellipse(schCx, schCy, 52, 34, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    drawBaryCross(schCx, schCy);
    if (primaryBodies[0]) drawBodyDot(schCx - 38, schCy - 10, primaryBodies[0], 13);
    if (primaryBodies[1]) drawBodyDot(schCx + 38, schCy + 10, primaryBodies[1], 11);
  }

  // Right side of Sec 01: Group Orbital Metrics
  const maxSmaM = Math.max(...primaryBodies.map(m => m.semiMajorAxis ?? 0));
  const maxPerS = Math.max(...primaryBodies.map(m => Math.abs(m.orbitalPeriod ?? 0)));
  const maxEcc = Math.max(...primaryBodies.map(m => m.eccentricity ?? 0));
  const smaTxt =
    maxSmaM > AU_METERS * 0.25
      ? `${(maxSmaM / AU_METERS).toFixed(2)} AU`
      : maxSmaM > 0
        ? `${Math.round(maxSmaM / 1000).toLocaleString()} km`
        : '—';

  const schRows: [string, string, string][] = [
    ['TOPOLOGY', bundle.architectureLabel, '#fbbf24'],
    ['PRIMARY', `${primaryBodies.length} WORLDS`, '#ffffff'],
    ['MAX SMA', smaTxt, '#e2e8f0'],
    ['PERIOD', maxPerS > 0 ? formatDurationShort(maxPerS) : '—', '#7dd3fc'],
    ['MAX ECC', `e = ${maxEcc.toFixed(3)}`, maxEcc >= 0.35 ? '#fbbf24' : '#cbd5e1']
  ];
  const srX = wx + 184;
  const srR = wx + ww - 10;
  schRows.forEach(([k, v, col], idx) => {
    const ry = 98 + idx * 22;
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, srX, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 9px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(truncateText(ctx, v, srR - srX - 48), srR, ry);
  });

  // =========================================================================
  // SEC 02 // MEMBER WORLD PROFILES (All Primary Bodies + Moon Counts!)
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`02 // MEMBER WORLD PROFILES (${primaryBodies.length})`, wx, 240);

  const profTop = 248;
  const profTotalH = 304;
  const cardGap = 7;
  const cardH = Math.floor((profTotalH - cardGap * (primaryBodies.length - 1)) / primaryBodies.length);

  primaryBodies.forEach((mb, idx) => {
    const cy = profTop + idx * (cardH + cardGap);
    const accent = getPlanetColor(mb.subType);
    const mCount = bundle.moonCountsByBodyId[mb.bodyId] ?? 0;
    const mHasRing = (mb.rings ?? []).some(r => !/\bbelt\b/i.test(r.name));
    const mTerra = !!mb.terraformState && mb.terraformState.toLowerCase() !== 'not terraformable';
    const shortTag = (mb.displaySuffix || mb.displayName || '?').trim().toUpperCase();
    const shortType = shortenWorldSubType(mb.subType);

    drawRoundedRect(ctx, wx, cy, ww, cardH, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Left planet-color accent stripe
    ctx.fillStyle = accent;
    ctx.fillRect(wx + 1, cy + 4, 3, cardH - 8);

    // Header row: Planet dot + ID · Subtype on left; Moon Count pill on right
    ctx.beginPath();
    ctx.arc(wx + 14, cy + 15, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    const moonPill = mCount === 1 ? '1 MOON' : `${mCount} MOONS`;
    ctx.font = `700 8.5px ${mono}`;
    const mpW = ctx.measureText(moonPill).width + 12;
    drawRoundedRect(ctx, wx + ww - mpW - 8, cy + 6, mpW, 17, 3);
    ctx.fillStyle = mCount > 0 ? 'rgba(56, 189, 248, 0.18)' : 'rgba(148, 163, 184, 0.10)';
    ctx.fill();
    ctx.strokeStyle = mCount > 0 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = mCount > 0 ? '#7dd3fc' : '#94a3b8';
    ctx.fillText(moonPill, wx + ww - mpW * 0.5 - 8, cy + 17.5);

    ctx.textAlign = 'left';
    ctx.font = `800 10px ${mono}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(
      truncateText(ctx, `${shortTag} · ${shortType}`, ww - mpW - 36),
      wx + 24,
      cy + 18.5
    );

    // Telemetry grid inside card
    const radKm = mb.radius ? `${Math.round(mb.radius / 1000).toLocaleString()} km` : '—';
    const radE = mb.radius ? `${(mb.radius / EARTH_RADIUS_M).toFixed(2)} R⊕` : '';
    const massTxt =
      mb.mass !== null && mb.mass !== undefined
        ? mb.mass >= 100
          ? `${mb.mass.toFixed(0)} M⊕`
          : mb.mass >= 1
            ? `${mb.mass.toFixed(2)} M⊕`
            : `${mb.mass.toFixed(3)} M⊕`
        : '—';
    const tempTxt = mb.surfaceTemperature ? `${Math.round(mb.surfaceTemperature).toLocaleString()} K` : '—';
    const gravTxt = mb.surfaceGravity ? `${(mb.surfaceGravity / 9.80665).toFixed(2)} G` : '—';

    const row1Y = cy + (cardH >= 92 ? 39 : 34);
    const col1X = wx + 12;
    const col2X = wx + 172;
    ctx.font = `600 8.8px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('RAD', col1X, row1Y);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`${radKm}${radE ? ` (${radE})` : ''}`, col1X + 28, row1Y);

    ctx.fillStyle = '#94a3b8';
    ctx.fillText('MASS', col2X, row1Y);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(massTxt, col2X + 34, row1Y);

    const row2Y = row1Y + (cardH >= 92 ? 17 : 15);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('TMP', col1X, row2Y);
    ctx.fillStyle = (mb.surfaceTemperature ?? 0) >= 1200 ? '#fbbf24' : '#f8fafc';
    ctx.fillText(tempTxt, col1X + 28, row2Y);

    ctx.fillStyle = '#94a3b8';
    ctx.fillText('GRAV', col2X, row2Y);
    ctx.fillStyle = (mb.surfaceGravity ?? 0) / 9.80665 >= 3.0 ? '#fb7185' : '#f8fafc';
    ctx.fillText(gravTxt, col2X + 34, row2Y);

    // Extra detail / trait line when card height permits (2–3 world layouts)
    if (cardH >= 84) {
      const row3Y = row2Y + 18;
      const flags: string[] = [];
      if (mTerra) flags.push('TERRAFORMABLE');
      if (mHasRing) flags.push('RINGED');
      if (mb.landable) flags.push('LANDABLE');
      if (mb.tidalLock) flags.push('TIDAL LOCK');
      const atmoShort = (mb.atmosphere || '').replace(/ atmosphere$/i, '').trim();
      const line3 =
        flags.length > 0
          ? flags.join(' · ')
          : atmoShort
            ? `ATMO: ${atmoShort.toUpperCase()}`
            : 'AIRLESS VACUUM';
      ctx.font = `700 8.5px ${mono}`;
      ctx.fillStyle = mTerra ? '#34d399' : mHasRing ? '#fbbf24' : mb.landable ? '#38bdf8' : '#94a3b8';
      ctx.fillText(truncateText(ctx, line3, ww - 24), col1X, row3Y);
    }

    // Even richer 4th line for 2-world layouts (Binary Pair / Double-Terraformable Pair)
    if (cardH >= 120) {
      const row4Y = row2Y + 36;
      const perS = mb.orbitalPeriod ? formatDurationShort(Math.abs(mb.orbitalPeriod)) : '—';
      const rotS = mb.rotationPeriod ? formatDurationShort(Math.abs(mb.rotationPeriod)) : '—';
      const bVal = mb.estimatedCurrentValue || mb.estimatedFssValue || 0;
      const valS = bVal > 0 ? formatCredits(bVal) : '—';
      ctx.font = `600 8.5px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`ORB ${perS}  ·  ROT ${rotS}  ·  EST ${valS}`, col1X, row4Y);
    }
  });

  // =========================================================================
  // SEC 03 // SYSTEM & SURVEY SUMMARY
  // =========================================================================
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('03 // GROUP SATELLITE & SURVEY SUMMARY', wx, 570);

  drawRoundedRect(ctx, wx, 578, ww, 118, 4);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();

  const totalMoons = primaryBodies.reduce((s, m) => s + (bundle.moonCountsByBodyId[m.bodyId] ?? 0), 0);
  const totalValue = primaryBodies.reduce(
    (s, m) => s + (m.estimatedCurrentValue || m.estimatedFssValue || 0),
    0
  );
  const { hostStar, lumSolar } = findHostStarAndInsolation(b, meta.allBodies);
  const parentStarTxt = hostStar
    ? `${hostStar.subType ?? 'Star'}${hostStar.starSubclass ?? ''} ${hostStar.luminosity ?? ''}${lumSolar !== null ? ` (${lumSolar >= 10 ? Math.round(lumSolar) : lumSolar.toFixed(2)} L☉)` : ''}`.trim()
    : 'UNKNOWN HOST';

  ctx.textAlign = 'left';
  ctx.font = `600 8.8px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('COMBINED SATELLITES IN GROUP', wx + 14, 596);
  ctx.font = `800 17px ${mono}`;
  ctx.fillStyle = totalMoons > 0 ? '#fbbf24' : '#94a3b8';
  ctx.fillText(totalMoons === 1 ? '1 MOON' : `${totalMoons} MOONS`, wx + 14, 617);

  if (totalValue > 0) {
    ctx.textAlign = 'right';
    ctx.font = `600 8.8px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('GROUP EST. VALUE', wx + ww - 14, 596);
    ctx.font = `800 14px ${mono}`;
    ctx.fillStyle = '#34d399';
    ctx.fillText(formatCredits(totalValue), wx + ww - 14, 617);
  }

  const ringedCnt = primaryBodies.filter(m => (m.rings ?? []).some(r => !/\bbelt\b/i.test(r.name))).length;
  const terraCnt = primaryBodies.filter(m => !!m.terraformState && m.terraformState.toLowerCase() !== 'not terraformable').length;
  const landCnt = primaryBodies.filter(m => m.landable).length;
  const highlightParts: string[] = [];
  if (terraCnt > 0) highlightParts.push(`${terraCnt} TERRA`);
  if (ringedCnt > 0) highlightParts.push(`${ringedCnt} RINGED`);
  if (landCnt > 0) highlightParts.push(`${landCnt} LANDABLE`);
  const highlightTxt = highlightParts.length > 0 ? highlightParts.join(' · ') : `${primaryBodies.length} CO-ORBITAL WORLDS`;

  const sumRows: [string, string, string][] = [
    ['ARRIVAL DIST', b.distanceFromArrivalLS !== null ? `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls` : '—', '#ffffff'],
    ['PARENT STAR', parentStarTxt.slice(0, 24), '#fef08a'],
    ['HIGHLIGHTS', highlightTxt.slice(0, 26), '#7dd3fc']
  ];
  sumRows.forEach(([k, v, col], idx) => {
    const vy = 640 + idx * 17;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, wx + 14, vy);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, wx + ww - 14, vy);
  });

  // 7) Outer optical calibration frame + film-edge credit
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18.5, 18.5, W - 37, H - 37);

  ctx.textAlign = 'right';
  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.fillText('C.E.P.H.E.U.S.  ·  BY 404NYANFOUND', W - 20, H - 5.5);
  ctx.textAlign = 'left';
}


function renderRingHotspotBlueprintPlate(
  ctx: CanvasRenderingContext2D,
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata,
  W: number,
  H: number
) {
  const mono = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  const sans = '"Inter", "Segoe UI", system-ui, sans-serif';
  const b = meta.body;
  const subLow = (b.subType ?? '').toLowerCase();
  const isGiant = subLow.includes('gas giant') || subLow.includes('water giant');
  const isTerra = !!b.terraformState && b.terraformState.toLowerCase() !== 'not terraformable';

  const trueRings = (b.rings ?? []).filter(r => !/\bbelt\b/i.test(r.name));
  const cleanRingClass = (rc: string) =>
    (rc || '')
      .replace(/^eRingClass_/i, '')
      .replace(/^Metalic$/i, 'Metallic')
      .replace(/^MetalRich$/i, 'Metal-Rich')
      .toUpperCase();
  const shortRingLabel = (name: string, idx: number) => {
    const m = name.match(/([A-Z])\s+Ring$/i);
    return m ? `${m[1].toUpperCase()} RING` : `RING ${idx + 1}`;
  };

  // Aggregate discovered hotspots across all true rings (sorted by rarity then count)
  const isTritiumSig = (s: string) => s.toLowerCase().includes('tritium');
  const isHighValSig = (s: string) => {
    const l = s.toLowerCase();
    return (
      l.includes('platinum') ||
      l.includes('painite') ||
      l.includes('opal') ||
      l.includes('diamond') ||
      l.includes('musgravite') ||
      l.includes('monazite') ||
      l.includes('alexandrite') ||
      l.includes('rhodplumsite') ||
      l.includes('serendibite') ||
      l.includes('benitoite') ||
      l.includes('grandidierite')
    );
  };
  const hotspotStyle = (sig: string, loc: string): { stroke: string; fill: string; text: string; hex: string } => {
    const spec = getMineralVisualSpec(sig, loc);
    return { stroke: spec.borderRgba, fill: spec.fillRgba, text: spec.textHex, hex: spec.hex };
  };

  const mergedHotspots = new Map<string, { signalType: string; localizedName: string; count: number }>();
  let mappedRingCount = 0;
  for (const rg of trueRings) {
    if (rg.isMapped) mappedRingCount++;
    for (const hs of rg.hotspots ?? []) {
      const key = hs.signalType.toLowerCase();
      const prev = mergedHotspots.get(key);
      if (prev) prev.count += hs.count;
      else mergedHotspots.set(key, { ...hs });
    }
  }
  const allHotspots = Array.from(mergedHotspots.values()).sort((a, c2) => {
    const score = (x: { signalType: string; localizedName: string; count: number }) =>
      (isTritiumSig(`${x.signalType} ${x.localizedName}`) ? 1000 : isHighValSig(`${x.signalType} ${x.localizedName}`) ? 500 : 0) + x.count;
    return score(c2) - score(a);
  });
  const totalHotspotCount = allHotspots.reduce((sum, h) => sum + h.count, 0);
  const hasTritium = allHotspots.some(h => isTritiumSig(`${h.signalType} ${h.localizedName}`));

  // Physics computations
  const comp = parseComposition(b.compositionJson);
  const gases = parseGasMap(b.atmosphereCompositionJson);
  const earthRadii = b.radius && b.radius > 0 ? b.radius / EARTH_RADIUS_M : 1;
  const vEsc = computeEscapeVelocityKms(b);
  const oblate = computeHydrostaticOblateness(b);
  const tiltDeg = computeObliquityDeg(b.axialTilt);
  const densityGcm3 =
    b.mass && b.mass > 0 && b.radius && b.radius > 0
      ? (b.mass * EARTH_MASS_KG) / ((4 / 3) * Math.PI * Math.pow(b.radius, 3)) / 1000
      : null;
  const { hostStar, lumSolar, insolationEarth, heliocentricAu } = findHostStarAndInsolation(b, meta.allBodies);
  const thermo = computeBodyThermodynamics(b, insolationEarth);
  const moonCount = meta.analysis.moonCount;

  // 1) Deep blueprint navy canvas + centered WebGL 3D render of ringed planet & glowing hotspots
  ctx.fillStyle = '#03060c';
  ctx.fillRect(0, 0, W, H);

  const stageTop = 87;
  const stageBot = 534;
  const stageH = stageBot - stageTop; // 447px
  const stageMidY = stageTop + stageH * 0.5; // 310.5

  const srcW = webglCanvas.width || W;
  const srcH = webglCanvas.height || H;
  const scale = Math.max(W / srcW, stageH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (W - drawW) * 0.5;
  const dy = stageMidY - drawH * 0.5;

  ctx.save();
  ctx.beginPath();
  ctx.rect(25, stageTop, W - 50, stageH);
  ctx.clip();
  ctx.drawImage(webglCanvas, dx, dy, drawW, drawH);

  // Subtle Option B astrometric drafting grid around outer margins (keeps center planet crisp)
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.065)';
  ctx.lineWidth = 1;
  for (let gx = 25; gx <= W - 25; gx += 32) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, stageTop);
    ctx.lineTo(gx + 0.5, stageBot);
    ctx.stroke();
  }
  for (let gy = stageTop; gy <= stageBot; gy += 32) {
    ctx.beginPath();
    ctx.moveTo(25, gy + 0.5);
    ctx.lineTo(W - 25, gy + 0.5);
    ctx.stroke();
  }

  // Subtle azimuthal measurement reticle circle centered on the ringed world
  ctx.save();
  ctx.setLineDash([4, 6]);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(W * 0.5, stageMidY, 184, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Gentle side edge vignettes so Option B vector leader labels pop effortlessly
  const leftScrim = ctx.createLinearGradient(25, 0, 410, 0);
  leftScrim.addColorStop(0, 'rgba(3, 6, 12, 0.82)');
  leftScrim.addColorStop(1, 'rgba(3, 6, 12, 0)');
  ctx.fillStyle = leftScrim;
  ctx.fillRect(25, stageTop, 385, stageH);

  const rightScrim = ctx.createLinearGradient(W - 410, 0, W - 25, 0);
  rightScrim.addColorStop(0, 'rgba(3, 6, 12, 0)');
  rightScrim.addColorStop(1, 'rgba(3, 6, 12, 0.82)');
  ctx.fillStyle = rightScrim;
  ctx.fillRect(W - 410, stageTop, 385, stageH);
  ctx.restore();

  // 2) Option B Outer Double Blueprint Frame
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18.5, 18.5, W - 37, H - 37);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.strokeRect(24.5, 24.5, W - 49, H - 49);

  // 3) Top Blueprint Header Bar (y = 25..87)
  ctx.fillStyle = 'rgba(6, 11, 20, 0.92)';
  ctx.fillRect(25, 25, W - 50, 62);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
  ctx.beginPath();
  ctx.moveTo(25, 87.5);
  ctx.lineTo(W - 25, 87.5);
  ctx.stroke();

  drawCepheusMissionPatch(ctx, 35, 32, 48);

  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('PLANETARY RING RESOURCE SURVEY BLUEPRINT // DWG NO. CEPHEUS-RING', 94, 46);

  const titleStr = `${(b.displayName || b.name).toUpperCase()} — ${(b.subType || b.category).toUpperCase()}`;
  ctx.font = `800 21px ${sans}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(truncateText(ctx, titleStr, 800), 94, 72);

  const ts = (meta.timestampIso ? new Date(meta.timestampIso) : new Date())
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19) + 'Z';
  ctx.textAlign = 'right';
  ctx.font = `600 10px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`EPOCH ${ts}`, W - 40, 46);

  const statusHighlight = hasTritium
    ? `◆ TRITIUM CARRIER FUEL · ${totalHotspotCount} HOTSPOT${totalHotspotCount === 1 ? '' : 'S'}`
    : totalHotspotCount > 0
      ? `${b.firstDiscoveredByCmdr ? '★ 1ST DISCOVERY · ' : ''}${totalHotspotCount} RING HOTSPOT${totalHotspotCount === 1 ? '' : 'S'} MAPPED`
      : mappedRingCount > 0
        ? `${b.firstDiscoveredByCmdr ? '★ 1ST DISCOVERY · ' : ''}RING DSS COMPLETE · NO HOTSPOTS`
        : `${b.firstDiscoveredByCmdr ? '★ 1ST DISCOVERY · ' : ''}${trueRings.length} RING BAND${trueRings.length === 1 ? '' : 'S'} CATALOGED`;
  ctx.font = `700 10.5px ${mono}`;
  ctx.fillStyle = hasTritium ? '#22d3ee' : totalHotspotCount > 0 ? '#fde68a' : '#6ee7b7';
  ctx.fillText(statusHighlight, W - 40, 69);

  // 4) Option B Procedurally Projected 3D Vector Leader Callouts inside Center Viewport (y = 87..534)
  const anchors = meta.ringBlueprintAnchors ?? null;
  const toPlate = (pt: { u: number; v: number }) => ({
    x: dx + pt.u * drawW,
    y: dy + pt.v * drawH
  });
  const clampToStage = (p: { x: number; y: number }) => ({
    x: Math.max(46, Math.min(W - 46, p.x)),
    y: Math.max(stageTop + 14, Math.min(stageBot - 14, p.y))
  });
  const cleanReserves = (b.reserveLevel || 'Pristine')
    .replace(/Resources$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toUpperCase();

  // Subtle projected 3D spin-axis line straight through the planet's real North/South poles!
  if (anchors) {
    const np = toPlate(anchors.northPole);
    const sp = toPlate(anchors.southPole);
    const axisDx = np.x - sp.x;
    const axisDy = np.y - sp.y;
    const axisLen = Math.hypot(axisDx, axisDy);
    if (axisLen > 8) {
      const ux = axisDx / axisLen;
      const uy = axisDy / axisLen;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.50)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(np.x + ux * 16, np.y + uy * 16);
      ctx.lineTo(sp.x - ux * 16, sp.y - uy * 16);
      ctx.stroke();
      ctx.restore();
    }
  }

  const drawMultiBranchLeader = (
    targets: { x: number; y: number; tag?: string }[],
    elbowX: number,
    elbowY: number,
    endX: number,
    color: string,
    title: string,
    sub: string,
    alignRight: boolean
  ) => {
    if (targets.length === 0) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;

    // Horizontal label rail
    ctx.beginPath();
    ctx.moveTo(elbowX, elbowY);
    ctx.lineTo(endX, elbowY);
    ctx.stroke();

    // Branch cleanly from the elbow to every projected 3D target anchor
    for (const t of targets) {
      ctx.beginPath();
      ctx.moveTo(elbowX, elbowY);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();

      // Target reticle ring + dot
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6.2, 0, Math.PI * 2);
      ctx.stroke();

      if (t.tag) {
        ctx.font = `700 8.5px ${mono}`;
        ctx.textAlign = alignRight ? 'left' : 'right';
        ctx.fillStyle = color;
        ctx.fillText(t.tag, t.x + (alignRight ? 9 : -9), t.y + 3);
      }
    }

    ctx.textAlign = alignRight ? 'right' : 'left';
    ctx.font = `700 10px ${mono}`;
    ctx.fillStyle = color;
    ctx.fillText(truncateText(ctx, title, 360), endX, elbowY - 7);
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(truncateText(ctx, sub, 360), endX, elbowY + 13);
    ctx.restore();
  };

  // Callout 1 (Top-Left, Amber): Projected 3D North Pole & Spin Axis
  const rotLabel = b.tidalLock ? 'TIDALLY LOCKED' : formatDurationShort(b.rotationPeriod);
  const stateLabel = isTerra ? 'TERRAFORMABLE' : b.landable ? 'LANDABLE' : isGiant ? 'GAS GIANT' : 'ORBITAL';
  const poleAnchor = anchors
    ? (() => {
        const np = toPlate(anchors.northPole);
        const pc = toPlate(anchors.planetCenter);
        const vx = np.x - pc.x;
        const vy = np.y - pc.y;
        const vl = Math.max(1, Math.hypot(vx, vy));
        return clampToStage({ x: np.x + (vx / vl) * 14, y: np.y + (vy / vl) * 14 });
      })()
    : { x: 634, y: 245 };
  drawMultiBranchLeader(
    [poleAnchor],
    Math.min(430, poleAnchor.x - 65),
    128,
    46,
    '#fbbf24',
    `SPIN AXIS · TILT ${tiltDeg.toFixed(1)}°${oblate >= 0.01 ? ` · OBLATE f=${oblate.toFixed(3)}` : ''}`,
    `ROT ${rotLabel} · ${b.surfaceTemperature ? `${Math.round(b.surfaceTemperature).toLocaleString()} K` : '—'} · ${stateLabel}`,
    false
  );

  // Callout 2 (Top-Right, Cyan): Forked Multi-Branch Leader directly to EACH 3D Ring Band (A Ring, B Ring...)!
  const minInKm = trueRings.length > 0 ? Math.round(Math.min(...trueRings.map(r => r.innerRad || 0)) / 1000) : 0;
  const maxOutKm = trueRings.length > 0 ? Math.round(Math.max(...trueRings.map(r => r.outerRad || 0)) / 1000) : 0;
  const ringTypesSummary = trueRings.slice(0, 2).map((r, i) => `${shortRingLabel(r.name, i)} (${cleanRingClass(r.ringClass)})`).join(' · ');
  const ringTargets =
    anchors && anchors.ringBands.length > 0
      ? anchors.ringBands.slice(0, 3).map(rb => {
          const p = clampToStage(toPlate(rb));
          return { x: p.x, y: p.y, tag: anchors.ringBands.length > 1 ? rb.label : undefined };
        })
      : [{ x: 765, y: 245 }];
  const ringElbowX = Math.max(855, Math.min(935, Math.max(...ringTargets.map(t => t.x)) + 52));
  drawMultiBranchLeader(
    ringTargets,
    ringElbowX,
    128,
    W - 46,
    '#38bdf8',
    `PLANETARY RING SYSTEM · ${trueRings.length} BAND${trueRings.length === 1 ? '' : 'S'}`,
    `${ringTypesSummary || 'RINGED'}${maxOutKm > 0 ? ` · ${minInKm.toLocaleString()}–${maxOutKm.toLocaleString()} KM` : ''}`,
    true
  );

  // Callout 3 (Bottom-Left, Cyan/Gold): Projected directly onto ACTUAL 3D Glowing Mineral Hotspot(s)!
  const hsHeadline =
    totalHotspotCount > 0
      ? `MINERAL HOTSPOTS · ${totalHotspotCount} SIGNATURE${totalHotspotCount === 1 ? '' : 'S'} MAPPED`
      : mappedRingCount > 0
        ? 'RING DSS SURVEY · NO MINERAL HOTSPOTS'
        : 'RING DSS PENDING · PROBE RING FOR HOTSPOTS';
  const hsSub =
    allHotspots.length > 0
      ? allHotspots.slice(0, 3).map(h => `${(h.localizedName || h.signalType).toUpperCase()} ×${h.count}`).join(' · ')
      : `RESERVES: ${cleanReserves} · READY FOR DSS PROBE`;

  let hsTargets: { x: number; y: number; tag?: string }[] = [{ x: 492, y: 376 }];
  if (anchors && anchors.hotspots.length > 0) {
    const pc = toPlate(anchors.planetCenter);
    const np = toPlate(anchors.northPole);
    const planetScreenR = Math.max(18, Math.hypot(np.x - pc.x, np.y - pc.y));

    // Distance from point C to line segment A-B (prevents hotspot leader lines from cutting across the planet globe!)
    const segDistToPlanet = (ax: number, ay: number, bx: number, by: number) => {
      const abx = bx - ax;
      const aby = by - ay;
      const lenSq = abx * abx + aby * aby;
      if (lenSq < 1e-4) return Math.hypot(pc.x - ax, pc.y - ay);
      const t = Math.max(0, Math.min(1, ((pc.x - ax) * abx + (pc.y - ay) * aby) / lenSq));
      return Math.hypot(pc.x - (ax + t * abx), pc.y - (ay + t * aby));
    };

    // Reject hotspots occluded behind or overlapping the planet disc, preferring clear unobstructed lower-left hotspots!
    const allInStage = anchors.hotspots
      .map(h => ({ ...h, pt: toPlate(h) }))
      .filter(h => h.pt.x >= 52 && h.pt.x <= W - 52 && h.pt.y >= stageTop + 18 && h.pt.y <= stageBot - 18);
    const unoccluded = allInStage.filter(h => Math.hypot(h.pt.x - pc.x, h.pt.y - pc.y) >= planetScreenR * 1.28);
    const pool = unoccluded.length > 0 ? unoccluded : allInStage;
    const projHs = pool.sort((a, c2) => {
      const score = (q: { pt: { x: number; y: number } }) => {
        const elbowGuessX = Math.max(335, Math.min(435, q.pt.x - 42));
        const crossesPlanet = segDistToPlanet(elbowGuessX, 474, q.pt.x, q.pt.y) < planetScreenR * 1.22 ? 620 : 0;
        const rightHalfPenalty = q.pt.x > W * 0.58 ? 220 : 0;
        return Math.hypot(q.pt.x - 420, q.pt.y - 430) + crossesPlanet + rightHalfPenalty;
      };
      return score(a) - score(c2);
    });
    if (projHs.length > 0) {
      const first = projHs[0];
      hsTargets = [{ x: first.pt.x, y: first.pt.y }];
      const second = projHs.find(
        h =>
          h !== first &&
          h.pt.x < W * 0.56 &&
          Math.hypot(h.pt.x - first.pt.x, h.pt.y - first.pt.y) >= 34 &&
          segDistToPlanet(Math.max(335, Math.min(435, Math.min(first.pt.x, h.pt.x) - 42)), 474, h.pt.x, h.pt.y) >= planetScreenR * 1.22
      );
      if (second) {
        hsTargets.push({ x: second.pt.x, y: second.pt.y });
      }
    }
  }
  const hsColor =
    allHotspots.length > 0
      ? getMineralVisualSpec(allHotspots[0].signalType, allHotspots[0].localizedName).hex
      : '#94a3b8';
  const hsElbowX = Math.max(335, Math.min(435, Math.min(...hsTargets.map(t => t.x)) - 42));
  drawMultiBranchLeader(
    hsTargets,
    hsElbowX,
    474,
    46,
    hsColor,
    hsHeadline,
    hsSub,
    false
  );

  // Callout 4 (Bottom-Right, Emerald): Projected directly onto the Planet's Lower-Right Limb!
  const gasPairs = Object.entries(gases)
    .filter(([, p]) => p > 0.5)
    .sort((a, c2) => c2[1] - a[1])
    .slice(0, 2)
    .map(([g, p]) => `${getGasVisualMeta(g).formula} ${p.toFixed(0)}%`)
    .join(' / ');
  const pAtm = b.surfacePressure && b.surfacePressure > 0 ? formatPressureSi(b.surfacePressure) : 'VACUUM';
  const limbAnchor = anchors
    ? clampToStage(toPlate(anchors.lowerRightLimb))
    : { x: 675, y: 345 };
  drawMultiBranchLeader(
    [limbAnchor],
    Math.max(820, limbAnchor.x + 85),
    474,
    W - 46,
    '#34d399',
    moonCount > 0
      ? `ORBITAL SYSTEM · ${moonCount} SATELLITE${moonCount === 1 ? '' : 'S'} · ${pAtm}`
      : `ATMOSPHERE & FLUX · ${pAtm}`,
    `${gasPairs || (b.atmosphereType || 'NO ATMOSPHERE').toUpperCase()}${insolationEarth !== null ? ` · ${insolationEarth >= 10 ? insolationEarth.toFixed(1) : insolationEarth.toFixed(2)} S⊕` : ''}`,
    true
  );

  // =========================================================================
  // 4B) SCIENTIFIC TELEMETRY SIDE CARDS (floating cleanly in open drafting margins y=170..432)
  // =========================================================================
  const drawBpCard = (x: number, y: number, w: number, h: number, title: string) => {
    drawRoundedRect(ctx, x, y, w, h, 4);
    ctx.fillStyle = 'rgba(5, 9, 17, 0.84)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(title, x + 10, y + 14);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(x + 10, y + 19.5);
    ctx.lineTo(x + w - 10, y + 19.5);
    ctx.stroke();
  };

  // --- LEFT CARD 1: ATMOSPHERE & THERMAL BALANCE (x=42..300, y=170..294) ---
  const lwX = 42;
  const lwW = 256;
  drawBpCard(lwX, 170, lwW, 122, '01 // ATMOSPHERE & THERMAL');

  const gasEntries = Object.entries(gases)
    .filter(([, p]) => p > 0.1)
    .sort((a, c2) => c2[1] - a[1]);
  const gBarX = lwX + 10;
  const gBarW = lwW - 20;
  const gBarY = 196;
  if (gasEntries.length > 0) {
    let gx = gBarX;
    for (const [gName, pct] of gasEntries) {
      const gw = Math.max(2, (pct / 100) * gBarW);
      ctx.fillStyle = getGasVisualMeta(gName).color;
      ctx.fillRect(gx, gBarY, Math.min(gBarX + gBarW - gx, gw), 8);
      gx += gw;
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.strokeRect(gBarX + 0.5, gBarY + 0.5, gBarW - 1, 7);

    let lx = gBarX;
    ctx.font = `700 8.5px ${mono}`;
    for (const [gName, pct] of gasEntries.slice(0, 3)) {
      const gm = getGasVisualMeta(gName);
      const txt = `${gm.formula} ${pct.toFixed(0)}%`;
      if (lx + ctx.measureText(txt).width > gBarX + gBarW - 50) break;
      ctx.textAlign = 'left';
      ctx.fillStyle = gm.color;
      ctx.fillText(txt, lx, gBarY + 19);
      lx += ctx.measureText(txt).width + 8;
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      b.surfacePressure && b.surfacePressure > 0
        ? formatPressureSi(b.surfacePressure)
        : 'TRACE',
      gBarX + gBarW,
      gBarY + 19
    );
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(gBarX, gBarY, gBarW, 8);
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(truncateText(ctx, (b.atmosphere || 'AIRLESS VACUUM').toUpperCase(), gBarW), gBarX, gBarY + 19);
  }

  const surfTempTxt =
    b.surfaceTemperature !== null && b.surfaceTemperature !== undefined
      ? `${Math.round(b.surfaceTemperature).toLocaleString()} K (${Math.round(b.surfaceTemperature - 273.15)}°C)`
      : '—';
  let eqLabel = 'EQUILIBRIUM';
  let eqVal = thermo.equilibriumK !== null ? `${Math.round(thermo.equilibriumK)} K` : '—';
  let eqCol = '#cbd5e1';
  if (isGiant) {
    const gp = resolveGiantPhysicsProfile(b, gases, b.bodyId + 17);
    eqLabel = 'SUDARSKY';
    eqVal = gp.preset.replace(/_/g, ' ').toUpperCase();
    eqCol = '#fde68a';
  } else if (thermo.greenhouseK >= 12) {
    eqVal = `${Math.round(thermo.equilibriumK ?? 0)} K · +${Math.round(thermo.greenhouseK)}K GH`;
    eqCol = '#fbbf24';
  } else if (thermo.tidalHeatingK >= 35) {
    eqVal = `${Math.round(thermo.equilibriumK ?? 0)} K · +${Math.round(thermo.tidalHeatingK)}K TIDAL`;
    eqCol = '#fb7185';
  }

  let insolStr = '—';
  let insolCol = '#94a3b8';
  let insolPct = 0.5;
  if (insolationEarth !== null && insolationEarth > 0) {
    const fStr = insolationEarth >= 100 ? `${Math.round(insolationEarth)} S⊕` : `${insolationEarth.toFixed(2)} S⊕`;
    const zTag =
      insolationEarth > 1.92 ? 'SCORCHED'
        : insolationEarth >= 0.53 && insolationEarth <= 1.11 ? 'EARTH CORE'
        : insolationEarth >= 0.36 && insolationEarth <= 1.92 ? 'HABITABLE'
        : 'OUTER COLD';
    insolCol = zTag === 'EARTH CORE' ? '#34d399' : zTag === 'HABITABLE' ? '#38bdf8' : zTag === 'SCORCHED' ? '#fb7185' : '#818cf8';
    insolStr = `${fStr} · ${zTag}`;
    insolPct = Math.max(0.02, Math.min(0.98, (1 - Math.log10(insolationEarth)) / 2));
  }

  const thermSpecRows: [string, string, string][] = [
    ['SURF TEMP', surfTempTxt, '#ffffff'],
    [eqLabel, eqVal, eqCol],
    ['INSOLATION', insolStr, insolCol]
  ];
  thermSpecRows.forEach(([k, v, col], idx) => {
    const ry = 232 + idx * 14.5;
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, gBarX, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(truncateText(ctx, v, 155), gBarX + gBarW, ry);
  });

  // Mini Goldilocks Insolation Bar
  const gzY = 276;
  ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
  ctx.fillRect(gBarX, gzY, gBarW * 0.35, 6);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
  ctx.fillRect(gBarX + gBarW * 0.35, gzY, gBarW * 0.37, 6);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.65)';
  ctx.fillRect(gBarX + gBarW * 0.46, gzY, gBarW * 0.16, 6);
  ctx.fillStyle = 'rgba(99, 102, 241, 0.32)';
  ctx.fillRect(gBarX + gBarW * 0.72, gzY, gBarW * 0.28, 6);
  if (insolationEarth !== null) {
    const nx = gBarX + insolPct * gBarW;
    ctx.fillStyle = '#ff2e4c';
    ctx.fillRect(nx - 1.5, gzY - 2, 3, 10);
  }

  // --- LEFT CARD 2: KEPLERIAN EPHEMERIS (x=42..298, y=302..432) ---
  drawBpCard(lwX, 302, lwW, 130, '02 // KEPLERIAN EPHEMERIS');

  // Mini focus-accurate orbit schematic
  const orbCx = lwX + 54;
  const orbCy = 374;
  const ecc = Math.max(0, Math.min(0.88, b.eccentricity ?? 0));
  const rxOrb = 34;
  const ryOrb = Math.max(11, rxOrb * Math.sqrt(1 - ecc * ecc));
  const focusOff = rxOrb * ecc;
  if (lumSolar !== null && heliocentricAu !== null && heliocentricAu > 0) {
    const hzPx = Math.max(12, Math.min(40, (Math.sqrt(lumSolar) / heliocentricAu) * rxOrb));
    ctx.beginPath();
    ctx.arc(orbCx - focusOff, orbCy, hzPx, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.lineWidth = 6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(orbCx, orbCy, rxOrb, ryOrb, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(orbCx - focusOff, orbCy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = hostStar ? getStarColor(hostStar.subType) : '#fef08a';
  ctx.fill();
  const maRad = ((b.meanAnomaly ?? 45) * Math.PI) / 180;
  ctx.beginPath();
  ctx.arc(orbCx + Math.cos(maRad) * rxOrb, orbCy - Math.sin(maRad) * ryOrb, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ff2e4c';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.stroke();

  const smaAuTxt =
    b.semiMajorAxis && b.semiMajorAxis > 0
      ? b.semiMajorAxis / AU_METERS >= 0.05
        ? `${(b.semiMajorAxis / AU_METERS).toFixed(2)} AU`
        : `${Math.round(b.semiMajorAxis / 1000).toLocaleString()} km`
      : '—';
  const orbRows: [string, string, string][] = [
    ['SMA', smaAuTxt, '#ffffff'],
    ['ECC', b.eccentricity !== null && b.eccentricity !== undefined ? b.eccentricity.toFixed(4) : '—', '#ffffff'],
    ['INC', b.orbitalInclination !== null && b.orbitalInclination !== undefined ? `${b.orbitalInclination.toFixed(2)}°` : '—', '#ffffff'],
    ['PERIOD', formatDurationShort(b.orbitalPeriod), '#7dd3fc'],
    ['ARRIVAL', b.distanceFromArrivalLS !== null && b.distanceFromArrivalLS !== undefined ? `${Math.round(b.distanceFromArrivalLS).toLocaleString()} ls` : '—', '#fde68a']
  ];
  orbRows.forEach(([k, v, col], idx) => {
    const ry = 338 + idx * 17.5;
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, lwX + 106, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, lwX + lwW - 10, ry);
  });

  // --- RIGHT CARD 1: INTERIOR & GEOLOGY (x=982..1238, y=170..286) ---
  const rwX = W - 42 - 256;
  const rwW = 256;
  drawBpCard(rwX, 170, rwW, 118, '03 // INTERIOR & GEOLOGY');

  const cBarX = rwX + 10;
  const cBarW = rwW - 20;
  const cBarY = 196;
  const compSum = comp.Metal + comp.Rock + comp.Ice;
  if (!isGiant && compSum > 0.01) {
    const mW = (comp.Metal / compSum) * cBarW;
    const rW = (comp.Rock / compSum) * cBarW;
    const iW = cBarW - mW - rW;
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(cBarX, cBarY, mW, 8);
    ctx.fillStyle = '#b45309';
    ctx.fillRect(cBarX + mW, cBarY, rW, 8);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(cBarX + mW + rW, cBarY, iW, 8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.strokeRect(cBarX + 0.5, cBarY + 0.5, cBarW - 1, 7);

    ctx.textAlign = 'left';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = '#fde68a';
    ctx.fillText(`FE ${Math.round(comp.Metal * 100)}%`, cBarX, cBarY + 19);
    ctx.fillStyle = '#fdba74';
    ctx.fillText(`ROCK ${Math.round(comp.Rock * 100)}%`, cBarX + 62, cBarY + 19);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(`ICE ${Math.round(comp.Ice * 100)}%`, cBarX + cBarW, cBarY + 19);
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(cBarX, cBarY, cBarW, 8);
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#fde68a';
    ctx.fillText(isGiant ? 'FLUID HYDROGEN-HELIUM ENVELOPE' : 'UNDIFFERENTIATED SILICATE', cBarX, cBarY + 19);
  }

  const starSummary = hostStar
    ? `${(hostStar.subType || 'STAR').toUpperCase()}${lumSolar !== null ? ` · ${lumSolar >= 10 ? lumSolar.toFixed(1) : lumSolar.toFixed(2)} L☉` : ''}`
    : '—';
  const volcTxt = b.volcanism && b.volcanism.trim() && b.volcanism.toLowerCase() !== 'none'
    ? b.volcanism.replace(/\s*volcanism$/i, '').toUpperCase()
    : 'NONE';
  const geoRows: [string, string, string][] = [
    ['LANDABLE', b.landable ? 'YES (SRV)' : 'NO', b.landable ? '#34d399' : '#94a3b8'],
    ['VOLCANISM', volcTxt, volcTxt === 'NONE' ? '#64748b' : '#fb923c'],
    ['HOST STAR', starSummary, '#fef08a']
  ];
  geoRows.forEach(([k, v, col], idx) => {
    const ry = 232 + idx * 17;
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, cBarX, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(truncateText(ctx, v, 155), cBarX + cBarW, ry);
  });

  // --- RIGHT CARD 2: RING PHYSICS & MINERAL FORMULAS (x=982..1238, y=296..432) ---
  drawBpCard(rwX, 296, rwW, 136, '04 // MINERAL SPECTRA & MASS');

  const totalRingMassMT = trueRings.reduce((sum, r) => sum + (r.massMT || 0), 0);
  ctx.textAlign = 'left';
  ctx.font = `600 8.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('TOTAL RING MASS', cBarX, 329);
  ctx.textAlign = 'right';
  ctx.font = `700 8.5px ${mono}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(totalRingMassMT > 0 ? `${totalRingMassMT.toExponential(2)} MT` : '—', cBarX + cBarW, 329);

  if (allHotspots.length > 0) {
    allHotspots.slice(0, 5).forEach((hs, idx) => {
      const spec = getMineralVisualSpec(hs.signalType, hs.localizedName);
      const ry = 349 + idx * 16.5;
      ctx.fillStyle = spec.hex;
      ctx.beginPath();
      ctx.arc(cBarX + 4, ry - 3, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.font = `700 8.5px ${mono}`;
      ctx.fillStyle = spec.textHex;
      ctx.fillText(truncateText(ctx, (hs.localizedName || hs.signalType).toUpperCase(), 118), cBarX + 12, ry);

      ctx.textAlign = 'right';
      ctx.font = `600 8px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(truncateText(ctx, spec.formula, 108), cBarX + cBarW, ry);
    });
  } else {
    ctx.textAlign = 'left';
    ctx.font = `600 8.5px ${mono}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText('Awaiting DSS ring probe for', cBarX, 355);
    ctx.fillText('spectral mineral identification.', cBarX, 370);
  }

  // 5) Bottom 3-Column Option B Engineering Spec Strip (y = 534..695)
  const botY = 534;
  const botH = 161;
  ctx.fillStyle = 'rgba(5, 9, 17, 0.95)';
  ctx.fillRect(25, botY, W - 50, botH);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.40)';
  ctx.beginPath();
  ctx.moveTo(25, botY + 0.5);
  ctx.lineTo(W - 25, botY + 0.5);
  ctx.stroke();

  const col1End = 435;
  const col2End = 855;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(col1End + 0.5, botY);
  ctx.lineTo(col1End + 0.5, botY + botH);
  ctx.moveTo(col2End + 0.5, botY);
  ctx.lineTo(col2End + 0.5, botY + botH);
  ctx.stroke();

  // --- SEC A // SCALE COMPARISON & MASS (x = 25..435) ---
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('SEC A // SCALE COMPARISON & MASS', 42, botY + 22);

  const maxR = Math.max(1, earthRadii);
  const pxScale = Math.min(34, 34 / maxR);
  const ePx = Math.max(6, Math.min(28, 1 * pxScale));
  const sPx = Math.max(8, Math.min(36, earthRadii * pxScale));
  const figBaseY = botY + 124;

  // Earth baseline circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(82, figBaseY - ePx, ePx, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
  ctx.fill();
  ctx.strokeStyle = '#7dd3fc';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.font = `600 8.5px ${mono}`;
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('EARTH', 82, botY + 140);
  ctx.fillStyle = '#64748b';
  ctx.fillText('1.00 R⊕', 82, botY + 151);

  // Subject circle/ellipse with optional core cutaway
  const sCx = 162;
  const sRy = sPx * (1 - oblate);
  const sCy = figBaseY - sRy;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(sCx, sCy, sPx, sRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = getPlanetColor(b.subType);
  ctx.fill();
  if (!isGiant && sPx >= 13) {
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(sCx, sCy);
    ctx.arc(sCx, sCy, sPx, -Math.PI * 0.5, 0);
    ctx.closePath();
    ctx.fillStyle = comp.Ice > 0.45 ? '#7dd3fc' : '#b45309';
    ctx.fill();
    const coreFrac = Math.max(0.25, Math.min(0.75, Math.sqrt(Math.max(0.06, comp.Metal))));
    ctx.beginPath();
    ctx.moveTo(sCx, sCy);
    ctx.arc(sCx, sCy, sPx * coreFrac, -Math.PI * 0.5, 0);
    ctx.closePath();
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(sCx, sCy, sPx, sRy, 0, 0, Math.PI * 2);
  ctx.strokeStyle = isGiant ? '#fde68a' : '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.font = `700 8.5px ${mono}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${earthRadii.toFixed(2)} R⊕`, sCx, botY + 140);
  ctx.font = `600 8px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(b.radius ? `${Math.round(b.radius / 1000).toLocaleString()} km` : '—', sCx, botY + 151);

  const secARows: [string, string, string][] = [
    ['MASS', b.mass !== null && b.mass !== undefined ? (b.mass >= 10 ? `${b.mass.toFixed(1)} M⊕` : `${b.mass.toFixed(2)} M⊕`) : '—', '#ffffff'],
    ['DENSITY', densityGcm3 !== null ? `${densityGcm3.toFixed(2)} g/cm³` : '—', '#38bdf8'],
    ['GRAVITY', b.surfaceGravity !== null && b.surfaceGravity !== undefined ? `${(b.surfaceGravity / 9.80665).toFixed(2)} G` : '—', '#ffffff'],
    ['V_ESC', vEsc !== null ? `${vEsc.toFixed(1)} km/s` : '—', '#34d399'],
    ['RESERVES', cleanReserves, '#fde68a']
  ];
  secARows.forEach(([k, v, col], idx) => {
    const ry = botY + 50 + idx * 21;
    ctx.textAlign = 'left';
    ctx.font = `600 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, 232, ry);
    ctx.textAlign = 'right';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(v, col1End - 18, ry);
  });

  // --- SEC B // RING BANDS & MINERAL HOTSPOTS (x = 435..855) ---
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('SEC B // RING BANDS & MINERAL HOTSPOTS', col1End + 18, botY + 22);

  let secBY = botY + 42;
  const maxRingsShown = Math.min(2, trueRings.length);
  for (let ri = 0; ri < maxRingsShown; ri++) {
    const rg = trueRings[ri];
    const rTitle = `${shortRingLabel(rg.name, ri)} · ${cleanRingClass(rg.ringClass)}`;
    const rSpan = `${Math.round(rg.innerRad / 1000).toLocaleString()}–${Math.round(rg.outerRad / 1000).toLocaleString()} km`;

    ctx.textAlign = 'left';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(rTitle, col1End + 18, secBY);

    ctx.font = `600 9px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(rSpan, col1End + 168, secBY);

    ctx.textAlign = 'right';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = rg.isMapped ? '#34d399' : '#64748b';
    ctx.fillText(rg.isMapped ? '✓ SCANNED' : 'UNSCANNED', col2End - 18, secBY);
    secBY += 16;
  }

  // Color-coded Mineral Hotspot Pills
  secBY = Math.max(secBY + 4, botY + 78);
  if (allHotspots.length > 0) {
    let px = col1End + 18;
    let py = secBY;
    const maxPx = col2End - 18;
    ctx.font = `700 9.5px ${mono}`;
    for (const hs of allHotspots.slice(0, 8)) {
      const lbl = `◆ ${(hs.localizedName || hs.signalType).toUpperCase()} ×${hs.count}`;
      const pw = ctx.measureText(lbl).width + 14;
      if (px + pw > maxPx) {
        px = col1End + 18;
        py += 24;
        if (py > botY + botH - 18) break;
      }
      const st = hotspotStyle(hs.signalType, hs.localizedName);
      drawRoundedRect(ctx, px, py - 12, pw, 19, 3);
      ctx.fillStyle = st.fill;
      ctx.fill();
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = st.text;
      ctx.fillText(lbl, px + 7, py + 0.5);
      px += pw + 6;
    }
  } else {
    ctx.textAlign = 'left';
    ctx.font = `600 10px ${mono}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(
      mappedRingCount > 0
        ? 'Ring DSS complete — zero mineral hotspots detected.'
        : 'Probe rings with DSS to populate mineral hotspot manifest.',
      col1End + 18,
      secBY + 12
    );
  }

  // --- SEC C // SCIENTIFIC BRIEF & PROVENANCE (x = 855..1255) ---
  ctx.textAlign = 'left';
  ctx.font = `700 10px ${mono}`;
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('SEC C // SURVEY BRIEF & PROVENANCE', col2End + 18, botY + 22);

  const briefText =
    hasTritium
      ? `Deep-space Tritium fuel bearing ring system (${totalHotspotCount} hotspot${totalHotspotCount === 1 ? '' : 's'}). ${meta.analysis.whyInteresting}`
      : totalHotspotCount > 0
        ? `Mapped ${totalHotspotCount} ring mining hotspot${totalHotspotCount === 1 ? '' : 's'}. ${meta.analysis.whyInteresting}`
        : meta.analysis.whyInteresting;

  ctx.font = `600 11px ${sans}`;
  ctx.fillStyle = '#e2e8f0';
  const briefLines = wrapText(ctx, briefText, W - 44 - (col2End + 18), 2);
  briefLines.forEach((line, idx) => {
    ctx.fillText(line, col2End + 18, botY + 46 + idx * 17);
  });

  const estVal = Math.max(b.estimatedCurrentValue ?? 0, b.estimatedPotentialDssValue ?? 0);
  const scaleTag =
    meta.captureScaleMode === 'true_1to1'
      ? 'TRUE 1:1 PHYSICAL'
      : meta.captureScaleMode === 'true_au'
        ? 'TRUE AU'
        : 'LOG-KEPLER';
  const provRows: [string, string, string][] = [
    ['VESSEL', (meta.shipName || 'E.X.V. CEPHEID HORIZON').toUpperCase(), '#ffffff'],
    ['CMDR', (meta.commanderName || '404NYANFOUND').toUpperCase(), '#cbd5e1'],
    ['VALUE', estVal > 0 ? `${formatCredits(estVal)} (DSS MAX)` : '—', '#34d399'],
    ['SCALE', scaleTag, '#7dd3fc']
  ];
  provRows.forEach(([k, v, col], idx) => {
    const ry = botY + 94 + idx * 15.5;
    ctx.textAlign = 'left';
    ctx.font = `600 9px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, col2End + 18, ry);
    ctx.font = `700 9px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(truncateText(ctx, v, 300), col2End + 82, ry);
  });

  // Film-edge credit
  ctx.textAlign = 'right';
  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.fillText('C.E.P.H.E.U.S.  ·  BY 404NYANFOUND', W - 20, H - 5.5);
  ctx.textAlign = 'left';
}


// ============================================================================
// MODE 2: STARS, PULSARS, BLACK HOLES & SYSTEM-WIDE — OPTION C + B SOL SCALE
// ============================================================================
function renderStellarPressPlate(
  ctx: CanvasRenderingContext2D,
  webglCanvas: HTMLCanvasElement,
  meta: NasaPlateMetadata,
  W: number,
  H: number
) {
  const mono = '"JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  const sans = '"Inter", "Segoe UI", system-ui, sans-serif';
  const b = meta.body;
  const companion = !meta.analysis.frameMode || meta.analysis.frameMode !== 'system_wide'
    ? (meta.analysis.companionBody ?? null)
    : null;
  const phen = meta.analysis.frameMode !== 'system_wide' ? (meta.analysis.phenomenon ?? null) : null;
  const subUp = (b.subType ?? '').trim().toUpperCase();
  const compSubUp = (companion?.subType ?? '').trim().toUpperCase();
  const isSystemPlate = meta.analysis.frameMode === 'system_wide';
  const isBh = !isSystemPlate && (subUp === 'H' || subUp === 'SUPERMASSIVEBLACKHOLE' || subUp.includes('BLACK HOLE'));
  const isNeutron = !isSystemPlate && (subUp === 'N' || subUp.includes('NEUTRON'));
  const isWhiteDwarf = !isSystemPlate && (/^D[A-Z0-9_]*$/.test(subUp) || subUp.includes('WHITE DWARF'));
  const compIsBh = !!companion && (compSubUp === 'H' || compSubUp === 'SUPERMASSIVEBLACKHOLE' || compSubUp.includes('BLACK HOLE'));
  const compIsNeutron = !!companion && (compSubUp === 'N' || compSubUp.includes('NEUTRON'));
  const compIsWhiteDwarf = !!companion && (/^D[A-Z0-9_]*$/.test(compSubUp) || compSubUp.includes('WHITE DWARF'));

  // 1) Deep space backdrop + full wide 16:9 WebGL center stage!
  ctx.fillStyle = '#020305';
  ctx.fillRect(0, 0, W, H);

  const srcW = webglCanvas.width || W;
  const srcH = webglCanvas.height || H;
  const scale = Math.max(W / srcW, H / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (W - drawW) * 0.5;
  const dy = (H - drawH) * 0.5 - 32;
  ctx.drawImage(webglCanvas, dx, dy, drawW, drawH);

  // Subtle top & bottom gradient scrims
  const topGrad = ctx.createLinearGradient(0, 0, 0, 130);
  topGrad.addColorStop(0, 'rgba(2, 4, 8, 0.86)');
  topGrad.addColorStop(1, 'rgba(2, 4, 8, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 130);

  const plateY = 564;
  const botGrad = ctx.createLinearGradient(0, plateY - 40, 0, H);
  botGrad.addColorStop(0, 'rgba(2, 4, 8, 0)');
  botGrad.addColorStop(0.28, 'rgba(4, 6, 11, 0.92)');
  botGrad.addColorStop(1, 'rgba(4, 6, 11, 0.97)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, plateY - 40, W, H - (plateY - 40));

  // Optical calibration border & bottom divider
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18.5, 18.5, W - 37, H - 37);

  ctx.strokeStyle = isBh ? 'rgba(251, 191, 36, 0.36)' : isNeutron || isWhiteDwarf ? 'rgba(56, 189, 248, 0.36)' : 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.moveTo(18.5, plateY + 0.5); ctx.lineTo(W - 18.5, plateY + 0.5);
  ctx.stroke();

  // Reseau '+' marks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  for (const [rx, ry] of [[52, 120], [52, plateY - 26], [W - 52, plateY - 26]]) {
    ctx.beginPath();
    ctx.moveTo(rx - 6, ry + 0.5); ctx.lineTo(rx + 6, ry + 0.5);
    ctx.moveTo(rx + 0.5, ry - 6); ctx.lineTo(rx + 0.5, ry + 6);
    ctx.stroke();
  }

  // 2) Top-Left Mission Patch & Identification Header
  drawCepheusMissionPatch(ctx, 32, 32, 54);
  ctx.fillStyle = '#ff2e4c';
  ctx.fillRect(94, 34, 3, 50);

  ctx.textAlign = 'left';
  ctx.font = `700 10.5px ${mono}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
  ctx.fillText('C.E.P.H.E.U.S. // DEEP SPACE TELEMETRY PLATE', 106, 46);

  ctx.font = `800 24px ${sans}`;
  ctx.fillStyle = '#ffffff';
  const compShortTag = companion ? (companion.displaySuffix || companion.displayName || '').trim().toUpperCase() : '';
  const binaryJoin = phen?.kind === 'roche_overflow' || phen?.kind === 'wind_fed_accretion' ? ' ← ' : ' + ';
  const titleStr = (
    isSystemPlate
      ? meta.systemDisplayName
      : companion && compShortTag
        ? `${b.displayName || b.name || meta.systemDisplayName}${binaryJoin}${compShortTag}`
        : (b.displayName || b.name || meta.systemDisplayName)
  ).toUpperCase();
  ctx.fillText(truncateText(ctx, titleStr, W - 380), 106, 72);

  ctx.font = `600 11.5px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  const solDistTxt =
    meta.distanceFromSol !== null && Number.isFinite(meta.distanceFromSol)
      ? `SOL DIST ${Math.round(meta.distanceFromSol).toLocaleString()} LY`
      : `SYSTEM: ${meta.systemDisplayName.toUpperCase()}`;
  const coPhens = meta.analysis.coPhenomena ?? [];
  const useMultiPhenBlueprint = Boolean(phen && coPhens.length >= 1);
  const classSubtitle = isSystemPlate
    ? 'FULL SYSTEM ORRERY SURVEY'
    : phen
      ? useMultiPhenBlueprint
        ? `MULTI-PHENOMENON BLUEPRINT  ·  ${1 + coPhens.length} CO-LOCATED PHENOMENA  ·  LEAD: ${phen.title.toUpperCase()}`
        : `${phen.title.toUpperCase()}`
      : companion
        ? `BINARY SYSTEM (${(subUp || '★').replace(/_.*$/, '')} + ${(compSubUp || '★').replace(/_.*$/, '')})`
        : isBh
          ? (subUp.includes('SUPERMASSIVE') ? 'SUPERMASSIVE KERR BLACK HOLE' : 'STELLAR KERR BLACK HOLE')
          : isNeutron
            ? (b.rotationPeriod !== null && b.rotationPeriod !== undefined && Math.abs(b.rotationPeriod) < 0.08
                ? 'MILLISECOND PULSAR (NEUTRON STAR)'
                : 'NEUTRON STAR (PULSAR)')
            : isWhiteDwarf
              ? `WHITE DWARF (${subUp})`
              : `CLASS ${subUp || 'STAR'}${b.starSubclass ?? ''} ${b.luminosity || ''}`.trim();
  ctx.fillText(truncateText(ctx, `${solDistTxt}  ·  ${classSubtitle}`, W - 380), 106, 90);

  // 3) Top-Right Translucent Stellar / Remnant Quick-Schematic Card (Option C)
  const cardW = 228;
  const cardH = 106;
  const cardX = W - 34 - cardW;
  const cardY = 30;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 4);
  ctx.fillStyle = 'rgba(4, 7, 14, 0.82)';
  ctx.fill();
  ctx.strokeStyle = isBh ? 'rgba(251, 191, 36, 0.34)' : isNeutron || isWhiteDwarf ? 'rgba(56, 189, 248, 0.34)' : 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  const utc = (meta.timestampIso ? new Date(meta.timestampIso) : new Date())
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19) + 'Z';
  ctx.textAlign = 'right';
  ctx.font = `600 9.5px ${mono}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(utc, cardX + cardW - 10, cardY + 17);

  // Status badge inside top-right card
  const badgeText = meta.recordBadge
    ? '🏆 CAREER RECORD'
    : phen
      ? phen.badge.replace(/^[^\w]+/, '').slice(0, 22)
      : companion
        ? 'BINARY SURVEY'
        : isBh
          ? 'KERR SINGULARITY'
          : isNeutron || isWhiteDwarf
            ? '⚡ FSD SUPERCHARGE'
            : b.firstDiscoveredByCmdr && !isSystemPlate
              ? '★ 1ST DISCOVERY'
              : isSystemPlate
                ? 'SYSTEM ORRERY'
                : 'STELLAR SURVEY';
  const badgeStroke = meta.recordBadge || phen || isBh ? (phen?.accentHex ?? '#fbbf24') : isNeutron || isWhiteDwarf || companion ? '#38bdf8' : '#34d399';
  const badgeFill = meta.recordBadge || phen || isBh ? 'rgba(251, 191, 36, 0.18)' : isNeutron || isWhiteDwarf || companion ? 'rgba(56, 189, 248, 0.18)' : 'rgba(52, 211, 153, 0.16)';
  const badgeFg = meta.recordBadge || phen || isBh ? '#fde68a' : isNeutron || isWhiteDwarf || companion ? '#bae6fd' : '#6ee7b7';

  ctx.font = `800 9.5px ${mono}`;
  const bw = Math.min(176, ctx.measureText(badgeText).width + 14);
  drawRoundedRect(ctx, cardX + cardW - 10 - bw, cardY + 24, bw, 18, 3);
  ctx.fillStyle = badgeFill;
  ctx.fill();
  ctx.strokeStyle = badgeStroke;
  ctx.stroke();
  ctx.fillStyle = badgeFg;
  ctx.fillText(badgeText, cardX + cardW - 17, cardY + 36.5);

  // Mini Vector Remnant / Phenomenon / Binary Schematic Icon on left of top-right card
  const iconCx = cardX + 36;
  const iconCy = cardY + 66;
  ctx.save();
  ctx.translate(iconCx, iconCy);
  if (phen?.kind === 'roche_overflow' || phen?.kind === 'wind_fed_accretion') {
    // Donor teardrop on right + curved L1 plasma arc + tilted glowing accretion disk on left!
    ctx.beginPath();
    ctx.ellipse(-11, 2, 13, 4.5, -0.25, 0, Math.PI * 2);
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-11, 2, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = isBh ? '#000000' : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // Curved ballistic stream from donor -> disk rim
    ctx.beginPath();
    ctx.moveTo(10, -2);
    ctx.quadraticCurveTo(0, -13, -11, -3);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Donor teardrop star
    ctx.beginPath();
    ctx.ellipse(14, -2, 7.5, 6, 0, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.secondaryBody.subType);
    ctx.fill();
  } else if (phen?.kind === 'contact_binary') {
    // W UMa Hourglass / Peanut common-envelope bridge
    ctx.beginPath();
    ctx.arc(-9, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.primaryBody.subType);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(9, 0, 9, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.secondaryBody.subType);
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(-4, -5, 8, 10);
  } else if (phen?.kind === 'colliding_wind') {
    // Two luminous stars + parabolic cyan/amber bow shock cone
    ctx.beginPath();
    ctx.arc(-13, 0, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.primaryBody.subType);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(13, 0, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.secondaryBody.subType);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14, -15);
    ctx.quadraticCurveTo(-2, 0, 14, 15);
    ctx.strokeStyle = phen.isPinwheel ? '#fbbf24' : '#22d3ee';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  } else if (phen?.kind === 'spider_pulsar') {
    // Pulsar polar jet + irradiated companion + swept cometary ablation tail
    ctx.beginPath();
    ctx.moveTo(-16, -14); ctx.lineTo(-8, 14);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-12, 0, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(6, -4); ctx.lineTo(23, -10); ctx.lineTo(23, 8); ctx.lineTo(6, 4);
    ctx.closePath();
    ctx.fillStyle = 'rgba(168, 85, 247, 0.45)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(6, 0, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(phen.secondaryBody.subType);
    ctx.fill();
  } else if (phen?.kind === 'gw_inspiral') {
    // Quadrupole spiral gravitational-wave ripples around inspiraling compact binary
    ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
    ctx.lineWidth = 1.3;
    for (let arm = 0; arm < 2; arm++) {
      ctx.beginPath();
      for (let k = 0; k <= 28; k++) {
        const u = k / 28;
        const ang = arm * Math.PI + u * Math.PI * 2.2;
        const rad = 5 + u * 16;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad * 0.65;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(-6, 0, 3.6, 0, Math.PI * 2); ctx.fillStyle = '#000000'; ctx.fill(); ctx.strokeStyle = '#e9d5ff'; ctx.stroke();
    ctx.beginPath(); ctx.arc(6, 0, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#000000'; ctx.fill(); ctx.strokeStyle = '#38bdf8'; ctx.stroke();
  } else if (phen?.kind === 'roche_disintegration') {
    // Host + shredded molten debris arc
    ctx.beginPath();
    ctx.ellipse(0, 0, 21, 9, -0.2, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
    ctx.lineWidth = 2.0;
    ctx.setLineDash([4, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(-2, 0, 7.2, 0, Math.PI * 2); ctx.fillStyle = '#fb923c'; ctx.fill();
    ctx.beginPath(); ctx.arc(14, -4, 3.4, 0, Math.PI * 2); ctx.fillStyle = '#fde68a'; ctx.fill();
  } else if (phen?.kind === 'io_plasma_torus') {
    // Gas giant + glowing sulfur-violet plasma torus + Alfven flux tube arc
    ctx.beginPath();
    ctx.ellipse(0, 2, 20, 7, -0.18, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(192, 132, 252, 0.78)';
    ctx.lineWidth = 3.0;
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 2, 7.5, 0, Math.PI * 2); ctx.fillStyle = '#fbbf24'; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(15, 0); ctx.quadraticCurveTo(10, -14, 0, -6);
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.beginPath(); ctx.arc(15, 0, 2.8, 0, Math.PI * 2); ctx.fillStyle = '#fef08a'; ctx.fill();
  } else if (phen?.kind === 'be_decretion_disk') {
    // Oblate fast-spinning star + viscous equatorial disk
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 6.5, -0.22, 0, Math.PI * 2);
    ctx.strokeStyle = (phen.shaderParam ?? 0) > 0.5 ? '#fbbf24' : '#f43f5e';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, 9.5, 7.2, -0.22, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(b.subType);
    ctx.fill();
  } else if (phen?.kind === 'periastron_heartbeat') {
    // High-eccentricity ellipse + tidal pulse spikes at periapsis
    ctx.beginPath();
    ctx.ellipse(4, 0, 19, 7.5, -0.15, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.beginPath(); ctx.arc(-9, 2, 5.5, 0, Math.PI * 2); ctx.fillStyle = getStarColor(phen.primaryBody.subType); ctx.fill();
    ctx.beginPath(); ctx.arc(-14, 3, 2.8, 0, Math.PI * 2); ctx.fillStyle = '#fde68a'; ctx.fill();
  } else if (phen?.kind === 'magnetar_field') {
    // Neutron star + twisted dipole magnetic loops
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(-7, 0, 10, 14, 0.3, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(7, 0, 10, 14, -0.3, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, Math.PI * 2); ctx.fillStyle = '#e0f2fe'; ctx.fill();
  } else if (phen?.kind === 'kerr_ergosphere') {
    // Theoretical oblate Kerr ergosphere shell around dark event horizon
    ctx.beginPath();
    ctx.ellipse(0, 0, 19, 10.5, -0.15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(168, 85, 247, 0.22)';
    ctx.fill();
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 8.2, 0, Math.PI * 2);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (phen?.kind === 'thorne_zytkow') {
    // Theoretical TZO: luminous red supergiant envelope with embedded cyan neutron core
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(244, 63, 94, 0.34)';
    ctx.fill();
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(2, 0, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = '#e0f2fe';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else if (phen?.kind === 'wr_lbv_nebula') {
    // Bipolar Hourglass Nebula (Eta Carinae / WR 124)
    ctx.fillStyle = 'rgba(45, 212, 191, 0.25)';
    ctx.strokeStyle = '#2dd4bf';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(0, -9, 9.5, 8.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 9, 9.5, 8.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
  } else if (phen?.kind === 'agb_dust_shell') {
    // Concentric AGB Carbon/Supergiant Dust Shells
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 2]);
    ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(0, 0, 7.5, 0, Math.PI * 2); ctx.fillStyle = '#f97316'; ctx.fill();
  } else if (phen?.kind === 'circumbinary_disk') {
    // Outer Tatooine Circumbinary Dust Ring enclosing twin binary stars
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 8.5, -0.2, 0, Math.PI * 2);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.beginPath(); ctx.arc(-6, 0, 3.5, 0, Math.PI * 2); ctx.fillStyle = getStarColor(phen.primaryBody.subType); ctx.fill();
    ctx.beginPath(); ctx.arc(6, 0, 3.0, 0, Math.PI * 2); ctx.fillStyle = getStarColor(phen.secondaryBody.subType); ctx.fill();
  } else if (phen?.kind === 'common_envelope') {
    // Archimedean spiral common-envelope ejection
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let k = 0; k <= 30; k++) {
      const u = k / 30;
      const ang = u * Math.PI * 3.4;
      const rad = 3 + u * 17;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad * 0.7;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fillStyle = '#fb923c'; ctx.fill();
  } else if (phen?.kind === 'pulsar_wind_nebula') {
    // Chandra Crab/Vela Equatorial Termination Shock Torus + Polar Jets
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.0;
    ctx.beginPath(); ctx.ellipse(0, 0, 19, 8.5, -0.22, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(165, 180, 252, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(0, 0, 13, 5.5, -0.22, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-4, -17); ctx.lineTo(4, 17); ctx.strokeStyle = '#e0f2fe'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
  } else if (phen?.kind === 'stellar_superflare') {
    // Coronal Magnetic Prominence Arches lifting off active flare star
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(-9, -6, 9, -Math.PI * 0.8, Math.PI * 0.45); ctx.stroke();
    ctx.beginPath(); ctx.arc(10, 5, 8.5, -Math.PI * 0.4, Math.PI * 0.85); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 7.5, 0, Math.PI * 2); ctx.fillStyle = '#f97316'; ctx.fill();
    ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 1.2; ctx.stroke();
  } else if (phen?.kind === 'einstein_lensing') {
    // Concentric Schwarzschild Einstein Ring + Sheared Arcs
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, 17.5, -0.9, 0.9); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 17.5, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, Math.PI * 2); ctx.fillStyle = '#000000'; ctx.fill();
  } else if (phen?.kind === 'magnetic_spi') {
    // Curved Alfvén Flux Bridge between Star & Close-In Planet
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(-10, 0); ctx.quadraticCurveTo(2, -13, 13, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-10, 0); ctx.quadraticCurveTo(2, 11, 13, 0); ctx.stroke();
    ctx.beginPath(); ctx.arc(-11, 0, 7.5, 0, Math.PI * 2); ctx.fillStyle = getStarColor(phen.primaryBody.subType); ctx.fill();
    ctx.beginPath(); ctx.arc(14, 0, 3.6, 0, Math.PI * 2); ctx.fillStyle = '#38bdf8'; ctx.fill();
  } else if (phen?.kind === 'planetary_aurora') {
    // Polar Auroral Ovals over magnetized world
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fillStyle = '#1e293b'; ctx.fill();
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.strokeStyle = (phen.shaderParam ?? 0) > 0.5 ? '#c084fc' : '#34d399';
    ctx.lineWidth = 2.0;
    ctx.beginPath(); ctx.ellipse(0, -8.5, 7, 2.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 8.5, 7, 2.5, 0, 0, Math.PI * 2); ctx.stroke();
  } else if (phen?.kind === 'shepherd_resonance') {
    // Ring Resonance Wave + Shepherd Moon
    ctx.strokeStyle = '#67e8f9';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, 0, 20, 7.5, -0.18, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fillStyle = '#f59e0b'; ctx.fill();
    ctx.beginPath(); ctx.arc(19, -3, 2.8, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
  } else if (companion) {
    // Dual-Star Binary Orbit Schematic
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(-12, 0); ctx.lineTo(12, 0);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(-12, 0, isBh ? 6.5 : 8.5, 0, Math.PI * 2);
    ctx.fillStyle = isBh ? '#000000' : getStarColor(b.subType);
    ctx.fill();
    ctx.strokeStyle = isBh ? '#fbbf24' : '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, 0, compIsBh ? 5.5 : 7.5, 0, Math.PI * 2);
    ctx.fillStyle = compIsBh ? '#000000' : getStarColor(companion.subType);
    ctx.fill();
    ctx.strokeStyle = compIsBh ? '#fbbf24' : '#7dd3fc';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  } else if (isBh) {
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(-24, 0); ctx.lineTo(24, 0);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(2, 0, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (isNeutron || isWhiteDwarf) {
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.32)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(-9, -22); ctx.lineTo(9, 22);
    ctx.strokeStyle = isNeutron ? '#38bdf8' : '#a5b4fc';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    if (isWhiteDwarf) {
      ctx.beginPath();
      ctx.moveTo(-22, 0); ctx.lineTo(22, 0);
      ctx.strokeStyle = 'rgba(199, 210, 254, 0.75)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  } else if (isSystemPlate) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1;
    for (const r of [9, 15, 21]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fef08a';
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = getStarColor(b.subType);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 19, -0.8, 0.6);
    ctx.strokeStyle = 'rgba(255, 160, 80, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();

  // Right 3 quick telemetry rows inside top-right card
  const kerr = isBh ? computeKerrBlackHoleParams(b) : null;
  const vEsc = computeEscapeVelocityKms(b);
  const rSol = b.radius && b.radius > 0 ? b.radius / SOLAR_RADIUS_M : null;
  const compRSol = companion && companion.radius && companion.radius > 0 ? companion.radius / SOLAR_RADIUS_M : null;
  const shortClass = (x: BodyRecord) => {
    const raw = (x.subType || '★').replace(/_.*$/, '').toUpperCase();
    if (x.category === 'Planet') {
      if (raw.includes('CLASS I')) return 'CLASS I GG';
      if (raw.includes('CLASS II')) return 'CLASS II GG';
      if (raw.includes('CLASS III')) return 'CLASS III GG';
      if (raw.includes('CLASS IV')) return 'CLASS IV GG';
      if (raw.includes('CLASS V')) return 'CLASS V GG';
      if (raw.includes('GAS GIANT')) return 'GAS GIANT';
      if (raw.includes('HIGH METAL')) return 'HMC';
      if (raw.includes('METAL RICH')) return 'MRB';
      if (raw.includes('WATER WORLD')) return 'WATER';
      if (raw.includes('EARTHLIKE')) return 'ELW';
      return raw.slice(0, 10);
    }
    return raw;
  };
  const fmtCompMass = (x: BodyRecord) =>
    x.mass == null ? '—' : x.category === 'Planet' ? `${x.mass.toFixed(1)} M⊕` : `${x.mass.toFixed(2)} M☉`;
  const quickRows: [string, string, string][] = isSystemPlate
    ? [
        ['BODIES', `${(meta.allBodies ?? []).filter(x => x.category !== 'Barycenter').length}`, '#ffffff'],
        ['STARS', `${(meta.allBodies ?? []).filter(x => x.category === 'Star').length}`, '#fef08a'],
        ['TERRA', `${(meta.allBodies ?? []).filter(x => x.category === 'Planet' && !!x.terraformState).length}`, '#34d399']
      ]
    : companion
      ? [
          ['PRIM', `${shortClass(b)} · ${fmtCompMass(b)}`, '#fde68a'],
          ['COMP', `${shortClass(companion)} · ${fmtCompMass(companion)}`, '#7dd3fc'],
          phen?.rocheFillFactor != null
            ? ['R / R_L', `${phen.rocheFillFactor.toFixed(2)}×`, phen.rocheFillFactor >= 0.85 ? '#fb923c' : '#34d399']
            : ['2ND R', compRSol !== null && compRSol >= 0.05 ? `${compRSol.toFixed(2)} R☉` : companion.radius ? `${Math.round(companion.radius / 1000).toLocaleString()} km` : '—', '#ffffff']
        ]
      : isBh
      ? [
          ['SPIN a*', kerr ? kerr.kerrSpin.toFixed(2) : '0.65', '#fde68a'],
          ['R_SCHW', b.radius ? (b.radius / 1000 >= 1e5 ? `${(b.radius / 1e9).toFixed(2)}M km` : `${Math.round(b.radius / 1000).toLocaleString()} km`) : '—', '#ffffff'],
          ['V_ESC', '1.00 c', '#fb7185']
        ]
      : [
          ['SPIN', formatDurationShort(b.rotationPeriod), '#7dd3fc'],
          ['MASS', b.mass !== null && b.mass !== undefined ? `${b.mass.toFixed(2)} M☉` : '—', '#ffffff'],
          ['RAD', b.radius ? (rSol !== null && rSol >= 0.05 ? `${rSol.toFixed(2)} R☉` : `${Math.round(b.radius / 1000).toLocaleString()} km`) : '—', '#ffffff']
        ];

  quickRows.forEach(([k, v, col], idx) => {
    const qy = cardY + 59 + idx * 14.5;
    ctx.textAlign = 'left';
    ctx.font = `600 9px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(k, cardX + 76, qy);
    ctx.textAlign = 'right';
    ctx.font = `700 9px ${mono}`;
    ctx.fillStyle = col;
    ctx.fillText(truncateText(ctx, v, cardW - 118), cardX + cardW - 10, qy);
  });

  // =========================================================================
  // 3B) OPTION B MULTI-PHENOMENON BLUEPRINT CALLOUTS (3D Leader Lines + Reticles!)
  // =========================================================================
  if (useMultiPhenBlueprint && phen) {
    drawMultiPhenomenonCalloutOverlay(
      ctx,
      [phen, ...coPhens],
      meta.phenomenonBlueprintAnchors,
      meta.phenomenonInsetCaptures,
      {
        stageLeft: 36,
        stageRight: W - 36,
        stageTop: 148,
        stageBot: plateY - 16,
        dx,
        dy,
        drawW,
        drawH,
        cardW: 262,
        mono
      }
    );
  }

  // =========================================================================
  // 4) BOTTOM 3-ZONE STELLAR / SYSTEM PLATE (y = 564..701)
  // =========================================================================
  const zone2X = 594;
  const zone3X = 956;

  // Zone 1 (Left): Trait Pills, Anomaly Brief, Vessel/CMDR & Provenance
  drawTraitPills(ctx, meta.analysis.tags, 36, plateY + 14, zone2X - 16, mono);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f1f5f9';
  ctx.font = `500 13px ${sans}`;
  // In Option B Multi-Phenomenon Blueprint mode, every co-located phenomenon has its own dedicated
  // leader-line callout card above, so keep the bottom-left brief crisp to the lead phenomenon summary!
  const bottomBriefText = useMultiPhenBlueprint && phen ? phen.summary : meta.analysis.whyInteresting;
  let noteLines = wrapText(ctx, bottomBriefText, zone2X - 54, 3);
  const threeLines = noteLines.length >= 3;
  if (threeLines) {
    ctx.font = `500 12px ${sans}`;
    noteLines = wrapText(ctx, bottomBriefText, zone2X - 54, 3);
  }
  const twoLines = noteLines.length === 2;
  if (noteLines.length >= 3) {
    ctx.fillText(noteLines[0], 36, plateY + 48);
    ctx.fillText(noteLines[1], 36, plateY + 63.5);
    ctx.fillText(noteLines[2], 36, plateY + 79);
  } else if (twoLines) {
    ctx.fillText(noteLines[0], 36, plateY + 52);
    ctx.fillText(noteLines[1], 36, plateY + 70);
  } else {
    ctx.fillText(noteLines[0] ?? '', 36, plateY + 56);
  }

  const shipLabel = (meta.shipName || 'E.X.V. CEPHEID HORIZON').toUpperCase();
  const cmdrLabel = (meta.commanderName || '404NYANFOUND').toUpperCase();
  const scaleTag2 =
    meta.captureScaleMode === 'true_1to1'
      ? 'CAPTURE SCALE: TRUE 1:1 PHYSICAL'
      : meta.captureScaleMode === 'true_au'
        ? 'CAPTURE SCALE: TRUE AU'
        : 'CAPTURE SCALE: LOG-KEPLERIAN';
  ctx.font = `600 10px ${mono}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    `VESSEL: ${shipLabel}  //  CMDR ${cmdrLabel}`,
    36,
    noteLines.length >= 3 ? plateY + 101 : twoLines ? plateY + 95 : plateY + 84
  );

  ctx.font = `600 9px ${mono}`;
  const hasAnyTheo = !!phen?.isTheoretical || coPhens.some(c => c.isTheoretical);
  const hasAnyReal = (!!phen && !phen.isTheoretical) || coPhens.some(c => !c.isTheoretical);
  const phenProvLabel =
    hasAnyTheo && hasAnyReal
      ? 'SYNTHETIC + THEORETICAL ASTROPHYSICS BY C.E.P.H.E.U.S.'
      : hasAnyTheo
        ? 'THEORETICAL ASTROPHYSICS BY C.E.P.H.E.U.S.'
        : 'SYNTHETIC ASTROPHYSICS BY C.E.P.H.E.U.S.';
  ctx.fillStyle = phen ? (hasAnyTheo && !hasAnyReal ? '#e9d5ff' : '#fde68a') : meta.captureScaleMode === 'true_1to1' ? '#7dd3fc' : 'rgba(148, 163, 184, 0.78)';
  ctx.fillText(
    phen
      ? `${scaleTag2}  ·  ${phenProvLabel}`
      : `${scaleTag2}  ·  SYNTHETIC VISUAL BY C.E.P.H.E.U.S.`,
    36,
    noteLines.length >= 3 ? plateY + 118 : twoLines ? plateY + 115 : plateY + 108
  );

  // Zone 2 (Middle): OPTION B PROPORTIONAL SOL SCALE COMPARISON + BLACKBODY SPECTRUM (OR DUAL-STAR COMPANION COMPARISON!)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(zone2X + 0.5, plateY + 12); ctx.lineTo(zone2X + 0.5, H - 28);
  ctx.stroke();

  const z2x = zone2X + 18;
  ctx.textAlign = 'left';
  ctx.font = `700 9.5px ${mono}`;
  ctx.fillStyle = phen ? phen.accentHex : '#38bdf8';
  ctx.fillText(
    isSystemPlate
      ? 'SYSTEM COMPOSITION BREAKDOWN'
      : companion
        ? (phen ? 'DUAL-STAR SCALE & COMPANION ASTROPHYSICS' : 'BINARY SCALE COMPARISON & 2ND STAR SPECS')
        : isBh
          ? 'SOL SCALE COMPARISON & RELATIVISTIC METRIC'
          : 'SOL SCALE COMPARISON & BLACKBODY SPECTRUM',
    z2x,
    plateY + 24
  );

  if (isSystemPlate) {
    const allB = meta.allBodies ?? [];
    const starsC = allB.filter(x => x.category === 'Star').length;
    const giantsC = allB.filter(x => x.category === 'Planet' && (x.subType ?? '').toLowerCase().includes('giant')).length;
    const rockyC = allB.filter(x => x.category === 'Planet' && !(x.subType ?? '').toLowerCase().includes('giant')).length;
    const totalC = Math.max(1, starsC + giantsC + rockyC);
    const sw = 324;
    const by = plateY + 42;
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(z2x, by, (starsC / totalC) * sw, 12);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(z2x + (starsC / totalC) * sw, by, (giantsC / totalC) * sw, 12);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(z2x + ((starsC + giantsC) / totalC) * sw, by, (rockyC / totalC) * sw, 12);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.strokeRect(z2x + 0.5, by + 0.5, sw - 1, 11);

    ctx.font = `700 10px ${mono}`;
    ctx.fillStyle = '#fef08a'; ctx.fillText(`${starsC} STARS`, z2x, by + 32);
    ctx.fillStyle = '#fbbf24'; ctx.fillText(`${giantsC} GIANTS`, z2x + 96, by + 32);
    ctx.fillStyle = '#7dd3fc'; ctx.fillText(`${rockyC} TERRESTRIAL`, z2x + 196, by + 32);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`TELEMETRY: ${meta.dataSource === 'spansh' ? 'SPANSH EPHEMERIS' : meta.dataSource === 'edsm' ? 'EDSM ARCHIVE' : 'LOCAL CMDR SURVEY'}`, z2x, by + 58);
  } else if (companion) {
    // DUAL-STAR PROPORTIONAL SCALE (SOL + PRIMARY + COMPANION) + FULL 2ND STAR TELEMETRY!
    const sBaseY = plateY + 90;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(z2x, sBaseY); ctx.lineTo(z2x + 174, sBaseY);
    ctx.stroke();
    ctx.restore();

    const rSolA = rSol ?? (isNeutron ? 0.00002 : isWhiteDwarf ? 0.014 : 1.0);
    const rSolB = compRSol ?? (compIsNeutron ? 0.00002 : compIsWhiteDwarf ? 0.014 : 0.7);
    const maxPairR = Math.max(1.0, rSolA, rSolB);
    const toPx = (rs: number) => {
      if (maxPairR >= 1.5) {
        const cap = Math.min(23, Math.max(14, 12 + Math.log10(maxPairR) * 8));
        return Math.max(3.5, cap * Math.pow(rs / maxPairR, 0.45));
      }
      return Math.max(3.5, 21 * Math.pow(Math.min(1.3, rs), 0.38));
    };

    const solPx = toPx(1.0);
    const aPx = toPx(rSolA);
    const bPx = toPx(rSolB);

    const drawMiniStar = (
      cx: number,
      px: number,
      fillCol: string,
      strokeCol: string,
      topLbl: string,
      botLbl: string,
      topCol: string,
      botCol: string
    ) => {
      ctx.beginPath();
      ctx.arc(cx, sBaseY - px, px, 0, Math.PI * 2);
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = `700 8px ${mono}`;
      ctx.fillStyle = topCol;
      ctx.fillText(topLbl, cx, sBaseY + 13);
      ctx.font = `600 7.2px ${mono}`;
      ctx.fillStyle = botCol;
      ctx.fillText(botLbl, cx, sBaseY + 24);
    };

    const fmtR = (bodyRef: BodyRecord, rs: number, bhFlag: boolean) =>
      rs >= 0.05
        ? `${rs.toFixed(2)} R☉`
        : `${Math.round((bodyRef.radius ?? 12000) / 1000).toLocaleString()} km${bhFlag ? '' : ''}`;

    drawMiniStar(z2x + 26, solPx, '#fef08a', '#f59e0b', 'SOL', '1.0 R☉', '#fde68a', '#64748b');
    drawMiniStar(
      z2x + 86,
      aPx,
      isBh ? '#000000' : getStarColor(b.subType),
      isBh ? '#fbbf24' : '#ffffff',
      (b.displaySuffix || 'A').slice(0, 7).toUpperCase(),
      fmtR(b, rSolA, isBh),
      '#ffffff',
      isBh ? '#fbbf24' : '#38bdf8'
    );
    drawMiniStar(
      z2x + 148,
      bPx,
      compIsBh ? '#000000' : getStarColor(companion.subType),
      compIsBh ? '#fbbf24' : '#7dd3fc',
      (companion.displaySuffix || 'B').slice(0, 7).toUpperCase(),
      fmtR(companion, rSolB, compIsBh),
      '#7dd3fc',
      '#e2e8f0'
    );

    // Right column: Full 2nd Star / Companion Dossier Table + Dual-Marker Blackbody Bar!
    const mx = z2x + 184;
    const mw = 144;
    const compClassFull = compIsBh
      ? 'BLACK HOLE'
      : `${(compSubUp || 'STAR').replace(/_.*$/, '')}${companion.starSubclass ?? ''} ${companion.luminosity || ''}`.trim();
    const compRadTxt = compRSol !== null && compRSol >= 0.05
      ? `${compRSol.toFixed(2)} R☉`
      : companion.radius
        ? `${Math.round(companion.radius / 1000).toLocaleString()} km`
        : '—';
    const compTempTxt = compIsBh
      ? 'SINGULARITY'
      : companion.surfaceTemperature
        ? `${Math.round(companion.surfaceTemperature).toLocaleString()} K`
        : '—';
    const z2CompRows: [string, string, string][] = [
      ['2ND STAR', `${(companion.displaySuffix || 'B').slice(0, 4).toUpperCase()} · ${compClassFull}`.slice(0, 15), '#7dd3fc'],
      ['2ND MASS', companion.mass != null ? `${companion.mass.toFixed(2)} M☉` : '—', '#ffffff'],
      ['2ND RAD', compRadTxt, '#fde68a'],
      ['2ND TEMP', compTempTxt, '#e2e8f0']
    ];
    z2CompRows.forEach(([k, v, col], idx) => {
      const ry = plateY + 42 + idx * 15.5;
      ctx.textAlign = 'left';
      ctx.font = `600 8.5px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(k, mx, ry);
      ctx.textAlign = 'right';
      ctx.font = `700 8.5px ${mono}`;
      ctx.fillStyle = col;
      ctx.fillText(truncateText(ctx, v, 88), mx + mw, ry);
    });

    // Dual-Star Planck Blackbody Strip (crimson marker = Primary A, cyan marker = Companion B)
    const bbY = plateY + 104;
    const segColors = ['#ef4444', '#f59e0b', '#fef08a', '#ffffff', '#38bdf8'];
    segColors.forEach((sc, i) => {
      ctx.fillStyle = sc;
      ctx.fillRect(mx + (i * mw) / 5, bbY, mw / 5 + 0.5, 6);
    });
    if (!isBh && b.surfaceTemperature && b.surfaceTemperature > 100) {
      const tNormA = Math.max(0.02, Math.min(0.98, (Math.log10(b.surfaceTemperature) - 3.3) / 1.4));
      ctx.fillStyle = '#ff2e4c';
      ctx.fillRect(mx + tNormA * mw - 1.5, bbY - 2, 3, 10);
    }
    if (!compIsBh && companion.surfaceTemperature && companion.surfaceTemperature > 100) {
      const tNormB = Math.max(0.02, Math.min(0.98, (Math.log10(companion.surfaceTemperature) - 3.3) / 1.4));
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(mx + tNormB * mw - 1.5, bbY - 2, 3, 10);
    }
  } else {
    // Baseline ruler for Sol vs Subject
    const sBaseY = plateY + 90;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(z2x, sBaseY); ctx.lineTo(z2x + 168, sBaseY);
    ctx.stroke();
    ctx.restore();

    const rSolSafe = rSol ?? (isNeutron ? 0.00002 : isWhiteDwarf ? 0.014 : 1.0);
    let solPx: number;
    let objPx: number;
    if (rSolSafe >= 1) {
      objPx = Math.min(27, Math.max(15, 13 + Math.log10(rSolSafe) * 10));
      solPx = Math.max(4, objPx / Math.min(rSolSafe, 6.5));
    } else {
      solPx = 24;
      objPx = Math.max(3.5, solPx * Math.max(0.14, Math.pow(rSolSafe, 0.35)));
    }

    // 1.0 R☉ Sol reference circle
    const solCx = z2x + 32;
    ctx.beginPath();
    ctx.arc(solCx, sBaseY - solPx, solPx, 0, Math.PI * 2);
    ctx.fillStyle = '#fef08a';
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = '#fde68a';
    ctx.fillText('SOL', solCx, sBaseY + 14);
    ctx.font = `600 7.5px ${mono}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText('1.0 R☉', solCx, sBaseY + 25);

    // Subject star / remnant circle (oblate if fast-spinning star!)
    const objCx = z2x + 114;
    const starOblate = !isBh ? computeHydrostaticOblateness(b) : 0;
    const objRy = objPx * (1 - starOblate);
    ctx.beginPath();
    ctx.ellipse(objCx, sBaseY - objRy, objPx, objRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = isBh ? '#000000' : getStarColor(b.subType);
    ctx.fill();
    ctx.strokeStyle = isBh ? '#fbbf24' : isNeutron || isWhiteDwarf ? '#7dd3fc' : '#ffffff';
    ctx.lineWidth = isBh ? 1.8 : 1.2;
    ctx.stroke();

    ctx.font = `700 8.5px ${mono}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText((b.displaySuffix || b.displayName || 'STAR').slice(0, 10).toUpperCase(), objCx, sBaseY + 14);
    ctx.font = `700 7.5px ${mono}`;
    ctx.fillStyle = isBh ? '#fbbf24' : '#38bdf8';
    const rLabel = rSolSafe >= 0.05
      ? `${rSolSafe.toFixed(2)} R☉${isBh ? ' (R_s)' : ''}`
      : `${Math.round((b.radius ?? 12000) / 1000).toLocaleString()} km`;
    ctx.fillText(rLabel, objCx, sBaseY + 25);

    // Right column inside Zone 2: physical metrics + Planck Blackbody spectrum bar
    const mx = z2x + 184;
    const mw = 142;
    const lumS = !isBh ? estimateStarLuminositySolar(b) : null;
    const vEscStr = isBh
      ? '1.00 c'
      : vEsc !== null
        ? (vEsc >= 10_000 ? `${(vEsc / SPEED_OF_LIGHT_KMS).toFixed(2)} c` : `${Math.round(vEsc).toLocaleString()} km/s`)
        : '—';
    const z2Rows: [string, string, string][] = isBh
      ? [
          ['MASS', b.mass ? (b.mass >= 1000 ? `${(b.mass / 1000).toFixed(1)}k M☉` : `${b.mass.toFixed(2)} M☉`) : '—', '#ffffff'],
          ['LENSING', 'EINSTEIN RING', '#38bdf8'],
          ['KERR SPIN', kerr ? `a* = ${kerr.kerrSpin.toFixed(2)}` : 'a* = 0.50', '#fde68a'],
          ['V_ESC', '1.00 c', '#fb7185']
        ]
      : [
          ['LUMINOSITY', lumS !== null ? (lumS >= 100 ? `${Math.round(lumS).toLocaleString()} L☉` : `${lumS.toFixed(2)} L☉`) : '—', '#fef08a'],
          ['V_ESC', vEscStr, '#34d399'],
          ['OBLATE', starOblate >= 0.01 ? `f = ${starOblate.toFixed(2)}` : 'SPHERICAL', '#fbbf24'],
          ['TEMP', b.surfaceTemperature ? `${Math.round(b.surfaceTemperature).toLocaleString()} K` : '—', '#ffffff']
        ];

    z2Rows.forEach(([k, v, col], idx) => {
      const ry = plateY + 42 + idx * 15.5;
      ctx.textAlign = 'left';
      ctx.font = `600 9px ${mono}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(k, mx, ry);
      ctx.textAlign = 'right';
      ctx.font = `700 9px ${mono}`;
      ctx.fillStyle = col;
      ctx.fillText(v, mx + mw, ry);
    });

    // Planck Blackbody Spectrum Strip (M -> K -> G -> F/A -> O/B/N)
    const bbY = plateY + 104;
    const segColors = ['#ef4444', '#f59e0b', '#fef08a', '#ffffff', '#38bdf8'];
    segColors.forEach((sc, i) => {
      ctx.fillStyle = sc;
      ctx.fillRect(mx + (i * mw) / 5, bbY, mw / 5 + 0.5, 6);
    });
    if (!isBh && b.surfaceTemperature && b.surfaceTemperature > 100) {
      const tNorm = Math.max(0.02, Math.min(0.98, (Math.log10(b.surfaceTemperature) - 3.3) / 1.4));
      ctx.fillStyle = '#ff2e4c';
      ctx.fillRect(mx + tNorm * mw - 1.5, bbY - 2, 3, 10);
    }
  }

  // Zone 3 (Right): Clean 2x2 Telemetry Readout
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(zone3X + 0.5, plateY + 12); ctx.lineTo(zone3X + 0.5, H - 28);
  ctx.stroke();

  const metrics = meta.analysis.metrics;
  const startX = zone3X + 18;
  const colW = 148;
  metrics.slice(0, 4).forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const mx = startX + col * colW;
    const my = plateY + 32 + row * 48;
    ctx.textAlign = 'left';
    ctx.font = `700 9.5px ${mono}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(m.label, mx, my);
    ctx.font = `800 14px ${mono}`;
    ctx.fillStyle = idx === 0 && isBh ? '#fde68a' : idx === 0 && (isNeutron || isWhiteDwarf) ? '#7dd3fc' : '#ffffff';
    ctx.fillText(m.value, mx, my + 19);
  });

  // Film-edge credit
  ctx.textAlign = 'right';
  ctx.font = `600 9px ${mono}`;
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.fillText('C.E.P.H.E.U.S.  ·  BY 404NYANFOUND', W - 20, H - 5.5);
  ctx.textAlign = 'left';
}


// ============================================================================
// TEST RENDER GENERATOR (USED BY SETTINGS -> DISCORD TEST PLATE BUTTONS)
// ============================================================================
export type SamplePlatePreset = 'elw_planet' | 'gas_giant' | 'neutron_pulsar' | 'black_hole';

export function generateSampleTestPlate(
  preset: SamplePlatePreset,
  commanderName = '404NyanFound',
  shipName = 'E.X.V. Cepheid Horizon'
): { pngDataUrl: string; title: string; headline: string; whyInteresting: string; fileName: string } {
  const mockCanvas = document.createElement('canvas');
  mockCanvas.width = 1920;
  mockCanvas.height = 1080;
  const g = mockCanvas.getContext('2d')!;
  g.scale(1.5, 1.5);

  // Rich procedural deep-space mock frame centered at (640, 360) — identical to WebGL camera center!
  const bg = g.createRadialGradient(640, 360, 20, 640, 360, 620);
  bg.addColorStop(0, preset === 'black_hole' ? '#171124' : preset === 'neutron_pulsar' ? '#0b192c' : '#0b1424');
  bg.addColorStop(1, '#020305');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1280, 720);

  // Deterministic background stars
  for (let i = 0; i < 240; i++) {
    const sx = ((i * 7919) % 1260) + 10;
    const sy = ((i * 4211) % 700) + 10;
    const sr = 0.6 + ((i * 37) % 10) * 0.12;
    g.fillStyle = i % 5 === 0 ? 'rgba(186,230,253,0.8)' : i % 7 === 0 ? 'rgba(254,240,138,0.75)' : 'rgba(255,255,255,0.65)';
    g.beginPath();
    g.arc(sx, sy, sr, 0, Math.PI * 2);
    g.fill();
  }

  const hostStar: BodyRecord = {
    id: 1, systemAddress: 999999, bodyId: 0,
    name: 'Byaa Aerb EF-A D6 A', displayName: 'Byaa Aerb EF-A D6 A', displaySuffix: 'A',
    category: 'Star', subType: 'F', starSubclass: 6, luminosity: 'Vb', scanType: 'Detailed',
    parentBodyId: null, parentType: null, parentsJson: null, distanceFromArrivalLS: 0,
    mass: 1.28, radius: 815_000_000, surfaceGravity: null, surfaceTemperature: 6420,
    surfacePressure: null, atmosphere: null, atmosphereType: null, atmosphereCompositionJson: null,
    compositionJson: null, volcanism: null, reserveLevel: null, terraformState: null,
    landable: false, tidalLock: false, ageMY: 3120, absoluteMagnitude: 3.9,
    semiMajorAxis: null, eccentricity: null, orbitalInclination: null, periapsis: null,
    orbitalPeriod: null, ascendingNode: null, meanAnomaly: null, rotationPeriod: 162000,
    axialTilt: 0.04, rings: [], materials: [], signals: [],
    wasDiscovered: false, wasMapped: false, wasFootfalled: false,
    firstDiscoveredByCmdr: true, firstMappedByCmdr: false, edsmFirstDiscoverer: null,
    isMappedByCmdr: false, dssProbesUsed: null, dssEfficiencyTarget: null, dssEfficiencyAchieved: false,
    estimatedFssValue: 3200, estimatedCurrentValue: 3200, estimatedPotentialDssValue: 3200,
    estimatedHonkValue: 1200, isHighValue: false,
    scannedAt: new Date().toISOString()
  };

  let body: BodyRecord;
  let allBodies: BodyRecord[] = [hostStar];
  let recordBadge: PersonalRecordBadge | null = null;
  let systemDisplayName = 'BYAA AERB EF-A D6';
  let distanceFromSol = 13898;

  if (preset === 'elw_planet') {
    // Draw ringed Earth-Like World centered at (640, 360)
    g.save();
    g.translate(640, 360);
    g.rotate(-0.22);
    g.beginPath();
    g.ellipse(0, 0, 260, 60, 0, Math.PI, Math.PI * 2);
    g.strokeStyle = 'rgba(186,230,253,0.48)';
    g.lineWidth = 24;
    g.stroke();
    g.restore();

    const pGrad = g.createRadialGradient(585, 310, 18, 640, 360, 155);
    pGrad.addColorStop(0, '#60a5fa');
    pGrad.addColorStop(0.42, '#1d5f9c');
    pGrad.addColorStop(0.78, '#0c2648');
    pGrad.addColorStop(1, '#030712');
    g.beginPath();
    g.arc(640, 360, 146, 0, Math.PI * 2);
    g.fillStyle = pGrad;
    g.fill();

    // Soft atmospheric limb glow
    const atm = g.createRadialGradient(640, 360, 134, 640, 360, 164);
    atm.addColorStop(0, 'rgba(56,189,248,0)');
    atm.addColorStop(0.65, 'rgba(56,189,248,0.42)');
    atm.addColorStop(1, 'rgba(56,189,248,0)');
    g.beginPath();
    g.arc(640, 360, 164, 0, Math.PI * 2);
    g.fillStyle = atm;
    g.fill();

    g.save();
    g.translate(640, 360);
    g.rotate(-0.22);
    g.beginPath();
    g.ellipse(0, 0, 260, 60, 0, 0, Math.PI);
    g.strokeStyle = 'rgba(203,233,255,0.72)';
    g.lineWidth = 20;
    g.stroke();
    g.restore();

    body = {
      ...hostStar,
      id: 4, bodyId: 4,
      name: 'Byaa Aerb EF-A D6 A 4', displayName: 'Byaa Aerb EF-A D6 A 4', displaySuffix: 'A 4',
      category: 'Planet', subType: 'Earthlike body', parentBodyId: 0, parentType: 'Star',
      distanceFromArrivalLS: 1422, mass: 1.52, radius: 7_964_000, surfaceGravity: 9.61,
      surfaceTemperature: 289, surfacePressure: 115_500,
      atmosphere: 'suitable for water-based life', atmosphereType: 'EarthLike',
      atmosphereCompositionJson: JSON.stringify([
        { Name: 'Nitrogen', Percent: 74.1 },
        { Name: 'Oxygen', Percent: 23.4 },
        { Name: 'Water', Percent: 2.1 }
      ]),
      compositionJson: JSON.stringify({ Rock: 0.67, Metal: 0.33, Ice: 0.0 }),
      terraformState: null, landable: false, tidalLock: true,
      semiMajorAxis: 1.18 * AU_METERS, eccentricity: 0.042, orbitalInclination: 1.8,
      orbitalPeriod: 412.6 * 86400, meanAnomaly: 38, rotationPeriod: 412.6 * 86400, axialTilt: 0.39,
      rings: [{ name: 'A 4 A Ring', ringClass: 'eRingClass_Icy', massMT: 1.2e10, innerRad: 1.1e7, outerRad: 2.4e7 }],
      estimatedCurrentValue: 1_120_000, estimatedPotentialDssValue: 4_120_000
    };
    allBodies = [hostStar, body];
  } else if (preset === 'gas_giant') {
    g.save();
    g.translate(640, 360);
    g.rotate(-0.18);
    g.beginPath();
    g.ellipse(0, 0, 290, 64, 0, Math.PI, Math.PI * 2);
    g.strokeStyle = 'rgba(234,216,182,0.45)';
    g.lineWidth = 30;
    g.stroke();
    g.restore();

    const gGrad = g.createRadialGradient(585, 315, 18, 640, 360, 150);
    gGrad.addColorStop(0, '#f5d0a9');
    gGrad.addColorStop(0.5, '#c98856');
    gGrad.addColorStop(0.85, '#5c3422');
    gGrad.addColorStop(1, '#08060a');
    g.beginPath();
    g.ellipse(640, 360, 142, 128, 0, 0, Math.PI * 2);
    g.fillStyle = gGrad;
    g.fill();

    // Moon eclipse dot on cloud deck
    g.beginPath();
    g.arc(680, 344, 9, 0, Math.PI * 2);
    g.fillStyle = 'rgba(2,4,8,0.92)';
    g.fill();

    g.save();
    g.translate(640, 360);
    g.rotate(-0.18);
    g.beginPath();
    g.ellipse(0, 0, 290, 64, 0, 0, Math.PI);
    g.strokeStyle = 'rgba(244,228,196,0.72)';
    g.lineWidth = 26;
    g.stroke();
    g.restore();

    body = {
      ...hostStar,
      id: 10, bodyId: 10,
      name: 'Byaa Aerb EF-A D6 A 10', displayName: 'Byaa Aerb EF-A D6 A 10', displaySuffix: 'A 10',
      category: 'Planet', subType: 'Sudarsky class I gas giant', parentBodyId: 0, parentType: 'Star',
      distanceFromArrivalLS: 4760, mass: 95.2, radius: 60_268_000, surfaceGravity: 10.44,
      surfaceTemperature: 142, surfacePressure: 0,
      atmosphere: 'gas giant', atmosphereType: 'GasGiant',
      atmosphereCompositionJson: JSON.stringify([
        { Name: 'Hydrogen', Percent: 75.8 },
        { Name: 'Helium', Percent: 24.2 }
      ]),
      semiMajorAxis: 9.54 * AU_METERS, eccentricity: 0.056, orbitalInclination: 2.5,
      orbitalPeriod: 10759 * 86400, meanAnomaly: 52, rotationPeriod: 9.8 * 3600, axialTilt: 0.25,
      rings: [
        { name: 'A 10 A Ring', ringClass: 'eRingClass_Icy', massMT: 5e11, innerRad: 8e7, outerRad: 1.5e8 },
        { name: 'A 10 B Ring', ringClass: 'eRingClass_Icy', massMT: 9e11, innerRad: 1.55e8, outerRad: 2.6e8 }
      ],
      estimatedCurrentValue: 112_000, estimatedPotentialDssValue: 482_000
    };
    const mockMoons: BodyRecord[] = Array.from({ length: 6 }, (_, i) => ({
      ...hostStar, id: 100 + i, bodyId: 100 + i,
      name: `Byaa Aerb EF-A D6 A 10 ${String.fromCharCode(97 + i)}`,
      displayName: `Byaa Aerb EF-A D6 A 10 ${String.fromCharCode(65 + i)}`,
      displaySuffix: `A 10 ${String.fromCharCode(65 + i)}`,
      category: 'Planet', subType: 'Icy body', parentBodyId: 10, parentType: 'Planet',
      radius: 1_400_000, mass: 0.015
    }));
    allBodies = [hostStar, body, ...mockMoons];
    recordBadge = { key: 'most_moons', title: 'MOST MOONS SYSTEM', value: '6 MOONS' };
  } else if (preset === 'neutron_pulsar') {
    systemDisplayName = "JACKSON'S LIGHTHOUSE";
    distanceFromSol = 139;
    g.save();
    g.translate(640, 340);
    g.rotate(0.38);
    const jUp = g.createLinearGradient(0, 0, 0, -280);
    jUp.addColorStop(0, 'rgba(224,242,254,0.95)');
    jUp.addColorStop(0.35, 'rgba(56,189,248,0.65)');
    jUp.addColorStop(1, 'rgba(56,189,248,0)');
    g.fillStyle = jUp;
    g.beginPath(); g.moveTo(-8, -10); g.lineTo(8, -10); g.lineTo(84, -285); g.lineTo(-84, -285); g.closePath(); g.fill();
    const jDn = g.createLinearGradient(0, 0, 0, 280);
    jDn.addColorStop(0, 'rgba(224,242,254,0.95)');
    jDn.addColorStop(0.35, 'rgba(56,189,248,0.65)');
    jDn.addColorStop(1, 'rgba(56,189,248,0)');
    g.fillStyle = jDn;
    g.beginPath(); g.moveTo(-8, 10); g.lineTo(8, 10); g.lineTo(84, 285); g.lineTo(-84, 285); g.closePath(); g.fill();
    g.restore();

    const core = g.createRadialGradient(640, 340, 4, 640, 340, 62);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.32, '#7dd3fc');
    core.addColorStop(1, 'rgba(56,189,248,0)');
    g.fillStyle = core;
    g.beginPath(); g.arc(640, 340, 62, 0, Math.PI * 2); g.fill();

    body = {
      ...hostStar,
      name: "Jackson's Lighthouse", displayName: "Jackson's Lighthouse", displaySuffix: 'A',
      category: 'Star', subType: 'N', starSubclass: null, luminosity: 'VII',
      mass: 1.44, radius: 12_400, surfaceTemperature: 6_840_000, ageMY: 4120, rotationPeriod: 0.08,
      firstDiscoveredByCmdr: false
    };
    allBodies = [body];
  } else {
    systemDisplayName = 'SAGITTARIUS A*';
    distanceFromSol = 25900;
    const halo = g.createRadialGradient(640, 340, 58, 640, 340, 225);
    halo.addColorStop(0, '#000000');
    halo.addColorStop(0.28, '#000000');
    halo.addColorStop(0.33, 'rgba(251,191,36,0.92)');
    halo.addColorStop(0.45, 'rgba(249,115,22,0.42)');
    halo.addColorStop(0.75, 'rgba(56,189,248,0.14)');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = halo;
    g.beginPath(); g.arc(640, 340, 225, 0, Math.PI * 2); g.fill();

    g.beginPath();
    g.ellipse(640, 340, 235, 42, 0, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(249,115,22,0.78)';
    g.lineWidth = 16;
    g.stroke();

    g.beginPath();
    g.arc(644, 340, 74, 0, Math.PI * 2);
    g.fillStyle = '#000000';
    g.fill();
    g.strokeStyle = '#fbbf24';
    g.lineWidth = 2.2;
    g.stroke();

    g.beginPath();
    g.ellipse(640, 344, 232, 42, 0, 0.1, Math.PI - 0.1);
    g.strokeStyle = 'rgba(255,247,237,0.88)';
    g.lineWidth = 8;
    g.stroke();

    body = {
      ...hostStar,
      name: 'Sagittarius A*', displayName: 'Sagittarius A*', displaySuffix: 'A*',
      category: 'Star', subType: 'SupermassiveBlackHole', starSubclass: null, luminosity: 'I',
      mass: 516_608, radius: 12_670_000_000, surfaceTemperature: 0, ageMY: 13_000, rotationPeriod: 420,
      firstDiscoveredByCmdr: false
    };
    allBodies = [body];
  }

  const analysis = classifyNotableBody(body, allBodies, undefined, recordBadge);
  const pngDataUrl = renderNasaTelemetryPlate(mockCanvas, {
    systemName: systemDisplayName,
    systemDisplayName,
    distanceFromSol,
    body,
    allBodies,
    dataSource: 'local',
    analysis,
    commanderName,
    shipName,
    recordBadge,
    captureScaleMode: 'true_1to1'
  });

  return {
    pngDataUrl,
    title: body.displayName,
    headline: analysis.headline,
    whyInteresting: analysis.whyInteresting,
    fileName: `CEPHEUS_TestPlate_${preset}.png`
  };
}

/**
 * Draws the C.E.P.H.E.U.S. octagonal deep-space mission patch directly onto a 2D canvas
 * so NASA Telemetry Plates carry a razor-sharp vector mission insignia with zero async image races.
 */
