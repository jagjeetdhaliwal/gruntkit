// What wrangler loads (wrangler.jsonc "main"). web/worker.js also exports its limits, addresses and helpers by
// name so the tests can read them, and the Workers runtime takes every named export of its main module for a
// handler: `wrangler dev` refuses to start on a plain string. So the main module is this one, with one export.
import worker from './worker.js';

export default worker;
