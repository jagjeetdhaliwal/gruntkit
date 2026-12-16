// Every number on the website's "For agents" page, worked out from the package, the registry, the taxonomy and the
// MCP server's own listing, so that none of them is typed in. scripts/build-catalog.ts writes the result to
// web/src/generated/agents-facts.json, which the page built ahead of time (scripts/prerender.ts) and the one the
// browser draws (web/src/pages.ts) both read: they state the same figures. test/agents-page.test.ts checks them.
import { readFileSync } from 'node:fs';
import { appCount, buildCatalog, nodeRequirement, sectionCounts } from '../src/catalog.ts';
import { examples } from '../src/examples/index.ts';
import { listingBytes } from '../src/mcp.ts';
import { ON_DEMAND } from '../src/node/on-demand.ts';
import { runsRemotely } from '../src/remote.ts';
import { tools } from '../src/tools.ts';
import type { AgentsFacts } from '../web/src/agents-view.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

export async function agentsFacts(): Promise<AgentsFacts> {
  const pkg: { version: string; license: string; engines: { node: string } } = read('../package.json');
  // web/src/media-info.ts takes the version of the ffmpeg.wasm core from a constant that Vite defines when it builds
  // the site (web/vite.config.ts, from this same package.json). Outside Vite it is set here, before the file loads.
  (globalThis as { __FFMPEG_CORE_VERSION__?: string }).__FFMPEG_CORE_VERSION__ = (read('../node_modules/@ffmpeg/core/package.json') as { version: string }).version;
  const { FFMPEG_CORE_SOURCE, FFMPEG_CORE_VERSION, FFMPEG_SOURCE, FFMPEG_VERSION } = await import('../web/src/media-info.ts');
  const library = (name: string) => ON_DEMAND[name]!.version;
  return {
    version: pkg.version,
    licence: pkg.license,
    node: nodeRequirement(pkg.engines.node),
    tools: tools.length,
    apps: appCount(),
    sections: sectionCounts().map(({ slug, title, category, tools: count, apps }) => ({ slug, title, category, tools: count, apps })),
    takeFiles: tools.filter((tool) => Object.values(tool.params).some((param) => param.type === 'file')).length,
    writeFiles: tools.filter((tool) => tool.engine.outputsFiles).length,
    examples: tools.reduce((total, tool) => total + (examples[tool.id] ?? []).length, 0),
    remoteTools: tools.filter(runsRemotely).length,
    listing: { lookup: listingBytes(), all: listingBytes({ all: true }) },
    catalogBytes: Buffer.byteLength(JSON.stringify(buildCatalog(), null, 2) + '\n'),
    ffmpeg: { version: FFMPEG_VERSION, source: FFMPEG_SOURCE, core: FFMPEG_CORE_VERSION, coreSource: FFMPEG_CORE_SOURCE },
    versions: {
      assimpjs: library('assimpjs'), occt: library('occt-import-js'), rnnoise: library('@jitsi/rnnoise-wasm'),
      spessasynth: library('spessasynth_core'), onnxruntime: library('onnxruntime-web'), pyodide: library('pyodide'),
    },
  };
}
