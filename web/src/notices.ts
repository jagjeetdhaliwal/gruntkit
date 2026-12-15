// The licence, source and "made by a model" notes of the tools and apps that run somebody else's library or model,
// each as one string of HTML. scripts/prerender.ts writes them into the page built ahead of time and
// web/src/tool-page.ts draws the same string in the browser, so a note is on the page before and after the page's
// script runs and reads the same in both (scripts/parity.ts and test/browser/parity.spec.ts compare the two).
// Which page gets which note is decided here as well, once: toolNoticesHtml and appNotesHtml.
import { BASIC_PITCH, KOKORO, MISAKI, SPLEETER, type ModelSource } from '../../src/engines/audio-ai/models.ts';
import { FONTTOOLS_VERSION } from '../../src/engines/design/fonttools.ts';
import { DBIP_VERSION } from '../../src/engines/developer/dbip.ts';
import { DJVUJS_SOURCE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { LIBREDWG_SOURCE, LIBREDWG_VERSION, SOUNDFONT_CREDIT, SOUNDFONT_LICENCE_URL } from '../../src/engines/heavy/vendor.ts';
import { PANDOC_SOURCE, PANDOC_VERSION } from '../../src/engines/pandoc/version.ts';
import { MODELS, TOOL_MODELS, modelMegabytes, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { esc } from './views.ts';

/**
 * The FFmpeg the website runs: its release, the ffmpeg.wasm core built from it, and the source of each. The browser
 * has them from web/src/media-info.ts; the pages built ahead of time from web/src/generated/agents-facts.json, which
 * scripts/agents-facts.ts fills from that same file.
 */
export interface FfmpegFacts { version: string; source: string; core: string; coreSource: string }

/** What decides a tool's notes: its id (which model), its section and description (FFmpeg) and its engine. */
export interface NoticeSubject { id: string; category: string; description: string; engine: { id: string } }

/** A note: plain text (escaped here) and links, in order. */
const note = (...parts: (string | { href: string; text: string })[]) =>
  `<p class="note">${parts.map((part) => (typeof part === 'string' ? esc(part) : `<a href="${esc(part.href)}">${esc(part.text)}</a>`)).join('')}</p>`;
const link = (href: string, text: string) => ({ href, text });

/** The licence note for media tools: FFmpeg runs here as ffmpeg.wasm, a separate GPL file. */
export const ffmpegNoticeHtml = (ffmpeg: FfmpegFacts): string => note(
  `In the browser, media tools run FFmpeg ${ffmpeg.version} compiled to WebAssembly (ffmpeg.wasm core ${ffmpeg.core}, GPL-2.0-or-later), downloaded once from this site as a separate file of about 31 MB when a media tool first runs. Your files stay on your device. Source: `,
  link(ffmpeg.coreSource, 'ffmpeg.wasm'), ', ', link(ffmpeg.source, `FFmpeg ${ffmpeg.version}`),
  '. The command line and MCP server use the FFmpeg installed on your system instead.');

/** The licence note for the document converters: pandoc runs here as the official pandoc.wasm, a separate GPL file. */
export const pandocNoticeHtml = (): string => note(
  `In the browser, the document converters run pandoc ${PANDOC_VERSION} compiled to WebAssembly (the official pandoc.wasm, GPL-2.0-or-later), downloaded once from this site as a separate file of about 16 MB when a converter first runs. Your files stay on your device. Source: `,
  link(PANDOC_SOURCE, `pandoc ${PANDOC_VERSION}`),
  '. The command line and MCP server use a pandoc or pandoc.wasm on your system instead.');

/** The licence note for djvu-to-pdf: DjVu.js is GPL, a separate file fetched as released, never part of this site's code. */
export const djvuNoticeHtml = (): string => note(
  `In the browser, DjVu files are read by DjVu.js ${DJVUJS_VERSION} (GPL-2.0-or-later), downloaded once from this site as a separate, unmodified file of about 0.5 MB when the tool first runs. Your files stay on your device. Source: `,
  link(DJVUJS_SOURCE, `DjVu.js ${DJVUJS_VERSION}`),
  '. The command line and MCP server need a downloaded copy instead, saved as ~/.cache/gruntkit/djvujs/djvu.js.');

/** The attribution for the AI image tools: which model runs, its licence and source, and that its answer is a model's. */
export const aiModelNoticeHtml = (model: AiModel): string => note(
  `This tool runs ${model.title}, licensed ${model.licence}, with ONNX Runtime (MIT): in the browser on WebGPU when there is one, otherwise WebAssembly. The model (about ${modelMegabytes(model)} MB) is downloaded once from this site when the tool first runs and kept in this browser. Your pictures stay on your device. The result comes from a neural network, not an exact calculation. Source: `,
  link(model.source, model.source.replace('https://', '')),
  '. The command line and MCP server download the same files to ~/.cache/gruntkit/ on first use.');

/** The same model's credit on an app that runs it (the apps are not part of the command line or the MCP server). */
export const aiAppNoticeHtml = (model: AiModel): string => note(
  `Runs ${model.title} (${model.licence}) on this device. The model (about ${modelMegabytes(model)} MB) is downloaded once, then kept in this browser. Source: `,
  link(model.source, model.source.replace('https://', '')), '.');

/** The attribution DB-IP Lite's licence (CC BY 4.0) asks for, for ip-geolocation-offline. */
export const dbipNoticeHtml = (): string => note(
  link('https://db-ip.com', 'IP Geolocation by DB-IP'),
  `: the DB-IP Lite database, release ${DBIP_VERSION}, under the `, link('https://creativecommons.org/licenses/by/4.0/', 'Creative Commons Attribution 4.0 licence'),
  ', converted to a compact form and served from this site. Country lookups read one 0.9 MB table and send nothing about the addresses; city lookups also fetch small checked blocks of the city table, which shows this site only which slice of the address space was read. Locations are approximate.');

/** The note for otf-to-ttf: fontTools runs in Pyodide, both downloaded from this site when the tool first runs. */
export const fontToolsNoticeHtml = (): string => note(
  'In the browser, the conversion runs ', link('https://github.com/fonttools/fonttools', `fontTools ${FONTTOOLS_VERSION}`),
  ' (MIT) in ', link('https://pyodide.org', 'Pyodide'),
  ' (MPL-2.0), Python compiled to WebAssembly, downloaded once from this site (about 14 MB) when the tool first runs. Your font stays on your device. The command line and MCP server fetch the same two once and keep them in ~/.cache/gruntkit/.');

// ----- the tools that run a larger library (src/engines/heavy/) -----

export const assimpNoticeHtml = (): string => note(
  'Models are converted by Assimp (BSD-3-Clause) compiled to WebAssembly by ', link('https://github.com/kovacsv/assimpjs', 'assimpjs 0.0.10'),
  ' (MIT), downloaded once from this site (about 4 MB) when the tool first runs. Your files stay on your device.');

export const occtNoticeHtml = (): string => note(
  'STEP and IGES files are read by Open CASCADE Technology through ', link('https://github.com/kovacsv/occt-import-js', 'occt-import-js 0.0.23'),
  ' (LGPL-2.1), loaded as its own unmodified files (about 8 MB, downloaded once) and never part of this site\'s code, so it can be swapped for another build. Your files stay on your device.');

export const libredwgNoticeHtml = (): string => note(
  `DWG files are read by LibreDWG (GPL-3.0-or-later), compiled to WebAssembly by @mlightcad/libredwg-web ${LIBREDWG_VERSION}. It is not part of this site's code: it is a separate, unmodified download of about 2 MB from this site, checked against its published SHA-256 before it runs. Your files stay on your device. Source: `,
  link(LIBREDWG_SOURCE, 'libredwg-web'), ', ', link('https://www.gnu.org/software/libredwg/', 'GNU LibreDWG'),
  '. The command line and MCP server download the same files from gruntkit.com on first use and check them the same way.');

export const rnnoiseNoticeHtml = (): string => note(
  'The cleaning is done by ', link('https://github.com/xiph/rnnoise', 'RNNoise'),
  ' (BSD-3-Clause, by Jean-Marc Valin and Xiph.Org), a small neural network whose trained weights ship with it under the same licence, built for the web by ',
  link('https://github.com/jitsi/rnnoise-wasm', '@jitsi/rnnoise-wasm'), ' (Apache-2.0). The result comes from a model, so it is a best effort rather than an exact process. Your files stay on your device.');

export const soundfontNoticeHtml = (): string => note(
  'The music is played by ', link('https://github.com/spessasus/spessasynth_core', 'SpessaSynth'), ` (Apache-2.0) with the ${SOUNDFONT_CREDIT}, downloaded once from this site (about 14 MB) when the tool first runs. `,
  link(SOUNDFONT_LICENCE_URL, 'Licence and credits'), '. Your files stay on your device.');

// ----- the AI audio tools (src/engines/audio-ai/): each names the model, its licence and where it comes from -----

const megabytes = (set: ModelSource) => Math.max(1, Math.round(set.files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024));
const RUNTIME = 'It runs on your device in ONNX Runtime Web (MIT, about 15 MB), downloaded once from this site with the model; your files and text are never sent anywhere.';

export const spleeterNoticeHtml = (): string => note(
  'The vocals are separated by ', link(SPLEETER.source, 'Spleeter'), ` by Deezer Research, its 2-stem model (MIT licence), converted to ONNX by the sherpa-onnx project (about ${megabytes(SPLEETER)} MB). `, RUNTIME,
  ' The split is a model\'s estimate, not an exact process, so some of each part can be heard in the other.');

export const basicPitchNoticeHtml = (): string => note(
  'The notes are heard by ', link(BASIC_PITCH.source, 'Basic Pitch'), ' by Spotify (Apache-2.0, code and model; under 1 MB). ', RUNTIME,
  ' The notes come from a model, so check them by ear.');

export const kokoroNoticeHtml = (): string => note(
  'The voice is ', link(KOKORO.source, 'Kokoro-82M'), ` v1.0 by hexgrad (Apache-2.0, model and voices), in the 8-bit ONNX form by onnx-community (about ${megabytes(KOKORO)} MB). Words are looked up in the `,
  link(MISAKI.source, 'Misaki'), ' pronunciation dictionaries (Apache-2.0); words in neither are sounded out from their spelling. ', RUNTIME,
  ' The speech is made by a model: listen before you publish it.');

/** The note for an engine that runs one of the larger libraries or an AI audio model. */
const ENGINE_NOTICES: Record<string, () => string> = {
  'model-to-glb': assimpNoticeHtml,
  'cad-convert': occtNoticeHtml,
  'dwg-to-dxf': libredwgNoticeHtml,
  'noise-reduction': rnnoiseNoticeHtml,
  'midi-to-audio': soundfontNoticeHtml,
  'vocal-remover': spleeterNoticeHtml,
  'audio-to-midi': basicPitchNoticeHtml,
  'text-to-speech': kokoroNoticeHtml,
  'djvu-to-pdf': djvuNoticeHtml,
  'ip-geolocation': dbipNoticeHtml,
  'otf-to-ttf': fontToolsNoticeHtml,
};

/** True for the tools that run pandoc (the document converter and its presets). */
const usesPandoc = (engineId: string): boolean => engineId === 'document-convert' || engineId.startsWith('document-convert-');

/**
 * Every note a tool's page carries under its agent box, in the order shown; empty for most tools. A page under
 * another name (a preset, an alias) carries its tool's notes.
 */
export function toolNoticesHtml(tool: NoticeSubject, ffmpeg: FfmpegFacts): string {
  const model = TOOL_MODELS[tool.id];
  return [
    tool.category === 'media' && tool.description.includes('FFmpeg') ? ffmpegNoticeHtml(ffmpeg) : '',
    usesPandoc(tool.engine.id) ? pandocNoticeHtml() : '',
    ENGINE_NOTICES[tool.engine.id]?.() ?? '',
    model ? aiModelNoticeHtml(MODELS[model]) : '',
  ].join('');
}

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

/** The apps whose pages carry a note of their own, and the engines whose tools do: what the tests check and sample. */
export const appsWithNotices = (): string[] => Object.keys(APP_NOTICES);
export const enginesWithNotices = (): string[] => Object.keys(ENGINE_NOTICES);
