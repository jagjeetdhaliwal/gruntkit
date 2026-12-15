// What an app's page says under the app: that it runs only in the browser, and, for the few apps that run somebody
// else's library or model, the licence and source of it, each as one string of HTML. scripts/prerender.ts writes
// them into the page built ahead of time and web/src/app-page.ts draws the same string in the browser. Kept apart
// from the tools' notes (notices.ts), which are written from lists of files and models an app's page has no use
// for; the two notes a tool's page shares with an app's are here, and notices.ts reads them from this file.
import { MODELS, TOOL_MODELS, modelMegabytes, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { esc } from './views.ts';

/** A note: plain text (escaped here) and links, in order. */
export const note = (...parts: (string | { href: string; text: string })[]) =>
  `<p class="note">${parts.map((part) => (typeof part === 'string' ? esc(part) : `<a href="${esc(part.href)}">${esc(part.text)}</a>`)).join('')}</p>`;
export const link = (href: string, text: string) => ({ href, text });

/** The same model's credit on an app that runs it (the apps are not part of the command line or the MCP server). */
export const aiAppNoticeHtml = (model: AiModel): string => note(
  `Runs ${model.title} (${model.licence}) on this device. The model (about ${modelMegabytes(model)} MB) is downloaded once, then kept in this browser. Source: `,
  link(model.source, model.source.replace('https://', '')), '.');

// ----- the apps that run a larger library (src/engines/heavy/), as the tools on the same libraries do -----

export const assimpNoticeHtml = (): string => note(
  'Models are converted by Assimp (BSD-3-Clause) compiled to WebAssembly by ', link('https://github.com/kovacsv/assimpjs', 'assimpjs 0.0.10'),
  ' (MIT), downloaded once from this site (about 4 MB) when the tool first runs. Your files stay on your device.');

export const occtNoticeHtml = (): string => note(
  'STEP and IGES files are read by Open CASCADE Technology through ', link('https://github.com/kovacsv/occt-import-js', 'occt-import-js 0.0.23'),
  ' (LGPL-2.1), loaded as its own unmodified files (about 8 MB, downloaded once) and never part of this site\'s code, so it can be swapped for another build. Your files stay on your device.');

/** The apps that run a library or model of somebody else's: the note each carries. */
const APP_NOTICES: Record<string, () => string> = {
  'model-viewer-3d': assimpNoticeHtml,
  'step-viewer': occtNoticeHtml,
  // Which model each runs is in TOOL_MODELS, beside the tools that run the same ones.
  'remove-object': () => aiAppNoticeHtml(MODELS[TOOL_MODELS['remove-object']!]),
  'webcam-virtual-background': () => aiAppNoticeHtml(MODELS[TOOL_MODELS['webcam-virtual-background']!]),
};

/** What every app's page says under the app, then the app's own notes if it has any. */
export const APP_NOTE = 'This one is interactive and runs only in the browser; it is not part of the MCP server or the command line.';
export function appNotesHtml(appId: string): string {
  return `<p class="note">${esc(APP_NOTE)}</p>${APP_NOTICES[appId]?.() ?? ''}`;
}

/** The apps whose pages carry a note of their own: what the tests check and sample. */
export const appsWithNotices = (): string[] => Object.keys(APP_NOTICES);
