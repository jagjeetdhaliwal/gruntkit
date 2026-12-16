// Spelling text out: the NATO (ICAO) phonetic alphabet, and uncontracted (grade 1)
// Unified English Braille as Unicode Braille cells. Both work in both directions.
import { ToolError, type Engine } from '../../registry.ts';

// ----- NATO phonetic alphabet -----

const NATO = 'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'.split(' ');
const DIGITS = 'Zero One Two Three Four Five Six Seven Eight Nine'.split(' ');
const ICAO_DIGITS = 'Zero Wun Too Tree Fower Fife Six Seven Ait Niner'.split(' ');
const SIGNS: Record<string, string> = { '.': 'Stop', ',': 'Comma', '-': 'Dash', '/': 'Slash', '@': 'At', '&': 'And', '+': 'Plus', '_': 'Underscore', ':': 'Colon', '#': 'Hash' };

const DECODE = new Map<string, string>();
NATO.forEach((word, i) => DECODE.set(word.toLowerCase(), String.fromCharCode(65 + i)));
for (const [word, letter] of [['alpha', 'A'], ['juliet', 'J'], ['xray', 'X'], ['whisky', 'W']]) DECODE.set(word!, letter!);
DIGITS.forEach((word, i) => DECODE.set(word.toLowerCase(), String(i)));
ICAO_DIGITS.forEach((word, i) => DECODE.set(word.toLowerCase(), String(i)));
DECODE.set('nine', '9');
for (const [sign, word] of Object.entries(SIGNS)) DECODE.set(word.toLowerCase(), sign);
DECODE.set('dot', '.').set('period', '.').set('hyphen', '-').set('space', ' ');

export const natoAlphabet: Engine = {
  id: 'nato-alphabet',
  params: {
    input: { type: 'text', description: 'Text to spell out, or code words to turn back into text.', required: true },
    direction: { type: 'enum', values: ['spell', 'read'], description: 'spell: text to code words; read: code words (Alfa Bravo …) back to text.', default: 'spell' },
    digits: { type: 'enum', values: ['plain', 'icao'], description: 'How to say digits: plain (Three, Nine) or the ICAO radio forms (Tree, Niner).', default: 'plain' },
    layout: { type: 'enum', values: ['line', 'list'], description: 'line: code words on one line, with / between words; list: one character per line with its code word.', default: 'line' },
  },
  run({ input, direction, digits, layout }) {
    if (direction === 'read') {
      const unknown: string[] = [];
      const out = String(input).split(/\r\n|\r|\n/).map((line) => line.split(/\s*\/\s*|\s{2,}/).map((word) => word.split(/[\s,]+/).filter(Boolean).map((code) => {
        const found = DECODE.get(code.toLowerCase().replace(/[^a-z]/g, ''));
        if (found === undefined) { unknown.push(code); return '?'; }
        return found;
      }).join('')).join(' ')).join('\n');
      const note = unknown.length ? `Not code words: ${[...new Set(unknown)].join(', ')} (shown as ?).` : undefined;
      return { text: out, data: { unknown }, ...(note ? { note } : {}) };
    }
    const say = (char: string): string | undefined => {
      const upper = char.toUpperCase();
      if (/^[A-Z]$/.test(upper)) return NATO[upper.charCodeAt(0) - 65];
      if (/^[0-9]$/.test(char)) return (digits === 'icao' ? ICAO_DIGITS : DIGITS)[Number(char)];
      return SIGNS[char];
    };
    const lines = String(input).normalize('NFD').replace(/\p{M}/gu, '').split(/\r\n|\r|\n/);
    if (layout === 'list') {
      const rows = [...lines.join('\n')].filter((char) => char !== '\n').map((char) => (char === ' ' ? '(space)' : `${char}\t${say(char) ?? char}`));
      return { text: rows.join('\n') };
    }
    const text = lines.map((line) => line.trim().split(/\s+/).filter(Boolean).map((word) => [...word].map((char) => say(char) ?? char).join(' ')).join(' / ')).join('\n');
    return { text };
  },
};

// ----- Braille (UEB grade 1) -----

