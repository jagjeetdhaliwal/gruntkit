// Which tools a page lists as Related, and in what order; which preset pages it lists; and the other names
// it is known by.
import { aliases, getAlias, type Alias } from '../../src/aliases.ts';
import { placeOf, SECTIONS } from '../../src/taxonomy.ts';
/** A page's name, intro, search words and, for a preset of a general tool, that tool's id. */
export type Find = (id: string) => { name: string; description?: string; keywords: readonly string[]; hub?: string } | undefined;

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
  // A preset page that is a copy of another (Alias.copyOf) is another name for that page, as a name with no preset is for its tool.
  if (alias.copyOf) otherNames.set(alias.copyOf, [...(otherNames.get(alias.copyOf) ?? []), alias.name]);
  else if (alias.preset) presetPages.set(alias.target, [...(presetPages.get(alias.target) ?? []), alias]);
  else otherNames.set(alias.target, [...(otherNames.get(alias.target) ?? []), alias.name]);
}

/**
 * The preset pages of a tool or app: the addresses that open it with its options set for one job (lbs-to-kg for
 * weight-converter, 5-minute-timer for timer), in the order src/aliases.ts lists them. A name the tool merely
 * also goes by (json-formatter for json-format) sets no option and is not one of them, and nor is a preset page
 * that is a copy of another (Alias.copyOf): no list links to it.
 */
export const presetsOf = (targetId: string): readonly Alias[] => presetPages.get(targetId) ?? [];

/** The names of the preset pages that are copies of a preset page (Alias.copyOf), for its "Also called" line. */
export const copiesOf = (pageId: string): string[] => (getAlias(pageId)?.preset ? otherNames.get(pageId) ?? [] : []);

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
/** Words that tie a phrase together and name nothing. A name writes them in lower case unless it starts with one. */
const SMALL = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'from', 'as', 'at', 'for', 'with', 'and', 'or', 'to', 'into', 'by', 'per', 'vs']);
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

// A search word is typed in lower case (eml to pdf, group maker); under "Also called" it stands beside real names
// (MSG to PDF Converter) and is written as one. How a word is written is read from the names and intros of the
// pages themselves; only four spellings that none of them shows are listed (UNWRITTEN).

const capitals = (word: string): number => word.replace(/[^\p{Lu}]/gu, '').length;
const capitalised = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
/** A capital after the first letter: PDF, WebP, iPhone, kW. A capital only in front may just start a sentence or a name. */
const innerCapital = (word: string): boolean => /\p{Lu}/u.test(word.slice(1));
const PLAIN_START = /^\p{Lu}[^\p{Lu}]*$/u;

/**
 * The words of a name as it writes them, without the brackets and commas around them: "(KB)" is KB, and mmol/L is
 * two. Words joined by a hyphen or a dot stay one (kebab-case, clip-path, robots.txt): their parts are not words
 * of the name.
 */
