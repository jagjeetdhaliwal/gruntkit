// The browser side of the `ipTables` capability: the DB-IP Lite files from this site's
// /vendor/dbip/<version>/ (R2 in production). Whole files are checked against their pinned SHA-256;
// pieces of the city table are fetched with HTTP range requests, and the engine checks each block
// against the index. Only file names and byte ranges are requested, never an address.
import { UnsupportedError } from '../../src/errors.ts';
import { DBIP_FILES, DBIP_VERSION, sha256Hex } from '../../src/engines/developer/dbip.ts';
import type { IpTables } from '../../src/platform.ts';
import { download, megabytes } from './download.ts';

const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));
const urlOf = (name: string) => new URL(`/vendor/dbip/${DBIP_VERSION}/${name}`, location.href).href;
// One plain sentence and a next step: the reason comes after a colon, not in nested brackets.
const missing = (name: string, why: string) => new UnsupportedError(`The IP lookup table (DB-IP Lite ${DBIP_VERSION}, ${name}) could not be downloaded: ${why.replace(/^\(|\)$/g, '')}. Check your connection and try again; the command line (npx -y gruntkit) works offline once it has the table.`);

const files = new Map<string, Promise<Uint8Array>>();

export const browserIpTables: IpTables = {
  file(name) {
    const file = DBIP_FILES.find((f) => f.name === name);
    if (!file) return Promise.reject(missing(name, 'not a DB-IP file'));
    let job = files.get(name);
    if (!job) {
      job = (async () => {
        let bytes: Uint8Array;
        try {
          bytes = new Uint8Array(await download(urlOf(name), { onProgress: (progress) => announce(`Downloading the DB-IP table (once): ${megabytes(progress)}…`) }));
        } catch (error) {
          throw missing(name, error instanceof Error ? error.message : String(error));
        }
        if (bytes.length !== file.size || (await sha256Hex(bytes)) !== file.sha256) {
          const page = /^\s*<(?:!doctype|html)/i.test(new TextDecoder().decode(bytes.subarray(0, 64)));
          throw missing(name, page ? 'this server does not have it (a web page came back instead of the file)' : 'the file that came back was not the expected one (its checksum differs)');
        }
        return bytes;
      })();
      job.catch(() => files.delete(name));
      files.set(name, job);
    }
    return job;
  },
  async piece(name, offset, length) {
    let response: Response;
    try {
      response = await fetch(urlOf(name), { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
    } catch (error) {
      throw missing(name, error instanceof Error ? error.message : String(error));
    }
    if (response.status === 206) return new Uint8Array(await response.arrayBuffer());
    if (response.ok) return new Uint8Array(await response.arrayBuffer()).slice(offset, offset + length);
    throw missing(name, `HTTP ${response.status}`);
  },
};
