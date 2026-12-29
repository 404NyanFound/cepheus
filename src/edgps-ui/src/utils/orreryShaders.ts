import * as THREE from 'three';
import { blackbodyKelvinToRgb } from './astrophysicsPresets';
import { createGalacticNoise3DTexture } from './galacticNoise3D';
import { getStarColor } from '../types';

export function createRelativisticJetMaterial(opts: {
  coreColor: number;
  outerColor: number;
  flowSpeed: number;
  twist: number;
  wobbleAmp: number;
  kinkFreq: number;
  opacity: number;
  polarity: 1 | -1;
  edgeSoftness: number;
  isInnerCore?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(opts.coreColor) },
      uOuterColor: { value: new THREE.Color(opts.outerColor) },
      uFlowSpeed: { value: opts.flowSpeed },
      uTwist: { value: opts.twist },
      uWobbleAmp: { value: opts.wobbleAmp },
      uKinkFreq: { value: opts.kinkFreq },
      uOpacity: { value: opts.opacity },
      uPolarity: { value: opts.polarity },
      uEdgeSoftness: { value: opts.edgeSoftness },
      uIsInnerCore: { value: opts.isInnerCore ? 1.0 : 0.0 }
    },
    vertexShader: `
      uniform float uTime;
      uniform float uFlowSpeed;
      uniform float uWobbleAmp;
      uniform float uKinkFreq;
      uniform float uPolarity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        vUv = uv;
        vec3 pos = position;
        // True 3D Helical Parker-Spiral Corkscrew Bending:
        // Relativistic plasma streams outward while the star rotates underneath, twisting the jet spine
        // into a living corkscrew helix with secondary MHD Alfvén whip harmonics toward the flaring tip!
        float h = clamp(uv.y, 0.0, 1.0);
        float hSafe = max(0.0001, h);
        float helixPhase = h * (uKinkFreq * 1.18) - uTime * (uFlowSpeed * 0.92);
        float corkscrewR = pow(hSafe, 1.62) * (uWobbleAmp * 1.85);
        float secondaryWhip = pow(hSafe, 2.35) * (uWobbleAmp * 0.55);

        // Rotate cross-section progressively with Parker-spiral twist along height
        float twistAng = -pow(hSafe, 1.5) * (uKinkFreq * 0.22) * uPolarity;
        float ct = cos(twistAng);
        float st = sin(twistAng);
        vec2 spun = vec2(pos.x * ct - pos.z * st, pos.x * st + pos.z * ct);
        pos.x = spun.x;
        pos.z = spun.y;

        // Displace cone spine along a true 3D helical corkscrew path
        pos.x += (cos(helixPhase) * corkscrewR + sin(helixPhase * 2.15 + 0.7) * secondaryWhip) * uPolarity;
        pos.z += (sin(helixPhase) * corkscrewR + cos(helixPhase * 1.92 - 0.5) * secondaryWhip);

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uOuterColor;
      uniform float uFlowSpeed;
      uniform float uTwist;
      uniform float uOpacity;
      uniform float uPolarity;
      uniform float uEdgeSoftness;
      uniform float uIsInnerCore;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        float h = clamp(vUv.y, 0.0, 1.0);
        float theta = vUv.x * 6.2831853;

        // Silhouette edge softening: eliminates crisp geometric cone boundaries from all camera angles
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
        float volProfile = pow(clamp(ndv, 0.0, 1.0), uEdgeSoftness);

        // Multi-harmonic helical plasma filaments streaming outward from the magnetic pole
        float flow = uTime * uFlowSpeed;
        float helixA = theta * 2.0 + h * uTwist * uPolarity - flow * 1.35;
        float helixB = theta * 3.0 - h * (uTwist * 0.65) * uPolarity - flow * 1.95;
        float helixC = theta * 5.0 + h * (uTwist * 1.4) * uPolarity - flow * 2.8;

        float ribbon1 = 0.5 + 0.5 * sin(helixA);
        float ribbon2 = 0.5 + 0.5 * sin(helixB + sin(h * 11.0 - flow));
        float ribbon3 = 0.5 + 0.5 * sin(helixC);
        float filaments = pow(ribbon1, 1.8) * 0.55 + pow(ribbon2, 2.2) * 0.35 + pow(ribbon3, 3.0) * 0.25;

        // Outward relativistic plasma pulses / knots
        float pulse = 0.72 + 0.28 * sin(h * 14.0 - flow * 2.4 + ribbon1 * 2.0);

        // Smooth pole root attachment and exponential deep-space tip fadeout
        float rootFade = smoothstep(0.0, 0.075, h);
        float tipFade = exp(-h * (uIsInnerCore > 0.5 ? 2.45 : 1.82)) * (1.0 - smoothstep(0.64, 1.0, h));

        float intensity = rootFade * tipFade * volProfile * (0.38 + filaments * 0.95) * pulse;
        // Preserve rich electric synchrotron color across the cone; reserve white-hot brilliance for the tight axial spine!
        float spineCore = pow(ndv, 3.6) * (1.0 - h * 0.72);
        float coreMix = clamp(spineCore * (uIsInnerCore > 0.5 ? 0.92 : 0.42), 0.0, 0.88);
        vec3 col = mix(uOuterColor, uCoreColor, coreMix);

        // Extra incandescent pole hotspot right where jet erupts from star
        float poleHot = exp(-h * 8.5) * volProfile * 0.55;
        col += mix(uOuterColor, uCoreColor, 0.55) * poleHot;

        float alpha = clamp(intensity * uOpacity, 0.0, 0.94);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * (1.05 + coreMix * 0.35), alpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Signature Elite Dangerous anamorphic horizontal lens flare (wide icy blue-lavender bar for
 * White Dwarfs; tight electric-cyan core glare for Neutron Stars).
 */
export function createAnamorphicFlareMaterial(
  coreHex: number,
  streakHex: number,
  isWhiteDwarf: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(coreHex) },
      uStreakColor: { value: new THREE.Color(streakHex) },
      uTime: { value: 0 },
      uIsWd: { value: isWhiteDwarf ? 1.0 : 0.0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uStreakColor;
      uniform float uTime;
      uniform float uIsWd;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float shimmer = 0.94 + 0.06 * sin(uTime * 5.2 + p.x * 6.0);

        // Horizontal anamorphic optical streak (prominent on White Dwarfs, crisp accent on Neutron Stars)
        float streakY = exp(-abs(p.y) * (uIsWd > 0.5 ? 24.0 : 34.0));
        float streakX = exp(-abs(p.x) * (uIsWd > 0.5 ? 2.4 : 4.2));
        float hStreak = streakY * streakX * (uIsWd > 0.5 ? 0.95 : 0.45);

        // Subtle secondary diagonal cross-glint
        float diagA = exp(-abs(p.y * 0.85 - p.x * 0.25) * 32.0) * exp(-r * 4.5) * (uIsWd > 0.5 ? 0.28 : 0.16);
        float diagB = exp(-abs(p.y * 0.85 + p.x * 0.25) * 32.0) * exp(-r * 4.5) * (uIsWd > 0.5 ? 0.28 : 0.16);

        // Central stellar halo bloom
        float coreHalo = exp(-r * (uIsWd > 0.5 ? 5.2 : 4.6)) * 0.72;
        float edgeMask = smoothstep(1.0, 0.72, r);

        float total = (hStreak + diagA + diagB + coreHalo) * edgeMask * shimmer;
        if (total < 0.004) discard;

        vec3 col = mix(uStreakColor, uCoreColor, clamp(coreHalo * 0.95 + hStreak * 0.28, 0.0, 0.88));
        gl_FragColor = vec4(col, clamp(total, 0.0, 0.95));
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Real-time Screen-Space Schwarzschild Gravitational Lensing & Event Horizon shader.
 * Bends the actual rendered 3D scene (starfield, orbits, companion stars, planets) around the
 * black hole photon sphere into an authentic Einstein ring + inverted inner image around a
 * pitch-black Event Horizon shadow. Supermassive Black Holes (e.g. Sagittarius A*) also render
 * a gravitationally warped, Doppler-beamed relativistic accretion halo.
 */
export function createBlackHoleLensMaterial(
  isSupermassive: boolean,
  einsteinScale = 1.42,
  kerrSpin = 0.45,
  outerMax = 3.85,
  einsteinR = 1.32
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSceneTex: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uBhCenterUv: { value: new THREE.Vector2(0.5, 0.5) },
      uBhRadiusUv: { value: 0.05 },
      uAspect: { value: 1.777 },
      uTime: { value: 0 },
      uIsSupermassive: { value: isSupermassive ? 1.0 : 0.0 },
      uHasAccretionDisk: { value: 0.0 },
      uDiskTilt: { value: 0.34 },
      uEinsteinScale: { value: einsteinScale },
      uKerrSpin: { value: kerrSpin },
      uOuterMax: { value: outerMax },
      uEinsteinR: { value: einsteinR }
    },
    vertexShader: `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uSceneTex;
      uniform vec2 uResolution;
      uniform vec2 uBhCenterUv;
      uniform float uBhRadiusUv;
      uniform float uAspect;
      uniform float uTime;
      uniform float uIsSupermassive;
      uniform float uHasAccretionDisk;
      uniform float uDiskTilt;
      uniform float uEinsteinScale;
      uniform float uKerrSpin;
      uniform float uOuterMax;
      uniform float uEinsteinR;

      // Smoothly mirror out-of-bounds UVs back into the live scene texture so extreme close-up
      // gravitational deflection NEVER stretches a single black screen-border pixel into a tear!
      vec2 mirrorUv(vec2 p) {
        vec2 m = mod(p, 2.0);
        vec2 r = mix(m, 2.0 - m, step(1.0, m));
        return clamp(r, vec2(0.002), vec2(0.998));
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
        vec2 dRaw = uv - uBhCenterUv;
        vec2 dAsp = vec2(dRaw.x * uAspect, dRaw.y);
        float radUv = max(uBhRadiusUv, 0.0002);
        float r = length(dAsp) / radUv;

        // Outer edge of the gravitational lensing envelope (3.85x in LOG; 18.0x in 1:1 for wide 1.4–2.1 ls GR bubble!)
        float outerMax = uOuterMax;
        if (r >= outerMax) discard;

        vec2 dir = length(dAsp) > 1e-6 ? normalize(dAsp) : vec2(1.0, 0.0);
        // Smooth cubic-eased envelope so deflection reaches cleanly across the entire bubble with zero outer edge
        float envLin = clamp((outerMax - r) / max(0.001, outerMax - 1.0), 0.0, 1.0);
        float env = envLin * envLin * (3.0 - 2.0 * envLin);

        // Kerr frame-dragging D-shaped shadow coordinate: prograde left side shifts & flattens slightly!
        vec2 kerrP = dAsp / radUv;
        kerrP.x -= 0.11 * uKerrSpin;
        if (kerrP.x < 0.0) kerrP.x *= (1.0 + 0.16 * uKerrSpin);
        float rKerr = length(kerrP);

        // True General Relativity Schwarzschild/Kerr 1/r Gravitational Deflection: alpha(theta) = theta_E^2 / theta!
        // In 1:1 scale, uEinsteinR sits far outside the tiny r = 1.0 Event Horizon shadow, warping the entire
        // 1.5 ls bubble smoothly into a wide Einstein ring + live inverted inner skybox around a compact singularity!
        float rSafe = max(rKerr, 1.005);
        float rawDeflect = ((uEinsteinR * uEinsteinR) / (rSafe + 0.12)) * (0.72 + 0.28 * uEinsteinScale) * env;
        float einsteinDeflect = min(rawDeflect, rSafe * 2.15);
        vec2 offsetUv = (dir / vec2(uAspect, 1.0)) * (einsteinDeflect * radUv);

        // Subtle chromatic gravitational prism dispersion near the Einstein ring / photon sphere
        float einsteinProx = exp(-pow((rSafe - max(1.12, uEinsteinR * 0.92)) / max(0.36, uEinsteinR * 0.28), 2.0));
        vec2 prismShift = (dir / vec2(uAspect, 1.0)) * (radUv * max(0.022, uEinsteinR * 0.012) * einsteinProx);

        vec2 uvR = mirrorUv(uv - offsetUv - prismShift);
        vec2 uvG = mirrorUv(uv - offsetUv);
        vec2 uvB = mirrorUv(uv - offsetUv + prismShift);

        vec3 primaryCol = vec3(
          texture2D(uSceneTex, uvR).r,
          texture2D(uSceneTex, uvG).g,
          texture2D(uSceneTex, uvB).b
        );

        // Real Live Secondary Inverted Einstein-Ring Image (rays looping >180° inside the Einstein radius!)
        // Soften slightly when a 3D Gargantua accretion disk is active so it warps organically without stamping a hard double-ring!
        float secReach = max(1.65, uEinsteinR * 1.15);
        float secStrength = uHasAccretionDisk > 0.5 ? 0.24 : 0.58;
        float secWeight = smoothstep(secReach, 1.03, rSafe) * smoothstep(0.99, 1.05, rSafe) * secStrength;
        vec2 secDir = -dir;
        float secRad = radUv * (uEinsteinR * 0.85 + (rSafe - 1.0) * 1.35);
        vec2 uvSec = mirrorUv(uBhCenterUv + (secDir / vec2(uAspect, 1.0)) * secRad);
        vec3 secondaryCol = texture2D(uSceneTex, uvSec).rgb;

        // Einstein-ring caustic flux amplification (gentle photographic shoulder prevents bright Milky Way core blowout)
        float caustic = 1.0 + (uHasAccretionDisk > 0.5 ? 0.14 : 0.24) * einsteinProx;
        vec3 lensedCol = primaryCol * caustic + secondaryCol * secWeight * (0.68 + 0.16 * einsteinProx);
        lensedCol = lensedCol / (1.0 + max(vec3(0.0), lensedCol - 0.80) * 0.70);

        // Whisper-thin grazing photon-ring edge right on the tiny Event Horizon boundary
        // Harmonizes in warm gold when an active Gargantua accretion disk is present!
        float photonRing = exp(-abs(rKerr - 1.035) * 34.0);
        float kerrDoppler = 1.0 + 0.55 * uKerrSpin * clamp(-dir.x, 0.0, 1.0);
        float sceneLuma = dot(lensedCol, vec3(0.299, 0.587, 0.114));
        vec3 photonCol = (uIsSupermassive > 0.5 || uHasAccretionDisk > 0.5)
          ? vec3(1.0, 0.80, 0.44)
          : mix(vec3(0.55, 0.72, 0.96), max(lensedCol, vec3(0.65, 0.80, 1.0)), 0.65);
        float photonGain = uIsSupermassive > 0.5
          ? 0.88
          : uHasAccretionDisk > 0.5
            ? 0.36
            : (0.12 + min(0.42, sceneLuma * 0.50));
        lensedCol += photonCol * photonRing * kerrDoppler * photonGain;

        // 2) Pitch-black Kerr Event Horizon shadow (rKerr < 1.0) with crisp anti-aliased D-shaped edge
        float horizonMask = smoothstep(0.95, 1.03, rKerr);
        vec3 finalCol = lensedCol * horizonMask;

        // 3) Supermassive Black Hole (e.g., Sagittarius A*): Relativistic Doppler-Beamed Accretion Halo
        if (uIsSupermassive > 0.5) {
          float ang = atan(dir.y, dir.x);
          vec2 diskP = vec2(dAsp.x / radUv, (dAsp.y / radUv) / max(0.22, uDiskTilt));
          float diskR = length(diskP);
          float diskBand = smoothstep(1.18, 1.48, diskR) * exp(-max(0.0, diskR - 1.45) * 1.15);
          float diskSwirl = 0.62 + 0.38 * sin(atan(diskP.y, diskP.x) * 4.0 + diskR * 5.2 - uTime * 2.1);
          float doppler = clamp(1.05 - (0.36 + 0.32 * uKerrSpin) * (dAsp.x / (radUv * 2.5)), 0.40, 1.75);
          float frontMask = smoothstep(-0.18, 0.15, -dAsp.y / radUv);
          float frontDisk = diskBand * diskSwirl * doppler * (0.35 + 0.65 * frontMask);

          float archBand = exp(-pow((rKerr - 1.24) / 0.24, 2.0)) * smoothstep(0.98, 1.06, rKerr);
          float archSwirl = 0.68 + 0.32 * sin(ang * 5.0 - uTime * 1.6);
          float lensedArch = archBand * archSwirl * doppler * (0.45 + 0.55 * abs(dir.y));

          float accHeat = clamp(frontDisk * 0.92 + lensedArch * 0.72, 0.0, 1.6);
          vec3 accCol = mix(vec3(0.95, 0.32, 0.08), vec3(1.0, 0.86, 0.58), clamp(accHeat * 0.75, 0.0, 1.0));
          finalCol += accCol * accHeat;
        }

        // Seamless wide cubic-eased edge alpha fade so the outer Schwarzschild lensing boundary is 100% invisible
        float alpha = smoothstep(outerMax, outerMax * 0.66, r);
        alpha = max(alpha, 1.0 - horizonMask);
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 1.0));
      }
    `,
    transparent: true,
    side: THREE.FrontSide,
    depthWrite: false,
    depthTest: true
  });
}

/**
 * Infinite-Resolution 3D Live-Boiling GPU Stellar Photosphere Shader (NASA SDO / DKIST / MURAM MHD physics):
 * Evaluates seamless 3D cellular granulation scaled by real stellar surface gravity (fine velvety solar
 * granulation on main-sequence dwarfs vs huge boiling Betelgeuse convection plumes on Red Supergiants),
 * physically calibrated MURAM/CO5BOLD granule-to-lane contrast, compact active-belt magnetic sunspot groups
 * with limb-brightened faculae, von Zeipel gravity darkening, and chromatic Eddington limb darkening!
 */
export function createStellarLimbMaterial(
  _map: THREE.Texture | null,
  baseHex: string,
  subType: string | null | undefined,
  oblateness = 0,
  lumNorm = 0.45,
  tempK = 5500,
  isGiantStar = false,
  starSeed = 1.0,
  starRadiusSolar = 1.0,
  noise3D?: THREE.Data3DTexture
): THREE.ShaderMaterial {
  const s = (subType ?? '').trim().toUpperCase();
  const isCompact = s === 'N' || s.startsWith('D');
  const isBrown = s === 'L' || s === 'T' || s === 'Y' || (s === 'TTS' && tempK < 2150);
  // Herbig Ae/Be & T-Tauri protostars span wide temperature ranges (3,000 K -> 15,000+ K): classify by actual T_eff!
  const isOB = s === 'O' || s === 'B' || s.startsWith('B_') || s.startsWith('W') || (s === 'AEBE' && tempK >= 10000);
  const isA = s === 'A' || s.startsWith('A_') || (s === 'AEBE' && tempK >= 7500 && tempK < 10000);
  const isF = s === 'F' || s.startsWith('F_') || (s === 'AEBE' && tempK >= 6000 && tempK < 7500);
  const isG = s === 'G' || s.startsWith('G_') || (s === 'AEBE' && tempK >= 5100 && tempK < 6000);
  const isK = s === 'K' || s.startsWith('K_') || ((s === 'TTS' || s === 'AEBE') && tempK >= 3600 && tempK < 5100);
  const isM = s.startsWith('M') || s.startsWith('C') || s === 'S' || s === 'MS' || ((s === 'TTS' || s === 'AEBE') && tempK >= 2150 && tempK < 3600);
  const isSupergiant = starRadiusSolar >= 25 || (isGiantStar && starRadiusSolar >= 15);

  // Physically calibrated 5-stop incandescent blackbody ramp + MURAM convective contrast + log(g) granule scale
  let darkHex: number;
  let midHex: number;
  let brightHex: number;
  let hotHex: number;
  let spotHex: number;
  let limbRimHex: number;
  let granuleScale: number;
  let granuleContrast: number;
  let spotActivity: number;
  let limbTempShift: number;
  let bandMode = 0.0; // 1.0 = L/T/Y brown dwarf banded iron/silicate clouds

  if (isCompact) {
    darkHex = 0x3b82f6;
    midHex = 0x93c5fd;
    brightHex = 0xe0f2fe;
    hotHex = 0xffffff;
    spotHex = 0x1e3a8a;
    limbRimHex = 0x60a5fa;
    granuleScale = 44.0;
    granuleContrast = 0.06;
    spotActivity = 0.0;
    limbTempShift = 0.16;
  } else if (isBrown) {
    // Continuous L -> T -> Y substellar cooling sequence (Burrows 2001; Kirkpatrick 2012; Morley 2014):
    // - L-dwarf (1,400–2,200 K): deep fiery ember-crimson & warm rust-rose silicate clouds
    // - T-dwarf (700–1,400 K): iconic Na/K alkali-absorbed deep plum-magenta & methane bands
    // - Y-dwarf (<700 K, e.g. 368 K): zero visible thermal glow -> brooding dark indigo-violet / smoky plum H2O/NH3 clouds!
    const lerpHex = (a: number, b: number, t: number): number => {
      const u = Math.max(0, Math.min(1, t));
      const cA = new THREE.Color(a);
      const cB = new THREE.Color(b);
      return cA.lerp(cB, u).getHex();
    };
    const isYClass = s === 'Y' || tempK < 700;
    const isLClass = s === 'L' || tempK >= 1400;
    if (isYClass && tempK < 750) {
      const t = Math.max(0, Math.min(1, (tempK - 320) / 430));
      darkHex = lerpHex(0x090612, 0x140618, t);
      midHex = lerpHex(0x261438, 0x4a163c, t);
      brightHex = lerpHex(0x4c285e, 0x862458, t);
      hotHex = lerpHex(0x744684, 0xba487e, t);
      spotHex = 0x05030a;
      limbRimHex = lerpHex(0x3b1c54, 0x6d1846, t);
    } else if (isLClass && tempK >= 1350) {
      const t = Math.max(0, Math.min(1, (tempK - 1350) / 800));
      darkHex = lerpHex(0x160512, 0x24070a, t);
      midHex = lerpHex(0x58143e, 0x8a2224, t);
      brightHex = lerpHex(0xa8265c, 0xd84c36, t);
      hotHex = lerpHex(0xe06494, 0xff9a62, t);
      spotHex = 0x0a0208;
      limbRimHex = lerpHex(0x881648, 0xb82e24, t);
    } else {
      // Mid T-dwarf (750–1,350 K): moody Na/K alkali plum-magenta
      const t = Math.max(0, Math.min(1, (tempK - 750) / 600));
      darkHex = lerpHex(0x140618, 0x160512, t);
      midHex = lerpHex(0x4a163c, 0x58143e, t);
      brightHex = lerpHex(0x862458, 0xa8265c, t);
      hotHex = lerpHex(0xba487e, 0xe06494, t);
      spotHex = 0x090208;
      limbRimHex = lerpHex(0x6d1846, 0x881648, t);
    }
    granuleScale = 9.0;
    granuleContrast = 0.25;
    spotActivity = 0.0;
    limbTempShift = 0.36;
    bandMode = 1.0;
  } else if (isOB || tempK >= 10000) {
    // Radiative envelope (no deep solar convection -> silky blazing blue-white with faint Eddington ripples)
    darkHex = 0x3b82f6;
    midHex = 0x8ec5ff;
    brightHex = 0xdbeeff;
    hotHex = 0xf8fcff;
    spotHex = 0x1e3a8a;
    limbRimHex = 0x60a5fa;
    granuleScale = 52.0;
    granuleContrast = 0.05;
    spotActivity = 0.0;
    limbTempShift = 0.18;
  } else if (isA || tempK >= 7500) {
    darkHex = 0x7cb0f0;
    midHex = 0xd2e6ff;
    brightHex = 0xf2f8ff;
    hotHex = 0xffffff;
    spotHex = 0x3b6cb7;
    limbRimHex = 0x93c5fd;
    granuleScale = 48.0;
    granuleContrast = 0.07;
    spotActivity = 0.04;
    limbTempShift = 0.20;
  } else if (isF || tempK >= 6000) {
    darkHex = 0xd99b43;
    midHex = 0xffe09c;
    brightHex = 0xfff4d6;
    hotHex = 0xffffff;
    spotHex = 0x451a03;
    limbRimHex = 0xfbbf24;
    granuleScale = isSupergiant ? 9.5 : isGiantStar ? 18.0 : 44.0;
    granuleContrast = isSupergiant ? 0.24 : isGiantStar ? 0.16 : 0.11;
    spotActivity = 0.22;
    limbTempShift = 0.28;
  } else if (isG || tempK >= 5200) {
    // Solar-type G2V (NASA SDO / Hinode velvety golden-white convection, ~20-30% granule contrast)
    darkHex = 0xc96214;
    midHex = 0xfcb548;
    brightHex = 0xffe399;
    hotHex = 0xfffce8;
    spotHex = 0x2b0a02;
    limbRimHex = 0xf97316;
    granuleScale = isSupergiant ? 8.5 : isGiantStar ? 16.5 : 42.0;
    granuleContrast = isSupergiant ? 0.28 : isGiantStar ? 0.19 : 0.15;
    spotActivity = 0.45;
    limbTempShift = 0.34;
  } else if (isK || tempK >= 3700) {
    // 5,000 K K-dwarf (warm peachy-amber / golden-orange continuum; softer ~15-20% MURAM convective contrast!)
    darkHex = 0xb5440c;
    midHex = 0xf2822e;
    brightHex = 0xffc06b;
    hotHex = 0xfff2d2;
    spotHex = 0x220601;
    limbRimHex = 0xea580c;
    granuleScale = isSupergiant ? 7.5 : isGiantStar ? 15.0 : 38.0;
    granuleContrast = isSupergiant ? 0.30 : isGiantStar ? 0.20 : 0.13;
    spotActivity = 0.62;
    limbTempShift = 0.38;
  } else if (isM || tempK >= 2150) {
    // M-dwarfs (active crimson-orange) & Red Supergiants (huge Betelgeuse boiling convection cells!)
    darkHex = 0x6e1406;
    midHex = 0xd43b12;
    brightHex = 0xff7b29;
    hotHex = 0xffcf7a;
    spotHex = 0x160301;
    limbRimHex = 0xdc2626;
    granuleScale = isSupergiant ? 6.0 : isGiantStar ? 12.0 : 28.0;
    granuleContrast = isSupergiant ? 0.34 : isGiantStar ? 0.24 : 0.17;
    spotActivity = 0.78;
    limbTempShift = 0.40;
  } else {
    const c = new THREE.Color(baseHex);
    darkHex = c.clone().multiplyScalar(0.52).getHex();
    midHex = c.getHex();
    brightHex = c.clone().lerp(new THREE.Color(0xfff0c8), 0.55).getHex();
    hotHex = 0xfffdf2;
    spotHex = 0x1a0602;
    limbRimHex = c.getHex();
    granuleScale = 34.0;
    granuleContrast = 0.14;
    spotActivity = 0.45;
    limbTempShift = 0.34;
  }

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uNoise3D: { value: noise3D ?? createGalacticNoise3DTexture() },
      uDarkCol: { value: new THREE.Color(darkHex) },
      uMidCol: { value: new THREE.Color(midHex) },
      uBrightCol: { value: new THREE.Color(brightHex) },
      uHotCol: { value: new THREE.Color(hotHex) },
      uSpotCol: { value: new THREE.Color(spotHex) },
      uLimbRimCol: { value: new THREE.Color(limbRimHex) },
      uGranuleScale: { value: granuleScale },
      uGranuleContrast: { value: granuleContrast },
      uSpotActivity: { value: spotActivity },
      uLimbTempShift: { value: limbTempShift },
      uBandMode: { value: bandMode },
      uOblateness: { value: oblateness },
      uLumNorm: { value: lumNorm },
      uSeed: { value: starSeed },
      uTime: { value: 0 }
    },
    vertexShader: `
      out vec3 vLocalPos;
      out vec3 vNormalW;
      out vec3 vViewDirW;
      out float vAbsLat;
      void main() {
        vLocalPos = normalize(position);
        vAbsLat = abs(normalize(normal).y);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      precision highp float;
      precision highp sampler3D;

      uniform sampler3D uNoise3D;
      uniform vec3 uDarkCol;
      uniform vec3 uMidCol;
      uniform vec3 uBrightCol;
      uniform vec3 uHotCol;
      uniform vec3 uSpotCol;
      uniform vec3 uLimbRimCol;
      uniform float uGranuleScale;
      uniform float uGranuleContrast;
      uniform float uSpotActivity;
      uniform float uLimbTempShift;
      uniform float uBandMode;
      uniform float uOblateness;
      uniform float uLumNorm;
      uniform float uSeed;
      uniform float uTime;

      in vec3 vLocalPos;
      in vec3 vNormalW;
      in vec3 vViewDirW;
      in float vAbsLat;
      out vec4 fragColor;

      vec3 hash33(vec3 p) {
        p = vec3(
          dot(p, vec3(127.1, 311.7, 74.7)),
          dot(p, vec3(269.5, 183.3, 246.1)),
          dot(p, vec3(113.5, 271.9, 124.6))
        );
        return fract(sin(p) * 43758.5453123);
      }

      // 3D Boiling Cellular Voronoi Granulation (returns x = cell center proximity, y = intergranular lane edge)
      vec2 voronoiGranules(vec3 p, float boilTime) {
        vec3 n = floor(p);
        vec3 f = fract(p);
        float f1 = 8.0;
        float f2 = 8.0;
        for (int k = -1; k <= 1; k++) {
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec3 g = vec3(float(i), float(j), float(k));
              vec3 rnd = hash33(n + g);
              vec3 o = 0.5 + 0.40 * sin(boilTime * (0.42 + rnd.x * 0.52) + 6.2831 * rnd);
              vec3 r = g + o - f;
              float d = dot(r, r);
              if (d < f1) {
                f2 = f1;
                f1 = d;
              } else if (d < f2) {
                f2 = d;
              }
            }
          }
        }
        float d1 = sqrt(f1);
        float d2 = sqrt(f2);
        return vec2(d1, d2 - d1);
      }

      // Smooth 4-stop Planck incandescence ramp from normalized photospheric temperature t in [0..1.25]
      vec3 planckRamp(float t) {
        float tc = clamp(t, 0.0, 1.25);
        if (tc < 0.34) return mix(uDarkCol, uMidCol, tc / 0.34);
        if (tc < 0.72) return mix(uMidCol, uBrightCol, (tc - 0.34) / 0.38);
        return mix(uBrightCol, uHotCol, clamp((tc - 0.72) / 0.42, 0.0, 1.0));
      }

      vec3 linearToSRGB(vec3 c) {
        c = max(c, vec3(0.0));
        return mix(c * 12.92, pow(c, vec3(1.0 / 2.4)) * 1.055 - vec3(0.055), step(vec3(0.0031308), c));
      }

      void main() {
        vec3 P = normalize(vLocalPos);
        vec3 seedOff = vec3(uSeed * 0.37, uSeed * 0.53, uSeed * 0.29);
        float mu = clamp(dot(normalize(vNormalW), normalize(vViewDirW)), 0.0, 1.0);
        float tBoil = uTime * 0.24;

        float tempField = 0.62;
        float spotDark = 0.0;

        if (uBandMode > 0.5) {
          // L / T / Y Brown Dwarf: Turbulent banded silicate/iron/methane clouds glowing from deep thermal rifts!
          // Hardware 3D texture lookups replace ~100 procedural hashes/pixel!
          float w = texture(uNoise3D, P * 0.52 + seedOff + vec3(tBoil * 0.025, 0.0, -tBoil * 0.020)).r;
          float latBand = sin(P.y * 18.0 + w * 4.2 + uSeed) * 0.5 + 0.5;
          vec4 riftSample = texture(uNoise3D, vec3(P.x * 1.2 + w * 0.22, P.y * 2.4, P.z * 1.2 - w * 0.22) + seedOff);
          float rifts = riftSample.g;
          float micro = texture(uNoise3D, P * 4.6 + seedOff + vec3(tBoil * 0.04, 0.0, 0.0)).b;
          tempField = 0.24 + latBand * 0.30 + rifts * 0.34 + (micro - 0.5) * 0.16;
          tempField += smoothstep(0.68, 0.92, rifts * 0.65 + latBand * 0.35) * 0.30;
        } else {
          // 1) Hardware-trilinear supergranulation & plasma convection warp (2 texture3D fetches vs ~160 hashes!)
          vec4 wSample = texture(uNoise3D, P * 0.68 + seedOff + vec3(0.0, tBoil * 0.012, -tBoil * 0.010));
          vec3 warp = wSample.rgb - vec3(0.5);
          float superGran = texture(uNoise3D, P * 1.05 + warp * 0.16 + seedOff + vec3(0.19, 0.43, 0.31)).g;

          // 2) log(g)-scaled boiling 3D cellular granulation (velvety fine on main-sequence, giant plumes on supergiants!)
          vec2 cellA = voronoiGranules(P * uGranuleScale + warp * 1.15 + seedOff * 10.0, tBoil);
          float cellDome = smoothstep(0.72, 0.12, cellA.x);
          float interLane = smoothstep(0.15, 0.0, cellA.y);

          // 3) Secondary fine chromospheric mottling & boiling micro-turbulence via hardware sampler3D
          vec4 microSample = texture(uNoise3D, P * (uGranuleScale * 0.26) + warp * 0.22 + seedOff + vec3(tBoil * 0.032, -tBoil * 0.025, 0.0));
          float microA = microSample.r;
          float microMottle = microSample.b;

          // MURAM-calibrated granulation temperature field (fluid glowing plasma, zero cracked-lava seams!)
          float granMod = (cellDome - 0.52) * (uGranuleContrast * 1.15)
            - interLane * (uGranuleContrast * 1.05)
            + (microA - 0.5) * (uGranuleContrast * 0.95)
            + (microMottle - 0.5) * (uGranuleContrast * 0.55);

          tempField = 0.60 + (superGran - 0.5) * (0.14 + uGranuleContrast * 0.55) + granMod;

          // 4) Compact Active-Belt Magnetic Starspot Groups & Limb-Brightened Faculae (zero equator ribbons!)
          if (uSpotActivity > 0.05) {
            float activeBelt = smoothstep(0.08, 0.24, abs(P.y)) * smoothstep(0.72, 0.38, abs(P.y));
            vec4 actSample = texture(uNoise3D, P * 0.65 + warp * 0.09 + seedOff + vec3(0.31, 0.17, 0.47));
            float patchA = actSample.r;
            float patchB = texture(uNoise3D, P * 1.15 + warp * 0.11 + seedOff + vec3(0.71, 0.11, 0.23)).g;
            float activeReg = (patchA * patchB) * activeBelt;

            float spotThresh = 0.61 - uSpotActivity * 0.10;
            float faculaStart = spotThresh - 0.11;
            if (activeReg > faculaStart) {
              float limbFacBoost = 0.65 + 0.70 * (1.0 - mu);
              float faculaT = smoothstep(faculaStart, spotThresh, activeReg) * smoothstep(spotThresh + 0.06, spotThresh - 0.01, activeReg);
              float faculaTex = smoothstep(0.35, 0.85, microA * 0.65 + microMottle * 0.35);
              tempField += faculaT * faculaTex * 0.22 * limbFacBoost;

              if (activeReg > spotThresh) {
                float spotExcess = activeReg - spotThresh;
                float fibril = 0.62 + 0.38 * microMottle;
                float penumbra = smoothstep(0.0, 0.048, spotExcess) * fibril;
                float umbra = smoothstep(0.038, 0.085, spotExcess);
                spotDark = clamp(penumbra * 0.52 + umbra * 0.48, 0.0, 0.94);
              }
            }
          }
        }

        // von Zeipel Gravity Darkening on fast-spinning oblate stars (hotter poles, cooler bulging equator)
        tempField += uOblateness * (0.34 * vAbsLat - 0.30 * (1.0 - vAbsLat));

        // Chromatic Eddington Limb Darkening (shifts cooler & richer orange/amber toward the limb, never muddy grey!)
        float muSafe = max(0.0001, mu);
        float limbDrop = uLimbTempShift * (1.0 - pow(muSafe, 0.56));
        float limbTemp = tempField - limbDrop;

        // Gentle center incandescence without bleaching fine granulation detail
        float coreBoost = clamp(0.04 + 0.14 * uLumNorm, 0.03, 0.18) * pow(muSafe, 1.7);
        vec3 col = planckRamp(limbTemp + coreBoost);

        // Apply crisp magnetic sunspot umbra/penumbra darkening
        if (spotDark > 0.005) {
          col = mix(col, uSpotCol, spotDark);
        }

        // Physical Eddington limb flux profile + delicate chromospheric horizon glow bridging into corona shell
        float eddingtonFlux = mix(1.0 - uLimbTempShift * 0.58, 1.05 + 0.10 * uLumNorm, pow(muSafe, 0.50));
        col *= eddingtonFlux;
        float rimGlow = pow(max(0.0001, 1.0 - mu), 3.6) * (0.20 + 0.26 * uLumNorm);
        col += uLimbRimCol * rimGlow;

        fragColor = vec4(linearToSRGB(col), 1.0);
      }
    `
  });
}

/**
 * Dedicated Layer 2a: Volumetric Inner Chromosphere Luminance Shell (soft view-normal radial falloff, zero hard edge).
 */
export function createStellarChromosphereMaterial(
  baseHex: string,
  lumNorm = 0.45,
  isExoticGlow = false
): THREE.ShaderMaterial {
  const coreCol = new THREE.Color(baseHex);
  const outerCol = isExoticGlow
    ? coreCol.clone().lerp(new THREE.Color(0x60a5fa), 0.35)
    : coreCol.clone().lerp(new THREE.Color(0xff8c24), 0.25);

  return new THREE.ShaderMaterial({
    uniforms: {
      uInnerColor: { value: coreCol },
      uOuterColor: { value: outerCol },
      uIntensity: { value: isExoticGlow ? 0.72 : (0.26 + lumNorm * 0.62) }
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uInnerColor;
      uniform vec3 uOuterColor;
      uniform float uIntensity;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        // BackSide shell: dot(-N, V) is 1.0 at center behind star and smoothly drops to 0.0 at outer silhouette edge!
        float ndv = clamp(dot(-normalize(vNormalW), normalize(vViewDirW)), 0.0, 1.0);
        float ndvSafe = max(0.0001, ndv);
        float falloff = pow(ndvSafe, 2.65) * smoothstep(0.0, 0.38, ndv);
        vec3 col = mix(uOuterColor, uInnerColor, pow(ndvSafe, 1.35));
        float alpha = falloff * uIntensity;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
}

/**
 * Dedicated Layer 2b: Luminosity-Driven Radial Corona & Optical Bloom Halo Billboard.
 * Scales smoothly in both radius and radiance from log10(L_sun) so dim dwarfs vs blazing O/B giants read instantly!
 */
export function createStellarCoronaHaloMaterial(
  baseHex: string,
  lumNorm = 0.45,
  isExoticGlow = false
): THREE.ShaderMaterial {
  const starCol = new THREE.Color(baseHex);
  const coreCol = starCol.clone().lerp(new THREE.Color(0xffffff), 0.65);
  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: coreCol },
      uHaloColor: { value: starCol },
      uLumNorm: { value: lumNorm },
      uStrength: { value: isExoticGlow ? 0.68 : (0.20 + lumNorm * 0.56) },
      uTime: { value: 0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uHaloColor;
      uniform float uLumNorm;
      uniform float uStrength;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r >= 1.0) discard;

        // Smooth edge mask guarantees zero visible quad boundary
        float edgeMask = pow(clamp(1.0 - r, 0.0, 1.0), 1.65);
        float innerGlow = exp(-r * (5.6 - uLumNorm * 1.4));
        float outerAura = pow(clamp(1.0 - r, 0.0, 1.0), 3.35) * (0.45 + 0.55 * uLumNorm);

        // Living multi-harmonic coronal helmet streamers & polar magnetic plumes (SDO / SOHO LASCO style)
        float ang = atan(p.y, p.x);
        float helmetA = pow(0.5 + 0.5 * sin(ang * 4.0 + uTime * 0.14 + r * 2.2), 2.2);
        float helmetB = pow(0.5 + 0.5 * cos(ang * 7.0 - uTime * 0.22 - r * 3.1), 2.6);
        float finePlumes = 0.5 + 0.5 * sin(ang * 19.0 + uTime * 0.45 + sin(ang * 5.0) * 1.4);
        float streamerEnv = smoothstep(0.14, 0.42, r) * smoothstep(0.98, 0.48, r);
        float rays = 0.84 + (0.14 * helmetA + 0.10 * helmetB + 0.07 * finePlumes) * (0.45 + 0.95 * streamerEnv);

        float glow = (innerGlow * 0.78 + outerAura * 0.58) * rays * edgeMask * uStrength;
        vec3 col = mix(uHaloColor, uCoreColor, clamp(innerGlow * 1.18 + helmetA * streamerEnv * 0.18, 0.0, 1.0));
        gl_FragColor = vec4(col * glow, glow);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true
  });
}

/**
 * 3D FSS Subspace Spectrometer Radar Sweep Shader (active ONLY during FSS scanning!).
 * Renders a crisp rotating cyan radar sweep wedge, concentric range rings, and an expanding subspace ping pulse.
 */
export function createFssRadarSweepMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x22d3ee) },
      uPulseColor: { value: new THREE.Color(0xbae6fd) },
      uInnerCut: { value: 0.20 },
      uOpacity: { value: 1.0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uPulseColor;
      uniform float uInnerCut;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < uInnerCut) discard;

        // Soft inner cutout hugging orbited body + clean outer fade
        float radialMask = smoothstep(uInnerCut, uInnerCut + 0.08, r) * smoothstep(1.0, 0.92, r);

        // Rotating anti-clockwise radar beam + trailing 120-degree phosphor decay sector behind leading edge
        float ang = atan(p.y, p.x);
        float beamAng = mod(uTime * 1.65, 6.2831853);
        float diff = mod(beamAng - ang + 6.2831853, 6.2831853);
        float wedge = smoothstep(2.15, 0.0, diff) * 0.38;
        float leadingRay = exp(-diff * 30.0) * 0.92;

        // Fine concentric subspace range rings
        float ring1 = smoothstep(0.012, 0.002, abs(r - 0.36)) * 0.28;
        float ring2 = smoothstep(0.011, 0.002, abs(r - 0.66)) * 0.28;
        float ring3 = smoothstep(0.011, 0.002, abs(r - 0.94)) * 0.44;

        // Expanding subspace honk/discovery ping wave
        float pingPhase = fract(uTime * 0.36);
        float pingR = uInnerCut + pingPhase * (0.98 - uInnerCut);
        float pingBand = smoothstep(0.042, 0.0, abs(r - pingR)) * (1.0 - pingPhase) * 0.70;

        float intensity = (wedge + leadingRay + ring1 + ring2 + ring3 + pingBand) * radialMask * uOpacity;
        vec3 col = mix(uColor, uPulseColor, clamp(leadingRay * 0.75 + pingBand * 0.7, 0.0, 1.0));
        gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 0.92));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

/**
 * Analytical Lunar Eclipse Shadow Shell: darkens a moon when it passes behind its parent planet's
 * shadow cylinder, with realistic copper blood-red Rayleigh refraction when the parent has an atmosphere!
 */
/**
 * Exact 3D Angular-Disk Conical Eclipse Luminance Occlusion GLSL helper.
 * Computes the true fraction [0..1] of the star's luminous disk occluded by a spherical body,
 * accurately producing converging umbra cones, soft penumbral cones, and subtle annular antumbras!
 */
export const CONE_ECLIPSE_GLSL = `
  float computeConeOcclusion(vec3 fragPos, vec3 starPos, float starR, vec3 occPos, float occR) {
    vec3 toStar = starPos - fragPos;
    float dStar = length(toStar);
    if (dStar < 0.001) return 0.0;
    vec3 L = toStar / dStar;

    vec3 toOcc = occPos - fragPos;
    float dOcc = length(toOcc);
    if (dOcc < 0.001 || dOcc >= dStar) return 0.0;
    vec3 dirOcc = toOcc / dOcc;
    float cosSep = dot(L, dirOcc);
    if (cosSep <= 0.0) return 0.0;

    float aStar = asin(clamp(starR / max(dStar, starR * 1.001), 0.0001, 0.999));
    float aOcc  = asin(clamp(occR  / max(dOcc,  occR  * 1.001), 0.0001, 0.999));
    float sep   = acos(clamp(cosSep, -1.0, 1.0));

    if (sep >= aStar + aOcc) return 0.0;
    if (sep + aStar <= aOcc) return 1.0;
    if (sep + aOcc <= aStar) {
      // Annular eclipse (antumbra): luminance drops strictly by apparent disk area ratio!
      float ratio = aOcc / max(aStar, 0.0001);
      return clamp(ratio * ratio, 0.0, 1.0);
    }

    // Exact circle-circle intersection area divided by pi * aStar^2 (smooth physical penumbra!)
    float r1 = aStar;
    float r2 = aOcc;
    float c1 = clamp((sep * sep + r1 * r1 - r2 * r2) / max(2.0 * sep * r1, 1e-6), -1.0, 1.0);
    float c2 = clamp((sep * sep + r2 * r2 - r1 * r1) / max(2.0 * sep * r2, 1e-6), -1.0, 1.0);
    float term = max(0.0, (-sep + r1 + r2) * (sep + r1 - r2) * (sep - r1 + r2) * (sep + r1 + r2));
    float overlap = r1 * r1 * acos(c1) + r2 * r2 * acos(c2) - 0.5 * sqrt(term);
    return clamp(overlap / max(3.14159265 * r1 * r1, 1e-6), 0.0, 1.0);
  }
