// HTTP client: sends one request with fetch, straight from the browser, and
// shows what came back. No proxy is involved, so the browser's CORS rules apply.
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, field, formatBytes, h, note, numberInput, readNumber, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const TEXT_LIMIT = 1_000_000;

function parseHeaders(text: string): Headers {
  const headers = new Headers();
  for (const [i, line] of text.split('\n').entries()) {
    if (line.trim() === '') continue;
    const at = line.indexOf(':');
    if (at < 1) throw new Error(`Header line ${i + 1} needs the form "Name: value".`);
    try {
      headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
    } catch {
      throw new Error(`Header line ${i + 1} has a name or value that is not allowed.`);
    }
  }
  return headers;
}

const looksLikeText = (type: string) => /^text\/|json|xml|javascript|x-www-form-urlencoded|csv|yaml|svg/i.test(type);

export const httpClient: WebApp = {
  id: 'http-client',
  name: 'HTTP Client',
  description: 'Send an HTTP request from your browser and inspect the status, headers, timing and body of the response.',
  category: 'developer',
  keywords: ['api client', 'rest', 'request', 'fetch', 'post', 'get', 'api test', 'response headers'],
  features: [
    'GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS',
    'Custom request headers, one per line',
    'Sets Content-Type to JSON or plain text when you set none',
    'Status, time to headers, total time, body size and type',
    'Response headers, and JSON bodies laid out for reading',
    'Timeout from 1 to 600 seconds, and a Cancel button',
    "Can send the site's cookies and saved logins",
    'Download the response body as received, or copy it',
  ],
  online: 'It sends your requests over the network to the address you enter, so it needs a connection.',
  mount(root) {
    const scope = new Scope();
    const method = select(METHODS, 'GET');
    const url = h('input', { type: 'url', placeholder: 'https://api.example.com/items', spellcheck: false, autocomplete: 'off', required: true });
    const headers = h('textarea', { rows: 4, spellcheck: false, placeholder: 'Accept: application/json' });
    headers.style.minHeight = '90px';
    const body = h('textarea', { rows: 6, spellcheck: false, placeholder: '{"name": "example"}' });
    const timeout = numberInput(30, 1, 600);
    const cookies = check('Send cookies and saved logins for that site', false);
    const status = statusLine('Nothing sent yet.');
    const summary = h('dl', { className: 'wa-facts', hidden: true });
    const headerBody = h('tbody');
    const responseText = h('pre', { className: 'wa-pre', tabIndex: 0, attrs: { 'aria-label': 'Response body' } });
    const result = h('div', { hidden: true });
    let controller: AbortController | undefined;
    let lastBody: { bytes: Uint8Array; type: string; text: string | null } | undefined;
    scope.add(() => controller?.abort());

    const BODY_HINT = 'Sent as typed. If you set no Content-Type, JSON is sent as application/json and anything else as text/plain.';
    const bodyField = field('Request body', body, BODY_HINT);
    const bodyHint = bodyField.querySelector('.hint')!;
    const syncBody = () => {
      const bodyless = method.value === 'GET' || method.value === 'HEAD';
      body.disabled = bodyless;
      // Dimmed, and said in words, so typed text is not taken to be sent.
      body.style.opacity = bodyless ? '0.5' : '';
      body.placeholder = bodyless ? `${method.value} requests carry no body.` : '{"name": "example"}';
      bodyHint.textContent = bodyless && body.value ? `${method.value} requests carry no body; this text is kept for when you switch back.` : BODY_HINT;
    };
    method.addEventListener('change', syncBody);
    syncBody();

    const fact = (label: string, value: string) => h('div', {}, h('dt', { textContent: label }), h('dd', { textContent: value }));

    const send = async () => {
      let target: URL;
      let requestHeaders: Headers;
      try {
        target = new URL(url.value.trim());
        if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error('scheme');
      } catch {
        url.focus();
        return setStatus(status, 'Enter a full address starting with http:// or https://.', 'error');
      }
      try {
        requestHeaders = parseHeaders(headers.value);
      } catch (error) {
        headers.focus();
        return setStatus(status, (error as Error).message, 'error');
      }
      const hasBody = !body.disabled && body.value !== '';
      if (hasBody && !requestHeaders.has('content-type')) {
        let json = false;
        try { JSON.parse(body.value); json = true; } catch { /* not JSON */ }
        requestHeaders.set('Content-Type', json ? 'application/json' : 'text/plain;charset=UTF-8');
      }
      controller?.abort();
      const mine = controller = new AbortController();
      const seconds = readNumber(timeout, 30, 1, 600);
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; mine.abort(); }, seconds * 1000);
      sendButton.disabled = true;
      cancelButton.disabled = false;
      result.hidden = summary.hidden = true;
      setStatus(status, `Sending ${method.value} to ${target.host}…`);
      const started = performance.now();
      try {
        const response = await fetch(target, {
          method: method.value, headers: requestHeaders, body: hasBody ? body.value : undefined,
          signal: mine.signal, credentials: cookies.input.checked ? 'include' : 'omit', redirect: 'follow', cache: 'no-store', referrerPolicy: 'no-referrer',
        });
        const waited = performance.now() - started;
        const bytes = new Uint8Array(await response.arrayBuffer());
        const total = performance.now() - started;
        if (scope.done) return;
        const type = response.headers.get('content-type') ?? '';
        let text: string | null = null;
        if (bytes.length > 0 && (looksLikeText(type) || type === '')) {
          try { text = new TextDecoder('utf-8', { fatal: type === '' }).decode(bytes); } catch { text = null; }
        }
        lastBody = { bytes, type, text };
        let display = text ?? '';
        if (text !== null && /json/i.test(type)) {
          try { display = JSON.stringify(JSON.parse(text), null, 2); } catch { /* show as sent */ }
        }
        responseText.textContent = bytes.length === 0 ? '(empty body)'
          : text === null ? `(${formatBytes(bytes.length)} of ${type || 'binary data'}; use Download to save it)`
          : display.length > TEXT_LIMIT ? `${display.slice(0, TEXT_LIMIT)}\n… (cut here; Download gives the whole body)` : display;
        summary.replaceChildren(
          fact('Status', `${response.status} ${response.statusText}`.trim()), fact('Time to headers', `${Math.round(waited)} ms`),
          fact('Total time', `${Math.round(total)} ms`), fact('Body size', formatBytes(bytes.length)), fact('Type', type || 'not stated'),
          ...(response.redirected ? [fact('Redirected to', response.url)] : []));
        headerBody.replaceChildren(...[...response.headers].map(([name, value]) => h('tr', {}, h('th', { scope: 'row', textContent: name }), h('td', { textContent: value }))));
        result.hidden = summary.hidden = false;
        setStatus(status, `${response.status} ${response.statusText} in ${Math.round(total)} ms.`.replace('  ', ' '), response.ok ? 'ok' : 'error');
      } catch (error) {
        if (scope.done) return;
        if (mine.signal.aborted) setStatus(status, timedOut ? `No answer within ${seconds} seconds; the request was dropped.` : 'Cancelled.', timedOut ? 'error' : '');
        else setStatus(status, `The request failed before a response could be read (${(error as Error).message}). Either the server could not be reached, or it answered without the CORS headers that let a web page read it. The browser does not tell a page which; its developer console (Network tab) does.`, 'error');
      } finally {
        clearTimeout(timer);
        if (controller === mine) {
          controller = undefined;
          sendButton.disabled = false;
          cancelButton.disabled = true;
        }
      }
    };
    const sendButton = h('button', { type: 'submit', className: 'primary', textContent: 'Send' });
    const cancelButton = button('Cancel', () => controller?.abort());
    cancelButton.disabled = true;
    const form = h('form', { noValidate: true },
      h('div', { className: 'wa-row end' }, (() => { const box = field('Method', method); box.style.flex = '0 0 130px'; return box; })(), (() => { const box = field('Address', url); box.style.flexGrow = '4'; return box; })()),
      h('div', { className: 'wa-cols' },
        field('Request headers', headers, 'One per line, as Name: value. Browsers refuse to let a page set some headers, such as Host, Cookie and User-Agent.'),
        bodyField),
      h('div', { className: 'wa-row end' }, (() => { const box = field('Give up after (seconds)', timeout); box.style.flex = '0 0 200px'; return box; })(), cookies.el),
      row(sendButton, cancelButton));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void send();
    });
    const extension = () => (/json/i.test(lastBody?.type ?? '') ? 'json' : /html/i.test(lastBody?.type ?? '') ? 'html' : /xml/i.test(lastBody?.type ?? '') ? 'xml' : lastBody?.text !== null ? 'txt' : 'bin');
    result.append(
      h('h3', { textContent: 'Response body' }), responseText,
      row(copyButton(() => lastBody?.text ?? '', 'Copy body'),
        button('Download body', () => { if (lastBody) saveBlob(new Blob([lastBody.bytes as BlobPart], { type: lastBody.type || 'application/octet-stream' }), `response.${extension()}`); })),
      h('h3', { textContent: 'Response headers' }),
      h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' }, headerBody)),
      note('Only the headers a cross-origin server chooses to expose are visible to a web page, so this list can be shorter than what was sent.'),
    );
    root.append(
      h('div', { className: 'wa-panel' },
        h('p', { className: 'wa-note', textContent: 'The request goes directly from your browser to the address you enter. Gruntkit has no server in between and sees nothing. Because a web page is sending it, the browser applies CORS: a server on another origin must allow cross-origin requests, or the response is blocked. Local and private addresses are reached from your machine, as you.' }),
      ),
      form, status, summary, result,
    );
    return scope.dispose;
  },
};
