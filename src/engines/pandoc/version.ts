// Which pandoc release Gruntkit uses, and where it comes from. Kept apart from the
// format tables so that pages can name the version without loading them.

/** The pandoc release whose pandoc.wasm the website serves and the examples were checked against. */
export const PANDOC_VERSION = '3.14';
/** Where that release, its pandoc.wasm and its source are published. */
export const PANDOC_RELEASE = `https://github.com/jgm/pandoc/releases/tag/${PANDOC_VERSION}`;
export const PANDOC_WASM_ZIP = `https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/pandoc-${PANDOC_VERSION}-wasm.zip`;
export const PANDOC_SOURCE = `https://github.com/jgm/pandoc/tree/${PANDOC_VERSION}`;
/** The compressed file the website fetches from /vendor/pandoc/<version>/. */
export const PANDOC_WASM_FILE = 'pandoc.wasm.gz';
