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

## Layers

A tool is reached four ways, and each can break on its own, so the same cases replay through each
(`--via`, any comma-separated list; default `engine`):

| Layer | What runs the case | What it catches beyond the engine |
|---|---|---|
| `engine` | the tool's code in Node, in a worker thread | (the base) |
| `cli` | the real `gruntkit <tool> --json` process, files written to disk, outputs to `--output-dir` | argument parsing, file paths, exit codes, stack traces printed instead of a clean error |
| `mcp` | `gruntkit mcp --all` through the official MCP client | schema handling, errors that come back as protocol errors instead of `isError` results |
| `chromium`, `firefox`, `webkit` | the site's own browser code, on `/selftest/probe` | the browser platform (canvas, codecs, Web Workers, WebAssembly builds) |
| `page` | the tool's web page in Chromium: fields filled by their labels, Run, result pane and downloads read back | fields missing from the form, a page stuck on "Working…", broken downloads |

The browser layers serve `web/dist`: run `npm run build:web` first. They also run one at a time
(memory). Fuzz cases are sampled on every layer but the engine (`--sample`, default 6 per tool);
written cases and worked examples all run. A case a layer cannot express at all (a NUL character on a
command line, a JSON value in a form field) is `skipped` there, as is a case the engine skipped.

`node scripts/probe.ts examples --all --via cli,mcp` replays every tool's worked examples through
the adapters; `--via page` checks every tool page with them.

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

Write cases once, against the engine; the layers replay them. Give file arguments by fixture or
`file`, not a path, so every layer can build them.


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
     `"outcome": "either"` when both an answer and a refusal would be fine. With `"either"`, an
     `expect` grades only an answer (a refusal passes), and its `error`, if any, only a refusal: so
     give the answer you would accept in `expect` and the tool may still refuse. An answer is still
     marked suspicious when it prints NaN, Infinity, undefined or [object Object] that the input did
     not hold, with or without a unit stuck to it (`NaN%`, `Infinitydeg`); only worked examples
     (`examples` runs, and the fuzz cases that replay them) are trusted to mean those words. When a
     case's answer is meant to hold one (a slope that is "undefined", a limit "as x → Infinity"), list
     it in `"expect": { "allowWords": ["undefined"] }`; on its own, `allowWords` expects nothing else.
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

### Things testers trip on

- **Argument names are camelCase** in cases (`inputFormat`), though the CLI shows them in kebab case
  (`--input-format`).
- **Numbers in `data` match within 1e-9** (so 0.1 + 0.2 equals 0.3). Where that would hide an
  error (a very small value, or an amount that must be exactly the decimal given), add
  `"exact": true` to `expect`: every number in its `data` must then be exactly the one given.
- **`contains` and `matches` check `text` only.** When the answer is in `data`, use `data`, which
  matches objects partly (only the keys you give) but **arrays exactly**, element by element. To check
  one item of a long list, use `contains` on the text instead.
- **Round trips** (encrypt then decrypt, generate a key then use it): give the case a `then` (see
  `types.ts`). The first step's text (or first file, with `"from": "file"`) goes into the second
  step's `into` argument, on the same tool or another one. A file going into a string or text
  argument is passed as its text, read as UTF-8 (a generated .ics or .svg into a reader's `input`).
  Random outputs are best tested this way.
- **Shell on this laptop:**
  - `python3` has no Pillow; use `python3.12`.
  - Run exiftool as `perl /opt/homebrew/bin/exiftool`.
  - The worktree guard refuses Bash lines that combine `export PATH` with git commands, or that
    define shell functions; put longer commands in a script file.
- **Out-of-scope bugs** you notice (for example, the CLI printing a stack trace when it cannot write its
  output) go in the case file's `notes`.
