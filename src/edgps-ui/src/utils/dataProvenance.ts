import type { BodyRecord, StarSystemDetail } from '../types';

export type BodyProvenanceKind = 'local' | 'spansh' | 'eddn' | 'edsm' | 'synthesized';

export interface SystemDataShare {
  localCount: number;
  spanshCount: number;
  eddnCount: number;
  edsmCount: number;
  synthBaryCount: number;
  totalReal: number;
  localPct: number;
  spanshPct: number;
  eddnPct: number;
  edsmPct: number;
  isSmartBuilt: boolean;
  estimatedBodies: BodyRecord[];
  spanshBodies: BodyRecord[];
  edsmBodies: BodyRecord[];
  eddnBodies: BodyRecord[];
  synthBarycenters: BodyRecord[];
}

export function getBodyProvenance(
  body: BodyRecord,
  dataSource: 'local' | 'spansh' | 'edsm' | 'hybrid' = 'local'
): BodyProvenanceKind {
  const st = (body.scanType ?? '').trim();
  if (st.includes('Synthesized')) return 'synthesized';
  if (st === 'Spansh_Sync' || st === 'Spansh_GapFill' || st === 'Spansh_Remote') return 'spansh';
  if (st === 'EDDN_Live') return 'eddn';
  if (st === 'EDSM_GapFill' || st === 'EDSM_Remote') return 'edsm';
  if (dataSource === 'spansh') return body.category === 'Barycenter' && st.includes('Synthesized') ? 'synthesized' : 'spansh';
  if (dataSource === 'edsm') return body.category === 'Barycenter' ? 'synthesized' : 'edsm';
  return 'local';
}

export function computeSystemDataShare(
  bodies: BodyRecord[],
  dataSource: 'local' | 'spansh' | 'edsm' | 'hybrid' = 'local'
): SystemDataShare {
  const realBodies = bodies.filter(b => b.category === 'Star' || b.category === 'Planet');
  let localCount = 0;
  let spanshCount = 0;
  let eddnCount = 0;
  let edsmCount = 0;
  const spanshBodies: BodyRecord[] = [];
  const edsmBodies: BodyRecord[] = [];
  const eddnBodies: BodyRecord[] = [];
  const synthBarycenters: BodyRecord[] = [];

  for (const b of bodies) {
    const prov = getBodyProvenance(b, dataSource);
    if (b.category === 'Barycenter') {
      if (prov === 'synthesized') synthBarycenters.push(b);
      continue;
    }
    if (b.category !== 'Star' && b.category !== 'Planet') continue;

    if (prov === 'spansh') {
      spanshCount++;
      spanshBodies.push(b);
    } else if (prov === 'eddn') {
      eddnCount++;
      eddnBodies.push(b);
    } else if (prov === 'edsm') {
      edsmCount++;
      edsmBodies.push(b);
    } else {
      localCount++;
    }
  }

  const totalReal = realBodies.length;
  let localPct = 0;
  let spanshPct = 0;
  let eddnPct = 0;
  let edsmPct = 0;

  if (totalReal > 0) {
    localPct = Math.round((localCount / totalReal) * 100);
    spanshPct = Math.round((spanshCount / totalReal) * 100);
    eddnPct = Math.round((eddnCount / totalReal) * 100);
    edsmPct = Math.round((edsmCount / totalReal) * 100);
    const sum = localPct + spanshPct + eddnPct + edsmPct;
    if (sum !== 100) {
      const diff = 100 - sum;
      if (spanshCount >= localCount && spanshCount >= edsmCount && spanshCount >= eddnCount) spanshPct = Math.max(0, spanshPct + diff);
      else if (edsmCount >= localCount && edsmCount >= eddnCount) edsmPct = Math.max(0, edsmPct + diff);
      else if (localCount >= eddnCount) localPct = Math.max(0, localPct + diff);
      else eddnPct = Math.max(0, eddnPct + diff);
    }
  } else if (dataSource === 'spansh') {
    spanshPct = 100;
  } else if (dataSource === 'edsm') {
    edsmPct = 100;
  }

  // Only treat bodies missing exact ephemeris (EDSM, EDDN, synth barys, or partial Spansh without MeanAnomaly) as estimated
  const spanshMissingMa = spanshBodies.filter(b => b.category === 'Planet' && (b.meanAnomaly === null || b.meanAnomaly === undefined));
  const estimatedBodies = [...edsmBodies, ...eddnBodies, ...spanshMissingMa, ...synthBarycenters];
  const isSmartBuilt = estimatedBodies.length > 0;

  return {
    localCount,
    spanshCount,
    eddnCount,
    edsmCount,
    synthBaryCount: synthBarycenters.length,
    totalReal,
    localPct,
    spanshPct,
    eddnPct,
    edsmPct,
    isSmartBuilt,
    estimatedBodies,
    spanshBodies,
    edsmBodies,
    eddnBodies,
    synthBarycenters
  };
}

