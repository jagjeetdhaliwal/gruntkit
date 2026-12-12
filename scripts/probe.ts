// Tests tools beyond their worked examples, and keeps track of it (see test/probe/README.md).
//
//   node scripts/probe.ts fuzz [tool...] [--section s] [--all]      generated edge and junk inputs
//   node scripts/probe.ts cases [tool...] [--section s] [--all]     the written cases in test/probe/cases/
//   node scripts/probe.ts examples [tool...] [--section s] [--all]  every tool's own worked examples
//   node scripts/probe.ts list [--status s] [--section s]           tools and their testing status
//   node scripts/probe.ts triage F0012 wontfix "reason"             accept a finding (or: open)
//   node scripts/probe.ts report                                    rewrite test/probe/REPORT.md
//
// Options:
//   --via engine,cli,mcp,chromium,firefox,webkit,page   the layers to run the cases through (default:
//       engine). engine: the tool's code in Node. cli: the real `gruntkit` command, files on disk. mcp:
//       the MCP server through the official client. chromium/firefox/webkit: the site's browser code in
//       that browser. page: the tool's web page in Chromium, filled in and run like a visitor would.
//       The browser layers serve web/dist: run `npm run build:web` first.
//   --sample n      fuzz cases per tool on layers other than the engine (default 6; written cases all run)
//   --workers n (default 2), --timeout seconds (default 20), --check (exit 1 if any problem is found in
//   this run), --quiet (no line per case), --port n (for the browser layers, default 4620).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { HEAVY } from '../src/taxonomy.ts';
import { getTool, tools } from '../src/tools.ts';
import { fuzzCases, online } from '../test/probe/fuzz.ts';
import { DIR, loadFindings, loadLedger, PROBLEMS, record, save, triage } from '../test/probe/ledger.ts';
import { runJobs } from '../test/probe/run.ts';
import { caseKey, runViaAdapter } from '../test/probe/via-adapters.ts';
import { runViaBrowser } from '../test/probe/via-browser.ts';
import { runViaPage } from '../test/probe/via-page.ts';
import { examples } from '../src/examples/index.ts';
import { LAYERS, type CaseFile, type CaseRun, type Layer } from '../test/probe/types.ts';
import type { Job } from '../test/probe/worker.ts';

