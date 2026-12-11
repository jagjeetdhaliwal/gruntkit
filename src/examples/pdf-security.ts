import { unzlibSync } from 'fflate';
import { defineTool, runTool } from '../registry.ts';
import { pdfDigitalSign } from '../engines/pdf/signature.ts';
import { addFixture, fixtures } from './fixtures.ts';
import type { Examples } from './types.ts';

// Encrypted PDFs written by macOS (Quartz), so unlocking is checked against files this code did not produce.
// One 200 x 100 page. Open password "open-sesame"; the AES-128 one also has owner password "owner-key".
const APPLE_AES_128 = 'JVBERi0xLjYKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCA2NCA+PgpzdHJlYW0Kcx6aL680lQ2r1W4jNhp6WMp4MpsJ9Gl7fJo7H+MXgxjyZbjWluueoBJ9wkGZX6ok4Ed1dRMfjc/Niw7NumhnTwplbmRzdHJlYW0KZW5kb2JqCjEgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvUmVzb3VyY2VzIDQgMCBSIC9Db250ZW50cyAzIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMTAwXQovUm90YXRlIDAgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDYxMiA3OTJdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgL1ZlcnNpb24gLzEuNiA+PgplbmRvYmoKNiAwIG9iago8PCAvVGl0bGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeljwQFwwMzFTblwwMDZcMDM2U3dcMDAxRnTzXDAyN65cMDIzPFwwMDG+XDAwNGs6N6z+UGBcMDMzf48ggikKL1Byb2R1Y2VyIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYZlwwMTSOXDAxM1m/k+aQXDAzNpx7eLhWO3jTmVIzyFwoXdNcMDA3YO5Ua5D45fhP/uEnl4RdnXm1e4NBJpezddV7POo1vF6AvK1FXDAxN50pCi9TdWJqZWN0IChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYXDAzNUBcMDE2XDAxNnq1bjX4vU/K2mE9La6HXDAyM6OGcrlgmMKienHmhTYpCi9DcmVhdGlvbkRhdGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeliUXCj+/XE+v9Ij8rzHXDAzMCrUQlwwMDW3SD6iN+xQ5eOCXDAzMUXRsFwwMjQpCi9Nb2REYXRlIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYlFwo/v1xPr/SI/K8x1wwMzAq1EJcMDA1t0g+ojfsUOXjglwwMzFF0bBcMDI0KQo+PgplbmRvYmoKNyAwIG9iago8PCAvRmlsdGVyIC9TdGFuZGFyZCAvViA0IC9SIDQgL0xlbmd0aCAxMjggL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuCi9DRk0gL0FFU1YyIC9MZW5ndGggMTYgPj4gPj4gL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvRW5jcnlwdE1ldGFkYXRhIHRydWUKL08gPGNlMTBhYjMwYzhhZmU1YjQ4MjA3ZmVhZGM4ODg2MzAyNGZkYTlkMDc1YzQxMGYzOTU3YjljMjViZjEzN2IzNjk+IC9VIDxjYWQ4ZTdmM2IyYWRiNTFmMDdlZmQ4Nzg5NGZiMGI0ZjAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPgovUCAtNCA+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTU3IDAwMDAwIG4gCjAwMDAwMDAzMTAgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjcxIDAwMDAwIG4gCjAwMDAwMDAzOTMgMDAwMDAgbiAKMDAwMDAwMDQ1NiAwMDAwMCBuIAowMDAwMDAwOTM5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKMTI2MAolJUVPRgo=';
const APPLE_RC4_40 = 'JVBERi0xLjMKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCAzMiA+PgpzdHJlYW0KhOrqmnwWsC9ThpXXNLEnMFTsjDeLOzU3apiHfNeuTigKZW5kc3RyZWFtCmVuZG9iagoxIDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL1Jlc291cmNlcyA0IDAgUiAvQ29udGVudHMgMyAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDIwMCAxMDBdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1Byb2R1Y2VyICiaXDAyMbaz7dd1vrn8nrFcMDAwRNXFzPK3WNQhXDAyMblXVOmxrZR0U+SPuV7TbsbFs6eHkvCdLKwrXDAxNzA0XDAyMCkKL0NyZWF0aW9uRGF0ZSAos0rnzIzBXDAyMun6v8boWlPVxLjyqU7EOXQpIC9Nb2REYXRlICizSufMjMFcMDIy6fq/xuhaU9XEuPKpTsQ5dCkKPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0ZpbHRlciAvU3RhbmRhcmQgL1YgMiAvUiAzIC9MZW5ndGggNDAgL08gPGE5NTQxNzg3Njg4YzliYjBhODJiMWMyYjM3ODhkZDMzZDZhOGYzZDcwZDQ5MDU1NDE1OTY2MGY4Y2UwZWZiMDc+Ci9VIDw4YzZjZGE1YjNhMzFlMTgyMjhhN2VhMjg2YzhkZTE4OTAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPiAvUCAtMjU4NAo+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTI1IDAwMDAwIG4gCjAwMDAwMDAyNDQgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjA1IDAwMDAwIG4gCjAwMDAwMDAzMjcgMDAwMDAgbiAKMDAwMDAwMDM3NiAwMDAwMCBuIAowMDAwMDAwNTU5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKNzY4CiUlRU9GCg==';
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
addFixture('pdf-security-apple-aes128', async () => ({ name: 'locked-aes.pdf', type: 'application/pdf', bytes: fromBase64(APPLE_AES_128) }));
addFixture('pdf-security-apple-rc4', async () => ({ name: 'locked-rc4.pdf', type: 'application/pdf', bytes: fromBase64(APPLE_RC4_40) }));

