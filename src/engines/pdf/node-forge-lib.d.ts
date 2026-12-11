// Types for the node-forge modules signature.ts loads one by one (see loadForge there). Each file adds its part
// to the shared forge object; forge.js is that object, typed as the whole library by @types/node-forge.
declare module 'node-forge/lib/forge.js' {
  import forge from 'node-forge';
  export default forge;
}
declare module 'node-forge/lib/pkcs12.js';
declare module 'node-forge/lib/sha512.js';
declare module 'node-forge/lib/md5.js';
