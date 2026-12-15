// Music and numbers about media: chord spelling and fingering, tempo and key
// detection, and bit rate arithmetic. Chords and bit rates are pure arithmetic;
// tempo and key decode the audio with FFmpeg and measure it here.
import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, parseDecimal } from '../../registry.ts';
import { AUDIO_ACCEPT, checkInputs, MEDIA_PARAM, num } from './core.ts';
import { needAudio, probe } from './info.ts';
import { decode, fft, mono } from './pcm.ts';
import { noteMidi } from './notes.ts';

const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

// Bit rate and file size

/** Seconds from "90", "1:30" or "1:02:03.5". */
function seconds(value: unknown, what: string): number {
  const text = String(value ?? '').trim();
  const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) throw new ToolError(`${what} must be seconds (such as 90) or a time like 1:30 or 1:02:03, not "${text}"`);
  const [, h, m, s] = match;
  // 1:75 is more likely a typo for 1:57 than 135 seconds, so refuse it
  if (m !== undefined && Number(s) >= 60) throw new ToolError(`${what}: seconds must be under 60 in a time like 1:30 ("${text}")`);
  if (h !== undefined && Number(m) >= 60) throw new ToolError(`${what}: minutes must be under 60 in a time like 1:02:03 ("${text}")`);
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s);
}

export const bitrateCalc: Engine = {
  id: 'bitrate-calc',
  formula: [
    {
      title: 'The bit rate that fills a file size',
      when: { solve: 'bitrate' },
      lines: ['total = S × 8000 × (1 − o ÷ 100) ÷ t', 'video = total − audio'],
      where: {
        total: 'the bit rate of the whole file in kbit/s', video: 'the bit rate left for the video in kbit/s', S: 'the file size in MB',
        o: 'the share of the file kept for the container, in percent', t: 'the length in seconds', audio: 'the audio bit rate in kbit/s',
      },
      assumes: ['A megabyte is 1,000,000 bytes and a kilobit is 1,000 bits, so a megabyte holds 8,000 kilobits.', 'Both bit rates are rounded to two decimal places.'],
      inputs: { S: 'sizeMb', o: 'overhead', t: 'data:duration', audio: 'audioKbps' },
      results: { total: 'totalKbps', video: 'videoKbps' },
      within: 0.005,
      cases: [{ duration: '2:00' }, { duration: '45:30', sizeMb: 700, audioKbps: 192, overhead: 1.5 }, { duration: '90', sizeMb: 8, audioKbps: 96 }],
    },
    {
      title: 'The file size that bit rates make',
      when: { solve: 'size' },
      lines: ['bytes = (video + audio) × 1000 × t ÷ 8 ÷ (1 − o ÷ 100)', 'MB = bytes ÷ 1000000', 'MiB = bytes ÷ 1048576'],
      where: {
        bytes: 'the file size in bytes', MB: 'the file size in megabytes of 1,000,000 bytes', MiB: 'the file size in mebibytes of 1,048,576 bytes',
        video: 'the video bit rate in kbit/s', audio: 'the audio bit rate in kbit/s', t: 'the length in seconds', o: 'the share of the file kept for the container, in percent',
      },
      assumes: ['The bit rates are averages over the whole length.', 'The bytes are rounded to a whole number, and MB and MiB to three decimal places.'],
      inputs: { video: 'videoKbps', audio: 'audioKbps', t: 'data:duration', o: 'overhead' },
      results: { bytes: 'bytes', MB: 'mb', MiB: 'mib' },
      within: { bytes: 0.5, MB: 0.0005, MiB: 0.0005 },
      cases: [{ solve: 'size', duration: '10:00', videoKbps: 5000, audioKbps: 128 }, { solve: 'size', duration: '1:32:05', videoKbps: 1800, audioKbps: 160, overhead: 2 }, { solve: 'size', duration: '215', videoKbps: 0, audioKbps: 320 }],
    },
  ],
  params: {
    solve: { type: 'enum', values: ['bitrate', 'size'], default: 'bitrate', description: 'bitrate: the bit rates that fill a file size over a length. size: the file size that bit rates make over a length.' },
    duration: { type: 'string', required: true, description: 'Length: seconds (90) or a time (1:30, 1:02:03).' },
    sizeMb: { type: 'number', default: 25, description: 'For solve bitrate: the file size to fill, in MB of 1,000,000 bytes (25 is a common upload limit).' },
    videoKbps: { type: 'number', default: 2500, description: 'For solve size: video bit rate in kbit/s (1000 bits a second each).' },
    audioKbps: { type: 'number', default: 128, description: 'Audio bit rate in kbit/s; 0 for no sound. For solve bitrate it is taken out of the total first.' },
    overhead: { type: 'number', default: 0, description: 'Share of the file kept for the container (MP4, MKV headers and indexes), in percent, 0 to 20; 1 to 2 is typical.' },
  },
  run(args) {
    const duration = seconds(args.duration, 'duration');
    if (!(duration > 0 && duration <= 864000)) throw new ToolError('duration must be more than 0 and at most 240 hours');
    const audio = Number(args.audioKbps);
    if (!(audio >= 0 && audio <= 10000)) throw new ToolError('audioKbps must be from 0 to 10000');
    const overhead = Number(args.overhead);
    if (!(overhead >= 0 && overhead <= 20)) throw new ToolError('overhead must be from 0 to 20 percent');
    const keep = 1 - overhead / 100;
    const mib = (bytes: number) => round(bytes / 1048576, 3);
    if (args.solve === 'size') {
      const video = Number(args.videoKbps);
      if (!(video >= 0 && video <= 1_000_000)) throw new ToolError('videoKbps must be from 0 to 1000000');
      if (video + audio === 0) throw new ToolError('Give a video or an audio bit rate');
      const bytes = ((video + audio) * 1000 * duration) / 8 / keep;
      return {
        text: [
          `${num(video)} + ${num(audio)} kbit/s for ${num(duration)} s is ${round(bytes / 1e6, 3)} MB (${Math.round(bytes)} bytes, ${mib(bytes)} MiB)${overhead ? `, including ${num(overhead)}% for the container` : ''}.`,
          `That is ${round((bytes / duration) * 60 / 1e6, 2)} MB a minute.`,
        ].join('\n'),
        data: { solve: 'size', duration, videoKbps: video, audioKbps: audio, totalKbps: video + audio, bytes: Math.round(bytes), mb: round(bytes / 1e6, 3), mib: mib(bytes) },
      };
    }
    const size = Number(args.sizeMb);
    if (!(size > 0 && size <= 1_000_000)) throw new ToolError('sizeMb must be more than 0 and at most 1000000');
    const total = (size * 1e6 * 8 * keep) / duration / 1000;
    const video = total - audio;
    if (video <= 0) throw new ToolError(`${num(size)} MB over ${num(duration)} s is only ${round(total)} kbit/s in all, which the ${num(audio)} kbit/s of audio already uses up`);
    return {
      text: [
        `${num(size)} MB (${size * 1e6} bytes) over ${num(duration)} s is ${round(total)} kbit/s in all${overhead ? ` after ${num(overhead)}% for the container` : ''}.`,
        `Video: ${round(video)} kbit/s${audio ? `, with ${num(audio)} kbit/s for the audio` : ' (no audio)'}.`,
        `Aim a little lower (about ${Math.floor(video * 0.95)} kbit/s) when the encoder's average can drift over.`,
      ].join('\n'),
      data: { solve: 'bitrate', duration, sizeMb: size, totalKbps: round(total), videoKbps: round(video), audioKbps: audio },
    };
  },
};

