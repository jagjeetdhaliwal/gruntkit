// What the site keeps in this browser, one row for each storage key of web/src/storage.ts: what it is, why it is
// kept, and where to clear it. The "Your data" page lists the rows (your-data-view.ts), and an app's page says what
// that app keeps from the rows that point at it (app-facts.ts), so the two say the same. Kept apart from both so an
// app's page does not carry the code of "Your data".
import { KEYS, SESSION_KEYS } from './storage.ts';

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
