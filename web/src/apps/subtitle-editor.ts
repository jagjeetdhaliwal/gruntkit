// A subtitle editor: subtitles are read with the same code as the subtitle tools
// (src/engines/media/subtitles.ts), edited line by line in a table, previewed
// over a local video, and written out in any supported format. Files are read
// in the browser and never uploaded.
import { readSubtitles, writeSubtitles, FORMAT_NAMES, WRITE_FORMATS, type Cue, type WriteFormat } from '../../../src/engines/media/subtitles.ts';
import type { WebApp } from './types.ts';
import { subtitleEditorMeta } from './music-meta.ts';
import { Scope, button, copyButton, field, filePicker, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';
import './music.css';

/** Milliseconds as h:mm:ss.mmm. */
function show(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000), m = Math.floor(total / 60_000) % 60, s = Math.floor(total / 1000) % 60, f = total % 1000;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
}

/** h:mm:ss.mmm, mm:ss.mmm or seconds (a comma works as the decimal point) to milliseconds; undefined if unreadable. */
function parse(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return undefined;
  const parts = t.split(':').map(Number);
  let seconds = 0;
  for (const p of parts) seconds = seconds * 60 + p;
  return Math.round(seconds * 1000);
}

const READS = 'SRT, WebVTT, ASS/SSA, SBV, TTML or SCC';

const MIME: Record<WriteFormat, string> = { srt: 'application/x-subrip', vtt: 'text/vtt', ass: 'text/x-ssa', sbv: 'text/plain', ttml: 'application/ttml+xml', scc: 'text/plain' };

