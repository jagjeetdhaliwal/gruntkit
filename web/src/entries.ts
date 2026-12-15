// What the site knows about every page without loading any tool or app code: tools and browser apps from the
// indexes scripts/build-catalog.ts writes, and alias pages. It is part of the catalogue (catalogue.ts), which the
// browser fetches when it is first needed: the script a page starts with does not hold it.
import { aliases } from '../../src/aliases.ts';
import type { Need } from '../../src/needs.ts';
import apps from './generated/apps-index.json';
import index from './generated/tools-index.json';
import type { Entry } from './views.ts';

export const entries: Entry[] = [
  ...index.map((tool): Entry => ({ id: tool.id, name: tool.name, description: tool.description, ...('needs' in tool && typeof tool.needs === 'string' ? { needs: tool.needs as Need } : {}), category: tool.category, keywords: tool.keywords, kind: 'tool', ...('hub' in tool && typeof tool.hub === 'string' ? { hub: tool.hub } : {}), ...('notNames' in tool && Array.isArray(tool.notNames) ? { notNames: tool.notNames as string[] } : {}) })),
  ...apps.map((app): Entry => ({ id: app.id, name: app.name, description: app.description, category: app.category, keywords: app.keywords, kind: 'app' })),
];
const base = new Map(entries.map((entry) => [entry.id, entry]));
for (const alias of aliases) {
  const target = base.get(alias.target);
  if (target) entries.push({ id: alias.id, name: alias.name, description: alias.blurb, category: target.category, keywords: alias.keywords ?? [], kind: 'alias', target: alias.target });
}

const byId = new Map(entries.map((entry) => [entry.id, entry]));
export const lookup = (id: string): Entry | undefined => byId.get(id);

const groups = new Map(index.map((tool) => [tool.id, tool.group]));
/** The file of src/tools/ that holds a tool's code (loaders.ts fetches it); undefined for anything that is not a tool. */
export const groupOf = (id: string): string | undefined => groups.get(id);
