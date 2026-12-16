// Writes the machine-readable catalog, llms.txt and llms-full.txt that the website serves, the figures the
// "For agents", About and Privacy pages state, and the releases of CHANGELOG.md for the Changelog page.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { buildCatalog, buildLlmsFullTxt, buildLlmsTxt } from '../src/catalog.ts';
import { pageBlurb } from '../src/needs.ts';
import { groups, tools } from '../src/tools.ts';
import { packed, type Listed } from '../web/src/index-rows.ts';
import { hubsOf, notNamesOf } from '../web/src/related.ts';
import { parseChangelog } from '../web/src/changelog-view.ts';
import { agentsFacts } from './agents-facts.ts';
import { loadApps } from './load-apps.ts';

const out = new URL('../web/public/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('catalog.json', out), JSON.stringify(buildCatalog(), null, 2) + '\n');
writeFileSync(new URL('llms.txt', out), buildLlmsTxt());
writeFileSync(new URL('llms-full.txt', out), buildLlmsFullTxt());

// What the website needs to list and find tools without loading their code: each tool's id, name, description and
// search words, under the file of src/tools/ that holds it (web/src/index-rows.ts has the shape). Nothing the site
// does not read is written: a tool's category is in its code and in catalog.json.
// A preset tool names its general tool (hub), so Related can link Markdown to Word to Document Converter.
// A tool's inputs are not in the index, so what they rule out as a name for it (notNames) is.
const hubs = hubsOf(tools);
const notNames = notNamesOf(tools);
const index: Listed[] = Object.entries(groups).flatMap(([group, list]) => list.map(({ id, name, description, keywords, needs }) => ({ id, name, description: pageBlurb({ description, needs }), keywords: [...keywords], group, ...(needs ? { needs } : {}), ...(hubs.has(id) ? { hub: hubs.get(id)! } : {}), ...(notNames.has(id) ? { notNames: notNames.get(id)! } : {}) })));
const generated = new URL('../web/src/generated/', import.meta.url);
mkdirSync(generated, { recursive: true });
writeFileSync(new URL('tools-index.json', generated), JSON.stringify(packed(index)) + '\n');
// The same for the browser apps, so that listing and finding them takes none of their code either: an app's code is
// fetched when its page is opened, from the file of web/src/apps/ it is listed under (web/src/app-files.ts).
const apps: Listed[] = (await loadApps()).map(({ id, name, description, keywords, file }) => ({ id, name, description, keywords: keywords ?? [], group: file }));
writeFileSync(new URL('apps-index.json', generated), JSON.stringify(packed(apps)) + '\n');

// The figures the "For agents" page states, for the page built ahead of time and the one the browser draws.
writeFileSync(new URL('agents-facts.json', generated), JSON.stringify(await agentsFacts(), null, 2) + '\n');
// CHANGELOG.md, read once here (parseChangelog refuses a file out of its form), for the Changelog page built ahead of
// time, the one the browser draws, and the Atom feed.
writeFileSync(new URL('changelog.json', generated), JSON.stringify(parseChangelog(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')), null, 2) + '\n');
console.log(`catalog: ${buildCatalog().tools.length} tools, ${apps.length} apps`);

// pdf.js reads fonts, character maps, colour profiles and decoders from these folders at run time.
// They are copied from the installed pdfjs-dist so they always match its version.
const pdfjs = new URL('pdfjs/', out);
rmSync(pdfjs, { recursive: true, force: true });
for (const directory of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) cpSync(new URL(`../node_modules/pdfjs-dist/${directory}/`, import.meta.url), new URL(`${directory}/`, pdfjs), { recursive: true });

// TypeScript 5.9's lib.*.d.ts files (the built-in types: ES versions, DOM...) for type-checking in the
// browser. Each is a file of its own, fetched only when a check needs it (see web/src/typescript.ts).
const tsVersion: string = JSON.parse(readFileSync(new URL('../node_modules/typescript-js/package.json', import.meta.url), 'utf8')).version;
const tsLibs = new URL('typescript-lib/', out);
rmSync(tsLibs, { recursive: true, force: true });
mkdirSync(new URL(`${tsVersion}/`, tsLibs), { recursive: true });
for (const name of readdirSync(new URL('../node_modules/typescript-js/lib/', import.meta.url))) {
  if (name.startsWith('lib.') && name.endsWith('.d.ts')) cpSync(new URL(`../node_modules/typescript-js/lib/${name}`, import.meta.url), new URL(`${tsVersion}/${name}`, tsLibs));
}

// bergamot-translator's worker script and WebAssembly (MPL-2.0, about 5 MB), byte for byte, for the
// offline translator: the script finds its .wasm beside itself, so they stay together in one folder.
const bergamot = new URL('bergamot/', out);
rmSync(bergamot, { recursive: true, force: true });
const bergamotPkg = new URL('../node_modules/@browsermt/bergamot-translator/', import.meta.url);
const bergamotVersion: string = JSON.parse(readFileSync(new URL('package.json', bergamotPkg), 'utf8')).version;
mkdirSync(new URL(`${bergamotVersion}/`, bergamot), { recursive: true });
for (const name of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) cpSync(new URL(`worker/${name}`, bergamotPkg), new URL(`${bergamotVersion}/${name}`, bergamot));
writeFileSync(new URL(`${bergamotVersion}/LICENSE.txt`, bergamot), 'bergamot-translator, https://github.com/browsermt/bergamot-translator\nMozilla Public License 2.0: https://www.mozilla.org/en-US/MPL/2.0/\n');

// Pyodide (MPL-2.0, about 13 MB) for the Python playground: the runtime, its WebAssembly, the
// standard library and the lock file, byte for byte, in one folder per version (Pyodide finds the
// others beside pyodide.mjs).
const pyodide = new URL('pyodide/', out);
rmSync(pyodide, { recursive: true, force: true });
const pyodidePkg = new URL('../node_modules/pyodide/', import.meta.url);
const pyodideVersion: string = JSON.parse(readFileSync(new URL('package.json', pyodidePkg), 'utf8')).version;
mkdirSync(new URL(`${pyodideVersion}/`, pyodide), { recursive: true });
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) cpSync(new URL(name, pyodidePkg), new URL(`${pyodideVersion}/${name}`, pyodide));
writeFileSync(new URL(`${pyodideVersion}/LICENSE.txt`, pyodide), 'Pyodide, https://github.com/pyodide/pyodide\nMozilla Public License 2.0: https://www.mozilla.org/en-US/MPL/2.0/\n');
