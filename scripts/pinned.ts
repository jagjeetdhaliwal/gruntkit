// The clock, the dice and the network, held still for the worked examples a page is built with
// (scripts/page-examples.ts says what is done with them). Import this module before any code that is to be pinned:
// its stand-ins go in as it loads, and a library that took the real `randomBytes` before then keeps it.
//
// Every pinned run has the clock at one fixed instant, random numbers from one fixed sequence and the network
// closed, and reports what it used, counted where it is asked for (the calls themselves), never guessed by running
// twice and comparing: two random runs agree by chance often enough (a pick of 2 names from 3: one build in six)
// for a page to show a chance result on some builds and none on others.
//
// What the counting cannot see: code that runs outside this thread (FFmpeg and pandoc as programs, the libraries
// that run in worker threads). A caller that knows it is handing work to one says so with `wentOutside`.
import nodeCrypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';

/** The instant every page example is run at: Thursday 15 January 2026, 10:20:30 UTC. */
export const BUILD_CLOCK = Date.UTC(2026, 0, 15, 10, 20, 30);
/**
 * A second instant, for runs that read the clock: Saturday 7 August 2032, 21:43:57 UTC. Every field differs from
 * BUILD_CLOCK's (year, leap year or not, month, season, day, weekday, working day or weekend, hour, morning or
 * evening, minute, second), so a result that says anything about the date says something else here.
 */
export const OTHER_CLOCK = Date.UTC(2032, 7, 7, 21, 43, 57);
/** Where the fixed sequence of random numbers starts. */
export const BUILD_SEED = 0x6772_6e74;

/** What one run asked for: how many times it drew random numbers, read the clock, tried the network, and so on. */
export interface Uses {
  /** Calls for random numbers that were answered from the fixed sequence. */
  random: number;
  /** Calls whose randomness cannot be replaced: keys, signatures and padding made inside the platform's crypto. */
  unpinned: number;
  /** Reads of the current time (it was BUILD_CLOCK, or the instant the run was given). */
  clock: number;
  /** Requests to the network: each was refused. */
  network: number;
  /** Calls into code this thread cannot watch: a program (FFmpeg, pandoc) or a worker thread. */
  outside: number;
  /** What those calls were to, by the name of the platform's capability ("media", "pandoc", "heavy step"). */
  via?: string[];
}

/**
 * mulberry32: small, fast, and the same numbers from the same seed everywhere. `mirrored` gives the same sequence
 * turned over (each number x as 1 - x, each byte b as 255 - b): where the plain one flips heads, this one flips tails.
 */
function sequence(seed: number, mirrored = false): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const drawn = (t ^ (t >>> 14)) >>> 0;
    return (mirrored ? ~drawn >>> 0 : drawn) / 4294967296;
  };
}

/** The run under way, if any: the stand-ins below answer for it, and pass everything else through untouched. */
let active: { uses: Uses; next: () => number; at: number } | undefined;

