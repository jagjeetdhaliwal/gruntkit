// The <title> and the short description of every page, as web/src/views.ts works them out for the pre-built
// pages (scripts/prerender.ts) and for the live ones (web/src/main.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { aliases } from '../src/aliases.ts';
import { SECTIONS } from '../src/taxonomy.ts';
import { getTool, tools } from '../src/tools.ts';
import { BRAND, DESCRIPTION_LIMIT, ENDS_A_SENTENCE, TITLE_LIMIT, namedTitle, pageTitle, sectionCount, sectionDescription, sectionTitle, snippet, unbranded, worksOnLocalFiles } from '../web/src/views.ts';

const LOCAL = ' Free, in your browser: nothing is uploaded.';
const PLAIN = ' Free, in your browser.';
const tool = (id: string) => getTool(id)!;
const local = (id: string) => worksOnLocalFiles(tool(id).params);

/** Every tool and alias-of-a-tool page: its name, its text, and whether it works on local files. (Apps load only in a browser.) */
const toolPages = [
  ...tools.map((each) => ({ id: each.id, name: each.name, text: each.description, files: worksOnLocalFiles(each.params) })),
  ...aliases.filter((alias) => !alias.app).map((alias) => ({ id: alias.id, name: alias.name, text: alias.blurb, files: worksOnLocalFiles(tool(alias.target).params) })),
];

// ----- which pages may say "No Upload" -----

test('only a tool that needs a file and sends nothing counts as working on local files', () => {
  assert.equal(local('pdf-merge'), true);
  assert.equal(local('image-compress'), true);
  // Text in, text out.
  assert.equal(local('text-stats'), false);
  assert.equal(local('json-format'), false);
  // A file only as an extra (the text box does the same job): the plain wording.
  assert.equal(local('document-converter'), false);
  assert.equal(local('ascii-art-text'), false);
  // The breach check goes over the network (`online`), and the rates are fetched.
  assert.equal(local('password-strength-checker'), false);
  assert.equal(local('currency-converter'), false);

  assert.equal(worksOnLocalFiles({ file: { type: 'file', required: true } }), true);
  assert.equal(worksOnLocalFiles({ file: { type: 'file' } }), false);
  assert.equal(worksOnLocalFiles({ file: { type: 'file', required: true }, lookUp: { type: 'boolean', online: true } }), false);
  assert.equal(worksOnLocalFiles({ table: { type: 'file', required: true, agentOnly: true }, input: { type: 'text', required: true } }), false);
  assert.equal(worksOnLocalFiles({}), false);
});

test('no tool with an option that goes over the network is said to upload nothing', () => {
  const online = tools.filter((each) => Object.values(each.params).some((param) => param.online));
  assert.ok(online.length > 0);
  for (const each of online) {
    assert.equal(worksOnLocalFiles(each.params), false, each.id);
    assert.ok(!pageTitle(each.name, worksOnLocalFiles(each.params)).includes('No Upload'), each.id);
    assert.ok(!snippet(each.description, 'plain').includes('uploaded'), each.id);
  }
});

// ----- titles -----

test('a title is the name, what a searcher wants to know, then the site while it all fits', () => {
  assert.equal(pageTitle('Merge PDFs', true), 'Merge PDFs Online – Free, No Upload · Gruntkit');
  assert.equal(pageTitle('Word Counter'), 'Word Counter – Free Online · Gruntkit');
  assert.equal(pageTitle('Word Counter', false), 'Word Counter – Free Online · Gruntkit');
  // The site's name goes first when the whole would pass 60 characters …
  assert.equal(pageTitle('Export PDF Highlights and Comments', true), 'Export PDF Highlights and Comments Online – Free, No Upload');
  assert.equal(pageTitle('Ask the Answer Ball: 8-Ball Style Yes or No'), 'Ask the Answer Ball: 8-Ball Style Yes or No – Free Online');
  // … then "Online" …
  assert.equal(pageTitle('Steganography: Hide Text in an Image', true), 'Steganography: Hide Text in an Image – Free, No Upload');
  assert.equal(pageTitle('Waist-to-Hip and Waist-to-Height Ratio Calculator'), 'Waist-to-Hip and Waist-to-Height Ratio Calculator – Free');
  // … then the rest: a name is never cut short.
  const long = 'A Name of Fifty-Six Characters That Leaves No Room at All';
  assert.equal(pageTitle(long, true), long);
  assert.equal(pageTitle(long), long);
  assert.equal(pageTitle(`${long} and Then Some More Words`), `${long} and Then Some More Words`);
});

