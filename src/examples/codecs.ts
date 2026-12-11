import type { Examples } from './types.ts';

// Expected values come from the cited RFC or were computed independently with
// Python (codecs, quopri, base64.a85encode) unless a `source` says otherwise.

export const codecsExamples: Examples = {
  'base58-encoder': [
    { args: { input: 'Hello World!' }, expect: { text: '2NEpo7TZRRrLZSi2U' }, source: 'draft-msporny-base58 example' },
    { title: 'leading zero bytes become leading 1s', args: { input: '0000287fb4cd', bytes: 'hex' }, expect: { text: '11233QC4' }, source: 'draft-msporny-base58 example' },
    { title: 'Base58Check: a Bitcoin address from its version byte and hash', args: { input: '00f54a5851e9372b87810a8e60cdd2e7cfd80b6e31', bytes: 'hex', check: true }, expect: { text: '1PMycacnJaSqwwJqjawXBErnLsZ7RkXUAs' }, source: 'Bitcoin wiki, Technical background of addresses' },
    { title: 'decode and check a Base58Check address', args: { input: '1PMycacnJaSqwwJqjawXBErnLsZ7RkXUAs', direction: 'decode', bytes: 'hex', check: true }, expect: { text: '00f54a5851e9372b87810a8e60cdd2e7cfd80b6e31' } },
    { title: 'a typo fails the checksum', args: { input: '1PMycacnJaSqwwJqjawXBErnLsZ7RkXUAt', direction: 'decode', bytes: 'hex', check: true }, expect: { error: 'checksum does not match' } },
  ],
  'base85-encoder': [
    { args: { input: 'Man is distinguished' }, expect: { text: '9jqo^BlbD-BleB1DJ+*+F(f,q' }, source: "Python base64.a85encode(b'Man is distinguished')" },
    { title: 'with Adobe <~ ~> delimiters', args: { input: 'Man is distinguished', delimiters: true }, expect: { text: '<~9jqo^BlbD-BleB1DJ+*+F(f,q~>' } },
    { title: 'Z85 (ZeroMQ)', args: { input: '864FD26FB559F75B', bytes: 'hex', variant: 'z85' }, expect: { text: 'HelloWorld' }, source: 'ZeroMQ RFC 32 test case' },
    { title: 'a group of four zero bytes is z', args: { input: '00000000ff', bytes: 'hex' }, expect: { text: 'zrr' }, source: "Python base64.a85encode(b'\\0\\0\\0\\0\\xff')" },
    { title: 'decode', args: { input: '<~9jqo^BlbD-BleB1DJ+*+F(f,q~>', direction: 'decode' }, expect: { text: 'Man is distinguished' } },
  ],
  'base45-encoder': [
    { args: { input: 'Hello!!' }, expect: { text: '%69 VD92EX0' }, source: 'RFC 9285 section 4.3' },
    { args: { input: 'AB' }, expect: { text: 'BB8' }, source: 'RFC 9285 section 4.3' },
    { args: { input: 'base-45' }, expect: { text: 'UJCLQE7W581' }, source: 'RFC 9285 section 4.3' },
    { title: 'decode', args: { input: 'QED8WEX0', direction: 'decode' }, expect: { text: 'ietf!' }, source: 'RFC 9285 section 4.4' },
    { title: 'a triplet above 65535 is an error', args: { input: 'GGW', direction: 'decode' }, expect: { error: 'above 65535' }, source: 'RFC 9285 section 6' },
  ],
  'quoted-printable': [
    {
      title: 'non-ASCII bytes, a trailing space and a long line',
      args: { input: 'Café — naïve résumé, with a trailing space \nand a very long line that goes on and on past the seventy-six character limit of the format' },
      expect: { text: 'Caf=C3=A9 =E2=80=94 na=C3=AFve r=C3=A9sum=C3=A9, with a trailing space=20\nand a very long line that goes on and on past the seventy-six character lim=\nit of the format' },
      source: 'Python quopri.encodestring',
    },
    { title: 'decode, joining a soft line break', args: { input: 'Caf=C3=A9 =E2=80=94 soft=\n break', direction: 'decode' }, expect: { text: 'Café — soft break' } },
    { title: 'decode RFC 2047 encoded words in a header', args: { input: 'Subject: =?UTF-8?Q?Caf=C3=A9_au_lait?= =?UTF-8?B?4pyT?=', direction: 'decode' }, expect: { text: 'Subject: Café au lait✓' }, source: 'Python email.header.decode_header' },
    { title: 'Latin-1 bytes', args: { input: 'Caf=E9', direction: 'decode', charset: 'iso-8859-1' }, expect: { text: 'Café' } },
    { title: 'Latin-1 bytes read as UTF-8 are an error', args: { input: 'Caf=E9', direction: 'decode' }, expect: { error: 'not valid UTF-8' } },
  ],
  'punycode-converter': [
    {
      args: { input: 'münchen.de\nbücher.example\nuser@домен.рф\nexample.com' },
      expect: { text: 'xn--mnchen-3ya.de\nxn--bcher-kva.example\nuser@xn--d1acufc.xn--p1ai\nexample.com' },
      source: "Python 'münchen'.encode('idna')",
    },
    { title: 'to Unicode', args: { input: 'xn--mnchen-3ya.de\nxn--d1acufc.xn--p1ai', direction: 'to-unicode' }, expect: { text: 'münchen.de\nдомен.рф' } },
    { title: 'raw Punycode, no xn-- prefix', args: { input: '3年B組金八先生', raw: true }, expect: { text: '3B-ww4c5e180e575a65lsy2b' }, source: 'RFC 3492 section 7.1 (L)' },
    { title: 'raw Punycode to Unicode', args: { input: 'egbpdaj6bu4bxfgehfvwxn', raw: true, direction: 'to-unicode' }, expect: { text: 'ليهمابتكلموشعربي؟' }, source: 'RFC 3492 section 7.1 (A)' },
    { title: 'a label that decodes to control characters is rejected', args: { input: 'xn--abc', direction: 'to-unicode' }, expect: { error: 'not a valid IDNA label' } },
  ],
  'string-escape': [
    { title: 'JavaScript', args: { input: 'Tab\there "quoted" \\ back\nnew é 😀' }, expect: { text: 'Tab\\there \\"quoted\\" \\\\ back\\nnew é 😀' } },
    { title: 'JavaScript, ASCII only, with quotes', args: { input: 'Tab\there "quoted" \\ back\nnew é 😀', ascii: true, quotes: true }, expect: { text: '"Tab\\there \\"quoted\\" \\\\ back\\nnew \\u00e9 \\ud83d\\ude00"' }, source: 'JSON.stringify gives the same, apart from the escaped non-ASCII characters' },
    { title: 'Python, ASCII only', args: { input: 'Tab\there é 😀\u0001', language: 'python', ascii: true }, expect: { text: 'Tab\\there \\u00e9 \\U0001f600\\x01' }, source: "Python ascii('Tab\\there é 😀\\x01')" },
    { title: 'C, ASCII only: UTF-8 bytes as octal', args: { input: 'Tab\there é 😀\u0001', language: 'c', ascii: true }, expect: { text: 'Tab\\there \\303\\251 \\360\\237\\230\\200\\001' } },
    { title: 'POSIX shell', args: { input: "it's a $HOME `test`", language: 'shell' }, expect: { text: "'it'\\''s a $HOME `test`'" }, source: 'Python shlex.quote' },
    { title: 'SQL', args: { input: "O'Reilly", language: 'sql', quotes: true }, expect: { text: "'O''Reilly'" } },
    { title: 'unescape JavaScript', args: { input: '"caf\\u00e9 \\ud83d\\ude00 \\x41\\n\\u{1F600}"', direction: 'unescape' }, expect: { text: 'café 😀 A\n😀' } },
    { title: 'unescape C octal bytes', args: { input: '"caf\\303\\251 \\x41"', direction: 'unescape', language: 'c' }, expect: { text: 'café A' } },
    { title: 'unescape shell words', args: { input: "'it'\\''s' \"a \\$\" $'tab\\there' plain\\ word", direction: 'unescape', language: 'shell' }, expect: { text: "it's\na $\ntab\there\nplain word" }, source: 'Python shlex.split (for all but $\'...\')' },
    { title: 'an unknown escape is an error', args: { input: 'bad \\q', direction: 'unescape', language: 'java' }, expect: { error: 'is not an escape in Java' } },
  ],
};
