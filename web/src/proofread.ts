// The grammar and spell checkers' inline view, loaded only on their pages: the checked text with
// each problem marked. Choosing a mark lists its fixes; choosing a fix changes the text in the
// input box and checks it again.
import { applyAll, applySuggestion } from '../../src/engines/language/grammar.ts';
import type { GrammarLint } from '../../src/platform.ts';
import { h } from './dom.ts';

interface Mark { start: number; end: number; title: string; suggestions: GrammarLint['suggestions'] }

function marksOf(data: unknown): Mark[] {
  const value = data as { issues?: (GrammarLint & { problem: string })[]; misspellings?: { start: number; end: number; word: string; suggestions: string[] }[] } | undefined;
  if (value?.issues) return value.issues.map((i) => ({ start: i.start, end: i.end, title: `${i.kind}: ${i.message}`, suggestions: i.suggestions }));
  if (value?.misspellings) return value.misspellings.map((m) => ({ start: m.start, end: m.end, title: `Spelling: "${m.word}"`, suggestions: m.suggestions.map((text) => ({ kind: 'replace' as const, text })) }));
  return [];
}

const label = (s: GrammarLint['suggestions'][number]) => (s.kind === 'remove' ? 'Remove' : s.kind === 'insert-after' ? `Add "${s.text}"` : s.text === '' ? 'Remove' : s.text);

/** `input` is the tool's text box; `recheck` runs the tool again when typing does not. */
export function proofreadView(input: HTMLTextAreaElement, recheck: () => void): { el: HTMLElement; update: (data: unknown) => void } {
  const body = h('div', { className: 'proofread-text', attrs: { 'aria-live': 'polite' } });
  const fixes = h('div', { className: 'proofread-fixes', hidden: true, attrs: { role: 'group', 'aria-label': 'Fixes' } });
  const fixAll = h('button', { type: 'button', className: 'btn', textContent: 'Fix all', hidden: true });
  const el = h('section', { className: 'proofread', hidden: true, attrs: { 'aria-label': 'Problems in the text' } },
    h('div', { className: 'proofread-head' }, h('span', { className: 'eyebrow', textContent: 'In your text' }), fixAll), body, fixes);
  let marks: Mark[] = [];

  const change = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    recheck();
  };

  const choose = (mark: Mark, button: HTMLButtonElement) => {
    for (const other of body.querySelectorAll('.proofread-mark')) other.setAttribute('aria-pressed', String(other === button));
    fixes.hidden = false;
    fixes.replaceChildren(h('p', { className: 'hint', textContent: mark.title }),
      ...mark.suggestions.slice(0, 6).map((s) => {
        const fix = h('button', { type: 'button', className: 'btn proofread-fix', textContent: label(s) });
        fix.addEventListener('click', () => change(applySuggestion(input.value, mark, s)));
        return fix;
      }),
      mark.suggestions.length === 0 ? h('span', { className: 'hint', textContent: 'No suggestion.' }) : '');
  };

  fixAll.addEventListener('click', () => change(applyAll(input.value, marks.map((m) => ({ ...m, kind: '', message: '' })))));

  const update = (data: unknown) => {
    const text = input.value;
    // Only marks that still fit the text in the box (it may have changed since the check).
    const problem = (data as { issues?: { problem: string }[]; misspellings?: { word: string }[] } | undefined);
    const words = problem?.issues?.map((i) => i.problem) ?? problem?.misspellings?.map((m) => m.word) ?? [];
    marks = marksOf(data).filter((m, i) => text.slice(m.start, m.end) === words[i]);
    fixes.hidden = true;
    fixes.replaceChildren();
    el.hidden = marks.length === 0;
    fixAll.hidden = !marks.some((m) => m.suggestions.length > 0);
    const parts: (Node | string)[] = [];
    let at = 0;
    for (const mark of marks) {
      if (mark.start < at) continue; // Overlapping marks: keep the first.
      parts.push(text.slice(at, mark.start));
      const button = h('button', { type: 'button', className: 'proofread-mark', textContent: text.slice(mark.start, mark.end) || '·', title: mark.title, attrs: { 'aria-pressed': 'false' } });
      button.addEventListener('click', () => choose(mark, button));
      parts.push(button);
      at = mark.end;
    }
    parts.push(text.slice(at));
    body.replaceChildren(...parts);
  };
  return { el, update };
}
