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
/**
 * 2 s of a hummed vowel (a 150 Hz voice with five harmonics, rising and falling twice a second) under
 * steady hiss: seeded white noise at 0.05. Mono, 16 kHz.
 */
addFixture('media-noisy', async () => {
  let seed = 7;
  const hiss = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 31 - 1; };
  return wav('noisy.wav', [Array.from({ length: RATE * 2 }, (_, i) => {
    const t = i / RATE;
    const voice = [1, 0.6, 0.4, 0.25, 0.15].reduce((sum, a, h) => sum + a * Math.sin(2 * Math.PI * 150 * (h + 1) * t), 0);
    return 0.12 * voice * Math.max(0, Math.sin(2 * Math.PI * 2 * t)) + 0.05 * hiss();
  })]);
});
addFixture('media-ramp', async () => wav('ramp.wav', [Array.from({ length: RATE / 2 }, (_, i) => -0.5 + i / (RATE / 2 - 1))]));
addFixture('media-clip', async () => ({ name: 'clip.mp4', type: 'video/mp4', bytes: base64(CLIP) }));
addFixture('media-gif', async () => ({ name: 'anim.gif', type: 'image/gif', bytes: base64(GIF) }));

// 1 s, 16 x 16, 1 fps black H.264 video with two SubRip tracks, English ("Hello there",
// then "<i>Goodbye</i>") and French ("Bonjour", "Au revoir"), at 0.1-0.6 s and 0.6-0.9 s:
// ffmpeg -f lavfi -i color=c=black:s=16x16:d=1:r=1 -i en.srt -i fr.srt -map 0 -map 1 -map 2
//   -c:v libx264 -preset veryslow -crf 51 -pix_fmt yuv420p -c:s srt -metadata:s:s:0 language=eng
//   -metadata:s:s:1 language=fra -map_metadata -1 -fflags +bitexact -flags:v +bitexact subs.mkv
// 0.2 s, 16 x 16, 10 fps H.264 video tagged like a phone recording (title, location, make, date):
// ffmpeg -f lavfi -i color=c=red:s=16x16:d=0.2:r=10 -c:v libx264 -preset veryslow -crf 51 -pix_fmt yuv420p
//   -metadata title=Holiday -metadata location=+51.5007-000.1246/ -metadata com.apple.quicktime.make=Apple
//   -metadata creation_time=2024-07-01T10:00:00Z -movflags +use_metadata_tags meta.mp4
// 0.25 s of a 440 Hz tone as a 32 kb/s mono MP3 with no tags:
// ffmpeg -f lavfi -i sine=frequency=440:sample_rate=16000:duration=0.25 -c:a libmp3lame -b:a 32k -ac 1
//   -map_metadata -1 -fflags +bitexact -flags:a +bitexact -write_xing 0 -id3v2_version 0 tone.mp3
const META = 'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAt1tZGF0AAACsAYF//+s3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSBy'
  + 'MzIyMiBiMzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQu'
  + 'aHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTE2IGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMzMgbWU9dW1oIHN1Ym1lPTEwIHBzeT0xIHBzeV9y'
  + 'ZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MjQgY2hyb21hX21lPTEgdHJlbGxpcz0yIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZh'
  + 'c3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0'
  + 'ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTggYl9weXJhbWlkPTIgYl9hZGFwdD0yIGJfYmlh'
  + 'cz0wIGRpcmVjdD0zIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MTAgc2NlbmVjdXQ9NDAgaW50cmFfcmVm'
  + 'cmVzaD0wIHJjX2xvb2thaGVhZD02MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTUxLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3Jh'
  + 'dGlvPTEuNDAgYXE9MToxLjAwAIAAAAAQZYiBAAZ/Fq5f5w/1uEs3wQAAAAlBmggtiF//34AAAAQmbW9vdgAAAGxtdmhkAAAAAOKoLqDiqC6gAAAD6AAAAMgA'
  + 'AQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAl50cmFrAAAA'
  + 'XHRraGQAAAAD4qguoOKoLqAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAA'
  + 'AAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAAAAABAAAAAAHWbWRpYQAAACBtZGhkAAAAAOKoLqDiqC6gAAAoAAAACABVxAAAAAAALWhkbHIAAAAAAAAA'
  + 'AHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABgW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwg'
  + 'AAAAAQAAAUFzdGJsAAAAwXN0c2QAAAAAAAAAAQAAALFhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2'
  + 'NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAN2F2Y0MBZAAK/+EAGWdkAAqscgRewEQAAAMABAAAAwBQPEiWEYABAAdo6EOBlLIs/fj4AAAAABBwYXNwAAAA'
  + 'AQAAAAEAAAAUYnRydAAAAAAAAHFIAAAAAAAAABhzdHRzAAAAAAAAAAEAAAACAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEA'
  + 'AAACAAAAAQAAABxzdHN6AAAAAAAAAAAAAAACAAACyAAAAA0AAAAUc3RjbwAAAAAAAAABAAAAMAAAAVR1ZHRhAAABKW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAA'
  + 'AG1kdGEAAAAAAAAAAAAAAAAAAAAAYmtleXMAAAAAAAAABAAAAA1tZHRhdGl0bGUAAAAQbWR0YWxvY2F0aW9uAAAAIG1kdGFjb20uYXBwbGUucXVpY2t0aW1l'
  + 'Lm1ha2UAAAAVbWR0YWNyZWF0aW9uX3RpbWUAAACaaWxzdAAAAB8AAAABAAAAF2RhdGEAAAABAAAAAEhvbGlkYXkAAAAqAAAAAgAAACJkYXRhAAAAAQAAAAAr'
  + 'NTEuNTAwNy0wMDAuMTI0Ni8AAAAdAAAAAwAAABVkYXRhAAAAAQAAAABBcHBsZQAAACwAAAAEAAAAJGRhdGEAAAABAAAAADIwMjQtMDctMDFUMTA6MDA6MDBa'
  + 'AAAAI2xvY2kAAAAAAAAAAP//4BsAM4AtAAAAAGVhcnRoAAA=';

