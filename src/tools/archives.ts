import { defineTool, type Tool } from '../registry.ts';
import { appInspect } from '../engines/archives/apk.ts';
import { fileBase64 } from '../engines/archives/base64.ts';
import { mboxView } from '../engines/archives/mbox.ts';
import { dummyFile, fileJoin, fileSplit } from '../engines/archives/split.ts';
import { gzipTool, tarCreate, tarRead } from '../engines/archives/tar.ts';
import { zipPassword } from '../engines/archives/zip-password.ts';

export const archivesTools: Tool[] = [
  // Archives
  defineTool(tarRead, { id: 'tar-extract', name: 'Open TAR and TAR.GZ Files', category: 'files',
    description: 'List or extract the files in a .tar, .tar.gz or .tgz archive, with sizes, permissions and dates; long names, pax headers and links are read.',
    keywords: ['tar', 'tar.gz', 'tgz', 'untar', 'extract tar', 'open tgz', 'tarball'] }),
  defineTool(tarCreate, { id: 'tar-create', name: 'Make a TAR.GZ Archive', category: 'files',
    description: 'Pack files into a .tar.gz (or plain .tar) archive, optionally inside a top folder such as myapp-1.0, with fixed dates so the same files give the same archive.',
    keywords: ['create tar', 'tar.gz', 'tarball', 'tgz', 'compress folder', 'linux archive', 'source release'] }),
  defineTool(gzipTool, { id: 'gzip-tool', name: 'Gzip Compress and Decompress', category: 'files',
    description: 'Compress a file to .gz or decompress a .gz file back to the original, keeping the file name stored inside; shows the sizes before and after.',
    keywords: ['gzip', 'gunzip', '.gz', 'compress', 'decompress', 'deflate'] }),
  defineTool(zipPassword, { id: 'zip-password', name: 'Password-Protected ZIP', category: 'files',
    description: 'Make a ZIP that needs a password to open, encrypted with AES-256 (or ZipCrypto, which opens everywhere but is weak), or open a password-protected ZIP.',
    keywords: ['zip password', 'encrypted zip', 'aes zip', 'password protect zip', 'unzip with password', 'zipcrypto', '7-zip'] }),
  defineTool(appInspect, { id: 'apk-inspector', name: 'APK, IPA and JAR Inspector', category: 'files',
    description: 'Look inside an Android APK, iOS IPA or Java JAR: package and version, minimum OS, permissions it asks for, components, native code, Java version and how it is signed.',
    keywords: ['apk analyzer', 'androidmanifest', 'apk permissions', 'ipa info.plist', 'jar manifest', 'version code', 'app inspector'] }),

  // Split, join and make files
  defineTool(fileSplit, { id: 'file-splitter', name: 'File Splitter', category: 'files',
    description: 'Cut a file into numbered pieces (.001, .002...) of a chosen size, such as 25 MB for email, or into a number of equal parts; shows the SHA-256 to check the rejoined file.',
    keywords: ['split file', 'file chopper', 'split large file', 'hjsplit', '.001', 'email attachment limit'] }),
  defineTool(fileJoin, { id: 'file-joiner', name: 'File Joiner (.001 Parts)', category: 'files',
    description: 'Join pieces named .001, .002... (or .part1, .part2) back into the original file, in the right order, checking that none is missing and, optionally, the SHA-256.',
    keywords: ['join files', 'merge .001', 'combine split file', 'hjsplit join', 'reassemble', 'copy /b'] }),
  defineTool(dummyFile, { id: 'dummy-file-generator', name: 'Dummy File Generator', category: 'files',
    description: 'Make a file of an exact size, such as 10 MB or 1 GiB, filled with zeros, random bytes or text, to test upload limits, quotas and transfer speeds.',
    keywords: ['dummy file', 'test file', 'random file', 'large file', 'upload limit test', 'fsutil createnew', 'dd'] }),
  defineTool(fileBase64, { id: 'file-to-base64', name: 'File to Base64', category: 'files',
    description: 'Encode any file (PDF, font, audio, archive...) as Base64 text, a data: URI, URL-safe Base64 or 76-character lines for email.',
    keywords: ['file to base64', 'base64 encode file', 'pdf to base64', 'data uri', 'base64url', 'encode binary'] }),

  // Mail
  defineTool(mboxView, { id: 'mbox-viewer', name: 'MBOX Viewer', category: 'files',
    description: 'Open an MBOX mailbox from Google Takeout, Thunderbird or Apple Mail: list and search the messages, read one, save an index as CSV, or extract the messages or attachments.',
    keywords: ['mbox', 'mbox viewer', 'google takeout mail', 'thunderbird export', 'mbox to eml', 'mbox to csv', 'email archive'] }),
];
