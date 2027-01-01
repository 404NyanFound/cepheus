import * as THREE from 'three';

export interface DensityInputStar {
  pos: THREE.Vector3;
  isExotic: boolean;
}

export interface DensityTunnelBuildResult {
  tunnelGeometry: THREE.BufferGeometry | null;
  filamentGeometry: THREE.BufferGeometry | null;
  hotspotPointsGeometry: THREE.BufferGeometry | null;
  tunnelCount: number;
  hotspotCount: number;
}

interface VoxelNode {
  id: number;
  ix: number;
  iy: number;
  iz: number;
  count: number;
  exoticCount: number;
  sumX: number;
  sumY: number;
  sumZ: number;
  centroid: THREE.Vector3;
  smoothPos: THREE.Vector3;
  smoothDensity: number;
  exoticRatio: number;
  norm: number;
}

function heatRampColor(norm: number, exoticRatio: number, out: THREE.Color): THREE.Color {
  const t = Math.max(0, Math.min(1, norm));
  if (exoticRatio > 0.22) {
    // Exotic neutron/black-hole highway: cool teal -> indigo -> soft violet
    if (t < 0.5) {
      const k = t * 2;
      out.setRGB(
        0.10 + (0.36 - 0.10) * k,
        0.68 + (0.48 - 0.68) * k,
        0.74 + (0.96 - 0.74) * k
      );
    } else {
      const k = (t - 0.5) * 2;
      out.setRGB(
        0.36 + (0.76 - 0.36) * k,
        0.48 + (0.44 - 0.48) * k,
        0.96 + (1.0 - 0.96) * k
      );
    }
    return out;
  }

  // Historical exploration corridor: muted deep teal -> crisp cyan -> warm golden-amber peak
  if (t < 0.62) {
    const k = t / 0.62;
    out.setRGB(
      0.06 + (0.20 - 0.06) * k,
      0.62 + (0.82 - 0.62) * k,
      0.62 + (0.96 - 0.62) * k
    );
  } else {
    const k = (t - 0.62) / 0.38;
    out.setRGB(
      0.20 + (0.96 - 0.20) * k,
      0.82 + (0.72 - 0.82) * k,
      0.96 + (0.32 - 0.96) * k
    );
  }
  return out;
}

/**
 * Purely data-driven 3D Exploration Density Slipstream & Volumetric Hotspot Cloud builder.
 * Extracts continuous trunk-first highways (zero segmented caterpillar links or grid staircases),
 * wraps each in a slender translucent Fresnel slipstream sheath + crisp core filament,
 * and marks dense nebula/landmark clusters with soft borderless volumetric glow clouds.
 */
