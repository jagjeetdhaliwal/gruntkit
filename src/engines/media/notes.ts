// Musical notes in twelve-tone equal temperament, instrument tunings, and a pitch
// detector for short stretches of audio. Shared by the frequency-to-note tool and
// the website's guitar tuner; nothing here needs FFmpeg.
import { ToolError, type Engine } from '../../registry.ts';

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Hz of a MIDI note number (69 is A4) for a given A4. */
export const midiToHz = (midi: number, a4 = 440): number => a4 * 2 ** ((midi - 69) / 12);

/** "A4", "C#3" (or "Db3" with flats) for a MIDI note number. */
export function midiName(midi: number, flats = false): string {
  return `${(flats ? FLATS : SHARPS)[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** MIDI number of a note name such as "E2", "F#3", "Bb3". */
export function noteMidi(name: string): number {
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!match) throw new Error(`not a note name: ${name}`);
  const base = SHARPS.indexOf(match[1]!);
  return (Number(match[3]) + 1) * 12 + base + (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0);
}

export interface Nearest {
  /** Note name with sharps, e.g. "A#4". */
  note: string;
  /** The same note with flats where it has one, e.g. "Bb4". */
  flat: string;
  midi: number;
  /** Exact frequency of that note. */
  targetHz: number;
  /** How far the frequency is from it: positive is sharp, negative flat. Under 50 in size. */
  cents: number;
}

/** The nearest equal-tempered note to `hz`. */
export function nearestNote(hz: number, a4 = 440): Nearest {
  const exact = 69 + 12 * Math.log2(hz / a4);
  const midi = Math.round(exact);
  return { note: midiName(midi), flat: midiName(midi, true), midi, targetHz: midiToHz(midi, a4), cents: (exact - midi) * 100 };
}

/** Cents from `target` to `hz`: positive when `hz` is higher. */
export const centsBetween = (hz: number, target: number): number => 1200 * Math.log2(hz / target);

export interface Tuning { id: string; label: string; strings: string[] }

/** Strings from the lowest (thickest) to the highest. */
export const TUNINGS: Tuning[] = [
  { id: 'guitar-standard', label: 'Guitar, standard (E A D G B E)', strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'guitar-drop-d', label: 'Guitar, drop D (D A D G B E)', strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
  { id: 'guitar-half-step-down', label: 'Guitar, half step down (Eb Ab Db Gb Bb Eb)', strings: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'] },
  { id: 'guitar-d-standard', label: 'Guitar, D standard (D G C F A D)', strings: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'guitar-drop-c', label: 'Guitar, drop C (C G C F A D)', strings: ['C2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
  { id: 'guitar-dadgad', label: 'Guitar, DADGAD', strings: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'] },
  { id: 'guitar-open-d', label: 'Guitar, open D (D A D F# A D)', strings: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'] },
  { id: 'guitar-open-g', label: 'Guitar, open G (D G D G B D)', strings: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'] },
  { id: 'guitar-open-e', label: 'Guitar, open E (E B E G# B E)', strings: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'] },
  { id: 'bass-standard', label: 'Bass, standard (E A D G)', strings: ['E1', 'A1', 'D2', 'G2'] },
  { id: 'bass-five-string', label: 'Bass, five-string (B E A D G)', strings: ['B0', 'E1', 'A1', 'D2', 'G2'] },
  { id: 'ukulele-standard', label: 'Ukulele, standard (G C E A)', strings: ['G4', 'C4', 'E4', 'A4'] },
  { id: 'violin', label: 'Violin (G D A E)', strings: ['G3', 'D4', 'A4', 'E5'] },
];

export const tuningById = (id: string): Tuning | undefined => TUNINGS.find((tuning) => tuning.id === id);

export interface StringMatch { index: number; note: string; targetHz: number; cents: number }

/** The string of a tuning whose pitch is closest to `hz` (closest in cents), and how far off it is. */
export function nearestString(hz: number, tuning: Tuning, a4 = 440): StringMatch {
  let best: StringMatch | undefined;
  tuning.strings.forEach((note, index) => {
    const targetHz = midiToHz(noteMidi(note), a4);
    const cents = centsBetween(hz, targetHz);
    if (!best || Math.abs(cents) < Math.abs(best.cents)) best = { index, note, targetHz, cents };
  });
  return best!;
}

/**
 * The fundamental frequency of a short stretch of audio by the YIN method (de Cheveigné and Kawahara, 2002):
 * the cumulative mean normalised difference function, its first dip under a threshold, refined by
 * fitting a parabola through the dip. Returns null for silence or when no period stands out.
 */
export function detectPitch(samples: Float32Array, rate: number, minHz = 30, maxHz = 1500, threshold = 0.12): { hz: number; clarity: number } | null {
  const tauMin = Math.max(2, Math.floor(rate / maxHz));
  const tauMax = Math.min(Math.floor(rate / minHz), Math.floor(samples.length / 2) - 1);
  if (tauMax <= tauMin + 2) return null;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  if (Math.sqrt(energy / samples.length) < 0.004) return null;
  const window = samples.length - tauMax - 1;
  const diff = new Float64Array(tauMax + 2);
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let sum = 0;
    for (let j = 0; j < window; j++) {
      const delta = samples[j]! - samples[j + tau]!;
      sum += delta * delta;
    }
    diff[tau] = sum;
  }
  const norm = new Float64Array(tauMax + 2);
  norm[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    running += diff[tau]!;
    norm[tau] = running === 0 ? 1 : (diff[tau]! * tau) / running;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (norm[t]! < threshold) {
      while (t + 1 <= tauMax && norm[t + 1]! < norm[t]!) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  const [a, b, c] = [norm[tau - 1]!, norm[tau]!, norm[tau + 1]!];
  const bend = a - 2 * b + c;
  const shift = bend > 0 ? (a - c) / (2 * bend) : 0;
  return { hz: rate / (tau + Math.max(-1, Math.min(1, shift))), clarity: Math.max(0, Math.min(1, 1 - b)) };
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '-' : ''}${Math.abs(cents).toFixed(2)}`;
const offWord = (cents: number) => `${Math.abs(cents).toFixed(2)} cents ${cents > 0 ? 'sharp' : 'flat'}`;
/** Within a cent counts as in tune: finer than any ear or tuner can tell. The exact cents are still shown. */
const IN_TUNE = 1;
const tuneWord = (cents: number) => (Math.abs(cents) < 0.005 ? 'in tune' : Math.abs(cents) < IN_TUNE ? `in tune (${offWord(cents)})` : offWord(cents));
/** Further than a semitone from every open string: a fretted note or a harmonic, not a string to retune. */
const OUT_OF_REACH = 100;

export const frequencyToNote: Engine = {
  id: 'frequency-to-note',
  params: {
    hz: { type: 'number', required: true, description: 'Frequency in hertz (8 to 20000).' },
    a4: { type: 'number', default: 440, description: 'Reference pitch of A4 in hertz (400 to 480); 440 is the usual concert pitch.' },
    tuning: { type: 'enum', values: ['none', ...TUNINGS.map((tuning) => tuning.id)], default: 'none', description: `Also name the nearest string of this tuning and how far off it is: ${TUNINGS.map((tuning) => `${tuning.id} (${tuning.strings.join(' ')})`).join(', ')}.`, valueLabels: Object.fromEntries(TUNINGS.map((tuning) => [tuning.id, tuning.label])), hint: 'Also name the nearest string of this tuning and how far off it is.' },
  },
  /**
   * A page for one tuning lists its strings: the tool is asked for the string nearest each open string's own
   * pitch, and answers with the string's number, its note and its frequency.
   */
  tables(fixed) {
    const tuning = typeof fixed.tuning === 'string' ? tuningById(fixed.tuning) : undefined;
    if (!tuning) return undefined;
    return [{
      runs: tuning.strings.map((note) => ({ hz: round2(midiToHz(noteMidi(note))), tuning: tuning.id })),
      read(data) {
        const strings = (data as { a4: number; string: { number: number; note: string; targetHz: number } }[]);
        return {
          title: `${tuning.label}: the open strings`,
          head: ['String', 'Note', 'Frequency'],
          rows: strings.map(({ string }) => [String(string.number), string.note, `${string.targetHz} Hz`]),
          note: `From the lowest string to the highest, in equal temperament with A4 = ${strings[0]!.a4} Hz.`,
        };
      },
    }];
  },
  run(args) {
    const hz = Number(args.hz);
    if (!(hz >= 8 && hz <= 20000)) throw new ToolError('hz must be a number from 8 to 20000');
    const a4 = Number(args.a4);
    if (!(a4 >= 400 && a4 <= 480)) throw new ToolError('a4 must be a number from 400 to 480');
    const near = nearestNote(hz, a4);
    const cents = round2(near.cents);
    const target = round2(near.targetHz);
    const names = near.flat === near.note ? near.note : `${near.note} (${near.flat})`;
    const lines = [
      `${round2(hz)} Hz is nearest ${names}, MIDI note ${near.midi}: ${tuneWord(cents)}.`,
      `${near.note} is ${target} Hz with A4 = ${round2(a4)} Hz; the difference is ${signed(round2(hz - near.targetHz))} Hz (${signed(cents)} cents).`,
    ];
    const data: Record<string, unknown> = { hz: round2(hz), note: near.note, flat: near.flat, midi: near.midi, octave: Math.floor(near.midi / 12) - 1, targetHz: target, cents, a4 };
    const tuning = args.tuning === 'none' ? undefined : tuningById(args.tuning);
    if (tuning) {
      const string = nearestString(hz, tuning, a4);
      const stringCents = round2(string.cents);
      const number = tuning.strings.length - string.index;
      const named = `string ${number} (${string.note}, ${round2(string.targetHz)} Hz)`;
      const far = Math.abs(stringCents) > OUT_OF_REACH;
      const below = tuning.strings.every((note) => hz < midiToHz(noteMidi(note), a4));
      lines.push(far
        ? `${below ? `Below every open string in ${tuning.label}` : `Not within a semitone of any open string in ${tuning.label}`}, so not a string to retune${below ? '' : ' (perhaps a fretted note or a harmonic)'}: the nearest is ${named}, ${Math.abs(stringCents).toFixed(2)} cents ${stringCents > 0 ? 'higher' : 'lower'}.`
        : `Nearest string in ${tuning.label}: ${named}, ${tuneWord(stringCents)}${Math.abs(stringCents) >= IN_TUNE ? `: tune ${stringCents > 0 ? 'down' : 'up'}` : ''}.`);
      data.string = { number, note: string.note, targetHz: round2(string.targetHz), cents: stringCents, inRange: !far };
    }
    return { text: lines.join('\n'), data };
  },
};
