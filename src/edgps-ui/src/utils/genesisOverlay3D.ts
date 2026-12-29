import * as THREE from 'three';
import {
  AU_METERS,
  TRUE_1TO1_METERS_PER_UNIT,
  createStarAuMapper,
  type KeplerNode,
  type OrreryScaleMode
} from './orreryMath';
import type { GenesisForecastResult } from './genesisForecastEngine';

// ---------------------------------------------------------------------------
// C.E.P.H.E.U.S. — Genesis & Formation Forecast 3D Overlay Renderer (Phase 2)
// Purely visual, non-destructive overlay mounted into the System Orrery scene.
// All meshes carry userData.hideInPlate = true so standard Discovery Plates
// stay 100% pure. Zero GPU/CPU cost when toggled OFF.
// ---------------------------------------------------------------------------

export interface GenesisNodeHandle {
  node: KeplerNode;
  pivot: THREE.Object3D;
  tiltGroup?: THREE.Object3D;
}

export interface GenesisOverlayLabelAnchor {
  id: string;
  text: string;
  colorCss: string;
  worldPos: THREE.Vector3;
}

export interface GenesisOverlayRig {
  group: THREE.Group;
  update: (clockSec: number) => void;
  getLabelAnchors: () => GenesisOverlayLabelAnchor[];
  dispose: () => void;
}

function markHideInPlate(obj: THREE.Object3D): void {
  obj.userData.hideInPlate = true;
  obj.traverse((child) => {
    child.userData.hideInPlate = true;
  });
}

function createDashedCircle(
  radius: number,
  colorHex: number,
  opacity: number,
  segments = 128,
  yOffset = 0.03
): THREE.Line {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, yOffset, Math.sin(a) * radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const circum = Math.max(1, 2 * Math.PI * radius);
  const dashSize = Math.max(0.15, circum / 72);
  const gapSize = dashSize * 0.65;
  const mat = new THREE.LineDashedMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    dashSize,
    gapSize,
    depthWrite: false
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  markHideInPlate(line);
  return line;
}

function createRingBand(
  rIn: number,
  rOut: number,
  colorHex: number,
  opacity: number,
  segments = 112,
  yOffset = 0.02
): THREE.Mesh | null {
  if (!Number.isFinite(rIn) || !Number.isFinite(rOut) || rOut <= rIn + 0.02) return null;
  const geo = new THREE.RingGeometry(rIn, rOut, segments);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = yOffset;
  markHideInPlate(mesh);
  return mesh;
}

function createEmbryoMarker(colorHex: number, scale: number): THREE.Group {
  const g = new THREE.Group();
  const s = Math.max(0.08, scale);

  // Translucent holographic diamond core (unmistakably synthetic, never looks like a solid real planet)
  const coreGeo = new THREE.OctahedronGeometry(s * 0.58, 0);
  const coreMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    wireframe: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false
  });
  const core = new THREE.Mesh(coreGeo, coreMat);
  g.add(core);

  // Outer reticle halo ring
  const halo = createDashedCircle(s * 1.18, colorHex, 0.78, 36, 0);
  g.add(halo);

  markHideInPlate(g);
  return g;
}

interface OrbitingMarker {
  marker: THREE.Group;
  orbitR: number;
  baseAngle: number;
  angularSpeed: number;
}

interface RochePlanetRig {
  planetBodyId: number;
  group: THREE.Group;
  moonMarker: THREE.Group;
  orbitR: number;
  baseAngle: number;
  labelAnchor: GenesisOverlayLabelAnchor;
}

