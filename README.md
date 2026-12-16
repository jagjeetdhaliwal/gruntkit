# Gruntkit

Small, exact utilities for AI agents. Language models are unreliable at mechanical work such as hashing, encoding, counting and diffing, so Gruntkit gives them deterministic tools for it.

There are 1,232 tools, plus 92 apps that run only in the browser. The tools are one registry with three ways in:

| Surface | How |
|---|---|
| MCP server (stdio) | `gruntkit mcp` |
| MCP server (hosted, Streamable HTTP) | `https://gruntkit.com/mcp`, the tools that take text and numbers |
| Command line | `gruntkit <tool> [input] [--param value] [--json]`, `gruntkit search <words>` |
| Website | `npm run dev`, every tool runs in the browser |

### The MCP server lists three tools, not every tool

Listing every tool puts more than a megabyte of JSON Schema, over 300,000 tokens, into an agent's context before it has done anything. By default `gruntkit mcp` lists `search_tools`, `describe_tool` and `run_tool`, which take about 2 kB, and the agent looks up what it needs. `node scripts/measure-mcp-listing.ts` prints both sizes, and [gruntkit.com/agents](https://gruntkit.com/agents) states them for the current version.

- `gruntkit mcp --tools hash-sha256,json-format` also lists the named tools directly.
- `gruntkit mcp --all` lists every tool directly and drops the three lookup tools.

### Files

File parameters take local paths. Tools that produce files save them beside the input, or in `--output-dir` (`outputDir` over MCP), and never overwrite. On the website, files are picked and downloaded in the browser.

### The hosted MCP server

