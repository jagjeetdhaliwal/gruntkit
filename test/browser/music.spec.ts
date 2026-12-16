// The sound test, music and subtitle apps. What they play is recorded through
// audio-tap.ts and analysed; the microphone apps get a fake microphone that
// plays a known tone.
import type { Page } from '@playwright/test';
import { listen, onsets, peaks, rms, tapAudio } from './audio-tap.ts';
import { expect, openPage, test } from './helpers.ts';

test.beforeEach(async ({ page }) => {
  await tapAudio(page);
});

const near = (actual: number, expected: number, tolerance: number) => expect(Math.abs(actual - expected), `${actual} should be within ${tolerance} of ${expected}`).toBeLessThanOrEqual(tolerance);

/** getUserMedia gives a stream of a sine at `hz` and `level`, and asks nothing. */
async function fakeMicrophone(page: Page, hz: number, level: number): Promise<void> {
  await page.addInitScript(([tone, gainValue]) => {
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { configurable: true, writable: true, value: async () => {
      const ctx = new AudioContext();
      await ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      osc.frequency.value = tone!;
      const gain = ctx.createGain();
      gain.gain.value = gainValue!;
      const out = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(out);
      osc.start();
      return out.stream;
    } });
  }, [hz, level]);
}

test('speaker-test plays each side on its own channel', async ({ page }) => {
  await openPage(page, '/speaker-test');
  await page.getByRole('button', { name: 'Left', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Playing: left.');
  let sound = await listen(page, 900);
  near(peaks(sound.left, sound.rate)[0]!, 440, 2);
  expect(rms(sound.left)).toBeGreaterThan(0.02);
  expect(rms(sound.right)).toBeLessThan(rms(sound.left) / 50);

  await page.getByRole('button', { name: 'Right', exact: true }).click();
  await page.waitForTimeout(100);
  sound = await listen(page, 900);
  expect(rms(sound.left)).toBeLessThan(rms(sound.right) / 50);

  // Out of phase: the two sides are equal and opposite.
  await page.getByRole('button', { name: 'Out of phase' }).click();
  await page.waitForTimeout(300);
  sound = await listen(page, 500);
  expect(rms(sound.left)).toBeGreaterThan(0.02);
  const sum = sound.left.map((v, i) => v + sound.right[i]!);
  expect(rms(sum)).toBeLessThan(rms(sound.left) / 20);
  await page.getByRole('button', { name: 'Stop' }).click();
  // A short sound says when it is over.
  await page.getByRole('button', { name: 'Centre', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Done. Press a button to play another sound.');
});

test('virtual-piano plays the key pressed, by mouse or computer keyboard', async ({ page }) => {
  await openPage(page, '/virtual-piano');
  await expect(page.getByRole('button', { name: 'C4' })).toBeVisible();
  await page.getByLabel('Sound').selectOption('organ');
  await page.getByRole('button', { name: 'A4' }).hover();
  await page.mouse.down();
  await expect(page.getByRole('status')).toHaveText('A4 (440.0 Hz)');
  let sound = await listen(page, 500);
  near(peaks(sound.left, sound.rate)[0]!, 440, 2);
  await page.mouse.up();

  // K is the thirteenth key: C5.
  await page.keyboard.down('k');
  await expect(page.getByRole('status')).toHaveText('C5 (523.3 Hz)');
  await expect(page.getByRole('button', { name: 'C5' })).toHaveClass(/on/);
  sound = await listen(page, 500);
  near(peaks(sound.left, sound.rate)[0]!, 523.25, 2);
  await page.keyboard.up('k');
  await expect(page.getByRole('button', { name: 'C5' })).not.toHaveClass(/on/);

  // A key still held when the window loses focus is let go.
  await page.keyboard.down('d');
  await expect(page.getByRole('button', { name: 'E4' })).toHaveClass(/on/);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByRole('button', { name: 'E4' })).not.toHaveClass(/on/);
  await page.keyboard.up('d');
});

test('drum-machine plays the pattern at the set tempo and steps can be toggled', async ({ page }) => {
  await openPage(page, '/drum-machine');
  await page.getByLabel('Pattern').selectOption('four-on-the-floor');
  await expect(page.getByRole('button', { name: 'Kick step 5', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Kick step 3', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Kick step 3', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Kick step 3', exact: true }).click();
  // Only kicks: one every beat at 120 BPM is a hit every 0.5 s.
  for (const drum of ['Snare', 'Hi-hat', 'Clap']) for (let i = 1; i <= 16; i++) {
    const cell = page.getByRole('button', { name: `${drum} step ${i}`, exact: true });
    if (await cell.getAttribute('aria-pressed') === 'true') await cell.click();
  }
  await page.getByLabel('Tempo (beats per minute)').fill('120');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('status')).toHaveText('Playing.');
  await page.waitForTimeout(200);
  const sound = await listen(page, 3200);
  await page.getByRole('button', { name: 'Stop' }).click();
  // The steps are placed on the audio clock, so the gap between kicks is the same wherever in a beat the recording
  // happens to begin: it is measured from every starting point across one beat. A kick rings for 0.4 s and its
  // falling pitch can dip under the threshold, so bursts within 0.25 s of a hit belong to it, and a kick already
  // ringing when the recording begins is not counted (see onsets).
  for (let skip = 0; skip < 0.5; skip += 0.01) {
    const hits = onsets(sound.left.subarray(Math.round(skip * sound.rate)), sound.rate, 0.05, 0.25);
    expect(hits.length, `hits when the recording begins ${skip.toFixed(2)} s later`).toBeGreaterThanOrEqual(4);
    for (const [i, from] of hits.slice(1).entries()) near((from - hits[i]!) / sound.rate, 0.5, 0.03);
  }
});

test('hearing-test steps up through the tones and reports the highest heard', async ({ page }) => {
  await openPage(page, '/hearing-test');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByLabel('Frequency')).toHaveText('125 Hz');
  await page.waitForTimeout(200);
  let sound = await listen(page, 500);
  near(peaks(sound.left, sound.rate)[0]!, 125, 2);
  await page.getByRole('button', { name: 'I hear it' }).click();
  await page.getByRole('button', { name: 'I hear it' }).click();
  await page.getByRole('button', { name: 'I hear it' }).click();
  await expect(page.getByLabel('Frequency')).toHaveText('1 kHz');
  await page.waitForTimeout(200);
  sound = await listen(page, 500);
  near(peaks(sound.left, sound.rate)[0]!, 1000, 3);
  await page.getByRole('button', { name: 'I can\'t hear it' }).press('Enter');
  await expect(page.locator('.wa-result')).toHaveText(/^The highest tone you heard was 500 Hz\. That is well below normal at any age: check the volume/);
  // The answer buttons are now disabled, so focus moves to Start rather than the page.
  await expect(page.getByRole('button', { name: 'Start' })).toBeFocused();
});

test('ear-trainer plays an interval and marks the answer', async ({ page }) => {
  await openPage(page, '/ear-trainer');
  await page.getByLabel('Direction').selectOption('together');
  await page.getByRole('button', { name: 'New interval' }).click();
  await expect(page.locator('.wa-status')).toHaveText('Which interval was that?');
  await page.waitForTimeout(250);
  const sound = await listen(page, 700);
  const [a, b] = peaks(sound.left, sound.rate, 2);
  const semitones = Math.round(12 * Math.log2(Math.max(a!, b!) / Math.min(a!, b!)));
  const names: Record<number, string> = { 3: 'Minor 3rd', 4: 'Major 3rd', 5: 'Perfect 4th', 7: 'Perfect 5th', 12: 'Octave' };
  expect(Object.keys(names)).toContain(String(semitones));
  await page.locator('.wa-answers').getByRole('button', { name: names[semitones] }).click();
  await expect(page.locator('.wa-status')).toHaveText(new RegExp(`^Correct: ${names[semitones]} \\(`));
  await expect(page.getByLabel('Score')).toHaveText('1 of 1');
});

test('ear-trainer names the notes in the order they were played, even after the direction is changed', async ({ page }) => {
  await openPage(page, '/ear-trainer');
  for (const label of ['Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Perfect 5th']) await page.getByLabel(label, { exact: true }).uncheck();
  await page.getByLabel('Direction').selectOption('up');
  await page.getByRole('button', { name: 'New interval' }).click();
  await expect(page.locator('.wa-status')).toHaveText('Which interval was that?');
  await page.getByLabel('Direction').selectOption('down');
  await page.locator('.wa-answers').getByRole('button', { name: 'Octave' }).click();
  await expect(page.locator('.wa-status')).toHaveText(/^Correct: Octave \(\S+ up to \S+\)\.$/);
  // Played again, the notes come in the new direction, and the answer follows.
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.locator('.wa-answers').getByRole('button', { name: 'Octave' }).click();
  await expect(page.locator('.wa-status')).toHaveText(/^Correct: Octave \(\S+ down to \S+\)\.$/);
});

test('sound-meter reads the microphone level only after Start', async ({ page }) => {
  await fakeMicrophone(page, 1000, 0.5);
  await openPage(page, '/sound-meter');
  await expect(page.getByLabel('Digital level', { exact: true })).toHaveText('–');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.wa-status')).toHaveText(/^Listening\./);
  // A sine of amplitude 0.5 has an RMS of 0.354: 20 log10(0.354) = -9.0 dBFS, and 91 dB with the default 100 dB calibration.
  await expect(page.getByLabel('Digital level', { exact: true })).toHaveText(/^-9\.[0-2] dBFS$/);
  await expect(page.getByLabel('Level', { exact: true })).toHaveText('91 dB');
  // 91 dB is nearest heavy traffic (85), and loud enough for the hearing warning.
  await expect(page.getByText(/^About as loud as/)).toHaveText('About as loud as heavy traffic. Long exposure at this level can harm hearing.');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.wa-status')).toHaveText('Stopped. The microphone is off.');
  // The calibration is kept.
  const calibration = page.getByLabel('Calibration (dB added to the digital level)');
  await calibration.fill('90');
  await calibration.press('Tab');
  await page.reload();
  await expect(calibration).toHaveValue('90');
});

test('spectrum-analyzer finds the strongest frequency', async ({ page }) => {
  await fakeMicrophone(page, 1000, 0.3);
  await openPage(page, '/spectrum-analyzer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByLabel('Strongest frequency')).toHaveText(/^(99[5-9]|100[0-5])(\.\d)? Hz$/);
  await expect(page.getByLabel('Nearest note')).toHaveText(/^B5 \+2\d cents$/);
  await page.getByRole('button', { name: 'Stop' }).click();
});

test('subtitle-editor loads, edits, shifts and saves subtitles in another format', async ({ page }) => {
  await openPage(page, '/subtitle-editor');
  await page.getByLabel('Subtitles to load').fill('1\n00:00:01,000 --> 00:00:02,500\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n');
  await page.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByRole('status')).toHaveText('Loaded 2 lines of SubRip (SRT).');
  await page.getByLabel('Text of line 1').fill('Hello, <i>there</i>');
  await page.getByLabel('End of line 2').fill('0:00:04.250');
  await page.getByLabel('End of line 2').press('Tab');
  await page.getByLabel('Move every line by (seconds)').fill('1.5');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Moved every line later by 1.5 s.');
  await expect(page.getByLabel('Start of line 1')).toHaveValue('0:00:02.500');
  await page.getByLabel('Save as').selectOption('vtt');
  await expect(page.getByLabel('Result')).toHaveValue('WEBVTT\n\n00:00:02.500 --> 00:00:04.000\nHello, <i>there</i>\n\n00:00:04.500 --> 00:00:05.750\nBye\n');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save file' }).click();
  expect((await download).suggestedFilename()).toBe('subtitles.vtt');
  // Moving lines before 0:00 says what it did to them.
  await page.getByLabel('Move every line by (seconds)').fill('-3');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Moved every line earlier by 3 s. 1 line now starts at 0:00 and is shorter.');
  // A new line is the one selected, with its text ready to type.
  await page.getByRole('button', { name: 'Add line' }).click();
  await expect(page.getByLabel('Text of line 3')).toBeFocused();
  await page.getByRole('button', { name: 'Delete line 3' }).click();
  await expect(page.getByLabel('Text of line 3')).toHaveCount(0);
  // A file that is not text is refused without filling the box.
  await page.getByLabel('Open subtitles').setInputFiles({ name: 'broken.srt', mimeType: 'application/x-subrip', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d]) });
  await expect(page.getByRole('status')).toHaveText('broken.srt is not a subtitle file this editor can read (SRT, WebVTT, ASS/SSA, SBV, TTML or SCC).');
  await expect(page.getByLabel('Subtitles to load')).not.toHaveValue(/PNG/);
});
