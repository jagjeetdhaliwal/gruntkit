// Hearing the notes in audio with Basic Pitch. The model takes mono audio at 22,050 Hz in windows of
// 43,844 samples (2 s less one hop) and, for each of the window's 172 frames (256 samples apart), gives
// how likely each of the 88 piano keys is to be sounding ("note") and to be starting ("onset"). The
// windows overlap by 30 frames; half of the overlap is dropped from each side before they are joined.
// Notes are then read from those two grids as Basic Pitch's own decoder does: a note starts at a peak
// in the onsets, lasts while its key stays active, and loud stretches left without an onset become
// notes too (its "melodia" step).
import { session, type AudioAiLibs } from './onnx.ts';
import { BASIC_PITCH_FILE } from './models.ts';

export const TRANSCRIBE_RATE = 22050;
const HOP = 256;
const WINDOW = TRANSCRIBE_RATE * 2 - HOP; // 43844
const FRAMES = 172;
const OVERLAP = 30;
const KEYS = 88;
const LOWEST = 21; // A0
/** Frames per second of the model's output, as Basic Pitch counts them (22050 // 256). */
export const FPS = 86;
/** How many quiet frames end a note. */
const ENERGY_TOL = 11;

export interface NoteOptions {
  /** How sure the model must be that a note starts (0 to 1). */
  onset: number;
  /** How sure it must be that a note is still sounding (0 to 1). */
  frame: number;
  /** Shortest note kept, in seconds. */
  minLength: number;
  /** Notes outside these keys are ignored (MIDI numbers). */
  lowest: number;
  highest: number;
}

export interface HeardNote { start: number; end: number; key: number; velocity: number }

/** The model's two grids for the whole recording: frames × 88 keys each. */
export async function hear(samples: Float32Array, libs: AudioAiLibs): Promise<{ note: Float32Array; onset: Float32Array; frames: number }> {
  const model = await session(libs, BASIC_PITCH_FILE, 'the Basic Pitch note model');
  const ort = await libs.ort();
  const overlap = OVERLAP * HOP;
  const hop = WINDOW - overlap;
  // Half an overlap of silence first, so the first frames kept line up with the start.
  const padded = new Float32Array(overlap / 2 + samples.length);
  padded.set(samples, overlap / 2);
  const windows = Math.max(1, Math.ceil(padded.length / hop));
  const kept = FRAMES - OVERLAP;
  const total = Math.min(windows * kept, Math.floor((samples.length / hop) * kept));
  const note = new Float32Array(total * KEYS), onset = new Float32Array(total * KEYS);
  const input = model.inputNames[0]!;
  for (let w = 0; w < windows; w++) {
    if (windows > 4) libs.progress(`Listening for notes: ${Math.round((w / windows) * 100)} %…`);
    const chunk = new Float32Array(WINDOW);
    chunk.set(padded.subarray(w * hop, w * hop + WINDOW));
    const out = await model.run({ [input]: new ort.Tensor('float32', chunk, [1, WINDOW, 1]) });
    const notes = out['StatefulPartitionedCall:1']!.data as Float32Array;
    const onsets = out['StatefulPartitionedCall:2']!.data as Float32Array;
    for (let f = 0; f < kept; f++) {
      const to = w * kept + f;
      if (to >= total) break;
      const from = (f + OVERLAP / 2) * KEYS;
      note.set(notes.subarray(from, from + KEYS), to * KEYS);
      onset.set(onsets.subarray(from, from + KEYS), to * KEYS);
    }
  }
  return { note, onset, frames: total };
}

/** The time of an output frame in seconds, with Basic Pitch's correction for the windows' 0.73-frame shortfall. */
export function frameTime(frame: number): number {
  const offset = (HOP / TRANSCRIBE_RATE) * (FRAMES - WINDOW / HOP) + 0.0018;
  return (frame * HOP) / TRANSCRIBE_RATE - offset * Math.floor(frame / FRAMES);
}

