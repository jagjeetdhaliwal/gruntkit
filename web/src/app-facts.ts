// What an app does, under it on its page: its features, the keys it binds, the files it opens and saves, what it
// keeps in this browser and whether it works offline, as one string of HTML. scripts/prerender.ts writes it into the
// page built ahead of time and web/src/app-page.ts draws the same string in the browser. test/app-facts.test.ts holds
// what the apps say (AppMeta.features and the facts beside them) to their code.
import { MODELS, TOOL_MODELS, modelMegabytes } from '../../src/engines/vision-ai/models.ts';
import type { AppMeta } from './apps/types.ts';
import { KEPT } from './kept.ts';
import { acceptedText, capitalFirst, esc } from './views.ts';

/** How a key the code compares event.key or event.code with is written on the page. */
const KEY_NAMES: Record<string, string> = {
  ' ': 'Space', Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: 'Enter',
  Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down',
};
export const keyName = (key: string): string =>
  KEY_NAMES[key] ?? (/^Key[A-Z]$/.test(key) ? key.slice(3) : /^Digit\d$/.test(key) ? key.slice(5) : key.length === 1 ? key.toUpperCase() : key);

/** What an app keeps in this browser: the rows of "Your data" that point at its page. */
export const keptBy = (appId: string) => KEPT.filter((item) => item.href === `/${appId}`);

/** What an app keeps in this browser, in words: the rows of "Your data" for it, and the model of an app that runs one. */
function keptHtml(appId: string, saves: boolean): string {
  const said = [
    ...keptBy(appId).map((item) => item.why),
    ...(TOOL_MODELS[appId] ? [`The model it runs (about ${modelMegabytes(MODELS[TOOL_MODELS[appId]])} MB), once downloaded.`] : []),
  ];
  if (said.length) return `${esc(said.join(' '))} <a href="/your-data">Your data</a> lists ${said.length > 1 ? 'them' : 'it'} and can erase ${said.length > 1 ? 'them' : 'it'}.`;
  return saves ? 'Nothing: what you make here is gone when you leave the page, unless you save it.' : 'Nothing.';
}

/** The sentence an app's page says about working offline, as a tool's page says it (scripts/prerender.ts). */
export const OFFLINE_NOTE = 'Once you have used it here, it works offline too.';

/**
 * The section under an app that lists what it does (AppMeta.features), the keys it binds, the files it opens and
 * saves, what it keeps in this browser (from the rows of "Your data", so the two cannot differ) and whether it works
 * offline. scripts/prerender.ts writes it into the page built ahead of time and web/src/app-page.ts draws the same.
 */
export function appFactsHtml(app: Pick<AppMeta, 'id' | 'name' | 'features' | 'keys' | 'opens' | 'saves' | 'online'>): string {
  const kept = keptBy(app.id);
  const opens = [...new Set(app.opens?.flatMap((accept) => acceptedText(accept.split(',')).split(', ')) ?? [])];
  const facts: [string, string][] = [
    // One line for each binding: its keys, then what they do.
    ...(app.keys?.length ? [['Keys', `<ul class="keys">${app.keys.map(({ on, does }) => `<li>${on.map((key) => `<kbd>${esc(keyName(key))}</kbd>`).join(' ')} ${esc(does)}</li>`).join('')}</ul>`] as [string, string]] : []),
    ...(opens.length ? [['Opens', `${esc(capitalFirst(opens.join(', ')))}. The file stays on your device.`] as [string, string]] : []),
    ...(app.saves?.length ? [['Saves', `${esc(app.saves.join(', '))}.`] as [string, string]] : []),
    ['Kept in this browser', keptHtml(app.id, Boolean(app.saves?.length))],
    ['Offline', esc(app.online ?? OFFLINE_NOTE)],
  ];
  return `<section class="app-facts"><h2>${esc(app.name)} features</h2><ul class="features">${app.features.map((feature) => `<li>${esc(feature)}</li>`).join('')}</ul>`
    + `<dl>${facts.map(([term, text]) => `<dt>${term}</dt><dd>${text}</dd>`).join('')}</dl></section>`;
}
