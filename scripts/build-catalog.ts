// Writes the machine-readable catalog and llms.txt that the website serves.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildCatalog, buildLlmsTxt } from '../src/catalog.ts';

const out = new URL('../web/public/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('catalog.json', out), JSON.stringify(buildCatalog(), null, 2) + '\n');
writeFileSync(new URL('llms.txt', out), buildLlmsTxt());
console.log(`catalog: ${buildCatalog().tools.length} tools`);
