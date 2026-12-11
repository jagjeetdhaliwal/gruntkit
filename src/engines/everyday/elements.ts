// The 118 chemical elements: names, symbols and standard atomic weights (IUPAC,
// abridged), with group, period, block, category and ground-state electron
// configuration worked out from the atomic number. Shared by element-lookup and
// the periodic table app.
import { ToolError, type Engine } from '../../registry.ts';

// "Symbol Name mass" in atomic-number order. A mass in brackets is the mass number
// of the longest-lived known isotope, for elements with no standard atomic weight.
const RAW = `H Hydrogen 1.008|He Helium 4.0026|Li Lithium 6.94|Be Beryllium 9.0122|B Boron 10.81|C Carbon 12.011|N Nitrogen 14.007|O Oxygen 15.999|F Fluorine 18.998|Ne Neon 20.180
|Na Sodium 22.990|Mg Magnesium 24.305|Al Aluminium 26.982|Si Silicon 28.085|P Phosphorus 30.974|S Sulfur 32.06|Cl Chlorine 35.45|Ar Argon 39.95
|K Potassium 39.098|Ca Calcium 40.078|Sc Scandium 44.956|Ti Titanium 47.867|V Vanadium 50.942|Cr Chromium 51.996|Mn Manganese 54.938|Fe Iron 55.845|Co Cobalt 58.933|Ni Nickel 58.693
|Cu Copper 63.546|Zn Zinc 65.38|Ga Gallium 69.723|Ge Germanium 72.630|As Arsenic 74.922|Se Selenium 78.971|Br Bromine 79.904|Kr Krypton 83.798
|Rb Rubidium 85.468|Sr Strontium 87.62|Y Yttrium 88.906|Zr Zirconium 91.224|Nb Niobium 92.906|Mo Molybdenum 95.95|Tc Technetium [97]|Ru Ruthenium 101.07|Rh Rhodium 102.91|Pd Palladium 106.42
|Ag Silver 107.87|Cd Cadmium 112.41|In Indium 114.82|Sn Tin 118.71|Sb Antimony 121.76|Te Tellurium 127.60|I Iodine 126.90|Xe Xenon 131.29
|Cs Caesium 132.91|Ba Barium 137.33|La Lanthanum 138.91|Ce Cerium 140.12|Pr Praseodymium 140.91|Nd Neodymium 144.24|Pm Promethium [145]|Sm Samarium 150.36|Eu Europium 151.96|Gd Gadolinium 157.25
|Tb Terbium 158.93|Dy Dysprosium 162.50|Ho Holmium 164.93|Er Erbium 167.26|Tm Thulium 168.93|Yb Ytterbium 173.05|Lu Lutetium 174.97|Hf Hafnium 178.49|Ta Tantalum 180.95|W Tungsten 183.84
|Re Rhenium 186.21|Os Osmium 190.23|Ir Iridium 192.22|Pt Platinum 195.08|Au Gold 196.97|Hg Mercury 200.59|Tl Thallium 204.38|Pb Lead 207.2|Bi Bismuth 208.98|Po Polonium [209]
|At Astatine [210]|Rn Radon [222]|Fr Francium [223]|Ra Radium [226]|Ac Actinium [227]|Th Thorium 232.04|Pa Protactinium 231.04|U Uranium 238.03|Np Neptunium [237]|Pu Plutonium [244]
|Am Americium [243]|Cm Curium [247]|Bk Berkelium [247]|Cf Californium [251]|Es Einsteinium [252]|Fm Fermium [257]|Md Mendelevium [258]|No Nobelium [259]|Lr Lawrencium [266]|Rf Rutherfordium [267]
|Db Dubnium [268]|Sg Seaborgium [269]|Bh Bohrium [270]|Hs Hassium [269]|Mt Meitnerium [278]|Ds Darmstadtium [281]|Rg Roentgenium [282]|Cn Copernicium [285]|Nh Nihonium [286]|Fl Flerovium [289]
|Mc Moscovium [290]|Lv Livermorium [293]|Ts Tennessine [294]|Og Oganesson [294]`;

