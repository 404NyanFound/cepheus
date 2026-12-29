import * as THREE from 'three';
import { type BodyRecord } from '../types';
import {
  resolveStarPhysicsProfile,
  type AtmosphereOpticalModel,
  type RGB
} from './astrophysicsPresets';
import {
  bakePlanetBuffers,
  computePlanetPlaceholderMeta,
  type BakedPlanetBand,
  type BakedPlanetBuffers,
  type PlanetTextureMeta
} from './planetTextureKernel';
import { heroResToDimensions, loadGraphicsPrefs, subscribeGraphicsPrefs } from './graphicsPrefs';
import type { PlanetWorkerRequest, PlanetWorkerResponse } from './planetTextureWorker';

export interface ProceduralTexturePack {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  bumpMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  cloudMap?: THREE.Texture;
  cloudDriftRadPerSec?: number;
  emissiveMap?: THREE.Texture;
  emissiveColor?: number;
  emissiveIntensity?: number;
  roughness: number;
  metalness: number;
  atmoColor?: number;
  atmoOpacity?: number;
  atmoModel?: AtmosphereOpticalModel | null;
  auroraProfile?: { colorA: number; colorB: number; intensity: number } | null;
  geyserPlumeColor?: number | null;
  /** True planetary photometric BRDF mode: Lommel-Seeliger/Hapke regolith vs Minnaert gas-giant limb vs standard PBR */
  photometryMode?: 'standard' | 'lommel_seeliger' | 'minnaert';
  photometryParam?: number;
  /** Computed CIE 1931 primary surface/cloud albedo hex for physically accurate moon planet-shine bounce light */
  primarySpectralHex?: number;
}

const MAX_CACHE = 220;
const MAX_ULTRA_2K_CACHE = 8;
const MAX_SYSRAM_OFFLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4.0 GB hard SysRAM ceiling (auto-cleared on system jump!)
const textureCache = new Map<string, ProceduralTexturePack>();
const ultraTextureCache = new Map<string, ProceduralTexturePack>();
const ultra4kCache = new Map<string, ProceduralTexturePack>();
const heroRawBuffers = new Map<string, BakedPlanetBuffers>();
const heroSysRamCache = new Map<string, BakedPlanetBuffers>();
const ringTextureCache = new Map<string, THREE.CanvasTexture>();

let activeTextureSystemAddress: number | null = null;
let pinnedHeroBodyId: number | null = null;
let heroEvictionHandler: ((systemAddress: number, bodyId: number) => void) | null = null;

function parseKeySysBody(key: string): { sys: number; bodyId: number } {
  const i1 = key.indexOf(':');
  const i2 = i1 >= 0 ? key.indexOf(':', i1 + 1) : -1;
  if (i1 < 0 || i2 < 0) return { sys: -1, bodyId: -1 };
  return {
    sys: Number(key.slice(0, i1)),
    bodyId: Number(key.slice(i1 + 1, i2))
  };
}

function estimateRawBuffersBytes(buf: BakedPlanetBuffers | undefined): number {
  if (!buf) return 0;
  return (
    buf.colorData.byteLength +
    buf.normData.byteLength +
    (buf.roughData?.byteLength ?? 0) +
    (buf.cloudData?.byteLength ?? 0) +
    (buf.emData?.byteLength ?? 0)
  );
}

function getSysRamOffloadBytes(): number {
  let total = 0;
  for (const buf of heroSysRamCache.values()) total += estimateRawBuffersBytes(buf);
  return total;
}

function stashBuffersInSysRam(key: string, buf: BakedPlanetBuffers): boolean {
  const needed = estimateRawBuffersBytes(buf);
  if (needed <= 0 || needed > MAX_SYSRAM_OFFLOAD_BYTES) return false;
  if (heroSysRamCache.has(key)) {
    heroSysRamCache.delete(key);
    heroSysRamCache.set(key, buf);
    return true;
  }
  let curBytes = getSysRamOffloadBytes();
  while (curBytes + needed > MAX_SYSRAM_OFFLOAD_BYTES && heroSysRamCache.size > 0) {
    const oldestKey = heroSysRamCache.keys().next().value;
    if (!oldestKey) break;
    curBytes -= estimateRawBuffersBytes(heroSysRamCache.get(oldestKey));
    heroSysRamCache.delete(oldestKey);
  }
  if (curBytes + needed > MAX_SYSRAM_OFFLOAD_BYTES) return false;
  heroSysRamCache.set(key, buf);
  return true;
}

/**
 * Registers the active scene's material-demotion callback so any active-system hero pack
 * evicted from GPU VRAM to SysRAM cleanly swaps back to its base texture BEFORE `.dispose()`!
 */
export function setHeroEvictionHandler(handler: ((systemAddress: number, bodyId: number) => void) | null): void {
  heroEvictionHandler = handler;
}

/**
 * Pins the currently focused / camera-tracked body so it is never offloaded out of GPU VRAM.
 */
export function setPinnedHeroBody(bodyId: number | null): void {
  pinnedHeroBodyId = bodyId;
}

/**
 * Called whenever the active star system changes (FSD jump or Archive system switch):
 * - Immediately wipes the previous system's SysRAM offload pool (zero RAM creep across long streams!)
 * - Immediately releases previous-system Hero VRAM packs so the new system gets a fresh full VRAM budget!
 * - Trims previous-system base textures if the base cache grows large.
 */
export function setActiveTextureSystem(systemAddress: number): void {
  if (activeTextureSystemAddress === systemAddress) return;
  activeTextureSystemAddress = systemAddress;

  // 1) Wipe previous system's SysRAM offload pool immediately
  heroSysRamCache.clear();

  // 2) Evict previous-system hero packs from GPU VRAM
  for (const key of Array.from(ultra4kCache.keys())) {
    const { sys } = parseKeySysBody(key);
    if (sys !== systemAddress) {
      disposePack(ultra4kCache.get(key));
      ultra4kCache.delete(key);
      heroRawBuffers.delete(key);
    }
  }
  for (const key of Array.from(ultraTextureCache.keys())) {
    const { sys } = parseKeySysBody(key);
    if (sys !== systemAddress) {
      disposePack(ultraTextureCache.get(key));
      ultraTextureCache.delete(key);
    }
  }

  // 3) Trim previous-system base textures so 173+ body mega-systems always fit with room to spare
  if (textureCache.size > 120) {
    for (const key of Array.from(textureCache.keys())) {
      const { sys } = parseKeySysBody(key);
      if (sys !== systemAddress) {
        disposePack(textureCache.get(key));
        textureCache.delete(key);
      }
    }
  }
}

