import * as THREE from 'three';
import { loadCustomShipModel } from './shipModelLoader';

export interface MiniHyperspaceShipRig {
  group: THREE.Group;
  shipGroup: THREE.Group;
  setShip: (shipId?: string | null) => void;
  animate: (clockT: number) => void;
  dispose: () => void;
}

/**
 * Builds a sleek fallback 3D Lakon Type-10 Defender silhouette (nose facing +Z)
 * using unlit MeshBasicMaterial for lightless scenes like GalaxyMap3D.
 */
function buildFallbackUnlitType10(accentHex: number): { group: THREE.Group; plumes: THREE.Mesh[] } {
  const shipGroup = new THREE.Group();

  const hullMat = new THREE.MeshBasicMaterial({ color: 0x5c6677 });
  const darkMat = new THREE.MeshBasicMaterial({ color: 0x262c38 });
  const trimMat = new THREE.MeshBasicMaterial({ color: accentHex });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xe5e7eb });
  const canopyMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const plumeMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  // Sculpted Lakon hexagonal heavy frame
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.30, 1.38), hullMat);
  shipGroup.add(core);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.46), hullMat);
  nose.position.set(0, -0.02, 0.78);
  shipGroup.add(nose);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.30), canopyMat);
  canopy.position.set(0, 0.04, 0.94);
  shipGroup.add(canopy);

  // Dorsal C.E.P.H.E.U.S. racing stripe & Lakon utility deck
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.04, 1.12), trimMat);
  stripe.position.set(0, 0.165, 0.04);
  shipGroup.add(stripe);
  const whiteDeck = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.03, 0.74), whiteMat);
  whiteDeck.position.set(0, 0.158, -0.05);
  shipGroup.add(whiteDeck);

  // Angled twin side nacelles + outer wing pods + spoiler struts
  for (const side of [-1, 1]) {
    const sponson = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.22, 1.04), hullMat);
    sponson.position.set(side * 0.72, -0.02, -0.08);
    shipGroup.add(sponson);

    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.80), trimMat);
    wingStripe.position.set(side * 0.72, 0.095, -0.10);
    shipGroup.add(wingStripe);

    const wingTip = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.68), darkMat);
    wingTip.position.set(side * 1.10, -0.03, -0.18);
    shipGroup.add(wingTip);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.22), darkMat);
    strut.position.set(side * 0.68, 0.28, -0.56);
    shipGroup.add(strut);
  }

  // Iconic Type-10 high rear Defender Spoiler
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.055, 0.30), hullMat);
  spoiler.position.set(0, 0.49, -0.60);
  shipGroup.add(spoiler);
  const spoilerTrim = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.03, 0.08), trimMat);
  spoilerTrim.position.set(0, 0.51, -0.74);
  shipGroup.add(spoilerTrim);

  // 8-Engine Type-10 Stern Bank (inner quads + outer wing pairs!)
  const plumes: THREE.Mesh[] = [];
  const thrusterCoords: [number, number, number][] = [
    [-0.43, 0.02, -0.72],
    [-0.28, 0.02, -0.72],
    [0.28, 0.02, -0.72],
    [0.43, 0.02, -0.72],
    [-0.72, 0.02, -0.47],
    [-0.58, 0.02, -0.47],
    [0.58, 0.02, -0.47],
    [0.72, 0.02, -0.47]
  ];
  for (const [tx, ty, tz] of thrusterCoords) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.12, 8), darkMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(tx, ty, tz);
    shipGroup.add(nozzle);

    const plumeGeo = new THREE.ConeGeometry(0.062, 0.52, 8);
    plumeGeo.rotateX(-Math.PI / 2);
    plumeGeo.translate(0, 0, -0.26);
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(tx, ty, tz);
    shipGroup.add(plume);
    plumes.push(plume);
  }

  return { group: shipGroup, plumes };
}

/**
 * Builds the CMDR's active 3D ship (auto-upgraded to the high-detail STL/GLB model via
 * `loadCustomShipModel` with unlit vertex-colored livery) wrapped inside a live miniature
 * 3D Witchspace / Hyperspace Tunnel (glowing slipstream conduit, 5 streaming warp rings
 * rushing bow->stern, and 28 hyperspace star-streak lines).
 */
