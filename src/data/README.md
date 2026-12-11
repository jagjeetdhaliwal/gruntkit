# words.txt: the ENABLE word list

`words.txt` holds the 172,823 words of the ENABLE word list (`enable1.txt`), used by the
`word-unscrambler` and `wordle-helper` tools.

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
- Countries: those of 100,000 people or more, with ISO codes, name, capital, continent,
  population, area, currency and calling code. Two codes GeoNames keeps for former countries
  (CS and AN) were dropped.

The plug and voltage table in `countries.ts` follows the public facts of the IEC's "World Plugs"
listing (https://www.iec.ch/world-plugs), restated as plug letters, volts and hertz. The tipping
notes there are general guidance written for this project, not copied from any guide.
