import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Encodings were checked with Python's codecs (bytes.decode('cp1252'), 'shift_jis',
// 'utf-16'); tab expansion against GNU expand and unexpand; the folder tree
// against the layout of the tree command.

addFixture('cp1252-csv', async () => ({ name: 'prices.csv', type: 'text/csv', bytes: Uint8Array.of(...new TextEncoder().encode('item,price\r\ncaf'), 0xe9, ...new TextEncoder().encode(',3 '), 0x80, 0x0d, 0x0a) }));
addFixture('sjis-txt', async () => ({ name: 'greeting.txt', type: 'text/plain', bytes: Uint8Array.of(0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd) }));
addFixture('utf16-txt', async () => ({ name: 'notes-utf16.txt', type: 'text/plain', bytes: Uint8Array.of(0xff, 0xfe, 0x48, 0, 0x69, 0, 0xe9, 0) }));

export const textfixExamples: Examples = {
  'encoding-converter': [
    {
      title: 'a Windows-1252 CSV from Excel',
      args: { input: { fixture: 'cp1252-csv' } },
      expect: { contains: ['Read prices.csv as Windows-1252 (guessed: the file is not UTF-8', 'Saved as UTF-8: prices-utf8.csv', 'non-ASCII characters: é€'], files: { count: 1, contains: ['café,3 €\r\n'] } },
    },
    { title: 'with a BOM for Excel', args: { input: { fixture: 'cp1252-csv' }, bom: true, lineEndings: 'lf' }, expect: { contains: ['Saved as UTF-8 with BOM', '22 bytes in, 26 bytes out'], files: { contains: ['item,price\ncafé,3 €\n'] } } },
    { title: 'Shift JIS', args: { input: { fixture: 'sjis-txt' }, from: 'shift_jis' }, expect: { files: { contains: ['こんにちは'] } } },
    { title: 'UTF-16 is found by its byte order mark', args: { input: { fixture: 'utf16-txt' } }, expect: { contains: ['as UTF-16LE (UTF-16 little-endian byte order mark)'], files: { contains: ['Hié'] } } },
  ],
  'mojibake-fixer': [
    { args: { input: 'cafÃ© Ã¼ber itâ€™s naÃ¯ve' }, expect: { text: 'café über it’s naïve', data: { changed: true, rounds: 1 } } },
    { title: 'garbled twice', args: { input: 'cafÃƒÂ©' }, expect: { text: 'café', data: { rounds: 2 } } },
    { title: 'correct text is left alone', args: { input: 'Crème brûlée – 5 €' }, expect: { text: 'Crème brûlée – 5 €', data: { changed: false } } },
  ],
  'line-ending-converter': [
    { title: 'to Windows', args: { input: 'a\r\nb\nc\rd', to: 'crlf' }, expect: { text: 'a\r\nb\r\nc\r\nd', data: { before: { crlf: 1, lf: 1, cr: 1 }, mixed: true } } },
    { title: 'to Unix with a final newline', args: { input: 'one\r\ntwo', finalNewline: 'add' }, expect: { text: 'one\ntwo\n' } },
  ],
  'tabs-to-spaces': [
    { args: { input: '\tif x:\n\t\treturn 1\n' }, expect: { text: '    if x:\n        return 1\n' } },
    { title: 'tab stops inside lines keep columns', args: { input: 'a\tbb\tccc\td', tabSize: 4, scope: 'all' }, expect: { text: 'a   bb  ccc d' }, source: 'expand -t 4' },
    { title: 'indentation to tabs', args: { input: '        if x:\n    return  1\n  two', to: 'tabs' }, expect: { text: '\t\tif x:\n\treturn  1\n  two' }, source: 'unexpand --first-only -t 4' },
  ],
  'folder-tree': [
    {
      args: { input: 'src/index.ts\nsrc/lib/util.ts\nREADME.md\nsrc/lib/a.ts\ndocs/\npackage.json' },
      expect: { text: '.\n├── docs/\n├── src/\n│   ├── lib/\n│   │   ├── a.ts\n│   │   └── util.ts\n│   └── index.ts\n├── package.json\n└── README.md\n\n3 directories, 5 files' },
    },
    {
      title: 'an indented outline, in ASCII',
      args: { input: 'project/\n  src/\n    main.py\n  tests/\n    test_main.py\n  README.md', style: 'ascii' },
      expect: { text: '.\n`-- project/\n    |-- src/\n    |   `-- main.py\n    |-- tests/\n    |   `-- test_main.py\n    `-- README.md\n\n3 directories, 3 files' },
    },
  ],
};
