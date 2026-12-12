import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, degrees } from 'pdf-lib';
import { runTool, ToolError, type FileData, type ToolResult } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { parseDer, readOid, type Asn1 } from '../src/engines/pdf/der.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { pdfSecurityTools } from '../src/tools/pdf-security.ts';

// pdf-digital-sign and pdf-verify-signature. Outputs of the signer were also checked with poppler's pdfsig
// ("Signature is Valid", "Total document signed") and `openssl cms -verify`; the examples carry a signature
// made by OpenSSL for the verifier.

// A PKCS #12 file written by OpenSSL 4.1 the old way (PBE-SHA1-3DES for key and certificate, SHA-1 MAC), as many
// exported certificates still are: "CN=Test Signer RSA, O=Gruntkit Tests, C=GB", RSA 2048, password "test-pass".
const OPENSSL_RSA_3DES_P12 = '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';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const tool = pdfSecurityTools.find((candidate) => candidate.id === id);
  assert.ok(tool, `tool ${id} exists`);
  return runTool(tool, args, platform);
};
const sign = async (args: Record<string, unknown>): Promise<{ result: ToolResult; file: FileData }> => {
  const result = await call('pdf-digital-sign', args);
  assert.equal(result.files?.length, 1);
  return { result, file: result.files![0]! };
};
interface SignatureReport {
  integrity: string; coversWholeFile: boolean; bytesAfterSignature: number; digestMatches?: boolean; signatureValid?: boolean;
  selfSigned?: boolean; signer?: string; field?: string; signingTimeSource?: string;
}
const verify = async (file: FileData) => {
  const result = await call('pdf-verify-signature', { input: file });
  return { text: result.text, signatures: (result.data as { signatures: SignatureReport[] }).signatures };
};
const rejects = (args: Record<string, unknown>, pattern: RegExp) =>
  assert.rejects(call('pdf-digital-sign', args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');
const sample = () => fixtures.pdf!(platform);
const rsaP12: FileData = { name: 'rsa.p12', type: 'application/x-pkcs12', bytes: fromBase64(OPENSSL_RSA_3DES_P12) };

/** The CMS value of the last signature in a file. */
function lastCms(bytes: Uint8Array): Asn1 {
  const text = latin1(bytes);
  const match = [...text.matchAll(/\/ByteRange \[\s*0 (\d+) (\d+) (\d+)\s*\]/g)].at(-1)!;
  const hex = text.slice(Number(match[1]) + 1, Number(match[2]) - 1);
  return parseDer(Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16)));
}
function signedAttributeTypes(cms: Asn1): string[] {
  const signedData = cms.children[1]!.children[0]!;
  const signerInfo = signedData.children.at(-1)!.children[0]!;
  return signerInfo.children.find((node) => node.tag === 0xa0)!.children.map((attr) => readOid(attr.children[0]!));
}

test('signs with a legacy 3DES PKCS #12 from OpenSSL; the original bytes are kept and the signature verifies', async () => {
  const input = await sample();
  const { result, file } = await sign({ input, certificate: rsaP12, password: 'test-pass', reason: 'Approved', location: 'Leeds', contactInfo: 'signer@example.com' });
  assert.deepEqual(file.bytes.subarray(0, input.bytes.length), input.bytes, 'incremental update: the input is a prefix of the output');
  assert.match(result.text, /RSA 2048, SHA-256/);
  assert.equal((result.data as { signer: string }).signer, 'Test Signer RSA');
  const [report] = (await verify(file)).signatures;
  assert.equal(report!.integrity, 'intact');
  assert.equal(report!.coversWholeFile, true);
  assert.equal(report!.selfSigned, true);
  // The certificate password appears nowhere in what the tool returns.
  assert.ok(!JSON.stringify({ text: result.text, data: result.data }).includes('test-pass'));
  assert.ok(!latin1(file.bytes).includes('test-pass'));
  assert.equal((await PDFDocument.load(file.bytes)).getPageCount(), 3);
});

test('PAdES leaves out the signing-time attribute; adbe.pkcs7.detached carries it; both carry signing-certificate-v2', async () => {
  const input = await sample();
  const pades = signedAttributeTypes(lastCms((await sign({ input, selfSigned: true, name: 'A' })).file.bytes));
  assert.deepEqual([...pades].sort(), ['1.2.840.113549.1.9.16.2.47', '1.2.840.113549.1.9.3', '1.2.840.113549.1.9.4'].sort());
  const { file } = await sign({ input, selfSigned: true, name: 'A', subFilter: 'adbe.pkcs7.detached' });
  assert.ok(signedAttributeTypes(lastCms(file.bytes)).includes('1.2.840.113549.1.9.5'));
  assert.match(latin1(file.bytes), /\/SubFilter \/adbe\.pkcs7\.detached/);
  assert.match((await verify(file)).signatures[0]!.signingTimeSource!, /signing-time attribute/);
});

