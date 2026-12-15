// Page markup as plain strings. The same functions build the pre-rendered pages
// (scripts/prerender.ts, in Node) and the live pages in the browser, so both show
// exactly the same thing. Every value from data goes through esc(); attributes are
// always double-quoted.
//
// Two rules for whoever reads a page as plain text (a search engine, the markdown version made for agents):
// a page's heading and intro go in a <div>, never a <header>, which the markdown version leaves out; and the
// parts of a link (a name, then its id or a blurb) have a space between them. Each such link is a flex box,
// where a space on its own is not drawn, so the layout is as it was and the text reads "Merge PDFs pdf-merge".
import type { Args, ConversionStep, Formula, Param, UnitRelation, UnitWords } from '../../src/registry.ts';
import { COMMON_JOBS, SECTIONS, type Section } from '../../src/taxonomy.ts';
import { alsoCalled, presetLinks, presetsOf } from './related.ts';

/** A page the site can show: a tool, a browser app, or another name for one of them. */
export interface Entry {
  id: string;
  name: string;
  description: string;
  category: string;
  keywords: readonly string[];
  kind: 'tool' | 'app' | 'alias';
  /** For an alias, the tool or app it opens. */
  target?: string;
  /** For a preset tool, the general tool on the same engine. */
  hub?: string;
  /** For a tool, the search words and other names that claim a conversion it does not do (notNamesOf in related.ts). */
  notNames?: readonly string[];
}

export type Lookup = (id: string) => Entry | undefined;

// ----- titles and descriptions for search results -----
//
// A page's <title> and description are worked out here, from its name and its text, for the pre-built page
// (scripts/prerender.ts) and for the live one (main.ts), so the two always agree. The name itself (the heading, the
// breadcrumb, lists, search) is never changed by any of this.

/** The site's name after a title, wherever the whole still fits. */
export const BRAND = ' · Gruntkit';
/** About what a search result shows of a title: a longer one is cut off there. */
export const TITLE_LIMIT = 60;
/** A description is never longer than this, and stays within DESCRIPTION_AIM when it can. */
export const DESCRIPTION_LIMIT = 160;
const DESCRIPTION_AIM = 155;

/** A page's name with the site's ("Countdown Timer · Gruntkit"): the title where no search result is being written. */
export const namedTitle = (name: string): string => `${name}${BRAND}`;
/** A title without the site's name, for where the site is named beside it (og:title next to og:site_name). */
export const unbranded = (title: string): string => (title.endsWith(BRAND) ? title.slice(0, -BRAND.length) : title);

const branded = (title: string): string => (title.length + BRAND.length <= TITLE_LIMIT ? title + BRAND : title);
const hasWord = (text: string, word: string): boolean => new RegExp(`\\b${word}\\b`, 'i').test(text);

/**
 * True for a tool whose work is on the visitor's own files and stays on the device: it cannot run without a file,
 * and none of its options goes over the network (`online` in the registry). Only these pages say "No Upload" in
 * their title and "nothing is uploaded" in their description. A tool that takes text, or a file only as an extra,
 * and every browser app (an app says nothing about its inputs) gets the plain wording instead.
 */
export function worksOnLocalFiles(params: Readonly<Record<string, Pick<Param, 'type' | 'required' | 'online' | 'agentOnly'>>>): boolean {
  const all = Object.values(params);
  return all.some((param) => param.type === 'file' && param.required && !param.agentOnly) && !all.some((param) => param.online);
}

/**
 * The <title> of a tool, app or alias page: its name, then what a searcher wants to know, then the site's name
 * while everything fits in TITLE_LIMIT.
 *   a tool that works on local files: "Merge PDFs Online – Free, No Upload · Gruntkit"
 *   any other tool or app:            "Word Counter – Free Online · Gruntkit"
 * A word the name already has is not said twice ("Online Timer – Free", "Free Icon Finder Online"), and "Offline
 * Translator" is not called online. A long name loses the site's name first, then "Online", then the rest: a title
 * is never cut short.
 */
