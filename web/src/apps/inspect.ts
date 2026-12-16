// Browser info and the keyboard tester: both only read what the browser
// already exposes to the page and show it.
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, h, note, row, setStatus, statusLine } from './dom.ts';

type Facts = [group: string, rows: [label: string, value: string][]][];

interface ExtraNavigator {
  deviceMemory?: number;
  connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean };
  userAgentData?: { platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] };
  gpu?: unknown;
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');
const media = (query: string) => matchMedia(query).matches;

function graphicsCard(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return 'WebGL not available';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return 'unknown';
  }
}

function storageWorks(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.length >= 0;
  } catch {
    return false;
  }
}

function collect(gpu: string): Facts {
  const nav = navigator as Navigator & ExtraNavigator;
  const intl = Intl.DateTimeFormat().resolvedOptions();
  const offset = -new Date().getTimezoneOffset();
  const sign = offset < 0 ? '−' : '+';
  const utc = `UTC${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`;
  const brands = nav.userAgentData?.brands?.map((b) => `${b.brand} ${b.version}`).join(', ');
  const connection = nav.connection;
  const has = (key: string, target: object = navigator) => yesNo(key in target);
  return [
    ['Browser', [
      ['User agent', nav.userAgent],
      ...(brands ? [['Brands', brands] as [string, string]] : []),
      ['Platform', nav.userAgentData?.platform ?? nav.platform ?? 'unknown'],
      ['Mobile', nav.userAgentData?.mobile === undefined ? 'not reported' : yesNo(nav.userAgentData.mobile)],
      ['Languages', (nav.languages?.length ? nav.languages : [nav.language]).join(', ')],
      ['Cookies enabled', yesNo(nav.cookieEnabled)],
      ['Do Not Track', nav.doNotTrack ?? 'not set'],
      ['Online', yesNo(nav.onLine)],
    ]],
    ['Screen and window', [
      ['Screen', `${screen.width} × ${screen.height} CSS pixels`],
      ['Usable screen', `${screen.availWidth} × ${screen.availHeight}`],
      ['Window (viewport)', `${innerWidth} × ${innerHeight}`],
      ['Device pixel ratio', String(devicePixelRatio)],
      ['Colour depth', `${screen.colorDepth} bit`],
      ['Orientation', screen.orientation?.type ?? 'not reported'],
      ['Touch points', String(nav.maxTouchPoints)],
      ['Pointer', media('(pointer: fine)') ? 'fine (mouse or pen)' : media('(pointer: coarse)') ? 'coarse (finger)' : 'none'],
      ['Hover', yesNo(media('(hover: hover)'))],
    ]],
    ['Preferences', [
      ['Colour scheme', media('(prefers-color-scheme: dark)') ? 'dark' : 'light'],
      ['Reduced motion', yesNo(media('(prefers-reduced-motion: reduce)'))],
      ['More contrast', yesNo(media('(prefers-contrast: more)'))],
      ['Forced colours', yesNo(media('(forced-colors: active)'))],
      ['Wide gamut (P3)', yesNo(media('(color-gamut: p3)'))],
      ['HDR', yesNo(media('(dynamic-range: high)'))],
    ]],
    ['Place and time', [
      ['Time zone', `${intl.timeZone} (${utc})`],
      ['Locale', intl.locale],
      ['Calendar', intl.calendar],
      ['Numbering', intl.numberingSystem],
    ]],
    ['Hardware and network', [
      ['Logical processors', nav.hardwareConcurrency ? String(nav.hardwareConcurrency) : 'not reported'],
      ['Memory', nav.deviceMemory ? `about ${nav.deviceMemory} GB (rounded by the browser)` : 'not reported'],
      ['Graphics', gpu],
      ['Connection', connection?.effectiveType ? `${connection.effectiveType}, about ${connection.downlink ?? '?'} Mbit/s, ${connection.rtt ?? '?'} ms round trip` : 'not reported'],
      ['Data saver', connection?.saveData === undefined ? 'not reported' : yesNo(connection.saveData)],
    ]],
    ['Features', [
      ['Secure context', yesNo(isSecureContext)],
      ['Local storage', yesNo(storageWorks())],
      ['IndexedDB', has('indexedDB', window)],
      ['Service workers', has('serviceWorker')],
      ['WebAssembly', has('WebAssembly', window)],
      ['WebGPU', has('gpu')],
      ['Web Audio', has('AudioContext', window)],
      ['Media recording', has('MediaRecorder', window)],
      ['Screen capture', yesNo(typeof nav.mediaDevices?.getDisplayMedia === 'function')],
      ['Clipboard', has('clipboard')],
      ['Share sheet', has('share')],
      ['Notifications', has('Notification', window)],
      ['File pickers', has('showOpenFilePicker', window)],
      ['Offscreen canvas', has('OffscreenCanvas', window)],
      ['WebRTC', has('RTCPeerConnection', window)],
      ['Bluetooth', has('bluetooth')],
      ['USB', has('usb')],
      ['Serial ports', has('serial')],
    ]],
  ];
}

