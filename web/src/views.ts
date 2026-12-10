// Page markup as plain strings. The same functions build the pre-rendered pages
// (scripts/prerender.ts, in Node) and the live pages in the browser, so both show
// exactly the same thing. Every value from data goes through esc(); attributes are
// always double-quoted.
import { COMMON_JOBS, SECTIONS, type Section } from '../../src/taxonomy.ts';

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
}

export type Lookup = (id: string) => Entry | undefined;

export const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const ICONS = {
  search: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  star: '<svg aria-hidden="true" class="star" width="14" height="14" viewBox="0 0 24 24" stroke-width="1.5"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/></svg>',
  upload: '<svg aria-hidden="true" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 15V3m0 0-4 4m4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>',
  panel: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16"/><path d="M9 4v16M15 10l-2 2 2 2"/></svg>',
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
    `<a class="side-link${extra ? '' : ' plain'}" href="${href}" data-tip="${esc(label)}">${svg || `<span class="side-glyph" aria-hidden="true">${esc(glyph)}</span>`}<span class="side-label">${esc(label)}</span>${extra}</a>`;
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

const DROP_EXAMPLE: [string, string][] = [['image-compress', 'Make it smaller'], ['image-to-jpg', 'Convert to JPG'], ['remove-metadata', 'Remove location data'], ['image-crop', 'Crop']];

export function homeHtml(lookup: Lookup): string {
  const total = totalCount();
  const jobs = COMMON_JOBS.map((job) => `<a class="job" href="/${esc(job.id)}"><span class="job-title">${esc(job.title)}</span><span class="job-blurb">${esc(job.blurb)}</span><span class="tid">${esc(job.id)}</span></a>`).join('');
  const sections = SECTIONS.map((section) =>
    `<a class="cat-card" href="/${section.slug}"><span class="cat-card-top"><span class="cat-card-name">${esc(section.title)}</span><span class="count">${sectionCount(section)}</span></span><span class="cat-card-verbs">${esc(section.verbs)}</span></a>`).join('');
  const example = DROP_EXAMPLE.filter(([id]) => lookup(id)).map(([id, label]) => `<a class="chip" href="/${id}">${esc(label)}</a>`).join('');
  return `<div class="home">
<section class="hero">
<div class="hero-main">
<h1>Grunt work,<br>done exactly.</h1>
<p class="lede">Small tools for images, PDFs, text, data and code. Use them here, or let your AI agent call the same tools.</p>
<form class="ask" id="ask-form" role="search" action="/" autocomplete="off">
<label for="ask" class="eyebrow">Type a tool, or describe the job</label>
<div class="ask-box"><span class="prompt" aria-hidden="true">❯</span><input id="ask" name="q" type="text" spellcheck="false" placeholder="compress, merge pdf, word count…"><kbd aria-hidden="true">⌘K</kbd><button type="submit" class="go">Go</button></div>
<div class="ask-results" id="ask-results" hidden><ul class="results" id="ask-list" role="listbox" aria-label="Matching tools"></ul></div>
<p class="ask-note">Matches appear as you type, on your device. Choose “Ask AI” to describe a job in your own words.</p>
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
<div class="card"><div class="card-head"><h2>Recently used</h2><button type="button" class="link-btn" id="recent-clear" hidden>Clear</button></div><ul class="card-list" id="recent-list"><li class="empty-row">Tools you open appear here.</li></ul><p class="small">Kept in this browser only.</p></div>
<div class="card"><div class="card-head"><h2>Your favourites</h2><a href="/favourites" class="small-link">Manage →</a></div><ul class="card-list" id="fav-list"><li class="empty-row">No favourites yet.</li></ul><p class="small">Star a tool from its page to pin it here and in the sidebar.</p></div>
</section>
<section class="block"><div class="sec-head"><h2>Common jobs</h2><a href="#browse" class="small-link">All ${total} tools →</a></div><div class="job-grid">${jobs}</div></section>
<section class="block" id="browse"><div class="sec-head"><h2>Browse by what you have</h2></div><div class="cat-grid">${sections}</div></section>
<section class="agents-band">
<div><h2>Give your agent the same tools</h2><p>Models guess at counting, hashing and converting. Gruntkit gives them exact answers over MCP or the command line.</p><a href="/agents">Set up for agents →</a></div>
<pre><code>claude mcp add gruntkit -- npx -y gruntkit mcp

npx -y gruntkit word-counter "one two three"</code></pre>
</section>
</div>`;
}

// ----- category -----

export function categoryHtml(section: Section, lookup: Lookup): string {
  const name = (id: string, label: string) => label || lookup(id)?.name || id;
  const featured = section.featured.map((item, i) => {
    const entry = lookup(item.id);
    return `<a class="feature${i === 0 ? ' feature-dark' : ''}" href="/${esc(item.id)}"><span class="eyebrow">${esc(item.kicker)}</span><span class="feature-name">${esc(entry?.name ?? item.id)}</span><span class="feature-text">${esc(entry?.description ?? '')}</span></a>`;
  }).join('');
  const groups = section.groups.map((group) => `<section class="group" id="${esc(group.id)}" aria-labelledby="g-${esc(group.id)}">
<div class="sec-head"><h2 id="g-${esc(group.id)}">${esc(group.title)}</h2><span class="count">${plural(group.items.length, 'tool')}</span></div>
<ul class="tool-grid">${group.items.map((item) => `<li><a href="/${esc(item.id)}" title="${esc(lookup(item.id)?.description ?? '')}"><span class="tool-name">${esc(name(item.id, item.label))}</span><span class="tid">${esc(item.id)}</span></a></li>`).join('')}</ul>
</section>`).join('\n');
  return `<div class="category">
<header class="cat-head">
<div class="cat-intro"><p class="eyebrow accent">${esc(section.title)} · ${plural(sectionCount(section), 'tool')}</p><h1>${esc(section.heading)}</h1><p class="lede">${esc(section.blurb)}</p></div>
<nav class="jumps" aria-label="Jobs on this page">${section.groups.map((group) => `<a class="chip" href="#${esc(group.id)}">${esc(group.title)}</a>`).join('')}</nav>
</header>
<section class="featured" aria-label="Featured">${featured}</section>
${groups}
</div>`;
}
