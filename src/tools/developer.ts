import { defineTool, type Tool } from '../registry.ts';
import { chmod } from '../engines/developer/chmod.ts';
import { codec, unicodeInspect } from '../engines/developer/codec.ts';
import { jwtSign, multiHash, nanoid } from '../engines/developer/crypto.ts';
import { cron } from '../engines/developer/cron.ts';
import { dockerRunToCompose } from '../engines/developer/docker.ts';
import { cssFormat } from '../engines/developer/css.ts';
import { branchName, conventionalCommit, githubUrl, gitignoreEngine, semverBump, semverCompare, semverParse, semverSort } from '../engines/developer/git-tools.ts';
import { htmlEntities } from '../engines/developer/html-entities.ts';
import { htmlMinify } from '../engines/developer/html.ts';
import { curlConvert, httpSnippet } from '../engines/developer/http-snippets.ts';
import { cidrSplit, ipConvert, ipv6, rangeToCidr, subnet } from '../engines/developer/network.ts';
import { ipGeolocation } from '../engines/developer/ip-geo.ts';
import { reference } from '../engines/developer/reference.ts';
import { regexEscape, regexExtract, regexSplit, regexTest } from '../engines/developer/regex.ts';
import { queryBuild, urlClean, urlParse, utmBuild } from '../engines/developer/url-tools.ts';
import { userAgent } from '../engines/developer/user-agent.ts';

const SNIPPET_NOTE = 'Headers and body are written exactly as given; defaults each client adds on its own (User-Agent, Accept) are not reproduced.';

