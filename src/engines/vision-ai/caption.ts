// Describing a picture in words with Florence-2 base: its vision encoder reads the picture, its
// language model writes the caption one token at a time (greedy, never repeating a three-token
// phrase, as Florence-2's own settings ask), and the byte-level BPE vocabulary turns the tokens
// back into text. The prompts are Florence-2's caption tasks, already turned into token ids.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import type { Inference, TensorData } from '../../platform.ts';
import { IMAGE_ACCEPT, load } from '../compose/util.ts';
import { aiPlatform, checkModelSize, rgbTensor, scaled, working } from './pixels.ts';

const SIDE = 768;
/** The smallest side a picture may have to be described. */
const MIN_SIDE = 32;
const LAYERS = 6;
const HEADS = 12;
const BOS = 0;
const EOS = 2;
const START = 2;

/** Florence-2's caption tasks: <CAPTION>, <DETAILED_CAPTION> and <MORE_DETAILED_CAPTION>. */
const PROMPTS = {
  // "What does the image describe?"
  short: [0, 2264, 473, 5, 2274, 6190, 116, 2],
  // "Describe in detail what is shown in the image."
  detailed: [0, 47066, 21700, 11, 4617, 99, 16, 2343, 11, 5, 2274, 4, 2],
  // "Describe with a paragraph what is shown in the image."
  paragraph: [0, 47066, 21700, 19, 10, 17818, 99, 16, 2343, 11, 5, 2274, 4, 2],
} as const;
const MAX_TOKENS = { short: 60, detailed: 160, paragraph: 320 } as const;

/** GPT-2's byte-to-character table, reversed: the characters byte-level BPE writes bytes as. */
function byteDecoder(): Map<string, number> {
  const bytes: number[] = [];
  for (let b = 33; b <= 126; b++) bytes.push(b);
  for (let b = 161; b <= 172; b++) bytes.push(b);
  for (let b = 174; b <= 255; b++) bytes.push(b);
  const chars = bytes.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bytes.includes(b)) { bytes.push(b); chars.push(256 + n++); }
  return new Map(bytes.map((b, i) => [String.fromCharCode(chars[i]!), b]));
}

let vocabulary: Promise<string[]> | undefined;
async function vocab(inference: Inference): Promise<string[]> {
  vocabulary ??= inference.file('florence2', 'vocab.json').then((bytes) => {
    const table = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, number>;
    const list: string[] = [];
    for (const [token, id] of Object.entries(table)) list[id] = token;
    return list;
  }).catch((error: unknown) => { vocabulary = undefined; throw error; });
  return vocabulary;
}

export function decodeTokens(ids: number[], list: string[]): string {
  const bytes = byteDecoder();
  const out: number[] = [];
  for (const id of ids) {
    const token = list[id];
    if (token === undefined || /^<.*>$/.test(token)) continue; // special tokens and the location tokens beyond the vocabulary
    for (const ch of token) { const b = bytes.get(ch); if (b !== undefined) out.push(b); }
  }
  return new TextDecoder().decode(new Uint8Array(out)).replace(/\s+/g, ' ').trim();
}

const ids = (list: readonly number[]): TensorData => ({ type: 'int64', data: BigInt64Array.from(list.map(BigInt)), dims: [1, list.length] });

/** Would `token` repeat a three-token run already in `seq`? */
function repeats(seq: number[], token: number): boolean {
  if (seq.length < 2) return false;
  const a = seq[seq.length - 2]!, b = seq[seq.length - 1]!;
  for (let i = 0; i + 2 < seq.length; i++) if (seq[i] === a && seq[i + 1] === b && seq[i + 2] === token) return true;
  return false;
}

