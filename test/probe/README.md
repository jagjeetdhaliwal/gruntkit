# Probing the tools

The worked examples (`src/examples/`) show each tool doing its job. The probe goes further: it tries
each tool with ordinary input, odd input and input meant to break it, and keeps track of what has
been tested and what went wrong.

- `fuzz.ts` generates cases for every tool from its parameters: each starts from a valid example and
  changes one argument to something empty, huge, malformed or of the wrong kind.
- `cases/<tool>.json` holds cases written by a tester (an agent or a person), with expected answers.
- `run.ts` and `worker.ts` run cases in worker threads with a time limit (20 s, 120 s for heavy
  tools) and a memory cap, so a hang or a memory blow-up is recorded and the run carries on. The
  network is off while probing, apart from the pinned library and model downloads.
- `ledger.json` (each tool's status), `findings.json` (every problem, followed from run to run) and
  `REPORT.md` (the summary) are written by `node scripts/probe.ts`. Do not edit them by hand, except
  through `triage`.

```sh
node scripts/probe.ts fuzz --all                 # every tool, generated cases (about an hour)
node scripts/probe.ts fuzz csv-to-json pdf-merge # some tools
node scripts/probe.ts cases --section data       # the written cases for one section
node scripts/probe.ts cases --all --check        # every written case; exit 1 on any problem
node scripts/probe.ts list --status issues       # tools with open findings
node scripts/probe.ts triage F0012 wontfix "the 50,000-digit number is refused after 20 s by design"
```

## Verdicts

| Verdict | Meaning | A problem? |
|---|---|---|
| pass | as expected: the expected answer, or (without one) an answer or a clear refusal | no |
| skipped | needs something this machine lacks (ffmpeg, a model not downloaded) | no |
| wrong | an answer that is not the expected one, or a refusal where an answer was due | yes |
| crash | an exception other than a `ToolError`: the tool did not handle the input | yes |
| hang | over the time limit | yes |
| oom | out of memory | yes |
| suspicious | answered, but the output shows `NaN`, `undefined`, `Infinity` or `[object Object]` the input did not | yes |
| bad-message | refused with an empty, garbled or internal message (`Cannot read properties…`) | yes |

A tool should refuse bad input with a `ToolError` whose message tells the person what to change.
Anything else that escapes from a tool is a crash.

## Writing cases (for testers)

Take one tool at a time.

1. **Understand it.** Read its definition in `src/tools/`, its engine under `src/engines/`, its
   worked examples in `src/examples/`, and `node src/cli.ts describe <tool>`.
2. **See its real output shape** before writing any expectation: run it with
   `node src/cli.ts <tool> --param value --json` and look at `text`, `data` and `files`. Many tools
   put the main answer in `text` and a summary in `data`.
3. **Write cases** in `test/probe/cases/<tool>.json` (format in `types.ts`, example in
   `cases/csv-to-json.json`). Aim for about 8 to 15 cases per tool:
   - **normal** (3 or more): ordinary uses with an exact expected answer that you worked out
     **independently**, by hand, from a standard, a reference implementation, or a second tool
     on this machine (`python3`, `shasum`, `openssl`, `jq`, `ffprobe`). Say where it came from in
     `source`. Never copy the tool's own output into the expectation: that tests nothing.
   - **edge** (3 or more): valid but unusual input: empty and single-item input, boundaries (0,
     negative, the largest value), Unicode and right-to-left text, odd line endings, leap days and
     time-zone changes for dates, rounding at .5, very small and very large files.
   - **breaking** (2 or more): input meant to make it fail: malformed files, contradictory options,
     inputs designed to be slow (deep nesting, catastrophic regular expressions, zip bombs), huge
     values. Expect a clear refusal (`"expect": { "error": "..." }` or `"outcome": "refused"`), or
     `"outcome": "either"` when both an answer and a refusal would be fine.
4. **Run them**: `node scripts/probe.ts cases <tool>`.
5. **Check every problem before you report it.** When a case fails, decide which is wrong: the
   tool, or your expectation. If your expectation was wrong, fix the case. If the tool is wrong,
   leave the case failing, so the finding stays open and the case becomes the regression test once
   it is fixed. For fuzz findings on your tools (`node scripts/probe.ts list --section <s>` and
   `REPORT.md`), confirm each: a real bug stays open; behaviour that is fine goes in the case
   file's `fuzzAccepted`, keyed by the fuzz case id, with the reason (the ledger is rebuilt from the
   case files, so record decisions there rather than with `triage`).
6. Put in `notes` what you could not test, and why.

Keep cases small and fast (each well under a second unless the tool is heavy). Use `{ "repeat": ...,
"times": ... }` for long strings and `{ "file": ... }` or `{ "fromFixture": ... }` for files rather than
pasting large data. Do not set `online` parameters to true.
