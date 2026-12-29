import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { LiveShipStatus } from '../types';
import { loadCustomShipModel } from '../utils/shipModelLoader';

interface ShipShowcase3DProps {
  shipId?: string | null;
  shipName: string;
  shipIdent: string;
  shipLabel: string;
  cmdrName: string;
  liveStatus: LiveShipStatus;
  unladenMass?: number | null;
  theme: 'crimson' | 'amber' | 'cyan';
}

type CameraPreset = 'chase' | 'bow' | 'stern';

const CAMERA_PRESETS: Record<
  CameraPreset,
  { yaw: number; pitch: number; dist: number; roll: number; targetZ: number; label: string }
> = {
  chase: { yaw: -2.22, pitch: 0.34, dist: 3.85, roll: -0.15, targetZ: -0.22, label: 'CHASE FLYBY' },
  bow: { yaw: -0.82, pitch: 0.28, dist: 3.65, roll: 0.10, targetZ: 0.05, label: 'BOW HERO' },
  stern: { yaw: -2.82, pitch: 0.21, dist: 3.55, roll: -0.07, targetZ: -0.25, label: '8× THRUSTERS' }
};

const DEFAULT_T10_THRUSTERS: [number, number, number][] = [
  [-0.43, 0.02, -0.72],
  [-0.28, 0.02, -0.72],
  [0.28, 0.02, -0.72],
  [0.43, 0.02, -0.72],
  [-0.72, 0.02, -0.47],
  [-0.58, 0.02, -0.47],
  [0.58, 0.02, -0.47],
  [0.72, 0.02, -0.47]
];

function buildFallbackLitType10(accentHex: number): { group: THREE.Group; plumes: THREE.Mesh[] } {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.42, metalness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.55, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.35, metalness: 0.45 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.5,
    roughness: 0.15,
    metalness: 0.85
  });

  const core = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.30, 1.38), hullMat);
  g.add(core);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.46), hullMat);
  nose.position.set(0, -0.02, 0.78);
  g.add(nose);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.30), canopyMat);
  canopy.position.set(0, 0.04, 0.94);
  g.add(canopy);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.04, 1.12), trimMat);
  stripe.position.set(0, 0.165, 0.04);
  g.add(stripe);

  for (const side of [-1, 1]) {
    const sponson = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.22, 1.04), hullMat);
    sponson.position.set(side * 0.72, -0.02, -0.08);
    g.add(sponson);
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.22), darkMat);
    strut.position.set(side * 0.68, 0.28, -0.56);
    g.add(strut);
  }

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.055, 0.30), hullMat);
  spoiler.position.set(0, 0.49, -0.60);
  g.add(spoiler);
  const spoilerTrim = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.03, 0.08), trimMat);
  spoilerTrim.position.set(0, 0.51, -0.74);
  g.add(spoilerTrim);

  const plumeMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const plumes: THREE.Mesh[] = [];
  for (const [tx, ty, tz] of DEFAULT_T10_THRUSTERS) {
    const pGeo = new THREE.ConeGeometry(0.052, 0.38, 10, 1, true);
    pGeo.rotateX(-Math.PI / 2);
    pGeo.translate(0, 0, -0.19);
    const pl = new THREE.Mesh(pGeo, plumeMat);
    pl.position.set(tx, ty, tz);
    g.add(pl);
    plumes.push(pl);
  }
  return { group: g, plumes };
}

/**
 * Builds crossed volumetric smoky ion exhaust ribbons trailing straight aft (-Z)
 * from every thruster nozzle so contrails stay lush and full from every orbit angle.
 */
