// The codec tables on the pages of the audio and video converters, compressors and trimmers (codec-table.ts), held
// to what the tools write. Each table is made as the build makes it; then the page's tool is run on a sample for
// every row, and the file FFmpeg wrote is probed: its codecs and its container must be the ones the row names. The
// sentence on stream copy is held to the runs that copy and those that do not. Skipped without ffmpeg.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { probe } from '../src/engines/media/info.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type Args, type FileData, type PageTable, type TablePlan, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

const NO_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0 ? false : 'ffmpeg and ffprobe are not installed';
const platform = await nodePlatform();
const tool = (id: string) => tools.find((each) => each.id === id)!;
const fixture = (name: string) => fixtures[name]!(platform);

/** How FFmpeg names each codec and container a page names. */
const PROBED_CODEC: Record<string, string> = { 'H.264': 'h264', VP8: 'vp8', AAC: 'aac', Opus: 'opus', MP3: 'mp3', FLAC: 'flac', PCM: 'pcm_s16le' };
const PROBED_CONTAINER: Record<string, string> = { MP4: 'mp4', 'QuickTime (MOV)': 'mov', WebM: 'webm', WAV: 'wav', FLAC: 'flac', MP3: 'mp3', 'MP4 (M4A)': 'm4a', Ogg: 'ogg' };

/** Every page whose tool shows a codec table, with the table. (Some engines' tables answer later: all are awaited.) */
const listed = [
  ...tools.map((each) => ({ id: each.id, tool: each, fixed: { ...each.preset } as Args })),
  ...aliases.filter((alias) => !alias.app).flatMap((alias) => {
    const target = tools.find((each) => each.id === alias.target);
    return target ? [{ id: alias.id, tool: target, fixed: { ...alias.preset, ...target.preset } as Args }] : [];
  }),
];
const planned = await Promise.all(listed.map(async (page) => ({ ...page, plans: (await page.tool.engine.tables?.(page.fixed)) ?? [] })));
const pages = planned.flatMap(({ id, tool: of, fixed, plans }) => plans
  // A codec table is read from the engine's arguments for FFmpeg, with no run of its own.
  .filter((plan) => plan.runs.length === 0)
  .map((plan) => plan.read([], []))
  .filter((table) => /^Codecs? and containers?$/.test(table.title))
  .map((table) => ({ id, tool: of, fixed, table })));

test('the converters, compressors and trimmers each show a codec table', () => {
  const shown = new Set(pages.map((page) => page.tool.id));
  assert.deepEqual([...shown].sort(), ['audio-converter', 'audio-fade', 'audio-trimmer', 'audio-volume', 'extract-audio', 'video-compress', 'video-compress-to-size', 'video-converter', 'video-trim']);
  // A page that fixes the format shows that format's row alone.
  const row = (id: string) => pages.find((page) => page.id === id)!.table.rows;
  assert.deepEqual(row('wav-to-mp3'), [['.mp3', 'MP3', 'MP3', '192 kbit/s']]);
  assert.deepEqual(row('compress-audio'), [['.mp3', 'MP3', 'MP3', '96 kbit/s']]);
  assert.deepEqual(row('mp4-to-webm'), [['.webm', 'VP8', 'Opus 128 kbit/s', 'WebM', 'CRF 10']]);
  assert.deepEqual(row('video-compress').map((cells) => cells.at(-1)), ['CRF 28', 'CRF 28']);
});

/** The file a run of a page's tool writes in a format, made once. */
const made = new Map<string, Promise<{ file: FileData; data: Record<string, unknown> }>>();
function write(of: Tool, format: string, extra: Args = {}) {
  const key = `${of.id} ${format} ${JSON.stringify(extra)}`;
  if (!made.has(key)) {
    made.set(key, (async () => {
      const video = of.id.startsWith('video-');
      const input = await fixture(video ? 'media-clip' : 'media-tone');
      // A target the sample is already under gives it back as it is, so the size tool is asked for a smaller picture.
      const size = of.id === 'video-compress-to-size' ? { ...(extra.service || extra.targetMb ? {} : { targetMb: 1 }), maxSide: 16 } : {};
      const result = await runTool(of, { input, format, ...size, ...extra }, platform);
      return { file: result.files![0]!, data: result.data as Record<string, unknown> };
    })());
  }
  return made.get(key)!;
}

test('each row names the codecs and the container of the file the tool writes', { skip: NO_FFMPEG }, async () => {
  for (const { id, tool: of, fixed, table } of pages) {
    const video = table.head.includes('Video codec');
    for (const row of table.rows) {
      const format = row[0]!.slice(1);
      const extra = Object.fromEntries(Object.entries(fixed).filter(([key]) => key in of.params && key !== 'format'));
      const { file } = await write(of, format, extra);
      const info = await probe(platform, file);
      const [codec, container] = video ? [row[1]!, row[3]!] : [row[1]!, row[2]!];
      assert.ok(info.container.split(',').includes(PROBED_CONTAINER[container]!), `/${id}: .${format} is ${container}, and FFmpeg reads ${info.container}`);
      if (video) {
        assert.equal(info.video?.codec, PROBED_CODEC[codec], `/${id}: .${format} video`);
        assert.equal(info.audio?.codec, PROBED_CODEC[row[2]!.split(' ')[0]!], `/${id}: .${format} audio`);
      } else {
        assert.equal(info.audio?.codec, PROBED_CODEC[codec], `/${id}: .${format} audio`);
      }
    }
  }
});

