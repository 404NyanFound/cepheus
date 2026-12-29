/**
 * Scientifically grounded mineralogical & periodic-table color palette for Elite: Dangerous
 * planetary ring hotspots (shared across 3D Orrery hotspot glows, Option B Blueprint plates,
 * and the Planet Scientific Dossier!).
 */
export interface MineralVisualSpec {
  /** Primary display hex color (e.g. "#ef4444") */
  hex: string;
  /** Numeric 24-bit RGB hex for Three.js materials */
  hexNum: number;
  /** Bright rim/highlight hex for 3D glowing ring edges & badge text */
  textHex: string;
  /** Numeric 24-bit RGB hex for Three.js rim highlights */
  rimHexNum: number;
  /** Translucent badge fill CSS color */
  fillRgba: string;
  /** Subtle badge border CSS color */
  borderRgba: string;
  /** Real chemical formula / elemental symbol */
  formula: string;
  /** Short scientific note (for tooltips) */
  note: string;
}

interface RawMineralDef {
  keys: string[];
  hex: string;
  textHex: string;
  formula: string;
  note: string;
}

const MINERAL_DEFS: RawMineralDef[] = [
  // Cryogenic / Fuel Isotopes
  { keys: ['tritium'], hex: '#22d3ee', textHex: '#a5f3fc', formula: '³H', note: 'Radioluminescent Cherenkov cyan · Fleet Carrier fuel' },
  { keys: ['lowtemperaturediamond', 'low temperature diamond', 'ltd'], hex: '#7dd3fc', textHex: '#e0f2fe', formula: 'C', note: 'Glacial crystalline diamond allotrope' },
  { keys: ['voidopal', 'opal'], hex: '#a855f7', textHex: '#e9d5ff', formula: 'SiO₂·nH₂O', note: 'Iridescent deep-space hydrous silica opal' },
  { keys: ['bromellite'], hex: '#e2e8f0', textHex: '#f8fafc', formula: 'BeO', note: 'Pure vitreous white beryllium oxide crystal' },
  { keys: ['liquidoxygen', 'liquid oxygen'], hex: '#38bdf8', textHex: '#bae6fd', formula: 'O₂(l)', note: 'Paramagnetic pale-blue cryogenic liquid oxygen' },
  { keys: ['methanolmonohydrate', 'methanol'], hex: '#67e8f9', textHex: '#cffafe', formula: 'CH₃OH·H₂O', note: 'Cryogenic icy clathrate crystal' },
  { keys: ['methaneclathrate', 'methane'], hex: '#0ea5e9', textHex: '#bae6fd', formula: 'CH₄·5.75H₂O', note: 'Frozen methane ice hydrate' },
  { keys: ['water'], hex: '#60a5fa', textHex: '#dbeafe', formula: 'H₂O', note: 'Crystalline water ice' },
  { keys: ['hydrogenperoxide', 'peroxide'], hex: '#93c5fd', textHex: '#eff6ff', formula: 'H₂O₂', note: 'Pale blue cryogenic oxidizer' },
  { keys: ['lithiumhydroxide', 'lithium'], hex: '#cbd5e1', textHex: '#f1f5f9', formula: 'LiOH', note: 'White hygroscopic alkali crystal' },

  // Rare Deep-Core Gemstones (real mineralogical crystal hues!)
  { keys: ['painite'], hex: '#ef4444', textHex: '#fca5a5', formula: 'CaZrAl₉O₁₅(BO₃)', note: 'Fiery Cr/V-bearing crimson-red borate gem' },
  { keys: ['benitoite'], hex: '#3b82f6', textHex: '#93c5fd', formula: 'BaTiSi₃O₉', note: 'Vibrant sapphire-blue UV-fluorescent silicate' },
  { keys: ['serendibite'], hex: '#14b8a6', textHex: '#5eead4', formula: 'Ca₂(Mg,Al)₆(Si,Al,B)₆O₂₀', note: 'Pleochroic blue-green teal borosilicate' },
  { keys: ['alexandrite'], hex: '#d946ef', textHex: '#f5d0fe', formula: 'BeAl₂O₄:Cr³⁺', note: 'Color-changing Cr³⁺ ruby-magenta chrysoberyl' },
  { keys: ['musgravite'], hex: '#84cc16', textHex: '#d9f99d', formula: 'Be(Mg,Fe,Zn)₂Al₆O₁₂', note: 'Rare olive-emerald oxide gemstone' },
  { keys: ['grandidierite'], hex: '#06b6d4', textHex: '#a5f3fc', formula: '(Mg,Fe)Al₃(BO₃)(SiO₄)O₂', note: 'Trichroic turquoise-cyan borosilicate' },
  { keys: ['monazite'], hex: '#f59e0b', textHex: '#fde68a', formula: '(Ce,La,Nd,Th)PO₄', note: 'Resinous honey-amber rare-earth phosphate' },
  { keys: ['rhodplumsite'], hex: '#94a3b8', textHex: '#e2e8f0', formula: 'Rh₃Pb₂S₂', note: 'Lustrous steel-silver rhodium-lead sulfide' },
  { keys: ['taaffeite'], hex: '#e879f9', textHex: '#fae8ff', formula: 'BeMgAl₄O₈', note: 'Rare mauve-lavender oxide gem' },
  { keys: ['jadeite'], hex: '#10b981', textHex: '#6ee7b7', formula: 'NaAlSi₂O₆', note: 'Imperial emerald-green pyroxene' },

  // Noble & Transition Metals (Periodic Table elemental luster!)
  { keys: ['platinum'], hex: '#e5e7eb', textHex: '#ffffff', formula: 'Pt', note: 'Bright silver-white noble platinum-group metal' },
  { keys: ['osmium'], hex: '#60a5fa', textHex: '#bfdbfe', formula: 'Os', note: 'Ultra-dense bluish-silver platinum-group metal' },
  { keys: ['palladium'], hex: '#cbd5e1', textHex: '#f8fafc', formula: 'Pd', note: 'Lustrous silvery-white transition metal' },
  { keys: ['gold'], hex: '#facc15', textHex: '#fef08a', formula: 'Au', note: 'Relativistic golden transition metal' },
  { keys: ['silver'], hex: '#d4d4d8', textHex: '#f4f4f5', formula: 'Ag', note: 'High-reflectivity elemental silver' },
  { keys: ['cobalt'], hex: '#2563eb', textHex: '#93c5fd', formula: 'Co', note: 'Deep cobalt-blue ferromagnetic metal' },
  { keys: ['copper'], hex: '#fb923c', textHex: '#fed7aa', formula: 'Cu', note: 'Reddish-orange ductile metal' },

  // Industrial Ores & Mineral Compounds
  { keys: ['uraninite'], hex: '#4ade80', textHex: '#bbf7d0', formula: 'UO₂', note: 'Uranium-bearing fluorescent green oxide ore' },
  { keys: ['lepidolite'], hex: '#c084fc', textHex: '#e9d5ff', formula: 'K(Li,Al)₃(Si,Al)₄O₁₀(F,OH)₂', note: 'Lilac-violet lithium mica' },
  { keys: ['bauxite'], hex: '#ea580c', textHex: '#fdba74', formula: 'AlOₓ(OH)₃₋₂ₓ', note: 'Iron-rich rust-orange aluminum ore' },
  { keys: ['rutile'], hex: '#dc2626', textHex: '#fca5a5', formula: 'TiO₂', note: 'Deep reddish-brown titanium dioxide' },
  { keys: ['indite'], hex: '#fb7185', textHex: '#fecdd3', formula: 'FeIn₂S₄', note: 'Rose-bronze iron-indium sulfide' },
  { keys: ['gallite'], hex: '#f97316', textHex: '#fed7aa', formula: 'CuGaS₂', note: 'Copper-gallium sulfide ore' },
  { keys: ['bertrandite'], hex: '#fde047', textHex: '#fef9c3', formula: 'Be₄Si₂O₇(OH)₂', note: 'Pale yellow-white beryllium silicate' },
  { keys: ['coltan'], hex: '#78716c', textHex: '#d6d3d1', formula: '(Fe,Mn)(Nb,Ta)₂O₆', note: 'Dark metallic niobium-tantalum ore' },
  { keys: ['samarium'], hex: '#fbbf24', textHex: '#fef3c7', formula: 'Sm', note: 'Silvery-yellow lanthanide metal' },
  { keys: ['praseodymium'], hex: '#a3e635', textHex: '#d9f99d', formula: 'Pr', note: 'Yellow-green lanthanide (Pr³⁺ salts)' }
];

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function buildSpec(hex: string, textHex: string, formula: string, note: string): MineralVisualSpec {
  const [r, g, b] = hexToRgbTuple(hex);
  return {
    hex,
    hexNum: parseInt(hex.replace('#', ''), 16),
    textHex,
    rimHexNum: parseInt(textHex.replace('#', ''), 16),
    fillRgba: `rgba(${r}, ${g}, ${b}, 0.20)`,
    borderRgba: `rgba(${r}, ${g}, ${b}, 0.68)`,
    formula,
    note
  };
}

const DEFAULT_SPEC = buildSpec('#fbbf24', '#fde68a', 'MIN', 'Planetary ring mineral hotspot');

/**
 * Resolves the scientific mineralogical / periodic-table color & formula for any Elite ring hotspot.
 */
export function getMineralVisualSpec(signalType?: string | null, localizedName?: string | null): MineralVisualSpec {
  const hay = `${signalType ?? ''} ${localizedName ?? ''}`.toLowerCase().replace(/[\s_-]+/g, '');
  const haySpaced = `${signalType ?? ''} ${localizedName ?? ''}`.toLowerCase();
  for (const def of MINERAL_DEFS) {
    for (const k of def.keys) {
      const kCompact = k.replace(/[\s_-]+/g, '');
      if (hay.includes(kCompact) || haySpaced.includes(k)) {
        return buildSpec(def.hex, def.textHex, def.formula, def.note);
      }
    }
  }
  return DEFAULT_SPEC;
}
