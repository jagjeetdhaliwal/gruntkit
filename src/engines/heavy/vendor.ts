// Files the heavier converters fetch at run time instead of shipping them: each is pinned
// here by size and SHA-256 (of the file as used, after unpacking), and both the browser
// and Node check it before use. The website serves them from /vendor/<set>/<version>/
// (R2 in production, vendor-build/ under vite dev and preview); the command line and MCP
// server download them from gruntkit.com on first use and keep them in the cache folder.
// scripts/fetch-libredwg.ts and scripts/fetch-soundfont.ts put them in vendor-build/.

/** One fetched file. `served` is its name under /vendor/; it is gzipped there when it ends in .gz. */
export interface VendorFile { set: string; version: string; name: string; served: string; size: number; sha256: string }

/**
 * LibreDWG (GPL-3.0-or-later) compiled to WebAssembly by the @mlightcad/libredwg-web package. Because of
 * its licence it is never bundled with Gruntkit's own code: it is a separate download, run only when
 * dwg-to-dxf runs, and only when it matches these hashes.
 */
export const LIBREDWG_VERSION = '0.9.4';
export const LIBREDWG_TARBALL = `https://registry.npmjs.org/@mlightcad/libredwg-web/-/libredwg-web-${LIBREDWG_VERSION}.tgz`;
export const LIBREDWG_INTEGRITY = 'sha512-wBgEatCasp775UftBTU+1s4LIym0ozNqhl7G1eUIu+BtKYDKV4YbA+gKBhkkxYDOVKxfXHP2Gt6eQtGWRN9BRQ==';
export const LIBREDWG_SOURCE = 'https://github.com/mlightcad/libredwg-web';
export const LIBREDWG_FILES = {
  glue: { set: 'libredwg', version: LIBREDWG_VERSION, name: 'libredwg-web.js', served: 'libredwg-web.js', size: 110192, sha256: 'f54e7deb951c5a9fa4494152bc68318674404d8c9c4c4a5b0be361c5b046d79d' },
  wasm: { set: 'libredwg', version: LIBREDWG_VERSION, name: 'libredwg-web.wasm', served: 'libredwg-web.wasm.gz', size: 7854188, sha256: 'f77e9aa5590390100bb72ee65ef2f4483b98ad6798c49dab69897f7282e02505' },
} satisfies Record<string, VendorFile>;

/**
 * FluidR3Mono GM 2.305 (MIT; FluidR3 by Frank Wen, mono version by Michael Cowgill), the General MIDI
 * SoundFont MuseScore shipped until 2018, in its Ogg-compressed SF3 form. Taken from MuseScore's
 * repository at the last commit that held this version.
 */
export const SOUNDFONT_VERSION = '2.305';
export const SOUNDFONT_URL = 'https://raw.githubusercontent.com/musescore/MuseScore/942e26b261d7439d883debdf4dba241f1186d28c/share/sound/FluidR3Mono_GM.sf3';
export const SOUNDFONT_LICENCE_URL = 'https://github.com/musescore/MuseScore/blob/942e26b261d7439d883debdf4dba241f1186d28c/share/sound/FluidR3Mono_License.md';
export const SOUNDFONT_FILE: VendorFile = { set: 'soundfont', version: SOUNDFONT_VERSION, name: 'FluidR3Mono_GM.sf3', served: 'FluidR3Mono_GM.sf3', size: 14540067, sha256: 'bac3363e097d182d2659db2e84a00f1c68d6c712181addc77c9f51da23a24897' };
export const SOUNDFONT_CREDIT = 'FluidR3Mono GM 2.305 SoundFont: FluidR3 © 2000-2002, 2008 Frank Wen; mono version © 2014-16 Michael Cowgill (MIT licence)';

/** Where a file is served on this site. */
export const vendorPath = (file: VendorFile): string => `/vendor/${file.set}/${file.version}/${file.served}`;