`;

export function createLunarEclipseMaterial(parentHasAtmo: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uStarPos: { value: new THREE.Vector3(100, 0, 0) },
      uStarRadius: { value: 2.0 },
      uParentPos: { value: new THREE.Vector3(0, 0, 0) },
      uParentRadius: { value: 1.0 },
      uParentHasAtmo: { value: parentHasAtmo ? 1.0 : 0.0 },
      uDayNight: { value: 1.0 }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform vec3 uParentPos;
      uniform float uParentRadius;
      uniform float uParentHasAtmo;
      uniform float uDayNight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${CONE_ECLIPSE_GLSL}

      void main() {
        if (uDayNight < 0.05) discard;
        vec3 L = normalize(uStarPos - vWorldPos);
        float ndl = dot(normalize(vWorldNormal), L);
        if (ndl <= -0.05) discard;

        float occ = computeConeOcclusion(vWorldPos, uStarPos, uStarRadius, uParentPos, uParentRadius);
        if (occ < 0.01) discard;

        float dayMask = smoothstep(-0.05, 0.25, ndl);
        float alpha = occ * dayMask * uDayNight * 0.94;
        if (alpha < 0.01) discard;

        // Subtle dark copper-crimson Rayleigh refraction strictly inside deep umbral eclipse of an atmospheric planet
        // (linear space: ~0.032 -> realistic dark ~rgb(55, 22, 12) blood-moon sheen in sRGB rather than bright red!)
        float deepUmbra = smoothstep(0.55, 0.98, occ);
        vec3 bloodTint = uParentHasAtmo > 0.5 ? vec3(0.032, 0.0045, 0.0012) * deepUmbra : vec3(0.0);
        gl_FragColor = vec4(bloodTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

/**
 * Analytical Moon-Transit Eclipse Shadow Shell on Parent Planets (e.g. Io/Europa shadow dots on Jupiter!):
 * Checks up to 6 orbiting child moons and projects razor-sharp circular umbral + penumbral eclipse spots
 * across the parent planet's sunlit clouds in real time.
 */
/**
 * Analytical Planet-Shine Bounce Light on Close Moons (e.g. Earthshine on the Moon / Jupiter-shine on Europa!):
 * Softly illuminates ONLY the moon's night hemisphere facing the sunlit side of its parent planet,
 * tinted by the parent planet's spectral albedo color and scaled by apparent angular size & close-up zoom.
 */
export function createPlanetShineMaterial(parentColorHex: string | number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uParentColor: { value: new THREE.Color(parentColorHex) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uParentPos: { value: new THREE.Vector3(0, 0, 0) },
      uStrength: { value: 0.25 },
      uDayNight: { value: 1.0 }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uParentColor;
      uniform vec3 uSunDir;
      uniform vec3 uParentPos;
      uniform float uStrength;
      uniform float uDayNight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        if (uDayNight < 0.05 || uStrength < 0.005) discard;
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 toParent = normalize(uParentPos - vWorldPos);

        // Only illuminates the moon's night side facing the parent planet!
        float nightMask = smoothstep(0.22, -0.28, dot(N, L));
        float faceParent = max(0.0, dot(N, toParent));
        // Parent phase: brightest when the parent planet shows its full sunlit disk to this moon!
        float parentPhase = clamp(dot(toParent, -L) * 0.5 + 0.5, 0.08, 1.0);
        float glow = nightMask * pow(max(0.0001, faceParent), 1.15) * step(0.0005, faceParent) * parentPhase * uStrength * uDayNight;
        if (glow < 0.004) discard;

        gl_FragColor = vec4(uParentColor * 1.15, clamp(glow, 0.0, 0.42));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

export function createMoonShadowOverlayMaterial(): THREE.ShaderMaterial {
  const initMoons = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0));
  return new THREE.ShaderMaterial({
    uniforms: {
      uStarPos: { value: new THREE.Vector3(100, 0, 0) },
      uStarRadius: { value: 2.0 },
      uMoons: { value: initMoons },
      uMoonCount: { value: 0 },
      uDayNight: { value: 1.0 }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform vec4 uMoons[6];
      uniform int uMoonCount;
      uniform float uDayNight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${CONE_ECLIPSE_GLSL}

      void main() {
        if (uDayNight < 0.05 || uMoonCount <= 0) discard;
        vec3 L = normalize(uStarPos - vWorldPos);
        float ndl = dot(normalize(vWorldNormal), L);
        if (ndl <= -0.02) discard;

        float maxOcc = 0.0;
        for (int i = 0; i < 6; i++) {
          if (i >= uMoonCount) break;
          vec4 m = uMoons[i];
          if (m.w <= 0.001) continue;
          float occ = computeConeOcclusion(vWorldPos, uStarPos, uStarRadius, m.xyz, m.w);
          maxOcc = max(maxOcc, occ);
        }
        if (maxOcc < 0.01) discard;
        float dayMask = smoothstep(-0.02, 0.22, ndl);
        gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(maxOcc * dayMask * uDayNight * 0.86, 0.0, 0.88));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

/**
 * Dynamic Erupting Solar Flare Arch shader (NASA SDO / Elite Dangerous coronal loop physics).
 * Each flare cycles organically through ignition -> outward magnetic expansion -> coronal dissipation.
 */
export function createSolarProminenceMaterial(colorHex: number, hotHex: number, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uHotColor: { value: new THREE.Color(hotHex) },
      uTime: { value: 0 },
      uPhase: { value: 0.5 },
      uSeed: { value: seed },
      uCloseUp: { value: 0.5 }
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPhase;
      uniform float uSeed;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        // Organic outward coronal expansion + subtle magnetic Alfvén ripple during eruption
        float expand = 0.52 + 0.92 * pow(clamp(uPhase, 0.0, 1.0), 0.65);
        pos.xy *= expand;
        float archSin = sin(uv.x * 3.14159265);
        pos.z += sin(uv.x * 9.0 + uTime * 3.2 + uSeed * 12.0) * archSin * 0.06 * (0.4 + uPhase);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uHotColor;
      uniform float uTime;
      uniform float uPhase;
      uniform float uSeed;
      uniform float uCloseUp;
      varying vec2 vUv;

      void main() {
        if (uCloseUp < 0.01) discard;
        float p = clamp(uPhase, 0.0, 1.0);
        // Lifecycle envelope: rapid ignition -> sustained blazing arch -> wispy coronal fade
        float life = smoothstep(0.0, 0.14, p) * (1.0 - smoothstep(0.58, 1.0, p));
        if (life < 0.005) discard;

        float arch = sin(vUv.x * 3.14159265);
        // Multi-strand helical plasma streams coursing along the magnetic field lines
        float flowA = 0.55 + 0.45 * sin(vUv.x * 18.0 - uTime * 4.4 + uSeed * 7.0);
        float flowB = 0.60 + 0.40 * sin(vUv.x * 29.0 + uTime * 3.1 + vUv.y * 8.0);
        // Late-stage dissipation breaks apex into wispy filaments
        float breakup = mix(1.0, smoothstep(0.28, 0.85, flowA * flowB), smoothstep(0.55, 0.95, p));
        float core = exp(-abs(vUv.y - 0.5) * (5.2 + p * 3.2));

        // Bright footpoint ignition flash early in eruption
        float footFlash = (exp(-vUv.x * 8.0) + exp(-(1.0 - vUv.x) * 8.0)) * smoothstep(0.45, 0.08, p) * 0.65;
        float alpha = (pow(arch, 0.55) * core * flowA * flowB * breakup + footFlash * core) * life * uCloseUp * 0.86;
        if (alpha < 0.005) discard;

        vec3 col = mix(uColor, uHotColor, clamp(core * 0.65 + footFlash, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 0.95));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Erupting Coronal Mass Ejection (CME) Plasma Plume shader:
 * Soft volumetric plasma streamer lifting radially off the flare apex as the eruption peaks.
 */
/**
 * Zoom-Dependent Enceladus-Style Cryo / Vapour Geyser Plume Shader.
 * Renders ultra-delicate translucent vapour plumes rising off geyser-active worlds only on close-up.
 */
export function createGeyserPlumeMaterial(colorHex: number, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: { value: 0 },
      uSeed: { value: seed },
      uCloseUp: { value: 0 }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uSeed;
      uniform float uCloseUp;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        if (uCloseUp < 0.01) discard;
        float h = clamp(vUv.y, 0.0, 1.0);
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
        float soft = pow(clamp(ndv, 0.0, 1.0), 1.35);
        float mist = 0.65 + 0.35 * sin(h * 14.0 - uTime * 3.4 + uSeed * 9.0 + vUv.x * 6.283);
        float fade = smoothstep(0.0, 0.10, h) * exp(-h * 2.6) * (1.0 - smoothstep(0.62, 1.0, h));
        float alpha = soft * mist * fade * uCloseUp * 0.44;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.55));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

export function createSolarFlarePlumeMaterial(colorHex: number, hotHex: number, seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uHotColor: { value: new THREE.Color(hotHex) },
      uTime: { value: 0 },
      uPhase: { value: 0.5 },
      uSeed: { value: seed },
      uCloseUp: { value: 0.5 }
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPhase;
      uniform float uSeed;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float h = clamp(uv.y, 0.0, 1.0);
        // Plume stretches outward as eruption unfolds
        pos.y *= (0.45 + 0.95 * pow(clamp(uPhase, 0.0, 1.0), 0.72));
        pos.x += sin(h * 6.5 - uTime * 3.2 + uSeed * 9.0) * h * h * 0.22;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uHotColor;
      uniform float uTime;
      uniform float uPhase;
      uniform float uSeed;
      uniform float uCloseUp;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        if (uCloseUp < 0.01) discard;
        float p = clamp(uPhase, 0.0, 1.0);
        float life = smoothstep(0.08, 0.30, p) * (1.0 - smoothstep(0.62, 1.0, p));
        if (life < 0.005) discard;

        float h = clamp(vUv.y, 0.0, 1.0);
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
        float soft = pow(clamp(ndv, 0.0, 1.0), 2.35);
        float ribbons = 0.55 + 0.45 * sin(vUv.x * 18.8495 + h * 7.0 - uTime * 4.5 + uSeed * 11.0);
        float fade = smoothstep(0.0, 0.18, h) * exp(-h * 2.7) * (1.0 - smoothstep(0.56, 1.0, h));

        float alpha = soft * ribbons * fade * life * uCloseUp * 0.44;
        if (alpha < 0.004) discard;
        vec3 col = mix(uColor, uHotColor, clamp((1.0 - h) * 0.75 * soft, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.2, clamp(alpha, 0.0, 0.85));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Analytical Planetary Ring Shader with Real-Time Planet Umbra Shadow & Icy Mie Forward-Scatter!
 * Casts the planet's razor-sharp dark shadow directly across the back half of its own rings.
 */
export function createShadowedRingMaterial(ringTex: THREE.Texture, isIcy: boolean, isMetal: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringTex },
      uStarPos: { value: new THREE.Vector3(100, 0, 0) },
      uStarRadius: { value: 2.0 },
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetRadius: { value: 1.0 },
      uDayNight: { value: 1.0 },
      uIcyBoost: { value: isIcy ? 1.0 : 0.0 },
      uMetalTint: { value: isMetal ? 1.0 : 0.0 }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uRingMap;
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uDayNight;
      uniform float uIcyBoost;
      uniform float uMetalTint;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${CONE_ECLIPSE_GLSL}

      void main() {
        vec4 tex = texture2D(uRingMap, vUv);
        float alpha = tex.a * 0.90;
        if (alpha < 0.015) discard;

        vec3 L = normalize(uStarPos - vWorldPos);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);

        // True conical umbra + penumbra + antumbra luminance occlusion cast by host planet across rings!
        float occ = computeConeOcclusion(vWorldPos, uStarPos, uStarRadius, uPlanetCenter, uPlanetRadius);
        float shadow = 1.0 - occ;

        // Cassini Radiative-Transfer Ring Sidedness:
        // Use sign(nDotL) * nDotV so crossing the ring plane ALWAYS flips cleanly between sunlit (1.0)
        // and unlit underside (0.0), even at shallow Saturn solar elevation angles!
        float nDotL = dot(N, L);
        float nDotV = dot(N, V);
        float sunElev = abs(nDotL);
        float sunSideSign = nDotL >= 0.0 ? 1.0 : -1.0;
        float sameSide = smoothstep(-0.012, 0.012, sunSideSign * nDotV);
        // Only soften sidedness within ~1 degree of exact equinox when sunlight grazes edge-on
        float equinoxMix = smoothstep(0.005, 0.035, sunElev);
        sameSide = mix(0.35, sameSide, equinoxMix);
        float optDepth = clamp(tex.a, 0.0, 1.0);

        // Physically calibrated Henyey-Greenstein phase function:
        // 1) Forward Mie scattering (strictly through optically THIN icy/dusty bands — thick B-ring stays dark!)
        // 2) Seeliger Opposition Surge (coherent backscatter surge on the sunlit face!)
        float cosTheta = dot(-V, L); // +1 = backlit forward scatter, -1 = zero-phase opposition
        float gFwd = mix(0.42, 0.64, uIcyBoost);
        float hgFwd = (1.0 - gFwd * gFwd) / pow(max(0.10, 1.0 + gFwd * gFwd - 2.0 * gFwd * cosTheta), 1.5);
        float forwardGlow = clamp((hgFwd - 0.42) * (0.10 + uIcyBoost * 0.16), 0.0, 0.42);
        float oppSurge = pow(max(dot(V, L), 0.0), 10.0) * (0.16 + uIcyBoost * 0.22);

        // Sunlit face: bright warm reflective bands + opposition surge.
        // Unlit underside: optically dense bands (high tex.a) drop into a dramatic dark charcoal silhouette,
        // while optically thin rings transmit delicate backlit Mie glow (true Cassini radiative transfer!).
        float thinTrans = 1.0 - smoothstep(0.28, 0.82, optDepth);
        float sunlitBase = 0.80 + 0.24 * pow(max(0.0001, sunElev), 0.35);
        float unlitTransmit = mix(0.34, 0.075, pow(max(0.0001, optDepth), 0.80)) * (0.75 + 0.30 * sunElev);
        float faceResponse = mix(unlitTransmit, sunlitBase, sameSide);

        float scatterTerm = mix(
          forwardGlow * (0.14 + 0.86 * thinTrans),
          forwardGlow * 0.25 + oppSurge,
          sameSide
        );

        // Beer-Lambert Slant-Path Optical Thickening + Vertical Ringlet Micro-Relief:
        // At grazing angles (|nDotV| -> 0), a line of sight traverses ~1/|nDotV| more ring particles,
        // optically thickening thin icy/dusty rings while vertical density-wave ridges catch grazing starlight!
        float muView = max(0.14, abs(nDotV));
        float slantAlpha = 1.0 - exp(-optDepth * 2.15 / muView);
        float finalAlpha = clamp(mix(alpha, slantAlpha * 0.94, smoothstep(0.45, 0.08, abs(nDotV))), 0.0, 0.96);

        // Subtle Cassini equinox vertical ringlet ridge relief (kilometer-scale spiral bending waves!)
        float ridgeWave = sin(vUv.x * 240.0) * 0.5 + 0.5;
        float equinoxRelief = (1.0 - smoothstep(0.05, 0.45, sunElev)) * (ridgeWave - 0.5) * 0.16 * optDepth;

        // Subtle warm atmospheric-refraction blush right along the penumbra edge of the planet's shadow
        float penumbraEdge = smoothstep(0.02, 0.45, occ) * smoothstep(0.98, 0.55, occ) * uDayNight;
        float lit = mix(0.95, 0.032 + (faceResponse + equinoxRelief) * shadow, uDayNight);
        vec3 col = tex.rgb * (lit + scatterTerm * shadow * uDayNight);
        // Distinct Cassini color grading: warm ivory-gold sunlit reflection vs. cool smoky steel-slate unlit underside
        col = mix(col * vec3(0.76, 0.84, 1.04), col * vec3(1.03, 1.00, 0.96), mix(1.0, sameSide, uDayNight));
        col += vec3(0.45, 0.16, 0.06) * penumbraEdge * 0.22;
        if (uIcyBoost > 0.5) col += vec3(0.08, 0.15, 0.25) * (0.04 + forwardGlow * 0.35 * thinTrans) * shadow * uDayNight;
        if (uMetalTint > 0.5) col *= vec3(1.05, 1.01, 0.96);

        gl_FragColor = vec4(col, finalAlpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * 3D Volumetric Planetary Ring Dust Halo Slab (Vertical Particle Dispersion / Cassini Edge-On Thickness!):
 * Renders a razor-slender 3D hydrostatic dust dispersion envelope around planetary rings so orbiting
 * dead edge-on reveals finite 3D dusty thickness & planet umbra shadows instead of a 0-pixel flat plane!
 */
export function createRingVolumeDustSlabMaterial(
  ringTex: THREE.Texture,
  rIn: number,
  rOut: number,
  halfH: number,
  isIcy: boolean,
  isMetal: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringTex },
      uStarPos: { value: new THREE.Vector3(100, 0, 0) },
      uStarRadius: { value: 2.0 },
      uPlanetCenter: { value: new THREE.Vector3(0, 0, 0) },
      uPlanetRadius: { value: 1.0 },
      uDayNight: { value: 1.0 },
      uRIn: { value: rIn },
      uROut: { value: rOut },
      uHalfH: { value: halfH },
      uIcyBoost: { value: isIcy ? 1.0 : 0.0 },
      uMetalTint: { value: isMetal ? 1.0 : 0.0 }
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vUpWorld;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vUpWorld = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uRingMap;
      uniform vec3 uStarPos;
      uniform float uStarRadius;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uDayNight;
      uniform float uRIn;
      uniform float uROut;
      uniform float uHalfH;
      uniform float uIcyBoost;
      uniform float uMetalTint;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vUpWorld;
      ${CONE_ECLIPSE_GLSL}

      void main() {
        // Compute radial coordinate inside [uRIn, uROut] and Gaussian vertical dust dispersion around y=0
        float r = length(vLocalPos.xz);
        if (r < uRIn || r > uROut) discard;
        float u = clamp((r - uRIn) / max(0.0001, uROut - uRIn), 0.0, 1.0);
        float zNorm = abs(vLocalPos.y) / max(0.0001, uHalfH);
        if (zNorm > 1.0) discard;

        // Smoothly emerge as camera approaches grazing / edge-on angles so face-on rings stay razor-sharp!
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vUpWorld);
        float edgeWeight = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);
        if (edgeWeight < 0.02) discard;

        vec4 tex = texture2D(uRingMap, vec2(u, 0.5));
        if (tex.a < 0.03) discard;

        float vertGauss = exp(-2.8 * zNorm * zNorm) * (1.0 - smoothstep(0.75, 1.0, zNorm));
        float occ = computeConeOcclusion(vWorldPos, uStarPos, uStarRadius, uPlanetCenter, uPlanetRadius);
        float shadow = 1.0 - occ;

        vec3 L = normalize(uStarPos - vWorldPos);
        float cosTheta = dot(-V, L);
        float fwd = pow(max(0.0, cosTheta * 0.5 + 0.5), 3.0) * (0.28 + uIcyBoost * 0.32);

        float lit = mix(0.85, 0.05 + (0.68 + fwd) * shadow, uDayNight);
        vec3 col = tex.rgb * lit;
        if (uIcyBoost > 0.5) col += vec3(0.08, 0.14, 0.24) * (0.12 + fwd * 0.4) * shadow * uDayNight;
        if (uMetalTint > 0.5) col *= vec3(1.06, 1.01, 0.94);

        float alpha = clamp(tex.a * vertGauss * edgeWeight * 0.52, 0.0, 0.65);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Analytical Ring-Shadow Overlay Shell on Ringed Planets:
 * Traces every surface point along uSunDirLocal onto the y=0 equatorial ring plane and samples
 * the exact procedural ring texture's alpha so individual ringlets & Cassini gaps drape across
 * the planet's sunlit cloud tops with 100% razor-sharp accuracy!
 */
export function createPlanetRingShadowMaterial(
  ringTex: THREE.Texture,
  rIn: number,
  rOut: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uRingMap: { value: ringTex },
      uSunDirLocal: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uRingIn: { value: rIn },
      uRingOut: { value: rOut },
      uDayNight: { value: 1.0 }
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      void main() {
        vLocalPos = position;
        vLocalNormal = normalize(normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uRingMap;
      uniform vec3 uSunDirLocal;
      uniform float uRingIn;
      uniform float uRingOut;
      uniform float uDayNight;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;

      void main() {
        if (uDayNight < 0.05) discard;
        vec3 L = normalize(uSunDirLocal);
        float ndl = dot(normalize(vLocalNormal), L);
        if (ndl <= -0.02 || abs(L.y) < 0.002) discard;

        // Intersect ray (vLocalPos + t * L) with equatorial ring plane y = 0
        float t = -vLocalPos.y / L.y;
        if (t <= 0.0) discard;

        vec2 hitXZ = vLocalPos.xz + L.xz * t;
        float hitR = length(hitXZ);
        if (hitR < uRingIn || hitR > uRingOut) discard;

        float u = (hitR - uRingIn) / max(0.001, uRingOut - uRingIn);
        float ringOpacity = texture2D(uRingMap, vec2(u, 0.5)).a;
        float dayMask = smoothstep(-0.02, 0.22, ndl);
        float shadowAlpha = ringOpacity * 0.74 * dayMask * uDayNight;
        if (shadowAlpha < 0.01) discard;

        gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(shadowAlpha, 0.0, 0.80));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

/**
 * Analytical 3D Orbital Cloud-Deck Drop Shadow Shader (ISS / Blue Marble stereo altitude depth!):
 * Traces every sunlit surface point along uSunDirLocal onto the elevated cloud sphere (R = 1.018),
 * transforms into the super-rotating cloud deck frame (-uCloudRotY), and projects exact soft
 * perspective-accurate cloud shadows (elongating naturally toward dawn/dusk!) onto oceans & continents.
 */
export function createCloudShadowMaterial(cloudTex: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCloudMap: { value: cloudTex },
      uSunDirLocal: { value: new THREE.Vector3(1, 0.2, 0.3).normalize() },
      uCloudRotY: { value: 0.0 },
      uDayNight: { value: 1.0 },
      uShadowStrength: { value: 0.42 }
    },
    vertexShader: `
      varying vec3 vLocalNorm;
      void main() {
        vLocalNorm = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uCloudMap;
      uniform vec3 uSunDirLocal;
      uniform float uCloudRotY;
      uniform float uDayNight;
      uniform float uShadowStrength;
      varying vec3 vLocalNorm;

      void main() {
        if (uDayNight < 0.05) discard;
        vec3 P = normalize(vLocalNorm);
        vec3 L = normalize(uSunDirLocal);
        float ndl = dot(P, L);
        if (ndl <= -0.02) discard;

        // Exact ray-sphere intersection from unit surface P along L to elevated cloud shell R = 1.018
        const float CLOUD_R2_MINUS_1 = 0.036324; // 1.018^2 - 1.0
        float t = -ndl + sqrt(max(0.0, ndl * ndl + CLOUD_R2_MINUS_1));
        t = min(t, 0.145);
        vec3 Q = normalize(P + L * t);

        // Inverse Y rotation into super-rotating cloudMesh local coordinates
        float c = cos(uCloudRotY);
        float s = sin(uCloudRotY);
        vec3 Qc = vec3(Q.x * c - Q.z * s, Q.y, Q.x * s + Q.z * c);

        // Exact THREE.SphereGeometry equirectangular UV mapping (matching flipY = true DataTexture)
        float phi = atan(Qc.z, -Qc.x);
        float u = fract(phi / 6.28318530718 + 1.0);
        float v = 1.0 - acos(clamp(Qc.y, -1.0, 1.0)) / 3.14159265359;

        float cloudAlpha = texture2D(uCloudMap, vec2(u, v)).a;
        if (cloudAlpha < 0.03) discard;

        float dayMask = smoothstep(-0.02, 0.24, ndl);
        float alpha = cloudAlpha * uShadowStrength * dayMask * uDayNight;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(0.01, 0.015, 0.03, clamp(alpha, 0.0, 0.56));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide
  });
}

