import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

export interface ShipModelManifestEntry {
  /** Filename inside /models/ships/ (e.g. "type10.glb" or "type10.stl") */
  file: string;
  /** Optional Euler rotation [rx, ry, rz] in degrees to orient nose toward +Z and dorsal top toward +Y */
  rotDeg?: [number, number, number];
  /** Optional scale multiplier after auto-normalizing max span to 2.28 units (default 1.0) */
  scale?: number;
  /** Optional hex hull color for untextured STL meshes (default "#4b5563" armored gunmetal) */
  color?: string;
  /** Optional custom stern plasma thruster coordinates [[x, y, z], ...] in normalized ship space (nose +Z, stern -Z) */
  thrusters?: [number, number, number][];
}

interface ShipModelManifest {
  ships?: Record<string, ShipModelManifestEntry>;
}

const TARGET_MAX_SPAN = 2.28;
const DEG2RAD = Math.PI / 180;

// Map Frontier's internal Loadout `Ship` identifiers to friendly model slugs
const SHIP_ALIASES: Record<string, string[]> = {
  type9_military: ['type10', 'type10_defender', 'type9_military'],
  type9: ['type9', 'type9_heavy'],
  type8: ['type8', 'type8_transporter'],
  type7: ['type7', 'type7_transporter'],
  type6: ['type6', 'type6_transporter'],
  anaconda: ['anaconda'],
  krait_light: ['krait_phantom', 'krait_light'],
  krait_mkii: ['krait_mkii', 'krait_mk2'],
  asp: ['asp_explorer', 'aspx', 'asp'],
  asp_scout: ['asp_scout'],
  diamondbackxl: ['dbx', 'diamondback_explorer', 'diamondbackxl'],
  diamondback: ['dbs', 'diamondback_scout', 'diamondback'],
  mandalay: ['mandalay'],
  python: ['python'],
  python_nx: ['python_mk2', 'python_nx'],
  cobramkiii: ['cobra_mk3', 'cobramkiii'],
  cobramkv: ['cobra_mk5', 'cobramkv'],
  dolphin: ['dolphin'],
  orca: ['orca'],
  belugaliner: ['beluga', 'belugaliner'],
  cutter: ['imperial_cutter', 'cutter'],
  federation_corvette: ['federal_corvette', 'corvette', 'federation_corvette'],
  imperial_courier: ['imperial_courier', 'courier'],
  imperial_clipper: ['imperial_clipper', 'clipper'],
  corsair: ['corsair'],
  panthermkii: ['panther_mk2', 'panthermkii']
};

let manifestPromise: Promise<ShipModelManifest | null> | null = null;
const modelTemplateCache = new Map<string, Promise<CachedShipTemplate | null>>();

interface CachedShipTemplate {
  hullRoot: THREE.Group;
  thrusterCoords: [number, number, number][];
}

function normalizeShipKey(rawShip?: string | null): string {
  return (rawShip ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function loadManifest(): Promise<ShipModelManifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetch('/models/ships/manifest.json', { cache: 'no-cache' })
      .then(async res => {
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('json')) return null;
        return (await res.json()) as ShipModelManifest;
      })
      .catch(() => null);
  }
  return manifestPromise;
}

async function urlExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    // Guard against HTML fallback responses
    if (ct.includes('text/html')) return false;
    return true;
  } catch {
    return false;
  }
}

async function resolveModelEntry(shipKey: string): Promise<ShipModelManifestEntry | null> {
  const manifest = await loadManifest();
  const candidates = SHIP_ALIASES[shipKey] ? [...SHIP_ALIASES[shipKey]] : shipKey ? [shipKey] : [];
  if (shipKey && !candidates.includes(shipKey)) candidates.push(shipKey);
  if (!candidates.includes('default')) candidates.push('default');

  // 1) Check manifest.json entries first (supports custom rotation, color, scale & thrusters!)
  if (manifest?.ships) {
    for (const key of candidates) {
      const entry = manifest.ships[key];
      if (entry && entry.file) {
        const cleanFile = entry.file.replace(/^\/+/, '');
        if (await urlExists(`/models/ships/${cleanFile}`)) {
          return { ...entry, file: cleanFile };
        }
      }
    }
  }

  // 2) Auto-discover drop-in <slug>.glb / <slug>.stl files without needing manifest edits!
  for (const slug of candidates) {
    for (const ext of ['glb', 'gltf', 'stl']) {
      const file = `${slug}.${ext}`;
      if (await urlExists(`/models/ships/${file}`)) {
        // Community STL exports from Blender/Thingiverse are usually Z-up; default -90° X converts Z-up -> Y-up
        return {
          file,
          rotDeg: ext === 'stl' ? [-90, 0, 0] : [0, 0, 0]
        };
      }
    }
  }

  return null;
}

