// Shared building blocks for the browser-only apps: an element builder, form
// helpers, and a Scope that remembers everything an app must undo on unmount.
import './apps.css';

export type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<HTMLElementTagNameMap[K]> & { attrs?: Record<string, string> };

/** Element builder. Text is always set as text, never as HTML. `attrs` are set with setAttribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const { attrs, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  for (const [key, value] of Object.entries(attrs ?? {})) el.setAttribute(key, value);
  el.append(...children.filter((c): c is Node | string => Boolean(c)));
  return el;
}

let sequence = 0;
export const uid = (): string => `wa-${++sequence}`;

/** Collects what an app started so one call can stop all of it. */
export class Scope {
  private undo: (() => void)[] = [];
  /** True once the app has been unmounted; async work checks it before touching anything. */
  done = false;

  add(fn: () => void): void {
    if (this.done) fn();
    else this.undo.push(fn);
  }
  on(target: EventTarget, type: string, listener: (event: any) => void, options?: AddEventListenerOptions | boolean): void {
    target.addEventListener(type, listener, options);
    this.add(() => target.removeEventListener(type, listener, options));
  }
  interval(fn: () => void, ms: number): () => void {
    const id = setInterval(fn, ms);
    const stop = () => clearInterval(id);
    this.add(stop);
    return stop;
  }
  /** An object URL that is revoked on unmount. */
  url(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.add(() => URL.revokeObjectURL(url));
    return url;
  }
  dispose = (): void => {
    this.done = true;
    for (const fn of this.undo.splice(0).reverse()) {
      try { fn(); } catch { /* keep undoing the rest */ }
    }
  };
}

/**
 * For an app's window keydown handler: true when the key belongs to the focused control (typing in a box, or a key
 * on a button or link reached by keyboard). A button in root that has focus only because it was clicked does not
 * keep the keys, so the app's shortcuts still work after a mouse click.
 */