test('a title does not repeat a word the name already has', () => {
  assert.equal(pageTitle('Online Timer'), 'Online Timer – Free · Gruntkit');
  assert.equal(pageTitle('jq Online'), 'jq Online – Free · Gruntkit');
  assert.equal(pageTitle('Free Icon Finder'), 'Free Icon Finder Online · Gruntkit');
  assert.equal(pageTitle('Free Online Thing'), 'Free Online Thing · Gruntkit');
  assert.equal(pageTitle('SQLite Online', true), 'SQLite Online – Free, No Upload · Gruntkit');
  assert.equal(pageTitle('Free File Viewer', true), 'Free File Viewer Online – No Upload · Gruntkit');
  // "Offline … Online" would contradict itself.
  assert.equal(pageTitle('Offline Translator'), 'Offline Translator – Free · Gruntkit');
  assert.equal(pageTitle('IP Geolocation (Offline)'), 'IP Geolocation (Offline) – Free · Gruntkit');
  // Only whole words count: "Freehand" does not say "free".
  assert.equal(pageTitle('Freehand Sketch'), 'Freehand Sketch – Free Online · Gruntkit');
});

test('the helpers around a title', () => {
  assert.equal(BRAND, ' · Gruntkit');
  assert.equal(namedTitle('Countdown Timer'), 'Countdown Timer · Gruntkit');
  assert.equal(unbranded('Merge PDFs Online – Free, No Upload · Gruntkit'), 'Merge PDFs Online – Free, No Upload');
  assert.equal(unbranded('Steganography: Hide Text in an Image – Free, No Upload'), 'Steganography: Hide Text in an Image – Free, No Upload');
});

test('every tool and alias page has a title of its own within the limit, with its whole name first', () => {
  const ENDINGS = ['', ' Online', ' – Free', ' – Free Online', ' – Free, No Upload', ' Online – Free, No Upload', ' – No Upload', ' Online – No Upload'];
  const seen = new Map<string, string>();
  let withSite = 0;
  for (const each of toolPages) {
    const title = pageTitle(each.name, each.files);
    assert.ok(title.length <= TITLE_LIMIT, `${each.id}: "${title}" is ${title.length} characters`);
    assert.ok(title.startsWith(each.name), `${each.id}: ${title}`);
    assert.ok(ENDINGS.includes(unbranded(title).slice(each.name.length)), `${each.id}: ${title}`);
    assert.equal(title.includes('No Upload'), each.files, `${each.id}: ${title}`);
    assert.ok(/\bfree\b/i.test(title) || title === each.name, `${each.id}: ${title}`);
    if (title.endsWith(BRAND)) withSite += 1;
    // An alias with its target's name repeats the target's page (it is not indexed), so it may share the title.
    const other = seen.get(title);
    assert.ok(!other || getTool(other)?.name === each.name || getTool(each.id)?.name === each.name, `${each.id} and ${other} share "${title}"`);
    seen.set(title, each.id);
  }
  // Most names leave room for the site's name.
  assert.ok(withSite > toolPages.length * 0.9, `${withSite} of ${toolPages.length}`);
});

