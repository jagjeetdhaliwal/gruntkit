// Runs every tool's examples and checks the results. Platform-neutral: the CLI
// runs it in Node and the website runs it in the browser.
import { unzipSync } from 'fflate';
import { examples } from './examples/index.ts';
import { fixtures } from './examples/fixtures.ts';
import type { Example, Expect, FixtureRef } from './examples/types.ts';
import type { Platform } from './platform.ts';
import { UnsupportedError } from './errors.ts';
import { decodeExactPng } from './engines/images/exact-png.ts';
import { runTool, ToolError, type FileData, type Tool, type ToolResult } from './registry.ts';

export interface CaseResult {
  tool: string;
  index: number;
  title?: string;
  ok: boolean;
  /** Why it failed, or "skipped: ..." when the platform lacks a capability. */
  problem?: string;
  ms: number;
}

const isFixture = (value: unknown): value is FixtureRef => typeof value === 'object' && value !== null && 'fixture' in value;

async function resolveArgs(args: Record<string, unknown>, platform: Platform): Promise<Record<string, unknown>> {
  const one = async (value: unknown) => {
    if (!isFixture(value)) return value;
    const make = fixtures[value.fixture];
    if (!make) throw new Error(`unknown fixture "${value.fixture}"`);
    return make(platform);
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) out[key] = Array.isArray(value) ? await Promise.all(value.map(one)) : await one(value);
  return out;
}

/**
 * True when `actual` has everything in `expected` (objects partially, everything else exactly).
 * Numbers may differ by less than 1e-9, unless `exact` is set (a money amount, say, where a cent
 * lost to rounding must show).
 */
export function matches(actual: unknown, expected: unknown, exact = false): boolean {
  if (expected === null || typeof expected !== 'object') return Object.is(actual, expected) || (!exact && typeof expected === 'number' && typeof actual === 'number' && Math.abs(actual - expected) < 1e-9);
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((item, i) => matches(actual[i], item, exact));
  if (actual === null || typeof actual !== 'object') return false;
  // Own keys only: an expected "__proto__" or "constructor" must not match what every object inherits.
  return Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) && matches((actual as Record<string, unknown>)[key], value, exact));
}

async function checkFiles(files: FileData[], expect: NonNullable<Example['expect']['files']>, platform: Platform): Promise<string | undefined> {
  if (expect.count !== undefined && files.length !== expect.count) return `expected ${expect.count} files, got ${files.length}`;
  for (const file of files) {
    if (expect.type && file.type !== expect.type) return `${file.name}: type ${file.type}, expected ${expect.type}`;
    if (expect.image || expect.pixels) {
      if (!platform.graphics) return 'skipped: no graphics to decode the output';
      // A PNG with partial transparency is read exactly: a canvas would round its colours.
      const exact = decodeExactPng(file.bytes);
      const surface = exact ? undefined : await platform.graphics.decode(file.bytes);
      const width = exact?.width ?? surface!.width, height = exact?.height ?? surface!.height;
      if (expect.image && (width !== expect.image.width || height !== expect.image.height)) return `${file.name}: ${width}x${height}, expected ${expect.image.width}x${expect.image.height}`;
      for (const { x, y, rgba, tolerance = 0 } of expect.pixels ?? []) {
        const got = exact ? Array.from(exact.data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)) : Array.from(surface!.context.getImageData(x, y, 1, 1).data);
        if (got.some((value, i) => Math.abs(value - rgba[i]!) > tolerance)) return `${file.name}: pixel (${x}, ${y}) is rgba(${got.join(', ')}), expected rgba(${rgba.join(', ')})${tolerance ? ` within ${tolerance}` : ''}`;
      }
    }
    if (expect.pdfPages !== undefined || expect.pdfText || expect.pdfTextAbsent || expect.pdfLocked !== undefined) {
      if (!platform.pdfReader) return 'skipped: no PDF reader to check the output';
      const pdfjs = await platform.pdfReader();
      const open = (password?: string) => pdfjs.getDocument({ data: file.bytes.slice(), password, verbosity: 0 }).promise;
      if (expect.pdfLocked !== undefined) {
        const locked = await open().then((doc) => (void doc.loadingTask.destroy(), false), (error: { name?: string }) => (error?.name === 'PasswordException' ? true : Promise.reject(error)));
        if (locked !== expect.pdfLocked) return `${file.name}: ${locked ? 'needs' : 'does not need'} a password to open`;
      }
      if (expect.pdfPages !== undefined || expect.pdfText || expect.pdfTextAbsent) {
        const doc = await open(expect.pdfPassword);
        try {
          if (expect.pdfPages !== undefined && doc.numPages !== expect.pdfPages) return `${file.name}: ${doc.numPages} pages, expected ${expect.pdfPages}`;
          let all = '';
          for (let n = 1; n <= doc.numPages && (expect.pdfText || expect.pdfTextAbsent); n++) {
            const content = await (await doc.getPage(n)).getTextContent();
            all += content.items.map((item) => ('str' in item ? item.str : '')).join(' ') + '\n';
          }
          const flat = all.replace(/\s+/g, ' ');
          for (const part of expect.pdfTextAbsent ?? []) if (flat.includes(part)) return `${file.name}: PDF text still contains ${JSON.stringify(part)}`;
          for (const part of expect.pdfText ?? []) if (!flat.includes(part)) return `${file.name}: PDF text does not contain ${JSON.stringify(part)}: ${JSON.stringify(short(flat))}`;
        } finally {
          await doc.loadingTask.destroy();
        }
      }
    }
    for (const part of expect.contains ?? []) {
      if (!new TextDecoder().decode(file.bytes).includes(part)) return `${file.name} does not contain ${JSON.stringify(part)}`;
    }
    if (expect.zip) {
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(file.bytes);
      } catch {
        return `${file.name} is not a zip package`;
      }
      for (const [path, parts] of Object.entries(expect.zip)) {
        const entry = entries[path];
        if (!entry) return `${file.name} has no ${path}: ${short(Object.keys(entries).join(', '))}`;
        const text = new TextDecoder().decode(entry);
        for (const part of parts) if (!text.includes(part)) return `${file.name}: ${path} does not contain ${JSON.stringify(part)}: ${JSON.stringify(short(text))}`;
      }
    }
    if (expect.media || expect.audio) {
      if (!platform.media) return 'skipped: no media support to check the output';
      const { checkMedia } = await import('./engines/media/measure.ts');
      const problem = await checkMedia(file, expect.media, expect.audio, platform).catch((error: unknown) => {
        if (error instanceof UnsupportedError) return `skipped: ${error.message}`;
        throw error;
      });
      if (problem) return problem.startsWith('skipped:') ? problem : `${file.name}: ${problem}`;
    }
  }
  return undefined;
}

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);

