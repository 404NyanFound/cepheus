export type HeroTextureRes = '1k' | '2k' | '4k';
export type PlateOutputRes = '1080p' | '4k';
export type GeometryDetail = 'standard' | 'ultra';
/** 0 = Smart Auto (165/120/60/30 Desktop ladder · 60/30 Stream Auto), or fixed cap 30 / 60 / 120 / 165 */
export type TargetFpsMode = 0 | 30 | 60 | 120 | 165;
export type EffectiveFpsCap = 30 | 60 | 120 | 165;
export type AutoFpsState = 'fixed165' | 'fixed120' | 'fixed60' | 'fixed30' | 'auto_active' | 'auto_idle' | 'auto_load';

export interface GraphicsPrefs {
  /** Maximum parallel Web Worker threads for high-priority hero & plate texture bakes (1..16) */
  maxRenderWorkers: number;
  /** Maximum parallel Web Worker threads used by idle whole-system background 4K streaming (0..maxRenderWorkers) */
  bg4kWorkers: number;
  /** Target streaming resolution for focused, landed, and single-body plate worlds */
  heroTextureRes: HeroTextureRes;
  /** Silently stream all planets in the active star system to Hero resolution in the background */
  backgroundSystemStreaming: boolean;
  /** Maximum number of Hero (4K/2K/1K) planet texture packs kept hot in GPU VRAM */
  heroVramCacheLimit: number;
  /** Texture anisotropic filtering level (clamped to GPU maxAnisotropy) */
  anisotropy: 2 | 4 | 8 | 16;
  /** Planetary sphere & ring mesh tessellation detail */
  geometryDetail: GeometryDetail;
  /** Output PNG dimensions for saved & Discord Telemetry Plates */
  plateResolution: PlateOutputRes;
  /** Render WebGL at 4K (3840×2160) and downsample into 1080p plates for true 4× SSAA */
  plate4kSupersampling: boolean;
  /** Target 3D viewport frame rate mode (0 = Smart Auto, 60 = full smooth, 30 = stream GPU saver) */
  targetFps: TargetFpsMode;
  /** Automatically coast down to 30 FPS after ~4s of idle cruising and wake instantly on interaction/glide */
  autoIdleFps: boolean;
}

const STORAGE_KEY = 'cepheus.graphics.prefs.v1';

export function getMaxSupportedWorkers(): number {
  const threads = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 8) : 8;
  return Math.max(2, Math.min(16, threads - 2));
}

export function getDefaultGraphicsPrefs(): GraphicsPrefs {
  const maxW = getMaxSupportedWorkers();
  const defWorkers = Math.min(maxW, maxW >= 12 ? 8 : Math.min(4, maxW));
  const defBg = Math.max(1, Math.min(4, Math.floor(defWorkers / 2)));
  return {
    maxRenderWorkers: defWorkers,
    bg4kWorkers: defBg,
    heroTextureRes: '4k',
    backgroundSystemStreaming: true,
    heroVramCacheLimit: 64,
    anisotropy: 8,
    geometryDetail: 'ultra',
    plateResolution: '1080p',
    plate4kSupersampling: true,
    targetFps: 0,
    autoIdleFps: true
  };
}

