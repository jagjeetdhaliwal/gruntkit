// Tests tools beyond their worked examples, and keeps track of it (see test/probe/README.md).
//
//   node scripts/probe.ts fuzz [tool...] [--section s] [--all]      generated edge and junk inputs
//   node scripts/probe.ts cases [tool...] [--section s] [--all]     the written cases in test/probe/cases/
//   node scripts/probe.ts list [--status s] [--section s]           tools and their testing status
//   node scripts/probe.ts triage F0012 wontfix "reason"             accept a finding (or: open)
//   node scripts/probe.ts report                                    rewrite test/probe/REPORT.md
//
// Options: --workers n (default 2), --timeout seconds (default 20), --check (exit 1 if any problem
// is found in this run), --quiet (no line per case).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { HEAVY } from '../src/taxonomy.ts';
import { getTool, tools } from '../src/tools.ts';
import { fuzzCases } from '../test/probe/fuzz.ts';
import { DIR, loadFindings, loadLedger, PROBLEMS, record, save, triage } from '../test/probe/ledger.ts';
import { runJobs } from '../test/probe/run.ts';
import type { CaseFile, CaseRun } from '../test/probe/types.ts';
import type { Job } from '../test/probe/worker.ts';

const [command = 'help', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(`--${name}`);
const option = (name: string) => { const at = rest.indexOf(`--${name}`); return at >= 0 ? rest[at + 1] : undefined; };
const positional = rest.filter((arg, index) => !arg.startsWith('--') && !rest[index - 1]?.match(/^--(section|status|workers|timeout)$/));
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

async function run(jobs: Job[], testedBy: Record<string, string | undefined> = {}) {
  const quiet = flag('quiet');
  const total = jobs.reduce((sum, job) => sum + job.cases.length, 0);
  let seen = 0;
  const started = Date.now();
  const runs = await runJobs(jobs, {
    workers: Number(option('workers') ?? 2),
    timeoutMs: option('timeout') ? Number(option('timeout')) * 1000 : undefined,
    onRun: (result: CaseRun) => {
      seen++;
      if (!quiet && PROBLEMS.includes(result.verdict)) console.log(`${result.verdict.toUpperCase()} ${result.tool} ${result.caseId}: ${result.detail ?? ''}`.slice(0, 300));
      if (seen % 500 === 0) console.log(`… ${seen}/${total} cases, ${Math.round((Date.now() - started) / 1000)} s`);
    },
  });
  const added = record(runs, { testedBy });
  const counts: Record<string, number> = {};
  for (const result of runs) counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
  console.log(`\n${runs.length} cases on ${new Set(runs.map((r) => r.tool)).size} tools in ${Math.round((Date.now() - started) / 1000)} s: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  console.log(`${added.length} new findings; see test/probe/REPORT.md`);
  if (flag('check') && runs.some((result) => PROBLEMS.includes(result.verdict))) process.exitCode = 1;
}

switch (command) {
  case 'fuzz': {
    const ids = chosen();
    // Heavy tools (models, big libraries) get more time per case.
    const jobs = ids.map((id): Job => {
      const tool = getTool(id)!;
      const slow = HEAVY.has(id) || /audio|video|media|model|pdf|image|ocr|translate|speech|midi|vocal|depth|inpaint|background|denoise|colori[sz]e|alt-text/.test(id) || tool.engine.outputsFiles;
      return { tool: id, origin: 'fuzz', cases: fuzzCases(tool).map((test) => (slow ? { ...test, timeoutMs: 120_000 } : test)) };
    });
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
