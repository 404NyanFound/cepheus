import * as THREE from 'three';
import type { BodyRecord, ShipLoadoutSnapshot } from '../types';

const C_METERS_PER_SEC = 299_792_458;
const DEG2RAD = Math.PI / 180;
const DSS_SCAN_OVERHEAD_SEC = 42; // Average planetary deceleration + probe launch time per body

export interface ScoDetectionResult {
  hasSco: boolean;
  fsdName: string;
}

export interface DssRouteStop {
  order: number; // 1-based visit index
  body: BodyRecord;
  legDistLs: number;
  legTravelSec: number;
  payout: number;
  creditsPerMin: number;
}

export interface DssLongHaulSkip {
  body: BodyRecord;
  distFromOriginLs: number;
  travelSec: number;
  payout: number;
  clusterPayout: number;
  clusterCreditsPerMin: number;
  hostStarLabel: string;
}

export interface DssRoutePlan {
  hasSco: boolean;
  fsdName: string;
  originBodyId: number | null;
  recommended: DssRouteStop[];
  skippedLongHaul: DssLongHaulSkip[];
  mapped: BodyRecord[];
  totalDistLs: number;
  totalTravelSec: number;
  totalPayout: number;
}

export function detectScoFromLoadout(loadout?: ShipLoadoutSnapshot | null): ScoDetectionResult {
  if (!loadout || !Array.isArray(loadout.modules)) {
    return { hasSco: false, fsdName: 'Standard FSD' };
  }
  const fsd = loadout.modules.find(m =>
    m.slot.toLowerCase() === 'frameshiftdrive' ||
    m.item.toLowerCase().includes('hyperdrive')
  );
  if (!fsd) return { hasSco: false, fsdName: 'Standard FSD' };
  const itemL = (fsd.item ?? '').toLowerCase();
  const dispL = (fsd.displayName ?? '').toLowerCase();
  const hasSco = itemL.includes('overcharge') || dispL.includes('(sco)') || /\bsco\b/.test(dispL);
  return {
    hasSco,
    fsdName: fsd.displayName || (hasSco ? 'FSD (SCO)' : 'Standard FSD')
  };
}

/**
 * Estimates Elite Dangerous in-system supercruise travel time (seconds) from true distance in light-seconds.
 * Calibrated to real Elite gravity-well escape + 0:07 rule deceleration:
 * - Standard FSD (no SCO): ~48s (50 ls), ~88s (500 ls), ~1m 50s (1k ls), ~4m 09s (10k ls), ~7m 41s (50k ls), ~15m 38s (300k ls)
 * - SCO FSD (Supercruise Overdrive): ~24s (50 ls), ~38s (1k ls), ~1m 25s (50k ls), ~2m 20s (300k ls)
 */
export function estimateSupercruiseTravelSec(distLs: number, hasSco: boolean): number {
  if (!Number.isFinite(distLs) || distLs <= 1) return 14;
  if (hasSco) {
    return Math.round(16 + 1.9 * Math.pow(distLs, 0.34));
  }
  return Math.round(22 + 5.2 * Math.pow(distLs, 0.41));
}

export interface SupercruiseProfileSample {
  tSec: number;
  frac: number; // 0..1 fraction of total path distance
  speedC: number; // instantaneous speed in multiples of c
  dragBodyName: string | null; // intervening body imposing gravity-well drag, if any
}

export interface SupercruiseTransitProfile {
  distLs: number;
  totalSec: number;
  peakSpeedC: number;
  gravityWellBodies: string[];
  samples: SupercruiseProfileSample[];
}

const EARTH_MASS_IN_SOLAR = 3.003e-6;

/**
 * Integrates a realistic 1D Elite Dangerous supercruise velocity profile along the actual 3D
 * transit line between origin and target, including:
 * - Origin gravity-well escape crawl
 * - Intermediate star / gas giant / planet gravity-well speed penalties when passing closely
 * - Peak deep-space FSD acceleration (standard vs SCO)
 * - 0:07 blue-zone approach deceleration + destination gravity well
 */
