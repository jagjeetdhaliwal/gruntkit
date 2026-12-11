import type { Args, Category } from '../../../src/registry.ts';

/** An interactive, browser-only tool: it has no engine and is not offered over MCP or the CLI. */
export interface WebApp {
  id: string;
  name: string;
  description: string;
  category: Category;
  keywords?: string[];
  /**
   * Build the UI inside `root`. Return (or resolve to) a function that stops timers, streams and listeners.
   * `preset` holds the starting settings an alias page names (30-minute-timer sets `minutes: 30`); apps ignore keys they do not know.
   */
  mount(root: HTMLElement, preset?: Args): (() => void) | void | Promise<(() => void) | void>;
}

/** What the site needs to list an app without loading its code. */
export type AppMeta = Omit<WebApp, 'mount'>;
