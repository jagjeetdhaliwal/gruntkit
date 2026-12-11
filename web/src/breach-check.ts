// The password checker's breach check, loaded only on its page. It runs when the
// visitor presses the button, never as they type: the password is hashed here with
// SHA-1 (WebCrypto), only the first 5 hex characters go to this site's /api/pwned/,
// which asks Have I Been Pwned's Pwned Passwords, and the rest of the hash is looked
// for in the answer here (see src/engines/convert/pwned.ts, shared with the CLI).
import { breachCount, breachVerdict, PWNED_SOURCE, PWNED_URL } from '../../src/engines/convert/pwned.ts';
import { h } from './dom.ts';
import { browserPlatform } from './platform.ts';

export const BREACH_NOTE = 'Only the first 5 characters of the password’s SHA-1 fingerprint go to our server, which asks Have I Been Pwned; the password itself never leaves this device.';

/** The button, its note and its result; `read` gives the password as typed now. */
export function breachCheck(read: () => string, form: HTMLFormElement): HTMLElement {
  const button = h('button', { type: 'button', className: 'btn', textContent: 'Check against known breaches' });
  const note = h('p', { className: 'breach-note', id: 'breach-note', textContent: BREACH_NOTE });
  button.setAttribute('aria-describedby', note.id);
  const result = h('p', { className: 'breach-result', attrs: { role: 'status' } });
  const credit = h('p', { className: 'breach-credit' }, 'Breach data from ', h('a', { href: PWNED_URL, textContent: PWNED_SOURCE, rel: 'noopener' }), ', by Troy Hunt.');

  let turn = 0;
  const show = (text: string, state?: 'found' | 'clear' | 'error') => {
    result.textContent = text;
    if (state) result.dataset.state = state;
    else delete result.dataset.state;
  };
  // A result belongs to the password it was made for: typing clears it.
  form.addEventListener('input', () => { turn++; show(''); button.disabled = false; });

  button.addEventListener('click', async () => {
    const password = read();
    if (!password) { show('Type a password first.', 'error'); return; }
    const mine = ++turn;
    button.disabled = true;
    show('Checking…');
    try {
      const count = await breachCount(password, browserPlatform);
      if (mine === turn) show(breachVerdict(count), count > 0 ? 'found' : 'clear');
    } catch (error) {
      if (mine === turn) show((error as Error).message, 'error');
    } finally {
      if (mine === turn) button.disabled = false;
    }
  });
  return h('div', { className: 'breach-check' }, h('div', { className: 'breach-row' }, button, note), result, credit);
}
