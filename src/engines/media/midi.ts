// Standard MIDI files played by a small built-in synthesiser: the file is read
// here (format 0 and 1, tempo changes, programs, volume and pan), each note is
// drawn from a one-cycle wave table shaped by its instrument family, channel 10
// gets synthesised drums, and the result is written as a WAV file. No sound
// fonts and no FFmpeg are needed, so it sounds simple but works everywhere.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { maxOf } from '../extremes.ts';

export interface MidiNote { start: number; end: number; key: number; velocity: number; channel: number; program: number; volume: number; pan: number }
export interface MidiSong {
  format: number; tracks: number; division: number; notes: MidiNote[]; duration: number; tempos: number; name: string;
  /** The first track (counted from 1) that the file ends inside or before, when it is cut short. */
  cut?: number;
}

/** Text in a meta event: UTF-8 when it is valid UTF-8 (as current programs write it), else Latin-1 (older files). */
function metaText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** '"Name": 3 notes on 1 channel (1 drum hit), format 0, 1 track', for the tools' reports. */
export function describeSong(song: MidiSong): string {
  const channels = new Set(song.notes.map((n) => n.channel)).size;
  const drums = song.notes.filter((n) => n.channel === 9).length;
  return `${song.name ? `"${song.name}": ` : ''}${count(song.notes.length, 'note')} on ${count(channels, 'channel')}${drums ? ` (${count(drums, 'drum hit')})` : ''}, format ${song.format}, ${count(song.tracks, 'track')}`;
}

/** A warning line when the file is cut short, else nothing. */
export const cutNote = (song: MidiSong): string[] => (song.cut ? [`This MIDI file is cut short (track ${song.cut} ends early), as from an unfinished download: only the notes before the cut are played.`] : []);

export const plural = count;