function evictOneHeroPackToSysRam(): boolean {
  if (ultra4kCache.size === 0) return false;
  // Pass 1: always evict any stale pack from a DIFFERENT system first (no SysRAM stash needed)
  let victimKey: string | null = null;
  for (const k of ultra4kCache.keys()) {
    const { sys } = parseKeySysBody(k);
    if (activeTextureSystemAddress !== null && sys !== activeTextureSystemAddress) {
      victimKey = k;
      break;
    }
  }
  // Pass 2: evict the oldest unfocused pack from the active system (offloading raw buffers -> SysRAM!)
  if (!victimKey) {
    for (const k of ultra4kCache.keys()) {
      const { bodyId } = parseKeySysBody(k);
      if (pinnedHeroBodyId !== null && bodyId === pinnedHeroBodyId) continue;
      victimKey = k;
      break;
    }
  }
  if (!victimKey) {
    victimKey = ultra4kCache.keys().next().value ?? null;
  }
  if (!victimKey) return false;

  const { sys, bodyId } = parseKeySysBody(victimKey);
  const victimPack = ultra4kCache.get(victimKey);
  const victimRaw = heroRawBuffers.get(victimKey);

  // Swap live mesh back to its cached base texture BEFORE disposing GPU buffers (zero black flicker!)
  if (activeTextureSystemAddress !== null && sys === activeTextureSystemAddress && bodyId >= 0) {
    heroEvictionHandler?.(sys, bodyId);
    if (victimRaw) {
      stashBuffersInSysRam(victimKey, victimRaw);
    }
  }

  disposePack(victimPack);
  ultra4kCache.delete(victimKey);
  heroRawBuffers.delete(victimKey);
  return true;
}

export function getCachedBasePlanetTextures(
  systemAddress: number,
  body: BodyRecord,
  highRes: boolean,
  insolationEarth?: number | null
): ProceduralTexturePack | null {
  const resTag = highRes ? 'hi' : 'lo';
  const key = buildTextureCacheKey(systemAddress, body, resTag, insolationEarth);
  return textureCache.get(key) ?? null;
}

// Shared lightweight 1×1 neutral textures for instant 0ms planet mounting before worker textures stream in
let sharedTransparentTex: THREE.DataTexture | null = null;
let sharedFlatNormalTex: THREE.DataTexture | null = null;
let sharedBlackTex: THREE.DataTexture | null = null;
let sharedMidRoughTex: THREE.DataTexture | null = null;

