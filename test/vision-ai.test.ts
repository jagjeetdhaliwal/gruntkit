// The AI image tools' plumbing, without running a model: model files are downloaded once, checked
// and cached (fetch is mocked); the client loads each file once and stops a run that takes too
// long; and the pixel helpers, colour conversion and token decoding do what the engines rely on.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { STOPPED, begin, inferenceClient, working, type HostPort } from '../src/engines/vision-ai/client.ts';
import { tileNews } from '../src/engines/vision-ai/denoise.ts';
import { labToRgb, rgbToLab } from '../src/engines/vision-ai/colorize.ts';
import { decodeTokens } from '../src/engines/vision-ai/caption.ts';
import type { HostReply, HostRequest } from '../src/engines/vision-ai/host.ts';
import { MODELS, storedFiles, type AiModel } from '../src/engines/vision-ai/models.ts';
import { resizePlane } from '../src/engines/vision-ai/pixels.ts';
import { modelCacheDir, modelFile } from '../src/node/vision-ai.ts';
import { VENDOR_ORIGIN } from '../src/node/vendor-files.ts';
import { ON_DEMAND } from '../src/node/on-demand.ts';
import { ToolError } from '../src/errors.ts';

const body = new TextEncoder().encode('a stand-in model file');
const fake: AiModel = {
  name: 'gk-test-model', version: '00000000', title: 'A test model (nobody)', licence: 'MIT', source: 'https://example.com',
  files: [
    { name: 'model.onnx', url: 'https://example.com/model.onnx', size: body.length, sha256: createHash('sha256').update(body).digest('hex') },
    { name: 'vocab.json', url: 'https://example.com/vocab.json', size: body.length, sha256: createHash('sha256').update(body).digest('hex'), gzip: true },
  ],
};

function withServer(reply: (path: string) => Uint8Array | undefined) {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const bytes = reply(new URL(url).pathname);
    return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>) : new Response('Not found', { status: 404 });
  }) as typeof fetch;
  const cache = mkdtempSync(join(tmpdir(), 'gruntkit-ai-'));
  const before = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  return { asked, done: () => { globalThis.fetch = original; if (before === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = before; rmSync(cache, { recursive: true, force: true }); } };
}



test('a model file is downloaded once from gruntkit.com, checked, and then read from the cache', async () => {
  const server = withServer((path) => (path.endsWith('.gz') ? gzipSync(body) : body));
  try {
    assert.deepEqual(await modelFile(fake, 'model.onnx', []), body);
    assert.deepEqual(await modelFile(fake, 'vocab.json', []), body, 'a gzipped file is unpacked');
    assert.deepEqual(server.asked, [`${VENDOR_ORIGIN}/vendor/gk-test-model/00000000/model.onnx`, `${VENDOR_ORIGIN}/vendor/gk-test-model/00000000/vocab.json.gz`]);
    assert.ok(existsSync(join(modelCacheDir(fake), 'model.onnx')));
    await modelFile(fake, 'model.onnx', [modelCacheDir(fake)]);
    assert.equal(server.asked.length, 2, 'the cached copy is used');
  } finally { server.done(); }
});

test('a model file that does not match its pinned hash is refused and not kept', async () => {
  const server = withServer(() => new TextEncoder().encode('something else entirely'));
  try {
    await assert.rejects(modelFile(fake, 'model.onnx', []), /did not match its pinned size and SHA-256/);
    assert.equal(existsSync(join(modelCacheDir(fake), 'model.onnx')), false);
    await assert.rejects(modelFile(fake, 'other.onnx', []), /not a file of the gk-test-model model/);
  } finally { server.done(); }
});

test('GRUNTKIT_NO_DOWNLOAD stops a model download', async () => {
  const server = withServer(() => body);
  process.env.GRUNTKIT_NO_DOWNLOAD = '1';
  try {
    await assert.rejects(modelFile(fake, 'model.onnx', []), /GRUNTKIT_NO_DOWNLOAD is set/);
    assert.equal(server.asked.length, 0);
  } finally { delete process.env.GRUNTKIT_NO_DOWNLOAD; server.done(); }
});

/** A pretend host thread that answers like host.ts, slowly when asked to. */
function fakePort(log: HostRequest[], delayMs = 0): HostPort {
  let listener: (reply: HostReply) => void = () => undefined;
  return {
    post: (request) => {
      log.push(request);
      const outputs = request.op === 'run' ? { y: { type: 'float32' as const, data: new Float32Array([1, 2]), dims: [2] } } : undefined;
      setTimeout(() => listener({ id: request.id, ok: true, outputs }), delayMs);
    },
    listen: (handler) => { listener = handler; },
    onFailure: () => undefined,
    terminate: () => undefined,
  };
}

test('the client loads each model file once, frees the last model for a new one, and runs jobs in turn', async () => {
  const log: HostRequest[] = [];
  const fetched: string[] = [];
  const client = inferenceClient({ start: async () => fakePort(log), file: async (model, name) => { fetched.push(`${model.name}/${name}`); return new Uint8Array(4); } });
  const x = { type: 'float32' as const, data: new Float32Array([0]), dims: [1] };
  const [a, b] = await Promise.all([client.run('depth-anything', 'model_quantized.onnx', { x }), client.run('depth-anything', 'model_quantized.onnx', { x })]);
  assert.deepEqual(Array.from(a.y!.data as Float32Array), [1, 2]);
  assert.ok(b.y);
  await client.run('modnet', 'model.onnx', { x });
  assert.deepEqual(fetched, ['depth-anything/model_quantized.onnx', 'modnet/model.onnx']);
  assert.deepEqual(log.map((r) => r.op), ['load', 'run', 'run', 'drop', 'load', 'run']);
  await assert.rejects(client.run('modnet', 'nothing.onnx', { x }), /not a file of the modnet model/);
});

