// Sample files for examples, made in memory so the same inputs exist in Node and
// browsers. Keep them small and deterministic.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { zipSync, strToU8 } from 'fflate';
import type { FileData } from '../registry.ts';
import { need, type Platform } from '../platform.ts';

const text = (name: string, type: string, body: string): FileData => ({ name, type, bytes: new TextEncoder().encode(body) });

/** A 64x48 image: red left half, blue right half, a white 8x8 square at (4,4). */
async function picture(platform: Platform, format: 'png' | 'jpeg' | 'webp', name: string): Promise<FileData> {
  const graphics = need(platform, 'graphics');
  const surface = graphics.create(64, 48);
  const c = surface.context;
  c.fillStyle = '#ff0000'; c.fillRect(0, 0, 32, 48);
  c.fillStyle = '#0000ff'; c.fillRect(32, 0, 32, 48);
  c.fillStyle = '#ffffff'; c.fillRect(4, 4, 8, 8);
  return { name, type: `image/${format}`, bytes: await graphics.encode(surface, format, 0.92) };
}

/**
 * A picture with the grain of a photograph, as a JPEG at quality 92: three slow waves of colour under noise from
 * a fixed sequence. Noise does not compress, so 1024 x 768 pixels of it are several hundred kilobytes in every
 * encoder, and a limit on the file's size has work to do.
 */
export async function grainyJpeg(platform: Platform, width: number, height: number, seed = 1): Promise<Uint8Array> {
  const graphics = need(platform, 'graphics');
  const surface = graphics.create(width, height);
  const image = surface.context.createImageData(width, height);
  const wave = (level: number, swing: number, turns: number, grain: number) => Math.max(0, Math.min(255, Math.round(level + swing * Math.sin(2 * Math.PI * turns) + 60 * grain)));
  let state = seed;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      const grain = ((state >>> 16) & 0xff) / 255 - 0.5;
      const u = x / width;
      const v = y / height;
      const at = (y * width + x) * 4;
      image.data[at] = wave(120, 100, u * 1.5 + v, grain);
      image.data[at + 1] = wave(130, 90, v * 2 - u * 0.7, grain);
      image.data[at + 2] = wave(110, 100, (u + v * 0.3) * 2 + 0.25, grain);
      image.data[at + 3] = 255;
    }
  }
  surface.context.putImageData(image, 0, 0);
  return graphics.encode(surface, 'jpeg', 0.92);
}

async function pdf(name: string, pages: string[]): Promise<FileData> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle('Gruntkit sample');
  // Fixed dates so the sample is the same bytes every time.
  doc.setCreationDate(new Date(Date.UTC(2020, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2020, 0, 1)));
  for (const body of pages) {
    const page = doc.addPage([612, 792]);
    page.drawText(body, { x: 72, y: 700, size: 18, font, color: rgb(0, 0, 0) });
  }
  return { name, type: 'application/pdf', bytes: await doc.save({ useObjectStreams: false }) };
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect width="40" height="20" fill="#00ff00"/></svg>';

export const fixtures: Record<string, (platform: Platform) => Promise<FileData>> = {
  png: (p) => picture(p, 'png', 'sample.png'),
  jpeg: (p) => picture(p, 'jpeg', 'sample.jpg'),
  webp: (p) => picture(p, 'webp', 'sample.webp'),
  photo: async (p) => ({ name: 'photo.jpg', type: 'image/jpeg', bytes: await grainyJpeg(p, 1024, 768) }),
  svg: async () => text('sample.svg', 'image/svg+xml', SVG),
  pdf: () => pdf('sample.pdf', ['Page one', 'Page two', 'Page three']),
  'pdf-b': () => pdf('other.pdf', ['Other page']),
  txt: async () => text('notes.txt', 'text/plain', 'hello\nworld\n'),
  csv: async () => text('table.csv', 'text/csv', 'name,age\nAda,36\nAlan,41\n'),
  json: async () => text('data.json', 'application/json', '{"b":1,"a":[1,2]}'),
  md: async () => text('doc.md', 'text/markdown', '# Title\n\nSome **bold** text.\n\n- one\n- two\n'),
  html: async () => text('page.html', 'text/html', '<!doctype html><title>T</title><h1>Hello</h1><p>World</p>'),
  zip: async () => ({ name: 'archive.zip', type: 'application/zip', bytes: zipSync({ 'a.txt': strToU8('alpha'), 'dir/b.txt': strToU8('beta') }, { mtime: new Date(1980, 0, 1) }) }),
  bin: async () => ({ name: 'data.bin', type: 'application/octet-stream', bytes: Uint8Array.from({ length: 64 }, (_, i) => i) }),
};

/** Extra fixtures a group can register (for formats only it needs, e.g. .docx). */
export function addFixture(name: string, make: (platform: Platform) => Promise<FileData>): void {
  if (name in fixtures) throw new Error(`fixture "${name}" already exists`);
  fixtures[name] = make;
}