const tokensOf = (name: string): string[] =>
  name.split(/[\s/]+/).map((token) => token.replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
const JOINED = /[^\p{L}\p{N}]/u;

/** Each word of a sentence as written, and whether it starts a sentence (where a capital says nothing). */
function* wordsIn(text: string): Generator<{ word: string; starts: boolean; dotted: boolean }> {
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const before = text.slice(0, match.index).trimEnd();
    yield {
      word: match[0],
      starts: before === '' || /[.!?:]$/.test(before),
      // ".docx" after a space or a bracket is a file extension.
      dotted: /(^|[\s(,/])\.$/.test(text.slice(Math.max(0, match.index - 2), match.index)),
    };
  }
}

/**
 * The spelling most often counted for each word; of two counted equally, the one with more capitals. Lower case
 * wins only when it is written at least twice as often as any capital, a capital at the front of a name included:
 * "cm" and "jq" stay as they are, "case" (Sentence case, but Title Case Converter) and "docker" (docker run to
 * Compose, but Docker Compose Validator) do not.
 */
function mostWritten(counts: Map<string, Map<string, number>>, fronts = new Map<string, number>()): Map<string, string> {
  const best = new Map<string, string>();
  for (const [key, forms] of counts) {
    const ranked = [...forms].sort((a, b) => b[1] - a[1] || capitals(b[0]) - capitals(a[0]));
    const [top, times] = ranked[0]!;
    const withCapital = ranked.filter(([form]) => capitals(form) > 0);
    const capital = withCapital.reduce((sum, [, n]) => sum + n, 0) + (fronts.get(key) ?? 0);
    best.set(key, capitals(top) === 0 && times < 2 * capital ? withCapital[0]?.[0] ?? capitalised(top) : top);
  }
  return best;
}
function count(counts: Map<string, Map<string, number>>, spelling: string): void {
  const key = spelling.toLowerCase();
  const forms = counts.get(key) ?? new Map<string, number>();
  counts.set(key, forms.set(spelling, (forms.get(spelling) ?? 0) + 1));
}

interface Written {
  /** How the names of the site's pages write a word, or words joined by a mark: Excel, PDF, kg, kebab-case, km/h. */
  names: Map<string, string>;
  /** How the intros write a word in mid-sentence: API, Hz, ft, and every ordinary word in lower case. */
  texts: Map<string, string>;
  /** What the intros write after a dot: file extensions (.docx, .eml). */
  extensions: Set<string>;
}
let written: Written | undefined;
/** How the site's own names and intros write each word, counted once over every tool, app and other name. */
function writtenBy(find: Find): Written {
  if (written) return written;
  const [names, texts] = [new Map<string, Map<string, number>>(), new Map<string, Map<string, number>>()];
  const fronts = new Map<string, number>();
  const extensions = new Set<string>();
  const pages = SECTIONS.flatMap((section) => section.groups.flatMap((group) => group.items.map((item) => find(item.id))));
  for (const name of [...pages.map((page) => page?.name ?? ''), ...aliases.map((alias) => alias.name)]) {
    tokensOf(name).forEach((token, at) => {
      // A name starts with a capital whatever the word, so "Merge" in front says little; "cm" or "PDF" in front does.
      if (at > 0 || !PLAIN_START.test(token)) count(names, token);
      else fronts.set(token.toLowerCase(), (fronts.get(token.toLowerCase()) ?? 0) + 1);
      // Of words joined by a hyphen, the parts in capitals are words of their own: PDF in PDF-to-Word.
      if (JOINED.test(token)) for (const part of token.split(/[^\p{L}\p{N}]+/u)) if (innerCapital(part)) count(names, part);
    });
  }
  for (const page of pages) {
    for (const { word, starts, dotted } of wordsIn(page?.description ?? '')) {
      if (dotted && /^[a-z0-9]{2,5}$/.test(word)) extensions.add(word);
      else if (!starts || innerCapital(word)) count(texts, word);
    }
  }
  written = { names: mostWritten(names, fronts), texts: mostWritten(texts), extensions };
  return written;
}

/**
 * A search word written as a name. Each word is spelt by the first of these that applies: as the page itself writes
 * it with a capital (vCard, Nm, English), or in any case when it is a symbol of up to three letters with no vowel
 * (hp, cc); a small word (to, and, of) in lower case unless it comes first; as the page's own name writes it
 * (mmol); as the names of the site's pages write it (Excel, EML, kg, kebab-case), though a file type that most
 * intros write as a plain word is the plain word (Fit to Square); a number with its unit (50KB, 144Hz); letters
 * with a number in capitals (PS5, ID3); as the intros write an abbreviation (API) or a file extension (DOCX, from
 * ".docx"); a symbol as the intros write it (ft, rpm, Hz), else in capitals (SSL, DMS); two letters that are no
 * word, and three that no page writes and that are one whole side of a conversion, in capitals (OG, IGS to STL);
 * and any other word with a capital in front.
 */
function asName(keyword: string, own: Own, all: Written): string {
  const spell = (word: string, first: boolean, part: boolean, side: boolean): string => {
    const key = word.toLowerCase();
    const mine = own.names.get(key) ?? own.intro.get(key);
    const symbol = key.length <= 3 && !/[aeiouy]/.test(key);
    if (mine && (capitals(mine) > 0 || symbol)) return mine;
    // A small word stands between others; in front, or joined to another by a mark (PDF/A), it has its capital.
    if (SMALL.has(key)) return first || part ? capitalised(key) : key;
    // In its own name the page may write a word in lower case (mmol, cm): a unit or a piece of code.
    if (own.names.has(key)) return own.names.get(key)!;
    if (UNWRITTEN.has(key)) return UNWRITTEN.get(key)!;
    const text = all.texts.get(key);
    const named = all.names.get(key);
    // FIT and STEP are file types in some names and plain words in most intros: on a page that does not write
    // the file type, the plain word is meant (fit to square, step sequencer).
    if (named && innerCapital(named) && text && capitals(text) === 0) return capitalised(key);
    if (named) return named;
    if (/^\d+$/.test(key)) return word;
    // A letter on its own is a name (F test, V scale), as "x" between two numbers is not.
    if (key.length === 1) return key.toUpperCase();
    // A number with its unit takes the unit's spelling (50KB, 144Hz); with one letter it stays as typed (1080p, 2x).
    const unit = /^(\d+)([a-z]{2,})$/.exec(key);
    if (unit) {
      const spelt = own.names.get(unit[2]!) ?? own.intro.get(unit[2]!) ?? all.names.get(unit[2]!) ?? all.texts.get(unit[2]!);
      return spelt ? `${unit[1]}${spelt}` : word;
    }
    if (/^\d/.test(key)) return word;
    if (/^[a-z]{1,4}\d[a-z0-9]*$/.test(key)) return key.toUpperCase();
    if (text && innerCapital(text)) return text;
    if (all.extensions.has(key)) return key.toUpperCase();
    // The page writes PDF or GIF; a search word may say PDFs or GIFs.
    const one = key.endsWith('s') && !text ? own.names.get(key.slice(0, -1)) ?? own.intro.get(key.slice(0, -1)) ?? all.names.get(key.slice(0, -1)) : undefined;
    if (one && innerCapital(one)) return `${one}s`;
    if (symbol) return text ?? key.toUpperCase();
    // Two letters are an abbreviation (OG, EZ, AB) unless they are a word; three that no page writes are one when
    // they are all there is on one side of a conversion (IGS to STL, GPA to percentage).
    if ((key.length === 2 && !TWO_LETTERS.has(key)) || (key.length === 3 && !text && side)) return key.toUpperCase();
    return capitalised(word);
  };
  const tokens = keyword.trim().split(/\s+/);
  const to = tokens.findIndex((token) => token.toLowerCase() === 'to');
  return tokens.map((token, at) => {
    // Words joined by a mark that the names write as one: kebab-case, T-Shirt.
    const joined = JOINED.test(token) ? own.names.get(token.toLowerCase()) ?? all.names.get(token.toLowerCase()) : undefined;
    // Letters with stops between them are an abbreviation typed as it is written (e.g.).
    if (joined || /^(\p{L}\.)+$/u.test(token)) return joined ?? token;
    const side = (to === 1 && at === 0) || (to > 0 && to === tokens.length - 2 && at === tokens.length - 1);
    return token.replace(/[\p{L}\p{N}]+/gu, (word, offset: number) => spell(word, at === 0 && offset === 0, JOINED.test(token), side));
  }).join(' ');
}

/** How the page itself writes each word: in its names wherever the word stands, and in its intro in mid-sentence. */
interface Own { names: Map<string, string>; intro: Map<string, string> }
function spellings(names: readonly string[], intro: string): Own {
  const own: Own = { names: new Map(), intro: new Map() };
  const note = (found: Map<string, string>, word: string) => { if (!found.has(word.toLowerCase())) found.set(word.toLowerCase(), word); };
  for (const name of names) {
    tokensOf(name).forEach((token, at) => {
      if (at > 0 || !PLAIN_START.test(token)) note(own.names, token);
      if (JOINED.test(token)) for (const part of token.split(/[^\p{L}\p{N}]+/u)) if (innerCapital(part)) note(own.names, part);
    });
  }
  for (const { word, starts } of wordsIn(intro)) if (!starts || innerCapital(word)) note(own.intro, word);
  return own;
}

/** Spellings no name or intro on the site shows. */
const UNWRITTEN = new Map([['gcode', 'G-code'], ['gis', 'GIS'], ['guid', 'GUID'], ['mysqldump', 'mysqldump']]);
/** Words of two letters that are words, not abbreviations. */
const TWO_LETTERS = new Set(['am', 'be', 'do', 'go', 'he', 'if', 'is', 'it', 'me', 'my', 'no', 'ok', 're', 'so', 'up', 'us', 'we']);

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
  // A preset page is a page of its own; another name for a tool belongs to that tool, and a copy to the page it copies.
  for (const alias of aliases) for (const text of [alias.id, alias.name]) named.set(key(text), alias.copyOf ?? (alias.preset ? alias.id : alias.target));
  return named;
}

