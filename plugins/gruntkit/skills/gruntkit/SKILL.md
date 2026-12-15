---
name: gruntkit
description: "Runs exact, deterministic utilities from the command line with npx -y gruntkit, instead of working results out in-model: hashes and checksums, Base64, URL and hex encoding, character and word counts, text diffs, JSON, CSV and YAML conversion and validation, unit, date and number arithmetic, and PDF, image, audio and zip operations. Use when a result must be exactly right, such as a SHA-256, a word count, a converted file or a merged PDF."
license: MIT
compatibility: Requires Node.js 22 or newer with npx. The first run downloads the gruntkit package from npm.
---

# Gruntkit

Gruntkit is a command-line registry of small tools that return exact results. Find a tool, read its parameters, run it. Do not work out by hand what a tool can compute.

If the Gruntkit MCP tools `search_tools`, `describe_tool` and `run_tool` are available, they reach the same tools; use either.

## Commands

```sh
npx -y gruntkit search <words> [--json]    # find tools by what they do; every word must match
npx -y gruntkit describe <tool-id>         # a tool's parameters: type, default, required
npx -y gruntkit <tool-id> [input] [--param value ...] [--json]   # run a tool
```

- Take tool ids from `search` (`hash-sha256`, `csv-to-json`, `pdf-merge`); do not guess them.
- The main input is the first bare argument, or standard input when piped.
- Parameters are `--kebab-case value`. Booleans are `--flag` or `--no-flag`.
- Exit code 0 is success. 1 means the input was refused and the message says what to change. 2 is an unexpected failure.
- The first run downloads the package (about 130 MB), so give it a generous timeout; later runs start in about a second.

## `--json`

With `--json` a run prints one JSON object:

- Success: `{"ok":true,"tool":"<id>","text":"<result>","data":{...}}`. `data` holds the result as fields. `files` lists saved files, and `note` carries a warning, when there is one.
- Failure: `{"ok":false,"tool":"<id>","error":"<what was wrong>"}`.

Without `--json` only the result text is printed, which suits piping.

## Files

File parameters take local paths. A tool that produces files saves them beside the first input file (in the current directory when there is none), or in `--output-dir`. It never overwrites: a name that exists gets a numeric suffix, so read the saved paths from `files`.

## Examples

Find a tool, read its parameters, run it:

```console
$ npx -y gruntkit search sha256 hash
hash-sha256              Compute the SHA-256 digest of text, as hex.
file-hash                Compute the MD5, SHA-1, SHA-256, SHA-384, SHA-512 or CRC-32 checksum of one or more files as lower-case hex in the "<checksum>  <name>" layout of sha256sum, and optionally verify it against an expected value.
$ npx -y gruntkit describe hash-sha256
hash-sha256: Compute the SHA-256 digest of text, as hex.

  --input        text  (required)  Text to hash (as UTF-8 bytes).
$ npx -y gruntkit hash-sha256 hello --json
{"ok":true,"tool":"hash-sha256","text":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824","data":{"algorithm":"SHA-256","hex":"2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"}}
```

Piped input with a boolean and a number parameter:

```console
$ printf '{"b":1,"a":[2,3]}' | npx -y gruntkit json-format --sort-keys --indent 4
{
    "a": [
        2,
        3
    ],
    "b": 1
}
```

Files in, file out (`<cwd>` stands for the absolute path of the directory the command ran in):

```console
$ npx -y gruntkit pdf-merge cover.pdf report.pdf --output-dir out --json
{"ok":true,"tool":"pdf-merge","text":"cover-merged.pdf (2 pages, 936 bytes)\n  cover.pdf: 1 page\n  report.pdf: 1 page\nSaved: <cwd>/out/cover-merged.pdf","data":{"file":"cover-merged.pdf","pages":2,"bytes":936,"sources":[{"file":"cover.pdf","pages":1},{"file":"report.pdf","pages":1}]},"files":["<cwd>/out/cover-merged.pdf"]}
```

A refused input (exit code 1):

```console
$ npx -y gruntkit text-to-pdf hi --font comic --json
{"ok":false,"tool":"text-to-pdf","error":"text-to-pdf: \"font\" must be one of: helvetica, times, courier"}
```