export const GRAPHICS_PRESETS: Record<'laptop' | 'balanced' | 'ultra4k' | 'extreme', { label: string; desc: string; build: () => GraphicsPrefs }> = {
  laptop: {
    label: 'LOW / LAPTOP',
    desc: '1K hero · 2 workers · focused-only streaming',
    build: () => ({
      maxRenderWorkers: 2,
      bg4kWorkers: 0,
      heroTextureRes: '1k',
      backgroundSystemStreaming: false,
      heroVramCacheLimit: 12,
      anisotropy: 4,
      geometryDetail: 'standard',
      plateResolution: '1080p',
      plate4kSupersampling: false,
      targetFps: 30,
      autoIdleFps: true
    })
  },
  balanced: {
    label: 'HIGH / BALANCED',
    desc: '2K hero · 4 workers · gentle 2-worker sweep',
    build: () => ({
      maxRenderWorkers: Math.min(4, getMaxSupportedWorkers()),
      bg4kWorkers: 2,
      heroTextureRes: '2k',
      backgroundSystemStreaming: true,
      heroVramCacheLimit: 32,
      anisotropy: 8,
      geometryDetail: 'ultra',
      plateResolution: '1080p',
      plate4kSupersampling: true,
      targetFps: 60,
      autoIdleFps: true
    })
  },
  ultra4k: {
    label: 'ULTRA / 4K',
    desc: '4K hero · 8 workers · 64-planet VRAM cache',
    build: () => ({
      maxRenderWorkers: Math.min(8, getMaxSupportedWorkers()),
      bg4kWorkers: Math.min(4, Math.max(2, Math.floor(getMaxSupportedWorkers() / 3))),
      heroTextureRes: '4k',
      backgroundSystemStreaming: true,
      heroVramCacheLimit: 64,
      anisotropy: 8,
      geometryDetail: 'ultra',
      plateResolution: '1080p',
      plate4kSupersampling: true,
      targetFps: 60,
      autoIdleFps: true
    })
  },
  extreme: {
    label: 'EXTREME / 24GB+16C',
    desc: '4K hero · 12 workers · 16× AF · 128-planet cache',
    build: () => {
      const maxW = getMaxSupportedWorkers();
      return {
        maxRenderWorkers: Math.min(12, maxW),
        bg4kWorkers: Math.min(6, Math.max(2, Math.floor(maxW / 2))),
        heroTextureRes: '4k',
        backgroundSystemStreaming: true,
        heroVramCacheLimit: 128,
        anisotropy: 16,
        geometryDetail: 'ultra',
        plateResolution: '1080p',
        plate4kSupersampling: true,
        targetFps: 0,
        autoIdleFps: true
      };
    }
  }
};

export function heroResToDimensions(res: HeroTextureRes): { w: number; h: number; tag: string } {
  if (res === '1k') return { w: 1024, h: 512, tag: 'uhd1k' };
  if (res === '2k') return { w: 2048, h: 1024, tag: 'uhd2k' };
  return { w: 4096, h: 2048, tag: 'uhd4k' };
}

export function plateResToDimensions(res: PlateOutputRes): { width: number; height: number; scale: number } {
  if (res === '4k') return { width: 3840, height: 2160, scale: 3.0 };
  return { width: 1920, height: 1080, scale: 1.5 };
}

let cachedPrefs: GraphicsPrefs | null = null;
const listeners = new Set<(prefs: GraphicsPrefs) => void>();

function sanitizePrefs(raw: Partial<GraphicsPrefs> | null | undefined): GraphicsPrefs {
  const def = getDefaultGraphicsPrefs();
  const maxW = getMaxSupportedWorkers();
  const maxRenderWorkers = Math.max(1, Math.min(maxW, Math.round(raw?.maxRenderWorkers ?? def.maxRenderWorkers)));
  const bg4kWorkers = Math.max(0, Math.min(maxRenderWorkers, Math.round(raw?.bg4kWorkers ?? def.bg4kWorkers)));
  const heroTextureRes: HeroTextureRes =
    raw?.heroTextureRes === '1k' || raw?.heroTextureRes === '2k' || raw?.heroTextureRes === '4k'
      ? raw.heroTextureRes
      : def.heroTextureRes;
  const heroVramCacheLimit = [12, 32, 64, 128].includes(raw?.heroVramCacheLimit as number)
    ? (raw!.heroVramCacheLimit as number)
    : def.heroVramCacheLimit;
  const anisotropy: 2 | 4 | 8 | 16 =
    raw?.anisotropy === 2 || raw?.anisotropy === 4 || raw?.anisotropy === 8 || raw?.anisotropy === 16
      ? raw.anisotropy
      : def.anisotropy;
  const geometryDetail: GeometryDetail =
    raw?.geometryDetail === 'standard' || raw?.geometryDetail === 'ultra'
      ? raw.geometryDetail
      : def.geometryDetail;
  const plateResolution: PlateOutputRes =
    raw?.plateResolution === '1080p' || raw?.plateResolution === '4k'
      ? raw.plateResolution
      : def.plateResolution;
  return {
    maxRenderWorkers,
    bg4kWorkers,
    heroTextureRes,
    backgroundSystemStreaming: typeof raw?.backgroundSystemStreaming === 'boolean' ? raw.backgroundSystemStreaming : def.backgroundSystemStreaming,
    heroVramCacheLimit,
    anisotropy,
    geometryDetail,
    plateResolution,
    plate4kSupersampling: typeof raw?.plate4kSupersampling === 'boolean' ? raw.plate4kSupersampling : def.plate4kSupersampling,
    targetFps:
      raw?.targetFps === 0 ||
      raw?.targetFps === 30 ||
      raw?.targetFps === 60 ||
      raw?.targetFps === 120 ||
      raw?.targetFps === 165
        ? raw.targetFps
        : def.targetFps,
    autoIdleFps: typeof raw?.autoIdleFps === 'boolean' ? raw.autoIdleFps : def.autoIdleFps
  };
}

