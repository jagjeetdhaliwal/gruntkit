// The browser apps, for scripts that run in Node. Nothing is mounted, and most of the apps' code cannot be loaded
// outside a browser at all: the scripts read what each app says about itself (its id, name and description) and
// which file of web/src/apps/ holds it, which is the file the site fetches when the app's page is opened. The list
// is only importable through Vite (the apps it does load use browser-only modules).
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'vite';
import type { AppMeta } from '../web/src/apps/types.ts';

/** An app as the build lists it: with the file of web/src/apps/ (its name without ".ts") that holds its code. */
export type ListedApp = AppMeta & { file: string };

const folder = new URL('../web/src/apps/', import.meta.url);

/** What each -meta.ts file exports, by name: the id of the app it describes. */
function metaIds(): Map<string, string> {
  const ids = new Map<string, string>();
  for (const name of readdirSync(folder).filter((each) => /(^|-)meta\.ts$/.test(each))) {
    for (const [, exported, id] of readFileSync(new URL(name, folder), 'utf8').matchAll(/^export const (\w+): AppMeta = \{\s*id: '([^']+)'/gm)) ids.set(exported!, id!);
  }
  return ids;
}

/**
 * The ids of the apps a file of web/src/apps/ holds, read from its source: an app says its id there, or is made
 * from what a -meta.ts file says of it. Read from source because the file itself may not load outside a browser;
 * test/browser/site.spec.ts opens every app's page, which is where a wrong answer here would show.
 */
export function appIdsIn(file: string, metas = metaIds()): Set<string> {
  const source = readFileSync(new URL(`${file}.ts`, folder), 'utf8');
  const used = source.replace(/^import\b.*$/gm, '');
  return new Set([
    ...[...source.matchAll(/\bid: '([a-z0-9-]+)'/g)].map((match) => match[1]!),
    ...[...metas].filter(([exported]) => new RegExp(`\\b${exported}\\b`).test(used)).map(([, id]) => id),
  ]);
}

/**
 * Every app, in the order the site lists them. Each is held to the file it is listed under, which is where the
 * site will look for it (loadApp in web/src/app-files.ts): an app listed under a file the site has no loader for, or
 * under a file that does not hold it, stops the build here, and so does a loader for a file the list does not name.
 */
export async function loadApps(): Promise<ListedApp[]> {
  const server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { groups } = (await server.ssrLoadModule('/src/apps/index.ts')) as { groups: Record<string, AppMeta[]> };
    const { appLoaders } = (await server.ssrLoadModule('/src/app-files.ts')) as { appLoaders: Record<string, unknown> };
    const [listed, fetched] = [Object.keys(groups).sort(), Object.keys(appLoaders).sort()];
    if (listed.join() !== fetched.join()) {
      throw new Error(`load-apps: web/src/apps/index.ts lists the files ${listed.filter((file) => !fetched.includes(file)).join(', ') || '(none)'} that web/src/app-files.ts does not fetch, and the site fetches ${fetched.filter((file) => !listed.includes(file)).join(', ') || '(none)'} that the list does not name`);
    }
    const metas = metaIds();
    const apps = Object.entries(groups).flatMap(([file, held]) => {
      const ids = appIdsIn(file, metas);
      const absent = held.filter((app) => !ids.has(app.id)).map((app) => app.id);
      if (absent.length) throw new Error(`load-apps: web/src/apps/${file}.ts does not hold ${absent.join(', ')}, listed under it in web/src/apps/index.ts`);
      return held.map(({ id, name, description, category, keywords, features, keys, opens, saves, online }): ListedApp => ({
        id, name, description, category, ...(keywords ? { keywords } : {}), features,
        ...(keys ? { keys } : {}), ...(opens ? { opens } : {}), ...(saves ? { saves } : {}), ...(online ? { online } : {}), file,
      }));
    });
    const twice = apps.map((app) => app.id).filter((id, at, ids) => ids.indexOf(id) !== at);
    if (twice.length) throw new Error(`load-apps: ${twice.join(', ')} listed more than once in web/src/apps/index.ts`);
    return apps;
  } finally {
    await server.close();
  }
}
