// Which tools a page lists as Related, and in what order; which preset pages it lists; and the other names
// it is known by.
import { aliases, type Alias } from '../../src/aliases.ts';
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

// ----- preset pages -----

const presetPages = new Map<string, Alias[]>();
const otherNames = new Map<string, string[]>();
for (const alias of aliases) {
  if (alias.preset) presetPages.set(alias.target, [...(presetPages.get(alias.target) ?? []), alias]);
  else otherNames.set(alias.target, [...(otherNames.get(alias.target) ?? []), alias.name]);
}

/**
 * The preset pages of a tool or app: the addresses that open it with its options set for one job (lbs-to-kg for
 * weight-converter, 5-minute-timer for timer), in the order src/aliases.ts lists them. A name the tool merely
 * also goes by (json-formatter for json-format) sets no option and is not one of them.
 */
export const presetsOf = (targetId: string): readonly Alias[] => presetPages.get(targetId) ?? [];

/** The presets a page lists: every preset of its tool or app, but for the page itself. */
export const presetLinks = (pageId: string, targetId: string): { id: string; name: string }[] =>
  presetsOf(targetId).filter((alias) => alias.id !== pageId).map(({ id, name }) => ({ id, name }));

// ----- other names -----

/** How many names the "Also called" line holds at most. */
const MOST_NAMES = 6;

const singular = (word: string): string =>
  word.length > 3 ? word.replace(/ies$/, 'y').replace(/(ss|x|ch|sh|z)es$/, '$1').replace(/([^s])s$/, '$1') : word;
/** The words of a name for comparing: lower case, split at hyphens and other marks, simple plurals cut, articles dropped. */
const wordsOf = (text: string): string[] =>
  text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter((word) => word && !/^(a|an|the)$/.test(word)).map(singular);

/** Whether the words stand together in the text, in order. Written as one word they still match (time zone, timezone). */
function within(words: string[], text: string[]): boolean {
  const joined = words.join('');
  for (let start = 0; start < text.length; start++) {
    let run = '';
    for (let at = start; at < text.length && run.length < joined.length; at++) run += text[at];
    if (run === joined) return true;
  }
  return false;
}

/** Whether the words all stand in the text in that order, with others between or not (fit to gpx in "FIT and TCX to GPX"). */
function inOrder(words: string[], text: string[]): boolean {
  let at = 0;
  for (const word of text) if (word === words[at]) at++;
  return at === words.length;
}

/** The last word of a search phrase that names a tool (a "json beautifier", a "height converter", a "typing test"). */
const KINDS = new Set(['analyser', 'analyzer', 'balancer', 'beautifier', 'booster', 'builder', 'calculator', 'changer', 'checker', 'chopper',
  'cleaner', 'clock', 'compiler', 'compressor', 'converter', 'counter', 'creator', 'cropper', 'cutter', 'decoder', 'detector', 'diff', 'editor',
  'encoder', 'eraser', 'estimator', 'evaluator', 'explorer', 'extractor', 'filler', 'finder', 'formatter', 'generator', 'grader', 'identifier',
  'inspector', 'interpreter', 'joiner', 'lookup', 'maker', 'merger', 'minifier', 'mockup', 'optimiser', 'optimizer', 'organiser', 'organizer',
  'parser', 'picker', 'planner', 'player', 'playground', 'preview', 'quiz', 'reader', 'recorder', 'remover', 'resizer', 'ruler', 'sandbox',
  'scanner', 'sequencer', 'simulator', 'solver', 'sorter', 'splitter', 'stitcher', 'synthesizer', 'test', 'tester', 'timer', 'tracker',
  'translator', 'trimmer', 'tuner', 'validator', 'verifier', 'viewer', 'writer']);
/** Phrases that end like a tool's name and name something else: what reads a page aloud, what a 3D print is for. */
const OTHER_THINGS = new Set(['screen reader', 'cookie cutter']);
/** The first word of a search phrase that says the job again with another verb ("combine pdf" for Merge PDFs). */
const VERBS = new Set(['add', 'analyse', 'analyze', 'beautify', 'build', 'calculate', 'change', 'check', 'clean', 'combine', 'compare', 'compress',
  'count', 'create', 'crop', 'cut', 'decode', 'decrypt', 'delete', 'detect', 'edit', 'encode', 'encrypt', 'export', 'extract', 'find',
  'fix', 'flip', 'format', 'generate', 'identify', 'join', 'make', 'merge', 'minify', 'open', 'optimise', 'optimize', 'parse', 'read', 'reduce',
  'remove', 'rename', 'reorder', 'repair', 'replace', 'resize', 'reverse', 'rotate', 'scale', 'shrink', 'sort', 'split', 'strip', 'trim',
  'unlock', 'unzip', 'validate', 'verify', 'view']);
/** Words that tie a phrase together and name nothing. */
const SMALL = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'from', 'as', 'for', 'with', 'and', 'or', 'to', 'into', 'by']);
/** After "to", these make a purpose or an order (minutes to read, last to first, round to nearest), not a conversion. */
const NOT_A_FORMAT = new Set(['attend', 'be', 'buy', 'cook', 'do', 'drink', 'eat', 'email', 'first', 'get', 'go', 'have', 'know', 'last', 'learn',
  'make', 'meet', 'nearest', 'pay', 'read', 'say', 'see', 'send', 'skip', 'take', 'use', 'watch', 'write']);