// Signing. A PKCS #12 file made by OpenSSL 4.1 (`openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256`, then
// `openssl pkcs12 -export`: PBES2 with AES-256-CBC, SHA-256 MAC): certificate "CN=Test Signer EC, O=Gruntkit Tests",
// self-signed, valid 2026-12-11 to 2126-11-17, password "test-pass".
const OPENSSL_EC_P12 = 'MIIERAIBAzCCA/IGCSqGSIb3DQEHAaCCA+MEggPfMIID2zCCAooGCSqGSIb3DQEHBqCCAnswggJ3AgEAMIICcAYJKoZIhvcNAQcBMF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBBKWfWxbbhdh6ejzRgd6NhZAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQkofaZIZqYhhVozBXkaQSs4CCAgCCyzm5mFUCwojVEM8DV3zlrp71GFaKOitKU6wC5BxVTDS3bzNip5XmZIX5SolFoicUlz7JXKqzT0ACaSUY3LR2JA+i964A70dg1OCPhfe5z85fFeZZ0+KM12acxTRFM+6VINSZQaC3cXd6hNY+Hs4nrVBN4LOmi3HNa0zlj7uJDnh26RjjEaG7HPTQIhMfjvH/pGOwD26m/vQStWao3cmXEaBAmcsXIz5i24maVV4HnyU327hvTtYs/Gy40etMCrufCSq+M9zA6QcQA324uD2B/r4CHTiCZuh38jvygsPgVjDV5cnt0+N5TlLNUmsJaGsZxZmYqx0TqcYEUELrKUUH3F9MC25iAjeR5oYTNhdgilxbbvGOzpcRMIxWTXqoH6hhq8ljYPG8qJV59DbEbQ5E6+PpaJv77AqVmGUhg1EBSpNzjmQTb1WYHsuzKyMtLjZ+Qss9lNVxKWq04KUlHrwfMJejsoaAPY87xxIyR8cFD96L3HOVjcLwkxX8s2LRdTmX/ijKIKNYT3ui8CyIT84oL3WzTMuJSikMA1BKKDk/o4KgykrP9THWkSnoVKZGJMSjPk2tps1rRV07bsLjnhBv7ajuIpc4NDd464+logCHSjrvIt2fMk4Gv6poNU5UV1Z/6PfVPJPzTkEZjN8IWmelpkzaKlBetbNG609oGYk9ojCCAUkGCSqGSIb3DQEHAaCCAToEggE2MIIBMjCCAS4GCyqGSIb3DQEMCgECoIH3MIH0MF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBAVaXtmqybwfUd5GO2hdSERAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQD4GVUu6a1TEbY4RGGSHktASBkB8yh3b8hvH/ZjZyTZICu7C4nAbzEu69/qn1JWZ02eq/6hssqKouERi3nhxDObJKUHMjJxz8DkLSbXWlMKbhn47OQ2gDFhKy7ug/f9Ea3muFLp5H4ok7WigkgUJ43cQrLfzxCl4kpwuWserOHVlVpZFyeMxMGXA94PzKLpWkCgFgZTt12WPooQxdv0Tecy08AjElMCMGCSqGSIb3DQEJFTEWBBQm+GCpWUa41hRefgXMetuS0X28ODBJMDEwDQYJYIZIAWUDBAIBBQAEIFGH3Yxgcktrl6Zk20Y4rEbTgXWZX6/DfCvO3FK8cKmgBBBJQwTcxqI5ZKzZV2iwt7qNAgIIAA==';
addFixture('p12-ec', async () => ({ name: 'signer.p12', type: 'application/x-pkcs12', bytes: fromBase64(OPENSSL_EC_P12) }));

