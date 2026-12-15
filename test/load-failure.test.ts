// A library, model or data file that does not arrive is said in one fixed form (src/load-failure.ts),
// whatever the browser calls the failure. These tests pin the sentences, and check that the page's
// downloader (web/src/download.ts) tells a failed connection from an answer that is the wrong file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { ToolError, UnsupportedError } from '../src/errors.ts';
import { answered, arriving, fetchFile, imported, LoadFailure, loadFailureMessage, loadReason, problemOf, unavailable, workerProblem, type LoadProblem } from '../src/load-failure.ts';
import { download } from '../web/src/download.ts';

/** What each engine says when a request gets no answer: Chrome, Firefox, Safari, Node. None may reach a message. */
const ENGINE_WORDS = ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed', 'fetch failed'];

/** Runs `body` with the global fetch replaced. */
async function withFetch<T>(stub: typeof fetch, body: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await body();
  } finally {
    globalThis.fetch = real;
  }
}

const rejected = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => assert.fail('expected a rejection'), (error: unknown) => error);

test('each kind of failure has one sentence, with the name of what was wanted', () => {
  const page = (what: string, problem: LoadProblem) => loadFailureMessage(what, problem, true);
  assert.equal(page('FFmpeg', { kind: 'network' }), 'FFmpeg could not be downloaded: the connection failed; check your connection and try again');
  assert.equal(page('pandoc', { kind: 'status', status: 404 }), 'pandoc could not be downloaded: the file is missing from this site (status 404)');
  assert.equal(page('the SoundFont', { kind: 'status', status: 410 }), 'The SoundFont could not be downloaded: the file is missing from this site (status 410)');
  assert.equal(page('the translation model', { kind: 'status', status: 503 }), 'The translation model could not be downloaded: the site had an error (status 503); try again in a few minutes');
  assert.equal(page('ImageMagick', { kind: 'status', status: 500 }), 'ImageMagick could not be downloaded: the site had an error (status 500); try again in a few minutes');
  assert.equal(page('qpdf', { kind: 'status', status: 403 }), 'qpdf could not be downloaded: the site refused the request (status 403)');
  assert.equal(page('OpenCV', { kind: 'status', status: 429 }), 'OpenCV could not be downloaded: the site is turning requests away for now (status 429); try again in a few minutes');
  assert.equal(page('an encoder', { kind: 'status', status: 418 }), 'An encoder could not be downloaded: the site answered with status 418 and not the file');
  assert.equal(page('Harper', { kind: 'code' }), 'Harper could not be loaded: its code did not arrive from this site; check your connection, then reload the page and try again');
  assert.equal(page('the AI model', { kind: 'unpack' }), 'The AI model could not be loaded: this browser cannot unpack it, which needs DecompressionStream (Chrome 80, Firefox 113, Safari 16.4 or later)');
  assert.equal(page('DjVu.js', { kind: 'other' }), 'DjVu.js could not be loaded: what arrived could not be unpacked or started here; reload the page and try again');
});

test('away from a page, a library that is missing is not blamed on a connection or a reload', () => {
  // These tests run under Node, which is what the default is here: there is no page to reload.
  assert.equal(loadFailureMessage('the xz decoder', { kind: 'code' }), 'The xz decoder could not be loaded: its code is missing from this installation; install gruntkit again');
  assert.equal(loadFailureMessage('the archive reader', { kind: 'other' }), 'The archive reader could not be loaded: it could not be started here');
  assert.equal(loadFailureMessage('the xz decoder', { kind: 'code' }, false), loadFailureMessage('the xz decoder', { kind: 'code' }));
});

test('a request that gets no answer reads the same whatever the engine called it', async () => {
  const said = new Set<string>();
  for (const words of ENGINE_WORDS) {
    const error = await withFetch(() => Promise.reject(new TypeError(words)), () => rejected(fetchFile('https://example.test/library.wasm')));
    assert.ok(error instanceof LoadFailure);
    assert.deepEqual(error.problem, { kind: 'network' });
    said.add(error.message);
    said.add(unavailable('FFmpeg', error).message);
    assert.ok(!ENGINE_WORDS.some((engine) => unavailable('FFmpeg', error).message.includes(engine)));
  }
  assert.deepEqual([...said], ['the connection failed; check your connection and try again', 'FFmpeg could not be downloaded: the connection failed; check your connection and try again']);
  // The same for a request that is not for a file, where the caller reads the answer itself.
  const error = await rejected(answered(Promise.reject(new TypeError('Load failed'))));
  assert.ok(error instanceof LoadFailure && error.problem.kind === 'network');
});

test('an answer that is not the file names its status, and never the address', async () => {
  for (const status of [404, 500, 503, 403]) {
    const error = await withFetch(async () => new Response('Not found', { status }), () => rejected(fetchFile('https://example.test/vendor/pandoc/3.7/pandoc.wasm.gz')));
    assert.ok(error instanceof LoadFailure);
    assert.deepEqual(error.problem, { kind: 'status', status });
    const message = unavailable('pandoc', error).message;
    assert.ok(message.includes(`status ${status}`), message);
    assert.ok(!message.includes('example.test') && !message.includes('pandoc.wasm'), message);
  }
  const fine = await withFetch(async () => new Response('the file'), () => fetchFile('https://example.test/data.txt'));
  assert.equal(await fine.text(), 'the file');
});

test('a request the caller stopped is left for the caller to put into words', async () => {
  const stopping = new AbortController();
  stopping.abort();
  const aborted = new DOMException('The operation was aborted.', 'AbortError');
  const error = await withFetch(() => Promise.reject(aborted), () => rejected(fetchFile('https://example.test/model.onnx', { signal: stopping.signal })));
  assert.equal(error, aborted);
});

