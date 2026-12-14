import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

addFixture('sri-js', async () => ({ name: 'app.js', type: 'text/javascript', bytes: new TextEncoder().encode('console.log("hi");\n') }));
addFixture('sri-css', async () => ({ name: 'style.css', type: 'text/css', bytes: new TextEncoder().encode('body { color: red; }\n') }));

// Expected values come from the cited specification's test vectors or were
// computed independently with Python hashlib/zlib, openssl (dgst, kdf, passwd)
// or Apache htpasswd, unless a `source` says otherwise.

export const hashingExamples: Examples = {
  'hash-blake3': [
    { args: { input: '' }, expect: { text: 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262' }, source: 'BLAKE3 test_vectors.json, input_len 0' },
    { args: { input: 'abc' }, expect: { text: '6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85' }, source: 'b3sum' },
    { title: 'keyed hash', args: { input: '', key: 'whats the Elvish word for friend' }, expect: { text: '92b2b75604ed3c761f9d6f62392c8a9227ad0ea3f09573e783f1498a4ed60d26' }, source: 'BLAKE3 test_vectors.json, keyed_hash, input_len 0' },
    { title: 'derive a key from a context string', args: { input: '', context: 'BLAKE3 2019-12-27 16:29:52 test vectors context' }, expect: { text: '2cc39783c223154fea8dfb7c1b1660f2ac2dcbd1c1de8277b0b0dd39b7e50d7d' }, source: 'BLAKE3 test_vectors.json, derive_key, input_len 0' },
    { title: '64 bytes of extended output', args: { input: '00', bytes: 'hex', length: 64 }, expect: { text: '2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213c3a6cb8bf623e20cdb535f8d1a5ffb86342d9c0b64aca3bce1d31f60adfa137b' }, source: 'BLAKE3 test_vectors.json, hash, input_len 1' },
    { title: 'BLAKE2b-512', args: { input: 'abc', algorithm: 'BLAKE2b' }, expect: { text: 'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923' }, source: 'RFC 7693 Appendix A; openssl dgst -blake2b512' },
    { title: 'BLAKE2s-256', args: { input: 'abc', algorithm: 'BLAKE2s' }, expect: { text: '508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982' }, source: 'RFC 7693 Appendix B; openssl dgst -blake2s256' },
    { title: 'BLAKE2b with a 32-byte digest', args: { input: 'abc', algorithm: 'BLAKE2b', length: 32 }, expect: { text: 'bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319' }, source: "Python hashlib.blake2b(b'abc', digest_size=32)" },
    { title: 'a BLAKE3 key must be 32 bytes', args: { input: 'abc', key: 'short' }, expect: { error: 'must be exactly 32 bytes' } },
  ],
  'crc32-checksum': [
    { args: { input: '123456789' }, expect: { text: 'cbf43926' }, source: 'CRC catalogue check value' },
    {
      title: 'every algorithm, on the standard check string',
      args: { input: '123456789', algorithm: 'all' },
      expect: { text: 'CRC-32:             cbf43926\nCRC-32C:            e3069283\nCRC-32/BZIP2:       fc891918\nCRC-32/MPEG-2:      0376e6e7\nCRC-16/ARC:         bb3d\nCRC-16/MODBUS:      4b37\nCRC-16/CCITT-FALSE: 29b1\nCRC-16/XMODEM:      31c3\nCRC-16/KERMIT:      2189\nCRC-16/X-25:        906e\nCRC-8:              f4\nCRC-8/MAXIM:        a1\nCRC-64/ECMA-182:    6c40df5f0b497347\nCRC-64/XZ:          995dc9bbdf1939fa\nAdler-32:           091e01de' },
      source: 'CRC RevEng catalogue check values; Python zlib.adler32',
    },
    { title: 'Adler-32', args: { input: 'Wikipedia', algorithm: 'Adler-32' }, expect: { text: '11e60398' }, source: "Python zlib.adler32(b'Wikipedia')" },
    { title: 'a Modbus RTU frame, as hex bytes', args: { input: '01 03 00 00 00 0a', bytes: 'hex', algorithm: 'CRC-16/MODBUS' }, expect: { text: 'cdc5' }, source: 'Modbus over serial line guide, CRC appended low byte first (c5 cd)' },
  ],
  'sri-hash': [
    { args: { inputs: [{ fixture: 'sri-js' }] }, expect: { text: 'sha384-tdnWtBkj5+038HkeFOzlN0GdBuwDpXaWFs1Dhs560d67HmXunuEg4R3e+iEGk0Ho\n<script src="app.js" integrity="sha384-tdnWtBkj5+038HkeFOzlN0GdBuwDpXaWFs1Dhs560d67HmXunuEg4R3e+iEGk0Ho" crossorigin="anonymous"></script>' }, source: 'openssl dgst -sha384 -binary | base64' },
    { title: 'SHA-256 with the URL the file is served from', args: { inputs: [{ fixture: 'sri-js' }], algorithm: 'sha256', url: 'https://cdn.example.test/js/app.js' }, expect: { contains: ['sha256-K/ixJdFacbX6ef5xDK4NuRGnHmWJHicLyh1Otd14Uog=', 'src="https://cdn.example.test/js/app.js"'] }, source: 'openssl dgst -sha256 -binary | base64' },
    {
      title: 'a script and a stylesheet from one CDN folder',
      args: { inputs: [{ fixture: 'sri-js' }, { fixture: 'sri-css' }], url: 'https://cdn.example.test/lib/' },
      expect: { contains: ['<script src="https://cdn.example.test/lib/app.js" integrity="sha384-tdnWtBkj5+038HkeFOzlN0GdBuwDpXaWFs1Dhs560d67HmXunuEg4R3e+iEGk0Ho"', '<link rel="stylesheet" href="https://cdn.example.test/lib/style.css" integrity="sha384-AfvuHvJDW/YFp/cnN1kkrn86hCkG+0GL/j5XHj5y7KAoLOcK+iPu2eVrHptLLv9m"'] },
      source: 'openssl dgst -sha384 -binary | base64',
    },
    { title: 'a file that is not a script or stylesheet gets the value only', args: { inputs: [{ fixture: 'txt' }] }, expect: { text: 'sha384-lqxueDF2e6gHLOjg2lMBtyXkZgkm3RJ7RU0zUkz2gY0WStpaENSpuzuDxuxW9UYO\n(no tag: this is not a script or stylesheet; browsers check integrity only on <script>, on <link> with rel stylesheet, preload or modulepreload, and in fetch())' }, source: 'openssl dgst -sha384 -binary | base64' },
  ],
  'argon2-hash': [
    {
      title: 'Argon2id with a fixed salt and small memory',
      args: { password: 'password', salt: 'somesalt', memory: 64, iterations: 3, parallelism: 1 },
      expect: { text: '$argon2id$v=19$m=64,t=3,p=1$c29tZXNhbHQ$ueO/2lj7lfHh5HmvTgG/reWg26NNQAolT3cEYmdBaeY' },
      source: 'openssl kdf ARGON2ID (memcost 64, iter 3, lanes 1)',
    },
    { title: 'verify a password against an encoded hash', args: { password: 'password', mode: 'verify', encoded: '$argon2id$v=19$m=64,t=3,p=1$c29tZXNhbHQ$ueO/2lj7lfHh5HmvTgG/reWg26NNQAolT3cEYmdBaeY' }, expect: { contains: ['match'] } },
    { title: 'the wrong password does not match', args: { password: 'Password', mode: 'verify', encoded: '$argon2id$v=19$m=64,t=3,p=1$c29tZXNhbHQ$ueO/2lj7lfHh5HmvTgG/reWg26NNQAolT3cEYmdBaeY' }, expect: { contains: ['no match'] } },
    { title: 'a salt must be at least 8 bytes', args: { password: 'password', salt: 'short' }, expect: { error: 'at least 8 bytes' } },
  ],
  'scrypt-hash': [
    {
      args: { password: 'password', salt: 'NaCl', cost: 1024, blockSize: 8, parallelism: 16, length: 64 },
      expect: { text: 'fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640' },
      source: 'RFC 7914 section 12, second vector',
    },
    { title: 'the cost must be a power of 2', args: { password: 'pass', cost: 1000 }, expect: { error: 'must be a power of 2' } },
  ],
  'pbkdf2-hash': [
    { args: { password: 'password', salt: 'salt', iterations: 4096, hash: 'SHA-1', length: 20 }, expect: { text: '4b007901b765489abead49d926f721d065a429c1' }, source: 'RFC 6070 test vector 3' },
    { title: 'PBKDF2-HMAC-SHA256', args: { password: 'passwd', salt: 'salt', iterations: 1, length: 64 }, expect: { text: '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783' }, source: 'RFC 7914 section 11, first vector' },
  ],
  'htpasswd-generator': [
    { title: 'bcrypt with a fixed salt', args: { username: 'ada', password: 'correct horse', salt: 'abcdefghijklmnopqrstuu', cost: 5 }, expect: { text: 'ada:$2y$05$abcdefghijklmnopqrstuuHNbAKRhpaujgo33bRWs.NLUTJO3lOy2' }, source: 'htpasswd -vb accepts it' },
    { title: 'Apache MD5 (apr1)', args: { username: 'ada', password: 'correct horse', algorithm: 'apr1', salt: 'Ab.9xyZ1' }, expect: { text: 'ada:$apr1$Ab.9xyZ1$Rg9ADmn4j71DvnBgKlagU.' }, source: 'openssl passwd -apr1 -salt Ab.9xyZ1' },
    { title: 'SHA-1 (legacy)', args: { username: 'ada', password: 'correct horse', algorithm: 'sha1' }, expect: { text: 'ada:{SHA}L55TUjtiq8FBorTWAZ0jy6g129A=' }, source: 'openssl sha1 -binary | base64' },
    { title: 'check a password against a line', args: { username: 'ada', password: 'correct horse', verify: 'ada:$apr1$Ab.9xyZ1$Rg9ADmn4j71DvnBgKlagU.' }, expect: { contains: ['match'] } },
    { title: 'a username may not contain a colon', args: { username: 'a:b', password: 'x' }, expect: { error: 'may not contain a colon' } },
  ],
};
