// The parts of the AI audio tools that are not the models: reading text aloud as words and phonemes,
// Basic Pitch's note decoding and the MIDI file, Spleeter's spectrum round trip (with a stand-in model),
// and how the models are pinned and downloaded.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { AUDIO_MODEL_SETS, KOKORO_MODEL, MISAKI_FILES } from '../src/engines/audio-ai/models.ts';
import type { AudioAiLibs, Ort } from '../src/engines/audio-ai/onnx.ts';
import { foldAccents, phonemize, pieces, readLexicon, soundOut, tokenize } from '../src/engines/audio-ai/phonemes.ts';
import { separate } from '../src/engines/audio-ai/separate.ts';
import { decodeNotes, frameTime, writeMidi } from '../src/engines/audio-ai/transcribe.ts';
import { numberWords, ordinalWords, wordsForSpeech, yearWords } from '../src/engines/audio-ai/words.ts';
import { vendorPath } from '../src/engines/heavy/vendor.ts';
import { readMidi } from '../src/engines/media/midi.ts';
import { VENDOR_ORIGIN, vendorBytes } from '../src/node/vendor-files.ts';

test('numbers, money, years and ordinals are written out as they are said', () => {
  assert.equal(numberWords(1205), 'one thousand two hundred five');
  assert.equal(numberWords(1205, true), 'one thousand two hundred and five');
  assert.equal(numberWords(1_000_007, true), 'one million and seven');
  assert.equal(ordinalWords(21), 'twenty-first');
  assert.equal(ordinalWords(40), 'fortieth');
  assert.equal(yearWords(1984), 'nineteen eighty-four');
  assert.equal(yearWords(1905), 'nineteen oh five');
  assert.equal(yearWords(2007), 'two thousand seven');
  assert.equal(yearWords(2024), 'twenty twenty-four');
  assert.equal(wordsForSpeech('On 3 May 2024, $12.50 and 50% of 2,500 (3.14).'),
    'On three May twenty twenty-four, twelve dollars and fifty cents and fifty percent of two thousand five hundred (three point one four).');
  assert.equal(wordsForSpeech('£1 and 007', true), 'one pound and zero zero seven');
});

const gold = JSON.stringify({ hello: 'həlˈO', world: 'wˈɜɹld', the: 'ði', cat: 'kˈæt', walk: 'wˈɔk', bus: 'bˈʌs', N: 'ˈɛn', A: 'ˈA', S: 'ˈɛs', 'Dr.': 'dˈɑktəɹ', read: { DEFAULT: 'ɹˈid', VBD: 'ɹˈɛd' } });
const silver = JSON.stringify({ apple: 'ˈæpᵊl', world: 'wrong' });

test('words come from the dictionaries, gold before silver, with stems, the and a, and abbreviations', () => {
  const lexicon = readLexicon(gold, silver);
  assert.equal(lexicon.get('world'), 'wˈɜɹld');
  assert.equal(lexicon.get('read'), 'ɹˈid');
  assert.deepEqual(phonemize('Hello, world!', lexicon), { phonemes: 'həlˈO, wˈɜɹld!', guessed: [] });
  assert.equal(phonemize('the cat, the apple', lexicon).phonemes, 'ðə kˈæt, ði ˈæpᵊl');
  assert.equal(phonemize('a cat', lexicon).phonemes, 'ɐ kˈæt');
  assert.equal(phonemize("cats walked, buses, the cat's", lexicon).phonemes, 'kˈæts wˈɔkt, bˈʌsᵻz, ðə kˈæts');
  assert.equal(phonemize('walking', lexicon).phonemes, 'wˈɔkɪŋ');
  assert.equal(phonemize('NSA', lexicon).phonemes, 'ˈɛnˈɛsˈA');
  assert.equal(phonemize('Dr. Cat', lexicon).phonemes, 'dˈɑktəɹ kˈæt');
  const guess = phonemize('Zorbleg', lexicon);
  assert.deepEqual(guess.guessed, ['Zorbleg']);
  assert.equal(guess.phonemes, soundOut('Zorbleg'));
});

test('accented Latin letters are looked up without their accents; other scripts are left alone', () => {
  const lexicon = readLexicon(JSON.stringify({ cafe: 'kæfˈA', naive: 'nɑˈiv', Zurich: 'zˈuɹɪk', in: 'ɪn' }), '{}');
  assert.deepEqual(phonemize('Café in Zürich', lexicon), { phonemes: 'kæfˈA ɪn zˈuɹɪk', guessed: [] });
  assert.equal(phonemize('naïve', lexicon).phonemes, 'nɑˈiv');
  // a combining accent typed after the letter folds the same way
  assert.equal(phonemize('cafe\u0301', lexicon).phonemes, 'kæfˈA');
  assert.equal(foldAccents('Straße Øresund Ελλάδα Привет'), 'Strasse Oresund Ελλάδα Привет');
});

test('sounding out a word follows simple spelling rules', () => {
  assert.equal(soundOut('cake'), 'kˈAk');
  assert.equal(soundOut('ship'), 'ʃˈɪp');
  assert.equal(soundOut('night'), 'nˈIt');
  assert.equal(soundOut('cake', true), 'kˈAk');
  assert.equal(soundOut('hot', true), 'hˈɒt');
});

test('phonemes become Kokoro token numbers, in pieces short enough for the model', () => {
  assert.deepEqual(tokenize('həlˈO.'), [50, 83, 54, 156, 31, 4]);
  assert.deepEqual(tokenize('ɡ g'), [92, 16], 'a Latin g is not in the alphabet; the IPA one is');
  const long = Array.from({ length: 60 }, () => 'wˈɜɹld wˈɜɹld.').join(' ');
  const parts = pieces(long, 100);
  assert.ok(parts.length > 1 && parts.every((part) => tokenize(part).length <= 100));
  assert.equal(parts.join(' '), long);
});

