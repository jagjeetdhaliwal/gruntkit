// Replays probe cases through the two Node adapters people and agents actually use: the real CLI
// (a `gruntkit` process per case, with files on disk) and the MCP server (one `gruntkit mcp --all`
// process, called with the official MCP client). Both turn what came back into an Outcome for judge.ts.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mimeFor } from '../../src/node/files.ts';
import { nodePlatform } from '../../src/node/platform.ts';
import type { FileData, Tool, ToolResult } from '../../src/registry.ts';
import { getTool } from '../../src/tools.ts';
import { buildArgs } from './inputs.ts';
import { isUnexpected, judge, type Outcome } from './judge.ts';
import type { CaseRun, Layer, ProbeCase } from './types.ts';
import type { Job } from './worker.ts';

const CLI = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const NO_NETWORK = ['--import', new URL('./no-network.ts', import.meta.url).href];
const isFile = (value: unknown): value is FileData => typeof value === 'object' && value !== null && 'bytes' in value && 'name' in value;
const kebab = (key: string) => key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Writes file arguments to disk under dir/in and returns the arguments with paths in their place. A file keeps its
 * name as written in the case, folders included ("x/a.txt"), as a person's files would sit; a name that is taken,
 * or that would climb out of the folder, goes into a numbered folder instead. With `relative`, the paths are given
 * relative to dir/in, for a command run from there.
 */
function filesToPaths(args: Record<string, unknown>, dir: string, relative = false): Record<string, unknown> {
  const root = join(dir, 'in');
  const used = new Set<string>();
  let n = 0;
  const place = (file: FileData) => {
    const wanted = file.name.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.' && part !== '..').join('/') || 'file';
    let rel = wanted;
    if (used.has(rel) || file.name.replace(/\\/g, '/').split('/').includes('..')) rel = `${n++}/${basename(wanted)}`;
    while (used.has(rel)) rel = `${n++}/${basename(wanted)}`;
    used.add(rel);
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.bytes);
    return relative ? rel : path;
  };
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, isFile(value) ? place(value) : Array.isArray(value) && value.every(isFile) && value.length ? value.map(place) : value]));
}

/** The answer as the engine would have given it: text without the adapter's "Saved:" lines, and the saved files read back. */
function readBack(text: string, data: unknown, saved: string[]): ToolResult {
  const files = saved.map((path) => ({ name: basename(path), type: mimeFor(path), bytes: new Uint8Array(readFileSync(path)) }));
  const clean = text.split('\n').filter((line) => !line.startsWith('Saved: ')).join('\n');
  return { text: clean, data, ...(files.length ? { files } : {}) };
}

/** Why a case cannot be written as a command line at all, if it cannot. */
function notOnCommandLine(args: Record<string, unknown>, tool: Tool): string | undefined {
  // Two files of one name cannot sit in one folder, so they reach the command line from different folders, and the CLI
  // then names them by those paths ("a.txt", "0/a.txt"): a different question from the case's.
  const names = Object.entries(args).flatMap(([key, value]) => (tool.params[key]?.type === 'file' ? (Array.isArray(value) ? value : [value]) : []))
    .filter(isFile).map((file) => file.name);
  if (new Set(names).size < names.length) return 'two input files share a name, which a folder on disk cannot hold';
  for (const [key, value] of Object.entries(args)) {
    if (tool.params[key]?.type === 'file') continue;
    if (Array.isArray(value) && value.length === 0 && tool.params[key]) return `an empty list for --${kebab(key)} cannot be written as a command line`;
    if (value !== null && typeof value === 'object') return `--${kebab(key)} would need a JSON value, which the command line does not take`;
    if (typeof value === 'string' && value.includes('\u0000')) return 'a command line cannot carry a NUL character';
    if (typeof value === 'string' && LONE_SURROGATE.test(value)) return 'a command line cannot carry a lone UTF-16 surrogate';
  }
  return undefined;
}

