// Runs worked examples for the pages built ahead of time (scripts/prerender.ts) so that the same source gives the
// same page on every build. A page's fingerprint, and with it the date in the sitemap, moves only when its content
// does, so nothing a page shows may depend on when it was built or on chance.
//
// Every run made here is pinned (scripts/pinned.ts): the clock is held at one fixed instant, random numbers come
// from one fixed sequence, the network is closed, and the run says what it used.
//
//   used random numbers   run again with other fixed sequences: when what a page would show follows them, it is
//                         shown only as "one possible result" (or left out; scripts/prerender.ts decides)
//   read the clock        run again at a second instant that differs in every field: shown only when what a page
//                         would show is the same at both, otherwise left out as depending on the date
//   called a program or a worker thread (FFmpeg, pandoc), where nothing can be counted
//                         shown; run twice and compared when a check is asked for (see runForPage)
//   reached the network   left out
//   randomness that cannot be replaced (a key pair made by the platform's own crypto)   left out
//
// test/page-examples.test.ts holds the examples the pages show to these rules.
import { BUILD_CLOCK, BUILD_SEED, OTHER_CLOCK, pinned, wentOutside, type Uses } from './pinned.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { detect, imageSize } from '../src/engines/files/detect.ts';
import { readZipDirectory } from '../src/engines/files/zip.ts';
import type { FixtureRef } from '../src/examples/types.ts';
import type { Platform } from '../src/platform.ts';
import { ParamError, runTool, ToolError, UnsupportedError, type Args, type FileData, type Tool } from '../src/registry.ts';
import type { FileNote } from '../web/src/views.ts';
import { sampleFile, sampleIs } from './page-samples.ts';

export { BUILD_CLOCK, BUILD_SEED, OTHER_CLOCK, pinned, type Uses } from './pinned.ts';

// ----- the platform pages are built with -----

/** Capabilities that run outside this thread, where the clock and the dice cannot be pinned or counted. */
const OUTSIDE = ['media', 'pandoc', 'heavy', 'fontTools', 'translator', 'grammar', 'jq', 'stylesheets', 'symbolic', 'typescriptCheck', 'regexTimer'] as const;

/**
 * The Node platform as pages are built with it:
 *   no network (exchange rates, breach checks), whatever the example asks for;
 *   no neural-network models: a run takes seconds to a minute each, and its numbers are not the same on every machine;
 *   no files from the user's cache folder: what a build shows must not depend on what was downloaded there since
 *   the last one (a checkout's own vendor-build/ and node_modules are used as they are);
 *   and each call into code outside this thread counted.
 */
export async function pagePlatform(): Promise<Platform> {
  process.env.GRUNTKIT_NO_DOWNLOAD = '1';
  process.env.XDG_CACHE_HOME = join(tmpdir(), 'gruntkit-page-build-no-cache');
  const { nodePlatform } = await import('../src/node/platform.ts');
  const { pwnedRange: _pwned, exchangeRates: _rates, inference: _models, ...kept } = await nodePlatform();
  const counted = <T>(name: string, thing: T): T => {
    // A capability called with the kind of job first (heavy: "step", "midi") is named with it.
    const said = (given: unknown[]) => wentOutside(typeof given[0] === 'string' && /^[\w-]{1,24}$/.test(given[0]) ? `${name} ${given[0]}` : name);
    if (typeof thing === 'function') return ((...given: unknown[]) => { said(given); return (thing as (...all: unknown[]) => unknown)(...given); }) as T;
    if (!thing || typeof thing !== 'object') return thing;
    return new Proxy(thing, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        return typeof value === 'function' ? (...given: unknown[]) => { wentOutside(name); return (value as (...all: unknown[]) => unknown).apply(target, given); } : value;
      },
    });
  };
  const platform: Record<string, unknown> = { ...kept };
  for (const name of OUTSIDE) if (platform[name]) platform[name] = counted(name, platform[name]);
  return platform as Platform;
}

// ----- files in an example -----

const isFixture = (value: unknown): value is FixtureRef => typeof value === 'object' && value !== null && 'fixture' in value;
/** True for an example that takes a sample file. */
export const takesFixture = (args: Record<string, unknown>): boolean => Object.values(args).some((value) => [value].flat().some(isFixture));

const u32be = (bytes: Uint8Array, at: number) => ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
const u32le = (bytes: Uint8Array, at: number) => (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);