/**
 * Zoom-Dependent Magnetospheric Polar Aurora Curtain Shader (557.7nm O green / 427.8nm N2 violet
 * on terrestrial worlds; H2 UV-cyan/magenta on Gas & Ice Giants). Smoothly fades in only on close-up!
 */
export function createPolarAuroraMaterial(colorA: number, colorB: number, baseIntensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColorA: { value: new THREE.Color(colorA) },
      uColorB: { value: new THREE.Color(colorB) },
      uTime: { value: 0 },
      uCloseUp: { value: 0 },
      uIntensity: { value: baseIntensity }
    },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float ang = uv.x * 6.2831853;
        float h = clamp(uv.y, 0.0, 1.0);
        // Subtle 3D geomagnetic ribbon sway rising vertically along dipole field lines
        float sway = (0.045 * sin(ang * 3.0 - uTime * 0.65) + 0.025 * cos(ang * 5.0 + uTime * 0.42)) * h;
        p.xz *= (1.0 + sway);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uTime;
      uniform float uCloseUp;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        if (uCloseUp < 0.01) discard;
        float ang = vUv.x * 6.2831853;
        float h = clamp(vUv.y, 0.0, 1.0);

        // Multi-curtain folded geomagnetic substorm ribbons & razor-sharp vertical field-line striations (ISS view)
        float fold = sin(ang * 3.0 - uTime * 0.55) * 1.8 + cos(ang * 5.0 + uTime * 0.35) * 0.9;
        float curtainA = pow(0.5 + 0.5 * sin(ang * 6.0 + fold + uTime * 1.15), 2.1);
        float curtainB = pow(0.5 + 0.5 * sin(ang * 13.0 - fold * 0.7 - uTime * 1.95), 2.6);
        float striations = 0.55 + 0.45 * pow(0.5 + 0.5 * sin(ang * 42.0 + fold * 2.4 + uTime * 2.8), 2.0);
        float rays = (curtainA * 0.62 + curtainB * 0.48) * striations;

        // Sharp intense 557.7 nm lower emission boundary, tall wispy 630 nm upper-altitude curtain fade
        float lowerRim = exp(-pow((h - 0.13) / 0.065, 2.0)) * 0.65;
        float vert = (smoothstep(0.0, 0.14, h) * exp(-h * 2.15) + lowerRim) * (1.0 - smoothstep(0.72, 1.0, h));
        float alpha = rays * vert * uIntensity * uCloseUp;
        if (alpha < 0.005) discard;

        // 3-stop spectral altitude transition: bright emerald/cyan base -> vivid mid -> crimson-violet upper veil
        vec3 col = h < 0.42
          ? mix(uColorA * 1.18, mix(uColorA, uColorB, 0.45), h / 0.42)
          : mix(mix(uColorA, uColorB, 0.45), uColorB * vec3(1.15, 0.85, 1.12), (h - 0.42) / 0.58);
        gl_FragColor = vec4(col * (1.28 + lowerRim * 0.55), clamp(alpha, 0.0, 0.88));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * Hot-Jupiter Photoevaporation Comet Tail Shader: ionized atmospheric escape plume streaming
 * radially away from the host star on ultra-hot gas giants (T >= 1250 K).
 */
