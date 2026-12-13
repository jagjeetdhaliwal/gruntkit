// "Glitch" (zalgo) text: Unicode combining marks stacked on each character, and
// the reverse, which strips them again.
import { ToolError, type Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';
import { graphemes } from '../text/shared.ts';

const span = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Combining Diacritical Marks (U+0300-U+036F), sorted by where they sit on the letter.
const ABOVE = [...span(0x0300, 0x0315), ...span(0x033d, 0x0344), 0x0346, ...span(0x034a, 0x034c), ...span(0x0350, 0x0352), 0x0357, 0x035b, ...span(0x0363, 0x036f)];
const BELOW = [...span(0x0316, 0x0319), ...span(0x031c, 0x0333), ...span(0x0339, 0x033c), 0x0345, ...span(0x0347, 0x0349), 0x034d, 0x034e, ...span(0x0353, 0x0356), 0x0359, 0x035a];
const MIDDLE = span(0x0334, 0x0338);

/**
 * Combining marks from the blocks that glitch text draws on (and the remover strips). The enclosing
 * keycap U+20E3 is kept when it closes a keycap emoji (1️⃣, #️⃣): there it is part of the emoji.
 */
const COMBINING = /(?<![#*0-9]\uFE0F?)\u20E3|[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20E2\u20E4-\u20FF\uFE20-\uFE2F]/gu;

const COMBINING_TEST = new RegExp(COMBINING.source, 'u');

/** Remove glitch marks: its own engine, so the remover shows only the text to clean. */
export const glitchTextRemover: Engine = {
  id: 'glitch-text-remover',
  params: {
    input: { type: 'text', description: 'The glitch text to clean.', required: true },
  },
  run({ input }) {
    let removed = 0;
    const text = String(input);
    // Real accents stored as letter + mark (é as e + U+0301, as macOS file names and some PDFs keep them) look like
    // light glitch text. The text counts as real accents when every mark joins its letter into one character, all
    // marks are ordinary accents (U+0300-036F) and at most a quarter of the letters have one; it is then composed
    // and kept. Anything else is glitch, and every mark goes.
    const composed = text.normalize('NFC');
    const marked = text.match(/\p{L}[\u0300-\u036F]/gu)?.length ?? 0;
    const letters = text.match(/\p{L}/gu)?.length ?? 0;
    const accentsOnly = !COMBINING_TEST.test(composed) && !/[\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20E2\u20E4-\u20FF\uFE20-\uFE2F]/u.test(text) && marked <= letters / 4;
    if (accentsOnly && marked > 0) return { text: composed, data: { removed: 0, accentsKept: marked } };
    const out = text.replace(COMBINING, () => { removed++; return ''; });
    return { text: out, data: { removed } };
  },
};

export const glitchText: Engine = {
  // The code font has few combining marks; a proportional font stacks them as intended.
  display: { sans: true },
  id: 'glitch-text',
  params: {
    input: { type: 'text', description: 'The text.', required: true },
    mode: { type: 'enum', values: ['add', 'remove'], description: 'add: stack combining marks on every letter, digit and symbol; remove: delete combining marks.', default: 'add' },
    intensity: { type: 'number', description: 'With add: the most marks put above (and below) each character, 1 to 20. Each character gets a random number from 0 up to this.', default: 4 },
    above: { type: 'boolean', description: 'With add: put marks above the characters.', default: true },
    middle: { type: 'boolean', description: 'With add: also strike through some characters with overlay marks.', default: false },
    below: { type: 'boolean', description: 'With add: put marks below the characters.', default: true },
    seed: { type: 'string', description: 'Any text; the same seed gives the same result. Empty for a different result each time.', default: '' },
  },
  run({ input, mode, intensity, above, middle, below, seed }, platform) {
    const text = String(input);
    if (mode === 'remove') return glitchTextRemover.run({ input: text }, platform);
    if (!Number.isInteger(intensity) || intensity < 1 || intensity > 20) throw new ToolError('"intensity" must be a whole number from 1 to 20');
    if (!above && !middle && !below) throw new ToolError('Turn on at least one of above, middle and below');
    const random = randomSource(seed);
    const pick = (list: number[]) => String.fromCodePoint(list[Math.floor(random() * list.length)]!);
    let added = 0;
    let out = '';
    // Marks go after each whole grapheme, so accents stay on their letter and emoji sequences stay whole.
    for (const char of graphemes(text)) {
      out += char;
      // Whitespace is left alone, so words stay apart.
      if (/\s/u.test(char) || /^\p{M}/u.test(char)) continue;
      const stacks: [boolean, number[], number][] = [[above, ABOVE, intensity], [middle, MIDDLE, 1], [below, BELOW, intensity]];
      for (const [on, list, most] of stacks) {
        if (!on) continue;
        const count = Math.floor(random() * (most + 1));
        for (let i = 0; i < count; i++) out += pick(list);
        added += count;
      }
    }
    return { text: out, data: { marksAdded: added } };
  },
};
