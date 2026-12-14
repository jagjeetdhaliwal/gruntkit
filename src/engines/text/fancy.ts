import { ToolError, type Engine } from '../../registry.ts';
import { graphemes } from './shared.ts';

type CharMap = Map<string, string>;

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';

/**
 * A Unicode "Mathematical Alphanumeric Symbols" alphabet: consecutive code
 * points from a start, except the letters that Unicode encoded earlier in the
 * Letterlike Symbols block (the `holes`).
 */
function alphabet(upper: number, lower: number, digits?: number, holes: Record<string, number> = {}): CharMap {
  const map: CharMap = new Map();
  [...UPPER].forEach((ch, i) => map.set(ch, String.fromCodePoint(holes[ch] ?? upper + i)));
  [...LOWER].forEach((ch, i) => map.set(ch, String.fromCodePoint(holes[ch] ?? lower + i)));
  if (digits !== undefined) [...DIGITS].forEach((ch, i) => map.set(ch, String.fromCodePoint(digits + i)));
  return map;
}

function pairs(from: string, to: string): CharMap {
  const a = [...from];
  const b = [...to];
  if (a.length !== b.length) throw new Error('fancy-text: mapping tables differ in length');
  return new Map(a.map((ch, i) => [ch, b[i]!]));
}

const circled = alphabet(0x24b6, 0x24d0);
circled.set('0', '⓪');
[...'123456789'].forEach((ch, i) => circled.set(ch, String.fromCodePoint(0x2460 + i)));

const fullwidth: CharMap = new Map([[' ', '　']]);
for (let code = 0x21; code <= 0x7e; code++) fullwidth.set(String.fromCodePoint(code), String.fromCodePoint(code + 0xfee0));

