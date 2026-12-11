// Notes, tunings and the YIN pitch detector the guitar tuner uses.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectPitch, midiToHz, nearestNote, nearestString, noteMidi, TUNINGS, tuningById } from '../src/engines/media/notes.ts';

const RATE = 48000;

/** A plucked-string-like tone: a fundamental with weaker harmonics, and a little noise. */
function tone(hz: number, length = 4096, harmonics = [1, 0.6, 0.4, 0.25], noise = 0.01): Float32Array {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;
  return Float32Array.from({ length }, (_, i) => harmonics.reduce((sum, amp, k) => sum + amp * Math.sin((2 * Math.PI * hz * (k + 1) * i) / RATE + k), 0) * 0.3 + noise * random());
}

test('note names and MIDI numbers agree', () => {
  assert.equal(noteMidi('A4'), 69);
  assert.equal(noteMidi('E2'), 40);
  assert.equal(noteMidi('Eb2'), 39);
  assert.equal(noteMidi('F#3'), 54);
  assert.equal(noteMidi('B0'), 23);
  assert.equal(Math.round(midiToHz(40) * 1000) / 1000, 82.407);
  assert.deepEqual(nearestNote(261.63), { note: 'C4', flat: 'C4', midi: 60, targetHz: midiToHz(60), cents: nearestNote(261.63).cents });
  assert.ok(Math.abs(nearestNote(261.63).cents) < 0.05);
  assert.equal(nearestNote(277.18).flat, 'Db4');
});

test('every tuning names real notes, lowest string first', () => {
  for (const tuning of TUNINGS) {
    const pitches = tuning.strings.map(noteMidi);
    if (tuning.id.startsWith('ukulele')) continue; // re-entrant: the G is high
    assert.deepEqual([...pitches].sort((a, b) => a - b), pitches, tuning.id);
  }
});

test('nearestString picks the closest string in cents and says which way to turn', () => {
  const standard = tuningById('guitar-standard')!;
  assert.equal(nearestString(110, standard).note, 'A2');
  assert.ok(Math.abs(nearestString(110, standard).cents) < 1e-9);
  const low = nearestString(80, standard);
  assert.equal(low.note, 'E2');
  assert.ok(low.cents < -50, 'well flat');
  assert.equal(nearestString(147, tuningById('guitar-drop-d')!).note, 'D3');
});

test('detectPitch finds the fundamental of every guitar string within 0.1%', () => {
  for (const note of ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']) {
    const hz = midiToHz(noteMidi(note));
    const found = detectPitch(tone(hz), RATE);
    assert.ok(found, note);
    assert.ok(Math.abs(found.hz - hz) / hz < 0.001, `${note}: ${found.hz} against ${hz}`);
    assert.equal(nearestNote(found.hz).note, note.replace('b', ''));
  }
});

test('detectPitch is not fooled by a strong second harmonic, and reads a low bass string', () => {
  const found = detectPitch(tone(110, 4096, [0.5, 1, 0.3]), RATE);
  assert.ok(found && Math.abs(found.hz - 110) < 0.2, String(found?.hz));
  const bass = detectPitch(tone(41.2, 8192), RATE);
  assert.ok(bass && Math.abs(bass.hz - 41.2) < 0.1, String(bass?.hz));
});

test('detectPitch returns null for silence and for noise', () => {
  assert.equal(detectPitch(new Float32Array(4096), RATE), null);
  let seed = 3;
  const noise = Float32Array.from({ length: 4096 }, () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1);
  assert.equal(detectPitch(noise, RATE), null);
});