// Chords

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

/** Chord qualities: suffixes people write, and the intervals as [semitones above the root, scale degree]. */
const QUALITIES: { names: string[]; label: string; tones: [number, number][] }[] = [
  { names: ['', 'maj', 'M', 'major'], label: 'major', tones: [[0, 1], [4, 3], [7, 5]] },
  { names: ['m', 'min', '-', 'minor'], label: 'minor', tones: [[0, 1], [3, 3], [7, 5]] },
  { names: ['dim', '°', 'o'], label: 'diminished', tones: [[0, 1], [3, 3], [6, 5]] },
  { names: ['aug', '+'], label: 'augmented', tones: [[0, 1], [4, 3], [8, 5]] },
  { names: ['5'], label: 'power chord', tones: [[0, 1], [7, 5]] },
  { names: ['sus2'], label: 'suspended second', tones: [[0, 1], [2, 2], [7, 5]] },
  { names: ['sus4', 'sus'], label: 'suspended fourth', tones: [[0, 1], [5, 4], [7, 5]] },
  { names: ['6', 'maj6', 'M6'], label: 'major sixth', tones: [[0, 1], [4, 3], [7, 5], [9, 6]] },
  { names: ['m6', 'min6'], label: 'minor sixth', tones: [[0, 1], [3, 3], [7, 5], [9, 6]] },
  { names: ['7', 'dom7'], label: 'dominant seventh', tones: [[0, 1], [4, 3], [7, 5], [10, 7]] },
  { names: ['maj7', 'M7', 'Δ', 'Δ7', 'ma7'], label: 'major seventh', tones: [[0, 1], [4, 3], [7, 5], [11, 7]] },
  { names: ['m7', 'min7', '-7'], label: 'minor seventh', tones: [[0, 1], [3, 3], [7, 5], [10, 7]] },
  { names: ['mMaj7', 'm(maj7)', 'mM7', 'minmaj7'], label: 'minor major seventh', tones: [[0, 1], [3, 3], [7, 5], [11, 7]] },
  { names: ['dim7', '°7', 'o7'], label: 'diminished seventh', tones: [[0, 1], [3, 3], [6, 5], [9, 7]] },
  { names: ['m7b5', 'ø', 'ø7', 'min7b5'], label: 'half-diminished seventh', tones: [[0, 1], [3, 3], [6, 5], [10, 7]] },
  { names: ['aug7', '+7', '7#5'], label: 'augmented seventh', tones: [[0, 1], [4, 3], [8, 5], [10, 7]] },
  { names: ['7b5'], label: 'seventh flat five', tones: [[0, 1], [4, 3], [6, 5], [10, 7]] },
  { names: ['7sus4', '7sus'], label: 'seventh suspended fourth', tones: [[0, 1], [5, 4], [7, 5], [10, 7]] },
  { names: ['add9', 'add2'], label: 'added ninth', tones: [[0, 1], [4, 3], [7, 5], [14, 9]] },
  { names: ['madd9', 'm(add9)'], label: 'minor added ninth', tones: [[0, 1], [3, 3], [7, 5], [14, 9]] },
  { names: ['6/9', '69'], label: 'six-nine', tones: [[0, 1], [4, 3], [7, 5], [9, 6], [14, 9]] },
  { names: ['9'], label: 'dominant ninth', tones: [[0, 1], [4, 3], [7, 5], [10, 7], [14, 9]] },
  { names: ['maj9', 'M9'], label: 'major ninth', tones: [[0, 1], [4, 3], [7, 5], [11, 7], [14, 9]] },
  { names: ['m9', 'min9'], label: 'minor ninth', tones: [[0, 1], [3, 3], [7, 5], [10, 7], [14, 9]] },
  { names: ['7b9'], label: 'seventh flat nine', tones: [[0, 1], [4, 3], [7, 5], [10, 7], [13, 9]] },
  { names: ['7#9'], label: 'seventh sharp nine', tones: [[0, 1], [4, 3], [7, 5], [10, 7], [15, 9]] },
  { names: ['11'], label: 'dominant eleventh', tones: [[0, 1], [4, 3], [7, 5], [10, 7], [14, 9], [17, 11]] },
  { names: ['m11', 'min11'], label: 'minor eleventh', tones: [[0, 1], [3, 3], [7, 5], [10, 7], [14, 9], [17, 11]] },
  { names: ['13'], label: 'dominant thirteenth', tones: [[0, 1], [4, 3], [7, 5], [10, 7], [14, 9], [21, 13]] },
  { names: ['maj13', 'M13'], label: 'major thirteenth', tones: [[0, 1], [4, 3], [7, 5], [11, 7], [14, 9], [21, 13]] },
  { names: ['m13', 'min13'], label: 'minor thirteenth', tones: [[0, 1], [3, 3], [7, 5], [10, 7], [14, 9], [21, 13]] },
];

