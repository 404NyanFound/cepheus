import * as THREE from 'three';
import type { BodyRecord, StationRecord } from '../types';
import {
  computeHydrostaticOblateness
} from './astrophysicsPresets';

export const ORRERY_PREFS_KEY = 'cepheus_orrery_prefs_v2';
export const SOLAR_CAL_STORAGE_KEY = 'cepheus_solar_phase_cal_v1';
export const TRUE_1TO1_METERS_PER_UNIT = 1e8; // 1 scene unit = 100,000 km (1 AU = 1,495.98 u · 1 R☉ = 6.96 u · 1 R⊕ = 0.0637 u)

export type OrreryScaleMode = 'log' | 'true_au' | 'true_1to1';

let cachedOpticalGlintTex: THREE.CanvasTexture | null = null;
export function getOpticalGlintTexture(): THREE.CanvasTexture {
  if (cachedOpticalGlintTex) return cachedOpticalGlintTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.34)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(8, 32);
  ctx.lineTo(56, 32);
  ctx.moveTo(32, 8);
  ctx.lineTo(32, 56);
  ctx.stroke();
  cachedOpticalGlintTex = new THREE.CanvasTexture(c);
  return cachedOpticalGlintTex;
}

let cachedSoftDustTex: THREE.CanvasTexture | null = null;
export function getSoftDustGrainTexture(): THREE.CanvasTexture {
  if (cachedSoftDustTex) return cachedSoftDustTex;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  cachedSoftDustTex = new THREE.CanvasTexture(c);
  return cachedSoftDustTex;
}
export const J2000_EPOCH_SEC = 946_684_800; // 2000-01-01T00:00:00Z fixed spin reference epoch

export interface SolarCalibrationEntry {
  offsetRad: number;
  calibratedAtUtc: string;
  preset?: string;
}

