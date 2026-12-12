// The probe's records: ledger.json (each tool's testing status), findings.json (every problem found,
// followed from run to run) and REPORT.md (a readable summary of both).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { placeOf } from '../../src/taxonomy.ts';
import { tools } from '../../src/tools.ts';
import { LAYERS, type CaseFile, type CaseKind, type CaseRun, type Finding, type Ledger, type LedgerEntry, type Verdict } from './types.ts';

export const DIR = new URL('./', import.meta.url);
const LEDGER = new URL('ledger.json', DIR);
const FINDINGS = new URL('findings.json', DIR);
const REPORT = new URL('REPORT.md', DIR);

/** Verdicts that are problems; the rest (pass, skipped) are not. */
export const PROBLEMS: Verdict[] = ['crash', 'hang', 'oom', 'wrong', 'suspicious', 'bad-message'];

const today = () => new Date().toISOString().slice(0, 10);
export const commit = (): string => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
};

function blank(id: string): LedgerEntry {
  const place = placeOf(id);
  return { section: place?.section.slug ?? 'unlisted', group: place?.group.id ?? 'unlisted', status: 'not tested', openFindings: 0 };
}

export function loadLedger(): Ledger {
  const ledger: Ledger = existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : { updated: today(), tools: {} };
  // Every tool has an entry, including ones added since the last run; removed tools drop out.
  const known = new Set(tools.map((tool) => tool.id));
  for (const id of Object.keys(ledger.tools)) if (!known.has(id)) delete ledger.tools[id];
  for (const tool of tools) ledger.tools[tool.id] ??= blank(tool.id);
  return ledger;
}

const acceptedFuzz = (tool: string): Record<string, string> => {
  const path = new URL(`cases/${tool}.json`, DIR);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as CaseFile).fuzzAccepted ?? {} : {};
};

// Findings from before layers existed were all on the engine.
export const loadFindings = (): Finding[] => (existsSync(FINDINGS) ? (JSON.parse(readFileSync(FINDINGS, 'utf8')) as Finding[]).map((finding) => ({ ...finding, layer: finding.layer ?? 'engine' })) : []);

const count = (runs: CaseRun[]) => {
  const counts: Partial<Record<Verdict, number>> = {};
  for (const run of runs) counts[run.verdict] = (counts[run.verdict] ?? 0) + 1;
  return counts;
};

/** Folds one run's results into the ledger and findings and saves both. Returns the findings that are new. */
export function record(runs: CaseRun[], meta: { testedBy?: Record<string, string | undefined> } = {}): Finding[] {
  const ledger = loadLedger();
  const findings = loadFindings();
  const at = today();
  const sha = commit();
  const keyOf = (item: { tool: string; layer: string; origin: string; caseId: string }) => `${item.tool} ${item.layer} ${item.origin} ${item.caseId}`;
  const byKey = new Map(findings.map((finding) => [keyOf(finding), finding]));
  let next = findings.reduce((max, finding) => Math.max(max, Number(finding.id.slice(1))), 0);
  const added: Finding[] = [];

  for (const run of runs) {
    const key = keyOf(run);
    const known = byKey.get(key);
    if (PROBLEMS.includes(run.verdict)) {
      const summary = `${run.layer === 'engine' ? '' : `[${run.layer}] `}${run.verdict}: ${run.title}${run.detail ? ` — ${run.detail}` : ''}`.slice(0, 600);
      if (known) {
        Object.assign(known, { verdict: run.verdict, summary, lastSeen: at });
        if (known.status === 'fixed') known.status = 'open';
      } else {
        const finding: Finding = { id: `F${String(++next).padStart(4, '0')}`, tool: run.tool, layer: run.layer, origin: run.origin, caseId: run.caseId, verdict: run.verdict, summary, status: 'open', firstSeen: at, lastSeen: at };
        findings.push(finding);
        byKey.set(key, finding);
        added.push(finding);
      }
    } else if (run.verdict === 'pass' && known?.status === 'open') {
      Object.assign(known, { status: 'fixed', lastSeen: at });
    }
  }

  // Fuzz findings a tester accepted in the tool's case file stay closed, with their reason.
  for (const finding of findings) {
    if (finding.origin !== 'fuzz' || finding.status !== 'open') continue;
    const reason = acceptedFuzz(finding.tool)[finding.caseId];
    if (reason) Object.assign(finding, { status: 'wontfix', reason });
  }

  const byTool = new Map<string, CaseRun[]>();
  for (const run of runs) byTool.set(run.tool, [...(byTool.get(run.tool) ?? []), run]);
  for (const [id, toolRuns] of byTool) {
    const entry = (ledger.tools[id] ??= blank(id));
    for (const layer of new Set(toolRuns.map((run) => run.layer))) {
      if (layer === 'engine') continue;
      const layerRuns = toolRuns.filter((run) => run.layer === layer);
      (entry.layers ??= {})[layer] = { at, commit: sha, total: layerRuns.length, counts: count(layerRuns) };
    }
    const fuzz = toolRuns.filter((run) => run.origin === 'fuzz' && run.layer === 'engine');
    const written = toolRuns.filter((run) => run.origin === 'cases' && run.layer === 'engine');
    if (fuzz.length) entry.fuzz = { at, commit: sha, cases: fuzz.length, counts: count(fuzz) };
    if (written.length) {
      const byKind: Record<CaseKind, number> = { normal: 0, edge: 0, breaking: 0 };
      for (const run of written) byKind[run.kind]++;
      entry.cases = { at, commit: sha, total: written.length, byKind, counts: count(written), testedBy: meta.testedBy?.[id] ?? entry.cases?.testedBy };
    }
  }
  for (const [id, entry] of Object.entries(ledger.tools)) {
    entry.openFindings = findings.filter((finding) => finding.tool === id && finding.status === 'open').length;
    entry.status = entry.openFindings > 0 ? 'issues' : entry.cases ? 'tested' : entry.fuzz ? 'fuzzed' : 'not tested';
  }
  ledger.updated = at;
  save(ledger, findings);
  return added;
}