interface Root { letter: number; pc: number; name: string }

function parseNote(text: string): Root | undefined {
  const match = /^([A-Ga-g])(##|bb|[#b♯♭x]?)$/.exec(text.trim());
  if (!match) return undefined;
  const letter = LETTERS.indexOf(match[1]!.toUpperCase());
  const shift = { '': 0, '#': 1, '♯': 1, x: 2, '##': 2, b: -1, '♭': -1, bb: -2 }[match[2]!] ?? 0;
  const accidental = shift === 0 ? '' : shift > 0 ? '#'.repeat(shift) : 'b'.repeat(-shift);
  return { letter, pc: (LETTER_PC[letter]! + shift + 12) % 12, name: `${LETTERS[letter]}${accidental}` };
}

/** Spell the note a scale degree above a root, with the accidental that degree needs. */
function spell(root: Root, semis: number, degree: number): string {
  const letter = (root.letter + degree - 1) % 7;
  let shift = ((root.pc + semis - LETTER_PC[letter]!) % 12 + 12) % 12;
  if (shift > 6) shift -= 12;
  return `${LETTERS[letter]}${shift > 0 ? '#'.repeat(shift) : 'b'.repeat(-shift)}`;
}

const pcName = (pc: number, flats: boolean) => (flats ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])[pc]!;

export interface Chord { symbol: string; label: string; root: Root; bass?: Root; tones: [number, number][]; notes: string[] }

