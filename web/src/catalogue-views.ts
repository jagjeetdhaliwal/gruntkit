// Page markup that needs the list of every page: the sidebar, the home page, a section page, and the parts of a tool's
// or app's page that name other pages (its intro, "Also called", Related, Presets). Like views.ts, these are plain
// strings made by the same functions for the pages built ahead of time (scripts/prerender.ts, in Node) and for the
// browser. They are kept apart from views.ts because of what they import: the taxonomy and every other name, which
// reach the browser as part of the catalogue (catalogue.ts) and not with the script a page starts with.
import { COMMON_JOBS, SECTIONS, type Section } from '../../src/taxonomy.ts';
import type { PageParts } from './built-page.ts';
import { alsoCalled, copiesOf, presetLinks, presetsOf, relatedTools, sectionLink } from './related.ts';
import { branded, esc, ledeHtml, ICONS, TITLE_LIMIT, type Entry, type Lookup } from './views.ts';

// ----- titles and counts -----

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

// Each one checked: tools run in the page (no uploads); there are no accounts or
// sign-up; the site loads no analytics, ad or other third-party scripts and sets no
// cookies (test/browser/site.spec.ts checks for third-party requests). "Works offline"
// is not claimed: there is no service worker, and many tools fetch their code when
// opened or run.
const PROOFS: [icon: string, title: string, text: string][] = [
  [PROOF_ICONS.device, 'Runs on your device', 'Tools work right here, in this browser tab. Nothing is uploaded, and the pages you have used keep working with the wifi off.'],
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
  return namesHtml(entry ? alsoCalled(entry, lookup) : []);
}

function namesHtml(names: string[]): string {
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

/**
 * The tools a page lists under Related (relatedTools in related.ts), each a link with its name and id, then a link
 * to the whole section. The space between a name and its id is not drawn (the link is a flex row); it keeps them
 * apart as plain text. Nothing for a page the taxonomy does not place.
 */
export function relatedHtml(pageId: string, targetId: string, lookup: Lookup): string {
  const picked = relatedTools(pageId, targetId, lookup);
  if (!picked) return '';
  const { items: others, section } = picked;
  return `<div class="related"><h2>Related</h2><ul class="related-list">${others.map((item) => `<li><a href="/${esc(item.id)}"><span class="related-name">${esc(lookup(item.id)?.name ?? item.id)}</span> <span class="tid dim">${esc(item.id)}</span></a></li>`).join('')}</ul><a href="/${section.slug}" class="small-link">${esc(sectionLink(section.heading))}</a></div>`;
}

/**
 * The parts of a tool's or app's page that name other pages, for the page `pageId` of the tool or app `targetId`
 * (the same id unless the page is another name for it). scripts/prerender.ts builds every page with these; the
 * browser draws them again only for a page reached from another (see built-page.ts). A tool's or app's own page
 * says what else it is called, and a preset page the names of its copies; any other page under another name
 * already is one of those names.
 */
export function pageParts(pageId: string, blurb: string, targetId: string, lookup: Lookup): PageParts {
  return {
    lede: `<p class="lede">${ledeHtml(blurb, lookup, pageId, targetId)}</p>`,
    // A preset page's line names only the pages that are copies of it (Alias.copyOf).
    alsoCalled: pageId === targetId ? alsoCalledHtml(lookup(targetId), lookup) : namesHtml(copiesOf(pageId)),
    related: relatedHtml(pageId, targetId, lookup),
    presets: presetsHtml(pageId, targetId),
  };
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