/** Reads notes from the two grids. */
export function decodeNotes(note: Float32Array, onsetIn: Float32Array, frames: number, options: NoteOptions): HeardNote[] {
  const at = (t: number, k: number) => t * KEYS + k;
  const low = Math.max(0, options.lowest - LOWEST), high = Math.min(KEYS - 1, options.highest - LOWEST);
  const frame = Float32Array.from(note, (v, i) => (i % KEYS < low || i % KEYS > high ? 0 : v));
  const onset = Float32Array.from(onsetIn, (v, i) => (i % KEYS < low || i % KEYS > high ? 0 : v));
  const minFrames = Math.round(options.minLength * FPS);

  // Onsets also come from sudden rises in the note grid, scaled to the onsets' own peak.
  const rise = new Float32Array(frame.length);
  let riseMax = 0, onsetMax = 0;
  for (let t = 0; t < frames; t++) {
    for (let k = 0; k < KEYS; k++) {
      onsetMax = Math.max(onsetMax, onset[at(t, k)]!);
      if (t < 2) continue;
      const v = Math.max(0, Math.min(frame[at(t, k)]! - frame[at(t - 1, k)]!, frame[at(t, k)]! - frame[at(t - 2, k)]!));
      rise[at(t, k)] = v;
      riseMax = Math.max(riseMax, v);
    }
  }
  if (riseMax > 0) for (let i = 0; i < onset.length; i++) onset[i] = Math.max(onset[i]!, (onsetMax * rise[i]!) / riseMax);

  // Peaks in time of the onset grid, strongest-last order as Basic Pitch walks them: latest first.
  const starts: [number, number][] = [];
  for (let t = frames - 2; t >= 1; t--) {
    for (let k = KEYS - 1; k >= 0; k--) {
      const v = onset[at(t, k)]!;
      if (v >= options.onset && v > onset[at(t - 1, k)]! && v > onset[at(t + 1, k)]!) starts.push([t, k]);
    }
  }
  const energy = Float32Array.from(frame);
  const notes: { start: number; end: number; key: number; amplitude: number }[] = [];
  const mean = (from: number, to: number, k: number) => { let sum = 0; for (let t = from; t < to; t++) sum += frame[at(t, k)]!; return sum / (to - from); };
  const clear = (t: number, k: number) => { energy[at(t, k)] = 0; if (k < KEYS - 1) energy[at(t, k + 1)] = 0; if (k > 0) energy[at(t, k - 1)] = 0; };

  for (const [start, k] of starts) {
    if (start >= frames - 1) continue;
    let t = start + 1, quiet = 0;
    while (t < frames - 1 && quiet < ENERGY_TOL) {
      quiet = energy[at(t, k)]! < options.frame ? quiet + 1 : 0;
      t++;
    }
    t -= quiet;
    if (t - start <= minFrames) continue;
    for (let u = start; u < t; u++) clear(u, k);
    notes.push({ start, end: t, key: k + LOWEST, amplitude: mean(start, t, k) });
  }

  // Loud stretches no onset explained, loudest first.
  for (;;) {
    let best = -1, bestValue = options.frame;
    for (let i = 0; i < energy.length; i++) if (energy[i]! > bestValue) { bestValue = energy[i]!; best = i; }
    if (best < 0) break;
    const middle = Math.floor(best / KEYS), k = best % KEYS;
    energy[best] = 0;
    let t = middle + 1, quiet = 0;
    while (t < frames - 1 && quiet < ENERGY_TOL) {
      quiet = energy[at(t, k)]! < options.frame ? quiet + 1 : 0;
      clear(t, k);
      t++;
    }
    const end = t - 1 - quiet;
    t = middle - 1; quiet = 0;
    while (t > 0 && quiet < ENERGY_TOL) {
      quiet = energy[at(t, k)]! < options.frame ? quiet + 1 : 0;
      clear(t, k);
      t--;
    }
    const start = t + 1 + quiet;
    if (end - start <= minFrames) continue;
    notes.push({ start, end, key: k + LOWEST, amplitude: mean(start, end, k) });
  }

  return notes
    .map((n) => ({ start: frameTime(n.start), end: frameTime(n.end), key: n.key, velocity: Math.max(1, Math.min(127, Math.round(127 * n.amplitude))) }))
    .sort((a, b) => a.start - b.start || a.key - b.key);
}

/** A Standard MIDI File (format 0, one track) of the notes, on one channel with one instrument. */
export function writeMidi(notes: HeardNote[], options: { bpm: number; program: number; name: string }): Uint8Array {
  const division = 480;
  const tick = (seconds: number) => Math.round((seconds * division * options.bpm) / 60);
  const events: { tick: number; order: number; bytes: number[] }[] = [];
  for (const n of notes) {
    const on = tick(n.start), off = Math.max(on + 1, tick(n.end));
    events.push({ tick: on, order: 1, bytes: [0x90, n.key, n.velocity] }, { tick: off, order: 0, bytes: [0x80, n.key, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const variable = (value: number) => {
    const out = [value & 0x7f];
    for (value >>= 7; value > 0; value >>= 7) out.unshift((value & 0x7f) | 0x80);
    return out;
  };
  const name = Array.from(new TextEncoder().encode(options.name.slice(0, 100)));
  const tempo = Math.round(60_000_000 / options.bpm);
  const track: number[] = [
    0, 0xff, 0x03, ...variable(name.length), ...name,
    0, 0xff, 0x51, 3, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff,
    0, 0xff, 0x58, 4, 4, 2, 24, 8,
    0, 0xc0, options.program,
  ];
  let last = 0;
  for (const event of events) { track.push(...variable(event.tick - last), ...event.bytes); last = event.tick; }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  return Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, (division >> 8) & 0xff, division & 0xff,
    0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track,
  ]);
}