export function createPhotoevapTailMaterial(tempK: number): THREE.ShaderMaterial {
  const isBlazing = tempK >= 1800;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCloseUp: { value: 0.4 },
      uCoreCol: { value: new THREE.Color(isBlazing ? 0xfdba74 : 0x7dd3fc) },
      uTailCol: { value: new THREE.Color(isBlazing ? 0xef4444 : 0x6366f1) }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uCloseUp;
      uniform vec3 uCoreCol;
      uniform vec3 uTailCol;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        float h = clamp(vUv.y, 0.0, 1.0);
        float theta = vUv.x * 6.2831853;
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewDirW)));
        float soft = pow(clamp(ndv, 0.0, 1.0), 1.5);

        float stream = 0.62 + 0.38 * sin(theta * 3.0 + h * 7.0 - uTime * 2.2);
        float fade = smoothstep(0.0, 0.14, h) * exp(-h * 2.4) * (1.0 - smoothstep(0.65, 1.0, h));
        float alpha = soft * stream * fade * (0.22 + 0.36 * uCloseUp);
        if (alpha < 0.004) discard;

        vec3 col = mix(uCoreCol, uTailCol, smoothstep(0.08, 0.78, h));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.65));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
}

/**
 * True Galactic-Coordinate Milky Way Skybox Shader.
 * Uses the system's real (X, Y, Z) coordinates relative to Sagittarius A* (25.2, -20.9, 25900 ly)
 * to orient the dusty galactic band, dark Great Rift molecular lanes, and warm Core bulge in the true sky!
 */
