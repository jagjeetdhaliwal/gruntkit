// Types for the two libarchive.js modules libarchive.ts loads: the Emscripten build of libarchive, and
// the class that names the C helpers it exports (node_modules/libarchive.js/src/webworker/).
declare module 'libarchive.js/src/webworker/wasm-module.js' {
  export interface LibarchiveCalls {
    getVersion(): string;
    openArchive(buffer: number, size: number, passphrase: string | null, locale: string): number;
    getNextEntry(archive: number): number;
    getFileData(archive: number, size: number): number;
    skipEntry(archive: number): number;
    closeArchive(archive: number): void;
    getEntrySize(entry: number): number;
    getEntryName(entry: number): string;
    getEntryType(entry: number): number;
    getError(archive: number): string;
    entryIsEncrypted(entry: number): number;
    malloc(size: number): number;
    free(pointer: number): void;
  }
  export interface LibarchiveModule {
    runCode: LibarchiveCalls;
    HEAPU8: Uint8Array;
    initFunctions(): void;
  }
  export class WasmModule {}
}
declare module 'libarchive.js/src/webworker/wasm-gen/libarchive.js' {
  import type { LibarchiveModule, WasmModule } from 'libarchive.js/src/webworker/wasm-module.js';
  export default function libarchive(module: WasmModule): Promise<LibarchiveModule>;
}
