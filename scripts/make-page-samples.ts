// Makes the sample files in scripts/page-samples/ (each with ".bin" after its name): the formats a page is named for (/wma-to-mp3, /flv-to-mp4) that
// no sample in src/examples/fixtures.ts is in, and that no encoder running inside Node can write. They are made
// here once, with the project's own tools, and checked in, so every build has the same bytes whatever FFmpeg it
// finds: a file made by FFmpeg at build time would change with the FFmpeg that is installed.
//
//   node scripts/make-page-samples.ts
//
// Each comes from a sample the examples already use: tone.wav (a 440 Hz tone, 1 s) or clip.mp4 (64 x 48, 1 s), cut
// short where the format is a bulky one.
// A format the project's converters write is written by the converter itself; the others by the media runner the
// converters use (src/node/media.ts, FFmpeg), with the arguments below and nothing that names the day or the
// machine (-fflags +bitexact). scripts/page-samples.ts says which page format each file stands for, and checks,
// by its first bytes, that each really is that format before a page shows it.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type FileData } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import { CHECKED_IN, SAMPLES_DIR, sampleIs } from './page-samples.ts';

/** How each checked-in sample is made: by one of the project's converters, or by its media runner with these FFmpeg arguments. */
type Recipe = { from: 'media-tone' | 'media-clip' } & ({ tool: string; args: Record<string, unknown> } | { ffmpeg: string[] });
const EXACT = ['-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact', '-map_metadata', '-1'];
export const RECIPES: Record<string, Recipe> = {
  // The converters, at the lowest rates they offer, so the files stay small.
  'tone.m4a': { from: 'media-tone', tool: 'audio-converter', args: { format: 'm4a', kbps: 32 } },
  'tone.ogg': { from: 'media-tone', tool: 'audio-converter', args: { format: 'ogg', kbps: 16 } },
  'clip.mov': { from: 'media-clip', tool: 'video-converter', args: { format: 'mov' } },
  // The formats the converters read and do not write.
  'tone.opus': { from: 'media-tone', ffmpeg: ['-c:a', 'libopus', '-b:a', '16k', '-f', 'opus'] },
  'tone.aac': { from: 'media-tone', ffmpeg: ['-c:a', 'aac', '-b:a', '32k', '-f', 'adts'] },
  'tone.wma': { from: 'media-tone', ffmpeg: ['-c:a', 'wmav2', '-b:a', '32k', '-f', 'asf'] },
  // A quarter of a second at 8 kHz for the two that store sound without loss: at the tone's own rate and length
  // they would be 16 to 32 kB.
  'tone.flac': { from: 'media-tone', ffmpeg: ['-t', '0.25', '-ar', '8000', '-c:a', 'flac', '-metadata_header_padding', '0', '-f', 'flac'] },
  'tone.aiff': { from: 'media-tone', ffmpeg: ['-t', '0.25', '-ar', '8000', '-c:a', 'pcm_s16be', '-f', 'aiff'] },
  'clip.webm': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c:v', 'libvpx', '-b:v', '40k', '-ac', '1', '-c:a', 'libopus', '-b:a', '16k', '-f', 'webm'] },
  'clip.mkv': { from: 'media-clip', ffmpeg: ['-c', 'copy', '-f', 'matroska'] },
  // Without its sound: an AVI keeps some 4 kB of room for an index for each stream it holds.
  'clip.avi': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c:v', 'mpeg4', '-b:v', '40k', '-an', '-f', 'avi'] },
  'clip.wmv': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c:v', 'wmv2', '-b:v', '40k', '-c:a', 'wmav2', '-b:a', '32k', '-f', 'asf'] },
  'clip.flv': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c:v', 'flv', '-b:v', '40k', '-c:a', 'libmp3lame', '-ar', '22050', '-b:a', '32k', '-f', 'flv'] },
  'clip.3gp': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c:v', 'mpeg4', '-b:v', '40k', '-c:a', 'aac', '-b:a', '16k', '-f', '3gp'] },
  // A camcorder's file: the clip's own H.264 and AAC in a transport stream of 192-byte packets.
  'clip.mts': { from: 'media-clip', ffmpeg: ['-t', '0.5', '-c', 'copy', '-mpegts_m2ts_mode', '1', '-f', 'mpegts'] },
};

if (import.meta.main) {
  const platform = await nodePlatform();
  const media = platform.media;
  if (!media) throw new Error('make-page-samples: FFmpeg is not installed');
  const missing = Object.values(CHECKED_IN).filter((name) => !(name in RECIPES));
  if (missing.length) throw new Error(`make-page-samples: no recipe for ${missing.join(', ')}`);
  mkdirSync(SAMPLES_DIR, { recursive: true });
  for (const old of readdirSync(SAMPLES_DIR)) rmSync(new URL(old, SAMPLES_DIR));
  for (const [name, recipe] of Object.entries(RECIPES)) {
    const source = await fixtures[recipe.from]!(platform);
    let made: FileData | { name: string; bytes: Uint8Array };
    if ('tool' in recipe) {
      const result = await runTool(tools.find((tool) => tool.id === recipe.tool)!, { input: source, ...recipe.args } as never, platform);
      made = result.files![0]!;
    } else {
      made = (await media.run({ inputs: [{ name: source.name, bytes: source.bytes }], commands: [['-i', source.name, ...EXACT, ...recipe.ffmpeg, `out-${name}`]] }))[0]!;
    }
    const format = Object.entries(CHECKED_IN).find(([, file]) => file === name)?.[0];
    if (!format || !sampleIs(format, { name, bytes: made.bytes })) throw new Error(`make-page-samples: ${name} did not come out as ${format ?? 'a format a page needs'}`);
    writeFileSync(new URL(`${name}.bin`, SAMPLES_DIR), made.bytes);
    console.log(`${name}: ${made.bytes.length.toLocaleString('en')} bytes, ${'tool' in recipe ? `by ${recipe.tool}` : 'by the media runner'}`);
  }
}