export function createMilkyWaySkyboxMaterial(
  coreDir: THREE.Vector3,
  galUp: THREE.Vector3,
  coreProx: number,
  noise3D: THREE.Data3DTexture,
  boost = 1.45
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uNoise3D: { value: noise3D },
      uCoreDir: { value: coreDir.clone().normalize() },
      uGalUp: { value: galUp.clone().normalize() },
      uCoreProx: { value: coreProx },
      uBoost: { value: boost }
    },
    vertexShader: `
      out vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // Pin skybox strictly inside the far clip plane (8 float32 ULPs below 1.0) so extreme TRUE 1:1
        // near/far ratios (0.005 / 500,000) can NEVER far-clip or depth-reject individual skybox quads!
        clipPos.z = clipPos.w * 0.999999;
        gl_Position = clipPos;
      }
    `,
    fragmentShader: `
      precision highp float;
      precision highp sampler3D;

      uniform sampler3D uNoise3D;
      uniform vec3 uCoreDir;
      uniform vec3 uGalUp;
      uniform float uCoreProx;
      uniform float uBoost;
      in vec3 vDir;
      out vec4 fragColor;

      void main() {
        vec3 d = normalize(vDir);
        float lat = dot(d, uGalUp);
        float absLat = abs(lat);

        // Multi-scale 3D hardware noise for realistic Milky Way star clouds, dust rifts & unresolved core speckle
        float nLarge = texture(uNoise3D, d * 0.55 + vec3(0.21, 0.37, 0.14)).r;
        float nFine  = texture(uNoise3D, d * 1.55 + vec3(0.63, 0.18, 0.49)).g;
        float nMicro = texture(uNoise3D, d * 3.85 + vec3(0.11, 0.77, 0.31)).b;
        float bandWidth = 0.145 + nLarge * 0.075;
        float band = exp(-pow(absLat / bandWidth, 1.75));
        float wideGlow = exp(-pow(absLat / 0.34, 1.6)) * 0.28;

        // Dark Great Rift molecular dust lanes carving dramatic high-contrast rifts across the bright midplane
        float riftCenter = (nLarge - 0.5) * 0.085 + (nFine - 0.5) * 0.028;
        float riftMask = exp(-pow((lat + riftCenter) / 0.044, 2.0));
        float riftBranch = exp(-pow((lat - 0.055 + (nFine - 0.5) * 0.04) / 0.026, 2.0)) * 0.55;
        float dustAbsorb = clamp((riftMask + riftBranch) * smoothstep(0.32, 0.70, nFine * 0.65 + nMicro * 0.35) * 0.86, 0.0, 0.88);

        // Warm golden-cream Galactic Core bulge & Norma/Scutum inner star clouds centered on Sagittarius A*
        float coreDot = max(0.0, dot(d, uCoreDir));
        float coreBulge = pow(coreDot, 5.2) * exp(-pow(absLat / 0.22, 1.9)) * (0.34 + uCoreProx * 0.52);
        float coreHalo  = pow(coreDot, 2.0) * (band + wideGlow * 0.45) * (0.24 + uCoreProx * 0.34);
        float starCloud = (0.42 + nLarge * 0.55) * (0.65 + nMicro * 0.60);

        vec3 armCol  = mix(vec3(0.08, 0.12, 0.22), vec3(0.24, 0.23, 0.29), nFine);
        vec3 warmArm = vec3(0.46, 0.33, 0.21);
        vec3 coreCol = vec3(0.76, 0.56, 0.35);

        vec3 col =
          mix(armCol, warmArm, clamp(pow(coreDot, 1.5) * 0.72 + nLarge * 0.22, 0.0, 1.0)) * (band * starCloud + wideGlow * 0.25) +
          coreCol * (coreBulge * 0.65 + coreHalo * 0.36);
        col *= (1.0 - dustAbsorb);

        // Photographic highlight shoulder: keeps golden dust & dark Great Rift rich and moody without ever clipping white!
        col = col * 0.48 * uBoost;
        col = col / (1.0 + col * 1.45);
        float lum = max(col.r, max(col.g, col.b));
        if (lum < 0.002) discard;
        fragColor = vec4(col, clamp(lum * 1.55, 0.0, 0.76));
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
}

/**
 * Injects true astrophysical planetary photometry into Three.js MeshStandardMaterial:
 * - Mode 1: Lommel-Seeliger + Hapke opposition backscatter for dusty airless moons & icy regolith
 * - Mode 2: Minnaert limb-darkening (Cassini / Juno volume shading) for Gas/Water Giants & dense cloud shrouds
 */
export function applyPlanetaryPhotometry(
  mat: THREE.MeshStandardMaterial,
  mode: 'standard' | 'lommel_seeliger' | 'minnaert',
  param: number
): void {
  if (mode === 'standard') return;
  const modeVal = mode === 'lommel_seeliger' ? 1.0 : 2.0;
  mat.userData.uPhotoMode = { value: modeVal };
  mat.userData.uPhotoParam = { value: param };
  mat.customProgramCacheKey = () => 'cepheus_planetary_photometry_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoMode = mat.userData.uPhotoMode;
    shader.uniforms.uPhotoParam = mat.userData.uPhotoParam;
    shader.fragmentShader =
      `uniform float uPhotoMode;\nuniform float uPhotoParam;\n` +
      shader.fragmentShader.replace(
        'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
        `{
          float pDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
          float pDiff = dotNL;
          if ( uPhotoMode > 0.5 && uPhotoMode < 1.5 ) {
            // Lommel-Seeliger + Hapke opposition backscatter (real airless cratered regolith!)
            float ls = ( 2.0 * dotNL ) / max( 0.09, dotNL + pDotNV );
            float opp = pow( saturate( dot( directLight.direction, geometryViewDir ) ), 6.0 );
            pDiff = mix( dotNL, ls * ( 0.86 + 0.20 * opp ), uPhotoParam );
          } else if ( uPhotoMode >= 1.5 ) {
            // Minnaert limb-darkening (Cassini / Juno velvety gas-giant & cloud-deck spherical depth!)
            float minnaert = pow( max( 0.0001, dotNL ), uPhotoParam ) * pow( max( 0.04, pDotNV ), max( 0.0, uPhotoParam - 1.0 ) + 0.16 );
            pDiff = mix( dotNL, minnaert * 1.16, 0.72 );
          }
          reflectedLight.directDiffuse += ( pDiff * directLight.color ) * BRDF_Lambert( material.diffuseColor );
        }`
      );
  };
}

