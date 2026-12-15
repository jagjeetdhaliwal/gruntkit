// Drives bergamot-translator's own worker script (translator-worker.js from
// @browsermt/bergamot-translator, MPL-2.0), which answers {id, name, args} messages:
// initialize, loadTranslationModel and translate. The website runs it as a web worker and Node
// as a worker thread (the script has its own Node layer); both hand the model files in here.
import { ToolError, UnsupportedError } from '../../errors.ts';
import type { Translator } from '../../platform.ts';
import { PAIRS } from './translate-models.ts';

/** A run of emoji (with skin tones, joiners and flags) and the same as a global pattern. */
const EMOJI_RUN = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Emoji_Modifier}\p{Regional_Indicator}\p{Extended_Pictographic}\u200d\ufe0f\u20e3]*/u;
const EMOJI_RUNS = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Emoji_Modifier}\p{Regional_Indicator}\p{Extended_Pictographic}\u200d\ufe0f\u20e3]*/gu;

/** The two ends of a worker: send a message, and listen for replies. */
export interface WorkerPort {
  post(message: unknown, transfer?: ArrayBuffer[]): void;
  listen(handler: (data: { id: number; result?: unknown; error?: { message?: string } }) => void): void;
  /** Called when the worker itself fails (it could not start or load its WebAssembly). */
  onFailure(handler: (error: Error) => void): void;
  terminate(): void;
  /** Node: keep the process running while calls are waiting for answers, and let it end when none are. */
  hold?(busy: boolean): void;
}

/**
 * A Translator over a started worker. `file` returns the unpacked bytes of one model file by name
 * (see translate-models.ts); each pair is loaded into the worker once, the first time it is used.
 */
export function bergamotTranslator(start: () => WorkerPort, file: (name: string) => Promise<ArrayBuffer>): Translator {
  let port: WorkerPort | undefined;
  let ready: Promise<void> | undefined;
  let serial = 0;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const loaded = new Map<string, Promise<void>>();

  const reset = (error: Error) => {
    port?.terminate();
    port = undefined;
    ready = undefined;
    loaded.clear();
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  };

  const call = (name: string, args: unknown[], transfer: ArrayBuffer[] = []) => new Promise<unknown>((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    port!.hold?.(true);
    port!.post({ id, name, args }, transfer);
  });

  const boot = () => {
    if (!ready) {
      port = start();
      port.listen(({ id, result, error }) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        if (pending.size === 0) port?.hold?.(false);
        if (error) entry.reject(new Error(error.message ?? 'the translator failed'));
        else entry.resolve(result);
      });
      // A platform that has already put the failure in its own words (the page does) is taken at its word.
      port.onFailure((error) => reset(error instanceof ToolError ? error : new UnsupportedError(`The translator could not start: ${error.message}`)));
      ready = call('initialize', [{ cacheSize: 0 }]).then(() => undefined);
      ready.catch((error: Error) => reset(error));
    }
    return ready;
  };

  const load = (pair: string) => {
    let promise = loaded.get(pair);
    if (!promise) {
      const files = PAIRS[pair];
      if (!files) throw new UnsupportedError(`There is no translation model "${pair}"`);
      promise = (async () => {
        const bytes = Object.fromEntries(await Promise.all(files.map(async (f) => [f.part, await file(f.name)] as const)));
        await boot();
        const lang = { from: pair.slice(0, 2), to: pair.slice(2, 4) };
        await call('loadTranslationModel', [lang, { model: bytes.model, shortlist: bytes.lex, vocabs: [bytes.vocab], config: {} }]);
      })();
      promise.catch(() => loaded.delete(pair));
      loaded.set(pair, promise);
    }
    return promise;
  };

  return {
    async translate(pair, text) {
      await boot();
      await load(pair);
      const lang = { from: pair.slice(0, 2), to: pair.slice(2, 4) };
      // One request per paragraph keeps blank lines and line breaks where they were.
      const parts = text.split(/(\n\s*\n)/);
      // The models drop emoji (they have no words for them), so a paragraph with emoji goes in HTML mode,
      // each emoji run replaced by an empty element that the translator moves along with its words.
      const emoji: string[][] = [];
      const spaced: [boolean, boolean][][] = [];
      const texts = parts.filter((_, i) => i % 2 === 0).map((part, n) => {
        const found: string[] = [];
        emoji[n] = found;
        if (!EMOJI_RUN.test(part)) return { text: part, html: false, qualityScores: false };
        const html = part.replace(/[&<>]/g, (ch) => (ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : '&gt;'))
          .replace(EMOJI_RUNS, (run, at: number, whole: string) => {
            // Spaces the emoji had around it are noted, as the translator attaches the element to a word.
            const k = found.push(run) - 1;
            spaced[n] ??= [];
            spaced[n]![k] = [/\s/.test(whole[at - 1] ?? ' '), /\s/.test(whole[at + run.length] ?? ' ')];
            return `<img id="e${k}">`;
          });
        return { text: html, html: true, qualityScores: false };
      });
      const wanted = texts.filter((t) => t.text.trim() !== '');
      const replies = await call('translate', [{ models: [lang], texts: wanted }]) as { target: { text: string } }[];
      const out = texts.map((t, n) => {
        if (t.text.trim() === '') return t.text;
        const reply = replies[wanted.indexOf(t)]!.target.text;
        if (!t.html) return reply;
        const found = emoji[n]!;
        const used = new Set<number>();
        let back = reply.replace(/(\S?)<img id="e(\d+)">(\S?)/g, (_, before: string, k: string, after: string) => {
          used.add(Number(k));
          const [spaceBefore, spaceAfter] = spaced[n]?.[Number(k)] ?? [false, false];
          return `${before}${before && spaceBefore ? ' ' : ''}${found[Number(k)] ?? ''}${after && spaceAfter ? ' ' : ''}${after}`;
        })
          .replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: '\u00a0' } as Record<string, string>)[e]!);
        // An emoji the translator lost is put back at the end rather than dropped.
        const lost = found.filter((_, k) => !used.has(k));
        if (lost.length) back = `${back.trimEnd()} ${lost.join(' ')}`;
        return back;
      });
      return parts.map((part, i) => (i % 2 === 1 ? part : out[i / 2]!)).join('');
    },
  };
}