const SUBS = 'GkXfo6NChoEBQveBAULygQRC84EIQoKIbWF0cm9za2FCh4EEQoWBAhhTgGcBAAAAAAAGbRFNm3TAv4RzzLk7TbuLU6uEFUmpZlOsgaFNu4tTq4QWVK5rU6yB'
  + 'zE27jFOrhBJUw2dTrIIB2E27jFOrhBxTu2tTrIIGAuwBAAAAAAAAUwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFUmpZqa/hFqKZDUq17GDD0JATYCETGF2ZldBhExhdmZEiYhAj0AAAAAAABZUrmtBBr+EfG64Q64B'
  + 'AAAAAAAAiteBAXPFiAAAAAAAAAABnIEAIrWcg3VuZIiBAIaPVl9NUEVHNC9JU08vQVZDg4EBI+ODhDuaygDgkLCBELqBEJqBAlWwhFW5gQFV7oEA7AEAAAAA'
  + 'AAACAABjoq8BZAAK/+EAGWdkAAqscgRewEQAAAMABAAAAwAIPEiWEYABAAdo6EOBlLIs/fj4AK4BAAAAAAAALNeBAnPFiAAAAAAAAAACnIEAIrWcg2VuZ4aL'
  + 'U19URVhUL1VURjiDgRFV7oEArgEAAAAAAAAv14EDc8WIAAAAAAAAAAOcgQAitZyDZnJhiIEAhotTX1RFWFQvVVRGOIOBEVXugQASVMNnQPG/hD5TPxlzc85j'
  + 'wItjxYgAAAAAAAAAAWfImUWjh0VOQ09ERVJEh4xMYXZjIGxpYngyNjRnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMABzc8pjwItjxYgAAAAA'
  + 'AAAAAmfIlUWjh0VOQ09ERVJEh4hMYXZjIHNydGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuOTAwMDAwMDAwAHNzymPAi2PFiAAAAAAAAAADZ8iVRaOHRU5D'
  + 'T0RFUkSHiExhdmMgc3J0Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC45MDAwMDAwMDAAH0O2dUMtv4QUTppr54EAo0LIgQAAgAAAAq8GBf//q9xF6b3m2Ui3'
  + 'lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRw'
  + 'Oi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0xNiBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTMzIG1l'
  + 'PXVtaCBzdWJtZT0xMCBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTI0IGNocm9tYV9tZT0xIHRyZWxsaXM9MiA4eDhkY3Q9'
  + 'MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGlj'
  + 'ZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz04IGJf'
  + 'cHlyYW1pZD0yIGJfYWRhcHQ9MiBiX2JpYXM9MCBkaXJlY3Q9MyB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWlu'
  + 'PTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD02MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTUxLjAgcWNvbXA9MC42MCBxcG1pbj0w'
  + 'IHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAANZYiBAAK/Egtb/4SKf6CVoY+CAGQASGVsbG8gdGhlcmWbggH0oJGhi4MA'
  + 'ZABCb25qb3Vym4IB9KCYoZKCAlgAPGk+R29vZGJ5ZTwvaT6bggEsoJOhjYMCWABBdSByZXZvaXKbggEsHFO7a+a/hNLDOAa7j7OBALeK94EB8YICz/CBCbul'
  + 's4Fkt4/3gQLxggLP8IIC1LKCAfS3j/eBA/GCAs/wggLrsoIB9Lums4ICWLeP94EC8YICz/CCAv6yggEst4/3gQPxggLP8IIDGLKCASw=';

