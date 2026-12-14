import { ToolError, type Engine } from '../../registry.ts';
import { escapeXml, inRange, parseColor, toHex } from './util.ts';

// EAN/UPC symbol characters, seven modules each, 1 = bar. Set B is set C reversed; set C is set A inverted.
const EAN_A = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_C = EAN_A.map((code) => [...code].map((bit) => (bit === '1' ? '0' : '1')).join(''));
const EAN_B = EAN_C.map((code) => [...code].reverse().join(''));
// Which set (A or B) each of the six left-hand digits uses, chosen by the leading digit of an EAN-13.
const EAN13_PARITY = ['AAAAAA', 'AABABB', 'AABBAB', 'AABBBA', 'ABAABB', 'ABBAAB', 'ABBBAA', 'ABABAB', 'ABABBA', 'ABBABA'];

/** GS1 mod-10 check digit: weights 3, 1, 3, ... starting from the rightmost data digit. */
export function gs1CheckDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** Accept the number with or without its check digit; return it complete, or explain what is wrong. */
function withCheckDigit(input: string, dataLength: number, name: string): string {
  const digits = input.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || (digits.length !== dataLength && digits.length !== dataLength + 1)) {
    throw new ToolError(`${name} needs ${dataLength} digits (the check digit is added) or ${dataLength + 1} digits including it; got "${input.trim()}"`);
  }
  const check = gs1CheckDigit(digits.slice(0, dataLength));
  if (digits.length === dataLength + 1 && Number(digits[dataLength]) !== check) {
    throw new ToolError(`${name} check digit is wrong: ${digits.slice(0, dataLength)} should end in ${check}, not ${digits[dataLength]}`);
  }
  return digits.slice(0, dataLength) + check;
}

function ean13Modules(value: string): string {
  const parity = EAN13_PARITY[Number(value[0])]!;
  const left = [...value.slice(1, 7)].map((digit, i) => (parity[i] === 'A' ? EAN_A : EAN_B)[Number(digit)]!).join('');
  const right = [...value.slice(7)].map((digit) => EAN_C[Number(digit)]!).join('');
  return `101${left}01010${right}101`;
}

function ean8Modules(value: string): string {
  const left = [...value.slice(0, 4)].map((digit) => EAN_A[Number(digit)]!).join('');
  const right = [...value.slice(4)].map((digit) => EAN_C[Number(digit)]!).join('');
  return `101${left}01010${right}101`;
}

// Code 39: the five bars of each character use this two-wide-of-five code ...
const TWO_OF_FIVE = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn'];
// ... and each group of ten characters widens a different one of the four spaces.
const CODE39_GROUPS: ReadonlyArray<readonly [chars: string, wideSpace: number]> = [['1234567890', 1], ['ABCDEFGHIJ', 2], ['KLMNOPQRST', 3], ['UVWXYZ-. *', 0]];
// The four remaining characters have narrow bars and three wide spaces.
const CODE39_SPECIAL: Record<string, string> = { $: 'wwwn', '/': 'wwnw', '+': 'wnww', '%': 'nwww' };

/** Widths of the nine elements (bar, space, bar, ...) of a Code 39 character, as n/w. */
function code39Pattern(ch: string): string {
  const special = CODE39_SPECIAL[ch];
  if (special) return [...'nnnnn'].map((bar, i) => bar + (special[i] ?? '')).join('');
  for (const [chars, wideSpace] of CODE39_GROUPS) {
    const at = chars.indexOf(ch);
    if (at === -1) continue;
    const bars = TWO_OF_FIVE[(at + 1) % 10]!;
    return [...bars].map((bar, i) => bar + (i < 4 ? (i === wideSpace ? 'w' : 'n') : '')).join('');
  }
  throw new ToolError(`Code 39 cannot encode "${ch}". Allowed: digits, capital letters A-Z, space and - . $ / + %`);
}

/** Turn alternating bar/space widths (starting with a bar) into modules, with wide = 3 narrow. */
const widthsToModules = (widths: string): string =>
  [...widths].map((width, i) => (i % 2 === 0 ? '1' : '0').repeat(width === 'w' ? 3 : 1)).join('');

function code39Modules(value: string): string {
  if (value.includes('*')) throw new ToolError('Leave out the * start and stop characters; they are added automatically');
  return [...`*${value}*`].map((ch) => widthsToModules(code39Pattern(ch))).join('0');
}

function itfModules(value: string): string {
  let widths = 'nnnn';
  for (let i = 0; i < value.length; i += 2) {
    const bars = TWO_OF_FIVE[Number(value[i])]!;
    const spaces = TWO_OF_FIVE[Number(value[i + 1])]!;
    for (let k = 0; k < 5; k++) widths += bars[k]! + spaces[k]!;
  }
  return widthsToModules(`${widths}wnn`);
}

const formats = ['ean13', 'ean8', 'upca', 'code39', 'itf'] as const;