export async function caption(inference: Inference, pixels: TensorData, detail: keyof typeof PROMPTS): Promise<{ text: string; tokens: number }> {
  const { image_features: image } = await inference.run('florence2', 'vision_encoder_q4.onnx', { pixel_values: pixels });
  const { inputs_embeds: prompt } = await inference.run('florence2', 'embed_tokens_quantized.onnx', { input_ids: ids(PROMPTS[detail]) });
  if (!image || !prompt) throw new ToolError('Florence-2 returned nothing for this picture');
  const length = image.dims[1]! + prompt.dims[1]!;
  const joined = new Float32Array(length * 768);
  joined.set(image.data as Float32Array);
  joined.set(prompt.data as Float32Array, image.data.length);
  const mask: TensorData = { type: 'int64', data: new BigInt64Array(length).fill(1n), dims: [1, length] };
  const { last_hidden_state: encoded } = await inference.run('florence2', 'encoder_model_q4.onnx', { attention_mask: mask, inputs_embeds: { type: 'float32', data: joined, dims: [1, length, 768] } });
  if (!encoded) throw new ToolError('Florence-2 returned nothing for this picture');

  const empty = (): TensorData => ({ type: 'float32', data: new Float32Array(0), dims: [1, HEADS, 0, 64] });
  const past: Record<string, TensorData> = {};
  for (let i = 0; i < LAYERS; i++) for (const part of ['decoder', 'encoder']) for (const kind of ['key', 'value']) past[`past_key_values.${i}.${part}.${kind}`] = empty();
  // After the first step only the logits and the self-attention cache are needed back.
  const wanted = ['logits', ...Array.from({ length: LAYERS }, (_, i) => [`present.${i}.decoder.key`, `present.${i}.decoder.value`]).flat()];
  const sequence = [START];
  for (let step = 0; step < MAX_TOKENS[detail]; step++) {
    const { inputs_embeds: embedded } = await inference.run('florence2', 'embed_tokens_quantized.onnx', { input_ids: ids([sequence[sequence.length - 1]!]) });
    const outputs = await inference.run('florence2', 'decoder_model_merged_q4.onnx', {
      encoder_attention_mask: mask, encoder_hidden_states: encoded, inputs_embeds: embedded!, ...past,
      use_cache_branch: { type: 'bool', data: new Uint8Array([step > 0 ? 1 : 0]), dims: [1] },
    }, step === 0 ? undefined : wanted);
    const logits = outputs.logits!.data as Float32Array;
    const vocabSize = outputs.logits!.dims[2]!;
    const row = logits.subarray(logits.length - vocabSize);
    let next = EOS;
    if (step === 0) next = BOS; // Florence-2 always begins its answer with <s>.
    else {
      let best = -Infinity;
      for (let t = 0; t < vocabSize; t++) if (row[t]! > best && !repeats(sequence, t)) { best = row[t]!; next = t; }
    }
    for (let i = 0; i < LAYERS; i++) {
      for (const kind of ['key', 'value']) {
        past[`past_key_values.${i}.decoder.${kind}`] = outputs[`present.${i}.decoder.${kind}`]!;
        // The cross-attention keys and values are worked out on the first step and stay the same.
        if (step === 0) past[`past_key_values.${i}.encoder.${kind}`] = outputs[`present.${i}.encoder.${kind}`]!;
      }
    }
    sequence.push(next);
    if (next === EOS) break;
  }
  return { text: decodeTokens(sequence, await vocab(inference)), tokens: sequence.length - 1 };
}

export const altTextGenerator: Engine = {
  id: 'alt-text-generator',
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'The picture to describe.', required: true },
    detail: { type: 'enum', values: ['short', 'detailed', 'paragraph'], description: 'short: one sentence, good as alt text; detailed: a few sentences; paragraph: a longer description.', default: 'short' },
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const source = await load(graphics, args.input as FileData);
    checkModelSize(source);
    // Below this the model still writes a confident sentence, about nothing.
    if (Math.min(source.width, source.height) < MIN_SIDE) throw new ToolError(`This picture is too small to describe (${source.width} x ${source.height} pixels): it needs at least ${MIN_SIDE} pixels on each side.`);
    const detail = args.detail as keyof typeof PROMPTS;
    working('Describing the picture…');
    const pixels = rgbTensor(scaled(graphics, source, SIDE, SIDE), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
    const { text, tokens } = await caption(inference, pixels, detail);
    if (!text) throw new ToolError('Florence-2 could not describe this picture');
    return { text, data: { altText: text, detail, tokens, characters: text.length, model: 'Florence-2 base (fine-tuned), 4-bit' } };
  },
};
