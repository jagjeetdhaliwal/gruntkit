// The AI audio tools: a vocal remover (Spleeter), audio to MIDI (Basic Pitch) and text to speech
// (Kokoro). The models run through the `heavy` capability, off the main thread; FFmpeg decodes and
// encodes, as in the other audio tools. A model's output is a best estimate rather than an exact
// result, so each tool reports measurements of what it made.
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describe, inputParam, load, outOf, size } from '../media/audio.ts';
import { checkNumber, clock, num, stem } from '../media/core.ts';
import { audioOutParams, db, decode, encode, peak, type Pcm } from '../media/pcm.ts';
import { BASIC_PITCH, KOKORO, KOKORO_VOICES, MISAKI, SPLEETER, type KokoroVoice } from './models.ts';
import { SEPARATE_RATE } from './separate.ts';
import { SPEECH_RATE } from './speak.ts';
import { decodeNotes, TRANSCRIBE_RATE, writeMidi, type HeardNote } from './transcribe.ts';
import { maxOf, minOf } from '../extremes.ts';

const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const dbText = (value: number) => (value === -Infinity ? 'silence' : `${num(round2(value))} dBFS`);

// ------------------------------------------------------------------ vocal remover

/** Longest song taken, in seconds. */
const MAX_SONG = 15 * 60;

export const vocalRemover: Engine = {
  id: 'vocal-remover',
  outputsFiles: true,
  params: {
    input: inputParam,
    stems: { type: 'enum', values: ['both', 'vocals', 'accompaniment'], default: 'both', description: 'Which stems to save: both, only the vocals (an a cappella) or only the accompaniment (a karaoke track).' },
    ...audioOutParams,
    format: { ...audioOutParams.format, default: 'mp3' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input as FileData);
    if (src.duration > MAX_SONG) throw new ToolError(`${src.file.name} lasts ${clock(src.duration)}; the limit is ${MAX_SONG / 60} minutes`);
    const out = outOf(args);
    const song = await decode(platform, src.file, src.info, { rate: SEPARATE_RATE, channels: 2 });
    const split = await need(platform, 'heavy').run({ kind: 'separate', channels: song.channels });
    // The masks add up to one, so the stems should add back up to the song; the largest difference is reported.
    let leftover = 0;
    for (let c = 0; c < 2; c++) {
      const [mix, v, a] = [song.channels[c]!, split.vocals[c]!, split.accompaniment[c]!];
      for (let i = 0; i < mix.length; i++) leftover = Math.max(leftover, Math.abs(mix[i]! - v[i]! - a[i]!));
    }
    const wanted = args.stems === 'both' ? (['vocals', 'accompaniment'] as const) : [args.stems as 'vocals' | 'accompaniment'];
    const files: FileData[] = [];
    const levels: Record<string, number> = {};
    let label = '';
    for (const name of wanted) {
      const pcm: Pcm = { rate: SEPARATE_RATE, channels: split[name] };
      const made = await encode(platform, pcm, out);
      label = made.label;
      levels[name] = round2(db(peak(pcm)));
      files.push({ name: `${stem(src.file.name)}-${name}.${made.ext}`, type: made.mime, bytes: made.bytes });
    }
    const share = Math.round(split.vocalShare * 1000) / 10;
    return {
      text: [
        ...files.map((file) => `${file.name}: ${label}, ${size(file.bytes.length)}.`),
        `Separated ${src.file.name} (${clock(src.duration)}, ${describe(src)}) with Spleeter's 2-stem model, at ${SEPARATE_RATE} Hz in stereo.`,
        `The vocals hold ${num(share)} % of the sound's power${share < 1 ? ', so the model heard little or no singing' : ''}; peaks: ${Object.entries(levels).map(([name, level]) => `${name} ${dbText(level)}`).join(', ')}.`,
        `The two stems add back up to the original to within ${dbText(round2(db(leftover)))} before encoding.`,
        'The split comes from a model: expect some bleed between the stems, most of all with reverb, backing vocals and instruments in the voice\'s range.',
      ].join('\n'),
      data: { stems: files.map((file) => file.name), duration: round3(song.channels[0]!.length / SEPARATE_RATE), sampleRate: SEPARATE_RATE, vocalShare: share, peaks: levels, leftoverDb: round2(db(leftover)), format: out.format },
      files,
    };
  },
};

// ------------------------------------------------------------------ audio to MIDI

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (key: number) => `${NAMES[key % 12]}${Math.floor(key / 12) - 1}`;

