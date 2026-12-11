// wawoff2 ships its two Emscripten bindings without types; the parts used here.
declare module 'wawoff2/build/decompress_binding.js' {
  const binding: { calledRun?: boolean; onRuntimeInitialized?: () => void; decompress(bytes: Uint8Array): Uint8Array | false };
  export default binding;
}
declare module 'wawoff2/build/compress_binding.js' {
  const binding: { calledRun?: boolean; onRuntimeInitialized?: () => void; compress(bytes: Uint8Array): Uint8Array | false };
  export default binding;
}