export function wrapRadPi(rad: number): number {
  let r = ((rad + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

export function loadSolarCalibrations(): Record<string, SolarCalibrationEntry> {
  try {
    const raw = window.localStorage.getItem(SOLAR_CAL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSolarCalibration(systemAddress: number, bodyId: number, entry: SolarCalibrationEntry | null): Record<string, SolarCalibrationEntry> {
  const all = loadSolarCalibrations();
  const key = `${systemAddress}:${bodyId}`;
  if (entry) {
    all[key] = entry;
  } else {
    delete all[key];
  }
  try {
    window.localStorage.setItem(SOLAR_CAL_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage errors
  }
  return all;
}

export const UGT_3300_EPOCH_SEC = Date.UTC(2014, 0, 1, 0, 0, 0) / 1000; // 3300-01-01 00:00:00 UGT

/**
 * Default Prime Meridian (0° PM) Noon-Anchored Axial Spin Solver.
 * Anchors 0° longitude (Prime Meridian) straight toward the parent body/star (NOON) at the scan epoch
 * (or UGT 3300-01-01 when un-timestamped), then propagates continuously via signed RotationPeriod.
 * - Tidally locked bodies naturally keep 0° PM facing their host (real-world IAU standard).
 * - Free-rotating bodies start with a clean 0° PM = NOON baseline at scan and spin at exact RotationPeriod.
 * - Any saved SYNC SUN calibration locks 0° PM directly onto Frontier's true in-game Prime Meridian (W₀).
 */
export function computeBaseSpinRad(node: KeplerNode, epochSec: number): number {
  const safePeriod = Math.abs(node.rotPeriodSec) >= 0.01 ? node.rotPeriodSec : 86400;
  const absP = Math.abs(safePeriod);
  const dir = safePeriod < 0 ? -1 : 1;
  const t0 = node.scannedAtSec > 0 ? node.scannedAtSec : UGT_3300_EPOCH_SEC;
  let noonAz0 = 0;
  if (node.periodSec > 0 && node.aDisplay > 0) {
    const E0 = solveKeplerEquation(node.meanAnomaly0Rad, node.e);
    const x0 = Math.cos(E0) - node.e;
    const z0 = -Math.sqrt(Math.max(0.01, 1 - node.e * node.e)) * Math.sin(E0);
    // Direction from planet toward parent focus is (-x0, 0, -z0);
    // R_y(theta) maps +X (0° PM) to (cos(theta), 0, -sin(theta)), so atan2(z0, -x0) points 0° PM at NOON!
    noonAz0 = Math.atan2(z0, -x0);
  }
  const frac = ((((epochSec - t0) % absP) + absP) % absP) / absP;
  return noonAz0 + dir * frac * Math.PI * 2;
}

export interface OrreryPrefs {
  scaleMode: OrreryScaleMode;
  warpIdx: number;
  paused: boolean;
  showHabitableZone: boolean;
  showAsteroidBelts: boolean;
  showDayNight: boolean;
  showOpticalBloom: boolean;
  legendExpanded: boolean;
  surveyExpanded: boolean;
}

export function loadOrreryPrefs(): OrreryPrefs {
  const defaults: OrreryPrefs = {
    scaleMode: 'log',
    warpIdx: 0, // LIVE 1× true real-time ephemeris by default!
    paused: false,
    showHabitableZone: true,
    showAsteroidBelts: true,
    showDayNight: true,
    showOpticalBloom: true,
    legendExpanded: true,
    surveyExpanded: true
  };
  try {
    const raw = window.localStorage.getItem(ORRERY_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return {
      scaleMode: p.scaleMode === 'true_au' || p.scaleMode === 'true_1to1' ? p.scaleMode : 'log',
      warpIdx: typeof p.warpIdx === 'number' && p.warpIdx >= 0 && p.warpIdx < TIME_WARPS.length ? p.warpIdx : defaults.warpIdx,
      paused: typeof p.paused === 'boolean' ? p.paused : defaults.paused,
      showHabitableZone: typeof p.showHabitableZone === 'boolean' ? p.showHabitableZone : defaults.showHabitableZone,
      showAsteroidBelts: typeof p.showAsteroidBelts === 'boolean' ? p.showAsteroidBelts : defaults.showAsteroidBelts,
      showDayNight: typeof p.showDayNight === 'boolean' ? p.showDayNight : defaults.showDayNight,
      showOpticalBloom: typeof p.showOpticalBloom === 'boolean' ? p.showOpticalBloom : defaults.showOpticalBloom,
      legendExpanded: typeof p.legendExpanded === 'boolean' ? p.legendExpanded : defaults.legendExpanded,
      surveyExpanded: typeof p.surveyExpanded === 'boolean' ? p.surveyExpanded : defaults.surveyExpanded
    };
  } catch {
    return defaults;
  }
}

export function shortTargetTag(b: BodyRecord): string {
  const st = (b.subType ?? '').toLowerCase();
  if (st.includes('earthlike')) return 'ELW';
  if (st.includes('water world')) return b.terraformState ? 'WW · TERRA' : 'WW';
  if (st.includes('ammonia')) return 'AMMONIA';
  if (b.terraformState) {
    if (st.includes('high metal')) return 'HMC · TERRA';
    if (st.includes('rocky')) return 'ROCKY · TERRA';
    return 'TERRA';
  }
  return (b.subType ?? 'VALUABLE').replace(/ body$/i, '').toUpperCase();
}

export interface KeplerNode {
  body: BodyRecord;
  children: KeplerNode[];
  aDisplay: number; // semi-major axis in scene units
  e: number; // exact eccentricity (0..0.95)
  incRad: number; // exact inclination (rad)
  ascRad: number; // exact longitude of ascending node (rad)
  periRad: number; // exact argument of periapsis (rad)
  meanAnomaly0Rad: number; // initial mean anomaly (rad)
  periodSec: number; // exact orbital period (seconds)
  rotPeriodSec: number; // exact rotation period (signed for retrograde)
  axialTiltRad: number; // exact axial tilt (rad)
  scannedAtSec: number; // exact UTC epoch (seconds) when MeanAnomaly M0 was recorded
  visualRadius: number;
}

/**
 * Builds a blueprint-proportioned 3D Lakon Spaceways Type-10 Defender (nose facing +Z):
 * Official Frontier dimensions: 135.1 m W x 118.4 m L x 39.3 m H (ratio 1.14 : 1.00 : 0.33 -> 2.28 x 2.00 x 0.66).
 * Features the broad chamfered chevron-octagonal Lakon chassis, recessed lower double-deck Lakon glass canopy,
 * twin armored nose prongs, swept outboard Type-10 armor wing pods, canted twin tail pylons + iconic high-mounted
 * rear Defender spoiler wing with endplates, and quad stern supercruise plasma thrusters!
 */
export function buildType10DefenderMesh(accentHex: number): { group: THREE.Group; plumes: THREE.Mesh[] } {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x3f4654, emissive: 0x18202c, emissiveIntensity: 0.42, roughness: 0.42, metalness: 0.66 });
  const armorMat = new THREE.MeshStandardMaterial({ color: 0x2b303b, emissive: 0x111620, emissiveIntensity: 0.35, roughness: 0.48, metalness: 0.72 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.55, metalness: 0.74 });
  const trimMat = new THREE.MeshBasicMaterial({ color: accentHex });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xe4e4e7 });
  const canopyMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const plumeMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.92 });

  // 1) Broad Chamfered Octagonal / Chevron Lakon Main Hull (Extruded blueprint planform: W=2.28, L=2.00)
  // Shape coordinates (sx = +X width, sy = +Z nose-forward), rotated to lie flat in XZ plane!
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0.0, 0.96);       // Nose center bridge recess
  hullShape.lineTo(0.36, 0.92);      // Inner starboard nose bevel
  hullShape.lineTo(0.56, 0.68);      // Forward sponson shoulder
  hullShape.lineTo(1.12, 0.14);      // Wide Type-10 outboard wing leading edge
  hullShape.lineTo(1.14, -0.44);     // Outboard armored wingtip flank (full 2.28 width = 135.1 m!)
  hullShape.lineTo(0.84, -0.84);     // Rear wing bevel
  hullShape.lineTo(0.46, -0.92);     // Stern thruster bay edge
  hullShape.lineTo(-0.46, -0.92);    // Stern center
  hullShape.lineTo(-0.84, -0.84);
  hullShape.lineTo(-1.14, -0.44);
  hullShape.lineTo(-1.12, 0.14);
  hullShape.lineTo(-0.56, 0.68);
  hullShape.lineTo(-0.36, 0.92);
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.035,
    bevelSegments: 2
  });
  hullGeo.rotateX(Math.PI / 2); // Extrusion along -Y; shift so centered at y = 0
  hullGeo.translate(0, 0.12, 0);
  const mainHull = new THREE.Mesh(hullGeo, hullMat);
  group.add(mainHull);

  // 2) Raised Armored Dorsal Spine / Reactor Superstructure (classic Lakon Type-9/10 stepped deck)
  const spineShape = new THREE.Shape();
  spineShape.moveTo(0.0, 0.72);
  spineShape.lineTo(0.34, 0.56);
  spineShape.lineTo(0.46, -0.56);
  spineShape.lineTo(0.34, -0.82);
  spineShape.lineTo(-0.34, -0.82);
  spineShape.lineTo(-0.46, -0.56);
  spineShape.lineTo(-0.34, 0.56);
  spineShape.closePath();
  const spineGeo = new THREE.ExtrudeGeometry(spineShape, {
    depth: 0.15,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 1
  });
  spineGeo.rotateX(Math.PI / 2);
  spineGeo.translate(0, 0.27, 0);
  group.add(new THREE.Mesh(spineGeo, armorMat));

  // Dorsal racing stripe + Lakon white utility deck panels
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.032, 1.38), trimMat);
  stripe.position.set(0, 0.295, -0.04);
  group.add(stripe);
  const whiteDeck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.02, 0.88), whiteMat);
  whiteDeck.position.set(0, 0.285, -0.08);
  group.add(whiteDeck);

  // 3) Iconic Recessed Lower Double-Deck Lakon Glass Bridge Canopy + Twin Armored Forward Nose Prongs
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.24), canopyMat);
  canopy.position.set(0, -0.02, 0.94);
  group.add(canopy);
  const canopyStrut = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.028, 0.26), darkMat);
  canopyStrut.position.set(0, -0.02, 0.95);
  group.add(canopyStrut);

  for (const side of [-1, 1]) {
    // Forward twin armored nose prongs flanking the Lakon canopy
    const prong = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.42), armorMat);
    prong.position.set(side * 0.34, 0.0, 0.82);
    group.add(prong);

    // Signature Type-10 Defender angled outboard armor wing pods & hardpoint sponsons
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.62), darkMat);
    pod.position.set(side * 0.96, 0.02, -0.22);
    group.add(pod);

    const wingAccent = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.72), trimMat);
    wingAccent.position.set(side * 0.82, 0.165, -0.18);
    group.add(wingAccent);

    // Angled Type-10 outer wingtip armor plates
    const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.46), armorMat);
    winglet.position.set(side * 1.14, 0.06, -0.26);
    winglet.rotation.z = -side * 0.24;
    group.add(winglet);
  }

  // 4) ICONIC TYPE-10 DEFENDER REAR SPOILER WING + Twin Canted Pylons + Vertical Endplates! (Height peak = 0.66 -> 39.3 m)
  for (const side of [-1, 1]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.40, 0.28), darkMat);
    pylon.position.set(side * 0.62, 0.30, -0.62);
    pylon.rotation.x = -0.24;
    pylon.rotation.z = -side * 0.10;
    group.add(pylon);

    // Spoiler wingtip endplates
    const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.15, 0.32), armorMat);
    endplate.position.set(side * 0.98, 0.48, -0.70);
    group.add(endplate);
  }
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.055, 0.28), hullMat);
  spoiler.position.set(0, 0.48, -0.70);
  group.add(spoiler);
  const spoilerTrim = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.028, 0.065), trimMat);
  spoilerTrim.position.set(0, 0.495, -0.82);
  group.add(spoilerTrim);

  // 5) Quad Lakon Supercruise Plasma Thrusters at Stern (-Z)
  const plumes: THREE.Mesh[] = [];
  const thrusterOffsets: [number, number][] = [
    [-0.56, 0.03], [-0.24, -0.04], [0.24, -0.04], [0.56, 0.03]
  ];
  for (const [tx, ty] of thrusterOffsets) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.16, 10), darkMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(tx, ty, -0.92);
    group.add(nozzle);

    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.62, 10), plumeMat);
    plume.rotation.x = -Math.PI / 2;
    plume.position.set(tx, ty, -1.26);
    group.add(plume);
    plumes.push(plume);
  }

  return { group, plumes };
}

