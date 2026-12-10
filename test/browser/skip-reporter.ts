// Prints, after the run, every skipped test and every self-test example a browser
// skipped, grouped by project, with the stated reason.
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

export default class SkipReporter implements Reporter {
  private lines = new Map<string, string[]>();

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent.project()?.name ?? '?';
    const list = this.lines.get(project) ?? [];
    for (const note of result.annotations) {
      if (note.type === 'skip' && result.status === 'skipped') list.push(`test skipped: ${test.title} (${note.description ?? 'no reason given'})`);
      if (note.type === 'selftest skip') list.push(`example skipped: ${note.description}`);
    }
    if (result.status === 'skipped' && !result.annotations.some((note) => note.type === 'skip')) list.push(`test skipped: ${test.title}`);
    this.lines.set(project, list);
  }

  onEnd(): void {
    const projects = [...this.lines].filter(([, list]) => list.length > 0);
    if (projects.length === 0) return;
    console.log('\nSkips by project:');
    for (const [project, list] of projects) {
      console.log(`  ${project}`);
      for (const line of [...new Set(list)]) console.log(`    - ${line}`);
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
