// The sound apps, checked by ear: every connection to the speakers is recorded
// (audio-tap.ts) and the recording is analysed for pitch, colour and timing.
import type { Page } from '@playwright/test';
import { bursts, listen, noiseShape, peaks, rms, startRecording, stopRecording, tapAudio } from './audio-tap.ts';
import { expect, openPage, test } from './helpers.ts';

test.beforeEach(async ({ page }) => {
  await tapAudio(page);
});

/** Set a range input the way dragging it would. */
async function slide(page: Page, label: string, value: number): Promise<void> {
  await page.getByLabel(label, { exact: true }).evaluate((input: HTMLInputElement, v) => {
    input.value = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

const near = (actual: number, expected: number, tolerance: number) => expect(Math.abs(actual - expected), `${actual} should be within ${tolerance} of ${expected}`).toBeLessThanOrEqual(tolerance);

test('tone-generator plays the frequency, waveform and volume that are set', async ({ page }) => {
  await openPage(page, '/tone-generator');
  await page.getByLabel('Frequency (Hz)').fill('1000');
  await expect(page.locator('.wa-note')).toHaveText('Nearest note: B5 +21 cents');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('status')).toHaveText('Playing.');
  await page.waitForTimeout(300);

  let sound = await listen(page, 600);
  near(peaks(sound.left, sound.rate)[0]!, 1000, 1);
  // A sine at the starting volume: the slider's 45 % squared is a gain of about 0.2.
  near(rms(sound.left), 0.2 / Math.SQRT2, 0.02);
  expect(sound.right).toEqual(sound.left);

  await slide(page, 'Volume', 100);
  await page.waitForTimeout(250);
  sound = await listen(page, 400);
  near(rms(sound.left), 1 / Math.SQRT2, 0.05);

  await page.getByRole('button', { name: 'Octave up' }).click();
  await expect(page.getByLabel('Frequency (Hz)')).toHaveValue('2000');
  await page.waitForTimeout(250);
  sound = await listen(page, 500);
  near(peaks(sound.left, sound.rate)[0]!, 2000, 2);

  // A square wave has odd harmonics: the next strongest is three times the pitch.
  await page.getByLabel('Waveform').selectOption('square');
  await page.waitForTimeout(250);
  sound = await listen(page, 500);
  const [first, second] = peaks(sound.left, sound.rate, 2);
  near(first!, 2000, 2);
  near(second!, 6000, 6);

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toHaveText('Stopped.');
  await page.waitForTimeout(400);
  sound = await listen(page, 300);
  expect(rms(sound.left)).toBeLessThan(1e-4);
});

test('tone-generator shows the frequency it really plays when the box is out of range', async ({ page }) => {
  await openPage(page, '/tone-generator');
  const slider = page.getByRole('slider', { name: 'Frequency, coarse' });
  await expect(slider).toHaveAttribute('aria-valuetext', '440 hertz');
  const box = page.getByLabel('Frequency (Hz)');
  await box.fill('25000');
  await box.press('Tab');
  await expect(box).toHaveValue('20000');
  await expect(page.getByRole('status')).toHaveText('The highest this plays is 20000 Hz.');
  await expect(slider).toHaveAttribute('aria-valuetext', '20000 hertz');
  await page.getByRole('button', { name: 'Octave down' }).click();
  await expect(slider).toHaveAttribute('aria-valuetext', '10000 hertz');
});

test('noise-generator plays broadband noise of the chosen colour', async ({ page }) => {
  await openPage(page, '/noise-generator');
  await page.getByRole('button', { name: 'Play' }).click();
  // White noise is flat per hertz, pink falls 3 dB per octave and brown 6 dB.
  for (const [colour, slope] of [['pink', -3], ['white', 0], ['brown', -6]] as const) {
    await page.getByLabel('Colour').selectOption(colour);
    await page.waitForTimeout(400);
    const sound = await listen(page, 2000);
    // Brown noise is integrated with a slight leak, which flattens it below about 150 Hz, so it is measured higher up.
    const shape = noiseShape(sound.left, sound.rate, colour === 'brown' ? 500 : 125, 8000);
    near(shape.slope, slope, 0.6);
    // Broadband: every octave band sits close to the line, with no tone standing out.
    expect(shape.spread, `${colour} noise bands stray from a straight slope`).toBeLessThan(1.5);
  }
});

test('frequency-sweep glides from the start frequency to the end one', async ({ page }) => {
  await openPage(page, '/frequency-sweep');
  await page.getByLabel('From (Hz)').fill('200');
  await page.getByLabel('To (Hz)').fill('3200');
  await page.getByLabel('Length (seconds)').fill('4');

  for (const curve of ['log', 'linear'] as const) {
    await page.getByLabel('Glide').selectOption(curve);
    await page.getByRole('button', { name: 'Play sweep' }).click();
    await page.waitForTimeout(500);
    const sound = await listen(page, 2500);
    const step = Math.round(sound.rate * 0.1);
    const track: [number, number][] = [];
    for (let at = 0; at + step <= sound.left.length; at += step) track.push([at / sound.rate, peaks(sound.left, sound.rate, 1, at, step)[0]!]);
    // It rises the whole time.
    for (let i = 1; i < track.length; i++) expect(track[i]![1], `step ${i} of the ${curve} sweep`).toBeGreaterThan(track[i - 1]![1]);
    // At the planned rate: one octave a second for 200 to 3200 Hz in 4 s, or 750 Hz a second.
    const xs = track.map(([t]) => t);
    const ys = track.map(([, hz]) => (curve === 'log' ? Math.log2(hz) : hz));
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    const rate = xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    near(rate, curve === 'log' ? 1 : 750, curve === 'log' ? 0.05 : 40);
    await expect(page.getByRole('status')).toHaveText('Sweep finished.', { timeout: 5000 });
  }
});

test('binaural-beats plays the two tones a beat apart, one in each ear', async ({ page }) => {
  await openPage(page, '/binaural-beats');
  await page.getByLabel('Centre tone (Hz)').fill('300');
  await page.getByLabel('Beat (Hz)').fill('8');
  await expect(page.locator('.wa-note').first()).toHaveText('Left ear 296.00 Hz, right ear 304.00 Hz.');
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForTimeout(400);
  const sound = await listen(page, 1500);
  const left = peaks(sound.left, sound.rate)[0]!;
  const right = peaks(sound.right, sound.rate)[0]!;
  near(left, 296, 0.3);
  near(right, 304, 0.3);
  near(right - left, 8, 0.2);
  // Each ear hears only its own tone.
  expect(peaks(sound.left, sound.rate, 2)[1] ?? 0).not.toBeCloseTo(304, 0);
});

test('dtmf-generator plays the two frequencies of each key', async ({ page }) => {
  await openPage(page, '/dtmf-generator');
  const pairs: Record<string, [number, number]> = { '1': [697, 1209], '5': [770, 1336], '9': [852, 1477], '#': [941, 1477], D: [941, 1633] };
  const check = (samples: Float64Array, rate: number, from: number, to: number, key: string) => {
    const found = peaks(samples, rate, 2, from, to - from).sort((a, b) => a - b);
    near(found[0]!, pairs[key]![0], pairs[key]![0] * 0.01);
    near(found[1]!, pairs[key]![1], pairs[key]![1] * 0.01);
  };

  // One key from the pad (the first press opens the audio, so it is pressed twice).
  await page.getByRole('button', { name: /^5,/ }).click();
  await page.waitForTimeout(800);
  await startRecording(page, 1500);
  await page.getByRole('button', { name: /^5,/ }).click();
  await expect(page.getByRole('status')).toHaveText('5: 770 Hz + 1336 Hz');
  let sound = await stopRecording(page);
  let tones = bursts(sound.left, sound.rate);
  expect(tones).toHaveLength(1);
  near((tones[0]![1] - tones[0]![0]) / sound.rate, 0.18, 0.015);
  check(sound.left, sound.rate, tones[0]![0], tones[0]![1], '5');

  // A dialled sequence: each tone in order, with the tone and gap lengths that were set.
  await page.getByLabel('Sequence').fill('1#9 D');
  await page.getByLabel('Tone length (ms)').fill('200');
  await page.getByLabel('Gap (ms)').fill('150');
  await startRecording(page, 2500);
  await page.getByRole('button', { name: 'Play sequence' }).click();
  await expect(page.getByRole('status')).toHaveText('Playing 4 tones: 1#9D');
  sound = await stopRecording(page);
  tones = bursts(sound.left, sound.rate);
  expect(tones).toHaveLength(4);
  tones.forEach(([from, to], i) => {
    near((to - from) / sound.rate, 0.2, 0.015);
    if (i > 0) near((from - tones[i - 1]![1]) / sound.rate, 0.15, 0.015);
    check(sound.left, sound.rate, from, to, '1#9D'[i]!);
  });
});

test('dtmf-generator lets go of every key\'s audio nodes once the sequence has played', async ({ page }) => {
  // Every app node that is connected to another and not yet disconnected, by kind.
  await page.addInitScript(() => {
    const live = new Set<AudioNode>();
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
    const disconnect = AudioNode.prototype.disconnect as (this: AudioNode, ...args: unknown[]) => void;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) { live.add(this); return connect.apply(this, args); } as typeof AudioNode.prototype.connect;
    AudioNode.prototype.disconnect = function (this: AudioNode, ...args: unknown[]) { if (args.length === 0) live.delete(this); disconnect.apply(this, args); } as typeof AudioNode.prototype.disconnect;
    (window as typeof window & { __connected?: () => Record<string, number> }).__connected = () => {
      const kinds: Record<string, number> = {};
      for (const node of live) kinds[node.constructor.name] = (kinds[node.constructor.name] ?? 0) + 1;
      return kinds;
    };
  });
  await openPage(page, '/dtmf-generator');
  const connected = () => page.evaluate(() => (window as typeof window & { __connected?: () => Record<string, number> }).__connected!());
  // One key opens the audio; once it has played, what stays connected is the app's way to the speakers.
  await page.getByRole('button', { name: /^5,/ }).click();
  await expect.poll(async () => (await connected()).OscillatorNode ?? 0).toBe(0);
  const settled = await connected();
  await page.getByLabel('Sequence').fill('1234');
  await page.getByLabel('Tone length (ms)').fill('40');
  await page.getByLabel('Gap (ms)').fill('20');
  await page.getByRole('button', { name: 'Play sequence' }).click();
  await expect(page.getByRole('status')).toHaveText('Done: played 4 tones.');
  await expect.poll(connected).toEqual(settled);
});

test('metronome clicks at the set tempo with the first beat of each bar accented', async ({ page }) => {
  await openPage(page, '/metronome');
  await page.getByLabel('Tempo (beats per minute)').fill('150');
  await page.getByLabel('Beats in a bar').fill('3');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForTimeout(200);
  const sound = await listen(page, 2600);
  await page.getByRole('button', { name: 'Stop' }).click();
  const clicks = bursts(sound.left, sound.rate, 0.01);
  expect(clicks.length).toBeGreaterThanOrEqual(5);
  // 150 beats a minute is one click every 0.4 s. Clicks are placed on the audio clock, so the
  // typical gap is exact; a single one can come late if the page stalls longer than the look-ahead.
  const gaps = clicks.slice(1).map(([from], i) => (from - clicks[i]![0]) / sound.rate);
  near(gaps.toSorted((a, b) => a - b)[Math.floor(gaps.length / 2)]!, 0.4, 0.002);
  for (const gap of gaps) near(gap, 0.4, 0.025);
  // Accented clicks are higher (1568 Hz against 1047 Hz) and come every third beat.
  const pitch = clicks.map(([from]) => peaks(sound.left, sound.rate, 1, from, Math.round(sound.rate * 0.03))[0]!);
  const accented = pitch.map((hz) => Math.abs(hz - 1568) < 30);
  for (const hz of pitch) expect(Math.min(Math.abs(hz - 1568), Math.abs(hz - 1047))).toBeLessThan(30);
  const first = accented.indexOf(true);
  expect(first).toBeGreaterThanOrEqual(0);
  accented.forEach((strong, i) => expect(strong, `click ${i}`).toBe((i - first) % 3 === 0));
});

test('metronome shows the tempo it uses when the typed one is out of range', async ({ page }) => {
  await openPage(page, '/metronome');
  const box = page.getByLabel('Tempo (beats per minute)');
  await box.fill('500');
  await box.press('Tab');
  await expect(box).toHaveValue('300');
  await expect(page.getByLabel('Tempo slider')).toHaveValue('300');
  await expect(page.locator('.app [role=status]').first()).toHaveText('Tempo must be 30 to 300 beats per minute, so 300 is used.');
  const perBar = page.getByLabel('Beats in a bar');
  await perBar.fill('0');
  await perBar.press('Tab');
  await expect(perBar).toHaveValue('1');
});

/** Stand in for the microphone: getUserMedia gives a stream from an oscillator the test can retune. */
async function fakeMicrophone(page: Page, hz: number): Promise<void> {
  await page.addInitScript((start) => {
    const state = { hz: start, osc: undefined as OscillatorNode | undefined };
    (window as unknown as { setTone: (hz: number) => void }).setTone = (value) => {
      state.hz = value;
      if (state.osc) state.osc.frequency.value = value;
    };
    // Replaced on the prototype: WebKit ignores an assignment to the instance and keeps its own mock microphone.
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { configurable: true, writable: true, value: async () => {
      const ctx = new AudioContext();
      await ctx.resume().catch(() => {});
      // A sawtooth has every harmonic, as a plucked string does, so octave mistakes would show.
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = state.hz;
      const out = ctx.createMediaStreamDestination();
      const gain = ctx.createGain();
      gain.gain.value = 0.3;
      osc.connect(gain).connect(out);
      osc.start();
      state.osc = osc;
      return out.stream;
    } });
  }, hz);
}

