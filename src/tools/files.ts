import { defineTool, type Tool } from '../registry.ts';
import { imageBase64 } from '../engines/files/base64.ts';
import { duplicateFiles, fileCompare } from '../engines/files/compare.ts';
import { fileInspect } from '../engines/files/detect.ts';
import { fileCipher } from '../engines/files/encrypt.ts';
import { fontInspect } from '../engines/files/font.ts';
import { fileHash } from '../engines/files/hash.ts';
import { hexDumpEngine } from '../engines/files/hexdump.ts';
import { batchRename } from '../engines/files/rename.ts';
import { fileSizes } from '../engines/files/sizes.ts';
import { zipCreate, zipRead } from '../engines/files/zip.ts';

export const filesTools: Tool[] = [
  defineTool(zipCreate, { id: 'zip-create', name: 'Create ZIP File', category: 'files',
    description: 'Pack the given files into one ZIP archive (deflate, level 0-9) and return it; entry timestamps are fixed at 1980-01-01 so the same files always give the same archive.',
    keywords: ['zip', 'archive', 'compress', 'pack', 'bundle'] }),
  defineTool(zipRead, { id: 'zip-extract', name: 'Extract ZIP File', category: 'files', preset: { mode: 'extract' },
    description: 'Extract the files from a ZIP archive, all of them or those matching a path pattern, checking each against its recorded size and CRC-32; returns the files under flat names (folders are not recreated).',
    keywords: ['unzip', 'zip', 'archive', 'decompress', 'unpack'] }),
  defineTool(zipRead, { id: 'zip-browser', name: 'View ZIP Contents', category: 'files', preset: { mode: 'list' },
    description: 'List the contents of a ZIP archive without extracting it: each entry\'s path, size, compressed size, method, modified time, CRC-32 and whether it is encrypted, plus totals.',
    keywords: ['zip', 'archive', 'list', 'contents', 'entries', 'unzip -l'] }),

  defineTool(fileInspect, { id: 'file-inspector', name: 'File Inspector', category: 'files', preset: { focus: 'full' },
    description: 'Examine one or more files: type detected from the content (magic bytes), MIME type, whether the extension agrees, text encoding with line count and line endings or binary, image pixel size, Shannon entropy in bits per byte, SHA-256 and the first 16 bytes.',
    keywords: ['file info', 'metadata', 'magic bytes', 'entropy', 'encoding', 'line endings', 'mime'] }),
  defineTool(fileInspect, { id: 'file-type-detector', name: 'File Type Detector', category: 'files', preset: { focus: 'type' },
    description: 'Identify what one or more files really are from their magic bytes, ignoring the name: returns the type, MIME type, usual extensions and whether the current extension matches, or "unknown" when no signature matches.',
    keywords: ['magic number', 'mime type', 'file signature', 'identify', 'wrong extension'] }),
  defineTool(fileSizes, { id: 'file-size-analyzer', name: 'File Size Analyzer', category: 'files', preset: { view: 'files' },
    description: 'Rank the given files by size, largest first, with each file\'s share of the total plus the total, mean and median; sizes are in bytes and binary units (1 KiB = 1024 bytes). Takes files, not a folder path.',
    keywords: ['disk usage', 'largest files', 'du', 'size', 'space'] }),
  defineTool(fileSizes, { id: 'folder-inspector', name: 'Files by Type', category: 'files', preset: { view: 'types' },
    description: 'Summarise a set of files by extension: file count, total size and share of the total per type, largest first (1 KiB = 1024 bytes). Takes the files of a folder, not a folder path.',
    keywords: ['folder overview', 'file types', 'extensions', 'breakdown', 'disk usage'] }),
  defineTool(batchRename, { id: 'batch-rename', name: 'Batch Rename', category: 'files',
    description: 'Give a set of files new names by template with a counter ("trip-{n:3}"), by find and replace (plain or regex) or by case style, and return copies under the new names with an old -> new list; the originals are not renamed, and clashing names are refused.',
    keywords: ['rename', 'bulk rename', 'sequence', 'numbering', 'find replace', 'filename case'] }),
  defineTool(duplicateFiles, { id: 'duplicate-files', name: 'Duplicate File Finder', category: 'files',
    description: 'Find files with identical content among the given files, whatever their names: groups them by SHA-256, confirms byte for byte, and reports each group with the space the extra copies take. Takes files, not a folder path.',
    keywords: ['duplicates', 'dedupe', 'identical files', 'same content'] }),
  defineTool(fileCompare, { id: 'file-compare', name: 'Compare Files', category: 'files',
    description: 'Compare two files byte for byte: whether they are identical, the offset of the first difference, how many bytes differ, the size difference, both SHA-256 hashes and a list of the first differing offsets with each file\'s byte in hex.',
    keywords: ['binary diff', 'cmp', 'identical', 'compare files', 'byte diff'] }),
  defineTool(hexDumpEngine, { id: 'hex-dump', name: 'Hex Dump', category: 'files',
    description: 'Show a range of a file\'s bytes in the layout of xxd: 8-digit hex offset, bytes in groups of two, then printable ASCII with dots for everything else; choose the offset (negative counts from the end), length and bytes per line.',
    keywords: ['hex viewer', 'xxd', 'hexdump', 'bytes', 'binary'] }),

  defineTool(fontInspect, { id: 'font-inspector', name: 'Font Inspector', category: 'design',
    description: 'Read the metadata of a TTF, OTF, TTC, WOFF or WOFF2 font from its tables: family, style and version names, glyph count, number of mapped characters, units per em, ascender/descender metrics, weight and width class, bold/italic/monospaced flags, embedding permission and variation axes.',
    keywords: ['font metadata', 'ttf', 'otf', 'woff', 'woff2', 'glyphs', 'typeface', 'opentype'] }),
  defineTool(fileHash, { id: 'file-hash', name: 'File Hash Calculator', category: 'security',
    description: 'Compute the MD5, SHA-1, SHA-256, SHA-384, SHA-512 or CRC-32 checksum of one or more files as lower-case hex in the "<checksum>  <name>" layout of sha256sum, and optionally verify it against an expected value.',
    keywords: ['checksum', 'sha256sum', 'md5sum', 'crc32', 'verify download', 'integrity'] }),
  defineTool(imageBase64, { id: 'image-to-base64', name: 'Image to Base64', category: 'images',
    description: 'Encode an image file as Base64 and return it as a data URI, bare Base64, a CSS background-image declaration, an HTML <img> tag or a Markdown image; the MIME type is taken from the file\'s content.',
    keywords: ['data uri', 'data url', 'inline image', 'embed image', 'base64'] }),
  defineTool(fileCipher, { id: 'encrypt-file', name: 'Encrypt File', category: 'security', preset: { direction: 'encrypt' },
    paramDescriptions: { input: 'The file to encrypt.' },
    description: 'Encrypt a file with a password using AES-256-GCM and a PBKDF2-HMAC-SHA256 key (600,000 iterations, random salt and nonce); returns "<name>.gkenc", which only decrypt-file with the same password can open.',
    keywords: ['aes', 'password protect', 'encryption', 'gcm', 'pbkdf2'] }),
  defineTool(fileCipher, { id: 'decrypt-file', name: 'Decrypt File', category: 'security', preset: { direction: 'decrypt' },
    paramDescriptions: { input: 'A .gkenc file made by Encrypt File.', password: 'The password the file was encrypted with.' },
    description: 'Decrypt a .gkenc file made by encrypt-file and return the original file; fails with a clear error if the password is wrong or the file was altered.',
    keywords: ['aes', 'decryption', 'unlock', 'gkenc'] }),
];
