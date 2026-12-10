// "Ask AI to pick a tool": loaded only when the visitor chooses it. Sends the words
// typed (never files) to /api/search, which asks Cloudflare AI Search, and shows the
// best match and a few more. The answer names tools by id; names and descriptions
// come from this page's own index.
import { h, navigate } from './dom.ts';
import { lookup } from './entries.ts';
import type { Entry } from './views.ts';

interface Answer { results?: { id: string }[]; error?: string }

const PRIVACY = 'Only your words are sent, to find a tool. Your files never leave this device.';

/** Fill `panel` with the answer. Resolves true when there is at least one tool to show. */
export async function askAi(query: string, panel: HTMLElement, done: () => void): Promise<boolean> {
  let answer: Answer;
  try {
    const response = await fetch('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query.slice(0, 300) }) });
    answer = (await response.json().catch(() => ({}))) as Answer;
    if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}.`);
  } catch (error) {
    const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
    panel.replaceChildren(h('p', { className: 'ai-error', attrs: { role: 'alert' }, textContent: `AI search is not available right now.${reason} The matches below are from your device.` }));
    return false;
  }
  const found = [...new Set((answer.results ?? []).map((result) => result.id))].map(lookup).filter((entry): entry is Entry => Boolean(entry));
  const [best, ...rest] = found;
  if (!best) {
    panel.replaceChildren(h('p', { className: 'ai-error', attrs: { role: 'alert' }, textContent: 'AI search found no tool for that. Try other words; the matches below are from your device.' }));
    return false;
  }
  const open = (id: string) => (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    done();
    navigate(`/${id}`);
  };
  const card = h('a', { href: `/${best.id}`, className: 'ai-best' },
    h('span', { className: 'ai-best-top' }, h('span', { className: 'ai-best-name', textContent: best.name }), h('span', { className: 'tid', textContent: best.id })),
    h('span', { className: 'ai-why', textContent: best.description }),
    h('span', { className: 'btn-fill', textContent: 'Open this tool' }),
  );
  card.addEventListener('click', open(best.id));
  const more = rest.map((entry) => {
    const link = h('a', { href: `/${entry.id}`, className: 'ai-more' },
      h('span', {}, h('strong', { textContent: entry.name }), h('span', { className: 'dim', textContent: ` — ${entry.description}` })),
      h('span', { className: 'tid dim', textContent: entry.id }));
    link.addEventListener('click', open(entry.id));
    return h('li', {}, link);
  });
  panel.replaceChildren(
    h('div', { attrs: { 'aria-live': 'polite' } },
      h('p', { className: 'eyebrow', textContent: 'Best match' }), card,
      more.length ? h('p', { className: 'eyebrow', textContent: 'Also useful' }) : '',
      more.length ? h('ul', { className: 'ai-list' }, ...more) : '',
      h('p', { className: 'small', textContent: PRIVACY })),
  );
  return true;
}