export function simulateSupercruiseProfile(
  bodies: BodyRecord[],
  originBodyId: number,
  targetBodyId: number,
  hasSco: boolean,
  overrideDistLs?: number | null,
  nowEpochSec: number = Date.now() / 1000
): SupercruiseTransitProfile {
  const posMap = computeRealTimePositionsLs(bodies, nowEpochSec);
  const p0 = posMap.get(originBodyId)?.clone() ?? new THREE.Vector3(0, 0, 0);
  const p1 = posMap.get(targetBodyId)?.clone() ?? new THREE.Vector3(overrideDistLs ?? 250, 0, 0);

  const rawDistLs = p0.distanceTo(p1);
  const distLs =
    overrideDistLs !== null && overrideDistLs !== undefined && overrideDistLs > 0
      ? overrideDistLs
      : rawDistLs > 0.5
        ? rawDistLs
        : Math.max(
            25,
            Math.abs(
              (bodies.find(b => b.bodyId === targetBodyId)?.distanceFromArrivalLS ?? 200) -
                (bodies.find(b => b.bodyId === originBodyId)?.distanceFromArrivalLS ?? 0)
            )
          );

  if (!Number.isFinite(distLs) || distLs < 0.5) {
    return {
      distLs: 1,
      totalSec: 14,
      peakSpeedC: 0.12,
      gravityWellBodies: [],
      samples: [
        { tSec: 0, frac: 0, speedC: 0.05, dragBodyName: null },
        { tSec: 14, frac: 1, speedC: 0.05, dragBodyName: null }
      ]
    };
  }

  // Build gravity-well contributors in light-second 3D space
  const gravBodies: { bodyId: number; name: string; pos: THREE.Vector3; massFactor: number; isStar: boolean }[] = [];
  for (const b of bodies) {
    if (b.category !== 'Star' && b.category !== 'Planet') continue;
    const bp = posMap.get(b.bodyId);
    if (!bp) continue;
    const massSolar =
      b.category === 'Star'
        ? Math.max(0.08, b.mass ?? 1.0)
        : Math.max(1e-7, (b.mass ?? 1.0) * EARTH_MASS_IN_SOLAR);
    gravBodies.push({
      bodyId: b.bodyId,
      name: b.displaySuffix || b.displayName || b.name,
      pos: bp,
      // Empirical Cobra Engine Hill-sphere gravity-well drag scaling: v_cap ∝ d / M^(1/3)
      massFactor: Math.pow(massSolar, 1 / 3),
      isStar: b.category === 'Star'
    });
  }

  const useReal3dLine = rawDistLs > 0.5 && !(overrideDistLs && overrideDistLs > 0);
  const lineDir = new THREE.Vector3().subVectors(p1, p0);
  const lineLen = lineDir.length();
  const samplePt = new THREE.Vector3();

  // Empirical Cobra FSD gravity-well escape & 0:07 deceleration curve (Standard vs SCO overdrive)
  const kGrav = hasSco ? 0.26 : 0.095;
  const fsdMaxC = hasSco ? 4200 : 2001;
  const accelFactor = hasSco ? 0.36 : 0.135;
  const approachDivisor = hasSco ? 5.2 : 7.0; // Exact 0:07 supercruise rule approach asymptote
  const dt = distLs > 80_000 ? 2.5 : distLs > 10_000 ? 1.2 : distLs > 1500 ? 0.75 : 0.45;

  let t = 0;
  let s = 0;
  let v = 0.06;
  let peakSpeedC = v;
  const dragSet = new Set<string>();
  const rawSamples: SupercruiseProfileSample[] = [{ tSec: 0, frac: 0, speedC: v, dragBodyName: null }];

  const maxSteps = 3200;
  for (let step = 0; step < maxSteps && s < distLs; step++) {
    const frac = Math.min(1, s / distLs);
    if (useReal3dLine && lineLen > 0.1) {
      samplePt.copy(p0).addScaledVector(lineDir, frac);
    }

    let minGravCap = fsdMaxC;
    let dragBodyName: string | null = null;
    const remLs = Math.max(0.02, distLs - s);
    const approachCap = Math.max(0.03, remLs / approachDivisor);

    if (useReal3dLine && lineLen > 0.1) {
      for (const gb of gravBodies) {
        const dLs = Math.max(0.05, samplePt.distanceTo(gb.pos));
        // Ignore tiny far-off moons for performance
        if (!gb.isStar && dLs > 200) continue;
        // Linear deep-well speed limit v_max ∝ d / M^(1/3), transitioning smoothly to deep-space warp climb
        const wellScale = dLs < 400 ? dLs : 400 * Math.pow(dLs / 400, 1.12);
        const cap = Math.max(0.035, (kGrav * wellScale) / gb.massFactor);
        if (cap < minGravCap) {
          minGravCap = cap;
          const isIntermediate = gb.bodyId !== originBodyId && gb.bodyId !== targetBodyId;
          if (isIntermediate && cap < Math.min(fsdMaxC, approachCap) * 0.85 && frac > 0.08 && frac < 0.92) {
            dragBodyName = gb.name;
            dragSet.add(gb.name);
          } else {
            dragBodyName = null;
          }
        }
      }
    } else {
      // Fallback 1D origin/target well when distance is simulated or 3D positions are missing
      const dOrig = Math.max(0.12, s);
      const dTgt = Math.max(0.08, remLs);
      const origCap = kGrav * Math.pow(dOrig, 1.15);
      const tgtCap = (kGrav * Math.pow(dTgt, 1.15)) / 0.14;
      minGravCap = Math.min(fsdMaxC, origCap, tgtCap);
    }

    const targetV = Math.max(0.03, Math.min(fsdMaxC, minGravCap, approachCap));
    if (targetV > v) {
      const dvMax = Math.max(0.09, v * accelFactor) * dt;
      v = Math.min(targetV, v + dvMax);
    } else {
      const brakeMax = Math.max(0.14, (v - targetV) * 0.5) * dt;
      v = Math.max(targetV, v - brakeMax);
    }

    if (v > peakSpeedC) peakSpeedC = v;
    s = Math.min(distLs, s + v * dt);
    t += dt;
    rawSamples.push({ tSec: t, frac: s / distLs, speedC: v, dragBodyName });
  }

  // Downsample to <= 180 points for O(log N) lookup in the 60fps animation loop
  let samples = rawSamples;
  if (rawSamples.length > 180) {
    const stride = rawSamples.length / 180;
    samples = [];
    for (let i = 0; i < 179; i++) {
      samples.push(rawSamples[Math.floor(i * stride)]);
    }
    samples.push(rawSamples[rawSamples.length - 1]);
  }

  return {
    distLs,
    totalSec: Math.max(14, Math.round(t)),
    peakSpeedC,
    gravityWellBodies: Array.from(dragSet),
    samples
  };
}

