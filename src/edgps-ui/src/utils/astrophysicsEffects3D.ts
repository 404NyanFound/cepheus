import * as THREE from 'three';
import {
  isBlackHoleBody,
  isNeutronBody,
  isWhiteDwarfBody,
  type AstrophysicalInteraction
} from './astrophysicsInteractions';
import { getStarColor } from '../types';

export interface LiveInteractionRig {
  group: THREE.Group;
  update: (
    timeSec: number,
    cameraPos: THREE.Vector3,
    getWorldPos: (bodyId: number, out: THREE.Vector3) => boolean,
    getVisualRadius: (bodyId: number) => number,
    getOrbitalFrame: (bodyId: number, velOut: THREE.Vector3, normalOut: THREE.Vector3) => boolean
  ) => void;
  dispose: () => void;
}


import {
  NOISE_GLSL,
  createMhdAccretionDiskMaterial,
  createGargantuaLensedHaloMaterial,
  createWispyPlasmaStreamMaterial,
  createSynchrotronJetMaterial,
  createSoftFlareBillboardMaterial,
  createStreamParticlesMaterial,
  createBowShockMaterial,
  createHemisphereGlowMaterial,
  buildVariableStreamGeometry,
  buildParabolicTwinJetGeometry,
  buildParabolicBowShockGeometry,
  buildPinwheelSpiralGeometry,
  buildBasisMatrix,
  createPulsingCoronaShellMaterial,
  createGravitationalWaveRippleMaterial,
  createPlasmaTorusMaterial,
  createDecretionDiskMaterial,
  createKerrErgosphereMaterial,
  buildTwistedMagnetarLoopsGeometry,
  createMagnetarFluxTubeMaterial,
  createWrBipolarNebulaMaterial,
  createAgbDustShellMaterial,
  createHotJupiterShiftMaterial,
  createEyeballWorldMaterial,
  createPulsarWindNebulaMaterial,
  buildAlfvenFluxBridgeGeometry,
  buildSuperflareArchesGeometry,
  createSuperflareMaterial,
  createEinsteinLensingRingMaterial
} from './astrophysicsShaders3D';

