// The browser's JPEG XL encoder: libjxl runs in a worker (jxl-worker.ts), one picture at a time, so
// the page stays responsive and the person can cancel. Cancelling ends the worker; the next picture
// starts a fresh one.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { JxlEncoder } from '../../src/platform.ts';
import type { Reply, Request } from './jxl-worker.ts';

let worker: Worker | undefined;
let current: { reject: (error: Error) => void } | undefined;

/** News for the tool page's status line, with a Cancel button. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text, cancel: () => stop(new ToolError('Stopped: you cancelled the encoding before it finished')) } }));

function stop(error: Error): void {
  worker?.terminate();
  worker = undefined;
  current?.reject(error);
  current = undefined;
}

export const workerJxlEncoder: JxlEncoder = {
  encode(data, width, height, options) {
    if (current) stop(new ToolError('Stopped: a newer picture replaced this one'));
    const fresh = !worker;
    const active = (worker ??= new Worker(new URL('./jxl-worker.ts', import.meta.url), { type: 'module', name: 'jpeg-xl' }));
    announce(fresh ? 'Loading the JPEG XL encoder…' : 'Encoding JPEG XL…');
    return new Promise<Uint8Array | null>((resolve, reject) => {
      current = { reject };
      active.onmessage = ({ data: reply }: MessageEvent<Reply>) => {
        if ('started' in reply) { announce('Encoding JPEG XL…'); return; }
        current = undefined;
        if (reply.ok) resolve(reply.bytes);
        else reject(new UnsupportedError(loadFailureMessage('the JPEG XL encoder', reply.load)));
      };
      active.onerror = (event) => stop(new UnsupportedError(loadFailureMessage('the JPEG XL encoder', workerProblem(event))));
      active.postMessage({ data, width, height, options } satisfies Request);
    });
  },
};