export function loadGraphicsPrefs(): GraphicsPrefs {
  if (cachedPrefs) return cachedPrefs;
  try {
    const str = window.localStorage.getItem(STORAGE_KEY);
    cachedPrefs = str ? sanitizePrefs(JSON.parse(str)) : getDefaultGraphicsPrefs();
  } catch {
    cachedPrefs = getDefaultGraphicsPrefs();
  }
  return cachedPrefs;
}

export function saveGraphicsPrefs(next: Partial<GraphicsPrefs>): GraphicsPrefs {
  const merged = sanitizePrefs({ ...loadGraphicsPrefs(), ...next });
  if (!isStreamViewport && next.targetFps !== undefined) {
    lastDesktopFpsEditMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }
  cachedPrefs = merged;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach(fn => fn(merged));
  return merged;
}

/**
 * Apply Graphics preferences broadcast from the C.E.P.H.E.U.S. backend (AppSettings.graphics)
 * so OBS Browser Source (?stream=1) stays 100% synced with Desktop Graphics settings in real time.
 * Only notifies subscribers if at least one sanitized setting actually changed.
 */
export function applyServerGraphicsPrefs(serverGfx: Partial<GraphicsPrefs> | null | undefined): GraphicsPrefs {
  const cur = loadGraphicsPrefs();
  if (!serverGfx) return cur;
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // Preserve Desktop 120/165 choice if a running older backend temporarily echoes back 60 on save
  const keepLocalHighFps =
    !isStreamViewport &&
    (cur.targetFps === 120 || cur.targetFps === 165) &&
    serverGfx.targetFps === 60 &&
    nowMs - lastDesktopFpsEditMs < 15000;
  const next = sanitizePrefs({
    ...serverGfx,
    targetFps: keepLocalHighFps ? cur.targetFps : (serverGfx.targetFps ?? cur.targetFps),
    autoIdleFps: typeof serverGfx.autoIdleFps === 'boolean' ? serverGfx.autoIdleFps : cur.autoIdleFps
  });
  const unchanged =
    cur.maxRenderWorkers === next.maxRenderWorkers &&
    cur.bg4kWorkers === next.bg4kWorkers &&
    cur.heroTextureRes === next.heroTextureRes &&
    cur.backgroundSystemStreaming === next.backgroundSystemStreaming &&
    cur.heroVramCacheLimit === next.heroVramCacheLimit &&
    cur.anisotropy === next.anisotropy &&
    cur.geometryDetail === next.geometryDetail &&
    cur.plateResolution === next.plateResolution &&
    cur.plate4kSupersampling === next.plate4kSupersampling &&
    cur.targetFps === next.targetFps &&
    cur.autoIdleFps === next.autoIdleFps;
  if (unchanged) return cur;
  cachedPrefs = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach(fn => fn(next));
  return next;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ev => {
    if (ev.key !== STORAGE_KEY || !ev.newValue) return;
    try {
      const next = sanitizePrefs(JSON.parse(ev.newValue));
      cachedPrefs = next;
      listeners.forEach(fn => fn(next));
    } catch {
      // ignore malformed storage
    }
  });
}

// Lightweight zero-React-overhead rolling WebGL FPS & Smart Multi-Tier Auto-FPS controller
// Desktop AUTO ladder: 165 -> 120 -> 60 -> 30 (idle or heavy load)
// Stream View (?stream=1): always stays at 60 AUTO (60 active / 30 idle or load), or 30 CAP if explicitly set.
let isStreamViewport =
  typeof window !== 'undefined' &&
  (new URLSearchParams(window.location.search).get('stream') === '1' ||
    new URLSearchParams(window.location.search).get('obs') === '1');
let lastDesktopFpsEditMs = 0;

export function setViewportStreamMode(isStream: boolean): void {
  isStreamViewport = isStream;
}

export function isStreamViewportActive(): boolean {
  return isStreamViewport;
}

const DESKTOP_AUTO_TIERS: readonly EffectiveFpsCap[] = [165, 120, 60, 30];
let fpsWindowStartMs = 0;
let fpsFrameCount = 0;
let fpsCurrentValue = 0;
let fpsLastReportMs = 0;
let viewportActiveUntilMs = 0;
let autoTierIndex = 0; // 0=165, 1=120, 2=60, 3=30 (clamped to >=2 on Stream View)
let autoTierHoldUntilMs = 0;
let autoTierSetAtMs = 0;
let autoLowFpsStreak = 0;
let autoLastEffectiveCap: EffectiveFpsCap = 60;

