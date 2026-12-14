import { ToolError, type Engine } from '../../registry.ts';
import { displayWidth } from '../text/shared.ts';

type Row = Record<string, string>;
interface Table { columns: string[]; rows: Row[] }

const table = (columns: string[], source: string): Table => ({
  columns,
  rows: source.trim().split('\n').map((line) => {
    const cells = line.split(' | ');
    if (cells.length !== columns.length) throw new Error(`reference row has ${cells.length} cells, expected ${columns.length}: ${line}`);
    return Object.fromEntries(columns.map((column, i) => [column, cells[i]!]));
  }),
});

const HTTP_STATUS = table(['code', 'phrase', 'meaning'], `
100 | Continue | The request headers were accepted; the client should send the body.
101 | Switching Protocols | The server is switching to the protocol named in the Upgrade header.
102 | Processing | WebDAV: the request was received and is still being processed.
103 | Early Hints | Preliminary headers (usually Link preloads) sent before the final response.
200 | OK | The request succeeded.
201 | Created | The request succeeded and a new resource was created; Location usually points to it.
202 | Accepted | The request was accepted for processing that has not finished.
203 | Non-Authoritative Information | The response was modified by a transforming proxy.
204 | No Content | The request succeeded and there is no body to return.
205 | Reset Content | The request succeeded; the client should reset the document view.
206 | Partial Content | The body holds the byte ranges asked for with the Range header.
207 | Multi-Status | WebDAV: the body reports a separate status for each of several resources.
208 | Already Reported | WebDAV: the members of a binding were already listed earlier in the response.
226 | IM Used | The response is the result of instance manipulations applied to the resource.
300 | Multiple Choices | Several representations exist; the client should choose one.
301 | Moved Permanently | The resource has a new permanent URI; clients may change the method to GET.
302 | Found | The resource is temporarily at another URI; clients may change the method to GET.
303 | See Other | Fetch the result with GET at the URI in Location.
304 | Not Modified | The cached copy is still valid; no body is sent.
305 | Use Proxy | Deprecated: the resource must be accessed through a proxy.
307 | Temporary Redirect | The resource is temporarily at another URI; method and body must not change.
308 | Permanent Redirect | The resource has a new permanent URI; method and body must not change.
400 | Bad Request | The server cannot process the request because of a client error such as malformed syntax.
401 | Unauthorized | Authentication is missing or failed; WWW-Authenticate says how to authenticate.
402 | Payment Required | Reserved for future use; some APIs use it for billing limits.
403 | Forbidden | The server understood the request and refuses to authorise it.
404 | Not Found | No resource exists at this URI.
405 | Method Not Allowed | The method is not supported for this resource; Allow lists the ones that are.
406 | Not Acceptable | No representation matches the Accept headers of the request.
407 | Proxy Authentication Required | The client must authenticate with the proxy first.
408 | Request Timeout | The server gave up waiting for the client to send the request.
409 | Conflict | The request conflicts with the current state of the resource.
410 | Gone | The resource was removed permanently and has no forwarding address.
411 | Length Required | The request must include a Content-Length header.
412 | Precondition Failed | A condition in headers such as If-Match evaluated to false.
413 | Content Too Large | The request body is larger than the server will process.
414 | URI Too Long | The request URI is longer than the server will interpret.
415 | Unsupported Media Type | The request body's format is not supported for this resource.
416 | Range Not Satisfiable | The requested byte range lies outside the resource.
417 | Expectation Failed | The expectation in the Expect header could not be met.
418 | I'm a teapot | An April Fools' joke from RFC 2324; the code is reserved and unused.
421 | Misdirected Request | The request reached a server that cannot produce a response for this authority.
422 | Unprocessable Content | The body is well-formed but its instructions could not be followed.
423 | Locked | WebDAV: the resource is locked.
424 | Failed Dependency | WebDAV: the request failed because an earlier request it depends on failed.
425 | Too Early | The server will not risk processing a request that might be replayed.
426 | Upgrade Required | The client must switch to the protocol named in the Upgrade header.
428 | Precondition Required | The server requires the request to be conditional.
429 | Too Many Requests | The client is rate limited; Retry-After may say when to try again.
431 | Request Header Fields Too Large | The header fields are too large for the server to process.
451 | Unavailable For Legal Reasons | Access is denied because of a legal demand.
500 | Internal Server Error | The server hit an unexpected condition.
501 | Not Implemented | The server does not support the functionality the request needs.
502 | Bad Gateway | A gateway or proxy received an invalid response from the upstream server.
503 | Service Unavailable | The server is overloaded or down for maintenance; Retry-After may apply.
504 | Gateway Timeout | A gateway or proxy did not get a response from the upstream server in time.
505 | HTTP Version Not Supported | The server does not support the HTTP version of the request.
506 | Variant Also Negotiates | Content negotiation for the resource is configured in a circular way.
507 | Insufficient Storage | WebDAV: the server cannot store the representation needed to finish the request.
508 | Loop Detected | WebDAV: the server found an infinite loop while processing the request.
510 | Not Extended | Obsolete: further extensions to the request are required.
511 | Network Authentication Required | The client must authenticate to gain network access, as with a captive portal.
`);