/**
 * What is wrong with a tool's answer, measured against an expectation, or undefined when it matches.
 * `noData` skips the `data` check, for adapters that return text and files only (the MCP server).
 */
export async function checkResult(result: ToolResult, expect: Expect, platform: Platform, options: { noData?: boolean } = {}): Promise<string | undefined> {
  if (expect.error !== undefined) return `expected an error containing ${JSON.stringify(expect.error)}, got: ${short(result.text)}`;
  if (expect.text !== undefined && result.text !== expect.text) return `text was ${JSON.stringify(short(result.text))}, expected ${JSON.stringify(short(expect.text))}`;
  for (const part of expect.contains ?? []) if (!result.text.includes(part)) return `text does not contain ${JSON.stringify(part)}: ${JSON.stringify(short(result.text))}`;
  if (expect.matches !== undefined && !new RegExp(expect.matches).test(result.text)) return `text does not match /${expect.matches}/: ${JSON.stringify(short(result.text))}`;
  if (expect.data !== undefined && !options.noData && !matches(result.data, expect.data, expect.exact === true)) return `data ${short(JSON.stringify(result.data))} does not match ${short(JSON.stringify(expect.data))}`;
  if (expect.files) return checkFiles(result.files ?? [], expect.files, platform);
  return undefined;
}

export async function runExample(tool: Tool, example: Example, platform: Platform): Promise<string | undefined> {
  const { expect } = example;
  let result;
  try {
    result = await runTool(tool, await resolveArgs(example.args, platform), platform);
  } catch (error) {
    if (error instanceof ToolError) {
      // A missing capability (no ffmpeg, say) skips even an example that expects some other error.
      if (error instanceof UnsupportedError && !(expect.error !== undefined && error.message.includes(expect.error))) return `skipped: ${error.message}`;
      if (expect.error !== undefined) return error.message.includes(expect.error) ? undefined : `error ${JSON.stringify(error.message)} does not contain ${JSON.stringify(expect.error)}`;
      if (error instanceof UnsupportedError) return `skipped: ${error.message}`;
      return `ToolError: ${error.message}`;
    }
    return `crashed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
  }
  const problem = await checkResult(result, expect, platform);
  if (problem) return problem;
  if (example.then) {
    const problem = await runExample(tool, { args: { ...example.then.args, [example.then.into]: result.text }, expect: example.then.expect }, platform);
    if (problem) return `then: ${problem}`;
  }
  return undefined;
}

/**
 * Runs every example of the tools given, in order. `stopped` is asked before each example: once it answers true
 * no more are run, and the results so far are returned (the website's self-test page stops when it is left).
 */
export async function selftest(tools: Tool[], platform: Platform, onResult?: (result: CaseResult) => void, stopped?: () => boolean): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const tool of tools) {
    if (stopped?.()) break;
    const list = examples[tool.id] ?? [];
    if (list.length === 0) {
      const result = { tool: tool.id, index: 0, ok: false, problem: 'no examples', ms: 0 };
      results.push(result);
      onResult?.(result);
      continue;
    }
    for (const [index, example] of list.entries()) {
      if (stopped?.()) return results;
      const started = performance.now();
      const problem = await runExample(tool, example, platform);
      const result: CaseResult = { tool: tool.id, index, title: example.title, ok: problem === undefined, problem, ms: Math.round(performance.now() - started) };
      results.push(result);
      onResult?.(result);
    }
  }
  return results;
}
