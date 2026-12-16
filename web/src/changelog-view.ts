// The "Changelog" page (/changelog) as one string of HTML, and the Atom feed of the same releases (/changelog.xml).
// Both are made from CHANGELOG.md at the root of the repository, the file npm and GitHub show: `npm run catalog`
// reads it with parseChangelog and writes web/src/generated/changelog.json, which scripts/prerender.ts and the
// browser (web/src/pages.ts) both draw the page from, so the page built ahead of time and the live one are the same.
//
// The file is held to a small form so it can be read this way, and parseChangelog refuses anything else:
//   # Changelog                      once, then paragraphs about the file
//   ## Unreleased                    what is on the main branch and in no release yet (optional, first)
//   ## 0.6.1 - 2026-12-16            a release: its version and the day npm published it
//   ### Added | Changed | Fixed      groups, in that order, each a list of "- " items
// An item may run onto lines indented by two spaces. In the text, `code` and https:// addresses are marked up.
// test/changelog.test.ts checks the file against this form, and that its newest release is package.json's version.
import { esc } from './views.ts';

export const GROUPS = ['Added', 'Changed', 'Fixed'] as const;
export type Group = (typeof GROUPS)[number];

export interface Release {
  /** A version such as 0.6.1, or "Unreleased". */
  version: string;
  /** The day it was published, YYYY-MM-DD; none for Unreleased. */
  date?: string;
  groups: { title: Group; items: string[] }[];
}

export interface Changelog {
  /** The paragraphs under the title. */
  intro: string[];
  releases: Release[];
}

export const UNRELEASED = 'Unreleased';
const RELEASE = /^## (\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})$/;

/** Reads CHANGELOG.md; throws with the line number on anything outside the form above. */
export function parseChangelog(text: string): Changelog {
  const intro: string[] = [];
  const releases: Release[] = [];
  let paragraph: string[] = [];
  let item: string[] | undefined;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const fail = (at: number, why: string): never => { throw new Error(`CHANGELOG.md line ${at + 1}: ${why}: ${JSON.stringify(lines[at])}`); };
  const endItem = () => {
    const group = releases.at(-1)?.groups.at(-1);
    if (item && group) group.items.push(item.join(' '));
    item = undefined;
  };
  if (lines[0] !== '# Changelog') fail(0, 'the file starts with "# Changelog"');
  lines.forEach((line, at) => {
    if (at === 0) return;
    if (line.startsWith('## ')) {
      endItem();
      const match = RELEASE.exec(line);
      if (line === `## ${UNRELEASED}`) {
        if (releases.length) fail(at, 'Unreleased comes before every release');
        releases.push({ version: UNRELEASED, groups: [] });
      } else if (match) releases.push({ version: match[1]!, date: match[2]!, groups: [] });
      else fail(at, 'a release heading is "## <version> - <YYYY-MM-DD>" or "## Unreleased"');
    } else if (line.startsWith('### ')) {
      endItem();
      const release = releases.at(-1) ?? fail(at, 'a group comes under a release');
      const title = line.slice(4) as Group;
      if (!GROUPS.includes(title)) fail(at, `a group is one of ${GROUPS.join(', ')}`);
      const last = release.groups.at(-1);
      if (last && GROUPS.indexOf(last.title) >= GROUPS.indexOf(title)) fail(at, `groups come once each, in the order ${GROUPS.join(', ')}`);
      release.groups.push({ title, items: [] });
    } else if (line.startsWith('- ')) {
      endItem();
      if (!releases.at(-1)?.groups.length) fail(at, 'an item comes under a group');
      item = [line.slice(2).trim()];
    } else if (line.startsWith('  ') && item && line.trim()) {
      item.push(line.trim());
    } else if (line.trim() === '') {
      endItem();
      if (paragraph.length) intro.push(paragraph.join(' '));
      paragraph = [];
    } else if (!releases.length) {
      paragraph.push(line.trim());
    } else fail(at, 'under a release there are only groups and their items');
  });
  endItem();
  if (paragraph.length) intro.push(paragraph.join(' '));
  for (const release of releases) {
    if (!release.groups.length || release.groups.some((group) => !group.items.length)) throw new Error(`CHANGELOG.md: ${release.version} has a group with no items, or no group`);
  }
  return { intro, releases };
}

