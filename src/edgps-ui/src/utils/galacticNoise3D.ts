import * as THREE from 'three';

/**
 * Module-cached 64×64×64 seamless periodic 3D RGBA noise lattice (1 MB).
 * Built once per session (< 15 ms CPU) so every WebGL shader (3D Volumetric Milky Way,
 * Galactic Skybox Domes, Boiling Stellar Photospheres) can replace dozens of expensive
 * procedural 3D hash-noise calls per pixel with 1–2 single-cycle hardware sampler3D lookups!
 *
 * Channel layout:
 *  - R: 4-octave periodic 3D fBm A (large domain warp & primary clouds)
 *  - G: 4-octave periodic 3D fBm B (independent secondary cloud breakup)
 *  - B: High-frequency periodic 3D granulation / mottling
 *  - A: Ridged 3D filament network (squared for sharp dark dust veins & bright wisps)
 */
let cachedNoise3DBytes: Uint8Array<ArrayBuffer> | null = null;

export function createGalacticNoise3DTexture(): THREE.Data3DTexture {
  const N = 64;
  if (!cachedNoise3DBytes) {
    const buildPeriodicLattice = (P: number, seedInit: number): Float32Array => {
      const arr = new Float32Array(P * P * P);
      let s = seedInit >>> 0;
      for (let i = 0; i < arr.length; i++) {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        arr[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      }
      return arr;
    };

    const samplePeriodic = (lat: Float32Array, P: number, fx: number, fy: number, fz: number): number => {
      const gx = fx * P;
      const gy = fy * P;
      const gz = fz * P;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const z0 = Math.floor(gz);
      const tx = gx - x0;
      const ty = gy - y0;
      const tz = gz - z0;
      const ux = tx * tx * (3 - 2 * tx);
      const uy = ty * ty * (3 - 2 * ty);
      const uz = tz * tz * (3 - 2 * tz);
      const mask = P - 1;
      const ix0 = x0 & mask;
      const iy0 = y0 & mask;
      const iz0 = z0 & mask;
      const ix1 = (ix0 + 1) & mask;
      const iy1 = (iy0 + 1) & mask;
      const iz1 = (iz0 + 1) & mask;
      const p2 = P * P;
      const z0o = iz0 * p2;
      const z1o = iz1 * p2;
      const y0o = iy0 * P;
      const y1o = iy1 * P;

      const c000 = lat[z0o + y0o + ix0];
      const c100 = lat[z0o + y0o + ix1];
      const c010 = lat[z0o + y1o + ix0];
      const c110 = lat[z0o + y1o + ix1];
      const c001 = lat[z1o + y0o + ix0];
      const c101 = lat[z1o + y0o + ix1];
      const c011 = lat[z1o + y1o + ix0];
      const c111 = lat[z1o + y1o + ix1];

      const x00 = c000 + (c100 - c000) * ux;
      const x10 = c010 + (c110 - c010) * ux;
      const x01 = c001 + (c101 - c001) * ux;
      const x11 = c011 + (c111 - c011) * ux;
      const y0v = x00 + (x10 - x00) * uy;
      const y1v = x01 + (x11 - x01) * uy;
      return y0v + (y1v - y0v) * uz;
    };

    const a4 = buildPeriodicLattice(4, 1013);
    const a8 = buildPeriodicLattice(8, 2027);
    const a16 = buildPeriodicLattice(16, 4051);
    const a32 = buildPeriodicLattice(32, 8111);

    const b4 = buildPeriodicLattice(4, 1543);
    const b8 = buildPeriodicLattice(8, 3089);
    const b16 = buildPeriodicLattice(16, 6197);
    const b32 = buildPeriodicLattice(32, 12391);

    const f8 = buildPeriodicLattice(8, 9103);
    const f16 = buildPeriodicLattice(16, 18211);

    const bytes = new Uint8Array(N * N * N * 4);
    let idx = 0;
    const invN = 1 / N;
    for (let z = 0; z < N; z++) {
      const fz = z * invN;
      for (let y = 0; y < N; y++) {
        const fy = y * invN;
        for (let x = 0; x < N; x++) {
          const fx = x * invN;
          const nA =
            samplePeriodic(a4, 4, fx, fy, fz) * 0.52 +
            samplePeriodic(a8, 8, fx, fy, fz) * 0.26 +
            samplePeriodic(a16, 16, fx, fy, fz) * 0.13 +
            samplePeriodic(a32, 32, fx, fy, fz) * 0.065;
          const nB =
            samplePeriodic(b4, 4, fx, fy, fz) * 0.52 +
            samplePeriodic(b8, 8, fx, fy, fz) * 0.26 +
            samplePeriodic(b16, 16, fx, fy, fz) * 0.13 +
            samplePeriodic(b32, 32, fx, fy, fz) * 0.065;
          const nFine =
            samplePeriodic(a16, 16, fx, fy, fz) * 0.58 +
            samplePeriodic(b32, 32, fx, fy, fz) * 0.42;
          const rawFil =
            samplePeriodic(f8, 8, fx, fy, fz) * 0.62 +
            samplePeriodic(f16, 16, fx, fy, fz) * 0.38;
          const ridge = 1 - Math.abs(rawFil * 2 - 1);
          const nFil2 = ridge * ridge;

          bytes[idx++] = Math.min(255, Math.max(0, Math.round(nA * 255)));
          bytes[idx++] = Math.min(255, Math.max(0, Math.round(nB * 255)));
          bytes[idx++] = Math.min(255, Math.max(0, Math.round(nFine * 255)));
          bytes[idx++] = Math.min(255, Math.max(0, Math.round(nFil2 * 255)));
        }
      }
    }
    cachedNoise3DBytes = bytes;
  }

  const tex = new THREE.Data3DTexture(cachedNoise3DBytes, N, N, N);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
