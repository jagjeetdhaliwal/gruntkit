import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';
import type { FileData } from '../registry.ts';

// Audio fixtures are synthesised here as 16-bit WAV at 16 kHz; the video and GIF
// were made once with FFmpeg (commands below) and are embedded as Base64.
// Results are checked by probing and measuring the output files (see
// engines/media/measure.ts), with tolerances stated per example.

const RATE = 16000;

function wav(name: string, channels: number[][]): FileData {
  const count = channels.length;
  const frames = channels[0]!.length;
  const bytes = new Uint8Array(44 + frames * count * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * count * 2, true); view.setUint16(32, count * 2, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, frames * count * 2, true);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) view.setInt16(44 + (i * count + c) * 2, Math.round(Math.max(-1, Math.min(1, channels[c]![i]!)) * 32767), true);
  }
  return { name, type: 'audio/wav', bytes };
}

const sine = (seconds: number, hz: number, amplitude: number) => Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / RATE));
const silence = (seconds: number) => new Array<number>(Math.round(seconds * RATE)).fill(0);

function base64(text: string): Uint8Array {
  const bin = atob(text);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

// 1 s, 64 x 48, 10 fps H.264 test pattern with a 440 Hz AAC tone, 16 kHz mono:
// ffmpeg -f lavfi -i testsrc=size=64x48:rate=10:duration=1 -f lavfi -i sine=frequency=440:sample_rate=16000:duration=1
//   -c:v libx264 -profile:v baseline -preset veryslow -crf 32 -pix_fmt yuv420p -g 10 -c:a aac -b:a 24k -ac 1
//   -map_metadata -1 -fflags +bitexact -movflags +faststart clip.mp4
const CLIP = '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'
  + 'VrVBAAGrVDVqrqrVANWrVXVq1atWrVq1Q1aoAADVq1atWr82rVXPNOHAAAACcQYF//9t3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBi'
  + 'MzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAt'
  + 'IG9wdGlvbnM6IGNhYmFjPTAgcmVmPTE2IGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMzEgbWU9dW1oIHN1Ym1lPTEwIHBzeT0xIHBzeV9yZD0xLjAw'
  + 'OjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MjQgY2hyb21hX21lPTEgdHJlbGxpcz0yIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNr'
  + 'aXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGlu'
  + 'dGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0xMCBrZXlpbnRfbWluPTEg'
  + 'c2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD0xMCByYz1jcmYgbWJ0cmVlPTEgY3JmPTMyLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFw'
  + 'bWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAHBZYiCE/8n9i+KAAb8UADAIam04Acg/DeLhcAJTsRMoKU+uYwcHpvABwgv8EAA'
  + 'ZAilwIqG5j1nv+QAfhRVlPQxkoDAqkpEkgxIIAAYAAEAXljv//4ZBgCQOAATAYAwCu//v8DD99/b97YYcRQOAAWAAECTgwAgACBvBwADx/nhBYac4CesXRXw'
  + 'zwGQCCgAfwCL123wdvJmJHfV7wmVeoZX39HhBRQAQIAAuCuACgCnhOY9f8AF7RsNpXBzPz8Hoj+Af/giwDIl+mHfw50FqZ7U/5//YI0AVbu5xGYYdujDxZco'
  + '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'
  + 'UJRaacAwBFmg9mn3WklV708VlAaKXdWC5VM5IVICXurEQqnACxjSKJhMEWVwAPI1mNYmO9jKoS8rf/19//x/DTp2gBy6FPXmoc8QOzs7PNJNJNhNJNJNqmkm'
  + 'qQAiVvOmd+glhJM6fbRwmkmkmkmkmBnYdYs7YaHZ6djO1bQ5hjoBzSNOCu6wFBQUCA2h14aEjTgZwNwrdtFYhAZBQYSKDX2DftF84vAXuDaHVQAa8BIBViuv'
  + 'DhhphuAFBYICBW8Mg1QzgY7Re0Ngc5+ePGZiiRQ7qgWKJHuBVKAYlyqRVOARebPQPDOYO+Bcjy2Ei+kX9xwAAAAvQZqIgHcT5zP9NNtv4XLu8+d1ttMm/L/9'
  + 'B94rrWj6SXC/bk34X5uLqL/6ZjJ9r+AA5DWY1igawNCjMihbm6n/9Pn/+PjWWBWjBHiOsShtoChoKDas8s+c8s8uXTLp1dJgBzz+qsmPosPAx7SfiT+JuZPY'
  + 'T3resa3E8OQ3ArgHgOPMVzD0BygffyGZFAgVIvpF/aHCR84HMOIcfxg46G7PFeGcwgqnFpkGUg74TiuHrp+ifkEF4KO9B9slhGhfwDAdYYgdfAXwFYHPiHiH'
  + 'aHMAUKJ91cLmMOYkaSQPFZSiRdOAEjGyFRMC5HPpFWKwHtOAARg1rW00YwUYfmfreeLqXIkiSJJzIiJDocWSBI/G/edV2B6x65VGH/c+L43sD1jvCNNF/p/2'
  + '+S/bCAyxRhrclv5UgW998aafJqL7XvD/gQGDijdf9PmuN5E2J4y3eXqos8fGq7y5JZnmN2WSLnmN2WSWZ5jdlklmeY3ZTpZnmN2U6WZyjdlOlmco3ZTpZnKN'
  + '2U6WZyvdlOFmcr3ZTnZnKV2U52ZyldlOdmaldlOdmcpXZTnZnKV2U52ZyldlOeecpZZTnnmpB9IAoh6wCiH0gCiH0gCiH0gCiH0gCiH2AFEPpAFEPpAFEPpA'
  + 'FEPpAFofSAKIfSALQ+kAUQ+wAtD6QBGHwAFofYAWh8ABaHwAFofAARh8ABGHwAEYfAARh8AAPD4ACMPgAIw+AAj0fAARh8ABGHwGIw8QYHn4DA8PgMRnxBge'
  + 'fPPOWMsoPPNSyug881jLKDzzWOrKOAAAAB9BmpiQJcT4JuTuz37/nii/bk34Z7a++2rNj+CLqvmAAR41rXDikiqz5641fq5e+JEmScyItISCClfWfXapw77d'
  + '9mx1nn9L+10Lnr8F+20Nnn9L/F2Dnr/V/5cSgO4f7pEZiM2URhru0dW+nf5vtUfdI/rfmY939+C+Kj6jtcV6lVYz9HJqXqWVVPs1OK9Syqp9FlkyTU47NTNN'
  + 'Sqpx2amaalVTjs1M0zVVOGzUzQNVU4bNTNA1VFHRZJMk0UNFkkCTRQ0WSVJNFL94fhv3h+G/eH4b94fhv3h+De5fDfuXwb3L4N7l8G95viD3m+IPeb4g95vi'
  + 'D3m+IPeb4g95viD3m+IPeb4g95viD3m+IPeb4T7n+E+5/hPuf4T7v/Dvu/8O+7/w77v/Dvu/8O+7/w77v/Dvu/8O+7/w77v/Dvu/8O+7/w77v5ndD+Z3Q/md'
  + '0P5ndD+Z3Q/mz6MmbPoyZs+jJmz6MmbPoyc=';

// 32 x 24, 3 frames at 4 fps, 16 colours:
// ffmpeg -f lavfi -i testsrc=size=32x24:rate=4:duration=0.75 -vf "split[a][b];[a]palettegen=max_colors=16[p];[b][p]paletteuse=dither=none" -loop 0 anim.gif
const GIF = 'R0lGODlhIAAYAPf/MQAAAAAA/wDP/wD/AAD/awD//1M1/97CY+z/APQ4qfsS//8AAP8vGf/oAP//////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////'
  + '/////////////////////////////////////////////////////////////////////////////wD/ACH/C05FVFNDQVBFMi4wAwEAAAAh+QQEGQAfACwA'
  + 'AAAAIAAYAAAI/wABCASwoOCCAQoSBlgYAIFDBAMiDihAsYCDiw4GEjSYUCHDhxAlLqiIMeNAgwU6KmDY8KHEAQUpltQYM2VHliBfopx5sqJKnC5FGuQpsKJN'
  + 'jwtzCi0IAKNGoz8/Bo1ocEHTiwMdQL0p1aFOgwKxht2KtKXXpVavZiW7smtIqmDVjvXJNelUmHHFNmUL9CxcpnL30i2r9G9avVoHt7XrFy9gxHzdfn1sUjDF'
  + 'qIzfOj5cOfHlumY1Vw3bOXLmyZwXMGBw4ECDxgMIEKAoQIABhgYMdEyQwODq1q81x55doPbthbl39y742zVs2bRt49adkLdv1s6FQy8uHTl1BdbTChFEiTn0'
  + 'V5lOT3IEXRgmSYwBAQAh+QQFGQD/ACwAABIAHgAEAAAITgAZ/DvQAAGCAQP+KSRA4F+BfwL+GQig0MA/BQoT/FsgkKBBhAr/MXQIUSJFiRczbuxY8GDChQ0f'
  + 'RpxYMeU/jRwHtgQJk+TMkxYx3twYEAAh+QQFGQD/ACwBABIAHwAEAAAIUAAPNEDwb8C/g/8I/CtQQIAAAwYC/IP4T8G/BAn+LfjHgIFAggYRKmToEKJEihYx'
  + 'auTocWBBhAkXNnwYcaKBihczbuz48aVImSVrosy5smNAADs=';

/** 440 Hz at half scale (-6.02 dBFS), mono, 1 s. */
addFixture('media-tone', async () => wav('tone.wav', [sine(1, 440, 0.5)]));
/** Left 440 Hz at 0.5, right 660 Hz at 0.25, 1 s. */
addFixture('media-stereo', async () => wav('stereo.wav', [sine(1, 440, 0.5), sine(1, 660, 0.25)]));
/** 0.25 s silence, 0.5 s tone, 1 s silence, 0.5 s tone, 0.25 s silence: 2.5 s. */
addFixture('media-gaps', async () => wav('gaps.wav', [[...silence(0.25), ...sine(0.5, 440, 0.5), ...silence(1), ...sine(0.5, 440, 0.5), ...silence(0.25)]]));
/** A straight line from -0.5 up to +0.5 over 0.5 s, so the first and last samples tell the direction. */
addFixture('media-ramp', async () => wav('ramp.wav', [Array.from({ length: RATE / 2 }, (_, i) => -0.5 + i / (RATE / 2 - 1))]));
addFixture('media-clip', async () => ({ name: 'clip.mp4', type: 'video/mp4', bytes: base64(CLIP) }));
addFixture('media-gif', async () => ({ name: 'anim.gif', type: 'image/gif', bytes: base64(GIF) }));

const tone = { fixture: 'media-tone' };
const stereo = { fixture: 'media-stereo' };
const clip = { fixture: 'media-clip' };

const wavOut = (media: object, audio?: object) => ({ files: { count: 1, type: 'audio/wav', media: { container: 'wav', ...media }, ...(audio ? { audio } : {}) } });
const A440 = { hz: 440, tolerance: 3 };
const mp4Out = (media: object) => ({ files: { count: 1, type: 'video/mp4', media: { container: 'mp4', videoCodec: 'h264', ...media } } });
const SINE = 'tone is 0.5 * sin(2 pi 440 t): peak 20 log10(0.5) = -6.02 dBFS';

export const mediaExamples: Examples = {
  'audio-inspector': [
    { args: { input: tone }, expect: { data: { container: 'wav', duration: 1, audio: { codec: 'pcm_s16le', sampleRate: 16000, channels: 1, bitRate: 256000 }, video: null }, matches: '^tone\\.wav: .+, 1 s \\(0:01\\.000\\), 256\\.4 kbit/s, 31\\.3 kB\\nAudio: pcm_s16le, 16000 Hz, 1 channel \\(mono\\), s16, 256 kbit/s$' }, source: '16000 samples/s x 16 bits = 256 kbit/s of samples; 32044 bytes over 1 s is 256.4 kbit/s with the header' },
    { title: 'the soundtrack of a video', args: { input: clip }, expect: { data: { audio: { codec: 'aac', sampleRate: 16000, channels: 1 } } } },
  ],
  'video-inspector': [
    { args: { input: clip }, expect: { data: { duration: 1, video: { codec: 'h264', width: 64, height: 48, rotation: 0, displayWidth: 64, displayHeight: 48, frameRate: 10, frames: 10, pixelFormat: 'yuv420p' }, audio: { codec: 'aac', sampleRate: 16000, channels: 1 } }, contains: ['Video: h264 (Constrained Baseline), 64 x 48, 10 fps, yuv420p'] } },
    { title: 'frames counted by decoding', args: { input: { fixture: 'media-gif' }, countFrames: true }, expect: { data: { video: { codec: 'gif', width: 32, height: 24, frames: 3 } } } },
    { title: 'a WAV has no video', args: { input: tone }, expect: { error: 'has no video stream' } },
  ],
  'audio-waveform': [
    { args: { input: stereo, width: 300, height: 80, splitChannels: true }, expect: { files: { count: 1, type: 'image/png', media: { width: 300, height: 80 } }, data: { name: 'stereo-waveform.png', width: 300, height: 80 } } },
    { title: 'colours are #rrggbb only', args: { input: tone, color: 'red' }, expect: { error: 'color must be #rrggbb' } },
  ],
  'audio-spectrogram': [
    { args: { input: tone, width: 256, height: 128 }, expect: { files: { count: 1, type: 'image/png', media: { width: 256, height: 128 } }, matches: 'Dominant frequency: (439\\.[5-9]|440(\\.[0-5])?) Hz \\(A4\\)' }, source: 'the fixture is a 440 Hz sine' },
    { title: 'the louder of two tones wins', args: { input: stereo, width: 128, height: 64 }, expect: { matches: 'Dominant frequency: (439\\.[5-9]|440(\\.[0-5])?) Hz' } },
  ],
  'audio-trimmer': [
    { args: { input: tone, start: '0.25', end: '0.75' }, expect: { ...wavOut({ duration: [0.4999, 0.5001], sampleRate: 16000, channels: 1 }, { dominantHz: [A440] }), data: { name: 'tone-edited.wav', start: 0.25, end: 0.75, duration: 0.5 } }, source: '0.5 s at 16 kHz is exactly 8000 samples' },
    { title: 'time codes, MP3 out', args: { input: tone, start: '0:00.5', format: 'mp3', kbps: 64 }, expect: { files: { count: 1, type: 'audio/mpeg', media: { audioCodec: 'mp3', duration: [0.45, 0.6] } }, data: { name: 'tone-edited.mp3', start: 0.5, end: 1 } } },
    { title: 'end before start is an error', args: { input: tone, start: '0.8', end: '0.2' }, expect: { error: 'must be after start' } },
  ],
  'extract-audio': [
    { args: { input: clip }, expect: { ...wavOut({ sampleRate: 16000, channels: 1, duration: [0.95, 1.05] }, { dominantHz: [A440] }), data: { name: 'clip-edited.wav' } }, source: 'the clip carries a 440 Hz tone' },
    { title: 'as FLAC', args: { input: clip, format: 'flac' }, expect: { files: { count: 1, type: 'audio/flac', media: { audioCodec: 'flac', video: false } } } },
  ],
  'audio-volume': [
    { args: { input: tone, volumeDb: -6 }, expect: wavOut({ duration: [0.9999, 1.0001] }, { peakDb: [-12.1, -11.95] }), source: `${SINE}; -6 dB more gives -12.02` },
    { title: 'out of range', args: { input: tone, volumeDb: 80 }, expect: { error: 'volumeDb must be between -60 and 40' } },
  ],
  'audio-fade': [
    { args: { input: tone, fadeIn: 0.2, fadeOut: 0.2 }, expect: wavOut({ duration: [0.9999, 1.0001] }, { first: [-0.001, 0.001], last: [-0.01, 0.01], peakDb: [-6.1, -6] }), source: 'fades start and end at silence; the middle keeps the -6.02 dBFS peak' },
    { title: 'fades longer than the audio', args: { input: tone, fadeIn: 0.6, fadeOut: 0.6 }, expect: { error: 'longer than' } },
  ],
  'normalize-audio': [
    { args: { input: tone }, expect: { ...wavOut({}, { peakDb: [-1.01, -0.98] }), data: { mode: 'peak', target: -1, gainDb: 5.02, peakBefore: -6.02 } }, source: `${SINE}; 16-bit rounding moves the result by < 0.001 dB` },
    { title: 'loudness to -20 LUFS', args: { input: tone, mode: 'loudness', target: -20 }, expect: { ...wavOut({}, { loudness: [-20.05, -19.95] }), data: { mode: 'loudness', target: -20, loudnessAfter: -20 } }, source: 'measured with the BS.1770 meter; test/media.test.ts checks it against FFmpeg ebur128' },
  ],
  'remove-silence': [
    { args: { input: { fixture: 'media-gaps' } }, expect: { ...wavOut({ duration: [1.395, 1.405] }), data: { before: 2.5, removed: 1.1, after: 1.4 } }, source: '0.15 s of the 0.25 s start, 0.8 s of the 1 s gap and 0.15 s of the 0.25 s end go, keeping 0.1 s beside the sound' },
    { title: 'nothing to cut', args: { input: tone }, expect: { ...wavOut({ duration: [0.9999, 1.0001] }), contains: ['No silence long enough to cut'] } },
  ],
  'audio-speed': [
    { args: { input: tone, speed: 2 }, expect: { ...wavOut({ duration: [0.49, 0.51], sampleRate: 16000 }, { dominantHz: [{ hz: 880, tolerance: 4 }] }), data: { speed: 2 } }, source: 'twice the speed: half as long, an octave up' },
  ],
  'audio-tempo': [
    { args: { input: tone, tempo: 2 }, expect: wavOut({ duration: [0.47, 0.53] }, { dominantHz: [A440] }), source: 'tempo changes, pitch stays at 440 Hz' },
    { title: 'slower', args: { input: tone, tempo: 0.5 }, expect: wavOut({ duration: [1.95, 2.05] }, { dominantHz: [A440] }) },
  ],
  'audio-pitch': [
    { args: { input: tone, semitones: 12 }, expect: { ...wavOut({ duration: [0.95, 1.05] }, { dominantHz: [{ hz: 880, tolerance: 4 }] }), data: { ratio: 2 } }, source: '12 semitones is one octave: 440 Hz becomes 880 Hz' },
    { title: 'down a fifth', args: { input: tone, semitones: -7 }, expect: wavOut({ duration: [0.95, 1.05] }, { dominantHz: [{ hz: 293.66, tolerance: 3 }] }), source: '440 x 2^(-7/12) = 293.66 Hz' },
  ],
  'reverse-audio': [
    { args: { input: { fixture: 'media-ramp' } }, expect: wavOut({ duration: [0.4999, 0.5001] }, { first: [0.499, 0.501], last: [-0.501, -0.499] }), source: 'the ramp runs from -0.5 to +0.5, so reversed it starts at +0.5' },
  ],
  'stereo-to-mono': [
    { args: { input: stereo }, expect: { ...wavOut({ channels: 1 }, { peakDb: [-9.0, -8.9] }), data: { mode: 'mono', channels: 1 } }, source: '(L + R) / 2 is 0.25 sin(a) + 0.125 sin(1.5 a), whose largest value is 0.3572 (-8.94 dBFS)' },
    { title: 'keep the right channel', args: { input: stereo, mode: 'right' }, expect: wavOut({ channels: 1 }, { dominantHz: [{ hz: 660, tolerance: 3 }], peakDb: [-12.1, -11.95] }), source: 'the right channel is 660 Hz at 0.25 (-12.04 dBFS)' },
    { title: 'swap', args: { input: stereo, mode: 'swap' }, expect: wavOut({ channels: 2 }, { dominantHz: [{ hz: 660, tolerance: 3, channel: 0 }, { hz: 440, tolerance: 3, channel: 1 }] }) },
    { title: 'mono to stereo', args: { input: tone, mode: 'stereo' }, expect: wavOut({ channels: 2 }, { dominantHz: [{ hz: 440, tolerance: 3, channel: 1 }] }) },
    { title: 'a mono file is already mono', args: { input: tone }, expect: { error: 'already mono' } },
  ],
  'audio-converter': [
    { args: { input: tone, format: 'mp3', kbps: 128 }, expect: { files: { count: 1, type: 'audio/mpeg', media: { audioCodec: 'mp3', sampleRate: 16000, channels: 1, duration: [0.95, 1.1] } }, data: { name: 'tone-converted.mp3' } } },
    { title: '24-bit FLAC at 44.1 kHz', args: { input: tone, format: 'flac', bitDepth: '24', sampleRate: 44100 }, expect: { files: { count: 1, type: 'audio/flac', media: { audioCodec: 'flac', sampleRate: 44100, duration: [0.999, 1.001] } } } },
    { title: 'Ogg Opus (always 48 kHz)', args: { input: stereo, format: 'ogg' }, expect: { files: { count: 1, type: 'audio/ogg', media: { audioCodec: 'opus', channels: 2, duration: [0.95, 1.1] } } } },
    { title: 'M4A, mono', args: { input: stereo, format: 'm4a', channels: '1' }, expect: { files: { count: 1, type: 'audio/mp4', media: { audioCodec: 'aac', channels: 1 } } } },
    { title: 'video soundtrack to 32-bit float WAV', args: { input: clip, bitDepth: '32f' }, expect: { files: { count: 1, type: 'audio/wav', media: { audioCodec: 'pcm_f32le', video: false } } } },
    { title: 'odd sample rates are refused', args: { input: tone, sampleRate: 12345 }, expect: { error: 'sampleRate must be 0 or one of' } },
  ],
  'audio-joiner': [
    { title: 'with half a second between', args: { inputs: [tone, stereo], gap: 0.5 }, expect: { ...wavOut({ duration: [2.499, 2.501], channels: 2, sampleRate: 16000 }), data: { files: 2, channels: 2 } }, source: '1 s + 0.5 s + 1 s' },
    { title: 'crossfaded', args: { inputs: [tone, tone], crossfade: 0.25 }, expect: wavOut({ duration: [1.749, 1.751], channels: 1 }, { dominantHz: [A440] }), source: '1 s + 1 s - 0.25 s overlap' },
    { title: 'one file is not a join', args: { inputs: [tone] }, expect: { error: 'between 2 and 50 files' } },
  ],
  'video-trim': [
    { args: { input: clip, start: '0.2', end: '0.7' }, expect: { ...mp4Out({ width: 64, height: 48, frames: 5, duration: [0.45, 0.6], audioCodec: 'aac' }), data: { name: 'clip-trimmed.mp4', start: 0.2, end: 0.7 } }, source: '0.5 s at 10 fps is 5 frames' },
    { title: 'as WebM', args: { input: clip, end: '0.5', format: 'webm' }, expect: { files: { count: 1, type: 'video/webm', media: { container: 'webm', videoCodec: 'vp8', audioCodec: 'opus', frames: 5 } } } },
  ],
  'video-crop': [
    { args: { input: clip }, expect: { ...mp4Out({ width: 48, height: 48, frames: 10 }), data: { width: 48, height: 48, x: 8, y: 0 } }, source: 'largest square in 64 x 48, centred' },
    { title: '9:16 from the left', args: { input: clip, aspect: '9:16', position: 'start' }, expect: { ...mp4Out({ width: 28, height: 48 }), data: { x: 0 } }, source: '48 x 9 / 16 = 27, made even: 28' },
    { title: 'an exact rectangle', args: { input: clip, aspect: 'custom', rect: '8,8,32,16' }, expect: mp4Out({ width: 32, height: 16 }) },
    { title: 'outside the picture', args: { input: clip, aspect: 'custom', rect: '40,0,32,16' }, expect: { error: 'goes outside' } },
  ],
  'video-compress': [
    { args: { input: clip, maxSide: 32 }, expect: { ...mp4Out({ width: 32, height: 24, frames: 10 }), data: { width: 32, height: 24 } } },
  ],
  'video-compress-to-size': [
    { title: 'a 1 s clip under 0.05 MB', args: { input: clip, targetMb: 0.05 },
      expect: { ...mp4Out({ width: 64, height: 48, frames: 10, audioCodec: 'aac' }), data: { name: 'clip-0.05mb.mp4', targetBytes: 50000, fits: true, audioKbps: 96, videoKbps: 284, width: 64, height: 48 } },
      source: '50,000 bytes x 8 x 0.95 over 1 s is 380 kbit/s; less 96 for the audio leaves 284 for the picture; 64 x 48 at 10 fps has far more than 0.05 bits per pixel, so the size is kept' },
    { title: 'a target too small for the length', args: { input: clip, targetMb: 0.002 }, expect: { error: 'is too small for 1 s of video' },
      source: '2,000 bytes is 15.2 kbit/s for 1 s, less than the 16 kbit/s floor even with the audio lowered to 32' },
  ],
  'video-resize': [
    { args: { input: clip, width: 32 }, expect: { ...mp4Out({ width: 32, height: 24 }), data: { width: 32, height: 24, limitedBySource: false } } },
    { title: 'not enlarged unless asked', args: { input: clip, width: 128 }, expect: { ...mp4Out({ width: 64, height: 48 }), data: { limitedBySource: true } } },
    { title: 'upscale', args: { input: clip, height: 96, upscale: true }, expect: mp4Out({ width: 128, height: 96 }) },
  ],
  'mute-video': [
    { args: { input: clip }, expect: { files: { count: 1, type: 'video/mp4', media: { audio: false, video: true, videoCodec: 'h264', width: 64, height: 48, frames: 10 } }, data: { name: 'clip-muted.mp4', hadAudio: true } } },
  ],
  'video-rotate': [
    { args: { input: clip }, expect: { ...mp4Out({ width: 48, height: 64, frames: 10 }), data: { width: 48, height: 64 } } },
    { title: 'mirror only', args: { input: clip, rotate: '0', flip: 'horizontal' }, expect: mp4Out({ width: 64, height: 48 }) },
  ],
  'video-speed': [
    { args: { input: clip, speed: 2 }, expect: mp4Out({ duration: [0.45, 0.6], audioCodec: 'aac' }), source: 'twice as fast: half of 1 s' },
    { title: 'slow motion', args: { input: clip, speed: 0.5 }, expect: mp4Out({ duration: [1.9, 2.15] }) },
  ],
  'video-converter': [
    { args: { input: clip, format: 'webm' }, expect: { files: { count: 1, type: 'video/webm', media: { container: 'webm', videoCodec: 'vp8', audioCodec: 'opus', width: 64, height: 48, frames: 10 } }, data: { name: 'clip-converted.webm' } } },
    { title: 'a GIF to MP4', args: { input: { fixture: 'media-gif' }, format: 'mp4' }, expect: mp4Out({ width: 32, height: 24, audio: false }) },
  ],
  'video-to-vertical': [
    { args: { input: clip, width: 36 }, expect: { ...mp4Out({ width: 36, height: 64, frames: 10, audioCodec: 'aac' }), data: { name: 'clip-vertical.mp4', width: 36, height: 64, aspect: '9:16', fill: 'blur' } }, source: '36 x 16 / 9 = 64' },
    { title: 'square on a colour, at the video\'s shorter side', args: { input: clip, aspect: '1:1', fill: 'color', color: '#ffffff', width: 0 }, expect: { ...mp4Out({ width: 48, height: 48 }), data: { width: 48, height: 48 } } },
    { title: 'cropped to 4:5', args: { input: clip, aspect: '4:5', fill: 'crop', width: 32 }, expect: { ...mp4Out({ width: 32, height: 40, frames: 10 }), contains: ['cropped to 38 x 48 at (13, 0)'] }, source: '48 x 4 / 5 = 38.4, made even: 38, centred at (64 - 38) / 2 = 13' },
    { title: 'colours are #rrggbb only', args: { input: clip, fill: 'color', color: 'white' }, expect: { error: 'color must be #rrggbb' } },
  ],
  'mp3-to-mp4': [
    { title: 'a plain colour', args: { audio: tone, width: 128, height: 72, background: '#336699' },
      expect: { files: { count: 1, type: 'video/mp4', media: { container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', width: 128, height: 72, duration: [0.95, 1.1] }, audio: { dominantHz: [A440] } }, data: { name: 'tone.mp4', width: 128, height: 72, fps: 2, image: null } },
      source: 'the 1 s, 440 Hz tone keeps its length and pitch' },
    { title: 'a picture at its own size', args: { audio: tone, image: { fixture: 'png' }, fit: 'contain', width: 0, height: 0 }, expect: { ...mp4Out({ width: 64, height: 48, audioCodec: 'aac', duration: [0.95, 1.1] }), data: { image: 'sample.png', fit: 'contain' } } },
    { title: 'a picture on a blurred copy of itself', args: { audio: tone, image: { fixture: 'jpeg' }, width: 96, height: 96 }, expect: mp4Out({ width: 96, height: 96 }) },
    { title: 'no picture and no size', args: { audio: tone, width: 0, height: 0 }, expect: { error: 'Without an image' } },
  ],
  'slideshow-maker': [
    { title: 'two pictures with a crossfade', args: { images: [{ fixture: 'png' }, { fixture: 'jpeg' }], seconds: 1, transition: 0.5, width: 64, height: 48 },
      expect: { ...mp4Out({ width: 64, height: 48, audio: false, duration: [1.45, 1.55] }), data: { name: 'sample-slideshow.mp4', duration: 1.5, slides: 2, transition: 0.5, fps: 25 } },
      source: '2 x 1 s less the 0.5 s overlap' },
    { title: 'hard cuts with music', args: { images: [{ fixture: 'png' }, { fixture: 'png' }], audio: tone, seconds: 1, transition: 0, fps: 10, width: 32, height: 32, fit: 'cover' },
      expect: { ...mp4Out({ width: 32, height: 32, frames: 20, audioCodec: 'aac', duration: [1.95, 2.1] }), data: { duration: 2, audio: true } },
      source: '2 x 1 s at 10 fps is 20 frames; the 1 s tone is followed by silence' },
    { title: 'a crossfade as long as a slide', args: { images: [{ fixture: 'png' }, { fixture: 'png' }], seconds: 1, transition: 1 }, expect: { error: 'must be shorter than seconds' } },
  ],
  'video-frames': [
    { args: { input: clip, times: '0, 0.5' }, expect: { files: { count: 2, type: 'image/png', media: { width: 64, height: 48 } }, data: { frames: [{ name: 'clip-0s.png', time: 0 }, { name: 'clip-0_5s.png', time: 0.5 }] } } },
    { title: 'every 0.25 s, as small JPEGs', args: { input: clip, every: 0.25, format: 'jpeg', width: 32 }, expect: { files: { count: 4, type: 'image/jpeg', media: { width: 32, height: 24 } } } },
    { title: 'past the end', args: { input: clip, times: '2' }, expect: { error: 'past the end' } },
  ],
  'video-thumbnails': [
    { args: { input: clip, count: 4, width: 32, gap: 2 }, expect: { files: { count: 1, type: 'image/png', media: { width: 70, height: 54 } }, data: { columns: 2, rows: 2, width: 70, height: 54 } }, source: '2 x 32 + 3 x 2 = 70 wide, 2 x 24 + 3 x 2 = 54 high' },
  ],
  'video-to-gif': [
    { args: { input: clip, fps: 5, width: 32 }, expect: { files: { count: 1, type: 'image/gif', media: { container: 'gif', width: 32, height: 24, frames: 5 } }, data: { name: 'clip.gif', width: 32, height: 24 } }, source: '1 s at 5 fps' },
  ],
  'gif-frames': [
    { args: { input: { fixture: 'media-gif' } }, expect: { files: { count: 3, type: 'image/png', media: { width: 32, height: 24 } }, data: { frames: 3, files: ['anim-frame-001.png', 'anim-frame-002.png', 'anim-frame-003.png'] } } },
  ],
  'frequency-to-note': [
    { args: { hz: 440 }, expect: { text: '440 Hz is nearest A4, MIDI note 69: in tune.\nA4 is 440 Hz with A4 = 440 Hz; the difference is 0.00 Hz (0.00 cents).', data: { note: 'A4', midi: 69, octave: 4, cents: 0, targetHz: 440 } } },
    { title: 'a little sharp', args: { hz: 445 }, expect: { data: { note: 'A4', cents: 19.56, targetHz: 440 }, contains: ['19.56 cents sharp'] }, source: '1200 x log2(445 / 440) = 19.56' },
    { title: 'the low E string of a guitar, slightly flat', args: { hz: 82, tuning: 'guitar-standard' }, expect: {
      data: { note: 'E2', midi: 40, targetHz: 82.41, cents: -8.57, string: { number: 6, note: 'E2', targetHz: 82.41, cents: -8.57 } },
      contains: ['string 6 (E2, 82.41 Hz), 8.57 cents flat: tune up'],
    }, source: 'E2 is 440 x 2^(-29/12) = 82.4069 Hz; 1200 x log2(82 / 82.4069) = -8.57' },
    { title: 'a sharp note also named with its flat', args: { hz: 466.16 }, expect: { data: { note: 'A#4', flat: 'Bb4', midi: 70 }, contains: ['nearest A#4 (Bb4)'] } },
    { title: 'with A4 at 432 Hz', args: { hz: 432, a4: 432 }, expect: { data: { note: 'A4', cents: 0, targetHz: 432 } } },
    { title: 'out of range', args: { hz: 0 }, expect: { error: 'hz must be a number from 8 to 20000' } },
  ],
};
