// fontTools (MIT), the Python font library, run with Pyodide (MPL-2.0) for the conversions that
// need it: CFF to TrueType outlines (cubic curves become quadratic ones, within a set error, with
// fontTools' cu2qu). fontTools is the pure-Python wheel Pyodide's own package index publishes for
// this Pyodide release; scripts/fetch-fonttools.ts downloads it and checks the SHA-256 pinned here.
// The website serves it from /vendor/fonttools/<version>/ (R2 in production, vendor-build/ under
// vite dev and preview); the command line downloads it from there once into its cache.
import { ToolError } from '../../registry.ts';
import { FONTTOOLS_VERSION } from './fonttools-version.ts';

export { FONTTOOLS_VERSION } from './fonttools-version.ts';
/** The wheel, as listed in pyodide-lock.json of Pyodide 314.0.8 (the same SHA-256 there). */
export const FONTTOOLS_WHEEL = { name: `fonttools-${FONTTOOLS_VERSION}-py3-none-any.whl`, size: 1152647, sha256: '0d1516e073fd0a8d8e6d9af46417b6a26209a42518024a18f7085e72d2599605' };
export const FONTTOOLS_URL = `https://cdn.jsdelivr.net/pyodide/v314.0.8/full/${FONTTOOLS_WHEEL.name}`;
/** Longest one conversion may take, loading Pyodide included, before its worker is stopped. */
export const FONTTOOLS_LIMIT_MS = 3 * 60_000;

/**
 * The conversion, in Python. `otf_to_ttf(data, max_err)` returns the TrueType font's bytes and its glyph
 * count. Every glyph is drawn through cu2qu into a glyf glyph, contours reversed (PostScript and
 * TrueType wind the other way round); CFF (and VORG, which only CFF fonts use) go; hmtx side bearings,
 * maxp and post are rebuilt for TrueType, post keeping the glyph names (format 2). Timestamps are left
 * as they are, so the same font always gives the same bytes.
 */
export const OTF_TO_TTF_PY = `
import io
from fontTools.ttLib import TTFont, newTable
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

def otf_to_ttf(data, max_err):
    font = TTFont(io.BytesIO(bytes(data)), recalcTimestamp=False)
    if 'CFF2' in font:
        raise ValueError('GRUNTKIT:CFF2')
    if 'CFF ' not in font:
        raise ValueError('GRUNTKIT:NOCFF')
    order = font.getGlyphOrder()
    cubic = font.getGlyphSet()
    glyf = newTable('glyf')
    glyf.glyphOrder = order
    glyf.glyphs = {}
    for name in order:
        pen = TTGlyphPen(cubic)
        cubic[name].draw(Cu2QuPen(pen, max_err, reverse_direction=True))
        glyf.glyphs[name] = pen.glyph()
    del font['CFF ']
    if 'VORG' in font:
        del font['VORG']
    font['loca'] = newTable('loca')
    font['glyf'] = glyf
    glyf.compile(font)
    hmtx = font['hmtx']
    for name, glyph in glyf.glyphs.items():
        hmtx[name] = (hmtx[name][0], getattr(glyph, 'xMin', 0))
    maxp = newTable('maxp')
    maxp.tableVersion = 0x00010000
    maxp.maxZones = 1
    for field in ('maxTwilightPoints', 'maxStorage', 'maxFunctionDefs', 'maxInstructionDefs', 'maxStackElements', 'maxSizeOfInstructions', 'maxComponentElements'):
        setattr(maxp, field, 0)
    font['maxp'] = maxp
    post = font['post']
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = order
    font.sfntVersion = '\\x00\\x01\\x00\\x00'
    out = io.BytesIO()
    font.save(out)
    return out.getvalue(), len(order)
`;

/** A ToolError for what Python raised, by the markers above or the last line of the traceback. */
export function fontToolsError(message: string, name: string): ToolError {
  if (message.includes('GRUNTKIT:CFF2')) return new ToolError(`${name} is a variable font with CFF2 outlines, which this converter does not turn into TrueType`);
  if (message.includes('GRUNTKIT:NOCFF')) return new ToolError(`${name} already has TrueType outlines (it has no CFF table); nothing to convert`);
  const last = message.trim().split('\n').filter(Boolean).at(-1) ?? message;
  return new ToolError(`fontTools could not convert ${name}: ${last.replace(/^[\w.]+(?:Error|Exception): /, '')}`);
}