export const AU_METERS = 149_597_870_700;
export const DEG2RAD = Math.PI / 180;
export const SOLAR_RADIUS_M = 695_700_000;
export const SOLAR_TEMP_K = 5778;
export const GRAV_CONST = 6.6743e-11;
export const EARTH_MASS_KG = 5.9722e24;
export const SOLAR_MASS_KG = 1.98847e30;
export const LS_METERS = 299_792_458;

/**
 * Computes physically grounded Keplerian orbital period (seconds) for an orbital station or Fleet Carrier
 * around its host body via Kepler's 3rd Law: T = 2π * sqrt(r³ / (G * M)).
 */
export function computeStationOrbitPeriodSec(hostBody: BodyRecord, station: StationRecord, idx: number): number {
  const isCarrier = station.category === 'Carrier';
  if (hostBody.category === 'Planet') {
    const massKg = Math.max(1e-4, hostBody.mass ?? 1) * EARTH_MASS_KG;
    const radiusM = Math.max(200_000, hostBody.radius ?? 6_371_000);
    const altMultiplier = isCarrier ? 3.2 + (idx % 3) * 0.55 : 1.85 + (idx % 3) * 0.35;
    const rMeters = radiusM * altMultiplier;
    const tSec = 2 * Math.PI * Math.sqrt((rMeters * rMeters * rMeters) / (GRAV_CONST * massKg));
    return Math.max(3600, Math.min(86400 * 7, tSec));
  }
  const massKg = Math.max(0.08, hostBody.mass ?? 1) * SOLAR_MASS_KG;
  const minR = Math.max(5e9, (hostBody.radius ?? SOLAR_RADIUS_M) * 3.5);
  const rMeters = Math.max(minR, (station.distanceFromArrivalLS ?? 500) * LS_METERS);
  const tSec = 2 * Math.PI * Math.sqrt((rMeters * rMeters * rMeters) / (GRAV_CONST * massKg));
  return Math.max(21600, Math.min(86400 * 3650, tSec));
}