const MP3 = '//NIxAAYmGaMP08YAAvW27fq9Xq9Xq9Xs79+rE4hioay3ibibjjIQaBoIYrGR4CAPg+D5/KOy5/lHTnT5zl/Ocv7un3ZQEwfPrD4IBiUAYPvkwQOZd/dy4Pg'
  + '+D4fBAEAQBABg+D4Ph8EAQBByROD6jAcIDCUKsbP+Yfi4YGB/WEIK+YDAKZGI+dFQUYfJkdT//NIxCAj0fZcAZ2oADYmJ5aHzJbgYlQYGShaBiASgYkM4Eh2'
  + 'OADECIAUDROgGgYDA4EAwKBg2Vf8LIQsJE3Bq4Mjf+MaKBEKjlC5hW3/5DRzRlSaIsOcUf/8ipFTIixFjEul0y///LxeRLpdBoKgqz/5YKhot///6rVTpaqD'
  + 'EAAF/X7ba/f3//X6/8pVInBC//NIxBMPQGKC/9sIAoKmvBR1YsYOEF2RAAtjitnT06F0K1aP1T+/k1f/7dv9Nv/q/6/9F39P6P//1KlBTCQYyAbM0RzN240K'
  + 'rMBlBHDAvAi0wdMZUMp0/rjWSyEowYQHhMDVAcDCjA0cwQ8E3MDvASDAUABUwB8AADAA1M5vJJKabf611aGaFw+PQXv/XPQJ//NIxFkj47oEAN/EcL1NR6tU'
  + 'erX030+PV6tXJkxSdG39Whcm2N66tX4PXapKDQej2eCybp70bav+u2P66/DTqMVvdvqVEAAKbX67a/T56sDyh90EBjfwawELHf9WyNW7Aeec9dqrt/8jo9//'
  + '1/R/sT+v//Z/uJf1+3bVhBAABn1+22/0ucypzLZWDTMRii93//NIxEwNiF6C/gj2Qt0pIM2K0aV2r+j9V36V//b9//d+3/kV2Jc4p+v/R+pMQU1FNC4xVVVV'
  + 'VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV7AAANt9lllv49/+bzyrRhyFtmAQaYrLpm3vnAAUAg4gIEAOWgpZGLwPr6/oxDsXYXLv/T/0L//67925qtH09'
  + '//NIxJgNAFqG/gv2Yn/1//8vo97/qSUw5BBDECDA8wVwZHXBoTpg3AXGKMNsYkxgp2bGjGGcksbIDFZkKJyHRyPoBjFOyBh+BGF9gMaRJQDivgSAIBorFgBl'
  + 'dEyAEHf0z6DAYUQ0gYbQlgDBDAwKgx+6DOwGDkFYBQJwBQLgYIQMgKAX/Z0GdACoBwMCIDQG//NIxMIReGJuX1wIAgBYa8DAOAcBoAf9nZrMH4gYAQAhaeIS'
  + 'g2uF9xQP/2s2wWhhjMXCGAw5cZEMviAY2f/9tvxAcR+N4QnE7jYFnilxoCzxcY0P////xyxcY0CHjjGQI8cYyBTIOMgWSDjIf/////+YkHHAYk+Mwak+Mwal'
  + '8Zg8XxmC0bjmFRPRFKOS3f////NIxP8+BBY4AZ6wAP9NVVVT6qq00iFbMzMzICSryaCgz+goKFf0FBn/FBQp/goMd/QUbvwUGCn9BQoKfFBgoK8FCgo7oMFB'
  + 'X9hBR3+FBT/4FDf+EFP/wob/5BR3/CCv/gUd/5BT/8KCn/wKCv/IKG/8IKO/wobVTEFNRTQuMVVVVVVVVVVVVVVVVVVVVVVV//NIxIocSIa9v8YwA1VVVVVV'
  + 'VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV'
  + 'VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV';

// Clicks of 30 ms at 1 kHz on every beat, for the tempo finder.
const clicks = (bpm: number, seconds: number) => Array.from({ length: seconds * RATE }, (_, i) => {
  const t = i / RATE, p = t % (60 / bpm);
  return p < 0.03 ? 0.8 * Math.sin(2 * Math.PI * 1000 * t) * Math.exp(-p * 150) : 0;
});
// Three-note chords of pure tones, one second each, for the key finder.
const midiHz = (key: number) => 440 * 2 ** ((key - 69) / 12);
const chords = (list: number[][]) => list.flatMap((keys) => Array.from({ length: RATE }, (_, i) => keys.reduce((sum, key) => sum + 0.25 * Math.sin((2 * Math.PI * midiHz(key) * i) / RATE), 0)));

