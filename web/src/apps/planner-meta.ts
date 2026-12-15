// Names and descriptions of the planning and presenting apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const todoListMeta: AppMeta = {
  id: 'todo-list',
  name: 'To-Do List',
  description: 'A simple checklist: add tasks, tick them off, edit or reorder them, and copy the list as text. Your list stays in this browser, with no account.',
  category: 'utilities',
  keywords: ['to do list', 'todo', 'checklist', 'task list', 'tasks', 'things to do'],
};

export const kanbanBoardMeta: AppMeta = {
  id: 'kanban-board',
  name: 'Kanban Board',
  description: 'A personal kanban board: cards in To do, Doing and Done (or your own columns), moved by dragging or with buttons. Kept in this browser, with no account.',
  category: 'utilities',
  keywords: ['kanban', 'task board', 'trello alternative', 'scrum board', 'project board', 'cards'],
};

export const habitTrackerMeta: AppMeta = {
  id: 'habit-tracker',
  name: 'Habit Tracker',
  description: 'Tick off daily habits on a week grid and watch your streaks: current and best run of days, and this month\'s count. Kept in this browser.',
  category: 'utilities',
  keywords: ['habit tracker', 'streak', 'daily habits', 'routine', 'goal tracker', 'habit calendar'],
};

export const mindMapMeta: AppMeta = {
  id: 'mind-map',
  name: 'Mind Map',
  description: 'Brainstorm as an indented outline and see it drawn as a mind map as you type, with branches in colour; save it as SVG or PNG. Kept in this browser.',
  category: 'utilities',
  keywords: ['mind map', 'mindmap maker', 'brainstorm', 'concept map', 'idea map', 'outline to diagram'],
};

export const teleprompterMeta: AppMeta = {
  id: 'teleprompter',
  name: 'Teleprompter',
  description: 'Paste a script and read it on camera: smooth scrolling at a words-per-minute pace, big text, mirror mode for a prompter glass, full screen and keyboard control.',
  category: 'text',
  keywords: ['teleprompter', 'autocue', 'prompter', 'script reader', 'scrolling text', 'video script'],
};

export const markdownSlidesMeta: AppMeta = {
  id: 'markdown-slides',
  name: 'Markdown Slides',
  description: 'Write slides in Markdown, one per section between --- lines, see them as you type, present them full screen, and save the deck as one HTML file.',
  category: 'text',
  keywords: ['markdown slides', 'markdown presentation', 'slides from markdown', 'remark', 'marp', 'slide deck'],
};