function paintProceduralShipLivery(geo: THREE.BufferGeometry, baseHex: string | undefined, accentHex: number): void {
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  if (!posAttr || !normAttr) return;

  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const minY = bb.min.y;
  const maxY = bb.max.y;
  const minZ = bb.min.z;
  const maxZ = bb.max.z;
  const hSpan = Math.max(0.01, maxY - minY);

  const baseCol = new THREE.Color(baseHex ?? '#454f60');
  const dorsalCol = baseCol.clone().multiplyScalar(1.22);
  const flankCol = baseCol.clone().multiplyScalar(0.88);
  const bellyCol = baseCol.clone().multiplyScalar(0.52);
  const sternCol = new THREE.Color(0x161b24);
  const whiteCol = new THREE.Color(0xd8dde6);
  const accentCol = new THREE.Color(accentHex);
  const canopyCol = new THREE.Color(0x38bdf8);

  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);
    const ax = Math.abs(x);

    // 1) Base aerospace armor shading by surface orientation (dorsal titanium / flank gunmetal / dark belly)
    if (ny > 0.35) {
      c.copy(dorsalCol);
    } else if (ny < -0.35) {
      c.copy(bellyCol);
    } else {
      c.copy(flankCol);
    }

    // Subtle procedural armor-plate panel seam contrast (deterministic quantized hull tiles)
    const tileHash = ((Math.floor((x + 4) * 6.5) * 37) ^ (Math.floor((z + 4) * 5.5) * 17) ^ (Math.floor((y + 2) * 8.0) * 13)) & 7;
    const panelShade = 0.93 + (tileHash / 7) * 0.14;
    c.multiplyScalar(panelShade);

    // 2) Lakon forward glass cockpit canopy glow (recessed center prow facing forward)
    const isCanopy = ax < 0.21 && z > maxZ - 0.27 && y > minY + hSpan * 0.22 && y < minY + hSpan * 0.68 && nz > 0.26;
    if (isCanopy) {
      c.copy(canopyCol);
    } else if (z < minZ + 0.085 && y < maxY - hSpan * 0.26) {
      // 3) Heat-scorched dark titanium stern thruster bulkhead
      c.copy(sternCol);
    } else if (y > maxY - hSpan * 0.16 && z < -0.30) {
      // 4) Iconic high rear Defender Spoiler wing (gunmetal + theme-accent trailing edge trim!)
      if (z < minZ + 0.26 || ax > 0.88) {
        c.copy(accentCol);
      } else {
        c.copy(dorsalCol).multiplyScalar(0.95);
      }
    } else if (ny > 0.42) {
      // 5) Crisp C.E.P.H.E.U.S. dorsal racing livery stripes & Lakon white utility deck contrast
      if (ax < 0.095 && z > -0.78 && z < maxZ - 0.22) {
        c.copy(accentCol);
      } else if (ax >= 0.095 && ax < 0.24 && z > -0.58 && z < 0.42) {
        c.copy(whiteCol).multiplyScalar(panelShade);
      } else if (ax > 0.64 && ax < 0.78 && z > -0.68 && z < 0.28) {
        c.copy(accentCol);
      }
    }

    colors[i * 3] = Math.min(1, c.r);
    colors[i * 3 + 1] = Math.min(1, c.g);
    colors[i * 3 + 2] = Math.min(1, c.b);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

async function loadModelTemplate(entry: ShipModelManifestEntry, accentHex: number): Promise<CachedShipTemplate | null> {
  const url = `/models/ships/${entry.file}`;
  const lower = entry.file.toLowerCase();

  try {
    let hullRoot: THREE.Group;

    if (lower.endsWith('.stl')) {
      const loader = new STLLoader();
      const geo = await loader.loadAsync(url);

      // Bake manifest rotation, centering & normalization straight into the STL geometry so
      // procedural 3D aerospace livery painting aligns to exact nose (+Z) / dorsal (+Y) coordinates!
      if (entry.rotDeg) {
        const euler = new THREE.Euler(
          entry.rotDeg[0] * DEG2RAD,
          entry.rotDeg[1] * DEG2RAD,
          entry.rotDeg[2] * DEG2RAD,
          'XYZ'
        );
        geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(euler));
      }
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      bb.getSize(size);
      bb.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 1e-5);
      const normScale = (TARGET_MAX_SPAN / maxDim) * (entry.scale ?? 1.0);
      geo.translate(-center.x, -center.y, -center.z);
      geo.scale(normScale, normScale, normScale);
      geo.computeVertexNormals();

      paintProceduralShipLivery(geo, entry.color, accentHex);

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.38,
        metalness: 0.66,
        emissive: new THREE.Color(0x0d1522),
        emissiveIntensity: 0.55
      });
      hullRoot = new THREE.Group();
      hullRoot.add(new THREE.Mesh(geo, mat));
      hullRoot.updateMatrixWorld(true);
    } else {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      const inner = new THREE.Group();
      inner.add(gltf.scene);
      if (entry.rotDeg) {
        inner.rotation.set(
          entry.rotDeg[0] * DEG2RAD,
          entry.rotDeg[1] * DEG2RAD,
          entry.rotDeg[2] * DEG2RAD
        );
      }
      inner.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(inner);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 1e-5);
      const normScale = (TARGET_MAX_SPAN / maxDim) * (entry.scale ?? 1.0);

      hullRoot = new THREE.Group();
      inner.position.set(-center.x * normScale, -center.y * normScale, -center.z * normScale);
      inner.scale.setScalar(normScale);
      hullRoot.add(inner);
      hullRoot.updateMatrixWorld(true);
    }

    // Determine stern thruster nozzle coordinates (from manifest or auto-placed on stern -Z face!)
    let thrusterCoords: [number, number, number][];
    if (entry.thrusters && entry.thrusters.length > 0) {
      thrusterCoords = entry.thrusters;
    } else {
      const normBox = new THREE.Box3().setFromObject(hullRoot);
      const normSize = new THREE.Vector3();
      normBox.getSize(normSize);
      const sternZ = normBox.min.z;
      const spreadX = Math.max(0.14, normSize.x * 0.19);
      thrusterCoords = [
        [-spreadX, 0, sternZ],
        [spreadX, 0, sternZ]
      ];
    }

    return { hullRoot, thrusterCoords };
  } catch {
    return null;
  }
}

