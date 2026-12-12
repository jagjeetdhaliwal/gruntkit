// Speech from text with Kokoro-82M. The text becomes phonemes (phonemes.ts), cut into pieces the model
// says well; each piece is said in the chosen voice: a voice file holds one 256-number style for every
// length of input, and the style for the piece's length is used. The pieces are joined, at 24 kHz.
import { session, type AudioAiLibs } from './onnx.ts';
import { KOKORO_MODEL, KOKORO_VOICES, MISAKI_FILES, kokoroVoiceFile, type Accent, type KokoroVoice } from './models.ts';
import { phonemize, pieces, readLexicon, tokenize, type Lexicon } from './phonemes.ts';

export const SPEECH_RATE = 24000;
const STYLE = 256;

export interface SpeakResult { samples: Float32Array; phonemes: string; guessed: string[]; pieces: number }

const lexicons = new Map<Accent, Promise<Lexicon>>();
const voices = new Map<KokoroVoice, Promise<Float32Array>>();

function lexicon(accent: Accent, libs: AudioAiLibs): Promise<Lexicon> {
  let made = lexicons.get(accent);
  if (!made) {
    made = (async () => {
      const what = `the ${accent === 'gb' ? 'British' : 'American'} English pronunciation dictionary`;
      const [gold, silver] = await Promise.all(MISAKI_FILES[accent].map((file) => libs.file(file, what)));
      const text = new TextDecoder();
      return readLexicon(text.decode(gold), text.decode(silver));
    })();
    made.catch(() => lexicons.delete(accent));
    lexicons.set(accent, made);
  }
  return made;
}

function voiceStyles(voice: KokoroVoice, libs: AudioAiLibs): Promise<Float32Array> {
  let made = voices.get(voice);
  if (!made) {
    made = libs.file(kokoroVoiceFile(voice), `Kokoro's ${KOKORO_VOICES[voice].label.replace(/ \(.*/, '')} voice`).then((bytes) => new Float32Array(bytes.slice().buffer));
    made.catch(() => voices.delete(voice));
    voices.set(voice, made);
  }
  return made;
}

/** Phonemes only, for checking pronunciation without running the model. */
export async function textToPhonemes(text: string, voice: KokoroVoice, libs: AudioAiLibs) {
  return phonemize(text, await lexicon(KOKORO_VOICES[voice].accent, libs), KOKORO_VOICES[voice].accent === 'gb');
}

export async function speak(text: string, voice: KokoroVoice, speed: number, libs: AudioAiLibs): Promise<SpeakResult> {
  const accent = KOKORO_VOICES[voice].accent;
  const [words, styles, model] = await Promise.all([lexicon(accent, libs), voiceStyles(voice, libs), session(libs, KOKORO_MODEL, 'the Kokoro speech model')]);
  const ort = await libs.ort();
  const { phonemes, guessed } = phonemize(text, words, accent === 'gb');
  const parts = pieces(phonemes);
  const said: Float32Array[] = [];
  for (const [index, part] of parts.entries()) {
    if (parts.length > 1) libs.progress(`Speaking: part ${index + 1} of ${parts.length}…`);
    const ids = tokenize(part);
    if (!ids.length) continue;
    const rows = styles.length / STYLE;
    const row = Math.min(ids.length, rows - 1);
    const out = await model.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]),
      style: new ort.Tensor('float32', styles.slice(row * STYLE, (row + 1) * STYLE), [1, STYLE]),
      speed: new ort.Tensor('float32', Float32Array.of(speed), [1]),
    });
    said.push(Float32Array.from(out.waveform!.data as Float32Array));
  }
  const samples = new Float32Array(said.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of said) { samples.set(part, at); at += part.length; }
  return { samples, phonemes, guessed, pieces: parts.length };
}
