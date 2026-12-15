// Which preset pages show data of their own.
//
// A preset page is another name for a tool with some of its options set (/kg-to-lbs, /jpy-to-usd, /mp4-to-gif). A
// search engine takes such a page for a copy of its tool's page unless it shows something that page does not. This
// reads the built pages (web/dist) and says, for each preset page, whether it shows a block of data that neither
// its tool's page nor any other page of the same tool shows:
//
//   examples  the worked example under the form, and the further ones under "More examples": each as the call
//             that was made and what it printed
//   facts     a block of facts (a formula, a conversion's rule, a table), read without the page's own name
//
// A block is the page's own when no other page of the tool holds the same one, anywhere on it: the tool's first
// example is no more a preset page's own when the tool's page has it second. The name a call is made under is left
// out of the comparison, and so are an example's title and every heading's page name: a block that differs only by
// the words over it is a copy. A page that opens a browser app on one part of it (Alias.shows) is compared with
// the app's other pages and with the pages of the tool whose answers it shows.
//
//   node scripts/preset-audit.ts            the count for each family of presets, and the pages without
//   node scripts/preset-audit.ts --json     every page, as JSON
//   node scripts/preset-audit.ts <folder>   read another build than web/dist
//
// test/browser/static.spec.ts holds the built site to it: every preset page shows data of its own, or is one of
// the pages listed in WITHOUT below under the reason it does not, and no page listed there has gained any.
import { readFileSync } from 'node:fs';
import { aliases, type Alias } from '../src/aliases.ts';
import type { Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

/** The blocks of data a built page shows, each as one text. `first` says whether the first of `examples` is the one under the form. */
export interface PageData { examples: string[]; first: boolean; facts: string[] }

const unescape = (text: string): string => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const plain = (html: string): string => unescape(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/**
 * What a built page shows as data. `name` is the page's own name, which is taken out of the headings of its
 * blocks, so that two pages saying the same thing under two names are seen to say the same thing.
 */
export function dataOf(html: string, name: string): PageData {
  const opening = /<section class="details" id="details"([^>]*)>/.exec(html)?.[1] ?? '';
  const carried = Object.fromEntries([...opening.matchAll(/ data-([a-z-]+)="([^"]*)"/g)].map((found) => [found[1]!, unescape(found[2]!)]));
  // An example is the call and what it printed, whoever it was made as: "$ npx -y gruntkit kg-to-lbs --value 5" is "$ --value 5".
  const run = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/^\$ npx -y gruntkit \S+/, '$');
  const first = carried.first === undefined || carried.example === undefined ? [] : [run(carried.first)];
  const more = [...html.matchAll(/<div class="example">.*?<pre[^>]*>(.*?)<\/pre>/gs)].map((found) => run(plain(found[1]!)));
  // A section of facts holds one block for each heading: a formula and a table are two.
  const facts = [...html.matchAll(/<section class="facts[^"]*"[^>]*>(.*?)<\/section>/gs)]
    .flatMap((found) => found[1]!.split(/(?=<h2[ >])/))
    .map((block) => plain(block.replace(/<h2[^>]*>(.*?)<\/h2>/s, (_, heading: string) => `<h2>${unescape(heading).replace(name, '').trim()}</h2>`)))
    .filter(Boolean);
  return { examples: [...first, ...more], first: first.length > 0, facts };
}

/** What the audit says of one preset page. */
export interface Audited {
  id: string;
  target: string;
  family: string;
  /** Whether the page has a worked example under its form, and whether another page of the tool shows the same one. */
  example: 'own' | 'shared' | 'none';
  /** The other pages that show that example, when it is shared. */
  sharedWith: string[];
  /** How many of its examples (the first with the others) and of its blocks of facts no other page of the tool shows. */
  ownExamples: number;
  ownFacts: number;
  /** True when the page shows at least one block no other page of its tool shows. */
  own: boolean;
}

const tool = (id: string): Tool | undefined => tools.find((each) => each.id === id);
const SIZE_KEYS = ['maxKb', 'targetKb', 'targetMb'];
const FORMAT_KEYS = ['format', 'to', 'from', 'syntax'];
/** Tools whose answer is drawn by chance, so a page can show only one possible result. */
const BY_CHANCE = new Set(['dice-roller', 'random-number', 'random-name', 'password-generate', 'random-string', 'mock-data-generator']);
/** Tools that fit a picture to a fixed size or sheet. */
const PICTURE_SIZES = new Set(['social-image-resizer', 'square-image-no-crop', 'photo-print-layout', 'image-split', 'image-canvas-size', 'image-combine']);

/** The family a preset page belongs to: pages of one family show the same kind of data, or lack it for the same reason. */
export function familyOf(alias: Alias): string {
  const preset = alias.preset ?? {};
  const keys = Object.keys(preset);
  if (alias.app) return alias.target === 'timer' || alias.target === 'interval-timer' ? 'timers (browser app)' : 'browser app presets';
  const target = tool(alias.target);
  if (alias.target === 'currency-converter') return 'currency pairs';
  if (alias.target === 'timezone-converter') return 'time-zone pairs';
  if (preset.input === 'today' || preset.target === 'christmas') return 'days from today';
  if (target?.engine.conversion) return 'unit pairs';
  if (keys.some((key) => SIZE_KEYS.includes(key))) return 'size targets';
  if (alias.target === 'number-base-converter') return 'number bases';
  if (BY_CHANCE.has(alias.target)) return 'random draws';
  if (PICTURE_SIZES.has(alias.target)) return 'picture sizes and layouts';
  const works = Object.values(target?.engine.params ?? {}).some((param) => param.type === 'file' || param.type === 'text');
  if (works && (/-to-/.test(alias.id) || keys.every((key) => FORMAT_KEYS.includes(key))) && keys.some((key) => FORMAT_KEYS.includes(key))) return 'format pairs';
  return 'one option of a tool';
}

/**
 * The audit of every preset page. `read` gives the built HTML of a page by its id, or undefined when the build
 * wrote none. A preset page that is a copy of another (Alias.copyOf) is that page under another name, not a page of
 * its own: it is neither audited nor compared with.
 */
export function auditPresets(read: (id: string) => string | undefined): Audited[] {
  const names = new Map<string, string>([...tools.map((each) => [each.id, each.name] as const), ...aliases.map((each) => [each.id, each.name] as const)]);
  const known = new Map<string, PageData>();
  const data = (id: string): PageData => {
    let found = known.get(id);
    if (!found) {
      const html = read(id);
      found = html === undefined ? { examples: [], first: false, facts: [] } : dataOf(html, names.get(id) ?? id);
      known.set(id, found);
    }
    return found;
  };
  return aliases.filter((alias) => alias.preset && !alias.copyOf).map((alias) => {
    const page = data(alias.id);
    const pagesOf = (target: string, app: boolean) => [target, ...aliases.filter((each) => each.target === target && !!each.app === app && !each.copyOf).map((each) => each.id)];
    const others = [...pagesOf(alias.target, !!alias.app), ...(alias.shows ? pagesOf(alias.shows.tool, false) : [])].filter((id) => id !== alias.id);
    const holders = (block: string) => others.filter((id) => data(id).examples.includes(block) || data(id).facts.includes(block));
    const sharedWith = page.first ? holders(page.examples[0]!) : [];
    const ownExamples = page.examples.filter((block) => holders(block).length === 0).length;
    const ownFacts = page.facts.filter((block) => holders(block).length === 0).length;
    const example = !page.first ? 'none' : sharedWith.length ? 'shared' : 'own';
    return { id: alias.id, target: alias.target, family: familyOf(alias), example, sharedWith, ownExamples, ownFacts, own: ownExamples + ownFacts > 0 };
  });
}

/**
 * The preset pages that show no data of their own, by the reason. None is padded with text to seem otherwise: a
 * page listed here says what its tool's page says, or what its twin says, and whether it stays in the search
 * index is its owner's to decide. A page that gains data of its own must leave the list (the browser test says so).
 */
export const WITHOUT: Record<string, { why: string; pages: string[] }> = {
  twins: {
    why: 'the same options under two names, so the two pages show the same runs',
    pages: ['compress-video-for-email', 'compress-video-to-25mb', 'passport-photo-sheet', 'schengen-visa-photo', 'mp4-converter', 'gif-to-mp4'],
  },
  toolsFirst: {
    why: 'its options are the tool\'s defaults, or the ones the tool\'s first example sets, so its example is the one the tool\'s page leads with',
    pages: ['mock-csv', 'wav-to-mp3', 'mp4-to-webm', 'mp4-to-wav', 'pinterest-pin-image', 'days-until-christmas', 'dwg-viewer', 'pgp-decrypt'],
  },
  toolsOther: {
    why: 'its one example is also on the tool\'s page, which has no other to show in its place, and the tool\'s other examples under this page\'s options give no new run',
    pages: ['binary-to-text', 'heic-to-jpg', 'jxl-to-png', 'psd-viewer', 'instagram-grid', 'pdf-delete-blank', 'binary-to-decimal', 'xlsx-to-ods', 'csv-to-markdown-table', 'csv-to-html-table', 'obj-to-stl'],
  },
  today: {
    why: 'it sets nothing but today\'s date, which a page built ahead of time cannot show',
    pages: ['days-from-today'],
  },
  secret: {
    why: 'its result is a secret made by chance, or needs a private key, and a page must print neither',
    pages: ['password-list-generator', 'backup-codes', 'self-sign-pdf', 'pgp-sign'],
  },
  timer: {
    why: 'a countdown has no result to show before it is run',
    pages: ['5-minute-timer', '10-minute-timer', '30-minute-timer', '1-hour-timer', 'meditation-timer', 'tabata-timer'],
  },
  appOnly: {
    why: 'it opens a browser app on a sample or a setting of the app\'s own, and no tool works from the same data',
    pages: ['flowchart-maker', 'sequence-diagram-maker', 'gantt-chart-maker', 'org-chart-maker', 'er-diagram-maker', 'jsonl-viewer', 'manga-reader'],
  },
};

/** The audit by family: how many pages, and how many with data of their own, the largest family first. */
export function byFamily(rows: Audited[]): { family: string; pages: number; own: number; without: string[] }[] {
  const families = new Map<string, Audited[]>();
  for (const row of rows) families.set(row.family, [...(families.get(row.family) ?? []), row]);
  return [...families].map(([family, list]) => ({ family, pages: list.length, own: list.filter((row) => row.own).length, without: list.filter((row) => !row.own).map((row) => row.id) }))
    .sort((a, b) => b.pages - a.pages || a.family.localeCompare(b.family));
}

if (import.meta.main) {
  const given = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))[0];
  const dist = given ? new URL(`${given.replace(/\/?$/, '/')}`, `file://${process.cwd()}/`) : new URL('../web/dist/', import.meta.url);
  const rows = auditPresets((id) => { try { return readFileSync(new URL(`${id}.html`, dist), 'utf8'); } catch { return undefined; } });
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 1));
  else {
    for (const { family, pages, own, without } of byFamily(rows)) {
      console.log(`${family.padEnd(28)} ${String(own).padStart(3)} of ${String(pages).padStart(3)} with data of their own${without.length ? `; without: ${without.join(', ')}` : ''}`);
    }
    console.log(`${'all preset pages'.padEnd(28)} ${String(rows.filter((row) => row.own).length).padStart(3)} of ${String(rows.length).padStart(3)}`);
    const copies = aliases.filter((alias) => alias.copyOf);
    console.log(`copies of another page, not audited: ${copies.length} (${copies.map((alias) => `${alias.id} of ${alias.copyOf}`).join(', ')})`);
    const listed = new Set(Object.values(WITHOUT).flatMap((group) => group.pages));
    const unlisted = rows.filter((row) => !row.own && !listed.has(row.id)).map((row) => row.id);
    const gained = rows.filter((row) => row.own && listed.has(row.id)).map((row) => row.id);
    if (unlisted.length) console.log(`without data of their own and not listed in WITHOUT: ${unlisted.join(', ')}`);
    if (gained.length) console.log(`listed in WITHOUT, yet with data of their own: ${gained.join(', ')}`);
  }
}