export const browserInfo: WebApp = {
  id: 'browser-info',
  name: 'Browser Info',
  description: 'See what this browser reports about itself: user agent, screen and window size, preferences, time zone, hardware and supported features.',
  category: 'developer',
  keywords: ['user agent', 'viewport', 'screen size', 'device pixel ratio', 'what is my browser', 'feature detection', 'navigator'],
  features: [
    'Screen size in CSS and physical pixels, and window size',
    'User agent, platform, languages, cookie and Do Not Track settings',
    'Colour scheme, reduced motion, contrast, forced colours, P3 and HDR preferences',
    'Time zone with UTC offset, locale, calendar and numbering system',
    'Processor count, memory, graphics card and connection type',
    'Checks 18 browser features, from WebAssembly and WebGPU to USB and serial ports',
    'Updates when the window is resized, the connection changes or the theme changes',
    'Copy everything as text or JSON',
  ],
  mount(root) {
    const scope = new Scope();
    const gpu = graphicsCard();
    const tables = h('div');
    // The answer most people come for (the screen resolution) first, in large type, above the full tables.
    const headline = h('p', { className: 'wa-headline', attrs: { 'aria-live': 'polite' } });
    let facts: Facts = [];
    const render = () => {
      facts = collect(gpu);
      const ratio = devicePixelRatio || 1;
      const physical = ratio === 1 ? '' : `, ${Math.round(screen.width * ratio)} × ${Math.round(screen.height * ratio)} physical pixels at ${Number(ratio.toFixed(2))}×`;
      headline.textContent = `Screen ${screen.width} × ${screen.height}${physical}; window ${innerWidth} × ${innerHeight}.`;
      tables.replaceChildren(...facts.flatMap(([group, rows]) => [
        h('h3', { textContent: group }),
        // These tables are short: show every row, never a scroll box that hides the last few.
        h('div', { className: 'wa-table-wrap full' }, h('table', { className: 'wa-table' },
          h('caption', { className: 'skip', textContent: group }),
          h('tbody', {}, ...rows.map(([label, value]) => h('tr', {}, h('th', { scope: 'row', textContent: label }), h('td', { textContent: value })))))),
      ]));
    };
    const asObject = () => Object.fromEntries(facts.map(([group, rows]) => [group, Object.fromEntries(rows)]));
    const asText = () => facts.map(([group, rows]) => `${group}\n${rows.map(([label, value]) => `  ${label}: ${value}`).join('\n')}`).join('\n\n');
    let pending = 0;
    const refresh = () => {
      clearTimeout(pending);
      pending = window.setTimeout(render, 150);
    };
    scope.add(() => clearTimeout(pending));
    scope.on(window, 'resize', refresh);
    scope.on(window, 'online', refresh);
    scope.on(window, 'offline', refresh);
    for (const query of ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)']) scope.on(matchMedia(query), 'change', refresh);
    render();
    root.append(
      row(copyButton(asText, 'Copy as text'), copyButton(() => JSON.stringify(asObject(), null, 2), 'Copy as JSON'), button('Refresh', render)),
      headline,
      note('These values are read by the page from your own browser and shown here. They are not sent anywhere. The table updates when you resize the window.'),
      tables,
    );
    return scope.dispose;
  },
};

const LOCATION = ['standard', 'left', 'right', 'numpad'];
const keyLabel = (key: string) => (key === ' ' ? 'Space' : key);

