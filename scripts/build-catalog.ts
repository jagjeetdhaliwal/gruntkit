// Writes the machine-readable catalog and llms.txt that the website serves.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { buildCatalog, buildLlmsTxt } from '../src/catalog.ts';
import { groups } from '../src/tools.ts';

const out = new URL('../web/public/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('catalog.json', out), JSON.stringify(buildCatalog(), null, 2) + '\n');
writeFileSync(new URL('llms.txt', out), buildLlmsTxt());

// What the website needs to list and find tools without loading their code.
const index = Object.entries(groups).flatMap(([group, list]) => list.map(({ id, name, description, category, keywords }) => ({ id, name, description, category, keywords, group })));
const generated = new URL('../web/src/generated/', import.meta.url);
mkdirSync(generated, { recursive: true });
writeFileSync(new URL('tools-index.json', generated), JSON.stringify(index) + '\n');
console.log(`catalog: ${buildCatalog().tools.length} tools`);

// pdf.js reads fonts, character maps, colour profiles and decoders from these folders at run time.
// They are copied from the installed pdfjs-dist so they always match its version.
const pdfjs = new URL('pdfjs/', out);
rmSync(pdfjs, { recursive: true, force: true });
for (const directory of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) cpSync(new URL(`../node_modules/pdfjs-dist/${directory}/`, import.meta.url), new URL(`${directory}/`, pdfjs), { recursive: true });
