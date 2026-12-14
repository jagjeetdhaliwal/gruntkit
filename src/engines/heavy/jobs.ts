// The heavier converters: Assimp (3D models), Open CASCADE (STEP and IGES), LibreDWG (DWG),
// RNNoise (speech denoising), SpessaSynth (MIDI with a SoundFont), and ONNX Runtime for the
// AI audio models (engines/audio-ai/: Spleeter, Basic Pitch, Kokoro). Each is a large
// library that runs for a while, so jobs run off the main thread: in a Web Worker in
// browsers (web/src/heavy-worker.ts) and a worker thread in Node (src/node/heavy-worker.ts),
// which stop a job that runs past HEAVY_LIMIT_MS. This file is the part both share: what a
// job is, and how it is done once the platform has loaded the library it needs.
import type { MediaFile } from '../../platform.ts';
import type { Ort } from '../audio-ai/onnx.ts';
import type { KokoroVoice } from '../audio-ai/models.ts';
import type { VendorFile } from './vendor.ts';

/** Longest one job may run before its worker is stopped. */
export const HEAVY_LIMIT_MS = 5 * 60_000;

export interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
}
export interface OcctNode { name: string; meshes: number[]; children: OcctNode[] }

export type HeavyJob =
  | { kind: 'assimp'; files: MediaFile[] }
  | { kind: 'occt'; format: 'step' | 'iges'; file: MediaFile; deflection: number }
  | { kind: 'dwg'; file: MediaFile }
  | { kind: 'rnnoise'; channels: Float32Array[] }
  | { kind: 'synth'; midi: Uint8Array; rate: number; tail: number }
  // The AI audio tools (engines/audio-ai/), on ONNX Runtime:
  | { kind: 'separate'; channels: Float32Array[] }
  | { kind: 'transcribe'; samples: Float32Array }
  | { kind: 'speak'; text: string; voice: KokoroVoice; speed: number };

export interface HeavyResults {
  /** Binary glTF 2.0. */
  assimp: { glb: Uint8Array };
  occt: { meshes: OcctMesh[]; root: OcctNode };
  dwg: { dxf: Uint8Array; version: string };
  /** The channels denoised; `speech` is the share of 10 ms frames RNNoise judged to hold voice (0 to 1). */
  rnnoise: { channels: Float32Array[]; speech: number };
  /** Left and right; `duration` is the song's length in seconds, without the tail. */
  synth: { channels: Float32Array[]; duration: number; voices: number };
  /** Spleeter's two stems at 44.1 kHz, stereo; `vocalShare` is the voice's share of the power (0 to 1). */
  separate: { vocals: Float32Array[]; accompaniment: Float32Array[]; vocalShare: number };
  /** Basic Pitch's two grids, frames × 88 keys: how likely each key is sounding, and starting. */
  transcribe: { note: Float32Array; onset: Float32Array; frames: number };
  /** Kokoro's speech at 24 kHz, mono, with the phonemes it read and the words it had to guess. */
  speak: { samples: Float32Array; phonemes: string; guessed: string[]; pieces: number };
}

export type Kind = HeavyJob['kind'];
export type JobOf<K extends Kind> = Extract<HeavyJob, { kind: K }>;

/** Assimp as built by assimpjs (MIT; Assimp is BSD-3-Clause). Only what is used is typed. */
export interface AssimpLib {
  FileList: new () => { AddFile(name: string, content: Uint8Array): void };
  ConvertFileList(list: unknown, format: string): {
    IsSuccess(): boolean;
    GetErrorCode(): string;
    FileCount(): number;
    GetFile(index: number): { GetPath(): string; GetContent(): Uint8Array };
  };
}

export interface OcctLib {
  ReadStepFile(content: Uint8Array, params: object | null): { success: boolean; root: OcctNode; meshes: OcctMesh[] };
  ReadIgesFile(content: Uint8Array, params: object | null): { success: boolean; root: OcctNode; meshes: OcctMesh[] };
}

export interface LibreDwgLib {
  FS: { writeFile(path: string, data: Uint8Array): void; readFile(path: string): Uint8Array; unlink(path: string): void; analyzePath(path: string): { exists: boolean } };
  dwg_write_dxf(input: string, output: string): number;
}

export interface RnnoiseLib {
  _rnnoise_create(model: number): number;
  _rnnoise_destroy(state: number): void;
  _rnnoise_process_frame(state: number, output: number, input: number): number;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  HEAPF32: Float32Array;
}

/** The parts of spessasynth_core (Apache-2.0) used here. */
export type SpessaSynth = Pick<typeof import('spessasynth_core'), 'BasicMIDI' | 'SoundBankLoader' | 'SpessaSynthProcessor' | 'SpessaSynthSequencer' | 'SpessaLog'>;