/**
 * Local-First Smart Merge: preserves every local CMDR-scanned body (exact live MeanAnomaly phase,
 * First Discovery, DSS Mapped flags, rings, signals) and merges ONLY missing bodies, barycenters,
 * and stations from Spansh or EDSM so partial local systems upgrade cleanly with accurate data share.
 */
export function mergeLocalAndEdsmDetail(
  localDet: StarSystemDetail,
  remoteDet: StarSystemDetail,
  remoteSource: 'spansh' | 'edsm' = 'edsm'
): { merged: StarSystemDetail; addedRealBodies: number } {
  const localById = new Map<number, BodyRecord>();
  for (const b of localDet.bodies) {
    localById.set(b.bodyId, b);
  }

  const mergedBodies: BodyRecord[] = [...localDet.bodies];
  let addedRealBodies = 0;

  for (const rb of remoteDet.bodies) {
    const existing = localById.get(rb.bodyId);
    const existingIsReal = existing && (existing.category === 'Star' || existing.category === 'Planet') && Boolean(existing.subType);
    const existingHasBaryOrbit = existing && existing.category === 'Barycenter' && existing.semiMajorAxis !== null && existing.semiMajorAxis !== undefined;

    if (existingIsReal || existingHasBaryOrbit) continue;

    const taggedRemote: BodyRecord = {
      ...rb,
      systemAddress: localDet.system.systemAddress,
      scanType:
        rb.category === 'Barycenter'
          ? (rb.scanType?.includes('Synthesized')
              ? rb.scanType
              : remoteSource === 'spansh'
                ? 'Spansh_Remote'
                : 'EDSM_Synthesized')
          : remoteSource === 'spansh'
            ? 'Spansh_Remote'
            : 'EDSM_Remote'
    };

    if (existing) {
      const idx = mergedBodies.findIndex(b => b.bodyId === rb.bodyId);
      if (idx >= 0) mergedBodies[idx] = taggedRemote;
    } else {
      mergedBodies.push(taggedRemote);
    }

    if (rb.category === 'Star' || rb.category === 'Planet') {
      addedRealBodies++;
    }
  }

  mergedBodies.sort((a, b) => a.bodyId - b.bodyId);

  // Merge stations non-destructively (keep all local stations + append remote ones not seen locally)
  const localStations = localDet.stations ?? [];
  const stationNames = new Set(localStations.map(s => s.name.toLowerCase()));
  const mergedStations = [...localStations];
  for (const st of remoteDet.stations ?? []) {
    if (!stationNames.has(st.name.toLowerCase())) {
      stationNames.add(st.name.toLowerCase());
      mergedStations.push({ ...st, systemAddress: localDet.system.systemAddress });
    }
  }

  const realBodies = mergedBodies.filter(b => b.category === 'Star' || b.category === 'Planet');
  const expectedBodyCount = Math.max(localDet.system.bodyCount, remoteDet.system.bodyCount, realBodies.length);
  const terraCount = realBodies.filter(
    b => b.terraformState && b.terraformState.trim() !== '' && b.terraformState.toLowerCase() !== 'not terraformable'
  ).length;
  const unmappedHv = realBodies.filter(b => b.isHighValue && !b.isMappedByCmdr).length;

  const merged: StarSystemDetail = {
    ...localDet,
    system: {
      ...localDet.system,
      bodyCount: expectedBodyCount,
      scannedBodyCount: realBodies.length,
      allBodiesFound: expectedBodyCount > 0 && realBodies.length >= expectedBodyCount,
      terraformableCount: terraCount,
      unmappedHighValueCount: unmappedHv,
      hasHighValueWorld: realBodies.some(b => b.isHighValue),
      totalEstimatedValue: realBodies.reduce((acc, b) => acc + (b.estimatedCurrentValue || 0), 0),
      maxPotentialValue: realBodies.reduce((acc, b) => acc + (b.estimatedPotentialDssValue || 0), 0),
      stationCount: mergedStations.filter(s => s.category !== 'Carrier').length,
      carrierCount: mergedStations.filter(s => s.category === 'Carrier').length,
      hasCartographics: mergedStations.some(s => s.hasCartographics)
    },
    bodies: mergedBodies,
    stations: mergedStations
  };

  return { merged, addedRealBodies };
}
