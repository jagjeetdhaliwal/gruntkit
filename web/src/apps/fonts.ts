// Font pairing with fonts that are already on the reader's device. Nothing is
// downloaded: each choice is a CSS font stack, and the page reports which font
// in the stack this device actually has.
import type { WebApp } from './types.ts';
import { Scope, button, copyButton, field, h, note, numberInput, readNumber, row, select, setStatus, statusLine } from './dom.ts';

interface Stack { id: string; label: string; fonts: string[]; generic: string }

const STACKS: Stack[] = [
  { id: 'system', label: 'System interface', fonts: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Noto Sans'], generic: 'sans-serif' },
  { id: 'grotesque', label: 'Neo-grotesque sans', fonts: ['Helvetica Neue', 'Helvetica', 'Arial', 'Nimbus Sans', 'Liberation Sans'], generic: 'sans-serif' },
  { id: 'humanist', label: 'Humanist sans', fonts: ['Seravek', 'Gill Sans Nova', 'Gill Sans', 'Calibri', 'Ubuntu', 'DejaVu Sans'], generic: 'sans-serif' },
  { id: 'geometric', label: 'Geometric sans', fonts: ['Avenir Next', 'Avenir', 'Futura', 'Century Gothic', 'Montserrat', 'URW Gothic'], generic: 'sans-serif' },
  { id: 'classical', label: 'Classical sans', fonts: ['Optima', 'Candara', 'Noto Sans', 'Source Sans 3'], generic: 'sans-serif' },
  { id: 'rounded', label: 'Rounded sans', fonts: ['ui-rounded', 'SF Pro Rounded', 'Hiragino Maru Gothic ProN', 'Quicksand', 'Comfortaa', 'Arial Rounded MT Bold'], generic: 'sans-serif' },
  { id: 'condensed', label: 'Condensed display', fonts: ['Impact', 'Haettenschweiler', 'Arial Narrow Bold', 'Franklin Gothic Bold', 'Bahnschrift'], generic: 'sans-serif' },
  { id: 'oldstyle', label: 'Old-style serif', fonts: ['Iowan Old Style', 'Palatino Linotype', 'Palatino', 'Book Antiqua', 'URW Palladio L', 'P052'], generic: 'serif' },
  { id: 'transitional', label: 'Transitional serif', fonts: ['Charter', 'Bitstream Charter', 'Sitka Text', 'Cambria', 'Georgia'], generic: 'serif' },
  { id: 'didone', label: 'High-contrast serif', fonts: ['Didot', 'Bodoni MT', 'Bodoni 72', 'Noto Serif Display', 'Sylfaen', 'URW Bodoni'], generic: 'serif' },
  { id: 'times', label: 'Newspaper serif', fonts: ['Times New Roman', 'Times', 'Tinos', 'Liberation Serif', 'Nimbus Roman'], generic: 'serif' },
  { id: 'slab', label: 'Slab serif', fonts: ['Rockwell', 'Rockwell Nova', 'Roboto Slab', 'DejaVu Serif', 'Sitka Small'], generic: 'serif' },
  { id: 'mono', label: 'Code monospace', fonts: ['ui-monospace', 'SF Mono', 'Cascadia Code', 'Menlo', 'Consolas', 'DejaVu Sans Mono'], generic: 'monospace' },
  { id: 'typewriter', label: 'Typewriter monospace', fonts: ['Courier New', 'Courier', 'Nimbus Mono PS', 'Liberation Mono'], generic: 'monospace' },
  { id: 'hand', label: 'Handwriting', fonts: ['Segoe Print', 'Bradley Hand', 'Chilanka', 'TSCu_Comic', 'casual'], generic: 'cursive' },
];

// Pairings that contrast in structure but not in mood; a starting point, not a rule.
const PAIRS: [heading: string, body: string, why: string][] = [
  ['didone', 'humanist', 'A sharp, formal heading over warm, open body text.'],
  ['grotesque', 'transitional', 'Plain sans headings with a sturdy reading serif: the textbook look.'],
  ['oldstyle', 'system', 'A bookish heading that makes interface text feel less generic.'],
  ['geometric', 'oldstyle', 'Round, even headings against a serif with a calligraphic slant.'],
  ['slab', 'grotesque', 'Blocky headings with neutral text: confident and a little industrial.'],
  ['condensed', 'transitional', 'Tall, tight headlines over a comfortable serif, as in print news.'],
  ['mono', 'humanist', 'Technical headings with friendly prose, for documentation.'],
  ['classical', 'oldstyle', 'Two faces drawn from the same Roman proportions: quiet and formal.'],
  ['rounded', 'system', 'Soft headings over crisp interface text, for something approachable.'],
  ['times', 'grotesque', 'A traditional serif headline with clean sans text.'],
  ['transitional', 'transitional', 'One family for both, separated by size and weight alone.'],
];

const GENERIC = new Set(['system-ui', '-apple-system', 'ui-monospace', 'ui-rounded', 'casual']);
const cssName = (font: string) => (GENERIC.has(font) || /^[a-z-]+$/i.test(font) ? font : `"${font}"`);
const cssStack = (stack: Stack) => [...stack.fonts.map(cssName), stack.generic].join(', ');

/** Tells whether a named font is installed, by checking that it changes the width of a test string. */
function makeDetector() {
  const context = document.createElement('canvas').getContext('2d');
  const sample = 'mmMwWLliI0O&1 The quick brown fox';
  const width = (family: string) => {
    if (!context) return 0;
    context.font = `72px ${family}`;
    return context.measureText(sample).width;
  };
  const bases = ['monospace', 'serif', 'sans-serif'].map((base) => [base, width(base)] as const);
  return (font: string): boolean => Boolean(context) && bases.some(([base, plain]) => width(`${cssName(font)}, ${base}`) !== plain);
}

export const fontPairing: WebApp = {
  id: 'font-pairing',
  name: 'Font Pairing',
  description: 'Try a heading font against a body font using fonts already installed on devices, then copy the CSS. No web fonts are downloaded.',
  category: 'design',
  keywords: ['typography', 'font stack', 'typeface', 'heading and body', 'system fonts', 'font combination'],
  features: [
    '15 font stacks, from humanist sans to slab serif and handwriting',
    '11 suggested pairings, each with a reason',
    'Tells which font in each stack this device has',
    'Body size from 12 to 28 px, five type-scale ratios, heading weight and line height',
    'Type your own heading and paragraph into the sample',
    'Swap the heading and body fonts',
    'Copy the CSS as custom properties with a type scale',
  ],
  mount(root) {
    const scope = new Scope();
    const installed = makeDetector();
    const options = STACKS.map((stack) => [stack.id, stack.label] as const);
    const heading = select(options, PAIRS[0]![0]);
    const body = select(options, PAIRS[0]![1]);
    const base = numberInput(18, 12, 28);
    const ratio = select([['1.2', '1.2 (minor third)'], ['1.25', '1.25 (major third)'], ['1.333', '1.333 (fourth)'], ['1.5', '1.5 (fifth)'], ['1.618', '1.618 (golden)']], '1.333');
    const weight = select([['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['900', 'Black']], '700');
    const leading = numberInput(1.55, 1, 2.2, 0.05);
    const status = statusLine('');
    const title = h('h2', { className: 'head', textContent: 'A heading that sets the tone', spellcheck: false, attrs: { contenteditable: 'plaintext-only', 'aria-label': 'Sample heading, editable' } });
    const sub = h('h3', { className: 'head', textContent: 'And a smaller one beneath it' });
    const text = h('p', { className: 'body', spellcheck: false, attrs: { contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true' }, textContent: 'Body text does the long work, so judge it in a paragraph and not in a single word. Look at how the letters sit next to the heading: the two should differ enough to be told apart at a glance, and agree enough to belong on one page. Click this text or the heading to type your own.' });
    text.setAttribute('aria-label', 'Sample paragraph, editable');
    const specimen = h('div', { className: 'wa-specimen' }, title, sub, text);
    const resolved = h('div');
    const css = h('pre', { className: 'wa-pre', tabIndex: 0, attrs: { 'aria-label': 'CSS for this pairing' } });
    let cssText = '';
    let cursor = 0;

    const stackOf = (control: HTMLSelectElement) => STACKS.find((stack) => stack.id === control.value) ?? STACKS[0]!;
    const firstInstalled = (stack: Stack) => stack.fonts.filter((font) => !GENERIC.has(font)).find(installed);
    const apply = () => {
      const head = stackOf(heading), copy = stackOf(body);
      const size = readNumber(base, 18, 12, 28);
      const step = Number(ratio.value);
      const line = readNumber(leading, 1.55, 1, 2.2);
      const headCss = cssStack(head), bodyCss = cssStack(copy);
      Object.assign(text.style, { fontFamily: bodyCss, fontSize: `${size}px`, lineHeight: String(line) });
      Object.assign(title.style, { fontFamily: headCss, fontSize: `${(size * step ** 3).toFixed(1)}px`, fontWeight: weight.value, lineHeight: '1.1' });
      Object.assign(sub.style, { fontFamily: headCss, fontSize: `${(size * step).toFixed(1)}px`, fontWeight: weight.value, lineHeight: '1.25' });
      const describe = (label: string, stack: Stack) => {
        const found = firstInstalled(stack);
        return h('tr', {}, h('th', { scope: 'row', textContent: label }), h('td', { textContent: stack.label }),
          h('td', { textContent: found ?? (stack.fonts.some((font) => GENERIC.has(font)) ? `this device's own ${stack.generic} font` : `none of them; the browser's default ${stack.generic} font is used`) }));
      };
      resolved.replaceChildren(h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table words' },
        h('thead', {}, h('tr', {}, h('th', { scope: 'col', textContent: 'Role' }), h('th', { scope: 'col', textContent: 'Stack' }), h('th', { scope: 'col', textContent: 'Font used on this device' }))),
        h('tbody', {}, describe('Heading', head), describe('Body', copy)))));
      cssText = [
        ':root {', `  --font-heading: ${headCss};`, `  --font-body: ${bodyCss};`, '}',
        `body { font-family: var(--font-body); font-size: ${size / 16}rem; line-height: ${line}; }`,
        `h1, h2, h3 { font-family: var(--font-heading); font-weight: ${weight.value}; line-height: 1.15; }`,
        `h1 { font-size: ${+(step ** 3).toFixed(3)}em; }`, `h2 { font-size: ${+(step ** 2).toFixed(3)}em; }`, `h3 { font-size: ${+step.toFixed(3)}em; }`,
      ].join('\n');
      css.textContent = cssText;
    };
    for (const control of [heading, body, base, ratio, weight, leading]) control.addEventListener('input', () => { apply(); setStatus(status, ''); });
    const suggest = button('Suggest a pairing', () => {
      cursor = (cursor + 1) % PAIRS.length;
      const [h1, b1, why] = PAIRS[cursor]!;
      heading.value = h1;
      body.value = b1;
      apply();
      setStatus(status, `${stackOf(heading).label} with ${stackOf(body).label}. ${why}`);
    }, 'primary');
    const swap = button('Swap heading and body', () => {
      [heading.value, body.value] = [body.value, heading.value];
      apply();
      setStatus(status, 'Swapped.');
    });
    apply();
    setStatus(status, PAIRS[0]![2]);
    root.append(
      h('div', { className: 'wa-row end' }, field('Heading font', heading), field('Body font', body)),
      row(suggest, swap), status, specimen,
      h('div', { className: 'wa-row end' }, field('Body size (px)', base, '12 to 28.'), field('Size steps', ratio), field('Heading weight', weight), field('Line height', leading, '1 to 2.2.')),
      resolved,
      h('h3', { textContent: 'CSS' }), css, row(copyButton(() => cssText, 'Copy CSS')),
      note('Each choice is a list of fonts that ship with macOS, Windows, Linux, iOS or Android; a device uses the first one it has, so the page looks slightly different on each. Nothing is fetched from a font service.'),
    );
    return scope.dispose;
  },
};
