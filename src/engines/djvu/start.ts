// Starting DjVu.js from its source text. The release file is a classic script that
// declares a global `DjVu`; it is run here as a function body instead, so it defines
// nothing global, and its result is returned. It starts its own web-worker side when
// it finds no `self.document`, so it is given a `self` that has one.
import type { DjVuLib } from '../../platform.ts';

/** A stand-in for ImageData where there is none (Node), with the two constructor forms DjVu.js uses. */
class PlainImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  constructor(first: number | Uint8ClampedArray, width: number, height?: number) {
    if (typeof first === 'number') {
      this.width = first;
      this.height = width;
      this.data = new Uint8ClampedArray(first * width * 4);
    } else {
      this.data = first;
      this.width = width;
      this.height = height ?? first.length / 4 / width;
    }
  }
}

export function startDjvu(code: string): DjVuLib {
  // Only a page's own ImageData is used: in Node a library may have put a canvas package's
  // ImageData on globalThis, which DjVu.js cannot fill.
  const inPage = typeof document === 'object';
  const scope = inPage ? globalThis : { document: {} };
  const imageData = inPage && typeof ImageData === 'function' ? ImageData : PlainImageData;
  const lib = new Function('self', 'ImageData', `${code}\n;return DjVu;`)(scope, imageData) as DjVuLib;
  if (typeof lib?.Document !== 'function') throw new Error('this file is not the DjVu.js library');
  return lib;
}