// A one-page PDF whose adbe.pkcs7.detached signature value was made by `openssl cms -sign -binary -md sha256` over the
// signed byte ranges (with the key of the certificate above), so the verifier is checked against a signature it did
// not write; poppler's pdfsig reports it "Signature is Valid" and "Total document signed". Stored zlib-compressed.
const OPENSSL_SIGNED_PDF = 'eNrtWd1rG0cQfz/o/7AvoS6ludnv3WIM+1lK0kTYpi2EUE7SWVHiSOZ0Lknf+p939iTFcmTTFkpeenM67m525+s3M6uHeTKJ+Tv6VFdP/kSqKkqArKdvq9PTqr78eNOSetIs2k1VP1vON+QV4bh+Tl5XdVjfrnpCq7Ozql3Ni0jFjmRD0zfX60W1VUKK8vNDCf6gtbK9a4v2YX993m7Wt90MFeA+lK5/aufLxq8/oD+AFwMgFO/Xh6o/dO1VBURU8ImIkpJLckU+8agi25XVHU8f8yg74FV91yyv225w+mL5R4s26vP1uidsH1616ZuuHzxgFKF9kl7mShzFerFEZPLyum87Ujt0u306mTx7vuwRgYvb6X6lmePCzbvZRj+dt30ze9POq9p/7NvzZrVoySsgEjhRSlhiqCCP0pC0VY/AIpAcDAOWDSiwzBkljFFZQwQKGpgbVpPd7koSGPIppxA5gC8yCooMAoi2QZT1/cqRNjpoozbx7dNtnwIcoGzRjDao4FFp6mNwxnEpeGDR4nLgNKaoKdfWesg6KbTj0I7Z2gmJR7SPejhwxinVHKjEdS7lwA+QpFBScy0YSK6s0irhN2Mg0MyRhCsSQmumpUpaKK/sILnTofngMsaG1hSnxSZewA2+MS45lY4ayAN/u6Nc+v6OL+erxByiewr0AV4F8/sI8iFTHIUBRDJcM0Tb0Sy1FiYrLyy3MaMZKRjzOaA9JaJLAYxQglkmbPTMJvDJ62y1U5xFkwKTNEZIlsrkIseCYkGj3eS8VipyYZM1KrFsacwUQbPORsw/L9ksTsVtrPhMIKjCW0TuNd4ZpPcOPHU5BSsVj55rA8nbrIVkmAGAvJemJT6aM2ImOcDu67FKQhxM2SSw7hkeLCgXMsWoncfURgNBuIxZlVliMTvjqWA0CG68y5hiST2aB2F4Ek4K7VELSITD44eRmSevOFfOM4np9cyVopcRsQOnvNTU5IyZ5SaxCNYkFyRGQ0vPoGtD79Cw60gQX6yW/mWPPnJKIOClIh86d1AVnjCPnCEoEx6UwX6C/Eg/ivJWuo3lB2VxvcDBMHTjJOXRZKMjOGaNCN5KIbEVTHDaeEwHA2sFnpjYDiFZRl2gEesC/1P8o5UkCnBDHSHMLmFrZaUgS+nxj8EHzSXTVsqUZCj9g22DXeaEccFo3KYTfiYIURi/rcWEL5lprcopLVOkQoE0TGEDWuwnGRRDDxwir71QKnOBDRcdNmtIpvTRSCONNNJII4000kgjjTTSSCONNNJI/wsqUxRyEr9nwBRllIJhgsK3AF/j75uqftG8b8nJZbvpycVysWo7ksI3ZRTTbNYrcpKXH/rbrkXOpFvf/OZvl9dzcnpKandzMzwH+fqH7nbVv1v25OwMfwfjmX84KqrdrFvndfe+TH7qvGyvhyGU2g+h0LV83Sw2hFf31P/Xc6XarVbr/tD0nS15ZOvXl9O37awfhjj9wCkhVLW/U10uVPu8XS36NwSKuk3ftc37qqjdve4MqCMDgzcH6n9ZzhctMvLlbqh0SU5K1pqSI4pJ+pmIbciT7QCvxD7r7/uSCeUMI50MWL8gcj/Nugt1O9EicjcXU1rL/Vzsqz3PaPicB1yxo31Wm895Gg713Y3ZyHbMpsnBmI3UP0by6nTKFIgrY6fCqLm6mls5m/G5mF7pKUyVuTojf7/lNVZH1/5OGNVkyMN+dqcZ5bvh3V/iNP61';
addFixture('pdf-signed-openssl', async () => ({ name: 'signed-by-openssl.pdf', type: 'application/pdf', bytes: unzlibSync(fromBase64(OPENSSL_SIGNED_PDF)) }));

