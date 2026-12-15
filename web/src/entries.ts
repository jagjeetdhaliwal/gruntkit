// What the site knows about every page without loading any tool code: tools from
// the generated index, browser apps from their metadata, and alias pages.
import { aliases } from '../../src/aliases.ts';
import type { Tool } from '../../src/registry.ts';
import { apps } from './apps/index.ts';
import index from './generated/tools-index.json';
import type { Entry } from './views.ts';

export { index };

export const entries: Entry[] = [
  ...index.map((tool): Entry => ({ id: tool.id, name: tool.name, description: tool.description, category: tool.category, keywords: tool.keywords, kind: 'tool', ...('hub' in tool && typeof tool.hub === 'string' ? { hub: tool.hub } : {}), ...('notNames' in tool && Array.isArray(tool.notNames) ? { notNames: tool.notNames as string[] } : {}) })),
  ...apps.map((app): Entry => ({ id: app.id, name: app.name, description: app.description, category: app.category, keywords: app.keywords ?? [], kind: 'app' })),
];
const base = new Map(entries.map((entry) => [entry.id, entry]));
for (const alias of aliases) {
  const target = base.get(alias.target);
  if (target) entries.push({ id: alias.id, name: alias.name, description: alias.blurb, category: target.category, keywords: alias.keywords ?? [], kind: 'alias', target: alias.target });
}

const byId = new Map(entries.map((entry) => [entry.id, entry]));
export const lookup = (id: string): Entry | undefined => byId.get(id);

// A tool's code is fetched when it is opened. Each loader names its module literally
// so the bundler makes one chunk per group.
export const loaders: Record<string, () => Promise<Record<string, unknown>>> = {
  core: () => import('../../src/tools/core.ts'),
  data: () => import('../../src/tools/data.ts'),
  developer: () => import('../../src/tools/developer.ts'),
  text: () => import('../../src/tools/text.ts'),
  calc: () => import('../../src/tools/calc.ts'),
  convert: () => import('../../src/tools/convert.ts'),
  design: () => import('../../src/tools/design.ts'),
  pdf: () => import('../../src/tools/pdf.ts'),
  files: () => import('../../src/tools/files.ts'),
  images: () => import('../../src/tools/images.ts'),
  compose: () => import('../../src/tools/compose.ts'),
  'pdf-render': () => import('../../src/tools/pdf-render.ts'),
  'pdf-security': () => import('../../src/tools/pdf-security.ts'),
  'pdf-office': () => import('../../src/tools/pdf-office.ts'),
  format: () => import('../../src/tools/format.ts'),
  media: () => import('../../src/tools/media.ts'),
  numbers: () => import('../../src/tools/numbers.ts'),
  sheets: () => import('../../src/tools/sheets.ts'),
  documents: () => import('../../src/tools/documents.ts'),
  everyday: () => import('../../src/tools/everyday.ts'),
  money: () => import('../../src/tools/money.ts'),
  writing: () => import('../../src/tools/writing.ts'),
  dates: () => import('../../src/tools/dates.ts'),
  codecs: () => import('../../src/tools/codecs.ts'),
  hashing: () => import('../../src/tools/hashing.ts'),
  auth: () => import('../../src/tools/auth.ts'),
  maths: () => import('../../src/tools/maths.ts'),
  'image-formats': () => import('../../src/tools/image-formats.ts'),
  stats: () => import('../../src/tools/stats.ts'),
  science: () => import('../../src/tools/science.ts'),
  geo: () => import('../../src/tools/geo.ts'),
  'config-formats': () => import('../../src/tools/config-formats.ts'),
  'site-files': () => import('../../src/tools/site-files.ts'),
  'source-code': () => import('../../src/tools/source-code.ts'),
  payloads: () => import('../../src/tools/payloads.ts'),
  webdev: () => import('../../src/tools/webdev.ts'),
  cssgen: () => import('../../src/tools/cssgen.ts'),
  home: () => import('../../src/tools/home.ts'),
  health: () => import('../../src/tools/health.ts'),
  travel: () => import('../../src/tools/travel.ts'),
  games: () => import('../../src/tools/games.ts'),
  brand: () => import('../../src/tools/brand.ts'),
  social: () => import('../../src/tools/social.ts'),
  ciphers: () => import('../../src/tools/ciphers.ts'),
  archives: () => import('../../src/tools/archives.ts'),
  textfix: () => import('../../src/tools/textfix.ts'),
  ebooks: () => import('../../src/tools/ebooks.ts'),
  cad: () => import('../../src/tools/cad.ts'),
  business: () => import('../../src/tools/business.ts'),
  wordplay: () => import('../../src/tools/wordplay.ts'),
  'image-lab': () => import('../../src/tools/image-lab.ts'),
  'office-text': () => import('../../src/tools/office-text.ts'),
  'doc-convert': () => import('../../src/tools/doc-convert.ts'),
  rates: () => import('../../src/tools/rates.ts'),
  'camera-formats': () => import('../../src/tools/camera-formats.ts'),
  vision: () => import('../../src/tools/vision.ts'),
  'pdf-engines': () => import('../../src/tools/pdf-engines.ts'),
  language: () => import('../../src/tools/language.ts'),
  'vision-ai': () => import('../../src/tools/vision-ai.ts'),
};

export async function loadTool(id: string): Promise<Tool | undefined> {
  const entry = index.find((candidate) => candidate.id === id);
  const load = entry && loaders[entry.group];
  if (!load) return undefined;
  const lists = Object.values(await load()).filter(Array.isArray) as Tool[][];
  return lists.flat().find((tool) => tool.id === id);
}

export const toolCount = index.length + apps.length;