const MIME = table(['extension', 'type'], `
html | text/html
htm | text/html
css | text/css
js | text/javascript
mjs | text/javascript
txt | text/plain
csv | text/csv
tsv | text/tab-separated-values
md | text/markdown
ics | text/calendar
vcf | text/vcard
eml | message/rfc822
vtt | text/vtt
json | application/json
jsonld | application/ld+json
webmanifest | application/manifest+json
xml | application/xml
xhtml | application/xhtml+xml
atom | application/atom+xml
rss | application/rss+xml
yaml | application/yaml
yml | application/yaml
toml | application/toml
sql | application/sql
rtf | application/rtf
pdf | application/pdf
zip | application/zip
gz | application/gzip
tar | application/x-tar
bz2 | application/x-bzip2
tgz | application/gzip
xz | application/x-xz
zst | application/zstd
7z | application/x-7z-compressed
rar | application/vnd.rar
jar | application/java-archive
wasm | application/wasm
bin | application/octet-stream
epub | application/epub+zip
doc | application/msword
docx | application/vnd.openxmlformats-officedocument.wordprocessingml.document
xls | application/vnd.ms-excel
xlsx | application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
ppt | application/vnd.ms-powerpoint
pptx | application/vnd.openxmlformats-officedocument.presentationml.presentation
odt | application/vnd.oasis.opendocument.text
ods | application/vnd.oasis.opendocument.spreadsheet
odp | application/vnd.oasis.opendocument.presentation
apk | application/vnd.android.package-archive
deb | application/vnd.debian.binary-package
exe | application/vnd.microsoft.portable-executable
dmg | application/x-apple-diskimage
iso | application/x-iso9660-image
ogx | application/ogg
m3u8 | application/vnd.apple.mpegurl
mpd | application/dash+xml
eot | application/vnd.ms-fontobject
png | image/png
apng | image/apng
jpg | image/jpeg
jpeg | image/jpeg
gif | image/gif
webp | image/webp
avif | image/avif
jxl | image/jxl
svg | image/svg+xml
ico | image/vnd.microsoft.icon
bmp | image/bmp
tif | image/tiff
tiff | image/tiff
heic | image/heic
heif | image/heif
psd | image/vnd.adobe.photoshop
mp3 | audio/mpeg
wav | audio/wav
oga | audio/ogg
flac | audio/flac
aac | audio/aac
m4a | audio/mp4
weba | audio/webm
mid | audio/midi
ogg | audio/ogg
opus | audio/ogg
mka | audio/x-matroska
midi | audio/midi
mp4 | video/mp4
webm | video/webm
ogv | video/ogg
mov | video/quicktime
avi | video/x-msvideo
mpeg | video/mpeg
3gp | video/3gpp
mpg | video/mpeg
mkv | video/x-matroska
ts | video/mp2t
m2ts | video/mp2t
woff | font/woff
woff2 | font/woff2
ttf | font/ttf
otf | font/otf
gltf | model/gltf+json
glb | model/gltf-binary
`);

