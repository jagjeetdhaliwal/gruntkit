// The neural-network models the AI image tools run with ONNX Runtime, each with its source, its
// licence (that of the weights, checked at the source) and every file's size and SHA-256. The
// files are not part of the site or the package: scripts/fetch-ai-models.ts downloads them from
// the pinned revision, checks them and leaves them in vendor-build/<name>/<version>/; the website
// serves them from /vendor/<name>/<version>/ (R2 in production), and Node downloads them from
// there into ~/.cache/gruntkit/<name>/<version>/ on first use. Both check every file before use.
// Kept apart from the engines so the worker, the scripts and web/worker.js tests can read the list.

export interface ModelFile {
  /** The name it is stored and served under. */
  name: string;
  /** Where scripts/fetch-ai-models.ts downloads it from. */
  url: string;
  size: number;
  sha256: string;
  /** Stored gzipped as <name>.gz; size and sha256 are of the unpacked file. */
  gzip?: boolean;
}

export interface AiModel {
  /** The folder name under /vendor/. */
  name: string;
  /** The folder under /vendor/<name>/: the first 8 characters of the pinned revision. */
  version: string;
  /** Who made it, for the attribution shown on the tool pages. */
  title: string;
  licence: 'Apache-2.0' | 'MIT';
  /** Where the model and its licence can be read. */
  source: string;
  files: ModelFile[];
}

const hf = (repo: string, revision: string, path: string) => `https://huggingface.co/${repo}/resolve/${revision}/${path}`;

export const ONNXRUNTIME_VERSION = '1.31.1';

/** onnxruntime-web's plain WebAssembly build (no WebGPU), a static file of the site, checked like the models. */
export const ORT_WASM = { name: 'ort-wasm-simd-threaded.wasm', size: 14848852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };

/** Which model each tool runs, for the attribution on its page. */
export const TOOL_MODELS: Record<string, ModelName> = {
  'remove-object': 'lama', 'inpaint-image': 'lama', 'change-background': 'modnet', 'blur-background': 'modnet', 'webcam-virtual-background': 'modnet',
  'denoise-image': 'scunet', 'colorize-old-photo': 'ddcolor', 'depth-map': 'depth-anything', 'alt-text-generator': 'florence2',
};

