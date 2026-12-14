// Which tools a page lists as Related, and in what order.
import { placeOf, SECTIONS } from '../../src/taxonomy.ts';
/** A page's name, search words and, for a preset of a general tool, that tool's id. */
export type Find = (id: string) => { name: string; keywords: readonly string[]; hub?: string } | undefined;

/**
 * For each preset tool (Markdown to Word), the general tool on the same engine with nothing fixed (Document
 * Converter), when there is exactly one.
 */
export function hubsOf(list: readonly { id: string; engine: unknown; preset?: Record<string, unknown> }[]): Map<string, string> {
  const general = new Map<unknown, string[]>();
  for (const tool of list) if (Object.keys(tool.preset ?? {}).length === 0) general.set(tool.engine, [...(general.get(tool.engine) ?? []), tool.id]);
  const hubs = new Map<string, string>();
  for (const tool of list) {
    const found = general.get(tool.engine);
    if (Object.keys(tool.preset ?? {}).length > 0 && found?.length === 1) hubs.set(tool.id, found[0]!);
  }
  return hubs;
}

const OPPOSITES: [string, string][] = [['encode', 'decode'], ['encoder', 'decoder'], ['escape', 'unescape'], ['flatten', 'unflatten'],
  ['minify', 'beautify'], ['minifier', 'beautifier'], ['encrypt', 'decrypt'], ['compress', 'decompress'], ['merge', 'split'], ['zip', 'unzip']];

/** How near two tool ids are: their counterpart scores highest, then each word they share. */
function closeness(a: string, b: string, find: Find): number {
  const words = (id: string) => id.split('-');
  const [x, y] = [words(a), words(b)];
  const to = (list: string[]) => list.indexOf('to');
  const swapped = to(x) > 0 && to(y) > 0 && x.slice(0, to(x)).join('-') === y.slice(to(y) + 1).join('-') && x.slice(to(x) + 1).join('-') === y.slice(0, to(y)).join('-');
  const opposite = OPPOSITES.some(([one, two]) => [[one, two], [two, one]].some(([p, q]) => {
    const i = x.indexOf(p!);
    return i >= 0 && y.join('-') === [...x.slice(0, i), q!, ...x.slice(i + 1)].join('-');
  }));
  // Generic words (size, grade, cost) say little on their own: shoe-size and position-size share only a word.
  const shared = x.filter((word) => word !== 'to' && !COMMON.has(word) && !WEAK.has(word) && y.includes(word)).length;
  // Words the two share in their names and keywords count too, at a lower weight, so a tool whose id
  // shares nothing (nanoid) still sits beside the tools about the same thing.
  const [m, n] = [topicWords(a, find), topicWords(b, find)];
  // Words already counted from the ids are not counted again (half-life and split-pdf-in-half share only 'half').
  const topical = [...m].filter((word) => n.has(word) && !(x.includes(word) && y.includes(word))).length;
  return (swapped || opposite ? 10 : 0) + shared * 2 + Math.min(topical, 4);
}

