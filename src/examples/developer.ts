import type { Examples } from './types.ts';

// Expected values were computed independently (Python's codecs/hashlib/hmac/
// ipaddress/stat/urllib/html modules, openssl dgst, md5(1)) or worked out by hand
// from the cited specification, unless a `source` says otherwise.

const ABC_SHA384 = 'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7';

export const developerExamples: Examples = {
  // Codecs
  'hex-encoder': [
    { args: { input: 'Hi!' }, expect: { text: '486921' }, source: "Python b'Hi!'.hex()" },
    { title: 'UTF-8 bytes of a non-ASCII character', args: { input: 'é' }, expect: { text: 'c3a9' }, source: "Python 'é'.encode().hex()" },
  ],
  'hex-decoder': [
    { args: { input: '48 69 21' }, expect: { text: 'Hi!' }, source: 'Python bytes.fromhex' },
    { title: 'an xxd dump: offsets and the text column are left out', args: { input: '00000000: 4869 210a  Hi!.' }, expect: { text: 'Hi!\n' }, source: 'xxd of "Hi!\\n"' },
    { title: 'a non-hex digit is an error', args: { input: '4g' }, expect: { error: 'not a valid hex byte (00-ff)' } },
    { title: 'bytes that are not UTF-8 are shown as Latin-1, with a note', args: { input: 'ff' }, expect: { text: '\u00ff' }, source: 'ISO-8859-1: byte ff is ÿ' },
  ],
  'binary-converter': [
    { args: { input: 'Hi' }, expect: { text: '01001000 01101001' }, source: "Python format(b, '08b')" },
    { title: 'decode', args: { input: '01001000 01101001', direction: 'decode' }, expect: { text: 'Hi' } },
    { title: 'an accented letter is two bytes of UTF-8', args: { input: '01100011 01100001 01100110 11000011 10101001', direction: 'decode' }, expect: { text: 'café' }, source: 'UTF-8: c 63, a 61, f 66, é C3 A9' },
    { title: 'digits and a space are bytes too', args: { input: '00110001 00110010 00100000 01001111 01001011', direction: 'decode' }, expect: { text: '12 OK' }, source: 'ASCII: 1 is 31, 2 is 32, space 20, O 4F, K 4B' },
  ],
  'ascii-converter': [
    { args: { input: 'Hi' }, expect: { text: '72 105' }, source: 'ASCII table' },
    { title: 'decode', args: { input: '72 105', direction: 'decode' }, expect: { text: 'Hi' } },
    { title: 'non-ASCII text gives its UTF-8 bytes', args: { input: 'é' }, expect: { text: '195 169' }, source: "Python list('é'.encode())" },
  ],
  'octal-converter': [
    { args: { input: 'Hi' }, expect: { text: '110 151' }, source: 'Python oct()' },
    { title: 'decode', args: { input: '110 151', direction: 'decode' }, expect: { text: 'Hi' } },
  ],
  'unicode-converter': [
    { title: 'astral characters become surrogate pairs', args: { input: 'é😀' }, expect: { text: '\\u00e9\\ud83d\\ude00' }, source: "Python 'é😀'.encode('utf-16-be').hex()" },
    { title: 'decode', args: { input: '\\u00e9\\ud83d\\ude00', direction: 'decode' }, expect: { text: 'é😀' } },
  ],
  'code-point-converter': [
    { args: { input: 'é😀' }, expect: { text: 'U+00E9 U+1F600' }, source: 'Python ord()' },
    { title: 'decode', args: { input: 'U+00E9 U+1F600', direction: 'decode' }, expect: { text: 'é😀' } },
  ],
  'base32-encoder': [
    { args: { input: 'foobar' }, expect: { text: 'MZXW6YTBOI======' }, source: 'RFC 4648 section 10 test vector' },
    { title: 'decode', args: { input: 'MZXW6YTBOI======', direction: 'decode' }, expect: { text: 'foobar' }, source: 'RFC 4648 section 10' },
    { title: 'an authenticator (TOTP) secret is random bytes, shown as hex', args: { input: 'JBSW-Y3DP-EHPK-3PXP', direction: 'decode' }, expect: { text: '48 65 6c 6c 6f 21 de ad be ef' }, source: "Python base64.b32decode('JBSWY3DPEHPK3PXP').hex(' ')" },
    { title: 'digits 0, 1, 8, 9 are not in the alphabet', args: { input: 'M1', direction: 'decode' }, expect: { error: 'A-Z, 2-7' } },
  ],
  rot13: [{ args: { input: 'Hello, World!' }, expect: { text: 'Uryyb, Jbeyq!' }, source: "Python codecs.encode(s, 'rot13')" }],
  'morse-code': [
    { args: { input: 'SOS help' }, expect: { text: '... --- ... / .... . .-.. .--.' }, source: 'ITU-R M.1677-1' },
    { title: 'decode; / separates words', args: { input: '.... .. / - .... . .-. .', direction: 'decode' }, expect: { text: 'HI THERE' }, source: 'ITU-R M.1677-1' },
    { title: 'a character with no Morse code is an error', args: { input: 'a~b' }, expect: { error: 'has no International Morse code' } },
  ],
  'unicode-inspector': [
    { args: { input: 'aé' }, expect: { data: { count: 2, characters: [{ char: 'a', codePoint: 'U+0061', decimal: 97, category: 'Ll', utf8: '61', utf16: '0061' }, { char: 'é', codePoint: 'U+00E9', decimal: 233, category: 'Ll', utf8: 'c3 a9', utf16: '00e9' }] } }, source: 'Python unicodedata.category, str.encode' },
    { title: 'an emoji is one code point, two UTF-16 units', args: { input: '😀' }, expect: { data: { count: 1, characters: [{ codePoint: 'U+1F600', category: 'So', utf8: 'f0 9f 98 80', utf16: 'd83d de00' }] } }, source: 'Python unicodedata.category, str.encode' },
  ],
  'html-entities': [
    { args: { input: '<a href="x">Tom & Jerry\'s</a>' }, expect: { text: '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;' } },
    { title: 'named references for non-ASCII', args: { input: 'café ©', nonAscii: 'named' }, expect: { text: 'caf&eacute; &copy;' }, source: 'HTML 4 entity list' },
    { title: 'numeric references for non-ASCII', args: { input: 'café 😀', nonAscii: 'numeric' }, expect: { text: 'caf&#xE9; &#x1F600;' } },
    { title: 'for XML, which has no names such as &eacute;', args: { input: 'café © <b>', nonAscii: 'named', markup: 'xml' }, expect: { text: 'caf&#xE9; &#xA9; &lt;b&gt;' }, source: "Python xml.etree.ElementTree.fromstring reads '<r>caf&#xE9; &#xA9; &lt;b&gt;</r>' as 'café © <b>'" },
  ],
  'html-decode': [
    { args: { input: '&lt;b&gt; &amp;amp; &eacute; &#x1F600; &#169;' }, expect: { text: '<b> &amp; é 😀 ©' }, source: 'Python html.unescape' },
    { title: 'HTML5 names; unknown ones are kept and listed', args: { input: '&check; &lbrace;x&rbrace; &bogus;' }, expect: { text: '\u2713 {x} &bogus;', data: { unknownReferences: ['&bogus;'] } }, source: 'Python html.unescape' },
  ],

  // Hashes and tokens
  'hash-generator': [
    { args: { input: 'abc' }, expect: { data: { hashes: { MD5: '900150983cd24fb0d6963f7d28e17f72', 'SHA-1': 'a9993e364706816aba3e25717850c26c9cd0d89d', 'SHA-256': 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-384': ABC_SHA384, 'SHA-512': 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f' } } }, source: 'openssl dgst; FIPS 180 "abc" vectors' },
    { title: 'one algorithm', args: { input: 'abc', algorithm: 'SHA-384' }, expect: { text: ABC_SHA384 }, source: 'openssl dgst -sha384' },
    { title: 'SHA3-256', args: { input: 'abc', algorithm: 'SHA3-256' }, expect: { text: '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532' }, source: 'FIPS 202 "abc" example; Python hashlib.sha3_256' },
    { title: 'Keccak-256 (Ethereum), which pads differently from SHA3-256', args: { input: '', algorithm: 'Keccak-256' }, expect: { text: 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470' }, source: 'Ethereum Yellow Paper, KEC of the empty string' },
    { title: 'RIPEMD-160', args: { input: 'abc', algorithm: 'RIPEMD-160' }, expect: { text: '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc' }, source: 'RIPEMD-160 reference test vectors' },
  ],
  'hash-md5': [
    { args: { input: 'The quick brown fox jumps over the lazy dog' }, expect: { text: '9e107d9d372bb6826bd81d3542a419d6' }, source: 'md5(1)' },
    { title: 'empty input', args: { input: '' }, expect: { text: 'd41d8cd98f00b204e9800998ecf8427e' }, source: 'RFC 1321 test suite' },
  ],
  'nanoid-generator': [
    { title: 'random: checks shape only', args: {}, expect: { matches: '^[A-Za-z0-9_-]{21}$' } },
    { title: 'custom length, count and alphabet', args: { length: 8, count: 3, alphabet: 'ab' }, expect: { matches: '^[ab]{8}\\n[ab]{8}\\n[ab]{8}$' } },
    { title: 'a one-letter alphabet is an error', args: { alphabet: 'a' }, expect: { error: 'alphabet' } },
  ],
  'jwt-generator': [
    { args: { input: '{"sub":"42","iat":1700000000}', secret: 'secret' }, expect: { text: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MiIsImlhdCI6MTcwMDAwMDAwMH0.Z2qnSP7sApIkJB3d-pw3tUjOYH83ic5Cr0Ec8vceQW0' }, source: 'Python hmac + base64.urlsafe_b64encode' },
    { title: 'HS512, Base64 secret, extra header field', args: { input: '{"sub":"1"}', secret: 'c2VjcmV0', secretEncoding: 'base64', algorithm: 'HS512', header: '{"kid":"k1"}' }, expect: { text: 'eyJhbGciOiJIUzUxMiIsInR5cCI6IkpXVCIsImtpZCI6ImsxIn0.eyJzdWIiOiIxIn0.pFz9D1RMWeMKlBy3Mn4nUf6ZPPYWmmFKOCOCW469Ph45ljnI6716cLffzMyZnTEUtcbxYDmuXDnAfT04zknQWA' }, source: 'Python hmac (sha512, key b"secret") with header {"alg","typ","kid"}' },
    { title: 'the payload must be an object', args: { input: '[1]', secret: 's' }, expect: { error: 'JSON object' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}', secret: 's' }, expect: { error: 'input is not valid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'cron-helper': [
    { title: 'weekday business hours', args: { input: '*/15 9-17 * * 1-5', count: 3, from: '2024-01-01T00:00:00Z' }, expect: { data: { fields: { minute: [0, 15, 30, 45], hour: [9, 10, 11, 12, 13, 14, 15, 16, 17], dayOfWeek: [1, 2, 3, 4, 5] }, nextRunsUtc: ['2024-01-01T09:00:00Z', '2024-01-01T09:15:00Z', '2024-01-01T09:30:00Z'] } }, source: '2024-01-01 is a Monday (Python datetime)' },
    { title: 'day-of-month and day-of-week both set: either matches', args: { input: '0 0 13 * 5', count: 4, from: '2024-09-01T00:00:00Z' }, expect: { data: { nextRunsUtc: ['2024-09-06T00:00:00Z', '2024-09-13T00:00:00Z', '2024-09-20T00:00:00Z', '2024-09-27T00:00:00Z'] } }, source: 'POSIX crontab; dates enumerated with Python datetime' },
    { title: '@daily across a leap day', args: { input: '@daily', count: 2, from: '2024-02-28T12:00:00Z' }, expect: { data: { expression: '0 0 * * *', nextRunsUtc: ['2024-02-29T00:00:00Z', '2024-03-01T00:00:00Z'] } } },
    { title: 'a schedule in words: weekdays at 9am', args: { input: 'weekdays at 9am', count: 2, from: '2024-01-05T12:00:00Z' }, expect: { data: { expression: '0 9 * * 1-5', nextRunsUtc: ['2024-01-08T09:00:00Z', '2024-01-09T09:00:00Z'] }, contains: ['cron: 0 9 * * 1-5\nRuns at 09:00, on Monday-Friday.'] }, source: '2024-01-05 is a Friday, so the next weekday is Monday 8 January (Python datetime)' },
    { title: 'every 45 minutes cannot be written in cron', args: { input: 'every 45 minutes' }, expect: { error: 'can run every 1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30 minutes, not every 45' } },
    { title: 'out-of-range field is an error', args: { input: '60 * * * *' }, expect: { error: 'outside 0-59' } },
  ],

  // Reference tables
  'http-status': [
    { args: { input: '418' }, expect: { data: { count: 1, rows: [{ code: '418', phrase: "I'm a teapot" }] } }, source: 'RFC 9110 section 15.5.19' },
    { title: 'no match is an error', args: { input: 'zzzznotthere' }, expect: { error: 'Nothing in the http-status table' } },
  ],
  'mime-lookup': [
    { args: { input: '.webp' }, expect: { data: { rows: [{ extension: 'webp', type: 'image/webp' }] } }, source: 'IANA media types' },
    { title: 'by type', args: { input: 'application/pdf' }, expect: { data: { rows: [{ extension: 'pdf', type: 'application/pdf' }] } }, source: 'IANA media types' },
  ],
  'http-headers-reference': [{ args: { input: 'Retry-After' }, expect: { data: { count: 1, rows: [{ header: 'Retry-After', direction: 'response' }] } }, source: 'RFC 9110 section 10.2.3' }],
  'git-commands': [{ args: { input: 'stash' }, expect: { contains: ['git stash', 'git stash pop', 'git stash list'] } }],
  'ascii-table': [
    { args: { input: 'DEL' }, expect: { data: { count: 1, rows: [{ dec: '127', hex: '7F', oct: '177', bin: '1111111', char: 'DEL' }] } }, source: 'ASCII table' },
    { title: 'a plain number is a decimal code; write 0x65 for hex', args: { input: '65' }, expect: { data: { count: 1, rows: [{ dec: '65', hex: '41', char: 'A' }] } }, source: 'ASCII table' },
  ],
  'regex-library': [{ args: { input: 'email' }, expect: { data: { count: 1, rows: [{ name: 'Email address (loose)', example: 'ada@example.com' }] } } }],

  // Web
  'user-agent': [
    { args: { input: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' }, expect: { data: { browser: { name: 'Chrome', version: '120.0.0.0' }, engine: { name: 'Blink' }, os: { name: 'Windows', version: '10 or 11' }, device: 'desktop', bot: null } } },
    { title: 'iPhone Safari', args: { input: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1' }, expect: { data: { browser: { name: 'Safari', version: '17.1' }, engine: { name: 'WebKit' }, os: { name: 'iOS', version: '17.1' }, device: 'mobile' } } },
  ],
  'url-parser': [
    { args: { input: 'https://user:pw@example.com:8080/a/b.html?x=1&y=two%20words#frag' }, expect: { data: { protocol: 'https:', username: 'user', password: 'pw', hostname: 'example.com', port: '8080', pathname: '/a/b.html', hash: '#frag', pathSegments: ['a', 'b.html'], query: { x: '1', y: 'two words' } } }, source: 'WHATWG URL; Python urllib.parse.urlsplit' },
    { title: 'a relative URL is an error', args: { input: 'not a url' }, expect: { error: 'not an absolute URL' } },
  ],
  'query-string-parser': [
    { title: 'repeated keys become arrays; + is a space', args: { input: 'a=1&b=hello+world&a=2&c=%C3%A9' }, expect: { data: { query: { a: ['1', '2'], b: 'hello world', c: 'é' } } }, source: 'Python urllib.parse.parse_qsl' },
    { title: 'from a full URL, key without value', args: { input: 'https://x.com/?a=1&b' }, expect: { text: 'a = 1\nb = ' } },
  ],
  'query-string-builder': [{ args: { input: 'q=café & more\npage=2', base: 'https://example.com/search' }, expect: { text: 'https://example.com/search?q=caf%C3%A9%20%26%20more&page=2' }, source: 'Python urllib.parse.quote' }],
  'url-cleaner': [
    { args: { input: 'https://example.com/p?id=7&utm_source=x&fbclid=abc&gclid=1' }, expect: { text: 'https://example.com/p?id=7', data: { removed: ['utm_source', 'fbclid', 'gclid'] } } },
    { title: 'removing every parameter drops the ?', args: { input: 'https://example.com/?utm_source=a' }, expect: { text: 'https://example.com/' } },
  ],
  'utm-cleaner': [
    { title: 'only utm_* (plus names in also); fbclid stays', args: { input: 'https://example.com/p?id=7&utm_source=x&utm_medium=y&fbclid=abc', also: 'id' }, expect: { text: 'https://example.com/p?fbclid=abc' } },
  ],
  'utm-builder': [
    { args: { input: 'https://example.com/landing', source: 'newsletter', medium: 'email', campaign: 'spring sale' }, expect: { text: 'https://example.com/landing?utm_source=newsletter&utm_medium=email&utm_campaign=spring%20sale' }, source: 'Python urllib.parse.quote' },
    { title: 'non-web URL is an error', args: { input: 'ftp://example.com', source: 'x' }, expect: { error: 'http or https' } },
  ],
  'docker-run-to-compose': [
    {
      args: { input: 'docker run -d --name web -p 8080:80 -v ./html:/usr/share/nginx/html:ro -e TZ=Europe/London --restart unless-stopped nginx:1.27' },
      expect: { text: 'services:\n  web:\n    image: "nginx:1.27"\n    container_name: web\n    restart: unless-stopped\n    ports:\n      - "8080:80"\n    volumes:\n      - "./html:/usr/share/nginx/html:ro"\n    environment:\n      - "TZ=Europe/London"' },
      source: 'Compose Specification; checked with docker compose config',
    },
    {
      title: 'a named volume and network become external, a command follows the image, and -P is reported',
      args: { input: 'docker run -it --rm -P -v pgdata:/var/lib/postgresql/data --network backend postgres:16 postgres -c max_connections=200' },
      expect: { text: '# --publish-all was left out: Compose has no equivalent\nservices:\n  postgres:\n    image: "postgres:16"\n    command:\n      - postgres\n      - "-c"\n      - "max_connections=200"\n    stdin_open: true\n    tty: true\n    volumes:\n      - "pgdata:/var/lib/postgresql/data"\n    networks:\n      - backend\nnetworks:\n  backend:\n    external: true\nvolumes:\n  pgdata:\n    external: true' },
      source: 'Compose Specification; checked with docker compose config',
    },
    {
      title: '$(pwd) becomes ${PWD} and a literal dollar sign is doubled',
      args: { input: `docker run -v "$(pwd)":/app -e 'PRICE=$5' node:22` },
      expect: { data: { compose: { services: { node: { volumes: ['${PWD}:/app'], environment: ['PRICE=$$5'] } } } } },
      source: 'Compose Specification, interpolation',
    },
    { title: 'an option docker run does not have', args: { input: 'docker run --frobnicate x nginx' }, expect: { error: '--frobnicate is not a docker run option' } },
  ],
  'curl-converter': [
    { args: { input: 'curl -X POST https://api.example.com/v1/items -H \'Content-Type: application/json\' -d \'{"name":"x"}\'' }, expect: { text: 'const response = await fetch("https://api.example.com/v1/items", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json"\n  },\n  body: "{\\"name\\":\\"x\\"}"\n});' } },
    { title: '-u becomes a Basic Authorization header', args: { input: 'curl -u user:pass https://example.com/', to: 'json' }, expect: { data: { request: { method: 'GET', url: 'https://example.com/', headers: [['Authorization', 'Basic dXNlcjpwYXNz']], body: null } } }, source: 'base64("user:pass")' },
    { title: '-G moves --data-urlencode into the query', args: { input: "curl 'https://example.com/upload' -H 'Accept: */*' --data-urlencode 'q=a b' -G", to: 'curl' }, expect: { text: "curl 'https://example.com/upload?q=a%20b' \\\n  --header 'Accept: */*'" }, source: 'curl(1) man page, -G and --data-urlencode' },
    { title: 'not a curl command is an error', args: { input: 'wget https://x' }, expect: { error: 'starting with "curl"' } },
  ],
  'curl-generator': [{ args: { input: 'https://api.example.com/items', headers: 'Authorization: Bearer t', body: '{"a":1}' }, expect: { text: "curl https://api.example.com/items \\\n  --header 'Authorization: Bearer t' \\\n  --header 'Content-Type: application/json' \\\n  --data-raw '{\"a\":1}'" } }],
  'fetch-generator': [
    { args: { input: 'https://api.example.com/items' }, expect: { text: 'const response = await fetch("https://api.example.com/items");' } },
    { title: 'non-JSON body is sent as text/plain', args: { input: 'https://api.example.com/items', method: 'PUT', body: 'hello' }, expect: { text: 'const response = await fetch("https://api.example.com/items", {\n  method: "PUT",\n  headers: {\n    "Content-Type": "text/plain"\n  },\n  body: "hello"\n});' } },
  ],
  'axios-generator': [{ args: { input: 'https://api.example.com/items', body: '{"a":1}' }, expect: { text: 'const response = await axios({\n  method: "post",\n  url: "https://api.example.com/items",\n  headers: {\n    "Content-Type": "application/json"\n  },\n  data: "{\\"a\\":1}"\n});' } }],
  'httpie-generator': [{ args: { input: 'https://api.example.com/items', headers: 'X-Key: 1', method: 'DELETE' }, expect: { text: 'http DELETE https://api.example.com/items \\\n  X-Key:1' } }],

  // Regex
  'regex-tester': [
    { args: { input: 'cat bat rat', pattern: '(\\w)at' }, expect: { data: { matched: true, count: 3, matches: [{ match: 'cat', index: 0, end: 3, groups: ['c'] }, { match: 'bat', index: 4, end: 7, groups: ['b'] }, { match: 'rat', index: 8, end: 11, groups: ['r'] }] } } },
    { title: 'without g only the first match', args: { input: 'Cat cat', pattern: 'cat', flags: 'i' }, expect: { data: { count: 1, matches: [{ match: 'Cat', index: 0 }] } } },
    { title: 'invalid pattern is an error', args: { input: 'x', pattern: '(' }, expect: { error: '"pattern" is not a valid regular expression: Unterminated group' } },
    { title: 'the reason is in the same words in every browser and in Node', args: { input: 'x', pattern: '[z-a]' }, expect: { error: '"pattern" is not a valid regular expression: Range out of order in character class' } },
    { title: 'an unknown Unicode property', args: { input: 'x', pattern: '\\p{Letters}', flags: 'gu' }, expect: { error: '"pattern" is not a valid regular expression: Invalid property name' } },
  ],
  'regex-match-extractor': [
    // The lookbehind starts a match only where a run of word characters and dots begins, so a long
    // run without an @ is scanned once rather than once from each of its characters.
    { args: { input: 'Contact ada@example.com or alan@test.org, ada@example.com', pattern: '(?<![\\w.])[\\w.]+@[\\w.]+\\w', unique: true }, expect: { text: 'ada@example.com\nalan@test.org' } },
    { title: 'a named group', args: { input: '2024-01-05 and 2023-12-31', pattern: '(?<year>\\d{4})-(\\d{2})', group: 'year' }, expect: { text: '2024\n2023' } },
    { title: 'the same group name twice is an error', args: { input: '2024-01', pattern: '(?<n>\\d{4})-(?<n>\\d{2})', group: 'n' }, expect: { error: '"pattern" is not a valid regular expression: Duplicate capture group name' } },
  ],
  'regex-splitter': [
    { args: { input: 'a, b;c ,,d', pattern: '\\s*[,;]\\s*' }, expect: { data: { count: 5, parts: ['a', 'b', 'c', '', 'd'] } }, source: 'Python re.split' },
    { title: 'captured separators are left out', args: { input: 'a1b22c', pattern: '(\\d+)' }, expect: { text: 'a\nb\nc' } },
    { title: 'dropEmpty and limit', args: { input: 'a, b;c ,,d', pattern: '\\s*[,;]\\s*', dropEmpty: true, limit: 3 }, expect: { text: 'a\nb\nc' } },
    { title: 'a repeat with nothing before it is an error', args: { input: 'a, b', pattern: '*,' }, expect: { error: '"pattern" is not a valid regular expression: Nothing to repeat' } },
  ],
  'regex-escape': [{ args: { input: '1+1=2? (yes) [a-z] $5.00 a/b' }, expect: { text: '1\\+1=2\\? \\(yes\\) \\[a-z\\] \\$5\\.00 a\\/b' } }],

  // Git
  'gitignore-generator': [
    { args: { input: 'node, macos' }, expect: { contains: ['# Node.js\nnode_modules/', '# macOS\n.DS_Store'], data: { templates: ['node', 'macos'] } } },
    { title: 'unknown template is an error', args: { input: 'cobol' }, expect: { error: 'No .gitignore template named "cobol"' } },
  ],
  'conventional-commit': [
    { args: { input: 'add CSV export', type: 'feat', scope: 'reports' }, expect: { text: 'feat(reports): add CSV export', data: { headerLength: 29, breaking: false } }, source: 'Conventional Commits 1.0.0' },
    { title: 'body, breaking change and footer', args: { input: 'drop Node 16 support', type: 'build', body: 'Node 16 is end of life.', breakingDescription: 'Node 18 or later is required.', footers: 'Refs: #123' }, expect: { text: 'build!: drop Node 16 support\n\nNode 16 is end of life.\n\nBREAKING CHANGE: Node 18 or later is required.\nRefs: #123' }, source: 'Conventional Commits 1.0.0' },
  ],
  'git-branch-name': [
    { args: { input: "Fix: Login button doesn't work on Safari!", type: 'fix', issue: 'PROJ-42' }, expect: { text: 'fix/PROJ-42-fix-login-button-doesn-t-work-on-safari' } },
    { title: 'no letters or digits is an error', args: { input: '!!!' }, expect: { error: 'no letters or digits' } },
  ],
  'semver-parser': [
    { args: { input: 'v1.4.0-rc.1+build.5' }, expect: { data: { version: '1.4.0-rc.1+build.5', major: '1', minor: '4', patch: '0', prerelease: ['rc', '1'], build: ['build', '5'], isStable: false } }, source: 'SemVer 2.0.0' },
    { title: 'two parts is not SemVer', args: { input: '1.2' }, expect: { error: 'not a SemVer 2.0.0 version' } },
  ],
  'semver-calculator': [
    { args: { input: '1.4.2' }, expect: { data: { next: { major: '2.0.0', minor: '1.5.0', patch: '1.4.3', premajor: '2.0.0-0', preminor: '1.5.0-0', prepatch: '1.4.3-0', prerelease: '1.4.3-0' } } }, source: 'npm semver inc() rules' },
    { title: 'preminor with an identifier', args: { input: '1.4.2', release: 'preminor', preid: 'rc' }, expect: { text: '1.5.0-rc.0' }, source: 'npm semver inc() rules' },
    { title: 'prerelease bumps the last number', args: { input: '1.5.0-rc.0', release: 'prerelease' }, expect: { text: '1.5.0-rc.1' }, source: 'npm semver inc() rules' },
  ],
  'semver-compare': [
    { args: { input: '1.0.0-alpha', other: '1.0.0-alpha.1' }, expect: { text: '1.0.0-alpha < 1.0.0-alpha.1', data: { order: -1 } }, source: 'SemVer 2.0.0 section 11' },
    { title: 'build metadata is ignored', args: { input: '2.0.0', other: '2.0.0+build.9' }, expect: { data: { order: 0 } }, source: 'SemVer 2.0.0 section 10' },
  ],
  'semver-sort': [
    { title: 'the precedence example from the spec', args: { input: '1.0.0\n1.0.0-rc.1\n1.0.0-alpha.beta\n1.0.0-beta.11\n1.0.0-alpha\n1.0.0-beta.2\n1.0.0-alpha.1\n1.0.0-beta' }, expect: { text: '1.0.0-alpha\n1.0.0-alpha.1\n1.0.0-alpha.beta\n1.0.0-beta\n1.0.0-beta.2\n1.0.0-beta.11\n1.0.0-rc.1\n1.0.0' }, source: 'SemVer 2.0.0 section 11' },
    { title: 'numeric, not text, order; descending', args: { input: '1.10.0\n1.2.0\n1.9.9', descending: true }, expect: { text: '1.10.0\n1.9.9\n1.2.0' } },
  ],
  'github-url-parser': [
    { args: { input: 'https://github.com/nodejs/node/blob/v20.0.0/lib/fs.js#L10-L20' }, expect: { data: { owner: 'nodejs', repo: 'node', type: 'file', ref: 'v20.0.0', path: 'lib/fs.js', lineStart: 10, lineEnd: 20, cloneSsh: 'git@github.com:nodejs/node.git' } } },
    { title: 'SSH clone URL', args: { input: 'git@github.com:owner/repo.git' }, expect: { data: { owner: 'owner', repo: 'repo', type: 'repository', httpsUrl: 'https://github.com/owner/repo' } } },
    { title: 'pull request', args: { input: 'https://github.com/owner/repo/pull/42' }, expect: { data: { type: 'pull-request', number: 42 } } },
    { title: 'another host is an error', args: { input: 'https://gitlab.com/a/b' }, expect: { error: 'is not github.com' } },
  ],

  // CSS and HTML
  'css-formatter': [
    { args: { input: 'a{color:red;margin:0 auto}@media (max-width:600px){a{color:blue}}' }, expect: { text: 'a {\n  color: red;\n  margin: 0 auto;\n}\n\n@media (max-width:600px) {\n  a {\n    color: blue;\n  }\n}\n' } },
    { title: 'an unclosed block is an error', args: { input: 'a{color:red' }, expect: { error: '"}" is missing' } },
  ],
  'css-minifier': [
    { title: 'comments and whitespace go; strings stay', args: { input: '/* note */\na {\n  color: red;\n  margin: 0 auto;\n}\n\nb { content: "a  b"; }\n' }, expect: { text: 'a{color:red;margin:0 auto}b{content:"a  b"}' } },
    { title: 'spaces around combinators and colons', args: { input: 'a{color:red;}/*x*/ b > c { margin : 0px  1px ; }' }, expect: { text: 'a{color:red}b>c{margin:0px 1px}' } },
  ],
  'html-minifier': [
    { title: 'comments and gaps between block tags removed, pre kept', args: { input: '<!-- hi -->\n<ul>\n  <li>One</li>\n</ul>\n<pre>  keep   this </pre>' }, expect: { text: '<ul><li>One</li></ul><pre>  keep   this </pre>' } },
    { title: 'collapseWhitespace', args: { input: '<p>Hello   <b>big</b>\n  world</p>', collapseWhitespace: true }, expect: { text: '<p>Hello <b>big</b> world</p>' } },
  ],

  // Network
  'subnet-calculator': [
    { args: { input: '192.168.1.10/24' }, expect: { data: { cidr: '192.168.1.0/24', network: '192.168.1.0', broadcast: '192.168.1.255', netmask: '255.255.255.0', wildcard: '0.0.0.255', firstHost: '192.168.1.1', lastHost: '192.168.1.254', usableHosts: 254, totalAddresses: 256 } }, source: 'Python ipaddress' },
    { title: 'netmask form, /30', args: { input: '10.0.0.1 255.255.255.252' }, expect: { data: { cidr: '10.0.0.0/30', broadcast: '10.0.0.3', firstHost: '10.0.0.1', lastHost: '10.0.0.2', usableHosts: 2 } }, source: 'Python ipaddress' },
    { title: 'prefix over 32 is an error', args: { input: '192.168.1.10/33' }, expect: { error: 'not a prefix length' } },
  ],
  'cidr-splitter': [
    { args: { input: '10.0.0.0/24', newPrefix: 26 }, expect: { text: '10.0.0.0/26\n10.0.0.64/26\n10.0.0.128/26\n10.0.0.192/26', data: { addressesPerSubnet: 64 } }, source: 'Python ipaddress subnets(new_prefix=26)' },
    { title: 'a shorter prefix is an error', args: { input: '10.0.0.0/24', newPrefix: 20 }, expect: { error: 'must be greater than 24' } },
  ],
  'ip-range-to-cidr': [
    { args: { input: '10.0.0.5 - 10.0.0.20' }, expect: { text: '10.0.0.5/32\n10.0.0.6/31\n10.0.0.8/29\n10.0.0.16/30\n10.0.0.20/32', data: { totalAddresses: 16 } }, source: 'Python ipaddress.summarize_address_range' },
    { title: 'an aligned range is one block', args: { input: '10.0.0.0-10.0.0.255' }, expect: { text: '10.0.0.0/24' }, source: 'Python ipaddress.summarize_address_range' },
    { title: 'a backwards range is an error', args: { input: '10.0.0.9 - 10.0.0.3' }, expect: { error: 'runs backwards' } },
  ],
  'ipv6-calculator': [
    { args: { input: '2001:DB8:0:0:1:0:0:1/64' }, expect: { data: { compressed: '2001:db8::1:0:0:1', expanded: '2001:0db8:0000:0000:0001:0000:0000:0001', type: 'documentation', reverseDns: '1.0.0.0.0.0.0.0.0.0.0.0.1.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa', cidr: '2001:db8::/64', totalAddresses: '18446744073709551616' } }, source: 'Python ipaddress (RFC 5952 compression)' },
    { title: 'a /48 network', args: { input: '2001:db8::/48' }, expect: { data: { lastAddress: '2001:0db8:0000:ffff:ffff:ffff:ffff:ffff', totalAddresses: '1208925819614629174706176' } }, source: 'Python ipaddress' },
    { title: 'IPv4-mapped', args: { input: '::ffff:192.0.2.1' }, expect: { data: { compressed: '::ffff:192.0.2.1', type: 'IPv4-mapped', ipv4: '192.0.2.1' } }, source: 'RFC 5952 section 5 (mixed notation for IPv4-mapped addresses)' },
    { title: 'a bad group is an error', args: { input: '2001:db8::g' }, expect: { error: 'not an IPv6 address' } },
  ],
  'ip-converter': [
    { args: { input: '192.168.1.1' }, expect: { data: { decimal: 3232235777, hex: '0xC0A80101', binary: '11000000.10101000.00000001.00000001', octal: '0300.0250.01.01', ipv4MappedIpv6: '::ffff:c0a8:101', reverseDns: '1.1.168.192.in-addr.arpa' } }, source: 'Python ipaddress' },
    { title: 'from a decimal integer', args: { input: '3232235777' }, expect: { data: { dotted: '192.168.1.1' } }, source: 'Python ipaddress' },
    { title: 'an octet over 255 is an error', args: { input: '256.1.1.1' }, expect: { error: 'is not an octet' } },
  ],
  'ip-geolocation-offline': [
    {
      args: { input: '8.8.8.8\n1.1.1.1\n2001:4860:4860::8888\n192.168.1.1' },
      expect: { text: '8.8.8.8               US  United States\n1.1.1.1               AU  Australia\n2001:4860:4860::8888  CA  Canada\n192.168.1.1           --  no country (reserved, private or unassigned)\n\nIP geolocation by DB-IP (db-ip.com), DB-IP Lite, licensed under CC BY 4.0 (release 2026-12).' },
      source: 'dbip-country-lite-2026-12.csv: 8.8.8.0-8.8.8.255 US, 1.1.1.0-1.1.1.255 AU, 2001:4860::-2001:4860:1bff:… CA, 192.168.0.0/16 ZZ',
    },
    {
      title: 'down to the city',
      args: { input: '8.8.8.8, 1.1.1.1', detail: 'city' },
      expect: { contains: ['8.8.8.8  US  United States; Mountain View, California (37.422, -122.085)', '1.1.1.1  AU  Australia; Sydney, New South Wales (-33.8688, 151.209)'], data: { results: [{ ip: '8.8.8.8', country: 'US', region: 'California', city: 'Mountain View' }, { ip: '1.1.1.1', country: 'AU', city: 'Sydney' }] } },
      source: 'dbip-city-lite-2026-12.csv rows 8.8.8.0-8.8.8.255 and 1.1.1.0-1.1.1.255',
    },
    { title: 'an IPv4-mapped IPv6 address', args: { input: '::ffff:81.2.69.142' }, expect: { data: { results: [{ ip: '81.2.69.142', country: 'GB', countryName: 'United Kingdom' }] } } },
    { title: 'not an address', args: { input: 'example.com' }, expect: { error: 'is not an IPv4 or IPv6 address' } },
  ],
  'chmod-calculator': [
    { args: { input: '755' }, expect: { data: { octal: '755', symbolic: 'rwxr-xr-x', owner: { read: true, write: true, execute: true }, group: { read: true, write: false, execute: true }, other: { read: true, write: false, execute: true }, setuid: false }, contains: ['chmod 755 <file>'] }, source: 'Python stat.filemode' },
    { title: 'ls string with file-type character', args: { input: '-rw-r--r--' }, expect: { data: { octal: '644' } }, source: 'Python stat.filemode' },
    { title: 'setuid', args: { input: '4755' }, expect: { data: { symbolic: 'rwsr-xr-x', setuid: true } }, source: 'Python stat.filemode(0o104755)' },
    { title: 'sticky bit from a symbolic string', args: { input: 'rwxr-xr-t' }, expect: { data: { octal: '1755', sticky: true } }, source: 'Python stat.filemode(0o101755)' },
    { title: '9 is not an octal digit', args: { input: '999' }, expect: { error: 'octal digits' } },
  ],
};