/** The released versions, newest first (the file's order). */
export const released = (log: Changelog): Release[] => log.releases.filter((release) => release.version !== UNRELEASED);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** 2026-12-16 as "16 December 2026", the same in every time zone and locale. */
export const longDate = (day: string): string => {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[month! - 1]} ${year}`;
};

/** A line of the file as HTML: escaped, with `code` and https:// addresses marked up. */
export function inlineHtml(text: string): string {
  return text.split(/(`[^`]+`)/).map((part) => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return part.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:)])/).map((bit) => (bit.startsWith('https://') ? `<a href="${esc(bit)}">${esc(bit)}</a>` : esc(bit))).join('');
  }).join('');
}

/** The anchor of a release on the page: #v0.6.1, or #unreleased. */
export const anchorOf = (release: Release): string => (release.version === UNRELEASED ? 'unreleased' : `v${release.version}`);

const releaseHtml = (release: Release): string =>
  `<section class="block release" id="${esc(anchorOf(release))}"><h2>${esc(release.version)}${release.date ? ` <time class="release-date" datetime="${esc(release.date)}">${esc(longDate(release.date))}</time>` : ''}</h2>`
  + release.groups.map((group) => `<h3>${esc(group.title)}</h3><ul class="leaves">${group.items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</ul>`).join('')
  + '</section>';

export function changelogHtml(log: Changelog): string {
  const [first, ...rest] = log.intro;
  return `<div class="prose"><div class="page-head"><h1 class="tool-title">Changelog</h1><p class="lede">${inlineHtml(first ?? '')}</p></div>`
    + rest.map((paragraph) => `<p>${inlineHtml(paragraph)}</p>`).join('')
    + `<p class="note">The same list is in <a href="https://github.com/jagjeetdhaliwal/gruntkit/blob/main/CHANGELOG.md">CHANGELOG.md</a> in the repository, and as an Atom feed at <a href="/changelog.xml">changelog.xml</a>.</p>`
    + log.releases.map(releaseHtml).join('')
    + '</div>';
}

const xml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** /changelog.xml: an Atom feed (RFC 4287) with an entry for each release, newest first. Unreleased is no entry. */
export function changelogAtom(log: Changelog, site: string): string {
  const releases = released(log);
  const stamp = (day: string) => `${day}T00:00:00Z`;
  return '<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n'
    + '  <title>Gruntkit changelog</title>\n'
    + `  <id>${xml(site)}/changelog</id>\n`
    + `  <link rel="alternate" type="text/html" href="${xml(site)}/changelog"/>\n`
    + `  <link rel="self" type="application/atom+xml" href="${xml(site)}/changelog.xml"/>\n`
    + `  <updated>${stamp(releases[0]?.date ?? '2026-12-10')}</updated>\n`
    + '  <author><name>Gruntkit</name></author>\n'
    + releases.map((release) => '  <entry>\n'
      + `    <title>Gruntkit ${xml(release.version)}</title>\n`
      + `    <id>${xml(site)}/changelog#${xml(anchorOf(release))}</id>\n`
      + `    <link rel="alternate" type="text/html" href="${xml(site)}/changelog#${xml(anchorOf(release))}"/>\n`
      + `    <updated>${stamp(release.date!)}</updated>\n`
      + `    <content type="html">${xml(release.groups.map((group) => `<h3>${esc(group.title)}</h3><ul>${group.items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</ul>`).join(''))}</content>\n`
      + '  </entry>\n').join('')
    + '</feed>\n';
}
