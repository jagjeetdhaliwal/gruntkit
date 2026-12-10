// Which ffmpeg.wasm core the site serves, and where its source is. The version
// is filled in at build time from node_modules/@ffmpeg/core (see web/vite.config.ts).
declare const __FFMPEG_CORE_VERSION__: string;

export const FFMPEG_CORE_VERSION: string = __FFMPEG_CORE_VERSION__;
/** The FFmpeg release that core is built from. */
export const FFMPEG_VERSION = '5.1.4';
export const FFMPEG_CORE_SOURCE = `https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v${FFMPEG_CORE_VERSION}`;
export const FFMPEG_SOURCE = `https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz`;
