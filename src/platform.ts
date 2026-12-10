// What differs between Node and browsers, handed to engines as their second
// argument. Engines stay portable by asking for a capability instead of
// importing a Node or DOM API. Every capability is optional: an engine that
// needs one calls `need()` and the caller gets a clear error when it is absent.

import { ToolError } from './errors.ts';

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'avif';

/** A drawing surface with the standard Canvas 2D API (an OffscreenCanvas in browsers). */
export interface Surface {
  readonly width: number;
  readonly height: number;
  readonly context: OffscreenCanvasRenderingContext2D;
  /** What `context.drawImage` accepts for this surface. */
  readonly source: CanvasImageSource;
}

export interface Graphics {
  /** Decode an image file (PNG, JPEG, WebP, GIF first frame, and what else the platform reads) onto a new surface. */
  decode(bytes: Uint8Array): Promise<Surface>;
  /** A blank, fully transparent surface. */
  create(width: number, height: number): Surface;
  /** Encode a surface. `quality` is 0-1 and applies to lossy formats. Throws ToolError if the platform cannot write the format. */
  encode(surface: Surface, format: ImageFormat, quality?: number): Promise<Uint8Array>;
}

/** The pdf.js library, which reads and renders PDFs. Each platform loads its own build. */
export type PdfReader = typeof import('pdfjs-dist');

export interface Platform {
  graphics?: Graphics;
  /** Loads pdf.js on first use. */
  pdfReader?: () => Promise<PdfReader>;
}

/** Largest surface engines should create, in pixels, to stay inside browser canvas limits. */
export const MAX_SURFACE_PIXELS = 64_000_000;

export function need<K extends keyof Platform>(platform: Platform, capability: K): NonNullable<Platform[K]> {
  const value = platform[capability];
  if (!value) throw new ToolError(`This tool needs "${capability}" support, which is not available in this environment`);
  return value as NonNullable<Platform[K]>;
}
