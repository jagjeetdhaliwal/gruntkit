// WebSocket tester: opens a connection from the browser to an address the user
// types, sends messages and logs what comes back. Nothing goes through Gruntkit.
import type { WebApp } from './types.ts';
import { describeJsonError } from '../../../src/engines/data/json-tools.ts';
import { Scope, button, check, copyButton, field, formatBytes, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

const LOG_LIMIT = 2000;
const SHOW_LIMIT = 20_000;

interface Entry { at: Date; kind: 'sent' | 'received' | 'event'; text: string; bytes: number }

const hexPreview = (bytes: Uint8Array) => {
  const shown = [...bytes.slice(0, 64)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  return `(binary, ${formatBytes(bytes.length)}) ${shown}${bytes.length > 64 ? ' …' : ''}`;
};

const CLOSE_REASONS: Record<number, string> = {
  1000: 'normal closure', 1001: 'going away', 1002: 'protocol error', 1003: 'unsupported data', 1005: 'no status given', 1006: 'closed without a close frame',
  1007: 'invalid data', 1008: 'policy violation', 1009: 'message too big', 1010: 'extension needed', 1011: 'server error', 1015: 'TLS handshake failed',
};

export const websocketTester: WebApp = {
  id: 'websocket-tester',
  name: 'WebSocket Tester',
  description: 'Connect to a WebSocket server from your browser, send text or JSON messages, and watch a timed log of everything sent and received.',
  category: 'developer',
  keywords: ['websocket', 'ws client', 'wss', 'socket test', 'websocket client', 'realtime', 'echo server'],
  features: [
    'Connect to ws:// or wss:// addresses, with optional subprotocols',
    'Send text, or JSON that is checked and compacted first',
    'Timed log of sent and received messages and connection events, to the millisecond',
    'Binary messages shown as hexadecimal',
    'Names the reason when a connection closes, such as 1006 closed without a close frame',
    'Counts of messages and bytes sent and received',
    'Keeps the last 2000 log entries; copy or download the log',
  ],
  keys: [{ on: ['Enter'], does: 'with Ctrl or Cmd: send the message' }],
  saves: ['TXT'],
  online: 'It opens a WebSocket to the server you enter, so it needs a connection.',
  mount(root) {
    const scope = new Scope();
    const url = h('input', { type: 'url', placeholder: 'wss://example.com/socket', spellcheck: false, autocomplete: 'off' });
    const protocols = h('input', { type: 'text', placeholder: 'chat, v2.json', spellcheck: false, autocomplete: 'off' });
    const message = h('textarea', { rows: 4, spellcheck: false, placeholder: '{"type": "ping"}' });
    const mode = select([['text', 'Text'], ['json', 'JSON (checked and compacted)']], 'text');
    const pretty = check('Lay out JSON messages in the log', true);
    const status = statusLine('Not connected.');
    const log = h('ol', { className: 'wa-log', attrs: { 'aria-label': 'Message log', 'aria-live': 'polite' } });
    log.style.cssText = 'list-style:none;margin:0;padding:0;max-height:420px;overflow:auto;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;border:1px solid var(--border, #d0d7de);border-radius:6px';
    const counts = h('p', { className: 'wa-note', textContent: '' });
    const entries: Entry[] = [];
    let socket: WebSocket | undefined;
    let opened = 0;

    const describe = (text: string) => {
      if (!pretty.input.checked) return text;
      try { const parsed: unknown = JSON.parse(text); if (parsed && typeof parsed === 'object') return JSON.stringify(parsed, null, 2); } catch { /* not JSON */ }
      return text;
    };
    const renderCounts = () => {
      const sent = entries.filter((e) => e.kind === 'sent');
      const received = entries.filter((e) => e.kind === 'received');
      counts.textContent = `${sent.length} sent (${formatBytes(sent.reduce((s, e) => s + e.bytes, 0))}), ${received.length} received (${formatBytes(received.reduce((s, e) => s + e.bytes, 0))})`;
    };
    const add = (kind: Entry['kind'], text: string, bytes = 0) => {
      const entry = { at: new Date(), kind, text, bytes };
      entries.push(entry);
      if (entries.length > LOG_LIMIT) { entries.shift(); log.firstElementChild?.remove(); }
      const arrow = kind === 'sent' ? '↑ sent' : kind === 'received' ? '↓ received' : '• event';
      const shown = text.length > SHOW_LIMIT ? `${text.slice(0, SHOW_LIMIT)}\n… (cut; Download log has it all)` : text;
      const item = h('li', { className: `wa-log-${kind}` },
        h('span', { textContent: `${entry.at.toLocaleTimeString(undefined, { hour12: false })}.${String(entry.at.getMilliseconds()).padStart(3, '0')} ${arrow}${bytes ? ` (${formatBytes(bytes)})` : ''}` }),
        h('pre', { textContent: kind === 'event' ? shown : describe(shown) }));
      item.style.cssText = `padding:4px 8px;border-bottom:1px solid var(--border, #eaeef2);${kind === 'sent' ? 'background:rgba(37,99,235,.06)' : kind === 'event' ? 'color:var(--muted, #57606a)' : ''}`;
      (item.lastElementChild as HTMLElement).style.cssText = 'margin:2px 0 0;white-space:pre-wrap;word-break:break-word';
      log.append(item);
      log.scrollTop = log.scrollHeight;
      renderCounts();
    };

    const sync = () => {
      const state = socket?.readyState;
      const open = state === WebSocket.OPEN;
      connectButton.disabled = state === WebSocket.OPEN || state === WebSocket.CONNECTING;
      closeButton.disabled = !(state === WebSocket.OPEN || state === WebSocket.CONNECTING);
      sendButton.disabled = !open;
      url.disabled = protocols.disabled = connectButton.disabled;
    };

    const connect = () => {
      let target: URL;
      try {
        target = new URL(url.value.trim());
        if (target.protocol === 'http:') target.protocol = 'ws:';
        if (target.protocol === 'https:') target.protocol = 'wss:';
        if (target.protocol !== 'ws:' && target.protocol !== 'wss:') throw new Error('scheme');
      } catch {
        url.focus();
        return setStatus(status, 'Enter a full address starting with ws:// or wss://.', 'error');
      }
      const list = protocols.value.split(',').map((p) => p.trim()).filter(Boolean);
      let ws: WebSocket;
      try {
        ws = new WebSocket(target, list);
      } catch (error) {
        return setStatus(status, `Could not start the connection: ${(error as Error).message}`, 'error');
      }
      ws.binaryType = 'arraybuffer';
      socket = ws;
      setStatus(status, `Connecting to ${target.host}…`);
      add('event', `Connecting to ${target.href}${list.length ? ` with subprotocols ${list.join(', ')}` : ''}`);
      ws.addEventListener('open', () => {
        if (socket !== ws) return;
        opened = performance.now();
        setStatus(status, `Connected to ${target.host}${ws.protocol ? ` (subprotocol ${ws.protocol})` : ''}.`, 'ok');
        add('event', `Connected${ws.protocol ? `; server chose subprotocol ${ws.protocol}` : ''}${ws.extensions ? `; extensions ${ws.extensions}` : ''}`);
        sync();
      });
      ws.addEventListener('message', (event: MessageEvent) => {
        if (socket !== ws) return;
        if (typeof event.data === 'string') add('received', event.data, new TextEncoder().encode(event.data).length);
        else {
          const bytes = new Uint8Array(event.data as ArrayBuffer);
          add('received', hexPreview(bytes), bytes.length);
        }
      });
      ws.addEventListener('error', () => {
        if (socket !== ws) return;
        add('event', 'Error. The browser gives no detail; the developer console may say more (refused, bad certificate, or not a WebSocket endpoint).');
      });
      ws.addEventListener('close', (event: CloseEvent) => {
        if (socket !== ws) return;
        const lasted = opened ? ` after ${Math.round((performance.now() - opened) / 1000)} s` : '';
        const reason = `${event.code}${CLOSE_REASONS[event.code] ? ` ${CLOSE_REASONS[event.code]}` : ''}${event.reason ? `: ${event.reason}` : ''}`;
        add('event', `Closed (${reason})${lasted}`);
        // Closed before it ever opened: the server was never reached.
        if (!opened) setStatus(status, `Could not connect to ${target.host} (refused, wrong address, bad certificate, or not a WebSocket endpoint).`, 'error');
        else setStatus(status, `Closed (${reason}).`, event.wasClean ? '' : 'error');
        opened = 0;
        sync();
      });
      sync();
    };

    const send = () => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return setStatus(status, 'Connect first.', 'error');
      let text = message.value;
      if (mode.value === 'json') {
        try { text = JSON.stringify(JSON.parse(text)); } catch (error) {
          message.focus();
          return setStatus(status, `Not valid JSON: ${describeJsonError(message.value) ?? (error as Error).message}`, 'error');
        }
      }
      if (text === '') return setStatus(status, 'Type a message to send.', 'error');
      socket.send(text);
      add('sent', text, new TextEncoder().encode(text).length);
    };

    const connectButton = h('button', { type: 'submit', className: 'primary', textContent: 'Connect' });
    const closeButton = button('Disconnect', () => socket?.close(1000, 'closed by user'));
    const sendButton = button('Send', send, 'primary');
    message.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send(); }
    });
    const form = h('form', { noValidate: true },
      h('div', { className: 'wa-row end' },
        (() => { const box = field('Address', url); box.style.flexGrow = '4'; return box; })(),
        (() => { const box = field('Subprotocols (optional)', protocols); box.style.flex = '1 1 180px'; return box; })()),
      row(connectButton, closeButton));
    form.addEventListener('submit', (event) => { event.preventDefault(); connect(); });
    const toText = () => entries.map((e) => `${e.at.toISOString()} ${e.kind}${e.bytes ? ` ${e.bytes}B` : ''}\t${e.text}`).join('\n');
    scope.add(() => { const ws = socket; socket = undefined; ws?.close(1001, 'page closed'); });
    sync();
    root.append(
      h('div', { className: 'wa-panel' },
        h('p', { className: 'wa-note', textContent: 'The connection goes straight from your browser to the address you enter; Gruntkit has no server in between and sees nothing. Browsers do not apply CORS to WebSockets, but the server may check the Origin header and refuse this page. A page served over https can only open wss:// connections, apart from ws://localhost.' })),
      form,
      h('div', { className: 'wa-cols' },
        field('Message', message, 'Ctrl+Enter or Cmd+Enter sends.'),
        h('div', {}, field('Send as', mode), pretty.el)),
      row(sendButton),
      status,
      h('h3', { textContent: 'Log' }), log, counts,
      row(button('Clear log', () => { entries.length = 0; log.replaceChildren(); renderCounts(); }),
        copyButton(toText, 'Copy log'),
        button('Download log', () => saveBlob(new Blob([toText()], { type: 'text/plain' }), 'websocket-log.txt'))),
      note('Binary messages are shown as hexadecimal. The log keeps the last 2,000 entries.'),
    );
    return scope.dispose;
  },
};
