# By-hand review of every page

The probe (`test/probe/`) checks every tool's answers on the engine, CLI, MCP, three browsers and the tool pages.
It cannot tell whether a page is pleasant and clear to use. This pass does that once: a reviewer opens every page in a
real browser, uses it like a person, looks at it, and writes down what is wrong.

- `batches/<batch>.txt`: the pages of a batch, one id a line (made by `node test/manual/plan.ts`).
- `batches/<batch>.json`: the reviewer's results for that batch (format below).
- `node test/manual/status.ts`: progress, and writes `ledger.json` and `FINDINGS.md` from all batches.
- `node test/manual/look.ts <page> …`: opens a page, fills and runs it, takes screenshots, reports. Screenshots go to
  `test/manual/shots/` (not committed).

The site must be served from `web/dist` on port 4500 (`npx vite preview web --port 4500`).

## Using look.ts

```
node test/manual/look.ts <page>                            open only (apps, site pages)
node test/manual/look.ts <tool> --example 1                fill with the tool's first worked example and run
node test/manual/look.ts <tool> --args '{"input":"…","n":3}'   your own values (JSON; numbers as numbers)
node test/manual/look.ts <tool> --args '{"file":{"fixture":"png"}}'   a built-in sample file (see src/examples/)
node test/manual/look.ts <tool> --file file=/abs/path/photo.jpg       a real file of yours (repeat for several)
node test/manual/look.ts <app>  --script /abs/steps.mjs    your own steps: export default async (page) => { … }
  --shots all|some|none   all: desktop and phone, light and dark; some (default): desktop light and phone dark
  --no-run                fill but do not run
```

It prints the result text, downloads, the page title, h1 and meta description, sideways scrolling at each width,
controls without an accessible name, images without alt, the Tab order from the main content (flagging elements with
no visible focus) and every console or page error, then the screenshot paths. Read the screenshots: that is the review.

Playwright scripts for `--script` get a Playwright `Page`, for example:
`export default async (page) => { await page.getByRole('button', { name: 'Start' }).click(); await page.waitForTimeout(1500); }`

## What to check on each page

Tools (full review):
1. **Normal use**: run it with a realistic input a person would bring (a worked example, then something of your own).
   Is the answer right and clearly presented? Are downloads named sensibly, the right type, openable?
2. **Edge and bad input**: an empty field, an odd value, a wrong file type. Is the refusal something a person can act
   on (says what is wrong and what to do)? Does the page recover (no stuck "Working…")?
3. **Layout**: desktop and phone screenshots. Nothing cut off, overlapping, squashed or scrolling sideways; the result
   is easy to find; long output wraps or scrolls sensibly. Dark mode readable, with enough contrast.
4. **Words**: title, description, labels, hints and option names clear to a non-expert; no jargon left unexplained;
   no typos; the meta description reads as a whole sentence.
5. **Keyboard and screen readers**: every control has a name; Tab order sensible; focus visible.
6. **Loading and progress**: heavy tools show progress; first-use downloads (FFmpeg, models) say what is happening.

Apps: the same, using the app the way it is meant to be used (`--script`), including its main controls.
Alias pages (`aliases-*`): lighter. Open each; check the title, h1 and description suit the alias, any preset values
are filled in and give the answer the alias promises, and one run works. Full layout review only where it differs.
Site pages: links work, counts and lists are right, search works, empty states (Favourites, Recent) make sense.

Do not report: things only an expert disagreement would raise, or matters of taste with no user cost.

## Results format: batches/&lt;batch&gt;.json

A JSON array, one entry for every page in the batch, written as you go (so a stopped review can be resumed):

```json
[
 {"page": "hash-generator", "status": "pass", "checked": "2026-12-13", "tried": "hello world; empty; 1 MB text"},
 {"page": "mp3-to-mp4", "status": "issues", "checked": "2026-12-13", "tried": "wav + jpg; wav + gif; text file as audio",
  "issues": [{"severity": "ux", "where": "phone, result", "what": "The download link is below the fold with no hint the video is ready.",
              "suggestion": "Scroll the result into view when it finishes."}]},
 {"page": "webcam-photo", "status": "blocked", "checked": "2026-12-13", "note": "needs a camera; headless Chromium has none"}
]
```

Severity: `bug` (wrong answer, broken control, error, crash, page stuck), `a11y` (keyboard, screen reader, contrast),
`ux` (confusing, hard to find, layout), `copy` (wording, typos). One issue per problem; say where and how to see it.

## Known site-wide issues (already reported: do not repeat per page)

- Form labels are raw parameter names (fontSize, maxKb, caseSensitive); the Run button names the tool id.
- Result lines give raw byte counts; re-saved PNGs grow larger.
- The agent box repeats a huge result in full.
- An empty input, or text with nothing to find, shows a blank result marked "Done" with no "nothing found" line.
- Batch tools fail whole on one bad file, have no download-all ZIP, and can give two outputs the same name.
- Colour names such as "navy" are refused.
- Meta descriptions cut with "…", or ending "your files never leave your device" on text tools.
- Phone menu focus; alias pages duplicated in search results.
- Text boxes turn pasted CR LF into LF (an HTML rule), so CR LF can only arrive through Open file.

Report anything specific to a page, and anything here that a page makes notably worse.