const [command = 'help', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(`--${name}`);
const option = (name: string) => { const at = rest.indexOf(`--${name}`); return at >= 0 ? rest[at + 1] : undefined; };
const positional = rest.filter((arg, index) => !arg.startsWith('--') && !rest[index - 1]?.match(/^--(section|status|workers|timeout|via|sample|port)$/));
const CASES = new URL('cases/', DIR);

function chosen(): string[] {
  const ledger = loadLedger();
  const section = option('section');
  if (positional.length) {
    for (const id of positional) if (!getTool(id)) throw new Error(`no tool "${id}"`);
    return positional;
  }
  if (section) return Object.entries(ledger.tools).filter(([, entry]) => entry.section === section).map(([id]) => id);
  if (flag('all')) return tools.map((tool) => tool.id);
  throw new Error('name tools, or pass --section <slug> or --all');
}

const caseFile = (id: string): CaseFile | undefined => {
  const path = new URL(`${id}.json`, CASES);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
};

/** Heavy tools (models, big libraries, media) get 120 s a case unless the case says otherwise. */
function slow(id: string): boolean {
  const tool = getTool(id)!;
  return HEAVY.has(id) || /audio|video|media|model|pdf|image|photo|ocr|translate|speech|spell|grammar|midi|vocal|depth|inpaint|background|denoise|colori[sz]e|alt-text|upscale/.test(id) || tool.engine.outputsFiles === true;
}
const withTime = (job: Job): Job => (slow(job.tool) ? { ...job, cases: job.cases.map((test) => ({ timeoutMs: 120_000, ...test })) } : job);

/** A few fuzz cases per tool for the slower layers: the plain ones first, then a spread of the rest. */
function sample(job: Job, n: number): Job {
  if (job.origin !== 'fuzz' || job.cases.length <= n) return job;
  const first = job.cases.filter((test) => ['no-arguments', 'unknown-argument'].includes(test.id) || test.id.startsWith('example-again'));
  const others = job.cases.filter((test) => !first.includes(test));
  const step = others.length / Math.max(1, n - first.length);
  const spread = Array.from({ length: Math.max(0, n - first.length) }, (_, i) => others[Math.floor(i * step)]!).filter(Boolean);
  return { ...job, cases: [...first, ...spread].slice(0, n) };
}

async function run(jobs: Job[], testedBy: Record<string, string | undefined> = {}) {
  const quiet = flag('quiet');
  const layers = (option('via') ?? 'engine').split(',').map((name) => name.trim()) as Layer[];
  for (const layer of layers) if (!LAYERS.includes(layer)) throw new Error(`unknown layer "${layer}" (one of: ${LAYERS.join(', ')})`);
  const timeoutMs = option('timeout') ? Number(option('timeout')) * 1000 : undefined;
  const all: CaseRun[] = [];
  const started = Date.now();
  let seen = 0;
  const onRun = (result: CaseRun) => {
    seen++;
    all.push(result);
    if (!quiet && PROBLEMS.includes(result.verdict)) console.log(`${result.verdict.toUpperCase()} [${result.layer}] ${result.tool} ${result.caseId}: ${result.detail ?? ''}`.slice(0, 300));
    if (seen % 500 === 0) console.log(`… ${seen} cases, ${Math.round((Date.now() - started) / 1000)} s`);
  };
  // The engine runs first; what it skips (a missing capability) is not retried on the other layers.
  const skip = new Set<string>();
  jobs = jobs.map(withTime);
  for (const layer of LAYERS.filter((name) => layers.includes(name))) {
    const layerStart = Date.now();
    const layerJobs = layer === 'engine' ? jobs : jobs.map((job) => sample(job, Number(option('sample') ?? 6)));
    console.log(`${layer}: ${layerJobs.reduce((sum, job) => sum + job.cases.length, 0)} cases on ${layerJobs.length} tools`);
    if (layer === 'engine') {
      await runJobs(layerJobs, { workers: Number(option('workers') ?? 2), timeoutMs, onRun });
      for (const result of all) if (result.layer === 'engine' && result.verdict === 'skipped') skip.add(caseKey(result.tool, result.origin, result.caseId));
    } else if (layer === 'cli' || layer === 'mcp') {
      await runViaAdapter(layer, layerJobs, { concurrency: layer === 'cli' ? Number(option('workers') ?? 2) : 1, timeoutMs, skip, onRun });
    } else if (layer === 'page') {
      await runViaPage(layerJobs, { port: Number(option('port') ?? 4620), timeoutMs, skip, onRun });
    } else {
      await runViaBrowser(layer, layerJobs, { port: Number(option('port') ?? 4620), timeoutMs, skip, onRun });
    }
    console.log(`${layer} done in ${Math.round((Date.now() - layerStart) / 1000)} s`);
  }
  const added = record(all, { testedBy });
  for (const layer of layers) {
    const counts: Record<string, number> = {};
    for (const result of all.filter((r) => r.layer === layer)) counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
    console.log(`${layer}: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  }
  console.log(`${added.length} new findings in ${Math.round((Date.now() - started) / 1000)} s; see test/probe/REPORT.md`);
  if (flag('check') && all.some((result) => PROBLEMS.includes(result.verdict))) process.exitCode = 1;
}

switch (command) {
  case 'fuzz': {
    const ids = chosen();
    // Heavy tools (models, big libraries) get more time per case.
    const jobs = ids.map((id): Job => ({ tool: id, origin: 'fuzz', cases: fuzzCases(getTool(id)!) }));
    await run(jobs);
    break;
  }
  case 'cases': {
    const ids = positional.length || option('section') || flag('all') ? chosen() : [];
    const files = (ids.length ? ids : readdirSync(CASES).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)))
      .map((id) => ({ id, file: caseFile(id) }))
      .filter((entry): entry is { id: string; file: CaseFile } => !!entry.file);
    for (const { id, file } of files) {
      if (file.tool !== id) throw new Error(`cases/${id}.json names tool "${file.tool}"`);
      if (!getTool(id)) throw new Error(`cases/${id}.json: no tool "${id}"`);
      const ids = new Set<string>();
      for (const test of file.cases) {
        if (ids.has(test.id)) throw new Error(`cases/${id}.json: case id "${test.id}" is used twice`);
        ids.add(test.id);
      }
    }
    await run(files.map(({ id, file }) => ({ tool: id, origin: 'cases', cases: file.cases })), Object.fromEntries(files.map(({ id, file }) => [id, file.testedBy])));
    // Findings from cases that were since removed or renamed no longer mean anything.
    const live = new Set(files.flatMap(({ id, file }) => file.cases.map((test) => `${id} ${test.id}`)));
    const covered = new Set(files.map(({ id }) => id));
    const findings = loadFindings();
    const kept = findings.filter((finding) => finding.origin !== 'cases' || !covered.has(finding.tool) || live.has(`${finding.tool} ${finding.caseId}`));
    if (kept.length !== findings.length) {
      save(loadLedger(), kept);
      console.log(`Dropped ${findings.length - kept.length} findings whose cases no longer exist`);
    }
    break;
  }
  case 'examples': {
    // Worked examples that go online are left out: the network is off while probing. Of an example with
    // a second step (`then`), the first step runs.
    const jobs = chosen().map((id): Job => ({
      tool: id,
      origin: 'examples',
      cases: (examples[id] ?? []).flatMap((example, index) => (online(getTool(id)!, example.args) ? [] : [{ id: `example-${index + 1}`, kind: 'normal' as const, title: example.title ?? `worked example ${index + 1}`, args: example.args, expect: example.expect }])),
    })).filter((job) => job.cases.length);
    await run(jobs);
    break;
  }
  case 'list': {
    const ledger = loadLedger();
    const status = option('status');
    const section = option('section');
    for (const [id, entry] of Object.entries(ledger.tools)) {
      if (status && entry.status !== status) continue;
      if (section && entry.section !== section) continue;
      console.log(`${id.padEnd(34)} ${entry.status.padEnd(10)} ${entry.section}/${entry.group}  written:${entry.cases?.total ?? 0} fuzz:${entry.fuzz?.cases ?? 0} open:${entry.openFindings}`);
    }
    break;
  }
  case 'triage': {
    const [id, status, ...reason] = positional;
    if (!id || !['open', 'fixed', 'wontfix'].includes(status ?? '')) throw new Error('usage: triage <F0001> <open|fixed|wontfix> "reason"');
    console.log(triage(id, status as 'open', reason.join(' ') || undefined));
    break;
  }
  case 'report':
    save(loadLedger(), loadFindings());
    console.log('Wrote test/probe/REPORT.md');
    break;
  default:
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((line) => line.startsWith('//')).map((line) => line.slice(3)).join('\n'));
}