/** Instruments for the MIDI file, as General MIDI program numbers. */
const INSTRUMENTS: Record<string, number> = { piano: 0, 'electric-piano': 4, guitar: 24, bass: 33, strings: 48, choir: 52, flute: 73, synth: 80 };

/** Longest recording taken, in seconds. */
const MAX_LISTEN = 10 * 60;

export const audioToMidi: Engine = {
  id: 'audio-to-midi',
  outputsFiles: true,
  params: {
    input: inputParam,
    onsetThreshold: { type: 'number', default: 0.5, description: 'How sure the model must be that a note starts, 0.05 to 0.95: lower finds more notes, and more false ones.' },
    noteThreshold: { type: 'number', default: 0.3, description: 'How sure it must be that a note is still sounding, 0.05 to 0.95: lower makes notes longer.' },
    minNoteMs: { type: 'number', default: 128, description: 'Shortest note kept, in milliseconds (12 to 2000).' },
    lowest: { type: 'number', default: 21, description: 'Lowest note kept, as a MIDI number (21 is A0, 60 is middle C).' },
    highest: { type: 'number', default: 108, description: 'Highest note kept, as a MIDI number (108 is C8).' },
    instrument: { type: 'enum', values: Object.keys(INSTRUMENTS), default: 'piano', description: 'The General MIDI instrument the notes are written for.' },
    bpm: { type: 'number', default: 120, description: 'Tempo written in the MIDI file (20 to 300); the notes keep their times in seconds whatever it is.' },
  },
  async run(args, platform) {
    const onset = checkNumber(args.onsetThreshold, 0.05, 0.95, 'onsetThreshold');
    const frame = checkNumber(args.noteThreshold, 0.05, 0.95, 'noteThreshold');
    const minNoteMs = checkNumber(args.minNoteMs, 12, 2000, 'minNoteMs');
    const lowest = checkNumber(args.lowest, 21, 108, 'lowest'), highest = checkNumber(args.highest, 21, 108, 'highest');
    if (!Number.isInteger(lowest) || !Number.isInteger(highest) || lowest > highest) throw new ToolError('lowest and highest must be whole MIDI numbers from 21 to 108, lowest first');
    const bpm = checkNumber(args.bpm, 20, 300, 'bpm');
    const src = await load(platform, args.input as FileData);
    if (src.duration > MAX_LISTEN) throw new ToolError(`${src.file.name} lasts ${clock(src.duration)}; the limit is ${MAX_LISTEN / 60} minutes`);
    const audio = await decode(platform, src.file, src.info, { rate: TRANSCRIBE_RATE, channels: 1 });
    const grids = await need(platform, 'heavy').run({ kind: 'transcribe', samples: audio.channels[0]! });
    const notes = decodeNotes(grids.note, grids.onset, grids.frames, { onset, frame, minLength: minNoteMs / 1000, lowest, highest });
    const name = `${stem(src.file.name)}.mid`;
    const midi = writeMidi(notes, { bpm, program: INSTRUMENTS[args.instrument as string]!, name: stem(src.file.name) });
    const out: FileData = { name, type: 'audio/midi', bytes: midi };
    const keys = notes.map((n) => n.key);
    let polyphony = 0;
    for (const n of notes) polyphony = Math.max(polyphony, notes.filter((m) => m.start <= n.start && m.end > n.start).length);
    const show = (n: HeardNote) => `${num(round3(n.start))}–${num(round3(n.end))} s  ${noteName(n.key)} (${n.key}), velocity ${n.velocity}`;
    const LIST = 20;
    return {
      text: [
        `${name}: Standard MIDI File, ${notes.length} note${notes.length === 1 ? '' : 's'}, ${size(midi.length)}.`,
        notes.length
          ? `Notes from ${noteName(minOf(keys))} to ${noteName(maxOf(keys))}, up to ${polyphony} at once, between ${num(round3(notes[0]!.start))} s and ${num(round3(maxOf(notes.map((n) => n.end))))} s of ${src.file.name} (${clock(src.duration)}).`
          : `No notes were heard in ${src.file.name}: try lower thresholds, or a recording of one instrument or voice.`,
        ...notes.slice(0, LIST).map(show),
        ...(notes.length > LIST ? [`… and ${notes.length - LIST} more.`] : []),
        `Heard by Spotify's Basic Pitch model; written for ${args.instrument} at ${num(bpm)} BPM. The notes come from a model, so check them by ear; it works best on one instrument or voice at a time.`,
      ].join('\n'),
      data: {
        name, notes: notes.length, lowest: keys.length ? noteName(minOf(keys)) : null, highest: keys.length ? noteName(maxOf(keys)) : null, polyphony,
        list: notes.slice(0, 2000).map((n) => ({ start: round3(n.start), end: round3(n.end), key: n.key, note: noteName(n.key), velocity: n.velocity })),
      },
      files: [out],
    };
  },
};

