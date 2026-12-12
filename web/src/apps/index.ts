import { alarmClockMeta, eventCountdownMeta, fullscreenClockMeta, intervalTimerMeta } from './clocks-meta.ts';
import { binauralBeats, dtmfGenerator, frequencySweep, metronome, noiseGenerator, toneGenerator } from './audio.ts';
import { breathingMeta, deadPixelMeta, gamepadTesterMeta, mouseTestMeta, photoBoothMeta, reactionTimeMeta, refreshRateMeta } from './checks-meta.ts';
import { csvChart, csvStudio } from './csv.ts';
import { clickSpeedMeta, flashcardsMeta, periodicTableMeta, symbolsMeta, typingTestMeta } from './everyday-meta.ts';
import { comicReaderMeta, epubReaderMeta, modelViewerMeta, stepViewerMeta } from './files-meta.ts';
import { fontPairing } from './fonts.ts';
import { bingoCallerMeta, chessClockMeta, scoreboardMeta, tallyCounterMeta } from './games-meta.ts';
import { httpClient } from './http.ts';
import { browserInfo, keyboardTester } from './inspect.ts';
import { jsonStudio, jsonViewer } from './json.ts';
import { lazyApp } from './lazy.ts';
import { protractorMeta, readingRulerMeta, responsiveTesterMeta, rulerMeta } from './measure-meta.ts';
import { drumMachineMeta, earTrainerMeta, hearingTestMeta, soundMeterMeta, speakerTestMeta, spectrumAnalyzerMeta, subtitleEditorMeta, virtualPianoMeta } from './music-meta.ts';
import { graphingCalculatorMeta, latexEditorMeta, pdfAnnotateMeta, pdfEditorMeta, pdfOrganizerMeta, pdfStudioMeta, photoEditorMeta, whiteboardMeta, diagramEditorMeta, gpxViewerMeta, pythonPlaygroundMeta, csvSqlQueryMeta, parquetViewerMeta } from './meta.ts';
import { pivotTableApp } from './pivot.ts';
import { jqPlaygroundMeta, sqlPlaygroundMeta } from './query-meta.ts';
import { habitTrackerMeta, kanbanBoardMeta, markdownSlidesMeta, mindMapMeta, teleprompterMeta, todoListMeta } from './planner-meta.ts';
import { timesTablePracticeMeta } from './practice-meta.ts';
import { pdfPresentation, pdfReadAloud, pdfViewer } from './pdf.ts';
import { cssPlayground, htmlPlayground, javascriptPlayground } from './playground.ts';
import { screenRecorder, voiceRecorder, webcamPhoto, webcamRecorder } from './recorders.ts';
import { pomodoroTimer, stopwatch, timer } from './timers.ts';
import { guitarTuner } from './tuner.ts';
import type { WebApp } from './types.ts';
import { imageViewer, svgViewer } from './viewers.ts';
import { removeObjectMeta, webcamBackgroundMeta } from './vision-ai-meta.ts';
import { websocketTester } from './websocket.ts';