const MAPS: Record<string, CharMap> = {
  bold: alphabet(0x1d400, 0x1d41a, 0x1d7ce),
  italic: alphabet(0x1d434, 0x1d44e, undefined, { h: 0x210e }),
  'bold-italic': alphabet(0x1d468, 0x1d482),
  script: alphabet(0x1d49c, 0x1d4b6, undefined, {
    B: 0x212c, E: 0x2130, F: 0x2131, H: 0x210b, I: 0x2110, L: 0x2112, M: 0x2133, R: 0x211b, e: 0x212f, g: 0x210a, o: 0x2134,
  }),
  'bold-script': alphabet(0x1d4d0, 0x1d4ea),
  fraktur: alphabet(0x1d504, 0x1d51e, undefined, { C: 0x212d, H: 0x210c, I: 0x2111, R: 0x211c, Z: 0x2128 }),
  'bold-fraktur': alphabet(0x1d56c, 0x1d586),
  'double-struck': alphabet(0x1d538, 0x1d552, 0x1d7d8, { C: 0x2102, H: 0x210d, N: 0x2115, P: 0x2119, Q: 0x211a, R: 0x211d, Z: 0x2124 }),
  sans: alphabet(0x1d5a0, 0x1d5ba, 0x1d7e2),
  'sans-bold': alphabet(0x1d5d4, 0x1d5ee, 0x1d7ec),
  'sans-italic': alphabet(0x1d608, 0x1d622),
  'sans-bold-italic': alphabet(0x1d63c, 0x1d656),
  monospace: alphabet(0x1d670, 0x1d68a, 0x1d7f6),
  circled,
  fullwidth,
  // There is no small capital X in Unicode, so x stays as it is.
  'small-caps': pairs('abcdefghijklmnopqrstuvwyz', 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡʏᴢ'),
};

const UPSIDE_DOWN = pairs(
  'abcdefghijkmnpqrtuvwy' + 'ABCDEFGJKLMPQRTUVWY' + '12345679' + '.,\'"?!()[]{}<>&_;',
  'ɐqɔpǝɟƃɥᴉɾʞɯudbɹʇnʌʍʎ' + '∀ᗺƆᗡƎℲ⅁ſʞ˥WԀΌᴚ⊥∩ΛM⅄' + 'ƖᄅƐㄣϛ9ㄥ6' + '˙\',„¿¡)(][}{><⅋‾؛',
);

const STRIKE = '̶';
const UNDERLINE = '̲';

const mapStyles = Object.keys(MAPS);
export const FANCY_STYLES = [...mapStyles, 'strikethrough', 'underline', 'upside-down'] as const;

// Marks go after each whole grapheme, so an emoji with a skin tone or a ZWJ sequence is not split.
const overlay = (input: string, mark: string) => graphemes(input).map((g) => (/[\r\n]/.test(g) ? g : g + mark)).join('');

/** Turn one grapheme over: its base letter (accents taken apart) is swapped, its marks are kept. */
function upsideDown(g: string): string {
  const parts = [...g.normalize('NFD')];
  const turned = UPSIDE_DOWN.get(parts[0]!);
  return turned === undefined ? g : turned + parts.slice(1).join('');
}

function apply(input: string, style: string): string {
  if (style === 'strikethrough') return overlay(input, STRIKE);
  if (style === 'underline') return overlay(input, UNDERLINE);
  if (style === 'upside-down') return graphemes(input).reverse().map(upsideDown).join('');
  const map = MAPS[style]!;
  // An accented letter is styled as its base letter with the accent kept as a combining mark (é to 𝐞́), so a word
  // does not come out half styled. A grapheme whose base has no styled form is left exactly as typed.
  return graphemes(input).map((g) => {
    if (map.has(g)) return map.get(g)!;
    const [base, ...marks] = g.normalize('NFD');
    const styled = map.get(base!);
    return styled !== undefined && marks.every((mark) => /\p{M}/u.test(mark)) ? styled + marks.join('') : g;
  }).join('');
}

const REVERSE: CharMap = new Map();
for (const map of Object.values(MAPS)) for (const [plain, fancy] of map) REVERSE.set(fancy, plain);

function toPlain(input: string): string {
  const plain = [...input].filter((ch) => ch !== STRIKE && ch !== UNDERLINE).map((ch) => REVERSE.get(ch) ?? ch).join('');
  // A styled letter with a combining accent (𝐞́) becomes the accented letter again (é); text that had no styled letters stays as typed.
  return plain === input ? plain : plain.normalize('NFC');
}

/** Each style in the web form's list with a sample of it, since names like "fraktur" mean little: "Fraktur (𝔄𝔟𝔠)". */
const STYLE_LABELS: Record<string, string> = {
  all: 'All styles',
  ...Object.fromEntries(FANCY_STYLES.map((name) => [name, `${name.charAt(0).toUpperCase()}${name.slice(1).replace(/-/g, ' ')} (${apply('Abc', name)})`])),
};

export const fancyText: Engine = {
  id: 'fancy-text',
  params: {
    input: { type: 'text', description: 'The text to restyle. Letters A to Z (accented ones keep their accent) and, in some styles, digits are restyled; symbols and other alphabets stay as they are.', required: true },
    style: { type: 'enum', values: ['all', ...FANCY_STYLES], valueLabels: STYLE_LABELS, description: 'Which style to produce; "all" returns every style, one per line.', default: 'all' },
    direction: { type: 'enum', values: ['fancy', 'plain'], description: 'fancy: plain text to styled Unicode; plain: styled Unicode back to ASCII.', default: 'fancy' },
  },
  run({ input, style, direction }) {
    if (direction === 'plain') return { text: toPlain(input) };
    if (style !== 'all') return { text: apply(input, style) };
    if (/[\r\n]/.test(input)) throw new ToolError('With style "all" the input must be a single line; pick one style for multi-line text');
    const data = Object.fromEntries(FANCY_STYLES.map((name) => [name, apply(input, name)]));
    // Nothing typed yet: a list of labels with nothing after them says nothing.
    if (input.trim() === '') return { text: '', data, note: 'Type some text to see it in every style.' };
    return { text: Object.entries(data).map(([name, value]) => `${name}: ${value}`).join('\n'), data };
  },
};