export function save(ledger: Ledger, findings: Finding[]): void {
  const sorted = Object.fromEntries(Object.entries(ledger.tools).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(LEDGER, `${JSON.stringify({ ...ledger, tools: sorted }, null, 1)}\n`);
  writeFileSync(FINDINGS, `${JSON.stringify(findings, null, 1)}\n`);
  writeFileSync(REPORT, report({ ...ledger, tools: sorted }, findings));
}

/** Marks a finding as judged acceptable (wontfix) or reopens it. */
export function triage(id: string, status: Finding['status'], reason?: string): Finding {
  const ledger = loadLedger();
  const findings = loadFindings();
  const finding = findings.find((item) => item.id === id);
  if (!finding) throw new Error(`no finding ${id}`);
  finding.status = status;
  if (reason) finding.reason = reason;
  for (const [tool, entry] of Object.entries(ledger.tools)) {
    entry.openFindings = findings.filter((item) => item.tool === tool && item.status === 'open').length;
    entry.status = entry.openFindings > 0 ? 'issues' : entry.cases ? 'tested' : entry.fuzz ? 'fuzzed' : 'not tested';
  }
  save(ledger, findings);
  return finding;
}

function report(ledger: Ledger, findings: Finding[]): string {
  const entries = Object.entries(ledger.tools);
  const by = (status: string) => entries.filter(([, entry]) => entry.status === status).length;
  const open = findings.filter((finding) => finding.status === 'open');
  const lines = [
    '# Tool testing report',
    '',
    `Updated ${ledger.updated}. Generated by \`node scripts/probe.ts\`; do not edit by hand.`,
    '',
    `**${entries.length} tools:** ${by('tested')} tested by hand-written cases with no open findings, ${by('issues')} with open findings, ${by('fuzzed')} fuzzed only, ${by('not tested')} not tested.`,
    `**Findings:** ${open.length} open, ${findings.filter((f) => f.status === 'fixed').length} fixed, ${findings.filter((f) => f.status === 'wontfix').length} accepted.`,
    '',
    '## By section',
    '',
    '| Section | Tools | Tested | Issues | Fuzzed only | Not tested | Written cases |',
    '|---|---|---|---|---|---|---|',
  ];
  const sections = [...new Set(entries.map(([, entry]) => entry.section))].sort();
  for (const section of sections) {
    const list = entries.filter(([, entry]) => entry.section === section).map(([, entry]) => entry);
    const n = (status: string) => list.filter((entry) => entry.status === status).length;
    lines.push(`| ${section} | ${list.length} | ${n('tested')} | ${n('issues')} | ${n('fuzzed')} | ${n('not tested')} | ${list.reduce((sum, entry) => sum + (entry.cases?.total ?? 0), 0)} |`);
  }
  lines.push('', '## By layer', '', 'Each layer replays the same cases: the engine in Node, the real CLI, the MCP server, and each browser\'s own platform code.', '', '| Layer | Tools run | Cases | Problems |', '|---|---|---|---|');
  for (const layer of LAYERS) {
    const runs = entries.map(([, entry]) => (layer === 'engine' ? (entry.fuzz || entry.cases ? { total: (entry.fuzz?.cases ?? 0) + (entry.cases?.total ?? 0), counts: { ...entry.fuzz?.counts } } : undefined) : entry.layers?.[layer])).filter((item) => item !== undefined);
    const problems = open.filter((finding) => finding.layer === layer).length;
    lines.push(`| ${layer} | ${runs.length} | ${runs.reduce((sum, item) => sum + item.total, 0)} | ${problems} open |`);
  }
  lines.push('', '## Open findings', '');
  if (open.length === 0) lines.push('None.');
  const verdicts = [...new Set(open.map((finding) => finding.verdict))];
  for (const verdict of verdicts) {
    const list = open.filter((finding) => finding.verdict === verdict);
    lines.push(`### ${verdict} (${list.length})`, '');
    for (const finding of list) lines.push(`- **${finding.id}** \`${finding.tool}\` (${finding.layer}, ${finding.origin} ${finding.caseId}): ${finding.summary.replace(/\|/g, '\\|')}`);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