// ------------------------------------------------------------------ text to speech

/**
 * About half a minute of speech. Kokoro takes about as long as the speech lasts, or two to four times
 * that on one thread or a busy machine, growing with the length (the text side takes milliseconds), so
 * 1500 characters (about 100 s of speech) did not finish within the time limit.
 */
const MAX_TEXT = 500;
const VOICE_IDS = Object.keys(KOKORO_VOICES) as KokoroVoice[];

export const textToSpeech: Engine = {
  id: 'text-to-speech',
  outputsFiles: true,
  params: {
    text: { type: 'text', required: true, description: `English text to say, up to ${MAX_TEXT} characters (about half a minute of speech; split longer text across several calls). Numbers, money and percentages are read out.` },
    voice: { type: 'enum', values: VOICE_IDS, default: 'af_heart', description: `Voice: ${VOICE_IDS.map((id) => `${id} (${KOKORO_VOICES[id].label})`).join(', ')}.`, valueLabels: Object.fromEntries(VOICE_IDS.map((id) => [id, KOKORO_VOICES[id].label])), hint: 'The voice that reads the text.' },
    speed: { type: 'number', default: 1, description: 'Speaking speed, 0.5 to 2 (1 is normal).' },
    ...audioOutParams,
    format: { ...audioOutParams.format, default: 'mp3' },
  },
  async run(args, platform) {
    const text = String(args.text ?? '').trim();
    if (!text) throw new ToolError('Type some text to say');
    if (text.length > MAX_TEXT) throw new ToolError(`The text has ${text.length} characters; the limit is ${MAX_TEXT} (about half a minute of speech), as the model is slow on longer text: split it into several parts`);
    if (!/[A-Za-z0-9]/.test(text)) throw new ToolError('The text has no words to say');
    const voice = args.voice as KokoroVoice;
    const speed = checkNumber(args.speed, 0.5, 2, 'speed');
    const out = outOf(args);
    const said = await need(platform, 'heavy').run({ kind: 'speak', text, voice, speed });
    if (!said.samples.length) throw new ToolError('The model said nothing for this text');
    const pcm: Pcm = { rate: SPEECH_RATE, channels: [said.samples] };
    const made = await encode(platform, pcm, out);
    const file: FileData = { name: `speech.${made.ext}`, type: made.mime, bytes: made.bytes };
    const duration = round3(said.samples.length / SPEECH_RATE);
    const { label, accent } = KOKORO_VOICES[voice];
    return {
      text: [
        `${file.name}: ${made.label}, ${size(made.bytes.length)}.`,
        `${num(duration)} s of speech in the ${label.replace(/ \(.*/, '')} voice (${accent === 'gb' ? 'British' : 'American'} English), ${SPEECH_RATE} Hz mono, at ${num(speed)}× speed${said.pieces > 1 ? `, said in ${said.pieces} parts` : ''}.`,
        `Phonemes: ${said.phonemes.length > 600 ? `${said.phonemes.slice(0, 600)}…` : said.phonemes}`,
        said.guessed.length ? `Not in the pronunciation dictionary, so sounded out from the spelling: ${said.guessed.slice(0, 30).join(', ')}${said.guessed.length > 30 ? ', …' : ''}.` : 'Every word was in the pronunciation dictionary.',
        'Spoken by the Kokoro-82M model: the voice is a model\'s, so listen before you publish it.',
      ].join('\n'),
      data: { name: file.name, voice, accent, duration, sampleRate: SPEECH_RATE, speed, phonemes: said.phonemes, guessed: said.guessed, format: out.format },
      files: [file],
    };
  },
};

/** Licence and source lines for the tool pages and /agents. */
export const AUDIO_AI_CREDITS: Record<string, string[]> = {
  'vocal-remover': [`${SPLEETER.credit}: ${SPLEETER.source}`],
  'audio-to-midi': [`${BASIC_PITCH.credit}: ${BASIC_PITCH.source}`],
  'text-to-speech': [`${KOKORO.credit}: ${KOKORO.source}`, `${MISAKI.credit}: ${MISAKI.source}`],
};
