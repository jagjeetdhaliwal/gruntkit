// The Node side of the `ipTables` capability: each DB-IP Lite file (see engines/developer/dbip.ts) is
// read whole from the cache or vendor-build/, or downloaded once from gruntkit.com and checked
// against its pinned SHA-256 (see vendor-files.ts). The city tables are 24 MB together; they are
// fetched only when a city lookup first runs.
import { UnsupportedError } from '../errors.ts';
import { DBIP_FILES, DBIP_VERSION } from '../engines/developer/dbip.ts';
import type { IpTables } from '../platform.ts';
import { pinnedVendorFile } from './vendor-files.ts';

const loaded = new Map<string, Promise<Uint8Array>>();

function whole(name: string): Promise<Uint8Array> {
  const file = DBIP_FILES.find((f) => f.name === name);
  if (!file) return Promise.reject(new UnsupportedError(`${name} is not one of the DB-IP Lite files`));
  let job = loaded.get(name);
  if (!job) {
    job = pinnedVendorFile({ set: 'dbip', version: DBIP_VERSION, ...file, about: `the DB-IP Lite ${DBIP_VERSION} table ${name} (CC BY 4.0, ${(file.size / 1e6).toFixed(1)} MB)` });
    job.catch(() => loaded.delete(name));
    loaded.set(name, job);
  }
  return job;
}

export const nodeIpTables: IpTables = {
  file: whole,
  piece: async (name, offset, length) => (await whole(name)).subarray(offset, offset + length),
};