// ----- what a page is not called -----
//
// A name under "Also called" is a claim: Excel to VCF says the tool takes a workbook, TypeScript Compiler that it
// writes JavaScript. A search word may promise less (it only has to find the page), so one that reads as a name
// and claims what the tool does not do stays a search word and is kept off the line, in one of two ways.

/**
 * Search words, and names of pages that are only another name, that claim what the tool or app does not do; each
 * was checked by running it or by reading its code. A conversion from a file the tool does not take needs no
 * entry here: notNamesOf finds it from the tool's inputs.
 */
const NOT_NAMES: Record<string, readonly string[]> = {
  // Takes pasted CSV text, not a workbook, and makes GeoJSON: no map is drawn.
  'csv-to-geojson': ['excel to map'],
  // Stamps a QR code as a picture; the PDF gets no link to click.
  'pdf-add-qr': ['add link to pdf'],
  // Reads the wrong way round: it takes JSON and writes a workbook.
  'json-to-excel': ['export json'],
  // Makes an EPUB and nothing else, and the page says nothing of Kindle.
  'markdown-to-epub': ['markdown to kindle'],
  // Its result is a WebP, not a smaller GIF.
  'gif-to-webp': ['gif compressor'],
  // Removes one flat colour; the intro itself says it is not for photos.
  'remove-background': ['background remover'],
  // "A hint for closer looks, not proof": it maps what a resave changes and detects nothing.
  'error-level-analysis': ['photoshopped detector'],
  // Converters: the PDF is a download, and no page of the document is shown.
  'xps-to-pdf': ['xps viewer'],
  'djvu-to-pdf': ['djvu reader'],
  // Reads OpenType fonts with CFF outlines; a PostScript Type 1 font (.pfb) is refused.
  'otf-to-ttf': ['postscript font to ttf'],
  // Reports type errors and writes no JavaScript.
  'typescript-check': ['typescript compiler'],
  // Shows a curve that is typed in; there is nothing to drag, which is why its name became Checker.
  'cubic-bezier-editor': ['cubic bezier editor'],
  // Makes the file; the upload is tried somewhere else.
  'dummy-file-generator': ['upload limit test'],
  // Converts a time that is typed in; no clock runs.
  'military-time': ['24-hour clock'],
  // The capacity in mAh is what it is given; it works out the hours.
  'battery-life': ['mah calculator'],
  // One sum from the figures typed in; nothing is kept from one visit to the next.
  'net-worth-calculator': ['net worth tracker'],
  // Picks a country; it asks nothing and marks no answer.
  'random-country': ['geography quiz'],
  // The clock has one face, plain digits.
  'fullscreen-clock': ['flip clock'],
};

