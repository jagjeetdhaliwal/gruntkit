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
import { KEYS, SESSION_KEYS } from './storage.ts';
import { LEAVES, esc } from './views.ts';

/** One thing the site keeps in this browser: its storage key, what it is, why it is kept, and where to clear it. */
export interface Kept { key: string; what: string; why: string; where: string; href?: string }

export const KEPT: Kept[] = [
  { key: KEYS.theme, what: 'Theme', why: 'Light or dark, if you picked one with the header button.', where: 'Header button' },
  { key: KEYS.offlineOff, what: 'Offline copies turned off', why: 'That you asked this browser to keep no pages for offline use. Erasing everything keeps it, since it is a choice to store less.', where: 'The box under Pages kept for offline use' },
  { key: KEYS.sidebar, what: 'Sidebar size', why: 'Whether you collapsed the sidebar.', where: 'Sidebar button' },
  { key: KEYS.recent, what: 'Recently visited tools', why: 'The last 20 tools you opened and when. Shown on the home page and used to order search results.', where: 'Clear on the recent page', href: '/recent' },
  { key: KEYS.favourites, what: 'Favourites', why: 'The tools you starred. Export them to move to another browser.', where: 'Manage on the favourites page', href: '/favourites' },
  { key: KEYS.whiteboard, what: 'Whiteboard drawing', why: 'What you drew on the whiteboard, so it is still there next time.', where: 'Clear on the whiteboard', href: '/whiteboard' },
  { key: KEYS.ruler, what: 'Screen ruler calibration', why: 'How many pixels make a millimetre on your screen, once you calibrate the ruler.', where: 'Forget calibration on the ruler', href: '/ruler' },
  { key: KEYS.flashcards, what: 'Flashcards', why: 'The decks you made, so you can study them again.', where: 'Clear it in the flashcards', href: '/flashcards' },
  { key: KEYS.tally, what: 'Tally counter', why: 'The counts you are keeping.', where: 'Clear it in the tally counter', href: '/tally-counter' },
  { key: KEYS.scoreboard, what: 'Scoreboard', why: 'The teams and scores on the board.', where: 'Clear it in the scoreboard', href: '/scoreboard' },
  { key: KEYS.todo, what: 'To-do list', why: 'Your tasks and which are done.', where: 'Clear it in the to-do list', href: '/todo-list' },
  { key: KEYS.kanban, what: 'Kanban board', why: 'Your columns and cards.', where: 'Clear it in the kanban board', href: '/kanban-board' },
  { key: KEYS.habits, what: 'Habit tracker', why: 'Your habits and the days you ticked.', where: 'Clear it in the habit tracker', href: '/habit-tracker' },
  { key: KEYS.mindMap, what: 'Mind map', why: 'Your outline, when it differs from the sample.', where: 'Clear it in the mind map', href: '/mind-map' },
  { key: KEYS.teleprompter, what: 'Teleprompter', why: 'Your script and reading settings.', where: 'Clear it in the teleprompter', href: '/teleprompter' },
  { key: KEYS.slides, what: 'Markdown slides', why: 'Your deck, when it differs from the sample.', where: 'Clear it in Markdown slides', href: '/markdown-slides' },
  { key: KEYS.diagram, what: 'Diagram', why: 'Your diagram text and colours.', where: 'Clear it in the diagram editor', href: '/diagram-editor' },
  { key: KEYS.latex, what: 'LaTeX document', why: 'Your document, when it differs from the sample.', where: 'Clear it in the LaTeX editor', href: '/latex-editor' },
  { key: KEYS.epubReader, what: 'EPUB reader', why: 'Your text size and page colours, and the section you reached in each book (by its title, not its text).', where: 'Open the EPUB reader', href: '/epub-reader' },
  { key: KEYS.soundMeter, what: 'Sound meter calibration', why: 'The level you set for your microphone, when it is not the standard 100.', where: 'Set it back to 100 in the sound meter', href: '/sound-meter' },
  // The one thing kept in sessionStorage: the browser drops it when the tab closes.
  { key: SESSION_KEYS.bingo, what: 'Bingo game', why: 'The numbers called so far, so a reload does not lose the game. The browser drops it when you close the tab.', where: 'Start a new game in the bingo caller', href: '/bingo-caller' },
];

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