const COMMON = new Set(['to', 'of', 'in', 'on', 'by', 'or', 'is', 'it', 'as', 'at', 'an', 'be', 'my', 'no', 'the', 'and', 'for', 'from', 'with', 'into', 'your', 'tool', 'tools', 'online', 'free', 'generator', 'converter', 'calculator', 'checker', 'maker', 'viewer', 'editor']);
/** Whether two ids share a word that names their subject (jwt, base64), not a generic one. */
const sharesName = (a: string, b: string): boolean => {
  const mine = a.split('-').filter((word) => word.length > 1 && !COMMON.has(word) && !WEAK.has(word));
  return b.split('-').some((word) => mine.includes(word));
};
const WEAK = new Set(['size', 'grade', 'cost', 'price', 'rate', 'time', 'date', 'number', 'value', 'count', 'type', 'score', 'table', 'list', 'photo', 'picture', 'background', 'remover', 'changer', 'flip', 'reverse', 'numbers', 'chart', 'screen', 'converter', 'line', 'maker', 'remove', 'note', 'voice', 'effect', 'split', 'splitter', 'extractor', 'text', 'noise', 'finder', 'solver', 'test', 'tester', 'formatter', 'card', 'link', 'grid', 'sign', 'square', 'error', 'volume', 'triangle', 'data', 'cubic', 'distance', 'ratio', 'percentage', 'speed', 'economy', 'room', 'split', 'mix', 'country', 'baby']);
/** Words of search phrases ("how much water a day", "litres of paint") that say nothing about the subject. */
const FILLER = new Set(['how', 'much', 'many', 'what', 'which', 'when', 'where', 'why', 'do', 'does', 'can', 'need', 'per', 'day', 'daily', 'week', 'litres', 'liters', 'one', 'two', 'three', 'calculate', 'calc', 'find', 'get', 'make', 'best', 'easy', 'quick', 'simple', 'new', 'use', 'using']);
const topicCache = new Map<string, Set<string>>();
function topicWords(id: string, find: Find): Set<string> {
  let words = topicCache.get(id);
  if (!words) {
    const entry = find(id);
    const text = [entry?.name ?? id, ...(entry?.keywords ?? [])].join(' ').toLowerCase();
    words = new Set(text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !COMMON.has(word) && !FILLER.has(word)));
    topicCache.set(id, words);
  }
  return words;
}

/**
 * The tools listed under Related: the page's counterpart and closest tools first, from its own job group and,
 * when that has few on the same subject, from the rest of its section. Shared by the prerender and the page,
 * so the list is the same before and after the page's script runs.
 */
/**
 * Neighbours no word match finds (macros and calories, an air conditioner and the power it draws). Each pair
 * works both ways and comes right after the page's own tool.
 */
const NEIGHBOURS: [string, string][] = [
  ['paper-sizes', 'dpi-calculator'], ['paper-sizes', 'aspect-ratio'],
  ['power-converter', 'electricity-cost-calculator'], ['btu-calculator', 'electricity-cost-calculator'], ['btu-calculator', 'power-converter'],
  ['macro-calculator', 'calorie-calculator'], ['fuel-economy-converter', 'fuel-cost-calculator'],
  ['tv-size-distance', 'screen-size-reference'], ['tv-size-distance', 'aspect-ratio'],
  ['answer-ball', 'coin-flip'], ['answer-ball', 'random-picker'], ['inflation-by-country', 'inflation-calculator'],
  ['slugify', 'case-convert'], ['calorie-calculator', 'bmi-calculator'], ['calorie-calculator', 'protein-calculator'], ['calorie-calculator', 'calories-burned'],
  ['whiteboard', 'mind-map'], ['diagram-editor', 'mind-map'], ['sticker-maker', 'remove-background'],
  // Phone numbers: contacts, not phone pictures (phone-mockup shares only the word).
  ['phone-number-formatter', 'csv-to-vcf'], ['phone-number-formatter', 'vcf-to-csv'],
  ['angle-converter', 'unit-circle'], ['browser-info', 'screen-size-reference'],
  ['pdf-size-analyzer', 'pdf-compress'], ['pdf-size-analyzer', 'pdf-repack'], ['pdf-mail-merge', 'pdf-form-data-export'],
  ['exif-viewer', 'remove-metadata'], ['fancy-to-plain-text', 'fancy-text-generator'], ['fancy-to-plain-text', 'glitch-text-remover'],
  ['aspect-ratio', 'resolution-calculator'],
];
/**
 * Neighbours that only the first page lists: a crontab page wants time tools, but every time-zone page does not
 * want the cron explainer at the top.
 */
const NEXT_TO: [string, string][] = [
  ['whiteboard', 'pixel-art-maker'], ['whiteboard', 'photo-editor'], ['phone-number-formatter', 'whatsapp-link'],
  ['angle-converter', 'protractor'], ['browser-info', 'responsive-tester'],
  ['cron-helper', 'timestamp-convert'], ['cron-helper', 'timezone-converter'], ['cron-helper', 'iso-8601-formatter'],
  ['image-drop-shadow', 'remove-background'], ['image-drop-shadow', 'image-opacity'],
  ['bitrate-calculator', 'video-compress'], ['bitrate-calculator', 'audio-converter'],
  ['pdf-split-by-size', 'pdf-compress'], ['pdf-mail-merge', 'pdf-flatten'], ['exif-viewer', 'image-metadata'],
  ['aspect-ratio', 'image-resize'],
];
const neighbours = (id: string): string[] => [
  ...NEIGHBOURS.flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : [])),
  ...NEXT_TO.flatMap(([a, b]) => (a === id ? [b] : [])),
];