// A one-track MIDI file at 120 BPM (96 ticks a beat): piano C4, E4, G4 for a beat each, and a kick drum on the first beat.
function midiFile(): FileData {
  const events = [
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 500000 us a beat
    0x00, 0xff, 0x03, 0x05, ...[...'Scale'].map((c) => c.charCodeAt(0)), // track name
    0x00, 0xc0, 0x00, // piano
    0x00, 0x99, 36, 100, // kick on channel 10
    0x00, 0x90, 60, 100, 0x60, 0x80, 60, 0, 0x00, 0x89, 36, 0,
    0x00, 0x90, 64, 100, 0x60, 0x80, 64, 0,
    0x00, 0x90, 67, 100, 0x60, 0x80, 67, 0,
    0x00, 0xff, 0x2f, 0x00,
  ];
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96];
  const track = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, events.length, ...events];
  return { name: 'scale.mid', type: 'audio/midi', bytes: Uint8Array.from([...head, ...track]) };
}

addFixture('media-subs', async () => ({ name: 'subs.mkv', type: 'video/x-matroska', bytes: base64(SUBS) }));
addFixture('media-tagged', async () => ({ name: 'phone.mp4', type: 'video/mp4', bytes: base64(META) }));
addFixture('media-mp3', async () => ({ name: 'tone.mp3', type: 'audio/mpeg', bytes: base64(MP3) }));
addFixture('media-clicks', async () => wav('clicks.wav', [clicks(120, 6)]));
addFixture('media-c-major', async () => wav('c-major.wav', [chords([[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]])]));
addFixture('media-a-minor', async () => wav('a-minor.wav', [chords([[57, 60, 64], [62, 65, 69], [64, 68, 71], [57, 60, 64]])]));
addFixture('media-midi', async () => midiFile());

const tone = { fixture: 'media-tone' };
const stereo = { fixture: 'media-stereo' };
const clip = { fixture: 'media-clip' };

