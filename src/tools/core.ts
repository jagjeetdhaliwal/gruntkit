import { defineTool, type Tool } from '../registry.ts';
import { json } from '../engines/json.ts';
import { jsonCsv } from '../engines/json-csv.ts';
import { base64, url } from '../engines/encoding.ts';
import { hash, jwt, password, uuid } from '../engines/security.ts';
import { textCase, textDiff, textStats } from '../engines/text.ts';
import { timestamp } from '../engines/time.ts';

// To add a tool: write or reuse an engine, then add one record here.
export const coreTools: Tool[] = [
  defineTool(json, { id: 'json-format', name: 'JSON Formatter', category: 'data', preset: { mode: 'format' },
    description: 'Pretty-print JSON with a chosen indent, optionally sorting keys. Only whitespace changes: numbers keep their exact text (big IDs, 1.0, 1E2), and a key repeated in one object is kept and reported.', keywords: ['beautify', 'pretty print', 'indent'] }),
  defineTool(json, { id: 'json-minify', name: 'JSON Minifier', category: 'data', preset: { mode: 'minify', indent: 0 },
    description: 'Strip all whitespace from JSON; numbers keep their exact text, and a key repeated in one object is kept and reported.', keywords: ['compress', 'compact'] }),
  defineTool(json, { id: 'json-validate', name: 'JSON Validator', category: 'data', preset: { mode: 'validate', indent: 0, sortKeys: false },
    description: 'Check whether text is valid JSON and report where it breaks, with the line, column and a plain reason; keys repeated in one object are warned about.', keywords: ['lint', 'syntax', 'check'] }),
  defineTool(jsonCsv, { id: 'csv-to-json', name: 'CSV to JSON', category: 'data', preset: { direction: 'csv-to-json' },
    paramDescriptions: { input: 'CSV text; the first row is the header.', delimiter: 'Separator between fields in the CSV, one character (use \\t for tab).' },
    description: 'Turn CSV rows into a JSON array of objects, using the first row as keys. Blank lines are skipped and a leading byte order mark is removed. A repeated header name gets a suffix (a, a becomes a, a_2), and an empty header cell or a field beyond the header is kept under column_N (N being the position), so no value is lost.', keywords: ['convert', 'spreadsheet'] }),
  defineTool(jsonCsv, { id: 'json-to-csv', name: 'JSON to CSV', category: 'data', preset: { direction: 'json-to-csv' },
    paramDescriptions: { input: 'A JSON array of objects (or one object, or an object holding one such array, such as {"data": [...]}).', delimiter: 'Separator to put between fields in the CSV written out, one character (use \\t for tab).' },
    description: 'Flatten a JSON array of objects into CSV with correct quoting: nested objects become dotted columns (user.name), arrays are kept as JSON text in one cell, and the columns are every key found, in order of first appearance.', keywords: ['convert', 'spreadsheet', 'export'] }),

  defineTool(base64, { id: 'base64-encode', name: 'Base64 Encoder', category: 'developer', preset: { direction: 'encode' },
    paramDescriptions: { input: 'Text to encode (as UTF-8). For an image or other file, use File to Base64.' },
    description: 'Encode UTF-8 text as Base64, with the standard or the URL-safe alphabet. To encode a file such as an image or PDF, use File to Base64.', keywords: ['b64'] }),
  // Decoding reads both alphabets, so the URL-safe switch would change nothing here.
  defineTool(base64, { id: 'base64-decode', name: 'Base64 Decoder', category: 'developer', preset: { direction: 'decode', urlSafe: false },
    paramDescriptions: { input: 'Base64 to decode (standard or URL-safe, padding optional), or a whole data: URI; spaces and line breaks are ignored.' },
    description: 'Decode Base64 back to UTF-8 text. Both the standard (+/) and URL-safe (-_) alphabets are read, padding is optional, and a pasted data: URI works too; Base64 of binary data (an image, a zip) is shown as hex, and Base64 to File saves it.', keywords: ['b64'] }),
  defineTool(url, { id: 'url-encode', name: 'URL Encoder', category: 'developer', preset: { direction: 'encode', plusAsSpace: false },
    paramDescriptions: { input: 'Text to percent-encode.' },
    description: 'Percent-encode text for use in a URL component.', keywords: ['percent', 'escape', 'query string'] }),
  defineTool(url, { id: 'url-decode', name: 'URL Decoder', category: 'developer', preset: { direction: 'decode' },
    paramDescriptions: { input: 'A percent-encoded string (%20, %C3%A9).' },
    description: 'Decode a percent-encoded string. A + is kept unless "plus as space" is on, for form data and query strings such as scope=openid+profile; a broken escape is named with its position.', keywords: ['percent', 'unescape', 'form data'] }),

  defineTool(hash, { id: 'hash-sha256', name: 'SHA-256 Hash Generator', category: 'security', preset: { algorithm: 'SHA-256' },
    description: 'Compute the SHA-256 digest of text, as hex.', keywords: ['checksum', 'digest'] }),
  defineTool(hash, { id: 'hash-sha512', name: 'SHA-512 Hash Generator', category: 'security', preset: { algorithm: 'SHA-512' },
    description: 'Compute the SHA-512 digest of text, as hex.', keywords: ['checksum', 'digest'] }),
  defineTool(hash, { id: 'hash-sha1', name: 'SHA-1 Hash Generator', category: 'security', preset: { algorithm: 'SHA-1' },
    description: 'Compute the SHA-1 digest of text, as hex. For checksums only; SHA-1 is not collision-resistant.', keywords: ['checksum', 'digest', 'git'] }),
  defineTool(jwt, { id: 'jwt-decode', name: 'JWT Decoder', category: 'security',
    description: 'Decode a JWT header and payload and read its dates; warns when a date looks like milliseconds instead of seconds. An encrypted JWE (five parts) shows its header only. Does not verify the signature.', keywords: ['token', 'bearer', 'claims'] }),
  defineTool(password, { id: 'password-generate', name: 'Password Generator', category: 'security',
    description: 'Generate cryptographically random passwords from letters, digits and (optionally) the symbols !@#$%^&*-_=+?. Every password has at least one lowercase letter, capital, digit and, when symbols are on, symbol (drawn uniformly among the passwords that do); the entropy in bits is shown with them.', keywords: ['random', 'secret'] }),
  defineTool(uuid, { id: 'uuid-generate', name: 'UUID Generator', category: 'security',
    description: 'Generate random version 4 UUIDs.', keywords: ['guid', 'random', 'id'] }),

  defineTool(textStats, { id: 'text-stats', name: 'Word and Character Counter', category: 'text',
    description: 'Count characters (as you see them: an emoji or flag is one), words, lines and UTF-8 bytes exactly; the data also gives Unicode code points.', keywords: ['word count', 'length', 'character count'] }),
  defineTool(textCase, { id: 'case-convert', name: 'Case Converter', category: 'text',
    description: 'Convert text between lower, upper, title, camel, pascal, snake, kebab and constant case.', keywords: ['camelCase', 'snake_case', 'rename'] }),
  defineTool(textCase, { id: 'slugify', name: 'Slug Generator', category: 'text', preset: { to: 'kebab' },
    description: 'Turn a title into a URL-friendly slug such as my-blog-post: lower-case words joined by hyphens. Accents are dropped (café becomes cafe) and letters such as ß and ø are spelled out (ss, o); Japanese, Indic and Korean text is kept as written.', keywords: ['url', 'kebab', 'permalink'] }),
  defineTool(textDiff, { id: 'text-diff', name: 'Text Diff Checker', category: 'text',
    description: 'Line-by-line diff of two texts, with added and removed counts.', keywords: ['compare', 'changes'] }),

  defineTool(timestamp, { id: 'timestamp-convert', name: 'Unix Timestamp Converter', category: 'utilities',
    description: 'Convert between Unix timestamps and ISO 8601 dates, or get the current time. A number of 12 or more digits is read as milliseconds, a shorter one as seconds, and the result says which; a date or time with no time zone is read as UTC.', keywords: ['epoch', 'unix', 'date', 'now'] }),
];
