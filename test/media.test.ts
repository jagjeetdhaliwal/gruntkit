// The audio and video tools: their worked examples on the system ffmpeg and on
// ffmpeg.wasm (the core the website serves, loaded here in Node), the same probe
// results from both, the loudness meter against FFmpeg's own, and the guards
// that keep caller input away from ffmpeg. Tests that need ffmpeg are skipped,
// not failed, when it is not installed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { silentRuns } from '../src/engines/media/audio.ts';
import { num, parseTime } from '../src/engines/media/core.ts';
import { normalise, probe } from '../src/engines/media/info.ts';
import { decode, loudness, type Pcm } from '../src/engines/media/pcm.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import type { Platform } from '../src/platform.ts';
import { runTool, ToolError, UnsupportedError, type FileData } from '../src/registry.ts';
import { selftest } from '../src/selftest.ts';
import { mediaTools } from '../src/tools/media.ts';
import { wasmMedia } from './media-wasm.ts';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const NO_FFMPEG = hasFfmpeg ? false : 'ffmpeg and ffprobe are not installed (brew install ffmpeg / apt install ffmpeg)';
const platform = await nodePlatform();
// Progress is on, as on the website, so every example below also runs with FFmpeg writing its progress.
const progressSeen: string[] = [];
const wasm = await wasmMedia((text) => progressSeen.push(text));
const NO_WASM = wasm ? false : '@ffmpeg/core is not installed';
const wasmPlatform: Platform = { ...platform, ...(wasm ? { media: wasm } : {}) };

