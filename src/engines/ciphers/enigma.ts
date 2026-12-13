import { ToolError, type Engine, parseDecimal } from '../../registry.ts';

// The Enigma I, M3 and M4 as the Wehrmacht and Kriegsmarine used them: rotor
// wirings and turnover notches from the surviving machines, the double step of
// the middle rotor, ring settings and the plugboard. Encoding and decoding are
// the same operation.

const ROTORS: Record<string, { wiring: string; notches: string }> = {
  I: { wiring: 'EKMFLGDQVZNTOWYHXUSPAIBRCJ', notches: 'Q' },
  II: { wiring: 'AJDKSIRUXBLHWTMCQGZNPYFVOE', notches: 'E' },
  III: { wiring: 'BDFHJLCPRTXVZNYEIWGAKMUSQO', notches: 'V' },
  IV: { wiring: 'ESOVPZJAYQUIRHXLNFTGKDCMWB', notches: 'J' },
  V: { wiring: 'VZBRGITYUPSDNHLXAWMJQOFECK', notches: 'Z' },
  VI: { wiring: 'JPGVOUMFYQBENHZRDKASXLICTW', notches: 'ZM' },
  VII: { wiring: 'NZJHGRCXMYSWBOUFAIVLPEKQDT', notches: 'ZM' },
  VIII: { wiring: 'FKQHTLXOCBJSPDZRAMEWNIUYGV', notches: 'ZM' },
};
const GREEK: Record<string, string> = { Beta: 'LEYJVCNIXWPBQMDRTAKZGFUHOS', Gamma: 'FSOKANUERHMBTIYCWLQPZXVGJD' };
const REFLECTORS: Record<string, string> = {
  A: 'EJMZALYXVBWFCRQUONTSPIKHGD',
  B: 'YRUHQSLDPXNGOKMIEBFZCWVJAT',
  C: 'FVPJIAOYEDRZXWGCTKUQSBNMHL',
  'B-thin': 'ENKQAUYWJICOPBLMDXZVFTHRGS',
  'C-thin': 'RDOBJNTKVEHMLFCWZAXGYIPSUQ',
};

const MODELS = ['I', 'M3', 'M4'] as const;
const idx = (ch: string) => ch.charCodeAt(0) - 65;
const chr = (n: number) => String.fromCharCode(65 + n);
const mod = (n: number) => ((n % 26) + 26) % 26;

interface Rotor { name: string; forward: number[]; backward: number[]; notches: number[]; ring: number; position: number }

function makeRotor(name: string, wiring: string, notches: string, ring: number, position: number): Rotor {
  const forward = [...wiring].map(idx);
  const backward: number[] = [];
  forward.forEach((to, from) => { backward[to] = from; });
  return { name, forward, backward, notches: [...notches].map(idx), ring, position };
}

function through(rotor: Rotor, c: number, reverse: boolean): number {
  const shift = rotor.position - rotor.ring;
  const wired = (reverse ? rotor.backward : rotor.forward)[mod(c + shift)]!;
  return mod(wired - shift);
}

/** Letters or 1-26 numbers, separated by spaces or written together ("AAA", "1 1 1", "01 17 22"). */
function settings(text: string, count: number, what: string): number[] {
  const trimmed = text.trim().toUpperCase();
  const parts = /^[A-Z]+$/.test(trimmed) ? [...trimmed] : trimmed.split(/[\s,-]+/).filter(Boolean);
  if (parts.length !== count) throw new ToolError(`${what} needs ${count} values, one per rotor (left to right), as letters (AAA) or numbers 1-26`);
  return parts.map((part) => {
    if (/^[A-Z]$/.test(part)) return idx(part);
    const n = parseDecimal(part) ?? NaN;
    if (!Number.isInteger(n) || n < 1 || n > 26) throw new ToolError(`${what}: "${part}" is not a letter A-Z or a number 1-26`);
    return n - 1;
  });
}

function plugboard(text: string): number[] {
  const map = Array.from({ length: 26 }, (_, i) => i);
  const pairs = text.toUpperCase().split(/[\s,]+/).filter(Boolean);
  if (pairs.length > 13) throw new ToolError('The plugboard has at most 13 cables');
  for (const pair of pairs) {
    if (!/^[A-Z]{2}$/.test(pair) || pair[0] === pair[1]) throw new ToolError(`Plugboard pair "${pair}" must be two different letters, such as AB`);
    const [x, y] = [idx(pair[0]!), idx(pair[1]!)];
    if (map[x] !== x || map[y] !== y) throw new ToolError(`Plugboard: a letter in "${pair}" is already plugged`);
    map[x] = y; map[y] = x;
  }
  return map;
}