/** How a platform loads each library inside its worker. Each is loaded once and kept. */
export interface HeavyLibs {
  assimp(): Promise<AssimpLib>;
  occt(): Promise<OcctLib>;
  libredwg(): Promise<LibreDwgLib>;
  rnnoise(): Promise<RnnoiseLib>;
  spessasynth(): Promise<SpessaSynth>;
  /** The General MIDI SoundFont, checked against its pinned SHA-256. */
  soundfont(): Promise<Uint8Array>;
  /** ONNX Runtime (onnxruntime-web), for the AI audio tools. */
  ort(): Promise<Ort>;
  /** A pinned file from /vendor/ (a model, a voice, a dictionary), checked against its SHA-256. Not kept by keepLoaded: callers keep what they need. */
  vendorFile(file: VendorFile, what: string): Promise<Uint8Array>;
  /** Reports how a long job is going. */
  progress(text: string): void;
}

/** An Emscripten module factory. */
export type Factory<T> = (options?: object) => Promise<T>;

/** Starts RNNoise's Emscripten glue (an ES module whose last line exports its factory) from its text. */
export function rnnoiseFactory(code: string): Factory<RnnoiseLib> {
  const body = code.replace(/export\s+default\s+createRNNWasmModule\s*;?\s*$/, 'return createRNNWasmModule;');
  if (body === code) throw new Error('this file is not the RNNoise glue code Gruntkit expects');
  return new Function(body)() as Factory<RnnoiseLib>;
}

/** Starts the Emscripten glue of a CommonJS package (assimpjs, occt-import-js) from its text, with a private `module` to receive it. */
export function commonJsFactory<T>(code: string, name: string): Factory<T> {
  const holder: { exports: unknown } = { exports: {} };
  new Function('module', 'exports', `${code}\n//# sourceURL=${name}`)(holder, holder.exports);
  if (typeof holder.exports !== 'function') throw new Error(`${name} did not define its module`);
  return holder.exports as Factory<T>;
}

/** A failure the person can act on (a bad file), as opposed to a missing library. */
export class JobError extends Error {
  override name = 'JobError';
}

/** LibreDWG's critical error bits (dwg.h DWG_ERR_*) in words a person can act on. */
function dwgFailure(code: number): string {
  if (code & 8192) return 'This DWG is too large to read here (LibreDWG ran out of memory)';
  // CLASSESNOTFOUND 128, SECTIONNOTFOUND 256, PAGENOTFOUND 512, INVALIDDWG 2048: the file's structure is broken.
  if (code & (128 | 256 | 512 | 2048)) return 'This DWG is damaged or incomplete (its sections could not be read); download it again or save it again from the CAD program';
  return 'LibreDWG could not read this DWG; it may be damaged, or saved by a version LibreDWG does not read (try saving it as AutoCAD 2000 to 2018 DWG)';
}

const once = <T>(make: () => Promise<T>) => {
  let value: Promise<T> | undefined;
  return () => (value ??= make().catch((error: unknown) => { value = undefined; throw error; }));
};

/** Wraps a platform's loaders so each library loads once per worker. */
export function keepLoaded(libs: HeavyLibs): HeavyLibs {
  return {
    assimp: once(libs.assimp), occt: once(libs.occt), libredwg: once(libs.libredwg), rnnoise: once(libs.rnnoise), spessasynth: once(libs.spessasynth), soundfont: once(libs.soundfont),
    ort: once(libs.ort), vendorFile: libs.vendorFile, progress: libs.progress,
  };
}

let bank: { bytes: Uint8Array; parsed: unknown } | undefined;