function cliOutcome(tool: Tool, args: Record<string, unknown>, dir: string, timeoutMs: number): Promise<Outcome | 'hang'> {
  const flags: string[] = [];
  for (const [key, value] of Object.entries(filesToPaths(args, dir, true))) {
    for (const item of Array.isArray(value) ? value : [value]) flags.push(`--${kebab(key)}=${String(item)}`);
  }
  if (tool.engine.outputsFiles) flags.push(`--output-dir=${join(dir, 'out')}`);
  mkdirSync(join(dir, 'out'), { recursive: true });
  mkdirSync(join(dir, 'in'), { recursive: true });
  return new Promise((resolve) => {
    // macOS allows about 1 MB of arguments and environment together; a longer case cannot be typed at all.
    if (flags.reduce((sum, flag) => sum + Buffer.byteLength(flag) + 1, 0) > 512 * 1024) return resolve({ kind: 'not-applicable', reason: 'the arguments are too long for a command line' });
    const child = spawn(process.execPath, [...NO_NETWORK, CLI, tool.id, '--json', ...flags], { cwd: join(dir, 'in'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GRUNTKIT_PROBE: '1' }, detached: true });
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve(error.code === 'E2BIG' ? { kind: 'not-applicable', reason: 'the arguments are too long for a command line' } : { kind: 'crash', detail: `the CLI could not be started: ${error.message}` });
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    // The CLI runs in its own process group, so a hang stops ffmpeg and anything else it started too.
    const timer = setTimeout(() => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } resolve('hang'); }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      const last = stdout.trim().split('\n').pop() ?? '';
      let reply: { ok?: boolean; text?: string; data?: unknown; files?: string[]; error?: string; unsupported?: boolean; unexpected?: boolean } | undefined;
      try { reply = JSON.parse(last); } catch { /* not JSON: the process died */ }
      if (!reply || typeof reply.ok !== 'boolean') return resolve({ kind: 'crash', detail: `exit code ${code}: ${(stderr || stdout).trim().slice(0, 800)}` });
      if (reply.ok && code !== 0) return resolve({ kind: 'crash', detail: `answered but exited with code ${code}` });
      // Exit code 2 and `unexpected: true`: the CLI caught an exception other than a ToolError.
      if (!reply.ok && (reply.unexpected || code === 2)) return resolve({ kind: 'crash', detail: `${reply.error ?? ''}${stderr.trim() ? `\n${stderr.trim().slice(0, 800)}` : ''}` });
      if (!reply.ok && code !== 1) return resolve({ kind: 'crash', detail: `refused but exited with code ${code}: ${reply.error}` });
      if (!reply.ok) return resolve({ kind: 'refused', message: reply.error ?? '', unsupported: reply.unsupported });
      try {
        resolve({ kind: 'answer', result: readBack(reply.text ?? '', reply.data, reply.files ?? []) });
      } catch (error) {
        resolve({ kind: 'crash', detail: `a saved file could not be read back: ${String(error)}` });
      }
    });
  });
}

interface McpSession { client: Client; close: () => Promise<void> }

async function startMcp(): Promise<McpSession> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [...NO_NETWORK, CLI, 'mcp', '--all'], stderr: 'ignore', env: { ...process.env, GRUNTKIT_PROBE: '1' } as Record<string, string> });
  const client = new Client({ name: 'gruntkit-probe', version: '1' });
  await client.connect(transport);
  // Closing the server leaves what it started (a hung ffmpeg) running: stop its children first.
  const stopChildren = () => { if (transport.pid) { try { execFileSync('pkill', ['-KILL', '-P', String(transport.pid)], { stdio: 'ignore' }); } catch { /* none */ } } };
  return { client, close: async () => { stopChildren(); await client.close().catch(() => {}); } };
}

