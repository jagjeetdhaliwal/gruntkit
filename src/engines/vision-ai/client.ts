// The calling side of the inference capability, shared by browsers and Node: it starts the
// thread that holds the sessions (host.ts), loads each model file into it once, runs one job at a
// time, and stops the thread when a run takes longer than INFERENCE_LIMIT_MS, so a page or the MCP
// server never waits for ever. The next run starts a fresh thread.
import { ToolError, UnsupportedError } from '../../errors.ts';
import type { Inference } from '../../platform.ts';
import type { HostReply, HostRequest, TensorData } from './host.ts';
import { MODELS, type AiModel, type ModelName } from './models.ts';

/** Longest one model run may take, which is well beyond a run on a slow computer without WebGPU. */
export const INFERENCE_LIMIT_MS = 300_000;

/** The error a cancelled download or run ends with. */
export const STOPPED = 'Stopped before it finished; nothing was changed.';

/** The inference capability as this client offers it, with a way to stop it. */
export interface AiInference extends Inference {
  backend(): string | undefined;
  /** Stops the download or run in progress (it fails with STOPPED) and frees the thread; later runs fail too until the next begin(). */
  cancel(): void;
}

// Shared by the module, not kept per client: the engines reach them through pixels.ts, past the
// platform's wrapper around the client, and a page has one client anyway.
const news = {
  /** The engine's own words for the work; without them, "Running <model>…" follows the start-up. */
  task: undefined as string | undefined,
  /** Set by cancel(), so an engine between two runs (denoise's tiles) stops at its next one. */
  stopped: false,
  announce: undefined as ((text: string) => void) | undefined,
};

/** What the engine is doing ("Estimating depth…"): shown now, and again once a model has started. */
export function working(text: string): void {
  news.task = text;
  news.announce?.(text);
}

/** Called as an engine starts: forgets the last engine's words and an earlier cancel. */
export function begin(): void {
  news.task = undefined;
  news.stopped = false;
}

export interface HostPort {
  post(request: HostRequest, transfer: ArrayBuffer[]): void;
  listen(handler: (reply: HostReply) => void): void;
  /** Called when the thread itself fails, such as running out of memory. */
  onFailure(handler: (error: Error) => void): void;
  terminate(): void;
  /** Node: keep the process alive only while a request is waiting. */
  hold?(busy: boolean): void;
}

export interface ClientOptions {
  /** Starts the thread (and, in browsers, picks WebGPU or WebAssembly). */
  start: () => Promise<HostPort>;
  /** The checked bytes of one file of a model, downloaded on first use. */
  file: (model: AiModel, name: string) => Promise<Uint8Array>;
  /** Progress for people watching ("Loading the model…"). */
  announce?: (text: string) => void;
  /** Called by cancel(), so the caller can abort its downloads. */
  onCancel?: () => void;
  limitMs?: number;
}

export function inferenceClient(options: ClientOptions): AiInference {
  const limit = options.limitMs ?? INFERENCE_LIMIT_MS;
  let port: Promise<HostPort> | undefined;
  let serial = 0;
  let backend: string | undefined;
  const pending = new Map<number, { resolve: (reply: HostReply) => void; reject: (error: Error) => void }>();
  const loaded = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();
  if (options.announce) news.announce = options.announce;

  const reset = (error: Error) => {
    const current = port;
    port = undefined;
    loaded.clear();
    void current?.then((p) => p.terminate(), () => undefined);
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  };

  const thread = () => (port ??= options.start().then((p) => {
    p.listen((reply) => {
      const entry = pending.get(reply.id);
      if (!entry) return;
      pending.delete(reply.id);
      if (pending.size === 0) p.hold?.(false);
      entry.resolve(reply);
    });
    p.onFailure((error) => reset(new ToolError(`The model stopped unexpectedly: ${error.message}. Try a smaller image.`)));
    return p;
  }, (error: unknown) => { port = undefined; throw error; }));

  type Body = HostRequest extends infer R ? R extends HostRequest ? Omit<R, 'id'> : never : never;
  const call = async (request: Body, transfer: ArrayBuffer[], what: string): Promise<HostReply & { ok: true }> => {
    const p = await thread();
    const id = ++serial;
    const reply = await new Promise<HostReply>((resolve, reject) => {
      const timer = setTimeout(() => reset(new ToolError(`${what} was still running after ${limit / 1000} seconds, so it was stopped. Try a smaller image.`)), limit);
      pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      p.hold?.(true);
      p.post({ ...request, id } as HostRequest, transfer);
    });
    if (!reply.ok) throw new ToolError(`${what} failed: ${reply.message}`);
    if (reply.backend) backend = reply.backend;
    return reply;
  };

  const load = async (model: AiModel, name: string) => {
    const key = `${model.name}/${name}`;
    if (loaded.has(key)) return key;
    // One model's sessions at a time: loading another model's frees the memory of the last one's.
    const others = [...loaded].filter((k) => !k.startsWith(`${model.name}/`));
    if (others.length) { await call({ op: 'drop', keys: others }, [], 'Freeing memory'); for (const k of others) loaded.delete(k); }
    const bytes = await options.file(model, name);
    const external = model.files.filter((f) => f.name.startsWith(`${name}.`) && f.name.endsWith('.data'));
    const data = await Promise.all(external.map(async (f) => ({ path: f.name, data: await options.file(model, f.name) })));
    options.announce?.(`Starting ${model.title.split(' (')[0]}…`);
    await call({ op: 'load', key, model: bytes, external: data.length ? data : undefined }, [bytes.buffer as ArrayBuffer, ...data.map((d) => d.data.buffer as ArrayBuffer)], `Loading ${model.title.split(' (')[0]}`);
    loaded.add(key);
    options.announce?.(news.task ?? `Running ${model.title.split(' (')[0]}…`);
    return key;
  };

  return {
    run(name: ModelName, file: string, feeds: Record<string, TensorData>, outputs?: string[]) {
      const model: AiModel = MODELS[name];
      if (!model.files.some((f) => f.name === file)) return Promise.reject(new UnsupportedError(`${file} is not a file of the ${name} model`));
      const job = queue.then(async () => {
        if (news.stopped) throw new ToolError(STOPPED);
        const key = await load(model, file);
        // Feeds are copied, not moved: an engine may pass the same tensor to several runs.
        const reply = await call({ op: 'run', key, feeds, outputs }, [], model.title.split(' (')[0]!);
        return reply.outputs!;
      });
      queue = job.catch(() => undefined);
      return job;
    },
    file(name: ModelName, file: string) {
      const model: AiModel = MODELS[name];
      if (!model.files.some((f) => f.name === file)) return Promise.reject(new UnsupportedError(`${file} is not a file of the ${name} model`));
      if (news.stopped) return Promise.reject(new ToolError(STOPPED));
      return options.file(model, file);
    },
    backend: () => backend,
    cancel() {
      news.stopped = true;
      news.task = undefined;
      options.onCancel?.();
      reset(new ToolError(STOPPED));
    },
  };
}