/** How long a WAV, FLAC or MP4-family file plays, read from its header; undefined for anything else. */
export function playSeconds(bytes: Uint8Array): number | undefined {
  if (bytes.length >= 12 && tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WAVE') {
    let rate = 0;
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = u32le(bytes, at + 4);
      if (tag(bytes, at) === 'fmt ' && at + 20 <= bytes.length) rate = u32le(bytes, at + 16);
      if (tag(bytes, at) === 'data') return rate > 0 ? Math.min(size, bytes.length - at - 8) / rate : undefined;
      at += 8 + size + (size % 2);
    }
    return undefined;
  }
  if (bytes.length >= 26 && tag(bytes, 0) === 'fLaC' && (bytes[4]! & 0x7f) === 0) {
    const rate = (bytes[18]! << 12) | (bytes[19]! << 4) | (bytes[20]! >> 4);
    const samples = (bytes[21]! & 0x0f) * 2 ** 32 + u32be(bytes, 22);
    return rate > 0 && samples > 0 ? samples / rate : undefined;
  }
  if (bytes.length >= 12 && tag(bytes, 4) === 'ftyp') {
    // moov > mvhd holds the time scale and the length of the whole presentation.
    const find = (from: number, to: number, name: string): [number, number] | undefined => {
      for (let at = from; at + 8 <= to;) {
        const size = u32be(bytes, at) || to - at;
        if (size < 8) return undefined;
        if (tag(bytes, at + 4) === name) return [at + 8, Math.min(to, at + size)];
        at += size;
      }
      return undefined;
    };
    const moov = find(0, bytes.length, 'moov');
    const mvhd = moov && find(moov[0], moov[1], 'mvhd');
    if (!mvhd || mvhd[0] + 32 > bytes.length) return undefined;
    const [scale, length] = bytes[mvhd[0]] === 1
      ? [u32be(bytes, mvhd[0] + 20), u32be(bytes, mvhd[0] + 24) * 2 ** 32 + u32be(bytes, mvhd[0] + 28)]
      : [u32be(bytes, mvhd[0] + 12), u32be(bytes, mvhd[0] + 16)];
    return scale > 0 && length > 0 ? length / scale : undefined;
  }
  return undefined;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/**
 * What a page says of a file in an example: its name, what its content is (as the file inspector names it), its
 * size, and what is cheap to read and true: the pages of a PDF, the pixels of a picture, the seconds of a sound or
 * video, the files in a ZIP, the lines of a text.
 */
export async function fileNote(file: FileData): Promise<FileNote> {
  const { bytes } = file;
  const found = detect(bytes);
  const kind = found.detected?.label ?? (file.type && file.type !== 'application/octet-stream' ? file.type : '');
  const facts: string[] = [];
  const mime = found.detected?.mime ?? '';
  if (mime === 'application/pdf') {
    // pdf-lib tells the console about each object of a damaged PDF it steps over: nothing a build needs to say.
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      facts.push(count((await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount(), 'page'));
    } catch { /* a PDF pdf-lib cannot read still has a name and a size */ } finally { console.warn = warn; }
  } else if (mime === 'image/svg+xml') {
    const head = /<svg\b[^>]*>/.exec(found.text?.text ?? '')?.[0] ?? '';
    const [width, height] = [/\swidth="([\d.]+)(?:px)?"/.exec(head)?.[1], /\sheight="([\d.]+)(?:px)?"/.exec(head)?.[1]];
    if (width && height) facts.push(`${width} × ${height} px`);
  } else if (mime === 'application/zip') {
    try { facts.push(count(readZipDirectory(bytes).filter((entry) => !entry.path.endsWith('/')).length, 'file')); } catch { /* not a ZIP this reader follows */ }
  } else if (found.text && bytes.length > 0) {
    const text = found.text.text;
    facts.push(count(text.split('\n').length - (text.endsWith('\n') ? 1 : 0), 'line'));
  } else {
    const size = imageSize(bytes);
    if (size) facts.push(`${size.width} × ${size.height} px`);
    const seconds = playSeconds(bytes);
    if (seconds !== undefined) facts.push(`${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`);
  }
  return { name: file.name, kind, bytes: bytes.length, ...(facts.length ? { facts } : {}) };
}

interface Sample { file: FileData; note: FileNote }
const made = new Map<string, Sample | { error: unknown }>();
/**
 * A sample file by name (a fixture of the examples, or one the build keeps for a format: scripts/page-samples.ts)
 * with what a page says of it, made once (pinned, like the runs) and handed out as a fresh copy: a tool may change
 * the bytes it is given. Never two at once: a pinned run is the only one under way.
 */
async function sample(name: string, platform: Platform): Promise<Sample> {
  let entry = made.get(name);
  if (!entry) {
    const done = await pinned(() => sampleFile(name, platform));
    entry = 'error' in done ? { error: done.error } : { file: done.value!, note: await fileNote(done.value!) };
    made.set(name, entry);
  }
  if ('error' in entry) throw entry.error;
  return { file: { ...entry.file, bytes: entry.file.bytes.slice() }, note: entry.note };
}

