// HTML, CSS and JavaScript playgrounds. The code a person types is run only
// inside an iframe sandboxed with allow-scripts and nothing else: it gets an
// opaque origin, so it cannot read this page, its storage or its cookies.
import type { WebApp } from './types.ts';
import { Scope, button, check, field, fileStamp, h, note, row, saveBlob, setStatus, statusLine } from './dom.ts';

type Focus = 'html' | 'css' | 'js';

const SAMPLES: Record<Focus, { html: string; css: string; js: string }> = {
  html: {
    html: '<main>\n  <h1>Hello</h1>\n  <p>Edit the HTML, CSS and JavaScript, then press Run.</p>\n  <button id="count">Pressed 0 times</button>\n</main>',
    css: 'body { font-family: system-ui, sans-serif; margin: 2rem; }\nh1 { color: #c2410c; }\nbutton { font: inherit; padding: 0.5rem 1rem; }',
    js: "let presses = 0;\nconst counter = document.getElementById('count');\ncounter.addEventListener('click', () => {\n  presses += 1;\n  counter.textContent = `Pressed ${presses} times`;\n  console.log('presses:', presses);\n});",
  },
  css: {
    html: '<div class="stack">\n  <div class="card">One</div>\n  <div class="card">Two</div>\n  <div class="card">Three</div>\n</div>',
    css: 'body { font-family: system-ui, sans-serif; margin: 2rem; background: #f4f2ec; }\n.stack { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: 1rem; }\n.card {\n  padding: 2rem 1rem;\n  background: white;\n  border: 2px solid #171a18;\n  box-shadow: 6px 6px 0 #c2410c;\n  text-align: center;\n}',
    js: '',
  },
  js: {
    html: '',
    css: '',
    js: "const words = ['grunt', 'work', 'done', 'exactly'];\nconsole.log(words.map((word) => word.toUpperCase()).join(' '));\n\nconst lengths = Object.fromEntries(words.map((word) => [word, word.length]));\nconsole.log(lengths);\n\nconsole.warn('Warnings and errors show up here too.');",
  },
};

/** Script that runs first inside the frame and passes console output to the page as plain strings. */
const bridge = (token: string) => `(function () {
  function show(value) {
    if (typeof value === 'string') return value;
    // Firefox and Safari leave the name and message out of the stack, so they are put back in front.
    if (value instanceof Error) { var head = String(value), stack = value.stack || ''; return stack.indexOf(head) === 0 ? stack : stack ? head + '\\n' + stack : head; }
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint' || value === undefined) return String(value);
    try { var text = JSON.stringify(value, null, 2); return text === undefined ? String(value) : text; } catch (e) { return String(value); }
  }
  function send(level, items) {
    try { parent.postMessage({ token: ${JSON.stringify(token)}, level: level, text: Array.prototype.map.call(items, show).join(' ') }, '*'); } catch (e) {}
  }
  ['log', 'info', 'debug', 'warn', 'error'].forEach(function (level) {
    var original = console[level];
    console[level] = function () { send(level, arguments); original.apply(console, arguments); };
  });
  addEventListener('error', function (event) { send('error', [event.message || 'Script error']); });
  addEventListener('unhandledrejection', function (event) { send('error', ['Unhandled promise rejection: ' + show(event.reason)]); });
})();`;

// A closing tag inside user code would end the element early, so it is broken up.
const inScript = (code: string) => code.replace(/<\/(script)/gi, '<\\/$1');
const inStyle = (code: string) => code.replace(/<\/(style)/gi, '<\\/$1');

function buildDocument(html: string, css: string, js: string, token: string | null): string {
  return [
    '<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Playground</title>',
    css.trim() ? `<style>\n${inStyle(css)}\n</style>` : '',
    token ? `<script>${bridge(token)}</script>` : '',
    '</head>', '<body>', html,
    js.trim() ? `<script>\n${inScript(js)}\n</script>` : '',
    '</body>', '</html>',
  ].filter(Boolean).join('\n');
}

