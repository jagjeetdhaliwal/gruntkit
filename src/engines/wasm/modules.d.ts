// Library entry points that ship without type declarations; src/platform.ts types what is used.

declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  const start: (options?: object) => Promise<unknown>;
  export default start;
}

declare module '@cornerstonejs/codec-openjpeg/decodewasmjs' {
  const factory: (options?: object) => Promise<unknown>;
  export default factory;
}