const fill = (bytes: Uint8Array): void => { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(active!.next() * 256); };
const uuid = (): `${string}-${string}-${string}-${string}-${string}` => {
  const bytes = new Uint8Array(16);
  fill(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** WebCrypto algorithms whose results differ on every call: a new key, a random nonce or random padding inside. */
const RANDOM_ALGORITHM = /^(ECDSA|RSA-PSS|RSA-OAEP)$/i;
const algorithmName = (algorithm: unknown): string => (typeof algorithm === 'string' ? algorithm : String((algorithm as { name?: unknown } | undefined)?.name ?? ''));

type AnyFunction = (...given: never[]) => unknown;
/** node:crypto as an object whose functions can be swapped (the module's own exports object). */
const nodeRandom = nodeCrypto as unknown as Record<string, AnyFunction>;
/** node:crypto functions that make something new on every call and take no seed. */
const NODE_UNPINNED = ['generateKeyPair', 'generateKeyPairSync', 'generateKey', 'generateKeySync', 'generatePrime', 'generatePrimeSync', 'createSign', 'sign', 'publicEncrypt', 'privateEncrypt', 'createECDH', 'createDiffieHellman', 'createDiffieHellmanGroup', 'getDiffieHellman'] as const;

/**
 * node:crypto's random functions, swapped once for versions that answer from the fixed sequence while a pinned run
 * is under way and are the originals at any other time. (Libraries written for Node ask node:crypto, not the
 * `crypto` global; swapping per run would need Node to re-read the module's exports each time.)
 */
function installNodeCrypto(): void {
  const real = { ...nodeRandom };
  const whenPinned = <F extends AnyFunction>(name: string, pinned: F): void => {
    const original = real[name];
    if (typeof original !== 'function') return;
    nodeRandom[name] = function swapped(this: unknown, ...given: never[]) { return active ? (pinned as AnyFunction).apply(this, given) : original.apply(this, given); } as AnyFunction;
  };
  const drew = () => { active!.uses.random += 1; };
  whenPinned('randomBytes', ((size: number, done?: (error: null, bytes: Buffer) => void) => {
    drew();
    const bytes = Buffer.alloc(size);
    fill(bytes);
    if (done) { queueMicrotask(() => done(null, bytes)); return undefined; }
    return bytes;
  }) as AnyFunction);
  const fillPart = (target: ArrayBufferView, offset = 0, size?: number) => {
    drew();
    const whole = new Uint8Array(target.buffer, target.byteOffset, target.byteLength);
    fill(whole.subarray(offset, size === undefined ? undefined : offset + size));
    return target;
  };
  whenPinned('randomFillSync', fillPart as AnyFunction);
  whenPinned('randomFill', ((target: ArrayBufferView, ...rest: unknown[]) => {
    const done = rest.pop() as (error: null, target: ArrayBufferView) => void;
    fillPart(target, rest[0] as number | undefined, rest[1] as number | undefined);
    queueMicrotask(() => done(null, target));
  }) as AnyFunction);
  whenPinned('randomInt', ((...given: unknown[]) => {
    drew();
    const done = typeof given.at(-1) === 'function' ? (given.pop() as (error: null, value: number) => void) : undefined;
    const [min, max] = given.length > 1 ? (given as [number, number]) : [0, given[0] as number];
    const value = min + Math.floor(active!.next() * (max - min));
    if (done) { queueMicrotask(() => done(null, value)); return undefined; }
    return value;
  }) as AnyFunction);
  whenPinned('randomUUID', (() => { drew(); return uuid(); }) as AnyFunction);
  for (const name of NODE_UNPINNED) {
    const original = real[name];
    if (typeof original !== 'function') continue;
    nodeRandom[name] = function counted(this: unknown, ...given: never[]) { if (active) active.uses.unpinned += 1; return original.apply(this, given); } as AnyFunction;
  }
  syncBuiltinESMExports();
}

/** The clock at the run's instant, counting each read of the current time. Dates made from a given value are the real thing. */
function pinnedDate(Real: DateConstructor): DateConstructor {
  function Pinned(this: unknown, ...given: unknown[]): unknown {
    if (!new.target) { if (active) active.uses.clock += 1; return new Real(active?.at ?? Real.now()).toString(); }
    if (given.length === 0) {
      if (active) active.uses.clock += 1;
      return Reflect.construct(Real, [active?.at ?? Real.now()], new.target);
    }
    return Reflect.construct(Real, given, new.target);
  }
  Object.setPrototypeOf(Pinned, Real);
  Pinned.prototype = Real.prototype;
  Pinned.now = () => { if (active) active.uses.clock += 1; return active?.at ?? Real.now(); };
  Pinned.parse = Real.parse;
  Pinned.UTC = Real.UTC;
  return Pinned as unknown as DateConstructor;
}

/**
 * Puts the stand-ins in place, once, as this module loads: the clock, Math.random, the `crypto` global, node:crypto
 * and fetch. Each asks, when it is called, whether a pinned run is under way: if so it answers for that run and
 * counts the call, and if not it is the real thing. They stay for the life of the process, so code that keeps hold
 * of one (a library that takes `crypto.getRandomValues` once and calls it for ever) is still counted in every later
 * run, as long as this module was loaded before that code: import it first.
 */
function install(): void {
  // Dates written without a zone are read in the machine's own: one zone for every build, wherever it is made.
  process.env.TZ = 'UTC';
  installNodeCrypto();
  globalThis.Date = pinnedDate(Date);
  const realRandom = Math.random;
  Math.random = () => { if (!active) return realRandom(); active.uses.random += 1; return active.next(); };
  const web = globalThis.crypto;
  const real = { getRandomValues: web.getRandomValues.bind(web), randomUUID: web.randomUUID.bind(web) };
  const own = (target: object, name: string, value: unknown) => Object.defineProperty(target, name, { value, writable: true, configurable: true });
  own(web, 'getRandomValues', <A extends ArrayBufferView | null>(array: A): A => {
    if (!active) return real.getRandomValues(array as never) as A;
    active.uses.random += 1;
    if (array) fill(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    return array;
  });
  own(web, 'randomUUID', () => { if (!active) return real.randomUUID(); active.uses.random += 1; return uuid(); });
  const subtle = web.subtle as unknown as Record<string, (...given: unknown[]) => unknown>;
  const realSubtle = { generateKey: subtle.generateKey!, sign: subtle.sign!, encrypt: subtle.encrypt!, wrapKey: subtle.wrapKey! };
  own(subtle, 'generateKey', (...given: unknown[]) => { if (active) active.uses.unpinned += 1; return realSubtle.generateKey.apply(web.subtle, given); });
  for (const name of ['sign', 'encrypt', 'wrapKey'] as const) {
    own(subtle, name, (...given: unknown[]) => {
      if (active && RANDOM_ALGORITHM.test(algorithmName(given[name === 'wrapKey' ? 3 : 0]))) active.uses.unpinned += 1;
      return realSubtle[name].apply(web.subtle, given);
    });
  }
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((...given: Parameters<typeof fetch>) => {
    if (!active) return realFetch(...given);
    active.uses.network += 1;
    return Promise.reject(new TypeError('fetch failed: pages are built without the network'));
  }) as typeof fetch;
}

/**
 * Runs `work` pinned: the clock at `at`, random numbers from the fixed sequence that starts at `seed` (turned over
 * when `mirrored`), no network.
 * Says what the work used. One run at a time: the stand-ins are global, as the clock and the dice are.
 */
export async function pinned<T>(work: () => T | Promise<T>, { at = BUILD_CLOCK, seed = BUILD_SEED, mirrored = false }: { at?: number; seed?: number; mirrored?: boolean } = {}): Promise<{ value?: T; error?: unknown; uses: Uses }> {
  if (active) throw new Error('pinned: a pinned run is already under way');
  const uses: Uses = { random: 0, unpinned: 0, clock: 0, network: 0, outside: 0 };
  active = { uses, next: sequence(seed, mirrored), at };
  try {
    return { value: await work(), uses };
  } catch (error) {
    return { error, uses };
  } finally {
    active = undefined;
  }
}

/** Says that the run under way (if any) has called code this thread cannot watch, and what it called (a program or a worker thread). */
export const wentOutside = (what: string): void => {
  if (!active) return;
  active.uses.outside += 1;
  if (!(active.uses.via ??= []).includes(what)) active.uses.via.push(what);
};

install();
