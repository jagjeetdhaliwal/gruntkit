// Audio tools that need a larger library, run through the `heavy` capability (see
// engines/heavy/jobs.ts): speech noise reduction with RNNoise, and MIDI played through
// a General MIDI SoundFont with SpessaSynth. FFmpeg decodes and encodes, as in the
// other audio tools.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { SOUNDFONT_CREDIT } from '../heavy/vendor.ts';
import { describe, fileOf, inputParam, load, outOf, result } from './audio.ts';
import { checkNumber, num, stem } from './core.ts';
import { readMidi } from './midi.ts';
import { audioOutParams, db, decode, encode, peak, rms, type Pcm } from './pcm.ts';

const round2 = (value: number) => Math.round(value * 100) / 100;
const dbText = (value: number) => (value === -Infinity ? 'silence' : `${num(round2(value))} dBFS`);

// ------------------------------------------------------------------ noise reduction

/** RNNoise is trained on 48 kHz audio and works in 10 ms frames. */
const RNNOISE_RATE = 48000;

/** The noise floor: the level of the quietest tenth of 10 ms frames, in dBFS. */
function noiseFloor(pcm: Pcm): number {
  const size = Math.round(pcm.rate / 100);
  const levels: number[] = [];
  const length = pcm.channels[0]?.length ?? 0;
  for (let at = 0; at + size <= length; at += size) {
    let sum = 0;
    for (const channel of pcm.channels) for (let i = at; i < at + size; i++) sum += channel[i]! * channel[i]!;
    levels.push(sum / size / pcm.channels.length);
  }
  if (levels.length === 0) return db(rms(pcm));
  levels.sort((a, b) => a - b);
  const quiet = levels.slice(0, Math.max(1, Math.floor(levels.length / 10)));
  return db(Math.sqrt(quiet.reduce((a, b) => a + b, 0) / quiet.length));
}

export const noiseReduction: Engine = {
  id: 'noise-reduction',
  outputsFiles: true,
  params: {
    input: inputParam,
    strength: { type: 'number', default: 100, description: 'How much of the cleaned sound to use, 0 to 100 %: lower values mix some of the original back in, which can sound more natural.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input as FileData);
    const strength = checkNumber(args.strength, 0, 100, 'strength') / 100;
    const channels = Math.min(src.channels, 2);
    const before = await decode(platform, src.file, src.info, { rate: RNNOISE_RATE, channels });
    const { channels: cleaned, speech } = await need(platform, 'heavy').run({ kind: 'rnnoise', channels: before.channels });
    const after: Pcm = {
      rate: RNNOISE_RATE,
      channels: cleaned.map((channel, c) => (strength === 1 ? channel : channel.map((v, i) => v * strength + before.channels[c]![i]! * (1 - strength)))),
    };
    // Back to the input's rate, except for Ogg Opus, which always plays at 48 kHz.
    const outRate = args.format === 'ogg' ? RNNOISE_RATE : src.rate;
    const made = await encode(platform, after, outOf(args), outRate);
    const file = fileOf(src, 'denoised', made);
    const [levelBefore, levelAfter] = [db(rms(before)), db(rms(after))];
    const [floorBefore, floorAfter] = [noiseFloor(before), noiseFloor(after)];
    return result(file, made.label, [
      `Noise reduced with RNNoise at ${num(strength * 100)} % strength in ${src.file.name} (${describe(src)}${src.channels > 2 ? ', mixed down to stereo' : ''}); processed at ${RNNOISE_RATE} Hz, the rate RNNoise works at, and saved at ${outRate} Hz${outRate === src.rate ? ', as the input' : ' (Ogg Opus always plays at 48 kHz)'}.`,
      `Noise floor (the quietest tenth of the sound) ${dbText(floorBefore)} before, ${dbText(floorAfter)} after; average level ${dbText(levelBefore)} before, ${dbText(levelAfter)} after.`,
      `Speech heard in ${Math.round(speech * 100)} % of the 10 ms frames.`,
      'RNNoise is a small neural network made for voices: steady hiss, hum and background noise go, but music and non-speech sounds may be dulled too.',
    ], { strength: strength * 100, sampleRate: outRate, channels, speech: round2(speech), floorBefore: round2(floorBefore), floorAfter: round2(floorAfter), levelBefore: round2(levelBefore), levelAfter: round2(levelAfter), format: args.format });
  },
};

// ------------------------------------------------------------------ MIDI with a SoundFont

const MAX_SECONDS = 20 * 60;
const TAIL = 2;

export const midiToAudio: Engine = {
  id: 'midi-to-audio',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['audio/midi', 'audio/x-midi', '.mid', '.midi', '.kar', '.rmi'], description: 'A Standard MIDI File (.mid).' },
    sampleRate: { type: 'enum', values: ['22050', '44100', '48000'], default: '44100', description: 'Sample rate in Hz.' },
    ...audioOutParams,
    format: { ...audioOutParams.format, default: 'mp3' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (file.bytes.length > 4 * 1024 * 1024) throw new ToolError('MIDI files over 4 MB are not supported');
    const song = readMidi(file.bytes);
    if (song.duration > MAX_SECONDS) throw new ToolError(`The song lasts ${Math.round(song.duration)} s; the limit is ${MAX_SECONDS} s`);
    const rate = Number(args.sampleRate);
    const played = await need(platform, 'heavy').run({ kind: 'synth', midi: file.bytes, rate, tail: TAIL });
    // Brought to a peak of -1 dBFS, as a SoundFont plays quietly so that many voices do not clip.
    const top = peak({ rate, channels: played.channels });
    if (top === 0) throw new ToolError('The SoundFont made no sound for this file');
    const gain = 10 ** (-1 / 20) / top;
    const pcm: Pcm = { rate, channels: played.channels.map((channel) => channel.map((v) => v * gain)) };
    const made = await encode(platform, pcm, outOf(args));
    const out: FileData = { name: `${stem(file.name)}.${made.ext}`, type: made.mime, bytes: made.bytes };
    const channels = new Set(song.notes.map((n) => n.channel));
    const drums = song.notes.filter((n) => n.channel === 9).length;
    const seconds = Math.round(played.duration * 1000) / 1000;
    return {
      text: [
        `${out.name}: ${made.label}, stereo, ${rate} Hz, ${num(seconds)} s of music plus ${TAIL} s to ring out, ${(made.bytes.length / 1024 / 1024).toFixed(2)} MB.`,
        `${song.name ? `"${song.name}": ` : ''}${song.notes.length} notes on ${channels.size} channel${channels.size === 1 ? '' : 's'}${drums ? ` (${drums} drum hits)` : ''}, format ${song.format}, ${song.tracks} track${song.tracks === 1 ? '' : 's'}; up to ${played.voices} voices at once.`,
        `Played by SpessaSynth with the ${SOUNDFONT_CREDIT}.`,
      ].join('\n'),
      data: { name: out.name, notes: song.notes.length, channels: channels.size, drums, duration: seconds, sampleRate: rate, format: args.format },
      files: [out],
    };
  },
};
