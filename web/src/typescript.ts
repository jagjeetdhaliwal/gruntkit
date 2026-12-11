// The browser side of the `typescriptCheck` capability. TypeScript 7 is a native program with no
// browser build, so the website runs TypeScript 5.9 (the npm alias typescript-js), the last release
// written in JavaScript. The compiler is a chunk of its own, imported only when a check first runs.
// Its lib.*.d.ts files are copied to /typescript-lib/<version>/ (scripts/build-catalog.ts) and each
// is fetched from this site only when the chosen target and lib need it. Nothing else is fetched.
import type * as TS from 'typescript-js';
import type { TypeScriptJob, TypeScriptRun } from '../../src/platform.ts';
import { checkWith } from './typescript-host.ts';

let compiler: Promise<typeof TS> | undefined;
const load = (): Promise<typeof TS> => (compiler ??= import('typescript-js')
  .then((module) => ((module as { default?: typeof TS }).default ?? module) as typeof TS)
  .catch((error: unknown) => { compiler = undefined; throw error; }));

const libs = new Map<string, Promise<string | undefined>>();

function readLib(version: string, name: string): Promise<string | undefined> {
  if (!/^lib\.[a-z0-9.]+\.d\.ts$/.test(name)) return Promise.resolve(undefined);
  let text = libs.get(name);
  if (!text) {
    text = fetch(`/typescript-lib/${version}/${name}`).then((response) => {
      // A missing file may come back as the site's HTML page rather than a 404.
      if (response.status === 404 || response.headers.get('Content-Type')?.includes('text/html')) return undefined;
      if (!response.ok) throw new Error(`TypeScript's ${name} could not be loaded (${response.status})`);
      return response.text();
    });
    text.catch(() => libs.delete(name));
    libs.set(name, text);
  }
  return text;
}

export async function typescriptCheck(job: TypeScriptJob): Promise<TypeScriptRun> {
  const ts = await load();
  return checkWith(ts, (name) => readLib(ts.version, name), job);
}