// The sample PDF signed in the example itself, with a self-signed certificate made on the spot.
const signer = defineTool(pdfDigitalSign, { id: 'pdf-digital-sign', name: 'Digitally Sign a PDF', description: '', category: 'pdf' });
const selfSignedSample = async (platform: Parameters<typeof runTool>[2]) => {
  const result = await runTool(signer, { input: await fixtures.pdf!(platform!), selfSigned: true, name: 'Ada Lovelace', reason: 'Example' }, platform);
  return { ...result.files![0]!, name: 'signed.pdf' };
};
addFixture('pdf-self-signed', selfSignedSample);
// The same, with one byte inside the signed range changed afterwards (the header's "1.7" becomes "1.6").
addFixture('pdf-signed-changed', async (platform) => {
  const file = await selfSignedSample(platform);
  const bytes = file.bytes.slice();
  bytes[7] = 0x36;
  return { ...file, name: 'changed.pdf', bytes };
});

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
  'pdf-digital-sign': [
    { title: 'self-signed, without a certificate file', args: { input: { fixture: 'pdf' }, selfSigned: true, name: 'Ada Lovelace', reason: 'I approve this document' },
      expect: {
        contains: ['self-signed certificate for "Ada Lovelace"', 'unknown or not verified', 'not a trusted or legal certification', 'Adobe Approved Trust List', 'No timestamp authority'],
        data: { subFilter: 'ETSI.CAdES.detached', signer: 'Ada Lovelace', selfSigned: true, certificate: { subject: 'CN=Ada Lovelace', key: 'RSA 2048' }, trusted: false, timestamp: false, ltv: false, visible: false },
        files: { count: 1, type: 'application/pdf', pdfPages: 3, pdfText: ['Page one', 'Page three'] },
      }, source: 'outputs of this signer pass poppler pdfsig ("Signature is Valid", "Total document signed") and openssl cms -verify' },
    { title: 'with a .p12 certificate made by OpenSSL, in a visible box', args: { input: { fixture: 'pdf' }, certificate: { fixture: 'p12-ec' }, password: 'test-pass', visible: true, page: 1, location: 'London' },
      expect: {
        contains: ['self-signed certificate for "Test Signer EC" (ECDSA P-256, SHA-256)', 'visible box on page 1'],
        data: { signer: 'Test Signer EC', certificate: { subject: 'O=Gruntkit Tests, CN=Test Signer EC', notAfter: '2126-11-17T08:22:51Z' }, visible: { page: 1 } },
        files: { count: 1, pdfPages: 3, pdfText: ['Page two'] },
      }, source: 'certificate file made by OpenSSL 4.1' },
    { title: 'a wrong certificate password is refused', args: { input: { fixture: 'pdf' }, certificate: { fixture: 'p12-ec' }, password: 'guess' }, expect: { error: 'password' } },
  ],
  'pdf-verify-signature': [
    { title: 'a PDF signed in this example (self-signed)', args: { input: { fixture: 'pdf-self-signed' } },
      expect: {
        contains: ['1 signature; 1 intact, 0 changed', 'Integrity: intact', 'Identity: not checked against trusted lists', 'Trust chains and revocation are not checked'],
        data: { count: 1, trustChecked: false, revocationChecked: false, signatures: [{ field: 'Signature1', signer: 'Ada Lovelace', selfSigned: true, reason: 'Example', coversWholeFile: true, digestMatches: true, signatureValid: true, integrity: 'intact', identity: 'not checked against trusted lists' }] },
      } },
    { title: 'a signature value made by OpenSSL', args: { input: { fixture: 'pdf-signed-openssl' } },
      expect: { data: { count: 1, signatures: [{ subFilter: 'adbe.pkcs7.detached', signer: 'Test Signer EC', key: 'ECDSA P-256', signingTime: '2026-12-11T08:24:10Z', notBefore: '2026-12-11T08:22:51Z', validAtSigningTime: true, coversWholeFile: true, digestMatches: true, signatureValid: true, integrity: 'intact' }] } },
      source: 'signature made by openssl cms -sign; poppler pdfsig: "Signature is Valid"' },
    { title: 'a byte changed after signing', args: { input: { fixture: 'pdf-signed-changed' } },
      expect: { contains: ['does NOT match', 'Integrity: CHANGED'], data: { count: 1, signatures: [{ coversWholeFile: true, digestMatches: false, integrity: 'changed' }] } },
      source: 'poppler pdfsig reports "Digest Mismatch" for such a file' },
    { title: 'an unsigned PDF', args: { input: { fixture: 'pdf' } }, expect: { contains: ['no digital signatures found'], data: { count: 0, signatures: [] } } },
  ],
};
