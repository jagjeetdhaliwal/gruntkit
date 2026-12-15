import type { Examples } from './types.ts';

// Expected values come from the cited specification's own examples, or were
// checked with Python's standard library (uuid, ipaddress, datetime, base64,
// struct) or worked out by hand from the format specification, unless a
// `source` says otherwise.

const GIF_1PX = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const HAR = JSON.stringify({
  log: {
    version: '1.2', creator: { name: 'Firefox', version: '120.0' },
    entries: [
      { startedDateTime: '2024-05-01T10:00:00.000Z', time: 120.5, request: { method: 'GET', url: 'https://example.com/?token=abc&q=1', headers: [{ name: 'Cookie', value: 'sid=1' }], cookies: [{ name: 'sid', value: '1' }] }, response: { status: 200, headers: [], content: { size: 5120, mimeType: 'text/html' }, bodySize: 2048, _transferSize: 2300 } },
      { startedDateTime: '2024-05-01T10:00:00.100Z', time: 300, request: { method: 'GET', url: 'https://cdn.example.com/app.js', headers: [] }, response: { status: 200, headers: [], content: { size: 40000, mimeType: 'application/javascript' }, bodySize: 12000 } },
      { startedDateTime: '2024-05-01T10:00:00.150Z', time: 45, request: { method: 'POST', url: 'https://api.example.com/login', headers: [{ name: 'Authorization', value: 'Bearer x' }], postData: { mimeType: 'application/json', text: '{"password":"p"}' } }, response: { status: 401, headers: [], content: { size: 20, mimeType: 'application/json' }, bodySize: 20 } },
    ],
  },
});

const LOG = [
  '127.0.0.1 - frank [10/Oct/2000:13:55:36 -0700] "GET /apache_pb.gif HTTP/1.0" 200 2326 "http://www.example.com/start.html" "Mozilla/4.08 [en] (Win98; I ;Nav)"',
  '10.0.0.2 - - [10/Oct/2000:13:56:01 -0700] "GET /missing?x=1 HTTP/1.1" 404 153 "-" "curl/8.4.0"',
  '10.0.0.2 - - [10/Oct/2000:13:57:12 -0700] "POST /api HTTP/1.1" 502 0 "-" "curl/8.4.0"',
].join('\n');