test('a section title names what it holds and how many, in title case', () => {
  const section = (slug: string) => SECTIONS.find((each) => each.slug === slug)!;
  assert.equal(sectionTitle(section('pdf')), `Free PDF Tools Online – ${sectionCount(section('pdf'))} in Your Browser · Gruntkit`);
  assert.equal(sectionTitle(section('images')), `Free Image Tools Online – ${sectionCount(section('images'))} in Your Browser · Gruntkit`);
  // Too long for the site's name as well.
  assert.equal(sectionTitle(section('audio-video')), `Free Audio and Video Tools Online – ${sectionCount(section('audio-video'))} in Your Browser`);
  assert.equal(sectionTitle(section('numbers')), `Free Numbers and Everyday Tools Online – ${sectionCount(section('numbers'))} in Your Browser`);
  const titles = SECTIONS.map(sectionTitle);
  assert.equal(new Set(titles).size, SECTIONS.length);
  for (const title of titles) {
    assert.ok(title.length <= TITLE_LIMIT, `"${title}" is ${title.length} characters`);
    assert.match(title, /^Free [A-Z][A-Za-z ]+ Tools Online – \d+ in Your Browser(?: · Gruntkit)?$/);
  }
});

test('a section description is its blurb and its count, whole', () => {
  for (const section of SECTIONS) {
    const text = sectionDescription(section);
    assert.equal(text, `${section.blurb} ${sectionCount(section)} free tools that run in your browser.`);
    // It already says where the tools run, so nothing is added, and it fits as it is.
    assert.equal(snippet(text), text);
    assert.equal(snippet(text, 'plain'), text);
    assert.ok(text.length <= DESCRIPTION_LIMIT, section.slug);
  }
});

// ----- descriptions -----

test('a short text is kept whole and ends by saying what the page offers', () => {
  const text = 'Join several PDFs into one file.';
  assert.equal(snippet(text, 'local'), `${text}${LOCAL}`);
  assert.equal(snippet(text, 'plain'), `${text}${PLAIN}`);
  // Pages that are not tools say nothing more.
  assert.equal(snippet(text, 'none'), text);
  assert.equal(snippet(text), text);
  // A missing full stop is added; loose whitespace is tidied.
  assert.equal(snippet('Join several   PDFs\n into one file'), 'Join several PDFs into one file.');
  assert.equal(snippet('Join several PDFs into one file,', 'plain'), `Join several PDFs into one file.${PLAIN}`);
  assert.equal(snippet('Is it a leap year?', 'plain'), `Is it a leap year?${PLAIN}`);
  assert.equal(snippet('Read the file (or a part of it.)', 'plain'), `Read the file (or a part of it.)${PLAIN}`);
  assert.equal(snippet(''), '');
  assert.equal(snippet('   '), '');
});

test('the tagline is left out when the text already says it', () => {
  const inBrowser = 'Run jq filters on JSON in your browser and see the output as you type.';
  assert.equal(snippet(inBrowser, 'plain'), inBrowser);
  assert.equal(snippet(inBrowser, 'local'), inBrowser);
  // Also when a later sentence that fits says it: that sentence is not dropped for the tagline.
  const stays = 'Tick off daily habits on a week grid and watch your streaks. Kept in this browser.';
  assert.equal(snippet(stays, 'plain'), stays);
  const fromBrowser = 'Send an HTTP request from your browser and inspect the status, headers, timing and body of the response.';
  assert.equal(snippet(fromBrowser, 'plain'), fromBrowser);
  // A browser merely mentioned is not where the tool runs.
  assert.equal(snippet('Parse a User-Agent string into browser, engine and device.', 'plain'), `Parse a User-Agent string into browser, engine and device.${PLAIN}`);
  // Text that speaks of uploading gets the plain ending: "nothing is uploaded" would repeat or seem to contradict it.
  assert.equal(snippet('Sign a PDF without uploading it.', 'local'), `Sign a PDF without uploading it.${PLAIN}`);
  assert.equal(snippet('Bring a PDF under 1 MB for an upload form.', 'local'), `Bring a PDF under 1 MB for an upload form.${PLAIN}`);
});