/**
 * Returns authentic centrifugal rotation period (seconds) for rotating Starports, or 0 for zero-G/attitude-locked platforms.
 */
export function computeStationSelfRotPeriodSec(station: StationRecord): number {
  const stType = (station.stationType ?? '').toLowerCase();
  if (
    station.category === 'Carrier' ||
    stType.includes('carrier') ||
    stType.includes('outpost') ||
    stType.includes('megaship') ||
    stType.includes('asteroid')
  ) {
    return 0;
  }
  if (stType.includes('coriolis')) return 125; // ~2.1 min/rev (~2.9°/s)
  if (stType.includes('orbis') || stType.includes('ocellus') || stType.includes('bernal')) return 140; // ~2.3 min/rev
  return 0;
}

export interface GoldilocksInfo {
  starLabel: string;
  luminositySolar: number;
  optInAu: number;
  coreInAu: number;
  coreOutAu: number;
  optOutAu: number;
}

/**
 * Computes stellar luminosity (in Solar luminosities L☉) via Stefan-Boltzmann law,
 * falling back to spectral-class estimates when radius/temperature are absent.
 */
export function computeStarLuminositySolar(body: BodyRecord): number {
  const isBh = body.subType === 'H' || body.subType === 'SupermassiveBlackHole';
  if (isBh) return 0;
  if (body.radius && body.radius > 0 && body.surfaceTemperature && body.surfaceTemperature > 0) {
    const rSun = body.radius / SOLAR_RADIUS_M;
    const lum = rSun * rSun * Math.pow(body.surfaceTemperature / SOLAR_TEMP_K, 4);
    if (lum > 1e-6 && lum < 1e8) return lum;
  }
  // Primary fallback: exact photometric luminosity from journal AbsoluteMagnitude (M_V)
  if (body.absoluteMagnitude !== null && body.absoluteMagnitude !== undefined && Number.isFinite(body.absoluteMagnitude)) {
    const magLum = Math.pow(10, (4.83 - body.absoluteMagnitude) / 2.5);
    if (magLum > 1e-6 && magLum < 1e8) return magLum;
  }
  const sub = (body.subType ?? '').toUpperCase();
  if (sub.startsWith('O') || sub.startsWith('W')) return 120;
  if (sub.startsWith('B')) return 45;
  if (sub.startsWith('A')) return 12;
  if (sub.startsWith('F')) return 3.2;
  if (sub.startsWith('G')) return 1.0;
  if (sub.startsWith('K')) return 0.35;
  if (sub.startsWith('M')) return 0.04;
  if (sub.startsWith('L') || sub.startsWith('T') || sub.startsWith('Y')) return 0.002;
  if (sub === 'N') return 0.12;
  if (sub.startsWith('D')) return 0.015;
  return 1.0;
}