const HTTP_HEADERS = table(['header', 'direction', 'purpose'], `
Accept | request | Media types the client can handle, with optional q weights.
Accept-Encoding | request | Content codings the client accepts, such as gzip or br.
Accept-Language | request | Natural languages the client prefers.
Accept-Ranges | response | Whether the server supports range requests (bytes or none).
Access-Control-Allow-Credentials | response | CORS: whether the response may be exposed when credentials were sent.
Access-Control-Allow-Headers | response | CORS: request headers allowed in the actual request (preflight answer).
Access-Control-Allow-Methods | response | CORS: methods allowed in the actual request (preflight answer).
Access-Control-Allow-Origin | response | CORS: the origin allowed to read the response, or *.
Access-Control-Expose-Headers | response | CORS: response headers scripts may read.
Access-Control-Max-Age | response | CORS: seconds a preflight result may be cached.
Access-Control-Request-Headers | request | CORS preflight: headers the actual request will send.
Access-Control-Request-Method | request | CORS preflight: method the actual request will use.
Age | response | Seconds the response has spent in a cache.
Alt-Svc | response | Other protocols, hosts or ports serving the same resource, such as h3=":443" to offer HTTP/3.
Allow | response | Methods the resource supports; required with 405.
Authorization | request | Credentials for the server, as a scheme and value (Basic, Bearer, ...).
Cache-Control | both | Caching directives such as no-store, no-cache, max-age and private.
Clear-Site-Data | response | Tells the browser to clear cookies, storage or cache for the site, for example on logout.
Connection | both | Options for the current connection, such as keep-alive or close (HTTP/1.x only).
Content-Disposition | response | Whether to show the body inline or download it, and under which filename.
Content-Encoding | both | Codings applied to the body, such as gzip.
Content-Language | both | Natural language of the intended audience.
Content-Length | both | Size of the body in bytes.
Content-Location | response | An alternative URI for the returned representation.
Content-Range | response | Which part of the full resource a partial body covers.
Content-Security-Policy | response | Restricts where the page may load scripts, styles and other resources from.
Content-Security-Policy-Report-Only | response | A CSP that is only reported, not enforced, for testing a policy before switching it on.
Content-Type | both | Media type of the body, with optional charset or boundary.
Cookie | request | Cookies previously set by the server, as name=value pairs separated by "; ".
Cross-Origin-Embedder-Policy | response | COEP: require-corp stops the page loading cross-origin resources that do not opt in (needed for cross-origin isolation).
Cross-Origin-Opener-Policy | response | COOP: same-origin puts the page in its own browsing context group, away from cross-origin popups and openers.
Cross-Origin-Resource-Policy | response | CORP: which origins may embed this resource (same-site, same-origin or cross-origin).
Date | both | When the message was generated.
ETag | response | An identifier for this version of the resource, used for conditional requests.
Expect | request | Expectations the server must meet; in practice only 100-continue.
Expires | response | Date after which the response is stale; Cache-Control max-age overrides it.
Forwarded | request | Standard form of the client and proxy details added by intermediaries.
Host | request | Host and port of the server the request is for; required in HTTP/1.1.
Keep-Alive | both | Timeout and maximum requests for a persistent connection (HTTP/1.x only, with Connection: keep-alive).
If-Match | request | Apply the request only if the resource matches one of these ETags.
If-Modified-Since | request | Return the resource only if it changed after this date, otherwise 304.
If-None-Match | request | Apply the request only if the resource matches none of these ETags, otherwise 304 or 412.
If-Range | request | Send the requested range only if the validator still matches, otherwise the whole resource.
If-Unmodified-Since | request | Apply the request only if the resource has not changed since this date.
Last-Modified | response | When the resource last changed.
Link | response | Typed links to other resources, such as rel=preload or rel=next.
Location | response | URI to redirect to, or of a newly created resource.
Origin | request | Scheme, host and port that started the request; sent with CORS and most non-GET requests.
Permissions-Policy | response | Enables or disables browser features for the document and its frames.
Pragma | both | HTTP/1.0 caching header; no-cache is its only common value.
Proxy-Authenticate | response | Authentication scheme a proxy requires; sent with 407.
Proxy-Authorization | request | Credentials for a proxy.
Range | request | The part of the resource to return, for example bytes=0-499.
Referer | request | Address of the page that made the request.
Referrer-Policy | response | How much referrer information to send with requests from this page.
Retry-After | response | How long to wait before retrying, in seconds or as a date; used with 429, 503 and redirects.
Sec-Fetch-Dest | request | Fetch metadata: where the response will be used, such as document, image or script.
Sec-Fetch-Mode | request | Fetch metadata: the request mode, such as navigate, cors, no-cors or same-origin.
Sec-Fetch-Site | request | Fetch metadata: how the requesting site relates to the target (same-origin, same-site, cross-site or none).
Sec-Fetch-User | request | Fetch metadata: ?1 when the navigation was started by the user.
Server | response | Software the origin server runs.
Set-Cookie | response | Sets a cookie, with attributes such as Path, Max-Age, Secure, HttpOnly and SameSite.
Strict-Transport-Security | response | Tells browsers to use HTTPS only for this host for max-age seconds (HSTS).
TE | request | Transfer codings the client accepts; trailers is the only value allowed in HTTP/2.
Trailer | both | Names of the fields sent after a chunked body.
Transfer-Encoding | both | Codings applied to transfer the body, such as chunked (HTTP/1.1 only).
Upgrade | both | Protocol to switch the connection to, such as websocket (HTTP/1.1 only).
User-Agent | request | Software making the request.
Vary | response | Request headers that affect which response a cache may reuse.
Via | both | Proxies the message passed through.
WWW-Authenticate | response | Authentication scheme the server requires; sent with 401.
X-Content-Type-Options | response | nosniff stops browsers from guessing a different media type.
X-Forwarded-For | request | De facto header listing the client and proxy IP addresses.
X-Forwarded-Host | request | De facto header with the Host the client originally asked for.
X-Forwarded-Proto | request | De facto header with the scheme (http or https) the client used.
X-Frame-Options | response | Whether the page may be framed (DENY or SAMEORIGIN); superseded by CSP frame-ancestors.
`);