export type ElementCategory = 'alkali metal' | 'alkaline earth metal' | 'transition metal' | 'post-transition metal' | 'metalloid' | 'nonmetal' | 'halogen' | 'noble gas' | 'lanthanide' | 'actinide';

export interface Element {
  number: number;
  symbol: string;
  name: string;
  /** Standard atomic weight, or the mass number of the longest-lived isotope (see `massIsotope`). */
  mass: number;
  massIsotope: boolean;
  category: ElementCategory;
  /** 1-18, or null for the f-block lanthanides and actinides (La-Yb, Ac-No). */
  group: number | null;
  period: number;
  block: 's' | 'p' | 'd' | 'f';
  /** Ground state, noble-gas shorthand: "[Ar] 3d6 4s2". */
  configuration: string;
  /** Configuration and state are predictions, not measurements (Z of 104 and above for configuration). */
  predicted: boolean;
  /** At 20 °C and normal pressure; "unknown" from fermium (100) on, as too little has ever been made. */
  state: 'solid' | 'liquid' | 'gas' | 'unknown';
}

const SETS: [ElementCategory, number[]][] = [
  ['alkali metal', [3, 11, 19, 37, 55, 87]],
  ['alkaline earth metal', [4, 12, 20, 38, 56, 88]],
  ['noble gas', [2, 10, 18, 36, 54, 86, 118]],
  ['halogen', [9, 17, 35, 53, 85, 117]],
  ['nonmetal', [1, 6, 7, 8, 15, 16, 34]],
  ['metalloid', [5, 14, 32, 33, 51, 52]],
  ['post-transition metal', [13, 31, 49, 50, 81, 82, 83, 84, 113, 114, 115, 116]],
];

function categoryOf(z: number): ElementCategory {
  if (z >= 57 && z <= 71) return 'lanthanide';
  if (z >= 89 && z <= 103) return 'actinide';
  return SETS.find(([, list]) => list.includes(z))?.[0] ?? 'transition metal';
}

const PERIOD_ENDS = [2, 10, 18, 36, 54, 86, 118];

function placeOf(z: number): { period: number; group: number | null } {
  const period = PERIOD_ENDS.findIndex((end) => z <= end) + 1;
  const pos = z - (PERIOD_ENDS[period - 2] ?? 0);
  if (period === 1) return { period, group: z === 1 ? 1 : 18 };
  if (period <= 3) return { period, group: pos <= 2 ? pos : pos + 10 };
  if (period <= 5) return { period, group: pos };
  // Periods 6 and 7: two s-block elements, fourteen f-block ones (La-Yb, Ac-No), then Lu/Lr in group 3.
  if (pos <= 2) return { period, group: pos };
  if (pos <= 16) return { period, group: null };
  return { period, group: pos - 14 };
}

// Aufbau (Madelung) filling order, and the elements known to differ from it.
const ORDER = ['1s', '2s', '2p', '3s', '3p', '4s', '3d', '4p', '5s', '4d', '5p', '6s', '4f', '5d', '6p', '7s', '5f', '6d', '7p'];
const CAPACITY: Record<string, number> = { s: 2, p: 6, d: 10, f: 14 };
const EXCEPTIONS: Record<number, string> = {
  24: '3d5 4s1', 29: '3d10 4s1', 41: '4d4 5s1', 42: '4d5 5s1', 44: '4d7 5s1', 45: '4d8 5s1', 46: '4d10', 47: '4d10 5s1',
  57: '5d1 6s2', 58: '4f1 5d1 6s2', 64: '4f7 5d1 6s2', 78: '4f14 5d9 6s1', 79: '4f14 5d10 6s1',
  89: '6d1 7s2', 90: '6d2 7s2', 91: '5f2 6d1 7s2', 92: '5f3 6d1 7s2', 93: '5f4 6d1 7s2', 96: '5f7 6d1 7s2', 103: '5f14 7s2 7p1',
};
const NOBLE: [number, string][] = [[86, 'Rn'], [54, 'Xe'], [36, 'Kr'], [18, 'Ar'], [10, 'Ne'], [2, 'He']];
const L = 'spdf';