export function notifyViewportActivity(holdMs = 4200): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const nextUntil = now + holdMs;
  if (nextUntil > viewportActiveUntilMs) {
    viewportActiveUntilMs = nextUntil;
  }
}

if (typeof window !== 'undefined') {
  const wakeFast = () => notifyViewportActivity(4200);
  window.addEventListener('pointerdown', wakeFast, { passive: true });
  window.addEventListener('wheel', wakeFast, { passive: true });
  window.addEventListener('keydown', wakeFast, { passive: true });
  window.addEventListener(
    'pointermove',
    ev => {
      if (ev.buttons !== 0) wakeFast();
    },
    { passive: true }
  );
  // Start active for a few seconds on initial load so first transitions feel instant
  notifyViewportActivity(4500);
}

function resolveEffectiveMode(mode: TargetFpsMode): TargetFpsMode {
  // Stream output is max 60 FPS: keep Stream View on 60 AUTO unless user explicitly locked 30 CAP
  if (isStreamViewport) {
    return mode === 30 ? 30 : 0;
  }
  return mode;
}

export function getAutoFpsState(mode: TargetFpsMode, nowMs: number): AutoFpsState {
  const effMode = resolveEffectiveMode(mode);
  const idleEnabled = loadGraphicsPrefs().autoIdleFps;
  if (effMode === 30) return 'fixed30';
  if (idleEnabled && nowMs >= viewportActiveUntilMs) return 'auto_idle';
  if (effMode === 165) return 'fixed165';
  if (effMode === 120) return 'fixed120';
  if (effMode === 60) return 'fixed60';
  const minIdx = isStreamViewport ? 2 : 0;
  const curIdx = Math.max(minIdx, autoTierIndex);
  if (curIdx >= 3 && nowMs < autoTierHoldUntilMs) return 'auto_load';
  return 'auto_active';
}

export function getEffectiveTargetFps(mode: TargetFpsMode, nowMs: number): EffectiveFpsCap {
  const effMode = resolveEffectiveMode(mode);
  const idleEnabled = loadGraphicsPrefs().autoIdleFps;
  const isIdle = idleEnabled && effMode !== 30 && nowMs >= viewportActiveUntilMs;
  let cap: EffectiveFpsCap;
  if (isIdle) {
    cap = 30;
  } else if (effMode === 165 || effMode === 120 || effMode === 60 || effMode === 30) {
    cap = effMode;
  } else {
    const minIdx = isStreamViewport ? 2 : 0; // Stream caps at tier 2 (60 FPS); Desktop starts at tier 0 (165 FPS)
    if (autoTierIndex < minIdx) autoTierIndex = minIdx;
    // If cooldown expired while active, allow stepping back up one tier smoothly
    if (autoTierIndex > minIdx && nowMs >= autoTierHoldUntilMs) {
      autoTierIndex = Math.max(minIdx, autoTierIndex - 1);
      autoTierSetAtMs = nowMs;
      autoLowFpsStreak = 0;
    }
    cap = DESKTOP_AUTO_TIERS[autoTierIndex];
  }

  if (effMode === 0 && cap > autoLastEffectiveCap) {
    autoTierSetAtMs = nowMs;
    autoLowFpsStreak = 0;
  }
  autoLastEffectiveCap = cap;
  return cap;
}

/**
 * Exact phase-accumulator frame pacer so 30, 60, and 120 FPS caps hit accurate cadence
 * even on 165 Hz / 144 Hz / 240 Hz monitors, while 165 runs native uncapped VSync.
 */
export function createFramePacer(): { shouldRender: (cap: EffectiveFpsCap, nowMs: number) => boolean } {
  let nextAllowedMs = 0;
  let lastCap: EffectiveFpsCap = 165;
  return {
    shouldRender(cap: EffectiveFpsCap, nowMs: number): boolean {
      if (cap >= 165) {
        nextAllowedMs = nowMs;
        lastCap = cap;
        return true;
      }
      const budgetMs = 1000 / cap;
      if (cap !== lastCap || nextAllowedMs === 0 || nowMs - nextAllowedMs > budgetMs * 2.2) {
        lastCap = cap;
        nextAllowedMs = nowMs + budgetMs;
        return true;
      }
      // 2.0 ms VSync tolerance avoids skipping a frame that lands right near the VSync boundary
      if (nowMs + 2.0 < nextAllowedMs) {
        return false;
      }
      nextAllowedMs += budgetMs;
      if (nextAllowedMs < nowMs) {
        nextAllowedMs = nowMs + budgetMs;
      }
      return true;
    }
  };
}