const cell = (dots: string): string => String.fromCodePoint(0x2800 + [...dots].reduce((sum, d) => sum + (1 << (Number(d) - 1)), 0));
const LETTER_DOTS = '1 12 14 145 15 124 1245 125 24 245 13 123 134 1345 135 1234 12345 1235 234 2345 136 1236 2456 1346 13456 1356'.split(' ');
const LETTERS = new Map(LETTER_DOTS.map((dots, i) => [String.fromCharCode(97 + i), cell(dots)]));
const CAPITAL = cell('6');
const NUMBER = cell('3456');
const GRADE1 = cell('56');
const PUNCTUATION: Record<string, string> = {
  ',': cell('2'), ';': cell('23'), ':': cell('25'), '.': cell('256'), '!': cell('235'), '?': cell('236'), '\'': cell('3'), '’': cell('3'),
  '-': cell('36'), '"': cell('6') + cell('2356'), '“': cell('236'), '”': cell('356'), '(': cell('5') + cell('126'), ')': cell('5') + cell('345'),
  '/': cell('456') + cell('34'), '&': cell('4') + cell('12346'), '*': cell('5') + cell('35'), '@': cell('4') + cell('1'), '#': cell('456') + cell('1456'),
  '%': cell('46') + cell('356'), '$': cell('4') + cell('234'), '+': cell('5') + cell('235'), '=': cell('5') + cell('2356'),
  '[': cell('46') + cell('126'), ']': cell('46') + cell('345'), '{': cell('456') + cell('126'), '}': cell('456') + cell('345'),
  '<': cell('4') + cell('126'), '>': cell('4') + cell('345'), '\\': cell('456') + cell('16'), '^': cell('4') + cell('26'), '_': cell('46') + cell('36'),
  '|': cell('456') + cell('1256'), '~': cell('4') + cell('35'), '…': cell('256').repeat(3),
  // UEB dash (en dash) and long dash (em dash).
  '\u2013': cell('6') + cell('36'), '\u2014': cell('5') + cell('6') + cell('36'),
};
const DIGIT_CELLS = 'jabcdefghi'; // 0 is j, 1 is a, … 9 is i.

/** UEB modifiers (Rules of UEB §4.2), written before the letter they mark, keyed by combining mark. */
const MODIFIERS: Record<string, string> = {
  '\u0301': cell('45') + cell('34'), // acute
  '\u0300': cell('45') + cell('16'), // grave
  '\u0302': cell('45') + cell('146'), // circumflex
  '\u030C': cell('45') + cell('346'), // caron
  '\u0308': cell('45') + cell('25'), // diaeresis
  '\u0303': cell('45') + cell('12456'), // tilde
  '\u030A': cell('45') + cell('1246'), // ring
  '\u0327': cell('45') + cell('12346'), // cedilla
  '\u0306': cell('4') + cell('346'), // breve
  '\u0304': cell('4') + cell('36'), // macron
};
const FROM_MODIFIER = new Map(Object.entries(MODIFIERS).map(([mark, cells]) => [cells, mark]));

function toBraille(text: string): { braille: string; unsupported: string[] } {
  const unsupported = new Set<string>();
  let out = '';
  // Each character with the accents on it (taken apart, so é is e + acute).
  const chars: string[] = [];
  const marks: string[][] = [];
  for (const c of text.normalize('NFD')) {
    if (!/\p{M}/u.test(c)) { chars.push(c); marks.push([]); } else if (chars.length > 0) marks[chars.length - 1]!.push(c); else unsupported.add(c);
  }
  // The modifier signs for letter k; an accent UEB has no sign for is reported, with its letter.
  const modified = (k: number): string => marks[k]!.map((mark) => {
    const sign = MODIFIERS[mark];
    if (!sign) unsupported.add(`${chars[k]}${mark}`.normalize('NFC'));
    return sign ?? '';
  }).join('');
  let numeric = false;
  let wordEnd = 0;
  let capsFrom = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (marks[i]!.length > 0 && !/[a-zA-Z]/.test(c)) unsupported.add(`${c}${marks[i]!.join('')}`.normalize('NFC'));
    if (/[0-9]/.test(c)) {
      if (!numeric) { out += NUMBER; numeric = true; }
      out += LETTERS.get(DIGIT_CELLS[Number(c)]!)!;
      continue;
    }
    // A decimal point or thousands comma between digits stays in the number.
    if (numeric && (c === '.' || c === ',') && /[0-9]/.test(chars[i + 1] ?? '')) { out += PUNCTUATION[c]; continue; }
    if (/[a-zA-Z]/.test(c)) {
      // A letter a to j straight after a number would read as a digit.
      if (numeric && /[a-jA-J]/.test(c)) out += GRADE1;
      numeric = false;
      // A run of two or more capitals that ends the word takes the capital word indicator once.
      // The word is scanned once, from its first letter: rescanning the rest of it from every
      // letter made long words quadratic.
      if (i >= wordEnd) {
        wordEnd = i;
        while (wordEnd < chars.length && /[a-zA-Z]/.test(chars[wordEnd]!)) wordEnd++;
        capsFrom = wordEnd;
        while (capsFrom > i && /[A-Z]/.test(chars[capsFrom - 1]!)) capsFrom--;
      }
      if (i >= capsFrom && wordEnd - i > 1) {
        out += CAPITAL + CAPITAL + chars.slice(i, wordEnd).map((l, k) => modified(i + k) + LETTERS.get(l.toLowerCase())).join('');
        i = wordEnd - 1;
        continue;
      }
      // The capital sign comes first, then any modifier, then the letter.
      out += (c !== c.toLowerCase() ? CAPITAL : '') + modified(i) + LETTERS.get(c.toLowerCase());
      continue;
    }
    numeric = false;
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r') { out += c; continue; }
    const p = PUNCTUATION[c];
    if (p) out += p; else { unsupported.add(c); out += c; }
  }
  return { braille: out, unsupported: [...unsupported] };
}

