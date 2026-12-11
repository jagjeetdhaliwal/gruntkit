// The translation models the offline translator uses: Mozilla's Firefox Translations models
// (MPL-2.0, https://github.com/mozilla/firefox-translations-models), the "tiny" size made for
// browsers. Each language pair has three files: the model, a lexical shortlist and a
// SentencePiece vocabulary. The repository's own copies have left Git LFS, so
// scripts/fetch-translation-models.ts takes the same files (the model hashes match the
// repository's metadata.json) from the bucket bergamot-translator 0.4 reads its registry from,
// checks each SHA-256 and gzips them. The website serves them from
// /vendor/translate-models/<version>/ (R2 in production, vendor-build/ under vite dev and preview).
// Kept apart from the engine so the worker, the scripts and web/worker.js tests can read the list.

/** Where the files are downloaded from: the bergamot-models-sandbox bucket, registry 0.3.3. */
export const MODELS_BASE = 'https://storage.googleapis.com/bergamot-models-sandbox/0.3.3';
/** The folder name under /vendor/translate-models/. */
export const MODELS_VERSION = '0.3.3';
export const MODELS_SOURCE = 'https://github.com/mozilla/firefox-translations-models';
/** The bergamot-translator release whose WebAssembly runs the models in the browser. */
export const BERGAMOT_VERSION = '0.4.9';

export const LANGUAGES = { en: 'English', es: 'Spanish', fr: 'French', de: 'German' } as const;
export type Language = keyof typeof LANGUAGES;

export type Part = 'model' | 'lex' | 'vocab';
/** One model file: its name, size and SHA-256 unpacked. It is stored and served as <name>.gz. */
export interface ModelFile { part: Part; name: string; size: number; sha256: string }

/** Pairs as "<from><to>". Two pairs can share a vocabulary file. */
export const PAIRS: Record<string, ModelFile[]> = {
  enes: [
    { part: 'model', name: 'model.enes.intgemm.alphas.bin', size: 17140755, sha256: 'fa7460037a3163e03fe1d23602f964bff2331da6ee813637e092ddf37156ef53' },
    { part: 'lex', name: 'lex.50.50.enes.s2t.bin', size: 3347104, sha256: '3a113d713dec3cf1d12bba5b138ae616e28bba4bbc7fe7fd39ba145e26b86d7f' },
    { part: 'vocab', name: 'vocab.esen.spm', size: 825463, sha256: '909b1eea1face0d7f90a474fe29a8c0fef8d104b6e41e65616f864c964ba8845' },
  ],
  esen: [
    { part: 'model', name: 'model.esen.intgemm.alphas.bin', size: 17140755, sha256: '4b6b7f451094aaa447d012658af158ffc708fc8842dde2f871a58404f5457fe0' },
    { part: 'lex', name: 'lex.50.50.esen.s2t.bin', size: 3860888, sha256: 'f11a2c23ef85ab1fee1c412b908d69bc20d66fd59faa8f7da5a5f0347eddf969' },
    { part: 'vocab', name: 'vocab.esen.spm', size: 825463, sha256: '909b1eea1face0d7f90a474fe29a8c0fef8d104b6e41e65616f864c964ba8845' },
  ],
  enfr: [
    { part: 'model', name: 'model.enfr.intgemm.alphas.bin', size: 17140961, sha256: '0678019c4d74c8c81d2de17e3e58d3aba5f5eb48f5595d9240c17f69d30461de' },
    { part: 'lex', name: 'lex.50.50.enfr.s2t.bin', size: 7886500, sha256: '38fb44bad1fd5f1e6bfdcf15cc8baa09d61aad2a4f9c587914e24e7b5c25c32c' },
    { part: 'vocab', name: 'vocab.fren.spm', size: 831382, sha256: '4c84b95b62c930f0791466d73eb996841eef474c96d0c2f0e6c6d80640f2005a' },
  ],
  fren: [
    { part: 'model', name: 'model.fren.intgemm.alphas.bin', size: 17140961, sha256: '185f76d24c2d400fe4ea0cb2487df77722641b97a3ef10633872e8a7fdf40e09' },
    { part: 'lex', name: 'lex.50.50.fren.s2t.bin', size: 8818768, sha256: '3148abf21ea98a4d69d0e4504e0d68a6c060204a9b9a39b76855aee1d5b2c8ea' },
    { part: 'vocab', name: 'vocab.fren.spm', size: 831382, sha256: '4c84b95b62c930f0791466d73eb996841eef474c96d0c2f0e6c6d80640f2005a' },
  ],
  ende: [
    { part: 'model', name: 'model.ende.intgemm.alphas.bin', size: 17140835, sha256: 'b3e980d6602ab0bdfe8d9315cb5fc282a16bb1c8dccf38e70945c584551c4318' },
    { part: 'lex', name: 'lex.50.50.ende.s2t.bin', size: 3943644, sha256: 'f03eb8245042feb7a5800815b8d0dc215d7a60691632405b65c461d250cedbe6' },
    { part: 'vocab', name: 'vocab.deen.spm', size: 784269, sha256: '417668f2ed297970febafb5b079a9d5ebc4ed0b3550ac8386d67a90473a09bd7' },
  ],
  deen: [
    { part: 'model', name: 'model.deen.intgemm.alphas.bin', size: 17140837, sha256: '1980225d00dc5645491777accff5b3c9d20b92eff67a25135f1cf8fe2ed8fb8f' },
    { part: 'lex', name: 'lex.50.50.deen.s2t.bin', size: 5047568, sha256: '2f7c0f7bbce97ae5b52454074a892ba7b7610fb98e3c5d341e4ca79f0850c4de' },
    { part: 'vocab', name: 'vocab.deen.spm', size: 784269, sha256: '417668f2ed297970febafb5b079a9d5ebc4ed0b3550ac8386d67a90473a09bd7' },
  ],
};

/** Every distinct model file, as stored (<name>.gz), for the allow-lists of web/worker.js and the dev server. */
export const MODEL_FILES: string[] = [...new Set(Object.values(PAIRS).flat().map((file) => `${file.name}.gz`))];

/** The models that take `from` to `to`: none, one pair, or two through English. Undefined when there is no way. */
export function route(from: Language, to: Language): string[] | undefined {
  if (from === to) return [];
  if (PAIRS[`${from}${to}`]) return [`${from}${to}`];
  if (from !== 'en' && to !== 'en' && PAIRS[`${from}en`] && PAIRS[`en${to}`]) return [`${from}en`, `en${to}`];
  return undefined;
}
