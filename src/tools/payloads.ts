import { defineTool, type Tool } from '../registry.ts';
import { chmod } from '../engines/developer/chmod.ts';
import { base64ToFile, base64ToImage } from '../engines/payloads/base64-files.ts';
import { binaryJson } from '../engines/payloads/binary-json.ts';
import { objectIdDecode, snowflakeDecode, sortableId, uuidDecode } from '../engines/payloads/ids.ts';
import { accessLog, harView } from '../engines/payloads/logs.ts';
import { macAddress, randomIp } from '../engines/payloads/netgen.ts';
import { portReference } from '../engines/payloads/ports.ts';
import { protobufDecode } from '../engines/payloads/protobuf.ts';

export const payloadsTools: Tool[] = [
  // Identifiers
  defineTool(uuidDecode, { id: 'uuid-decoder', name: 'UUID / ULID Decoder', category: 'developer',
    description: 'Decode a UUID, ULID or KSUID: version and variant, the time inside v1, v6 and v7 UUIDs, ULIDs and KSUIDs, clock sequence and node. Several at once, one per line.',
    keywords: ['uuid timestamp', 'uuid version', 'uuidv7', 'uuid v1 time', 'ulid timestamp', 'ksuid', 'guid decoder', 'rfc 9562'] }),
  defineTool(sortableId, { id: 'ulid-generator', name: 'ULID / KSUID / UUIDv7 Generator', category: 'developer',
    description: 'Generate time-sortable IDs: ULIDs, KSUIDs or version 7 UUIDs, for now or a chosen time, monotonic within a millisecond. A seed makes the output repeatable for tests.',
    keywords: ['ulid', 'ksuid', 'uuidv7', 'uuid v7', 'sortable id', 'lexicographic id', 'time ordered id'] }),
  defineTool(snowflakeDecode, { id: 'snowflake-decoder', name: 'Snowflake ID to Date', category: 'developer',
    description: 'Read the creation time and machine fields out of Snowflake IDs from Discord, X (Twitter), Instagram or Mastodon, or a custom epoch.',
    keywords: ['discord id', 'twitter id', 'tweet id date', 'snowflake timestamp', 'discord timestamp', 'message id date'] }),
  defineTool(objectIdDecode, { id: 'objectid-to-date', name: 'MongoDB ObjectId to Date', category: 'developer',
    description: 'Read the creation time, random value and counter out of a MongoDB ObjectId, or make the smallest ObjectId for a date to query _id by time.',
    keywords: ['mongodb', 'objectid timestamp', 'bson objectid', 'getTimestamp', 'object id date'] }),

  // Test data and the network
  defineTool(macAddress, { id: 'random-mac-address', name: 'MAC Address Generator and Formatter', category: 'developer',
    description: 'Generate random MAC addresses (locally administered unicast by default, or with your OUI), or reformat and explain existing ones: OUI, flag bits, EUI-64 and IPv6 link-local.',
    keywords: ['mac address', 'random mac', 'mac format', 'oui', 'eui-64', 'locally administered', 'cisco mac format'] }),
  defineTool(randomIp, { id: 'random-ip-address', name: 'Random IP Address Generator', category: 'developer',
    description: 'Generate random IPv4 or IPv6 addresses for test data: public only, private, documentation ranges, or any CIDR block. A seed makes the list repeatable.',
    keywords: ['random ip', 'fake ip', 'test ip', 'ipv4', 'ipv6', 'cidr', 'mock ip address'] }),
  defineTool(portReference, { id: 'port-reference', name: 'Port Number Reference', category: 'developer',
    description: 'Look up what usually runs on a TCP or UDP port (5432, 6379, 8080...), search by service name, or list a range, with the IANA name where one is assigned.',
    keywords: ['port number', 'what port', 'tcp port', 'udp port', 'well known ports', 'default port', 'iana'] }),
  defineTool(chmod, { id: 'umask-calculator', name: 'umask Calculator', category: 'developer', preset: { mode: 'umask' },
    paramDescriptions: { input: 'A umask as 1 to 4 octal digits (022, 0027) or in the umask -S form (u=rwx,g=rx,o=rx).' },
    description: 'Work out the permissions new files and directories get under a umask (022 gives 644 and 755), or turn the umask -S form into octal.',
    keywords: ['umask', 'default permissions', 'umask 022', 'umask 077', 'file creation mask'] }),

  // Binary payloads
  defineTool(protobufDecode, { id: 'protobuf-decoder', name: 'Protobuf Decoder (No Schema)', category: 'developer',
    description: 'Decode a Protocol Buffers message without its .proto file: field numbers, wire types, varints, fixed values, strings and nested messages, from hex or Base64.',
    keywords: ['protobuf', 'protocol buffers', 'decode_raw', 'grpc', 'wire format', 'varint'] }),
  defineTool(binaryJson, { id: 'msgpack-decoder', name: 'MessagePack, CBOR and BSON to JSON', category: 'developer',
    description: 'Decode MessagePack, CBOR or BSON bytes (hex or Base64) into readable JSON, keeping binary data, extension types, tags, ObjectIds, dates and big integers.',
    keywords: ['msgpack', 'messagepack', 'cbor', 'bson', 'binary json', 'decode', 'rfc 8949'] }),
  defineTool(base64ToImage, { id: 'base64-to-image', name: 'Base64 to Image', category: 'developer',
    description: 'Turn Base64 text or a data: URI back into an image to preview and save; the type and pixel size are read from the bytes.',
    keywords: ['base64 image', 'data uri to image', 'decode base64 image', 'base64 png', 'base64 jpg', 'data url'] }),
  defineTool(base64ToFile, { id: 'base64-to-file', name: 'Base64 to File', category: 'developer',
    description: 'Decode Base64 text or a data: URI into a file to download, such as an email attachment or a PDF from an API; the type is detected from the content.',
    keywords: ['base64 decode file', 'base64 to pdf', 'attachment', 'data uri to file', 'base64 download'] }),
  defineTool(harView, { id: 'har-viewer', name: 'HAR File Viewer', category: 'developer',
    description: 'Read a HAR network capture privately: every request with status, type, size and time, totals by type and host, failures and the slowest, or a redacted copy to share.',
    keywords: ['har', 'http archive', 'network log', 'devtools export', 'har analyzer', 'redact har'] }),
  defineTool(accessLog, { id: 'log-parser', name: 'Access Log Analyser', category: 'developer',
    description: 'Summarise Apache or nginx access logs: requests by status, top paths, 404s, server errors, addresses, referrers and user agents, or convert them to CSV or JSON.',
    keywords: ['apache log', 'nginx log', 'access log', 'combined log format', 'log analyzer', 'web server log'] }),
];