test('notes are read from the onset and note grids as Basic Pitch does', () => {
  const frames = 200, keys = 88;
  const note = new Float32Array(frames * keys), onset = new Float32Array(frames * keys);
  // Middle C (key 60, index 39) from frame 10 to 60 with an onset peak at 10; E4 sounding from 100 to 150 with no onset.
  for (let t = 10; t < 60; t++) note[t * keys + 39] = 0.8;
  onset[10 * keys + 39] = 0.9;
  for (let t = 100; t < 150; t++) note[t * keys + 43] = 0.6;
  const options = { onset: 0.5, frame: 0.3, minLength: 0.1277, lowest: 21, highest: 108 };
  const notes = decodeNotes(note, onset, frames, options);
  assert.deepEqual(notes.map((n) => [n.key, n.velocity]), [[60, 102], [64, 76]]);
  assert.equal(notes[0]!.start, frameTime(10));
  assert.equal(notes[0]!.end, frameTime(60));
  assert.deepEqual(decodeNotes(note, onset, frames, { ...options, highest: 62 }).map((n) => n.key), [60]);
  assert.deepEqual(decodeNotes(note, onset, frames, { ...options, minLength: 1 }), []);
  assert.ok(Math.abs(frameTime(172) - (172 * 256 / 22050 - 0.010326)) < 1e-5);
});

test('the MIDI file holds the notes at their times', () => {
  const bytes = writeMidi([{ start: 0, end: 0.5, key: 60, velocity: 100 }, { start: 0.5, end: 1.5, key: 64, velocity: 80 }], { bpm: 120, program: 0, name: 'tune' });
  const song = readMidi(bytes);
  assert.equal(song.name, 'tune');
  assert.deepEqual(song.notes.map((n) => [n.key, n.start, n.end, n.velocity]), [[60, 0, 0.5, 100], [64, 0.5, 1.5, 80]]);
  const slow = readMidi(writeMidi([{ start: 1, end: 2, key: 60, velocity: 64 }], { bpm: 60, program: 24, name: 'x' }));
  assert.deepEqual(slow.notes.map((n) => [n.start, n.end, n.program]), [[1, 2, 24]]);
});

test('the separation turns the spectrum back into the same sound, the stems adding up to the song', async () => {
  // A stand-in for both models: each estimates a fixed share of the magnitudes (vocals 0.6, backing 0.8).
  class Tensor { type: string; data: Float32Array; dims: number[]; constructor(type: string, data: Float32Array, dims: number[]) { this.type = type; this.data = data; this.dims = dims; } }
  const model = (share: number) => ({ run: async ({ x }: { x: Tensor }) => ({ y: new Tensor('float32', x.data.map((v) => v * share), x.dims) }) });
  const sessions = [model(0.6), model(0.8)];
  const ort = { Tensor, InferenceSession: { create: async () => sessions.shift() } } as unknown as Ort;
  const libs: AudioAiLibs = { ort: async () => ort, file: async () => new Uint8Array(), progress: () => {} };
  const length = 44100;
  const left = Float32Array.from({ length }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100));
  const right = Float32Array.from({ length }, (_, i) => 0.25 * Math.sin((2 * Math.PI * 3000 * i) / 44100) + 0.1 * Math.sin((2 * Math.PI * 15000 * i) / 44100));
  const { vocals, accompaniment, vocalShare } = await separate(left, right, libs);
  // Masks: 0.36 / (0.36 + 0.64) = 0.36 for the voice everywhere, so the stems are 36 % and 64 % of the song.
  assert.ok(Math.abs(vocalShare - 0.36 ** 2) < 0.01, `vocal share ${vocalShare}`);
  for (const [stem, share] of [[vocals, 0.36], [accompaniment, 0.64]] as const) {
    for (const [c, song] of [left, right].entries()) {
      let worst = 0;
      for (let i = 0; i < length; i++) worst = Math.max(worst, Math.abs(stem[c]![i]! - share * song[i]!));
      assert.ok(worst < 1e-5, `channel ${c}: off by ${worst}`);
    }
  }
});

test('every model file is pinned, served by name, and downloaded once with its hash checked', async () => {
  for (const set of AUDIO_MODEL_SETS) {
    assert.match(set.version, /^[0-9a-f]{7}$/);
    for (const file of set.files) assert.match(file.sha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(vendorPath(KOKORO_MODEL), '/vendor/kokoro/1939ad2/model_quantized.onnx');
  assert.equal(vendorPath(MISAKI_FILES.us[0]), '/vendor/misaki/fba1236/us_gold.json.gz');
  // A stand-in dictionary file pinned like the real ones, downloaded gzipped from gruntkit.com.
  const content = new TextEncoder().encode('{"hello":"həlˈO"}');
  const file = { ...MISAKI_FILES.us[0], version: 'test000', size: content.length, sha256: createHash('sha256').update(content).digest('hex') };
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => { asked.push(String(input)); return new Response(gzipSync(content) as BodyInit); }) as typeof fetch;
  const cache = mkdtempSync(join(tmpdir(), 'gruntkit-audio-ai-'));
  const before = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  try {
    assert.deepEqual(await vendorBytes(file, 'the American English pronunciation dictionary'), content);
    assert.deepEqual(await vendorBytes(file, 'the American English pronunciation dictionary'), content);
    assert.deepEqual(asked, [`${VENDOR_ORIGIN}/vendor/misaki/test000/us_gold.json.gz`]);
  } finally {
    globalThis.fetch = original;
    if (before === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = before;
    rmSync(cache, { recursive: true, force: true });
  }
});