const FROM_LETTER = new Map([...LETTERS].map(([l, c]) => [c, l]));
// Two-cell signs first, so their first cell is not read on its own.
const FROM_SIGN = Object.entries(PUNCTUATION).filter(([sign]) => !'’“”…'.includes(sign)).sort((a, b) => b[1].length - a[1].length);

function fromBraille(text: string): { text: string; unknown: string[] } {
  const unknown = new Set<string>();
  const cells = [...text];
  let out = '';
  let numeric = false;
  let capsWord = false;
  let capNext = false;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    const rest = cells.slice(i, i + 3).join('');
    if (c === NUMBER) { numeric = true; continue; }
    if (c === GRADE1) { numeric = false; continue; }
    if (numeric && FROM_LETTER.has(c) && 'abcdefghij'.includes(FROM_LETTER.get(c)!)) { out += String(DIGIT_CELLS.indexOf(FROM_LETTER.get(c)!)); continue; }
    if (numeric && (c === PUNCTUATION['.'] || c === PUNCTUATION[',']) && FROM_LETTER.has(cells[i + 1] ?? '')) { out += c === PUNCTUATION['.'] ? '.' : ','; continue; }
    numeric = false;
    // A modifier before a letter puts its accent on that letter.
    const mark = FROM_MODIFIER.get(cells.slice(i, i + 2).join(''));
    if (mark && FROM_LETTER.has(cells[i + 2] ?? '')) {
      const letter = FROM_LETTER.get(cells[i + 2]!)!;
      out += `${capsWord || capNext ? letter.toUpperCase() : letter}${mark}`.normalize('NFC');
      capNext = false;
      i += 2;
      continue;
    }
    const sign = FROM_SIGN.find(([, cs]) => cs.length > 1 && rest.startsWith(cs));
    if (sign) { out += sign[0]; i += [...sign[1]].length - 1; continue; }
    if (c === CAPITAL) {
      if (cells[i + 1] === CAPITAL) { capsWord = true; i++; } else capNext = true;
      continue;
    }
    if (FROM_LETTER.has(c)) {
      const letter = FROM_LETTER.get(c)!;
      out += capsWord || capNext ? letter.toUpperCase() : letter;
      capNext = false;
      continue;
    }
    capsWord = false;
    capNext = false;
    if (c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '⠀') { out += c === '⠀' ? ' ' : c; continue; }
    const one = FROM_SIGN.find(([, cs]) => cs === c);
    if (one) { out += one[0]; continue; }
    unknown.add(c);
    out += c;
  }
  return { text: out, unknown: [...unknown] };
}

export const brailleTranslator: Engine = {
  id: 'braille-translator',
  params: {
    input: { type: 'text', description: 'Text to write in Braille, or Unicode Braille cells (⠓⠊) to read back.', required: true },
    direction: { type: 'enum', values: ['to-braille', 'from-braille', 'auto'], description: 'Which way to translate; auto reads Braille when the input is mostly Braille cells.', default: 'auto', valueLabels: { 'to-braille': 'Text to Braille', 'from-braille': 'Braille to text', auto: 'Work it out' } },
  },
  run({ input, direction }) {
    const text = String(input);
    const brailleCells = [...text].filter((c) => c >= '⠀' && c <= '⣿').length;
    const visible = [...text].filter((c) => !/\s/.test(c)).length;
    const reading = direction === 'from-braille' || (direction === 'auto' && visible > 0 && brailleCells / visible > 0.5);
    if (reading) {
      const result = fromBraille(text);
      const note = result.unknown.length ? `Cells not understood, left as they are: ${result.unknown.join(' ')}` : undefined;
      return { text: result.text, data: { direction: 'from-braille', unknownCells: result.unknown }, ...(note ? { note } : {}) };
    }
    if (text.trim() === '') throw new ToolError('Type some text to translate');
    const result = toBraille(text);
    // Characters with no Braille sign are copied as they are; the note names them so a reader is not handed gaps.
    const note = result.unsupported.length ? `No Braille for ${result.unsupported.map((c) => `"${c}"`).join(', ')}: copied into the result as is.` : undefined;
    return { text: result.braille, data: { direction: 'to-braille', cells: [...result.braille].filter((c) => c >= '⠀').length, unsupported: result.unsupported }, ...(note ? { note } : {}) };
  },
};
