import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine } from '../../registry.ts';
import { readColor } from './colorkit.ts';
import { escapeXml, inRange, toHex } from './util.ts';

// Search the Lucide icon set (ISC licence, https://lucide.dev; about 2,500 icons on a 24 x 24
// grid drawn with strokes). The data is src/data/lucide-icons.txt, built by scripts/build-icons.ts.

export const ICON_CREDIT = 'Lucide (lucide.dev), ISC licence';

interface Icon { name: string; tags: string[]; body: string }

let loaded: Promise<Icon[]> | undefined;

export function parseIcons(text: string): Icon[] {
  return text.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => {
    const [name, tags, body] = line.split('\t');
    return { name: name!, tags: tags ? tags.split(',') : [], body: body! };
  });
}

const loadIcons = (platform: Platform) => (loaded ??= need(platform, 'icons')().then(parseIcons));

function score(icon: Icon, words: string[], phrase: string): number {
  if (icon.name === phrase.replace(/ /g, '-')) return 1000;
  let total = 0;
  for (const word of words) {
    const parts = icon.name.split('-');
    let best = 0;
    if (parts.includes(word)) best = 60;
    else if (icon.name.startsWith(word)) best = 45;
    else if (icon.name.includes(word)) best = 30;
    if (icon.tags.includes(word)) best = Math.max(best, 25);
    else if (icon.tags.some((tag) => tag.split(' ').includes(word))) best = Math.max(best, 15);
    else if (best === 0 && icon.tags.some((tag) => tag.includes(word))) best = 5;
    if (best === 0) return 0;
    total += best;
  }
  if (icon.tags.includes(phrase)) total += 20;
  return total;
}

export const iconSearch: Engine = {
  id: 'icon-search',
  params: {
    input: { type: 'string', description: 'What the icon shows, such as "home", "arrow right" or "trash"; an exact icon name gives that icon first.', required: true },
    count: { type: 'number', description: 'Most icons to return (1-60).', default: 12 },
    size: { type: 'number', description: 'Width and height of each SVG in pixels (8-512).', default: 24 },
    color: { type: 'string', description: 'Stroke colour; currentColor takes the colour of the surrounding text.', default: 'currentColor' },
    strokeWidth: { type: 'number', description: 'Line thickness on the 24-unit grid (0.5-4).', default: 2 },
  },
  async run(args, platform) {
    const phrase = String(args.input).trim().toLowerCase().replace(/\s+/g, ' ');
    if (!phrase) throw new ToolError('Say what the icon should show, such as "home" or "arrow right"');
    const count = inRange('count', args.count, 1, 60, true);
    const size = inRange('size', args.size, 8, 512, true);
    const strokeWidth = inRange('strokeWidth', args.strokeWidth, 0.5, 4);
    const color = String(args.color).trim() === 'currentColor' ? 'currentColor' : toHex({ ...readColor(args.color, 'color'), a: 1 });
    const icons = await loadIcons(platform);
    const words = phrase.split(/[\s-]+/).filter(Boolean);
    const matches = icons.map((icon) => ({ icon, score: score(icon, words, phrase) }))
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score || a.icon.name.length - b.icon.name.length || a.icon.name.localeCompare(b.icon.name));
    if (!matches.length) return { text: `No icon matches "${args.input}". Try a simpler word, such as "user", "mail" or "chart".`, data: { total: 0, icons: [] } };
    const shown = matches.slice(0, count).map(({ icon }) => ({
      name: icon.name,
      tags: icon.tags,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${icon.body}</svg>`,
    }));
    // A contact sheet of the results for the page, drawn in a dark grey.
    const columns = Math.min(6, shown.length);
    const rows = Math.ceil(shown.length / columns);
    const cell = 120;
    const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${columns * cell}" height="${rows * cell}" viewBox="0 0 ${columns * cell} ${rows * cell}"><title>Icons for ${escapeXml(phrase)}</title><rect width="100%" height="100%" fill="#ffffff"/>${shown.map((icon, i) => {
      const x = (i % columns) * cell;
      const y = Math.floor(i / columns) * cell;
      const label = icon.name.length > 18 ? `${icon.name.slice(0, 17)}…` : icon.name;
      return `<g transform="translate(${x + 40} ${y + 24}) scale(1.6667)" fill="none" stroke="#1f2937" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${matches[i]!.icon.body}</g><text x="${x + cell / 2}" y="${y + 100}" font-family="sans-serif" font-size="11" fill="#4b5563" text-anchor="middle">${escapeXml(label)}</text>`;
    }).join('')}</svg>`;
    const text = [
      `${matches.length} icon${matches.length === 1 ? '' : 's'} match "${args.input}"${matches.length > count ? `; the first ${count}` : ''}. Icons from ${ICON_CREDIT}: free to use, keep the licence notice when you redistribute the set.`,
      ...shown.map((icon) => `\n${icon.name}\n${icon.svg}`),
    ].join('\n');
    return { text, data: { total: matches.length, credit: ICON_CREDIT, icons: shown, svg: sheet } };
  },
};