/** What a word for a kind of file means as extensions, where it is more than the extension itself. */
const FILE_WORDS = new Map([['excel', ['xlsx', 'xls']], ['word', ['docx', 'doc']], ['powerpoint', ['pptx', 'ppt']], ['jpg', ['jpg', 'jpeg']], ['jpeg', ['jpg', 'jpeg']]]);
/**
 * Office files, PDFs and e-books are packages: they cannot be typed or pasted, and "Open file" over a text box
 * refuses them (tool-page.ts). The old .doc and .ppt are here though no tool lists them, which is the point.
 */
const PACKAGES = new Set(['xlsx', 'xlsm', 'xls', 'ods', 'docx', 'doc', 'odt', 'pptx', 'ppt', 'pdf', 'epub']);
/** What "image/*" stands for in a file input: the pictures the platform itself decodes. A HEIC, PSD or TGA is refused (engines/images/io.ts). */
const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif', 'svg', 'ico'];

/** Whether a file input takes one of these kinds of file: by extension, by MIME type, or as a picture; with no list it takes any file. */
function takes(accept: readonly string[] | undefined, kinds: readonly string[]): boolean {
  if (!accept) return true;
  return accept.some((entry) => {
    const pattern = entry.toLowerCase();
    if (pattern === '*' || pattern === '*/*') return true;
    if (pattern.startsWith('.')) return kinds.includes(pattern.slice(1));
    const [family, type = ''] = pattern.split('/');
    // "audio/*" and the like stand beside the extensions they mean, and those decide; alone, it cannot be told.
    if (type === '*') return family === 'image' ? kinds.some((kind) => PICTURES.includes(kind)) : !accept.some((other) => other.startsWith('.'));
    // image/webp is .webp, audio/x-midi .midi, image/svg+xml .svg.
    return kinds.includes(type.replace(/^(x-|vnd\.)/, '').replace(/\+.*$/, ''));
  });
}

