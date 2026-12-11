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