/**
 * Computes dual-band Stellar Forge Goldilocks Zone boundaries via Stefan-Boltzmann Luminosity:
 *   L / L☉ = (R / R☉)² · (T / 5778)⁴
 * - Earth-Like Core (Conservative HZ): 0.95 – 1.37 √L AU
 * - Broad Terraformable Zone (Elite Stellar Forge ~260–320 K eq.): 0.72 – 1.67 √L AU
 */
export function computeStarGoldilocks(body: BodyRecord): GoldilocksInfo | null {
  if (body.category !== 'Star') return null;
  const isBh = body.subType === 'H' || body.subType === 'SupermassiveBlackHole';
  if (isBh || !body.radius || !body.surfaceTemperature) return null;
  const rSun = body.radius / SOLAR_RADIUS_M;
  const lum = rSun * rSun * Math.pow(body.surfaceTemperature / SOLAR_TEMP_K, 4);
  if (!(lum > 1e-4 && lum < 1e7)) return null;
  const sqrtL = Math.sqrt(lum);
  return {
    starLabel: body.displaySuffix || body.displayName || 'PRIMARY',
    luminositySolar: lum,
    optInAu: 0.72 * sqrtL,
    coreInAu: 0.95 * sqrtL,
    coreOutAu: 1.37 * sqrtL,
    optOutAu: 1.67 * sqrtL
  };
}

export function formatAuRange(a: number, b: number): string {
  const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3));
  return `${fmt(a)}–${fmt(b)} AU`;
}

