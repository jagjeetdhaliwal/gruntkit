// The shape of the two indexes scripts/build-catalog.ts writes for the site (generated/tools-index.json and
// generated/apps-index.json): every tool, or every browser app, as a row of its id, name, description and search
// words, under the file that holds its code. A field's name is written nowhere and a file's name once: the indexes
// are two thirds of the catalogue (catalogue.ts), and an object for each page with its file named in it made them
// 70 KB larger. Whoever reads an index reads it through `listed`, so the order of a row is known here alone.

/** What only some tools have: a program needed on the command line, a preset's general tool, names it must not be given. */
export interface More { needs?: string; hub?: string; notNames?: string[] }

export type Row = [id: string, name: string, description: string, keywords: string[], more?: More];

/** The files of code, in the order the site lists what they hold, each with a row for every tool or app in it. */
export type Index = [file: string, rows: Row[]][];

/** A tool or app as an index lists it. `group` is the file of src/tools/ or web/src/apps/ that holds its code. */
export interface Listed extends More { id: string; name: string; description: string; keywords: string[]; group: string }

export function packed(list: readonly Listed[]): Index {
  const index: Index = [];
  for (const { id, name, description, keywords, group, ...more } of list) {
    if (index.at(-1)?.[0] !== group) index.push([group, []]);
    index.at(-1)![1].push(Object.keys(more).length ? [id, name, description, keywords, more] : [id, name, description, keywords]);
  }
  return index;
}

/** Every tool or app of an index, in the order `packed` was given them. */
export const listed = (index: Index): Listed[] => index.flatMap(([group, rows]) => rows.map(([id, name, description, keywords, more]) => ({ id, name, description, keywords, group, ...more })));