const GIT = table(['task', 'command'], `
Create a repository in the current directory | git init
Clone a repository | git clone <url>
Show changed, staged and untracked files | git status
Stage a file | git add <path>
Stage every change, including deletions | git add -A
Stage parts of files interactively | git add -p
Commit staged changes | git commit -m "<message>"
Commit all changes to tracked files | git commit -am "<message>"
Change the last commit's message or add staged changes to it | git commit --amend
Squash the last few commits into one (mark them squash in the editor) | git rebase -i HEAD~<n>
Squash a branch's changes into one staged change on the current branch | git merge --squash <branch>
Show unstaged changes | git diff
Show staged changes | git diff --staged
Show the commit history | git log
Show history as one line per commit with the branch graph | git log --oneline --graph --all
Show one commit and its diff | git show <commit>
Show who last changed each line of a file | git blame <path>
List local branches | git branch
List local and remote-tracking branches | git branch -a
Create a branch and switch to it | git switch -c <branch>
Switch to an existing branch | git switch <branch>
Rename the current branch | git branch -m <new-name>
Delete a merged local branch | git branch -d <branch>
Delete a local branch even if unmerged | git branch -D <branch>
Delete a branch on the remote | git push origin --delete <branch>
Merge a branch into the current one | git merge <branch>
Abort a merge that has conflicts | git merge --abort
Replay the current branch on top of another | git rebase <branch>
Continue a rebase after resolving conflicts | git rebase --continue
Abort a rebase | git rebase --abort
Apply one commit from elsewhere onto the current branch | git cherry-pick <commit>
Discard unstaged changes to a file | git restore <path>
Unstage a file, keeping its changes | git restore --staged <path>
Undo the last commit, keeping its changes staged | git reset --soft HEAD~1
Undo the last commit, keeping its changes unstaged | git reset HEAD~1
Discard all uncommitted changes and move the branch to a commit | git reset --hard <commit>
Create a new commit that undoes an earlier one | git revert <commit>
Revert a merge commit, undoing what the merged branch brought in | git revert -m 1 <merge-commit>
Remove untracked files and directories | git clean -fd
Shelve uncommitted changes | git stash
Reapply the latest stash and drop it | git stash pop
List stashes | git stash list
List remotes with their URLs | git remote -v
Add a remote | git remote add <name> <url>
Change a remote's URL | git remote set-url <name> <url>
Download new commits without merging | git fetch
Fetch and delete remote-tracking branches that are gone | git fetch --prune
Fetch and integrate the upstream branch | git pull
Fetch and rebase local commits on the upstream branch | git pull --rebase
Upload the current branch | git push
Push a new branch and set its upstream | git push -u origin <branch>
Force-push only if the remote has not moved | git push --force-with-lease
Create an annotated tag | git tag -a <tag> -m "<message>"
Push all tags | git push --tags
Delete a local tag | git tag -d <tag>
Delete a tag on the remote | git push origin --delete refs/tags/<tag>
Clone a repository with its submodules | git clone --recurse-submodules <url>
Fetch and check out submodules after cloning or pulling | git submodule update --init --recursive
Show where HEAD and branches pointed before, to recover lost commits | git reflog
Find the commit that introduced a bug by binary search | git bisect start
Stop tracking a file but keep it on disk | git rm --cached <path>
Set your name for commits in every repository | git config --global user.name "<name>"
Set your email for commits in every repository | git config --global user.email "<email>"
`);