/** An example's arguments with each sample file made, and what a page says of those files, by argument. */
async function withSamples(args: Record<string, unknown>, platform: Platform): Promise<{ given: Args; inputs: Record<string, FileNote[]> }> {
  const inputs: Record<string, FileNote[]> = {};
  const given: Args = {};
  for (const [key, value] of Object.entries(args)) {
    const refs = [value].flat().filter(isFixture);
    if (refs.length === 0) { given[key] = value as Args[string]; continue; }
    const loaded: Sample[] = [];
    for (const ref of refs) loaded.push(await sample(ref.fixture, platform));
    inputs[key] = loaded.map((each) => each.note);
    given[key] = Array.isArray(value) ? loaded.map((each) => each.file) : loaded[0]!.file;
  }
  return { given, inputs };
}

/** What a page would say of the sample files an example takes, by argument, without running the tool. */
export const samplesOf = async (args: Record<string, unknown>, platform: Platform): Promise<Record<string, FileNote[]>> => (await withSamples(args, platform)).inputs;

/**
 * True when one of the sample files an example takes is the format a page is named for, told from the file's bytes
 * and not from its name (sampleIs). Undefined when a sample cannot be made: the run will say why.
 */
export async function samplesAre(args: Record<string, unknown>, format: string, platform: Platform): Promise<boolean | undefined> {
  for (const value of Object.values(args)) {
    for (const ref of [value].flat().filter(isFixture)) {
      let file: FileData;
      try { ({ file } = await sample(ref.fixture, platform)); } catch { return undefined; }
      if (sampleIs(format, file)) return true;
    }
  }
  return false;
}

// ----- one example, run for a page -----

/** Why an example is not shown on a page. */
export type Skip =
  | 'needs a runtime the build does not have' // UnsupportedError: a model, a program or a library that is not installed
  | 'reaches the network'
  | 'depends on the date'
  | 'random in a way that cannot be pinned'
  | 'not the same on every run'
  | 'the tool refused it'
  | 'failed';

/** An example as a page can show it. */
export interface Ran {
  /** The tool's text, without the line ends it finishes on. */
  text: string;
  /** The sample files that went in, by argument, and the files that came out. */
  inputs: Record<string, FileNote[]>;
  outputs: FileNote[];
  /** True when the run drew random numbers. They came from the fixed sequence. */
  random: boolean;
  /**
   * True when what a page shows of the run follows those numbers: other sequences gave another text or other
   * files. The result is then one of many. False for a run that draws them for what no page shows (the salt of an
   * encrypted PDF, the id inside a file) and for one that draws none.
   */
  chance: boolean;
  /** What the run used (see Uses). A page shows the example only as the rules at the top of this file allow. */
  uses: Uses;
  /** The tool's result as data, kept only when asked for (a converter's table is drawn from it): see runForPage. */
  data?: unknown;
}

export type Outcome = { ran: Ran; skip?: undefined } | { skip: Skip; detail: string; ran?: undefined };

/** The longest one example may take. Past it the build stops: a page must not hold one example on a quiet machine and none on a busy one. */
const RUN_LIMIT_MS = 120_000;

const NOTHING_USED: Uses = { random: 0, unpinned: 0, clock: 0, network: 0, outside: 0 };

/** One pinned run of a tool with an example's arguments, its sample files made first. */
async function once(tool: Tool, args: Record<string, unknown>, platform: Platform, at: number, dice: { seed?: number; mirrored?: boolean } = {}, data = false): Promise<{ ran?: Ran; error?: unknown; uses: Uses }> {
  let made: Awaited<ReturnType<typeof withSamples>>;
  try {
    made = await withSamples(args, platform);
  } catch (error) {
    return { error, uses: NOTHING_USED };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`page examples: ${tool.id} was still running after ${RUN_LIMIT_MS / 1000} seconds with ${JSON.stringify(args).slice(0, 200)}`)), RUN_LIMIT_MS); });
  const done = await Promise.race([pinned(() => runTool(tool, made.given, platform), { at, ...dice }), late]).finally(() => clearTimeout(timer));
  if ('error' in done) return { error: done.error, uses: done.uses };
  const result = done.value!;
  const outputs: FileNote[] = [];
  for (const file of result.files ?? []) outputs.push(await fileNote(file));
  return { ran: { text: result.text.trimEnd(), inputs: made.inputs, outputs, random: done.uses.random > 0, chance: false, uses: done.uses, ...(data ? { data: result.data } : {}) }, uses: done.uses };
}

