# Gruntkit

Small, exact utilities for AI agents. Language models are unreliable at mechanical work such as hashing, encoding, counting and diffing, so Gruntkit gives them deterministic tools for it.

One registry, three ways in:

| Surface | How |
|---|---|
| MCP server (stdio) | `gruntkit mcp` |
| Command line | `gruntkit <tool> [input] [--param value] [--json]` |
| Website | `npm run dev`, every tool runs in the browser |

## Develop

Needs Node 22 or newer (source runs directly, no build step for development).

```sh
npm install
npm test             # run the tool tests
npm run cli -- list  # run the CLI from source
npm run mcp          # run the MCP server from source
npm run dev          # website with live reload
npm run typecheck
```

```sh
npm run build        # compile the package to dist/
npm run build:web    # write catalog.json + llms.txt, build the site to web/dist/
```

## How it fits together

- `src/registry.ts`: the types, argument checking, and JSON Schema generation.
- `src/engines/`: the code that does the work. An engine is a set of params and a `run` function.
- `src/tools.ts`: the tool list. A tool is an engine plus a preset, so one engine backs several tools (`json` backs `json-format`, `json-minify` and `json-validate`).
- `src/cli.ts`, `src/mcp.ts`, `src/catalog.ts`, `web/`: all generated from the tool list. None of them names a tool.

### Add a tool

1. Write an engine in `src/engines/`, or reuse one.
2. Add a `defineTool(...)` record to `src/tools.ts`.
3. Add a test in `test/tools.test.ts`.

The CLI flags, MCP schema, catalog entry and web form appear on their own.

Engines must work in both Node and the browser: use web-standard APIs (`crypto.subtle`, `TextEncoder`, `btoa`) and no `node:` imports. Throw `ToolError` for mistakes in the caller's input.

## Deploy the site

`wrangler.jsonc` serves `web/dist` as a static site on Cloudflare:

```sh
npm run build:web && npx wrangler deploy
```