const CONTROL = 'NUL Null|SOH Start of Heading|STX Start of Text|ETX End of Text|EOT End of Transmission|ENQ Enquiry|ACK Acknowledge|BEL Bell|BS Backspace|HT Horizontal Tab|LF Line Feed|VT Vertical Tab|FF Form Feed|CR Carriage Return|SO Shift Out|SI Shift In|DLE Data Link Escape|DC1 Device Control 1|DC2 Device Control 2|DC3 Device Control 3|DC4 Device Control 4|NAK Negative Acknowledge|SYN Synchronous Idle|ETB End of Transmission Block|CAN Cancel|EM End of Medium|SUB Substitute|ESC Escape|FS File Separator|GS Group Separator|RS Record Separator|US Unit Separator'.split('|');

const ASCII: Table = {
  columns: ['dec', 'hex', 'oct', 'bin', 'char', 'description'],
  rows: Array.from({ length: 128 }, (_, code) => {
    const control = code < 32 ? CONTROL[code]! : code === 32 ? 'SP Space' : code === 127 ? 'DEL Delete' : '';
    const char = control ? control.slice(0, control.indexOf(' ')) : String.fromCharCode(code);
    const kind = control ? control.slice(control.indexOf(' ') + 1)
      : code >= 48 && code <= 57 ? 'Digit' : code >= 65 && code <= 90 ? 'Uppercase letter' : code >= 97 && code <= 122 ? 'Lowercase letter' : 'Punctuation or symbol';
    return {
      dec: String(code), hex: code.toString(16).toUpperCase().padStart(2, '0'), oct: code.toString(8).padStart(3, '0'),
      bin: code.toString(2).padStart(7, '0'), char, description: kind,
    };
  }),
};

