# words.txt: the ENABLE word list

`words.txt` holds the 172,823 words of the ENABLE word list (`enable1.txt`), used by the
`word-unscrambler` and `wordle-helper` tools.
The unscrambler also lists 11 later two-letter words ENABLE lacks (DA, EW, FE, GI, KI, OI, OK, PO, QI,
TE, ZA, from the Collins and NWL two-letter lists); they live in `src/engines/everyday/words.ts`.

- Source: https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt
  (SHA-256 of the downloaded file: `3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89`).
- Licence: public domain. The ENABLE README (as kept in Debian's scowl source package,
  https://sources.debian.org/src/scowl/6-2/r/enable/README) says: "The ENABLE master word list,
  WORD.LST, is herewith formally released into the Public Domain. Anyone is free to use it or
  distribute it in any manner they see fit."

## Encoding

The words are in alphabetical order and front-coded on a single line, to keep the file small.
Each word starts with one upper-case letter giving how many leading letters it shares with
the word before it (A = 0, B = 1, … Z = 25), followed by the rest of the word in lower case.
For example `AaaChDed` is `aa`, `aah`, `aahed`. `decodeWords` in
`src/engines/everyday/words.ts` reads it back.

Word frequencies used to put common words first come from the zxcvbn-ts English lists already
installed as a dependency; they only order the results and never add words.

# Country and city tables (src/engines/travel)

`src/engines/travel/geonames.ts` holds two small tables built from GeoNames, used by
`distance-between-cities`, `random-country`, `plug-voltage-by-country` and `tipping-by-country`.

- Source: https://download.geonames.org/export/dump/ — `cities15000.zip` (SHA-256
  `fea1f632a5e1ed396be293c35cbd3a775181ccc766210b396b0f95f324033ab1`) and `countryInfo.txt`
  (SHA-256 `79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04`), downloaded 2026-12-11.
- Licence: Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/).
  Attribution: GeoNames, https://www.geonames.org.
- Cities: the 200 most populous, every capital of a country of 300,000 people or more, and the
  largest few of each country (more for common travel destinations); about 600 in all, with
  name, country code, latitude and longitude rounded to 3 decimals, and population.
- Countries: those of 100,000 people or more, plus the sovereign states smaller than that
  (Andorra, Antigua and Barbuda, Dominica, Liechtenstein, Marshall Islands, Monaco, Nauru, Palau,
  Saint Kitts and Nevis, Saint Vincent and the Grenadines, San Marino, Tuvalu, Vatican), with ISO
  codes, name, capital, continent, population, area, currency and calling code. Two codes
  GeoNames keeps for former countries (CS and AN) were dropped. Timor Leste is listed in Asia
  (GeoNames has it in Oceania; the UN geoscheme puts it in South-eastern Asia).