export function controlKeys(scope: Scope, root: HTMLElement, controls = 'input, textarea, select, button, a, [contenteditable]'): (event: KeyboardEvent) => boolean {
  let clicked: Element | null = null;
  scope.on(root, 'pointerdown', (event: PointerEvent) => { clicked = event.target instanceof Element ? event.target.closest('button') : null; });
  scope.on(root, 'focusout', (event: FocusEvent) => { if (event.target === clicked) clicked = null; });
  return (event) => {
    const control = event.target instanceof HTMLElement ? event.target.closest(controls) : null;
    return control !== null && control !== clicked;
  };
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLDivElement {
  control.id ||= uid();
  const box = h('div', { className: 'field' }, h('label', { htmlFor: control.id, textContent: label }), control);
  if (hint) {
    const note = h('span', { className: 'hint', id: uid(), textContent: hint });
    control.setAttribute('aria-describedby', note.id);
    box.append(note);
  }
  return box;
}

export function check(label: string, checked = false): { el: HTMLLabelElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox', id: uid(), checked });
  return { el: h('label', { className: 'wa-check', htmlFor: input.id }, input, label), input };
}

export function button(label: string, onClick: (event: MouseEvent) => void, className = ''): HTMLButtonElement {
  const el = h('button', { type: 'button', textContent: label, className });
  el.addEventListener('click', onClick);
  return el;
}

export function numberInput(value: number, min: number, max: number, step: number | 'any' = 1): HTMLInputElement {
  return h('input', { type: 'number', value: String(value), min: String(min), max: String(max), step: String(step), inputMode: step === 1 ? 'numeric' : 'decimal' });
}

export function rangeInput(value: number, min: number, max: number, step = 1): HTMLInputElement {
  return h('input', { type: 'range', value: String(value), min: String(min), max: String(max), step: String(step) });
}

/** Read a number field, falling back and clamping so a half-typed value never breaks the app. */
export function readNumber(input: HTMLInputElement, fallback: number, min = -Infinity, max = Infinity): number {
  const value = Number(input.value);
  const used = input.value.trim() === '' || !Number.isFinite(value) ? fallback : Math.min(max, Math.max(min, value));
  // Show the number actually used (an empty box means the default, 0 may mean the least allowed), so nothing changes
  // unseen. Not while the box is being typed in, where it would fight the typing.
  if (used !== value && document.activeElement !== input) input.value = String(used);
  return used;
}

export function select(options: readonly (string | readonly [value: string, label: string])[], value?: string): HTMLSelectElement {
  return h('select', {}, ...options.map((option) => {
    const [v, label] = typeof option === 'string' ? [option, option] : option;
    return h('option', { value: v, textContent: label, selected: v === value });
  }));
}

/** A line that screen readers announce when its text changes. */
export function statusLine(text = ''): HTMLParagraphElement {
  return h('p', { className: 'wa-status', textContent: text, attrs: { role: 'status' } });
}

export function setStatus(el: HTMLElement, text: string, state: 'ok' | 'error' | '' = ''): void {
  el.textContent = text;
  el.dataset.state = state;
}

export function row(...children: Child[]): HTMLDivElement {
  return h('div', { className: 'wa-row' }, ...children);
}

export function note(text: string): HTMLParagraphElement {
  return h('p', { className: 'wa-note', textContent: text });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const two = (n: number) => String(n).padStart(2, '0');

/** 01:02:03 or 02:03, optionally with hundredths. */
export function clock(ms: number, hundredths = false): string {
  const total = Math.max(0, ms);
  const whole = hundredths ? Math.floor(total / 1000) : Math.ceil(total / 1000);
  const hours = Math.floor(whole / 3600);
  const text = `${hours > 0 ? `${two(hours)}:` : ''}${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`;
  return hundredths ? `${text}.${two(Math.floor(total / 10) % 100)}` : text;
}

/** A sortable timestamp for file names: 20260131-142500. */
export function fileStamp(date = new Date()): string {
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

export function downloadLink(url: string, name: string, label = `Download ${name}`): HTMLAnchorElement {
  return h('a', { href: url, download: name, className: 'btn', textContent: label });
}

/** Start a download for data made on the spot. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function copyButton(getText: () => string, label = 'Copy'): HTMLButtonElement {
  const el = button(label, async () => {
    try {
      await navigator.clipboard.writeText(getText());
      el.textContent = 'Copied';
    } catch {
      el.textContent = 'Copy failed';
    }
    setTimeout(() => { el.textContent = label; }, 1500);
  });
  return el;
}

/** A labelled file input that also takes a file dropped anywhere on `dropZone`. */
export function filePicker(label: string, accept: string, onFile: (file: File) => void, dropZone?: HTMLElement, hint?: string): HTMLDivElement {
  const input = h('input', { type: 'file', accept });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  });
  if (dropZone) {
    dropZone.addEventListener('dragover', (event) => event.preventDefault());
    dropZone.addEventListener('drop', (event) => {
      const file = event.dataTransfer?.files[0];
      if (!file) return;
      event.preventDefault();
      onFile(file);
    });
  }
  return field(label, input, hint);
}

/** Toggle buttons that switch between panels; exactly one is pressed. */
export function tabs<T extends string>(labels: readonly (readonly [T, string])[], initial: T, onChange: (id: T) => void): { el: HTMLDivElement; set: (id: T) => void } {
  const buttons = new Map<T, HTMLButtonElement>();
  const set = (id: T) => {
    for (const [key, el] of buttons) el.setAttribute('aria-pressed', String(key === id));
    onChange(id);
  };
  const el = h('div', { className: 'wa-tabs', attrs: { role: 'group', 'aria-label': 'View' } });
  for (const [id, label] of labels) {
    const b = button(label, () => set(id));
    buttons.set(id, b);
    el.append(b);
  }
  queueMicrotask(() => set(initial));
  return { el, set };
}

export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Resolve a CSS variable to its current value, for drawing outside CSS (canvas, exported SVG). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
