import type { Category } from '../../../src/registry.ts';

/** An interactive, browser-only tool: it has no engine and is not offered over MCP or the CLI. */
export interface WebApp {
  id: string;
  name: string;
  description: string;
  category: Category;
  keywords?: string[];
  /** Build the UI inside `root`. Return a function that stops timers, streams and listeners. */
  mount(root: HTMLElement): (() => void) | void;
}
