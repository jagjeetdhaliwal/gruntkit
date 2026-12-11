// Runs after scripts/prerender.ts. Draws the 1200×630 preview picture that chat apps and
// social sites show when someone shares a page (og:image), one per page listed in
// web/dist/og-pages.json, into web/dist/og/<slug>.png. Pictures are kept in .cache/og by a
// hash of what they show, so a rebuild only draws the pages that changed.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { chromium } from '@playwright/test';

export interface OgPage {
  /** File name without .png: the page path, or "home". */
  slug: string;
  title: string;
  /** Small line above the title: the section, or a short label. */
  kicker: string;
}

const root = new URL('../', import.meta.url);
const dist = new URL('web/dist/', root);
const cache = new URL('.cache/og/', root);
const out = new URL('og/', dist);
const font = (file: string) => readFileSync(new URL(`web/public/fonts/${file}`, root)).toString('base64');

/** Bump when the picture's design changes, so cached pictures are drawn again. */
const DESIGN = 5;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:SG;src:url(data:font/woff2;base64,${font('space-grotesk.woff2')}) format('woff2');font-weight:300 700}
@font-face{font-family:IN;src:url(data:font/woff2;base64,${font('inter.woff2')}) format('woff2');font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:630px;overflow:hidden}
body{background:#111412;color:#f2efe6;font-family:IN,sans-serif;position:relative}
.wrap{position:absolute;inset:0;padding:64px 72px;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:18px;font:700 40px/1 SG,sans-serif;letter-spacing:-.5px}
.brand svg{width:52px;height:52px}
.kicker{margin-top:auto;font:600 30px/1.2 IN,sans-serif;color:#ff6a1a}
h1{margin-top:14px;font:700 92px/1.02 SG,sans-serif;letter-spacing:-2px;max-width:800px;text-wrap:balance;white-space:pre-line}
.foot{margin-top:34px;display:flex;gap:28px;font:500 26px/1.2 IN,sans-serif;color:#b9b5aa}
.foot b{color:#f2efe6;font-weight:600}
.art{position:absolute;right:64px;top:50%;width:250px;height:250px;transform:translateY(-50%)}
</style></head><body>
<svg class="art" viewBox="6 6 20 20"><path fill="#ff6a1a" d="M6 6h9v9H6zM17 17h9v9h-9z"/><path fill="#f2efe6" d="M17 6h9v9h-9zM6 17h9v9H6z" opacity=".14"/></svg>
<div class="wrap">
<div class="brand">gruntkit</div>
<div class="kicker" id="k"></div>
<h1 id="t"></h1>
<div class="foot"><span><b>Free</b></span><span>Runs in your browser</span><span>Your files never leave your device</span></div>
</div></body></html>`;

const pages = JSON.parse(readFileSync(new URL('og-pages.json', dist), 'utf8')) as OgPage[];
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(cache, { recursive: true });

const keyOf = (page: OgPage) => createHash('sha256').update(JSON.stringify([DESIGN, page.title, page.kicker])).digest('hex').slice(0, 20);
const todo = pages.filter((page) => !existsSync(new URL(`${keyOf(page)}.png`, cache)));

if (todo.length) {
  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await tab.setContent(html);
    await tab.evaluate(() => document.fonts.ready);
    for (const page of todo) {
      await tab.evaluate(({ title, kicker }) => {
        const h1 = document.getElementById('t')!;
        document.getElementById('k')!.textContent = kicker;
        h1.textContent = title;
        // Shrink long names until they fit in three lines.
        let size = 92;
        h1.style.fontSize = `${size}px`;
        while (size > 48 && h1.scrollHeight > size * 1.02 * 3 + 4) h1.style.fontSize = `${(size -= 4)}px`;
      }, page);
      await tab.screenshot({ path: new URL(`${keyOf(page)}.png`, cache).pathname, type: 'png' });
    }
  } finally {
    await browser.close();
  }
}
for (const page of pages) copyFileSync(new URL(`${keyOf(page)}.png`, cache), new URL(`${page.slug}.png`, out));
console.log(`og-images: ${pages.length} pictures (${todo.length} drawn, ${pages.length - todo.length} from cache)`);