export function reportRenderedFrame(nowMs: number): void {
  fpsLastReportMs = nowMs;
  if (fpsWindowStartMs === 0) {
    fpsWindowStartMs = nowMs;
    fpsFrameCount = 1;
    return;
  }
  fpsFrameCount++;
  const elapsed = nowMs - fpsWindowStartMs;
  if (elapsed >= 500) {
    fpsCurrentValue = Math.round((fpsFrameCount * 1000) / elapsed);
    fpsWindowStartMs = nowMs;
    fpsFrameCount = 0;

    // Smart multi-tier load adaptation in AUTO mode:
    // Desktop steps 165 -> 120 -> 60 -> 30 under sustained load; Stream steps 60 -> 30.
    const prefsNow = loadGraphicsPrefs();
    const effMode = resolveEffectiveMode(prefsNow.targetFps);
    const minIdx = isStreamViewport ? 2 : 0;
    const isIdleCoasting = prefsNow.autoIdleFps && nowMs >= viewportActiveUntilMs;
    if (effMode === 0 && !isIdleCoasting && nowMs - autoTierSetAtMs >= 1600) {
      const idx = Math.max(minIdx, autoTierIndex);
      const curTier = DESKTOP_AUTO_TIERS[idx];
      const dropThreshold = curTier === 165 ? 128 : curTier === 120 ? 92 : curTier === 60 ? 46 : 0;
      if (dropThreshold > 0 && fpsCurrentValue > 0 && fpsCurrentValue < dropThreshold) {
        autoLowFpsStreak++;
        if (autoLowFpsStreak >= 2 && idx < DESKTOP_AUTO_TIERS.length - 1) {
          autoTierIndex = idx + 1;
          autoTierSetAtMs = nowMs;
          autoTierHoldUntilMs = nowMs + 8000;
          autoLowFpsStreak = 0;
        }
      } else {
        autoLowFpsStreak = 0;
      }
    } else if (effMode !== 0) {
      autoTierIndex = minIdx;
      autoTierHoldUntilMs = 0;
      autoLowFpsStreak = 0;
    }
  }
}

export function getLiveRenderFps(): number {
  if (fpsLastReportMs === 0) return 0;
  if (performance.now() - fpsLastReportMs > 1500) return 0;
  return fpsCurrentValue;
}

export function getLiveFpsSnapshot(): {
  fps: number;
  mode: TargetFpsMode;
  effectiveMode: TargetFpsMode;
  effectiveCap: EffectiveFpsCap;
  state: AutoFpsState;
  autoIdleFps: boolean;
  isStream: boolean;
} {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const prefs = loadGraphicsPrefs();
  const mode = prefs.targetFps;
  const effectiveMode = resolveEffectiveMode(mode);
  const state = getAutoFpsState(mode, now);
  const effectiveCap = getEffectiveTargetFps(mode, now);
  return {
    fps: getLiveRenderFps(),
    mode,
    effectiveMode,
    effectiveCap,
    state,
    autoIdleFps: prefs.autoIdleFps,
    isStream: isStreamViewport
  };
}

export function subscribeGraphicsPrefs(listener: (prefs: GraphicsPrefs) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let cachedGpuLabel: string | null = null;
export function detectHardwareInfo(): { logicalThreads: number; maxWorkers: number; gpuRenderer: string } {
  const logicalThreads = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 8) : 8;
  const maxWorkers = getMaxSupportedWorkers();
  if (cachedGpuLabel === null) {
    try {
      const c = document.createElement('canvas');
      const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const raw = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
        // Clean ANGLE wrapper (e.g. "ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 Direct3D11...)") -> "NVIDIA GeForce RTX 3090"
        const angleMatch = raw.match(/ANGLE\s*\([^,]+,\s*([^,()]+?)(?:\s*\(|Direct3D|Vulkan|OpenGL|$)/i);
        cachedGpuLabel = (angleMatch ? angleMatch[1] : raw).trim() || 'WebGL2 Hardware GPU';
      } else {
        cachedGpuLabel = 'WebGL2 Hardware GPU';
      }
    } catch {
      cachedGpuLabel = 'WebGL2 Hardware GPU';
    }
  }
  return { logicalThreads, maxWorkers, gpuRenderer: cachedGpuLabel };
}