export const subtitleEditor: WebApp = {
  ...subtitleEditorMeta,
  mount(root) {
    const scope = new Scope();
    let cues: Cue[] = [];
    let selected = -1;
    let name = 'subtitles';
    const status = statusLine('Open a subtitle file, or paste subtitles below and press Load.');
    const source = h('textarea', { rows: 6, spellcheck: false, placeholder: '1\n00:00:01,000 --> 00:00:03,000\nFirst line' });
    const body = h('tbody');
    const table = h('table', { className: 'wa-subs' }, h('thead', {}, h('tr', {}, ...['#', 'Start', 'End', 'Text'].map((t) => h('th', { scope: 'col' }, t)), h('th', { scope: 'col' }, h('span', { className: 'wa-sr' }, 'Delete')))), body);
    const format = select(WRITE_FORMATS.map((f) => [f, FORMAT_NAMES[f]] as const), 'srt');
    const output = h('textarea', { rows: 8, readOnly: true, spellcheck: false });
    const shiftBy = h('input', { type: 'text', value: '0', inputMode: 'decimal' });
    const video = h('video', { controls: true, hidden: true });
    const line = h('div', { className: 'wa-sub-line', attrs: { 'aria-live': 'off' } });
    const stage = h('div', { className: 'wa-sub-stage', hidden: true }, video, line);

    const write = () => {
      if (!cues.length) { output.value = ''; return; }
      const { text, notes } = writeSubtitles(cues, format.value as WriteFormat);
      output.value = text;
      if (notes.length) setStatus(status, notes.join(' '));
    };
    const draw = () => {
      body.replaceChildren(...cues.map((cue, i) => {
        const start = h('input', { type: 'text', value: show(cue.start), attrs: { 'aria-label': `Start of line ${i + 1}` } });
        const end = h('input', { type: 'text', value: show(cue.end), attrs: { 'aria-label': `End of line ${i + 1}` } });
        const text = h('textarea', { value: cue.text, rows: Math.max(1, cue.text.split('\n').length), attrs: { 'aria-label': `Text of line ${i + 1}` } });
        const time = (input: HTMLInputElement, key: 'start' | 'end') => () => {
          const ms = parse(input.value);
          if (ms === undefined) { input.setAttribute('aria-invalid', 'true'); return setStatus(status, `Line ${i + 1}: "${input.value}" is not a time such as 0:01:02.500.`, 'error'); }
          input.removeAttribute('aria-invalid');
          cue[key] = ms;
          if (cue.end < cue.start) setStatus(status, `Line ${i + 1} ends before it starts.`, 'error');
          write();
        };
        start.addEventListener('change', time(start, 'start'));
        end.addEventListener('change', time(end, 'end'));
        text.addEventListener('input', () => { cue.text = text.value; write(); });
        const remove = button('Delete', () => { cues.splice(i, 1); selected = -1; draw(); write(); });
        remove.setAttribute('aria-label', `Delete line ${i + 1}`);
        const tr = h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, start), h('td', {}, end), h('td', {}, text),
          h('td', {}, remove));
        tr.addEventListener('focusin', () => {
          selected = i;
          if (!video.hidden && Math.abs(video.currentTime * 1000 - cue.start) > 250 && video.paused) video.currentTime = cue.start / 1000;
        });
        return tr;
      }));
    };
    const load = (text: string, what = 'This text') => {
      try {
        const parsed = readSubtitles(text, 'auto');
        cues = parsed.cues.map((c) => ({ ...c }));
        selected = -1;
        draw();
        if (WRITE_FORMATS.includes(parsed.format as WriteFormat)) format.value = parsed.format;
        write();
        setStatus(status, `Loaded ${cues.length} line${cues.length === 1 ? '' : 's'} of ${FORMAT_NAMES[parsed.format]}.`, 'ok');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // The reader's own message names its `from` option, which this editor does not have.
        setStatus(status, message.startsWith('Could not tell the subtitle format') ? `${what} is not subtitles this editor can read (${READS}).` : message, 'error');
      }
    };
    const addLine = () => {
      const after = selected >= 0 ? cues[selected] : cues.at(-1);
      const start = !video.hidden ? Math.round(video.currentTime * 1000) : after ? after.end + 100 : 0;
      const cue = { start, end: start + 2000, text: 'New line' };
      cues.push(cue);
      cues.sort((a, b) => a.start - b.start);
      draw();
      write();
      // The new line is the one the video buttons change next, wherever sorting put it.
      selected = cues.indexOf(cue);
      body.children[selected]?.querySelector('textarea')?.focus();
      setStatus(status, `Added a line at ${show(start)}.`);
    };
    const shiftAll = () => {
      const seconds = Number(shiftBy.value.replace(',', '.'));
      if (!Number.isFinite(seconds) || seconds === 0) return setStatus(status, 'Enter a number of seconds to move by, such as 1.5 or -0.25.', 'error');
      const ms = Math.round(seconds * 1000);
      // Lines moved before 0:00 are cut to start there, or dropped if they would end before it.
      const cut = cues.filter((c) => c.start + ms < 0 && c.end + ms > 0).length;
      const dropped = cues.filter((c) => c.end + ms <= 0).length;
      cues = cues.map((c) => ({ ...c, start: Math.max(0, c.start + ms), end: Math.max(0, c.end + ms) })).filter((c) => c.end > 0);
      selected = -1;
      draw();
      write();
      const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;
      setStatus(status, [`Moved every line ${seconds > 0 ? 'later' : 'earlier'} by ${Math.abs(seconds)} s.`,
        cut ? `${lines(cut)} now start${cut === 1 ? 's' : ''} at 0:00 and ${cut === 1 ? 'is' : 'are'} shorter.` : '',
        dropped ? `${lines(dropped)} ended before 0:00 and ${dropped === 1 ? 'was' : 'were'} removed.` : ''].filter(Boolean).join(' '), 'ok');
    };
    const setFromVideo = (key: 'start' | 'end') => {
      if (video.hidden) return setStatus(status, 'Open a video first.', 'error');
      if (selected < 0 || !cues[selected]) return setStatus(status, 'Click into a line first.', 'error');
      cues[selected]![key] = Math.round(video.currentTime * 1000);
      const keep = selected;
      draw();
      write();
      selected = keep;
      setStatus(status, `Line ${keep + 1} ${key === 'start' ? 'starts' : 'ends'} at ${show(cues[keep]![key])}.`);
    };

    // The line on screen follows the video.
    scope.on(video, 'timeupdate', () => {
      const ms = video.currentTime * 1000;
      const index = cues.findIndex((c) => ms >= c.start && ms < c.end);
      line.textContent = index >= 0 ? cues[index]!.text.replace(/<\/?[ibu]>/g, '') : '';
      [...body.children].forEach((tr, i) => tr.classList.toggle('now', i === index));
    });
    format.addEventListener('change', write);

    const subsPicker = filePicker('Open subtitles', '.srt,.vtt,.ass,.ssa,.sbv,.ttml,.dfxp,.xml,.scc,.txt', (file) => {
      void file.text().then((text) => {
        if (scope.done) return;
        // Binary bytes (a picture, a video) are not shown in the box.
        if (text.includes('\0') || (text.match(/\uFFFD/g)?.length ?? 0) > 2) return setStatus(status, `${file.name} is not a subtitle file this editor can read (${READS}).`, 'error');
        name = file.name.replace(/\.[^.]+$/, '') || 'subtitles';
        source.value = text;
        load(text, file.name);
      });
    }, root);
    const videoPicker = filePicker('Open a video to preview', 'video/*', (file) => {
      video.src = scope.url(file);
      video.hidden = false;
      stage.hidden = false;
    }, undefined, 'It plays here only; nothing is uploaded.');

    root.append(
      row(subsPicker, videoPicker),
      field('Subtitles to load', source),
      row(button('Load', () => load(source.value), 'primary'), button('Add line', addLine)),
      status,
      stage,
      row(button('Set start to video time', () => setFromVideo('start')), button('Set end to video time', () => setFromVideo('end'))),
      table,
      h('div', { className: 'wa-row end' }, field('Move every line by (seconds)', shiftBy), button('Move', shiftAll)),
      h('div', { className: 'wa-row end' }, field('Save as', format),
        button('Save file', () => {
          if (!cues.length) return setStatus(status, 'There are no lines to save.', 'error');
          const to = format.value as WriteFormat;
          saveBlob(new Blob([output.value], { type: MIME[to] }), `${name}.${to}`);
        }, 'primary'),
        copyButton(() => output.value)),
      field('Result', output),
      note('Italic, bold and underline are written as <i>, <b> and <u> in the text.'),
    );
    return scope.dispose;
  },
};