const tool = (id: string) => mediaTools.find((t) => t.id === id)!;
const fixture = (name: string) => fixtures[name]!(platform);
const failures = (results: { ok: boolean; tool: string; index: number; problem?: string }[]) => results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}: ${r.problem}`);

test('without ffmpeg, media tools say how to install it', async () => {
  const saved = [process.env.GRUNTKIT_FFMPEG, process.env.GRUNTKIT_FFPROBE];
  process.env.GRUNTKIT_FFMPEG = process.env.GRUNTKIT_FFPROBE = '/nonexistent/gruntkit-test/ffmpeg';
  try {
    await assert.rejects(runTool(tool('audio-inspector'), { input: await fixture('media-tone') }, platform),
      (error: unknown) => error instanceof UnsupportedError && /brew install ffmpeg/.test(error.message) && /apt install ffmpeg/.test(error.message));
  } finally {
    if (saved[0] === undefined) delete process.env.GRUNTKIT_FFMPEG; else process.env.GRUNTKIT_FFMPEG = saved[0];
    if (saved[1] === undefined) delete process.env.GRUNTKIT_FFPROBE; else process.env.GRUNTKIT_FFPROBE = saved[1];
  }
});

test('every media example passes on the system ffmpeg', { skip: NO_FFMPEG }, async () => {
  assert.deepEqual(failures(await selftest(mediaTools, platform)), []);
});

test('every media example passes on ffmpeg.wasm, as the website runs them', { skip: NO_WASM }, async () => {
  assert.deepEqual(failures(await selftest(mediaTools, wasmPlatform)), []);
  // The page shows how far a long encode has got (it once showed only "Working…" for minutes).
  assert.ok(progressSeen.some((text) => /^Processing( \(step \d+ of \d+\))?: \d+%…$/.test(text)), `no progress reported: ${progressSeen.slice(0, 3).join(' | ')}`);
});

test('ffprobe and ffmpeg.wasm report the same facts', { skip: NO_FFMPEG || NO_WASM }, async () => {
  for (const name of ['media-tone', 'media-stereo', 'media-clip', 'media-gif']) {
    const file = await fixture(name);
    assert.deepEqual(await probe(wasmPlatform, file, true), await probe(platform, file, true), name);
  }
});

test('both decode the same samples from a WAV', { skip: NO_FFMPEG || NO_WASM }, async () => {
  const file = await fixture('media-stereo');
  const a = await decode(platform, file, await probe(platform, file));
  const b = await decode(wasmPlatform, file, await probe(wasmPlatform, file));
  assert.deepEqual(b.channels, a.channels);
});

// BS.1770: a full-scale 997 Hz sine in one channel reads -3.01 LUFS.
const sine48k = (seconds: number, hz: number, amplitude: number) => Float32Array.from({ length: seconds * 48000 }, (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / 48000));

test('the loudness meter reads the BS.1770 reference tone', () => {
  assert.ok(Math.abs(loudness({ rate: 48000, channels: [sine48k(5, 997, 1)] }) - -3.01) < 0.02);
  // Two identical channels add their power: 3 dB louder.
  const stereo: Pcm = { rate: 48000, channels: [sine48k(5, 997, 0.5), sine48k(5, 997, 0.5)] };
  assert.ok(Math.abs(loudness(stereo) - (-3.01 - 6.02 + 3.01)) < 0.02);
  assert.equal(loudness({ rate: 48000, channels: [new Float32Array(48000)] }), -Infinity);
});

test('the loudness meter agrees with FFmpeg ebur128, and normalising hits the target', { skip: NO_FFMPEG }, async () => {
  const ebur128 = (file: FileData) => {
    const out = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-f', 'wav', '-i', 'pipe:0', '-af', 'ebur128', '-f', 'null', '-'], { input: file.bytes, encoding: 'utf8' });
    const integrated = /Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(out.stderr)?.[1];
    assert.ok(integrated, out.stderr.slice(-400));
    return Number(integrated);
  };
  for (const name of ['media-tone', 'media-stereo', 'media-gaps']) {
    const file = await fixture(name);
    const ours = loudness(await decode(platform, file, await probe(platform, file), { rate: 48000 }));
    assert.ok(Math.abs(ours - ebur128(file)) < 0.15, `${name}: ours ${ours}, ebur128 ${ebur128(file)}`);
  }
  const result = await runTool(tool('normalize-audio'), { input: await fixture('media-tone'), mode: 'loudness', target: -23 }, platform);
  assert.ok(Math.abs(ebur128(result.files![0]!) - -23) <= 0.15);
});

test('time codes', () => {
  assert.equal(parseTime('90', 't'), 90);
  assert.equal(parseTime('1:30.5', 't'), 90.5);
  assert.equal(parseTime('0:01:30.25', 't'), 90.25);
  assert.equal(parseTime(' 2 ', 't'), 2);
  for (const bad of ['1:75', '-1', '1e3', 'abc', '1:2:3:4', '1,5']) assert.throws(() => parseTime(bad, 't'), ToolError, bad);
  assert.equal(num(1 / 3), '0.333333');
  assert.equal(num(2), '2');
  assert.equal(num(1e-9), '0');
});

test('silent runs: long pauses and the edges go, with padding kept', () => {
  const rate = 1000;
  const samples = new Float32Array(3000);
  samples.fill(0.5, 500, 1000);
  samples.fill(0.5, 2000, 2500);
  const cuts = silentRuns({ rate, channels: [samples] }, 0.01, 0.5, 0.1);
  assert.deepEqual(cuts, [{ start: 0, end: 400 }, { start: 1100, end: 1900 }, { start: 2600, end: 3000 }]);
  // A 0.3 s pause is shorter than minSilence, so it stays.
  const short = new Float32Array(1300).fill(0.5);
  short.fill(0, 500, 800);
  assert.deepEqual(silentRuns({ rate, channels: [short] }, 0.01, 0.5, 0.1), []);
});

test('caller file names never reach ffmpeg', { skip: NO_FFMPEG }, async () => {
  const tone = await fixture('media-tone');
  for (const name of ['-i evil.wav', '"; rm -rf ~ #.wav', '../../etc/passwd', 'x.wav -f null']) {
    const result = await runTool(tool('audio-inspector'), { input: { ...tone, name } }, platform);
    assert.match(result.text, /pcm_s16le, 16000 Hz/);
  }
});

test('playlists and concat lists are refused, so a file cannot make ffmpeg read others', { skip: NO_FFMPEG }, async () => {
  const text = (name: string, body: string): FileData => ({ name, type: 'text/plain', bytes: new TextEncoder().encode(body) });
  const tone = await fixture('media-tone');
  const hls = text('list.m3u8', '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n/etc/hosts\n#EXT-X-ENDLIST\n');
  const concat = text('list.ffconcat', `ffconcat version 1.0\nfile '/etc/hosts'\n`);
  // ffmpeg's own checks would stop these two too; the demuxer whitelist stops them first, and any like them.
  const blocked = (error: unknown) => error instanceof ToolError && /not on whitelist/.test(error.message);
  for (const file of [hls, concat]) {
    await assert.rejects(runTool(tool('audio-inspector'), { input: file }, platform), blocked, file.name);
    await assert.rejects(runTool(tool('audio-converter'), { input: file }, platform), blocked, file.name);
    if (wasm) await assert.rejects(runTool(tool('audio-inspector'), { input: file }, wasmPlatform), ToolError, file.name);
  }
  // Raw PCM (allowed for the tools' own use) needs options callers cannot pass, so it is not read either.
  await assert.rejects(runTool(tool('audio-inspector'), { input: { ...tone, name: 'x.raw', bytes: tone.bytes.subarray(44) } }, platform), ToolError);
});

test('the probe reads rotation from a display matrix', () => {
  const info = normalise({ format: { format_name: 'mov,mp4', duration: '2.5' }, streams: [{ index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }] }, 10);
  assert.deepEqual([info.video?.rotation, info.video?.displayWidth, info.video?.displayHeight, info.video?.frameRate, info.duration], [90, 1080, 1920, 29.97, 2.5]);
});

/** A 16-bit PCM WAV of the given channels (all the same length), at `rate`. */
function wav16(name: string, rate: number, channels: Float32Array[]): FileData {
  const frames = channels[0]!.length, count = channels.length;
  const view = new DataView(new ArrayBuffer(44 + frames * count * 2));
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i)); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + frames * count * 2, true); ascii(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, count, true); view.setUint32(24, rate, true); view.setUint32(28, rate * count * 2, true);
  view.setUint16(32, count * 2, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, frames * count * 2, true);
  for (let i = 0; i < frames; i++) for (let c = 0; c < count; c++) view.setInt16(44 + (i * count + c) * 2, Math.round(channels[c]![i]! * 32767), true);
  return { name, type: 'audio/wav', bytes: new Uint8Array(view.buffer) };
}
const tone8k = (seconds: number, hz: number) => Float32Array.from({ length: Math.round(seconds * 8000) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / 8000));

test('audio tools: what is reported matches what is written, and odd input is handled', { skip: NO_FFMPEG }, async () => {
  // Six channels to MP3, which holds two: the report says two, as the file has.
  const six = wav16('six.wav', 8000, Array.from({ length: 6 }, (_, c) => tone8k(0.25, 300 + 100 * c)));
  const mp3 = await runTool(tool('audio-converter'), { input: six, format: 'mp3' }, platform);
  assert.equal((await probe(platform, mp3.files![0]!)).audio?.channels, 2);
  assert.equal((mp3.data as Record<string, unknown>).channels, 2);
  assert.match(mp3.text, /mixed down to stereo/);
  await assert.rejects(runTool(tool('audio-converter'), { input: six, format: 'ogg', sampleRate: 44100 }, platform), /cannot be written at 44100 Hz/);
  // One sample keeps its length through a pitch shift (atempo alone returned nothing).
  const one = wav16('one.wav', 8000, [Float32Array.of(0.5)]);
  const pitched = await runTool(tool('audio-pitch'), { input: one, semitones: 3, format: 'wav' }, platform);
  assert.equal((await probe(platform, pitched.files![0]!)).duration, 0.000125);
  // every and at together are refused, not one silently ignored.
  await assert.rejects(runTool(tool('audio-split'), { input: wav16('t.wav', 8000, [tone8k(2, 440)]), every: 1, at: '1' }, platform), /only one of every, at and parts/);
  // Silence is called silence, not too short.
  const quiet = await runTool(tool('audio-spectrogram'), { input: wav16('quiet.wav', 8000, [new Float32Array(4000)]), width: 64, height: 32 }, platform);
  assert.match(quiet.text, /silent/);
  // Noise reduction keeps the input's sample rate (RNNoise itself runs at 48 kHz).
  const cleaned = await runTool(tool('noise-reduction'), { input: wav16('t.wav', 8000, [tone8k(0.5, 440)]), format: 'wav' }, platform);
  assert.equal((await probe(platform, cleaned.files![0]!)).audio?.sampleRate, 8000);
  assert.equal((cleaned.data as Record<string, unknown>).sampleRate, 8000);
});

test('a time inside the last frame gives that frame, for frames and thumbnails', { skip: NO_FFMPEG }, async () => {
  // The GIF has three frames of 0.25 s: 0.6 s is inside the last, which starts at 0.5 s.
  const gif = await fixture('media-gif');
  const frames = await runTool(tool('video-frames'), { input: gif, times: '0.5, 0.6' }, platform);
  assert.deepEqual(frames.files![1]!.bytes, frames.files![0]!.bytes);
  const sheet = await runTool(tool('video-thumbnails'), { input: gif, count: 2, width: 16, gap: 0 }, platform);
  assert.equal((sheet.data as Record<string, unknown>).width, 32);
  // A trim or a split part that starts there holds that frame instead of coming out as sound alone.
  const trimmed = await runTool(tool('video-trim'), { input: gif, start: '0.6' }, platform);
  assert.ok((await probe(platform, trimmed.files![0]!)).video);
  const split = await runTool(tool('video-split'), { input: gif, every: 0.6 }, platform);
  for (const part of split.files!) assert.ok((await probe(platform, part)).video, part.name);
});

test('video-compress-to-size: dropping the sound gives the picture the whole budget, on ffmpeg and ffmpeg.wasm', { skip: NO_FFMPEG }, async () => {
  const clip = await fixtures['media-clip']!(platform);
  const compress = mediaTools.find((t) => t.id === 'video-compress-to-size')!;
  for (const target of wasm ? [platform, wasmPlatform] : [platform]) {
    const result = await runTool(compress, { input: clip, targetMb: 0.05, audioKbps: 0, format: 'webm' }, target);
    const data = result.data as Record<string, unknown>;
    // 50,000 bytes x 8 x 0.95 over 1 s = 380 kbit/s, all of it for the picture.
    assert.equal(data.videoKbps, 380);
    assert.equal(data.audioKbps, 0);
    assert.ok((data.after as number) <= 50_000);
    const info = await probe(target, result.files![0]!);
    assert.equal(info.audio, null);
    assert.equal(info.video?.codec, 'vp8');
  }
  await assert.rejects(runTool(compress, { input: clip, targetMb: 1, audioKbps: 20 }, platform), /audioKbps must be between 32 and 320/);
});

test('subtitle tools name their file after the name given (the opened file), keeping the plain name otherwise', async () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
  const names = async (id: string, args: Record<string, unknown>) => (await runTool(tool(id), args, platform)).files!.map((f) => f.name);
  assert.deepEqual(await names('subtitle-converter', { input: srt, to: 'vtt', name: 'my film é.srt' }), ['my film é.vtt']);
  assert.deepEqual(await names('subtitle-converter', { input: srt, to: 'vtt' }), ['subtitles.vtt']);
  assert.deepEqual(await names('subtitle-shift', { input: srt, shift: '1', name: 'C:\\clips\\ep 1.srt' }), ['ep 1-shifted.srt']);
  assert.deepEqual(await names('srt-to-text', { input: srt, name: 'talk.vtt' }), ['talk.txt']);
  assert.deepEqual(await names('subtitle-merge', { first: srt, second: srt, to: 'srt', name: 'film.en.srt' }), ['film.en-dual.srt']);
});