test('a run that takes too long is stopped with a clear error, and the next run starts afresh', async () => {
  const log: HostRequest[] = [];
  let starts = 0;
  const client = inferenceClient({ start: async () => { starts++; return fakePort(log, starts === 1 ? 200 : 0); }, file: async () => new Uint8Array(4), limitMs: 50 });
  const x = { type: 'float32' as const, data: new Float32Array([0]), dims: [1] };
  await assert.rejects(client.run('modnet', 'model.onnx', { x }), (error: Error) => error instanceof ToolError && /still running after 0.05 seconds/.test(error.message));
  await client.run('modnet', 'model.onnx', { x });
  assert.equal(starts, 2);
});

test('the SCUNet external weights travel with their graph', async () => {
  const log: HostRequest[] = [];
  const client = inferenceClient({ start: async () => fakePort(log), file: async (_model, name) => new TextEncoder().encode(name) });
  await client.run('scunet', 'scunet_color_real_psnr.onnx', { image: { type: 'float32', data: new Float32Array(1), dims: [1] } });
  const load = log.find((r) => r.op === 'load') as Extract<HostRequest, { op: 'load' }>;
  assert.deepEqual(load.external?.map((e) => e.path), ['scunet_color_real_psnr.onnx.data']);
});

test('after a model starts, the status says what the engine is doing, or that the model is running', async () => {
  const heard: string[] = [];
  const client = inferenceClient({ start: async () => fakePort([]), file: async () => new Uint8Array(4), announce: (text) => heard.push(text) });
  const x = { type: 'float32' as const, data: new Float32Array([0]), dims: [1] };
  begin();
  await client.run('modnet', 'model.onnx', { x });
  assert.deepEqual(heard, ['Starting MODNet portrait matting…', 'Running MODNet portrait matting…']);
  heard.length = 0;
  begin();
  working('Estimating depth…');
  await client.run('depth-anything', 'model_quantized.onnx', { x });
  assert.deepEqual(heard, ['Estimating depth…', 'Starting Depth Anything V2 Small…', 'Estimating depth…']);
});

test('cancel stops the run in progress and the next one, until an engine begins again', async () => {
  let stoppedThreads = 0;
  const client = inferenceClient({ start: async () => ({ ...fakePort([], 200), terminate: () => { stoppedThreads++; } }), file: async () => new Uint8Array(4) });
  const x = { type: 'float32' as const, data: new Float32Array([0]), dims: [1] };
  begin();
  const running = client.run('modnet', 'model.onnx', { x });
  setTimeout(() => client.cancel(), 20);
  await assert.rejects(running, (error: Error) => error instanceof ToolError && error.message === STOPPED);
  assert.equal(stoppedThreads, 1, 'the thread is stopped');
  await assert.rejects(client.run('modnet', 'model.onnx', { x }), new RegExp(STOPPED.slice(0, 20)));
  begin();
  assert.ok((await client.run('modnet', 'model.onnx', { x })).y);
});

test('denoising tells which tile it is on and, from the second, about how long is left', () => {
  assert.equal(tileNews(0, 1, 0), 'Cleaning the picture…');
  assert.equal(tileNews(0, 12, 0), 'Cleaning tile 1 of 12…');
  assert.match(tileNews(0, 250, 0), /^Cleaning tile 1 of 250 \(250 tiles: a large photo can take many minutes without WebGPU\)…$/);
  // Tiles after the first took 5 s each: 240 left is about 20 minutes.
  assert.equal(tileNews(10, 250, 0, 45_000), 'Cleaning tile 11 of 250, about 20 minutes left…');
  assert.equal(tileNews(10, 12, 0, 45_000), 'Cleaning tile 11 of 12, less than a minute left…');
});

test('every model is pinned: a size, a SHA-256, a permissive licence and a source', () => {
  for (const model of Object.values(MODELS) as AiModel[]) {
    assert.match(model.licence, /^(MIT|Apache-2\.0)$/);
    assert.match(model.source, /^https:\/\//);
    for (const file of model.files) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/, `${model.name}/${file.name}`);
      assert.ok(file.size > 0);
      assert.match(file.url, /^(https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/|npm:onnxruntime-web@)/, `${file.name} comes from a pinned revision`);
    }
    assert.equal(new Set(storedFiles(model)).size, model.files.length);
  }
  assert.equal(ON_DEMAND['onnxruntime-web']?.version, MODELS.onnxruntime.version);
});

test('bilinear resizing keeps flat planes flat and interpolates between neighbours', () => {
  assert.deepEqual(Array.from(resizePlane(new Float32Array([5, 5, 5, 5]), 2, 2, 3, 3)), Array(9).fill(5));
  assert.deepEqual(Array.from(resizePlane(new Float32Array([0, 4]), 2, 1, 4, 1)), [0, 1, 3, 4]);
});

test('sRGB to CIELAB and back', () => {
  const [l, a, b] = rgbToLab(1, 1, 1);
  assert.ok(Math.abs(l - 100) < 1e-3 && Math.abs(a) < 1e-3 && Math.abs(b) < 1e-3);
  const red = rgbToLab(1, 0, 0);
  assert.deepEqual(red.map((v) => Math.round(v)), [53, 80, 67]);
  assert.deepEqual(labToRgb(...red).map((v) => Math.round(v * 255)), [255, 0, 0]);
});

test('byte-level BPE tokens decode to text, skipping special tokens', () => {
  const list = ['<s>', '<pad>', '</s>', 'A', 'Ġwoman', 'Ġin', 'Ġa', 'Ġcaf', 'Ã©', '.'];
  assert.equal(decodeTokens([2, 0, 3, 4, 5, 6, 7, 8, 9, 2], list), 'A woman in a café.');
});