export async function runJob<K extends Kind>(job: JobOf<K>, libs: HeavyLibs): Promise<HeavyResults[K]> {
  const j = job as HeavyJob;
  switch (j.kind) {
    case 'assimp': {
      const lib = await libs.assimp();
      const list = new lib.FileList();
      for (const file of j.files) list.AddFile(file.name, file.bytes);
      const result = lib.ConvertFileList(list, 'glb2');
      if (!result.IsSuccess() || result.FileCount() === 0) {
        const code = result.GetErrorCode();
        throw new JobError(code === 'import_error' ? 'Assimp could not read this model: the format is not one it knows, or the file is damaged' : `Assimp could not convert this model (${code})`);
      }
      return { glb: result.GetFile(0).GetContent().slice() } as HeavyResults[K];
    }
    case 'occt': {
      const lib = await libs.occt();
      const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: j.deflection, angularDeflection: 0.5 };
      const read = j.format === 'step' ? lib.ReadStepFile(j.file.bytes, params) : lib.ReadIgesFile(j.file.bytes, params);
      if (!read.success) throw new JobError(`Open CASCADE could not read this ${j.format === 'step' ? 'STEP' : 'IGES'} file`);
      // Plain arrays only, so the result crosses to the page as data.
      const meshes = read.meshes.map((m) => ({
        name: m.name, color: m.color,
        attributes: { position: { array: Array.from(m.attributes.position.array) }, ...(m.attributes.normal ? { normal: { array: Array.from(m.attributes.normal.array) } } : {}) },
        index: { array: Array.from(m.index.array) },
      }));
      const strip = (node: OcctNode): OcctNode => ({ name: node.name ?? '', meshes: [...(node.meshes ?? [])], children: (node.children ?? []).map(strip) });
      return { meshes, root: strip(read.root) } as HeavyResults[K];
    }
    case 'dwg': {
      const lib = await libs.libredwg();
      const clear = () => { for (const path of ['in.dwg', 'out.dxf']) if (lib.FS.analyzePath(path).exists) lib.FS.unlink(path); };
      clear();
      try {
        lib.FS.writeFile('in.dwg', j.file.bytes);
        const code = lib.dwg_write_dxf('in.dwg', 'out.dxf');
        // LibreDWG's error bits: 128 and above are critical (the file could not be read).
        if (code >= 128 || !lib.FS.analyzePath('out.dxf').exists) throw new JobError(dwgFailure(code));
        const dxf = lib.FS.readFile('out.dxf').slice();
        const head = new TextDecoder().decode(dxf.subarray(0, 400));
        return { dxf, version: /\$ACADVER\s+1\s+(AC\d{4})/.exec(head)?.[1] ?? '' } as HeavyResults[K];
      } finally {
        clear();
      }
    }
    case 'rnnoise': {
      const lib = await libs.rnnoise();
      const FRAME = 480;
      const pointer = lib._malloc(FRAME * 4);
      let speech = 0, frames = 0;
      try {
        const channels = j.channels.map((input) => {
          const state = lib._rnnoise_create(0);
          const output = new Float32Array(input.length);
          try {
            // RNNoise's output lags its input by one frame, so one frame more is fed (silence) and the first frame out is dropped.
            for (let at = 0; at < input.length + FRAME; at += FRAME) {
              const frame = new Float32Array(FRAME);
              // RNNoise works on 16-bit sample values.
              for (let i = 0; i < FRAME && at + i < input.length; i++) frame[i] = input[at + i]! * 32768;
              lib.HEAPF32.set(frame, pointer >> 2);
              const voice = lib._rnnoise_process_frame(state, pointer, pointer);
              if (at < input.length) { frames++; if (voice >= 0.5) speech++; }
              const done = lib.HEAPF32.subarray(pointer >> 2, (pointer >> 2) + FRAME);
              for (let i = 0; i < FRAME; i++) {
                const to = at - FRAME + i;
                if (to >= 0 && to < input.length) output[to] = done[i]! / 32768;
              }
            }
          } finally {
            lib._rnnoise_destroy(state);
          }
          return output;
        });
        return { channels, speech: frames ? speech / frames : 0 } as HeavyResults[K];
      } finally {
        lib._free(pointer);
      }
    }
    case 'synth': {
      const [lib, sf] = await Promise.all([libs.spessasynth(), libs.soundfont()]);
      lib.SpessaLog.setLogLevel(false, false, false);
      if (bank?.bytes !== sf) bank = { bytes: sf, parsed: lib.SoundBankLoader.fromArrayBuffer(sf.buffer.slice(sf.byteOffset, sf.byteOffset + sf.byteLength) as ArrayBuffer) };
      let midi: InstanceType<SpessaSynth['BasicMIDI']>;
      try {
        midi = lib.BasicMIDI.fromArrayBuffer(j.midi.slice().buffer as ArrayBuffer);
      } catch (error) {
        throw new JobError(`The MIDI file could not be read: ${(error as Error).message}`);
      }
      const synth = new lib.SpessaSynthProcessor(j.rate, { eventsEnabled: false });
      synth.soundBankManager.addSoundBank(bank.parsed as never, 'main');
      await synth.ready;
      synth.setSystemParameter('autoAllocateVoices', true);
      const sequencer = new lib.SpessaSynthSequencer(synth);
      sequencer.loadNewSongList([midi]);
      sequencer.play();
      const duration = midi.duration;
      const count = Math.ceil(j.rate * (duration + j.tail));
      const left = new Float32Array(count), right = new Float32Array(count);
      let voices = 0;
      // Small blocks: modulators and LFOs update between blocks.
      for (let done = 0; done < count;) {
        sequencer.processTick();
        const n = Math.min(128, count - done);
        synth.process(left, right, done, n);
        voices = Math.max(voices, synth.voiceCount);
        done += n;
      }
      return { channels: [left, right], duration, voices } as HeavyResults[K];
    }
    case 'separate':
    case 'transcribe':
    case 'speak': {
      const { runAudioAi } = await import('../audio-ai/run.ts');
      return runAudioAi(j, { ort: libs.ort, file: libs.vendorFile, progress: libs.progress }) as Promise<HeavyResults[K]>;
    }
  }
}