export const keyboardTester: WebApp = {
  id: 'keyboard-tester',
  name: 'Keyboard Tester',
  description: 'Press any key to see the values a web page receives for it (key, code, legacy key code, modifiers) and check that every key on a keyboard works.',
  category: 'developer',
  keywords: ['key code', 'keycode', 'keydown', 'event.key', 'event.code', 'keyboard test', 'modifier keys', 'shortcut'],
  features: [
    'Shows key, code, legacy keyCode, location, modifiers and repeat for each press',
    'Keys held down right now',
    'Every different key pressed so far',
    'Log of the last 25 key presses',
    'Can stop the browser acting on keys such as Tab and Space while you test',
  ],
  keys: [{ on: ['Escape'], does: 'turn off key blocking' }],
  mount(root) {
    const scope = new Scope();
    const facts = ['key', 'code', 'keyCode', 'location', 'modifiers', 'repeat'] as const;
    const cells = new Map<string, HTMLElement>();
    const grid = h('dl', { className: 'wa-facts', tabIndex: -1, attrs: { 'aria-label': 'Last key pressed' } }, ...facts.map((name) => {
      const value = h('dd', { textContent: '–' });
      cells.set(name, value);
      return h('div', {}, h('dt', { textContent: name === 'keyCode' ? 'keyCode (legacy)' : name }), value);
    }));
    const status = statusLine('Press a key. Keys are read while this page is open; nothing is stored or sent.');
    const held = h('ul', { className: 'wa-keys', attrs: { 'aria-label': 'Keys held down now' } });
    const seen = h('ul', { className: 'wa-keys', attrs: { 'aria-label': 'Keys pressed so far' } });
    const log = h('tbody');
    const down = new Map<string, string>();
    const tested = new Map<string, string>();
    const block = check('Stop the browser acting on keys (Tab, Space, shortcuts). Press Escape to turn this off.', false);

    const chips = (list: HTMLElement, items: Map<string, string>, className = '') =>
      list.replaceChildren(...[...items.values()].map((text) => h('li', { textContent: text, className })));

    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if (block.input.checked) {
        if (event.key === 'Escape') {
          block.input.checked = false;
          setStatus(status, 'Keys go to the browser again.');
        } else event.preventDefault();
      }
      const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta'].filter(Boolean).join(' + ') || 'none';
      const values: Record<(typeof facts)[number], string> = {
        key: keyLabel(event.key), code: event.code || '(empty)', keyCode: String(event.keyCode),
        location: LOCATION[event.location] ?? String(event.location), modifiers, repeat: event.repeat ? 'yes' : 'no',
      };
      for (const name of facts) cells.get(name)!.textContent = values[name];
      const id = event.code || event.key;
      down.set(id, keyLabel(event.key));
      chips(held, down, 'down');
      if (!tested.has(id)) {
        tested.set(id, event.code || keyLabel(event.key));
        chips(seen, tested);
      }
      if (!event.repeat) {
        log.prepend(h('tr', {}, ...[values.key, values.code, values.keyCode, values.location, values.modifiers].map((text) => h('td', { textContent: text }))));
        while (log.children.length > 25) log.lastElementChild!.remove();
        setStatus(status, `${values.key} (${values.code}) pressed. ${tested.size} different keys so far.`);
      }
    });
    scope.on(window, 'keyup', (event: KeyboardEvent) => {
      down.delete(event.code || event.key);
      // macOS swallows the keyup of other keys while Command is held, so letting go of it clears the lot.
      if (event.key === 'Meta') down.clear();
      chips(held, down, 'down');
    });
    scope.on(window, 'blur', () => { down.clear(); chips(held, down, 'down'); });

    const reset = button('Clear', (event) => {
      // Space or Enter on a focused Clear is more likely a key being tested than a wish to clear, so ask first.
      if (event.detail === 0 && tested.size > 0 && !confirm('Clear all the keys pressed so far?')) return;
      down.clear();
      tested.clear();
      chips(held, down);
      chips(seen, tested);
      log.replaceChildren();
      for (const cell of cells.values()) cell.textContent = '–';
      setStatus(status, 'Cleared. Press a key.');
      // Take focus off the button, so the next Space or Enter is tested rather than clearing again.
      grid.focus();
    });
    root.append(
      grid, status, row(reset, block.el),
      h('h3', { textContent: 'Held down now' }), held,
      h('h3', { textContent: 'Pressed so far' }), seen,
      h('h3', { textContent: 'Last 25 key presses' }),
      h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' },
        h('thead', {}, h('tr', {}, ...['key', 'code', 'keyCode', 'location', 'modifiers'].map((text) => h('th', { scope: 'col', textContent: text })))),
        log)),
      note('Some keys never reach a web page: the operating system keeps combinations such as Alt+Tab or the Windows key for itself.'),
    );
    return scope.dispose;
  },
};
