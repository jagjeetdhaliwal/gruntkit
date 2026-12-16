// Splits every site page into review batches for the by-hand pass (see README.md): tools by category, about 25 to a
// batch; browser apps; alias pages (lighter review, many to a batch); and the site's own pages.
//   node test/manual/plan.ts        writes test/manual/batches/<id>.txt, one page id a line, unless it exists
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { aliases } from '../../src/aliases.ts';
import { CATEGORIES } from '../../src/registry.ts';
import { tools } from '../../src/tools.ts';

const dir = new URL('./batches/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const known = new Set([...tools.map((t) => t.id), ...aliases.map((a) => a.id)]);
const others = readdirSync(new URL('../../web/dist/', import.meta.url).pathname).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5)).filter((id) => !known.has(id));
const SITE = new Set(['index', '404', 'agents', 'favourites', 'recent', 'your-data', 'about', 'changelog', 'privacy', 'selftest', ...CATEGORIES, 'code', 'numbers', 'audio-video']);
const site = others.filter((id) => SITE.has(id));
const apps = others.filter((id) => !SITE.has(id));

const batches: [string, string[]][] = [];
const chunk = (prefix: string, ids: string[], size: number) => {
  const count = Math.ceil(ids.length / size);
  for (let i = 0; i < count; i++) batches.push([`${prefix}-${String(i + 1).padStart(2, '0')}`, ids.slice(Math.floor((i * ids.length) / count), Math.floor(((i + 1) * ids.length) / count))]);
};
for (const category of CATEGORIES) chunk(`tools-${category}`, tools.filter((t) => t.category === category).map((t) => t.id), 25);
chunk('apps', apps, 15);
chunk('aliases', aliases.map((a) => a.id), 80);
batches.push(['site-pages', site]);

let written = 0;
for (const [id, ids] of batches) {
  const path = `${dir}${id}.txt`;
  if (existsSync(path)) continue;
  writeFileSync(path, `${ids.join('\n')}\n`);
  written++;
}
console.log(`${batches.length} batches (${written} new): ${batches.reduce((n, [, ids]) => n + ids.length, 0)} pages; ${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases, ${site.length} site pages`);
