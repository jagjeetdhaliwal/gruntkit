// What the site knows about every page without loading any tool or app code: tools and browser apps from the
// indexes scripts/build-catalog.ts writes, and alias pages. It is part of the catalogue (catalogue.ts), which the
// browser fetches when it is first needed: the script a page starts with does not hold it.
import { aliases } from '../../src/aliases.ts';
import type { Need } from '../../src/needs.ts';
import appsIndex from './generated/apps-index.json';
import toolsIndex from './generated/tools-index.json';
import { listed, type Index } from './index-rows.ts';
import type { Entry } from './views.ts';

const index = listed(toolsIndex as unknown as Index);
const apps = listed(appsIndex as unknown as Index);

export const entries: Entry[] = [
  ...index.map((tool): Entry => ({ id: tool.id, name: tool.name, description: tool.description, ...(tool.needs ? { needs: tool.needs as Need } : {}), keywords: tool.keywords, kind: 'tool', ...(tool.hub ? { hub: tool.hub } : {}), ...(tool.notNames ? { notNames: tool.notNames } : {}) })),
  ...apps.map((app): Entry => ({ id: app.id, name: app.name, description: app.description, keywords: app.keywords, kind: 'app' })),
];
const base = new Map(entries.map((entry) => [entry.id, entry]));
for (const alias of aliases) {
  if (base.has(alias.target)) entries.push({ id: alias.id, name: alias.name, description: alias.blurb, keywords: alias.keywords ?? [], kind: 'alias', target: alias.target });
}

const byId = new Map(entries.map((entry) => [entry.id, entry]));
export const lookup = (id: string): Entry | undefined => byId.get(id);

const groups = new Map(index.map((tool) => [tool.id, tool.group]));
/** The file of src/tools/ that holds a tool's code (loaders.ts fetches it); undefined for anything that is not a tool. */
export const groupOf = (id: string): string | undefined => groups.get(id);

const appFiles = new Map(apps.map((app) => [app.id, app.group]));
/** The file of apps/ that holds an app's code (app-files.ts fetches it); undefined for anything that is not an app. */
export const appFileOf = (id: string): string | undefined => appFiles.get(id);