export function parseChord(text: string): Chord {
  const clean = text.trim().replace(/\s+/g, '');
  const match = /^([A-Ga-g](?:##|bb|[#b♯♭])?)(.*?)(?:\/([A-Ga-g](?:##|bb|[#b♯♭])?))?$/.exec(clean);
  const root = match ? parseNote(match[1]!) : undefined;
  if (!match || !root) throw new ToolError(`"${text}" is not a chord name: start with a note A to G, such as C, F#m7 or Bb/D`);
  const suffix = match[2]!;
  const quality = QUALITIES.find((q) => q.names.includes(suffix)) ?? QUALITIES.find((q) => q.names.some((n) => n.toLowerCase() === suffix.toLowerCase() && n !== 'M' && !n.startsWith('M')));
  if (!quality) throw new ToolError(`Unknown chord type "${suffix}" in "${text}". Known: ${QUALITIES.map((q) => q.names[0] || '(major)').join(', ')}`);
  const bass = match[3] ? parseNote(match[3]) : undefined;
  const notes = quality.tones.map(([s, d]) => spell(root, s, d));
  const symbol = `${root.name}${quality.names[0]}${bass ? `/${bass.name}` : ''}`;
  return { symbol, label: quality.label, root, bass, tones: quality.tones, notes };
}

/** Chord names that a set of notes spells, best first: exact matches, with the lowest note as the bass. */
export function nameChord(notes: string[]): { symbol: string; label: string; inversion: boolean }[] {
  const parsed = notes.map((n) => { const p = parseNote(n); if (!p) throw new ToolError(`"${n}" is not a note name (use A to G with # or b)`); return p; });
  const set = new Set(parsed.map((p) => p.pc));
  const bass = parsed[0]!;
  const found: { symbol: string; label: string; inversion: boolean; size: number }[] = [];
  for (const root of parsed) {
    if (found.some((f) => f.symbol.startsWith(root.name) && !f.inversion)) continue;
    for (const q of QUALITIES) {
      const pcs = new Set(q.tones.map(([s]) => (root.pc + s) % 12));
      if (pcs.size !== set.size || [...pcs].some((pc) => !set.has(pc))) continue;
      const inversion = root.pc !== bass.pc;
      const symbol = `${root.name}${q.names[0]}${inversion ? `/${bass.name}` : ''}`;
      if (!found.some((f) => f.symbol === symbol)) found.push({ symbol, label: q.label, inversion, size: q.tones.length });
    }
  }
  // Root position first, then simpler chords.
  return found.sort((a, b) => Number(a.inversion) - Number(b.inversion) || a.size - b.size).map(({ symbol, label, inversion }) => ({ symbol, label, inversion }));
}

const INSTRUMENTS: Record<string, { label: string; strings: string[]; bassRoot: boolean; minStrings: number }> = {
  guitar: { label: 'Guitar (E A D G B E)', strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'], bassRoot: true, minStrings: 4 },
  ukulele: { label: 'Ukulele (G C E A)', strings: ['G4', 'C4', 'E4', 'A4'], bassRoot: false, minStrings: 4 },
};

export interface Voicing { frets: (number | null)[]; score: number }

/** Playable shapes: every sounding string a chord tone, muted strings only on the bass side, at most four fingers (a barre counts once) within four frets. */
export function voicings(chord: Chord, instrument: string, count = 3): Voicing[] {
  const spec = INSTRUMENTS[instrument]!;
  const open = spec.strings.map(noteMidi);
  const pcs = new Set(chord.tones.map(([s]) => (chord.root.pc + s) % 12));
  const fifth = (chord.root.pc + 7) % 12;
  // The fifth can be left out of bigger chords; for 11ths and 13ths the 9th and 11th can go too.
  const optional = new Set<number>(chord.tones.length >= 4 ? [fifth] : []);
  if (chord.tones.some(([, d]) => d === 11 || d === 13)) for (const [s, d] of chord.tones) if (d === 9 || d === 11) optional.add((chord.root.pc + s) % 12);
  const bassPc = chord.bass?.pc ?? chord.root.pc;
  const results = new Map<string, Voicing>();
  for (let position = 0; position <= 12; position++) {
    const choices = open.map((note) => {
      const list: (number | null)[] = [];
      if (pcs.has(note % 12)) list.push(0);
      for (let f = Math.max(1, position); f <= position + 3; f++) if (pcs.has((note + f) % 12)) list.push(f);
      return list;
    });
    const n = open.length;
    const walk = (i: number, frets: (number | null)[]) => {
      if (i === n) { consider(frets); return; }
      for (const f of choices[i]!) walk(i + 1, [...frets, f]);
      // Muting is allowed only below every sounding string.
      if (spec.bassRoot && frets.every((f) => f === null)) walk(i + 1, [...frets, null]);
    };
    const consider = (frets: (number | null)[]) => {
      const sounding = frets.map((f, i) => (f === null ? null : open[i]! + f));
      const playing = sounding.filter((m): m is number => m !== null);
      if (playing.length < Math.min(spec.minStrings, n)) return;
      const have = new Set(playing.map((m) => m % 12));
      for (const pc of pcs) if (!have.has(pc) && !optional.has(pc)) return;
      if (spec.bassRoot && Math.min(...playing) % 12 !== bassPc) return;
      const fretted = frets.filter((f): f is number => f !== null && f > 0);
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 3) return;
      const low = fretted.length ? Math.min(...fretted) : 0;
      // A barre lays one finger over every string at the lowest fret, so it only works when no open string sounds under it.
      const atLow = fretted.filter((f) => f === low).length;
      const firstLow = frets.findIndex((f) => f === low);
      const barre = atLow >= 2 && frets.slice(firstLow).every((f) => f === null || f >= low);
      const fingers = barre ? fretted.length - atLow + 1 : fretted.length;
      if (fingers > 4) return;
      const mutes = frets.filter((f) => f === null).length;
      // Lower on the neck, fewer muted strings and fewer fingers are easier.
      const high = fretted.length ? Math.max(...fretted) : 0;
      const score = high * 1.2 + mutes * 1.2 + fingers * 0.6 + (barre ? 1 : 0) - frets.filter((f) => f === 0).length * 0.2;
      const key = frets.map((f) => (f === null ? 'x' : f)).join(',');
      if (!results.has(key)) results.set(key, { frets, score: round(score, 3) });
    };
    walk(0, []);
  }
  return [...results.values()].sort((a, b) => a.score - b.score || a.frets.join().localeCompare(b.frets.join())).slice(0, count);
}

/** Interval names by "degree:semitones". */
const INTERVALS: Record<string, string> = {
  '1:0': 'root', '2:2': 'major 2nd', '3:3': 'minor 3rd', '3:4': 'major 3rd', '4:5': 'perfect 4th', '5:6': 'diminished 5th', '5:7': 'perfect 5th', '5:8': 'augmented 5th',
  '6:9': 'major 6th', '7:9': 'diminished 7th', '7:10': 'minor 7th', '7:11': 'major 7th', '9:13': 'flat 9th', '9:14': '9th', '9:15': 'sharp 9th', '11:17': '11th', '13:21': '13th',
};

const shapeText =(frets: (number | null)[]) => (frets.some((f) => f !== null && f > 9) ? frets.map((f) => (f === null ? 'x' : f)).join('-') : frets.map((f) => (f === null ? 'x' : f)).join(''));

/** A chord box in plain text: strings across, frets down, x muted, o open, * fretted. */
function diagram(frets: (number | null)[], names: string[]): string {
  const fretted = frets.filter((f): f is number => f !== null && f > 0);
  const top = fretted.length && Math.max(...fretted) > 4 ? Math.min(...fretted) : 1;
  const lines = [`    ${names.map((n) => n.replace(/\d/, '').padEnd(2)).join('')}`.trimEnd(), `    ${frets.map((f) => (f === null ? 'x ' : f === 0 ? 'o ' : '  ')).join('')}`.trimEnd()];
  for (let fret = top; fret < top + 4; fret++) lines.push(`${String(fret).padStart(2)}  ${frets.map((f) => (f === fret ? '* ' : '| ')).join('').trimEnd()}`);
  return lines.join('\n');
}

export const chordFinder: Engine = {
  id: 'chord-finder',
  params: {
    chord: { type: 'string', default: '', description: 'A chord name to spell and finger, such as C, Am, F#m7, Bb7sus4, Cmaj9 or D/F#.' },
    notes: { type: 'string', default: '', description: 'Or the notes you have, lowest first (such as "E G C" or "A C# E G"), to name the chord they make.' },
    instrument: { type: 'enum', values: ['guitar', 'ukulele'], default: 'guitar', description: 'Instrument for the fingerings: guitar in standard tuning, or ukulele (G C E A).' },
  },
  run(args) {
    const chordText = String(args.chord).trim();
    const notesText = String(args.notes).trim();
    if (!chordText && !notesText) throw new ToolError('Give a chord name, or the notes to name');
    if (!chordText) {
      const list = notesText.split(/[\s,]+/).filter(Boolean);
      if (list.length < 2) throw new ToolError('Give at least two notes');
      const names = nameChord(list);
      if (names.length === 0) return { text: `${list.join(' ')} is not one of the ${QUALITIES.length} chord types known here.`, data: { notes: list, chords: [] } };
      return {
        text: [`${list.join(' ')} is ${names[0]!.symbol} (${names[0]!.label}${names[0]!.inversion ? ', not in root position' : ''}).`, ...(names.length > 1 ? [`Also: ${names.slice(1).map((n) => n.symbol).join(', ')}.`] : [])].join('\n'),
        data: { notes: list, chords: names },
      };
    }
    const chord = parseChord(chordText);
    const spec = INSTRUMENTS[args.instrument]!;
    const shapes = voicings(chord, args.instrument);
    const intervals = chord.tones.map(([s, d]) => INTERVALS[`${d}:${s}`] ?? `${d}th`);
    const lines = [
      `${chord.symbol}: ${chord.label}${chord.bass ? ` over ${chord.bass.name}` : ''}.`,
      `Notes: ${chord.notes.join(' ')}${chord.bass && !chord.notes.includes(chord.bass.name) ? ` (bass ${chord.bass.name})` : ''}.`,
      `Intervals: ${intervals.join(', ')}.`,
      '',
    ];
    if (shapes.length === 0) lines.push(`No playable ${args.instrument} shape was found within four frets.`);
    else {
      lines.push(`${spec.label}, ${shapes.length === 1 ? 'one shape' : `${shapes.length} shapes`} (lowest string first):`);
      for (const shape of shapes) lines.push('', shapeText(shape.frets), diagram(shape.frets, spec.strings));
    }
    return {
      text: lines.join('\n'),
      data: { chord: chord.symbol, label: chord.label, notes: chord.notes, bass: chord.bass?.name ?? null, intervals, instrument: args.instrument, shapes: shapes.map((s) => shapeText(s.frets)) },
    };
  },
};

// Tempo

const audioParam = MEDIA_PARAM('A song or recording (WAV, MP3, M4A, FLAC, Ogg, or a video\'s soundtrack).', AUDIO_ACCEPT);

/** Onset strength every `hop` samples: the summed rise in log-magnitude spectrum from one frame to the next. */
function onsetEnvelope(samples: Float32Array, size: number, hop: number): Float64Array {
  const frames = Math.max(0, Math.floor((samples.length - size) / hop) + 1);
  const env = new Float64Array(frames);
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  let previous: Float64Array | undefined;
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[f * hop + i]! * hann[i]!;
    fft(re, im);
    const mag = new Float64Array(size / 2);
    for (let k = 1; k < size / 2; k++) mag[k] = Math.log1p(100 * Math.hypot(re[k]!, im[k]!));
    if (previous) { let rise = 0; for (let k = 1; k < size / 2; k++) rise += Math.max(0, mag[k]! - previous[k]!); env[f] = rise; }
    previous = mag;
  }
  // Remove the slowly changing part so only sudden rises count.
  const span = Math.round(0.4 / ((hop / 11025)));
  const out = new Float64Array(frames);
  let sum = 0;
  for (let i = 0; i < frames; i++) {
    sum += env[i]!;
    if (i >= span) sum -= env[i - span]!;
    out[i] = Math.max(0, env[i]! - sum / Math.min(i + 1, span));
  }
  return out;
}

function autocorrelate(env: Float64Array, maxLag: number): Float64Array {
  const r = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < env.length; i++) s += env[i]! * env[i - lag]!;
    r[lag] = s / (env.length - lag);
  }
  return r;
}