export function pageTitle(name: string, localFiles = false): string {
  const online = !hasWord(name, 'online') && !hasWord(name, 'offline');
  const free = !hasWord(name, 'free');
  const claims = free ? 'Free, No Upload' : 'No Upload';
  const forms = localFiles
    ? [`${name}${online ? ' Online' : ''} – ${claims}`, `${name} – ${claims}`]
    : [free ? `${name} – Free${online ? ' Online' : ''}` : `${name}${online ? ' Online' : ''}`, free ? `${name} – Free` : name];
  return branded([...forms, name].find((form) => form.length <= TITLE_LIMIT) ?? name);
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
/** "Audio and video tools" as "Audio and Video Tools". Only first letters change: PDF stays PDF. */
const titleCase = (text: string): string => text.split(' ').map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(' ');

/** The <title> of a section page: "97 Free PDF Tools Online · Gruntkit". The count comes first: every heading ends in "tools" already. */
export function sectionTitle(section: Section): string {
  const heading = titleCase(section.heading);
  const forms = [`${sectionCount(section)} Free ${heading} Online`, `Free ${heading} Online`, heading];
  return branded(forms.find((form) => form.length <= TITLE_LIMIT) ?? heading);
}

/** The description of a section page: what the section is for, then how many tools it holds. */
export const sectionDescription = (section: Section): string => `${section.blurb} ${sectionCount(section)} free tools that run in your browser.`;

/**
 * What a description ends by saying, when there is room: 'local' for a tool that works on local files
 * (worksOnLocalFiles), 'plain' for any other tool or app, 'none' for pages that are not tools.
 */
export type Tagline = 'local' | 'plain' | 'none';
const TAGLINES = { local: ' Free, in your browser: nothing is uploaded.', plain: ' Free, in your browser.' } as const;

/** Sentence ends, but not the stops inside "e.g.", "i.e.", "etc." or "vs.", which are followed by more of the sentence. */
// A new sentence starts with a capital or a quote: "Rec. 709" and "e.g. a list" do not end one.
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|etc|vs|approx|incl|cf|no|fig|ca|rec|ref|ver|vol)\.)(?<=[.!?])\s+(?=[\p{Lu}"“‘(])/iu;
/** A description ends with one of these, or with one inside a closing quote or bracket. */
export const ENDS_A_SENTENCE = /[.!?。！？]["”’)\]]?$/;

// ----- stopping a long sentence early -----
// A first sentence too long for a description stops at the end of one of its parts and gets a full stop: never in
// the middle of a word or a thought, and never with "…". The rules below pick the place; they only ever remove the
// end of a sentence, so what is kept is the tool's own text.

/** A sentence may not stop on one of these: the word, or the open bracket, promises more. */
const LEFT_HANGING = /(?:\b(?:and|or|but|nor|with|without|the|a|an|to|of|for|in|on|at|by|as|from|into|than|that|which|its|their|your|such|such as|including|e\.g|i\.e|etc|vs)\.?|[(\[“‘/&+=×*<>-])$/i;
/** After a comma, these begin a new part of the sentence; anything else is most likely the next item of a list. */
const STARTS_A_PART = /^(?:and|or|but|so|then|with|without|by|from|for|using|including|which|where|when|while|plus|as|in|at|to|on|per|not|if|unless|until|after|before|into|over|under|through|given|such|optionally|also|each|every|named|based|saved|sized|kept|shown|read|set|[a-z]{2,}ing|[a-z]{4,}ed)\b/i;
/** Joining words a sentence can stop before, when it has no better place. */
const JOINING_WORD = / (?=(?:and|with|without|from|using|so|when|where|while|if) )/g;

const withoutBrackets = (text: string): string => text.replace(/\([^()]*\)/g, '');
/** Brackets and quotes all closed: a stop inside one would leave it open. */
function closed(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    else if ((ch === ')' || ch === ']') && --depth < 0) return false;
  }
  const count = (mark: string) => text.split(mark).length - 1;
  return depth === 0 && count('"') % 2 === 0 && count('`') % 2 === 0 && count('“') === count('”');
}
/** "either" with no "or" after it, "neither" with no "nor": the sentence was cut between the two. */
const halfAPair = (text: string): boolean => ([['either', 'or'], ['neither', 'nor']] as const).some(([first, second]) => {
  const at = text.search(new RegExp(`\\b${first}\\b`, 'i'));
  return at >= 0 && !hasWord(text.slice(at), second);
});
/** How many words follow the last comma, brackets aside. One or two is an item of a list, where a stop reads as the list cut short. */
function wordsAfterLastComma(text: string): number {
  const plain = withoutBrackets(text);
  return plain.includes(', ') ? plain.slice(plain.lastIndexOf(', ') + 2).trim().split(/\s+/).length : Infinity;
}
/** True when what follows a colon is, so far, a plain list: three or more things of four words at most. */
function shortList(text: string): boolean {
  const items = withoutBrackets(text).split(', ');
  return items.length >= 3 && items.every((item) => item.trim().split(/\s+/).length <= 4);
}

/**
 * Where a sentence can stop early, each place with a rank:
 *   1  a whole part of the sentence ends there: before a semicolon or a dash, before a colon, before a comma or a
 *      bracket that is followed by a new part and not by the next item of a list;
 *   2  before a joining word ("… back into plain ASCII | and remove …");
 *   3  any other comma or bracket;
 *   4  before a colon that follows only a few words ("Minify HTML").
 * After a colon comes a list or an explanation, and stopping part-way through one can change what it says, so in
 * there only a semicolon, a dash, or a comma in a plain list of short things has rank 1.
 */
function stops(sentence: string): { kept: string; rank: number }[] {
  const found: { kept: string; rank: number }[] = [];
  const sound = (kept: string, least: number) => kept.length >= least && closed(kept) && !LEFT_HANGING.test(kept) && !halfAPair(kept);
  for (const match of sentence.matchAll(/([;:,])(?= )| ([–—-])(?= )| (\()/g)) {
    const mark = match[1] ?? match[2] ?? match[3]!;
    const kept = sentence.slice(0, match.index).replace(/[,;:\s]+$/, '');
    if (!sound(kept, mark === ':' ? 12 : 30)) continue;
    const colon = kept.indexOf(': ');
    let rank = 3;
    if (mark === ';' || mark === '–' || mark === '—' || mark === '-') rank = 1;
    else if (mark === ':') rank = colon >= 0 ? 3 : kept.length >= 30 ? 1 : 4;
    else if (colon >= 0) rank = shortList(kept.slice(colon + 2)) ? 1 : 3;
    else if (mark === ',') rank = STARTS_A_PART.test(sentence.slice(match.index + 1).trimStart()) && wordsAfterLastComma(kept) >= 3 ? 1 : 3;
    else {
      // A bracket: what follows its end says whether a part of the sentence ended before it.
      let depth = 1;
      let at = match.index + match[0].length;
      for (; at < sentence.length && depth > 0; at += 1) depth += sentence[at] === '(' ? 1 : sentence[at] === ')' ? -1 : 0;
      const after = sentence.slice(at);
      rank = wordsAfterLastComma(kept) >= 3 && (after === '' || /^[,;:.]/.test(after) || STARTS_A_PART.test(after.trimStart())) ? 1 : 3;
    }
    found.push({ kept, rank });
  }
  for (const match of sentence.matchAll(JOINING_WORD)) {
    const kept = sentence.slice(0, match.index);
    if (sound(kept, 30) && !kept.includes(': ') && wordsAfterLastComma(kept) >= 4) found.push({ kept, rank: 2 });
  }
  return found;
}

/** A first part this long says enough about a tool for the tagline to follow it. */
const ENOUGH = 60;

/**
 * A description for a search result or a link preview, from a page's own text: at most DESCRIPTION_LIMIT
 * characters, always ending on a full stop, never on "…".
 *
 * It keeps whole sentences from the start. A first sentence that is too long on its own stops early at the end of
 * one of its parts (see `stops`). Then, where there is room, it says what every tool page offers (`tagline`): a
 * later sentence gives way to that, a first sentence never does. The tagline is left out when the text already
 * says it.
 */
export function snippet(text: string, tagline: Tagline = 'none'): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const whole = ENDS_A_SENTENCE.test(clean) ? clean : `${clean.replace(/[,;:\s]+$/, '')}.`;
  // The taglines this page may end with, best first, and whether one may follow a given piece of its text.
  const endings: string[] = tagline === 'none' ? [] : tagline === 'local' ? [TAGLINES.local, TAGLINES.plain] : [TAGLINES.plain];
  const saysWhere = (lead: string) => /\b(?:in|from) (?:your|the|this) browser\b/i.test(lead);
  // Text that speaks of uploading in any sense ("without uploading them", "an upload form's limit", "upload a
  // screenshot") gets the plain tagline: "nothing is uploaded" after it would repeat it or seem to contradict it.
  const suits = (lead: string, ending: string) => !saysWhere(lead) && (ending !== TAGLINES.local || !/upload/i.test(lead));

  // Whole sentences from the start: one, two, three … of them. (Matching sentences with a global regex skipped text
  // it could not match, so "… H.264 and AAC." lost everything before "264".)
  const leads: string[] = [];
  for (const part of whole.split(SENTENCE_END)) leads.push(leads.length ? `${leads.at(-1)} ${part}` : part);
  const first = leads[0]!;

  if (first.length <= DESCRIPTION_LIMIT) {
    const fitting = leads.filter((lead) => lead.length <= DESCRIPTION_AIM);
    if (whole.length <= DESCRIPTION_LIMIT && !fitting.includes(whole)) fitting.push(whole);
    if (!fitting.length) fitting.push(first);
    const longestFirst = [...fitting].reverse();
    const most = longestFirst[0]!;
    // Text that already says where the tool runs stays as it is.
    if (saysWhere(most)) return most;
    // As many sentences as leave room for the tagline; the better tagline with fewer sentences comes first.
    for (const ending of endings) {
      for (const limit of [DESCRIPTION_AIM, DESCRIPTION_LIMIT]) {
        const lead = longestFirst.find((each) => each.length + ending.length <= limit && suits(each, ending));
        if (lead) return lead + ending;
      }
    }
    return most;
  }

  const places = stops(first);
  for (const rank of [1, 2, 3, 4]) {
    const longest = (limit: number) => places.filter((place) => place.rank === rank && place.kept.length + 1 <= limit)
      .reduce<string | undefined>((best, place) => (best === undefined || place.kept.length > best.length ? place.kept : best), undefined);
    const tried: { lead: string; ending: string }[] = [];
    for (const ending of [...endings, '']) {
      const kept = longest(DESCRIPTION_AIM - ending.length) ?? (ending ? undefined : longest(DESCRIPTION_LIMIT));
      if (kept !== undefined && (!ending || suits(kept, ending))) tried.push({ lead: `${kept}.`, ending });
    }
    // The best tagline whose lead says enough; failing that, whichever keeps the most of the sentence.
    const pick = tried.find((each) => each.lead.length >= ENOUGH) ?? tried.reduce<(typeof tried)[number] | undefined>((best, each) => (best === undefined || each.lead.length > best.lead.length ? each : best), undefined);
    if (pick) return pick.lead + pick.ending;
  }
  // No place to stop at all (one long run of words): whole words, as many as fit.
  return `${first.slice(0, DESCRIPTION_AIM).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '')}.`;
}

export const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Tool ids written in running text (use pdf-digital-sign): a page id the site has, other than the page itself. */
export const ID_IN_TEXT = /\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g;

/**
 * An intro with the site's page ids in it as links, as the page built ahead of time (scripts/prerender.ts) and the
 * browser (tool-page.ts) both show it. The page itself is not a place to go from it, nor is its own tool under any
 * of its names: debt-to-income on the DTI page, tap-tempo on the metronome's.
 */
export const ledeHtml = (text: string, lookup: Lookup, pageId: string, toolId = pageId): string => {
  let out = '';
  let at = 0;
  for (const match of text.matchAll(ID_IN_TEXT)) {
    const id = match[0];
    const entry = lookup(id);
    if (!entry || id === pageId || id === toolId || entry.target === toolId) continue;
    out += esc(text.slice(at, match.index)) + `<a href="/${id}">${id}</a>`;
    at = match.index! + id.length;
  }
  return out + esc(text.slice(at));
};

export const ICONS = {
  search: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  star: '<svg aria-hidden="true" class="star" width="14" height="14" viewBox="0 0 24 24" stroke-width="1.5"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/></svg>',
  upload: '<svg aria-hidden="true" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 15V3m0 0-4 4m4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>',
  panel: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16"/><path d="M9 4v16M15 10l-2 2 2 2"/></svg>',
  lock: '<svg aria-hidden="true" class="lock" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10.5" rx="1"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/><path d="M12 14.5v2.5"/></svg>',
  menu: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
};

export const sectionCount = (section: Section): number => section.groups.reduce((total, group) => total + group.items.length, 0);
export const totalCount = (): number => SECTIONS.reduce((total, section) => total + sectionCount(section), 0);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// ----- shell -----

const SIDE_ICONS = {
  home: '<svg class="side-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/></svg>',
  recent: '<svg class="side-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 4v4.5h4.5"/><path d="M12 8v4.5l3 2"/></svg>',
  star: '<svg class="side-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  term: '<svg class="side-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15"/><path d="m7 10 3 2.5L7 15"/><path d="M12.5 15H17"/></svg>',
};

/** The sidebar's links. The favourites under "Favourites" are filled in by the browser. */
export function sidebarHtml(): string {
  // data-tip names the link in a tooltip when the sidebar is collapsed to icons.
  const link = (href: string, glyph: string, label: string, extra = '', svg = '') =>
    `<a class="side-link${extra ? '' : ' plain'}" href="${href}" data-tip="${esc(label)}">${svg || `<span class="side-glyph" aria-hidden="true">${esc(glyph)}</span>`} <span class="side-label">${esc(label)}</span>${extra ? ` ${extra}` : ''}</a>`;
  const section = (entry: Section) =>
    `<li>${link(`/${entry.slug}`, entry.glyph, entry.title, `<span class="side-count">${sectionCount(entry)}<span class="vh"> tools</span></span>`)}</li>`;
  return link('/', '', 'Home', '', SIDE_ICONS.home)
    + link('/recent', '', 'Recent', '', SIDE_ICONS.recent)
    + link('/favourites', '', 'Favourites', '', SIDE_ICONS.star)
    + '<ul class="side-favs" id="side-favs"></ul>'
    + link('/agents', '', 'For agents', '', SIDE_ICONS.term)
    + '<p class="side-head"><span class="side-label">Work with</span></p>'
    + `<ul class="side-cats">${SECTIONS.filter((entry) => !entry.minor).map(section).join('')}</ul>`
    + '<p class="side-head"><span class="side-label">More</span></p>'
    + `<ul class="side-cats">${SECTIONS.filter((entry) => entry.minor).map(section).join('')}</ul>`;
}

export function crumbHtml(parts: [label: string, href?: string][]): string {
  if (parts.length === 0) return '';
  return `<ol>${[['Home', '/'] as [string, string?], ...parts].map(([label, href], i, all) =>
    `<li>${href && i < all.length - 1 ? `<a href="${esc(href)}">${esc(label)}</a>` : `<span${i === all.length - 1 ? ' aria-current="page"' : ''}>${esc(label)}</span>`}</li>`).join('')}</ol>`;
}

// ----- home -----

/**
 * The home page's headline, used by the live page and the pre-built one, with the
 * real number of tools (the same as "Search N tools"). A line break ("\n") becomes
 * <br>. Change it here and nowhere else.
 */
export const headline = (total = totalCount()): string => `${total} free tools.\nAll in your browser.`;

/**
 * The home page's description, for the browser when the home page is reached from another page (the description in
 * the document is then that other page's). web/index.html carries the same words for the page before any script
 * runs, and scripts/prerender.ts refuses to build when the two differ.
 */
export const HOME_DESCRIPTION = 'Free online tools for PDFs, images, video, text and code. They run in your browser, so your files never reach our servers. AI agents can use them too.';

/** The home page's <title>, used by main.ts and scripts/prerender.ts. */
/** Whole hundreds, so the title reads "1,000+" and stays the same between small releases. */
export const roundedCount = (total = totalCount()): string => `${(Math.floor(total / 100) * 100).toLocaleString('en-US')}+`;
export const homeTitle = (total = totalCount()): string => `Gruntkit: ${roundedCount(total)} free online tools for PDFs, images, video and code`;

// The description under the headline. The middle sentence is the privacy promise,
// set in bold with a lock. Each part was checked: no tool uploads a file; there are
// no accounts; the image, PDF and video tools add no mark of their own (PDFs keep
// their metadata, ffmpeg runs with -map_metadata -1 and +bitexact), only the
// watermark and stamp text a visitor asks for.
const LEDE = ['Images, PDFs, audio, video, text, data and code.', 'Your files never leave this device: no upload, no sign-up, no watermark.', 'Your AI agent can use the very same tools.'] as const;

const PROOF_ICONS = {
  device: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="12"/><path d="M8.5 20h7M12 16.5V20"/></svg>',
  free: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20.5a7 7 0 0 1 14 0"/><path d="m4 4 16 16"/></svg>',
  track: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.5"/><path d="m4 4 16 16"/></svg>',
};

/**
 * What leaves the device, for the Your data page (rendered in the browser by pages.ts and
 * in the static HTML by scripts/prerender.ts). Each is something the visitor starts.
 */
export const LEAVES: [title: string, text: string][] = [
  ['Search suggestions.', 'When you describe a job in a few words that match no tool well, or choose “Describe it, and we’ll find the tool”, the words you typed go to our search service so it can suggest tools. Short searches stay on your device, and files are never sent. Our search service runs on Cloudflare, which hosts this site.'],
  ['Breach checks.', 'Only if you press “Check against known breaches” on the password checker: the first 5 characters of the password’s SHA-1 fingerprint go to our server, which asks Have I Been Pwned’s Pwned Passwords for every fingerprint starting with them, and your browser looks for the password’s own fingerprint in that list. The password itself, and the rest of its fingerprint, never leave your device.'],
  // src/engines/money/rates-fetch.ts (RATES_PATH is every request there is) and /api/rates in web/worker.js.
  ['Exchange rates.', 'The currency tools get their rates from our server, which gets them from Frankfurter, a free service that publishes central banks’ reference rates. The request names only the table wanted: the latest rates, one day’s, or one currency’s history. The amounts you enter never leave your device.'],
  // src/engines/developer/dbip.ts and web/src/ip-tables.ts: the country table whole, the city table in blocks.
  ['IP address lookups.', 'The IP geolocation tool finds a country in a table it downloads whole, so nothing about the address is sent. A city lookup also fetches two small pieces of a larger table: the piece that covers the address (one of about 1,800) and the piece that holds its city (a group of about 500 places). Our host sees which pieces were read, never the address itself.'],
  // web/src/apps/gpx-viewer.ts: the basemap is one file on this site, read with range requests.
  ['Map pieces.', 'The GPX viewer draws your track on a world map kept on this site and fetches only the pieces of the map it shows. Our host sees which pieces, so roughly which part of the world is on screen. The track itself is never sent.'],
  ['Requests you send with the HTTP client or the WebSocket tester.', 'They go to the address you enter, as you wrote them.'],
  ['Page requests.', 'Like any web host, Cloudflare sees which pages are loaded, and which files a tool downloads to do its work, such as an AI model or one language’s dictionary.'],
];

// Each one checked: tools run in the page (no uploads); there are no accounts or
// sign-up; the site loads no analytics, ad or other third-party scripts and sets no
// cookies (test/browser/site.spec.ts checks for third-party requests). "Works offline"
// is not claimed: there is no service worker, and many tools fetch their code when
// opened or run.
const PROOFS: [icon: string, title: string, text: string][] = [
  [PROOF_ICONS.device, 'Runs on your device', 'Tools work right here, in this browser tab.'],
  [PROOF_ICONS.free, 'Free, no account', 'Nothing to sign up for and nothing to install.'],
  [PROOF_ICONS.track, 'No tracking', 'No analytics, no ads and no cookies.'],
];

const DROP_EXAMPLE: [string, string][] = [['image-compress', 'Make it smaller'], ['image-to-jpg', 'Convert to JPG'], ['remove-metadata', 'Remove location data'], ['image-crop', 'Crop']];

export function homeHtml(lookup: Lookup): string {
  const total = totalCount();
  const jobs = COMMON_JOBS.map((job) => `<a class="job" href="/${esc(job.id)}"><span class="job-title">${esc(job.title)}</span> <span class="job-blurb">${esc(job.blurb)}</span> <span class="tid">${esc(job.id)}</span></a>`).join('');
  const sections = SECTIONS.map((section) =>
    `<a class="cat-card" href="/${section.slug}"><span class="cat-card-top"><span class="cat-card-name">${esc(section.title)}</span> <span class="count">${sectionCount(section)}</span></span> <span class="cat-card-verbs">${esc(section.verbs)}</span></a>`).join('');
  const example = DROP_EXAMPLE.filter(([id]) => lookup(id)).map(([id, label]) => `<a class="chip" href="/${id}">${esc(label)}</a>`).join('');
  return `<div class="home">
<section class="hero">
<div class="hero-main">
<h1>${headline(total).split('\n').map(esc).join('<br>')}</h1>
<p class="lede">${esc(LEDE[0])} <strong class="lede-privacy">${ICONS.lock}${esc(LEDE[1])}</strong> ${esc(LEDE[2])}</p>
<form class="ask" id="ask-form" role="search" action="/" autocomplete="off">
<label for="ask" class="eyebrow">Type a tool, or describe the job</label>
<div class="ask-field"><div class="ask-box"><span class="prompt" aria-hidden="true">❯</span><input id="ask" name="q" type="text" spellcheck="false" placeholder="compress, merge pdf, word count…"><kbd aria-hidden="true">⌘K</kbd><button type="submit" class="go">Go</button></div>
<div class="ask-results" id="ask-results" hidden><ul class="results" id="ask-list" role="listbox" aria-label="Matching tools"></ul></div></div>
<p class="ask-note">Tool names are matched on your device as you type. If you describe a job instead, the text in this box goes to our search service to suggest tools.</p>
</form>
</div>
<div class="drop" id="drop">
${ICONS.upload}
<h2>Drop a file, or paste one</h2>
<p>We look at what it is and show what you can do with it. It never leaves this device.</p>
<button type="button" class="btn-ink" id="drop-choose">Choose file</button>
<input type="file" id="drop-input" class="vh" tabindex="-1" aria-label="File to look at">
<div class="drop-out" id="drop-out" aria-live="polite"><span class="small">Dropped holiday.png? You’d see:</span><div class="chips">${example}</div></div>
</div>
</section>
<section class="cards">
<div class="card"><div class="card-head"><h2>Recently visited</h2><button type="button" class="link-btn" id="recent-clear" hidden>Clear</button></div><ul class="card-list" id="recent-list"><li class="empty-row">Tools you open appear here.</li></ul><p class="small">Kept in this browser only.</p></div>
<div class="card"><div class="card-head"><h2>Your favourites</h2><a href="/favourites" class="small-link">Manage →</a></div><ul class="card-list" id="fav-list"><li class="empty-row">No favourites yet.</li></ul><p class="small">Star a tool from its page to pin it here and in the sidebar.</p></div>
</section>
<ul class="proofs" aria-label="Privacy at a glance">${PROOFS.map(([icon, title, text]) => `<li class="proof">${icon}<span><strong>${esc(title)}</strong> <span class="proof-text">${esc(text)}</span></span></li>`).join('')}</ul>
<section class="block"><div class="sec-head"><h2>Common jobs</h2><a href="#browse" class="small-link">All ${total} tools →</a></div><div class="job-grid">${jobs}</div></section>
<section class="block" id="browse"><div class="sec-head"><h2>Browse by what you have</h2></div><div class="cat-grid">${sections}</div></section>
<section class="agents-band">
<div><h2>Give your agent the same tools</h2><p>Language models guess when they count, hash or convert, and a near miss is still wrong. Gruntkit gives them exact answers, over MCP or the command line.</p><a href="/agents">Set up for agents →</a></div>
<pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp

npx -y gruntkit word-counter "one two three"</code></pre>
</section>
</div>`;
}

// ----- tool page -----

/**
 * The line under a tool's or app's intro with the other names it goes by (see alsoCalled in related.ts): plain
 * text, not links, and nothing at all when there are none. A name with a comma in it (Mean, Median and Mode
 * Calculator) makes the list use semicolons.
 */
export function alsoCalledHtml(entry: Entry | undefined, lookup: Lookup): string {
  const names = entry ? alsoCalled(entry, lookup) : [];
  if (names.length === 0) return '';
  const list = names.join(names.some((name) => name.includes(',')) ? '; ' : ', ');
  return `<p class="note also-called">Also called: ${esc(list)}${/[.!?]$/.test(list) ? '' : '.'}</p>`;
}

/**
 * The preset pages of a page's tool or app, as links: on the tool's own page all of them, on a preset page the
 * others. Nothing when there are none. No other page linked to these before, so each was reachable only from
 * the sitemap. The spaces between the heading and the links are not drawn (each box is a flex box); they keep
 * the names apart for whoever reads the page as plain text.
 */
export function presetsHtml(pageId: string, targetId: string): string {
  const links = presetLinks(pageId, targetId);
  if (links.length === 0) return '';
  return `<div class="presets"><h2>Presets</h2> <ul class="preset-list">${links.map((link) => `<li><a class="chip" href="/${esc(link.id)}">${esc(link.name)}</a></li>`).join(' ')}</ul></div>`;
}

// ----- category -----

export function categoryHtml(section: Section, lookup: Lookup): string {
  const name = (id: string, label: string) => label || lookup(id)?.name || id;
  const featured = section.featured.map((item, i) => {
    const entry = lookup(item.id);
    return `<a class="feature${i === 0 ? ' feature-dark' : ''}" href="/${esc(item.id)}"><span class="eyebrow">${esc(item.kicker)}</span> <span class="feature-name">${esc(entry?.name ?? item.id)}</span> <span class="feature-text">${esc(item.blurb)}</span></a>`;
  }).join('');
  // Under a group's tools, the preset pages of each tool that has some: its name, then theirs as links in a line.
  const presets = (items: Section['groups'][number]['items']) => {
    const rows = items.filter((item) => presetsOf(item.id).length > 0).map((item) =>
      `<div><dt>${esc(lookup(item.id)?.name ?? item.id)}</dt> <dd>${presetsOf(item.id).map((alias) => `<a href="/${esc(alias.id)}">${esc(alias.name)}</a>`).join(', ')}</dd></div>`);
    return rows.length ? `\n<div class="group-presets"><h3 class="eyebrow">Presets</h3> <dl>${rows.join(' ')}</dl></div>` : '';
  };
  const groups = section.groups.map((group) => `<section class="group" id="${esc(group.id)}" aria-labelledby="g-${esc(group.id)}">
<div class="sec-head"><h2 id="g-${esc(group.id)}">${esc(group.title)}</h2><span class="count">${plural(group.items.length, 'tool')}</span></div>
<ul class="tool-grid">${group.items.map((item) => `<li><a href="/${esc(item.id)}" title="${esc(lookup(item.id)?.description ?? '')}"><span class="tool-name">${esc(name(item.id, item.label))}</span> <span class="tid">${esc(item.id)}</span></a></li>`).join('')}</ul>${presets(group.items)}
</section>`).join('\n');
  return `<div class="category">
<div class="cat-head">
<div class="cat-intro"><p class="eyebrow accent">${esc(section.title)} · ${plural(sectionCount(section), 'tool')}</p><h1>${esc(section.heading)}</h1><p class="lede">${esc(section.blurb)}</p></div>
<nav class="jumps" aria-label="Jobs on this page">${section.groups.map((group) => `<a class="chip" href="#${esc(group.id)}">${esc(group.title)}</a>`).join('')}</nav>
</div>
<section class="featured" aria-label="Featured">${featured}</section>
${groups}
</div>`;
}

/**
 * Text laid out in lines and columns (generated CSS, an aligned table, a diff) also keeps its lines: wrapped,
 * its indentation and columns fall apart. Prose and one-line minified code still wrap.
 */
export function laidOut(text: string): boolean {
  const lines = text.split('\n').filter((line) => line.trim());
  if (lines.length < 2) return false;
  // Long lines of prose (a report with indented sub-points) wrap: kept whole they run off the box.
  if (lines.some((line) => line.length > 100 && (line.match(/ \S/g) ?? []).length >= 10)) return false;
  const indented = lines.filter((line) => /^(\t| {2,})\S/.test(line)).length;
  // Columns lined up with spaces, or separated by tabs (kind, URL, text).
  const columns = lines.filter((line) => /\S( {2,}|\t+)\S/.test(line.trim())).length;
  const diff = lines.some((line) => /^@@ -\d/.test(line)); // a unified diff's hunk header, not a bulleted list
  // A grid drawn with a ruled line and | between its heading column and the rest (a times table).
  const grid = lines.some((line) => /^[-─=+|┼ ]{5,}$/.test(line)) && lines.filter((line) => line.includes('|')).length >= lines.length / 2;
  return indented >= 2 || columns >= lines.length / 2 || diff || grid;
}

/** A piece of a result: kept on its own lines (a table, scrolling sideways on a phone) or wrapped as prose. */
export interface Run { text: string; kept: boolean }

/**
 * How a result is laid out: kept whole ('keep'), wrapped whole ('wrap'), or in runs, when prose (a summary
 * sentence, a source note) sits beside a table: kept whole, the prose ran off the side of a phone; wrapped
 * whole, the table's columns fell apart.
 */
export function layoutRuns(text: string): 'keep' | 'wrap' | Run[] {
  const columnish = (line: string) => /^(\t| {2,})\S/.test(line) || /\S( {2,}|\t+)\S/.test(line.trim());
  // A line of prose long enough to run off a phone's width.
  const prose = (line: string) => line.length > 40 && !columnish(line);
  if (laidOut(text)) {
    if (!text.split('\n').some(prose)) return 'keep';
    const runs: Run[] = [];
    for (const line of text.split('\n')) {
      const kept = !prose(line);
      const lastRun = runs.at(-1);
      if (lastRun && (lastRun.kept === kept || line === '')) lastRun.text += `\n${line}`;
      // A blank line before a new run stays as the gap above it.
      else if (lastRun && /\n$/.test(lastRun.text)) { lastRun.text = lastRun.text.replace(/\n+$/, ''); runs.push({ text: `\n\n${line}`, kept }); }
      else runs.push({ text: line, kept });
    }
    return runs;
  }
  // Paragraphs laid out in columns (a tax table) keep their lines when the rest is prose that wraps.
  const paragraphs = text.split(/\n{2,}/);
  if (paragraphs.length < 2 || !paragraphs.some(laidOut)) return 'wrap';
  return paragraphs.map((p, i) => ({ text: (i ? '\n\n' : '') + p, kept: laidOut(p) }));
}

/** The HTML of a command's output, laid out as layoutRuns says. */
export function outputHtml(text: string): { html: string; keep: boolean } {
  const runs = layoutRuns(text);
  if (runs === 'keep') return { html: esc(text), keep: true };
  if (runs === 'wrap') return { html: esc(text), keep: false };
  return { html: runsHtml(runs), keep: false };
}

/**
 * Runs as HTML: each a block of its own; one that starts a new paragraph keeps the blank line before it. Every run
 * but the last ends with the line break that followed it in the text: at the end of a block it draws nothing, and
 * read as plain text (a search engine, a copy of the page) the last word of one run and the first of the next stay
 * apart, where they ran together ("3,7" then "data.parquet" read "3,7data.parquet").
 */
export const runsHtml = (runs: Run[]): string => runs.map((run, i) =>
  `<span class="${run.kept ? 'kept-block' : 'wrap-block'}${/^\n\n/.test(run.text) ? ' gap' : ''}">${esc(run.text.replace(/^\n+/, ''))}${i < runs.length - 1 ? '\n' : ''}</span>`).join('');

/**
 * Code keeps its own line breaks: a wrapped line would start at the left edge under deeply indented code. Long
 * lines scroll sideways instead. Minified code is one long line, so minifiers still wrap.
 */
const CODE_RESULT = /^(css|graphql|html|js|json|sql|typescript|xml|yaml)-(formatter|beautifier|format)$|^ts-to-js$|-to-jsx$|^graphql-to-typescript$|^json-to-(typescript|zod|go|rust|python|pydantic|java|kotlin|swift|csharp|dart|php)$/;
/** True for a page whose result keeps its lines whatever it holds: the tool's engine says so, or the page or tool is a code formatter. */
export const keepsLines = (tool: { id: string; engine: { display?: { pre?: boolean } } }, pageId: string): boolean =>
  !!tool.engine.display?.pre || CODE_RESULT.test(pageId) || CODE_RESULT.test(tool.id);

/**
 * The box of a tool page that shows the call an agent makes: the command on its first line, then what it printed.
 * The page built ahead of time and the browser's first drawing are this same markup; the browser rewrites the box
 * when the visitor runs the tool. `keep`: the page's results keep their lines (keepsLines); `sans`: the engine's
 * results are set in the text face.
 */
export function agentCliHtml(text: string, { keep = false, sans = false }: { keep?: boolean; sans?: boolean } = {}): string {
  const cut = text.indexOf('\n');
  const out = cut < 0 ? { html: '', keep: false } : keep ? { html: esc(text.slice(cut + 1)), keep: true } : outputHtml(text.slice(cut + 1));
  return `<pre class="cli agent-cli${keep || out.keep ? ' keep-lines' : ''}${sans ? ' sans-text' : ''}"><code>${esc(cut < 0 ? text : text.slice(0, cut))}${cut < 0 ? '' : `\n${out.html}`}</code></pre>`;
}

// ----- worked examples -----
//
// A tool page shows one worked example in plain terms, under the form: what goes in and what comes out. The page
// built ahead of time draws it with exampleHtml and carries what it drew in two attributes of its #details section
// (data-first: the command and its output, as the agent box shows them; data-example: the title, the inputs and the
// files that came out); the browser reads them back and draws the same block with the same function.

/** A capital first letter, unless upper-casing would change the letter itself: ß becomes SS, so "ß becomes SS" stays. */
export const capitalFirst = (text: string): string => {
  // A word written with a capital inside (iPhone, eBay, macOS) keeps its own spelling.
  if (/^\p{Ll}+\p{Lu}/u.test(text)) return text;
  const up = text.charAt(0).toUpperCase();
  return (up.length === 1 ? up : text.charAt(0)) + text.slice(1);
};

/** A size as a result's download says it: decimal units, as the tools' own results give sizes (735.1 kB is 735,100 bytes). */
export const fileSize = (bytes: number): string => (bytes < 1000 ? `${bytes} B` : bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** A file in a worked example: its name, what its content is, its size, and what else is cheap to say and true (pages, pixels, seconds). */
export interface FileNote { name: string; kind: string; bytes: number; facts?: string[] }

/** "sample.pdf (PDF document, 2.2 kB, 3 pages)". */
export const fileNoteText = (file: FileNote): string => `${file.name} (${[file.kind, fileSize(file.bytes), ...(file.facts ?? [])].filter(Boolean).join(', ')})`;

/** A result up to this long is shown whole in a worked example. */
export const WHOLE_RESULT = 1200;
/** About how much of a longer one is shown: its first lines. */
const EXCERPT = 700;

/**
 * A long result cut to its first lines, with a last line that says how much was left out. Cut at the end of a
 * line when one is near, so a table loses whole rows, and never inside a character.
 */
export function excerpt(text: string, whole = WHOLE_RESULT, kept = EXCERPT): string {
  if (text.length <= whole) return text;
  const lineEnd = text.lastIndexOf('\n', kept);
  let cut = lineEnd > kept * 0.5 ? lineEnd : kept;
  if (cut !== lineEnd && /[\uDC00-\uDFFF]/.test(text[cut] ?? '')) cut -= 1; // never split a surrogate pair
  const shown = text.slice(0, cut).trimEnd();
  const left = text.length - cut - (cut === lineEnd ? 1 : 0);
  return `${shown}\n… and ${left.toLocaleString('en')} more characters, not shown here.`;
}

/**
 * Said under a worked example whose tool draws random numbers. The page was built with a fixed sequence in their
 * place (scripts/page-examples.ts), so it shows the same result on every build, and says that the result is one of many.
 */
export const ONE_POSSIBLE_RESULT = 'One possible result: this tool uses random numbers, so every run gives another. This run used a fixed sequence in their place.';
/**
 * The line as the page shows it: beside the result, never inside it. The box above it holds what the command
 * printed and nothing else, so a reader (or an agent reading the page) does not take the line for the tool's output.
 */
export const chanceNoteHtml = (chance: boolean | undefined): string => (chance ? `<p class="result-note">${esc(ONE_POSSIBLE_RESULT)}</p>` : '');

/** How a value an example sets reads beside its field's label: a tick box as the form shows it, an empty text said in words. */
export const exampleValue = (value: unknown, param?: Pick<Param, 'type' | 'valueLabels'>): string => {
  if (typeof value === 'boolean') return value ? 'ticked' : 'unticked';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === '') return '(empty)';
  return param?.type === 'enum' ? param.valueLabels?.[text] ?? text : text;
};

/** What a worked example carries beside its command and output: its title, what went in, and the files that came out. */
export interface Worked {
  /** What the example shows, in the tool's own words. */
  title?: string;
  /** Each value that went in, under the label of its form field; a file as fileNoteText gives it. */
  input: [label: string, value: string][];
  /** The files that came out, each as fileNoteText gives it. */
  files?: string[];
  /** True when the result follows random numbers, so the page says it is one of many (chanceNoteHtml). */
  chance?: boolean;
  /** How many lines the command takes in data-first, when a value in it runs over several (line ends counted as carriedExample reads them): the output starts after them. */
  commandLines?: number;
}

/**
 * The worked example of a tool page: what goes in, under the labels the form uses, and what comes out. `output` is
 * the text the agent box shows under the command. `keep` and `sans` lay the result out as the page's results are
 * (see agentCliHtml). The spaces between its parts are not drawn; they keep the parts apart as plain text.
 */
export function exampleHtml(name: string, example: Worked, output: string, { keep = false, sans = false }: { keep?: boolean; sans?: boolean } = {}): string {
  const out = keep ? { html: esc(output), keep: true } : outputHtml(output);
  const rows = example.input.map(([label, value]) => `<div><dt>${esc(label)}</dt> <dd>${esc(value)}</dd></div>`).join(' ');
  const files = example.files?.length ? ` <ul class="worked-files">${example.files.map((file) => `<li>${esc(file)}</li>`).join(' ')}</ul>` : '';
  return `<section class="worked"><h2>${esc(name)} example</h2>${example.title ? ` <p class="worked-title">${esc(capitalFirst(example.title))}.</p>` : ''}`
    + ` <div class="worked-io"><div class="worked-in"><p class="eyebrow">Input</p>${rows ? ` <dl>${rows}</dl>` : ''}</div>`
    + ` <div class="worked-out"><p class="eyebrow">Result</p>${output ? ` <pre class="worked-text${keep || out.keep ? ' keep-lines' : ''}${sans ? ' sans-text' : ''}"><code>${out.html}</code></pre>` : ''}${files}${example.chance ? ` ${chanceNoteHtml(true)}` : ''}</div></div></section>`;
}

/**
 * The worked example a page built ahead of time carries in its #details section, read back: undefined when the
 * page has none, or when what it carries cannot be read. The build draws its block from this too, so the two are
 * one drawing. Line ends are read as a browser reads them out of a page (a carriage return, alone or before a
 * line feed, is a line feed): the text of an attribute reaches the script that way, whatever was written.
 */
export function carriedExample(first: string | undefined, carried: string | undefined): { example: Worked; output: string } | undefined {
  if (first === undefined || carried === undefined) return undefined;
  try {
    const example = JSON.parse(carried) as Worked;
    if (!Array.isArray(example.input)) return undefined;
    return { example, output: first.replace(/\r\n?/g, '\n').split('\n').slice(example.commandLines ?? 1).join('\n') };
  } catch {
    return undefined;
  }
}

// ----- formulas and conversion tables -----
//
// Under the worked example a calculator's page gives the formula the tool works by, and a converter's page the rule
// for its units and a table of common values. The formulas are the engine's own (Engine.formula), written by hand
// and held to the code by test/formulas.test.ts; both the page built ahead of time and the browser draw them from
// the tool with formulaHtml. A converter's figures are the tool's own answers, run when the page is built
// (scripts/prerender.ts), and its rule comes from the engine's table of units: the page carries both in the
// data-conversion attribute of its #details section, and the browser draws the same block from it (conversionHtml).

/**
 * The formulas a page shows: all of its tool's engine, less those that belong to another setting of an option the
 * page fixes (the circle's on /circle-calculator, the metric and the imperial one on /bmi-calculator). `preset` is
 * what a page under another name sets; a tool's own preset cannot be changed, so it comes first.
 */
export function formulasFor(tool: { engine: { formula?: Formula | Formula[] }; preset: Args }, preset: Args = {}): Formula[] {
  const fixed: Args = { ...preset, ...tool.preset };
  return [tool.engine.formula ?? []].flat().filter((formula) => Object.entries(formula.when ?? {}).every(([key, value]) => !(key in fixed) || fixed[key] === value));
}

/**
 * The formulas of a tool page: each formula's lines, what its letters stand for, and what the tool assumes. `name`
 * is the page's, so the heading says whose formula it is. Nothing when the tool has none.
 */
export function formulaHtml(name: string, formulas: Formula[]): string {
  if (formulas.length === 0) return '';
  const one = (formula: Formula) => (formula.title ? ` <h3>${esc(capitalFirst(formula.title))}</h3>` : '')
    + formula.lines.map((line) => ` <p class="formula">${esc(line)}</p>`).join('')
    + ` <p class="eyebrow">Where</p> <dl class="formula-where">${Object.entries(formula.where).map(([letter, means]) => `<div><dt>${esc(letter)}</dt> <dd>${esc(means)}</dd></div>`).join(' ')}</dl>`
    + (formula.assumes?.length ? ` <p class="eyebrow">Assumptions</p> <ul class="formula-assumes">${formula.assumes.map((each) => `<li>${esc(each)}</li>`).join(' ')}</ul>` : '');
  return `<section class="facts"><h2>${esc(name)} ${formulas.length === 1 ? 'formula' : 'formulas'}</h2>${formulas.map(one).join('')}</section>`;
}

/** What a converter page carries of its conversion: the engine's rule and the tool's answers. See Conversion in the registry. */
export interface ConversionFacts {
  /** How many significant figures the rounded figures keep. */
  figures: number;
  /** One unit to another: the rule, the tool's answer for one unit (where the rule is a plain factor), and the table's rows. */
  pair?: UnitRelation & { one?: { result: string; exact: boolean }; rows: [value: string, result: string, note?: string][] };
  /** Every unit of a kind: its name, its symbol and the tool's answer for one of it in the base unit. */
  units?: { base: UnitWords; rows: [name: string, symbol: string, result: string][] };
  /** Every pair of a kind whose scales start at different zeros. */
  rules?: UnitRelation[];
}

const STEP_WORDS: Record<ConversionStep['op'], string> = { '×': 'multiply by', '÷': 'divide by', '+': 'add', '−': 'subtract' };

/** A rule as a formula: "°F = °C × 9/5 + 32", "°C = (°F − 32) × 5/9". */
export function ruleFormula({ from, to, steps }: UnitRelation): string {
  let side = from.sign;
  let sum = false;
  for (const step of steps) {
    const scales = step.op === '×' || step.op === '÷';
    side = `${scales && sum ? `(${side})` : side} ${step.op} ${step.by}`;
    sum = !scales;
  }
  return `${to.sign} = ${side}`;
}

/** A rule in words: "To convert kilograms to pounds, multiply by 2.20462." */
export const ruleSentence = ({ from, to, steps }: UnitRelation): string =>
  `To convert ${from.plural} to ${to.plural}, ${steps.map((step) => `${STEP_WORDS[step.op]} ${step.by}`).join(', then ') || 'keep the number as it is'}.`;

const tableHtml = (head: string[], rows: string[][], classes = 'facts-table'): string =>
  `<div class="facts-scroll"><table class="${classes}"><thead><tr>${head.map((cell) => `<th scope="col">${esc(cell)}</th>`).join(' ')}</tr></thead> <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join(' ')}</tr>`).join(' ')}</tbody></table></div>`;

/**
 * The conversion block of a converter page: for a pair of units its rule and a table of common values, for a kind
 * of unit its units (or, for temperature, the formula of every pair). `name` is the page's; a pair is headed by
 * its own units ("Kilograms to pounds formula").
 */
export function conversionHtml(name: string, facts: ConversionFacts): string {
  let html = '';
  if (facts.pair) {
    const { from, to, steps, exact, one, rows } = facts.pair;
    const title = `${capitalFirst(from.plural)} to ${to.plural}`;
    const plain = steps.every((step) => step.op === '×' || step.op === '÷');
    html += `<h2>${esc(title)} formula</h2>`
      // One unit in the other, as the converter answers it, where that is the rule; otherwise the formula itself.
      + ` <p class="formula">${esc(one ? `1 ${from.sign} ${one.exact ? '=' : '≈'} ${one.result} ${to.sign}` : ruleFormula(facts.pair))}</p>`
      + ` <p>${esc(ruleSentence(facts.pair))}${plain && steps.length ? ` ${exact ? 'The factor is exact.' : `The factor is rounded to ${facts.figures} significant figures.`}` : ''}</p>`
      + ` <h2>${esc(title)} conversion table</h2> `
      + tableHtml([`${capitalFirst(from.plural)} (${from.sign})`, `${capitalFirst(to.plural)} (${to.sign})`], rows.map(([value, result, note]) => [value, note ? `${result} (${note})` : result]))
      + ` <p class="note">Each row is this converter’s own answer, to ${facts.figures} significant figures.</p>`;
  }
  if (facts.units) {
    html += `<h2>${esc(name)} units</h2> ` + tableHtml(['Unit', 'Symbol', `In ${facts.units.base.plural}`], facts.units.rows)
      + ` <p class="note">Each figure is this converter’s own answer for 1 of the unit.</p>`;
  }
  if (facts.rules) {
    // Two columns, the first free to wrap, so a phone shows the formula without scrolling the table sideways.
    html += `<h2>${esc(name)} formulas</h2> ` + tableHtml(['Conversion', 'Formula'], facts.rules.map((rule) => [`${capitalFirst(rule.from.plural)} to ${rule.to.plural}`, ruleFormula(rule)]), 'facts-table facts-rules');
  }
  return html ? `<section class="facts">${html}</section>` : '';
}

/** The conversion a page built ahead of time carries in its #details section, read back: undefined when it has none, or it cannot be read. */
export function carriedConversion(carried: string | undefined): ConversionFacts | undefined {
  if (carried === undefined) return undefined;
  try {
    const facts = JSON.parse(carried) as ConversionFacts;
    return typeof facts.figures === 'number' && (facts.pair || facts.units || facts.rules) ? facts : undefined;
  } catch {
    return undefined;
  }
}

/** What a file field's accept list offers, in words: `image/*` and its like as kinds of file, extensions as they are. */
export const KINDS_OF_FILE: Record<string, string> = { image: 'image files', audio: 'audio files', video: 'video files', font: 'font files', text: 'text files' };
/** Media types written the way their formats are: image/svg+xml is SVG. */
const formatName = (mime: string): string => {
  const name = mime.slice(mime.indexOf('/') + 1).replace(/^(x-|vnd\.)/, '').replace(/\+.*$/, '').toUpperCase();
  return name === 'WEBP' ? 'WebP' : name;
};

/** The line above a page's list of limits. */
export const LIMITS_LEAD = 'What it says when it refuses a job:';

/**
 * A tool page's limits: each line is a sentence the tool itself refuses with, in quotation marks, and nothing
 * else. A line has no title: the title of the example behind it is its author's note on what a test is for
 * ("unknown format is an error"), and the tool's sentence already says what it will not do.
 */
export function limitsHtml(name: string, says: readonly string[]): string {
  return says.length ? `<h2>${esc(name)} limits</h2><p class="limits-lead">${esc(LIMITS_LEAD)}</p><ul class="limits">${says.map((each) => `<li>“${esc(each)}”</li>`).join('')}</ul>` : '';
}

/**
 * The formats a file field accepts, from the tool's own list (the `accept` of its parameter, which is also what the
 * form's file picker offers): "image files, .svg", ".pdf", "GIF, PNG, APNG, WebP", or "any file type" when the tool
 * names none. An exact media type is left out when the list also gives extensions, which say the same more plainly.
 */
export function acceptedText(accept: readonly string[] | undefined): string {
  if (!accept?.length) return 'any file type';
  const kinds = accept.filter((item) => item.endsWith('/*')).map((item) => KINDS_OF_FILE[item.slice(0, -2)] ?? item);
  const extensions = accept.filter((item) => item.startsWith('.'));
  const types = extensions.length ? [] : accept.filter((item) => item.includes('/') && !item.endsWith('/*')).map(formatName);
  return [...new Set([...kinds, ...extensions, ...types])].join(', ');
}

/**
 * The heading and intro of the two pages that list what this browser holds (/recent and /favourites), as the page
 * built ahead of time and the browser both show them. The lists themselves, and their buttons, are the browser's.
 */
export const PERSONAL_PAGES = {
  recent: { title: 'Recent', lede: 'The last 20 tools you opened, kept in this browser only. Search ranks them a little higher.' },
  favourites: { title: 'Favourites', lede: 'The tools you starred, in the order they appear on the home page and in the sidebar. They are kept in this browser only; export them to move them to another.' },
} as const;
/**
 * The <title> and description of the site's own pages, written once: scripts/prerender.ts puts them in the page
 * built ahead of time and web/src/main.ts sets them when the page is reached from another.
 */
export const PAGE_META = {
  agents: { title: 'For agents · Gruntkit', description: 'Connect Gruntkit to an AI agent: an MCP server with search, describe and run, a command line, and a JSON catalog of every tool.' },
  'your-data': { title: 'Your data · Gruntkit', description: 'Exactly what Gruntkit keeps in your browser, how big it is, and how to erase it. There are no accounts, and your files are never sent to us.' },
  recent: { title: 'Recent · Gruntkit', description: 'The tools you opened lately, kept in this browser only.' },
  favourites: { title: 'Favourites · Gruntkit', description: 'Your starred tools: reorder them, remove them, or export them to another browser.' },
  selftest: { title: 'Self-test · Gruntkit', description: 'Runs every tool’s worked examples in this browser.' },
} as const;
export const pageHeadHtml = (title: string, lede: string): string =>
  `<div class="page-head"><h1 class="tool-title">${esc(title)}</h1><p class="lede">${esc(lede)}</p></div>`;

/**
 * The page shown at an address the site does not have, as 404.html holds it and as the browser draws it. The
 * browser then fills the marked part with the pages whose names are nearest the address, which only it can know.
 */
export const NOT_FOUND_TITLE = 'Not found · Gruntkit';
export function notFoundHtml(): string {
  return `<div class="prose">${pageHeadHtml('No such page', 'There is no page at this address.')}<div class="near" data-live></div><p><a href="/">See every tool</a>.</p></div>`;
}
