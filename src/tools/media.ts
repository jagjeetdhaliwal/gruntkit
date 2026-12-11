import { defineTool, type Tool } from '../registry.ts';
import {
  audioChannels, audioConvert, audioEdit, audioJoin, audioNormalize, audioPitch, audioReverse, audioSilence, audioSpectrogram, audioSpeed, audioTempo, audioWaveform,
} from '../engines/media/audio.ts';
import { audioToVideo, slideshow, videoToVertical } from '../engines/media/assemble.ts';
import { mediaInspect } from '../engines/media/inspect.ts';
import { frequencyToNote } from '../engines/media/notes.ts';
import {
  gifFrames, videoCompress, videoCompressToSize, videoConvert, videoCrop, videoFrames, videoMute, videoResize, videoRotate, videoSpeed, videoThumbnails, videoToGif, videoTrim,
} from '../engines/media/video.ts';

// Every tool here runs FFmpeg: the system ffmpeg and ffprobe from the command line
// and MCP server, ffmpeg.wasm on the website.
const FFMPEG = 'Needs FFmpeg (the CLI uses the one installed on the system).';

export const mediaTools: Tool[] = [
  // Inspect
  defineTool(mediaInspect, { id: 'audio-inspector', name: 'Audio Inspector', category: 'media', preset: { expect: 'audio' },
    description: `Read an audio file's container, duration, codec, sample rate, channels, bit rates, size and tags with ffprobe; also works on the soundtrack of a video. ${FFMPEG}`,
    keywords: ['audio info', 'metadata', 'duration', 'sample rate', 'bitrate', 'codec', 'tags', 'ffprobe', 'mp3', 'wav'] }),
  defineTool(mediaInspect, { id: 'video-inspector', name: 'Video Inspector', category: 'media', preset: { expect: 'video' },
    description: `Read a video's container, duration, resolution, display rotation, frame rate, codecs, bit rates and audio format with ffprobe, optionally counting frames exactly. ${FFMPEG}`,
    keywords: ['video info', 'metadata', 'resolution', 'fps', 'frame rate', 'codec', 'rotation', 'duration', 'ffprobe', 'mp4'] }),
  defineTool(audioWaveform, { id: 'audio-waveform', name: 'Audio Waveform Image', category: 'media',
    description: `Draw the waveform of an audio file (or a video's soundtrack) as a PNG of a chosen size and colour on a transparent background, channels overlaid or in separate bands. ${FFMPEG}`,
    keywords: ['waveform', 'wave image', 'audio visualization', 'png', 'soundwave'] }),
  defineTool(audioSpectrogram, { id: 'audio-spectrogram', name: 'Audio Spectrogram', category: 'media',
    description: `Draw a spectrogram (frequency over time) of an audio file as a PNG and report its dominant frequency and nearest musical note, measured with averaged FFTs. ${FFMPEG}`,
    keywords: ['spectrogram', 'spectrum', 'frequency', 'fft', 'pitch', 'dominant frequency', 'note'] }),

  // Cut and level
  defineTool(audioEdit, { id: 'audio-trimmer', name: 'Audio Trimmer', category: 'media',
    description: `Cut a section out of an audio file by start and end time (seconds or time codes, sample-accurate), with optional gain and fades, and save it as WAV, FLAC, MP3, M4A or Ogg Opus. ${FFMPEG}`,
    keywords: ['trim audio', 'cut audio', 'audio cutter', 'clip', 'split', 'ringtone', 'mp3 cutter'] }),
  defineTool(audioEdit, { id: 'extract-audio', name: 'Extract Audio from Video', category: 'media',
    description: `Save the soundtrack of a video (MP4, MOV, WebM, MKV...) as WAV, FLAC, MP3, M4A or Ogg Opus, optionally only a section of it and with fades. ${FFMPEG}`,
    keywords: ['video to audio', 'video to mp3', 'mp4 to mp3', 'mp4 to wav', 'soundtrack', 'rip audio'] }),
  defineTool(audioEdit, { id: 'audio-volume', name: 'Audio Volume', category: 'media',
    description: `Make audio louder or quieter by an exact number of decibels (-60 to +40 dB), with optional trimming and fades; raising loud audio can clip. ${FFMPEG}`,
    keywords: ['volume', 'louder', 'quieter', 'gain', 'boost', 'decibels', 'amplify'] }),
  defineTool(audioEdit, { id: 'audio-fade', name: 'Audio Fade In and Out', category: 'media',
    description: `Add a fade-in from silence and a fade-out to silence of chosen lengths, optionally to a trimmed section, and save in the format you choose. ${FFMPEG}`,
    keywords: ['fade in', 'fade out', 'fade', 'smooth start', 'smooth ending'] }),
  defineTool(audioNormalize, { id: 'normalize-audio', name: 'Normalize Audio', category: 'media',
    description: `Apply one gain so the peak reaches a target dBFS, or so the integrated loudness (ITU-R BS.1770, LUFS) reaches a target without the peak passing a ceiling; reports the levels before and after. ${FFMPEG}`,
    keywords: ['normalize', 'normalise', 'loudness', 'lufs', 'peak', 'level', 'gain', 'ebu r128'] }),
  defineTool(audioSilence, { id: 'remove-silence', name: 'Remove Silence', category: 'media',
    description: `Cut pauses longer than a minimum length (and silent starts and ends) where every channel stays under a threshold, keeping a little padding round the sound; lists what was removed. ${FFMPEG}`,
    keywords: ['silence', 'remove pauses', 'trim silence', 'dead air', 'podcast', 'shorten'] }),

  // Time and pitch
  defineTool(audioSpeed, { id: 'audio-speed', name: 'Audio Speed', category: 'media',
    description: `Play audio faster or slower like a tape, so pitch moves with the speed (2x is an octave up and half as long). ${FFMPEG}`,
    keywords: ['speed up', 'slow down', 'playback speed', 'nightcore', 'tape speed'] }),
  defineTool(audioTempo, { id: 'audio-tempo', name: 'Audio Tempo (Keep Pitch)', category: 'media',
    description: `Make audio faster or slower without changing its pitch (time-stretching with FFmpeg atempo), 0.25x to 4x. ${FFMPEG}`,
    keywords: ['tempo', 'time stretch', 'speed up without chipmunk', 'slow down speech', 'bpm'] }),
  defineTool(audioPitch, { id: 'audio-pitch', name: 'Audio Pitch Shifter', category: 'media',
    description: `Shift the pitch of audio up or down by up to 12 semitones while keeping its length (resampled, then time-stretched back). ${FFMPEG}`,
    keywords: ['pitch shift', 'transpose', 'semitones', 'key change', 'higher', 'lower'] }),
  defineTool(audioReverse, { id: 'reverse-audio', name: 'Reverse Audio', category: 'media',
    description: `Reverse audio so it plays backwards, sample for sample. ${FFMPEG}`,
    keywords: ['reverse', 'backwards', 'backmasking'] }),

  // Channels, formats, joining
  defineTool(audioChannels, { id: 'stereo-to-mono', name: 'Stereo and Mono Channels', category: 'media',
    description: `Mix stereo to mono as (L + R) / 2, keep only the left or right channel, swap left and right, or copy mono to both sides of a stereo file. ${FFMPEG}`,
    keywords: ['stereo to mono', 'mono to stereo', 'left channel', 'right channel', 'swap channels', 'downmix'] }),
  defineTool(audioConvert, { id: 'audio-converter', name: 'Audio Converter', category: 'media',
    description: `Convert audio (or a video's soundtrack) to WAV (16, 24 or 32-bit float), FLAC, MP3, M4A (AAC) or Ogg Opus, optionally changing the sample rate and channel count. ${FFMPEG}`,
    keywords: ['convert audio', 'mp3 to wav', 'wav to mp3', 'm4a to mp3', 'flac', 'ogg', 'opus', 'sample rate'] }),
  defineTool(audioJoin, { id: 'audio-joiner', name: 'Audio Joiner', category: 'media',
    description: `Join several audio files end to end, in order, with optional silence between them or crossfades; all are brought to the first file's sample rate. ${FFMPEG}`,
    keywords: ['join audio', 'merge audio', 'combine', 'concatenate', 'crossfade', 'mp3 joiner'] }),

  // Video
  defineTool(videoTrim, { id: 'video-trim', name: 'Video Trim', category: 'media',
    description: `Cut a clip out of a video by start and end time and save it as MP4 (H.264) or WebM (VP8), re-encoded so the cut lands on the exact frame. ${FFMPEG}`,
    keywords: ['trim video', 'cut video', 'clip', 'video cutter', 'shorten video'] }),
  defineTool(videoCrop, { id: 'video-crop', name: 'Video Crop', category: 'media',
    description: `Crop a video to 1:1, 9:16, 4:5, 16:9, 4:3 or 3:4 (the largest fitting rectangle, placed centre, start or end) or to an exact pixel rectangle. ${FFMPEG}`,
    keywords: ['crop video', 'square video', 'vertical video', 'reels', 'aspect ratio', '9:16'] }),
  defineTool(videoCompress, { id: 'video-compress', name: 'Video Compress', category: 'media',
    description: `Make a video file smaller by re-encoding at a quality level (CRF) and limiting its longer side, and report the sizes before and after. ${FFMPEG}`,
    keywords: ['compress video', 'reduce video size', 'smaller video', 'shrink', 'crf'] }),
  defineTool(videoCompressToSize, { id: 'video-compress-to-size', name: 'Compress Video to a Size', category: 'media',
    description: 'Make a video fit a file-size limit in MB, such as an email attachment or a chat app’s upload limit: works out the video bit rate from the target, the length and the audio bit rate (keeping 5% in reserve), picks a picture size that bit rate can carry (or the one given), encodes once at that average rate, checks the result and, if it is still over, encodes once more at a rate cut to match. MB means 1,000,000 bytes, so the file also fits a limit counted in 1,048,576-byte megabytes. Fails with the size reached when the target cannot be met. Needs FFmpeg (the CLI uses the one installed on the system).',
    keywords: ['compress video to size', 'video under 25mb', 'video for email', 'discord video', 'whatsapp video', 'target size', 'bitrate', 'reduce video size'] }),
  defineTool(videoResize, { id: 'video-resize', name: 'Video Resize', category: 'media',
    description: `Scale a video to a width, a height or into a box, keeping its shape (sizes rounded to even numbers), never enlarging unless asked. ${FFMPEG}`,
    keywords: ['resize video', 'scale video', '720p', '1080p', 'resolution', 'downscale'] }),
  defineTool(videoMute, { id: 'mute-video', name: 'Mute Video', category: 'media',
    description: `Remove the audio from a video, copying the video stream unchanged (no re-encoding, so no quality loss). ${FFMPEG}`,
    keywords: ['remove audio', 'mute', 'silent video', 'strip sound', 'no sound'] }),
  defineTool(videoRotate, { id: 'video-rotate', name: 'Video Rotate and Flip', category: 'media',
    description: `Turn a video 90, 180 or 270 degrees clockwise and/or mirror it, re-encoding the pixels so it plays that way in every player. ${FFMPEG}`,
    keywords: ['rotate video', 'flip video', 'mirror video', 'sideways video', 'portrait'] }),
  defineTool(videoSpeed, { id: 'video-speed', name: 'Video Speed', category: 'media',
    description: `Speed a video up or slow it down (0.25x to 4x); the audio tempo changes with it and keeps its pitch. ${FFMPEG}`,
    keywords: ['speed up video', 'slow motion', 'timelapse', 'fast forward', 'playback speed'] }),
  defineTool(videoConvert, { id: 'video-converter', name: 'Video Converter', category: 'media',
    description: `Convert a video (MOV, MKV, AVI, WebM, GIF, ...) to MP4 (H.264 and AAC) or WebM (VP8 and Opus) at a chosen quality. ${FFMPEG}`,
    keywords: ['convert video', 'mov to mp4', 'webm to mp4', 'mp4 to webm', 'mkv to mp4', 'gif to mp4'] }),

  defineTool(videoToVertical, { id: 'video-to-vertical', name: 'Video to Vertical (9:16)', category: 'media',
    description: `Refit a landscape video to a tall 9:16 frame for Reels, Shorts or TikTok (or 4:5 or 1:1): the whole picture over a blurred copy of itself, on a plain colour, or cropped to fill; MP4 out, sound kept. ${FFMPEG}`,
    keywords: ['horizontal to vertical', 'landscape to portrait', '16:9 to 9:16', 'reels', 'shorts', 'tiktok', 'blur background', 'vertical video'] }),

  // Making videos
  defineTool(audioToVideo, { id: 'mp3-to-mp4', name: 'MP3 to MP4 (Audio with a Picture)', category: 'media',
    description: `Turn an audio file into an MP4 video that shows one still picture (or a plain colour) for its whole length, for uploading a song or podcast to a video site; H.264 and AAC. ${FFMPEG}`,
    keywords: ['mp3 to mp4', 'audio to video', 'song with picture', 'music video', 'youtube', 'album art', 'wav to mp4', 'podcast video'] }),
  defineTool(slideshow, { id: 'slideshow-maker', name: 'Slideshow Maker', category: 'media',
    description: `Make an MP4 slideshow from pictures: each shown for a set time with crossfades or cuts between them, fitted to the frame, with optional music that fades out at the end. ${FFMPEG}`,
    keywords: ['slideshow', 'photo slideshow', 'pictures to video', 'images to video', 'photo video', 'crossfade', 'music'] }),

  // Pictures
  defineTool(videoFrames, { id: 'video-frames', name: 'Video Frame Extractor', category: 'media',
    description: `Save frames from a video as PNG or JPEG, at listed times or every few seconds, optionally scaled; each seek is exact. ${FFMPEG}`,
    keywords: ['extract frames', 'screenshot', 'still', 'frame grab', 'video to image', 'video to png'] }),
  defineTool(videoThumbnails, { id: 'video-thumbnails', name: 'Video Thumbnail Sheet', category: 'media',
    description: `Make one PNG contact sheet of evenly spaced thumbnails from a video, in a grid with chosen size, gap and background. ${FFMPEG}`,
    keywords: ['thumbnails', 'contact sheet', 'storyboard', 'preview grid', 'video summary'] }),
  defineTool(videoToGif, { id: 'video-to-gif', name: 'Video to GIF', category: 'media',
    description: `Turn a video clip (up to 60 s) into an animated GIF with a chosen frame rate and width, using one 256-colour palette made from the clip. ${FFMPEG}`,
    keywords: ['video to gif', 'mp4 to gif', 'gif maker', 'animated gif', 'clip to gif'] }),
  defineTool(gifFrames, { id: 'gif-frames', name: 'GIF Frame Extractor', category: 'media',
    description: `Split an animated GIF into its frames as PNG or JPEG files, each the full picture as shown at that moment. ${FFMPEG}`,
    keywords: ['gif frames', 'split gif', 'gif to png', 'extract frames', 'animation frames'] }),

  // Notes (no FFmpeg needed)
  defineTool(frequencyToNote, { id: 'frequency-to-note', name: 'Frequency to Note', category: 'media',
    description: 'Name the musical note nearest to a frequency in hertz and how many cents sharp or flat it is (equal temperament, A4 = 440 Hz or another reference), and optionally the nearest string of a guitar, bass, ukulele or violin tuning.',
    keywords: ['frequency to note', 'hz to note', 'cents', 'pitch', 'tuning', 'note name', 'guitar string', 'sharp', 'flat'] }),
];