/**
 * Asynchronously loads a custom 3D ship model (.glb / .gltf / .stl) for the CMDR's active ship
 * from `/models/ships/` (cached per ship type!) and attaches animated supercruise plasma thruster plumes.
 * Returns `null` cleanly if no custom model is installed, keeping the built-in procedural mesh active.
 */
export async function loadCustomShipModel(
  rawShipId: string | null | undefined,
  accentHex: number,
  options?: { unlit?: boolean }
): Promise<{ group: THREE.Group; plumes: THREE.Mesh[]; thrusterCoords: [number, number, number][] } | null> {
  const shipKey = normalizeShipKey(rawShipId) || 'type9_military';
  const cacheKey = `${shipKey}:${accentHex}`;
  let promise = modelTemplateCache.get(cacheKey);
  if (!promise) {
    promise = (async () => {
      const entry = await resolveModelEntry(shipKey);
      if (!entry) return null;
      return loadModelTemplate(entry, accentHex);
    })();
    modelTemplateCache.set(cacheKey, promise);
  }

  const tpl = await promise;
  if (!tpl) return null;

  const group = new THREE.Group();
  const hullClone = tpl.hullRoot.clone(true);
  if (options?.unlit) {
    // Convert standard lit hull materials into vivid unlit materials for lightless scenes (e.g. GalaxyMap3D)
    hullClone.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        const hasVertCol = !!obj.geometry?.getAttribute('color');
        const prev = obj.material as THREE.MeshStandardMaterial | undefined;
        obj.material = new THREE.MeshBasicMaterial({
          vertexColors: hasVertCol,
          color: hasVertCol ? 0xffffff : (prev?.color ? prev.color.clone() : 0x626c7d),
          map: prev?.map ?? null
        });
      }
    });
  }
  group.add(hullClone);

  // Soft additive glowing supercruise plasma exhaust shader (white-hot nozzle core -> electric cyan fade!)
  const plumeMat = new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(0xe0f2fe) },
      uOuterColor: { value: new THREE.Color(0x22d3ee) }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uOuterColor;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // ConeGeometry uv.y: 0.0 at base (nozzle), 1.0 at pointed exhaust tip
        float h = clamp(vUv.y, 0.0, 1.0);
        float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.15);
        float axialFade = pow(1.0 - h, 1.45) * smoothstep(0.0, 0.08, h);
        vec3 col = mix(uCoreColor, uOuterColor, smoothstep(0.05, 0.58, h));
        float alpha = clamp(axialFade * (0.35 + 0.65 * fresnel) * 1.15, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });

  const nozzleCoreMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const plumeScale = tpl.thrusterCoords.length >= 6 ? 0.80 : 1.0;

  const plumes: THREE.Mesh[] = [];
  for (const [tx, ty, tz] of tpl.thrusterCoords) {
    // Glowing white-cyan plasma core seated flush inside each circular engine bell throat
    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.038 * plumeScale, 16), nozzleCoreMat);
    coreDisc.rotation.y = Math.PI;
    coreDisc.position.set(tx, ty, tz - 0.004);
    coreDisc.renderOrder = 11;
    group.add(coreDisc);

    // Tip points aft (-Z) with base seated dead-center inside the stern thruster bell!
    const plumeGeo = new THREE.ConeGeometry(0.052 * plumeScale, 0.44 * plumeScale, 16, 1, true);
    plumeGeo.rotateX(-Math.PI / 2);
    plumeGeo.translate(0, 0, -0.21 * plumeScale);
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(tx, ty, tz + 0.006);
    plume.renderOrder = 10;
    group.add(plume);
    plumes.push(plume);
  }

  return { group, plumes, thrusterCoords: tpl.thrusterCoords };
}
