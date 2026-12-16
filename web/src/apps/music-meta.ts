// Names and descriptions of the sound, music and subtitle apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const subtitleEditorMeta: AppMeta = {
  id: 'subtitle-editor',
  name: 'Subtitle Editor',
  description: 'Open or paste subtitles (SRT, VTT, ASS, SBV, TTML or SCC), edit each line and its times beside your video, shift them all, and save in any of those formats.',
  category: 'media',
  keywords: ['srt editor', 'edit subtitles', 'subtitle maker', 'caption editor', 'vtt editor', 'subtitle timing'],
  features: [
    'Open a file or paste subtitles; the format is detected',
    "Edit each line's start, end and text in a table",
    'Add and delete lines',
    'Preview over a local video, with the current line highlighted',
    "Set a line's start or end from the video time",
    'Shift every line earlier or later by any number of seconds',
    'Copy the result',
  ],
  opens: ['.srt,.vtt,.ass,.ssa,.sbv,.ttml,.dfxp,.xml,.scc,.txt', 'video/*'],
  saves: ['SRT', 'VTT', 'ASS', 'SBV', 'TTML', 'SCC'],
};

export const speakerTestMeta: AppMeta = {
  id: 'speaker-test',
  name: 'Speaker and Headphone Test',
  description: 'Check that your left and right speakers or headphones are the right way round, in phase, and how low your bass goes, with short test sounds.',
  category: 'media',
  keywords: ['left right speaker test', 'headphone test', 'stereo test', 'speaker phase test', 'bass test', 'audio test'],
  features: [
    'Left, centre and right test tones',
    'Sweep from left to right',
    'In-phase and out-of-phase tests to find swapped speaker wires',
    'Bass sweep from 200 down to 20 Hz with the frequency shown',
    'Volume control that starts low',
    'Stop button',
  ],
};

export const soundMeterMeta: AppMeta = {
  id: 'sound-meter',
  name: 'Sound Level Meter',
  description: 'Measure how loud it is around you with your microphone: the level now, the peak and the average, analysed in your browser and never recorded.',
  category: 'media',
  keywords: ['decibel meter', 'db meter', 'noise meter', 'sound level', 'how loud', 'noise level app'],
  features: [
    'Level now, peak and energy average (like Leq) in dB',
    'Digital level in dBFS',
    'Compares the level with everyday sounds',
    'Warns at 85 dB and above',
    'Calibration offset from 60 to 140 dB',
    'Reset the peak and average',
  ],
};

export const hearingTestMeta: AppMeta = {
  id: 'hearing-test',
  name: 'Hearing Frequency Test',
  description: 'Find the highest pitch you can hear, in each ear or both, with tones from 125 Hz up to 20 kHz. A rough check, not a medical test.',
  category: 'media',
  keywords: ['hearing test', 'frequency hearing test', 'high frequency test', 'hearing age test', 'mosquito tone', 'tinnitus frequency'],
  features: [
    '17 tones from 125 Hz to 20 kHz',
    'Test both ears, the left or the right',
    'Play each tone again',
    'Highest tone heard, with typical ages for that limit',
    'Starts at a low volume',
  ],
};

export const spectrumAnalyzerMeta: AppMeta = {
  id: 'spectrum-analyzer',
  name: 'Audio Spectrum Analyser',
  description: 'See the frequencies your microphone picks up as live bars, with the strongest frequency and its nearest note, analysed in your browser.',
  category: 'media',
  keywords: ['spectrum analyzer', 'frequency analyzer', 'fft', 'audio analyzer', 'real time spectrum', 'frequency meter'],
  features: [
    'Live frequency bars from 20 Hz up to 20 kHz',
    'Logarithmic or linear frequency scale',
    'Strongest frequency, interpolated between bins',
    'Nearest note with its offset in cents',
    'Hold peaks and clear them',
  ],
};

export const virtualPianoMeta: AppMeta = {
  id: 'virtual-piano',
  name: 'Virtual Piano',
  description: 'Play a two-octave piano with the mouse, a touch screen or your computer keyboard, with a choice of sounds and an octave shift.',
  category: 'media',
  keywords: ['online piano', 'piano keyboard', 'play piano', 'piano with keyboard', 'virtual keyboard instrument'],
  features: [
    'Two octaves (24 keys) played by mouse, touch or computer keyboard',
    'Piano, organ, synth or chiptune sound',
    'Lowest octave from 1 to 7',
    'Sustain so notes ring after release',
    'Shows the note name and frequency',
    'Volume control',
  ],
  keys: [{ on: ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'", ']', 'z', 'x', 'c', 'v', 'b'], does: 'play the 24 keys from low to high' }],
};

export const drumMachineMeta: AppMeta = {
  id: 'drum-machine',
  name: 'Drum Machine',
  description: 'Program a 16-step beat with kick, snare, hi-hat and clap, set the tempo and swing, and start from a few ready-made patterns.',
  category: 'media',
  keywords: ['drum machine', 'beat maker', 'step sequencer', 'drum pattern', 'online drums', 'make a beat'],
  features: [
    '16 steps for kick, snare, hi-hat and clap',
    'Tempo from 40 to 240 beats a minute',
    'Swing up to 60%',
    'Rock, four-on-the-floor and hip-hop patterns to start from',
    'The beat is kept in the page address, so a link shares it',
    'Clear all steps',
  ],
};

export const earTrainerMeta: AppMeta = {
  id: 'ear-trainer',
  name: 'Ear Trainer: Intervals',
  description: 'Train your ear to name intervals: hear two notes, pick the interval, and see your score, with the intervals and direction you choose.',
  category: 'media',
  keywords: ['ear training', 'interval training', 'interval quiz', 'relative pitch', 'music theory practice'],
  features: [
    'All 12 intervals from minor 2nd to octave, chosen by you',
    'Rising, falling or together',
    'Play the interval again',
    'Names the notes after each answer',
    'Running score with reset',
  ],
};