/**
 * For each tool, those of its search words and other names that are a conversion from a file it does not take:
 * "doc to pdf" where only .docx is read, "excel to vcf" where a CSV is pasted. A phrase is judged only when one
 * word on each side of "to" names a kind of file: an extension some tool's file input lists or some intro writes
 * with its dot (.ics), or a word for one (Excel). The tool takes the file when one of its file inputs lists it;
 * a kind that is text may also be typed or pasted, into a text box or where there is no file input at all. What
 * a tool makes is not declared anywhere, so the other side of the conversion is not judged here.
 *
 * The site's pages hold no inputs, so this is worked out when the catalogue and the pages are built and carried
 * as each page's notNames.
 */
export function notNamesOf(list: readonly { id: string; description: string; keywords: readonly string[]; params: Record<string, { type: string; accept?: readonly string[] }> }[]): Map<string, string[]> {
  const kinds = new Set<string>(PACKAGES);
  for (const tool of list) {
    for (const param of Object.values(tool.params)) for (const entry of param.accept ?? []) if (entry.startsWith('.')) kinds.add(entry.slice(1).toLowerCase());
    for (const { word, dotted } of wordsIn(tool.description)) if (dotted && /^[a-z0-9]{2,5}$/.test(word)) kinds.add(word);
  }
  const kindOf = (side: string[]): string[] | undefined =>
    side.length === 1 ? FILE_WORDS.get(side[0]!) ?? (kinds.has(side[0]!) ? [side[0]!] : undefined) : undefined;
  const found = new Map<string, string[]>();
  for (const tool of list) {
    const inputs = Object.values(tool.params);
    const files = inputs.filter((param) => param.type === 'file');
    const untaken = [...tool.keywords, ...(otherNames.get(tool.id) ?? [])].filter((phrase) => {
      const words = phrase.trim().toLowerCase().split(/\s+/);
      const to = words.indexOf('to');
      if (to < 1) return false;
      const from = kindOf(words.slice(words[0] === 'convert' ? 1 : 0, to));
      if (!from || !kindOf(words.slice(to + 1, KINDS.has(words.at(-1)!) ? -1 : undefined))) return false;
      if (files.some((param) => takes(param.accept, from))) return false;
      const pasted = !from.every((kind) => PACKAGES.has(kind)) && (files.length === 0 || inputs.some((param) => param.type === 'text'));
      return !pasted;
    });
    if (untaken.length) found.set(tool.id, untaken);
  }
  return found;
}