function buildStraightContrails(
  thrusterCoords: [number, number, number][]
): {
  group: THREE.Group;
  materials: THREE.ShaderMaterial[];
  dispose: () => void;
} {
  const group = new THREE.Group();
  const materials: THREE.ShaderMaterial[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const TRAIL_LEN = 6.4;
  const TRAIL_SEGS = 22;
  const baseHalfW = thrusterCoords.length >= 6 ? 0.044 : 0.064;
  const spreadHalfW = thrusterCoords.length >= 6 ? 0.145 : 0.21;

  for (let idx = 0; idx < thrusterCoords.length; idx++) {
    const [tx, ty, tz] = thrusterCoords[idx];
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: idx * 1.73 + 0.41 },
        uSpeed: { value: 1.0 },
        uCoreColor: { value: new THREE.Color(0xe0f2fe) },
        uSmokeColor: { value: new THREE.Color(0x22d3ee) },
        uOpacity: { value: 0.56 }
      },
      vertexShader: `
        uniform float uTime;
        uniform float uSeed;
        uniform float uSpeed;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          // Subtle exhaust plume flutter increasing with distance behind the nozzle
          float flutter = uv.y * uv.y * 0.055;
          p.x += sin(uv.y * 9.0 - uTime * (4.2 * uSpeed) + uSeed) * flutter;
          p.y += cos(uv.y * 7.5 - uTime * (3.6 * uSpeed) + uSeed * 1.7) * flutter;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uSeed;
        uniform float uSpeed;
        uniform vec3 uCoreColor;
        uniform vec3 uSmokeColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float crossDist = abs(vUv.x - 0.5) * 2.0;
          float across = pow(max(0.0, 1.0 - crossDist), 1.65);
          // Smooth entry at thruster tip and long atmospheric-smoke dissipation aft
          float headIn = smoothstep(0.0, 0.045, vUv.y);
          float along = pow(max(0.0, 1.0 - vUv.y), 1.75) * headIn;
          float puff = 0.72
            + 0.18 * sin(vUv.y * 18.0 - uTime * (6.2 * uSpeed) + uSeed)
            + 0.14 * sin(vUv.y * 31.0 - uTime * (9.5 * uSpeed) + vUv.x * 5.0 + uSeed * 2.1);
          vec3 col = mix(uCoreColor, uSmokeColor, smoothstep(0.04, 0.46, vUv.y));
          float alpha = across * along * clamp(puff, 0.45, 1.15) * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    materials.push(mat);

    // Crossed horizontal + vertical ribbon pair per nozzle for 360° volumetric thickness
    for (const orientation of [0, 1]) {
      const vertCount = (TRAIL_SEGS + 1) * 2;
      const posArr = new Float32Array(vertCount * 3);
      const uvArr = new Float32Array(vertCount * 2);
      const indices: number[] = [];

      for (let i = 0; i <= TRAIL_SEGS; i++) {
        const v = i / TRAIL_SEGS;
        const z = tz - 0.03 - v * TRAIL_LEN;
        const hw = baseHalfW + Math.pow(v, 0.85) * spreadHalfW;
        const b = i * 6;
        if (orientation === 0) {
          posArr[b + 0] = tx - hw;
          posArr[b + 1] = ty;
          posArr[b + 2] = z;
          posArr[b + 3] = tx + hw;
          posArr[b + 4] = ty;
          posArr[b + 5] = z;
        } else {
          posArr[b + 0] = tx;
          posArr[b + 1] = ty - hw;
          posArr[b + 2] = z;
          posArr[b + 3] = tx;
          posArr[b + 4] = ty + hw;
          posArr[b + 5] = z;
        }
        uvArr[i * 4 + 0] = 0;
        uvArr[i * 4 + 1] = v;
        uvArr[i * 4 + 2] = 1;
        uvArr[i * 4 + 3] = v;

        if (i < TRAIL_SEGS) {
          const a = i * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      geo.setIndex(indices);
      geometries.push(geo);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 8;
      group.add(mesh);
    }
  }

  return {
    group,
    materials,
    dispose: () => {
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
    }
  };
}

export const ShipShowcase3D: React.FC<ShipShowcase3DProps> = ({
  shipId,
  shipName,
  shipIdent,
  shipLabel,
  cmdrName,
  liveStatus,
  unladenMass,
  theme
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPreset>('chase');
  const [userOrbited, setUserOrbited] = useState(false);
  const [thrusterCount, setThrusterCount] = useState(8);
  const [modelLoaded, setModelLoaded] = useState(false);

  const liveStatusRef = useRef(liveStatus);
  liveStatusRef.current = liveStatus;

  const camRef = useRef({
    yaw: CAMERA_PRESETS.chase.yaw,
    pitch: CAMERA_PRESETS.chase.pitch,
    dist: CAMERA_PRESETS.chase.dist,
    roll: CAMERA_PRESETS.chase.roll,
    targetZ: CAMERA_PRESETS.chase.targetZ,
    desiredYaw: CAMERA_PRESETS.chase.yaw,
    desiredPitch: CAMERA_PRESETS.chase.pitch,
    desiredDist: CAMERA_PRESETS.chase.dist,
    desiredRoll: CAMERA_PRESETS.chase.roll,
    desiredTargetZ: CAMERA_PRESETS.chase.targetZ
  });

  const applyPreset = (p: CameraPreset) => {
    setPreset(p);
    setUserOrbited(false);
    const cfg = CAMERA_PRESETS[p];
    camRef.current.desiredYaw = cfg.yaw;
    camRef.current.desiredPitch = cfg.pitch;
    camRef.current.desiredDist = cfg.dist;
    camRef.current.desiredRoll = cfg.roll;
    camRef.current.desiredTargetZ = cfg.targetZ;
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const accentHex = theme === 'amber' ? 0xff8c24 : theme === 'cyan' ? 0x22d3ee : 0xff2e4c;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x03050b, 0.032);

    const width = Math.max(200, container.clientWidth);
    const height = Math.max(200, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 120);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    container.appendChild(renderer.domElement);

    // Three-point aerospace studio lighting + stern engine bounce light
    const ambient = new THREE.AmbientLight(0xbcd0f0, 0.85);
    scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x161d2b, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e6, 2.35);
    keyLight.position.set(4.5, 5.8, 5.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.55);
    rimLight.position.set(-5.2, 2.2, -4.5);
    scene.add(rimLight);

    const engineBounceLight = new THREE.PointLight(0x22d3ee, 2.6, 5.8, 1.4);
    engineBounceLight.position.set(0, 0.14, -1.25);
    scene.add(engineBounceLight);

    // Distant deep-space starfield backdrop
    const BG_STARS = 420;
    const bgPos = new Float32Array(BG_STARS * 3);
    const bgCol = new Float32Array(BG_STARS * 3);
    const starPalette = [0xffffff, 0xc7e0ff, 0xffe9cc, 0x93c5fd, 0xfef3c7];
    const tmpCol = new THREE.Color();
    for (let i = 0; i < BG_STARS; i++) {
      const th = (i * 2.399963) % (Math.PI * 2);
      const u = ((i * 0.6180339) % 1) * 2 - 1;
      const r = 34 + ((i * 0.317) % 1) * 26;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      bgPos[i * 3 + 0] = Math.cos(th) * s * r;
      bgPos[i * 3 + 1] = u * r;
      bgPos[i * 3 + 2] = Math.sin(th) * s * r;
      tmpCol.setHex(starPalette[i % starPalette.length]);
      const dim = 0.45 + ((i * 0.43) % 1) * 0.55;
      bgCol[i * 3 + 0] = tmpCol.r * dim;
      bgCol[i * 3 + 1] = tmpCol.g * dim;
      bgCol[i * 3 + 2] = tmpCol.b * dim;
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    bgGeo.setAttribute('color', new THREE.BufferAttribute(bgCol, 3));
    const bgMat = new THREE.PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    });
    const bgPoints = new THREE.Points(bgGeo, bgMat);
    scene.add(bgPoints);

    // 140 Rushing Supercruise Star-Streaks flying straight bow (+Z) -> stern (-Z) around the vessel!
    const STREAK_COUNT = 140;
    const streakSeeds: { x: number; y: number; speed: number; baseLen: number; phase: number }[] = [];
    const streakPos = new Float32Array(STREAK_COUNT * 2 * 3);
    const streakCol = new Float32Array(STREAK_COUNT * 2 * 3);
    const streakPalette = [0xffffff, 0xbae6fd, 0x7dd3fc, 0xe0f2fe, 0xfde68a];
    for (let i = 0; i < STREAK_COUNT; i++) {
      const ang = (i * 2.399963) % (Math.PI * 2);
      const rad = 1.55 + Math.pow((i * 0.713) % 1, 0.75) * 9.5;
      const x = Math.cos(ang) * rad;
      const y = Math.sin(ang) * rad * 0.75;
      const speed = 0.55 + ((i * 0.381) % 1) * 0.95;
      const baseLen = 0.55 + ((i * 0.527) % 1) * 1.45;
      const phase = (i * 0.6180339) % 1;
      streakSeeds.push({ x, y, speed, baseLen, phase });

      tmpCol.setHex(streakPalette[i % streakPalette.length]);
      const br = 0.55 + ((i * 0.29) % 1) * 0.45;
      // Head (bright), Tail (faded)
      streakCol[i * 6 + 0] = tmpCol.r * br;
      streakCol[i * 6 + 1] = tmpCol.g * br;
      streakCol[i * 6 + 2] = tmpCol.b * br;
      streakCol[i * 6 + 3] = tmpCol.r * 0.08;
      streakCol[i * 6 + 4] = tmpCol.g * 0.1;
      streakCol[i * 6 + 5] = tmpCol.b * 0.14;
    }
    const streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
    streakGeo.setAttribute('color', new THREE.BufferAttribute(streakCol, 3));
    const streakMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const streakLines = new THREE.LineSegments(streakGeo, streakMat);
    scene.add(streakLines);

    // Ship flight rig (micro-bank / heave stabilization container)
    const shipRig = new THREE.Group();
    scene.add(shipRig);

    const hullSlot = new THREE.Group();
    shipRig.add(hullSlot);

    const fallback = buildFallbackLitType10(accentHex);
    hullSlot.add(fallback.group);
    let activePlumes: THREE.Mesh[] = fallback.plumes;

    let contrailRig = buildStraightContrails(DEFAULT_T10_THRUSTERS);
    shipRig.add(contrailRig.group);

    let disposed = false;
    setModelLoaded(false);
    void loadCustomShipModel(shipId, accentHex).then(custom => {
      if (disposed || !custom) return;
      while (hullSlot.children.length > 0) hullSlot.remove(hullSlot.children[0]);
      hullSlot.add(custom.group);
      activePlumes = custom.plumes;
      setModelLoaded(true);

      if (custom.thrusterCoords.length > 0) {
        shipRig.remove(contrailRig.group);
        contrailRig.dispose();
        contrailRig = buildStraightContrails(custom.thrusterCoords);
        shipRig.add(contrailRig.group);
        setThrusterCount(custom.thrusterCoords.length);
      }
    });

    // Pointer drag-to-orbit & scroll-zoom interaction
    let isDragging = false;
    let prevX = 0;
    let prevY = 0;
    const dom = renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      camRef.current.desiredYaw -= dx * 0.008;
      camRef.current.desiredPitch = Math.max(-1.1, Math.min(1.25, camRef.current.desiredPitch + dy * 0.007));
      camRef.current.desiredRoll = 0;
      setUserOrbited(true);
    };
    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camRef.current.desiredDist = Math.max(2.15, Math.min(6.8, camRef.current.desiredDist * (1 + e.deltaY * 0.001)));
      setUserOrbited(true);
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(200, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    const lookTarget = new THREE.Vector3();
    const viewForward = new THREE.Vector3();
    const baseUp = new THREE.Vector3(0, 1, 0);
    const rolledUp = new THREE.Vector3();

    let animId = 0;
    let lastTs = performance.now();
    let clockT = 0;
    let speedFactor = 1.0;

    const tick = (now: number) => {
      animId = requestAnimationFrame(tick);
      if (document.hidden) {
        lastTs = now;
        return;
      }
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      clockT += dt;

      const st = liveStatusRef.current;
      const targetSpeed = st.fsdCharging ? 2.65 : st.supercruise ? 1.45 : st.scoopingFuel ? 1.3 : 1.0;
      speedFactor += (targetSpeed - speedFactor) * Math.min(1, dt * 3.5);

      // Subtle warm starlight tint when fuel scooping!
      if (st.scoopingFuel) {
        keyLight.color.setHex(0xffb454);
        keyLight.intensity = 2.85;
      } else {
        keyLight.color.setHex(0xfff5e6);
        keyLight.intensity = 2.35;
      }

      // Live space-frame cruise micro-motion (gentle straight-line flight feel!)
      shipRig.position.y = Math.sin(clockT * 1.15) * 0.045;
      shipRig.position.x = Math.cos(clockT * 0.72) * 0.025;
      shipRig.rotation.z = Math.sin(clockT * 0.88) * 0.042;
      shipRig.rotation.x = Math.sin(clockT * 1.32) * 0.016;

      // Pulse all 8 stern plasma thruster cones + bounce light
      const plumePulse = (0.88 + 0.16 * speedFactor) + Math.sin(clockT * (14 * speedFactor)) * 0.16;
      for (const pl of activePlumes) {
        pl.scale.set(1, 1, plumePulse);
      }
      engineBounceLight.intensity = (2.2 + 0.6 * speedFactor) + Math.sin(clockT * 15) * 0.35;

      // Update smoky straight-line exhaust contrails
      for (const mat of contrailRig.materials) {
        mat.uniforms.uTime.value = clockT;
        mat.uniforms.uSpeed.value = speedFactor;
        mat.uniforms.uOpacity.value = Math.min(0.74, 0.48 + 0.12 * speedFactor);
      }

      // Stream rushing star-streaks straight past bow (+18) -> stern (-18)
      const posAttr = streakGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < STREAK_COUNT; i++) {
        const sd = streakSeeds[i];
        const p = (clockT * sd.speed * 0.48 * speedFactor + sd.phase) % 1;
        const zHead = 18.0 - p * 36.0;
        const len = sd.baseLen * (0.75 + 0.65 * speedFactor);
        posAttr.setXYZ(i * 2, sd.x, sd.y, zHead);
        posAttr.setXYZ(i * 2 + 1, sd.x, sd.y, zHead + len);
      }
      posAttr.needsUpdate = true;

      // Smooth damped camera orbit + subtle Dutch roll tilt for dynamic speed feel!
      const c = camRef.current;
      const damp = Math.min(1, dt * 6.5);
      c.yaw += (c.desiredYaw - c.yaw) * damp;
      c.pitch += (c.desiredPitch - c.pitch) * damp;
      c.dist += (c.desiredDist - c.dist) * damp;
      c.roll += (c.desiredRoll - c.roll) * damp;
      c.targetZ += (c.desiredTargetZ - c.targetZ) * damp;

      lookTarget.set(0, 0.02, c.targetZ);
      const cx = lookTarget.x + c.dist * Math.cos(c.pitch) * Math.sin(c.yaw);
      const cy = lookTarget.y + c.dist * Math.sin(c.pitch);
      const cz = lookTarget.z + c.dist * Math.cos(c.pitch) * Math.cos(c.yaw);
      camera.position.set(cx, cy, cz);

      // Apply camera Dutch roll around the view axis
      viewForward.subVectors(lookTarget, camera.position).normalize();
      rolledUp.copy(baseUp).applyAxisAngle(viewForward, c.roll).normalize();
      camera.up.copy(rolledUp);
      camera.lookAt(lookTarget);

      renderer.render(scene, camera);
    };

    animId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(animId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      contrailRig.dispose();
      bgGeo.dispose();
      bgMat.dispose();
      streakGeo.dispose();
      streakMat.dispose();
      fallback.group.traverse(obj => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          const m = obj.material;
          if (Array.isArray(m)) m.forEach(mat => mat.dispose());
          else m?.dispose();
        }
      });
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, [shipId, theme]);

  const flightPhaseLabel = liveStatus.fsdCharging
    ? 'FSD CHARGING'
    : liveStatus.scoopingFuel
      ? 'FUEL SCOOPING'
      : liveStatus.supercruise
        ? 'SUPERCRUISE'
        : liveStatus.docked
          ? 'DOCKED'
          : liveStatus.landed
            ? 'LANDED'
            : liveStatus.online
              ? 'NORMAL SPACE'
              : 'CRUISE STANDBY';

  const flightPhaseColor = liveStatus.fsdCharging
    ? '#ff2e4c'
    : liveStatus.scoopingFuel
      ? '#f59e0b'
      : liveStatus.supercruise
        ? '#38bdf8'
        : '#34d399';

  return (
    <div className="relative w-full h-[350px] sm:h-[400px] rounded overflow-hidden border border-white/10 bg-[#03050b] select-none">
      {/* Subtle deep-space vignette & optical calibration corners */}
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{
          background:
            'radial-gradient(ellipse at 54% 50%, transparent 45%, rgba(2,4,10,0.72) 100%)'
        }}
      />
      <div className="pointer-events-none absolute top-2.5 left-2.5 w-3 h-3 border-t border-l border-white/25 z-10" />
      <div className="pointer-events-none absolute top-2.5 right-2.5 w-3 h-3 border-t border-r border-white/25 z-10" />
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 w-3 h-3 border-b border-l border-white/25 z-10" />
      <div className="pointer-events-none absolute bottom-2.5 right-2.5 w-3 h-3 border-b border-r border-white/25 z-10" />

      {/* 3D WebGL Canvas Mount */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top-Left Vessel Identity Overlay */}
      <div className="pointer-events-none absolute top-3.5 left-4 z-20 max-w-[68%]">
        <div className="text-[10px] font-bold tracking-[0.22em]" style={{ color: 'var(--t-accent)' }}>
          LIVE FLIGHT DECK // {shipIdent.toUpperCase()}
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-white leading-tight truncate mt-0.5 drop-shadow">
          {shipName}
        </h1>
        <div className="text-[11px] text-zinc-300/90 mt-0.5 truncate">
          {shipLabel} · CMDR {cmdrName}
        </div>
      </div>

      {/* Top-Right Live Flight State Pill */}
      <div className="pointer-events-none absolute top-3.5 right-4 z-20 flex flex-col items-end gap-1">
        <span
          className="px-2 py-0.5 rounded border text-[10px] font-bold tracking-widest backdrop-blur-sm"
          style={{
            borderColor: `${flightPhaseColor}88`,
            background: `${flightPhaseColor}20`,
            color: flightPhaseColor
          }}
        >
          ● {flightPhaseLabel}
        </span>
        {modelLoaded && (
          <span className="text-[9px] text-zinc-400 tracking-wider bg-black/50 px-1.5 py-0.5 rounded border border-white/10">
            {thrusterCount}× THRUSTERS · 3D HULL
          </span>
        )}
      </div>

      {/* Bottom-Left Camera Angle Presets */}
      <div className="absolute bottom-3.5 left-4 z-20 flex flex-wrap items-center gap-1.5">
        {(['chase', 'bow', 'stern'] as CameraPreset[]).map(p => {
          const active = preset === p && !userOrbited;
          return (
            <button
              key={p}
              type="button"
              onClick={() => applyPreset(p)}
              className="px-2 py-1 rounded border text-[10px] font-bold tracking-wider cursor-pointer transition backdrop-blur-sm"
              style={{
                borderColor: active ? 'var(--t-accent)' : 'rgba(255,255,255,0.16)',
                background: active ? 'var(--t-accent-soft)' : 'rgba(5,8,16,0.72)',
                color: active ? '#ffffff' : '#a1a1aa'
              }}
            >
              {CAMERA_PRESETS[p].label}
            </button>
          );
        })}
        {userOrbited && (
          <button
            type="button"
            onClick={() => applyPreset(preset)}
            className="px-2 py-1 rounded border border-sky-400/50 bg-sky-500/15 text-sky-300 text-[10px] font-bold tracking-wider cursor-pointer backdrop-blur-sm"
          >
            RESET TILT
          </button>
        )}
      </div>

      {/* Bottom-Right Subtle Hull Specs & Drag Hint */}
      <div className="pointer-events-none absolute bottom-3.5 right-4 z-20 text-right hidden sm:block">
        <div className="text-[10px] text-zinc-400 tracking-wider">
          {unladenMass ? `${unladenMass.toFixed(1)} t UNLADEN` : 'DEEP-SPACE CHASSIS'}
        </div>
        <div className="text-[9px] text-zinc-500 tracking-widest mt-0.5">
          DRAG TO ORBIT · SCROLL TO ZOOM
        </div>
      </div>
    </div>
  );
};
