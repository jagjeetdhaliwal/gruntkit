// Examples for the AI audio tools (src/engines/audio-ai/). A model's output is not exact, so these
// check structure and properties: the stems' sample rate and length and that they add back up to the
// song, the notes a clear melody must give, and speech's rate, rough length and exact phonemes (the
// phonemes come from the dictionaries, not the model).
import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';
import type { FileData } from '../registry.ts';

const RATE = 22050;

function wav(name: string, channels: Float32Array[]): FileData {
  const count = channels.length, frames = channels[0]!.length;
  const bytes = new Uint8Array(44 + frames * count * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * count * 2, true); view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, frames * count * 2, true);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) view.setInt16(44 + (i * count + c) * 2, Math.round(Math.max(-1, Math.min(1, channels[c]![i]!)) * 32767), true);
  }
  return { name, type: 'audio/wav', bytes };
}

const hz = (key: number) => 440 * 2 ** ((key - 69) / 12);

/** A plucked tone: a few soft harmonics dying away, starting at `start` seconds for `length` seconds. */
function pluck(into: Float32Array, key: number, start: number, length: number, level: number): void {
  const f = hz(key);
  const from = Math.round(start * RATE), count = Math.round(length * RATE);
  for (let i = 0; i < count && from + i < into.length; i++) {
    const t = i / RATE;
    const envelope = Math.min(1, t / 0.005) * Math.exp(-3 * t) * Math.min(1, (length - t) / 0.02);
    let v = 0;
    for (const [h, a] of [[1, 1], [2, 0.2], [3, 0.1], [4, 0.05]] as const) v += a * Math.sin(2 * Math.PI * f * h * t);
    into[from + i] = into[from + i]! + level * envelope * v;
  }
}

/** C4, E4, G4 and C5, half a second each with a 0.1 s gap, then the C major chord for a second: 3.4 s, mono, 22,050 Hz. */
addFixture('ai-melody', async () => {
  const out = new Float32Array(Math.round(3.4 * RATE));
  [60, 64, 67, 72].forEach((key, i) => pluck(out, key, i * 0.6, 0.5, 0.4));
  for (const key of [60, 64, 67]) pluck(out, key, 2.4, 1, 0.2);
  return wav('melody.wav', [out]);
});

/**
 * 3 s of a sung "ah" (a 220 Hz voice with vibrato and vowel-like harmonics, in the middle) over a
 * backing of plucked bass notes on the left and chords on the right. Stereo, 22,050 Hz.
 */
addFixture('ai-song', async () => {
  const length = 3 * RATE;
  const voice = new Float32Array(length), left = new Float32Array(length), right = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * 220 * (1 + 0.01 * Math.sin(2 * Math.PI * 5.5 * t))) / RATE;
    let v = 0;
    for (const [h, a] of [[1, 0.6], [2, 0.8], [3, 1], [4, 0.5], [5, 0.3], [6, 0.15], [8, 0.1]] as const) v += a * Math.sin(h * phase);
    voice[i] = 0.08 * v * Math.min(1, t / 0.1) * Math.min(1, (3 - t) / 0.1);
  }
  [36, 43, 41, 36].forEach((key, i) => pluck(left, key, i * 0.75, 0.7, 0.5));
  [[60, 64, 67], [59, 62, 67], [60, 65, 69], [60, 64, 67]].forEach((chord, i) => chord.forEach((key) => pluck(right, key, i * 0.75, 0.7, 0.15)));
  return wav('song.wav', [left.map((v, i) => v + voice[i]!), right.map((v, i) => v + voice[i]!)]);
});

export const audioAiExamples: Examples = {
  'vocal-remover': [
    { args: { input: { fixture: 'ai-song' } }, expect: {
      files: { count: 2, type: 'audio/mpeg', media: { container: 'mp3', duration: [2.99, 3.1], sampleRate: 44100, channels: 2 } },
      data: { stems: ['song-vocals.mp3', 'song-accompaniment.mp3'], duration: 3, sampleRate: 44100, format: 'mp3' },
      matches: 'add back up to the original to within -(?:[6-9]\\d|1\\d\\d)\\.?\\d* dBFS',
    }, source: 'a model: the check is the stems\' format and length, and that the two masks add up to one, so the stems add back up to the song (to under -60 dBFS)' },
    { title: 'karaoke track only, as WAV', args: { input: { fixture: 'ai-song' }, stems: 'accompaniment', format: 'wav' }, expect: {
      files: { count: 1, type: 'audio/wav', media: { container: 'wav', duration: [2.99, 3.01], sampleRate: 44100, channels: 2 } },
      data: { stems: ['song-accompaniment.wav'], format: 'wav' },
    } },
  ],
  'audio-to-midi': [
    { args: { input: { fixture: 'ai-melody' } }, expect: {
      files: { count: 1, type: 'audio/midi', contains: ['MThd', 'MTrk'] },
      data: { name: 'melody.mid', notes: 7, lowest: 'C4', highest: 'C5' },
      matches: '^melody\\.mid: Standard MIDI File, \\d+ notes[\\s\\S]*C4 \\(60\\)[\\s\\S]*E4 \\(64\\)[\\s\\S]*G4 \\(67\\)[\\s\\S]*C5 \\(72\\)',
    }, source: 'a model: the check is that the four plucked notes and the three of the chord are heard, in order, and nothing else' },
    { title: 'a stricter onset threshold', args: { input: { fixture: 'ai-melody' }, onsetThreshold: 0.9, instrument: 'flute', bpm: 90 }, expect: {
      files: { count: 1, type: 'audio/midi' }, matches: 'written for flute at 90 BPM',
    } },
    { title: 'thresholds out of range', args: { input: { fixture: 'ai-melody' }, onsetThreshold: 1.5 }, expect: { error: 'onsetThreshold' } },
  ],
  'text-to-speech': [
    { args: { text: 'Hello world.', format: 'wav' }, expect: {
      files: { count: 1, type: 'audio/wav', media: { container: 'wav', duration: [0.8, 3], sampleRate: 24000, channels: 1 } },
      data: { name: 'speech.wav', voice: 'af_heart', accent: 'us', sampleRate: 24000, phonemes: 'həlˈO wˈɜɹld.', guessed: [] },
    }, source: 'the phonemes come from the Misaki dictionary exactly; the speech is a model\'s, so only its rate and rough length are checked' },
    { title: 'a British voice reading numbers, as MP3', args: { text: 'It cost £3.50 in 1984.', voice: 'bm_george' }, expect: {
      files: { count: 1, type: 'audio/mpeg', media: { container: 'mp3', sampleRate: 24000, channels: 1 } },
      data: { accent: 'gb', phonemes: 'ɪt kˈɒst θɹˈiː pˈWndz and fˈɪfti pˈɛns ɪn nˌIntˈiːn ˈAti fˈɔː.' },
    } },
    { title: 'too long', args: { text: 'word '.repeat(400) }, expect: { error: 'the limit is 1500' } },
  ],
};