async function mcpOutcome(session: McpSession, tool: Tool, args: Record<string, unknown>, dir: string, timeoutMs: number): Promise<Outcome | 'hang'> {
  const sent: Record<string, unknown> = { ...filesToPaths(args, dir) };
  if (tool.engine.outputsFiles) {
    mkdirSync(join(dir, 'out'), { recursive: true });
    sent.outputDir = join(dir, 'out');
  }
  try {
    const reply = await session.client.callTool({ name: tool.id, arguments: sent }, undefined, { timeout: timeoutMs });
    const text = ((reply.content ?? []) as { type: string; text?: string }[]).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n');
    if (reply.isError && isUnexpected(text, tool.id)) return { kind: 'crash', detail: text };
    if (reply.isError) return { kind: 'refused', message: text };
    const saved = text.split('\n').filter((line) => line.startsWith('Saved: ')).map((line) => line.slice('Saved: '.length));
    // The server adds a result's note after its text ("\n\nNote: …", src/mcp.ts); no tool writes such a paragraph
    // itself, so the last one is the note and the text before it is what the case checks.
    const at = text.lastIndexOf('\n\nNote: ');
    const result = readBack(at === -1 ? text : text.slice(0, at), undefined, saved);
    return { kind: 'answer', result: at === -1 ? result : { ...result, note: text.slice(at + '\n\nNote: '.length) } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out|timeout/i.test(message)) return 'hang';
    return { kind: 'crash', detail: `the MCP call failed: ${message}` };
  }
}

interface Options {
  concurrency?: number;
  timeoutMs?: number;
  /** Cases already skipped on the engine (a missing capability): not run again. */
  skip?: Set<string>;
  onRun?: (run: CaseRun) => void;
}

export const caseKey = (tool: string, origin: string, caseId: string): string => `${tool} ${origin} ${caseId}`;

/** Runs every job's cases through the CLI or the MCP server. */
export async function runViaAdapter(layer: Extract<Layer, 'cli' | 'mcp'>, jobs: Job[], options: Options = {}): Promise<CaseRun[]> {
  const platform = await nodePlatform();
  const work = jobs.flatMap((job) => job.cases.map((test) => ({ job, test })));
  const results: CaseRun[] = [];
  const lanes = Math.max(1, options.concurrency ?? (layer === 'cli' ? 3 : 1));

  async function lane(): Promise<void> {
    let session = layer === 'mcp' ? await startMcp() : undefined;
    for (let item = work.shift(); item; item = work.shift()) {
      const { job, test } = item;
      const tool = getTool(job.tool)!;
      const started = performance.now();
      const base = { tool: job.tool, layer, caseId: test.id, kind: test.kind, title: test.title, origin: job.origin } as const;
      const finish = (run: CaseRun) => { results.push(run); options.onRun?.(run); };
      if (options.skip?.has(caseKey(job.tool, job.origin, test.id))) {
        finish({ ...base, verdict: 'skipped', detail: 'skipped on the engine too', ms: 0 });
        continue;
      }
      const dir = mkdtempSync(join(tmpdir(), 'gruntkit-probe-'));
      try {
        let outcome: Outcome | 'hang';
        let args: Record<string, unknown> | undefined;
        try {
          args = await buildArgs(test.args, platform);
        } catch (error) {
          outcome = { kind: 'not-applicable', reason: `the case's arguments could not be built: ${String(error)}` };
        }
        const limit = test.timeoutMs ?? options.timeoutMs ?? 20_000;
        if (args) {
          const reason = layer === 'cli' ? notOnCommandLine(args, tool) : undefined;
          outcome = reason ? { kind: 'not-applicable', reason } : layer === 'cli' ? await cliOutcome(tool, args, dir, limit + 5_000) : await mcpOutcome(session!, tool, args, dir, limit);
        }
        if (outcome! === 'hang') {
          finish({ ...base, verdict: 'hang', detail: `no answer within ${limit / 1000} s`, ms: Math.round(performance.now() - started) });
          // A stuck MCP server is replaced, so the next case starts clean.
          if (session) { await session.close(); session = await startMcp(); }
          continue;
        }
        const judged = await judge(test, outcome!, platform, { noData: layer === 'mcp', noFileType: true, trusted: job.origin === 'examples' });
        finish({ ...base, ...judged, ms: Math.round(performance.now() - started) });
        // The MCP server may have died with the case; start a new one if so.
        if (session && judged.verdict === 'crash' && /closed|EPIPE|not connected/i.test(judged.detail ?? '')) { await session.close(); session = await startMcp(); }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    await session?.close();
  }

  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}

export type { ProbeCase };