`https://gruntkit.com/mcp` serves the same three tools over Streamable HTTP, for clients that take a URL instead of starting a program (Claude's connectors and plugin directory, `claude mcp add --transport http gruntkit https://gruntkit.com/mcp`, Cursor, VS Code). A remote run sends its arguments to gruntkit.com, where the tool runs; they are processed there and not stored, and there are no sessions or accounts. The local install (`npx -y gruntkit mcp`) keeps everything on your machine and runs every tool. The website's tools still run in the browser: only the hosted server sends anything to gruntkit.com.

It runs over 700 of the tools: those that take text and numbers. `src/remote.ts` decides from the registry: a tool that takes or writes files, needs FFmpeg, is in `HEAVY` (key generation, key stretching), or whose engine needs a data set, a worker thread or code made from strings at run time (`LOCAL_ENGINES`) runs only in the local install. `search_tools` marks those `[local install only]`, `describe_tool` says why, and `run_tool` answers with the install line. Requests are capped at 1 MB, replies at 1 MB (a longer result is cut to its first 20,000 characters) and each IP address at 120 requests a minute.

It is a Worker of its own, `gruntkit-mcp` (`src/mcp-worker.ts`, `wrangler.mcp.jsonc`): the registry it loads is about 23 MB of code (5.8 MB gzipped), and kept apart it never slows the startup of the site's Worker, whose script stays at about 30 KB, nor shares its CPU time. The site's Worker passes `/mcp` to it through the service binding `MCP` and answers 503 without it; it reaches the site's `/api/rates` and `/api/pwned/` through its binding `SITE`. Each run may use 10 seconds of CPU time (`limits.cpu_ms`). `src/mcp-server.ts` builds the server for both transports, so the stdio and hosted servers share their tools and answers; `src/mcp-http.ts` adds the HTTP side (CORS for any web page, Origin checks, body and reply limits, the rate limit). `test/mcp-http.test.ts` covers it in Node, `test/remote.test.ts` checks `LOCAL_ENGINES` against every example run on the Worker's platform with code generation refused as in Workers, and `npm run test:workerd` runs both Workers with `wrangler dev` and every example of every remote tool through `/mcp` (it needs `web/dist` to exist).

### Install as a Claude Code plugin

```sh
claude plugin marketplace add jagjeetdhaliwal/gruntkit
claude plugin install gruntkit@gruntkit
```

`claude plugin install gruntkit-remote@gruntkit` installs the hosted server instead: `plugins/gruntkit-remote/` names only `https://gruntkit.com/mcp`, runs nothing on the machine, and is the one for Claude's plugin directory, which takes remote servers.

The plugin (`plugins/gruntkit/`, listed by `.claude-plugin/marketplace.json`) adds the MCP server as `npx -y gruntkit mcp` and a skill that teaches an agent the command line (`npx -y gruntkit search`, `describe` and `<tool> --json`) for where MCP is not set up. `server.json` describes the same server, and the hosted one under `remotes`, for the [MCP Registry](https://registry.modelcontextprotocol.io), where it is listed as `com.gruntkit/gruntkit`; `npm publish` updates that listing afterwards (`scripts/publish-registry.ts`). `test/mcp.test.ts` keeps their versions equal to `package.json`'s and re-runs the skill's examples.

Each release has an entry in [CHANGELOG.md](CHANGELOG.md), which the website shows at [gruntkit.com/changelog](https://gruntkit.com/changelog) (and as an Atom feed at `/changelog.xml`). Before raising the version, move the Unreleased items under a heading for the new version and the day it is published; `test/site-pages.test.ts` fails while `package.json`'s version has no entry.

### Try it on Glama

[![Gruntkit MCP server](https://glama.ai/mcp/servers/jagjeetdhaliwal/gruntkit/badges/card.svg)](https://glama.ai/mcp/servers/jagjeetdhaliwal/gruntkit)

Gruntkit is listed on [Glama](https://glama.ai/mcp/servers/jagjeetdhaliwal/gruntkit). There you can browse the server's tools and check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing it.

## Develop

Needs Node 22 or newer (source runs directly, no build step for development).

```sh
npm install
npm test             # run the tool tests
npm run test:browser # Playwright: the site in Chromium, Firefox and WebKit, plus phone touch
node src/cli.ts selftest  # every tool's worked examples, in Node (the site runs the same at /selftest)
npm run cli -- list  # run the CLI from source
npm run mcp          # run the MCP server from source
npm run dev          # website with live reload
npm run typecheck    # type-check the tools, the site, and the scripts and tests
```

```sh
npm run build        # compile the package to dist/
npm run build:web    # write catalog.json, llms.txt + llms-full.txt, build the site to web/dist/
```

## How it fits together

- `src/registry.ts`: the types, argument checking, and JSON Schema generation.
- `src/engines/`: the code that does the work. An engine is a set of params and a `run` function.
- `src/tools/<group>.ts`: the tool lists, joined in `src/tools.ts`. A tool is an engine plus a preset, so one engine backs several tools (`json` backs `json-format`, `json-minify` and `json-validate`).
- `src/platform.ts`: what differs between Node and browsers (drawing, PDF reading), passed to engines so they stay portable. `src/node/` and `web/src/platform.ts` implement it.
- `web/src/apps/`: interactive browser-only apps (timers, recorders, viewers). They are not offered over MCP or the CLI.
- `src/taxonomy.ts`: how the website groups tools and apps: sections by what you have (Images, PDFs, Text…, each a page such as `/images`) and job groups within them, with short labels. Every tool and app must sit in exactly one group (`test/taxonomy.test.ts`).
- `src/search.ts`: the ranking used by the CLI, the MCP server and the website's search.
- `web/src/`: the site. `main.ts` routes; `views.ts` holds markup shared with `scripts/prerender.ts`; `home.ts`, `category.ts`, `tool-page.ts`, `pages.ts`, `palette.ts` (⌘K search), `storage.ts` (everything kept in the browser, under the `gruntkit:v1:` prefix), `offline-sw.ts` (the service worker that keeps used pages for offline use; see "Offline copies" below) and `theme.ts`.
- `parity/`: which reference tools each group built, covered or skipped, and why.
- `src/cli.ts`, `src/mcp.ts`, `src/catalog.ts`, `web/`: all generated from the tool list. None of them names a tool.

### Add a tool

1. Write an engine in `src/engines/`, or reuse one.
2. Add a `defineTool(...)` record to the group's file in `src/tools/`.
3. Add a test in `test/<group>.test.ts`.

The CLI flags, MCP schema, catalog entry and web form appear on their own.

Engines must work in both Node and the browser: use web-standard APIs (`crypto.subtle`, `TextEncoder`, `btoa`) and no `node:` imports; ask the `platform` argument for drawing or PDF reading. Throw `ToolError` for mistakes in the caller's input.

## Deploy the site

`wrangler.jsonc` serves `web/dist` as a static site on Cloudflare, and `wrangler.mcp.jsonc` the hosted MCP server, which is deployed first because the site's Worker binds to it:

```sh
npm run deploy                 # npm run pages:snapshot && npm run build:web && npx wrangler deploy -c wrangler.mcp.jsonc && npx wrangler deploy
npm run indexnow -- --send     # optional, after the deploy: tells Bing and other IndexNow engines which pages changed
```

`pages:snapshot` saves the live site's `/pages.json` (a fingerprint of what each page says, and the day that last changed) to `.cache/`. The build compares it with its own: a page that says what it said keeps its date in the sitemaps, a new or changed one gets today's, and a build with no snapshot writes no dates at all, so `<lastmod>` is never the day of the build (`scripts/page-dates.ts`). `npm run indexnow` lists the pages the build adds, changes or removes against that snapshot and sends nothing; with `--send` it first checks that the live site serves this build, then tells [IndexNow](https://www.indexnow.org) about those pages only. The first time, the live site has no record and every page counts as new: IndexNow is not meant for a whole site at once, so that needs `--send --first`. The key in `web/public/<key>.txt` proves the request comes from this site; it is public by design.

The audio and video tools load the ffmpeg.wasm core from `/vendor/ffmpeg/<version>/`, which `web/worker.js` serves from the R2 bucket bound as `MEDIA` (the `.wasm` is about 31 MiB, over the 25 MiB static-asset limit). Once, and again whenever `@ffmpeg/core` is upgraded:

```sh
npx wrangler r2 bucket create gruntkit-media   # first time only
node scripts/upload-vendor.ts ffmpeg           # uploads ffmpeg-core.js and ffmpeg-core.wasm (--dry-run prints the commands)
node scripts/upload-vendor.ts protomaps        # uploads the GPX viewer's world basemap from vendor-build/ (see the script)
node scripts/fetch-pandoc.ts && node scripts/upload-vendor.ts pandoc   # pandoc.wasm.gz for the document converters, via vendor-build/
```

`vite dev`, `vite preview` and the browser tests serve the same paths from `node_modules` (see `web/vite.config.ts`).

`web/worker.js` also decides how long a browser keeps each file after a deploy. Pages, `robots.txt`, the sitemap, `llms.txt`, `llms-full.txt` and `catalog.json` are checked on every visit. Files in `/assets/` (named by Vite after a hash of their content) and the libraries in a folder named by their version (`/pyodide/`, `/typescript-lib/`, `/bergamot/`) are kept for a year, so never put a file in `web/public/assets/`. Fonts are kept for 30 days and icons, `preview.png` and the manifest for a day: to change one at once, give it a new name. On `https://gruntkit.com` the worker sends `Strict-Transport-Security: max-age=31536000`, so the domain has to stay on https for a year after the last answer that carried it.

### Offline copies (service worker)

Every page registers `/sw.js` (`web/src/offline-sw.ts`, rules in `web/src/offline-rules.ts`, built by `scripts/build-sw.ts` from `scripts/prerender.ts`), which keeps what a visitor has used so it opens again without a connection, and nothing else:

- A page's HTML is kept when it is opened or fetched by a link inside the site. Pages are network first: after 3 s without an answer the kept copy is shown, and offline with no copy a small page lists the pages that are kept. HTML is never served from the copy while the network answers in time.
- The files that page used are kept with it: `/assets/` (named by their content), the versioned libraries, the `/vendor/` engines and models a tool fetched (FFmpeg, pandoc, the speech model...), fonts, icons, the manifest and pdf.js data. The AI image models are not, since their tools keep them in a cache of their own; nor are range requests (the GPX basemap, the city tables), non-GET requests, other sites, `/api/`, `pages.json`, `catalog.json`, `llms*.txt`, sitemaps, or any answer marked `no-store`.
- Beyond 500 MB (or a third of the browser's quota, if that is less) the pages used least recently are let go, with the files no remaining page uses. When the browser refuses a write for lack of space, the least recently used half goes and the write is tried once more.
- Pages and the index of what is kept live in `gruntkit-offline-pages-<build>` (the build name is a hash of the worker and of `/assets/`); files in `gruntkit-offline-files-v1`, since their addresses change with their content. A new build's worker takes over at once, copies the kept pages into its own cache, deletes the old one and deletes files no kept page uses. A page whose code is gone because a newer build is live loads itself again from that build, once (`web/src/new-build.ts`).
- `/your-data` lists the kept pages and their total size from the same index, and clears them.

To turn the worker off everywhere without a new build, set the Worker variable `OFFLINE` to `"off"` (`wrangler.jsonc` `vars`, or the dashboard): `/sw.js` is then a worker that deletes the copies and answers nothing. Rolling back to a build from before the worker needs nothing: its pages lack `<meta name="gruntkit-offline" content="keep">`, and a worker that reads such a page deletes its copies and unregisters.

### AI search (one-time setup)

The home search box and the ⌘K palette rank tools on the visitor's device as they type. When a query has three or more words and the local matches are weak (`weakMatches` in `src/search.ts`), the box waits for a 700 ms pause and sends only the typed words to `/api/search`, at most once per normalised query per page session; the last row, “Describe it, and we’ll find the tool”, sends any query at once (`web/src/search-box.ts`, `web/src/palette-ai.ts`). `web/worker.js` answers with [Cloudflare AI Search](https://developers.cloudflare.com/ai-search/) (search-only retrieval), caches per normalised query for a day, and limits to 20 requests a minute per IP address. Until the binding exists the endpoint answers 503 and the box shows one quiet line, “Suggestions are unavailable right now.”; everything else works.

The AI Search instance crawls gruntkit.com from its sitemap. Every tool, app and alias has a pre-built page whose address is its id, so a result's page is the tool; results from other pages (home, sections) are dropped. It picks up new tools when it re-crawls; nothing is uploaded by hand.

With no sitemap of its own set under Parser options, the instance reads every `Sitemap:` line of `robots.txt` and follows sitemap index files ([parse types](https://developers.cloudflare.com/ai-search/configuration/data-source/website/parse-types/)). `scripts/prerender.ts` therefore writes one `Sitemap:` line, for `/sitemap.xml`, which lists every page to index in one file. The same addresses are also split by kind of page into `/sitemap-tools.xml`, `/sitemap-apps.xml`, `/sitemap-aliases.xml` and `/sitemap-pages.xml`, listed by `/sitemap-index.xml`: submit that index in Search Console to see indexing for each kind. It is left out of `robots.txt` so that the instance does not read every page twice. The instance's crawler declares the purposes `search` and `ai-input`, and is turned away if the `Content-Signal` line of `robots.txt` sets either to `no`.

Create it in the dashboard (AI → AI Search → Create, namespace `default`). `wrangler ai-search create` (wrangler 4.173) refuses without an AI Search service token, although a website source does not need one; the dashboard does not ask for it.

1. **Data source:** Website, `https://gruntkit.com`, parse type **Sitemap**. The domain must be on the same Cloudflare account.
2. **Parsing mode:** the static one, not "Rendered site": every page is pre-built with its full text, so no browser is needed.
3. **Content selector:** URL pattern `**`, CSS selector `main`, so the sidebar, header and footer that every page repeats are not indexed.
4. **Retrieval:** the defaults (hybrid search, no rewriting or reranking, 10 results, score 0.4). The worker asks for 10 results, the instance's maximum, and returns up to 5 distinct tools.
5. **Name:** `gruntkit-tools`, which the `ai_search` binding in `wrangler.jsonc` names (binding `AI_SEARCH`). AI Search bindings need a `compatibility_date` of 2026-03-27 or later.
6. **Check it:** `npx wrangler ai-search stats gruntkit-tools` for indexing progress, `npx wrangler ai-search search gruntkit-tools --query "make my photo smaller"` for results.

Leave the instance's public endpoint off. Its widgets search as the visitor types, which would send every keystroke to Cloudflare and load a third-party script, and its `/mcp` only searches page text; `gruntkit mcp` already finds tools on the agent's own machine and runs them.

Wrangler's `r2` and `ai-search` commands do not read `account_id` from `wrangler.jsonc`; when the login can see several accounts, set `CLOUDFLARE_ACCOUNT_ID` to the one in that file.

### Exchange rates

The currency tools (`currency-converter`, `historical-exchange-rates`, `currency-chart` and the pair pages such as `/usd-to-inr`) read whole rate tables from `/api/rates`, which `web/worker.js` builds from [Frankfurter](https://frankfurter.dev) (reference rates from central banks; free, no key, caching encouraged) and caches at the edge: the latest table for 3 hours, a past day (`/api/rates/<YYYY-MM-DD>`) for 30 days, and a series (`/api/rates/series/<BASE>/<RANGE>`, for a fixed list of bases and ranges) for 6 hours. Only national currencies are passed on; Frankfurter's crypto and metal quotes are dropped. A request names only which table, never an amount or anything else typed. The CLI and MCP server ask `https://gruntkit.com/api/rates`, or take a table with `--rates`; the engines are pure functions over the table, so their examples and tests run offline. No setup is needed.

## Browser tests

`npm run test:browser` builds the site (`npm run build:web`), serves `web/dist` and runs the specs in `test/browser/` (see `playwright.config.ts`). WebKit's recorder tests run one at a time in their own project (`webkit-capture`): its fake microphone and camera deliver nothing when several pages capture at once. On macOS 26, WebKit needs the macOS 15 build: `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=mac15-arm64 npx playwright install --force webkit`.

## Audio and video (FFmpeg)

The media tools (`category: media`, `src/engines/media/`) build an FFmpeg argument list from checked parameters; no caller text reaches FFmpeg as a file name or filter. Measuring (peak, loudness by ITU-R BS.1770, pitch, silence) is done in JavaScript on decoded samples, so it does not depend on the FFmpeg version.

- **CLI and MCP server:** use the `ffmpeg` and `ffprobe` on your `PATH` (or `GRUNTKIT_FFMPEG` / `GRUNTKIT_FFPROBE`), run without a shell in a temporary directory with a time limit. Gruntkit does not ship FFmpeg; without it the media tools say how to install it (`brew install ffmpeg`, `apt install ffmpeg`, or <https://ffmpeg.org/download.html>).
- **Website:** runs [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) (`@ffmpeg/core`, the single-threaded build of FFmpeg 5.1.4) in a web worker, downloaded from this site only when a media tool first runs.

### Licence note

Gruntkit is MIT. The ffmpeg.wasm core is **GPL-2.0-or-later**. It is not part of the npm package and is never bundled into the site's JavaScript: it is a separate file (`ffmpeg-core.wasm` and its loader `ffmpeg-core.js`, from `@ffmpeg/core` 0.12.10) that the browser loads at run time. Source: [ffmpeg.wasm v0.12.10](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10) (build scripts) and [FFmpeg 5.1.4](https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz). The media tool pages and `/agents` carry the same notice.

`pdf-digital-sign` reads `.p12`/`.pfx` certificate files with [node-forge](https://github.com/digitalbazaar/forge), which is dual-licensed BSD-3-Clause or GPL-2.0; Gruntkit uses it under BSD-3-Clause. Only its PKCS #12 modules are loaded, with a dynamic `import()` when a certificate file is read, so they are a separate chunk on the site. Everything else in the signing and verifying tools (CMS, X.509, the PDF update) is Gruntkit's own code on Web Crypto (`src/engines/pdf/signature.ts`, `cms.ts`, `der.ts`).

## Libraries downloaded on first use

A few large libraries serve only a handful of tools, so the npm package does not install them: ImageMagick (camera RAW, EXR, XCF), OpenCV (panoramas, perspective), libheif (HEIC), libjxl (JPEG XL), OpenJPEG (JPEG 2000), qpdf (fast web view), sql.js (SQL), OpenPGP.js (PGP), nerdamer (algebra), Harper (grammar, about 95 MB) and bergamot-translator (offline translation). The first time the CLI or MCP server runs a tool that needs one, it downloads that library's exact release from the npm registry, checks it against the hash pinned in `src/node/on-demand.ts`, and keeps it in `~/.cache/gruntkit/libraries/` (`$XDG_CACHE_HOME/gruntkit/libraries/`, or `%LOCALAPPDATA%\gruntkit\libraries\` on Windows). A copy installed beside Gruntkit, as in a checkout, is used instead. `gruntkit libraries` shows what is cached; `gruntkit libraries install` fetches them all ahead of time; `GRUNTKIT_NO_DOWNLOAD=1` forbids downloads. The website already loads each one only when a tool runs. When updating one of these packages, update its version and integrity hash there too (from `package-lock.json`).

The offline translator's models (Firefox Translations, MPL-2.0, about 90 MB for six pairs) are downloaded the same way, file by file as a language pair is first used, from gruntkit.com's copy, each checked against the SHA-256 pinned in `src/engines/language/translate-models.ts` and kept in `~/.cache/gruntkit/translate-models/<version>/`. `GRUNTKIT_TRANSLATE_MODELS` names a folder that already holds them.

## Documents (pandoc)

The document converters (`document-converter` and its presets such as `markdown-to-docx`, `src/engines/pandoc/`) run [pandoc](https://pandoc.org). The engine picks the formats from a fixed list and builds pandoc's options itself; pandoc always runs with `--sandbox`, so it reads only the document it was given and fetches nothing (pictures linked by URL are left out).

- **CLI and MCP server:** use, in this order, `GRUNTKIT_PANDOC_WASM` (the path of a `pandoc.wasm` or `pandoc.wasm.gz`, run with `node:wasi`), `GRUNTKIT_PANDOC` (the path of a pandoc program), a `pandoc.wasm` in `~/.cache/gruntkit/pandoc/` (`$XDG_CACHE_HOME/gruntkit/pandoc/`, or `%LOCALAPPDATA%\gruntkit\pandoc\` on Windows), one in `vendor-build/pandoc/<version>/` in a checkout, and finally `pandoc` on `PATH`. Gruntkit does not ship pandoc; without it the converters say how to get it: install pandoc 3 (`brew install pandoc`, `winget install pandoc`, <https://pandoc.org/installing.html>), or download [pandoc-3.14-wasm.zip](https://github.com/jgm/pandoc/releases/tag/3.14) and put its `pandoc.wasm` in the cache folder (`node scripts/fetch-pandoc.ts --cache` does that in a checkout). The worked examples were checked against pandoc 3.14.
- **Website:** runs the official `pandoc.wasm` 3.14 in a web worker through [@bjorn3/browser_wasi_shim](https://github.com/bjorn3/browser_wasi_shim) (MIT or Apache-2.0), with the document in memory. The module is stored gzipped (about 16 MB instead of 60) and unpacked with `DecompressionStream`; it is downloaded only when a converter first runs, with progress shown.

Pandoc is **GPL-2.0-or-later**. It is not part of the npm package and is never bundled into the site's JavaScript: `pandoc.wasm` is a separate file the browser loads at run time. Source: [pandoc 3.14](https://github.com/jgm/pandoc/tree/3.14). The converter pages and `/agents` carry the same notice.
