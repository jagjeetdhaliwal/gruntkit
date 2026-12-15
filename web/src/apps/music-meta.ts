// Names and descriptions of the sound, music and subtitle apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const subtitleEditorMeta: AppMeta = {
  id: 'subtitle-editor',
  name: 'Subtitle Editor',
  description: 'Open or paste subtitles (SRT, VTT, ASS, SBV, TTML or SCC), edit each line and its times beside your video, shift them all, and save in any of those formats.',
  category: 'media',
  keywords: ['srt editor', 'edit subtitles', 'subtitle maker', 'caption editor', 'vtt editor', 'subtitle timing'],
};

export const speakerTestMeta: AppMeta = {
  id: 'speaker-test',
  name: 'Speaker and Headphone Test',
  description: 'Check that your left and right speakers or headphones are the right way round, in phase, and how low your bass goes, with short test sounds.',
  category: 'media',
  keywords: ['left right speaker test', 'headphone test', 'stereo test', 'speaker phase test', 'bass test', 'audio test'],
};

export const soundMeterMeta: AppMeta = {
  id: 'sound-meter',
  name: 'Sound Level Meter',
  description: 'Measure how loud it is around you with your microphone: the level now, the peak and the average, analysed in your browser and never recorded.',
  category: 'media',
  keywords: ['decibel meter', 'db meter', 'noise meter', 'sound level', 'how loud', 'noise level app'],
};

export const hearingTestMeta: AppMeta = {
  id: 'hearing-test',
  name: 'Hearing Frequency Test',
  description: 'Find the highest pitch you can hear, in each ear or both, with tones from 125 Hz up to 20 kHz. A rough check, not a medical test.',
  category: 'media',
  keywords: ['hearing test', 'frequency hearing test', 'high frequency test', 'hearing age test', 'mosquito tone', 'tinnitus frequency'],
};

export const spectrumAnalyzerMeta: AppMeta = {
  id: 'spectrum-analyzer',
  name: 'Audio Spectrum Analyser',
  description: 'See the frequencies your microphone picks up as live bars, with the strongest frequency and its nearest note, analysed in your browser.',
  category: 'media',
  keywords: ['spectrum analyzer', 'frequency analyzer', 'fft', 'audio analyzer', 'real time spectrum', 'frequency meter'],
};

export const virtualPianoMeta: AppMeta = {
  id: 'virtual-piano',
  name: 'Virtual Piano',
  description: 'Play a two-octave piano with the mouse, a touch screen or your computer keyboard, with a choice of sounds and an octave shift.',
  category: 'media',
  keywords: ['online piano', 'piano keyboard', 'play piano', 'piano with keyboard', 'virtual keyboard instrument'],
};

export const drumMachineMeta: AppMeta = {
  id: 'drum-machine',
  name: 'Drum Machine',
  description: 'Program a 16-step beat with kick, snare, hi-hat and clap, set the tempo and swing, and start from a few ready-made patterns.',
  category: 'media',
  keywords: ['drum machine', 'beat maker', 'step sequencer', 'drum pattern', 'online drums', 'make a beat'],
};

export const earTrainerMeta: AppMeta = {
  id: 'ear-trainer',
  name: 'Ear Trainer: Intervals',
  description: 'Train your ear to name intervals: hear two notes, pick the interval, and see your score, with the intervals and direction you choose.',
  category: 'media',
  keywords: ['ear training', 'interval training', 'interval quiz', 'relative pitch', 'music theory practice'],
};
