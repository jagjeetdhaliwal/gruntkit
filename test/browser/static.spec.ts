// The pre-built pages in web/dist, read as files: no browser is needed. The
// web server in playwright.config.ts builds the site before this runs.
import { existsSync, readFileSync } from 'node:fs';
import { aliases } from '../../src/aliases.ts';
import { tools } from '../../src/tools.ts';
import { expect, test } from '@playwright/test';

const SITE = 'https://gruntkit.com';
const dist = new URL('../../web/dist/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dist), 'utf8');

/** Every browser app. apps.spec.ts, audio.spec.ts and recorders.spec.ts test each one. */
export const APP_IDS = [
  'csv-studio', 'csv-chart', 'json-studio', 'json-viewer',
  'browser-info', 'keyboard-tester', 'html-playground', 'css-playground', 'javascript-playground', 'http-client',
  'stopwatch', 'timer', 'pomodoro-timer', 'font-pairing', 'svg-tools', 'image-viewer', 'photo-editor', 'latex-editor',
  'pdf-viewer', 'pdf-presentation', 'pdf-organizer', 'pdf-editor', 'pdf-annotate', 'pdf-studio',
  'tone-generator', 'noise-generator', 'frequency-sweep', 'binaural-beats', 'dtmf-generator', 'metronome',
  'voice-recorder', 'webcam-recorder', 'screen-recorder', 'webcam-photo',
];

const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function headOf(html: string) {
  const one = (pattern: RegExp) => {
    const all = [...html.matchAll(new RegExp(pattern, 'g'))];
    return all.length === 1 ? unescape(all[0]![1]!) : `${all.length} matches`;
  };
  return {
    title: one(/<title>([^<]*)<\/title>/),
    description: one(/<meta name="description" content="([^"]*)">/),
    canonical: one(/<link rel="canonical" href="([^"]*)">/),
    h1: one(/<h1[^>]*>([^<]*)<\/h1>/),
    noindex: html.includes('<meta name="robots" content="noindex">'),
  };
}

function expectPage(id: string, name: string, description: string) {
  const file = `${id}.html`;
  expect(existsSync(new URL(file, dist)), file).toBe(true);
  const html = read(file);
  expect(headOf(html), file).toEqual({ title: `${name} · Gruntkit`, description, canonical: `${SITE}/${id}`, h1: name, noindex: false });
  // The heading sits in the page's own HTML, ahead of any script.
  expect(html, file).toMatch(/<div class="prerendered">[\s\S]*?<h1 class="tool-title">/);
}

test('every tool has a pre-built page with its title, description, canonical and heading', () => {
  expect(tools.length).toBeGreaterThan(400);
  for (const tool of tools) expectPage(tool.id, tool.name, tool.description);
});

test('every alias has a pre-built page under its own name', () => {
  for (const alias of aliases) {
    expectPage(alias.id, alias.name, alias.blurb);
    // The page links to the tool or app that does the work.
    expect(read(`${alias.id}.html`), alias.id).toContain(`href="/${alias.target}"`);
  }
});

test('every browser app has a pre-built page, and every app is covered by a test', () => {
  const home = read('index.html');
  const listed = new Set([...home.matchAll(/<li><a href="\/([^"]+)">/g)].map((m) => m[1]!));
  const toolIds = new Set(tools.map((tool) => tool.id));
  // What the home page lists besides the tools is the set of apps.
  expect([...listed].filter((id) => !toolIds.has(id)).sort()).toEqual([...APP_IDS].sort());
  for (const id of APP_IDS) {
    const head = headOf(read(`${id}.html`));
    expect(head.title, id).toBe(`${head.h1} · Gruntkit`);
    expect(head.description.length, id).toBeGreaterThan(40);
    expect(head.canonical, id).toBe(`${SITE}/${id}`);
    expect(head.noindex, id).toBe(false);
  }
});

test('the sitemap lists exactly the pages to index, and robots.txt points at it', () => {
  const sitemap = [...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
  const expected = ['', ...tools.map((t) => t.id), ...APP_IDS, ...aliases.map((a) => a.id), 'agents'].map((path) => `${SITE}/${path}`);
  expect(new Set(sitemap).size, 'no address twice').toBe(sitemap.length);
  expect([...sitemap].sort()).toEqual([...expected].sort());
  const robots = read('robots.txt');
  expect(robots).toMatch(/^User-agent: \*$/m);
  expect(robots).toMatch(/^Disallow: \/selftest$/m);
  expect(robots).toMatch(new RegExp(`^Sitemap: ${SITE}/sitemap.xml$`, 'm'));
});

test('the 404 page and the self-test are kept out of search results', () => {
  for (const [file, h1] of [['404.html', 'No such page'], ['selftest.html', 'Self-test']] as const) {
    const head = headOf(read(file));
    expect(head.noindex, file).toBe(true);
    expect(head.h1, file).toBe(h1);
  }
  expect(headOf(read('404.html')).title).toBe('Not found · Gruntkit');
  expect(headOf(read('agents.html'))).toMatchObject({ title: 'For agents · Gruntkit', canonical: `${SITE}/agents`, noindex: false });
});
