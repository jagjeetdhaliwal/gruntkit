// Light or dark. The page follows the device until the header button is pressed;
// the choice is then remembered. index.html applies a remembered choice before the
// first paint, so there is no flash of the other theme.
import { CHANGED, KEYS, readSetting, writeSetting } from './storage.ts';

type Theme = 'light' | 'dark';

const media = matchMedia('(prefers-color-scheme: dark)');

const chosen = (): Theme | null => {
  const value = readSetting(KEYS.theme);
  return value === 'light' || value === 'dark' ? value : null;
};

export const currentTheme = (): Theme => chosen() ?? (media.matches ? 'dark' : 'light');

const MOON = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
const SUN = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';

function apply(button: HTMLButtonElement | null): void {
  const pick = chosen();
  if (pick) document.documentElement.dataset.theme = pick;
  else delete document.documentElement.dataset.theme;
  const theme = currentTheme();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#131411' : '#F5F3EE');
  if (!button) return;
  const next = theme === 'dark' ? 'light' : 'dark';
  button.setAttribute('aria-label', `Switch to ${next} theme`);
  button.title = `Switch to ${next} theme`;
  button.innerHTML = theme === 'dark' ? SUN : MOON;
}

export function initTheme(button: HTMLButtonElement | null): void {
  apply(button);
  button?.addEventListener('click', () => {
    writeSetting(KEYS.theme, currentTheme() === 'dark' ? 'light' : 'dark');
  });
  media.addEventListener('change', () => apply(button));
  addEventListener(CHANGED, () => apply(button));
}