// Each pattern is checked against its example in the test suite.
const REGEX = table(['name', 'pattern', 'example', 'note'], String.raw`
Integer | ^-?\d+$ | -42 | Optional minus sign, digits only.
Decimal number | ^-?\d+(?:\.\d+)?$ | 3.14 | No exponent and no thousands separators.
Hex colour | ^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$ | #1a2b3c | Three or six hex digits.
UUID | ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$ | 123e4567-e89b-42d3-a456-426614174000 | RFC 9562 versions 1-8, standard variant.
IPv4 address | ^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$ | 192.168.1.1 | Each octet 0-255, no leading zeros.
IPv6 address | ^(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?:(?::[0-9a-fA-F]{1,4}){1,7}|:))$ | 2001:db8::8a2e:370:7334 | Full and :: shortened forms; not embedded IPv4 (::ffff:1.2.3.4) or a %zone suffix.
Domain name | ^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ | www.example.co.uk | Dot-separated labels of up to 63 letters, digits and inner hyphens; ASCII only (write IDNs as xn--).
ISO 8601 date | ^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$ | 2025-01-31 | Checks the shape only, so 2025-02-31 also matches.
24-hour time | ^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$ | 23:59:59 | HH:MM with optional seconds.
Email address (loose) | ^[^\s@]+@[^\s@]+\.[^\s@]+$ | ada@example.com | One @ and a dot in the domain; not full RFC 5322 validation.
HTTP or HTTPS URL (loose) | ^https?:\/\/[^\s/$.?#][^\s]*$ | https://example.com/a?b=1 | Starts with http:// or https:// and has no whitespace.
URL slug | ^[a-z0-9]+(?:-[a-z0-9]+)*$ | my-first-post | Lowercase words joined by single hyphens.
Semantic version core | ^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$ | 1.12.0 | MAJOR.MINOR.PATCH without prerelease or build.
Hex string | ^(?:[0-9a-fA-F]{2})+$ | deadbeef | Whole bytes only.
Base64 | ^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$ | aGVsbG8= | Standard alphabet with padding; also matches the empty string.
MAC address | ^(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$ | 00:1A:2b:3C:4d:5E | Six bytes separated by colons or hyphens.
Username | ^[A-Za-z0-9_]{3,16}$ | ada_lovelace | Letters, digits and underscore, 3-16 characters.
E.164 phone number | ^\+[1-9]\d{1,14}$ | +14155552671 | Plus sign, country code, at most 15 digits.
US ZIP code | ^\d{5}(?:-\d{4})?$ | 94103-1234 | Five digits with optional ZIP+4.
Blank line | ^\s*$ |  | Empty or whitespace only; use with the m flag to find blank lines.
Leading or trailing whitespace | ^\s+|\s+$ |  padded | Use with g to trim both ends.
Repeated word | \b(\w+)\s+\1\b | the the | A word followed by itself.
HTML tag (loose) | <\/?[A-Za-z][^>]*> | <a href="x"> | Does not handle ">" inside attribute values.
`);

const SETS = { 'http-status': HTTP_STATUS, mime: MIME, 'http-headers': HTTP_HEADERS, git: GIT, ascii: ASCII, regex: REGEX } as const;
type SetName = keyof typeof SETS;

// Other words people search with, keyed by the row's first cell. They are searched but not shown.
const KEYWORDS: Partial<Record<SetName, Record<string, string>>> = {
  git: {
    'Discard unstaged changes to a file': 'undo local changes revert file checkout',
    'Unstage a file, keeping its changes': 'undo add remove from staging',
    'Discard all uncommitted changes and move the branch to a commit': 'discard local changes throw away',
    'Create a new commit that undoes an earlier one': 'undo pushed commit',
    'Undo the last commit, keeping its changes staged': 'uncommit',
    'Shelve uncommitted changes': 'save stash',
    'Rename the current branch': 'rename branch',
    'Change a remote\'s URL': 'origin set url',
    'Squash the last few commits into one (mark them squash in the editor)': 'combine commits interactive rebase',
  },
  ascii: { LF: 'newline new line \\n', HT: 'tab \\t', CR: 'return \\r', NUL: 'null \\0', ESC: '\\e', SP: 'blank' },
  regex: {
    'Hex colour': 'color css',
    'IPv4 address': 'ip',
    'IPv6 address': 'ip',
    'Domain name': 'hostname host fqdn',
    'Email address (loose)': 'e-mail mail',
    'HTTP or HTTPS URL (loose)': 'link web address',
    'E.164 phone number': 'telephone mobile',
    'US ZIP code': 'zip postal postcode',
    'UUID': 'guid',
    'ISO 8601 date': 'yyyy-mm-dd',
    '24-hour time': 'clock hh:mm',
    'Integer': 'number whole',
    'Decimal number': 'float number',
    'Semantic version core': 'semver version',
    'Username': 'login handle',
    'Leading or trailing whitespace': 'trim spaces',
    'Blank line': 'empty line',
    'HTML tag (loose)': 'element',
  },
};

// Extensions whose one type does not tell the whole story.
const MIME_NOTES: Record<string, string> = {
  ts: '.ts is also TypeScript source, which has no registered media type (servers send compiled TypeScript as text/javascript).',
  opus: 'Opus audio in an Ogg file is audio/ogg (RFC 7845); audio/opus is registered for Opus sent over RTP.',
};

