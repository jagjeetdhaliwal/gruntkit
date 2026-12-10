import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Encrypted PDFs written by macOS (Quartz), so unlocking is checked against files this code did not produce.
// One 200 x 100 page. Open password "open-sesame"; the AES-128 one also has owner password "owner-key".
const APPLE_AES_128 = 'JVBERi0xLjYKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCA2NCA+PgpzdHJlYW0Kcx6aL680lQ2r1W4jNhp6WMp4MpsJ9Gl7fJo7H+MXgxjyZbjWluueoBJ9wkGZX6ok4Ed1dRMfjc/Niw7NumhnTwplbmRzdHJlYW0KZW5kb2JqCjEgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvUmVzb3VyY2VzIDQgMCBSIC9Db250ZW50cyAzIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMTAwXQovUm90YXRlIDAgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDYxMiA3OTJdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgL1ZlcnNpb24gLzEuNiA+PgplbmRvYmoKNiAwIG9iago8PCAvVGl0bGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeljwQFwwMzFTblwwMDZcMDM2U3dcMDAxRnTzXDAyN65cMDIzPFwwMDG+XDAwNGs6N6z+UGBcMDMzf48ggikKL1Byb2R1Y2VyIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYZlwwMTSOXDAxM1m/k+aQXDAzNpx7eLhWO3jTmVIzyFwoXdNcMDA3YO5Ua5D45fhP/uEnl4RdnXm1e4NBJpezddV7POo1vF6AvK1FXDAxN50pCi9TdWJqZWN0IChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYXDAzNUBcMDE2XDAxNnq1bjX4vU/K2mE9La6HXDAyM6OGcrlgmMKienHmhTYpCi9DcmVhdGlvbkRhdGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeliUXCj+/XE+v9Ij8rzHXDAzMCrUQlwwMDW3SD6iN+xQ5eOCXDAzMUXRsFwwMjQpCi9Nb2REYXRlIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYlFwo/v1xPr/SI/K8x1wwMzAq1EJcMDA1t0g+ojfsUOXjglwwMzFF0bBcMDI0KQo+PgplbmRvYmoKNyAwIG9iago8PCAvRmlsdGVyIC9TdGFuZGFyZCAvViA0IC9SIDQgL0xlbmd0aCAxMjggL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuCi9DRk0gL0FFU1YyIC9MZW5ndGggMTYgPj4gPj4gL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvRW5jcnlwdE1ldGFkYXRhIHRydWUKL08gPGNlMTBhYjMwYzhhZmU1YjQ4MjA3ZmVhZGM4ODg2MzAyNGZkYTlkMDc1YzQxMGYzOTU3YjljMjViZjEzN2IzNjk+IC9VIDxjYWQ4ZTdmM2IyYWRiNTFmMDdlZmQ4Nzg5NGZiMGI0ZjAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPgovUCAtNCA+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTU3IDAwMDAwIG4gCjAwMDAwMDAzMTAgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjcxIDAwMDAwIG4gCjAwMDAwMDAzOTMgMDAwMDAgbiAKMDAwMDAwMDQ1NiAwMDAwMCBuIAowMDAwMDAwOTM5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKMTI2MAolJUVPRgo=';
const APPLE_RC4_40 = 'JVBERi0xLjMKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCAzMiA+PgpzdHJlYW0KhOrqmnwWsC9ThpXXNLEnMFTsjDeLOzU3apiHfNeuTigKZW5kc3RyZWFtCmVuZG9iagoxIDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL1Jlc291cmNlcyA0IDAgUiAvQ29udGVudHMgMyAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDIwMCAxMDBdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1Byb2R1Y2VyICiaXDAyMbaz7dd1vrn8nrFcMDAwRNXFzPK3WNQhXDAyMblXVOmxrZR0U+SPuV7TbsbFs6eHkvCdLKwrXDAxNzA0XDAyMCkKL0NyZWF0aW9uRGF0ZSAos0rnzIzBXDAyMun6v8boWlPVxLjyqU7EOXQpIC9Nb2REYXRlICizSufMjMFcMDIy6fq/xuhaU9XEuPKpTsQ5dCkKPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0ZpbHRlciAvU3RhbmRhcmQgL1YgMiAvUiAzIC9MZW5ndGggNDAgL08gPGE5NTQxNzg3Njg4YzliYjBhODJiMWMyYjM3ODhkZDMzZDZhOGYzZDcwZDQ5MDU1NDE1OTY2MGY4Y2UwZWZiMDc+Ci9VIDw4YzZjZGE1YjNhMzFlMTgyMjhhN2VhMjg2YzhkZTE4OTAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPiAvUCAtMjU4NAo+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTI1IDAwMDAwIG4gCjAwMDAwMDAyNDQgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjA1IDAwMDAwIG4gCjAwMDAwMDAzMjcgMDAwMDAgbiAKMDAwMDAwMDM3NiAwMDAwMCBuIAowMDAwMDAwNTU5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKNzY4CiUlRU9GCg==';
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
addFixture('pdf-security-apple-aes128', async () => ({ name: 'locked-aes.pdf', type: 'application/pdf', bytes: fromBase64(APPLE_AES_128) }));
addFixture('pdf-security-apple-rc4', async () => ({ name: 'locked-rc4.pdf', type: 'application/pdf', bytes: fromBase64(APPLE_RC4_40) }));

// Outputs are checked by opening them with pdf.js, an independent reader.
export const pdfSecurityExamples: Examples = {
  'pdf-protect': [
    { args: { input: { fixture: 'pdf' }, userPassword: 'open-sesame', ownerPassword: 'owner-key', copy: false },
      expect: { files: { count: 1, type: 'application/pdf', pdfLocked: true, pdfPassword: 'open-sesame', pdfPages: 3, pdfText: ['Page one', 'Page three'] } }, source: 'opened with pdf.js' },
    { title: 'AES-128, opened with the owner password', args: { input: { fixture: 'pdf' }, userPassword: 'a', ownerPassword: 'b', algorithm: 'aes-128' },
      expect: { files: { count: 1, pdfLocked: true, pdfPassword: 'b', pdfText: ['Page two'] } }, source: 'opened with pdf.js' },
  ],
  'pdf-restrict': [
    { args: { input: { fixture: 'pdf' }, ownerPassword: 'owner-key', print: 'none', copy: false },
      expect: { files: { count: 1, pdfLocked: false, pdfText: ['Page one'] } }, source: 'opened with pdf.js' },
  ],
  'pdf-unlock': [
    { title: 'AES-128 file made by macOS', args: { input: { fixture: 'pdf-security-apple-aes128' }, password: 'open-sesame' },
      expect: { files: { count: 1, pdfLocked: false, pdfPages: 1 } }, source: 'input written by macOS Quartz' },
    { title: 'RC4 40-bit file made by macOS', args: { input: { fixture: 'pdf-security-apple-rc4' }, password: 'open-sesame' },
      expect: { files: { count: 1, pdfLocked: false, pdfPages: 1 } }, source: 'input written by macOS Quartz' },
    { title: 'a wrong password is refused', args: { input: { fixture: 'pdf-security-apple-aes128' }, password: 'guess' }, expect: { error: '' } },
  ],
  'pdf-change-password': [
    { args: { input: { fixture: 'pdf-security-apple-aes128' }, currentPassword: 'owner-key', userPassword: 'new-pass', ownerPassword: 'new-owner' },
      expect: { files: { count: 1, pdfLocked: true, pdfPassword: 'new-pass', pdfPages: 1 } }, source: 'input written by macOS Quartz; output opened with pdf.js' },
  ],
};