/** Read a Standard MIDI File into notes with start and end times in seconds. */
export function readMidi(bytes: Uint8Array): MidiSong {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length < 14 || text(0, 4) !== 'MThd') throw new ToolError('This is not a MIDI file: it should start with "MThd"');
  const headLength = view.getUint32(4);
  const format = view.getUint16(8), trackCount = view.getUint16(10), division = view.getUint16(12);
  if (division & 0x8000) throw new ToolError('This MIDI file counts time in SMPTE frames, which is not supported; most files count beats');
  if (format > 2) throw new ToolError(`MIDI format ${format} is not known`);
  // Events from every track, in ticks: [tick, order, kind, ...].
  type Event = { tick: number; seq: number; type: 'on' | 'off' | 'tempo' | 'program' | 'volume' | 'pan' | 'name'; channel: number; a: number; b: number; text?: string };
  const events: Event[] = [];
  let pos = 8 + headLength;
  let seq = 0;
  let cut: number | undefined;
  for (let t = 0; t < trackCount; t++) {
    // A track whose header or declared length runs past the end of the file: the file was cut short.
    if (pos + 8 > bytes.length) { cut ??= t + 1; break; }
    if (text(pos, 4) !== 'MTrk') throw new ToolError(`Track ${t + 1} is damaged: expected "MTrk"`);
    if (pos + 8 + view.getUint32(pos + 4) > bytes.length) cut ??= t + 1;
    const end = Math.min(bytes.length, pos + 8 + view.getUint32(pos + 4));
    let at = pos + 8;
    let tick = 0;
    let status = 0;
    const varLen = () => { let v = 0; for (let i = 0; i < 4 && at < end; i++) { const b = bytes[at++]!; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return v; };
    while (at < end) {
      tick += varLen();
      let byte = bytes[at]!;
      if (byte & 0x80) { status = byte; at++; } else if (status === 0) throw new ToolError(`Track ${t + 1} has data before any status byte`);
      byte = status;
      if (byte === 0xff) {
        const type = bytes[at++]!;
        const length = varLen();
        if (type === 0x51 && length === 3) events.push({ tick, seq: seq++, type: 'tempo', channel: 0, a: (bytes[at]! << 16) | (bytes[at + 1]! << 8) | bytes[at + 2]!, b: 0 });
        if (type === 0x03 && t === 0) events.push({ tick, seq: seq++, type: 'name', channel: 0, a: 0, b: 0, text: metaText(bytes.subarray(at, Math.min(at + length, end))) });
        at += length;
        if (type === 0x2f) break;
        status = 0;
        continue;
      }
      if (byte === 0xf0 || byte === 0xf7) { at += varLen(); status = 0; continue; }
      const kind = byte & 0xf0, channel = byte & 0x0f;
      const a = bytes[at++] ?? 0;
      const b = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[at++] ?? 0;
      if (kind === 0x90 && b > 0) events.push({ tick, seq: seq++, type: 'on', channel, a, b });
      else if (kind === 0x80 || (kind === 0x90 && b === 0)) events.push({ tick, seq: seq++, type: 'off', channel, a, b });
      else if (kind === 0xc0) events.push({ tick, seq: seq++, type: 'program', channel, a, b });
      else if (kind === 0xb0 && a === 7) events.push({ tick, seq: seq++, type: 'volume', channel, a: b, b: 0 });
      else if (kind === 0xb0 && a === 10) events.push({ tick, seq: seq++, type: 'pan', channel, a: b, b: 0 });
    }
    pos = end;
  }
  events.sort((x, y) => x.tick - y.tick || (x.type === 'off' ? 0 : 1) - (y.type === 'off' ? 0 : 1) || x.seq - y.seq);
  // Ticks to seconds through the tempo map (120 BPM until told otherwise).
  let tempo = 500000, lastTick = 0, seconds = 0, tempos = 0;
  const program = new Array<number>(16).fill(0), volume = new Array<number>(16).fill(100), pan = new Array<number>(16).fill(64);
  const open = new Map<number, MidiNote[]>();
  const notes: MidiNote[] = [];
  let name = '';
  // Note-offs sort before note-ons at the same tick, so a note played again at once is closed first. An
  // off with nothing open belongs to a note switched on at that same tick (a zero-length note): it is
  // kept here and applied once the tick's note-ons are in, so the note does not sound to the end.
  let pending: number[] = [];
  const flush = () => {
    for (const id of pending) { const note = open.get(id)?.shift(); if (note) note.end = seconds; }
    pending = [];
  };
  for (const e of events) {
    if (e.tick !== lastTick) flush();
    seconds += ((e.tick - lastTick) * tempo) / 1e6 / division;
    lastTick = e.tick;
    if (e.type === 'tempo') { if (e.a > 0) { tempo = e.a; tempos++; } continue; }
    if (e.type === 'name') { name ||= e.text!.trim(); continue; }
    if (e.type === 'program') { program[e.channel] = e.a; continue; }
    if (e.type === 'volume') { volume[e.channel] = e.a; continue; }
    if (e.type === 'pan') { pan[e.channel] = e.a; continue; }
    const id = e.channel * 128 + e.a;
    if (e.type === 'on') {
      const note: MidiNote = { start: seconds, end: seconds, key: e.a, velocity: e.b, channel: e.channel, program: program[e.channel]!, volume: volume[e.channel]!, pan: pan[e.channel]! };
      notes.push(note);
      open.set(id, [...(open.get(id) ?? []), note]);
    } else {
      const list = open.get(id);
      const note = list?.shift();
      if (note) note.end = seconds;
      else pending.push(id);
    }
  }
  flush();
  for (const list of open.values()) for (const note of list) note.end = Math.max(note.end, seconds);
  if (notes.length === 0) throw new ToolError(cut ? `This MIDI file is cut short (track ${cut} ends early) and has no notes before the cut: it may be damaged or an unfinished download` : 'This MIDI file has no notes to play');
  return { format, tracks: trackCount, division, notes, duration: maxOf(notes.map((n) => n.end), seconds), tempos, name, ...(cut ? { cut } : {}) };
}

// The synthesiser

interface Voice { table: Float32Array; attack: number; decay: number; sustain: number; release: number; level: number }

/** One cycle of a wave from harmonic amplitudes. */
function waveTable(harmonics: number[]): Float32Array {
  const size = 2048;
  const table = new Float32Array(size + 1);
  for (let i = 0; i <= size; i++) {
    let v = 0;
    harmonics.forEach((amp, h) => { v += amp * Math.sin((2 * Math.PI * (h + 1) * i) / size); });
    table[i] = v;
  }
  let peak = 0;
  for (const v of table) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i <= size; i++) table[i]! /= peak || 1;
  return table;
}

const TABLES = {
  piano: waveTable([1, 0.45, 0.25, 0.12, 0.08, 0.05, 0.03]),
  organ: waveTable([1, 0.6, 0.35, 0, 0.2, 0, 0, 0.12]),
  saw: waveTable(Array.from({ length: 12 }, (_, i) => 1 / (i + 1))),
  square: waveTable(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? 1 / (i + 1) : 0))),
  soft: waveTable([1, 0.15, 0.05]),
};