const ESCAPES: Record<string, number> = { '\\0': 0, '\\a': 7, '\\b': 8, '\\t': 9, '\\n': 10, '\\v': 11, '\\f': 12, '\\r': 13, '\\e': 27 };
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'my', 'in', 'on', 'for', 'and', 'or', 'how', 'i', 'do', 'is', 'with']);

const lowerWords = (text: string) => [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}#+-]+/u).filter((w) => w && !STOP.has(w)))];
// A query word matches a row word it starts; a plural also matches its singular (branches, commits).
const wordMatcher = (word: string) => {
  const stems = word.length > 4 && /e?s$/.test(word) ? [word, word.replace(/e?s$/, '')] : [word];
  return (rowWords: string[]) => rowWords.some((w) => stems.some((stem) => w.startsWith(stem)));
};

interface Found { rows: Row[]; note?: string }

function search(set: SetName, input: string): Found {
  const { rows, columns } = SETS[set];
  if (set === 'ascii' && [...input].length === 1) {
    const code = input.codePointAt(0)!;
    if (code > 127) throw new ToolError(`"${input}" (U+${code.toString(16).toUpperCase().padStart(4, '0')}) is not an ASCII character`);
    return { rows: [rows[code]!] };
  }
  let query = input.trim();
  if (query === '') return { rows };
  if (set === 'ascii') {
    // 0x41, \x41 and U+0041 name a code in hex; \n, \t and the other C escapes name their control character.
    const hex = /^(?:0x|\\x|u\+)([0-9a-f]{1,4})$/i.exec(query);
    if (hex) {
      const code = parseInt(hex[1]!, 16);
      if (code > 127) throw new ToolError(`${query} is ${code} in decimal, beyond ASCII (0-127)`);
      return { rows: [rows[code]!] };
    }
    if (Object.hasOwn(ESCAPES, query.toLowerCase())) return { rows: [rows[ESCAPES[query.toLowerCase()]!]!] };
    // Plain digits are a decimal code; hex has its own forms above.
    if (/^\d{1,3}$/.test(query) && Number(query) <= 127) {
      const code = Number(query);
      const asHex = parseInt(query, 16);
      const note = asHex !== code && asHex <= 127 ? `Read as decimal ${code}; for hex ${query} (${rows[asHex]!.char}) write 0x${query}.` : undefined;
      return { rows: [rows[code]!], note };
    }
  }
  if (set === 'http-status') {
    if (/^[1-5]xx$/i.test(query)) return { rows: rows.filter((row) => row.code![0] === query[0]) };
    // A status line such as "HTTP/1.1 503 Service Unavailable" names its code.
    const code = /(?:^|\s)([1-5]\d\d)(?:\s|$)/.exec(query);
    if (code && /\D/.test(query)) {
      const row = rows.find((r) => r.code === code[1]);
      if (row) return { rows: [row] };
    }
  }
  // A whole header line ("Cache-Control: no-cache") is looked up by its name.
  if (set === 'http-headers') query = query.replace(/^([A-Za-z0-9-]+)\s*:.*$/s, '$1');
  let note: string | undefined;
  if (set === 'mime') {
    if (query.includes('/')) query = query.replace(/;.*$/, '').trim();
    else {
      // An extension or filename is looked up by its last extension, exactly.
      const ext = query.replace(/^.*\./, '').toLowerCase();
      const found = rows.filter((row) => row.extension === ext);
      if (found.length) return { rows: found, note: MIME_NOTES[ext] };
      // A longer word may be part of a type ("spreadsheet"); otherwise say plainly the extension is missing.
      if (query.includes('.') || ext.length <= 4 || !rows.some((row) => row.type!.includes(ext))) {
        throw new ToolError(`.${ext} is not in the table of common web types; search for a media type such as image/png, or a word such as spreadsheet`);
      }
      query = ext;
    }
  }
  const lower = query.toLowerCase();
  const keywords = KEYWORDS[set] ?? {};
  const key = set === 'ascii' ? 'char' : columns[0]!;
  const cells = (row: Row) => [...columns.map((column) => row[column]!), keywords[row[key]!] ?? ''];
  // Regex rows are found by their name and keywords before their notes, so "whitespace" is not the URL row;
  // a word in a MIME search is looked for in the types only (not inside other extensions).
  const named = (row: Row) => (set === 'regex' ? [row.name!, keywords[row.name!] ?? ''] : set === 'mime' ? [row.type!] : cells(row));
  const tiers = [
    (row: Row) => columns.some((column) => row[column] === query),
    (row: Row) => columns.some((column) => row[column]!.toLowerCase() === lower),
    (row: Row) => named(row).some((cell) => cell.toLowerCase().includes(lower)),
    (row: Row) => (set === 'mime' ? named(row) : cells(row)).some((cell) => cell.toLowerCase().includes(lower)),
  ];
  for (const matches of tiers.slice(0, 2)) {
    const found = rows.filter(matches);
    if (found.length) return { rows: found, note };
  }
  // Several words match in any order, each starting a word of the row (or of its keywords).
  const words = lowerWords(query);
  if (words.length > 1) {
    const matchers = words.map(wordMatcher);
    const scored = rows.map((row) => {
      const rowWords = lowerWords(cells(row).join(' '));
      return { row, score: matchers.filter((m) => m(rowWords)).length };
    });
    const all = rows.filter((row, i) => tiers[3]!(row) || scored[i]!.score === words.length);
    if (all.length) return { rows: all, note };
    // Failing that, rows sharing all but one of three or more words.
    const best = Math.max(...scored.map((s) => s.score));
    if (words.length >= 3 && best >= words.length - 1) return { rows: scored.filter((s) => s.score === best).map((s) => s.row), note: `No row has every word; these have ${best} of ${words.length}.` };
    return { rows: [] };
  }
  for (const matches of tiers.slice(2)) {
    const found = rows.filter(matches);
    if (found.length) return { rows: found, note };
  }
  return { rows: [] };
}

