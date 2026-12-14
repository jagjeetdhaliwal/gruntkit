// A depth map from one photo with Depth Anything V2 Small. The model gives relative depth (how
// near each point is compared with the rest), not distances in metres; it is stretched to the
// full grey range, nearer as lighter.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { IMAGE_ACCEPT, PNG_OUTPUT_PARAMS, load, pickFormat, produce, result, stem } from '../compose/util.ts';
import { aiPlatform, checkModelSize, modelNote, multipleOf, resizePlane, rgbTensor, scaled, working } from './pixels.ts';

const SIDE = 518;

/** Turbo-like ramp from dark blue (far) through green and yellow to dark red (near). */
function heat(t: number): [number, number, number] {
  const stops: [number, number, number, number][] = [[0, 48, 18, 59], [0.25, 40, 160, 220], [0.5, 90, 230, 90], [0.75, 250, 180, 40], [1, 122, 4, 3]];
  let i = 0;
  while (i < stops.length - 2 && t > stops[i + 1]![0]) i++;
  const [t0, r0, g0, b0] = stops[i]!;
  const [t1, r1, g1, b1] = stops[i + 1]!;
  const k = (t - t0) / (t1 - t0);
  return [r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k];
}

export const depthMap: Engine = {
  id: 'depth-map',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'A photo.', required: true },
    colors: { type: 'enum', values: ['grey', 'heat'], description: 'grey: near is white and far is black; heat: near is red and far is blue.', default: 'grey' },
    invert: { type: 'boolean', description: 'Swap near and far (far becomes white, or red).', default: false },
    ...PNG_OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const input = args.input as FileData;
    const source = await load(graphics, input);
    checkModelSize(source);
    const { width, height } = source;
    // The shorter side goes to 518 pixels (37 patches of 14), the other in proportion.
    const scale = SIDE / Math.min(width, height);
    const w = multipleOf(width * scale, 14);
    const h = multipleOf(height * scale, 14);
    const pixel_values = rgbTensor(scaled(graphics, source, w, h), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
    working('Estimating depth…');
    const { predicted_depth: depth } = await inference.run('depth-anything', 'model_quantized.onnx', { pixel_values });
    if (!depth) throw new ToolError('Depth Anything returned no depth');
    const map = resizePlane(depth.data as Float32Array, depth.dims[2]!, depth.dims[1]!, width, height);
    let lo = Infinity, hi = -Infinity;
    for (const v of map) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const range = hi - lo || 1;
    const out = graphics.create(width, height);
    const image = out.context.createImageData(width, height);
    for (let i = 0; i < map.length; i++) {
      let t = (map[i]! - lo) / range;
      if (args.invert) t = 1 - t;
      const [r, g, b] = args.colors === 'heat' ? heat(t) : [t * 255, t * 255, t * 255];
      image.data[i * 4] = Math.round(r); image.data[i * 4 + 1] = Math.round(g); image.data[i * 4 + 2] = Math.round(b); image.data[i * 4 + 3] = 255;
    }
    out.context.putImageData(image, 0, 0);
    const produced = await produce(graphics, out, `${stem(input.name)}-depth`, pickFormat(String(args.format)), args.quality);
    return result(`Estimated relative depth (${args.invert ? 'far' : 'near'} is ${args.colors === 'heat' ? 'red' : 'white'}). ${modelNote('Depth Anything V2 Small')}`, [produced], { colors: args.colors, invert: args.invert });
  },
};