/** A voice for a General MIDI program, by its family of eight. */
function voiceFor(program: number): Voice {
  const family = Math.floor(program / 8);
  switch (family) {
    case 0: case 1: return { table: TABLES.piano, attack: 0.004, decay: 1.2, sustain: 0, release: 0.12, level: 1 }; // pianos, chromatic percussion
    case 2: return { table: TABLES.organ, attack: 0.01, decay: 0, sustain: 1, release: 0.08, level: 0.6 }; // organs
    case 3: return { table: TABLES.piano, attack: 0.003, decay: 0.9, sustain: 0, release: 0.1, level: 0.9 }; // guitars
    case 4: return { table: TABLES.soft, attack: 0.01, decay: 0.6, sustain: 0.6, release: 0.1, level: 1.1 }; // basses
    case 5: case 6: return { table: TABLES.saw, attack: 0.08, decay: 0, sustain: 1, release: 0.25, level: 0.45 }; // strings, ensembles
    case 7: return { table: TABLES.saw, attack: 0.03, decay: 0, sustain: 1, release: 0.12, level: 0.5 }; // brass
    case 8: case 9: return { table: TABLES.square, attack: 0.03, decay: 0, sustain: 1, release: 0.1, level: 0.45 }; // reeds, pipes
    case 10: return { table: TABLES.square, attack: 0.005, decay: 0, sustain: 1, release: 0.06, level: 0.4 }; // synth leads
    case 11: return { table: TABLES.saw, attack: 0.2, decay: 0, sustain: 1, release: 0.4, level: 0.4 }; // synth pads
    default: return { table: TABLES.soft, attack: 0.01, decay: 0.8, sustain: 0.4, release: 0.15, level: 0.8 };
  }
}

/** A small seeded generator so drum noise is the same every time. */
function noise(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 31 - 1; };
}

/** General MIDI drums, roughly: kicks, snares and claps, toms, and everything else as hats and cymbals. */
function drum(key: number, rate: number, velocity: number): Float32Array {
  const rand = noise(key * 7919 + 1);
  const make = (seconds: number, fn: (t: number, i: number) => number) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => fn(i / rate, i) * velocity);
  if (key === 35 || key === 36) { let phase = 0; return make(0.35, (t) => { phase += (2 * Math.PI * (50 + 90 * Math.exp(-t * 30))) / rate; return Math.sin(phase) * Math.exp(-t * 9); }); }
  if (key === 38 || key === 40 || key === 39) return make(0.22, (t) => (0.55 * rand() + 0.45 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t * 18));
  if ([41, 43, 45, 47, 48, 50].includes(key)) { const f = 80 + (key - 41) * 18; return make(0.4, (t) => Math.sin(2 * Math.PI * f * t * (1 + 0.5 * Math.exp(-t * 20))) * Math.exp(-t * 8)); }
  const long = [49, 51, 52, 55, 57, 59].includes(key);
  let last = 0;
  // A crude high-pass (difference of white noise) makes the hiss bright.
  return make(long ? 0.9 : key === 46 ? 0.3 : 0.07, (t) => { const n = rand(); const v = n - last; last = n; return 0.5 * v * Math.exp(-t * (long ? 4 : key === 46 ? 10 : 45)); });
}

export function renderMidi(song: MidiSong, rate: number, tail = 1): Float32Array[] {
  const length = Math.ceil((song.duration + tail) * rate);
  const left = new Float32Array(length), right = new Float32Array(length);
  for (const note of song.notes) {
    const gain = (note.velocity / 127) * (note.volume / 127) * 0.25;
    const panR = Math.max(0, Math.min(1, note.pan / 127)), panL = 1 - panR;
    // Equal-power panning, with the centre at full gain on both sides.
    const lg = Math.sqrt(panL * 2) * gain, rg = Math.sqrt(panR * 2) * gain;
    const start = Math.round(note.start * rate);
    if (note.channel === 9) {
      const hit = drum(note.key, rate, note.velocity / 127);
      for (let i = 0; i < hit.length && start + i < length; i++) { left[start + i]! += hit[i]! * lg; right[start + i]! += hit[i]! * rg; }
      continue;
    }
    const voice = voiceFor(note.program);
    const hz = 440 * 2 ** ((note.key - 69) / 12);
    const step = (hz * 2048) / rate;
    const held = Math.max(0.03, note.end - note.start);
    // Lower notes ring longer on decaying instruments.
    const decay = voice.decay * (440 / hz) ** 0.3;
    const total = Math.min(length - start, Math.round((held + voice.release) * rate));
    let phase = 0;
    let level = 0;
    for (let i = 0; i < total; i++) {
      const t = i / rate;
      let env: number;
      if (t < voice.attack) env = t / voice.attack;
      else env = voice.sustain + (1 - voice.sustain) * (decay > 0 ? Math.exp(-(t - voice.attack) / decay) : 0);
      if (t < held) level = env;
      else env = level * Math.max(0, 1 - (t - held) / voice.release);
      const p = Math.floor(phase), frac = phase - p;
      const sample = (voice.table[p]! * (1 - frac) + voice.table[p + 1]! * frac) * env * voice.level;
      left[start + i]! += sample * lg;
      right[start + i]! += sample * rg;
      phase += step;
      if (phase >= 2048) phase -= 2048;
    }
  }
  return [left, right];
}