const QUESTION = /^(how|what|when|where|which|why|who|whose|is|are|can|do|does|should|will)\b/;

/**
 * Whether a search word reads as a name for the tool. Keywords were written as hints for the search box, and most
 * are a subject, a feature or a file type (crop, aspect ratio, 16:9), which is not what the tool is called. Three
 * kinds are names: one ending in what the tool is (json beautifier), a conversion (jpeg to png), and another verb
 * with the words of the tool's own names (combine pdf for Merge PDFs). Single words, questions and everything
 * else are left out.
 */
function readsAsName(keyword: string, named: Set<string>): boolean {
  const phrase = keyword.trim().toLowerCase();
  const words = phrase.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 5 || QUESTION.test(phrase) || OTHER_THINGS.has(phrase)) return false;
  if (KINDS.has(words.at(-1)!)) return true;
  const to = words.indexOf('to');
  if (to > 0 && to < words.length - 1) return !NOT_A_FORMAT.has(words[to + 1]!) && !words.includes('from');
  return VERBS.has(words[0]!) && words.slice(1).every((word) => SMALL.has(word) || wordsOf(word).every((part) => named.has(part)));
}

/** How the page itself writes a word with capitals after its first letter: PDF, WebP, iPhone. */
function spellings(texts: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const text of texts) {
    for (const [word] of text.matchAll(/[\p{L}\p{N}]+/gu)) {
      if (/\p{Lu}/u.test(word.slice(1)) && !found.has(word.toLowerCase())) found.set(word.toLowerCase(), word);
    }
  }
  return found;
}

/** Every page's name and address as compared words, with the tool or app each belongs to. */
let named: Map<string, string> | undefined;
function pageNames(find: Find): Map<string, string> {
  if (named) return named;
  named = new Map();
  const key = (text: string) => wordsOf(text).join(' ');
  for (const section of SECTIONS) for (const group of section.groups) for (const { id } of group.items) {
    named.set(key(id), id);
    const name = find(id)?.name;
    if (name) named.set(key(name), id);
  }
  // A preset page is a page of its own; another name for a tool belongs to that tool.
  for (const alias of aliases) for (const text of [alias.id, alias.name]) named.set(key(text), alias.preset ? alias.id : alias.target);
  return named;
}

/**
 * The other names a tool or app goes by, for the "Also called" line under its intro: the names of the pages that
 * are only another name for it (JSON Formatter for JSON Format), then those of its search words that read as a
 * name. Anything its own name or intro already says is left out, as are a name that only repeats one already
 * taken and the name of another page; the list stops at six, and is empty when nothing is left.
 */
export function alsoCalled(page: { id: string; name: string; description: string; keywords: readonly string[] }, find: Find): string[] {
  const names = otherNames.get(page.id) ?? [];
  const nameWords = wordsOf(page.name);
  // The empty word keeps a phrase from matching across the end of the name into the intro.
  const pageWords = [...nameWords, '', ...wordsOf(page.description)];
  const ownWords = new Set([...nameWords, ...names.flatMap(wordsOf)]);
  const spelt = spellings([page.name, ...names, ...presetsOf(page.id).map((alias) => alias.name), page.description]);
  const asWritten = (keyword: string) => keyword.trim().replace(/[\p{L}\p{N}]+/gu, (word) => {
    const lower = word.toLowerCase();
    return spelt.get(lower) ?? (lower.endsWith('s') && spelt.has(lower.slice(0, -1)) ? `${spelt.get(lower.slice(0, -1))}s` : word);
  });
  const others = pageNames(find);
  const taken: { text: string; words: string[] }[] = [];
  const offer = (text: string, searchWord = false) => {
    if (taken.length >= MOST_NAMES) return;
    const words = wordsOf(text);
    if (words.length === 0 || within(words, pageWords)) return;
    // A conversion names a direction (hex to rgb, rgb to hex), so it repeats the title only with the title's
    // words in the title's order; as a search word it may start "convert" and still be the title (convert word to
    // markdown). Any other name with only the title's words, or only those of a name already taken, says nothing
    // new (format json, pretty print json after json pretty print).
    const ordered = words.includes('to');
    const said = searchWord && words[0] === 'convert' ? words.slice(1) : words;
    if (ordered ? inOrder(said, nameWords) : words.every((word) => nameWords.includes(word))) return;
    if (taken.some((other) => within(words, other.words) || (!ordered && words.every((word) => other.words.includes(word))))) return;
    // The name of another page (PSD Viewer on the PSD to PNG page) would send a reader to the wrong one.
    if ((others.get(words.join(' ')) ?? page.id) !== page.id) return;
    taken.push({ text, words });
  };
  for (const other of names) offer(other);
  for (const keyword of page.keywords) if (readsAsName(keyword, ownWords)) offer(asWritten(keyword), true);
  return taken.map((entry) => entry.text);
}