The plug and voltage table in `countries.ts` follows the public facts of the IEC's "World Plugs"
listing (https://www.iec.ch/world-plugs), restated as plug letters, volts and hertz. The tipping
notes there are general guidance written for this project, not copied from any guide.
# baby-names.txt: US baby names from the Social Security Administration
`baby-names.txt` feeds the `baby-name-explorer` tool. It is built by
`node scripts/build-baby-names.ts <folder>` from the yob1880.txt to yob2025.txt files in the SSA's
national data (`names.zip`, https://www.ssa.gov/oact/babynames/limits.html).
- Source: US Social Security Administration, national baby-name data (names with at least 5 births), through 2025.
- Licence: public domain, as a work of the US government.
- Size: 2,909,519 bytes, 1,288,207 gzipped (the raw files are 27 MB). Node reads it from disk and the
  website fetches it as a separate file, both only when the tool runs.
## What is kept
13,635 of the 117,820 name and sex pairs: those with at least 1,000 births over all years, or
that were in the top 1,000 of their sex in any year. For each, the count for every year is kept,
so totals, peak years and yearly counts are exact. Ranks are worked out from the kept names, which
makes them exact down to 1,000 (everyone above a top-1,000 name that year is also in the top
1,000); further down the tool shows no rank. The total births of each sex in each year, over every
name in the files, is kept too, for shares.
## Encoding
Lines starting with `#` are comments. Numbers are in base 36, and an empty number means 0.
- `@years FIRST LAST MIN_TOTAL TOP`: the years covered and the two thresholds above.
- `@births F a,b,c…` and `@births M …`: total births listed for each sex, one per year from FIRST.
- `Name|F|start|a,b,c…`: one name and sex (F or M). `start` is the first year with births, as
  years after FIRST; the counts follow, one per year, up to the last year with births. A count of
  0 means fewer than 5, which the SSA does not list.
`parseBabyNames` in `src/engines/everyday/baby-names.ts` reads it back.

# lucide-icons.txt: the Lucide icon set

`lucide-icons.txt` feeds the `icon-finder` tool. It is built by
`node scripts/build-icons.ts <folder>` from the unpacked npm package `lucide-static` 1.90.0
(https://registry.npmjs.org/lucide-static/-/lucide-static-1.90.0.tgz, SHA-256
`422896fa18fec48d2df0d14e4a90908069355167e4621fe0cd708d77cbdd1346`), using its `icons/*.svg` files
and the search tags in `tags.json`.

- Licence: ISC, with the parts drawn from Feather under MIT. The full text is in `lucide-LICENSE.txt`
  and the tool credits "Lucide (lucide.dev), ISC licence" in every result.
- Size: 2,506 icons. Node reads it from disk and the website fetches it as a separate file, both
  only when the tool runs.

## Encoding

The first line is a `#` comment naming the source. Each other line is
`name<TAB>tag,tag,…<TAB>body`, where body is the SVG elements inside the icon's `<svg>` (24 x 24,
stroke drawn), unchanged apart from removed whitespace. `parseIcons` in
`src/engines/design/icons.ts` reads it back.

# Third-party libraries loaded on demand

These two libraries are npm dependencies at pinned versions. Each is loaded only with a dynamic
`import()` when a tool that uses it runs, so neither is part of the website's main bundle or of
the CLI's startup: it is fetched (on the website) or read from disk (in Node) the first time one
of its tools runs.

## OpenPGP.js 6.3.3 (LGPL-3.0-or-later)

Used by `pgp-encrypt`, `pgp-verify` and `pgp-key-generator` (`src/engines/ciphers/pgp.ts`).

- Source: https://github.com/openpgpjs/openpgpjs (tag v6.3.3); npm package `openpgp` 6.3.3,
  https://registry.npmjs.org/openpgp/-/openpgp-6.3.3.tgz.
- Licence: GNU Lesser General Public License, version 3 or (at your option) any later version.
  The full text is in `openpgp-LICENSE.txt` beside this file (copied unchanged from the package).
  The LGPL-3.0 builds on the GNU GPL-3.0, whose text is at https://www.gnu.org/licenses/gpl-3.0.txt.
- How it is shipped: unmodified. The engines get it from the platform (`openpgp` in
  `src/platform.ts`). Node imports the package's own build (`dist/node/openpgp.mjs`). The website
  emits the package's browser build (`dist/openpgp.min.mjs`) byte for byte as a file of its own
  (not bundled with other code or re-minified; `web/src/platform.ts`), and imports it when a PGP
  tool first runs. Gruntkit's code only calls its public API, so the library can be replaced by
  another version by changing the pinned version in `package.json` and rebuilding, or on the
  website by swapping that one file.
- Each PGP tool's description credits "OpenPGP.js (LGPL-3.0)", and its results carry the same
  credit in `data.library`.

## libarchive.js 2.0.2 (MIT), with libarchive (BSD-2-Clause)

Used by `7z-extract`, `rar-to-zip`, `cbz-to-pdf` and the `comic-reader` app, for RAR, 7-Zip and
other archives (`src/engines/archives/libarchive.ts`). ZIP and TAR are still read by Gruntkit's own code.

- Source: https://github.com/nika-begiashvili/libarchivejs (v2.0.2); npm package `libarchive.js`
  2.0.2. It is libarchive 3.7.2 (https://github.com/libarchive/libarchive) compiled to
  WebAssembly with Emscripten, with zlib, bzip2 and liblzma for decompression.
- Licences: libarchive.js is MIT (`libarchive.js-LICENSE.txt` beside this file, copied unchanged).
  libarchive is BSD-2-Clause (https://github.com/libarchive/libarchive/blob/master/COPYING);
  zlib uses the zlib licence, bzip2 a BSD-style licence, and liblzma is public domain (0BSD from 5.6).
- How it is loaded: libarchive.js normally runs libarchive in a Web Worker (in Node, a worker
  thread) reached through comlink. Gruntkit does not use that wrapper or its worker. It imports
  the package's Emscripten loader (`src/webworker/wasm-gen/libarchive.js`) and the class naming
  its C functions (`src/webworker/wasm-module.js`) directly, and calls libarchive in the calling
  thread. The same code then runs in Node (which reads `libarchive.wasm` from the package folder)
  and in browsers (where Vite emits `libarchive.wasm` as its own file, found from the loader's
  `new URL('libarchive.wasm', import.meta.url)`).
- Limits: libarchive cannot decrypt password-protected RAR or 7-Zip archives, and it does not
  write RAR; `rar-to-zip` writes its ZIP with fflate.
- The example RAR files are written byte by byte in `src/examples/rar-samples.ts` from the
  published RAR 4 and RAR 5 format descriptions (files stored, not compressed), as there is no
  `rar` program here; bsdtar (libarchive 3.7.4) lists and extracts them.
## nerdamer 2.1.0 (Apache-2.0)

Used by `derivative-calculator`, `integral-calculator`, `limit-calculator` and `simplify-expression`
(`src/engines/calc/cas.ts`) for the symbolic algebra.
- Source: https://github.com/jiggzson/nerdamer (v2.1.0); npm package `nerdamer` 2.1.0, its
  pre-built `dist/bundle.js` (about 680 KB of JavaScript, no dependencies). Pure JavaScript, so the
  same code runs in Node and in browsers.
- Licence: Apache-2.0 (`nerdamer-LICENSE.txt` beside this file, copied unchanged).
- How it is loaded: imported on first use. Each job runs in a worker (a worker thread in Node, a Web
  Worker on the website; `src/node/symbolic.ts`, `web/src/symbolic.ts`) that is stopped after 10
  seconds, because some inputs send nerdamer's limit search into a very long run.
- Why nerdamer: it reads plain-text input, does derivatives, integrals (with partial fractions),
  one- and two-sided symbolic limits, simplify, expand and factor, and is small. The Cortex Compute
  Engine (MIT) was also tried: its integrals read well, but it is about 9 MB, parses LaTeX rather
  than plain text, releases daily, and could not find lim x→0⁺ x ln x.
  nerdamer-prime 1.5.0, an MIT fork of nerdamer 1.x, was tried too: it missed lim (1+1/x)^x as
  x→∞ and gave ∞ for the two-sided limit of 1/x at 0.
- Trust: nerdamer can be wrong (it gave 0 for the two-sided limit of |x|/x and for a 1/30 limit,
  and 0 for the divergent integral of 1/x over [-1, 1]), so every answer is checked numerically
  before it is shown, and the tools say "not found" instead of guessing.

## sql.js 1.16.0 (MIT)

Used by `sql-query` and the `sql-playground` app (`src/engines/data/sql-query.ts`): SQLite 3
compiled to WebAssembly.
- Source: https://github.com/sql-js/sql.js (v1.16.0); npm package `sql.js` 1.16.0. Node loads
  `dist/sql-wasm.js`, which reads `sql-wasm.wasm` from the package folder; the website loads
  `dist/sql-wasm-browser.js` and Vite emits `sql-wasm-browser.wasm` (about 690 KB) as its own file.
- Licence: MIT (`sql.js-LICENSE.txt` beside this file, copied unchanged); SQLite is public domain.
- `sqlite-to-csv` still reads database files with Gruntkit's own reader (`sqlite.ts`).

## jq-wasm 3.0.0-jq-1.8.2 (MIT), with jq 1.8.2 (MIT)

Used by `jq-filter` and the `jq-playground` app (`src/engines/data/jq.ts`).
- Source: https://github.com/owenthereal/jq-wasm; npm package `jq-wasm` 3.0.0-jq-1.8.2, which is
  jq 1.8.2 (https://github.com/jqlang/jq, MIT; with Oniguruma, BSD-2-Clause) compiled with
  Emscripten. Node reads `jq.wasm` from the package; the website emits it (about 930 KB) as its own file.
- Licence: MIT (`jq-wasm-LICENSE.txt` beside this file, copied unchanged).
- jq runs in an Emscripten sandbox: no real files, and `$ENV` holds only Emscripten's placeholders.

# cmudict-rhymes.txt: rhyme sounds from the CMU Pronouncing Dictionary
`cmudict-rhymes.txt` feeds the `rhyme-finder` and `syllable-counter` tools. It is built by
`node scripts/build-rhymes.ts <cmudict.dict>` from the CMU Pronouncing Dictionary.
- Source: https://github.com/cmusphinx/cmudict, master branch, file `cmudict.dict` (135,166 lines;
  SHA-256 `81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22`), downloaded 2026-12-11.
- Licence: BSD (2-clause style), Copyright (C) 1993-2015 Carnegie Mellon University. The full text
  is in `cmudict-LICENSE.txt`, and the tools credit "CMU Pronouncing Dictionary (BSD)".
- Size: 124,904 words in 34,063 rhyme sounds; 1,701,286 bytes, 615,415 gzipped (the source is
  3.6 MB). Node reads it from disk and the website fetches it as a separate file, both only when
  one of the tools runs.
## What is kept
For each pronunciation only its rhyme sound (the ARPAbet phonemes from the last vowel with primary
or secondary stress to the end, stress marks removed; from the last vowel when none is stressed)
and its number of syllables (vowels). Words written with anything but the letters a to z and inner
apostrophes (abbreviations with dots, numbers, hyphenated entries, 'cause) and entries without a
vowel are dropped, along with the dictionary's comments. Words in the ENABLE list above, plus "a"
and "i", count as dictionary words; the rest are mostly names, abbreviations and contractions.
## Encoding
The first line is a `#` comment naming the source and its SHA-256. Each other line is
`SOUND<TAB>token token …`, with the sound's phonemes separated by spaces and its tokens in
alphabetical order. A token is a word followed by its syllable count, such as `blue1`. A word that
is not a dictionary word starts with a capital (`Abreu2`, `Couldn't2`). A `~` before the count marks
a pronunciation other than the word's first (main) one in the dictionary (`read~1` under `IY D`);
one with the same sound and count as the main one is left out. `parsePronunciations` in
`src/engines/everyday/pronounce.ts` reads it back.

# cpi-inflation.txt: yearly consumer-price inflation from the World Bank
`cpi-inflation.txt` feeds the `inflation-by-country` tool. It is built by
`node scripts/build-inflation.ts cpi.json countries.json` from two World Bank API downloads (the
commands are at the top of the script).
- Source: World Bank, World Development Indicators, indicator FP.CPI.TOTL.ZG, "Inflation, consumer
  prices (annual %)", https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG; last updated 2026-11-11,
  downloaded 2026-12-11 (SHA-256 of cpi.json `515845767eafdfdf3ddcdd39ba802729e2d9a3c05621165fae835155bb1658fd`,
  of countries.json `c9acf3932785191a649cbc04c3056af4cf64a236e5c3b49d49be25ddb0440bce`).
- Licence: Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/).
  Attribution: The World Bank. Values are rounded to 4 decimal places; nothing else is changed.
- Coverage: 237 economies (countries and the World Bank's groups such as World), 1960-2025; each
  economy's own years vary, and a few have gaps.
- Size: 88,500 bytes, 40,463 gzipped. Node reads it from disk and the website fetches it as a
  separate file, both only when the tool runs.
## Encoding
Lines starting with `#` are comments. `@years FIRST LAST` and `@updated DATE` describe the whole
file. Each other line is `ISO3|ISO2|name|kind|start|values`: kind is `c` for a country or `a` for a
group; values are the percent for each year from `start`, separated by commas, empty for a year
without a figure.

# The GPX viewer's basemap (not in this repository)
The `gpx-viewer` app draws tracks over a world map from a Protomaps build
(https://docs.protomaps.com/basemaps/downloads) cut to zoom 0-6 with the pmtiles CLI, about 45 MB.
It is served from the R2 bucket at `/vendor/protomaps/<build date>/world-z6.pmtiles` (see
`scripts/upload-vendor.ts`) and never from a third-party tile server. Map data © OpenStreetMap
contributors, under the Open Database Licence (https://www.openstreetmap.org/copyright); the map
says so in its corner.

# wordnet.txt: the thesaurus, from WordNet 3.1
`wordnet.txt` feeds the `thesaurus` tool. It is built by `node scripts/build-thesaurus.ts <dict>`
from the `dict/` folder of WordNet 3.1 (the data.*, index.* and *.exc files).
- Source: WordNet 3.1, Princeton University: `wn3.1.dict.tar.gz` from
  https://wordnetcode.princeton.edu/wn3.1.dict.tar.gz (its data and index files are byte for byte
  those of the npm tarball `wordnet-db` 3.1.14, which lacks the exception lists; neither is a
  dependency or kept in this repository). The SHA-256 of the data, index and exception files
  together is in the file's first line.
- Licence: the WordNet 3.1 licence (permissive, BSD-like), Copyright 2011 Princeton University. The
  full text is in `wordnet-LICENSE.txt`, and the tool credits "WordNet 3.1 (Princeton University)".
- Size: 117,791 synsets and 5,952 irregular forms; 12,489,319 bytes, 4,294,101 gzipped. Node reads it from disk and the
  website fetches it as a separate file, only when the thesaurus runs.
## Encoding
The first line is a `#` comment naming the source. Each other line is one synset, numbered from 0 in
file order: `POS<TAB>words<TAB>gloss<TAB>links`. POS is n, v, a (adjectives, satellites included)
or r. Words are separated by `|`, with spaces kept, each followed by `~rank` when it is not the
word's first sense in that part of speech (WordNet's sense order, most common first). The gloss is
WordNet's, examples included. Links are separated by spaces, each a mark and a synset number in base
36: `!` opposite, `&` similar, `@` broader. After the synsets come WordNet's exception lists
(noun.exc, verb.exc, adj.exc, adv.exc), one irregular form per line: `=POS<TAB>form<TAB>bases`, the
bases separated by `|` (such as `=n	mice	mouse` and `=v	went	go`); these lines are not synsets
and are not numbered. `parseWordNet` in `src/engines/language/thesaurus.ts` reads it back.

# Spelling dictionaries (npm packages, not in this repository)
The `spell-checker` tool reads Hunspell dictionaries from the `dictionary-*` npm packages (wooorm),
each loaded only when its language is chosen. Their licences: en-US, en-GB, en-AU, en-CA (MIT and
BSD, from SCOWL), fr (MPL-2.0), es (LGPL-3.0 / MPL-1.1 / GPL-3.0, used under LGPL or MPL), nl
(BSD-3-Clause / CC BY 3.0), sv (LGPL-3.0), da (GPL-2.0 / LGPL-2.1 / MPL-1.1, used under LGPL or
MPL), ru (BSD-3-Clause), ro (GPL-2.0 / LGPL-2.1 / MPL-1.1, used under LGPL or MPL). The full list,
with package names, is `SPELL_LANGUAGES` in `src/engines/language/dictionaries.ts`.
