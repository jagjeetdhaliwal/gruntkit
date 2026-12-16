# Changelog

What changed in each release of Gruntkit, newest first. A release is a version of the npm package `gruntkit`, dated by the day npm published it (UTC). The website at gruntkit.com is built from the same repository, so its changes are listed with the release they came with.

## Unreleased

### Added

- The MCP server is also hosted at `https://gruntkit.com/mcp`, over Streamable HTTP, with nothing to install. It lists the same three tools as the local server and runs the tools that take text and numbers. Tools that read or write files run only in the local install, and the hosted server says so when it is asked for one.
- A second Claude Code plugin, `gruntkit-remote`, connects Claude Code to the hosted server.
- The website has an About page, this changelog, and a privacy page.

### Changed

- The hosted server takes requests of up to 1 MB, cuts a longer reply to a preview, and allows each IP address 120 requests a minute. Claude's connectors call from Anthropic's published addresses on behalf of many people, so each of those addresses is allowed 6,000 a minute.
- The For agents page, the README, llms.txt and the MCP Registry entry describe the hosted server.
- The release step that updates the MCP Registry waits up to 15 minutes for npm to serve the new version, and reads the registry's own list of versions before it reports a failure.

## 0.6.1 - 2026-12-16

### Added

- Gruntkit is under the MIT licence, and its source is public at https://github.com/jagjeetdhaliwal/gruntkit. npm's page links the repository.
- The Claude Code plugin installs from the repository with `claude plugin marketplace add jagjeetdhaliwal/gruntkit` and `claude plugin install gruntkit@gruntkit`. It runs the npm version released with it, and the For agents page shows the two lines.
- Each app's page lists what the app does, its keys, the files it opens and saves, what it keeps in the browser and whether it works offline.
- Hash, checksum and encoding pages say what the algorithm is and show its test vectors, checked against the published values.
- Audio and video converter, compressor and trimmer pages show the codecs each format is written with, and when a stream is copied unchanged.
- glama.json names the maintainer, so the Glama listing can be claimed, and the README links the listing.

### Changed

- Every npm release also updates Gruntkit's listing in the MCP Registry.
- The plugin's manifest no longer has a "network" field, which Claude Code never read.

### Fixed

- Eight fixes to the apps: the to-do list moves a task past the next one on screen in a filtered view, the tally's minus button is named for what it does, the spectrum analyser finds a tone when 0 Hz is loudest, the click speed test no longer counts a click after the round ends, the mouse test counts a button pressed while another is held, the ear trainer names notes in the direction they were played, and downloads started by an app all go through one path that works in every browser.

## 0.6.0 - 2026-12-16

### Added

- Pages you have used open again without a connection: a service worker keeps them and the files they used. The Your data page has a switch to keep none.
- A new tool, Passport Photo at Print Size (`id-photo`).
- Calculators that work by a closed-form rule show their formula, and converter pages a table of common values, each checked against the tool by a test.
- Most tool pages show a worked example that the build made by running the tool, and preset pages show data of their own.
- A For agents page: how to add the MCP server to each client, the measured size of its tool listing, a real session, and the tools' limits and licences. llms.txt is a short index, and llms-full.txt has a line for each tool.
- Gruntkit is ready for MCP registries and Claude Code: `server.json` for the MCP Registry as `com.gruntkit/gruntkit`, and a Claude Code plugin with the MCP server and a skill for the command line. The server sends its title, website and short instructions.
- The MCP server's tool annotations say which tools can reach the network.
- Every page can also be read as markdown or plain text, and sitemaps say when each page last changed.

### Changed

- 162 tools are named the way people search for them, such as JSON Formatter, Resize Image and QR Code Generator. Their ids and addresses are unchanged.
- Drop-downs on the website name their choices in words, such as "Instagram portrait (1080 × 1350)". The values the command line and MCP server take are unchanged.
- The page for compressing a video to email takes the email service and aims for a file that still fits once attached.
- A tool's page loads only its own code, and fetches the list of every page after it is drawn.