export function buildExplorationDensityTunnels(
  stars: DensityInputStar[],
  radiusLy: number
): DensityTunnelBuildResult {
  if (stars.length < 24) {
    return {
      tunnelGeometry: null,
      filamentGeometry: null,
      hotspotPointsGeometry: null,
      tunnelCount: 0,
      hotspotCount: 0
    };
  }

  const voxelSize = Math.max(38, Math.min(92, radiusLy * 0.088));
  const invVoxel = 1 / voxelSize;

  // 1) 3D Spatial Voxelization
  const grid = new Map<string, VoxelNode>();
  let nextId = 0;
  for (let i = 0; i < stars.length; i++) {
    const st = stars[i];
    const p = st.pos;
    const ix = Math.floor(p.x * invVoxel);
    const iy = Math.floor(p.y * invVoxel);
    const iz = Math.floor(p.z * invVoxel);
    const key = `${ix},${iy},${iz}`;
    let v = grid.get(key);
    if (!v) {
      v = {
        id: nextId++,
        ix,
        iy,
        iz,
        count: 0,
        exoticCount: 0,
        sumX: 0,
        sumY: 0,
        sumZ: 0,
        centroid: new THREE.Vector3(),
        smoothPos: new THREE.Vector3(),
        smoothDensity: 0,
        exoticRatio: 0,
        norm: 0
      };
      grid.set(key, v);
    }
    v.count++;
    if (st.isExotic) v.exoticCount++;
    v.sumX += p.x;
    v.sumY += p.y;
    v.sumZ += p.z;
  }

  const allVoxels = Array.from(grid.values());
  for (const v of allVoxels) {
    v.centroid.set(v.sumX / v.count, v.sumY / v.count, v.sumZ / v.count);
  }

  // 2) 3D Gaussian-weighted 3x3x3 neighborhood density & centroid ridge smoothing
  for (const v of allVoxels) {
    let dens = 0;
    let exWeighted = 0;
    let wx = 0;
    let wy = 0;
    let wz = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const nb = grid.get(`${v.ix + dx},${v.iy + dy},${v.iz + dz}`);
          if (!nb) continue;
          const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
          const kernel = manhattan === 0 ? 1.0 : manhattan === 1 ? 0.45 : manhattan === 2 ? 0.22 : 0.10;
          const w = nb.count * kernel;
          dens += w;
          exWeighted += nb.exoticCount * kernel;
          wx += nb.centroid.x * w;
          wy += nb.centroid.y * w;
          wz += nb.centroid.z * w;
        }
      }
    }
    v.smoothDensity = dens;
    v.exoticRatio = dens > 0 ? exWeighted / dens : 0;
    if (dens > 0) {
      v.smoothPos.set(wx / dens, wy / dens, wz / dens);
    } else {
      v.smoothPos.copy(v.centroid);
    }
  }

  allVoxels.sort((a, b) => b.smoothDensity - a.smoothDensity);
  if (allVoxels.length < 3) {
    return {
      tunnelGeometry: null,
      filamentGeometry: null,
      hotspotPointsGeometry: null,
      tunnelCount: 0,
      hotspotCount: 0
    };
  }

  // 3) Adaptive density thresholding
  const p70 = allVoxels[Math.min(allVoxels.length - 1, Math.floor(allVoxels.length * 0.30))].smoothDensity;
  const p96 = allVoxels[Math.min(allVoxels.length - 1, Math.floor(allVoxels.length * 0.04))].smoothDensity;
  const minFloor = Math.max(2.8, p70);

  let activeNodes = allVoxels
    .filter(v => v.smoothDensity >= minFloor && v.count >= 2)
    .slice(0, 145);

  if (activeNodes.length < 4) {
    activeNodes = allVoxels
      .filter(v => v.smoothDensity >= 1.8)
      .slice(0, 56);
  }

  if (activeNodes.length < 3) {
    return {
      tunnelGeometry: null,
      filamentGeometry: null,
      hotspotPointsGeometry: null,
      tunnelCount: 0,
      hotspotCount: 0
    };
  }

  const minActive = activeNodes[activeNodes.length - 1].smoothDensity;
  const denom = Math.max(1.0, p96 - minActive);
  for (const n of activeNodes) {
    n.norm = Math.max(0, Math.min(1, (n.smoothDensity - minActive) / denom));
  }

  // 4) Extract dense spherical hotspot peaks (nebula clusters & major waypoint hubs)
  const peakRadius = voxelSize * 2.15;
  const peakRadiusSq = peakRadius * peakRadius;
  const hotspots: VoxelNode[] = [];
  for (let i = 0; i < activeNodes.length && hotspots.length < 14; i++) {
    const cand = activeNodes[i];
    if (cand.count < 5 || cand.norm < 0.42) continue;
    let isLocalPeak = true;
    for (let j = 0; j < activeNodes.length; j++) {
      if (i === j) continue;
      const other = activeNodes[j];
      if (other.smoothDensity > cand.smoothDensity && cand.smoothPos.distanceToSquared(other.smoothPos) <= peakRadiusSq) {
        isLocalPeak = false;
        break;
      }
    }
    if (isLocalPeak) hotspots.push(cand);
  }

  // 5) Build Density-Weighted Minimum Spanning Forest
  const maxLinkDist = voxelSize * 2.2;
  const maxLinkDistSq = maxLinkDist * maxLinkDist;
  const edges: { a: number; b: number; dist: number; weight: number }[] = [];
  for (let i = 0; i < activeNodes.length; i++) {
    const ni = activeNodes[i];
    for (let j = i + 1; j < activeNodes.length; j++) {
      const nj = activeNodes[j];
      const d2 = ni.smoothPos.distanceToSquared(nj.smoothPos);
      if (d2 <= maxLinkDistSq) {
        const d = Math.sqrt(d2);
        const avgNorm = 0.5 * (ni.norm + nj.norm);
        edges.push({ a: i, b: j, dist: d, weight: d / (0.30 + 0.70 * avgNorm) });
      }
    }
  }
  edges.sort((a, b) => a.weight - b.weight);

  const parent = new Int32Array(activeNodes.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (parent[cur] !== r) {
      const nxt = parent[cur];
      parent[cur] = r;
      cur = nxt;
    }
    return r;
  };

  interface AdjEdge {
    to: number;
    edgeId: number;
    score: number;
  }
  const adj: AdjEdge[][] = Array.from({ length: activeNodes.length }, () => []);
  const fullDegree = new Int32Array(activeNodes.length);
  let treeEdgeCount = 0;

  for (const e of edges) {
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) {
      parent[ra] = rb;
      const eid = treeEdgeCount++;
      const score = e.dist * (0.45 + 0.55 * (0.5 * (activeNodes[e.a].norm + activeNodes[e.b].norm)));
      adj[e.a].push({ to: e.b, edgeId: eid, score });
      adj[e.b].push({ to: e.a, edgeId: eid, score });
      fullDegree[e.a]++;
      fullDegree[e.b]++;
    }
  }

  // 6) Trunk-First Continuous Highway Extraction (pulls longest uninterrupted main highways first,
  //    then secondary tributary branches — eliminating pinched 2-node caterpillar segments!)
  const usedEdge = new Uint8Array(treeEdgeCount);
  const corridors: { nodes: VoxelNode[]; startFree: boolean; endFree: boolean }[] = [];

  const findHeaviestPathFrom = (start: number): { end: number; totalScore: number; path: number[]; edgeIds: number[] } => {
    const stack: { u: number; prev: number; score: number }[] = [{ u: start, prev: -1, score: 0 }];
    const parentNode = new Map<number, number>();
    const parentEdge = new Map<number, number>();
    let bestNode = start;
    let bestScore = 0;

    while (stack.length > 0) {
      const { u, prev, score } = stack.pop()!;
      if (score > bestScore) {
        bestScore = score;
        bestNode = u;
      }
      for (const ae of adj[u]) {
        if (usedEdge[ae.edgeId] || ae.to === prev) continue;
        parentNode.set(ae.to, u);
        parentEdge.set(ae.to, ae.edgeId);
        stack.push({ u: ae.to, prev: u, score: score + ae.score });
      }
    }

    const path: number[] = [];
    const edgeIds: number[] = [];
    let cur = bestNode;
    while (cur !== start) {
      path.push(cur);
      const pe = parentEdge.get(cur);
      if (pe !== undefined) edgeIds.push(pe);
      const pn = parentNode.get(cur);
      if (pn === undefined) break;
      cur = pn;
    }
    path.push(start);
    path.reverse();
    edgeIds.reverse();
    return { end: bestNode, totalScore: bestScore, path, edgeIds };
  };

  for (let pass = 0; pass < 26; pass++) {
    // Pick the best unvisited remaining connected component & extract its heaviest diameter trunk
    const visitedNode = new Uint8Array(activeNodes.length);
    let bestPath: number[] = [];
    let bestEdgeIds: number[] = [];
    let bestScore = 0;

    for (let i = 0; i < activeNodes.length; i++) {
      if (visitedNode[i]) continue;
      // Check if node has any unused edge
      let hasUnused = false;
      for (const ae of adj[i]) {
        if (!usedEdge[ae.edgeId]) {
          hasUnused = true;
          break;
        }
      }
      if (!hasUnused) continue;

      // Mark component visited while running 2-pass tree diameter
      const p1 = findHeaviestPathFrom(i);
      // Mark all reachable nodes visited
      const q = [i];
      visitedNode[i] = 1;
      while (q.length > 0) {
        const u = q.pop()!;
        for (const ae of adj[u]) {
          if (!usedEdge[ae.edgeId] && !visitedNode[ae.to]) {
            visitedNode[ae.to] = 1;
            q.push(ae.to);
          }
        }
      }

      const p2 = findHeaviestPathFrom(p1.end);
      if (p2.totalScore > bestScore && p2.path.length >= 2) {
        bestScore = p2.totalScore;
        bestPath = p2.path;
        bestEdgeIds = p2.edgeIds;
      }
    }

    if (bestPath.length < 2) break;
    for (const eid of bestEdgeIds) usedEdge[eid] = 1;

    // Filter out tiny isolated 2-node twigs unless genuinely dense
    if (bestPath.length === 2) {
      const aN = activeNodes[bestPath[0]];
      const bN = activeNodes[bestPath[1]];
      if (Math.max(aN.norm, bN.norm) < 0.52) continue;
    }

    const startIdx = bestPath[0];
    const endIdx = bestPath[bestPath.length - 1];
    corridors.push({
      nodes: bestPath.map(idx => activeNodes[idx]),
      startFree: fullDegree[startIdx] <= 1,
      endFree: fullDegree[endIdx] <= 1
    });
  }

  // 7) Build ONE merged slender slipstream tunnel mesh + ONE crisp core filament LineSegments
  const tPos: number[] = [];
  const tNorm: number[] = [];
  const tCol: number[] = [];
  const tAlong: number[] = [];
  const tDens: number[] = [];
  const tIndices: number[] = [];
  let vertexBase = 0;

  const fPos: number[] = [];
  const fCol: number[] = [];

  const radialSegs = 12;
  const tmpPt = new THREE.Vector3();
  const prevFilPt = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const prevFilCol = new THREE.Color();
  let tunnelCount = 0;

  for (const cor of corridors) {
    const nodes = cor.nodes;
    if (nodes.length < 2) continue;

    // 3 passes of Laplacian curve smoothing (melts all cubic voxel staircases into organic 3D trajectories!)
    let pts = nodes.map(n => n.smoothPos.clone());
    if (pts.length >= 3) {
      for (let iter = 0; iter < 3; iter++) {
        const nextPts = pts.map(p => p.clone());
        for (let i = 1; i < pts.length - 1; i++) {
          nextPts[i].set(
            0.25 * pts[i - 1].x + 0.50 * pts[i].x + 0.25 * pts[i + 1].x,
            0.25 * pts[i - 1].y + 0.50 * pts[i].y + 0.25 * pts[i + 1].y,
            0.25 * pts[i - 1].z + 0.50 * pts[i].z + 0.25 * pts[i + 1].z
          );
        }
        pts = nextPts;
      }
    }

    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const tubularSegs = Math.min(72, Math.max(14, (nodes.length - 1) * 7));
    const frames = curve.computeFrenetFrames(tubularSegs, false);
    tunnelCount++;

    for (let i = 0; i <= tubularSegs; i++) {
      const u = i / tubularSegs;
      curve.getPointAt(u, tmpPt);

      const fIdx = u * (nodes.length - 1);
      const idx0 = Math.min(nodes.length - 2, Math.floor(fIdx));
      const frac = fIdx - idx0;
      const dVal = nodes[idx0].norm * (1 - frac) + nodes[idx0 + 1].norm * frac;
      const exVal = nodes[idx0].exoticRatio * (1 - frac) + nodes[idx0 + 1].exoticRatio * frac;

      // Slender, refined 6-18 Ly slipstream radius (taper gently only at free open tips!)
      let endTaper = 1.0;
      if (cor.startFree && u < 0.16) {
        const k = u / 0.16;
        endTaper *= 0.28 + 0.72 * Math.sin(k * Math.PI * 0.5);
      }
      if (cor.endFree && u > 0.84) {
        const k = (1 - u) / 0.16;
        endTaper *= 0.28 + 0.72 * Math.sin(k * Math.PI * 0.5);
      }

      const baseR = Math.max(4.5, Math.min(20.0, voxelSize * (0.065 + 0.145 * Math.pow(dVal, 0.8))));
      const radius = baseR * endTaper;
      heatRampColor(dVal, exVal, tmpColor);

      // Append delicate spine filament segment
      if (i > 0) {
        fPos.push(prevFilPt.x, prevFilPt.y, prevFilPt.z, tmpPt.x, tmpPt.y, tmpPt.z);
        fCol.push(prevFilCol.r, prevFilCol.g, prevFilCol.b, tmpColor.r, tmpColor.g, tmpColor.b);
      }
      prevFilPt.copy(tmpPt);
      prevFilCol.copy(tmpColor);

      const N = frames.normals[i];
      const B = frames.binormals[i];
      for (let j = 0; j <= radialSegs; j++) {
        const theta = (j / radialSegs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        tmpDir.set(
          cosT * N.x + sinT * B.x,
          cosT * N.y + sinT * B.y,
          cosT * N.z + sinT * B.z
        ).normalize();

        tPos.push(
          tmpPt.x + tmpDir.x * radius,
          tmpPt.y + tmpDir.y * radius,
          tmpPt.z + tmpDir.z * radius
        );
        tNorm.push(tmpDir.x, tmpDir.y, tmpDir.z);
        tCol.push(tmpColor.r, tmpColor.g, tmpColor.b);
        tAlong.push(u);
        tDens.push(dVal);
      }
    }

    const stride = radialSegs + 1;
    for (let i = 0; i < tubularSegs; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = vertexBase + i * stride + j;
        const b = vertexBase + (i + 1) * stride + j;
        const c = vertexBase + (i + 1) * stride + (j + 1);
        const d = vertexBase + i * stride + (j + 1);
        tIndices.push(a, b, d, b, c, d);
      }
    }
    vertexBase += (tubularSegs + 1) * stride;
  }

  let tunnelGeometry: THREE.BufferGeometry | null = null;
  if (tIndices.length > 0) {
    tunnelGeometry = new THREE.BufferGeometry();
    tunnelGeometry.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    tunnelGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(tNorm, 3));
    tunnelGeometry.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
    tunnelGeometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(tAlong, 1));
    tunnelGeometry.setAttribute('aDensity', new THREE.Float32BufferAttribute(tDens, 1));
    tunnelGeometry.setIndex(tIndices);
  }

  let filamentGeometry: THREE.BufferGeometry | null = null;
  if (fPos.length > 0) {
    filamentGeometry = new THREE.BufferGeometry();
    filamentGeometry.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
    filamentGeometry.setAttribute('color', new THREE.Float32BufferAttribute(fCol, 3));
  }

  // 8) Soft Borderless Volumetric Glow Clouds for nebula / landmark hotspots (NO hard lollipop spheres!)
  let hotspotPointsGeometry: THREE.BufferGeometry | null = null;
  if (hotspots.length > 0) {
    const hPos: number[] = [];
    const hCol: number[] = [];
    const hSize: number[] = [];
    const hInt: number[] = [];

    for (const hs of hotspots) {
      heatRampColor(Math.min(1, hs.norm + 0.15), hs.exoticRatio, tmpColor);
      hPos.push(hs.smoothPos.x, hs.smoothPos.y, hs.smoothPos.z);
      hCol.push(tmpColor.r, tmpColor.g, tmpColor.b);
      hSize.push(voxelSize * (0.95 + 1.05 * Math.pow(hs.norm, 0.7)));
      hInt.push(hs.norm);
    }

    hotspotPointsGeometry = new THREE.BufferGeometry();
    hotspotPointsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
    hotspotPointsGeometry.setAttribute('color', new THREE.Float32BufferAttribute(hCol, 3));
    hotspotPointsGeometry.setAttribute('aSize', new THREE.Float32BufferAttribute(hSize, 1));
    hotspotPointsGeometry.setAttribute('aIntensity', new THREE.Float32BufferAttribute(hInt, 1));
  }

  return {
    tunnelGeometry,
    filamentGeometry,
    hotspotPointsGeometry,
    tunnelCount,
    hotspotCount: hotspots.length
  };
}