test('the tools copy a stream exactly where their pages say', { skip: NO_FFMPEG }, async () => {
  const clip = await fixture('media-clip');
  const mp3 = await fixture('media-mp3');
  const copied = async (id: string, args: Args) => (await runTool(tool(id), args, platform)).data as Record<string, unknown>;
  // H.264 and AAC in an .mp4 go into MP4 and MOV as they are, unless a CRF is set; nothing goes into WebM as it is.
  assert.equal((await copied('video-converter', { input: clip, format: 'mp4' })).copied, true);
  assert.equal((await copied('video-converter', { input: clip, format: 'mov' })).copied, true);
  assert.equal((await copied('video-converter', { input: clip, format: 'mp4', crf: 23 })).copied, false);
  assert.equal((await copied('video-converter', { input: clip, format: 'webm' })).copied, false);
  // An MP3 of 32 kbit/s, below the 192 asked for, goes to .mp3 as it is; not with another sample rate, nor to .ogg.
  assert.equal((await copied('audio-converter', { input: mp3, format: 'mp3' })).copied, true);
  assert.equal((await copied('audio-converter', { input: mp3, format: 'mp3', sampleRate: 22050 })).copied, false);
  assert.equal((await copied('audio-converter', { input: mp3, format: 'ogg' })).copied, false);
  // The trimmers and the compressor write new streams even when nothing is cut.
  const sameBytes = (a: FileData, b: FileData) => a.bytes.length === b.bytes.length && a.bytes.every((byte, at) => byte === b.bytes[at]);
  assert.ok(!sameBytes((await runTool(tool('audio-trimmer'), { input: mp3, format: 'mp3' }, platform)).files![0]!, mp3));
  assert.ok(!sameBytes((await runTool(tool('video-trim'), { input: clip, format: 'mp4' }, platform)).files![0]!, clip));
  assert.ok(!sameBytes((await runTool(tool('video-compress'), { input: clip, format: 'mp4' }, platform)).files![0]!, clip));
  // The size tool gives back a file already under the target, in the format asked for.
  assert.equal((await copied('video-compress-to-size', { input: clip, format: 'mp4', targetMb: 1 })).unchanged, true);
  const notes = (id: string) => pages.filter((page) => page.tool.id === id).map((page) => page.table.note!);
  assert.match(notes('video-converter')[0]!, /^Stream copy: going to MP4 or MOV from a \.mp4, \.mov, \.m4v or \.mkv file/);
  assert.match(notes('audio-converter')[0]!, /^Stream copy: an input already in the output's codec \(MP3 for \.mp3, AAC for \.m4a, Opus for \.ogg\)/);
  for (const id of ['audio-trimmer', 'video-trim', 'video-compress', 'video-compress-to-size']) for (const note of notes(id)) assert.match(note, /no stream is copied as it is/);
});

test('a table reads its cells from the arguments the engine gives FFmpeg', () => {
  // A media engine plans its tables at once (no promise), so they can be read here without waiting.
  const table = (id: string, fixed: Args = {}): PageTable => (tool(id).engine.tables!({ ...fixed, ...tool(id).preset }) as TablePlan[]).map((plan) => plan.read([], [])).find((each) => each.title.startsWith('Codec'))!;
  // The defaults the tools' descriptions give: CRF 23 and AAC 128 for MP4, CRF 10 and Opus for WebM; MP3 192, AAC 160, Opus 128.
  assert.deepEqual(table('video-converter').rows, [
    ['.mp4', 'H.264', 'AAC 128 kbit/s', 'MP4', 'CRF 23'],
    ['.webm', 'VP8', 'Opus 128 kbit/s', 'WebM', 'CRF 10'],
    ['.mov', 'H.264', 'AAC 128 kbit/s', 'QuickTime (MOV)', 'CRF 23'],
  ]);
  assert.deepEqual(table('audio-converter').rows.map((row) => row.at(-1)), ['16-bit', '16-bit', '192 kbit/s', '160 kbit/s', '128 kbit/s']);
  assert.deepEqual(table('audio-converter', { format: 'wav', bitDepth: '24' }).rows, [['.wav', 'PCM', 'WAV', '24-bit']]);
  assert.deepEqual(table('video-compress', { crf: 30, audioKbps: 64 }).rows[0], ['.mp4', 'H.264', 'AAC 64 kbit/s', 'MP4', 'CRF 30']);
});
