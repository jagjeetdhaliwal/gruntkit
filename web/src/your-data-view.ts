// The "Your data" page (/your-data) as one string of HTML. scripts/prerender.ts writes it into the page built ahead
// of time and web/src/pages.ts draws it in the browser, so the two say the same thing: test/browser/pages.spec.ts
// compares them. What only a browser can know is left to it, in the parts marked data-live: how many bytes each
// thing takes here, anything else found in this site's storage, the models downloaded, and the buttons that erase.
//
// Every statement was checked against the code: KEPT against the keys of web/src/storage.ts (test/page-views.test.ts
// fails when a key has no row, or when a page or app stores under a name that is not one of them), and "What leaves
// your device" is LEAVES in web/src/views.ts. "Erase all" empties both of the browser's stores, the model cache and
// the pages kept for offline use (eraseAll in storage.ts, then eraseModels and clearOffline), so what it says it
// removes is everything the page lists. The offline copies are listed from the service worker's own index
// (offline.ts reads it through offline-rules.ts, as the worker does).
import { BUDGET_BYTES } from './offline-rules.ts';
import { KEPT, type Kept } from './kept.ts';
import { LEAVES, esc } from './views.ts';

export { KEPT, type Kept } from './kept.ts';

/**
 * A row of the list: what is kept and why, how big it is here (the browser fills that in), and where to clear it.
 * The spaces between the parts are not drawn (the row is a grid); they keep the parts apart as plain text.
 */
export const keptRowHtml = (item: Kept): string =>
  `<div class="kept-row" data-key="${esc(item.key)}"><div class="kept-what"><span class="kept-name">${esc(item.what)}</span> <span class="small">${esc(item.why)}</span></div> `
  + `<span class="kept-size" data-live></span> `
  + (item.href ? `<a class="kept-where" href="${esc(item.href)}">${esc(item.where)}</a>` : `<span class="kept-where">${esc(item.where)}</span>`) + '</div>';

export function yourDataHtml(): string {
  return '<div class="prose"><div class="page-head"><h1 class="tool-title">Your data</h1>'
    + '<p class="lede">There are no accounts, and the tools run on your device, so no server ever sees your files or what you type into a tool. This browser keeps a few small things so the site remembers you. This is all of it.</p></div>'
    // The browser adds a row, marked data-live, for anything else it finds in this site's storage.
    + `<section class="block"><h2>Kept in this browser</h2><div class="kept" id="kept">${KEPT.map(keptRowHtml).join('')}</div></section>`
    // The files themselves and the button that erases them are the browser's to show.
    + '<section class="block"><h2>Downloaded AI models</h2><p class="small">The AI image tools download their model once and keep it in this browser’s cache. Nothing about your pictures is kept.</p>'
    + '<div data-live id="kept-models"></div></section>'
    // What the service worker keeps (offline-sw.ts); the list, its size and the button are the browser's to show.
    + '<section class="block"><h2>Pages kept for offline use</h2><p class="small">Each page you open here is kept in this browser with the files it used: its scripts, and any engine a tool downloaded, such as FFmpeg (the AI image models are kept once, in the list above). It then opens again without a connection. Nothing is downloaded for a page you have not opened. '
    + `Beyond ${BUDGET_BYTES / 2 ** 20} MB, or a third of the space this browser gives the site, the pages used least recently are let go. The copies are of this site’s own pages and files: nothing you type or open in a tool is in them. To keep none, untick the box below: the copies are deleted and nothing more is kept until you tick it again.</p>`
    + '<div data-live id="kept-offline"></div></section>'
    + `<section class="block"><h2>What leaves your device</h2><ul class="leaves">${LEAVES.map(([title, text]) => `<li><strong>${esc(title)}</strong> ${esc(text)}</li>`).join('')}</ul></section>`
    + '<section class="erase-box"><div><h2>Erase everything</h2>'
    + '<p><span data-live id="kept-total"></span> Erasing removes everything listed on this page: your settings, history and favourites, what you made in the apps, any downloaded AI models and the pages kept for offline use.</p><p class="small" aria-live="polite" data-live id="erase-said"></p></div>'
    + '<div data-live id="erase-buttons"></div></section></div>';
}
