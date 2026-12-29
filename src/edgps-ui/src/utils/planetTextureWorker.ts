import { type BodyRecord } from '../types';
import { bakePlanetBand, type BakedPlanetBand } from './planetTextureKernel';

export interface PlanetWorkerRequest {
  jobId: number;
  systemAddress: number;
  body: BodyRecord;
  w: number;
  h: number;
  yStart: number;
  yEnd: number;
  insolationEarth?: number | null;
  includeMeta?: boolean;
}

export interface PlanetWorkerResponse {
  jobId: number;
  result: BakedPlanetBand;
}

self.onmessage = (e: MessageEvent<PlanetWorkerRequest>) => {
  const { jobId, systemAddress, body, w, h, yStart, yEnd, insolationEarth, includeMeta } = e.data;
  const result = bakePlanetBand(systemAddress, body, w, h, yStart, yEnd, insolationEarth, !!includeMeta);

  const transferables: Transferable[] = [
    result.colorData.buffer,
    result.normData.buffer
  ];
  if (result.roughData) transferables.push(result.roughData.buffer);
  if (result.cloudData) transferables.push(result.cloudData.buffer);
  if (result.emData) transferables.push(result.emData.buffer);

  (self as unknown as Worker).postMessage(
    { jobId, result } satisfies PlanetWorkerResponse,
    transferables
  );
};
