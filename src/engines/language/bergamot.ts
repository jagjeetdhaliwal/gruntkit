// Drives bergamot-translator's own worker script (translator-worker.js from
// @browsermt/bergamot-translator, MPL-2.0), which answers {id, name, args} messages:
// initialize, loadTranslationModel and translate. The website runs it as a web worker and Node
// as a worker thread (the script has its own Node layer); both hand the model files in here.
import { UnsupportedError } from '../../errors.ts';
import type { Translator } from '../../platform.ts';
import { PAIRS } from './translate-models.ts';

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
      port.onFailure((error) => reset(new UnsupportedError(`The translator could not start: ${error.message}`)));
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
      const texts = parts.filter((_, i) => i % 2 === 0).map((part) => ({ text: part, html: false, qualityScores: false }));
      const replies = await call('translate', [{ models: [lang], texts: texts.filter((t) => t.text.trim() !== '') }]) as { target: { text: string } }[];
      let next = 0;
      return parts.map((part, i) => (i % 2 === 1 || part.trim() === '' ? part : replies[next++]!.target.text)).join('');
    },
  };
}