const RATE = 11025, HOP = 64;

/** Tempo in BPM from an onset envelope, or null when nothing repeats. */
export function tempoOf(env: Float64Array, minBpm: number, maxBpm: number): { bpm: number; confidence: number } | null {
  const frameRate = RATE / HOP;
  const minLag = Math.floor((60 / maxBpm) * frameRate), maxLag = Math.ceil((60 / minBpm) * frameRate);
  if (env.length < maxLag * 3) return null;
  const beats = Math.max(1, Math.min(8, Math.floor(env.length / maxLag / 2)));
  const r = autocorrelate(env, maxLag * beats + 2);
  const at = (lag: number) => { const i = Math.floor(lag); const t = lag - i; return (r[i] ?? 0) * (1 - t) + (r[i + 1] ?? 0) * t; };
  // A period also shows at its multiples, so each candidate is scored over several beats; a gentle preference
  // for tempos near 120 BPM settles between a tempo and its half or double.
  const score = (lag: number) => {
    let s = 0;
    for (let k = 1; k <= beats; k++) s += at(lag * k);
    const bpm = (60 * frameRate) / lag;
    return (s / beats) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.2) ** 2);
  };
  let best = minLag, bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) { const s = score(lag); if (s > bestScore) { bestScore = s; best = lag; } }
  // Refine to a hundredth of a frame.
  let fine = best;
  for (let lag = best - 1; lag <= best + 1; lag += 0.01) { const s = score(lag); if (s > bestScore) { bestScore = s; fine = lag; } }
  const mean = r.slice(minLag, maxLag + 1).reduce((a, b) => a + b, 0) / (maxLag - minLag + 1);
  if (!(r[0]! > 0)) return null;
  return { bpm: (60 * frameRate) / fine, confidence: round(Math.max(0, Math.min(1, (at(fine) - mean) / (r[0]! - mean))), 2) };
}

