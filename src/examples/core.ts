import type { Examples } from './types.ts';

const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MiIsIm5hbWUiOiJBZGEiLCJpYXQiOjE3MDAwMDAwMDB9.sig';

export const coreExamples: Examples = {
  'json-format': [
    { args: { input: '{"b":1,"a":[1,2]}' }, expect: { text: '{\n  "b": 1,\n  "a": [\n    1,\n    2\n  ]\n}' } },
    { title: 'sorted keys, indent 4', args: { input: '{"b":1,"a":2}', sortKeys: true, indent: 4 }, expect: { text: '{\n    "a": 2,\n    "b": 1\n}' } },
    { title: 'invalid JSON is an error', args: { input: '{"a":}' }, expect: { error: 'JSON' } },
    { title: 'large integers and long decimals are kept exactly, never rounded', args: { input: '{"id":12345678901234567890,"x":0.12345678901234567890,"big":1e400}' }, expect: { text: '{\n  "id": 12345678901234567890,\n  "x": 0.12345678901234567890,\n  "big": 1e400\n}' }, source: 'by hand: only whitespace changes' },
    { title: 'numbers keep their spelling', args: { input: '[0.1,-2.50,1E3,1e-7,-0]' }, expect: { text: '[\n  0.1,\n  -2.50,\n  1E3,\n  1e-7,\n  -0\n]' } },
    { title: 'a repeated key is kept and reported', args: { input: '{"a":1,"a":2}' }, expect: { text: '{\n  "a": 1,\n  "a": 2\n}', data: { duplicateKeys: [{ key: 'a', lines: [1, 1] }] } } },
  ],
  'json-minify': [{ args: { input: '{ "a": [1, 2],\n  "b": "x y" }' }, expect: { text: '{"a":[1,2],"b":"x y"}' } }],
  'json-validate': [
    { args: { input: '{"a":1}' }, expect: { text: 'valid' } },
    { args: { input: '{"a":}' }, expect: { contains: ['invalid'] } },
    { title: 'the line and column of the error', args: { input: '{"a":1,\n"b":}' }, expect: { data: { valid: false, line: 2, column: 5, position: 12 } }, source: 'by hand: the } on line 2, column 5' },
    { title: 'a trailing comma, in plain words', args: { input: '[1,2,]' }, expect: { text: 'invalid: line 1, column 6: a trailing comma before "]"; remove the comma\n[1,2,]\n     ^' } },
    { title: 'repeated keys are a warning', args: { input: '{"a":1,"a":2}' }, expect: { contains: ['valid, with 1 repeated key', 'key "a" is repeated'], data: { valid: true } } },
  ],
  'csv-to-json': [
    { args: { input: 'name,age\nAda,36' }, expect: { text: '[\n  {\n    "name": "Ada",\n    "age": "36"\n  }\n]' } },
    {
      title: 'a repeated header and an extra field keep their values; a byte order mark and blank lines are dropped',
      args: { input: '\ufeffa,a\n1,2,3\n\n4,5\n\n' },
      expect: { text: '[\n  {\n    "a": "1",\n    "a_2": "2",\n    "column_3": "3"\n  },\n  {\n    "a": "4",\n    "a_2": "5",\n    "column_3": ""\n  }\n]', data: { rows: 2, columns: ['a', 'a_2', 'column_3'] } },
      source: 'by hand; Python csv.DictReader also skips blank lines',
    },
  ],
  'json-to-csv': [
    { title: 'quotes fields containing commas', args: { input: '[{"a":1,"b":"x,y"}]' }, expect: { text: 'a,b\n1,"x,y"' } },
    { title: 'nested objects become dotted columns; arrays stay as JSON', args: { input: '[{"id":1,"user":{"name":"Zoë","tags":["a","b"]}}]' }, expect: { text: 'id,user.name,user.tags\n1,Zoë,"[""a"",""b""]"' }, source: 'Python csv.writer over a recursive flatten' },
        { title: 'a record with one empty field is written as "", not as a blank line', args: { input: '[{"a":"x"},{"a":""}]' }, expect: { text: 'a\nx\n""', data: { rows: 2 } }, source: 'Python csv.writer writes a lone empty field as ""' },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'Invalid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'base64-encode': [{ args: { input: 'héllo' }, expect: { text: 'aMOpbGxv' }, source: 'base64(1)' }],
  'base64-decode': [{ args: { input: 'aMOpbGxv' }, expect: { text: 'héllo' } }],
  'url-encode': [{ args: { input: 'a b&c=d/é' }, expect: { text: 'a%20b%26c%3Dd%2F%C3%A9' }, source: 'Python urllib.parse.quote(safe="")' }],
  'url-decode': [{ args: { input: 'a%20b%26c%3Dd%2F%C3%A9' }, expect: { text: 'a b&c=d/é' } }],
  'hash-sha256': [{ args: { input: 'hello' }, expect: { text: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' }, source: 'shasum -a 256' }],
  'hash-sha512': [{ args: { input: 'hello' }, expect: { text: '9b71d224bd62f3785d96d46ad3ea3d73319bfbc2890caadae2dff72519673ca72323c3d99ba5c11d7c7acc6e14b8c5da0c4663475c2e5c3adef46f73bcdec043' }, source: 'shasum -a 512' }],
  'hash-sha1': [{ args: { input: 'hello' }, expect: { text: 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d' }, source: 'shasum -a 1' }],
  'jwt-decode': [
    { args: { input: JWT }, expect: { data: { header: { alg: 'HS256' }, payload: { sub: '42', name: 'Ada', iat: 1700000000 }, signatureVerified: false }, contains: ['2023-11-14T22:13:20.000Z'] } },
    {
      title: 'a time claim past the last representable date is kept, with a note',
      args: { input: 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjk5OTk5OTk5OTk5OTk5fQ.sig' },
      expect: { data: { payload: { exp: 99999999999999 }, expired: false }, contains: ['"expDate": "out of range: 99999999999999 seconds'] },
    },
    {
      title: 'a five-part encrypted token (JWE) shows its header only',
      args: { input: 'eyJhbGciOiJSU0EtT0FFUCIsImVuYyI6IkEyNTZHQ00ifQ.a.b.c.d' },
      expect: { data: { header: { alg: 'RSA-OAEP', enc: 'A256GCM' }, encrypted: true, payload: null } },
    },
  ],
  'password-generate': [
    { title: 'random: checks shape only', args: { length: 12, count: 2 }, expect: { matches: '^\\S{12}\\n\\S{12}$' } },
    { title: 'every chosen class appears', args: { length: 4, symbols: false, count: 20 }, expect: { matches: '^(?:(?=\\S*[a-z])(?=\\S*[A-Z])(?=\\S*\\d)[A-Za-z\\d]{4}(?:\\n|$)){20}$', data: { entropyBits: 22.3 } }, source: 'Python: log2 of the 4-character passwords over 62 letters and digits with every class, by inclusion-exclusion' },
  ],
  'uuid-generate': [{ title: 'random: checks shape only', args: { count: 1 }, expect: { matches: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' } }],
  'text-stats': [{ args: { input: 'hello world' }, expect: { data: { characters: 11, charactersNoSpaces: 10, words: 2, lines: 1, bytesUtf8: 11 } } }],
  'case-convert': [
    { args: { input: 'hello big world', to: 'snake' }, expect: { text: 'hello_big_world' } },
    { args: { input: 'hello big world', to: 'camel' }, expect: { text: 'helloBigWorld' } },
  ],
  slugify: [{ args: { input: 'Héllo, World!' }, expect: { text: 'hello-world' } }],
  'text-diff': [{ args: { before: 'a\nb', after: 'a\nc' }, expect: { text: '  a\n- b\n+ c' } }],
  'timestamp-convert': [{ args: { input: '1700000000' }, expect: { contains: ['2023-11-14T22:13:20.000Z', 'Tuesday'] } }],
};
