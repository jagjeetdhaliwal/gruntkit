// Regression tests for the by-hand review of the PDF and office-to-PDF tools (test/manual/batches/tools-pdf-04.json):
// what the probe cases cannot check, such as a param's flags or the note shown above a result.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};

test('every PDF password is a secret param: masked on the page and left out of example commands', () => {
  const passwords: [string, string[]][] = [
    ['pdf-protect', ['userPassword', 'ownerPassword', 'currentPassword']],
    ['pdf-restrict', ['ownerPassword', 'currentPassword']],
    ['pdf-unlock', ['password']],
    ['pdf-change-password', ['currentPassword', 'userPassword', 'ownerPassword']],
    ['pdf-linearize', ['password']],
  ];
  for (const [id, names] of passwords) for (const name of names) assert.equal(getTool(id)!.params[name]!.secret, true, `${id} ${name}`);
});

test('pdf-restrict starts with copying and editing forbidden, so its starting form is valid', () => {
  const params = getTool('pdf-restrict')!.params;
  assert.equal(params.copy!.default, false);
  assert.equal(params.modify!.default, false);
  // pdf-protect still starts with nothing restricted.
  assert.equal(getTool('pdf-protect')!.params.copy!.default, true);
});

test('pdf-to-markdown says above the result how many repeated lines it left out', async () => {
  const lines = (n: number) => `BT /F1 20 Tf 50 780 Td (Chapter ${n}: Results) Tj ET BT /F1 11 Tf 50 740 Td (Body text on page ${n}.) Tj ET BT /F1 9 Tf 50 30 Td (Quarterly report | ${n}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let n = 1; n <= 3; n++) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(`<< /Length ${lines(n).length} >>\nstream\n${lines(n)}\nendstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const input = { name: 'report.pdf', type: 'application/pdf', bytes: new TextEncoder().encode(pdf) };
  const result = await call('pdf-to-markdown', { input });
  assert.match(result.text, /# Chapter 1: Results[\s\S]*# Chapter 3: Results/);
  assert.doesNotMatch(result.text, /Quarterly report/);
  assert.equal(result.note, '3 repeated lines left out (page numbers, running heads and footers); turn off "dropRepeated" to keep them.');
  const kept = await call('pdf-to-markdown', { input, dropRepeated: false });
  assert.equal(kept.note, undefined);
  assert.match(kept.text, /Quarterly report \| 2/);
});