test('a second signature keeps the first one valid and reports the later change', async () => {
  const first = (await sign({ input: await sample(), selfSigned: true, name: 'First Person' })).file;
  const { result, file } = await sign({ input: first, certificate: rsaP12, password: 'test-pass', visible: true });
  assert.match(result.text, /1 earlier signature/);
  const { signatures } = await verify(file);
  assert.equal(signatures.length, 2);
  assert.equal(signatures[0]!.field, 'Signature1');
  assert.equal(signatures[0]!.integrity, 'changed-after-signing');
  assert.equal(signatures[0]!.signatureValid, true);
  assert.equal(signatures[0]!.coversWholeFile, false);
  assert.ok(signatures[0]!.bytesAfterSignature > 0);
  assert.equal(signatures[1]!.field, 'Signature2');
  assert.equal(signatures[1]!.coversWholeFile, true);
  assert.equal(signatures[1]!.integrity, 'intact');
});

test('bytes appended after signing are reported; a changed byte breaks the digest', async () => {
  const { file } = await sign({ input: await sample(), selfSigned: true, name: 'A' });
  const appended = { ...file, bytes: new Uint8Array([...file.bytes, ...new TextEncoder().encode('% appended later\n')]) };
  const appendedReport = await verify(appended);
  const [later] = appendedReport.signatures;
  assert.equal(later!.integrity, 'changed-after-signing');
  assert.match(appendedReport.text, /0 intact, 0 changed, 1 valid for what it signs but the file was changed after signing/);
  assert.match(appendedReport.text, /Integrity: the signed part is intact, but the file was CHANGED after signing/);
  assert.equal(later!.coversWholeFile, false);
  assert.equal(later!.bytesAfterSignature, 17);
  const changed = file.bytes.slice();
  changed[changed.length - 3]! ^= 1; // inside the second signed range ("%%EOF")
  const report = await verify({ ...file, bytes: changed });
  assert.equal(report.signatures[0]!.digestMatches, false);
  assert.equal(report.signatures[0]!.integrity, 'changed');
  assert.match(report.text, /Integrity: CHANGED/);
});

test('signs a file with a cross-reference stream, with a visible box on a rotated page and a picture', async () => {
  const doc = await PDFDocument.load((await sample()).bytes);
  doc.getPage(0).setRotation(degrees(90));
  const input = { name: 'rotated.pdf', type: 'application/pdf', bytes: await doc.save({ useObjectStreams: true }) };
  const { result, file } = await sign({ input, selfSigned: true, name: 'Rotated', visible: true, page: 1, image: await fixtures.png!(platform), width: 240, height: 80 });
  // 72 pt from the left and bottom of the displayed (turned) page: the right-hand strip of the unrotated 612 x 792 page.
  assert.deepEqual((result.data as { visible: unknown }).visible, { page: 1, rect: [460, 72, 540, 312] });
  assert.match(latin1(file.bytes.subarray(input.bytes.length)), /\/Type \/XRef/);
  const signed = await PDFDocument.load(file.bytes);
  assert.equal(signed.getPage(0).getRotation().angle, 90);
  assert.deepEqual(signed.getForm().getFields().map((field) => field.getName()), ['Signature1']);
  assert.equal((await verify(file)).signatures[0]!.integrity, 'intact');
});

test('refuses unclear or impossible requests', async () => {
  const input = await sample();
  await rejects({ input }, /certificate.*selfSigned/);
  await rejects({ input, selfSigned: true }, /"name" is required/);
  await rejects({ input, selfSigned: true, name: 'A', certificate: rsaP12 }, /not both/);
  await rejects({ input, selfSigned: true, name: 'A', password: 'x' }, /password/);
  await rejects({ input, certificate: rsaP12, password: 'wrong' }, /password for rsa\.p12 is wrong/);
  await rejects({ input, certificate: input, password: 'x' }, /not a PKCS #12/);
  await rejects({ input, selfSigned: true, name: 'A', image: await fixtures.png!(platform) }, /visible/);
  await rejects({ input, selfSigned: true, name: 'A', visible: true, x: 500, width: 200 }, /does not fit/);
  await rejects({ input, selfSigned: true, name: 'A', visible: true, text: 'Signed 中' }, /cannot draw/);
  const locked = (await call('pdf-protect', { input, userPassword: 'pw' })).files![0]!;
  await rejects({ input: locked, selfSigned: true, name: 'A' }, /password-protected/);
});
