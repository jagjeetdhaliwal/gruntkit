// The AI audio models and the data they need, fetched when a tool first runs instead of shipped:
// each file is pinned here by size and SHA-256 (of the file as used, after unpacking), and both
// the browser and Node check it before use, as with the other files in engines/heavy/vendor.ts.
// The website serves them from /vendor/<set>/<version>/ (R2 in production, vendor-build/ under
// vite dev and preview); the command line and MCP server download them from gruntkit.com on first
// use and keep them in the cache folder. scripts/fetch-audio-models.ts puts them in vendor-build/.
// Each set's version is the commit of its source repository, so every file can be traced back.
import type { VendorFile } from '../heavy/vendor.ts';

/** Where a set's files come from, and under what licence; shown on the tool pages and /agents. */
export interface ModelSource {
  set: string; version: string; files: VendorFile[]; licence: string; source: string; credit: string;
  /** The folder the files are downloaded from by scripts/fetch-audio-models.ts, and each file's path inside it. */
  base: string; path?: (file: VendorFile) => string;
}

const pin = (set: string, version: string, name: string, size: number, sha256: string, served = name): VendorFile => ({ set, version, name, served, size, sha256 });

/**
 * Basic Pitch (Apache-2.0, code and model, by Spotify's Audio Intelligence Lab): a small network that
 * hears the notes in audio, in its ONNX form as published in the repository.
 */
export const BASIC_PITCH_VERSION = 'fa5997a';
export const BASIC_PITCH_FILE = pin('basic-pitch', BASIC_PITCH_VERSION, 'nmp.onnx', 230444, '2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec');
export const BASIC_PITCH: ModelSource = {
  set: 'basic-pitch', version: BASIC_PITCH_VERSION, files: [BASIC_PITCH_FILE],
  base: 'https://raw.githubusercontent.com/spotify/basic-pitch/fa5997af0a8210982619003269994a1be25eddf3/basic_pitch/saved_models/icassp_2022/',
  licence: 'Apache-2.0', source: 'https://github.com/spotify/basic-pitch',
  credit: 'Basic Pitch by Spotify (Apache-2.0, code and model)',
};

/**
 * Spleeter's 2-stem model (MIT, by Deezer Research; weights from the v1.4.0 release), converted to ONNX
 * in half precision by the sherpa-onnx project (k2-fsa, Apache-2.0): one network for the voice and one
 * for the accompaniment, each 19.7 MB.
 */
export const SPLEETER_VERSION = '93ba771';
export const SPLEETER_FILES = {
  vocals: pin('spleeter', SPLEETER_VERSION, 'vocals.fp16.onnx', 19681017, '24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668'),
  accompaniment: pin('spleeter', SPLEETER_VERSION, 'accompaniment.fp16.onnx', 19681024, 'd14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0'),
} satisfies Record<string, VendorFile>;
export const SPLEETER: ModelSource = {
  set: 'spleeter', version: SPLEETER_VERSION, files: Object.values(SPLEETER_FILES),
  base: 'https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16/resolve/93ba771920ade509f8cbd6825b1a90856c797e08/',
  licence: 'MIT', source: 'https://github.com/deezer/spleeter',
  credit: 'Spleeter 2-stem model by Deezer Research (MIT), converted to ONNX by sherpa-onnx (k2-fsa)',
};

/** Kokoro's voices offered: the name, how it is shown, and its accent (which pronunciation dictionary it reads). */
export const KOKORO_VOICES = {
  af_heart: { label: 'Heart (American, female)', accent: 'us', size: 522240, sha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b' },
  af_bella: { label: 'Bella (American, female)', accent: 'us', size: 522240, sha256: 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b' },
  am_michael: { label: 'Michael (American, male)', accent: 'us', size: 522240, sha256: '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1' },
  am_fenrir: { label: 'Fenrir (American, male)', accent: 'us', size: 522240, sha256: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43' },
  bf_emma: { label: 'Emma (British, female)', accent: 'gb', size: 522240, sha256: '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73' },
  bm_george: { label: 'George (British, male)', accent: 'gb', size: 522240, sha256: 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc' },
} as const;
export type KokoroVoice = keyof typeof KOKORO_VOICES;
export type Accent = 'us' | 'gb';

/**
 * Kokoro-82M v1.0 (Apache-2.0, weights and voices, by hexgrad), in the 8-bit quantised ONNX form made by
 * the onnx-community for browsers (92 MB rather than 326 MB), with a few of its voices.
 */
export const KOKORO_VERSION = '1939ad2';
export const KOKORO_MODEL = pin('kokoro', KOKORO_VERSION, 'model_quantized.onnx', 92361116, 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478');
export const kokoroVoiceFile = (voice: KokoroVoice): VendorFile => pin('kokoro', KOKORO_VERSION, `${voice}.bin`, KOKORO_VOICES[voice].size, KOKORO_VOICES[voice].sha256);
export const KOKORO: ModelSource = {
  set: 'kokoro', version: KOKORO_VERSION, files: [KOKORO_MODEL, ...(Object.keys(KOKORO_VOICES) as KokoroVoice[]).map(kokoroVoiceFile)],
  base: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/',
  path: (file) => (file.name.endsWith('.onnx') ? `onnx/${file.name}` : `voices/${file.name}`),
  licence: 'Apache-2.0', source: 'https://huggingface.co/hexgrad/Kokoro-82M',
  credit: 'Kokoro-82M v1.0 by hexgrad (Apache-2.0, model and voices), in the 8-bit ONNX form by onnx-community',
};

/**
 * Misaki's English pronunciation dictionaries (Apache-2.0, by hexgrad), written in the phoneme alphabet
 * Kokoro was trained on: a "gold" and a larger "silver" list for American and for British English. They
 * are served gzipped. Words in neither are spelt out by rules (engines/audio-ai/phonemes.ts), so no
 * eSpeak (GPL) is needed.
 */
export const MISAKI_VERSION = 'fba1236';
export const MISAKI_FILES: Record<Accent, [VendorFile, VendorFile]> = {
  us: [
    pin('misaki', MISAKI_VERSION, 'us_gold.json', 3000469, 'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f', 'us_gold.json.gz'),
    pin('misaki', MISAKI_VERSION, 'us_silver.json', 3099517, 'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475', 'us_silver.json.gz'),
  ],
  gb: [
    pin('misaki', MISAKI_VERSION, 'gb_gold.json', 2838552, '29e62f4b60261c88f7f3c2c7811ca3825978948090b72d2b27d565b729282f71', 'gb_gold.json.gz'),
    pin('misaki', MISAKI_VERSION, 'gb_silver.json', 3663898, '48131e2d92ccc41655f4543e87e0f938e71463eb5a54be7f0693bb712ebb6bce', 'gb_silver.json.gz'),
  ],
};
export const MISAKI: ModelSource = {
  set: 'misaki', version: MISAKI_VERSION, files: [...MISAKI_FILES.us, ...MISAKI_FILES.gb],
  base: 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data/',
  licence: 'Apache-2.0', source: 'https://github.com/hexgrad/misaki',
  credit: 'Misaki pronunciation dictionaries by hexgrad (Apache-2.0)',
};

/** Every set, for the fetch and upload scripts, the dev server and the tests. */
export const AUDIO_MODEL_SETS: ModelSource[] = [BASIC_PITCH, SPLEETER, KOKORO, MISAKI];
