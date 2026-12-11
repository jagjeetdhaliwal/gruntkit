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
