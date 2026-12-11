// Which DjVu.js release Gruntkit uses, and where it comes from. DjVu.js (the library
// part, by RussCoder) is GPL-2.0-or-later, so it is never bundled with Gruntkit: the
// website fetches it from /vendor/djvujs/<version>/ when a DjVu tool runs, and the
// command line looks for a downloaded copy (see src/node/libraries.ts).

/** The library version the examples were checked against. */
export const DJVUJS_VERSION = '0.5.4';
/** The GitHub release that publishes that library build. */
export const DJVUJS_TAG = 'L.0.5.4_V.0.10.1';
export const DJVUJS_URL = `https://github.com/RussCoder/djvujs/releases/download/${DJVUJS_TAG}/djvu.js`;
export const DJVUJS_SOURCE = `https://github.com/RussCoder/djvujs/tree/${DJVUJS_TAG}/library`;
/** SHA-256 of that djvu.js. */
export const DJVUJS_SHA256 = '10a831d62cc7ced39c30c7350a11410402d082a0f0a5b073a88d3d7ca662add3';
export const DJVUJS_FILE = 'djvu.js';
