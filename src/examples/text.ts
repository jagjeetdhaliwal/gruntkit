import type { Examples } from './types.ts';

// Expected values were worked out by hand from the tool descriptions, or with
// Python (str.upper, len, unicodedata for the styled code points) where noted.

const HAND = 'worked by hand';
// Phone matches follow the numbering-plan data of this exact library version (pinned in package.json).
const PHONE_LIB = 'libphonenumber-js 1.13.18, max metadata; 020 7946 0xxx is an Ofcom drama range, 07400 123456 is the example GB mobile in that metadata';
const SENTENCES = 'The cat sat. The dog ran!\n\nIt was fun.';

export const textExamples: Examples = {
  // Case styles
  'camel-case': [
    { args: { input: 'Hello wide World' }, expect: { text: 'helloWideWorld' }, source: HAND },
    { title: 'splits acronyms at camelCase boundaries', args: { input: 'XMLHttpRequest' }, expect: { text: 'xmlHttpRequest' }, source: HAND },
  ],
  'pascal-case': [{ args: { input: 'user account id' }, expect: { text: 'UserAccountId' }, source: HAND }],
  'snake-case': [
    { args: { input: 'getHTTPResponse code' }, expect: { text: 'get_http_response_code' }, source: HAND },
    { title: 'accents are dropped', args: { input: 'Crème brûlée' }, expect: { text: 'creme_brulee' }, source: HAND },
  ],
  'constant-case': [{ args: { input: 'max-retry count' }, expect: { text: 'MAX_RETRY_COUNT' }, source: HAND }],
  'title-case': [{ args: { input: "the fox's quick-brown coat" }, expect: { text: "The Fox's Quick-Brown Coat" }, source: HAND }],
  uppercase: [{ title: 'ß becomes SS', args: { input: 'Straße 1b' }, expect: { text: 'STRASSE 1B' }, source: 'Python str.upper' }],
  lowercase: [{ args: { input: 'Hello WORLD!' }, expect: { text: 'hello world!' }, source: 'Python str.lower' }],
  'dot-case': [{ args: { input: 'userProfile Settings' }, expect: { text: 'user.profile.settings' }, source: HAND }],
  'path-case': [{ args: { input: 'API v2 Users' }, expect: { text: 'api/v2/users' }, source: HAND }],
  'sentence-case': [{ args: { input: 'userAccountID' }, expect: { text: 'User account id' }, source: HAND }],

  // Unicode text styles (code points from the Unicode Mathematical Alphanumeric Symbols and Letterlike Symbols charts)
  'fancy-text-generator': [
    { args: { input: 'Hi', style: 'bold' }, expect: { text: '\u{1D407}\u{1D422}' }, source: 'Unicode: MATHEMATICAL BOLD CAPITAL H, SMALL I' },
    { title: 'all styles, one per line', args: { input: 'Hi' }, expect: { contains: ['bold: \u{1D407}\u{1D422}', 'circled: Ⓗⓘ'], data: { bold: '\u{1D407}\u{1D422}', 'upside-down': 'ᴉH' } }, source: 'Unicode code charts' },
    { title: 'style "all" needs a single line', args: { input: 'a\nb' }, expect: { error: 'single line' } },
    { title: 'vaporwave: fullwidth letters, digits and space', args: { input: 'aesthetic 90s', style: 'fullwidth' }, expect: { text: '\uFF41\uFF45\uFF53\uFF54\uFF48\uFF45\uFF54\uFF49\uFF43\u3000\uFF19\uFF10\uFF53' },
      source: 'Unicode Halfwidth and Fullwidth Forms: ASCII 0x21-0x7E plus 0xFEE0; space becomes IDEOGRAPHIC SPACE U+3000' },
  ],
  'bold-text-generator': [{ args: { input: 'Abc 123' }, expect: { text: '\u{1D400}\u{1D41B}\u{1D41C} \u{1D7CF}\u{1D7D0}\u{1D7D1}' }, source: 'Unicode: MATHEMATICAL BOLD letters and digits' }],
  'italic-text-generator': [{ title: 'italic h is the Planck constant U+210E', args: { input: 'hi' }, expect: { text: 'ℎ\u{1D456}' }, source: 'Unicode Letterlike Symbols' }],
  'cursive-text-generator': [{ args: { input: 'Bob' }, expect: { text: 'ℬℴ\u{1D4B7}' }, source: 'Unicode: SCRIPT CAPITAL B, SCRIPT SMALL O, MATHEMATICAL SCRIPT SMALL B' }],
  'strikethrough-text': [{ args: { input: 'ab' }, expect: { text: 'a̶b̶' }, source: HAND }],
  'upside-down-text': [{ args: { input: 'Hello!' }, expect: { text: '¡ollǝH' }, source: HAND }],
  'small-caps-text': [{ title: 'capitals and x stay', args: { input: 'Text box' }, expect: { text: 'Tᴇxᴛ ʙᴏx' }, source: 'Unicode: LATIN LETTER SMALL CAPITAL E, T, B, O' }],
  'bubble-text': [{ args: { input: 'ab 12' }, expect: { text: 'ⓐⓑ ①②' }, source: 'Unicode: CIRCLED LATIN SMALL LETTER, CIRCLED DIGIT' }],
  'fancy-to-plain-text': [
    { args: { input: '\u{1D407}\u{1D41E}\u{1D425}\u{1D425}\u{1D428} ⓦⓞⓡⓛⓓ' }, expect: { text: 'Hello world' }, source: HAND },
    { title: 'removes strikethrough overlays', args: { input: 'a̶b̶' }, expect: { text: 'ab' }, source: HAND },
  ],

  // Editing
  'find-replace': [
    { args: { input: 'cat scat Cat', find: 'cat', replace: 'dog' }, expect: { text: 'dog sdog Cat', data: { replacements: 2 } }, source: HAND },
    { title: 'whole words, any case', args: { input: 'cat scat Cat', find: 'cat', replace: 'dog', wholeWord: true, caseSensitive: false }, expect: { text: 'dog scat dog', data: { replacements: 2 } }, source: HAND },
    { title: 'regex with groups', args: { input: 'ada@example.com', find: '(\\w+)@(\\w+)\\.com', replace: '$2:$1', regex: true }, expect: { text: 'example:ada' }, source: HAND },
    { title: 'literal mode treats . as a dot', args: { input: 'abc a.c', find: 'a.c', replace: 'X' }, expect: { text: 'abc X' }, source: HAND },
    { title: 'invalid regex is an error', args: { input: 'x', find: '(', regex: true }, expect: { error: '"find" is not a valid regular expression: Unterminated group' } },
  ],
  'line-numbers': [
    { args: { input: 'alpha\nbeta\ngamma' }, expect: { text: '1. alpha\n2. beta\n3. gamma', data: { numbered: 3 } }, source: HAND },
    { title: 'zero padding from 9', args: { input: 'a\nb', start: 9, pad: 'zero' }, expect: { text: '09. a\n10. b' }, source: HAND },
    { title: 'remove numbers', args: { input: '1. alpha\n2) beta\n10: gamma', mode: 'remove' }, expect: { text: 'alpha\nbeta\ngamma' }, source: HAND },
  ],
  'whitespace-visualizer': [
    { args: { input: 'a b\tc \r\nd' }, expect: { text: 'a·b→c·␍␊\nd', data: { spaces: 2, tabs: 1, crlf: 1, lf: 0, linesWithTrailingWhitespace: 1 } }, source: HAND },
    { title: 'zero-width space', args: { input: 'a​b' }, expect: { text: 'a<U+200B>b', data: { other: 1 } }, source: HAND },
  ],
  'lorem-ipsum': [
    { title: 'words', args: { count: 5, unit: 'words' }, expect: { text: 'Lorem ipsum dolor sit amet.' }, source: 'the standard passage' },
    { title: 'one sentence', args: { count: 1, unit: 'sentences' }, expect: { text: 'Lorem ipsum dolor sit amet consectetur adipiscing elit.' }, source: 'the standard passage' },
    { title: 'two paragraphs (shape only)', args: { count: 2 }, expect: { matches: '^Lorem ipsum dolor sit amet consectetur adipiscing elit\\.[^\\n]*\\n\\n[A-Z][^\\n]*\\.$' } },
    { title: 'count must be at least 1', args: { count: 0 }, expect: { error: '"count"' } },
  ],

  // Markdown (CommonMark and GFM spec output)
  'markdown-to-html': [
    { args: { input: '# Title\n\nSome **bold** and *em* text.' }, expect: { text: '<h1>Title</h1>\n<p>Some <strong>bold</strong> and <em>em</em> text.</p>' }, source: 'CommonMark spec' },
    { title: 'GFM table', args: { input: '| a | b |\n|---|---|\n| 1 | 2 |' }, expect: { text: '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody>\n</table>' }, source: 'GFM spec example 198' },
    { title: 'raw HTML is escaped and javascript: links emptied', args: { input: '<script>x</script> [x](javascript:alert(1))' }, expect: { text: '<p>&lt;script&gt;x&lt;/script&gt; <a href="">x</a></p>' }, source: 'tool description' },
  ],
  'html-to-markdown': [
    { args: { input: '<h1>Hi</h1><p>A <b>bold</b> <a href="https://x.org">link</a>.</p><ul><li>one</li><li>two</li></ul>' }, expect: { text: '# Hi\n\nA **bold** [link](https://x.org).\n\n- one\n- two' }, source: HAND },
    { title: 'script content is removed', args: { input: '<p>x</p><script>alert(1)</script>' }, expect: { text: 'x' }, source: HAND },
  ],
  'markdown-toc': [
    { args: { input: '# Intro\n## Setup & Install\n## Usage\n```\n# not a heading\n```\n## Usage' }, expect: { text: '- [Intro](#intro)\n  - [Setup & Install](#setup--install)\n  - [Usage](#usage)\n  - [Usage](#usage-1)' }, source: 'GitHub anchor rules' },
    { title: 'level 2 only, no links', args: { input: '# Intro\n## Setup\n### Deep\n## Usage', minLevel: 2, maxLevel: 2, links: false }, expect: { text: '- Setup\n- Usage' }, source: HAND },
  ],
  'markdown-link-extractor': [
    {
      args: { input: 'See [docs](https://a.io/docs "Docs") and <https://b.io>.\n![logo](img/logo.png)\n[ref][r]\n\n[r]: https://c.io\n`[no](https://d.io)`' },
      expect: { text: 'link\thttps://a.io/docs\tdocs\nautolink\thttps://b.io\thttps://b.io\nimage\timg/logo.png\tlogo\nlink\thttps://c.io\tref', data: { count: 4 } },
      source: HAND,
    },
    { title: 'images only', args: { input: '[a](x.html) ![pic](p.png)', kind: 'images' }, expect: { text: 'image\tp.png\tpic' }, source: HAND },
  ],

  // Counting
  'text-analyzer': [{
    args: { input: SENTENCES },
    expect: { data: { characters: 38, charactersNoSpaces: 29, words: 9, uniqueWords: 8, sentences: 3, paragraphs: 2, lines: 3, averageWordLength: 2.89, averageWordsPerSentence: 3, longestWord: 'The', readingSeconds: 3, speakingSeconds: 5 } },
    source: 'Python len; counts and ceil(9/200*60), ceil(9/130*60) by hand',
  }],
  'reading-time': [
    { title: '400 words', args: { input: 'word '.repeat(400) }, expect: { text: 'reading: 2 min 0 s (400 words at 200 wpm)\nspeaking: 3 min 5 s (at 130 wpm)' }, source: '400/200 min; ceil(400/130*60) = 185 s' },
    { title: 'speed must be above 0', args: { input: 'x', wordsPerMinute: 0 }, expect: { error: 'wordsPerMinute' } },
  ],
  'sentence-counter': [{ title: 'decimals are not ends; "e.g." is', args: { input: 'Pi is 3.14. Is it? Yes! e.g. this' }, expect: { text: '5' }, source: HAND }],
  'paragraph-counter': [{ args: { input: 'One.\n\nTwo\nlines.\n\n\n  \nThree.' }, expect: { text: '3' }, source: HAND }],

  // Cleaning and line operations
  'text-cleaner': [
    { args: { input: '  Hello   world​  \n\n\n\nBye  ' }, expect: { text: 'Hello world\n\nBye' }, source: HAND },
    { title: 'strip HTML and straighten quotes', args: { input: '<p>“Hi” it’s</p>', stripHtml: true, straightQuotes: true }, expect: { text: '"Hi" it\'s' }, source: HAND },
  ],
  'remove-duplicate-lines': [
    { args: { input: 'apple\nbanana\napple\nApple\nbanana\n' }, expect: { text: 'apple\nbanana\nApple\n', data: { removed: 2 } }, source: HAND },
    { title: 'ignore case', args: { input: 'apple\nbanana\napple\nApple\nbanana\n', caseSensitive: false }, expect: { text: 'apple\nbanana\n', data: { removed: 3 } }, source: HAND },
  ],
  'remove-empty-lines': [{ args: { input: 'a\n\n  \nb\n' }, expect: { text: 'a\nb\n', data: { removed: 2 } }, source: HAND }],
  'remove-extra-spaces': [{ args: { input: 'a   b\t\tc\n  d' }, expect: { text: 'a b c\n d' }, source: HAND }],
  'trim-whitespace': [{ args: { input: '  a  \n\tb\t' }, expect: { text: 'a\nb' }, source: HAND }],
  'reverse-lines': [{ args: { input: 'one\ntwo\nthree\n' }, expect: { text: 'three\ntwo\none\n' }, source: HAND }],
  'shuffle-lines': [
    { title: 'random: checks it is a permutation', args: { input: 'a\nb\nc' }, expect: { matches: '^(?=[\\s\\S]*a)(?=[\\s\\S]*b)(?=[\\s\\S]*c)[abc]\\n[abc]\\n[abc]$' } },
    { title: 'one line stays as it is', args: { input: 'only' }, expect: { text: 'only' } },
  ],
  'sort-lines': [
    { args: { input: 'banana\nApple\ncherry' }, expect: { text: 'Apple\nbanana\ncherry' }, source: HAND },
    { title: 'natural order', args: { input: 'item10\nitem2\nitem1', by: 'natural' }, expect: { text: 'item1\nitem2\nitem10' }, source: HAND },
    { title: 'numeric, descending; non-numbers last', args: { input: '10\n-2\n3.5\nx', by: 'numeric', descending: true }, expect: { text: '10\n3.5\n-2\nx' }, source: HAND },
    { title: 'case-sensitive code point order', args: { input: 'b\nB\na', by: 'alphabetical', caseSensitive: true }, expect: { text: 'B\na\nb' }, source: 'Python sorted' },
    { title: 'accented letters beside their plain ones (dictionary order, the default)', args: { input: 'Zebra\nÉclair\napple\nécharpe' }, expect: { text: 'apple\nécharpe\nÉclair\nZebra' }, source: 'Unicode collation (root locale): accents count only after the letters' },
  ],
  'smart-quotes': [{ args: { input: '“Hi,” she said. ‘It’s fine.’' }, expect: { text: '"Hi," she said. \'It\'s fine.\'' }, source: HAND }],
  'strip-html-tags': [{ args: { input: '<!doctype html><title>T</title><h1>Hello</h1><p>World &amp; you</p>' }, expect: { text: 'Hello\n\nWorld & you' }, source: HAND }],

  // Extractors
  'extract-emails': [{ args: { input: 'Mail ada@example.com or bob.smith+x@mail.co.uk; not a@b' }, expect: { text: 'ada@example.com\nbob.smith+x@mail.co.uk', data: { count: 2 } }, source: HAND }],
  'extract-urls': [{ title: 'drops trailing punctuation and brackets', args: { input: 'See https://example.com/a?b=1, or www.test.org. Also (http://x.io/p).' }, expect: { text: 'https://example.com/a?b=1\nwww.test.org\nhttp://x.io/p' }, source: HAND }],
  'extract-hashtags': [
    { args: { input: 'Love #sunset and #2024 #summer_vibes, #sunset again' }, expect: { text: '#sunset\n#summer_vibes' }, source: HAND },
    { title: 'keep repeats', args: { input: '#a #b #a', unique: false }, expect: { text: '#a\n#b\n#a', data: { count: 3 } }, source: HAND },
  ],
  'extract-mentions': [{ title: 'email addresses are not mentions', args: { input: 'Thanks @ada and @bob.smith! Mail me at x@y.com' }, expect: { text: '@ada\n@bob.smith' }, source: HAND }],
  'extract-phone-numbers': [
    {
      title: 'national numbers read with the default country; dates, order numbers and an unallocated +1 555 number are skipped',
      args: { input: 'Call 020 7946 0958 or mobile 07400 123456. New York: +1 (212) 555-0199, not +1 (555) 123-4567. Order 12345678 of 2024-01-02. Again: +44 20 7946 0958.', country: 'GB' },
      expect: { text: '+442079460958\n+447400123456\n+12125550199', data: { count: 3, numbers: [{ input: '020 7946 0958', index: 5, type: 'fixed line' }, { input: '07400 123456', type: 'mobile' }, { input: '+1 (212) 555-0199', country: 'US' }] } },
      source: PHONE_LIB,
    },
    {
      title: 'without a default country only numbers with a country code count, here in international format',
      args: { input: 'Berlin office +49 (0)30 9018 2100, local line 030 901820.', format: 'international' },
      expect: { text: '+49 30 90182100' },
      source: PHONE_LIB,
    },
  ],
  'extract-numbers': [
    { args: { input: 'Paid -12.50 for 3 items, total 1,234.5' }, expect: { text: '-12.50\n3\n1\n234.5', data: { values: [-12.5, 3, 1, 234.5] } }, source: HAND },
    { title: 'thousands separators', args: { input: 'Paid -12.50 for 3 items, total 1,234.5', thousands: true }, expect: { data: { matches: ['-12.50', '3', '1,234.5'], values: [-12.5, 3, 1234.5] } }, source: HAND },
  ],

  // Repetition
  'duplicate-word-finder': [
    { args: { input: 'This is the the test.\nIt is is\nis fine.' }, expect: { text: 'line 1: "the" x2\nline 2: "is" x3', data: { count: 2 } }, source: HAND },
    { title: 'nothing repeated', args: { input: 'All words differ here.' }, expect: { text: 'No repeated words found.' } },
  ],
  'repeated-phrase-finder': [
    { title: 'a phrase covered by a longer one is left out', args: { input: 'the quick fox. the quick fox jumps. a quick fox' }, expect: { text: '3x quick fox\n2x the quick fox' }, source: HAND },
    { title: 'maxWords below minWords is an error', args: { input: 'x', minWords: 3, maxWords: 2 }, expect: { error: 'maxWords' } },
  ],

  // Redaction
  'text-redactor': [
    {
      args: { input: 'Contact ada@example.com or 555-123-4567, card 4111 1111 1111 1111, IP 192.168.0.1.' },
      expect: { text: 'Contact [EMAIL] or [PHONE], card [CARD], IP [IP].', data: { redactions: 4, counts: { email: 1, card: 1, ip: 1, phone: 1 } } },
      source: 'by hand; 4111 1111 1111 1111 is the standard Luhn-valid test card',
    },
    { title: 'listed terms, block style', args: { input: 'Project Falcon ships', terms: 'falcon', style: 'block' }, expect: { text: 'Project ██████ ships' }, source: HAND },
    { title: 'a term inside an email address still redacts the whole address', args: { input: 'Write to ada.lovelace@example.com, not Lovelace or lovelaces', terms: 'lovelace' }, expect: { text: 'Write to [EMAIL], not [REDACTED] or lovelaces' }, source: HAND },
  ],

  // Social
  'social-character-counter': [
    { title: 'counted as X counts: CJK characters 2 each, a link 23', args: { input: '日本語のテキスト https://example.com' }, expect: { contains: ['40 / 280 (fits, 240 left)', 'Bluesky post: 28 / 300, characters as seen'], data: { count: 40, links: 1 } }, source: 'by hand from X\'s counting rules (docs.x.com, counting characters): 8 x 2 + 1 + 23' },
    { title: 'an emoji with a skin tone is one character', args: { input: 'Hello \u{1F44B}\u{1F3FD} world', method: 'graphemes' }, expect: { contains: ['13 / 280 (fits, 267 left)'], data: { graphemes: 13, codepoints: 14, utf16: 16, bytes: 20 } }, source: 'Python len and encode' },
    { title: 'links at a fixed length', args: { input: 'Read https://example.com/a/very/long/path now', limit: 30, method: 'graphemes', urlLength: 23 }, expect: { contains: ['32 / 30 (over by 2)'] }, source: HAND },
    { title: 'emoji, hashtags and mentions', args: { input: 'Launch day \u{1F389}\u{1F389} with @ada #team #launch! \u{1F1EC}\u{1F1E7}', details: true }, expect: { contains: ['43 / 280 (fits, 237 left)', 'Emoji: 3 (\u{1F389} x2, \u{1F1EC}\u{1F1E7})\nHashtags: 2 (#team, #launch)\nMentions: 1 (@ada)'], data: { emoji: 3, hashtags: 2, mentions: 1, graphemes: 40 } }, source: 'by hand: 40 characters, each of the 3 emoji 2 for X' },
  ],
  'caption-formatter': [
    { args: { input: 'Line one   \n\nLine two\n\n' }, expect: { text: 'Line one\n⠀\nLine two', data: { blankLinesFilled: 1 } }, source: HAND },
    { title: 'visible dot filler', args: { input: 'a\n\nb', filler: 'dot' }, expect: { text: 'a\n.\nb' }, source: HAND },
  ],
  'hashtag-formatter': [
    { args: { input: 'travel photography, #sunset, Travel Photography\nfood' }, expect: { text: '#TravelPhotography #Sunset #Food', data: { count: 3, characters: 32 } }, source: 'by hand; Python len' },
    { title: 'lower case, one per line', args: { input: 'Big Sky, Night', style: 'lower', separator: 'newline' }, expect: { text: '#bigsky\n#night' }, source: HAND },
    { title: 'digits alone make no hashtag', args: { input: 'summer, 2024' }, expect: { text: '#Summer', data: { skipped: ['#2024'] } }, source: 'twitter-text needs a letter in a hashtag' },
  ],
  'thread-splitter': [
    { args: { input: 'First sentence here. Second one is here. Third.', limit: 30 }, expect: { text: 'First sentence here. 1/2\n\n---\n\nSecond one is here. Third. 2/2', data: { count: 2 } }, source: 'by hand: 26 characters per post leave room for " 1/2"' },
    { title: 'text that fits is not numbered', args: { input: 'Short post.' }, expect: { text: 'Short post.', data: { count: 1 } } },
    { title: 'a link is kept whole and counts 23 for X', args: { input: 'Read this: https://example.com/a/very/long/path/to/the/article', limit: 30 }, expect: { text: 'Read this: 1/2\n\n---\n\nhttps://example.com/a/very/long/path/to/the/article 2/2' }, source: 'by hand: 11 + 23 = 34 > 26' },
    { title: 'empty input is an error', args: { input: '  ' }, expect: { error: 'empty' } },
  ],
  // Email
  'email-signature-generator': [
    {
      args: { input: 'Ada Lovelace', jobTitle: 'Engineer', email: 'ada@example.com', accentColor: '#C00' },
      expect: { text: '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;color:#222222;"><tr><td style="padding:0 0 0 12px;vertical-align:top;border-left:2px solid #cc0000;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="padding:0;font-size:16px;font-weight:bold;color:#cc0000;">Ada Lovelace</td></tr><tr><td style="padding:0;color:#555555;">Engineer</td></tr><tr><td style="padding:0;padding-top:6px;"><a href="mailto:ada@example.com" style="color:#cc0000;text-decoration:none;">ada@example.com</a></td></tr></table></td></tr></table>' },
      source: 'by hand',
    },
    {
      title: 'a photo, an address and a link, with the plain-text version in data',
      args: { input: 'Ada Lovelace', company: 'Analytical Engines', mobile: '+44 7700 900123', website: 'https://example.com/', address: '1 Main St\nLondon', links: 'LinkedIn https://linkedin.com/in/ada', photoUrl: 'https://example.com/ada.png' },
      expect: {
        contains: ['<img src="https://example.com/ada.png" width="80" height="80" alt="Ada Lovelace"', '<a href="tel:+447700900123"', '1 Main St<br>London'],
        data: { plainText: '-- \nAda Lovelace\nAnalytical Engines\nMobile: +44 7700 900123\nWeb: example.com\n1 Main St\nLondon\nLinkedIn: https://linkedin.com/in/ada' },
      },
    },
    { title: 'text is escaped as HTML', args: { input: 'Tom <Tim> & Co' }, expect: { contains: ['>Tom &lt;Tim&gt; &amp; Co</td>'] } },
    { title: 'a photo that is not on the web', args: { input: 'Ada', photoUrl: 'file:///Users/ada/me.png' }, expect: { error: 'http or https' } },
  ],
};