test('a body that stops arriving is a failed connection; an import that fails is code that did not arrive', async () => {
  const body = await rejected(arriving(Promise.reject(new TypeError('network error'))));
  assert.ok(body instanceof LoadFailure && body.problem.kind === 'network');
  const chunk = await rejected(imported(Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/encode-abc.js'))));
  assert.ok(chunk instanceof LoadFailure && chunk.problem.kind === 'code');
  assert.ok(!unavailable('the image encoder', chunk).message.includes('assets/'));
  // What is already in our words passes through each of them untouched.
  const ours = new ToolError('Stopped: you cancelled it before it finished');
  assert.equal(await rejected(imported(Promise.reject(ours))), ours);
  assert.equal(unavailable('FFmpeg', ours), ours);
  const status = new LoadFailure({ kind: 'status', status: 404 });
  assert.equal(await rejected(arriving(Promise.reject(status))), status);
  assert.equal(await rejected(imported(Promise.reject(status))), status);
});

test('the kind of failure is plain data, so a worker can pass it to its page whole', () => {
  for (const problem of [{ kind: 'network' }, { kind: 'status', status: 503 }, { kind: 'code' }, { kind: 'unpack' }, { kind: 'other' }] as LoadProblem[]) {
    const crossed = structuredClone(problemOf(new LoadFailure(problem)));
    assert.deepEqual(crossed, problem);
    assert.equal(loadFailureMessage('FFmpeg', crossed, true), loadFailureMessage('FFmpeg', problem, true));
  }
  // Anything that was not seen failing as a request is `other`: its own text is never used.
  assert.deepEqual(problemOf(new TypeError('Load failed')), { kind: 'other' });
  assert.deepEqual(problemOf('WebAssembly.compile(): expected magic word'), { kind: 'other' });
  assert.deepEqual(problemOf(undefined), { kind: 'other' });
  const crash = unavailable('pandoc', new Error('CompileError: WebAssembly.Module doesn\'t parse at byte 0'));
  assert.equal(crash.message, `pandoc could not be loaded: ${loadReason({ kind: 'other' })}`);
});

test('a failed load is a missing capability, so an example skips: it is an UnsupportedError unless the caller says otherwise', () => {
  const error = unavailable('the translation model', new LoadFailure({ kind: 'status', status: 404 }));
  assert.ok(error instanceof UnsupportedError);
  assert.equal(error.message, 'The translation model could not be downloaded: the file is missing from this site (status 404)');
});

test('a worker that fails before it answers either never arrived or threw as it started', () => {
  assert.deepEqual(workerProblem({}), { kind: 'code' });
  assert.deepEqual(workerProblem({ message: '' }), { kind: 'code' });
  assert.deepEqual(workerProblem({ message: 'Uncaught ReferenceError: x is not defined' }), { kind: 'other' });
});

/** An answer whose body gives `chunks` and then, if asked, fails as a dropped connection does. */
function answer(chunks: Uint8Array[], drop = false, status = 200): Response {
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at < chunks.length) controller.enqueue(chunks[at++]!);
      else if (drop) controller.error(new TypeError('network error'));
      else controller.close();
    },
  });
  return new Response(body, { status });
}

test('the downloader tells a dropped connection from an answer that is the wrong file', async () => {
  const text = new TextEncoder().encode('the quick brown fox jumps over the lazy dog. '.repeat(400));
  const packed = new Uint8Array(gzipSync(text));
  const half = packed.subarray(0, packed.length >> 1);
  const kindOf = async (response: () => Response, gzip: boolean): Promise<LoadProblem> => {
    const error = await withFetch(async () => response(), () => rejected(download('https://example.test/file', { gzip })));
    assert.ok(error instanceof LoadFailure, String(error));
    return error.problem;
  };

  // The whole file, packed or plain, arrives as its bytes, and the progress ends at the size that travelled.
  const seen: number[] = [];
  const whole = await withFetch(async () => answer([packed.subarray(0, 100), packed.subarray(100)]), () => download('https://example.test/file', { gzip: true, onProgress: (p) => seen.push(p.loaded) }));
  assert.deepEqual(new Uint8Array(whole), text);
  assert.equal(seen.at(-1), packed.length);
  assert.deepEqual(new Uint8Array(await withFetch(async () => answer([text]), () => download('https://example.test/file'))), text);

  // The connection drops part-way: a network failure, packed or not.
  assert.deepEqual(await kindOf(() => answer([text.subarray(0, 500)], true), false), { kind: 'network' });
  assert.deepEqual(await kindOf(() => answer([half], true), true), { kind: 'network' });
  // A web page where the packed file should be, or a packed file cut short on the server: every byte came, and it is not the file.
  assert.deepEqual(await kindOf(() => answer([new TextEncoder().encode('<!doctype html><title>Not here</title>')]), true), { kind: 'other' });
  assert.deepEqual(await kindOf(() => answer([half]), true), { kind: 'other' });
  // A web page that then drops is still not the file: the connection is not what to check.
  assert.deepEqual(await kindOf(() => answer([new TextEncoder().encode('<!doctype html>')], true), true), { kind: 'other' });
  // An answer that is not OK, and no answer at all.
  assert.deepEqual(await kindOf(() => answer([], false, 404), true), { kind: 'status', status: 404 });
  const none = await withFetch(() => Promise.reject(new TypeError('Failed to fetch')), () => rejected(download('https://example.test/file')));
  assert.ok(none instanceof LoadFailure && none.problem.kind === 'network');
});
