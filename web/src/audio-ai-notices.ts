// Licence, source and "made by a model" notes for the AI audio tools (src/engines/audio-ai/): shown on
// their tool pages and on /agents. Each names the model, its licence and where it comes from.
import { BASIC_PITCH, KOKORO, MISAKI, SPLEETER, type ModelSource } from '../../src/engines/audio-ai/models.ts';
import { h } from './dom.ts';

const link = (href: string, text: string) => h('a', { href, textContent: text });
const mb = (set: ModelSource) => Math.max(1, Math.round(set.files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024));
const RUNTIME = 'It runs on your device in ONNX Runtime Web (MIT, about 15 MB), downloaded once from this site with the model; your files and text are never sent anywhere.';

export function spleeterNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'The vocals are separated by ', link(SPLEETER.source, 'Spleeter'), ` by Deezer Research, its 2-stem model (MIT licence), converted to ONNX by the sherpa-onnx project (about ${mb(SPLEETER)} MB). `, RUNTIME,
    ' The split is a model\'s estimate, not an exact process, so some of each part can be heard in the other.');
}

export function basicPitchNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'The notes are heard by ', link(BASIC_PITCH.source, 'Basic Pitch'), ' by Spotify (Apache-2.0, code and model; under 1 MB). ', RUNTIME,
    ' The notes come from a model, so check them by ear.');
}

export function kokoroNotice(): HTMLElement {
  return h('p', { className: 'note' },
    'The voice is ', link(KOKORO.source, 'Kokoro-82M'), ` v1.0 by hexgrad (Apache-2.0, model and voices), in the 8-bit ONNX form by onnx-community (about ${mb(KOKORO)} MB). Words are looked up in the `,
    link(MISAKI.source, 'Misaki'), ' pronunciation dictionaries (Apache-2.0); words in neither are sounded out from their spelling. ', RUNTIME,
    ' The speech is made by a model: listen before you publish it.');
}

/** The note for a tool's engine, if it is an AI audio tool. */
export function audioAiNotice(engineId: string): HTMLElement | undefined {
  switch (engineId) {
    case 'vocal-remover': return spleeterNotice();
    case 'audio-to-midi': return basicPitchNotice();
    case 'text-to-speech': return kokoroNotice();
    default: return undefined;
  }
}
