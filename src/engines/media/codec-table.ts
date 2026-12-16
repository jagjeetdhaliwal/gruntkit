// What the page of an audio or video converter, compressor or trimmer says it writes: for each output format, the
// codecs and the container, and the default bit rate or quality. Every cell is read from the FFmpeg arguments the
// engine itself passes (audioCodec, encoder), so a page cannot say one codec while the tool writes another; the
// sentence under the table says when the tool copies a stream instead of encoding it, as its code decides.
// test/codec-table.test.ts runs each format through FFmpeg and holds the written file to its row.
import type { PageTable, TablePlan } from '../../registry.ts';

/** The codec each FFmpeg encoder the media tools use writes, as a page names it. */
export const ENCODER_CODEC: Record<string, string> = {
  libx264: 'H.264', libvpx: 'VP8', aac: 'AAC', libopus: 'Opus', libmp3lame: 'MP3', flac: 'FLAC',
  pcm_s16le: 'PCM', pcm_s24le: 'PCM', pcm_f32le: 'PCM (32-bit float)',
};

/** The container of each output format. */
export const CONTAINER: Record<string, string> = {
  mp4: 'MP4', mov: 'QuickTime (MOV)', webm: 'WebM', wav: 'WAV', flac: 'FLAC', mp3: 'MP3', m4a: 'MP4 (M4A)', ogg: 'Ogg',
};

/** The value after a flag in an FFmpeg argument list (`-c:a` gives the audio encoder), if the flag is there. */
export const flag = (args: string[], name: string): string | undefined => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

const codecOf = (encoder: string | undefined): string => {
  const codec = encoder && ENCODER_CODEC[encoder];
  if (!codec) throw new Error(`codec-table: no name for the FFmpeg encoder ${encoder}`);
  return codec;
};
const kbit = (rate: string | undefined) => (rate ? `${rate.replace(/k$/, '')} kbit/s` : '');
const plural = (count: number, one: string, more: string) => (count === 1 ? one : more);

/**
 * An audio tool's table. `formats` are the outputs the page offers; `codec` gives, for one, the arguments the engine
 * passes FFmpeg at the page's defaults and the label the tool gives the result ("MP3 192 kbit/s", "WAV 16-bit"), from
 * which the default is read after `label`, the format's own name.
 */
export function audioCodecTable(formats: readonly string[], codec: (format: string) => { args: string[]; label: string }, label: Record<string, string>, note: string): TablePlan {
  return {
    runs: [], general: true,
    read: (): PageTable => ({
      title: plural(formats.length, 'Codec and container', 'Codecs and containers'),
      head: ['Output', 'Audio codec', 'Container', 'Default'],
      rows: formats.map((format) => {
        const made = codec(format);
        return [`.${format}`, codecOf(flag(made.args, '-c:a')), CONTAINER[format]!, made.label.slice(label[format]!.length).trim()];
      }),
      note,
    }),
  };
}

/**
 * A video tool's table: for each output format the page offers, the video and audio codecs and the default quality,
 * read from the arguments the engine passes FFmpeg at the page's defaults (`encoder`).
 */
export function videoCodecTable(formats: readonly string[], encoder: (format: string) => string[], note: string): TablePlan {
  return {
    runs: [], general: true,
    read: (): PageTable => ({
      title: plural(formats.length, 'Codecs and container', 'Codecs and containers'),
      head: ['Output', 'Video codec', 'Audio codec', 'Container', 'Default quality'],
      rows: formats.map((format) => {
        const args = encoder(format);
        const crf = flag(args, '-crf');
        const audio = flag(args, '-c:a');
        return [
          `.${format}`, codecOf(flag(args, '-c:v')), audio ? `${codecOf(audio)} ${kbit(flag(args, '-b:a'))}` : 'none', CONTAINER[format]!,
          crf ? `CRF ${crf}` : 'a bit rate set from the target size',
        ];
      }),
      note,
    }),
  };
}

/** "MP3, AAC or Opus": a list as a sentence writes it. */
export const listed = (items: string[], last = 'and'): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}` : items[0] ?? '');