/** Everything of a run a page can show, as one text: two runs with the same one give the same page. */
const shown = (ran: Ran): string => JSON.stringify([ran.text, ran.inputs, ran.outputs, ran.data]);

/**
 * Runs one example for a page: its sample files made, the run pinned, and the result described.
 *
 * An example that reads the clock is run a second time at OTHER_CLOCK and kept only if a page would show the same.
 * With `twice`, so is one that calls a program or a worker thread, where nothing can be counted: the second run,
 * made later and with the clock of this thread elsewhere, is the one check there is that such a result does not
 * move. It doubles the slowest runs, so a build asks for it only when told to (GRUNTKIT_CHECK_EXAMPLES=1, see
 * scripts/prerender.ts) and test/page-examples.test.ts asks for it on a sample.
 *
 * With `data`, the run keeps the tool's result as data too (Ran.data), for a page that shows figures from it (the
 * rows of a converter's table); the data is then held to the same rules as the text.
 */
export async function runForPage(tool: Tool, args: Record<string, unknown>, platform: Platform, { twice = false, data = false }: { twice?: boolean; data?: boolean } = {}): Promise<Outcome> {
  const first = await once(tool, args, platform, BUILD_CLOCK, {}, data);
  if (first.uses.network > 0) return { skip: 'reaches the network', detail: `${first.uses.network} request${first.uses.network === 1 ? '' : 's'}` };
  if (first.error !== undefined) {
    const detail = first.error instanceof Error ? first.error.message : String(first.error);
    if (first.error instanceof UnsupportedError) return { skip: 'needs a runtime the build does not have', detail };
    if (first.error instanceof ToolError) return { skip: 'the tool refused it', detail };
    return { skip: 'failed', detail };
  }
  const ran = first.ran!;
  if (ran.uses.unpinned > 0) return { skip: 'random in a way that cannot be pinned', detail: `${ran.uses.unpinned} call${ran.uses.unpinned === 1 ? '' : 's'} into the platform's own key making` };
  if (ran.uses.clock > 0 || (twice && ran.uses.outside > 0)) {
    const second = await once(tool, args, platform, OTHER_CLOCK, {}, data);
    if (!second.ran || shown(second.ran) !== shown(ran)) {
      const detail = second.ran ? 'the result differs' : 'it fails';
      return ran.uses.clock > 0 ? { skip: 'depends on the date', detail: `${detail} at another date` } : { skip: 'not the same on every run', detail: `${detail} on a second run` };
    }
  }
  // Drew random numbers: does what a page shows follow them? Counting says that they were drawn, never what for,
  // so the run is made again with other dice: the same sequence turned over (a coin that fell heads falls tails,
  // the first of a list becomes the last), then two more sequences, each both ways up. Every one is fixed, so the
  // answer is the same on every build. A run that fails or differs under any of them is one result of many.
  if (ran.random) {
    for (const dice of OTHER_DICE) {
      const other = await once(tool, args, platform, BUILD_CLOCK, dice, data);
      if (!other.ran || shown(other.ran) !== shown(ran)) { ran.chance = true; break; }
    }
  }
  return { ran };
}

/** The other dice a run that drew random numbers is made with, to see whether its result follows them. */
const OTHER_DICE = [
  { seed: BUILD_SEED, mirrored: true },
  { seed: 0x1234_5678 }, { seed: 0x1234_5678, mirrored: true },
  { seed: 0x9e37_79b9 }, { seed: 0x9e37_79b9, mirrored: true },
];

/** A refusal as a page needs it: the tool's message, and the field it is about when it is about one (ParamError). */
export interface Refusal { message: string; field?: { key: string; empty: boolean } }

/**
 * What a tool says when it refuses an example: its own message, for the examples that are there to show a limit.
 * Undefined when the example does not end in a refusal the same on every build (it ran, crashed, read the clock
 * with another answer, used random numbers, or needed something the build does not have).
 */
export async function refusalForPage(tool: Tool, args: Record<string, unknown>, platform: Platform): Promise<Refusal | undefined> {
  const first = await once(tool, args, platform, BUILD_CLOCK);
  if (!(first.error instanceof ToolError) || first.error instanceof UnsupportedError) return undefined;
  if (first.uses.network > 0 || first.uses.random > 0 || first.uses.unpinned > 0) return undefined;
  if (first.uses.clock > 0) {
    const second = await once(tool, args, platform, OTHER_CLOCK);
    if (!(second.error instanceof ToolError) || second.error.message !== first.error.message) return undefined;
  }
  const { message } = first.error;
  return first.error instanceof ParamError ? { message, field: { key: first.error.key, empty: first.error.empty } } : { message };
}