test('whole sentences are kept, and a later one gives way to the tagline', () => {
  const one = 'Convert a picture to PNG at its own size, keeping transparency.';
  const two = 'Animations give their first frame.';
  const three = 'JPEG, WebP, AVIF, BMP and GIF files are read, and the result is saved beside the original.';
  assert.deepEqual([one.length, two.length, three.length], [63, 34, 90]);
  // Two sentences and the plain tagline fit …
  assert.equal(snippet(`${one} ${two}`, 'plain'), `${one} ${two}${PLAIN}`);
  assert.equal(snippet(`${one} ${two} ${three}`, 'plain'), `${one} ${two}${PLAIN}`);
  // … and so does the longer tagline, which a third sentence would not leave room for.
  assert.equal(snippet(`${one} ${two}`, 'local'), `${one} ${two}${LOCAL}`);
  assert.equal(snippet(`${one} ${three}`, 'local'), `${one}${LOCAL}`);
  // The second sentence gives way to the tagline; without one it stays.
  assert.equal(snippet(`${one} ${three}`, 'plain'), `${one}${PLAIN}`);
  assert.equal(snippet(`${one} ${three}`), `${one} ${three}`);
  assert.equal(snippet(`${one} ${two} ${three}`), `${one} ${two}`);
});

test('a first sentence that fits is never cut to make room', () => {
  const sentence = 'Join two or more PDF files into one, in the order given, and return the merged PDF with the page count of each source.';
  // With "nothing is uploaded" it would pass the limit: the plain tagline is used, not a shorter sentence.
  assert.ok(sentence.length + LOCAL.length > DESCRIPTION_LIMIT && sentence.length + PLAIN.length <= 155, String(sentence.length));
  assert.equal(snippet(sentence, 'local'), `${sentence}${PLAIN}`);
  const longer = 'Count characters (as you see them: an emoji or flag is one), words, lines and UTF-8 bytes exactly; the data also gives Unicode code points.';
  assert.equal(snippet(longer, 'plain'), longer);
  // Up to the hard limit a whole sentence stays whole.
  const full = 'Rewrite every line of a long text so that it fits a width you choose, breaking only at spaces, keeping the indent of each line and leaving code blocks alone.';
  assert.ok(full.length > 155 && full.length <= DESCRIPTION_LIMIT, String(full.length));
  assert.equal(snippet(full, 'local'), full);
  // One character over and it has to stop early, at the end of a part.
  assert.equal(snippet(full.replace('alone.', 'as they are.'), 'local'), `Rewrite every line of a long text so that it fits a width you choose, breaking only at spaces.${LOCAL}`);
});

test('a first sentence that is too long stops at the end of one of its parts, with a full stop', () => {
  // Before a semicolon.
  assert.equal(
    snippet('Clean a CSV: trim whitespace around fields, drop fully empty rows, and optionally drop empty columns and duplicate rows; returns the cleaned CSV and counts of what was removed.', 'plain'),
    `Clean a CSV: trim whitespace around fields, drop fully empty rows, and optionally drop empty columns and duplicate rows.${PLAIN}`,
  );
  // Before a colon: what follows it is an explanation, and half of one can say something else.
  assert.equal(
    snippet('Flatten a JSON array of objects into CSV with correct quoting: nested objects become dotted columns (user.name), arrays are kept as JSON text in one cell, and the columns are every key found, in order of first appearance.', 'plain'),
    `Flatten a JSON array of objects into CSV with correct quoting.${PLAIN}`,
  );
  assert.equal(
    snippet("Employees' Provident Fund balance at retirement: 12% from you, the employer's 12% minus the pension (EPS) share of 8.33% of pay up to ₹15,000, pay rises and 8.25% interest (2024-25). An estimate.", 'plain'),
    `Employees' Provident Fund balance at retirement.${PLAIN}`,
  );
  // Before a comma that starts a new part of the sentence, not at one inside a list.
  assert.equal(
    snippet('Fit an image to 1584x396 pixels, a LinkedIn profile background banner, by cropping (cover), padding (contain) or stretching; width and height can be overridden if the platform changes its sizes.', 'local'),
    `Fit an image to 1584x396 pixels, a LinkedIn profile background banner.${LOCAL}`,
  );
  // Before a bracket that closes a part of the sentence.
  assert.equal(
    snippet('See how an image looks to someone red-blind, green-blind, blue-blind or with no colour vision (protanopia, deuteranopia, tritanopia, achromatopsia); returns the simulated file.', 'local'),
    `See how an image looks to someone red-blind, green-blind, blue-blind or with no colour vision.${LOCAL}`,
  );
  // A plain list after a colon may stop between its items.
  assert.equal(
    snippet('Measure a text: characters, graphemes, words, unique words, sentences, paragraphs, lines, average word and sentence length, longest word, and reading and speaking time at given words per minute.', 'plain'),
    `Measure a text: characters, graphemes, words, unique words, sentences, paragraphs, lines.${PLAIN}`,
  );
});