function playground(focus: Focus, meta: Pick<WebApp, 'id' | 'name' | 'description' | 'keywords'>): WebApp {
  return {
    ...meta,
    category: 'developer',
    mount(root) {
      const scope = new Scope();
      // A new token for every run, so output still arriving from the previous run is dropped.
      let token = crypto.randomUUID();
      const sample = SAMPLES[focus];
      const editor = (value: string, rows: number) => h('textarea', { value, rows, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off' });
      const html = editor(sample.html, 10);
      const css = editor(sample.css, 10);
      const js = editor(sample.js, 12);
      const boxes: Record<Focus, HTMLElement> = {
        html: h('div', { className: 'wa-editor' }, field('HTML (goes inside <body>)', html)),
        css: h('div', { className: 'wa-editor' }, field('CSS', css)),
        js: h('div', { className: 'wa-editor' }, field('JavaScript', js)),
      };

      const frame = h('iframe', { className: 'wa-frame', title: 'Result', referrerPolicy: 'no-referrer' });
      frame.setAttribute('sandbox', 'allow-scripts');
      const lines = h('ol', { className: 'wa-console', tabIndex: 0, attrs: { 'aria-label': 'Console output', role: 'log' } });
      const status = statusLine('Not run yet.');
      const empty = () => lines.replaceChildren(h('li', { className: 'empty', textContent: 'Console output appears here.' }));
      empty();

      scope.on(window, 'message', (event: MessageEvent) => {
        if (event.source !== frame.contentWindow) return;
        const data = event.data as { token?: unknown; level?: unknown; text?: unknown } | null;
        if (!data || data.token !== token || typeof data.text !== 'string') return;
        if (lines.firstElementChild?.classList.contains('empty')) lines.replaceChildren();
        const level = typeof data.level === 'string' ? data.level : 'log';
        const text = data.text.length > 20_000 ? `${data.text.slice(0, 20_000)}… (cut)` : data.text;
        lines.append(h('li', { textContent: level === 'warn' || level === 'error' ? `${level}: ${text}` : text, attrs: { 'data-level': level } }));
        while (lines.children.length > 500) lines.firstElementChild!.remove();
        lines.scrollTop = lines.scrollHeight;
      });

      let pending = 0;
      const run = () => {
        clearTimeout(pending);
        token = crypto.randomUUID();
        empty();
        frame.srcdoc = buildDocument(html.value, css.value, js.value, token);
        setStatus(status, `Ran at ${new Date().toLocaleTimeString()}.`, 'ok');
      };
      // Typing JavaScript runs half-finished code, so the JavaScript playground waits for Run.
      const auto = check('Run as I type', focus !== 'js');
      scope.add(() => clearTimeout(pending));
      for (const area of [html, css, js]) {
        area.addEventListener('input', () => {
          if (!auto.input.checked) return;
          clearTimeout(pending);
          pending = window.setTimeout(run, 600);
        });
        area.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            run();
          }
        });
      }
      const controls = row(
        button('Run', run, 'primary'), auto.el,
        button('Clear console', empty),
        button('Download as one HTML file', () => saveBlob(new Blob([buildDocument(html.value, css.value, js.value, null)], { type: 'text/html' }), `playground-${fileStamp()}.html`)),
      );
      const more = (summary: string, ...kinds: Focus[]) => h('details', {}, h('summary', { textContent: summary }), ...kinds.map((kind) => boxes[kind]));
      const consoleBlock = [h('h3', { textContent: 'Console' }), lines];
      const resultBlock = [h('h3', { textContent: 'Result' }), frame];

      if (focus === 'js') {
        frame.style.height = '160px';
        root.append(boxes.js, controls, status, ...consoleBlock, more('Page markup and styles (optional)', 'html', 'css'), ...resultBlock);
      } else if (focus === 'css') {
        root.append(h('div', { className: 'wa-cols' }, boxes.css, boxes.html), more('JavaScript (optional)', 'js'), controls, status, ...resultBlock, ...consoleBlock);
      } else {
        root.append(h('div', { className: 'wa-cols' }, boxes.html, boxes.css), boxes.js, controls, status, ...resultBlock, ...consoleBlock);
      }
      root.append(note('Your code runs in a sandboxed frame that cannot reach this page, its storage or your cookies. It can still make network requests, and an endless loop can freeze the tab. Ctrl+Enter (or ⌘+Enter) in an editor runs the code.'));
      if (focus !== 'js') run();
      scope.add(() => { frame.srcdoc = ''; });
      // Nothing typed here is kept, so ask before a reload or closing the tab throws away edited code.
      scope.on(window, 'beforeunload', (event: BeforeUnloadEvent) => {
        if (html.value === sample.html && css.value === sample.css && js.value === sample.js) return;
        event.preventDefault();
        event.returnValue = '';
      });
      return scope.dispose;
    },
  };
}

export const htmlPlayground = playground('html', {
  id: 'html-playground',
  name: 'HTML, CSS and JS Playground',
  description: 'Write HTML, CSS and JavaScript side by side and see the page they make, with console output underneath.',
  keywords: ['html editor', 'live preview', 'sandbox', 'scratchpad', 'try html', 'web playground'],
});

export const cssPlayground = playground('css', {
  id: 'css-playground',
  name: 'CSS Playground',
  description: 'Try out CSS against a piece of markup and watch the result change as you type.',
  keywords: ['css editor', 'live preview', 'style', 'try css', 'layout test'],
});

export const javascriptPlayground = playground('js', {
  id: 'javascript-playground',
  name: 'JavaScript Playground',
  description: 'Run a snippet of JavaScript in a sandbox and read what it logs to the console.',
  keywords: ['js', 'run javascript', 'console', 'repl', 'snippet', 'try js'],
});
