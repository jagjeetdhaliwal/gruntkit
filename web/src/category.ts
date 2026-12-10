// A section page such as /images: its tools grouped by job. The markup is shared
// with the pre-built page (views.ts).
import type { Section } from '../../src/taxonomy.ts';
import { lookup } from './entries.ts';
import { categoryHtml } from './views.ts';

export function renderCategory(main: HTMLElement, section: Section): void {
  main.innerHTML = categoryHtml(section, lookup);
}