export const payloadsExamples: Examples = {
  'uuid-decoder': [
    {
      title: 'a version 7 UUID',
      args: { input: '017F22E2-79B0-7CC3-98C4-DC0C0C07398F' },
      expect: { text: 'type: UUID\ncanonical: 017f22e2-79b0-7cc3-98c4-dc0c0c07398f\nvariant: RFC 9562 (OSF DCE)\nversion: 7 (Unix time-ordered)\ntime (UTC): 2022-02-22T19:22:22.000Z\nUnix ms: 1645557742000' },
      source: 'RFC 9562 appendix A.6 test vector',
    },
    {
      title: 'a version 1 UUID: 100 ns time, clock sequence and node',
      args: { input: 'C232AB00-9414-11EC-B3C8-9F6BDECED846' },
      expect: { contains: ['version: 1 (Gregorian time and node (MAC address))', 'time (UTC): 2022-02-22T19:22:22.0000000Z', 'clock sequence: 13256', 'node: 9f:6b:de:ce:d8:46'] },
      source: 'RFC 9562 appendix A.1 test vector',
    },
    { title: 'a version 6 UUID gives the same time', args: { input: '1EC9414C-232A-6B00-B3C8-9F6BDECED846' }, expect: { contains: ['version: 6', 'time (UTC): 2022-02-22T19:22:22.0000000Z'] }, source: 'RFC 9562 appendix A.5 test vector' },
    { title: 'the DNS namespace UUID', args: { input: '{6ba7b810-9dad-11d1-80b4-00c04fd430c8}' }, expect: { contains: ['time (UTC): 1998-02-04T22:13:53.1511824Z', 'node is: looks like a MAC address'] }, source: 'Python uuid.NAMESPACE_DNS.time' },
    { title: 'a ULID', args: { input: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, expect: { contains: ['type: ULID', 'time (UTC): 2016-07-30T23:54:10.259Z', 'as a UUID: 01563e3a-b5d3-d676-4c61-efb99302bd5b'] } },
    { title: 'a KSUID', args: { input: '0ujtsYcgvSTl8PAuAdqWYSMnLOv' }, expect: { contains: ['type: KSUID', 'time (UTC): 2017-10-10T04:00:47.000Z', 'payload: b5a1cd34b5f99d1154fb6853345c9735'] }, source: 'segmentio/ksuid README' },
    { title: 'not an ID', args: { input: 'hello' }, expect: { error: 'is not a UUID' } },
  ],
  'ulid-generator': [
    {
      title: 'monotonic ULIDs for a fixed time and seed',
      args: { time: '2022-02-22T19:22:22Z', seed: 'test', count: 3 },
      expect: { text: '01FWHE4YDG3D8ZQ6AF1GXD51GH\n01FWHE4YDG3D8ZQ6AF1GXD51GJ\n01FWHE4YDG3D8ZQ6AF1GXD51GK' },
    },
    { title: 'UUID version 7', args: { time: '2022-02-22T19:22:22Z', seed: 'test', count: 2, kind: 'uuidv7' }, expect: { text: '017f22e2-79b0-7d47-bb99-4f0c3ad28611\n017f22e2-79b0-7d47-bb99-4f0c3ad28612' } },
    { title: 'KSUIDs', args: { time: '2022-02-22T19:22:22Z', seed: 'test', count: 2, kind: 'ksuid' }, expect: { text: '25TizrQGOhrL8T7QrRkeMTlSEpp\n25TizxaB0ZCG0ltNUb4iZNQuZt3' } },
    { title: 'random ones are 26 Crockford characters', args: { count: 1 }, expect: { matches: '^[0-7][0-9A-HJKMNP-TV-Z]{25}$' } },
  ],
  'snowflake-decoder': [
    {
      args: { input: '175928847299117063' },
      expect: { text: 'layout: Discord, epoch 2015-01-01T00:00:00.000Z\n\nid: 175928847299117063\ntime (UTC): 2016-04-30T11:18:25.796Z\nUnix ms: 1462015105796\nworker: 1\nprocess: 0\nincrement: 7' },
      source: 'Discord developer documentation, Snowflakes',
    },
    { title: 'an X (Twitter) post ID', args: { input: '1445078208190291968', platform: 'twitter' }, expect: { contains: ['time (UTC): 2021-10-04T17:27:47.744Z', 'datacenter: 11', 'worker: 18'] } },
    { title: 'not a number', args: { input: 'abc' }, expect: { error: 'whole number in decimal' } },
  ],
  'objectid-to-date': [
    {
      args: { input: 'ObjectId("507f1f77bcf86cd799439011")' },
      expect: { text: 'ObjectId: 507f1f77bcf86cd799439011\ntime (UTC): 2012-10-17T21:13:27.000Z\nUnix seconds: 1350508407\nrandom value: bcf86cd799\ncounter: 4427793' },
      source: 'MongoDB manual, ObjectId.getTimestamp()',
    },
    { title: 'the smallest ObjectId for a time', args: { input: '2012-10-17T21:13:27Z', direction: 'from-date' }, expect: { text: '2012-10-17T21:13:27.000Z -> 507f1f770000000000000000\n{ _id: { $gte: ObjectId("507f1f770000000000000000") } }' } },
  ],
  'random-mac-address': [
    { title: 'locally administered unicast, seeded', args: { seed: 'a', count: 3 }, expect: { text: 'da:c1:fc:63:d8:0a\nd2:9d:ae:50:8a:ec\n76:55:d1:89:fa:a5' } },
    { title: 'with a vendor prefix, Cisco style', args: { seed: 'a', count: 1, prefix: '00:1A:2B', format: 'dot' }, expect: { matches: '^001a\\.2b[0-9a-f]{2}\\.[0-9a-f]{4}$' } },
    {
      title: 'explain an address',
      args: { input: '00-1A-2B-3C-4D-5E' },
      expect: { text: '00:1a:2b:3c:4d:5e\ncolon: 00:1a:2b:3c:4d:5e\nhyphen: 00-1a-2b-3c-4d-5e\ndot: 001a.2b3c.4d5e\nOUI: 00:1A:2B\ntype: unicast, universally administered (vendor OUI)\nmodified EUI-64: 02:1a:2b:ff:fe:3c:4d:5e\nIPv6 link-local: fe80::21a:2bff:fe3c:4d5e' },
      source: 'RFC 4291 appendix A',
    },
  ],
  'random-ip-address': [
    { title: 'public IPv4, seeded', args: { seed: 'a', count: 3 }, expect: { text: '218.193.252.99\n216.10.109.10\n211.157.174.80' } },
    // Hosts of 10.1.2.0/29 are .1 to .6: .0 names the network and .7 is its broadcast address.
    { title: 'within a CIDR block', args: { seed: 'a', count: 3, range: '10.1.2.0/29' }, expect: { matches: '^(10\\.1\\.2\\.[1-6]\\n){2}10\\.1\\.2\\.[1-6]$' } },
    { title: 'IPv6 documentation addresses', args: { seed: 'b', count: 2, version: '6', kind: 'documentation' }, expect: { matches: '^2001:db8:[0-9a-f:]+\\n2001:db8:[0-9a-f:]+$' } },
  ],
  'port-reference': [
    { args: { input: '5432' }, expect: { text: '5432   tcp      postgresql: PostgreSQL\n\n5432 is in the registered (user) ports.' }, source: 'IANA port registry' },
    { title: 'search by name', args: { input: 'redis' }, expect: { text: '6379   tcp      redis: Redis' } },
    { title: 'a range, UDP only', args: { input: '60-70', protocol: 'udp' }, expect: { contains: ['67     udp      bootps', '68     udp      bootpc', '69     udp      tftp'] } },
  ],
  'umask-calculator': [
    { args: { input: '022' }, expect: { text: 'umask: 0022 (umask -S: u=rwx,g=rx,o=rx)\nnew files: 644 (rw-r--r--)\nnew directories: 755 (rwxr-xr-x)\ncommand: umask 0022' }, source: 'POSIX umask' },
    { title: 'from the umask -S form', args: { input: 'u=rwx,g=rx,o=' }, expect: { contains: ['umask: 0027', 'new files: 640 (rw-r-----)', 'new directories: 750 (rwxr-x---)'] } },
  ],
  'protobuf-decoder': [
    {
      args: { input: '08 96 01 12 07 74 65 73 74 69 6e 67 1a 03 08 96 01' },
      expect: { text: '1: 150\n2: "testing"\n3 {\n  1: 150\n}' },
      source: 'Protocol Buffers encoding guide; protoc --decode_raw',
    },
    { title: 'Base64 with a fixed64 and a fixed32', args: { input: 'CQEAAAAAAAAAFQIAAAA=' }, expect: { text: '1: 0x0000000000000001\n2: 0x00000002' } },
    { title: 'a broken message', args: { input: '0a05aa' }, expect: { error: 'runs past the end' } },
  ],
  'msgpack-decoder': [
    { title: 'MessagePack', args: { input: '82a7636f6d70616374c3a6736368656d6100' }, expect: { text: '{\n  "compact": true,\n  "schema": 0\n}' }, source: 'msgpack.org front page' },
    { title: 'CBOR', args: { input: 'a26161016162820203', indent: 0 }, expect: { text: '{"a":1,"b":[2,3]}' }, source: 'RFC 8949 appendix A' },
    { title: 'BSON', args: { input: '160000000268656c6c6f0006000000776f726c640000', indent: 0 }, expect: { text: '{"hello":"world"}' }, source: 'bsonspec.org example' },
    { title: 'a CBOR bignum stays exact', args: { input: 'c249010000000000000000' }, expect: { text: '18446744073709551616' }, source: 'RFC 8949 appendix A' },
    { title: 'the MessagePack timestamp extension', args: { input: 'd6ff5a4ec4a0', format: 'msgpack', indent: 0 }, expect: { text: '{"$timestamp":"2018-01-05T00:19:44.000000000Z","seconds":1515111584,"nanoseconds":0}' } },
  ],
  'base64-to-image': [
    {
      args: { input: `data:image/gif;base64,${GIF_1PX}` },
      expect: { text: 'type: GIF image (image/gif)\nsize: 1 × 1\nbytes: 42 bytes\nfile: image.gif', files: { count: 1, type: 'image/gif' } },
    },
    { title: 'bare Base64 of an SVG', args: { input: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIyMCIvPg==', filename: 'icon' }, expect: { contains: ['size: 10 × 20', 'file: icon.svg'], files: { type: 'image/svg+xml' } } },
    { title: 'not an image', args: { input: 'JVBERi0xLjQK' }, expect: { error: 'not an image' } },
  ],
  'base64-to-file': [
    { args: { input: 'JVBERi0xLjQKJcOkw7zDtsOfCg==', filename: 'report' }, expect: { text: 'type: PDF document (application/pdf)\nbytes: 19 bytes\nfile: report.pdf', files: { count: 1, type: 'application/pdf' } } },
    { title: 'text', args: { input: 'aGVsbG8gd29ybGQ=' }, expect: { contains: ['file: file.txt'], files: { contains: ['hello world'] } } },
    { title: 'broken Base64', args: { input: 'abc$' }, expect: { error: 'not Base64' } },
  ],
  'har-viewer': [
    {
      args: { input: HAR },
      expect: { contains: ['3 requests, 14.0 KB transferred, 400 ms from first start to last finish (recorded by Firefox 120.0)', 'Failed or blocked:\n  401  POST https://api.example.com/login', '    2  GET    200  script       11.7 KB      300 ms  https://cdn.example.com/app.js'] },
    },
    { title: 'redact before sharing', args: { input: HAR, output: 'redacted' }, expect: { contains: ['"url": "https://example.com/?token=REDACTED&q=1"', '"value": "REDACTED"', '"text": "REDACTED"'] } },
    { title: 'as CSV', args: { input: HAR, output: 'csv', filter: 'cdn' }, expect: { text: '#,method,status,type,mime,bytes,ms,host,url,started\n1,GET,200,script,application/javascript,12000,300,cdn.example.com,https://cdn.example.com/app.js,2024-05-01T10:00:00.100Z' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'The input is not JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'log-parser': [
    {
      args: { input: LOG, top: 3 },
      expect: { contains: ['3 requests from 2 addresses, 2.4 KB sent, 2000-10-10T20:55:36.000Z to 2000-10-10T20:57:12.000Z', 'Status classes: 2xx 1, 4xx 1, 5xx 1', 'Not found (404):\n       1  /missing', 'Top addresses:\n       2  10.0.0.2'] },
      source: 'Apache HTTP Server log documentation (first line)',
    },
    { title: 'as CSV', args: { input: LOG.split('\n')[0], output: 'csv' }, expect: { text: 'ip,user,time,method,path,protocol,status,bytes,referer,agent\n127.0.0.1,frank,2000-10-10T20:55:36.000Z,GET,/apache_pb.gif,HTTP/1.0,200,2326,http://www.example.com/start.html,Mozilla/4.08 [en] (Win98; I ;Nav)' } },
    { title: 'not a log', args: { input: 'hello' }, expect: { error: 'Common or Combined Log Format' } },
  ],
};
