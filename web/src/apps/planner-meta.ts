// Names and descriptions of the planning and presenting apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const todoListMeta: AppMeta = {
  id: 'todo-list',
  name: 'To-Do List',
  description: 'A simple checklist: add tasks, tick them off, edit or reorder them, and copy the list as text. Your list stays in this browser, with no account.',
  category: 'utilities',
  keywords: ['to do list', 'todo', 'checklist', 'task list', 'tasks', 'things to do'],
  features: [
    'Add, tick off, edit and delete tasks',
    'Move tasks up or down',
    'Show all, to do or done',
    'Clear done tasks',
    'Copy as a Markdown checklist',
    'Up to 500 tasks',
  ],
  keys: [{ on: ['Enter'], does: 'add the typed task' }],
};

export const kanbanBoardMeta: AppMeta = {
  id: 'kanban-board',
  name: 'Kanban Board',
  description: 'A personal kanban board: cards in To do, Doing and Done (or your own columns), moved by dragging or with buttons. Kept in this browser, with no account.',
  category: 'utilities',
  keywords: ['kanban', 'task board', 'trello alternative', 'scrum board', 'project board', 'cards'],
  features: [
    'To do, Doing and Done columns to start',
    'Rename, add (up to 8) and delete columns',
    'Drag cards between columns, or move them with buttons',
    'Edit card text in place',
    'Copy the board as Markdown',
    'Up to 500 cards',
  ],
  keys: [{ on: ['Enter'], does: 'add the typed card' }],
};

export const habitTrackerMeta: AppMeta = {
  id: 'habit-tracker',
  name: 'Habit Tracker',
  description: 'Tick off daily habits on a week grid and watch your streaks: current and best run of days, and this month\'s count. Kept in this browser.',
  category: 'utilities',
  keywords: ['habit tracker', 'streak', 'daily habits', 'routine', 'goal tracker', 'habit calendar'],
  features: [
    'Week grid to tick each habit day by day',
    'Current streak and best run of days',
    'Count for this month',
    'Step back to earlier weeks',
    'Up to 30 habits, renamed in place',
  ],
  keys: [{ on: ['Enter'], does: 'add the typed habit' }],
};

export const mindMapMeta: AppMeta = {
  id: 'mind-map',
  name: 'Mind Map',
  description: 'Brainstorm as an indented outline and see it drawn as a mind map as you type, with branches in colour; save it as SVG or PNG. Kept in this browser.',
  category: 'utilities',
  keywords: ['mind map', 'mindmap maker', 'brainstorm', 'concept map', 'idea map', 'outline to diagram'],
  features: [
    'Drawn from an indented outline as you type',
    'Bullets (-, *, +) and numbered lines accepted',
    'Branches split left and right, each in its own colour',
    'Fit to the panel or actual size',
    'Up to 400 ideas',
    'Light or dark to match the site theme',
  ],
  keys: [{ on: ['Tab'], does: 'indent the line (with Shift: outdent)' }, { on: ['Escape'], does: 'let the next Tab leave the box' }],
  saves: ['SVG', 'PNG'],
};

export const teleprompterMeta: AppMeta = {
  id: 'teleprompter',
  name: 'Teleprompter',
  description: 'Paste a script and read it on camera: smooth scrolling at a words-per-minute pace, big text, mirror mode for a prompter glass, full screen and keyboard control.',
  category: 'text',
  keywords: ['teleprompter', 'autocue', 'prompter', 'script reader', 'scrolling text', 'video script'],
  features: [
    'Scrolls at 40 to 400 words a minute',
    'Text size from 20 to 120 px',
    'Mirror and upside-down modes',
    'Optional 3-second countdown before it starts',
    'Full screen',
    'Estimated reading time for the script',
    'Scroll by hand with the wheel while paused',
  ],
  keys: [
    { on: [' '], does: 'start or pause' },
    { on: ['ArrowUp'], does: 'faster by 10 words a minute' },
    { on: ['ArrowDown'], does: 'slower by 10 words a minute' },
    { on: ['Home'], does: 'back to the top' },
  ],
};

export const markdownSlidesMeta: AppMeta = {
  id: 'markdown-slides',
  name: 'Markdown Slides',
  description: 'Write slides in Markdown, one per section between --- lines, see them as you type, present them full screen, and save the deck as one HTML file.',
  category: 'text',
  keywords: ['markdown slides', 'markdown presentation', 'slides from markdown', 'remark', 'marp', 'slide deck'],
  features: [
    'Slides split on --- lines, ignoring those inside code blocks',
    'Preview follows the slide the cursor is in',
    'Present full screen; click the left third to go back, elsewhere to go on',
    'The saved deck works in any browser, with arrow keys and F for full screen',
    'Scripts, styles and unsafe links removed from the slides',
  ],
  keys: [
    { on: ['ArrowRight', 'PageDown'], does: 'next slide' },
    { on: [' '], does: 'next slide (full screen only)' },
    { on: ['ArrowLeft', 'PageUp'], does: 'previous slide' },
    { on: ['Home', 'End'], does: 'first or last slide (full screen only)' },
  ],
  saves: ['HTML'],
};
