// CFF-flavoured OpenType (.otf) to TrueType (.ttf): the outlines are redrawn with quadratic curves by
// fontTools (see fonttools.ts), which runs in Pyodide off the main thread. WOFF and WOFF2 inputs are
// unpacked first; the result can be packed as WOFF2 again.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need } from '../../platform.ts';
import { sfntToWoff2 } from '../files/woff2.ts';
import { sfntOf } from './subset.ts';

export const otfToTtf: Engine = {
  id: 'otf-to-ttf',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.otf', '.woff', '.woff2', 'font/otf', 'font/woff', 'font/woff2'], description: 'An OpenType font with CFF (PostScript) outlines: an .otf, or a WOFF or WOFF2 holding one. Convert only fonts whose licence allows it.' },
    maxError: { type: 'number', description: 'How far, in font units, a quadratic curve may stray from the cubic one it replaces. 1 is fontTools\' default and invisible at any size; larger gives fewer points.', default: 1 },
    format: { type: 'enum', values: ['ttf', 'woff2'], description: 'ttf for desktop apps and older software; woff2 to use it on the web.', default: 'ttf' },
  },
  async run({ input, maxError, format }, platform) {
    const file = input as FileData;
    const error = Number(maxError);
    if (!Number.isFinite(error) || error < 0.1 || error > 10) throw new ToolError('maxError must be between 0.1 and 10 font units');
    const { bytes: source, from } = await sfntOf(file);
    if (!(source[0] === 0x4f && source[1] === 0x54 && source[2] === 0x54 && source[3] === 0x4f)) {
      throw new ToolError(`${file.name} already has TrueType outlines${from === 'TTF' ? '' : ` (it is a ${from} of a TTF)`}; nothing to convert`);
    }
    const { bytes, glyphs } = await need(platform, 'fontTools').otfToTtf(source, error, file.name);
    const out = format === 'woff2' ? await sfntToWoff2(bytes, file.name) : bytes;
    const name = `${file.name.replace(/\.(otf|ttf|woff2?)$/i, '')}.${format === 'woff2' ? 'woff2' : 'ttf'}`;
    return {
      text: `${name}: ${out.length} bytes, ${glyphs} glyphs with TrueType (quadratic) outlines, each curve within ${error} font unit${error === 1 ? '' : 's'} of the original, from ${file.bytes.length} bytes of ${from}.`,
      data: { name, bytes: out.length, glyphs, maxError: error, from, outlines: 'TrueType' },
      files: [{ name, type: format === 'woff2' ? 'font/woff2' : 'font/ttf', bytes: out }],
    };
  },
};