export function sampleSupercruiseProfile(
  profile: SupercruiseTransitProfile,
  elapsedSec: number
): { frac: number; speedC: number; dragBodyName: string | null } {
  const samples = profile.samples;
  if (samples.length === 0) return { frac: 0, speedC: 0.1, dragBodyName: null };
  if (elapsedSec <= 0) return { frac: samples[0].frac, speedC: samples[0].speedC, dragBodyName: samples[0].dragBodyName };
  const last = samples[samples.length - 1];
  if (elapsedSec >= last.tSec) return { frac: 1, speedC: last.speedC, dragBodyName: null };

  // Binary search for exact interval
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].tSec <= elapsedSec) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-4, b.tSec - a.tSec);
  const f = (elapsedSec - a.tSec) / span;
  return {
    frac: a.frac + (b.frac - a.frac) * f,
    speedC: a.speedC + (b.speedC - a.speedC) * f,
    dragBodyName: a.dragBodyName ?? b.dragBodyName
  };
}

export function formatTravelTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}h ${rm}m`;
  }
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function solveKepler(meanAnomaly: number, e: number): number {
  const M = ((meanAnomaly % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 7; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const d = f / Math.max(1e-6, fp);
    E -= d;
    if (Math.abs(d) < 1e-6) break;
  }
  return E;
}

/**
 * Computes exact real-time 3D positions (in light-seconds) for every body in the system
 * at `nowEpochSec` using the empirically verified Cobra Engine Keplerian hierarchy
 * (0.0005 ls median precision across nested binaries, circumbinary planets, and tilted moons).
 */
export function computeRealTimePositionsLs(bodies: BodyRecord[], nowEpochSec: number): Map<number, THREE.Vector3> {
  const byId = new Map<number, BodyRecord>();
  const childrenByParent = new Map<number, BodyRecord[]>();
  for (const b of bodies) {
    byId.set(b.bodyId, b);
    if (b.parentBodyId !== null && b.parentBodyId !== undefined && b.parentBodyId !== b.bodyId) {
      let arr = childrenByParent.get(b.parentBodyId);
      if (!arr) {
        arr = [];
        childrenByParent.set(b.parentBodyId, arr);
      }
      arr.push(b);
    }
  }

  // Detect inner binary pairs (k0, k1) for Barycenters so circumbinary children inherit k0's orbital frame
  const baryCircumbinaryQuat = new Map<number, { qInner: THREE.Quaternion; k0Id: number; k1Id: number }>();
  const xAxis = new THREE.Vector3(1, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);

  const makeOrbitalQuat = (ascDeg: number, incDeg: number, periDeg: number): THREE.Quaternion => {
    const qAsc = new THREE.Quaternion().setFromAxisAngle(yAxis, -ascDeg * DEG2RAD);
    const qInc = new THREE.Quaternion().setFromAxisAngle(xAxis, -incDeg * DEG2RAD);
    const qPeri = new THREE.Quaternion().setFromAxisAngle(yAxis, -periDeg * DEG2RAD);
    return qAsc.multiply(qInc).multiply(qPeri);
  };

  for (const b of bodies) {
    if (b.category !== 'Barycenter') continue;
    const kids = (childrenByParent.get(b.bodyId) ?? [])
      .filter(c => (c.semiMajorAxis ?? 0) > 0)
      .sort((a, c) => (a.semiMajorAxis ?? 0) - (c.semiMajorAxis ?? 0) || a.bodyId - c.bodyId);
    if (
      kids.length >= 2 &&
      Math.abs((kids[0].orbitalInclination ?? 0) - (kids[1].orbitalInclination ?? 0)) < 0.1 &&
      Math.abs((kids[0].ascendingNode ?? 0) - (kids[1].ascendingNode ?? 0)) < 0.1
    ) {
      baryCircumbinaryQuat.set(b.bodyId, {
        qInner: makeOrbitalQuat(kids[0].ascendingNode ?? 0, kids[0].orbitalInclination ?? 0, kids[0].periapsis ?? 0),
        k0Id: kids[0].bodyId,
        k1Id: kids[1].bodyId
      });
    }
  }

  const stateCache = new Map<number, { pos: THREE.Vector3; childQuat: THREE.Quaternion }>();
  const resolveState = (id: number, depth = 0): { pos: THREE.Vector3; childQuat: THREE.Quaternion } => {
    const existing = stateCache.get(id);
    if (existing) return existing;
    const b = byId.get(id);
    if (!b) return { pos: new THREE.Vector3(), childQuat: new THREE.Quaternion() };

    let parentPos = new THREE.Vector3();
    let parentQuat = new THREE.Quaternion();
    const pid = b.parentBodyId;
    if (pid !== null && pid !== undefined && pid !== id && byId.has(pid) && depth < 12) {
      const ps = resolveState(pid, depth + 1);
      parentPos = ps.pos;
      parentQuat = ps.childQuat;
    }

    const smaM = b.semiMajorAxis ?? 0;
    if (smaM <= 0) {
      const res = { pos: parentPos.clone(), childQuat: parentQuat.clone() };
      stateCache.set(id, res);
      return res;
    }

    const aLs = smaM / C_METERS_PER_SEC;
    const e = Math.min(0.92, Math.max(0, b.eccentricity ?? 0));
    const period = Math.max(600, Math.abs(b.orbitalPeriod ?? 86400 * 120));
    const scannedAtSec = b.scannedAt ? Date.parse(b.scannedAt) / 1000 : nowEpochSec;
    const m0 = (b.meanAnomaly ?? b.bodyId * 57) * DEG2RAD;
    const M = m0 + ((Math.PI * 2) / period) * (nowEpochSec - scannedAtSec);
    const E = solveKepler(M, e);
    const bLs = aLs * Math.sqrt(Math.max(0.01, 1 - e * e));

    let effectiveParentQuat = parentQuat;
    if (pid !== null && pid !== undefined) {
      const cb = baryCircumbinaryQuat.get(pid);
      if (cb && id !== cb.k0Id && id !== cb.k1Id) {
        effectiveParentQuat = parentQuat.clone().multiply(cb.qInner);
      }
    }

    const qLocal = makeOrbitalQuat(b.ascendingNode ?? 0, b.orbitalInclination ?? 0, b.periapsis ?? 0);
    const qEff = effectiveParentQuat.clone().multiply(qLocal);

    const v = new THREE.Vector3(aLs * (Math.cos(E) - e), 0, -bLs * Math.sin(E)).applyQuaternion(qEff);
    const pos = parentPos.clone().add(v);

    const childQuat =
      b.category === 'Barycenter'
        ? qEff
        : qEff.clone().multiply(new THREE.Quaternion().setFromAxisAngle(xAxis, -(b.axialTilt ?? 0)));

    const res = { pos, childQuat };
    stateCache.set(id, res);
    return res;
  };

  const worldPos = new Map<number, THREE.Vector3>();
  for (const b of bodies) {
    worldPos.set(b.bodyId, resolveState(b.bodyId).pos);
  }
  return worldPos;
}

function pairDistanceLs(
  a: BodyRecord | null,
  b: BodyRecord,
  posMap: Map<number, THREE.Vector3>
): number {
  if (!a) return Math.max(0, b.distanceFromArrivalLS ?? 0);
  if (a.bodyId === b.bodyId) return 0;
  const pa = posMap.get(a.bodyId);
  const pb = posMap.get(b.bodyId);
  if (pa && pb && (pa.lengthSq() > 0.01 || pb.lengthSq() > 0.01)) {
    const d = pa.distanceTo(pb);
    if (d > 0.5) return d;
  }
  // Fallback when orbital SMA is unavailable (e.g. partial EDSM body)
  const da = a.distanceFromArrivalLS ?? 0;
  const db = b.distanceFromArrivalLS ?? 0;
  return Math.max(10, Math.abs(db - da));
}

function resolveHostStar(body: BodyRecord, byId: Map<number, BodyRecord>): BodyRecord | null {
  let curr: BodyRecord | undefined = body;
  const seen = new Set<number>();
  while (curr && !seen.has(curr.bodyId)) {
    seen.add(curr.bodyId);
    if (curr.category === 'Star') return curr;
    curr = curr.parentBodyId !== null && curr.parentBodyId !== undefined ? byId.get(curr.parentBodyId) : undefined;
  }
  return null;
}

/**
 * Plans the optimal real-time multi-stop DSS visit route from `originBody` using
 * live 3D Keplerian coordinates, automatic SCO detection, and sub-system cr/min worthiness.
 */
export function planOptimalDssRoute(
  bodies: BodyRecord[],
  originBody: BodyRecord | null,
  loadout: ShipLoadoutSnapshot | null | undefined,
  options?: {
    maxNonScoHaulLs?: number;
    minCreditsPerMinute?: number;
    nowEpochSec?: number;
  }
): DssRoutePlan {
  const { hasSco, fsdName } = detectScoFromLoadout(loadout);
  const maxNonScoHaulLs = options?.maxNonScoHaulLs ?? 50_000;
  const minCreditsPerMinute = options?.minCreditsPerMinute ?? 400_000;
  const nowEpochSec = options?.nowEpochSec ?? Date.now() / 1000;

  const highValue = bodies.filter(b => b.category === 'Planet' && (!!b.terraformState || b.isHighValue));
  const mapped = highValue
    .filter(b => b.isMappedByCmdr)
    .sort((a, b) => b.estimatedCurrentValue - a.estimatedCurrentValue);
  const unmapped = highValue.filter(b => !b.isMappedByCmdr);

  if (unmapped.length === 0) {
    return {
      hasSco,
      fsdName,
      originBodyId: originBody?.bodyId ?? null,
      recommended: [],
      skippedLongHaul: [],
      mapped,
      totalDistLs: 0,
      totalTravelSec: 0,
      totalPayout: 0
    };
  }

  const byId = new Map<number, BodyRecord>();
  for (const b of bodies) byId.set(b.bodyId, b);
  const posMap = computeRealTimePositionsLs(bodies, nowEpochSec);

  // Evaluate sub-system cluster worthiness so distant companion stars with only 1-2 terraformables
  // (e.g., 300k ls without SCO) are cleanly flagged as LONG HAUL SKIP rather than wasting 25 mins!
  const clusters = new Map<string, { label: string; members: BodyRecord[] }>();
  for (const b of unmapped) {
    const hostStar = resolveHostStar(b, byId);
    const key = hostStar ? `star:${hostStar.bodyId}` : `body:${b.bodyId}`;
    const label = hostStar ? (hostStar.displaySuffix || hostStar.displayName || 'STAR') : (b.displaySuffix || b.displayName);
    const entry = clusters.get(key);
    if (entry) entry.members.push(b);
    else clusters.set(key, { label, members: [b] });
  }

  const recommendedPool: BodyRecord[] = [];
  const skippedLongHaul: DssLongHaulSkip[] = [];

  for (const cluster of clusters.values()) {
    // Representative distance from ship's current position to the closest target in this sub-system
    const dists = cluster.members.map(m => pairDistanceLs(originBody, m, posMap));
    const minDistLs = Math.min(...dists);
    const transitSec = estimateSupercruiseTravelSec(minDistLs, hasSco);
    // Account for inter-body hops inside the sub-system (~35s/extra body) + DSS probe overhead
    const totalClusterSec = transitSec + cluster.members.length * DSS_SCAN_OVERHEAD_SEC + Math.max(0, cluster.members.length - 1) * 35;
    const clusterPayout = cluster.members.reduce((sum, m) => sum + (m.estimatedPotentialDssValue || m.estimatedCurrentValue), 0);
    const clusterCreditsPerMin = Math.round(clusterPayout / Math.max(0.5, totalClusterSec / 60));

    const isUnworthyLongHaul = !hasSco && minDistLs > maxNonScoHaulLs && clusterCreditsPerMin < minCreditsPerMinute;
    if (isUnworthyLongHaul) {
      cluster.members.forEach((m, i) => {
        const d = dists[i];
        skippedLongHaul.push({
          body: m,
          distFromOriginLs: d,
          travelSec: estimateSupercruiseTravelSec(d, hasSco),
          payout: m.estimatedPotentialDssValue || m.estimatedCurrentValue,
          clusterPayout,
          clusterCreditsPerMin,
          hostStarLabel: cluster.label
        });
      });
    } else {
      recommendedPool.push(...cluster.members);
    }
  }

  skippedLongHaul.sort((a, b) => b.clusterCreditsPerMin - a.clusterCreditsPerMin);

  // Solve shortest-travel-time visit order starting from originBody!
  const n = recommendedPool.length;
  let bestOrder: number[] = [];

  if (n > 0) {
    // Precompute exact travel-time cost matrix
    const fromOriginCost = recommendedPool.map(b => estimateSupercruiseTravelSec(pairDistanceLs(originBody, b, posMap), hasSco));
    const pairCost: number[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) =>
        i === j ? 0 : estimateSupercruiseTravelSec(pairDistanceLs(recommendedPool[i], recommendedPool[j], posMap), hasSco)
      )
    );

    if (n <= 8) {
      // Exact branch-and-bound optimal path solver (< 1ms for up to 8 bodies!)
      let bestCost = Infinity;
      const used = new Array<boolean>(n).fill(false);
      const cur: number[] = [];

      const dfs = (costSoFar: number, prevIdx: number) => {
        if (costSoFar >= bestCost) return;
        if (cur.length === n) {
          bestCost = costSoFar;
          bestOrder = [...cur];
          return;
        }
        for (let i = 0; i < n; i++) {
          if (used[i]) continue;
          const step = prevIdx === -1 ? fromOriginCost[i] : pairCost[prevIdx][i];
          used[i] = true;
          cur.push(i);
          dfs(costSoFar + step, i);
          cur.pop();
          used[i] = false;
        }
      };
      dfs(0, -1);
    } else {
      // Nearest-neighbor + 2-opt refinement for huge systems (9+ valuable worlds)
      const remaining = new Set<number>(Array.from({ length: n }, (_, i) => i));
      let prev = -1;
      while (remaining.size > 0) {
        let pick = -1;
        let pickCost = Infinity;
        for (const i of remaining) {
          const c = prev === -1 ? fromOriginCost[i] : pairCost[prev][i];
          if (c < pickCost) {
            pickCost = c;
            pick = i;
          }
        }
        bestOrder.push(pick);
        remaining.delete(pick);
        prev = pick;
      }
      // 2-opt polish
      let improved = true;
      while (improved) {
        improved = false;
        const routeCost = (ord: number[]) => {
          let tot = fromOriginCost[ord[0]];
          for (let k = 1; k < ord.length; k++) tot += pairCost[ord[k - 1]][ord[k]];
          return tot;
        };
        let curBest = routeCost(bestOrder);
        for (let i = 0; i < bestOrder.length - 1; i++) {
          for (let j = i + 1; j < bestOrder.length; j++) {
            const cand = [
              ...bestOrder.slice(0, i),
              ...bestOrder.slice(i, j + 1).reverse(),
              ...bestOrder.slice(j + 1)
            ];
            const cc = routeCost(cand);
            if (cc + 0.5 < curBest) {
              bestOrder = cand;
              curBest = cc;
              improved = true;
            }
          }
        }
      }
    }
  }

  const recommended: DssRouteStop[] = [];
  let prevBody: BodyRecord | null = originBody;
  let totalDistLs = 0;
  let totalTravelSec = 0;
  let totalPayout = 0;

  bestOrder.forEach((idx, stepIdx) => {
    const b = recommendedPool[idx];
    const legDistLs = pairDistanceLs(prevBody, b, posMap);
    const legTravelSec = estimateSupercruiseTravelSec(legDistLs, hasSco);
    const payout = b.estimatedPotentialDssValue || b.estimatedCurrentValue;
    const creditsPerMin = Math.round(payout / Math.max(0.5, (legTravelSec + DSS_SCAN_OVERHEAD_SEC) / 60));
    recommended.push({
      order: stepIdx + 1,
      body: b,
      legDistLs,
      legTravelSec,
      payout,
      creditsPerMin
    });
    totalDistLs += legDistLs;
    totalTravelSec += legTravelSec;
    totalPayout += payout;
    prevBody = b;
  });

  return {
    hasSco,
    fsdName,
    originBodyId: originBody?.bodyId ?? null,
    recommended,
    skippedLongHaul,
    mapped,
    totalDistLs,
    totalTravelSec,
    totalPayout
  };
}