export const developerTools: Tool[] = [
  // Encodings
  defineTool(codec, { id: 'hex-encoder', name: 'Hex Encoder', category: 'developer', preset: { codec: 'hex', direction: 'encode' },
    description: 'Encode text as the lowercase hexadecimal of its UTF-8 bytes.', keywords: ['hexadecimal', 'bytes'] }),
  defineTool(codec, { id: 'hex-decoder', name: 'Hex Decoder', category: 'developer', preset: { codec: 'hex', direction: 'decode' },
    description: 'Decode hexadecimal bytes back to UTF-8 text: plain, spaced, grouped as xxd prints them (4869 210a), colon-separated, 0x- or \\x-prefixed, or a whole xxd or hexdump -C dump (offsets and the text column are left out). A lone digit such as the 6 in "48 6" is refused, as it is more likely a dropped digit than a byte (0x6 is read as 06). Bytes that are not UTF-8 are shown as Latin-1, with a note.', keywords: ['hexadecimal', 'bytes'] }),
  defineTool(codec, { id: 'binary-converter', name: 'Text to Binary', category: 'developer', preset: { codec: 'binary' },
    description: 'Convert text to space-separated 8-bit binary of its UTF-8 bytes, or decode such binary (0b prefixes allowed) back to text.', keywords: ['bits', 'base 2'] }),
  defineTool(codec, { id: 'ascii-converter', name: 'Text to ASCII Codes', category: 'developer', preset: { codec: 'decimal' },
    description: 'Convert text to space-separated decimal byte values (ASCII codes; UTF-8 bytes for other characters, so é is 195 169), or decode them back to text. Codes that do not form UTF-8, such as 233 for é, are read as Latin-1 (ISO-8859-1), with a note.', keywords: ['char code', 'decimal'] }),
  defineTool(codec, { id: 'octal-converter', name: 'Text to Octal', category: 'developer', preset: { codec: 'octal' },
    description: 'Convert text to space-separated three-digit octal of its UTF-8 bytes, or decode such octal (also written as \\110 escapes or with a leading 0) back to text.', keywords: ['base 8'] }),
  defineTool(codec, { id: 'unicode-converter', name: 'Unicode Escape', category: 'developer', preset: { codec: 'unicode-escape' },
    description: 'Escape non-ASCII and control characters as \\uXXXX (UTF-16 units, backslash doubled) for JavaScript, JSON or Java source, or decode the escapes of a JavaScript or JSON string (\\uXXXX, \\u{...}, \\xHH, \\n, \\t, \\", \\\\ and the like) back to text.', keywords: ['\\u', 'escape sequence', 'unescape'] }),
  defineTool(codec, { id: 'code-point-converter', name: 'Unicode Code Points', category: 'developer', preset: { codec: 'codepoints' },
    description: 'List the Unicode code points of text as U+XXXX, or turn U+XXXX notation back into text.', keywords: ['U+', 'codepoint'] }),
  defineTool(codec, { id: 'base32-encoder', name: 'Base32 Encoder and Decoder', category: 'developer', preset: { codec: 'base32' },
    description: 'Encode text as RFC 4648 Base32 (A-Z, 2-7, padded), or decode Base32 back to UTF-8 text; spaces and dashes between groups are ignored, and bytes that are not text, such as an authenticator (TOTP) secret, are shown as hex.', keywords: ['rfc 4648', 'totp secret'] }),
  defineTool(codec, { id: 'rot13', name: 'ROT13 Encoder and Decoder', category: 'developer', preset: { codec: 'rot13', direction: 'encode' },
    description: 'Rotate the letters A-Z and a-z by 13 places; applying it twice returns the original text.', keywords: ['caesar', 'cipher'] }),
  defineTool(codec, { id: 'morse-code', name: 'Morse Code Translator', category: 'developer', preset: { codec: 'morse' },
    description: 'Translate text to International Morse code (ITU-R M.1677-1; letters separated by spaces, words by " / "), or decode Morse back to uppercase text.', keywords: ['dots', 'dashes', 'cw'] }),
  defineTool(unicodeInspect, { id: 'unicode-inspector', name: 'Unicode Inspector', category: 'developer',
    description: 'Describe each character of a text in a table: code point, general category, UTF-8 bytes, UTF-16 units, HTML numeric reference, and the Unicode name of control, space and invisible format characters; useful for finding invisible characters.', keywords: ['codepoint', 'utf-8', 'invisible', 'zero width'] }),
  defineTool(htmlEntities, { id: 'html-entities', name: 'HTML Entity Encoder', category: 'developer', preset: { direction: 'encode' },
    paramDescriptions: { input: 'Text to escape for HTML.' },
    description: 'Escape & < > " and \' for safe use in HTML text and attribute values, optionally writing non-ASCII characters as character references.', keywords: ['escape', 'entity', '&amp;', 'xss'] }),
  defineTool(htmlEntities, { id: 'html-decode', name: 'HTML Entity Decoder', category: 'developer', preset: { direction: 'decode', nonAscii: 'keep' },
    paramDescriptions: { input: 'HTML text whose character references should be decoded.' },
    description: 'Decode HTML character references: decimal and hex ones, and every HTML5 name (&amp; &nbsp; &eacute; &check; &lbrace; ...). Only references ending in ";" are decoded; unknown names are left as they are and listed in a note.', keywords: ['unescape', 'entity', '&amp;'] }),

  // Hashes, ids, tokens
  defineTool(multiHash, { id: 'hash-generator', name: 'Hash Generator', category: 'developer', preset: {},
    description: 'Compute MD5, SHA-1, SHA-256, SHA-384 and SHA-512 digests of text (UTF-8 bytes) as lowercase hex, all at once, or one algorithm, including SHA-3, Keccak-256 and RIPEMD-160.', keywords: ['checksum', 'digest', 'md5', 'sha', 'sha3', 'keccak', 'ripemd160'] }),
  defineTool(multiHash, { id: 'hash-md5', name: 'MD5 Hash Generator', category: 'security', preset: { algorithm: 'MD5' },
    description: 'Compute the MD5 digest of text, as hex. For checksums and legacy systems only; MD5 is broken for security use.', keywords: ['checksum', 'digest'] }),
  defineTool(nanoid, { id: 'nanoid-generator', name: 'Nano ID Generator', category: 'developer',
    description: 'Generate cryptographically random URL-safe IDs (21 characters from A-Z a-z 0-9 _ - by default) with a chosen length and alphabet.', keywords: ['random', 'id', 'short id'] }),
  defineTool(jwtSign, { id: 'jwt-generator', name: 'JWT Generator', category: 'developer',
    description: 'Create a signed JSON Web Token from a JSON payload and a secret using HMAC (HS256, HS384 or HS512), and return the compact token.', keywords: ['token', 'hmac', 'hs256', 'bearer', 'sign'] }),

  // Time
  defineTool(cron, { id: 'cron-helper', name: 'Cron Expression Explainer', category: 'developer',
    description: 'Validate a five-field cron expression (or build one from a schedule in words such as "every 15 minutes" or "weekdays at 9am"), explain it in words, expand every field, and list its next run times in UTC (Vixie rule: when day-of-month and day-of-week are both restricted, either one matches).', keywords: ['crontab', 'schedule', 'next run'] }),

  // HTTP and the web
  defineTool(reference, { id: 'http-status', name: 'HTTP Status Lookup', category: 'developer', preset: { set: 'http-status' },
    description: 'Look up HTTP status codes from the IANA registry by code (404), class (4xx) or words, returning code, reason phrase and meaning.', keywords: ['status code', '404', '500', 'response'] }),
  defineTool(reference, { id: 'mime-lookup', name: 'MIME Type Lookup', category: 'developer', preset: { set: 'mime' },
    description: 'Find the media type for a file extension or filename, or the extensions for a media type, from a table of common web types.', keywords: ['content-type', 'media type', 'extension'] }),
  defineTool(reference, { id: 'http-headers-reference', name: 'HTTP Headers Reference', category: 'developer', preset: { set: 'http-headers' },
    description: 'Look up common HTTP headers by name or topic, returning whether each is a request or response header and what it does.', keywords: ['header', 'cors', 'cache-control'] }),
  defineTool(userAgent, { id: 'user-agent', name: 'User-Agent Parser', category: 'developer',
    description: 'Parse a User-Agent string into browser, rendering engine, operating system, device type and bot name. Reports what the string claims: Windows 10 and 11 are indistinguishable, and iPadOS in desktop mode reports macOS.', keywords: ['ua', 'browser detection', 'bot'] }),
  defineTool(urlParse, { id: 'url-parser', name: 'URL Parser', category: 'developer', preset: { part: 'url' },
    description: 'Split a URL into protocol, credentials, host, port, path segments, decoded query parameters and fragment, as the WHATWG URL standard parses it.', keywords: ['hostname', 'query', 'components'] }),
  defineTool(urlParse, { id: 'query-string-parser', name: 'Query String Parser', category: 'developer', preset: { part: 'query' },
    description: 'Decode a query string (or the query of a URL) into key/value pairs, keeping repeated keys and treating + as a space.', keywords: ['search params', 'querystring'] }),
  defineTool(queryBuild, { id: 'query-string-builder', name: 'Query String Builder', category: 'developer',
    description: 'Build a percent-encoded query string from key=value lines (spaces become %20), optionally appended to a URL.', keywords: ['search params', 'querystring', 'encode'] }),
  defineTool(urlClean, { id: 'url-cleaner', name: 'URL Cleaner', category: 'developer', preset: { scope: 'tracking' },
    description: 'Remove tracking parameters (utm_*, fbclid, gclid, msclkid and similar) from a URL, leaving every other parameter untouched, and list what was removed.', keywords: ['tracking', 'strip', 'fbclid', 'privacy'] }),
  defineTool(urlClean, { id: 'utm-cleaner', name: 'UTM Cleaner', category: 'developer', preset: { scope: 'utm' },
    description: 'Remove only the utm_* campaign parameters from a URL, leaving every other parameter untouched.', keywords: ['utm', 'strip', 'campaign'] }),
  defineTool(utmBuild, { id: 'utm-builder', name: 'UTM Link Builder', category: 'developer',
    description: 'Add utm_source, utm_medium, utm_campaign, utm_term, utm_content and utm_id to a URL, replacing any existing values and keeping the rest of the query.', keywords: ['campaign', 'analytics', 'tracking link'] }),

  // Containers
  defineTool(dockerRunToCompose, { id: 'docker-run-to-compose', name: 'docker run to Compose', category: 'developer',
    description: 'Convert one or more docker run commands into a compose.yaml service each: ports, volumes and --mount, environment, env files, restart, networks, entrypoint, command, health checks, limits and more. Options Compose cannot express are listed as comments; nothing is guessed.',
    keywords: ['docker compose', 'composerize', 'docker-compose.yml', 'compose file', 'container'] }),

  // Request snippets
  defineTool(curlConvert, { id: 'curl-converter', name: 'cURL Converter', category: 'developer',
    description: `Convert a curl command into fetch() or axios JavaScript, an HTTPie command, a normalised curl command, or a JSON description of the request. Unsupported curl options are rejected by name rather than guessed. ${SNIPPET_NOTE}`, keywords: ['curl to fetch', 'curl to axios', 'parse curl'] }),
  defineTool(httpSnippet, { id: 'curl-generator', name: 'cURL Command Generator', category: 'developer', preset: { target: 'curl' },
    description: `Write a shell-quoted curl command for an HTTP request given its URL, method, headers and body. ${SNIPPET_NOTE}`, keywords: ['curl', 'command line', 'request'] }),
  defineTool(httpSnippet, { id: 'fetch-generator', name: 'fetch() Code Generator', category: 'developer', preset: { target: 'fetch' },
    description: `Write a JavaScript fetch() call for an HTTP request given its URL, method, headers and body. ${SNIPPET_NOTE}`, keywords: ['javascript', 'fetch api', 'request'] }),
  defineTool(httpSnippet, { id: 'axios-generator', name: 'Axios Code Generator', category: 'developer', preset: { target: 'axios' },
    description: `Write a JavaScript axios() call for an HTTP request given its URL, method, headers and body. ${SNIPPET_NOTE}`, keywords: ['javascript', 'axios', 'request'] }),
  defineTool(httpSnippet, { id: 'httpie-generator', name: 'HTTPie Command Generator', category: 'developer', preset: { target: 'httpie' },
    description: `Write a shell-quoted HTTPie (http) command for an HTTP request given its URL, method, headers and body (sent with --raw, HTTPie 2.5 or later). ${SNIPPET_NOTE}`, keywords: ['httpie', 'command line', 'request'] }),

  // Reference tables
  defineTool(reference, { id: 'git-commands', name: 'Git Command Reference', category: 'developer', preset: { set: 'git' },
    description: 'Find the git command for a task (undo a commit, delete a branch, stash changes) from a reference of everyday commands.', keywords: ['git', 'cheat sheet', 'how to'] }),
  defineTool(reference, { id: 'ascii-table', name: 'ASCII Table', category: 'developer', preset: { set: 'ascii' },
    description: 'Look up ASCII characters by character, decimal, hex or control name, returning decimal, hex, octal, binary and a description; empty input returns all 128.', keywords: ['char code', 'control characters'] }),
  defineTool(reference, { id: 'regex-library', name: 'Regex Pattern Library', category: 'developer', preset: { set: 'regex' },
    description: 'Find a ready-made JavaScript regular expression for a common format (email, UUID, IPv4, date, hex colour, slug ...), with an example and what it does not check.', keywords: ['regular expression', 'pattern', 'validation'] }),

  // Regular expressions
  defineTool(regexTest, { id: 'regex-tester', name: 'Regex Tester', category: 'developer',
    description: 'Run a JavaScript regular expression against text and return every match with its position, capture groups and named groups.', keywords: ['regular expression', 'regexp', 'match'] }),
  defineTool(regexExtract, { id: 'regex-match-extractor', name: 'Regex Match Extractor', category: 'developer',
    description: 'Extract every match of a JavaScript regular expression (or one capture group of each match) from text, one per line.', keywords: ['regular expression', 'find all', 'grep'] }),
  defineTool(regexSplit, { id: 'regex-splitter', name: 'Regex Splitter', category: 'developer',
    description: 'Split text wherever a JavaScript regular expression matches and return the pieces, one per line; captured groups are not included.', keywords: ['regular expression', 'split', 'tokenize'] }),
  defineTool(regexEscape, { id: 'regex-escape', name: 'Regex Escape', category: 'developer',
    description: 'Escape the characters that are special in a regular expression (\\ ^ $ . * + ? ( ) [ ] { } | /) so the text matches literally.', keywords: ['regular expression', 'literal', 'quote'] }),

  // Git and versions
  defineTool(gitignoreEngine, { id: 'gitignore-generator', name: '.gitignore Generator', category: 'developer',
    description: 'Build a .gitignore from named templates for languages, tools and operating systems (node, python, go, rust, macos, vscode ...), combined in the order given.', keywords: ['.gitignore', 'ignore file'] }),
  defineTool(conventionalCommit, { id: 'conventional-commit', name: 'Conventional Commit Builder', category: 'developer',
    description: 'Compose a commit message in Conventional Commits 1.0.0 form, type(scope)!: description with optional body, BREAKING CHANGE and footers, validating each part.', keywords: ['commit message', 'feat', 'fix', 'changelog'] }),
  defineTool(branchName, { id: 'git-branch-name', name: 'Git Branch Name', category: 'developer',
    description: 'Turn an issue title into a valid git branch name of the form type/ISSUE-lowercase-words, cut at a word boundary to a maximum length (only a first word longer than the room left is cut inside the word).', keywords: ['branch', 'slug', 'naming'] }),
  defineTool(semverParse, { id: 'semver-parser', name: 'SemVer Parser', category: 'developer',
    description: 'Validate a version against Semantic Versioning 2.0.0 and split it into major, minor, patch, prerelease identifiers and build metadata.', keywords: ['semantic version', 'validate'] }),
  defineTool(semverBump, { id: 'semver-calculator', name: 'SemVer Bump', category: 'developer',
    description: 'Compute the next version for a major, minor, patch or prerelease increment (the same rules as npm version), or list all of them.', keywords: ['semantic version', 'increment', 'next version', 'release'] }),
  defineTool(semverCompare, { id: 'semver-compare', name: 'SemVer Compare', category: 'developer',
    description: 'Compare two versions by Semantic Versioning 2.0.0 precedence (prereleases sort before the release, build metadata is ignored) and return <, = or >.', keywords: ['semantic version', 'newer', 'precedence'] }),
  defineTool(semverSort, { id: 'semver-sort', name: 'SemVer Sort', category: 'developer',
    description: 'Sort a list of versions by Semantic Versioning 2.0.0 precedence and report the lowest and highest.', keywords: ['semantic version', 'latest', 'order'] }),
  defineTool(githubUrl, { id: 'github-url-parser', name: 'GitHub URL Parser', category: 'developer',
    description: 'Extract owner, repository, ref, file path, line range, issue or pull request number from a GitHub URL (web, raw or SSH), with HTTPS and SSH clone URLs.', keywords: ['github', 'repo', 'clone url', 'permalink'] }),

  // Markup and styles
  defineTool(cssFormat, { id: 'css-formatter', name: 'CSS Formatter', category: 'developer', preset: { mode: 'format' },
    description: 'Pretty-print CSS with one declaration per line and consistent indentation, changing only whitespace; comments, values and custom properties are kept as written.', keywords: ['beautify', 'pretty print', 'stylesheet'] }),
  defineTool(cssFormat, { id: 'css-minifier', name: 'CSS Minifier', category: 'developer', preset: { mode: 'minify', indent: 0 },
    description: 'Minify CSS by removing comments (except /*! ... */), insignificant whitespace and the last semicolon of each block; values are never rewritten, so the result means exactly the same.', keywords: ['compress', 'stylesheet', 'shrink'] }),
  defineTool(htmlMinify, { id: 'html-minifier', name: 'HTML Minifier', category: 'developer',
    description: 'Minify HTML: remove comments, whitespace inside tags and whitespace-only gaps between block tags (one space stays beside inline tags), leaving script, style, pre and textarea content untouched; collapsing whitespace inside text is opt-in because CSS can make it significant.', keywords: ['compress', 'shrink', 'markup'] }),

  // Networks and permissions
  defineTool(subnet, { id: 'subnet-calculator', name: 'Subnet Calculator', category: 'developer',
    description: 'Compute network, broadcast, netmask, wildcard, host range and host count for an IPv4 address with a CIDR prefix or netmask (usable hosts = 2^(32-prefix) - 2; /31 and /32 use every address, per RFC 3021).', keywords: ['cidr', 'netmask', 'ipv4', 'network'] }),
  defineTool(cidrSplit, { id: 'cidr-splitter', name: 'CIDR Splitter', category: 'developer',
    description: 'Split an IPv4 network into equal subnets of a longer prefix and list them in CIDR notation.', keywords: ['subnetting', 'vlsm', 'ipv4'] }),
  defineTool(rangeToCidr, { id: 'ip-range-to-cidr', name: 'IP Range to CIDR', category: 'developer',
    description: 'Cover an inclusive IPv4 address range with the smallest list of CIDR blocks that matches it exactly.', keywords: ['cidr', 'aggregate', 'firewall'] }),
  defineTool(ipv6, { id: 'ipv6-calculator', name: 'IPv6 Address Calculator', category: 'developer',
    description: 'Validate an IPv6 address and return its RFC 5952 compressed form, full expanded form, address type and reverse-DNS name, plus network, first and last address and size when a prefix is given.', keywords: ['ipv6', 'expand', 'compress', 'prefix'] }),
  defineTool(ipConvert, { id: 'ip-converter', name: 'IP Address Converter', category: 'developer',
    description: 'Convert an IPv4 address between dotted decimal, 32-bit integer, hex, binary and octal, with its IPv4-mapped IPv6 form and reverse-DNS name.', keywords: ['ipv4', 'integer', 'inet_aton', 'long'] }),
  defineTool(ipGeolocation, { id: 'ip-geolocation-offline', name: 'IP Geolocation (Offline)', category: 'developer',
    description: 'Find the country, or the city, of IPv4 and IPv6 addresses in the DB-IP Lite database, looked up on your device: the addresses are never sent anywhere.',
    keywords: ['ip lookup', 'ip location', 'geoip', 'ip to country', 'ip to city', 'where is this ip', 'db-ip', 'ip geolocation'] }),
  defineTool(chmod, { id: 'chmod-calculator', name: 'chmod Calculator', category: 'developer', preset: { mode: 'permissions' },
    paramDescriptions: { input: 'A mode as octal (755, 0644, 4755) or as an ls-style string (rwxr-xr-x, or -rwxr-xr-x with the file-type character; a trailing @, + or . from ls -l is ignored).' },
    description: 'Convert Unix file permissions between octal (755) and symbolic (rwxr-xr-x) form, including setuid, setgid and sticky bits, and explain who may read, write and execute.', keywords: ['permissions', 'unix', 'octal', 'rwx'] }),
];
