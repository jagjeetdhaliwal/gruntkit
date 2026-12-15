// The files a built page's script asks for the moment it runs, named in the page itself so that the browser
// fetches them beside that script and not after it.
//
// A tool's page opened at its own address needs the script every page starts with, the frame of a tool's page and
// the file of src/tools/ with the tool's code; an app's page the app frame, the list of the apps' files and the
// app's own file (web/src/main.ts). Left to itself the browser learns of all but the first only once the first has
// arrived and run: one more trip to the server before the page can be used. A <link rel="modulepreload"> for each
// starts them with the page. Chrome, Firefox and Safari all fetch what such a link names; a browser too old to
// know the link fetches the files as before, when the script asks.
//
// What a page needs is read from Vite's own record of the build (its manifest: each source file's chunk under the
// hashed name it was written with, and the chunks that one imports), never worked out from a file's name. A file
// named here that the page's script would not ask for is a download wasted on every visit, so
// test/browser/site.spec.ts opens a page of each kind without these lines and holds what it then asks for against
// what they name, and test/browser/static.spec.ts checks that every file named in any page was built.

/** One chunk in Vite's manifest: the file it was written to, the chunks it imports plainly (by their keys), and the stylesheets it brings. */
export interface ManifestChunk { file: string; imports?: string[]; css?: string[] }
/** Vite's manifest (web/dist/.vite/manifest.json): chunks by source file, as a path from web/, or by a name of the bundler's own. */
export type Manifest = Record<string, ManifestChunk>;

/** The key of the script every page starts with: Vite names an entry by the HTML file that asks for it. */
export const ENTRY = 'index.html';
/** The frame of a tool's page, and what an app's page needs besides the app: its frame, and which file holds which app. */
export const TOOL_FRAME = ['src/tool-page.ts'];
export const APP_FRAME = ['src/app-page.ts', 'src/app-files.ts'];
/** The chunk of a file of src/tools/, and of a file of web/src/apps/, by the file's name without ".ts". */
export const toolFile = (group: string): string => `../src/tools/${group}.ts`;
export const appFile = (file: string): string => `src/apps/${file}.ts`;

/**
 * The chunks of `sources` and every chunk those import, in the order first met. Only plain imports are followed:
 * a browser fetches them before it runs the importer, while an `import()` is a fetch for later, if at all.
 */
export function chunksOf(manifest: Manifest, sources: readonly string[]): string[] {
  const met = new Set<string>();
  const queue = [...sources];
  for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
    if (met.has(key)) continue;
    const chunk = manifest[key];
    if (!chunk) throw new Error(`page-preloads: Vite's manifest has no chunk for ${key}`);
    met.add(key);
    queue.push(...(chunk.imports ?? []));
  }
  return [...met];
}

/**
 * The scripts and stylesheets a page whose script will import `sources` should name, as paths from the site's
 * root: everything those chunks need, less what the script every page starts with has brought already.
 */
export function preloadsOf(manifest: Manifest, sources: readonly string[]): { scripts: string[]; styles: string[] } {
  const first = chunksOf(manifest, [ENTRY]);
  const had = new Set(first);
  const hadStyles = new Set(first.flatMap((key) => manifest[key]!.css ?? []));
  const chunks = chunksOf(manifest, sources).filter((key) => !had.has(key));
  const unique = (list: string[]) => [...new Set(list)];
  return {
    scripts: unique(chunks.map((key) => `/${manifest[key]!.file}`)),
    styles: unique(chunks.flatMap((key) => manifest[key]!.css ?? []).filter((file) => !hadStyles.has(file))).map((file) => `/${file}`),
  };
}

/**
 * The lines for a page's <head>. `crossorigin` as on the script tag Vite writes, so that the file fetched for the
 * link is the one the script's import then uses. A stylesheet is fetched ahead and not applied: the script adds it
 * when it imports the chunk that brings it, and the page is styled as it was until then.
 */
export function preloadTags({ scripts, styles }: { scripts: string[]; styles: string[] }): string[] {
  return [
    ...scripts.map((href) => `<link rel="modulepreload" crossorigin href="${href}">`),
    ...styles.map((href) => `<link rel="preload" as="style" crossorigin href="${href}">`),
  ];
}