export const apps: WebApp[] = [
  csvStudio, csvChart, pivotTableApp, jsonStudio, jsonViewer,
  lazyApp(sqlPlaygroundMeta, async () => (await import('./query.ts')).sqlPlayground),
  lazyApp(jqPlaygroundMeta, async () => (await import('./query.ts')).jqPlayground),
  browserInfo, keyboardTester, htmlPlayground, cssPlayground, javascriptPlayground, httpClient, websocketTester,
  stopwatch, timer, pomodoroTimer,
  lazyApp(graphingCalculatorMeta, async () => (await import('./graph.ts')).graphingCalculator),
  fontPairing, svgViewer,
  imageViewer,
  lazyApp(photoEditorMeta, async () => (await import('./photo.ts')).photoEditor),
  lazyApp(removeObjectMeta, async () => (await import('./vision-ai.ts')).removeObjectApp),
  lazyApp(webcamBackgroundMeta, async () => (await import('./vision-ai.ts')).webcamBackgroundApp),
  lazyApp(latexEditorMeta, async () => (await import('./latex.ts')).latexEditor),
  lazyApp(whiteboardMeta, async () => (await import('./whiteboard.ts')).whiteboard),
  pdfViewer, pdfPresentation, pdfReadAloud,
  lazyApp(pdfOrganizerMeta, async () => (await import('./pdf-organize.ts')).pdfOrganizer),
  lazyApp(pdfEditorMeta, async () => (await import('./pdf-edit.ts')).pdfEditor),
  lazyApp(pdfAnnotateMeta, async () => (await import('./pdf-edit.ts')).pdfAnnotate),
  lazyApp(pdfStudioMeta, async () => (await import('./pdf-edit.ts')).pdfStudio),
  screenRecorder, webcamRecorder, voiceRecorder, webcamPhoto,
  toneGenerator, noiseGenerator, frequencySweep, binauralBeats, dtmfGenerator, metronome, guitarTuner,
  lazyApp(symbolsMeta, async () => (await import('./everyday.ts')).symbolsCopyPaste),
  lazyApp(typingTestMeta, async () => (await import('./everyday.ts')).typingTest),
  lazyApp(clickSpeedMeta, async () => (await import('./everyday.ts')).clickSpeedTest),
  lazyApp(flashcardsMeta, async () => (await import('./everyday.ts')).flashcards),
  lazyApp(periodicTableMeta, async () => (await import('./periodic.ts')).periodicTable),
  lazyApp(alarmClockMeta, async () => (await import('./clocks.ts')).alarmClock),
  lazyApp(intervalTimerMeta, async () => (await import('./clocks.ts')).intervalTimer),
  lazyApp(fullscreenClockMeta, async () => (await import('./clocks.ts')).fullscreenClock),
  lazyApp(eventCountdownMeta, async () => (await import('./clocks.ts')).eventCountdown),
  lazyApp(timesTablePracticeMeta, async () => (await import('./practice.ts')).timesTablePractice),
  lazyApp(tallyCounterMeta, async () => (await import('./games.ts')).tallyCounter),
  lazyApp(scoreboardMeta, async () => (await import('./games.ts')).scoreboard),
  lazyApp(chessClockMeta, async () => (await import('./games.ts')).chessClock),
  lazyApp(bingoCallerMeta, async () => (await import('./games.ts')).bingoCaller),
  lazyApp(rulerMeta, async () => (await import('./measure.ts')).ruler),
  lazyApp(protractorMeta, async () => (await import('./measure.ts')).protractor),
  lazyApp(readingRulerMeta, async () => (await import('./measure.ts')).readingRuler),
  lazyApp(responsiveTesterMeta, async () => (await import('./measure.ts')).responsiveTester),
  lazyApp(epubReaderMeta, async () => (await import('./books.ts')).epubReader),
  lazyApp(comicReaderMeta, async () => (await import('./books.ts')).comicReader),
  lazyApp(modelViewerMeta, async () => (await import('./model-viewer.ts')).modelViewer),
  lazyApp(stepViewerMeta, async () => (await import('./model-viewer.ts')).stepViewer),
  lazyApp(subtitleEditorMeta, async () => (await import('./subtitle-editor.ts')).subtitleEditor),
  lazyApp(speakerTestMeta, async () => (await import('./music.ts')).speakerTest),
  lazyApp(soundMeterMeta, async () => (await import('./music.ts')).soundMeter),
  lazyApp(hearingTestMeta, async () => (await import('./music.ts')).hearingTest),
  lazyApp(spectrumAnalyzerMeta, async () => (await import('./music.ts')).spectrumAnalyzer),
  lazyApp(virtualPianoMeta, async () => (await import('./music.ts')).virtualPiano),
  lazyApp(drumMachineMeta, async () => (await import('./music.ts')).drumMachine),
  lazyApp(earTrainerMeta, async () => (await import('./music.ts')).earTrainer),
  lazyApp(todoListMeta, async () => (await import('./planner.ts')).todoList),
  lazyApp(kanbanBoardMeta, async () => (await import('./planner.ts')).kanbanBoard),
  lazyApp(habitTrackerMeta, async () => (await import('./planner.ts')).habitTracker),
  lazyApp(mindMapMeta, async () => (await import('./planner.ts')).mindMap),
  lazyApp(diagramEditorMeta, async () => (await import('./diagram.ts')).diagramEditor),
  lazyApp(gpxViewerMeta, async () => (await import('./gpx-viewer.ts')).gpxViewer),
  lazyApp(teleprompterMeta, async () => (await import('./present.ts')).teleprompter),
  lazyApp(markdownSlidesMeta, async () => (await import('./present.ts')).markdownSlides),
  lazyApp(reactionTimeMeta, async () => (await import('./checks.ts')).reactionTimeTest),
  lazyApp(deadPixelMeta, async () => (await import('./checks.ts')).deadPixelTest),
  lazyApp(refreshRateMeta, async () => (await import('./checks.ts')).refreshRateTest),
  lazyApp(mouseTestMeta, async () => (await import('./checks.ts')).mouseTest),
  lazyApp(gamepadTesterMeta, async () => (await import('./checks.ts')).gamepadTester),
  lazyApp(breathingMeta, async () => (await import('./checks.ts')).breathingExercise),
  lazyApp(photoBoothMeta, async () => (await import('./checks.ts')).photoBooth),
  lazyApp(pythonPlaygroundMeta, async () => (await import('./python.ts')).pythonPlayground),
  lazyApp(csvSqlQueryMeta, async () => (await import('./data-sql.ts')).csvSqlQuery),
  lazyApp(parquetViewerMeta, async () => (await import('./data-sql.ts')).parquetViewer),
];