test('a stop never lands inside brackets or quotes, or on a word that promises more', () => {
  // Every comma here is inside the brackets or the quotes.
  assert.equal(
    snippet('Generate random test records as JSON or CSV from a field list such as "id:id; name:full-name; age:int(18,65)"; names are fictional and email addresses use reserved example domains.', 'plain'),
    `Generate random test records as JSON or CSV from a field list such as "id:id; name:full-name; age:int(18,65)".${PLAIN}`,
  );
  assert.equal(
    snippet('Guess which cipher or encoding a text uses (Caesar, Atbash, Vigenère with its key, substitution, Base64, hex, binary, Morse and more) from its letter statistics, and try to decode it.', 'plain'),
    `Guess which cipher or encoding a text uses.${PLAIN}`,
  );
  // "either … or" is not split.
  assert.equal(
    snippet('Make a PDF with one image per page, either sized to each image (at the resolution a scan records, otherwise 300 DPI, so a phone photo makes a printable page) or fitted and centred on a paper size; JPEG and PNG data is embedded without re-encoding.', 'local'),
    `Make a PDF with one image per page.${LOCAL}`,
  );
  // No comma, colon or bracket to stop at: before a joining word.
  assert.equal(
    snippet('Turn Unicode styled letters and digits (bold, italic, script, fraktur, double-struck, sans, monospace, circled, fullwidth, small caps) back into plain ASCII and remove strikethrough and underline overlays; upside-down text is not reversed.', 'plain'),
    'Turn Unicode styled letters and digits (bold, italic, script, fraktur, double-struck, sans, monospace, circled, fullwidth, small caps) back into plain ASCII.',
  );
  // Nothing to stop at but spaces: whole words, and still a full stop.
  const run = snippet(`${'word '.repeat(60)}end.`, 'plain');
  assert.ok(run.length <= 160 && /^(?:word )+word\.$/.test(run), run);
});

test('abbreviations, decimals and names with dots do not end a sentence', () => {
  assert.equal(snippet('Convert units, e.g. Metres to feet. It is exact.'), 'Convert units, e.g. Metres to feet. It is exact.');
  const text = 'Re-encode a video with H.264 and AAC at 1.5 Mbit/s. The sound is kept. Rec. 709 colours stay as they are, i.e. Nothing is converted, and the container, the frame rate and the size of the picture are untouched.';
  // "H.264", "1.5", "Rec. 709" and "i.e. Nothing" are not sentence ends, so the cut is after "kept."
  assert.equal(snippet(text, 'local'), `Re-encode a video with H.264 and AAC at 1.5 Mbit/s. The sound is kept.${LOCAL}`);
  assert.equal(snippet(text), 'Re-encode a video with H.264 and AAC at 1.5 Mbit/s. The sound is kept.');
  // A version number or a file name at the cut stays whole.
  assert.equal(
    snippet('Run a jq filter over JSON with jq 1.8 itself (compiled to WebAssembly), with -r, -c, -s, -n and -S, and variables; select, map, reshape and count JSON on your device.', 'plain'),
    `Run a jq filter over JSON with jq 1.8 itself (compiled to WebAssembly), with -r, -c, -s, -n and -S, and variables.${PLAIN}`,
  );
});

