// A browser app's code is fetched when its page is opened: the one file of apps/ that holds it, and no other app's.
// Each loader names its file literally, so the bundler makes one chunk per file. A file holds one app, or a few made
// of the same parts (the three timers, the seven sound and music apps); apps/index.ts lists which, for the build,
// and scripts/load-apps.ts holds that list and this one to the same files.
//
// This is a small file of its own, and not part of the script every page starts with, because the bundler writes
// beside each loader the names of all the files its chunk needs: 39 loaders are about 8 KB that only an app's page
// has a use for. main.ts fetches it with the first app opened, or ahead of that once the page is drawn and idle.
import type { WebApp } from './apps/types.ts';

export const appLoaders: Record<string, () => Promise<Record<string, unknown>>> = {
  csv: () => import('./apps/csv.ts'),
  pivot: () => import('./apps/pivot.ts'),
  json: () => import('./apps/json.ts'),
  query: () => import('./apps/query.ts'),
  inspect: () => import('./apps/inspect.ts'),
  playground: () => import('./apps/playground.ts'),
  http: () => import('./apps/http.ts'),
  websocket: () => import('./apps/websocket.ts'),
  timers: () => import('./apps/timers.ts'),
  graph: () => import('./apps/graph.ts'),
  fonts: () => import('./apps/fonts.ts'),
  viewers: () => import('./apps/viewers.ts'),
  photo: () => import('./apps/photo.ts'),
  'vision-ai': () => import('./apps/vision-ai.ts'),
  latex: () => import('./apps/latex.ts'),
  whiteboard: () => import('./apps/whiteboard.ts'),
  pdf: () => import('./apps/pdf.ts'),
  'pdf-organize': () => import('./apps/pdf-organize.ts'),
  'pdf-edit': () => import('./apps/pdf-edit.ts'),
  recorders: () => import('./apps/recorders.ts'),
  audio: () => import('./apps/audio.ts'),
  tuner: () => import('./apps/tuner.ts'),
  everyday: () => import('./apps/everyday.ts'),
  periodic: () => import('./apps/periodic.ts'),
  clocks: () => import('./apps/clocks.ts'),
  practice: () => import('./apps/practice.ts'),
  games: () => import('./apps/games.ts'),
  measure: () => import('./apps/measure.ts'),
  books: () => import('./apps/books.ts'),
  'model-viewer': () => import('./apps/model-viewer.ts'),
  'subtitle-editor': () => import('./apps/subtitle-editor.ts'),
  music: () => import('./apps/music.ts'),
  planner: () => import('./apps/planner.ts'),
  diagram: () => import('./apps/diagram.ts'),
  'gpx-viewer': () => import('./apps/gpx-viewer.ts'),
  present: () => import('./apps/present.ts'),
  checks: () => import('./apps/checks.ts'),
  python: () => import('./apps/python.ts'),
  'data-sql': () => import('./apps/data-sql.ts'),
};

const isApp = (value: unknown): value is WebApp =>
  typeof value === 'object' && value !== null && typeof (value as WebApp).id === 'string' && typeof (value as WebApp).mount === 'function';

/**
 * The app `id` from the file of apps/ named `file`: a page built ahead of time names the file itself
 * (built-page.ts), and the catalogue knows it for every other page (appFileOf in entries.ts).
 */
export async function loadApp(file: string, id: string): Promise<WebApp | undefined> {
  const load = appLoaders[file];
  if (!load) return undefined;
  return Object.values(await load()).filter(isApp).find((app) => app.id === id);
}
