// "Fast web view": a linearised PDF puts the first page and a table of where each
// page lives at the front of the file, so a browser can show page 1 before the rest
// has downloaded. qpdf (Apache-2.0), compiled to WebAssembly, rewrites the file.
import { need, type QpdfInstance } from '../../platform.ts';
import { ToolError, UnsupportedError } from '../../errors.ts';
import type { Engine, FileData } from '../../registry.ts';
import { checkPdfBytes, inputPdf, PDF_MIME, plural, stem } from './util.ts';

/** True when the file starts with a linearisation dictionary, as linearised files must. */
export function isLinearized(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  return /<<[^>]*\/Linearized\s+[\d.]+/.test(head);
}

/** Runs one qpdf command on a fresh instance; returns its exit code and what it printed. */
function qpdf(instance: QpdfInstance, args: string[]): { code: number; output: string[] } {
  let code: number;
  try {
    code = instance.callMain(args);
  } catch (error) {
    // Emscripten reports exit() as an exception carrying the status.
    const status = (error as { status?: number }).status;
    if (typeof status !== 'number') throw error;
    code = status;
  }
  return { code, output: instance.output };
}

/**
 * The part of a password a PDF reader uses: the standard security handler reads at most 127 bytes
 * of UTF-8 (AES-256) or 32 characters (older revisions), and qpdf drops the rest. Cutting it here
 * gives qpdf the same password; an over-long one on qpdf's command line overflows its stack.
 */
export function pdfPassword(password: string): string {
  let bytes = 0;
  let out = '';
  for (const ch of password) {
    bytes += new TextEncoder().encode(ch).length;
    if (bytes > 127) break;
    out += ch;
  }
  return out;
}

const clean = (lines: string[]) => lines.map((line) => line.replace(/^(?:qpdf|this\.program|[\w-]+\.[jt]s): /, '').replace(/\/in\.pdf:?\s*/g, '').trim()).filter(Boolean);

export const pdfLinearize: Engine = {
  id: 'pdf-linearize',
  outputsFiles: true,
  params: {
    input: inputPdf,
    password: { type: 'string', default: '', secret: true, description: 'The password, if the PDF needs one to open; the result keeps the same protection' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    checkPdfBytes(file);
    const libraries = need(platform, 'libraries');
    const before = isLinearized(file.bytes);
    const instance = await libraries.qpdf();
    instance.FS.writeFile('/in.pdf', file.bytes);
    const password = pdfPassword(String(args.password));
    // --deterministic-id makes the same input give the same output, byte for byte; qpdf cannot do that for an encrypted file.
    const encrypted = new TextDecoder('latin1').decode(file.bytes).includes('/Encrypt');
    const run = qpdf(instance, ['--linearize', ...(encrypted ? [] : ['--deterministic-id']), ...(password ? [`--password=${password}`] : []), '--', '/in.pdf', '/out.pdf']);
    // qpdf exits 0 when all is well, 3 when it succeeded with warnings, 2 on errors.
    if (run.code !== 0 && run.code !== 3) {
      const messages = clean(run.output);
      if (messages.some((line) => /invalid password/i.test(line))) throw new ToolError(password ? 'The password is not correct for this PDF' : `${file.name} needs a password to open; give it as "password"`);
      // qpdf's own wording (with its program name) is not for people; say what is wrong with the file.
      if (messages.some((line) => /no pages found/i.test(line))) throw new ToolError(`${file.name} has no pages, so there is nothing to linearize`);
      throw new ToolError(`${file.name} is damaged or incomplete and could not be rewritten`);
    }
    let bytes: Uint8Array;
    try {
      bytes = instance.FS.readFile('/out.pdf').slice();
    } catch {
      throw new UnsupportedError('qpdf finished without writing its output');
    }
    // A second, fresh qpdf checks the result and counts its pages.
    const checker = await libraries.qpdf();
    checker.FS.writeFile('/out.pdf', bytes);
    const check = qpdf(checker, ['--check-linearization', ...(password ? [`--password=${password}`] : []), '/out.pdf']);
    const counter = await libraries.qpdf();
    counter.FS.writeFile('/out.pdf', bytes);
    const count = qpdf(counter, ['--show-npages', ...(password ? [`--password=${password}`] : []), '/out.pdf']);
    const pages = Number(count.output.find((line) => /^\d+$/.test(line.trim())) ?? NaN);
    const valid = check.code === 0 && check.output.some((line) => /no linearization errors/i.test(line));
    if (!valid) throw new ToolError(`${file.name} was rewritten, but the result did not pass qpdf's check; the file may be damaged`);
    const warnings = run.code === 3 ? clean(run.output) : [];
    const name = `${stem(file.name)}-web.pdf`;
    return {
      text: [
        `${name} (${Number.isFinite(pages) ? `${plural(pages, 'page')}, ` : ''}${bytes.length} bytes): linearized for fast web view, checked by qpdf${before ? `; ${file.name} was already linearized and has been rewritten` : ''} (${file.name} was ${file.bytes.length} bytes)`,
        ...warnings.map((line) => `  warning: ${line}`),
      ].join('\n'),
      data: { file: name, pages: Number.isFinite(pages) ? pages : undefined, bytes: bytes.length, inputBytes: file.bytes.length, wasLinearized: before, linearized: isLinearized(bytes), warnings },
      files: [{ name, type: PDF_MIME, bytes }],
    };
  },
};