export function relatedTools(pageId: string, targetId: string, find: Find): { items: { id: string }[]; section: { slug: string; title: string; heading: string } } | undefined {
  // A preset page (Markdown to Word) is placed and ranked as itself, and its underlying tool (Document
  // Converter, which does every pair) comes first when that tool has a page of its own.
  const place = placeOf(pageId) ?? placeOf(targetId);
  if (!place) return undefined;
  // An alias page (guitar-chord-finder) is ranked by its tool's id: its own wording (finder, golden, window)
  // is written for searchers and pulls in tools that share only a word.
  const rankBy = find(targetId) ? targetId : pageId;
  const hubId = pageId !== targetId ? targetId : find(pageId)?.hub;
  const hub = hubId && hubId !== pageId && placeOf(hubId) ? [{ id: hubId }] : [];
  const candidates = place.group.items.filter((item) => item.id !== pageId && item.id !== targetId && item.id !== hubId);
  // A tool's counterpart (encode and decode, a-to-b and b-to-a) and its closest names come first; the
  // group's own order breaks ties.
  // Ties go to the tools listed nearest the page in its group, which keeps sub-topics together (the PDF
  // inspectors sit next to each other, the viewers elsewhere).
  const own = place.group.items.findIndex((item) => item.id === pageId || item.id === targetId);
  const ranked = candidates
    .map((item) => ({ item, index: Math.abs(place.group.items.indexOf(item) - own), score: closeness(rankBy, item.id, find) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // A tool alone in its group on its subject (nanoid among the SQL tools) borrows close tools from the rest of
  // its section first.
  const near = ranked.filter((entry) => entry.score >= 2);
  if (near.length < 3) {
    const seen = new Set([pageId, targetId, ...(hubId ? [hubId] : []), ...near.map((entry) => entry.item.id)]);
    const wider = place.section.groups.flatMap((group) => group.items)
      .filter((item) => !seen.has(item.id) && (seen.add(item.id), true))
      .map((item, index) => ({ item, index, score: closeness(rankBy, item.id, find) }))
      // Outside its own group a tool must share more than one word (shoe-size and position-size share only "size").
      .filter((entry) => entry.score >= 3)
      .sort((a, b) => b.score - a.score || a.index - b.index);
    near.push(...wider.slice(0, 3 - near.length));
  }
  // Close relatives filed under another section (JWT decode in security, sign and verify in developer) are
  // borrowed too, but only when they share a real name word and much else.
  const taken = new Set([pageId, targetId, ...(hubId ? [hubId] : []), ...near.map((entry) => entry.item.id)]);
  const kin = SECTIONS.filter((section) => section !== place.section)
    .flatMap((section) => section.groups.flatMap((group) => group.items))
    .filter((item) => !taken.has(item.id) && (taken.add(item.id), true))
    .map((item, index) => ({ item, index, score: closeness(rankBy, item.id, find) }))
    .filter((entry) => entry.score >= 3 && sharesName(rankBy, entry.item.id))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 2);
  const picked = neighbours(rankBy).filter((id) => id !== pageId && id !== hubId && placeOf(id)).map((id) => ({ id }));
  const items = [...hub, ...picked, ...[...near, ...kin, ...ranked.filter((entry) => !near.includes(entry))].map(({ item }) => item).filter((item) => !picked.some((p) => p.id === item.id))].slice(0, 5);
  return { items, section: place.section };
}

/** The link under Related: "All PDF tools", "All image tools", from the section's own heading. */
export const sectionLink = (heading: string): string =>
  `All ${/^[A-Z][a-z]/.test(heading) ? heading[0]!.toLowerCase() + heading.slice(1) : heading} →`;
