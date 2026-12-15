// A Python playground: Python 3 compiled to WebAssembly (Pyodide, MPL-2.0) in a web worker, so a
// long or endless run never freezes the page and Stop ends it at once. Pyodide is served by this
// site from /pyodide/<version>/ and downloaded (about 13 MB) the first time code runs.
import { version as PYODIDE_VERSION } from '../../../node_modules/pyodide/package.json';
import { loadFailureMessage, workerProblem } from '../../../src/load-failure.ts';
import { megabytes } from '../download.ts';
import { Scope, button, field, h, note, row, saveBlob, setStatus, statusLine } from './dom.ts';
import { pythonPlaygroundMeta } from './meta.ts';
import type { Reply, Request } from './python-worker.ts';
import type { WebApp } from './types.ts';

const BASE = `/pyodide/${PYODIDE_VERSION}/`;
const SAMPLE = `# Python runs here, in your browser. Press Run (or Ctrl+Enter).
from collections import Counter
import statistics

words = "the quick brown fox jumps over the lazy dog the end".split()
print(Counter(words).most_common(3))
print("mean length:", statistics.mean(len(w) for w in words))

def fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a

[fib(n) for n in range(10)]
`;

export const pythonPlayground: WebApp = {
  ...pythonPlaygroundMeta,
  mount(root) {
    const scope = new Scope();
    const code = h('textarea', { value: SAMPLE, rows: 16, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off', attrs: { 'aria-label': 'Python code' } });
    const lines = h('ol', { className: 'wa-console', tabIndex: 0, attrs: { 'aria-label': 'Output', role: 'log' } });
    const status = statusLine('Not run yet. Python (about 13 MB) is downloaded the first time you run code.');
    // The first line says how many old lines were dropped to keep the output at MAX_LINES.
    const MAX_LINES = 2000;
    const dropped = h('li', { attrs: { 'data-level': 'warn' } });
    let droppedCount = 0;
    const empty = () => {
      droppedCount = 0;
      lines.replaceChildren(h('li', { className: 'empty', textContent: 'Output appears here.' }));
    };
    empty();

    let worker: Worker | undefined;
    let running = false;
    let started = false;
    const print = (text: string, level: string) => {
      if (lines.firstElementChild?.classList.contains('empty')) lines.replaceChildren();
      lines.append(h('li', { textContent: text.length > 20_000 ? `${text.slice(0, 20_000)}… (cut)` : text, attrs: { 'data-level': level } }));
      let over = lines.children.length - (dropped.isConnected ? 1 : 0) - MAX_LINES;
      if (over > 0) {
        if (!dropped.isConnected) lines.prepend(dropped);
        for (; over > 0; over--) { dropped.nextElementSibling!.remove(); droppedCount++; }
        dropped.textContent = `… ${droppedCount.toLocaleString('en')} earlier line${droppedCount === 1 ? '' : 's'} not shown`;
      }
      lines.scrollTop = lines.scrollHeight;
    };

    const setRunning = (on: boolean) => {
      running = on;
      runButton.disabled = on;
      stopButton.disabled = !on;
    };

    const start = () => {
      const created = new Worker(new URL('./python-worker.ts', import.meta.url), { type: 'module', name: 'python' });
      created.onmessage = (event: MessageEvent<Reply>) => {
        const reply = event.data;
        if ('progress' in reply) {
          if (!started) setStatus(status, !reply.progress.total || reply.progress.loaded < reply.progress.total ? `Downloading Python (once): ${megabytes(reply.progress)}…` : 'Starting Python…');
        } else if ('ready' in reply) {
          started = true;
          setStatus(status, `Running (Python in Pyodide ${reply.ready})…`);
        } else if ('out' in reply) {
          print(reply.out, reply.stream === 'stderr' ? 'error' : 'log');
        } else if ('done' in reply) {
          setRunning(false);
          if (reply.ok) {
            if (reply.result !== undefined) print(`→ ${reply.result}`, 'info');
            setStatus(status, `Finished in ${reply.ms} ms.`, 'ok');
          } else {
            // Python that never arrived is said in the one fixed form; an error in the code is Python's own traceback.
            const unloaded = reply.load ? loadFailureMessage('Python', reply.load) : undefined;
            print(unloaded ?? reply.error ?? 'Error', 'error');
            setStatus(status, unloaded ?? 'Stopped with an error.', 'error');
            // A worker that never loaded Python is ended, so the next Run starts afresh.
            if (!started) { created.terminate(); if (worker === created) worker = undefined; }
          }
        }
      };
      created.onerror = (event) => {
        event.preventDefault();
        setRunning(false);
        // Before Python has started the worker did not arrive or start; after it, Python crashed. The event's own text is not shown.
        setStatus(status, started ? 'Python stopped unexpectedly.' : loadFailureMessage('Python', workerProblem(event)), 'error');
        created.terminate();
        if (worker === created) worker = undefined;
      };
      return created;
    };

    const run = () => {
      if (running) return;
      empty();
      setRunning(true);
      worker ??= start();
      setStatus(status, started ? 'Running…' : 'Loading Python…');
      worker.postMessage({ run: code.value, base: new URL(BASE, location.href).href } satisfies Request);
    };

    const stop = () => {
      if (!worker) return;
      // Python cannot be interrupted from outside without shared memory, so the worker is ended;
      // the next run starts a fresh one (from the browser's cache).
      worker.terminate();
      worker = undefined;
      started = false;
      setRunning(false);
      print('Stopped.', 'warn');
      setStatus(status, 'Stopped. The next run starts a fresh Python.', 'error');
    };

    const runButton = button('Run', run, 'primary');
    const stopButton = button('Stop', stop);
    stopButton.disabled = true;
    code.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run(); }
      // Tab indents, as Python needs; Escape then Tab leaves the box.
      if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && code.dataset.escaped !== 'true') {
        event.preventDefault();
        code.setRangeText('    ', code.selectionStart, code.selectionEnd, 'end');
      }
      code.dataset.escaped = String(event.key === 'Escape');
    });
    scope.add(() => worker?.terminate());

    root.append(
      h('div', { className: 'wa-editor' }, field('Python', code)),
      row(runButton, stopButton, button('Clear output', empty), button('Download .py', () => saveBlob(new Blob([code.value], { type: 'text/x-python' }), 'script.py'))),
      status,
      h('h3', { textContent: 'Output' }), lines,
      note(`Python runs in WebAssembly (Pyodide ${PYODIDE_VERSION}) in a worker in this tab; your code is not sent anywhere. The standard library is included; packages from the internet are not. input() reads nothing. Tab indents; press Escape then Tab to leave the editor.`),
    );
    return scope.dispose;
  },
};