const wavOut = (media: object, audio?: object) => ({ files: { count: 1, type: 'audio/wav', media: { container: 'wav', ...media }, ...(audio ? { audio } : {}) } });
const A440 = { hz: 440, tolerance: 3 };
const mp4Out = (media: object) => ({ files: { count: 1, type: 'video/mp4', media: { container: 'mp4', videoCodec: 'h264', ...media } } });
const SINE = 'tone is 0.5 * sin(2 pi 440 t): peak 20 log10(0.5) = -6.02 dBFS';
const SRT = '1\n00:00:01,000 --> 00:00:02,500\nHello, <i>world</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond line\nsplit in two\n';
const ASS = '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  + 'Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\an8}Hello, {\\i1}world{\\i0}\\NNew line\n';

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
    { title: 'MP4 to MOV', args: { input: clip, format: 'mov' }, expect: { files: { count: 1, type: 'video/quicktime', media: { container: 'mov', videoCodec: 'h264', audioCodec: 'aac', width: 64, height: 48 } }, data: { name: 'clip-converted.mov', format: 'mov' } } },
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

  // Audio effects
  'audio-equalizer': [
    { args: { input: tone, preset: 'bass-boost' }, expect: { ...wavOut({ duration: [0.99, 1.01] }, { dominantHz: [A440] }), data: { name: 'tone-eq.wav', bass: 8, mid: 0, treble: 0 } } },
    { title: 'one band cut by 12 dB', args: { input: tone, preset: 'custom', bands: '440:-12' }, expect: { ...wavOut({ duration: [0.99, 1.01] }, { loudness: [-22.2, -21.2] }), data: { bands: [{ hz: 440, db: -12 }] } },
      source: 'the tone alone measures about -9.7 LUFS; 12 dB less at the band centre gives about -21.7' },
    { title: 'a band out of range', args: { input: tone, preset: 'custom', bands: '30000:3' }, expect: { error: 'band frequency must be between 20 and 20000' } },
  ],
  'audio-reverb-echo': [
    { args: { input: tone, effect: 'echo' }, expect: { ...wavOut({ duration: [3.79, 3.81] }), data: { effect: 'echo', delays: [400, 800, 1200, 1600, 2000, 2400, 2800], duration: 3.8 } },
      source: 'repeats at 400 ms until 0.5^n falls under 0.01 (n = 7), so 2.8 s of tail after the 1 s tone' },
    { title: 'hall reverb', args: { input: tone, effect: 'hall' }, expect: { ...wavOut({ duration: [2.19, 2.21] }), data: { effect: 'hall', duration: 2.2 } } },
  ],
  'voice-changer': [
    { args: { input: tone, voice: 'chipmunk' }, expect: { ...wavOut({ duration: [0.95, 1.01] }, { dominantHz: [{ hz: 659, tolerance: 8 }] }), data: { voice: 'chipmunk' } },
      source: '7 semitones up from 440 Hz is 440 x 2^(7/12) = 659.3 Hz' },
    { title: 'telephone keeps a tone inside 300-3400 Hz', args: { input: tone, voice: 'telephone' }, expect: { ...wavOut({ duration: [0.99, 1.01] }, { dominantHz: [A440] }), data: { voice: 'telephone' } } },
  ],
  '8d-audio': [
    { args: { input: tone }, expect: { ...wavOut({ duration: [0.99, 1.01], channels: 2 }), data: { name: 'tone-8d.wav', seconds: 8, depth: 0.8, channels: 2 } }, source: 'a mono input is made stereo before it is panned' },
    { title: 'too fast a turn', args: { input: tone, seconds: 0.5 }, expect: { error: 'seconds must be between 1 and 60' } },
  ],
  'audio-mix': [
    { args: { input: tone, background: { fixture: 'media-gaps' } }, expect: { ...wavOut({ duration: [0.99, 1.01], channels: 1 }, { dominantHz: [A440] }), data: { duration: 1, inputDb: 0, backgroundDb: -12 }, contains: ['fading out over the last 0.5 s'] } },
  ],
  'audio-split': [
    { args: { input: { fixture: 'media-gaps' }, every: 1 }, expect: {
      files: { count: 3, type: 'audio/wav' },
      data: { parts: [{ name: 'gaps-part01.wav', start: 0, end: 1, duration: 1 }, { name: 'gaps-part02.wav', start: 1, end: 2, duration: 1 }, { name: 'gaps-part03.wav', start: 2, end: 2.5, duration: 0.5 }] },
    }, source: 'the 2.5 s file in 1 s parts; the last holds what is left' },
    { title: 'at given times', args: { input: tone, at: '0.25, 0.5' }, expect: { files: { count: 3 }, data: { parts: [{ start: 0, end: 0.25 }, { start: 0.25, end: 0.5 }, { start: 0.5, end: 1 }] } } },
  ],
  'audio-metadata-editor': [
    { args: { input: { fixture: 'media-mp3' }, title: 'Test tone', artist: 'Oscillator', year: '2024', track: '3' }, expect: {
      files: { count: 1, type: 'audio/mpeg', media: { container: 'mp3', audioCodec: 'mp3' } },
      data: { name: 'tone.mp3', tags: { title: 'Test tone', artist: 'Oscillator', track: '3', date: '2024' }, cover: false },
    }, source: 'the tags are read back from the new file' },
    { title: 'with album art', args: { input: { fixture: 'media-mp3' }, title: 'With art', cover: { fixture: 'png' } }, expect: { data: { tags: { title: 'With art' }, cover: true } } },
  ],

  // Music
  'bpm-detector': [
    { args: { input: { fixture: 'media-clicks' } }, expect: { data: { rounded: 120, seconds: 6 }, matches: '^1(19\\.[5-9]|20\\.[0-5]) BPM' }, source: 'a click every 0.5 s is 120 beats a minute' },
    { title: 'from taps', args: { taps: '0, 0.5, 1, 1.5, 2' }, expect: { text: '120 BPM from 5 taps (one beat every 0.5 s; the gaps vary by 0 ms).', data: { bpm: 120, taps: 5, beatSeconds: 0.5 } } },
    { title: 'nothing to measure', args: {}, expect: { error: 'Give an audio file, or tap times' } },
  ],
  'key-detector': [
    { args: { input: { fixture: 'media-c-major' } }, expect: { data: { key: 'C major', camelot: '8B', relative: 'A minor' } }, source: 'C, F, G and C major chords: I-IV-V-I in C' },
    { title: 'a minor key', args: { input: { fixture: 'media-a-minor' } }, expect: { data: { key: 'A minor', camelot: '8A', relative: 'C major' } }, source: 'A minor, D minor, E major and A minor chords' },
  ],
  'chord-finder': [
    { args: { chord: 'C' }, expect: { data: { notes: ['C', 'E', 'G'], intervals: ['root', 'major 3rd', 'perfect 5th'], shapes: ['x32010', 'x32013', 'x32050'] }, contains: ['C: major.\nNotes: C E G.'] } },
    { title: 'a slash chord', args: { chord: 'D/F#' }, expect: { data: { notes: ['D', 'F#', 'A'], bass: 'F#', shapes: ['200232', '200235', '254232'] } } },
    { title: 'on ukulele', args: { chord: 'C', instrument: 'ukulele' }, expect: { data: { instrument: 'ukulele', shapes: ['0003', '0403', '0433'] } } },
    { title: 'name the chord of some notes', args: { notes: 'A C E G' }, expect: { text: 'A C E G is Am7 (minor seventh).\nAlso: C6/A.' } },
    { title: 'spelling with flats', args: { chord: 'Bb7sus4' }, expect: { data: { notes: ['Bb', 'Eb', 'F', 'Ab'] } } },
    { title: 'not a chord', args: { chord: 'H7' }, expect: { error: 'chord' } },
  ],
  'midi-to-wav': [
    { args: { input: { fixture: 'media-midi' } }, expect: {
      files: { count: 1, type: 'audio/wav', media: { container: 'wav', duration: [2.49, 2.51], sampleRate: 44100, channels: 2 } },
      data: { name: 'scale.wav', notes: 4, channels: 2, drums: 1, duration: 1.5, format: 0, tracks: 1 },
    }, source: 'three beats at 120 BPM is 1.5 s, plus 1 s to ring out' },
    { title: 'twice as fast', args: { input: { fixture: 'media-midi' }, tempo: 2, sampleRate: '22050' }, expect: { files: { media: { duration: [1.74, 1.76], sampleRate: 22050 } }, data: { duration: 0.75 } } },
    { title: 'not a MIDI file', args: { input: tone }, expect: { error: 'not a MIDI file' } },
  ],
  'midi-to-mp3': [
    { args: { input: { fixture: 'media-midi' } }, expect: {
      files: { count: 1, type: 'audio/mpeg', media: { container: 'mp3', duration: [3.45, 3.62], sampleRate: 44100, channels: 2 } },
      data: { name: 'scale.mp3', notes: 4, channels: 2, drums: 1, duration: 1.5, sampleRate: 44100, format: 'mp3' },
      contains: ['1.5 s of music plus 2 s to ring out', 'FluidR3Mono'],
    }, source: 'three beats at 120 BPM is 1.5 s, plus 2 s to ring out; MP3 frames round the length up a little' },
    { title: 'as WAV at 48 kHz', args: { input: { fixture: 'media-midi' }, format: 'wav', sampleRate: '48000' }, expect: {
      files: { media: { container: 'wav', duration: [3.49, 3.51], sampleRate: 48000, channels: 2 }, audio: { peakDb: [-1.05, -0.95] } },
      data: { name: 'scale.wav', duration: 1.5 },
    }, source: 'brought to a peak of -1 dBFS' },
    { title: 'not a MIDI file', args: { input: tone }, expect: { error: 'not a MIDI file' } },
  ],
  'noise-reduction': [
    { args: { input: { fixture: 'media-noisy' } }, expect: {
      files: { count: 1, type: 'audio/wav', media: { container: 'wav', duration: [1.99, 2.01], sampleRate: 48000, channels: 1 } },
      data: { name: 'noisy-denoised.wav', strength: 100, sampleRate: 48000, channels: 1 },
      matches: 'Noise floor \\(the quietest tenth of the sound\\) -3\\d\\.\\d+ dBFS before, -[4-9]\\d\\.\\d+ dBFS after',
    }, source: 'a model: the check is that the hiss between the hummed notes falls by over 10 dB, not exact samples' },
    { title: 'half strength, as MP3', args: { input: { fixture: 'media-noisy' }, strength: 50, format: 'mp3' }, expect: {
      files: { count: 1, type: 'audio/mpeg', media: { container: 'mp3', sampleRate: 48000 } },
      data: { strength: 50, format: 'mp3' },
    } },
  ],
  'bitrate-calculator': [
    { args: { duration: '2:00' }, expect: {
      text: '25 MB (25000000 bytes) over 120 s is 1666.67 kbit/s in all.\nVideo: 1538.67 kbit/s, with 128 kbit/s for the audio.\nAim a little lower (about 1461 kbit/s) when the encoder\'s average can drift over.',
      data: { totalKbps: 1666.67, videoKbps: 1538.67 },
    }, source: '25000000 x 8 / 120 / 1000 = 1666.67; less 128 for the audio' },
    { title: 'size from bit rates', args: { solve: 'size', duration: '10:00', videoKbps: 5000, audioKbps: 128 }, expect: { data: { bytes: 384600000, mb: 384.6, mib: 366.783 } }, source: '5128 kbit/s x 600 s / 8 = 384,600,000 bytes' },
  ],

  // Subtitles
  'subtitle-converter': [
    { args: { input: SRT, to: 'vtt' }, expect: { text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello, <i>world</i>\n\n00:00:03.000 --> 00:00:04.000\nSecond line\nsplit in two\n', data: { from: 'srt', cues: 2 }, files: { count: 1, contains: ['WEBVTT'] } } },
    { title: 'ASS to SRT, override tags dropped', args: { input: ASS, to: 'srt' }, expect: { text: '1\n00:00:01,000 --> 00:00:02,500\nHello, <i>world</i>\nNew line\n', data: { from: 'ass' } } },
    { title: 'YouTube SBV to SRT', args: { input: '0:00:01.000,0:00:02.500\nHello, world\n\n0:00:03.000,0:00:04.000\nSecond\n', to: 'srt' }, expect: { text: '1\n00:00:01,000 --> 00:00:02,500\nHello, world\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n', data: { from: 'sbv' } } },
    { title: 'SRT to Scenarist SCC', args: { input: '1\n00:00:01,000 --> 00:00:02,500\nHello\n', to: 'scc' }, expect: {
      text: 'Scenarist_SCC V1.0\n\n00:00:00;21\t94ae 94ae 9420 9420 94e0 94e0 c8e5 ecec ef80 942f 942f\n\n00:00:02;15\t942c 942c\n',
    }, source: 'the caption is loaded early so its doubled end-of-caption code lands on frame 30 (1 s at 29.97 fps); ffmpeg reads it back as "Hello"' },
    { title: 'TTML to SRT', args: { input: '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:01.000" end="00:00:02.000">One<br/>Two</p></div></body></tt>', to: 'srt' }, expect: { text: '1\n00:00:01,000 --> 00:00:02,000\nOne\nTwo\n', data: { from: 'ttml' } } },
    { title: 'not subtitles', args: { input: 'just some words', to: 'srt' }, expect: { error: 'subtitle' } },
  ],
  'subtitle-shift': [
    { args: { input: SRT, shift: '1.5' }, expect: { text: '2 subtitles moved later by 1.5 s.\n\n1\n00:00:02,500 --> 00:00:04,000\nHello, <i>world</i>\n\n2\n00:00:04,500 --> 00:00:05,500\nSecond line\nsplit in two\n', data: { moved: 2, shiftMs: 1500 } } },
    { title: '25 fps timings for a 23.976 fps video', args: { input: SRT, fromFps: 25, toFps: 23.976 }, expect: { data: { factor: 1.042709 }, contains: ['00:00:01,043 --> 00:00:02,607'] }, source: '25 / 23.976 = 1.042709; 1000 ms x 1.042709 = 1043 ms' },
  ],
  'srt-to-text': [
    { args: { input: '1\n00:00:01,000 --> 00:00:02,500\nHello, <i>world</i>.\n\n2\n00:00:02,600 --> 00:00:04,000\n[MUSIC]\nHow are you?\n\n3\n00:00:08,000 --> 00:00:09,000\nLater on.\n' }, expect: {
      text: 'Hello, world. How are you?\n\nLater on.', data: { cues: 3, words: 7 },
    }, source: 'a gap of 2 s or more starts a new paragraph; [MUSIC] is a sound note' },
  ],
  'subtitle-merge': [
    { args: { first: '1\n00:00:01,000 --> 00:00:02,500\nHello\n', second: '1\n00:00:01,100 --> 00:00:02,400\nBonjour\n', to: 'srt' }, expect: { text: '1\n00:00:01,000 --> 00:00:02,500\nHello\n<i>Bonjour</i>\n', data: { matched: 1, unmatched: 0 } } },
    { title: 'as ASS, one language at the top', args: { first: SRT, second: '1\n00:00:01,000 --> 00:00:02,000\nBonjour\n', to: 'ass' }, expect: { contains: ['Style: Top', 'Dialogue: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,Bonjour'], data: { to: 'ass', first: 2, second: 1 } } },
  ],
  'extract-subtitles': [
    { args: { input: { fixture: 'media-subs' } }, expect: {
      text: 'Saved 2 subtitle tracks from subs.mkv as SubRip (SRT):\nsubs-1-eng.srt: track 1 (eng), subrip, 2 subtitles\nsubs-2-fra.srt: track 2 (fra), subrip, 2 subtitles',
      files: { count: 2, type: 'application/x-subrip', contains: ['00:00:00,100 --> 00:00:00,600'] },
    } },
    { title: 'one track as WebVTT', args: { input: { fixture: 'media-subs' }, track: 1, format: 'vtt' }, expect: { files: { count: 1, contains: ['WEBVTT', '00:00:00.600 --> 00:00:00.900\n<i>Goodbye</i>'] }, data: { tracks: [{ number: 1, language: 'eng', name: 'subs-1-eng.vtt', cues: 2 }] } } },
    { title: 'a video without subtitles', args: { input: clip }, expect: { error: 'has no subtitle tracks' } },
  ],

  // More video edits
  'video-split': [
    { args: { input: clip, every: 0.5 }, expect: {
      files: { count: 2, type: 'video/mp4', media: { container: 'mp4', videoCodec: 'h264', frames: 5, duration: [0.45, 0.55] } },
      data: { parts: [{ name: 'clip-part01.mp4', start: 0, end: 0.5 }, { name: 'clip-part02.mp4', start: 0.5, end: 1 }] },
    }, source: '1 s at 10 fps in two halves of 5 frames' },
    { title: 'a part longer than the video', args: { input: clip, every: 5 }, expect: { error: 'no longer than one' } },
  ],
  'video-add-text': [
    { args: { input: clip, text: 'Hello', size: 20 }, expect: { ...mp4Out({ width: 64, height: 48, frames: 10, audioCodec: 'aac' }), data: { name: 'clip-text.mp4', position: 'bottom', start: 0, end: 1 } } },
    { title: 'empty text', args: { input: clip, text: '  ' }, expect: { error: 'The text is empty' } },
  ],
  'video-blur-region': [
    { args: { input: clip, rect: '10,10,20,20' }, expect: { ...mp4Out({ width: 64, height: 48, frames: 10 }), data: { rect: { x: 10, y: 10, width: 20, height: 20 }, strength: 5 } }, source: 'the blur radius is held to a quarter of the 20-pixel side' },
    { title: 'pixelate the lower left quarter from 0.5 s', args: { input: clip, rect: '0%,50%,50%,50%', style: 'pixelate', start: '0.5' }, expect: { data: { rect: { x: 0, y: 24, width: 32, height: 24 } }, contains: ['from 0:00.500 to 0:01.000'] } },
    { title: 'outside the picture', args: { input: clip, rect: '70,10,20,20' }, expect: { error: 'rect' } },
  ],
  'video-filters': [
    { args: { input: clip, look: 'sepia' }, expect: { ...mp4Out({ width: 64, height: 48, frames: 10, audioCodec: 'aac' }), data: { name: 'clip-sepia.mp4', look: 'sepia' } } },
    { title: 'nothing to change', args: { input: clip, look: 'none' }, expect: { error: 'Pick a look' } },
  ],
  'video-fps': [
    { args: { input: clip, fps: 5 }, expect: { ...mp4Out({ frames: 5, duration: [0.95, 1.1] }), data: { fps: 5, before: 10 } }, source: '1 s at 5 fps' },
  ],
  'video-volume': [
    { args: { input: clip, volumeDb: -6 }, expect: { ...mp4Out({ frames: 10, audioCodec: 'aac' }), data: { name: 'clip-volume.mp4', volumeDb: -6 } } },
    { title: 'a silent video', args: { input: { fixture: 'media-gif' }, volumeDb: 6 }, expect: { error: 'has no sound' } },
  ],
  'audio-sync': [
    { args: { input: clip, offsetMs: 200 }, expect: { ...mp4Out({ frames: 10, audioCodec: 'aac', duration: [0.95, 1.1] }), data: { name: 'clip-synced.mp4', offsetMs: 200 } } },
    { title: 'earlier', args: { input: clip, offsetMs: -200 }, expect: { contains: ['200 ms earlier'] } },
  ],
  'video-remove-metadata': [
    { args: { input: { fixture: 'media-tagged' } }, expect: {
      ...mp4Out({ frames: 2 }),
      data: { name: 'phone-clean.mp4', left: [], location: true },
      contains: ['Location data was among them', 'No tags are left.'],
    }, source: 'title, location, make and date were set on the fixture' },
  ],
  'video-collage': [
    { args: { inputs: [clip, clip] }, expect: { ...mp4Out({ width: 128, height: 48, frames: 10, audioCodec: 'aac' }), data: { width: 128, height: 48 } } },
    { title: 'three in a grid with gaps', args: { inputs: [clip, clip, clip], layout: 'grid', gap: 2, height: 24 }, expect: { ...mp4Out({ width: 66, height: 50 }), data: { tiles: [{ width: 32, height: 24 }, { width: 32, height: 24 }, { width: 32, height: 24 }] } }, source: '2 x 32 + 2 = 66, 2 x 24 + 2 = 50' },
    { title: 'only one video', args: { inputs: [clip] }, expect: { error: 'between 2 and 4' } },
  ],
  'picture-in-picture': [
    { args: { input: clip, inset: clip, size: 25, margin: 0, border: 2 }, expect: { ...mp4Out({ width: 64, height: 48, frames: 10 }), data: { inset: { x: 44, y: 32, width: 16, height: 12 } } },
      source: '25% of 64 is 16 wide (12 high); with a 2-pixel border it sits at 64 - 20, 48 - 16' },
  ],
  'boomerang-video': [
    { args: { input: clip, loops: 1, speed: 1 }, expect: { ...mp4Out({ frames: 19, audio: false }), data: { loops: 1, mute: true } }, source: '10 frames forwards, then 9 back (the turn frame is not repeated)' },
  ],
  'video-denoise': [
    { args: { input: clip, strength: 'light' }, expect: { ...mp4Out({ frames: 10, width: 64, height: 48 }), data: { name: 'clip-denoised.mp4', strength: 'light' } } },
  ],
  'video-to-webp': [
    { args: { input: clip, fps: 5, width: 32 }, expect: { files: { count: 1, type: 'image/webp', image: { width: 32, height: 24 } }, data: { name: 'clip.webp', width: 32, height: 24, frames: 5 } }, source: '1 s at 5 fps' },
  ],
  'audiogram-maker': [
    { args: { audio: tone, shape: 'custom', width: 64, height: 64, fps: 10, title: 'Episode 1' }, expect: { ...mp4Out({ width: 64, height: 64, frames: 10, audioCodec: 'aac', duration: [0.95, 1.1] }), data: { name: 'tone-audiogram.mp4', duration: 1 } } },
    { title: 'over a picture', args: { audio: tone, image: { fixture: 'png' }, shape: 'custom', width: 64, height: 64, fps: 10, style: 'line' }, expect: mp4Out({ width: 64, height: 64, frames: 10 }) },
  ],
};
