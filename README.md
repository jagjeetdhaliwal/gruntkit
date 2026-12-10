# Gruntkit

Small, exact utilities for AI agents. Language models are unreliable at mechanical work such as hashing, encoding, counting and diffing, so Gruntkit gives them deterministic tools for it.

One registry, three ways in:

| Surface | How |
|---|---|
| MCP server (stdio) | `gruntkit mcp` |
| Command line | `gruntkit <tool> [input] [--param value] [--json]`, `gruntkit search <words>` |
| Website | `npm run dev`, every tool runs in the browser |

### The MCP server lists three tools, not hundreds

Listing every tool would cost an agent about 100,000 tokens of context. By default `gruntkit mcp` lists `search_tools`, `describe_tool` and `run_tool`, and the agent looks up what it needs.

- `gruntkit mcp --tools hash-sha256,json-format` also lists the named tools directly.
- `gruntkit mcp --all` lists every tool directly and drops the three lookup tools.

### Files

File parameters take local paths. Tools that produce files save them beside the input, or in `--output-dir` (`outputDir` over MCP), and never overwrite. On the website, files are picked and downloaded in the browser.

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
- `src/tools/<group>.ts`: the tool lists, joined in `src/tools.ts`. A tool is an engine plus a preset, so one engine backs several tools (`json` backs `json-format`, `json-minify` and `json-validate`).
- `src/platform.ts`: what differs between Node and browsers (drawing, PDF reading), passed to engines so they stay portable. `src/node/` and `web/src/platform.ts` implement it.
- `web/src/apps/`: interactive browser-only apps (timers, recorders, viewers). They are not offered over MCP or the CLI.
- `src/taxonomy.ts`: how the website groups tools and apps: sections by what you have (Images, PDFs, Text…, each a page such as `/images`) and job groups within them, with short labels. Every tool and app must sit in exactly one group (`test/taxonomy.test.ts`).
- `src/search.ts`: the ranking used by the CLI, the MCP server and the website's search.
- `web/src/`: the site. `main.ts` routes; `views.ts` holds markup shared with `scripts/prerender.ts`; `home.ts`, `category.ts`, `tool-page.ts`, `pages.ts`, `palette.ts` (⌘K search), `storage.ts` (everything kept in the browser, under the `gruntkit:v1:` prefix) and `theme.ts`.
- `parity/`: which reference tools each group built, covered or skipped, and why.
- `src/cli.ts`, `src/mcp.ts`, `src/catalog.ts`, `web/`: all generated from the tool list. None of them names a tool.

### Add a tool

1. Write an engine in `src/engines/`, or reuse one.
2. Add a `defineTool(...)` record to the group's file in `src/tools/`.
3. Add a test in `test/<group>.test.ts`.

The CLI flags, MCP schema, catalog entry and web form appear on their own.

Engines must work in both Node and the browser: use web-standard APIs (`crypto.subtle`, `TextEncoder`, `btoa`) and no `node:` imports; ask the `platform` argument for drawing or PDF reading. Throw `ToolError` for mistakes in the caller's input.

## Deploy the site

`wrangler.jsonc` serves `web/dist` as a static site on Cloudflare:

```sh
npm run build:web && npx wrangler deploy
```

The audio and video tools load the ffmpeg.wasm core from `/vendor/ffmpeg/<version>/`, which `web/worker.js` serves from the R2 bucket bound as `MEDIA` (the `.wasm` is about 31 MiB, over the 25 MiB static-asset limit). Once, and again whenever `@ffmpeg/core` is upgraded:

```sh
npx wrangler r2 bucket create gruntkit-media   # first time only
node scripts/upload-ffmpeg.ts                  # uploads ffmpeg-core.js and ffmpeg-core.wasm (--dry-run prints the commands)
```

`vite dev`, `vite preview` and the browser tests serve the same paths from `node_modules` (see `web/vite.config.ts`).

### AI search (one-time setup)

The ⌘K palette ranks tools on the visitor's device. Its last row, “Ask AI to pick a tool”, sends only the typed words to `/api/search`, which `web/worker.js` answers with [Cloudflare AI Search](https://developers.cloudflare.com/ai-search/) (search-only retrieval, up to 5 results), caches per normalised query for a day, and limits to 20 requests a minute per IP address. Until the binding exists the endpoint answers 503 and the palette says AI search is unavailable; everything else works.

1. **Build the documents.** `npm run search-docs` writes one small markdown file per tool, browser app and alias to `search-docs/tools/<id>.md` (name, description, keywords, other names, example titles), plus `manifest.json` and `upload.sh`.
2. **Create an R2 bucket** for them, for example `gruntkit-search` (dashboard: R2 → Create bucket, or `npx wrangler r2 bucket create gruntkit-search`).
3. **Upload the files with their `tool_id` metadata.** Each object needs the custom metadata `tool_id=<id>` (the S3 header `x-amz-meta-tool_id`). Create an R2 API token with write access to the bucket, then run `ACCOUNT_ID=<account id> BUCKET=gruntkit-search AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… bash upload.sh` from `search-docs/` (it uses the AWS CLI against R2's S3 endpoint). Re-run steps 1 and 3 when tools change.
4. **Create an AI Search instance** on that bucket (dashboard: AI → AI Search → Create, data source R2, bucket `gruntkit-search`), named for example `gruntkit-tools`.
5. **Define the `tool_id` metadata field** in the instance's indexing settings as a custom metadata attribute (`field_name: tool_id`, `data_type: text`), so it is indexed and returned with each result. Changing the schema re-indexes the bucket. The worker falls back to the file name (`tools/<id>.md`) if the field is missing.
6. **Bind it to the worker**: uncomment the `ai_search` block in `wrangler.jsonc` (binding `AI_SEARCH`, `instance_name` set to your instance) and deploy. AI Search bindings need a `compatibility_date` of 2026-03-27 or later.

## Audio and video (FFmpeg)

The media tools (`category: media`, `src/engines/media/`) build an FFmpeg argument list from checked parameters; no caller text reaches FFmpeg as a file name or filter. Measuring (peak, loudness by ITU-R BS.1770, pitch, silence) is done in JavaScript on decoded samples, so it does not depend on the FFmpeg version.

- **CLI and MCP server:** use the `ffmpeg` and `ffprobe` on your `PATH` (or `GRUNTKIT_FFMPEG` / `GRUNTKIT_FFPROBE`), run without a shell in a temporary directory with a time limit. Gruntkit does not ship FFmpeg; without it the media tools say how to install it (`brew install ffmpeg`, `apt install ffmpeg`, or <https://ffmpeg.org/download.html>).
- **Website:** runs [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) (`@ffmpeg/core`, the single-threaded build of FFmpeg 5.1.4) in a web worker, downloaded from this site only when a media tool first runs.

### Licence note

Gruntkit is MIT. The ffmpeg.wasm core is **GPL-2.0-or-later**. It is not part of the npm package and is never bundled into the site's JavaScript: it is a separate file (`ffmpeg-core.wasm` and its loader `ffmpeg-core.js`, from `@ffmpeg/core` 0.12.10) that the browser loads at run time. Source: [ffmpeg.wasm v0.12.10](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10) (build scripts) and [FFmpeg 5.1.4](https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz). The media tool pages and `/agents` carry the same notice.