### Fixed

- An invalid regular expression, text that is not JSON, and a key Web Crypto will not take get the same explanation in every browser and in Node.
- `sinx` is refused with `sin(x)` offered, and a decimal to the power 0 is 1.
- The concrete calculator's note gives the bag yield its bag count uses: 0.0117 m³ per 25 kg.
- Leaving the self-test, or a page whose code is still loading, no longer causes an error in Firefox and Safari.
- `/404` answers with status 404.
- Markdown Slides keeps the slide you choose right after typing, and the photo editor says so when its worker stops instead of showing "Exporting…" for ever.

## 0.5.2 - 2026-12-15

### Fixed

- A page no longer crashes on a result of 100,000 lines or more.
- Four tools that crashed on extreme input now refuse it with a message: the flooring calculator, car depreciation, meeting cost, and the SQL query tool given a table name with half an emoji.

## 0.5.1 - 2026-12-14

### Changed

- Choices take their common spellings: `sha256`, `sha-256` or `SHA256` for SHA-256, `p256` for P-256, `q` for Q.

### Fixed

- Remove Line Breaks joins lines in linear time: 200,000 lines took over 20 seconds and now take 64 ms.

## 0.5.0 - 2026-12-14

### Changed

- Every page of the website was reviewed by hand, and the problems found were fixed across the tools, the apps and the pages.
- Number parameters given as text take plain decimals only, so `0x64` is no longer read as 100. Dates that do not exist are refused instead of rolled over, and Infinity and NaN are refused.
- The MCP server takes messages of up to 64 MB, and saves a reply over 4 MB to a file and sends a preview.
- The command line and MCP server show a result's note, such as a warning about a weak password.

### Fixed

- Every tool was run with unusual and broken input, and the ones that crashed now refuse it with a message.
- Regular expressions you supply run where they can be stopped, and patterns that would backtrack for ever are refused.
- Config and data readers treat `__proto__` and `constructor` as ordinary keys.
- Distances on the Earth use Karney's method, which gives an answer for every pair of points.
- The PDF signature checker no longer reports a signature that does not cover the whole file as intact.
- CSV to JSON keeps every column and value, and the SQL tools keep every digit of 64-bit integers.

## 0.4.0 - 2026-12-12

### Added

- Many more tools and apps, among them business, payroll, money, home, health, travel, maths, statistics, science, date, security, spreadsheet and word tools.
- AI image tools and AI audio tools (vocal remover, audio to MIDI, text to speech), on a shared ONNX Runtime.
- Language tools: a grammar checker, a spell checker, a thesaurus and an offline translator.
- Document converters built on pandoc, and 3D, CAD, camera RAW, HEIC, JPEG XL and JPEG 2000 support.
- A Python playground, SQL on CSV and Parquet files, and symbolic maths.
- A currency converter, past exchange rates and charts with rates from Frankfurter, inflation by country, and a GPX viewer.
- PDF signing with a certificate and signature checking, and a password strength checker with an opt-in check against known breaches.
- Large libraries that only a few tools need are downloaded the first time a tool needs them, instead of being installed with Gruntkit.

### Fixed

- scrypt works in Firefox, and EC keys and Ed25519 signatures work in Safari.

## 0.3.0 - 2026-12-10

### Added

- A redesigned website with sections, a command search, favourites and a Your data page.
- 29 audio and video tools, and WebP and AVIF in every browser.
- A worked example for every tool, other names for tools, and a real address for each page.

## 0.2.0 - 2026-12-10

### Added

- Over 400 tools across data, developer, text, maths, conversion, design, PDF, file and image work, and 28 apps that run only in the browser.
- File inputs and file results in the command line, the MCP server and the website.
- The MCP server lists three tools by default, `search_tools`, `describe_tool` and `run_tool`. `--all` and `--tools` list tools directly.

## 0.1.0 - 2026-12-10

### Added

- The first release: one registry of 20 tools, offered as an MCP server over stdio, a command line, and a website that runs every tool in the browser.
