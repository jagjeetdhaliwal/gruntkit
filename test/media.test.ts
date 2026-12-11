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
const wasm = await wasmMedia();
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