export function buildMiniHyperspaceShipRig(
  accentHex: number,
  initialShipId?: string | null
): MiniHyperspaceShipRig {
  const group = new THREE.Group();
  const shipGroup = new THREE.Group();
  group.add(shipGroup);

  const fallback = buildFallbackUnlitType10(accentHex);
  shipGroup.add(fallback.group);
  let activePlumes: THREE.Mesh[] = fallback.plumes;
  let disposed = false;
  let activeShipId: string | null | undefined = undefined;
  let loadSeq = 0;

  const setShip = (shipId?: string | null) => {
    const norm = (shipId ?? '').trim().toLowerCase();
    if (activeShipId === norm) return;
    activeShipId = norm;
    const seq = ++loadSeq;
    void loadCustomShipModel(shipId, accentHex, { unlit: true }).then(custom => {
      if (disposed || seq !== loadSeq || !custom) return;
      while (shipGroup.children.length > 0) {
        shipGroup.remove(shipGroup.children[0]);
      }
      shipGroup.add(custom.group);
      activePlumes = custom.plumes;
    });
  };
  setShip(initialShipId);

  // --- MINI 3D WITCHSPACE / HYPERSPACE TUNNEL AROUND THE SHIP ---
  const tunnelGroup = new THREE.Group();
  group.add(tunnelGroup);

  const outerTubeMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const outerTubeGeo = new THREE.CylinderGeometry(1.25, 2.45, 8.8, 22, 1, true);
  outerTubeGeo.rotateX(Math.PI / 2);
  const outerTube = new THREE.Mesh(outerTubeGeo, outerTubeMat);
  outerTube.position.z = -0.35;
  tunnelGroup.add(outerTube);

  const innerVortexMat = new THREE.MeshBasicMaterial({
    color: 0xa78bfa,
    wireframe: true,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const innerVortexGeo = new THREE.CylinderGeometry(0.95, 1.95, 7.6, 14, 5, true);
  innerVortexGeo.rotateX(Math.PI / 2);
  const innerVortex = new THREE.Mesh(innerVortexGeo, innerVortexMat);
  innerVortex.position.z = -0.35;
  tunnelGroup.add(innerVortex);

  // 5 Streaming Witchspace Warp Rings rushing bow (+Z) -> stern (-Z)
  const ringColors = [0x34d399, 0x22d3ee, 0xa78bfa, 0x38bdf8, 0x6ee7b7];
  const warpRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  for (let i = 0; i < ringColors.length; i++) {
    const rMat = new THREE.MeshBasicMaterial({
      color: ringColors[i],
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const rMesh = new THREE.Mesh(new THREE.RingGeometry(1.38, 1.54, 28), rMat);
    tunnelGroup.add(rMesh);
    warpRings.push({ mesh: rMesh, mat: rMat, phase: i / ringColors.length });
  }

  // 28 Mini Hyperspace Star-Streak Lines whipping along the tunnel walls
  const STREAK_COUNT = 28;
  const streakSeeds: { angle: number; rad: number; speed: number; len: number; phase: number }[] = [];
  const streakPos = new Float32Array(STREAK_COUNT * 2 * 3);
  const streakCol = new Float32Array(STREAK_COUNT * 2 * 3);
  const tmpC = new THREE.Color();
  const palette = [0x6ee7b7, 0x38bdf8, 0xc4b5fd, 0xffffff];
  for (let i = 0; i < STREAK_COUNT; i++) {
    const angle = (i / STREAK_COUNT) * Math.PI * 2 + (i % 3) * 0.27;
    const rad = 1.15 + ((i * 0.37) % 1) * 1.05;
    const speed = 1.1 + ((i * 0.53) % 1) * 0.8;
    const len = 1.1 + ((i * 0.29) % 1) * 1.4;
    const phase = (i * 0.6180339) % 1;
    streakSeeds.push({ angle, rad, speed, len, phase });

    tmpC.setHex(palette[i % palette.length]);
    streakCol[i * 6 + 0] = tmpC.r;
    streakCol[i * 6 + 1] = tmpC.g;
    streakCol[i * 6 + 2] = tmpC.b;
    streakCol[i * 6 + 3] = tmpC.r * 0.3;
    streakCol[i * 6 + 4] = tmpC.g * 0.3;
    streakCol[i * 6 + 5] = tmpC.b * 0.35;
  }
  const streakGeo = new THREE.BufferGeometry();
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
  streakGeo.setAttribute('color', new THREE.BufferAttribute(streakCol, 3));
  const streakMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const streakLines = new THREE.LineSegments(streakGeo, streakMat);
  tunnelGroup.add(streakLines);

  const animate = (clockT: number) => {
    // Gentle witchspace turbulence roll & pulsing thruster plumes along flight Z-axis
    shipGroup.rotation.z = Math.sin(clockT * 2.4) * 0.14;
    const plumeScale = 0.88 + Math.sin(clockT * 18) * 0.28;
    for (const pl of activePlumes) pl.scale.set(1, 1, plumeScale);

    innerVortex.rotation.z = clockT * 1.6;
    outerTubeMat.opacity = 0.12 + 0.045 * Math.sin(clockT * 6.5);

    for (const wr of warpRings) {
      const p = (clockT * 1.15 + wr.phase) % 1;
      const z = 3.9 - p * 8.6;
      const scale = 0.72 + p * 0.72;
      wr.mesh.position.z = z;
      wr.mesh.scale.setScalar(scale);
      const edgeFade = Math.sin(p * Math.PI);
      wr.mat.opacity = edgeFade * 0.78;
    }

    const posAttr = streakGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < STREAK_COUNT; i++) {
      const sd = streakSeeds[i];
      const p = (clockT * sd.speed + sd.phase) % 1;
      const zHead = 4.1 - p * 8.8;
      const zTail = zHead - sd.len;
      const taper = 0.78 + p * 0.55;
      const x = Math.cos(sd.angle + clockT * 0.35) * sd.rad * taper;
      const y = Math.sin(sd.angle + clockT * 0.35) * sd.rad * taper;
      posAttr.setXYZ(i * 2, x, y, zHead);
      posAttr.setXYZ(i * 2 + 1, x, y, zTail);
    }
    posAttr.needsUpdate = true;
  };

  const dispose = () => {
    disposed = true;
    // Dispose tunnel & fallback meshes without disposing shared cached STL BufferGeometries
    tunnelGroup.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose();
        const m = obj.material;
        if (Array.isArray(m)) m.forEach(mat => mat.dispose());
        else m?.dispose();
      }
    });
    fallback.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const m = obj.material;
        if (Array.isArray(m)) m.forEach(mat => mat.dispose());
        else m?.dispose();
      }
    });
  };

  return { group, shipGroup, setShip, animate, dispose };
}