// An example with spaces at either end is quoted so the spaces show.
const quoted = (example: string) => (/^\s|\s$/.test(example) ? JSON.stringify(example) : example);

// Columns padded to line up in a monospace font, two spaces apart.
function align(columns: string[], rows: Row[]): string {
  const lines = [columns, ...rows.map((row) => columns.map((column) => row[column]!))];
  const widths = columns.map((_, c) => Math.max(...lines.map((cells) => displayWidth(cells[c]!))));
  return lines.map((cells) => cells.map((cell, c) => (c === cells.length - 1 ? cell : cell + ' '.repeat(widths[c]! - displayWidth(cell)))).join('  ').trimEnd()).join('\n');
}

export const reference: Engine = {
  id: 'reference',
  display: { pre: true },
  params: {
    input: { type: 'text', description: 'What to look up. An exact match on any column wins; otherwise rows containing the text, or every word of it in any order, are returned. Leave empty for the whole table.', default: '' },
    set: { type: 'enum', values: Object.keys(SETS), description: 'Which table to search.', required: true },
  },
  run({ input, set }) {
    const name = set as SetName;
    const { rows, note } = search(name, input);
    if (rows.length === 0) throw new ToolError(`Nothing in the ${name} table matches "${(input as string).trim()}"; try fewer or other words, or leave input empty to list everything`);
    const data = { count: rows.length, rows };
    // One regex: the result is just the pattern, ready to copy; the rest of the row goes in the note.
    if (name === 'regex' && rows.length === 1) {
      const row = rows[0]!;
      return { text: row.pattern!, data, note: `${row.name}: ${row.note}${row.example ? ` Example: ${quoted(row.example)}` : ''}` };
    }
    // Patterns are too long for columns: each row is a block with the pattern on a line of its own.
    const text = name === 'regex'
      ? rows.map((row) => `${row.name}\n  ${row.pattern}\n  ${row.note}${row.example ? ` Example: ${quoted(row.example)}` : ''}`).join('\n\n')
      : align(SETS[name].columns, rows);
    return { text, data, ...(note ? { note } : {}) };
  },
};