test('code, units and other alphabets pass through whole', () => {
  assert.equal(
    snippet('Flatten nested JSON into one object whose keys are paths such as a.b[0] or a["odd key"]; empty objects and arrays are kept as values, so JSON Unflatten restores the original exactly.', 'plain'),
    `Flatten nested JSON into one object whose keys are paths such as a.b[0] or a["odd key"].${PLAIN}`,
  );
  assert.equal(
    snippet('Convert a mass between kg, g, mg, ug, t (tonne), lb, oz, st, ton (short ton) and lton (long ton) (pound = 0.45359237 kg exactly), computed with exact fractions from the units\' definitions and rounded only at the end.', 'plain'),
    `Convert a mass between kg, g, mg, ug, t (tonne), lb, oz, st, ton (short ton) and lton (long ton) (pound = 0.45359237 kg exactly).${PLAIN}`,
  );
  assert.equal(snippet('Japanese-style text faces to copy, such as ¯\\_(ツ)_/¯ and (╯°□°）╯︵ ┻━┻, grouped by feeling (happy, love, sad, angry, shrug, table flip, animals and more) and searchable by word.', 'plain'), `Japanese-style text faces to copy.${PLAIN}`);
  assert.equal(snippet('Übersetze Text zwischen Deutsch, Español und Français. Ça marche hors ligne.', 'plain'), `Übersetze Text zwischen Deutsch, Español und Français. Ça marche hors ligne.${PLAIN}`);
  // A full stop of another script ends a sentence too: none is added after it.
  assert.equal(snippet('把文字转换成拼音。也支持繁体字。', 'plain'), `把文字转换成拼音。也支持繁体字。${PLAIN}`);
  assert.equal(snippet('Add up a series Σ f(n) from 1 to 10 × 10, in ₹ or €.', 'plain'), `Add up a series Σ f(n) from 1 to 10 × 10, in ₹ or €.${PLAIN}`);
});

test('every tool and alias description is whole sentences of the page\'s own text, within the limit', () => {
  const taglines = { local: 0, plain: 0, none: 0 };
  for (const each of toolPages) {
    const kind = each.files ? 'local' : 'plain';
    const short = snippet(each.text, kind);
    assert.ok(short.length <= DESCRIPTION_LIMIT, `${each.id} is ${short.length} characters: ${short}`);
    assert.ok(!short.includes('…') || each.text.includes('…'), `${each.id}: ${short}`);
    assert.ok(!short.endsWith('…'), `${each.id}: ${short}`);
    assert.ok(ENDS_A_SENTENCE.test(short), `${each.id}: ${short}`);
    assert.ok(!/[,;:(]\.$|\s\.$/.test(short), `${each.id}: ${short}`);
    // Without the tagline and the last full stop it is the start of the page's own text, word for word.
    const said = short.endsWith(LOCAL) ? 'local' : short.endsWith(PLAIN) ? 'plain' : 'none';
    const lead = said === 'none' ? short : short.slice(0, -(said === 'local' ? LOCAL : PLAIN).length);
    const clean = each.text.replace(/\s+/g, ' ').trim();
    assert.ok(clean.startsWith(lead.replace(/\.$/, '')), `${each.id}: ${short}`);
    assert.ok(lead.length >= 20, `${each.id}: ${short}`);
    // Only a tool that works on local files says nothing is uploaded.
    if (said === 'local') assert.ok(each.files, `${each.id}: ${short}`);
    // The same text with no tagline is the same lead or a longer one.
    assert.ok(snippet(each.text).startsWith(lead.replace(/\.$/, '')), each.id);
    taglines[said] += 1;
  }
  // Most pages have room to say it. (A whole first sentence is never shortened to make room, so some have none.)
  assert.ok(taglines.local + taglines.plain > toolPages.length * 0.7, JSON.stringify(taglines));
  assert.ok(taglines.local > 300, JSON.stringify(taglines));
});