const FORMAT_NAMES: Record<(typeof formats)[number], string> = { ean13: 'EAN-13', ean8: 'EAN-8', upca: 'UPC-A', code39: 'Code 39', itf: 'ITF' };

export const barcode: Engine = {
  id: 'barcode',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The value to encode. EAN-13: 12 or 13 digits; EAN-8: 7 or 8; UPC-A: 11 or 12 (a missing check digit is added, a given one is verified). Code 39: letters (made capitals), digits, space and - . $ / + %. ITF: an even number of digits.', required: true },
    format: { type: 'enum', values: formats, description: 'Barcode type: ean13 for retail products and books (ISBN), ean8 for small packs, upca for US and Canadian retail, code39 for labels and part numbers with letters, itf for cartons.', default: 'ean13' },
    moduleWidth: { type: 'number', description: 'Width of the narrowest bar in px (1-20).', default: 2 },
    height: { type: 'number', description: 'Bar height in px (10-1000).', default: 80 },
    margin: { type: 'number', description: 'Quiet zone on each side, in modules (0-50). Scanners expect about 10.', default: 10 },
    showText: { type: 'boolean', description: 'Print the value under the bars.', default: true },
    color: { type: 'string', description: 'Bar colour as hex, rgb() or hsl().', default: '#000000' },
    background: { type: 'string', description: 'Background colour as hex, rgb() or hsl().', default: '#ffffff' },
  },
  run({ input, format, moduleWidth, height, margin, showText, color, background }) {
    inRange('moduleWidth', moduleWidth, 1, 20);
    inRange('height', height, 10, 1000);
    inRange('margin', margin, 0, 50, true);
    const raw = (input as string).trim();
    if (raw === '') throw new ToolError('Nothing to encode: input is empty');
    let value: string;
    let modules: string;
    let checkDigit: number | null = null;
    let note: string | undefined;
    switch (format as (typeof formats)[number]) {
      case 'ean13':
        value = withCheckDigit(raw, 12, 'EAN-13');
        modules = ean13Modules(value);
        checkDigit = Number(value.at(-1));
        break;
      case 'ean8':
        value = withCheckDigit(raw, 7, 'EAN-8');
        modules = ean8Modules(value);
        checkDigit = Number(value.at(-1));
        break;
      case 'upca':
        // A UPC-A symbol is the EAN-13 symbol of the same number with a leading zero.
        value = withCheckDigit(raw, 11, 'UPC-A');
        modules = ean13Modules(`0${value}`);
        checkDigit = Number(value.at(-1));
        break;
      case 'code39':
        if (raw.length > 80) throw new ToolError('Code 39 input is limited to 80 characters');
        // Code 39 has no lower case; scanners read the capitals the same, so letters are upper-cased.
        value = raw.toUpperCase();
        if (value !== raw) note = `Code 39 has capital letters only, so "${raw}" is encoded as "${value}".`;
        modules = code39Modules(value);
        break;
      default:
        value = raw.replace(/[\s-]/g, '');
        if (!/^\d+$/.test(value) || value.length % 2 !== 0 || value.length > 80) {
          throw new ToolError('ITF needs an even number of digits (at most 80); pad with a leading 0 if the count is odd');
        }
        modules = itfModules(value);
    }

    const width = (modules.length + margin * 2) * moduleWidth;
    const fontSize = Math.max(10, Math.round(moduleWidth * 7));
    const totalHeight = height + (showText ? fontSize + 6 : 0);
    let bars = '';
    for (let i = 0; i < modules.length; i++) {
      if (modules[i] !== '1') continue;
      let end = i;
      while (modules[end + 1] === '1') end++;
      bars += `M${(i + margin) * moduleWidth} 0h${(end - i + 1) * moduleWidth}v${height}h-${(end - i + 1) * moduleWidth}z`;
      i = end;
    }
    const label = showText
      ? `<text x="${width / 2}" y="${height + fontSize}" fill="${toHex(parseColor(color, 'color'))}" font-family="monospace" font-size="${fontSize}" text-anchor="middle">${escapeXml(value)}</text>`
      : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalHeight}" viewBox="0 0 ${width} ${totalHeight}" shape-rendering="crispEdges">`
      + `<rect width="${width}" height="${totalHeight}" fill="${toHex(parseColor(background, 'background'))}"/>`
      + `<path fill="${toHex(parseColor(color, 'color'))}" d="${bars}"/>${label}</svg>`;
    const fileName = 'barcode.svg';
    const check = checkDigit === null ? '' : ` (check digit ${checkDigit})`;
    return {
      text: `${FORMAT_NAMES[format as (typeof formats)[number]]} barcode for ${value}${check}, in ${fileName}.`,
      files: [{ name: fileName, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
      ...(note ? { note } : {}),
      data: { svg, format, value, checkDigit, modules, moduleCount: modules.length },
    };
  },
};
