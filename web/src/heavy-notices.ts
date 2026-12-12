// Licence and source notes for the tools that run a larger library (src/engines/heavy/):
// shown on their tool pages, on the step-viewer app and on /agents.
import { LIBREDWG_SOURCE, LIBREDWG_VERSION, SOUNDFONT_CREDIT, SOUNDFONT_LICENCE_URL } from '../../src/engines/heavy/vendor.ts';
import { audioAiNotice } from './audio-ai-notices.ts';
import { h } from './dom.ts';

const link = (href: string, text: string) => h('a', { href, textContent: text });

export function assimpNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'Models are converted by Assimp (BSD-3-Clause) compiled to WebAssembly by ', link('https://github.com/kovacsv/assimpjs', 'assimpjs 0.0.10'),
    ' (MIT), downloaded once from this site (about 4 MB) when the tool first runs. Your files stay on your device.');
}

export function occtNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'STEP and IGES files are read by Open CASCADE Technology through ', link('https://github.com/kovacsv/occt-import-js', 'occt-import-js 0.0.23'),
    ' (LGPL-2.1), loaded as its own unmodified files (about 8 MB, downloaded once) and never part of this site\'s code, so it can be swapped for another build. Your files stay on your device.');
}

export function libredwgNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `DWG files are read by LibreDWG (GPL-3.0-or-later), compiled to WebAssembly by @mlightcad/libredwg-web ${LIBREDWG_VERSION}. It is not part of this site's code: it is a separate, unmodified download of about 2 MB from this site, checked against its published SHA-256 before it runs. Your files stay on your device. Source: `,
    link(LIBREDWG_SOURCE, 'libredwg-web'), ', ', link('https://www.gnu.org/software/libredwg/', 'GNU LibreDWG'),
    '. The command line and MCP server download the same files from gruntkit.com on first use and check them the same way.');
}

export function rnnoiseNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'The cleaning is done by ', link('https://github.com/xiph/rnnoise', 'RNNoise'),
    ' (BSD-3-Clause, by Jean-Marc Valin and Xiph.Org), a small neural network whose trained weights ship with it under the same licence, built for the web by ',
    link('https://github.com/jitsi/rnnoise-wasm', '@jitsi/rnnoise-wasm'), ' (Apache-2.0). The result comes from a model, so it is a best effort rather than an exact process. Your files stay on your device.');
}

export function soundfontNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `The music is played by `, link('https://github.com/spessasus/spessasynth_core', 'SpessaSynth'), ` (Apache-2.0) with the ${SOUNDFONT_CREDIT}, downloaded once from this site (about 14 MB) when the tool first runs. `,
    link(SOUNDFONT_LICENCE_URL, 'Licence and credits'), '. Your files stay on your device.');
}

/** The note for a tool's engine, if it runs one of these libraries. */
export function heavyNotice(engineId: string): HTMLElement | '' {
  switch (engineId) {
    case 'model-to-glb': return assimpNotice();
    case 'cad-convert': return occtNotice();
    case 'dwg-to-dxf': return libredwgNotice();
    case 'noise-reduction': return rnnoiseNotice();
    case 'midi-to-audio': return soundfontNotice();
    default: return audioAiNotice(engineId) ?? '';
  }
}