function getSharedTransparentTex(): THREE.DataTexture {
  if (!sharedTransparentTex) {
    sharedTransparentTex = new THREE.DataTexture(new Uint8ClampedArray([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
    sharedTransparentTex.colorSpace = THREE.SRGBColorSpace;
    sharedTransparentTex.needsUpdate = true;
  }
  return sharedTransparentTex;
}

function getSharedFlatNormalTex(): THREE.DataTexture {
  if (!sharedFlatNormalTex) {
    sharedFlatNormalTex = new THREE.DataTexture(new Uint8ClampedArray([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    sharedFlatNormalTex.colorSpace = THREE.NoColorSpace;
    sharedFlatNormalTex.needsUpdate = true;
  }
  return sharedFlatNormalTex;
}

function getSharedBlackTex(): THREE.DataTexture {
  if (!sharedBlackTex) {
    sharedBlackTex = new THREE.DataTexture(new Uint8ClampedArray([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    sharedBlackTex.colorSpace = THREE.SRGBColorSpace;
    sharedBlackTex.needsUpdate = true;
  }
  return sharedBlackTex;
}

function getSharedMidRoughTex(): THREE.DataTexture {
  if (!sharedMidRoughTex) {
    sharedMidRoughTex = new THREE.DataTexture(new Uint8ClampedArray([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
    sharedMidRoughTex.colorSpace = THREE.NoColorSpace;
    sharedMidRoughTex.needsUpdate = true;
  }
  return sharedMidRoughTex;
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1597334677);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const fz = smoothstep(z - iz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function ridgedFbm3(x: number, y: number, z: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = noise3(x * freq, y * freq, z * freq, seed + i * 131);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const u = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u)
  ];
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvasTex(canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = loadGraphicsPrefs().anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function makeDataTex(data: Uint8ClampedArray, w: number, h: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = loadGraphicsPrefs().anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function buildPackFromBuffers(buf: BakedPlanetBuffers): ProceduralTexturePack {
  return {
    map: makeDataTex(buf.colorData, buf.w, buf.h, true),
    normalMap: makeDataTex(buf.normData, buf.w, buf.h, false),
    roughnessMap: buf.roughData ? makeDataTex(buf.roughData, buf.w, buf.h, false) : undefined,
    cloudMap: buf.cloudData ? makeDataTex(buf.cloudData, buf.w, buf.h, true) : undefined,
    cloudDriftRadPerSec: buf.cloudDriftRadPerSec,
    emissiveMap: buf.emData ? makeDataTex(buf.emData, buf.w, buf.h, true) : undefined,
    emissiveColor: buf.emissiveColor,
    emissiveIntensity: buf.emissiveIntensity,
    roughness: buf.roughness,
    metalness: buf.metalness,
    atmoColor: buf.atmoColor,
    atmoOpacity: buf.atmoOpacity,
    atmoModel: buf.atmoModel,
    auroraProfile: buf.auroraProfile,
    geyserPlumeColor: buf.geyserPlumeColor,
    photometryMode: buf.photometryMode,
    photometryParam: buf.photometryParam,
    primarySpectralHex: buf.primarySpectralHex
  };
}

function buildTextureCacheKey(
  systemAddress: number,
  body: BodyRecord,
  resTag: string,
  insolationEarth?: number | null
): string {
  const insKey = insolationEarth !== null && insolationEarth !== undefined && Number.isFinite(insolationEarth)
    ? insolationEarth.toFixed(1)
    : '';
  return `${systemAddress}:${body.bodyId}:${body.category}:${body.subType ?? ''}:${body.luminosity ?? ''}:${body.volcanism ?? ''}:${Math.round(body.surfaceTemperature ?? 0)}:${body.tidalLock ? 'tl' : 'fr'}:${Math.round((body.rotationPeriod ?? 0) / 3600)}:${Math.round((body.axialTilt ?? 0) * 10)}:${insKey}:${resTag}`;
}

/**
 * Generates a high-detail 2K radial concentric planetary ring texture with Cassini-style resonance gaps,
 * fine micro-ringlets, and authentic RingClass pigments (Icy / Metallic / MetalRich / Rocky).
 */
const asteroidTexCache = new Map<string, { map: THREE.DataTexture; normalMap: THREE.DataTexture }>();

/**
 * Generates a compact cached 256×256 procedural albedo + Sobel normal texture pair for 3D asteroid belt boulders
 * (pitted micro-craters, dusty regolith strata, metallic ore glints & icy frost veins).
 */
export function getProceduralAsteroidTextures(kind: 'metallic' | 'rocky' | 'icy'): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
} {
  const hit = asteroidTexCache.get(kind);
  if (hit) return hit;

  const size = 256;
  const seed = kind === 'metallic' ? 4099 : kind === 'icy' ? 7919 : 2657;
  const elev = new Float32Array(size * size);
  const cData = new Uint8ClampedArray(size * size * 4);
  const nData = new Uint8ClampedArray(size * size * 4);

  const hash2 = (x: number, y: number, s: number) => {
    const h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
    const t = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  };
  const tileNoise = (u: number, v: number, freq: number, s: number) => {
    const x = u * freq;
    const y = v * freq;
    const x0 = Math.floor(x) % freq;
    const y0 = Math.floor(y) % freq;
    const x1 = (x0 + 1) % freq;
    const y1 = (y0 + 1) % freq;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash2(x0, y0, s);
    const b = hash2(x1, y0, s);
    const c = hash2(x0, y1, s);
    const d = hash2(x1, y1, s);
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };

  // Seed deterministic impact micro-craters on the tileable 256×256 rock surface
  const craters: { u: number; v: number; r: number; d: number }[] = [];
  for (let i = 0; i < 24; i++) {
    craters.push({
      u: hash2(i, 1, seed + 17),
      v: hash2(i, 2, seed + 53),
      r: 0.035 + hash2(i, 3, seed + 91) * 0.085,
      d: 0.22 + hash2(i, 4, seed + 131) * 0.30
    });
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileNoise(u, v, 6, seed);
      const n2 = tileNoise(u, v, 14, seed + 101);
      const n3 = tileNoise(u, v, 32, seed + 211);
      const ridge = 1 - Math.abs(tileNoise(u, v, 10, seed + 307) * 2 - 1);
      let e = n1 * 0.44 + n2 * 0.28 + n3 * 0.16 + ridge * ridge * 0.12;

      for (const cr of craters) {
        let du = Math.abs(u - cr.u);
        let dv = Math.abs(v - cr.v);
        if (du > 0.5) du = 1 - du;
        if (dv > 0.5) dv = 1 - dv;
        const dist = Math.hypot(du, dv) / cr.r;
        if (dist < 1.25) {
          if (dist < 0.85) {
            const k = 1 - dist / 0.85;
            e -= k * k * cr.d;
          } else {
            const rim = 1 - Math.abs(dist - 0.98) / 0.27;
            e += Math.max(0, rim) * cr.d * 0.38;
          }
        }
      }
      e = Math.max(0, Math.min(1, e));
      elev[y * size + x] = e;

      const idx = (y * size + x) * 4;
      const grit = (n3 - 0.5) * 28;
      // Modulate around bright neutral-warm/cool regolith so InstancedMesh instanceColor tints naturally!
      let r = 172 + (e - 0.5) * 112 + grit;
      let g = 168 + (e - 0.5) * 108 + grit;
      let b = 164 + (e - 0.5) * 104 + grit;
      if (kind === 'metallic' && ridge > 0.78) {
        // Exposed bright nickel-iron ore flecks
        const glint = (ridge - 0.78) / 0.22;
        r += glint * 58;
        g += glint * 52;
        b += glint * 42;
      } else if (kind === 'icy') {
        r += 8 + (ridge > 0.7 ? 24 : 0);
        g += 16 + (ridge > 0.7 ? 32 : 0);
        b += 26 + (ridge > 0.7 ? 38 : 0);
      }
      cData[idx] = Math.max(45, Math.min(255, Math.round(r)));
      cData[idx + 1] = Math.max(45, Math.min(255, Math.round(g)));
      cData[idx + 2] = Math.max(45, Math.min(255, Math.round(b)));
      cData[idx + 3] = 255;
    }
  }

  // Sobel normal map for crisp 3D asteroid craters & faceted stone relief
  const strength = 3.2;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (elev[y * size + xp] - elev[y * size + xm]) * strength;
      const dy = (elev[yp * size + x] - elev[ym * size + x]) * strength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * size + x) * 4;
      nData[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;
    }
  }

  const map = new THREE.DataTexture(cData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const normalMap = new THREE.DataTexture(nData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;

  const pair = { map, normalMap };
  asteroidTexCache.set(kind, pair);
  return pair;
}

export function getProceduralRingTexture(
  systemAddress: number,
  bodyId: number,
  ringIdx: number,
  ringClass: string
): THREE.CanvasTexture {
  const clsLower = (ringClass || 'rocky').toLowerCase();
  const key = `${systemAddress}:${bodyId}:${ringIdx}:${clsLower}`;
  const cached = ringTextureCache.get(key);
  if (cached) return cached;

  const seed = (((systemAddress & 0xfffffff) ^ Math.imul(bodyId * 17 + ringIdx + 7, 2654435761)) >>> 0) || 4242;
  const rand = seededRand(seed);
  const w = 2048;
  const h = 4;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  let cBright: RGB;
  let cMid: RGB;
  let cDark: RGB;
  if (clsLower.includes('icy') || clsLower.includes('ice')) {
    cBright = [242, 244, 248];
    cMid = [206, 212, 222];
    cDark = [146, 152, 166];
  } else if (clsLower.includes('metallic')) {
    cBright = [244, 232, 206];
    cMid = [196, 182, 162];
    cDark = [118, 108, 98];
  } else if (clsLower.includes('metal')) {
    cBright = [214, 174, 138];
    cMid = [164, 124, 96];
    cDark = [96, 72, 58];
  } else {
    cBright = [198, 178, 154];
    cMid = [148, 126, 106];
    cDark = [84, 72, 64];
  }

  const gap1Center = 0.52 + (rand() - 0.5) * 0.16;
  const gap1Half = 0.032 + rand() * 0.025;
  const gap2Center = 0.24 + (rand() - 0.5) * 0.10;
  const gap2Half = 0.015 + rand() * 0.015;
  const gap3Center = 0.80 + (rand() - 0.5) * 0.08;
  const gap3Half = 0.012 + rand() * 0.012;

  for (let x = 0; x < w; x++) {
    const u = x / (w - 1);
    const edgeFade = smoothstep(u / 0.06) * smoothstep((1 - u) / 0.06);
    const f1 = 0.5 + 0.5 * Math.sin(u * 48 + seed * 0.01);
    const f2 = 0.5 + 0.5 * Math.sin(u * 165 + seed * 0.03);
    const f3 = 0.5 + 0.5 * Math.sin(u * 420 + seed * 0.07);
    const f4 = 0.5 + 0.5 * Math.sin(u * 1120 + seed * 0.13);
    const densityNoise = f1 * 0.40 + f2 * 0.30 + f3 * 0.18 + f4 * 0.12;

    let gapMask = 1.0;
    for (const [gc, gh] of [[gap1Center, gap1Half], [gap2Center, gap2Half], [gap3Center, gap3Half]] as const) {
      const d = Math.abs(u - gc) / gh;
      if (d < 1.35) gapMask *= smoothstep((d - 0.65) / 0.7);
    }

    const alpha = Math.max(0, Math.min(1, edgeFade * gapMask * (0.28 + densityNoise * 0.68)));
    const rgb = densityNoise > 0.52
      ? mixRgb(cMid, cBright, (densityNoise - 0.52) / 0.48)
      : mixRgb(cDark, cMid, densityNoise / 0.52);

    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = loadGraphicsPrefs().anisotropy;
  tex.needsUpdate = true;

  if (ringTextureCache.size >= 64) {
    const oldest = ringTextureCache.keys().next().value;
    if (oldest) {
      ringTextureCache.get(oldest)?.dispose();
      ringTextureCache.delete(oldest);
    }
  }
  ringTextureCache.set(key, tex);
  return tex;
}

/**
 * Returns an instant (<0.05ms) planet texture pack for 0ms system mounting!
 * - Cache hit in 4K or base cache -> returns the full cached pack immediately (zero pop-in!).
 * - Cache miss -> returns a 1×1 CIE 1931 spectral albedo placeholder + full optical metadata
 *   so SystemOrrery3D mounts 80-body systems in <16ms while the 4-worker pool streams base textures!
 */
export function getInstantPlanetPlaceholderPack(
  systemAddress: number,
  body: BodyRecord,
  highRes: boolean,
  insolationEarth?: number | null
): { pack: ProceduralTexturePack; needsBaseStream: boolean; cachedIs4k: boolean } {
  const heroCfg = heroResToDimensions(loadGraphicsPrefs().heroTextureRes);
  const key4k = buildTextureCacheKey(systemAddress, body, heroCfg.tag, insolationEarth);
  const hit4k = ultra4kCache.get(key4k);
  if (hit4k) {
    return { pack: hit4k, needsBaseStream: false, cachedIs4k: true };
  }

  const resTag = highRes ? 'hi' : 'lo';
  const baseKey = buildTextureCacheKey(systemAddress, body, resTag, insolationEarth);
  const hitBase = textureCache.get(baseKey);
  if (hitBase) {
    return { pack: hitBase, needsBaseStream: false, cachedIs4k: false };
  }

  const meta = computePlanetPlaceholderMeta(systemAddress, body, insolationEarth);
  const solidMap = new THREE.DataTexture(
    new Uint8ClampedArray([meta.placeholderRgb[0], meta.placeholderRgb[1], meta.placeholderRgb[2], 255]),
    1,
    1,
    THREE.RGBAFormat
  );
  solidMap.colorSpace = THREE.SRGBColorSpace;
  solidMap.needsUpdate = true;

  const pack: ProceduralTexturePack = {
    map: solidMap,
    normalMap: getSharedFlatNormalTex(),
    roughnessMap: meta.needsOceanRoughness ? getSharedMidRoughTex() : undefined,
    cloudMap: meta.needsCloudDeck ? getSharedTransparentTex() : undefined,
    cloudDriftRadPerSec: meta.cloudDriftRadPerSec,
    emissiveMap: meta.needsEmissive ? getSharedBlackTex() : undefined,
    emissiveColor: meta.emissiveColor,
    emissiveIntensity: meta.emissiveIntensity,
    roughness: meta.roughness,
    metalness: meta.metalness,
    atmoColor: meta.atmoColor,
    atmoOpacity: meta.atmoOpacity,
    atmoModel: meta.atmoModel,
    auroraProfile: meta.auroraProfile,
    geyserPlumeColor: meta.geyserPlumeColor,
    photometryMode: meta.photometryMode,
    photometryParam: meta.photometryParam,
    primarySpectralHex: meta.primarySpectralHex
  };

  return { pack, needsBaseStream: true, cachedIs4k: false };
}

/**
 * Synchronous procedural texture generator (used for Stars and synchronous fallback paths).
 */
export function getProceduralBodyTextures(
  systemAddress: number,
  body: BodyRecord,
  highRes: boolean | 'ultra' = false,
  insolationEarth?: number | null
): ProceduralTexturePack {
  if (body.category !== 'Star') {
    const resTag = highRes === 'ultra' ? 'uhd2k' : highRes ? 'hi' : 'lo';
    const key = buildTextureCacheKey(systemAddress, body, resTag, insolationEarth);
    const activeCache = highRes === 'ultra' ? ultraTextureCache : textureCache;
    const cached = activeCache.get(key);
    if (cached) return cached;

    const w = highRes === 'ultra' ? 2048 : highRes ? 512 : 256;
    const h = highRes === 'ultra' ? 1024 : highRes ? 256 : 128;
    const buf = bakePlanetBuffers(systemAddress, body, w, h, insolationEarth);
    const pack = buildPackFromBuffers(buf);
    cachePack(key, pack, highRes === 'ultra' ? '2k' : 'base');
    return pack;
  }

  // Stars & Sub-stellar Brown Dwarfs (CanvasTexture so 1:1 Lineup Plate can drawImage)
  const resTag = highRes === 'ultra' ? 'uhd2k' : highRes ? 'hi' : 'lo';
  const key = buildTextureCacheKey(systemAddress, body, resTag, insolationEarth);
  const cached = textureCache.get(key);
  if (cached) return cached;

  const seed = (((systemAddress & 0xfffffff) ^ Math.imul(body.bodyId + 31, 2654435761)) >>> 0) || 1337;
  const w = highRes ? 512 : 256;
  const h = highRes ? 256 : 128;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cCtx = colorCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(w, h);
  const cData = cImg.data;

  const sp = resolveStarPhysicsProfile(body);

  // Physical-Parameter Photosphere DNA: hash mass, radius, temp, age, rotation, absolute magnitude
  // so every star has unique supergranulation scale, domain-warped magnetic filaments, and spot belts!
  let starHash = 2166136261 >>> 0;
  const mixS = (v: number) => { starHash = Math.imul((starHash ^ (v >>> 0)) >>> 0, 16777619) >>> 0; };
  mixS(seed);
  mixS(Math.round((body.mass ?? 1) * 10000));
  mixS(Math.round((body.radius ?? 0) / 10000));
  mixS(Math.round((body.surfaceTemperature ?? 5800) * 10));
  mixS(Math.round((body.ageMY ?? 4500)));
  mixS(Math.round((body.rotationPeriod ?? 0) / 60));
  mixS(Math.round(((body.absoluteMagnitude ?? 4.8) + 20) * 100));
  const starDnaRand = seededRand(starHash || 7717);
  const starGranFreqMult = 0.78 + starDnaRand() * 0.48;
  const starWarpAmp = 0.08 + starDnaRand() * 0.24;
  const starWarpFreq = 1.8 + starDnaRand() * 2.2;
  const starPlageBoost = 0.22 + starDnaRand() * 0.34;
  const starSpotBeltLat = 0.28 + starDnaRand() * 0.44;
  const bdBandHarmonic = 0.15 + starDnaRand() * 0.30;
  const bdBandPhase = starDnaRand() * Math.PI * 2;

  const starspots: { cx: number; cy: number; cz: number; r: number }[] = [];
  if (sp.spotCoverage > 0) {
    const rand = seededRand(starHash + 419);
    const count = Math.max(2, Math.round(sp.spotCoverage * (14 + starDnaRand() * 10)));
    for (let i = 0; i < count; i++) {
      const hemi = rand() > 0.5 ? 1 : -1;
      const lat = hemi * (starSpotBeltLat * (0.45 + rand() * 0.95));
      const lon = rand() * Math.PI * 2;
      starspots.push({
        cx: Math.cos(lat) * Math.cos(lon),
        cy: Math.sin(lat),
        cz: Math.cos(lat) * Math.sin(lon),
        r: sp.preset === 'supergiant_boil'
          ? 0.055 + rand() * 0.072
          : 0.020 + rand() * 0.036
      });
    }
  }

  const bdRotHrs = body.rotationPeriod ? Math.abs(body.rotationPeriod) / 3600 : 14;
  const bdSpin = Math.max(0, Math.min(1, (36 - Math.min(36, bdRotHrs)) / 32));
  const bdBandFreq = (4.2 + bdSpin * 4.4) * (0.88 + starDnaRand() * 0.26);
  const bdLonFreq = 2.6 + bdSpin * 1.9;
  const bdTurbAmp = 0.56 - bdSpin * 0.16;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const lat = (0.5 - v) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let x = 0; x < w; x++) {
      const lon = (x / w) * Math.PI * 2;
      const sx = cosLat * Math.cos(lon);
      const sy = sinLat;
      const sz = cosLat * Math.sin(lon);

      let col: RGB;
      if (sp.cloudBanding > 0) {
        const turb = fbm3(sx * bdLonFreq, sy * (bdBandFreq * 0.95), sz * bdLonFreq, seed, 4) - 0.5;
        const bCoord = sy * bdBandFreq + turb * bdTurbAmp;
        const bWave = (Math.sin(bCoord * Math.PI * 1.3) + Math.sin(bCoord * Math.PI * 2.65 + bdBandPhase) * bdBandHarmonic) / (1 + bdBandHarmonic);
        const bands = 0.5 + 0.5 * bWave;
        const fine = fbm3(sx * (bdLonFreq * 2.0), sy * (bdBandFreq * 2.4), sz * (bdLonFreq * 2.0), starHash + 313, 3);
        const t = Math.max(0, Math.min(1, lerp(fine, bands, Math.min(0.92, sp.cloudBanding + 0.12)) + (fine - 0.5) * 0.18));
        col = t > 0.54
          ? mixRgb(sp.baseColor, sp.hotColor, (t - 0.54) / 0.46)
          : mixRgb(sp.coolColor, sp.baseColor, t / 0.54);
      } else {
        const sw = fbm3(sx * starWarpFreq, sy * starWarpFreq, sz * starWarpFreq, starHash + 113, 2) - 0.5;
        const wSx = sx + sw * starWarpAmp;
        const wSy = sy - sw * (starWarpAmp * 0.7);
        const wSz = sz + sw * starWarpAmp;
        const gFreq = sp.granuleFreq * starGranFreqMult;
        const gran = fbm3(wSx * gFreq, wSy * gFreq, wSz * gFreq, seed, 4);
        const flare = ridgedFbm3(wSx * (gFreq * 0.65), wSy * (gFreq * 0.65), wSz * (gFreq * 0.65), starHash + 503, 3);
        let t = 0.5 + ((gran * (1 - sp.flareWeight) + flare * sp.flareWeight) - 0.5) * (0.45 + sp.granuleContrast * 0.85);
        if (sp.polarCapBoost > 0) {
          t = Math.min(1, t + Math.pow(Math.abs(sinLat), 3.2) * sp.polarCapBoost);
        }
        t = Math.max(0, Math.min(1, t));
        col = t > 0.52
          ? mixRgb(sp.baseColor, sp.hotColor, (t - 0.52) / 0.48)
          : mixRgb(sp.coolColor, sp.baseColor, t / 0.52);

        if (starspots.length > 0) {
          for (const spot of starspots) {
            const d = Math.hypot(sx - spot.cx, sy - spot.cy, sz - spot.cz) / spot.r;
            if (d < 1.65) {
              if (d < 1.15) {
                const umbra = d < 0.55 ? 1.0 : smoothstep(1 - (d - 0.55) / 0.60);
                const spotRgb: RGB = [
                  Math.round(sp.coolColor[0] * 0.58),
                  Math.round(sp.coolColor[1] * 0.48),
                  Math.round(sp.coolColor[2] * 0.42)
                ];
                col = mixRgb(col, spotRgb, umbra * 0.72);
              } else {
                const faculae = smoothstep(1 - (d - 1.15) / 0.50);
                col = mixRgb(col, sp.hotColor, faculae * starPlageBoost);
              }
            }
          }
        }
      }

      const idx = (y * w + x) * 4;
      cData[idx] = col[0];
      cData[idx + 1] = col[1];
      cData[idx + 2] = col[2];
      cData[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  const pack: ProceduralTexturePack = {
    map: makeCanvasTex(colorCanvas, true),
    roughness: 1,
    metalness: 0,
    atmoColor: sp.atmoColor,
    atmoOpacity: sp.atmoOpacity
  };
  cachePack(key, pack, 'base');
  return pack;
}

// =========================================================================
// 4-CORE PRIORITY WEB WORKER POOL — PARALLEL 4K STRIPES + BASE STREAMING
// =========================================================================
interface BandTask {
  jobId: number;
  priority: 'plate' | 'high' | 'low' | 'bg4k';
  req: PlanetWorkerRequest;
  resolve: (band: BakedPlanetBand | null) => void;
  isCancelled?: () => boolean;
}

interface PoolSlot {
  worker: Worker;
  busyTask: BandTask | null;
}

let workerPool: PoolSlot[] | null = null;
let workerUnavailable = false;
let nextBandJobId = 1;
const plateQueue: BandTask[] = [];
const highQueue: BandTask[] = [];
const lowQueue: BandTask[] = [];
const bg4kQueue: BandTask[] = [];
const inflight4kMap = new Map<string, { priority: 'plate' | 'high' | 'bg4k'; promise: Promise<ProceduralTexturePack | null> }>();
const inflightBaseMap = new Map<string, Promise<ProceduralTexturePack | null>>();

function spawnWorkerSlot(): PoolSlot {
  const w = new Worker(new URL('./planetTextureWorker.ts', import.meta.url), { type: 'module' });
  const slot: PoolSlot = { worker: w, busyTask: null };
  w.onmessage = (e: MessageEvent<PlanetWorkerResponse>) => {
    const task = slot.busyTask;
    slot.busyTask = null;
    if (task) {
      if (task.isCancelled?.()) {
        task.resolve(null);
      } else {
        task.resolve(e.data.result);
      }
    }
    const targetSize = loadGraphicsPrefs().maxRenderWorkers;
    if (workerPool && workerPool.length > targetSize) {
      const idx = workerPool.indexOf(slot);
      if (idx >= 0) {
        workerPool.splice(idx, 1);
        slot.worker.terminate();
        return;
      }
    }
    pumpPool();
  };
  w.onerror = () => {
    const failed = slot.busyTask;
    slot.busyTask = null;
    failed?.resolve(null);
    workerUnavailable = true;
    if (workerPool) {
      for (const s of workerPool) {
        s.worker.terminate();
        if (s.busyTask) {
          s.busyTask.resolve(null);
          s.busyTask = null;
        }
      }
      workerPool = null;
    }
    while (plateQueue.length > 0) plateQueue.shift()?.resolve(null);
    while (highQueue.length > 0) highQueue.shift()?.resolve(null);
    while (lowQueue.length > 0) lowQueue.shift()?.resolve(null);
    while (bg4kQueue.length > 0) bg4kQueue.shift()?.resolve(null);
  };
  return slot;
}

function ensureWorkerPool(): PoolSlot[] | null {
  if (workerUnavailable || typeof Worker === 'undefined') return null;
  const desired = Math.max(1, loadGraphicsPrefs().maxRenderWorkers);
  try {
    if (!workerPool) workerPool = [];
    while (workerPool.length < desired) {
      workerPool.push(spawnWorkerSlot());
    }
    for (let i = workerPool.length - 1; i >= 0 && workerPool.length > desired; i--) {
      if (!workerPool[i].busyTask) {
        workerPool[i].worker.terminate();
        workerPool.splice(i, 1);
      }
    }
    return workerPool;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

subscribeGraphicsPrefs(next => {
  if (workerPool) ensureWorkerPool();
  const af = next.anisotropy;
  for (const cache of [textureCache, ultraTextureCache, ultra4kCache]) {
    for (const pack of cache.values()) {
      pack.map.anisotropy = af;
      pack.map.needsUpdate = true;
      if (pack.normalMap) { pack.normalMap.anisotropy = af; pack.normalMap.needsUpdate = true; }
      if (pack.cloudMap) { pack.cloudMap.anisotropy = af; pack.cloudMap.needsUpdate = true; }
    }
  }
  for (const rTex of ringTextureCache.values()) {
    rTex.anisotropy = af;
    rTex.needsUpdate = true;
  }
  while (ultra4kCache.size > next.heroVramCacheLimit) {
    if (!evictOneHeroPackToSysRam()) break;
  }
  pumpPool();
});

function estimateTexBytes(tex: THREE.Texture | undefined): number {
  if (!tex) return 0;
  const img = tex.image as { width?: number; height?: number } | null | undefined;
  const w = img?.width ?? 0;
  const h = img?.height ?? 0;
  if (w <= 1 && h <= 1) return 0; // shared 1x1 dummy textures
  // RGBA8 (4 bytes/px) + ~33.3% mipmap chain overhead
  const mipFactor = tex.generateMipmaps !== false ? 1.333 : 1.0;
  return w * h * 4 * mipFactor;
}

function estimatePackBytes(pack: ProceduralTexturePack): number {
  return (
    estimateTexBytes(pack.map) +
    estimateTexBytes(pack.normalMap) +
    estimateTexBytes(pack.bumpMap) +
    estimateTexBytes(pack.roughnessMap) +
    estimateTexBytes(pack.cloudMap) +
    estimateTexBytes(pack.emissiveMap)
  );
}

export interface RenderTelemetryStats {
  heroCached: number;
  heroLimit: number;
  sysRamCached: number;
  estimatedSysRamMB: number;
  baseCached: number;
  baseLimit: number;
  ringCached: number;
  poolWorkers: number;
  maxRenderWorkers: number;
  bg4kWorkers: number;
  busyWorkers: number;
  idleWorkers: number;
  activePlateWorkers: number;
  activeFocusWorkers: number;
  activeBaseWorkers: number;
  activeBg4kWorkers: number;
  queuedPlate: number;
  queuedFocus: number;
  queuedBase: number;
  queuedBg4k: number;
  estimatedVramMB: number;
  heroResLabel: string;
  anisotropy: number;
  plateResolution: '1080p' | '4k';
  plate4kSupersampling: boolean;
}

export function getTextureCacheStats(): RenderTelemetryStats {
  const prefs = loadGraphicsPrefs();
  const pool = workerPool ?? [];
  let busyWorkers = 0;
  let activePlateWorkers = 0;
  let activeFocusWorkers = 0;
  let activeBaseWorkers = 0;
  let activeBg4kWorkers = 0;
  for (const s of pool) {
    if (!s.busyTask) continue;
    busyWorkers++;
    if (s.busyTask.priority === 'plate') activePlateWorkers++;
    else if (s.busyTask.priority === 'high') activeFocusWorkers++;
    else if (s.busyTask.priority === 'low') activeBaseWorkers++;
    else activeBg4kWorkers++;
  }
  const totalSlots = pool.length > 0 ? pool.length : prefs.maxRenderWorkers;
  let totalBytes = 0;
  for (const p of ultra4kCache.values()) totalBytes += estimatePackBytes(p);
  for (const p of ultraTextureCache.values()) totalBytes += estimatePackBytes(p);
  for (const p of textureCache.values()) totalBytes += estimatePackBytes(p);
  for (const r of ringTextureCache.values()) totalBytes += estimateTexBytes(r);

  const sysRamBytes = getSysRamOffloadBytes();
  return {
    heroCached: ultra4kCache.size,
    heroLimit: prefs.heroVramCacheLimit,
    sysRamCached: heroSysRamCache.size,
    estimatedSysRamMB: Math.round(sysRamBytes / (1024 * 1024)),
    baseCached: textureCache.size,
    baseLimit: MAX_CACHE,
    ringCached: ringTextureCache.size,
    poolWorkers: pool.length,
    maxRenderWorkers: prefs.maxRenderWorkers,
    bg4kWorkers: prefs.bg4kWorkers,
    busyWorkers,
    idleWorkers: Math.max(0, totalSlots - busyWorkers),
    activePlateWorkers,
    activeFocusWorkers,
    activeBaseWorkers,
    activeBg4kWorkers,
    queuedPlate: plateQueue.length,
    queuedFocus: highQueue.length,
    queuedBase: lowQueue.length,
    queuedBg4k: bg4kQueue.length,
    estimatedVramMB: Math.round(totalBytes / (1024 * 1024)),
    heroResLabel: prefs.heroTextureRes.toUpperCase(),
    anisotropy: prefs.anisotropy,
    plateResolution: prefs.plateResolution,
    plate4kSupersampling: prefs.plate4kSupersampling
  };
}

export function clearHeroTextureCache(): void {
  for (const pack of ultra4kCache.values()) disposePack(pack);
  ultra4kCache.clear();
  heroRawBuffers.clear();
  heroSysRamCache.clear();
  for (const pack of ultraTextureCache.values()) disposePack(pack);
  ultraTextureCache.clear();
}

function disposePack(pack: ProceduralTexturePack | undefined) {
  if (!pack) return;
  pack.map.dispose();
  pack.normalMap?.dispose();
  pack.bumpMap?.dispose();
  pack.roughnessMap?.dispose();
  pack.cloudMap?.dispose();
  pack.emissiveMap?.dispose();
}

function takeNextLiveTask(allowBg4k: boolean): BandTask | null {
  while (plateQueue.length > 0) {
    const t = plateQueue.shift()!;
    if (!t.isCancelled?.()) return t;
    t.resolve(null);
  }
  while (highQueue.length > 0) {
    const t = highQueue.shift()!;
    if (!t.isCancelled?.()) return t;
    t.resolve(null);
  }
  while (lowQueue.length > 0) {
    const t = lowQueue.shift()!;
    if (!t.isCancelled?.()) return t;
    t.resolve(null);
  }
  if (allowBg4k) {
    while (bg4kQueue.length > 0) {
      const t = bg4kQueue.shift()!;
      if (!t.isCancelled?.()) return t;
      t.resolve(null);
    }
  }
  return null;
}

function pumpPool() {
  const pool = workerPool;
  if (!pool) return;
  const bgLimit = loadGraphicsPrefs().bg4kWorkers;
  let activeBg4k = 0;
  for (const s of pool) {
    if (s.busyTask?.priority === 'bg4k') activeBg4k++;
  }
  for (const slot of pool) {
    if (slot.busyTask) continue;
    const next = takeNextLiveTask(bgLimit > 0 && activeBg4k < bgLimit);
    if (!next) break;
    slot.busyTask = next;
    if (next.priority === 'bg4k') activeBg4k++;
    slot.worker.postMessage(next.req);
  }
}

function dispatchBandTask(
  priority: 'plate' | 'high' | 'low' | 'bg4k',
  req: Omit<PlanetWorkerRequest, 'jobId'>,
  isCancelled?: () => boolean
): Promise<BakedPlanetBand | null> {
  const pool = ensureWorkerPool();
  if (!pool) return Promise.resolve(null);
  return new Promise(resolve => {
    const jobId = nextBandJobId++;
    const task: BandTask = {
      jobId,
      priority,
      req: { ...req, jobId },
      resolve,
      isCancelled
    };
    if (priority === 'plate') plateQueue.push(task);
    else if (priority === 'high') highQueue.push(task);
    else if (priority === 'low') lowQueue.push(task);
    else bg4kQueue.push(task);
    pumpPool();
  });
}

function stitchBandsToBuffers(bands: BakedPlanetBand[], meta: PlanetTextureMeta): BakedPlanetBuffers {
  const w = bands[0].w;
  const h = bands[0].h;
  const pxCount = w * h;
  const colorData = new Uint8ClampedArray(pxCount * 4);
  const normData = new Uint8ClampedArray(pxCount * 4);
  const hasRough = bands.some(b => !!b.roughData);
  const hasCloud = bands.some(b => !!b.cloudData);
  const hasEm = bands.some(b => !!b.emData);
  const roughData = hasRough ? new Uint8ClampedArray(pxCount * 4) : undefined;
  const cloudData = hasCloud ? new Uint8ClampedArray(pxCount * 4) : undefined;
  const emData = hasEm ? new Uint8ClampedArray(pxCount * 4) : undefined;

  for (const b of bands) {
    const byteOffset = b.yStart * w * 4;
    colorData.set(b.colorData, byteOffset);
    normData.set(b.normData, byteOffset);
    if (roughData && b.roughData) roughData.set(b.roughData, byteOffset);
    if (cloudData && b.cloudData) cloudData.set(b.cloudData, byteOffset);
    if (emData && b.emData) emData.set(b.emData, byteOffset);
  }

  return {
    ...meta,
    w,
    h,
    colorData,
    normData,
    roughData,
    cloudData,
    emData
  };
}

/**
 * Returns an already-streamed Hero/4K planet texture pack from GPU VRAM (0ms) —
 * or instantaneously promotes it from the SysRAM offload pool back into VRAM (~2–4ms, zero CPU re-bake!).
 */
export function getCached4KPlanetTextures(
  systemAddress: number,
  body: BodyRecord,
  insolationEarth?: number | null,
  forceTrue4k = false
): ProceduralTexturePack | null {
  if (body.category === 'Star') return null;
  const tag = forceTrue4k ? 'uhd4k' : heroResToDimensions(loadGraphicsPrefs().heroTextureRes).tag;
  const key = buildTextureCacheKey(systemAddress, body, tag, insolationEarth);
  const vramHit = ultra4kCache.get(key);
  if (vramHit) {
    // Touch LRU so focused body stays hot in VRAM
    ultra4kCache.delete(key);
    ultra4kCache.set(key, vramHit);
    return vramHit;
  }
  const sysRamBuf = heroSysRamCache.get(key);
  if (sysRamBuf) {
    heroSysRamCache.delete(key);
    const pack = buildPackFromBuffers(sysRamBuf);
    cachePack(key, pack, '4k', sysRamBuf);
    return pack;
  }
  return null;
}

/**
 * Streams a planet's base texture (512×256 or 256×128) on the 4-worker background CPU pool
 * so large 40–80 body systems mount in <16ms and stream all base surfaces in parallel!
 */
export function getProceduralBodyTexturesWorkerBase(
  systemAddress: number,
  body: BodyRecord,
  highRes: boolean,
  insolationEarth?: number | null,
  isCancelled?: () => boolean
): Promise<ProceduralTexturePack | null> {
  if (body.category === 'Star') return Promise.resolve(null);
  const resTag = highRes ? 'hi' : 'lo';
  const key = buildTextureCacheKey(systemAddress, body, resTag, insolationEarth);
  const cached = textureCache.get(key);
  if (cached) return Promise.resolve(cached);

  const existing = inflightBaseMap.get(key);
  if (existing) return existing;

  const pool = ensureWorkerPool();
  if (!pool) {
    return Promise.resolve(getProceduralBodyTextures(systemAddress, body, highRes, insolationEarth));
  }

  const w = highRes ? 512 : 256;
  const h = highRes ? 256 : 128;
  const promise = dispatchBandTask(
    'low',
    { systemAddress, body, w, h, yStart: 0, yEnd: h, insolationEarth, includeMeta: true },
    isCancelled
  ).then(band => {
    inflightBaseMap.delete(key);
    if (!band || isCancelled?.()) return null;
    const meta = band.meta ?? computePlanetPlaceholderMeta(systemAddress, body, insolationEarth);
    const pack = buildPackFromBuffers({
      ...meta,
      w,
      h,
      colorData: band.colorData,
      normData: band.normData,
      roughData: band.roughData,
      cloudData: band.cloudData,
      emData: band.emData
    });
    cachePack(key, pack, 'base');
    return pack;
  });

  inflightBaseMap.set(key, promise);
  return promise;
}

/**
 * Streams a razor-sharp Hero/4K planet surface + Sobel normal + cloud + roughness pack
 * split across background CPU workers in parallel!
 * - `priority = 'plate'` (#1 HIGHEST): Auto & manual single-body snapshots ALWAYS jump ahead of everything,
 *   bake true 4K (4096×2048) across ALL maxRenderWorkers, and never stall behind slow background sweeps!
 * - `priority = 'high'` (#2): Focused / landed planets use all workers at configured hero resolution.
 * - `priority = 'bg4k'` (#4): Idle whole-system sweep politely uses up to `bg4kWorkers`.
 */
export function getProceduralBodyTexturesWorker4K(
  systemAddress: number,
  body: BodyRecord,
  insolationEarth?: number | null,
  isCancelled?: () => boolean,
  priority: 'plate' | 'high' | 'bg4k' = 'high'
): Promise<ProceduralTexturePack | null> {
  if (body.category === 'Star') return Promise.resolve(null);

  const prefs = loadGraphicsPrefs();
  if (priority === 'bg4k' && (!prefs.backgroundSystemStreaming || prefs.bg4kWorkers <= 0)) {
    return Promise.resolve(null);
  }
  // Plates ALWAYS bake true 4K (4096×2048) regardless of interactive hero resolution!
  const heroCfg = priority === 'plate'
    ? { w: 4096, h: 2048, tag: 'uhd4k' }
    : heroResToDimensions(prefs.heroTextureRes);
  const key = buildTextureCacheKey(systemAddress, body, heroCfg.tag, insolationEarth);
  const cached = ultra4kCache.get(key);
  if (cached) {
    ultra4kCache.delete(key);
    ultra4kCache.set(key, cached);
    return Promise.resolve(cached);
  }

  // Instant SysRAM -> VRAM re-promotion (~2–4ms, zero CPU worker bake!)
  const sysRamBuf = heroSysRamCache.get(key);
  if (sysRamBuf) {
    if (priority === 'bg4k') {
      // Already pre-baked in SysRAM — keep top-priority VIP worlds hot in VRAM!
      return Promise.resolve(null);
    }
    heroSysRamCache.delete(key);
    const pack = buildPackFromBuffers(sysRamBuf);
    cachePack(key, pack, '4k', sysRamBuf);
    return Promise.resolve(pack);
  }

  // If background sweep has filled both GPU VRAM and the 4 GB SysRAM offload ceiling, pause politely!
  const vramFullForBg = priority === 'bg4k' && ultra4kCache.size >= prefs.heroVramCacheLimit;
  if (vramFullForBg && getSysRamOffloadBytes() >= MAX_SYSRAM_OFFLOAD_BYTES - 96 * 1024 * 1024) {
    return Promise.resolve(null);
  }

  // Reuse an in-flight bake ONLY if its priority is at least as urgent as ours
  // (if a 'plate' arrives while a slow 'bg4k' is queued, promote immediately to full-pool 'plate'!)
  const inflight = inflight4kMap.get(key);
  if (inflight && (priority === 'bg4k' || inflight.priority === 'plate' || inflight.priority === priority)) {
    return inflight.promise;
  }

  const pool = ensureWorkerPool();
  if (!pool) {
    if (priority === 'bg4k') return Promise.resolve(null);
    return Promise.resolve(getProceduralBodyTextures(systemAddress, body, 'ultra', insolationEarth));
  }

  const W = heroCfg.w;
  const H = heroCfg.h;
  const stripes = priority === 'bg4k'
    ? Math.max(1, Math.min(pool.length, prefs.bg4kWorkers))
    : Math.max(1, pool.length);
  const rowsPerStripe = Math.ceil(H / stripes);

  const bandPromises: Promise<BakedPlanetBand | null>[] = [];
  for (let s = 0; s < stripes; s++) {
    const yStart = s * rowsPerStripe;
    const yEnd = Math.min(H, yStart + rowsPerStripe);
    if (yStart >= yEnd) continue;
    bandPromises.push(
      dispatchBandTask(
        priority,
        { systemAddress, body, w: W, h: H, yStart, yEnd, insolationEarth, includeMeta: s === 0 },
        isCancelled
      )
    );
  }

  const promise = Promise.all(bandPromises).then(results => {
    if (inflight4kMap.get(key)?.promise === promise) {
      inflight4kMap.delete(key);
    }
    if (isCancelled?.()) return null;
    if (results.some(r => r === null)) return null;
    const validBands = results as BakedPlanetBand[];
    const meta = validBands[0].meta ?? computePlanetPlaceholderMeta(systemAddress, body, insolationEarth);
    const fullBuffers = stitchBandsToBuffers(validBands, meta);

    // For idle background streaming beyond the GPU VRAM cap, stash directly into SysRAM
    // so the top-priority VIP bodies stay hot in VRAM while outer moons become instant ~3ms clicks!
    if (priority === 'bg4k' && ultra4kCache.size >= loadGraphicsPrefs().heroVramCacheLimit) {
      if (activeTextureSystemAddress === null || activeTextureSystemAddress === systemAddress) {
        stashBuffersInSysRam(key, fullBuffers);
      }
      return null;
    }

    const pack = buildPackFromBuffers(fullBuffers);
    cachePack(key, pack, '4k', fullBuffers);
    return pack;
  });

  inflight4kMap.set(key, { priority, promise });
  return promise;
}

function cachePack(
  key: string,
  pack: ProceduralTexturePack,
  tier: 'base' | '2k' | '4k' = 'base',
  rawBuffers?: BakedPlanetBuffers
) {
  if (tier === '4k') {
    const limit = loadGraphicsPrefs().heroVramCacheLimit;
    while (ultra4kCache.size >= limit) {
      if (!evictOneHeroPackToSysRam()) break;
    }
    ultra4kCache.set(key, pack);
    if (rawBuffers) heroRawBuffers.set(key, rawBuffers);
    return;
  }
  const cache = tier === '2k' ? ultraTextureCache : textureCache;
  const limit = tier === '2k' ? MAX_ULTRA_2K_CACHE : MAX_CACHE;
  while (cache.size >= limit) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    disposePack(cache.get(oldestKey));
    cache.delete(oldestKey);
  }
  cache.set(key, pack);
}
