// A times-table drill: pick tables, answer a run of questions, and see what to practise.
import './practice.css';
import { Scope, button, check, field, h, note, row, select, setStatus, statusLine } from './dom.ts';
import { timesTablePracticeMeta } from './practice-meta.ts';
import type { WebApp } from './types.ts';

interface Question { a: number; b: number }
interface Answered extends Question { given: number; right: boolean }

/** A shuffled run of questions from the chosen tables, with no fact asked twice in a row. */
export function makeQuestions(tables: number[], count: number, upTo: number, random: () => number = Math.random): Question[] {
  const pool: Question[] = tables.flatMap((a) => Array.from({ length: upTo }, (_, i) => ({ a, b: i + 1 })));
  const out: Question[] = [];
  let bag: Question[] = [];
  while (out.length < count) {
    if (bag.length === 0) {
      bag = [...pool];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [bag[i], bag[j]] = [bag[j]!, bag[i]!];
      }
      const last = out.at(-1);
      if (last && bag.length > 1 && bag[0]!.a === last.a && bag[0]!.b === last.b) bag.push(bag.shift()!);
    }
    // Sometimes ask it the other way round (8 × 7 as well as 7 × 8).
    const next = bag.shift()!;
    out.push(random() < 0.5 ? next : { a: next.b, b: next.a });
  }
  return out;
}

const seconds = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

export const timesTablePractice: WebApp = {
  ...timesTablePracticeMeta,
  mount(root, preset) {
    const scope = new Scope();
    const start = typeof preset?.tables === 'string' ? preset.tables.split(',').map(Number) : [2, 3, 4, 5, 6, 7, 8, 9, 10];
    const boxes = Array.from({ length: 12 }, (_, i) => check(String(i + 1), start.includes(i + 1)));
    const length = select([['10', '10 questions'], ['20', '20 questions'], ['50', '50 questions']], '20');
    const upTo = select([['10', 'up to × 10'], ['12', 'up to × 12']], '12');
    const startButton = button('Start', () => begin(), 'primary');
    const prompt = h('p', { className: 'mp-question', attrs: { 'aria-live': 'polite' } }, 'Pick tables, then press Start.');
    const answer = h('input', { type: 'text', inputMode: 'numeric', autocomplete: 'off', disabled: true, className: 'mp-answer' });
    const form = h('form', { className: 'mp-form' }, field('Your answer', answer), h('button', { type: 'submit', textContent: 'Check', disabled: true }));
    const status = statusLine('');
    const cells = new Map<string, HTMLElement>();
    const facts = h('dl', { className: 'wa-facts' }, ...[['progress', 'Question'], ['score', 'Right'], ['streak', 'Streak'], ['time', 'Time']].map(([key, label]) => {
      const value = h('dd', { textContent: '–' });
      cells.set(key!, value);
      return h('div', {}, h('dt', { textContent: label! }), value);
    }));
    const review = h('div', { className: 'mp-review' });

    let questions: Question[] = [];
    let index = 0;
    let answered: Answered[] = [];
    let streak = 0;
    let startedAt = 0;
    const submit = form.querySelector('button')!;

    const paint = () => {
      cells.get('progress')!.textContent = questions.length ? `${Math.min(index + 1, questions.length)} of ${questions.length}` : '–';
      cells.get('score')!.textContent = questions.length ? String(answered.filter((x) => x.right).length) : '–';
      cells.get('streak')!.textContent = questions.length ? String(streak) : '–';
      cells.get('time')!.textContent = startedAt ? seconds(Date.now() - startedAt) : '–';
    };
    const ask = () => {
      const q = questions[index]!;
      prompt.textContent = `${q.a} × ${q.b} = ?`;
      answer.value = '';
      answer.focus();
      paint();
    };
    const finish = (verdict: string) => {
      const right = answered.filter((x) => x.right).length;
      const time = seconds(Date.now() - startedAt);
      prompt.textContent = `${right} out of ${answered.length}`;
      answer.value = '';
      answer.disabled = true;
      submit.disabled = true;
      startButton.textContent = 'Play again';
      setStatus(status, `${verdict} Finished: ${right} of ${answered.length} right in ${time}.`, right === answered.length ? 'ok' : '');
      const wrong = answered.filter((x) => !x.right);
      review.replaceChildren(wrong.length
        ? h('div', {}, h('h3', { textContent: 'Practise these' }), h('ul', {}, ...wrong.map((x) => h('li', { textContent: `${x.a} × ${x.b} = ${x.a * x.b} (you wrote ${x.given})` }))))
        : h('p', { textContent: 'Every answer was right. Try more tables or a longer round.' }));
      paint();
      startedAt = 0;
    };
    const begin = () => {
      const tables = boxes.map((box, i) => (box.input.checked ? i + 1 : 0)).filter(Boolean);
      if (tables.length === 0) { setStatus(status, 'Pick at least one table.', 'error'); return; }
      questions = makeQuestions(tables, Number(length.value), Number(upTo.value));
      index = 0;
      answered = [];
      streak = 0;
      startedAt = Date.now();
      answer.disabled = false;
      submit.disabled = false;
      review.replaceChildren();
      setStatus(status, 'Type the answer and press Enter.');
      ask();
    };
    scope.on(form, 'submit', (event: SubmitEvent) => {
      event.preventDefault();
      if (answer.disabled || index >= questions.length) return;
      // Arabic-Indic and Persian digits count as the same numbers.
      const text = answer.value.trim().replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf));
      if (text === '') return;
      const given = Number(text);
      // A slip such as letters is not an answer: the same question stays.
      if (!Number.isFinite(given)) { setStatus(status, 'Type a number, such as 42.', 'error'); answer.select(); return; }
      const q = questions[index]!;
      const right = given === q.a * q.b;
      answered.push({ ...q, given, right });
      streak = right ? streak + 1 : 0;
      const verdict = right ? `Right: ${q.a} × ${q.b} = ${q.a * q.b}.` : `Not quite: ${q.a} × ${q.b} = ${q.a * q.b}.`;
      index++;
      if (index >= questions.length) return finish(verdict);
      setStatus(status, verdict, right ? 'ok' : 'error');
      ask();
    });
    scope.interval(() => { if (startedAt) cells.get('time')!.textContent = seconds(Date.now() - startedAt); }, 500);
    paint();
    root.append(
      h('fieldset', { className: 'mp-tables' }, h('legend', { textContent: 'Tables' }), ...boxes.map((box) => box.el)),
      row(field('Length', length), field('Facts', upTo), startButton),
      prompt, form, status, facts, review,
      note('Nothing is stored or sent; the questions are made in this page.'),
    );
    return scope.dispose;
  },
};