/** A page as the "Also called" line needs it; notNames is what notNamesOf found for a tool. */
interface Named { id: string; name: string; description: string; keywords: readonly string[]; notNames?: readonly string[] }

/**
 * The other names a tool or app goes by, for the "Also called" line under its intro: the names of the pages that
 * are only another name for it (Image Compressor for Compress Image), then those of its search words that read as a
 * name, written as names (asName). Anything its own name or intro already says is left out, as are a name that
 * only repeats one already taken, the name of another page, a search word that is the tool's conversion the
 * other way round, and a name that claims what the tool does not do (NOT_NAMES, notNamesOf); the list stops at
 * six, and is empty when nothing is left.
 */
export function alsoCalled(page: Named, find: Find): string[] {
  return otherNamesOf(page, find).map((entry) => entry.text);
}

/** A search word as the page's "Also called" line would write it, whether or not the line takes it. */
export function writtenAsName(keyword: string, page: { id: string; name: string; description: string }, find: Find): string {
  const names = otherNames.get(page.id) ?? [];
  return asName(keyword, spellings([page.name, ...names, ...presetsOf(page.id).map((alias) => alias.name)], page.description), writtenBy(find));
}

function otherNamesOf(page: Named, find: Find): { text: string; words: string[]; name: boolean }[] {
  const names = otherNames.get(page.id) ?? [];
  const nameWords = wordsOf(page.name);
  // The empty word keeps a phrase from matching across the end of the name into the intro.
  const pageWords = [...nameWords, '', ...wordsOf(page.description)];
  const ownWords = new Set([...nameWords, ...names.flatMap(wordsOf)]);
  const spelt = spellings([page.name, ...names, ...presetsOf(page.id).map((alias) => alias.name)], page.description);
  const all = writtenBy(find);
  const others = pageNames(find);
  const taken: { text: string; words: string[]; name: boolean }[] = [];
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
    // The other way round is another job: the search word "spaces to tabs" does not name Tabs to Spaces Converter,
    // nor "png to jpg" a tool also called JPG to PNG Converter. What the tool is (converter) is no part of either side.
    const to = words.indexOf('to');
    const end = KINDS.has(words.at(-1)!) ? words.length - 1 : words.length;
    const back = searchWord && to > 0 && to < end - 1 ? [...words.slice(to + 1, end), 'to', ...words.slice(0, to)] : undefined;
    if (back && (inOrder(back, nameWords) || taken.some((other) => other.name && inOrder(back, other.words)))) return;
    // The name of another page (PSD Viewer on the PSD to PNG page) would send a reader to the wrong one.
    if ((others.get(words.join(' ')) ?? page.id) !== page.id) return;
    taken.push({ text, words, name: !searchWord });
  };
  const claimed = (phrase: string) => phrase.trim().toLowerCase();
  const untrue = new Set([...(NOT_NAMES[page.id] ?? []), ...(page.notNames ?? [])].map(claimed));
  for (const other of names) if (!untrue.has(claimed(other))) offer(other);
  for (const keyword of page.keywords) if (!untrue.has(claimed(keyword)) && readsAsName(keyword, ownWords)) offer(asName(keyword, spelt, all), true);
  return taken;
}
