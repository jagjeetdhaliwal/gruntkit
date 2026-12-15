// Page markup as plain strings. The same functions build the pre-rendered pages
// (scripts/prerender.ts, in Node) and the live pages in the browser, so both show
// exactly the same thing. Every value from data goes through esc(); attributes are
// always double-quoted.
//
// Two rules for whoever reads a page as plain text (a search engine, the markdown version made for agents):
// a page's heading and intro go in a <div>, never a <header>, which the markdown version leaves out; and the
// parts of a link (a name, then its id or a blurb) have a space between them. Each such link is a flex box,
// where a space on its own is not drawn, so the layout is as it was and the text reads "Merge PDFs pdf-merge".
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
}

export type Lookup = (id: string) => Entry | undefined;

/**
 * A description that fits a search result or a link preview: about 160 characters at most.
 * Long ones keep whole sentences where they can; short ones say what every page offers.
 */
/** Added to a short description: true of every page, and worded for text tools as well as file tools. */
const TAGLINE = ' Free, and it runs in your browser: nothing you enter is uploaded.';
/** Sentence ends, but not the stops inside "e.g.", "i.e.", "etc." or "vs.", which are followed by more of the sentence. */
// A new sentence starts with a capital or a quote: "Rec. 709" and "e.g. a list" do not end one.
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|etc|vs|approx|incl|cf|no|fig|ca|rec|ref|ver|vol)\.)(?<=[.!?])\s+(?=[\p{Lu}"“‘(])/iu;

export function snippet(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const withTagline = (lead: string) => {
    const ended = /[.!?:]$/.test(lead) ? lead : `${lead}.`;
    // Not added when the text already says it (the category pages end "… free tools that run in your browser.").
    return ended.length + TAGLINE.length <= 160 && !/in your browser/i.test(ended) ? ended + TAGLINE : lead;
  };
  if (clean.length <= 160) return clean.length < 100 ? withTagline(clean) : clean;
  let kept = '';
  // Whole sentences from the start. (Matching sentences with a global regex skipped text it could not match, so
  // "… H.264 and AAC." lost everything before "264".)
  for (const part of clean.split(SENTENCE_END)) {
    if (!/[.!?]$/.test(part) || `${kept} ${part}`.trim().length > 158) break;
    kept = `${kept} ${part}`;
  }
  // A whole first sentence, even a short one, reads better than a longer text cut off mid-way.
  if (kept.trim().length >= 40) return kept.trim().length < 100 ? withTagline(kept.trim()) : kept.trim();
  const cut = clean.slice(0, 156);
  const at = Math.max(cut.lastIndexOf('; '), cut.lastIndexOf(', '), cut.lastIndexOf(': '));
  const end = at > 90 ? at : cut.lastIndexOf(' ');
  return `${cut.slice(0, end).replace(/[,;:\s]+$/, '')}…`;
}

export const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Tool ids written in running text (use pdf-digital-sign): a page id the site has, other than the page itself. */
export const ID_IN_TEXT = /\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g;

/** An intro with the site's page ids in it as links, for the prerendered HTML. */
export const ledeHtml = (text: string, isPage: (id: string) => boolean, self: string): string => {
  let out = '';
  let at = 0;
  for (const match of text.matchAll(ID_IN_TEXT)) {
    const id = match[0];
    if (id === self || !isPage(id)) continue;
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
  ['Requests you send with the HTTP client.', 'They go to the address you enter, as you wrote them.'],
  ['Page requests.', 'Like any web host, Cloudflare sees which pages are loaded.'],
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

/** The HTML of a command's output for a static page, laid out as layoutRuns says. */
export function outputHtml(text: string): { html: string; keep: boolean } {
  const runs = layoutRuns(text);
  if (runs === 'keep') return { html: esc(text), keep: true };
  if (runs === 'wrap') return { html: esc(text), keep: false };
  return { html: runsHtml(runs), keep: false };
}

/** Runs as HTML: each a block of its own; one that starts a new paragraph keeps the blank line before it. */
export const runsHtml = (runs: Run[]): string => runs.map((run) =>
  `<span class="${run.kept ? 'kept-block' : 'wrap-block'}${/^\n\n/.test(run.text) ? ' gap' : ''}">${esc(run.text.replace(/^\n+/, ''))}</span>`).join('');