export const MODELS = {
  // LaMa (Suvorov et al., WACV 2022), big-lama exported to ONNX by Carve and slimmed by OpenCV's
  // model zoo: 512 x 512, image and mask in, filled picture out (0-255).
  lama: {
    name: 'lama', version: 'aee6d22f', licence: 'Apache-2.0',
    title: 'LaMa inpainting (Samsung AI Center; ONNX by Carve and the OpenCV model zoo)',
    source: 'https://huggingface.co/opencv/inpainting_lama',
    files: [{ name: 'inpainting_lama_2025jan.onnx', url: hf('opencv/inpainting_lama', 'aee6d22f0a13e5e35af1c9a1c3afd62841fc6f3f', 'inpainting_lama_2025jan.onnx'), size: 92591623, sha256: '7df918ac3921d3daf0aae1d219776cf0dc4e4935f035af81841b40adcf74fdf2' }],
  },
  // MODNet (Ke et al., AAAI 2022), trimap-free portrait matting: a 0-1 alpha matte for the people in a picture.
  modnet: {
    name: 'modnet', version: 'fa2fa546', licence: 'Apache-2.0',
    title: 'MODNet portrait matting (Ke et al.; ONNX by Xenova)',
    source: 'https://huggingface.co/Xenova/modnet',
    files: [{ name: 'model.onnx', url: hf('Xenova/modnet', 'fa2fa546052fba4c08921230a26cc69a333fca12', 'onnx/model.onnx'), size: 25888640, sha256: '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9' }],
  },
  // SCUNet (Zhang et al., 2022), blind real-world denoising, the PSNR-trained colour checkpoint.
  scunet: {
    name: 'scunet', version: '6d11417e', licence: 'Apache-2.0',
    title: 'SCUNet real-world denoiser (Zhang et al.; ONNX by Heliosoph)',
    source: 'https://huggingface.co/Heliosoph/scunet-onnx',
    files: [
      { name: 'scunet_color_real_psnr.onnx', url: hf('Heliosoph/scunet-onnx', '6d11417ee2fbcc73783c502a238ac115097754fe', 'scunet_color_real_psnr.onnx'), size: 3798678, sha256: '231be201ab413dbc999d7951caa9844846b93a12a40a41e037d6b5888ed4e88c' },
      { name: 'scunet_color_real_psnr.onnx.data', url: hf('Heliosoph/scunet-onnx', '6d11417ee2fbcc73783c502a238ac115097754fe', 'scunet_color_real_psnr.onnx.data'), size: 73138176, sha256: '98825ea1210b641c71e5f052f582c70c49fd44b35387ebe2c034268c17df3feb' },
    ],
  },
  // DDColor (Kang et al., ICCV 2023), the "paper tiny" checkpoint: Lab a and b from a grey picture.
  ddcolor: {
    name: 'ddcolor', version: 'cf914c7c', licence: 'Apache-2.0',
    title: 'DDColor tiny colouriser (Kang et al., DAMO Academy; ONNX by animateoldphotosai)',
    source: 'https://huggingface.co/animateoldphotosai/ddcolor-tiny-onnx',
    files: [{ name: 'model.onnx', url: hf('animateoldphotosai/ddcolor-tiny-onnx', 'cf914c7c2c213a270e3a7f723cb827cec941c296', 'model.onnx'), size: 135602344, sha256: '5ca87ea29b3ee557ee8aaf33cddb75f9c2f924d7ad09a592136ac70a0265d5d7' }],
  },
  // Depth Anything V2 Small (Yang et al., 2024), relative depth, 8-bit weights. (The larger sizes are non-commercial.)
  'depth-anything': {
    name: 'depth-anything', version: '4472b736', licence: 'Apache-2.0',
    title: 'Depth Anything V2 Small (Yang et al., HKU and TikTok; ONNX by onnx-community)',
    source: 'https://huggingface.co/onnx-community/depth-anything-v2-small',
    files: [{ name: 'model_quantized.onnx', url: hf('onnx-community/depth-anything-v2-small', '4472b7362082ad9968fee890ca0f1e5aca36b93d', 'onnx/model_quantized.onnx'), size: 27258801, sha256: 'fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d' }],
  },
  // Florence-2 base, fine-tuned (Microsoft, 2024), 4-bit weights, with its byte-level BPE vocabulary for reading the output.
  florence2: {
    name: 'florence2', version: 'e88a44ea', licence: 'MIT',
    title: 'Florence-2 base (Microsoft; ONNX by onnx-community)',
    source: 'https://huggingface.co/onnx-community/Florence-2-base-ft',
    files: [
      { name: 'vision_encoder_q4.onnx', url: hf('onnx-community/Florence-2-base-ft', 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f', 'onnx/vision_encoder_q4.onnx'), size: 81236858, sha256: '8f211dfc176996d14e24d551f8e02530de781dd8b30d9e7d35b69b7c2d0340ce' },
      { name: 'embed_tokens_quantized.onnx', url: hf('onnx-community/Florence-2-base-ft', 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f', 'onnx/embed_tokens_quantized.onnx'), size: 39390433, sha256: '6b2258db1c8ee9b160576ccde3cd3814d83a2edaed0dd1c6ca9ff3c38fa62214' },
      { name: 'encoder_model_q4.onnx', url: hf('onnx-community/Florence-2-base-ft', 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f', 'onnx/encoder_model_q4.onnx'), size: 30058778, sha256: '34b17bcf191dacb79bd482b94bad5cf1ba39bc770f6a4c9ae26f28b89c235e4b' },
      { name: 'decoder_model_merged_q4.onnx', url: hf('onnx-community/Florence-2-base-ft', 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f', 'onnx/decoder_model_merged_q4.onnx'), size: 64393474, sha256: 'be7a2f33e65f8d65538024772fda4d1c5a7752d60a7159aadf53f9f4798b90fa' },
      { name: 'vocab.json', url: hf('onnx-community/Florence-2-base-ft', 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f', 'vocab.json'), size: 1099884, sha256: '394fdc63c71aabe0a9b97117f5d62fb5fcc4d59b2b3ea929a3929e6a53217b3c', gzip: true },
    ],
  },
  // ONNX Runtime's WebAssembly build with WebGPU (MIT), used in browsers that have WebGPU. Over the
  // 25 MiB limit for static files, so it is served from R2 gzipped; the plain WebAssembly build
  // (about 15 MB) is a file of the site itself.
  onnxruntime: {
    name: 'onnxruntime', version: ONNXRUNTIME_VERSION, licence: 'MIT',
    title: 'ONNX Runtime Web (Microsoft)',
    source: 'https://github.com/microsoft/onnxruntime',
    files: [{ name: 'ort-wasm-simd-threaded.asyncify.wasm', url: `npm:onnxruntime-web@${ONNXRUNTIME_VERSION}/dist/ort-wasm-simd-threaded.asyncify.wasm`, size: 28747738, sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec', gzip: true }],
  },
} satisfies Record<string, AiModel>;

export type ModelName = keyof typeof MODELS;

/** A file as stored and served: <name>, or <name>.gz for a gzipped one. */
export const storedName = (file: ModelFile): string => (file.gzip ? `${file.name}.gz` : file.name);

/** Every stored file of a model, for the allow-lists of web/worker.js and the dev server. */
export const storedFiles = (model: AiModel): string[] => model.files.map(storedName);

/** The path a model file is served at on this site. */
export const vendorPath = (model: AiModel, file: ModelFile): string => `/vendor/${model.name}/${model.version}/${storedName(file)}`;

/** The total download, in MB, for the "about N MB" wording on pages and in errors. */
export const modelMegabytes = (model: AiModel): number => Math.round(model.files.reduce((sum, file) => sum + file.size, 0) / 1e6);