export const enigma: Engine = {
  id: 'enigma',
  params: {
    input: { type: 'text', description: 'The message. Letters are enciphered; spaces and other characters are left out, as an operator would.', required: true },
    model: { type: 'enum', values: MODELS, description: 'I and M3 have three rotors; the naval M4 adds a fourth, thin Greek rotor (Beta or Gamma) on the left with a thin reflector.', default: 'I' },
    rotors: { type: 'string', description: 'Rotors left to right, from I-V (I and M3) or I-VIII (M3, M4). For M4 start with Beta or Gamma, such as "Beta II IV I".', default: 'I II III' },
    reflector: { type: 'enum', values: Object.keys(REFLECTORS), description: 'Reflector (Umkehrwalze). B is the usual one; M4 uses B-thin or C-thin.', default: 'B' },
    rings: { type: 'string', description: 'Ring settings (Ringstellung) left to right, as letters or 1-26.', default: 'AAA' },
    positions: { type: 'string', description: 'Starting positions (Grundstellung), the letters in the windows, left to right.', default: 'AAA' },
    plugboard: { type: 'string', description: 'Plugboard cables as letter pairs, such as "AV BS CG DL".', default: '' },
    grouping: { type: 'boolean', description: 'Write the output in groups of five letters.', default: true },
  },
  run(args) {
    const model = args.model as (typeof MODELS)[number];
    const names = String(args.rotors).trim().split(/[\s,]+/).filter(Boolean).map((n) => (/^(beta|gamma)$/i.test(n) ? n[0]!.toUpperCase() + n.slice(1).toLowerCase() : n.toUpperCase()));
    const count = model === 'M4' ? 4 : 3;
    if (names.length !== count) throw new ToolError(`The ${model} takes ${count} rotors; got ${names.length}`);
    const allowed = model === 'I' ? ['I', 'II', 'III', 'IV', 'V'] : Object.keys(ROTORS);
    const regular = model === 'M4' ? names.slice(1) : names;
    if (model === 'M4' && !GREEK[names[0]!]) throw new ToolError('The M4\'s leftmost rotor must be Beta or Gamma');
    for (const name of regular) if (!allowed.includes(name)) throw new ToolError(`Rotor "${name}" is not one the ${model} used (${allowed.join(', ')})`);
    if (new Set(regular).size !== regular.length) throw new ToolError('Each rotor can be used only once');
    const thin = args.reflector.endsWith('-thin');
    if (model === 'M4' && !thin) throw new ToolError('The M4 needs a thin reflector: B-thin or C-thin');
    if (model !== 'M4' && thin) throw new ToolError(`Thin reflectors fit only the M4; the ${model} uses A, B or C`);
    if (model === 'M3' && args.reflector === 'A') throw new ToolError('The M3 used reflector B or C');

    const rings = settings(args.rings, count, 'rings');
    const start = settings(args.positions, count, 'positions');
    const rotors = names.map((name, i) => GREEK[name]
      ? makeRotor(name, GREEK[name]!, '', rings[i]!, start[i]!)
      : makeRotor(name, ROTORS[name]!.wiring, ROTORS[name]!.notches, rings[i]!, start[i]!));
    const reflector = [...REFLECTORS[args.reflector]!].map(idx);
    const plugs = plugboard(args.plugboard);
    // The three stepping rotors are the rightmost three; the Greek rotor never moves.
    const [left, middle, right] = rotors.slice(-3) as [Rotor, Rotor, Rotor];
    const atNotch = (r: Rotor) => r.notches.includes(r.position);

    let out = '';
    for (const ch of args.input.toUpperCase()) {
      if (ch < 'A' || ch > 'Z') continue;
      // Stepping happens before the key closes the circuit. The middle rotor steps twice in a row (the double step).
      if (atNotch(middle)) { middle.position = mod(middle.position + 1); left.position = mod(left.position + 1); }
      else if (atNotch(right)) middle.position = mod(middle.position + 1);
      right.position = mod(right.position + 1);
      let c = plugs[idx(ch)]!;
      for (let i = rotors.length - 1; i >= 0; i--) c = through(rotors[i]!, c, false);
      c = reflector[c]!;
      for (let i = 0; i < rotors.length; i++) c = through(rotors[i]!, c, true);
      out += chr(plugs[c]!);
    }
    if (out === '') throw new ToolError('The message has no letters A-Z to encipher');
    const text = args.grouping ? out.match(/.{1,5}/g)!.join(' ') : out;
    const finalPositions = rotors.map((r) => chr(r.position)).join('');
    return { text, data: { output: out, letters: out.length, finalPositions, model, rotors: names, reflector: args.reflector } };
  },
};