/** 16-bit PCM WAV, peak-normalised to -1 dBFS. */
export function wavFile(channels: Float32Array[], rate: number): Uint8Array {
  let peak = 0;
  for (const c of channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
  const scale = peak > 0 ? 10 ** (-1 / 20) / peak : 0;
  const frames = channels[0]!.length, count = channels.length;
  const bytes = new Uint8Array(44 + frames * count * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); ascii(8, 'WAVE'); ascii(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * count * 2, true); view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, frames * count * 2, true);
  for (let i = 0; i < frames; i++) for (let c = 0; c < count; c++) view.setInt16(44 + (i * count + c) * 2, Math.round(Math.max(-1, Math.min(1, channels[c]![i]! * scale)) * 32767), true);
  return bytes;
}

const MAX_SECONDS = 15 * 60;

export const midiToWav: Engine = {
  id: 'midi-to-wav',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['audio/midi', 'audio/x-midi', '.mid', '.midi', '.kar'], description: 'A Standard MIDI File (.mid).' },
    sampleRate: { type: 'enum', values: ['22050', '44100', '48000'], default: '44100', description: 'Sample rate of the WAV in Hz.' },
    transpose: { type: 'number', default: 0, description: 'Move every note (except drums) up or down by this many semitones, -24 to 24.' },
    tempo: { type: 'number', default: 1, description: 'Play faster or slower: 0.25 to 4 (1.5 is half as fast again).' },
  },
  run(args) {
    const file = args.input as FileData;
    if (file.bytes.length > 4 * 1024 * 1024) throw new ToolError('MIDI files over 4 MB are not supported');
    const song = readMidi(file.bytes);
    const transpose = Math.round(Number(args.transpose));
    if (!(transpose >= -24 && transpose <= 24)) throw new ToolError('transpose must be from -24 to 24');
    const tempo = Number(args.tempo);
    if (!(tempo >= 0.25 && tempo <= 4)) throw new ToolError('tempo must be from 0.25 to 4');
    const played: MidiSong = {
      ...song,
      duration: song.duration / tempo,
      notes: song.notes.map((n) => ({ ...n, start: n.start / tempo, end: n.end / tempo, key: n.channel === 9 ? n.key : Math.max(0, Math.min(127, n.key + transpose)) })),
    };
    if (played.duration > MAX_SECONDS) throw new ToolError(`The song would last ${Math.round(played.duration)} s; the limit is ${MAX_SECONDS} s`);
    const rate = Number(args.sampleRate);
    const bytes = wavFile(renderMidi(played, rate), rate);
    const out: FileData = { name: `${file.name.replace(/\.(midi?|kar)$/i, '').replace(/[^\p{L}\p{N}._ -]+/gu, '_') || 'song'}.wav`, type: 'audio/wav', bytes };
    const channels = new Set(song.notes.map((n) => n.channel));
    const drums = song.notes.filter((n) => n.channel === 9).length;
    const seconds = Math.round(played.duration * 1000) / 1000;
    return {
      text: [
        `${out.name}: WAV 16-bit stereo, ${rate} Hz, ${seconds} s of music plus 1 s to ring out, ${(bytes.length / 1024 / 1024).toFixed(2)} MB.`,
        `${describeSong(song)}${song.tempos > 1 ? `, ${song.tempos} tempo changes` : ''}.`,
        ...cutNote(song),
        'Played by a simple built-in synthesiser (one sound per instrument family), so it will not sound like a full sound-font player.',
      ].join('\n'),
      data: { name: out.name, notes: song.notes.length, channels: channels.size, drums, duration: seconds, sampleRate: rate, format: song.format, tracks: song.tracks },
      files: [out],
    };
  },
};