export function buildAstrophysicalInteractionRig(
  interactions: AstrophysicalInteraction[]
): LiveInteractionRig {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const updaters: ((
    timeSec: number,
    cameraPos: THREE.Vector3,
    getWorldPos: (bodyId: number, out: THREE.Vector3) => boolean,
    getVisualRadius: (bodyId: number) => number,
    getOrbitalFrame: (bodyId: number, velOut: THREE.Vector3, normalOut: THREE.Vector3) => boolean
  ) => void)[] = [];

  const pPos = new THREE.Vector3();
  const sPos = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const velDir = new THREE.Vector3();
  const orbNormal = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const planeUp = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  const camUpProj = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  const invDiskQuat = new THREE.Quaternion();
  const defaultUp = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);

  const computeOrbitalBasis = (
    primaryId: number,
    secondaryId: number,
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    getOrbitalFrame: (bodyId: number, velOut: THREE.Vector3, normalOut: THREE.Vector3) => boolean
  ) => {
    axis.subVectors(toPos, fromPos).normalize();
    const gotFrame =
      getOrbitalFrame(secondaryId, velDir, orbNormal) ||
      getOrbitalFrame(primaryId, velDir, orbNormal);
    if (gotFrame && orbNormal.lengthSq() > 1e-4) {
      planeUp.copy(orbNormal).normalize();
    } else {
      planeUp.copy(Math.abs(axis.y) > 0.96 ? altUp : defaultUp);
    }
    tangent.crossVectors(planeUp, axis);
    if (tangent.lengthSq() < 1e-5) {
      tangent.crossVectors(altUp, axis);
    }
    tangent.normalize();
    planeUp.crossVectors(axis, tangent).normalize();
  };

  for (const inter of interactions) {
    // -----------------------------------------------------------------------
    // #1 ROCHE-LOBE OVERFLOW & ACCRETION DISK (Interstellar / NASA SVS Grade!)
    // -----------------------------------------------------------------------
    if (inter.kind === 'roche_overflow') {
      const isBh = isBlackHoleBody(inter.primaryBody);
      const isCompact = isBh || isNeutronBody(inter.primaryBody) || isWhiteDwarfBody(inter.primaryBody);
      const donorColor = getStarColor(inter.secondaryBody.subType);

      // A) True 3D Volumetric Shakura-Sunyaev MHD Accretion Disk aligned to true 3D orbital plane!
      const diskHolder = new THREE.Group();
      const volDiskGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.52, 48, 1, false);
      const diskMat = createMhdAccretionDiskMaterial(isCompact, isBh);
      const diskMesh = new THREE.Mesh(volDiskGeo, diskMat);
      diskMesh.renderOrder = 14;
      diskHolder.add(diskMesh);
      const haloPlaneGeo = new THREE.PlaneGeometry(2, 2, 1, 1);

      // Parabolic collimated synchrotron polar jets (NO stiff pencil straw!)
      let jetMesh: THREE.Mesh | null = null;
      let jetMat: THREE.ShaderMaterial | null = null;
      if (inter.hasRelativisticJets) {
        const jetGeo = buildParabolicTwinJetGeometry(1.0, 28, 16);
        jetMat = createSynchrotronJetMaterial();
        jetMesh = new THREE.Mesh(jetGeo, jetMat);
        jetMesh.renderOrder = 12;
        diskHolder.add(jetMesh);
        disposables.push(jetGeo, jetMat);
      }
      group.add(diskHolder);

      // B) Gargantua Relativistic Lensed Upper/Lower Disk Arch (for Black Hole accretors!)
      let lensedHaloMesh: THREE.Mesh | null = null;
      let lensedHaloMat: THREE.ShaderMaterial | null = null;
      if (isBh) {
        lensedHaloMat = createGargantuaLensedHaloMaterial();
        lensedHaloMesh = new THREE.Mesh(haloPlaneGeo, lensedHaloMat);
        lensedHaloMesh.renderOrder = 15;
        group.add(lensedHaloMesh);
        disposables.push(lensedHaloMat);
      }

      // C) Broad Multi-Layered Wispy L1 Plasma Funnel wrapping tangentially into disk rim!
      const streamPoints = [
        new THREE.Vector3(0.0, 0.0, -0.02),
        new THREE.Vector3(0.05, 0.0, 0.22),
        new THREE.Vector3(0.22, 0.0, 0.54),
        new THREE.Vector3(0.32, 0.0, 0.80),
        new THREE.Vector3(0.14, 0.0, 0.99),
        new THREE.Vector3(-0.14, 0.0, 1.02)
      ];
      // Inner hot core stream: broad at donor chromosphere -> pinches at L1 throat -> fans into disk rim
      const coreStreamGeo = buildVariableStreamGeometry(
        streamPoints,
        u => {
          const nozzle = 0.075 * Math.exp(-u * 6.5);
          const throat = 0.022 + 0.018 * Math.pow(u, 1.3);
          return nozzle + throat;
        },
        44,
        14
      );
      const donorTempK = inter.secondaryBody.surfaceTemperature ?? 5000;
      const streamHotTip =
        donorTempK >= 8500 ? '#e0f2fe' : donorTempK < 2200 ? '#fae8ff' : '#fff4d4';
      const streamOuterA =
        donorTempK >= 8500 ? '#38bdf8' : donorTempK < 2200 ? '#c026d3' : '#ea580c';
      const streamOuterB =
        donorTempK >= 8500 ? '#bae6fd' : donorTempK < 2200 ? '#f0abfc' : '#fbbf24';
      const coreStreamMat = createWispyPlasmaStreamMaterial(donorColor, streamHotTip, 1.85, 0.72, 1.55);
      const coreStreamMesh = new THREE.Mesh(coreStreamGeo, coreStreamMat);
      coreStreamMesh.renderOrder = 15;

      // Outer wispy turbulent gas sheath enveloping the core stream (thermally matched to donor star!)
      const outerStreamGeo = buildVariableStreamGeometry(
        streamPoints,
        u => {
          const nozzle = 0.155 * Math.exp(-u * 5.2);
          const sheath = 0.048 + 0.052 * Math.pow(u, 1.2);
          return nozzle + sheath;
        },
        44,
        14
      );
      const outerStreamMat = createWispyPlasmaStreamMaterial(streamOuterA, streamOuterB, 1.35, 0.34, 2.2);
      const outerStreamMesh = new THREE.Mesh(outerStreamGeo, outerStreamMat);
      outerStreamMesh.renderOrder = 14;

      // Animated streaming plasma ember particles (180 drifting luminous gas knots!)
      const pCount = 180;
      const pPosArr = new Float32Array(pCount * 3);
      const pPhaseArr = new Float32Array(pCount);
      const pSizeArr = new Float32Array(pCount);
      const pScatterArr = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        pPhaseArr[i] = i / pCount + ((i * 73) % 100) * 0.003;
        pSizeArr[i] = 0.65 + ((i * 37) % 100) * 0.012;
        const a1 = ((i * 197) % 360) * (Math.PI / 180);
        const rad = Math.sqrt(((i * 53) % 100) / 100);
        pScatterArr[i * 3] = Math.cos(a1) * rad;
        pScatterArr[i * 3 + 1] = Math.sin(a1) * rad * 0.45;
        pScatterArr[i * 3 + 2] = (((i * 29) % 100) / 100 - 0.5) * 0.3;
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPosArr, 3));
      pGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhaseArr, 1));
      pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSizeArr, 1));
      pGeo.setAttribute('aScatter', new THREE.BufferAttribute(pScatterArr, 3));
      const pMat = createStreamParticlesMaterial(donorColor, '#fff7d6');
      const pPoints = new THREE.Points(pGeo, pMat);
      pPoints.frustumCulled = false;
      pPoints.renderOrder = 16;

      const streamGroup = new THREE.Group();
      streamGroup.add(outerStreamMesh, coreStreamMesh, pPoints);
      group.add(streamGroup);

      // D) Soft Volumetric Impact Shock Flare + L1 Coronal Prominence Collar (NO hard spheres or domes!)
      const flareGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
      const impactFlareMat = createSoftFlareBillboardMaterial('#fffbeb', '#f97316', 0.72);
      const impactFlareMesh = new THREE.Mesh(flareGeo, impactFlareMat);
      impactFlareMesh.renderOrder = 16;

      const l1CollarMat = createSoftFlareBillboardMaterial('#fff3c4', donorColor, 0.52);
      const l1CollarMesh = new THREE.Mesh(flareGeo, l1CollarMat);
      l1CollarMesh.renderOrder = 14;
      group.add(impactFlareMesh, l1CollarMesh);

      disposables.push(
        volDiskGeo, haloPlaneGeo, diskMat,
        coreStreamGeo, coreStreamMat, outerStreamGeo, outerStreamMat,
        pGeo, pMat,
        flareGeo, impactFlareMat, l1CollarMat
      );

      const impactLocal = new THREE.Vector3(0.24, 0.0, 0.88);
      const streamOrigin = new THREE.Vector3();
      const camLocalTmp = new THREE.Vector3();

      updaters.push((t, camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          diskHolder.visible = streamGroup.visible = impactFlareMesh.visible = l1CollarMesh.visible = false;
          if (lensedHaloMesh) lensedHaloMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rAcc = Math.max(0.04, getRad(inter.primaryId));
        const rDon = Math.max(0.08, getRad(inter.secondaryId));

        diskHolder.visible = streamGroup.visible = impactFlareMesh.visible = l1CollarMesh.visible = true;
        diskMat.uniforms.uTime.value = t;
        coreStreamMat.uniforms.uTime.value = t;
        outerStreamMat.uniforms.uTime.value = t;
        pMat.uniforms.uTime.value = t;
        impactFlareMat.uniforms.uTime.value = t;
        l1CollarMat.uniforms.uTime.value = t;
        if (jetMat) jetMat.uniforms.uTime.value = t;
        if (lensedHaloMat) lensedHaloMat.uniforms.uTime.value = t;

        // Compute true 3D orbital plane orthonormal frame (tangent, planeUp, axis)!
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);

        // Size disk physically to fill ~55-62% of the accretor's side of the separation
        const maxSafeDiskR = Math.max(rAcc * 4.5, (dist - rDon) * 0.72);
        const diskR = Math.max(rAcc * (isBh ? 6.5 : 3.6), Math.min(dist * 0.44, maxSafeDiskR));

        diskHolder.position.copy(pPos);
        diskHolder.quaternion.setFromRotationMatrix(basisMat);
        diskMesh.scale.set(diskR, diskR, diskR);

        // Pass exact camera position in normalized local disk space for 3D volumetric ray-marching!
        invDiskQuat.copy(diskHolder.quaternion).invert();
        camLocalTmp.subVectors(camPos, pPos).applyQuaternion(invDiskQuat).divideScalar(Math.max(1e-4, diskR));
        diskMat.uniforms.uCamLocalPos.value.copy(camLocalTmp);
        diskMat.uniforms.uOccRadius.value = Math.max(0.08, Math.min(0.22, rAcc / Math.max(1e-4, diskR)));
        const isCamInside =
          camLocalTmp.x * camLocalTmp.x + camLocalTmp.z * camLocalTmp.z < 1.04 &&
          Math.abs(camLocalTmp.y) < 0.28;
        const desiredSide = isCamInside ? THREE.BackSide : THREE.FrontSide;
        if (diskMat.side !== desiredSide) diskMat.side = desiredSide;

        if (jetMesh) {
          jetMesh.scale.set(diskR * 0.85, diskR * 2.55, diskR * 0.85);
        }

        // Gargantua lensed upper/lower disk arch: billboard aligned to projected disk polar axis!
        if (lensedHaloMesh) {
          lensedHaloMesh.visible = true;
          lensedHaloMesh.position.copy(pPos);
          camDir.subVectors(camPos, pPos).normalize();
          camUpProj.copy(planeUp).addScaledVector(camDir, -planeUp.dot(camDir));
          if (camUpProj.lengthSq() < 1e-4) camUpProj.copy(defaultUp);
          camUpProj.normalize();
          camRight.crossVectors(camUpProj, camDir).normalize();
          buildBasisMatrix(camRight, camUpProj, camDir, basisMat);
          lensedHaloMesh.quaternion.setFromRotationMatrix(basisMat);
          const haloR = diskR * 0.86;
          lensedHaloMesh.scale.set(haloR, haloR, 1);
        }

        // Orient curved ballistic L1 plasma stream strictly inside the true orbital plane!
        const startOff = Math.min(dist * 0.44, rDon * 0.86);
        streamOrigin.copy(sPos).addScaledVector(axis, startOff);
        const span = Math.max(0.08, dist - startOff - diskR * 0.12);
        streamGroup.position.copy(streamOrigin);
        streamGroup.quaternion.copy(diskHolder.quaternion);
        streamGroup.scale.set(span, span, span);

        // Soft volumetric impact shock flare right where stream merges tangentially into outer disk rim
        impactFlareMesh.position.copy(impactLocal).multiplyScalar(span).applyQuaternion(streamGroup.quaternion).add(streamOrigin);
        impactFlareMesh.lookAt(camPos);
        const flareR = Math.max(diskR * 0.24, span * 0.14);
        impactFlareMesh.scale.set(flareR, flareR, 1);

        // Soft L1 chromospheric prominence flare collar right at donor surface nozzle (zero floating dome!)
        l1CollarMesh.position.copy(sPos).addScaledVector(axis, Math.min(dist * 0.45, rDon * 0.96));
        l1CollarMesh.lookAt(camPos);
        const collarR = Math.max(rDon * 0.46, span * 0.18);
        l1CollarMesh.scale.set(collarR, collarR, 1);
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #3 CONTACT / OVERCONTACT BINARY (W Ursae Majoris Peanut Plasma Bridge)
    // -----------------------------------------------------------------------
    if (inter.kind === 'contact_binary') {
      const colA = getStarColor(inter.primaryBody.subType);
      const colB = getStarColor(inter.secondaryBody.subType);
      const neckGeo = buildVariableStreamGeometry(
        [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0.5), new THREE.Vector3(0, 0, 1)],
        u => 0.34 - 0.10 * Math.sin(u * Math.PI),
        28,
        16
      );
      const neckMat = createWispyPlasmaStreamMaterial(colA, colB, 0.75, 0.82, 1.45);
      const neckMesh = new THREE.Mesh(neckGeo, neckMat);
      neckMesh.renderOrder = 14;
      group.add(neckMesh);

      const bridgeFlareGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
      const bridgeFlareMat = createSoftFlareBillboardMaterial('#fff7d6', colA, 0.52);
      const bridgeFlare = new THREE.Mesh(bridgeFlareGeo, bridgeFlareMat);
      bridgeFlare.renderOrder = 15;
      group.add(bridgeFlare);

      disposables.push(neckGeo, neckMat, bridgeFlareGeo, bridgeFlareMat);

      updaters.push((t, camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          neckMesh.visible = bridgeFlare.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rA = Math.max(0.1, getRad(inter.primaryId));
        const rB = Math.max(0.1, getRad(inter.secondaryId));
        neckMesh.visible = bridgeFlare.visible = true;
        neckMat.uniforms.uTime.value = t;
        bridgeFlareMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        neckMesh.position.copy(pPos);
        neckMesh.quaternion.setFromRotationMatrix(basisMat);
        const neckW = Math.min(rA, rB) * 1.55;
        neckMesh.scale.set(neckW, neckW, dist);

        bridgeFlare.position.lerpVectors(pPos, sPos, 0.5);
        bridgeFlare.lookAt(camPos);
        bridgeFlare.scale.setScalar(Math.min(rA, rB) * 0.95);
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #2 ELLIPSOIDAL TIDAL DISTORTION (Soft Coronal L1 Bulge — NO hard dome!)
    // -----------------------------------------------------------------------
    if (inter.kind === 'tidal_teardrop') {
      const colDon = getStarColor(inter.secondaryBody.subType);
      const fill = Math.max(0.48, Math.min(0.95, inter.rocheFillFactor ?? 0.65));
      const flareGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
      const flareMat = createSoftFlareBillboardMaterial('#fff5d6', colDon, 0.38 + (fill - 0.48) * 0.42);
      const flareMesh = new THREE.Mesh(flareGeo, flareMat);
      flareMesh.renderOrder = 14;
      group.add(flareMesh);

      const bulgeGeo = new THREE.SphereGeometry(1, 22, 16);
      const bulgeMat = createHemisphereGlowMaterial(colDon, 2.4, 0.34 + (fill - 0.48) * 0.35);
      const bulgeMesh = new THREE.Mesh(bulgeGeo, bulgeMat);
      bulgeMesh.renderOrder = 13;
      group.add(bulgeMesh);
      disposables.push(flareGeo, flareMat, bulgeGeo, bulgeMat);

      updaters.push((t, camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          bulgeMesh.visible = flareMesh.visible = false;
          return;
        }
        const rS = Math.max(0.08, getRad(inter.secondaryId));
        bulgeMesh.visible = flareMesh.visible = true;
        bulgeMat.uniforms.uTime.value = t;
        flareMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        bulgeMesh.position.copy(sPos);
        bulgeMesh.quaternion.setFromRotationMatrix(basisMat);
        bulgeMesh.scale.set(rS * 1.015, rS * 1.015, rS * (1.04 + (fill - 0.48) * 0.16));

        flareMesh.position.copy(sPos).addScaledVector(axis, rS * 0.96);
        flareMesh.lookAt(camPos);
        flareMesh.scale.setScalar(rS * (0.42 + (fill - 0.48) * 0.45));
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #4 COLLIDING-WIND BOW SHOCK & WOLF-RAYET PINWHEEL SPIRAL
    // -----------------------------------------------------------------------
    if (inter.kind === 'colliding_wind') {
      const shockGeo = buildParabolicBowShockGeometry(1.0, 1.35, 36, 18);
      const shockMat = createBowShockMaterial(Boolean(inter.isPinwheel));
      const shockMesh = new THREE.Mesh(shockGeo, shockMat);
      shockMesh.renderOrder = 14;
      group.add(shockMesh);
      disposables.push(shockGeo, shockMat);

      let pinwheelMesh: THREE.Mesh | null = null;
      let pinwheelMat: THREE.ShaderMaterial | null = null;
      if (inter.isPinwheel) {
        const pwGeo = buildPinwheelSpiralGeometry(2.0, 96);
        pinwheelMat = createWispyPlasmaStreamMaterial('#fde68a', '#b45309', 0.45, 0.46, 0.65);
        pinwheelMesh = new THREE.Mesh(pwGeo, pinwheelMat);
        pinwheelMesh.renderOrder = 12;
        group.add(pinwheelMesh);
        disposables.push(pwGeo, pinwheelMat);
      }

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          shockMesh.visible = false;
          if (pinwheelMesh) pinwheelMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rWeak = Math.max(0.1, getRad(inter.secondaryId));

        shockMesh.visible = true;
        shockMat.uniforms.uTime.value = t;
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);

        const standoff = Math.max(rWeak * 1.35, dist * 0.34);
        shockMesh.position.copy(sPos).addScaledVector(axis, standoff);
        shockMesh.quaternion.setFromRotationMatrix(basisMat);
        const sScale = Math.max(rWeak * 1.6, dist * 0.36);
        shockMesh.scale.set(sScale, sScale, sScale);

        if (pinwheelMesh && pinwheelMat) {
          pinwheelMesh.visible = true;
          pinwheelMat.uniforms.uTime.value = t;
          pinwheelMesh.position.lerpVectors(pPos, sPos, 0.5);
          pinwheelMesh.quaternion.setFromRotationMatrix(basisMat);
          pinwheelMesh.rotateY(t * 0.35);
          pinwheelMesh.scale.setScalar(Math.max(dist * 0.9, rWeak * 4.5));
        }
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #5 SPIDER PULSAR (Black Widow / Redback Irradiation + Ablation Plume)
    // -----------------------------------------------------------------------
    if (inter.kind === 'spider_pulsar') {
      const irradGeo = new THREE.SphereGeometry(1, 20, 16);
      const irradMat = createHemisphereGlowMaterial('#7dd3fc', 1.6, 0.68);
      const irradMesh = new THREE.Mesh(irradGeo, irradMat);
      irradMesh.renderOrder = 14;
      group.add(irradMesh);

      const tailGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.08, 0, 0.35),
          new THREE.Vector3(0.24, 0, 0.72),
          new THREE.Vector3(0.46, 0, 1.0)
        ],
        u => 0.08 + u * 0.24,
        32,
        14
      );
      const tailMat = createWispyPlasmaStreamMaterial('#a5f3fc', '#a855f7', 1.85, 0.65, 1.85);
      const tailMesh = new THREE.Mesh(tailGeo, tailMat);
      tailMesh.renderOrder = 13;
      group.add(tailMesh);

      disposables.push(irradGeo, irradMat, tailGeo, tailMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          irradMesh.visible = tailMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rComp = Math.max(0.05, getRad(inter.secondaryId));

        irradMesh.visible = tailMesh.visible = true;
        irradMat.uniforms.uTime.value = t;
        tailMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        irradMesh.position.copy(sPos);
        irradMesh.quaternion.setFromRotationMatrix(basisMat);
        irradMesh.scale.setScalar(rComp * 1.045);

        // Swept cometary ablation plume pointing away from the pulsar inside the orbital plane
        axis.negate();
        tangent.negate();
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        const tailLen = Math.max(rComp * 6.5, Math.min(dist * 0.85, rComp * 16));
        tailMesh.position.copy(sPos);
        tailMesh.quaternion.setFromRotationMatrix(basisMat);
        tailMesh.scale.set(tailLen, tailLen, tailLen);
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #6 WIND-FED ACCRETION WAKE (Bondi-Hoyle HMXB / Cygnus X-1)
    // -----------------------------------------------------------------------
    if (inter.kind === 'wind_fed_accretion') {
      const isBh = isBlackHoleBody(inter.primaryBody);
      const diskGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.52, 48, 1, false);
      const diskMat = createMhdAccretionDiskMaterial(true, isBh);
      diskMat.uniforms.uIntensity.value = 1.05;
      const diskHolder = new THREE.Group();
      const diskMesh = new THREE.Mesh(diskGeo, diskMat);
      diskMesh.renderOrder = 14;
      diskHolder.add(diskMesh);
      group.add(diskHolder);

      const wakeGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.09, 0.0, 0.48),
          new THREE.Vector3(0.04, 0.0, 0.94)
        ],
        u => 0.16 * (1 - u) + 0.035 * u,
        32,
        14
      );
      const wakeMat = createWispyPlasmaStreamMaterial(getStarColor(inter.secondaryBody.subType), '#7dd3fc', 1.25, 0.42, 1.9);
      const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
      wakeMesh.renderOrder = 13;
      group.add(wakeMesh);

      disposables.push(diskGeo, diskMat, wakeGeo, wakeMat);

      updaters.push((t, camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          diskHolder.visible = wakeMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rAcc = Math.max(0.04, getRad(inter.primaryId));
        const rDon = Math.max(0.1, getRad(inter.secondaryId));

        diskHolder.visible = wakeMesh.visible = true;
        diskMat.uniforms.uTime.value = t;
        wakeMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);

        const diskR = Math.max(rAcc * 4.5, Math.min(dist * 0.28, rAcc * 8.0));
        diskHolder.position.copy(pPos);
        diskHolder.quaternion.setFromRotationMatrix(basisMat);
        diskMesh.scale.set(diskR, diskR, diskR);

        invDiskQuat.copy(diskHolder.quaternion).invert();
        camDir.subVectors(camPos, pPos).applyQuaternion(invDiskQuat).divideScalar(Math.max(1e-4, diskR));
        diskMat.uniforms.uCamLocalPos.value.copy(camDir);
        diskMat.uniforms.uOccRadius.value = Math.max(0.08, Math.min(0.22, rAcc / Math.max(1e-4, diskR)));
        const isCamInsideW =
          camDir.x * camDir.x + camDir.z * camDir.z < 1.04 &&
          Math.abs(camDir.y) < 0.28;
        const desiredSideW = isCamInsideW ? THREE.BackSide : THREE.FrontSide;
        if (diskMat.side !== desiredSideW) diskMat.side = desiredSideW;

        const startOff = Math.min(dist * 0.45, rDon * 1.02);
        const span = Math.max(0.06, dist - startOff);
        wakeMesh.position.copy(sPos).addScaledVector(axis, startOff);
        wakeMesh.quaternion.copy(diskHolder.quaternion);
        wakeMesh.scale.set(span, span, span);
      });
      continue;
    }

    // -----------------------------------------------------------------------
    // #7 HOT-JUPITER / ULTRA-SHORT-PERIOD EXOPLANET ATMOSPHERIC ESCAPE TAIL
    // -----------------------------------------------------------------------
    if (inter.kind === 'atmospheric_escape') {
      const isGiant = (inter.secondaryBody.subType ?? '').toLowerCase().includes('giant');
      const tailGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.09, 0, 0.34),
          new THREE.Vector3(0.28, 0, 0.70),
          new THREE.Vector3(0.52, 0, 1.0)
        ],
        u => 0.08 + u * 0.28,
        32,
        14
      );
      const tailMat = createWispyPlasmaStreamMaterial(
        isGiant ? '#7dd3fc' : '#fbbf24',
        isGiant ? '#fb923c' : '#f43f5e',
        1.45,
        0.48,
        1.95
      );
      const tailMesh = new THREE.Mesh(tailGeo, tailMat);
      tailMesh.renderOrder = 13;
      group.add(tailMesh);
      disposables.push(tailGeo, tailMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          tailMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rP = Math.max(0.04, getRad(inter.secondaryId));

        tailMesh.visible = true;
        tailMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        const tailLen = Math.max(rP * 5.2, Math.min(dist * 0.45, rP * 11.5));
        tailMesh.position.copy(sPos);
        tailMesh.quaternion.setFromRotationMatrix(basisMat);
        tailMesh.scale.set(tailLen, tailLen, tailLen);
      });
    }

    // -----------------------------------------------------------------------
    // #8 GRAVITATIONAL-WAVE INSPIRAL SPACETIME RIPPLES (Peters 1964 Quadrupole)
    // -----------------------------------------------------------------------
    if (inter.kind === 'gw_inspiral') {
      const waveHolder = new THREE.Group();
      const waveGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
      const waveMat = createGravitationalWaveRippleMaterial(inter.accentHex, inter.shaderParam ?? 0.5);
      const waveMesh = new THREE.Mesh(waveGeo, waveMat);
      waveMesh.rotation.x = -Math.PI * 0.5;
      waveMesh.renderOrder = 8;
      waveHolder.add(waveMesh);
      group.add(waveHolder);
      disposables.push(waveGeo, waveMat);

      const midPos = new THREE.Vector3();
      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          waveHolder.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rA = Math.max(0.05, getRad(inter.primaryId));
        const rB = Math.max(0.05, getRad(inter.secondaryId));
        const m1 = Math.max(0.01, inter.primaryBody.mass ?? 1);
        const m2 = Math.max(0.01, inter.secondaryBody.mass ?? 1);
        midPos.copy(pPos).multiplyScalar(m1).addScaledVector(sPos, m2).divideScalar(m1 + m2);

        waveHolder.visible = true;
        waveMat.uniforms.uTime.value = t;
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(axis, planeUp, tangent, basisMat);
        const waveRadius = Math.max(dist * 2.8, (rA + rB) * 6.5);
        waveHolder.position.copy(midPos);
        waveHolder.quaternion.setFromRotationMatrix(basisMat);
        waveHolder.scale.set(waveRadius, waveRadius, waveRadius);
      });
    }

    // -----------------------------------------------------------------------
    // #9 ROCHE-LIMIT TIDAL DISINTEGRATION RING & SHEARED REGOLITH STREAMS
    // -----------------------------------------------------------------------
    if (inter.kind === 'roche_disintegration') {
      const torusHolder = new THREE.Group();
      const torusGeo = new THREE.TorusGeometry(1.0, 0.055, 16, 96);
      const torusMat = createPlasmaTorusMaterial('#fbbf24', '#fb7185', 0.68, true);
      const torusMesh = new THREE.Mesh(torusGeo, torusMat);
      torusMesh.rotation.x = Math.PI * 0.5;
      torusMesh.renderOrder = 12;
      torusHolder.add(torusMesh);

      const trailGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(-0.35, 0, -0.18),
          new THREE.Vector3(-0.14, 0, -0.04),
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.14, 0, -0.04),
          new THREE.Vector3(0.35, 0, -0.18)
        ],
        u => 0.045 + 0.04 * Math.sin(u * Math.PI),
        36,
        12
      );
      const trailMat = createWispyPlasmaStreamMaterial('#fde68a', '#f97316', 1.35, 0.55, 2.2);
      const trailMesh = new THREE.Mesh(trailGeo, trailMat);
      trailMesh.renderOrder = 13;
      group.add(torusHolder, trailMesh);
      disposables.push(torusGeo, torusMat, trailGeo, trailMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          torusHolder.visible = false;
          trailMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rM = Math.max(0.03, getRad(inter.secondaryId));

        torusHolder.visible = true;
        trailMesh.visible = true;
        torusMat.uniforms.uTime.value = t;
        trailMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(axis, planeUp, tangent, basisMat);
        torusHolder.position.copy(pPos);
        torusHolder.quaternion.setFromRotationMatrix(basisMat);
        torusHolder.scale.set(dist, Math.max(rM * 3.8, dist * 0.08), dist);

        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        const arcSpan = Math.max(rM * 8.5, dist * 0.85);
        trailMesh.position.copy(sPos);
        trailMesh.quaternion.setFromRotationMatrix(basisMat);
        trailMesh.scale.set(arcSpan, Math.max(rM * 2.2, arcSpan * 0.14), arcSpan);
      });
    }

    // -----------------------------------------------------------------------
    // #10 IO-TYPE VOLCANIC PLASMA TORUS & ALFVÉN AURORAL FLUX TUBE
    // -----------------------------------------------------------------------
    if (inter.kind === 'io_plasma_torus') {
      const isCryo = (inter.shaderParam ?? 0) > 0.5;
      const torusHolder = new THREE.Group();
      // Delicate gossamer UV/sodium-band plasma torus (translucent mist, never opaque spaghetti!)
      const torusGeo = new THREE.TorusGeometry(1.0, 0.042, 18, 96);
      const torusMat = createPlasmaTorusMaterial(
        isCryo ? '#bae6fd' : '#fef08a',
        isCryo ? '#6366f1' : '#a855f7',
        isCryo ? 0.14 : 0.19,
        false
      );
      const torusMesh = new THREE.Mesh(torusGeo, torusMat);
      torusMesh.rotation.x = Math.PI * 0.5;
      torusMesh.renderOrder = 11;
      torusHolder.add(torusMesh);

      // True dipole magnetic Birkeland / Alfvén current filaments arching smoothly from moon -> host giant's polar auroral ovals!
      // Control points in normalized (0, y/rHost, z/dist): starts at moon (0,0,0), curves along dipole L-shell to host pole (0, ±0.92, -0.97)
      const fluxNGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, 0.95, -0.22),
          new THREE.Vector3(0, 1.32, -0.62),
          new THREE.Vector3(0, 0.94, -0.96)
        ],
        u => 0.0055 + 0.0055 * Math.sin(u * Math.PI),
        32,
        10
      );
      const fluxSGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0, -0.95, -0.22),
          new THREE.Vector3(0, -1.32, -0.62),
          new THREE.Vector3(0, -0.94, -0.96)
        ],
        u => 0.0055 + 0.0055 * Math.sin(u * Math.PI),
        32,
        10
      );
      const fluxMat = createWispyPlasmaStreamMaterial(
        isCryo ? '#bae6fd' : '#e0f2fe',
        isCryo ? '#38bdf8' : '#a855f7',
        1.25,
        0.26,
        2.8
      );
      const fluxNMesh = new THREE.Mesh(fluxNGeo, fluxMat);
      const fluxSMesh = new THREE.Mesh(fluxSGeo, fluxMat);
      fluxNMesh.renderOrder = 12;
      fluxSMesh.renderOrder = 12;

      group.add(torusHolder, fluxNMesh, fluxSMesh);
      disposables.push(torusGeo, torusMat, fluxNGeo, fluxSGeo, fluxMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          torusHolder.visible = false;
          fluxNMesh.visible = false;
          fluxSMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rHost = Math.max(0.08, getRad(inter.primaryId));

        torusHolder.visible = true;
        fluxNMesh.visible = true;
        fluxSMesh.visible = true;
        torusMat.uniforms.uTime.value = t;
        fluxMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(axis, planeUp, tangent, basisMat);
        torusHolder.position.copy(pPos);
        torusHolder.quaternion.setFromRotationMatrix(basisMat);
        torusHolder.scale.set(dist, Math.min(rHost * 0.72, dist * 0.14), dist);

        // Flux tubes bridge from moon (0,0,0) along -axis back to host giant's north/south auroral ovals (y = ±0.94 * rHost)
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        fluxNMesh.position.copy(sPos);
        fluxNMesh.quaternion.setFromRotationMatrix(basisMat);
        fluxNMesh.scale.set(dist, rHost, dist);

        fluxSMesh.position.copy(sPos);
        fluxSMesh.quaternion.setFromRotationMatrix(basisMat);
        fluxSMesh.scale.set(dist, rHost, dist);
      });
    }

    // -----------------------------------------------------------------------
    // #11 BE-STAR 3D VOLUMETRIC DECRETION DISK / HERBIG Ae/Be FLARED PROTO-DISK
    // -----------------------------------------------------------------------
    if (inter.kind === 'be_decretion_disk') {
      const isProto = (inter.shaderParam ?? 0) > 0.5;
      const diskHolder = new THREE.Group();
      const diskGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.56, 48, 1, false);
      const diskMat = createDecretionDiskMaterial(isProto);
      const diskMesh = new THREE.Mesh(diskGeo, diskMat);
      diskMesh.renderOrder = 14;
      diskHolder.add(diskMesh);
      disposables.push(diskGeo, diskMat);

      let jetMat: THREE.ShaderMaterial | null = null;
      if (isProto) {
        const jGeo = buildParabolicTwinJetGeometry(2.6, 24, 16);
        const jMat = createSynchrotronJetMaterial();
        jetMat = jMat;
        const jetMesh = new THREE.Mesh(jGeo, jMat);
        jetMesh.renderOrder = 12;
        diskHolder.add(jetMesh);
        disposables.push(jGeo, jMat);
      }

      group.add(diskHolder);
      const rawTiltDeg = inter.primaryBody.axialTilt ?? 18;
      const tiltRad = ((Math.abs(rawTiltDeg) < 10 ? 18 : rawTiltDeg) * Math.PI) / 180;
      const tiltQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltRad, 0, tiltRad * 0.45));
      const invTiltQuat = tiltQuat.clone().invert();
      const camLocalDec = new THREE.Vector3();

      updaters.push((t, camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          diskHolder.visible = false;
          return;
        }
        const rStar = Math.max(0.08, getRad(inter.primaryId));
        diskHolder.visible = true;
        diskMat.uniforms.uTime.value = t;
        if (jetMat) jetMat.uniforms.uTime.value = t;

        const diskR = rStar * (isProto ? 6.8 : 4.8);
        diskHolder.position.copy(pPos);
        diskHolder.quaternion.copy(tiltQuat);
        diskHolder.scale.set(diskR, diskR, diskR);

        // Pass exact camera position in normalized local disk space for 3D hydrostatic ray-marching!
        camLocalDec.subVectors(camPos, pPos).applyQuaternion(invTiltQuat).divideScalar(Math.max(1e-4, diskR));
        diskMat.uniforms.uCamLocalPos.value.copy(camLocalDec);
        diskMat.uniforms.uOccRadius.value = Math.max(0.10, Math.min(0.24, rStar / Math.max(1e-4, diskR)));
        const isInsideDec =
          camLocalDec.x * camLocalDec.x + camLocalDec.z * camLocalDec.z < 1.04 &&
          Math.abs(camLocalDec.y) < 0.30;
        const desiredSideDec = isInsideDec ? THREE.BackSide : THREE.FrontSide;
        if (diskMat.side !== desiredSideDec) diskMat.side = desiredSideDec;
      });
    }

    // -----------------------------------------------------------------------
    // #12 EXTREME-ECCENTRICITY PERIASTRON TIDAL HEARTBEAT & FLARE HALO
    // -----------------------------------------------------------------------
    if (inter.kind === 'periastron_heartbeat') {
      const pulseGeo = new THREE.SphereGeometry(1, 28, 24);
      const hbTempK = inter.secondaryBody.surfaceTemperature ?? 5000;
      const hbIsStar = inter.secondaryBody.category === 'Star';
      const hbBaseCol = hbIsStar ? getStarColor(inter.secondaryBody.subType) : '#fb7185';
      const hbHighlightCol = hbIsStar
        ? hbTempK >= 7500
          ? '#bae6fd'
          : hbTempK < 2400
            ? '#f0abfc'
            : '#fde68a'
        : '#fda4af';
      const pulseMat = createPulsingCoronaShellMaterial(hbBaseCol, hbHighlightCol);
      const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
      pulseMesh.renderOrder = 12;
      group.add(pulseMesh);
      disposables.push(pulseGeo, pulseMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          pulseMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rBody = Math.max(0.04, getRad(inter.secondaryId));

        pulseMesh.visible = true;
        pulseMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        // Quadrupole f-mode tidal heartbeat oscillation (pulsing rhythmically along the star-body tidal axis!)
        const beat = 1.0 + 0.14 * Math.pow(0.5 + 0.5 * Math.sin(t * 3.8), 3.0);
        pulseMesh.position.copy(sPos);
        pulseMesh.quaternion.setFromRotationMatrix(basisMat);
        pulseMesh.scale.set(rBody * 1.12, rBody * 1.12, rBody * (1.28 * beat));
      });
    }

    // -----------------------------------------------------------------------
    // #13 MAGNETAR TWISTED ULTRA-HIGH-B MAGNETOSPHERE (B > 10^14 G)
    // -----------------------------------------------------------------------
    if (inter.kind === 'magnetar_field') {
      const magInt = inter.intensity ?? 0.78;
      const magHolder = new THREE.Group();
      const loopsGeo = buildTwistedMagnetarLoopsGeometry(8, 56);
      const loopsMat = createMagnetarFluxTubeMaterial(magInt);
      const loopsMesh = new THREE.Mesh(loopsGeo, loopsMat);
      loopsMesh.renderOrder = 13;
      magHolder.add(loopsMesh);

      const flareGeo = new THREE.SphereGeometry(1, 24, 20);
      const flareMat = createPulsingCoronaShellMaterial('#38bdf8', '#f0abfc');
      const flareMesh = new THREE.Mesh(flareGeo, flareMat);
      flareMesh.renderOrder = 12;
      magHolder.add(flareMesh);

      group.add(magHolder);
      disposables.push(loopsGeo, loopsMat, flareGeo, flareMat);

      updaters.push((t, _camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          magHolder.visible = false;
          return;
        }
        const rNs = Math.max(0.06, getRad(inter.primaryId));
        magHolder.visible = true;
        const tempo = 0.85 + magInt * 0.95;
        loopsMat.uniforms.uTime.value = t * tempo;
        flareMat.uniforms.uTime.value = t * (1.0 + magInt * 0.9);

        // Slow magnetar spin wobble + rhythmic magnetic reconnection burst scaled to real B-field strength!
        magHolder.position.copy(pPos);
        magHolder.rotation.set(0.32, t * (0.35 + magInt * 0.42), 0.22);
        const s = Math.max(rNs * 2.4, 2.05 + magInt * 0.55);
        magHolder.scale.set(s, s, s);
        const burst = 0.66 + (0.08 + magInt * 0.11) * Math.sin(t * (2.4 + magInt * 1.6));
        flareMesh.scale.set(burst, burst, burst);
      });
    }

    // -----------------------------------------------------------------------
    // #14 THEORETICAL KERR FRAME-DRAGGING ERGOSPHERE & PENROSE VORTEX
    // -----------------------------------------------------------------------
    if (inter.kind === 'kerr_ergosphere') {
      const kerrSpin = Math.max(0.85, Math.min(0.998, inter.shaderParam ?? 0.94));
      const ergoHolder = new THREE.Group();
      const ergoGeo = new THREE.SphereGeometry(1, 48, 32);
      const ergoMat = createKerrErgosphereMaterial(kerrSpin);
      const ergoMesh = new THREE.Mesh(ergoGeo, ergoMat);
      ergoMesh.renderOrder = 15;
      ergoHolder.add(ergoMesh);

      group.add(ergoHolder);
      disposables.push(ergoGeo, ergoMat);

      updaters.push((t, _camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          ergoHolder.visible = false;
          return;
        }
        const rBh = Math.max(0.08, getRad(inter.primaryId));
        ergoHolder.visible = true;
        ergoMat.uniforms.uTime.value = t;

        // Oblate ergosphere wraps just outside the visual Schwarzschild horizon (inside ISCO, never clashing with accretion disks!)
        const s = rBh * 1.42;
        ergoHolder.position.copy(pPos);
        ergoHolder.rotation.set(0.18, 0, -0.14);
        ergoHolder.scale.set(s, s, s);
      });
    }

    // -----------------------------------------------------------------------
    // #15 THEORETICAL THORNE-ŻYTKOW OBJECT (TZO) — RED SUPERGIANT + NEUTRON CORE
    // -----------------------------------------------------------------------
    if (inter.kind === 'thorne_zytkow') {
      const envGeo = new THREE.SphereGeometry(1, 36, 28);
      const envMat = createPulsingCoronaShellMaterial('#f43f5e', '#d8b4fe');
      const envMesh = new THREE.Mesh(envGeo, envMat);
      envMesh.renderOrder = 12;

      // Spiraling inspiral wake from neutron star plunging into the supergiant's convective mantle
      const wakeGeo = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.20, 0.04, 0.35),
          new THREE.Vector3(0.32, 0.02, 0.72),
          new THREE.Vector3(0.12, 0, 1.0)
        ],
        u => 0.05 + 0.14 * Math.sin(u * Math.PI),
        32,
        14
      );
      const wakeMat = createWispyPlasmaStreamMaterial('#f0abfc', '#fb7185', 1.65, 0.55, 2.0);
      const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
      wakeMesh.renderOrder = 13;

      group.add(envMesh, wakeMesh);
      disposables.push(envGeo, envMat, wakeGeo, wakeMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          envMesh.visible = false;
          wakeMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rGiant = Math.max(0.12, getRad(inter.primaryId));

        envMesh.visible = true;
        wakeMesh.visible = true;
        envMat.uniforms.uTime.value = t * 1.4;
        wakeMat.uniforms.uTime.value = t * 1.25;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);

        // Supergiant convective shell swells asymmetrically toward the sinking neutron core
        const pulse = 1.0 + 0.06 * Math.sin(t * 2.2);
        envMesh.position.copy(pPos);
        envMesh.quaternion.setFromRotationMatrix(basisMat);
        envMesh.scale.set(rGiant * 1.18 * pulse, rGiant * 1.16 * pulse, rGiant * 1.32 * pulse);

        wakeMesh.position.copy(pPos);
        wakeMesh.quaternion.setFromRotationMatrix(basisMat);
        wakeMesh.scale.set(dist, dist, dist);
      });
    }

    // -----------------------------------------------------------------------
    // #16 WOLF-RAYET / LBV 3D VOLUMETRIC BIPOLAR NEBULA (Eta Carinae / WR 124)
    // -----------------------------------------------------------------------
    if (inter.kind === 'wr_lbv_nebula') {
      const isWr = (inter.shaderParam ?? 0) > 0.5;
      const nebGeo = new THREE.SphereGeometry(1, 36, 28);
      const nebMat = createWrBipolarNebulaMaterial(isWr);
      const nebMesh = new THREE.Mesh(nebGeo, nebMat);
      nebMesh.renderOrder = 14;
      group.add(nebMesh);
      disposables.push(nebGeo, nebMat);

      const tiltQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.32, 0.2, 0.42));
      const invTiltQ = tiltQ.clone().invert();
      const camLoc = new THREE.Vector3();

      updaters.push((t, camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          nebMesh.visible = false;
          return;
        }
        const rStar = Math.max(0.08, getRad(inter.primaryId));
        const nebR = rStar * (isWr ? 9.5 : 7.2);
        nebMesh.visible = true;
        nebMat.uniforms.uTime.value = t;
        nebMesh.position.copy(pPos);
        nebMesh.quaternion.copy(tiltQ);
        nebMesh.scale.set(nebR, nebR, nebR);

        camLoc.subVectors(camPos, pPos).applyQuaternion(invTiltQ).divideScalar(Math.max(1e-4, nebR));
        nebMat.uniforms.uCamLocalPos.value.copy(camLoc);
        nebMat.uniforms.uOccRadius.value = Math.max(0.08, Math.min(0.24, rStar / Math.max(1e-4, nebR)));
        const inside = camLoc.lengthSq() < 1.06;
        const side = inside ? THREE.BackSide : THREE.FrontSide;
        if (nebMat.side !== side) nebMat.side = side;
      });
    }

    // -----------------------------------------------------------------------
    // #17 AGB CARBON STAR / RED SUPERGIANT 3D VOLUMETRIC DUST SHELL
    // -----------------------------------------------------------------------
    if (inter.kind === 'agb_dust_shell') {
      const isCarbon = (inter.shaderParam ?? 0) > 0.5;
      const shellGeo = new THREE.SphereGeometry(1, 36, 28);
      const shellMat = createAgbDustShellMaterial(isCarbon);
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      shellMesh.renderOrder = 13;
      group.add(shellMesh);
      disposables.push(shellGeo, shellMat);

      const camLoc = new THREE.Vector3();
      updaters.push((t, camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          shellMesh.visible = false;
          return;
        }
        const rStar = Math.max(0.1, getRad(inter.primaryId));
        const shellR = rStar * (isCarbon ? 6.2 : 4.6);
        shellMesh.visible = true;
        shellMat.uniforms.uTime.value = t;
        shellMesh.position.copy(pPos);
        shellMesh.scale.set(shellR, shellR, shellR);

        camLoc.subVectors(camPos, pPos).divideScalar(Math.max(1e-4, shellR));
        shellMat.uniforms.uCamLocalPos.value.copy(camLoc);
        shellMat.uniforms.uOccRadius.value = Math.max(0.14, Math.min(0.28, rStar / Math.max(1e-4, shellR)));
        const inside = camLoc.lengthSq() < 1.06;
        const side = inside ? THREE.BackSide : THREE.FrontSide;
        if (shellMat.side !== side) shellMat.side = side;
      });
    }

    // -----------------------------------------------------------------------
    // #18 CIRCUMBINARY ("TATOOINE") 3D FLARED DISK + CAVITY ACCRETION STREAMS
    // -----------------------------------------------------------------------
    if (inter.kind === 'circumbinary_disk') {
      const cbHolder = new THREE.Group();
      const cbGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.56, 48, 1, false);
      // Wide central tidally-cleared cavity (innerR = 0.44) outside both binary stars!
      const cbMat = createDecretionDiskMaterial(true, 0.44);
      const cbMesh = new THREE.Mesh(cbGeo, cbMat);
      cbMesh.renderOrder = 13;
      cbHolder.add(cbMesh);

      // Twin inward spiral accretion streamers curving from cavity rim (±Z) straight onto Star A (-Z) & Star B (+Z)!
      const sGeoA = buildVariableStreamGeometry(
        [
          new THREE.Vector3(-0.08, 0, -0.45),
          new THREE.Vector3(-0.14, 0, -0.32),
          new THREE.Vector3(-0.08, 0, -0.20),
          new THREE.Vector3(0.0, 0, -0.14)
        ],
        u => 0.022 * (1 - u * 0.48),
        24,
        10
      );
      const sGeoB = buildVariableStreamGeometry(
        [
          new THREE.Vector3(0.08, 0, 0.45),
          new THREE.Vector3(0.14, 0, 0.32),
          new THREE.Vector3(0.08, 0, 0.20),
          new THREE.Vector3(0.0, 0, 0.14)
        ],
        u => 0.022 * (1 - u * 0.48),
        24,
        10
      );
      const sMat = createWispyPlasmaStreamMaterial('#fef3c7', '#f59e0b', 1.25, 0.42, 2.0);
      const sMeshA = new THREE.Mesh(sGeoA, sMat);
      const sMeshB = new THREE.Mesh(sGeoB, sMat);
      sMeshA.renderOrder = 14;
      sMeshB.renderOrder = 14;
      cbHolder.add(sMeshA, sMeshB);

      group.add(cbHolder);
      disposables.push(cbGeo, cbMat, sGeoA, sGeoB, sMat);

      const midPos = new THREE.Vector3();
      const camLoc = new THREE.Vector3();
      updaters.push((t, camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          cbHolder.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const m1 = Math.max(0.01, inter.primaryBody.mass ?? 1);
        const m2 = Math.max(0.01, inter.secondaryBody.mass ?? 1);
        midPos.copy(pPos).multiplyScalar(m1).addScaledVector(sPos, m2).divideScalar(m1 + m2);

        const rA = Math.max(0.05, getRad(inter.primaryId));
        const rB = Math.max(0.05, getRad(inter.secondaryId));
        const diskR = Math.max(dist * 2.45, (rA + rB) * 5.0);

        cbHolder.visible = true;
        cbMat.uniforms.uTime.value = t;
        sMat.uniforms.uTime.value = t;

        // Right-handed orthonormal basis (tangent=X, planeUp=Y, axis=Z) so streamers lock directly onto Star A & Star B!
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        cbHolder.position.copy(midPos);
        cbHolder.quaternion.setFromRotationMatrix(basisMat);
        cbHolder.scale.set(diskR, diskR, diskR);

        invDiskQuat.copy(cbHolder.quaternion).invert();
        camLoc.subVectors(camPos, midPos).applyQuaternion(invDiskQuat).divideScalar(Math.max(1e-4, diskR));
        cbMat.uniforms.uCamLocalPos.value.copy(camLoc);
        cbMat.uniforms.uOccRadius.value = 0.02;
        const inside = camLoc.x * camLoc.x + camLoc.z * camLoc.z < 1.04 && Math.abs(camLoc.y) < 0.30;
        const side = inside ? THREE.BackSide : THREE.FrontSide;
        if (cbMat.side !== side) cbMat.side = side;
      });
    }

    // -----------------------------------------------------------------------
    // #19 COMMON-ENVELOPE SPIRAL ENGULFMENT (Swollen Giant + Plunging Star)
    // -----------------------------------------------------------------------
    if (inter.kind === 'common_envelope') {
      const spiralGeo = buildPinwheelSpiralGeometry(2.4, 96);
      const spiralMat = createBowShockMaterial(true);
      const spiralMesh = new THREE.Mesh(spiralGeo, spiralMat);
      spiralMesh.renderOrder = 13;

      const envGeo = new THREE.SphereGeometry(1, 32, 24);
      const envMat = createPulsingCoronaShellMaterial('#fb7185', '#fbbf24');
      const envMesh = new THREE.Mesh(envGeo, envMat);
      envMesh.renderOrder = 12;

      group.add(spiralMesh, envMesh);
      disposables.push(spiralGeo, spiralMat, envGeo, envMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          spiralMesh.visible = envMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rG = Math.max(0.12, getRad(inter.primaryId));

        spiralMesh.visible = envMesh.visible = true;
        spiralMat.uniforms.uTime.value = t * 1.4;
        envMat.uniforms.uTime.value = t * 1.3;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(axis, planeUp, tangent, basisMat);
        spiralMesh.position.copy(pPos);
        spiralMesh.quaternion.setFromRotationMatrix(basisMat);
        const span = Math.max(dist * 1.6, rG * 3.2);
        spiralMesh.scale.set(span, span * 0.4, span);

        envMesh.position.copy(pPos);
        envMesh.quaternion.setFromRotationMatrix(basisMat);
        envMesh.scale.set(rG * 1.28, rG * 1.22, rG * 1.38);
      });
    }

    // -----------------------------------------------------------------------
    // #20 PLANETARY MAGNETOSPHERIC BOW SHOCK & MAGNETOTAIL
    // -----------------------------------------------------------------------
    if (inter.kind === 'planetary_bow_shock') {
      const bowInt = inter.intensity ?? 0.72;
      const shockGeo = buildParabolicBowShockGeometry(1.0, 1.35, 32, 18);
      const shockMat = createBowShockMaterial(false, bowInt);
      const shockMesh = new THREE.Mesh(shockGeo, shockMat);
      shockMesh.renderOrder = 13;
      group.add(shockMesh);
      disposables.push(shockGeo, shockMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          shockMesh.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rP = Math.max(0.04, getRad(inter.secondaryId));

        shockMesh.visible = true;
        shockMat.uniforms.uTime.value = t * (0.75 + bowInt * 0.85);

        // Higher stellar ram pressure compresses the magnetospheric standoff tighter toward the dayside limb!
        computeOrbitalBasis(inter.secondaryId, inter.primaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        const standoffMult = 1.92 - bowInt * 0.42; // 1.92 R_p calm -> 1.50 R_p compressed storm!
        shockMesh.position.copy(sPos).addScaledVector(axis, rP * standoffMult);
        shockMesh.quaternion.setFromRotationMatrix(basisMat);
        const sScale = rP * (2.15 - bowInt * 0.30);
        shockMesh.scale.set(sScale, sScale, sScale);
      });
    }

    // -----------------------------------------------------------------------
    // #21 EASTWARD-SHIFTED HOT-JUPITER THERMAL HOTSPOT (JWST WASP-43b)
    // -----------------------------------------------------------------------
    if (inter.kind === 'hot_jupiter_shift') {
      const shiftRad = ((inter.shaderParam ?? 32) * Math.PI) / 180;
      const jetGeo = new THREE.SphereGeometry(1, 36, 28);
      const jetMat = createHotJupiterShiftMaterial();
      const jetMesh = new THREE.Mesh(jetGeo, jetMat);
      jetMesh.renderOrder = 13;
      group.add(jetMesh);
      disposables.push(jetGeo, jetMat);

      const shiftedAxis = new THREE.Vector3();
      const shiftedTan = new THREE.Vector3();
      const rotQ = new THREE.Quaternion();

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          jetMesh.visible = false;
          return;
        }
        const rP = Math.max(0.04, getRad(inter.secondaryId));
        jetMesh.visible = true;
        jetMat.uniforms.uTime.value = t;

        // +Z points toward host star, rotated eastward (+shiftRad around planeUp!) to simulate super-rotating jet lag
        computeOrbitalBasis(inter.secondaryId, inter.primaryId, sPos, pPos, getOrbFrame);
        rotQ.setFromAxisAngle(planeUp, shiftRad);
        shiftedAxis.copy(axis).applyQuaternion(rotQ).normalize();
        shiftedTan.crossVectors(planeUp, shiftedAxis).normalize();
        buildBasisMatrix(shiftedTan, planeUp, shiftedAxis, basisMat);

        jetMesh.position.copy(sPos);
        jetMesh.quaternion.setFromRotationMatrix(basisMat);
        jetMesh.scale.setScalar(rP * 1.022);
      });
    }

    // -----------------------------------------------------------------------
    // #22 TIDALLY LOCKED "EYEBALL" OCEAN WORLD (Sub-Stellar Pupil + Ice Shell)
    // -----------------------------------------------------------------------
    if (inter.kind === 'eyeball_world') {
      const eyeGeo = new THREE.SphereGeometry(1, 40, 32);
      const eyeMat = createEyeballWorldMaterial();
      const eyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
      eyeMesh.renderOrder = 12;
      group.add(eyeMesh);
      disposables.push(eyeGeo, eyeMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          eyeMesh.visible = false;
          return;
        }
        const rP = Math.max(0.04, getRad(inter.secondaryId));
        eyeMesh.visible = true;
        eyeMat.uniforms.uTime.value = t;

        // +Z locked permanently toward host star so open ocean pupil always faces noon!
        computeOrbitalBasis(inter.secondaryId, inter.primaryId, sPos, pPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        eyeMesh.position.copy(sPos);
        eyeMesh.quaternion.setFromRotationMatrix(basisMat);
        eyeMesh.scale.setScalar(rP * 1.018);
      });
    }

    // -----------------------------------------------------------------------
    // #23 CRYOVOLCANIC MOON GEYSER PLUMES (Enceladus South-Polar Ice Jets)
    // -----------------------------------------------------------------------
    if (inter.kind === 'cryo_plume') {
      const plumeHolder = new THREE.Group();
      const jetMat = createWispyPlasmaStreamMaterial('#f0f9ff', '#38bdf8', 1.65, 0.42, 2.3);
      const jetAngles: [number, number][] = [
        [0, 0],
        [0.24, 0.14],
        [-0.22, -0.16]
      ];
      for (const [ax, az] of jetAngles) {
        const jGeo = buildVariableStreamGeometry(
          [
            new THREE.Vector3(ax * 0.25, -1.0, az * 0.25),
            new THREE.Vector3(ax * 0.65, -1.75, az * 0.65),
            new THREE.Vector3(ax * 1.15, -2.7, az * 1.15)
          ],
          u => 0.06 + u * 0.34,
          18,
          10
        );
        const jMesh = new THREE.Mesh(jGeo, jetMat);
        jMesh.renderOrder = 13;
        plumeHolder.add(jMesh);
        disposables.push(jGeo);
      }
      disposables.push(jetMat);
      group.add(plumeHolder);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          plumeHolder.visible = false;
          return;
        }
        const rM = Math.max(0.02, getRad(inter.secondaryId));
        plumeHolder.visible = true;
        jetMat.uniforms.uTime.value = t;

        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        plumeHolder.position.copy(sPos);
        plumeHolder.quaternion.setFromRotationMatrix(basisMat);
        plumeHolder.scale.setScalar(rM);
      });
    }

    // -----------------------------------------------------------------------
    // #24 TROJAN L4 / L5 LAGRANGE POINT ASTEROID & DUST SWARMS (±60° ORBITAL)
    // -----------------------------------------------------------------------
    if (inter.kind === 'trojan_clouds') {
      const trojanHolder = new THREE.Group();
      const count = 180;
      const ptPos = new Float32Array(count * 3);
      const ptPhase = new Float32Array(count);
      const ptSize = new Float32Array(count);
      const half = count / 2;
      for (let i = 0; i < count; i++) {
        const isL4 = i < half;
        const baseAng = isL4 ? Math.PI / 3 : -Math.PI / 3; // exact ±60° Lagrange points!
        // Deterministic pseudo-random tadpole-orbit scatter around L4/L5
        const h1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
        const h2 = Math.sin((i + 1) * 78.233) * 24634.6345;
        const h3 = Math.sin((i + 1) * 39.425) * 19532.1234;
        const u1 = h1 - Math.floor(h1);
        const u2 = h2 - Math.floor(h2);
        const u3 = h3 - Math.floor(h3);
        const dAng = (u1 - 0.5) * 0.42; // elongated kidney-bean tadpole arc along orbit
        const rad = 1.0 + (u2 - 0.5) * 0.085;
        const yOff = (u3 - 0.5) * 0.045;
        const ang = baseAng + dAng;
        ptPos[i * 3] = Math.cos(ang) * rad;
        ptPos[i * 3 + 1] = yOff;
        ptPos[i * 3 + 2] = Math.sin(ang) * rad;
        ptPhase[i] = u1;
        ptSize[i] = 1.4 + u2 * 2.2;
      }
      const ptGeo = new THREE.BufferGeometry();
      ptGeo.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
      ptGeo.setAttribute('aPhase', new THREE.BufferAttribute(ptPhase, 1));
      ptGeo.setAttribute('aSize', new THREE.BufferAttribute(ptSize, 1));
      const ptMat = new THREE.PointsMaterial({
        color: '#bef264',
        size: 1.8,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const ptCloud = new THREE.Points(ptGeo, ptMat);
      ptCloud.frustumCulled = false;
      ptCloud.renderOrder = 9;
      trojanHolder.add(ptCloud);
      group.add(trojanHolder);
      disposables.push(ptGeo, ptMat);

      updaters.push((_t, _camPos, getPos, _getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          trojanHolder.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        trojanHolder.visible = true;

        // X axis points from star -> giant planet, so ±60° in XZ places L4 & L5 cleanly along the giant's real orbit!
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(axis, planeUp, tangent, basisMat);
        trojanHolder.position.copy(pPos);
        trojanHolder.quaternion.setFromRotationMatrix(basisMat);
        trojanHolder.scale.set(dist, dist, dist);
      });
    }

    // Note: #25 planetary_aurora is rendered via the unified tilted 3D vertical curtain on `tiltGroup`
    // in SystemOrrery3D.tsx so it always aligns 100% with each world's axial tilt & oblateness (zero double-aurora!).

    // -----------------------------------------------------------------------
    // #26 CHANDRA-CLASS PULSAR WIND NEBULA (Crab/Vela Termination-Shock Torus)
    // -----------------------------------------------------------------------
    if (inter.kind === 'pulsar_wind_nebula') {
      const pwnInt = inter.intensity ?? 0.85;
      const pwnGeo = new THREE.SphereGeometry(1, 32, 24);
      const pwnMat = createPulsarWindNebulaMaterial(pwnInt);
      const pwnMesh = new THREE.Mesh(pwnGeo, pwnMat);
      pwnMesh.renderOrder = 11;
      group.add(pwnMesh);
      disposables.push(pwnGeo, pwnMat);

      const localCam = new THREE.Vector3();
      updaters.push((t, camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          pwnMesh.visible = false;
          return;
        }
        const rNs = Math.max(0.06, getRad(inter.primaryId));
        pwnMesh.visible = true;
        pwnMat.uniforms.uTime.value = t * (0.7 + pwnInt * 1.0);
        pwnMesh.position.copy(pPos);
        pwnMesh.rotation.set(0.28, t * (0.12 + pwnInt * 0.16), -0.18);
        const s = Math.max(rNs * (4.8 + pwnInt * 1.8), 4.4 + pwnInt * 1.6);
        pwnMesh.scale.set(s, s, s);

        invDiskQuat.copy(pwnMesh.quaternion).invert();
        localCam.copy(camPos).sub(pPos).applyQuaternion(invDiskQuat).divideScalar(s);
        pwnMat.uniforms.uLocalCamPos.value.copy(localCam);
        pwnMat.side = localCam.lengthSq() < 1.02 ? THREE.BackSide : THREE.FrontSide;
      });
    }

    // -----------------------------------------------------------------------
    // #27 MAGNETIC STAR-PLANET INTERACTION (Alfvén Flux Bridge + Hotspot)
    // -----------------------------------------------------------------------
    if (inter.kind === 'magnetic_spi') {
      const spiInt = inter.intensity ?? 0.72;
      const spiHolder = new THREE.Group();
      const bridgeGeo = buildAlfvenFluxBridgeGeometry(44);
      const bridgeMat = createMagnetarFluxTubeMaterial(spiInt);
      bridgeMat.uniforms.uCoreColor.value.set('#e0f2fe');
      bridgeMat.uniforms.uSheathColor.value.set('#38bdf8');
      const bridgeMesh = new THREE.Mesh(bridgeGeo, bridgeMat);
      bridgeMesh.renderOrder = 13;
      spiHolder.add(bridgeMesh);

      const spiHostTempK = inter.primaryBody.surfaceTemperature ?? 4500;
      const spiHotCore =
        spiHostTempK < 2400 ? '#f0abfc' : spiHostTempK < 3400 ? '#fda4af' : '#fef08a';
      const spotGeo = new THREE.SphereGeometry(1, 20, 16);
      const spotMat = createPulsingCoronaShellMaterial(spiHotCore, '#38bdf8');
      const spotMesh = new THREE.Mesh(spotGeo, spotMat);
      spotMesh.renderOrder = 14;
      spiHolder.add(spotMesh);

      group.add(spiHolder);
      disposables.push(bridgeGeo, bridgeMat, spotGeo, spotMat);

      updaters.push((t, _camPos, getPos, getRad, getOrbFrame) => {
        if (!getPos(inter.primaryId, pPos) || !getPos(inter.secondaryId, sPos)) {
          spiHolder.visible = false;
          return;
        }
        const dist = pPos.distanceTo(sPos);
        if (dist < 1e-4) return;
        const rStar = Math.max(0.12, getRad(inter.primaryId));
        spiHolder.visible = true;
        bridgeMat.uniforms.uTime.value = t * (0.8 + spiInt * 1.3);
        spotMat.uniforms.uTime.value = t * (1.2 + spiInt * 1.8);

        // Right-handed basis: +Z points along star -> planet so z in [0..1] bridges star limb to planet!
        computeOrbitalBasis(inter.primaryId, inter.secondaryId, pPos, sPos, getOrbFrame);
        buildBasisMatrix(tangent, planeUp, axis, basisMat);
        spiHolder.position.copy(pPos);
        spiHolder.quaternion.setFromRotationMatrix(basisMat);

        const startZ = Math.min(dist * 0.65, rStar * 0.92);
        const spanZ = Math.max(0.05, dist - startZ);
        const crossScale = spanZ * (0.68 + spiInt * 0.62);
        bridgeMesh.position.set(0, 0, startZ);
        bridgeMesh.scale.set(crossScale, crossScale, spanZ);

        // Glowing chromospheric flare footpoint right on the host star's sub-planetary limb!
        const pulse = (0.14 + spiInt * 0.16) + (0.04 + spiInt * 0.05) * Math.sin(t * (2.6 + spiInt * 2.8));
        spotMesh.position.set(0, 0, startZ);
        spotMesh.scale.set(rStar * pulse, rStar * pulse, rStar * pulse * 0.65);
      });
    }

    // -----------------------------------------------------------------------
    // #28 STELLAR SUPERFLARE & CORONAL MASS EJECTION (CME) MAGNETIC ARCHES
    // -----------------------------------------------------------------------
    if (inter.kind === 'stellar_superflare') {
      const flareInt = inter.intensity ?? 0.78;
      const starTempK = inter.primaryBody.surfaceTemperature ?? 3800;
      const flareHolder = new THREE.Group();
      const archesGeo = buildSuperflareArchesGeometry(5, 36);
      const archesMat = createSuperflareMaterial(flareInt, starTempK);
      const archesMesh = new THREE.Mesh(archesGeo, archesMat);
      archesMesh.renderOrder = 13;
      flareHolder.add(archesMesh);
      group.add(flareHolder);
      disposables.push(archesGeo, archesMat);

      updaters.push((t, _camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          flareHolder.visible = false;
          return;
        }
        const rStar = Math.max(0.12, getRad(inter.primaryId));
        flareHolder.visible = true;
        archesMat.uniforms.uTime.value = t * (0.7 + flareInt * 0.95);
        flareHolder.position.copy(pPos);
        flareHolder.rotation.set(0.18, t * (0.16 + flareInt * 0.24), -0.14);
        const reach = rStar * (0.86 + flareInt * 0.30);
        flareHolder.scale.set(reach, reach, reach);
      });
    }

    // -----------------------------------------------------------------------
    // #29 SCHWARZSCHILD / KERR EINSTEIN-RING GRAVITATIONAL LENSING HALO
    // -----------------------------------------------------------------------
    if (inter.kind === 'einstein_lensing') {
      const lensGeo = new THREE.PlaneGeometry(2, 2);
      const lensMat = createEinsteinLensingRingMaterial();
      lensMat.uniforms.uKerrSpin.value = inter.shaderParam ?? 0.7;
      const lensMesh = new THREE.Mesh(lensGeo, lensMat);
      lensMesh.renderOrder = 14;
      group.add(lensMesh);
      disposables.push(lensGeo, lensMat);

      updaters.push((t, camPos, getPos, getRad) => {
        if (!getPos(inter.primaryId, pPos)) {
          lensMesh.visible = false;
          return;
        }
        const rBh = Math.max(0.08, getRad(inter.primaryId));
        lensMesh.visible = true;
        lensMat.uniforms.uTime.value = t;

        // Always face camera cleanly while shifting background Einstein arcs as camera orbits!
        camDir.copy(camPos).sub(pPos).normalize();
        lensMat.uniforms.uViewAngle.value = Math.atan2(camDir.x, camDir.z);
        camUpProj.copy(defaultUp).addScaledVector(camDir, -defaultUp.dot(camDir));
        if (camUpProj.lengthSq() < 1e-4) camUpProj.copy(altUp).addScaledVector(camDir, -altUp.dot(camDir));
        camUpProj.normalize();
        camRight.crossVectors(camUpProj, camDir).normalize();
        buildBasisMatrix(camRight, camUpProj, camDir, basisMat);
        lensMesh.position.copy(pPos);
        lensMesh.quaternion.setFromRotationMatrix(basisMat);
        const s = Math.max(rBh * 4.8, 3.2);
        lensMesh.scale.set(s, s, s);
      });
    }

    // Note: #30 shepherd_resonance is rendered as a true 3D vertical Cassini bending-wave mesh
    // directly inside the ringed planet's tilted `tiltGroup` ring plane in SystemOrrery3D.tsx!
  }

  return {
    group,
    update: (timeSec, cameraPos, getWorldPos, getVisualRadius, getOrbitalFrame) => {
      for (let i = 0; i < updaters.length; i++) {
        updaters[i](timeSec, cameraPos, getWorldPos, getVisualRadius, getOrbitalFrame);
      }
    },
    dispose: () => {
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
    }
  };
}
