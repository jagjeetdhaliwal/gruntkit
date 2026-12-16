import type { Args, Category } from '../../../src/registry.ts';

/** An interactive, browser-only tool: it has no engine and is not offered over MCP or the CLI. */
export interface WebApp {
  id: string;
  name: string;
  description: string;
  category: Category;
  keywords?: string[];
  /**
   * What the app does, as short phrases its page lists under "features": each one something its code does. The page
   * draws them, with the rest of these facts, through appFactsHtml (web/src/app-facts.ts).
   */
  features: string[];
  /** The keys its own keydown handler binds: `on` holds the values it compares event.key or event.code with. */
  keys?: { on: string[]; does: string }[];
  /** The accept list of each of its file inputs, as the input is given it (test/app-facts.test.ts holds them to the code). */
  opens?: string[];
  /** The kinds of file it makes for the visitor to save, by their usual names ("PNG", "WebM"). */
  saves?: string[];
  /**
   * What needs a connection, for an app that cannot do its job without one. Without it the page says the app works
   * offline once used, as a tool's page does: its page and files are then kept (web/src/offline-sw.ts).
   */
  online?: string;
  /**
   * Build the UI inside `root`. Return (or resolve to) a function that stops timers, streams and listeners.
   * `preset` holds the starting settings an alias page names (30-minute-timer sets `minutes: 30`); apps ignore keys they do not know.
   */
  mount(root: HTMLElement, preset?: Args): (() => void) | void | Promise<(() => void) | void>;
}

/** What the site needs to list an app without loading its code. */
export type AppMeta = Omit<WebApp, 'mount'>;