function configurationOf(z: number): string {
  const [core, coreSymbol] = NOBLE.find(([n]) => n < z) ?? [0, ''];
  let valence: string;
  if (EXCEPTIONS[z]) valence = EXCEPTIONS[z]!;
  else {
    const filled = (count: number) => {
      const out = new Map<string, number>();
      let left = count;
      for (const sub of ORDER) {
        if (left === 0) break;
        const take = Math.min(left, CAPACITY[sub[1]!]!);
        out.set(sub, take);
        left -= take;
      }
      return out;
    };
    const all = filled(z);
    const inner = filled(core);
    const outer = [...all].map(([sub, n]) => [sub, n - (inner.get(sub) ?? 0)] as const).filter(([, n]) => n > 0);
    outer.sort(([a], [b]) => Number(a[0]) - Number(b[0]) || L.indexOf(a[1]!) - L.indexOf(b[1]!));
    valence = outer.map(([sub, n]) => `${sub}${n}`).join(' ');
  }
  return coreSymbol ? `[${coreSymbol}] ${valence}` : valence;
}

const GASES = new Set([1, 2, 7, 8, 9, 10, 17, 18, 36, 54, 86]);

export const ELEMENTS: Element[] = RAW.replace(/\n/g, '').split('|').map((entry, i) => {
  const [symbol, name, massText] = entry.trim().split(' ') as [string, string, string];
  const z = i + 1;
  const { period, group } = placeOf(z);
  const block = group === null ? 'f' : group <= 2 || z === 2 ? 's' : group <= 12 ? 'd' : 'p';
  return {
    number: z, symbol, name,
    mass: Number(massText.replace(/[[\]]/g, '')), massIsotope: massText.startsWith('['),
    category: categoryOf(z), group, period, block: z === 2 ? 's' : block,
    configuration: configurationOf(z), predicted: z >= 104,
    state: z >= 100 ? 'unknown' : GASES.has(z) ? 'gas' : z === 35 || z === 80 ? 'liquid' : 'solid',
  };
});

/** Other spellings people type. */
const SPELLINGS: Record<string, string> = { aluminum: 'Al', cesium: 'Cs', sulphur: 'S' };

export function findElement(query: string): Element | undefined {
  const q = query.trim();
  if (/^\d+$/.test(q)) return ELEMENTS[Number(q) - 1];
  const lower = q.toLowerCase();
  const symbol = SPELLINGS[lower];
  return ELEMENTS.find((element) => element.symbol.toLowerCase() === lower || element.name.toLowerCase() === lower || element.symbol === symbol);
}

const massText = (element: Element) => (element.massIsotope ? `[${element.mass}] (mass number of the longest-lived isotope)` : String(element.mass));

export const elementLookup: Engine = {
  id: 'element-lookup',
  params: {
    query: { type: 'string', description: 'An element\'s symbol (Fe), name (iron, also American spellings) or atomic number (26).', required: true },
  },
  run({ query }) {
    const element = findElement(String(query));
    if (!element) {
      const start = String(query).trim().toLowerCase().slice(0, 3);
      const near = start ? ELEMENTS.filter((e) => e.name.toLowerCase().startsWith(start)).map((e) => e.name) : [];
      throw new ToolError(`No element matches "${query}". Give a symbol, a name or a number from 1 to 118${near.length ? `; did you mean ${near.join(' or ')}?` : '.'}`);
    }
    const lines = [
      `${element.name} (${element.symbol})`,
      `Atomic number: ${element.number}`,
      `Atomic mass: ${massText(element)}`,
      `Category: ${element.category}`,
      `Group: ${element.group ?? 'none (f-block)'}, period: ${element.period}, block: ${element.block}`,
      `Electron configuration: ${element.configuration}${element.predicted ? ' (predicted)' : ''}`,
      `State at 20 °C: ${element.state}`,
    ];
    return { text: lines.join('\n'), data: element };
  },
};