/**
 * Sleek Translucent Fresnel Glass Slipstream Material (zero caterpillar ribs, subtle continuous energy flow).
 */
export function createDensityTunnelMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: `
      attribute vec3 color;
      attribute float aAlong;
      attribute float aDensity;

      varying vec3 vColor;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vAlong;
      varying float vDensity;

      void main() {
        vColor = color;
        vAlong = aAlong;
        vDensity = aDensity;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      uniform float uOpacity;

      varying vec3 vColor;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vAlong;
      varying float vDensity;

      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float fresnel = pow(1.0 - ndotv, 2.25);
        float coreHaze = 0.018 + 0.024 * vDensity;

        // Ultra-gentle long-wavelength luminance breath along the slipstream (no segmented stripes!)
        float breath = 0.88 + 0.12 * sin(vAlong * 4.5 - uTime * 0.55);

        // Soft fade at corridor ends so slipstreams dissolve smoothly into deep space
        float tipFade = smoothstep(0.0, 0.10, vAlong) * smoothstep(1.0, 0.90, vAlong);

        float alpha = (coreHaze + fresnel * (0.19 + 0.19 * vDensity)) * breath * tipFade * uOpacity;
        vec3 col = vColor * (0.78 + fresnel * 0.52) * breath;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.36));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide
  });
}

/**
 * Borderless Volumetric Gaussian Glow Cloud Material for dense explored nebula / landmark hubs.
 */
export function createDensityHotspotMaterial(pixelRatio: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uPixelRatio: { value: pixelRatio }
    },
    vertexShader: `
      attribute vec3 color;
      attribute float aSize;
      attribute float aIntensity;

      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vIntensity;

      void main() {
        vColor = color;
        vIntensity = aIntensity;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(60.0, -mvPos.z);
        float px = clamp((aSize * 780.0) / dist, 24.0, 180.0);
        gl_PointSize = px * uPixelRatio;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      uniform float uOpacity;

      varying vec3 vColor;
      varying float vIntensity;

      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float r = length(p);
        if (r > 0.5) discard;

        // Soft borderless 2-stage volumetric nebula haze
        float outerMist = exp(-r * r * 11.5) * 0.24;
        float innerCore = exp(-r * r * 36.0) * 0.28;
        // Whisper-thin cartographic beacon ring around peak core
        float ringPulse = 0.85 + 0.15 * sin(uTime * 1.4);
        float ring = exp(-pow((r - 0.34) / 0.012, 2.0)) * 0.14 * ringPulse;

        float edgeFade = smoothstep(0.5, 0.38, r);
        float alpha = (outerMist + innerCore + ring) * (0.65 + 0.35 * vIntensity) * edgeFade * uOpacity;
        vec3 col = mix(vColor, vec3(1.0, 0.96, 0.88), innerCore * 0.65 + ring * 0.5);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.44));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
}