const setTone = (page: Page, hz: number) => page.evaluate((value) => (window as unknown as { setTone: (hz: number) => void }).setTone(value), hz);

test('guitar-tuner names the string it hears and says which way to turn the peg', async ({ page }) => {
  await fakeMicrophone(page, 110);
  await openPage(page, '/guitar-tuner');
  await expect(page.getByLabel('Tuning')).toHaveValue('guitar-standard');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.wa-status')).toHaveText('Listening. Play one string at a time and let it ring.');
  await expect(page.getByLabel('Note', { exact: true })).toHaveText('A2');
  await expect(page.getByLabel('Advice')).toHaveText('In tune');
  await expect(page.getByRole('button', { name: 'A2 110.0 Hz' })).toHaveClass(/wa-tuner-on/);

  // 113 Hz is 1200 x log2(113 / 110) = 46.6 cents above A2.
  await setTone(page, 113);
  await expect(page.getByLabel('Advice')).toHaveText('Tune down');
  await expect(page.getByLabel('Cents', { exact: true })).toHaveText(/^\+4[5-8] cents$/);
  await setTone(page, 80);
  await expect(page.getByLabel('Note', { exact: true })).toHaveText('E2');
  await expect(page.getByLabel('Advice')).toHaveText('Tune up');

  // Any note: middle C.
  await page.getByLabel('Tuning').selectOption('chromatic');
  await setTone(page, 261.63);
  await expect(page.getByLabel('Note', { exact: true })).toHaveText('C4');
  await expect(page.getByLabel('Advice')).toHaveText('In tune');

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.wa-status')).toHaveText('Stopped. The microphone is off.');
});

test('bass-tuner and ukulele-tuner start with their own tuning', async ({ page }) => {
  await openPage(page, '/bass-tuner');
  await expect(page.getByLabel('Tuning')).toHaveValue('bass-standard');
  await expect(page.getByRole('group', { name: 'Strings' }).getByRole('button')).toHaveText(['E1 41.2 Hz', 'A1 55.0 Hz', 'D2 73.4 Hz', 'G2 98.0 Hz']);
  await openPage(page, '/ukulele-tuner');
  await expect(page.getByLabel('Tuning')).toHaveValue('ukulele-standard');
});