/** BPM from tap times in seconds: the slope of a straight line through them. */
export function tapTempo(times: number[]): { bpm: number; spread: number } {
  const n = times.length;
  const mx = (n - 1) / 2, my = times.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  times.forEach((t, i) => { sxy += (i - mx) * (t - my); sxx += (i - mx) ** 2; });
  const beat = sxy / sxx;
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  const spread = Math.sqrt(gaps.reduce((a, g) => a + (g - beat) ** 2, 0) / gaps.length);
  return { bpm: 60 / beat, spread };
}

async function loadMono(platform: Platform, file: FileData) {
  checkInputs([file]);
  const info = await probe(platform, file);
  needAudio(info, file.name);
  const pcm = await decode(platform, file, info, { rate: RATE, channels: 1 });
  return mono(pcm);
}

export const bpmDetect: Engine = {
  id: 'bpm-detect',
  params: {
    input: { ...audioParam, required: false },
    taps: { type: 'string', default: '', description: 'Instead of a file: the times you tapped the beat, in seconds ("0, 0.52, 1.01, 1.49"), at least 4.' },
    minBpm: { type: 'number', default: 60, description: 'Slowest tempo to consider (30 to 250).' },
    maxBpm: { type: 'number', default: 200, description: 'Fastest tempo to consider (40 to 300); narrow the range if the answer is half or double the real tempo.' },
  },
  async run(args, platform) {
    const tapText = String(args.taps).trim();
    if (tapText) {
      const times = tapText.split(/[\s,;]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      if (times.some((t) => !Number.isFinite(t))) throw new ToolError('taps must be numbers of seconds, separated by commas or spaces');
      if (times.length < 4) throw new ToolError('Give at least 4 taps');
      if (times.some((t, i) => i > 0 && t <= times[i - 1]!)) throw new ToolError('Each tap must come after the one before');
      const { bpm, spread } = tapTempo(times);
      return {
        text: `${round(bpm, 1)} BPM from ${times.length} taps (one beat every ${round(60 / bpm, 3)} s; the gaps vary by ${Math.round(spread * 1000)} ms).`,
        data: { bpm: round(bpm, 1), taps: times.length, beatSeconds: round(60 / bpm, 3), spreadMs: Math.round(spread * 1000) },
      };
    }
    if (!args.input) throw new ToolError('Give an audio file, or tap times');
    const minBpm = Number(args.minBpm), maxBpm = Number(args.maxBpm);
    if (!(minBpm >= 30 && minBpm <= 250 && maxBpm >= 40 && maxBpm <= 300 && maxBpm >= minBpm * 1.5)) throw new ToolError('minBpm must be 30 to 250, maxBpm 40 to 300, and maxBpm at least 1.5 times minBpm');
    const samples = await loadMono(platform, args.input);
    const env = onsetEnvelope(samples, 512, HOP);
    const found = tempoOf(env, minBpm, maxBpm);
    if (!found || found.confidence < 0.05) throw new ToolError(`No steady beat was found in ${args.input.name}; it may be too short (a few bars are needed) or have no clear rhythm`);
    const bpm = round(found.bpm, 1);
    const alt = [bpm / 2, bpm * 2].filter((b) => b >= 40 && b <= 300).map((b) => round(b, 1));
    return {
      text: `${bpm} BPM (confidence ${found.confidence}).\nIf it feels twice as fast or slow, the tempo may be ${alt.join(' or ')} BPM.`,
      data: { bpm, rounded: Math.round(found.bpm), confidence: found.confidence, alternatives: alt, seconds: round(samples.length / RATE, 2) },
    };
  },
};

// Key

/** Krumhansl and Kessler's (1982) key profiles: how well each scale step fits a major or minor key. */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

/** How much of each of the 12 pitch classes sounds, from 4096-point spectra between 55 Hz and 2 kHz. */
export function chroma(samples: Float32Array, rate: number): number[] {
  const size = 4096, hop = 2048;
  const out = new Array<number>(12).fill(0);
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const bins: { k: number; pc: number }[] = [];
  for (let k = 1; k < size / 2; k++) {
    const hz = (k * rate) / size;
    if (hz < 55 || hz > 2000) continue;
    const midi = 69 + 12 * Math.log2(hz / 440);
    // Only bins near a note's centre: those between notes carry little pitch.
    if (Math.abs(midi - Math.round(midi)) > 0.35) continue;
    bins.push({ k, pc: ((Math.round(midi) % 12) + 12) % 12 });
  }
  for (let start = 0; start + size <= samples.length; start += hop) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[start + i]! * hann[i]!;
    fft(re, im);
    const frame = new Array<number>(12).fill(0);
    for (const { k, pc } of bins) frame[pc]! += Math.hypot(re[k]!, im[k]!);
    const max = Math.max(...frame);
    // Each frame counts equally, so a loud passage does not outweigh the rest; near-silent frames are skipped.
    if (max > 1e-3) frame.forEach((v, i) => { out[i]! += v / max; });
  }
  return out;
}

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i]! - ma) * (b[i]! - mb); da += (a[i]! - ma) ** 2; db += (b[i]! - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

export interface KeyGuess { key: string; tonic: string; mode: 'major' | 'minor'; camelot: string; correlation: number }

export function keysOf(profile: number[]): KeyGuess[] {
  const guesses: KeyGuess[] = [];
  for (let pc = 0; pc < 12; pc++) {
    const rotated = profile.slice(pc).concat(profile.slice(0, pc));
    for (const mode of ['major', 'minor'] as const) {
      const r = correlation(rotated, mode === 'major' ? MAJOR : MINOR);
      const majorPc = mode === 'major' ? pc : (pc + 3) % 12;
      const camelot = `${((majorPc * 7) % 12 + 7) % 12 + 1}${mode === 'major' ? 'B' : 'A'}`;
      const tonic = (mode === 'major' ? MAJOR_NAMES : MINOR_NAMES)[pc]!;
      guesses.push({ key: `${tonic} ${mode}`, tonic, mode, camelot, correlation: round(r, 3) });
    }
  }
  return guesses.sort((a, b) => b.correlation - a.correlation);
}

/** Best and next-best correlations closer than this are a tie; a best fit under WEAK_KEY is no clear key. */
const CLOSE_KEYS = 0.05;
const WEAK_KEY = 0.6;

export const keyDetect: Engine = {
  id: 'key-detect',
  params: { input: audioParam },
  async run(args, platform) {
    const samples = await loadMono(platform, args.input);
    const profile = chroma(samples, RATE);
    if (profile.every((v) => v === 0)) throw new ToolError(`${args.input.name} is silent or has no pitched sound to read a key from`);
    const [best, next] = keysOf(profile) as [KeyGuess, KeyGuess];
    const total = profile.reduce((a, b) => a + b, 0);
    // Notes are spelled as the key spells them: flats in F, Bb, Eb, Ab, Db major and D, G, C, F, Bb, Eb minor.
    const flats = (best.mode === 'major' ? ['F', 'Bb', 'Eb', 'Ab', 'Db'] : ['D', 'G', 'C', 'F', 'Bb', 'Eb']).includes(best.tonic);
    const share = Object.fromEntries(profile.map((v, i) => [pcName(i, flats), round(v / total, 3)]));
    // A near tie, or a weak fit (little pitched sound, such as drums), is a guess and is said to be one.
    const close = best.correlation - next.correlation < CLOSE_KEYS;
    const weak = best.correlation < WEAK_KEY;
    const caution = close
      ? `No clear key: ${best.key} and ${next.key} fit about equally well, so take ${best.key} as a guess.`
      : weak ? `No clear key: even ${best.key} fits weakly (under ${WEAK_KEY}), as when there is little pitched sound (drums, speech) or the key changes; take it as a guess.` : '';
    const relative = best.mode === 'major' ? `${MINOR_NAMES[(MAJOR_NAMES.indexOf(best.tonic) + 9) % 12]} minor` : `${MAJOR_NAMES[(MINOR_NAMES.indexOf(best.tonic) + 3) % 12]} major`;
    return {
      text: [
        `${best.key} (Camelot ${best.camelot}), correlation ${best.correlation} with the Krumhansl-Kessler profile.`,
        `Next best: ${next.key} (${next.correlation}). ${best.key}'s relative ${best.mode === 'major' ? 'minor' : 'major'} is ${relative}.`,
        `Strongest notes: ${Object.entries(share).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, v]) => `${n} ${Math.round(v * 100)}%`).join(', ')}.`,
        ...(caution ? [caution] : []),
      ].join('\n'),
      data: { key: best.key, tonic: best.tonic, mode: best.mode, camelot: best.camelot, correlation: best.correlation, runnerUp: next.key, relative, clear: !caution, chroma: share },
    };
  },
};
