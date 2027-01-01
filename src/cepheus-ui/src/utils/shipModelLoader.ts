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

interface ShipLandmarks {
  isType10: boolean;
  halfX: number;
  halfY: number;
  halfZ: number;
  portWingtip: [number, number, number];
  starboardWingtip: [number, number, number];
  dorsalDecalPos: [number, number, number];
  dorsalDecalSize: [number, number];
}

interface CachedShipTemplate {
  hullRoot: THREE.Group;
  thrusterCoords: [number, number, number][];
  landmarks: ShipLandmarks;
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

interface ShipPbrAtlas {
  colorMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const cachedShipAtlasMap = new Map<string, ShipPbrAtlas>();

/**
 * Generates a razor-sharp 2048×2048 3-zone PBR texture atlas (Color, Emissive, Bump, Roughness)
 * tailored to the Type-10 Defender's exact STL geometry and C.E.P.H.E.U.S. tactical livery:
 * - Zone 1 (v = 0.28..0.98): Top-Down Dorsal Deck Blueprint (obsidian armor, razor-sharp theme stripes,
 *   Lakon white shoulder panels, 6 glowing amber dorsal vent slats, symmetrical ship ID stencils, spoiler trim).
 * - Zone 2 (u = 0.02..0.48, v = 0.02..0.24): Flank & Ventral Stealth Armor plating with crisp panel seams.
 * - Zone 3 (u = 0.52..0.98, v = 0.02..0.24): Lakon Geodesic Cockpit Canopy (dark glossy glass + dark struts + subtle warm bridge glow).
 */
function getShipPbrAtlas(accentHex: number, shipIdent: string, isType10 = false): ShipPbrAtlas {
  const cleanIdent = (shipIdent || 'EXV-84').trim().toUpperCase().slice(0, 12);
  const key = `${accentHex}:${cleanIdent}:${isType10 ? 't10' : 'std'}`;
  const existing = cachedShipAtlasMap.get(key);
  if (existing) return existing;

  const S = 2048;
  const makeCanvas = () => {
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    return c;
  };

  const colC = makeCanvas();
  const emiC = makeCanvas();
  const bmpC = makeCanvas();
  const rghC = makeCanvas();

  const cCtx = colC.getContext('2d')!;
  const eCtx = emiC.getContext('2d')!;
  const bCtx = bmpC.getContext('2d')!;
  const rCtx = rghC.getContext('2d')!;

  const accentHexStr = `#${new THREE.Color(accentHex).getHexString()}`;
  const accentDark = `#${new THREE.Color(accentHex).multiplyScalar(0.58).getHexString()}`;

  // Base fill across entire atlas
  cCtx.fillStyle = '#1b212d';
  cCtx.fillRect(0, 0, S, S);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#787878'; // ~0.47 satin aerospace paint
  rCtx.fillRect(0, 0, S, S);

  // Helper: map normalized ship (x in [-1.15..1.15], z in [-1.01..1.01]) -> Zone 1 pixel coords
  // Note: Three.js flipY=true maps uv.y=1 -> py=0 (top of canvas), uv.y=0 -> py=S (bottom)
  const dx = (x: number) => (0.02 + ((x + 1.15) / 2.30) * 0.96) * S;
  const dz = (z: number) => (1.0 - (0.28 + ((z + 1.01) / 2.02) * 0.70)) * S;
  const dRect = (
    ctx: CanvasRenderingContext2D,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    fill: string
  ) => {
    const px0 = Math.min(dx(x0), dx(x1));
    const px1 = Math.max(dx(x0), dx(x1));
    const py0 = Math.min(dz(z0), dz(z1));
    const py1 = Math.max(dz(z0), dz(z1));
    ctx.fillStyle = fill;
    ctx.fillRect(px0, py0, px1 - px0, py1 - py0);
  };

  let seed = 4049981;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  // =========================================================================
  // ZONE 1: DORSAL HULL BLUEPRINT (py = 41..1475)
  // =========================================================================
  const z1Top = Math.round((1 - 0.98) * S);
  const z1Bot = Math.round((1 - 0.28) * S);
  const z1H = z1Bot - z1Top;

  // Brushed directional metallic grain along Z
  for (let i = 0; i < 2400; i++) {
    const px = rand() * S;
    const py = z1Top + rand() * z1H;
    const len = 24 + rand() * 120;
    const v = 114 + Math.floor(rand() * 28);
    bCtx.fillStyle = `rgba(${v},${v},${v},0.20)`;
    bCtx.fillRect(px, py, 1.5, len);
    const rv = 94 + Math.floor(rand() * 44);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.22)`;
    rCtx.fillRect(px, py, 2, len);
  }

  // Symmetrical stealth obsidian armor plate grid (clean mirrored aerospace paneling!)
  const halfCols = 9;
  const zRows = 12;
  const cellW = (0.48 * S) / halfCols;
  const cellH = z1H / zRows;
  for (let gx = 0; gx < halfCols; gx++) {
    for (let gy = 0; gy < zRows; gy++) {
      const shade = 24 + Math.floor(rand() * 14);
      const bVal = 118 + Math.floor(rand() * 20);
      const rVal = 96 + Math.floor(rand() * 44);
      const py = z1Top + gy * cellH;
      for (const side of [-1, 1]) {
        const px = side > 0 ? S * 0.5 + gx * cellW : S * 0.5 - (gx + 1) * cellW;
        cCtx.fillStyle = `rgb(${shade},${shade + 6},${shade + 15})`;
        cCtx.fillRect(px + 2, py + 2, cellW - 4, cellH - 4);
        bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bCtx.fillRect(px + 2, py + 2, cellW - 4, cellH - 4);
        rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rCtx.fillRect(px + 2, py + 2, cellW - 4, cellH - 4);

        // Crisp recessed armor seam
        cCtx.strokeStyle = '#0c1018';
        cCtx.lineWidth = 2.5;
        cCtx.strokeRect(px + 1, py + 1, cellW - 2, cellH - 2);
        bCtx.strokeStyle = '#222222';
        bCtx.lineWidth = 3;
        bCtx.strokeRect(px + 1, py + 1, cellW - 2, cellH - 2);
        bCtx.strokeStyle = '#a4a4a4';
        bCtx.lineWidth = 1;
        bCtx.strokeRect(px + 4, py + 4, cellW - 8, cellH - 8);
        rCtx.strokeStyle = '#c8c8c8';
        rCtx.lineWidth = 3;
        rCtx.strokeRect(px + 1, py + 1, cellW - 2, cellH - 2);
      }
    }
  }

  // Dark recessed central mechanical spine & forward nose brow intake
  dRect(cCtx, -0.14, -0.78, 0.14, 0.86, '#141923');
  dRect(cCtx, -0.16, 0.72, 0.16, 0.88, '#0e131c'); // Upper nose armored intake brow (NOT gold!)
  dRect(bCtx, -0.15, 0.73, 0.15, 0.85, '#303030');

  // Crisp C.E.P.H.E.U.S. Tactical White shoulder armor panels flanking the central spine
  for (const s of [-1, 1]) {
    dRect(cCtx, s * 0.135, -0.54, s * 0.27, 0.50, '#d8e0ec');
    dRect(rCtx, s * 0.135, -0.54, s * 0.27, 0.50, '#626262'); // Satin painted ceramic-white
    // Subtle dark panel divider lines on white shoulders
    for (const zLine of [-0.30, -0.05, 0.22]) {
      dRect(cCtx, s * 0.135, zLine - 0.008, s * 0.27, zLine + 0.008, '#1a202c');
      dRect(bCtx, s * 0.135, zLine - 0.008, s * 0.27, zLine + 0.008, '#202020');
    }
  }

  // Razor-sharp C.E.P.H.E.U.S. Theme Accent twin centerline racing stripes (bow -> aft deck)
  for (const s of [-1, 1]) {
    dRect(cCtx, s * 0.026, -0.58, s * 0.088, 0.71, accentHexStr);
    dRect(rCtx, s * 0.026, -0.58, s * 0.088, 0.71, '#585858');
  }

  // Swept geometric C.E.P.H.E.U.S. Accent wing chevrons & leading-edge stripes (razor-clean vector polygons!)
  for (const s of [-1, 1]) {
    // Primary swept crimson/theme wing chevron stripe
    cCtx.fillStyle = accentHexStr;
    cCtx.beginPath();
    cCtx.moveTo(dx(s * 0.44), dz(0.62));
    cCtx.lineTo(dx(s * 0.56), dz(0.62));
    cCtx.lineTo(dx(s * 1.04), dz(0.02));
    cCtx.lineTo(dx(s * 1.04), dz(-0.18));
    cCtx.lineTo(dx(s * 0.44), dz(0.46));
    cCtx.closePath();
    cCtx.fill();

    // Secondary crisp white accent pinstripe parallel to chevron
    cCtx.fillStyle = '#dce4f0';
    cCtx.beginPath();
    cCtx.moveTo(dx(s * 0.58), dz(0.58));
    cCtx.lineTo(dx(s * 0.62), dz(0.58));
    cCtx.lineTo(dx(s * 1.07), dz(0.01));
    cCtx.lineTo(dx(s * 1.07), dz(-0.04));
    cCtx.closePath();
    cCtx.fill();

    // Outer wingtip bold accent cap
    dRect(cCtx, s * 1.01, -0.44, s * 1.15, -0.06, accentDark);
    dRect(cCtx, s * 1.05, -0.40, s * 1.15, -0.10, accentHexStr);

    // Forward armor cheek prong accent tip (inner headlight pod hood)
    dRect(cCtx, s * 0.34, 0.72, s * 0.48, 0.91, '#222a38');
    dRect(cCtx, s * 0.35, 0.85, s * 0.47, 0.92, accentHexStr);
  }

  // Authentic Type-10 Defender specific dorsal vents, strip lights & rear spoiler trim
  if (isType10) {
    dRect(cCtx, -0.11, -0.46, 0.11, -0.32, '#10141c');
    dRect(bCtx, -0.11, -0.46, 0.11, -0.32, '#242424');
    for (const s of [-1, 1]) {
      // Compact twin louvered glowing red-orange radiator vents right behind the square dorsal hatch
      dRect(cCtx, s * 0.035, -0.575, s * 0.135, -0.505, '#2b120e');
      dRect(bCtx, s * 0.035, -0.575, s * 0.135, -0.505, '#1e1e1e');
      for (let r = 0; r < 3; r++) {
        const zSlat = -0.518 - r * 0.020;
        dRect(cCtx, s * 0.042, zSlat - 0.006, s * 0.128, zSlat + 0.006, '#ff5a1f');
        dRect(eCtx, s * 0.042, zSlat - 0.005, s * 0.128, zSlat + 0.005, '#ff4d12');
      }

      // Twin symmetrical rows of 3 tiny recessed icy-white/blue spine-edge LEDs flanking the rear dorsal deck
      for (const zLed of [-0.22, -0.35, -0.48]) {
        dRect(cCtx, s * 0.205, zLed - 0.008, s * 0.224, zLed + 0.008, '#e0f2fe');
        dRect(eCtx, s * 0.207, zLed - 0.006, s * 0.222, zLed + 0.006, '#bae6fd');
      }

      // Authentic Type-10 Outer Wing-Crease Row of 5 Tiny Cool-White Square Strip Lights!
      for (const zWingLed of [-0.34, -0.24, -0.14, -0.04, 0.06]) {
        dRect(cCtx, s * 0.842, zWingLed - 0.010, s * 0.868, zWingLed + 0.010, '#e0f2fe');
        dRect(eCtx, s * 0.845, zWingLed - 0.008, s * 0.865, zWingLed + 0.008, '#cceeff');
      }

      // Subtle Mid-Wing Hex-Grate Twin Work Lights (matched from in-game close-ups!)
      dRect(cCtx, s * 0.54, -0.185, s * 0.556, -0.172, '#dbeafe');
      dRect(eCtx, s * 0.54, -0.185, s * 0.556, -0.172, '#bae6fd');
      dRect(cCtx, s * 0.575, -0.185, s * 0.591, -0.172, '#dbeafe');
      dRect(eCtx, s * 0.575, -0.185, s * 0.591, -0.172, '#bae6fd');

      dRect(cCtx, s * 0.675, -0.078, s * 0.692, -0.064, '#dbeafe');
      dRect(eCtx, s * 0.675, -0.078, s * 0.692, -0.064, '#bae6fd');
      dRect(cCtx, s * 0.675, -0.042, s * 0.692, -0.028, '#dbeafe');
      dRect(eCtx, s * 0.675, -0.042, s * 0.692, -0.028, '#bae6fd');
    }
  }

  // Symmetrical Ship ID Stencils (`EXV-84`) on the sloped inner wing shoulders (universal across all hulls!)
  for (const s of [-1, 1]) {
    cCtx.save();
    cCtx.translate(dx(s * 0.38), dz(0.06));
    cCtx.rotate(s > 0 ? Math.PI / 2 : -Math.PI / 2);
    cCtx.textAlign = 'center';
    cCtx.textBaseline = 'middle';
    cCtx.font = '800 46px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
    cCtx.fillStyle = '#e2e8f0';
    cCtx.fillText(cleanIdent, 0, 0);
    cCtx.restore();

    eCtx.save();
    eCtx.translate(dx(s * 0.38), dz(0.06));
    eCtx.rotate(s > 0 ? Math.PI / 2 : -Math.PI / 2);
    eCtx.textAlign = 'center';
    eCtx.textBaseline = 'middle';
    eCtx.font = '800 46px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
    eCtx.fillStyle = '#2a3548'; // Subtle floodlit dorsal stencil glow
    eCtx.fillText(cleanIdent, 0, 0);
    eCtx.restore();
  }

  // Iconic High Rear Defender Spoiler Blade (Type-10 only; other ships keep clean continuous aft livery!)
  if (isType10) {
    dRect(cCtx, -0.54, -0.99, 0.54, -0.63, '#1a202c');
    dRect(cCtx, -0.46, -0.68, 0.46, -0.63, '#dce4f0'); // Crisp white leading edge
    dRect(cCtx, -0.54, -0.99, 0.54, -0.90, accentHexStr); // Bold crimson trailing edge!
    for (const s of [-1, 1]) {
      dRect(cCtx, s * 0.44, -0.99, s * 0.54, -0.63, accentHexStr); // Crimson spoiler endplates
      // Authentic Type-10 glowing cool-white outer spoiler trailing-edge LED strips
      dRect(cCtx, s * 0.28, -0.985, s * 0.45, -0.945, '#f0f9ff');
      dRect(eCtx, s * 0.28, -0.985, s * 0.45, -0.945, '#e0f2fe');
    }
  }

  // =========================================================================
  // ZONE 2: FLANK & VENTRAL STEALTH ARMOR (u = 0.02..0.48, v = 0.02..0.24)
  // =========================================================================
  const z2X = Math.round(0.02 * S);
  const z2W = Math.round(0.46 * S);
  const z2Y = Math.round((1 - 0.24) * S);
  const z2H = Math.round(0.22 * S);

  cCtx.fillStyle = '#141923';
  cCtx.fillRect(z2X, z2Y, z2W, z2H);
  rCtx.fillStyle = '#848484';
  rCtx.fillRect(z2X, z2Y, z2W, z2H);

  // Horizontal flank armor rib seams & subtle C.E.P.H.E.U.S. accent trim pinstripe
  for (let i = 0; i < 6; i++) {
    const sy = z2Y + (i / 6) * z2H;
    cCtx.strokeStyle = '#0a0d14';
    cCtx.lineWidth = 3;
    cCtx.beginPath();
    cCtx.moveTo(z2X, sy);
    cCtx.lineTo(z2X + z2W, sy);
    cCtx.stroke();
    bCtx.strokeStyle = '#242424';
    bCtx.lineWidth = 3;
    bCtx.beginPath();
    bCtx.moveTo(z2X, sy);
    bCtx.lineTo(z2X + z2W, sy);
    bCtx.stroke();
  }
  for (let i = 0; i < 10; i++) {
    const sx = z2X + (i / 10) * z2W;
    cCtx.strokeStyle = '#0c1018';
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(sx, z2Y);
    cCtx.lineTo(sx, z2Y + z2H);
    cCtx.stroke();
    bCtx.strokeStyle = '#2c2c2c';
    bCtx.lineWidth = 2;
    bCtx.beginPath();
    bCtx.moveTo(sx, z2Y);
    bCtx.lineTo(sx, z2Y + z2H);
    bCtx.stroke();
  }
  // Sleek horizontal accent line along mid-flank
  cCtx.fillStyle = accentHexStr;
  cCtx.fillRect(z2X, z2Y + z2H * 0.46, z2W, 10);

  // =========================================================================
  // ZONE 3: LAKON GEODESIC COCKPIT CANOPY GLASS (u = 0.52..0.98, v = 0.02..0.24)
  // =========================================================================
  const z3X = Math.round(0.52 * S);
  const z3W = Math.round(0.46 * S);
  const z3Y = z2Y;
  const z3H = z2H;

  // Glossy dark-tinted Lakon cockpit glass (NOT a solid gold blob!)
  const glassGrad = cCtx.createLinearGradient(z3X, z3Y, z3X, z3Y + z3H);
  glassGrad.addColorStop(0, '#09111b');
  glassGrad.addColorStop(0.45, '#132234');
  glassGrad.addColorStop(1, '#080e16');
  cCtx.fillStyle = glassGrad;
  cCtx.fillRect(z3X, z3Y, z3W, z3H);

  // Mirror-gloss glass roughness (~0.10 -> #1a1a1a)
  rCtx.fillStyle = '#1c1c1c';
  rCtx.fillRect(z3X, z3Y, z3W, z3H);

  // Subtle warm interior Lakon bridge console glint strictly INSIDE the mid-lower dark glass panes
  const bridgeGlow = eCtx.createRadialGradient(
    z3X + z3W * 0.5,
    z3Y + z3H * 0.54,
    12,
    z3X + z3W * 0.5,
    z3Y + z3H * 0.54,
    z3W * 0.28
  );
  bridgeGlow.addColorStop(0, 'rgba(255, 200, 120, 0.26)');
  bridgeGlow.addColorStop(0.45, 'rgba(180, 130, 80, 0.10)');
  bridgeGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  eCtx.fillStyle = bridgeGlow;
  eCtx.fillRect(z3X, z3Y, z3W, z3H);

  // Heavy dark gunmetal geodesic Lakon canopy frame struts (occluding the interior glow!)
  const drawStrut = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    cCtx.strokeStyle = '#151a24';
    cCtx.lineWidth = w;
    cCtx.beginPath();
    cCtx.moveTo(x0, y0);
    cCtx.lineTo(x1, y1);
    cCtx.stroke();

    eCtx.strokeStyle = '#000000';
    eCtx.lineWidth = w + 4;
    eCtx.beginPath();
    eCtx.moveTo(x0, y0);
    eCtx.lineTo(x1, y1);
    eCtx.stroke();

    bCtx.strokeStyle = '#dcdcdc';
    bCtx.lineWidth = w;
    bCtx.beginPath();
    bCtx.moveTo(x0, y0);
    bCtx.lineTo(x1, y1);
    bCtx.stroke();

    rCtx.strokeStyle = '#909090';
    rCtx.lineWidth = w;
    rCtx.beginPath();
    rCtx.moveTo(x0, y0);
    rCtx.lineTo(x1, y1);
    rCtx.stroke();
  };

  // Horizontal upper & lower Lakon bridge deck bars + angled geodesic ribs
  drawStrut(z3X, z3Y + z3H * 0.30, z3X + z3W, z3Y + z3H * 0.30, 14);
  drawStrut(z3X, z3Y + z3H * 0.68, z3X + z3W, z3Y + z3H * 0.68, 16);
  for (const fx of [0.20, 0.40, 0.60, 0.80]) {
    drawStrut(z3X + z3W * fx, z3Y, z3X + z3W * (fx + (fx < 0.5 ? -0.06 : 0.06)), z3Y + z3H, 12);
  }

  const colorMap = new THREE.CanvasTexture(colC);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 8;

  const emissiveMap = new THREE.CanvasTexture(emiC);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bmpC);
  bumpMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(rghC);
  roughnessMap.anisotropy = 8;

  const atlas: ShipPbrAtlas = { colorMap, emissiveMap, bumpMap, roughnessMap };
  cachedShipAtlasMap.set(key, atlas);
  return atlas;
}

/**
 * Assigns clean per-triangle atlas UVs & gentle orientation shading onto ANY non-indexed STL mesh.
 * Normalizes Zone 1 (Dorsal Blueprint) and Zone 2 (Flank/Ventral Armor) dynamically to the mesh's
 * actual bounding box (halfX, halfY, halfZ) so C.E.P.H.E.U.S. livery stripes & armor panels scale
 * cleanly across ANY Elite Dangerous ship (Anaconda, Mandalay, Krait, AspX, DBX, Type-10, etc.)!
 */
function applyAtlasUvsAndShading(geo: THREE.BufferGeometry, isType10 = false): void {
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  if (!posAttr || !normAttr) return;

  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const halfX = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), 0.1) * 1.01;
  const halfY = Math.max(Math.abs(bb.min.y), Math.abs(bb.max.y), 0.05) * 1.02;
  const halfZ = Math.max(Math.abs(bb.min.z), Math.abs(bb.max.z), 0.1) * 1.01;

  const count = posAttr.count;
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3);

  const clamp01 = (v: number) => Math.max(0.0, Math.min(1.0, v));

  for (let i = 0; i + 2 < count; i += 3) {
    // Triangle centroid & average face normal
    const cx = (posAttr.getX(i) + posAttr.getX(i + 1) + posAttr.getX(i + 2)) / 3;
    const cy = (posAttr.getY(i) + posAttr.getY(i + 1) + posAttr.getY(i + 2)) / 3;
    const cz = (posAttr.getZ(i) + posAttr.getZ(i + 1) + posAttr.getZ(i + 2)) / 3;
    const fnx = (normAttr.getX(i) + normAttr.getX(i + 1) + normAttr.getX(i + 2)) / 3;
    const fny = (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3;
    const fnz = (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;

    // Exact central vertical Lakon glass canopy bubble (Type-10 calibrated!)
    const isCanopyTri =
      isType10 &&
      Math.abs(cx) < 0.115 &&
      cy > -0.215 &&
      cy < 0.035 &&
      cz > 0.855 &&
      fnz > 0.24;

    const isDorsalTri = !isCanopyTri && fny > 0.36;
    const isSternBulkhead = cz < -halfZ * 0.86 && cy < halfY * 0.50 && fnz < -0.35;

    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      const vx = posAttr.getX(vi);
      const vy = posAttr.getY(vi);
      const vz = posAttr.getZ(vi);

      let u = 0.25;
      let v = 0.13;
      let shade = 1.0;

      if (isCanopyTri) {
        // Zone 3: Lakon Geodesic Glass Canopy (u = 0.52..0.98, v = 0.02..0.24)
        u = 0.53 + clamp01((vx + 0.12) / 0.24) * 0.44;
        v = 0.03 + clamp01((vy + 0.215) / 0.255) * 0.20;
        shade = 1.0;
      } else if (isDorsalTri) {
        // Zone 1: Top-Down 2048px Dorsal Blueprint scaled dynamically to each ship's bounding box!
        u = 0.02 + clamp01((vx + halfX) / (2 * halfX)) * 0.96;
        v = 0.28 + clamp01((vz + halfZ) / (2 * halfZ)) * 0.70;
        shade = 1.02;
      } else {
        // Zone 2: Flank, Nose Armor & Ventral Stealth Plating scaled dynamically to bounding box!
        const absNx = Math.abs(fnx);
        const absNz = Math.abs(fnz);
        const horizCoord =
          absNx >= absNz ? clamp01((vz + halfZ) / (2 * halfZ)) : clamp01((vx + halfX) / (2 * halfX));
        const vertCoord = clamp01((vy + halfY) / (2 * halfY));
        u = 0.03 + horizCoord * 0.44;
        v = 0.03 + vertCoord * 0.20;
        shade = isSternBulkhead ? 0.58 : fny < -0.35 ? 0.62 : 0.88;
      }

      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = v;
      colors[vi * 3 + 0] = shade;
      colors[vi * 3 + 1] = shade;
      colors[vi * 3 + 2] = shade;
    }
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Probes any normalized ship hull (STL or GLB/GLTF) to extract exact multi-ship landmarks:
 * - Outermost Port (+X) and Starboard (-X) wingtip coordinates for flush aviation nav lights
 * - Flush dorsal deck position & scale for the vessel registry decal
 * - True stern bulkhead engine-block extents for accurate auto-thruster placement when not in manifest.json
 */
function probeShipGeometry(
  hullRoot: THREE.Group,
  isType10: boolean
): { landmarks: ShipLandmarks; autoThrusters: [number, number, number][] } {
  const box = new THREE.Box3().setFromObject(hullRoot);
  const size = new THREE.Vector3();
  box.getSize(size);
  const halfX = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), 0.1);
  const halfY = Math.max(Math.abs(box.min.y), Math.abs(box.max.y), 0.05);
  const halfZ = Math.max(Math.abs(box.min.z), Math.abs(box.max.z), 0.1);

  let portSumY = 0, portSumZ = 0, portN = 0;
  let stbdSumY = 0, stbdSumZ = 0, stbdN = 0;
  let dorsalMaxY = -Infinity;
  let sternMinY = Infinity, sternMaxY = -Infinity, sternMaxAbsX = 0;
  const v = new THREE.Vector3();

  hullRoot.updateMatrixWorld(true);
  hullRoot.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry?.getAttribute('position');
    if (!pos) return;
    const mat = obj.matrixWorld;
    // Stride large meshes lightly for instant <2ms probing while remaining accurate
    const step = pos.count > 120000 ? 3 : 1;
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      if (v.x > box.max.x - 0.03) {
        portSumY += v.y;
        portSumZ += v.z;
        portN++;
      } else if (v.x < box.min.x + 0.03) {
        stbdSumY += v.y;
        stbdSumZ += v.z;
        stbdN++;
      }
      if (Math.abs(v.x) < halfX * 0.24 && v.z > -halfZ * 0.55 && v.z < halfZ * 0.05) {
        if (v.y > dorsalMaxY) dorsalMaxY = v.y;
      }
      if (v.z < box.min.z + size.z * 0.10) {
        if (v.y < sternMinY) sternMinY = v.y;
        if (v.y > sternMaxY) sternMaxY = v.y;
        if (Math.abs(v.x) > sternMaxAbsX) sternMaxAbsX = Math.abs(v.x);
      }
    }
  });

  const portWingtip: [number, number, number] = isType10
    ? [1.138, 0.015, -0.265]
    : [box.max.x, portN > 0 ? portSumY / portN : 0, portN > 0 ? portSumZ / portN : -halfZ * 0.25];
  const starboardWingtip: [number, number, number] = isType10
    ? [-1.138, 0.015, -0.265]
    : [box.min.x, stbdN > 0 ? stbdSumY / stbdN : 0, stbdN > 0 ? stbdSumZ / stbdN : -halfZ * 0.25];

  const decalW = Math.min(0.64, Math.max(0.32, halfX * 0.52));
  const dorsalDecalPos: [number, number, number] = isType10
    ? [0, 0.279, -0.76]
    : [0, (Number.isFinite(dorsalMaxY) ? dorsalMaxY : box.max.y) + 0.006, -halfZ * 0.25];
  const dorsalDecalSize: [number, number] = isType10 ? [0.64, 0.175] : [decalW, decalW * 0.27];

  // Auto-thrusters seated cleanly inside the probed stern bulkhead engine block!
  const sternMidY = Number.isFinite(sternMinY) && Number.isFinite(sternMaxY)
    ? (sternMinY + sternMaxY) * 0.5
    : 0;
  const spreadX = Math.max(0.11, Math.min(halfX * 0.36, (sternMaxAbsX || halfX * 0.45) * 0.42));
  const autoThrusters: [number, number, number][] = [
    [-spreadX, sternMidY, box.min.z],
    [spreadX, sternMidY, box.min.z]
  ];

  return {
    landmarks: {
      isType10,
      halfX,
      halfY,
      halfZ,
      portWingtip,
      starboardWingtip,
      dorsalDecalPos,
      dorsalDecalSize
    },
    autoThrusters
  };
}

/**
 * Creates a crisp Star-Trek-style floodlit dorsal registry decal plane (`E.X.V. CEPHEID HORIZON / EXV-84`)
 * seated FLUSH atop the Type-10 Defender's flat center spoiler blade (Y = +0.279, Z = -0.76).
 */
function buildDorsalRegistryDecal(
  shipName: string,
  shipIdent: string,
  accentHex: number,
  landmarks: ShipLandmarks
): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 280;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  const hexStr = `#${new THREE.Color(accentHex).getHexString()}`;

  // Subtle floodlight illumination bloom on the spoiler blade surface
  const flood = ctx.createRadialGradient(512, 140, 20, 512, 140, 420);
  flood.addColorStop(0, 'rgba(226, 240, 255, 0.20)');
  flood.addColorStop(0.65, 'rgba(186, 220, 255, 0.06)');
  flood.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = flood;
  ctx.fillRect(0, 0, c.width, c.height);

  // Thin crisp aerospace registration framing rules
  ctx.strokeStyle = `${hexStr}cc`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(84, 38);
  ctx.lineTo(940, 38);
  ctx.moveTo(84, 242);
  ctx.lineTo(940, 242);
  ctx.stroke();

  // Vessel Name & Registry Code (bold crisp aerospace stencil!)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(220, 240, 255, 0.72)';
  ctx.shadowBlur = 12;
  ctx.font = '800 62px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#f4f8ff';
  const cleanName = (shipName || 'E.X.V. CEPHEID HORIZON').trim().toUpperCase().slice(0, 26);
  ctx.fillText(cleanName, 512, 108);

  ctx.shadowBlur = 8;
  ctx.font = '700 42px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
  ctx.fillStyle = '#cbd5e1';
  const cleanIdent = (shipIdent || 'EXV-84').trim().toUpperCase().slice(0, 14);
  ctx.fillText(`C.E.P.H.E.U.S.  //  ${cleanIdent}`, 512, 190);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  const geo = new THREE.PlaneGeometry(landmarks.dorsalDecalSize[0], landmarks.dorsalDecalSize[1]);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(
    landmarks.dorsalDecalPos[0],
    landmarks.dorsalDecalPos[1],
    landmarks.dorsalDecalPos[2]
  );
  mesh.renderOrder = 6;
  return mesh;
}

async function loadModelTemplate(
  entry: ShipModelManifestEntry,
  accentHex: number,
  shipIdent = 'EXV-84',
  shipKey = ''
): Promise<CachedShipTemplate | null> {
  const url = `/models/ships/${entry.file}`;
  const lower = entry.file.toLowerCase();
  const isType10 = shipKey === 'type9_military' || lower.includes('type10');

  try {
    let hullRoot: THREE.Group;

    if (lower.endsWith('.stl')) {
      const loader = new STLLoader();
      const geo = await loader.loadAsync(url);

      // Bake manifest rotation, centering & normalization straight into the STL geometry so
      // 2048px PBR atlas UV projection aligns to exact nose (+Z) / dorsal (+Y) coordinates!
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

      applyAtlasUvsAndShading(geo, isType10);

      const atlas = getShipPbrAtlas(accentHex, shipIdent, isType10);
      const mat = new THREE.MeshStandardMaterial({
        map: atlas.colorMap,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: atlas.emissiveMap,
        emissiveIntensity: 0.95,
        bumpMap: atlas.bumpMap,
        bumpScale: 0.014,
        roughnessMap: atlas.roughnessMap,
        roughness: 0.55,
        metalness: 0.72,
        vertexColors: true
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

    const { landmarks, autoThrusters } = probeShipGeometry(hullRoot, isType10);

    // Determine stern thruster nozzle coordinates (from manifest or auto-probed from actual stern bulkhead!)
    const thrusterCoords =
      entry.thrusters && entry.thrusters.length > 0 ? entry.thrusters : autoThrusters;

    return { hullRoot, thrusterCoords, landmarks };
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
  options?: { unlit?: boolean; shipName?: string; shipIdent?: string; includeNavLights?: boolean }
): Promise<{ group: THREE.Group; plumes: THREE.Mesh[]; thrusterCoords: [number, number, number][] } | null> {
  const shipKey = normalizeShipKey(rawShipId) || 'type9_military';
  const identKey = (options?.shipIdent ?? 'EXV-84').trim().toUpperCase();
  const cacheKey = `${shipKey}:${accentHex}:${identKey}`;
  let promise = modelTemplateCache.get(cacheKey);
  if (!promise) {
    promise = (async () => {
      const entry = await resolveModelEntry(shipKey);
      if (!entry) return null;
      return loadModelTemplate(entry, accentHex, identKey, shipKey);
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

  if (!options?.unlit && (options?.shipName || options?.shipIdent)) {
    group.add(
      buildDorsalRegistryDecal(
        options.shipName ?? 'E.X.V. CEPHEID HORIZON',
        options.shipIdent ?? 'EXV-84',
        accentHex,
        tpl.landmarks
      )
    );
  }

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

  // Soft radial-gradient plasma nozzle core texture (replaces flat white sticker circles!)
  const coreCanvas = document.createElement('canvas');
  coreCanvas.width = 64;
  coreCanvas.height = 64;
  const coreCtx = coreCanvas.getContext('2d')!;
  const coreGrad = coreCtx.createRadialGradient(32, 32, 3, 32, 32, 30);
  coreGrad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  coreGrad.addColorStop(0.45, 'rgba(186, 230, 253, 0.85)');
  coreGrad.addColorStop(0.78, 'rgba(34, 211, 238, 0.38)');
  coreGrad.addColorStop(1, 'rgba(34, 211, 238, 0.0)');
  coreCtx.fillStyle = coreGrad;
  coreCtx.fillRect(0, 0, 64, 64);
  const nozzleCoreTex = new THREE.CanvasTexture(coreCanvas);
  nozzleCoreTex.colorSpace = THREE.SRGBColorSpace;

  const nozzleCoreMat = new THREE.MeshBasicMaterial({
    map: nozzleCoreTex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const plumeScale = tpl.thrusterCoords.length >= 6 ? 0.80 : 1.0;

  const plumes: THREE.Mesh[] = [];
  for (const [tx, ty, tz] of tpl.thrusterCoords) {
    // Soft glowing white-cyan plasma core seated flush inside each circular engine bell throat
    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.034 * plumeScale, 20), nozzleCoreMat);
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
