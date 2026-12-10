import { binauralBeats, dtmfGenerator, frequencySweep, metronome, noiseGenerator, toneGenerator } from './audio.ts';
import { csvChart, csvStudio } from './csv.ts';
import { fontPairing } from './fonts.ts';
import { httpClient } from './http.ts';
import { browserInfo, keyboardTester } from './inspect.ts';
import { jsonStudio, jsonViewer } from './json.ts';
import { pdfPresentation, pdfViewer } from './pdf.ts';
import { cssPlayground, htmlPlayground, javascriptPlayground } from './playground.ts';
import { screenRecorder, voiceRecorder, webcamPhoto, webcamRecorder } from './recorders.ts';
import { pomodoroTimer, stopwatch, timer } from './timers.ts';
import type { WebApp } from './types.ts';
import { imageViewer, svgViewer } from './viewers.ts';

export const apps: WebApp[] = [
  csvStudio, csvChart, jsonStudio, jsonViewer,
  browserInfo, keyboardTester, htmlPlayground, cssPlayground, javascriptPlayground, httpClient,
  stopwatch, timer, pomodoroTimer,
  fontPairing, svgViewer,
  imageViewer,
  pdfViewer, pdfPresentation,
  screenRecorder, webcamRecorder, voiceRecorder, webcamPhoto,
  toneGenerator, noiseGenerator, frequencySweep, binauralBeats, dtmfGenerator, metronome,
];