export function formatLum(lum: number): string {
  if (lum >= 100) return `${lum.toFixed(0)} L☉`;
  if (lum >= 10) return `${lum.toFixed(1)} L☉`;
  if (lum >= 0.1) return `${lum.toFixed(2)} L☉`;
  return `${lum.toFixed(4)} L☉`;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getBeltStyle(ringClass?: string): { palette: string[]; dustHex: number; metalness: number } {
  const c = (ringClass ?? '').toLowerCase();
  if (c.includes('icy')) {
    return { palette: ['#bae6fd', '#e0f2fe', '#7dd3fc', '#94a3b8'], dustHex: 0x7dd3fc, metalness: 0.08 };
  }
  if (c.includes('metalic') || c.includes('metallic')) {
    return { palette: ['#fcd34d', '#e7e5e4', '#d6d3d1', '#b45309'], dustHex: 0xf59e0b, metalness: 0.52 };
  }
  if (c.includes('metalrich')) {
    return { palette: ['#e7e5e4', '#cbd5e1', '#a8a29e', '#94a3b8'], dustHex: 0xcbd5e1, metalness: 0.36 };
  }
  return { palette: ['#d6d3d1', '#a8a29e', '#78716c', '#c2b29f'], dustHex: 0xa8a29e, metalness: 0.15 };
}

/**
 * Maps real orbital distance (AU) into scene units around a specific star.
 * In LOG-KEPLER mode, anchors piecewise-monotonically to the star's plotted child planet radii
 * (which include collision padding) so any world whose real AU sits inside a Goldilocks band
 * is guaranteed to render visually inside that exact band.
 */
export function createStarAuMapper(starNode: KeplerNode, scaleMode: OrreryScaleMode): (au: number) => number {
  if (scaleMode === 'true_1to1') {
    const minR = starNode.visualRadius * 1.04;
    return (au: number) => Math.max(minR, (au * AU_METERS) / TRUE_1TO1_METERS_PER_UNIT);
  }
  const minR = starNode.visualRadius + 1.4;
  if (scaleMode === 'true_au') {
    return (au: number) => Math.max(minR, au * 24);
  }

  const baseLog = (au: number) => 9 + Math.pow(Math.max(0, au), 0.36) * 26;
  const rawAnchors: { au: number; r: number }[] = [];
  for (const child of starNode.children) {
    const sma = child.body.semiMajorAxis ?? 0;
    if (sma > 0 && child.aDisplay > minR) {
      rawAnchors.push({ au: sma / AU_METERS, r: child.aDisplay });
    }
  }
  rawAnchors.sort((a, b) => a.au - b.au);

  // Deduplicate / enforce strict monotonicity
  const anchors: { au: number; r: number }[] = [{ au: 0, r: minR }];
  for (const a of rawAnchors) {
    const prev = anchors[anchors.length - 1];
    if (a.au > prev.au + 1e-6 && a.r > prev.r + 1e-4) {
      anchors.push(a);
    }
  }

  if (anchors.length <= 1) {
    return (au: number) => Math.max(minR, baseLog(au));
  }

  return (au: number) => {
    if (au <= 0) return minR;
    const last = anchors[anchors.length - 1];
    if (au >= last.au) {
      return last.r + Math.max(0, baseLog(au) - baseLog(last.au));
    }
    for (let i = 0; i < anchors.length - 1; i++) {
      const a0 = anchors[i];
      const a1 = anchors[i + 1];
      if (au >= a0.au && au <= a1.au) {
        const p0 = Math.pow(a0.au, 0.36);
        const p1 = Math.pow(a1.au, 0.36);
        const p = Math.pow(au, 0.36);
        const t = p1 > p0 ? (p - p0) / (p1 - p0) : 0;
        return a0.r + t * (a1.r - a0.r);
      }
    }
    return Math.max(minR, baseLog(au));
  };
}

/**
 * Solves Kepler's Equation M = E - e * sin(E) via Newton-Raphson iteration.
 * Returns eccentric anomaly E (radians) so eccentric orbits accelerate at periapsis
 * and decelerate at apoapsis exactly as in real orbital mechanics.
 */
export function solveKeplerEquation(meanAnomaly: number, e: number): number {
  const M = ((meanAnomaly % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 8; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const delta = f / Math.max(1e-6, fp);
    E -= delta;
    if (Math.abs(delta) < 1e-6) break;
  }
  return E;
}

/**
 * Computes exact 3D position in the orbital plane (focus at origin!) for eccentric anomaly E.
 * Uses right-handed counter-clockwise prograde motion (+X -> -Z when viewed from +Y North)
 * to match Three.js Ry(AscendingNode), Ry(Periapsis), and prograde axial rotation.
 */
export function positionOnKeplerOrbit(a: number, e: number, E: number, out: THREE.Vector3): THREE.Vector3 {
  const b = a * Math.sqrt(Math.max(0.01, 1 - e * e));
  // Focus offset: center of ellipse is at x = -a * e so periapsis is at +a*(1-e)
  const x = a * (Math.cos(E) - e);
  const z = -b * Math.sin(E);
  return out.set(x, 0, z);
}

export function buildKeplerTree(bodies: BodyRecord[], scaleMode: OrreryScaleMode): KeplerNode[] {
  const visible = bodies.filter(b => b.category !== 'Belt');
  const map = new Map<number, KeplerNode>();
  const isOneToOne = scaleMode === 'true_1to1';

  for (const b of visible) {
    const isStar = b.category === 'Star';
    const isBary = b.category === 'Barycenter';
    let vRad: number;
    if (isOneToOne) {
      // Exact 1:1 physical scale: 1 scene unit = 100,000 km (1e8 m)
      // Tiny floor only prevents degenerate 0-size WebGL triangles on 12 km neutron stars / black holes.
      if (isBary) {
        vRad = 0.08;
      } else if (b.radius && b.radius > 0) {
        vRad = Math.max(isStar ? 0.0022 : 0.0015, b.radius / TRUE_1TO1_METERS_PER_UNIT);
      } else if (isStar) {
        const sub = (b.subType ?? '').toLowerCase();
        vRad = sub === 'h' || sub === 'n' ? 0.0025 : sub.startsWith('d') ? 0.10 : 6.96;
      } else {
        const isGasGiant = (b.subType ?? '').toLowerCase().includes('gas giant');
        vRad = isGasGiant ? 0.58 : 0.0637;
      }
    } else if (isBary) {
      vRad = 0.55;
    } else if (isStar) {
      const sub = (b.subType ?? '').toLowerCase();
      const isCompact = sub === 'h' || sub === 'n' || sub.startsWith('d') || sub.includes('blackhole');
      if (isCompact) {
        vRad = sub.includes('supermassive') ? 4.2 : sub === 'h' ? 2.1 : 1.55;
      } else if (b.radius && b.radius > 0) {
        const solarRad = b.radius / 695_700_000;
        vRad = Math.max(2.1, Math.min(5.2, 2.2 + Math.pow(Math.max(0.08, solarRad), 0.28) * 1.25));
      } else {
        vRad = Math.max(2.2, Math.min(4.8, 2.5 + Math.log10(Math.max(0.1, b.mass ?? 1) + 1) * 1.4));
      }
    } else {
      const isGasGiant = (b.subType ?? '').toLowerCase().includes('gas giant');
      const radiusKm = Math.max(200, (b.radius ?? (isGasGiant ? 58_000_000 : 6_371_000)) / 1000);
      vRad = Math.max(0.38, Math.min(2.35, 0.18 + Math.pow(radiusKm / 6371, 0.42) * 0.76));
    }

    map.set(b.bodyId, {
      body: b,
      children: [],
      aDisplay: 0,
      e: Math.min(0.92, Math.max(0, b.eccentricity ?? 0)),
      incRad: (b.orbitalInclination ?? 0) * DEG2RAD,
      ascRad: (b.ascendingNode ?? 0) * DEG2RAD,
      periRad: (b.periapsis ?? 0) * DEG2RAD,
      meanAnomaly0Rad: (b.meanAnomaly ?? b.bodyId * 57) * DEG2RAD,
      periodSec: Math.max(600, Math.abs(b.orbitalPeriod ?? 86400 * 120)),
      rotPeriodSec: b.rotationPeriod ?? 86400,
      axialTiltRad: b.axialTilt ?? 0,
      scannedAtSec: b.scannedAt ? Date.parse(b.scannedAt) / 1000 : Date.now() / 1000,
      visualRadius: vRad
    });
  }

  const roots: KeplerNode[] = [];
  for (const node of map.values()) {
    const pid = node.body.parentBodyId;
    if (pid !== null && pid !== undefined && pid !== node.body.bodyId && map.has(pid)) {
      map.get(pid)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignSemiMajorAxes = (nodes: KeplerNode[], depth: number) => {
    nodes.sort((a, b) => (a.body.semiMajorAxis ?? a.body.distanceFromArrivalLS ?? a.body.bodyId) - (b.body.semiMajorAxis ?? b.body.distanceFromArrivalLS ?? b.body.bodyId));

    if (scaleMode === 'true_1to1') {
      // Strict 1:1 physical orbits (1 unit = 100,000 km; 1 AU = 1,495.98 units; ZERO artificial padding!)
      for (const n of nodes) {
        const smaMeters = n.body.semiMajorAxis ?? 0;
        if (smaMeters > 0) {
          n.aDisplay = depth === 0 ? 0 : smaMeters / TRUE_1TO1_METERS_PER_UNIT;
        } else {
          n.aDisplay = 0;
        }
        if (n.children.length > 0) assignSemiMajorAxes(n.children, depth + 1);
      }
      return;
    }

    if (scaleMode === 'true_au') {
      // 1 AU = 24 scene units (true linear proportions across planets & moons, with tiny floor for close moons)
      for (const n of nodes) {
        const smaMeters = n.body.semiMajorAxis ?? 0;
        if (smaMeters > 0) {
          const au = smaMeters / AU_METERS;
          n.aDisplay = depth === 0 ? 0 : Math.max(depth >= 2 ? 2.6 : 5.5, au * 24);
        } else {
          n.aDisplay = depth === 0 ? 0 : 8;
        }
        if (n.children.length > 0) assignSemiMajorAxes(n.children, depth + 1);
      }
      return;
    }

    // Log-Kepler compressed scale: preserves exact orbital order, angles, inclination, eccentricity & Kepler speeds
    let prevRadius = depth === 0 ? 0 : depth === 1 ? 7.0 : 2.6;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const smaMeters = n.body.semiMajorAxis ?? 0;
      if (depth === 0) {
        n.aDisplay = smaMeters > 0 ? Math.max(6, Math.log10(smaMeters / 1e8 + 1) * 4.2) : (nodes.length > 1 ? 12 + i * 14 : 0);
      } else {
        const au = smaMeters / AU_METERS;
        const target = au > 0
          ? (depth === 1 ? 9 + Math.pow(au, 0.36) * 26 : 3.2 + Math.pow(au * 400, 0.38) * 2.4)
          : prevRadius + (depth === 1 ? 7.5 : 3.0);
        // Ensure sibling orbits never visually collide while remaining monotonic with real SMA
        n.aDisplay = Math.max(target, prevRadius + n.visualRadius * 2.4 + (depth === 1 ? 3.5 : 1.6));
        prevRadius = n.aDisplay;
      }
      if (n.children.length > 0) assignSemiMajorAxes(n.children, depth + 1);
    }
  };

  assignSemiMajorAxes(roots, 0);
  return roots;
}

export const TIME_WARPS = [
  { label: 'LIVE 1×', mult: 1 },
  { label: '10k×', mult: 10_000 },
  { label: '100k×', mult: 100_000 },
  { label: '1M×', mult: 1_000_000 },
  { label: '10M×', mult: 10_000_000 }
];

export type ExoticStarKind = 'black_hole' | 'supermassive_bh' | 'neutron' | 'white_dwarf' | null;

export function classifyExoticStar(subType: string | null | undefined): ExoticStarKind {
  const s = (subType ?? '').trim().toUpperCase();
  if (!s) return null;
  if (s === 'SUPERMASSIVEBLACKHOLE' || s.includes('SUPERMASSIVE')) return 'supermassive_bh';
  if (s === 'H' || s.includes('BLACK HOLE')) return 'black_hole';
  if (s === 'N' || s.includes('NEUTRON')) return 'neutron';
  if (/^D[A-Z0-9_]*$/.test(s) || s.includes('WHITE DWARF')) return 'white_dwarf';
  return null;
}

/**
 * Volumetric-look GLSL shader for Neutron Star & White Dwarf twin relativistic jet cones.
 * Combines view-angle silhouette softening (zero hard cone edges), outward-streaming helical
 * plasma filaments, magnetic kink ripple along the beam, and smooth exponential tip fadeout.
 */
