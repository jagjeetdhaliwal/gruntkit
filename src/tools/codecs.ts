import { defineTool, type Tool } from '../registry.ts';
import { base45, base58, base85 } from '../engines/developer/basen.ts';
import { stringEscape } from '../engines/developer/escape.ts';
import { punycode } from '../engines/developer/punycode.ts';
import { quotedPrintable } from '../engines/developer/quoted-printable.ts';

export const codecsTools: Tool[] = [
  defineTool(base58, { id: 'base58-encoder', name: 'Base58 Encoder and Decoder', category: 'developer',
    description: 'Encode text or hex bytes as Base58 with the Bitcoin alphabet (no 0, O, I or l), or decode it; optional Base58Check adds and verifies the 4-byte double-SHA-256 checksum of addresses.',
    keywords: ['bitcoin address', 'base58check', 'ipfs', 'wif'] }),
  defineTool(base85, { id: 'base85-encoder', name: 'Base85 and Ascii85 Encoder and Decoder', category: 'developer',
    description: 'Encode bytes as Adobe Ascii85 (as in PDF and PostScript streams, with optional <~ ~>) or ZeroMQ Z85, or decode them back to text or hex.',
    keywords: ['ascii85', 'z85', 'pdf stream', 'btoa'] }),
  defineTool(base45, { id: 'base45-encoder', name: 'Base45 Encoder and Decoder', category: 'developer',
    description: 'Encode bytes as RFC 9285 Base45, the QR-code-friendly alphabet of EU digital COVID certificates, or decode Base45 (with or without the "HC1:" prefix) to text or hex.',
    keywords: ['rfc 9285', 'qr code', 'hc1', 'health certificate'] }),
  defineTool(quotedPrintable, { id: 'quoted-printable', name: 'Quoted-Printable Encoder and Decoder', category: 'developer',
    description: 'Encode text as MIME quoted-printable (RFC 2045: =XX escapes, soft line breaks at 76 characters), or decode it, including =?UTF-8?Q?...?= and ?B? header words.',
    keywords: ['qp', '=C3=A9', 'email encoding', 'mime', 'encoded word'] }),
  defineTool(punycode, { id: 'punycode-converter', name: 'Punycode Converter', category: 'developer',
    description: 'Convert internationalised domain names to their xn-- ASCII form and back (RFC 3492 Punycode, with the same UTS #46 mapping browsers use), one domain, email address or URL per line; in a URL only the host changes.',
    keywords: ['idn', 'xn--', 'internationalized domain', 'unicode domain'] }),
  defineTool(stringEscape, { id: 'string-escape', name: 'String Escape for Code', category: 'developer',
    description: 'Escape text as a string literal for JavaScript, Java, C, C#, Python or Go, quote it for a POSIX shell, or escape it for SQL; or read such a literal back to plain text.',
    keywords: ['escape string', 'unescape', 'backslash', 'string literal', 'java escape', 'c escape', 'python escape'] }),
];