export function buildGenesisOverlayRig(
  forecast: GenesisForecastResult,
  nodeLookup: Map<number, GenesisNodeHandle>,
  scaleMode: OrreryScaleMode,
  options?: { hideNurseryMarkers?: boolean }
): GenesisOverlayRig {
  const hideNurseryMarkers = Boolean(options?.hideNurseryMarkers);
  const rootGroup = new THREE.Group();
  rootGroup.name = 'GenesisForecastOverlay';
  markHideInPlate(rootGroup);

  const labelAnchors: GenesisOverlayLabelAnchor[] = [];
  const orbitingMarkers: OrbitingMarker[] = [];
  const rocheRigs: RochePlanetRig[] = [];

  // 1. Host-centered Thermodynamic Lines, Binary Instability & Nursery Bands
  const hostHandle =
    nodeLookup.get(forecast.hostBodyId) ??
    (forecast.primaryStar ? nodeLookup.get(forecast.primaryStar.bodyId) : undefined);

  const hostGroup = new THREE.Group();
  markHideInPlate(hostGroup);
  rootGroup.add(hostGroup);

  const hostLabelLocals: Array<{ anchor: GenesisOverlayLabelAnchor; localPos: THREE.Vector3 }> = [];

  if (hostHandle) {
    const mapAu = createStarAuMapper(hostHandle.node, scaleMode);
    const maxChildR = hostHandle.node.children.reduce(
      (mx, c) => Math.max(mx, c.aDisplay || 0),
      hostHandle.node.visualRadius * 4 + 12
    );
    const maxSensibleR = Math.max(maxChildR * 2.4, hostHandle.node.visualRadius * 8 + 30);

    // 1a. H2O Frost / Snow Line (~170 K) — dashed amber ring (skip on non-luminous Black Hole hosts!)
    const snowAu = forecast.thermo.waterSnowLineAu;
    const snowR = !forecast.thermo.isNonLuminousHost && snowAu > 0 ? mapAu(snowAu) : 0;
    if (!forecast.thermo.isNonLuminousHost && Number.isFinite(snowR) && snowR > hostHandle.node.visualRadius * 1.08 && snowR <= maxSensibleR * 1.4) {
      hostGroup.add(createDashedCircle(snowR, 0xf59e0b, 0.72, 128, 0.04));
      const band = createRingBand(snowR * 0.985, snowR * 1.015, 0xf59e0b, 0.11, 112, 0.02);
      if (band) hostGroup.add(band);

      const anchor: GenesisOverlayLabelAnchor = {
        id: 'genesis_snowline',
        text: `H₂O SNOW · ${snowAu < 1 ? snowAu.toFixed(2) : snowAu.toFixed(1)} AU`,
        colorCss: '#fbbf24',
        worldPos: new THREE.Vector3()
      };
      labelAnchors.push(anchor);
      hostLabelLocals.push({ anchor, localPos: new THREE.Vector3(snowR, 0.05, 0) });
    }

    // 1b. CO Outer Ice Line (~25 K) — subtle dashed sky-blue ring (only if luminous host & within sensible view extent)
    const coAu = forecast.thermo.coIceLineAu;
    const coR = !forecast.thermo.isNonLuminousHost && coAu > 0 ? mapAu(coAu) : 0;
    if (!forecast.thermo.isNonLuminousHost && Number.isFinite(coR) && coR > snowR * 1.15 && coR <= maxSensibleR * 1.3) {
      hostGroup.add(createDashedCircle(coR, 0x38bdf8, 0.42, 128, 0.03));
      const anchor: GenesisOverlayLabelAnchor = {
        id: 'genesis_co_line',
        text: `CO ICE · ${coAu.toFixed(1)} AU`,
        colorCss: '#7dd3fc',
        worldPos: new THREE.Vector3()
      };
      labelAnchors.push(anchor);
      hostLabelLocals.push({ anchor, localPos: new THREE.Vector3(-coR, 0.05, 0) });
    }

    // 1c. Holman & Wiegert (1999) Binary Instability Cavity / Truncation
    if (forecast.binaryStability) {
      const rCrit = mapAu(forecast.binaryStability.criticalRadiusAu);
      if (Number.isFinite(rCrit) && rCrit > 0.2 && rCrit <= maxSensibleR * 1.4) {
        if (forecast.binaryStability.mode === 'P_TYPE_CIRCUMBINARY') {
          const innerCav = Math.max(hostHandle.node.visualRadius * 1.1, rCrit * 0.28);
          const cavBand = createRingBand(innerCav, rCrit, 0xf43f5e, 0.085, 112, 0.015);
          if (cavBand) hostGroup.add(cavBand);
          hostGroup.add(createDashedCircle(rCrit, 0xfb7185, 0.72, 112, 0.045));
        } else {
          // S-type outer truncation edge
          hostGroup.add(createDashedCircle(rCrit, 0xfb7185, 0.65, 112, 0.045));
          const outerEdge = createRingBand(rCrit, rCrit * 1.045, 0xf43f5e, 0.09, 112, 0.015);
          if (outerEdge) hostGroup.add(outerEdge);
        }

        const anchor: GenesisOverlayLabelAnchor = {
          id: 'genesis_hw_crit',
          text:
            forecast.binaryStability.mode === 'P_TYPE_CIRCUMBINARY'
              ? `BINARY CAVITY · ${forecast.binaryStability.criticalRadiusAu.toFixed(2)} AU`
              : `S-TYPE LIMIT · ${forecast.binaryStability.criticalRadiusAu.toFixed(2)} AU`,
          colorCss: '#fda4af',
          worldPos: new THREE.Vector3()
        };
        labelAnchors.push(anchor);
        hostLabelLocals.push({
          anchor,
          localPos: new THREE.Vector3(0, 0.06, -rCrit)
        });
      }
    }

    // 1d. Planetary Nursery Gaps & Belt Assembly Zones (strictly hidden if gapAnalysisLocked or in Future Epoch where worlds have already spawned)
    if (!hideNurseryMarkers && !forecast.gapAnalysisLocked && forecast.planetaryCandidates.length > 0) {
      forecast.planetaryCandidates.forEach((cand, idx) => {
        const rIn = mapAu(cand.zoneInnerAu);
        const rOut = mapAu(cand.zoneOuterAu);
        const rMid = mapAu(cand.predictedOrbitAu);
        if (!Number.isFinite(rMid) || rMid <= 0) return;

        const isBelt = cand.kind === 'belt_assembly';
        const colorHex = isBelt ? 0xfbbf24 : 0x10b981;
        const borderHex = isBelt ? 0xfde68a : 0x34d399;

        const bandIn = Math.max(hostHandle.node.visualRadius * 1.05, Math.min(rIn, rMid * 0.92));
        const bandOut = Math.max(bandIn + Math.max(0.25, rMid * 0.06), Math.max(rOut, rMid * 1.08));

        const band = createRingBand(bandIn, bandOut, colorHex, isBelt ? 0.14 : 0.13, 112, 0.025 + idx * 0.004);
        if (band) hostGroup.add(band);

        hostGroup.add(createDashedCircle(rMid, borderHex, 0.72, 112, 0.05 + idx * 0.004));

        const markerScale = Math.max(
          0.18,
          Math.min(1.8, Math.max(hostHandle.node.visualRadius * 0.22, (bandOut - bandIn) * 0.18))
        );
        const marker = createEmbryoMarker(borderHex, markerScale);
        const baseAngle = 0.75 + idx * 1.9;
        marker.position.set(Math.cos(baseAngle) * rMid, 0.08, Math.sin(baseAngle) * rMid);
        hostGroup.add(marker);

        orbitingMarkers.push({
          marker,
          orbitR: rMid,
          baseAngle,
          angularSpeed: 0.12 / Math.pow(Math.max(0.15, cand.predictedOrbitAu), 0.35)
        });

        const anchor: GenesisOverlayLabelAnchor = {
          id: `genesis_cand_${cand.id}`,
          text: `◌ ${isBelt ? 'BELT EMBRYO' : 'NURSERY'} · ${cand.predictedOrbitAu < 0.1 ? cand.predictedOrbitAu.toFixed(3) : cand.predictedOrbitAu.toFixed(2)} AU`,
          colorCss: isBelt ? '#fde68a' : '#6ee7b7',
          worldPos: new THREE.Vector3()
        };
        labelAnchors.push(anchor);
        hostLabelLocals.push({
          anchor,
          localPos: new THREE.Vector3(Math.cos(baseAngle) * rMid, 0.12, Math.sin(baseAngle) * rMid)
        });
      });
    }
  }

  // 2. Roche-Edge Moon-Spawning Halos on Qualifying Scanned Ringed Worlds (hidden once synthetic moonlets spawn in Future Epoch)
  for (let i = 0; !hideNurseryMarkers && i < forecast.rocheMoonCandidates.length; i++) {
    const mc = forecast.rocheMoonCandidates[i];
    const pHandle = nodeLookup.get(mc.hostBodyId);
    if (!pHandle) continue;

    const pBody = pHandle.node.body;
    const pVisualR = Math.max(0.05, pHandle.node.visualRadius);
    const pPhysR = pBody.radius ?? 0;

    let rocheVisualR: number;
    let spawnVisualR: number;

    if (scaleMode === 'true_1to1' && pPhysR > 0) {
      const rocheM = mc.zoneInnerAu * AU_METERS;
      const spawnM = mc.predictedOrbitMeters;
      rocheVisualR = Math.max(pVisualR * 1.15, rocheM / TRUE_1TO1_METERS_PER_UNIT);
      spawnVisualR = Math.max(rocheVisualR * 1.12, spawnM / TRUE_1TO1_METERS_PER_UNIT);
    } else {
      // Match compressed planetary visual ring scale cleanly
      const rp = mc.orbitInHostRadii ?? 3.0;
      const clampedSpawnRp = Math.max(2.1, Math.min(4.8, 1.55 + Math.log1p(rp) * 1.25));
      rocheVisualR = pVisualR * (clampedSpawnRp * 0.84);
      spawnVisualR = pVisualR * clampedSpawnRp;
    }

    const pGroup = new THREE.Group();
    // Orientation is synced directly from the planet's live tiltGroup world quaternion each frame,
    // guaranteeing 100% co-planar alignment with the planet's real 3D rings at any inclination & axial tilt!

    // Violet dashed fluid Roche limit + outer moonlet spawn track
    pGroup.add(createDashedCircle(rocheVisualR, 0xc084fc, 0.78, 72, 0.01));
    pGroup.add(createDashedCircle(spawnVisualR, 0xe879f9, 0.58, 72, 0.015));
    const haloBand = createRingBand(rocheVisualR, spawnVisualR, 0xa855f7, 0.14, 72, 0.005);
    if (haloBand) pGroup.add(haloBand);

    const moonMarker = createEmbryoMarker(0xf0abfc, Math.max(0.05, pVisualR * 0.24));
    const baseAngle = 0.9 + i * 1.4;
    moonMarker.position.set(Math.cos(baseAngle) * spawnVisualR, 0.02, Math.sin(baseAngle) * spawnVisualR);
    pGroup.add(moonMarker);

    markHideInPlate(pGroup);
    rootGroup.add(pGroup);

    const labelAnchor: GenesisOverlayLabelAnchor = {
      id: `genesis_roche_${mc.hostBodyId}`,
      text: `◌ ROCHE MOONLET · ${mc.rocheRatio?.toFixed(2)}× d_R`,
      colorCss: '#f0abfc',
      worldPos: new THREE.Vector3()
    };
    labelAnchors.push(labelAnchor);

    rocheRigs.push({
      planetBodyId: mc.hostBodyId,
      group: pGroup,
      moonMarker,
      orbitR: spawnVisualR,
      baseAngle,
      labelAnchor
    });
  }

  const tmpWorld = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpLocal = new THREE.Vector3();

  const update = (clockSec: number) => {
    if (hostHandle) {
      const hostFrame = forecast.hostIsBarycenter ? hostHandle.pivot : (hostHandle.tiltGroup ?? hostHandle.pivot);
      hostFrame.getWorldPosition(tmpWorld);
      hostFrame.getWorldQuaternion(tmpQuat);
      hostGroup.position.copy(tmpWorld);
      hostGroup.quaternion.copy(tmpQuat);

      for (const om of orbitingMarkers) {
        const ang = om.baseAngle + clockSec * om.angularSpeed;
        om.marker.position.set(Math.cos(ang) * om.orbitR, 0.08, Math.sin(ang) * om.orbitR);
        om.marker.rotation.y = clockSec * 0.9;
      }

      hostGroup.updateMatrixWorld(true);
      for (const item of hostLabelLocals) {
        item.anchor.worldPos.copy(item.localPos).applyMatrix4(hostGroup.matrixWorld);
      }
    }

    for (const rr of rocheRigs) {
      const ph = nodeLookup.get(rr.planetBodyId);
      if (!ph) {
        rr.group.visible = false;
        continue;
      }
      rr.group.visible = true;
      // Match the planet's exact ring-plane frame (tiltGroup inherits orbital inclination + axialTilt!)
      const ringFrame = ph.tiltGroup ?? ph.pivot;
      ringFrame.getWorldPosition(tmpWorld);
      ringFrame.getWorldQuaternion(tmpQuat);
      rr.group.position.copy(tmpWorld);
      rr.group.quaternion.copy(tmpQuat);
      const ang = rr.baseAngle + clockSec * 0.45;
      rr.moonMarker.position.set(Math.cos(ang) * rr.orbitR, 0.02, Math.sin(ang) * rr.orbitR);
      rr.moonMarker.rotation.y = clockSec * 1.4;
      rr.group.updateMatrixWorld(true);
      tmpLocal.copy(rr.moonMarker.position);
      rr.labelAnchor.worldPos.copy(tmpLocal).applyMatrix4(rr.group.matrixWorld);
    }
  };

  const dispose = () => {
    rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry?.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
  };

  return {
    group: rootGroup,
    update,
    getLabelAnchors: () => labelAnchors,
    dispose
  };
}
