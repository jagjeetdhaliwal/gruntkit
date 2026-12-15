// Every browser app, in the order the site lists them, under the file of this folder that holds its code.
//
// This is the build's list: scripts/load-apps.ts reads it for the pages built ahead of time and for
// generated/apps-index.json, which tells the site each app's name, description and file. The site itself never
// imports this file, since that would put every app's code in front of one app's page: a page fetches the one file
// its app is in (appLoaders in ../app-files.ts, which names the same files; scripts/load-apps.ts holds the two together).
//
// An app whose code cannot be loaded outside a browser is listed by what it says of itself, which its file keeps
// apart for this (the -meta.ts files); the others are listed as they are.
import { binauralBeats, dtmfGenerator, frequencySweep, metronome, noiseGenerator, toneGenerator } from './audio.ts';
import { breathingMeta, deadPixelMeta, gamepadTesterMeta, mouseTestMeta, photoBoothMeta, reactionTimeMeta, refreshRateMeta } from './checks-meta.ts';
import { alarmClockMeta, eventCountdownMeta, fullscreenClockMeta, intervalTimerMeta } from './clocks-meta.ts';
import { csvChart, csvStudio } from './csv.ts';
import { clickSpeedMeta, flashcardsMeta, periodicTableMeta, symbolsMeta, typingTestMeta } from './everyday-meta.ts';
import { comicReaderMeta, epubReaderMeta, modelViewerMeta, stepViewerMeta } from './files-meta.ts';
import { fontPairing } from './fonts.ts';
import { bingoCallerMeta, chessClockMeta, scoreboardMeta, tallyCounterMeta } from './games-meta.ts';
import { httpClient } from './http.ts';
import { browserInfo, keyboardTester } from './inspect.ts';
import { jsonStudio, jsonViewer } from './json.ts';
import { protractorMeta, readingRulerMeta, responsiveTesterMeta, rulerMeta } from './measure-meta.ts';
import { csvSqlQueryMeta, diagramEditorMeta, gpxViewerMeta, graphingCalculatorMeta, latexEditorMeta, parquetViewerMeta, pdfAnnotateMeta, pdfEditorMeta, pdfOrganizerMeta, pdfStudioMeta, photoEditorMeta, pythonPlaygroundMeta, whiteboardMeta } from './meta.ts';
import { drumMachineMeta, earTrainerMeta, hearingTestMeta, soundMeterMeta, speakerTestMeta, spectrumAnalyzerMeta, subtitleEditorMeta, virtualPianoMeta } from './music-meta.ts';
import { pdfPresentation, pdfReadAloud, pdfViewer } from './pdf.ts';
import { pivotTableApp } from './pivot.ts';
import { habitTrackerMeta, kanbanBoardMeta, markdownSlidesMeta, mindMapMeta, teleprompterMeta, todoListMeta } from './planner-meta.ts';
import { cssPlayground, htmlPlayground, javascriptPlayground } from './playground.ts';
import { timesTablePracticeMeta } from './practice-meta.ts';
import { jqPlaygroundMeta, sqlPlaygroundMeta } from './query-meta.ts';
import { screenRecorder, voiceRecorder, webcamPhoto, webcamRecorder } from './recorders.ts';
import { pomodoroTimer, stopwatch, timer } from './timers.ts';
import { guitarTuner } from './tuner.ts';
import type { AppMeta } from './types.ts';
import { imageViewer, svgViewer } from './viewers.ts';
import { removeObjectMeta, webcamBackgroundMeta } from './vision-ai-meta.ts';
import { websocketTester } from './websocket.ts';

/** The apps of each file, by the file's name without ".ts". The order of the files, and of the apps in each, is the order the site lists them in. */
export const groups: Record<string, AppMeta[]> = {
  csv: [csvStudio, csvChart],
  pivot: [pivotTableApp],
  json: [jsonStudio, jsonViewer],
  query: [sqlPlaygroundMeta, jqPlaygroundMeta],
  inspect: [browserInfo, keyboardTester],
  playground: [htmlPlayground, cssPlayground, javascriptPlayground],
  http: [httpClient],
  websocket: [websocketTester],
  timers: [stopwatch, timer, pomodoroTimer],
  graph: [graphingCalculatorMeta],
  fonts: [fontPairing],
  viewers: [svgViewer, imageViewer],
  photo: [photoEditorMeta],
  'vision-ai': [removeObjectMeta, webcamBackgroundMeta],
  latex: [latexEditorMeta],
  whiteboard: [whiteboardMeta],
  pdf: [pdfViewer, pdfPresentation, pdfReadAloud],
  'pdf-organize': [pdfOrganizerMeta],
  'pdf-edit': [pdfEditorMeta, pdfAnnotateMeta, pdfStudioMeta],
  recorders: [screenRecorder, webcamRecorder, voiceRecorder, webcamPhoto],
  audio: [toneGenerator, noiseGenerator, frequencySweep, binauralBeats, dtmfGenerator, metronome],
  tuner: [guitarTuner],
  everyday: [symbolsMeta, typingTestMeta, clickSpeedMeta, flashcardsMeta],
  periodic: [periodicTableMeta],
  clocks: [alarmClockMeta, intervalTimerMeta, fullscreenClockMeta, eventCountdownMeta],
  practice: [timesTablePracticeMeta],
  games: [tallyCounterMeta, scoreboardMeta, chessClockMeta, bingoCallerMeta],
  measure: [rulerMeta, protractorMeta, readingRulerMeta, responsiveTesterMeta],
  books: [epubReaderMeta, comicReaderMeta],
  'model-viewer': [modelViewerMeta, stepViewerMeta],
  'subtitle-editor': [subtitleEditorMeta],
  music: [speakerTestMeta, soundMeterMeta, hearingTestMeta, spectrumAnalyzerMeta, virtualPianoMeta, drumMachineMeta, earTrainerMeta],
  planner: [todoListMeta, kanbanBoardMeta, habitTrackerMeta, mindMapMeta],
  diagram: [diagramEditorMeta],
  'gpx-viewer': [gpxViewerMeta],
  present: [teleprompterMeta, markdownSlidesMeta],
  checks: [reactionTimeMeta, deadPixelMeta, refreshRateMeta, mouseTestMeta, gamepadTesterMeta, breathingMeta, photoBoothMeta],
  python: [pythonPlaygroundMeta],
  'data-sql': [csvSqlQueryMeta, parquetViewerMeta],
};

export const apps: AppMeta[] = Object.values(groups).flat();
